'use strict';

// The game's own type colours; text on them is ink or white, whichever reads better.
const TYPE_COLORS = {BUG:'#90c12c',DARK:'#5a5366',DRAGON:'#0a6dc4',ELECTRIC:'#f3d23b',FAIRY:'#ec8fe6',FIGHTING:'#ce4069',FIRE:'#ff9c54',FLYING:'#8fa8dd',GHOST:'#5269ac',GRASS:'#63bb5b',GROUND:'#d97746',ICE:'#74cec0',NORMAL:'#9099a1',POISON:'#ab6ac8',PSYCHIC:'#f97176',ROCK:'#c7b78b',STEEL:'#5a8ea1',WATER:'#4d90d5'};
const WHITE_TEXT = new Set(['FIGHTING', 'POISON', 'GHOST', 'DRAGON', 'DARK']);
const STORAGE_KEY = 'goraid.settings';
const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="13" fill="#d3dcd8"/></svg>');
const STAT_MAX = {atk: 1, def: 1, sta: 1};

let DATA = null;
const BY_ID = new Map();
const TYPE_INDEX = {};     // type id -> position in each moveset's `vs` list
const memo = new Map();    // ranking cache, cleared whenever a filter changes
const state = {
  filters: {legendary: false, mythical: false, mega: false, shadow: false, elite: false},
  mode: 'attackers',
  topn: 25,
  sort: null,   // {key, dir}
};
const view = document.getElementById('view');

// ---------- settings persistence (per-viewer convenience; page works without it) ----------
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (s && s.filters) Object.assign(state.filters, s.filters);
    if (s && (s.mode === 'attackers' || s.mode === 'counters')) state.mode = s.mode;
    if (s && typeof s.topn === 'number') state.topn = s.topn;
  } catch (e) { /* private mode / blocked storage: defaults */ }
}
function saveSettings() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({filters: state.filters, mode: state.mode, topn: state.topn})); } catch (e) { /* ignore */ }
}

