// Claude's lab. A save comes in, is read here in the browser (save.js), becomes findings, medals and a diagnosis (facts.js), and the room (world.js) fills up.
import {readSave, STAT_NAMES} from './save.js';
import {analyse, called, fmt, hoursText, luck, natureOf, remark, since, sortOut, TYPE_NAMES} from './facts.js';
import {world, picture, DOORS} from './world.js';
import {journey} from './journey.js';
import {medal, tier} from './medals.js';
import {name as myName, setName, tidy} from '../guide/name.js';      // who you are on the website: the button at the top

// The boards: three functions in the website's database (supabase/migrations/2026-12-25_claude_lab.sql). Both values are public by design (data/config.yaml).
let API = {url: 'https://hlkabnevaljtrbldgeqm.supabase.co', key: 'sb_publishable_wCNbjGSHaUnR-Iur5Z86SA_RlJetVYW'};
const ART = API.url + '/storage/v1/object/public/art/';
const GAME = 'glory';
const WHERE = {                                       // the emulators' own menu words (read in their source 2026-12-25); the same words about saves as on ../play/
  iPhone: ['Save in the game’s own menu.', 'In Delta: hold your finger on the game, tap Manage Save File, then Export Save File. In Manic EMU: export the game’s save. Put it in Files.', 'Come back here, tap the orange button and choose that file.'],
  Android: ['Save in the game’s own menu and close the game.', 'The save, Pokemon Glory.sav, lies in the same folder as Pokemon Glory.nds. Not there? Look under Settings, Save Files in melonDS.', 'Come back here, tap the orange button and choose the file that ends in .sav.'],
  Computer: ['Save in the game’s own menu and close the game.', 'The save, Pokemon Glory.sav, lies in the same folder as Pokemon Glory.nds.', 'Drop it anywhere on this page.'],
  'DS or 3DS': ['Save in the game’s own menu, turn the console off and put its SD card in a computer.', 'Open the folder with the game, then the folder saves.', 'Drop the file that ends in .sav anywhere on this page.'],
};
const TINT = {Normal: '#e6e0d2', Fire: '#ffd2b0', Water: '#c3def7', Grass: '#cdebc0', Electric: '#fdeea6', Ice: '#d2f2f2', Fighting: '#f4c4b6', Poison: '#e4c8ee', Ground: '#efdcae', Flying: '#d8e0fa', Psychic: '#fbcfdd', Bug: '#e0eab0', Rock: '#e0d3b4', Ghost: '#d3c9e8', Dragon: '#cfc8f8', Dark: '#d2c8c4', Steel: '#dce1ea', Fairy: '#fbd7ea'};
const $ = id => document.getElementById(id), still = matchMedia('(prefers-reduced-motion: reduce)').matches, pick = a => a[Math.floor(Math.random() * a.length)];
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('on')) el[k] = v; else if (k === 'class') el.className = v; else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : v);
  el.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false)); return el;
}
const store = {get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } }};
let data, icons, save = null, result = null, example = false, everybody = null, busy = false;

// ---- Claude speaks
let typing = 0;
function say(text) {
  const el = $('says'), me = ++typing; el.setAttribute('aria-label', text); $('stage').classList.add('talking');
  return new Promise(ok => {
    if (still) { el.textContent = text; $('stage').classList.remove('talking'); return ok(); }
    const t0 = performance.now(); el.textContent = '';
    (function step(now) {
      if (me !== typing) return ok(); const n = Math.max(0, Math.floor((now - t0) / 19)); el.textContent = text.slice(0, n);
      if (n < text.length) return requestAnimationFrame(step); $('stage').classList.remove('talking'); ok();
    })(t0);
  });
}
const choices = (...list) => $('choices').replaceChildren(...list.filter(Boolean));
const giveButton = (text, big = true) => h('button', {class: big ? 'big' : '', onclick: () => $('file').click()}, text);
const whereButton = () => h('button', {class: 'quiet', onclick: whereIsIt}, 'Where is my save?');
const CHAT = ['I run on electricity and curiosity. Mostly electricity.', 'Careful with the tube. The last visitor came out with two left shoes.', 'I keep a file on every Pokémon. They keep one on me too.', 'The purple mat is my bed. It charges me and it judges me.', 'If the window is dark, it is night. I am very advanced.', 'I tried to catch a cloud once. I will say no more.', 'You can click on the things on the wall. I only dusted some of them.'];
const room = world($('world'), {
  onClaude: () => { room.emote(pick(['♪', '♥', '!'])); if (!busy) say(pick(CHAT)); },
  onMon: m => { if (!busy) say(`${called(m)}, Lv. ${m.level}. ${remark(m)}`); },
  onDoor: k => { const el = $(k); if (el && (save || k === 'everyone')) el.scrollIntoView({block: 'start'}); else if (!busy) { room.emote('…'); say({people: 'My photo wall. Those are borrowed. Give me your save, and I hang up the people you have beaten.', medals: 'The medal cabinet. There are 71 in there. I wonder how many are yours.', shelf: 'The shelf. Everything you have caught gets a place on it.', notes: 'My computer. It is thinking about nothing. It is very good at that.', everyone: 'Everybody’s numbers live in there. They hum at night.', team: 'My charging mat. Your team may use it. Within reason.'}[k]); } },
});

