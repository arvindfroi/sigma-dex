// The rules of the game that differ from Showdown's Gen 9, apart from the plain numbers (those come out of the release by
// themselves, see ../build.mjs). The game runs on Origin HeartGold v4.0.3, whose battle engine is built like Gen 5's with
// Gen 9 rules on top; its makers changed a number of official abilities and moves on purpose. Every rule here was read in
// the game's code or measured in the running game; docs/GUIDE.md, "The battle page", says where a doubt is left.
//
// Written for Pokemon Showdown's simulator (@pkmn/sim, MIT licence), as a mod on top of its Gen 9.

const inh = o => Object.assign({inherit: true}, o);
const SUN = ["sunnyday", "desolateland"], RAIN = ["raindance", "primordialsea"], SNOW = ["snowscape", "hail"];
export {SUN, RAIN, SNOW};

// ---------------------------------------------------------------- helpers our own abilities use too
export const contactHurts = share => function (damage, target, source, move) {
  if (this.checkMoveMakesContact(move, source, target, true)) this.damage(source.baseMaxhp / share, source, target);
};
const pinch = type => {
  const f = function (stat, attacker, defender, move) { if (move.type === type && attacker.hp <= attacker.maxhp / 2) return this.chainModify(1.5); };
  return inh({onModifyAtk: f, onModifySpA: f});
};
export const absorb = (type, boost, heal, text) => ({   // like Water Absorb / Motor Drive for another type
  onTryHit(target, source, move) {
    if (target === source || move.type !== type) return;
    let ok = false;
    if (boost) ok = !!this.boost(boost, target);
    if (heal) ok = !!this.heal(target.baseMaxhp / heal, target) || ok;
    if (!ok) this.add("-immune", target, "[from] ability: " + text);
    return null;
  },
});
export const drawsIn = (type, text) => ({                // like Lightning Rod: a double battle's single-target moves come to it
  onAnyRedirectTarget(target, source, source2, move) {
    if (move.type !== type || move.flags["pledgecombo"]) return;
    const kind = ["randomNormal", "adjacentFoe"].includes(move.target) ? "normal" : move.target;
    if (this.validTarget(this.effectState.target, source, kind)) {
      if (move.smartTarget) move.smartTarget = false;
      if (this.effectState.target !== target) this.add("-activate", this.effectState.target, "ability: " + text);
      return this.effectState.target;
    }
  },
});
const veil = {onStart(pokemon) { pokemon.addVolatile("aquaring"); }};     // "gains the Aqua Ring effect"
const byTurn = (weathers, share) => function (target, source, effect) { if (weathers.includes(effect.id)) this.heal(target.baseMaxhp / share); };

