// The team builder, laid out as Showdown's: the list of teams with folders, the team as cards, and one Pokemon's card with a
// list under it that follows the field you write in. The teams are the same ones as in TEAMS on the website (localStorage
// sigma-teams), in the same shape; what a Pokemon can learn, hold and be comes from the released game (data.json).
import { D, h, fill, id, label, pic, typeChip, move, store, popup, closePop, STATS, SHORT, NATURES, stat, TYPE, hidden } from "./base.js";
const KEYS = STATS.map(s => s[0]), all = v => Object.fromEntries(KEYS.map(k => [k, v]));
export const blank = () => ({species: "", nickname: "", form: "", level: 100, gender: "", shiny: false, item: "", ability: "", nature: "Serious", moves: ["", "", "", ""], evs: all(0), ivs: all(31)});
export const teams = () => { const t = store.get("sigma-teams", []); return Array.isArray(t) ? t : []; };
export const saveTeams = t => store.set("sigma-teams", t);
/** Which of our entries a saved Pokemon is: its form if it has one, and its Mega when it holds the stone. */
export const keyOf = m => { const k = D.sid[m.form] || D.sid[m.species] || ""; const mega = Object.keys(D.mons).find(x => D.mons[x].st && D.mons[x].f === k && D.mons[x].st === id(m.item)); return mega || k; };
export const toSet = m => ({species: keyOf(m), item: id(m.item), ability: m.ability, moves: m.moves.filter(Boolean).map(id), nature: m.nature, evs: KEYS.map(k => +m.evs[k] || 0), ivs: KEYS.map(k => m.ivs[k] === undefined || m.ivs[k] === "" ? 31 : +m.ivs[k]), gender: m.gender, level: 100});
export const setsOf = t => t ? t.mons.filter(m => m.species).map(toSet) : [];
/** A set of the page's data or the engine -> a saved Pokemon */
export function fromSet(k, s) {
  const d = D.mons[k], base = d.f ? D.mons[d.f] : d, item = D.items[d.st || s.item];
  return Object.assign(blank(), {species: base.sid, form: d.f && !d.st ? d.sid : "", item: item ? item[0] : "", ability: s.ability, nature: s.nature, moves: [...s.moves.map(x => move(x)[0]), "", "", "", ""].slice(0, 4), evs: Object.fromEntries(KEYS.map((x, i) => [x, s.evs[i]])), ivs: Object.fromEntries(KEYS.map((x, i) => [x, s.ivs[i]]))});
}
const suggested = (k, kind) => ((D.sets[kind] || {})[k] || (D.sets[kind === "singles" ? "doubles" : "singles"] || {})[k] || []).map(([mv, item, ability, nature, evs, ivs, share]) => ({moves: mv.map(i => D.moveIds[i]), item, ability, nature, evs, ivs, share}));
const roleOf = s => { const e = s.evs, top = [0, 1, 2, 3, 4, 5].filter(i => e[i] >= 200); return top.includes(5) && top.includes(1) ? "Fast, physical" : top.includes(5) && top.includes(3) ? "Fast, special" : top.includes(1) ? "Bulky, physical" : top.includes(3) ? "Bulky, special" : top.includes(2) ? "Physical wall" : top.includes(4) ? "Special wall" : "All-round"; };
const format = x => D.formats.find(f => f.id === x), rated = () => D.formats.filter(f => !f.random);
export const formatName = t => (format(t.format) || {name: "no format"}).name;
export const icons = t => [0, 1, 2, 3, 4, 5].map(i => { const m = t && t.mons[i], k = m && keyOf(m); return k ? pic(k) : h("span", {class: "ball", "aria-hidden": "true"}); });

