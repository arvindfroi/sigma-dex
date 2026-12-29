// The team builder. The teams are the same ones as in TEAMS on the website (localStorage sigma-teams), in the same shape, so a
// team made there is here too; what a Pokemon can learn, hold and be comes from the released game (data.json).
import { D, h, fill, id, label, pic, typeChip, move, store, STATS, SHORT, NATURES, stat, TYPE, hidden } from "./base.js";
const KEYS = STATS.map(s => s[0]), all = v => Object.fromEntries(KEYS.map(k => [k, v]));
export const blank = () => ({species: "", nickname: "", form: "", level: 100, gender: "", shiny: false, item: "", ability: "", nature: "Serious", moves: ["", "", "", ""], evs: all(0), ivs: all(31)});
export const teams = () => { const t = store.get("sigma-teams", []); return Array.isArray(t) ? t : []; };
export const saveTeams = t => store.set("sigma-teams", t);
/** Which of our entries a saved Pokemon is: its form if it has one, and its Mega when it holds the stone. */
export const keyOf = m => { const k = D.sid[m.form] || D.sid[m.species] || ""; const mega = Object.keys(D.mons).find(x => D.mons[x].st && D.mons[x].f === k && D.mons[x].st === id(m.item)); return mega || k; };
export const toSet = m => ({species: keyOf(m), item: id(m.item), ability: m.ability, moves: m.moves.filter(Boolean).map(id), nature: m.nature, evs: KEYS.map(k => +m.evs[k] || 0), ivs: KEYS.map(k => m.ivs[k] === undefined || m.ivs[k] === "" ? 31 : +m.ivs[k]), gender: m.gender, level: 100});
/** A set of the page's data or the engine -> a saved Pokemon */
export function fromSet(k, s) {
  const d = D.mons[k], base = d.f ? D.mons[d.f] : d, item = D.items[d.st || s.item];
  return Object.assign(blank(), {species: base.sid, form: d.f && !d.st ? d.sid : "", item: item ? item[0] : "", ability: s.ability, nature: s.nature, moves: [...s.moves.map(x => move(x)[0]), "", "", "", ""].slice(0, 4), evs: Object.fromEntries(KEYS.map((x, i) => [x, s.evs[i]])), ivs: Object.fromEntries(KEYS.map((x, i) => [x, s.ivs[i]]))});
}
const suggested = (k, kind) => ((D.sets[kind] || {})[k] || (D.sets[kind === "singles" ? "doubles" : "singles"] || {})[k] || []).map(([mv, item, ability, nature, evs, ivs, share]) => ({moves: mv.map(i => D.moveIds[i]), item, ability, nature, evs, ivs, share}));
const roleOf = s => { const e = s.evs, top = [0, 1, 2, 3, 4, 5].filter(i => e[i] >= 200); return top.includes(5) && top.includes(1) ? "Fast, physical" : top.includes(5) && top.includes(3) ? "Fast, special" : top.includes(1) ? "Bulky, physical" : top.includes(3) ? "Bulky, special" : top.includes(2) ? "Physical wall" : top.includes(4) ? "Special wall" : "All-round"; };

