// The battle page: choose a format, a team and somebody to fight, then fight. The engine (engine.js) runs in a worker of its own.
import { load, D, h, fill, id, label, store, raw, spoil, pic, NATURES, FACES, face, faceOf, cleanFace, popup, closePop, hideTip } from "./base.js";
import { loadWords } from "./words.js";
import { Battle } from "./battle.js";
import { builder, teams, saveTeams, setsOf, fromSet, formatButton, teamButton } from "./builder.js";
import { Host, Guest, newCode, cleanCode } from "./room.js";
import { name as myName, open as openName, tidy } from "../guide/name.js";

const main = document.getElementById("main");
// Not open yet: ?showdown once opens it on this device (as ?trainers and ?music do on the front page), ?showdown=0 closes it.
const OPEN = (() => { const m = location.search.match(/[?&]showdown(?:=([01]))?(?:&|$)/); try { if (m) { if (m[1] === "0") localStorage.removeItem("sigma-showdown-open"); else localStorage.setItem("sigma-showdown-open", "1"); } return localStorage.getItem("sigma-showdown-open") === "1"; } catch (e) { return !!m && m[1] !== "0"; } })();
const TABS = [["../", "HOME", ""], ["../guide/#walkthrough", "WALKTHROUGH", "pink"], ["../guide/#trainers", "TRAINERS", "blue"], ["../#pokedex", "POKEDEX", "sky"], ["./", "SHOWDOWN", "pink"], ["../guide/#faq", "FAQ", ""], ["../lab/", "CLAUDE'S LAB", "blue"], ["../play/", "GET GLORY", "pink"]].filter(t => OPEN || t[1] !== "SHOWDOWN");
function top() {
  const nav = document.getElementById("tabs"); fill(nav, ...TABS.map(([to, text, c]) => h("a", {href: to, "data-c": c || null, "aria-current": text === "SHOWDOWN" ? "page" : null}, text))); nav.querySelector("[aria-current]")?.scrollIntoView({block: "nearest", inline: "center"});
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) { /* private window */ } }, theme = raw("sigma-theme") || "auto";
  fill(document.getElementById("daynight"), ...[["auto", "AUTO"], ["light", "DAY"], ["dark", "NIGHT"]].map(([v, t]) => h("button", {type: "button", "aria-pressed": String(theme === v), onclick: () => { set("sigma-theme", v === "auto" ? "" : v); if (v === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; top(); }}, t)));
  fill(document.getElementById("spoilers"), ...[["", "VISIBLE"], ["1", "NAMES ONLY"], ["2", "NONE"]].map(([v, t]) => h("button", {type: "button", "aria-pressed": String(spoil.mode === v), onclick: () => { spoil.mode = v; set("sigma-nospoil", v); top(); if (battle) { battle.box.querySelectorAll("[data-key], [data-f]").forEach(b => { delete b.dataset.key; delete b.dataset.f; }); battle.draw(); battle.ask(); } if (D && here !== "battle") route(); }}, t)));
}

// ---------------------------------------------------------------- the engine
let worker = null, asks = 0;
const waiting = new Map(), hear = {};                                   // answers by number; everything else by its kind
function engine() {
  if (worker) return worker;
  worker = new Worker("engine.js"); worker.postMessage({type: "data", data: D});
  worker.onmessage = e => { const m = e.data; if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else if (hear[m.type]) hear[m.type](m); };
  worker.onerror = e => { console.error(e); trouble("The battle engine stopped. Reload the page."); };
  return worker;
}
const tell = m => engine().postMessage(m), ask = m => new Promise(ok => { const n = ++asks; waiting.set(n, ok); tell({...m, id: n}); });
const check = (format, team) => ask({type: "check", format, team}).then(m => m.problems), readyMade = format => ask({type: "random", format}).then(m => m.team);
const trouble = text => main.prepend(h("p", {class: "notice", role: "alert"}, text));
hear.crash = m => { console.error(m.text); trouble("Something went wrong in the battle engine. Reload the page to go on."); };

