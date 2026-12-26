// What Claude makes of a save: medals, the people you beat, the diagnosis and the findings. Pure functions, no page: scripts/lab/test.mjs runs them in node.
import {NATURES, STAT_NAMES} from './save.js';

const n0 = n => Math.round(n).toLocaleString('en-US').replace(/,/g, '\u202f');
const many = (n, one, more = one + 's') => `${n0(n)} ${n === 1 ? one : more}`;
const sum = a => a.reduce((x, y) => x + y, 0), avg = a => a.length ? sum(a) / a.length : 0, top = (a, f) => a.reduce((x, y) => x === null || f(y) > f(x) ? y : x, null);
export const called = m => m.nick || m.name;
export const luck = m => sum(m.ivs || []);
const day = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'});
const NATURE_STAT = [1, 2, 3, 4, 5];                  // the order natures raise and lower: Attack, Defense, Speed, Sp. Atk, Sp. Def
export const natureOf = n => ({name: NATURES[n], up: Math.floor(n / 5) === n % 5 ? null : STAT_NAMES[NATURE_STAT[Math.floor(n / 5)]], down: Math.floor(n / 5) === n % 5 ? null : STAT_NAMES[NATURE_STAT[n % 5]]});
export const hoursText = min => `${n0(Math.floor(min / 60))} h ${min % 60} min`;

const MON_TESTS = {shiny: m => m.shiny, devoted: m => m.friend === 255, named: m => !!m.nick, born: m => m.ivs && m.ivs.filter(v => v === 31).length >= 5, trained: m => m.evs && sum(m.evs) >= 508, hundred: m => m.level === 100};
function won(need, s) {
  const mons = [...s.party, ...s.boxed].filter(m => !m.egg), has = new Set(s.caught);
  const stat = k => k === 'money' ? s.money : k === 'hours' ? s.minutes / 60 : s.counters ? s.counters[k] : 0;
  const tests = {
    badge: k => s.badges.includes(k), flag: f => s.flag(f), noflag: f => !s.flag(f), var: ([v, n]) => s.variable(v) >= n,
    anyflag: list => list.some(f => s.flag(f)) || (need.or_badge !== undefined && s.badges.includes(need.or_badge)), or_badge: () => true,
    caught: list => list.every(x => [x].flat().some(y => has.has(y))), flags: ([list, n]) => list.filter(f => s.flag(f)).length >= n, dex: n => s.caught.length >= n,
    stat: ([k, n]) => stat(k) >= n, mon: ([k, n]) => mons.filter(MON_TESTS[k]).length >= n, hall: n => s.hall.teams.some(t => t.length <= n),
  };
  return Object.entries(need).every(([k, v]) => tests[k](v));
}
function progress(need, s) {                          // [have, of], for the medals that count something
  if (need.dex) return [s.caught.length, need.dex];
  if (need.stat) { const [k, n] = need.stat; return [k === 'money' ? s.money : k === 'hours' ? Math.floor(s.minutes / 60) : s.counters ? s.counters[k] : 0, n]; }
  if (need.flags) return [need.flags[0].filter(f => s.flag(f)).length, need.flags[1]];
  if (need.mon && need.mon[1] > 1) return [[...s.party, ...s.boxed].filter(m => !m.egg && MON_TESTS[need.mon[0]](m)).length, need.mon[1]];
  return null;
}

