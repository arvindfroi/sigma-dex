// One scenario or more for every own ability, own move and changed base rule of the mod: node test/rules.mjs [filter]
// Battles are fixed: top damage roll, no critical hit, a move with 50 % accuracy or more hits, other 1-in-n chances fail.
import {battle, log, dex, G} from "./lib.mjs";

const tests = [], t = (name, fn) => tests.push([name, fn]);
function ok(cond, msg) { if (!cond) throw new Error(msg); }
const eq = (got, want, msg) => ok(got === want, `${msg}: expected ${want}, got ${got}`);
const near = (got, want, msg, tol = 0.04) => ok(Math.abs(got - want) <= tol, `${msg}: expected x${want}, got x${got.toFixed(3)}`);

/** A Pokemon: species, ability, moves, extras ({item, gender, ...}). Moves default to Splash. */
const P = (species = "Mew", ability = "Synchronize", moves = ["Splash"], more = {}) => {
  const {item = "", ...rest} = more;
  return [species, item, ability, [].concat(moves), rest];
};
const V = "Synchronize";                                                  // an ability that does nothing here
const start = (a, b, kind = "singles") => {
  const x = battle([a, b], {plain: kind});
  x.randomizer = d => d;
  x.randomChance = (n, d) => d === 100 ? n >= 50 : n >= d;
  return x;
};
const S = (a, b) => start([a].flat(1).length && typeof a[0] === "string" ? [a] : a, typeof b[0] === "string" ? [b] : b);
const D = (a, b) => start(a, b, "doubles");
const go = (b, x = "move 1", y = "move 1") => { b.makeChoices(x, y); return b; };
const me = b => b.p1.active[0], foe = b => b.p2.active[0];
const lost = p => p.maxhp - p.hp;
const text = b => log(b).join("\n");
/** damage done to p2 by p1's first move: p1 = attacker, p2 = defender */
const hit = (a, d, x = "move 1", y = "move 1") => { const b = S(a, d); const p = foe(b); go(b, x, y); return lost(p); };
const hurt = (b, p, hp) => { p.sethp(hp); return b; };

// ================================================================ rules of the base game
for (const [ab, move] of [["Overgrow", "Energy Ball"], ["Blaze", "Flamethrower"], ["Torrent", "Surf"], ["Swarm", "Bug Buzz"]]) t("base " + ab + " at half HP", () => {
  const f = (a, hp) => { const b = S(P("Mew", a, move), P()); if (hp) me(b).sethp(hp); go(b); return lost(foe(b)); };
  const half = Math.floor(S(P(), P()).p1.active[0].maxhp / 2);
  near(f(ab, half) / f(V, half), 1.5, ab + " at exactly half HP");
  near(f(ab, half + 5) / f(V, half + 5), 1, ab + " above half HP");
});
t("base Swarm x0.75 on super effective", () => near(hit(P("Mew", V, "Ember"), P("Scizor", "Swarm")) / hit(P("Mew", V, "Ember"), P("Scizor", V)), 0.75, "Fire on Bug/Steel"));
t("base Tough Claws x1.3 on every move", () => { for (const m of ["Tackle", "Surf", "Swift"]) near(hit(P("Mew", "Tough Claws", m), P()) / hit(P("Mew", V, m), P()), 1.3, m); });
t("base Pressure: a foe's move costs 1 PP", () => eq(16 - me(go(S(P("Mew", V, "Air Slash"), P("Mew", "Pressure")))).moveSlots[0].pp % 100, 16 - (me(S(P("Mew", V, "Air Slash"), P())).moveSlots[0].pp - 1) % 100, "PP"));
t("base Hidden Power 60", () => near(hit(P("Mew", V, "Hidden Power"), P("Snorlax", V)) / hit(P("Mew", V, "Dark Pulse"), P("Snorlax", V)), 0.75, "against Dark Pulse", 0.4));
t("base Avalanche doubles after a hit", () => { const f = m => { const b = S(P("Snorlax", V, "Avalanche"), P("Mew", V, m)); const p = foe(b); go(b); return lost(p); }; near(f("Swift") / f("Splash"), 2, "hit first"); });
t("base Petal Dance locks in", () => { const b = go(S(P("Mew", V, ["Petal Dance", "Splash"]), P("Snorlax", V))); ok(me(b).volatiles.lockedmove, "not locked in"); });
t("base Corrosion: Steel stays immune to Poison moves", () => eq(hit(P("Mew", "Corrosion", "Sludge Bomb"), P("Registeel", V)), 0, "damage"));
t("base Effect Spore 50 %", () => { const b = S(P("Mew", V, "Tackle"), P("Mew", "Effect Spore")); b.randomChance = (n, d) => n * 2 >= d; go(b); ok(["slp", "par", "psn"].includes(me(b).status), "no condition: " + me(b).status); });
for (const ab of ["Limber", "Shell Armor"]) t("base " + ab + " Defense x1.25", () => near(hit(P("Mew", V, "Tackle"), P("Mew", ab)) / hit(P("Mew", V, "Tackle"), P()), 0.8, "physical damage taken"));
t("base Marvel Scale Sp. Def and Defense", () => {
  for (const m of ["Swift", "Tackle"]) {
    const f = a => { const b = S(P("Mew", V, m), P("Mew", a)); foe(b).setStatus("par"); go(b); return lost(foe(b)); };
    near(f("Marvel Scale") / f(V), 0.667, m + " on a paralysed holder", 0.05);
  }
});
t("base Iron Fist x1.3", () => near(hit(P("Mew", "Iron Fist", "Mach Punch"), P()) / hit(P("Mew", V, "Mach Punch"), P()), 1.3, "punch"));
t("base Quick Feet Attack x1.5, no burn damage", () => {
  const f = (a, st) => { const b = S(P("Mew", a, "Tackle"), P()); me(b).setStatus(st); go(b); return [lost(foe(b)), lost(me(b))]; };
  near(f("Quick Feet", "par")[0] / f(V, "par")[0], 1.5, "paralysed Tackle");
  eq(f("Quick Feet", "brn")[1], 0, "burn damage with Quick Feet");
});
t("base Regenerator 1/2", () => {
  const b = S([P("Mew", "Regenerator"), P()], P()); me(b).sethp(1); const p = me(b); go(b, "switch 2");
  eq(p.hp, 1 + Math.floor(p.maxhp / 2), "HP after switching out");
});
for (const [ab, w] of [["Rain Dish", "raindance"], ["Ice Body", "snowscape"], ["Hydration", "raindance"]]) t("base " + ab + " heals 1/8", () => {
  const b = S(P("Mew", ab), P()); b.field.setWeather(w, me(b)); me(b).sethp(100); go(b);
  eq(me(b).hp, 100 + Math.floor(me(b).maxhp / 8), "HP after one turn in " + w);
});
for (const ab of ["Water Veil", "Water Bubble", "Thermal Exchange"]) t("base " + ab + " gives Aqua Ring", () => ok(me(S(P("Mew", ab), P())).volatiles.aquaring, "no Aqua Ring on entry"));
t("base Battle Armor hurts contact 1/8", () => {
  let b = go(S(P("Mew", "Battle Armor"), P("Mew", V, "Tackle")));
  eq(lost(foe(b)), Math.floor(foe(b).maxhp / 8), "damage to the contact attacker");
  b = go(S(P("Mew", "Battle Armor"), P("Mew", V, "Swift"))); eq(lost(foe(b)), 0, "no damage without contact");
});
t("base Gale Wings at any HP", () => {
  const b = S(P("Magikarp", "Gale Wings", "Gust"), P("Mew", V, "Tackle")); me(b).sethp(me(b).maxhp - 10); go(b);
  ok(text(b).indexOf("|Gust|") < text(b).indexOf("|Tackle|"), "Gust did not go first below full HP");
});
t("base Protean before every move", () => {
  const b = S(P("Mew", "Protean", ["Ember", "Water Gun"]), P()); go(b, "move 1"); eq(me(b).types.join(), "Fire", "after Ember"); go(b, "move 2"); eq(me(b).types.join(), "Water", "after Water Gun");
});
t("base Tera Shell for any holder", () => near(hit(P("Mew", V, "Crunch"), P("Mew", "Tera Shell")) / hit(P("Mew", V, "Crunch"), P()), 0.25, "super effective hit at full HP becomes not very effective"));
t("base Pursuit is a plain 40", () => {
  near(hit(P("Mew", V, "Pursuit"), P()) / hit(P("Mew", V, "Feint Attack"), P()), 0.67, "Pursuit against a 60 power Dark move", 0.05);
  const b = S(P("Mew", V, "Pursuit"), [P(), P()]); const p = foe(b); go(b, "move 1", "switch 2"); eq(lost(p), 0, "damage to the one that switched out");
});
t("base Teleport fails", () => { const b = go(S([P("Mew", V, "Teleport"), P()], P())); eq(me(b).position, 0, "slot"); ok(!b.p1.requestState.includes("switch") && !me(b).switchFlag, "Teleport switched out"); });
t("base Iron Ball does not undo Levitate", () => eq(hit(P("Mew", V, "Earthquake"), P("Mew", "Levitate", "Splash", {item: "Iron Ball"})), 0, "Earthquake damage"));
// ---- Glory 1.1: the official moves work as in Gen 9
for (const m of ["Razor Wind", "Skull Bash", "Sky Attack", "Bounce"]) t("1.1 " + m + " takes two turns", () => {
  const b = go(S(P("Mew", V, m), P("Snorlax", V))); eq(lost(foe(b)), 0, "damage on the first turn"); go(b); ok(lost(foe(b)) > 0, "no damage on the second turn");
});
for (const m of ["Blast Burn", "Hydro Cannon", "Rock Wrecker", "Frenzy Plant"]) t("1.1 " + m + " needs rest", () => { const b = go(S(P("Mew", V, m), P("Snorlax"))); ok(me(b).volatiles.mustrecharge, "no rest"); });
t("1.1 Volt Tackle has recoil", () => { const b = go(S(P("Mew", V, "Volt Tackle"), P("Snorlax"))); ok(lost(me(b)) > 0, "no recoil"); });
t("1.1 Drunken Rage: +2 Attack and confusion", () => { const b = S(P("Mew", "Drunken Rage"), P()); eq(me(b).boosts.atk, 2, "Attack stages"); ok(me(b).volatiles.confusion, "not confused"); });
t("1.1 Drunken Rage behind a Safeguard or on Misty Terrain stays clear", () => {
  for (const set of [b => b.p1.addSideCondition("safeguard", me(b)), b => b.field.setTerrain("mistyterrain", me(b))]) {
    const b = S([P(), P("Mew", "Drunken Rage")], P()); set(b); go(b, "switch 2"); eq(me(b).boosts.atk, 2, "Attack stages"); ok(!me(b).volatiles.confusion, "confused");
  }
});
t("1.1 Weakness Policy +2, once", () => { const b = go(S(P("Mew", V, "Ember"), P("Scizor", V, "Splash", {item: "Weakness Policy"}))); eq(foe(b).boosts.atk + "," + foe(b).boosts.spa, "2,2", "stages"); eq(foe(b).item, "", "item"); });
t("1.1 Cosmic Shield twice in a row fails like Protect", () => {
  const b = S(P("Mew", V, "Cosmic Shield"), P("Mew", V, "Swift")); go(b); eq(lost(me(b)), 0, "first"); go(b); ok(lost(me(b)) > 0, "held a second turn in a row");
});
t("1.1 Illusion also when switched in", () => {
  const b = S([P(), P("Shadeem", "Illusion"), P("Snorlax", V)], P()); go(b, "switch 2");
  eq(me(b).illusion && me(b).illusion.species.name, "Snorlax", "disguise"); ok(/\|switch\|p1a: Snorlax\|/.test(text(b)), "the log does not show the disguise");
});
t("1.1 Cursed Body disables the move that hit", () => { const b = S(P("Mew", "Cursed Body"), P("Mew", V, "Swift")); b.randomChance = () => true; go(b); ok(foe(b).volatiles.disable, "not disabled"); });
t("1.1 Mirror Armor sends an Attack drop back", () => { const b = go(S(P("Mew", "Mirror Armor"), P("Mew", V, "Growl"))); eq(me(b).boosts.atk + "," + foe(b).boosts.atk, "0,-1", "Attack stages"); });
t("1.1 Battle Bond with the Fire Board: Fire and Water x1.1", () => {
  const f = (m, item) => hit(P("Chillalit-Battle-bond", "Battle Bond", m, {item}), P("Snorlax", V));
  for (const m of ["Flamethrower", "Surf"]) near(f(m, "Fire Board") / f(m, ""), 1.1, m, 0.02);
  near(f("Ice Beam", "Fire Board") / f("Ice Beam", ""), 1, "Ice Beam", 0.01);
});
t("1.1 Iron Heel: kicks x1.3", () => {
  for (const m of ["Blaze Kick", "Foot Ball", "Hidden Spur"]) near(hit(P("Mew", "Iron Heel", m), P("Snorlax", V)) / hit(P("Mew", V, m), P("Snorlax", V)), 1.3, m);
  near(hit(P("Mew", "Iron Heel", "Tackle"), P()) / hit(P("Mew", V, "Tackle"), P()), 1, "Tackle", 0.01);
});
t("1.1 Recharge Herb: no rest, once", () => {
  const b = go(S(P("Mew", V, "Hyper Beam", {item: "Recharge Herb"}), P("Snorlax"))); ok(!me(b).volatiles.mustrecharge, "must recharge"); eq(me(b).item, "", "item");
  go(b); ok(me(b).volatiles.mustrecharge, "no rest the second time");
});
t("1.1 Thick Club: Roostasaur x1.5", () => near(hit(P("Roostasaur", V, "Tackle", {item: "Thick Club"}), P("Snorlax", V)) / hit(P("Roostasaur", V, "Tackle"), P("Snorlax", V)), 1.5, "Tackle"));
t("1.1 Supernova: the higher attacking stat, everybody else, the user faints", () => {
  let b = go(S(P("Nova", V, "Supernova"), P("Snorlax", V))); ok(me(b).fainted, "user stands"); ok(lost(foe(b)) > 0, "no damage");
  const f = evs => { const c = S(P("Mew", V, "Supernova", {evs, nature: "Serious"}), P("Snorlax", "Fur Coat")); go(c); return lost(foe(c)) / foe(c).maxhp; };
  ok(f({hp: 0, atk: 252, def: 0, spa: 0, spd: 0, spe: 0}) < f({hp: 0, atk: 0, def: 0, spa: 252, spd: 0, spe: 0}), "not physical with the higher Attack");
  const d = go(D([P("Mew", V, "Supernova"), P("Snorlax", V)], [P("Snorlax", V), P("Snorlax", V)]), "move 1, move 1", "move 1, move 1");
  ok([d.p1.active[1], d.p2.active[0], d.p2.active[1]].every(p => p.hp < p.maxhp), "somebody was not hit");
});
t("1.1 Damp stops Supernova", () => { const b = go(S(P("Mew", V, "Supernova"), P("Mew", "Damp"))); eq(lost(foe(b)), 0, "damage"); ok(!me(b).fainted, "user fainted"); });
t("1.1 Emerging Uppercut reaches Levitate, Flying and a foe that bounced", () => {
  for (const [who, ab] of [["Mew", "Levitate"], ["Zapdos", V], ["Mew", "Rocket Science"]]) { const b = go(S(P("Mew", V, "Emerging Uppercut"), P(who, ab))); go(b); ok(lost(foe(b)) > 0, "nothing on " + who + " with " + ab); }
  const b = go(S(P("Mew", V, "Emerging Uppercut", {evs: {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}}), P("Electrode", V, "Bounce"))); go(b); ok(lost(foe(b)) > 0, "missed the one in the air");
});
t("1.1 Maagamad is Flying and Poison", () => eq(dex.species.get("Maagamad").types.join(), "Flying,Poison", "types"));
t("1.1 As One (Zapitera) is silent on entry", () => ok(!/As One/.test(text(S(P("Mew", "As One (Zapitera)"), P()))), "a banner on entry"));

