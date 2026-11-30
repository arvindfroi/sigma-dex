"use strict";
// Controlled synergy tests (1 Dec 2026, Arvind: "there might me korrelation in win% when you have slow mons and trick room
// setters for example"). For each trial: one setter (a set with Trick Room, rain, sun or Tailwind), three Pokemon that
// should profit from it ("users") or three that should not ("others"), the same two random fillers, and one random
// opponent. Four teams play that opponent with the same battle seed: users + the setter's effect, users + the effect
// swapped for Splash / No Ability, others + effect, others + Splash. Synergy = (users with - users without) - (others with -
// others without): the filler's own cost cancels out, what is left is how much MORE the effect helps the users.
//   node scripts/sim/synergy_test.js POOLS_ALL.json singles|doubles ARCHETYPE TRIALS [WORKERS=8] [AI=./ai_v1.js]
//   ARCHETYPE = trickroom | rain | sun | tailwind
const {Worker, isMainThread, parentPort, workerData} = require("worker_threads");
const fs = require("fs"), path = require("path"), os = require("os");

if (isMainThread) {
  const [poolsFile, kind, arche, nStr, wStr, aiFile] = process.argv.slice(2);
  const n = Number(nStr) || 2000, workers = Number(wStr) || 8;
  const tot = {trials: 0, uw: 0, un: 0, ow: 0, on: 0, d: [], skipped: 0};
  let done = 0;
  for (let w = 0; w < workers; w++) {
    const worker = new Worker(__filename, {workerData: {poolsFile, kind, arche, n: Math.floor(n / workers) + (w < n % workers ? 1 : 0), seed: 777 + w * 7919,
      aiFile: path.resolve(aiFile || path.join(__dirname, "ai_v1.js"))}});
    worker.on("message", m => { for (const k of ["trials", "uw", "un", "ow", "on", "skipped"]) tot[k] += m[k]; tot.d.push(...m.d); });
    worker.on("error", e => console.error(e));
    worker.on("exit", () => {
      if (++done < workers) return;
      const N = tot.trials, mean = tot.d.reduce((a, b) => a + b, 0) / N, sd = Math.sqrt(tot.d.reduce((a, b) => a + (b - mean) ** 2, 0) / (N - 1));
      const r = x => +(100 * x / N).toFixed(1);
      console.log(JSON.stringify({kind, arche, ai: path.basename(aiFile || "ai_v1.js"), trials: N, skipped: tot.skipped,
        win_users_with: r(tot.uw), win_users_without: r(tot.un), win_others_with: r(tot.ow), win_others_without: r(tot.on),
        synergy_points: +(100 * mean).toFixed(2), ci95: [+(100 * (mean - 1.96 * sd / Math.sqrt(N))).toFixed(2), +(100 * (mean + 1.96 * sd / Math.sqrt(N))).toFixed(2)]}));
    });
  }
} else {
  const {Battle, Dex} = require("pokemon-showdown");
  const {decide} = require(workerData.aiFile);
  const pools = JSON.parse(fs.readFileSync(workerData.poolsFile, "utf8"))[workerData.kind];
  const D = Dex.mod("sigma");
  const format = workerData.kind === "doubles" ? "gen9sigmaorigindoubles" : "gen9sigmaoriginsingles";
  let s = workerData.seed >>> 0;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pick = a => a[Math.floor(rng() * a.length)];
  const spe = name => { const sp = D.species.get(name); return sp && sp.exists ? sp.baseStats.spe : 0; };
  const attacksOfType = (set, type) => set.moves.some(m => { const mv = D.moves.get(m); return mv.exists && mv.type === type && mv.category !== "Status"; });
  const has = (set, m) => set.moves.includes(m);
  const A = {
    trickroom: {setter: x => has(x.s, "Trick Room"), user: x => spe(x.p.species) <= 55, other: x => spe(x.p.species) >= 85 && !has(x.s, "Trick Room"),
      off: set => Object.assign({}, set, {moves: set.moves.map(m => m === "Trick Room" ? "Splash" : m)})},
    rain: {setter: x => ["Drizzle", "Primordial Sea"].includes(x.s.ability) || has(x.s, "Rain Dance"),
      user: x => ["Swift Swim", "Rain Dish", "Hydration", "Dry Skin"].includes(x.s.ability) || attacksOfType(x.s, "Water"),
      other: x => !attacksOfType(x.s, "Water") && !attacksOfType(x.s, "Fire") && !["Swift Swim", "Rain Dish", "Hydration", "Dry Skin"].includes(x.s.ability),
      off: set => Object.assign({}, set, {ability: ["Drizzle", "Primordial Sea"].includes(set.ability) ? "No Ability" : set.ability, moves: set.moves.map(m => m === "Rain Dance" ? "Splash" : m)})},
    sun: {setter: x => ["Drought", "Desolate Land", "Orichalcum Pulse"].includes(x.s.ability) || has(x.s, "Sunny Day"),
      user: x => ["Chlorophyll", "Solar Power", "Protosynthesis", "Flower Gift", "Leaf Guard"].includes(x.s.ability) || attacksOfType(x.s, "Fire"),
      other: x => !attacksOfType(x.s, "Fire") && !attacksOfType(x.s, "Water") && !["Chlorophyll", "Solar Power", "Protosynthesis", "Flower Gift"].includes(x.s.ability),
      off: set => Object.assign({}, set, {ability: ["Drought", "Desolate Land", "Orichalcum Pulse"].includes(set.ability) ? "No Ability" : set.ability, moves: set.moves.map(m => m === "Sunny Day" ? "Splash" : m)})},
    tailwind: {setter: x => has(x.s, "Tailwind") || has(x.s, "Siro Stream"), user: x => { const v = spe(x.p.species); return v >= 60 && v <= 100; }, other: x => spe(x.p.species) <= 45,
      off: set => Object.assign({}, set, {moves: set.moves.map(m => m === "Tailwind" ? "Splash" : m)})},
  }[workerData.arche];
  const all = [];
  pools.forEach(p => p.sets.forEach((set, k) => all.push({p, s: set, k})));
  const setters = all.filter(A.setter), users = all.filter(x => A.user(x) && !A.setter(x)), others = all.filter(x => A.other(x) && !A.setter(x));
  const toSet = (p, set) => ({name: p.species, species: p.species, item: set.item || "", ability: set.ability || "No Ability", moves: set.moves, nature: set.nature,
    evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs), ivs: Object.assign({hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, set.ivs || {}), gender: ""});
  const draw = (from, n, taken) => { const out = []; let g = 0; while (out.length < n && g++ < 500) { const x = pick(from); if (!taken.has(x.p.species)) { taken.add(x.p.species); out.push(x); } } return out.length === n ? out : null; };
  const randomTeam = taken => draw(all, 6, taken);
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
  const res = {trials: 0, uw: 0, un: 0, ow: 0, on: 0, d: [], skipped: 0};
  for (let t = 0; t < workerData.n; t++) {
    try {
      const st = pick(setters), taken = new Set([st.p.species]);
      const u = draw(users, 3, new Set(taken)), o = draw(others, 3, new Set(taken));
      if (!u || !o) { res.skipped++; continue; }
      const t2 = new Set([st.p.species, ...u.map(x => x.p.species), ...o.map(x => x.p.species)]);
      const fill = draw(all, 2, t2);
      const opp = randomTeam(new Set());
      if (!fill || !opp) { res.skipped++; continue; }
      const seed = [0, 0, 0, 0].map(() => Math.floor(rng() * 65536));
      const on = toSet(st.p, st.s), offSet = toSet(st.p, A.off(st.s)), oppT = opp.map(x => toSet(x.p, x.s));
      const mk = (lead, mates) => [lead].concat(mates.map(x => toSet(x.p, x.s)), fill.map(x => toSet(x.p, x.s)));
      const uw = play(mk(on, u), oppT, seed.slice()), un = play(mk(offSet, u), oppT, seed.slice());
      const ow = play(mk(on, o), oppT, seed.slice()), onn = play(mk(offSet, o), oppT, seed.slice());
      res.trials++; res.uw += uw; res.un += un; res.ow += ow; res.on += onn;
      res.d.push((uw - un) - (ow - onn));
    } catch (e) { res.skipped++; }
  }
  parentPort.postMessage(res);
}
