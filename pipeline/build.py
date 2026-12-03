"""Assemble web/data.json from the Game Master, the name tables and the availability feed."""
from __future__ import annotations

import argparse
import datetime as dt
import json
from pathlib import Path

from .availability import FeedName, Hatch, Now, egg_sort_key, load_eggs, load_feed, match, resolver
from .fetch import RAW_DIR, fetch_all
from .gamemaster import TYPES, GameMaster, Pokemon, load
from .names import ART_URL, SPRITE_URL, TYPE_NAMES_FR, Names, load_names, move_name, pokemon_name, sprite_id
from .pvp import load_pvp
from .scoring import (DEFENDER_DELAY_MS, GMAX_POWER, LEVEL, MAX_ATTACK_POWER, SUPER_EFFECTIVE, Stats, bulk, combo,
                      defender_rating, level_stats, max_move_damage, typed_combo)

OUT = Path("web/data.json")


def _movesets(p: Pokemon, gm: GameMaster, stats: Stats) -> list[dict]:
    out = []
    for f_id in p.all_fast():
        f = gm.moves[f_id]
        for c_id in p.all_charged():
            c = gm.moves[c_id]
            neutral = combo(f, c, stats, p.types)
            if neutral.rating <= 0:
                continue
            # Counter score against a single-type boss of each type, in TYPES order (a list keeps data.json small).
            vs = [round(combo(f, c, stats, p.types, gm.type_chart[f.type][t], gm.type_chart[c.type][t]).rating, 1)
                  for t in TYPES]
            out.append({
                "fast": f_id, "charged": c_id, "type": c.type, "pure": f.type == c.type,
                "stab2": f.type == c.type and c.type in p.types,   # both moves of the Pokémon's own type
                "elite_tm": p.is_elite(f_id) or p.is_elite(c_id),
                "dps": round(neutral.dps, 1), "tdo": round(neutral.tdo), "rating": round(neutral.rating, 1),
                "atk": round(typed_combo(f, c, stats, p.types).rating, 1),   # as a c.type attacker vs a weak boss
                "vs": vs,
            })
    out.sort(key=lambda m: -m["rating"])
    return out


def can_defend_gym(p: Pokemon) -> bool:
    """Only deployable Pokémon (not Legendary/Mythical/UB per the Game Master) in normal form can be placed.

    Megas/Primals revert before they can be placed, and Shadow Pokémon cannot be placed in gyms.
    """
    return p.deployable and p.mega is None and not p.is_shadow


def _defender(p: Pokemon, gm: GameMaster, stats: Stats, *, allow_elite: bool) -> dict:
    if not can_defend_gym(p):
        return {"rating": 0, "fast": None, "charged": None}
    best: tuple[float, str, str] | None = None
    for f_id in p.all_fast():
        for c_id in p.all_charged():
            if not allow_elite and (p.is_elite(f_id) or p.is_elite(c_id)):
                continue
            s = combo(gm.moves[f_id], gm.moves[c_id], stats, p.types, extra_ms=DEFENDER_DELAY_MS)
            if best is None or s.dps > best[0]:
                best = (s.dps, f_id, c_id)
    if best is None or best[0] <= 0:
        return {"rating": 0, "fast": None, "charged": None}
    return {"rating": round(defender_rating(best[0], stats), 1), "fast": best[1], "charged": best[2]}


def _dynamax(p: Pokemon, gm: GameMaster, stats: Stats) -> dict | None:
    """Max Battle value: one Max Attack per fast-move type (its type is the fast move's), plus the G-Max move."""
    if not p.dynamax:
        return None
    fast_by_type: dict[str, tuple[str, bool]] = {}
    for f_id in p.all_fast():
        t, elite = gm.moves[f_id].type, p.is_elite(f_id)
        if t not in fast_by_type or (fast_by_type[t][1] and not elite):   # a regular move beats an Elite TM one
            fast_by_type[t] = (f_id, elite)
    max_moves = [{"type": t, "move": gm.max_moves.get(t), "fast": f_id, "elite": elite,
                  "dmg": max_move_damage(MAX_ATTACK_POWER, t, stats, p.types, SUPER_EFFECTIVE)}
                 for t, (f_id, elite) in sorted(fast_by_type.items())]
    gmax = None
    if p.gmax_move:
        t = gm.moves[p.gmax_move].type
        gmax = {"type": t, "move": p.gmax_move, "dmg": max_move_damage(GMAX_POWER, t, stats, p.types, SUPER_EFFECTIVE)}
    return {"max": max_moves, "gmax": gmax, "bulk": round(bulk(stats), 1)}


