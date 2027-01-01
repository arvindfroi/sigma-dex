// data.json for the page: what the player sees (names, texts, learnsets, sets, tiers), and the pool of Random Singles.
import fs from "node:fs";
import path from "node:path";
import {Dex, toID} from "@pkmn/sim";
import {ROOT} from "./release.mjs";
import * as origin from "./src/origin.mjs";
import * as ours from "./src/ours.mjs";
import {FORMATS} from "./src/mod.mjs";
import {validate} from "./src/teams.mjs";

const HERE = import.meta.dirname, read = f => JSON.parse(fs.readFileSync(f, "utf8"));
const KEYS = ["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"], STATS = ["hp", "atk", "def", "spa", "spd", "spe"];
const oneLine = s => String(s || "").replace(/-\s*\n\s*/g, "-").replace(/\s*\n\s*/g, " ").replace(/’/g, "'").trim();
// Showdown's words speak of things this game does not have
const tidy = s => oneLine(s).replace(/ ?\(?(?:Terapagos|Mimikyu only|If Minior|If Aegislash|Pikachu)[^.]*\)?/g, "").trim();

export function pageData(R, G, facts) {
  const problems = [], tiers = read(path.join(HERE, "tiers.json")), levels = read(path.join(HERE, "random_levels.json"));
  const allowed = Object.values(R.items).filter(i => i.ours || (Dex.items.get(i.name).exists && battleItem(Dex.items.get(i.name))));
  const itemIds = new Set(allowed.map(i => toID(i.name)));
  const moveList = Object.keys(R.moves).sort(), at = new Map(moveList.map((m, i) => [m, i]));
  const art = sid => fs.existsSync(path.join(ROOT, "site/art", sid, "ds-front.png")) ? "../art/" + sid + "/ds-" : fs.existsSync(path.join(ROOT, "site/showdown/img", sid + "-front.png")) ? "img/" + sid + "-" : "";
  const mons = {};
  for (const [id, s] of Object.entries(G.species)) {
    const r = R.species[id], base = s.baseSpecies ? toID(s.baseSpecies) : "", ab = s.abilities;
    const m = mons[id] = {n: s.name, sid: r.sid, t: s.types, b: STATS.map(k => s.baseStats[k]), a: ["0", "1", "H"].filter(k => ab[k]).map(k => ab[k]), g: s.gender || +(s.genderRatio || {F: 0.5}).F,
      p: art(r.sid) || art(R.species[base] ? R.species[base].sid : ""), w: s.weightkg, no: s.num - 3000};
    if (ab.H) m.h = 1;
    if (s.maxHP) m.hp1 = 1;
    if (s.evos) m.nfe = 1;
    if (base) { m.f = base; m.fn = r.label; }
    if (s.battleOnly) m.bo = 1; else m.l = R.learn[id].map(x => at.get(x));
    if (s.requiredItem) m.st = toID(s.requiredItem);
    if (!m.p) problems.push("no picture: " + s.name);
  }
  // ---- the words
  const moves = moveList.map(id => { const m = R.moves[id], d = Dex.moves.get(id), ch = G.moveChanges[id] || {};
    const power = "basePower" in ch ? ch.basePower : m.basePower === null ? 0 : m.basePower;
    return [m.name, m.type, m.category === "Status" ? "-" : m.category[0], power, m.accuracy === true ? 0 : m.accuracy, m.pp, origin.moveTexts[id] || (m.ours ? oneLine(m.text) : oneLine(d.shortDesc || d.desc)), m.priority || 0, m.ours ? (G.ourMoves[id].target) : (ch.target || d.target)]; });
  const abilities = Object.fromEntries(Object.entries(R.abilities).map(([id, a]) => [id, [a.name, origin.abilityTexts[id] || (a.ours ? oneLine(a.text) : tidy(Dex.abilities.get(id).shortDesc || a.text))]]));
  const items = Object.fromEntries(allowed.map(i => [toID(i.name), [i.name, i.species ? `Held by ${R.bySid[i.species].name}: it battles as ${i.form} ${R.bySid[i.species].name}, from the first turn.${ours.stoneTexts[toID(i.name)] || ""}` : origin.itemTexts[toID(i.name)] || (i.ours ? ours.itemTexts[toID(i.name)] : "") || oneLine(Dex.items.get(i.name).shortDesc || Dex.items.get(i.name).desc)]]));
  // ---- sets: the league's where it has some, else the predictor's; only what the release allows
  const league = read(path.join(ROOT, "site/league_sets.json")).species, guess = read(path.join(ROOT, "site/sets.json")).species, sets = {singles: {}, doubles: {}};
  let changed = 0;
  for (const [id, m] of Object.entries(mons)) if (!m.bo) for (const kind of ["singles", "doubles"]) {
    // facts.sets: sets written for this release, where the website's are made for the old types or old moves
    const baseSid = m.f ? mons[m.f].sid : m.sid, from = (facts.sets || {})[m.sid]?.[kind]?.sets || ((league[m.sid] || {})[kind] || {}).sets || ((guess[m.sid] || guess[baseSid] || {})[kind] || {}).sets || [], learn = new Set(R.learn[id].filter(x => !(facts.avoid || []).includes(x))), out = [];
    for (const s of from) {
      const mv = [...new Set(s.moves.map(toID))].filter(x => learn.has(x));
      if (mv.length < Math.min(4, s.moves.length)) {                    // a move this release does not teach: the next most used one that it does
        changed++;
        for (const [n] of [...(((league[m.sid] || {})[kind] || {}).moves || []), ...(((guess[m.sid] || guess[baseSid] || {})[kind] || {}).moves || [])]) { const x = toID(n); if (mv.length < 4 && learn.has(x) && !mv.includes(x) && !(m.st && !R.moves[x])) mv.push(x); }
        if (mv.length < 3) continue;
      }
      const ab = m.a.find(a => toID(a) === toID(s.ability)) || m.a[0], uses = new Set(out.map(o => o[1]));
      let it = m.st || toID(s.item);
      if (!m.st && (!itemIds.has(it) || Object.values(G.stones).some(x => toID(x.name) === it))) it = mv.some(x => R.moves[x].category === "Status") ? "leftovers" : "lifeorb";
      out.push([mv, it, ab, s.nature || "Serious", KEYS.map(k => (s.evs || {})[k] || 0), KEYS.map(k => (s.ivs || {})[k] ?? 31), +(s.chance || 1 / from.length).toFixed(2)]);
    }
    if (out.length) sets[kind][id] = out.slice(0, 3).map(s => [s[0].map(x => at.get(x)), ...s.slice(1)]);
  }
  if (changed) console.log(`${changed} suggested sets had a move the release does not teach: another one of theirs took its place`);
  // ---- tiers: the page and the engine check teams with these
  const idOf = Object.fromEntries(Object.entries(mons).map(([id, m]) => [m.sid, id])), list = sids => sids.map(s => { if (!idOf[s]) problems.push("tiers.json: no Pokemon " + s); return idOf[s]; });
  const restricted = list(tiers.restricted), T0 = {restricted, ubers: [...restricted, ...list(tiers.ubers_too)], ag: list(tiers.ag || [])};
  // ---- Random Singles: everybody who does not evolve further and has a set; the level evens out strong and weak
  const pool = Object.keys(mons).filter(id => !mons[id].bo && !mons[id].nfe && !T0.ag.includes(id) && sets.singles[id] && sets.singles[id].some(s => s[0].length === 4));
  const random = pool.map(id => [id, levels.levels[id] || 80]);
  // ---- teams the computer brings: the best of the league's real teams that the format allows, not two alike
  const teams = {}, D = {v: {name: facts.name}, mons, moves, moveIds: moveList, items, tiers: T0, formats: FORMATS};
  const L = read(path.join(ROOT, "site/league_sets.json")), Lsid = L.mons.map(([b, f]) => idOf[f || b]);
  // the league's teams were played before this release: a set of facts.sets takes the place of theirs, and a move in
  // facts.avoid gives way to one from that Pokemon's own suggested set
  const kindOf = f => f.type === "doubles" ? "doubles" : "singles";
  function refit(team, kind) {
    for (const s of team) {
      const list = sets[kind][s[0]] || [];
      if ((facts.sets || {})[mons[s[0]].sid]?.[kind]) { const o = list[0]; [s[1], s[2], s[3], s[4], s[5]] = [[...o[0]], o[1], o[2], o[3], o[4]]; }
      s[1] = s[1].map(i => !(facts.avoid || []).includes(moveList[i]) ? i : list.flatMap(o => o[0]).find(x => !s[1].includes(x)));
      if (s[1].some(x => x === undefined)) return null;
    }
    return team;
  }
  for (const f of FORMATS) {
    if (f.random) continue;
    const T = L.teams[f.type], picked = [];
    for (const row of T.rows) {
      const who = row.slice(0, 6).map(i => Lsid[i]);
      if (who.some(k => !k) || (f.out || []).some(l => who.some(k => T0[l].includes(k))) || (f.atMost && who.filter(k => restricted.includes(k)).length > f.atMost.restricted)) continue;
      if (picked.some(p => p.filter(s => who.includes(s[0])).length > 3)) continue;
      const team = row.slice(6, 12).map(k => { const [mon, ab, it, a, b, c, d, nat, ev, iv] = T.sets[k], id = Lsid[mon], e = L.names.ev[ev], v = L.names.iv[iv];
        return [id, [a, b, c, d].map(x => at.get(toID(L.names.move[x]))), toID(L.names.item[it]), L.names.ability[ab], L.names.nature[nat], KEYS.map(x => e[x] || 0), KEYS.map(x => v[x] ?? 31), 1]; });
      const own = refit(team, kindOf(f)), fixed = own && fix(own, f, mons, itemIds, R);
      if (fixed && !validate(D, null, f.id, fixed.map(s => ({species: s[0], moves: s[1].map(i => moveList[i]), item: s[2], ability: s[3], nature: s[4], evs: s[5], ivs: s[6]}))).length) picked.push(fixed);
      if (picked.length === 40) break;
    }
    teams[f.id] = picked;
    console.log(`${f.name}: ${picked.length} teams for the computer`);
  }
  problems.forEach(p => console.log(p));
  // a Pokemon whose id is older than its public name: its pictures go by the name, and the id is kept in letters shifted by 13 (base.js reads it)
  const rot = s => s.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97));
  for (const [id, m] of Object.entries(mons)) if (id.startsWith("meowthscot")) {
    if (m.p.startsWith("../art/")) { for (const v of ["front", "back", "icon"]) fs.copyFileSync(path.join(ROOT, "site/art", m.p.slice(7) + v + ".png"), path.join(ROOT, "site/showdown/img", "meowthscot-" + v + ".png")); m.p = "img/meowthscot-"; }
    m.sx = rot(m.sid); delete m.sid;
  }
  return {teams, moveIds: moveList, v: {name: facts.name, date: facts.date, notes: facts.notes || []}, mons, moves, abilities, items, sets, tiers: {...T0, proposal: !!tiers.proposal}, random,
    formats: FORMATS.map(({rules, ...f}) => f)};
}

