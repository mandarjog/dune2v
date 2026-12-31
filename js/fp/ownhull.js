/* global Dune2 */
/**
 * The hull and tracks of the tank being driven, which the chase camera shows large in
 * every frame. Once the ordinary near model is built and its number spots are found,
 * its hull mesh is given a richer copy of the same geometry: cast track shoes in place
 * of the box links, and built-up hatches, grilles, straps and stowage on the decks and
 * rear plates. The mesh, its material and every untouched part stay as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, HALF = Math.PI / 2;
  const ATTR = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['surf', 4], ['rim', 4], ['run', 4], ['occ', 1]];
  const STRIDE = 24; // pos 3, nor 3, uv 2, col 3, surf 4, rim 4, run 4, occ 1

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k) => [a[0] + b[0] * (k == null ? 1 : k), a[1] + b[1] * (k == null ? 1 : k), a[2] + b[2] * (k == null ? 1 : k)];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const hash = (i) => Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1;

  // ---------- finish of the new track shoes ----------
  // Spliced into the ground armor shader ahead of the ordinary link finish. vS.w marks
  // these shoes. vE: across the shoe, along it, how open the spot is, 20 + polish.
  const SHOE = `} else if (isLink && vS.w > 0.5) {
              // Held in range, as multisampling reads them past the edge of thin triangles.
              float ax = clamp(abs(vE.x), 0.0, 1.0), al = clamp(vE.y, -1.0, 1.0);
              float open = clamp(vE.z * 0.5 + 0.5, 0.0, 1.0), ground = clamp(vE.w - 20.0, 0.0, 1.0);
              float tint = clamp(col.r / 0.072, 0.3, 1.9);
              // As a shoe shrinks toward a few pixels its contrast settles to the average.
              float calm = smoothstep(0.005, 0.022, px);
              float fleck = smoothstep(0.35, 0.85, 1.0 - wr.r - v * 0.5);
              vec3 iron = mix(vec3(0.045, 0.041, 0.038), rustC * 0.85, fleck * 0.7) * (0.8 + tint * 0.25);
              float shine = clamp(ground * (0.45 + tint * 0.3) + (v * 0.7 + (wr.r - 0.5) * 0.7) * ground + (tint - 1.0) * 0.2 * ground, 0.0, 1.0);
              shine = smoothstep(0.3 - aa, 0.9 + aa, shine);
              shine = mix(shine, 0.12 + (tint - 1.0) * 0.06, calm * 0.75);
              col = mix(iron, vec3(0.24, 0.235, 0.235) * (0.8 + tint * 0.2), shine) * max(0.4, 1.0 + det.r * 0.8 + md.b * 1.0);
              kM = mix(0.3, 0.65, shine);
              kR = mix(0.64, 0.42, shine) + sk.b * 0.35;
              kR = max(kR, 0.4 + calm * 0.2);
              kB = md.rg * mix(0.45, 0.15, shine) * (1.0 - kFar);
              dusty = 0.0;
              // Sand packed into the pan of each shoe, banked against the grouser.
              float pan = (1.0 - ground) * smoothstep(0.35, 0.75, open) * (1.0 - smoothstep(0.6, 1.0, ax)) * (1.0 - smoothstep(0.7, 1.0, abs(al)));
              float base = 0.15 + 0.2 * (1.0 - smoothstep(0.2, 1.6, height)) + dirt * 0.1;
              float packed = smoothstep(0.72 - aa * 2.0, 1.05 + aa * 2.0, wr.b * 0.75 + pan * 0.45 + dirt * 0.2 - (tint - 1.0) * 0.25);
              grit = clamp(base * (0.8 + n3) + packed * 0.36, 0.0, 0.7) * (1.0 - shine * 0.85) * mix(0.5, 1.0, mix(open, 0.75, calm * 0.85));
              // Shade in the gaps between shoes and under the grouser.
              float gap = mix(open, 0.75, calm * 0.85);
              col *= mix(0.4, 1.0, gap);
              kO = mix(0.35, 1.0, gap);
              kS = mix(0.4, 0.8, gap) * mix(1.0, 0.6, up * (1.0 - ground * 0.5));
            `;

  /** Splice the shoe finish into the ground armor body, or leave the body alone. */
  function finish(body) {
    const at = '} else if (isLink) {';
    return body.includes(at) ? body.replace(at, () => SHOE + at) : body;
  }

  // ---------- collecting triangles ----------
  function Sink(cap) {
    this.d = new Float32Array((cap || 4096) * STRIDE);
    this.n = 0;
    this.F = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    this.m = { kind: 1, c: [0.1, 0.1, 0.1], camo: 0, sc: 0.5 };
    this.tone = 1; this.occ = 0.92; this.uo = 0; this.vo = 0; this.seed = 1;
    this.run = [0, 0, 0, 0];
  }
  Sink.prototype.use = function (mat, tone) {
    this.m = { kind: mat.kind, c: [mat.c.r, mat.c.g, mat.c.b], camo: mat.camo || 0, sc: 1 / (mat.scale || 2) };
    this.tone = tone || 1;
    this.uo = hash(this.seed++) * 3; this.vo = hash(this.seed++) * 3;
    return this;
  };
  Sink.prototype.world = function (p) {
    const F = this.F;
    return [F.o[0] + F.x[0] * p[0] + F.y[0] * p[1] + F.z[0] * p[2], F.o[1] + F.x[1] * p[0] + F.y[1] * p[1] + F.z[1] * p[2], F.o[2] + F.x[2] * p[0] + F.y[2] * p[1] + F.z[2] * p[2]];
  };
  Sink.prototype.dir = function (p) {
    const F = this.F;
    return [F.x[0] * p[0] + F.y[0] * p[1] + F.z[0] * p[2], F.x[1] * p[0] + F.y[1] * p[1] + F.z[1] * p[2], F.x[2] * p[0] + F.y[2] * p[1] + F.z[2] * p[2]];
  };
  /** Work in a frame on a face: origin o, outward normal z, and roughly `up` for y. */
  Sink.prototype.on = function (o, z, up) {
    const Z = norm(z), X = norm(cross(up, Z)), Y = cross(Z, X);
    this.F = { o, x: X, y: Y, z: Z };
    return this;
  };
  Sink.prototype.free = function () {
    this.F = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    return this;
  };
  /** One corner. c: { p, n, s shade, w wear, e rim, uv }. */
  Sink.prototype.v = function (c, ax) {
    if ((this.n + 1) * STRIDE > this.d.length) { const g = new Float32Array(this.d.length * 2); g.set(this.d); this.d = g; }
    const d = this.d, o = this.n++ * STRIDE, F = this.F, p = c.p, n = c.n, m = this.m;
    const x = F.o[0] + F.x[0] * p[0] + F.y[0] * p[1] + F.z[0] * p[2], y = F.o[1] + F.x[1] * p[0] + F.y[1] * p[1] + F.z[1] * p[2], z = F.o[2] + F.x[2] * p[0] + F.y[2] * p[1] + F.z[2] * p[2];
    d[o] = x; d[o + 1] = y; d[o + 2] = z;
    d[o + 3] = F.x[0] * n[0] + F.y[0] * n[1] + F.z[0] * n[2];
    d[o + 4] = F.x[1] * n[0] + F.y[1] * n[1] + F.z[1] * n[2];
    d[o + 5] = F.x[2] * n[0] + F.y[2] * n[1] + F.z[2] * n[2];
    let u, v;
    if (c.uv) (u = c.uv[0]), (v = c.uv[1]);
    else if (ax === 2) (u = p[0]), (v = p[1]);
    else if (ax === 0) (u = p[1]), (v = p[2]);
    else (u = p[0]), (v = p[2]);
    d[o + 6] = u * m.sc + this.uo; d[o + 7] = v * m.sc + this.vo;
    const t = this.tone * (c.s == null ? 1 : c.s);
    d[o + 8] = m.c[0] * t; d[o + 9] = m.c[1] * t; d[o + 10] = m.c[2] * t;
    d[o + 11] = m.kind; d[o + 12] = c.w || 0; d[o + 13] = y; d[o + 14] = m.camo;
    const e = c.e;
    if (e) (d[o + 15] = e[0]), (d[o + 16] = e[1]), (d[o + 17] = e[2]), (d[o + 18] = e[3]);
    else d[o + 15] = d[o + 16] = d[o + 17] = d[o + 18] = 9;
    const r = this.run;
    d[o + 19] = r[0]; d[o + 20] = r[1]; d[o + 21] = r[2]; d[o + 22] = r[3];
    d[o + 23] = this.occ;
  };
  Sink.prototype.tri = function (A, B, C) {
    const g = cross(sub(B.p, A.p), sub(C.p, A.p));
    if (dot(g, g) < 1e-14) return;
    const gx = Math.abs(g[0]), gy = Math.abs(g[1]), gz = Math.abs(g[2]);
    const ax = gz >= gx && gz >= gy ? 2 : gx >= gy ? 0 : 1;
    this.v(A, ax);
    if (dot(g, A.n) + dot(g, B.n) + dot(g, C.n) < 0) this.v(C, ax), this.v(B, ax);
    else this.v(B, ax), this.v(C, ax);
  };
  Sink.prototype.quad = function (A, B, C, E) { this.tri(A, B, C); this.tri(A, C, E); };
  /** Flat quad facing roughly `out`. */
  Sink.prototype.face = function (A, B, C, E, out, o) {
    let n = cross(sub(C, A), sub(E, B));
    if (dot(n, n) < 1e-14) return;
    n = norm(n);
    if (dot(n, out) < 0) n = [-n[0], -n[1], -n[2]];
    const c = (p, i) => Object.assign({ p, n }, o, o && o.ss ? { s: o.ss[i] } : null);
    this.quad(c(A, 0), c(B, 1), c(C, 2), c(E, 3));
  };

  /** Rounded rectangle outline: [{ x, y, nx, ny }] counter-clockwise. */
  function outline(hw, hh, r, steps) {
    r = Math.max(0.002, Math.min(r, hw * 0.95, hh * 0.95));
    const O = [];
    const C = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (let k = 0; k < 4; k++) for (let s = 0; s <= steps; s++) {
      const a = (k + s / steps) * HALF, nx = Math.cos(a), ny = Math.sin(a);
      O.push({ x: C[k][0] * (hw - r) + nx * r, y: C[k][1] * (hh - r) + ny * r, nx, ny });
    }
    return O;
  }
  /**
   * Plate w x h standing from z0 to z1 on the current face, with rounded corners and a
   * rounded top edge that catches the light. o: { r, b, steps, foot, wear, under, plain }.
   */
  Sink.prototype.plate = function (cx, cy, w, h, z0, z1, o) {
    o = o || {};
    const hw = w / 2, hh = h / 2, b = Math.min(o.b != null ? o.b : 0.012, (z1 - z0) * 0.8, hw * 0.5, hh * 0.5);
    const r = Math.max(o.r != null ? o.r : b * 1.5, b * 1.1), steps = o.steps || (r > 0.05 ? 3 : 2);
    const O = outline(hw, hh, r, steps), n = O.length;
    const foot = o.foot != null ? o.foot : 0.62, wear = (o.wear != null ? o.wear : 0.6) * 0.8, top = o.s || 1;
    const grow = Math.max(1, 0.7 / Math.max(Math.min(w, h), 0.05));
    const at = (q, inset, z, k, s, wv) => {
      const kn = Math.sin(k * HALF), kz = Math.cos(k * HALF);
      return { p: [cx + q.x - q.nx * inset, cy + q.y - q.ny * inset, z], n: [q.nx * kn, q.ny * kn, kz], s, w: wv };
    };
    const K = b > 0.008 ? [1, 0.5, 0] : [1, 0];
    const rings = K.map((k) => O.map((q) => at(q, b * (1 - Math.sin(k * HALF)), z1 - b * (1 - Math.cos(k * HALF)), k, top, wear)));
    const base = O.map((q) => at(q, 0, z0, 1, foot, 0));
    const e4 = (x, y) => [(x + hw) * grow, (hw - x) * grow, (y + hh) * grow, (hh - y) * grow];
    const cap = O.map((q) => { const x = q.x - q.nx * b, y = q.y - q.ny * b; return { p: [cx + x, cy + y, z1], n: [0, 0, 1], s: top, e: o.plain ? null : e4(x, y) }; });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (z1 - b > z0 + 1e-4) this.quad(base[i], base[j], rings[0][j], rings[0][i]);
      for (let k = 0; k < K.length - 1; k++) this.quad(rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]);
    }
    for (let i = 1; i < n - 1; i++) this.tri(cap[0], cap[i], cap[i + 1]);
    if (o.under) {
      const lo = O.map((q) => ({ p: [cx + q.x, cy + q.y, z0], n: [0, 0, -1], s: foot }));
      for (let i = 1; i < n - 1; i++) this.tri(lo[0], lo[i], lo[i + 1]);
    }
    return this;
  };
  /** Solid turned about the axis from `at` along `dir`. Profile [[r, h, shade, wear]] up the outside. */
  Sink.prototype.turn = function (at, dir, pts, seg, o) {
    o = o || {};
    const A = norm(dir), U = norm(cross(A, Math.abs(A[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), V = cross(A, U);
    const N = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const dr = pts[i + 1][0] - pts[i][0], dh = pts[i + 1][1] - pts[i][1], l = Math.hypot(dr, dh) || 1;
      N.push([dh / l, -dr / l]);
    }
    const soft = (i, j) => {
      const a = N[i], b = N[j];
      if (!b || a[0] * b[0] + a[1] * b[1] < (o.soft || 0.7)) return a;
      const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
      return [x / l, y / l];
    };
    const C = [], G = [];
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * TAU + (o.phase || 0), g = a + Math.PI / seg;
      C.push([U[0] * Math.cos(a) + V[0] * Math.sin(a), U[1] * Math.cos(a) + V[1] * Math.sin(a), U[2] * Math.cos(a) + V[2] * Math.sin(a), a]);
      if (o.flat) G.push([U[0] * Math.cos(g) + V[0] * Math.sin(g), U[1] * Math.cos(g) + V[1] * Math.sin(g), U[2] * Math.cos(g) + V[2] * Math.sin(g)]);
    }
    const ring = (q, n, l) => {
      const r = q[0], h = q[1], sh = q[2] == null ? 1 : q[2], w = q[3] || 0, ru = Math.max(r, 0.02), out = [];
      for (let s = 0; s <= seg; s++) {
        const R = C[s], Q = o.flat ? G[s] : R;
        out.push({ p: [at[0] + R[0] * r + A[0] * h, at[1] + R[1] * r + A[1] * h, at[2] + R[2] * r + A[2] * h], n: [Q[0] * n[0] + A[0] * n[1], Q[1] * n[0] + A[1] * n[1], Q[2] * n[0] + A[2] * n[1]], s: sh, w, uv: [l, R[3] * ru] });
      }
      return out;
    };
    let len = 0;
    for (let i = 0; i < N.length; i++) {
      const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      const P0 = ring(pts[i], soft(i, i - 1), len), P1 = ring(pts[i + 1], soft(i, i + 1), len + L);
      for (let s = 0; s < seg; s++) {
        let p1 = P0[s + 1], p2 = P1[s + 1];
        if (o.flat) (p1 = Object.assign({}, p1, { n: P0[s].n })), (p2 = Object.assign({}, p2, { n: P1[s].n }));
        if (pts[i][0] > 0) this.tri(P0[s], p1, p2);
        if (pts[i + 1][0] > 0) this.tri(P0[s], p2, P1[s]);
      }
      len += L;
    }
    return this;
  };
  const HEX = [0, 1, 2, 3, 4, 5, 6].map((i) => [Math.cos((i / 6) * TAU), Math.sin((i / 6) * TAU)]);
  /** Domed rivet head. */
  Sink.prototype.rivet = function (x, y, z, r) {
    r = r || 0.02;
    const top = { p: [x, y, z + r * 0.7], n: [0, 0, 1], s: 1.08, w: 0.3 };
    for (let i = 0; i < 6; i++) {
      const a = HEX[i], b = HEX[i + 1];
      this.tri({ p: [x + a[0] * r, y + a[1] * r, z - r * 0.05], n: [a[0] * 0.8, a[1] * 0.8, 0.6], s: 0.8, w: 0.1 }, { p: [x + b[0] * r, y + b[1] * r, z - r * 0.05], n: [b[0] * 0.8, b[1] * 0.8, 0.6], s: 0.8, w: 0.1 }, top);
    }
    return this;
  };
  Sink.prototype.bolt = function (x, y, z, r) {
    return this.turn([x, y, z], [0, 0, 1], [[r * 1.15, -r * 0.1, 0.7], [r, r * 0.9, 0.95], [0, r, 0.95]], 6, { flat: true, soft: 0.95 });
  };
  /** Tube through points, with its corners rounded. */
  Sink.prototype.tube = function (pts, r, R, seg, o) {
    o = o || {};
    seg = seg || 8;
    const P = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = sub(pts[i - 1], pts[i]), b = sub(pts[i + 1], pts[i]);
      const la = Math.hypot(...a), lb = Math.hypot(...b), k = Math.min(R || 0, la * 0.48, lb * 0.48);
      if (k < 1e-4) { P.push(pts[i]); continue; }
      const A = add(pts[i], a, k / la), B = add(pts[i], b, k / lb);
      for (let s = 0; s <= 3; s++) { const t = s / 3; P.push(add(add(add([0, 0, 0], A, (1 - t) * (1 - t)), pts[i], 2 * t * (1 - t)), B, t * t)); }
    }
    P.push(pts[pts.length - 1]);
    const n = P.length - 1;
    let u = null, len = 0;
    const rings = P.map((p, i) => {
      const t = norm(sub(P[Math.min(n, i + 1)], P[Math.max(0, i - 1)]));
      if (!u) u = norm(cross(t, Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
      else u = norm(add(u, t, -dot(u, t)));
      const v = cross(t, u);
      if (i) len += Math.hypot(...sub(p, P[i - 1]));
      const out = [];
      for (let s = 0; s <= seg; s++) {
        const a = (s / seg) * TAU, nn = add(add([0, 0, 0], u, Math.cos(a)), v, Math.sin(a));
        const rr = o.r ? o.r(len, a) : r;
        out.push({ p: add(p, nn, rr), n: nn, uv: [len, a * r], s: o.s ? o.s(len, a) : 1 });
      }
      return out;
    });
    for (let i = 0; i < n; i++) for (let s = 0; s < seg; s++) this.quad(rings[i][s], rings[i][s + 1], rings[i + 1][s + 1], rings[i + 1][s]);
    return this;
  };
  /** Smooth sheet over a grid at(i, j) -> [x, y, z, shade]. Faces away from `inside`. */
  Sink.prototype.sheet = function (ni, nj, at, inside, ring) {
    const G = [];
    for (let i = 0; i <= ni; i++) { G.push([]); for (let j = 0; j <= nj; j++) G[i].push(at(i, ring ? j % nj : j)); }
    const I = (i) => Math.max(0, Math.min(ni, i)), J = (j) => (ring ? (j + nj) % nj : Math.max(0, Math.min(nj, j)));
    const C = G.map((row, i) => row.map((p, j) => {
      const away = sub(p, inside(i, j));
      let n = cross(sub(G[i][J(j + 1)], G[i][J(j - 1)]), sub(G[I(i + 1)][j], G[I(i - 1)][j]));
      if (dot(n, n) < 1e-14) n = away;
      n = norm(n);
      if (dot(n, away) < 0) n = [-n[0], -n[1], -n[2]];
      return { p, n, s: p[3] == null ? 1 : p[3], uv: [i * 0.06, j * 0.06] };
    }));
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) this.quad(C[i][j], C[i + 1][j], C[i + 1][j + 1], C[i][j + 1]);
    return this;
  };
  /** Prism: a (y, z) profile [[y, z, shade, wear]] swept along x from x0 to x1, with end caps. */
  Sink.prototype.sweep = function (prof, x0, x1, o) {
    o = o || {};
    let cy = 0, cz = 0;
    for (const q of prof) (cy += q[0] / prof.length), (cz += q[1] / prof.length);
    const n = prof.length, last = o.closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const a = prof[i], b = prof[(i + 1) % n];
      let nn = [0, b[1] - a[1], a[0] - b[0]];
      nn = norm(nn);
      if (nn[1] * ((a[0] + b[0]) / 2 - cy) + nn[2] * ((a[1] + b[1]) / 2 - cz) < 0) nn = [0, -nn[1], -nn[2]];
      const c = (q, x) => ({ p: [x, q[0], q[1]], n: nn, s: q[2] == null ? 1 : q[2], w: q[3] || 0 });
      this.quad(c(a, x0), c(a, x1), c(b, x1), c(b, x0));
    }
    if (o.caps !== false) for (const [x, s] of [[x0, -1], [x1, 1]]) {
      const m = { p: [x, cy, cz], n: [s, 0, 0], s: 0.8 };
      for (let i = 0; i < n; i++) {
        const a = prof[i], b = prof[(i + 1) % n];
        this.tri(m, { p: [x, a[0], a[1]], n: m.n, s: 0.8 }, { p: [x, b[0], b[1]], n: m.n, s: 0.8 });
      }
    }
    return this;
  };

  // ---------- track shoes ----------
  /**
   * One shoe in its own frame: x across, y along the run, z outward from the loop.
   * Returns a flat list of corners: x, y, z, nx, ny, nz, across, along, open, polish.
   */
  function shoe(w, pitch, style, open) {
    const out = [];
    const hw = w / 2, hl = pitch / 2;
    const put = (c) => out.push(c[0], c[1], c[2], c[3], c[4], c[5], c[0] / hw, Math.max(-1, Math.min(1, c[1] / hl)), c[6] * 2 - 1, c[7]);
    const tri = (A, B, C) => {
      const g = cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]);
      if (dot(g, g) < 1e-14) return;
      put(A);
      if (g[0] * (A[3] + B[3] + C[3]) + g[1] * (A[4] + B[4] + C[4]) + g[2] * (A[5] + B[5] + C[5]) < 0) put(C), put(B);
      else put(B), put(C);
    };
    const quad = (A, B, C, E) => (tri(A, B, C), tri(A, C, E));
    const flat = (A, B, C, E, dir, oa, ob, pa, pb) => {
      let n = norm(cross(sub(C, A), sub(E, B)));
      if (dot(n, dir) < 0) n = n.map((q) => -q);
      const c = (p, o, k) => [p[0], p[1], p[2], n[0], n[1], n[2], o, k];
      quad(c(A, oa, pa), c(B, oa, pa), c(C, ob, pb), c(E, ob, pb));
    };
    /** Profile [[y, z, open, polish]] swept across x, shaded smooth round gentle bends. */
    const sweep = (prof, x0, x1, caps) => {
      let cy = 0, cz = 0;
      for (const q of prof) (cy += q[0] / prof.length), (cz += q[1] / prof.length);
      const N = [];
      for (let i = 0; i < prof.length - 1; i++) {
        const a = prof[i], b = prof[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        let ny = (b[1] - a[1]) / l, nz = (a[0] - b[0]) / l;
        if (ny * ((a[0] + b[0]) / 2 - cy) + nz * ((a[1] + b[1]) / 2 - cz) < 0) (ny = -ny), (nz = -nz);
        N.push([ny, nz]);
      }
      const sm = (i, j) => {
        const a = N[i], b = N[j];
        if (!b || a[0] * b[0] + a[1] * b[1] < 0.6) return a;
        const y = a[0] + b[0], z = a[1] + b[1], l = Math.hypot(y, z);
        return [y / l, z / l];
      };
      const c = (q, n, x) => [x, q[0], q[1], 0, n[0], n[1], q[2], q[3]];
      for (let i = 0; i < N.length; i++) {
        const na = sm(i, i - 1), nb = sm(i, i + 1);
        quad(c(prof[i], na, x0), c(prof[i], na, x1), c(prof[i + 1], nb, x1), c(prof[i + 1], nb, x0));
      }
      if (caps) for (const [x, s] of [[x0, -1], [x1, 1]]) {
        const k = (q) => [x, q[0], q[1], s, 0, 0, q[2] * 0.85, q[3] * 0.5];
        for (let i = 1; i < prof.length - 1; i++) tri(k(prof[0]), k(prof[i]), k(prof[i + 1]));
      }
    };

    const k = Math.min(1.25, Math.max(0.85, pitch / 0.2));
    const L = hl * 0.84;            // half length of the plate; the rest is the gap
    const z0 = -0.018, z1 = 0.036, ch = 0.012;
    // The plate: a thick shoe with a chamfered rim.
    const O = [[hw, -L], [hw, L], [-hw, L], [-hw, -L]];
    const inset = (p, d) => [p[0] - Math.sign(p[0]) * d, p[1] - Math.sign(p[1]) * d];
    for (let i = 0; i < 4; i++) {
      const a = O[i], b = O[(i + 1) % 4], ai = inset(a, ch), bi = inset(b, ch);
      const dir = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0];
      flat([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1 - ch], [a[0], a[1], z1 - ch], dir, 0.15, 0.55, 0, 0.05);
      flat([a[0], a[1], z1 - ch], [b[0], b[1], z1 - ch], [bi[0], bi[1], z1], [ai[0], ai[1], z1], [dir[0], dir[1], Math.hypot(dir[0], dir[1])], 0.8, 1, 0.3, 0.2);
    }
    // Where the grouser stands.
    const g = style === 'ger' ? 0 : style === 'uk' ? L * 0.5 : L * 0.3;
    const gb = 0.03 * k, gt = 0.011 * k, gh = z1 + 0.046 * Math.min(k, 1.1);
    const ix = hw - ch, iy = L - ch;
    // The pan, shaded toward the foot of the grouser.
    const pan = (ya, yb, oa, ob) => {
      if (yb - ya < 0.004) return;
      const c = (x, y, o) => [x, y, z1, 0, 0, 1, o, 0.08];
      quad(c(-ix, ya, oa), c(ix, ya, oa), c(ix, yb, ob), c(-ix, yb, ob));
    };
    const lo = g - gb, hi = g + gb;
    if (lo - -iy > 0.07) { pan(-iy, lo - 0.04, 0.95, 0.9); pan(lo - 0.04, lo, 0.9, 0.6); } else pan(-iy, lo, 0.9, 0.6);
    if (iy - hi > 0.07) { pan(hi, hi + 0.04, 0.6, 0.9); pan(hi + 0.04, iy, 0.9, 0.95); } else pan(hi, iy, 0.6, 0.9);
    // Grouser: a broad-footed cleat with a rounded, burnished crown.
    const gx = hw - 0.02;
    sweep([[lo, z1 - 0.004, 0.6, 0.05], [g - gt * 1.5, gh - 0.014, 0.9, 0.45], [g - gt * 0.6, gh, 1, 0.85], [g + gt * 0.6, gh, 1, 0.85], [g + gt * 1.5, gh - 0.014, 0.9, 0.45], [hi, z1 - 0.004, 0.6, 0.05]], -gx, gx, true);
    // A low lip along the far edge of the pan.
    if (style !== 'ger') sweep([[-iy, z1 - 0.003, 0.7, 0.1], [-iy + 0.014, z1 + 0.01, 0.95, 0.35], [-iy + 0.034, z1 - 0.003, 0.7, 0.1]], -gx, gx, false);
    // Hinge knuckles bridging the gap to the next shoe.
    const nk = w > 0.45 ? 3 : 2, kw = (w * 0.5) / nk / 2;
    for (let i = 0; i < nk; i++) {
      const x = ((i + 0.5) / nk - 0.5) * w * 0.8, r = 0.022, y = hl;
      sweep([[y - r * 1.3, -0.012, 0.2, 0], [y, 0.008, 0.35, 0.1], [y + r * 1.3, -0.012, 0.2, 0]], x - kw, x + kw, false);
    }
    // The chain beneath, seen from the side: a link bar with a pin head.
    for (const s of [-1, 1]) {
      const x = s * (hw - 0.035), t = 0.014, deep = open ? -0.075 : -0.085;
      const P = [[-hl * 0.95, -0.035], [-hl * 0.7, z0 + 0.004], [hl * 0.7, z0 + 0.004], [hl * 0.95, -0.035], [hl * 0.7, deep], [-hl * 0.7, deep]];
      const xo = x + s * t;
      const c = (q) => [xo, q[0], q[1], s, 0, 0, 0.5, 0.1];
      for (let i = 1; i < 5; i++) tri(c(P[0]), c(P[i]), c(P[i + 1]));
      for (const i of [4]) {
        const a = P[i], b = P[(i + 1) % 6];
        flat([xo, a[0], a[1]], [xo, b[0], b[1]], [x - s * t, b[0], b[1]], [x - s * t, a[0], a[1]], [0, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.045], 0.35, 0.25, 0, 0);
      }
      const tip = [s * (hw + 0.015), hl * 0.55, -0.045, s, 0, 0, 0.8, 0.6];
      const ring = [];
      for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU; ring.push([xo, hl * 0.55 + Math.cos(a) * 0.02, -0.045 + Math.sin(a) * 0.02, s * 0.6, Math.cos(a) * 0.8, Math.sin(a) * 0.8, 0.5, 0.3]); }
      for (let i = 0; i < 4; i++) tri(ring[i], ring[(i + 1) % 4], tip);
    }
    return new Float32Array(out);
  }

  /** The runs of links in a hull: [{ links: [{ i0, i1, z, y, s, col, occ }], x, w }]. */
  function linksOf(A) {
    const P = A.position.array, R = A.run.array, C = A.color.array, O = A.occ.array, S = A.surf.array;
    const runs = [];
    let T = null, L = null;
    for (let i = 0, n = R.length / 4; i < n; i++) {
      if (R[i * 4 + 3] !== 1 || S[i * 4] !== 3) { L = null; continue; }
      const s = R[i * 4 + 2];
      if (!L || L.s !== s) {
        if (!T || s < T.links[T.links.length - 1].s) runs.push((T = { links: [], x0: 1e9, x1: -1e9 }));
        T.links.push((L = { i0: i, i1: i, z: R[i * 4], y: R[i * 4 + 1], s, col: [C[i * 3], C[i * 3 + 1], C[i * 3 + 2]], occ: 0 }));
      }
      L.i1 = i + 1;
      L.occ += O[i];
      T.x0 = Math.min(T.x0, P[i * 3]); T.x1 = Math.max(T.x1, P[i * 3]);
    }
    for (const t of runs) {
      t.x = (t.x0 + t.x1) / 2; t.w = t.x1 - t.x0 - 0.03;
      const K = t.links, m = K.length;
      t.pitch = m > 1 ? K[1].s - K[0].s : 0.2;
      K.forEach((l, i) => {
        l.occ /= l.i1 - l.i0;
        // The first box of a link is its plate; its long side gives the way the link lies.
        let best = null;
        const N = A.normal.array;
        for (let v = l.i0; v < Math.min(l.i1, l.i0 + 36); v += 6) {
          const ny = N[v * 3 + 1], nz = N[v * 3 + 2];
          if (Math.abs(N[v * 3]) > 0.5) continue;
          const a = K[(i + m - 1) % m], b = K[(i + 1) % m], d = Math.hypot(b.z - a.z, b.y - a.y) || 1;
          const f = (nz * (b.z - a.z) + ny * (b.y - a.y)) / d;
          if (!best || f > best[2]) best = [nz, ny, f];
        }
        l.dz = best[0]; l.dy = best[1];
      });
    }
    return runs.filter((t) => t.links.length > 4);
  }

  function layShoes(S, t, T) {
    for (const l of t.links) {
      const need = (S.n + T.length / 10) * STRIDE;
      if (need > S.d.length) { const g = new Float32Array(Math.max(need, S.d.length * 2)); g.set(S.d); S.d = g; }
      const d = S.d, uo = t.x > 0 ? 0.37 : 0, vo = l.s * 0.5;
      // Outward normal of a counter-clockwise walk in (z, y) is (dy, -dz).
      const nz = l.dy, ny = -l.dz;
      for (let i = 0; i < T.length; i += 10) {
        const o = S.n++ * STRIDE, a = T[i + 1], h = T[i + 2];
        d[o] = t.x + T[i];
        d[o + 1] = l.y + l.dy * a + ny * h;
        d[o + 2] = l.z + l.dz * a + nz * h;
        d[o + 3] = T[i + 3];
        d[o + 4] = l.dy * T[i + 4] + ny * T[i + 5];
        d[o + 5] = l.dz * T[i + 4] + nz * T[i + 5];
        d[o + 6] = (T[i] + T[i + 2] * 0.7) * 0.5 + uo; d[o + 7] = (a + h * 0.7) * 0.5 + vo;
        d[o + 8] = l.col[0]; d[o + 9] = l.col[1]; d[o + 10] = l.col[2];
        d[o + 11] = 3; d[o + 12] = 0.5; d[o + 13] = d[o + 1]; d[o + 14] = 1;
        d[o + 15] = T[i + 6]; d[o + 16] = T[i + 7]; d[o + 17] = T[i + 8]; d[o + 18] = 20 + T[i + 9];
        d[o + 19] = l.z; d[o + 20] = l.y; d[o + 21] = l.s; d[o + 22] = 1;
        d[o + 23] = l.occ;
      }
    }
  }

  // ---------- fittings ----------
  // Each is built on the current face of the sink: x across, y up the face, z out of it.

  function fittings(S, N, spots) {
    const paint = (kind, hex) => D.FPArmor.paint(kind, hex);
    const M = {
      paint: N.plain, trim: N.trim, steel: N.steel, gun: N.gun, hole: N.hole, wood: N.wood, wood2: N.wood2,
      cloth: N.cloth, rope: N.rope, rust: N.rust, brass: N.brass,
      leather: paint('cloth', '#3e2c1e'),
      gap: paint('paint', '#2a2620'),
    };
    const marks = (spots || []).filter((s) => !s.host).map((s) => {
      const e = s.m.elements;
      return { o: [e[12], e[13], e[14]], x: [e[0], e[1], e[2]], y: [e[4], e[5], e[6]], z: [e[8], e[9], e[10]], hw: s.w / 2, hh: s.h / 2 };
    });
    /** Whether a point in the hull's frame lies over a painted number. */
    const over = (p, pad) => marks.some((m) => {
      const d = sub(p, m.o);
      return Math.abs(dot(d, m.z)) < 0.35 && Math.abs(dot(d, m.x)) < m.hw + pad && Math.abs(dot(d, m.y)) < m.hh + pad;
    });
    const clear = (cx, cy, w, h, pad) => {
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) if (over(S.world([cx + (i / 4 - 0.5) * w, cy + (j / 4 - 0.5) * h, 0.03]), pad == null ? 0.03 : pad)) return false;
      return true;
    };
    const use = (m, t) => S.use(M[m], t);
    const F = { M, clear, over, use, S };

    /** Dark joint around a fitted plate. */
    F.joint = (cx, cy, w, h, r) => use('gap').plate(cx, cy, w + 0.03, h + 0.03, -0.01, 0.006, { r: (r || 0.03) + 0.012, b: 0.004, steps: 2, plain: true, wear: 0 });

    F.handle = (cx, cy, z, len, upright) => {
      use('steel', 0.75);
      const a = upright ? [0, len / 2] : [len / 2, 0];
      S.tube([[cx - a[0], cy - a[1], z - 0.005], [cx - a[0], cy - a[1], z + 0.05], [cx + a[0], cy + a[1], z + 0.05], [cx + a[0], cy + a[1], z - 0.005]], 0.014, 0.025, 6);
      for (const s of [-1, 1]) S.turn([cx + s * a[0], cy + s * a[1], z], [0, 0, 1], [[0.03, -0.003, 0.6], [0.012, 0.012, 1]], 6);
    };
    /** Strap hinge: knuckle at (x, y) lying along y, its leaf running `len` along x. */
    F.hinge = (x, y, z, len) => {
      use('gun');
      const s = Math.sign(len), l = Math.abs(len);
      S.plate(x + (s * l) / 2, y, l, 0.07, z - 0.005, z + 0.014, { r: 0.03, b: 0.006, steps: 2 });
      use('steel', 0.75);
      S.turn([x, y, z + 0.012], [0, 1, 0], [[0, -0.075], [0.026, -0.075, 0.9], [0.026, -0.026], [0.02, -0.022, 0.5], [0.026, -0.018], [0.026, 0.018], [0.02, 0.022, 0.5], [0.026, 0.026], [0.026, 0.075, 0.9], [0, 0.075]], 6);
      for (const f of [0.4, 0.8]) S.rivet(x + s * l * f, y, z + 0.014, 0.014);
    };
    /** Hinged hatch: a raised coaming, a thick lid with a pressed panel, hinges and a handle. */
    F.hatch = (cx, cy, w, h, o) => {
      o = o || {};
      if (!clear(cx, cy, w, h)) return false;
      const side = o.side || -1;
      F.joint(cx, cy, w + 0.06, h + 0.06, 0.06);
      use('trim').plate(cx, cy, w + 0.07, h + 0.07, -0.01, 0.022, { r: 0.07, b: 0.01 });
      use('gap').plate(cx, cy, w + 0.016, h + 0.016, 0.01, 0.026, { r: 0.06, b: 0.003, steps: 2, plain: true, wear: 0 });
      use('paint', 1.04).plate(cx, cy, w, h, 0.02, 0.062, { r: 0.055, b: 0.016, wear: 1 });
      S.plate(cx + side * -0.01, cy, w * 0.56, h * 0.62, 0.058, 0.076, { r: 0.05, b: 0.014, wear: 0.3, foot: 0.7 });
      use('trim');
      const e = 0.045;
      F.row(cx - w / 2 + e + 0.02, cy + h / 2 - e, cx + w / 2 - e - 0.02, cy + h / 2 - e, 0.062, 0.13);
      F.row(cx - w / 2 + e + 0.02, cy - h / 2 + e, cx + w / 2 - e - 0.02, cy - h / 2 + e, 0.062, 0.13);
      for (const t of [-0.27, 0.27]) F.hinge(cx + (side * w) / 2, cy + h * t, 0.062, -side * Math.min(0.2, w * 0.32));
      F.handle(cx - side * (w / 2 - 0.08), cy, 0.062, Math.min(0.18, h * 0.35), true);
      return true;
    };
    F.row = (x0, y0, x1, y1, z, gap, r) => {
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / (gap || 0.16)));
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n;
        if (!over(S.world([x, y, z]), 0.02)) S.rivet(x, y, z, r || 0.017);
      }
    };
    /** Round inspection cover with a ring of bolts. */
    F.cover = (cx, cy, r) => {
      if (!clear(cx, cy, r * 2, r * 2)) return;
      use('gap').turn([cx, cy, 0], [0, 0, 1], [[r + 0.02, 0.006], [r - 0.02, 0.006]], 16);
      use('paint', 1.03).turn([cx, cy, 0], [0, 0, 1], [[r, -0.005, 0.6], [r, 0.02, 1, 0.8], [r - 0.012, 0.032, 1.05, 0.8], [r * 0.72, 0.032, 1], [r * 0.66, 0.05, 1, 0.5], [r * 0.4, 0.062, 1.05], [0, 0.066, 1.05]], 16);
      use('steel');
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; S.bolt(cx + Math.cos(a) * r * 0.84, cy + Math.sin(a) * r * 0.84, 0.03, 0.013); }
    };
    /** Riveted cover strap over a plate joint, broken where a number lies. */
    F.strap = (x0, y0, x1, y1, w, o) => {
      o = o || {};
      w = w || 0.1;
      const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / 0.1));
      const dx = (x1 - x0) / L, dy = (y1 - y0) / L;
      let from = -1;
      const lay = (a, b) => {
        if (b - a < 0.15) return;
        const mx = x0 + (dx * (a + b)) / 2, my = y0 + (dy * (a + b)) / 2, keep = S.F;
        const X = S.dir([dx, dy, 0]), Y = S.dir([-dy, dx, 0]);
        S.F = { o: S.world([mx, my, 0]), x: X, y: Y, z: keep.z };
        use(o.m || 'paint', o.tone || 0.9).plate(0, 0, b - a, w, -0.012, o.t || 0.016, { r: 0.012, b: 0.008, steps: 1, wear: 0.7 });
        use('trim', 1.1);
        F.row(-(b - a) / 2 + 0.06, 0, (b - a) / 2 - 0.06, 0, o.t || 0.016, o.gap || 0.17, o.r || 0.019);
        S.F = keep;
      };
      for (let i = 0; i <= n; i++) {
        const ok = i < n && !over(S.world([x0 + (dx * L * (i + 0.5)) / n, y0 + (dy * L * (i + 0.5)) / n, 0.02]), w / 2 + 0.06);
        if (ok && from < 0) from = i;
        if (!ok && from >= 0) { lay((from * L) / n, (i * L) / n); from = -1; }
      }
    };
    /**
     * Armored grille: a bolted frame standing off the plate around a dark well, with
     * thick angled slats across x and a tie bar down the middle.
     */
    F.grille = (cx, cy, w, h, o) => {
      o = o || {};
      if (!clear(cx, cy, w, h, 0)) return false;
      const f = o.f || 0.07, H = o.H || 0.085, iw = w - 2 * f, ih = h - 2 * f;
      use('gap').plate(cx, cy, w + 0.03, h + 0.03, -0.01, 0.006, { r: 0.03, b: 0.003, plain: true, wear: 0 });
      use('hole').face([cx - iw / 2, cy - ih / 2, 0.012], [cx + iw / 2, cy - ih / 2, 0.012], [cx + iw / 2, cy + ih / 2, 0.012], [cx - iw / 2, cy + ih / 2, 0.012], [0, 0, 1]);
      use('paint', 0.95);
      for (const s of [-1, 1]) {
        S.plate(cx, cy + s * (h / 2 - f / 2), w, f, -0.01, H, { r: 0.015, b: 0.012, steps: 1, wear: 0.8 });
        S.plate(cx + s * (w / 2 - f / 2), cy, f, ih + 0.02, -0.01, H - 0.004, { r: 0.01, b: 0.01, steps: 1, wear: 0.8 });
      }
      const n = Math.max(3, Math.round(ih / (o.pitch || 0.12))), st = ih / n;
      use(o.slat || 'trim', 1.0);
      for (let i = 0; i < n; i++) {
        const y = cy - ih / 2 + (i + 0.5) * st, a = st * 0.42, t = H - 0.012;
        // Each slat leans over the next, its lip catching the light.
        S.sweep([[y + a, 0.015, 0.4], [y - a * 0.55, t, 0.95, 0.1], [y - a * 0.8, t + 0.004, 1.0, 0.4], [y - a, t - 0.012, 0.85, 0.3], [y + a * 0.6, 0.012, 0.4]], cx - iw / 2 - 0.005, cx + iw / 2 + 0.005, { closed: true, caps: false });
      }
      if (iw > 0.5) use('gun').plate(cx, cy, 0.04, ih, 0.01, H - 0.004, { r: 0.008, b: 0.008, steps: 1 });
      use('steel');
      const nb = Math.max(2, Math.round(w / 0.3));
      for (let i = 0; i <= nb; i++) for (const s of [-1, 1]) S.bolt(cx - w / 2 + f / 2 + ((w - f) * i) / nb, cy + s * (h / 2 - f / 2), H - 0.002, 0.014);
      return true;
    };
    /** Rolled tarpaulin lying along x (or y), cinched with leather straps. */
    F.roll = (cx, cy, len, R, upright) => {
      R = R || 0.14;
      if (!clear(cx, cy, upright ? R * 2 : len, upright ? len : R * 2)) return;
      const h = len / 2, W = (a, u, v) => (upright ? [cx + u, cy + a, R * 0.9 + v] : [cx + a, cy + u, R * 0.9 + v]);
      const pinch = (a) => Math.min(Math.abs(a - len * 0.3), Math.abs(a + len * 0.3));
      const at = (a, q, f) => {
        const d = pinch(a), e = Math.max(0, Math.min(1, (h - Math.abs(a)) / 0.07));
        const r = R * f * (0.86 + 0.2 * (1 - Math.exp(-(d * d) / 0.012))) * (0.86 + 0.14 * Math.sqrt(e)) * (1 + 0.04 * Math.sin(q * 3 + a * 7));
        return W(a, Math.cos(q) * r * 1.08, Math.max(-R * 0.92, Math.sin(q) * r * 0.92));
      };
      const ni = Math.max(12, Math.round(len / 0.07)), seg = 12;
      const A = (i) => -h + (len * i) / ni;
      use('cloth', 1.05).sheet(ni, seg, (i, j) => at(A(i), (j / seg) * TAU, 1).concat(0.7 + 0.35 * (1 - Math.exp(-(pinch(A(i)) ** 2) / 0.006)) + 0.06 * Math.sin(j * 2.1 + i)), (i) => W(A(i), 0, 0), true);
      const rings = [[1, 0, 1], [0.84, 0.012, 0.95], [0.7, -0.004, 0.55], [0.52, 0.01, 0.95], [0.36, -0.006, 0.55], [0.16, -0.015, 0.6], [0.02, -0.025, 0.35]];
      for (const e of [-1, 1]) S.sheet(6, seg, (i, j) => at(e * (h + rings[i][1]), (j / seg) * TAU, rings[i][0]).concat(rings[i][2]), () => W(0, 0, 0), true);
      use('leather');
      for (const c of [-0.3, 0.3]) {
        S.sheet(2, seg, (i, j) => at(len * c + (i - 1) * 0.028, (j / seg) * TAU, i === 1 ? 1.08 : 1.04), () => W(len * c, 0, 0), true);
      }
      use('brass', 0.8);
      for (const c of [-0.3, 0.3]) { const p = W(len * c, 0, R * 0.86); S.plate(p[0], p[1], 0.07, 0.07, p[2] - 0.01, p[2] + 0.012, { r: 0.01, b: 0.005, steps: 1 }); }
    };
    /** Planked ammunition box with battens, iron corners and a rope handle. */
    F.crate = (cx, cy, w, h, d) => {
      if (!clear(cx, cy, w, h)) return;
      use('wood2', 0.5).plate(cx, cy, w - 0.02, h - 0.02, 0, d - 0.01, { r: 0.01, b: 0.005, steps: 1 });
      const n = Math.max(2, Math.round(h / 0.14));
      for (let i = 0; i < n; i++) use('wood', 0.95 + 0.25 * hash(i + cx * 9)).plate(cx, cy - h / 2 + ((i + 0.5) * h) / n, w, h / n - 0.008, 0, d, { r: 0.008, b: 0.008, steps: 1, foot: 0.7 });
      use('wood2', 1.2);
      for (const s of [-1, 1]) S.plate(cx + s * w * 0.32, cy, 0.07, h + 0.03, 0, d + 0.022, { r: 0.008, b: 0.008, steps: 1 });
      use('gun');
      for (const s of [-1, 1]) for (const t of [-1, 1]) S.plate(cx + s * (w / 2 - 0.03), cy + t * (h / 2 - 0.03), 0.075, 0.075, d - 0.07, d + 0.008, { r: 0.01, b: 0.008, steps: 1 });
      use('rope').tube([[cx + w / 2 - 0.01, cy - 0.07, d * 0.6], [cx + w / 2 + 0.05, cy - 0.05, d * 0.45], [cx + w / 2 + 0.05, cy + 0.05, d * 0.45], [cx + w / 2 - 0.01, cy + 0.07, d * 0.6]], 0.014, 0.03, 6);
    };
    /** Towing eye: a bolted base, two cheeks and a hanging shackle. */
    F.shackle = (cx, cy) => {
      if (!clear(cx, cy, 0.26, 0.24, 0)) return;
      use('trim').plate(cx, cy, 0.26, 0.22, -0.01, 0.025, { r: 0.03, b: 0.01 });
      use('steel');
      for (const a of [-1, 1]) for (const b of [-1, 1]) S.bolt(cx + a * 0.1, cy + b * 0.08, 0.024, 0.014);
      use('gun');
      for (const s of [-1, 1]) S.plate(cx + s * 0.05, cy, 0.035, 0.13, 0.02, 0.14, { r: 0.012, b: 0.012, steps: 1 });
      use('steel', 1.2).turn([cx, cy, 0.1], [1, 0, 0], [[0, -0.1], [0.026, -0.1], [0.026, 0.1], [0, 0.1]], 6);
      use('gun', 1.3).tube([[cx, cy, 0.1], [cx, cy - 0.03, 0.19], [cx, cy - 0.12, 0.2], [cx, cy - 0.15, 0.13], [cx, cy - 0.08, 0.09], [cx, cy - 0.02, 0.09]], 0.022, 0.05, 6);
    };
    /** Bolted flange around a ball mount. */
    F.flange = (cx, cy, r) => {
      r = r || 0.15;
      use('trim', 1.1).turn([cx, cy, 0], [0, 0, 1], [[r, -0.01, 0.6], [r, 0.02, 1, 0.8], [r - 0.012, 0.032, 1.05, 0.8], [r * 0.72, 0.034, 0.9], [r * 0.66, 0.06, 1, 0.6], [r * 0.5, 0.06, 0.7]], 14);
      use('steel');
      for (let i = 0; i < 6; i++) { const a = ((i + 0.5) / 6) * TAU; S.bolt(cx + Math.cos(a) * r * 0.84, cy + Math.sin(a) * r * 0.84, 0.03, 0.012); }
    };
    /** Vision port with a hinged flap. */
    F.port = (cx, cy, w) => {
      w = w || 0.3;
      if (!clear(cx, cy, w + 0.12, 0.2, 0)) return;
      use('trim', 1.1).plate(cx, cy, w + 0.12, 0.17, -0.01, 0.035, { r: 0.03, b: 0.012 });
      use('hole').plate(cx, cy, w, 0.04, 0.03, 0.038, { r: 0.015, b: 0.002, steps: 2 });
      use('paint').plate(cx, cy + 0.1, w + 0.14, 0.035, -0.01, 0.075, { r: 0.01, b: 0.01, steps: 1, under: true });
      use('steel');
      for (const s of [-1, 1]) S.rivet(cx + s * (w / 2 + 0.03), cy, 0.035, 0.014);
    };
    /** Lifting eye. */
    F.eye = (cx, cy) => {
      if (!clear(cx, cy, 0.14, 0.1, 0)) return;
      use('trim').plate(cx, cy, 0.16, 0.1, -0.01, 0.02, { r: 0.02, b: 0.008, steps: 1 });
      use('gun', 1.2).tube([[cx - 0.05, cy, 0.01], [cx - 0.05, cy, 0.09], [cx + 0.05, cy, 0.09], [cx + 0.05, cy, 0.01]], 0.018, 0.04, 8);
    };
    /** Spare track shoes clamped side by side along y. */
    F.spares = (cx, cy, w, n) => {
      const pitch = 0.2;
      if (!clear(cx, cy, w, n * pitch)) return;
      const T = shoe(w, pitch, N.id, false), c = N.link.c;
      for (let i = 0; i < n; i++) {
        const y = cy + (i - (n - 1) / 2) * pitch, t = 0.9 + 0.3 * hash(i + cx);
        S.m = { kind: 3, c: [c.r, c.g, c.b], camo: 1, sc: 0.5 }; S.tone = t; S.uo = hash(i * 3.1); S.vo = hash(i * 7.7);
        const k = (j) => ({ p: [cx + T[j], y + T[j + 1], 0.03 + T[j + 2]], n: [T[j + 3], T[j + 4], T[j + 5]], e: [T[j + 6], T[j + 7], T[j + 8], 20 + T[j + 9] * 0.6], w: 0.5, uv: [T[j], T[j + 1] + T[j + 2]] });
        for (let j = 0; j < T.length; j += 30) if (T[j + 2] > -0.03 && T[j + 12] > -0.03 && T[j + 22] > -0.03) S.tri(k(j), k(j + 10), k(j + 20));
      }
      use('gun');
      for (const s of [-1, 1]) {
        const x = cx + s * w * 0.28, e = (n * pitch) / 2 + 0.04;
        S.tube([[x, cy - e, 0], [x, cy - e, 0.125], [x, cy + e, 0.125], [x, cy + e, 0]], 0.014, 0.03, 6);
      }
    };
    /** Footstep: a bent rung standing off the plate. */
    F.rung = (cx, cy, w) => {
      if (!clear(cx, cy, w, 0.1, 0)) return;
      use('steel', 0.9).tube([[cx - w / 2, cy, -0.01], [cx - w / 2, cy, 0.1], [cx + w / 2, cy, 0.1], [cx + w / 2, cy, -0.01]], 0.018, 0.04, 8);
    };
    return F;
  }

  // Faces of the hull.
  /** Deck at height y: local x is x, local y runs forward (-z). */
  const deck = (S, y) => S.on([0, y, 0], [0, 1, 0], [0, 0, -1]);
  /** Rear slope from (z0, y0) at the top to (z1, y1) below. Local y = 0 at the top, negative downward. */
  const slope = (S, z0, y0, z1, y1) => S.on([0, y0, z0], [0, z1 - z0, y0 - y1], [0, y0 - y1, z0 - z1]);
  const rear = (S, z) => S.on([0, 0, z], [0, 0, 1], [0, 1, 0]);
  /** Flank at |x|: local x runs toward the rear on the left and forward on the right; use fx(s, z). */
  const flank = (S, s, x) => S.on([s * x, 0, 0], [s, 0, 0], [0, 1, 0]);
  const fx = (s, z) => -s * z;

  /** Chain of oval links between two points in the hull's frame, sagging by `sag`. */
  function chain(S, F, a, b, sag) {
    const L = Math.hypot(...sub(b, a)), n = Math.max(3, Math.round(L / 0.085));
    const at = (t) => add(add(a, sub(b, a), t), [0, -sag * 4 * t * (1 - t), 0]);
    F.use('gun', 1.4);
    for (let i = 0; i < n; i++) {
      const c = at((i + 0.5) / n), d = norm(sub(at((i + 1) / n), at(i / n)));
      let u = norm(cross(d, [1, 0, 0]));
      if (i % 2) u = cross(d, u);
      const ring = [];
      for (let k = 0; k <= 6; k++) { const q = (k / 6) * TAU; ring.push(add(add(c, d, Math.cos(q) * 0.058), u, Math.sin(q) * 0.03)); }
      S.tube(ring, 0.013, 0, 4);
    }
  }

  /** Turned and bolted axle boss on a flank. */
  function boss(S, F, x, y, r) {
    F.use('trim', 1.05).turn([x, y, 0], [0, 0, 1], [[r + 0.05, -0.01, 0.6], [r + 0.05, 0.02, 1, 0.8], [r + 0.035, 0.035, 1, 0.8], [r, 0.035, 0.8], [r - 0.01, 0.07, 1, 0.6], [r - 0.04, 0.085, 1.05, 0.6], [r * 0.5, 0.09, 1]], 16);
    F.use('steel').turn([x, y, 0.08], [0, 0, 1], [[r * 0.45, 0, 0.7], [r * 0.42, 0.04, 1.1], [r * 0.3, 0.055, 1.2], [0, 0.055, 1.2]], 12);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; S.bolt(x + Math.cos(a) * r * 0.72, y + Math.sin(a) * r * 0.72, 0.085, 0.014); }
  }

  /** What every rhomboid shares: straps round the rear plate, towing eyes, axle bosses and rivets. */
  function rhomboid(S, F, L, H, gap, w) {
    const b = L / 2, deckY = H - 0.3, hw = gap - w / 2, len = Math.hypot(0.6, deckY - 1.0), outer = gap + w / 2 + 0.035;
    slope(S, b - 1.3, deckY, b - 0.7, 1.0);
    for (const s of [-1, 1]) F.strap(s * (hw - 0.08), -0.04, s * (hw - 0.08), -len + 0.04, 0.1);
    F.strap(-hw + 0.14, -0.07, hw - 0.14, -0.07, 0.1);
    F.strap(-hw + 0.14, -len + 0.07, hw - 0.14, -len + 0.07, 0.1);
    slope(S, b - 0.7, 1.0, b - 1.6, 0.45);
    for (const s of [-1, 1]) F.shackle(s * hw * 0.55, -0.2);
    for (const s of [-1, 1]) {
      flank(S, s, outer);
      boss(S, F, fx(s, b - 0.42), H * 0.42, 0.17);
      F.use('trim', 1.1);
      F.row(fx(s, -b + 1.5), H - 0.17, fx(s, b - 1.6), H - 0.17, 0, 0.22, 0.02);
      F.row(fx(s, -b + 2.5), 0.24, fx(s, b - 2.1), 0.24, 0, 0.22, 0.02);
    }
    return { b, deckY, hw, len, rear: () => slope(S, b - 1.3, deckY, b - 0.7, 1.0) };
  }
  const axle = (L, H, outer) => (kind, x, y, z) => (kind === 1 || kind === 2) && Math.abs(x) > outer - 0.055 && Math.abs(x) < outer + 0.105 && Math.hypot(z - (L / 2 - 0.42), y - H * 0.42) < 0.2;

  // ---------- each tank ----------
  // drop(kind, x, y, z): original triangles whose middle lies there make way.
  const DRESS = {
    'usa:combatTank': {
      *make(S, F) {
        const y = 2.7;
        deck(S, y);
        yield;
        // Cover straps along both deck edges and across the joints.
        for (const s of [-1, 1]) F.strap(s * 0.82, -3.05, s * 0.82, 2.55, 0.1);
        F.strap(-0.76, -3.03, 0.76, -3.03, 0.1);
        F.strap(-0.76, 1.15, 0.76, 1.15, 0.1);
        F.strap(-0.76, -1.42, 0.76, -1.42, 0.1);
        yield;
        // Boiler grilles either side of the middle, and the crew hatch ahead of them.
        F.grille(0.08, -0.8, 1.24, 0.92, { f: 0.08, H: 0.1, pitch: 0.13 });
        F.hatch(-0.38, 0.45, 0.6, 0.84, { side: -1 });
        F.cover(0.42, 0.7, 0.22);
        yield;
        // Stowage behind the stacks.
        F.roll(0, -2.74, 1.4, 0.16);
        F.crate(-0.4, -2.3, 0.56, 0.4, 0.26);
        F.crate(0.42, -2.3, 0.5, 0.36, 0.2);
        for (const s of [-1, 1]) {
          // Bolted collars under the stacks.
          F.use('steel');
          for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; S.bolt(s * 0.5 + Math.cos(a) * 0.2, -1.8 + Math.sin(a) * 0.2, 0.05, 0.014); }
        }
        yield;
        // Rear of the cupola.
        rear(S, -1.3);
        F.port(0, 2.93, 0.4);
        yield;
        // Rear plate.
        slope(S, 3.1, 2.7, 3.5, 1.2);
        for (const s of [-1, 1]) F.strap(s * 0.82, -0.05, s * 0.82, -1.5, 0.1);
        F.strap(-0.76, -0.08, 0.76, -0.08, 0.1);
        F.strap(-0.76, -1.47, 0.76, -1.47, 0.1);
        F.hatch(0.4, -0.72, 0.56, 0.86, { side: 1 });
        F.spares(-0.4, -1.16, 0.56, 2);
        yield;
        // Towing eyes under the plate.
        slope(S, 3.5, 1.2, 2.7, 0.5);
        for (const s of [-1, 1]) F.shackle(s * 0.5, -0.2);
        yield;
        // Flanks: straps, rivets and axle bosses.
        yield;
        for (const s of [-1, 1]) {
          flank(S, s, 1.535);
          boss(S, F, fx(s, 3.7), 1.1, 0.16);
          F.use('trim', 1.1);
          F.row(fx(s, -2.9), 2.44, fx(s, 3.0), 2.44, 0, 0.2, 0.02);
          F.row(fx(s, -1.7), 0.24, fx(s, 2.4), 0.24, 0, 0.2, 0.02);
          F.row(fx(s, 1.5), 0.65, fx(s, 1.5), 2.05, 0.015, 0.2, 0.02);
          F.row(fx(s, 2.1), 0.65, fx(s, 2.1), 2.05, 0.015, 0.2, 0.02);
          F.strap(fx(s, 3.02), 2.4, fx(s, 3.55), 1.45, 0.09);
          F.cover(fx(s, 2.75), 1.35, 0.2);
          F.flange(fx(s, 0.9), 1.5, 0.14);
          // Sponson roof.
          deck(S, 2.1);
          F.cover(s * 1.8, -0.25, 0.15);
        }
      },
    },
    'ger:combatTank': {
      drop(kind, x, y, z) {
        if ((kind === 6 || kind === 1) && y > 2.72 && y < 2.83 && z > 1.15 && z < 2.25 && Math.abs(x) < 1.1) return true;
        return kind === 2 && y > 0.9 && y < 1.1 && z > 3.6 && Math.abs(x - 0.5) < 0.1;
      },
      *make(S, F) {
        const y = 2.75;
        deck(S, y);
        for (const s of [-1, 1]) F.grille(s * 0.62, -1.72, 1.02, 1.06, { f: 0.08, H: 0.1, pitch: 0.13 });
        for (const s of [-1, 1]) F.strap(s * 1.18, -2.7, s * 1.18, 2.7, 0.1);
        F.strap(-1.12, -2.68, 1.12, -2.68, 0.1);
        F.strap(-1.12, 2.68, 1.12, 2.68, 0.1);
        F.roll(-0.35, -2.45, 1.3, 0.13);
        F.crate(0.62, -2.45, 0.42, 0.28, 0.22);
        F.hatch(-0.55, 1.75, 0.7, 0.8, { side: -1 });
        F.hatch(0.55, 1.75, 0.7, 0.8, { side: 1 });
        F.strap(-1.12, 1.15, 1.12, 1.15, 0.1);
        F.strap(-1.12, 2.35, 1.12, 2.35, 0.1);
        for (const s of [-1, 1]) { F.eye(s * 1.0, 2.5); F.cover(s * 1.0, 0.3, 0.11); }
        yield;
        // Rear of the cupola: a hatch with a vision port.
        yield;
        rear(S, 0.75);
        F.hatch(0, 3.05, 0.8, 0.38, { side: -1 });
        F.use('trim', 1.1);
        F.row(-0.64, 2.8, 0.64, 2.8, 0, 0.16);
        yield;
        // Sloping rear roof.
        yield;
        slope(S, 2.75, 2.75, 3.65, 2.2);
        F.strap(-1.15, -0.07, 1.15, -0.07, 0.1);
        F.strap(-0.6, -0.98, 0.6, -0.98, 0.1);
        for (const s of [-1, 1]) F.strap(s * 1.16, -0.1, s * 0.6, -0.95, 0.09);
        F.hatch(0, -0.52, 0.8, 0.56, { side: -1 });
        yield;
        // Rear wall.
        yield;
        rear(S, 3.65);
        for (const s of [-1, 1]) { F.flange(s * 0.4, 1.6, 0.16); F.shackle(s * 0.52, 1.16); F.strap(s * 0.78, 0.95, s * 0.78, 2.0, 0.09); }
        F.strap(-0.72, 0.95, 0.72, 0.95, 0.09);
        F.cover(0, 1.24, 0.16);
        yield;
        // Shoulders: riveted straps over the joints of the sloped plates.
        for (const s of [-1, 1]) {
          S.on([s * 1.55, 2.05, 0], [s * 0.7, 0.3, 0], [-s * 0.3, 0.7, 0]);
          for (let i = 0; i < 5; i++) { const z = fx(s, -2.65 + (i * 5.3) / 4); F.strap(z, 0.06, z, 0.72, 0.09); }
          F.strap(-2.7, 0.7, 2.7, 0.7, 0.09);
          flank(S, s, 1.55);
          for (let i = 0; i < 5; i++) { const z = fx(s, -2.65 + (i * 5.3) / 4); F.use('trim', 1.1); F.row(z, 1.0, z, 1.95, 0.02, 0.19, 0.02); }
          F.flange(fx(s, -0.7 * s), 1.65, 0.14);
          F.flange(fx(s, -2.2 * s), 1.65, 0.14);
          F.rung(fx(s, 0.5 * s), 0.98, 0.3);
        }
      },
    },
    'usa:siegeTank': {
      drop: axle(9.2, 2.6, 1.615),
      *make(S, F) {
        const R = rhomboid(S, F, 9.2, 2.6, 1.25, 0.66);
        yield;
        R.rear();
        F.hatch(-0.36, -1.0, 0.56, 0.5, { side: -1 });
        F.grille(0.38, -1.0, 0.6, 0.52, { f: 0.065, H: 0.075, pitch: 0.13 });
        yield;
        deck(S, R.deckY);
        F.grille(0, -1.75, 0.62, 1.5, { f: 0.07, H: 0.09, pitch: 0.13 });
        F.roll(0, -3.08, 1.5, 0.14);
        F.strap(-0.86, -1.0, 0.86, -1.0, 0.1);
        deck(S, 3.15);
        for (const s of [-1, 1]) { F.strap(s * 0.88, 0.25, s * 0.88, 1.75, 0.09); F.eye(s * 0.7, 1.6); }
      },
    },
    'ger:siegeTank': {
      drop(kind, x, y, z) {
        if ((kind === 6 || kind === 1) && y > 3.02 && y < 3.14 && z > 0.05 && z < 1.55 && Math.abs(x) < 0.9) return true;
        return axle(9.6, 2.9, 1.81)(kind, x, y, z);
      },
      *make(S, F) {
        const R = rhomboid(S, F, 9.6, 2.9, 1.4, 0.75);
        yield;
        R.rear();
        F.hatch(-0.4, -1.2, 0.62, 0.6, { side: -1 });
        F.grille(0.42, -1.2, 0.66, 0.64, { f: 0.07, H: 0.08, pitch: 0.13 });
        yield;
        deck(S, 3.05);
        for (const s of [-1, 1]) { F.grille(s * 0.5, -0.8, 0.8, 1.5, { f: 0.08, H: 0.1, pitch: 0.14 }); F.strap(s * 0.95, -1.7, s * 0.95, -3.0, 0.08); }
        F.cover(0, -2.25, 0.2);
        F.roll(-0.15, -2.85, 1.3, 0.14);
        F.strap(-0.9, 0.4, 0.9, 0.4, 0.1);
        for (const s of [-1, 1]) F.cover(s * 0.55, 0.75, 0.2);
      },
    },
    'uk:siegeTank': {
      drop: axle(8.0, 2.45, 1.535),
      *make(S, F) {
        const R = rhomboid(S, F, 8.0, 2.45, 1.2, 0.6);
        yield;
        R.rear();
        F.hatch(-0.34, -0.92, 0.56, 0.44, { side: -1 });
        F.grille(0.38, -0.92, 0.56, 0.46, { f: 0.06, H: 0.07, pitch: 0.12 });
        yield;
        deck(S, R.deckY);
        F.grille(-0.25, 0.1, 0.8, 1.2, { f: 0.07, H: 0.09, pitch: 0.13 });
        F.hatch(0.15, -1.4, 0.7, 0.7, { side: 1 });
        F.roll(0, -2.08, 1.3, 0.14);
        rear(S, -1.55);
        F.hatch(0, 2.5, 0.64, 0.46, { side: -1 });
      },
    },
    'uk:combatTank': {
      drop(kind, x, y, z) {
        // The plain rods that stood for the unditching chains, and the rear axle ends.
        if (kind === 3 && Math.abs(Math.abs(x) - 1.15) < 0.05 && y > 2.4 && y < 2.8 && z > -0.2 && z < 0.9) return true;
        return axle(7.8, 2.35, 1.515)(kind, x, y, z);
      },
      *make(S, F) {
        const y = 2.05;
        deck(S, y);
        F.hatch(0.05, -0.1, 0.46, 0.9, { side: -1 });
        F.grille(0, 1.12, 1.2, 0.42, { H: 0.07, f: 0.06, pitch: 0.1 });
        F.strap(-0.78, -2.53, 0.78, -2.53, 0.1);
        for (const s of [-1, 1]) F.strap(s * 0.66, -2.45, s * 0.66, -1.3, 0.1);
        F.cover(0.05, -0.95, 0.16);
        yield;
        // Cupola roof: a hatch behind the number.
        yield;
        deck(S, 2.945);
        F.hatch(0.05, -1.87, 0.6, 0.38, { side: 1 });
        yield;
        // Rear of the cupola and of the cab.
        yield;
        rear(S, 2.15);
        F.port(0, 2.7, 0.36);
        F.use('trim', 1.1);
        F.row(-0.34, 2.1, 0.34, 2.1, 0, 0.17);
        rear(S, -1.45);
        F.hatch(0, 2.38, 0.6, 0.44, { side: -1 });
        yield;
        // Rear plate.
        rhomboid(S, F, 7.8, 2.35, 1.15, 0.66).rear();
        F.hatch(-0.3, -0.6, 0.56, 0.78, { side: -1 });
        F.grille(0.37, -0.6, 0.5, 0.8, { f: 0.065, H: 0.075, pitch: 0.13 });
        yield;
        // Unditching gear: iron shoes on the beam ends, real chains and braced rails.
        S.free();
        const by = 2.82, bz = 0.85;
        for (const s of [-1, 1]) {
          chain(S, F, [s * 1.15, 2.7, bz - 0.12], [s * 1.15, 2.44, bz - 1.0], 0.05);
          F.use('gun', 1.2).turn([s * 1.15, 2.7, bz - 0.12], [0, 0, 1], [[0.04, -0.06], [0.04, 0.0]], 8);
          S.on([s * 1.665, by, bz], [s, 0, 0], [0, 1, 0]);
          F.use('gun', 1.2).plate(0, 0, 0.3, 0.26, -0.1, 0.012, { r: 0.04, b: 0.015 });
          F.use('steel');
          for (const a of [-1, 1]) for (const b of [-1, 1]) S.bolt(a * 0.09, b * 0.07, 0.01, 0.016);
          S.free();
          // Braces and feet for the rail posts.
          for (const [z, d] of [[-0.35, 1], [1.2, -1]]) {
            F.use('steel', 0.9).tube([[s * 0.7, 2.1, z + d * 0.4], [s * 0.7, 2.64, z]], 0.022, 0, 6);
            deck(S, y);
            F.use('gun').plate(s * 0.7, -z, 0.14, 0.16, -0.01, 0.025, { r: 0.02, b: 0.008, steps: 1 });
            S.free();
          }
          flank(S, s, 1.515);
          F.strap(fx(s, 2.4), 2.15, fx(s, 3.3), 1.32, 0.09);
          deck(S, 2.0);
          F.cover(s * 1.86, 0.25, 0.17);
          S.free();
        }
      },
    },
  };

  // ---------- putting it together ----------
  function* join(THREE, geo, drop, S) {
    const A = geo.attributes, n = A.position.count;
    const keep = [];
    let kept = 0, from = -1;
    for (let t = 0; t <= n / 3; t++) {
      const ok = t < n / 3 && !drop[t];
      if (ok && from < 0) from = t;
      if (!ok && from >= 0) { keep.push(from * 3, t * 3); kept += (t - from) * 3; from = -1; }
    }
    const g = new THREE.BufferGeometry(), d = S.d, m = S.n;
    let off = 0;
    for (const [name, k] of ATTR) {
      if (!A[name]) { off += k; continue; }
      const a = new Float32Array((kept + m) * k), src = A[name].array;
      let o = 0;
      for (let r = 0; r < keep.length; r += 2) { a.set(src.subarray(keep[r] * k, keep[r + 1] * k), o); o += (keep[r + 1] - keep[r]) * k; }
      for (let i = 0, q = off; i < m; i++, q += STRIDE, o += k) for (let c = 0; c < k; c++) a[o + c] = d[q + c];
      g.setAttribute(name, new THREE.BufferAttribute(a, k));
      off += k;
      yield;
    }
    g.computeBoundingSphere();
    return g;
  }

  /**
   * Give the near hull of a piloted model its richer geometry, pausing now and then.
   * o: { id, type, N livery, spots() number spots }.
   */
  function* dressing(three, root, o) {
    const lod = root.children[0], hull = lod && lod.isLOD && lod.levels[0].object;
    if (!hull || !hull.isMesh) return;
    const geo = hull.geometry, A = geo.attributes;
    if (!ATTR.every(([name]) => A[name]) || geo.index) return;
    const key = o.id + ':' + o.type, had = kept.get(key);
    if (had && made.get(had).attributes.position.count === A.position.count) { hull.geometry = had; return; }
    const P = A.position.array, Sf = A.surf.array, R = A.run.array;
    const drop = new Uint8Array(P.length / 9);
    const S = new Sink(60000);
    const open = o.treads && Math.max(...o.treads[0].pts.map((q) => q[1])) < 1.5 && (o.id === 'usa' || (o.id === 'ger' && (o.type === 'combatTank' || o.type === 'harvester')));
    for (const t of linksOf(A)) {
      const T = shoe(t.w, t.pitch, o.id, open);
      for (const l of t.links) drop.fill(1, l.i0 / 3, l.i1 / 3);
      layShoes(S, t, T);
      yield;
    }
    const plan = DRESS[o.id + ':' + o.type];
    if (plan) {
      if (plan.drop) for (let t = 0; t < drop.length; t++) {
        const i = t * 3;
        if (drop[t] || R[i * 4 + 3]) continue;
        const q = i * 3;
        if (plan.drop(Math.round(Sf[i * 4]), (P[q] + P[q + 3] + P[q + 6]) / 3, (P[q + 1] + P[q + 4] + P[q + 7]) / 3, (P[q + 2] + P[q + 5] + P[q + 8]) / 3)) drop[t] = 1;
      }
      yield;
      const F = fittings(S, o.N, o.spots ? o.spots() : []);
      yield* plan.make(S, F);
      yield;
    }
    if (!S.n) return;
    const g = yield* join(three, geo, drop, S);
    made.set(g, geo);
    kept.set(key, g);
    hull.geometry = g;
  }
  const made = new WeakMap(), kept = new Map();

  D.FPOwnHull = {
    dressing,
    finish,
    /** Whether this model gets fittings, and so needs its number spots first. */
    fits: (id, type) => !!DRESS[id + ':' + type],
    /** The plain geometry a dressed hull was made from. */
    plain: (geo) => made.get(geo) || null,
    kit: { ATTR, STRIDE, Sink, fittings, join, boss, deck, slope, rear, flank, fx, sub, add, cross, dot, norm },
  };
})(typeof window !== 'undefined' ? window : globalThis);
