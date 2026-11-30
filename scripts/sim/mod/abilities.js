"use strict";
// Pokemon Showdown mod "sigma": our own abilities (data/custom_abilities.yaml), written from their descriptions on
// 30 Nov 2026 for the balance simulations (scripts/sim). Left out (they do nothing here): Catch Master (catching),
// Ol' No Reliable and Second Amendment (form changes), Fog Of War and Leftover Vortex (unclear). Simplified: Channeling,
// Heavenly Pact (described in part), Hiv og Hoi's swap, Cold-hearted/Leaf Mane (+1 on entering and when the weather starts).
// Added 1 Dec 2026 (they were missing): Frost Absorb (its description: Ice heals 1/4 and does nothing; the effect text says
// Water, which looks like a copy of Water Absorb), Climate change (rain <-> sun on entering, a random one of the two when there
// is none or snow/sand; the strong primal weathers are left alone in the simulation).

function absorb(type, boost, heal) {          // like Water Absorb / Motor Drive for another type
  return {
    onTryHitPriority: 1,
    onTryHit(target, source, move) {
      if (target === source || move.type !== type) return;
      let ok = false;
      if (boost) ok = this.boost(boost, target);
      if (heal) ok = !!this.heal(target.baseMaxhp / heal) || ok;
      if (!ok) this.add("-immune", target, "[from] ability: " + this.effect.name);
      return null;
    },
  };
}
const grounded = {onImmunity(type) { if (type === "Ground") return false; }};
const SPIN = new Set(["icespinner", "rapidspin", "spinout", "gyroball", "drillrun", "rollout", "mortalspin", "drillpeck", "twister", "whirlpool",
  "firespin", "sandtomb", "tripleaxel", "flipturn"]);

