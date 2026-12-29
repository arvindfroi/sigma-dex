// What the player has done. Kept on this device; with a profile it also lies in the website's database (supabase/migrations/2026-12-28_guide_profiles.sql) and follows
// the player from the phone to the computer. A profile is a name and a code of eight letters; who has the code has the progress, nothing else is asked for or stored.
import {name as siteName, setName} from "./name.js";
const API = {url: "https://hlkabnevaljtrbldgeqm.supabase.co", key: "sb_publishable_wCNbjGSHaUnR-Iur5Z86SA_RlJetVYW"}, LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, write = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const now = () => Math.round(Date.now() / 1000);
let done = read("sigma-guide-done", {}), notes = read("sigma-guide-notes", {}), me = read("sigma-guide-me", null), wait = 0, busy = false, state = "";       // done: key -> second it was ticked, or minus the second it was unticked. notes: key -> [text, second]
const ears = new Set(); const tell = what => ears.forEach(f => f(what));
export const hear = f => { ears.add(f); return () => ears.delete(f); };
export const is = k => done[k] > 0;
export function set(k, on, quiet) { if (is(k) === !!on) return; done[k] = on ? now() : -now(); write("sigma-guide-done", done); if (!quiet) tell("done"); later(); }
export function many(keys) { let n = 0; for (const k of keys) if (!is(k) && !(done[k] < 0 && now() + done[k] < 5)) { done[k] = now(); n++; } if (n) { write("sigma-guide-done", done); tell("done"); later(); } return n; }
export const note = k => notes[k]?.[0] ?? null;
export function jot(k, v) { notes[k] = [v, now()]; write("sigma-guide-notes", notes); tell("notes"); later(); }
export const count = keys => keys.filter(is).length;
// ---- the profile
export const profile = () => me, status = () => state;
export const suggest = () => me?.name || siteName();
const mix = () => { const out = {}; for (const k of Object.keys(done)) out[k] = done[k]; return out; };
async function ask(body) { const r = await fetch(API.url + "/rest/v1/rpc/guide_sync", {method: "POST", headers: {apikey: API.key, Authorization: "Bearer " + API.key, "Content-Type": "application/json"}, body: JSON.stringify(body)}); if (!r.ok) throw Error(String(r.status)); return r.json(); }
const clean = c => String(c || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
export const show = c => clean(c).replace(/^(.{4})(.{4})$/, "$1-$2");
function take(x) {
  let changed = false; for (const [k, v] of Object.entries(x.done || {})) if (typeof v === "number" && Math.abs(v) > Math.abs(done[k] || 0)) { done[k] = v; changed = true; }
  for (const [k, v] of Object.entries(x.notes || {})) if (Array.isArray(v) && v[1] > (notes[k]?.[1] || 0)) { notes[k] = v; changed = true; }
  if (changed) { write("sigma-guide-done", done); write("sigma-guide-notes", notes); tell("done"); }
}
export async function sync() {
  if (!me || busy) return; busy = true; state = "saving"; tell("state");
  try { const x = await ask({p_code: me.code, p_name: me.name, p_done: mix(), p_notes: notes, p_new: false}); if (x === null) throw Error("gone"); take(x); if (x.name && x.name !== me.name) { me.name = x.name; write("sigma-guide-me", me); } state = "saved"; }
  catch (e) { state = "offline"; } busy = false; tell("state");
}
const later = () => { if (!me) return; clearTimeout(wait); wait = setTimeout(sync, 1800); };
export async function make(name) { const r = crypto.getRandomValues(new Uint8Array(8)), code = [...r].map(b => LETTERS[b & 31]).join(""); name = String(name || "").trim().slice(0, 24); const x = await ask({p_code: code, p_name: name, p_done: mix(), p_notes: notes, p_new: true}); if (x === null) throw Error("taken"); me = {code, name}; write("sigma-guide-me", me); if (!siteName()) setName(name); state = "saved"; tell("state"); return me; }
export async function join(code) { code = clean(code); if (code.length !== 8) return false; const x = await ask({p_code: code, p_name: "", p_done: mix(), p_notes: notes, p_new: false}); if (x === null) return false; me = {code, name: x.name || ""}; write("sigma-guide-me", me); if (!siteName()) setName(me.name); take(x); state = "saved"; tell("state"); return true; }
export function leave() { me = null; write("sigma-guide-me", null); state = ""; tell("state"); }
addEventListener("sigma-name", () => tell("state"));      // the name button at the top
addEventListener("storage", e => { if (e.key === "sigma-guide-done") { done = read(e.key, {}); tell("done"); } if (e.key === "sigma-guide-notes") { notes = read(e.key, {}); tell("notes"); } });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); }); setInterval(() => { if (document.visibilityState === "visible") sync(); }, 45000); if (me) setTimeout(sync, 300);
