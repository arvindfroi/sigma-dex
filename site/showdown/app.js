// The battle page: choose a format, a team and somebody to fight, then fight. The engine (engine.js) runs in a worker of its own.
import { load, D, h, fill, id, label, store, raw, spoil, pic, NATURES } from "./base.js";
import { loadWords } from "./words.js";
import { Battle } from "./battle.js";
import { builder, teams, toSet, exportTeam } from "./builder.js";
import { Host, Guest, newCode, cleanCode } from "./room.js";
import { name as myName, tidy } from "../guide/name.js";

const main = document.getElementById("main");
// Not open yet: ?showdown once opens it on this device (as ?trainers and ?music do on the front page), ?showdown=0 closes it.
const OPEN = (() => { const m = location.search.match(/[?&]showdown(?:=([01]))?(?:&|$)/); try { if (m) { if (m[1] === "0") localStorage.removeItem("sigma-showdown-open"); else localStorage.setItem("sigma-showdown-open", "1"); } return localStorage.getItem("sigma-showdown-open") === "1"; } catch (e) { return !!m && m[1] !== "0"; } })();
const TABS = [["../", "HOME", ""], ["../guide/#walkthrough", "WALKTHROUGH", "pink"], ["../guide/#trainers", "TRAINERS", "blue"], ["../#pokedex", "POKEDEX", "sky"], ["./", "SHOWDOWN", "pink"], ["../guide/#faq", "FAQ", ""], ["../lab/", "CLAUDE'S LAB", "blue"], ["../play/", "GET GLORY", "pink"]].filter(t => OPEN || t[1] !== "SHOWDOWN");
function top() {
  const nav = document.getElementById("tabs"); fill(nav, ...TABS.map(([to, text, c]) => h("a", {href: to, "data-c": c || null, "aria-current": text === "SHOWDOWN" ? "page" : null}, text))); nav.querySelector("[aria-current]")?.scrollIntoView({block: "nearest", inline: "center"});
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) { /* private window */ } }, theme = raw("sigma-theme") || "auto";
  fill(document.getElementById("daynight"), ...[["auto", "AUTO"], ["light", "DAY"], ["dark", "NIGHT"]].map(([v, t]) => h("button", {type: "button", "aria-pressed": String(theme === v), onclick: () => { set("sigma-theme", v === "auto" ? "" : v); if (v === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = v; top(); }}, t)));
  fill(document.getElementById("spoilers"), ...[["", "VISIBLE"], ["1", "NAMES ONLY"], ["2", "NONE"]].map(([v, t]) => h("button", {type: "button", "aria-pressed": String(spoil.mode === v), onclick: () => { spoil.mode = v; set("sigma-nospoil", v); top(); if (battle) { battle.box.querySelectorAll("[data-key]").forEach(b => delete b.dataset.key); battle.draw(); battle.ask(); } else if (D) lobby(); }}, t)));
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
const trouble = text => { const p = h("p", {class: "notice", role: "alert"}, text); main.prepend(p); };
hear.crash = m => { console.error(m.text); trouble("Something went wrong in the battle engine. Reload the page to go on."); };

// ---------------------------------------------------------------- the lobby
let battle = null, room = null, build = null;
const pick = {get format() { const f = store.get("sigma-showdown-format", "random"); return D.formats.some(x => x.id === f) ? f : "random"; }, set format(v) { store.set("sigma-showdown-format", v); }, get foe() { return store.get("sigma-showdown-foe", "computer"); }, set foe(v) { store.set("sigma-showdown-foe", v); }, get level() { return store.get("sigma-showdown-level", "hard"); }, set level(v) { store.set("sigma-showdown-level", v); }};
const F = () => D.formats.find(f => f.id === pick.format), me = () => tidy(myName()) || "You";
const seg = (label, list, now, on) => h("div", {class: "seg", role: "group", "aria-label": label}, list.map(([v, t, s]) => h("button", {type: "button", "aria-pressed": String(now === v), onclick: () => on(v)}, h("b", {}, t), s ? h("small", {}, s) : null)));
const frame = (title, say, ...kids) => { document.title = "Showdown | Council of the Sigma"; fill(main, h("section", {class: "top thin"}, h("h2", {class: "box"}, title), h("div", {class: "box dlg"}, say)), h("section", {class: "bottom", "data-c": "pink"}, h("div", {class: "box"}, h("div", {class: "page"}, kids)))); };
const myTeam = () => { const t = teams()[store.get("sigma-team-cur", 0) || 0]; return t ? t.mons.filter(m => m.species).map(toSet) : []; };

function lobby(note) {
  battle = null; document.body.classList.remove("fighting");
  const old = store.get("sigma-showdown-battle"), guest = room instanceof Guest, saved = old && old.v === D.v.name && !guest ? old : null, f = F();
  const teamBox = h("div", {class: "builder"}), start = h("button", {type: "button", class: "btn primary go"}, pick.foe === "friend" ? "MAKE A ROOM" : "BATTLE!"), msg = h("p", {class: "bad", role: "status"});
  start.addEventListener("click", async () => {
    const team = f.random ? null : myTeam(); if (team) { const bad = await check(f.id, team); if (bad.length) { msg.textContent = team.length ? "Your team is not ready: " + bad[0] : "Make a team first, or take a ready-made one."; teamBox.scrollIntoView({behavior: "smooth", block: "nearest"}); return; } }
    if (pick.foe === "friend") return makeRoom(team);
    begin({format: f.id, ai: "p2", level: pick.level, players: [{name: me(), team}, {name: "Computer"}]});
  });
  frame("SHOWDOWN", h("span", {}, "Battle with our Pokémon, right here. ", h("small", {}, `The rules are ${D.v.name}'s (${D.v.date}).`)),
    note ? h("p", {class: "notice"}, note) : null,
    saved ? h("p", {class: "notice"}, "You were in the middle of a battle. ", h("button", {type: "button", class: "small", onclick: () => begin(saved.o, saved.choices)}, "GO ON"), " ", h("button", {type: "button", class: "small", onclick: () => { store.set("sigma-showdown-battle", null); lobby(); }}, "FORGET IT")) : null,
    h("h3", {}, "FORMAT"), h("div", {class: "formats", role: "group", "aria-label": "Format"}, D.formats.map(x => h("button", {type: "button", "aria-pressed": String(x.id === f.id), onclick: () => { pick.format = x.id; lobby(); }}, h("b", {}, x.name), h("small", {}, x.say)))),
    h("div", {class: "line"}, h("a", {href: "#tiers"}, "Who may play where?")),
    h("h3", {}, "AGAINST"), seg("Against", [["computer", "THE COMPUTER"], ["friend", "A FRIEND", "with a link"]], pick.foe, v => { pick.foe = v; lobby(); }), pick.foe === "computer" ? seg("How strong", [["easy", "EASY"], ["hard", "HARD"]], pick.level, v => { pick.level = v; lobby(); }) : h("p", {class: "muted"}, "You get a link to send. Your browser runs the battle, so keep this page open."),
    f.random ? null : [h("h3", {}, "YOUR TEAM"), teamBox], h("div", {class: "gorow"}, start, msg));
  if (!f.random) build = builder(teamBox, {format: () => pick.format, changed: () => { msg.textContent = ""; }, problems: t => check(pick.format, t.mons.filter(m => m.species).map(toSet)), random: () => readyMade(pick.format)});
}
function tierPage() {
  const list = keys => h("div", {class: "tiers"}, keys.map(k => h("span", {class: "tm"}, pic(k), label(k)))), only = D.tiers.ubers.filter(k => !D.tiers.restricted.includes(k));
  frame("WHO MAY PLAY WHERE", "Random Singles and Ubers: everybody.", h("p", {class: "crumbs"}, h("a", {href: "#"}, "◀ Back")), D.tiers.proposal ? h("p", {class: "notice"}, "These lists are a proposal and may still change.") : null,
    h("h3", {}, `RESTRICTED (${D.tiers.restricted.length})`), h("p", {class: "muted"}, "Not in OU and VGC. At most two on a team in VGC Restricted."), list(D.tiers.restricted), h("h3", {}, "ALSO OUT OF OU"), list(only),
    h("h3", {}, "FOR ALL TEAMS"), h("ul", {class: "plain"}, ["One of each Pokémon, and one Mega Stone at most: the game gives you one. Its holder is Mega from the first turn, as in the game.", "Only items, moves and Abilities one can have in " + D.v.name + ".", "Singles: level 100, one foe asleep at a time, no one-hit KO and no evasion moves. Doubles: level 50, every item once, bring six and pick four."].map(x => h("li", {}, x))),
    D.v.notes.length ? [h("h3", {}, "GOOD TO KNOW"), h("ul", {class: "plain"}, D.v.notes.map(x => h("li", {}, x)))] : null);
}

// ---------------------------------------------------------------- a battle with this browser's engine (the computer, or as a room's host)
let last = null;
function begin(o, replay) {
  last = o; const host = room instanceof Host ? room : null, names = {p1: o.players[0].name, p2: o.players[1].name};
  const mk = u => { document.body.classList.add("fighting"); fill(main, h("div", {class: "arenabox"})); window.scrollTo(0, 0);
    battle = new Battle(main.firstChild, {me: "p1", names, format: o.format, choose: text => tell({type: "choose", side: "p1", choice: text}), undo: host ? () => tell({type: "undo", side: "p1"}) : null, forfeit: () => tell({type: "forfeit", side: "p1"}),
      over: () => { if (host) battle.waitText = ""; }, again: host ? [["REMATCH", () => { banner(""); host.answer("rematch"); begin({...o, seed: undefined, players: o.players.map(p => ({...p}))}); }], ["LEAVE THE ROOM", leave]] : [["AGAIN", () => begin({...o, seed: undefined})], ["BACK", () => lobby()]]}); };
  hear.update = u => { if (u.side === "p1") { if (!battle || u.all) mk(u); battle.update(u); } else if (host) host.update(u); };
  hear.waiting = m => { if (!host) return; if (m.side === "p2") host.answer("got"); else battle.ask(); };
  hear.error = m => { if (m.side === "p1") battle.refused(m.text); else if (host) host.answer("error", m.text); };
  hear.undone = m => { if (m.side === "p1") battle.refused("Choose again."); else if (host) host.answer("undone"); };
  hear.saved = s => store.set("sigma-showdown-battle", host || s.ended ? null : {v: D.v.name, o: s.o, choices: s.choices});
  hear.refused = r => { if (r.player === 1 && host) host.refuse(r.problems); else lobby("Your team is not ready: " + r.problems.join(" ")); };
  battle = null; tell({type: "start", ...o, replay: replay || []});
}

// ---------------------------------------------------------------- a room
const STATE = {open: "", cut: "The line was cut. Trying again.", lost: "No connection. Reload the page to try again.", refused: "The room could not be opened."};
const AWAY = "Your friend is away. The battle waits.", away = b => { const now = document.getElementById("banner"); if (b) banner(AWAY); else if (now && now.textContent === AWAY) banner(""); };
const banner = text => { let b = document.getElementById("banner"); if (!text) { b && b.remove(); return; } if (!b) { b = h("p", {id: "banner", class: "notice", role: "status"}); main.prepend(b); } b.textContent = text; };
function leave() { if (room) room.close(); room = null; banner(""); if (location.hash.startsWith("#room")) history.replaceState(null, "", location.pathname + location.search); lobby(); }
// a team that came over the line: only the shape we know, before the engine looks at it
const nums = (l, max, or) => [0, 1, 2, 3, 4, 5].map(i => { const n = Math.floor(Number((l || [])[i])); return n >= 0 && n <= max ? n : or; });
const cleanTeam = t => t.slice(0, 6).filter(s => s && typeof s === "object").map(s => ({species: id(s.species), item: id(s.item), ability: String(s.ability || "").slice(0, 40), moves: (Array.isArray(s.moves) ? s.moves : []).slice(0, 4).map(id), nature: NATURES[s.nature] ? s.nature : "Serious", evs: nums(s.evs, 252, 0), ivs: nums(s.ivs, 31, 31), gender: s.gender === "M" || s.gender === "F" ? s.gender : "", level: 100}));
function makeRoom(team) {
  const code = newCode(), link = `${location.origin}${location.pathname}?showdown#room=${code}`, f = F(), mine = me() === "You" ? "Host" : me(), said = h("p", {role: "status"}, "Waiting for your friend.");
  const share = h("button", {type: "button", class: "btn primary", onclick: () => { if (navigator.share && matchMedia("(pointer: coarse)").matches) navigator.share({title: "Battle me!", url: link}).catch(() => {}); else navigator.clipboard.writeText(link).then(() => { share.textContent = "COPIED"; }); }}, "COPY THE LINK");
  room = new Host({code, format: f.id, name: mine, version: D.v.name, on: {
    state: s => banner(STATE[s]), away,
    friend: (n, t) => { if (!f.random && !Array.isArray(t)) return false; const theirs = tidy(n) || "Friend"; begin({format: f.id, players: [{name: mine, team}, {name: theirs === mine ? theirs + " 2" : theirs, team: f.random ? null : cleanTeam(t)}]}); return true; },
    choice: text => tell({type: "choose", side: "p2", choice: text}), undo: () => tell({type: "undo", side: "p2"}), giveup: () => tell({type: "forfeit", side: "p2"}), rematch: () => { banner("Your friend wants a rematch."); }}});
  frame("YOUR ROOM", "Send this link to a friend. The battle starts when your friend has a team.", h("div", {class: "roomcode"}, code), h("p", {class: "linkline"}, link), h("div", {class: "line"}, share, h("button", {type: "button", onclick: leave}, "CLOSE THE ROOM")), said, h("p", {class: "muted"}, `${f.name}. Keep this page open: your browser runs the battle. Nobody else gets in once your friend is here.`));
}
function enterRoom(code) {
  let info = null, asked = false;
  const wait = text => frame("ROOM " + code, text, h("p", {class: "wait"}, h("span", {class: "dots"})), h("button", {type: "button", onclick: leave}, "LEAVE"));
  wait("Looking for your friend.");
  const nobody = setTimeout(() => { if (!info) wait("Nobody is in this room yet. Your friend must have the page open."); }, 9000);
  const join = team => { asked = true; wait("Your team is in. The battle starts now."); room.join(me() === "You" ? "Friend" : me(), team); };
  room = new Guest({code, on: {
    state: s => banner(STATE[s]), away: b => { if (battle && !battle.ended) away(b); },
    room: r => { clearTimeout(nobody); if (info) return; info = r; if (r.full) { wait("This room is full."); return; }
      if (r.version !== D.v.name) return wait(`Your friend plays by the rules of ${r.version}, you have ${D.v.name}. Reload both pages.`);
      if (r.on) return; const f = D.formats.find(x => x.id === r.format); if (!f) return; if (f.random) return join(null); pick.format = f.id; teamPage(f, r.name); },
    refused: p => { asked = false; const f = D.formats.find(x => x.id === info.format); teamPage(f, info.name, p[0]); },
    update: u => { if (!battle || u.all) { document.body.classList.add("fighting"); fill(main, h("div", {class: "arenabox"})); window.scrollTo(0, 0); const f = info ? info.format : "random"; if (!f) return;
        battle = new Battle(main.firstChild, {me: "p2", names: {p1: info ? tidy(info.name) || "Host" : "Host", p2: me()}, format: f, choose: t => room.choose(t), undo: () => room.say("undo", {}), forfeit: () => room.say("giveup", {}), over: () => {}, again: [["ASK FOR A REMATCH", () => { room.say("rematch", {}); battle.box.querySelector(".endrow").replaceChildren("Asked. Your friend starts it."); }], ["LEAVE THE ROOM", leave]]}); }
      battle.update(u); },
    error: t => battle && battle.refused(t), undone: () => battle && battle.refused("Choose again."), got: () => battle && battle.ask(), rematch: () => banner(""), bye: () => { banner("Your friend closed the room."); }}});
  function teamPage(f, who, bad) {
    const box = h("div", {class: "builder"}), msg = h("p", {class: "bad", role: "status"}, bad ? "Not ready: " + bad : ""), go = h("button", {type: "button", class: "btn primary go"}, "FIGHT " + (tidy(who) || "YOUR FRIEND").toUpperCase());
    go.addEventListener("click", async () => { const t = myTeam(), p = await check(f.id, t); if (p.length) { msg.textContent = t.length ? "Not ready: " + p[0] : "Make a team first, or take a ready-made one."; return; } if (!asked) join(t); });
    frame(f.name.toUpperCase(), `${tidy(who) || "Your friend"} wants to battle you. ${f.say} Choose your team.`, box, h("div", {class: "gorow"}, go, h("button", {type: "button", onclick: leave}, "LEAVE"), msg));
    builder(box, {format: () => f.id, changed: () => { msg.textContent = ""; }, problems: t => check(f.id, t.mons.filter(m => m.species).map(toSet)), random: () => readyMade(f.id)});
  }
}

// ---------------------------------------------------------------- start
function route() {
  const m = location.hash.match(/^#room=([\w-]+)/i);
  if (m) { const c = cleanCode(m[1]); if (room && room.code === c) return; if (room) room.close(); return c.length === 6 ? enterRoom(c) : lobby("That link has no room in it."); }
  if (location.hash === "#tiers") return tierPage();
  if (!battle || battle.ended) lobby();
}
top();
if (!OPEN) fill(main, h("p", {class: "wait"}, "Not open yet. ", h("a", {href: "../"}, "Back to the front page.")));
else Promise.all([load(), loadWords()]).then(() => { engine(); route(); addEventListener("hashchange", route); }).catch(e => { console.error(e); fill(main, h("p", {class: "wait"}, "The page could not load its data. Check your connection and reload.")); });
addEventListener("beforeunload", e => { if (room instanceof Host && battle && !battle.ended) e.preventDefault(); });
