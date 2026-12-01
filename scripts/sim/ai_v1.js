"use strict";
// A heuristic battle AI for the balance simulations (30 Nov 2026). It reads the battle directly (both sides use the same
// AI, so knowing everything is fair to both) and works out the damage of every move with Showdown's own damage code, so it
// understands our new Pokemon, moves and abilities as well as the official ones - unlike AIs trained on official Pokemon by
// name. Each turn: the attack that takes the biggest share of the foe's HP (a knock-out counts extra; spread moves hit
// both foes and an ally is not hit on purpose), status and setup moves when they make sense, and switching out of a
// clearly lost match-up. Singles and doubles.
const {PRNG} = require("pokemon-showdown");

const ABSORB = {waterabsorb: "Water", stormdrain: "Water", dryskin: "Water", voltabsorb: "Electric", lightningrod: "Electric", motordrive: "Electric",
  sapsipper: "Grass", flashfire: "Fire", wellbakedbody: "Fire", eartheater: "Ground",
  auroradancer: "Ice", radiationeater: "Poison", rocketscience: "Fire", seaghostemperor: "Water", windmaster: "Flying"};
const HAZARDS = new Set(["stealthrock", "spikes", "toxicspikes", "stickyweb"]);
const SCREENS = new Set(["reflect", "lightscreen", "auroraveil"]);
const NEEDS_TARGET = new Set(["normal", "any", "adjacentFoe"]);
// moves that only work in a certain situation (Showdown's damage code does not check that)
const FAILS_UNLESS = {
  lastresort: me => me.moveSlots.every(s => s.id === "lastresort" || me.moveThisTurn === s.id || s.used),
  dreameater: (me, foes) => foes.some(f => f.status === "slp"),
  snore: me => me.status === "slp", sleeptalk: me => me.status === "slp",
  belch: me => !!me.ateBerry, poltergeist: (me, foes) => foes.some(f => f.item),
  gun: me => me.hp <= me.maxhp / 2 && !me.m.usedGun,
  focuspunch: () => false,
};

// share of the target's current HP the move takes (0..1+), with Showdown's damage code on a copy of the random numbers
function damageShare(battle, attacker, target, moveId) {
  if (!target || target.fainted) return 0;
  const move = battle.dex.getActiveMove(moveId);
  if (move.category === "Status") return 0;
  const ab = target.getAbility().id;
  if (ABSORB[ab] === move.type && !move.ignoreAbility) return 0;
  const saved = battle.prng;
  battle.prng = saved.clone();
  let dmg;
  try { dmg = battle.actions.getDamage(attacker, target, move, true); } catch (e) { dmg = 0; }
  battle.prng = saved;
  if (!dmg) return 0;
  if (ab === "wonderguard" && target.runEffectiveness(move) <= 0) return 0;
  let hits = 1;
  if (Array.isArray(move.multihit)) hits = move.multihit[1] >= 5 ? 3 : move.multihit[0];
  else if (move.multihit) hits = move.multihit;
  const acc = move.accuracy === true ? 1 : move.accuracy / 100;
  return Math.min(1.5, dmg * hits / Math.max(1, target.hp)) * acc;
}

// the move an active Pokemon is locked into (a Choice item or Gorilla Tactics, Encore), or null. Fixed 1 Dec 2026: before,
// the bot judged a locked Pokemon by its best move, so it never switched out of a locked move that did nothing (Arvind
// saw Choice Scarf lose to every other item in the battle test of items).
function lockedMove(p) {
  const v = p && p.isActive && p.volatiles;
  if (!v) return null;
  if (v.choicelock && v.choicelock.move) return v.choicelock.move;
  if (v.encore && v.encore.move) return v.encore.move;
  return null;
}

function bestShare(battle, attacker, target) {
  const lock = lockedMove(attacker);
  let best = 0;
  for (const s of attacker.moveSlots) if (!lock || s.id === lock) best = Math.max(best, damageShare(battle, attacker, target, s.id));
  return best;
}

