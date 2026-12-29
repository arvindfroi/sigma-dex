// The battle on the screen, laid out as Showdown's: the field with a trainer on each side, the log beside it, and the choices
// under it. It keeps what this player has seen, plays the simulator's lines one by one, and asks for a choice.
import { D, h, fill, id, label, pic, monId, typeChip, effect, move, store, face, tip, showTip, hideTip, popup, closePop, stat, TYPE, SHORT, hidden } from "./base.js";
import { say, args } from "./words.js";

const STATUS = {brn: "BRN", par: "PAR", slp: "SLP", frz: "FRZ", psn: "PSN", tox: "TOX"}, BOOST = {atk: "Atk", def: "Def", spa: "SpA", spd: "SpD", spe: "Spe", accuracy: "Acc", evasion: "Eva"};
const WEATHER = {raindance: "Rain", primordialsea: "Heavy rain", sunnyday: "Sun", desolateland: "Extreme sun", sandstorm: "Sandstorm", snowscape: "Snow", witherstorm: "Wither Storm", deltastream: "Strong winds"};
const SIDE = {stealthrock: "Rocks", spikes: "Spikes", toxicspikes: "Toxic Spikes", stickyweb: "Web", reflect: "Reflect", lightscreen: "Light Screen", auroraveil: "Aurora Veil", tailwind: "Tailwind", safeguard: "Safeguard", mist: "Mist", luckychant: "Lucky Chant"};
const VOLATILE = {substitute: "Substitute", confusion: "Confused", leechseed: "Leech Seed", taunt: "Taunted", encore: "Encore", attract: "In love", typebeam: "Matchups flipped", malevolentshrine: "In the shrine", channeling: "Channeling", perish3: "Perish 3", perish2: "Perish 2", perish1: "Perish 1",
  yawn: "Drowsy", curse: "Cursed", aquaring: "Aqua Ring", ingrain: "Ingrain", focusenergy: "Focused", disable: "Disabled", torment: "Tormented", healblock: "No healing", throatchop: "No sound", magnetrise: "Floating", smackdown: "Grounded", slowstart: "Slow Start", trapped: "Trapped", partiallytrapped: "Trapped", embargo: "Embargo"};
const WAIT = {move: 620, switch: 620, drag: 620, faint: 620, "-damage": 520, "-heal": 480, turn: 260, "-weather": 420, "-ability": 520, "-message": 700, detailschange: 700, "-formechange": 600, win: 300};
const hpOf = s => { const m = String(s || "").match(/^(\d+)(?:\/(\d+))?(?:\s+(\S+))?/); return m ? {hp: +m[1], max: +m[2] || 100, status: m[3] && m[3] !== "fnt" ? m[3] : "", dead: / ?fnt$/.test(s) || +m[1] === 0} : {hp: 0, max: 100, status: "", dead: true}; };
// how long things last: [turns, turns with the item that makes them longer]
const LASTS = {raindance: [5, 8], sunnyday: [5, 8], sandstorm: [5, 8], snowscape: [5, 8], grassyterrain: [5, 8], electricterrain: [5, 8], psychicterrain: [5, 8], mistyterrain: [5, 8], reflect: [5, 8], lightscreen: [5, 8], auroraveil: [5, 8], trickroom: [5], gravity: [5], magicroom: [5], wonderroom: [5], tailwind: [4], safeguard: [5], mist: [5], luckychant: [5]};
const share = m => m.max ? m.hp / m.max : 0;

export class Battle {
  /** o = {me: "p1", names, faces: {p1, p2}, format, choose(text), undo(), over(result), again: [[text, action, small]], chat(text)} */
  constructor(box, o) {
    Object.assign(this, o); this.box = box; this.log = []; this.lines = []; this.request = null; this.busy = false; this.waiting = false; this.clear();
    this.speed = store.get("sigma-showdown-speed", 1); this.more = store.get("sigma-showdown-more", false); this.foe = this.me === "p1" ? "p2" : "p1"; this.build();
  }
  clear() { this.queue = []; this.sides = {p1: this.side(), p2: this.side()}; this.field = {}; this.weather = ""; this.since = {}; this.turn = 0; this.preview = false; }
  side() { return {active: [], mons: [], size: 6, conditions: {}}; }
  slot(ident) { const s = this.sides[String(ident).slice(0, 2)], at = "abc".indexOf(String(ident)[2]); return s && (at >= 0 && String(ident)[3] === ":" ? s.active[at] : s.mons.find(m => m.name === String(ident).replace(/^p\d[a-c]?: /, ""))); }
  shownName(m) { return m.species && hidden(m.species) ? label(m.species) : m.species ? label(D.mons[m.species].bo ? D.mons[m.species].f : m.species) : m.name; }
  lost(ident, hp) { const m = this.slot(ident), n = hpOf(hp); return m ? Math.max(0, Math.round((share(m) - n.hp / n.max) * 1000) / 10) : 0; }
  get doubles() { return D.formats.find(f => f.id === this.format).type === "doubles"; }

