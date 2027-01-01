// Single turns of the released game against the page's rules. game_turns.json holds what the game did: turns played in an
// emulator with the released ROM (29 December 2026), our Pokemon and a foe with known stats, up to 14 times each. Here the
// same turns are played up to 400 times by the mod; every result the game gave must be one the mod can give too (+-1 HP), with the
// same stat stages, conditions, weather and faints. node test/game.mjs [-v]
import fs from "node:fs";
import path from "node:path";
import {battle, dex} from "./lib.mjs";
const CASES = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "game_turns.json"), "utf8")), verbose = process.argv.includes("-v"), KEYS = ["atk", "def", "spa", "spd", "spe"];

function play(c, seed) {
  // two of ours stand in; everything that counts is written over: stats, HP, types, Ability
  const mk = (who, name) => [name, who.item, who.ability, who.moves, {gender: "M"}], b = battle([[mk(c.ours, "Slothku"), ["Leaflet", "", "Overgrow", ["Tackle"]]], [mk(c.foe, "Mooceon"), ["Waffy", "", "Torrent", ["Tackle"]]]], {plain: "singles", seed: `sodium,${seed.toString(16).padStart(32, "0")}`});
  const set = (p, who) => { for (const [i, k] of KEYS.entries()) { p.storedStats[k] = who.stats[i]; p.baseStoredStats[k] = who.stats[i]; } p.maxhp = p.baseMaxhp = who.max; p.hp = who.hp; p.setType(who.types, true); if (who.status) p.status = who.status; p.speed = p.getActionSpeed(); };
  const [me, foe] = [b.p1.active[0], b.p2.active[0]]; set(me, c.ours); set(foe, c.foe);
  for (const x of c.pre || []) b.makeChoices("move " + (x + 1), "move 1");
  if (c.from) { me.hp = c.from.ours; foe.hp = c.from.foe; }
  const was = [me.hp, foe.hp], out = [];
  for (const x of c.plan) {
    if (b.ended || b.requestState !== "move") break;
    const list = b.p1.activeRequest.active[0].moves; b.makeChoices(list.length === 1 && c.ours.moves.length > 1 ? "default" : "move " + (x + 1), "move 1");
    // a turn of rest, or of a move one is locked in to, has no command menu in the game: what was read comes after it
    while (!b.ended && b.requestState === "move" && ["mustrecharge", "lockedmove", "uproar"].some(v => me.volatiles[v])) b.makeChoices("default", "move 1");
    out.push({ours: me.hp, foe: foe.hp, oursStages: KEYS.map(k => me.boosts[k]).join(), foeStages: KEYS.map(k => foe.boosts[k]).join(), oursStatus: me.status, foeStatus: foe.status, oursItem: me.item, foeItem: foe.item, was});
  }
  return out;
}
/** What the game showed that none of these plays shows. */
function misses(c, all) {
  const notes = [];
  c.turns.forEach((g, n) => {                                           // g = what the game showed: one turn, or one of its trials
    const t = c.trials ? 0 : n, can = all.map(a => a[t]).filter(Boolean), near = (x, y) => Math.abs(x - y) <= 1;
    // a later turn starts from another HP than the mod's: compare what the turn took, from a run that went the same way before
    const loss = (list, side) => c.trials || t === 0 ? list.map(r => r.was[side === "ours" ? 0 : 1] - r[side]) : all.filter(a => a[t]).map(a => a[t - 1][side] - a[t][side]);
    const mine = {ours: (c.trials || t === 0 ? c.start.ours : c.turns[n - 1].ours) - g.ours, foe: (c.trials || t === 0 ? c.start.foe : c.turns[n - 1].foe) - g.foe};
    for (const side of ["ours", "foe"]) { const L = loss(can, side); if (!L.some(x => near(x, mine[side]))) notes.push(`turn ${n + 1}: ${side} lost ${mine[side]} in the game, ${Math.min(...L)} to ${Math.max(...L)} here`); }
    for (const k of ["oursStages", "foeStages", "oursStatus", "foeStatus"]) if (g[k] !== undefined && g[k.replace(/St.*/, "")] > 0 && !can.some(r => r[k] === g[k])) notes.push(`turn ${n + 1}: ${k} "${g[k]}" in the game, "${[...new Set(can.map(r => r[k]))].slice(0, 3).join('" or "')}" here`);
  });
  return notes;
}
// measured in 1.0; these turns are different on purpose since 1.1 (rules.mjs tests the new rule)
const SINCE_1_1 = {spinner_wheel: "Flame Wheel 80 -> 60", q4_wp: "Weakness Policy +2", q8_hit: "Avalanche 75 -> 60", q8_nothit: "Avalanche 75 -> 60", q10_petal0: "Petal Dance 100 -> 120",
  q11_volt0: "Volt Tackle: power and recoil", q28_fury: "Fury Cutter grows", q29_bouncy: "Bouncy Bubble heals half"};
let ok = 0; const bad = [], played = CASES.filter(c => !SINCE_1_1[c.name]);
for (const c of played) {
  const all = []; let notes = [""];
  while (notes.length && all.length < 400) { for (let i = 0; i < 40; i++) all.push(play(c, all.length + 1)); notes = misses(c, all); }      // no longer than it takes to find every result
  const L = all.map(a => a[0] && a[0].was[1] - a[0].foe).filter(x => x !== undefined), G = c.turns.filter((g, n) => c.trials || !n).map(g => c.start.foe - g.foe);
  if (verbose) console.log(`${notes.length ? "DIFFERS" : "same   "} ${c.name}: ${c.say} | foe lost ${Math.min(...G)}-${Math.max(...G)} in the game, ${Math.min(...L)}-${Math.max(...L)} here`);
  if (notes.length) bad.push(c.name + " (" + c.say + ")\n   " + [...new Set(notes)].slice(0, 4).join("\n   ")); else ok++;
}
console.log(`${ok} of ${played.length} cases are the same as in the game (${CASES.length - played.length} of ${CASES.length} changed in 1.1)`);
if (bad.length) { console.log(bad.join("\n")); process.exit(1); }
