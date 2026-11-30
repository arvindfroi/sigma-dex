"use strict";
// A/B test of two battle AIs (30 Nov 2026): the same two random teams play twice with the sides swapped, AI "new" on one side
// and AI "old" on the other, so luck of the teams cancels out. Prints how often the new AI won.
//   node scripts/sim/abtest.js POOLS.json singles|doubles PAIRS [WORKERS] [NEW=./ai.js] [OLD=./ai_v1.js]
// Rule written before the test (Arvind: better sims): the new AI replaces the old one only if it wins at least 55 % here and
// the official Pokemon's tier order (scripts/sim_analyze.py --tiers) is no worse with it.
const {Worker, isMainThread, parentPort, workerData} = require("worker_threads");
const fs = require("fs"), os = require("os"), path = require("path");

if (isMainThread) {
  const [poolsFile, kind, nStr, wStr, newAi, oldAi] = process.argv.slice(2);
  const n = Number(nStr), workers = Math.max(1, Number(wStr) || os.cpus().length - 1);
  let wins = 0, games = 0, draws = 0, done = 0;
  for (let w = 0; w < workers; w++) {
    const per = Math.floor(n / workers) + (w < n % workers ? 1 : 0);
    const worker = new Worker(__filename, {workerData: {poolsFile, kind, n: per, seed: 4242 + w * 7919,
      newAi: path.resolve(newAi || path.join(__dirname, "ai.js")), oldAi: path.resolve(oldAi || path.join(__dirname, "ai_v1.js"))}});
    worker.on("message", m => { wins += m.wins; games += m.games; draws += m.draws; });
    worker.on("exit", () => {
      if (++done < workers) return;
      const p = wins / Math.max(1, games - draws), se = Math.sqrt(p * (1 - p) / Math.max(1, games - draws));
      console.log(JSON.stringify({kind, games, draws, new_wins: wins, new_share: +p.toFixed(4), ci95: [+(p - 1.96 * se).toFixed(4), +(p + 1.96 * se).toFixed(4)]}));
    });
  }
} else {
  const {Battle} = require("pokemon-showdown");
  const NEW = require(workerData.newAi).decide, OLD = require(workerData.oldAi).decide;
  const pools = JSON.parse(fs.readFileSync(workerData.poolsFile, "utf8"))[workerData.kind];
  const format = workerData.kind === "doubles" ? "gen9sigmaorigindoubles" : "gen9sigmaoriginsingles";
  let s = workerData.seed >>> 0;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pickSet = sets => { let r = rng() * sets.reduce((a, x) => a + x.chance, 0); for (let i = 0; i < sets.length; i++) { r -= sets[i].chance; if (r <= 0) return i; } return 0; };
  const team = () => {
    const idx = new Set();
    while (idx.size < 6) idx.add(Math.floor(rng() * pools.length));
    return [...idx].map(i => { const p = pools[i], set = p.sets[pickSet(p.sets)];
      return {name: p.species, species: p.species, item: set.item || "", ability: set.ability, moves: set.moves, nature: set.nature,
        evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs), ivs: Object.assign({hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, set.ivs || {}), gender: ""}; });
  };
  function play(A, B, aiA, aiB, seed) {
    const battle = new Battle({formatid: format, seed: [seed & 0xffff, seed >>> 16 & 0xffff, 7, 11]});
    battle.setPlayer("p1", {name: "A", team: A});
    battle.setPlayer("p2", {name: "B", team: B});
    let guard = 0;
    while (!battle.ended && battle.turn < 300 && guard++ < 2000)
      for (const [side, ai] of [[battle.sides[0], aiA], [battle.sides[1], aiB]])
        if (side.requestState && !side.isChoiceDone()) {
          let c = null;
          try { c = ai(battle, side, rng); } catch (e) { c = null; }
          if (c === null || !battle.choose(side.id, c)) battle.choose(side.id, "default");
        }
    return battle.winner === "A" ? "A" : battle.winner === "B" ? "B" : null;
  }
  let wins = 0, games = 0, draws = 0;
  for (let b = 0; b < workerData.n; b++) {
    const A = team(), B = team(), seed = Math.floor(rng() * 4294967295);
    try {
      const w1 = play(A, B, NEW, OLD, seed), w2 = play(A, B, OLD, NEW, seed);
      games += 2;
      if (w1 === "A") wins++; else if (!w1) draws++;
      if (w2 === "B") wins++; else if (!w2) draws++;
    } catch (e) { /* a broken battle counts for nobody */ }
  }
  parentPort.postMessage({wins, games, draws});
}