// ---------------------------------------------------------------- Showdown's text form
export function exportTeam(t) {
  return t.mons.filter(m => m.species).map(m => { const k = keyOf(m), d = D.mons[k] || {n: m.species}, n = d.st ? D.mons[d.f].n : d.n, ev = KEYS.map((x, i) => +m.evs[x] ? m.evs[x] + " " + SHORT[i] : "").filter(Boolean), iv = KEYS.map((x, i) => +m.ivs[x] !== 31 ? m.ivs[x] + " " + SHORT[i] : "").filter(Boolean);
    return [n + (m.gender ? ` (${m.gender})` : "") + (m.item ? " @ " + m.item : ""), "Ability: " + m.ability, ev.length ? "EVs: " + ev.join(" / ") : "", m.nature + " Nature", iv.length ? "IVs: " + iv.join(" / ") : "", ...m.moves.filter(Boolean).map(x => "- " + x)].filter(Boolean).join("\n"); }).join("\n\n");
}
export function importTeam(text) {
  const mons = [], unknown = [];
  for (const block of text.replace(/\r/g, "").split(/\n\s*\n/)) {
    const lines = block.split("\n").map(l => l.trim()).filter(l => l && !/^===/.test(l)); if (!lines.length) continue;
    const m = blank(), [who, item] = lines[0].split(" @ "), sex = who.match(/\s\((M|F)\)\s*$/), name = who.replace(/\s\((M|F)\)\s*$/, "").replace(/^.*\(([^()]+)\)$/, "$1").trim(), k = D.mons[id(name)] ? id(name) : id(who), d = D.mons[k];
    if (!d || d.bo) { unknown.push(name); continue; }
    m.species = (d.f ? D.mons[d.f] : d).sid; m.gender = sex ? sex[1] : ""; if (d.f && !d.st) m.form = d.sid; m.item = d.st ? D.items[d.st][0] : (D.items[id(item)] || [""])[0]; m.moves = []; m.ability = d.a[0];
    for (const l of lines.slice(1)) { let x;
      if (l[0] === "-") { const mv = move(l.slice(1).replace(/\s*\[(\w+)\]$/, " $1").trim()) || move(l.slice(1).replace(/\[.*/, "")); if (mv) m.moves.push(mv[0]); }
      else if ((x = l.match(/^Ability:\s*(.+)/i))) m.ability = D.mons[keyOf(m)].a.find(a => id(a) === id(x[1])) || d.a[0];
      else if ((x = l.match(/^(\w+) Nature/i)) && NATURES[x[1][0].toUpperCase() + x[1].slice(1).toLowerCase()]) m.nature = x[1][0].toUpperCase() + x[1].slice(1).toLowerCase();
      else if ((x = l.match(/^(EVs|IVs):\s*(.+)/i))) for (const p of x[2].split("/")) { const y = p.trim().match(/^(\d+)\s+(\w+)/), i = y ? SHORT.findIndex(s => s.toLowerCase() === y[2].toLowerCase()) : -1; if (i >= 0) m[x[1].slice(0, 1).toLowerCase() === "e" ? "evs" : "ivs"][KEYS[i]] = Math.min(+y[1], x[1][0].toLowerCase() === "e" ? 252 : 31); } }
    m.moves = [...m.moves, "", "", "", ""].slice(0, 4); mons.push(m);
  }
  return {mons: mons.slice(0, 6), unknown};
}
const exportAll = list => list.map(t => `=== [${t.format || "none"}] ${t.name} ===\n\n${exportTeam(t)}`).join("\n\n\n");
function importAll(text) {
  const out = [], unknown = []; const parts = text.replace(/\r/g, "").split(/^===\s*(.*?)\s*===\s*$/m);
  const take = (head, body) => { const r = importTeam(body), x = head.match(/^\[([^\]]*)\]\s*(.*)$/); unknown.push(...r.unknown); if (r.mons.length) out.push({name: (x ? x[2] : head).slice(0, 40) || "Imported team", mons: r.mons, ...(x && format(id(x[1])) ? {format: id(x[1])} : {})}); };
  if (parts[0].trim()) take("", parts[0]); for (let i = 1; i < parts.length; i += 2) take(parts[i], parts[i + 1] || ""); return {teams: out, unknown};
}

/** A button that opens the list of formats; pick(id) is told. */
export function formatButton(now, pick, attrs = {}) {
  const f = format(now), b = h("button", {type: "button", class: "select", "aria-haspopup": "true", ...attrs}, h("b", {}, f ? f.name : "Select a format"));
  b.addEventListener("click", () => popup(b, "formatpop", ["singles", "doubles"].map(k => h("div", {class: "popcol"}, h("h4", {}, k.toUpperCase()), D.formats.filter(x => x.type === k && !(attrs["data-team"] && x.random)).map(x => h("button", {type: "button", class: "opt", "aria-pressed": String(x.id === now), onclick: () => { closePop(); pick(x.id); }}, h("b", {}, x.name), h("small", {}, x.say)))))));
  return b;
}
/** A button with a team on it; the list of teams opens from it. pick(index) is told. o = {format, random()} */
export function teamButton(o) {
  const f = format(o.format), list = teams(), cur = store.get("sigma-team-cur", 0) || 0, t = list[cur];
  if (f.random) return h("button", {type: "button", class: "select teamsel", disabled: true}, h("b", {}, "Random team"), h("span", {class: "six"}, [0, 1, 2, 3, 4, 5].map(() => h("span", {class: "nopic"}, "?"))));
  const b = h("button", {type: "button", class: "select teamsel", "aria-haspopup": "true"}, h("b", {}, t && t.mons.length ? t.name : "Choose a team"), h("span", {class: "six"}, icons(t && t.mons.length ? t : null)));
  b.addEventListener("click", () => { const now = teams(), order = now.map((x, i) => i).filter(i => now[i].mons.some(m => m.species)).sort((a, c) => (now[c].format === f.id) - (now[a].format === f.id));
    popup(b, "teampop", h("button", {type: "button", class: "opt line", onclick: () => { closePop(); o.random(); }}, h("b", {}, "+ A ready-made team"), h("small", {}, "six that work in " + f.name)), h("h4", {}, "YOUR TEAMS"),
      order.length ? order.map(i => h("button", {type: "button", class: "opt", "aria-pressed": String(i === cur), onclick: () => { closePop(); store.set("sigma-team-cur", i); o.pick(i); }}, h("span", {class: "nm"}, h("small", {}, "[" + formatName(now[i]) + "] "), now[i].name), h("span", {class: "six"}, icons(now[i])))) : h("p", {class: "muted"}, "None yet."),
      h("a", {class: "opt", href: "#teams", onclick: closePop}, h("b", {}, "Teambuilder ▶"))); });
  return b;
}