// ================================================================ own abilities
t("Heckler: Sp. Atk -1 on both foes, not through Substitute", () => {
  const b = D([P("Mew", "Heckler"), P()], [P(), P()]); eq(b.p2.active[0].boosts.spa, -1, "foe 1"); eq(b.p2.active[1].boosts.spa, -1, "foe 2");
  const c = S([P(), P("Mew", "Heckler")], P("Mew", V, "Substitute")); go(c); go(c, "switch 2"); eq(foe(c).boosts.spa, 0, "foe behind a Substitute");
});
t("Radiation Eater: heals 1/4, no poison", () => {
  const b = S(P("Mew", V, "Sludge Bomb"), P("Mew", "Radiation Eater")); foe(b).sethp(100); go(b); eq(foe(b).hp, 100 + Math.floor(foe(b).maxhp / 4), "HP after Sludge Bomb");
  const c = go(S(P("Mew", V, "Toxic Thread"), P("Mew", "Radiation Eater"))); eq(foe(c).status, "", "status");
  ok(hit(P("Mew", "Mold Breaker", "Sludge Bomb"), P("Mew", "Radiation Eater")) > 0, "Mold Breaker does not go through");
});
for (const [ab, move, extra] of [["Radiation Eater", "Sludge Bomb", null], ["Wind Master", "Gust", "spe"], ["Flash Fire", "Flamethrower", "spa"]]) t(ab + " draws the move in doubles", () => {
  const b = D([P("Mew", V, move), P()], [P(), P("Mew", ab)]); go(b, "move 1 1, move 1", "move 1, move 1");
  eq(lost(b.p2.active[0]), 0, "the aimed target was hit"); eq(lost(b.p2.active[1]), 0, "the holder was hurt");
  if (extra) eq(b.p2.active[1].boosts[extra], 1, extra + " of the holder");
  const c = D([P("Mew", V, move), P("Mew", ab)], [P(), P()]); go(c, "move 1 1, move 1", "move 1, move 1"); eq(lost(c.p2.active[0]), 0, "a partner's holder draws it too");
});
for (const [ab, move, stat] of [["Wind Master", "Gust", "spe"], ["Rocket Science", "Flamethrower", "spe"], ["Aurora Dancer", "Ice Beam", "spe"]]) t(ab + " absorbs, +1 Speed", () => {
  const b = go(S(P("Mew", V, move), P("Mew", ab))); eq(lost(foe(b)), 0, "damage"); eq(foe(b).boosts[stat], 1, "Speed stages");
  ok(hit(P("Mew", "Mold Breaker", move), P("Mew", ab)) > 0, "Mold Breaker does not go through");
});
for (const ab of ["Rocket Science", "Aurora Dancer", "Stealth Chopper", "Eelevate", "As One (Zapitera)"]) t(ab + " levitates", () => {
  eq(hit(P("Mew", V, "Earthquake"), P("Mew", ab)), 0, "Earthquake damage");
  ok(hit(P("Mew", "Mold Breaker", "Earthquake"), P("Mew", ab)) > 0, "Mold Breaker Earthquake did nothing");
  const b = S(P("Mew", V, "Spikes"), [P(), P("Mew", ab)]); go(b); go(b, "move 1", "switch 2"); eq(lost(foe(b)), 0, "Spikes damage");
});
t("Frost Absorb: Ice heals 1/4", () => { const b = S(P("Mew", V, "Ice Beam"), P("Mew", "Frost Absorb")); foe(b).sethp(100); go(b); eq(foe(b).hp, 100 + Math.floor(foe(b).maxhp / 4), "HP"); });
t("Stealth Chopper: crit stage +1", () => {
  const odds = a => { const b = S(P("Mew", a, "Tackle"), P()); const seen = []; b.randomChance = (n, d) => { if (n === 1 && [24, 8, 2].includes(d)) seen.push(d); return d === 100; }; go(b); return seen[0]; };
  eq(odds("Stealth Chopper"), 8, "crit odds 1 in"); eq(odds(V), 24, "control");
});
t("Ore Body: 1/16 a turn in sand", () => {
  const b = S(P("Onix", "Ore Body"), P()); b.field.setWeather("sandstorm", me(b)); me(b).sethp(50); go(b); eq(me(b).hp, 50 + Math.floor(me(b).maxhp / 16), "HP after a turn of sand");
});
t("Fossil Armor halves Ghost and Dark", () => {
  for (const m of ["Shadow Ball", "Crunch"]) near(hit(P("Mew", V, m), P("Mew", "Fossil Armor")) / hit(P("Mew", V, m), P()), 0.5, m);
  near(hit(P("Mew", "Mold Breaker", "Crunch"), P("Mew", "Fossil Armor")) / hit(P("Mew", "Mold Breaker", "Crunch"), P()), 1, "with Mold Breaker");
});
t("Subwoofer: sound x2", () => { near(hit(P("Mew", "Subwoofer", "Hyper Voice"), P()) / hit(P("Mew", V, "Hyper Voice"), P()), 2, "Hyper Voice"); near(hit(P("Mew", "Subwoofer", "Swift"), P()) / hit(P("Mew", V, "Swift"), P()), 1, "Swift"); });
for (const [ab, type, st, victim] of [["Toxic Voice", "Poison", "tox", "Clefable"], ["Heat Vocoder", "Fire", "brn", "Venusaur"]]) t(ab + ": sound moves become " + type, () => {
  near(hit(P("Mew", ab, "Hyper Voice"), P(victim, V)) / hit(P("Mew", V, "Hyper Voice"), P(victim, V)), 2, "super effective as " + type, 0.05);
  const b = S(P("Mew", ab, "Hyper Voice"), P()); b.randomChance = (n, d) => d === 100 || (n === 1 && d === 10); go(b); eq(foe(b).status, st, "1-in-10 status");
  eq(go(S(P("Mew", ab, "Hyper Voice"), P())).p2.active[0].status, "", "status when the chance fails");
});
t("Crystal Body: no drops, no status from others, own Rest works", () => {
  const b = go(S(P("Mew", V, "Charm"), P("Mew", "Crystal Body"))); eq(foe(b).boosts.atk, 0, "Attack after Charm");
  for (const m of ["Will-O-Wisp", "Thunder Wave", "Spore", "Yawn"]) { const c = go(S(P("Mew", V, m), P("Snorlax", "Crystal Body"))); eq(foe(c).status, "", "status after " + m); ok(!foe(c).volatiles.yawn, "yawn took hold"); }
  const d = S(P("Mew", "Crystal Body", "Rest"), P()); me(d).sethp(100); go(d); eq(me(d).status, "slp", "own Rest");
  const e = S(P("Mew", "Crystal Body", "Splash", {item: "Flame Orb"}), P()); go(e); eq(me(e).status, "brn", "own Flame Orb");
  const f = go(S(P("Mew", "Mold Breaker", "Charm"), P("Mew", "Crystal Body"))); eq(foe(f).boosts.atk, -2, "Mold Breaker Charm");
});
t("Egg Armor: half at full HP, no status", () => {
  near(hit(P("Mew", V, "Tackle"), P("Mew", "Egg Armor")) / hit(P("Mew", V, "Tackle"), P()), 0.5, "full HP");
  const f = a => { const b = S(P("Mew", V, "Tackle"), P("Mew", a)); foe(b).sethp(300); go(b); return 300 - foe(b).hp; };
  near(f("Egg Armor") / f(V), 1, "below full HP");
  eq(go(S(P("Mew", V, "Will-O-Wisp"), P("Mew", "Egg Armor"))).p2.active[0].status, "", "burn");
});
t("Sloth Combat: Attack x2 asleep", () => {
  const f = a => { const b = S(P("Snorlax", a, ["Sleep Talk", "Tackle"]), P()); me(b).setStatus("slp"); me(b).statusState.time = 3; go(b); return lost(foe(b)); };
  near(f("Sloth Combat") / f(V), 2, "Sleep Talk Tackle", 0.07);
  near(hit(P("Mew", "Sloth Combat", "Tackle"), P()) / hit(P("Mew", V, "Tackle"), P()), 1, "awake");
});
t("Leaf Mane: Grass x1.5 in sun", () => {
  const f = (a, w) => { const b = S(P("Mew", a, "Energy Ball"), P()); if (w) b.field.setWeather(w, me(b)); go(b); return lost(foe(b)); };
  near(f("Leaf Mane", "sunnyday") / f(V, "sunnyday"), 1.5, "in sun"); near(f("Leaf Mane") / f(V), 1, "no weather");
});
t("Cold-hearted: +1 Attack in snow, again on a new snow", () => {
  const b = S([P("Mew", "Cold-hearted", ["Splash", "Snowscape", "Sunny Day"]), P()], P()); eq(me(b).boosts.atk, 0, "no snow");
  go(b, "move 2"); eq(me(b).boosts.atk, 1, "snow starts"); go(b, "move 3"); go(b, "move 2"); eq(me(b).boosts.atk, 2, "snow starts again");
  const c = S([P("Mew", "Snow Warning"), P("Mew", "Cold-hearted")], P()); go(c, "switch 2"); eq(me(c).boosts.atk, 1, "entering in snow");
});
t("Better Late: +2 priority after three full turns", () => {
  const b = S(P("Magikarp", "Better Late", "Tackle"), P("Mew", V, "Tackle"));
  const first = () => { const n = b.log.length; go(b); return b.log.slice(n).find(l => l.startsWith("|move|")).split("|")[2].slice(0, 3); };
  eq([first(), first(), first(), first()].join(), "p2a,p2a,p2a,p1a", "who moved first in turns 1-4");
});
t("Enticing Lure: crit after a contact hit, once", () => {
  const b = S(P("Magikarp", "Enticing Lure", ["Tackle"]), P("Mew", V, ["Tackle", "Splash"])); hurt(b, me(b), me(b).maxhp);
  go(b, "move 1", "move 1"); ok(text(b).includes("|-crit|p2a"), "no critical hit after a contact hit");
  let n = b.log.length; me(b).hp = me(b).maxhp; go(b, "move 1", "move 2"); ok(!b.log.slice(n).some(l => l.startsWith("|-crit|p2a")), "the critical hit stayed");
  const c = go(S(P("Magikarp", "Enticing Lure", "Tackle"), P("Mew", V, "Swift"))); ok(!text(c).includes("|-crit|"), "crit after a move without contact");
});
t("Climate change: swaps rain and sun", () => {
  for (const [from, to] of [["Drizzle", "sunnyday"], ["Drought", "raindance"]]) { const b = S([P("Mew", from), P("Mew", "Climate change")], P()); go(b, "switch 2"); eq(b.field.weather, to, "weather after entry into " + from); }
  const c = S(P("Mew", "Climate change"), P()); ok(["sunnyday", "raindance"].includes(c.field.weather), "no rain or sun from clear weather");
  for (let i = 0; i < 5; i++) go(c); eq(c.field.weather, "", "the ordinary weather ends after 5 turns");
});
t("Climate change: swaps the strong weathers, lasting, ends with it", () => {
  for (const [from, to] of [["Primordial Sea", "desolateland"], ["Desolate Land", "primordialsea"], ["Delta Stream", ""], ["Wither Storm", ""], ["Cryonic Glacier", ""], ["Barren Dunes", ""]]) {
    const b = D([P("Mew", from), P(), P("Mew", "Climate change")], [P(), P()]); go(b, "move 1, switch 3", "move 1, move 1"); const got = b.field.weather;
    ok(to ? got === to : ["desolateland", "primordialsea"].includes(got), `over ${from}: weather is ${got}`);
    for (let i = 0; i < 6; i++) go(b, "move 1, move 1", "move 1, move 1"); eq(b.field.weather, got, "after 6 turns"); go(b, "move 1, switch 3", "move 1, move 1"); eq(b.field.weather, "", "after it left");
  }
});
t("Fire Mane: Fire x1.5", () => near(hit(P("Mew", "Fire Mane", "Flamethrower"), P()) / hit(P("Mew", V, "Flamethrower"), P()), 1.5, "Flamethrower"));
t("Spicy Spray: burns the attacker", () => eq(go(S(P("Mew", "Spicy Spray"), P("Mew", V, "Swift"))).p2.active[0].status, "brn", "attacker status"));
for (const [ab, m] of [["Eelevate", "Tackle"], ["Sea Ghost Emperor", "Tackle"], ["Beast Boost", "Tackle"]]) t(ab + ": a KO raises the best stat", () => {
  const b = go(S(P("Gengar", ab, "Swift"), [P("Shedinja", V), P()].map((x, i) => i ? x : P("Magikarp", V, "Splash", {level: 1})))); eq(me(b).boosts.spa, 1, "Sp. Atk");
});
t("Sea Ghost Emperor: Water heals 1/4", () => { const b = S(P("Mew", V, "Surf"), P("Mew", "Sea Ghost Emperor")); foe(b).sethp(100); go(b); eq(foe(b).hp, 100 + Math.floor(foe(b).maxhp / 4), "HP"); });
t("Smoked Up: faints at the end of turn 3", () => { const b = S([P("Mew", "Smoked Up"), P()], P()), p = me(b); go(b); go(b); ok(p.hp > 0, "fainted before turn 3"); go(b); ok(p.fainted, "alive after turn 3"); });
t("Diver: Flying misses in rain only", () => {
  const f = w => { const b = S(P("Mew", V, "Gust"), P("Mew", "Diver")); if (w) b.field.setWeather(w, me(b)); go(b); return lost(foe(b)); };
  eq(f("raindance"), 0, "Gust in rain"); ok(f() > 0, "Gust without rain");
});
t("Lullaby: every sleeper heals 1/8, two holders once", () => {
  const b = D([P("Mew", "Lullaby"), P("Mew", "Lullaby")], [P(), P()]);
  for (const p of [b.p1.active[1], b.p2.active[0]]) { p.setStatus("slp"); p.statusState.time = 4; p.sethp(100); }
  go(b, "move 1, move 1", "move 1, move 1");
  for (const p of [b.p1.active[1], b.p2.active[0]]) eq(p.hp, 100 + Math.floor(p.maxhp / 8), "HP of " + p.side.id);
});
t("Punchable Face: everybody else is taunted for two turns", () => {
  const b = D([P("Mew", "Punchable Face"), P()], [P(), P()]);
  const others = [b.p1.active[1], ...b.p2.active];
  for (const p of others) ok(p.volatiles.taunt, p.side.id + " slot " + p.position + " not taunted");
  ok(!me(b).volatiles.taunt, "the holder is taunted");
  go(b, "move 1 1, move 1 1".replace(/ 1\b/g, ""), "move 1, move 1"); go(b, "move 1, move 1", "move 1, move 1");
  for (const p of others) ok(!p.volatiles.taunt, "still taunted after two turns");
});
t("Fog Of War: accuracy x0.75 on the entry turn", () => {
  const f = () => { const b = S(P("Mew", "Fog Of War", "Tackle"), P("Mew", V, "Tackle")); const seen = []; const r = b.randomChance; b.randomChance = (n, d) => { if (d === 100) seen.push(n); return r(n, d); }; go(b); const first = seen.slice(); seen.length = 0; go(b); return [first, seen]; };
  const [one, two] = f(); eq(one.join(), "75,75", "accuracy in turn 1"); eq(two.join(), "100,100", "accuracy in turn 2");
});
t("Heavenly Pact: Attack and Speed by 180 / cursed energy", () => {
  const raw = S(P("Mew", V), P()).p1.active[0], f = Math.max(0.5, Math.min(2, 180 / (raw.storedStats.spa - 5)));
  near(me(S(P("Mew", "Heavenly Pact"), P())).getStat("spe") / raw.getStat("spe"), f, "Speed", 0.01);
  near(hit(P("Mew", "Heavenly Pact", "Tackle"), P()) / hit(P("Mew", V, "Tackle"), P()), f, "Attack");
  const b = go(S(P("Mew", "Heavenly Pact", "Calm Mind"), P())); near(me(b).getStat("spe") / raw.getStat("spe"), f / 1.5, "Speed after Calm Mind", 0.01);
});
t("Pickle Armor: a drain heals nothing", () => { const b = S(P("Mew", V, "Giga Drain"), P("Mew", "Pickle Armor")); me(b).sethp(100); go(b); eq(me(b).hp, 100, "drainer HP"); ok(lost(foe(b)) > 0, "no damage"); });
t("Catch Master: nothing in a battle", () => near(hit(P("Mew", "Catch Master", "Tackle"), P()) / hit(P("Mew", V, "Tackle"), P()), 1, "Tackle"));
t("Second Amendment: changes at half HP, stays", () => {
  const b = S([P("Meowthscot", "Second Amendment"), P()], P("Mew", V, ["Splash", "Super Fang"])); eq(me(b).species.name, "Meowthscot", "at full HP"); const p = me(b);
  p.sethp(Math.floor(p.maxhp / 2)); go(b); eq(p.species.name, "Meowthscot-Second-Amendment", "after falling to half");
  go(b, "switch 2"); go(b, "switch 2"); eq(me(b).species.name, "Meowthscot-Second-Amendment", "after switching back");
});
t("Arctic Swimmer: Ice in rain, Water in snow x1.5", () => {
  for (const [m, w, x] of [["Ice Beam", "raindance", 1.5], ["Surf", "snowscape", 1.5]]) {
    const f = a => { const b = S(P("Mew", a, m), P()); b.field.setWeather(w, me(b)); go(b); return lost(foe(b)); };
    near(f("Arctic Swimmer") / f(V), x, m + " in " + w);
  }
});
t("1.1.2 Iron Mane: +1 Def, +1 Sp. Def, -1 Speed, and the blow on the second turn; at once with a Power Herb; a White Herb gives the Speed back", () => {
  const b = go(S(P("Mew", V, "Iron Mane"), P())), B = () => me(b).boosts; eq(lost(foe(b)), 0, "struck too early"); eq(B().def, 1, "Def"); eq(B().spd, 1, "Sp. Def"); eq(B().spe, -1, "Speed");
  go(b); ok(lost(foe(b)) > 0, "no blow on the second turn"); eq(B().def, 1, "Def raised twice");
  const c = go(S(P("Mew", V, "Iron Mane", {item: "Power Herb"}), P())); ok(lost(foe(c)) > 0, "Power Herb"); eq(me(c).item, "", "Power Herb stays");
  const d = go(S(P("Mew", V, "Iron Mane", {item: "White Herb"}), P())); eq(me(d).boosts.spe, 0, "White Herb"); eq(me(d).boosts.def, 1, "White Herb took Def");
});
t("Spinner: spinning moves x1.5", () => {
  for (const m of ["Gyro Ball", "Flame Wheel", "Hades Drive"]) near(hit(P("Mew", "Spinner", m), P()) / hit(P("Mew", V, m), P()), 1.5, m, 0.06);
  near(hit(P("Mew", "Spinner", "Tackle"), P()) / hit(P("Mew", V, "Tackle"), P()), 1, "Tackle");
});
t("Channeling: half Sp. Atk and Speed, grounded, for five turns", () => {
  const b = S(P("Mew", "Channeling"), P("Mew", V, ["Splash", "Earthquake"])), spe = S(P(), P()).p1.active[0].getStat("spe");
  near(me(b).getStat("spe") / spe, 0.5, "Speed on entry", 0.01);
  near(hit(P("Mew", "Channeling", "Swift"), P()) / hit(P("Mew", V, "Swift"), P()), 0.5, "Sp. Atk on entry");
  go(b, "move 1", "move 2"); ok(lost(me(b)) > 0, "Earthquake missed while grounded");
  for (let i = 0; i < 3; i++) go(b); near(me(b).getStat("spe") / spe, 0.5, "Speed after four turns", 0.01);
  go(b); near(me(b).getStat("spe") / spe, 1, "Speed after five turns", 0.01);
  me(b).hp = me(b).maxhp; go(b, "move 1", "move 2"); eq(lost(me(b)), 0, "Earthquake after five turns");
});
t("Scarlet Rot: trap and 1/8 a turn", () => {
  const b = go(S(P("Mew", "Scarlet Rot", "Swift"), [P(), P()])); ok(foe(b).volatiles.partiallytrapped, "not trapped");
  const after = foe(b).hp; go(b, "move 1", "move 1"); ok(b.p2.activeRequest.active[0].trapped, "may switch");
  ok(after - foe(b).hp >= Math.floor(foe(b).maxhp / 8), "no 1/8 damage");
});
t("Hype man: the ally gets +1/+1, either slot", () => {
  for (const slot of [0, 1]) { const team = [P(), P()]; team[slot] = P("Mew", "Hype man"); const b = D(team, [P(), P()]), a = b.p1.active[1 - slot];
    eq(a.boosts.atk + "/" + a.boosts.spa, "1/1", "ally of slot " + slot); eq(b.p1.active[slot].boosts.atk, 0, "holder"); }
  const c = S(P("Mew", "Hype man"), P()); eq(me(c).boosts.atk, 0, "singles");
});
t("MalevolentShrine: traps, 1/8 a turn, once, ends when owner faints", () => {
  const b = S([P("Mew", "MalevolentShrine"), P()], [P("Mew", V, ["Splash", "Fissure"]), P()]);
  go(b); eq(lost(foe(b)), Math.floor(foe(b).maxhp / 8), "damage in turn 1"); ok(b.p2.activeRequest.active[0].trapped, "may switch");
  go(b, "switch 2"); ok(b.p2.activeRequest.active[0].trapped, "free after the owner switched out");
  eq(lost(foe(b)), Math.floor(foe(b).maxhp / 8) * 2, "damage goes on");
  const c = S([P("Magikarp", "MalevolentShrine"), P()], [P("Mew", V, "Tackle", {}), P()]); me(c).sethp(1); go(c); go(c, "switch 2", ""); ok(!foe(c).volatiles.malevolentshrine || !c.p2.activeRequest.active[0].trapped, "still trapped after the owner fainted");
});
t("Super Simple: x2.5 rounded up", () => {
  eq(go(S(P("Mew", "Super Simple", "Howl"), P())).p1.active[0].boosts.atk, 3, "+1 becomes");
  eq(go(S(P("Mew", "Super Simple", "Swords Dance"), P())).p1.active[0].boosts.atk, 5, "+2 becomes");
  eq(go(S(P("Mew", V, "Growl"), P("Mew", "Super Simple"))).p2.active[0].boosts.atk, -3, "-1 becomes");
});
t("Ball Knowledge: ball moves crit stage +2", () => {
  const odds = m => { const b = S(P("Mew", "Ball Knowledge", m), P()); const seen = []; b.randomChance = (n, d) => { if (n === 1 && [24, 8, 2].includes(d)) seen.push(d); return d === 100; }; go(b); return seen[0]; };
  eq(odds("Shadow Ball"), 2, "Shadow Ball 1 in"); eq(odds("Tackle"), 24, "Tackle 1 in");
});
t("As One (Zapitera): Sheer Force", () => {
  const b = S(P("Mew", "As One (Zapitera)", "Flamethrower"), P()); b.random = () => 0; go(b); eq(foe(b).status, "", "burn chance stays");
  near(hit(P("Mew", "As One (Zapitera)", "Flamethrower"), P()) / hit(P("Mew", V, "Flamethrower"), P()), 1.3, "power");
});
t("Gamble: the order is drawn", () => {
  const firsts = new Set();
  for (let i = 1; i < 30; i++) { const b = battle([[P("Magikarp", "Gamble", "Splash")], [P("Mew", V, "Splash")]], {plain: "singles", seed: "sodium," + String(i).padStart(32, "0")});
    b.makeChoices("move 1", "move 1"); firsts.add(log(b).find(l => l.startsWith("|move|")).split("|")[2].slice(0, 3)); }
  eq(firsts.size, 2, "different first movers in 29 battles");
});
t("Maneo el maneo: resisted and immune attackers hit super effectively", () => {
  const base = hit(P("Mew", V, "Tackle"), P()); ok(base > 0, "control");
  near(hit(P("Mew", V, "Aura Sphere"), P("Mew", "Maneo el maneo")) / hit(P("Mew", V, "Aura Sphere"), P()), 4, "Fighting on a Psychic holder (0.5 -> 2)", 0.1);
  near(hit(P("Mew", V, "Tackle"), P("Gengar", "Maneo el maneo")) / hit(P("Mew", V, "Tackle"), P("Mew", V)), 2 * 100 / 60, "Normal on a Ghost holder (Sp/Def differ)", 2);
  ok(hit(P("Mew", V, "Tackle"), P("Gengar", "Maneo el maneo")) > 0, "Normal did not hit a Ghost holder");
});
t("Maneo el maneo: own-type moves turn super effective, others not", () => {
  near(hit(P("Mew", "Maneo el maneo", "Psychic"), P("Registeel", V)) / hit(P("Mew", V, "Psychic"), P("Registeel", V)), 4, "own Psychic into Steel", 0.1);
  ok(hit(P("Mew", "Maneo el maneo", "Psychic"), P("Umbreon", V)) > 0, "own Psychic did not hit Dark");
  near(hit(P("Mew", "Maneo el maneo", "Tackle"), P("Registeel", V)) / hit(P("Mew", V, "Tackle"), P("Registeel", V)), 1, "not own type");
});
t("King of the Sea: no status moves, Water heals", () => {
  eq(go(S(P("Mew", V, "Thunder Wave"), P("Mew", "King of the Sea"))).p2.active[0].status, "", "Thunder Wave");
  const b = S(P("Mew", V, "Surf"), P("Mew", "King of the Sea")); foe(b).sethp(100); go(b); eq(foe(b).hp, 100 + Math.floor(foe(b).maxhp / 4), "HP after Surf");
  eq(go(S(P("Mew", "Mold Breaker", "Thunder Wave"), P("Mew", "King of the Sea"))).p2.active[0].status, "par", "Mold Breaker");
});
t("Omnitolerance: Filter, no weather damage, no weather boost against it", () => {
  near(hit(P("Mew", V, "Crunch"), P("Mew", "Omnitolerance")) / hit(P("Mew", V, "Crunch"), P()), 0.75, "super effective");
  const b = S(P("Mew", "Omnitolerance"), P()); b.field.setWeather("sandstorm", me(b)); go(b); eq(lost(me(b)), 0, "sand damage");
  for (const [w, m] of [["sunnyday", "Flamethrower"], ["raindance", "Flamethrower"], ["primordialsea", "Surf"]]) {
    const f = x => { const c = S(P("Mew", V, m), P("Mew", "Omnitolerance")); if (x) c.field.setWeather(x, me(c)); go(c); return lost(foe(c)); };
    near(f(w) / f(), 1, m + " in " + w);
  }
});
t("Psychic Puppeteer: physical from Sp. Atk, x1.2", () => {
  const f = (a, m, item) => { const b = S(P("Alakazam", a, m, {item}), P()); go(b); return lost(foe(b)); };
  const ala = S(P("Alakazam", V), P()).p1.active[0];
  near(f("Psychic Puppeteer", "Tackle") / f(V, "Tackle"), 1.2 * ala.storedStats.spa / ala.storedStats.atk, "Tackle", 0.15);
  near(f("Psychic Puppeteer", "Swift") / f(V, "Swift"), 1, "special moves");
  near(f("Psychic Puppeteer", "Tackle", "Choice Band") / f("Psychic Puppeteer", "Tackle"), 1.5, "Choice Band on a physical move");
  near(f("Psychic Puppeteer", "Tackle", "Choice Specs") / f("Psychic Puppeteer", "Tackle"), 1, "Choice Specs on a physical move");
});
for (const [ab, terrain] of [["Root Runner", "grassyterrain"], ["Misty Surfer", "mistyterrain"]]) t(ab + ": Speed x2 in terrain", () => {
  const b = S(P("Mew", ab), P()), p = me(b), s = p.getStat("spe"); b.field.setTerrain(terrain, p); eq(p.getStat("spe"), s * 2, "Speed");
});
t("Vocal Virtuoso: +1 Sp. Atk once per entry", () => {
  const b = S([P("Mew", "Vocal Virtuoso", "Hyper Voice"), P()], P("Blissey", V)); go(b); eq(me(b).boosts.spa, 1, "first sound move"); go(b); eq(me(b).boosts.spa, 1, "second");
  go(b, "switch 2"); go(b, "switch 2"); go(b); eq(me(b).boosts.spa, 1, "after coming back");
});
t("Feather Coat: half Ice, never frozen", () => {
  near(hit(P("Mew", V, "Ice Beam"), P("Mew", "Feather Coat")) / hit(P("Mew", V, "Ice Beam"), P()), 0.5, "Ice Beam");
  const b = S(P("Mew", V, "Ice Beam"), P("Mew", "Feather Coat")); b.random = (m, n) => n === undefined ? 0 : m; go(b); eq(foe(b).status, "", "status");
});
t("Broken Swivel: only the foe across, single and spread", () => {
  for (const slot of [0, 1]) for (const m of ["Tackle", "Swift"]) {
    const team = [P(), P()], c = ["move 1", "move 1"]; team[slot] = P("Mew", "Broken Swivel", m); if (m === "Tackle") c[slot] = "move 1 " + (slot + 1 === 2 ? 2 : 1);
    const b = D(team, [P(), P()]); const across = 1 - slot;
    if (m === "Tackle") c[slot] = "move 1 " + (slot + 1);              // aim at the other one
    go(b, c.join(), "move 1, move 1"); ok(lost(b.p2.active[across]) > 0, `${m} from slot ${slot} missed the foe across`); eq(lost(b.p2.active[1 - across]), 0, `${m} from slot ${slot} hit the other foe`);
  }
});
t("Broken Swivel: allAdjacent as usual; empty across hits the other", () => {
  const b = D([P("Mew", "Broken Swivel", "Earthquake"), P()], [P(), P()]); go(b, "move 1, move 1", "move 1, move 1");
  for (const p of [b.p1.active[1], ...b.p2.active]) ok(lost(p) > 0, "Earthquake spared " + p.side.id + p.position);
  const c = D([P("Magikarp", "Broken Swivel", "Tackle"), P("Jolteon", V, "Tackle")], [P(), P()]); c.p2.active[1].sethp(1); go(c, "move 1 1, move 1 2", "move 1, move 1");
  ok(c.p2.active[1].fainted, "setup: the foe across did not faint"); ok(lost(c.p2.active[0]) > 0, "did not hit the other foe");
});
t("Nerd out: items and abilities told", () => {
  const b = D([P("Mew", "Nerd out"), P()], [P("Mew", "Pressure", "Splash", {item: "Leftovers"}), P("Mew", "Levitate")]);
  for (const s of ["Leftovers", "Pressure", "Levitate"]) ok(text(b).includes(s), s + " not told");
});