// ---------- helpers ----------
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])); }
function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
function typeName(t) { const x = DATA.types.find(y => y.id === t); return x ? x.name_fr : t; }
function tvars(t) { return `--t:${TYPE_COLORS[t]};--on-t:${WHITE_TEXT.has(t) ? '#fff' : '#1c3341'}`; }
function chip(t, extra) { return `<span class="chip ${extra || ''}" style="${tvars(t)}">${esc(typeName(t))}</span>`; }
function titleCase(id) { return String(id).replace(/_FAST$/, '').toLowerCase().split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '); }
function moveName(id) { const m = DATA.moves[id]; return m ? m.name_fr : (id ? titleCase(id) : '–'); }
function sprite(p, cls) {
  return `<img class="sprite ${cls || ''} ${p.flags.shadow ? 'is-shadow' : ''}" src="${p.flags.mega ? p.art : p.sprite}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${PLACEHOLDER}'">`;
}
function badges(p) {
  let b = '';
  if (p.flags.mega) b += '<span class="tag mega">Mega</span>';
  if (p.flags.shadow) b += '<span class="tag shadow">Shadow</span>';
  if (p.flags.mythical) b += '<span class="tag myth">Mythical</span>';
  else if (p.flags.legendary) b += '<span class="tag leg">Legendary</span>';
  return b;
}
function etm(elite) { return elite ? ' <span class="tag etm" title="Needs an Elite TM">Elite TM</span>' : ''; }
function stab2(ms) {
  return ms.stab2 ? ` <span class="tag stab2" style="${tvars(ms.type)}" title="Both moves are of the Pokémon's own type: same-type bonus on both, and both hit a weak boss super effectively">2×STAB</span>` : '';
}
const GMAX_TAG = ' <span class="tag gmax" title="Gigantamax: its G-Max move replaces Max Attack">G-Max</span>';
const DMAX_TAG = ' <span class="tag dmax" title="Can Dynamax in Max Battles">Dynamax</span>';
function bar(value, max, cls, digits) {
  const w = max > 0 ? Math.max(2, Math.round(value / max * 72)) : 0;
  return `<span class="bar ${cls || ''}" style="width:${w}px"></span>${value.toFixed(digits == null ? 1 : digits)}`;
}
function plural(n, word) { return `${n} ${word}${n === 1 ? '' : 's'}`; }
function pageHead({back, backText, type, title, count, note}) {
  return `<div class="page-head ${type ? 'typed-head' : ''}"${type ? ` style="${tvars(type)}"` : ''}>
    ${back ? `<a class="back" href="${back}">${esc(backText)}</a>` : ''}
    <div class="title-row"><h1>${title}</h1>${count != null ? `<span class="count">${count}</span>` : ''}</div>
    ${note ? `<p>${note}</p>` : ''}</div>`;
}
function pLink(id) { return `#p/${encodeURIComponent(id)}`; }
function nameCell(p, extra) { return `<a class="pname" href="${pLink(p.id)}">${sprite(p)}<span>${esc(p.name_fr)}</span>${badges(p)}${extra || ''}</a>`; }
function cached(key, fn) { if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); }
function table(head, body, type) {
  return `<div class="tbl"${type ? ` style="${tvars(type)}"` : ''}><table class="rk"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// ---------- ranking logic (all filtering happens here) ----------
function visible(p) {
  const f = state.filters;
  if (f.mega && p.flags.mega) return false;
  if (f.shadow && p.flags.shadow) return false;
  if (f.mythical && p.flags.mythical) return false;
  if (f.legendary && p.flags.legendary) return false;
  return true;
}
function legalMovesets(p) { return state.filters.elite ? p.movesets.filter(m => !m.elite_tm) : p.movesets; }
function defenderOf(p) { return state.filters.elite ? p.defender_no_elite : p.defender; }

// Attackers of a type are Pokémon of that type with a charged move of that type, scored against a boss weak to it
// (`atk`): a fast move of the same type is super effective too, so double-STAB movesets come out on top.
// Counters are any Pokémon, scored with each move's real effectiveness against a boss of that type (`vs`).
function bestMoveset(p, typeId, mode) {
  if (mode === 'attackers' && !p.types.includes(typeId)) return null;
  const ti = TYPE_INDEX[typeId];
  let best = null, score = 0;
  for (const m of legalMovesets(p)) {
    if (mode === 'attackers' && m.type !== typeId) continue;
    const s = mode === 'attackers' ? m.atk : m.vs[ti];
    if (s > score || (s === score && best && m.stab2 && !best.stab2)) { score = s; best = m; }
  }
  return best ? {ms: best, score} : null;
}
function rankedForType(typeId, mode) {
  mode = mode || state.mode;
  return cached(`type:${mode}:${typeId}`, () => {
    const rows = [];
    for (const p of DATA.pokemon) {
      if (!visible(p)) continue;
      const b = bestMoveset(p, typeId, mode);
      if (!b) continue;
      // Score = √(DPS × TDO) and TDO ∝ DPS, so the shown DPS/TDO are the neutral ones × (score / neutral rating).
      const k = b.ms.rating > 0 ? b.score / b.ms.rating : 1;
      rows.push({p, ms: b.ms, score: b.score, dps: b.ms.dps * k, tdo: b.ms.tdo * k});
    }
    return rows.sort((a, b) => b.score - a.score);
  });
}
function rankedGym() {
  return cached('gym', () => DATA.pokemon.filter(p => visible(p) && defenderOf(p).rating > 0)
    .sort((a, b) => defenderOf(b).rating - defenderOf(a).rating));
}
// Every Max Move a Dynamax Pokémon can use: Max Attack takes its fast move's type; a Gigantamax one has its G-Max move.
function maxOptions(p) {
  const d = p.dynamax;
  if (!d) return [];
  const out = d.max.filter(m => m.move && !(state.filters.elite && m.elite)).map(m => ({...m, gmax: false}));
  if (d.gmax) out.push({...d.gmax, fast: null, elite: false, gmax: true});
  return out;
}
function rankedMax(typeId) {
  return cached('max:' + typeId, () => {
    const rows = [];
    for (const p of DATA.pokemon) {
      if (!p.dynamax || !visible(p)) continue;
      for (const m of maxOptions(p)) if (m.type === typeId) rows.push({p, m, score: m.dmg});
    }
    return rows.sort((a, b) => b.score - a.score || b.p.dynamax.bulk - a.p.dynamax.bulk);
  });
}
function rankedTanks() {
  return cached('tanks', () => DATA.pokemon.filter(p => p.dynamax && visible(p)).sort((a, b) => b.dynamax.bulk - a.dynamax.bulk));
}
function rankedLeague(id) {
  return cached('pvp:' + id, () => {
    const lg = DATA.pvp.leagues.find(l => l.id === id);
    return lg ? lg.rows.map(r => ({...r, p: BY_ID.get(r.id)})).filter(r => r.p && visible(r.p)) : [];
  });
}
// 1-based position of a Pokémon in a ranked list (cached), or 0 when it is not in it.
function rankIn(key, rows, id) {
  const idx = cached('idx:' + key, () => {
    const m = new Map();
    rows().forEach((r, i) => { const pid = (r.p || r).id; if (!m.has(pid)) m.set(pid, i + 1); });
    return m;
  });
  return idx.get(id) || 0;
}
function topSlice(rows) { return state.topn > 0 ? rows.slice(0, state.topn) : rows; }
function applySort(rows) {
  if (!state.sort) return rows;
  const {key, dir} = state.sort;
  const val = r => key === 'name' ? r.p.name_fr : key === 'dps' ? r.dps : key === 'tdo' ? r.tdo : key === 'defend' ? defenderOf(r.p).rating : r.score;
  return rows.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
}
// One tile per type: the type's colour with its #1's artwork, then the top three.
function tileRow(p, how, score, n) {
  return `<a class="r" href="${pLink(p.id)}" title="${esc(p.name_fr)}">${n ? `<span class="n">${n}</span>` : ''}${sprite(p)}
    <span class="nm"><span class="who">${esc(p.name_fr)}</span><span class="how">${how}</span></span><b>${score}</b></a>`;
}
function typeCards(hrefOf, rowsOf, emptyText, noun, howOf) {
  return DATA.types.map(t => {
    const all = rowsOf(t.id);
    const top = all.slice(0, 3);
    const rows = top.map(r => tileRow(r.p, howOf(r), r.score.toFixed(0))).join('');
    const art = top.length ? `<img class="hero-art ${top[0].p.flags.shadow ? 'is-shadow' : ''}" src="${top[0].p.art}" alt="" loading="lazy" onerror="this.remove()">` : '';
    return `<div class="tcard" data-type="${t.id}" style="${tvars(t.id)}">
      <a class="hd" href="${hrefOf(t.id)}"><span class="tname">${esc(t.name_fr)}</span><span class="tcount">${plural(all.length, noun)}</span>${art}</a>
      <div class="rows">${rows || `<div class="empty">${emptyText}</div>`}</div>
      ${all.length > 3 ? `<a class="more" href="${hrefOf(t.id)}">All ${all.length}</a>` : ''}
    </div>`;
  }).join('');
}

// ---------- views ----------
function renderLanding() {
  const attackers = state.mode === 'attackers';
  view.innerHTML = `${pageHead({title: attackers ? 'Best attackers of each type' : 'Best counters to each boss type',
      note: attackers ? 'Pokémon of the type, using a move of that type, against a raid boss weak to it. Pick a type for the full ranking.'
                      : 'Any Pokémon, against a raid boss of the type. Pick a type for the full ranking.'})}
    <div class="tgrid">${typeCards(t => '#type/' + t, t => rankedForType(t), 'Nothing with the current filters', attackers ? 'attacker' : 'counter',
                                   r => esc(moveName(r.ms.charged)))}</div>`;
}

function renderType(typeId) {
  if (!TYPE_COLORS[typeId]) { view.innerHTML = pageHead({back: '#', backText: 'All types', title: 'Unknown type'}); return; }
  const all = rankedForType(typeId);
  const rows = applySort(topSlice(all.map((r, i) => ({...r, rank: i + 1}))));   // Top N first, then sort within it
  const max = all.length ? all[0].score : 0;
  const maxDef = Math.max(0, ...all.map(r => defenderOf(r.p).rating));
  const tn = esc(typeName(typeId));
  const attackers = state.mode === 'attackers';
  const title = attackers ? `Best ${tn} attackers` : `Best counters vs ${tn}`;
  const note = attackers
    ? `Scored against a raid boss weak to ${tn}: a fast move of that type is super effective too. <span class="tag stab2" style="${tvars(typeId)}">2×STAB</span> marks movesets where both moves are ${tn}.`
    : `Scored with each move's real effectiveness against a pure ${tn} raid boss. Any type can appear.`;
  const th = (key, label, num) => `<th data-sort="${key}" class="${num ? 'num ' : ''}${state.sort && state.sort.key === key ? (state.sort.dir > 0 ? 'asc' : 'desc') : ''}">${label}</th>`;
  const body = rows.map(r => `<tr>
      <td class="rank">${r.rank}</td><td>${nameCell(r.p)}</td>
      <td>${esc(moveName(r.ms.fast))}</td>
      <td>${esc(moveName(r.ms.charged))}${etm(r.ms.elite_tm)}${stab2(r.ms)}</td>
      <td class="num">${r.dps.toFixed(1)}</td><td class="num">${Math.round(r.tdo)}</td>
      <td class="score">${bar(r.score, max)}</td><td>${defenderOf(r.p).rating > 0 ? bar(defenderOf(r.p).rating, maxDef, 'def') : '–'}</td>
    </tr>`).join('');
  view.innerHTML = `
    ${pageHead({back: '#', backText: 'All types', type: typeId, title, count: `${all.length} Pokémon`, note})}
    ${table(`<th class="num">#</th>${th('name', 'Pokémon')}<th>Fast move</th><th>Charged move</th>${th('dps', 'DPS', 1)}${th('tdo', 'TDO', 1)}${th('score', attackers ? 'Attack' : 'Score')}${th('defend', 'Defend')}`, body, typeId)}`;
  view.querySelectorAll('th[data-sort]').forEach(h => h.addEventListener('click', () => {
    const key = h.dataset.sort;
    state.sort = state.sort && state.sort.key === key ? {key, dir: -state.sort.dir} : {key, dir: key === 'name' ? 1 : -1};
    renderType(typeId);
  }));
}