// ---- the diagnosis: what you do more of than the others. Everybody on the boards is put side by side, and the habits are handed out from the strongest claim down,
// so that a small group gets different answers. Friendship and the sum of EVs are not used: in Glory both fill up by themselves, and everybody got the same answer.
const TYPES = {
  collector: ['The Collector', 'You cannot leave a patch of grass until it is empty.'],
  sprinter: ['The Sprinter', 'You saw where the story was going and ran after it.'],
  wanderer: ['The Wanderer', 'The Gym can wait. There is a path over there.'],
  brawler: ['The Brawler', 'If somebody looks at you, it is on.'],
  grass: ['The Grass Person', 'You say you are only passing through. You are not.'],
  heart: ['The Soft Heart', 'Your team would follow you off a cliff. Please do not test it.'],
  scientist: ['The Scientist', 'You train like someone who reads the footnotes. I like you.'],
  angler: ['The Angler', 'Badges come and go. The water is always there.'],
  eggs: ['The Egg Person', 'You walk in circles, and you know exactly why.'],
  star: ['The One-Star Show', '{star} does the work. The others hold the towels.'],
  saver: ['The Saver', 'You have the money. You just like looking at it.'],
  fresh: ['The New Arrival', 'Too early to say. Come back after a Gym or two.'],
};
export const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v[0]]));
// the middle and the spread before the group has a say (it counts as two people): the first seven per hour, as logarithms; then shares, and levels. From four journeys, December 2026
const l = Math.log, USUAL = {collector: [l(1.8), .15], sprinter: [l(.14), .2], wanderer: [l(2050), .18], brawler: [l(6.6), .15], grass: [l(5.5), .27], angler: [l(.6), .4], eggs: [l(.3), .4], saver: [.6, .15], heart: [.4, .3], scientist: [.25, .25], star: [4, 8]};
function claims(x) {                                  // x: one person's numbers. A habit is left out when it is not in question
  const y = x.habits || {}, rate = (n, least = 1) => n >= least ? l(n / (x.minutes / 60)) : undefined, o = x.minutes < 120 ? {} : {
    collector: rate(x.caught), sprinter: rate(x.badges, 3), wanderer: rate(x.steps), brawler: rate(x.battles), grass: rate(x.wild), angler: rate(y.fish, 10), eggs: rate(x.eggs, 5), saver: x.money >= 30000 ? x.money / (x.money + x.spent) : undefined,
    heart: y.own >= 6 && y.named >= 3 ? y.named / y.own : undefined, scientist: y.full >= 2 ? y.full / y.party : undefined, star: y.party >= 3 && y.gap >= 8 ? y.gap : undefined};
  return Object.entries(o).filter(([, v]) => v !== undefined);
}
export function sortOut(people) {                     // [{id, place, of}] in the same order: what each of them is, and where they stand in that habit
  const all = people.map(claims), grown = all.filter(c => c.length).length, by = {}; for (const c of all) for (const [k, v] of c) (by[k] ||= []).push(v);
  const scale = Object.fromEntries(Object.entries(by).map(([k, v]) => { const [m, s] = USUAL[k], mid = (2 * m + sum(v)) / (2 + v.length); return [k, [mid, Math.sqrt((2 * s * s + sum(v.map(x => (x - mid) ** 2))) / (2 + v.length))]]; }));
  const list = all.flatMap((c, i) => c.map(([k, v]) => ({i, k, v, z: (v - scale[k][0]) / scale[k][1]}))).sort((a, b) => b.z - a.z || people[a.i].n - people[b.i].n);
  const room = Math.ceil(grown / Object.keys(by).length), taken = {}, out = people.map(() => null), give = c => { out[c.i] = {id: c.k, place: 1 + by[c.k].filter(v => v > c.v).length, of: grown}; taken[c.k] = (taken[c.k] || 0) + 1; };
  for (const c of list) if (!out[c.i] && c.z >= 0 && (taken[c.k] || 0) < room) give(c);      // nobody is given a habit they have less of than most
  for (const c of list) if (!out[c.i]) give(c);                                              // the rest: their own strongest, shared with somebody
  return out.map(x => x || {id: 'fresh', place: 0, of: grown});
}
const place = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
function diagnose(s, others) {
  const h = s.minutes / 60, c = s.counters || {}, p = s.party.filter(m => !m.egg), lv = p.map(m => m.level || 0).sort((a, b) => b - a), star = top(p, m => m.level || 0), steps = (c.walked || 0) + (c.biked || 0);
  const own = [...s.party, ...s.boxed].filter(m => !m.egg && m.mine), named = own.filter(m => m.nick).length, full = p.filter(m => m.evs && sum([...m.evs].sort((a, b) => b - a).slice(0, 2)) >= 490).length;      // two stats trained to the top: no accident
  const habits = {own: own.length, named, party: p.length, full, gap: p.length > 1 ? Math.round(lv[0] - avg(lv.slice(1))) : 0, fish: (c.fish || 0) + (c.fishAway || 0)};
  const me = {n: Infinity, minutes: s.minutes, badges: s.badges.length, caught: s.caught.length, steps, battles: c.battles || 0, wild: c.wild || 0, money: s.money, spent: c.spent || 0, eggs: c.eggs || 0, habits}, at = sortOut([...others, me]).at(-1), id = at.id;
  const why = {
    collector: [[n0(s.caught.length), 'species caught'], [(s.caught.length / h).toFixed(1), 'new ones per hour']], sprinter: [[s.badges.length, 'badges'], [hoursText(Math.round(s.minutes / Math.max(s.badges.length, 1))), 'per badge']],
    wanderer: [[n0(steps), 'steps'], [n0(steps / h), 'per hour']], brawler: [[n0(c.battles || 0), 'Trainer battles'], [((c.battles || 0) / h).toFixed(1), 'per hour']],
    grass: [[n0(c.wild || 0), 'wild Pokémon met'], [n0((c.wild || 0) / h), 'per hour']], heart: [[n0(named), 'have a name from you'], [n0(own.length), 'Pokémon in all']],
    scientist: [[n0(full), 'of your team, trained to the top'], [2, 'stats each, on purpose']], angler: [[n0(c.fish || 0), 'landed'], [n0(c.fishAway || 0), 'got away']], eggs: [[n0(c.eggs || 0), 'Eggs hatched'], [n0(steps), 'steps']],
    star: [[`Lv. ${lv[0]}`, star ? called(star) : ''], [`Lv. ${Math.round(avg(lv.slice(1)))}`, 'the others, on average']], saver: [[n0(s.money), 'in your pocket'], [n0(c.spent || 0), 'spent']], fresh: [[hoursText(s.minutes), 'played'], [many(s.party.length, 'friend'), 'so far']],
  }[id];
  if (at.of >= 3 && id !== 'fresh') why.push([place(at.place), `of ${at.of}${['heart', 'scientist', 'star', 'saver'].includes(id) ? '' : ', hour for hour'}`]);
  return {id, title: TYPES[id][0], line: TYPES[id][1].replace('{star}', star ? called(star) : ''), why, mon: id === 'star' ? star : null, habits};
}

