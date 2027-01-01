// words.json: what the battle says. The sentences are Pokemon Showdown's (data/text, MIT licence), only for the moves, abilities
// and items this game has, with ours added.
import path from "node:path";
import {toID} from "@pkmn/sim";
const T = path.join(import.meta.dirname, "node_modules/@pkmn/sim/build/esm/data/text/");
const [{DefaultText}, {MovesText}, {AbilitiesText}, {ItemsText}] = await Promise.all(["default", "moves", "abilities", "items"].map(f => import(T + f + ".mjs")));
const OURS = {
  rechargeherb: {end: "  {POKEMON}'s Recharge Herb means it won't need to recharge!"},
  witherstorm: {weatherName: "Wither Storm", start: "  A Wither Storm began to rage!", end: "  The Wither Storm has died down.", upkeep: "  (The Wither Storm rages on.)"},
  typebeam: {start: "  {POKEMON}'s type matchups were turned upside down!"},
  malevolentshrine: {start: "  A Malevolent Shrine opened! {POKEMON} cannot get out!", damage: "  {POKEMON} was cut by the shrine!"},
  channeling: {start: "  {POKEMON} is channeling its power!", end: "  {POKEMON} is done channeling and rose into the air!"},
  enticinglure: {activate: "  {POKEMON} lured its foe in! Its next attack will be a critical hit!"},
  smokedup: {activate: "  {POKEMON} is all smoked up..."},
  picklearmor: {activate: "  There was nothing to drain from the pickle!"},
  catchmaster: {},
  punchableface: {start: "  Everybody wants to punch {POKEMON}!"},
  fogofwar: {start: "  A thick fog rolled in! Moves miss more often this turn."},
  gamble: {start: "  Nobody knows who moves first any more!"},
  maneoelmaneo: {start: "  Resistances turn into weaknesses around {POKEMON}!"},
  cryonicglacier: {start: "  A glacier covers the field! Whoever is not an Ice type freezes in three turns."},
  barrendunes: {start: "  Barren dunes cover the field! Rock moves go through every Ability."},
  hypeman: {start: "  {POKEMON} hypes up its partner!"},
};
export function wordsFor(R) {
  const plain = o => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => typeof v === "string" && !["name", "desc", "shortDesc"].includes(k)));
  const out = {};
  for (const [id, t] of Object.entries(DefaultText)) if (id !== "ui" && id !== "stats") out[id] = plain(t);
  const add = (id, t) => { const p = plain(t); if (Object.keys(p).length) out[id] = Object.assign(out[id] || {}, p); };
  // Metronome and its like can call any move of the game, so every move keeps its sentences; abilities and items only ours
  for (const id in MovesText) add(id, MovesText[id]);
  for (const id in R.abilities) add(id, AbilitiesText[id]);
  for (const i of Object.values(R.items)) add(toID(i.name), ItemsText[toID(i.name)]);
  for (const id in OURS) add(id, OURS[id]);
  return out;
}
