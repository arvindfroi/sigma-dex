#!/usr/bin/env node
// The one step that makes the battle page's data and engine from a released version of the game:
//
//   cd scripts/showdown && npm ci && node build.mjs --release ~/sigma-origin/releases/site_guide_data/glory_1.0 --id glory-1.0
//
// It reads the release (release.mjs), writes src/generated.json (for the engine) and site/showdown/data.json (for the page),
// bundles the simulator with our rules into site/showdown/engine.js, and then runs the check that all of it equals the
// release (check.mjs). releases/<id>.json holds the version's name and date and what was wrong in that very version.
// Only a PUBLIC release may be built: unreleased changes have no business here.
import fs from "node:fs";
import path from "node:path";
import {build} from "esbuild";
import {Dex, toID} from "@pkmn/sim";
import {readRelease, ROOT} from "./release.mjs";
import * as origin from "./src/origin.mjs";
import * as ours from "./src/ours.mjs";
import {FORMATS} from "./src/mod.mjs";

const HERE = import.meta.dirname, OUT = path.join(ROOT, "site/showdown");
const arg = (name, or) => { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : or; };
const id = arg("id", "glory-1.0"), facts = JSON.parse(fs.readFileSync(path.join(HERE, "releases", id + ".json"), "utf8"));
const dir = arg("release", path.join(process.env.HOME, facts.data));
const R = readRelease(dir, facts), errors = R.problems.filter(p => !p.startsWith("note:"));
R.problems.forEach(p => console.log(p));

// ---------------------------------------------------------------- the release's move records -> Showdown's fields
export const BITS = {0: "contact", 1: "charge", 2: "recharge", 3: "protect", 4: "reflectable", 5: "snatch", 6: "mirror", 7: "punch", 8: "sound", 9: "dance", 10: "gravity", 11: "defrost",
  12: "distance", 13: "heal", 14: "bypasssub", 17: "metronome", 18: "failencore", 19: "failmefirst", 23: "nosleeptalk", 24: "noassist", 25: "failcopycat", 27: "failinstruct", 28: "powder",
  29: "bite", 30: "bullet", 34: "slicing", 35: "wind"};
const SICK = {1: "par", 2: "slp", 3: "frz", 4: "brn", 5: "psn", 6: "confusion", 7: "attract", 8: "partiallytrapped"}, STAGE = {1: "atk", 2: "def", 3: "spa", 4: "spd", 5: "spe", 6: "accuracy", 7: "evasion"};
const TARGET = {"Selected target": "normal", "All opponents": "allAdjacentFoes", "User": "self"};
/** The added effects of a move as its record says: {secondaries, self, boosts, drain, multihit, critRatio, willCrit}. */
export function effectsOf(m) {
  const e = m.effects, out = {}, sec = [], chanceOf = c => c || 100;
  if ([1, 4].includes(e.quality) && SICK[e.condition] && !(e.quality === 1)) {
    const what = e.condition === 5 && e.condition_turns[0] === 15 ? "tox" : SICK[e.condition];
    sec.push({chance: chanceOf(e.condition_chance), [["confusion", "attract", "partiallytrapped"].includes(what) ? "volatileStatus" : "status"]: what});
  }
  if (e.flinch_chance) sec.push({chance: e.flinch_chance, volatileStatus: "flinch"});
  const boosts = Object.fromEntries(e.stat_changes.filter(s => STAGE[s.stat]).map(s => [STAGE[s.stat], s.stages])), chance = chanceOf((e.stat_changes[0] || {}).chance);
  if (Object.keys(boosts).length) {
    if (e.quality === 6) sec.push({chance, boosts});
    if (e.quality === 7) { if (chance < 100) sec.push({chance, self: {boosts}}); else out.self = {boosts}; }
    if (e.quality === 2) out.boosts = boosts;
  }
  if (sec.length) out.secondaries = sec;
  if (e.drain > 0) out.drain = [e.drain, 100];
  if (e.hits[1] > 1) out.multihit = e.hits[0] === e.hits[1] ? e.hits[0] : e.hits;
  if (e.crit_stage >= 6) out.willCrit = true; else if (e.crit_stage) out.critRatio = 1 + e.crit_stage;
  return out;
}
const flagsOf = m => Object.fromEntries(m.bits.filter(b => BITS[b]).map(b => [BITS[b], 1]));

