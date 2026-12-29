#!/usr/bin/env node
// Does the battle data equal the released game? node check.mjs [--id glory-1.0]
// It reads the release again by itself and holds what the page and the engine really use against it: every species, form and
// learnset, every move the game has (type, kind, power, accuracy, PP, priority, targets, flags, hits, critical hits, drain,
// added effects) and which items one can get. A difference that is meant (the two write the same rule in different ways) is
// listed in MEANT with its reason; every other one is an error. build.mjs runs it by itself.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {Dex, toID} from "@pkmn/sim";
import {readRelease, ROOT} from "./release.mjs";
import {sigmaDex} from "./src/mod.mjs";
const HERE = import.meta.dirname, read = f => JSON.parse(fs.readFileSync(f, "utf8"));

const CODE = "the simulator does this in code, not in its table: the same effect", FIVE = "stat 91 in the record = all five stats";
const MEANT = {                                                          // field: {move: why}
  power: {hiddenpower: "measured in the game: it hits like 90"},
  accuracy: {clangoroussoul: "a move on the user itself never misses"},
  effects: {ancientpower: FIVE, noretreat: FIVE, clangoroussoul: FIVE, memento: CODE, secretpower: "paralyzes 30 %, as on a plain battlefield", shellsmash: CODE, partingshot: CODE, venomdrench: CODE,
    magneticflux: CODE, strengthsap: CODE, stuffcheeks: CODE, takeheart: CODE, dragoncheer: CODE, alluringvoice: "confuses only a target whose stats rose this turn", psychicnoise: CODE},
};
const SICK = {1: "par", 2: "slp", 3: "frz", 4: "brn", 5: "psn", 6: "confusion", 7: "attract", 8: "partiallytrapped"}, STAGE = {1: "atk", 2: "def", 3: "spa", 4: "spd", 5: "spe", 6: "accuracy", 7: "evasion"};
const FLAG = {0: "contact", 2: "recharge", 7: "punch", 8: "sound", 29: "bite", 30: "bullet", 34: "slicing"};

