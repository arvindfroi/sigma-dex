// Our own abilities, moves, weathers and battle forms, as the released game does them. The numbers of the moves (type, power,
// accuracy, PP, chances) are not here: build.mjs takes them from the release. Here is only what a move or an ability does.
import {SUN, RAIN, SNOW, absorb, drawsIn} from "./origin.mjs";

const isSnow = f => SNOW.includes(f.effectiveWeather()), isSand = f => f.effectiveWeather() === "sandstorm";
const sees = (pokemon, list) => list.includes(pokemon.effectiveWeather());
const once = (pokemon, key) => { if (pokemon.m[key]) return false; pokemon.m[key] = true; return true; };

// ---------------------------------------------------------------- the strong weathers
// They stay while a holder is on the field, and only another strong one replaces them. "group" = the abilities that keep the
// same weather alive for each other. In the game a glacier is snow and the dunes are a sandstorm, so all that reads snow or
// sand works in them; weatherState.strong marks them.
const STRONG = {
  desolateland: {weather: "desolateland", group: ["desolateland", "seraphsblaze", "climatechange"]},
  seraphsblaze: {weather: "desolateland", group: ["desolateland", "seraphsblaze", "climatechange"]},
  primordialsea: {weather: "primordialsea", group: ["primordialsea", "climatechange"]},
  deltastream: {weather: "deltastream", group: ["deltastream"]},
  witherstorm: {weather: "witherstorm", group: ["witherstorm"]},
  cryonicglacier: {weather: "snowscape", tag: "cryonicglacier", group: ["cryonicglacier"]},
  barrendunes: {weather: "sandstorm", tag: "barrendunes", group: ["barrendunes"]},
};
const strongNow = battle => { const s = battle.field.weatherState; return battle.field.weather && s && s.strong ? s.strong : ""; };
function setStrong(battle, pokemon, id) {
  const S = STRONG[id], f = battle.field, tag = S.tag || S.weather;
  if (f.weather === S.weather && strongNow(battle) === tag) return false;
  if (f.weather === S.weather && S.tag) {                               // ordinary snow or sand becomes the lasting one
    f.weatherState.duration = 0; f.weatherState.strong = tag; f.weatherState.source = pokemon;
  } else {
    battle.strongComing = true;
    const ok = f.setWeather(S.weather, pokemon, battle.dex.abilities.get(id));
    battle.strongComing = false;
    if (!ok) return false;
    f.weatherState.duration = 0; f.weatherState.strong = tag;
  }
  return true;
}
const strong = id => ({
  onStart(pokemon) { if (setStrong(this, pokemon, id) && STRONG[id].tag) this.add("-ability", pokemon, this.dex.abilities.get(id).name); },
  onAnySetWeather() { if (strongNow(this) && !this.strongComing) return false; },
  onEnd(pokemon) { endStrong(this, pokemon, id); },
});
function endStrong(battle, pokemon, id) {
  const S = STRONG[id], tag = S.tag || S.weather;
  if (strongNow(battle) !== tag) return;
  for (const p of battle.getAllActive()) if (p !== pokemon && !p.fainted && S.group.some(a => p.hasAbility(a))) { battle.field.weatherState.source = p; return; }
  battle.field.clearWeather();
}
const THAW = pokemon => { pokemon.m.frost = 0; if (pokemon.m.glacierFroze) { pokemon.m.glacierFroze = false; if (pokemon.hp && pokemon.status === "frz") pokemon.cureStatus(); } };

export const conditions = {
  witherstorm: {name: "WitherStorm", effectType: "Weather", duration: 0,
    onFieldStart() { this.add("-weather", "WitherStorm"); },
    onFieldResidualOrder: 1,
    onFieldResidual() { this.add("-weather", "WitherStorm", "[upkeep]"); this.eachEvent("Weather"); },
    onFieldEnd() { this.add("-weather", "none"); }},
  // Type beam: the target's matchups are upside down until it leaves
  typeflip: {name: "typeflip", noCopy: true, onStart(pokemon) { this.add("-start", pokemon, "Type beam"); }},
  // Malevolent Shrine: no way out and 1/8 a turn, until one of the two faints (its owner may switch out)
  malevolentshrine: {name: "MalevolentShrine", noCopy: true,
    onStart(pokemon, source) { this.effectState.owner = source; this.add("-start", pokemon, "MalevolentShrine", "[of] " + source); },
    onTrapPokemon(pokemon) { if (this.effectState.owner && !this.effectState.owner.fainted) pokemon.tryTrap(); },
    onResidualOrder: 13,
    onResidual(pokemon) {
      if (!this.effectState.owner || this.effectState.owner.fainted) { pokemon.removeVolatile("malevolentshrine"); return; }
      this.damage(pokemon.baseMaxhp / 8, pokemon, this.effectState.owner, this.dex.conditions.get("malevolentshrine"));
    },
    onEnd(pokemon) { this.add("-end", pokemon, "MalevolentShrine", "[silent]"); }},
  // ---- rules that belong to a species, whatever its ability is
  withstar: {onUpdate(pokemon) { if (pokemon.m.stormComes) becomeStorm(this, pokemon); }},
  clut: {
    onAfterBoost(boost, target) { divine(this, target); },
    onUpdate(pokemon) { divine(this, pokemon); },
    onDisableMove(pokemon) {                                            // the deity picks the move that does the most damage
      if (pokemon.species.id !== "clutdivineintervention") return;
      const best = deityPick(this, pokemon);
      if (best) for (const slot of pokemon.moveSlots) if (slot.id !== best) pokemon.disableMove(slot.id, false);
    },
    onTrapPokemon(pokemon) { if (pokemon.species.id === "clutdivineintervention") pokemon.trapped = true; },
  },
};