const moveChanges = {}, ourMoves = {};
for (const [mid, m] of Object.entries(R.moves)) {
  if (!m.ours) continue;
  const flags = flagsOf(m);
  if (mid === "nuke") delete flags.contact;
  ourMoves[mid] = Object.assign({name: m.name, type: m.type, category: m.category, basePower: m.basePower || 0, accuracy: m.accuracy, pp: m.pp, priority: m.priority,
    target: mid === "nuke" ? "allAdjacent" : TARGET[m.target] || "normal", flags, secondary: null}, effectsOf(m));
}
for (const [mid, h] of Object.entries(ours.hiddenMoves)) if (ourMoves.equinor) {
  const row = R.moveRows.find(x => x.id === h.row), m = {bits: row.flagBits, effects: row.effects};
  ourMoves[mid] = Object.assign({name: h.name, type: row.type, category: row.cat, basePower: Number(row.power), accuracy: Number(row.acc), pp: Number(row.pp), priority: 0, target: "normal",
    flags: Object.assign(flagsOf(m), {metronome: undefined}), secondary: null, isNonstandard: "Unobtainable"}, effectsOf(m));
  delete ourMoves[mid].flags.metronome;
}
// every official move of the release, also those nobody of ours learns: Metronome and its like can call them
const standard = [], KEEP_TARGET = new Set(["razorwind", "avalanche", "grasswhistle"]);
for (const row of R.moveRows) {
  const d = Dex.moves.get(row.name.replace(/’/g, "'"));
  if (!d.exists || row.id > 920 || d.isZ || d.isMax) continue;
  standard.push(d.id);
  const m = {basePower: row.power === "—" ? 0 : row.power === "var." ? null : Number(row.power), accuracy: row.acc === "—" ? true : Number(row.acc), bits: row.flagBits, effects: row.effects}, ch = {};
  if (row.type !== d.type) ch.type = row.type;
  if (row.cat !== d.category) ch.category = row.cat;
  if (m.basePower !== null && m.basePower !== d.basePower) ch.basePower = m.basePower;
  if (m.accuracy !== d.accuracy && !(d.id === "clangoroussoul")) ch.accuracy = m.accuracy;
  if (Number(row.pp) !== d.pp) ch.pp = Number(row.pp);
  if (row.priority !== d.priority) ch.priority = row.priority;
  if (KEEP_TARGET.has(d.id)) ch.target = TARGET[row.target];
  const fx = effectsOf(m), hits = JSON.stringify(fx.multihit || 1), was = JSON.stringify(d.multihit || 1);
  if (hits !== was) ch.multihit = fx.multihit || null;
  if (fx.drain && (!d.drain || d.drain[0] / d.drain[1] !== fx.drain[0] / 100)) ch.drain = fx.drain;
  if (origin.rebuilt.includes(d.id)) { ch.secondary = null; ch.secondaries = fx.secondaries || null; ch.self = fx.self || null; }
  // the flags that rules look at: contact, punching, slicing, biting, sound, ball moves, recharging
  const flags = Object.assign({}, d.flags), has = flagsOf(m);
  let other = false;
  for (const f of ["contact", "punch", "slicing", "bite", "sound", "bullet", "recharge"]) if (!!flags[f] !== !!has[f]) { other = true; if (has[f]) flags[f] = 1; else delete flags[f]; }
  if (["razorwind", "skullbash", "skyattack", "bounce"].includes(d.id)) { other = true; delete flags.charge; delete flags.nosleeptalk; delete flags.gravity; }
  if (other) ch.flags = flags;
  if (Object.keys(ch).length) moveChanges[d.id] = ch;
}

