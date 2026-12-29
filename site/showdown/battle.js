// The battle on the screen: keeps what this player has seen, plays the simulator's lines one by one, and asks for a choice.
import { D, h, fill, id, label, pic, monId, typeChip, effect, move, store, TYPE, SHORT, hidden } from "./base.js";
import { say, args } from "./words.js";

const STATUS = {brn: "BRN", par: "PAR", slp: "SLP", frz: "FRZ", psn: "PSN", tox: "TOX"}, BOOST = {atk: "Atk", def: "Def", spa: "SpA", spd: "SpD", spe: "Spe", accuracy: "Acc", evasion: "Eva"};
const WEATHER = {raindance: "Rain", primordialsea: "Heavy rain", sunnyday: "Sun", desolateland: "Extreme sun", sandstorm: "Sandstorm", snowscape: "Snow", witherstorm: "Wither Storm", deltastream: "Strong winds"};
const SIDE = {stealthrock: "Rocks", spikes: "Spikes", toxicspikes: "Toxic Spikes", stickyweb: "Web", reflect: "Reflect", lightscreen: "Light Screen", auroraveil: "Aurora Veil", tailwind: "Tailwind", safeguard: "Safeguard", mist: "Mist", luckychant: "Lucky Chant"};
const VOLATILE = {substitute: "Substitute", confusion: "Confused", leechseed: "Leech Seed", taunt: "Taunted", encore: "Encore", attract: "In love", typebeam: "Matchups flipped", malevolentshrine: "In the shrine", channeling: "Channeling", perish3: "Perish 3", perish2: "Perish 2", perish1: "Perish 1",
  yawn: "Drowsy", curse: "Cursed", aquaring: "Aqua Ring", ingrain: "Ingrain", focusenergy: "Focused", disable: "Disabled", torment: "Tormented", healblock: "No healing", throatchop: "No sound", magnetrise: "Floating", smackdown: "Grounded", slowstart: "Slow Start", trapped: "Trapped", partiallytrapped: "Trapped", embargo: "Embargo"};
const WAIT = {move: 620, switch: 620, drag: 620, faint: 620, "-damage": 520, "-heal": 480, turn: 260, "-weather": 420, "-ability": 520, "-message": 700, detailschange: 700, "-formechange": 600, win: 300};
const hpOf = s => { const m = String(s || "").match(/^(\d+)(?:\/(\d+))?(?:\s+(\S+))?/); return m ? {hp: +m[1], max: +m[2] || 100, status: m[3] && m[3] !== "fnt" ? m[3] : "", dead: / ?fnt$/.test(s) || +m[1] === 0} : {hp: 0, max: 100, status: "", dead: true}; };
const share = m => m.max ? m.hp / m.max : 0;

export class Battle {
  /** o = {me: "p1", names, format, choose(text), undo(), over(result), again: [[text, action]]} */
  constructor(box, o) {
    Object.assign(this, o); this.box = box; this.queue = []; this.log = []; this.sides = {p1: this.side(), p2: this.side()}; this.field = {}; this.weather = ""; this.turn = 0; this.request = null; this.busy = false; this.waiting = false;
    this.speed = store.get("sigma-showdown-speed", 1); this.more = store.get("sigma-showdown-more", false); this.foe = this.me === "p1" ? "p2" : "p1"; this.build();
  }
  side() { return {active: [], mons: [], size: 6, conditions: {}}; }
  slot(ident) { const s = this.sides[String(ident).slice(0, 2)], at = "abc".indexOf(String(ident)[2]); return s && (at >= 0 && String(ident)[3] === ":" ? s.active[at] : s.mons.find(m => m.name === String(ident).replace(/^p\d[a-c]?: /, ""))); }
  shownName(m) { return m.species && hidden(m.species) ? label(m.species) : m.species ? label(D.mons[m.species].bo ? D.mons[m.species].f : m.species) : m.name; }
  lost(ident, hp) { const m = this.slot(ident), n = hpOf(hp); return m ? Math.max(0, Math.round((share(m) - n.hp / n.max) * 1000) / 10) : 0; }
  get doubles() { return D.formats.find(f => f.id === this.format).type === "doubles"; }