function becomeStorm(battle, pokemon) {
  pokemon.m.stormComes = false;
  if (!pokemon.hp) return;
  battle.add("-message", pokemon.name + " became the Wither Storm!");
  pokemon.formeChange("Withstar-Wither-Storm", battle.dex.abilities.get("witherstorm"), true);
  pokemon.hp = pokemon.maxhp;
  battle.add("-heal", pokemon, pokemon.getHealth, "[silent]");
}
function divine(battle, pokemon) {
  if (pokemon.species.id !== "clut" || pokemon.transformed || !pokemon.hp || !["atk", "def", "spa", "spd", "spe"].some(k => pokemon.boosts[k] === 6)) return;
  battle.add("-message", "A deity has taken control of " + pokemon.name + "!");
  pokemon.formeChange("Clut-Divine-Intervention", battle.dex.abilities.get("supersimple"), true);
}
function deityPick(battle, pokemon) {
  const foes = pokemon.adjacentFoes(), foe = foes.find(f => f.position === pokemon.side.foe.active.length - 1 - pokemon.position) || foes[0];
  if (!foe) return "";
  const roll = battle.randomizer;
  battle.randomizer = d => d;                                           // the top roll, no critical hit
  let best = "", bestValue = 0, bestKO = false;
  try {
    for (const slot of pokemon.moveSlots) {
      const move = battle.dex.getActiveMove(slot.id);
      if (move.category === "Status" || !slot.pp) continue;
      move.willCrit = false;
      const d = battle.actions.getDamage(pokemon, foe, move, true);
      if (typeof d !== "number" || d <= 0) continue;
      const ko = d >= foe.hp, value = d * (move.accuracy === true ? 1 : move.accuracy / 100);
      if (!best || (ko && !bestKO) || (ko === bestKO && value > bestValue)) { best = slot.id; bestValue = value; bestKO = ko; }
    }
  } finally { battle.randomizer = roll; }
  return best;
}

// ---------------------------------------------------------------- abilities
export const LEVITATES = ["levitate", "eelevate", "rocketscience", "auroradancer", "stealthchopper", "asonezapitera"];
const KICKS = new Set(("doublekick megakick jumpkick rollingkick lowkick highjumpkick triplekick blazekick lowsweep tropkick pyroball tripleaxel thunderouskick " +
  "axekick hiddenspur football").split(" "));                           // Iron Heel
const SPINS = new Set(["icespinner", "rapidspin", "spinout", "gyroball", "drillrun", "rollout", "mortalspin", "drillpeck", "twister", "whirlpool", "firespin", "sandtomb",
  "leaftornado", "petaldance", "hyperdrill", "geargrind", "doubleironbash", "steelroller", "gearup", "shiftgear", "teeterdance", "horndrill", "tripleaxel", "iceball",
  "triplekick", "rollingkick", "collisioncourse", "aurawheel", "electrodrift", "steamroller", "darkestlariat", "brutalswing", "flamewheel", "sparklyswirl", "aeroblast",
  "magmastorm", "hadesdrive", "stardustdrive"]);
const x = (n, when) => ({onBasePowerPriority: 19, onBasePower(bp, attacker, defender, move) { if (when.call(this, move, attacker, defender)) return this.chainModify(n); }});
const soundTo = (type, status, text) => ({                              // sound moves change type; a hit poisons or burns 1 time in 10
  onModifyTypePriority: -1,
  onModifyType(move) { if (move.flags["sound"] && !move.isZ) move.type = type; },
  onSourceDamagingHit(damage, target, source, move) { if (move.flags["sound"] && target.hp && this.randomChance(1, 10)) target.trySetStatus(status, source); },
});
const noStatus = text => ({
  onSetStatus(status, target, source, effect) {
    if (effect && (effect.id === "rest" || ["flameorb", "toxicorb"].includes(effect.id))) return;
    if (effect && effect.status) this.add("-immune", target, "[from] ability: " + text);
    return false;
  },
  onTryAddVolatile(status, target) { if (status.id === "yawn") { this.add("-immune", target, "[from] ability: " + text); return null; } },
});
const beastBoost = {onSourceAfterFaint(length, target, source, effect) {
  if (effect && effect.effectType === "Move") this.boost({[source.getBestStat(true, true)]: length}, source);
}};
const countTurns = {                                                    // full turns out, counted again after every entry
  onStart() { this.effectState.turns = 0; },
  onResidualOrder: 28, onResidualSubOrder: 2,
  onResidual() { this.effectState.turns++; },
};
const doubleSpeed = terrain => ({onModifySpe() { if (this.field.isTerrain(terrain)) return this.chainModify(2); }});
// Heavenly Pact: the less Sp. Atk and Sp. Def ("cursed energy") it has now, the stronger and faster it is, x0.5 to x2
const cursed = (stat, stage, level) => Math.floor(Math.max(0, stat - 5) * 100 * (stage >= 0 ? 10 + 5 * stage : 10) * 256 / (level * (stage <= 0 ? 10 - 5 * stage : 10)));
export function pact(pokemon) {
  const ce = Math.floor((cursed(pokemon.storedStats.spa, pokemon.boosts.spa, pokemon.level) + cursed(pokemon.storedStats.spd, pokemon.boosts.spd, pokemon.level)) / 2);
  return Math.max(0x800, Math.min(0x2000, ce ? Math.floor(180 * 4096 * 256 / ce) : 0x2000));
}
const CLOCK_SAFE = ["magmaarmor", "comatose", "purifyingsalt", "crystalbody", "eggarmor", "feathercoat"];