// ---- the findings. big = the number or word that is shown large; w = how much Claude wants to tell it
function findings(s, data) {
  const out = [], c = s.counters, p = s.party.filter(m => !m.egg), all = [...p, ...s.boxed.filter(m => !m.egg)], own = all.filter(m => m.mine), h = s.minutes / 60;
  const add = (id, w, big, line, more = {}) => out.push({id, w, big: String(big), line, ...more});
  if (c) {
    const steps = c.walked + c.biked, km = c.walked * .75 / 1000;
    if (steps > 300) add('steps', 9, n0(steps), km < 8 ? `steps. On foot that is about ${Math.round(100 * km / 8)}% of the hike up Preikestolen and back.` : km < 42.2 ? `steps. On foot you could have been up Preikestolen and back ${Math.floor(km / 8) === 1 ? 'once' : Math.floor(km / 8) === 2 ? 'twice' : Math.floor(km / 8) + ' times'}.`
      : km < 465 ? `steps. On foot that is ${Math.floor(km / 42.195) === 1 ? 'a marathon' : Math.floor(km / 42.195) + ' marathons'}, in the same pair of shoes.` : 'steps. You could have walked from Oslo to Bergen, and then I would have asked why.', {pose: 'point'});
    if (c.biked > c.walked && c.biked > 5000) add('bike', 4, Math.round(100 * c.biked / steps) + '%', 'of your steps were on the Bicycle. Your shoes look brand new.');
    if (c.wild >= 20) { const one = c.caught ? Math.round(c.wild / c.caught) : 0; add('wild', 7, n0(c.wild), c.caught ? `wild Pokémon crossed your path. ${one <= 1 ? 'Nearly all of them came home with you.' : `One in ${one} came home with you.`}` : 'wild Pokémon crossed your path, and you let every one of them go.'); }
    if (c.battles >= 10) add('battles', 6, n0(c.battles), `Trainer battles. That is one every ${Math.max(1, Math.round(s.minutes / c.battles))} minutes. Nobody walks past you any more.`);
    if (c.fish + c.fishAway >= 5) add('fish', c.fishAway > c.fish ? 8 : 5, `${n0(c.fish)} – ${n0(c.fishAway)}`, c.fishAway > c.fish ? 'You against the fish. The fish are winning.' : c.fishAway === c.fish ? 'You against the fish. A draw, so far.' : 'You against the fish. Well played.');
    if (c.spent >= 5000) add('spent', 6, n0(c.spent), s.money < c.spent / 8 ? `spent in the shops, and ${n0(s.money)} left. I have seen experiments with better budgets.` : `spent in the shops, and still ${n0(s.money)} in your pocket.`);
    if (c.eggs >= 1) add('eggs', 5, n0(c.eggs), c.eggs === 1 ? 'Egg hatched. Yours was the first face it saw.' : 'Eggs hatched. Yours was the first face every one of them saw.');
    if (c.premier >= 3) add('premier', 2, n0(c.premier), 'Premier Balls for buying in bulk. You shop like a professional.');
    if (c.tradesNear + c.tradesFar) add('trades', 5, n0(c.tradesNear + c.tradesFar), `${c.tradesNear + c.tradesFar === 1 ? 'trade' : 'trades'}. Somebody out there has one of yours.`);
  }
  if (s.badges.length >= 2) add('pace', 4, hoursText(Math.round(s.minutes / s.badges.length)), `per badge, on average. ${s.minutes / s.badges.length < 120 ? 'The Gym Leaders have started a group chat about you.' : 'No hurry. They are not going anywhere.'}`);
  const dated = own.filter(m => m.met && m.met.on && m.species);
  const first = dated.filter(m => !m.box).reduce((a, m) => !a || m.met.on < a.met.on || (m.met.on === a.met.on && m.met.level < a.met.level) ? m : a, null);
  if (first && first.met.level && first.level - first.met.level >= 8) add('oldest', 9, called(first), `has been with you the longest. You met ${first.met.at ? 'in ' + first.met.at + ' ' : ''}on ${day(first.met.on)}. It was Lv. ${first.met.level} then. Look at it now.`, {mon: first});
  const love = top(p.filter(m => m.species), m => m.friend), cold = top(p.filter(m => m.species), m => -m.friend);
  if (love && love.friend >= 200 && love !== first && p.filter(m => m.friend === love.friend).length === 1) add('love', 7, called(love), love.friend === 255 ? 'could not like you more. I checked. The number stops there.' : 'likes you best of them all. It is not even subtle about it.', {mon: love});
  if (cold && cold !== love && cold.friend < 60) add('cold', 8, called(cold), `is still not sure about you. Friendship ${cold.friend} out of 255. Take it for a walk.`, {mon: cold});
  const gene = top(all.filter(m => m.species), luck);
  if (gene && all.length >= 5 && luck(gene) >= 125) add('genes', 7, called(gene), `${gene.box ? `was born the strongest of all your Pokémon, and it is sitting in Box ${gene.box}.` : 'was born the strongest of all your Pokémon. You chose well.'} ${gene.ivs.filter(v => v === 31).length ? many(gene.ivs.filter(v => v === 31).length, 'perfect stat') + '.' : ''}`.trim(), {mon: gene});
  const born = own.filter(m => m.ivs);
  if (born.length >= 15) { const a = avg(born.map(m => luck(m) / 6)), z = (a - 15.5) / (9.23 / Math.sqrt(6 * born.length)); add('luck', 5, a.toFixed(1), `is the average IV of everything you caught. Pure chance gives 15.5, so you are ${z > 2 ? 'luckier than you should be. I am watching you.' : z < -2 ? 'having a bad year.' : 'exactly as lucky as everybody else.'}`); }
  const shiny = all.filter(m => m.shiny);
  if (shiny.length) add('shiny', 9, shiny.length === 1 && shiny[0].species ? called(shiny[0]) : n0(shiny.length), shiny.length === 1 ? 'is a Shiny. I had to look at it under three different lamps.' : 'Shinies. The lab has never been this bright.', {mon: shiny.find(m => m.species), spark: true});
  const left = s.boxed.filter(m => m.species && m.met && m.met.on && m.mine && m.level - m.met.level <= 1).sort((a, b) => a.met.on < b.met.on ? -1 : 1)[0];
  if (left && s.boxed.length >= 10) add('forgotten', 8, called(left), `has been waiting in Box ${left.box} since ${day(left.met.on)}. It still thinks you are coming right back.`, {mon: left});
  const types = {}; for (const x of s.caught) for (const t of data.mons[x][3]) types[t] = (types[t] || 0) + 1;
  const fav = top(Object.keys(types), k => types[k]);
  if (s.caught.length >= 20) add('type', 4, fav, `is what you catch the most of: ${types[fav]} species. You have a type, and it is ${fav}.`);
  const tempers = {}; for (const m of all) if (m.nature !== undefined) tempers[m.nature] = (tempers[m.nature] || 0) + 1;
  const mood = top(Object.keys(tempers), k => tempers[k]);
  if (all.length >= 20) add('mood', 3, NATURES[mood], `is the mood of your boxes. ${tempers[mood]} of ${all.length} woke up that way.`);
  const named = all.filter(m => m.nick);
  if (named.length >= 2) add('names', 3, n0(named.length), `of your Pokémon have a name from you. ${called(named[0])} says hello.`, {mon: named[0].species ? named[0] : undefined});
  const balls = {}; for (const m of own) if (m.ball) balls[m.ball] = (balls[m.ball] || 0) + 1;
  const ball = top(Object.keys(balls), k => balls[k]);
  if (own.length >= 20) add('balls', 2, Math.round(100 * balls[ball] / sum(Object.values(balls))) + '%', `of your catches sit in ${ball === 'Poké' ? 'an ordinary Poké Ball. A classic.' : `${/^[AEIOU]/.test(ball) ? 'an' : 'a'} ${ball} Ball. Fancy.`}`);
  const starts = dated.map(m => m.met.on).sort()[0];
  if (starts && h >= 5) { const last = dated.map(m => m.met.on).sort().at(-1), days = Math.round((new Date(last) - new Date(starts)) / 864e5) + 1; if (days >= 2 && days < 2000 && h / days < 24) add('days', 5, (h / days).toFixed(1), `hours a day, from the first catch to the last. ${h / days >= 5 ? 'Have you had some water?' : h / days >= 2 ? 'That is a healthy hobby. I think.' : 'Very sensible.'}`); }
  if (s.hall.times) add('hall', 10, s.hall.times === 1 ? 'Champion' : `${n0(s.hall.times)} times`, s.hall.times === 1 ? 'Your team is on the wall in the Hall of Fame. I may have cried a little oil.' : 'in the Hall of Fame. They have run out of nails for your pictures.', {crown: true});
  return out.sort((a, b) => b.w - a.w);
}