function renderGym() {
  const all = rankedGym();
  const rows = topSlice(all);
  const max = all.length ? defenderOf(all[0]).rating : 0;
  const body = rows.map((p, i) => {
    const d = defenderOf(p);
    return `<tr><td class="rank">${i + 1}</td><td>${nameCell(p)}</td><td>${esc(moveName(d.fast))}</td><td>${esc(moveName(d.charged))}</td><td class="score">${bar(d.rating, max)}</td></tr>`;
  }).join('');
  view.innerHTML = `${pageHead({title: 'Best gym defenders', count: `${all.length} Pokémon`,
      note: 'A heuristic, with bulk weighted 3:1 over damage. Only Pokémon the game lets you place in a gym: no Legendaries, Mythicals, Megas or Shadows.'})}
    ${table('<th class="num">#</th><th>Pokémon</th><th>Fast move</th><th>Charged move</th><th>Defend</th>', body)}`;
}

// --- Dynamax (Max Battles) ---
function renderDynamax(arg) {
  if (arg === 'tanks') { renderMaxTanks(); return; }
  if (arg) { renderMaxType(arg); return; }
  const allTanks = rankedTanks();
  const tanks = allTanks.slice(0, 10).map((p, i) => tileRow(p, `${p.lv.hp} HP, ${p.lv.def} defense`, p.dynamax.bulk.toFixed(0), i + 1)).join('');
  view.innerHTML = `
    ${pageHead({title: 'Dynamax and Max Battles',
      note: 'Only Pokémon that can Dynamax. Max Attack takes the type of the fast move you use; a Gigantamax Pokémon uses its G-Max move instead.'})}
    <h2 class="sec">Max attackers by Max Move type</h2>
    <p class="sec-note">Damage of one level-3 Max Move against a boss weak to it.</p>
    <div class="tgrid">${typeCards(t => '#dmax/' + t, rankedMax, 'No Dynamax Pokémon', 'option',
                                   r => r.m.gmax ? `<em>${esc(moveName(r.m.move))}</em>` : esc(moveName(r.m.move)))}</div>
    <h2 class="sec">Tanks and healers</h2>
    <p class="sec-note">Bulk is √(HP × Defense) at level ${DATA.level}: who lasts long enough to use Max Guard or Max Spirit.</p>
    <div class="tcard wide"><div class="rows">${tanks || '<div class="empty">Nothing with the current filters</div>'}</div>
      ${allTanks.length > 10 ? `<a class="more" href="#dmax/tanks">All ${allTanks.length}</a>` : ''}</div>`;
}