// ---------------------------------------------------------------- abilities
export const abilities = {
  battlearmor: inh({onDamagingHitOrder: 1, onDamagingHit: contactHurts(8)}),
  poisonpoint: inh({onDamagingHit(damage, target, source, move) {
    if (!this.checkMoveMakesContact(move, source, target)) return;
    if (this.randomChance(3, 10)) source.trySetStatus("psn", target);
  }}),
  limber: inh({onModifyDefPriority: 6, onModifyDef() { return this.chainModify(1.25); }}),
  shellarmor: inh({onModifyDefPriority: 6, onModifyDef() { return this.chainModify(1.25); }}),
  marvelscale: inh({onModifySpDPriority: 6, onModifySpD(spd, pokemon) { if (pokemon.status) return this.chainModify(1.5); }}),
  flashfire: {name: "Flash Fire", num: 18, rating: 3.5, flags: {breakable: 1}, ...absorb("Fire", {spa: 1}, 0, "Flash Fire"), ...drawsIn("Fire", "Flash Fire")},
  cutecharm: inh({onDamagingHit(damage, target, source, move) {
    if (this.checkMoveMakesContact(move, source, target) && this.randomChance(1, 2)) source.addVolatile("attract", this.effectState.target);
  }}),
  waterveil: inh(veil),
  waterbubble: inh(veil),
  thermalexchange: inh(veil),
  raindish: inh({onWeather: byTurn(RAIN, 8)}),
  icebody: inh({onWeather: byTurn(SNOW, 8)}),
  hydration: inh({onWeather: byTurn(RAIN, 8)}),
  pressure: inh({onDeductPP: undefined, onModifyMovePriority: -1, onModifyMove(move) {        // 10 % to make the foe flinch; a foe's move costs its usual PP (measured)
    if (move.category === "Status") return;
    move.secondaries ||= [];
    if (!move.secondaries.some(s => s.volatileStatus === "flinch")) move.secondaries.push({chance: 10, volatileStatus: "flinch"});
  }}),
  overgrow: pinch("Grass"),
  blaze: pinch("Fire"),
  torrent: pinch("Water"),
  swarm: Object.assign(pinch("Bug"), {onSourceModifyDamage(damage, source, target, move) { if (target.getMoveHitData(move).typeMod > 0) return this.chainModify(0.75); }}),
  ironfist: inh({onBasePower(bp, attacker, defender, move) { if (move.flags["punch"]) return this.chainModify([5325, 4096]); }}),
  toughclaws: inh({onBasePower() { return this.chainModify([5325, 4096]); }}),       // every move of the holder, though the text says physical (measured)
  effectspore: inh({onDamagingHit(damage, target, source, move) {        // 50 %, one of the three
    if (this.checkMoveMakesContact(move, source, target) && source.runStatusImmunity("powder") && this.randomChance(1, 2)) source.trySetStatus(this.sample(["slp", "par", "psn"]), target);
  }}),
  quickfeet: inh({                                                      // Attack too, and a burn does nothing to it
    onModifyAtkPriority: 5,
    onModifyAtk(atk, pokemon) { if (pokemon.status) return this.chainModify(pokemon.status === "brn" ? 3 : 1.5); },     // the x3 undoes the burn's half
    onDamage(damage, target, source, effect) { if (effect && effect.id === "brn") return false; },
  }),
  sniper: inh({onModifyCritRatio(ratio) { return ratio + 1; }}),
  leafguard: inh({                                                      // in sun: Sp. Atk and Defense x1.5
    onModifySpAPriority: 5,
    onModifySpA(spa, pokemon) { if (SUN.includes(pokemon.effectiveWeather())) return this.chainModify(1.5); },
    onModifyDefPriority: 6,
    onModifyDef(def, pokemon) { if (SUN.includes(pokemon.effectiveWeather())) return this.chainModify(1.5); },
  }),
  cursedbody: inh({
    onModifyAtkPriority: 5, onModifyAtk(atk, attacker, defender, move) { if (move.type === "Ghost") return this.chainModify(1.3); },
    onModifySpAPriority: 5, onModifySpA(atk, attacker, defender, move) { if (move.type === "Ghost") return this.chainModify(1.3); },
  }),
  telepathy: inh({onBasePowerPriority: 19, onBasePower(bp, attacker, defender, move) {
    if (move.type === "Psychic" && this.field.isTerrain("psychicterrain")) return this.chainModify([5325, 4096]);
  }}),
  regenerator: inh({onSwitchOut(pokemon) { pokemon.heal(pokemon.baseMaxhp / 2); }}),
  justified: inh({onDamagingHit(damage, target, source, move) { if (move.type === "Dark") this.boost({atk: 2}); }}),
  galewings: inh({onModifyPriority(priority, pokemon, target, move) { if (move && move.type === "Flying") return priority + 1; }}),     // at any HP
  megalauncher: inh({onBasePower(bp, attacker, defender, move) {
    if (["waterpulse", "aurasphere", "darkpulse", "dragonpulse", "originpulse"].includes(move.id)) return this.chainModify(1.5);
  }}),
  protean: inh({onPrepareHit(source, target, move) {                    // before every move, not once per entry
    if (move.hasBounced || move.flags["futuremove"] || move.sourceEffect === "snatch" || move.callsMove) return;
    const type = move.type;
    if (type && type !== "???" && source.getTypes().join() !== type && source.setType(type)) this.add("-start", source, "typechange", type, "[from] ability: Protean");
  }}),
  // the strong weathers: one rule for all (ours.mjs, strong)
  // Shields Down, Battle Bond, Stance Change and Disguise work for our Pokemon with these forms (ours.mjs, FORMS)
};

// ---------------------------------------------------------------- moves: what is more than a number
// "again" = its added effects are made anew from the release (chance, status, stages), see build.mjs. The official moves
// have worked as in Gen 9 since Glory 1.1, so none needs it.
export const rebuilt = [];
export const moves = {
  pursuit: {basePowerCallback: null, beforeTurnCallback: null, onModifyMove: undefined, onTryHit: undefined, condition: undefined},     // a plain 40
  hiddenpower: {basePower: 60},                                         // always 60, its type from the IVs
  teleport: {selfSwitch: null, onTry: false},              // fails in a battle against somebody
  silverwind: {secondary: null, secondaries: null}, ominouswind: {secondary: null, secondaries: null},
};
export const items = {};                                                // our own items and changed ones: ours.mjs

