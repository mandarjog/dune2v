/* global Dune2 */
/**
 * The unloading arm of the refinery, seen from the ornithopter.
 *
 * The screw-conveyor crane of js/fp/unload.js is built again for flight, with stouter bars
 * and an open trough, and drawn with the flight skin of js/fp/airroofs.js. Its pedestal and
 * its stowed arm are merged into a private copy of the refinery's flight body, so an idle
 * arm costs no draw. While it works, the arm and the spice it carries are one mesh. The
 * heap of js/fp/airgather.js waits for the head and shrinks under it.
 *
 * Everything is undone on landing. The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, PI = Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const toward = (v, to, s) => (v < to ? Math.min(to, v + s) : Math.max(to, v - s));
  const hash = (i) => Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1;
  const frac = (v) => v - Math.floor(v);
  const LENS = 1 / Math.tan((35 * PI) / 180);

  let THREE = null, C = null, seed = 216;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  const G = { base: 0.8, jib: 6.35, seg: 5.2, min: 4.8, max: 18.5, stow: 6.2, up: 5.3, rest: 4.45, rim: 3.7, hop: 1.38, spout: 0.98, lip: 5.85, belt: 0.6 };
  const T = { meet: 80, linger: 1.5, least: 1.8, hurry: 0.5, slew: 1.8, late: 2.6, reach: 7, drop: 8, belt: 8, far: 320, cards: 170, stout: 0.13, wide: 1.25, spice: 1 };

  const STATIONS = [
    { id: 'south', x: 3.0, z: 8.5, a0: 0, a1: PI, home: 0, silo: 1, intake: 1.5 },
    { id: 'east', x: 13.3, z: -0.6, a0: -PI / 2, a1: PI / 2, home: -PI / 2, silo: 1, intake: -0.72 },
    { id: 'north', x: 3.0, z: -8.5, a0: -PI, a1: 0, home: 0, silo: 0, intake: -1.5 },
    { id: 'southwest', x: -8.6, z: 8.75, a0: 0, a1: PI, home: 0, wall: [-10.2, 7.0], r: 1.1 },
    { id: 'northwest', x: -8.6, z: -8.75, a0: -PI, a1: 0, home: 0, wall: [-10.2, -7.0], r: 1.1, north: true },
    { id: 'west-south', x: -13.6, z: 8.75, a0: 0, a1: PI + 1.3, home: 0, wall: [-11.6, 7.0], r: 1.1 },
    { id: 'southeast', x: 12.2, z: 8.5, a0: -1.3, a1: PI, home: PI, silo: 1, intake: 1.0 },
    { id: 'northeast', x: 12.2, z: -8.5, a0: -PI, a1: 1.3, home: -PI, silo: 0, intake: -1.0 },
    { id: 'west-north', x: -13.6, z: -8.75, a0: -PI - 1.3, a1: 0, home: 0, wall: [-11.6, -7.0], r: 1.1, north: true },
  ];

  const stats = { served: 0, fell: 0, lost: 0, resumed: 0, built: 0, ahead: 0, onSpot: 0, worst: 0, cards: 0, ms: 0, tris: 0, idleTris: 0, draws: 0, cut: 0 };
  const made = new WeakMap(), rigs = new Map(), claims = new Map(), loose = new Set(), fallen = [];
  let live = 0;

  const U = () => D.FPUnload.kit;
  const usable = () => !api.off && !api.broken && !!D.FPUnload && !!D.FPUnload.kit && !!D.FPDress && !!D.FPDress.kit && !!D.AirRoofs && !!D.AirGather && !!D.FPModels;

  function fail(e) {
    if (!api.broken) console.warn('air unloading arm skipped', e);
    api.broken = true;
    try { clear(); } catch (e2) { rigs.clear(); claims.clear(); }
  }

  // ---------- modelling ----------
  /** The kit of js/fp/dress.js with bars stout enough to hold still from the air. */
  function stout(H, L, lift, o = {}) {
    const K = new H.Kit(L, lift), bar = K.bar, cyl = K.cyl, hexa = K.hexa, lathe = K.lathe;
    K.noPlan = true;
    K.bar = function (m, a, b, t, t2, side) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (o.drop && o.drop(a, b, t, m)) return;
      if (l < 0.2 && t < 0.07) return;
      const k = Math.max(T.stout, t * 1.3);
      return bar.call(this, m, a, b, k, Math.max(T.stout, (t2 || t) * 1.3), side);
    };
    K.cyl = function (m, a, b, r0, r1, seg, caps) {
      if (r0 <= 0.05 && Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) < 0.15) return;
      if (r0 <= 0.05) { r0 = 0.075; r1 = 0.075; }
      return cyl.call(this, m, a, b, r0, r1, Math.min(seg || 10, 10), caps);
    };
    K.hexa = function (m, c, X, Y, Z, kind, skip) {
      const e = Math.max(Math.hypot(...X), Math.hypot(...Y), Math.hypot(...Z));
      if (e < 0.07) return;
      return hexa.call(this, m, c, X, Y, Z, kind, skip);
    };
    K.lathe = function (m, x, y, z, pts, seg, a0, a1) { return lathe.call(this, m, x, y, z, pts, Math.min(seg || 12, 18), a0, a1); };
    return K;
  }

  function palette(L, C0) {
    const P = U().colours(L, C0), of = (c, k = 1) => ({ m: L.mats.bsteel, c: new THREE.Color(c).multiplyScalar(k) });
    P.spice = of('#b0603c', T.spice); P.spice2 = of('#8c4a30', T.spice); P.spice3 = of('#c4724a', T.spice); P.spice4 = of('#7c4530', T.spice);
    P.ochre = of('#c09a4c', 0.95);
    return P;
  }

  /** An open trough, its screw left bare to the sky. */
  function trough(K, P, a, b, r) {
    const n = 5, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz), dir = [dx / l, dy / l, dz / l];
    const h = Math.hypot(dir[0], dir[2]) || 1, s = [-dir[2] / h, 0, dir[0] / h], q = [s[1] * dir[2] - s[2] * dir[1], s[2] * dir[0] - s[0] * dir[2], s[0] * dir[1] - s[1] * dir[0]];
    const at = (t, w, rr = r) => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t + (s[k] * Math.cos(w) + q[k] * Math.sin(w)) * rr);
    K.begin(P.iron, 'plain');
    for (let i = 0; i < n; i++) {
      const w0 = PI - 0.35 + (i / n) * (PI + 0.7), w1 = PI - 0.35 + ((i + 1) / n) * (PI + 0.7);
      const n0 = [0, 1, 2].map((k) => s[k] * Math.cos(w0) + q[k] * Math.sin(w0)), n1 = [0, 1, 2].map((k) => s[k] * Math.cos(w1) + q[k] * Math.sin(w1));
      K.quad(at(0, w0), at(1, w0), at(1, w1), at(0, w1), n0, n0, n1, n1);
      const m0 = n0.map((v) => -v), m1 = n1.map((v) => -v);
      K.quad(at(0, w0, r - 0.03), at(1, w0, r - 0.03), at(1, w1, r - 0.03), at(0, w1, r - 0.03), m0, m0, m1, m1);
    }
    K.end();
    for (const w of [-0.35, PI + 0.35]) K.bar(P.ochre, at(0, w), at(1, w), 0.12, 0.12);
    K.cyl(P.iron, a, b, 0.08, 0.08, 6, 0);
    U().helix(K, P.galv, a, b, 0.08, r - 0.1, 0.9, 5);
  }

  function section(K, P, k) {
    const w = (0.46 - k * 0.06) * T.wide, y0 = -0.3 + k * 0.04, y1 = 0.2 - k * 0.04, r = (0.42 - k * 0.03) * T.wide, l = G.seg;
    const x0 = k === 0 ? -0.2 : 0, x1 = k === 2 ? l - 0.25 : l;
    for (const s of [-1, 1]) {
      K.bar(P.ochre, [x0, y0, s * w], [x1, y0, s * w], 0.13, 0.14);
      K.bar(P.ochre, [x0, y1, s * w], [x1, y1, s * w], 0.12, 0.12);
      const n = 4, st = (x1 - x0) / n;
      for (let i = 0; i < n; i++) K.bar(P.ochre2, [x0 + i * st, y0, s * w], [x0 + (i + 1) * st, y1, s * w], 0.1);
      K.box(P.band, 0.35, y1 - y0 + 0.18, 0.16, x1 - 0.15, (y0 + y1) / 2, s * w, 'plain');
    }
    for (let i = 0; i <= 4; i++) { const a = x0 + ((x1 - x0) * i) / 4; K.bar(P.ochre2, [a, y0, -w], [a, y0, w], 0.1); }
    K.box(P.body2, x1 - x0, 0.06, w * 1.8, (x0 + x1) / 2, y1 + 0.02, 0, 'plain');
    trough(K, P, [k === 0 ? G.spout : 0.05, G.belt - k * 0.03, 0], [x1, G.belt - k * 0.03, 0], r);
  }

  function slew(K, P) {
    K.lathe(P.steel, 0, -0.32, 0, [[0.55, 0], [0.75, 0.03], [0.75, 0.12], [0.6, 0.16], [0, 0.16]], 16);
    K.prism(P.body, [[-1.0, -0.16, -0.6], [0.5, -0.16, -0.6], [0.5, 0.55, -0.6], [0.2, 0.8, -0.6], [-0.85, 0.8, -0.6], [-1.0, 0.6, -0.6]], [0, 0, 1.2]);
    K.box(P.iron, 0.3, 0.85, 1.3, -1.05, 0.25, 0, 'plain');
    for (let i = 0; i < 2; i++) K.box(P.ochre, 0.06, 0.18, 1.34, -1.2, 0.05 + i * 0.4, 0, 'plain');
    K.box(P.band, 1.3, 0.2, 1.24, -0.3, 0.42, 0, 'plain');
    K.box(P.band, 0.9, 0.06, 1.1, -0.3, 0.82, 0, 'plain');
    for (const s of [-1, 1]) {
      K.bar(P.ochre, [-0.7, 0.75, s * 0.4], [-0.1, 2.1, s * 0.15], 0.14);
      K.bar(P.ochre, [0.35, 0.6, s * 0.4], [-0.1, 2.1, s * 0.15], 0.14);
      K.cyl(P.iron, [-0.1, 2.08, s * 0.15], [G.seg - 0.4, 0.25, s * 0.6], 0.07, 0.07, 5, 0);
      K.cyl(P.iron, [-0.1, 2.08, s * 0.15], [-1.05, 0.65, s * 0.45], 0.07, 0.07, 5, 0);
    }
    K.cyl(P.steel, [-0.1, 2.1, -0.25], [-0.1, 2.1, 0.25], 0.16, 0.16, 8);
    section(K, P, 0);
    const lip = G.lip - G.jib;
    K.box(P.body2, 0.55, 0.7, 0.75, G.spout - 0.2, 0.5, 0, 'plain');
    K.lathe(P.galv, G.spout, lip, 0, [[0.4, 0], [0.36, 0.15], [0.3, 0.8]], 12);
    K.lathe(P.dark, G.spout, lip, 0, [[0.26, 0.2], [0.38, 0.01]], 12);
    K.cyl(P.ochre, [G.spout, lip + 0.04, 0], [G.spout, lip + 0.14, 0], 0.42, 0.41, 12, 0);
  }

  function tip(K, P) {
    section(K, P, 2);
    const x = G.seg, lo = G.up - G.jib + 0.3;
    K.box(P.body, 0.85, 0.7, 0.95, x - 0.1, 0.5, 0, 'plain');
    K.box(P.band, 0.89, 0.16, 0.99, x - 0.1, 0.6, 0, 'plain');
    K.box(P.ochre, 0.7, 0.08, 0.8, x - 0.1, 0.88, 0, 'plain');
    K.cyl(P.steel, [x - 0.1, 0.45, 0.45], [x - 0.1, 0.45, 0.7], 0.24, 0.24, 10);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.78, c = Math.cos(a) * 0.4, s = Math.sin(a) * 0.4; K.bar(P.ochre, [x + c, lo, s], [x + c, 1.2, s], 0.1); }
    for (const y of [lo, 0.6, 1.2]) K.lathe(P.steel, x, y, 0, [[0.38, -0.06], [0.44, -0.05], [0.44, 0.05], [0.38, 0.06]], 10);
  }

  function elevator(K, P) {
    const l = 5;
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU, c = Math.cos(a) * 0.31, s = Math.sin(a) * 0.31; K.bar(P.galv, [c, 0.35, s], [c, l, s], 0.1); }
    for (let y = 0.6; y < l; y += 1.1) K.lathe(P.ochre2, 0, y, 0, [[0.3, -0.06], [0.36, -0.05], [0.36, 0.05], [0.3, 0.06]], 8);
    K.cyl(P.steel, [0, l, 0], [0, l + 0.3, 0], 0.32, 0.28, 8);
    K.cyl(P.ochre, [0, l + 0.3, 0], [0, l + 0.4, 0], 0.2, 0.14, 8);
    K.lathe(P.ochre, 0, 0, 0, [[0.52, 0.06], [0.52, 0.2], [0.33, 0.45]], 14);
    K.lathe(P.dark, 0, 0, 0, [[0.28, 0.42], [0.48, 0.08]], 14);
    K.lathe(P.band, 0, 0, 0, [[0.53, 0.12], [0.53, 0.2], [0.52, 0.21]], 14);
    K.cyl(P.iron, [0, 0.05, 0], [0, l, 0], 0.07, 0.07, 5, 0);
    U().helix(K, P.galv, [0, 0.1, 0], [0, l - 0.2, 0], 0.07, 0.24, 0.9, 5);
  }

  /** A broad run of spice one metre long, its bands kept wide. */
  function run(K, P, r, vertical) {
    const n = 14, m = 6, tones = [P.spice, P.spice2, P.spice3];
    const at = (i, j) => {
      const t = i / n, a = (j / m) * TAU, k = r * (0.92 + 0.12 * hash((i % n) * 3 + (j % m) * 7));
      return vertical ? [Math.cos(a) * k, t, Math.sin(a) * k] : [t, Math.sin(a) * k * 0.6, Math.cos(a) * k];
    };
    const nr = (j) => { const a = (j / m) * TAU; return vertical ? [Math.cos(a), 0, Math.sin(a)] : [0, Math.sin(a), Math.cos(a)]; };
    tones.forEach((tone, c) => {
      K.begin(tone, 'plain');
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const h = hash(i * 5.3 + (j >> 1) * 1.7), pick = h < 0.55 ? 0 : h < 0.8 ? 1 : 2;
        if (pick === c) K.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), nr(j), nr(j), nr(j + 1), nr(j + 1));
      }
      K.end();
    });
  }

  /** One clod, light or dark, that rides the run. */
  function clod(K, P, k) {
    const tone = [P.spice3, P.spice4, P.spice, P.spice2][k % 4], n = 6, top = [0.03, 0.15, 0], bot = [0, -0.12, 0];
    const ring = (i) => { const a = (i / n) * TAU, r = 0.2 + 0.12 * hash(i % n + k * 7); return [Math.cos(a) * r * 1.25, 0.02, Math.sin(a) * r]; };
    K.begin(tone, 'plain');
    for (let i = 0; i < n; i++) {
      const a = ring(i), b = ring(i + 1), w = ((i + 0.5) / n) * TAU, c = Math.cos(w), s = Math.sin(w);
      K.tri(top, a, b, [0, 1, 0], [c * 0.8, 0.6, s * 0.8], [c * 0.8, 0.6, s * 0.8]);
      K.tri(bot, a, b, [0, -1, 0], [c, 0, s], [c, 0, s]);
    }
    K.end();
  }

  function pedestal(K, P, S, L) {
    U().pedestal(K, P, S, L);
    const b = G.base, cx = S.x + Math.cos(S.home) * G.stow, cz = S.z + Math.sin(S.home) * G.stow;
    // Footings sunk into the slab.
    K.lathe(P.stone, S.x, b - 0.5, S.z, [[1.1, 0], [1.1, 0.6], [1.02, 0.65]], 16);
    K.box(P.stone, 0.8, 0.6, 0.8, cx, b - 0.2, cz, 'plain');
    const rr = (S.r || G.hop) * 0.78;
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU + 0.78; K.box(P.stone, 0.36, 0.8, 0.36, S.x + Math.cos(a) * rr, b - 0.05, S.z + Math.sin(a) * rr, 'plain'); }
  }

  const CLODS = 26;
  function* building(L) {
    D.FPUnload.init(THREE);
    const H = D.FPDress.kit(THREE), C0 = H.paints(L), P = palette(L, C0), m = L.mats.bsteel;
    const part = (lift, fn) => { const K = stout(H, L, lift); fn(K, P); return H.merge(K, m, null); };
    const B = { L, P, H, m, stations: {}, spares: [] };
    B.slew = part(G.jib, slew); yield;
    B.mid = part(G.jib, (K) => section(K, P, 1));
    B.tip = part(G.jib, tip); yield;
    B.lift = part(3, elevator);
    B.belt = part(G.jib, (K) => run(K, P, 0.5, false));
    B.rise = part(3, (K) => run(K, P, 0.24, true));
    B.load = part(G.rim, U().hopperLoad);
    B.clods = [0, 1, 2, 3].map((k) => part(G.jib, (K) => clod(K, P, k)));
    yield;
    const e = (G.stow - G.seg) / 2, z = [0, 0, 0];
    B.parked = U().join([[B.slew, z], [B.mid, [e, 0, 0]], [B.tip, [2 * e, 0, 0]], [B.lift, [G.stow, G.rest - G.jib, 0]]]);
    B.srcs = [B.slew, B.mid, B.tip, B.lift, B.belt, B.rise, B.load, B.rise, B.rise];
    for (let i = 0; i < CLODS; i++) B.srcs.push(B.clods[i % 4]);
    B.armN = B.parked.attributes.position.count;
    B.work = U().join(B.srcs.map((g) => [g, z]));
    for (const k of ['position', 'normal']) B.work.attributes[k].setUsage(THREE.DynamicDrawUsage);
    B.work.boundingSphere = new THREE.Sphere(new THREE.Vector3(), G.max + 4);
    B.work.boundingBox = new THREE.Box3(new THREE.Vector3(-G.max - 2, -6, -G.max - 2), new THREE.Vector3(G.max + 2, 6, G.max + 2));
    B.skin = D.AirRoofs.skin(THREE, m);
    stats.tris = B.work.attributes.position.count / 3;
    yield;
    return B;
  }

  function* stationOf(B, S) {
    const K = stout(B.H, B.L, 0, { drop: (a, b, t, m) => t <= 0.05 && m === B.P.galv });
    pedestal(K, B.P, S, B.L);
    const list = new Map();
    for (const m of K.out.keys()) list.set(m, B.H.merge(K, m, null));
    yield;
    const c = Math.cos(S.home), s = Math.sin(S.home), arm = U().join([[B.parked, [0, 0, 0]]]);
    const p = arm.attributes.position.array, n = arm.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], z = p[i + 2], a = n[i], d = n[i + 2];
      p[i] = S.x + c * x - s * z; p[i + 1] += G.jib; p[i + 2] = S.z + s * x + c * z;
      n[i] = c * a - s * d; n[i + 2] = s * a + c * d;
    }
    return { list, arm, merged: new WeakMap() };
  }

  /** Whether a point of the refinery stands where the station or its arm goes. */
  function intrudes(S, I, x, y, z) {
    if (y < 0.88) return false;
    const dx = x - S.x, dz = z - S.z, r = Math.hypot(dx, dz);
    if (r < 1.6) return true;
    const c = Math.cos(S.home), s = Math.sin(S.home), al = dx * c + dz * s, ac = -dx * s + dz * c;
    if (Math.hypot(al - G.stow, ac) < 0.85) return true;
    if (al > -1.4 && al < G.stow && Math.abs(ac) < 0.85 && y > 4.3) return true;
    const ex = I.head[0] - I.foot[0], ez = I.head[2] - I.foot[2], t = clamp01(((x - I.foot[0]) * ex + (z - I.foot[2]) * ez) / (ex * ex + ez * ez));
    if (Math.hypot(x - I.foot[0] - ex * t, z - I.foot[2] - ez * t) < 0.65 && Math.abs(y - mix(I.foot[1], I.head[1], t)) < 0.9) return true;
    if (Math.hypot(x - I.head[0], z - I.head[2]) < 1 && Math.abs(y - I.head[1]) < 1.2) return true;
    if (y > 4.6 && r < 6) { const a = U().bearing(S, x, z); return a > S.a0 - 0.05 && a < S.a1 + 0.05 && (Math.abs(z) > 7.2 || Math.abs(x) > 13.7 || x > 10); }
    return false;
  }

  /** A copy of a flight body with the pedestal and the stowed arm at its tail. */
  function merge(src, S, I, adds, arm) {
    const P = src.attributes.position.array, n0 = P.length / 3, added = (src.userData.added || 0) * 3, s0 = n0 - added;
    const tag = src.attributes.bPart ? src.attributes.bPart.array : src.attributes.aux ? src.attributes.aux.array : null;
    const keep = [];
    for (let i = 0; i < s0; i += 3) keep.push(i);
    let cut = 0;
    for (let i = s0; i < n0;) {
      const a = i, sd = tag ? tag[i * 4 + 2] : 0;
      let hit = false, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      do {
        for (let e = 0; e < 9; e += 3) {
          const x = P[i * 3 + e], y = P[i * 3 + e + 1], z = P[i * 3 + e + 2];
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
          if (!hit && intrudes(S, I, x, y, z)) hit = true;
        }
        i += 3;
      } while (i < n0 && (tag ? tag[i * 4 + 2] === sd : i - a < 6));
      const wide = x1 - x0 > 6 || z1 - z0 > 6;
      for (let j = a; j < i; j += 3) {
        let bad = hit;
        if (hit && wide) bad = intrudes(S, I, (P[j * 3] + P[j * 3 + 3] + P[j * 3 + 6]) / 3, (P[j * 3 + 1] + P[j * 3 + 4] + P[j * 3 + 7]) / 3, (P[j * 3 + 2] + P[j * 3 + 5] + P[j * 3 + 8]) / 3);
        if (bad) cut += 3; else keep.push(j);
      }
    }
    const kept = keep.length * 3, list = adds.concat(arm ? [arm] : []), more = list.reduce((t, g) => t + g.attributes.position.count, 0);
    if (!cut && !more) return null;
    const g = new THREE.BufferGeometry();
    for (const name in src.attributes) {
      const A = src.attributes[name], w = A.itemSize, out = new Float32Array((kept + more) * w), n3 = 3 * w;
      for (let k = 0; k < keep.length; k++) for (let q = 0, f = keep[k] * w, o = k * n3; q < n3; q++) out[o + q] = A.array[f + q];
      let o = kept * w;
      for (const q of list) { const b = q.attributes[name]; if (b && b.itemSize === w) out.set(b.array, o); o += q.attributes.position.count * w; }
      g.setAttribute(name, new THREE.BufferAttribute(out, w));
    }
    g.computeBoundingSphere(); g.computeBoundingBox();
    g.userData = Object.assign({}, src.userData);
    g.userData.added = (added - cut + more) / 3;
    g.userData.unload = kept;
    g.userData.arm = arm ? kept + more - arm.attributes.position.count : -1;
    g.userData.cut = cut / 3;
    return g;
  }

  /** The merged bodies of one flight layout. */
  function* layoutOf(B, S, L, V) {
    const st = B.stations[S.id], I = U().intakeOf(S, L), out = [], kids = L.body.children;
    const steel = kids.findIndex((o) => o.material === B.m);
    const used = new Set();
    for (let i = 0; i < kids.length; i++) {
      const o = kids[i], src = V.swap[i] || o.geometry, adds = [];
      if (st.list.has(o.material) && !used.has(o.material)) { adds.push(st.list.get(o.material)); used.add(o.material); }
      if (i === steel) for (const [m, g] of st.list) if (!kids.some((k) => k.material === m)) adds.push(g);
      if (src.index) { out.push(null); continue; }
      const g = merge(src, S, I, adds, i === steel ? st.arm : null);
      out.push(g);
      if (g && i === steel && !B.spares.length) B.spares.push(spare(B, g));
      if (g) yield;
    }
    return { out, steel };
  }

  /** The layout of the shared model, whatever it wears now. */
  function layoutOfView(v) {
    const body = v.obj.children.find((c) => c.name === 'body'), o = body && body.children[0];
    if (!o) return null;
    const L = D.FPModels.layout(v.obj);
    if (L) return L;
    const e = v.airRoof && v.airRoof.list.find((q) => q.o === o), d = v.dress && v.dress.swap.find((q) => q[0] === o);
    const g0 = e ? e.g0 : d ? d[1] : null;
    return g0 ? D.FPModels.layout({ children: [{ name: 'body', children: [{ geometry: g0 }] }] }) : null;
  }
  function plain(v) {
    const L = layoutOfView(v);
    if (!L) return v.obj;
    const body = v.obj.children.find((c) => c.name === 'body'), o = body.children[0];
    if (D.FPModels.layout(v.obj)) return v.obj;
    const e = v.airRoof && v.airRoof.list.find((q) => q.o === o), d = v.dress && v.dress.swap.find((q) => q[0] === o);
    const g0 = e ? e.g0 : d[1];
    return { children: v.obj.children.map((c) => (c === body ? { name: 'body', children: body.children.map((k, i) => (i ? k : { geometry: g0, material: e ? e.m0 : o.material })) } : c)) };
  }

  function model(L) {
    let M = made.get(L);
    if (!M) made.set(L, (M = { L, B: null, job: building(L), jobs: new Map(), layouts: new WeakMap() }));
    return M;
  }
  function* whole(M, L, S, V) {
    if (!M.B) { M.B = yield* M.job; stats.built++; }
    if (!M.B.stations[S.id]) M.B.stations[S.id] = yield* stationOf(M.B, S);
    let l = M.layouts.get(V);
    if (!l) M.layouts.set(V, (l = {}));
    if (!l[S.id]) l[S.id] = yield* layoutOf(M.B, S, L, V);
    return l[S.id];
  }
  const halves = new Set();
  /** Let go of a build left half done or failed, so that a later attempt starts it anew. */
  function unmake(M) {
    M.now = null;
    if (!M.B) M.job = building(M.L);
    halves.delete(M);
  }
  function dropAhead() { for (const M of [...halves]) unmake(M); }
  function prepare(b, v, ms) {
    const L = layoutOfView(v);
    if (!D.FPUnload.fits(L)) return true;
    const t0 = performance.now(), obj = plain(v);
    if (!D.AirRoofs.prepare(THREE, b, obj, ms)) return false;
    const V = D.AirRoofs.ahead(THREE, b, obj);
    if (!V) return true;
    const M = model(L), [x, z] = D.FPUnload.dockOf(b), S = stationFor(x, z) || STATIONS[0];
    const l = M.layouts.get(V);
    if (l && l[S.id]) return true;
    // One job at a time on a model, so that the shared arm is built once.
    if (!M.now) (M.now = whole(M, L, S, V)), halves.add(M);
    let r;
    try {
      r = own(() => {
        let q;
        do q = M.now.next(); while (!q.done && performance.now() - t0 < ms);
        return q;
      });
    } catch (e) { unmake(M); throw e; }
    if (ms !== Infinity) stats.worst = Math.max(stats.worst, performance.now() - t0);
    if (!r.done) return false;
    M.now = null; halves.delete(M);
    if (ms === Infinity) stats.onSpot++; else stats.ahead++;
    const l2 = M.layouts.get(V);
    return !!(l2 && l2[S.id]);
  }
  const ready = (b, v) => {
    const L = layoutOfView(v);
    if (!D.FPUnload.fits(L)) return true;
    const M = made.get(L);
    if (!M || !M.B) return false;
    const V = D.AirRoofs.ahead(THREE, b, plain(v));
    if (!V) return true;
    const [x, z] = D.FPUnload.dockOf(b), S = stationFor(x, z) || STATIONS[0], l = M.layouts.get(V);
    return !!(l && l[S.id]);
  };

  function chores(three, game, buildings, cam, out, then) {
    if (!usable() || !game) return;
    THREE = three;
    for (const b of game.buildings || []) {
      if (b.type !== 'refinery' || b.hp <= 0 || b.buildProgress < 1) continue;
      const v = buildings.get(b.id);
      if (!v || !v.obj || v.site) continue;
      const L = layoutOfView(v);
      if (!D.FPUnload.fits(L)) continue;
      const M = made.get(L);
      if (M && M.done && M.done.has(b.id + ':' + b.dockTileX + ':' + b.dockTileY) && holdsDone()) continue;
      const fn = (ms) => {
        try {
          if (!prepare(b, v, ms)) return false;
          if (!holdsAhead()) return false;
          const N = made.get(L);
          if (N) (N.done || (N.done = new Set())).add(b.id + ':' + b.dockTileX + ':' + b.dockTileY);
          return true;
        } catch (e) { fail(e); return true; }
      };
      const list = () => { const N = made.get(L); return N && N.B ? [[N.B.work, N.B.skin, { receiveShadow: true, castShadow: true }]] : []; };
      if (!cam) out.push(then ? then(list, fn) : fn);
      else out.push({ rank: 40 + Math.hypot(v.obj.position.x - cam.x, v.obj.position.z - cam.z) * 0.3, fn: then ? then(list, fn) : fn });
    }
  }

  const holdsDone = () => !D.AirGather.built || D.AirGather.built().every((W) => holds.has(W) || !D.FPUnload.HOLDS[W.id]);
  /** Where the head goes into each kind of hold, one kind at a time. */
  function holdsAhead() {
    if (!D.AirGather.built) return true;
    for (const W of D.AirGather.built()) if (!holds.has(W) && D.FPUnload.HOLDS[W.id]) { holdOf(W); return holdsDone(); }
    return true;
  }

  // ---------- the arm on one refinery ----------
  function spare(B, like) {
    if (B.spares.length) return B.spares.pop();
    const g = new THREE.BufferGeometry(), n = B.work.attributes.position.count;
    for (const name in like.attributes) {
      const w = like.attributes[name].itemSize, b = B.work.attributes[name], a = new Float32Array(n * w);
      if (b && b.itemSize === w) a.set(b.array);
      const A = new THREE.BufferAttribute(a, w);
      if (name === 'position' || name === 'normal') A.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, A);
    }
    g.boundingSphere = B.work.boundingSphere; g.boundingBox = B.work.boundingBox;
    return g;
  }

  /** This refinery's own draw range over the shared buffers. */
  function mine(src) {
    const g = new THREE.BufferGeometry();
    for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
    g.boundingSphere = src.boundingSphere; g.boundingBox = src.boundingBox;
    g.userData = Object.assign({}, src.userData);
    return g;
  }

  function attach(b, v) {
    const obj = v.obj, L = layoutOfView(v), S0 = v.airRoof, V = D.AirRoofs.ahead(THREE, b, plain(v));
    const M = model(L), B = M.B, [x, z] = D.FPUnload.dockOf(b), S = stationFor(x, z) || STATIONS[0];
    const lay = M.layouts.get(V)[S.id], body = obj.children.find((c) => c.name === 'body');
    if (lay.steel < 0) return null;
    const swaps = [];
    let arm = null;
    L.body.children.forEach((k, i) => {
      const g = lay.out[i], o = body.children[i];
      if (!g || !o) return;
      let e = S0.list.find((q) => q.o === o);
      if (!e) {
        e = { o, g0: o.geometry, g1: o.geometry, m0: o.material, m1: D.AirRoofs.skin(THREE, o.material), extra: true };
        S0.list.push(e);
        if (S0.on) o.material = e.m1;
      }
      const was = e.g1, now = g.userData.arm >= 0 ? mine(g) : g;
      if (o.geometry === was && S0.on) o.geometry = now;
      e.g1 = now;
      swaps.push({ e, was, now });
      stats.cut += g.userData.cut;
      if (g.userData.arm >= 0) arm = e;
    });
    if (!arm) return null;
    const root = new THREE.Group();
    root.name = 'mover';
    root.position.set(S.x, G.jib, S.z);
    const old = obj.children.find((c) => c.name === 'mover' && c.gear);
    if (old) root.gear = old.gear;
    const mesh = new THREE.Mesh(spare(B, arm.g1), arm.m1);
    mesh.castShadow = arm.o.castShadow; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.visible = false;
    mesh.onBeforeRender = arm.o.onBeforeRender;
    if (!root.gear) mesh.worn = arm.o.worn;
    root.add(mesh);
    const core = (src, inArm, on) => { const o = new THREE.Object3D(); o.src = src; o.inArm = inArm; o.visible = !!on; return o; };
    const parts = B.srcs.map((g, i) => core(g, i !== 6 && i !== 8, i < 4));
    const R = {
      b, v, B, S, L, root, mesh, parts, swaps, e: arm, arm: new THREE.Object3D(), I: U().intakeOf(S, L), old,
      a: U().axis(S.home, T.slew, 3), r: U().axis(G.stow, T.reach, 8), h: U().axis(G.rest, T.drop, 30),
      phase: 'stow', job: null, last: null, queue: [], t: 0, d: 0, wait: 0, lock: 0, turn: 0, spin: 0, flow: 0, front: 0, tail: 0, pour: 0, hop: 0, fed: 0, ride: 0,
      dx: b.dockTileX, dz: b.dockTileY, idle: true, fresh: true, seen: 0, ox: 0, oz: 0, pace: false, laid: [NaN, 0, 0, 0], F: null, gave: null, refused: null, swing: 0, swung: 0,
    };
    const k = (S.r || G.hop) / G.hop;
    parts[6].scale.set(k, 1, k);
    const dx = R.I.head[0] - S.x, dz = R.I.head[2] - S.z, ex = R.I.head[0] - R.I.foot[0], ey = R.I.head[1] - R.I.foot[1], ez = R.I.head[2] - R.I.foot[2], l = Math.hypot(ex, ey, ez);
    parts[8].position.set(dx - ex, R.I.foot[1] - G.jib, dz - ez);
    parts[8].quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(ex / l, ey / l, ez / l));
    R.feedLen = l;
    R.hook = () => show(R);
    obj.addEventListener('added', R.hook);
    obj.add(root);
    R.hook();
    rigs.set(b.id, R);
    stats.idleTris = swaps.reduce((t, s) => t + (s.now.attributes.position.count - s.now.userData.unload) / 3, 0);
    pose(R);
    return R;
  }

  /** Whoever borrows the model for another view gets the shared one. */
  function show(R) {
    const S = R.v.airRoof;
    R.root.visible = !!S && S.on && R.v.obj.parent === S.home && !api.hush && !api.off;
    if (api.hush && S && S.on && R.v.obj.parent === S.home) for (const s of R.swaps) s.e.o.geometry = s.was;
  }

  function wear(R) {
    const hide = !R.idle, g = R.e.g1, from = g.userData.arm;
    if (from < 0) return;
    const n = g.attributes.position.count, want = hide ? from : Infinity;
    if (g.drawRange.count !== want) g.setDrawRange(0, want);
    const A = R.v.airWreck;
    if (A && A.fit) {
      if (!R.F || R.fits !== A.fit) { R.fits = A.fit; R.F = A.fit.find((F) => F.e === R.e) || null; }
      const F = R.F;
      if (F && F.g && F.all != null) {
        const w = hide ? F.all - (n - from) : F.all;
        if (F.g.drawRange.count !== w) F.g.setDrawRange(0, w);
      }
    }
    R.mesh.visible = hide;
  }

  function fit(b, v) {
    if (b.type !== 'refinery' || !C || !usable()) return;
    const had = rigs.get(b.id);
    if (had && had.v === v) {
      had.b = b;
      if (!had.idle) wear(had);
      if (had.job || had.queue.length || (had.dx === b.dockTileX && had.dz === b.dockTileY) || (v.airWreck && !D.AirWreck.refit)) return;
      // The dock has moved out of reach: the arm is set up again on that side.
      const [x, z] = D.FPUnload.dockOf(b), S = stationFor(x, z);
      if (!S || S === had.S || reaches(had.S, x, z, -1)) { had.dx = b.dockTileX; had.dz = b.dockTileY; return; }
      try { if (!prepare(b, v, 3)) return; } catch (e) { fail(e); return; }
    }
    if (!v.airRoof || !v.airRoof.on || v.airSite || v.airUnload === v.airRoof || b.hp <= 0 || (v.airWreck && !D.AirWreck.refit)) return;
    try {
      const L = layoutOfView(v);
      if (!D.FPUnload.fits(L)) { delete v.airUnload; return; }
      while (!prepare(b, v, Infinity));
      if (!D.AirRoofs.ahead(THREE, b, plain(v))) return;
      if (had) detach(had);
      if (v.airWreck) for (const e of v.airRoof.list) if (e.o.geometry !== e.g1) e.o.geometry = e.g1;
      if (!own(() => attach(b, v))) v.airUnload = v.airRoof;
      if (v.airWreck) D.AirWreck.refit(v);
    } catch (e) { fail(e); }
  }

  function detach(R) {
    release(R, false);
    for (const J of R.queue) drop(J, false);
    R.queue.length = 0;
    R.v.obj.removeEventListener('added', R.hook);
    R.root.removeFromParent();
    for (const s of R.swaps) {
      if (s.e.o.geometry === s.now) s.e.o.geometry = s.was;
      if (s.e.g1 === s.now) s.e.g1 = s.was;
      if (s.e.g2 === s.now) s.e.g2 = s.was;
      if (s.e.extra && R.v.airRoof) {
        if (s.e.o.material === s.e.m1) s.e.o.material = s.e.m0;
        const i = R.v.airRoof.list.indexOf(s.e);
        if (i >= 0) R.v.airRoof.list.splice(i, 1);
      }
    }
    R.B.spares.push(R.mesh.geometry);
    rigs.delete(R.b.id);
  }

  /** The refinery is coming down: the arm falls with it. */
  function fall(v) {
    for (const R of rigs.values()) {
      if (R.v !== v) continue;
      if (R.job) { stats.lost++; drop(R.job, false); R.job = null; }
      for (const J of R.queue) drop(J, false);
      R.queue.length = 0;
      R.flow = R.front = R.tail = R.pour = R.hop = R.fed = 0;
      R.phase = 'fallen'; R.laid[0] = NaN;
      pose(R);
      R.idle = false;
      R.mesh.geometry.boundingSphere = null; R.mesh.geometry.boundingBox = null;
      R.mesh.geometry.computeBoundingSphere();
      R.mesh.geometry.computeBoundingBox();
      R.mesh.frustumCulled = true;
      R.v.obj.removeEventListener('added', R.hook);
      R.root.visible = true;
      rigs.delete(R.b.id);
      fallen.push(R);
    }
    return false;
  }

  // ---------- posing ----------
  const tmp = [0, 0, 0];
  function along(R, f, out) {
    const y = R.h.x - G.jib, up = G.belt - y, len = up + R.r.x - G.spout, d = f * len;
    if (d < up) { out[0] = R.r.x; out[1] = y + d; out[2] = 0; } else { out[0] = R.r.x - (d - up); out[1] = G.belt + 0.2; out[2] = 0; }
    return d < up;
  }

  function pose(R) {
    wear(R);
    if (R.idle) return;
    const p = R.parts, hop = R.hop, pour = R.pour, drop0 = G.lip - G.rim + 0.5 - 0.4 * hop;
    const r = R.r.x, ext = Math.max(0, r - G.seg), e = Math.min(ext / 2, G.seg - 0.2), over = Math.max(1, (r - G.seg - e + 0.2) / G.seg), y = R.h.x - G.jib;
    R.arm.rotation.y = -R.a.x;
    p[1].position.x = e; p[1].scale.x = over;
    p[2].position.x = r - G.seg;
    p[3].position.set(r, y, 0); p[3].rotation.y = R.turn;
    const up = G.belt - y, len = up + r - G.spout, f0 = R.tail * len, f1 = R.front * len;
    const r0 = Math.min(f0, up), r1 = Math.min(f1, up), b0 = Math.max(0, f0 - up), b1 = Math.max(0, f1 - up);
    const wob = 1 + 0.05 * Math.sin(R.t * 7);
    p[4].visible = b1 - b0 > 0.05;
    p[4].position.set(r - b1, G.belt + 0.12, 0); p[4].scale.set(Math.max(0.01, b1 - b0), wob * 1.15, wob);
    p[5].visible = r1 - r0 > 0.05;
    p[5].position.set(r, y + r0, 0); p[5].scale.set(1, Math.max(0.01, r1 - r0), 1);
    p[6].visible = hop > 0.02;
    p[6].position.y = G.rim - 0.6 + 0.5 * hop - G.jib;
    p[6].rotation.y = R.ride * 0.3;
    const fl = drop0 * Math.min(1, pour * 1.5), fw = 1.3 * Math.sqrt(pour);
    p[7].visible = pour > 0.02;
    p[7].position.set(G.spout, G.lip - G.jib - fl, 0);
    p[7].scale.set(fw + 0.06 * pour * Math.sin(R.t * 8), Math.max(0.01, fl), fw + 0.06 * pour * Math.cos(R.t * 7));
    p[8].visible = R.fed > 0.02;
    p[8].scale.set(0.8 + 0.6 * R.fed, Math.max(0.01, R.feedLen * Math.min(1, R.fed * 1.2)), 0.8 + 0.6 * R.fed);
    for (let i = 0; i < CLODS; i++) {
      const c = p[9 + i];
      if (i < 16) {
        const f = frac(R.ride / len + (i + 0.7 * hash(i * 5.7)) / 16), k = smooth(0, 0.04, f - R.tail) * smooth(0, 0.04, R.front - f) * smooth(0, 0.03, 1 - f);
        c.visible = R.front > 0 && k > 0.05;
        if (!c.visible) continue;
        const rising = along(R, f, tmp), w = (hash(i * 3.1) - 0.5) * 0.4, s = k * (0.8 + 0.6 * hash(i * 1.9));
        c.inArm = true;
        c.position.set(tmp[0] + (rising ? w : 0), tmp[1] + (rising ? 0.05 : 0.16), w);
        c.scale.set(s * 1.1, s * (rising ? 1.5 : 1), s);
        c.rotation.set(rising ? 1.2 : 0, 0.6 * Math.sin(i * 2), rising ? 0.8 : 0);
      } else if (i < 20) {
        const f = frac(R.t * 1.8 + i / 4), k = pour * smooth(0, 0.15, f) * smooth(0, 0.15, 1 - f);
        c.visible = k > 0.05;
        if (!c.visible) continue;
        c.inArm = true;
        c.position.set(G.spout + (hash(i) - 0.5) * 0.3, G.lip - G.jib - drop0 * f * (0.5 + 0.5 * f), (hash(i * 2) - 0.5) * 0.3);
        c.scale.setScalar(k);
        c.rotation.set(f * 3, i, 0);
      } else {
        const f = frac(R.ride / (R.feedLen * 1.5) + i / 6), k = R.fed * smooth(0, 0.1, f) * smooth(0, 0.12, 0.9 - f);
        c.visible = k > 0.05;
        if (!c.visible) continue;
        c.inArm = false;
        c.position.set(mix(R.I.foot[0], R.I.head[0], f) - R.S.x, mix(R.I.foot[1], R.I.head[1], f) - G.jib + 0.2, mix(R.I.foot[2], R.I.head[2], f) - R.S.z);
        c.scale.setScalar(k * 0.9);
        c.rotation.set(0, i, 0.3);
      }
    }
    const L = R.laid, moving = R.front > 0 || hop > 0 || pour > 0 || R.fed > 0 || R.wasMoving;
    if (!moving && L[0] === R.a.x && L[1] === r && L[2] === R.h.x && L[3] === R.turn) return;
    L[0] = R.a.x; L[1] = r; L[2] = R.h.x; L[3] = R.turn;
    R.wasMoving = R.front > 0 || hop > 0 || pour > 0 || R.fed > 0;
    U().lay(R, R.mesh, p);
    R.mesh.visible = true;
    R.mesh.geometry.setDrawRange(0, R.wasMoving ? Infinity : R.B.armN);
  }

  // ---------- reaching the hold ----------
  function reaches(S, x, z, slack = 0) {
    const r = Math.hypot(x - S.x, z - S.z), a = U().bearing(S, x, z);
    if (r < G.min - slack || r > G.max + slack || a < S.a0 - 0.01 || a > S.a1 + 0.01) return false;
    // Never over the roof or the silos.
    return !(x > -14.3 && x < 2.2 && Math.abs(z) < 7.6) && !(Math.hypot(x - 6.75, Math.abs(z) - 3.5) < 3.8);
  }
  function stationFor(x, z) {
    let best = null, bd = 1e9;
    for (const S of STATIONS) {
      const r = Math.hypot(x - S.x, z - S.z);
      if (r > 18 || !reaches(S, x, z, 2)) continue;
      const d = r + (S === STATIONS[0] ? -6 : S.id.startsWith('west') || S.id === 'southeast' || S.id === 'northeast' ? 3 : 0);
      if (d < bd) { bd = d; best = S; }
    }
    return best;
  }

  const holds = new WeakMap();
  /** Where the head may go down into this hold, and how high the hull stands. */
  function holdOf(W) {
    let H = holds.get(W);
    if (H) return H;
    const Q = W.Q, base = D.FPUnload.HOLDS[W.id], P = W.dead.attributes.position.array;
    const cell = 0.1, X0 = -3, Z0 = -6, NX = 60, NZ = 120, top = new Float32Array(NX * NZ).fill(-9);
    let high = 0;
    for (let i = 0; i < P.length; i += 9) {
      const x0 = Math.min(P[i], P[i + 3], P[i + 6]), x1 = Math.max(P[i], P[i + 3], P[i + 6]), z0 = Math.min(P[i + 2], P[i + 5], P[i + 8]), z1 = Math.max(P[i + 2], P[i + 5], P[i + 8]);
      const y = Math.max(P[i + 1], P[i + 4], P[i + 7]);
      if (y > high && y < 5.2) high = y;
      const a0 = clamp(Math.floor((x0 - X0) / cell), 0, NX - 1), a1 = clamp(Math.floor((x1 - X0) / cell), 0, NX - 1);
      const b0 = clamp(Math.floor((z0 - Z0) / cell), 0, NZ - 1), b1 = clamp(Math.floor((z1 - Z0) / cell), 0, NZ - 1);
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) if (top[b * NX + a] < y) top[b * NX + a] = y;
    }
    const clear = (x, z) => {
      for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
        if (i * i + j * j > 18) continue;
        const a = Math.floor((x - X0) / cell) + i, b = Math.floor((z - Z0) / cell) + j;
        if (top[b * NX + a] > Q.floor + 0.2) return false;
      }
      return true;
    };
    const spots = [];
    let heap = 0;
    for (const h of Q.heaps) {
      const b = h.b;
      for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) heap = Math.max(heap, h.full(mix(b.x0, b.x1, i / 6), mix(b.z0, b.z1, j / 6)));
    }
    for (const s of base.spots) {
      const h = Q.heaps.find((q) => s[0] >= q.b.x0 && s[0] <= q.b.x1 && s[1] >= q.b.z0 && s[1] <= q.b.z1) || Q.heaps[0];
      // Walk toward the last of the heap along clear floor.
      const path = [[s[0], s[1], h.rank(s[0], s[1])]];
      let x = s[0], z = s[1], rk = path[0][2];
      for (let n = 0; n < 40; n++) {
        let bx = x, bz = z, br = rk;
        for (let k = 0; k < 8; k++) {
          const qx = x + Math.cos(k * TAU / 8) * 0.05, qz = z + Math.sin(k * TAU / 8) * 0.05;
          if (qx < h.b.x0 + 0.35 || qx > h.b.x1 - 0.35 || qz < h.b.z0 + 0.35 || qz > h.b.z1 - 0.35 || !clear(qx, qz)) continue;
          const q = h.rank(qx, qz);
          if (q < br - 0.002) { br = q; bx = qx; bz = qz; }
        }
        if (br === rk) break;
        x = bx; z = bz; rk = br;
        path.push([x, z, rk]);
      }
      spots.push({ h, path, s });
    }
    H = { spots, floor: Q.floor, rim: base.rim, top: Math.max(high, heap + 0.1), heap: heap + 0.1 };
    holds.set(W, H);
    return H;
  }

  const lp = [0, 0];
  function heapY(H, h, x, z, f) {
    const A = D.AirGather;
    A.loadPose(f, lp);
    const b = h.b;
    let y = H.floor;
    for (let i = 0; i < 7; i++) {
      const a = i * TAU / 6, qx = clamp(x + (i ? Math.cos(a) * 0.45 : 0), b.x0, b.x1), qz = clamp(z + (i ? Math.sin(a) * 0.45 : 0), b.z0, b.z1);
      y = Math.max(y, A.heapAt(H.floor, h.full(qx, qz), lp[0], lp[1], h.rank(qx, qz)));
    }
    return y;
  }
  /** The place on the path that stays over what is left of the heap. */
  function spotAt(sp, f, out) {
    D.AirGather.loadPose(f, lp);
    const want = lp[0] * 0.5, p = sp.path;
    for (let i = 0; i < p.length; i++) {
      if (p[i][2] > want) continue;
      if (i === 0) { out[0] = p[0][0]; out[1] = p[0][1]; return out; }
      const k = clamp01((p[i - 1][2] - want) / Math.max(1e-4, p[i - 1][2] - p[i][2]));
      out[0] = mix(p[i - 1][0], p[i][0], k); out[1] = mix(p[i - 1][1], p[i][1], k);
      return out;
    }
    const l = p[p.length - 1];
    out[0] = l[0]; out[1] = l[1];
    return out;
  }

  const W3 = [0, 0, 0], at2 = [0, 0];
  function world(E, x, y, z) {
    W3[0] = E[0] * x + E[4] * y + E[8] * z + E[12]; W3[1] = E[1] * x + E[5] * y + E[9] * z + E[13]; W3[2] = E[2] * x + E[6] * y + E[10] * z + E[14];
    return W3;
  }
  function pick(R, g, H, f, ox = 0, oz = 0) {
    const o = R.v.obj.position, E = g.obj.matrixWorld.elements;
    let best = -1, bs = 1e9;
    for (let i = 0; i < H.spots.length; i++) {
      spotAt(H.spots[i], f, at2);
      const p = world(E, at2[0], 3, at2[1]), x = p[0] - o.x + ox, z = p[2] - o.z + oz;
      if (!reaches(R.S, x, z)) continue;
      const d = Math.hypot(x - R.S.x, z - R.S.z) + i * 2.5 + H.spots[i].path[H.spots[i].path.length - 1][2] * 6;
      if (d < bs) { bs = d; best = i; }
    }
    return best;
  }

  const fullness = (u) => clamp01((u.cargo || 0) / (u.cargoMax || 700));
  const digging = (u) => u.harvest.state === 'harvest' || u.harvest.state === 'harvesting';
  function gearOf(u) {
    const v = C.units.get(u.id);
    if (!v || v.aloft || v.held || v.fallen || v.driven || !(u.hp > 0) || u.pilot || (v.obj.crowd && v.obj.crowd.wreck)) return null;
    const g = D.AirGather.shown(u.id);
    return g && !g.aloft && D.FPUnload.HOLDS[g.W.id] ? g : null;
  }
  const alive = (J) => gearOf(J.u) === J.g;

  function keep(g, f) { g.S.held = f; g.S.fill = f; }
  function drop(J, dead) {
    if (claims.get(J.id) === J) claims.delete(J.id);
    J.flow = 0;
    if (dead) J.g.S.held = null;
    else loose.add(J.g);
  }

  /** Called as the heap is drawn, so that it does not begin to drain before the arm takes it. */
  function hold(g, u, v) {
    if (g.S.pending) { g.S.pending = false; g.S.held = null; }
    if (!C || !rigs.size || api.off || !u.harvest || u.harvest.state !== 'unload' || g.S.held != null) return;
    const R = rigs.get(u.harvest.refineryId);
    if (!R || R.gave === u.id || R.refused === u.id || R.d > T.far || v.aloft || v.held || v.fallen || u.pilot || (!R.root.visible && !api.hush)) return;
    if (U().silosFull(C.game, u) || !D.FPUnload.HOLDS[g.W.id]) return;
    g.S.held = g.S.fill;
    g.S.pending = true;
  }

  function claim(R, u, g) {
    const H = holdOf(g.W), f = Math.max(g.S.fill, fullness(u)), E = g.obj.matrixWorld.elements;
    let spot = pick(R, g, H, f);
    // The drawn hull may still be catching up with where the harvester docked.
    const lag = spot < 0;
    if (lag) spot = pick(R, g, H, f, u.x * 10 - E[12], u.y * 10 - E[14]);
    g.S.pending = false;
    if (spot < 0) return null;
    const J = { id: u.id, u, g, H: { spots: H.spots.map((s) => s.s) }, hold: H, spot, fill: f, t: 0, after: -1, rate: 0, flow: 0, shown: false, x: 0, z: 0, y: 0, top: 0, speed: 0, jump: 0, began: false, lx: 0, lz: 0, paused: 0, cargo: fullness(u), lag, late: lag };
    loose.delete(g);
    keep(g, f);
    claims.set(u.id, J);
    return J;
  }

  function target(R, J, dt) {
    const sp = J.hold.spots[J.spot], o = R.v.obj.position, E = J.g.obj.matrixWorld.elements;
    spotAt(sp, J.fill, at2);
    if (!J.began) { J.lx = at2[0]; J.lz = at2[1]; }
    else {
      const dx = at2[0] - J.lx, dz = at2[1] - J.lz, l = Math.hypot(dx, dz), k = l > 1e-5 ? Math.min(1, (dt * 1.5) / l) : 0;
      J.lx += dx * k; J.lz += dz * k;
    }
    const y = heapY(J.hold, sp.h, J.lx, J.lz, J.fill) + 0.02;
    const p = world(E, J.lx, y, J.lz), x = p[0] - o.x, z = p[2] - o.z;
    J.jump = J.began && dt > 0 ? Math.hypot(x - J.x, z - J.z) : 0;
    if (J.began && dt > 0) J.speed = mix(J.speed, J.jump / dt, 0.5);
    J.x = x; J.z = z; J.y = p[1] - o.y;
    J.began = true;
    J.top = Math.min(G.jib - 0.5, world(E, J.lx, J.hold.top, J.lz)[1] - o.y + 0.15);
    J.crest = world(E, J.lx, J.hold.heap, J.lz)[1] - o.y + 0.15;
  }

  function release(R, dead) {
    const J = R.job;
    if (!J) return;
    if (!J.shown) { if (dead) stats.lost++; else stats.fell++; }
    drop(J, dead);
    R.last = J;
    R.ox = R.S.x + Math.cos(R.a.x) * R.r.x - J.x; R.oz = R.S.z + Math.sin(R.a.x) * R.r.x - J.z;
    R.pace = R.lock > 0;
    R.job = null;
    R.phase = 'lift';
    R.lock = 0;
    R.a.v = R.r.v = 0;
    R.a.to = R.a.x; R.r.to = R.r.x;
  }

  function pace(R, L, dt) {
    if (!R.pace || !alive(L)) { R.pace = false; return; }
    const S = R.S;
    target(R, L, dt);
    if (!reaches(S, L.x, L.z, 0.3) || L.speed > 12) { R.pace = false; return; }
    const x = L.x + R.ox, z = L.z + R.oz;
    R.a.x = R.a.to = clamp(U().bearing(S, x, z), S.a0, S.a1);
    R.r.x = R.r.to = clamp(Math.hypot(x - S.x, z - S.z), G.min - 0.3, G.max + 0.3);
  }

  /** An eased swing: the head keeps an even pace and slows into its stop. */
  function swing(R, dt, late) {
    R.a.vmax = Math.min(late ? T.late : T.slew, (late ? 24 : 17) / Math.max(6, R.r.x));
    R.a.acc = late ? 6 : 3.4;
    R.r.vmax = T.reach * (late ? 1.5 : 1); R.r.acc = late ? 18 : 10;
    U().follow(R.a, dt); U().follow(R.r, dt);
    R.a.x = clamp(R.a.x, R.S.a0, R.S.a1);
  }

  /** The highest hull under the path of the head. */
  function clearOf(R, J) {
    let c = G.up;
    if (J) c = Math.max(c, J.top, J.y + 0.2);
    if (R.last && R.last.top) c = Math.max(c, R.last.top);
    return c;
  }

  function snap(R, J) {
    const S = R.S;
    J.fill = fullness(J.u);
    target(R, J, 0);
    R.a.x = R.a.to = clamp(U().bearing(S, J.x, J.z), S.a0, S.a1);
    R.r.x = R.r.to = clamp(Math.hypot(J.x - S.x, J.z - S.z), G.min, G.max);
    R.h.x = R.h.to = J.y;
    R.a.v = R.r.v = R.h.v = 0;
    R.ox = R.oz = 0; R.lock = 1;
    R.phase = 'draw';
    J.flow = 1; J.shown = true;
    J.rate = Math.max(J.fill / Math.max(1, (J.u.cargo || 0) / 350), 0.2);
    R.flow = R.front = R.pour = R.hop = R.fed = R.spin = 1; R.tail = 0;
    R.laid[0] = NaN;
    keep(J.g, J.fill);
    stats.served++; stats.resumed++;
  }

  function step(R, dt) {
    const game = C.game, b = R.b, S = R.S, o = R.v.obj.position, K = U();
    R.t += dt;
    const [dx, dz] = D.FPUnload.dockOf(b);
    let next = null, nd = 1e9;
    for (let i = 0; i < game.units.length; i++) {
      const u = game.units[i];
      if (!u.harvest || u.harvest.refineryId !== b.id || u.type !== 'harvester') continue;
      const st = u.harvest.state;
      if (st !== 'unload' && st !== 'moveToRefinery') continue;
      if (!(u.cargo > 0) || K.silosFull(game, u)) continue;
      const g = gearOf(u);
      if (!g) continue;
      if (st === 'unload') {
        if (claims.has(u.id) || R.gave === u.id) continue;
        const J = claim(R, u, g);
        if (J) { R.queue.push(J); if (R.refused === u.id) { stats.fell--; R.refused = null; } }
        else {
          if (g.S.held != null && !loose.has(g)) g.S.held = null;
          if (R.refused !== u.id) { R.refused = u.id; R.refusedU = u; stats.fell++; }
        }
        continue;
      }
      const E = g.obj.matrixWorld.elements, d = Math.hypot(E[12] - o.x - dx, E[14] - o.z - dz);
      if (d < T.meet && d < nd) { nd = d; next = g; }
    }
    if (R.refusedU && R.refusedU.harvest.state !== 'unload') R.refused = R.refusedU = null;
    if (R.gaveU && R.gaveU.harvest.state !== 'unload') R.gave = R.gaveU = null;

    for (let i = R.queue.length - 1; i >= 0; i--) {
      const J = R.queue[i];
      J.t += dt;
      const dead = !alive(J);
      if (dead || digging(J.u) || (J.u.harvest.state !== 'unload' && (J.u.cargo > 0.01 || J.t > 2.2)) || J.t > 4) {
        if (!dead) stats.fell++;
        if (!dead && J.u.harvest.state === 'unload') { R.gave = J.id; R.gaveU = J.u; }
        drop(J, dead);
        R.queue.splice(i, 1);
      } else keep(J.g, J.fill);
    }

    let J = R.job;
    if (J) {
      if (!alive(J)) { release(R, true); J = null; }
      else if (digging(J.u) || (J.u.harvest.state !== 'unload' && J.u.cargo > 0.01)) { release(R, false); J = null; }
    }
    if (!J && R.queue.length) {
      J = R.job = R.queue.shift();
      J.t = 0;
      R.phase = 'go';
      R.lock = 0;
      if (R.fresh && !J.lag) snap(R, J);
    }

    const clear = clearOf(R, J);
    if (J) {
      target(R, J, dt);
      const unloading = J.u.harvest.state === 'unload', hurry = R.queue.length > 0;
      J.t += dt;
      if (!unloading) J.after = J.after < 0 ? 0 : J.after + dt;
      if (R.phase === 'go' && R.last && R.h.x < clear - 0.1) {
        pace(R, R.last, dt);
        R.h.to = clear; K.follow(R.h, dt * 1.3);
        keep(J.g, J.fill);
        return finish(R, J, dt);
      }
      if (R.phase === 'go') {
        if (!R.swung) R.swing += dt;
        R.last = null;
        if (!reaches(S, J.x, J.z, 0.3)) { const k = pick(R, J.g, J.hold, J.fill); if (k >= 0) { J.spot = k; J.began = false; target(R, J, 0); } }
        if (J.lag) {
          if (reaches(S, J.x, J.z, 0.3)) J.lag = false;
          else if (J.t < 1.8 && J.after < 1) {
            const E = J.g.obj.matrixWorld.elements, x = J.x + J.u.x * 10 - E[12], z = J.z + J.u.y * 10 - E[14];
            R.h.to = clear;
            if (R.h.x > G.up - 0.15) {
              R.a.to = clamp(K.bearing(S, x, z), S.a0, S.a1);
              R.r.to = clamp(Math.hypot(J.x - S.x, J.z - S.z), G.min, G.max);
              swing(R, dt, true);
            }
            K.follow(R.h, dt * 1.3);
            keep(J.g, J.fill);
            return finish(R, J, dt);
          }
        }
      }
      if (!reaches(S, J.x, J.z, 0.3) || J.y < 0.2 || J.after > 2 || (R.phase === 'go' && J.after > (J.late ? 1.7 : 1.3)) || (R.lock > 0.5 && J.speed > 9 && !unloading)) {
        if (unloading) { R.gave = J.id; R.gaveU = J.u; }
        release(R, false);
        J = null;
      } else if (R.phase === 'go') {
        const ta = clamp(K.bearing(S, J.x, J.z), S.a0, S.a1), tr = clamp(Math.hypot(J.x - S.x, J.z - S.z), G.min, G.max);
        const err = Math.hypot(S.x + Math.cos(R.a.x) * R.r.x - J.x, S.z + Math.sin(R.a.x) * R.r.x - J.z);
        const near = Math.hypot(S.x + Math.cos(R.a.x) * R.r.x - J.x, S.z + Math.sin(R.a.x) * R.r.x - J.z) < 7;
        const need = near ? clear : G.up;
        R.h.to = clear;
        if (R.h.x < need - 0.15 && err > 0.3) { R.a.to = R.a.x; R.r.to = R.r.x; } else { R.a.to = ta; R.r.to = tr; }
        swing(R, dt, true);
        K.follow(R.h, dt * 1.3);
        if (Math.hypot(S.x + Math.cos(R.a.x) * R.r.x - J.x, S.z + Math.sin(R.a.x) * R.r.x - J.z) < 0.7 && R.h.x > J.y) {
          R.phase = 'down';
          if (!R.swung) R.swung = R.swing;
          R.ox = S.x + Math.cos(R.a.x) * R.r.x - J.x; R.oz = S.z + Math.sin(R.a.x) * R.r.x - J.z;
          R.lock = 0.01;
        }
        keep(J.g, J.fill);
      } else {
        if (J.jump > 0.25 + dt * 6) { R.ox = S.x + Math.cos(R.a.x) * R.r.x - J.x; R.oz = S.z + Math.sin(R.a.x) * R.r.x - J.z; R.lock = 0.01; }
        R.lock = Math.min(1, R.lock + dt * 5);
        const k = 1 - smooth(0, 1, R.lock), x = J.x + R.ox * k, z = J.z + R.oz * k;
        R.a.x = R.a.to = clamp(K.bearing(S, x, z), S.a0, S.a1);
        R.r.x = R.r.to = clamp(Math.hypot(x - S.x, z - S.z), G.min - 0.3, G.max + 0.3);
        R.a.v = R.r.v = 0;
        if (R.phase === 'down') {
          R.h.to = R.lock > 0.2 ? J.y : Math.max(R.h.x, J.y);
          K.follow(R.h, dt);
          if (R.h.x < J.y) { R.h.x = J.y; R.h.v = 0; }
          if (R.lock > 0.4 && R.h.x - J.y < 0.3) {
            R.phase = 'draw';
            if (R.front > 0) R.tail = 0; else R.front = R.tail = 0;
            J.rate = J.fill / Math.max(T.least, (J.u.cargo || 0) / 350);
          }
        }
        if (R.phase === 'draw') {
          R.h.x = toward(R.h.x, J.y, dt * 3);
          if (R.h.x < J.y) R.h.x = J.y;
          R.h.v = 0;
          const cargo = fullness(J.u), paused = unloading && K.silosFull(game, J.u);
          if (!paused) {
            let rate = J.rate;
            if (!unloading) {
              const edge = Math.max(0.15, (G.max - Math.hypot(J.x - S.x, J.z - S.z)) / Math.max(1, J.speed) - 0.15);
              const left = Math.max(0.15, Math.min(hurry ? T.hurry : T.linger - J.after, edge, J.speed > 3 ? 0.4 : 9));
              rate = Math.max(rate, J.fill / left);
            } else {
              rate = Math.max(rate, J.fill / Math.max(T.least - J.t, (J.u.cargo || 0) / 350, 0.3));
              if (hurry) rate *= 1.6;
            }
            J.paused = 0;
            J.fill = Math.max(cargo, J.fill - rate * dt);
            J.flow = toward(J.flow, 1, dt * 6);
            if (J.flow > 0.5 && !J.shown) { J.shown = true; stats.served++; }
          } else { J.flow = toward(J.flow, 0, dt * 5); J.paused += dt; }
          if (J.fill <= 0.001 && !unloading) {
            keep(J.g, 0);
            release(R, false);
            J = null;
          } else if (J.paused > 4) { R.gave = J.id; R.gaveU = J.u; release(R, false); J = null; }
        }
        if (J) keep(J.g, J.fill);
      }
    } else if (R.phase === 'lift') {
      const L = R.last, to = Math.max(G.up, L && L.top ? L.top : 0);
      if (R.h.x < to) pace(R, L, dt);
      R.h.to = to;
      K.follow(R.h, dt * 1.3);
      if (R.h.x >= to - 0.05) { R.phase = 'home'; R.last = null; R.wait = 0.3; }
    } else if (next) {
      const H = holdOf(next.W), E = next.obj.matrixWorld.elements, u = next.v.u;
      const sx = (u.x - b.tileX - b.tileW / 2) * 10 - dx, sz = (u.y - b.tileY - b.tileH / 2) * 10 - dz, l = Math.hypot(sx, sz) || 1, k = Math.min(1, 4.6 / l);
      const ox = dx + sx * k - (E[12] - o.x), oz = dz + sz * k - (E[14] - o.z), f = next.S.fill;
      const i = pick(R, next, H, f, ox, oz);
      let x = dx + sx * k, z = dz + sz * k;
      if (i >= 0) { spotAt(H.spots[i], f, at2); const p = world(E, at2[0], 3, at2[1]); x = p[0] - o.x + ox; z = p[2] - o.z + oz; }
      if (i >= 0 && nd < 10) {
        spotAt(H.spots[i], f, at2);
        const p = world(E, at2[0], 3, at2[1]), k2 = smooth(10, 5.5, nd);
        x = mix(x, p[0] - o.x, k2); z = mix(z, p[2] - o.z, k2);
      }
      const ta = clamp(K.bearing(S, x, z), S.a0 + 0.1, S.a1 - 0.1), tr = clamp(Math.hypot(x - S.x, z - S.z), G.min, G.max - 0.5);
      const to = clamp(world(E, 0, H.top, 0)[1] - o.y + 0.15, G.up, G.jib - 0.5);
      if (R.phase === 'stow') { R.swing = 0; R.swung = 0; }
      if (R.fresh) { R.a.x = ta; R.r.x = tr; R.h.x = to; R.laid[0] = NaN; }
      R.phase = 'meet';
      R.h.to = to;
      if (R.h.x > G.up - 0.1) { R.a.to = ta; R.r.to = tr; swing(R, dt, false); }
      K.follow(R.h, dt);
      if (!R.swung) { R.swing += dt; if (Math.abs(R.a.x - ta) < 0.06 && Math.abs(R.r.x - tr) < 0.5) R.swung = R.swing; }
      R.wait = 0;
    } else if (R.phase !== 'stow') {
      R.wait += dt;
      if (R.wait > 0.25) {
        R.phase = 'home';
        if (R.a.x !== S.home || R.r.x !== G.stow) {
          R.h.to = G.up;
          if (R.h.x > G.up - 0.1) { R.a.to = S.home; R.r.to = G.stow; swing(R, dt, false); }
        } else {
          R.h.to = G.rest;
          if (R.h.x === G.rest && R.front === 0 && R.pour === 0 && R.turn === 0) R.phase = 'stow';
        }
        K.follow(R.h, dt);
      }
    }
    if (J || next || ++R.seen > 30) R.fresh = false;
    finish(R, J, dt);
  }

  function finish(R, J, dt) {
    const drawing = !!J && R.phase === 'draw' && J.flow > 0, len = G.jib - R.h.x + R.r.x - G.spout;
    if (drawing) { R.front = Math.min(1, R.front + (dt * T.belt * 3.4) / len); R.tail = 0; }
    else if (R.front > 0) {
      R.front = Math.min(1, R.front + (dt * T.belt * 2.2) / len);
      R.tail = Math.min(1, R.tail + (dt * T.belt * 2.2) / len);
      if (R.tail >= 1) R.front = R.tail = 0;
    }
    R.flow = J ? J.flow : toward(R.flow, 0, dt * 8);
    const pouring = R.front >= 1;
    R.pour = toward(R.pour, pouring ? 1 : 0, dt * 6);
    R.hop = toward(R.hop, pouring ? 1 : 0, dt * (pouring ? 3.2 : 0.8));
    R.fed = toward(R.fed, R.hop > 0.05 ? 1 : 0, dt * 5);
    R.spin = toward(R.spin, J || R.front > 0 ? 1 : 0, dt * 3);
    R.ride = (R.ride + dt * T.belt * R.spin) % 3600;
    if (J || R.front > 0 || R.phase === 'lift') R.turn = (R.turn + dt * R.spin * 4) % TAU;
    else if (R.turn !== 0) { R.turn = Math.min(TAU, R.turn + dt * 6); if (R.turn >= TAU) R.turn = 0; }
    R.idle = R.phase === 'stow' && R.hop === 0 && R.fed === 0 && R.pour === 0;
    pose(R);
  }

  function shut(R) {
    release(R, false);
    for (const J of R.queue) drop(J, false);
    R.queue.length = 0;
    R.phase = 'stow'; R.lock = R.turn = R.spin = R.wait = R.flow = R.front = R.tail = R.hop = R.fed = R.pour = 0; R.last = null;
    R.a.x = R.a.to = R.S.home; R.r.x = R.r.to = G.stow; R.h.x = R.h.to = G.rest;
    R.a.v = R.r.v = R.h.v = 0;
    R.idle = true; R.fresh = true; R.seen = 0; R.laid[0] = NaN;
    pose(R);
  }

  function wants(R) {
    const list = C.game.units, b = R.b;
    for (let i = 0; i < list.length; i++) {
      const u = list[i], h = u.harvest;
      if (!h || h.refineryId !== b.id) continue;
      if (h.state === 'unload') return true;
      if (h.state === 'moveToRefinery' && Math.hypot(u.x - (b.dockTileX != null ? b.dockTileX : b.tileX + 1) - 0.5, u.y - (b.dockTileY != null ? b.dockTileY : b.tileY + 2) - 0.5) * 10 < T.meet) return true;
    }
    return false;
  }

  /** Once the hulls of a flight frame have been placed. */
  function update(dt) {
    if (!C || api.broken || (!rigs.size && !loose.size)) return;
    try {
      const t0 = performance.now(), cam = C.camera.position, e = C.camera.projectionMatrix && C.camera.projectionMatrix.elements;
      const zoom = e ? Math.max(1, e[5] / LENS) : 1;
      dt = clamp(dt || 0, 0, 0.1) * clamp(C.game.speedMult || 1, 0.5, 3);
      live = 0;
      let draws = 0;
      for (const [id, R] of rigs) {
        if (C.buildings.get(id) !== R.v || R.b.hp <= 0) { detach(R); continue; }
        const o = R.v.obj.position;
        R.d = Math.hypot(o.x - cam.x, o.y - cam.y, o.z - cam.z) / zoom;
        if (!R.root.gear && R.old && R.old.gear) R.root.gear = R.old.gear;
        if (api.off || api.hush || !R.root.visible || !R.v.obj.visible || R.d > T.far) {
          if (api.hush) { if (R.idle) continue; step(R, dt); continue; }
          if (!R.idle || R.queue.length) shut(R);
          R.fresh = true;
          continue;
        }
        if (R.idle) {
          if (!wants(R)) { if (R.seen++ > 3) R.fresh = false; wear(R); continue; }
        }
        step(R, dt);
        if (!R.idle) draws++;
        if (R.front > 0 || R.flow > 0 || R.hop > 0 || R.pour > 0 || R.fed > 0) live++;
      }
      for (const g of loose) {
        const u = g.v.u, f = fullness(u);
        if (D.AirGather.rig(u.id) !== g || !(u.hp > 0)) { g.S.held = null; loose.delete(g); continue; }
        const to = digging(u) ? f : Math.max(f, g.S.fill - dt * 2);
        keep(g, to);
        if (to <= f) { g.S.held = null; loose.delete(g); }
      }
      stats.draws = draws;
      stats.ms = performance.now() - t0;
    } catch (e) { fail(e); }
  }

  // ---------- grains and dust ----------
  const raw = [], X = { cam: null, out: raw, deep: [0, 0, 0], pale: [0, 0, 0], wind: { x: 0, z: 0 } }, M = { rich: 1, lit: 1 };
  /** Added to the streams of js/fp/airgather.js, so that they cost no draw of their own. */
  function streams(cam, out, host, zoom, colours, deep, pale, unseen, share, pool, n, texIn) {
    stats.cards = 0;
    if (!live || !C || api.off || api.hush || api.broken) return n;
    colours(M);
    const tone = D.AirGather.T.tone;
    X.deep[0] = deep[0] * 0.97 * tone; X.deep[1] = deep[1] * 1.02 * tone; X.deep[2] = deep[2] * 1.05 * tone;
    X.pale[0] = pale[0] * tone; X.pale[1] = pale[1] * 0.95 * tone; X.pale[2] = pale[2] * 0.9 * tone;
    X.cam = cam; X.wind = host.wind;
    for (const R of rigs.values()) {
      if (R.idle || !R.root.visible) continue;
      const o = R.v.obj.position, fade = texIn * (share || 1) * (1 - smooth(T.cards * 0.6, T.cards, R.d));
      if (fade < 0.01 || (unseen && unseen(o.x, o.y, o.z, 30))) continue;
      raw.length = 0;
      U().cards(R, X, fade);
      for (let i = 0; i < raw.length; i++) {
        const c = raw[i];
        if (c.mode === 1) continue;
        const p = pool[n] || (pool[n] = {});
        Object.assign(p, c);
        p.aloft = true; p.airGather = true; p.lens = 1 / zoom; p.sun = 0.5;
        p.W = c.W * 1.4; p.L = c.L * 1.3; p.pull = c.pull + 0.3; if (c.mode === 0) p.a *= 0.8;
        p.r = Math.min(p.r, X.pale[0] * 1.1); p.g = Math.min(p.g, X.pale[1] * 1.1); p.b = Math.min(p.b, X.pale[2] * 1.1);
        out.push(p);
        n++; stats.cards++;
      }
    }
    raw.length = 0;
    return n;
  }

  function clear() {
    for (const R of [...rigs.values()]) detach(R);
    for (const R of fallen) {
      R.root.removeFromParent();
      R.mesh.frustumCulled = false;
      R.mesh.geometry.boundingSphere = R.B.work.boundingSphere; R.mesh.geometry.boundingBox = R.B.work.boundingBox;
      R.B.spares.push(R.mesh.geometry);
      for (const s of R.swaps) { if (s.e.o.geometry === s.now) s.e.o.geometry = s.was; if (s.e.g1 === s.now) s.e.g1 = s.was; }
    }
    fallen.length = 0;
    for (const g of loose) g.S.held = null;
    loose.clear(); claims.clear();
    live = 0;
    stats.draws = stats.cards = 0;
  }

  const api = (D.AirUnload = {
    off: false, hush: false, broken: false, T, G, STATIONS, chores, fit, update, hold, streams, fall, reaches, stationFor, holdOf, heapY, spotAt,
    prepare(three, b, v, ms) { THREE = three; return prepare(b, v, ms == null ? Infinity : ms); },
    ready, dropAhead,
    claims: (id) => !api.hush && !api.off && claims.has(id),
    serving: (id) => { const J = claims.get(id); return J ? J.flow : 0; },
    rig: (id) => rigs.get(id) || null,
    stats: () => Object.assign({ rigs: rigs.size, live, claims: claims.size, fallen: fallen.length }, stats),
    /** ctx: { game, camera, units, buildings }. */
    enter(three, ctx) {
      THREE = three;
      clear();
      C = ctx || {};
      api.broken = false;
      if (D.FPUnload && D.FPUnload.init) D.FPUnload.init(three);
    },
    leave() { clear(); dropAhead(); C = null; },
    /** For comparison: hides the arm and leaves it where it is. */
    hide(on) {
      api.hush = !!on;
      for (const R of rigs.values()) {
        for (const s of R.swaps) {
          if (on && !s.kept) { s.kept = s.e.o.geometry; s.e.o.geometry = s.e.g1 = s.was; }
          else if (!on && s.kept) { s.e.o.geometry = s.kept; s.e.g1 = s.now; s.kept = null; }
        }
        show(R);
      }
    },
    reset() { for (const R of rigs.values()) { shut(R); R.fresh = false; R.gave = R.refused = null; } for (const g of loose) g.S.held = null; loose.clear(); },
  });
})(typeof window !== 'undefined' ? window : globalThis);