  // ---------------------------------------------------------------- the frame
  build() {
    const place = (s, i) => h("div", {class: `spot ${s} s${i}`}, h("div", {class: "plat"}), h("button", {type: "button", class: "mon", onclick: () => this.info(this.sides[s === "mine" ? this.me : this.foe].active[i])}));
    const n = this.doubles ? [0, 1] : [0];
    this.$ = {
      field: h("div", {class: "field" + (this.doubles ? " two" : ""), role: "group", "aria-label": "The battlefield"}, h("div", {class: "sky"}), n.map(i => place("foe", i)), n.map(i => place("mine", i)),
        h("div", {class: "tags foe"}, n.map(i => h("div", {class: "tag2 t" + i}))), h("div", {class: "tags mine"}, n.map(i => h("div", {class: "tag2 t" + i}))), h("div", {class: "air"}), h("div", {class: "party foe"})),
      line: h("div", {class: "box dlg", "aria-live": "polite"}), ask: h("div", {class: "ask"}), log: h("ol", {class: "log", tabindex: "0", "aria-label": "What happened"}),
      tools: h("div", {class: "tools"}),
    };
    fill(this.box, h("div", {class: "arena"}, h("div", {class: "stage"}, this.$.field, this.$.line, this.$.tools, this.$.ask), h("details", {class: "history", open: matchMedia("(min-width: 900px)").matches}, h("summary", {}, "WHAT HAPPENED"), this.$.log)));
    this.$.field.addEventListener("click", e => { if (this.busy && !e.target.closest(".mon")) this.skip(); });
    this.tools(); this.draw();
  }
  tools() {
    const t = this.$.tools;
    fill(t, h("span", {class: "sw", role: "group", "aria-label": "Speed"}, [[1, "NORMAL"], [0.45, "FAST"], [0, "INSTANT"]].map(([v, s]) => h("button", {type: "button", "aria-pressed": String(this.speed === v), onclick: () => { this.speed = v; store.set("sigma-showdown-speed", v); this.tools(); if (!v) this.skip(); }}, s))),
      h("button", {type: "button", class: "small", "aria-pressed": String(!!this.more), title: "Say what every move does", onclick: () => { this.more = !this.more; store.set("sigma-showdown-more", this.more); this.tools(); this.ask(); }}, "MOVE TEXTS"),
      h("span", {class: "grow"}), this.ended ? null : this.giving ? [h("b", {}, "Give up?"), h("button", {type: "button", class: "small bad", onclick: () => this.forfeit()}, "YES"), h("button", {type: "button", class: "small", onclick: () => { this.giving = false; this.tools(); }}, "NO")]
        : h("button", {type: "button", class: "small", onclick: () => { this.giving = true; this.tools(); }}, "GIVE UP"));
  }