// ---------------------------------------------------------------- species, abilities, items
const SELECT = {"Mega": "stone", "Unfused": "form", "Rot.poison": "form", "Rot.Fight": "form", "Rot.Fairy": "form", "Rot.Normal": "form", "Jade": "form", "Scarlet Bloom Forme": "form"};
const IN_BATTLE = new Set(["Unmasked", "Divine Intervention", "Shields Down", "Battle bond", "stance change defence", "Wither Storm", "Second Amendment"]);
const species = {}, stones = {};
for (const [sid, s] of Object.entries(R.species)) {
  const {row, sid: page, label, looks, ...x} = s;
  if (label && !SELECT[label] && !IN_BATTLE.has(label)) errors.push(`FORM: "${s.name}" is new: say in build.mjs whether a player picks it or a battle brings it`);
  if (!x.weightkg) x.weightkg = (R.species[toID((x.otherFormes || [])[0] || "")] || {}).weightkg || 1;
  if (x.baseSpecies && IN_BATTLE.has(label)) x.battleOnly = x.baseSpecies;
  if (label === "Jade") x.gender = "F";
  species[sid] = x;
}
for (const i of Object.values(R.items)) if (i.ours) {
  const mega = R.bySid[(R.site.species.find(s => s.id === i.species).data.forms.find(f => f.name === i.form) || {}).sid];
  species[toID(mega.name)].requiredItem = i.name;
  stones[toID(i.name)] = {name: i.name, num: -i.id, gen: 9, spritenum: 0, sigmaMega: mega.name, onTakeItem: false};
}
const abilityNames = Object.fromEntries(Object.entries(R.abilities).map(([k, a]) => [k, a.name]));
// abilities Mold Breaker does not go through (they act for their holder or on entry; Origin's own flag of the ability each one copies)
const unbreakable = ("heckler betterlate enticinglure climatechange seraphsblaze witherstorm barrendunes cryonicglacier smokedup lullaby punchableface fogofwar secondamendment " +
  "arcticswimmer spinner channeling scarletrot hypeman malevolentshrine ballknowledge gamble maneoelmaneo psychicpuppeteer rootrunner mistysurfer vocalvirtuoso brokenswivel nerdout " +
  "subwoofer toxicvoice heatvocoder slothcombat leafmane coldhearted drunkenrage catchmaster orebody picklearmor heavenlypact").split(" ");
for (const a of Object.values(R.abilities)) if (a.ours && !ours.abilities[toID(a.name)] && !Dex.abilities.get(a.name).exists) errors.push(`RULE: ability "${a.name}" has no rule in src/ours.mjs`);
const plain = new Set("axeswing bugsultra cigarpuff dribble footballkick football hadesdrive hadesgate hiddenspur operaticblow rockhammer soulslash withershot".split(" "));
for (const m of Object.keys(ourMoves)) if (!ours.moves[m] && !ours.hiddenMoves[m] && !plain.has(m)) errors.push(`RULE: move "${m}" is new: write its rule in src/ours.mjs, or put it in "plain" (build.mjs) when the numbers say it all`);
if (errors.length) { console.error("\nNot built:\n" + errors.join("\n")); process.exit(1); }

const generated = {species, standard, moveChanges, ourMoves, abilityNames, unbreakable, stones};
fs.writeFileSync(path.join(HERE, "src/generated.json"), JSON.stringify(generated) + "\n");
export {R, generated, facts};
if (process.argv.includes("--data-only")) process.exit(0);

// ---------------------------------------------------------------- the page's data and the engine
const {pageData} = await import("./page_data.mjs");
fs.mkdirSync(OUT, {recursive: true});
fs.writeFileSync(path.join(HERE, "src/facts.mjs"), `// Which release this engine is built for: build.mjs writes this file (releases/${id}.json).\nexport default ${JSON.stringify({name: facts.name, drunkenRageConfuses: facts.drunkenRageConfuses})};\n`);
const page = pageData(R, generated, facts);
fs.writeFileSync(path.join(OUT, "data.json"), JSON.stringify(page));
const {wordsFor} = await import("./words.mjs");
fs.writeFileSync(path.join(OUT, "words.json"), JSON.stringify(wordsFor(R)));
const {plugin} = await import("./bundle.mjs");
const result = await build({entryPoints: [path.join(HERE, "src/engine.mjs")], outfile: path.join(OUT, "engine.js"), bundle: true, minify: true, format: "iife", target: "es2020", platform: "browser",
  legalComments: "none", banner: {js: "/* Pokemon Showdown's simulator (@pkmn/sim), MIT licence, Copyright (c) 2011-2026 Guangcong Luo and other contributors: LICENSE-showdown.txt */"},
  define: {"process.env.NODE_ENV": '"production"'}, plugins: [plugin], metafile: true});
fs.copyFileSync(path.join(HERE, "node_modules/@pkmn/sim/LICENSE"), path.join(OUT, "LICENSE-showdown.txt"));
fs.writeFileSync(path.join(HERE, "meta.json"), JSON.stringify(result.metafile));
const size = f => Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + " KB";
console.log(`${facts.name}: ${Object.keys(species).length} species and forms, ${Object.keys(R.moves).length} moves (${Object.keys(ourMoves).length} ours, ${Object.keys(moveChanges).length} changed), ` +
  `${Object.keys(R.abilities).length} abilities -> data.json ${size("data.json")}, engine.js ${size("engine.js")}`);
const {check} = await import("./check.mjs");
process.exit(check(R, generated, page, facts) ? 0 : 1);