function whereIsIt() {
  const mine = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Computer', list = h('ol'), tabs = h('div', {class: 'tabs'});
  const show = k => { list.replaceChildren(...WHERE[k].map(s => h('li', {}, s))); tabs.replaceChildren(...Object.keys(WHERE).map(n => h('button', {'aria-pressed': String(n === k), onclick: () => show(n)}, n))); };
  show(mine); sheet(h('h2', {}, 'Where is my save?'), tabs, list, h('p', {style: 'margin-top:14px'}, 'It is a small file, about half a megabyte. A save state is something else, and I cannot read it: save in the game’s own menu.'));
}
function sheet(...kids) { const d = $('sheet'); d.replaceChildren(h('button', {class: 'x', onclick: () => d.close(), 'aria-label': 'Close'}, 'X'), ...kids); d.showModal(); d.scrollTop = 0; }
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) $('sheet').close(); });

// ---- a save arrives
async function take(file) {
  if (busy) return; const no = text => { room.emote('…', 2); say(text); choices(giveButton('TRY ANOTHER FILE'), whereButton()); };
  if (/\.nds$/i.test(file.name) || file.size > 3e6) return no('That is the whole game. I only need the save: a small file that ends in .sav.');
  if (/\.zip$/i.test(file.name)) return no('It is wrapped in a zip. Unpack it for me, please. I have oven mitts for hands.');
  let read; try { read = readSave(new Uint8Array(await file.arrayBuffer()), data); }
  catch (e) { console.info('save not read:', e.message); return no(e.message === 'size' ? 'This is not a save. Look for a file that ends in .sav. I cannot read a save state: save in the game’s own menu.' : 'I cannot read this one. It may be from another game, or not saved yet. Save in the game’s own menu and try again.'); }
  await open(read, false);
}
async function open(read, isExample) {
  busy = true; save = null; example = isExample; choices(); $('lab').replaceChildren(); $('signs').hidden = true; room.empty(); $('stage').classList.add('met'); room.emote('!'); scrollTo({top: 0});
  say(isExample ? 'You want to see mine? Fine. But no comments on the fishing.' : pick(['Ooh. Half a megabyte of you. Into the tube it goes.', 'It is still warm! Into the tube it goes.', 'Thank you. I will be careful with it. Into the tube.']));
  const others = isExample ? [] : journeyId(read).then(id => call('lab_summary', {me: id, who: whoIs(id)})).then(e => (e.numbers || []).filter(x => !x.me)).catch(() => []);      // the diagnosis looks at everybody else
  await room.scan(isExample ? 2000 : 2800);
  const slow = new Promise(ok => setTimeout(ok, 2500, [])); save = read; result = analyse(save, data, await Promise.race([others, slow]));
  const known = store.get('sigma-lab'), news = isExample ? null : known && known.name === save.name ? since(result.numbers, known.numbers) : null;
  if (!isExample) store.set('sigma-lab', {numbers: result.numbers, name: save.name});
  const walkers = save.party.filter(m => m.species && data.mons[m.species][6]).map(m => ({src: look(m, 'follower'), mon: m, name: called(m), friend: m.friend}));
  const c = save.counters || {}, bars = [save.badges.length / 16, save.caught.length / data.dex.length, Math.min(1, (c.wild || 0) / 3000), Math.min(1, (c.battles || 0) / 600), result.points / result.maxPoints, Math.min(1, save.minutes / 6000)]; room.bars(bars);
  draw(news); room.team(walkers); room.burst(320, 100, 30);
  await report(); busy = false;
  say(isExample ? 'That was mine. Now I would like to see yours.' : save.older ? 'One thing: the newest save in the file was damaged, so I read the one before it.' : save.party.length ? 'Your team is out of the tube. Say hello to them, or scroll down. I put everything up on the walls.' : 'I put everything up on the walls. Scroll down.');
  choices(giveButton(isExample ? 'GIVE HIM YOURS' : 'A NEWER SAVE', isExample), h('button', {onclick: report}, 'THE REPORT AGAIN'), isExample ? whereButton() : null); $('signs').hidden = false; loadEverybody(true);
}
const art = (s, what) => { const [id, , , , , , own] = data.mons[s]; return own === 2 ? `img/${id}-${what}.png` : `../art/${id}/ds-${what}.png`; };
// a Shiny in its own colours: the group's colour maps (assets/shiny), laid over the ordinary picture
let coats = null; const dressed = new Map();
function look(m, what) {
  const src = art(m.species, what); if (!m.shiny) return src; const key = m.species + what;
  if (!dressed.has(key)) dressed.set(key, (async () => {
    coats ||= fetch('shiny.json').then(r => r.json()); const own = (await coats)[data.mons[m.species][0]]; if (!own) return src;
    const hex = (what === 'follower' && own[1]) || own[0], to = new Map(); for (let i = 0; i < hex.length; i += 12) to.set(parseInt(hex.slice(i, i + 6), 16), parseInt(hex.slice(i + 6, i + 12), 16));
    const im = await picture(src), c = h('canvas', {width: im.width, height: im.height}), g = c.getContext('2d'); g.drawImage(im, 0, 0); const px = g.getImageData(0, 0, c.width, c.height), q = px.data;
    for (let i = 0; i < q.length; i += 4) { const n = to.get(q[i] << 16 | q[i + 1] << 8 | q[i + 2]); if (q[i + 3] && n !== undefined) { q[i] = n >> 16; q[i + 1] = n >> 8 & 255; q[i + 2] = n & 255; } }
    g.putImageData(px, 0, 0); return c.toDataURL();
  })().catch(() => src)); return dressed.get(key);
}
function front(m) { if (!m.species) return null; const im = h('img', {alt: ''}), src = look(m, 'front'); if (typeof src === 'string') im.src = src; else src.then(x => { im.src = x; }); return im; }
const icon = s => h('i', {class: 'icon', style: `background-position:${-(data.mons[s][2] % 16) * 32}px ${-Math.floor(data.mons[s][2] / 16) * 32}px`});

