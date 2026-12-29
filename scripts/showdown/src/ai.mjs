// The computer player: the heuristic one of the balance simulations (scripts/sim/ai_v1.js), made fair for a person to play
// against. It works out the damage of its own moves with the simulator's code, so it understands our Pokemon, moves and
// abilities. Of the other side it only uses what it has seen: moves that were used, and otherwise a plain guess (an attack
// of 80 power of each of its types). It never sees what you choose. In a single battle it counts the race: who knocks out whom
// first, now and after a switch. "easy" = it often takes a worse move and never switches by itself.
const HAZARDS = new Set(["stealthrock", "spikes", "toxicspikes", "stickyweb"]), SCREENS = new Set(["reflect", "lightscreen", "auroraveil"]);
const NEEDS_TARGET = new Set(["normal", "any", "adjacentFoe"]);
const HEALS = ["rest", "wish", "strengthsap", "painsplit", "roost", "recover", "slackoff", "softboiled", "synthesis", "moonlight", "morningsun", "shoreup", "milkdrink", "sunkissedtechnique"];
const FAILS_UNLESS = {
  lastresort: me => me.moveSlots.every(s => s.id === "lastresort" || s.used), dreameater: (me, foes) => foes.some(f => f.status === "slp"),
  snore: me => me.status === "slp", sleeptalk: me => me.status === "slp", belch: me => !!me.ateBerry, poltergeist: (me, foes) => foes.some(f => f.item),
  gun: me => /Second/.test(me.species.name), focuspunch: () => false, burnup: me => me.hasType("Fire"), doubleshock: me => me.hasType("Electric"),
  steelroller: (me, foes, b) => !!b.field.terrain, firstimpression: me => me.activeMoveActions < 1, fakeout: me => me.activeMoveActions < 1,
  darkvoid: () => false, teleport: () => false, suckerpunch: () => true, metalburst: () => false, counter: () => false, mirrorcoat: () => false,
};

// share of the target's present HP a move takes (0..1.5), with the simulator's own sums on a copy of its random numbers
function share(battle, attacker, target, move) {
  if (!target || target.fainted) return 0;
  if (typeof move === "string") move = battle.dex.getActiveMove(move);
  if (move.category === "Status") return 0;
  const prng = battle.prng, logAt = battle.log.length, active = [battle.activePokemon, battle.activeMove, battle.activeTarget], roll = battle.randomizer;
  battle.prng = prng.clone(); battle.randomizer = d => Math.floor(d * 0.92);           // the middle roll, no lucky critical hit
  if (!move.willCrit) move.willCrit = false;
  let dmg = 0;
  try {
    battle.setActiveMove(move, attacker, target);
    battle.singleEvent("ModifyType", move, null, attacker, target, move, move);
    battle.runEvent("ModifyType", attacker, target, move, move);
    if (target.isActive && battle.runEvent("TryHit", target, attacker, move) === null) dmg = 0; else dmg = battle.actions.getDamage(attacker, target, move, true);
  } catch (e) { dmg = 0; }
  battle.prng = prng; battle.randomizer = roll; battle.log.length = logAt; [battle.activePokemon, battle.activeMove, battle.activeTarget] = active;
  if (!dmg || typeof dmg !== "number") return 0;
  if (target.ability === "wonderguard" && target.runEffectiveness(move) <= 0 && !move.ignoreAbility) return 0;
  const hits = Array.isArray(move.multihit) ? (move.multihit[1] >= 5 ? 3 : move.multihit[0]) : move.multihit || 1;
  return Math.min(1.5, dmg * hits / Math.max(1, target.hp)) * (move.accuracy === true ? 1 : move.accuracy / 100);
}
const guess = (battle, type, physical) => Object.assign(battle.dex.getActiveMove(physical ? "strength" : "swift"), {type, basePower: 80, accuracy: true, secondaries: null});
const locked = p => { const v = p && p.isActive && p.volatiles; return v ? (v.choicelock && v.choicelock.move) || (v.encore && v.encore.move) || null : null; };
const mine = (battle, me, foe) => { const lock = locked(me); return Math.max(0, ...me.moveSlots.filter(s => (!lock || s.id === lock) && s.pp > 0).map(s => share(battle, me, foe, s.id))); };
function theirs(battle, foe, me) {                                      // what the foe may do to me, from what was seen
  const lock = locked(foe), seen = foe.moveSlots.filter(s => s.used && (!lock || s.id === lock)).map(s => s.id), physical = foe.species.baseStats.atk >= foe.species.baseStats.spa;
  const list = seen.map(m => share(battle, foe, me, m));
  if (!lock && seen.length < 4) for (const t of foe.getTypes()) list.push(share(battle, foe, me, guess(battle, t, physical)));
  return Math.max(0, ...list);
}
function matchup(battle, me, foe) {
  if (!foe || foe.fainted) return 0;
  const faster = me.getStat("spe") >= foe.getStat("spe");
  return (faster ? 1.15 : 1) * mine(battle, me, foe) - (faster ? 1 : 1.15) * theirs(battle, foe, me);
}