export const abilities = {
  heckler: {onStart(pokemon) {                                          // Intimidate for Sp. Atk
    let said = false;
    for (const target of pokemon.adjacentFoes()) {
      if (!said) { this.add("-ability", pokemon, "Heckler", "boost"); said = true; }
      if (target.volatiles["substitute"]) this.add("-immune", target); else this.boost({spa: -1}, target, pokemon, null, true);
    }
  }},
  radiationeater: {...absorb("Poison", null, 4, "Radiation Eater"), ...drawsIn("Poison", "Radiation Eater"),
    onUpdate(pokemon) { if (["psn", "tox"].includes(pokemon.status)) { this.add("-activate", pokemon, "ability: Radiation Eater"); pokemon.cureStatus(); } },
    onSetStatus(status, target, source, effect) { if (["psn", "tox"].includes(status.id)) { if (effect && effect.status) this.add("-immune", target, "[from] ability: Radiation Eater"); return false; } }},
  windmaster: {...absorb("Flying", {spe: 1}, 0, "Wind Master"), ...drawsIn("Flying", "Wind Master")},
  rocketscience: absorb("Fire", {spe: 1}, 0, "Rocket Science"),         // and Levitate (LEVITATES)
  auroradancer: absorb("Ice", {spe: 1}, 0, "Aurora Dancer"),
  frostabsorb: absorb("Ice", null, 4, "Frost Absorb"),
  stealthchopper: {onModifyCritRatio(ratio) { return ratio + 1; }},
  orebody: {onImmunity(type) { if (type === "sandstorm") return false; }, onResidualOrder: 1, onResidual(pokemon) { if (isSand(this.field)) this.heal(pokemon.baseMaxhp / 16); }},
  fossilarmor: {
    onSourceModifyAtkPriority: 6, onSourceModifyAtk(atk, attacker, defender, move) { if (["Ghost", "Dark"].includes(move.type)) return this.chainModify(0.5); },
    onSourceModifySpAPriority: 5, onSourceModifySpA(atk, attacker, defender, move) { if (["Ghost", "Dark"].includes(move.type)) return this.chainModify(0.5); }},
  subwoofer: x(2, move => move.flags["sound"]),
  toxicvoice: soundTo("Poison", "tox"),
  heatvocoder: soundTo("Fire", "brn"),
  crystalbody: {...noStatus("Crystal Body"), onTryBoost(boost, target, source, effect) {
    if (source && target === source) return;
    let shown = false;
    for (const k in boost) if (boost[k] < 0) { delete boost[k]; shown = true; }
    if (shown && !effect.secondaries && effect.id !== "octolock") this.add("-fail", target, "unboost", "[from] ability: Crystal Body", "[of] " + target);
  }},
  eggarmor: {...noStatus("Egg Armor"), onSourceModifyDamage(damage, source, target) { if (target.hp >= target.maxhp) return this.chainModify(0.5); }},
  slothcombat: {onModifyAtkPriority: 5, onModifyAtk(atk, pokemon) { if (pokemon.status === "slp") return this.chainModify(2); }},
  leafmane: x(1.5, (move, attacker) => move.type === "Grass" && sees(attacker, SUN)),
  coldhearted: {
    onStart(pokemon) { if (isSnow(this.field)) this.boost({atk: 1}, pokemon); this.effectState.snow = isSnow(this.field); },
    onWeatherChange(pokemon) { const now = isSnow(this.field); if (now && !this.effectState.snow) this.boost({atk: 1}, pokemon); this.effectState.snow = now; }},
  drunkenrage: {onStart(pokemon) {                                      // Attack +2, then confused as by Swagger (a Safeguard stops that part)
    this.boost({atk: 2}, pokemon);
    if ((this.dex.data.Scripts.sigma || {}).drunkenRageConfuses && !pokemon.side.sideConditions["safeguard"]) pokemon.addVolatile("confusion", pokemon);
  }},
  ironheel: x([5325, 4096], move => KICKS.has(move.id)),
  betterlate: {...countTurns, onModifyPriority(priority) { if (this.effectState.turns >= 3) return priority + 2; }},
  enticinglure: {
    onDamagingHit(damage, target, source, move) { if (this.checkMoveMakesContact(move, source, target)) { if (!this.effectState.lured) this.add("-activate", target, "ability: Enticing Lure"); this.effectState.lured = true; } },
    onModifyMove(move) { if (this.effectState.lured && move.category !== "Status") { move.willCrit = true; this.effectState.lured = false; } }},
  climatechange: {
    onStart(pokemon) {
      const w = this.field.weather, now = strongNow(this), pick = (a, b) => this.randomChance(1, 2) ? a : b;
      const to = now === "primordialsea" ? "desolateland" : now === "desolateland" ? "primordialsea" : now ? pick("desolateland", "primordialsea")
        : w === "raindance" ? "sunnyday" : w === "sunnyday" ? "raindance" : pick("sunnyday", "raindance");
      if (STRONG[to]) setStrong(this, pokemon, to); else this.field.setWeather(to, pokemon, this.dex.abilities.get("climatechange"));
    },
    onAnySetWeather() { if (strongNow(this) && !this.strongComing) return false; },
    onEnd(pokemon) { for (const id of ["desolateland", "primordialsea"]) if (strongNow(this) === id) endStrong(this, pokemon, id); }},
  seraphsblaze: strong("seraphsblaze"),
  desolateland: {inherit: true, ...strong("desolateland")},
  primordialsea: {inherit: true, ...strong("primordialsea")},
  deltastream: {inherit: true, ...strong("deltastream")},
  witherstorm: {...strong("witherstorm"), onWeather(target, source, effect) { if (effect.id === "witherstorm") this.heal(target.baseMaxhp / 16); }},
  barrendunes: {...strong("barrendunes"),                               // Rock moves go through abilities, whoever uses them
    onAnyModifyMove(move) { if (move.type === "Rock" && strongNow(this) === "barrendunes") move.ignoreAbility = true; }},
  cryonicglacier: {
    onStart(pokemon) {
      if (!setStrong(this, pokemon, "cryonicglacier")) return;
      this.add("-ability", pokemon, "Cryonic Glacier");
      for (const p of this.getAllActive()) p.m.frost = 3;
    },
    onAnySetWeather() { if (strongNow(this) && !this.strongComing) return false; },
    onAnySwitchOut(pokemon) { if (!pokemon.m.glacierFroze) pokemon.m.frost = 0; },          // (an onAnySwitchIn here would keep the simulator from calling onStart)
    onResidualOrder: 1, onResidualSubOrder: 9,
    onResidual(holder) {                                                // everybody without the Ice type freezes after three turns
      if (strongNow(this) !== "cryonicglacier" || this.getAllActive().find(p => p.hasAbility("cryonicglacier")) !== holder) return;
      for (const p of this.getAllActive()) {
        if (!p.hp || p.hasType("Ice")) continue;
        if (p.m.glacierFroze) { if (p.status !== "frz") { p.m.glacierFroze = false; p.m.frost = 3; } continue; }
        p.m.frost ||= 3;
        const safe = p.side.sideConditions["safeguard"] || p.side.sideConditions["auroraveil"] || (this.field.isTerrain("mistyterrain") && p.isGrounded()) ||
          CLOCK_SAFE.some(a => p.hasAbility(a)) || (p.hasAbility("shieldsdown") && p.hp > p.maxhp / 2) || p.status === "frz" ||
          (p.hasType("Grass") && p.alliesAndSelf().some(a => a.hasAbility("flowerveil")));
        if (safe) continue;
        p.m.frost--;
        if (p.m.frost) { this.add("-message", p.name + (p.m.frost === 2 ? " is getting cold! It freezes in two turns." : " is covered in frost! It freezes next turn.")); continue; }
        if (p.status) p.cureStatus();
        if (p.setStatus("frz", holder, this.dex.abilities.get("cryonicglacier"), true)) p.m.glacierFroze = true; else p.m.frost = 3;
      }
    },
    onWeatherChange() { if (strongNow(this) !== "cryonicglacier") for (const s of this.sides) s.pokemon.forEach(THAW); },
    onEnd(pokemon) { endStrong(this, pokemon, "cryonicglacier"); if (strongNow(this) !== "cryonicglacier") for (const s of this.sides) s.pokemon.forEach(THAW); }},
  damp: {inherit: true, onAnyTryMove(target, source, effect) {
    if (!["explosion", "mindblown", "mistyexplosion", "selfdestruct", "nuke", "supernova"].includes(effect.id)) return;
    this.attrLastMove("[still]"); this.add("cant", this.effectState.target, "ability: Damp", effect, "[of] " + target); return false;
  }},
  feathercoat: {
    onSourceModifyAtkPriority: 6, onSourceModifyAtk(atk, attacker, defender, move) { if (move.type === "Ice") return this.chainModify(0.5); },
    onSourceModifySpAPriority: 5, onSourceModifySpA(atk, attacker, defender, move) { if (move.type === "Ice") return this.chainModify(0.5); },
    onUpdate(pokemon) { if (pokemon.status === "frz") { this.add("-activate", pokemon, "ability: Feather Coat"); pokemon.cureStatus(); } },
    onImmunity(type) { if (type === "frz") return false; }},
  seaghostemperor: {...absorb("Water", null, 4, "Sea Ghost Emperor"), ...beastBoost},
  kingofthesea: {onTryHit(target, source, move) {                       // Good as Gold and Water Absorb in one
    if (target === source) return;
    if (move.category === "Status") { this.add("-immune", target, "[from] ability: King of the Sea"); return null; }
    if (move.type === "Water") { if (!this.heal(target.baseMaxhp / 4)) this.add("-immune", target, "[from] ability: King of the Sea"); return null; }
  }},
  smokedup: {...countTurns, onResidual(pokemon) { if (++this.effectState.turns >= 3) { this.add("-activate", pokemon, "ability: Smoked Up"); pokemon.faint(); } }},
  diver: {onTryHit(target, source, move) { if (target !== source && move.type === "Flying" && sees(target, RAIN)) { this.add("-immune", target, "[from] ability: Diver"); return null; } }},
  lullaby: {onResidualOrder: 5, onResidualSubOrder: 9, onResidual(pokemon) {
    if (this.getAllActive().find(p => p.hasAbility("lullaby")) !== pokemon) return;
    for (const p of this.getAllActive()) if (p.hp && (p.status === "slp" || p.hasAbility("comatose"))) this.heal(p.baseMaxhp / 8, p, pokemon);
  }},
  punchableface: {onStart(pokemon) {
    this.add("-ability", pokemon, "Punchable Face");
    for (const p of this.getAllActive()) if (p !== pokemon && p.addVolatile("taunt", pokemon)) p.volatiles["taunt"].duration = 2;
  }},
  fogofwar: {
    onStart(pokemon) { this.effectState.fog = true; this.add("-ability", pokemon, "Fog Of War"); },
    onAnyModifyAccuracyPriority: -1,
    onAnyModifyAccuracy(accuracy) { if (this.effectState.fog && typeof accuracy === "number") return this.chainModify(0.75); },
    onResidualOrder: 29, onResidual() { this.effectState.fog = false; }},
  heavenlypact: {
    onModifyAtkPriority: 5, onModifyAtk(atk, pokemon) { return this.chainModify([pact(pokemon), 4096]); },
    onModifySpe(spe, pokemon) { return this.chainModify([pact(pokemon), 4096]); }},
  picklearmor: {onSourceTryHeal(damage, target, source, effect) { if (effect && ["drain", "strengthsap"].includes(effect.id)) { this.add("-activate", source, "ability: Pickle Armor"); return 0; } }},
  catchmaster: {},                                                      // Poke Balls: nothing in a battle between people
  secondamendment: {
    onUpdate(pokemon) { amend(this, pokemon); }, onStart(pokemon) { amend(this, pokemon); },
    onResidualOrder: 29, onResidual(pokemon) { amend(this, pokemon); }},
  arcticswimmer: x(1.5, function (move, attacker) { return (move.type === "Ice" && sees(attacker, RAIN)) || (move.type === "Water" && isSnow(this.field)); }),
  spinner: x(1.5, move => SPINS.has(move.id)),
  channeling: {...countTurns,                                           // like Slow Start for Sp. Atk and Speed; afterwards it floats
    onStart(pokemon) { this.effectState.turns = 0; this.add("-start", pokemon, "ability: Channeling"); },
    onResidual(pokemon) { if (++this.effectState.turns === 5) this.add("-end", pokemon, "ability: Channeling"); },
    onModifySpAPriority: 5,
    onModifySpA() { if (this.effectState.turns < 5) return this.chainModify(0.5); },
    onModifySpe() { if (this.effectState.turns < 5) return this.chainModify(0.5); }},
  scarletrot: {onSourceDamagingHit(damage, target, source, move) {
    if (target !== source && target.hp && !target.volatiles["partiallytrapped"]) target.addVolatile("partiallytrapped", source, this.dex.getActiveMove("infestation"));
  }},
  hypeman: {onStart(pokemon) { for (const ally of pokemon.adjacentAllies()) { this.add("-ability", pokemon, "Hype man"); this.boost({atk: 1, spa: 1}, ally, pokemon, null, true); } }},
  malevolentshrine: {onStart(pokemon) {                                 // once a battle, on the first foe it can take
    if (pokemon.m.shrine) return;
    for (const foe of pokemon.adjacentFoes()) if (foe.addVolatile("malevolentshrine", pokemon)) { pokemon.m.shrine = true; return; }
  }},
  supersimple: {onChangeBoost(boost, target, source, effect) {          // x2.5, rounded up
    if (effect && effect.id === "zpower") return;
    for (const k in boost) boost[k] = boost[k] < 0 ? -Math.ceil(-boost[k] * 2.5) : Math.ceil(boost[k] * 2.5);
  }},
  ballknowledge: {onModifyCritRatio(ratio, source, target, move) { if (move && move.flags["bullet"]) return ratio + 2; }},
  asonezapitera: {                                                      // Sheer Force (and Levitate)
    onModifyMove(move) { if (move.secondaries && move.secondaries.length && !move.hasSheerForceBoost) { delete move.secondaries; delete move.self; move.hasSheerForce = true; } },
    onBasePowerPriority: 21,
    onBasePower(bp, pokemon, target, move) { if (move.hasSheerForce || move.hasSheerForceBoost) return this.chainModify([5325, 4096]); }},
  gamble: {onStart(pokemon) { this.add("-ability", pokemon, "Gamble"); }},          // the order of a turn: scripts.getActionSpeed
  maneoelmaneo: {onStart(pokemon) { this.add("-ability", pokemon, "Maneo el maneo"); }},   // scripts.matchup
  omnitolerance: {onImmunity(type) { if (["sandstorm", "hail"].includes(type)) return false; },
    onSourceModifyDamage(damage, source, target, move) { if (target.getMoveHitData(move).typeMod > 0) return this.chainModify(0.75); }},
  psychicpuppeteer: {                                                   // physical moves use Sp. Atk and hit 20 % harder
    onModifyMovePriority: -2,
    onModifyMove(move) { if (move.category === "Physical" && !move.overrideOffensiveStat) move.overrideOffensiveStat = "spa"; },
    onBasePowerPriority: 19, onBasePower(bp, attacker, defender, move) { if (move.category === "Physical") return this.chainModify(1.2); },
    onModifySpA(spa, pokemon, target, move) {                           // the Choice items look at the kind of the move
      if (move.category !== "Physical" || pokemon.ignoringItem()) return;
      if (pokemon.item === "choicespecs") return this.chainModify([2, 3]);
      if (pokemon.item === "choiceband") return this.chainModify(1.5);
    }},
  rootrunner: doubleSpeed("grassyterrain"),
  mistysurfer: doubleSpeed("mistyterrain"),
  vocalvirtuoso: {onStart() { this.effectState.sung = false; },
    onAfterMoveSecondarySelf(source, target, move) { sing(this, source, move, this.effectState); },
    onAfterMove(source, target, move) { sing(this, source, move, this.effectState); }},
  brokenswivel: {},                                                     // scripts.getMoveTargets
  nerdout: {onStart(pokemon) {
    for (const foe of pokemon.foes()) {
      if (foe.item) this.add("-item", foe, foe.getItem().name, "[from] ability: Nerd out", "[of] " + pokemon);
      this.add("-ability", foe, foe.getAbility().name, "[from] ability: Nerd out", "[of] " + pokemon, "[identify]");
    }
  }},
};
function amend(battle, pokemon) {
  if (pokemon.species.id !== "meowthscot" || pokemon.transformed || !pokemon.hp || pokemon.hp > pokemon.maxhp / 2) return;
  pokemon.formeChange("Meowthscot-Second-Amendment", battle.dex.abilities.get("secondamendment"), true);
}
function sing(battle, pokemon, move, state) { if (!state.sung && move.flags["sound"] && pokemon.hp && pokemon.boosts.spa < 6) { state.sung = true; battle.boost({spa: 1}, pokemon); } }

