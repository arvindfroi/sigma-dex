// Puts the released game's data (generated.json, made by ../build.mjs) and its rules (origin.mjs, ours.mjs) together as a mod
// of Showdown's Gen 9. Used by the page's engine, the checks and the tests alike.
import * as origin from "./origin.mjs";
import * as ours from "./ours.mjs";

/** Dex = @pkmn/sim's; G = generated.json; facts = what was different in this very release (releases/<id>.json). */
export function sigmaDex(Dex, G, facts = {}) {
  const base = Dex.data, own = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  ours.onTopOf(base);
  const Moves = {}, Abilities = {}, Items = {};
  for (const id in base.Moves) if (!G.standard.includes(id)) Moves[id] = {inherit: true, isNonstandard: "Past"};     // not in this game: Metronome cannot call it
  for (const id of G.standard) Moves[id] = {inherit: true, isNonstandard: null};
  for (const [id, m] of Object.entries(G.moveChanges)) Object.assign(Moves[id] ||= {inherit: true}, m);
  for (const [id, m] of Object.entries(origin.moves)) Object.assign(Moves[id] ||= {inherit: true}, id in G.moveChanges || id in base.Moves ? m : {});
  let num = -1000;
  for (const [id, m] of Object.entries(G.ourMoves)) {
    const rules = ours.moves[id] || (ours.hiddenMoves[id] && {onBasePower: ours.hiddenMoves[id].onBasePower}) || {};
    Moves[id] = Object.assign({num: num--}, m, rules);
    if (m.self && rules.self) Moves[id].self = Object.assign({}, m.self, rules.self);
  }
  for (const id of ["attract", "fly", "bounce", "endure"]) Moves[id] = Object.assign({}, Moves[id], ours.moves[id]);
  for (const [id, a] of Object.entries(own(origin.abilities))) Abilities[id] = a;
  num = -1000;
  for (const [id, a] of Object.entries(ours.abilities)) {
    if (a.inherit) Abilities[id] = Object.assign({}, a, {isNonstandard: null});
    else Abilities[id] = Object.assign({num: num--, name: G.abilityNames[id] || id, rating: 3, flags: G.unbreakable.includes(id) ? {} : {breakable: 1}}, a);
  }
  for (const id of ["firemane", "spicyspray", "eelevate"]) Abilities[id] ||= {inherit: true, isNonstandard: null};
  Object.assign(Items, origin.items, ours.items, G.stones);
  return Dex.mod("sigma", {
    Scripts: Object.assign({gen: 9, inherit: "gen9", pokemon: ours.pokemonScripts, sigma: facts}, ours.scripts),
    Pokedex: JSON.parse(JSON.stringify(G.species)), FormatsData: Object.fromEntries(Object.keys(G.species).map(id => [id, {tier: "OU", doublesTier: "DOU"}])), Learnsets: {}, Moves, Abilities, Items, Conditions: Object.assign({}, ours.conditions),
    Rulesets: {},
  });
}

const COMMON = ["Species Clause", "Cancel Mod", "HP Percentage Mod", "Endless Battle Clause"];
/** The five formats. "bans" = lists of Pokemon (species ids) from the tier file; the page and the engine read the same object. */
export const FORMATS = [
  {id: "random", name: "Random Singles", type: "singles", say: "Six random Pokémon each, with a set that works. Nothing to prepare.", random: true, level: 0, rules: COMMON},
  {id: "ou", name: "OU", type: "singles", say: "6 vs 6, level 100. The strongest are out.", level: 100, rules: [...COMMON, "Team Preview", "Sleep Clause Mod"], out: ["ubers", "ag"], clauses: ["ohko", "evasion"]},
  {id: "ubers", name: "Ubers", type: "singles", say: "6 vs 6, level 100. Everybody but AG may play.", level: 100, rules: [...COMMON, "Team Preview", "Sleep Clause Mod"], out: ["ag"], clauses: ["ohko", "evasion"]},
  {id: "vgc", name: "VGC", type: "doubles", say: "Double battle, level 50. Bring six, pick four. No restricted Pokémon.", level: 50, pick: 4, rules: [...COMMON, "Team Preview", "Item Clause = 1", "Picked Team Size = 4"], out: ["restricted", "ag"], clauses: ["item"]},
  {id: "vgcr", name: "VGC Restricted", type: "doubles", say: "Double battle, level 50. Bring six, pick four. At most two restricted Pokémon.", level: 50, pick: 4, rules: [...COMMON, "Team Preview", "Item Clause = 1", "Picked Team Size = 4"], out: ["ag"], atMost: {restricted: 2}, clauses: ["item"]},
];
/** The format as Showdown's battle wants it. */
export function battleFormat(dex, id) {
  const f = FORMATS.find(x => x.id === id), name = "[Gen 9] Sigma " + f.name;
  dex.formats.extend([{section: "Sigma"}, {name, mod: "sigma", gameType: f.type, ruleset: [...f.rules, "Max Level = 100"], team: undefined, searchShow: false}]);
  return dex.formats.get(name);
}