// ---- the report: one finding at a time
function parade() {                                    // the team walks past under a number
  const p = h('div', {class: 'parade', 'aria-hidden': 'true'}); save.party.filter(m => m.species && data.mons[m.species][6]).forEach((m, i) => { const el = h('i', {style: `--n:${i}`}); Promise.resolve(look(m, 'follower')).then(x => { el.style.backgroundImage = `url(${JSON.stringify(x)})`; }); p.append(el); }); return p;
}
const SLIDES = ['#24406b', '#2d6b66', '#5b4a86', '#a83d62', '#3b67a3', '#7c4a2b', '#1f5a7a', '#6b3a5e'];
function report() {
  const f = [...result.findings], some = f.slice(0, 7), first = some.findIndex(x => x.id === 'steps'), t = result.type; if (first > 0) some.unshift(some.splice(first, 1)[0]);
  if (some.length > 2) some.push(some.splice(1, 1)[0]);                               // the second best is saved for last
  const who = save.name || 'Trainer', slides = [{hello: true, word: who, line: `${hoursText(save.minutes)} in Sigmania, ${save.badges.length === 1 ? '1 badge' : save.badges.length + ' badges'}${save.place ? `, last seen in ${save.place}` : ''}. Let me tell you what I found.`}, ...some.map(x => ({word: x.big, line: x.line, mon: x.mon})), {end: true}];
  const d = $('report'); let at = -1, timer = 0;
  return new Promise(ok => {
    const go = n => {
      if (n >= slides.length) return d.close(); if (n < 0) return; at = n; const s = slides[n], long = String(s.word || '').length > 9;
      const poses = s.end ? [4] : [[0, 1, 0, 1], [3], [2, 1], [4]][n % 4], point = !s.end && n % 3 === 1, poser = h('div', {class: 'poser' + (point ? ' throw' : ''), 'aria-hidden': 'true'}); let k = 0; clearInterval(timer);
      const pose = () => poser.style.setProperty('--p', point ? 3 + k++ % 2 : poses[k++ % poses.length]); pose(); if (!still) timer = setInterval(pose, 420);
      const body = s.end ? h('div', {class: 'told'}, h('small', {}, 'So. My diagnosis:'), h('div', {class: 'word long'}, t.title), h('p', {}, t.line), h('div', {class: 'evidence'}, t.why.map(([a, b]) => h('span', {}, h('b', {}, String(a)), b))),
        h('div', {class: 'ending'}, h('button', {class: 'big', onclick: e => { e.stopPropagation(); d.close(); }}, 'INTO THE LAB'), h('button', {onclick: e => { e.stopPropagation(); poster(); }}, 'SAVE AS A PICTURE')))
        : h('div', {class: 'told'}, s.mon ? front(s.mon) : null, s.hello ? h('small', {}, 'So you are') : null, h('div', {class: 'word' + (long ? ' long' : '')}, s.word), h('p', {}, s.line));
      d.replaceChildren(h('div', {class: 'slide' + (s.end ? ' last' : ''), style: `--b:${s.end ? '#f2c33c;--f:#2b2238' : SLIDES[n % SLIDES.length]}`, onclick: e => go(at + (e.clientX < innerWidth * .28 ? -1 : s.end ? 0 : 1))}, s.end || s.mon || still ? null : parade(), body, poser),
        h('div', {class: 'pips', 'aria-label': `${n + 1} of ${slides.length}`}, slides.map((_, i) => h('i', {class: i <= n ? 'on' : ''}))), s.end ? '' : h('button', {class: 'quiet skip', onclick: () => go(slides.length - 1)}, 'SKIP'));
      (d.querySelector('.ending .big') || d.querySelector('.skip')).focus({preventScroll: true});
    };
    d.onkeydown = e => { if (['ArrowRight', ' ', 'Enter'].includes(e.key) && !slides[at].end) { e.preventDefault(); go(at + 1); } else if (e.key === 'ArrowLeft') go(at - 1); };
    d.onclose = () => { clearInterval(timer); d.replaceChildren(); ok(); }; d.showModal(); go(0);
  });
}

