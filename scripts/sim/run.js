"use strict";
// Random battles between our Pokemon, for balance (30 Nov 2026, Arvind: "kjøre simulasjoner med alle våre playable battleble
// mons i randoms singles og doubles. da kan vi finne ut om noen pokemon er for gode").
//   node scripts/sim/run.js POOLS.json OUT.jsonl singles|doubles BATTLES [WORKERS] [AI=./ai.js]
// Each battle: two teams of six different Pokemon drawn at random from the pool, each with one of its predicted sets
// (scripts/set_predictor.py; a set is drawn by how likely it is), the sigma formats from setup.js, both sides played by
// ai.js. One JSON line per battle: the teams (species and set number), the winner, the turns and who fainted.
const {Worker, isMainThread, parentPort, workerData} = require("worker_threads");
const fs = require("fs"), os = require("os"), path = require("path");

if (isMainThread) {
  const [poolsFile, outFile, kind, nStr, wStr, aiFile] = process.argv.slice(2);
  const n = Number(nStr), workers = Math.max(1, Number(wStr) || Math.max(1, os.cpus().length - 1));
  const out = fs.createWriteStream(outFile, {flags: "a"});
  let done = 0, errors = 0;
  const t0 = Date.now();
  for (let w = 0; w < workers; w++) {
    const per = Math.floor(n / workers) + (w < n % workers ? 1 : 0);
    const worker = new Worker(__filename, {workerData: {poolsFile, kind, n: per, seed: Date.now() + w * 7919, aiFile: path.resolve(aiFile || path.join(__dirname, "ai.js"))}});
    worker.on("message", m => {
      if (m.error) { errors++; if (errors < 5) console.error(m.error); return; }
      out.write(JSON.stringify(m) + "\n");
      if (++done % 500 === 0) console.log(done + " battles, " + ((Date.now() - t0) / 1000).toFixed(0) + " s, " + errors + " errors");
    });
    worker.on("error", e => console.error("worker", e));
  }
  process.on("exit", () => console.log("done: " + done + " battles, " + errors + " errors"));
} else {
  const {Battle, Dex} = require("pokemon-showdown");
  const {decide} = require(workerData.aiFile);
  const pools = JSON.parse(fs.readFileSync(workerData.poolsFile, "utf8"))[workerData.kind];
  const format = workerData.kind === "doubles" ? "gen9sigmaorigindoubles" : "gen9sigmaoriginsingles";
  let s = workerData.seed >>> 0;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pickSet = sets => { let r = rng() * sets.reduce((a, x) => a + x.chance, 0); for (let i = 0; i < sets.length; i++) { r -= sets[i].chance; if (r <= 0) return i; } return 0; };
  const team = () => {
    const idx = new Set();
    while (idx.size < 6) idx.add(Math.floor(rng() * pools.length));
    return [...idx].map(i => { const p = pools[i], k = pickSet(p.sets), set = p.sets[k];
      return {key: p.sid + "#" + k, set: {name: p.species, species: p.species, item: set.item || "", ability: set.ability, moves: set.moves, nature: set.nature,
        evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs), ivs: Object.assign({hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, set.ivs || {}), gender: ""}}; });
  };
  for (let b = 0; b < workerData.n; b++) {
    try {
      const A = team(), B = team();
      const battle = new Battle({formatid: format});
      battle.setPlayer("p1", {name: "A", team: A.map(x => x.set)});
      battle.setPlayer("p2", {name: "B", team: B.map(x => x.set)});
      let guard = 0;
      while (!battle.ended && battle.turn < 300 && guard++ < 2000) {
        for (const side of battle.sides) {
          if (side.requestState && !side.isChoiceDone()) {
            const c = decide(battle, side, rng);
            if (c === null || !battle.choose(side.id, c)) battle.choose(side.id, "default");
          }
        }
      }
      const fainted = side => side.pokemon.map(p => p.fainted ? 1 : 0);
      parentPort.postMessage({kind: workerData.kind, a: A.map(x => x.key), b: B.map(x => x.key), winner: battle.ended ? (battle.winner === "A" ? "A" : battle.winner === "B" ? "B" : null) : null,
        turns: battle.turn, af: fainted(battle.sides[0]), bf: fainted(battle.sides[1]),
        aorder: battle.sides[0].pokemon.map(p => p.set.species), border: battle.sides[1].pokemon.map(p => p.set.species)});
    } catch (e) {
      parentPort.postMessage({error: String(e && e.stack || e).slice(0, 800)});
    }
  }
}
