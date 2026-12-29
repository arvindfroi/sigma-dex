// A room for two friends: the browser of the one who makes it runs the battle, the other one gets only what he may see.
// Between them goes Supabase Realtime (Broadcast): messages, nothing is stored. The room is a word of six letters in a link.
const API = {url: "wss://hlkabnevaljtrbldgeqm.supabase.co/realtime/v1/websocket", key: "sb_publishable_wCNbjGSHaUnR-Iur5Z86SA_RlJetVYW"};
const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const random = (n, from = LETTERS) => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => from[x % from.length]).join("");
export const newCode = () => random(6), newId = () => random(12);
export const cleanCode = s => String(s || "").toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, "").slice(0, 6);

/** The line itself: join, say, hear. It comes back by itself after a cut. */
class Line {
  constructor(code, hear, state) { this.topic = "realtime:sigma-showdown-" + code; this.hear = hear; this.state = state; this.ref = 0; this.open(); }
  open() {
    if (this.closed) return;
    const ws = this.ws = new WebSocket(`${API.url}?apikey=${API.key}&vsn=1.0.0`);
    ws.onopen = () => { this.push(this.topic, "phx_join", {config: {broadcast: {ack: false, self: false}, presence: {key: "", enabled: false}, private: false}}); this.beat = setInterval(() => this.push("phoenix", "heartbeat", {}), 25000); };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.topic === this.topic && m.event === "phx_reply" && !this.joined) { this.joined = m.payload.status === "ok"; if (this.joined) { this.tries = 0; this.state("open"); (this.later || []).splice(0).forEach(x => this.say(...x)); } else { this.state("refused"); this.close(); } }
      if (m.topic === this.topic && m.event === "broadcast" && m.payload) this.hear(m.payload.event, m.payload.payload || {});
      if (m.topic === this.topic && (m.event === "phx_error" || m.event === "phx_close")) ws.close();
    };
    ws.onclose = () => { clearInterval(this.beat); const was = this.joined; this.joined = false; if (this.closed) return; if (was) this.state("cut"); this.tries = (this.tries || 0) + 1; if (this.tries > 8) return this.state("lost"); setTimeout(() => this.open(), Math.min(15000, 700 * 2 ** this.tries)); };
  }
  push(topic, event, payload) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify({topic, event, payload, ref: String(++this.ref), join_ref: "1"})); }
  say(event, payload) { if (!this.joined) { (this.later ||= []).push([event, payload]); return; } this.push(this.topic, "broadcast", {type: "broadcast", event, payload}); }
  close() { this.closed = true; clearInterval(this.beat); try { this.push(this.topic, "phx_leave", {}); this.ws.close(); } catch (e) { /* gone already */ } }
}