// ---------------------------------------------------------------- items
export const items = {
  rechargeherb: {name: "Recharge Herb", num: -797, gen: 9, spritenum: 0,   // the turn of rest is skipped, once
    onTryAddVolatile(status, pokemon) { if (status.id === "mustrecharge" && pokemon.useItem()) return null; }},
  thickclub: {inherit: true, isNonstandard: null,                       // of ours only Roostasaur: x1.5
    onModifyAtk(atk, pokemon) { if (pokemon.baseSpecies.baseSpecies === "Roostasaur") return this.chainModify(1.5); }},
};
export const itemTexts = {
  rechargeherb: "Held: its user does not have to recharge, once a battle.",
  thickclub: "If held by Roostasaur, its Attack is 1.5x.",
};
export const stoneTexts = {fireboard: " With Battle Bond, its Fire and Water moves have 1.1x power."};

// ---------------------------------------------------------------- official abilities that change the form of one of ours
const FORMS = {phantomb: "Phantomb-Unmasked", phantail: "Phantail-Unmasked"}, SHIELDS = {minimonk: "Minimonk-Shields-Down", aminimonk: "Aminimonk-Shields-Down"};
const isMasked = p => !!FORMS[p.species.id] && !p.transformed;
const behindSub = (target, move) => target.volatiles["substitute"] && !move.flags["bypasssub"] && !move.infiltrates;
function shields(battle, pokemon) {
  const base = pokemon.baseSpecies.id, down = SHIELDS[base];
  if (!down || pokemon.transformed || !pokemon.hp) return;
  const want = pokemon.hp > pokemon.maxhp / 2 ? pokemon.baseSpecies.name : down;
  if (pokemon.species.name !== want) pokemon.formeChange(want, battle.dex.abilities.get("shieldsdown"));
}
Object.assign(abilities, {
  disguise: {inherit: true,
    onDamage(damage, target, source, effect) {
      if (effect && effect.effectType === "Move" && isMasked(target)) { this.add("-activate", target, "ability: Disguise"); this.effectState.busted = true; return 0; }
    },
    onCriticalHit(target, source, move) { if (!target || !isMasked(target) || behindSub(target, move) || !target.runImmunity(move)) return; return false; },
    onEffectiveness(typeMod, target, type, move) { if (!target || move.category === "Status" || !isMasked(target) || behindSub(target, move) || !target.runImmunity(move)) return; return 0; },
    onUpdate(pokemon) {
      if (!isMasked(pokemon) || !this.effectState.busted) return;
      const form = this.dex.species.get(FORMS[pokemon.species.id]);
      pokemon.formeChange(form.name, this.effect, true);
      this.damage(pokemon.baseMaxhp / 8, pokemon, pokemon, form);
    }},
  shieldsdown: {inherit: true,
    onStart(pokemon) { shields(this, pokemon); }, onResidual(pokemon) { shields(this, pokemon); }, onUpdate(pokemon) { shields(this, pokemon); },
    onSetStatus(status, target, source, effect) { if (!SHIELDS[target.species.id] || target.transformed) return; if (effect && effect.status) this.add("-immune", target, "[from] ability: Shields Down"); return false; },
    onTryAddVolatile(status, target) { if (SHIELDS[target.species.id] && !target.transformed && status.id === "yawn") { this.add("-immune", target, "[from] ability: Shields Down"); return null; } }},
  battlebond: {inherit: true, onModifyMove: undefined,                       // a KO brings out the bond form, once; no stages
    onSourceAfterFaint(length, target, source, effect) {
      if (!effect || effect.effectType !== "Move" || source.species.id !== "chillalit" || source.transformed || !source.hp || !source.side.foePokemonLeft()) return;
      this.add("-activate", source, "ability: Battle Bond");
      source.formeChange("Chillalit-Battle-bond", this.effect, true, "H");
    },
    onBasePowerPriority: 19, onBasePower(bp, attacker, defender, move) {     // with the Fire Board it has the bond form already
      if (attacker.item === "fireboard" && ["Fire", "Water"].includes(move.type)) return this.chainModify([4506, 4096]);
    }},
  stancechange: {inherit: true, onModifyMove(move, attacker) {          // starts in offence; King's Shield is the defence
    if (attacker.species.baseSpecies !== "Gravideity" || attacker.transformed || (move.category === "Status" && move.id !== "kingsshield")) return;
    const want = move.id === "kingsshield" ? "Gravideity-stance-change-defence" : "Gravideity";
    if (attacker.species.name !== want) attacker.formeChange(want, this.dex.abilities.get("stancechange"));
  }},
});

