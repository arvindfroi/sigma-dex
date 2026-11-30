"use strict";
// node scripts/sim/setup.js EXPORT_DIR SHOWDOWN_DIR
// Copies the "sigma" mod (made by scripts/sim_export.py) into an installed pokemon-showdown (npm, 0.11.11) and adds two
// formats to it. The formats follow Origin HeartGold's battles: Gen 9 rules (hg-engine), no Team Preview (the game has
// none), no Terastal / Dynamax / Z-moves, no Sleep or Evasion clauses (the game has none); Species Clause only so a random
// team never has the same Pokemon twice. Singles at level 100, doubles at level 50.
const fs = require("fs"), path = require("path");
const [exportDir, sd] = process.argv.slice(2);
const dst = path.join(sd, "dist", "data", "mods", "sigma");
fs.rmSync(dst, {recursive: true, force: true});
fs.mkdirSync(dst, {recursive: true});
for (const f of fs.readdirSync(path.join(exportDir, "mod"))) fs.copyFileSync(path.join(exportDir, "mod", f), path.join(dst, f));
const formatsFile = path.join(sd, "dist", "config", "formats.js");
let src = fs.readFileSync(formatsFile, "utf8");
const MARK = "/* sigma formats */";
if (!src.includes(MARK)) {
  const ours = MARK + `
  {name: "[Gen 9] Sigma Origin Singles", mod: "sigma", gameType: "singles", searchShow: false,
    ruleset: ["Species Clause", "Terastal Clause", "Cancel Mod", "HP Percentage Mod", "Default Level = 100", "Max Level = 100"]},
  {name: "[Gen 9] Sigma Origin Doubles", mod: "sigma", gameType: "doubles", searchShow: false,
    ruleset: ["Species Clause", "Terastal Clause", "Cancel Mod", "HP Percentage Mod", "Default Level = 50", "Max Level = 100"]},
`;
  src = src.replace("const Formats = [", "const Formats = [\n" + ours);
  fs.writeFileSync(formatsFile, src);
}
console.log("sigma mod and formats installed in", sd);
