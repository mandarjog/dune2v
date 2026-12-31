/* global Dune2 */
/**
 * Working machinery on bases seen from the tank. The construction yard's crane
 * makes deliberate lifts between the yard and the roof, easing in and out of each
 * slew, running its trolley and hoist and leaving its loads where it set them down.
 * The repair yard's gantry rests until a vehicle is being repaired and then works
 * on the side nearest it. The radar dish and the fans spin up and run down with
 * power and labour when their building is badly hurt.
 *
 * The moving pieces hang under the jib of js/fp/dress.js, so they take the
 * building's damage and fall with it. Whoever borrows the model for another view
 * gets the old motion of D.FPModels.animate. The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const toward = (v, to, d) => (v < to ? Math.min(to, v + d) : Math.max(to, v - d));
  const stats = { rigs: 0, ms: 0 };
  const made = new WeakMap(); // layout -> rig geometry, shared by its variants

  // ---------- motion ----------

  /** Share of a move covered at share u of its time: eased ramps either side of a steady run. */
  function glide(u, f) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    const ramp = (t) => (t - (f / Math.PI) * Math.sin((Math.PI * t) / f)) / 2, all = 1 - f;
    if (u < f) return ramp(u) / all;
    if (u > 1 - f) return 1 - ramp(1 - u) / all;
    return (u - f / 2) / all;
  }
  /** One eased move of an axis from where it is to `to`. */
  function move(from, to, vmax, ramp, least = 1.2) {
    const d = Math.abs(to - from);
    if (d < 1e-4) return null;
    const T = Math.max(least, d / vmax + ramp), f = clamp(ramp / T, 0.15, 0.5);
    return { from, to, T, f, t: 0 };
  }
  function run(m, dt) { m.t += dt; return m.from + (m.to - m.from) * glide(m.t / m.T, m.f); }

  /** An axis that follows a moving goal within limits of speed and acceleration. */
  const axis = (x, vmax, acc) => ({ x, v: 0, to: x, vmax, acc });
  function follow(A, dt, k = 1) {
    if (dt <= 0) return A.x;
    const d = A.to - A.x, acc = A.acc;
    if (Math.abs(d) < 2e-3 && Math.abs(A.v) < 0.02) { A.x = A.to; A.v = 0; return A.x; }
    const want = Math.sign(d) * Math.min(A.vmax * k, Math.sqrt(1.4 * acc * Math.abs(d)), Math.abs(d) * 2.2);
    A.v = toward(A.v, want, acc * (Math.abs(want) < Math.abs(A.v) ? 1.2 : Math.max(0.3, k)) * dt);
    const s = A.v * dt;
    if (Math.abs(s) >= Math.abs(d) && s * d > 0 && Math.abs(A.v) < 0.25) { A.x = A.to; A.v = 0; } else A.x += s;
    return A.x;
  }
  const there = (A) => A.x === A.to && A.v === 0;

  /** A load on a rope, swung by the motion of what holds it. Offsets in metres. */
  const swing = () => ({ x: 0, z: 0, vx: 0, vz: 0, px: null, pz: 0, ux: 0, uz: 0, ax: 0, az: 0 });
  function sway(S, px, pz, len, dt, hold, most) {
    if (S.px === null) { S.px = px; S.pz = pz; return; }
    if (dt <= 1e-5) return;
    const ux = (px - S.px) / dt, uz = (pz - S.pz) / dt, k = 1 - Math.exp(-dt * 10);
    S.ax += (clamp((ux - S.ux) / dt, -4, 4) - S.ax) * k; S.az += (clamp((uz - S.uz) / dt, -4, 4) - S.az) * k;
    S.px = px; S.pz = pz; S.ux = ux; S.uz = uz;
    const w2 = 9.81 / clamp(len, 1.5, 5), c = 0.8 * Math.sqrt(w2) + hold * 8, g = 0.22 * (1 - hold);
    const n = Math.ceil(dt / 0.02), h = dt / n;
    for (let i = 0; i < n; i++) {
      S.vx += (-w2 * (1 + hold * 3) * S.x - c * S.vx - S.ax * g) * h; S.x += S.vx * h;
      S.vz += (-w2 * (1 + hold * 3) * S.z - c * S.vz - S.az * g) * h; S.z += S.vz * h;
    }
    const o = Math.hypot(S.x, S.z);
    if (o > most) { S.x *= most / o; S.z *= most / o; S.vx *= 0.9; S.vz *= 0.9; }
  }

  // ---------- shapes ----------

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  /** Ropes one metre long, hanging from the origin; stretched to length. */
  function ropes(K, C, pts, t) {
    for (const [x, z] of pts) K.box(C.iron, t, 1, t, x, -0.5, z, 'plain');
  }

  // The yard crane. Heights are in the model's frame.
  const CRANE = {
    tip: -8.9, // the jib ends short of the tower's aerial
    hang: -0.42, // where the ropes leave the trolley, below the pivot
    hook: 1.0, // from the top of the block to the hook
    sling: 2.0, // from the hook to the underside of a load
    carry: 8.7, // underside of a load on the move
    lane: 3.2, // radius at which loads pass the tower
    open: 0.8, // beyond this bearing the roof lies clear
    slew: 0.36, travel: 1.7, hoist: 2.6,
    // Where loads are set down: [x, z, floor].
    spots: [[2.3, -7.6, 0.8], [0.5, 2.2, 7.0], [4.3, 1.0, 7.0]],
  };

  function craneTrolley(K, C) {
    K.box(C.iron, 1.1, 0.22, 1.1, 0, -0.2, 0, 'plain');
    for (const s of [-1, 1]) {
      K.box(C.iron, 1.0, 0.3, 0.06, 0, -0.08, s * 0.56, 'plain');
      for (const x of [-0.35, 0.35]) K.cyl(C.galv, [x, -0.1, s * 0.5], [x, -0.1, s * 0.62], 0.11, 0.11, 8);
    }
    K.cyl(C.steel, [0, -0.36, -0.25], [0, -0.36, 0.25], 0.16, 0.16, 10);
  }
  /** Block and hook, hanging from the origin. */
  function craneHook(K, C) {
    for (const s of [-1, 1]) K.box(C.ochre, 0.62, 0.56, 0.07, 0, -0.3, s * 0.17, 'plain');
    K.box(C.ochre, 0.4, 0.14, 0.42, 0, -0.62, 0, 'plain');
    K.box(C.ochre, 0.5, 0.08, 0.3, 0, -0.06, 0, 'plain');
    K.cyl(C.ochre, [0, -0.3, -0.13], [0, -0.3, 0.13], 0.24, 0.24, 12);
    K.cyl(C.ochre, [0, -0.68, 0], [0, -0.86, 0], 0.07, 0.07, 8);
    let p = [0, -0.84, 0];
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI - (i / 6) * Math.PI * 1.25, q = [0.1 + Math.cos(a) * 0.12, -0.9 - Math.sin(a) * 0.1, 0];
      K.cyl(C.ochre, p, q, 0.055, 0.055, 6, 0); p = q;
    }
  }
  /** A load standing on the origin, slung from a point CRANE.sling above it. It lies across the jib. */
  function craneLoad(K, C, kind) {
    const top = CRANE.sling, beam = 1.45, H = 0.95, L = 2.5, Wd = 1.1;
    K.box(C.ochre, 0.2, 0.2, 2.2, 0, beam, 0, 'plain');
    for (const s of [-1, 1]) {
      K.bar(C.ochre, [0, beam + 0.05, s * 0.95], [0, top, 0], 0.07);
      for (const x of [-1, 1]) K.bar(C.ochre, [0, beam - 0.05, s * 0.95], [x * 0.45, H, s * 0.9], 0.07);
      K.box(C.wood, Wd, 0.12, 0.18, 0, 0.06, s * 0.8, 'plain');
    }
    if (kind === 0) {
      // Strapped bundle of girders.
      for (let j = 0; j < 3; j++) for (let i = -1; i <= 1; i++) {
        const x = i * 0.36, y = 0.26 + j * 0.28;
        K.box(C.rust, 0.32, 0.06, L, x, y + 0.11, 0, 'plain'); K.box(C.rust, 0.08, 0.17, L, x, y, 0, 'plain'); K.box(C.rust, 0.32, 0.06, L, x, y - 0.11, 0, 'plain');
      }
    } else {
      // A braced shipping crate.
      K.box(C.wood, Wd - 0.08, H - 0.16, L - 0.08, 0, (H + 0.12) / 2, 0, 'plain');
      for (const x of [-1, 1]) {
        for (const z of [-1.2, 0, 1.2]) K.box(C.cream, 0.06, H - 0.12, 0.12, x * (Wd / 2 - 0.03), (H + 0.12) / 2, z, 'plain');
        for (const y of [0.18, H - 0.06]) K.box(C.cream, 0.06, 0.12, L, x * (Wd / 2 - 0.03), y, 0, 'plain');
        K.bar(C.cream, [x * (Wd / 2 - 0.03), 0.22, -1.15], [x * (Wd / 2 - 0.03), H - 0.1, -0.05], 0.05, 0.1, [1, 0, 0]);
        K.bar(C.cream, [x * (Wd / 2 - 0.03), H - 0.1, 0.05], [x * (Wd / 2 - 0.03), 0.22, 1.15], 0.05, 0.1, [1, 0, 0]);
      }
      K.box(C.olive, Wd - 0.04, 0.05, L - 0.04, 0, H - 0.02, 0, 'plain');
    }
    for (const s of [-0.9, 0.9]) K.box(C.ochre, Wd + 0.04, H - 0.1, 0.1, 0, (H + 0.12) / 2, s, 'plain');
  }

  /** A lifting beam slung under the gantry's hook, whose block is centred on (x, y). */
  function spreader(K, C, x, y) {
    const of = (c, k = 0.85) => ({ m: C.ochre.m, c: new THREE.Color(c).multiplyScalar(k) }), yel = of('#b08a3c'), red = of('#8a3a2c');
    const top = y - 0.95, by = y - 1.75;
    K.box(yel, 3.0, 0.32, 0.3, x, by, 0, 'plain');
    K.box(yel, 3.0, 0.06, 0.42, x, by + 0.16, 0, 'plain');
    for (const s of [-1, 1]) {
      K.bar(C.iron, [x, top, 0], [x + s * 1.1, by + 0.15, 0], 0.08);
      K.box(red, 0.3, 0.42, 0.38, x + s * 1.4, by, 0, 'plain');
      K.bar(C.iron, [x + s * 1.3, by - 0.15, 0], [x + s * 1.3, by - 0.6, 0], 0.08);
      K.box(C.iron, 0.24, 0.16, 0.24, x + s * 1.3, by - 0.62, 0, 'plain');
    }
  }

  /** A search dish on a yoke: turntable, trunnions, a panelled reflector on a ribbed back and a feed on struts. */
  function dish(K, C, L) {
    const M = L.mats, of = (m, c, k = 1) => ({ m, c: new THREE.Color(c).multiplyScalar(k) });
    const face = of(M.clad, '#a39c8c'), back = of(M.clad, '#857f72'), band = { m: M.clad, c: L.P.stripe.c.clone().lerp(new THREE.Color('#7d705c'), 0.35).multiplyScalar(0.85) };
    // Turntable over the mast head.
    K.lathe(C.iron, 0, 0, 0, [[0.62, -0.25], [0.85, -0.2], [0.85, 0.05], [0.7, 0.12], [0.7, 0.3], [0, 0.3]], 20);
    K.box(C.grey, 2.3, 0.5, 1.3, 0, 0.55, -0.35, 'plain');
    K.box(C.steel, 0.9, 0.7, 0.7, 0, 0.75, -1.3, 'plain'); // drive housing
    K.box(C.iron, 1.3, 0.6, 0.5, 0, 0.6, -1.85, 'plain'); // counterweight
    const tilt = 0.95, O = [0, 2.15, 0.15];
    const ax = [0, Math.cos(tilt), Math.sin(tilt)], ex = [1, 0, 0], ey = cross(ax, ex);
    const P = (x, y, d) => add(add(add(O, ex, x), ey, y), ax, d);
    const N = (x, y, d) => unit(add(add([x, 0, 0], ey, y), ax, d));
    for (const s of [-1, 1]) {
      K.bar(C.grey, [s * 0.95, 0.7, -0.4], [s * 1.15, O[1], O[2] - 0.1], 0.3, 0.5, [1, 0, 0]);
      K.cyl(C.iron, [s * 0.95, O[1], O[2] - 0.1], [s * 1.4, O[1], O[2] - 0.1], 0.26, 0.26, 12);
    }
    K.cyl(C.iron, [-1.0, O[1], O[2] - 0.1], [1.0, O[1], O[2] - 0.1], 0.14, 0.14, 10);
    // Reflector.
    const R = 3.9, F = 3.3, d0 = 0.55, seg = 32, rings = 6, th = 0.1;
    const dep = (r) => d0 + (r * r) / (4 * F);
    const at = (r, a, o = 0) => P(Math.cos(a) * r, Math.sin(a) * r, dep(r) + o);
    const nrm = (r, a, s) => N((-s * Math.cos(a) * r) / (2 * F), (-s * Math.sin(a) * r) / (2 * F), s);
    const skin = (mat, r0, r1, n, o, s) => {
      const B = K.buf(mat.m), from = B.part.length;
      // Laid in gores, each with its own faint tone.
      for (let g = 0; g < seg; g += 4) {
        K.begin(mat, 'plain');
        for (let j = 0; j < n; j++) {
          const ra = r0 + ((r1 - r0) * j) / n, rb = r0 + ((r1 - r0) * (j + 1)) / n;
          for (let i = g; i < g + 4; i++) {
            const a = (i / seg) * TAU, b = ((i + 1) / seg) * TAU;
            K.quad(at(ra, a, o), at(rb, a, o), at(rb, b, o), at(ra, b, o), nrm(ra, a, s), nrm(rb, a, s), nrm(rb, b, s), nrm(ra, b, s));
          }
        }
        K.end();
      }
      // Rain runs off a dish; the long streaks of a wall are kept short here.
      for (let i = from; i < B.part.length; i += 4) { const y = B.p[(i / 4) * 3 + 1]; B.part[i] = y - 0.3; B.part[i + 1] = y + 0.5; }
    };
    skin(face, 0.3, R - 0.3, rings, 0, 1);
    skin(band, R - 0.3, R, 1, 0, 1);
    skin(back, 0.3, R, 4, -th, -1);
    // Seams between the gores, and the rolled rim.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      for (let j = 0; j < 3; j++) K.bar(back, at(0.9 + j * 0.9, a, 0.005), at(1.8 + j * 0.9, a, 0.005), 0.06, 0.03, ax);
    }
    const hoop = (mat, r, o, t, n = seg) => { for (let i = 0; i < n; i++) K.bar(mat, at(r, (i / n) * TAU, o), at(r, ((i + 1) / n) * TAU, o), t, t, ax); };
    hoop(C.galv, R, -0.05, 0.16);
    hoop(back, 2.2, 0.005, 0.05, 24);
    // Back frame.
    hoop(C.steel, 2.6, -0.4, 0.12, 16);
    hoop(C.steel, 1.2, -0.55, 0.16, 12);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      K.bar(C.steel, at(0.6, a, -0.6), at(2.6, a, -0.4), 0.1, 0.12, ax);
      K.bar(C.steel, at(2.6, a, -0.4), at(R - 0.1, a, -0.14), 0.1, 0.1, ax);
      K.bar(C.steel, at(2.6, a, -0.4), at(2.6, a, -th), 0.08);
      K.bar(C.steel, at(1.6, a, -0.5), at(1.6, a, -th), 0.08);
    }
    K.cyl(C.grey, P(0, 0, -0.35), P(0, 0, d0 + 0.1), 0.75, 0.6, 16);
    K.cyl(C.iron, P(0, 0, d0 + 0.1), P(0, 0, d0 + 0.5), 0.3, 0.22, 12);
    // Feed horn held at the focus.
    const f = d0 + F * 0.85;
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; K.bar(C.galv, at(R - 0.5, a, 0), P(Math.cos(a) * 0.2, Math.sin(a) * 0.2, f + 0.2), 0.09); }
    K.cyl(C.grey, P(0, 0, f), P(0, 0, f + 0.55), 0.24, 0.24, 12);
    K.cyl(C.iron, P(0, 0, f - 0.4), P(0, 0, f), 0.36, 0.16, 12);
    K.cyl(band, P(0, 0, f + 0.55), P(0, 0, f + 0.7), 0.24, 0.12, 12);
  }

  // ---------- rigs ----------

  function rig(H, L, C, W, V) {
    THREE = H.THREE;
    let G = made.get(L);
    if (!G) {
      const t0 = performance.now();
      const part = (lift, fn) => { const K = new H.Kit(L, lift); fn(K); return [...K.out.keys()].map((m) => ({ m, g: H.merge(K, m, null) })); };
      try {
        if (L.type === 'constructionYard' && L.crane && L.w === 20 && L.d === 20) {
          const y = L.crane.y;
          G = { kind: 'crane', at: L.crane, frame: part(y, (K) => H.craneJib(K, C, CRANE.tip)),
            trolley: part(y, (K) => craneTrolley(K, C)), ropes: part(y, (K) => ropes(K, { iron: C.steel }, [[-0.2, 0], [0.2, 0]], 0.08)),
            hook: part(y - 4, (K) => craneHook(K, C)), loads: [0, 1].map((k) => part(y - 6, (K) => craneLoad(K, C, k))) };
        } else if (L.type === 'repairYard' && W && W.jib && W.jib.part) {
          const y = W.jib.lift, whole = (K) => { W.jib.make(K); spreader(K, C, L.w * 0.1, -3.6); };
          G = { kind: 'gantry', y, w: L.w, d: L.d, plain: V.jib, whole: part(y, whole), frame: part(y, (K) => W.jib.part(K, 'bridge')),
            trolley: part(y, (K) => W.jib.part(K, 'trolley')), ropes: part(y, (K) => ropes(K, C, [[-0.24, -0.12], [0.24, -0.12], [-0.24, 0.12], [0.24, 0.12]], 0.065)),
            hook: part(y - 3.6, (K) => { W.jib.part(K, 'hook'); spreader(K, C, 0, 0); }) };
        } else if (L.type === 'radar') {
          G = { kind: 'dish', frame: part(10.8, (K) => dish(K, C, L)) };
        } else G = { kind: null };
      } catch (e) { console.warn('machinery skipped', e); G = { kind: null }; }
      made.set(L, G);
      stats.rigs++; stats.ms += performance.now() - t0;
    }
    if (!G.kind) return null;
    // Sites going up raise the same machinery.
    if (G.kind === 'dish') V.jib = G.frame; else if (G.whole) V.jib = G.whole;
    return G;
  }

  function group(list, v, name) {
    const g = new THREE.Group(); g.name = name;
    for (const { m, g: geo } of list) { const o = new THREE.Mesh(geo, m); o.castShadow = v.shadow !== false; o.receiveShadow = true; g.add(o); }
    return g;
  }

  function attach(S, G, v) {
    if (!S.jib) return null;
    const R = { G, on: true, swap: [], root: new THREE.Group() };
    R.root.name = 'machinery';
    if (G.kind !== 'dish') {
      const left = new Map(G.frame.map((e) => [e.m, e.g]));
      const was = new Map(((G.plain) || []).map((e) => [e.m, e.g]));
      for (const o of S.jib.children) { R.swap.push([o, was.get(o.material) || o.geometry, left.get(o.material) || null]); left.delete(o.material); }
      for (const [m, g] of left) R.root.add(group([{ m, g }], v, 'frame'));
      R.trolley = group(G.trolley, v, 'trolley');
      R.swing = new THREE.Group();
      R.ropes = group(G.ropes, v, 'ropes');
      R.hook = group(G.hook, v, 'hook');
      R.swing.add(R.ropes, R.hook);
      R.trolley.add(R.swing);
      R.root.add(R.trolley);
      if (G.loads) { R.loads = G.loads.map((l) => group(l, v, 'load')); for (const l of R.loads) R.root.add(l); }
      S.jib.add(R.root);
    }
    R.show = (on) => {
      R.root.visible = on;
      if (G.kind === 'dish' && S.on) { S.jib.visible = on; S.old.visible = !on; }
      for (const [o, a, b] of R.swap) { o.geometry = on && b ? b : a; o.visible = !on || !!b; }
    };
    R.show(!api.off);
    if (v.machine) pose(v.machine, R);
    return R;
  }

  // ---------- the yard crane ----------

  function spotOf(at, [x, z, floor]) {
    const dx = at.x - x, dz = z - at.z;
    return { x, z, floor, a: Math.atan2(dz, dx), r: Math.hypot(dx, dz) };
  }

  function crane(b, at) {
    const spots = CRANE.spots.map((s) => spotOf(at, s));
    const k = (b.id >>> 0) % 3;
    // Two loads on three spots; the crane fetches the one it did not just set down.
    const M = { kind: 'crane', at, spots, a: 0, r: 0, h: 0, loads: [k, (k + 1) % 3], held: -1, next: 0, here: k, steps: [], cur: null, wait: 0, sw: swing(), busy: false, look: 0, lifts: 0 };
    const s = spots[k];
    M.a = s.a; M.r = s.r; M.h = s.floor + CRANE.sling;
    // Begin partway through a lift, so the crane is seen at work.
    M.held = 0; M.loads[0] = -1;
    const to = (k + 2) % 3;
    M.steps.push({ h: CRANE.carry + CRANE.sling }, { wait: 0.5 });
    travel(M, k, to);
    deliver(M, to);
    for (let t = 0.3 + ((b.id * 7) % 4) * 0.4; t > 0; t -= 0.1) work(M, 0.1);
    return M;
  }
  function travel(M, from, to) {
    const A = M.spots[from], B = M.spots[to];
    if (from === to) return;
    // Past the tower the trolley keeps in close; over the open roof it runs out as the jib slews.
    if (A.a > CRANE.open && B.a > CRANE.open) M.steps.push({ a: B.a, r: B.r });
    else M.steps.push({ a: B.a, r: B.r, pass: true });
    M.steps.push({ wait: 0.7 });
    M.here = to;
  }
  function deliver(M, to) {
    const low = M.spots[to].floor + CRANE.sling;
    M.steps.push({ h: low + 0.5 }, { h: low, slow: 0.3 }, { wait: 0.6 }, { drop: to }, { wait: 0.5 }, { h: CRANE.carry + CRANE.sling }, { rest: true });
  }
  function plan(M) {
    const i = M.next, from = M.loads[i], to = [0, 1, 2].find((s) => !M.loads.includes(s));
    travel(M, M.here, from);
    const low = M.spots[from].floor + CRANE.sling;
    M.steps.push({ h: low + 0.5 }, { h: low, slow: 0.3 }, { wait: 0.6 }, { take: i }, { wait: 0.4 }, { h: CRANE.carry + CRANE.sling }, { wait: 0.4 });
    travel(M, from, to);
    deliver(M, to);
    M.next = 1 - i;
  }
  function work(M, dt) {
    if (dt <= 0) return;
    if (M.wait > 0) { M.wait -= dt; return; }
    if (!M.cur) {
      if (!M.steps.length) plan(M);
      const s = M.steps.shift(), k = s.slow || 1;
      if (s.wait) { M.wait = s.wait; return; }
      if (s.rest) { M.wait = M.busy ? 0.8 : 3; return; }
      if (s.drop != null) { M.loads[M.held] = s.drop; M.held = -1; M.lifts++; return; }
      if (s.take != null) { M.held = s.take; M.loads[s.take] = -1; return; }
      M.cur = [];
      if (s.pass) {
        // One slew; the trolley comes in to the lane while passing the tower and runs out again.
        const m = move(M.a, s.a, CRANE.slew, 1.5), r0 = M.r, r1 = s.r, lane = CRANE.lane;
        const d0 = r0 - lane, d1 = r1 - lane;
        m.T = Math.max(m.T, 2.6 * Math.max(d0, d1) / CRANE.travel + 1); m.f = clamp(1.6 / m.T, 0.15, 0.5);
        const k0 = d0 > 1.5 ? 0.36 : 0.25, k1 = d1 > 1.5 ? 0.36 : 0.25;
        m.also = (u) => lane + d0 * (1 - glide(u / k0, 0.4)) + d1 * glide((u - 1 + k1) / k1, 0.4);
        m.key = 'a'; m.end = r1; M.cur.push(m);
      } else
      for (const [key, vmax, ramp] of [['a', CRANE.slew, 1.5], ['r', CRANE.travel, 1.0], ['h', CRANE.hoist, 0.9]]) {
        if (s[key] == null) continue;
        const m = move(M[key], s[key], vmax * k, ramp * (s.slow ? 0.5 : 1), s.slow ? 0.8 : 1.0);
        if (m) { m.key = key; M.cur.push(m); }
      }
      // Axes moving together arrive together.
      const T = Math.max(0, ...M.cur.map((m) => m.T));
      for (const m of M.cur) { m.f = clamp((m.f * m.T) / T, 0.15, 0.5); m.T = T; }
    }
    let done = true;
    for (const m of M.cur) { M[m.key] = run(m, dt); if (m.also) M.r = m.t >= m.T ? m.end : m.also(m.t / m.T); if (m.t < m.T) done = false; }
    if (done) M.cur = null;
  }

  // ---------- the repair gantry ----------

  const GANTRY = { hang: 1.47, under: 2.45, up: -0.9, pass: -1.4, park: { z: 4.6, x: -2.8 }, x0: -3.2, x1: 2.7, z: 5.0, floor: 1.9 };

  function gantry(m) {
    const u = m.userData;
    // Where js/fp/works.js drew it, which is how a site hands it over.
    return { kind: 'gantry', y: u.y, z: axis(clamp(m.position.z, -5.2, 5.2), 1.8, 0.9), x: axis(u.rate * 0.6, 1.5, 0.9), h: axis(-3.6, 1.5, 1.2),
      sw: swing(), job: null, held: 0, look: 0, phase: 'rest', wait: 0, n: 0, clear: 0, fresh: true };
  }

  /** The vehicle this yard is repairing, and how high anything under the gantry stands. */
  function survey(M, game, b, v, units) {
    const def = D.config && D.config.buildings && D.config.buildings.repairYard, range = (def && def.repair && def.repair.range) || 2;
    const o = v.obj.position, list = game.units || [];
    let best = null, bs = -1e9, clear = 0;
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      const dx = Math.max(b.tileX - u.x, 0, u.x - b.tileX - b.tileW), dz = Math.max(b.tileY - u.y, 0, u.y - b.tileY - b.tileH), d = Math.max(dx, dz);
      if (d > range + 1e-6) continue;
      const w = units && units.get(u.id), info = w && w.info;
      const x = w ? w.obj.position.x - o.x : u.x * 10 - o.x, z = w ? w.obj.position.z - o.z : u.y * 10 - o.z;
      const hl = (info ? info.len || 6 : 9) / 2 + 0.6, hw = (info && info.half ? info.half : 2.2) + 0.6;
      const f = w && w.hull != null ? w.hull : u.facing || 0, c = Math.abs(Math.cos(f)), s = Math.abs(Math.sin(f));
      const ex = c * hl + s * hw + 1.6, ez = s * hl + c * hw;
      if (x + ex > GANTRY.x0 && x - ex < GANTRY.x1 && Math.abs(z) - ez < GANTRY.z) {
        const top = info ? Math.max(info.height || 3, info.staff ? info.staff[1] + 0.6 : 0, info.eye ? info.eye[1] : 0) : 4.5;
        clear = Math.max(clear, (w ? w.obj.position.y - o.y : 0.3) + top + 0.5);
      }
      if (u.owner !== b.owner || !(u.hp > 0)) continue;
      const udef = D.config && D.config.units && D.config.units[u.type];
      if (udef && udef.kind !== 'vehicle') continue;
      // Clients of a shared game are not told; a hurt vehicle in reach stands in.
      const on = u._repairing !== undefined ? u._repairing : u.hp < u.hpMax;
      if (!on) continue;
      const sc = (M.job && M.job.id === u.id ? 10 : 0) + (1 - u.hp / u.hpMax) - d * 0.1;
      if (sc > bs) { bs = sc; best = { id: u.id, x, z }; }
    }
    M.clear = clear;
    return best;
  }

  function tend(M, dt, k) {
    const low = Math.min(GANTRY.up, Math.max(GANTRY.floor, M.clear) + GANTRY.under - M.y);
    const go = (x, z) => { M.x.to = clamp(x, GANTRY.x0, GANTRY.x1); M.z.to = clamp(z, -GANTRY.z, GANTRY.z); };
    const safe = Math.min(GANTRY.up, Math.max(GANTRY.pass, low)); // travelling height
    if (M.h.to < low) M.h.to = low;
    if (M.job) {
      if (M.phase === 'rest' || M.phase === 'home') { M.phase = 'lift'; M.n = 0; M.wait = 0; }
    } else if (M.phase !== 'rest' && M.phase !== 'home' && M.phase !== 'raise') { M.phase = 'raise'; M.wait = 0; }
    if (M.wait > 0) M.wait -= dt * k;
    else switch (M.phase) {
      case 'lift':
        M.h.to = safe;
        if (M.h.x >= safe - 0.05) {
          // Work along the length of the vehicle, a spot at a time.
          const [ox, oz] = [[0, 0], [1.5, -1.8], [-1.5, 1.6], [1.3, 1.8], [-1.4, -1.6]][M.n++ % 5];
          const cx = clamp(M.job.x, GANTRY.x0 + 1.5, GANTRY.x1 - 1.5), cz = clamp(M.job.z, -GANTRY.z + 1.8, GANTRY.z - 1.8);
          go(cx + ox, cz + oz); M.phase = 'go';
        }
        break;
      case 'go': if (there(M.x) && there(M.z)) { M.phase = 'lower'; M.wait = 0.4; } break;
      case 'lower': M.h.to = low; if (there(M.h)) { M.phase = 'lift'; M.wait = 1.2; } break;
      case 'raise': M.h.to = GANTRY.up; if (there(M.h)) { M.phase = 'home'; M.wait = 0.8; go(GANTRY.park.x, GANTRY.park.z); } break;
      case 'home': if (there(M.x) && there(M.z)) M.phase = 'rest'; break;
      default: break;
    }
    follow(M.x, dt, k); follow(M.z, dt, k); follow(M.h, dt, k);
  }

  // ---------- spinners ----------

  const SPIN = { radar: { rate: 0.75, up: 4, down: 5 }, windtrap: { rate: 2.6, up: 4, down: 7 }, fan: { rate: 0, up: 2.5, down: 5 } };

  /** Motors take up speed gently; without power the mass coasts down. */
  function spinTo(M, want, dt) {
    if (want > M.w) return Math.min(want, M.w + (M.rate / M.K.up) * dt * (0.35 + 0.65 * smooth(0, 0.3, (want - M.w) / M.rate)));
    return Math.max(want, M.w - (M.rate / M.K.down) * dt * (0.4 + 0.9 * (M.w / M.rate)));
  }

  // ---------- per building ----------

  function powered(game, b) {
    const p = game.power && game.power[b.owner];
    return !p || p.ratio >= 0.5;
  }

  function open(game, b, v, t) {
    const movers = v.parts.movers, on = powered(game, b);
    if (v.handed) for (const H of v.handed) { H.c.rotation.y = H.r1; H.c.position.z = H.z1; }
    const S = { b, v, home: v.obj.parent, away: false, t, drive: on ? 1 : 0, clock: (b.id * 3.1) % 50, list: [], old: movers.map((m) => [m.rotation.y, m.position.z]), mine: movers.map(() => [0, 0]), on };
    for (const m of movers) {
      const u = m.userData;
      let M;
      if (u.kind === 'sway' && b.type === 'constructionYard' && b.tileW === 2 && b.tileH === 2) M = crane(b, u);
      else if (u.kind === 'slide' && b.type === 'repairYard') { M = gantry(m); if (!v.handed) { M.z.x = M.z.to = GANTRY.park.z; M.x.x = M.x.to = GANTRY.park.x; M.h.x = M.h.to = GANTRY.up; } }
      else if (u.kind === 'spin') {
        const K = SPIN[b.type] || SPIN.fan, rate = K.rate || u.rate * 0.9;
        // Handed over turning by its site, or found turning: carry on from there.
        M = v.handed ? { kind: 'spin', K, rate, a: m.rotation.y % TAU, w: on ? u.rate : 0 } : { kind: 'spin', K, rate, a: (t * rate + u.ph) % TAU, w: on ? rate : 0 };
      } else return null;
      M.m = m;
      S.list.push(M);
    }
    v.obj.addEventListener('added', () => lend(S, v.obj.parent !== S.home));
    return S;
  }

  /** Another view borrowing the model sees the old motion. */
  function lend(S, away) {
    if (away === S.away || api.off || S.v.machine !== S) return;
    S.away = away;
    const ms = S.v.parts.movers;
    if (away) {
      ms.forEach((m, i) => { S.mine[i][0] = m.rotation.y; S.mine[i][1] = m.position.z; m.rotation.y = S.old[i][0]; m.position.z = S.old[i][1]; });
      if (S.on) D.FPModels.animate(S.v.parts, S.t + S.b.id * 1.7);
      ms.forEach((m, i) => { S.old[i][0] = m.rotation.y; S.old[i][1] = m.position.z; });
    } else ms.forEach((m, i) => { m.rotation.y = S.mine[i][0]; m.position.z = S.mine[i][1]; });
  }

  /** How freely a hurt machine still runs: slower, and surging gently as it labours. */
  function labour(hurt, clock, ph) {
    const k = smooth(0.45, 0.85, hurt);
    if (k <= 0) return 1;
    const surge = 0.5 + 0.5 * Math.sin(clock * 0.9 + ph) * Math.sin(clock * 0.37 + ph * 2);
    return 1 - k * (0.3 + 0.35 * surge);
  }

  function hang(R, y0, len, sx, sz) {
    R.swing.position.y = y0;
    R.ropes.scale.y = Math.max(0.05, len);
    R.hook.position.y = -len;
    const L = Math.max(1, len);
    R.swing.rotation.set(-sz / L, 0, sx / L);
  }

  function pose(S, R) {
    for (const M of S.list) {
      if (M.kind === 'crane') {
        M.m.rotation.y = M.a;
        if (!R) continue;
        const c = Math.cos(M.a), s = Math.sin(M.a), top = M.at.y + CRANE.hang, len = top - (M.h + CRANE.hook);
        R.trolley.position.x = -M.r;
        // Swing from the model's frame into the jib's.
        hang(R, CRANE.hang, len + 0.05, M.sw.x * c - M.sw.z * s, M.sw.x * s + M.sw.z * c);
        for (let i = 0; i < R.loads.length; i++) {
          const g = R.loads[i];
          if (i === M.held) {
            if (g.parent !== R.hook) R.hook.add(g);
            g.position.set(0, -(CRANE.hook + CRANE.sling) + 0.05, 0); g.rotation.y = 0;
          } else {
            if (g.parent !== R.root) R.root.add(g);
            const p = M.spots[M.loads[i]], d = p.a - M.a;
            g.position.set(-p.r * Math.cos(d), p.floor - M.at.y, p.r * Math.sin(d)); g.rotation.y = d;
          }
        }
      } else if (M.kind === 'gantry') {
        M.m.position.z = M.z.x;
        if (!R) continue;
        R.trolley.position.x = M.x.x;
        hang(R, GANTRY.hang, GANTRY.hang - M.h.x - 0.2, M.sw.x, M.sw.z);
        R.hook.position.y -= 0.2;
      } else M.m.rotation.y = M.a;
    }
  }

  const api = {
    stats, off: false, CRANE, GANTRY, glide, move,
    has: (type) => type === 'constructionYard' || type === 'repairYard' || type === 'radar',
    rig, attach,
    // Lent to js/fp/airmachinery.js.
    kit: { SPIN, run, axis, follow, there, swing, sway, spotOf, crane, travel, deliver, plan, work, gantry, survey, tend, powered, labour, pose, spinTo, craneTrolley, craneHook, craneLoad, spreader, use: (three) => { THREE = three; } },

    /** Work the machinery of a finished building for one frame of the tank view. False leaves it to D.FPModels.animate. */
    sync(game, b, v, dt, t, units) {
      if (api.off) return false;
      if (b.buildProgress < 1) {
        // Remember where the site leaves its machinery, to carry on from there.
        const A = v.site && v.site.ground;
        if (A && A.on && A.movers) v.handed = A.movers;
        return false;
      }
      let S = v.machine;
      if (S === undefined) S = v.machine = open(game, b, v, t);
      if (!S) return false;
      if (S.away) return true;
      dt = clamp(dt || 0, 0, 0.1);
      S.t = t; S.b = b; S.on = powered(game, b);
      S.clock += dt;
      const hurt = b.hpMax > 0 ? clamp(1 - b.hp / b.hpMax, 0, 1) : 0;
      const R = v.dress && v.dress.rig;
      for (const M of S.list) {
        const k = labour(hurt, S.clock, M.m.userData.ph + b.id);
        if (M.kind === 'spin') {
          const want = S.on ? M.rate * k : 0;
          // Motors take up speed gently; without power the mass coasts down.
          M.w = spinTo(M, want, dt);
          M.a = (M.a + M.w * dt) % TAU;
          continue;
        }
        S.drive = toward(S.drive, S.on ? 1 : 0, dt / (S.on ? 1.5 : 1.0));
        const drive = S.drive * S.drive * (3 - 2 * S.drive) * k;
        if (M.kind === 'crane') {
          if ((M.look -= dt) <= 0) {
            M.look = 1;
            M.busy = false;
            for (const q of game.buildings || []) if (q.owner === b.owner && q.buildProgress < 1) { M.busy = true; break; }
            if (M.busy && M.wait > 1) M.wait = 1;
          }
          work(M, dt * drive);
          const p = M.spots[M.here], above = M.h - CRANE.sling - p.floor;
          const hold = Math.abs(M.a - p.a) < 1e-3 && Math.abs(M.r - p.r) < 1e-3 ? 1 - smooth(0.3, 2.5, above) : 0;
          sway(M.sw, -M.r * Math.cos(M.a), M.r * Math.sin(M.a), M.at.y + CRANE.hang - M.h + 1, dt, hold, 0.3);
        } else {
          if ((M.look -= dt) <= 0) {
            M.look = 0.25;
            const job = S.on ? survey(M, game, b, v, units) : null;
            if (job) { M.job = job; M.held = 1.5; } else if ((M.held -= 0.25) <= 0) M.job = null;
          }
          if (M.fresh) {
            M.fresh = false;
            // One just handed over by its site drives home.
            if (!M.job && v.handed) M.phase = 'raise';
          }
          tend(M, dt, drive);
          sway(M.sw, M.x.x, M.z.x, GANTRY.hang - M.h.x, dt, 0, 0.18);
        }
      }
      pose(S, R);
      return true;
    },

    /** Old motion and shapes, or the new, for comparison. */
    toggle(views, on) {
      api.off = !on;
      for (const v of views.values()) {
        const S = v.machine, R = v.dress && v.dress.rig;
        if (R) R.show(on);
        if (!S) continue;
        v.parts.movers.forEach((m, i) => {
          if (on) { m.rotation.y = S.mine[i][0]; m.position.z = S.mine[i][1]; } else { S.mine[i][0] = m.rotation.y; S.mine[i][1] = m.position.z; }
        });
      }
    },
  };
  D.FPMachinery = api;
})(typeof window !== 'undefined' ? window : globalThis);