export function check(R, G, page, facts) {
  const dex = sigmaDex(Dex, G, facts), wrong = [], seen = {species: 0, moves: 0, learn: 0, fields: 0, meant: 0};
  const rows = new Map(read(path.join(R.dir, "species.json")).map(r => [r.id, r])), moveRows = read(path.join(R.dir, "moves.json"));
  const eq = (what, mine, theirs) => { seen.fields++; if (JSON.stringify(mine) !== JSON.stringify(theirs)) wrong.push(`${what}: page/engine ${JSON.stringify(mine)}, release ${JSON.stringify(theirs)}`); };
  // ---- species and forms
  for (const [id, s] of Object.entries(R.species)) {
    const row = rows.get(s.row), e = dex.species.get(id), p = page.mons[id];
    seen.species++;
    eq(s.name + " stats (engine)", Object.values(e.baseStats), row.stats); eq(s.name + " stats (page)", p.b, row.stats);
    eq(s.name + " types (engine)", e.types, row.types); eq(s.name + " types (page)", p.t, row.types);
    const ab = [...new Set([...row.abilitySlots, row.hiddenAbilityId].filter(Boolean))].map(a => Object.entries(R.abilities).find(([, x]) => x.id === a)?.[0]);
    eq(s.name + " abilities (engine)", Object.values(e.abilities).map(toID), ab); eq(s.name + " abilities (page)", p.a.map(toID), ab);
    for (const a of Object.values(e.abilities)) if (!dex.abilities.get(a).exists) wrong.push(`${s.name}: the engine does not know ${a}`);
    if (row.weight) eq(s.name + " weight", Math.round(e.weightkg * 10), row.weight);
    if (!p.bo) {                                                         // the learnset: made again, straight from the tables
      const want = new Set(), done = new Set(), walk = r => { if (done.has(r.id)) return; done.add(r.id); [...r.levelup.map(x => x[1]), ...r.tms.map(x => x[1]), ...r.tutors, ...r.egg].forEach(m => want.add(m)); r.evoFrom.forEach(x => rows.has(x.id) && walk(rows.get(x.id))); };
      walk(row); if (s.baseSpecies) walk(rows.get(R.species[toID(s.baseSpecies)].row));
      for (const n of (facts.taught || {})[s.sid] || (s.baseSpecies && (facts.taught || {})[R.species[toID(s.baseSpecies)].sid]) || []) want.add(moveRows.find(m => m.name === n).id);
      const have = new Set(p.l.map(i => R.moves[page.moveIds[i]].id));
      seen.learn += want.size;
      for (const m of want) if (!have.has(m)) wrong.push(`${s.name} should learn ${moveRows.find(x => x.id === m).name}`);
      for (const m of have) if (!want.has(m)) wrong.push(`${s.name} should not learn ${moveRows.find(x => x.id === m).name}`);
    }
  }
  // ---- moves: the engine's finished move against the release's record
  const ours = new Map(Object.entries(R.moves).filter(([, m]) => m.ours).map(([id, m]) => [m.id, id]));
  for (const m of moveRows) {
    const d = dex.moves.get(ours.get(m.id) || (m.id <= 920 ? m.name.replace(/’/g, "'") : ""));
    if (!d.exists || d.isZ || d.isMax || (m.id <= 920 && !G.standard.includes(d.id))) continue;
    seen.moves++;
    const at = (field, mine, theirs) => { seen.fields++; if (JSON.stringify(mine) === JSON.stringify(theirs)) return; if ((MEANT[field] || {})[d.id] !== undefined) { seen.meant++; return; } wrong.push(`${d.name}, ${field}: engine ${JSON.stringify(mine)}, release ${JSON.stringify(theirs)}`); };
    at("type", d.type, m.type); at("kind", d.category, m.cat); at("PP", d.pp, Number(m.pp)); at("priority", d.priority, m.priority);
    if (m.power !== "var.") at("power", d.basePower, m.power === "—" ? 0 : Number(m.power));
    at("accuracy", d.accuracy, m.acc === "—" ? true : Number(m.acc));
    const used = Object.values(R.moves).some(x => x.id === m.id);
    if (!used) continue;                                                 // the rest only matters for moves somebody has
    if (m.target === "All opponents") at("target", d.target, "allAdjacentFoes");
    if (m.target === "User") at("target", d.target, "self");
    if (m.target === "Selected target") at("target", ["normal", "any", "randomNormal"].includes(d.target), true);
    for (const [bit, f] of Object.entries(FLAG)) at("flags", f + "=" + !!d.flags[f], f + "=" + m.flagBits.includes(+bit));
    const e = m.effects, hits = Array.isArray(d.multihit) ? d.multihit : d.multihit ? [d.multihit, d.multihit] : [1, 1];
    at("hits", hits, e.hits[1] > 1 ? e.hits : [1, 1]);
    if (m.cat !== "Status") at("crit", d.willCrit ? 6 : (d.critRatio || 1) - 1, Math.min(6, e.crit_stage));
    at("drain", d.drain ? Math.round(d.drain[0] / d.drain[1] * 100) : d.recoil ? -Math.round(d.recoil[0] / d.recoil[1] * 100) : 0, e.drain);
    // added effects: "chance + what", sorted
    const mine = [], theirs = [], put = (list, c, what, n = "") => list.push(`${c || 100}${what}${n}`);
    for (const x of d.secondaries || []) { if (x.status) put(mine, x.chance, x.status); if (x.volatileStatus) put(mine, x.chance, x.volatileStatus); for (const [k, v] of Object.entries(x.boosts || {})) put(mine, x.chance, k, v); for (const [k, v] of Object.entries((x.self || {}).boosts || {})) put(mine, x.chance, k, v); }
    for (const b of [(d.self || {}).boosts, (d.selfBoost || {}).boosts, d.boosts]) for (const [k, v] of Object.entries(b || {})) put(mine, 100, k, v);
    if (d.status) put(mine, 100, d.status);
    if (["confusion", "attract", "partiallytrapped"].includes(d.volatileStatus)) put(mine, 100, d.volatileStatus);
    if (e.condition && SICK[e.condition] && [1, 4, 5].includes(e.quality)) put(theirs, e.condition_chance, e.condition === 5 && e.condition_turns[0] === 15 ? "tox" : SICK[e.condition]);
    if (e.flinch_chance) put(theirs, e.flinch_chance, "flinch");
    if (e.quality) for (const x of e.stat_changes) put(theirs, x.chance, STAGE[x.stat] || "s" + x.stat, x.stages);
    at("effects", mine.sort(), theirs.sort());
  }
  // ---- items: everything on the page can be got in this version (a name that stands twice: the battle engine knows the later one)
  const items = read(path.join(R.dir, "items.json"));
  for (const [id, [name]] of Object.entries(page.items)) if (!items.filter(i => toID(i.name.replace(/’/g, "'")) === id).slice(-1).some(i => (i.sources || []).length || (i.wildHeld || []).length) && !(R.items[id] || {}).ours) wrong.push(`item ${name} cannot be got`);
  // ---- nothing the public dex does not show
  const text = JSON.stringify(page) + JSON.stringify(G), pub = new Set((R.site.custom.move || []).concat(R.site.custom.ability || []).map(x => toID(x.name)));
  for (const m of moveRows) if (m.id > 920 && !ours.has(m.id) && ![965, 966].includes(m.id) && text.includes(`"${m.name}"`)) wrong.push("PRIVATE: a move nobody public has is in the data");
  for (const id of ours.values()) if (!pub.has(id)) wrong.push("PRIVATE: " + id + " is not on the website");
  for (const r of rows.values()) if (r.id > 493 && !Object.values(R.species).some(s => s.row === r.id) && r.name.length > 4 && !Dex.species.get(r.name).exists && !r.name.startsWith("#") && text.includes(`"${r.name}"`) && !page.mons[toID(r.name)]) wrong.push("PRIVATE: a species that is not public is in the data");
  // ---- the built engine plays: every format, from start to end
  const played = playBuilt(page);
  wrong.push(...played.wrong);
  console.log(`Checked against ${facts.name}: ${seen.species} species and forms, ${seen.learn} learnset lines, ${seen.moves} moves, ${seen.fields} fields (${seen.meant} written another way on purpose); the built engine played ${played.n} battles to the end.`);
  if (wrong.length) { console.error(`${wrong.length} DIFFERENCES:\n` + wrong.slice(0, 80).join("\n")); return false; }
  console.log("The battle data equals the release.");
  return true;
}

