// Teams: what a format allows, and teams made by the page (Random Singles, and the computer's teams). A set here is
// {species: id, item: id, ability: name, moves: [ids], nature, evs: [6], ivs: [6], level, gender, name}.
const id = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const OHKO = ["fissure", "guillotine", "horndrill", "sheercold"], EVASION = ["doubleteam", "minimize"];

/** The Pokemon a set really is in a battle: with its stone in hand, its Mega form. */
export const really = (D, s) => { const sp = id(s.species), it = id(s.item); for (const k in D.mons) if (D.mons[k].st && D.mons[k].st === it && (D.mons[k].f === sp || k === sp)) return k; return sp; };

/** Everything that keeps a team out of a format, in words for the player. [] = it may play. */
export function validate(D, dex, format, team) {
  const F = D.formats.find(f => f.id === format), out = [], seen = new Set(), items = new Map();
  if (!Array.isArray(team) || !team.length) return ["The team is empty."];
  if (team.length > 6) out.push("A team has six Pokémon at most.");
  if (F.pick && team.length < F.pick) out.push(`Bring at least ${F.pick} Pokémon.`);
  const stones = [], counts = {};
  for (const s of team) {
    const who = really(D, s), m = D.mons[who];
    if (!m || m.bo) { out.push(`${s.species || "An empty place"} cannot be on a team.`); continue; }
    const n = m.f && m.fn !== "Mega" ? D.mons[m.f].n + " (" + m.fn + ")" : m.f ? "Mega " + D.mons[m.f].n : m.n, base = m.f || who, learn = m.l || [];
    if (seen.has(base)) out.push(`Only one ${D.mons[base].n} on a team.`); seen.add(base);
    if (m.st) stones.push(n);
    const it = id(s.item);
    if (m.st && it !== m.st) out.push(`${n} needs the ${D.items[m.st][0]}.`);
    if (it && !D.items[it]) out.push(`${n}: ${s.item} cannot be had in ${D.v.name}.`);
    if (it && (F.clauses || []).includes("item")) { if (items.has(it)) out.push(`Every item only once: ${n} and ${items.get(it)} both hold ${D.items[it] ? D.items[it][0] : s.item}.`); items.set(it, n); }
    const ab = id(s.ability), base0 = D.mons[base];
    if (!m.a.some(a => id(a) === ab) && !(m.st && base0.a.some(a => id(a) === ab))) out.push(`${n} does not have the Ability ${s.ability || "(none)"}.`);
    const moves = (s.moves || []).filter(Boolean).map(id);
    if (!moves.length) out.push(`${n} has no moves.`);
    if (moves.length > 4) out.push(`${n} has more than four moves.`);
    if (new Set(moves).size !== moves.length) out.push(`${n} has the same move twice.`);
    for (const mv of moves) {
      const k = D.moveIds.indexOf(mv);
      if (k < 0 || !learn.includes(k)) out.push(`${n} cannot learn ${k < 0 ? mv : D.moves[k][0]}.`);
      if ((F.clauses || []).includes("ohko") && OHKO.includes(mv)) out.push(`${D.moves[k][0]} is not allowed here (one-hit KO moves).`);
      if ((F.clauses || []).includes("evasion") && EVASION.includes(mv)) out.push(`${D.moves[k][0]} is not allowed here (evasion moves).`);
    }
    const evs = s.evs || [];
    if (evs.some(v => v < 0 || v > 252) || evs.reduce((a, b) => a + (b || 0), 0) > 510) out.push(`${n}: at most 252 EVs in one stat and 510 in all.`);
    for (const list of F.out || []) if (D.tiers[list].includes(who)) out.push(`${n} may not play in ${F.name}.`);
    for (const list in F.atMost || {}) if (D.tiers[list].includes(who)) counts[list] = (counts[list] || 0) + 1;
  }
  for (const list in F.atMost || {}) if ((counts[list] || 0) > F.atMost[list]) out.push(`At most ${F.atMost[list]} ${list} Pokémon on a team (this one has ${counts[list]}).`);
  if (stones.length > 1) out.push(`Only one Mega Stone on a team: the game gives you one (${stones.join(", ")}).`);
  return [...new Set(out)];
}

const make = (D, k, s, level) => ({species: k, moves: s[0].map(i => D.moveIds[i]), item: s[1], ability: s[2], nature: s[3], evs: s[4], ivs: s[5], level});
function weighted(prng, list, w) { let n = prng.random(1, 100001) / 100000 * list.reduce((a, x) => a + w(x), 0); for (const x of list) if ((n -= w(x)) <= 0) return x; return list[list.length - 1]; }

/** Random Singles: six final Pokemon with a working set each; in the other formats a team the computer brings. */
export function randomTeam(D, format, prng) {
  const F = D.formats.find(f => f.id === format), ready = D.teams[format] || [];
  if (!F.random && ready.length) return ready[prng.random(ready.length)].map(([k, ...s]) => make(D, k, s, 100));
  const kind = F.type, pool = D.random.map(r => r[0]).filter(k => !(F.out || []).some(l => D.tiers[l].includes(k)) && D.sets[kind][k]), level = Object.fromEntries(D.random);
  const team = [], types = {}, items = new Set(), base = new Set();
  let stone = false, strong = 0;
  for (let tries = 0; team.length < 6 && tries < 600; tries++) {
    const k = pool[prng.random(pool.length)], m = D.mons[k];
    if (base.has(m.f || k) || (m.st && stone) || (tries < 400 && m.t.some(t => (types[t] || 0) >= 2))) continue;
    if (F.atMost && D.tiers.restricted.includes(k) && strong >= F.atMost.restricted) continue;
    const sets = D.sets[kind][k].filter(s => s[0].length >= 3 && !((F.clauses || []).includes("item") && items.has(s[1])));
    if (!sets.length) continue;
    const s = weighted(prng, sets, x => Math.max(0.1, x[6]));
    team.push(make(D, k, s, F.random ? level[k] : 100));
    base.add(m.f || k); items.add(s[1]); m.t.forEach(t => { types[t] = (types[t] || 0) + 1; });
    if (m.st) stone = true;
    if (D.tiers.restricted.includes(k)) strong++;
  }
  return team;
}