// ---------------------------------------------------------------- strong weathers
const STRONG = [["Desolate Land", "desolateland"], ["Seraph's Blaze", "desolateland"], ["Primordial Sea", "primordialsea"], ["Delta Stream", "deltastream"], ["Wither Storm", "witherstorm"], ["Cryonic Glacier", "snowscape"], ["Barren Dunes", "sandstorm"]];
for (const [ab, w] of STRONG) t(ab + ": lasts, blocks, ends when the holder leaves or faints", () => {
  const b = S([P("Mew", ab), P("Mew", V)], P("Ditto", "Limber", ["Splash", "Rain Dance", "Sunny Day", "Sandstorm", "Snowscape"]));
  eq(b.field.weather, w, "weather on entry");
  const other = w === "raindance" || w === "primordialsea" ? "move 3" : "move 2";
  for (const m of [other, "move 3", "move 4", "move 5", "move 1", "move 1"]) { go(b, "move 1", m); eq(b.field.weather, w, "after " + m); }
  go(b, "switch 2"); eq(b.field.weather, "", "after the holder switched out");
  const c = S([P("Magikarp", ab), P()], P("Mew", V, "Tackle")); me(c).sethp(1); go(c); eq(c.field.weather, "", "after the holder fainted");
});
t("strong weathers replace each other", () => {
  for (const [a] of STRONG) for (const [n, w] of STRONG) {
    if (a === n) continue;
    const b = S(P("Mew", a), [P(), P("Mew", n)]); go(b, "move 1", "switch 2"); eq(b.field.weather, w, `${n} coming in over ${a}`);
    ok(b.field.weatherState.duration === 0, `${n} over ${a} has ${b.field.weatherState.duration} turns left`);
  }
});
t("strong weather stays while a second holder is out", () => {
  for (const [a, w] of STRONG) { const b = D([P("Mew", a), P("Mew", a), P()], [P(), P()]); go(b, "switch 3, move 1", "move 1, move 1"); eq(b.field.weather, w, a + " with one holder left"); }
  const c = D([P("Mew", "Desolate Land"), P("Mew", "Seraph's Blaze"), P()], [P(), P()]); go(c, "switch 3, move 1", "move 1, move 1"); eq(c.field.weather, "desolateland", "Desolate Land / Seraph's Blaze");
});
t("an ordinary snow or sand becomes the lasting one", () => {
  for (const [a, b2, w] of [["Snow Warning", "Cryonic Glacier", "snowscape"], ["Sand Stream", "Barren Dunes", "sandstorm"]]) {
    const b = S([P("Mew", a), P("Mew", b2)], P()); go(b, "switch 2"); for (let i = 0; i < 6; i++) go(b); eq(b.field.weather, w, b2 + " after 6 turns");
  }
});
t("Seraph's Blaze: Water fails, Fire x1.5", () => {
  eq(hit(P("Mew", V, "Surf"), P("Mew", "Seraph's Blaze")), 0, "Surf"); near(hit(P("Mew", V, "Flamethrower"), P("Mew", "Seraph's Blaze")) / hit(P("Mew", V, "Flamethrower"), P()), 1.5, "Flamethrower");
});
t("Wither Storm: Ghost loses Ghost weaknesses, heals 1/16", () => {
  const hit = (a, d) => { const b = S(a, d), p = foe(b); go(b); return lost(p) + (p.hasAbility("witherstorm") ? Math.floor(p.maxhp / 16) : 0); };
  near(hit(P("Mew", V, "Shadow Ball"), P("Dusknoir", "Wither Storm")) / hit(P("Mew", V, "Shadow Ball"), P("Dusknoir", V)), 0.5, "Shadow Ball on a Ghost");
  near(hit(P("Mew", V, "Crunch"), P("Dusknoir", "Wither Storm")) / hit(P("Mew", V, "Crunch"), P("Dusknoir", V)), 0.5, "Crunch on a Ghost");
  const b = S(P("Mew", "Wither Storm"), P()); me(b).sethp(100); go(b); eq(me(b).hp, 100 + Math.floor(me(b).maxhp / 16), "HP");
});
t("Cryonic Glacier: freezes after three turns, not Ice, thaws when it ends", () => {
  const b = D([P("Mew", "Cryonic Glacier"), P("Glaceon", V), P()], [P("Charizard", V), P()]);
  const zard = b.p2.active[0], mew = b.p2.active[1], glace = b.p1.active[1];
  go(b, "move 1, move 1", "move 1, move 1"); go(b, "move 1, move 1", "move 1, move 1"); eq(zard.status + mew.status, "", "after two turns");
  go(b, "move 1, move 1", "move 1, move 1"); eq(zard.status, "frz", "Fire type after three turns"); eq(mew.status, "frz", "after three turns"); eq(me(b).status, "frz", "the holder itself"); eq(glace.status, "", "Ice type");
  const holder = me(b); go(b, "switch 3, move 1", "move 1, move 1"); eq(zard.status + mew.status + holder.status, "", "after the glacier ended");
});
t("Cryonic Glacier: replaces another status; safe ones", () => {
  const b = S(P("Glaceon", "Cryonic Glacier"), P()); foe(b).setStatus("par"); b.randomChance = (n, d) => d === 100 && n >= 50; go(b); go(b); go(b); eq(foe(b).status, "frz", "paralysed foe after three turns");
  for (const ab of ["Magma Armor", "Comatose", "Purifying Salt", "Crystal Body", "Egg Armor", "Feather Coat"]) {
    const c = S(P("Glaceon", "Cryonic Glacier"), P("Mew", ab)); for (let i = 0; i < 4; i++) go(c); ok(foe(c).status !== "frz", "frozen with " + ab);
  }
  const d = S(P("Glaceon", "Cryonic Glacier"), P("Mew", V, "Safeguard")); for (let i = 0; i < 4; i++) go(d); eq(foe(d).status, "", "under Safeguard");
});
t("Cryonic Glacier: clock restarts on coming back; thaw by replacement", () => {
  const b = S(P("Glaceon", "Cryonic Glacier"), [P(), P()]); go(b); go(b); go(b, "move 1", "switch 2"); go(b, "move 1", "switch 2"); go(b); eq(foe(b).status, "", "two turns after coming back"); go(b); eq(foe(b).status, "frz", "after three");
  const c = S(P("Glaceon", "Cryonic Glacier"), [P(), P("Mew", "Primordial Sea")]); for (let i = 0; i < 3; i++) go(c); const p = foe(c); eq(p.status, "frz", "frozen"); go(c, "move 1", "switch 2"); eq(p.status, "", "after Primordial Sea replaced the glacier");
});
t("Barren Dunes: 1/10 damage", () => {
  const b = go(S(P("Onix", "Barren Dunes"), P())); eq(lost(foe(b)), Math.floor(foe(b).maxhp / 10), "sand damage");
});
t("Barren Dunes: Rock moves ignore abilities, whoever uses them", () => {
  eq(hit(P("Mew", V, "Power Gem"), P("Mew", "Wonder Guard")), 0, "without the dunes");
  for (const [m, through] of [["Power Gem", true], ["Tackle", false]]) {
    const b = D([P("Mew", V, m), P("Onix", "Barren Dunes")], [P("Gengar", "Wonder Guard"), P()]), w = b.p2.active[0]; go(b, "move 1 1, move 1", "move 1, move 1");
    if (m === "Tackle") eq(lost(w), Math.floor(w.maxhp / 10), "partner's Tackle: only the sand");
  }
  const e = D([P("Mew", V, "Power Gem"), P("Onix", "Barren Dunes")], [P("Mew", "Wonder Guard"), P()]), w = e.p2.active[0]; go(e, "move 1 1, move 1", "move 1, move 1");
  ok(lost(w) > Math.floor(w.maxhp / 10), "partner's Rock move did not go through Wonder Guard");
});

