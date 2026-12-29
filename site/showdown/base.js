// What every part of the battle page shares: the data of the released game, small builders for the page, pictures and names
// that respect the website's SPOILERS switch.
export const h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v);
  e.append(...kids.flat(9).filter(x => x != null && x !== false && x !== "")); return e;
};
/** replaceChildren that takes lists and skips nothings, like h(). */
export const fill = (e, ...kids) => { e.replaceChildren(...kids.flat(9).filter(x => x != null && x !== false && x !== "")); return e; };
export const id = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
export const store = {get: (k, or) => { try { return JSON.parse(localStorage.getItem(k)) ?? or; } catch (e) { return or; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* a private window */ } }};
export const raw = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };

export let D = null;
export async function load() {
  const r = await fetch("data.json"); if (!r.ok) throw Error("data.json " + r.status);
  D = await r.json(); for (const m of Object.values(D.mons)) if (m.sx) m.sid = m.sx.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97)); D.moveAt = new Map(D.moveIds.map((m, i) => [m, i])); D.sid = Object.fromEntries(Object.entries(D.mons).map(([k, m]) => [m.sid, k]));
  return D;
}
export const move = m => D.moves[typeof m === "number" ? m : D.moveAt.get(id(m))];
export const TYPE = {Normal: "#8a8a6a", Fire: "#e2622a", Water: "#4a7fe0", Grass: "#4f9a3a", Electric: "#c9a300", Ice: "#4fa9a9", Fighting: "#b0362e", Poison: "#93409a", Ground: "#b8963e", Flying: "#8d78d8", Psychic: "#e0457a", Bug: "#8a9a1e", Rock: "#a08a36", Ghost: "#6a5390", Dragon: "#6238e8", Dark: "#5f4a3c", Steel: "#7d7da0", Fairy: "#d2689a"};
export const typeChip = t => h("span", {class: "type", style: "background:" + (TYPE[t] || "#777")}, t);
export const STATS = [["hp", "HP"], ["attack", "Attack"], ["defense", "Defense"], ["sp_attack", "Sp. Atk"], ["sp_defense", "Sp. Def"], ["speed", "Speed"]], SHORT = ["HP", "Atk", "Def", "SpA", "SpD", "Spe"];
export const NATURES = {Hardy: [], Lonely: [1, 2], Brave: [1, 5], Adamant: [1, 3], Naughty: [1, 4], Bold: [2, 1], Docile: [], Relaxed: [2, 5], Impish: [2, 3], Lax: [2, 4], Timid: [5, 1], Hasty: [5, 2], Serious: [], Jolly: [5, 3], Naive: [5, 4],
  Modest: [3, 1], Mild: [3, 2], Quiet: [3, 5], Bashful: [], Rash: [3, 4], Calm: [4, 1], Gentle: [4, 2], Sassy: [4, 5], Careful: [4, 3], Quirky: []};
export const stat = (base, i, level, iv, ev, nature) => {
  if (!i) return base === 1 ? 1 : Math.floor((2 * base + iv + Math.floor(ev / 4)) * level / 100) + level + 10;
  const n = NATURES[nature] || [], v = Math.floor((2 * base + iv + Math.floor(ev / 4)) * level / 100) + 5; return Math.floor(v * (n[0] === i ? 110 : n[1] === i ? 90 : 100) / 100);
};
// the type chart (Gen 6 and later, as in the game): what hits for x2, x0.5 and x0
const CHART = {Normal: ["", "Rock Steel", "Ghost"], Fire: ["Grass Ice Bug Steel", "Fire Water Rock Dragon"], Water: ["Fire Ground Rock", "Water Grass Dragon"], Grass: ["Water Ground Rock", "Fire Grass Poison Flying Bug Dragon Steel"],
  Electric: ["Water Flying", "Electric Grass Dragon", "Ground"], Ice: ["Grass Ground Flying Dragon", "Fire Water Ice Steel"], Fighting: ["Normal Ice Rock Dark Steel", "Poison Flying Psychic Bug Fairy", "Ghost"],
  Poison: ["Grass Fairy", "Poison Ground Rock Ghost", "Steel"], Ground: ["Fire Electric Poison Rock Steel", "Grass Bug", "Flying"], Flying: ["Grass Fighting Bug", "Electric Rock Steel"], Psychic: ["Fighting Poison", "Psychic Steel", "Dark"],
  Bug: ["Grass Psychic Dark", "Fire Fighting Poison Flying Ghost Steel Fairy"], Rock: ["Fire Ice Flying Bug", "Fighting Ground Steel"], Ghost: ["Psychic Ghost", "Dark", "Normal"], Dragon: ["Dragon", "Steel", "Fairy"],
  Dark: ["Psychic Ghost", "Fighting Dark Fairy"], Steel: ["Ice Rock Fairy", "Fire Water Electric Steel"], Fairy: ["Fighting Dragon Dark", "Fire Poison Steel"]};
const has = (s, t) => (" " + (s || "") + " ").includes(" " + t + " ");
export const effect = (type, types) => types.reduce((n, t) => n * (has(CHART[type]?.[0], t) ? 2 : has(CHART[type]?.[1], t) ? 0.5 : has(CHART[type]?.[2], t) ? 0 : 1), 1);