function statusScore(battle, me, move, foes, side, doubles) {
  const target = foes[0], left = me.hp / me.maxhp, danger = Math.max(0, ...foes.map(f => theirs(battle, f, me)));
  if (move.stallingMove) return me.volatiles["stall"] ? 0.01 : doubles ? 0.2 : foes.some(f => ["tox", "psn", "brn"].includes(f.status)) ? 0.35 : 0.05;
  if (move.boosts && move.target === "self" && Object.values(move.boosts).some(v => v > 0) || move.id === "sunkissedtechnique" && left === 1)
    return !Object.entries(move.boosts || {}).some(([k, v]) => v > 0 && me.boosts[k] >= 2) && left > 0.6 && danger < 0.45 ? 0.62 : 0.05;
  if (move.heal || HEALS.includes(move.id)) return left < 0.5 ? (danger < 0.9 ? 0.75 : 0.3) : left < 0.7 ? 0.25 : 0.02;
  if (HAZARDS.has(move.id)) return !side.foe.sideConditions[move.id] && side.foe.pokemonLeft >= 3 ? 0.5 : 0.02;
  if (SCREENS.has(move.id)) return !side.sideConditions[move.id] && (move.id !== "auroraveil" || ["snowscape", "hail"].includes(battle.field.weather)) ? 0.4 : 0.02;
  if (move.id === "tailwind") return !side.sideConditions.tailwind ? (doubles ? 0.55 : 0.3) : 0.02;
  if (move.id === "trickroom") return !battle.field.pseudoWeather.trickroom && side.active.filter(p => p && !p.fainted).every(p => foes.every(f => p.getStat("spe") < f.getStat("spe"))) ? 0.6 : 0.02;
  const status = move.status || (move.id === "toxiclove" ? "tox" : "");
  if (status && target) {
    if (target.status || target.volatiles["substitute"] || !target.runStatusImmunity(status) || !target.runImmunity(move)) return 0;
    return {slp: 0.6, par: target.getStat("spe") > me.getStat("spe") ? 0.5 : 0.3, brn: target.storedStats.atk > target.storedStats.spa ? 0.5 : 0.25}[status] || 0.42;
  }
  if (move.volatileStatus === "leechseed") return target && !target.hasType("Grass") && !target.volatiles["leechseed"] ? 0.4 : 0;
  if (move.volatileStatus === "substitute") return left > 0.6 && danger < 0.4 && !me.volatiles["substitute"] ? 0.35 : 0.02;
  if (move.weather || move.id === "equinor") return battle.field.weather !== String(move.weather || "").toLowerCase() ? 0.3 : 0.01;
  if (move.terrain) return battle.field.terrain !== move.terrain ? 0.3 : 0.01;
  if (["taunt", "encore", "yawn"].includes(move.id)) return target && !target.volatiles[move.id] ? 0.25 : 0;
  if (["followme", "ragepowder"].includes(move.id)) return doubles ? 0.3 : 0;
  if (move.id === "helpinghand") return doubles ? 0.2 : 0;
  return 0.08;
}
function bestMove(battle, side, slot, active, doubles, rnd, planned, noise) {
  const me = side.active[slot], foes = side.foe.active.filter(f => f && !f.fainted), ally = doubles ? side.active[1 - slot] : null;
  let best = {score: -Infinity, choice: "move 1"};
  active.moves.forEach((m, i) => {
    if (m.disabled || (m.pp !== undefined && m.pp <= 0)) return;
    const move = battle.dex.moves.get(m.id), needs = doubles && m.target !== undefined && NEEDS_TARGET.has(m.target);
    const consider = (score, target, part) => { score += rnd() * noise; if (score > best.score) best = {score, choice: `move ${i + 1}${target ? " " + target : ""}`, target, share: part || 0}; };
    const first = Math.max(1, side.foe.active.findIndex(f => f && !f.fainted) + 1);
    if (move.category === "Status") { const partner = ["helpinghand", "healpulse", "coaching", "decorate"].includes(move.id); if (partner && !(ally && !ally.fainted)) return; consider(statusScore(battle, me, move, foes, side, doubles), needs ? (partner ? -(2 - slot) : first) : 0); return; }
    if (FAILS_UNLESS[move.id] && !FAILS_UNLESS[move.id](me, foes, battle)) { consider(0.01, needs ? first : 0); return; }
    const quick = move.priority > 0, value = (f, v) => v >= 1 ? 1 + (quick && f.getStat("spe") > me.getStat("spe") ? 0.6 : 0.3) : v, extra = move.id === "fakeout" ? 0.4 : 0;
    if (!doubles) { consider(value(foes[0] || me, share(battle, me, foes[0], m.id)) + extra); return; }
    if (needs) { side.foe.active.forEach((f, j) => { if (!f || f.fainted) return;
        const left = Math.max(0, 1 - (planned[j] || 0)), part = share(battle, me, f, m.id);
        consider((left <= 0 ? 0.05 * part : part >= left ? value(f, 1) : part) + extra, j + 1, part); });
    } else {
      let v = foes.reduce((a, f) => a + value(f, share(battle, me, f, m.id) * (foes.length > 1 ? 0.75 : 1)), 0);
      if (move.target === "allAdjacent" && ally && !ally.fainted) { const own = share(battle, me, ally, m.id) * 0.75; v -= 2 * Math.min(1, own) + (own >= 1 ? 1 : 0); }
      consider(v);
    }
  });
  return best;
}
function pickSwitch(battle, side, taken) {
  const foes = side.foe.active.filter(f => f && !f.fainted);
  let best = null;
  side.pokemon.forEach((p, i) => { if (p.isActive || p.fainted || taken.has(i)) return; const score = foes.reduce((a, f) => a + matchup(battle, p, f), 0); if (!best || score > best.score) best = {index: i, score}; });
  return best;
}
/** The first four for a doubles battle, or who leads: the best against what the other side shows in the preview. */
function preview(battle, side, n, rnd) {
  const foes = side.foe.pokemon, score = side.pokemon.map((p, i) => ({i: i + 1, v: foes.reduce((a, f) => a + mine(battle, p, f) - theirs(battle, f, p), 0) / foes.length + rnd() * 0.15})).sort((a, b) => b.v - a.v).map(x => x.i);
  return "team " + (n ? score.slice(0, n) : [score[0], ...side.pokemon.map((p, i) => i + 1).filter(i => i !== score[0])]).join("");
}