// ---------------------------------------------------------------- the rooms: Home, Teambuilder, Tiers and the battle, each with a tab as on Showdown
let battle = null, room = null, build = null, fightBox = null, gone = false;      // gone: the player closed the battle, what still comes from it is not shown
const pick = {get format() { const f = store.get("sigma-showdown-format", "random"); return D.formats.some(x => x.id === f) ? f : "random"; }, set format(v) { store.set("sigma-showdown-format", v); }, get level() { return store.get("sigma-showdown-level", "hard"); }, set level(v) { store.set("sigma-showdown-level", v); }};
const F = () => D.formats.find(f => f.id === pick.format), me = () => tidy(myName()) || "You", myFace = () => cleanFace(store.get("sigma-showdown-face", "")) || faceOf(me());
const curTeam = () => teams()[store.get("sigma-team-cur", 0) || 0], myTeam = () => setsOf(curTeam());
const battleHash = () => room instanceof Guest ? "#room=" + room.code : "#battle";
let here = "";
function show(view, ...kids) {
  closePop(); hideTip(); here = view; const b = view === "battle"; document.body.classList.toggle("fighting", b); document.title = (b && battle ? battle.names.p1 + " vs. " + battle.names.p2 + " | " : "") + "Showdown | Council of the Sigma";
  const on = id => here === id || here === "room" && id === "battle", tab = (id, to, text, x) => h("span", {class: "rt" + (on(id) ? " on" : "")}, h("a", {href: to, "aria-current": on(id) ? "page" : null}, text), x || null);
  const names = battle && `${battle.names.p1} v. ${battle.names.p2}`;
  fill(main, h("div", {class: "rooms", role: "navigation", "aria-label": "Showdown"}, tab("home", "#", "Home"), tab("teams", "#teams", "Teambuilder"), tab("tiers", "#tiers", "Tiers"), battle || room ? tab("battle", battleHash(), battle ? names : "Room", h("button", {type: "button", class: "x", "aria-label": "Close the battle", onclick: closeBattle}, "×")) : null),
    h("div", {id: "say"}), b ? fightBox : h("section", {class: "room r-" + view}, kids)); drawBanner(); const now = main.querySelector(".rt.on"), bar = now && now.parentElement; if (bar) bar.scrollLeft = now.offsetLeft + now.offsetWidth - bar.clientWidth;
}
/** The × on the battle's tab: gone when it is over; asks first when it runs. */
function closeBattle(e) {
  if (battle && !battle.ended && !e.target.dataset.sure) { e.target.dataset.sure = 1; e.target.textContent = "Forfeit?"; return; }
  if (battle && !battle.ended) battle.forfeit(); gone = true; store.set("sigma-showdown-battle", null); battle = null; if (room) return leave(); go("#");
}
const go = hash => { if (location.hash === hash || (hash === "#" && !location.hash)) route(); else location.hash = hash; };
const win = (title, ...kids) => h("section", {class: "win"}, h("h2", {}, title), h("div", {class: "in"}, kids));
const icons = keys => h("div", {class: "icons"}, keys.map(k => h("span", {title: label(k)}, pic(k))));

