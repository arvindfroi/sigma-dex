// The living room of the lab: a small pixel world on one canvas. Claude and the player's team walk about in it; the things on the wall are doors to the page.
const W = 640, H = 176, WALL = 62, TUBE = {x: 284, y: 40, cx: 320, foot: 125};
const CLAUDE = {up: [0, 9, 8], down: [11, 13, 12], left: [1, 3, 2], right: [4, 5, 6]};      // frames of the game's 16-frame figure: standing, step, step
const COLUMN = {up: 0, down: 1, left: 2, right: 3};                                              // a Pokemon's sheet: 4 directions, 2 steps
const BLOCKED = [[276, 98, 364, 146], [112, 100, 200, 140], [414, 138, 456, 162], [400, 92, 428, 112], [512, 88, 540, 122]];
export const DOORS = {people: [140, 12, 62, 34, 'People you beat'], medals: [392, 10, 58, 52, 'Medals'], shelf: [464, 12, 66, 50, 'The shelf'], notes: [280, 6, 80, 44, 'My notes'], everyone: [544, 8, 64, 56, 'Everybody'], team: [454, 110, 72, 34, 'Your team']};
const pick = a => a[Math.floor(Math.random() * a.length)], clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const loaded = new Map();
export function picture(src) {
  if (!loaded.has(src)) loaded.set(src, new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => { loaded.delete(src); no(new Error(src)); }; im.src = src; }));
  return loaded.get(src);
}

