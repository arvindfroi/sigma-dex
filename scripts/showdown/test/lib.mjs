// Small helpers for the tests: a battle of the mod between two teams, played by scripted choices or at random.
import fs from "node:fs";
import path from "node:path";
import {Dex, Battle, PRNG, toID, extractChannelMessages} from "@pkmn/sim";
import {sigmaDex, battleFormat, FORMATS} from "../src/mod.mjs";

const HERE = import.meta.dirname, read = f => JSON.parse(fs.readFileSync(path.join(HERE, f), "utf8"));
export const G = read("../src/generated.json"), facts = read("../releases/glory-1.1.2.json");
export const dex = sigmaDex(Dex, G, facts);
export {Dex, toID, FORMATS, PRNG, extractChannelMessages};
const formats = {};
export function battle(teams, {format = "ubers", seed = "sodium,00000000000000000000000000000001", plain = false} = {}) {
  let f = formats[format] ||= battleFormat(dex, format);
  if (plain) {                                                         // no preview, no picking: for the tests of single rules
    const key = "plain-" + plain;
    if (!formats[key]) { dex.formats.extend([{section: "T"}, {name: "[Gen 9] Sigma test " + plain, mod: "sigma", gameType: plain, ruleset: ["Max Level = 100"]}]); formats[key] = dex.formats.get("[Gen 9] Sigma test " + plain); }
    f = formats[key];
  }
  const b = new Battle({format: f, formatid: f.id, seed, strictChoices: false, p1: {name: "A", team: teams[0].map(mon)}, p2: {name: "B", team: teams[1].map(mon)}});
  return b;
}
/** A short way to write a Pokemon: ["Leafaxer", "Leftovers", "Overgrow", ["Tackle"], {evs, nature, level, ivs, gender}] */
export function mon(m) {
  if (!Array.isArray(m)) return m;
  const [name, item, ability, moves, more = {}] = m, s = dex.species.get(name);
  if (!s.exists) throw new Error("no species " + name);
  for (const x of moves) if (!dex.moves.get(x).exists) throw new Error("no move " + x);
  return Object.assign({name: s.baseSpecies, species: s.name, item: item || "", ability: ability || s.abilities[0], moves, nature: "Serious", gender: s.gender || "M",
    evs: {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 100}, more);
}
export const log = b => b.log.filter(l => !/^\|(t:|gametype|gen|tier|rule|player|teamsize|start|clearpoke|poke|teampreview|$)/.test(l) && l !== "|");