/** The menu on the left: who you are, the format, the team, and the buttons. o = {fixed, buttons, note} */
function menu(o) {
  const f = o.format, msg = h("p", {class: "bad", role: "status"}, o.note || ""), redraw = o.redraw;
  const ready = async () => { if (f.random) return null; const team = myTeam(), bad = await check(f.id, team); if (!bad.length) return team; fill(msg, team.length ? "Your team is not ready: " + bad[0] : "Choose a team first."); return false; };
  const faces = h("button", {type: "button", class: "me", "aria-haspopup": "true", onclick: () => popup(faces, "facepop", h("h4", {}, "WHO ARE YOU?"), h("div", {class: "faces"}, FACES.map(x => h("button", {type: "button", "aria-label": x, "aria-pressed": String(x === myFace()), onclick: () => { store.set("sigma-showdown-face", x); closePop(); redraw(); }}, face(x)))), h("button", {type: "button", class: "small", onclick: () => { closePop(); openName(); }}, myName() ? "Change your name" : "Choose a name"))}, face(myFace()), h("b", {}, me() === "You" ? "Choose name" : me()));
  return h("div", {class: "menu"}, faces, h("div", {class: "grp"}, h("label", {}, "Format:", o.fixed ? h("button", {type: "button", class: "select", disabled: true}, h("b", {}, f.name)) : formatButton(f.id, x => { pick.format = x; redraw(); })), h("label", {}, "Team:", teamButton({format: f.id, pick: redraw, random: () => readyMade(f.id).then(t => { const list = teams(); list.unshift({name: `${f.name} ${list.length + 1}`, format: f.id, mons: t.map(x => fromSet(x.species, x))}); saveTeams(list); store.set("sigma-team-cur", 0); redraw(); })})), o.more || null, msg, o.buttons.map(([text, small, act, cls, any]) => h("button", {type: "button", class: "huge " + (cls || ""), onclick: async () => { const t = any ? null : await ready(); if (t !== false) act(t); }}, h("b", {}, text), h("small", {}, small)))),
    h("div", {class: "grp links"}, h("a", {class: "mbtn a", href: "#teams"}, "Teambuilder"), h("a", {class: "mbtn b", href: "#tiers"}, "Tiers"), o.links || null));
}
function lobby(note) {
  const old = store.get("sigma-showdown-battle"), saved = old && old.v === D.v.name && !battle && !room ? old : null, f = F(), out = [...new Set((f.out || []).flatMap(l => D.tiers[l]))];
  const easy = h("input", {type: "checkbox", checked: pick.level === "easy", onchange: () => { pick.level = easy.checked ? "easy" : "hard"; }});
  const join = h("button", {type: "button", class: "mbtn c", "aria-haspopup": "true", onclick: () => { const code = h("input", {type: "text", maxlength: 8, placeholder: "The code", "aria-label": "The room's code", autocomplete: "off"}); popup(join, "joinpop", h("form", {class: "line", onsubmit: e => { e.preventDefault(); const c = cleanCode(code.value); if (c.length === 6) { closePop(); go("#room=" + c); } }}, code, h("button", {type: "submit"}, "Join"))); }}, "Join a friend");
  show("home", menu({format: f, redraw: () => lobby(), note, more: h("label", {class: "chk"}, easy, " Go easy on me"), links: join, buttons: [
    ["Battle!", "Against the computer", team => begin({format: f.id, ai: "p2", level: pick.level, players: [{name: me(), team}, {name: "Computer"}]})], ["Challenge a friend", "Get a link to send", makeRoom, "blue"]]}),
    h("div", {class: "wins"}, saved ? win("Your battle", h("p", {}, "You were in the middle of a battle against the computer."), h("div", {class: "line"}, h("button", {type: "button", class: "btn primary", onclick: () => begin(saved.o, saved.choices)}, "Go on"), h("button", {type: "button", onclick: () => { store.set("sigma-showdown-battle", null); lobby(); }}, "Forget it"))) : null,
      win(f.name, h("p", {}, f.say), f.atMost ? [h("h4", {}, "Restricted: two at most"), icons(D.tiers.restricted)] : null, out.length ? [h("h4", {}, "Not allowed"), icons(out)] : null, h("p", {}, h("a", {href: "#tiers"}, "Who may play where"))),
      win("The rules", h("p", {}, `Everything is as in ${D.v.name} (${D.v.date}): our Pokémon, moves, Abilities, items and numbers.`), h("ul", {}, h("li", {}, "A Mega holds its stone and is Mega from the first turn. One stone a team, as the game gives you."), D.v.notes.map(x => h("li", {}, x))), h("p", {class: "muted"}, "Hold the mouse over anything in a battle to read about it. On a phone, press and hold."))));
}
function tierPage() {
  const list = keys => h("div", {class: "tiers"}, keys.map(k => h("span", {class: "tm"}, pic(k), label(k)))), only = D.tiers.ubers.filter(k => !D.tiers.restricted.includes(k));
  show("tiers", D.tiers.proposal ? h("p", {class: "notice"}, "These lists are a proposal and may still change.") : null, win(`Restricted (${D.tiers.restricted.length})`, h("p", {}, "Not in OU and VGC. At most two on a team in VGC Restricted. All of them may play in Ubers and Random Singles."), list(D.tiers.restricted)), win("Also out of OU", list(only)), D.tiers.ag.length ? win("AG", h("p", {}, "Anything goes: too strong for every format here."), list(D.tiers.ag)) : null,
    win("For all teams", h("ul", {}, ["One of each Pokémon, and one Mega Stone at most.", "Only items, moves and Abilities one can have in " + D.v.name + ".", "Singles: level 100, one foe asleep at a time, no one-hit KO and no evasion moves.", "Doubles: level 50, every item once, bring six and pick four."].map(x => h("li", {}, x)))));
}
function teamRoom() {
  const box = h("div", {class: "builder"}); show("teams", box);
  build = builder(box, {problems: check, random: readyMade, fight: f => { if (room) return go(battleHash()); pick.format = f; go("#"); }});
}

