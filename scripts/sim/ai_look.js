"use strict";
// v3 battle AI with one turn of look-ahead (30 Nov 2026 night). For every choice it has (each move, each switch) it copies
// the battle (Battle.fromJSON, ~0.6 ms), plays the turn against what the foe would most likely do (the v1 heuristic's pick)
// with Showdown's own engine, lets both sides answer what that turn left (a faint, a forced switch) the heuristic way, and
// scores the position after it: HP left, Pokemon left, stat stages, hazards and screens. Damage rolls, crits, secondary
// effects, abilities and items all come from the engine, so our own moves and abilities count exactly as written in the mod.
// Singles only; doubles uses ai.js (v2) until a doubles version exists. Both are measured with abtest.js before use.
const {Battle, PRNG} = require("pokemon-showdown");
const heuristic = require("./ai_v1.js").decide;
const doublesAi = require("./ai.js").decide;

const STAGE = {atk: 0.07, spa: 0.07, spe: 0.06, def: 0.04, spd: 0.04, accuracy: 0.02, evasion: 0.03};
function sideValue(side) {
  let v = 0;
  for (const p of side.pokemon) {
    if (p.fainted || p.hp <= 0) continue;
    v += 0.45 + 0.55 * p.hp / p.maxhp;
    if (p.status) v -= p.status === "slp" || p.status === "frz" ? 0.15 : p.status === "tox" ? 0.12 : 0.08;
  }
  for (const p of side.active) {
    if (!p || p.fainted) continue;
    for (const [k, w] of Object.entries(STAGE)) v += w * Math.max(-4, Math.min(4, p.boosts[k] || 0));
  }
  const sc = side.sideConditions;                         // hazards the foe laid here count against this side
  if (sc.stealthrock) v -= 0.12;
  if (sc.spikes) v -= 0.06 * (sc.spikes.layers || 1);
  if (sc.toxicspikes) v -= 0.06;
  if (sc.stickyweb) v -= 0.05;
  if (sc.reflect || sc.lightscreen || sc.auroraveil) v += 0.08;
  if (sc.tailwind) v += 0.06;
  return v;
}
const score = (battle, sideId) => {
  const me = battle.sides.find(s => s.id === sideId), foe = me.foe;
  if (battle.ended) return battle.winner === me.name ? 100 : battle.winner === foe.name ? -100 : 0;
  return sideValue(me) - sideValue(foe);
};

// play the copy on until both sides choose moves again (or it ends), answering forced switches with the heuristic
function settle(c, rng) {
  let guard = 0;
  while (!c.ended && guard++ < 12) {
    const pending = c.sides.filter(s => s.requestState && !s.isChoiceDone());
    if (!pending.length) break;
    if (pending.every(s => s.requestState === "move")) break;
    for (const s of pending) {
      let ch = null;
      try { ch = heuristic(c, s, rng); } catch (e) { ch = null; }
      if (ch === null || !c.choose(s.id, ch)) c.choose(s.id, "default");
    }
  }
}

function options(side) {
  const req = side.activeRequest, out = [];
  if (!req || req.wait) return out;
  if (req.forceSwitch) {
    side.pokemon.forEach((p, i) => { if (!p.isActive && !p.fainted) out.push("switch " + (i + 1)); });
    return out;
  }
  const ra = req.active[0];
  ra.moves.forEach((m, i) => { if (!m.disabled && !(m.pp !== undefined && m.pp <= 0 && m.id !== "struggle")) out.push("move " + (i + 1)); });
  if (!ra.trapped && !ra.maybeTrapped) side.pokemon.forEach((p, i) => { if (!p.isActive && !p.fainted) out.push("switch " + (i + 1)); });
  return out;
}

function decide(battle, side, rng) {
  if (battle.gameType === "doubles") return doublesAi(battle, side, rng);
  const opts = options(side);
  if (opts.length <= 1) return opts.length ? opts[0] : heuristic(battle, side, rng);
  const foe = side.foe;
  // what the foe will most likely do this turn (it chooses at the same time, so it cannot react to us)
  let reply = null;
  if (foe.requestState && !foe.isChoiceDone()) { try { reply = heuristic(battle, foe, rng); } catch (e) { reply = null; } }
  let json;
  try { json = JSON.stringify(battle); } catch (e) { return heuristic(battle, side, rng); }
  // the copies get fresh random numbers (the same for every choice, so they are compared fairly): the AI must not see the real
  // battle's coming crits and misses
  const seed = [0, 0, 0, 0].map(() => Math.floor(rng() * 65536));
  let best = null, bestScore = -Infinity;
  for (const o of opts) {
    let v;
    try {
      const c = Battle.fromJSON(json);
      c.prng = new PRNG(seed.slice());
      const me = c.sides.find(s => s.id === side.id), them = me.foe;
      if (!c.choose(me.id, o)) continue;
      if (them.requestState && !them.isChoiceDone() && (reply === null || !c.choose(them.id, reply))) c.choose(them.id, "default");
      settle(c, rng);
      v = score(c, side.id) + rng() * 0.01;
    } catch (e) { continue; }
    if (v > bestScore) { bestScore = v; best = o; }
  }
  return best || heuristic(battle, side, rng);
}

module.exports = {decide};