const A = {
  frostabsorb: absorb("Ice", null, 4),
  climatechange: {
    onStart() {
      const w = this.field.effectiveWeather();
      if (["primordialsea", "desolateland", "deltastream"].includes(w)) return;
      this.field.setWeather(w === "raindance" ? "sunnyday" : w === "sunnyday" ? "raindance" : this.random(2) ? "sunnyday" : "raindance");
    },
  },
  arcticswimmer: {
    onBasePower(bp, attacker, defender, move) {
      if (move.type === "Ice" && this.field.isWeather(["raindance", "primordialsea"])) return this.chainModify(1.5);
      if (move.type === "Water" && this.field.isWeather(["snowscape", "snow", "hail"])) return this.chainModify(1.5);
    },
  },
  auroradancer: Object.assign(absorb("Ice", {spe: 1}), grounded),
  betterlate: {onModifyPriority(priority, pokemon) { if (pokemon.activeTurns >= 3) return priority + 2; }},
  catchmaster: {},
  channeling: {
    onModifySpA(spa, pokemon) { if (pokemon.activeTurns < 5) return this.chainModify(0.5); },
    onModifySpe(spe, pokemon) { if (pokemon.activeTurns < 5) return this.chainModify(0.5); },
    onImmunity(type, pokemon) { if (type === "Ground" && pokemon.activeTurns >= 5) return false; },
  },
  coldhearted: {
    onStart(pokemon) { if (this.field.isWeather(["snowscape", "snow", "hail"])) this.boost({atk: 1}, pokemon); },
    onWeatherChange(pokemon) { if (this.field.isWeather(["snowscape", "snow", "hail"])) this.boost({atk: 1}, pokemon); },
  },
  crystalbody: {                                    // Clear Body + no status
    onTryBoost(boost, target, source, effect) {
      if (source && target === source) return;
      for (const k in boost) if (boost[k] < 0) delete boost[k];
    },
    onSetStatus(status, target, source, effect) { if (effect && effect.status) this.add("-immune", target, "[from] ability: Crystal Body"); return false; },
    onTryAddVolatile(status) { if (status.id === "yawn") return null; },
  },
  drunkenrage: {onStart(pokemon) { this.boost({atk: 2}, pokemon); pokemon.addVolatile("confusion"); }},
  eggarmor: {
    onSourceModifyDamage(damage, source, target) { if (target.hp >= target.maxhp) return this.chainModify(0.5); },
    onSetStatus(status, target) { if (target.hp >= target.maxhp) return false; },
  },
  enticinglure: {
    onDamagingHit(damage, target, source, move) { if (move.flags["contact"]) target.m.lure = true; },
    onModifyMove(move, pokemon) { if (pokemon.m.lure && move.category !== "Status") { move.willCrit = true; pokemon.m.lure = false; } },
  },
  fogofwar: {},
  fossilarmor: {onSourceModifyDamage(damage, source, target, move) { if (move.type === "Ghost" || move.type === "Dark") return this.chainModify(0.5); }},
  heavenlypact: {
    onModifyAtk(atk, pokemon) {
      const spa = pokemon.getStat("spa", true, true), a = pokemon.getStat("atk", true, true);
      return this.chainModify(1 + Math.max(0, (a - spa) / (a + spa)));
    },
  },
  heckler: {                                        // Intimidate for Special Attack
    onStart(pokemon) {
      for (const target of pokemon.adjacentFoes()) this.boost({spa: -1}, target, pokemon, null, true);
    },
  },
  leafmane: {
    onStart(pokemon) { if (this.field.isWeather(["sunnyday", "desolateland"])) this.boost({atk: 1}, pokemon); },
    onWeatherChange(pokemon) { if (this.field.isWeather(["sunnyday", "desolateland"])) this.boost({atk: 1}, pokemon); },
  },
  leftovervortex: {},
  lullaby: {
    onResidualOrder: 5,
    onResidual(pokemon) {
      for (const p of this.getAllActive()) if (p.status === "slp" && !p.fainted) this.heal(p.baseMaxhp / 8, p, pokemon);
    },
  },
  olnoreliable: {},
  orebody: {onWeather(target, source, effect) { if (effect.id === "sandstorm") this.heal(target.baseMaxhp / 16); }, onImmunity(type) { if (type === "sandstorm") return false; }},
  parrystance: {                                    // the first damaging move after it comes in does nothing; it then loses 1/8 HP
    onStart(pokemon) { pokemon.m.parried = false; },
    onTryHitPriority: 1,
    onTryHit(target, source, move) {
      if (target === source || move.category === "Status" || target.m.parried) return;
      target.m.parried = true;
      this.add("-activate", target, "ability: Parry Stance");
      this.damage(target.baseMaxhp / 8, target, target);
      return null;
    },
  },
  picklearmor: {onSourceTryHeal(damage, target, source, effect) { if (effect && ["drain", "leechseed", "strengthsap"].includes(effect.id)) return 0; }},
  punchableface: {
    onStart(pokemon) { for (const t of this.getAllActive()) if (t !== pokemon) t.addVolatile("taunt", pokemon); },
  },
  radiationeater: Object.assign(absorb("Poison", null, 4), {onSetStatus(status) { if (status.id === "psn" || status.id === "tox") return false; }}),
  rocketscience: Object.assign(absorb("Fire", {spe: 1}), grounded),
  scarletbloom: {
    onResidualOrder: 28,
    onResidual(pokemon) { if (pokemon.activeTurns) this.boost({spe: 1}); },
    onDamage(damage, target, source, effect) { if (effect && ["stealthrock", "spikes", "gmaxsteelsurge"].includes(effect.id)) return false; },
  },
  scarletrot: {
    onSourceDamagingHit(damage, target, source, move) {
      if (target !== source && !target.volatiles["partiallytrapped"]) target.addVolatile("partiallytrapped", source, this.dex.getActiveMove("infestation"));
    },
  },
  seaghostemperor: Object.assign(absorb("Water", null, 4), {
    onSourceAfterFaint(length, target, source, effect) {
      if (!effect || effect.effectType !== "Move") return;
      let best = "atk", value = 0;
      for (const s of ["atk", "def", "spa", "spd", "spe"]) if (source.storedStats[s] > value) { value = source.storedStats[s]; best = s; }
      this.boost({[best]: length}, source);
    },
  }),
  secondamendment: {},
  slothcombat: {onModifyAtk(atk, pokemon) { if (pokemon.status === "slp") return this.chainModify(2); }},
  spinner: {onBasePower(bp, attacker, defender, move) { if (SPIN.has(move.id)) return this.chainModify(1.5); }},
  stealthchopper: Object.assign({onModifyCritRatio(critRatio) { return critRatio + 1; }}, grounded),
  subwoofer: {onBasePower(bp, attacker, defender, move) { if (move.flags["sound"]) return this.chainModify(2); }},
  toxicvoice: {                                     // sound moves become Poison, with STAB and a chance to badly poison
    onModifyTypePriority: -1,
    onModifyType(move) { if (move.flags["sound"] && move.category !== "Status") move.type = "Poison"; },
    onModifyMove(move) {
      if (!move.flags["sound"] || move.category === "Status") return;
      move.stab = 1.5;
      move.secondaries = (move.secondaries || []).concat([{chance: 20, status: "tox"}]);
    },
  },
  windmaster: absorb("Flying", {spe: 1}),
  xlanddeepfried: {
    onDamagePriority: 1,
    onDamage(damage, target, source, effect) { if (effect && effect.effectType === "Move") return Math.max(1, damage - 20); },
    onDamagingHit(damage, target, source, move) { if (this.checkMoveMakesContact(move, source, target)) this.damage(20, source, target); },
  },
};

const G = require("./generated.json");
const Abilities = {};
let num = -1000;
for (const [id, name] of Object.entries(G.custom_abilities)) Abilities[id] = Object.assign({num: num--, name, rating: 3, flags: {}}, A[id] || {});
exports.Abilities = Abilities;