/** The whole builder in "box". o = {problems(format, team) -> Promise, random(format) -> Promise, fight(index)} */
export function builder(box, o) {
  let list = teams(), cur = null, slot = null, field = "", folder = "", find = "", undo = null, sort = null, text = "", ask = 0, mark = 0, hits = [], typed = null, still = false, moved = false;
  const hand = () => matchMedia("(pointer: coarse)").matches || innerWidth < 700;      // a phone: the fields are buttons, and one writes in the search field over the list
  const team = () => list[cur], save = () => saveTeams(list), F = () => format(team().format) || format("ou"), kind = () => F().type;
  const banned = (k, f = F()) => (f.out || []).some(l => D.tiers[l].includes(k)), few = (k, f = F()) => Object.keys(f.atMost || {}).some(l => D.tiers[l].includes(k));
  const draw = () => { closePop(); fill(box, text ? textView() : cur === null ? listView() : slot === null ? teamView() : setView()); if (cur !== null && !text) status(); };
  const openTeam = i => { cur = i; slot = null; store.set("sigma-team-cur", i); draw(); scrollTo(0, 0); }, toList = () => { cur = slot = null; text = ""; draw(); };
  const add = t => { list.unshift(t); save(); cur = 0; slot = null; store.set("sigma-team-cur", 0); };
  const say = t => { const e = box.querySelector(".said"); if (e) e.textContent = t; };
  const readyMade = f => o.random(f).then(s => { add({name: `${format(f).name} ${list.length + 1}`, format: f, mons: s.map(x => fromSet(x.species, x))}); draw(); });

  // ---------------------------------------------------------------- all teams
  function listView() {
    const in_ = t => (!folder || (folder === "none" ? !format(t.format) : t.format === folder)), count = f => list.filter(t => f === "none" ? !format(t.format) : t.format === f).length;
    const fold = (f, name, n) => h("button", {type: "button", "aria-pressed": String(folder === f), onclick: () => { folder = f; draw(); }}, name, n === null ? null : h("small", {}, " " + n));
    const newTeam = () => { add({name: "Untitled " + (list.length + 1), mons: [], ...(format(folder) ? {format: folder} : {})}); draw(); };
    const search = h("input", {type: "search", placeholder: "search teams", "aria-label": "Search teams", value: find}), rows = h("div", {class: "teamlist"});
    const show = () => { const q = find.toLowerCase(), hit = list.map((t, i) => [t, i]).filter(([t]) => in_(t) && (!q || (t.name + " " + t.mons.map(m => (D.mons[keyOf(m)] || {n: ""}).n).join(" ")).toLowerCase().includes(q)));
      fill(rows, hit.length ? hit.map(([t, i]) => h("div", {class: "teamline"}, h("button", {type: "button", class: "teambtn", onclick: () => openTeam(i)}, h("span", {class: "nm"}, h("small", {}, `[${formatName(t)}] `), t.name), h("span", {class: "six"}, icons(t))),
        h("span", {class: "acts"}, h("button", {type: "button", class: "lnk", onclick: () => { const c = JSON.parse(JSON.stringify(t)); delete c.shared; c.name += " copy"; list.splice(i + 1, 0, c); save(); draw(); }}, "Copy"), h("button", {type: "button", class: "lnk", onclick: () => { undo = [i, t]; list.splice(i, 1); store.set("sigma-team-cur", 0); save(); draw(); }}, "Delete")))) : h("p", {class: "muted"}, q ? "No team fits." : folder ? "No team in this folder yet." : "You have no teams yet.")); };
    search.addEventListener("input", () => { find = search.value; show(); }); show();
    return h("div", {class: "tb"}, h("div", {class: "folders", role: "group", "aria-label": "Folders"}, fold("", "(all)", null), h("h4", {}, "FORMATS"), rated().map(f => fold(f.id, f.name, count(f.id))), count("none") ? fold("none", "(no format)", count("none")) : null),
      h("div", {class: "tbmain"}, h("h2", {}, folder ? (format(folder) || {name: "No format"}).name : "All teams", h("small", {}, ` (${list.filter(in_).length})`)),
        h("div", {class: "bar1"}, h("button", {type: "button", class: "big", onclick: newTeam}, "+ New team"), h("button", {type: "button", class: "big", title: "A whole team that works", onclick: () => readyMade(format(folder) ? folder : "ou")}, "+ Ready-made team"), search),
        undo ? h("p", {}, h("button", {type: "button", class: "lnk", onclick: () => { list.splice(undo[0], 0, undo[1]); undo = null; save(); draw(); }}, "↶ Undo delete")) : null, rows,
        h("p", {class: "muted under"}, "The teams lie in this browser, together with those from TEAMS. Clearing its data deletes them. ", h("button", {type: "button", class: "small", onclick: () => { text = "all"; draw(); }}, "Backup / restore all teams"))));
  }
  function textView() {
    const whole = text === "all", area = h("textarea", {rows: 20, spellcheck: "false", "aria-label": whole ? "All teams as text" : "The team as text"}, whole ? exportAll(list) : exportTeam(team())), old = area.value, msg = h("p", {class: "bad", role: "status"});
    const back = () => { text = ""; draw(); }, keep = () => {
      if (area.value === old) return back();
      if (whole) { const r = importAll(area.value); if (!r.teams.length) { msg.textContent = "No Pokémon of ours in that text."; return; } list = r.teams; save(); undo = null; back(); if (r.unknown.length) say("Not on our dex: " + r.unknown.join(", ")); return; }
      const r = importTeam(area.value); if (!r.mons.length && area.value.trim()) { msg.textContent = "No Pokémon of ours in that text."; return; } team().mons = r.mons; save(); slot = null; back(); if (r.unknown.length) say("Not on our dex: " + r.unknown.join(", ")); };
    return h("div", {class: "tbone"}, h("div", {class: "bar1"}, h("button", {type: "button", onclick: back}, "◀ Back"), h("button", {type: "button", class: "btn primary", onclick: keep}, "Save"), h("button", {type: "button", onclick: e => navigator.clipboard.writeText(area.value).then(() => { e.target.textContent = "Copied"; })}, "Copy")), h("p", {class: "muted"}, whole ? "Showdown's text form. Copy it to keep a backup, or paste a backup here and save." : "Showdown's text form. Paste a team here, or change this one, and save."), area, msg);
  }

  // ---------------------------------------------------------------- one team: its cards
  function teamView() {
    const t = team(), name = h("input", {type: "text", value: t.name, maxlength: 40, "aria-label": "Team name", class: "tname"}); name.addEventListener("input", () => { t.name = name.value.trim() || "Untitled"; save(); });
    return h("div", {class: "tbone"}, h("div", {class: "bar1 head"}, h("button", {type: "button", onclick: toList}, "◀ List"), name, h("button", {type: "button", onclick: () => { text = "one"; draw(); }}, "Import/Export")),
      h("div", {class: "bar1"}, h("label", {class: "lab"}, "Format:", formatButton(t.format, f => { t.format = f; save(); draw(); }, {"data-team": "1"})), h("div", {class: "valid", "aria-live": "polite"})), h("p", {class: "said bad", role: "status"}),
      t.mons.length ? t.mons.map((m, i) => card(m, i, false)) : h("p", {class: "lonely"}, "You have no Pokémon yet."),
      h("div", {class: "bar1"}, t.mons.length < 6 ? h("button", {type: "button", class: "big", onclick: () => { slot = t.mons.length; field = "species"; draw(); }}, "+ Add Pokémon") : null, t.mons.length ? null : h("button", {type: "button", class: "big", onclick: () => { const f = F().id; o.random(f).then(s => { t.mons = s.map(x => fromSet(x.species, x)); t.format = f; save(); draw(); }); }}, "Fill it for me"),
        t.mons.length && o.fight ? h("button", {type: "button", class: "big btn primary", onclick: () => o.fight(F().id)}, "Battle with this team ▶") : null));
  }
  function status() {
    const t = team(), n = ++ask, el = box.querySelector(".valid"); if (!el || !t.mons.length) return;
    o.problems(F().id, setsOf(t)).then(p => { if (n !== ask) return; fill(el, p.length ? [h("b", {class: "bad"}, "Not ready for " + F().name), h("ul", {}, p.map(x => h("li", {}, x)))] : h("b", {class: "good"}, "✓ Ready for " + F().name)); });
  }

  // ---------------------------------------------------------------- the card of one Pokemon, as on Showdown: picture, details, item, Ability, moves, stats
  const bars = (m, d) => KEYS.map((x, i) => { const v = stat(d.b[i], i, 100, m.ivs[x] === "" || m.ivs[x] === undefined ? 31 : +m.ivs[x], +m.evs[x] || 0, m.nature), n = NATURES[m.nature] || [];
    return h("span", {class: "sb"}, h("i", {}, SHORT[i]), h("span", {class: "sbar"}, h("em", {style: `width:${Math.min(100, v / (i ? 5 : 7.2))}%;--h:${Math.min(150, v / (i ? 3.4 : 4.6))}`})), h("small", {}, (+m.evs[x] || "") + (n[0] === i ? "+" : n[1] === i ? "−" : ""))); });
  function card(m, i, live) {
    const k = m ? keyOf(m) : "", d = D.mons[k], t = team(), go = f => { if (!live || slot !== i) { slot = i; field = f; draw(); } else { field = f; typed = null; mark = 0; results(); } if (hand()) toList2(); };
    const inp = (f, value, name, bad) => { const e = h("input", {type: "text", value, "aria-label": name, "data-f": f, class: bad ? "wrong" : null, autocomplete: "off", spellcheck: "false", placeholder: f === "species" ? "Pokémon" : null});
      if (!live || hand()) { e.readOnly = true; if (!hand()) e.addEventListener("focus", () => go(f)); e.addEventListener("click", () => go(f)); return e; }
      e.addEventListener("focus", () => { if (still) return; field = f; typed = null; moved = false; mark = 0; e.select(); results(); }); e.addEventListener("input", () => { field = f; typed = e.value; mark = 0; results(); }); e.addEventListener("blur", () => { e.value = value; }); e.addEventListener("keydown", keys); return e; };
    const block = (f, cls, name, ...kids) => h("button", {type: "button", class: "blk " + cls, "data-f": f, "aria-label": name, onclick: () => go(f)}, kids);
    const learn = d ? d.l.map(x => D.moveIds[x]) : [];
    const acts = [m && h("button", {type: "button", class: "lnk", disabled: t.mons.length > 5, onclick: () => { t.mons.splice(i + 1, 0, JSON.parse(JSON.stringify(m))); save(); if (live) slot = i + 1; draw(); }}, "Copy"), m && i ? h("button", {type: "button", class: "lnk", onclick: () => { [t.mons[i - 1], t.mons[i]] = [t.mons[i], t.mons[i - 1]]; if (live) slot = i - 1; save(); draw(); }}, live ? "Move left" : "Move up") : null,
      d && suggested(k, kind()).length ? h("button", {type: "button", class: "lnk", onclick: () => go("sets")}, "Sets") : null, m && h("button", {type: "button", class: "lnk", onclick: () => { t.mons.splice(i, 1); save(); if (live) slot = null; draw(); }}, "Delete")];
    return h("div", {class: "setwrap"}, h("div", {class: "acts"}, acts), h("div", {class: "set" + (d ? "" : " empty")},
      h("div", {class: "c-pic"}, d ? pic(k, "front") : h("span", {class: "nopic front"}, "?"), d && !hidden(k) ? h("div", {class: "types"}, d.t.map(typeChip)) : null, h("label", {}, "Pokémon", inp("species", d ? label(k) : m ? m.species : "", "Pokémon", m && !d || d && banned(k)))),
      d ? h("div", {class: "c-det"}, h("div", {class: "lb"}, h("span", {}, "Details"), block("details", "det", "Details", h("span", {}, h("i", {}, "Level"), String(F().level || 100)), h("span", {}, h("i", {}, "Gender"), {M: "Male", F: "Female"}[m.gender] || "—"), h("span", {}, h("i", {}, "Tier"), D.tiers.ag.includes(k) ? "AG" : D.tiers.restricted.includes(k) ? "Restricted" : D.tiers.ubers.includes(k) ? "Ubers" : "OU"))),
        h("label", {}, "Item", inp("item", m.item || "", "Item", m.item && !D.items[id(m.item)])), h("label", {}, "Ability", inp("ability", m.ability || "", "Ability", !d.a.includes(m.ability)))) : null,
      d ? h("div", {class: "c-mv"}, h("div", {class: "lb"}, h("span", {}, "Moves"), [0, 1, 2, 3].map(n => { const e = inp("move" + n, m.moves[n] || "", "Move " + (n + 1), m.moves[n] && !learn.includes(id(m.moves[n]))), v = m.moves[n] && move(m.moves[n]); if (v) e.style.setProperty("--c", TYPE[v[1]]); return e; }))) : null,
      d ? h("div", {class: "c-st"}, h("div", {class: "lb"}, h("span", {}, "Stats"), block("stats", "stb", "Stats", bars(m, d)))) : null));
  }

  // ---------------------------------------------------------------- one Pokemon: the card and the list that goes with the field
  function setView() {
    const t = team(), m = t.mons[slot]; typed = null; moved = false; mark = 0;
    queueMicrotask(() => { const e = box.querySelector(`.set [data-f="${field}"]`); if (e && !hand()) { still = true; e.focus({preventScroll: true}); still = false; if (e.select) e.select(); } results(); });
    return h("div", {class: "tbone"}, h("div", {class: "teambar"}, h("button", {type: "button", onclick: () => { slot = null; draw(); }}, "◀ Team"), t.mons.map((x, i) => { const k = keyOf(x); return h("button", {type: "button", class: "tt", "aria-pressed": String(i === slot), title: k ? label(k) : x.species, onclick: () => { slot = i; if (field === "sets") field = "species"; draw(); }}, k ? pic(k) : h("span", {class: "nopic"}, "?"), h("small", {}, k ? label(k) : "?")); }),
      t.mons.length < 6 ? h("button", {type: "button", class: "tt", "aria-label": "Add a Pokémon", "aria-pressed": String(slot === t.mons.length), onclick: () => { slot = t.mons.length; field = "species"; draw(); }}, h("b", {}, "+")) : null),
      card(m, slot, true), hand() ? h("input", {type: "search", class: "seek", placeholder: "Search", "aria-label": "Search", autocomplete: "off", spellcheck: "false", oninput: e => { typed = e.target.value; mark = 0; results(); }, onkeydown: keys}) : null, h("div", {class: "results"}), h("div", {class: "valid", "aria-live": "polite"}));
  }
  const toList2 = () => requestAnimationFrame(() => (box.querySelector(".seek:not([hidden])") || box.querySelector(".results"))?.scrollIntoView({block: "start", behavior: "smooth"}));
  const ORDER = ["species", "item", "ability", "move0", "move1", "move2", "move3", "stats"], next = f => { field = ORDER[Math.min(ORDER.length - 1, ORDER.indexOf(f) + 1)]; draw(); };
  function keys(e) {
    if (e.key === "Enter") { e.preventDefault(); if (typed === null && !moved) { if (team().mons[slot]) next(field); return; } const r = hits[mark]; if (r) r.take(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); moved = true; mark = Math.max(0, Math.min(hits.length - 1, mark + (e.key === "ArrowDown" ? 1 : -1))); const b = box.querySelectorAll(".results .res"); b.forEach((x, i) => x.classList.toggle("cur", i === mark)); b[mark]?.scrollIntoView({block: "nearest"}); }
  }
  function results() {
    const el = box.querySelector(".results"); if (!el) return; box.querySelectorAll(".set [data-f]").forEach(x => x.classList.toggle("now", x.dataset.f === field));
    const t = team(), m = t.mons[slot], k = m ? keyOf(m) : "", d = D.mons[k], q = (typed || "").toLowerCase().split(/\s+/).filter(Boolean); hits = []; const seek = box.querySelector(".seek"); if (seek) { seek.hidden = ["stats", "details", "sets"].includes(field); if (typed === null) { seek.value = ""; seek.placeholder = "Search " + (/^move/.test(field) ? "moves" : {item: "items", ability: "Abilities"}[field] || "Pokémon, types, Abilities"); } }
    const fits = s => q.every(w => s.includes(w)), first = (a, b) => (b.startsWith(q.join(" ")) ? 1 : 0) - (a.startsWith(q.join(" ")) ? 1 : 0);
    const row = (cls, now, take, ...kids) => { const i = hits.length, b = h("button", {type: "button", class: `res ${cls}${i === mark && typed !== null ? " cur" : ""}${now ? " is" : ""}`, tabindex: "-1"}, kids); b.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") e.preventDefault(); }); b.addEventListener("click", take); hits.push({take}); return b; };
    const cap = 160, cut = l => typed === null || q.length === 0 ? l : l.slice(0, cap), none = () => hits.length ? null : h("p", {class: "muted none"}, "Nothing found.");
    if (field === "stats" && d) return fill(el, statForm(m, d));
    if (field === "details" && d) return fill(el, h("h4", {class: "rh"}, "DETAILS"), h("div", {class: "form"}, h("p", {}, `Level ${F().level || 100}. In singles everybody is level 100, in VGC level 50.`), h("div", {class: "radio", role: "group", "aria-label": "Gender"}, "Gender: ", [["M", "Male"], ["F", "Female"], ["", "Random"]].map(([v, n]) => h("label", {}, h("input", {type: "radio", name: "gender", checked: (m.gender || "") === v, onchange: () => { m.gender = v; save(); draw(); }}), " " + n)))));
    if (field === "sets" && d) return fill(el, h("h4", {class: "rh"}, "SETS THAT WORK"), suggested(k, kind()).map(s => row("setrow", false, () => { Object.assign(m, fromSet(k, s), {gender: m.gender}); save(); field = "item"; draw(); }, h("b", {}, roleOf(s)), h("span", {}, s.moves.map(x => move(x)[0]).join(", ")), h("small", {}, [(D.items[s.item] || ["no item"])[0], s.ability, s.nature].join(" · ")))));
    if (field === "item" && d) { const stones = new Map(Object.keys(D.mons).filter(x => D.mons[x].st).map(x => [D.mons[x].st, D.mons[x].f])), base = d.st ? d.f : k, popular = new Set(suggested(k, kind()).map(s => s.item));
      const rows = Object.keys(D.items).filter(x => !stones.has(x) || stones.get(x) === base).filter(x => fits(D.items[x].join(" ").toLowerCase())).sort((a, b) => first(D.items[a][0].toLowerCase(), D.items[b][0].toLowerCase()) || D.items[a][0].localeCompare(D.items[b][0]));
      const make = x => row("two", id(m.item) === x, () => { m.item = D.items[x][0]; const now = D.mons[keyOf(m)]; if (!now.a.includes(m.ability)) m.ability = now.a[0]; save(); next("item"); }, h("b", {}, D.items[x][0]), h("small", {}, D.items[x][1]));
      const often = q.length ? [] : rows.filter(x => popular.has(x) || stones.has(x)); return fill(el, often.length ? [h("h4", {class: "rh"}, "OFTEN ON " + label(k).toUpperCase()), often.map(make)] : null, h("h4", {class: "rh"}, "ITEMS"), rows.filter(x => !often.includes(x)).map(make), none()); }
    if (field === "ability" && d) return fill(el, h("h4", {class: "rh"}, "ABILITIES"), d.a.filter(a => fits(a.toLowerCase())).map(a => row("two", m.ability === a, () => { m.ability = a; save(); next("ability"); }, h("b", {}, a), h("small", {}, (D.abilities[id(a)] || ["", ""])[1]))), none());
    if (/^move/.test(field) && d) { const n = +field[4], use = new Map(); (D.sets[kind()][k] || []).forEach(s => s[0].forEach(i => use.set(D.moveIds[i], (use.get(D.moveIds[i]) || 0) + s[6])));
      const cat = {P: "Physical", S: "Special", "-": "Status"}, rows = d.l.map(x => D.moveIds[x]).filter(x => { const v = move(x); return fits((v[0] + " " + v[1] + " " + cat[v[2]] + " " + v[6]).toLowerCase()); }).sort((a, b) => first(move(a)[0].toLowerCase(), move(b)[0].toLowerCase()) || move(a)[0].localeCompare(move(b)[0]));
      const make = x => { const v = move(x); return row("mvr", id(m.moves[n]) === x, () => { const had = m.moves.findIndex(y => id(y) === x); if (had >= 0 && had !== n) m.moves[had] = m.moves[n]; m.moves[n] = v[0]; save(); next(field); }, h("b", {}, v[0]), typeChip(v[1]), h("span", {class: "cat " + ({P: "ph", S: "sp", "-": "st"})[v[2]]}, cat[v[2]]), h("span", {class: "n"}, h("i", {}, "Power"), v[3] || "—"), h("span", {class: "n"}, h("i", {}, "Accuracy"), v[4] && v[4] <= 100 ? v[4] + "%" : "—"), h("span", {class: "n"}, h("i", {}, "PP"), v[5] || "—"), h("small", {}, v[6])); };
      const often = q.length ? [] : rows.filter(x => use.has(x)).sort((a, b) => use.get(b) - use.get(a)); return fill(el, often.length ? [h("h4", {class: "rh"}, "OFTEN USED"), often.map(make)] : null, h("h4", {class: "rh"}, "MOVES"), m.moves[n] && !q.length ? row("two", false, () => { m.moves[n] = ""; save(); next(field); }, h("b", {}, "(no move)")) : null, rows.filter(x => !often.includes(x)).map(make), none()); }
    // who
    field = "species"; const bst = x => D.mons[x].b.reduce((a, b) => a + b, 0), order = sort === null ? (a, b) => D.mons[a].no - D.mons[b].no || (D.mons[a].f ? 1 : 0) - (D.mons[b].f ? 1 : 0) : sort === "name" ? (a, b) => label(a).localeCompare(label(b)) : (a, b) => (sort === 6 ? bst(b) - bst(a) : D.mons[b].b[sort] - D.mons[a].b[sort]);
    const word = x => (D.mons[x].find ||= [label(x), hidden(x) ? "" : [...D.mons[x].t, ...D.mons[x].a].join(" "), D.tiers.restricted.includes(x) ? "restricted" : ""].join(" ").toLowerCase());
    const rows = Object.keys(D.mons).filter(x => !D.mons[x].bo && fits(word(x))).sort((a, b) => first(label(a).toLowerCase(), label(b).toLowerCase()) || order(a, b));
    const make = x => { const v = D.mons[x], hid = hidden(x); return row("monr" + (banned(x) ? " banned" : ""), x === k, () => { const s = suggested(x, kind())[0]; t.mons[slot] = fromSet(x, s || {item: "", ability: v.a[0], nature: "Serious", moves: [], evs: [0, 0, 0, 0, 0, 0], ivs: [31, 31, 31, 31, 31, 31]}); if (!t.format) t.format = F().id; save(); field = suggested(x, kind()).length > 1 ? "sets" : "item"; draw(); },
      pic(x), h("b", {}, label(x)), h("span", {class: "types"}, hid ? null : v.t.map(typeChip)), h("small", {class: "abs"}, hid ? "" : v.a.join(", ")), v.b.map((n, i) => h("span", {class: "n"}, h("i", {}, SHORT[i]), hid ? "?" : String(n))), h("span", {class: "n bst"}, h("i", {}, "BST"), hid ? "?" : String(bst(x)))); };
    const by = (n, s) => h("button", {type: "button", class: "lnk", "aria-pressed": String(sort === s), onclick: () => { sort = sort === s ? null : s; results(); }}, n), groups = F().atMost ? [["RESTRICTED, TWO AT MOST", x => few(x)], ["EVERYBODY ELSE", x => !few(x) && !banned(x)], ["NOT IN " + F().name.toUpperCase(), banned]] : F().out ? [["ALLOWED IN " + F().name.toUpperCase(), x => !banned(x)], ["NOT IN " + F().name.toUpperCase(), banned]] : [["POKÉMON", () => true]];
    fill(el, h("div", {class: "sorts"}, "Sort:", by("Name", "name"), SHORT.map((s, i) => by(s, i)), by("BST", 6)), groups.map(([name, f]) => { const l = cut(rows.filter(x => f(x))); return l.length ? [h("h4", {class: "rh"}, name), l.map(make)] : null; }), none());
  }
  function statForm(m, d) {
    const total = () => KEYS.reduce((a, x) => a + (+m.evs[x] || 0), 0), left = h("b"), cells = [], level = F().level || 100, evs = [], nums = [], ups = []; let wish = [...NATURES[m.nature]];
    const show = () => { const n = NATURES[m.nature] || []; KEYS.forEach((x, i) => { cells[i].textContent = stat(d.b[i], i, level, +m.ivs[x], +m.evs[x] || 0, m.nature); evs[i].value = m.evs[x] || 0; if (document.activeElement !== nums[i]) nums[i].value = (+m.evs[x] || "") + (n[0] === i ? "+" : n[1] === i ? "-" : ""); ups[i].className = n[0] === i ? "up" : n[1] === i ? "low" : ""; }); left.textContent = String(510 - total()); left.className = total() > 510 ? "bad" : ""; const b = box.querySelector(".set .stb"); if (b) fill(b, bars(m, d)); save(); };
    const put = (x, v) => { m.evs[x] = Math.max(0, Math.min(252, v, Math.floor((510 - (total() - (+m.evs[x] || 0))) / 4) * 4)); show(); };
    const rows = KEYS.map((x, i) => { const n = nums[i] = h("input", {type: "text", inputmode: "numeric", "aria-label": STATS[i][1] + " EVs"}), r = evs[i] = h("input", {type: "range", min: 0, max: 252, step: 4, "aria-label": STATS[i][1] + " EVs"}); cells[i] = h("b", {class: "num"});
      n.addEventListener("input", () => { if (i && /[+-]/.test(n.value)) { wish = [/\+/.test(n.value) ? i : wish[0], /-/.test(n.value) ? i : wish[1]]; const f = Object.keys(NATURES).find(y => NATURES[y].length && NATURES[y][0] === wish[0] && NATURES[y][1] === wish[1]); if (f) { m.nature = f; nat.value = f; } } put(x, Math.floor((parseInt(n.value) || 0) / 4) * 4); }); n.addEventListener("blur", show);
      r.addEventListener("input", () => put(x, +r.value)); r.addEventListener("change", status);
      const iv = h("input", {type: "number", min: 0, max: 31, value: m.ivs[x] ?? 31, "aria-label": STATS[i][1] + " IV"}); iv.addEventListener("input", () => { m.ivs[x] = Math.max(0, Math.min(31, +iv.value || 0)); show(); });
      ups[i] = h("span", {}, STATS[i][1]); return h("tr", {}, h("th", {}, ups[i]), h("td", {class: "num"}, String(d.b[i])), h("td", {class: "bb"}, h("em", {style: `width:${Math.min(100, d.b[i] / 1.8)}%;--h:${Math.min(150, d.b[i])}`})), h("td", {}, n), h("td", {class: "ev"}, r), h("td", {}, iv), h("td", {}, cells[i])); });
    const nat = h("select", {onchange: e => { m.nature = e.target.value; wish = [...NATURES[m.nature]]; show(); status(); }}, Object.entries(NATURES).map(([n, x]) => h("option", {value: n, selected: n === m.nature}, n + (x.length ? ` (+${SHORT[x[0]]}, −${SHORT[x[1]]})` : "")))), sets = suggested(keyOf(m), kind());
    queueMicrotask(show);
    return [h("h4", {class: "rh"}, "EVs"), h("div", {class: "form"}, sets.length ? h("div", {class: "line"}, "Often: ", sets.filter((s, i) => sets.findIndex(x => x.evs.join() === s.evs.join() && x.nature === s.nature) === i).slice(0, 3).map(s => h("button", {type: "button", class: "small", onclick: () => { KEYS.forEach((x, i) => { m.evs[x] = s.evs[i]; m.ivs[x] = s.ivs[i]; }); m.nature = s.nature; save(); draw(); }}, s.evs.map((v, i) => v ? v + " " + SHORT[i] : "").filter(Boolean).join(" / ") + " " + s.nature))) : null,
      h("table", {class: "stt"}, h("tr", {}, h("th"), h("th", {colspan: 2}, "Base"), h("th", {colspan: 2}, "EVs"), h("th", {}, "IVs"), h("th", {}, "Lv " + level)), rows), h("p", {}, "Remaining: ", left), h("label", {class: "line"}, "Nature: ", nat), h("p", {class: "muted"}, "You can also set the nature by typing + and - next to a stat."))];
  }
  draw();
  return {open: openTeam, list: toList, reload: () => { list = teams(); toList(); }};
}