/** Turns until the target is down when it loses "part" of its present HP a turn. */
const turns = part => part <= 0.02 ? 99 : Math.ceil(1 / part - 0.04);
/** A single battle: the race against the foe that is out. Returns a choice, or "" when the plain scoring should decide. */
function race(battle, side, active, rnd) {
  const me = side.active[0], foe = side.foe.active[0], free = !active.trapped && !active.maybeTrapped;
  if (!foe || foe.fainted) return "";
  const usable = active.moves.map((m, i) => ({m, i, mv: battle.dex.moves.get(m.id)})).filter(x => !x.m.disabled && !(x.m.pp !== undefined && x.m.pp <= 0));
  if (!usable.length) return "";
  const fast = me.getStat("spe") * (battle.field.pseudoWeather.trickroom ? -1 : 1) > foe.getStat("spe") * (battle.field.pseudoWeather.trickroom ? -1 : 1), take = theirs(battle, foe, me);
  const hits = usable.filter(x => x.mv.category !== "Status" && !(FAILS_UNLESS[x.m.id] && !FAILS_UNLESS[x.m.id](me, [foe], battle))).map(x => ({...x, part: share(battle, me, foe, x.m.id), quick: x.mv.priority > 0})).sort((a, b) => b.part - a.part);
  const best = hits[0], mineT = best ? turns(best.part) : 99, foeT = turns(take), go = x => "move " + (x.i + 1);
  const status = id => usable.find(x => x.m.id === id);
  if (best && best.part >= 1) {                                         // it falls now: the surest move that does it, a quick one when the foe is faster
    const sure = hits.filter(x => x.part >= 0.97), quick = sure.find(x => x.quick);
    if (!fast && foeT === 1 && quick) return go(quick);
    if (fast || foeT > 1) return go(sure.sort((a, b) => (b.mv.accuracy === true ? 101 : b.mv.accuracy) - (a.mv.accuracy === true ? 101 : a.mv.accuracy) || (a.mv.self || a.mv.recoil ? 1 : 0) - (b.mv.self || b.mv.recoil ? 1 : 0))[0]);
  }
  const fake = hits.find(x => x.m.id === "fakeout" && x.part > 0); if (fake && me.activeMoveActions < 1) return go(fake);
  const winning = mineT < foeT || (mineT === foeT && fast), left = me.hp / me.maxhp;
  // somebody on the bench who wins the race although he takes a hit on the way in
  if (free && !winning) {
    let pick = null;
    side.pokemon.forEach((p, i) => {
      if (p.isActive || p.fainted) return;
      const lose = theirs(battle, foe, p), give = mine(battle, p, foe), rest = 1 - lose; if (rest <= 0.05) return;
      const a = turns(give), b = turns(lose / rest), q = p.getStat("spe") > foe.getStat("spe"), wins = a < b || (a === b && q), value = (wins ? 1 : 0) + rest * 0.6 + Math.min(1, give) * 0.7 + (p.hp / p.maxhp) * 0.2;
      if (wins && (!pick || value > pick.value)) pick = {i, value};
    });
    // a Pokemon that is nearly gone, or that still takes a good part of the foe with it, rather stays
    if (pick && (left > 0.35 || !best || best.part < 0.25) && !(best && best.part > 0.55 && (fast || foeT > 1)) && rnd() < 0.9) return "switch " + (pick.i + 1);
  }
  if (foeT >= 3 || (foeT === 2 && fast)) {                              // there is time
    const heal = usable.find(x => x.mv.heal || HEALS.includes(x.m.id)); if (heal && left < 0.55 && take < 0.5 && x_ok(heal, me)) return go(heal);
    const boost = usable.find(x => x.mv.boosts && x.mv.target === "self" && (x.mv.boosts.atk > 0 || x.mv.boosts.spa > 0 || x.mv.boosts.spe > 0)); 
    if (boost && foeT >= 3 && mineT > 1 && left > 0.6 && !Object.entries(boost.mv.boosts).some(([k, v]) => v > 0 && me.boosts[k] >= 2) && !foe.hasAbility("unaware")) return go(boost);
    if (mineT >= 2) for (const x of usable) if (HAZARDS.has(x.m.id) && !side.foe.sideConditions[x.m.id] && side.foe.pokemonLeft >= 4) return go(x);
    if (mineT >= 3) for (const x of usable) if (x.mv.category === "Status" && statusScore(battle, me, x.mv, [foe], side, false) >= 0.4 && !SCREENS.has(x.m.id)) return go(x);
  }
  if (!best) return "";
  if (!fast && foeT === 1) { const quick = hits.filter(x => x.quick)[0]; if (quick && quick.part > 0.15) return go(quick); }     // it goes down: one last quick hit
  const pivot = hits.find(x => x.mv.selfSwitch); if (pivot && !winning && free && pivot.part > 0 && side.pokemon.some(p => !p.isActive && !p.fainted)) return go(pivot);
  return best.part > 0.05 ? go(best) : "";
}
const x_ok = (x, me) => x.m.id !== "rest" || !me.status || me.status !== "slp";

