"use strict";
// The mod of the balance simulations of November 2026. Newer, checked against the released game: scripts/showdown/src/.
// Pokemon Showdown mod "sigma" = Gen 9 rules. Origin HeartGold is built on hg-engine, whose battle rules follow the newest
// games (TYPE_EFFECTIVENESS_GEN and the other settings = GEN_LATEST), so Showdown's Gen 9 battle code is the closest match.
// No Terastal, Dynamax or Z-moves (the formats forbid them); the item list is the game's (data/engine/game_items.json).
exports.Scripts = {
  gen: 9,
  inherit: "gen9",
  // Showdown copies the newer games' 16-bit overflow when a nature raises a stat above 595 (Iron Bulb's Sp. Atk 255 became
  // 14). Gen 4's own stat code (pokeheartgold ModifyStatByNature) works in 32 bits, so Origin has no overflow: no wrap here.
  statModify(baseStats, set, statName) {
    const tr = this.trunc;
    let stat = baseStats[statName];
    if (statName === "hp") return tr(tr(2 * stat + set.ivs[statName] + tr(set.evs[statName] / 4) + 100) * set.level / 100 + 10);
    stat = tr(tr(2 * stat + set.ivs[statName] + tr(set.evs[statName] / 4)) * set.level / 100 + 5);
    const nature = this.dex.natures.get(set.nature);
    if (nature.plus === statName) stat = tr(stat * 110 / 100);
    else if (nature.minus === statName) stat = tr(stat * 90 / 100);
    return stat;
  },
};