// how well `mine` does against `foe`: what it takes from the foe minus what the foe takes from it (speed decides who acts first)
function matchup(battle, mine, foe) {
  if (!foe || foe.fainted) return 0;
  const give = bestShare(battle, mine, foe), take = bestShare(battle, foe, mine);
  const faster = mine.getStat("spe") >= foe.getStat("spe");
  return (faster ? 1.15 : 1) * give - (faster ? 1 : 1.15) * take;
}

function statusScore(battle, me, move, foes, side, doubles) {
  const target = foes[0];
  const hpShare = me.hp / me.maxhp;
  const danger = Math.max(0, ...foes.map(f => bestShare(battle, f, me)));
  if (move.id === "protect" || move.id === "detect" || move.stallingMove) return doubles ? 0.18 : 0.04;
  if (move.boosts && move.target === "self" && Object.values(move.boosts).some(v => v > 0)) {
    const already = Object.entries(move.boosts).some(([k, v]) => v > 0 && me.boosts[k] >= 2);
    return !already && hpShare > 0.6 && danger < 0.45 ? 0.62 : 0.05;
  }
  if (move.heal || ["rest", "wish", "strengthsap", "painsplit", "roost", "recover", "slackoff", "softboiled", "synthesis", "moonlight", "morningsun", "shoreup"].includes(move.id))
    return hpShare < 0.5 ? 0.7 : hpShare < 0.7 ? 0.25 : 0.02;
  if (move.sideCondition && HAZARDS.has(move.id)) {
    const foeSide = side.foe;
    return !foeSide.sideConditions[move.id] && foeSide.pokemonLeft >= 3 ? 0.5 : 0.02;
  }
  if (move.sideCondition && SCREENS.has(move.id)) return !side.sideConditions[move.id] ? 0.4 : 0.02;
  if (move.id === "tailwind") return !side.sideConditions.tailwind ? (doubles ? 0.55 : 0.3) : 0.02;
  if (move.id === "trickroom") {
    const slow = side.active.filter(p => p && !p.fainted).every(p => foes.every(f => p.getStat("spe") < f.getStat("spe")));
    return !battle.field.pseudoWeather.trickroom && slow ? 0.6 : 0.02;
  }
  if (move.status && target && !target.status) {
    if (!target.runStatusImmunity(move.status) || (move.status === "par" && target.hasType("Electric")) || (move.id === "willowisp" && target.hasType("Fire"))) return 0;
    if (move.status === "slp") return 0.6;
    if (move.status === "par") return target.getStat("spe") > me.getStat("spe") ? 0.5 : 0.3;
    if (move.status === "brn") return target.storedStats.atk > target.storedStats.spa ? 0.5 : 0.25;
    return 0.42;
  }
  if (move.weather) return battle.field.weather !== move.weather ? 0.3 : 0.01;
  if (move.terrain) return battle.field.terrain !== move.terrain ? 0.3 : 0.01;
  if (move.volatileStatus === "taunt" || move.id === "encore") return 0.15;
  if (move.volatileStatus === "followme" || move.volatileStatus === "ragepowder") return doubles ? 0.3 : 0;
  return 0.08;
}

