import json
import shutil

import pytest

from pipeline.availability import load_eggs, load_feed, match
from pipeline.build import build, build_data
from pipeline.gamemaster import TYPES
from pipeline.pvp import load_pvp
from tests.conftest import FIX, write_feed


@pytest.fixture(scope="module")
def data(gm_fx, names_fx, tmp_path_factory):
    d = tmp_path_factory.mktemp("feed")
    write_feed(d)
    now_by_id, _ = match(gm_fx.pokemon, names_fx.species_en, load_feed(d))
    pvp, _ = load_pvp(FIX, gm_fx)
    return build_data(gm_fx, names_fx, now_by_id, built="2026-10-12", pvp=pvp, hatches=load_eggs(d))


@pytest.fixture(scope="module")
def by(data):
    return {r["id"]: r for r in data["pokemon"]}


def test_top_level_shape(data):
    assert data["built"] == "2026-10-12" and data["level"] == 50
    assert [t["id"] for t in data["types"]] == TYPES
    assert data["types"][6] == {"id": "FIRE", "name_fr": "Feu", "name_en": "Fire"}
    assert data["moves"]["BLAST_BURN"] == {"name_fr": "Rafale Feu", "name_en": "Blast Burn", "type": "FIRE",
                                           "power": 120.0, "dur": 3500, "energy": -50}


def test_charizard_row(by):
    c = by["CHARIZARD"]
    assert c["name_fr"] == "Dracaufeu" and c["name_en"] == "Charizard" and c["types"] == ["FIRE", "FLYING"]
    assert c["flags"] == {"legendary": False, "mythical": False, "mega": False, "shadow": False}
    assert c["stats"] == {"atk": 223, "def": 173, "sta": 186} and c["lv"]["hp"] == 168
    assert c["sprite"].endswith("/pokemon/6.png") and c["art"].endswith("/official-artwork/6.png")
    assert set(c["forms"]) == {"CHARIZARD_SHADOW", "CHARIZARD_MEGA_X", "CHARIZARD_MEGA_Y"}
    best = c["movesets"][0]
    assert best["type"] == "FIRE" and best["rating"] > 0 and len(best["vs"]) == len(TYPES)
    assert best["vs"][TYPES.index("GRASS")] > best["rating"] > best["vs"][TYPES.index("WATER")]
    blast = next(m for m in c["movesets"] if m["fast"] == "FIRE_SPIN_FAST" and m["charged"] == "BLAST_BURN")
    assert blast["elite_tm"] and blast["pure"] and blast["stab2"]
    assert blast["atk"] == blast["vs"][TYPES.index("GRASS")]   # vs a Fire-weak boss = vs a pure Grass boss
    assert c["movesets"] == sorted(c["movesets"], key=lambda m: -m["rating"])
    assert all(m["rating"] > 0 for m in c["movesets"])
    assert c["defender"]["rating"] > 0 and c["defender"]["fast"] and c["defender_no_elite"]["rating"] > 0
    assert by["CHARIZARD_SHADOW"]["flags"]["shadow"] and by["CHARIZARD_SHADOW"]["movesets"][0]["dps"] > best["dps"]
    assert by["MEWTWO"]["flags"]["legendary"] and by["MEW"]["flags"]["mythical"] and by["KARTANA"]["flags"]["legendary"]


def test_how_to_get(by):
    g = by["CHARIZARD"]["get"]
    assert [(e["id"], e["candy"]) for e in g["evo_line"]] == [("CHARMANDER", 25), ("CHARMELEON", 100), ("CHARIZARD", None)]
    assert g["evo_line"][0]["name_fr"] == "Salamèche" and g["evo_line"][0]["sprite"].endswith("/4.png")
    assert g["buddy_km"] == 3.0 and g["has_shadow"] is True
    assert g["megas"] == ["CHARIZARD_MEGA_X", "CHARIZARD_MEGA_Y"] and g["sources"] == ["evolve"]
    assert by["CHARMANDER"]["get"]["sources"] == ["wild", "eggs"]
    assert by["CHARMANDER"]["get"]["now"] == [{"kind": "egg", "label": "2 km eggs", "who": "Charmander"},
                                              {"kind": "research", "label": "Catch 5 Fire-types", "who": "Charmander"}]
    assert by["CHARIZARD_MEGA_Y"]["get"]["now"] == [{"kind": "raid", "label": "Mega Raids", "who": "Mega Charizard Y"}]
    assert by["CHARIZARD_MEGA_Y"]["get"]["sources"] == ["mega_energy"] and by["CHARIZARD_MEGA_Y"]["get"]["megas"] == []
    assert by["CHARIZARD_SHADOW"]["get"]["sources"] == ["rocket"]
    assert by["CHARIZARD_SHADOW"]["get"]["evo_line"][-1]["id"] == "CHARIZARD_SHADOW"
    assert by["MEWTWO"]["get"]["sources"] == ["raids"] and by["MEW"]["get"]["sources"] == ["research"]
    assert [e["id"] for e in by["RAICHU_ALOLA"]["get"]["evo_line"]] == ["PICHU", "PIKACHU", "RAICHU_ALOLA"]
    assert by["CHARIZARD"]["get"]["now"] == []