const QUIET = 32000;                                                    // no sign of the friend for so long = away
/** The host's side. o = {code, hello(), format, name, version, on: {friend(name, team), choice(text), state(s), away(b)}} */
export class Host {
  constructor(o) {
    Object.assign(this, o); this.sent = []; this.friend = null; this.seen = 0;
    this.line = new Line(o.code, (e, p) => this.hear(e, p), s => o.on.state(s));
    this.tick = setInterval(() => { this.say("here", {}); if (this.friend) this.on.away(Date.now() - this.seen > QUIET); }, 12000);
  }
  say(e, p) { this.line.say("h-" + e, {...p, to: this.friend}); }
  hear(e, p) {
    if (!e.startsWith("g-")) return;
    if (e === "g-hello") { this.line.say("h-room", {to: p.id, format: this.format, name: this.name, face: this.face, version: this.version, full: !!this.friend && this.friend !== p.id, on: this.sent.length > 0 && this.friend === p.id}); if (this.friend === p.id && this.sent.length) this.again(); return; }
    if (e === "g-team" && !this.friend) { this.seen = Date.now(); this.maybe = p.id; if (this.on.friend(String(p.name || ""), p.team, String(p.face || ""))) this.friend = p.id; return; }
    if (p.id !== this.friend) return;
    this.seen = Date.now(); this.on.away(false);
    if (e === "g-choice" && p.n === this.sent.length) this.on.choice(String(p.text || "").slice(0, 60));
    if (e === "g-undo") this.on.undo(); if (e === "g-giveup") this.on.giveup(); if (e === "g-again") this.again(); if (e === "g-rematch") this.on.rematch(); if (e === "g-chat") this.on.chat(String(p.text || "").slice(0, 200));
  }
  refuse(problems) { this.line.say("h-refused", {to: this.maybe, problems}); this.friend = null; }
  /** What the friend may see of a turn, numbered, so that a lost message is noticed. */
  update(u) { if (u.all) this.sent = []; this.sent.push(u); this.say("update", {n: this.sent.length, u}); }
  again() {                                                             // everything from the start, in pieces the line can carry
    const lines = this.sent.flatMap(u => u.lines), last = this.sent[this.sent.length - 1]; if (!last) return;
    for (let i = 0; i < lines.length || !i; i += 500) this.say("whole", {part: i / 500, of: Math.max(1, Math.ceil(lines.length / 500)), n: this.sent.length, lines: lines.slice(i, i + 500), u: {...last, lines: [], all: true}});
  }
  answer(kind, text) { this.say(kind, {text}); }
  chat(text) { this.say("chat", {text}); }
  close() { clearInterval(this.tick); this.say("bye", {}); setTimeout(() => this.line.close(), 300); }
}
/** The guest's side. on = {room(r), refused(problems), update(u), error(text), undone(), state(s), away(b), rematch(), bye()} */
export class Guest {
  constructor(o) {
    Object.assign(this, o); this.id = sessionStorage.getItem("sigma-showdown-guest") || newId(); try { sessionStorage.setItem("sigma-showdown-guest", this.id); } catch (e) { /* none */ }
    this.n = 0; this.seen = 0; this.parts = [];
    this.line = new Line(o.code, (e, p) => this.hear(e, p), s => { if (s === "open") this.hello(); o.on.state(s); });
    this.tick = setInterval(() => { if (!this.known) return this.hello(); this.say("here", {}); this.on.away(Date.now() - this.seen > QUIET); if (this.open && Date.now() - this.open.at > 5000) { this.open.at = Date.now(); this.say("choice", {n: this.n, text: this.open.text}); } }, 6000);
  }
  say(e, p) { this.line.say("g-" + e, {...p, id: this.id}); }
  hello() { this.say("hello", {}); }
  hear(e, p) {
    if (!e.startsWith("h-") || (p.to && p.to !== this.id)) return;
    this.seen = Date.now(); this.on.away(false);
    if (e === "h-room") { this.known = true; this.on.room(p); }
    if (e === "h-refused") this.on.refused(p.problems || []);
    if (e === "h-update") { if (p.u.all) this.n = 0; if (p.n > this.n + 1) return this.say("again", {}); if (p.n <= this.n) return; this.n = p.n; this.open = null; this.on.update(p.u); }
    if (e === "h-whole") { this.parts[p.part] = p.lines; if (this.parts.filter(Boolean).length === p.of) { const lines = this.parts.flat(); this.parts = []; this.n = p.n; this.open = null; this.on.update({...p.u, lines}); } }
    if (e === "h-error") { this.open = null; this.on.error(p.text); } if (e === "h-undone") { this.open = null; this.on.undone(); } if (e === "h-got" && this.open) { this.open.at = Infinity; this.on.got(); }
    if (e === "h-rematch") this.on.rematch(); if (e === "h-chat") this.on.chat(String(p.text || "").slice(0, 200)); if (e === "h-bye") this.on.bye();
  }
  join(name, team, face) { this.say("team", {name, team, face}); }
  chat(text) { this.say("chat", {text}); }
  choose(text) { this.open = {text, at: Date.now()}; this.say("choice", {n: this.n, text}); }
  close() { clearInterval(this.tick); this.line.close(); }
}
