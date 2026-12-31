/* global Dune2 */
/**
 * Anti-tank rifle rounds striking, seen from the ornithopter.
 *
 * The trooper's Tankgewehr fires a solid steel slug. It used to burst in the ground
 * with a fireball and a radial cloud nearly as large as a shell's, and on armour with
 * lobes of fire and black soot.
 *
 * Here the slug drives into the ground and kicks up one narrow spout of earth that
 * leans the way it flew, sprays grit ahead of it and lets it fall back. Each strike
 * takes another course: a tall spout, a low skid, a fork or a double kick. Sand and
 * spice throw full fans, gravel throws stones, bare rock sparks, chips and turns the
 * slug aside. On armour it bites in a brief amber spark and a fan of sparks, glances
 * off or skids along the plate, and knocks dust off the hull.
 *
 * Drawn through the cards of js/fp/airburst.js and js/fp/airguns.js. The older burst
 * runs on unseen, so that every other effect falls as before and the inset keeps its
 * own. Off with D.AirSlug.off = true or ?airslug=0. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, LENS = 1 / Math.tan((35 * Math.PI) / 180);
  let dice = 7268;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const mixc = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const fin = (v) => Number.isFinite(v);
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const along = (v, k, t) => (v * (1 - Math.exp(-k * t))) / k;

  const EARTH = 0, CLOD = 1, SHADE = 2, SPARK = 0, JET = 1, STAR = 2, HALO = 4;
  const MAX = 260, GUNS = 320, SLUG = 0.55, GRAV = 11;
  const T = { reach: 5.3, body: 1.3, alpha: 1.9, life: 1.75, tone: 0.6, dark: 0.38, blow: 0.6, shade: 0.38,
    flash: 0.62, sparks: 36, spark: 0.09, hull: 1.2, hullA: 1.25, hullLife: 1.25 };
  const BEDS = {
    sand: { up: 1, out: 1, a: 1, tint: [1, 0.96, 0.9], dark: 1, clods: 0, sparks: 0, skip: 0.15 },
    spice: { up: 0.95, out: 1, a: 0.95, tint: [1.05, 0.74, 0.58], dark: 0.95, clods: 0, sparks: 0, skip: 0.15 },
    soil: { up: 0.95, out: 0.95, a: 1, tint: [0.85, 0.76, 0.68], dark: 0.85, clods: 6, sparks: 0, skip: 0.2 },
    pebbles: { up: 0.8, out: 1.15, a: 0.9, tint: [0.95, 0.93, 0.92], dark: 0.95, clods: 10, sparks: 10, skip: 0.5 },
    bedrock: { up: 0.62, out: 1.2, a: 0.9, tint: [0.85, 0.87, 0.95], dark: 1.3, clods: 14, sparks: 22, skip: 0.85, hard: true },
  };
  BEDS.paved = BEDS.bedrock;
  const COURSES = ['spout', 'skid', 'fork', 'double'];
  const PLATES = ['bite', 'glance', 'skid'];
  const stats = { ground: 0, armor: 0, skips: 0, refused: 0, prepared: 0, meshes: 0, cards: 0, sparks: 0, courses: {}, beds: {} };
  const live = new Set();
  let last = null, lastCourse = -1, lastPlate = -1, pool = [], bag = [];
  const world = () => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null);
  const next = (was, n) => (was < 0 ? Math.floor(rand() * n) : (was + 1 + Math.floor(rand() * (n - 1))) % n);
  // Every course once in four strikes, never the same twice running.
  function deal() {
    if (!bag.length) {
      bag = [0, 1, 2, 3];
      for (let i = 3; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
      if (bag[3] === lastCourse) { bag[3] = bag[0]; bag[0] = lastCourse; }
    }
    return (lastCourse = bag.pop());
  }

  function card() { return pool.pop() || { airBurst: true, airSlug: true, fuel: true, aloft: true, key: 0 }; }
  function reset(p, kind, H) {
    p.kind = kind; p.H = H; p.age = 0; p.life = 1;
    p.x0 = H.x; p.y0 = H.y; p.z0 = H.z; p.vx = 0; p.vy = 0; p.vz = 0; p.k = 5; p.vt = 0;
    p.ax = 0; p.ay = 1; p.az = 0; p.w0 = 0.5; p.w1 = 1; p.l0 = 1.3; p.l1 = 1.1; p.grow = 7;
    p.A = 1; p.fin = 0.05; p.hold = 0.3; p.blow = 0.5; p.st0 = 0.5; p.wear0 = 0.25; p.wearT = 1.2; p.colT = 0.8;
    p.flat = 1; p.pull = 0.6; p.front = 0; p.ox = 0; p.oy = 0; p.oz = 0; p.ground = H.g; p.wander = 0.15;
    p.seed = rand(); p.cell = Math.floor(rand() * 16); p.turn = rand() * TAU;
    p.frame = (rand() < 0.5 ? 0 : 32) + 16 + Math.floor(rand() * 10);
    p.glow = p.wear = p.streak = p.t = 0; p.follow = 0; p.floor = H.g;
    p.r = p.g = p.b = p.a = 0; p.x = p.y = p.z = 0; p.L = p.W = 1; p.dx = p.dz = 0;
    return p;
  }

  /** host: { burst, guns, rounds, smoke, wind, budget, dust, groundAt, sunDir, sun, shown(), lights, bits, bitAt, scorches } */
  function make(host, rehearsal) {
    const list = [], recent = [], shots = [], oldGuns = [], lamps = [], marks = [], bits = [];
    const burst = host.burst, guns = host.guns, wind = host.wind || { x: 0, z: 0 };
    const hidden = new WeakSet();
    let cam = { x: 0, y: 0, z: 0 }, zoom = 1, clock = 0, ticked = 0, drawn = 0, mine = 0, hid = 0, took = 0, insetOn = false, out = null;
    const was = { burst: burst.burst, update: burst.update, clear: burst.clear, hit: guns.hit, aim: guns.aim, gUpdate: guns.update, gClear: guns.clear };
    const busy = Object.getOwnPropertyDescriptor(burst, 'busy');

    const add = (kind, H, o) => { const p = Object.assign(reset(card(), kind, H), o); list.push(p); return p; };
    function gun(kind, x, y, z, o) {
      if (mine >= GUNS || guns.list.length > 1800) return null;
      mine++;
      const p = Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 0, f1: 0, pull: 1.5, cover: 0.55, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0, airSlug: true }, o);
      guns.list.push(p);
      return p;
    }
    const spark = (at, d, sp, life, w, g, k, plate) => gun(SPARK, at[0], at[1], at[2], { vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, s0: w, s1: w * 0.6,
      l0: rr(0.02, 0.045), life, gain: k * rr(0.75, 1.15), heat: rr(0.85, 1.05), cool: 0.55, drag: rr(1.2, 2.4), grav: GRAV, g, hold: 0.6, pull: 2.2, cover: 0.85, plate });
    const ricochet = (at, d, g, k, plate) => {
      if (!rehearsal) stats.skips++;
      return gun(SPARK, at[0], at[1], at[2], { vx: d[0] * 42, vy: d[1] * 42, vz: d[2] * 42, s0: 0.13, s1: 0.08, l0: 0.07, life: rr(0.4, 0.6), gain: 1.15 * k,
        heat: 0.95, cool: 0.55, drag: 0.5, grav: 8, g, hold: 0.65, pull: 2.2, cover: 0.85, plate });
    };
    const groundAt = (x, z, g) => { const v = host.groundAt ? host.groundAt(x, z, g) : g; return fin(v) && Math.abs(v - g) < 5 ? v : g; };
    const count = (c) => { if (!rehearsal) stats.courses[c] = (stats.courses[c] || 0) + 1; };

    function room(x, z, y) {
      let near = 0;
      for (let i = recent.length - 1; i >= 0; i--) {
        const o = recent[i], age = clock - o.at;
        if (age > 2) { recent.splice(i, 1); continue; }
        near += (1 - smooth(4, 12, Math.hypot(o.x - x, o.z - z))) * (1 - smooth(0.8, 2, age));
      }
      recent.push({ x, z, at: clock });
      if (recent.length > 40) recent.shift();
      const W = rehearsal ? null : world(), e = W && W.camera && W.camera.projectionMatrix && W.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / LENS) : 1;
      const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z) / zoom, bud = host.budget ? host.budget() : 1;
      const r = 1 / (1 + 0.25 * Math.max(0, near - 1.5));
      const share = Math.max(0.35, mix(1, 0.4, smooth(50, 170, list.length)) * mix(1, 0.65, smooth(140, 320, dist)) * (0.7 + 0.3 * bud));
      return { dist, room: r, share, far: 1.05 + 0.45 * smooth(25, 110, dist) };
    }

    function colours(kind) {
      const B = BEDS[kind] || BEDS.sand, base = host.dust || [0.75, 0.52, 0.32];
      const grey = host.sun ? 1 - smooth(0.42, 0.64, host.sun.x) : 0;
      const dust = [0, 1, 2].map((i) => base[i] * B.tint[i] * T.tone * mix(1, 0.95, grey));
      const earth = dust.map((v, i) => v * T.dark * B.dark * [1, 0.96, 0.93][i]);
      return { B, dust, earth };
    }

    // ---------- in the ground ----------
    function kick(H, x, g, z, fx, fz, lean, reach, side, s, share, c, wait, n) {
      const B = c.B, sx = -fz, sz = fx, k = 8;
      const u = unit(fx * lean + sx * side, B.up, fz * lean + sz * side);
      const life = T.life * rr(0.85, 1.15) * (0.8 + 0.2 * share), tone = rr(0.92, 1.1);
      const head = mulc(mixc(c.earth, c.dust, 0.32), tone), foot = mulc(c.earth, tone * 0.95), end = mulc(c.dust, tone);
      const W = T.body * s * Math.min(1.25, 1 / Math.sqrt(share));
      const links = Math.max(3, Math.round(n * share));
      // The spout, narrow at the hole and opening toward its head.
      for (let j = 0; j < links; j++) {
        const f = 0.12 + 0.88 * (j / (links - 1)), v = reach * k * f, spread = rnd(0.1) * f;
        const ux = u[0] + sx * spread, uz = u[2] + sz * spread;
        add(EARTH, H, { x0: x + ux * 0.2, y0: g + 0.3, z0: z + uz * 0.2, vx: ux * v, vy: u[1] * v, vz: uz * v, k, vt: -mix(0.3, 1.7, f),
          ax: u[0], ay: u[1], az: u[2], w0: W * (0.28 + 0.15 * f), w1: W * (0.5 + 0.5 * f) * rr(0.88, 1.12), l0: 2.1 - 0.5 * f, l1: 1.3, grow: 9,
          age: 0.015 - wait - f * 0.015, life: life * rr(0.85, 1.1), A: T.alpha * B.a * (1.05 - 0.2 * f), fin: 0.05, hold: 0.32, st0: 0.9, wear0: 0.2, wearT: 1.5,
          c0: mixc(foot, head, f), c1: mixc(mixc(foot, end, 0.55), end, f * 0.9), colT: 1.5, ox: u[0] * 0.8, oy: mix(-0.4, 0.8, f), oz: u[2] * 0.8,
          blow: 0.3 + 0.6 * f, pull: 0.7, wander: 0.1 + 0.2 * f, ground: g - 0.1, floor: g, follow: 0.6 * f });
      }
      // Fingers of grit ahead of it, which arc over and fall back.
      for (let i = 0, m = Math.max(2, Math.round(5 * share)); i < m; i++) {
        const sd = ((i + 0.5) / m - 0.5) * 0.95 + rnd(0.12), fw = rnd(0.25) + 0.1;
        const d = unit(u[0] + sx * sd + fx * fw, u[1] + rnd(0.2) + 0.05, u[2] + sz * sd + fz * fw);
        const kk = rr(2.6, 3.4), v = reach * kk * rr(0.9, 1.2);
        add(EARTH, H, { x0: x, y0: g + 0.3, z0: z, vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, k: kk, vt: -rr(2.5, 3.5),
          ax: d[0], ay: d[1], az: d[2], w0: W * 0.22, w1: W * rr(0.38, 0.52), l0: rr(2.8, 3.6), l1: 1.9, grow: 9,
          age: 0.01 - wait - rand() * 0.03, life: rr(0.85, 1.15), A: T.alpha * 0.95 * B.a, fin: 0.05, hold: 0.4, st0: 0.95, wear0: 0.15, wearT: 1.2,
          c0: mulc(foot, rr(0.85, 1.15)), c1: mixc(foot, end, 0.4), colT: 1.2, ox: d[0], oy: 0.4, oz: d[2], blow: 0.2, pull: 0.8, front: 0.5, wander: 0.05, ground: g, floor: g, follow: 1 });
      }
      // A paler lip of fine dust on the side toward the sun.
      const sd = host.sunDir, sl = sd ? Math.hypot(sd.x, sd.z) || 1 : 1, lx = sd ? sd.x / sl : 0, lz = sd ? sd.z / sl : 0;
      if (share > 0.75) {
        const v = reach * k * 0.8;
        add(EARTH, H, { x0: x + lx * W * 0.3, y0: g + 0.4 + W * 0.15, z0: z + lz * W * 0.3, vx: u[0] * v, vy: u[1] * v, vz: u[2] * v, k, vt: -0.5,
          ax: u[0], ay: u[1], az: u[2], w0: W * 0.3, w1: W * 0.7, l0: 2.2, l1: 1.6, grow: 7, age: -wait - 0.04, life: life * 1.05,
          A: 0.6 * B.a, fin: 0.15, hold: 0.2, st0: 0.7, wear0: 0.55, wearT: 1.3, c0: mulc(end, 0.85), c1: mulc(end, 0.95), colT: 1,
          ox: lx * 0.6, oy: 0.5, oz: lz * 0.6, blow: 0.9, pull: 0.9, front: 0.3, wander: 0.25, ground: g - 0.1, floor: g });
      }
      return u;
    }

    function ground(x, g, z, fx, fz, soft) {
      if (list.length > MAX - 42) { stats.refused++; return false; }
      const kind = burst.bedAt ? burst.bedAt(x, z) : 'sand', c = colours(kind), B = c.B;
      const R = room(x, z, g), s = R.far * rr(0.85, 1.15) * (soft ? 0.85 : 1), share = R.share;
      const H = { x, y: g, g, z, room: R.room * (soft ? 0.85 : 1) };
      const course = COURSES[deal()];
      const reach = T.reach * s, side = rand() < 0.5 ? -1 : 1, sx = -fz, sz = fx;
      const W = T.body * s;
      let run = 1;
      if (course === 'spout') {
        kick(H, x, g, z, fx, fz, rr(0.45, 0.6), reach * 1.05, rnd(0.12), s, share, c, 0, 6);
        kick(H, x, g, z, fx, fz, rr(1.1, 1.4), reach * 0.55, side * 0.3, s * 0.65, share * 0.6, c, 0.02, 3);
        run = 0.7;
      } else if (course === 'skid') {
        kick(H, x, g, z, fx, fz, rr(2.2, 3), reach * 1.2, rnd(0.1), s * 0.85, share, c, 0, 6);
        kick(H, x, g, z, fx, fz, rr(1.4, 1.8), reach * 0.7, -side * 0.5, s * 0.65, share * 0.6, c, 0.02, 3);
        run = 1.5;
      } else if (course === 'fork') {
        kick(H, x, g, z, fx, fz, rr(0.8, 1.0), reach * 1.05, side * rr(0.55, 0.8), s * 0.9, share, c, 0, 5);
        kick(H, x, g, z, fx, fz, rr(0.6, 0.8), reach * 0.8, -side * rr(0.7, 1.0), s * 0.75, share * 0.8, c, 0.02, 4);
      } else {
        kick(H, x, g, z, fx, fz, rr(0.8, 1.0), reach * 0.9, rnd(0.15), s * 0.9, share * 0.9, c, 0, 5);
        const on = rr(3.6, 4.4) * s, x2 = x + fx * on + sx * side * 0.8, z2 = z + fz * on + sz * side * 0.8;
        kick(H, x2, groundAt(x2, z2, g), z2, fx, fz, rr(0.7, 0.9), reach * 0.65, side * 0.25, s * 0.7, share * 0.8, c, 0.07, 4);
        run = 1.4;
      }
      // Dust running on low along the line of fire.
      for (let i = 0, m = Math.max(2, Math.round(3 * share)); i < m; i++) {
        const f = (i + 0.6) / m, sd = rnd(0.5), d = unit(fx + sx * sd, 0, fz + sz * sd), v = 3 * reach * 0.65 * f * run * B.out;
        const g2 = groundAt(x + d[0] * v / 3, z + d[2] * v / 3, g);
        add(EARTH, H, { x0: x, y0: g + 0.4, z0: z, vx: d[0] * v, vy: (g2 - g) * 2.5 + 0.8, vz: d[2] * v, k: 3, vt: 0.02,
          ax: d[0], ay: 0.05, az: d[2], w0: W * 0.45, w1: W * rr(0.85, 1.1), l0: 2.2, l1: 1.7, grow: 5, flat: 0.65,
          age: -0.04 - f * 0.06, life: T.life * rr(0.9, 1.15), A: 0.85 * B.a, fin: 0.1, hold: 0.25, st0: 0.5, wear0: 0.45, wearT: 1.5,
          c0: mixc(c.earth, c.dust, 0.45), c1: c.dust, colT: 1, ox: d[0] * 0.5, oy: 0.1, oz: d[2] * 0.5, blow: 0.7, pull: 0.8, wander: 0.2, ground: Math.min(g, g2) - 0.3, floor: g });
      }
      // Where the spout comes down again, a low puff.
      if (share > 0.5) {
        const on = reach * 0.6 * run, x2 = x + fx * on, z2 = z + fz * on, g2 = groundAt(x2, z2, g);
        add(EARTH, H, { x0: x2, y0: g2 + 0.4, z0: z2, vx: fx * 1.5, vy: 0.4, vz: fz * 1.5, k: 2, vt: 0.1, ax: fx, ay: 0, az: fz,
          w0: W * 0.6, w1: W * 1.4, l0: 1.5, l1: 1.4, grow: 3, flat: 0.7, age: -0.5, life: 1.3, A: 0.6 * B.a, fin: 0.3, hold: 0.2, st0: 0.2, wear0: 0.6, wearT: 1.2,
          c0: mixc(c.earth, c.dust, 0.75), c1: c.dust, colT: 1, ox: 0, oy: 0.2, oz: 0, blow: 1, pull: 0.8, wander: 0.2, ground: g2 - 0.3, floor: g2 });
      }
      // Stones and chips.
      for (let i = 0, m = Math.round(B.clods * share); i < m; i++) {
        const d = unit(fx * rr(0.4, 1.1) + sx * rnd(0.6), rr(0.5, 1), fz * rr(0.4, 1.1) + sz * rnd(0.6)), sp = rr(7, 13), w = rr(0.08, 0.16) * s;
        const col = B.hard ? mulc([0.24, 0.22, 0.2], rr(0.7, 1.3)) : mulc(c.earth, rr(0.7, 1.2));
        add(CLOD, H, { x0: x, y0: g + 0.4, z0: z, vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, k: 0.3, vt: -GRAV / 0.3, w0: w, w1: w, age: -rr(0, 0.04),
          life: 1.6, A: 0.9, fin: 0.04, c0: col, c1: col, blow: 0, pull: 0.4, wander: 0, front: 1 });
      }
      // Stone sparks and turns the slug aside.
      if (B.sparks) {
        const at = [x, g + 0.4, z], up = [0, 1, 0];
        gun(STAR, x, g + 0.5, z, { s0: 0.9 * s, s1: 1.2 * s, l0: 0, l1: 0, life: 0.09, gain: T.flash * 0.85, heat: 0.8, f0: 4 + Math.floor(rand() * 2), cover: 0.8, hold: 0.4 });
        for (let i = 0, m = Math.round(B.sparks * share); i < m; i++) {
          const d = unit(fx + sx * rnd(0.6), rr(0.15, 0.8), fz + sz * rnd(0.6));
          spark(at, d, rr(9, 24), rr(0.3, 0.65), T.spark * rr(0.8, 1.1), g, 1.4, up);
        }
        if (rand() < B.skip) ricochet(at, unit(fx + sx * rnd(0.5), rr(0.15, 0.5), fz + sz * rnd(0.5)), g, 1, up);
      }
      const sd = host.sunDir;
      if (sd && share > 0.6) {
        const sl = Math.hypot(sd.x, sd.z) || 1, ux = -sd.x / sl, uz = -sd.z / sl, off = Math.min(5, (reach * 0.4 * B.up / Math.max(0.3, sd.y)) * sl);
        const gs = groundAt(x + ux * off, z + uz * off, g);
        if (Math.abs(gs - g) < 2) add(SHADE, H, { x0: x + ux * off * 0.6 + fx, y0: Math.max(g, gs) + 0.3, z0: z + uz * off * 0.6 + fz, vx: ux * off * 1.2, vz: uz * off * 1.2, k: 4,
          ax: ux, ay: 0, az: uz, w0: 0.7 * s, w1: 1.6 * s, l0: 2, l1: 2, grow: 5, age: -0.03, life: T.life * 0.8, A: T.shade, fin: 0.15, hold: 0.25,
          c0: [0, 0, 0], c1: [0, 0, 0], ground: g - 20, pull: 1.5, front: -12, blow: 0.5, wander: 0 });
      }
      if (!rehearsal) { stats.ground++; stats.beds[kind] = (stats.beds[kind] || 0) + 1; }
      count(course);
      return true;
    }

    // ---------- on armour ----------
    function armor(h, fx, fz) {
      if (list.length > MAX - 14 || mine > GUNS - 50) { stats.refused++; return false; }
      const n = unit(h.nx, h.ny, h.nz), { x, y, z } = h, g = groundAt(x, z, y - 1.6);
      const R = room(x, z, y), s = R.far * (0.7 + 0.3 * (h.size || 1)), share = R.share;
      const H = { x, y, g, z, room: R.room };
      const dn = fx * n[0] + fz * n[2];
      let sl = [fx - n[0] * dn, -n[1] * dn, fz - n[2] * dn];
      const slide = Math.hypot(sl[0], sl[1], sl[2]);
      const tl = Math.hypot(n[0], n[2]), t0 = tl > 0.2 ? [-n[2] / tl, 0, n[0] / tl] : [1, 0, 0];
      const b0 = unit(t0[1] * n[2] - t0[2] * n[1], t0[2] * n[0] - t0[0] * n[2], t0[0] * n[1] - t0[1] * n[0]);
      if (b0[1] < 0) for (let i = 0; i < 3; i++) b0[i] = -b0[i];
      sl = slide > 0.15 ? unit(sl[0], sl[1], sl[2]) : t0;
      let ci = next(lastPlate, 3);
      if (slide > 0.6 && ci === 0) ci = lastPlate === 2 ? 1 : 2;
      lastPlate = ci;
      const course = PLATES[ci];
      const at = (f, u = 0, v = 0) => [x + n[0] * f + t0[0] * u + b0[0] * v, y + n[1] * f + b0[1] * v, z + n[2] * f + t0[2] * u + b0[2] * v];
      const dir = (f, u, v) => unit(n[0] * f + t0[0] * u + b0[0] * v, n[1] * f + b0[1] * v, n[2] * f + t0[2] * u + b0[2] * v);
      const off = (f, k, j) => {
        const d = [n[0] * f + sl[0] * k + t0[0] * rnd(j) + b0[0] * rnd(j), n[1] * f + sl[1] * k + b0[1] * rnd(j) + 0.25, n[2] * f + sl[2] * k + t0[2] * rnd(j) + b0[2] * rnd(j)];
        return unit(d[0], d[1], d[2]);
      };
      const a0 = rand() * TAU, p = at(0.45);
      gun(STAR, p[0], p[1], p[2], { s0: 0.9 * s, s1: 1.2 * s, l0: 0, l1: 0, life: 0.1, gain: T.flash, heat: 0.75, f0: 4 + Math.floor(rand() * 2), cover: 0.85, pull: 2.4, hold: 0.45 });
      if (share > 0.6) gun(HALO, p[0], p[1], p[2], { s0: 2.4 * s, s1: 2 * s, life: 0.12, gain: 0.07, pull: 2.4, hold: 0 });
      const nj = course === 'bite' ? 5 : 4;
      for (let i = 0; i < nj; i++) {
        const a = a0 + (i / nj) * TAU + rnd(0.45), d = course === 'bite' ? dir(0.5, Math.cos(a), Math.sin(a) * 0.8 + 0.25) : off(0.4, 1, 0.4);
        const L = rr(1.6, 2.8) * s * (course === 'skid' ? 1.3 : 1), q = at(0.35);
        gun(JET, q[0], q[1], q[2], { ax: d[0], ay: d[1], az: d[2], s0: L * 0.14, s1: L * 0.18, l0: L * 0.8, l1: L, life: rr(0.1, 0.16), gain: T.flash * 0.85, heat: 0.75,
          f0: Math.floor(rand() * 4), cover: 0.85, pull: 2.4, hold: 0.45 });
      }
      const fans = [a0, a0 + rr(1.5, 2.5), a0 + rr(3.5, 4.8)], far = 1 + 0.25 * smooth(30, 80, R.dist);
      for (let i = 0, m = Math.max(8, Math.round(T.sparks * share * (course === 'bite' ? 1 : 0.85))); i < m; i++) {
        const slow = i % 3 === 0, a = fans[i % 3] + rnd(0.35);
        const d = course === 'bite' ? dir(rr(0.25, 0.9), Math.cos(a), Math.sin(a) * 0.8 + 0.35) : off(course === 'glance' ? rr(0.4, 0.8) : rr(0.15, 0.4), 1, course === 'glance' ? 0.5 : 0.3);
        spark(at(0.5), d, slow ? rr(6, 11) : rr(14, 30), slow ? rr(0.6, 1.05) : rr(0.3, 0.65), T.spark * rr(0.85, 1.2), g, 1.3 * far, n);
      }
      if (course !== 'bite') for (let i = 0; i < 2; i++) ricochet(at(0.5), off(course === 'glance' ? 0.8 : 0.3, 1, 0.2), g, 1.3 * far, n);
      // Dust knocked off the plate, sliding down it.
      const c = colours('sand'), grey = [0.14, 0.13, 0.12], W = T.hull * s;
      const dust = mixc(c.dust, grey, 0.4), lead = mixc(c.earth, grey, 0.75);
      for (let i = 0, m = Math.max(3, Math.round(7 * share)); i < m; i++) {
        const a = fans[i % 3] + rnd(0.25), f = i / m;
        const d = course === 'bite' ? dir(rr(0.7, 1.1), Math.cos(a) * 0.7, Math.sin(a) * 0.5 + 0.4) : off(0.7, 0.9, 0.35);
        const q = at(0.7, Math.cos(a) * 0.3, 0.1), v = rr(8, 12) * s * (0.6 + 0.8 * f);
        add(EARTH, H, { x0: q[0], y0: q[1], z0: q[2], vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, k: 5, vt: -0.5,
          ax: d[0], ay: d[1], az: d[2], w0: W * 0.4, w1: W * rr(0.75, 1.0), l0: 2.1, l1: 1.4, grow: 8, age: 0.01 - f * 0.03, life: T.hullLife * rr(0.8, 1.15),
          A: T.hullA * (i ? 0.85 : 1.1), fin: 0.05, hold: 0.3, st0: 0.85, wear0: 0.3, wearT: 1.2, c0: i ? mixc(lead, dust, 0.15 + 0.4 * f) : lead, c1: dust, colT: 1.2,
          ox: d[0] * 0.7, oy: 0.5, oz: d[2] * 0.7, blow: 0.8, pull: 1.8, front: 1, wander: 0.15, ground: g, floor: g });
      }
      for (let i = 0, m = Math.round(6 * share); i < m; i++) {
        const d = off(0.8, 0.6, 0.7), sp = rr(5, 10), w = rr(0.07, 0.12) * s, col = mulc([0.12, 0.11, 0.1], rr(0.8, 1.4)), q = at(0.4);
        add(CLOD, H, { x0: q[0], y0: q[1], z0: q[2], vx: d[0] * sp, vy: d[1] * sp + 2, vz: d[2] * sp, k: 0.3, vt: -GRAV / 0.3, w0: w, w1: w, life: 1, A: 0.9, fin: 0.04,
          c0: col, c1: col, blow: 0, pull: 1, wander: 0, front: 1.5 });
      }
      if (!rehearsal) stats.armor++;
      count(course);
      return true;
    }

    function step(dt, eye, to) {
      cam = eye || cam;
      clock += dt;
      const W = rehearsal ? null : world(), e = W && W.camera && W.camera.projectionMatrix && W.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / LENS) : 1;
      let n = 0;
      drawn = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.age += dt;
        if (p.age >= p.life) { pool.push(p); continue; }
        if (p.age <= 0) { list[n++] = p; continue; }
        const age = p.age, t = age / p.life;
        const bl = p.blow * T.blow * (0.2 + 0.8 * smooth(0.1, 1.2, age)) * dt;
        p.dx += wind.x * bl; p.dz += wind.z * bl;
        const e1 = p.wander * smooth(0.3, 1.5, age), ph = p.seed * 40 + age * 0.8;
        p.x = p.x0 + along(p.vx, p.k, age) + p.dx + Math.sin(ph) * e1;
        p.y = p.y0 + along(p.vy - p.vt, p.k, age) + p.vt * age;
        p.z = p.z0 + along(p.vz, p.k, age) + p.dz + Math.cos(ph * 1.3) * e1;
        if (p.kind === CLOD && age > 0.12 && p.y < p.floor) { pool.push(p); continue; }
        list[n++] = p;
        const gr = 0.75 * (1 - Math.exp(-age * p.grow)) + 0.25 * t;
        p.W = mix(p.w0, p.w1, gr);
        const ct = smooth(0, p.colT, age);
        p.r = mix(p.c0[0], p.c1[0], ct); p.g = mix(p.c0[1], p.c1[1], ct); p.b = mix(p.c0[2], p.c1[2], ct);
        p.t = t;
        if (p.kind === CLOD) {
          const ex = Math.exp(-p.k * age), vx = p.vx * ex, vy = (p.vy - p.vt) * ex + p.vt, vz = p.vz * ex, sp = Math.hypot(vx, vy, vz) || 1;
          p.ax = vx / sp; p.ay = vy / sp; p.az = vz / sp;
          p.L = p.W + Math.min(0.25, sp * 0.015);
          p.a = p.A * smooth(0, p.fin, age) * smooth(0, 0.6, p.y - p.floor) * smooth(0, 0.25, p.life - age);
        } else {
          if (p.kind === EARTH && p.y < p.ground + 0.35) p.y = p.ground + 0.35;
          if (p.follow) {
            // The streak turns over with the falling grit.
            const ex = Math.exp(-p.k * age), vy = (p.vy - p.vt) * ex + p.vt, sp = Math.hypot(p.vx * ex, vy, p.vz * ex) || 1;
            const ty = vy / sp, k = Math.min(1, dt * 3 * p.follow) * smooth(0.1, 0.4, age);
            const ny = mix(p.ay, Math.min(p.ay, ty), k);
            const l = Math.hypot(p.ax, ny, p.az) || 1;
            p.ax /= l; p.ay = ny / l; p.az /= l;
          }
          p.L = p.W * mix(p.l0, p.l1, smooth(0.15, 1.1, age));
          p.a = Math.min(3, p.A * smooth(0, p.fin, age) * (1 - smooth(p.hold, 1, t))) * mix(1, p.H.room, 0.4 + 0.6 * smooth(0.1, 0.6, age));
          p.wear = clamp01(p.wear0 + (0.95 - p.wear0) * smooth(0.1, p.wearT, age));
          p.streak = p.st0 * (1 - 0.6 * smooth(0.2, 1.1, age));
        }
        if (!fin(p.x + p.y + p.z + p.a + p.L)) throw new Error('airslug: bad card');
        if (p.a < 0.006) continue;
        const d = Math.max(0.1, Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) - p.front);
        p.key = d * d;
        to.push(p); drawn++;
      }
      list.length = n;
      if (!rehearsal) stats.cards = Math.max(stats.cards, list.length);
    }

    // ---------- where each slug came from ----------
    function note(end, a, kind, hit) {
      if (kind !== 'rocket' || !end || !a || !fin(end.x + end.z + a.x + a.z)) return;
      shots.push({ end, a: { x: a.x, z: a.z }, soft: hit === 'soft', at: ticked });
      if (shots.length > 40) shots.shift();
    }
    function from(x, z) {
      let best = -1, bd = 12;
      for (let i = shots.length - 1; i >= 0; i--) {
        const q = shots[i], B = q.end.air && q.end.air.B, to = (B && B.to) || q.end;
        if (ticked - q.at > 3 || (B && B.trigW && B.trigW.clGone)) { shots.splice(i, 1); if (best > i) best--; continue; }
        const d = Math.min(Math.hypot(to.x - x, to.z - z), Math.hypot(q.end.x - x, q.end.z - z));
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0) { const a = rand() * TAU; return { fx: Math.cos(a), fz: Math.sin(a), soft: false }; }
      const q = shots.splice(best, 1)[0], B = q.end.air && q.end.air.B, a = (B && B.a) || q.a;
      const l = Math.hypot(x - a.x, z - a.z) || 1;
      return { fx: (x - a.x) / l, fz: (z - a.z) / l, soft: q.soft };
    }

    // ---------- the older burst, kept unseen ----------
    function hideGuns(n0) {
      const L = guns.list;
      for (let i = n0; i < L.length; i++) oldGuns.push(L[i]);
      L.length = n0;
      if (oldGuns.length > 600) oldGuns.splice(0, oldGuns.length - 600);
    }
    function ageOld(dt) {
      let k = 0;
      for (let i = 0; i < oldGuns.length; i++) {
        const p = oldGuns[i];
        p.age += dt;
        if (p.age >= p.life) continue;
        oldGuns[k++] = p;
        if (p.age < 0) continue;
        if (p.kind === 5) {
          const dr = Math.exp(-p.drag * dt);
          p.vx *= dr; p.vy = p.vy * dr + p.rise * dt; p.vz *= dr;
          p.x += (p.vx + wind.x * p.blow) * dt; p.y += p.vy * dt; p.z += (p.vz + wind.z * p.blow) * dt;
        } else if (p.drag || p.grav) {
          const dr = Math.exp(-p.drag * dt);
          p.vx *= dr; p.vy = p.vy * dr - p.grav * dt; p.vz *= dr;
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          if (p.y < p.g) { p.y = p.g; p.vy *= -0.3; p.vx *= 0.5; p.vz *= 0.5; }
        }
      }
      oldGuns.length = k;
    }

    function onBurst(x, g, z, s, eye) {
      if (s !== SLUG || !api.on()) return was.burst.call(burst, x, g, z, s, eye);
      const n0 = burst.list.length, g0 = guns.list.length;
      const ok = was.burst.call(burst, x, g, z, s, eye);
      if (!ok) return ok;
      try {
        if (eye) cam = eye;
        const f = from(x, z), H = burst.list[n0] && burst.list[n0].H;
        if (!H) return ok;
        hidden.add(H); hid++;
        hideGuns(g0);
        ground(x, g, z, f.fx, f.fz, f.soft);
        took++;
      } catch (e) { drop(e); }
      return ok;
    }
    function onHit(h, s, eye) {
      if (s !== SLUG || !api.on() || !h || !fin(h.x + h.y + h.z + h.nx + h.ny + h.nz) || !host.shown()) return was.hit.call(guns, h, s, eye);
      const g0 = guns.list.length;
      const r = was.hit.call(guns, h, s, eye);
      try {
        if (eye) cam = eye;
        const f = from(h.x, h.z);
        hideGuns(g0);
        armor(h, f.fx, f.fz);
        took++;
      } catch (e) { drop(e); }
      return r;
    }
    function onUpdate(dt, eye, to) {
      const n0 = to.length;
      const r = was.update.call(burst, dt, eye, to);
      out = to;
      if (!hid && !list.length) return r;
      try {
        if (!api.on()) { restore(); return r; }
        if (hid) {
          let k = n0;
          for (let i = n0; i < to.length; i++) if (!hidden.has(to[i].H)) to[k++] = to[i];
          to.length = k;
          if (!burst.list.length) hid = 0;
        }
        step(dt, eye, to);
      } catch (e) { drop(e); }
      return r;
    }
    function onGuns(dt, eye) {
      ticked += dt;
      if (mine || oldGuns.length) {
        try {
          if (!api.on()) restore();
          else {
            ageOld(dt);
            mine = 0;
            for (let i = 0; i < guns.list.length; i++) if (guns.list[i].airSlug) mine++;
            stats.sparks = Math.max(stats.sparks, mine);
          }
        } catch (e) { drop(e); }
      }
      return was.gUpdate.call(guns, dt, eye);
    }

    // ---------- the lamp, scorch and clods of the plain burst, kept for the inset ----------
    const lampWas = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let tail = null, scorchTail = null, scorchLife = 0, x0 = 0, z0 = 0;
    function before(p) {
      const L = host.lights;
      took = 0;
      for (let i = 0; i < L.length; i++) { lampWas[i * 3] = L[i].life; lampWas[i * 3 + 1] = L[i].l.position.x; lampWas[i * 3 + 2] = L[i].l.position.z; }
      tail = host.bits.length ? host.bits[host.bits.length - 1] : null;
      scorchTail = host.scorches.length ? host.scorches[host.scorches.length - 1] : null;
      scorchLife = scorchTail ? scorchTail.userData.life : 0;
      x0 = p.x; z0 = p.z;
    }
    function after(p, hit) {
      const B = p.air && p.air.B, deferred = !!(B && B.trigW) && (hit !== 'armor' || !!B.held);
      if (!took && !deferred) return;
      const L = host.lights;
      for (let i = 0; i < L.length; i++) {
        const o = L[i], q = o.l.position;
        if (o.life > 0 && o.life === o.max && !o.hold && (q.x !== lampWas[i * 3 + 1] || q.z !== lampWas[i * 3 + 2] || o.life !== lampWas[i * 3]) && Math.hypot(q.x - x0, q.z - z0) < 8) {
          let m = lamps.find((e) => e.o === o);
          if (!m) lamps.push((m = { o, laid: -1, plain: 0 }));
          Object.assign(m, { x: q.x, z: q.z, peak: o.peak, max: o.max, life: o.life, k: hit === 'armor' ? 0.35 : 0 });
        }
      }
      if (hit === 'armor') return;
      for (let i = host.bits.length - 1; i >= 0 && host.bits[i] !== tail; i--) { host.bits[i].airSlug = true; bits.push(host.bits[i]); }
      const m = host.scorches[host.scorches.length - 1];
      if (m && (m !== scorchTail || m.userData.life !== scorchLife) && m.userData.x === x0 && m.userData.z === z0) {
        m.airSlug = true; m.slugX = x0; m.slugZ = z0;
        m.material.visible = false;
        if (!marks.includes(m)) marks.push(m);
      }
    }
    function watch(fx) {
      const impact = fx.impact;
      fx.impact = function (p, kind, heavy, hit, on) {
        if (kind !== 'rocket' || !p || !api.on() || !host.shown()) return impact.apply(this, arguments);
        let ok = false;
        try { before(p); ok = true; } catch (e) { drop(e); }
        const r = impact.apply(this, arguments);
        if (ok && api.on()) try { after(p, hit); } catch (e) { drop(e); }
        return r;
      };
    }
    const owns = (m) => m.o.life > 0 && m.o.life <= m.life + 1e-6 && m.o.peak === m.peak && m.o.max === m.max && m.o.l.position.x === m.x && m.o.l.position.z === m.z && !m.o.hold && !(m.o.glow > 0);
    function lift() {
      for (const m of lamps) { if (m.laid >= 0 && m.o.l.intensity === m.laid) m.o.l.intensity = m.plain; m.laid = -1; }
    }
    function lay() {
      let k = 0;
      for (let i = 0; i < lamps.length; i++) {
        const m = lamps[i];
        if (!owns(m)) continue;
        m.life = m.o.life;
        m.plain = m.o.l.intensity;
        m.laid = m.o.l.intensity = m.plain * m.k;
        lamps[k++] = m;
      }
      lamps.length = k;
    }
    function show(on) {
      let k = 0;
      for (let i = 0; i < marks.length; i++) {
        const m = marks[i];
        if (m.userData.x !== m.slugX || m.userData.z !== m.slugZ) { m.airSlug = false; m.material.visible = true; continue; }
        m.material.visible = on;
        marks[k++] = m;
      }
      marks.length = k;
      if (bits.length) {
        for (let i = 0; i < host.bits.length; i++) if (host.bits[i].airSlug) host.bitAt(i, on);
        host.bitMesh.instanceMatrix.needsUpdate = true;
      }
    }
    function tend() {
      if (!lamps.length && !marks.length && !bits.length) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        lay();
        for (let i = marks.length - 1; i >= 0; i--) {
          const m = marks[i];
          if (m.userData.x !== m.slugX || m.userData.z !== m.slugZ) { m.airSlug = false; m.material.visible = true; marks.splice(i, 1); }
        }
        if (bits.length > 60) { let k = 0; for (const b of bits) if (b.life > 0) bits[k++] = b; bits.length = k; }
      } catch (e) { drop(e); }
    }
    function inset(on) {
      if (on) { if (lamps.length || marks.length || bits.length) { lift(); show(true); insetOn = true; } }
      else if (insetOn) { insetOn = false; lay(); show(false); }
    }

    function strip() {
      if (out) { let k = 0; for (let i = 0; i < out.length; i++) if (!out[i].airSlug) out[k++] = out[i]; out.length = k; }
      let k = 0;
      for (let i = 0; i < guns.list.length; i++) if (!guns.list[i].airSlug) guns.list[k++] = guns.list[i];
      guns.list.length = k;
      while (list.length) pool.push(list.pop());
      lift();
      show(true);
      for (const m of marks) m.airSlug = false;
      for (const b of bits) b.airSlug = false;
      recent.length = lamps.length = marks.length = bits.length = 0;
      drawn = mine = 0; insetOn = false;
    }
    function restore() {
      const had = mine + oldGuns.length;
      strip();
      for (const p of burst.list) hidden.delete(p.H);
      hid = 0;
      for (const p of oldGuns) if (guns.list.length < 2000) guns.list.push(p);
      oldGuns.length = 0;
      if (had && host.shown()) was.gUpdate.call(guns, 0, cam);
    }
    function clear() {
      strip();
      oldGuns.length = shots.length = 0;
      hid = 0;
    }

    if (!rehearsal) {
      burst.burst = onBurst;
      burst.update = onUpdate;
      burst.clear = function () { try { clear(); } catch (e) { drop(e); } return was.clear.apply(burst, arguments); };
      Object.defineProperty(burst, 'busy', { configurable: true, get: () => burst.list.length > 0 || list.length > 0 });
      guns.hit = onHit;
      guns.update = onGuns;
      guns.clear = function () { oldGuns.length = 0; mine = 0; return was.gClear.apply(guns, arguments); };
      if (host.rounds) {
        const round = host.rounds.round;
        host.rounds.round = function (end, a, b, kind, hit) {
          try { note(end, a, kind, hit); } catch (e) { drop(e); }
          return round.apply(this, arguments);
        };
      }
    }
    return { ground, armor, step, restore, clear, watch, tend, inset, lift, note, list, oldGuns, lamps, marks, bits, hidden, host,
      get busy() { return list.length + mine > 0; }, get drawn() { return drawn; }, get sparks() { return mine; },
      setEye(e) { cam = e; }, get oldBusy() { return busy ? busy.get.call(burst) : burst.list.length > 0; } };
  }

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const s of live) try { s.restore(); } catch (e) { /* the older bursts go on */ }
  }

  function attach(host) {
    try {
      if (!host || !host.burst || !host.guns || !host.lights || !host.bits || !host.scorches) return null;
      if (host.burst.airSlug) return host.burst.airSlug;
      const sys = make(host, false);
      host.burst.airSlug = sys;
      live.add(sys);
      last = sys;
      return sys;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of takeoff: rehearses every course and names the meshes that draw them. */
  function prepare(group) {
    if (!api.on() || !D.FPAirBurst || !D.FPAirGuns) return [];
    const keep = dice, lc = lastCourse, lp = lastPlate, kb = bag.slice();
    try {
      if (!stats.prepared) rehearse();
      const kids = (group && group.children) || [];
      const out = kids.filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE).slice(0, 1);
      const g = kids.find((o) => o.name === 'airguns');
      if (g) out.push(g);
      stats.prepared++;
      stats.meshes = out.length;
      return out;
    } catch (e) { drop(e); return []; } finally { dice = keep; lastCourse = lc; lastPlate = lp; bag = kb; }
  }
  function rehearse() {
    let bed = 'sand';
    const sys = make({ burst: { list: [], bedAt: () => bed }, guns: { list: [] }, lights: [], bits: [], scorches: [], shown: () => true, groundAt: () => 0, sunDir: { x: 0.8, y: 0.5, z: 0 } }, true);
    const eye = { x: 0, y: 20, z: 30 }, out = [];
    sys.setEye(eye);
    for (bed of ['sand', 'spice', 'pebbles', 'bedrock']) sys.ground(0, 0, 0, 1, 0, false);
    for (let i = 0; i < 3; i++) sys.armor({ x: 5, y: 1.5, z: 0, nx: -1, ny: 0.3, nz: 0, size: 1 }, 1, 0);
    for (let i = 0; i < 5; i++) { out.length = 0; sys.step(0.05, eye, out); }
    const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4), iCol: new Float32Array(4) };
    if (!out.length || !sys.host.guns.list.length) throw new Error('airslug: rehearsal drew nothing');
    for (const p of out) D.FPAirBurst.put(p, 0, A);
    sys.clear();
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airslug') === '0'; } catch (e) { off = false; }
  const api = {
    T, MAX, GUNS, BEDS, COURSES, PLATES, attach, prepare, drop, failed: false, error: '', stats,
    get off() { return off; },
    set off(v) { off = !!v; if (off) for (const s of live) try { s.restore(); } catch (e) { drop(e); } },
    on: () => !off && !api.failed,
    reseed(n) { dice = (Math.abs(n | 0) % 2147483646) || 7268; for (let i = 0; i < 3; i++) rand(); lastCourse = lastPlate = -1; bag = []; },
    sys: () => last,
  };
  D.AirSlug = api;
})(typeof window !== 'undefined' ? window : globalThis);