def _final_forms(start: str, children: dict[str, list[str]]) -> list[str]:
    """Fully evolved rows reachable from `start` (empty when it does not evolve)."""
    out, stack, seen = [], [start], set()
    while stack:
        cur = stack.pop()
        if cur in seen:
            continue
        seen.add(cur)
        kids = children.get(cur, [])
        if kids:
            stack.extend(reversed(kids))
        elif cur != start:
            out.append(cur)
    return out


def _eggs(hatches: list[tuple[FeedName, Hatch]], gm: GameMaster, names: Names,
          children: dict[str, list[str]]) -> list[dict]:
    """Egg pools, shortest distance first. Unknown names keep their feed name (the build log already lists them)."""
    resolve = resolver(gm.pokemon, names.species_en)
    pools: dict[tuple[str, str], list[dict]] = {}
    for fname, h in hatches:
        rows = resolve(fname)
        pool = pools.setdefault((h.egg, h.kind), [])
        if any(e["who"] == h.who for e in pool):
            continue
        rid = rows[0].id if rows else None
        pool.append({"id": rid, "who": h.who, "shiny": h.shiny, "regional": h.regional, "cp": h.cp,
                     "evolves": _final_forms(rid, children) if rid else []})
    ordered = sorted(pools.items(), key=lambda kv: egg_sort_key(*kv[0]))
    return [{"egg": egg, "kind": kind, "hatches": hs} for (egg, kind), hs in ordered]


def _sources(p: Pokemon) -> list[str]:
    if p.mega:
        return ["mega_energy"]
    if p.is_shadow:
        return ["rocket"]
    if p.mythical:
        return ["research"]
    if p.legendary:
        return ["raids"]
    return ["evolve"] if p.parent else ["wild", "eggs"]


def _child_of(gm: GameMaster) -> dict[str, tuple[str, int]]:
    """Row id -> (parent row id, candy), from evolutionBranch targets (form-aware: Galarian lines stay Galarian)."""
    ids = {p.id for p in gm.pokemon}
    child_of: dict[str, tuple[str, int]] = {}
    for p in gm.pokemon:
        if p.is_shadow or p.mega:
            continue
        for e in p.evolutions:
            target = f"{e.species}_{e.form}" if e.form else e.species
            if target not in ids:
                target = e.species if e.species in ids else None   # e.g. DARMANITAN_STANDARD is the DARMANITAN row
            if target and target != p.id:
                child_of.setdefault(target, (p.id, e.candy))
    return child_of


def _anchor_id(p: Pokemon) -> str:
    """The plain-form row a shadow or mega row belongs to."""
    if p.is_shadow:
        return p.id.removesuffix("_SHADOW")
    if p.mega:
        return p.id.removesuffix("_" + p.mega)
    return p.id


def _evo_line(p: Pokemon, by_id: dict[str, Pokemon], child_of: dict[str, tuple[str, int]],
              base_of: dict[str, Pokemon], names: Names) -> list[dict]:
    chain = [_anchor_id(p)]
    while chain[0] in child_of and child_of[chain[0]][0] not in chain:
        chain.insert(0, child_of[chain[0]][0])
    candies = [child_of[c][1] for c in chain[1:]]
    if len(chain) == 1:   # no branch points here: fall back to walking parentPokemonId by species
        cur = by_id.get(chain[0]) or p
        while cur.parent and cur.parent in base_of and base_of[cur.parent].id not in chain:
            parent = base_of[cur.parent]
            candies.insert(0, next((e.candy for e in parent.evolutions if e.species == cur.species), None))
            chain.insert(0, parent.id)
            cur = parent
    line = []
    for i, rid in enumerate(chain):
        row = p if i == len(chain) - 1 else by_id[rid]
        line.append({"id": row.id, "name_fr": pokemon_name(row, names, "fr"),
                     "sprite": SPRITE_URL.format(sprite_id(row, names)),
                     "candy": candies[i] if i < len(chain) - 1 else None})
    return line


