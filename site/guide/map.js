// The map of the walkthrough: a plain drawing of every place in the game, made here from a grid of letters (data/world.json), one letter per step you can take.
// Nothing of the game's own pictures is used. The drawing is sharp at every size and follows day and night.
const WALK = new Set("apgGsik^v<>"), WET = new Set("woV");
const NAMES = {void: " ", floor: "a", path: "p", sand: "s", grass: "g", deep: "G", water: "w", far: "o", fall: "V", tree: "t", rock: "c", thing: "n", house: "b", desk: "f", ice: "i", climb: "k", ledge: "^v<>"};
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function rows(m) {                       // "3a2b" -> "aaabb", once
  return m.r ||= m.g.map(s => { let o = "", n = ""; for (const c of s) { if (c >= "0" && c <= "9") n += c; else { o += n ? c.repeat(+n) : c; n = ""; } } return o.padEnd(m.w, " "); });
}
export const walkable = (m, x, y) => WALK.has(rows(m)[y]?.[x]);

// The shortest way on foot inside one map: no water, no jumping up a ledge. null = you need a door, a boat or a move.
export function path(m, from, to, avoid = new Set(), limit = 60000) {
  const R = rows(m), W = m.w, H = m.h, id = (x, y) => y * W + x, goal = id(to[0], to[1]), start = id(from[0], from[1]); if (start === goal) return [from];
  const prev = new Int32Array(W * H).fill(-1); prev[start] = start; let q = [start], n = 0;
  const near = new Set([goal]); if (!WALK.has(R[to[1]]?.[to[0]]) || avoid.has(goal)) for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0], [0, 2], [2, 0], [-2, 0]]) near.add(id(to[0] + dx, to[1] + dy));       // somebody behind a desk: stand in front of it
  while (q.length && n < limit) {
    const next = [];
    for (const c of q) {
      const x = c % W, y = (c - x) / W; n++;
      for (const [dx, dy, l] of [[0, -1, "^"], [0, 1, "v"], [-1, 0, "<"], [1, 0, ">"]]) {
        const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= W || v >= H) continue; const k = id(u, v); if (prev[k] >= 0) continue; const t = R[v][u];
        if (near.has(k)) { prev[k] = c; const o = []; let z = k; while (z !== start) { o.push([z % W, (z - z % W) / W]); z = prev[z]; } o.push(from); return o.reverse(); }
        if (!WALK.has(t) || avoid.has(k) || ("^v<>".includes(t) && t !== l)) continue; prev[k] = c; next.push(k);
      }
    }
    q = next;
  }
  return null;
}

