/* global Dune2 */
/**
 * The unloading arm of a refinery, seen from the tank view.
 *
 * A pedestal crane stands in the free corner between the refinery block and its silo. As a
 * harvester comes in, its telescoping jib slews out to meet it and lowers a screw elevator
 * into the hold. Spice is drawn up the caged elevator, carried back along the caged screw of
 * the jib, poured into the ring hopper around the pedestal and lifted from there into the
 * intake hood of the silo. The heap of js/fp/gather.js sinks while the arm works.
 *
 * The pedestal, hopper and intake are merged into the fittings of js/fp/dress.js. The arm is
 * built from the refinery's own materials and takes its soot. The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const TAU = Math.PI * 2, PI = Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const toward = (v, to, s) => (v < to ? Math.min(to, v + s) : Math.max(to, v - s));
  const hash = (i) => Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // Heights in the refinery's frame.
  const G = {
    base: 0.8, jib: 6.35, seg: 5.2, min: 5.2, max: 15.4, stow: 6.2,
    up: 5.05, rest: 4.45, rim: 3.7, hop: 1.38, spout: 0.98, lip: 5.85, head: 0.4, belt: 0.55,
  };
  const T = { meet: 45, linger: 1.2, least: 1.5, hurry: 0.35, slew: 3.2, reach: 12, drop: 11, belt: 10, far: 170, dust: 1, grain: 1 };

  // Where the pedestal stands. `a0`..`a1` is the arc the jib may sweep, `home` where it stows.
  const STATIONS = [
    { id: 'south', x: 3.0, z: 8.5, a0: 0, a1: PI, home: 0, silo: 1, intake: 1.5 },
    { id: 'east', x: 13.3, z: -0.6, a0: -PI / 2, a1: PI / 2, home: -PI / 2, silo: 1, intake: -0.72 },
    { id: 'north', x: 3.0, z: -8.5, a0: -PI, a1: 0, home: 0, silo: 0, intake: -1.5 },
    { id: 'southwest', x: -8.6, z: 8.75, a0: 0, a1: PI, home: 0, wall: [-10.2, 7.0], r: 1.1 },
  ];
  // Clear spots of each hold: [x, z, sweep along z, half width of the heap, half length].
  const HOLDS = {
    usa: { rim: 3.5, floor: 3.02, spots: [[0.25, 1.75, 0.2, 0.8, 0.6], [0, 0.15, 0.05, 0.8, 0.35]] },
    ger: { rim: 2.4, floor: 1.45, spots: [[0.1, -2.15, 0.25, 1.1, 0.6], [0.45, 3.1, 0.12, 0.9, 0.4]] },
    uk: { rim: 2.85, floor: 2.28, spots: [[-0.15, 0.75, 0.55, 0.45, 1.0]] },
  };

  const stats = { served: 0, fell: 0, lost: 0, ms: 0, cards: 0, tris: 0, built: 0, worst: 0 };
  const made = new WeakMap(), rigs = new Map(), claims = new Map(), loose = new Set();
  let live = 0;

  // ---------- modelling ----------
  function colours(L, C) {
    const of = (c, k = 1) => ({ m: L.mats.bsteel, c: new THREE.Color(c).multiplyScalar(k) });
    const band = L.P.stripe && L.P.stripe.c ? L.P.stripe.c.clone().lerp(new THREE.Color('#7d705c'), 0.45) : new THREE.Color('#6b6b60');
    return {
      ochre: of('#b48f48', 0.85), ochre2: of('#9a7a42', 0.85), body: of('#8d8b80', 0.9), body2: of('#76746b', 0.9),
      steel: of('#5d5b55'), galv: of('#9a9890'), dark: of('#2a2825'), iron: of('#3b3935'), red: of('#8a4a34'),
      band: { m: L.mats.bsteel, c: band }, spice: of('#98553a'), spice2: of('#7a4330'), spice3: of('#a86242'),
      // The fixed parts wear the refinery's own cladding.
      clad: C.clad, clad2: C.clad2, tank: C.grey || C.tank, cream: C.cream, stone: L.P.slab || C.stone, rust: C.rust,
    };
  }

  /** Helical flight about an axis. */
  function helix(K, mat, a, b, r0, r1, pitch, seg = 8) {
    const d = sub(b, a), l = Math.hypot(...d), dir = unit(d);
    const s = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), q = cross(dir, s);
    const n = Math.max(2, Math.round((l / pitch) * seg));
    K.begin(mat, 'plain');
    const at = (i, r) => { const t = i / n, w = (t * l / pitch) * TAU; return add(add(add(a, d, t), s, Math.cos(w) * r), q, Math.sin(w) * r); };
    const dn = [-dir[0], -dir[1], -dir[2]];
    for (let i = 0; i < n; i++) {
      const A = at(i, r0), B = at(i, r1), C = at(i + 1, r1), E = at(i + 1, r0);
      K.quad(A, B, C, E, dir); K.quad(A, B, C, E, dn);
    }
    K.end();
  }

  /** Open-sided screw conveyor: a trough below, bars above and the screw inside. */
  function cage(K, P, a, b, r, o = {}) {
    const d = sub(b, a), l = Math.hypot(...d), dir = unit(d);
    const s = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), q = cross(s, dir);
    const at = (t, w, rr = r) => add(add(add(a, d, t), s, Math.cos(w) * rr), q, Math.sin(w) * rr);
    // Lower tray.
    K.begin(o.tray || P.body2, 'plain');
    const in0 = o.low || 0.25;
    for (let i = 0; i < 6; i++) {
      const w0 = PI + in0 + (i / 6) * (PI - 2 * in0), w1 = PI + in0 + ((i + 1) / 6) * (PI - 2 * in0);
      const n0 = add(add([0, 0, 0], s, Math.cos(w0)), q, Math.sin(w0)), n1 = add(add([0, 0, 0], s, Math.cos(w1)), q, Math.sin(w1));
      K.quad(at(0, w0), at(1, w0), at(1, w1), at(0, w1), n0, n0, n1, n1);
      const m0 = n0.map((v) => -v), m1 = n1.map((v) => -v);
      K.quad(at(0, w0, r - 0.02), at(1, w0, r - 0.02), at(1, w1, r - 0.02), at(0, w1, r - 0.02), m0, m0, m1, m1);
    }
    K.end();
    for (const w of [0.2, 0.95, PI - 0.95, PI - 0.2]) K.bar(o.bar || P.steel, at(0, w), at(1, w), 0.05, 0.05);
    const n = Math.max(1, Math.round(l / 1.3));
    for (let i = 0; i <= n; i++) {
      const t = i / n, c0 = add(a, d, t);
      for (let k = 0; k < 6; k++) {
        const w0 = (k / 6) * TAU, w1 = ((k + 1) / 6) * TAU;
        const p0 = add(add(c0, s, Math.cos(w0) * (r + 0.02)), q, Math.sin(w0) * (r + 0.02)), p1 = add(add(c0, s, Math.cos(w1) * (r + 0.02)), q, Math.sin(w1) * (r + 0.02));
        K.bar(o.ring || P.ochre2, p0, p1, 0.07, 0.06, dir);
      }
    }
    K.cyl(P.iron, a, b, 0.05, 0.05, 6, 0);
    helix(K, P.galv, a, b, 0.05, r - 0.05, 0.55, 6);
  }

  function flange(K, P, a, dir, r, w = 0.07) { K.cyl(P.iron, add(a, dir, -w / 2), add(a, dir, w / 2), r, r, 12); }

  /** The intake of a station: foot of the lift, its head and the hood on the silo or wall. */
  function intakeOf(S, L) {
    const R = S.r || G.hop;
    if (S.wall && S.north) { const [wx, wz] = S.wall; return { foot: [S.x - 0.3, 1.75, S.z + 0.1], head: [wx + 0.2, 5.6, wz - 0.85], n: [0, 0, -1], deep: 1.1, R }; }
    if (S.wall) {
      const [wx, wz] = S.wall;
      return { foot: [S.x - 0.3, 1.75, S.z - 0.1], head: [wx + 0.2, 5.6, wz + 0.85], n: [0, 0, 1], deep: 1.1, R };
    }
    const O = L.silos[S.silo], n = [Math.cos(S.intake), 0, Math.sin(S.intake)];
    const head = [O.x + n[0] * (O.r + 0.6), 4.1, O.z + n[2] * (O.r + 0.6)];
    const dx = head[0] - S.x, dz = head[2] - S.z, l = Math.hypot(dx, dz);
    return { foot: [S.x + (dx / l) * 0.8, 1.5, S.z + (dz / l) * 0.8], head, n, deep: 1.1, R };
  }

  function pedestal(K, P, S, L) {
    const { x, z } = S, I = intakeOf(S, L), R = I.R, b = G.base, rim = G.rim, low = 2.35;
    // Bolted plinth and column.
    K.lathe(P.stone, x, b - 0.1, z, [[1.05, 0], [1.05, 0.35], [0.95, 0.45], [0, 0.45]], 16);
    K.cyl(P.iron, [x, b + 0.35, z], [x, b + 0.45, z], 0.7, 0.7, 16);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; K.cyl(P.galv, [x + Math.cos(a) * 0.6, b + 0.44, z + Math.sin(a) * 0.6], [x + Math.cos(a) * 0.6, b + 0.52, z + Math.sin(a) * 0.6], 0.05, 0.05, 5); }
    K.lathe(P.clad, x, b + 0.45, z, [[0.52, 0], [0.45, 0.6], [0.4, 4.6], [0.42, 4.75]], 18);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, c = Math.cos(a), s = Math.sin(a); K.bar(P.steel, [x + c * 0.68, b + 0.45, z + s * 0.68], [x + c * 0.44, b + 1.3, z + s * 0.44], 0.08, 0.12, [-s, 0, c]); }
    K.lathe(P.band, x, rim + 0.55, z, [[0.425, 0], [0.425, 0.3]], 18);
    K.lathe(P.ochre, x, rim + 0.95, z, [[0.43, 0], [0.43, 0.08]], 18);
    // Slewing ring with teeth.
    K.lathe(P.iron, x, G.jib - 0.55, z, [[0.4, 0], [0.68, 0.05], [0.68, 0.2], [0.6, 0.24]], 20);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU, c = Math.cos(a), s = Math.sin(a);
      K.hexa(P.galv, [x + c * 0.7, G.jib - 0.43, z + s * 0.7], [c * 0.04, 0, s * 0.04], [0, 0.06, 0], [-s * 0.04, 0, c * 0.04], 'plain', 48);
    }
    // Ring hopper.
    K.lathe(P.tank, x, 0, z, [[0.45, low - 0.25], [0.62, low - 0.2], [R, rim - 0.45], [R, rim]], 28);
    K.lathe(P.iron, x, 0, z, [[R - 0.06, rim], [R - 0.06, rim - 0.45], [0.58, low - 0.1], [0.4, low - 0.12]], 28);
    K.lathe(P.ochre, x, 0, z, [[R + 0.01, rim - 0.08], [R + 0.05, rim - 0.06], [R + 0.05, rim + 0.05], [R - 0.08, rim + 0.05], [R - 0.08, rim - 0.02]], 28);
    K.lathe(P.band, x, 0, z, [[R + 0.015, rim - 0.36], [R + 0.015, rim - 0.16]], 28);
    K.lathe(P.steel, x, 0, z, [[R + 0.03, rim - 0.5], [R + 0.03, rim - 0.43]], 28);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU, c = Math.cos(a), s = Math.sin(a);
      K.bar(P.steel, [x + c * 0.64, low - 0.2, z + s * 0.64], [x + c * (R + 0.03), rim - 0.45, z + s * (R + 0.03)], 0.07, 0.08, [-s, 0, c]);
      K.bar(P.steel, [x + c * (R + 0.03), rim - 0.45, z + s * (R + 0.03)], [x + c * (R + 0.03), rim - 0.08, z + s * (R + 0.03)], 0.07, 0.05, [-s, 0, c]);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.78, c = Math.cos(a), s = Math.sin(a), rr = R * 0.78;
      K.bar(P.iron, [x + c * rr, b + 0.3, z + s * rr], [x + c * rr, rim - 0.85, z + s * rr], 0.12);
      K.bar(P.steel, [x + c * rr, b + 0.6, z + s * rr], [x + c * 0.48, low - 0.2, z + s * 0.48], 0.07);
      K.box(P.iron, 0.25, 0.08, 0.25, x + c * rr, b + 0.35, z + s * rr, 'plain');
    }
    // Grizzly bars across the hopper mouth.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.3, c = Math.cos(a), s = Math.sin(a);
      K.bar(P.galv, [x + c * 0.42, rim - 0.02, z + s * 0.42], [x + c * (R - 0.05), rim - 0.02, z + s * (R - 0.05)], 0.05, 0.06);
    }
    // Rotary valve and motor under the hopper.
    K.cyl(P.ochre2, [x - 0.5, low - 0.45, z], [x + 0.5, low - 0.45, z], 0.36, 0.36, 14);
    K.box(P.clad2, 0.7, 0.7, 0.7, I.foot[0], I.foot[1], I.foot[2], 'plain');
    // Lift into the silo.
    const dir = unit(sub(I.head, I.foot));
    cage(K, P, I.foot, I.head, 0.36, { tray: P.body2, ring: P.steel, low: 0.7 });
    K.cyl(P.steel, add(I.foot, dir, -0.35), add(I.foot, dir, -0.75), 0.22, 0.22, 10);
    K.cyl(P.galv, [x, low - 0.5, z], I.foot, 0.28, 0.28, 10);
    flange(K, P, I.foot, dir, 0.4);
    const mid = add(I.foot, sub(I.head, I.foot), 0.5);
    K.bar(P.iron, [mid[0], b, mid[2]], [mid[0], mid[1] - 0.25, mid[2]], 0.14);
    K.box(P.iron, 0.35, 0.08, 0.35, mid[0], b + 0.04, mid[2], 'plain');
    // Intake hood.
    const n = I.n, s = [-n[2], 0, n[0]], h = I.head;
    const at = (o, y, w) => [h[0] + n[0] * o + s[0] * w, h[1] + y, h[2] + n[2] * o + s[2] * w];
    K.prism(P.clad2, [at(-I.deep, 0.85, -0.7), at(0.4, 0.6, -0.7), at(0.5, 0.35, -0.7), at(0.5, -0.55, -0.7), at(-I.deep, -0.95, -0.7)], [s[0] * 1.4, 0, s[2] * 1.4]);
    K.hexa(P.dark, at(0.51, -0.08, 0), [n[0] * 0.02, 0, n[2] * 0.02], [0, 0.36, 0], [s[0] * 0.5, 0, s[2] * 0.5]);
    K.hexa(P.ochre, at(0.53, 0.36, 0), [n[0] * 0.06, 0, n[2] * 0.06], [0, 0.06, 0], [s[0] * 0.76, 0, s[2] * 0.76]);
    K.hexa(P.band, at(-0.3, 0.1, 0), [n[0] * 0.08, 0, n[2] * 0.08], [0, 0.6, 0], [s[0] * 0.73, 0, s[2] * 0.73]);
    // A dark mouth on the side the lift enters.
    flange(K, P, add(h, dir, -0.82), dir, 0.53, 0.06);
    K.cyl(P.dark, add(h, dir, -0.88), add(h, dir, 0.1), 0.46, 0.46, 12);
    for (const k of [-1, 1]) K.bar(P.iron, at(0.3, -0.45, k * 0.45), at(-I.deep + 0.2, -1.6, k * 0.45), 0.09);
    // Cradle for the stowed head.
    const cx = x + Math.cos(S.home) * G.stow, cz = z + Math.sin(S.home) * G.stow;
    K.box(P.stone, 0.7, 0.3, 0.7, cx, b + 0.15, cz, 'plain');
    for (const k of [-1, 1]) for (const j of [-1, 1]) K.bar(P.steel, [cx + k * 0.28, b + 0.3, cz + j * 0.28], [cx + k * 0.12, G.rest - 0.12, cz + j * 0.12], 0.08);
    for (let i = 0; i < 4; i++) { const y = b + 0.4 + i * 0.8, q = 0.27 - i * 0.035, r = q - 0.035; for (const j of [-1, 1]) { K.bar(P.iron, [cx - q, y, cz + j * q], [cx + r, y + 0.8, cz + j * r], 0.05); K.bar(P.iron, [cx + j * q, y, cz - q], [cx + j * r, y + 0.8, cz + r], 0.05); } }
    K.lathe(P.ochre, cx, G.rest - 0.2, cz, [[0.12, 0], [0.45, 0.08], [0.55, 0.3], [0.48, 0.32], [0.4, 0.15], [0.1, 0.12]], 14);
    K.cyl(P.dark, [cx, G.rest - 0.09, cz], [cx, G.rest - 0.07, cz], 0.3, 0.3, 10);
  }

  // ---------- moving parts, along +x ----------
  function section(K, P, k) {
    const w = 0.42 - k * 0.07, y0 = -0.3 + k * 0.04, y1 = 0.2 - k * 0.04, r = 0.35 - k * 0.03, l = G.seg;
    const x0 = k === 0 ? -0.2 : 0, x1 = k === 2 ? l - 0.25 : l;
    for (const s of [-1, 1]) {
      K.bar(P.ochre, [x0, y0, s * w], [x1, y0, s * w], 0.09, 0.1);
      K.bar(P.ochre, [x0, y1, s * w], [x1, y1, s * w], 0.08, 0.08);
      const n = 5, st = (x1 - x0) / n;
      for (let i = 0; i < n; i++) {
        const a = x0 + i * st;
        K.bar(P.ochre2, [a, y0, s * w], [a + st, y1, s * w], 0.06);
        K.bar(P.ochre2, [a, y0, s * w], [a, y1, s * w], 0.06);
      }
      K.box(P.band, 0.25, y1 - y0 + 0.16, 0.12, x1 - 0.1, (y0 + y1) / 2, s * w, 'plain');
    }
    for (let i = 0; i <= 5; i++) {
      const a = x0 + ((x1 - x0) * i) / 5;
      K.bar(P.ochre2, [a, y0, -w], [a, y0, w], 0.06);
      if (i % 2 === 0) K.bar(P.ochre2, [a, y1, -w], [a, y1, w], 0.06);
    }
    cage(K, P, [k === 0 ? G.spout : 0.05, G.belt - k * 0.02, 0], [x1, G.belt - k * 0.02, 0], r, { ring: P.steel, low: 0.8 });
    for (let i = 0; i < 5; i++) K.box(P.steel, 0.08, 0.12, 0.3, 1 + i, y1 + 0.03, 0, 'plain');
  }

  function slew(K, P) {
    K.lathe(P.steel, 0, -0.32, 0, [[0.55, 0], [0.75, 0.03], [0.75, 0.12], [0.6, 0.16], [0, 0.16]], 20);
    // Machinery house and counterweight.
    K.prism(P.body, [[-1.0, -0.16, -0.55], [0.5, -0.16, -0.55], [0.5, 0.55, -0.55], [0.2, 0.8, -0.55], [-0.85, 0.8, -0.55], [-1.0, 0.6, -0.55]], [0, 0, 1.1]);
    K.box(P.iron, 0.3, 0.85, 1.2, -1.05, 0.25, 0, 'plain');
    for (let i = 0; i < 3; i++) K.box(P.ochre, 0.04, 0.12, 1.24, -1.2, -0.05 + i * 0.28, 0, 'plain');
    K.box(P.band, 1.3, 0.16, 1.14, -0.3, 0.42, 0, 'plain');
    for (const s of [-1, 1]) {
      for (let i = 0; i < 4; i++) K.box(P.dark, 0.5, 0.04, 0.03, -0.55, -0.02 + i * 0.08, s * 0.56, 'plain');
      K.cyl(P.iron, [0.2, 0.1, s * 0.55], [0.2, 0.1, s * 0.65], 0.2, 0.2, 12);
      K.cyl(P.galv, [0.2, 0.1, s * 0.65], [0.2, 0.1, s * 0.69], 0.08, 0.08, 8);
      // King post and stays.
      K.bar(P.ochre, [-0.7, 0.75, s * 0.4], [-0.1, 2.1, s * 0.15], 0.1);
      K.bar(P.ochre, [0.35, 0.6, s * 0.4], [-0.1, 2.1, s * 0.15], 0.1);
      K.cyl(P.iron, [-0.1, 2.08, s * 0.15], [G.seg - 0.4, 0.22, s * 0.42], 0.035, 0.035, 5, 0);
      K.cyl(P.iron, [-0.1, 2.08, s * 0.15], [G.seg * 0.55, 0.22, s * 0.42], 0.035, 0.035, 5, 0);
      K.cyl(P.iron, [-0.1, 2.08, s * 0.15], [-1.05, 0.65, s * 0.45], 0.04, 0.04, 5, 0);
    }
    K.cyl(P.steel, [-0.1, 2.1, -0.22], [-0.1, 2.1, 0.22], 0.14, 0.14, 10);
    K.cyl(P.steel, [-0.7, 0.8, 0], [-0.7, 1.15, 0], 0.08, 0.08, 8);
    K.cyl(P.galv, [-0.7, 1.15, 0], [-0.7, 1.22, 0], 0.15, 0.06, 8);
    section(K, P, 0);
    // Discharge spout over the hopper.
    const lip = G.lip - G.jib;
    K.box(P.body2, 0.5, 0.65, 0.65, G.spout - 0.2, 0.5, 0, 'plain');
    K.lathe(P.galv, G.spout, lip, 0, [[0.34, 0], [0.3, 0.15], [0.26, 0.8]], 12);
    K.lathe(P.dark, G.spout, lip, 0, [[0.22, 0.2], [0.32, 0.01]], 12);
    K.cyl(P.ochre, [G.spout, lip + 0.04, 0], [G.spout, lip + 0.12, 0], 0.36, 0.35, 12, 0);
    K.cyl(P.dark, [G.spout, lip + 0.15, 0], [G.spout, lip + 0.17, 0], 0.25, 0.25, 10);
  }

  function tip(K, P) {
    section(K, P, 2);
    const x = G.seg, lo = G.up + 0.5 - G.jib;
    // Transfer head and the guide sleeve of the elevator.
    K.box(P.body, 0.75, 0.6, 0.75, x - 0.1, 0.5, 0, 'plain');
    K.box(P.band, 0.79, 0.12, 0.79, x - 0.1, 0.6, 0, 'plain');
    K.cyl(P.steel, [x - 0.1, 0.45, 0.37], [x - 0.1, 0.45, 0.6], 0.22, 0.22, 12);
    K.cyl(P.ochre2, [x - 0.1, 0.45, 0.6], [x - 0.1, 0.45, 0.68], 0.15, 0.15, 10);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.78, c = Math.cos(a) * 0.33, s = Math.sin(a) * 0.33;
      K.bar(P.ochre, [x + c, lo, s], [x + c, 1.2, s], 0.07);
    }
    for (const y of [lo, lo + 0.4, 0.6, 1.2]) K.lathe(P.steel, x, y, 0, [[0.32, -0.05], [0.37, -0.04], [0.37, 0.04], [0.32, 0.05]], 10);
    // Hoist drum.
    K.cyl(P.iron, [x - 0.6, -0.05, -0.25], [x - 0.6, -0.05, 0.25], 0.13, 0.13, 10);
  }

  /** Sliding elevator, its mouth at the origin. */
  function elevator(K, P) {
    const l = 4.6;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU, c = Math.cos(a) * 0.25, s = Math.sin(a) * 0.25;
      K.bar(P.galv, [c, 0.35, s], [c, l, s], 0.06);
    }
    for (let y = 0.45; y < l; y += 0.65) K.lathe(P.ochre2, 0, y, 0, [[0.24, -0.04], [0.28, -0.03], [0.28, 0.03], [0.24, 0.04]], 8);
    K.cyl(P.steel, [0, l, 0], [0, l + 0.3, 0], 0.26, 0.22, 10);
    K.cyl(P.ochre, [0, l + 0.3, 0], [0, l + 0.38, 0], 0.15, 0.1, 8);
    // Bell mouth.
    K.lathe(P.ochre, 0, 0, 0, [[0.42, 0.12], [0.42, 0.2], [0.27, 0.42]], 16);
    K.lathe(P.dark, 0, 0, 0, [[0.22, 0.4], [0.38, 0.13]], 16);
    K.lathe(P.band, 0, 0, 0, [[0.43, 0.14], [0.43, 0.2], [0.42, 0.21]], 16);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; K.bar(P.iron, [Math.cos(a) * 0.4, 0.14, Math.sin(a) * 0.4], [Math.cos(a) * 0.4, 0.02, Math.sin(a) * 0.4], 0.05); }
  }
  function auger(K, P) {
    K.cyl(P.iron, [0, 0, 0], [0, 4.6, 0], 0.05, 0.05, 6, 0);
    helix(K, P.galv, [0, 0.05, 0], [0, 4.5, 0], 0.05, 0.2, 0.45, 6);
    for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; K.bar(P.iron, [0, 0.06, 0], [Math.cos(a) * 0.33, 0.04, Math.sin(a) * 0.33], 0.06, 0.05); }
  }

  /** A lumpy run of spice one metre long. */
  function run(K, P, r, vertical) {
    const n = 28, m = 6, tones = [P.spice, P.spice2, P.spice3];
    const at = (i, j) => {
      const t = i / n, a = (j / m) * TAU, k = r * (0.88 + 0.2 * hash((i % n) * 3 + (j % m) * 7) + 0.08 * Math.sin(t * 50 + a));
      return vertical ? [Math.cos(a) * k, t, Math.sin(a) * k] : [t, Math.sin(a) * k, Math.cos(a) * k];
    };
    const nr = (j) => { const a = (j / m) * TAU; return vertical ? [Math.cos(a), 0, Math.sin(a)] : [0, Math.sin(a), Math.cos(a)]; };
    tones.forEach((tone, c) => {
      K.begin(tone, 'plain');
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const h = hash(i * 5.3 + j * 1.7), pick = h < 0.55 ? 0 : h < 0.8 ? 1 : 2;
        if (pick === c) K.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), nr(j), nr(j), nr(j + 1), nr(j + 1));
      }
      K.end();
    });
  }
  const of2 = (P) => ({ m: P.spice.m, c: P.spice.c.clone().multiplyScalar(0.68) });
  function hopperLoad(K, P) {
    const n = 32, m = 5, R = G.hop - 0.07;
    const at = (i, j) => {
      const a = (i / n) * TAU, t = j / m, r = mix(0.42, R, t);
      return [Math.cos(a) * r, Math.sin(t * PI) * 0.12 + 0.05 * hash((i % n) * 5 + j), Math.sin(a) * r];
    };
    [P.spice2, P.spice, of2(P)].forEach((tone, c) => {
      K.begin(tone, 'plain');
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const h = hash(i * 3.1 + j * 7.3), pick = h < 0.5 ? 0 : h < 0.7 ? 1 : 2;
        if (pick !== c) continue;
        const A = at(i, j), B = at(i + 1, j), C = at(i + 1, j + 1), E = at(i, j + 1);
        let nn = unit(cross(sub(B, A), sub(C, A)));
        if (nn[1] < 0) nn = nn.map((v) => -v);
        K.quad(A, B, C, E, nn);
      }
      K.end();
    });
  }

  function join(list) {
    const g = new THREE.BufferGeometry();
    for (const name in list[0][0].attributes) {
      const w = list[0][0].attributes[name].itemSize, n = list.reduce((s, [q]) => s + q.attributes[name].count, 0), out = new Float32Array(n * w);
      let o = 0;
      for (const [q, off] of list) {
        const a = q.attributes[name].array;
        out.set(a, o);
        if (name === 'position') for (let i = 0; i < a.length; i++) out[o + i] += off[i % 3];
        o += a.length;
      }
      g.setAttribute(name, new THREE.BufferAttribute(out, w));
    }
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }

  function* building(H, L, C) {
    const P = colours(L, C), m = L.mats.bsteel;
    const part = (lift, fn) => { const K = new H.Kit(L, lift); K.noPlan = true; fn(K, P); const g = H.merge(K, m, null); stats.tris += g.attributes.position.count / 3; return g; };
    const B = { m, P, H, C, L, alt: {} };
    B.slew = part(G.jib, slew); yield;
    B.mid = part(G.jib, (K) => section(K, P, 1));
    B.tip = part(G.jib, tip); yield;
    B.lift = part(3, (K) => { elevator(K, P); auger(K, P); });
    B.belt = part(G.jib, (K) => run(K, P, 0.24));
    B.rise = part(3, (K) => run(K, P, 0.17, true));
    B.load = part(G.rim, hopperLoad);
    B.core = join([[B.belt, [0, 0, 0]], [B.rise, [0, 0, 0]], [B.load, [0, 0, 0]], [B.rise, [0, 0, 0]], [B.rise, [0, 0, 0]]]);
    B.core.setAttribute('position', new THREE.BufferAttribute(B.core.attributes.position.array, 3).setUsage(THREE.DynamicDrawUsage));
    B.core.setAttribute('normal', new THREE.BufferAttribute(B.core.attributes.normal.array, 3).setUsage(THREE.DynamicDrawUsage));
    B.core.boundingSphere.set(new THREE.Vector3(), G.max + 2);
    const e = (G.stow - G.seg) / 2;
    B.parked = join([[B.slew, [0, 0, 0]], [B.mid, [e, 0, 0]], [B.tip, [2 * e, 0, 0]], [B.lift, [G.stow, G.rest - G.jib, 0]]]);
    yield;
    B.work = join([[B.slew, [0, 0, 0]], [B.mid, [0, 0, 0]], [B.tip, [0, 0, 0]], [B.lift, [0, 0, 0]]]);
    for (const k of ['position', 'normal']) B.work.attributes[k].setUsage(THREE.DynamicDrawUsage);
    B.work.boundingSphere.set(new THREE.Vector3(), G.max + 2);
    B.tris = [B.slew, B.mid, B.tip, B.lift].reduce((s, g) => s + g.attributes.position.count / 3, 0);
    return B;
  }

  const fits = (L) => !!L && L.type === 'refinery' && L.w === 30 && L.d === 20 && L.silos && L.silos.length === 2 && L.blocks.length === 1 && !!L.mats.bsteel;

  /** Called by js/fp/dress.js: adds the pedestal to the fittings and makes the arm ahead of need. */
  function* fit(H, K, L, C) {
    THREE = H.THREE;
    if (!fits(L)) return null;
    let B = made.get(L);
    if (!B) { const t0 = performance.now(); B = yield* building(H, L, C); made.set(L, B); stats.built++; stats.worst = Math.max(stats.worst, performance.now() - t0); }
    const S = STATIONS[0], n0 = K.n;
    // The fittings as they were, for the flight view.
    const plain = Object.assign(new H.Kit(L), K, { out: new Map() }), copy = (Q) => { const o = {}; for (const f in Q) o[f] = f === 'fine' ? copy(Q.fine) : Q[f].slice(); return o; };
    for (const [m, Q] of K.out) plain.out.set(m, copy(Q));
    const cut = clearFor(K, S, L);
    pedestal(K, colours(L, C), S, L);
    const bare = [];
    for (const o of L.body.children) {
      const m = o.material;
      bare.push(K.out.has(m) ? H.merge(plain, m, o.geometry) : null);
      if (K.out.has(m)) yield;
    }
    const have = new Set(L.body.children.map((o) => o.material)), bareExtra = [];
    for (const m of K.out.keys()) if (!have.has(m)) bareExtra.push(plain.out.has(m) ? H.merge(plain, m, null) : null);
    return { B, bare, bareExtra, cut, tris: (K.n - n0) / 3 };
  }

  /** Take out fittings already laid where the pedestal goes. */
  function clearFor(K, S, L) {
    const I = intakeOf(S, L), cx = S.x + Math.cos(S.home) * G.stow, cz = S.z + Math.sin(S.home) * G.stow;
    const fx = I.foot[0], fy = I.foot[1], fz = I.foot[2], hx = I.head[0], hy = I.head[1], hz = I.head[2];
    const dx = hx - fx, dz = hz - fz, dd = dx * dx + dz * dz;
    const x0 = Math.min(S.x - 1.45, cx - 0.7, fx - 0.55, hx - 0.9) - 0.01, x1 = Math.max(S.x + 1.45, cx + 0.7, fx + 0.55, hx + 0.9) + 0.01;
    const z0 = Math.min(S.z - 1.45, cz - 0.7, fz - 0.55, hz - 0.9) - 0.01, z1 = Math.max(S.z + 1.45, cz + 0.7, fz + 0.55, hz + 0.9) + 0.01;
    const inside = (x, y, z) => {
      if (y < 0.85 || x < x0 || x > x1 || z < z0 || z > z1) return false;
      if (Math.hypot(x - S.x, z - S.z) < 1.45) return true;
      if (Math.hypot(x - cx, z - cz) < 0.7 && y < 5.5) return true;
      if (x > S.x && x < cx && Math.abs(z - cz) < 0.65 && y > 4.2) return true;
      const t = clamp01(((x - fx) * dx + (z - fz) * dz) / dd);
      if (Math.hypot(x - fx - dx * t, z - fz - dz * t) < 0.55 && Math.abs(y - mix(fy, hy, t)) < 0.8) return true;
      return Math.hypot(x - hx, z - hz) < 0.9 && Math.abs(y - hy) < 1.1;
    };
    let cut = 0;
    for (const B of K.out.values()) for (const Q of [B, B.fine]) {
      const n = Q.p.length / 9;
      if (!n) continue;
      // Fittings are contiguous runs of one seed; drop a whole fitting that intrudes.
      const key = Q.part.length ? Q.part : Q.aux, k0 = Q.part.length ? 2 : 2;
      const bad = new Uint8Array(n);
      let from = 0, hit = false;
      const was = cut;
      for (let i = 0; i <= n; i++) {
        const end = i === n || key[i * 12 + k0] !== key[from * 12 + k0];
        if (end) { if (hit) { bad.fill(1, from, i); cut += i - from; } from = i; hit = false; }
        if (i < n && !hit) for (let j = 0; j < 3; j++) if (inside(Q.p[i * 9 + j * 3], Q.p[i * 9 + j * 3 + 1], Q.p[i * 9 + j * 3 + 2])) { hit = true; break; }
      }
      if (cut === was) continue;
      for (const [f, w] of [['p', 9], ['nr', 9], ['uv', 6], ['c', 9], ['part', 12], ['box', 12], ['aux', 12]]) {
        const a = Q[f];
        if (!a.length) continue;
        let o = 0, i0 = bad.indexOf(1);
        o = i0 * w;
        for (let i = i0; i < n; i++) if (!bad[i]) { for (let j = 0; j < w; j++) a[o++] = a[i * w + j]; }
        a.length = o;
      }
    }
    return cut;
  }

  function altStation(B, S) {
    if (B.alt[S.id]) return B.alt[S.id];
    const K = new B.H.Kit(B.L);
    K.noPlan = true;
    pedestal(K, colours(B.L, B.C), S, B.L);
    return (B.alt[S.id] = [...K.out.keys()].map((m) => ({ m, g: B.H.merge(K, m, null) })));
  }

  const axis = (x, vmax, acc) => ({ x, v: 0, to: x, vmax, acc });
  function follow(A, dt) {
    if (dt <= 0) return A.x;
    const d = A.to - A.x;
    if (Math.abs(d) < 2e-3 && Math.abs(A.v) < 0.03) { A.x = A.to; A.v = 0; return A.x; }
    const want = Math.sign(d) * Math.min(A.vmax, Math.sqrt(1.5 * A.acc * Math.abs(d)), Math.abs(d) * 8);
    A.v = toward(A.v, want, A.acc * 1.3 * dt);
    const s = A.v * dt;
    if (Math.abs(s) >= Math.abs(d) && s * d > 0 && Math.abs(A.v) < 0.3) { A.x = A.to; A.v = 0; } else A.x += s;
    return A.x;
  }

  const spares = new Map();
  function spare(src) {
    let l = spares.get(src);
    if (!l) { spares.set(src, []); return src; }
    if (l.length) return l.pop();
    const g = new THREE.BufferGeometry();
    for (const name in src.attributes) {
      const a = src.attributes[name];
      g.setAttribute(name, name === 'position' || name === 'normal' ? new THREE.BufferAttribute(new Float32Array(a.array.length), 3).setUsage(THREE.DynamicDrawUsage) : a);
    }
    g.boundingSphere = src.boundingSphere; g.boundingBox = src.boundingBox;
    return g;
  }
  const CM = { m: null };
  /** Lay every moving part into one geometry, so that they cost one draw. */
  function lay(R, mesh, list) {
    const g = mesh.geometry, P = g.attributes.position.array, N = g.attributes.normal.array;
    let any = false;
    for (const c of list) if (c.visible) { any = true; break; }
    mesh.visible = any;
    if (!any) return;
    if (!CM.m) CM.m = new THREE.Matrix4();
    R.arm.updateMatrix();
    let o = 0;
    for (const c of list) {
      const p = c.src.attributes.position.array, n = c.src.attributes.normal.array, l = p.length;
      if (!c.visible) { P.fill(0, o, o + l); N.fill(0, o, o + l); o += l; continue; }
      c.updateMatrix();
      const e = (c.inArm ? CM.m.multiplyMatrices(R.arm.matrix, c.matrix) : c.matrix).elements;
      const e0 = e[0], e1 = e[1], e2 = e[2], e4 = e[4], e5 = e[5], e6 = e[6], e8 = e[8], e9 = e[9], e10 = e[10], e12 = e[12], e13 = e[13], e14 = e[14];
      const rigid = c.scale.x === 1 && c.scale.y === 1 && c.scale.z === 1;
      const kx = 1 / (c.scale.x * c.scale.x), ky = 1 / (c.scale.y * c.scale.y), kz = 1 / (c.scale.z * c.scale.z);
      for (let i = 0; i < l; i += 3) {
        const x = p[i], y = p[i + 1], z = p[i + 2];
        P[o + i] = e0 * x + e4 * y + e8 * z + e12;
        P[o + i + 1] = e1 * x + e5 * y + e9 * z + e13;
        P[o + i + 2] = e2 * x + e6 * y + e10 * z + e14;
        const a = n[i] * kx, b = n[i + 1] * ky, d = n[i + 2] * kz;
        const u = e0 * a + e4 * b + e8 * d, v = e1 * a + e5 * b + e9 * d, w = e2 * a + e6 * b + e10 * d, k = rigid ? 1 : 1 / (Math.sqrt(u * u + v * v + w * w) || 1);
        N[o + i] = u * k; N[o + i + 1] = v * k; N[o + i + 2] = w * k;
      }
      o += l;
    }
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true;
  }
  function bake(R) {
    R.spice.castShadow = false;
    lay(R, R.spice, R.cores);
  }
  function empty(R) { for (const c of R.cores) c.visible = false; R.spice.visible = false; }

  function attach(dress, F, b, v) {
    const B = F.B, root = new THREE.Group();
    root.name = 'mover';
    const mesh = (g, parent) => { const o = new THREE.Mesh(g, B.m); o.castShadow = v.shadow !== false; o.receiveShadow = true; parent.add(o); return o; };
    const parked = mesh(B.parked, root), arm = new THREE.Object3D(), work = mesh(spare(B.work), root);
    work.frustumCulled = false;
    const core = (g, inArm, on) => { const o = new THREE.Object3D(); o.src = g; o.inArm = inArm; o.visible = !!on; return o; };
    const mid = core(B.mid, true, 1), tipM = core(B.tip, true, 1), lift = core(B.lift, true, 1);
    const parts = [core(B.slew, true, 1), mid, tipM, lift];
    const belt = core(B.belt, true), rise = core(B.rise, true), load = core(B.load, false), fall = core(B.rise, true), feed = core(B.rise, false);
    const cores = [belt, rise, load, fall, feed];
    const spice = mesh(spare(B.core), root);
    spice.castShadow = false; spice.frustumCulled = false; spice.visible = false;
    const swaps = [];
    for (const s of dress.swap) {
      const i = v.obj.children.find((c) => c.name === 'body').children.indexOf(s[0]), bare = F.bare[i];
      if (bare && s[2] && s[2].userData.kept === bare.userData.kept) swaps.push([s, s[2], bare, s[0].material === B.m && !s[2].index ? withArm(s[2], B.parked) : null]);
    }
    const extras = dress.extra.map((o, i) => [o, o.geometry, F.bareExtra[i]]);
    const old = v.obj.children.find((c) => c.name === 'mover');
    if (old && old.gear) root.gear = old.gear;
    const R = {
      b, v, dress, B, root, parked, arm, work, parts, mid, tip: tipM, lift, belt, rise, load, fall, feed, cores, spice, old, alt: null, S: STATIONS[0],
      a: axis(0, T.slew, 9), r: axis(G.stow, T.reach, 28), h: axis(G.rest, T.drop, 55),
      phase: 'stow', job: null, meet: null, lock: 0, t: 0, spin: 0, turn: 0, flow: 0, front: 0, tail: 0, hop: 0, fed: 0,
      laid: [NaN, 0, 0, 0], swaps, extras, bare: false, pour: 0, ox: 0, oz: 0, queue: [], wait: 0, I: null, hx: 0, hz: 0, on: true, idle: true, shadow: v.shadow, shown: false, gone: false, last: null,
    };
    station(R, STATIONS[0]);
    v.obj.add(root);
    const old2 = rigs.get(b.id);
    if (old2) { shut(old2); empty(old2); spares.get(old2.B.core).push(old2.spice.geometry); spares.get(old2.B.work).push(old2.work.geometry); }
    rigs.set(b.id, R);
    pose(R);
    return R;
  }

  /** The body of the refinery with the stowed arm in it, so that the idle arm costs no draw. */
  function withArm(g, arm) {
    if (g.userData.unloadArm) return g.userData.unloadArm;
    const S = STATIONS[0], n0 = g.attributes.position.count, n1 = arm.attributes.position.count, out = new THREE.BufferGeometry();
    for (const name in g.attributes) {
      const a = g.attributes[name], w = a.itemSize, v = new Float32Array((n0 + n1) * w), b = arm.attributes[name];
      v.set(a.array);
      if (b) v.set(b.array, n0 * w);
      if (name === 'position') for (let i = n0 * 3; i < v.length; i += 3) { v[i] += S.x; v[i + 1] += G.jib; v[i + 2] += S.z; }
      out.setAttribute(name, new THREE.BufferAttribute(v, w));
    }
    out.computeBoundingSphere(); out.computeBoundingBox();
    out.userData.kept = g.userData.kept;
    if (g.userData.far) {
      const n = g.userData.far.drawRange.count, f = new THREE.BufferGeometry();
      for (const name in out.attributes) {
        const a = out.attributes[name], w = a.itemSize, v = new Float32Array((n + n1) * w);
        v.set(a.array.subarray(0, n * w));
        v.set(a.array.subarray(n0 * w), n * w);
        f.setAttribute(name, new THREE.BufferAttribute(v, w));
      }
      f.boundingSphere = out.boundingSphere; f.boundingBox = out.boundingBox;
      out.userData.far = f;
    }
    return (g.userData.unloadArm = out);
  }
  function wear2(R) {
    const S = R.dress, merged = !R.bare && R.phase === 'stow' && R.S === STATIONS[0] && R.b.hp > R.b.hpMax * 0.75;
    let m0 = false;
    for (const e of R.swaps) {
      const s = e[0], m = e[3], to = R.bare ? e[2] : merged && m ? m : e[1];
      if (m && merged) m0 = true;
      if (s[2] === to) continue;
      const was = s[2];
      if (s[0].geometry === was || s[0].geometry === was.userData.far) s[0].geometry = S.far && to.userData.far ? to.userData.far : to;
      s[2] = to;
    }
    R.merged = m0;
    R.parked.visible = R.phase === 'stow' && !R.merged;
  }
  /** Put back the fittings the refinery had before the arm, or the pedestal. */
  function bare(R, on) {
    if (R.bare === on) return;
    R.bare = on;
    const S = R.dress;
    wear2(R);
    for (const [o, g, b] of R.extras) {
      if (b) o.geometry = on ? b : g;
      else o.visible = !on && S.on;
    }
  }

  function station(R, S) {
    R.S = S; R.I = intakeOf(S, R.B.L);
    R.root.position.set(S.x, G.jib, S.z);
    R.a.x = R.a.to = S.home; R.r.x = R.r.to = G.stow; R.h.x = R.h.to = G.rest;
    R.a.v = R.r.v = R.h.v = 0;
    R.parked.rotation.y = -S.home;
    if (R.alt) { R.alt.removeFromParent(); R.alt = null; }
    if (S !== STATIONS[0]) {
      const g = new THREE.Group();
      g.position.set(-S.x, -G.jib, -S.z);
      const body = R.v.obj.children.find((c) => c.name === 'body'), like = body && body.children.find((c) => c.worn);
      for (const e of altStation(R.B, S)) {
        const o = new THREE.Mesh(e.g, e.m);
        o.castShadow = R.v.shadow !== false; o.receiveShadow = true;
        if (like) { o.worn = like.worn; o.onBeforeRender = like.onBeforeRender; }
        g.add(o);
      }
      R.root.add(g);
      R.alt = g;
    }
    const k = (S.r || G.hop) / G.hop;
    R.load.scale.set(k, 1, k);
    const d = sub(R.I.head, R.I.foot), l = Math.hypot(...d);
    R.feed.position.set(R.I.foot[0] - S.x, R.I.foot[1] - G.jib, R.I.foot[2] - S.z);
    R.feed.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(d[0] / l, d[1] / l, d[2] / l));
    R.feedLen = l;
  }

  function pose(R) {
    const parked = R.phase === 'stow';
    wear2(R);
    R.work.visible = !parked;
    const hop = R.hop;
    R.load.visible = hop > 0.02;
    R.load.position.y = G.rim - 0.55 + 0.4 * hop - G.jib;
    R.feed.visible = R.fed > 0.02;
    R.feed.scale.set(0.8 + 0.75 * R.fed, Math.max(0.01, R.feedLen * Math.min(1, R.fed * 1.2)), 0.8 + 0.75 * R.fed);
    if (parked) { R.belt.visible = R.rise.visible = R.fall.visible = false; bake(R); return; }
    const pour = R.pour || 0, drop = G.lip - G.rim + 0.5 - 0.4 * hop;
    R.fall.visible = pour > 0.02;
    const fl = drop * Math.min(1, pour * 1.5), fw = 1.15 * Math.sqrt(pour);
    R.fall.position.set(G.spout, G.lip - G.jib - fl, 0);
    R.fall.scale.set(fw + 0.05 * pour * Math.sin(R.t * 9), fl, fw + 0.05 * pour * Math.cos(R.t * 8));
    R.fall.rotation.y = R.t * 2;
    const e = (R.r.x - G.seg) / 2, y = R.h.x - G.jib;
    R.arm.rotation.y = -R.a.x;
    R.mid.position.x = e; R.tip.position.x = 2 * e;
    R.lift.position.set(R.r.x, y, 0);
    R.lift.rotation.y = R.turn;
    const up = G.belt - y, len = up + R.r.x - G.spout;
    const f0 = R.tail * len, f1 = R.front * len;
    const r0 = Math.min(f0, up), r1 = Math.min(f1, up), b0 = Math.max(0, f0 - up), b1 = Math.max(0, f1 - up);
    R.rise.visible = r1 - r0 > 0.05;
    R.rise.position.set(R.r.x, y + r0, 0); R.rise.scale.set(1, Math.max(0.01, r1 - r0), 1);
    R.belt.visible = b1 - b0 > 0.05;
    const wob = 1 + 0.04 * Math.sin(R.t * 11);
    R.belt.position.set(R.r.x - b1, G.belt, 0); R.belt.scale.set(Math.max(0.01, b1 - b0), wob, wob);
    const L = R.laid;
    if (L[0] !== R.a.x || L[1] !== R.r.x || L[2] !== R.h.x || L[3] !== R.turn) {
      L[0] = R.a.x; L[1] = R.r.x; L[2] = R.h.x; L[3] = R.turn;
      lay(R, R.work, R.parts);
    }
    bake(R);
  }

  // ---------- reaching the hold ----------
  const W = [0, 0, 0];
  function world(o, x, y, z) {
    const E = o.matrixWorld.elements;
    W[0] = E[0] * x + E[4] * y + E[8] * z + E[12]; W[1] = E[1] * x + E[5] * y + E[9] * z + E[13]; W[2] = E[2] * x + E[6] * y + E[10] * z + E[14];
    return W;
  }
  function bearing(S, x, z) {
    let a = Math.atan2(z - S.z, x - S.x);
    const c = (S.a0 + S.a1) / 2;
    while (a - c > PI) a -= TAU;
    while (a - c < -PI) a += TAU;
    return a;
  }
  function reaches(S, x, z, slack = 0) {
    const r = Math.hypot(x - S.x, z - S.z), a = bearing(S, x, z);
    return r >= G.min - slack && r <= G.max + slack && a >= S.a0 - 0.01 && a <= S.a1 + 0.01;
  }
  /** The station that serves a dock, or null. */
  function stationFor(x, z) {
    let best = null, bd = 1e9;
    for (const S of STATIONS) {
      const r = Math.hypot(x - S.x, z - S.z), a = bearing(S, x, z);
      if (r > G.max - 3 || a < S.a0 || a > S.a1) continue;
      const d = r + (S === STATIONS[0] ? -6 : 0);
      if (d < bd) { bd = d; best = S; }
    }
    return best;
  }
  const dockOf = (b) => [((b.dockTileX != null ? b.dockTileX : b.tileX + 1) + 0.5 - b.tileX - b.tileW / 2) * 10, ((b.dockTileY != null ? b.dockTileY : b.tileY + 2) + 0.5 - b.tileY - b.tileH / 2) * 10];

  const heaps = new WeakMap();
  /** Height of the full heap at each clear spot. */
  function heapAt(B, H) {
    let out = heaps.get(B);
    if (out) return out;
    const P = B.hi.attributes.position.array, Rn = B.hi.attributes.run.array;
    out = H.spots.map(([x, z]) => {
      let top = -1e9;
      for (let i = 0; i < P.length / 3; i++) if (Rn[i * 4 + 3] === 6 && Math.abs(P[i * 3] - x) < 0.35 && Math.abs(P[i * 3 + 2] - z) < 0.35) top = Math.max(top, P[i * 3 + 1]);
      return top > -1e8 ? (top - B.rest[1]) / B.rest[0] : B.Ld.base + 0.4;
    });
    heaps.set(B, out);
    return out;
  }
  function heapY(g, J) {
    const [sy, oy] = D.FPGather.loadPose(g.B.Ld, g.S.fill);
    return Math.max(J.H.floor, heapAt(g.B, J.H)[J.spot] * sy + oy);
  }

  function pick(R, g, H) {
    const o = R.v.obj.position;
    let best = -1, bs = 1e9;
    H.spots.forEach((s, i) => {
      const p = world(g.obj, s[0], H.rim, s[1]), x = p[0] - o.x, z = p[2] - o.z;
      if (!reaches(R.S, x, z)) return;
      const d = Math.hypot(x - R.S.x, z - R.S.z) + i * 2.5;
      if (d < bs) { bs = d; best = i; }
    });
    return best;
  }

  const fullness = (u) => clamp01((u.cargo || 0) / (u.cargoMax || 700));
  const digging = (u) => u.harvest.state === 'harvest' || u.harvest.state === 'harvesting';
  const usable = (v) => !!v && !!v.gather && !v.gather.dead && !v.driven && !v.aloft && !!v.obj.visible && !!HOLDS[v.gather.B.id] && v.u.hp > 0 && !v.u.pilot;
  const silosFull = (game, u) => { const cap = game.spiceCap && game.spiceCap[u.owner], cr = game.credits && game.credits[u.owner]; return cap != null && cr >= cap; };

  function hold(g, f) {
    g.S.held = f; g.S.fill = f;
    if (g.mat && !g.dead && D.FPGather.pose) D.FPGather.pose(g);
  }
  function letGo(g, u, keep) {
    if (!g) return;
    g.S.held = null;
    if (!keep && !g.dead && g.S.fill > fullness(u)) loose.add(g);
  }

  function claim(R, u, v) {
    const g = v.gather, H = HOLDS[g.B.id];
    g.obj.updateMatrixWorld();
    const spot = pick(R, g, H);
    if (spot < 0) return null;
    const J = { id: u.id, u, v, g, H, spot, fill: Math.max(g.S.fill, fullness(u)), t: 0, after: -1, rate: 0, flow: 0, shown: false, x: 0, z: 0, y: 0, ox: 0, oz: 0, speed: 0, R, sweep: 0, done: false, began: false };
    J.f0 = J.fill;
    loose.delete(g);
    hold(g, J.fill);
    claims.set(u.id, J);
    return J;
  }
  function drop(J, keep) {
    if (claims.get(J.id) === J) claims.delete(J.id);
    J.flow = 0;
    letGo(J.g, J.u, keep);
  }

  function target(R, J, dt) {
    const s = J.H.spots[J.spot], o = R.v.obj.position;
    J.g.obj.updateMatrixWorld();
    const y = heapY(J.g, J) - 0.04;
    const p = world(J.g.obj, s[0], y, s[1] + Math.sin(J.sweep) * s[2]);
    const x = p[0] - o.x, z = p[2] - o.z;
    J.jump = J.began && dt > 0 ? Math.hypot(x - J.x, z - J.z) : 0;
    if (J.began && dt > 0) J.speed = mix(J.speed, J.jump / dt, 0.5);
    J.x = x; J.z = z; J.y = p[1] - o.y;
    J.began = true;
    J.top = world(J.g.obj, s[0], 4.75, s[1])[1] - o.y;
  }

  function release(R, keep) {
    const J = R.job;
    if (J) {
      if (!J.shown) { if (keep) stats.lost++; else stats.fell++; }
      drop(J, keep);
      R.last = J;
      R.ox = R.S.x + Math.cos(R.a.x) * R.r.x - J.x; R.oz = R.S.z + Math.sin(R.a.x) * R.r.x - J.z;
      R.pace = R.lock > 0;
    }
    R.job = null;
    R.phase = 'lift';
    R.lock = 0;
    R.a.v = R.r.v = 0;
    R.a.to = R.a.x; R.r.to = R.r.x;
  }

  /** Keep the head over the hold it is leaving. */
  function pace(R, L, dt) {
    const S = R.S;
    target(R, L, dt);
    if (!R.pace || !reaches(S, L.x, L.z, 0.3) || L.speed > 12) { R.pace = false; return; }
    const x = L.x + R.ox, z = L.z + R.oz;
    R.a.x = R.a.to = clamp(bearing(S, x, z), S.a0, S.a1);
    R.r.x = R.r.to = clamp(Math.hypot(x - S.x, z - S.z), G.min, G.max + 0.3);
  }
  /** Swing and telescope, keeping the head's speed even. */
  function swing(R, dt) {
    R.a.vmax = Math.min(T.slew, 30 / Math.max(6, R.r.x));
    follow(R.a, dt); follow(R.r, dt);
    R.a.x = clamp(R.a.x, R.S.a0, R.S.a1);
  }

  function step(R, game, units, dt) {
    const b = R.b, S = R.S, o = R.v.obj.position;
    R.t += dt;
    const [dx, dz] = dockOf(b);
    // Who is unloading and who is coming.
    let next = null, nd = 1e9;
    for (let i = 0; i < game.units.length; i++) {
      const u = game.units[i];
      if (!u.harvest || u.harvest.refineryId !== b.id || u.type !== 'harvester') continue;
      const st = u.harvest.state;
      if (st !== 'unload' && st !== 'moveToRefinery') continue;
      const v = units.get(u.id);
      if (!usable(v) || !(u.cargo > 0) || silosFull(game, u)) continue;
      if (st === 'unload') {
        if (claims.has(u.id) || R.gave === u.id) continue;
        const J = claim(R, u, v);
        if (J) { R.queue.push(J); if (R.refused === u.id) { stats.fell--; R.refused = null; R.refusedU = null; } }
        else if (R.refused !== u.id) { R.refused = u.id; R.refusedU = u; stats.fell++; }
        continue;
      }
      const d = Math.hypot(v.obj.position.x - o.x - dx, v.obj.position.z - o.z - dz);
      if (d < T.meet && d < nd) { nd = d; next = v; }
    }
    if (R.refusedU && R.refusedU.harvest.state !== 'unload') { R.refused = null; R.refusedU = null; }
    if (R.gaveU && R.gaveU.harvest.state !== 'unload') { R.gave = null; R.gaveU = null; }

    // Waiting harvesters keep their heaps.
    for (let i = R.queue.length - 1; i >= 0; i--) {
      const J = R.queue[i];
      J.t += dt;
      const dead = !alive(J, units);
      if (dead || digging(J.u) || (J.u.harvest.state !== 'unload' && (J.u.cargo > 0.01 || J.t > 1.8)) || J.t > 3) {
        if (!dead) stats.fell++;
        if (!dead && J.u.harvest.state === 'unload') { R.gave = J.id; R.gaveU = J.u; }
        drop(J, dead);
        R.queue.splice(i, 1);
      } else hold(J.g, J.fill);
    }

    let J = R.job;
    if (J) {
      if (!alive(J, units)) { release(R, true); J = null; }
      else if (digging(J.u)) { hold(J.g, fullness(J.u)); drop(J, true); R.job = null; release(R, true); J = null; }
      else if (J.u.harvest.state !== 'unload' && J.u.cargo > 0.01) { release(R, false); J = null; }
    }
    if (!J && R.queue.length) {
      J = R.job = R.queue.shift();
      J.t = 0;
      R.phase = 'go';
      R.lock = 0;
      if (R.last) R.a.v = R.r.v = 0;
    }

    const clear = J ? Math.max(G.up, J.top || 0, (R.last && R.last.top) || 0) : G.up;
    if (J) {
      target(R, J, dt);
      const unloading = J.u.harvest.state === 'unload';
      J.t += dt;
      if (!unloading) J.after = J.after < 0 ? 0 : J.after + dt;
      const ok = reaches(S, J.x, J.z, 0.3) && J.y > 0.2 && J.y < G.up;
      if (R.phase === 'go' && R.last && R.h.x < clear - 0.08 && alive(R.last, units)) {
        pace(R, R.last, dt);
        R.h.to = clear; follow(R.h, dt * 1.2);
        hold(J.g, J.fill);
        return finish(R, J, dt);
      }
      if (R.phase === 'go') R.last = null;
      if (!ok && R.phase === 'go') {
        const k = pick(R, J.g, J.H);
        if (k >= 0) { J.spot = k; target(R, J, 0); }
      }
      const hurry = R.queue.length > 0;
      if (!reaches(S, J.x, J.z, 0.3) || J.y > G.up || J.y < 0.2 || (J.after > 1.6) || (R.phase === 'go' && J.after > 0.9) || (R.lock > 0.5 && J.speed > 9 && !unloading)) {
        if (unloading) { R.gave = J.id; R.gaveU = J.u; }
        release(R, false);
        J = null;
      } else if (R.phase === 'go') {
        if (R.h.x < clear - 0.2 && R.lock === 0 && (Math.abs(bearing(S, J.x, J.z) - R.a.x) > 0.03 || Math.abs(Math.hypot(J.x - S.x, J.z - S.z) - R.r.x) > 0.2)) {
          R.h.to = clear; R.a.to = R.a.x; R.r.to = R.r.x;
          swing(R, dt);
        } else {
          R.a.to = clamp(bearing(S, J.x, J.z), S.a0, S.a1);
          R.r.to = clamp(Math.hypot(J.x - S.x, J.z - S.z), G.min, G.max);
          swing(R, dt);
          const err = Math.hypot(S.x + Math.cos(R.a.x) * R.r.x - J.x, S.z + Math.sin(R.a.x) * R.r.x - J.z);
          if (err < 0.8) {
            R.phase = 'down';
            R.ox = S.x + Math.cos(R.a.x) * R.r.x - J.x; R.oz = S.z + Math.sin(R.a.x) * R.r.x - J.z;
            R.lock = 0.01;
          } else R.h.to = clear;
        }
        follow(R.h, dt);
        hold(J.g, J.fill);
      } else {
        if (J.jump > 0.25 + dt * 6) {
          // The hull settled at once: glide after it.
          R.ox = S.x + Math.cos(R.a.x) * R.r.x - J.x; R.oz = S.z + Math.sin(R.a.x) * R.r.x - J.z;
          R.lock = 0.01;
        }
        R.lock = Math.min(1, R.lock + dt * 6);
        const k = 1 - smooth(0, 1, R.lock), x = J.x + R.ox * k, z = J.z + R.oz * k;
        R.a.x = R.a.to = clamp(bearing(S, x, z), S.a0, S.a1);
        R.r.x = R.r.to = clamp(Math.hypot(x - S.x, z - S.z), G.min - 0.3, G.max + 0.3);
        R.a.v = R.r.v = 0;
        if (R.phase === 'down') {
          R.h.to = R.lock > 0.25 ? J.y : clear;
          follow(R.h, dt);
        }
        if (R.phase === 'down' && R.h.x - J.y < 0.2) {
          R.phase = 'draw';
          if (R.front > 0) R.tail = 0; else R.front = R.tail = 0;
          J.rate = J.fill / Math.max(T.least, (J.u.cargo || 0) / 350);
        }
        if (R.phase === 'draw') {
          R.h.x = toward(R.h.x, J.y, dt * 4); R.h.v = 0;
          J.sweep += dt * 2.2;
          const cargo = fullness(J.u), paused = unloading && silosFull(game, J.u);
          if (!paused) {
            let rate = J.rate;
            if (!unloading) {
              const edge = Math.max(0.15, (G.max - Math.hypot(J.x - S.x, J.z - S.z)) / Math.max(1, J.speed) - 0.1);
              const left = Math.max(0.15, Math.min(hurry ? T.hurry : T.linger - J.after, edge, J.speed > 3 ? 0.4 : 9));
              rate = Math.max(rate, J.fill / left);
            } else if (hurry) rate *= 2;
            J.fill = Math.max(cargo, J.fill - rate * dt);
            J.flow = toward(J.flow, 1, dt * 6);
            if (J.flow > 0.5 && !J.shown) { J.shown = true; stats.served++; }
          } else J.flow = toward(J.flow, 0, dt * 5);
          if (J.fill <= 0.001 && !unloading) {
            hold(J.g, 0);
            R.hx = J.x; R.hz = J.z;
            release(R, false);
            J = null;
          } else if (paused && J.t > 4) { R.gave = J.id; R.gaveU = J.u; release(R, false); J = null; }
        }
        if (J) hold(J.g, J.fill);
      }
    } else if (R.phase === 'lift') {
      // Straight up out of the hold, keeping pace with the hull until clear of it.
      const L = R.last;
      if (L && alive(L, units) && R.h.x < L.top) {
        pace(R, L, dt);
      }
      R.h.to = Math.max(G.up, L && L.top ? L.top : 0);
      follow(R.h, dt * 1.2);
      if (R.h.x >= R.h.to - 0.05) { R.phase = 'home'; R.last = null; }
    } else {
      if (next) {
        const g = next.gather, H = HOLDS[g.B.id], p = next.obj.position, u = next.u;
        const sx = (u.x - b.tileX - b.tileW / 2) * 10 - dx, sz = (u.y - b.tileY - b.tileH / 2) * 10 - dz, l = Math.hypot(sx, sz) || 1;
        const k = Math.min(1, 4.8 / l);
        g.obj.updateMatrixWorld();
        let x = 0, z = 0, bs = 1e9;
        for (let i = 0; i < H.spots.length; i++) {
          const s = H.spots[i], w = world(g.obj, s[0], 0, s[1]), qx = dx + sx * k + w[0] - p.x, qz = dz + sz * k + w[2] - p.z;
          const d = Math.hypot(qx - S.x, qz - S.z) + i * 2.5 + (reaches(S, qx, qz) ? 0 : 50);
          if (d < bs) { bs = d; x = qx; z = qz; }
        }
        R.phase = 'meet';
        R.h.to = G.up;
        if (R.h.x > G.up - 0.2) {
          R.a.to = clamp(bearing(S, x, z), S.a0 + 0.15, S.a1 - 0.15);
          R.r.to = clamp(Math.hypot(x - S.x, z - S.z), G.min, G.max - 0.5);
          swing(R, dt);
        }
        follow(R.h, dt);
        R.wait = 0;
      } else if (R.phase !== 'stow') {
        R.wait += dt;
        if (R.wait > 0.25) {
          R.phase = 'home';
          if (R.a.x !== S.home || R.r.x !== G.stow) {
            R.h.to = G.up;
            if (R.h.x > G.up - 0.2) { R.a.to = S.home; R.r.to = G.stow; swing(R, dt); }
          } else {
            R.h.to = G.rest;
            if (R.h.x === G.rest && R.front === 0 && R.pour === 0 && R.turn === 0) R.phase = 'stow';
          }
          follow(R.h, dt);
        }
      }
    }

    finish(R, J, dt);
  }
  function finish(R, J, dt) {
    // Spice travelling along the arm.
    const drawing = !!J && R.phase === 'draw' && J.flow > 0;
    const len = G.jib - R.h.x + R.r.x - G.spout;
    if (drawing) {
      R.front = Math.min(1, R.front + (dt * T.belt * 2.8) / len);
      R.tail = 0;
    } else if (R.front > 0) {
      R.front = Math.min(1, R.front + (dt * T.belt * 2) / len);
      R.tail = Math.min(1, R.tail + (dt * T.belt * 2) / len);
      if (R.tail >= 1) R.front = R.tail = 0;
    }
    R.flow = J ? J.flow : toward(R.flow, 0, dt * 8);
    const pouring = R.front >= 1;
    R.pour = toward(R.pour || 0, pouring ? 1 : 0, dt * 6);
    R.hop = toward(R.hop, pouring ? 1 : 0, dt * (pouring ? 2.5 : 0.7));
    R.fed = toward(R.fed, R.hop > 0.05 ? 1 : 0, dt * 4);
    R.spin = toward(R.spin, J || R.front > 0 ? 1 : 0, dt * 3);
    if (J || R.front > 0 || R.phase === 'lift') R.turn = (R.turn + dt * R.spin * 5) % TAU;
    else if (R.turn !== 0) { R.turn = Math.min(TAU, R.turn + dt * 6); if (R.turn >= TAU) R.turn = 0; }
    R.idle = R.phase === 'stow' && R.hop === 0 && R.fed === 0 && R.pour === 0;
    pose(R);
  }
  const alive = (J, units) => units.get(J.id) === J.v && usable(J.v) && J.v.gather === J.g && J.u.hp > 0;

  function shut(R) {
    if (R.job) { drop(R.job, false); R.job = null; }
    for (const J of R.queue) drop(J, false);
    R.queue.length = 0;
    R.phase = 'stow'; R.lock = R.turn = R.spin = R.wait = 0; R.flow = R.front = R.tail = R.hop = R.fed = R.pour = 0; R.last = null;
    R.a.x = R.a.to = R.S.home; R.r.x = R.r.to = G.stow; R.h.x = R.h.to = G.rest;
    R.a.v = R.r.v = R.h.v = 0;
    R.idle = true;
    pose(R);
  }

  function sync(three, game, units, buildings, dt, eye, on) {
    THREE = three;
    if (!rigs.size && !loose.size) return;
    if (api.off && api.hushed) return;
    const t0 = performance.now();
    live = 0;
    const go = on && !api.off;
    dt = clamp(dt || 0, 0, 0.1) * clamp(game.speedMult || 1, 0.5, 3);
    for (const [id, R] of rigs) {
      if (buildings.get(id) !== R.v) {
        // Destroyed: the arm comes down with the refinery.
        if (R.job) drop(R.job, false);
        for (const J of R.queue) drop(J, false);
        R.job = null; R.queue.length = 0;
        empty(R);
        rigs.delete(id);
        spares.get(R.B.core).push(R.spice.geometry);
        if (R.phase === 'stow' || R.idle) spares.get(R.B.work).push(R.work.geometry);
        continue;
      }
      const b = game.buildings.find((q) => q.id === id);
      if (!b) { empty(R); if (R.merged) { R.b = { hp: 0, hpMax: 1 }; wear2(R); } continue; }
      R.b = b;
      if (!R.root.gear && R.old && R.old.gear) R.root.gear = R.old.gear;
      if (b.hp <= 0) { empty(R); wear2(R); continue; }
      const vis = go && R.dress.on;
      R.root.visible = vis;
      bare(R, !go);
      if (go && R.idle) wear2(R);
      const o = R.v.obj.position;
      R.d = Math.hypot(o.x - eye.x, o.z - eye.z);
      if (!vis || R.d > T.far || !R.v.obj.visible) { if (!R.idle || R.queue.length) shut(R); continue; }
      if (R.idle) {
        const [dx, dz] = dockOf(b), S = stationFor(dx, dz);
        if (!S) { R.none = true; continue; }
        R.none = false;
        if (S !== R.S) { station(R, S); pose(R); }
        if (!wants(game, b, dx, dz, o, units)) continue;
      }
      step(R, game, units, dt);
      if (R.front > 0 || R.flow > 0 || R.hop > 0 || R.pour > 0 || R.fed > 0) live++;
    }
    for (const g of loose) {
      const u = g.v.u;
      if (g.dead || g.v.gather !== g || !go) { g.S.held = null; loose.delete(g); continue; }
      const f = fullness(u);
      const to = digging(u) ? f : Math.max(f, g.S.fill - dt * 2.5);
      hold(g, to);
      if (to <= f) { g.S.held = null; loose.delete(g); }
    }
    stats.ms = performance.now() - t0;
  }
  function wants(game, b, dx, dz, o, units) {
    const list = game.units;
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (!u.harvest || u.harvest.refineryId !== b.id) continue;
      if (u.harvest.state === 'unload') return true;
      if (u.harvest.state === 'moveToRefinery') {
        const v = units.get(u.id);
        if (v && Math.hypot(v.obj.position.x - o.x - dx, v.obj.position.z - o.z - dz) < T.meet) return true;
      }
    }
    return false;
  }

  // ---------- grains and dust ----------
  const pool = [], SEEDS = [];
  for (let i = 0; i < 160; i++) SEEDS.push([0, 1, 2, 3, 4, 5].map((k) => hash(i * 7.13 + k * 1.91 + 0.5)));
  const MOST = 180;
  let used = 0, X = null, fade = 1, floorY = 0;
  const P0 = [0, 0, 0], P1 = [0, 0, 0];
  function emit(mode, L, Wd, a, tone, gain, s, i, pull = 0.1) {
    a *= fade;
    if (a < 0.01 || used >= MOST) return;
    const c = X.cam, d = Math.hypot(P0[0] - c.x, P0[1] - c.y, P0[2] - c.z) || 1;
    a *= smooth(1.5, 4, d);
    if (a < 0.01) return;
    const p = pool[used] || (pool[used] = { spice: true, fuel: true, gather: true, key: 0, x: 0, y: 0, z: 0, ax: 1, ay: 0, az: 0, L: 1, W: 1, flow: 0, grit: 0, cell: 0, seed: 0, loose: 0, r: 0, g: 0, b: 0, a: 0, mode: 0, sun: 1, ground: 0, pull: 0 });
    used++;
    const ax = P1[0] - P0[0], ay = P1[1] - P0[1], az = P1[2] - P0[2], l = Math.hypot(ax, ay, az) || 1;
    p.x = P0[0]; p.y = P0[1]; p.z = P0[2]; p.ax = ax / l; p.ay = ay / l; p.az = az / l;
    p.mode = mode; p.L = L; p.W = Wd; p.a = a;
    p.r = mix(X.deep[0] * 0.95, X.pale[0], tone) * gain; p.g = mix(X.deep[1] * 0.8, X.pale[1], tone) * gain; p.b = mix(X.deep[2] * 0.75, X.pale[2], tone) * gain;
    p.ground = floorY; p.pull = pull; p.cell = i % 16; p.seed = i * 1.7; p.flow = (s[0] - 0.5) * 0.2; p.grit = mode ? 0 : 1.2; p.loose = 0.2 + s[1] * 0.2;
    const dd = Math.max(0.1, d - pull);
    p.key = dd * dd;
    X.out.push(p);
  }
  const frac = (v) => v - Math.floor(v);

  function drawRig(R) {
    const o = R.v.obj.position, S = R.S, t0 = R.t, c = Math.cos(R.a.x), s = Math.sin(R.a.x);
    const hx = o.x + S.x + c * R.r.x, hz = o.z + S.z + s * R.r.x, hy = o.y + R.h.x;
    const fine = 1 - smooth(40, 70, R.d);
    floorY = o.y;
    // Drawn in over the heap to the mouth.
    const J = R.job;
    if (J && R.flow > 0.01) {
      const sp = J.H.spots[J.spot], E = J.g.obj.matrixWorld.elements;
      const at = (out, e, q, i) => {
        const w = (i / 14) * TAU + e * 0.9, k = 1 - e * e;
        const lx = Math.cos(w) * sp[3] * k, lz = Math.sin(w) * sp[4] * k;
        out[0] = hx + E[0] * lx + E[8] * lz; out[2] = hz + E[2] * lx + E[10] * lz;
        out[1] = hy + 0.06 + 0.14 * Math.sin(e * PI) * (0.6 + q[3]) - 0.12 * k * k + e * e * 0.12;
      };
      for (let i = 0; i < 28; i++) {
        const q = SEEDS[i], e = frac(t0 / (0.55 + 0.2 * q[0]) + i / 28), env = smooth(0, 0.25, e) * (1 - smooth(0.8, 1, e)) * R.flow;
        at(P0, e, q, i); at(P1, e + 0.05, q, i);
        if (i % 2) emit(2, 0.28, 0.17, env * T.grain, 0.2 * q[2], q[4] < 0.6 ? 0.6 : 1.1, q, i, 0.15);
        else if (i % 4 === 0) emit(0, 0.32, 0.16, 1.1 * env, 0.1, 0.75, q, i, 0.15);
        else emit(1, 0.07, 0.03, env * fine, 0.4 * q[2], 1.2, q, i, 0.15);
      }
      for (let i = 0; i < 4; i++) {
        const q = SEEDS[30 + i], e = frac(t0 / 1.4 + i / 4), w = i * 1.7;
        P0[0] = hx + Math.cos(w) * 0.5; P0[1] = hy + 0.3 + e * 0.5; P0[2] = hz + Math.sin(w) * 0.5;
        P1[0] = P0[0] + X.wind.x * 0.3 + 0.1; P1[1] = P0[1] + 0.5; P1[2] = P0[2] + X.wind.z * 0.3;
        emit(0, 0.45 + e * 0.3, 0.25 + e * 0.2, 0.2 * T.dust * Math.sin(e * PI) * R.flow, 0.3, 0.85, q, i, 0.2);
      }
    }
    // Up the elevator and back along the jib.
    if (R.front > 0) {
      const up = G.jib + G.belt - R.h.x, len = up + R.r.x - G.spout;
      const at = (out, f, q) => {
        const d = f * len, w = (q[2] - 0.5) * 0.36, h = (q[3] - 0.5) * 0.3;
        if (d < up) { out[0] = hx + w; out[1] = hy + d; out[2] = hz + h; return; }
        const r = R.r.x - (d - up);
        out[0] = o.x + S.x + c * r - s * w; out[1] = o.y + G.jib + G.belt + 0.12 + h * 0.7; out[2] = o.z + S.z + s * r + c * w;
      };
      const n = Math.min(32, Math.ceil(len * 2.5));
      for (let i = 0; i < n; i++) {
        const q = SEEDS[40 + i], f = frac(t0 * T.belt / len + i / n);
        if (f < R.tail || f > R.front) continue;
        at(P0, f, q); at(P1, f + 0.01, q);
        const env = smooth(0, 0.03, f) * (1 - smooth(0.97, 1, f));
        if (i % 3 === 0) emit(0, 0.4, 0.14, 1.2 * env, 0.15 * q[1], 0.8, q, i, 0.3);
        else emit(2, 0.4, 0.17, env * T.grain, 0.3 * q[1], q[4] < 0.5 ? 0.5 : 1.35, q, i, 0.3);
      }
    }
    // Poured into the hopper.
    const px = o.x + S.x + c * G.spout, pz = o.z + S.z + s * G.spout, top = o.y + G.lip, bot = o.y + G.rim - 0.5 + 0.4 * R.hop;
    if (R.pour > 0.01) {
      for (let i = 0; i < 24; i++) {
        const q = SEEDS[85 + i], e = frac(t0 / 0.5 + i / 24), f = e * (0.5 + 0.5 * e);
        const w = 0.18 + 0.1 * e;
        P0[0] = px + (q[2] - 0.5) * w * 1.6; P0[1] = mix(top, bot, f); P0[2] = pz + (q[3] - 0.5) * w * 1.6;
        P1[0] = P0[0]; P1[1] = P0[1] - 1; P1[2] = P0[2];
        const env = smooth(0, 0.1, e) * (1 - smooth(0.88, 1, e)) * R.pour;
        if (i % 3 === 0) emit(0, 0.35, w + 0.03, 1.5 * env, 0.05, 0.65, q, i, 0.3);
        else if (i % 3 === 1) emit(2, 0.35, w, env * T.grain, 0.25 * q[1], q[4] < 0.5 ? 0.5 : 1.05, q, i, 0.32);
        else emit(1, 0.1, 0.035, env * fine, 0.4, 1.25, q, i, 0.32);
      }
      for (let i = 0; i < 5; i++) {
        const q = SEEDS[110 + i], e = frac(t0 / 1.3 + i / 5), w = R.a.x + (i - 2) * 0.6;
        P0[0] = px + Math.cos(w) * (0.2 + e * 0.6); P0[1] = o.y + G.rim + 0.1 + e * 0.6; P0[2] = pz + Math.sin(w) * (0.2 + e * 0.6);
        P1[0] = P0[0] + Math.cos(w) + X.wind.x * 0.2; P1[1] = P0[1] + 0.5; P1[2] = P0[2] + Math.sin(w) + X.wind.z * 0.2;
        emit(0, 0.5 + e * 0.3, 0.28 + e * 0.2, 0.22 * T.dust * Math.sin(e * PI) * R.pour, 0.3, 0.85, q, i, 0.2);
      }
    }
    // Lifted into the intake of the silo.
    if (R.fed > 0.01) {
      const I = R.I, l = Math.hypot(...sub(I.head, I.foot));
      for (let i = 0; i < 14; i++) {
        const q = SEEDS[120 + i], e = frac(t0 * 3.5 / l + i / 14);
        for (let k = 0; k < 3; k++) { P0[k] = mix(I.foot[k], I.head[k], e); P1[k] = P0[k] + I.head[k] - I.foot[k]; }
        const w = (q[2] - 0.5) * 0.3, h = 0.1 + (q[3] - 0.5) * 0.2;
        P0[0] += o.x + w; P0[1] += o.y + h; P0[2] += o.z - w * 0.5;
        P1[0] += o.x + w; P1[1] += o.y + h; P1[2] += o.z - w * 0.5;
        const env = smooth(0, 0.1, e) * (1 - smooth(0.72, 0.82, e)) * R.fed;
        if (i % 2) emit(0, 0.4, 0.17, 1.4 * env, 0.1, 0.8, q, i, 0.35);
        else emit(2, 0.35, 0.16, env * T.grain, 0.3 * q[1], q[4] < 0.5 ? 0.6 : 1.25, q, i, 0.35);
      }
    }
  }

  function draw(x) {
    used = 0;
    if (live && !api.off) {
      X = x;
      for (const R of rigs.values()) {
        if (R.idle || !R.root.visible || !R.dress.on) continue;
        fade = 1 - smooth(80, 120, R.d);
        if (fade > 0.01) drawRig(R);
      }
    }
    stats.cards = used;
  }

  function clear() {
    for (const R of rigs.values()) shut(R);
    for (const g of loose) g.S.held = null;
    loose.clear(); claims.clear();
    live = 0;
  }

  const api = (D.FPUnload = {
    T, G, STATIONS, HOLDS, off: false, fits, fit, attach, sync, draw, clear, reaches, stationFor, dockOf,
    init: (three) => { THREE = three; },
    /** What the arm seen in flight is built with (js/fp/airunload.js). */
    kit: {
      colours, helix, cage, intakeOf, pedestal, section, slew, tip, elevator, auger, run, hopperLoad, join, axis, follow, bearing, lay, silosFull,
      cards(R, x, f) { const u0 = used, x0 = X, f0 = fade, y0 = floorY; used = 0; X = x; fade = f; drawRig(R); used = u0; X = x0; fade = f0; floorY = y0; },
    },
    busy: () => live > 0 && !api.off,
    /** Whether the arm has taken charge of this harvester's load. */
    claims: (id) => !api.hushed && claims.has(id),
    /** How strongly spice is flowing out of this harvester, 0..1. */
    serving: (id) => { const J = claims.get(id); return J ? J.flow : 0; },
    rig: (id) => rigs.get(id) || null,
    /** Make the arm ahead of need. True once ready. */
    prepare(three, b, ms) {
      if (!D.FPDress || !D.FPDress.ahead || b.type !== 'refinery') return true;
      const V = D.FPDress.ahead(three, b, ms);
      if (V === undefined) return false;
      if (V && V.unload) {
        const [x, z] = dockOf(b), S = stationFor(x, z);
        if (S && S !== STATIONS[0]) altStation(V.unload.B, S);
      }
      return true;
    },
    /** Follow js/fp/dress.js when another view borrows the model. */
    wear(R, on) {
      R.root.visible = on && !api.off && !R.bare;
      for (const [o, , b] of R.extras) if (!b) o.visible = on && !R.bare;
    },
    toggle(on) { api.hushed = false; api.off = !on; if (!on) clear(); for (const R of rigs.values()) { bare(R, !on); api.wear(R, R.dress.on); } },
    /** Hide the arm without moving it, for comparison. */
    hush(on) { api.off = api.hushed = on; for (const R of rigs.values()) { bare(R, on); api.wear(R, R.dress.on); } },
    stats: () => ({ rigs: rigs.size, live, served: stats.served, fell: stats.fell, lost: stats.lost, ms: stats.ms, cards: stats.cards, built: stats.built, tris: rigs.size ? [...rigs.values()][0].B.tris : 0 }),
  });
})(typeof window !== 'undefined' ? window : globalThis);