def build_data(gm: GameMaster, names: Names, now_by_id: dict[str, list[Now]], built: str | None = None, *,
               pvp: list[dict] | None = None, hatches: list[tuple[FeedName, Hatch]] | None = None) -> dict:
    species_rows: dict[str, list[Pokemon]] = {}
    for p in gm.pokemon:
        species_rows.setdefault(p.species, []).append(p)
    base_of: dict[str, Pokemon] = {}
    for p in gm.pokemon:
        if p.form is None and not p.is_shadow and p.mega is None:
            base_of.setdefault(p.species, p)
    for p in gm.pokemon:
        base_of.setdefault(p.species, p)
    by_id = gm.by_id()
    child_of = _child_of(gm)
    children: dict[str, list[str]] = {}
    for target, (parent, _) in child_of.items():
        children.setdefault(parent, []).append(target)

    rows = []
    for p in gm.pokemon:
        stats = level_stats(p.base_atk, p.base_def, p.base_sta, shadow=p.is_shadow)
        sid = sprite_id(p, names)
        rows.append({
            "id": p.id, "species": p.species, "dex": p.dex, "form": p.form,
            "name_fr": pokemon_name(p, names, "fr"), "name_en": pokemon_name(p, names, "en"),
            "types": list(p.types),
            "flags": {"legendary": p.legendary, "mythical": p.mythical, "mega": p.mega is not None, "shadow": p.is_shadow},
            "stats": {"atk": p.base_atk, "def": p.base_def, "sta": p.base_sta},
            "lv": {"atk": round(stats.atk), "def": round(stats.dfn), "hp": stats.hp},
            "sprite": SPRITE_URL.format(sid), "art": ART_URL.format(sid),
            "forms": [q.id for q in species_rows[p.species] if q.id != p.id],
            "movesets": _movesets(p, gm, stats),
            "defender": _defender(p, gm, stats, allow_elite=True),
            "defender_no_elite": _defender(p, gm, stats, allow_elite=False),
            "dynamax": _dynamax(p, gm, stats),
            "get": {
                "evo_line": _evo_line(p, by_id, child_of, base_of, names),
                "buddy_km": p.buddy_km,
                "has_shadow": p.has_shadow or p.is_shadow,
                "megas": [f"{p.id}_{m}" for m in p.mega_ids],
                "sources": _sources(p),
                "now": [{"kind": n.kind, "label": n.label, "who": n.who} for n in now_by_id.get(p.id, [])],
            },
        })
    moves = {m.id: {"name_fr": move_name(m, names, "fr"), "name_en": move_name(m, names, "en"), "type": m.type,
                    "power": m.power, "dur": m.duration_ms, "energy": m.energy} for m in gm.moves.values()}
    return {
        "built": built or dt.date.today().isoformat(),
        "level": LEVEL,
        "types": [{"id": t, "name_fr": TYPE_NAMES_FR[t], "name_en": t.title()} for t in TYPES],
        "pokemon": rows,
        "moves": moves,
        "pvp": {"source": "PvPoke", "leagues": pvp or []},
        "eggs": _eggs(hatches or [], gm, names, children),
    }


def build(raw_dir: Path = RAW_DIR, out: Path = OUT, *, fetch: bool = True, force: bool = False) -> dict:
    if fetch:
        fetch_all(raw_dir, force=force)
    gm = load(raw_dir / "gamemaster.json")
    names = load_names(raw_dir)
    now_by_id, unmatched = match(gm.pokemon, names.species_en, load_feed(raw_dir))
    pvp, pvp_unmatched = load_pvp(raw_dir, gm)
    data = build_data(gm, names, now_by_id, pvp=pvp, hatches=load_eggs(raw_dir))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    rankable = sum(1 for r in data["pokemon"] if r["movesets"])
    dynamax = sum(1 for r in data["pokemon"] if r["dynamax"])
    leagues = ", ".join(f"{lg['id']} {len(lg['rows'])}" for lg in pvp) or "unavailable"
    print(f"wrote {out}: {len(data['pokemon'])} rows ({rankable} rankable, {dynamax} Dynamax), "
          f"{len(data['moves'])} moves, PvP: {leagues}, {len(data['eggs'])} egg pools, {out.stat().st_size // 1024} KB")
    if unmatched:
        print("feed names not matched:", ", ".join(sorted(set(unmatched))))
    if pvp_unmatched:
        print("PvPoke species not in the Game Master:", ", ".join(sorted(set(pvp_unmatched))))
    return data


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="Build web/data.json from the public Pokémon GO data sources.")
    ap.add_argument("--force", action="store_true", help="re-download every source even if cached")
    ap.add_argument("--no-fetch", action="store_true", help="use data/raw/ as is, never touch the network")
    args = ap.parse_args(argv)
    build(fetch=not args.no_fetch, force=args.force)


if __name__ == "__main__":
    main()