// ---------------------------------------------------------------- a battle with this browser's engine (the computer, or as a room's host)
const enter = make => { fightBox = h("div", {class: "arenabox"}); battle = make(fightBox); show("battle"); history.replaceState(null, "", location.pathname + location.search + battleHash()); window.scrollTo(0, 0); };
function begin(o, replay) {
  const host = room instanceof Host ? room : null, names = {p1: o.players[0].name, p2: o.players[1].name}, faces = {p1: o.players[0].face || myFace(), p2: o.players[1].face || "claude"};
  const mk = () => { enter(box => new Battle(box, {me: "p1", names, faces, chat: host ? t => host.chat(t) : null, format: o.format, choose: text => tell({type: "choose", side: "p1", choice: text}), undo: host ? () => tell({type: "undo", side: "p1"}) : null, forfeit: () => tell({type: "forfeit", side: "p1"}),
      over: () => { if (host) battle.waitText = ""; }, again: host ? [["Rematch", () => { banner(""); host.answer("rematch"); begin({...o, seed: undefined, players: o.players.map(p => ({...p}))}); }, "same teams"], ["Leave the room", leave]] : [["Rematch", () => begin({...o, seed: undefined}), "same format"], ["Main menu", () => { battle = null; go("#"); }]]})); };
  hear.update = u => { if (u.side === "p1") { if (gone) return; if (!battle || u.all) mk(u); battle.update(u); } else if (host) host.update(u); };
  hear.waiting = m => { if (!host) return; if (m.side === "p2") host.answer("got"); else if (battle) battle.ask(); };
  hear.error = m => { if (m.side === "p1") battle && battle.refused(m.text); else if (host) host.answer("error", m.text); };
  hear.undone = m => { if (m.side === "p1") battle && battle.refused("Choose again."); else if (host) host.answer("undone"); };
  hear.saved = s => store.set("sigma-showdown-battle", host || s.ended ? null : {v: D.v.name, o: s.o, choices: s.choices});
  hear.refused = r => { if (r.player === 1 && host) host.refuse(r.problems); else { battle = null; lobby("Your team is not ready: " + r.problems.join(" ")); } };
  battle = null; gone = false; tell({type: "start", ...o, replay: replay || []});
}