// ---------------------------------------------------------------- Showdown's text form
export function exportTeam(t) {
  return t.mons.filter(m => m.species).map(m => { const k = keyOf(m), d = D.mons[k], n = d.st ? D.mons[d.f].n : d.n, ev = KEYS.map((x, i) => +m.evs[x] ? m.evs[x] + " " + SHORT[i] : "").filter(Boolean), iv = KEYS.map((x, i) => +m.ivs[x] !== 31 ? m.ivs[x] + " " + SHORT[i] : "").filter(Boolean);
    return [n + (m.item ? " @ " + m.item : ""), "Ability: " + m.ability, ev.length ? "EVs: " + ev.join(" / ") : "", m.nature + " Nature", iv.length ? "IVs: " + iv.join(" / ") : "", ...m.moves.filter(Boolean).map(x => "- " + x)].filter(Boolean).join("\n"); }).join("\n\n");
}
export function importTeam(text) {
  const mons = [], unknown = [];
  for (const block of text.replace(/\r/g, "").split(/\n\s*\n/)) {
    const lines = block.split("\n").map(l => l.trim()).filter(l => l && !/^===/.test(l)); if (!lines.length) continue;
    const m = blank(), [who, item] = lines[0].split(" @ "), name = who.replace(/\s\((M|F)\)$/, "").replace(/^.*\(([^()]+)\)$/, "$1").trim(), k = id(name), d = D.mons[k];
    if (!d || d.bo) { unknown.push(name); continue; }
    m.species = (d.f ? D.mons[d.f] : d).sid; if (d.f && !d.st) m.form = d.sid; m.item = d.st ? D.items[d.st][0] : (D.items[id(item)] || [""])[0]; m.moves = []; m.ability = d.a[0];
    for (const l of lines.slice(1)) { let x;
      if (l[0] === "-") { const mv = move(l.slice(1).replace(/\s*\[(\w+)\]$/, " $1").trim()) || move(l.slice(1).replace(/\[.*/, "")); if (mv) m.moves.push(mv[0]); }
      else if ((x = l.match(/^Ability:\s*(.+)/i))) m.ability = d.a.find(a => id(a) === id(x[1])) || d.a[0];
      else if ((x = l.match(/^(\w+) Nature/i)) && NATURES[x[1][0].toUpperCase() + x[1].slice(1).toLowerCase()]) m.nature = x[1][0].toUpperCase() + x[1].slice(1).toLowerCase();
      else if ((x = l.match(/^(EVs|IVs):\s*(.+)/i))) for (const p of x[2].split("/")) { const y = p.trim().match(/^(\d+)\s+(\w+)/), i = y ? SHORT.findIndex(s => s.toLowerCase() === y[2].toLowerCase()) : -1; if (i >= 0) m[x[1].slice(0, 1).toLowerCase() === "e" ? "evs" : "ivs"][KEYS[i]] = +y[1]; } }
    m.moves = [...m.moves, "", "", "", ""].slice(0, 4); mons.push(m);
  }
  return {mons: mons.slice(0, 6), unknown};
}

// ---------------------------------------------------------------- the picker: a list to search in, on top of the page
function choose({title, rows, find, row, onpick, empty}) {
  const field = h("input", {type: "search", placeholder: "Search", "aria-label": "Search", autocomplete: "off"}), list = h("div", {class: "picklist"});
  const dlg = h("dialog", {class: "picker", "aria-label": title}, h("div", {class: "pickhead"}, h("h3", {}, title), h("button", {type: "button", class: "small", onclick: () => dlg.close()}, "CLOSE")), field, list);
  const draw = () => { const q = field.value.toLowerCase().split(/\s+/).filter(Boolean), hits = rows.filter(r => q.every(w => find(r).includes(w))).slice(0, 150);
    fill(list, ...(empty && !q.length ? [h("button", {type: "button", class: "pickrow", onclick: () => { onpick(null); dlg.close(); }}, h("span", {}, empty))] : []), ...hits.map(r => h("button", {type: "button", class: "pickrow", onclick: () => { dlg.close(); onpick(r); }}, row(r))), ...(hits.length ? [] : [h("p", {class: "muted"}, "Nothing found.")])); };
  field.addEventListener("input", draw); field.addEventListener("keydown", e => { if (e.key === "Enter") { const b = list.querySelector("button"); if (b) b.click(); } });
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); }); dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); draw(); dlg.showModal(); if (matchMedia("(hover: hover)").matches) field.focus();
}

