// The help pages of Pokemon Glory: walkthrough, trainers, places, items, FAQ. To read only. The data (data/*.json) is made from the finished game;
// nothing here is typed in by hand but the words of the walkthrough and the FAQ.
import { plain } from "./search.js";
import * as Done from "./progress.js";
import { passwordBox } from "./code.js";
const main = document.getElementById("main"), cache = {}, load = n => fetch("data/" + n + ".json").then(r => { if (!r.ok) throw Error(n); return r.json(); }), get = n => cache[n] ||= load(n).catch(() => new Promise(r => setTimeout(r, 700)).then(() => load(n))).catch(e => { delete cache[n]; throw e; });      // a bad line on the phone: once more
const h = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v); e.append(...kids.flat(9).filter(x => x != null && x !== false && x !== "")); return e; };
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const slug = s => plain(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const TYPE = {Normal: "#8a8a6a", Fire: "#e2622a", Water: "#4a7fe0", Grass: "#4f9a3a", Electric: "#c9a300", Ice: "#4fa9a9", Fighting: "#b0362e", Poison: "#93409a", Ground: "#b8963e", Flying: "#8d78d8", Psychic: "#e0457a", Bug: "#8a9a1e", Rock: "#a08a36", Ghost: "#65508c", Dragon: "#6a3be0", Dark: "#5e4a3c", Steel: "#7f7f96", Fairy: "#c96c8c"};
const typeChip = t => h("span", {class: "type", style: "background:" + (TYPE[t] || "#777")}, t), PLURAL = (n, s) => n + " " + s + (n === 1 ? "" : "s");

// ---- what the player does not want to see yet: the website's own SPOILERS switch
let nospoil = ""; try { nospoil = localStorage.getItem("sigma-nospoil") || ""; } catch (e) {}
const shown = new Set(); let M = {};
const OWN = {meowthscot: 1, "m-two": 1, "m-three": 1}, art = (id, v) => OWN[id] ? "img/" + id + "-" + v + ".png" : "../art/" + id + "/ds-" + v + ".png";
const hid = id => nospoil && !shown.has(id);
const monName = id => id[0] === "~" ? id.slice(1) : hid(id) && nospoil === "2" ? "???" : M[id][0];
const icon = (id, small) => id[0] === "~" || hid(id) ? h("span", {class: "ic none" + (small ? " s" : "")}, "?") : h("img", {class: "ic" + (small ? " s" : ""), src: art(id, "icon"), alt: "", loading: "lazy", width: small ? 32 : 48, height: small ? 32 : 48});
const twist = id => !!(M[id] && M[id][3]), known = new Set(), TAP = "Story spoiler. Tap to read.", toldOf = () => [...known].some(k => twist(k) || k === location.hash.slice(1));        // a Pokemon that is a twist of the story: only behind a tap; a link to it stands behind one already
const monLink = id => id[0] === "~" ? h("span", {}, id.slice(1)) : h("a", {href: "#mon-" + id, onclick: () => known.add(id)}, monName(id));
const face = (p, cls, now) => p.pic ? h("img", {class: [cls, nospoil ? "blur" : ""].join(" ").trim() || null, src: "img/people/" + p.k + ".png", alt: "", loading: now ? null : "lazy", width: 80, height: 80}) : null;

// ---- names in a text become links, each name once
let names = null;
async function lexicon() {
  if (names) return names; const [mons, places, items, people] = await Promise.all(["mons", "places", "items", "people"].map(get)); const m = new Map();
  for (const x of items) if (!/^(Parcel|Map|Mail)$/.test(x.n)) m.set(x.n, "item-" + slug(x.n));
  for (const x of places) { m.set(x.n, "place-" + x.id); const s = x.n.replace(/ \(.*/, ""); if (s !== x.n) m.set(s, "place-" + x.id); }
  for (const x of people) for (const n of x.n.split(/ \/ | and /)) if (n.length > 2) m.set(n, "who-" + x.k);
  for (const [k, v] of Object.entries(mons)) m.set(v[0], "mon-" + k);
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), all = [...m.keys()].sort((a, b) => b.length - a.length);
  return names = {m, rx: new RegExp("(?<![\\p{L}\\d])(" + all.map(esc).join("|") + "|Chapter \\d+)(?![\\p{L}\\d])", "gu")};
}
function rich(text, seen = new Set()) {
  const out = []; let at = 0;
  for (const x of String(text || "").matchAll(names.rx)) {
    const n = x[1], to = n.startsWith("Chapter ") ? "ch" + n.slice(8) : names.m.get(n), mon = to.startsWith("mon-") && to.slice(4);
    out.push(text.slice(at, x.index)); at = x.index + n.length;
    out.push(seen.has(to) ? (mon ? monName(mon) : n) : mon ? monLink(mon) : h("a", {href: "#" + to}, n)); seen.add(to);
  }
  out.push(String(text || "").slice(at)); return out;
}

// ---- the frame of every page: the top screen with a title and a line, the bottom screen with the page
function page({title, small, say, who, colour, crumbs}, ...body) {
  document.title = title + " | Pokemon Glory"; document.body.classList.remove("wide");
  main.replaceChildren(h("section", {class: "top" + (who ? " pic" : "")}, who ? h("div", {class: "who"}, who) : null, h("h2", {class: "box"}, small ? h("small", {}, small) : null, title), say ? h("div", {class: "box dlg"}, say) : null),
    h("section", {class: "bottom", "data-c": colour || "purple"}, h("div", {class: "box"}, h("div", {class: "page"}, crumbs ? h("p", {class: "crumbs"}, crumbs) : null, body))));
}
const back = (to, text) => h("a", {href: "#" + to}, "◀ " + text);
const section = (title, ...kids) => h("section", {}, h("h3", {}, title), kids);
const fold = (title, small, body, open) => { const d = h("details", {class: "part", open: !!open}, h("summary", {}, title, small ? h("small", {}, small) : null)); let made = false; const make = () => { if (!made) { made = true; d.append(h("div", {}, body())); } }; if (open) make(); else d.addEventListener("toggle", make); return d; };

// ---- battles
const top = t => Math.max(...t.t.map(m => m[1])), low = t => Math.min(...t.t.map(m => m[1]));
const team = t => h("ul", {class: "team"}, t.t.map(([id, lv, ab, item, nature, moves, form]) => h("li", {}, icon(id), h("div", {}, h("b", {}, monLink(id)), form ? " (" + form + ")" : null, " Lv " + lv, h("small", {}, item ? h("a", {href: "#item-" + slug(item)}, item) : "No item")), h("small", {style: "grid-column:2"}, h("a", {href: "#ability-" + slug(ab)}, ab), nature ? ", " + nature : ""), h("div", {class: "mv"}, moves.map(m => h("a", {href: "#move-" + slug(m)}, m))))));
const how = t => [...new Set(t.p.map(p => p[2]).filter(Boolean))].map(s => s[0].toUpperCase() + s.slice(1)).join(". ");
function fight(t, open, place, told) {      // told: the reader has tapped a spoiler away already
  const d = h("details", {class: "fight", id: "f" + t.i, open: !!open}, h("summary", {}, (t.c + " " + t.n).trim(), t.s && !told ? null : h("span", {class: "line", "aria-hidden": "true"}, t.t.map(m => icon(m[0], true))), h("small", {}, PLURAL(t.t.length, "Pokémon").replace("Pokémons", "Pokémon") + ", Lv " + (low(t) === top(t) ? top(t) : low(t) + " to " + top(t)) + (place && t.p[0] ? ", " + t.p[0][1] : "")), t.d ? h("span", {class: "tag"}, "DOUBLE") : null));
  let made = false; const make = () => { if (!made) { made = true; const body = () => [t.s && t.t.forEach(m => twist(m[0]) && known.add(m[0])), how(t) ? h("p", {class: "muted"}, how(t) + ".") : null, team(t), t.b ? h("p", {class: "muted"}, "Bag: " + t.b.join(", ") + ".") : null, h("p", {}, h("a", {class: "btn", href: "#find-" + t.i}, "SHOW IT ON THE MAP"))].filter(Boolean); d.append(h("div", {}, t.s && !told ? cover(TAP, body) : body())); } }; if (open) make(); else d.addEventListener("toggle", make); return d;
}

// ---- progress, kept on this device
const key = (c, k) => c.n + "/" + k, keys = c => [...c.steps.map((s, k) => key(c, "s" + (k + 1))), ...c.quests.filter(q => !q.main).map(q => q.id)];
function tick(k, n, label) {
  const b = h("button", {type: "button", class: "tick", "aria-pressed": String(Done.is(k)), "aria-label": label + ": done", title: "Mark as done", onclick: ev => { ev.preventDefault(); ev.stopPropagation(); Done.set(k, !Done.is(k)); paint(); }}, "");
  const paint = () => { const o = b.closest("li, details, .quest"); b.textContent = Done.is(k) ? "✓" : n; b.setAttribute("aria-pressed", String(Done.is(k))); if (o) o.classList.toggle("on", Done.is(k)); }; b.textContent = Done.is(k) ? "✓" : n; return b;
}
const cover = (label, body) => { const b = h("button", {type: "button", class: "cover", onclick: () => b.replaceWith(...[body()].flat(9).filter(x => x != null && x !== false && x !== ""))}, label); return b; };

// ---- the pages
// ---- the walkthrough: all chapters to the left, the page in the middle, what is on it to the right
const LEADER = {east: "EAST SIGMANIA", west: "WEST SIGMANIA", both: "AFTER THE STORY"};
const game = Object.assign({show: "all", hide: false, me: ""}, store.get("sigma-guide-game", {})), OTHER = {pinky: "Sunniva", sunniva: "Pinky"};
const you = s => { const o = OTHER[game.me]; return o && s ? s.replace(/(?:your friend \()?(?:Pinky or Sunniva|Sunniva or Pinky),? \(?the one you do not play\)/g, o) : s; };       // the player told us whom they play
const say = (s, seen) => rich(you(s), seen), lines = s => { const out = []; let now = ""; for (const w of String(s).split(/\s+/)) { if (now && /[.!?][”"’')]*$/.test(now) && !/(^|\s)(Prof|Dr|Mr|Mrs|M|St|Lt|No|Vs|Mt|S\.S)\.$/.test(now) && /^[“"'(]?\p{Lu}/u.test(w)) { out.push(now); now = w; } else now += (now ? " " : "") + w; } out.push(now); return out; }, todo = (s, seen) => { const l = lines(s); return l.length < 3 ? h("p", {}, say(s, seen)) : h("ul", {class: "do"}, l.map(x => h("li", {}, say(x, seen)))); }, wide = matchMedia("(min-width: 900px)"), some = (k, c) => k.filter(x => Done.is(x)).length + " of " + k.length;
function chapterList(C, n) {
  return h("nav", {class: "chnav", "aria-label": "Chapters"}, h("details", {open: wide.matches}, h("summary", {}, n ? "CHAPTER " + n + " OF " + C.length : "ALL CHAPTERS"), h("div", {class: "in"}, h("a", {href: "#walkthrough", class: "all", "aria-current": n === null ? "page" : null}, "Overview"), h("a", {href: "#missable", class: "all", "aria-current": n === 0 ? "page" : null}, "What can be missed"),
    Object.entries(LEADER).map(([r, t]) => [h("h3", {}, t), h("ol", {}, C.filter(c => c.region === r).map(c => { const k = keys(c), d = k.filter(x => Done.is(x)).length; return h("li", {}, h("a", {href: "#ch" + c.n, "aria-current": c.n === n ? "page" : null}, h("b", {}, String(c.n)), h("span", {}, c.title), h("i", {class: "pie" + (d === k.length ? " full" : ""), style: "--p:" + Math.round(100 * d / k.length) + "%", title: d + " of " + k.length + " done"}))); }))]))));
}
function book(C, n, head, body, toc) {
  document.title = head.title + " | Pokemon Glory"; document.body.classList.add("wide");
  main.replaceChildren(h("div", {class: "book" + (toc ? "" : " two-col")}, chapterList(C, n), h("article", {class: "leaf"}, h("header", {class: "chead" + (head.who ? " pic" : "")}, head.who ? h("div", {class: "who"}, head.who) : null, h("div", {}, head.small ? h("p", {class: "no"}, head.small) : null, h("h2", {}, head.title), head.say ? h("p", {class: "lead"}, head.say) : null)), body), toc || null));
  main.querySelector(".chnav [aria-current]")?.scrollIntoView({block: "nearest"}); if (!wide.matches) window.scrollTo(0, 0);
}
function contents(rows) {                        // rows: [id, text, level]
  const nav = h("nav", {class: "toc", "aria-label": "On this page"}, h("h3", {}, "ON THIS PAGE"), h("ul", {}, rows.map(([id, t, l]) => h("li", {class: l ? "sub" : null}, h("a", {href: "#" + id, onclick: ev => { ev.preventDefault(); go(id); }}, t)))));
  setTimeout(() => { const a = [...nav.querySelectorAll("a")], by = new Map(rows.map(([id], i) => [id, a[i]])); let on = null;
    const eye = new IntersectionObserver(() => { let best = null; for (const [id] of rows) { const e = document.getElementById(id); if (e && e.offsetParent && e.getBoundingClientRect().top < 140) best = id; } if (best !== on) { by.get(on)?.removeAttribute("aria-current"); on = best; const x = by.get(on); if (x) { x.setAttribute("aria-current", "true"); const box = nav.getBoundingClientRect(), r = x.getBoundingClientRect(); if (r.top < box.top + 40 || r.bottom > box.bottom - 10) nav.scrollTop += r.top - box.top - box.height / 2; } } }, {rootMargin: "-130px 0px -60% 0px", threshold: [0, 1]});
    rows.forEach(([id]) => { const e = document.getElementById(id); if (e) eye.observe(e); }); }, 60);
  return nav;
}
function go(id) { const e = document.getElementById(id); if (!e) return; e.classList.remove("folded"); if (e.tagName === "DETAILS") e.open = true; const calm = matchMedia("(prefers-reduced-motion: reduce)").matches; e.scrollIntoView({block: "start", behavior: calm ? "auto" : "smooth"}); e.classList.add("look"); setTimeout(() => e.classList.remove("look"), 1600); }
async function walkthrough() {
  const [C, people] = await Promise.all([get("chapters"), get("people")]), last = store.get("sigma-guide-last", 0), P = Object.fromEntries(people.map(p => [p.k, p]));
  const card = c => { const k = keys(c), n = k.filter(x => Done.is(x)).length; return h("a", {href: "#ch" + c.n}, P[c.boss] && face(P[c.boss]) || h("span", {}), h("span", {class: "no"}, "CHAPTER " + c.n + (c.badge ? ", " + c.badge.toUpperCase() + " BADGE" : "")), h("b", {}, c.title), h("small", {}, c.goal), n ? h("div", {class: "bar", role: "img", "aria-label": n + " of " + k.length + " done"}, h("i", {style: "width:" + 100 * n / k.length + "%"})) : null); };
  book(C, null, {title: "Walkthrough", say: "The whole story, step by step, and everything on the side. A map shows where to go, a checklist what to do. Tap anybody to see their team.", who: h("img", {src: "img/people/pinky-sunniva.png", alt: "", class: nospoil ? "blur" : null})}, [
    h("div", {class: "row"}, last ? h("a", {class: "btn primary", href: "#ch" + last}, "▶ CONTINUE CHAPTER " + last) : h("a", {class: "btn primary", href: "#ch1"}, "▶ START WITH CHAPTER 1"), h("a", {class: "btn", href: "#ch" + (last || 1) + "/me"}, "USE MY SAVE"), h("a", {class: "btn", href: "#missable"}, "WHAT CAN BE MISSED"), h("a", {class: "btn", href: "#quiz"}, "QUIZ ANSWERS"), h("a", {class: "btn", href: "#faq"}, "I AM STUCK")),
    Object.entries(LEADER).map(([r, t]) => section(t, h("div", {class: "chs"}, C.filter(c => c.region === r).map(card))))]);
}
async function missable() {
  const C = await get("chapters"), when = new Map(); for (const c of C) c.steps.forEach((s, k) => (s.first || []).forEach(q => when.has(q) || when.set(q, [c.n, k + 1, s.t])));
  const row = (c, q) => { const w = when.get(q.id); return h("li", {class: Done.is(q.id) ? "on" : null}, tick(q.id, "", q.t), h("div", {}, h("a", {href: "#ch" + c.n + "/" + q.id}, q.t), h("small", {}, q.spoil ? "Story spoiler inside. " : "", q.spoil ? "" : say(q.miss || ""), w ? [" Do it before ", h("a", {href: "#ch" + w[0] + "/s" + w[1]}, "chapter " + w[0] + ", step " + w[1]), "."] : null))); };
  book(C, 0, {title: "What can be missed", say: "Everything that closes for good, chapter by chapter. Tick it off when it is done."}, C.map(c => [c, c.quests.filter(q => q.miss || when.has(q.id))]).filter(x => x[1].length).map(([c, qs]) => section("CHAPTER " + c.n + ": " + c.title.toUpperCase(), h("ul", {class: "misslist"}, qs.map(q => row(c, q))))));
}
// one place on the road: what lives there and what lies there
const kindsAt = p => { const m = new Map(); for (const [, secs] of p.w || []) for (const [, rs] of secs) for (const [id, lv] of rs) { const n = (String(lv).match(/\d+/g) || []).map(Number), o = m.get(id) || [999, 0]; m.set(id, [Math.min(o[0], ...n), Math.max(o[1], ...n)]); } return m; };
const wildRow = p => h("ul", {class: "mons"}, [...kindsAt(p)].map(([id, [a, b]]) => h("li", {}, icon(id, true), h("span", {}, monLink(id), h("small", {}, "Lv " + (a === b ? a : a + " to " + b))))));
const found = p => h("ul", {class: "found"}, p.i.map(([n, q, k, map, near, z], j) => { if (!z) return null; const id = "i/" + p.id + "/" + j; return h("li", {class: Done.is(id) ? "on" : null}, tick(id, "", n), h("span", {}, h("a", {href: "#item-" + slug(n)}, n), q > 1 ? " x" + q : "", k === "hidden" ? h("span", {class: "tag hid"}, "HIDDEN") : null, h("small", {}, [map !== p.n ? map : "", near].filter(Boolean).join(": ") || (k === "hidden" ? "No door is near. Search with the Dowsing Machine." : "No door is near. You can see the ball.")))); }));
function here(p) {
  const n = kindsAt(p).size, bits = [n ? PLURAL(n, "kind") + " of wild Pokémon" : "", p.i?.some(x => x[5]) ? PLURAL(p.i.filter(x => x[5]).length, "item") + " to find" : "", p.h ? PLURAL(p.h.length, "shop") : ""].filter(Boolean); if (!bits.length) return null;
  return fold("What is here", bits.join(", "), () => [n ? [h("h4", {}, "WILD POKÉMON"), wildRow(p)] : null, p.i ? [h("h4", {}, "ON THE GROUND"), found(p)] : null, p.h ? [h("h4", {}, "SHOPS"), h("p", {}, p.h.map(([room, stock], k) => [k ? ", " : "", room + " (" + PLURAL(stock.length, "thing") + ")"]), ".")] : null, h("p", {}, h("a", {href: "#place-" + p.id}, "Everything about " + p.n + " ▶"))].flat(3).filter(Boolean));
}
function quest(c, q, T) {
  const seen = new Set(), part = (t, ...kids) => h("div", {class: "part2"}, h("h4", {}, t), h("div", {}, kids));
  const body = () => [q.where ? part("WHERE", h("p", {}, say(q.where, seen))) : null, q.need ? part("YOU NEED", h("p", {}, say(q.need, seen))) : null,
    part("HOW", h("ol", {}, q.how.map(x => h("li", {}, say(x, seen)))), q.code ? passwordBox(h) : null, q.table?.length ? h("div", {class: "scroll"}, h("table", {}, h("tr", {}, q.table[0].map(x => h("th", {}, x))), q.table.slice(1).map(r => h("tr", {}, r.map(x => h("td", {}, say(String(x)))))))) : null, (q.b || []).map(i => T[i] && fight(T[i], false, false, q.spoil))),
    q.get?.length ? part(q.one ? "ONE OF" : "YOU GET", h("p", {class: "get"}, say(q.get.join(", ")))) : null, q.notes?.length ? part("GOOD TO KNOW", h("ul", {}, q.notes.map(x => h("li", {}, say(x, seen))))) : null,
    q.miss ? h("div", {class: "stop"}, h("b", {}, "Can be missed. "), say(q.miss)) : null, q.more ? cover(TAP, () => h("p", {}, say(q.more))) : null].filter(Boolean);
  return h("section", {class: "quest" + (Done.is(q.id) ? " on" : ""), id: q.id}, h("header", {}, tick(q.id, "", q.t), h("h3", {}, q.t), h("p", {class: "tags"}, h("span", {class: "tag place"}, q.p), h("span", {class: "tag" + (q.main ? " main" : "")}, q.main ? "STORY" : "ON THE SIDE"), q.miss ? h("span", {class: "tag miss"}, "CAN BE MISSED") : null)), h("div", {class: "in"}, q.spoil ? cover(TAP, body) : body()));
}
async function chapter(n, at) {
  const [C, people, trainers, places] = await Promise.all([get("chapters"), get("people"), get("trainers"), get("places")]), c = C.find(x => x.n === n); if (!c) return walkthrough();
  const T = Object.fromEntries(trainers.map(t => [t.i, t])), boss = people.find(p => p.k === c.boss), P = Object.fromEntries(places.map(p => [p.n, p])), Q = new Map(C.flatMap(x => x.quests.map(q => [q.id, [x, q]]))); store.set("sigma-guide-last", n);
  const road = [...new Set(c.steps.map(s => s.p))].filter(x => P[x]), sid = k => key(c, "s" + (k + 1)), fights = c.steps.filter(s => !s.spoil).flatMap(s => (s.b || []).map(i => T[i])).filter(t => t && !t.s), shut = [...new Set(c.steps.flatMap(s => s.first || []))].filter(q => Q.has(q));
  const toQuest = id => { const [x, q] = Q.get(id); return h("li", {class: Done.is(id) ? "on" : null}, h("a", {href: "#ch" + x.n + "/" + id, onclick: ev => { if (x.n === n) { ev.preventDefault(); show(q); go(id); } }}, q.t), x.n !== n ? h("small", {}, " chapter " + x.n) : null, q.miss ? h("span", {class: "tag miss"}, "CAN BE MISSED") : null); };
  const step = (s, k) => { const seen = new Set(P[s.p] ? ["place-" + P[s.p].id] : []), side = (s.q || []).filter(q => Q.has(q) && !Q.get(q)[1].main), more = (s.q || []).filter(q => Q.has(q) && Q.get(q)[1].main);
    const body = () => [(s.first || []).some(q => Q.has(q)) ? h("div", {class: "stop"}, h("b", {}, "Do these first. This step closes them for good."), h("ul", {}, s.first.filter(q => Q.has(q)).map(toQuest))) : null, todo(s.x, seen), s.do?.some(a => a.code) ? passwordBox(h) : null, s.tip ? h("p", {class: "tip"}, say(s.tip, seen)) : null, (s.b || []).map(i => T[i] && fight(T[i], false, false, s.spoil)), s.more ? cover(TAP, () => h("p", {}, say(s.more))) : null,
      side.length ? h("div", {class: "opens"}, h("b", {}, "Now open"), h("ul", {}, side.map(toQuest))) : null, more.length ? h("p", {class: "deep"}, "In detail: ", more.map((q, i) => [i ? ", " : "", h("a", {href: "#ch" + Q.get(q)[0].n + "/" + q, onclick: ev => { if (Q.get(q)[0].n === n) { ev.preventDefault(); show(Q.get(q)[1]); go(q); } }}, Q.get(q)[1].t)])) : null].filter(Boolean);
    const li = h("li", {id: "s" + (k + 1), class: Done.is(sid(k)) ? "on folded" : null}, tick(sid(k), String(k + 1), s.t), h("div", {}, h("h3", {}, h("button", {type: "button", class: "plain", title: "Open or close", onclick: () => li.classList.toggle("folded")}, s.t)), h("div", {class: "body"}, s.spoil ? cover(TAP, body) : body())));
    li.querySelector(".tick").addEventListener("click", () => { li.classList.toggle("folded", Done.is(sid(k))); now(); }); return li; };
  const legs = []; c.steps.forEach((s, k) => { const l = legs.at(-1); if (l && l.p === s.p) l.s.push([s, k]); else legs.push({p: s.p, s: [[s, k]]}); });
  const met = new Set(), list = h("div", {class: "quests"}), count = h("span", {class: "muted", role: "status"}), order = [...c.quests.filter(q => !q.main), ...c.quests.filter(q => q.main)];
  const fits = q => (game.show === "all" || (game.show === "main") === !!q.main) && !(game.hide && Done.is(q.id)), draw = () => { const v = order.filter(fits); list.replaceChildren(...v.map(q => quest(c, q, T))); if (!v.length) list.append(h("p", {class: "muted"}, "Nothing to show. Change the choice above.")); count.textContent = v.length + " of " + order.length + " shown"; };
  const show = q => { if (!fits(q)) { game.show = "all"; game.hide = false; bars(); draw(); } };
  const put = () => store.set("sigma-guide-game", game), pickBar = h("div", {class: "row picks"}), bars = () => pickBar.replaceChildren(h("div", {class: "sw"}, [["all", "ALL"], ["side", "ON THE SIDE"], ["main", "STORY"]].map(([m, t]) => h("button", {type: "button", "aria-pressed": String(game.show === m), onclick: () => { game.show = m; put(); bars(); draw(); }}, t))), h("label", {}, h("input", {type: "checkbox", checked: game.hide, onchange: ev => { game.hide = ev.currentTarget.checked; put(); draw(); }}), " Hide finished"), count);
  bars(); draw();
  const next = h("div", {class: "nowat"}), now = () => { const k = c.steps.findIndex((s, i) => !Done.is(sid(i))), d = c.steps.filter((s, i) => Done.is(sid(i))).length; next.replaceChildren(h("div", {class: "bar", role: "img", "aria-label": d + " of " + c.steps.length + " steps done"}, h("i", {style: "width:" + 100 * d / c.steps.length + "%"})), h("div", {class: "row"}, h("span", {}, d + " of " + c.steps.length + " steps done"), k >= 0 ? h("button", {type: "button", class: "primary", onclick: () => go("s" + (k + 1))}, (d ? "▶ GO ON WITH STEP " : "▶ START AT STEP ") + (k + 1)) : n < C.length ? h("a", {class: "btn primary", href: "#ch" + (n + 1)}, "▶ CHAPTER " + (n + 1)) : null)); }; now();
  const me = h("div", {class: "sw"}), who = () => me.replaceChildren(...[["pinky", "PINKY"], ["sunniva", "SUNNIVA"]].map(([m, t]) => h("button", {type: "button", "aria-pressed": String(game.me === m), onclick: () => { game.me = game.me === m ? "" : m; put(); chapter(n, null, true); }}, t))); who();
  const ground = road.map(x => P[x]).filter(p => p.i), nItems = ground.reduce((a, p) => a + p.i.filter(x => x[5]).length, 0), lv = fights.length ? [Math.min(...fights.map(low)), Math.max(...fights.map(top))] : null;
  const y = scrollY;
  book(C, n, {title: c.title, small: "CHAPTER " + c.n + (c.badge ? " · " + c.badge.toUpperCase() + " BADGE" : ""), say: say(c.intro), who: boss && face(boss, null, true)}, [
    h("div", {class: "row", style: "margin-bottom:10px"}, h("a", {class: "btn primary", href: "#ch" + n}, "OPEN IT WITH THE MAP")), h("section", {class: "short", id: "short"}, c.main ? h("p", {}, h("b", {}, "The road in short. "), say(c.main)) : null, h("p", {class: "trail"}, road.map((x, i) => [i ? h("span", {"aria-hidden": "true"}, "▸") : null, h("a", {href: "#place-" + P[x].id}, x)])),
      h("p", {class: "facts"}, lv ? h("span", {}, h("b", {}, "Story battles "), "Lv " + (lv[0] === lv[1] ? lv[0] : lv[0] + " to " + lv[1])) : null, h("span", {}, h("b", {}, "On the side "), PLURAL(c.quests.filter(q => !q.main).length, "quest")), nItems ? h("span", {}, h("b", {}, "On the ground "), PLURAL(nItems, "item")) : null, h("span", {class: "iplay"}, h("b", {}, "You play"), me)), next),
    shut.length ? h("div", {class: "stop", id: "shut"}, h("b", {}, "Finish these before the chapter is over. They close for good."), h("ul", {}, shut.map(toQuest))) : null,
    nItems ? fold("Items along the way", PLURAL(nItems, "item"), () => [h("p", {class: "muted"}, "Counted in steps from the nearest door. Some lie behind water, trees or rocks: come back with a later Badge."), ...ground.map(p => [h("h4", {}, h("a", {href: "#place-" + p.id}, p.n)), found(p)]).flat()]) : null,
    h("h2", {class: "big", id: "walk"}, "Walkthrough"), legs.map(l => { const first = P[l.p] && !met.has(l.p); met.add(l.p); return h("section", {class: "leg"}, h("h3", {class: "sign"}, P[l.p] ? h("a", {href: "#place-" + P[l.p].id}, l.p) : l.p), first ? here(P[l.p]) : null, h("ol", {class: "steps", start: l.s[0][1] + 1}, l.s.map(([s, k]) => step(s, k)))); }),
    h("h2", {class: "big", id: "quests"}, "Quests in this chapter"), pickBar, list,
    h("div", {class: "foot"}, n > 1 ? h("a", {class: "btn", href: "#ch" + (n - 1)}, "◀ " + (n - 1) + ". " + C[n - 2].title) : h("span"), n < C.length ? h("a", {class: "btn primary", href: "#ch" + (n + 1)}, (n + 1) + ". " + C[n].title + " ▶") : null)],
    contents([["short", "In short"], ["walk", "Walkthrough"], ...c.steps.map((s, k) => ["s" + (k + 1), (k + 1) + ". " + s.t, 1]), ["quests", "Quests"], ...order.map(q => [q.id, q.t, 1])]));
  if (at) { const q = Q.get(at); if (q) show(q[1]); const e = document.getElementById(at); if (e) { e.classList.remove("folded"); e.scrollIntoView({block: "start"}); } } else if (arguments[2]) window.scrollTo(0, y);
}
const LOOK = on => h("div", {class: "row", style: "margin-bottom:12px"}, [["trainers", "TRAINERS"], ["places", "PLACES"], ["items", "ITEMS"]].map(([to, t]) => h("a", {class: "btn" + (to === on ? " primary" : ""), href: "#" + to}, t)));
const GROUP = {gyms: "GYM LEADERS", friends: "FRIENDS AND RIVALS", league: "THE LEAGUE", rocket: "TEAM ROCKET", guests: "FAMOUS FACES"};
async function trainers() {
  const [people, all, places] = await Promise.all([get("people"), get("trainers"), get("places")]), T = Object.fromEntries(all.map(t => [t.i, t]));
  const box = h("input", {type: "search", placeholder: "Name, Pokémon or place", "aria-label": "Find a trainer"}), out = h("div");
  const lead = p => { const b = p.b.map(i => T[i]).filter(t => t && !t.s); return b.length ? b.reduce((x, y) => top(y) > top(x) ? y : x).t[0][0] : null; };
  const everybody = () => [Object.entries(GROUP).map(([g, t]) => section(t, h("div", {class: "cards"}, people.filter(p => p.g === g).map(p => h("a", {href: "#who-" + p.k}, face(p) || (lead(p) ? icon(lead(p)) : h("span", {class: "none"}, "?")), h("b", {}, p.n), h("small", {}, p.x)))))),
    section("EVERYBODY, PLACE BY PLACE", places.filter(p => p.t).map(p => fold(p.n, PLURAL(p.t.filter(i => T[i]).length, "battle"), () => p.t.map(i => T[i]).filter(Boolean).map(t => fight(t)))))];
  let wait; const draw = () => { const w = plain(box.value).split(/\s+/).filter(Boolean); if (!w.length) return out.replaceChildren(...everybody().flat());
    const hits = all.filter(t => { const s = plain([t.c, t.n, ...t.p.map(p => p[1]), ...(t.s ? [] : t.t.map(m => (M[m[0]] || [m[0]])[0]))].join(" ")); return w.every(x => s.includes(x)); });
    out.replaceChildren(section(PLURAL(hits.length, "battle").toUpperCase(), hits.slice(0, 80).map(t => fight(t, hits.length < 3, true)), hits.length > 80 ? h("p", {class: "muted"}, "The first 80. Write a little more.") : null)); };
  box.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(draw, 120); });
  page({title: "Trainers", say: "Everybody you can battle in Glory, with the whole team: items, abilities, natures and moves.", colour: "pink"}, LOOK("trainers"), h("div", {class: "row"}, box), out); draw();
}
async function person(k) {
  const [people, all, C] = await Promise.all([get("people"), get("trainers"), get("chapters").catch(() => [])]), p = people.find(x => x.k === k); if (!p) return trainers();
  const T = Object.fromEntries(all.map(t => [t.i, t])), order = p.b.map(i => T[i]).filter(Boolean).sort((a, b) => top(a) - top(b));
  page({title: p.n, small: GROUP[p.g], say: p.x + ". " + PLURAL(order.length, "battle") + ".", who: face(p, null, true) || (order.some(t => !t.s) ? icon(order.filter(t => !t.s).at(-1).t[0][0]) : null), colour: "pink", crumbs: back("trainers", "ALL TRAINERS")}, h("h3", {}, "BATTLES, WEAKEST FIRST"), order.map((t, i) => fight(t, order.length === 1, true)));
}
async function one(i) { const all = await get("trainers"), t = all.find(x => x.i === i); if (!t) return trainers(); const w = (await get("people")).find(p => p.k === t.w);
  page({title: (t.c + " " + t.n).trim(), say: t.p.map(p => p[1]).filter((x, k, a) => a.indexOf(x) === k).join(", ") || "A battle in Glory", who: w && face(w, null, true) || (t.s ? null : icon(t.t[0][0])), colour: "pink", crumbs: back("trainers", "ALL TRAINERS")}, fight(t, true), t.p[0] ? h("div", {class: "row", style: "margin-top:14px"}, [...new Set(t.p.map(p => p[0]))].map(x => h("a", {class: "btn", href: "#place-" + x}, "OPEN THE PLACE"))) : null); }
const REGION = {east: "EAST SIGMANIA", west: "WEST SIGMANIA", islands: "THE ISLANDS"};
async function places() {
  const pl = await get("places");
  page({title: "Places", say: "What lives there, who waits there, and what lies on the ground.", colour: "sky"}, LOOK("places"), Object.entries(REGION).map(([r, t]) => section(t, h("ul", {class: "lines"}, pl.filter(p => p.r === r).map(p => h("li", {}, h("span", {}, h("a", {href: "#place-" + p.id}, p.n))))))));
}
const pct = v => v == null ? "" : typeof v === "number" ? v + "%" : String(v);
async function place(id) {
  const [pl, trs, C] = await Promise.all([get("places"), get("trainers"), get("chapters").catch(() => [])]), p = pl.find(x => x.id === id); if (!p) return places();
  const T = Object.fromEntries(trs.map(t => [t.i, t])), bat = (p.t || []).map(i => T[i]).filter(Boolean), ch = C.filter(c => c.steps.some(s => s.p === p.n) || c.quests.some(q => q.p === p.n)), qs = C.flatMap(c => c.quests.filter(q => q.p === p.n).map(q => [c, q]));
  const wild = (rs) => h("ul", {class: "lines"}, rs.map(([m, lv, k, f]) => h("li", {}, icon(m, true), h("span", {}, monLink(m), f ? " (" + f + ")" : "", h("small", {}, "Lv " + lv)), h("span", {class: "pct"}, pct(k)))));
  page({title: p.n, small: REGION[p.r], say: [p.w ? PLURAL(new Set(p.w.flatMap(x => x[1].flatMap(s => s[1].map(r => r[0])))).size, "kind") + " of wild Pokémon" : "", bat.length ? PLURAL(bat.length, "battle") : "", p.i?.some(x => x[5]) ? PLURAL(p.i.filter(x => x[5]).length, "item") + " to find" : "", p.h ? "a shop" : ""].filter(Boolean).join(", ").replace(/^./, x => x.toUpperCase()) + ".", colour: "sky", crumbs: back("places", "ALL PLACES")},
    h("div", {class: "row", style: "margin-bottom:8px"}, h("a", {class: "btn primary", href: "#map-" + p.id}, "OPEN THE MAP")), ch.length ? h("div", {class: "row"}, ch.map(c => h("a", {class: "btn", href: "#ch" + c.n}, "WALKTHROUGH, CHAPTER " + c.n))) : null,
    p.w ? section("WILD POKÉMON", p.w.map(([label, secs], k) => fold(label, secs.map(s => s[0].replace("Grass/cave, ", "")).filter((x, i, a) => a.indexOf(x) === i).slice(0, 3).join(", "), () => h("div", {class: "two"}, secs.map(([t, rs]) => h("div", {}, h("h4", {}, t.replace("Grass/cave", "Walking").replace("any time", "all day")), wild(rs)))), p.w.length === 1))) : null,
    p.s?.some(s => s[4]) ? section("SOMEBODY WAITS HERE", cover(TAP, () => wild(p.s.filter(s => s[4]).map(s => [s[0], s[1], {static: "waits", gift: "joins you", egg: "Egg"}[s[2]]])))) : null,
    p.s?.some(s => !s[4]) ? section("SPECIAL POKÉMON", nospoil ? cover("Tap to see who waits here.", () => wild(p.s.filter(s => !s[4]).map(s => [s[0], s[1], {static: "waits", gift: "gift", egg: "Egg"}[s[2]]]))) : h("ul", {class: "lines"}, p.s.filter(s => !s[4]).map(s => h("li", {}, icon(s[0], true), h("span", {}, monLink(s[0]), h("small", {}, (s[1] ? "Lv " + s[1] + ", " : "") + s[3])), h("span", {class: "pct"}, {static: "waits", gift: "gift", egg: "Egg"}[s[2]]))))) : null,
    p.d ? section("TRADES", h("ul", {class: "lines"}, p.d.map(([a, b, n]) => h("li", {}, icon(b, true), h("span", {}, "Your ", monLink(a), " for ", monLink(b), n ? h("small", {}, "called " + n) : ""))))) : null,
    p.i?.some(x => x[5]) ? section("ON THE GROUND", h("ul", {class: "lines"}, p.i.filter(x => x[5]).map(([n, q, k, map, near]) => h("li", {}, h("i", {class: "mark " + k, title: k === "hidden" ? "Hidden" : "Item ball"}), h("span", {}, h("a", {href: "#item-" + slug(n)}, n), q > 1 ? " x" + q : "", h("small", {}, [map !== p.n ? map : "", near, k === "hidden" ? "hidden" : ""].filter(Boolean).join(", "))))))) : null,
    p.g ? section("GIFTS FROM PEOPLE", h("ul", {class: "lines"}, p.g.map(([n, q, pay]) => h("li", {}, h("span", {}, h("a", {href: "#item-" + slug(n)}, n), q > 1 ? " x" + q : "", pay ? h("small", {}, "for " + pay) : ""))))) : null,
    p.h ? section("SHOPS", p.h.map(([room, stock]) => fold(room, PLURAL(stock.length, "thing"), () => h("ul", {class: "lines"}, stock.map(([n, c]) => h("li", {}, h("span", {}, h("a", {href: "#item-" + slug(n)}, n)), h("span", {class: "pct"}, c ? "$" + c.toLocaleString("en") : ""))))))) : null,
    bat.length ? section("BATTLES", bat.map(t => fight(t))) : null,
    qs.length ? section("QUESTS HERE", h("ul", {class: "lines"}, qs.map(([c, q]) => h("li", {}, h("span", {}, h("a", {href: "#ch" + c.n + "/" + q.id}, q.t), h("small", {}, "Chapter " + c.n)))))) : null);
}
const SRC = {shop: "Shop", gift: "Gift", "bought/exchanged": "Trade or buy", hidden: "Hidden", "item ball": "On the ground", prize: "Prize", Pickup: "Pickup", "minigame prize": "Prize", "savings reward": "From Mom's savings", tree: "Tree", stolen: "Taken from a Pokémon", "held by wild Pokémon": "Held"};
async function items(q) {
  const all = await get("items"), kinds = [...new Set(all.map(x => x.k))], box = h("input", {type: "search", placeholder: "Name of an item or TM", "aria-label": "Find an item", value: q || ""}), sel = h("select", {"aria-label": "Kind"}, h("option", {value: ""}, "Every kind"), kinds.map(k => h("option", {}, k))), out = h("div");
  const draw = () => { const w = plain(box.value).split(/\s+/).filter(Boolean), hit = all.filter(x => (!sel.value || x.k === sel.value) && w.every(y => plain(x.n + " " + x.d).includes(y))).sort((a, b) => plain(a.n).localeCompare(plain(b.n), "en", {numeric: true})); out.replaceChildren(h("ul", {class: "lines", style: "margin-top:12px"}, hit.map(x => h("li", {}, h("span", {}, h("a", {href: "#item-" + slug(x.n)}, x.n), h("small", {}, x.d)))))); };
  box.addEventListener("input", draw); sel.addEventListener("change", draw);
  page({title: "Items", say: "Every item in the game and where to get it, TMs too.", colour: "blue"}, LOOK("items"), h("div", {class: "row"}, box, sel), out); draw();
}
async function item(k) {
  const [all, pl] = await Promise.all([get("items"), get("places")]), x = all.find(y => slug(y.n) === k); if (!x) return items(); const P = Object.fromEntries(pl.map(p => [p.id, p])), rank = ["item ball", "hidden", "gift", "bought/exchanged", "shop"];
  const rows = [...x.s].sort((a, b) => (rank.indexOf(a[0]) + 9) % 9 - (rank.indexOf(b[0]) + 9) % 9);
  page({title: x.n, small: x.k.toUpperCase(), say: x.d, colour: "blue", crumbs: back("items", "ALL ITEMS")}, section("WHERE TO GET IT", !rows.length && !x.h ? h("p", {class: "muted"}, "Nobody gives, sells or drops it as far as we know. Trainers may use it.") : null, h("ul", {class: "lines wide"}, rows.map(([kind, at, where, price, near]) => h("li", {}, h("span", {}, P[at] ? h("a", {href: "#place-" + at}, P[at].n) : where, h("small", {}, [where && P[at] && where !== P[at].n ? where : "", near].filter(Boolean).join(", "))), h("span", {class: "pct"}, (SRC[kind] || kind) + (price ? ", " + price : "")))), (x.h || []).map(([m, c]) => h("li", {}, icon(m, true), h("span", {}, monLink(m), h("small", {}, "Wild ones may hold it")), h("span", {class: "pct"}, pct(c)))))));
}
function ways(rows, name) {            // [part of the place, how, level, chance] -> "Walking at night, Lv 3 to 7, up to 40%"
  const by = new Map();
  for (const [lab, t, lv, k] of rows) {
    const walk = /Grass\/cave/.test(t), w = /Headbutt/.test(lab) ? "Headbutt" : /^Safari/.test(lab) ? "Safari" : /Contest/.test(lab) ? "Bug-Catching Contest" : walk ? "Walking" : t[0].toUpperCase() + t.slice(1), time = !walk || /any/.test(t) ? "" : /night/.test(t) ? "night" : t.replace("Grass/cave, ", "");
    if (!by.has(w)) by.set(w, {times: new Set(), lv: [], k: [], where: new Set()}); const o = by.get(w); o.times.add(time); (String(lv).match(/\d+/g) || []).forEach(n => o.lv.push(+n)); if (typeof k === "number") o.k.push(k); const part = lab.replace(/: Headbutt$/, ""); if (part && part !== name && !(name || "").startsWith(part) && !/^(Safari|Bug)/.test(part)) o.where.add(part);
  }
  return [...by].map(([w, o]) => { const t = [...o.times].filter(Boolean), lo = Math.min(...o.lv), hi = Math.max(...o.lv); return [w + (t.length && !o.times.has("") && !(t.includes("night") && t.length > 1) ? (t[0] === "night" ? " at night" : " in the " + t.join(" or ")) : ""), o.lv.length ? "Lv " + (lo === hi ? lo : lo + " to " + hi) : "", o.k.length ? (o.k.length > 1 ? "up to " : "") + Math.max(...o.k) + "%" : "", o.where.size && o.where.size < 4 ? [...o.where].join(", ") : ""].filter(Boolean).join(", "); });
}
function gate(then) { page({title: "???", say: "This page gives away a twist of the story."}, cover(TAP, () => { known.add(location.hash.slice(5)); known.add(location.hash.slice(1)); then(); return []; })); }
async function mon(id) {
  const [where, pl, L, MV] = await Promise.all(["where", "places", "learn", "moves"].map(get)); if (!M[id]) return trainers(); const v = M[id], P = Object.fromEntries(pl.map(p => [p.id, p])), rows = where[id] || [], by = new Map();
  if (twist(id) && !known.has(id)) return gate(() => mon(id));
  if (hid(id)) { shown.add(id); }
  for (const [p, lab, t, lv, k] of rows) { if (!by.has(p)) by.set(p, []); by.get(p).push([lab, t, lv, k]); }
  const from = Object.entries(L).filter(([, x]) => x.v.some(e => e[0] === id)).map(([k, x]) => [k, x.v.find(e => e[0] === id)[1]]), mvl = i => h("a", {href: "#move-" + slug(MV.m[i][0])}, MV.m[i][0]), chips = a => h("ul", {class: "lines"}, a.map(i => h("li", {}, h("span", {}, mvl(i)), h("span", {class: "pct"}, MV.m[i][7] || ""))));
  page({title: v[0], small: twist(id) ? "No. ???" : "No. " + String(v[1]).padStart(3, "0"), say: [h("div", {class: "row"}, v[2].map(typeChip)), twist(id) ? null : h("div", {class: "row"}, h("a", {class: "btn", href: "../#" + v[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}, "▶ OPEN IN THE POKEDEX"))], who: h("img", {src: art(id, "front"), alt: v[0]})},
    section("WHERE TO FIND IT", twist(id) && !by.size ? h("p", {class: "muted"}, "You battle him, but he cannot be caught.") : by.size ? h("ul", {class: "lines wide"}, [...by].map(([p, a]) => h("li", {}, h("span", {}, P[p] ? h("a", {href: "#place-" + p}, P[p].n) : p, ways(a, P[p]?.n).map(x => h("small", {}, x)))))) : h("p", {class: "muted"}, from.length ? "Not in the wild. Evolve one." : "Not in the wild.")),
    from.length || L[id].v.length ? section("EVOLUTION", h("ul", {class: "lines wide"}, from.map(([k, w]) => h("li", {}, icon(k, true), h("span", {}, "From ", monLink(k), h("small", {}, w)))), L[id].v.map(([k, w]) => h("li", {}, icon(k, true), h("span", {}, "Into ", monLink(k), h("small", {}, w))))), L[id].n ? h("p", {class: "muted", style: "margin-top:8px"}, L[id].n) : null) : null,
    L[id].b ? section("BASE STATS", h("ul", {class: "lines"}, ["HP", "Attack", "Defense", "Sp. Atk", "Sp. Def", "Speed"].map((n, k) => h("li", {}, h("span", {}, n), h("span", {class: "pct"}, String(L[id].b[k])))))) : null,
    section("ABILITIES", h("ul", {class: "lines wide"}, [...new Set(L[id].a)].map(a => h("li", {}, h("span", {}, h("a", {href: "#ability-" + slug(a)}, a), h("small", {}, MV.a[a] || "")))))),
    section("MOVES", fold("By level", String(L[id].l.length), () => h("ul", {class: "lines"}, L[id].l.map(([lv, i]) => h("li", {}, h("span", {}, mvl(i)), h("span", {class: "pct"}, lv ? "Lv " + lv : "on evolving"))))), L[id].t.length ? fold("By TM", String(L[id].t.length), () => chips(L[id].t)) : null, L[id].u.length ? fold("From a move tutor", String(L[id].u.length), () => chips(L[id].u)) : null, L[id].e.length ? fold("Egg moves", String(L[id].e.length), () => chips(L[id].e)) : null));
}
async function move(k) {
  const [MV, L, pl] = await Promise.all(["moves", "learn", "places"].map(get)), hit = Object.entries(MV.m).find(([, v]) => slug(v[0]) === k); if (!hit) return items(k.replace(/-/g, " ")); if (hit[1][8] && !toldOf()) return gate(() => move(k)); const [i, v] = hit, n = +i, P = Object.fromEntries(pl.map(p => [p.id, p])), tut = MV.u.filter(u => u[0] === n);
  const who = Object.entries(L).map(([m, x]) => [m, [x.l.filter(a => a[1] === n).map(a => a[0] ? "Lv " + a[0] : "on evolving")[0], x.t.includes(n) && v[7], x.u.includes(n) && "Tutor", x.e.includes(n) && "Egg"].filter(Boolean)]).filter(x => x[1].length && (v[8] || !twist(x[0])));
  page({title: v[0], small: "MOVE", say: [h("div", {class: "row"}, typeChip(v[1]), h("span", {}, v[2] + ", power " + v[3] + ", accuracy " + v[4] + ", PP " + v[5])), v[6]], colour: "blue"}, tut.length || v[7] ? section("HOW TO TEACH IT", h("ul", {class: "lines wide"}, v[7] ? h("li", {}, h("span", {}, h("a", {href: "#item-" + slug(v[7] + " " + v[0])}, v[7] + " " + v[0]))) : null, tut.map(u => h("li", {}, h("span", {}, u[1].map(([p, t]) => h("div", {}, h("a", {href: "#place-" + p}, t))), h("small", {}, "Move tutor, for " + u[2].join(", "))))))) : null,
    !who.length ? h("p", {class: "muted"}, "Only trainers' Pokémon know it.") : section(PLURAL(who.length, "POKÉMON").replace("POKÉMONs", "POKÉMON") + " LEARN IT", h("ul", {class: "lines"}, who.map(([m, w]) => h("li", {}, icon(m, true), h("span", {}, monLink(m)), h("span", {class: "pct"}, w.join(", ")))))));
}
async function ability(k) {
  const [MV, L] = await Promise.all(["moves", "learn"].map(get)), a = Object.keys(MV.a).find(x => slug(x) === k); if (!a) return faq(); const who = Object.entries(L).filter(([, x]) => x.a.includes(a)); if (who.length && who.every(([m]) => twist(m)) && !toldOf()) return gate(() => ability(k));
  page({title: a, small: "ABILITY", say: MV.a[a] || "No description.", colour: "blue"}, section("WHO HAS IT", who.length ? h("ul", {class: "lines"}, who.map(([m]) => h("li", {}, icon(m, true), h("span", {}, monLink(m))))) : h("p", {class: "muted"}, "Only a form or a trainer's Pokémon has it.")));
}
async function faq(at) {
  const F = await get("faq"), link = to => /^q-/.test(to) ? null : /^ch\d/.test(to) ? to : to === "play" ? "../play/" : to.startsWith("place:") ? names.m.get(to.slice(6)) : null, C = await get("chapters").catch(() => []);
  const dest = to => { if (!to) return null; const c = /^q-/.test(to) && C.find(x => x.quests.some(q => q.id === to)), u = c ? "ch" + c.n + "/" + to : link(to); return u ? h("p", {}, h("a", {class: "btn", href: u.startsWith("..") ? u : "#" + u}, to === "play" ? "OPEN GET GLORY" : "SHOW ME HOW")) : null; };
  page({title: "Questions", say: "Stuck? Look here first. Then try SEARCH at the top.", who: h("img", {src: "img/people/sten-erik.png", alt: "", class: nospoil ? "blur" : null}), colour: "sky"}, h("div", {class: "row", style: "margin-bottom:8px"}, h("a", {class: "btn primary", href: "#quiz"}, "QUIZ ANSWERS AND PASSWORDS")), F.map(s => section(s.sec.toUpperCase(), s.items.map(x => { const id = slug(x.q), d = fold(x.q, "", () => h("div", {class: "qa in"}, h("p", {}, rich(x.a)), x.list?.length ? h("ul", {}, x.list.map(l => h("li", {}, rich(l)))) : null, x.table?.length ? h("div", {class: "scroll"}, h("table", {}, h("tr", {}, x.table[0].map(c => h("th", {}, c))), x.table.slice(1).map(r => h("tr", {}, r.map(c => h("td", {}, rich(c))))))) : null, dest(x.to)), id === at); d.id = id; return d; }))));
  if (at) document.getElementById(at)?.scrollIntoView({block: "center"});
}

// ---- every quiz, riddle and password in one place. The answers are the tables of the quests in chapters.json; a quest whose answers
// stand in its sentences instead has them here (read them again in the game for every new version).
const QUIZ = ["q-0002", "q-0023", "q-0039", "q-0048", "q-0070", "q-0076", "q-0073", "q-0084", "q-0123", "q-0125", "q-0151", "q-0146", "q-0007", "q-0155", "q-0188", "q-0180", "q-0202", "q-0212",
  "q-0235", "q-0262", "q-0266", "q-0280", "q-0284", "q-0133", "q-0309", "q-0315", "q-0322", "q-0323", "q-0335", "q-0346", "q-0067", "q-0352", "q-0166"];
const ANSWERS = {
  "q-0123": [["Riddle", "Answer"], ["The first", "Bathtub"], ["The second", "Someone’s toupee"], ["The third", "Gym"]],
  "q-0155": [["Password for the north exit", "570819"]],
  "q-0323": [["Password on the office PC", "1 4 2 4 6"]],
  "q-0315": [["The Apeshii quiz, far north-west house", "Answer"], ["First", "3"], ["Second", "Metal Coat"], ["Third", "Gorambe"], ["Fourth", "20"], ["Fifth", "Gorilla Tactics"]],
};
const CUT = {"q-0309": 5};                                                      // the other rows of that table are prizes, not answers
async function quiz(at) {
  const C = await get("chapters"), Q = new Map(C.flatMap(c => c.quests.map(q => [q.id, [c, q]])));
  const table = t => h("div", {class: "scroll"}, h("table", {}, h("tr", {}, t[0].map(x => h("th", {}, x))), t.slice(1).map(r => h("tr", {}, r.map(x => h("td", {}, String(x)))))));
  const one = ([c, q]) => {
    const t = ANSWERS[q.id] || (q.table && q.table.slice(0, CUT[q.id] || q.table.length)); if (!t) return null;
    const body = () => [table(t), h("p", {}, h("a", {class: "btn", href: "#ch" + c.n + "/" + q.id}, "SHOW ME HOW"))];
    const d = fold(q.t, q.p, () => h("div", {class: "qa in"}, q.spoil ? cover(TAP, body) : nospoil ? cover("Tap to see the answers.", body) : body()), q.id === at); d.id = q.id; d.classList.add("quiz"); return d;
  };
  page({title: "Quiz answers", say: "Every quiz, riddle and password, in the order you meet them." + (nospoil ? " The answers wait behind a tap." : ""), colour: "sky", crumbs: back("faq", "ALL QUESTIONS")},
    C.map(c => [c, QUIZ.map(id => Q.get(id)).filter(x => x && x[0].n === c.n).map(one).filter(Boolean)]).filter(([, l]) => l.length).map(([c, l]) => section("CHAPTER " + c.n + ": " + c.title.toUpperCase(), l)));
  if (at) document.getElementById(at)?.scrollIntoView({block: "center"});
}

// ---- top of the page
const TABS = [["../", "HOME", ""], ["#walkthrough", "WALKTHROUGH", "pink"], ["#trainers", "TRAINERS", "blue"], ["../#pokedex", "POKEDEX", "sky"], ["../showdown/", "SHOWDOWN", "pink"], ["#faq", "FAQ", ""], ["../lab/", "CLAUDE'S LAB", "blue"], ["../play/", "GET GLORY", "pink"]];
function bar(on) { const t = document.getElementById("tabs"); t.replaceChildren(...TABS.map(([to, text, c]) => h("a", {href: to, "data-c": c || null, "aria-current": text === on ? "page" : null}, text))); t.querySelector("[aria-current]")?.scrollIntoView({block: "nearest", inline: "center"}); }
function switches() {
  let theme = "auto"; try { theme = localStorage.getItem("sigma-theme") || "auto"; } catch (e) {}
  const set = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
  document.getElementById("daynight").replaceChildren(...[["auto", "AUTO"], ["light", "DAY"], ["dark", "NIGHT"]].map(([id, t]) => h("button", {type: "button", "aria-pressed": String(theme === id), onclick: () => { set("sigma-theme", id === "auto" ? "" : id); if (id === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = id; switches(); }}, t)));
  document.getElementById("spoilers").replaceChildren(...[["", "VISIBLE"], ["1", "NAMES ONLY"], ["2", "NONE"]].map(([v, t]) => h("button", {type: "button", "aria-pressed": String(nospoil === v), title: v ? "Hide the pictures" + (v === "2" ? " and the names of our Pokémon" : "") + " on this device" : "Show everything", onclick: () => { nospoil = v; set("sigma-nospoil", v); shown.clear(); switches(); route(true); }}, t)));
}
// the companion: the map, the checklist and the teams side by side (companion.js); #read3 = the same chapter as a page to read
let away = null;
async function beside(n, at) {
  const m = await import("./companion.js"); away = m.leaveCompanion;
  await m.companion(+n, at, {h, get, slug, typeChip, icon, monName, hid, cover, TAP, say, todo, how, blur: () => !!nospoil, mons: () => M, know: id => known.add(id), told: toldOf, me: id => { game.me = id; }});
}
const ROUTES = [[/^walkthrough$/, walkthrough, "WALKTHROUGH"], [/^missable$/, missable, "WALKTHROUGH"], [/^ch(\d+)(?:\/([\w-]+))?$/, beside, "WALKTHROUGH"], [/^read(\d+)(?:\/([\w-]+))?$/, (n, at) => chapter(+n, at), "WALKTHROUGH"], [/^map-(.+)$/, p => beside(store.get("sigma-guide-last", 0) || 1, "at-" + p), "WALKTHROUGH"], [/^find-(\d+)$/, i => beside(store.get("sigma-guide-last", 0) || 1, "t" + i), "WALKTHROUGH"], [/^sync-([0-9A-Za-z-]+)$/, async code => { let ok = false; try { ok = await Done.join(code); } catch (e) {} location.replace("#" + (ok ? "ch" + store.get("sigma-guide-last", 1) : "walkthrough")); }, "WALKTHROUGH"], [/^trainers$/, trainers, "TRAINERS"], [/^who-(.+)$/, person, "TRAINERS"], [/^t(\d+)$/, i => one(+i), "TRAINERS"], [/^places$/, places, "TRAINERS"], [/^place-(.+)$/, place, "TRAINERS"], [/^items$/, () => items(), "TRAINERS"], [/^item-(.+)$/, item, "TRAINERS"], [/^mon-(.+)$/, mon, "POKEDEX"], [/^move-(.+)$/, move, "POKEDEX"], [/^ability-(.+)$/, ability, "POKEDEX"], [/^faq(?:\/(.+))?$/, faq, "FAQ"], [/^quiz(?:\/([\w-]+))?$/, quiz, "FAQ"]];
try { history.scrollRestoration = "manual"; } catch (e) {}
let turn = 0, was = null, going = false; const kept = new Map();       // address -> how far down, what was open, which spoilers were tapped
addEventListener("popstate", () => { going = true; }); addEventListener("click", ev => { if (ev.target.closest?.("a")) { going = false; keep(); } }, true);
const parts = () => [...main.querySelectorAll("details")], covers = () => [...main.querySelectorAll(".cover")];
function keep() { if (was != null) kept.set(was, {to: was, y: scrollY, open: parts().map(d => d.open), taps}); }
let taps = [];
main.addEventListener("click", ev => { const c = ev.target.closest(".cover"); if (c) { const li = c.closest("[id]"); if (li) taps.push(li.id); } }, true);
function restore(k) { for (const id of k.taps) document.getElementById(id)?.querySelector(".cover")?.click(); parts().forEach((d, i) => { if (k.open[i]) d.open = true; }); for (const ms of [0, 60, 250]) setTimeout(() => { if (was === k.to && Math.abs(scrollY - k.y) > 2) window.scrollTo(0, k.y); }, ms); }
async function route(stay) {
  const to = decodeURIComponent(location.hash.slice(1)) || "walkthrough", hit = ROUTES.find(([rx]) => rx.test(to)) || ROUTES[0], mine = ++turn; bar(hit[2]);
  try { M = await get("mons"); await lexicon(); if (mine !== turn) return; const at = to.match(hit[0]); const back = stay !== true && going && kept.get(to); going = false; const ch = /^read\d+(?=\/)/.exec(to), there = stay !== true && !back && ch && was && was.split("/")[0] === ch[0] && document.getElementById(to.split("/")[1]); if (there) { was = to; go(there.id); return; } if (stay !== true) window.scrollTo(0, 0); was = to; taps = []; if (away) { away(); away = null; } await hit[1](...(at ? at.slice(1) : [])); if (back) { restore(back); return; } if (stay !== true && !/\/./.test(to) && !/^ch\d/.test(to)) main.focus({preventScroll: true}); }
  catch (e) { console.error(e); main.replaceChildren(h("p", {class: "wait"}, "This page could not be opened. ", h("a", {href: "#walkthrough"}, "Go to the walkthrough"))); }
}
addEventListener("hashchange", () => route()); switches(); route();
