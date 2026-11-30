"use strict";
// Team-building bot (30 Nov 2026, Arvind: "er han ikke en trick room sweeper da? det burde vell vises hvis vi team building bot?").
// A genetic search for the teams that win the most: each team plays a fixed gauntlet of random teams (the same AI and rules
// as run.js); the best teams are kept, changed a little (one Pokemon or set swapped, often for a partner that fits a member:
// a Trick Room setter for a Trick Room attacker, a rain setter for Swift Swim ...) and mixed. Many searches run side by side
// from different random starts, so the result is a set of strong, different teams - and how often each Pokemon ends up in them.
//   node scripts/sim/teambuild.js POOLS.json singles|doubles OUT.json [SEARCHES] [GENERATIONS] [WORKERS]   (env SIGMA_AI = AI file, default ./ai.js)
const {Worker, isMainThread, parentPort, workerData} = require("worker_threads");
const fs = require("fs"), os = require("os");

// what a Pokemon sets up for its team, and what it needs from its team
const SETS_UP = {
  trickroom: s => s.moves.includes("Trick Room"),
  rain: s => ["Drizzle", "Primordial Sea"].includes(s.ability) || s.moves.includes("Rain Dance"),
  sun: s => ["Drought", "Desolate Land", "Orichalcum Pulse"].includes(s.ability) || s.moves.includes("Sunny Day"),
  sand: s => s.ability === "Sand Stream" || s.moves.includes("Sandstorm"),
  snow: s => s.ability === "Snow Warning" || s.moves.includes("Snowscape") || s.moves.includes("Hail"),
  tailwind: s => s.moves.includes("Tailwind") || s.moves.includes("Siro Stream"),
};
const NEEDS = {
  trickroom: s => /^trick_room/.test(s.role),
  rain: s => ["Swift Swim", "Rain Dish", "Hydration", "Dry Skin", "Arctic Swimmer"].includes(s.ability),
  sun: s => ["Chlorophyll", "Solar Power", "Leaf Mane", "Protosynthesis", "Flower Gift"].includes(s.ability),
  sand: s => ["Sand Rush", "Sand Force", "Sand Veil", "Ore Body"].includes(s.ability),
  snow: s => ["Slush Rush", "Ice Body", "Snow Cloak", "Cold-hearted"].includes(s.ability),
};

