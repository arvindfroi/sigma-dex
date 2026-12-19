// The Sigma league's vector model in the browser (19 Dec 2026, Arvind: "det den teambuilderen skal gjøre er å bygge lag ikke huske
// lag som har gjort det bra"). A plain-JavaScript copy of dex/sim/run/league_net.py (arch v1 / v1m / v1t): the weights come from
// league_model_<fmt>.bin + the manifest in league_sets.json (the game repo's dex/sim/run/site_model_export.py), and the builder
// below changes a team one slot at a time - any mon with any of its league sets, leading or not - and keeps what the model says
// wins most against the league's best teams. Works in a page, a Web Worker and node (for the check against PyTorch).
(function (root) {
  "use strict";
  const erf = x => {                       // Abramowitz-Stegun 7.1.26 (|error| < 1.5e-7)
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x));
  };
  const gelu = x => 0.5 * x * (1 + erf(x / Math.SQRT2));

  class Net {
    constructor(man, buf) {
      this.arch = man.arch; this.d = man.d; this.heads = man.heads; this.layers = man.layers;
      this.W = {};
      for (const t of man.tensors) this.W[t.name] = {a: new Float32Array(buf, t.offset * 4, t.size), shape: t.shape};
      this.setCache = new Map();
      this.P = {};                          // layer name -> {W, b}: no string work in the hot loops
      for (const k in this.W) if (k.endsWith(".weight")) { const n = k.slice(0, -7); this.P[n] = {W: this.W[k].a, b: this.W[n + ".bias"] ? this.W[n + ".bias"].a : null}; }
      const d = this.d;
      this.buf = {t: new Float32Array(d), h: new Float32Array(2 * d), u: new Float32Array(d), z: new Float32Array(4 * d), zn: new Float32Array(4 * d),
        att: new Float32Array(6 * d), s: new Float32Array(6), th: new Float32Array(32), T: new Float32Array(36)};
    }
    w(n) { return this.W[n].a; }
    // y[out] = W x + b, W (out, in) row-major as in PyTorch
    lin(x, xo, n, inn, outn, y, yo) {
      const L = typeof n === "string" ? this.P[n] : n, W = L.W, b = L.b;
      for (let o = 0; o < outn; o++) {
        let s = b ? b[o] : 0; const r = o * inn;
        for (let i = 0; i < inn; i++) s += W[r + i] * x[xo + i];
        y[yo + o] = s;
      }
    }
    ln(x, xo, n, len, y, yo) {
      const L = typeof n === "string" ? this.P[n] : n, g = L.W, b = L.b;
      let m = 0; for (let i = 0; i < len; i++) m += x[xo + i]; m /= len;
      let v = 0; for (let i = 0; i < len; i++) { const q = x[xo + i] - m; v += q * q; } v /= len;
      const r = 1 / Math.sqrt(v + 1e-5);
      for (let i = 0; i < len; i++) y[yo + i] = (x[xo + i] - m) * r * g[i] + b[i];
    }
    // one set (11 ids: entry, skey, ability, item, move x4, nature, ivmode, EV profile) -> its d-dim token (SetTok, v1)
    setTok(f) {
      const key = f.join(",");
      if (this.setCache.has(key)) return this.setCache.get(key);
      const d = this.d, E = (n, i) => this.w(n).subarray(i * d, i * d + d);
      const EF = this.W["tok.EF"], MF = this.W["tok.MF"], ME = this.w("tok.ME");
      const nef = EF.shape[1], nmf = MF.shape[1];
      const mon = new Float32Array(d), tmp = new Float32Array(d), mv = new Float32Array(d), rest = new Float32Array(d);
      const e = f[0];
      this.lin(EF.a, e * nef, "tok.entf", nef, d, tmp, 0);
      const en = E("tok.ent.weight", e), sk = E("tok.sk.weight", f[1]);
      for (let i = 0; i < d; i++) mon[i] = en[i] + sk[i] + tmp[i];
      for (let k = 4; k < 8; k++) {
        const m = f[k];
        this.lin(MF.a, m * nmf, "tok.mvf", nmf, d, tmp, 0);
        const a = E("tok.mv.weight", m), b = E("tok.eff.weight", ME[m]);
        for (let i = 0; i < d; i++) mv[i] += a[i] + tmp[i] + b[i];
      }
      const na = E("tok.nat.weight", f[8]), iv = E("tok.iv.weight", f[9]), ev = E("tok.ev.weight", f[10]);
      for (let i = 0; i < d; i++) rest[i] = na[i] + iv[i] + ev[i];
      const x = new Float32Array(5 * d);
      x.set(mon, 0); x.set(E("tok.ab.weight", f[2]), d); x.set(E("tok.it.weight", f[3]), 2 * d); x.set(mv, 3 * d); x.set(rest, 4 * d);
      const h = new Float32Array(2 * d), y = new Float32Array(d);
      this.lin(x, 0, "tok.mix.0", 5 * d, 2 * d, h, 0);
      for (let i = 0; i < 2 * d; i++) h[i] = gelu(h[i]);
      this.lin(h, 0, "tok.mix.2", 2 * d, d, y, 0);
      for (let i = 0; i < d; i++) y[i] += mon[i];
      const out = new Float32Array(d);
      this.ln(y, 0, "tok.norm", d, out, 0);
      if (this.setCache.size > 50000) this.setCache.clear();
      this.setCache.set(key, out);
      return out;
    }
    // multi-head attention of queries q (nq x d, already projected) over keys/values (nk x d, projected); out (nq x d) before out_proj
    attend(q, nq, k, v, nk, out) {
      const d = this.d, H = this.heads, hd = d / H, sc = 1 / Math.sqrt(hd), s = nk === 6 ? this.buf.s : new Float32Array(nk);
      for (let h = 0; h < H; h++) {
        const o = h * hd;
        for (let i = 0; i < nq; i++) {
          let mx = -Infinity;
          for (let j = 0; j < nk; j++) { let t = 0; for (let c = 0; c < hd; c++) t += q[i * d + o + c] * k[j * d + o + c]; s[j] = t * sc; if (s[j] > mx) mx = s[j]; }
          let z = 0; for (let j = 0; j < nk; j++) { s[j] = Math.exp(s[j] - mx); z += s[j]; }
          for (let c = 0; c < hd; c++) { let t = 0; for (let j = 0; j < nk; j++) t += s[j] * v[j * d + o + c]; out[i * d + o + c] = t / z; }
        }
      }
    }
    proj(n, x, rows, part) {                // in_proj part 0 q, 1 k, 2 v of rows x (rows x d)
      const d = this.d, W = this.w(n + ".att.in_proj_weight"), B = this.w(n + ".att.in_proj_bias"), y = new Float32Array(rows * d);
      for (let r = 0; r < rows; r++) for (let o = 0; o < d; o++) {
        let s = B[part * d + o]; const wr = (part * d + o) * d;
        for (let i = 0; i < d; i++) s += W[wr + i] * x[r * d + i];
        y[r * d + o] = s;
      }
      return y;
    }
    lnRows(n, x, rows) { const d = this.d, y = new Float32Array(rows * d); for (let r = 0; r < rows; r++) this.ln(x, r * d, n, d, y, r * d); return y; }
    // the rest of a Block after its attention: x + out_proj(att), then + ff(n2(.))
    finish(n, x, att, rows) {
      const d = this.d, y = new Float32Array(rows * d), {t, h, u} = this.buf;
      const OP = this.P[n + ".att.out_proj"], N2 = this.P[n + ".n2"], F0 = this.P[n + ".ff.0"], F2 = this.P[n + ".ff.2"];
      for (let r = 0; r < rows; r++) {
        this.lin(att, r * d, OP, d, d, t, 0);
        for (let i = 0; i < d; i++) y[r * d + i] = x[r * d + i] + t[i];
        this.ln(y, r * d, N2, d, u, 0);
        this.lin(u, 0, F0, d, 2 * d, h, 0);
        for (let i = 0; i < 2 * d; i++) h[i] = gelu(h[i]);
        this.lin(h, 0, F2, 2 * d, d, t, 0);
        for (let i = 0; i < d; i++) y[r * d + i] += t[i];
      }
      return y;
    }
    selfBlock(n, x) {
      const h = this.lnRows(n + ".n1", x, 6), q = this.proj(n, h, 6, 0), k = this.proj(n, h, 6, 1), v = this.proj(n, h, 6, 2);
      const a = new Float32Array(6 * this.d); this.attend(q, 6, k, v, 6, a);
      return this.finish(n, x, a, 6);
    }
    // team: 6 sets (ids) -> everything the matchup needs; slot 0 leads
    team(sets) {
      const d = this.d, x = new Float32Array(6 * d), lead = this.w("lead");
      sets.forEach((f, j) => x.set(this.setTok(f), j * d));
      for (let i = 0; i < d; i++) x[i] += lead[i];
      if (this.W.lead2) { const l2 = this.w("lead2"); for (let i = 0; i < d; i++) x[d + i] += l2[i]; }   // doubles: slot 2 leads too
      let y = x;
      for (let l = 0; l < this.layers; l++) y = this.selfBlock("enc." + l, y);
      const T = {x: y};
      // per team, the parts of the cross block and the head that do not depend on the foe
      T.qn = this.proj("cross", this.lnRows("cross.n1", y, 6), 6, 0);       // its queries (when it attends to a foe)
      T.k = this.proj("cross", y, 6, 1); T.v = this.proj("cross", y, 6, 2);    // its keys/values (when a foe attends to it; ctx = raw tokens)
      T.mean = new Float32Array(d); T.max = new Float32Array(d).fill(-Infinity);
      for (let j = 0; j < 6; j++) for (let i = 0; i < d; i++) { const t = y[j * d + i]; T.mean[i] += t / 6; if (t > T.max[i]) T.max[i] = t; }
      if (this.arch === "v1m" || this.arch === "v1t") {
        T.bl = new Float32Array(6 * 16); T.ch = new Float32Array(6 * 16);
        for (let j = 0; j < 6; j++) { this.lin(y, j * d, "blade", d, 16, T.bl, j * 16); this.lin(y, j * d, "chest", d, 16, T.ch, j * 16); }
      }
      if (this.arch === "v1t") {
        const EF = this.W["tok.EF"], MF = this.W["tok.MF"], LC = this.W["logchart"], nef = EF.shape[1], nmf = MF.shape[1];
        T.A = new Float32Array(6 * 18); T.V = new Float32Array(6 * 18); T.s = new Float32Array(6);
        sets.forEach((f, j) => {
          const e = f[0], ef = EF.a.subarray(e * nef, e * nef + nef), types = ef.subarray(6, 24);
          for (let t = 0; t < 18; t++) T.A[j * 18 + t] = -Infinity;
          for (let k = 4; k < 8; k++) {
            const mf = MF.a.subarray(f[k] * nmf, f[k] * nmf + nmf);
            let cls = 0, best = mf[18]; if (mf[19] > best) { best = mf[19]; cls = 1; } if (mf[20] > best) { cls = 2; }
            let stabHit = 0; for (let t = 0; t < 18; t++) stabHit += mf[t] * types[t];
            const stab = 1 + 0.5 * (stabHit > 0 ? 1 : 0), st = (cls === 1 ? ef[1] : ef[4]) * 1.5;
            const pw = mf[21] * 1.5 * stab * st * (cls > 0 ? 1 : 0);
            for (let t = 0; t < 18; t++) { const v = mf[t] * pw; if (v > T.A[j * 18 + t]) T.A[j * 18 + t] = v; }
          }
          for (let t = 0; t < 18; t++) { let s = 0; for (let u = 0; u < 18; u++) s += types[u] * LC.a[t * 18 + u]; T.V[j * 18 + t] = Math.exp(s); }
          T.s[j] = ef[3];
        });
      }
      return T;
    }
    // g(a, b): a's tokens attend to b's (cross block), then the head
    g(A, B) {
      const d = this.d, att = this.buf.att;
      this.attend(A.qn, 6, B.k, B.v, 6, att);
      const c = this.finish("cross", A.x, att, 6);
      const z = this.buf.z; z.set(A.mean, 0); z.set(A.max, d);
      for (let i = 0; i < d; i++) { let m = 0, mx = -Infinity; for (let j = 0; j < 6; j++) { const t = c[j * d + i]; m += t / 6; if (t > mx) mx = t; } z[2 * d + i] = m; z[3 * d + i] = mx; }
      const zn = this.buf.zn, h = this.buf.h;
      this.ln(z, 0, this.P["head.0"], 4 * d, zn, 0);
      this.lin(zn, 0, this.P["head.1"], 4 * d, 2 * d, h, 0);
      for (let i = 0; i < 2 * d; i++) h[i] = gelu(h[i]);
      const H3 = this.P["head.3"]; let o = H3.b[0]; for (let i = 0; i < 2 * d; i++) o += H3.W[i] * h[i];
      return o;
    }
    threat(a, b, c) {
      const P0 = this.P["threat.0"], P2 = this.P["threat.2"], W = P0.W, B = P0.b, W2 = P2.W;
      let o = P2.b[0];
      for (let i = 0; i < 32; i++) o += W2[i] * gelu(B[i] + W[3 * i] * a + W[3 * i + 1] * b + W[3 * i + 2] * c);
      return o;
    }
    // the logit that team A beats team B (A as the first seat)
    z(A, B) {
      let out = this.g(A, B) - this.g(B, A);
      if (this.arch === "v1m" || this.arch === "v1t") {
        let m = 0;
        for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
          let s = 0; for (let k = 0; k < 16; k++) s += A.bl[i * 16 + k] * B.ch[j * 16 + k] - A.ch[i * 16 + k] * B.bl[j * 16 + k];
          m += s;
        }
        out += this.w("mscale")[0] * m / 36;
      }
      if (this.arch === "v1t") {
        const T = this.buf.T;
        for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
          let eab = -Infinity, eba = -Infinity;
          for (let t = 0; t < 18; t++) { const p = A.A[i * 18 + t] * B.V[j * 18 + t]; if (p > eab) eab = p; const q = B.A[j * 18 + t] * A.V[i * 18 + t]; if (q > eba) eba = q; }
          eab = Math.log1p(eab); eba = Math.log1p(eba);
          const sp = Math.tanh((A.s[i] - B.s[j]) * 7.5);
          T[i * 6 + j] = this.threat(eab, eba, sp) - this.threat(eba, eab, -sp);
        }
        const ts = this.w("tscale");
        let mean = 0, rowmax = 0, colmax = 0;
        for (let i = 0; i < 6; i++) { let mx = -Infinity; for (let j = 0; j < 6; j++) { mean += T[i * 6 + j] / 36; if (T[i * 6 + j] > mx) mx = T[i * 6 + j]; } rowmax += mx / 6; }
        for (let j = 0; j < 6; j++) { let mx = -Infinity; for (let i = 0; i < 6; i++) if (-T[i * 6 + j] > mx) mx = -T[i * 6 + j]; colmax += mx / 6; }
        out += ts[0] * mean + ts[1] * rowmax - ts[1] * colmax;
      }
      return out;
    }
    p(A, B) { return 1 / (1 + Math.exp(-(this.z(A, B) + this.w("seat")[0]))); }
    // the team-strength AI (dex/sim/run/team_strength.py, 19 Dec 2026): ONE team -> {v: its value, g: the sum of its sets' own values}
    // v - g = what the team adds together (synergy); P(A beats B) = sigmoid(vA - vB + seat)
    value(sets) {
      const d = this.d, x = new Float32Array(6 * d), G = this.P["g"];
      sets.forEach((f, j) => x.set(this.setTok(f), j * d));
      let g = 0;
      for (let j = 0; j < 6; j++) { let s = G.b[0]; for (let i = 0; i < d; i++) s += G.W[i] * x[j * d + i]; g += s; }
      const lead = this.w("lead"); for (let i = 0; i < d; i++) x[i] += lead[i];
      if (this.W.lead2) { const l2 = this.w("lead2"); for (let i = 0; i < d; i++) x[d + i] += l2[i]; }
      let y = x;
      for (let l = 0; l < this.layers; l++) y = this.selfBlock("enc." + l, y);
      const z = new Float32Array(2 * d);
      for (let i = 0; i < d; i++) { let m = 0, mx = -Infinity; for (let j = 0; j < 6; j++) { const t = y[j * d + i]; m += t / 6; if (t > mx) mx = t; } z[i] = m; z[d + i] = mx; }
      const zn = new Float32Array(2 * d), h1 = new Float32Array(d);
      this.ln(z, 0, this.P["h.0"], 2 * d, zn, 0);
      this.lin(zn, 0, this.P["h.1"], 2 * d, d, h1, 0);
      for (let i = 0; i < d; i++) h1[i] = gelu(h1[i]);
      const H3 = this.P["h.3"]; let h = H3.b[0]; for (let i = 0; i < d; i++) h += H3.W[i] * h1[i];
      return {v: g + h, g};
    }
    // mean win chance of a team against foes (team objects)
    vs(A, foes) { let s = 0; for (const B of foes) s += this.p(A, B); return s / foes.length; }
  }

  // The builder. team = 6 slots {set: ids(11), fixed: bool, mon: league mon index}; options = [{mon, ids}] (every mon's league sets);
  // ok(team rows) = the rules (one of each species, one Mega, the user's type rule ...). Greedy: every round, every free slot
  // tries every option (and leading), first against a few foes, the best 24 against all; the best change is kept while the model
  // says it wins more. Returns {rows, before, after, steps}.
  function build(net, start, options, foes, ok, opt) {
    opt = opt || {};
    const few = foes.slice(0, opt.few || 3), rounds = opt.rounds || 8, progress = opt.progress || (() => {});
    let cur = start.map(s => Object.assign({}, s));
    const T = rows => net.team(rows.map(s => s.set));
    let curT = T(cur), curV = net.vs(curT, foes);
    const before = curV, steps = [];
    for (let r = 0; r < rounds; r++) {
      const cands = [];
      cur.forEach((s, j) => {
        if (s.fixed) return;
        for (const o of options) {
          if (o.ids === s.set) continue;
          const rows = cur.slice(); rows[j] = {set: o.ids, mon: o.mon, fixed: false, label: o.label};
          if (ok(rows)) cands.push({rows, what: (o.mon === s.mon ? "set" : "mon"), j, label: o.label});
        }
      });
      for (let j = 1; j < 6; j++) {        // who leads (a fixed member may lead too)
        const rows = cur.slice(); [rows[0], rows[j]] = [rows[j], rows[0]];
        if (!(opt.keepLead && (cur[0].fixed || cur[j].fixed))) cands.push({rows, what: "lead", j, label: cur[j].label});
      }
      progress(r, cands.length);
      const quick = cands.map(c => { c.T = T(c.rows); c.q = net.vs(c.T, few); return c; }).sort((a, b) => b.q - a.q).slice(0, opt.keep || 24);
      let best = null;
      for (const c of quick) { c.v = net.vs(c.T, foes); if (!best || c.v > best.v) best = c; }
      if (!best || best.v <= curV + (opt.min || 0.002)) break;
      steps.push({what: best.what, j: best.j, label: best.label, from: curV, to: best.v});
      cur = best.rows; curT = best.T; curV = best.v;
    }
    return {rows: cur, before, after: curV, steps};
  }

  const api = {Net, build};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SigmaModel = api;
})(typeof self !== "undefined" ? self : this);
