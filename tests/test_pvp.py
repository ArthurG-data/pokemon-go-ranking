import json

from pipeline.gamemaster import GameMaster, Pokemon
from pipeline.pvp import _guess_id, load_pvp, species_matcher
from tests.conftest import FIX


def test_guess_id_uses_game_master_region_spelling():
    assert _guess_id("marowak_alolan_shadow") == "MAROWAK_ALOLA_SHADOW"
    assert _guess_id("stunfisk_galarian") == "STUNFISK_GALARIAN"
    assert _guess_id("kyurem_white") == "KYUREM_WHITE"


def _pv(sid, dex, atk, dfn, hp, *types):
    return {"speciesId": sid, "dex": dex, "baseStats": {"atk": atk, "def": dfn, "hp": hp}, "types": [*types, "none"]}


def test_matcher_uses_stats_then_spelling():
    rows = [Pokemon("KYUREM_BLACK", "KYUREM", 646, "BLACK", ("DRAGON", "ICE"), 310, 183, 245),
            Pokemon("KYUREM_WHITE", "KYUREM", 646, "WHITE", ("DRAGON", "ICE"), 310, 183, 245),
            Pokemon("GIRATINA", "GIRATINA", 487, None, ("GHOST", "DRAGON"), 187, 225, 284),
            Pokemon("GIRATINA_SHADOW", "GIRATINA", 487, None, ("GHOST", "DRAGON"), 187, 225, 284, is_shadow=True)]
    pv = {e["speciesId"]: e for e in [_pv("kyurem_black", 646, 310, 183, 245, "dragon", "ice"),
                                      _pv("kyurem_white", 646, 310, 183, 245, "ice", "dragon"),
                                      _pv("giratina_altered", 487, 187, 225, 284, "ghost", "dragon")]}
    find = species_matcher(rows, pv)
    assert find("kyurem_white").id == "KYUREM_WHITE" and find("kyurem_black").id == "KYUREM_BLACK"
    assert find("giratina_altered").id == "GIRATINA"                 # Altered is the plain row in our data
    assert find("giratina_altered_shadow").id == "GIRATINA_SHADOW"
    assert find("kyurem_black_shadow") is None                       # no shadow row for it
    assert find("nonexistmon") is None


def test_load_pvp_reports_unmatched_and_skips_duplicates(gm_fx, tmp_path):
    for f in FIX.glob("pvpoke_*"):
        (tmp_path / f.name).write_bytes(f.read_bytes())
    great = json.loads((tmp_path / "pvpoke_rankings_1500.json").read_text())
    great.insert(0, {"speciesId": "nonexistmon", "score": 99, "moveset": ["TACKLE", "STRUGGLE"]})
    great.append(dict(great[1], score=1))                            # same species twice: keep the higher one
    (tmp_path / "pvpoke_rankings_1500.json").write_text(json.dumps(great))
    leagues, unmatched = load_pvp(tmp_path, gm_fx)
    assert unmatched == ["nonexistmon"]
    ids = [r["id"] for r in leagues[0]["rows"]]
    assert len(ids) == len(set(ids)) and leagues[0]["rows"][-1]["score"] > 1


def test_load_pvp_without_files_is_empty(tmp_path):
    assert load_pvp(tmp_path, GameMaster([], {})) == ([], [])
