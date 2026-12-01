"use strict";
// Battle test of a Pokemon's ability, item and nature (1 Dec 2026, Arvind: "testet du med ulike ability og slik? ... kan du
// gjøre det bedre?"). For each trial one of our Pokemon (M) gets its suggested set, random teammates and a random opponent
// team; then the SAME battle (same teams, same battle seed) is played once per variant of M's set: the set as suggested,
// and the set with only its ability, only its item or only its nature swapped. The other five Pokemon never change, so the
// difference between two variants is what that one choice does. Small teams (3 against 3 in singles, 4 against 4 in
// doubles) so one Pokemon counts for more of the result.
//   node scripts/sim/variant_test.js POOLS_FINAL.json VARIANTS.json OUT.jsonl singles|doubles TRIALS_PER_MON [WORKERS=8] [AI=./ai_v1.js]
// VARIANTS.json comes from scripts/sim_variants.py make; one output line per trial: {sid, o: [result of each variant: 1 / 0.5 / 0]}.
const {Worker, isMainThread, parentPort, workerData} = require("worker_threads");
const fs = require("fs"), path = require("path");

if (isMainThread) {
  const [poolsFile, varFile, outFile, kind, nStr, wStr, aiFile] = process.argv.slice(2);
  const per = Number(nStr) || 500, workers = Number(wStr) || 8;
  const V = JSON.parse(fs.readFileSync(varFile, "utf8"))[kind];
  const sids = Object.keys(V);
  const jobs = [];
  for (let t = 0; t < per; t++) for (const sid of sids) jobs.push(sid);
  const out = fs.createWriteStream(outFile, {flags: "a"});
  let done = 0, ended = 0;
  const t0 = Date.now();
  for (let w = 0; w < workers; w++) {
    const mine = jobs.filter((_, i) => i % workers === w);
    const worker = new Worker(__filename, {workerData: {poolsFile, varFile, kind, jobs: mine, seed: 4242 + w * 7919,
      aiFile: path.resolve(aiFile || path.join(__dirname, "ai_v1.js"))}});
    worker.on("message", m => {
      out.write(JSON.stringify(m) + "\n");
      if (++done % 2000 === 0) console.log(done + " / " + jobs.length + " trials, " + ((Date.now() - t0) / 1000).toFixed(0) + " s");
    });
    worker.on("error", e => console.error(e));
    worker.on("exit", () => { if (++ended === workers) { out.end(); console.log("done " + done + " trials, " + ((Date.now() - t0) / 1000).toFixed(0) + " s"); } });
  }
} else {
  const {Battle} = require("pokemon-showdown");
  const {decide} = require(workerData.aiFile);
  const pools = JSON.parse(fs.readFileSync(workerData.poolsFile, "utf8"))[workerData.kind];
  const V = JSON.parse(fs.readFileSync(workerData.varFile, "utf8"))[workerData.kind];
  const bySid = Object.fromEntries(pools.map(p => [p.sid, p]));
  const doubles = workerData.kind === "doubles";
  const format = doubles ? "gen9sigmaorigindoubles" : "gen9sigmaoriginsingles";
  const size = Number(process.env.SIGMA_TEAM_SIZE) || (doubles ? 4 : 3);     // env SIGMA_TEAM_SIZE=6 for full teams
  let s = workerData.seed >>> 0;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pickSet = sets => { let r = rng() * sets.reduce((a, x) => a + x.chance, 0); for (let i = 0; i < sets.length; i++) { r -= sets[i].chance; if (r <= 0) return i; } return 0; };
  const toSet = (p, set) => ({name: p.species, species: p.species, item: set.item || "", ability: set.ability || "No Ability", moves: set.moves, nature: set.nature,
    evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs), ivs: Object.assign({hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, set.ivs || {}), gender: ""});
  const randomMons = (n, taken) => {
    const out = [];
    let g = 0;
    while (out.length < n && g++ < 1000) {
      const p = pools[Math.floor(rng() * pools.length)];
      if (taken.has(p.sid)) continue;
      taken.add(p.sid);
      out.push(toSet(p, p.sets[pickSet(p.sets)]));
    }
    return out;
  };
  function play(team, opp, seed) {
    const battle = new Battle({formatid: format, seed});
    battle.setPlayer("p1", {name: "A", team});
    battle.setPlayer("p2", {name: "B", team: opp});
    let guard = 0;
    while (!battle.ended && battle.turn < 300 && guard++ < 2000)
      for (const side of battle.sides) if (side.requestState && !side.isChoiceDone()) {
        let c = null;
        try { c = decide(battle, side, rng); } catch (e) { c = null; }
        if (c === null || !battle.choose(side.id, c)) battle.choose(side.id, "default");
      }
    return battle.winner === "A" ? 1 : battle.winner === "B" ? 0 : 0.5;
  }
  for (const sid of workerData.jobs) {
    try {
      const p = bySid[sid], v = V[sid];
      const base = p.sets[0];
      const mates = randomMons(size - 1, new Set([sid]));
      const opp = randomMons(size, new Set([sid]));
      const slot = Math.floor(rng() * size);               // M is not always the lead
      const seed = [0, 0, 0, 0].map(() => Math.floor(rng() * 65536));
      const o = v.variants.map(x => {
        const set = Object.assign({}, base, x.what === "base" ? {} : {[x.what]: x.value});
        const team = mates.slice();
        team.splice(slot, 0, toSet(p, set));
        return play(team, opp, seed.slice());
      });
      parentPort.postMessage({sid, o});
    } catch (e) {
      parentPort.postMessage({sid, error: String(e && e.message || e).slice(0, 300)});
    }
  }
}