def test_ditto_has_no_rankable_moveset(by):
    d = by["DITTO"]
    assert d["name_fr"] == "Métamorph" and d["movesets"] == []
    assert d["defender"] == {"rating": 0, "fast": None, "charged": None}


def test_build_writes_json(tmp_path, capsys):
    raw = tmp_path / "raw"
    shutil.copytree(FIX, raw)
    (raw / "gamemaster.json").write_bytes((FIX / "gm_small.json").read_bytes())
    write_feed(raw)
    out = tmp_path / "web" / "data.json"
    build(raw_dir=raw, out=out, fetch=False)
    data = json.loads(out.read_text(encoding="utf-8"))
    assert len(data["pokemon"]) > 20 and data["moves"]
    printed = capsys.readouterr().out
    assert "wrote" in printed and "Nonexistmon" in printed and "PvP: great" in printed
    assert len(data["pvp"]["leagues"]) == 3 and data["eggs"]


def test_build_without_pvpoke_files_still_writes_the_page(tmp_path, capsys):
    raw = tmp_path / "raw"
    shutil.copytree(FIX, raw, ignore=shutil.ignore_patterns("pvpoke_*"))
    (raw / "gamemaster.json").write_bytes((FIX / "gm_small.json").read_bytes())
    write_feed(raw)
    data = build(raw_dir=raw, out=tmp_path / "data.json", fetch=False)
    assert data["pvp"]["leagues"] == [] and "PvP: unavailable" in capsys.readouterr().out


def test_pokemon_that_cannot_defend_gyms_get_no_defender_rating(by):
    # Megas/Primals revert, Shadows cannot be placed, Legendaries/Mythicals/Ultra Beasts are not deployable.
    for pid in ("CHARIZARD_MEGA_Y", "KYOGRE_PRIMAL", "MEW", "CHARIZARD_SHADOW", "MEWTWO", "LUGIA", "KARTANA"):
        assert by[pid]["defender"] == {"rating": 0, "fast": None, "charged": None}, pid
        assert by[pid]["defender_no_elite"]["rating"] == 0, pid
    assert by["CHARIZARD"]["defender"]["rating"] > 0 and by["BLISSEY"]["defender"]["rating"] > 0


def test_regional_evolution_lines_follow_the_regional_forms(gm_fx, names_fx):
    from pipeline.gamemaster import Evolution, GameMaster, Pokemon
    rows = [
        Pokemon("ZIGZAGOON", "ZIGZAGOON", 263, None, ("NORMAL",), 58, 80, 116,
                evolutions=(Evolution("LINOONE", 50),)),
        Pokemon("ZIGZAGOON_GALARIAN", "ZIGZAGOON", 263, "GALARIAN", ("DARK", "NORMAL"), 58, 80, 116,
                evolutions=(Evolution("LINOONE", 25, "GALARIAN"),)),
        Pokemon("LINOONE", "LINOONE", 264, None, ("NORMAL",), 142, 128, 186, parent="ZIGZAGOON"),
        Pokemon("LINOONE_GALARIAN", "LINOONE", 264, "GALARIAN", ("DARK", "NORMAL"), 142, 128, 186,
                parent="ZIGZAGOON", evolutions=(Evolution("OBSTAGOON", 100),)),
        Pokemon("OBSTAGOON", "OBSTAGOON", 862, None, ("DARK", "NORMAL"), 180, 194, 212, parent="ZIGZAGOON"),
    ]
    data = build_data(GameMaster(rows, {}, gm_fx.type_chart), names_fx, {}, built="2026-10-12")
    line = {r["id"]: r["get"]["evo_line"] for r in data["pokemon"]}
    assert [(e["id"], e["candy"]) for e in line["OBSTAGOON"]] == [
        ("ZIGZAGOON_GALARIAN", 25), ("LINOONE_GALARIAN", 100), ("OBSTAGOON", None)]
    assert [e["id"] for e in line["LINOONE"]] == ["ZIGZAGOON", "LINOONE"]