// ---------------------------------------------------------------- official abilities our forms use
t("Phantail / Phantomb: the mask takes the first hit, then 1/8", () => {
  for (const s of ["Phantail", "Phantomb"]) {
    const b = go(S(P(s, "Disguise"), P("Mew", V, "Crunch"))); eq(me(b).species.name, s + "-Unmasked", "form"); eq(lost(me(b)), Math.floor(me(b).maxhp / 8), "damage");
    const c = go(S(P(s, "Disguise"), P("Mew", "Mold Breaker", "Crunch"))); ok(lost(me(c)) > Math.floor(me(c).maxhp / 8), "Mold Breaker");
  }
});
t("Minimonk / Aminimonk: shields down at half HP, status only then", () => {
  for (const s of ["Minimonk", "Aminimonk"]) {
    const b = S(P(s, "Shields Down"), P("Mew", V, ["Will-O-Wisp", "Recover"])); eq(go(b).p1.active[0].status, "", s + " status above half");
    me(b).sethp(Math.floor(me(b).maxhp / 2)); go(b, "move 1", "move 2"); eq(me(b).species.name, s + "-Shields-Down", "form at half HP");
    go(b); eq(me(b).status, "brn", s + " status when down");
  }
});
t("Chillalit: a KO brings the bond form, once, stays", () => {
  const b = S([P("Chillalit", "Battle Bond", "Swift"), P()], [P("Magikarp", V, "Splash", {level: 1}), P()]); go(b); go(b, "", "switch 2"); eq(me(b).species.name, "Chillalit-Battle-bond", "after a KO"); eq(Object.values(me(b).boosts).join(""), "0000000", "stages");
  go(b, "switch 2"); go(b, "switch 2"); eq(me(b).species.name, "Chillalit-Battle-bond", "after switching");
});
t("Gravideity: offence until King's Shield", () => {
  const b = S(P("Gravideity", "Stance Change", ["Tackle", "King's Shield"]), P()); eq(me(b).species.name, "Gravideity", "start");
  go(b, "move 2"); eq(me(b).species.name, "Gravideity-stance-change-defence", "after King's Shield"); go(b); eq(me(b).species.name, "Gravideity", "after an attack");
});

