# Pokémon GO Raid Helper 🔥⚔️

> **"Is this one a keeper, or can I transfer it?"**
> One page, French names, an answer in two clicks.

My partner plays Pokémon GO. Their storage is always full, and every cleanup
turns into the same conversation: *"Is Ossatueur good? What about this Dracaufeu? Do I
keep the shiny one or the one with better stats?"* The answers exist, but they're spread
across English-only sites full of ads, tabs and acronyms.

So this is a tiny, friendly, **French-first** page that answers it quickly:

- 🗂️ **Browse by type.** All 18 types on one screen with the top 3 of each and their sprites.
  Click a type to see the full ranking.
- 🔍 **Search any Pokémon** in French or English. "Dracaufeu" and "Charizard" both work.
- ⭐ **See its rating at a glance.** Its best moves, where it ranks for its type, in each PvP league,
  in Max Battles, and whether it's worth leaving in a gym.
- 💥 **Dynamax.** The best Max Battle attackers for each Max Move type (Gigantamax included), and the
  bulkiest tanks and healers.
- 🏆 **PvP.** The top Pokémon of the Great, Ultra and Master League, with the moveset to teach them.
- 🥚 **Eggs.** What each egg (2 km to 12 km, Adventure Sync, gifts) can hatch right now, what each
  baby evolves into, and how good that final form is.
- 🥚 **Find out how to get it.** The evolution line with candy costs, the buddy distance, whether a
  shadow or Mega exists, and what's **in raids, eggs or research right now**.
- 🎚️ **Filter to what you actually own.** Hide Legendaries, Mythicals, Megas, Shadows or
  Elite-TM moves, and the rankings recompute instantly.

The rule of thumb: **if it shows up near the top of a type you raid with, or of a PvP league you play, keep it.**

## 👉 Open it: https://arthurg-data.github.io/pokemon-go-ranking/

Bookmark it on your phone. The data rebuilds every morning, so *Right now* always shows the current raids, eggs and research.

## How to use it: the storage-cleanup routine

**1. Set the filters to match your collection.** No Legendaries in the box? Tick *Legendary*.
No Mega Energy? Tick *Mega*. Every list then shows only Pokémon you could actually own.

**2. Look at the types you raid with.** The landing page shows the top 3 for every type.

![All 18 types with the top 3 attackers of each](docs/screenshots/1-types.png)

**3. Open a type to see the full ranking.** Here are the Water attackers with Legendaries and Megas hidden.
Each row shows the best moveset, an *Elite TM* badge if that moveset needs one, the attack score and the gym score.

![Water attackers, Legendaries and Megas hidden](docs/screenshots/2-type-table.png)

**4. Not sure about one Pokémon? Search it.** French or English, with or without accents.

![Searching "ossa" finds Ossatueur and its forms](docs/screenshots/3-search.png)

**5. Read its card and decide.** Ossatueur (Marowak) ranks only **#80 of 137** Ground attackers and #373 of 965 as a gym defender,
so it's no raid attacker. But it's **#16 of 1146 in the Great League**: keep one with low CP for PvP and transfer the rest.
The *How to get it* box also tells you it takes 50 Osselait candy, and that there's a shadow
version from Team GO Rocket if you want a stronger one later.

![Ossatueur detail: movesets, rankings, counter grid, how to get it](docs/screenshots/4-detail.png)

**6. Getting ready for a Max Battle?** The *Dynamax* tab shows the best Max attackers for each type
(the Max Move takes the type of the fast move) and the bulkiest tanks and healers.

![Dynamax: best Max attackers per type, and tanks](docs/screenshots/6-dynamax.png)

**7. Playing PvP?** The *PvP* tab lists the best Pokémon of each league with the moveset to teach them.

![Great League ranking](docs/screenshots/7-pvp.png)

**8. Which egg should go in the incubator?** The *Eggs* tab lists what each egg can hatch right now,
what each one evolves into, and its best ranking. A filled badge means top 10.

![Egg pools with final evolutions and rankings](docs/screenshots/8-eggs.png)

**Bonus: find what to leave in gyms.** The *Gym defenders* tab ranks the bulkiest Pokémon you can place.

![Best gym defenders](docs/screenshots/5-gym.png)

## Why it's fun

