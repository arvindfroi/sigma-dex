#!/usr/bin/env node
// Finds the levels of Random Singles: random teams fight each other with the computer player on both sides, and a Pokemon whose
// teams win too much goes down a level, one that wins too little goes up. node balance_random.mjs [rounds] [battles per round]
// writes random_levels.json; build.mjs takes it in. Runs on all cores but two.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {Worker, isMainThread, parentPort, workerData} from "node:worker_threads";
import {Dex, Battle, PRNG} from "@pkmn/sim";
const HERE = import.meta.dirname, read = f => JSON.parse(fs.readFileSync(path.join(HERE, f), "utf8"));

if (!isMainThread) {
  const {sigmaDex, battleFormat, FORMATS} = await import("./src/mod.mjs"), {decide} = await import("./src/ai.mjs"), {randomTeam} = await import("./src/teams.mjs");
  const D = read("../../site/showdown/data.json"), dex = sigmaDex(Dex, read("src/generated.json"), read("releases/glory-1.1.2.json")), f = battleFormat(dex, "random"), F = FORMATS[0];
  const st = (l, or) => Object.fromEntries(["hp", "atk", "def", "spa", "spd", "spe"].map((k, i) => [k, l?.[i] ?? or]));
  const full = s => { const sp = dex.species.get(s.species); return {name: sp.baseSpecies, species: sp.name, item: s.item, ability: s.ability, moves: s.moves, nature: s.nature, gender: sp.gender || "", evs: st(s.evs, 0), ivs: st(s.ivs, 31), level: s.level}; };
  parentPort.on("message", ({levels, from, n}) => {
    D.random = D.random.map(([k]) => [k, levels[k]]);
    const out = [];
    for (let i = from; i < from + n; i++) {
      const prng = new PRNG(`sodium,${i.toString(16).padStart(32, "0")}`), teams = [randomTeam(D, "random", prng), randomTeam(D, "random", prng)];
      const b = new Battle({format: f, formatid: f.id, seed: `sodium,${(i + 7e6).toString(16).padStart(32, "0")}`, strictChoices: false, send() {}, p1: {name: "A", team: teams[0].map(full)}, p2: {name: "B", team: teams[1].map(full)}});
      let steps = 0;
      try {
        while (!b.ended && steps++ < 400) { for (const s of b.sides) if (s.activeRequest && !s.activeRequest.wait && !s.isChoiceDone()) { if (!s.choose(decide(b, s, "hard", F))) s.autoChoose(); } b.commitChoices(); }
      } catch (e) { continue; }
      if (b.winner) out.push([teams[0].map(s => s.species), teams[1].map(s => s.species), b.winner === "A" ? 1 : 0, b.turn]);
    }
    parentPort.postMessage(out);
  });
} else {
  const rounds = Number(process.argv[2] || 5), per = Number(process.argv[3] || 3000), D = read("../../site/showdown/data.json"), file = read("random_levels.json"), jobs = Math.max(2, os.cpus().length - 2);
  const bst = k => D.mons[k].b.reduce((a, b) => a + b, 0), levels = Object.fromEntries(D.random.map(([k]) => [k, file.levels[k] || Math.round(Math.max(68, Math.min(95, 82 - (bst(k) - 520) / 12)))]));
  const workers = Array.from({length: jobs}, () => new Worker(import.meta.filename, {workerData: 1}));
  let at = 1 + Math.floor(Math.random() * 1e6);
  for (let r = 0; r < rounds; r++) {
    const t0 = Date.now(), n = Math.ceil(per / jobs), all = (await Promise.all(workers.map(w => new Promise(ok => { w.once("message", ok); w.postMessage({levels, from: at, n}); at += n; })))).flat();
    // strength by regression: the log-odds of winning = own six minus their six; a pull to zero for the ones seen little
    const s = Object.fromEntries(Object.keys(levels).map(k => [k, 0])), seen = {};
    for (const [a, b] of all) for (const k of [...a, ...b]) seen[k] = (seen[k] || 0) + 1;
    for (let it = 0; it < 60; it++) { const g = {}, hh = {}; for (const [a, b, w] of all) { const z = a.reduce((x, k) => x + s[k], 0) - b.reduce((x, k) => x + s[k], 0), p = 1 / (1 + Math.exp(-z)), e = w - p, v = p * (1 - p); for (const k of a) { g[k] = (g[k] || 0) + e; hh[k] = (hh[k] || 0) + v; } for (const k of b) { g[k] = (g[k] || 0) - e; hh[k] = (hh[k] || 0) + v; } } for (const k in s) s[k] += 0.5 * ((g[k] || 0) - 3 * s[k]) / ((hh[k] || 0) + 3); }
    const mean = Object.values(s).reduce((a, b) => a + b, 0) / Object.keys(s).length, dev = Math.sqrt(Object.values(s).reduce((a, b) => a + (b - mean) ** 2, 0) / Object.keys(s).length);
    let moved = 0; for (const k in levels) { const step = Math.max(-6, Math.min(6, Math.round((s[k] - mean) * 7))); if (step) moved++; levels[k] = Math.max(55, Math.min(100, levels[k] - step)); }
    const top = Object.keys(s).sort((a, b) => s[b] - s[a]);
    console.log(`round ${r + 1}: ${all.length} battles in ${Math.round((Date.now() - t0) / 1000)} s, ${(all.reduce((a, x) => a + x[3], 0) / all.length).toFixed(1)} turns, spread ${dev.toFixed(3)}, ${moved} levels changed; strongest ${top.slice(0, 4).map(k => `${D.mons[k].n} ${s[k].toFixed(2)} -> L${levels[k]}`).join(", ")}; weakest ${top.slice(-4).map(k => `${D.mons[k].n} ${s[k].toFixed(2)} -> L${levels[k]}`).join(", ")}`);
    fs.writeFileSync(path.join(HERE, "random_levels.json"), JSON.stringify({note: file.note, made: new Date().toISOString().slice(0, 10), levels}, null, 1) + "\n");
  }
  workers.forEach(w => w.terminate());
}