  // ---------------------------------------------------------------- lines come in
  update(u) {
    if (u.all) { this.queue = []; this.log = []; this.sides = {p1: this.side(), p2: this.side()}; this.field = {}; this.weather = ""; this.turn = 0; fill(this.$.log); }
    this.next = u; this.waiting = !!u.done; this.queue.push(...u.lines.filter(Boolean));
    if (u.all && u.lines.length > 40) { while (this.queue.length) this.step(this.queue.shift(), true); this.finish(); return; }     // back in a battle that runs: no replay
    fill(this.$.ask); this.play();
  }
  play() {
    if (this.timer) return;
    this.busy = true;
    const go = () => {
      this.timer = 0;
      while (this.queue.length) {
        const line = this.queue.shift(), pause = this.step(line) * this.speed;
        if (pause) { this.timer = setTimeout(go, pause); return; }
      }
      this.finish();
    };
    go();
  }
  skip() { clearTimeout(this.timer); this.timer = 0; while (this.queue.length) this.step(this.queue.shift(), true); this.finish(); }
  finish() {
    this.busy = false; this.draw();
    const u = this.next || {};
    this.request = u.request;
    if (u.request && u.request.side) this.own(u.request.side.pokemon);
    if (u.ended && !this.ended) { this.ended = true; this.tools(); this.over && this.over(u.winner); }
    this.pick = null; this.ask();
  }
  own(list) {                                                           // the player's own team, from the request: exact HP, items, moves
    const s = this.sides[this.me];
    this.team = list.map((p, i) => { const c = hpOf(p.condition), key = monId(p.details); return {i, key, name: p.ident.slice(4), ...c, active: p.active, moves: p.moves, item: p.item, ability: p.ability || p.baseAbility, stats: p.stats, details: p.details}; });
    for (const t of this.team) { const m = s.mons.find(x => x.name === t.name); if (m) Object.assign(m, {item: t.item, ability: t.ability}); }
  }
  /** One line: change what is known, say it, move the picture. Returns how long to wait. */
  step(line, quiet) {
    const L = args(line), {cmd, a, k} = L, words = this.words(L), slot = a[0] && /^p\d/.test(a[0]) ? this.slot(a[0]) : null;
    const sayIt = () => { for (const w of words) this.tell(w, quiet); };
    const spot = !quiet && slot && this.spot(slot), wag = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
    switch (cmd) {
      case "player": if (a[1]) this.names[a[0]] ||= a[1]; break;
      case "teamsize": this.sides[a[0]].size = +a[1]; break;
      case "poke": this.sides[a[0]].mons.push({species: monId(a[1]), name: this.nameFrom(a[1]), details: a[1], hp: 100, max: 100, status: "", boosts: {}, vol: {}, seen: {}}); break;
      case "teampreview": this.preview = true; break;
      case "start": this.preview = false; break;
      case "turn": this.turn = +a[0]; break;
      case "switch": case "drag": case "replace": {
        const s = this.sides[a[0].slice(0, 2)], at = "abc".indexOf(a[0][2]), name = a[0].slice(5), sp = monId(a[1]), old = s.active[at];
        if (old && cmd !== "replace") { old.boosts = {}; old.vol = {}; old.out = false; if (old.was) { old.species = old.was; old.was = ""; } }
        let m = s.mons.find(x => x.name === name) || s.mons.find(x => D.mons[x.species] && D.mons[sp] && (D.mons[x.species].f || x.species) === (D.mons[sp].f || sp));
        if (!m) s.mons.push(m = {boosts: {}, vol: {}, seen: {}});
        Object.assign(m, {name, species: sp, details: a[1], out: true, boosts: {}, vol: {}}, hpOf(a[2])); s.active[at] = m; s.active.forEach((x, i) => { if (i !== at && x === m) s.active[i] = null; });
        if (!quiet) { this.draw(); wag(this.spot(m), "in"); }
        break; }
      case "faint": if (slot) { slot.hp = 0; slot.dead = true; slot.status = ""; if (!quiet) { this.tags(); wag(spot, "down"); } } break;
      case "move": if (slot) { slot.seen[id(a[1])] = 1; if (!quiet) wag(spot, a[0].startsWith(this.me) ? "lunge" : "lungedown"); } break;
      case "detailschange": case "-formechange": if (slot) { const sp = monId(a[1]); if (sp) { if (cmd === "-formechange") slot.was ||= slot.species; else { slot.was = ""; slot.name = slot.name; } slot.species = sp; } if (!quiet) { this.draw(); wag(this.spot(slot), "shine"); } } break;
      case "-transform": if (slot) { const t = this.slot(a[1]); slot.was ||= slot.species; if (t) { slot.species = t.species; slot.boosts = {...t.boosts}; } if (!quiet) this.draw(); } break;
      case "-damage": case "-heal": case "-sethp": if (slot) { sayIt(); words.length = 0; const n = hpOf(a[1]); Object.assign(slot, {hp: n.hp, max: n.max, status: n.dead ? "" : n.status}); if (cmd === "-damage" && !quiet) wag(spot, "hit"); } break;
      case "-status": if (slot) slot.status = a[1]; break;
      case "-curestatus": if (slot) slot.status = ""; break;
      case "-cureteam": this.sides[a[0].slice(0, 2)].mons.forEach(m => { m.status = ""; }); break;
      case "-boost": case "-unboost": if (slot) slot.boosts[a[1]] = Math.max(-6, Math.min(6, (slot.boosts[a[1]] || 0) + (cmd === "-boost" ? 1 : -1) * +a[2])); break;
      case "-setboost": if (slot) slot.boosts[a[1]] = +a[2]; break;
      case "-clearboost": if (slot) slot.boosts = {}; break;
      case "-clearallboost": for (const s of Object.values(this.sides)) s.active.forEach(m => { if (m) m.boosts = {}; }); break;
      case "-clearpositiveboost": if (slot) for (const b in slot.boosts) if (slot.boosts[b] > 0) slot.boosts[b] = 0; break;
      case "-clearnegativeboost": if (slot) for (const b in slot.boosts) if (slot.boosts[b] < 0) slot.boosts[b] = 0; break;
      case "-invertboost": if (slot) for (const b in slot.boosts) slot.boosts[b] *= -1; break;
      case "-copyboost": { const t = this.slot(a[1]); if (slot && t) slot.boosts = {...t.boosts}; break; }
      case "-swapboost": { const t = this.slot(a[1]), which = a[2] ? a[2].split(", ") : Object.keys(BOOST); if (slot && t) for (const b of which) [slot.boosts[b], t.boosts[b]] = [t.boosts[b] || 0, slot.boosts[b] || 0]; break; }
      case "-weather": this.wasWeather = this.weather; this.weather = id(a[0]) === "none" ? "" : id(a[0]); if (k.upkeep === undefined) this.air(); break;
      case "-fieldstart": this.field[id(a[0].replace(/^move:/, ""))] = a[0].replace(/^move: ?/, ""); this.air(); break;
      case "-fieldend": delete this.field[id(a[0].replace(/^move:/, ""))]; this.air(); break;
      case "-sidestart": { const c = this.sides[a[0].slice(0, 2)].conditions, e = id(a[1].replace(/^move:/, "")); c[e] = (c[e] || 0) + 1; this.air(); break; }
      case "-sideend": delete this.sides[a[0].slice(0, 2)].conditions[id(a[1].replace(/^move:/, ""))]; this.air(); break;
      case "-swapsideconditions": [this.sides.p1.conditions, this.sides.p2.conditions] = [this.sides.p2.conditions, this.sides.p1.conditions]; this.air(); break;
      case "-start": if (slot) { const e = id(a[1].replace(/^(move|ability):/, "")); if (e === "typechange") slot.types = a[2] ? a[2].split("/") : null; else if (e === "typeadd") slot.types = [...this.types(slot), a[2]]; else { if (/^perish/.test(e)) for (const p of ["perish3", "perish2", "perish1"]) delete slot.vol[p]; slot.vol[e] = 1; } if (e === "substitute" && !quiet) this.draw(); } break;
      case "-end": if (slot) { const e = id(a[1].replace(/^(move|ability):/, "")); delete slot.vol[e]; if (e === "substitute" && !quiet) this.draw(); } break;
      case "-item": if (slot) slot.item = id(a[1]); break;
      case "-enditem": if (slot) { slot.item = ""; slot.lost = a[1]; } break;
      case "-ability": if (slot) slot.ability = a[1]; break;
      case "swap": { const s = this.sides[a[0].slice(0, 2)], from = "abc".indexOf(a[0][2]), to = +a[1]; [s.active[from], s.active[to]] = [s.active[to], s.active[from]]; if (!quiet) this.draw(); break; }
    }
    if (/^ability:/.test(String(k.from || "")) && (k.of || slot)) { const m = this.slot(k.of || a[0]); if (m) m.ability = String(k.from).replace(/^ability: ?/, ""); }
    if (cmd === "switch" || cmd === "drag" || cmd === "replace") { const m = this.slot(a[0]); if (m) m.types = null; }
    if (!quiet) { this.tags(); if (["faint", "switch", "drag", "-curestatus", "-status"].includes(cmd)) this.party(); }
    sayIt();
    return words.length || WAIT[cmd] && cmd !== "turn" ? WAIT[cmd] || 380 : 0;
  }
  nameFrom(details) { const m = D.mons[monId(details)]; return m ? (m.f ? D.mons[m.f].n : m.n) : details.split(",")[0]; }
  words(L) { try { return say(L, this); } catch (e) { console.warn(e, L); return []; } }
  tell(w, quiet) {
    const turn = w.startsWith("== "), li = h("li", {class: turn ? "turn" : w.startsWith("  ") ? "in" : null}, turn ? w.slice(3) : w.trim()), log = this.$.log, low = log.scrollTop + log.clientHeight > log.scrollHeight - 40;
    log.append(li); if (low || quiet) log.scrollTop = log.scrollHeight;
    if (!turn && !quiet) this.$.line.textContent = w.trim();
  }