// one line under each Pokemon of the team
export function remark(m) {
  if (m.egg) return 'Shh. Still an Egg.';
  if (!m.species) return 'I have no file on this one.';
  const worst = m.ivs.indexOf(Math.min(...m.ivs)), best = m.ivs.filter(v => v === 31).length;
  if (m.shiny) return 'Wrong colours. Perfect, in other words.';
  if (m.friend < 60) return 'Still making up its mind about you.';
  if (best >= 5) return 'Born for this. Almost suspiciously so.';
  if (sum(m.evs) >= 508) return 'Trained to the very last point.';
  if (m.hatched) return 'Hatched. You are the first face it saw.';
  if (m.ivs[worst] <= 3) return `${STAT_NAMES[worst]} was never its thing. That is fine.`;
  if (!m.mine) return 'Born with somebody else. Yours now.';
  if (m.met && m.met.level && m.level - m.met.level >= 25) return `Grew ${m.level - m.met.level} levels with you.`;
  if (m.friend === 255) return 'Would walk into the sea for you.';
  if (m.friend >= 200) return 'Looks for you when you leave the room.';
  return ['Eats well, sleeps well, hits well.', 'Healthy. Slightly smug.', 'Would like more snacks.', 'Good posture. No complaints.'][(m.nature + m.level) % 4];
}

