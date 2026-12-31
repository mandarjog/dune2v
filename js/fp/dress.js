/* global Dune2 */
/**
 * What buildings wear only when seen from the ground: real depth on their walls
 * (cornices, ledges, deep window reveals, sunshades, buttresses), the services a
 * working base hangs on them (downpipes, pipe runs, vents, switchgear, gas bottles,
 * caged ladders), laid out differently from one building to the next, and built-up
 * replacements for the crudest parts of the shared model.
 *
 * The fittings are merged into private copies of the model's own geometry, so they
 * cost no draw calls, take the same damage and fall with the building. The shared
 * model is untouched: scars and numbers are placed on it, and the command view,
 * the flyover and the tactical inset keep drawing it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const BASE = 0.8, VARIANTS = 3, REACH = 320, FINE = 90; // thin rods are dropped beyond FINE metres
  const made = new WeakMap(); // layout -> [variant]
  let frameAt = -1, spent = 0, opened = 0, lastGame = null;
  const stats = { built: 0, ms: 0, worst: 0, verts: 0 };

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const UP = [0, 1, 0];

  // ---------- geometry ----------

  /** Collects triangles per material and writes them out as js/fp/models.js does. */
  function Kit(L, lift) {
    this.L = L; this.lift = lift || 0; this.out = new Map(); this.n = 0; this.seed = 0.37;
  }
  Kit.prototype.buf = function (m) {
    let B = this.out.get(m);
    if (!B) { const mk = () => ({ p: [], nr: [], uv: [], c: [], part: [], box: [], aux: [] }); this.out.set(m, (B = mk())); B.fine = mk(); }
    return this.cur && this.cur.fine ? B.fine : B;
  };
  /** Begin a part. kind: 'box' (axis aligned), 'drum' or 'plain'. */
  Kit.prototype.begin = function (mat, kind) {
    this.seed = (this.seed + 0.6180339887) % 1;
    this.cur = { mat, kind: kind || 'plain', t: [], seed: this.seed, fine: !!this.fine };
    if (this.traits) Object.assign(this.cur, this.traits);
    return this;
  };
  /** A triangle facing along its normals. */
  Kit.prototype.tri = function (a, b, c, na, nb, nc) {
    const g = cross(sub(b, a), sub(c, a));
    if (!na) na = nb = nc = unit(g);
    else if (dot(g, na) + dot(g, nb) + dot(g, nc) < 0) { let t = b; b = c; c = t; t = nb; nb = nc; nc = t; }
    this.cur.t.push(a, na, b, nb, c, nc);
  };
  Kit.prototype.quad = function (a, b, c, d, n, nb, nc, nd) {
    if (n && !nb) nb = nc = nd = n;
    this.tri(a, b, c, n, nb, nc); this.tri(a, c, d, n, nc, nd);
  };
  Kit.prototype.end = function () {
    const { mat, kind, t, seed } = this.cur, m = mat.m, B = this.buf(m), col = mat.c;
    if (!t.length) return;
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < t.length; i += 2) for (let k = 0; k < 3; k++) { const v = t[i][k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2, hx = Math.max(0.01, (hi[0] - lo[0]) / 2), hz = Math.max(0.01, (hi[2] - lo[2]) / 2);
    const sc = 1 / (m.userData.uvScale || 1), wrap = m.userData.wrap;
    const turns = kind === 'drum' && hx > 0.5 ? Math.max(1, Math.round(2 * Math.PI * hx * sc)) : 0;
    const bx = kind === 'box' ? hx : kind === 'drum' ? -hx : -Math.min(0.4, hx), bz = kind === 'box' || kind === 'drum' ? hz : 0.6;
    const { frame: F, shade, wear } = this.cur, plate = !!m.userData.aux;
    for (let i = 0; i < t.length; i += 6) {
      const fx = Math.abs(t[i + 1][0] + t[i + 3][0] + t[i + 5][0]) / 3, fy = Math.abs(t[i + 1][1] + t[i + 3][1] + t[i + 5][1]) / 3, fz = Math.abs(t[i + 1][2] + t[i + 3][2] + t[i + 5][2]) / 3;
      let a0 = 0;
      if (turns) for (let k = 0; k < 6; k += 2) { const q = t[i + k]; if (Math.hypot(q[0] - cx, q[2] - cz) > 1e-3) { a0 = Math.atan2(q[2] - cz, q[0] - cx); break; } }
      for (let k = 0; k < 6; k += 2) {
        const q = t[i + k], n = t[i + k + 1];
        let u, v;
        if (fx >= fy && fx >= fz) { u = q[2]; v = q[1]; } else if (fy >= fz) { u = q[0]; v = q[2]; } else { u = q[0]; v = q[1]; }
        u *= sc; v *= sc;
        if (turns && fy < 0.7) {
          let a = Math.hypot(q[0] - cx, q[2] - cz) < 1e-3 ? a0 : Math.atan2(q[2] - cz, q[0] - cx);
          if (a - a0 > Math.PI) a -= 2 * Math.PI; else if (a0 - a > Math.PI) a += 2 * Math.PI;
          u = (-a / (2 * Math.PI)) * turns; v = q[1] * sc;
        }
        let fu = 0, fo = 0;
        if (F) {
          // Laid out along a face that may stand askew to the axes.
          const r = sub(q, F.o);
          fu = dot(r, F.t); fo = dot(r, F.n);
          if (fy < 0.7) { u = (fu + (F.off || 0)) * sc; v = (F.up ? dot(r, F.up) : q[1]) * sc; }
        }
        if (!wrap) { u += seed * 3.1; v += seed * 1.7; }
        const k2 = shade ? shade(q, n) : 1;
        B.p.push(q[0], q[1], q[2]); B.nr.push(n[0], n[1], n[2]); B.uv.push(u, v); B.c.push(col.r * k2, col.g * k2, col.b * k2);
        if (plate) { B.aux.push(wear ? wear(q, n) : mat.wear != null ? mat.wear : 0.12, q[1] + this.lift, seed, mat.camo || 0); this.n++; continue; }
        B.part.push(lo[1], hi[1], seed, this.lift);
        if (F && F.hw) {
          // The shader reads the span across whichever axis the face leans to.
          const hd = F.hd || 1.5, oo = Math.max(-hd, Math.min(hd, fo));
          if (Math.abs(F.n[0]) > Math.abs(F.n[2])) B.box.push(oo, fu, hd, F.hw); else B.box.push(fu, oo, F.hw, hd);
        } else B.box.push(q[0] - cx, q[2] - cz, bx, bz);
        if (this.cur.pane) {
          const P = this.cur.pane, front = dot(n, P.n) > 0.9;
          if (front) B.aux.push(dot(sub(q, P.c), P.t), q[1] - P.c[1], P.hw, P.hh); else B.aux.push(0, 0, 0, 0);
        }
        this.n++;
      }
    }
  };
  /** A box about centre c with half-extent axes X, Y, Z. `skip` leaves out faces: bit i for axis i/2, odd negative. */
  Kit.prototype.hexa = function (mat, c, X, Y, Z, kind, skip) {
    this.begin(mat, kind);
    const A = [X, Y, Z];
    for (let i = 0; i < 3; i++) {
      const N = A[i], S = A[(i + 1) % 3], T = A[(i + 2) % 3], n = unit(N);
      for (const s of [1, -1]) {
        if (skip && skip & (1 << (i * 2 + (s < 0 ? 1 : 0)))) continue;
        const o = add(c, N, s), nn = s > 0 ? n : [-n[0], -n[1], -n[2]];
        this.quad(add(add(o, S, -1), T, -1), add(add(o, S, 1), T, -1), add(add(o, S, 1), T, 1), add(add(o, S, -1), T, 1), nn);
      }
    }
    this.end();
  };
  Kit.prototype.box = function (mat, w, h, d, x, y, z, kind) {
    this.hexa(mat, [x, y, z], [w / 2, 0, 0], [0, h / 2, 0], [0, 0, d / 2], kind || 'box');
  };
  const across = (dir) => { const a = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : UP)); return [a, cross(dir, a)]; };
  /** A square bar from a to b. */
  Kit.prototype.thin = function (on, fn) { const was = this.fine; this.fine = was || on; fn(); this.fine = was; };
  Kit.prototype.bar = function (mat, a, b, t, t2, side) {
    if (!this.fine && Math.max(t, t2 || t) <= 0.055) return this.thin(true, () => this.bar(mat, a, b, t, t2, side));
    const d = sub(b, a), dir = unit(d);
    let [s, q] = across(dir);
    if (side) { s = unit(add(side, dir, -dot(side, dir))); q = cross(dir, s); }
    this.hexa(mat, add(a, d, 0.5), [s[0] * t / 2, s[1] * t / 2, s[2] * t / 2], [q[0] * (t2 || t) / 2, q[1] * (t2 || t) / 2, q[2] * (t2 || t) / 2], [d[0] / 2, d[1] / 2, d[2] / 2], 'plain', 48);
  };
  /** A round bar or drum from a to b. caps: 1 at a, 2 at b. */
  Kit.prototype.cyl = function (mat, a, b, r0, r1, seg, caps) {
    if (r1 == null) r1 = r0;
    if (!this.fine && Math.max(r0, r1) <= 0.05) return this.thin(true, () => this.cyl(mat, a, b, r0, r1, seg, caps));
    seg = seg || 10; caps = caps == null ? 3 : caps;
    if (r0 < 0.1 && seg > 6) seg = 6; else if (r0 < 0.25 && seg > 8) seg = 8;
    const d = sub(b, a), len = Math.hypot(d[0], d[1], d[2]), dir = unit(d), [s, q] = across(dir);
    const upright = Math.abs(dir[1]) > 0.999;
    this.begin(mat, upright && seg >= 10 ? 'drum' : 'plain');
    const ring = (i) => { const t = (i / seg) * Math.PI * 2, c = Math.cos(t), e = Math.sin(t); return [s[0] * c + q[0] * e, s[1] * c + q[1] * e, s[2] * c + q[2] * e]; };
    const lean = (r0 - r1) / len;
    for (let i = 0; i < seg; i++) {
      const u = ring(i), v = ring(i + 1), nu = unit(add(u, dir, lean)), nv = unit(add(v, dir, lean));
      const a1 = add(a, u, r0), a2 = add(a, v, r0), b1 = add(b, u, r1), b2 = add(b, v, r1);
      if (r1 > 0) this.quad(a1, a2, b2, b1, nu, nv, nv, nu); else this.tri(a1, a2, b, nu, nv, unit(add(nu, nv)));
      if (caps & 1) this.tri(a, a1, a2, [-dir[0], -dir[1], -dir[2]], [-dir[0], -dir[1], -dir[2]], [-dir[0], -dir[1], -dir[2]]);
      if (caps & 2 && r1 > 0) this.tri(b, b1, b2, dir, dir, dir);
    }
    this.end();
  };
  /** Turned about an upright axis. pts [r, y] run up the outside. */
  Kit.prototype.lathe = function (mat, x, y, z, pts, seg, a0 = 0, a1 = Math.PI * 2) {
    this.begin(mat, a1 - a0 > 6 ? 'drum' : 'plain');
    for (let j = 0; j < pts.length - 1; j++) {
      const [r0, y0] = pts[j], [r1, y1] = pts[j + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = -(r1 - r0) / l;
      for (let i = 0; i < seg; i++) {
        const t0 = a0 + ((a1 - a0) * i) / seg, t1 = a0 + ((a1 - a0) * (i + 1)) / seg;
        const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const n0 = [c0 * nr, ny, s0 * nr], n1 = [c1 * nr, ny, s1 * nr];
        const A = [x + c0 * r0, y + y0, z + s0 * r0], B = [x + c1 * r0, y + y0, z + s1 * r0], C = [x + c1 * r1, y + y1, z + s1 * r1], E = [x + c0 * r1, y + y1, z + s0 * r1];
        if (r1 === 0) this.tri(A, B, C, n0, n1, n1); else if (r0 === 0) this.tri(A, C, E, n0, n1, n0); else this.quad(A, B, C, E, n0, n1, n1, n0);
      }
    }
    this.end();
  };
  /** A thin three-sided rod, for rungs and rails. */
  Kit.prototype.rod = function (mat, a, b, t) { this.cyl(mat, a, b, t * 0.65, t * 0.65, 3, 0); };
  /** A hoop of round section. */
  Kit.prototype.hoop = function (mat, x, y, z, R, r, seg, a0, a1, sides = 4) {
    const pts = [];
    for (let i = 0; i <= sides; i++) { const t = -Math.PI / 2 - 0.6 + (i / sides) * (Math.PI + 1.2); pts.push([R + Math.cos(t) * r, Math.sin(t) * r]); }
    this.thin(r < 0.05, () => this.lathe(mat, x, y, z, pts, seg, a0, a1));
  };
  /** A pipe through points, with a knuckle at each bend. */
  Kit.prototype.pipe = function (mat, pts, r, seg = 8) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = unit(sub(b, a));
      const a2 = i ? add(a, d, -r * 0.7) : a, b2 = i < pts.length - 2 ? add(b, d, r * 0.7) : b;
      this.cyl(mat, a2, b2, r, r, seg, 0);
      if (i) this.cyl(mat, add(a, d, -r * 0.2), add(a, d, r * 1.6), r * 1.25, r * 1.25, seg, 2);
    }
  };
  /** A single flat strip. */
  Kit.prototype.strip = function (mat, a, b, c, d, n) { this.begin(mat, 'plain'); this.quad(a, b, c, d, n); this.end(); };
  /** A convex outline swept along `ext`. pts are 3D points in order. */
  Kit.prototype.prism = function (mat, pts, ext) {
    this.begin(mat, 'plain');
    const mid = pts.reduce((m, p) => add(m, p, 1 / pts.length), [0, 0, 0]), c = add(mid, ext, 0.5), far = pts.map((p) => add(p, ext));
    const face = (a, b, e, f) => {
      let n = unit(cross(sub(b, a), sub(e, a)));
      if (dot(n, sub(add(a, sub(e, a), 0.5), c)) < 0) n = [-n[0], -n[1], -n[2]];
      if (f) this.quad(a, b, e, f, n); else this.tri(a, b, e, n, n, n);
    };
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; face(pts[i], pts[j], far[j], far[i]); }
    for (let i = 1; i < pts.length - 1; i++) { face(pts[0], pts[i], pts[i + 1]); face(far[0], far[i], far[i + 1]); }
    this.end();
  };
  /** One upright pane facing n. */
  Kit.prototype.pane = function (mat, c, n, w, h) {
    const t = unit(cross(UP, n));
    this.begin(mat, 'box');
    this.cur.pane = { c, n, t, hw: w / 2, hh: h / 2 };
    this.quad(add(add(c, t, -w / 2), UP, -h / 2), add(add(c, t, w / 2), UP, -h / 2), add(add(c, t, w / 2), UP, h / 2), add(add(c, t, -w / 2), UP, h / 2), n);
    this.end();
  };

  const ATTR = [['position', 'p', 3], ['normal', 'nr', 3], ['uv', 'uv', 2], ['color', 'c', 3], ['bPart', 'part', 4], ['bBox', 'box', 4], ['bPlan', null, 4], ['bAux', 'aux', 4]];
  /** The source geometry without its crude parts, followed by what the kit made. */
  function merge(K, m, src, cut) {
    const B = K.out.get(m), nc = B ? B.p.length / 3 : 0, n1 = B ? nc + B.fine.p.length / 3 : 0;
    const n0 = src ? src.attributes.position.count : 0, drop = cut || (src && src.userData.crude) || [];
    const keep = [];
    let at = 0, kept = 0;
    for (const [s, c] of drop) { if (s > at) keep.push([at, s]), (kept += s - at); at = s + c; }
    if (n0 > at) keep.push([at, n0]), (kept += n0 - at);
    const g = new THREE.BufferGeometry(), glass = m === K.L.mats.bglass, plan = K.L.plan;
    const names = src ? Object.keys(src.attributes) : m.userData.aux ? ['position', 'normal', 'uv', 'color', 'aux'] : ATTR.map((a) => a[0]).filter((a) => (glass ? !/^b[PBl]/.test(a) || a === 'bAux' : a !== 'bAux'));
    for (const name of names) {
      const spec = name === 'aux' ? ['aux', 'aux', 4] : ATTR.find((a) => a[0] === name), w = src ? src.attributes[name].itemSize : spec[2];
      const out = new Float32Array((kept + n1) * w);
      let o = 0;
      for (const [s, e] of keep) { out.set(src.attributes[name].array.subarray(s * w, e * w), o); o += (e - s) * w; }
      if (n1 && spec && spec[1]) { out.set(B[spec[1]], o); out.set(B.fine[spec[1]], o + nc * w); }
      else if (n1 && name === 'bPlan' && plan && !K.lift && !K.noPlan) {
        for (let i = 0; i < n1; i++) {
          const P = i < nc ? B.p : B.fine.p, q = (i < nc ? i : i - nc) * 3;
          out[o + i * 4] = (plan.ox + (P[q] / plan.ext + 0.5) * 64) / 1024;
          out[o + i * 4 + 1] = (plan.oy + (P[q + 2] / plan.ext + 0.5) * 64) / 1024;
          out[o + i * 4 + 2] = 1;
        }
      }
      g.setAttribute(name, new THREE.BufferAttribute(out, w));
    }
    g.computeBoundingSphere();
    g.computeBoundingBox();
    g.userData.kept = kept; // where the fittings begin, for js/fp/buildsite.js
    if (n1 > nc && kept + nc > 0) {
      // The same buffers, stopping short of the thin rods laid last.
      const far = new THREE.BufferGeometry();
      for (const name in g.attributes) far.setAttribute(name, g.attributes[name]);
      far.boundingSphere = g.boundingSphere; far.boundingBox = g.boundingBox;
      far.setDrawRange(0, kept + nc);
      g.userData.far = far;
    }
    return g;
  }

  // ---------- materials ----------

  function paints(L) {
    const P = L.P, M = L.mats;
    const of = (m, c, k = 1) => ({ m, c: new THREE.Color(c).multiplyScalar(k) });
    return {
      wall: P.wall, wall2: P.wall2, stone: of(M.wall, '#8c7b64'), pale: of(M.wall, '#9c8a70'),
      steel: of(M.bsteel, '#46443f'), galv: of(M.bsteel, '#5c5a54'), dark: P.dark, iron: of(M.bsteel, '#34322e'), slat: of(M.bsteel, '#3c3a36'),
      clad: P.clad, clad2: P.clad2, tank: P.tank,
      olive: of(M.clad, '#6c6c56'), grey: of(M.clad, '#7a7a72'), cream: of(M.clad, '#948a76'), rust: of(M.clad, '#7a4a36'),
      ochre: of(M.clad, '#a88850', 0.8), wood: of(M.clad, '#7a6448'), green: of(M.clad, '#55645a'), blue: of(M.clad, '#5a6670'),
      glass: { m: M.bglass || M.glass, c: new THREE.Color(1, 1, 1) },
    };
  }

  // ---------- walls ----------

  /** The frame of one wall of a mass. u runs along it, o out from its face. */
  function wallFrame(K, cx, cz, hx, hz, f) {
    const s = f & 1 ? -1 : 1, n = f < 2 ? [0, 0, s] : [s, 0, 0], t = f < 2 ? [1, 0, 0] : [0, 0, 1];
    const o0 = f < 2 ? [cx, 0, cz + s * hz] : [cx + s * hx, 0, cz];
    const at = (u, y, o) => [o0[0] + t[0] * u + n[0] * o, y, o0[2] + t[2] * u + n[2] * o];
    const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    return {
      f, n, t, at,
      u: (p) => dot(sub(p, o0), t), o: (p) => dot(sub(p, o0), n),
      /** A slab from o0 to o1 out of the wall; its back is left open. */
      box(mat, u, y, len, h, a, b, kind) { K.hexa(mat, at(u, y, (a + b) / 2), mul(t, len / 2), [0, h / 2, 0], mul(n, (b - a) / 2), kind || 'box', 32); },
      solid(mat, u, y, len, h, a, b, kind) { K.hexa(mat, at(u, y, (a + b) / 2), mul(t, len / 2), [0, h / 2, 0], mul(n, (b - a) / 2), kind || 'box'); },
      /** A section in [o, y] run along the wall from u0 to u1. */
      run(mat, u0, u1, sec) { K.prism(mat, sec.map(([o, y]) => at(u0, y, o)), mul(t, u1 - u0)); },
      /** A slat leaning out from the wall. */
      slat(mat, u0, u1, y0, o0, y1, o1) { const k = unit([y1 - y0, o0 - o1, 0]); K.strip(mat, at(u0, y0, o0), at(u1, y0, o0), at(u1, y1, o1), at(u0, y1, o1), add(mul(n, k[0]), UP, k[1])); },
      bar(mat, a, b, th, th2) { K.bar(mat, at(...a), at(...b), th, th2, Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) + Math.abs(b[2] - a[2]) ? n : t); },
      cyl(mat, a, b, r, seg, caps) { K.cyl(mat, at(...a), at(...b), r, r, seg, caps); },
      pipe(mat, pts, r, seg) { K.pipe(mat, pts.map((p) => at(...p)), r, seg); },
    };
  }

  /** Louvered opening: a frame of slats over a dark throat. */
  function louvre(W, C, u, y, w, h, o, frame) {
    frame = frame || C.slat;
    W.box(C.dark, u, y, w, h, 0, o);
    const k = 0.07;
    for (const s of [-1, 1]) { W.box(frame, u + s * (w / 2 + k / 2), y, k, h + 2 * k, 0, o + 0.1); W.box(frame, u, y + s * (h / 2 + k / 2), w, k, 0, o + 0.1); }
    const n = Math.max(3, Math.round(h / 0.13)), st = h / n;
    for (let i = 0; i < n; i++) {
      const yy = y - h / 2 + (i + 0.5) * st;
      W.slat(C.slat, u - w / 2, u + w / 2, yy - st * 0.4, o + 0.08, yy + st * 0.55, o);
    }
    if (w > 1.3) W.box(frame, u, y, 0.05, h, o, o + 0.1);
  }

  function cabinet(W, C, u, y, w, h, col, top) {
    W.box(col, u, y, w, h, 0.04, 0.4, 'plain');
    W.run(col, u - w / 2 - 0.05, u + w / 2 + 0.05, [[0.02, y + h / 2 + 0.1], [0.02, y + h / 2], [0.48, y + h / 2], [0.48, y + h / 2 + 0.03]]);
    const doors = w > 0.9 ? 2 : 1, dw = w / doors;
    for (let i = 0; i < doors; i++) {
      const du = u - w / 2 + (i + 0.5) * dw;
      W.box(C.dark, du, y, dw - 0.06, h - 0.1, 0.4, 0.405);
      W.box(col, du, y, dw - 0.1, h - 0.14, 0.4, 0.42, 'plain');
      W.box(C.galv, du + (i ? -1 : 1) * (dw / 2 - 0.14), y, 0.04, 0.16, 0.42, 0.47);
      for (let k = 0; k < 3; k++) W.box(C.dark, du, y - h / 2 + 0.2 + k * 0.07, dw * 0.5, 0.03, 0.42, 0.425);
    }
    W.box(C.ochre, u - w / 2 + dw / 2, y + h * 0.18, 0.16, 0.14, 0.42, 0.43, 'plain');
    // Conduits up the wall and down into the plinth.
    for (const k of [-0.25, 0.05, 0.25]) {
      W.cyl(C.galv, [u + k * w, y - h / 2, 0.14], [u + k * w, BASE + 0.9, 0.14], 0.035, 6, 0);
      if (top > y + h / 2 + 0.2) W.cyl(C.galv, [u + k * w, y + h / 2, 0.14], [u + k * w, top, 0.14], 0.035, 6, 0);
    }
  }

  function valve(K, W, C, u, y, o) {
    W.cyl(C.iron, [u, y, o], [u, y, o + 0.22], 0.03, 6, 0);
    const c = W.at(u, y, o + 0.22), R = 0.16, N = 6;
    const pt = (i) => add(add(c, W.t, Math.cos((i / N) * 6.2832) * R), UP, Math.sin((i / N) * 6.2832) * R);
    for (let i = 0; i < N; i++) K.rod(C.rust, pt(i), pt(i + 1), 0.04);
    K.rod(C.rust, pt(0), pt(3), 0.03);
  }

  function manifold(K, W, C, u, y0, y1, w, col) {
    const n = w > 2.2 ? 3 : 2, hy = y0 + (y1 - y0) * 0.72, o = 0.3;
    W.cyl(col, [u - w / 2, hy, o], [u + w / 2, hy, o], 0.11, 10);
    for (const s of [-1, 1]) { W.pipe(col, [[u + s * w / 2, hy, o], [u + s * (w / 2 + 0.12), hy, o], [u + s * (w / 2 + 0.12), hy, 0]], 0.11); W.cyl(C.iron, [u + s * (w / 2 + 0.12), hy, 0], [u + s * (w / 2 + 0.12), hy, 0.06], 0.2, 10); }
    for (let i = 0; i < n; i++) {
      const pu = u + (i - (n - 1) / 2) * (w / n);
      W.cyl(col, [pu, hy, o], [pu, BASE + 0.05, o], 0.075, 8, 0);
      W.cyl(C.iron, [pu, hy - 0.3, o], [pu, hy - 0.24, o], 0.13, 8);
      const vy = y0 + (hy - y0) * 0.4;
      W.cyl(C.iron, [pu, vy - 0.12, o], [pu, vy + 0.12, o], 0.12, 8);
      valve(K, W, C, pu, vy, o + 0.1);
      W.box(C.iron, pu, y0 + 0.12, 0.3, 0.06, 0, o);
    }
  }

  function bottles(K, W, C, u, w, R) {
    const n = Math.min(5, Math.floor(w / 0.36)), cols = [C.green, C.rust, C.blue, C.grey], col = cols[Math.floor(R() * 4)];
    const len = n * 0.36 + 0.1, o = 0.55;
    for (let i = 0; i < n; i++) {
      const p = W.at(u + (i - (n - 1) / 2) * 0.36, BASE, o), h = 1.25 + (i % 2) * 0.08;
      K.lathe(i === 2 ? C.grey : col, p[0], BASE, p[2], [[0.15, 0], [0.15, h], [0.11, h + 0.11], [0.05, h + 0.17]], 8);
      K.cyl(C.galv, [p[0], BASE + h + 0.15, p[2]], [p[0], BASE + h + 0.3, p[2]], 0.045, 0.045, 6, 2);
    }
    for (const s of [-1, 1]) { W.solid(C.iron, u + s * len / 2, BASE + 0.6, 0.06, 1.2, o + 0.18, o + 0.24); W.solid(C.iron, u + s * len / 2, BASE + 1.0, 0.05, 0.05, 0.25, o + 0.2); }
    for (const y of [0.45, 1.0]) W.solid(C.iron, u, BASE + y, len, 0.06, o + 0.18, o + 0.22);
  }

  function stores(K, W, C, u, w, R) {
    // Crates and drums stacked against the wall.
    const crate = (cu, y, o, s) => {
      W.solid(C.olive, cu, y + s / 2, s, s, o - s / 2, o + s / 2, 'plain');
      for (const k of [-1, 1]) { W.box(C.wood, cu + k * (s / 2 - 0.05), y + s / 2, 0.1, s, o + s / 2, o + s / 2 + 0.03, 'plain'); W.box(C.wood, cu, y + s / 2 + k * (s / 2 - 0.05), s - 0.2, 0.1, o + s / 2, o + s / 2 + 0.03, 'plain'); }
      W.bar(C.wood, [cu - s / 2 + 0.1, y + 0.1, o + s / 2 + 0.015], [cu + s / 2 - 0.1, y + s - 0.1, o + s / 2 + 0.015], 0.03, 0.09);
    };
    const drum = (du, o, col) => {
      const p = W.at(du, BASE, o);
      K.lathe(col, p[0], BASE, p[2], [[0.29, 0], [0.29, 0.27], [0.31, 0.3], [0.29, 0.33], [0.29, 0.57], [0.31, 0.6], [0.29, 0.63], [0.29, 0.9], [0, 0.88]], 10);
    };
    const s = R() < 0.5 ? -1 : 1;
    crate(u + s * 0.55, BASE, 0.72, 0.8);
    crate(u + s * 0.6, BASE + 0.8, 0.7, 0.6);
    drum(u - s * 0.25, 0.65, C.rust);
    if (w > 2.4) drum(u - s * 0.88, 0.7, R() < 0.5 ? C.green : C.grey);
  }

  function duct(W, C, u, y0, y1, w) {
    // A sheet-metal riser from a plenum up into the wall.
    const dw = Math.min(0.9, w * 0.4), o = 0.55;
    W.box(C.grey, u, (y0 + y1) / 2 - 0.2, dw, y1 - y0 - 0.4, 0.12, o);
    W.run(C.grey, u - dw / 2, u + dw / 2, [[0.12, y1 - 0.4], [o, y1 - 0.4], [o - 0.05, y1 - 0.15], [0.25, y1], [0, y1], [0, y1 - 0.4]]);
    for (let y = y0 + 0.5; y < y1 - 0.4; y += 0.7) W.box(C.galv, u, y, dw + 0.08, 0.06, 0.1, o + 0.04);
    W.box(C.iron, u, BASE + 0.5, dw + 0.3, 1.0, 0, o + 0.15);
    louvre(W, C, u, BASE + 0.55, dw, 0.55, o + 0.16);
  }

  function ladder(K, W, C, u, y0, y1, o) {
    for (const s of [-1, 1]) {
      W.solid(C.iron, u + s * 0.25, (y0 + y1) / 2, 0.06, y1 - y0, o - 0.03, o + 0.03);
      for (let y = y0 + 0.4; y < y1 - 0.8; y += 1.8) W.box(C.iron, u + s * 0.25, y, 0.05, 0.05, 0, o);
    }
    for (let y = y0 + 0.3; y < y1 - 0.9; y += 0.32) K.rod(C.steel, W.at(u - 0.25, y, o), W.at(u + 0.25, y, o), 0.04);
    const c0 = Math.max(y0 + 1.6, BASE + 2.6), c = W.at(u, 0, o + 0.3), a = Math.atan2(W.n[2], W.n[0]);
    if (y1 - c0 < 1) return;
    const hn = Math.max(1, Math.round((y1 - c0) / 0.9));
    for (let i = 0; i <= hn; i++) K.hoop(C.iron, c[0], c0 + ((y1 - c0) * i) / hn, c[2], 0.38, 0.025, 6, a - 2.3, a + 2.3, 2);
    for (const k of [-1.5, -0.75, 0, 0.75, 1.5]) { const x = c[0] + Math.cos(a + k) * 0.38, z = c[2] + Math.sin(a + k) * 0.38; K.box(C.iron, 0.04, y1 - c0, 0.04, x, (c0 + y1) / 2, z, 'plain'); }
  }

  function window_(W, C, u, y, ww, style, room, col) {
    const hw = ww / 2;
    // Jambs and a deep sill set the glass back in a reveal.
    for (const s of [-1, 1]) W.box(C.wall2, u + s * (hw + 0.05), y - 0.02, 0.14, 0.9, 0, 0.4);
    W.run(C.stone, u - hw - 0.18, u + hw + 0.18, [[0, y - 0.42], [0.48, y - 0.47], [0.48, y - 0.58], [0, y - 0.58]]);
    if (style === 1 && room > 0.75) {
      // Sheet sunshade on struts.
      const e = Math.min(1.0, room - 0.1);
      W.run(col, u - hw - 0.25, u + hw + 0.25, [[0.3, y + 0.6], [e, y + 0.3], [e, y + 0.25], [0.3, y + 0.55]]);
      W.solid(col, u, y + 0.22, ww + 0.5, 0.14, e - 0.02, e + 0.02, 'plain');
      for (const s of [-1, 1]) W.bar(C.iron, [u + s * (hw + 0.07), y - 0.3, 0.42], [u + s * (hw + 0.07), y + 0.3, e - 0.05], 0.04);
    } else if (style === 2) {
      // Shutter let down.
      W.box(C.iron, u, y + 0.33, ww, 0.2, 0.2, 0.42);
      for (let i = 0; i < 6; i++) { const yy = y + 0.2 - i * 0.105; W.slat(col, u - hw, u + hw, yy - 0.045, 0.36, yy + 0.07, 0.27); }
      W.box(C.dark, u, y - 0.08, ww, 0.66, 0.2, 0.27);
    } else if (style === 3) {
      // Grille.
      const n = Math.round(ww / 0.22);
      for (let i = 1; i < n; i++) W.bar(C.iron, [u - hw + (i * ww) / n, y - 0.44, 0.35], [u - hw + (i * ww) / n, y + 0.4, 0.35], 0.035);
      W.solid(C.iron, u, y - 0.02, ww, 0.04, 0.32, 0.37);
      W.box(C.stone, u, y + 0.5, ww + 0.36, 0.18, 0, 0.5);
    } else {
      // Heavy concrete hood on corbels.
      const e = Math.min(0.75, Math.max(0.5, room - 0.1));
      W.run(C.stone, u - hw - 0.25, u + hw + 0.25, [[0, y + 0.64], [e, y + 0.58], [e, y + 0.43], [0, y + 0.41]]);
      for (const s of [-1, 1]) W.run(C.wall2, u + s * (hw + 0.05) - 0.07, u + s * (hw + 0.05) + 0.07, [[0.38, y + 0.43], [e - 0.06, y + 0.43], [0.38, y + 0.12]]);
    }
  }

  function dressBlock(K, L, C, B, R, style, marks, own) {
    const { x, z, bw, bh, bd } = B, top = BASE + bh, low = bh < 4.5;
    const others = L.blocks.filter((q) => q !== B);
    const inside = (p, m) => others.some((q) => Math.abs(p[0] - q.x) < q.bw / 2 + m && Math.abs(p[2] - q.z) < q.bd / 2 + m && p[1] < BASE + q.bh + 0.6) ||
      L.silos.some((q) => Math.hypot(p[0] - q.x, p[2] - q.z) < q.r + m) ||
      (!!L.crane && Math.abs(p[0] - L.crane.x) < 0.9 + m && Math.abs(p[2] - L.crane.z) < 0.9 + m);
    const cladLo = BASE + bh * 0.47, cladHi = BASE + bh * 0.77;
    const shade = own ? own.shade : [C.clad, C.cream, C.grey][style % 3], pipeC = [C.galv, C.olive, C.grey][style % 3], boxC = [C.olive, C.grey, C.cream][(style + 1) % 3];

    // Cornice: a coping thrown out over the parapet on a corbelled course.
    const cy = top + 0.5;
    for (let f = 0; f < 4; f++) {
      const W = wallFrame(K, x, z, bw / 2, bd / 2, f), len = f < 2 ? bw : bd;
      const ext = f < 2 ? 0.42 : -0.3;
      W.run(C.pale, -len / 2 - ext, len / 2 + ext, [[-0.3, cy - 0.02], [0.42, cy - 0.02], [0.42, cy + 0.14], [0.34, cy + 0.22], [-0.3, cy + 0.22]]);
      const e2 = f < 2 ? 0.26 : 0;
      W.run(C.stone, -len / 2 - e2, len / 2 + e2, [[-0.1, cy - 0.3], [0.1, cy - 0.3], [0.28, cy - 0.1], [0.28, cy - 0.02], [-0.1, cy - 0.02]]);
    }

    let ladders = 0;
    const ladderFace = Math.floor(R() * 4);
    for (let fi = 0; fi < 4; fi++) {
      const f = (fi + ladderFace) % 4, F = B.faces[f];
      if (!F) continue;
      const W = wallFrame(K, x, z, bw / 2, bd / 2, f);
      const room = (f < 2 ? L.d / 2 - Math.abs(W.at(0, 0, 0)[2]) : L.w / 2 - Math.abs(W.at(0, 0, 0)[0])) - 0.45;
      const here = marks.filter((m) => dot(m.n, W.n) > 0.7 && Math.abs(W.o(m.p)) < 0.8).map((m) => ({ u: W.u(m.p), y: m.p[1], hw: m.hw, hh: m.hh }));
      const hits = (u0, u1, y0, y1) => here.some((m) => u1 > m.u - m.hw && u0 < m.u + m.hw && y1 > m.y - m.hh && y0 < m.y + m.hh);
      const gate = L.gate && f === 0 ? L.gate.hw + 1.5 : 0;
      const clear = F.bay - 0.6;
      const open = (u, half) => !(gate && Math.abs(u) < gate + half) && ![-half, 0, half].some((k) => inside(W.at(u + k, BASE + 1.5, 0.6), 0.3));

      // Buttress feet on the piers.
      if (!low) for (let i = 0; i <= F.n; i++) {
        const edge = i === 0 || i === F.n, u = edge ? Math.sign(i - 1) * (F.len / 2 - 0.15) : -F.len / 2 + i * F.bay;
        if (!open(u, 0.4) || room < 0.9) continue;
        const hgt = Math.min(2.6, bh * 0.36), e = Math.min(0.8, room - 0.1), wd = edge ? 0.4 : 0.28;
        W.run(C.wall2, u - wd, u + wd, [[0, BASE], [e, BASE], [e, BASE + 0.7], [0.3, BASE + hgt], [0, BASE + hgt]]);
      }

      // A run of pipes carried across the piers under the cladding.
      const runY = cladLo - 0.28;
      let run = null;
      if (!low && bh < 9 && F.n >= 3 && R() < 0.6) {
        let best = null, s = -1;
        const ok = (i) => { const b = F.bays[i]; return !b.door && open(b.u, clear / 2) && !hits(b.u - F.bay / 2, b.u + F.bay / 2, runY - 0.45, runY + 0.2); };
        for (let i = 0; i <= F.n; i++) {
          if (i < F.n && ok(i)) { if (s < 0) s = i; } else if (s >= 0) { if (i - s >= 2 && (!best || i - s > best[1] - best[0])) best = [s, i]; s = -1; }
        }
        if (best) {
          const u0 = F.bays[best[0]].u - clear / 2 + 0.35, u1 = F.bays[best[1] - 1].u + clear / 2 - 0.35, o = 0.62;
          run = best;
          for (const [dy, r, col] of [[0, 0.13, pipeC], [-0.32, 0.08, C.rust]]) {
            W.pipe(col, [[u0, BASE, o], [u0, runY + dy, o], [u1 - (dy ? 0.4 : 0), runY + dy, o], [u1 - (dy ? 0.4 : 0), runY + dy, 0]], r, 10);
            W.cyl(C.iron, [u0, BASE, o], [u0, BASE + 0.12, o], r * 1.8, 10, 2);
            for (let u = u0 + 1.2; u < u1 - 0.8; u += 2.4) W.cyl(C.iron, [u, runY + dy, o], [u + 0.07, runY + dy, o], r * 1.45, 8, 0);
          }
          W.cyl(C.iron, [u1, runY, 0], [u1, runY, 0.08], 0.24, 10);
          for (let i = best[0] + 1; i < best[1]; i++) { const u = -F.len / 2 + i * F.bay; W.box(C.iron, u, runY - 0.46, 0.1, 0.1, 0.3, o + 0.2); W.solid(C.iron, u, runY - 0.2, 0.08, 0.6, o + 0.15, o + 0.2); }
        }
      }

      if (own) for (let i = 1; i < F.n; i++) {
        const u = -F.len / 2 + i * F.bay;
        if (open(u, 0.4) && room > 0.9 && !hits(u - 0.3, u + 0.3, 0, 20)) own.pier(K, W, u, top, i, f);
      }
      let last = -1;
      F.bays.forEach((b, i) => {
        const u = b.u, half = clear / 2 - (i === 0 || i === F.n - 1 ? 0.3 : 0.05);
        if (!open(u, half)) return;
        const inRun = run && i >= run[0] && i < run[1];
        // Ledge under the cladding.
        if (!low && !b.door && !hits(u - half, u + half, cladLo - 0.2, cladLo + 0.05)) W.run(C.pale, u - F.bay / 2 + 0.3, u + F.bay / 2 - 0.3, [[0, cladLo + 0.06], [0.3, cladLo], [0.3, cladLo - 0.14], [0, cladLo - 0.14]]);
        if (!low && bh < 9 && !hits(u - half, u + half, cladHi, cladHi + 0.15)) W.box(C.galv, u, cladHi + 0.04, F.bay - 0.6, 0.08, 0, 0.16);

        // Access ladder to the roof, over a blanked window.
        if (!ladders && !low && !b.door && !inRun && room > 1.3 && !hits(u - 0.8, u + 0.8, 0, 20) && (R() < 0.5 || fi > 1)) {
          ladders++;
          for (const y of b.win) louvre(W, C, u, y, b.ww, 0.8, 0.22);
          ladder(K, W, C, u, BASE + 1.0, top + 1.6, 0.62);
          return;
        }
        for (const y of b.win) {
          const r = R();
          let st = style === 0 ? (r < 0.75 ? 0 : 2) : style === 1 ? (r < 0.7 ? 1 : 0) : r < 0.55 ? 3 : r < 0.8 ? 1 : 2;
          if (low) st = r < 0.6 ? (style === 1 ? 3 : 0) : 2;
          if (own) st = own.win(r);
          if (b.door && st === 1) st = 0;
          if (hits(u - b.ww / 2 - 0.3, u + b.ww / 2 + 0.3, y - 0.6, y + 0.66)) continue;
          window_(W, C, u, y, b.ww, st, room, shade);
        }
        if (b.door) {
          // Knee braces under the canopy.
          const { dw, dh, hood } = b.door, ty = BASE + dh + 0.35;
          if (hood) for (const s of [-1, 1]) W.bar(C.iron, [u + s * (dw / 2 + 0.16), ty - 0.55, 0.65], [u + s * (dw / 2 + 0.16), ty, 0.6 + hood], 0.07);
          return;
        }
        if (b.spare) return;
        const y0 = BASE + 1.0, y1 = inRun ? runY - 0.55 : cladLo - 0.2, span = y1 - y0;
        const lu = u, lw = half * 2;
        if (low) {
          if (own && room > 1.3) { own.bay(K, W, b, u, half, top, R, hits); return; }
          if (room > 1.1 && R() < 0.45 && !hits(u - 1, u + 1, 0, 3)) {
            // Transformer or junction box standing off the plinth.
            const s = R() < 0.5 ? -1 : 1, cu = u + s * (half - 0.6);
            W.solid(C.wall2, cu, BASE + 0.1, 1.2, 0.2, 0.35, 1.05);
            W.solid(boxC, cu, BASE + 0.65, 1.0, 0.9, 0.42, 0.98, 'plain');
            for (let k = 0; k < 6; k++) W.box(boxC, cu - 0.4 + k * 0.16, BASE + 0.62, 0.04, 0.7, 0.98, 1.08, 'plain');
            W.solid(C.iron, cu, BASE + 1.13, 1.08, 0.06, 0.38, 1.02);
          }
          return;
        }
        if (span < 0.7) return;
        if (hits(lu - lw / 2, lu + lw / 2, y0, y1)) {
          // Only what fits under the number.
          const m = here.find((q) => Math.abs(q.u - lu) < lw / 2 + q.hw);
          const under = m ? m.y - m.hh - y0 : 0;
          if (under > 0.55) louvre(W, C, lu, y0 + 0.12 + Math.min(0.6, under - 0.25) / 2, Math.min(1.6, lw - 0.6), Math.min(0.6, under - 0.25), 0.06);
          return;
        }
        const kinds = [0, 1, 2, 3, 4, 5, 6].filter((k) => k !== last && !(k === 4 && (lw < 2.2 || room < 1.2)) && !(k === 5 && (inRun || span < 1.4)) && !(k === 3 && room < 1.1) && !(k === 2 && span < 1.1));
        const k = kinds[Math.floor(R() * kinds.length)];
        last = k;
        const mid = (y0 + y1) / 2, side = (R() < 0.5 ? -1 : 1);
        if (k === 0) {
          const w = Math.min(lw - 0.7, 1.9), h = Math.min(span - 0.4, 1.0);
          W.box(C.stone, lu, mid, w + 0.4, h + 0.36, 0, 0.1);
          louvre(W, C, lu, mid, w, h, 0.12);
        } else if (k === 1) {
          const h = Math.min(1.2, span - 0.3), w = Math.min(1.3, lw - 0.8);
          cabinet(W, C, lu + side * (lw / 2 - w / 2 - 0.2), y0 + 0.2 + h / 2, w, h, boxC, inRun ? 0 : cladLo - 0.14);
          if (lw > 2.6) cabinet(W, C, lu - side * (lw / 2 - 0.6), y0 + 0.75, 0.6, 0.7, C.grey, 0);
        } else if (k === 2) manifold(K, W, C, lu, y0, y1, Math.min(lw - 1.0, 2.4), pipeC);
        else if (k === 3) bottles(K, W, C, lu + side * 0.3, Math.min(lw - 0.8, 1.8), R);
        else if (k === 4) stores(K, W, C, lu, lw, R);
        else if (k === 5) duct(W, C, lu + side * (lw / 2 - 0.8), BASE + 1.0, y1 + 0.05, lw);
        // 6 leaves the bay plain.
      });

      // Downpipes on the face of a pier, where bays are too tight for them.
      if (!low && !run) {
        const i = 1 + Math.floor(R() * (F.n - 1)), u = -F.len / 2 + i * F.bay;
        if (open(u, 0.5) && !hits(u - 0.3, u + 0.3, 0, 20)) {
          const W2 = wallFrame(K, x + W.n[0] * 0.35, z + W.n[2] * 0.35, bw / 2, bd / 2, f);
          const hgt = Math.min(2.6, bh * 0.36), e = room < 0.9 ? 0.3 : Math.min(0.8, room - 0.1) - 0.35 + 0.12;
          W2.run(pipeC, u - 0.2, u + 0.2, [[-0.3, top + 0.2], [0.3, top + 0.2], [0.22, top - 0.25], [0, top - 0.3], [-0.3, top - 0.3]]);
          W2.pipe(pipeC, [[u, top - 0.25, 0.14], [u, BASE + hgt + 0.2, 0.14], [u, BASE + 0.75, Math.max(0.14, e)], [u, BASE + 0.3, Math.max(0.14, e)], [u, BASE + 0.14, Math.max(0.14, e) + 0.2]], 0.09, 8);
          for (let y = BASE + hgt + 0.6; y < top - 0.6; y += 1.4) W2.cyl(C.iron, [u, y, 0.14], [u, y + 0.08, 0.14], 0.12, 6, 0);
        }
      }
    }
  }

  function dressGate(K, L, C, marks) {
    const { hw, h, z } = L.gate, W = wallFrame(K, 0, z, 0, 0, 0), top = BASE + h;
    // Narrow the jambs where the building's number stands beside them.
    let jw = 0.7;
    for (const m of marks) if (m.n[2] > 0.7 && Math.abs(m.p[2] - z) < 0.8) jw = Math.min(jw, Math.abs(m.p[0]) - (m.hw - 0.3) - hw - 0.4);
    jw = Math.max(0, jw);
    for (const s of [-1, 1]) {
      const u = s * (hw + 0.4 + jw / 2);
      if (jw > 0.2) W.box(C.wall2, u, BASE + (h + 0.9) / 2, jw, h + 0.9, 0, 0.85);
      else W.box(C.iron, s * (hw + 0.2), BASE + (h + 0.1) / 2, 0.4, h + 0.1, 0.4, 0.8);
      W.box(C.iron, s * (hw + 0.05), BASE + h / 2, 0.12, h, 0.4, 0.62);
      // Bollard.
      const p = W.at(s * (hw + 0.6), BASE, 1.2);
      K.cyl(C.ochre, p, add(p, UP, 1.1), 0.16, 0.16, 10, 0);
      K.cyl(C.iron, add(p, UP, 0.7), add(p, UP, 0.85), 0.165, 0.165, 10, 0);
      K.lathe(C.ochre, p[0], BASE + 1.1, p[2], [[0.16, 0], [0.12, 0.08], [0, 0.11]], 10);
    }
    W.box(C.stone, 0, top + 0.5, hw * 2 + 1.0 + jw * 2, 0.8, 0, 1.0);
    W.cyl(C.galv, [-hw - 0.3, top + 0.02, 0.72], [hw + 0.3, top + 0.02, 0.72], 0.26, 12);
    W.solid(C.iron, 0, BASE + 0.12, hw * 2, 0.2, 0.4, 0.56);
  }

  // ---------- the yard crane ----------

  function craneMast(K, C, { x, z, y }) {
    const h = 0.62, y0 = BASE + 1.2, y1 = y - 0.75, n = Math.round((y1 - y0) / 1.25), st = (y1 - y0) / n;
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * h, z + b * h]);
    for (const [a, b] of cs) { K.box(C.ochre, 0.16, y1 - y0, 0.16, a, (y0 + y1) / 2, b, 'plain'); K.box(C.iron, 0.3, 0.12, 0.3, a, y0 + 0.06, b); }
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
      const A = cs[k], B = cs[(k + 1) % 4], ya = y0 + i * st, yb = ya + st;
      K.bar(C.ochre, [A[0], yb, A[1]], [B[0], yb, B[1]], 0.09);
      const flip = (i + k) % 2;
      K.bar(C.ochre, [A[0], flip ? ya : yb, A[1]], [B[0], flip ? yb : ya, B[1]], 0.08);
    }
    // Ladder up the inside.
    for (const s of [-0.2, 0.2]) K.box(C.iron, 0.04, y1 - y0, 0.04, x + s, (y0 + y1) / 2, z + 0.3, 'plain');
    for (let yy = y0 + 0.4; yy < y1; yy += 0.4) K.rod(C.iron, [x - 0.2, yy, z + 0.3], [x + 0.2, yy, z + 0.3], 0.035);
    K.box(C.ochre, 1.5, 0.25, 1.5, x, y1 + 0.1, z, 'plain');
    K.cyl(C.iron, [x, y1 + 0.22, z], [x, y1 + 0.45, z], 0.8, 0.8, 16);
  }

  function craneJib(K, C, tip) {
    // Turntable and apex.
    K.box(C.ochre, 1.7, 0.4, 1.5, 0, -0.12, 0, 'plain');
    const apex = [0, 3.0, 0];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K.bar(C.ochre, [a * 0.6, 0.05, b * 0.5], [a * 0.15, 3.0, b * 0.12], 0.12);
    K.bar(C.ochre, [-0.4, 1.4, -0.33], [-0.4, 1.4, 0.33], 0.08); K.bar(C.ochre, [0.4, 1.4, -0.33], [0.4, 1.4, 0.33], 0.08);
    K.box(C.iron, 0.5, 0.2, 0.45, 0, 3.05, 0);
    // Triangular truss jib.
    const x0 = -0.7, x1 = tip || -10.2, n = tip ? 8 : 9, st = (x0 - x1) / n, yb = 0.0, hw = 0.45;
    const ht = (i) => (i === n ? 0.15 : 1.0 - (i / n) * 0.35);
    for (const s of [-1, 1]) K.bar(C.ochre, [x0, yb, s * hw], [x1, yb, s * hw], 0.12);
    for (let i = 0; i < n; i++) {
      const a = x0 - i * st, b = a - st;
      K.bar(C.ochre, [a, ht(i), 0], [b, ht(i + 1), 0], 0.12);
      K.bar(C.ochre, [a, yb, -hw], [a, yb, hw], 0.07);
      for (const s of [-1, 1]) { K.bar(C.ochre, [a, yb, s * hw], [a - st / 2, (ht(i) + ht(i + 1)) / 2, 0], 0.07); K.bar(C.ochre, [a - st / 2, (ht(i) + ht(i + 1)) / 2, 0], [b, yb, s * hw], 0.07); }
    }
    for (const s of [-1, 1]) K.bar(C.ochre, [x0, yb, s * hw], [x0, ht(0), 0], 0.1);
    // Counter jib with walkway, winch and ballast.
    const x2 = 3.6;
    for (const s of [-1, 1]) {
      K.bar(C.ochre, [0.7, 0.05, s * 0.6], [x2, 0.05, s * 0.6], 0.12, 0.25);
      K.bar(C.galv, [0.8, 1.0, s * 0.62], [x2, 1.0, s * 0.62], 0.04);
      for (let i = 0; i < 4; i++) K.bar(C.galv, [0.9 + i * 0.88, 0.1, s * 0.62], [0.9 + i * 0.88, 1.0, s * 0.62], 0.04);
      K.bar(C.iron, [apex[0], apex[1], s * 0.12], [-6.5, 0.75, s * 0.05], 0.05);
      K.bar(C.iron, [apex[0], apex[1], s * 0.12], [x2 - 0.3, 0.15, s * 0.55], 0.05);
    }
    K.box(C.steel, x2 - 0.7, 0.06, 1.2, (x2 + 0.7) / 2, 0.15, 0);
    for (let i = 0; i < 3; i++) K.box(i === 1 ? C.wall2 : C.wall, 0.36, 1.5, 1.5, x2 - 1.25 + i * 0.42, -0.25, 0);
    K.box(C.clad, 0.9, 0.6, 0.8, 1.5, 0.48, 0, 'plain');
    // Cab.
    K.box(C.cream, 1.3, 0.6, 1.0, -0.9, -0.95, 1.25, 'plain');
    K.box(C.cream, 1.4, 0.12, 1.1, -0.9, 0.1, 1.25, 'plain');
    K.box(C.dark, 1.2, 0.7, 0.92, -0.9, -0.3, 1.25);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K.box(C.cream, 0.08, 0.72, 0.08, -0.9 + a * 0.6, -0.3, 1.25 + b * 0.46, 'plain');
    K.box(C.ochre, 0.3, 0.2, 0.6, -0.6, -1.0, 0.7, 'plain');
    if (tip) return; // js/fp/machinery.js hangs its own
    // Trolley, falls, hook block and a slung bundle of girders.
    const tx = -8;
    K.box(C.iron, 0.9, 0.25, 1.05, tx, -0.18, 0);
    for (const s of [-0.25, 0.25]) K.bar(C.iron, [tx + s, -0.3, 0], [tx + s * 0.5, -3.9, 0], 0.04);
    K.box(C.ochre, 0.5, 0.5, 0.25, tx, -4.1, 0, 'plain');
    K.bar(C.iron, [tx, -4.3, 0], [tx, -4.6, 0], 0.08);
    for (const s of [-1, 1]) K.bar(C.iron, [tx, -4.6, 0], [tx + s * 0.9, -5.3, 0], 0.035);
    for (const s of [-0.2, 0.2]) {
      K.box(C.rust, 3.0, 0.05, 0.3, tx, -5.32, s, 'plain'); K.box(C.rust, 3.0, 0.3, 0.05, tx, -5.5, s, 'plain'); K.box(C.rust, 3.0, 0.05, 0.3, tx, -5.67, s, 'plain');
    }
  }

  // ---------- silos, stacks, funnels, huts ----------

  const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  function dressSilo(K, L, C, S, R, marks) {
    const { r, h, x, z } = S, top = BASE + h;
    const taken = marks.filter((m) => Math.hypot(m.p[0] - x, m.p[2] - z) < r + 0.8).map((m) => Math.atan2(m.p[2] - z, m.p[0] - x));
    const free = (a, reach) => {
      if (taken.some((t) => angDiff(t, a) < 1.5 / r + 0.25)) return false;
      const px = x + Math.cos(a) * (r + reach), pz = z + Math.sin(a) * (r + reach);
      if (Math.abs(px) > L.w / 2 - 0.5 || Math.abs(pz) > L.d / 2 - 0.5) return false;
      if (L.silos.some((q) => q !== S && Math.hypot(q.x - px, q.z - pz) < q.r + 0.9)) return false;
      return !L.blocks.some((q) => Math.abs(px - q.x) < q.bw / 2 + 1 && Math.abs(pz - q.z) < q.bd / 2 + 1);
    };
    const pick = (start, reach, avoid) => {
      for (let i = 0; i < 24; i++) { const a = start + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.26; if (free(a, reach) && avoid.every((q) => angDiff(q, a) > 0.8)) return a; }
      return null;
    };
    const at = (a, rr, y, s = 0) => [x + Math.cos(a) * rr - Math.sin(a) * s, y, z + Math.sin(a) * rr + Math.cos(a) * s];
    // Eave ring and seams over the dome.
    K.lathe(C.steel, x, top, z, [[r - 0.02, -0.16], [r + 0.14, -0.12], [r + 0.14, 0.02], [r - 0.05, 0.1]], 28);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 6.2832;
      let prev = null;
      for (let k = 0; k <= 4; k++) {
        const t = (k / 4) * 1.3, p = at(a, Math.cos(t) * (r + 0.03), top + Math.sin(t) * (r * 0.5 + 0.03));
        if (prev) K.rod(C.tank, prev, p, 0.08);
        prev = p;
      }
    }
    K.lathe(C.iron, x, top + r * 0.5, z, [[r * 0.26, -0.1], [r * 0.3, 0.25], [r * 0.3, 0.32], [0.2, 0.5], [0, 0.52]], 14);
    // Anchor ring.
    K.lathe(C.iron, x, BASE + 1.0, z, [[r + 0.16, 0], [r, 0.12]], 28);
    const used = [];
    const out = Math.atan2(z, x);
    const la = pick(out + (R() < 0.5 ? -0.7 : 0.7), 1.0, used);
    if (la != null) {
      used.push(la);
      const lr = r + 0.3;
      for (const s of [-0.25, 0.25]) {
        K.bar(C.iron, at(la, lr, BASE + 1.0, s), at(la, lr, top + 1.1, s), 0.06);
        for (let y = BASE + 1.6; y < top; y += 1.6) K.bar(C.iron, at(la, r - 0.05, y, s), at(la, lr, y, s), 0.05);
      }
      for (let y = BASE + 1.3; y < top + 0.2; y += 0.32) K.rod(C.steel, at(la, lr, y, -0.25), at(la, lr, y, 0.25), 0.04);
      const c = at(la, lr + 0.3, 0);
      const hn = Math.round((top + 1.05 - BASE - 2.8) / 0.85);
      for (let i = 0; i <= hn; i++) K.hoop(C.iron, c[0], BASE + 2.8 + ((top + 1.05 - BASE - 2.8) * i) / hn, c[2], 0.38, 0.025, 6, la - 2.3, la + 2.3, 2);
      for (const k of [-1.5, -0.75, 0, 0.75, 1.5]) K.bar(C.iron, [c[0] + Math.cos(la + k) * 0.38, BASE + 2.8, c[2] + Math.sin(la + k) * 0.38], [c[0] + Math.cos(la + k) * 0.38, top + 1.05, c[2] + Math.sin(la + k) * 0.38], 0.04);
      // Guard rail where the ladder lands.
      const a0 = la - 0.45, a1 = la + 0.45;
      K.hoop(C.galv, x, top + 1.05, z, r + 0.05, 0.03, 8, a0, a1, 3);
      K.hoop(C.galv, x, top + 0.55, z, r + 0.05, 0.025, 8, a0, a1, 3);
      for (let i = 0; i <= 4; i++) { const a = a0 + ((a1 - a0) * i) / 4; K.bar(C.galv, at(a, r + 0.05, top), at(a, r + 0.05, top + 1.05), 0.05); }
    }
    // Fill line up the side and over the dome.
    const pa = pick(out + (R() - 0.5) * 0.4, 1.0, used);
    if (pa != null) {
      used.push(pa);
      const pr = r + 0.35;
      K.pipe(C.steel, [at(pa, pr + 0.5, BASE), at(pa, pr + 0.5, BASE + 0.5), at(pa, pr + 0.5, BASE + 1.5), at(pa, pr, BASE + 1.9), at(pa, pr, top + 0.5), at(pa, r * 0.72, top + r * 0.36 + 0.45), at(pa, r * 0.6, top + r * 0.4 - 0.1)], 0.13, 10);
      for (let y = BASE + 2.4; y < top; y += 2.0) { K.cyl(C.iron, at(pa, pr, y), at(pa, pr, y + 0.08), 0.19, 0.19, 8, 0); K.bar(C.iron, at(pa, r - 0.05, y + 0.2), at(pa, pr, y + 0.2), 0.07); }
      K.cyl(C.iron, at(pa, pr + 0.5, BASE), at(pa, pr + 0.5, BASE + 0.12), 0.26, 0.26, 10, 2);
    }
    // Manway and draw-off.
    const ma = pick(out + (la != null && Math.sin(la - out) > 0 ? -0.9 : 0.9), 0.9, used);
    if (ma != null) {
      const y = BASE + 2.0;
      K.cyl(C.grey, at(ma, r - 0.1, y), at(ma, r + 0.25, y), 0.42, 0.42, 14, 0);
      K.cyl(C.iron, at(ma, r + 0.22, y), at(ma, r + 0.32, y), 0.52, 0.52, 14);
      K.cyl(C.grey, at(ma, r + 0.32, y), at(ma, r + 0.38, y), 0.4, 0.34, 14, 2);
      K.bar(C.iron, at(ma, r + 0.45, y, -0.2), at(ma, r + 0.45, y, 0.2), 0.05);
      for (const s of [-0.18, 0.18]) K.bar(C.iron, at(ma, r + 0.36, y, s), at(ma, r + 0.45, y, s), 0.04);
      const oa = ma + 0.4;
      if (free(oa, 1.0)) {
        K.pipe(C.rust, [at(oa, r - 0.1, BASE + 1.6), at(oa, r + 0.75, BASE + 1.6), at(oa, r + 0.75, BASE)], 0.11, 10);
        K.cyl(C.iron, at(oa, r - 0.05, BASE + 1.6), at(oa, r + 0.1, BASE + 1.6), 0.22, 0.22, 10);
        K.cyl(C.iron, at(oa, r + 0.75, BASE + 0.9), at(oa, r + 0.75, BASE + 1.15), 0.17, 0.17, 10);
        K.cyl(C.iron, at(oa, r + 0.75, BASE), at(oa, r + 0.75, BASE + 0.1), 0.24, 0.24, 10, 2);
      }
    }
  }

  function dressStack(K, L, C, S) {
    const { x, z, r0, r1, h } = S, top = BASE + h, rAt = (y) => r0 + ((r1 - r0) * (y - BASE)) / h;
    const roof = BASE + L.blocks[0].bh;
    K.lathe(C.iron, x, top, z, [[r1, -0.15], [r1 + 0.12, -0.1], [r1 + 0.12, 0.12], [r1 - 0.08, 0.12], [r1 - 0.1, -0.3]], 20);
    K.cyl(C.dark, [x, top + 0.01, z], [x, top + 0.03, z], r1 - 0.09, r1 - 0.09, 16, 2);
    K.lathe(C.wall2, x, roof + 0.2, z, [[rAt(roof) + 0.35, 0], [rAt(roof) + 0.3, 0.5], [rAt(roof) - 0.05, 0.6]], 20);
    if (top - roof > 4) {
      const y = top - 2.2, r = rAt(y);
      K.lathe(C.iron, x, y, z, [[r, -0.08], [r + 0.7, -0.08], [r + 0.7, 0], [r, 0]], 20);
      K.hoop(C.galv, x, y + 1.0, z, r + 0.68, 0.03, 16, 0, Math.PI * 2, 2);
      K.hoop(C.galv, x, y + 0.5, z, r + 0.68, 0.025, 16, 0, Math.PI * 2, 2);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.2832, c = Math.cos(a), s = Math.sin(a); K.bar(C.galv, [x + c * (r + 0.68), y, z + s * (r + 0.68)], [x + c * (r + 0.68), y + 1, z + s * (r + 0.68)], 0.05); if (i % 2) K.bar(C.iron, [x + c * r, y - 0.8, z + s * r], [x + c * (r + 0.6), y - 0.08, z + s * (r + 0.6)], 0.07); }
    }
  }

  function dressFunnel(K, L, C, F) {
    const { x, y, z } = F;
    // Flanges where the courses meet, and a rolled lip.
    for (const [r, yy] of [[1.7, 2], [2.2, 4.5]]) K.lathe(C.galv, x, y + yy, z, [[r - 0.05, -0.14], [r + 0.16, -0.08], [r + 0.18, 0.06], [r, 0.14]], 28);
    K.hoop(C.galv, x, y + 7.02, z, 3.15, 0.14, 28, 0, Math.PI * 2, 4);
    K.lathe(C.iron, x, y + 0.8, z, [[2.0, -0.05], [2.0, 0.06], [1.6, 0.1]], 28);
    // Stays down to the roof.
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
      K.bar(C.iron, [x + c * 2.3, y + 4.45, z + s * 2.3], [x + c * 3.6, y + 0.2, z + s * 3.6], 0.12);
      K.box(C.iron, 0.4, 0.15, 0.4, x + c * 3.6, y + 0.27, z + s * 3.6);
    }
  }

  function dressHut(K, L, C, H, R, marks) {
    const { z, r, len } = H, hl = len / 2, outer = z > 0 ? 1 : -1;
    const near = (px, py, pz, m) => marks.some((q) => Math.abs(q.p[0] - px) < m + (Math.abs(q.n[0]) > 0.7 ? 0.5 : q.hw) && Math.abs(q.p[2] - pz) < (Math.abs(q.n[0]) > 0.7 ? m + q.hw : 1.5) && Math.abs(q.p[1] - py) < 1.6);
    for (const s of [-1, 1]) {
      // Concrete kerb.
      K.box(C.wall2, len + 0.2, 0.3, 0.36, 0, BASE + 0.15, z + s * (r + 0.05));
      // Dormer windows between the hoops.
      const W = wallFrame(K, 0, z, hl, 0, s > 0 ? 0 : 1);
      const step = (len / 0.8) * 0.1;
      for (let i = 0; i < 7; i++) {
        const u = -3 * step + i * step;
        if (near(u, BASE + 1.6, z + s * r, 0.8)) continue;
        if (i % 2 !== (s === outer ? 0 : 1)) continue;
        const o = r + 0.05, y0 = BASE + 0.95, y1 = BASE + 1.85, w = 1.1;
        W.run(C.clad, u - w / 2 - 0.1, u + w / 2 + 0.1, [[1.8, y0 - 0.1], [o, y0 - 0.1], [o, y1 + 0.1], [1.8, y1 + 0.45]]);
        W.box(C.dark, u, (y0 + y1) / 2, w - 0.1, y1 - y0 - 0.1, o, o + 0.02);
        K.pane(C.glass, W.at(u, (y0 + y1) / 2, o + 0.03), W.n, w - 0.25, y1 - y0 - 0.25);
        W.solid(C.iron, u, (y0 + y1) / 2, 0.05, y1 - y0 - 0.2, o + 0.02, o + 0.07);
        W.run(C.clad, u - w / 2 - 0.2, u + w / 2 + 0.2, [[1.8, y1 + 0.5], [o + 0.25, y1 + 0.08], [o + 0.25, y1 + 0.02], [1.8, y1 + 0.44]]);
        W.solid(C.galv, u, y0 - 0.1, w + 0.3, 0.06, o - 0.1, o + 0.12);
      }
    }
    // Stovepipes with cowls.
    for (let i = -1; i <= 1; i++) {
      const px = i * 4, pz = z + 1.2;
      K.cyl(C.iron, [px, BASE + 2.7, pz], [px, BASE + 4.3, pz], 0.13, 0.13, 10, 0);
      K.cyl(C.galv, [px, BASE + 2.8, pz], [px, BASE + 3.25, pz], 0.32, 0.16, 10, 0);
      K.cyl(C.iron, [px, BASE + 3.8, pz], [px, BASE + 3.88, pz], 0.17, 0.17, 10);
      K.cyl(C.iron, [px, BASE + 4.42, pz], [px, BASE + 4.62, pz], 0.3, 0.04, 10);
      for (const s of [-1, 1]) K.bar(C.iron, [px + s * 0.12, BASE + 4.25, pz], [px + s * 0.12, BASE + 4.5, pz], 0.03);
    }
    // End walls: studs, a porch over the door, windows.
    for (const f of [2, 3]) {
      const W = wallFrame(K, 0, z, hl, 0, f);
      for (const u of [-2.4, -1.5, 1.5, 2.4]) { const hh = Math.sqrt(r * r - u * u) - 0.05; if (!near(W.at(u, 0, 0)[0], BASE + 1.5, z + u, 0.1)) W.box(C.wall2, u, BASE + hh / 2, 0.14, hh, 0, 0.1); }
      W.box(C.wall2, 0, BASE + 0.2, r * 2, 0.4, 0, 0.12);
      if (f === 2) {
        W.box(C.grey, -0.38, BASE + 1.08, 0.72, 2.1, 0.25, 0.3, 'plain'); W.box(C.grey, 0.38, BASE + 1.08, 0.72, 2.1, 0.25, 0.3, 'plain');
        for (const s of [-1, 1]) { W.box(C.dark, s * 0.38, BASE + 1.6, 0.4, 0.4, 0.3, 0.32); W.box(C.galv, s * 0.1, BASE + 1.05, 0.04, 0.25, 0.3, 0.38); }
        W.run(C.clad2, -1.4, 1.4, [[0, BASE + 2.85], [1.3, BASE + 2.5], [1.3, BASE + 2.42], [0, BASE + 2.77]]);
        for (const s of [-1.25, 1.25]) { W.solid(C.iron, s, BASE + 1.25, 0.1, 2.5, 1.1, 1.2); }
      }
      for (const u of [-1.95, 1.95]) {
        if (near(W.at(u, 0, 0)[0], BASE + 1.4, z + u, 0.5)) continue;
        W.box(C.dark, u, BASE + 1.4, 0.7, 0.8, 0, 0.05);
        K.pane(C.glass, W.at(u, BASE + 1.4, 0.06), W.n, 0.56, 0.66);
        W.box(C.galv, u, BASE + 0.97, 0.8, 0.06, 0, 0.14);
      }
    }
  }

  // ---------- assembly ----------

  let shared = null;
  /** What js/fp/works.js builds with. */
  function worksKit() {
    return shared || (shared = { THREE, BASE, Kit, duct, sub, add, cross, dot, unit, UP, wallFrame, louvre, cabinet, valve, manifold, bottles, stores, ladder, window_, rng });
  }

  function build(L, variant, spots) {
    const t0 = performance.now();
    const job = ahead && ahead.L === L && ahead.k === variant ? ahead.job : jobOf(L, variant, spots);
    if (ahead && job === ahead.job) ahead = null;
    let s;
    do s = job.next(); while (!s.done);
    const ms = performance.now() - t0;
    stats.ms += ms; stats.worst = Math.max(stats.worst, ms);
    return s.value;
  }
  let ahead = null; // fittings being laid out ahead of need: { L, k, job }
  function* building(L, variant, spots) {
    const C = paints(L), K = new Kit(L);
    const own = variant >= VARIANTS ? D.FPUsed.kit(worksKit(), L, C, variant) : null;
    let hsh = 7; for (const ch of L.type) hsh = (hsh * 31 + ch.charCodeAt(0)) % 9973;
    const R = rng(hsh * 13 + variant * 101 + 1), style = (hsh + variant) % 3;
    const marks = (spots || []).map((s) => { const e = s.m.elements; return { p: [e[12], e[13], e[14]], n: [e[8], 0, e[10]], hw: Math.max(s.w, 1.3) / 2 + 0.4, hh: s.h * 0.75 + 0.3 }; });
    for (const B of L.blocks) { dressBlock(K, L, C, B, R, style, marks, own); yield; }
    if (own) yield* own.fit(K, marks, R);
    if (L.gate) dressGate(K, L, C, marks);
    if (L.crane) craneMast(K, C, L.crane);
    yield;
    if (!own) {
      for (const S of L.silos) { dressSilo(K, L, C, S, R, marks); yield; }
      for (const S of L.stacks) dressStack(K, L, C, S);
      for (const F of L.funnels) dressFunnel(K, L, C, F);
    }
    yield;
    for (const H of L.huts) { dressHut(K, L, C, H, R, marks); yield; }
    const W = D.FPWorks && D.FPWorks.has(L.type) ? D.FPWorks.dress(worksKit(), K, L, C, R, variant, marks) : null;
    const V = { swap: [], extra: [], jib: null, verts: K.n };
    let K2 = null, W2 = null;
    if (W) {
      V.works = true;
      V.gear = [];
      yield;
      if (W.lod) {
        V.lod = W.lod;
        K2 = new Kit(L);
        W2 = D.FPWorks.dress(worksKit(), K2, L, C, rng(hsh * 13 + variant * 101 + 1), variant, marks, true);
      }
      for (const [i, G] of (W.gear || []).entries()) {
        yield;
        const J = new Kit(L, G.lift);
        G.make(J);
        const g = merge(J, G.m, null);
        if (W2) { const J2 = new Kit(L, G.lift); W2.gear[i].make(J2); g.userData.far = merge(J2, G.m, null); }
        V.gear.push({ path: G.path, g, m: G.m });
        V.verts += J.n;
      }
      if (W.jib) {
        yield;
        const J = new Kit(L, W.jib.lift);
        W.jib.make(J);
        V.jib = [...J.out.keys()].map((m) => ({ m, g: merge(J, m, null) }));
        V.verts += J.n;
      }
    }
    let unload = null;
    if (K.n && L.type === 'refinery' && D.FPUnload) { yield; unload = yield* D.FPUnload.fit(Object.assign(worksKit(), { merge }), K, L, C); }
    if (K.n) {
      const have = new Set();
      for (const [i, o] of L.body.children.entries()) {
        have.add(o.material);
        const cut = W && W.cut ? W.cut(o) : null;
        // The first geometry names the model to js/fp/ruins.js, so each variant needs its own.
        const g = i === 0 || K.out.has(o.material) || o.geometry.userData.crude || cut || (own && own.wants(o.material)) ? merge(K, o.material, o.geometry, cut) : null;
        if (own && g) own.tag(g, o.material);
        if (g && K2 && K2.out.has(o.material)) g.userData.far = merge(K2, o.material, o.geometry, cut);
        V.swap.push(g);
        if (g) yield;
      }
      for (const m of K.out.keys()) if (!have.has(m)) { V.extra.push({ m, g: merge(K, m, null) }); if (own) own.tag(V.extra[V.extra.length - 1].g, m); yield; }
      if (own) V.used = own.k;
      if (L.crane) {
        const J = new Kit(L, L.crane.y);
        craneJib(J, C);
        V.jib = [...J.out.keys()].map((m) => ({ m, g: merge(J, m, null) }));
        V.verts += J.n;
      }
    }
    if (K.n && D.FPMachinery && D.FPMachinery.has(L.type)) { yield; V.rig = D.FPMachinery.rig(Object.assign(worksKit(), { merge, craneJib }), L, C, W, V); }
    if (unload) V.unload = unload;
    stats.built++; stats.verts += V.verts;
    return V;
  }

  const meshOf = ({ m, g }) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };

  function wear(S, on) {
    if (S.on === on) return;
    S.on = on;
    for (const [o, a, b] of S.swap) o.geometry = on ? (S.far && b.userData.far) || b : a;
    for (const o of S.extra) o.visible = on;
    if (S.unload) D.FPUnload.wear(S.unload, on);
    if (S.jib) { S.jib.visible = on; S.old.visible = !on; }
  }

  function jobOf(L, k, spots) { return k < VARIANTS ? building(L, k, spots) : D.FPUsed.guarded(building(L, k, spots)); }
  const variantOf = (b, was) => { if (!D.FPUsed || !D.FPUsed.has(b.type)) return was; try { return D.FPUsed.variant(b, was); } catch (e) { return was; } };
  /** Between the look of js/fp/used.js and the old one. */
  function redress(v) {
    const S = v.dress, U = S && S.used;
    if (!U) return;
    const on2 = D.FPUsed.look(U.b);
    if (on2 >= 0 && !U.V) {
      const k = VARIANTS + on2;
      U.V = U.list[k] || build(U.L, k, v.marks || D.FPModels.numbers(U.b.type, U.b.owner, U.b.tileW, U.b.tileH));
      if (!U.V) return;
      U.list[k] = U.V;
    }
    const V = on2 >= 0 ? U.V : U.old;
    if (V === U.now) return;
    const on = S.on;
    wear(S, false);
    for (const o of S.extra) o.removeFromParent();
    S.swap.length = 0; S.extra.length = 0;
    U.meshes.forEach((o, i) => { if (V.swap[i]) S.swap.push([o, o.geometry, V.swap[i]]); });
    for (const e of V.extra) {
      const o = D.FPUsed.apart(() => meshOf(e));
      o.castShadow = v.shadow !== false;
      const like = U.meshes.find((c) => c.worn);
      if (like) (o.worn = like.worn), (o.onBeforeRender = like.onBeforeRender);
      U.body.add(o); S.extra.push(o);
      o.visible = false;
    }
    U.now = V;
    wear(S, on);
  }

  function attach(b, v, V) {
    const obj = v.obj, body = obj.children.find((c) => c.name === 'body');
    const S = { on: false, far: false, swap: [], extra: [], jib: null, old: null, home: obj.parent };
    if (V.used !== undefined) S.used = { b, V, now: V, body, meshes: body.children.slice() };
    body.children.forEach((o, i) => { if (V.swap[i]) S.swap.push([o, o.geometry, V.swap[i]]); });
    const like = body.children.find((c) => c.worn);
    for (const e of V.extra) {
      const o = meshOf(e);
      o.castShadow = v.shadow !== false;
      if (like) (o.worn = like.worn), (o.onBeforeRender = like.onBeforeRender);
      body.add(o); S.extra.push(o);
    }
    if (V.jib) {
      const piv = obj.children.find((c) => c.name === 'mover');
      S.old = piv.children[0];
      S.jib = new THREE.Group(); S.jib.name = 'jib';
      for (const e of V.jib) { const o = meshOf(e); o.castShadow = v.shadow !== false; S.jib.add(o); }
      piv.add(S.jib);
    }
    // Moving parts keep their meshes and materials and take other geometry.
    for (const G of V.gear || []) {
      let o = obj;
      for (const i of G.path) o = o && o.children[i];
      if (o && o.isMesh && o.material === G.m) S.swap.push([o, o.geometry, G.g]);
    }
    S.works = !!V.works; S.lod = V.lod || FINE;
    if (V.rig) S.rig = D.FPMachinery.attach(S, V.rig, v);
    if (V.unload && D.FPUnload) S.unload = D.FPUnload.attach(S, V.unload, b, v);
    // Whoever borrows the model for another view gets the shared one.
    obj.addEventListener('added', () => wear(S, obj.parent === S.home && !api.off && !S.held));
    v.dress = S;
    wear(S, true);
  }

  const host = { redress }, kept = new Map();
  /** Laying out the look of js/fp/used.js asks for the shared model again; those asks take nothing from Math.random. */
  function sharedOf(b, later) {
    const get = () => D.FPModels.building(b.type, b.owner, b.tileW, b.tileH);
    if (!D.FPUsed || !D.FPUsed.has(b.type)) return get();
    const key = b.type + ':' + b.owner, was = (b.id * 7 + 1) % VARIANTS, L = kept.get(key);
    try {
      if (later && L && made.get(L) && made.get(L)[was] && variantOf(b, was) !== was && !made.get(L)[variantOf(b, was)]) return D.FPUsed.apart(get);
      const obj = get();
      kept.set(key, D.FPModels.layout(obj));
      return obj;
    } catch (e) { return get(); }
  }
  const api = {
    stats, off: false,
    /** For the unloading arm seen in flight (js/fp/airunload.js). */
    kit(three) { THREE = THREE || three; return { Kit, merge, paints }; },
    /**
     * Lay out ahead the fittings building `b` will wear once it stands, about `ms`
     * milliseconds at a time. True once there is nothing left to do for it.
     */
    prepare(three, b, dist, ms) {
      if (dist > REACH || api.off || b.type === 'concrete' || !D.FPModels.prepareNumbers) return true;
      THREE = three;
      const L = D.FPModels.layout && D.FPModels.layout(sharedOf(b, true));
      if (!L) return true;
      let list = made.get(L);
      if (!list) made.set(L, (list = []));
      const was = (b.id * 7 + 1) % VARIANTS, k = list[was] ? variantOf(b, was) : was;
      if (list[k]) return true;
      const t0 = performance.now();
      try {
        if (!ahead || ahead.L !== L || ahead.k !== k) {
          if (!D.FPModels.prepareNumbers(b.type, b.owner, b.tileW, b.tileH, ms)) return false;
          ahead = { L, k, job: jobOf(L, k, D.FPModels.numbers(b.type, b.owner, b.tileW, b.tileH)) };
          if (performance.now() - t0 > ms) return false;
        }
        for (;;) {
          const s = ahead.job.next();
          if (s.done) { if (s.value) list[k] = s.value; ahead = null; return k !== was || variantOf(b, was) === was || !!list[variantOf(b, was)]; }
          if (performance.now() - t0 > ms) return false;
        }
      } catch (e) { ahead = null; return true; } // sync() tries again and reports it
    },
    forget() { ahead = null; },
    /** The fittings `b` will wear, null if none, undefined while `ms` more work leaves them unfinished. */
    ahead(three, b, ms) {
      if (api.off || b.type === 'concrete') return null;
      const L = D.FPModels.layout && D.FPModels.layout(sharedOf(b));
      if (!L) return null;
      const was = (b.id * 7 + 1) % VARIANTS, k = variantOf(b, was);
      let list = made.get(L);
      if (!list || !list[k] || !list[was]) {
        if (ahead && (ahead.L !== L || (ahead.k !== k && ahead.k !== was)) && ms < 1e6) {
          // Finish what is under way rather than start over.
          const t0 = performance.now(), J = ahead;
          try { for (;;) { const s = J.job.next(); if (s.done) { if (s.value) made.get(J.L)[J.k] = s.value; ahead = null; break; } if (performance.now() - t0 > ms) return undefined; } } catch (e) { ahead = null; }
          return undefined;
        }
        if (!api.prepare(three, b, 0, ms)) {
          if (ms < 1e6 || k === was) return undefined;
          for (let i = 0; i < 3 && !api.prepare(three, b, 0, ms); i++);
        }
        list = made.get(L);
      }
      const V = list && (list[variantOf(b, was)] || list[was]);
      return V && V.verts ? V : null;
    },
    /** Dress a finished building seen from the ground. Call after its scars are bound. */
    sync(three, b, v, dist, game) {
      if (D.FPShutters && b.buildProgress < 1) D.FPShutters.site(game);
      if (D.FPUsed && D.FPUsed.has(b.type)) try { D.FPUsed.tend(game); } catch (e) { /* the old fittings stay */ }
      const S = v.dress;
      if (S) {
        if (S.used && S.used.now === S.used.old && D.FPUsed.look(b) >= 0) try { redress(v); } catch (e) { D.FPUsed.fail(e); }
        const far = dist > (S.far ? S.lod - 10 : S.lod);
        if (far !== S.far) { S.far = far; if (S.on) for (const [o, , b] of S.swap) if (b.userData.far) o.geometry = far ? b.userData.far : b; }
        return;
      }
      if (v.dress !== undefined || b.buildProgress < 1 || v.site || dist > REACH || api.off) return;
      if (D.FPScars && !v.worn && b.type !== 'concrete') return;
      THREE = three;
      const L = D.FPModels.layout && D.FPModels.layout(v.obj);
      if (!L) { v.dress = null; return; }
      let list = made.get(L);
      if (!list) made.set(L, (list = []));
      const k = (b.id * 7 + 1) % VARIANTS;
      if (!list[k]) {
        // Spread the work: freely while the view opens, a little each frame after.
        const now = performance.now();
        if (game !== lastGame) (lastGame = game), (opened = now);
        if (now - frameAt > 12) (frameAt = now), (spent = 0);
        if (spent > (now - opened < 1000 ? 40 : 3)) return;
        try {
          const spots = v.marks || (v.marks = D.FPModels.numbers(b.type, b.owner, b.tileW, b.tileH));
          list[k] = build(L, k, spots);
        } catch (e) { console.warn('dressing skipped', e); list[k] = { verts: 0 }; }
        spent += performance.now() - now;
      }
      if (!list[k].verts) { v.dress = null; return; }
      const u = variantOf(b, k);
      if (u !== k) {
        const body = v.obj.children.find((c) => c.name === 'body'), n0 = body ? body.children.length : 0;
        try {
          if (!list[u]) {
            const now = performance.now();
            if (game !== lastGame) (lastGame = game), (opened = now);
            if (now - frameAt > 12) (frameAt = now), (spent = 0);
            if (spent > (now - opened < 1000 ? 40 : 3)) return;
            const spots = v.marks || (v.marks = D.FPModels.numbers(b.type, b.owner, b.tileW, b.tileH));
            const V = build(L, u, spots);
            if (V) list[u] = V;
            spent += performance.now() - now;
          }
          if (list[u]) {
            D.FPUsed.host(host);
            for (const e of list[k].extra) meshOf(e);
            D.FPUsed.apart(() => attach(b, v, list[u]));
            v.dress.used.old = list[k];
            D.FPUsed.wore(v);
            return;
          }
        } catch (e) {
          try {
            if (v.dress) wear(v.dress, false);
            if (body) { while (body.children.length > n0) body.children[body.children.length - 1].removeFromParent(); body.children.forEach((o, i) => { o.geometry = L.body.children[i].geometry; }); }
            v.dress = undefined;
            D.FPUsed.fail(e);
          } catch (e2) { /* the old fittings stay */ }
        }
      }
      attach(b, v, list[k]);
      if (D.FPUsed && D.FPUsed.has(b.type) && D.FPUsed.off && !D.FPUsed.broken()) {
        const w = D.FPUsed.peek ? D.FPUsed.peek(b) : -1;
        if (w >= 0) { D.FPUsed.host(host); v.dress.used = { b, V: null, old: list[k], now: list[k], body: v.obj.children.find((c) => c.name === 'body'), list, L }; v.dress.used.meshes = v.dress.used.body.children.filter((c) => !v.dress.extra.includes(c)); D.FPUsed.wore(v); }
      }
    },
    /** Show or hide every fitting, or only those of js/fp/works.js, for comparison. */
    toggle(views, on, works) {
      if (!works) api.off = !on;
      for (const v of views.values()) if (v.dress && (!works || v.dress.works)) { if (works) v.dress.held = !on; wear(v.dress, on); }
    },
  };
  D.FPDress = api;
})(typeof window !== 'undefined' ? window : globalThis);