  // ---------------------------------------------------------------- the frame
  build() {
    const n = this.doubles ? [0, 1] : [0], who = c => c === "mine" ? this.me : this.foe;
    const place = (c, i) => { const b = h("button", {type: "button", class: "mon", onclick: () => { const m = this.sides[who(c)].active[i]; if (m) showTip(b, this.about(m)); }}); tip(b, () => { const m = this.sides[who(c)].active[i]; return m && !m.dead ? this.about(m) : null; });
      return h("div", {class: `spot ${c} s${i}`}, h("div", {class: "plat"}), b, h("div", {class: "stat"}), h("div", {class: "pops", "aria-hidden": "true"})); };
    const col = c => h("div", {class: "col " + c}, h("b", {class: "tn"}), h("div", {class: "tf"}), h("div", {class: "tm6"}));
    this.$ = {
      field: h("div", {class: "bf" + (this.doubles ? " two" : ""), role: "group", "aria-label": "The battlefield"}, h("div", {class: "scene", style: `--scene: url(img/bg-${this.scene ||= document.documentElement.dataset.theme === "dark" || !document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches ? "dusk" : ["meadow", "shore", "snow"][Math.floor(Math.random() * 3)]}.png)`}), h("div", {class: "sky"}), h("div", {class: "line2"}), n.map(i => place("foe", i)), n.map(i => place("mine", i)), col("foe"), col("mine"),
        h("div", {class: "turnbox"}, h("b", {}), h("div", {class: "air"})), h("div", {class: "msg", "aria-live": "polite"})),
      ask: h("div", {class: "ctl"}), log: h("ol", {class: "log", tabindex: "0", "aria-label": "Battle log"}), tools: h("div", {class: "tools"}),
    };
    let last = 0; const chat = this.chat ? h("form", {class: "chat", onsubmit: e => { e.preventDefault(); const f = e.target.firstChild, t = f.value.trim().slice(0, 200); if (!t || Date.now() - last < 700) return; last = Date.now(); f.value = ""; this.chat(t); this.said(this.me, t); }}, h("input", {type: "text", maxlength: 200, placeholder: "Chat with " + this.names[this.foe], "aria-label": "Chat", autocomplete: "off"}), h("button", {type: "submit"}, "Send")) : null;
    fill(this.box, h("div", {class: "bt"}, this.$.field, h("div", {class: "side"}, this.$.log, chat), h("div", {class: "under"}, this.$.ask, this.$.tools)));
    this.$.field.addEventListener("click", e => { if (this.busy && !e.target.closest("button")) this.skip(); });
    this.tools(); this.draw();
  }
  tools() {
    const name = {1: "Normal", 0.45: "Fast", 0: "Instant"}, opts = h("button", {type: "button", class: "small", "aria-haspopup": "true", onclick: () => popup(opts, "optpop", h("h4", {}, "BATTLE SPEED"), [1, 0.45, 0].map(v => h("button", {type: "button", class: "opt", "aria-pressed": String(this.speed === v), onclick: () => { this.speed = v; store.set("sigma-showdown-speed", v); closePop(); if (!v && this.busy) this.skip(); }}, h("b", {}, name[v]))),
      h("h4", {}, "BUTTONS"), h("button", {type: "button", class: "opt", "aria-pressed": String(!!this.more), onclick: () => { this.more = !this.more; store.set("sigma-showdown-more", this.more); closePop(); this.ask(); }}, h("b", {}, "Say what every move does")))}, "Battle options");
    fill(this.$.tools, opts, this.ended ? null : this.giving ? [h("b", {}, "Forfeit the battle?"), h("button", {type: "button", class: "small bad", onclick: () => this.forfeit()}, "Forfeit"), h("button", {type: "button", class: "small", onclick: () => { this.giving = false; this.tools(); }}, "Cancel")] : h("button", {type: "button", class: "small", onclick: () => { this.giving = true; this.tools(); }}, "Forfeit"));
  }

