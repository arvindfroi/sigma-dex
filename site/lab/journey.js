// The journey: hours of play along the bottom, one line for each player. A dot is a save somebody gave; what lies between is filled in by Claude, as a straight line.
import {fmt, hoursText} from './facts.js';
export const KINDS = [['Badges', 1, 'badge'], ['Caught', 2, 'species', 'species'], ['Steps', 3, 'step'], ['Trainer battles', 4, 'Trainer battle'], ['Medal points', 6, 'point']];
// where somebody was at minute t: {v, sure} or null when they have not come that far
export function at(points, t, k) {
  const all = points[0][0] > 0 ? [[0, 0, 0, 0, 0, 0, 0], ...points] : points, i = all.findIndex(p => p[0] >= t);
  if (i < 0) return null; const b = all[i]; if (b[0] === t || i === 0) return {v: b[k], sure: true};
  const a = all[i - 1], v = a[k] + (b[k] - a[k]) * (t - a[0]) / (b[0] - a[0]); return {v, sure: a[k] === b[k]};
}
const NS = 'http://www.w3.org/2000/svg', el = (tag, o = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(o)) e.setAttribute(k, v); e.append(...kids); return e; };
const step = max => [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000].find(s => max / s <= 5) || max / 4;

export function journey(h, people, nameOf, iconOf) {      // h: the page's element maker; people: lab_summary's journeys
  const last = p => p.points.at(-1), end = Math.max(...people.map(p => last(p)[0])), mine = people.find(p => p.me) || null; let kind = KINDS[0], t = mine ? last(mine)[0] : Math.min(...people.map(p => last(p)[0]));
  const plot = h('div', {class: 'plot'}), list = h('ol', {class: 'then'}), when = h('b'), slide = h('input', {type: 'range', min: 0, max: end, step: 1, value: t, 'aria-label': 'Hours of play', oninput: () => { t = +slide.value; move(); }});
  const tabs = h('div', {class: 'tabs'}); let line = null, dots = null, X = null, Y = null, W = 0;
  const words = r => { const n = kind[1] === 1 ? Math.floor(r.v + 1e-9) : Math.round(r.v); return `${r.sure ? '' : 'about '}${fmt.n0(n)} ${n === 1 ? kind[2] : kind[3] || kind[2] + 's'}`; };
  function move() {
    when.textContent = `After ${hoursText(t)}`; slide.setAttribute('aria-valuetext', hoursText(t)); const k = kind[1], now = people.map(p => ({p, r: at(p.points, t, k)}));
    list.replaceChildren(...now.sort((a, b) => (b.r ? b.r.v : -1) - (a.r ? a.r.v : -1)).map(({p, r}) => h('li', {class: [p.me && 'me', !r && 'off'].filter(Boolean).join(' ') || null}, iconOf(p.starter), h('span', {}, nameOf(p)), h('em', {}, r ? words(r) : 'not there yet'))));
    if (!line) return; line.setAttribute('x1', X(t)); line.setAttribute('x2', X(t));
    dots.replaceChildren(...now.filter(x => x.r).sort((a, b) => !!a.p.me - !!b.p.me).map(({p, r}) => el('circle', {cx: X(t), cy: Y(r.v), r: 6, class: 'now' + (p.me ? ' me' : '')})));
  }
  function draw() {
    W = plot.clientWidth; if (!W) return; const k = kind[1], H = W < 520 ? 250 : 300, L = 52, R = 18, T = 46, B = 30, most = Math.max(1, ...people.map(p => Math.max(...p.points.map(q => q[k])))), s = step(most), top = Math.ceil(most / s) * s, hs = [1, 2, 5, 10, 20, 50, 100].find(x => end / 60 / x <= (W < 520 ? 5 : 9)) || 200;
    X = m => L + (W - L - R) * m / end; Y = v => H - B - (H - B - T) * v / top;
    const svg = el('svg', {width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${kind[0]} against hours of play, for ${people.length} players. The list below gives the numbers at the chosen time.`});
    for (let v = 0; v <= top + 1e-9; v += s) svg.append(el('line', {x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid'}), el('text', {x: L - 9, y: Y(v) + 5, 'text-anchor': 'end'}, fmt.n0(v)));
    for (let x = 0; x <= end / 60; x += hs) svg.append(el('text', {x: X(x * 60), y: H - 8, 'text-anchor': 'middle'}, x ? `${x} h` : '0'));
    const order = [...people].sort((a, b) => !!a.me - !!b.me), boxes = [];
    for (const p of order) {
      const c = p.me ? ' me' : '', q = p.points; if (q[0][0] > 0) svg.append(el('line', {x1: X(0), y1: Y(0), x2: X(q[0][0]), y2: Y(q[0][k]), class: 'path guess' + c}));
      if (q.length > 1) svg.append(el('polyline', {points: q.map(z => `${X(z[0])},${Y(z[k])}`).join(' '), class: 'path' + c})); for (const z of q) svg.append(el('circle', {cx: X(z[0]), cy: Y(z[k]), r: 4.5, class: 'dot' + c}));
    }
    for (const p of [...order].reverse()) {               // the names stand over the ends of the lines, or under them where they would collide
      const z = last(p), name = nameOf(p), w = name.length * 8 + 6, x = Math.min(Math.max(X(z[0]), L + w / 2), W - R - w / 2 + 14); const free = y => y >= 14 && !boxes.some(b => Math.abs(b.x - x) < (b.w + w) / 2 && Math.abs(b.y - y) < 16), y = Y(z[k]) + ([-12, -28, 22, 38, -44, 54, 70].find(d => free(Y(z[k]) + d)) ?? -12);
      boxes.push({x, y, w}); svg.append(el('text', {x, y, 'text-anchor': 'middle', class: 'who' + (p.me ? ' me' : '')}, name));
    }
    line = el('line', {y1: T - 14, y2: H - B, class: 'cursor'}); dots = el('g'); svg.append(line, dots); slide.style.marginLeft = `${L - 11}px`; slide.style.width = `${W - L - R + 22}px`;
    const pull = e => { const b = svg.getBoundingClientRect(); t = Math.round(Math.min(1, Math.max(0, (e.clientX - b.left - L) / (W - L - R))) * end); slide.value = t; move(); };
    svg.addEventListener('pointerdown', e => { pull(e); if (e.pointerType === 'mouse') svg.setPointerCapture(e.pointerId); }); svg.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) pull(e); });
    plot.replaceChildren(svg); move();
  }
  const show = q => { kind = q; tabs.replaceChildren(...KINDS.map(x => h('button', {'aria-pressed': String(x === q), onclick: () => show(x)}, x[0]))); draw(); move(); };
  show(kind); new ResizeObserver(() => { if (plot.clientWidth !== W) draw(); }).observe(plot);
  return h('div', {class: 'panel wide journey'}, h('h3', {}, 'The journey, hour for hour'), h('p', {class: 'small'}, 'A dot is a save that somebody gave me. The rest I have filled in. An older save fills in more.'), tabs, plot, slide, h('div', {class: 'readout'}, when, list));
}
