// Reads a released version of the game (the JSON files made from its finished ROM) and what the public website shows, and
// turns them into plain tables: species, forms, moves, abilities, items, learnsets. Nothing here is written by hand, so a
// new release needs no edit: build.mjs --release <folder>.
//
// Only what the public POKEDEX tab shows gets in: the list of species comes from site/index.html, and a move or an ability
// only when one of those species has it. Rows of the release that nobody public has are never copied, not even their names.
import fs from "node:fs";
import path from "node:path";
import {Dex, toID} from "@pkmn/sim";

const HERE = import.meta.dirname;
export const ROOT = path.resolve(HERE, "../..");
const read = f => JSON.parse(fs.readFileSync(f, "utf8"));
const STATS = ["hp", "atk", "def", "spa", "spd", "spe"];
const SITE_STATS = ["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"];
const straight = s => String(s).replace(/[’‘]/g, "'");

/** The data inside the public page (const DEX = {...}). */
export function readSite() {
  const page = fs.readFileSync(path.join(ROOT, "site/index.html"), "utf8");
  const from = page.indexOf("const DEX = ") + 12, to = page.indexOf(";\n", from);
  return JSON.parse(page.slice(from, to));
}

export function readRelease(dir, facts = {}) {
  const names = read(path.join(HERE, "names.json")), site = readSite(), fresh = facts.new || {};
  const rows = read(path.join(dir, "species.json")), moveRows = read(path.join(dir, "moves.json"));
  const abilityRows = read(path.join(dir, "abilities.json")), itemRows = read(path.join(dir, "items.json"));
  const meta = read(path.join(dir, "meta.json"));
  const S = new Map(rows.map(r => [r.id, r])), M = new Map(moveRows.map(r => [r.id, r])), A = new Map(abilityRows.map(r => [r.id, r]));
  const problems = [];

  // ---- which row of the release is which of our Pokemon (by name, types and stats; never by number, numbers may move)
  const taken = new Set(), unnamed = rows.filter(r => r.name.startsWith("#"));
  const same = (r, types, stats) => r.types.join() === types.join() && r.stats.join() === stats.join();
  const statsOf = d => SITE_STATS.map(k => Number((d.base_stats || {})[k]) || 0);
  function find(label, wanted, types, stats) {
    const lower = wanted.map(n => n.toLowerCase()), named = rows.filter(r => lower.includes(r.name.toLowerCase()) && !taken.has(r.id));
    const pool = named.filter(r => same(r, types, stats)).concat(unnamed.filter(r => !taken.has(r.id) && same(r, types, stats)));
    if (pool.length) { taken.add(pool[0].id); return pool[0]; }
    // the website may be newer than the release: the release wins, the row is found by its name alone
    if (named.length === 1) { taken.add(named[0].id); problems.push(`note: ${label} has other stats or types on the website than in the release`); return named[0]; }
    problems.push(`MISSING: ${label} is not in the release`);
    return null;
  }
  const species = {}, bySid = {}, byRow = new Map();
  const abilityName = id => { const a = A.get(id), n = a && (names.abilities[a.name] || a.name); return n ? straight(n) : ""; };
  const moveName = id => { const m = M.get(id); return m ? straight(names.moves[m.name] || m.name) : ""; };
  const gender = text => text === "genderless" ? {gender: "N"} : text === "always male" ? {gender: "M"} : text === "always female" ? {gender: "F"}
    : (f => ({genderRatio: {M: 1 - f, F: f}}))((parseFloat(text) || 50) / 100);
  function add(sid, name, row, extra) {
    const slots = row.abilitySlots.length ? row.abilitySlots : row.abilityIds, ab = {};
    ab[0] = abilityName(slots[0]) || "No Ability";
    if (slots[1] && slots[1] !== slots[0]) ab[1] = abilityName(slots[1]);
    if (row.hiddenAbilityId && !slots.includes(row.hiddenAbilityId)) ab.H = abilityName(row.hiddenAbilityId);
    const s = species[toID(name)] = Object.assign({num: 3000 + Number(extra.dex), name, sid, row: row.id, types: row.types,
      baseStats: Object.fromEntries(STATS.map((k, i) => [k, row.stats[i]])), abilities: ab, weightkg: (row.weight || 0) / 10, heightm: (row.height || 0) / 10,
      eggGroups: ["Undiscovered"], gen: 9}, gender(row.gender), extra.fields || {});
    if (row.stats[0] === 1) s.maxHP = 1;
    byRow.set(row.id, s);
    return s;
  }
  const list = [...site.species].sort((a, b) => a.data.dex - b.data.dex);
  // the bases first, so that a form never takes its base's row
  for (const e of list) {
    const d = e.data, short = d.name.replace(/^Sigmanian /, "");
    const row = find(d.name, [d.name, short], d.types || [], statsOf(d));
    if (row) bySid[e.id] = add(e.id, d.name, row, {dex: d.dex});
  }
  for (const e of list) for (const f of e.data.forms || []) {
    const base = bySid[e.id];
    if (!f || !f.sid || !base) continue;
    const looks = !f.base_stats && !f.types && !f.abilities;
    const row = find(`${e.data.name} (${f.name})`, [e.data.name], f.types || e.data.types, f.base_stats ? statsOf(f) : statsOf(e.data));
    if (!row) continue;
    const forme = straight(f.name).trim().replace(/\s+/g, "-"), s = add(f.sid, `${e.data.name}-${forme}`, row, {dex: e.data.dex,
      fields: {baseSpecies: e.data.name, forme, label: f.name, looks}});
    if (!row.weight) { s.weightkg = base.weightkg; s.heightm = base.heightm; }
    (base.otherFormes ??= []).push(s.name);
    bySid[f.sid] = s;
  }

  // ---- evolutions and what everybody can learn (its own lists, its base form's and every earlier stage's)
  const learn = {};
  const own = row => [...row.levelup.map(x => x[1]), ...row.tms.map(x => x[1]), ...row.tutors, ...row.egg];
  const before = row => row.evoFrom.map(e => S.get(e.id)).filter(Boolean);
  for (const s of Object.values(species)) {
    const seen = new Set(), ids = new Set();
    const walk = row => { if (seen.has(row.id)) return; seen.add(row.id); own(row).forEach(id => ids.add(id)); before(row).forEach(walk); };
    walk(S.get(s.row));
    if (s.baseSpecies) walk(S.get(species[toID(s.baseSpecies)].row));
    for (const n of (facts.taught || {})[s.sid] || (s.baseSpecies && (facts.taught || {})[species[toID(s.baseSpecies)].sid]) || []) ids.add(moveRows.find(m => straight(m.name) === n).id);
    learn[toID(s.name)] = [...ids].filter(id => M.has(id));
    const row = S.get(s.row), pre = before(row).map(r => byRow.get(r.id)).find(Boolean), next = row.evoTo.map(e => byRow.get(e.id)).filter(Boolean);
    if (pre) s.prevo = pre.name;
    if (next.length) s.evos = [...new Set(next.map(n => n.name))];
  }

  // ---- moves, abilities and items: the ones they use
  const moves = {}, abilities = {}, items = {};
  for (const id of new Set(Object.values(learn).flat())) {
    const m = M.get(id), name = moveName(id), e = m.effects;
    moves[toID(name)] = {id, name, type: m.type, category: m.cat, basePower: m.power === "—" ? 0 : m.power === "var." ? null : Number(m.power),
      accuracy: m.acc === "—" ? true : Number(m.acc), pp: Number(m.pp), priority: m.priority, target: m.target, bits: m.flagBits, flags: m.flags, effects: e,
      text: m.description && m.description.text, ours: !Dex.moves.get(name).exists};
  }
  for (const id of Object.keys(learn)) learn[id] = [...new Set(learn[id].map(n => toID(moveName(n))))].sort();
  for (const s of Object.values(species)) for (const name of Object.values(s.abilities)) {
    const row = abilityRows.find(a => abilityName(a.id) === name);
    if (row) abilities[toID(name)] = {id: row.id, name, text: row.description && row.description.text, ours: !Dex.abilities.get(name).exists || !!names.abilities[row.name]};
  }
  // an item counts when the game's engine knows it (Showdown has it too) and a player can get it; facts.new.items are
  // items of our own that are no Mega Stone (their rules: src/ours.mjs)
  // Four names stand twice: an old slot renamed that the battle engine does not know, and the real one with the higher number
  const last = new Map(itemRows.map(i => [toID(i.name), i.id]));
  for (const i of itemRows) {
    const name = straight(i.name), sd = Dex.items.get(name);
    if (last.get(toID(i.name)) !== i.id || i.unavailableReason || !((i.sources || []).length || (i.wildHeld || []).length)) continue;
    const ours = (site.our_items || []).find(x => x.name === name), own = names.items?.[i.name];
    if (own && fresh.items?.includes(own)) { items[toID(own)] = {id: i.id, name: own, ours: true}; continue; }
    if (ours) items[toID(name)] = {id: i.id, name, ours: true, species: ours.species, form: ours.form};
    else if (sd.exists) items[sd.id] = {id: i.id, name: sd.name};
  }
  for (const o of site.our_items || []) {
    const i = itemRows.find(x => straight(x.name) === o.name);
    if (i) items[toID(o.name)] = {id: i.id, name: o.name, ours: true, species: o.species, form: o.form};
  }
  // facts.new: names that came with this release and that the website does not list yet
  // names the game shortens must be in names.json: a name that is neither official nor on the website is an error
  const pub = kind => new Set((site.custom[kind] || []).map(x => toID(x.name)));
  const pubMoves = pub("move"), pubAbilities = pub("ability");
  for (const n of fresh.moves || []) pubMoves.add(toID(n));
  for (const n of fresh.abilities || []) pubAbilities.add(toID(n));
  for (const m of Object.values(moves)) if (m.ours && !pubMoves.has(toID(m.name))) problems.push(`NAME: move "${m.name}" (${m.id}) is neither official nor on the website: names.json`);
  for (const a of Object.values(abilities)) if (!Dex.abilities.get(a.name).exists && !pubAbilities.has(toID(a.name))) problems.push(`NAME: ability "${a.name}" (${a.id}) is neither official nor on the website: names.json`);
  return {dir, meta, site, species, bySid, learn, moves, abilities, items, moveRows, problems};
}