  // ---------------------------------------------------------------- lines come in
  update(u) {
    if (u.all) { this.clear(); this.lines = []; fill(this.$.log); }
    this.lines.push(...u.lines.filter(Boolean)); this.next = u; this.waiting = !!u.done; this.queue.push(...u.lines.filter(Boolean));
    if (u.all && u.lines.length > 40) { while (this.queue.length) this.step(this.queue.shift(), true); this.finish(); return; }     // back in a battle that runs: no replay
    this.play();
  }
  /** While the lines are played: what Showdown shows then, a button to skip. */
  playing() {
    const r = this.replaying;
    if (r) return fill(this.$.ask, h("div", {class: "replay"}, h("button", {type: "button", onclick: () => { r.paused = !r.paused; this.playing(); if (!r.paused) this.play(); }}, r.paused ? "▶ Play" : "❚❚ Pause"), h("button", {type: "button", onclick: () => this.seek(0)}, "First turn"), h("button", {type: "button", onclick: () => this.seek(this.turn - 1)}, "Prev turn"), h("button", {type: "button", onclick: () => this.seek(this.turn + 1)}, "Skip turn"), h("button", {type: "button", onclick: () => this.skip()}, "Skip to end")));
    fill(this.$.ask, h("div", {class: "replay"}, h("button", {type: "button", onclick: () => this.skip()}, "Skip turn ▶▶")));
  }
  replay() { this.replaying = {paused: false}; this.clear(); fill(this.$.log); this.queue = [...this.lines]; this.draw(); this.play(); }
  seek(turn) {                                                            // to the start of a turn, in a replay
    clearTimeout(this.timer); this.timer = 0; if (turn <= this.turn) { this.clear(); fill(this.$.log); this.queue = [...this.lines]; }
    while (this.queue.length && this.turn < turn) this.step(this.queue.shift(), true); this.draw(); if (!this.queue.length) return this.finish(); this.playing(); if (!this.replaying.paused) this.play();
  }
  play() {
    if (this.timer) return;
    if (!this.busy || this.replaying) { this.busy = true; hideTip(); this.playing(); }
    const go = () => {
      this.timer = 0; if (this.replaying && this.replaying.paused) return;
      while (this.queue.length) {
        const line = this.queue.shift(), pause = this.step(line) * (this.replaying ? this.speed || 0.45 : this.speed);
        if (pause) { this.timer = setTimeout(go, pause); return; }
      }
      this.finish();
    };
    go();
  }
  skip() { if (this.replaying) this.replaying.paused = false; clearTimeout(this.timer); this.timer = 0; while (this.queue.length) this.step(this.queue.shift(), true); this.finish(); }
  finish() {
    this.busy = false; this.replaying = null; this.$.msg ||= this.$.field.querySelector(".msg"); this.$.msg.classList.remove("on"); this.draw();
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
    const spot = !quiet && slot && this.spot(slot), was = slot ? share(slot) : 0, wag = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
    switch (cmd) {
      case "player": if (a[1]) this.names[a[0]] = a[1]; break;
      case "teamsize": this.sides[a[0]].size = +a[1]; break;
      case "poke": this.sides[a[0]].mons.push({species: monId(a[1]), name: this.nameFrom(a[1]), details: a[1], hp: 100, max: 100, status: "", boosts: {}, vol: {}, seen: {}}); break;
      case "teampreview": this.preview = true; break;
      case "start": this.preview = false; break;
      case "turn": this.turn = +a[0]; if (!quiet) this.air(); break;
      case "switch": case "drag": case "replace": {
        const s = this.sides[a[0].slice(0, 2)], at = "abc".indexOf(a[0][2]), name = a[0].slice(5), sp = monId(a[1]), old = s.active[at];
        if (old && cmd !== "replace") { old.boosts = {}; old.vol = {}; old.out = false; if (old.was) { old.species = old.was; old.was = ""; } }
        let m = s.mons.find(x => x.name === name) || s.mons.find(x => D.mons[x.species] && D.mons[sp] && (D.mons[x.species].f || x.species) === (D.mons[sp].f || sp));
        if (!m) s.mons.push(m = {boosts: {}, vol: {}, seen: {}});
        Object.assign(m, {name, species: sp, details: a[1], out: true, boosts: {}, vol: {}}, hpOf(a[2])); s.active[at] = m; s.active.forEach((x, i) => { if (i !== at && x === m) s.active[i] = null; });
        if (!quiet) { this.draw(); wag(this.spot(m), "in"); }
        break; }
      case "faint": if (slot) { slot.hp = 0; slot.dead = true; slot.status = ""; if (!quiet) { this.tags(); wag(spot, "down"); } } break;
      case "move": if (slot) { slot.seen[id(a[1])] = 1; if (!quiet) { const mv = move(a[1]), to = a[2] && /^p\d[a-c]/.test(a[2]) ? this.slot(a[2]) : null; if (mv && mv[2] === "P") wag(spot, a[0].startsWith(this.me) ? "lunge" : "lungedown"); else if (mv && mv[2] === "S" && to && to !== slot) { wag(spot, "cast"); this.shoot(spot, this.spot(to), TYPE[mv[1]]); } else wag(spot, "cast"); } } break;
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
      case "-weather": this.wasWeather = this.weather; this.weather = id(a[0]) === "none" ? "" : id(a[0]); if (k.upkeep === undefined) { this.since[this.weather] = this.turn; this.air(); } break;
      case "-fieldstart": this.since[id(a[0].replace(/^move:/, ""))] = this.turn; this.field[id(a[0].replace(/^move:/, ""))] = a[0].replace(/^move: ?/, ""); this.air(); break;
      case "-fieldend": delete this.field[id(a[0].replace(/^move:/, ""))]; this.air(); break;
      case "-sidestart": { const c = this.sides[a[0].slice(0, 2)].conditions, e = id(a[1].replace(/^move:/, "")); c[e] = (c[e] || 0) + 1; this.since[a[0].slice(0, 2) + e] = this.turn; this.air(); break; }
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
    if (!quiet && slot) this.floats(cmd, a, slot, was);
    if (!quiet) { this.tags(); if (["faint", "switch", "drag", "-curestatus", "-status"].includes(cmd)) this.party(); }
    sayIt();
    return words.length || WAIT[cmd] && cmd !== "turn" ? WAIT[cmd] || 380 : 0;
  }
  nameFrom(details) { const m = D.mons[monId(details)]; return m ? (m.f ? D.mons[m.f].n : m.n) : details.split(",")[0]; }
  words(L) { try { return say(L, this); } catch (e) { console.warn(e, L); return []; } }
  tell(w, quiet) {
    const turn = w.startsWith("== "), minor = w.startsWith("  "), log = this.$.log, low = log.scrollTop + log.clientHeight > log.scrollHeight - 60;
    log.append(h("li", {class: turn ? "turn" : minor ? "in" : null}, turn ? w.slice(3) : w.trim().split("**").map((t, i) => i % 2 ? h("b", {}, t) : t))); if (low || quiet) log.scrollTop = log.scrollHeight;
    if (turn || quiet) { if (turn) this.$.field.querySelector(".msg").replaceChildren(); return; }
    const box = this.$.field.querySelector(".msg"), text = h("p", {}, w.trim().replace(/\*\*/g, "")); box.classList.add("on"); if (minor && box.children.length < 3) box.append(text); else box.replaceChildren(text);
  }
  said(side, text) { const log = this.$.log; log.append(h("li", {class: "chatline " + (side === this.me ? "mine" : "foe")}, h("b", {}, this.names[side] + ": "), text)); log.scrollTop = log.scrollHeight; }

  // ---------------------------------------------------------------- the picture
  spot(m) { for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) { const i = this.sides[side].active.indexOf(m); if (i >= 0) return this.$.field.querySelector(`.spot.${cls}.s${i}`); } return null; }
  types(m) { return m.types || (D.mons[m.species] || {t: []}).t; }
  /** A few words over a Pokemon: how much it lost, that a stat rose ... */
  floats(cmd, a, m, was) {
    const el = this.spot(m), diff = Math.round((share(m) - was) * 1000) / 10; let t = "", c = "";
    if (cmd === "-damage" && diff < 0) [t, c] = ["−" + Math.max(1, Math.round(-diff)) + "%", "bad"]; else if (cmd === "-heal" && diff > 0) [t, c] = ["+" + Math.max(1, Math.round(diff)) + "%", "good"];
    else if (cmd === "-boost" && +a[2]) [t, c] = [`${BOOST[a[1]]} +${a[2]}`, "good"]; else if (cmd === "-unboost" && +a[2]) [t, c] = [`${BOOST[a[1]]} −${a[2]}`, "bad"];
    else if (cmd === "-crit") [t, c] = ["Critical hit", "bad"]; else if (cmd === "-supereffective") [t, c] = ["Super effective", "bad"]; else if (cmd === "-resisted") t = "Resisted"; else if (cmd === "-immune") t = "Immune"; else if (cmd === "-status") [t, c] = [STATUS[a[1]] || "", "st " + a[1]]; else if (cmd === "-ability") [t, c] = [a[1], "ab"];
    else if (cmd === "-miss") { const to = a[1] && this.slot(a[1]); if (to) return this.float(this.spot(to), "Missed", ""); }
    if (t) this.float(el, t, c);
  }
  float(el, text, cls) { const box = el && el.querySelector(".pops"); if (!box || !this.speed) return; const e = h("span", {class: cls}, text); box.append(e); setTimeout(() => e.remove(), 1500); }
  shoot(from, to, color) {
    if (!from || !to || !this.speed || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const f = this.$.field.getBoundingClientRect(), at = el => { const r = el.querySelector(".mon").getBoundingClientRect(); return [r.left - f.left + r.width / 2, r.top - f.top + r.height / 2]; }, [x, y] = at(from), [X, Y] = at(to);
    for (let i = 0; i < 4; i++) { const e = h("i", {class: "shot", style: "background:" + color}); this.$.field.append(e); const go = e.animate([{transform: `translate(${x}px, ${y}px) scale(.5)`, opacity: 0}, {transform: `translate(${x}px, ${y}px) scale(1)`, opacity: 1, offset: 0.15}, {transform: `translate(${X}px, ${Y}px) scale(1.3)`, opacity: 1, offset: 0.85}, {transform: `translate(${X}px, ${Y}px) scale(3)`, opacity: 0}], {duration: 420 * Math.max(0.5, this.speed), delay: i * 55, easing: "ease-in", fill: "backwards"}); go.onfinish = go.oncancel = () => e.remove(); }
  }
  draw() {
    this.$.field.classList.toggle("preview", !!this.preview);
    for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) (this.doubles ? [0, 1] : [0]).forEach(i => {
      const m = this.sides[side].active[i], b = this.$.field.querySelector(`.spot.${cls}.s${i} .mon`), key = m && !m.dead ? m.species + (m.vol.substitute ? "+" : "") : "";
      if (b.dataset.key === key) return;
      b.dataset.key = key; b.closest(".spot").classList.remove("down", "hit", "in", "lunge", "lungedown", "shine", "cast"); b.classList.toggle("sub", !!(m && m.vol.substitute)); fill(b, key ? pic(m.species, cls === "mine" ? "back" : "front") : null); b.setAttribute("aria-label", key ? "About " + this.shownName(m) : "Nobody"); b.disabled = !key;
    });
    this.tags(); this.party(); this.air(); this.lineup();
  }
  /** Before a battle with team preview: both teams stand on the field, as on Showdown. */
  lineup() {
    const old = this.$.field.querySelectorAll(".row6"); if (!this.preview) { old.forEach(x => x.remove()); return; } if (old.length) return;
    for (const [side, cls] of [[this.foe, "foe"], [this.me, "mine"]]) this.$.field.append(h("div", {class: "row6 " + cls}, this.sides[side].mons.map(m => { const b = h("button", {type: "button", class: "mon", "aria-label": "About " + this.shownName(m), onclick: () => showTip(b, this.about(m))}, pic(m.species, cls === "mine" ? "back" : "front")); return tip(b, () => this.about(m)); })));
  }
  tags() {
    for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) (this.doubles ? [0, 1] : [0]).forEach(i => {
      const m = this.sides[side].active[i], el = this.$.field.querySelector(`.spot.${cls}.s${i} .stat`);
      if (!m || !m.species && !m.name || m.dead && !this.busy) { el.hidden = true; return; }
      el.hidden = false;
      const s = share(m), lv = (String(m.details || "").match(/L(\d+)/) || [])[1], g = /, M/.test(m.details || "") ? "♂" : /, F/.test(m.details || "") ? "♀" : "";
      const notes = [m.status ? h("em", {class: m.status}, STATUS[m.status] || m.status) : null, m.types ? m.types.map(typeChip) : null, ...Object.entries(m.boosts).filter(([, v]) => v).map(([b, v]) => h("i", {class: v > 0 ? "up" : "low"}, BOOST[b] + " " + (v > 0 ? "+" : "−") + Math.abs(v))), ...Object.keys(m.vol).filter(v => VOLATILE[v]).map(v => h("i", {}, VOLATILE[v]))];
      if (!el.firstChild) el.append(h("div", {class: "nm"}), h("div", {class: "hpl"}, h("span", {class: "hp"}, h("i")), h("small")), h("div", {class: "notes"}));
      const [b, line, no] = el.children, [bar, num] = line.children; fill(b, h("b", {}, this.shownName(m)), g ? h("span", {class: g === "♂" ? "m" : "f"}, g) : null, lv && lv !== "100" ? h("small", {}, "L" + lv) : null);
      bar.firstChild.style.width = Math.max(m.hp > 0 ? 2 : 0, s * 100) + "%"; bar.className = "hp " + (s > 0.5 ? "" : s > 0.2 ? "mid" : "few"); bar.setAttribute("role", "img"); bar.setAttribute("aria-label", Math.round(s * 100) + "% HP");
      num.textContent = Math.ceil(s * 100) + "%"; fill(no, notes);
    });
  }
  party() {
    for (const [side, cls] of [[this.me, "mine"], [this.foe, "foe"]]) {
      const s = this.sides[side], n = Math.max(s.mons.length, s.size), el = this.$.field.querySelector(".col." + cls), f = this.faces && this.faces[side];
      el.querySelector(".tn").textContent = this.names[side]; const tf = el.querySelector(".tf"); if (tf.dataset.f !== String(f)) { tf.dataset.f = String(f); fill(tf, f ? face(f) : null); }
      fill(el.querySelector(".tm6"), Array.from({length: Math.min(6, n)}, (_, i) => { const m = s.mons[i]; if (!m) return h("span", {class: "ball", title: "Not seen yet"});
        const b = h("button", {type: "button", class: "mini" + (m.dead ? " dead" : m.out ? " out" : "") + (m.status ? " ill" : ""), "aria-label": this.shownName(m) + (m.dead ? " (fainted)" : ""), onclick: () => showTip(b, this.about(m))}, pic(m.species, "icon")); return tip(b, () => this.about(m)); }));
    }
  }
  left(key, e) { const l = LASTS[e]; if (!l || this.since[key] === undefined) return ""; const gone = this.turn - this.since[key], [a, b] = l.map(n => n - gone); return a > 0 ? ` (${a}${b ? " or " + b : ""} turn${a === 1 && !b ? "" : "s"})` : b > 0 ? ` (${b} turn${b === 1 ? "" : "s"})` : ""; }
  air() {
    const f = this.$.field, list = [], mark = (side, who) => Object.entries(this.sides[side].conditions).filter(([e]) => SIDE[e]).map(([e, n]) => h("span", {class: who}, (who === "foe" ? "Foe's side: " : "Your side: ") + SIDE[e] + (n > 1 ? " x" + n : "") + this.left(side + e, e)));
    if (this.weather) list.push(h("span", {}, (WEATHER[this.weather] || this.weather) + this.left(this.weather, this.weather)));
    for (const [e, v] of Object.entries(this.field)) list.push(h("span", {}, v + this.left(e, e)));
    f.dataset.weather = this.weather; f.dataset.terrain = Object.keys(this.field).find(x => /terrain$/.test(x)) || "";
    const t = f.querySelector(".turnbox > b"); t.textContent = this.turn ? "Turn " + this.turn : ""; t.hidden = !this.turn;
    fill(f.querySelector(".air"), list, mark(this.foe, "foe"), mark(this.me, "mine"));
  }
  /** About one Pokemon: what everybody may know of it, and all of it when it is yours. */
  about(m, t) {
    if (!t && (!m || !m.species)) return null; const own = t || this.sides[this.me].mons.includes(m) && this.team && this.team.find(x => x.name === m.name), k = own && !m ? own.key : m.species, d = D.mons[k], hid = hidden(k), x = m || own, lv = +((String(x.details || "").match(/L(\d+)/) || [])[1] || 100), seen = m ? Object.keys(m.seen) : [];
    const name = m ? this.shownName(m) : label(k), hp = own ? `${own.dead ? "fainted" : Math.ceil(share(own) * 1000) / 10 + "%"} (${own.hp}/${own.max})` : m.dead ? "fainted" : Math.ceil(share(m) * 100) + "%", st = own ? own.status : m.status, line = (a, ...b) => h("p", {}, h("small", {}, a + " "), b);
    return [h("h3", {}, name, lv !== 100 ? h("small", {}, " L" + lv) : null), hid ? null : h("div", {class: "types"}, (m ? this.types(m) : d.t).map(typeChip)), line("HP:", hp, st ? h("em", {class: st}, STATUS[st] || st) : null), hid ? null : [
      line("Ability:", own ? this.withText(D.abilities[id(own.ability)]) : m.ability ? this.withText(D.abilities[id(m.ability)] || [m.ability, ""]) : d.a.length > 1 ? "possibly " + d.a.join(", ") : d.a[0]),
      own ? own.item ? line("Item:", this.withText(D.items[own.item] || [own.item, ""])) : null : m.item ? line("Item:", this.withText(D.items[m.item] || [m.item, ""])) : m.lost ? line("Item:", "none (it had " + m.lost + ")") : null,
      own && own.stats ? h("p", {class: "stats"}, ["atk", "def", "spa", "spd", "spe"].map((s, i) => { const v = own.stats[s], b = m ? m.boosts[s] || 0 : 0, now = Math.floor(v * (b >= 0 ? (2 + b) / 2 : 2 / (2 - b))); return h("span", {}, h("small", {}, SHORT[i + 1]), " ", h("b", {class: b > 0 ? "good" : b < 0 ? "bad" : null}, String(now))); }))
        : line("Speed:", `${stat(d.b[5], 5, lv, 0, 0, "Brave")} to ${stat(d.b[5], 5, lv, 31, 252, "Jolly")}`),
      (own ? own.moves : seen).length ? h("ul", {}, (own ? own.moves : seen).map(x => { const mv = move(x) || [x, "", ""]; return h("li", {}, mv[0]); })) : null]];
  }
  withText(x) { return x ? [h("b", {}, x[0]), x[1] ? h("span", {class: "what"}, x[1]) : null] : "?"; }

  // ---------------------------------------------------------------- the choice
  ask() {
    const box = this.$.ask; if (this.busy) return;
    if (this.ended) { fill(box, h("div", {class: "endrow"}, h("button", {type: "button", onclick: () => this.replay()}, "↻ Instant replay"), this.again.map(([t, f, small], i) => h("button", {type: "button", class: i ? null : "btn primary", onclick: f}, h("b", {}, t), small ? h("small", {}, small) : null)))); return; }
    const r = this.request;
    if (!r || r.wait || this.waiting) return fill(box, h("div", {class: "waitrow"}, h("span", {}, h("i", {}, this.waitText || "Waiting for " + this.names[this.foe]), h("span", {class: "dots", "aria-hidden": "true"})), this.waiting && this.undo && r && !r.noCancel ? h("button", {type: "button", class: "small", onclick: () => this.undo()}, "Cancel") : null));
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
  go(text) { hideTip(); this.waiting = true; this.pick = null; fill(this.$.ask, h("div", {class: "waitrow"}, h("span", {}, h("i", {}, this.waitText || "One moment"), h("span", {class: "dots", "aria-hidden": "true"})))); this.choose(text); }
  put(text) { hideTip(); this.pick.done.push(text); this.pick.slot++; this.pick.target = null; this.ask(); }
  refused(text) { this.waiting = false; this.pick = null; this.ask(); this.$.ask.prepend(h("p", {class: "bad", role: "status"}, text)); }
  back() { hideTip(); const p = this.pick; if (p.target) p.target = null; else { p.slot--; p.done.pop(); while (p.slot > 0 && p.done[p.slot] === "pass") { p.slot--; p.done.pop(); } } this.ask(); }
  /** "What will X do?", with what was chosen for the partner and a way back. */
  what(...kids) {
    const p = this.pick, said = p ? p.done.map((x, i) => this.saidOf(x, i)).filter(Boolean) : [];
    return h("div", {class: "whatdo"}, said.map(x => h("span", {class: "did"}, x)), h("span", {}, kids), p && (p.target || p.done.some(x => x !== "pass")) ? h("button", {type: "button", class: "small", onclick: () => this.back()}, "◀ Back") : null);
  }
  saidOf(x, i) { const t = this.team[i], m = x.match(/^(move|switch) (\d+)/); if (!m || !t) return ""; return label(t.key) + (m[1] === "move" ? " will use " + this.request.active[i].moves[m[2] - 1].move + ". " : " will switch out for " + label(this.team[m[2] - 1].key) + ". "); }
  foes() { return this.sides[this.foe].active.filter(m => m && !m.dead); }
  mark(type, m, power) { if (!power || !type || hidden(m.species)) return null; const x = effect(type, this.types(m)); return x === 1 ? null : h("em", {class: "eff " + (x > 1 ? "good" : x ? "poor" : "none")}, "x" + x); }
  moveTip(m, mv) {
    const cat = {P: "Physical", S: "Special", "-": "Status"}[mv[2]], foes = mv[2] === "-" ? [] : this.foes().filter(f => !hidden(f.species));
    return [h("h3", {}, m.move), h("div", {class: "types"}, typeChip(mv[1]), h("span", {class: "cat " + ({P: "ph", S: "sp", "-": "st"})[mv[2]]}, cat)), mv[2] === "-" ? null : h("p", {}, h("small", {}, "Power: "), String(mv[3] || "it varies")), h("p", {}, h("small", {}, "Accuracy: "), mv[4] && mv[4] <= 100 ? mv[4] + "%" : "never misses"), mv[7] ? h("p", {}, h("small", {}, "Priority: "), (mv[7] > 0 ? "+" : "") + mv[7]) : null,
      mv[6] ? h("p", {class: "what"}, mv[6]) : null, foes.map(f => { const x = effect(mv[1], this.types(f)); return x === 1 ? null : h("p", {}, h("b", {class: x > 1 ? "good" : "bad"}, x ? "x" + x : "No effect"), " on " + this.shownName(f)); }), m.disabled ? h("p", {class: "bad"}, "It cannot be used now.") : null];
  }
  askMove() {
    const p = this.pick, a = this.request.active[p.slot], me = this.team[p.slot], foes = this.foes(), used = p.done, trapped = a.trapped, name = label(D.mons[me.key].bo ? D.mons[me.key].f : me.key);
    const moves = h("div", {class: "moves"}, a.moves.map((m, i) => { const mv = move(m.id) || [m.move, "Normal", "P", 0, 0, 0, "", 0, m.target], out = m.disabled || m.pp === 0;
      return tip(h("button", {type: "button", class: "mv", style: "--c:" + (TYPE[mv[1]] || "#777"), "aria-disabled": out ? "true" : null, onclick: () => { if (!out) this.moveChosen(i, m); }}, h("b", {}, m.move), h("small", {}, h("span", {}, mv[1]), !this.doubles && foes[0] && mv[2] !== "-" ? this.mark(mv[1], foes[0], true) : null, m.pp !== undefined ? h("span", {}, m.pp + "/" + m.maxpp) : null), this.more && mv[6] ? h("span", {class: "does"}, mv[6]) : null), () => this.moveTip(m, mv)); }));
    fill(this.$.ask, this.what("What will ", h("b", {}, name), " do? ", h("small", {class: "hpn"}, `HP ${me.hp}/${me.max}`)), h("div", {class: "ch"}, "Attack"), moves, h("div", {class: "ch"}, "Switch", trapped ? h("small", {}, "It is trapped and cannot switch.") : a.maybeTrapped ? h("small", {}, "It may be trapped.") : null),
      h("div", {class: "bench"}, this.team.map(t => this.benchBtn(t, trapped ? "It cannot leave the battle." : t.i < this.request.active.length ? "It is on the field." : t.dead ? "It has fainted." : used.includes("switch " + (t.i + 1)) ? "Already chosen." : "", () => this.put("switch " + (t.i + 1))))));
  }
  benchBtn(t, why, f, no) {
    const s = share(t); return tip(h("button", {type: "button", class: "bn" + (t.dead ? " dead" : ""), "aria-disabled": why ? "true" : null, "aria-pressed": no === undefined ? null : String(!!no), onclick: () => { if (!why) f(); }}, no ? h("em", {class: "no"}, String(no)) : null, pic(t.key, "icon"), h("b", {}, label(t.key)), t.dead ? null : h("span", {class: "hp " + (s > 0.5 ? "" : s > 0.2 ? "mid" : "few")}, h("i", {style: `width:${s * 100}%`})), t.status ? h("em", {class: "stx " + t.status}, STATUS[t.status]) : null),
      () => [this.about(this.sides[this.me].mons.find(m => m.name === t.name && m.out && !m.dead), t), why ? h("p", {class: "bad"}, why) : null]);
  }
  moveChosen(i, m) {
    const t = m.target;                                                 // none = locked in (the second turn of Fly ...): it keeps its aim
    if (this.doubles && ["normal", "any", "adjacentFoe", "adjacentAlly", "adjacentAllyOrSelf"].includes(t)) {
      const foes = this.sides[this.foe].active, mine = this.sides[this.me].active, to = [];
      if (!/^adjacentAlly/.test(t)) foes.forEach((f, j) => { if (f && !f.dead) to.push([j + 1, f, "foe"]); });
      if (t !== "adjacentFoe") mine.forEach((f, j) => { if (f && !f.dead && (j !== this.pick.slot || t === "adjacentAllyOrSelf")) to.push([-(j + 1), f, "mine"]); });
      if (to.length > 1 || t === "adjacentAllyOrSelf") { hideTip(); this.pick.target = {i, m, to}; return this.ask(); }
      return this.put(`move ${i + 1}${to.length ? " " + to[0][0] : ""}`);
    }
    this.put("move " + (i + 1));
  }
  askTarget() {
    const {i, m, to} = this.pick.target, mv = move(m.id), me = this.team[this.pick.slot];
    const row = side => { const l = [0, 1].map(j => to.find(([n, , s]) => s === side && Math.abs(n) === j + 1)); if (side === "foe") l.reverse(); return h("div", {class: "aims " + side}, l.map(x => { if (!x) return h("span", {class: "bn gone"}); const [n, f] = x; return tip(h("button", {type: "button", class: "bn", onclick: () => this.put(`move ${i + 1} ${n}`)}, pic(f.species, "icon"), h("b", {}, this.shownName(f)), mv && mv[2] !== "-" ? this.mark(mv[1], f, true) : null, h("span", {class: "hp " + (share(f) > 0.5 ? "" : share(f) > 0.2 ? "mid" : "few")}, h("i", {style: `width:${share(f) * 100}%`}))), () => this.about(f)); })); };
    fill(this.$.ask, this.what(h("b", {}, label(me.key)), " should use ", h("b", {}, m.move), " at whom?"), h("div", {class: "ch"}, "The other side"), row("foe"), to.some(x => x[2] === "mine") ? [h("div", {class: "ch"}, "Your side"), row("mine")] : null);
  }
  askSwitch() {
    const p = this.pick, on = this.request.forceSwitch.length, out = this.team[p.slot];
    fill(this.$.ask, this.what("Switch ", h("b", {}, out ? label(out.key) : ""), " to:"), h("div", {class: "ch"}, "Switch"), h("div", {class: "bench"}, this.team.map(t => this.benchBtn(t, t.i < on ? "It is on the field." : t.dead ? "It has fainted." : p.done.includes("switch " + (t.i + 1)) ? "Already chosen." : "", () => this.put("switch " + (t.i + 1))))));
  }
  askTeam(r) {
    const n = r.maxChosenTeamSize || 0, need = n || 1, leads = this.doubles ? 2 : 1; this.order ||= [];
    const send = () => { const list = n ? this.order : [this.order[0], ...this.team.map(t => t.i).filter(i => i !== this.order[0])]; this.order = null; this.go("team " + list.map(i => i + 1).join("")); };
    const pickOne = i => { hideTip(); const at = this.order.indexOf(i); if (at >= 0) this.order.splice(at, 1); else if (!n) { this.order = [i]; return send(); } else if (this.order.length < n) this.order.push(i); this.askTeam(r); };
    fill(this.$.ask, h("div", {class: "whatdo"}, h("span", {}, "How will you start the battle?")), h("div", {class: "ch"}, n ? `Choose ${n}: the first ${leads} start` : "Choose who starts"), h("div", {class: "bench"}, this.team.map(t => this.benchBtn(t, "", () => pickOne(t.i), n ? this.order.indexOf(t.i) + 1 : undefined))),
      n ? h("div", {class: "endrow"}, h("button", {type: "button", class: "btn primary", disabled: this.order.length < need, onclick: send}, h("b", {}, this.order.length < need ? `${this.order.length} of ${n}` : "Start"))) : null);
  }
}