function renderMaxType(typeId) {
  if (!TYPE_COLORS[typeId]) { view.innerHTML = pageHead({back: '#', backText: 'All types', title: 'Unknown type'}); return; }
  const all = rankedMax(typeId);
  const max = all.length ? all[0].score : 0;
  const maxBulk = Math.max(0, ...all.map(r => r.p.dynamax.bulk));
  const tn = esc(typeName(typeId));
  const body = topSlice(all).map((r, i) => `<tr>
      <td class="rank">${i + 1}</td><td>${nameCell(r.p, r.m.gmax ? GMAX_TAG : '')}</td>
      <td>${esc(moveName(r.m.move))}</td>
      <td>${r.m.gmax ? '<span class="muted">Any</span>' : esc(moveName(r.m.fast)) + etm(r.m.elite)}</td>
      <td class="score">${bar(r.score, max, '', 0)}</td><td>${bar(r.p.dynamax.bulk, maxBulk, 'def', 0)}</td>
    </tr>`).join('');
  view.innerHTML = `
    ${pageHead({back: '#dmax', backText: 'Dynamax', type: typeId, title: `Best ${tn} Max attackers`, count: plural(all.length, 'option'),
      note: `Damage of one level-3 Max Move against a boss weak to ${tn}. A Pokémon can appear twice: once with Max Attack, once with its G-Max move.`})}
    ${table('<th class="num">#</th><th>Pokémon</th><th>Max Move</th><th>Fast move to use</th><th>Damage</th><th>Bulk</th>', body, typeId)}`;
}

function renderMaxTanks() {
  const all = rankedTanks();
  const max = all.length ? all[0].dynamax.bulk : 0;
  const body = topSlice(all).map((p, i) => `<tr><td class="rank">${i + 1}</td><td>${nameCell(p, p.dynamax.gmax ? GMAX_TAG : '')}</td>
      <td class="num">${p.lv.hp}</td><td class="num">${p.lv.def}</td><td class="score">${bar(p.dynamax.bulk, max, '', 0)}</td></tr>`).join('');
  view.innerHTML = `
    ${pageHead({back: '#dmax', backText: 'Dynamax', title: 'Dynamax tanks and healers', count: `${all.length} Pokémon`,
      note: `Bulk is √(HP × Defense) at level ${DATA.level}.`})}
    ${table('<th class="num">#</th><th>Pokémon</th><th class="num">HP</th><th class="num">Defense</th><th>Bulk</th>', body)}`;
}