// ---------------------------------------------------------------- species rules: Withstar and Clut
const storm = (b, p, what) => { eq(p.species.name, "Withstar-Wither-Storm", "form after " + what); eq(p.hp, p.maxhp, "HP after " + what); ok(!p.fainted, "fainted"); eq(p.getAbility().name, "Wither Storm", "ability"); eq(b.field.weather, "witherstorm", "weather"); };
const W = (m = "Splash") => P("Withstar", "Channeling", m);
t("Withstar: a hit that would KO", () => { const b = S(W(), P("Mew", V, "Ice Beam")); me(b).sethp(5); go(b); storm(b, me(b), "a hit"); });
t("Withstar: a Toxic tick", () => { const b = S(W(), P()); me(b).setStatus("tox"); me(b).sethp(5); go(b); storm(b, me(b), "Toxic"); });
t("Withstar: a one-hit KO move", () => { const b = S(W(), P("Mew", "No Guard", "Sheer Cold")); go(b); storm(b, me(b), "Sheer Cold"); });
t("Withstar: Perish Song", () => {
  const b = S([W(), P()], [P("Mew", "Soundproof", ["Perish Song", "Splash"]), P()]); go(b); for (let i = 0; i < 3; i++) go(b, "move 1", "move 2"); storm(b, me(b), "Perish Song");
});
t("Withstar: Destiny Bond", () => {
  const b = S([W("Ice Beam"), P()], [P("Magikarp", V, "Destiny Bond", {level: 100}), P()]); foe(b).sethp(1); foe(b).storedStats.spe = 999; foe(b).speed = 999; go(b); storm(b, me(b), "Destiny Bond");
});
t("Withstar: keeps form and storm after switching; then can faint", () => {
  const b = S([W(), P()], P("Mew", V, ["Splash", "Ice Beam", "Sheer Cold"])); me(b).sethp(5); go(b, "move 1", "move 2"); const p = me(b);
  go(b, "switch 2"); eq(b.field.weather, "", "storm ends when it leaves"); go(b, "switch 2"); eq(p.species.name, "Withstar-Wither-Storm", "form"); eq(b.field.weather, "witherstorm", "storm again");
  p.sethp(1); go(b, "move 1", "move 2"); ok(p.fainted, "did not faint the second time");
});
t("Clut: at +6 the deity form", () => {
  const b = S([P("Clut", "Super Simple", ["Swords Dance", "Tackle", "Earthquake"]), P()], P()); go(b); eq(me(b).species.name, "Clut", "at +5"); go(b);
  eq(me(b).species.name, "Clut-Divine-Intervention", "form at +6");
});
t("Clut: only the strongest move, trapped", () => {
  const b = S([P("Clut", "Super Simple", ["Swords Dance", "Tackle", "Earthquake"]), P()], P()); go(b); go(b);
  const r = b.p1.activeRequest.active[0]; eq(r.moves.filter(m => !m.disabled).map(m => m.id).join(), "earthquake", "moves open"); ok(r.trapped, "may switch out");
});