export function decide(battle, side, level, format) {
  const req = side.activeRequest, doubles = battle.gameType === "doubles", easy = level === "easy", taken = new Set(), parts = [];
  battle.computerSeed = battle.computerSeed || (battle.turn + 1) * 7919 + side.n;      // its own little dice, so a saved battle replays the same
  const rnd = () => { battle.computerSeed = (battle.computerSeed * 16807) % 2147483647; return battle.computerSeed / 2147483647; };
  if (req.teamPreview) return preview(battle, side, format.pick, rnd);
  if (req.forceSwitch) {
    for (const need of req.forceSwitch) { const s = need && pickSwitch(battle, side, taken); if (!s) { parts.push("pass"); continue; } taken.add(s.index); parts.push("switch " + (s.index + 1)); }
    return parts.join(", ");
  }
  if (!doubles && !easy) { const c = race(battle, side, req.active[0], rnd); if (c) return c; }
  const planned = [0, 0];
  req.active.forEach((a, slot) => {
    const me = side.active[slot];
    if (!me || me.fainted) { parts.push("pass"); return; }
    const mv = bestMove(battle, side, slot, a, doubles, rnd, planned, easy ? (doubles ? 2.2 : 1.1) : 0.03), free = !a.trapped && !a.maybeTrapped;
    if (mv.target > 0) planned[mv.target - 1] += mv.share;
    const go = s => { taken.add(s.index); parts.push("switch " + (s.index + 1)); };
    if (!easy && free && locked(me) && mv.score < 0.12) { const s = pickSwitch(battle, side, taken); if (s) return go(s); }
    if (!easy && free && rnd() < 0.75) {
      const foes = side.foe.active.filter(f => f && !f.fainted), now = foes.reduce((x, f) => x + matchup(battle, me, f), 0);
      if (now < -0.45 && mv.score < 0.35) { const s = pickSwitch(battle, side, taken); if (s && s.score > now + 0.6 && Math.max(0, ...foes.map(f => theirs(battle, f, side.pokemon[s.index]))) < 0.5) return go(s); }
    }
    parts.push(mv.choice);
  });
  return parts.join(", ");
}
