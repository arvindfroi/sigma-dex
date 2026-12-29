// esbuild: the simulator with only what this page needs. Of @pkmn/sim's data for nine generations stay the moves, abilities,
// items, conditions and rules of Gen 9; the official Pokemon, their learnsets, the older games, aliases and texts go.
import path from "node:path";
const EMPTY = {
  pokedex: "export const Pokedex = {};", learnsets: "export const Learnsets = {};", legality: "export const Legality = {};", "formats-data": "export const FormatsData = {};",
  pokemongo: "export const PokemonGoData = {};", aliases: "export const Aliases = {};",
};
const TEXT = {abilities: "AbilitiesText", items: "ItemsText", moves: "MovesText", default: "DefaultText"};
export const plugin = {name: "slim-sim", setup(b) {
  b.onLoad({filter: /@pkmn\/sim\/build\/esm\/data\/.*\.mjs$/}, args => {
    const rel = args.path.split("/build/esm/data/")[1].replace(/\.mjs$/, ""), name = path.basename(rel);
    if (rel.startsWith("text/")) return {contents: `export const ${TEXT[name] || "X"} = {};`};
    if (rel.startsWith("mods/")) return {contents: name === "index" ? "export const Scripts = {inherit: 'gen9'};" : (EMPTY[name] || "export const X = {};")};
    if (EMPTY[name]) return {contents: EMPTY[name]};
  });
}};
