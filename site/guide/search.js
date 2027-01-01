// The search of the whole website (2026-12-26, Arvind: "den search funksjonene de har på nettsiden deres er fin"): one button, one dialog, every page.
// A page takes it with <script type="module" src=".../guide/search.js"></script>; it puts its button in the header. "/" or Ctrl/Cmd + K opens it.
import "./name.js";                      // the name button beside it, so every page has both
const here = new URL(".", import.meta.url).href, site = new URL("../", here).href;
const el = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v); e.append(...kids.flat().filter(x => x != null)); return e; };
export const plain = s => String(s).toLowerCase().replace(/ø/g, "o").replace(/æ/g, "ae").replace(/å/g, "a").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’.]/g, "");
const KIND = {chapter: ["WALKTHROUGH", 9], step: ["WALKTHROUGH", 6], quest: ["QUESTS", 7], faq: ["FAQ", 8], pokemon: ["POKEMON", 9], person: ["TRAINERS", 9], place: ["PLACES", 9], item: ["ITEMS", 8], move: ["MOVES", 5], ability: ["ABILITIES", 5], trainer: ["OTHER TRAINERS", 3]};
const ORDER = ["POKEMON", "TRAINERS", "PLACES", "ITEMS", "WALKTHROUGH", "QUESTS", "FAQ", "MOVES", "ABILITIES", "OTHER TRAINERS"];
let index = null, box = null, field = null, out = null, picked = 0;
const mode = () => { try { return localStorage.getItem("sigma-nospoil") || ""; } catch (e) { return ""; } };
async function load() {
  if (index) return index;
  const rows = await (await fetch(here + "data/search.json")).json();
  rows.push(["faq", "Quiz answers", "Every quiz, riddle and password", "quiz", "quiz answer question riddle password code"]);      // a page made from the chapters, so the data builder does not know it
  return index = rows.map(([kind, title, sub, to, text, whole]) => ({kind, title, sub, to, text, whole, a: plain(title), b: plain(sub), c: plain(text)}));
}
const near = (a, b) => {                 // one letter wrong, missing, added or swapped
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
};
export function find(rows, q, loose) {
  const words = plain(q).split(/\s+/).filter(Boolean); if (!words.length) return [];
  const all = words.join(" "), hits = [];
  for (const r of rows) {
    if (r.whole && r.a !== all) continue;        // a twist of the story: only for somebody who knows the whole name
    let s = 0;
    for (const w of words) {
      const at = r.a.indexOf(w), start = at === 0 || r.a[at - 1] === " " || r.a[at - 1] === "-";
      const k = at >= 0 && start ? 12 : at >= 0 ? 6 : (" " + r.b).includes(" " + w) ? 4 : (" " + r.c).includes(" " + w) ? 2 : r.b.includes(w) || (w.length > 3 && r.c.includes(w)) ? 1 : loose && w.length > 3 && r.a.split(/[ -]/).some(x => near(x, w) || (x.length > w.length && near(x.slice(0, w.length), w))) ? 5 : 0;
      if (!k) { s = 0; break; } s += k;
    }
    if (!s) continue;
    if (r.a === all) s += 40; else if (r.a.startsWith(all)) s += 16; else if (r.a.includes(all)) s += 8;
    hits.push([s + KIND[r.kind][1], r]);
  }
  hits.sort((x, y) => y[0] - x[0] || x[1].a.length - y[1].a.length);
  return !hits.length && !loose ? find(rows, q, true) : hits;
}
function mark(text, words) {             // the words in bold; plain() keeps the length of a letter except for æ and quotes, so look word by word
  return text.split(/(\s+)/).map(t => words.some(w => plain(t).includes(w)) ? el("mark", {}, t) : t);
}
function snippet(r, words) {
  if (!r.text) return null;
  const parts = r.text.split(/\s+/), k = parts.findIndex(p => words.some(w => plain(p).includes(w))); if (k < 0 && r.kind !== "ability" && r.kind !== "move" && r.kind !== "pokemon") return null;
  const from = Math.max(0, k - 6); return el("small", {}, (from ? "... " : ""), ...mark(parts.slice(from, from + 22).join(" "), words), parts.length > from + 22 ? " ..." : "");
}
async function draw() {
  const q = field.value.trim(), rows = await load(); if (q !== field.value.trim()) return;
  if (!q) { out.replaceChildren(el("p", {class: "ss-hint"}, "Try a Pokemon, a person, a town, an item, a move, or what you are stuck on.")); return; }
  const hits = find(rows, q), words = plain(q).split(/\s+/).filter(Boolean), groups = new Map(); picked = 0;
  const hide = mode() === "2";
  for (const [s, r] of hits) { const g = KIND[r.kind][0]; if (!groups.has(g)) groups.set(g, {best: s, rows: []}); groups.get(g).rows.push(r); }
  const sorted = [...groups].sort((a, b) => b[1].best - a[1].best || ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
  out.replaceChildren(...(sorted.length ? sorted.map(([g, v]) => {
    const list = el("div", {class: "ss-list"}), more = n => v.rows.slice(list.children.length, n).forEach(r => list.append(el("a", {href: here + "#" + r.to, onclick: () => close()}, el("b", {}, ...(hide && r.kind === "pokemon" ? ["???"] : mark(r.title, words))), el("i", {}, r.sub), hide && /pokemon|trainer|place/.test(r.kind) ? null : snippet(r, words))));
    more(sorted.length === 1 ? 20 : 5);
    const btn = v.rows.length > list.children.length ? el("button", {type: "button", class: "ss-more", onclick: () => { more(list.children.length + 20); if (list.children.length >= v.rows.length) btn.remove(); else btn.textContent = "MORE (" + (v.rows.length - list.children.length) + ")"; }}, "MORE (" + (v.rows.length - list.children.length) + ")") : null;
    return el("section", {}, el("h3", {}, g), list, btn);
  }) : [el("p", {class: "ss-hint"}, "Nothing found for “" + q + "”. Try one word, or look in the FAQ.")]));
  show(0);
}
const links = () => [...out.querySelectorAll("a")];
function show(k) { const a = links(); a.forEach(x => x.classList.remove("on")); if (!a.length) return; picked = (k + a.length) % a.length; a[picked].classList.add("on"); if (k) a[picked].scrollIntoView({block: "nearest"}); }
function close() { if (box && box.open) box.close(); }
export function open(q) {
  if (!box) {
    let wait; field = el("input", {type: "search", placeholder: "Search everything", "aria-label": "Search everything", autocomplete: "off", spellcheck: "false", oninput: () => { clearTimeout(wait); wait = setTimeout(draw, 80); },
      onkeydown: ev => { if (ev.key === "ArrowDown") { ev.preventDefault(); show(picked + 1); } else if (ev.key === "ArrowUp") { ev.preventDefault(); show(picked - 1); } else if (ev.key === "Enter") { const a = links()[picked]; if (a) { ev.preventDefault(); a.click(); } } }});
    out = el("div", {class: "ss-out", "aria-live": "polite"});
    box = el("dialog", {class: "ss", "aria-label": "Search the website"}, el("div", {class: "ss-box"}, el("div", {class: "ss-top"}, field, el("button", {type: "button", onclick: close}, "CLOSE")), out));
    box.addEventListener("click", ev => { if (ev.target === box) close(); }); document.body.append(box);
  }
  if (!box.open) box.showModal(); if (q != null) field.value = q; field.focus(); field.select(); draw();
}
if (!document.querySelector('link[data-ss]')) document.head.append(el("link", {rel: "stylesheet", href: here + "search.css", "data-ss": ""}));
const head = document.querySelector(".topbar header");
if (head && !head.querySelector(".ss-open")) {
  const b = el("button", {type: "button", class: "ss-open", onclick: () => open()}, el("span", {"aria-hidden": "true"}), "SEARCH"); const first = head.querySelector("h1, .titles"); first ? first.after(b) : head.append(b);
}
document.addEventListener("keydown", ev => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target || {}).tagName) || (ev.target || {}).isContentEditable;
  if ((ev.key === "k" && (ev.metaKey || ev.ctrlKey)) || (ev.key === "/" && !typing && !document.querySelector("dialog[open]"))) { ev.preventDefault(); open(); }
});
window.sigmaSearch = open;