/** site/showdown/engine.js itself, in a sandbox that looks like a worker: the computer against a player who takes the first thing that works. */
export function playBuilt(page, each = 2) {
  const wrong = [], src = fs.readFileSync(path.join(ROOT, "site/showdown/engine.js"), "utf8");
  let got = [], n = 0;
  const box = {postMessage: m => got.push(JSON.parse(JSON.stringify(m))), console: {log() {}, warn(...a) { wrong.push("engine: " + a.map(x => x && x.stack || x).join(" ").slice(0, 400)); }, error(...a) { wrong.push("engine: " + a.map(x => x && x.stack || x).join(" ").slice(0, 400)); }}, crypto: globalThis.crypto, setTimeout, clearTimeout, structuredClone, TextEncoder, TextDecoder};
  box.self = box.globalThis = box; vm.createContext(box); vm.runInContext(src, box);
  const tell = m => { got = []; box.onmessage({data: m}); return got; };
  tell({type: "data", data: page});
  for (const f of page.formats) for (let k = 0; k < each; k++) {
    const team = tell({type: "random", id: 1, format: f.id})[0].team, bad = tell({type: "check", id: 2, format: f.id, team})[0].problems;
    if (bad.length) wrong.push(`${f.name}: a made team is not allowed: ${bad.join(" ")}`);
    let out = tell({type: "start", format: f.id, seed: `sodium,${String(k + 1).padStart(32, "0")}`, ai: "p2", level: "hard", players: [{name: "You", team}, {name: "Computer"}]}), steps = 0, last = null;
    const mine = list => list.filter(m => m.type === "update" && m.side === "p1").pop();
    last = mine(out);
    const lv = new Set((last && last.request ? last.request.side.pokemon : []).map(p => Number((p.details.match(/L(\d+)/) || [0, 100])[1]))); if (f.level && (lv.size !== 1 || !lv.has(f.level))) wrong.push(`${f.name}: level ${[...lv]}, not ${f.level}`);
    while (last && !last.ended && steps++ < 400) { out = tell({type: "choose", side: "p1", choice: "default"}); const next = mine(out); if (!next) { wrong.push(`${f.name}: no answer after "default": ${JSON.stringify(out).slice(0, 300)}`); break; } last = next; }
    if (!last || !last.ended) wrong.push(`${f.name}: battle ${k + 1} did not end`); else n++;
  }
  return {wrong, n};
}

if (process.argv[1] === import.meta.filename) {
  const at = process.argv.indexOf("--id"), id = at > 0 ? process.argv[at + 1] : "glory-1.0", facts = read(path.join(HERE, "releases", id + ".json"));
  const R = readRelease(path.join(process.env.HOME, facts.data), facts);
  process.exit(check(R, read(path.join(HERE, "src/generated.json")), read(path.join(ROOT, "site/showdown/data.json")), facts) ? 0 : 1);
}