// ================================================================ own moves
const dmg = (m, d = P(), extra) => hit(P("Mew", V, m, extra), d);
t("Rock Hammer: user Speed -1", () => eq(go(S(P("Mew", V, "Rock Hammer"), P())).p1.active[0].boosts.spe, -1, "Speed"));
t("Soul Slash: drains half", () => { const b = S(P("Mew", V, "Soul Slash"), P()); me(b).sethp(50); go(b); near((me(b).hp - 50) / lost(foe(b)), 0.5, "healed share", 0.01); });
t("Hidden Spur: always crits, 10 % toxic", () => { const b = go(S(P("Mew", V, "Hidden Spur"), P("Snorlax", V))); ok(text(b).includes("|-crit|"), "no crit"); eq(dex.moves.get("Hidden Spur").secondaries[0].chance + dex.moves.get("Hidden Spur").secondaries[0].status, "10tox", "secondary"); });
t("Axe Swing: high crit, 30 % Defense -1", () => { const m = dex.moves.get("Axe Swing"); eq(m.critRatio, 2, "crit ratio"); const b = S(P("Mew", V, "Axe Swing"), P()); b.random = (a, c) => c === undefined ? 0 : a; go(b); eq(foe(b).boosts.def, -1, "Defense"); });
t("Gravirel's Curse: super effective on Dark", () => near(dmg("Gravirel's Curse", P("Umbreon", V)) / dmg("Shadow Ball", P("Umbreon", V)), 100 / 80 * 4, "against Shadow Ball", 0.2));
t("Heat Laser Gaze: super effective on Steel", () => near(dmg("Heat Laser Gaze", P("Registeel", V)) / dmg("Flash Cannon", P("Registeel", V)), 70 / 80 * 4, "against Flash Cannon", 0.2));
t("Ice Egg: heals a partner half", () => {
  const b = D([P("Mew", V, "Ice Egg"), P()], [P(), P()]), a = b.p1.active[1]; a.sethp(10); go(b, "move 1 -2, move 1", "move 1, move 1"); eq(a.hp, 10 + Math.floor(a.maxhp / 2), "partner HP");
  ok(dmg("Ice Egg") > 0, "no damage on a foe");
});
t("Poison Hug: toxic, both trapped until one leaves", () => {
  const b = S([P("Mew", V, ["Poison Hug", "Splash"]), P()], [P("Snorlax", "Thick Fat", "Splash"), P()]); go(b);
  eq(foe(b).status, "tox", "status"); ok(b.p1.activeRequest.active[0].trapped, "user may switch"); ok(b.p2.activeRequest.active[0].trapped, "target may switch");
  const c = S([P("Mew", V, "Poison Hug"), P()], [P("Snorlax", V, "Tackle"), P()]); foe(c).sethp(1); go(c); go(c, "", "switch 2"); ok(!c.p1.activeRequest.active[0].trapped, "still trapped after the target fainted");
});
t("GUN!?: only in the changed form, crit, one use", () => {
  const b = go(S(P("Meowthscot", "Second Amendment", "GUN!?"), P())); eq(lost(foe(b)), 0, "fired in the ordinary form");
  const c = S(P("Meowthscot", "Second Amendment", "GUN!?"), P()); me(c).sethp(10); c.eachEvent("Update"); go(c);
  ok(text(c).includes("|-crit|"), "no critical hit"); ok(lost(foe(c)) > 0, "no damage"); eq(dex.moves.get("GUN!?").pp, 1, "PP");
});
t("Boiling Downpour: stronger in rain (x1.5)", () => {
  const f = w => { const b = S(P("Mew", V, "Boiling Downpour"), P()); if (w) b.field.setWeather(w, me(b)); go(b); return lost(foe(b)); };
  near(f("raindance") / f(), 1.5, "rain");
});
t("Cosmic Shield: blocks, special attacker -1 Sp. Atk", () => {
  for (const [m, drop] of [["Swift", -1], ["Tackle", 0], ["Thunder Wave", 0]]) { const b = go(S(P("Mew", V, "Cosmic Shield"), P("Mew", V, m))); eq(lost(me(b)), 0, m + " damage"); eq(me(b).status, "", m + " status"); eq(foe(b).boosts.spa, drop, "attacker Sp. Atk after " + m); }
});
t("Siro Stream: both foes, Tailwind", () => { const b = D([P("Mew", V, "Siro Stream"), P()], [P(), P()]); go(b, "move 1, move 1", "move 1, move 1"); for (const p of b.p2.active) ok(lost(p) > 0, "a foe not hit"); ok(b.p1.sideConditions.tailwind, "no Tailwind"); });
t("Toxic Love: love and toxic on the other gender", () => { const b = go(S(P("Mew", V, "Toxic Love", {gender: "M"}), P("Mew", V, "Splash", {gender: "F"}))); eq(foe(b).status, "tox", "status"); ok(foe(b).volatiles.attract, "not in love"); });
t("Toxic Love: fails like Attract on same or no gender", () => {
  for (const [a, d] of [["M", "M"], ["M", "N"]]) { const x = P("Mew", V, "Toxic Love"), y = P("Mew", V); x[4].gender = a; y[4].gender = d; const b = go(S(x, y)); eq(foe(b).status, "", `status on ${a} -> ${d}`); }
});
t("Inverted Bite of Heaven: through Protect, Substitute, screens", () => {
  for (const m of ["Protect", "Cosmic Shield", "Spin Steal", "King's Shield"]) ok(dmg("Inverted Bite of Heaven", P("Mew", V, m)) > 0, "stopped by " + m);
  const b = S(P("Magikarp", V, ["Inverted Bite of Heaven"]), P("Mew", V, "Substitute")); go(b); ok(lost(foe(b)) > Math.floor(foe(b).maxhp / 4), "Substitute took it");
  const f = side => { const c = S(P("Mew", V, "Inverted Bite of Heaven"), P()); if (side) c.p2.addSideCondition("reflect", foe(c)); go(c); return lost(foe(c)); };
  near(f(true) / f(false), 1, "through Reflect");
});
t("Inverted Bite of Heaven: through Focus Sash, abilities, berries, items", () => {
  const b = S(P("Mew", V, "Inverted Bite of Heaven"), P("Magikarp", V, "Splash", {item: "Focus Sash", level: 5})); const p = foe(b); go(b); ok(p.fainted, "Focus Sash held");
  ok(dmg("Inverted Bite of Heaven", P("Snorlax", "Wonder Guard")) > 0 && dmg("Inverted Bite of Heaven", P("Scizor", "Wonder Guard")) > 0, "Wonder Guard stopped it");
  near(dmg("Inverted Bite of Heaven", P("Snorlax", V, "Splash", {item: "Chople Berry"})) / dmg("Inverted Bite of Heaven", P("Snorlax", V)), 1, "Chople Berry");
  near(dmg("Inverted Bite of Heaven", P("Snorlax", "Fur Coat")) / dmg("Inverted Bite of Heaven", P("Snorlax", V)), 1, "Fur Coat");
});
t("Inverted Bite of Heaven: through Endure and Sturdy", () => {
  for (const [ab, m] of [[V, "Endure"], ["Sturdy", "Splash"]]) { const b = S(P("Mew", V, "Inverted Bite of Heaven"), P("Magikarp", ab, m, {level: 5})); const p = foe(b); go(b); ok(p.fainted, "survived with " + (m === "Endure" ? "Endure" : ab)); }
});
t("Inverted Bite of Heaven: Ghost stays immune", () => eq(dmg("Inverted Bite of Heaven", P("Gengar", V)), 0, "damage"));
t("Flirty Punch: priority, infatuates any gender, not the genderless", () => {
  eq(dex.moves.get("Flirty Punch").priority, 1, "priority");
  const f = g => { const x = P("Mew", V, "Flirty Punch"), y = P("Mew", V); x[4].gender = "M"; y[4].gender = g; const b = S(x, y); b.random = (a, c) => c === undefined ? 0 : a; go(b); return !!foe(b).volatiles.attract; };
  ok(f("F"), "female"); ok(f("M"), "same gender"); ok(!f("N"), "genderless");
});
t("Hades Drive: three hits", () => { const b = go(S(P("Mew", V, "Hades Drive"), P())); ok(text(b).includes("|-hitcount|p2a: Mew|3"), "hit count"); });
t("Hades Gate: both foes, 50 % sleep", () => { const b = D([P("Mew", V, "Hades Gate"), P()], [P(), P()]); b.random = (a, c) => c === undefined ? 0 : a; go(b, "move 1, move 1", "move 1, move 1"); for (const p of b.p2.active) { ok(lost(p) > 0, "not hit"); eq(p.status, "slp", "status"); } eq(dex.moves.get("Hades Gate").secondaries[0].chance, 50, "chance"); });
t("Hiv og Hoi: x1.5 and takes or swaps the item", () => {
  near(dmg("Hiv og Hoi", P("Mew", V, "Splash", {item: "Iron Ball"})) / dmg("Hiv og Hoi"), 1.5, "against an item");
  let b = go(S(P("Mew", V, "Hiv og Hoi"), P("Mew", V, "Splash", {item: "Leftovers"}))); eq(me(b).item, "leftovers", "stolen"); eq(foe(b).item, "", "target");
  b = go(S(P("Mew", V, "Hiv og Hoi", {item: "Iron Ball"}), P("Mew", V, "Splash", {item: "Leftovers"}))); eq(me(b).item + "/" + foe(b).item, "leftovers/ironball", "swap");
  b = go(S(P("Mew", V, "Hiv og Hoi"), P("Mew", "Sticky Hold", "Splash", {item: "Leftovers"}))); eq(foe(b).item, "leftovers", "Sticky Hold");
});
t("Icicle Thrust: not drawn away", () => { const b = D([P("Mew", V, "Icicle Thrust"), P()], [P(), P("Mew", V, "Follow Me")]); go(b, "move 1 1, move 1", "move 1, move 1"); ok(lost(b.p2.active[0]) > 0, "drawn away"); });
t("Wither Shot: both foes, always poisons", () => { const b = D([P("Mew", V, "Wither Shot"), P()], [P(), P()]); go(b, "move 1, move 1", "move 1, move 1"); for (const p of b.p2.active) eq(p.status, "psn", "status"); eq(lost(b.p1.active[1]), 0, "partner"); });
t("Foot Ball: a ball move", () => { eq(dmg("Foot Ball", P("Mew", "Bulletproof")), 0, "Bulletproof"); eq(dex.moves.get("Foot Ball").critRatio, 2, "crit ratio"); });
t("Nuke: everybody else, toxic, user faints, Damp stops it", () => {
  const b = D([P("Mew", V, "Nuke"), P(), P()], [P(), P()]), u = me(b), others = [b.p1.active[1], ...b.p2.active]; go(b, "move 1, move 1", "move 1, move 1"); ok(u.fainted, "user alive");
  for (const p of others) { ok(lost(p) > 0, "not hit"); eq(p.status, "tox", "status of " + p.side.id); }
  const c = go(S([P("Mew", V, "Nuke"), P()], P("Mew", "Damp"))); eq(lost(foe(c)), 0, "damage with Damp"); eq(lost(me(c)), 0, "user with Damp");
});
t("Spin Steal: blocks, contact 1/8 each way, status passes", () => {
  const b = S(P("Mew", V, "Spin Steal"), P("Snorlax", V, "Tackle")); me(b).sethp(100); go(b); eq(me(b).hp, 100 + Math.floor(me(b).maxhp / 8), "user HP"); eq(lost(foe(b)), Math.floor(foe(b).maxhp / 8), "attacker damage");
  eq(go(S(P("Mew", V, "Spin Steal"), P("Mew", V, "Thunder Wave"))).p1.active[0].status, "par", "status move");
});
t("Infinity beam: crit only when moving last", () => {
  const slow = go(S(P("Magikarp", V, "Infinity beam"), P())); ok(text(slow).includes("|-crit|"), "no crit moving last");
  const fast = go(S(P("Mew", V, "Infinity beam"), P("Magikarp", V))); ok(!text(fast).includes("|-crit|"), "crit moving first");
});
t("Type beam: matchups turned until it leaves", () => {
  const b = S(P("Mew", V, ["Type beam", "Shadow Ball", "Splash"]), [P("Snorlax", V), P()]); go(b); const p = foe(b); p.hp = p.maxhp; go(b, "move 2"); ok(lost(p) > 0, "Ghost still cannot hit the Normal target");
  go(b, "move 3", "switch 2"); go(b, "move 3", "switch 2"); p.hp = p.maxhp; go(b, "move 2"); eq(lost(p), 0, "after switching back");
});
t("Type beam: Ground hits a flipped Flying type", () => { const b = S(P("Mew", V, ["Type beam", "Earthquake"]), P("Pidgeot", V)); go(b); foe(b).hp = foe(b).maxhp; go(b, "move 2"); ok(lost(foe(b)) > 0, "Earthquake missed"); });
t("Type beam: a Substitute blocks the change", () => { const b = S(P("Magikarp", V, "Type beam"), P("Mew", V, "Substitute")); go(b); ok(!foe(b).volatiles.typeflip, "flipped behind a Substitute"); });
t("Bugs Ultra: -1 Def, -1 Sp. Def", () => { const b = go(S(P("Mew", V, "Bugs Ultra"), P())); eq(me(b).boosts.def + "," + me(b).boosts.spd, "-1,-1", "stages"); });
t("Sun kissed technique: heals by weather, stages at full HP", () => {
  for (const [w, share] of [["", 1 / 2], ["sunnyday", 2 / 3], ["raindance", 1 / 4]]) { const b = S(P("Mew", V, "Sun kissed technique"), P()); if (w) b.field.setWeather(w, me(b)); me(b).sethp(10); go(b); eq(me(b).hp, 10 + Math.floor(me(b).maxhp * share), "HP in '" + w + "'"); }
  const c = go(S(P("Mew", V, "Sun kissed technique"), P())); eq(["atk", "def", "spe"].map(k => me(c).boosts[k]).join(), "1,1,1", "stages at full HP");
});
t("Sproutage: terrain power, both foes, ends the terrain", () => {
  const b = D([P("Mew", V, "Sproutage"), P()], [P(), P()]); b.field.setTerrain("electricterrain", me(b)); go(b, "move 1 1, move 1", "move 1, move 1"); for (const p of b.p2.active) ok(lost(p) > 0, "a foe not hit"); eq(b.field.terrain, "", "terrain");
  const f = on => { const c = S(P("Mew", V, "Sproutage"), P("Magikarp", V)); if (on) c.field.setTerrain("electricterrain", me(c)); foe(c).maxhp = foe(c).hp = 999; go(c); return lost(foe(c)); };
  near(f(true) / f(false), (50 + 15 * 5) / 50 * 1.3, "power with 5 terrain turns left (x1.3 terrain)", 0.15);
});
t("Southpaw: two hits, only when aimed at", () => {
  let b = go(S(P("Mew", V, "Southpaw"), P("Mew", V, "Tackle"))); ok(text(b).includes("|-hitcount|p2a: Mew|2"), "not two hits");
  b = go(S(P("Mew", V, "Southpaw"), P("Mew", V, "Swords Dance"))); eq(lost(foe(b)), 0, "against a status move on itself");
  b = D([P("Mew", V, "Southpaw"), P()], [P("Mew", V, "Tackle"), P()]); go(b, "move 1 1, move 1", "move 1 2, move 1"); eq(lost(b.p2.active[0]), 0, "when the foe aims at the partner");
});
t("Emerging Uppercut: digs first, a punch, hits a flyer", () => {
  const b = S(P("Mew", V, "Emerging Uppercut"), P("Magikarp", V, "Tackle")); go(b); eq(lost(foe(b)), 0, "turn 1 damage"); eq(lost(me(b)), 0, "hit while underground"); go(b); ok(lost(foe(b)) > 0, "no strike");
  const d = S(P("Magikarp", V, "Emerging Uppercut"), P("Mew", V, ["Splash", "Fly"])); go(d); go(d, "move 1", "move 2"); ok(lost(foe(d)) > 0, "missed a foe in Fly");
  eq(dex.moves.get("Emerging Uppercut").flags.punch, 1, "punch flag");
});
t("Nose scope: a crit does x3", () => { const f = crit => { const b = S(P("Mew", V, "Nose scope"), P()); if (crit) b.randomChance = (n, d) => d !== 100 ? true : n >= 50; go(b); return lost(foe(b)); }; near(f(true) / f(false), 3, "crit", 0.1); });
t("Frostfire Slash: 30 % burn or freeze", () => {
  const got = new Set();
  for (const coin of [true, false]) { const b = S(P("Mew", V, "Frostfire Slash"), P()); b.random = (a, c) => c === undefined ? 0 : a; b.randomChance = (n, d) => d === 100 || (n === 1 && d === 2 && coin); go(b); got.add(foe(b).status); }
  eq([...got].sort().join(), "brn,frz", "statuses"); eq(dex.moves.get("Frostfire Slash").flags.slicing, 1, "slicing");
});
t("Stardust drive: ends ordinary weather, not a strong one", () => {
  const b = S(P("Mew", V, "Stardust drive"), P()); b.field.setWeather("raindance", me(b)); go(b); eq(b.field.weather, "", "rain");
  for (const [a, w] of STRONG) { const c = go(S(P("Mew", V, "Stardust drive"), P("Mew", a))); eq(c.field.weather, w, a); }
});
t("Root Storm: both foes, x2 in Grassy Terrain", () => {
  const b = D([P("Mew", V, "Root Storm"), P()], [P(), P()]); go(b, "move 1, move 1", "move 1, move 1"); for (const p of b.p2.active) ok(lost(p) > 0, "a foe not hit");
  const f = on => { const c = S(P("Mew", V, "Root Storm"), P()); if (on) c.field.setTerrain("grassyterrain", me(c)); const p = foe(c); go(c); return lost(p) + (on ? Math.floor(p.maxhp / 16) : 0); };
  near(f(true) / f(false), 2.6, "Grassy Terrain (x2 and the terrain's x1.3)", 0.1);
});
t("Dust Devil: never misses in sand, both foes", () => {
  const f = w => { const b = S(P("Mew", V, "Dust Devil"), P()); b.randomChance = () => false; if (w) b.field.setWeather(w, me(b)); go(b); return lost(foe(b)); };
  ok(f("sandstorm") > 0, "missed in sand"); eq(f(), 0, "control miss");
  ok(lost(go(S(P("Mew", V, "Dust Devil"), P("Mew", "Barren Dunes"))).p2.active[0]) > 0, "Barren Dunes");
});
t("Cigar Puff / Operatic blow", () => { for (const [m, pr] of [["Cigar Puff", 0], ["Operatic blow", 1]]) { const x = dex.moves.get(m); eq(x.priority, pr, m + " priority"); const b = S(P("Mew", V, m), P()); b.random = (a, c) => c === undefined ? 0 : a; go(b); eq(foe(b).status, "brn", m + " burn"); ok(!x.flags.sound, "sound"); } });
t("Mountain Downpour: rain x1.5, rest", () => {
  const f = w => { const b = S(P("Mew", V, "Mountain Downpour"), P()); if (w) b.field.setWeather(w, me(b)); go(b); return [lost(foe(b)), !!me(b).volatiles.mustrecharge]; };
  near(f("raindance")[0] / f()[0], 1.5, "rain"); ok(f()[1], "no rest");
});
t("Pixie Rush: x2 on Misty Terrain", () => {
  const f = (on, ab) => { const b = S(P("Mew", V, "Pixie Rush"), P("Mew", ab || V)); if (on) b.field.setTerrain("mistyterrain", me(b)); go(b); return lost(foe(b)); };
  near(f(true) / f(false), 2, "grounded target"); near(f(true, "Levitate") / f(false, "Levitate"), 1, "floating target");
});
t("Solar decree: flies first, x1.5 in sun, cannot miss", () => {
  const f = w => { const b = S(P("Mew", V, "Solar decree"), P()); if (w) b.field.setWeather(w, me(b)); go(b); eq(lost(foe(b)), 0, "turn 1"); b.randomChance = () => false; go(b); return lost(foe(b)); };
  near(f("sunnyday") / f(), 1.5, "sun"); ok(f() > 0, "missed");
});
t("Equinor: by weather", () => {
  let b = S(P("Mew", V, "Equinor"), P()); b.field.setWeather("sunnyday", me(b)); go(b); ok(text(b).includes("|-hitcount|p2a: Mew|2"), "sun: not two hits");
  b = S(P("Mew", V, "Equinor"), P()); b.field.setWeather("raindance", me(b)); go(b); ok(text(b).includes("|-hitcount|p2a: Mew|3"), "rain: not three hits");
  b = go(S(P("Mew", V, "Equinor"), P())); ok(["raindance", "sunnyday"].includes(b.field.weather), "no rain or sun"); eq(lost(foe(b)), 0, "damage in clear weather");
});
t("Dribble: +1 Atk, Sp. Atk, Speed", () => { const b = go(S(P("Mew", V, "Dribble"), P())); eq(["atk", "spa", "spe"].map(k => me(b).boosts[k]).join(), "1,1,1", "stages"); });
t("Herald of the Apocalypse: own stages go over as drops", () => {
  const b = S(P("Mew", V, ["Herald of the Apocalypse", "Shell Smash"]), P()); go(b, "move 2"); go(b); eq(["atk", "def", "spe"].map(k => foe(b).boosts[k]).join(), "-2,-1,-2", "foe"); eq(["atk", "def", "spe"].map(k => me(b).boosts[k]).join(), "0,0,0", "user");
  const c = go(S(P("Mew", V, "Herald of the Apocalypse"), P())); ok(text(c).includes("|-fail|"), "did not fail without stages");
});

// ================================================================ run
let fails = 0, n = 0;
const only = process.argv[2];
for (const [name, fn] of tests) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
  n++;
  try { fn(); } catch (e) { fails++; console.log("FAIL", name, "--", e.message.split("\n")[0], process.env.STACK ? e.stack : ""); }
}
console.log(`${n - fails} of ${n} scenarios pass`);
process.exit(fails ? 1 : 0);