// --- PvP leagues (PvPoke) ---
function renderPvP(arg) {
  const leagues = DATA.pvp.leagues;
  if (!leagues.length) {
    view.innerHTML = pageHead({title: 'PvP leagues', note: 'PvP rankings were unavailable when this data was built. Run the build again with a network connection to add them.'});
    return;
  }
  const lg = leagues.find(l => l.id === arg) || leagues[0];
  const all = rankedLeague(lg.id);
  const max = all.length ? all[0].score : 0;
  const tabs = leagues.map(l => `<a class="${l.id === lg.id ? 'on' : ''}" href="#pvp/${l.id}"><b>${esc(l.name)}</b><span class="cp">${l.cp < 10000 ? `Up to ${l.cp} CP` : 'No CP cap'}</span></a>`).join('');
  const body = topSlice(all).map((r, i) => `<tr>
      <td class="rank">${i + 1}</td><td>${nameCell(r.p)}</td>
      <td>${esc(moveName(r.fast))}</td>
      <td>${r.charged.map(c => esc(moveName(c))).join(', ')}${etm(r.elite_tm)}</td>
      <td class="score">${bar(r.score, max)}</td>
    </tr>`).join('');
  view.innerHTML = `
    ${pageHead({title: 'PvP leagues', count: `${all.length} Pokémon in ${esc(lg.name)}`,
      note: 'Recommended moveset and overall score from <a href="https://pvpoke.com/rankings/" target="_blank" rel="noopener"><u>PvPoke</u></a>, Open League, averaged over shield scenarios.'})}
    <nav class="seg" aria-label="League">${tabs}</nav>
    ${table('<th class="num">#</th><th>Pokémon</th><th>Fast move</th><th>Charged moves</th><th>Score</th>', body)}`;
}

// --- Eggs ---
function eggNote(pool) {
  if (pool.kind === 'adventure') return 'Adventure Sync weekly reward';
  if (pool.kind === 'gift') return 'From friends\' gifts';
  if (/^12\b/.test(pool.egg)) return 'Strange Egg, from Team GO Rocket leaders';
  return '';
}
// Its best use: highest rank as an attacker of one of its types, or in a PvP league.
function bestUse(p) {
  if (!p || !visible(p)) return null;
  let best = null;
  for (const t of p.types) {
    const r = rankIn('atk:' + t, () => rankedForType(t, 'attackers'), p.id);
    if (r && (!best || r < best.rank)) best = {rank: r, label: typeName(t) + ' attacker'};
  }
  for (const lg of DATA.pvp.leagues) {
    const r = rankIn('pvp:' + lg.id, () => rankedLeague(lg.id), p.id);
    if (r && (!best || r < best.rank)) best = {rank: r, label: lg.name};
  }
  return best;
}
function useTag(p) {
  const b = bestUse(p);
  if (!b) return '';
  const cls = b.rank <= 10 ? 'best' : b.rank <= 30 ? 'good' : '';
  return `<span class="use ${cls}" title="Its best ranking with the current filters">#${b.rank} ${esc(b.label)}</span>`;
}
function renderEggs() {
  const pools = DATA.eggs || [];
  if (!pools.length) { view.innerHTML = pageHead({title: 'Eggs', note: 'The current feed lists no eggs. Rebuild the data to refresh it.'}); return; }
  const cards = pools.map(pool => {
    const items = pool.hatches.map(h => {
      const p = h.id && BY_ID.get(h.id);
      const head = p ? `<a class="pname" href="${pLink(p.id)}">${sprite(p)}<span>${esc(p.name_fr)}</span></a>` : `<span class="pname"><img class="sprite" src="${PLACEHOLDER}" alt=""><span>${esc(h.who)}</span></span>`;
      const finals = h.evolves.map(id => BY_ID.get(id)).filter(Boolean);
      const shown = finals.slice(0, 3).map(q => `<a href="${pLink(q.id)}">${esc(q.name_fr)}</a>${useTag(q)}`).join('<br>');
      const evo = finals.length ? `<div class="evo-to">Evolves into ${shown}${finals.length > 3 ? `<br>and ${finals.length - 3} more` : ''}</div>`
        : (p ? `<div class="evo-to">${useTag(p) ? 'Ranks ' + useTag(p) : 'Does not evolve'}</div>` : '');
      return `<div class="hatch"><div class="hl">${head}${h.shiny ? '<span class="shiny" title="Can be shiny">✨</span>' : ''}${h.cp ? `<span class="cp">${h.cp} CP</span>` : ''}</div>${evo}</div>`;
    }).join('');
    const note = eggNote(pool);
    return `<section class="egg egg-${pool.kind}" data-egg="${esc(pool.egg)}" data-km="${parseInt(pool.egg, 10) || ''}">
      <div class="egg-hd"><span class="egg-icon" aria-hidden="true"></span><div><div class="km">${esc(pool.egg)}</div>${note ? `<div class="kind">${esc(note)}</div>` : ''}</div><span class="n-hatch" title="Possible hatches">${pool.hatches.length}</span></div>
      <div class="hatches">${items}</div>
    </section>`;
  }).join('');
  view.innerHTML = `
    ${pageHead({title: 'Eggs', note: `What each egg can hatch right now, from the LeekDuck feed (data built ${esc(DATA.built)}). Under each Pokémon: what it evolves into and its best ranking with the current filters. CP is the hatch CP at level 20, perfect IVs.`})}
    <div class="eggs">${cards}</div>`;
}

const SOURCE_LABELS = {wild: 'Wild', eggs: 'Eggs', evolve: 'Evolve', raids: 'Raids', research: 'Research',
                       rocket: 'Team GO Rocket', mega_energy: 'Mega Energy (Mega Raids)'};
const NOW_LABELS = {raid: 'Raid', egg: 'Egg', research: 'Research'};

