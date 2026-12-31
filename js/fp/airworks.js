/* global Dune2 */
/**
 * Gun turrets, long range towers, walls and repair yards as seen from the ornithopter.
 *
 * The shapes are those the tank view draws (js/fp/works.js), built here with a kit of
 * their own that suits the air: turrets take the lighter copy, rods, rungs, rails and
 * other slivers too thin to hold still in flight are left out or given body, and faces
 * that look only down are dropped. What reads from above is built up in their place:
 * cupolas with vision blocks, bolted roof plates and recognition bands on turret roofs,
 * a ring of house colour on each emplacement, jointed copings and deck fittings on
 * walls, seamed sheet roofs, kerbed walkways and a heavier crane on repair yards.
 *
 * Everything goes into the meshes the model already has, so no draw call and no shader
 * is added. js/fp/airroofs.js wears the result, which keeps each building's own damage
 * and hands the shared model back to the inset and on landing.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const BASE = 0.8, TAU = Math.PI * 2, UP = [0, 1, 0];
  const THIN = 0.13; // metres: nothing narrower stands free
  const FAR = 120; // metres beyond which the smaller fittings are left out
  const stats = { built: 0, ms: 0, worst: 0, tris: 0, dropped: 0 };
  const shades = new Map();
  let probe = null;

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const across = (dir) => { const a = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : UP)); return [a, cross(dir, a)]; };

  // ---------- the kit js/fp/works.js builds with ----------

  /** Collects parts with the interface of the kit in js/fp/dress.js. */
  function Kit(L, lift, opt) {
    this.L = L; this.lift = lift || 0; this.opt = opt || {}; this.parts = []; this.out = new Map(); this.n = 0; this.seed = 0.37; this.mine = false;
  }
  const KP = Kit.prototype;
  KP.begin = function (mat, kind) {
    this.seed = (this.seed + 0.6180339887) % 1;
    this.cur = { mat, kind: kind || 'plain', t: [], seed: this.seed, fine: !!this.fine, mine: this.mine };
    if (this.traits) Object.assign(this.cur, this.traits);
    return this;
  };
  KP.tri = function (a, b, c, na, nb, nc) {
    const g = cross(sub(b, a), sub(c, a));
    if (!na) na = nb = nc = unit(g);
    else if (dot(g, na) + dot(g, nb) + dot(g, nc) < 0) { let t = b; b = c; c = t; t = nb; nb = nc; nc = t; }
    this.cur.t.push(a, na, b, nb, c, nc);
  };
  KP.quad = function (a, b, c, d, n, nb, nc, nd) {
    if (n && !nb) nb = nc = nd = n;
    this.tri(a, b, c, n, nb, nc); this.tri(a, c, d, n, nc, nd);
  };
  KP.end = function () {
    const P = this.cur, t = P.t;
    if (!t.length || P.fine) return;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < t.length; i += 2) for (let k = 0; k < 3; k++) { const v = t[i][k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    P.lo = lo; P.hi = hi;
    P.size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    P.mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    if (!P.mine && this.opt.sift && this.opt.sift(P) === false) { stats.dropped++; return; }
    this.parts.push(P);
  };
  KP.hexa = function (mat, c, X, Y, Z, kind, skip) {
    const A = [X, Y, Z];
    if (!this.mine) {
      // Slivers that stand free would crawl; broad flat plates stay.
      const e = A.map((a) => Math.hypot(a[0], a[1], a[2]) * 2).sort((p, q) => p - q);
      if (e[1] < (this.opt.thin || THIN) || e[2] < (this.opt.small || 0.3)) { stats.dropped++; return; }
    }
    this.begin(mat, kind);
    for (let i = 0; i < 3; i++) {
      const N = A[i], S = A[(i + 1) % 3], T = A[(i + 2) % 3], n = unit(N);
      for (const s of [1, -1]) {
        if (skip && skip & (1 << (i * 2 + (s < 0 ? 1 : 0)))) continue;
        const o = add(c, N, s), nn = s > 0 ? n : mul(n, -1);
        this.quad(add(add(o, S, -1), T, -1), add(add(o, S, 1), T, -1), add(add(o, S, 1), T, 1), add(add(o, S, -1), T, 1), nn);
      }
    }
    this.end();
  };
  KP.box = function (mat, w, h, d, x, y, z, kind) { this.hexa(mat, [x, y, z], [w / 2, 0, 0], [0, h / 2, 0], [0, 0, d / 2], kind || 'box'); };
  KP.thin = function (on, fn) { const was = this.fine; this.fine = was || on; fn(); this.fine = was; };
  KP.bar = function (mat, a, b, t, t2, side) {
    if (!this.mine && Math.max(t, t2 || t) < (this.opt.thin || THIN)) { stats.dropped++; return; }
    const d = sub(b, a), dir = unit(d);
    let [s, q] = across(dir);
    if (side) { s = unit(add(side, dir, -dot(side, dir))); q = cross(dir, s); }
    this.hexa(mat, add(a, d, 0.5), mul(s, t / 2), mul(q, (t2 || t) / 2), mul(d, 0.5), 'plain', 48);
  };
  KP.cyl = function (mat, a, b, r0, r1, seg, caps) {
    if (r1 == null) r1 = r0;
    const r = Math.max(r0, r1);
    if (!this.mine) {
      if (r < 0.07) { stats.dropped++; return; }
      if (r < 0.1) { r0 *= 0.1 / r; r1 *= 0.1 / r; }
    }
    seg = Math.min(seg || 10, r < 0.25 ? 6 : r < 0.6 ? 8 : 12); caps = caps == null ? 3 : caps;
    const d = sub(b, a), len = Math.hypot(d[0], d[1], d[2]), dir = unit(d), [s, q] = across(dir);
    this.begin(mat, Math.abs(dir[1]) > 0.999 ? 'drum' : 'plain');
    const ring = (i) => add(mul(s, Math.cos((i / seg) * TAU)), q, Math.sin((i / seg) * TAU));
    const lean = (r0 - r1) / len, back = mul(dir, -1);
    for (let i = 0; i < seg; i++) {
      const u = ring(i), v = ring(i + 1), nu = unit(add(u, dir, lean)), nv = unit(add(v, dir, lean));
      const a1 = add(a, u, r0), a2 = add(a, v, r0), b1 = add(b, u, r1), b2 = add(b, v, r1);
      if (r1 > 0) this.quad(a1, a2, b2, b1, nu, nv, nv, nu); else this.tri(a1, a2, b, nu, nv, unit(add(nu, nv)));
      if (caps & 1) this.tri(a, a1, a2, back, back, back);
      if (caps & 2 && r1 > 0) this.tri(b, b1, b2, dir, dir, dir);
    }
    this.end();
  };
  KP.lathe = function (mat, x, y, z, pts, seg, a0 = 0, a1 = TAU) {
    if (!this.mine) {
      // Drums and bottles lose their hoops.
      let r = 0, h = 0; for (const p of pts) { r = Math.max(r, p[0]); h = Math.max(h, p[1]); }
      if (pts.length > 5) pts = [[r, 0], [r, h], [0, h]];
      seg = Math.min(seg, 8);
    }
    this.begin(mat, a1 - a0 > 6 ? 'drum' : 'plain');
    for (let j = 0; j < pts.length - 1; j++) {
      const [r0, y0] = pts[j], [r1, y1] = pts[j + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = -(r1 - r0) / l;
      for (let i = 0; i < seg; i++) {
        const t0 = a0 + ((a1 - a0) * i) / seg, t1 = a0 + ((a1 - a0) * (i + 1)) / seg;
        const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const n0 = [c0 * nr, ny, s0 * nr], n1 = [c1 * nr, ny, s1 * nr];
        const A = [x + c0 * r0, y + y0, z + s0 * r0], B = [x + c1 * r0, y + y0, z + s1 * r0], C = [x + c1 * r1, y + y1, z + s1 * r1], E = [x + c0 * r1, y + y1, z + s1 * r1];
        if (r1 === 0) this.tri(A, B, C, n0, n1, n1); else if (r0 === 0) this.tri(A, C, E, n0, n1, n0); else this.quad(A, B, C, E, n0, n1, n1, n0);
      }
    }
    this.end();
  };
  KP.rod = function () { stats.dropped++; };
  KP.hoop = function () { stats.dropped++; };
  KP.pipe = function (mat, pts, r) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = unit(sub(b, a));
      this.cyl(mat, i ? add(a, d, -r) : a, i < pts.length - 2 ? add(b, d, r) : b, r, r, 6, 0);
    }
  };
  KP.strip = function (mat, a, b, c, d, n) { this.begin(mat, 'plain'); this.quad(a, b, c, d, n); this.end(); };
  KP.prism = function (mat, pts, ext) {
    this.begin(mat, 'plain');
    const mid = pts.reduce((m, p) => add(m, p, 1 / pts.length), [0, 0, 0]), c = add(mid, ext, 0.5), far = pts.map((p) => add(p, ext));
    const face = (a, b, e, f) => {
      let n = unit(cross(sub(b, a), sub(e, a)));
      if (dot(n, sub(add(a, sub(e, a), 0.5), c)) < 0) n = mul(n, -1);
      if (f) this.quad(a, b, e, f, n); else this.tri(a, b, e, n, n, n);
    };
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; face(pts[i], pts[j], far[j], far[i]); }
    for (let i = 1; i < pts.length - 1; i++) { face(pts[0], pts[i], pts[i + 1]); face(far[0], far[i], far[i + 1]); }
    this.end();
  };
  KP.pane = function (mat, c, n, w, h) {
    const t = unit(cross(UP, n));
    this.begin(mat, 'box');
    this.quad(add(add(c, t, -w / 2), UP, -h / 2), add(add(c, t, w / 2), UP, -h / 2), add(add(c, t, w / 2), UP, h / 2), add(add(c, t, -w / 2), UP, h / 2), n);
    this.end();
  };

  /** Write the collected parts out as js/fp/airroofs.js merges them. */
  KP.write = function () { const job = this.writing(); for (;;) { const s = job.next(); if (s.done) return s.value; } };
  KP.writing = function* () {
    const O = this.opt;
    // Smaller fittings go last, so that from afar a shorter draw leaves them out.
    const minor = (P) => (O.minor ? O.minor(P) : false);
    const parts = this.parts.filter((P) => !minor(P)).concat(this.parts.filter(minor));
    for (let q = 0; q < parts.length; q += 40) { this.writeParts(parts, q, Math.min(parts.length, q + 40), minor); yield; }
    return this.out;
  };
  KP.writeParts = function (parts, from, to, minor) {
    const O = this.opt, plan = !this.lift && this.L.plan;
    for (let at = from; at < to; at++) {
      const P = parts[at];
      const { kind, t, seed, lo, hi, frame: F, shade, wear, sheet } = P;
      const mat = O.remap ? O.remap(P.mat) : P.mat, m = mat.m, col = mat.c;
      let B = this.out.get(m);
      if (!B) this.out.set(m, (B = { position: [], normal: [], uv: [], color: [], bPart: [], bBox: [], bPlan: [], aux: [], minor: 0 }));
      const n0 = B.position.length;
      const cx = P.mid[0], cz = P.mid[2], hx = Math.max(0.01, P.size[0] / 2), hz = Math.max(0.01, P.size[2] / 2);
      const sc = 1 / (m.userData.uvScale || 1), wrap = m.userData.wrap;
      const turns = kind === 'drum' && hx > 0.5 ? Math.max(1, Math.round(TAU * hx * sc)) : 0;
      const bx = kind === 'box' ? hx : kind === 'drum' ? -hx : -Math.min(0.4, hx), bz = kind === 'box' || kind === 'drum' ? hz : 0.6;
      for (let i = 0; i < t.length; i += 6) {
        const sx = (t[i + 1][0] + t[i + 3][0] + t[i + 5][0]) / 3, sy = (t[i + 1][1] + t[i + 3][1] + t[i + 5][1]) / 3, sz = (t[i + 1][2] + t[i + 3][2] + t[i + 5][2]) / 3;
        const fx = Math.abs(sx), fy = Math.abs(sy), fz = Math.abs(sz);
        if (O.hide && O.hide(sx, sy, sz, t[i], t[i + 2], t[i + 4], P)) continue;
        let a0 = 0;
        if (turns) for (let k = 0; k < 6; k += 2) { const q = t[i + k]; if (Math.hypot(q[0] - cx, q[2] - cz) > 1e-3) { a0 = Math.atan2(q[2] - cz, q[0] - cx); break; } }
        for (let k = 0; k < 6; k += 2) {
          const q = t[i + k], n = t[i + k + 1];
          let u, v;
          if (fx >= fy && fx >= fz) { u = q[2]; v = q[1]; } else if (fy >= fz) { u = q[0]; v = q[2]; } else { u = q[0]; v = q[1]; }
          u *= sc; v *= sc;
          if (turns && fy < 0.7) {
            let a = Math.hypot(q[0] - cx, q[2] - cz) < 1e-3 ? a0 : Math.atan2(q[2] - cz, q[0] - cx);
            if (a - a0 > Math.PI) a -= TAU; else if (a0 - a > Math.PI) a += TAU;
            u = (-a / TAU) * turns; v = q[1] * sc;
          }
          let fu = 0, fo = 0;
          if (F) {
            const r = sub(q, F.o);
            fu = dot(r, F.t); fo = dot(r, F.n);
            if (fy < 0.7) { u = (fu + (F.off || 0)) * sc; v = (F.up ? dot(r, F.up) : q[1]) * sc; }
          }
          if (!wrap) { u += seed * 3.1; v += seed * 1.7; }
          const k2 = shade ? shade(q, n) : 1;
          B.position.push(q[0], q[1], q[2]); B.normal.push(n[0], n[1], n[2]); B.uv.push(u, v);
          B.color.push(col.r * k2, col.g * k2, col.b * k2);
          B.aux.push(wear ? wear(q, n) : mat.wear != null ? mat.wear : 0.12, q[1] + this.lift, seed, mat.camo || 0);
          B.bPart.push(lo[1], hi[1], seed, this.lift);
          if (sheet) B.bBox.push(...sheet(q));
          else if (F && F.hw) {
            const hd = F.hd || 1.5, oo = Math.max(-hd, Math.min(hd, fo));
            if (Math.abs(F.n[0]) > Math.abs(F.n[2])) B.bBox.push(oo, fu, hd, F.hw); else B.bBox.push(fu, oo, F.hw, hd);
          } else B.bBox.push(q[0] - cx, q[2] - cz, bx, bz);
          if (plan && !this.noPlan) B.bPlan.push((plan.ox + (q[0] / plan.ext + 0.5) * 64) / 1024, (plan.oy + (q[2] / plan.ext + 0.5) * 64) / 1024, 1, mat.glaze ? -1 : 0);
          else B.bPlan.push(0, 0, 0, mat.glaze ? -1 : 0);
          this.n++;
        }
      }
      if (minor(P)) B.minor += (B.position.length - n0) / 3;
    }
  };

  function wallFrame(K, cx, cz, hx, hz, f) {
    const s = f & 1 ? -1 : 1, n = f < 2 ? [0, 0, s] : [s, 0, 0], t = f < 2 ? [1, 0, 0] : [0, 0, 1];
    const o0 = f < 2 ? [cx, 0, cz + s * hz] : [cx + s * hx, 0, cz];
    const at = (u, y, o) => [o0[0] + t[0] * u + n[0] * o, y, o0[2] + t[2] * u + n[2] * o];
    return {
      f, n, t, at,
      box(mat, u, y, len, h, a, b, kind) { K.hexa(mat, at(u, y, (a + b) / 2), mul(t, len / 2), [0, h / 2, 0], mul(n, (b - a) / 2), kind || 'box', 32); },
      solid(mat, u, y, len, h, a, b, kind) { K.hexa(mat, at(u, y, (a + b) / 2), mul(t, len / 2), [0, h / 2, 0], mul(n, (b - a) / 2), kind || 'box'); },
      run(mat, u0, u1, sec) { K.prism(mat, sec.map(([o, y]) => at(u0, y, o)), mul(t, u1 - u0)); },
    };
  }

  function worksKit() {
    return {
      THREE, BASE, Kit, sub, add, cross, dot, unit, UP, wallFrame, rng,
      louvre(W, C, u, y, w, h, o) { W.box(C.dark, u, y, w, h, 0, o); W.box(C.steel, u, y, w * 0.8, h * 0.7, o, o + 0.06); },
      cabinet(W, C, u, y, w, h, col) { W.box(col, u, y, w, h, 0.04, 0.4, 'plain'); W.box(C.steel, u, y + h / 2 + 0.04, w + 0.1, 0.08, 0.02, 0.48); },
      // Rungs and hoops would crawl in flight: the ladder is one plated run with its brackets.
      ladder(K, W, C, u, y0, y1, o) {
        K.mine = true;
        W.solid(C.steel, u, (y0 + y1) / 2, 0.6, y1 - y0, o - 0.1, o + 0.1);
        for (let y = y0 + 1.2; y < y1 - 0.5; y += 2.2) W.solid(C.iron, u, y, 0.7, 0.22, 0, o + 0.16);
        K.mine = false;
      },
    };
  }

  // ---------- paints ----------

  function paints(L) {
    const P = L.P, M = L.mats;
    const of = (m, c, k = 1) => ({ m, c: new THREE.Color(c).multiplyScalar(k) });
    return {
      wall: P.wall, wall2: P.wall2, stone: of(M.wall, '#8c7b64'), pale: of(M.wall, '#9c8a70'),
      steel: of(M.bsteel, '#46443f'), galv: of(M.bsteel, '#5c5a54'), dark: P.dark, iron: of(M.bsteel, '#34322e'), slat: of(M.bsteel, '#3c3a36'),
      clad: P.clad, clad2: P.clad2, tank: P.tank,
      olive: of(M.clad, '#6c6c56'), grey: of(M.clad, '#7a7a72'), cream: of(M.clad, '#948a76'), rust: of(M.clad, '#7a4a36'),
      ochre: of(M.clad, '#a88850', 0.8), wood: of(M.clad, '#7a6448'), green: of(M.clad, '#55645a'), blue: of(M.clad, '#5a6670'),
      glass: { m: M.bsteel, c: new THREE.Color('#3a4650'), glaze: true },
    };
  }
  const same = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 1e-4;

  /** The armour paints of js/fp/works.js, on material `arm`. */
  function armour(L, arm) {
    const col = (c) => new THREE.Color(c);
    const of = (c, k = 1, camo = 0, wear = 0.05) => ({ m: arm, c: col(c).multiplyScalar(k), camo, wear });
    const house = L.P.stripe.c.clone().multiplyScalar(1 / 0.8), hull = house.clone().lerp(col('#8a7a5e'), 0.18);
    return {
      hull: of(hull, 0.62, 0.5), hull2: of(hull.clone().lerp(col('#3e3a32'), 0.35), 0.55, 0.3), hull3: of(hull.clone().lerp(col('#a89878'), 0.2), 0.68, 0.3),
      band: of(house.clone().lerp(col('#d8ccb0'), 0.1), 0.8, 0, 0),
      trim: { m: arm, c: L.P.trim.c.clone().multiplyScalar(0.85), camo: 0, wear: 0 },
      gunm: of('#3a3834', 1, 0, 0.2), black: of('#0d0c0b', 1, 0, 0), canvas: of('#6e6248', 0.75, 0, 0), lens: of('#10161a', 1, 0, 0),
      olive: of('#5e6044', 0.8, 0, 0.1), chalk: of('#b8ae96', 0.8, 0, 0),
    };
  }

  // ---------- small shapes for what is added ----------

  /** A flat polygon facing up. */
  function lid(K, mat, pts, y, traits) {
    K.begin(mat, 'plain');
    if (traits) Object.assign(K.cur, traits);
    for (let i = 1; i < pts.length - 1; i++) K.tri([pts[0][0], y, pts[0][1]], [pts[i][0], y, pts[i][1]], [pts[i + 1][0], y, pts[i + 1][1]], UP, UP, UP);
    K.end();
  }
  const patch = (K, mat, x0, x1, z0, z1, y, traits) => lid(K, mat, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y, traits);
  /** A solid between two outlines of [x, z] at heights y0 and y1, open below. */
  function block(K, mat, A, y0, B, y1, kind, open) {
    K.begin(mat, kind || 'plain');
    const n = A.length, c = A.reduce((m, p) => [m[0] + p[0] / n, m[1] + p[1] / n], [0, 0]);
    const a = A.map((p) => [p[0], y0, p[1]]), b = B.map((p) => [p[0], y1, p[1]]);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      let nn = unit(cross(sub(a[j], a[i]), sub(b[i], a[i])));
      if (nn[0] * ((a[i][0] + a[j][0]) / 2 - c[0]) + nn[2] * ((a[i][2] + a[j][2]) / 2 - c[1]) < 0) nn = mul(nn, -1);
      K.quad(a[i], a[j], b[j], b[i], nn);
    }
    if (!open) for (let i = 1; i < n - 1; i++) K.tri(b[0], b[i], b[i + 1], UP, UP, UP);
    K.end();
  }
  const rect = (x, z, hx, hz) => [[x - hx, z - hz], [x + hx, z - hz], [x + hx, z + hz], [x - hx, z + hz]];
  const cube = (K, mat, w, h, d, x, y, z, kind) => block(K, mat, rect(x, z, w / 2, d / 2), y, rect(x, z, w / 2, d / 2), y + h, kind || 'box');
  const oct = (a) => { const r = a / Math.cos(Math.PI / 8), o = []; for (let i = 0; i < 8; i++) { const t = Math.PI / 8 + (i * Math.PI) / 4; o.push([Math.cos(t) * r, Math.sin(t) * r]); } return o; };
  /** An octagonal ring lying flat. */
  function ring8(K, mat, a0, a1, y) {
    const A = oct(a0), B = oct(a1);
    K.begin(mat, 'plain');
    for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; K.quad([A[i][0], y, A[i][1]], [A[j][0], y, A[j][1]], [B[j][0], y, B[j][1]], [B[i][0], y, B[i][1]], UP); }
    K.end();
  }
  /** One filled sack lying along t, pinched at its ends. */
  function bag(K, mat, c, t, h, w, ht) {
    const out = (a, b) => [[-1, 0], [-0.6, -1], [0.6, -1], [1, 0], [0.6, 1], [-0.6, 1]].map(([p, q]) => [c[0] + t[0] * a * p - t[2] * b * q, c[2] + t[2] * a * p + t[0] * b * q]);
    const was = K.traits;
    K.traits = Object.assign({}, was, { shade: (q) => (q[1] > c[1] + 0.05 ? 1.05 : 0.7) });
    block(K, mat, out(h, w), c[1], out(h * 0.78, w * 0.62), c[1] + ht);
    K.traits = was;
  }
  /** A row of sandbags, each its own tone. */
  function bags(K, C, x0, z0, x1, z1, y, R, rows = 1) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(2, Math.round(len / 0.95)), t = [(x1 - x0) / len, 0, (z1 - z0) / len], o = [-t[2], 0, t[0]];
    for (let r = 0; r < rows; r++) {
      const k = n - r, st = len / n;
      for (let i = 0; i < k; i++) {
        const s = (i + 0.5 + r * 0.5) * st, c = [x0 + t[0] * s, y + r * 0.24, z0 + t[2] * s], h = st / 2 + 0.02;
        bag(K, C.bags[Math.floor(R() * 3)], c, t, h, 0.3, 0.42);
      }
    }
  }

  // ---------- turrets ----------

  function emplacement(K, L, C, A, lrt, R) {
    // The lighter copy's breastworks are plain kerbs: lay them in sacks.
    const sack = new THREE.Color('#7d6c50');
    const kerbs = K.parts.filter((P) => P.mat.m === L.mats.wall && same(P.mat.c, sack));
    K.parts = K.parts.filter((P) => !kerbs.includes(P));
    for (const P of kerbs) {
      const foot = [];
      for (let i = 0; i < P.t.length; i += 2) { const q = P.t[i]; if (q[1] < P.lo[1] + 0.01 && !foot.some((f) => Math.hypot(f[0] - q[0], f[2] - q[2]) < 0.01)) foot.push(q); }
      if (foot.length !== 4) continue;
      // Pair each corner with its neighbour across the kerb.
      const a = foot[0], rest = foot.slice(1).sort((p, q) => Math.hypot(p[0] - a[0], p[2] - a[2]) - Math.hypot(q[0] - a[0], q[2] - a[2]));
      const e0 = mul(add(a, rest[0]), 0.5), e1 = mul(add(rest[1], rest[2]), 0.5), d = sub(e1, e0), len = Math.hypot(d[0], d[2]), t = unit(d);
      const c = mul(add(e0, e1), 0.5), h = P.size[1];
      bag(K, C.bags[Math.floor(R() * 3)], c, t, len / 2 + 0.03, 0.25, h * 0.55);
      bag(K, C.bags[Math.floor(R() * 3)], [c[0], c[1] + h * 0.5, c[2]], t, len / 2 - 0.06, 0.22, h * 0.55);
    }
    const top = BASE + (lrt ? 7 : 2.5), a = 3 * Math.cos(Math.PI / 8), ca = a + (lrt ? 0.62 : 0.3), y = lrt ? top : top + 0.01;
    // House colour laid round the coping, where it shows from the air.
    ring8(K, A.trim, ca - (lrt ? 0.5 : 0.32), ca - 0.1, y + 0.03);
    // The bed plate the head turns on, closed over.
    K.lathe(C.iron, 0, top, 0, [[2.2, 0.07], [1.9, 0.07]], 16);
    ring8(K, C.wall2, 1.9, a, top);
    if (lrt) {
      // Joints between the slabs of the gallery.
      K.begin(C.joint, 'plain');
      for (let i = 0; i < 8; i++) {
        const g = (i * Math.PI) / 4, c = Math.cos(g), s = Math.sin(g), w = 0.07, r0 = 2.25, r1 = ca - 0.5;
        const p = (r, o) => [c * r - s * o, y + 0.02, s * r + c * o];
        K.quad(p(r0, -w), p(r1, -w), p(r1, w), p(r0, w), UP);
      }
      K.end();
    }
  }

  /** What the lighter head of js/fp/works.js lacks when looked down on. */
  function roofOf(K, A, lrt, variant) {
    const roof = (lrt ? 1.62 : 1.5) + 0.08, cx = 0.55, cz = lrt ? 0.72 : 0.6;
    const sx = lrt ? 1.8 : 1.72, rz = lrt ? 2.05 : 1.9, fw = (lrt ? 1.25 : 1.75) / 2 + 0.12;
    const hi = [[-fw, -1.32], [fw, -1.32], [sx, -0.62], [sx, 1.2], [sx - 0.55, rz], [-sx + 0.55, rz], [-sx, 1.2], [-sx, -0.62]].map(([x, z]) => [x * 0.84, z < 0 ? z * 0.86 : z * 0.88]);
    // Drop the crude cupola, hatch and ventilator.
    K.parts = K.parts.filter((P) => !(P.kind === 'drum' && P.lo[1] > roof - 0.1 && P.size[0] > 0.35));
    const y = roof + 0.025;
    // A worn lip round the roof plate.
    K.begin(A.hull3, 'plain');
    const inw = hi.map(([x, z]) => { const l = Math.hypot(x, z - 0.25); return [x - (x / l) * 0.2, z - ((z - 0.25) / l) * 0.2]; });
    for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; K.quad([hi[i][0], y, hi[i][1]], [hi[j][0], y, hi[j][1]], [inw[j][0], y, inw[j][1]], [inw[i][0], y, inw[i][1]], UP); }
    K.end();
    // Recognition band across the roof.
    if (lrt) patch(K, A.band, -0.95, 0.95, -0.62, -0.36, y + 0.01);
    else patch(K, A.band, -1.2, 1.2, -0.27, -0.02, y + 0.01);
    // Commander's cupola: collar, a dark band of vision blocks between pillars, domed lid.
    K.lathe(A.hull2, cx, roof, cz, [[0.62, -0.02], [0.62, 0.08], [0.54, 0.12]], 12);
    K.lathe(A.lens, cx, roof, cz, [[0.5, 0.1], [0.5, 0.46]], 12);
    for (let k = 0; k < 6; k++) {
      const g = (k / 6) * TAU + 0.3, n = [Math.cos(g), 0, Math.sin(g)], t = [-n[2], 0, n[0]];
      K.hexa(A.hull3, add([cx, roof + 0.29, cz], n, 0.5), mul(t, 0.08), [0, 0.18, 0], mul(n, 0.05), 'plain', 12);
    }
    K.lathe(A.hull3, cx, roof + 0.46, cz, [[0.58, -0.02], [0.59, 0.06], [0.5, 0.12], [0.42, 0.12]], 12);
    K.lathe(A.black, cx, roof + 0.46, cz, [[0.43, 0.12], [0.36, 0.12]], 12);
    K.lathe(A.hull, cx, roof + 0.46, cz, [[0.37, 0.12], [0.35, 0.18], [0.2, 0.25], [0, 0.27]], 12);
    cube(K, A.gunm, 0.36, 0.12, 0.18, cx, roof + 0.54, cz + 0.46, 'plain');
    // Loader's hatch in a dark seat.
    K.lathe(A.black, -0.62, roof, 0.55, [[0.5, 0.0], [0.5, 0.05], [0.4, 0.05]], 12);
    K.lathe(A.hull3, -0.62, roof + 0.05, 0.55, [[0.42, 0], [0.42, 0.05], [0.34, 0.1], [0, 0.12]], 12);
    cube(K, A.gunm, 0.14, 0.1, 0.4, -1.04, roof + 0.06, 0.55, 'plain');
    // Ventilator.
    K.lathe(A.black, -0.05, roof, 1.25, [[0.2, 0], [0.2, 0.12]], 8);
    K.lathe(A.hull3, -0.05, roof, 1.25, [[0.3, 0.1], [0.3, 0.16], [0.16, 0.25], [0, 0.27]], 8);
    // Rear band the lighter copy leaves off.
    const zr = (v) => rz * (1 - 0.12 * v) + 0.03, y2 = roof - 0.08, yr = (v) => 1.02 + (y2 - 1.02) * v, xr = (v) => (sx - 0.55) * (1 - 0.16 * v) * 0.85;
    K.strip(A.band, [-xr(0.25), yr(0.25), zr(0.25)], [xr(0.25), yr(0.25), zr(0.25)], [xr(0.75), yr(0.75), zr(0.75)], [-xr(0.75), yr(0.75), zr(0.75)], unit([0, 0.4, 1]));
    // Stowage on the bustle.
    if (variant === 2 || lrt) {
      cube(K, A.canvas, 0.8, 0.22, 0.36, -0.35, 0.98, rz + 0.2, 'plain');
      cube(K, A.olive, 0.55, 0.26, 0.34, 0.45, 0.98, rz + 0.2, 'plain');
    } else for (const s of [-0.5, 0.5]) cube(K, A.black, 0.14, 0.06, 0.3, s, 0.79, rz + 0.2, 'plain');
    if (!lrt && variant === 1) cube(K, A.gunm, 0.16, 0.26, 0.16, 0.95, roof, -0.35, 'plain');
    if (!lrt && variant !== 1) {
      // A bolted access plate on the forward roof.
      cube(K, A.hull, 0.6, 0.05, 0.5, 0.1, roof, -0.68, 'plain');
    }
  }

  // ---------- walls ----------

  /**
   * The wall of js/fp/works.js laid out again with a third of its triangles: walls come in
   * long runs, and every vertex of the building shader is dear. Parts marked `minor` are
   * left out from afar.
   */
  function rampart(K, L, C, A, variant, R) {
    const hw = L.w / 2, deck = 4.08, inner = hw - 1.0, core = hw - 0.62;
    const tag = (t) => { K.traits = t; };
    const minor = () => tag({ minor: true }), both = () => tag(null);
    const sq = (h, y) => [[-h, y, -h], [h, y, -h], [h, y, h], [-h, y, h]];
    /** Four sides between squares of half width h0 at y0 and h1 at y1. */
    const skirt = (mat, sec, kind) => {
      K.begin(mat, kind || 'box');
      for (let k = 0; k < sec.length - 1; k++) {
        const a = sq(...sec[k]), b = sq(...sec[k + 1]);
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4, m = mul(add(a[i], a[j]), 0.5);
          let n = unit(cross(sub(a[j], a[i]), sub(b[i], a[i])));
          if (n[0] * m[0] + n[2] * m[2] < 0) n = mul(n, -1);
          K.quad(a[i], a[j], b[j], b[i], n);
        }
      }
      K.end();
    };
    // A face of the wall: u along it, d out from the middle.
    const side = (f) => {
      const s = f & 1 ? -1 : 1, n = f < 2 ? [0, 0, s] : [s, 0, 0], t = [n[2], 0, -n[0]];
      const at = (u, y, d) => [t[0] * u + n[0] * d, y, t[2] * u + n[2] * d];
      const F = {
        at, n, t,
        front(mat, u0, u1, y0, y1, d) { K.begin(mat, 'plain'); K.quad(at(u0, y0, d), at(u1, y0, d), at(u1, y1, d), at(u0, y1, d), n); K.end(); },
        /** A section in [d, y] run along the face, open at the back and below. */
        run(mat, u0, u1, sec, ends = true, from = 0, to = sec.length - 1) {
          K.begin(mat, 'plain');
          const c = sec.reduce((m, q) => [m[0] + q[0] / sec.length, m[1] + q[1] / sec.length], [0, 0]), o = at((u0 + u1) / 2, c[1], c[0]);
          for (let i = from; i < to; i++) {
            const a = at(u0, sec[i][1], sec[i][0]), b = at(u1, sec[i][1], sec[i][0]), e = at(u1, sec[i + 1][1], sec[i + 1][0]), g = at(u0, sec[i + 1][1], sec[i + 1][0]);
            let nn = unit(cross(sub(b, a), sub(g, a)));
            if (dot(nn, sub(mul(add(a, e), 0.5), o)) < 0) nn = mul(nn, -1);
            K.quad(a, b, e, g, nn);
          }
          if (ends) for (const [u, k] of [[u0, -1], [u1, 1]]) {
            const nn = mul(t, k);
            for (let i = 1; i < sec.length - 1; i++) K.tri(at(u, sec[0][1], sec[0][0]), at(u, sec[i][1], sec[i][0]), at(u, sec[i + 1][1], sec[i + 1][0]), nn, nn, nn);
          }
          K.end();
        },
        pier(mat, u0, u1, y0, y1, d0, d1) { F.run(mat, u0, u1, [[d0, y0], [d1, y0], [d1, y1], [d0, y1]], true, 1, 2); },
      };
      return F;
    };
    const sides = [0, 1, 2, 3].map(side);

    // Coping and plinth.
    skirt(C.cap, [[hw - 0.03, 3.72], [hw - 0.03, 3.98], [hw - 0.12, deck]]);
    skirt(C.wall2, [[hw - 0.05, 0], [hw - 0.05, 1.0], [core, 1.3]]);

    // Parapet: a sill course, merlons with sloped tops, corner posts capped in house colour.
    const pd = hw - 0.75;
    for (const F of sides) {
      const q = -inner + 0.2;
      F.run(C.wall2, q, -q, [[pd - 0.3, 4.05], [pd - 0.3, 4.35], [pd + 0.3, 4.35], [pd + 0.3, 4.05]], false);
      for (const [a, b] of [[q, -2.3], [-1.7, 1.7], [2.3, -q]]) F.run(C.copes[2], a, b, [[pd - 0.28, 4.35], [pd - 0.28, 4.85], [pd + 0.1, 4.85], [pd + 0.28, 4.35]]);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (hw - 0.8), z = sz * (hw - 0.8);
      block(K, C.wall2, rect(x, z, 0.5, 0.5), 4.05, rect(x, z, 0.42, 0.42), 4.95);
      patch(K, A.trim, x - 0.32, x + 0.32, z - 0.32, z + 0.32, 4.98);
    }

    // The top is laid in one layer only: a border, and inside the parapet cast bays with
    // open joints between them, each bay poured a little differently.
    const w = hw - 1.05, rows = 3, st = (2 * w) / rows, g = 0.07, e = hw - 0.12;
    const flatq = (x0, x1, z0, z1) => K.quad([x0, deck, z0], [x1, deck, z0], [x1, deck, z1], [x0, deck, z1], UP);
    K.begin(C.cap, 'plain');
    flatq(-e, e, -e, -w); flatq(-e, e, w, e); flatq(-e, -w, -w, w); flatq(w, e, -w, w);
    K.end();
    const bays = [];
    K.begin(C.joint, 'plain');
    for (let j = 0; j <= rows; j++) flatq(-w, w, Math.max(-w, -w + j * st - g), Math.min(w, -w + j * st + g));
    for (let j = 0; j < rows; j++) {
      const cuts = j % 2 ? [0, 0.25, 0.75, 1] : [0, 0.5, 1], z0 = -w + j * st + g, z1 = z0 + st - 2 * g;
      for (let i = 1; i < cuts.length - 1; i++) flatq(-w + cuts[i] * 2 * w - g, -w + cuts[i] * 2 * w + g, z0, z1);
      for (let i = 0; i < cuts.length - 1; i++) bays.push([-w + cuts[i] * 2 * w + (i ? g : 0), -w + cuts[i + 1] * 2 * w - (i < cuts.length - 2 ? g : 0), z0, z1]);
    }
    K.end();
    for (const [x0, x1, z0, z1] of bays) {
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
      patch(K, C.bays[Math.floor(R() * 4)], x0, x1, z0, z1, deck, { sheet: (q) => [q[0] - cx, q[2] - cz, hx, hz] });
    }
    // Joints between the coping stones.
    minor();
    K.begin(C.joint, 'plain');
    for (const F of sides) for (let i = -1; i <= 2; i++) {
      const u = i * 2.4 - 1.2;
      K.quad(F.at(u - 0.08, deck + 0.03, pd + 0.3), F.at(u + 0.08, deck + 0.03, pd + 0.3), F.at(u + 0.08, deck + 0.03, e), F.at(u - 0.08, deck + 0.03, e), UP);
    }
    K.end();
    both();

    // Faces: the middle panel keeps the old plane for the number, between piers and recessed bays.
    sides.forEach((F, f) => {
      const pw = 1.15, d0 = hw - 0.2;
      F.pier(C.wall, -pw, pw, 1.2, 3.72, core, d0);
      for (const s of [-1, 1]) {
        const span = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
        F.front(A.trim, ...span(1.55, inner), 3.25, 3.6, core + 0.04);
        minor();
        F.pier(C.wall2, ...span(pw, 1.55), 1.2, 3.72, core, hw - 0.12);
        const um = s * (1.55 + inner) / 2, bw = inner - 1.55, what = (variant + (s > 0 ? 1 : 0) + (f >> 1)) % 3;
        const mid = (k, c = um) => [c - k / 2, c + k / 2];
        if (what === 0) {
          F.front(C.dark, ...mid(1.3), 2.2, 2.5, core + 0.04);
          F.run(C.cap, ...mid(1.9), [[core, 2.5], [core + 0.3, 2.55], [core + 0.3, 2.78], [core, 2.88]], true, 1);
        } else if (what === 1) {
          for (const k of [-1, 1]) F.front(C.leaf, ...mid(bw * 0.44, um + k * bw * 0.24), 1.5, 2.95, core + 0.05);
        } else {
          F.run(C.stone, ...mid(0.5), [[core, 1.2], [hw - 0.1, 1.2], [hw - 0.1, 1.5], [core, 3.0]], true, 1);
        }
        both();
      }
    });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      // Corner piers: only their two outer faces show.
      const o = hw - 0.1, i0 = hw - 1.0, y0 = 1.0, y1 = 3.72;
      K.begin(C.wall2, 'plain');
      K.quad([sx * o, y0, sz * i0], [sx * o, y0, sz * o], [sx * o, y1, sz * o], [sx * o, y1, sz * i0], [sx, 0, 0]);
      K.quad([sx * i0, y0, sz * o], [sx * o, y0, sz * o], [sx * o, y1, sz * o], [sx * i0, y1, sz * o], [0, 0, sz]);
      K.quad([sx * core, y0, sz * i0], [sx * o, y0, sz * i0], [sx * o, y1, sz * i0], [sx * core, y1, sz * i0], [0, 0, -sz]);
      K.quad([sx * i0, y0, sz * core], [sx * i0, y0, sz * o], [sx * i0, y1, sz * o], [sx * i0, y1, sz * core], [-sx, 0, 0]);
      K.end();
    }
    // Full height, so that js/fp/ruins.js reads the mass of the wall from it.
    skirt(C.wall, [[core, 0], [core, 4]]);

    // Roof hatch and vent.
    const hx = variant === 1 ? 1.6 : -1.6, o = -hx;
    cube(K, C.wall2, 1.6, 0.27, 1.6, hx, deck, 1.2);
    patch(K, C.leaf, hx - 0.65, hx + 0.65, 0.55, 1.85, deck + 0.3);
    K.lathe(C.galv, o, deck, -1.4, [[0.3, 0], [0.3, 0.5], [0.45, 0.58], [0, 0.86]], 6);
    minor();
    for (const k of [-0.35, 0.35]) patch(K, C.iron, hx - 0.55, hx + 0.55, 1.2 + k - 0.09, 1.2 + k + 0.09, deck + 0.33);
    // What each section keeps on its walk.
    if (variant === 0) {
      both();
      bags(K, C, o - 1.3, 2.6, o + 1.3, 2.6, deck, R);
      minor(); bags(K, C, o + 1.6, 2.2, o + 1.6, 0.6, deck, R); both();
      cube(K, A.olive, 1.0, 0.4, 1.2, hx, deck, -1.3, 'plain');
      minor(); cube(K, A.canvas, 0.9, 0.35, 0.5, hx, deck + 0.4, -1.3, 'plain');
    } else if (variant === 1) {
      // A low observation cupola of cast concrete.
      both();
      const cx = o, cz = 1.4, at = (a) => oct(a).map(([x, z]) => [x + cx, z + cz]);
      block(K, C.wall2, at(1.15), deck, at(1.05), deck + 0.7, 'plain', true);
      block(K, C.dark, at(1.0), deck + 0.7, at(1.0), deck + 0.95, 'plain', true);
      block(K, C.copes[2], at(1.2), deck + 0.95, at(0.9), deck + 1.2);
      cube(K, A.canvas, 1.6, 0.5, 1.0, hx, deck, -1.8, 'plain');
      minor();
      lid(K, C.steel, at(0.4), deck + 1.23);
      cube(K, A.olive, 0.8, 0.3, 0.8, hx - 0.3, deck + 0.5, -1.8, 'plain');
    } else {
      // A louvred plant housing and a duct to the vent.
      both();
      cube(K, C.steel, 1.9, 0.9, 1.3, o, deck, 1.6);
      patch(K, C.galv, o - 0.95, o + 0.95, 0.95, 2.25, deck + 0.93);
      bags(K, C, hx - 1.2, -2.8, hx + 1.2, -2.8, deck, R);
      minor();
      for (const k of [-0.45, 0.45]) patch(K, C.dark, o + k - 0.3, o + k + 0.3, 1.15, 2.05, deck + 0.96);
      cube(K, C.dark, 1.96, 0.4, 0.9, o, deck + 0.3, 1.6, 'plain');
      cube(K, C.galv, 0.5, 0.4, 2.3, o, deck, -0.2);
    }
    both();
  }

  // ---------- repair yard ----------

  function yard(K, L, C, variant, R) {
    const { w, d } = L, hw = w / 2, hd = d / 2, cx = hw * 0.8, gy = BASE + 7, glen = d * 0.75, floor = BASE + 0.2;
    // Half the pit lies open, half under steel covers.
    for (let i = 0; i < 3; i++) patch(K, i % 2 ? C.steel : C.galv, -0.72, 0.72, 0.4 + i * 1.35, 1.62 + i * 1.35, floor + 0.05);
    for (const s of [-1, 1]) patch(K, C.iron, s * 0.8 - 0.1, s * 0.8 + 0.1, -4.5, 4.5, floor + 0.06);
    for (const s of [-1, 1]) {
      const x = s * cx, wx = x + s * 1.05, wy = gy - 0.45;
      // A heavier rail on the runway, and a kerb along the walkway in place of its handrail.
      cube(K, C.galv, 0.24, 0.12, glen, x, gy + 0.55, 0, 'plain');
      cube(K, C.yellow, 0.2, 0.3, glen, wx + s * 0.45, wy, 0, 'plain');
      for (let z = -glen / 2 + 1.5; z < glen / 2; z += 3) patch(K, C.steel, wx - 0.5, wx + 0.3, z - 1.3, z + 1.3, wy + 0.07);
      // Middle stanchion as one solid post.
      K.box(C.clad, 0.6, gy - 0.55 - (BASE + 0.6), 0.6, x, (gy - 0.55 + BASE + 0.6) / 2, 0, 'plain');
      for (const k of [-1, 1]) {
        const mx = s * (cx + 1.3), mz = k * (glen / 2 - 0.8), my = gy + 2.2;
        K.box(C.iron, 0.24, 2.65, 0.24, mx, gy + 0.87, mz, 'plain');
        K.box(C.iron, 0.5, 0.4, 1.4, mx - s * 0.15, my + 0.1, mz, 'plain');
        patch(K, C.cream, mx - s * 0.15 - 0.2, mx - s * 0.15 + 0.2, mz - 0.6, mz + 0.6, my + 0.32);
      }
    }
    // Lean-to: fascia and eave with body, ventilators and a rooflight on its sheets.
    const z0 = -4.2, z1 = 6.3, xa = -cx - 0.3, xb = -cx + 4.2, ya = BASE + 4.5, yb = BASE + 3.8, yAt = (x) => ya + ((x - xa) / (xb - xa)) * (yb - ya);
    K.box(C.clad, 0.2, 0.4, z1 - z0, xb, yb - 0.15, (z0 + z1) / 2, 'plain');
    const slope = (m, x0, x1, za, zb, lift, th) => {
      const a = [x0, yAt(x0) + lift, (za + zb) / 2], X = mul(sub([x1, yAt(x1) + lift, (za + zb) / 2], a), 0.5), n = unit([-X[1], X[0], 0]);
      K.hexa(m, add(a, X), X, mul(n, th / 2), [0, 0, (zb - za) / 2], 'plain');
    };
    for (const z of [-2.6, 4.6]) { slope(C.galv, xa + 1.2, xa + 3.2, z - 0.9, z + 0.9, 0.05, 0.12); slope(C.glass, xa + 1.35, xa + 3.05, z - 0.75, z + 0.75, 0.1, 0.1); }
    for (const z of [0.2, 1.8]) {
      const x = xa + 2.2, y = yAt(x) - 0.1;
      K.lathe(C.galv, x, y, z, [[0.4, 0], [0.36, 0.6], [0.52, 0.72], [0.54, 0.95], [0.4, 1.15], [0, 1.22]], 10);
    }
    for (const z of [z0, z1]) slope(C.galv, xa, xb, z - 0.12, z + 0.12, 0.03, 0.14);
    // The hut's roof: a ridge cap and a vent.
    const hx = -hw * 0.5, hz = -hd * 0.6, top = BASE + 2.5;
    cube(K, C.galv, 3.9, 0.12, 0.3, hx, top + 0.55, hz - 1.8, 'plain');
    K.lathe(C.galv, hx - 0.8, top + 0.3, hz + 0.6, [[0.3, 0], [0.3, 0.5], [0.45, 0.55], [0.1, 0.8], [0, 0.82]], 8);
    // Painted bays either side of the lane.
    for (const s of [-1, 1]) for (const k of [-1, 1]) {
      patch(K, C.yellow, s * 3.6 - 0.12, s * 3.6 + 0.12, k * 6.2 - 1.4, k * 6.2 + 1.4, floor + 0.03);
    }
    // A pallet of stores on the open apron.
    const px = variant === 2 ? 5.6 : 5.8, pz = variant === 2 ? 5.8 : -1.6;
    if (variant !== 1) {
      cube(K, C.wood, 2.0, 0.16, 1.4, px, floor, pz, 'plain');
      for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) K.lathe([C.rust, C.green, C.blue][Math.floor(R() * 3)], px - 0.64 + i * 0.64, floor + 0.16, pz - 0.33 + j * 0.66, [[0.3, 0], [0.3, 0.9], [0, 0.88]], 8);
    }
  }

  function bridge(K, L, C, bare) {
    const cx = (L.w / 2) * 0.8, railY = 0.27, top = railY + 0.8, bot = railY, tx = L.w * 0.1, by = -3.6;
    for (const z of [-0.75, 0.75]) {
      patch(K, C.galv, -cx + 0.5, cx - 0.5, z - 0.12, z + 0.12, top + 0.03);
      // Hazard bands over the ends of the girders.
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const x = s * (cx - 1.2 - i * 1.0); patch(K, C.dark, x - 0.25, x + 0.25, z - 0.3, z + 0.3, top + 0.05); }
    }
    cube(K, C.yellow, 2 * cx - 2.4, 0.25, 0.2, 0, bot + 0.1, 1.72, 'plain');
    // Two falls with body enough to hold still, and hangers for the cab.
    if (!bare) for (const s of [-1, 1]) K.box(C.iron, 0.16, top + 0.2 - by, 0.16, tx + s * 0.24, (top + 0.2 + by) / 2, 0, 'plain');
    const kx = -cx + 3.2, ky = bot - 1.3;
    K.box(C.iron, 1.2, 0.4, 0.4, kx, ky + 1.0, 0.75, 'plain');
    if (!bare) K.box(C.iron, 0.2, 0.5, 0.2, tx, by - 0.55, 0, 'plain');
  }

  // ---------- assembly ----------

  const KINDS = { gunTurret: 1, longRangeTower: 1, wall: 1, repairYard: 1 };
  const has = (type) => !!KINDS[type] && !!D.FPWorks && D.FPWorks.has(type);
  const find = (root, path) => { let o = root; for (const i of path) o = o && o.children[i]; return o; };

  /**
   * Build what one layout wears in flight. `T` lends the merging and baking of js/fp/airroofs.js:
   * { THREE, merge, blank, heights, bake }. Returns { swap, gear, tris }.
   */
  function build(T, L, variant) {
    const t0 = performance.now(), job = steps(T, L, variant, () => performance.now() - t0);
    for (;;) { const s = job.next(); if (s.done) return s.value; }
  }
  /** The same, resting between its stages. */
  function* steps(T, L, variant, took) {
    THREE = T.THREE;
    const M = L.mats, root = L.body.parent, C = paints(L), type = L.type;
    const of = (m, c, k = 1) => ({ m, c: new THREE.Color(c).multiplyScalar(k) });
    Object.assign(C, {
      joint: of(M.wall, '#6a5d4c'), leaf: of(M.bsteel, '#4e4c45'), cap: of(M.wall, '#a08e74'),
      bags: ['#8a7858', '#7c6b4e', '#958263'].map((c) => of(M.wall, c)),
      copes: ['#8f806a', '#877862', '#b4a48a'].map((c) => of(M.wall, c)),
      bays: ['#93836c', '#9a8a72', '#8c7d67', '#a0907a'].map((c) => of(M.wall, c)),
      yellow: of(M.clad, '#b08a3c', 0.85),
    });
    const arm = M.barmor || M.armor, A = armour(L, arm);
    const tile = D.FPFrame ? D.FPFrame.TILE : 10;
    yield;
    const spots = D.FPModels.numbers ? D.FPModels.numbers(type, 'player', Math.round(L.w / tile), Math.round(L.d / tile)) : [];
    const marks = spots.map((s) => { const e = s.m.elements; return { p: [e[12], e[13], e[14]], n: [e[8], 0, e[10]], hw: Math.max(s.w, 1.3) / 2 + 0.4, hh: s.h * 0.75 + 0.3 }; });
    let hsh = 7; for (const ch of type) hsh = (hsh * 31 + ch.charCodeAt(0)) % 9973;
    const R = rng(hsh * 13 + variant * 101 + 1), R2 = rng(hsh + variant * 77 + 5);
    const turret = type === 'gunTurret' || type === 'longRangeTower', lrt = type === 'longRangeTower';
    const have = new Set(L.body.children.map((o) => o.material));
    const remap = (mat) => (have.has(mat.m) ? mat : Object.assign({}, mat, { m: M.bsteel }));
    const dims = (P) => P.size.slice().sort((a, b) => a - b);

    const opt = { remap };
    if (turret) {
      opt.small = 0.5;
      opt.sift = (P) => { const e = dims(P); return e[2] > 0.55 && e[1] > 0.12; };
      opt.minor = (P) => { const e = dims(P); return e[2] < 1.6 && !P.frame && !same(P.mat.c, A.trim.c) && !(lrt && P.lo[1] > 5.8 && P.mat.m === M.wall); };
      opt.hide = (x, y, z, a, b, c, P) => y < -0.9 || (!P.mine && y > 0.9 && P.size[0] > 5 && P.size[1] < 0.01);
    } else if (type === 'wall') {
      opt.minor = (P) => !!P.minor;
    } else {
      const cx = (L.w / 2) * 0.8, gy = BASE + 7;
      opt.thin = 0.17; opt.small = 0.6;
      opt.minor = (P) => dims(P)[2] < 1.6 && !(P.mat.m === M.wall);
      opt.sift = (P) => {
        const [sx, sy, sz] = P.size, e = dims(P), [x, y, z] = P.mid;
        // Racks hidden under the lean-to keep only their larger goods.
        if (x < -cx + 4.2 && x > -cx + 0.6 && z > -4.2 && z < 6.3 && P.hi[1] < 4.2 && e[2] < 1.7) return false;
        if (P.hi[1] > gy + 0.9 && Math.abs(x) > cx + 0.8) return false; // floodlights, rebuilt
        if (Math.abs(Math.abs(x) - cx) < 0.2 && Math.abs(z) < 0.4 && sy > 4) return false;
        if (P.mat === C.clad2 && P.kind === 'plain' && e[2] > 3) {
          // Seamed sheets, falling away from the high edge.
          P.sheet = sz > sx ? (q) => [-(q[0] - x) * (3.2 / sx), q[2] - z, -1.6, sz / 2] : (q) => [-(q[2] - z) * (3.2 / sz), q[0] - x, -1.6, 3.2];
        }
        return e[1] > 0.14 && e[2] > 0.6;
      };
      opt.hide = (x, y, z, a) => y < -0.9 && a[1] < 6;
    }
    const K = new Kit(L, 0, opt);
    const W = type === 'wall' ? { cut: (o) => (o.material === M.wall || o.material === arm ? [[0, o.geometry.attributes.position.count]] : null) }
      : D.FPWorks.dress(worksKit(), K, L, C, R, variant, marks, turret);
    if (type === 'wall') K.noPlan = true;
    K.mine = true;
    const V = { swap: [], gear: [], tris: 0, works: true };
    yield;

    if (turret) {
      emplacement(K, L, C, A, lrt, R2);
      const H = armour(L, M.armor);
      for (const G of W.gear || []) {
        const o = find(root, G.path), name = o.parent.name;
        const J = new Kit(L, G.lift, { small: 0.2, thin: 0.09, minor: name === 'turretBody' ? (P) => dims(P)[2] < 0.75 && !same(P.mat.c, H.band.c) : null, remap: (m) => (m.m === o.material ? m : Object.assign({}, m, { m: o.material })) });
        G.make(J);
        J.mine = true;
        if (name === 'turretBody') roofOf(J, H, lrt, variant);
        const B = (yield* J.writing()).get(o.material);
        if (B) { V.gear.push({ path: G.path, g: lod(T.merge(T.blank(o.geometry), B), B) }); V.tris += J.n / 3; }
        yield;
      }
    } else if (type === 'wall') rampart(K, L, C, A, variant, R2);
    else {
      yard(K, L, C, variant, R2);
      yield;
      const i = root.children.findIndex((c) => c.name === 'mover'), body = root.children[i].children[0];
      const yel = C.yellow.c;
      const opt = {
        small: 0.6, thin: 0.17, minor: (P) => dims(P)[2] < 1.0,
        sift: (P) => P.t.length > 12 && dims(P)[1] > 0.12,
        // Painted steel of the crane goes to the armour mesh it always had.
        remap: (m) => (m.m === M.clad ? { m: M.armor, c: same(m.c, yel) ? L.P.hazard.c.clone().multiplyScalar(0.85) : m.c.clone().multiplyScalar(0.8), camo: 0, wear: 0.1 } : m),
      }, J = new Kit(L, W.jib.lift, opt);
      if (D.AirMachinery && W.jib.part) { V.gantryL = L; V.gantryKit = { C, lod, merge: T.merge, blank: T.blank, raising: T.raising, lift: W.jib.lift, part: W.jib.part, kit: (lift, own) => new Kit(L, lift, own ? Object.assign({}, opt, own) : opt), bare: (Q) => bridge(Q, L, C, true) }; }
      W.jib.make(J);
      J.mine = true;
      bridge(J, L, C);
      yield* J.writing();
      body.children.forEach((o, j) => { const B = J.out.get(o.material); if (B) V.gear.push({ path: [i, 0, j], g: lod(T.merge(T.blank(o.geometry), B), B) }); });
      V.tris += J.n / 3;
    }
    yield;
    yield* K.writing();

    // Shade at the foot of what stands on the slab or the walk, baked once for each kind.
    const key = type + (type === 'wall' ? variant : '');
    let roof = shades.get(key);
    if (roof === undefined) {
      const lists = [...K.out.values()].map((b) => b.position);
      const y = type === 'wall' ? 4.08 : type === 'repairYard' ? BASE + 0.2 : BASE;
      const top = type === 'repairYard' ? 5.5 : 1e9;
      const F = T.raising ? yield* T.raising(L, lists, y - 0.1, top) : T.heights(L, lists, y - 0.1, top);
      if (turret) {
        // The octagon's inside is solid.
        for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) if (Math.hypot((i + 0.5) * F.cell - F.ext / 2, (j + 0.5) * F.cell - F.ext / 2) < 3.6) F.H[j * 128 + i] = 4;
      }
      const span = type === 'wall' ? 1.6 : -0.6;
      const slab = { blocks: [{ x: 0, z: 0, bw: L.w - span, bd: L.d - span, bh: y - BASE - 0.2 }], stacks: [] };
      roof = T.baking ? yield* T.baking(slab, F) : T.bake(slab, F);
      // Another variant may have been finished meanwhile.
      if (shades.has(key)) roof = shades.get(key); else shades.set(key, roof);
    }

    yield;
    for (const o of L.body.children) {
      const B = K.out.get(o.material), cut = W.cut ? W.cut(o) : null;
      const drop = cut ? (P, N, q) => cut.some(([s, c]) => q / 3 >= s && q / 3 < s + c) : null;
      V.swap.push(B || drop || (roof && o.geometry.attributes.bPart) ? lod(T.merge(o.geometry, B, drop, roof), B) : null);
      yield;
    }
    V.tris += K.n / 3;
    const ms = took();
    stats.built++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms); stats.tris += V.tris;
    return V;
  }

  /** The same buffers, stopping short of the smaller fittings. */
  function lod(g, B) {
    const n = g.attributes.position.count;
    if (!B || !B.minor || B.minor >= n) return g;
    const far = new THREE.BufferGeometry();
    for (const k in g.attributes) far.setAttribute(k, g.attributes[k]);
    far.boundingSphere = g.boundingSphere; far.boundingBox = g.boundingBox;
    far.setDrawRange(0, n - B.minor);
    g.userData.far = far;
    return g;
  }

  /** Choose each structure's detail by its distance from the eye. */
  function update(views, camera, dt) {
    const c = camera.position, zoom = Math.max(1, 70 / (camera.fov || 70));
    for (const v of views.values()) {
      const S = v.airRoof;
      if (!S || !S.works || !S.on || S.held || !v.obj.visible) continue;
      const p = v.obj.position, d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) / zoom;
      const far = d > (S.far ? FAR - 15 : FAR);
      const known = S.far !== undefined;
      if (far === !!S.far) { if (!known && dt) S.far = false; continue; }
      S.far = far;
      for (const e of S.list) if (e.g2 === undefined) e.g2 = e.g1;
      // The fittings dissolve in and out where they can (js/fp/airsteady.js).
      if (known && D.AirSteady && D.AirSteady.fittings(v, S, dt)) continue;
      for (const e of S.list) {
        e.g1 = (far && e.g2.userData.far) || e.g2;
        e.o.geometry = e.g1;
      }
    }
  }

  // ---------- ahead of need ----------

  /** One speck of each material these structures wear, drawn once as the flight opens so that no shader waits for the first of them. */
  let gathering = null;
  function* gather(game) {
    const G = new THREE.Group(); G.name = 'air-works-probe';
    const g = new THREE.BufferGeometry();
    for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['bPart', 4], ['bBox', 4], ['bPlan', 4], ['aux', 4]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 3), n));
    const seen = new Set(), owner = D.Game && D.Game.me ? D.Game.me(game) : 'player';
    for (const type of ['gunTurret', 'repairYard']) {
      const def = D.config && D.config.buildings && D.config.buildings[type];
      if (!def) continue;
      D.FPModels.building(type, owner, def.tileW, def.tileH).traverse((o) => {
        if (!o.isMesh || seen.has(o.material)) return;
        seen.add(o.material);
        const m = new THREE.Mesh(g, D.AirRoofs.skin(THREE, o.material));
        m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
        m.onAfterRender = (r, sc) => { if (!(D.FPPrelink && D.FPPrelink.walking) && !sc.overrideMaterial) m.visible = false; };
        G.add(m);
      });
      yield;
    }
    return G;
  }
  function gatherOn(game) {
    if (!gathering) gathering = gather(game);
    const s = gathering.next();
    if (s.done) (probe = s.value), (gathering = null);
    return s.done;
  }
  /** Gather those specks ahead of a flight, one model a call. True once done. */
  function prepare(three, game) {
    if (probe || !D.AirRoofs || !D.AirRoofs.skin || !D.FPModels) return true;
    THREE = three;
    try { return gatherOn(game); } catch (e) { gathering = null; D.AirWorks.prepare = null; return true; }
  }
  function enter(three, scene, game) {
    THREE = three;
    if (!D.AirRoofs || !D.AirRoofs.skin || !D.FPModels) return;
    try {
      while (!probe) gatherOn(game);
      for (const m of probe.children) m.visible = true;
      scene.add(probe);
    } catch (e) { probe = gathering = null; console.warn('air works warm-up skipped', e); }
  }
  function leave() { if (probe) probe.removeFromParent(); }

  /** For comparison: show the shared shapes under the same flight materials. */
  function toggle(views, on) {
    for (const v of views.values()) {
      const S = v.airRoof;
      if (!S || !S.works) continue;
      S.held = !on;
      for (const e of S.list) {
        if (e.g2 === undefined) e.g2 = e.g1;
        e.g1 = on ? (S.far && e.g2.userData.far) || e.g2 : e.g0;
        if (S.on) e.o.geometry = e.g1;
      }
    }
  }

  D.AirWorks = { stats, has, build, steps, update, prepare, enter, leave, toggle, VARIANTS: 3, probe: () => (probe ? probe.children : []) };
})(typeof window !== 'undefined' ? window : globalThis);