def test_evolution_target_form_falls_back_to_the_species_row(by):
    # Darumaka's branch names DARMANITAN_STANDARD; that form is the plain DARMANITAN row.
    assert [(e["id"], e["candy"]) for e in by["DARMANITAN"]["get"]["evo_line"]] == [("DARUMAKA", 50), ("DARMANITAN", None)]
    assert [e["id"] for e in by["DARMANITAN_GALARIAN_STANDARD"]["get"]["evo_line"]] == [
        "DARUMAKA_GALARIAN", "DARMANITAN_GALARIAN_STANDARD"]


def test_attacker_score_favours_two_moves_of_the_pokemons_own_type(by):
    c = {(m["fast"], m["charged"]): m for m in by["CHARIZARD"]["movesets"]}
    pure = c[("FIRE_SPIN_FAST", "BLAST_BURN")]
    mixed = c[("AIR_SLASH_FAST", "BLAST_BURN")]     # Flying fast move: STAB, but not super effective on a Fire-weak boss
    assert pure["stab2"] and not mixed["stab2"] and not mixed["pure"]
    assert pure["atk"] / pure["rating"] > mixed["atk"] / mixed["rating"]
    air = c[("AIR_SLASH_FAST", "AIR_CUTTER")]
    assert air["stab2"] and air["type"] == "FLYING"   # double STAB on its second type counts too
    assert all(m["atk"] >= m["rating"] for m in c.values())


def test_dynamax_rows(by):
    d = by["CHARIZARD"]["dynamax"]
    fire = next(m for m in d["max"] if m["type"] == "FIRE")
    assert fire["move"] == "VN_BM_001" and fire["fast"] == "FIRE_SPIN_FAST" and not fire["elite"]
    assert d["gmax"] == {"type": "FIRE", "move": "VN_BM_019", "dmg": d["gmax"]["dmg"]}
    assert d["gmax"]["dmg"] > fire["dmg"] > 0                     # G-Max power 450 vs Max Attack 350
    dragon = next(m for m in d["max"] if m["type"] == "DRAGON")    # Dragon Breath is Charizard's Elite TM fast move
    assert dragon["elite"] and dragon["dmg"] < fire["dmg"]         # no STAB
    assert by["BLISSEY"]["dynamax"]["bulk"] > d["bulk"] > 0
    for pid in ("CHARIZARD_SHADOW", "CHARIZARD_MEGA_Y", "MEWTWO"):
        assert by[pid]["dynamax"] is None, pid


def test_egg_pools_list_hatches_and_what_they_become(data):
    assert [(e["egg"], e["kind"]) for e in data["eggs"]] == [("2 km", "normal"), ("5 km", "adventure"), ("7 km", "gift")]
    charmander = data["eggs"][0]["hatches"][0]
    assert charmander == {"id": "CHARMANDER", "who": "Charmander", "shiny": True, "regional": False, "cp": 560,
                          "evolves": ["CHARIZARD"]}
    assert data["eggs"][1]["hatches"][0]["evolves"] == ["BLISSEY"]
    assert data["eggs"][2]["hatches"][0]["id"] == "DARUMAKA_GALARIAN"
    assert data["eggs"][2]["hatches"][0]["evolves"] == ["DARMANITAN_GALARIAN_STANDARD"]


def test_pvp_leagues_from_pvpoke(data, by):
    leagues = {lg["id"]: lg for lg in data["pvp"]["leagues"]}
    assert list(leagues) == ["great", "ultra", "master"] and leagues["great"]["cp"] == 1500
    ultra = {r["id"]: r for r in leagues["ultra"]["rows"]}
    assert {"GIRATINA", "GIRATINA_SHADOW", "MEWTWO_A", "RAICHU_ALOLA", "CHARIZARD_SHADOW"} <= set(ultra)
    assert leagues["ultra"]["rows"][0]["id"] == "GIRATINA"           # PvPoke order is kept
    for lg in leagues.values():
        assert all(r["id"] in by for r in lg["rows"])
        assert len({r["id"] for r in lg["rows"]}) == len(lg["rows"])
        assert [r["score"] for r in lg["rows"]] == sorted((r["score"] for r in lg["rows"]), reverse=True)
    chz = next(r for r in leagues["great"]["rows"] if r["id"] == "CHARIZARD")
    assert chz["fast"].endswith("_FAST") and chz["fast"] in data["moves"] and len(chz["charged"]) == 2
