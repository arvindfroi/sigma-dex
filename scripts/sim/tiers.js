"use strict";
// Tiers the way Smogon makes them (1 Dec 2026, Arvind: "er det bare på randoms eller har du gjort det på en bedre måte?
// team comp + ai battler?"): usage in strong teams, with the tier above banned.
//   node scripts/sim/tiers.js POOLS_ALL.json singles|doubles OUT.json [SEARCHES=32] [GENERATIONS=15] [WORKERS=16] [SHARE=0.045]
// Stage 1: the team-building bot (teambuild.js, a genetic search for the teams that win most, played by the battle AI) builds
// teams from every Pokemon. Pokemon in at least SHARE of the best teams (Smogon's line for OU is 4.52 %) are the top tier
// ("Ubers"). Stage 2 bans them and builds again: the new heavy users are "OU". Then UU, RU, NU; the rest are below NU.
// Official Pokemon go through the same stages, so where they land next to their real Smogon tier says how good this is.
// Each search gives its 2 best teams (env ELITE_PER_SEARCH), so one search does not count its near-copies five times.
const fs = require("fs"), path = require("path"), {spawnSync} = require("child_process");

const [poolsFile, kind, outFile, nS, nG, nW, nShare] = process.argv.slice(2);
const searches = Number(nS) || 32, gens = Number(nG) || 15, workers = Number(nW) || 16, share = Number(nShare) || 0.045;
const TIERS = kind === "doubles" ? ["Top", "Strong", "Fair", "Low"] : ["Ubers", "OU", "UU", "RU", "NU"];
const all = JSON.parse(fs.readFileSync(poolsFile, "utf8"));
const banned = new Set(), result = {kind, searches, gens, share, stages: []};
const dir = path.dirname(path.resolve(outFile));
for (const tier of TIERS) {
  const pool = all[kind].filter(p => !banned.has(p.sid));
  const stagePools = path.join(dir, "tiers_pool_" + kind + "_" + tier + ".json");
  fs.writeFileSync(stagePools, JSON.stringify({[kind]: pool}));
  const stageOut = path.join(dir, "tiers_" + kind + "_" + tier + ".json");
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(__dirname, "teambuild.js"), stagePools, kind, stageOut, String(searches), String(gens), String(workers)],
    {stdio: ["ignore", "ignore", "inherit"], env: Object.assign({}, process.env, {ELITE_PER_SEARCH: "2"})});
  if (r.status !== 0 || !fs.existsSync(stageOut)) { console.error("stage " + tier + " failed"); break; }
  const tb = JSON.parse(fs.readFileSync(stageOut, "utf8"));
  const heavy = tb.picks.filter(p => p.share >= share).map(p => p.sid);
  heavy.forEach(s => banned.add(s));
  result.stages.push({tier, pool: pool.length, teams: tb.elite_count || null, picks: tb.picks, members: heavy, seconds: Math.round((Date.now() - t0) / 1000)});
  console.log(tier + ": " + heavy.length + " Pokemon (" + heavy.filter(s => !s.startsWith("off:")).length + " of ours) in " + Math.round((Date.now() - t0) / 1000) + " s");
  fs.writeFileSync(outFile, JSON.stringify(result, null, 1));
}
console.log("tiers -> " + outFile);