if (isMainThread) {
  const [poolsFile, kind, outFile, nS, nG, nW] = process.argv.slice(2);
  const searches = Number(nS) || 16, gens = Number(nG) || 25, workers = Math.min(searches, Number(nW) || Math.max(1, os.cpus().length - 2));
  const results = [];
  let left = searches, next = 0;
  const t0 = Date.now();
  const start = w => {
    if (next >= searches) return;
    const id = next++;
    const worker = new Worker(__filename, {workerData: {poolsFile, kind, gens, seed: 1000 + id * 7919, id}});
    worker.on("message", m => {
      if (m.progress) { console.log("search " + id + " gen " + m.progress + " best " + m.best.toFixed(3)); return; }
      results.push(m);
      console.log("search " + id + " done: " + m.elite[0].fitness.toFixed(3) + " (" + ((Date.now() - t0) / 1000).toFixed(0) + " s)");
      if (--left === 0) finish(); else start();
    });
    worker.on("error", e => { console.error("worker", e); if (--left === 0) finish(); else start(); });
  };
  for (let w = 0; w < workers; w++) start();
  function finish() {
    const elite = results.flatMap(r => r.elite).sort((a, b) => b.fitness - a.fitness);
    const count = {};
    for (const t of elite) for (const k of t.team) { const sid = k.split("#")[0]; count[sid] = (count[sid] || 0) + 1; }
    const picks = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([sid, n]) => ({sid, teams: n, share: +(n / elite.length).toFixed(3)}));
    fs.writeFileSync(outFile, JSON.stringify({kind, searches, generations: gens, elite_count: elite.length, teams: elite.slice(0, 60), picks}, null, 1));
    console.log("best teams -> " + outFile + "; most picked: " + picks.slice(0, 12).map(p => p.sid + " " + p.teams).join(", "));
  }
} else {
  const {Battle} = require("pokemon-showdown");
  const {decide} = require(process.env.SIGMA_AI ? require("path").resolve(process.env.SIGMA_AI) : "./ai.js");
  const pools = JSON.parse(fs.readFileSync(workerData.poolsFile, "utf8"))[workerData.kind];
  const format = workerData.kind === "doubles" ? "gen9sigmaorigindoubles" : "gen9sigmaoriginsingles";
  let s = workerData.seed >>> 0;
  const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const key = (i, k) => pools[i].sid + "#" + k;
  const all = [];
  pools.forEach((p, i) => p.sets.forEach((set, k) => all.push({i, k, set})));
  const pickSet = sets => { let r = rng() * sets.reduce((a, x) => a + x.chance, 0); for (let i = 0; i < sets.length; i++) { r -= sets[i].chance; if (r <= 0) return i; } return 0; };
  const randomMember = () => { const i = Math.floor(rng() * pools.length); return [i, pickSet(pools[i].sets)]; };
  // a partner that fits one of the team: someone who sets up what a member needs, or needs what a member sets up
  const partner = team => {
    const [i, k] = team[Math.floor(rng() * team.length)], set = pools[i].sets[k];
    const wants = Object.keys(NEEDS).filter(c => NEEDS[c](set)), gives = Object.keys(SETS_UP).filter(c => SETS_UP[c](set));
    const fits = all.filter(x => wants.some(c => SETS_UP[c](x.set)) || gives.some(c => NEEDS[c] && NEEDS[c](x.set)));
    if (!fits.length) return randomMember();
    const x = fits[Math.floor(rng() * fits.length)];
    return [x.i, x.k];
  };
  const valid = team => new Set(team.map(([i]) => i)).size === team.length;
  const randomTeam = () => { const t = []; while (t.length < 6) { const m = rng() < 0.3 && t.length ? partner(t) : randomMember(); if (!t.some(([i]) => i === m[0])) t.push(m); } return t; };
  const toSets = team => team.map(([i, k]) => { const p = pools[i], set = p.sets[k];
    return {name: p.species, species: p.species, item: set.item || "", ability: set.ability, moves: set.moves, nature: set.nature,
      evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs), ivs: Object.assign({hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, set.ivs || {})}; });
  // opponents: 12 random teams and up to 12 of the best teams found so far ("hall of fame"), so the search keeps finding
  // teams that beat strong teams, not only random ones
  const gauntlet = Array.from({length: 12}, () => toSets(randomTeam()));
  const hall = [];
  function play(a, b) {
    const battle = new Battle({formatid: format});
    battle.setPlayer("p1", {name: "A", team: a});
    battle.setPlayer("p2", {name: "B", team: b});
    let guard = 0;
    while (!battle.ended && battle.turn < 300 && guard++ < 2000)
      for (const side of battle.sides) if (side.requestState && !side.isChoiceDone()) {
        const c = decide(battle, side, rng);
        if (c === null || !battle.choose(side.id, c)) battle.choose(side.id, "default");
      }
    return battle.winner === "A" ? 1 : battle.winner === "B" ? 0 : 0.5;
  }
  const fitness = team => { const sets = toSets(team); let w = 0;
    const opp = gauntlet.concat(hall.map(h => h.sets));
    for (const g of opp) { try { w += play(sets, g); } catch (e) { w += 0.5; } }
    return w / opp.length; };
  const mutate = team => {
    const t = team.map(x => x.slice()), j = Math.floor(rng() * 6), r = rng();
    if (r < 0.25) t[j][1] = Math.floor(rng() * pools[t[j][0]].sets.length);        // another set
    else t[j] = rng() < 0.5 ? partner(t.filter((_, n) => n !== j)) : randomMember(); // another Pokemon (often a partner)
    return valid(t) ? t : team;
  };
  const cross = (a, b) => { const t = a.slice(0, 3).map(x => x.slice()); for (const m of b) if (t.length < 6 && !t.some(([i]) => i === m[0])) t.push(m.slice());
    while (t.length < 6) { const m = randomMember(); if (!t.some(([i]) => i === m[0])) t.push(m); } return t; };
  let pop = Array.from({length: 20}, randomTeam).map(t => ({t, f: fitness(t)}));
  for (let g = 1; g <= workerData.gens; g++) {
    pop.sort((a, b) => b.f - a.f);
    const keep = pop.slice(0, 6);
    if (g % 3 === 0) {                                  // the two best join the hall of fame (12 at most, oldest leave)
      for (const p of keep.slice(0, 2)) hall.push({sets: toSets(p.t)});
      while (hall.length > 12) hall.shift();
    }
    const kids = [];
    while (kids.length < 14) {
      const a = keep[Math.floor(rng() * keep.length)].t, b = keep[Math.floor(rng() * keep.length)].t;
      const c = rng() < 0.4 ? cross(a, b) : mutate(a);
      kids.push({t: c, f: fitness(c)});
    }
    for (const k of keep) k.f = (k.f + fitness(k.t)) / 2;     // re-test the survivors so luck does not keep a team on top
    pop = keep.concat(kids);
    if (g % 5 === 0) parentPort.postMessage({progress: g, best: Math.max(...pop.map(p => p.f))});
  }
  pop.sort((a, b) => b.f - a.f);
  parentPort.postMessage({id: workerData.id, elite: pop.slice(0, Number(process.env.ELITE_PER_SEARCH) || 5).map(p => ({fitness: p.f, team: p.t.map(([i, k]) => key(i, k)), species: p.t.map(([i]) => pools[i].species)}))});
}
