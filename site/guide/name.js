// Who you are on the website (29 December 2026, Arvind: "jeg savner at man skriver inn navnet her oppe som 'innlogging'"): one button in the header of every page.
// It is a name and no password. It is kept on this device (sigma-editor) and used by the boards in Claude's Lab, the walkthrough's profile and everything the group saves.
// A page gets it through search.js, or takes it itself (the lab). When the name changes, the window hears "sigma-name".
const here = new URL(".", import.meta.url).href, KEY = "sigma-editor", LAB = "sigma-lab-share";
const get = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }, put = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) { /* private window */ } };
const el = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v != null) e.setAttribute(k, v); e.append(...kids.flat().filter(x => x != null)); return e; };
// only a first name, never a surname, and nothing the boards would refuse
export const tidy = n => { const s = String(n || "").replace(/[<>\p{Cc}]/gu, "").trim(); return (/^\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*)+$/u.test(s) ? s.split(/\s+/)[0] : s).slice(0, 20).trim(); };
export const name = () => tidy(get(KEY));
const tell = () => { draw(); dispatchEvent(new CustomEvent("sigma-name", {detail: name()})); };
export function setName(n) { n = tidy(n); if (n === get(KEY)) return; put(KEY, n); tell(); }
export function logOut() { put(LAB, ""); put(KEY, ""); tell(); }      // the row on the boards stays; the next one who logs in here is somebody else
// Once per device: until now the name was hidden from most visitors, so an old one could lie there unseen. The name given in the lab was written by the player.
if (!get("sigma-name-seen")) { put("sigma-name-seen", "1"); let lab = null; try { lab = JSON.parse(get(LAB)); } catch (e) { /* none */ } if (lab && lab.who) put(KEY, tidy(lab.who)); }

let chip = null, box = null;
function draw() { if (!chip) return; const n = name(); chip.classList.toggle("in", !!n); chip.lastChild.textContent = n || "LOG IN"; chip.title = n ? "You are " + n + ". Change the name or log out" : "Write your name"; }
export function open() {
  const n = name(), field = el("input", {type: "text", maxlength: "40", value: n, placeholder: "Your first name", "aria-label": "Your name", autocomplete: "nickname", spellcheck: "false"});
  const form = el("form", {onsubmit: ev => { ev.preventDefault(); if (!tidy(field.value)) return field.focus(); setName(field.value); box.close(); }},
    el("h2", {}, n ? "You are " + n : "Who are you?"), el("div", {class: "nm-row"}, field, el("button", {type: "submit", class: "nm-go"}, n ? "CHANGE" : "LOG IN")),
    el("p", {}, n ? "Wrong name? Change it here. Somebody else? Log out first." : "Just a name, no password. It goes with what you put on the boards and what you save here."),
    el("div", {class: "nm-row nm-end"}, n ? el("button", {type: "button", onclick: () => { logOut(); box.close(); }}, "LOG OUT") : null, el("button", {type: "button", onclick: () => box.close()}, "CLOSE")));
  if (!box) { box = el("dialog", {class: "nm", "aria-label": "Your name"}); box.addEventListener("click", ev => { if (ev.target === box) box.close(); }); document.body.append(box); }
  box.replaceChildren(form); if (!box.open) box.showModal(); field.focus(); field.select();
}
const head = document.querySelector(".topbar header") || document.querySelector(".stage");
if (head) {
  document.head.append(el("link", {rel: "stylesheet", href: here + "name.css"}));
  chip = el("button", {type: "button", class: "nm-open", onclick: () => open()}, el("i", {"aria-hidden": "true"}), el("span")); head.append(chip); draw();
}
addEventListener("storage", ev => { if (ev.key === KEY) tell(); });      // another tab
window.sigmaName = {name, set: setName, open};
tell();