// ---------------------------------------------------------------- moves
const inRain = f => RAIN.includes(f.effectiveWeather()), inSun = f => SUN.includes(f.effectiveWeather());
const upInTheAir = {                                                    // the turn in between of Fly
  duration: 2,
  onInvulnerability(target, source, move) { if (!["gust", "twister", "skyuppercut", "thunder", "hurricane", "smackdown", "thousandarrows", "emerginguppercut"].includes(move.id)) return false; },
  onSourceModifyDamage(damage, source, target, move) { if (["gust", "twister"].includes(move.id)) return this.chainModify(2); },
};
const underground = {                                                   // of Dig
  duration: 2,
  onImmunity(type) { if (["sandstorm", "hail"].includes(type)) return false; },
  onInvulnerability(target, source, move) { if (!["earthquake", "magnitude"].includes(move.id)) return false; },
  onSourceModifyDamage(damage, source, target, move) { if (["earthquake", "magnitude"].includes(move.id)) return this.chainModify(2); },
};
const twoTurns = condition => ({
  onTryMove(attacker, defender, move) {
    if (attacker.removeVolatile(move.id)) return;
    this.add("-prepare", attacker, move.name);
    if (!this.runEvent("ChargeMove", attacker, defender, move)) return;
    attacker.addVolatile("twoturnmove", defender);
    return null;
  }, condition,
});
const shield = (volatile, onTryHit) => ({
  stallingMove: true, volatileStatus: volatile,
  onPrepareHit(pokemon) { return !!this.queue.willAct() && this.runEvent("StallMove", pokemon); },
  onHit(pokemon) { pokemon.addVolatile("stall"); },
  condition: {duration: 1, onStart(target) { this.add("-singleturn", target, "move: Protect"); }, onTryHitPriority: 3, onTryHit},
});
const loseOutrage = source => { const locked = source.getVolatile("lockedmove"); if (locked && source.volatiles["lockedmove"].duration === 2) delete source.volatiles["lockedmove"]; };
function aimsAt(battle, foe, user) {                                    // Southpaw: the foe still has a move to come that aims at the user
  const action = battle.queue.willMove(foe);
  if (!action) return false;
  const t = action.move.target;
  if (["allAdjacent", "allAdjacentFoes"].includes(t)) return true;
  if (!["normal", "any", "adjacentFoe", "randomNormal"].includes(t)) return false;
  return battle.activePerHalf === 1 || battle.getTarget(foe, action.move, action.targetLoc) === user;
}
const superOn = type => ({onEffectiveness(typeMod, target, t) { if (t === type) return 1; }});