function renderDetail(id) {
  const p = BY_ID.get(id);
  if (!p) { view.innerHTML = pageHead({back: '#', backText: 'All types', title: 'Pokémon not found', note: 'Search for it by its French or English name in the box above.'}); return; }
  const msets = legalMovesets(p);
  const hidden = !visible(p);

  const rankings = [];
  for (const t of DATA.types) {
    if (!p.types.includes(t.id) || !msets.some(m => m.type === t.id)) continue;
    const rows = rankedForType(t.id, 'attackers');
    const i = rows.findIndex(r => r.p.id === p.id);
    rankings.push({t: t.id, rank: i >= 0 ? i + 1 : null, of: rows.length});
  }
  const gym = rankedGym();
  const gi = gym.findIndex(q => q.id === p.id);
  const d = defenderOf(p);

  const vsOf = t => msets.length ? Math.max(...msets.map(m => m.vs[TYPE_INDEX[t]])) : 0;
  const vsMax = Math.max(1, ...DATA.types.map(t => vsOf(t.id)));
  const grid = DATA.types.map(t => {
    const v = vsOf(t.id);
    return `<div class="cell" style="${tvars(t.id)};opacity:${(0.3 + 0.7 * v / vsMax).toFixed(2)}" title="${esc(typeName(t.id))}: ${v.toFixed(1)}"><span>${esc(typeName(t.id)).slice(0, 4)}</span><b>${v.toFixed(0)}</b></div>`;
  }).join('');

  const forms = p.forms.map(fid => BY_ID.get(fid)).filter(Boolean)
    .map(q => `<a href="${pLink(q.id)}"><u>${esc(q.name_fr)}</u></a>`).join(', ');
  const msRow = m => `<div class="kv"><span>${chip(m.type, 'small')} ${esc(moveName(m.fast))} / ${esc(moveName(m.charged))}${etm(m.elite_tm)}${stab2(m)}</span><b>${m.rating.toFixed(1)}</b></div>`;
  const MS_SHOWN = 6;
  const msRows = msets.length
    ? msets.slice(0, MS_SHOWN).map(msRow).join('') + (msets.length > MS_SHOWN
      ? `<details class="more-ms"><summary>All ${msets.length} movesets</summary>${msets.slice(MS_SHOWN).map(msRow).join('')}</details>` : '')
    : '<div class="muted">No damaging moveset.</div>';
  const rankRows = rankings.map(r => `<div class="kv"><span>${esc(typeName(r.t))} attackers</span><b>${r.rank ? `#${r.rank} of ${r.of}` : '<span class="sub">Hidden by the filters</span>'}</b></div>`).join('');
  const pvpRows = DATA.pvp.leagues.map(lg => {
    const all = rankedLeague(lg.id);
    const i = all.findIndex(r => r.id === p.id);
    if (i < 0) return '';
    const r = all[i];
    return `<div class="kv"><span>${esc(lg.name)} <span class="sub">${esc(moveName(r.fast))} / ${r.charged.map(c => esc(moveName(c))).join(', ')}</span></span><b>#${i + 1} of ${all.length}</b></div>`;
  }).join('');

  let dmax = '';
  if (p.dynamax) {
    const opts = maxOptions(p).sort((a, b) => b.dmg - a.dmg);
    const rows = opts.map(m => {
      const list = rankedMax(m.type);
      const i = list.findIndex(r => r.p.id === p.id && r.m.gmax === m.gmax);
      const how = m.gmax ? GMAX_TAG : ` <span class="sub">with ${esc(moveName(m.fast))}</span>${etm(m.elite)}`;
      return `<div class="kv"><span>${chip(m.type, 'small')} ${esc(moveName(m.move))}${how}</span><b>${m.dmg} <span class="sub">${i >= 0 ? `#${i + 1} of ${list.length}` : ''}</span></b></div>`;
    }).join('');
    const tanks = rankedTanks();
    const ti = tanks.findIndex(q => q.id === p.id);
    dmax = `<div class="panel dmax"><h2>Max Battles</h2>${rows}
      <div class="kv"><span>Bulk, for tanking and healing</span><b>${p.dynamax.bulk.toFixed(0)} <span class="sub">${ti >= 0 ? `#${ti + 1} of ${tanks.length}` : ''}</span></b></div>
      <p class="note">Damage of one level-3 Max Move against a boss weak to it.</p></div>`;
  }

  const g = p.get;
  const evo = g.evo_line.map((e, i) => {
    const node = `<a class="evo-node ${e.id === p.id ? 'me' : ''}" href="${pLink(e.id)}"><img src="${e.sprite || PLACEHOLDER}" alt="" onerror="this.onerror=null;this.src='${PLACEHOLDER}'"><span>${esc(e.name_fr)}</span></a>`;
    const arrow = i < g.evo_line.length - 1 ? `<div class="arrow">${e.candy != null ? e.candy + ' candy' : ''}<br><span aria-hidden="true">→</span></div>` : '';
    return node + arrow;
  }).join('');
  const src = g.sources.map(s => `<span class="src">${SOURCE_LABELS[s] || s}</span>`).join('');
  const megas = g.megas.map(m => BY_ID.get(m)).filter(Boolean)
    .map(q => `<a href="${pLink(q.id)}"><u>${esc(q.name_fr)}</u></a>`).join(', ');
  const now = g.now.length
    ? g.now.map(n => `<div class="kv"><span>${NOW_LABELS[n.kind] || esc(n.kind)}: ${esc(n.who)}</span><b>${esc(n.label)}</b></div>`).join('')
    : '<div class="sub">Not in raids, eggs or research at the moment.</div>';

  // Its best placings across every list, shown under the name.
  const placings = [];
  for (const r of rankings) if (r.rank) placings.push({rank: r.rank, of: r.of, label: `${typeName(r.t)} attackers`});
  for (const lg of DATA.pvp.leagues) {
    const r = rankIn('pvp:' + lg.id, () => rankedLeague(lg.id), p.id);
    if (r) placings.push({rank: r, of: rankedLeague(lg.id).length, label: lg.name});
  }
  for (const m of maxOptions(p)) {
    const list = rankedMax(m.type);
    const i = list.findIndex(x => x.p.id === p.id && x.m.gmax === m.gmax);
    if (i >= 0) placings.push({rank: i + 1, of: list.length, label: `${typeName(m.type)} Max attackers`});
  }
  if (gi >= 0) placings.push({rank: gi + 1, of: gym.length, label: 'Gym defenders'});
  placings.sort((a, b) => a.rank - b.rank);
  const seen = new Set();
  const topPlacings = placings.filter(x => x.rank <= 50 && !seen.has(x.label) && seen.add(x.label)).slice(0, 4);
  const bestLine = topPlacings.length
    ? topPlacings.map(x => `<span class="b ${x.rank <= 10 ? 'hi' : ''}"><strong>#${x.rank}</strong><span>${esc(x.label)}</span></span>`).join('')
    : `<span class="none">${hidden ? 'Hidden by the current filters.' : 'Not in the top 50 of any ranking.'}</span>`;

  const statRow = (label, key, lvText) => `<span class="lbl">${label}</span><span class="val">${p.stats[key]}</span>
    <span class="meter"><i style="width:${Math.round(p.stats[key] / STAT_MAX[key] * 100)}%"></i></span><span class="lv">${lvText}</span>`;
  const [t1, t2] = [p.types[0], p.types[1] || p.types[0]];

  view.innerHTML = `
    <div class="detail">
      <div class="dp-head">
        <div class="art-stage" style="--t1:${TYPE_COLORS[t1]};--t2:${TYPE_COLORS[t2]}">
          <img class="art ${p.flags.shadow ? 'is-shadow' : ''}" src="${p.art}" alt="" onerror="this.onerror=null;this.src='${PLACEHOLDER}'">
        </div>
        <div class="dp-id">
          <div><h1>${esc(p.name_fr)}</h1><span class="en">${esc(p.name_en)}, No. ${String(p.dex).padStart(3, '0')}</span></div>
          <div class="chips">${p.types.map(t => chip(t, 'big')).join('')}${badges(p)}${p.dynamax ? DMAX_TAG : ''}${p.dynamax && p.dynamax.gmax ? GMAX_TAG : ''}</div>
          <div class="bestat" aria-label="Best placings">${bestLine}</div>
          <div class="stats">
            ${statRow('Attack', 'atk', `${p.lv.atk} at level ${DATA.level}`)}
            ${statRow('Defense', 'def', `${p.lv.def} at level ${DATA.level}`)}
            ${statRow('Stamina', 'sta', `${p.lv.hp} HP at level ${DATA.level}`)}
          </div>
          ${forms ? `<div class="sub">Other forms: ${forms}</div>` : ''}
          ${hidden ? '<div class="warn">Hidden from the rankings by the current filters.</div>' : ''}
        </div>
      </div>
      <div class="dp-cols">
        <div>
          <div class="panel"><h2>Best movesets</h2>${msRows}</div>
          <div class="panel"><h2>Rankings</h2>${rankRows}
            <div class="kv"><span>Gym defender</span><b>${d.rating ? `${d.rating.toFixed(1)} <span class="sub">${gi >= 0 ? `#${gi + 1} of ${gym.length}` : ''}</span>` : '–'}</b></div>
            ${pvpRows}
          </div>
          ${dmax}
          <div class="panel"><h2>Counter score by boss type</h2><div class="grid18">${grid}</div>
            <p class="note">Best moveset's rating against a single-type boss. It does not model the boss hitting back.</p></div>
        </div>
        <div>
          <div class="panel howto"><h2>How to get it</h2>
            <div class="evo">${evo}</div>
            ${g.buddy_km ? `<div class="kv"><span>Buddy distance</span><b>${g.buddy_km} km</b></div>` : ''}
            <div class="kv"><span>Shadow form</span><b>${g.has_shadow ? 'Yes, from Team GO Rocket' : 'No'}</b></div>
            ${megas ? `<div class="kv"><span>Mega</span><b class="wrap">${megas}, with Mega Energy from Mega Raids</b></div>` : ''}
            ${p.dynamax ? '<div class="kv"><span>Dynamax</span><b>From Max Battles at Power Spots</b></div>' : ''}
            <div class="srcs">${src}</div>
            <div class="live"><h3>Right now</h3>${now}<div class="sub">From the LeekDuck feed, data built ${esc(DATA.built)}.</div></div>
          </div>
        </div>
      </div>
    </div>`;
}

// ---------- routing & controls ----------
const TABS = {type: 'types', p: 'types', gym: 'gym', dmax: 'dmax', pvp: 'pvp', eggs: 'eggs'};
function route() {
  if (!DATA) return;
  const [kind, arg] = location.hash.replace(/^#/, '').split('/');
  const tab = TABS[kind] || 'types';
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  document.getElementById('mode').hidden = tab !== 'types';   // Attackers / Counters only applies to type rankings
  // "Show top N" only applies to the long ranking tables, not to the overview pages.
  document.getElementById('topn-wrap').hidden = !((kind === 'type' && arg) || kind === 'gym' || kind === 'pvp' || (kind === 'dmax' && arg));
  if (kind === 'type' && arg) renderType(arg);
  else if (kind === 'p' && arg) renderDetail(decodeURIComponent(arg));
  else if (kind === 'gym') renderGym();
  else if (kind === 'dmax') renderDynamax(arg);
  else if (kind === 'pvp') renderPvP(arg);
  else if (kind === 'eggs') renderEggs();
  else renderLanding();
  window.scrollTo(0, 0);
}

function bindControls() {
  document.querySelectorAll('input[data-filter]').forEach(cb => {
    cb.checked = !!state.filters[cb.dataset.filter];
    cb.addEventListener('change', () => { state.filters[cb.dataset.filter] = cb.checked; memo.clear(); saveSettings(); route(); });
  });
  const modeBtns = document.querySelectorAll('#mode button');
  const paintMode = () => modeBtns.forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
  modeBtns.forEach(b => b.addEventListener('click', () => { state.mode = b.dataset.mode; paintMode(); saveSettings(); route(); }));
  paintMode();
  const topn = document.getElementById('topn');
  topn.value = String(state.topn);
  topn.addEventListener('change', () => { state.topn = Number(topn.value); saveSettings(); route(); });
}

function bindSearch() {
  const input = document.getElementById('search');
  const list = document.getElementById('search-results');
  let results = [];
  const hide = () => { list.hidden = true; };
  const show = () => {
    const q = norm(input.value.trim());
    if (!q || !DATA) { hide(); return; }
    const score = p => {
      const fr = norm(p.name_fr), en = norm(p.name_en);
      if (fr.startsWith(q) || en.startsWith(q)) return 0;
      if (fr.includes(q) || en.includes(q)) return 1;
      return -1;
    };
    results = DATA.pokemon.map(p => ({p, s: score(p)})).filter(x => x.s >= 0)
      .sort((a, b) => a.s - b.s || a.p.dex - b.p.dex || a.p.id.localeCompare(b.p.id))
      .slice(0, 8).map(x => x.p);
    list.innerHTML = results.map(p => `<li><a href="${pLink(p.id)}">${sprite(p)}<span>${esc(p.name_fr)}</span><span class="muted">${esc(p.name_en)}</span>${badges(p)}</a></li>`).join('')
      || '<li class="muted">No match</li>';
    list.hidden = false;
  };
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && results.length) { location.hash = pLink(results[0].id); input.blur(); hide(); }
    if (e.key === 'Escape') { hide(); input.blur(); }
  });
  list.addEventListener('click', () => { hide(); input.value = ''; });
  document.addEventListener('click', e => { if (!e.target.closest('.search')) hide(); });
}

