"""PvP league rankings from PvPoke (open source, MIT), matched to our rows by dex, base stats and types."""
from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

from .gamemaster import GameMaster, Pokemon

LEAGUES = [("great", "Great League", 1500), ("ultra", "Ultra League", 2500), ("master", "Master League", 10000)]
GAMEMASTER_FILE = "pvpoke_gamemaster.json"
RANKINGS_FILE = "pvpoke_rankings_{cp}.json"
REGIONS = {"ALOLAN": "ALOLA", "PALDEAN": "PALDEA"}   # PvPoke spelling -> Game Master form spelling


def _guess_id(species_id: str) -> str:
    """'marowak_alolan_shadow' -> 'MAROWAK_ALOLA_SHADOW' (our row id when the forms line up)."""
    return "_".join(REGIONS.get(w, w) for w in species_id.upper().split("_"))


def _stat_key(dex: int, atk: int, dfn: int, sta: int, types, shadow: bool) -> tuple:
    return dex, atk, dfn, sta, tuple(sorted(t.upper() for t in types if t and t != "none")), shadow


def species_matcher(pokemon: list[Pokemon], pv_species: dict[str, dict]) -> Callable[[str], Pokemon | None]:
    """PvPoke speciesId -> our row. Stats pin the form down; the id spelling breaks ties (Kyurem Black/White)."""
    index: dict[tuple, list[Pokemon]] = {}
    for p in pokemon:
        index.setdefault(_stat_key(p.dex, p.base_atk, p.base_def, p.base_sta, p.types, p.is_shadow), []).append(p)

    def find(species_id: str) -> Pokemon | None:
        shadow = species_id.endswith("_shadow")
        entry = pv_species.get(species_id.removesuffix("_shadow")) or pv_species.get(species_id)
        if not entry:
            return None
        b = entry["baseStats"]
        rows = index.get(_stat_key(entry["dex"], b["atk"], b["def"], b["hp"], entry.get("types", []), shadow), [])
        if len(rows) <= 1:
            return rows[0] if rows else None
        guess = _guess_id(species_id)
        return (next((r for r in rows if r.id == guess), None)
                or next((r for r in rows if r.form is None), None) or min(rows, key=lambda r: r.id))

    return find


def _move_id(move: str, gm: GameMaster, fast: bool) -> str:
    """PvPoke drops the _FAST suffix; map back to Game Master ids so the page can show French names."""
    if fast and f"{move}_FAST" in gm.moves:
        return f"{move}_FAST"
    return move


def load_pvp(raw_dir: Path, gm: GameMaster) -> tuple[list[dict], list[str]]:
    """One ranked list per league, best first. Empty when the PvPoke files could not be downloaded."""
    gm_path = raw_dir / GAMEMASTER_FILE
    paths = [raw_dir / RANKINGS_FILE.format(cp=cp) for _, _, cp in LEAGUES]
    if not gm_path.exists() or not all(p.exists() for p in paths):
        return [], []
    pv = json.loads(gm_path.read_text(encoding="utf-8"))
    pv_species = {e["speciesId"]: e for e in (pv["pokemon"] if isinstance(pv, dict) else pv)}
    find = species_matcher(gm.pokemon, pv_species)

    leagues, unmatched = [], []
    for (lid, name, cp), path in zip(LEAGUES, paths):
        ranked, seen = [], set()
        for r in json.loads(path.read_text(encoding="utf-8")):
            row = find(r["speciesId"])
            if row is None:
                unmatched.append(r["speciesId"])
                continue
            if row.id in seen:
                continue
            seen.add(row.id)
            fast, *charged = r.get("moveset") or [None]
            fast = _move_id(fast, gm, True) if fast else None
            charged = [_move_id(c, gm, False) for c in charged if c]
            ranked.append({
                "id": row.id, "score": r["score"], "fast": fast, "charged": charged,
                "elite_tm": any(row.is_elite(m) for m in [fast, *charged] if m),
            })
        leagues.append({"id": lid, "name": name, "cp": cp, "rows": ranked})
    return leagues, unmatched