/** The whole builder in "box". o = {format(), changed(), problems(team) -> Promise} */
export function builder(box, o) {
  let list = teams(), cur = Math.min(store.get("sigma-team-cur", 0) || 0, Math.max(0, list.length - 1)), slot = 0, panel = "";
  if (!list.length) list.push({name: "Team 1", mons: []});
  const team = () => list[cur], F = () => D.formats.find(f => f.id === o.format()), kind = () => F().type;
  const save = () => { saveTeams(list); store.set("sigma-team-cur", cur); }, redraw = () => { save(); draw(); o.changed(); };
  const allowed = k => !(F().out || []).some(l => D.tiers[l].includes(k));
  function pickMon(i) {
    const rows = Object.keys(D.mons).filter(k => !D.mons[k].bo).sort((a, b) => D.mons[a].no - D.mons[b].no || (D.mons[a].f ? 1 : -1)), bst = k => D.mons[k].b.reduce((a, b) => a + b, 0);
    choose({title: "Who?", rows, find: k => (D.mons[k].find ||= [label(k), D.mons[k].t.join(" "), D.mons[k].a.join(" "), D.tiers.restricted.includes(k) ? "restricted" : ""].join(" ").toLowerCase()),
      row: k => [pic(k), h("b", {}, label(k)), hidden(k) ? null : h("span", {class: "ts"}, D.mons[k].t.map(typeChip)), h("small", {}, hidden(k) ? "" : D.mons[k].a.join(" / ") + " · " + bst(k)), allowed(k) ? null : h("em", {}, "not in " + F().name)],
      onpick: k => { const s = suggested(k, kind())[0], d = D.mons[k]; team().mons[i] = fromSet(k, s || {item: "", ability: d.a[0], nature: "Serious", moves: [], evs: [0, 0, 0, 0, 0, 0], ivs: [31, 31, 31, 31, 31, 31]}); slot = i; redraw(); }});
  }
  function draw() {
    const t = team(), m = t.mons[slot];
    const tabs = h("div", {class: "slots"}, [0, 1, 2, 3, 4, 5].map(i => { const x = t.mons[i], k = x && keyOf(x); if (!x && i > t.mons.length) return h("span", {class: "slot none"});
      return h("button", {type: "button", class: "slot", "aria-pressed": String(slot === i && !!x), onclick: () => { if (!x) pickMon(i); else { slot = i; draw(); } }}, x ? [k ? pic(k) : h("span", {class: "nopic"}, "?"), h("b", {}, k ? label(k) : x.species), k && !allowed(k) ? h("em", {}, "!") : null] : h("b", {}, "+ ADD")); }));
    fill(box, h("div", {class: "teamrow"}, h("select", {"aria-label": "Team", onchange: e => { cur = +e.target.value; slot = 0; panel = ""; redraw(); }}, list.map((x, i) => h("option", {value: i, selected: i === cur}, `${x.name} (${x.mons.filter(y => y.species).length})`))),
      h("button", {type: "button", class: "small", onclick: () => { list.push({name: "Team " + (list.length + 1), mons: []}); cur = list.length - 1; slot = 0; panel = ""; redraw(); }}, "NEW"),
      h("button", {type: "button", class: "small", title: "A whole team that works in this format", onclick: () => o.random().then(s => { list.push({name: F().name + " " + (list.length + 1), mons: s.map(x => fromSet(x.species, x))}); cur = list.length - 1; slot = 0; redraw(); })}, "READY-MADE"),
      ["import", "export", "more"].map(p => h("button", {type: "button", class: "small", "aria-pressed": String(panel === p), onclick: () => { panel = panel === p ? "" : p; draw(); }}, p.toUpperCase()))), panelBox(), tabs, m && m.species ? editor(m) : h("p", {class: "muted"}, "Tap + ADD to put a Pokémon on the team. It comes with a set that works; change what you like."), h("div", {class: "bad", id: "team-problems", "aria-live": "polite"}));
    o.problems(t).then(list => { const el = box.querySelector("#team-problems"); if (!el || team() !== t) return; el.className = list.length ? "bad" : "good"; fill(el, ...(!t.mons.length ? [] : list.length ? [h("b", {}, "NOT READY FOR " + F().name.toUpperCase()), h("ul", {}, list.map(x => h("li", {}, x)))] : [h("b", {}, "READY FOR " + F().name.toUpperCase())])); });
  }
  function panelBox() {
    const t = team();
    if (panel === "export") { const text = exportTeam(t); return h("div", {class: "panel"}, h("textarea", {rows: 9, readonly: true, "aria-label": "The team as text"}, text), h("button", {type: "button", class: "small", onclick: e => navigator.clipboard.writeText(text).then(() => { e.target.textContent = "COPIED"; })}, "COPY")); }
    if (panel === "import") { const area = h("textarea", {rows: 9, placeholder: "Paste a team in Showdown's text form", "aria-label": "A team as text"}), msg = h("small");
      return h("div", {class: "panel"}, area, h("button", {type: "button", class: "small", onclick: () => { const {mons, unknown} = importTeam(area.value); if (!mons.length) { msg.textContent = "No Pokémon of ours in that text."; return; } list.push({name: "Imported team", mons}); cur = list.length - 1; slot = 0; panel = ""; redraw(); if (unknown.length) alert("Not on our dex: " + unknown.join(", ")); }}, "TAKE IT IN"), " ", msg); }
    if (panel === "more") { let sure = false; const name = h("input", {type: "text", value: t.name, maxlength: 40, "aria-label": "Team name"}); name.addEventListener("change", () => { t.name = name.value.trim() || "Team"; redraw(); });
      return h("div", {class: "panel line"}, name, h("button", {type: "button", class: "small", onclick: () => { const c = JSON.parse(JSON.stringify(t)); delete c.shared; c.name += " copy"; list.push(c); cur = list.length - 1; redraw(); }}, "COPY TEAM"),
        h("button", {type: "button", class: "small", onclick: e => { if (!sure) { sure = true; e.target.textContent = "REALLY?"; return; } list.splice(cur, 1); if (!list.length) list.push({name: "Team 1", mons: []}); cur = 0; slot = 0; panel = ""; redraw(); }}, "DELETE TEAM")); }
    return null;
  }
  function editor(m) {
    const k = keyOf(m), d = D.mons[k]; if (!d) return h("p", {class: "bad"}, `${m.species} is not in ${D.v.name}. `, h("button", {type: "button", class: "small", onclick: () => pickMon(slot)}, "SOMEBODY ELSE"));
    const learn = d.l.map(i => D.moveIds[i]), sets = suggested(k, kind()), known = D.sets[kind()][k] || [], use = new Map(); known.forEach(s => s[0].forEach(i => use.set(D.moveIds[i], (use.get(D.moveIds[i]) || 0) + s[6])));
    const pickMove = i => choose({title: "Move " + (i + 1), empty: "(no move)", rows: learn.sort((a, b) => (use.get(b) || 0) - (use.get(a) || 0) || move(a)[0].localeCompare(move(b)[0])), find: x => { const v = move(x); return (v[0] + " " + v[1] + " " + {P: "physical", S: "special", "-": "status"}[v[2]] + " " + v[6]).toLowerCase(); },
      row: x => { const v = move(x); return [h("b", {}, v[0]), typeChip(v[1]), h("small", {}, [v[3] || "", v[4] && v[4] < 100 ? v[4] + "%" : "", v[6]].filter(Boolean).join(" · ")), use.has(x) ? h("em", {class: "ok"}, "often used") : null]; }, onpick: x => { m.moves[i] = x ? move(x)[0] : ""; redraw(); }});
    const pickItem = () => choose({title: "Item", empty: "(no item)", rows: Object.keys(D.items).filter(x => !Object.values(D.mons).some(y => y.st === x) || d.st === x || Object.values(D.mons).some(y => y.st === x && y.f === k)).sort((a, b) => D.items[a][0].localeCompare(D.items[b][0])), find: x => D.items[x].join(" ").toLowerCase(),
      row: x => [h("b", {}, D.items[x][0]), h("small", {}, D.items[x][1])], onpick: x => { m.item = x ? D.items[x][0] : ""; const now = D.mons[keyOf(m)]; if (!now.a.includes(m.ability)) m.ability = now.a[0]; redraw(); }});
    const total = () => KEYS.reduce((a, x) => a + (+m.evs[x] || 0), 0), left = h("small"), cells = [], level = F().level || 100;
    const show = () => { KEYS.forEach((x, i) => { cells[i].textContent = stat(d.b[i], i, level, +m.ivs[x], +m.evs[x] || 0, m.nature); }); left.textContent = `${510 - total()} EVs left`; };
    const rows = KEYS.map((x, i) => { const ev = h("input", {type: "range", min: 0, max: 252, step: 4, value: m.evs[x] || 0, "aria-label": STATS[i][1] + " EVs"}), n = h("span", {class: "num"}, m.evs[x] || 0), n2 = NATURES[m.nature] || [];
      ev.addEventListener("input", () => { m.evs[x] = Math.min(+ev.value, Math.floor((510 - (total() - (+m.evs[x] || 0))) / 4) * 4); ev.value = m.evs[x]; n.textContent = m.evs[x]; show(); }); ev.addEventListener("change", redraw); cells[i] = h("b", {class: "num"});
      const iv = h("input", {type: "number", min: 0, max: 31, value: m.ivs[x] ?? 31, "aria-label": STATS[i][1] + " IV"}); iv.addEventListener("change", () => { m.ivs[x] = Math.max(0, Math.min(31, +iv.value || 0)); redraw(); });
      return h("tr", {}, h("th", {class: n2[0] === i ? "up" : n2[1] === i ? "low" : null}, SHORT[i]), h("td", {class: "num"}, d.b[i]), h("td", {class: "ev"}, ev), h("td", {}, n), h("td", {}, iv), h("td", {}, cells[i])); });
    const out = h("div", {class: "editor"},
      h("div", {class: "who"}, pic(k, "front"), h("div", {}, h("h3", {}, label(k)), hidden(k) ? null : h("div", {}, d.t.map(typeChip)), h("div", {class: "line"}, h("button", {type: "button", class: "small", onclick: () => pickMon(slot)}, "SOMEBODY ELSE"), slot ? h("button", {type: "button", class: "small", onclick: () => { const t = team(); [t.mons[slot - 1], t.mons[slot]] = [t.mons[slot], t.mons[slot - 1]]; slot--; redraw(); }}, "◀ FORWARD") : null, h("button", {type: "button", class: "small", onclick: () => { team().mons.splice(slot, 1); slot = Math.max(0, slot - 1); redraw(); }}, "REMOVE")))),
      sets.length ? h("div", {class: "sets"}, h("h4", {}, "SETS THAT WORK"), sets.map(s => h("button", {type: "button", onclick: () => { Object.assign(m, fromSet(k, s)); redraw(); }}, h("b", {}, roleOf(s)), h("span", {}, s.moves.map(x => move(x)[0]).join(" · ")), h("small", {}, [(D.items[s.item] || [""])[0], s.ability, s.nature].join(" · "))))) : null,
      h("div", {class: "fields"}, h("label", {}, "Item", h("button", {type: "button", class: "pickbtn", onclick: pickItem}, m.item || "(none)"), D.items[id(m.item)] ? h("small", {}, D.items[id(m.item)][1]) : m.item ? h("small", {class: "bad"}, "Cannot be had in " + D.v.name) : null),
        h("label", {}, "Ability", h("select", {onchange: e => { m.ability = e.target.value; redraw(); }}, (d.a.includes(m.ability) ? d.a : [m.ability, ...d.a]).map(a => h("option", {selected: a === m.ability}, a))), h("small", {}, (D.abilities[id(m.ability)] || ["", ""])[1])),
        h("label", {}, "Nature", h("select", {onchange: e => { m.nature = e.target.value; redraw(); }}, Object.entries(NATURES).map(([n, x]) => h("option", {value: n, selected: n === m.nature}, n + (x.length ? ` (+${SHORT[x[0]]} −${SHORT[x[1]]})` : "")))))),
      h("div", {class: "mvs"}, [0, 1, 2, 3].map(i => { const v = m.moves[i] && move(m.moves[i]), bad = m.moves[i] && !learn.includes(id(m.moves[i])); return h("button", {type: "button", class: "mvpick" + (bad ? " wrong" : ""), style: v ? "--c:" + TYPE[v[1]] : null, title: v ? v[6] : null, onclick: () => pickMove(i)}, h("b", {}, m.moves[i] || "+ move"), v ? h("small", {}, v[1] + (v[3] ? " · " + v[3] : "") + (v[4] && v[4] < 100 ? " · " + v[4] + "%" : "")) : null, bad ? h("small", {}, "cannot learn it") : null); })),
      h("details", {class: "stats", open: store.get("sigma-showdown-stats", false)}, h("summary", {}, "STATS ", left), h("table", {}, h("tr", {}, ["", "Base", "EVs", "", "IV", "Lv " + level].map(x => h("th", {}, x))), rows)));
    out.querySelector("details.stats").addEventListener("toggle", e => store.set("sigma-showdown-stats", e.target.open)); show(); return out;
  }
  draw();
  return {draw, team, setFormat: draw};
}