async function init() {
  loadSettings();
  bindControls();
  try {
    const resp = await fetch('data.json');
    if (!resp.ok) throw new Error(resp.status + ' ' + resp.statusText);
    DATA = await resp.json();
  } catch (e) {
    view.innerHTML = `<p class="error">Could not load data.json (${esc(e.message)}). Run <code>uv run python -m pipeline.build</code> and serve the <code>web/</code> folder over HTTP.</p>`;
    return;
  }
  for (const p of DATA.pokemon) BY_ID.set(p.id, p);
  DATA.types.forEach((t, i) => { TYPE_INDEX[t.id] = i; });
  DATA.pvp = DATA.pvp || {leagues: []};
  bindSearch();
  for (const p of DATA.pokemon) for (const k of ['atk', 'def', 'sta']) STAT_MAX[k] = Math.max(STAT_MAX[k], p.stats[k]);
  document.getElementById('built').innerHTML = `<span>Data built ${esc(DATA.built)}</span><span>Level ${DATA.level}, perfect IVs</span>
    <span>Raid numbers are comboDPS estimates, not battle simulations</span>
    <span>PvP rankings from <a href="https://pvpoke.com" target="_blank" rel="noopener">PvPoke</a>, egg and event data from LeekDuck</span>`;
  window.addEventListener('hashchange', route);
  route();
}

init();