/** A league team made legal here: moves the release teaches, an item one can get, no item twice where the format says so. */
function fix(team, f, mons, itemIds, R) {
  const used = new Set();
  for (const s of team) {
    const m = mons[s[0]];
    if (s[1].some(x => x === undefined || !m.l.includes(x)) || !m.a.some(a => toID(a) === toID(s[3]))) return null;
    const only = (f.clauses || []).includes("item"), status = s[1].some(x => R.moves[Object.keys(R.moves).sort()[x]].category === "Status");
    const list = m.st ? [m.st] : [s[2], ...(status ? ["leftovers", "sitrusberry", "lumberry", "focussash", "lifeorb", "expertbelt", "scopelens"] : ["lifeorb", "assaultvest", "expertbelt", "focussash", "sitrusberry", "scopelens", "lumberry"])];
    const it = list.find(x => itemIds.has(x) && !(only && used.has(x)));
    if (!it) return null;
    used.add(it); s[2] = it;
  }
  return team;
}

/** Items that do something in a battle for one of our Pokemon. */
function battleItem(i) {
  if (origin.uselessItems.has(i.id) || i.isPokeball || i.megaStone || i.zMove || /mint$|fossil|stone$|oldamber|bottlecap|nugget|rarebone/.test(i.id) && !/stoneplate|hardstone|everstone/.test(i.id)) return false;
  if (/^(sunstone|moonstone|firestone|thunderstone|waterstone|leafstone|shinystone|duskstone|dawnstone|icestone)$/.test(i.id)) return false;
  return true;
}