- 🧮 **The numbers are real.** Raid, gym and Max Battle ratings are computed from the game's own data file (the
  "Game Master") with the community's standard DPS / TDO formulas. They aren't copied from a site.
  PvP is the exception: a good PvP ranking needs a full battle simulator, so those come from
  [PvPoke](https://pvpoke.com), the community reference (open source, MIT).
- 🇫🇷 **Everything is in French.** Pokémon and moves use their official French names,
  so *Rafale Feu* and *Danse Flammes*, never "Blast Burn". (G-Max moves are the exception: PokeAPI has no
  French names for them, so they stay in English, like *G-Max Wildfire*.)
- 🌍 **It stays current.** One command re-downloads the game data and the live event feed.
- 🪶 **It's tiny.** A Python script builds one JSON file, and a single HTML page reads it.
  No server, no framework, no account.

## 🤖 100% vibe coded

Every line here was written by Claude (Claude Code), from brainstorming and mockups
to the spec, the plan, the code and the tests. The human described what their partner needed,
picked between options, and said "looks good!". The design notes and plan it worked from are in
[`docs/superpowers/`](docs/superpowers/).

It still has real tests: 88 of them, including headless-browser checks of every tab and of the phone layout.

## Run it locally

You only need this to work on the code. Everyone else can use the link above.

```bash
uv sync
uv run python -m pipeline.build        # downloads the data (cached 24h) and writes web/data.json
python3 -m http.server -d web 8000     # then open http://localhost:8000
```

`--force` re-downloads everything, and `--no-fetch` rebuilds offline from `data/raw/`.

## How the ratings work

The rule of thumb above rests on these scores.

- **Attack.** Each Pokémon is scored at level 50 with perfect IVs, against a reference boss with defense 180.
  - **DPS** (damage per second) comes from the comboDPS formula, with the ×1.2 bonus when a move matches
    the Pokémon's type.
  - **TDO** (total damage before fainting) is DPS multiplied by how long the Pokémon survives.
  - **The score is `√(DPS × TDO)`**, so hitting hard and staying alive count equally.
  - **Attackers** of a type are Pokémon *of that type* using a charged move of that type. A Dragon with Hydro Pump
    is not a Water attacker.
  - Attackers are scored **against a boss weak to that type** (×1.6), because that's the boss you'd bring them to.
    A fast move of the same type is then super effective too, so a moveset whose **two moves share the Pokémon's
    own type** wins over one with an off-type fast move. It's marked **2×STAB**. For example Métalosse (Metagross)
    is ranked with Pisto-Poing / Poing Météore as a Steel attacker, not Taillade / Poing Météore.
  - **Counters** to a type are any Pokémon. Type effectiveness against that boss (×1.6 super effective,
    ×0.625 or ×0.39 resisted) is applied to DPS, TDO and the score.
- **Defend.** This is a gym heuristic: `(HP × defense)^0.75 × DPS^0.25`, so bulk matters more than damage.
  Only Pokémon the game lets you place in a gym get one. Legendaries, Mythicals, Ultra Beasts, Megas and Shadows
  can't defend, so they show a dash.
- **Dynamax.** Only Pokémon the Game Master marks as Dynamax-capable. Max Attack takes the type of the fast move,
  with power 350 at move level 3; a Gigantamax Pokémon's G-Max move has power 450 and a fixed type. The score is the
  damage of one Max Move against a boss weak to it, with the ×1.2 bonus when the type matches the Pokémon.
  **Tanks and healers** are ranked by bulk, `√(HP × defense)`.
- **PvP.** Taken as is from PvPoke's Open League rankings (score and recommended moveset), refreshed with the data.
  Filters still apply, and *Elite TM* marks a moveset that needs an Elite TM.
- **Eggs.** The LeekDuck feed says what each egg can hatch. The page follows each one's evolution line to its final
  form(s) and shows that form's best ranking, as an attacker of one of its types or in a PvP league.

These are estimates to help you decide what to keep, not battle simulations.

## Data sources

| Source | Used for |
|---|---|
| [PokeMiners Game Master](https://github.com/PokeMiners/game_masters) | stats, moves, forms, type chart |
| [PokeAPI](https://github.com/PokeAPI/pokeapi) CSVs and sprites | French and English names, images |
| [ScrapedDuck](https://github.com/bigfoott/ScrapedDuck) (LeekDuck feed) | current raids, egg pools and research |
| [PvPoke](https://github.com/pvpoke/pvpoke) rankings (MIT) | Great, Ultra and Master League rankings. Optional: the page still builds without them |

Pokémon and Pokémon GO are trademarks of Nintendo, The Pokémon Company and Niantic.
This is an unofficial fan project.

## Tests

```bash
uv run pytest                           # unit tests and browser tests
uv run playwright install chromium      # once, for the browser tests
uv run python scripts/make_fixtures.py  # regenerate test fixtures after a Game Master update
```