export function world(canvas, {onDoor, onClaude, onMon}) {
  const ctx = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let pics = {}, view = {x: 0, w: W, scale: 3}, folk = [], sparks = [], scan = null, screen = {mode: 'idle', text: ''}, t0 = performance.now(), hover = null, running = true;
  const claude = {who: 'claude', x: 372, y: 128, dir: 'down', goal: null, rest: 1.5, emote: null, speed: 34};
  Promise.all(['room', 'tube', 'claude-overworld'].map(n => picture(`img/${n}.png`))).then(([room, tube, me]) => { pics = {room, tube, me}; });

  function fit() {
    const w = canvas.parentElement.clientWidth, dpr = window.devicePixelRatio || 1, scale = w <= 700 ? 2 : w < 1500 ? 3 : Math.ceil(w / W * 1.0001) || 3;
    view = {w: Math.min(W, Math.ceil(w / scale)), scale, x: 0}; view.x = clamp(Math.round(TUBE.cx - view.w / 2), 0, W - view.w);
    const k = Math.max(1, Math.round(scale * dpr)); canvas.width = view.w * k; canvas.height = H * k; canvas.dataset.k = k;
    canvas.style.width = view.w * scale + 'px'; canvas.style.height = H * scale + 'px';
    const b = document.body.style; b.setProperty('--t', 16 * scale + 'px'); b.setProperty('--x', Math.round((w - view.w * scale) / 2) - view.x * scale + 'px'); b.setProperty('--y', WALL * scale + 'px');      // the page's floor goes on where the room's ends
  }
  new ResizeObserver(fit).observe(canvas.parentElement); fit();

  const free = (x, y) => x > view.x + 14 && x < view.x + view.w - 14 && y > 84 && y < H - 22 && !BLOCKED.some(([a, b, c, d]) => x > a && x < c && y > b && y < d);
  function somewhere(near) { for (let i = 0; i < 40; i++) { const x = near ? near.x + (Math.random() - .5) * 120 : view.x + Math.random() * view.w, y = 84 + Math.random() * (H - 108); if (free(x, y)) return {x, y}; } return {x: clamp(380, view.x + 16, view.x + view.w - 16), y: 134}; }
  function walk(f, dt) {                               // straight lines and corners, like the game; a blocked step picks a new goal
    f.moving = false;
    if (f.hop > 0) f.hop = Math.max(0, f.hop - dt);
    if (f.emote && (f.emote.left -= dt) <= 0) f.emote = null;
    if (f.inTube || still) return;
    if (!f.goal) { f.rest -= dt; if (f.rest <= 0) { f.goal = somewhere(Math.random() < .6 ? f : null); f.rest = 1 + Math.random() * 4; f.sideFirst = Math.random() < .5; } return; }
    const dx = f.goal.x - f.x, dy = f.goal.y - f.y, step = f.speed * dt, side = Math.abs(dx) > 1 && (f.sideFirst || Math.abs(dy) <= 1);
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) { f.goal.done?.(); f.goal = null; return; }
    const nx = side ? f.x + Math.sign(dx) * Math.min(step, Math.abs(dx)) : f.x, ny = side ? f.y : f.y + Math.sign(dy) * Math.min(step, Math.abs(dy));
    f.dir = side ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'); f.moving = true;
    if (!f.goal.force && !free(nx, ny) && free(f.x, f.y)) { if (!f.turned) { f.turned = true; f.sideFirst = !f.sideFirst; } else { f.goal = null; f.turned = false; } return; }
    f.x = nx; f.y = ny; f.trip = (f.trip || 0) + step;
  }
  function drawFigure(f, now) {
    const y = Math.round(f.y - (f.hop > 0 ? Math.abs(Math.sin(f.hop * 10)) * 7 : 0)), x = Math.round(f.x);
    ctx.fillStyle = 'rgba(20,40,60,.25)'; ctx.beginPath(); ctx.ellipse(x, Math.round(f.y) + 1, 9, 3, 0, 0, 7); ctx.fill();
    if (f.who === 'claude') { const c = CLAUDE[f.dir], n = f.moving ? c[1 + Math.floor((f.trip || 0) / 7) % 2] : c[0]; ctx.drawImage(pics.me, n * 32, 0, 32, 32, x - 16, y - 30, 32, 32); }
    else if (f.im) { const step = Math.floor(now / (f.moving ? 160 : 420) + f.phase) % 2; ctx.drawImage(f.im, COLUMN[f.dir] * 32, step * 32, 32, 32, x - 16, y - 30, 32, 32); }
    if (f.emote) bubble(x, y - 32, f.emote.kind);
  }
  function bubble(x, y, kind) {
    ctx.fillStyle = '#2b2238'; ctx.fillRect(x - 7, y - 13, 14, 12); ctx.fillRect(x - 1, y - 1, 3, 2); ctx.fillStyle = '#fffaf0'; ctx.fillRect(x - 6, y - 12, 12, 10);
    if (kind === '!') { ctx.fillStyle = '#d9483b'; ctx.fillRect(x - 1, y - 11, 2, 5); ctx.fillRect(x - 1, y - 5, 2, 2); }
    else if (kind === '♥') { ctx.fillStyle = '#e0507a'; [[-3, -10, 2, 3], [1, -10, 2, 3], [-3, -9, 6, 2], [-2, -7, 4, 1], [-1, -6, 2, 1]].forEach(q => ctx.fillRect(x + q[0], y + q[1], q[2], q[3])); }
    else if (kind === '…') { ctx.fillStyle = '#2b2238'; [-4, -1, 2].forEach(q => ctx.fillRect(x + q, y - 6, 2, 2)); }
    else { ctx.fillStyle = '#3f7fd0'; [[-1, -11, 3, 1], [1, -10, 1, 5], [-3, -6, 3, 2]].forEach(q => ctx.fillRect(x + q[0], y + q[1], q[2], q[3])); }      // a note
  }
  function sky(now) {
    const h = new Date().getHours() + new Date().getMinutes() / 60, night = h < 6.5 || h >= 21, eve = !night && (h >= 17.5 || h < 8.5);
    const g = ctx.createLinearGradient(0, 14, 0, 44); (night ? ['#0d1536', '#24406b'] : eve ? ['#5b4a86', '#f3a06b'] : ['#6fb7ea', '#d5f0fb']).forEach((c, i) => g.addColorStop(i, c)); ctx.fillStyle = g; ctx.fillRect(218, 12, 50, 34);
    if (night) {
      ctx.fillStyle = '#fff'; [[224, 18], [231, 23], [237, 17], [249, 20], [256, 16], [261, 24], [246, 27], [227, 30]].forEach(([x, y], i) => { if (still || Math.sin(now / 600 + i * 2) > -.6) ctx.fillRect(x, y, 1, 1); });
      for (let x = 220; x < 265; x++) { const y = 24 + Math.sin(x / 7 + now / 1700) * 4; ctx.fillStyle = `rgba(110,240,180,${.18 + .14 * Math.sin(x / 5 + now / 900)})`; ctx.fillRect(x, Math.round(y), 1, 9); }
    } else { ctx.fillStyle = eve ? '#ffd9a0' : '#fff'; const x = 218 + (now / 500) % 60; ctx.fillRect(Math.round(x) - 6, 20, 12, 3); ctx.fillRect(Math.round(x) - 3, 18, 6, 2); ctx.fillRect(Math.round(268 - (now / 800) % 60), 27, 9, 2); }
    ctx.fillStyle = night ? '#17203f' : eve ? '#4a3a66' : '#4a7a6a'; for (let x = 218; x < 268; x++) { const y = 40 - Math.round(4 + 3 * Math.sin(x / 6) + 2 * Math.sin(x / 2.7)); ctx.fillRect(x, y, 1, 48 - y); }
  }
  function monitor(now) {
    ctx.fillStyle = '#12283a'; ctx.fillRect(285, 11, 71, 33); ctx.fillStyle = 'rgba(111,208,224,.12)'; for (let y = 13; y < 43; y += 3) ctx.fillRect(286, y, 69, 1);
    ctx.fillStyle = scan ? '#ffdf5a' : '#6fd0e0'; const tick = now / (scan ? 40 : 130);
    if (screen.mode === 'bars') { const n = screen.bars.length, w = Math.floor(64 / n); screen.bars.forEach((v, i) => { const k = Math.max(1, Math.round(v * 24 * Math.min(1, (now - screen.at) / 900))); ctx.fillStyle = i % 2 ? '#6fd0e0' : '#e8762c'; ctx.fillRect(289 + i * w, 40 - k, w - 2, k); }); }
    else for (let x = 0; x < 66; x++) { const beat = (x + Math.floor(tick)) % 33, y = scan ? Math.sin((x + tick) / 3) * 9 : beat === 10 ? -9 : beat === 12 ? 6 : beat === 11 ? -3 : 0; ctx.fillRect(287 + x, Math.round(27 + y), 1, scan ? 2 : 1); }
  }
  function lamps(now) {
    for (let k = 0; k < 2; k++) for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const on = Math.sin(now / (300 + 90 * ((i * 3 + j * 5 + k) % 7)) + i * 7 + j * 3 + k) > (scan ? -.5 : .2); ctx.fillStyle = on ? ['#7df0a5', '#ffdf5a', '#ff8a5a'][(i + j) % 3] : '#4d5a78'; ctx.fillRect(544 + k * 34 + 17 + j * 3, 8 + 8 + i * 9, 2, 2); }
    const d = new Date(), hand = (a, l, c) => { ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(377.5, 23.5); ctx.lineTo(377.5 + Math.sin(a) * l, 23.5 - Math.cos(a) * l); ctx.stroke(); };
    hand((d.getHours() % 12 + d.getMinutes() / 60) * Math.PI / 6, 3.4, '#2b2238'); hand(d.getMinutes() * Math.PI / 30, 5.6, '#d9483b');
  }
  function tube(now) {
    if (scan) {
      const k = (now - scan.at) / scan.ms, y = 60 + (Math.sin(k * Math.PI * 5) + 1) * 30;
      ctx.fillStyle = 'rgba(255,223,90,.35)'; ctx.fillRect(296, Math.round(y) - 3, 48, 7); ctx.fillStyle = '#fff6cc'; ctx.fillRect(296, Math.round(y), 48, 1);
      const f = Math.round(Math.sin(now / 180) * 3) + 88; ctx.fillStyle = '#2b2238'; ctx.fillRect(309, f - 1, 22, 26); ctx.fillStyle = '#3f7fd0'; ctx.fillRect(310, f, 20, 24); ctx.fillStyle = '#e9eef2'; ctx.fillRect(313, f + 12, 14, 12); ctx.fillRect(315, f, 10, 7); ctx.fillStyle = '#2b2238'; ctx.fillRect(321, f + 1, 2, 5); ctx.fillStyle = '#8d9bab'; ctx.fillRect(315, f + 15, 10, 1); ctx.fillRect(315, f + 18, 10, 1);
      if (Math.random() < .5) sparks.push({x: 298 + Math.random() * 44, y: 128, vx: 0, vy: -30 - Math.random() * 40, c: pick(['#ffdf5a', '#6fd0e0', '#ffffff']), left: 1.4});
      if (k >= 1) { const done = scan.done; scan = null; done(); }
    } else if (!still) { ctx.fillStyle = 'rgba(255,255,255,.7)'; for (let i = 0; i < 5; i++) { const k = (now / 3200 + i / 5) % 1; ctx.fillRect(300 + (i * 17) % 40 + Math.round(Math.sin(k * 9 + i) * 2), Math.round(122 - k * 58), 2, 2); } }
    ctx.drawImage(pics.tube, TUBE.x, TUBE.y);
  }
  let last = performance.now();
  function frame(now) {
    if (!running) return; requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000); last = now; if (!pics.room || canvas.offsetParent === null) return;
    const k = +canvas.dataset.k; ctx.setTransform(k, 0, 0, k, -view.x * k, 0); ctx.imageSmoothingEnabled = false;
    sky(now); monitor(now); ctx.drawImage(pics.room, 0, 0); lamps(now);
    if (hover) { const [x, y, w, h] = DOORS[hover]; ctx.strokeStyle = '#ffdf5a'; ctx.lineWidth = 2; ctx.strokeRect(x - 1, y - 1, w + 2, h + 2); }
    const everyone = [claude, ...folk]; everyone.forEach(f => walk(f, dt)); let glass = false;
    for (const f of everyone.sort((a, b) => a.y - b.y)) { if (!glass && f.y > TUBE.foot) { tube(now); glass = true; } drawFigure(f, now); }
    if (!glass) tube(now);
    sparks = sparks.filter(p => (p.left -= dt) > 0); for (const p of sparks) { p.x += p.vx * dt; p.y += p.vy * dt; if (p.g) p.vy += p.g * dt; ctx.fillStyle = p.c; ctx.fillRect(Math.round(p.x), Math.round(p.y), 2, 2); }
  }
  requestAnimationFrame(frame);

  const at = e => { const r = canvas.getBoundingClientRect(); return {x: view.x + (e.clientX - r.left) / r.width * view.w, y: (e.clientY - r.top) / r.height * H}; };
  const figureAt = p => [...folk, claude].sort((a, b) => b.y - a.y).find(f => Math.abs(p.x - f.x) < 13 && p.y > f.y - 30 && p.y < f.y + 4), doorAt = p => Object.keys(DOORS).find(k => { const [x, y, w, h] = DOORS[k]; return p.x > x && p.x < x + w && p.y > y && p.y < y + h; });
  canvas.addEventListener('pointermove', e => { const p = at(e), f = figureAt(p); hover = f ? null : doorAt(p) || null; canvas.style.cursor = f || hover ? 'pointer' : 'default'; canvas.title = hover ? DOORS[hover][4] : f && f.name ? f.name : ''; });
  canvas.addEventListener('pointerleave', () => { hover = null; });
  canvas.addEventListener('click', e => {
    const p = at(e), f = figureAt(p), door = f ? null : doorAt(p);
    if (f) { f.hop = .6; f.dir = 'down'; f.goal = null; f.rest = 2.5; if (f === claude) onClaude(); else { f.emote = {kind: f.friend >= 60 ? '♥' : '…', left: 1.6}; onMon(f.mon); } }
    else if (door) onDoor(door);
    else if (free(p.x, p.y)) { claude.goal = p; claude.rest = 2; claude.sideFirst = Math.random() < .5; }
  });
  const go = (x, y, force) => still ? (Object.assign(claude, {x, y}), Promise.resolve()) : new Promise(ok => { claude.goal = {x, y, force, done: ok}; claude.speed = 80; claude.sideFirst = false; setTimeout(ok, 2500); }).then(() => { claude.speed = 34; claude.dir = 'down'; claude.rest = 3; });
  return {
    emote: (kind, left = 1.4) => { claude.emote = {kind, left}; claude.hop = kind === '!' ? .6 : 0; claude.dir = 'down'; claude.goal = null; claude.rest = 2; },
    async scan(ms = 2600) { await go(376, 132); claude.dir = 'left'; claude.rest = 9; await new Promise(done => { scan = {at: performance.now(), ms: still ? 500 : ms, done}; }); claude.rest = 2; },
    async team(mons) {                                 // one by one out of the scanner
      folk = [];
      for (const [i, m] of mons.entries()) {
        const im = await Promise.resolve(m.src).then(picture).catch(() => null); if (!im) continue;
        const f = {who: 'mon', mon: m.mon, name: m.name, friend: m.friend, im, x: TUBE.cx, y: 128, dir: 'down', goal: null, rest: 0, speed: 16 + Math.random() * 14, phase: Math.random() * 2, hop: .6};
        const spot = {x: clamp([236, 398, 262, 424, 208, 372][i], view.x + 18, view.x + view.w - 18), y: [150, 148, 98, 118, 118, 156][i]};
        if (still) Object.assign(f, spot); else f.goal = {...spot, force: true};
        folk.push(f); if (!still) { burst(TUBE.cx, 118, 10); await new Promise(ok => setTimeout(ok, 260)); }
      }
    },
    bars(bars) { screen = {mode: 'bars', bars, at: performance.now()}; }, burst,
    empty() { folk = []; screen = {mode: 'idle'}; },
  };
  function burst(x, y, n = 24) { if (still) return; for (let i = 0; i < n; i++) sparks.push({x, y, vx: (Math.random() - .5) * 130, vy: -40 - Math.random() * 90, g: 190, c: pick(['#ffdf5a', '#e8762c', '#6fd0e0', '#fffaf0', '#e0507a']), left: .7 + Math.random() * .6}); }
}
