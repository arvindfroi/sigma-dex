// Reads a save of Pokemon Glory or Grave (Origin HeartGold v4.0.3 layout) in the browser or in node. Nothing is sent anywhere from here.
// readSave(bytes, data) -> plain object; data = data.json. The block search, checksums and Hall of Fame come from the reader in sigma-origin
// release/web/savestats.js; the statistics, the player and the Pokemon's own details are new (checked against the game itself in the emulator, docs/DEX_DATA.md, "Claude's lab").
const SAVE_SIZE = 0x80000, MIRROR = 0x40000, MAGIC = 0x20060623;
const GENERAL_SIZE = 0xf7cc, STORAGE = 0xf800, STORAGE_SIZE = 0x18408;
const HOF = 0x2e000, HOF_DATA = 0x2ab0, HOF_TEAMS = 30, HOF_TEAM = 364, HOF_MON = 60;
const NAME = 0x64, MONEY = 0x78, GENDER = 0x7c, BADGES = [0x80, 0x83], PLAY_TIME = 0x86;
const PARTY_CAPACITY = 0x90, PARTY_COUNT = 0x94, PARTY = 0x98, PARTY_STRIDE = 236, BOXED = 136;
const VARS = 0xeac, FLAGS = 0x118c, PLACE = 0x1324, DEX = 0x13a8, DEX_MARKER = 0xbeefcafe, DEX_CAUGHT = 4, DEX_SEEN = 0xcc;
const STATS = 0x4c74, STATS_WORDS = 72, STATS_KEY = 0x1bc;
const BOXES = 24, BOX_SLOTS = 30, BOX_STRIDE = 0x1000;
// Only counters that our game really writes. Origin has its own battle engine, which never counts the original's fainted Pokemon,
// missed escapes or Splashes: those would stay at 0 for ever, so they are not here.
const COUNTERS = {walked: 0, biked: 1, wild: 8, battles: 9, caught: 10, fish: 11, eggs: 12, tradesNear: 20, tradesFar: 25, spent: 36, daycare: 41, mail: 46, premier: 51, league: 74, fishAway: 101};
const STARTERS = {leafing: 494, waffy: 511, torchbat: 514};
const ORDERS = ['ABCD', 'ABDC', 'ACBD', 'ACDB', 'ADBC', 'ADCB', 'BACD', 'BADC', 'BCAD', 'BCDA', 'BDAC', 'BDCA', 'CABD', 'CADB', 'CBAD', 'CBDA', 'CDAB', 'CDBA', 'DABC', 'DACB', 'DBAC', 'DBCA', 'DCAB', 'DCBA'];
export const NATURES = 'Hardy Lonely Brave Adamant Naughty Bold Docile Relaxed Impish Lax Timid Hasty Serious Jolly Naive Modest Mild Quiet Bashful Rash Calm Gentle Sassy Careful Quirky'.split(' ');
export const STAT_NAMES = ['HP', 'Attack', 'Defense', 'Speed', 'Sp. Atk', 'Sp. Def'];
const BALLS = [null, 'Master', 'Ultra', 'Great', 'Poké', 'Safari', 'Net', 'Dive', 'Nest', 'Repeat', 'Timer', 'Luxury', 'Premier', 'Dusk', 'Heal', 'Quick', 'Cherish', 'Fast', 'Level', 'Lure', 'Heavy', 'Love', 'Friend', 'Moon', 'Sport'];

