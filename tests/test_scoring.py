import pytest

from pipeline.gamemaster import Move
from pipeline.scoring import (DEFENDER_DELAY_MS, GMAX_POWER, MAX_ATTACK_POWER, Stats, bulk, combo, defender_rating,
                              hit_damage, level_stats, max_move_damage, move_score, rating, typed_combo)

FAST = Move("TEST_FAST", "FIRE", 10.0, 1000, 10)
CHARGED = Move("TEST_CHARGED", "FIRE", 100.0, 2000, -50)
STATS = Stats(atk=200.0, dfn=150.0, hp=150)


def test_level50_stats():
    s = level_stats(223, 173, 186)
    assert s.atk == pytest.approx((223 + 15) * 0.8403)
    assert s.dfn == pytest.approx((173 + 15) * 0.8403)
    assert s.hp == 168            # floor((186+15) * 0.8403) = floor(168.9)
    assert level_stats(223, 173, 186, cpm=0.7903).hp == 158   # level 40 is still one argument away
    sh = level_stats(223, 173, 186, shadow=True)
    assert sh.atk == pytest.approx(s.atk * 1.2) and sh.dfn == pytest.approx(s.dfn / 1.2) and sh.hp == s.hp


def test_hit_damage_floors_and_adds_one():
    assert hit_damage(10.0, 200.0, 180.0, 1.2) == 7      # floor(6.67) + 1
    assert hit_damage(100.0, 200.0, 180.0, 1.2) == 67    # floor(66.67) + 1
    assert hit_damage(0.0, 200.0, 180.0, 1.0) == 1


def test_move_score_applies_stab_and_delay():
    assert move_score(FAST, STATS, ("FIRE",)) == pytest.approx((7.0, 10.0))
    assert move_score(FAST, STATS, ("WATER",)).dps == pytest.approx(6.0)   # floor(5.56)+1 = 6, no STAB
    assert move_score(CHARGED, STATS, ("FIRE",)) == pytest.approx((33.5, 25.0))
    assert move_score(FAST, STATS, ("FIRE",), extra_ms=DEFENDER_DELAY_MS).dps == pytest.approx(7 / 3)
    assert move_score(Move("ZERO_FAST", "NORMAL", 0.0, 1000, 5), STATS, ()).dps == 0.0


def test_combo_dps_matches_hand_computation():
    # FDPS=7, FEPS=10, CDPS=33.5, CEPS=25, y=900/150=6, x=25+5=30, (0.5 - 30/150)=0.3
    # DPS = (7*25 + 33.5*10)/35 + (33.5-7)/35 * 0.3 * 6 = 14.5714 + 1.3629
    s = combo(FAST, CHARGED, STATS, ("FIRE",))
    assert s.dps == pytest.approx(15.934, abs=0.001)
    assert s.tdo == pytest.approx(15.934 * 150 / 6, abs=0.05)
    assert s.rating == pytest.approx(rating(s.dps, s.tdo))
    assert rating(s.dps, s.tdo) == pytest.approx((s.dps * s.tdo) ** 0.5)   # balanced: DPS and TDO weigh the same


def test_combo_effectiveness_raises_score():
    neutral = combo(FAST, CHARGED, STATS, ("FIRE",))
    strong = combo(FAST, CHARGED, STATS, ("FIRE",), 1.6, 1.6)
    weak = combo(FAST, CHARGED, STATS, ("FIRE",), 0.625, 0.625)
    assert weak.rating < neutral.rating < strong.rating


def test_combo_with_no_damage_or_no_energy_is_zero():
    assert combo(Move("TRANSFORM_FAST", "NORMAL", 0.0, 2000, 0), Move("STRUGGLE", "NORMAL", 35.0, 2000, 0),
                 STATS, ("NORMAL",)) == (0.0, 0.0, 0.0)
    assert rating(0.0, 0.0) == 0.0


def test_defender_rating_scale():
    blissey = level_stats(129, 169, 496)
    assert 30 < defender_rating(5.0, blissey) < 90
    assert defender_rating(0.0, blissey) == 0.0


def test_defender_rating_favours_bulk_over_damage():
    blissey = level_stats(129, 169, 496)      # huge HP, weak attack (defender DPS ≈ 3.5)
    mewtwo = level_stats(300, 182, 214)       # glass cannon (defender DPS ≈ 9.6)
    snorlax = level_stats(190, 169, 330)      # defender DPS ≈ 4.9
    assert defender_rating(3.5, blissey) > defender_rating(4.9, snorlax) > defender_rating(9.6, mewtwo)


def test_rating_rewards_tdo_as_much_as_dps():
    assert rating(10.0, 400.0) == pytest.approx(rating(20.0, 200.0))
    assert rating(15.0, 520.0) > rating(18.5, 340.0)    # bulky Kingdra-like beats glass-cannon Kingler-like


def test_typed_combo_favours_two_moves_of_the_attackers_own_type():
    water_fast = Move("WATERFALL_FAST", "WATER", 16.0, 1200, 8)
    dragon_fast = Move("DRAGON_TAIL_FAST", "DRAGON", 16.0, 1200, 8)   # same numbers, other type
    hydro = Move("HYDRO_PUMP", "WATER", 130.0, 3300, -75)
    water_mon = ("WATER",)
    pure = typed_combo(water_fast, hydro, STATS, water_mon)
    mixed = typed_combo(dragon_fast, hydro, STATS, water_mon)
    # Neutral boss: the off-type fast move only loses STAB.
    assert combo(water_fast, hydro, STATS, water_mon).rating > combo(dragon_fast, hydro, STATS, water_mon).rating
    # Boss weak to Water: the Water fast move is also super effective, so the gap widens.
    assert pure.rating / mixed.rating > (combo(water_fast, hydro, STATS, water_mon).rating
                                         / combo(dragon_fast, hydro, STATS, water_mon).rating)
    assert pure == combo(water_fast, hydro, STATS, water_mon, 1.6, 1.6)
    assert mixed == combo(dragon_fast, hydro, STATS, water_mon, 1.0, 1.6)


def test_max_move_damage_uses_stab_and_effectiveness():
    s = Stats(atk=250.0, dfn=150.0, hp=150)
    neutral = max_move_damage(MAX_ATTACK_POWER, "FIRE", s, ("WATER",))
    assert neutral == int(0.5 * 350 * 250 / 180) + 1                        # 244
    assert max_move_damage(MAX_ATTACK_POWER, "FIRE", s, ("FIRE",)) == int(0.5 * 350 * 250 / 180 * 1.2) + 1
    assert max_move_damage(GMAX_POWER, "FIRE", s, ("FIRE",), 1.6) == int(0.5 * 450 * 250 / 180 * 1.2 * 1.6) + 1
    assert bulk(Stats(atk=1.0, dfn=100.0, hp=400)) == pytest.approx(200.0)