export class TechMap {
  constructor(host, world, {zone, tap} = {}) {
    this.host = host; this.world = world; this.onzone = zone; this.ontap = tap; this.m = null; this.cx = this.cy = 0; this.s = 16; this.list = []; this.line = null; this.last = null;
    this.cv = document.createElement("canvas"); this.pins = document.createElement("div"); this.pins.className = "pins"; host.append(this.cv, this.pins); host.tabIndex = 0; host.setAttribute("role", "application"); host.setAttribute("aria-label", "Map. Move with the arrow keys, plus and minus to zoom.");
    this.eye = new ResizeObserver(() => this.size()); this.eye.observe(host); this.hands(); this.colours();
    this.dark = matchMedia("(prefers-color-scheme: dark)"); this.dark.addEventListener("change", this.repaint = () => { this.colours(); this.ask(); }); this.look = new MutationObserver(this.repaint); this.look.observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
  }
  close() { this.eye.disconnect(); this.look.disconnect(); this.dark.removeEventListener("change", this.repaint); cancelAnimationFrame(this.fly); }
  colours() { const c = getComputedStyle(this.host), v = n => c.getPropertyValue("--m-" + n).trim(); this.c = Object.fromEntries(["void", "floor", "path", "sand", "grass", "deep", "water", "far", "fall", "tree", "rock", "thing", "house", "desk", "ice", "climb", "ledge", "edge", "wall", "blade", "wave", "leaf", "route", "label", "halo"].map(n => [n, v(n)])); this.pat = {}; this.small = {}; }
  get grid() { return this.world.maps[this.m]; }
  size() { const r = this.host.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); if (!r.width) return; this.W = r.width; this.H = r.height; this.d = d; this.cv.width = Math.round(r.width * d); this.cv.height = Math.round(r.height * d); this.cv.style.width = r.width + "px"; this.cv.style.height = r.height + "px"; if (this.wait) { const w = this.wait; this.wait = null; this.go(...w); } this.ask(); }
  limits() { const g = this.grid; if (!g || !this.W) return [2, 40]; return [Math.max(.6, Math.min(12, Math.min(this.W / g.w, this.H / g.h) * .8)), 44]; }
  // where to look: map number, middle, size of one step in px
  go(m, x, y, s, slow) {
    if (!this.W) { this.wait = [m, x, y, s, slow]; return; }
    cancelAnimationFrame(this.fly); const other = String(m) !== String(this.m); this.m = m; const [a, b] = this.limits(); s = Math.max(a, Math.min(b, s || this.s));
    if (other || !slow || calm()) { this.cx = x; this.cy = y; this.s = s; this.ask(); this.tell(); return; }
    const x0 = this.cx, y0 = this.cy, s0 = this.s, far = Math.hypot(x - x0, y - y0), dip = Math.min(1, far * Math.min(s, s0) / Math.max(this.W, this.H) / 2.5), t0 = performance.now(), T = 260 + 420 * Math.min(1, dip);
    const step = t => { const k = Math.min(1, (t - t0) / T), e = k < .5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2; this.cx = x0 + (x - x0) * e; this.cy = y0 + (y - y0) * e; this.s = Math.exp(Math.log(s0) + (Math.log(s) - Math.log(s0)) * e) * (1 - .45 * dip * Math.sin(Math.PI * k)); this.ask(); if (k < 1) this.fly = requestAnimationFrame(step); else this.tell(); }; this.fly = requestAnimationFrame(step);
  }
  fit(m, pts, slow, most = 26, pad = 90) {
    if (!this.W) { this.late = [m, pts, slow, most, pad]; const w = this.W; setTimeout(() => { if (this.late) this.fit(...this.late); }, 60); return; } this.late = null;
    const X = pts.map(p => p[0]), Y = pts.map(p => p[1]), a = Math.min(...X), b = Math.max(...X), c = Math.min(...Y), d = Math.max(...Y), g = this.world.maps[m], w = Math.min(this.W / (b - a + 1 + pad / 13), (this.H - 60) / (d - c + 1 + pad / 13));
    const whole = Math.min(this.W / g.w, this.H / g.h); let s = Math.min(most, w); if (whole > s) s = Math.min(whole * .92, 34);
    let x = (a + b + 1) / 2, y = (c + d + 1) / 2; if (g.w * s < this.W) x = g.w / 2; if (g.h * s < this.H) y = g.h / 2; this.go(m, x, y, s, slow);
  }
  zoom(k, px = this.W / 2, py = this.H / 2) { cancelAnimationFrame(this.fly); const [a, b] = this.limits(), s = Math.max(a, Math.min(b, this.s * k)), x = this.cx + (px - this.W / 2) / this.s, y = this.cy + (py - this.H / 2) / this.s; this.s = s; this.cx = x - (px - this.W / 2) / s; this.cy = y - (py - this.H / 2) / s; this.keep(); this.ask(); this.tell(); }
  keep() { const g = this.grid; this.cx = Math.max(0, Math.min(g.w, this.cx)); this.cy = Math.max(0, Math.min(g.h, this.cy)); }
  at(px, py) { return [Math.floor(this.cx + (px - this.W / 2) / this.s), Math.floor(this.cy + (py - this.H / 2) / this.s)]; }
  zoneAt(x, y) { const g = this.grid; if (!g.z) return null; const z = g.z[Math.floor(y / 32) * g.cw + Math.floor(x / 32)]; return z && this.world.zones[z] ? z : null; }
  tell() { clearTimeout(this.said); this.said = setTimeout(() => { if (this.m == null) return; const z = this.zoneAt(this.cx, this.cy); if (this.grid.z && z && z !== this.last) { this.last = z; this.onzone?.(z); } }, 160); }
  hands() {
    const h = this.host, P = new Map(); let moved = 0, d0 = 0, lastTap = 0;
    const spot = e => { const r = h.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    h.addEventListener("pointerdown", e => { if (e.target.closest(".pin") || e.button) return; P.set(e.pointerId, spot(e)); moved = 0; cancelAnimationFrame(this.fly); if (P.size === 2) { const [a, b] = [...P.values()]; d0 = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    h.addEventListener("pointermove", e => {
      if (!P.has(e.pointerId)) return; const p = spot(e), q = P.get(e.pointerId); if (!this.grid) return;
      if (P.size === 1) { const dx = p[0] - q[0], dy = p[1] - q[1]; moved += Math.abs(dx) + Math.abs(dy); if (moved > 4) { h.setPointerCapture?.(e.pointerId); h.classList.add("drag"); this.cx -= dx / this.s; this.cy -= dy / this.s; this.keep(); this.ask(); } }
      P.set(e.pointerId, p); if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d0 && d) this.zoom(d / d0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); d0 = d; moved = 99; }
    });
    const up = e => { if (!P.has(e.pointerId)) return; const p = P.get(e.pointerId); P.delete(e.pointerId); h.classList.remove("drag"); if (!P.size && moved <= 4 && e.type === "pointerup") { const now = performance.now(); if (now - lastTap < 280) { this.zoom(1.7, ...p); lastTap = 0; } else { lastTap = now; this.ontap?.(...this.at(...p)); } } this.tell(); };
    h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    h.addEventListener("wheel", e => { if (!this.grid) return; e.preventDefault(); this.zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * (e.ctrlKey ? .012 : .0045)), ...spot(e)); }, {passive: false});
    h.addEventListener("keydown", e => { if (e.target !== h || !this.grid) return; const k = {ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3]}[e.key]; if (k) { this.cx += k[0]; this.cy += k[1]; this.keep(); this.ask(); this.tell(); } else if (e.key === "+" || e.key === "=") this.zoom(1.25); else if (e.key === "-") this.zoom(.8); else return; e.preventDefault(); });
  }
  // pins: [{x, y, el, min, w}], the elements are made by the page
  put(list) { this.list = list; this.pins.replaceChildren(...list.map(p => p.el)); this.ask(); }
  route(line) { this.line = line; this.ask(); }
  ask() { if (!this.on) { this.on = true; requestAnimationFrame(() => { this.on = false; this.draw(); }); } }
  pattern(kind, s) {
    const k = kind + s; if (this.pat[k]) return this.pat[k]; const c = document.createElement("canvas"), n = Math.max(4, Math.round(s * this.d)) * (kind === "wave" ? 2 : 1); c.width = c.height = n; const g = c.getContext("2d"), u = n / 16; g.lineCap = "round";
    if (kind === "blade") { g.strokeStyle = this.c.blade; g.lineWidth = Math.max(1, u * 1.3); for (const [x, y] of [[4, 11], [11, 7]]) { g.beginPath(); g.moveTo((x - 2) * u, (y - 3) * u); g.lineTo(x * u, y * u); g.lineTo((x + 2) * u, (y - 3) * u); g.stroke(); } }
    if (kind === "wave") { g.strokeStyle = this.c.wave; g.lineWidth = Math.max(1, u * .7); for (const [x, y] of [[2, 4], [9, 11]]) { g.beginPath(); g.moveTo(x * u, y * u); g.quadraticCurveTo((x + 1.3) * u, (y - 1.2) * u, (x + 2.5) * u, y * u); g.quadraticCurveTo((x + 3.7) * u, (y + 1.2) * u, (x + 5) * u, y * u); g.stroke(); } }
    if (kind === "leaf") { g.fillStyle = this.c.leaf; g.beginPath(); g.arc(8 * u, 8 * u, 2.6 * u, 0, 7); g.fill(); }
    return this.pat[k] = c;
  }
  world2() {                                     // the whole world, 2 px a step, for the far view
    if (this.small.c) return this.small.c; const g = this.grid, R = rows(g), c = document.createElement("canvas"); c.width = g.w * 2; c.height = g.h * 2; const x = c.getContext("2d"), of = {}; for (const [n, l] of Object.entries(NAMES)) for (const q of l) of[q] = this.c[n];
    for (let y = 0; y < g.h; y++) { let a = 0; while (a < g.w) { const t = R[y][a]; let b = a + 1; while (b < g.w && R[y][b] === t) b++; if (t !== " ") { x.fillStyle = of[t]; x.fillRect(a * 2, y * 2, (b - a) * 2, 2); } a = b; } } return this.small.c = c;
  }
  draw() {
    const g = this.grid; if (!g || !this.W) return; const c = this.cv.getContext("2d"), d = this.d, s = this.s, ox = Math.round((this.W / 2 - this.cx * s) * d) / d, oy = Math.round((this.H / 2 - this.cy * s) * d) / d, C = this.c;
    c.setTransform(d, 0, 0, d, 0, 0); c.fillStyle = C.void; c.fillRect(0, 0, this.W, this.H);
    const x0 = Math.max(0, Math.floor(-ox / s)), y0 = Math.max(0, Math.floor(-oy / s)), x1 = Math.min(g.w, Math.ceil((this.W - ox) / s)), y1 = Math.min(g.h, Math.ceil((this.H - oy) / s)), R = rows(g);
    if (s < 3.4 && g.z) { c.imageSmoothingEnabled = true; c.drawImage(this.world2(), ox, oy, g.w * s, g.h * s); }
    else {
      const run = {}, of = {}; for (const [n, l] of Object.entries(NAMES)) for (const q of l) of[q] = n; const px = v => ox + v * s, py = v => oy + v * s;
      for (let y = y0; y < y1; y++) { let a = x0; const r = R[y]; while (a < x1) { const t = r[a]; let b = a + 1; while (b < x1 && r[b] === t) b++; if (t !== " ") (run[of[t]] ||= []).push(a, y, b - a); a = b; } }
      for (const [n, l] of Object.entries(run)) { c.fillStyle = C[n]; for (let i = 0; i < l.length; i += 3) c.fillRect(px(l[i]) - .25, py(l[i + 1]) - .25, l[i + 2] * s + .5, s + .5); }
      if (s >= 9) for (const [n, k] of [["grass", "blade"], ["deep", "blade"], ["water", "wave"], ["tree", "leaf"]]) { const l = run[n]; if (!l) continue; const z = Math.round(s), p = c.createPattern(this.pattern(k, z), "repeat"), f = s * (k === "wave" ? 2 : 1) / this.pattern(k, z).width; p.setTransform(new DOMMatrix([f, 0, 0, f, ox, oy])); c.fillStyle = p; for (let i = 0; i < l.length; i += 3) c.fillRect(px(l[i]), py(l[i + 1]), l[i + 2] * s, s); }
      // thin lines: round what you can walk on, brighter round houses
      const lines = (is, colour, w) => { c.beginPath(); for (let y = y0; y <= y1; y++) { const r = R[y] || "", q = R[y - 1] || ""; let a = -1; for (let x = x0; x <= x1; x++) { const e = x < x1 && is(r[x], x, y) !== is(q[x], x, y - 1); if (e && a < 0) a = x; if (!e && a >= 0) { c.moveTo(px(a), py(y)); c.lineTo(px(x), py(y)); a = -1; } } } for (let x = x0; x <= x1; x++) { let a = -1; for (let y = y0; y <= y1; y++) { const r = R[y] || "", e = y < y1 && is(r[x], x, y) !== is(r[x - 1], x - 1, y); if (e && a < 0) a = y; if (!e && a >= 0) { c.moveTo(px(x), py(a)); c.lineTo(px(x), py(y)); a = -1; } } } c.strokeStyle = colour; c.lineWidth = w; c.stroke(); };
      if (s >= 4) { lines(t => WALK.has(t), C.edge, s > 12 ? 1.5 : 1); lines(t => t === "b" || t === "f", C.wall, s > 12 ? 2 : 1.2); }
      if (s >= 9 && run.ledge) { c.strokeStyle = C.wall; c.lineWidth = 1.5; c.beginPath(); for (let i = 0; i < run.ledge.length; i += 3) for (let k = 0; k < run.ledge[i + 2]; k++) { const x = run.ledge[i] + k, y = run.ledge[i + 1], t = R[y][x], [a, b] = {"^": [0, -1], v: [0, 1], "<": [-1, 0], ">": [1, 0]}[t], mx = px(x + .5), my = py(y + .5), u = s * .2; c.moveTo(mx - a * u - b * u, my - b * u - a * u); c.lineTo(mx + a * u, my + b * u); c.lineTo(mx - a * u + b * u, my - b * u + a * u); } c.stroke(); }
    }
    if (this.line?.length > 1) { const L = this.line; c.lineJoin = c.lineCap = "round"; const go = () => { c.beginPath(); L.forEach((p, i) => c[i ? "lineTo" : "moveTo"](ox + (p[0] + .5) * s, oy + (p[1] + .5) * s)); c.stroke(); }; c.strokeStyle = C.halo; c.lineWidth = Math.max(5, Math.min(9, s * .42)); go(); c.strokeStyle = C.route; c.lineWidth = Math.max(2.5, Math.min(5, s * .22)); c.setLineDash([Math.max(5, s * .5), Math.max(5, s * .42)]); go(); c.setLineDash([]); }
    if (g.z && s < 9) this.labels(c, ox, oy, s);
    for (const p of this.list) { const x = ox + (p.x + (p.w || 1) / 2) * s, y = oy + (p.y + .5) * s, off = s < (p.min || 0) || x < -60 || y < -60 || x > this.W + 60 || y > this.H + 60; if (p.off !== off) { p.el.hidden = off; p.off = off; } if (!off) p.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; }
    this.host.style.setProperty("--s", Math.max(.72, Math.min(1.15, s / 18)).toFixed(2));
  }
  labels(c, ox, oy, s) {
    if (!this.names) { this.names = []; for (const [z, v] of Object.entries(this.world.zones)) if (v.m === 0 && v.c?.length) { const g = this.grid, X = v.c.map(k => k % g.cw), Y = v.c.map(k => Math.floor(k / g.cw)); this.names.push({t: v.n, x: (X.reduce((a, b) => a + b, 0) / X.length + .5) * 32, y: (Y.reduce((a, b) => a + b, 0) / Y.length + .5) * 32, town: !/^Route \d/.test(v.n)}); } }
    c.textAlign = "center"; c.textBaseline = "middle"; const used = [];
    for (const n of [...this.names].sort((a, b) => b.town - a.town)) { if (!n.town && s < 1.7) continue; const x = ox + n.x * s, y = oy + n.y * s; if (x < -80 || y < -20 || x > this.W + 80 || y > this.H + 20) continue; c.font = (n.town ? 14 : 12) + "px DotGothic16, monospace"; const w = c.measureText(n.t).width + 12, r = [x - w / 2, y - 9, w, 18]; if (used.some(u => u[0] < r[0] + r[2] && u[0] + u[2] > r[0] && u[1] < r[1] + r[3] && u[1] + u[3] > r[1])) continue; used.push(r); c.fillStyle = this.c.halo; c.fillRect(...r); c.fillStyle = this.c.label; c.fillText(n.t, x, y + .5); }
  }
}