// ---- pictures and names: SPOILERS (sigma-nospoil: "" all, "1" names only, "2" nothing); what was shown on the dex pages stays shown
export const spoil = {mode: raw("sigma-nospoil"), shown: new Set(raw("sigma-nospoil-shown").split(",").filter(Boolean))};
const baseOf = k => { const m = D.mons[k]; return m && m.f ? m.f : k; };
export const hidden = k => !!spoil.mode && D.mons[k] && !spoil.shown.has(D.mons[baseOf(k)].sid);
/** The name on the page: "Mega Leafaxer", "S.Rotom (Rot.Fairy)", or ??? */
export function label(k) {
  const m = D.mons[k]; if (!m) return String(k);
  if (hidden(k) && spoil.mode === "2") return "???";
  return !m.f ? m.n : m.fn === "Mega" ? "Mega " + D.mons[m.f].n : D.mons[m.f].n + " (" + m.fn + ")";
}
export function pic(k, view = "icon", size = 0, cls = "") {
  const m = D.mons[k];
  if (!m || hidden(k)) return h("span", {class: ("nopic " + view + " " + cls).trim(), role: "img", "aria-label": m ? label(k) : "Unknown"}, "?");
  return h("img", {class: (view + " " + cls).trim(), src: m.p + view + ".png", alt: label(k), loading: view === "icon" ? "lazy" : null, width: size || (view === "icon" ? 32 : 80), height: size || (view === "icon" ? 32 : 80), draggable: "false"});
}
/** From the battle's words ("Leafaxer-Mega, F") to our id. */
export const monId = details => { const n = id(String(details).split(",")[0]); return D.mons[n] ? n : ""; };

// ---- faces: the trainers of the game that the help pages already show (guide/img/people)
export const FACES = ["pinky-sunniva", "beverley", "arvind", "casper", "ruben", "lil-hulk", "devilry", "p-femboy", "adrian", "johadelet", "thinktwice", "eivind", "bomlosjef", "magnus", "emil", "ice-price", "ludvig", "joar", "noora", "aksel", "fredrik", "ragnarok", "kevin-l", "lucas", "m-jackson", "piccolo", "claude"];
export const cleanFace = f => FACES.includes(f) ? f : "";
/** The face this visitor chose; without one, the trainer who has his name, or one that goes with the name. */
export const faceOf = who => { const n = id(who); return FACES.find(f => id(f) === n) || FACES[[...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % (FACES.length - 1)]; };
export const face = f => spoil.mode ? h("span", {class: "nopic face", "aria-hidden": "true"}, "?") : h("img", {class: "face", src: "../guide/img/people/" + f + ".png", alt: "", width: 80, height: 80, draggable: "false"});

// ---- a small window by a button (lists of formats, teams, options): one at a time, a click beside it closes it
let pop = null;
export function closePop() { if (!pop) return; const p = pop; pop = null; p.box.remove(); p.from.setAttribute("aria-expanded", "false"); removeEventListener("pointerdown", p.out, true); removeEventListener("keydown", p.key, true); removeEventListener("resize", closePop); }
export function popup(from, cls, ...kids) {
  if (pop && pop.from === from) { closePop(); return null; } closePop(); hideTip();
  const box = h("div", {class: "pop " + cls}, kids); document.body.append(box); from.setAttribute("aria-expanded", "true");
  const r = from.getBoundingClientRect(), w = box.offsetWidth, tall = box.offsetHeight, under = r.bottom + 4 + tall < innerHeight || r.top < tall;
  box.style.left = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - w - 8)) + scrollX + "px"; box.style.top = (under ? r.bottom + 4 : r.top - tall - 4) + scrollY + "px";
  pop = {box, from, out: e => { if (!box.contains(e.target) && !from.contains(e.target)) closePop(); }, key: e => { if (e.key === "Escape") { e.stopPropagation(); closePop(); from.focus(); } }};
  addEventListener("pointerdown", pop.out, true); addEventListener("keydown", pop.key, true); addEventListener("resize", closePop); (box.querySelector("[aria-pressed=true], input") || box.querySelector("button") || box).focus({preventScroll: true}); return box;
}

// ---- what a thing is: beside it while the mouse is on it, or after a long press on a phone
let tipBox = null, tipFor = null;
export function hideTip() { if (tipBox) tipBox.remove(); tipBox = tipFor = null; }
export function showTip(el, kids) {
  hideTip(); if (!kids || !el.isConnected) return; tipFor = el; tipBox = h("div", {class: "tipbox", role: "tooltip"}, kids); document.body.append(tipBox);
  const r = el.getBoundingClientRect(), w = tipBox.offsetWidth, tall = tipBox.offsetHeight, wide = document.documentElement.clientWidth;
  const top = r.top - tall - 8 > 4 ? r.top - tall - 8 : r.bottom + 8 + tall < innerHeight ? r.bottom + 8 : Math.max(4, innerHeight - tall - 4);
  tipBox.style.left = Math.max(6, Math.min(r.left, wide - w - 6)) + "px"; tipBox.style.top = top + "px";
}
addEventListener("pointerdown", e => { if (tipBox && !(tipFor && tipFor.contains(e.target))) hideTip(); }, true); addEventListener("scroll", hideTip, {passive: true, capture: true});
export function tip(el, make) {
  let hold = 0, held = false; const off = () => clearTimeout(hold);
  el.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") showTip(el, make()); }); el.addEventListener("pointerleave", e => { off(); if (e.pointerType === "mouse") hideTip(); });
  el.addEventListener("focus", () => { if (el.matches(":focus-visible")) showTip(el, make()); }); el.addEventListener("blur", hideTip);
  el.addEventListener("pointerdown", e => { held = false; if (e.pointerType !== "mouse") hold = setTimeout(() => { held = true; showTip(el, make()); }, 380); }); el.addEventListener("pointerup", off); el.addEventListener("pointercancel", off);
  el.addEventListener("click", e => { if (held) { held = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true); el.addEventListener("contextmenu", e => { if (held || matchMedia("(pointer: coarse)").matches) e.preventDefault(); }); return el;
}