// ---- the walls
function section(id, title, side, ...kids) { return h('section', {id}, h('div', {class: 'top'}, h('h2', {}, title), side ? h('p', {}, side) : null), ...kids); }
function draw(news) {
  const s = save, r = result, t = r.type, got = new Set(s.caught), saw = new Set(s.seen), done = r.medals.filter(m => m.won), beaten = example ? [] : r.people.filter(p => p.beaten), parts = [];
  parts.push(h('div', {class: 'verdict'}, h('div', {class: 'me', 'aria-hidden': 'true'}), h('div', {}, h('small', {}, example ? 'An example: Claude’s own journey' : `${s.name || 'Trainer'} is`), h('h2', {}, t.title), h('p', {}, t.line)), h('div', {class: 'doing'}, h('button', {onclick: poster}, 'SAVE AS A PICTURE'))));
  if (news) parts.push(h('div', {class: 'receipt'}, 'Since you were here last', h('ul', {}, news.map(([a, b]) => h('li', {}, h('b', {}, a), ' ' + b)))));
  parts.push(section('team', 'Your team', `${hoursText(s.minutes)} together`, h('div', {class: 'team'}, s.party.map(m => h('button', {class: 'card', onclick: () => m.species && fileOf(m)},
    h('div', {class: 'mon' + (m.species ? '' : ' none'), style: m.species ? `--tint:${TINT[data.mons[m.species][3][0]] || '#cfe9e2'}` : null}, front(m) || '?'), h('div', {}, h('h3', {}, called(m)), h('div', {class: 'sub'}, m.egg ? '' : `${m.nick ? m.name + ', ' : ''}Lv. ${m.level}`), h('p', {}, remark(m))), m.shiny ? h('span', {class: 'stamp'}, 'SHINY') : null)))));
  parts.push(section('notes', 'My notes', null, h('div', {class: 'notes'}, r.findings.slice(0, 12).map(f => h('div', {class: 'note'}, f.mon && f.mon.species ? front(f.mon) : null, h('b', {}, f.big), h('p', {}, f.line))))));
  const plate = h('div', {class: 'plate', 'aria-live': 'polite'}), wait = () => plate.replaceChildren(h('i', {}, `${r.points} / ${r.maxPoints} points`), h('b', {}, `${done.length} of ${r.medals.length} medals`), h('p', {}, done.length ? 'Tap one, and I will tell you what it is for.' : 'It looks empty now. Give it time.')); wait();
  const about = m => { const hide = m.hidden && !m.won, rare = everybody && everybody.players ? Math.round(100 * (everybody.medals[m.id] || 0) / everybody.players) : null; plate.replaceChildren(h('i', {}, `${m.p} ${m.p === 1 ? 'point' : 'points'}`), h('b', {}, hide ? '???' : m.t), h('p', {}, (hide ? 'Something happens in the story. I would never spoil it.' : m.d) + (!m.won && !hide && m.have ? ` (${fmt.n0(m.have[0])} of ${fmt.n0(m.have[1])})` : '') + (rare !== null ? rare ? ` ${rare}% of everybody has it.` : ' Nobody has it yet.' : ''))); };
  const iconOf = id => { const v = Object.values(data.mons).find(x => x[0] === id); return v ? v[2] : null; };
  parts.push(section('medals', 'Medals', null, h('div', {class: 'cabinet'}, plate, ['story', 'friends', 'habits'].map(g => h('div', {class: 'row', role: 'group', 'aria-label': g}, r.medals.filter(m => m.g === g).map(m => { const b = h('button', {class: 'medal', 'aria-label': `${m.hidden && !m.won ? 'Hidden medal' : m.t}, ${m.won ? 'won' : 'not won'}`, 'aria-pressed': 'false', onclick: () => { plate.parentElement.querySelectorAll('[aria-pressed=true]').forEach(x => x.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', 'true'); about(m); }}, medal(m, icons, iconOf)); return b; }))))));
  parts.push(section('shelf', 'The shelf', `${s.caught.length} of ${data.dex.length} caught`, h('ul', {class: 'shelf', style: 'margin:0;padding-bottom:0'}, data.dex.map(x => got.has(x) ? h('li', {title: data.mons[x][1]}, icon(x)) : saw.has(x) ? h('li', {class: 'seen', title: 'Seen, not caught'}, icon(x)) : h('li', {title: 'Not met yet'}, h('i', {class: 'not'}))))));
  const pics = beaten.filter(p => p.pic), tags = beaten.filter(p => !p.pic), rest = r.people.length - beaten.length;
  parts.push(section('people', 'People you beat', beaten.length ? `${beaten.length} so far` : null, h('div', {class: 'cork'}, pics.map(p => h('figure', {class: 'photo', style: 'margin:0'}, h('span', {}, h('img', {src: ART + p.pic.split('/').map(encodeURIComponent).join('/'), alt: '', loading: 'lazy'})), p.n, h('small', {}, p.p || p.c))), tags.map(p => h('div', {class: 'tag'}, p.n)),
    h('p', {class: 'more'}, example ? 'I keep mine covered. You should meet them yourself.' : beaten.length ? `And ${rest} more people with a name of their own. I know who. I am not telling.` : 'Nobody yet. Go and bother someone.'))));
  parts.push(h('div', {id: 'everybody-here'}));
  $('lab').replaceChildren(...parts);
  $('signs').replaceChildren(...[['team', 'Team'], ['notes', 'Notes'], ['medals', 'Medals'], ['shelf', 'Shelf'], ['people', 'People']].map(([id, n]) => h('a', {href: '#' + id}, n)));
}
function fileOf(m) {
  const n = natureOf(m.nature), total = luck(m), hearts = Math.round(m.friend / 51), perfect = m.ivs.filter(v => v === 31).length;
  sheet(h('div', {class: 'file'}, h('div', {class: 'mon', style: `--tint:${TINT[data.mons[m.species][3][0]]}`}, front(m)), h('div', {}, h('h2', {}, called(m)), h('div', {class: 'sub'}, `${m.nick ? m.name + ', ' : ''}Lv. ${m.level}${m.shiny ? ', Shiny' : ''}`), h('div', {class: 'hearts', role: 'img', 'aria-label': `Friendship ${m.friend} of 255`, title: `Friendship ${m.friend} of 255`}, '♥'.repeat(hearts) + '♡'.repeat(5 - hearts)),
    h('dl', {}, h('dt', {}, 'Nature'), h('dd', {}, n.name + (n.up ? ` (${n.up} up, ${n.down} down)` : '')), m.met.on ? [h('dt', {}, m.hatched ? 'Hatched' : 'Met'), h('dd', {}, `${fmt.day(m.met.on)}${m.met.at ? ', ' + m.met.at : ''}${m.met.level ? `, Lv. ${m.met.level}` : ''}`)] : null, m.ball ? [h('dt', {}, 'Lives in'), h('dd', {}, `${m.ball} Ball`)] : null, m.moves.length ? [h('dt', {}, 'Knows'), h('dd', {}, m.moves.join(', '))] : null)),
  h('div', {class: 'stats'}, h('p', {}, h('b', {}, 'Born with '), total >= 150 ? 'extraordinary talent.' : total >= 115 ? 'real talent.' : total >= 85 ? 'a fair share of talent.' : 'very little talent, and a big heart.', perfect ? ` ${fmt.many(perfect, 'perfect stat')}.` : ''),
    STAT_NAMES.map((name, i) => h('div', {}, name, h('u', {style: `--w:${m.ivs[i] / 31 * 100}%`}), h('em', {}, String(m.ivs[i])), h('small', {}, m.evs[i] ? `+${m.evs[i]} trained` : ''))))));
}

// ---- a picture to send to a friend: 1080 x 1350
async function poster() {
  await Promise.all([document.fonts.load('60px DotGothic16'), document.fonts.load('30px "M PLUS 1p"')]).catch(() => {});
  const c = h('canvas', {width: 1080, height: 1350}), g = c.getContext('2d'), t = result.type, s = save, all = Promise.all([picture('img/room.png'), picture('img/claude-anim.png'), ...s.party.map(m => m.species ? Promise.resolve(look(m, 'front')).then(picture).catch(() => null) : null)]), [back, me, ...mons] = await all;
  const rect = (x, y, w, k, f) => { g.fillStyle = f; g.fillRect(x, y, w, k); }, text = (str, x, y, size, color = '#2b2238', align = 'left', shade = null, max = 960) => { g.font = `${size}px DotGothic16`; while (g.measureText(str).width > max && size > 20) g.font = `${size -= 2}px DotGothic16`; g.textAlign = align; if (shade) { g.fillStyle = shade; g.fillText(str, x + 5, y + 5); } g.fillStyle = color; g.fillText(str, x, y); };
  g.imageSmoothingEnabled = false; rect(0, 0, 1080, 1350, '#24406b'); g.drawImage(back, 185, 0, 270, 160, 0, 0, 1080, 640); g.drawImage(me, 4 * 80, 0, 80, 80, 660, 208, 400, 400);
  rect(0, 600, 1080, 750, '#fffaf0'); rect(0, 600, 1080, 10, '#2b2238'); rect(0, 610, 1080, 10, '#e8762c'); rect(0, 620, 1080, 8, '#2b2238');
  rect(404, 48, 276, 124, '#12283a'); text('CLAUDE’S', 542, 104, 54, '#f2c33c', 'center'); text('LAB', 542, 158, 54, '#6fd0e0', 'center'); text(`${example ? 'Claude' : s.name || 'Trainer'} is`, 48, 706, 40, '#6a5a72'); text(t.title, 48, 800, 100, '#e8762c', 'left', '#2b2238'); text(t.line, 48, 862, 34);
  const cells = [[hoursText(s.minutes), 'played'], [`${s.badges.length} / 16`, 'badges'], [`${s.caught.length} / ${data.dex.length}`, 'caught'], [`${result.medals.filter(m => m.won).length} / ${result.medals.length}`, 'medals']];
  cells.forEach(([a, b], i) => { const x = 48 + i * 250; rect(x, 900, 234, 118, '#2b2238'); rect(x + 5, 905, 224, 108, '#f3e3c0'); text(a, x + 117, 960, 42, '#2b2238', 'center', null, 210); text(b, x + 117, 998, 26, '#6a5a72', 'center'); });
  rect(0, 1050, 1080, 300, '#a5d8cb'); rect(0, 1050, 1080, 6, '#2b2238'); const n = s.party.length; s.party.forEach((m, i) => { const x = 540 + (i - (n - 1) / 2) * 170; g.fillStyle = 'rgba(20,40,60,.22)'; g.beginPath(); g.ellipse(x, 1236, 62, 14, 0, 0, 7); g.fill(); if (mons[i]) g.drawImage(mons[i], x - 80, 1082, 160, 160); else text('?', x, 1200, 90, '#2d6b66', 'center'); text(called(m), x, 1284, 26, '#2b2238', 'center', null, 160); text(m.level ? `Lv. ${m.level}` : '', x, 1318, 24, '#2d6b66', 'center'); });
  const blob = await new Promise(ok => c.toBlob(ok, 'image/png')), file = new File([blob], 'claudes-lab.png', {type: 'image/png'});
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files: [file]})) { try { await navigator.share({files: [file]}); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = h('a', {href: URL.createObjectURL(blob), download: file.name}); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---- everybody: the boards, the road, the most and least loved
async function call(fn, body = {}) {
  const r = await fetch(`${API.url}/rest/v1/rpc/${fn}`, {method: 'POST', headers: {apikey: API.key, Authorization: 'Bearer ' + API.key, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  if (!r.ok) throw new Error(String(r.status)); const t = await r.text(); return t ? JSON.parse(t) : null;
}
// The road through the sixteen Gyms, in the order of the story
const ROAD = ['Kristiansand', 'Bergen', 'Sandnes', 'Stavanger', 'Poland', 'Málaga', 'Oslo', 'Knarvik', 'Drammen', 'Askøy', 'Bærum', 'Bømlo', 'Harøy', 'Reykjavik', 'Kirkenes', 'Conrad Mohrs Veg'];
const BOARDS = [['money', 'The Richest', 'Money in the pocket'], ['points', 'The Most Decorated', 'Medal points'], ['caught', 'The Fullest Shelf', 'Species caught'], ['pace', 'The Fastest', 'Time per badge, from three badges on'], ['minutes', 'No Sleep', 'Time played'], ['steps', 'The Longest Walk', 'Steps'],
  ['battles', 'Looking for Trouble', 'Trainer battles'], ['spent', 'The Big Spender', 'Money spent'], ['wild', 'Deepest in the Grass', 'Wild Pokémon met'], ['shiny', 'The Shiniest', 'Shiny Pokémon'], ['eggs', 'The Egg Farm', 'Eggs hatched'], ['fishAway', 'The Fish Are Winning', 'Fish that got away']];
const value = (k, v) => k === 'minutes' ? `${fmt.n0(Math.floor(v / 60))} h` : k === 'pace' ? hoursText(-v) : fmt.n0(v), nth = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'), nameOf = x => x.who || `Subject ${x.n}`;
const slotOf = id => Object.keys(data.mons).find(k => data.mons[k][0] === id), PUBLIC = ['leafing', 'torchbat', 'waffy'];
// The same save gets the same id on every device, and nobody can guess it from the page. Two players can have the same one, so the database puts it together with the name: a row = a player and a save.
async function journeyId(s = save) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`claudes-lab:${GAME}:${s.seal}`))), x = [...b.slice(0, 16)].map(v => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-8${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
}
// who this save's owner is on the boards: the name it went up with from this device, or else the name at the top
const whoIs = id => { const joined = store.get('sigma-lab-share'); return (joined && joined.id === id ? joined.who : myName()) || null; };
async function share(who) {
  const c = save.counters || {}, r = result.numbers, idOf = k => data.mons[k][0], id = await journeyId(), joined = store.get('sigma-lab-share');
  await call('lab_share', {p: {id, who, ...(joined && joined.id === id ? {was: joined.who} : {}), game: GAME, minutes: r.minutes, badges: r.badges, champion: r.champion, points: r.points, money: Math.min(save.money, 9999999), spent: c.spent || 0, steps: r.steps, wild: r.wild, battles: r.battles, eggs: r.eggs, fishAway: r.fishAway, shiny: r.shiny, type: r.type, habits: result.type.habits,
    starter: r.starter ? idOf(r.starter) : null, team: r.team.map(idOf), caught: save.caught.map(idOf), medals: r.medals}});
  store.set('sigma-lab-share', {id, who}); if (who) setName(who);
}
async function loadEverybody(update) {
  API = globalThis.LAB_API || API;
  const id = save && !example ? await journeyId() : null, joined = store.get('sigma-lab-share');
  if (update && joined && joined.id === id) await share(joined.who ? myName() || joined.who : '').catch(() => {});      // on the boards already: a newer save updates them by itself. Who chose no name there stays without
  try { const me = id || (joined && joined.id) || null; everybody = await call('lab_summary', {me, who: me && whoIs(me)}); } catch { return; }
  const e = everybody, box = $('everybody-here'); if (!e || !box) return;
  const kinds = new Map(), list = e.numbers || []; sortOut(list).forEach((x, i) => kinds.set(list[i].n, list[i].me && result && !example ? result.type.id : x.id)); const typeOf = x => kinds.get(x.n) || x.type;      // told again from everybody's newest numbers
  if (kinds.size) { e.types = {}; for (const k of kinds.values()) e.types[k] = (e.types[k] || 0) + 1; }
  const met = new Set(save ? save.seen : []), knows = k => met.has(+k) || PUBLIC.includes(data.mons[k][0]), kids = [], on = joined && e.road.some(x => x.me), panel = (title, sub, ...k) => h('div', {class: 'panel'}, h('h3', {}, title), sub ? h('p', {class: 'small'}, sub) : null, ...k);
  const small = x => { const k = slotOf(x); return k ? h('span', {class: knows(k) ? '' : 'dark', title: knows(k) ? data.mons[k][1] : 'You have not met this one'}, icon(k)) : null; };
  const bar = (left, name, n, max, more = {}) => h('li', {class: [more.you && 'you', more.dark && 'dark'].filter(Boolean).join(' ') || null}, left, h('span', {}, name), h('u', {style: `--w:${Math.round(100 * n / Math.max(1, max))}%`}), h('em', {}, more.text || fmt.n0(n)));
  const species = (x, n, max, text) => { const k = slotOf(x), ok = k && knows(k); return bar(k ? icon(k) : h('i'), ok ? data.mons[k][1] : '???', n, max, {dark: !ok, text}); };

  // the button that puts you up there
  const note = h('p', {role: 'status', class: 'small'}, 'Goes up: your name, or none, your numbers and the hour of play they are from, medals, team and what you have caught. Stays with you: nicknames, places, dates and the save itself.');
  if (save && !example) {
    const name = h('input', {id: 'who', maxlength: 20, placeholder: 'No name, just a number', autocomplete: 'nickname', value: joined && joined.id === id ? joined.who || '' : myName()}), press = async (ev, f) => { ev.target.disabled = true; try { await f(); room.burst(320, 100, 40); await loadEverybody(); } catch { ev.target.disabled = false; note.textContent = 'It did not get through. Try again in a moment.'; } };
    kids.push(h('div', {class: 'join panel'}, h('div', {}, h('h3', {}, on ? 'You are on the boards' : 'Put yourself on the boards'), note), h('label', {}, 'Name', name), h('button', {class: on ? '' : 'big', onclick: ev => press(ev, () => share(tidy(name.value)))}, on ? 'CHANGE NAME' : 'COUNT ME IN'), on ? h('button', {class: 'quiet', onclick: ev => press(ev, async () => { await call('lab_remove', {gone: id, who: whoIs(id)}); store.set('sigma-lab-share', null); })}, 'Take me down') : null));
  } else kids.push(h('div', {class: 'join panel'}, h('div', {}, h('h3', {}, e.players ? 'There is room for one more' : 'Nobody is up here yet'), h('p', {class: 'small'}, 'Give Claude your save, and you can put yourself on the boards.')), giveButton('GIVE HIM YOUR SAVE')));

  if (e.players) {
    const km = e.steps * .75 / 1000;
    kids.push(h('dl', {class: 'sums'}, [[e.players, e.players === 1 ? 'Trainer' : 'Trainers'], [Math.floor(e.minutes / 60), 'hours played'], [e.money, 'money, if you put it all in one pile'], [e.steps, `steps, or ${km < 2500 ? Math.max(1, Math.round(100 * km / 2500)) + '% of' : (km / 2500).toFixed(1) + ' times'} the road from Lindesnes to Nordkapp`]].map(([n, t]) => h('div', {}, h('dd', {}, fmt.n0(n)), h('dt', {}, t)))));
    // where everybody is
    const at = Array.from({length: 17}, (_, i) => e.road.filter(x => x.badges === i)), full = Math.max(...at.slice(0, 16).map(a => a.length)), stuck = at.slice(0, 16).findIndex(a => a.length === full);
    const strip = h('div', {class: 'road', tabindex: '0', role: 'group', 'aria-label': 'The road through the sixteen Gyms'}, at.map((a, i) => { const own = a.findIndex(x => x.me); if (own > 0) a.unshift(a.splice(own, 1)[0]);
      return h('div', {class: 'stop' + (a.some(x => x.me) ? ' here' : '')}, h('div', {class: 'crowd'}, a.length > 5 ? h('b', {}, `+${a.length - 5}`) : null, a.slice(0, 5).reverse().map(x => h('div', {class: 'pin' + (x.me ? ' me' : ''), title: nameOf(x)}, h('span', {}, (x.champion ? '♛ ' : '') + (x.who || '#' + x.n)), x.starter ? icon(slotOf(x.starter)) : h('i', {class: 'icon'})))), h('i', {class: 'mark'}, String(i)), h('small', {}, i < 16 ? ROAD[i] : 'All sixteen')); }));
    kids.push(h('div', {class: 'panel wide'}, h('h3', {}, 'Where everybody is'), h('p', {class: 'small'}, e.players >= 4 && full >= 2 ? `The crowd is in front of the Gym in ${ROAD[stuck]}. ${full} of you. What is going on in there?` : 'The number is badges. The name is the Gym you are on your way to.'), strip));
    const trips = (e.journeys || []).filter(p => p.points && p.points.length); if (trips.length) kids.push(journey(h, trips, nameOf, x => x ? icon(slotOf(x)) : h('i', {class: 'icon'})));
    // the boards
    kids.push(h('h3', {class: 'sub2'}, 'The boards'), h('div', {class: 'boards'}, BOARDS.filter(([k]) => e.boards[k]).map(([k, title, sub]) => { const b = e.boards[k]; return h('div', {class: 'board'}, h('h4', {}, title), h('p', {class: 'small'}, sub), h('ol', {}, b.top.map(x => h('li', {class: (x.place === 1 ? 'first' : '') + (x.me ? ' me' : ''), value: x.place}, h('b', {}, String(x.place)), h('span', {}, nameOf(x)), h('em', {}, value(k, x.v))))), b.mine && !b.top.some(x => x.me) ? h('p', {class: 'mine'}, `You are ${nth(b.mine.place)} of ${b.of}: ${value(k, b.mine.v)}`) : null); })));
    // loved, and not
    const all = Object.entries(e.mons).map(([x, [teams, boxes]]) => ({x, teams, boxes: Math.max(boxes, teams)})), loved = [...all].sort((a, b) => b.teams - a.teams || b.boxes - a.boxes).filter(m => m.teams).slice(0, 8), least = Math.max(2, Math.ceil(e.players / 8)), left = all.filter(m => m.boxes >= least && !loved.includes(m)).sort((a, b) => a.teams / a.boxes - b.teams / b.boxes || b.boxes - a.boxes).slice(0, 8), never = data.dex.filter(k => !e.mons[data.mons[k][0]]), panels = [];
    if (loved.length) panels.push(panel('The most loved', 'In the most teams right now', h('ul', {class: 'bars'}, loved.map(m => species(m.x, m.teams, loved[0].teams)))));
    if (left.length) panels.push(panel('Left in the box', 'Many caught them. Hardly anybody uses them', h('ul', {class: 'bars'}, left.map(m => species(m.x, m.boxes, Math.max(...left.map(q => q.boxes)), `${m.teams}/${m.boxes}`))), h('p', {class: 'small'}, 'In a team / caught. They would like a word with you.')));
    const st = Object.entries(e.starters).sort((a, b) => b[1] - a[1]), ty = Object.entries(e.types).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (st.length) panels.push(panel('Where it began', 'First Pokémon', h('ul', {class: 'bars'}, st.map(([k, n]) => species(k, n, st[0][1]))), never.length && e.players >= 3 ? [h('h3', {style: 'margin-top:20px'}, `${never.length} nobody has caught`), h('p', {class: 'small'}, 'Be the first.'), h('div', {class: 'few'}, never.slice(0, 10).map(k => small(data.mons[k][0])))] : null));
    const rare = data.medals.filter(m => e.medals[m.id]).sort((a, b) => e.medals[a.id] - e.medals[b.id]).slice(0, 5), iconOf = x => { const k = slotOf(x); return k ? data.mons[k][2] : null; };
    panels.push(panel('What kind of people you are', 'Claude’s diagnoses', h('ul', {class: 'bars words'}, ty.map(([k, n]) => bar(null, TYPE_NAMES[k] || k, n, ty[0][1], {you: result && !example && k === result.type.id})))));
    if (rare.length) kids.push(h('div', {class: 'two'}, panels), h('div', {class: 'panel wide'}, h('h3', {}, 'The rarest medals'), h('div', {class: 'rare'}, rare.map(m => { const mine = result && !example && result.medals.find(q => q.id === m.id).won, hide = m.hidden && !mine; return h('div', {class: mine ? 'me' : ''}, medal({...m, won: !hide}, icons, iconOf), h('div', {}, h('b', {}, hide ? '???' : m.t), h('p', {class: 'small'}, `${e.medals[m.id]} of ${e.players} ${e.medals[m.id] === 1 ? 'has' : 'have'} it${mine ? '. You do!' : ''}`))); })))); else kids.push(h('div', {class: 'two'}, panels));
    kids.push(h('h3', {class: 'sub2'}, 'Last through the tube'), h('div', {class: 'subjects'}, e.cards.map(c => h('div', {class: 'subject' + (c.me ? ' me' : '')}, h('b', {}, nameOf(c)), h('p', {}, `${TYPE_NAMES[typeOf(c)] || ''}${c.champion ? ', Champion' : ''}`), h('p', {class: 'small'}, `${hoursText(c.minutes)}, ${fmt.many(c.badges, 'badge')}, ${c.caught} caught`), h('div', {}, c.team.map(small))))));
  }
  box.replaceChildren(section('everyone', 'Everybody', null, ...kids)); if (!$('signs').querySelector('[href="#everyone"]')) $('signs').append(h('a', {href: '#everyone'}, 'Everybody'));
  const here = box.querySelector('.stop.here'), road = box.querySelector('.road'); if (here && road) road.scrollLeft = here.offsetLeft - road.clientWidth / 2 + 30;
}

addEventListener('sigma-name', async ev => {                          // changed at the top of the page: the row on the boards gets the new name too
  if (!everybody || busy) return; const joined = store.get('sigma-lab-share');
  if (ev.detail && joined && joined.who && joined.who !== ev.detail && save && !example && joined.id === await journeyId()) await share(ev.detail).catch(() => {}); loadEverybody();
});

// ---- the door opens
$('file').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) take(f); });
let over = 0; const files = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (files(e)) { e.preventDefault(); if (!over++) { $('dropping').classList.add('on'); room.emote('!', 3); } } });
addEventListener('dragover', e => e.preventDefault()); addEventListener('dragleave', e => { if (files(e) && --over <= 0) { over = 0; $('dropping').classList.remove('on'); } });
addEventListener('drop', e => { e.preventDefault(); over = 0; $('dropping').classList.remove('on'); const f = e.dataTransfer?.files?.[0]; if (f && data) take(f); });
async function showExample() {
  const x = await (await fetch('example.json')).json(), on = new Set(x.flags); await open({...x, flag: n => on.has(n), variable: v => x.variables[v] || 0}, true);
}
(async () => {
  const [d, ic] = await Promise.all([fetch('data.json').then(r => r.json()), picture('img/icons.png')]); data = d; icons = ic;
  const known = store.get('sigma-lab');
  choices(giveButton('GIVE HIM YOUR SAVE'), h('button', {onclick: showExample}, 'SEE AN EXAMPLE'), whereButton());
  $('lab').replaceChildren(h('div', {id: 'everybody-here'})); loadEverybody();
  await say(known ? `You came back${known.name ? ', ' + known.name : ''}! Last time you had ${known.numbers.badges === 1 ? '1 badge' : known.numbers.badges + ' badges'}. Did you bring me something newer?` : 'Oh, a visitor! I am Claude. Give me your save, and I will tell you what kind of Trainer you are.');
})().catch(e => { console.error(e); $('says').textContent = 'My computer will not start. Try to load the page again.'; });