export function numbersOf(s, r) {                     // everything that is kept for "since last time" and, if the player presses SHARE, sent. No names, no dates, no places
  const c = s.counters || {};
  return {minutes: s.minutes, hours: Math.floor(s.minutes / 60), money: s.money, points: r.points, fishAway: c.fishAway || 0, badges: s.badges.length, caught: s.caught.length, champion: Math.min(s.hall.times || 0, 9999), steps: (c.walked || 0) + (c.biked || 0), wild: c.wild || 0, battles: c.battles || 0, spent: c.spent || 0, eggs: c.eggs || 0,
    shiny: [...s.party, ...s.boxed].filter(m => m.shiny).length, medals: r.medals.filter(m => m.won).map(m => m.id), type: r.type.id, starter: s.starter, team: s.party.filter(m => m.species).map(m => m.species)};
}
const SINCE = [['hours', 'hour'], ['badges', 'badge'], ['caught', 'new species', 'new species'], ['steps', 'step'], ['battles', 'Trainer battle'], ['eggs', 'Egg'], ['shiny', 'Shiny', 'Shinies'], ['champion', 'more time in the Hall of Fame', 'more times in the Hall of Fame']];
export function since(now, before) {
  if (!before || now.steps < before.steps || now.hours < before.hours) return null;      // another journey
  const rows = SINCE.map(([k, one, more]) => [now[k] - before[k], one, more || one + 's']).filter(([n]) => n > 0).map(([n, one, more]) => [`+${n0(n)}`, n === 1 ? one : more]);
  const fresh = now.medals.filter(m => !before.medals.includes(m)).length; if (fresh) rows.push([`+${fresh}`, fresh === 1 ? 'medal' : 'medals']);
  return rows.length ? rows : null;
}

export function analyse(s, data, others = []) {       // others: the numbers of everybody else on the boards (lab_summary), for the diagnosis
  const medals = data.medals.map(m => ({...m, won: won(m.need, s), have: progress(m.need, s)})), type = diagnose(s, others);
  const people = data.people.map(p => ({...p, beaten: won(p.need, s)}));
  for (const p of people) if (p.rival) { p.n = s.girl ? 'Pinky' : 'Sunniva'; p.pic = p.rival[p.n.toLowerCase()]; }
  const r = {type, medals, points: sum(medals.filter(m => m.won).map(m => m.p)), maxPoints: sum(medals.map(m => m.p)), people, findings: findings(s, data)};
  r.numbers = numbersOf(s, r); return r;
}
export const fmt = {n0, many, day};