export const moves = {
  ironmane: {                                                           // like Meteor Beam: the mane first, the blow on the next turn
    onTryMove(attacker, defender, move) {
      if (attacker.removeVolatile(move.id)) return;
      this.add("-prepare", attacker, move.name);
      this.boost({def: 1, spd: 1, spe: -1}, attacker, attacker, move);
      if (!this.runEvent("ChargeMove", attacker, defender, move)) return;
      attacker.addVolatile("twoturnmove", defender);
      return null;
    }},
  gravirelscurse: superOn("Dark"),
  heatlasergaze: superOn("Steel"),
  iceegg: {                                                             // on a partner it heals half, like Pollen Puff
    onTryHit(target, source, move) { if (source.isAlly(target)) { move.basePower = 0; move.infiltrates = true; } },
    onTryMove(source, target, move) { if (source.isAlly(target) && source.volatiles["healblock"]) { this.attrLastMove("[still]"); this.add("cant", source, "move: Heal Block", move); return false; } },
    onHit(target, source, move) { if (source.isAlly(target) && !this.heal(Math.floor(target.baseMaxhp * 0.5), target, source)) return this.NOT_FAIL; }},
  poisonhug: {onHit(target, source, move) { source.addVolatile("trapped", target, move, "trapper"); target.addVolatile("trapped", source, move, "trapper"); }},
  gun: {onTry(source) { if (source.species.id !== "meowthscotsecondamendment") { this.add("-fail", source); this.attrLastMove("[still]"); return null; } }},
  boilingdownpour: {onBasePower() { if (inRain(this.field)) return this.chainModify(3); }},     // rain's x0.5 undone, x1.5 on top
  cosmicshield: shield("cosmicshield", function (target, source, move) {
    if (!move.flags["protect"]) return;
    if (move.smartTarget) move.smartTarget = false; else this.add("-activate", target, "move: Protect");
    loseOutrage(source);
    if (move.category === "Special") this.boost({spa: -1}, source, target, this.dex.getActiveMove("Cosmic Shield"));
    return this.NOT_FAIL;
  }),
  spinsteal: shield("spinsteal", function (target, source, move) {       // King's Shield's way: status moves go through
    if (!move.flags["protect"] || move.category === "Status") return;
    if (move.smartTarget) move.smartTarget = false; else this.add("-activate", target, "move: Protect");
    loseOutrage(source);
    if (this.checkMoveMakesContact(move, source, target)) {
      this.heal(target.baseMaxhp / 8, target, target, this.dex.getActiveMove("Spin Steal"));
      this.damage(source.baseMaxhp / 8, source, target, this.dex.getActiveMove("Spin Steal"));
    }
    return this.NOT_FAIL;
  }),
  sirostream: {onAfterMoveSecondarySelf(source) { source.side.addSideCondition("tailwind", source); }},
  toxiclove: {onTryImmunity(target, source) { return (target.gender === "M" && source.gender === "F") || (target.gender === "F" && source.gender === "M"); },     // fails whole, like Attract
    onHit(target, source) { const love = target.addVolatile("attract", source), bad = target.trySetStatus("tox", source); return !!(love || bad); }},
  invertedbiteofheaven: {infiltrates: true, ignoreAbility: true},       // and scripts.ignoringItem / ignoringAbility
  flirtypunch: {},                                                      // conditions.attract knows it: any two genders
  hivoghoi: {
    onBasePower(bp, source, target) { if (target.item) return this.chainModify(1.5); },
    onAfterHit(target, source, move) {
      if (!source.hp || !target.item) return;
      const mine = source.item ? source.takeItem() : null, theirs = target.takeItem(source);
      if (!theirs || (mine === false)) { if (mine) source.setItem(mine); if (theirs) target.setItem(theirs); return; }
      source.setItem(theirs);
      this.add("-item", source, theirs, "[from] move: Hiv og Hoi", mine ? "" : "[of] " + target);
      if (mine) { target.setItem(mine); this.add("-item", target, mine, "[from] move: Hiv og Hoi"); }
    }},
  iciclethrust: {tracksTarget: true},
  nuke: {selfdestruct: "always"},
  infinitybeam: {onModifyMove(move, pokemon) { if (!this.getAllActive().some(p => p !== pokemon && this.queue.willMove(p))) move.willCrit = true; }},
  typebeam: {onAfterHit(target) { if (target.hp && !target.volatiles["substitute"]) target.addVolatile("typeflip"); }},
  sunkissedtechnique: {onHit(pokemon) {
    if (pokemon.hp >= pokemon.maxhp) return !!this.boost({atk: 1, def: 1, spe: 1}, pokemon);
    const share = inSun(this.field) ? 2 / 3 : this.field.effectiveWeather() ? 0.25 : 0.5;
    return !!this.heal(Math.max(1, Math.floor(pokemon.maxhp * share)));
  }},
  sproutage: {
    onModifyMove(move) { if (this.field.isTerrain("electricterrain")) move.target = "allAdjacentFoes"; },
    basePowerCallback(pokemon, target, move) { const t = this.field.terrainState; return this.field.isTerrain("electricterrain") ? Math.min(150, 50 + 15 * (t.duration || 0)) : move.basePower; },
    onAfterMoveSecondarySelf() { if (this.field.isTerrain("electricterrain")) this.field.clearTerrain(); }},
  southpaw: {onTry(source, target) { if (!target || !aimsAt(this, target, source)) return false; }},
  emerginguppercut: Object.assign(twoTurns(underground), {             // reaches what floats or flies, like Thousand Arrows
    ignoreImmunity: {Ground: true},
    onEffectiveness(typeMod, target, type, move) { if (move.type === "Ground" && target && !target.runImmunity("Ground") && target.hasType("Flying")) return 0; }}),
  supernova: {selfdestruct: "always",                                    // Explosion with the higher of Attack and Sp. Atk
    onModifyMove(move, pokemon) { if (pokemon.getStat("atk", false, true) > pokemon.getStat("spa", false, true)) move.category = "Physical"; }},
  solardecree: Object.assign(twoTurns(upInTheAir), {onBasePower() { if (inSun(this.field)) return this.chainModify(1.5); }}),
  nosescope: {critModifier: 3},                                         // the usual x1.5, and twice that
  frostfireslash: {secondary: {chance: 30, onHit(target, source) { target.trySetStatus(this.randomChance(1, 2) ? "brn" : "frz", source); }}},
  stardustdrive: {onAfterMoveSecondarySelf() { if (this.field.weather && !strongNow(this)) this.field.clearWeather(); }},
  rootstorm: {onBasePower() { if (this.field.isTerrain("grassyterrain")) return this.chainModify(2); }},
  dustdevil: {onModifyMove(move) { if (isSand(this.field)) move.accuracy = true; }},
  mountaindownpour: {self: {volatileStatus: "mustrecharge"}, onBasePower() { if (inRain(this.field)) return this.chainModify(1.5); }},
  pixierush: {basePowerCallback(pokemon, target, move) { return this.field.isTerrain("mistyterrain") && target.isGrounded() ? move.basePower * 2 : move.basePower; }},
  equinor: {onTryHit(target, source) {                                  // like Nature Power; the two attacks are its own
    const id = sees(source, SUN) ? "equinorsun" : sees(source, RAIN) ? "equinorrain" : this.randomChance(1, 2) ? "raindance" : "sunnyday";
    this.actions.useMove(id, source, id.startsWith("equinor") ? {target} : undefined);
    return null;
  }},
  heraldoftheapocalypse: {onHit(target, source) {                       // its own stat changes go to the foe, always as drops
    const drops = {};
    for (const k in source.boosts) if (source.boosts[k]) drops[k] = -Math.abs(source.boosts[k]);
    if (!Object.keys(drops).length) return false;
    this.boost(drops, target, source);
    source.setBoost({atk: 0, def: 0, spa: 0, spd: 0, spe: 0, accuracy: 0, evasion: 0});
    this.add("-clearboost", source);
  }},
};
/** Equinor's two attacks, not learned by anybody (their rows in the release: 965 and 966). */
export const hiddenMoves = {
  equinorsun: {name: "Equinor (sun)", row: 965, onBasePower() { return this.chainModify(1.5); }},
  equinorrain: {name: "Equinor (rain)", row: 966, onBasePower() { return this.chainModify(1.5); }},
};

