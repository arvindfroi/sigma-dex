// Random teams with random moves in every format, to find crashes: node test/smoke.mjs [battles per format] [formats]
import {battle, dex, G, FORMATS, PRNG, toID, log} from "./lib.mjs";
import {readRelease} from "../release.mjs";
import {facts} from "./lib.mjs";
const N = Number(process.argv[2] || 60), R = readRelease(process.env.HOME + "/" + facts.data), prng = new PRNG([1, 2, 3, 4]);
const names = Object.values(G.species).filter(s => !s.battleOnly), items = Object.values(R.items).map(i => i.name);
const pick = list => prng.sample(list);
let bad = 0;
for (const f of FORMATS.filter(x => !process.argv[3] || process.argv[3].split(",").includes(x.id))) {
  let turns = 0;
  for (let n = 0; n < N; n++) {
    const team = () => Array.from({length: 6}, () => { const s = pick(names), learn = R.learn[toID(s.name)];
      return {name: s.name.slice(0, 18), species: s.name, item: s.requiredItem || pick(items), ability: pick(Object.values(s.abilities)), moves: [...new Set([pick(learn), pick(learn), pick(learn), pick(learn)])],
        nature: "Serious", evs: {hp: 84, atk: 84, def: 84, spa: 84, spd: 84, spe: 84}, ivs: {}, level: 100}; });
    const b = battle([team(), team()], {format: f.id, seed: `sodium,${(n + 1).toString(16).padStart(32, "0")}`});
    try {
      let steps = 0;
      while (!b.ended && steps++ < 1500) {
        for (const side of b.sides) { if (side.isChoiceDone()) continue; let ok = false; for (let t = 0; t < 25 && !ok; t++) ok = side.choose(choice(side)); if (!ok) { side.autoChoose(); } }
        b.commitChoices();
      }
      turns += b.turn;
      if (!b.ended) { bad++; console.log(f.id, n, "did not end"); }
    } catch (e) { bad++; console.log(f.id, n, e.stack.split("\n").slice(0, 7).join("\n"), "\n", log(b).slice(-6).join("\n")); }
  }
  console.log(f.id, N, "battles,", (turns / N).toFixed(1), "turns on average");
}
function choice(side) {
  const r = side.activeRequest;
  if (r.teamPreview) return "default";
  if (r.forceSwitch) return "default";
  return r.active.map((a, i) => { if (side.active[i].fainted) return "pass"; const list = a.moves.map((m, k) => k + 1).filter(k => !a.moves[k - 1].disabled);
    let c = "move " + (list.length ? pick(list) : 1); const t = (a.moves[(+c.slice(5)) - 1] || {}).target; if (side.active.length > 1 && ["normal", "any", "adjacentFoe"].includes(t)) c += " " + pick([1, 2]);
    if (!a.trapped && prng.randomChance(1, 8)) { const k = side.pokemon.findIndex((p, j) => j >= side.active.length && !p.fainted); if (k > 0) return "switch " + (k + 1); } return c; }).join(", ");
}
process.exit(bad ? 1 : 0);