// ---------------------------------------------------------------- items a player can get but that do nothing for our Pokemon
// (tied to an official species, or only useful outside a battle)
export const uselessItems = new Set(("adamantorb lustrousorb griseousorb souldew deepseatooth deepseascale metalpowder quickpowder leek luckypunch " +
  "redorb blueorb machobrace powerbracer powerbelt powerlens powerband poweranklet powerweight dragonscale protector electirizer magmarizer " +
  "razzberry blukberry wepearberry pinapberry pomegberry kelpsyberry qualotberry hondewberry grepaberry tamatoberry cornnberry nomelberry durinberry").split(" "));

// ---------------------------------------------------------------- the words for what is different here (all else keeps Showdown's words)
export const moveTexts = {
  pursuit: "A plain attack: nothing extra when the target switches out.", hiddenpower: "Varies in type with the user's IVs.", teleport: "Fails in a battle against a Trainer.",
  silverwind: "No additional effect.", ominouswind: "No additional effect.", darkvoid: "Fails: only Darkrai can use it.",
};
export const abilityTexts = {
  battlearmor: "Cannot be struck by a critical hit. Pokemon making contact lose 1/8 of their max HP.", limber: "Cannot be paralyzed. Defense is 1.25x.",
  shellarmor: "Cannot be struck by a critical hit. Defense is 1.25x.", marvelscale: "With a status condition, its Defense and Sp. Def are 1.5x.",
  flashfire: "Draws Fire moves to itself to raise Sp. Atk by 1; Fire immunity.", cutecharm: "50% chance of infatuating Pokemon of the opposite gender if they make contact.",
  waterveil: "Cannot be burned. Has Aqua Ring from the moment it enters.", waterbubble: "Water power is 2x; cannot be burned; Fire power against it is halved. Has Aqua Ring.",
  thermalexchange: "Attack +1 when damaged by Fire moves; cannot be burned. Has Aqua Ring.", raindish: "In rain it heals 1/8 of its max HP each turn.",
  icebody: "In snow it heals 1/8 of its max HP each turn.", hydration: "In rain it heals 1/8 of its max HP and its status each turn.",
  pressure: "Its attacks have a 10% chance to make the target flinch.",
  overgrow: "At 1/2 or less of its max HP, its attacking stat is 1.5x with Grass attacks.", blaze: "At 1/2 or less of its max HP, its attacking stat is 1.5x with Fire attacks.",
  torrent: "At 1/2 or less of its max HP, its attacking stat is 1.5x with Water attacks.", swarm: "At 1/2 or less HP, 1.5x with Bug attacks. Takes 3/4 damage from supereffective attacks.",
  ironfist: "Punch-based attacks have 1.3x power.", toughclaws: "All its attacks have 1.3x power.", quickfeet: "With a status condition, Speed and Attack are 1.5x; no burn damage.",
  sniper: "Critical hit ratio +1; critical hits do 1.5x more damage.", leafguard: "In sun it cannot be statused, and its Sp. Atk and Defense are 1.5x.",
  cursedbody: "Ghost moves 1.3x. 30% chance to disable a move that hits it.", telepathy: "Takes no damage from its allies' attacks. Psychic moves 1.3x in Psychic Terrain.",
  regenerator: "Restores 1/2 of its max HP when it switches out.", justified: "Attack is raised by 2 stages after it is damaged by a Dark-type move.",
  galewings: "Flying-type moves have their priority increased by 1.", megalauncher: "Water, Dark, Dragon and Origin Pulse and Aura Sphere have 1.5x power.",
  protean: "Changes its type to the type of every move it is about to use.", corrosion: "Can poison any type, also Poison and Steel.",
  battlebond: "After a KO it takes its bond form, once per battle. With the Fire Board its Fire and Water moves have 1.1x power.", shieldsdown: "Above 1/2 HP it cannot be statused; at 1/2 or less its shields fall and it changes form.",
  disguise: "The first hit it takes is blocked, and it takes 1/8 HP damage instead.", stancechange: "Starts in offence. King's Shield turns it into its defence form, an attack back.",
  terashell: "At full HP, attacks against it are not very effective.",
};
export const itemTexts = {};
