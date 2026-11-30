"use strict";
// Pokemon Showdown mod "sigma": Origin HeartGold's move changes (data/engine/origin.yaml move_changes) on top of Gen 9, and
// our own moves (data/custom_moves.yaml). The plain numbers come from generated.json (scripts/sim_export.py); what each of
// our moves does beyond that is written here, as close to its description as Showdown allows (30 Nov 2026).
const G = require("./generated.json");

const EFFECTS = {
  axeswing: {critRatio: 2, secondary: {chance: 30, boosts: {def: -1}}},
  boilingdownpour: {
    secondary: {chance: 10, status: "brn"},
    // rain makes it stronger instead of weaker: rain's x0.5 for Fire is undone and x1.5 added
    onBasePower(bp) { if (this.field.isWeather(["raindance", "primordialsea"])) return this.chainModify(3); },
  },
  cosmicshield: {
    stallingMove: true, volatileStatus: "cosmicshield", priority: 4, flags: {noassist: 1, failcopycat: 1},
    onPrepareHit(pokemon) { return !!this.queue.willAct() && this.runEvent("StallMove", pokemon); },
    onHit(pokemon) { pokemon.addVolatile("stall"); },
    condition: {
      duration: 1,
      onStart(target) { this.add("-singleturn", target, "Protect"); },
      onTryHitPriority: 3,
      onTryHit(target, source, move) {
        if (!move.flags["protect"] || move.category === "Status") return;
        this.add("-activate", target, "Protect");
        if (move.category === "Special") this.boost({spa: -1}, source, target, this.dex.getActiveMove("Cosmic Shield"));
        return this.NOT_FAIL;
      },
    },
  },
  flirtypunch: {flags: {contact: 1, protect: 1, mirror: 1, punch: 1}, secondary: {chance: 50, volatileStatus: "attract"}},
  gravirelscurse: {onEffectiveness(typeMod, target, type) { if (type === "Dark") return 1; }},
  gun: {
    willCrit: true,
    onTry(source) {                       // only at half HP or less, once per battle
      if (source.hp > source.maxhp / 2 || source.m.usedGun) return false;
      source.m.usedGun = true;
    },
  },
  heatlasergaze: {secondary: {chance: 10, status: "brn"}, onEffectiveness(typeMod, target, type) { if (type === "Steel") return 1; }},
  hiddenspur: {willCrit: true, secondary: {chance: 30, status: "tox"}},
  hivoghoi: {                           // steals the target's item when it holds none (the swap is left out)
    onAfterHit(target, source, move) {
      if (source.item || source.volatiles["gem"]) return;
      const yourItem = target.takeItem(source);
      if (!yourItem) return;
      if (!this.singleEvent("TakeItem", yourItem, target.itemState, source, target, move, yourItem) || !source.setItem(yourItem)) {
        target.item = yourItem.id;
        return;
      }
      this.add("-item", source, yourItem, "[from] move: Hiv og Hoi", "[of] " + target);
    },
  },
  iceegg: {},                           // the heal on an ally in doubles is left out
  iciclethrust: {critRatio: 2, tracksTarget: true},
  invertedbiteofheaven: {flags: {contact: 1, mirror: 1}, ignoreAbility: true, breaksProtect: true},
  poisonhug: {
    secondary: {chance: 100, status: "tox"},
    onHit(target, source, move) {
      source.addVolatile("trapped", target, move, "trapper");
      target.addVolatile("trapped", source, move, "trapper");
    },
  },
  rockhammer: {flags: {contact: 1, protect: 1, mirror: 1, punch: 1}, self: {boosts: {spe: -1}}},
  sirostream: {secondary: {chance: 10, status: "brn"}, onAfterMoveSecondarySelf(source) { source.side.addSideCondition("tailwind", source); }},
  soulslash: {drain: [1, 2]},
  toxiclove: {
    onHit(target, source) {
      target.trySetStatus("tox", source);
      target.addVolatile("attract", source);
    },
  },
  withershot: {secondary: {chance: 100, status: "psn"}},
};

const Moves = {};
let num = -1000;
for (const [id, m] of Object.entries(G.custom_moves)) {
  Moves[id] = Object.assign({num: num--, name: m.name, type: m.type, category: m.category, basePower: m.basePower || 0,
    accuracy: m.accuracy === null ? true : m.accuracy, pp: m.pp || 10, priority: m.priority || 0, target: m.target,
    flags: Object.assign({protect: 1, mirror: 1, metronome: 1}, m.contact ? {contact: 1} : {}), secondary: null}, EFFECTS[id] || {});
}
for (const [id, ch] of Object.entries(G.move_changes)) Moves[id] = Object.assign({inherit: true}, ch);
exports.Moves = Moves;