// ---------------------------------------------------------------- the simulator's own functions that need to know our rules
const wrapWeather = base => ({inherit: true, onWeatherModifyDamage(damage, attacker, defender, move) {
  if (defender.hasAbility("omnitolerance") && !this.suppressingAbility(defender)) return;
  return base.onWeatherModifyDamage.call(this, damage, attacker, defender, move);
}});
/** What needs the parent's version of a rule: called with Showdown's Gen 9 data. */
export function onTopOf(data) {
  for (const id of ["raindance", "sunnyday", "primordialsea", "desolateland"]) conditions[id] = wrapWeather(data.Conditions[id]);
  conditions.sandstorm = {inherit: true, onWeather(target) { this.damage(target.baseMaxhp / (strongNow(this) === "barrendunes" ? 10 : 16)); }};
  conditions.deltastream = {inherit: true};
  const attract = data.Moves.attract.condition;
  moves.attract = {inherit: true, condition: Object.assign({}, attract, {onStart(pokemon, source, effect) {
    if (!effect || effect.id !== "flirtypunch") return attract.onStart.call(this, pokemon, source, effect);
    if (!pokemon.gender || !this.runEvent("Attract", pokemon, source)) return false;
    this.add("-start", pokemon, "Attract");
  }})};
  moves.fly = {inherit: true, condition: upInTheAir};
  moves.bounce = {inherit: true, condition: upInTheAir};
  const endure = data.Moves.endure.condition;                           // Inverted Bite of Heaven goes through it
  moves.endure = {inherit: true, condition: Object.assign({}, endure, {onDamage(damage, target, source, effect) { if (!effect || effect.id !== "invertedbiteofheaven") return endure.onDamage.call(this, damage, target, source, effect); }})};
}