  // ---------------------------------------------------------------- the picture
  spot(m) { for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) { const i = this.sides[side].active.indexOf(m); if (i >= 0) return this.$.field.querySelector(`.spot.${cls}.s${i}`); } return null; }
  types(m) { return m.types || (D.mons[m.species] || {t: []}).t; }
  draw() {
    this.box.firstChild.classList.toggle("preview", !!this.preview);
    for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) (this.doubles ? [0, 1] : [0]).forEach(i => {
      const m = this.sides[side].active[i], b = this.$.field.querySelector(`.spot.${cls}.s${i} .mon`), key = m && !m.dead ? m.species + (m.vol.substitute ? "+" : "") : "";
      if (b.dataset.key === key) return;
      b.dataset.key = key; b.closest(".spot").classList.remove("down", "hit", "in", "lunge", "lungedown", "shine"); b.classList.toggle("sub", !!(m && m.vol.substitute)); fill(b, ...(key ? [pic(m.species, cls === "mine" ? "back" : "front")] : [])); b.setAttribute("aria-label", key ? "About " + this.shownName(m) : "Nobody"); b.disabled = !key;
    });
    this.tags(); this.party(); this.air();
    if (!this.busy && this.preview) this.$.line.textContent = "Both teams are on the table.";
  }
  tags() {
    for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) (this.doubles ? [0, 1] : [0]).forEach(i => {
      const m = this.sides[side].active[i], el = this.$.field.querySelector(`.tags.${cls} .t${i}`);
      if (!m || !m.species && !m.name) { el.hidden = true; return; }
      el.hidden = false;
      const s = share(m), lv = (String(m.details || "").match(/L(\d+)/) || [])[1] || "100", g = /, M/.test(m.details || "") ? "♂" : /, F/.test(m.details || "") ? "♀" : "", exact = cls === "mine" && m.max !== 100;
      const notes = [...Object.entries(m.boosts).filter(([, v]) => v).map(([b, v]) => h("i", {class: v > 0 ? "up" : "low"}, (v > 0 ? "+" : "") + v + " " + BOOST[b])), ...Object.keys(m.vol).filter(v => VOLATILE[v]).map(v => h("i", {class: "vol"}, VOLATILE[v]))];
      if (!el.firstChild) el.append(h("b"), h("span", {class: "lv"}), h("span", {class: "hp"}, h("i")), h("small"), h("div", {class: "notes"}));
      const [b, l, bar, num, no] = el.children; b.textContent = this.shownName(m); l.textContent = g + " Lv" + lv;
      bar.firstChild.style.width = Math.max(m.hp > 0 ? 2 : 0, s * 100) + "%"; bar.className = "hp " + (s > 0.5 ? "" : s > 0.2 ? "mid" : "few"); bar.setAttribute("role", "img"); bar.setAttribute("aria-label", Math.round(s * 100) + "% HP");
      fill(num, ...(m.status ? [h("em", {class: m.status}, STATUS[m.status] || m.status), " "] : []), exact ? `${m.hp}/${m.max}` : Math.ceil(s * 100) + "%"); fill(no, ...notes);
    });
  }
  party() {
    { const s = this.sides[this.foe], cls = "foe", n = Math.max(s.mons.length, s.size);          // your own stand under SWITCH
      fill(this.$.field.querySelector(".party." + cls), ...Array.from({length: Math.min(6, n)}, (_, i) => { const m = s.mons[i]; if (!m) return h("span", {class: "ball", title: "Not seen yet"});
        return h("button", {type: "button", class: "mini" + (m.dead ? " dead" : m.out ? " out" : "") + (m.status ? " ill" : ""), title: this.shownName(m) + (m.dead ? " (fainted)" : ""), onclick: () => this.info(m)}, pic(m.species, "icon")); }));
    }
  }
  air() {
    const f = this.$.field, list = [], mark = (c, who) => Object.entries(c).filter(([e]) => SIDE[e]).map(([e, n]) => h("span", {class: who}, (who === "foe" ? "Foe: " : "You: ") + SIDE[e] + (n > 1 ? " x" + n : "")));
    if (this.weather) list.push(h("span", {}, WEATHER[this.weather] || this.weather));
    for (const v of Object.values(this.field)) list.push(h("span", {}, v));
    f.dataset.weather = this.weather; f.dataset.terrain = Object.keys(this.field).find(x => /terrain$/.test(x)) || "";
    f.querySelector(".air").replaceChildren(...list, ...mark(this.sides[this.foe].conditions, "foe"), ...mark(this.sides[this.me].conditions, "mine"));
  }
  /** A card about one Pokemon: what everybody may know of it, and all of it when it is yours. */
  info(m) {
    if (!m || !m.species) return;
    const mine = this.sides[this.me].mons.includes(m), own = mine && this.team && this.team.find(t => t.name === m.name), d = D.mons[m.species], hid = hidden(m.species), seen = Object.keys(m.seen);
    const dlg = h("dialog", {class: "card", "aria-label": this.shownName(m)}, h("div", {class: "cardtop"}, pic(m.species, "front"), h("div", {}, h("h3", {}, this.shownName(m)), hid ? null : h("div", {}, this.types(m).map(typeChip)), h("p", {}, (m.dead ? "Fainted" : (own ? `${own.hp}/${own.max} HP` : Math.ceil(share(m) * 100) + "% HP") + (m.status ? ", " + (STATUS[m.status] || "") : ""))))),
      hid ? null : h("dl", {}, h("dt", {}, "Ability"), h("dd", {}, own ? this.withText(D.abilities[id(own.ability)]) : m.ability ? this.withText(D.abilities[id(m.ability)] || [m.ability, ""]) : d.a.join(" or ")),
        h("dt", {}, "Item"), h("dd", {}, own ? (own.item ? this.withText(D.items[own.item] || [own.item, ""]) : "none") : m.item ? this.withText(D.items[m.item] || [m.item, ""]) : m.lost ? "none (it had " + m.lost + ")" : "not seen"),
        h("dt", {}, own ? "Stats" : "Base stats"), h("dd", {class: "stats"}, (own ? [own.max, own.stats.atk, own.stats.def, own.stats.spa, own.stats.spd, own.stats.spe] : d.b).map((v, i) => h("span", {}, h("small", {}, SHORT[i]), " ", String(v)))),
        h("dt", {}, own ? "Moves" : "Moves seen"), h("dd", {}, (own ? own.moves : seen).length ? (own ? own.moves : seen).map(x => { const mv = move(x) || [x, "", ""]; return h("div", {class: "mvline"}, mv[1] ? typeChip(mv[1]) : null, " ", mv[0]); }) : "none yet")),
      h("button", {type: "button", onclick: () => dlg.close()}, "CLOSE"));
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); }); dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
  }
  withText(x) { return x ? [h("b", {}, x[0]), x[1] ? h("small", {}, " " + x[1]) : null] : "?"; }

  // ---------------------------------------------------------------- the choice
  ask() {
    const box = this.$.ask; if (this.busy) return;
    if (this.ended) { fill(box, h("div", {class: "endrow"}, this.again.map(([t, f], i) => h("button", {type: "button", class: i ? null : "btn primary", onclick: f}, t)))); return; }
    const r = this.request;
    if (!r || r.wait || this.waiting) { fill(box, h("div", {class: "waitrow"}, h("span", {class: "dots", "aria-hidden": "true"}), h("span", {}, this.waitText || "Waiting for " + this.names[this.foe] + "."), this.waiting && this.undo && r && !r.noCancel ? h("button", {type: "button", class: "small", onclick: () => this.undo()}, "CHANGE MY MIND") : null)); return; }
    if (r.teamPreview) return this.askTeam(r);
    this.pick ||= {done: [], slot: 0, target: null};
    const slots = r.forceSwitch || r.active, p = this.pick;
    while (p.slot < slots.length && !this.needs(p.slot)) { p.done.push("pass"); p.slot++; }
    if (p.slot >= slots.length) return this.go(p.done.join(", "));
    if (r.forceSwitch) return this.askSwitch(true);
    if (p.target) return this.askTarget();
    this.askMove();
  }
  needs(i) {
    const r = this.request, team = r.side.pokemon;
    if (r.forceSwitch) return r.forceSwitch[i] && this.bench().some(t => !this.pick.done.includes("switch " + (t.i + 1)));
    return !!r.active[i] && !/ fnt$/.test(team[i].condition) && !r.active[i].commanding;
  }
  bench() { const on = (this.request.forceSwitch || this.request.active || []).length; return (this.team || []).filter(t => t.i >= on && !t.dead); }
  go(text) { this.waiting = true; this.pick = null; fill(this.$.ask, h("div", {class: "waitrow"}, h("span", {class: "dots", "aria-hidden": "true"}), h("span", {}, this.waitText || "One moment."))); this.choose(text); }
  put(text) { this.pick.done.push(text); this.pick.slot++; this.pick.target = null; this.ask(); }
  refused(text) { this.waiting = false; this.pick = null; this.$.line.textContent = text; this.ask(); }
  back() { const p = this.pick; if (p.target) p.target = null; else { p.slot--; p.done.pop(); while (p.slot > 0 && p.done[p.slot] === "pass") { p.slot--; p.done.pop(); } } this.ask(); }
  title(text) { const p = this.pick; return h("div", {class: "asktitle"}, h("b", {}, text), p && (p.target || p.done.some(x => x !== "pass")) ? h("button", {type: "button", class: "small", onclick: () => this.back()}, "◀ BACK") : null); }
  foes() { return this.sides[this.foe].active.filter(m => m && !m.dead); }
  mark(type, m, power) { if (!power || !type || hidden(m.species)) return null; const x = effect(type, this.types(m)); return x === 1 ? null : h("em", {class: "eff " + (x > 1 ? "good" : x ? "poor" : "none")}, "x" + x); }
  typeOf(mv, k) { return id(k) === "hiddenpower" ? (this.hp ||= {})[this.pick.slot] || mv[1] : mv[1]; }
  askMove() {
    const p = this.pick, a = this.request.active[p.slot], me = this.team[p.slot], foes = this.foes(), used = p.done, bench = this.bench(), trapped = a.trapped;
    this.$.line.textContent = "What will " + label(D.mons[me.key].bo ? D.mons[me.key].f : me.key) + " do?";
    const moves = h("div", {class: "moves"}, a.moves.map((m, i) => { const mv = move(m.id) || [m.move, "Normal", "P", 0, 0, 0, "", 0, m.target], type = mv[1], out = m.disabled || m.pp === 0;
      return h("button", {type: "button", class: "mv", style: "--c:" + (TYPE[type] || "#777"), disabled: !!out, title: mv[6], onclick: () => this.moveChosen(i, m)}, h("b", {}, m.move), !this.doubles && foes[0] && mv[2] !== "-" ? this.mark(type, foes[0], true) : null,
        h("small", {}, type, mv[2] === "-" ? "" : " · " + (mv[3] || "?"), mv[4] && mv[4] < 100 ? " · " + mv[4] + "%" : "", m.pp !== undefined ? h("span", {}, "PP " + m.pp + "/" + m.maxpp) : null), this.more && mv[6] ? h("span", {class: "does"}, mv[6]) : null); }));
    const sw = h("div", {class: "bench"}, this.team.map(t => this.benchBtn(t, trapped ? "It cannot leave" : t.i < this.request.active.length ? "On the field" : t.dead ? "Fainted" : used.includes("switch " + (t.i + 1)) ? "Already chosen" : "", () => this.put("switch " + (t.i + 1)))));
    fill(this.$.ask, this.title("ATTACK"), moves, h("div", {class: "asktitle"}, h("b", {}, "SWITCH"), trapped ? h("small", {}, "It cannot leave the battle.") : a.maybeTrapped ? h("small", {}, "It may be trapped.") : null), sw);
  }
  benchBtn(t, why, f) { return h("button", {type: "button", class: "bn" + (t.dead ? " dead" : ""), disabled: !!why, title: why || null, onclick: f}, pic(t.key, "icon"), h("b", {}, label(t.key)), h("span", {class: "hp " + (share(t) > 0.5 ? "" : share(t) > 0.2 ? "mid" : "few")}, h("i", {style: `width:${share(t) * 100}%`})), t.status ? h("em", {class: t.status}, STATUS[t.status]) : null); }
  moveChosen(i, m) {
    const t = m.target;                                                 // none = locked in (the second turn of Fly ...): it keeps its aim
    if (this.doubles && ["normal", "any", "adjacentFoe", "adjacentAlly", "adjacentAllyOrSelf"].includes(t)) {
      const foes = this.sides[this.foe].active, mine = this.sides[this.me].active, to = [];
      if (!/^adjacentAlly/.test(t)) foes.forEach((f, j) => { if (f && !f.dead) to.push([j + 1, f, "foe"]); });
      if (t !== "adjacentFoe") mine.forEach((f, j) => { if (f && !f.dead && (j !== this.pick.slot || t === "adjacentAllyOrSelf")) to.push([-(j + 1), f, "mine"]); });
      if (to.length > 1 || t === "adjacentAllyOrSelf") { this.pick.target = {i, m, to}; return this.ask(); }
      return this.put(`move ${i + 1}${to.length ? " " + to[0][0] : ""}`);
    }
    this.put("move " + (i + 1));
  }
  askTarget() {
    const {i, m, to} = this.pick.target, mv = move(m.id);
    this.$.line.textContent = m.move + ": on whom?";
    fill(this.$.ask, this.title("AIM AT"), h("div", {class: "aims"}, to.map(([n, f, side]) => h("button", {type: "button", class: "aim " + side, onclick: () => this.put(`move ${i + 1} ${n}`)}, pic(f.species, "icon"), h("b", {}, this.shownName(f)), h("small", {}, side === "mine" ? "your side" : ""), mv && mv[2] !== "-" ? this.mark(mv[1], f, true) : null))));
  }
  askSwitch() {
    const p = this.pick, on = this.request.forceSwitch.length;
    this.$.line.textContent = "Who comes in" + (on > 1 && this.request.forceSwitch.every(Boolean) ? (p.slot ? " on the right?" : " on the left?") : "?");
    fill(this.$.ask, this.title("SEND OUT"), h("div", {class: "bench"}, this.team.map(t => this.benchBtn(t, t.i < on ? "On the field" : t.dead ? "Fainted" : p.done.includes("switch " + (t.i + 1)) ? "Already chosen" : "", () => this.put("switch " + (t.i + 1))))));
  }
  askTeam(r) {
    const n = r.maxChosenTeamSize || 0, need = n || 1, leads = this.doubles ? 2 : 1; this.order ||= [];
    const pickOne = i => { const at = this.order.indexOf(i); if (at >= 0) this.order.splice(at, 1); else if (this.order.length < (n || 6)) { if (!n) this.order = [i]; else this.order.push(i); } this.askTeam(r); };
    const send = () => { const list = n ? this.order : [this.order[0], ...this.team.map(t => t.i).filter(i => i !== this.order[0])]; this.order = null; this.go("team " + list.map(i => i + 1).join("")); };
    this.$.line.textContent = n ? `Pick ${n}. The first ${leads} start.` : "Who starts?";
    fill(this.$.ask, h("div", {class: "versus"}, h("div", {class: "asktitle"}, h("b", {}, this.names[this.foe].toUpperCase())), h("div", {class: "bench foe"}, this.sides[this.foe].mons.map(m => h("button", {type: "button", class: "bn", onclick: () => this.info(m)}, pic(m.species, "icon"), h("b", {}, this.shownName(m)), h("span", {class: "ts"}, hidden(m.species) ? null : this.types(m).map(typeChip))))),
      h("div", {class: "asktitle"}, h("b", {}, "YOUR TEAM")), h("div", {class: "bench"}, this.team.map(t => { const at = this.order.indexOf(t.i); return h("button", {type: "button", class: "bn", "aria-pressed": String(at >= 0), onclick: () => pickOne(t.i)}, at >= 0 ? h("em", {class: "no"}, String(at + 1)) : null, pic(t.key, "icon"), h("b", {}, label(t.key)), h("span", {class: "ts"}, hidden(t.key) ? null : D.mons[t.key].t.map(typeChip))); }))),
      h("div", {class: "endrow"}, h("button", {type: "button", class: "btn primary", disabled: this.order.length < need, onclick: send}, this.order.length < need ? (n ? `${this.order.length} OF ${n}` : "PICK ONE") : "START")));
  }
}