const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
export function crc16(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) { crc ^= bytes[i] << 8; for (let k = 0; k < 8; k++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff; }
  return crc;
}
function blockCounter(bytes, offset, size, id) {      // a block's counter, or null when its footer or checksum is wrong
  const d = view(bytes), f = offset + size - 16;
  if (d.getUint32(f + 4, true) !== size || d.getUint32(f + 8, true) !== MAGIC || d.getUint16(f + 12, true) !== id) return null;
  return crc16(bytes.subarray(offset, f)) === d.getUint16(f + 14, true) ? d.getUint32(f, true) : null;
}
const newer = (a, b) => (a === 0 && b === 0xffffffff) || (!(a === 0xffffffff && b === 0) && a > b);
function currentBase(bytes) {                         // the newest copy whose two blocks are whole and belong together
  const found = [0, MIRROR].map(base => ({base, counter: blockCounter(bytes, base, GENERAL_SIZE, 0)})).filter(g => g.counter !== null);
  if (found.length === 2 && newer(found[1].counter, found[0].counter)) found.reverse();
  const hit = found.find(g => blockCounter(bytes, g.base + STORAGE, STORAGE_SIZE, 1) === g.counter);
  if (!hit) throw new Error('unreadable');
  return {base: hit.base, older: hit !== found[0] || [0, MIRROR].some(b => blockCounter(bytes, b, GENERAL_SIZE, 0) === null && view(bytes).getUint32(b + GENERAL_SIZE - 8, true) === MAGIC)};
}
export function crypt(bytes, seed) {
  const out = Uint8Array.from(bytes), d = view(out);
  for (let i = 0; i < out.length; i += 2) { seed = (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0; d.setUint16(i, d.getUint16(i, true) ^ (seed >>> 16), true); }
  return out;
}
const LETTERS = {0x1ab: '!', 0x1ac: '?', 0x1ad: ',', 0x1ae: '.', 0x1af: '…', 0x1b0: '·', 0x1b1: '/', 0x1b2: '‘', 0x1b3: '’', 0x1b4: '“', 0x1b5: '”', 0x1b9: '(', 0x1ba: ')', 0x1bb: '♂', 0x1bc: '♀', 0x1bd: '+', 0x1be: '-', 0x1c0: '#', 0x1c1: '=', 0x1c2: '&', 0x1c3: '~', 0x1c4: ':', 0x1c5: ';', 0x1d2: '%', 0x1de: ' '};
const ACCENTS = 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿŒœ';
function text(d, at, max) {                           // the DS games' own letters
  let s = '';
  for (let i = 0; i < max; i++) {
    const c = d.getUint16(at + 2 * i, true);
    if (c === 0xffff || c === 0) break;
    s += c >= 0x121 && c <= 0x12a ? c - 0x121 : c >= 0x12b && c <= 0x144 ? String.fromCharCode(65 + c - 0x12b) : c >= 0x145 && c <= 0x15e ? String.fromCharCode(97 + c - 0x145)
      : c >= 0x15f && c < 0x15f + ACCENTS.length ? ACCENTS[c - 0x15f] : LETTERS[c] || '';
  }
  return s.trim();
}
const need = [n => n ** 3, n => n < 2 ? 0 : n <= 50 ? n ** 3 * (100 - n) / 50 | 0 : n <= 68 ? n ** 3 * (150 - n) / 100 | 0 : n <= 98 ? n ** 3 * Math.floor((1911 - 10 * n) / 3) / 500 | 0 : n ** 3 * (160 - n) / 100 | 0,
  n => n <= 15 ? n ** 3 * (Math.floor((n + 1) / 3) + 24) / 50 | 0 : n <= 36 ? n ** 3 * (n + 14) / 50 | 0 : n ** 3 * (Math.floor(n / 2) + 32) / 50 | 0,
  n => (6 * n ** 3 / 5 | 0) - 15 * n * n + 100 * n - 140, n => 4 * n ** 3 / 5 | 0, n => 5 * n ** 3 / 4 | 0];
export const levelOf = (exp, growth) => { let n = 1; while (n < 100 && exp >= (need[growth] || need[0])(n + 1)) n++; return n; };

function readMon(record, data, trainer) {
  const d = view(record), pid = d.getUint32(0, true), checksum = d.getUint16(6, true);
  const plain = crypt(record.subarray(8, BOXED), checksum), p = view(plain);
  let sum = 0; for (let i = 0; i < 128; i += 2) sum = (sum + p.getUint16(i, true)) & 0xffff;
  if (sum !== checksum) return null;
  const order = ORDERS[((pid >>> 13) & 31) % 24], [a, b, c, e] = ['A', 'B', 'C', 'D'].map(k => order.indexOf(k) * 32);
  const species = p.getUint16(a, true); if (!species) return null;
  const iv = p.getUint32(b + 0x10, true), known = data.mons[species], old = data.old[species];
  if ((iv >>> 30) & 1) return {egg: true, species: null, name: 'Egg'};
  const m = {species: known ? species : null, name: known ? known[1] : old || '???', form: plain[b + 0x18] >> 3};
  const exp = p.getUint32(a + 8, true);
  m.level = record.length === PARTY_STRIDE ? crypt(record.subarray(BOXED), pid)[4] : known || old ? levelOf(exp, known ? known[4] : data.oldGrowth[species]) : null;
  if ((iv >>> 31) && known) m.nick = text(p, c, 11);
  m.nature = pid % 25; m.friend = plain[a + 12];
  m.ivs = [0, 5, 10, 15, 20, 25].map(k => (iv >>> k) & 31); m.evs = [...plain.subarray(a + 16, a + 22)];
  const tid = p.getUint16(a + 4, true), sid = p.getUint16(a + 6, true);
  m.shiny = (tid ^ sid ^ (pid >>> 16) ^ (pid & 0xffff)) < 8;
  m.mine = tid === trainer.tid && sid === trainer.sid;
  m.moves = [0, 2, 4, 6].map(k => data.moves[p.getUint16(b + k, true)]).filter(x => x && x !== '-' && !/^-+$/.test(x));
  const date = at => plain[at + 1] ? `20${String(plain[at]).padStart(2, '0')}-${String(plain[at + 1]).padStart(2, '0')}-${String(plain[at + 2]).padStart(2, '0')}` : null;
  const where = (first, more) => { const x = p.getUint16(e + first, true); return x === 3002 ? p.getUint16(b + more, true) || x : x; };      // as the game does: 3002 = look in the newer field
  const egg = where(0x16, 0x1c), met = where(0x18, 0x1e);
  m.hatched = egg > 0; m.met = {at: data.places[met] || null, on: date(e + 0x13), level: plain[e + 0x1c] & 0x7f};
  m.ball = BALLS[plain[e + 0x1e]] || BALLS[plain[e + 0x1b]] || null;
  return m;
}
function readHall(bytes, data) {                      // the Hall of Fame has its own block, written twice
  const d = view(bytes); let best = null, blank = true;
  for (const base of [HOF, HOF + MIRROR]) {
    const chunk = bytes.subarray(base, base + HOF_DATA + 16), f = base + HOF_DATA;
    if (chunk.some(x => x !== 0xff)) blank = false;
    if (d.getUint32(f, true) !== MAGIC || d.getUint32(f + 8, true) !== HOF_DATA || d.getUint16(f + 12, true) !== 0 || crc16(bytes.subarray(base, f + 14)) !== d.getUint16(f + 14, true)) continue;
    const counter = d.getUint32(f + 4, true); if (!best || newer(counter, best.counter)) best = {base, counter};
  }
  if (!best) return {times: blank ? 0 : null, teams: []};
  const next = d.getUint32(best.base + HOF_TEAMS * HOF_TEAM, true), times = d.getUint32(best.base + HOF_TEAMS * HOF_TEAM + 4, true), kept = Math.min(times, HOF_TEAMS), teams = [];
  for (let i = 0; i < kept; i++) {
    const at = best.base + ((next - kept + i + HOF_TEAMS) % HOF_TEAMS) * HOF_TEAM, team = [];
    for (let k = 0; k < 6; k++) { const s = d.getUint16(at + k * HOF_MON, true); if (s) team.push({species: data.mons[s] ? s : null, name: data.mons[s] ? data.mons[s][1] : data.old[s] || '???', level: bytes[at + k * HOF_MON + 2]}); }
    if (team.length) teams.push(team);
  }
  return {times, teams};
}
function readCounters(g) {
  const block = Uint8Array.from(g.subarray(STATS, STATS + STATS_KEY + 4)), d = view(block), sum = d.getUint16(STATS_KEY, true);
  block.set(crypt(block.subarray(8, STATS_KEY), (sum | (d.getUint16(STATS_KEY + 2, true) << 16)) >>> 0), 8);
  let s = 0; for (let i = 8; i < STATS_KEY; i++) s = (s + block[i]) & 0xffff;
  if (s !== sum) return null;                         // the game's own check of its counters: the sum of the BYTES (seen in the emulator)
  return Object.fromEntries(Object.entries(COUNTERS).map(([k, n]) => [k, n < STATS_WORDS ? d.getUint32(4 * n, true) : d.getUint16(4 * STATS_WORDS + 2 * (n - STATS_WORDS), true)]));
}

export function readSave(input, data) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < SAVE_SIZE) throw new Error('size');
  const {base, older} = currentBase(bytes), g = bytes.subarray(base, base + GENERAL_SIZE), d = view(g), count = d.getUint32(PARTY_COUNT, true);
  if (d.getUint32(PARTY_CAPACITY, true) !== 6 || count > 6 || d.getUint32(DEX, true) !== DEX_MARKER) throw new Error('unreadable');
  const trainer = {tid: d.getUint16(MONEY - 4, true), sid: d.getUint16(MONEY - 2, true)}, party = [], boxed = []; let lost = 0;
  for (let i = 0; i < count; i++) { const m = readMon(g.subarray(PARTY + i * PARTY_STRIDE, PARTY + (i + 1) * PARTY_STRIDE), data, trainer); if (m) party.push(m); else lost++; }
  for (let box = 0; box < BOXES; box++) for (let slot = 0; slot < BOX_SLOTS; slot++) {
    const at = base + STORAGE + box * BOX_STRIDE + slot * BOXED, m = readMon(bytes.subarray(at, at + BOXED), data, trainer); if (m) boxed.push({...m, box: box + 1});
  }
  const bit = (at, n) => (g[at + (n >> 3)] >> (n & 7)) & 1, flag = n => bit(FLAGS, n) === 1, variable = v => d.getUint16(VARS + 2 * (v - 0x4000), true);
  const list = at => data.dex.filter(s => bit(DEX + at, s - 1));
  const badges = []; for (let k = 0; k < 16; k++) if ((g[BADGES[k >> 3]] >> (k & 7)) & 1) badges.push(k);
  const starter = !flag(1288) ? null : flag(1287) ? STARTERS.torchbat : flag(1289) ? STARTERS.leafing : STARTERS.waffy;
  const caught = list(DEX_CAUGHT), seen = [...new Set([...list(DEX_SEEN), ...caught])];
  return {
    name: text(d, NAME, 8), girl: g[GENDER] === 1, money: d.getUint32(MONEY, true), minutes: Math.min(d.getUint16(PLAY_TIME, true), 9999) * 60 + Math.min(g[PLAY_TIME + 2], 59),
    place: data.places[data.maps[d.getInt32(PLACE, true)]] || null, badges, starter, seen, caught, party, boxed, hall: readHall(bytes, data), counters: readCounters(g),
    road: data.road.filter(i => flag(1360 + i)).length, flag, variable, older, lost,
    spot: [d.getInt32(PLACE, true), d.getInt32(PLACE + 8, true), d.getInt32(PLACE + 12, true)], flags: g.slice(FLAGS, FLAGS + 0x1a0),      // where the player stands, and every flag: for the walkthrough's map (guide/companion.js), on the player's own device only
    seal: [trainer.tid, trainer.sid, text(d, NAME, 8)].join(':'),      // which journey this is; only ever used to work out a hidden id (lab.js), never shown or sent
  };
}