const CHART = {0: 0, 1: 1, 2: -1};                                      // Showdown's damageTaken -> stages of effectiveness
export const pokemonScripts = {
  /** One type of the target against a move: how many times doubled or halved, or "immune". Type beam, Maneo el maneo and the Wither Storm change it. */
  matchup(move, type) {
    const b = this.battle, code = b.dex.types.get(type).damageTaken[move.type];
    let r = code === 3 ? "immune" : CHART[code] || 0;
    const bad = v => v === "immune" || v < 0, user = b.activePokemon && b.activePokemon !== this ? b.activePokemon : null;
    if (this.hasAbility("maneoelmaneo") && !b.suppressingAbility(this)) { if (bad(r)) r = 1; }
    else if (user && user.hasAbility("maneoelmaneo") && user.hasType(move.type) && bad(r)) r = 1;
    if (this.volatiles["typeflip"]) r = r === 1 ? -1 : bad(r) ? 1 : r;
    if (type === "Ghost" && r === 1 && b.field.effectiveWeather() === "witherstorm") r = 0;
    return r;
  },
  runEffectiveness(move) {
    let total = 0;
    for (const type of this.getTypes()) {
      const own = this.matchup(move, type);
      let mod = own === "immune" ? 0 : own;
      mod = this.battle.singleEvent("Effectiveness", move, null, this, type, move, mod);
      total += this.battle.runEvent("Effectiveness", this, type, move, mod);
    }
    if (this.hasAbility("terashell") && !this.battle.suppressingAbility(this)) {     // any holder of it, not only Terapagos
      if (move.hit === 1) delete this.abilityState.resisted;
      if (this.abilityState.resisted) return -1;
      if (move.category === "Status" || move.id === "struggle" || !this.runImmunity(move) || total < 0 || this.hp < this.maxhp) return total;
      this.battle.add("-activate", this, "ability: Tera Shell");
      this.abilityState.resisted = true;
      return -1;
    }
    return total;
  },
  floats() {
    if (this.battle.suppressingAbility(this)) return "";
    const id = LEVITATES.find(a => this.hasAbility(a)) || (this.hasAbility("channeling") && this.abilityState.turns >= 5 ? "channeling" : "");
    return id;
  },
  isGrounded(negateImmunity = false) {
    if ("gravity" in this.battle.field.pseudoWeather || "ingrain" in this.volatiles || "smackdown" in this.volatiles) return true;
    if (this.floats()) return null;                                     // before the Iron Ball: here it does not undo Levitate
    const item = this.ignoringItem() ? "" : this.item;
    if (item === "ironball") return true;
    if (!negateImmunity && this.hasType("Flying") && !(this.hasType("???") && "roost" in this.volatiles)) return false;
    if ("magnetrise" in this.volatiles || "telekinesis" in this.volatiles) return false;
    return item !== "airballoon";
  },
  runImmunity(source, message) {
    if (!source) return true;
    const isMove = typeof source !== "string", type = isMove ? source.type : source;
    if (isMove && source.ignoreImmunity && (source.ignoreImmunity === true || source.ignoreImmunity[type])) return true;
    if (!type || type === "???") return true;
    if (!this.battle.dex.types.isName(type)) throw new Error("Use runStatusImmunity for " + type);
    const negate = !this.battle.runEvent("NegateImmunity", this, type);
    let ok;
    if (type === "Ground") {
      ok = this.isGrounded(negate);
      if (ok === false && isMove && this.hasType("Flying") && this.matchup(source, "Flying") !== "immune" && this.item !== "airballoon") ok = true;
    } else ok = negate || (isMove ? !this.getTypes().some(t => this.matchup(source, t) === "immune") : this.battle.dex.getImmunity(type, this));
    if (ok) return true;
    if (message) {
      const by = ok === null && this.floats();
      this.battle.add("-immune", this, ...(by ? ["[from] ability: " + this.battle.dex.abilities.get(by).name] : []));
    }
    return false;
  },
  // Inverted Bite of Heaven goes through every ability and item of its target
  bitten() { const b = this.battle; return b.activeMove && b.activeMove.id === "invertedbiteofheaven" && b.activePokemon && b.activePokemon !== this; },
  ignoringAbility() { return this.bitten() || Object.getPrototypeOf(this).ignoringAbility.call(this); },
  ignoringItem(isFling) { return this.bitten() || Object.getPrototypeOf(this).ignoringItem.call(this, isFling); },
  // Withstar: the first time it would faint it becomes the Wither Storm instead
  faint(source, effect) {
    if (this.species.id === "withstar" && !this.transformed && !this.fainted && !this.faintQueued) {
      if (this.m.stormComes) { const left = this.hp - 1; this.hp = 1; return left; }
      if (once(this, "storm")) { const d = this.hp; this.hp = 1; this.m.stormComes = true; return d; }
    }
    return Object.getPrototypeOf(this).faint.call(this, source, effect);
  },
  // Broken Swivel (Panzerien): in a double battle only the foe right across, also with a move that hits both
  getMoveTargets(move, target) {
    const got = Object.getPrototypeOf(this).getMoveTargets.call(this, move, target);
    if (this.battle.activePerHalf < 2 || !this.hasAbility("brokenswivel") || !["normal", "any", "adjacentFoe", "randomNormal", "allAdjacentFoes"].includes(move.target)) return got;
    const foes = this.side.foe.active, across = foes[foes.length - 1 - this.position], hit = across && !across.fainted ? across : this.adjacentFoes()[0];
    if (!hit) return got;
    if (hit !== target) this.battle.retargetLastMove(hit);
    return {targets: [hit], pressureTargets: [hit]};
  },
};
export const scripts = {
  // no 16-bit overflow of a raised stat above 595, as Gen 4's own code (and this game) has none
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
  // Gamble: while it is out, the order of all moves in a turn is drawn (switches still come first)
  getActionSpeed(action) {
    Object.getPrototypeOf(this).getActionSpeed.call(this, action);
    if (action.choice === "move" && this.getAllActive().some(p => p.hasAbility("gamble"))) { action.priority = this.random(64) / 100; }
  },
};