// one active Pokemon's best action: {score, choice}
function bestMove(battle, side, slot, reqActive, doubles, rng, planned) {
  const me = side.active[slot];
  const foes = side.foe.active.filter(f => f && !f.fainted);
  const ally = doubles ? side.active[1 - slot] : null;
  let best = {score: -1, choice: "move 1"};
  reqActive.moves.forEach((m, i) => {
    if (m.disabled || (m.pp !== undefined && m.pp <= 0 && m.id !== "struggle")) return;
    const move = battle.dex.getActiveMove(m.id);
    const consider = (score, target, share) => {
      score += rng() * 0.03;                       // a little variety
      if (score > best.score) best = {score, choice: "move " + (i + 1) + (target ? " " + target : ""), target, share: share || 0};
    };
    if (move.category === "Status") { consider(statusScore(battle, me, move, foes, side, doubles)); return; }
    if (move.id === "fakeout" && me.activeMoveActions > 0) return;
    if (FAILS_UNLESS[move.id] && !FAILS_UNLESS[move.id](me, foes, side)) return;
    const prio = move.priority > 0;
    const value = (f, share) => share >= 1 ? 1 + (prio && f.getStat("spe") > me.getStat("spe") ? 0.6 : 0.3) : share;
    if (!doubles) {
      const f = foes[0];
      let v = value(f, damageShare(battle, me, f, m.id));
      if (move.id === "fakeout") v += 0.4;
      consider(v);
      return;
    }
    if (NEEDS_TARGET.has(move.target)) {
      side.foe.active.forEach((f, j) => {
        if (!f || f.fainted) return;
        // what the partner already does to this foe this turn: no overkill, finishing it off counts as a knock-out
        const left = Math.max(0, 1 - (planned[j] || 0)), share = damageShare(battle, me, f, m.id);
        let v = left <= 0 ? 0.05 * share : share >= left ? 1 + (prio && f.getStat("spe") > me.getStat("spe") ? 0.6 : 0.3) : share;
        if (move.id === "fakeout") v += 0.4;
        consider(v, j + 1, share);
      });
    } else {                                       // spread move: both foes (x0.75), and the ally when it is hit too
      let v = foes.reduce((a, f) => a + value(f, damageShare(battle, me, f, m.id) * (foes.length > 1 ? 0.75 : 1)), 0);
      if (move.target === "allAdjacent" && ally && !ally.fainted) {      // hitting the partner costs more than hitting a foe gives
        const own = damageShare(battle, me, ally, m.id) * 0.75;
        v -= 2 * Math.min(1, own) + (own >= 1 ? 1 : 0);
      }
      consider(v);
    }
  });
  return best;
}

function pickSwitch(battle, side, taken) {
  const foes = side.foe.active.filter(f => f && !f.fainted);
  let best = null, bestScore = -Infinity;
  side.pokemon.forEach((p, i) => {
    if (p.isActive || p.fainted || taken.has(i)) return;
    const s = foes.reduce((a, f) => a + matchup(battle, p, f), 0);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  return best === null ? null : {index: best, score: bestScore};
}

function decide(battle, side, rng) {
  const req = side.activeRequest;
  if (!req || req.wait) return null;
  const doubles = battle.gameType === "doubles";
  const taken = new Set(), parts = [];
  if (req.forceSwitch) {
    req.forceSwitch.forEach((need, slot) => {
      if (!need) { parts.push("pass"); return; }
      const s = pickSwitch(battle, side, taken);
      if (!s) { parts.push("pass"); return; }
      taken.add(s.index);
      parts.push("switch " + (s.index + 1));
    });
    return parts.join(", ");
  }
  const planned = [0, 0];
  req.active.forEach((ra, slot) => {
    const me = side.active[slot];
    if (!me || me.fainted) { parts.push("pass"); return; }
    const mv = bestMove(battle, side, slot, ra, doubles, rng, planned);
    if (mv.target) planned[mv.target - 1] += mv.share;
    // locked into a move that does (almost) nothing: switch out when it can
    if (lockedMove(me) && mv.score < 0.12 && !ra.trapped && !ra.maybeTrapped) {
      const s = pickSwitch(battle, side, taken);
      if (s) { taken.add(s.index); parts.push("switch " + (s.index + 1)); return; }
    }
    // switch out of a clearly lost match-up (not when trapped), now and then, to a clearly better Pokemon
    if (!ra.trapped && !ra.maybeTrapped && rng() < 0.75) {
      const foes = side.foe.active.filter(f => f && !f.fainted);
      const now = foes.reduce((a, f) => a + matchup(battle, me, f), 0);
      if (now < -0.45 && mv.score < 0.35) {
        const s = pickSwitch(battle, side, taken);
        if (s && s.score > now + 0.6) {
          const hit = Math.max(0, ...foes.map(f => bestShare(battle, f, side.pokemon[s.index])));
          if (hit < 0.5) { taken.add(s.index); parts.push("switch " + (s.index + 1)); return; }
        }
      }
    }
    parts.push(mv.choice);
  });
  return parts.join(", ");
}

module.exports = {decide};