// ---------------------------------------------------------------- a room
const STATE = {open: "", cut: "The line was cut. Trying again.", lost: "No connection. Reload the page to try again.", refused: "The room could not be opened."};
const AWAY = "Your friend is away. The battle waits.", away = b => { if (b && bannerText !== AWAY) banner(AWAY); else if (!b && bannerText === AWAY) banner(""); };
let bannerText = ""; const drawBanner = () => { const b = document.getElementById("say"); if (b) fill(b, bannerText ? h("p", {id: "banner", class: "notice", role: "status"}, bannerText) : null); }, banner = text => { bannerText = text || ""; drawBanner(); };
function leave() { if (room) room.close(); room = null; battle = null; banner(""); history.replaceState(null, "", location.pathname + location.search); lobby(); }
// a team that came over the line: only the shape we know, before the engine looks at it
const nums = (l, max, or) => [0, 1, 2, 3, 4, 5].map(i => { const n = Math.floor(Number((l || [])[i])); return n >= 0 && n <= max ? n : or; });
const cleanTeam = t => t.slice(0, 6).filter(s => s && typeof s === "object").map(s => ({species: id(s.species), item: id(s.item), ability: String(s.ability || "").slice(0, 40), moves: (Array.isArray(s.moves) ? s.moves : []).slice(0, 4).map(id), nature: NATURES[s.nature] ? s.nature : "Serious", evs: nums(s.evs, 252, 0), ivs: nums(s.ivs, 31, 31), gender: s.gender === "M" || s.gender === "F" ? s.gender : "", level: 100}));
let roomPage = null;                                                    // what the room's tab shows before the battle
const inRoom = make => { roomPage = make; make(); };
function makeRoom(team) {
  const code = newCode(), link = `${location.origin}${location.pathname}?showdown#room=${code}`, f = F(), mine = me() === "You" ? "Host" : me(), my = myFace();
  battle = null; room = new Host({code, format: f.id, name: mine, face: my, version: D.v.name, on: {
    state: s => banner(STATE[s]), away, chat: t => battle && battle.said("p2", t),
    friend: (n, t, x) => { if (!f.random && !Array.isArray(t)) return false; const theirs = tidy(n) || "Friend"; begin({format: f.id, players: [{name: mine, team, face: my}, {name: theirs === mine ? theirs + " 2" : theirs, team: f.random ? null : cleanTeam(t), face: cleanFace(x) || faceOf(theirs)}]}); return true; },
    choice: text => tell({type: "choose", side: "p2", choice: text}), undo: () => tell({type: "undo", side: "p2"}), giveup: () => tell({type: "forfeit", side: "p2"}), rematch: () => { banner("Your friend wants a rematch."); }}});
  inRoom(() => { const share = h("button", {type: "button", class: "btn primary", onclick: () => { if (navigator.share && matchMedia("(pointer: coarse)").matches) navigator.share({title: "Battle me!", url: link}).catch(() => {}); else navigator.clipboard.writeText(link).then(() => { share.textContent = "Copied"; }); }}, "Copy the link");
    show("room", win("Challenge a friend: " + f.name, h("p", {}, "Send this link. The battle starts when your friend has a team."), h("div", {class: "roomcode"}, code), h("p", {class: "linkline"}, link), h("div", {class: "line mid"}, share, h("button", {type: "button", onclick: leave}, "Cancel")), h("p", {class: "mid", role: "status"}, h("i", {}, "Waiting for your friend"), h("span", {class: "dots"})), h("p", {class: "muted"}, "Keep this page open: your browser runs the battle."))); });
  history.replaceState(null, "", location.pathname + location.search + "#battle");
}
function enterRoom(code) {
  let info = null, asked = false; battle = null;
  const wait = text => inRoom(() => show("room", win("Room " + code, h("p", {class: "mid"}, text, " ", h("span", {class: "dots"})), h("div", {class: "line mid"}, h("button", {type: "button", onclick: leave}, "Leave")))));
  const nobody = setTimeout(() => { if (!info) wait("Nobody is in this room yet. Your friend must have the page open"); }, 9000);
  const join = team => { asked = true; wait("Your team is in. The battle starts now"); room.join(me() === "You" ? "Friend" : me(), team, myFace()); };
  room = new Guest({code, on: {
    state: s => banner(STATE[s]), away: b => { if (battle && !battle.ended) away(b); }, chat: t => battle && battle.said("p1", t),
    room: r => { clearTimeout(nobody); if (info) return; info = r; if (r.full) { wait("This room is full."); return; }
      if (r.version !== D.v.name) return wait(`Your friend plays by the rules of ${r.version}, you have ${D.v.name}. Reload both pages.`);
      if (r.on) return; const f = D.formats.find(x => x.id === r.format); if (!f) return; if (f.random) return join(null); pick.format = f.id; teamPage(f, r.name); },
    refused: p => { asked = false; const f = D.formats.find(x => x.id === info.format); teamPage(f, info.name, p[0]); },
    update: u => { if (!battle || u.all) { const f = info ? info.format : "random"; if (!f) return; const host = info ? tidy(info.name) || "Host" : "Host";
        enter(box => new Battle(box, {me: "p2", names: {p1: host, p2: me()}, faces: {p1: cleanFace(info && info.face) || faceOf(host), p2: myFace()}, format: f, chat: t => room.chat(t), choose: t => room.choose(t), undo: () => room.say("undo", {}), forfeit: () => room.say("giveup", {}), over: () => {}, again: [["Ask for a rematch", () => { room.say("rematch", {}); battle.box.querySelector(".endrow").replaceChildren("Asked. Your friend starts it."); }, "same teams"], ["Leave the room", leave]]})); }
      battle.update(u); },
    error: t => battle && battle.refused(t), undone: () => battle && battle.refused("Choose again."), got: () => battle && battle.ask(), rematch: () => banner(""), bye: () => { banner("Your friend closed the room."); }}});
  wait("Looking for your friend");
  const teamPage = (f, who, bad) => inRoom(function draw() { const n = tidy(who) || "Your friend";
    show("room", menu({format: f, fixed: true, redraw: () => roomPage(), note: bad ? "Not ready: " + bad : "", buttons: [["Accept", "Battle " + n, t => { if (!asked) join(t); }], ["Reject", "Leave the room", leave, "blue"]].map((b, i) => i ? [...b, "any"] : b)}), h("div", {class: "wins"}, win(n + " wants to battle!", h("p", {}, h("b", {}, f.name), ". ", f.say), h("p", {}, "Choose your team on the left, or build one in the Teambuilder. This room waits in its tab.")))); });
}

// ---------------------------------------------------------------- start
function route() {
  const m = location.hash.match(/^#room=([\w-]+)/i), at = location.hash;
  if (m) { const c = cleanCode(m[1]); if (room && room.code === c) return battle ? show("battle") : roomPage(); if (room) room.close(); room = null; return c.length === 6 ? enterRoom(c) : lobby("That link has no room in it."); }
  if (at === "#battle" && battle) return show("battle"); if (at === "#battle" && room) return roomPage();
  if (at === "#tiers") return tierPage(); if (at === "#teams") return teamRoom(); lobby();
}
top();
if (!OPEN) fill(main, h("p", {class: "wait"}, "Not open yet. ", h("a", {href: "../"}, "Back to the front page.")));
else Promise.all([load(), loadWords()]).then(() => { engine(); route(); addEventListener("hashchange", route); addEventListener("sigma-name", () => { if (here === "home" || here === "room" && !battle && room instanceof Guest) route(); }); }).catch(e => { console.error(e); fill(main, h("p", {class: "wait"}, "The page could not load its data. Check your connection and reload.")); });
addEventListener("beforeunload", e => { if (room instanceof Host && battle && !battle.ended) e.preventDefault(); });
