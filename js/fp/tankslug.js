/* global Dune2 */
/**
 * Anti-tank rifle rounds striking, seen from the tank.
 *
 * The trooper's Tankgewehr fires a solid steel slug. It used to burst like a small shell.
 * Here it drives into the ground and throws up one narrow, upright spout of earth that leans
 * the way it flew, with grit arcing back down. Each strike takes another course. Sand and
 * spice throw fine grit, soil clods, gravel stones, and bare rock chips, sparks and turns the
 * slug aside. On armour it gives a brief amber spark, fans of sparks, ricochets and dust
 * knocked off the hull.
 *
 * Drawn through the shared smoke, the jets of js/fp/ejecta.js and the sparks of js/fp/gunfire.js.
 * The older burst runs on unseen, so that the dice fall as before and the inset keeps its own.
 * Off with D.FPTankSlug.off = true or ?tankslug=0. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  let dice = 7275;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v > 1 ? 1 : v) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const mixc = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const fin = (v) => Number.isFinite(v);
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

  const FINGER = 0, CLOD = 1, SPARK = 0, JET = 1, STAR = 2, HALO = 4;
  const CAP = { puffs: 220, jets: 120, sparks: 280 };
  const T = { reach: 4.3, body: 1.7, alpha: 1.15, life: 1.6, jet: 0.6, flash: 1.25, sparks: 40, spark: 0.05, hull: 1.25, mark: 0.45, lamp: 0.2 };
  const BEDS = {
    sand: { up: 1, out: 1, a: 1, dark: 0.24, grit: 0.6, clods: 0, sparks: 0, skip: 0, mark: 1 },
    spice: { up: 1.05, out: 0.95, a: 1, dark: 0.32, grit: 0.5, clods: 0, sparks: 0, skip: 0, mark: 1 },
    soil: { up: 1, out: 0.95, a: 1, dark: 0.22, grit: 1, clods: 8, sparks: 0, skip: 0, mark: 1 },
    pebbles: { up: 0.85, out: 1.15, a: 0.95, dark: 0.25, grit: 1.1, clods: 12, sparks: 6, skip: 0.5, mark: 0.95 },
    bedrock: { up: 0.75, out: 1.25, a: 0.9, dark: 0.45, grit: 0.9, clods: 12, sparks: 16, skip: 0.9, hard: true, mark: 0.8 },
  };
  BEDS.paved = BEDS.bedrock;
  const COURSES = ['spout', 'skid', 'fork', 'double'];
  const PLATES = ['bite', 'glance', 'skid'];
  const stats = { ground: 0, armor: 0, own: 0, skips: 0, refused: 0, thinned: 0, prepared: 0, meshes: 0, puffs: 0, jets: 0, sparks: 0, marks: 0, drawn: 0, undrawn: 0, courses: {}, beds: {} };
  const live = new Set();
  const ways = new Map(), spot = (x, z) => Math.round(x * 5) + ',' + Math.round(z * 5);
  let last = null, lastCourse = -1, lastPlate = -1, bag = [];
  function deal() {
    if (!bag.length) {
      bag = [0, 1, 2, 3];
      for (let i = 3; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
      if (bag[3] === lastCourse) { bag[3] = bag[0]; bag[0] = lastCourse; }
    }
    return COURSES[(lastCourse = bag.pop())];
  }
  const next = (was, n) => (was < 0 ? Math.floor(rand() * n) : (was + 1 + Math.floor(rand() * (n - 1))) % n);

  /** host: { smoke, glow, guns, ejecta, burst, wind, budget, groundAt, bed, tint, lights, bits, bitMesh, craters, group, eye, shown, zoom } */
  function make(host, rehearsal) {
    const { smoke, guns, ejecta } = host;
    const puffs = [], hidPuffs = [], hidGlow = [], hidBits = [], hidJets = [], hidGuns = [], hidFire = [], hidTrails = [], lamps = [], marks = [], aside = [];
    let shots = new WeakMap(), Puff = host.Puff || null, cam = { x: 0, y: 0, z: 0 }, clock = 0, jets = 0, sparks = 0, digging = null, insetOn = false, bigMarks = false;
    let glowGeo = null, catching = false, lastStrike = null, cutBig = null, cutSmall = null;
    const glowSlots = [], recent = [], was = [];
    const groundAt = (x, z, g) => { const v = host.groundAt ? host.groundAt(x, z, g) : g; return fin(v) && Math.abs(v - g) < 5 ? v : g; };
    const count = (c) => { if (!rehearsal) stats.courses[c] = (stats.courses[c] || 0) + 1; };

    // ---------- cards ----------
    function puff(x, y, z, o) {
      if (puffs.length >= CAP.puffs || smoke.list.length > 2300) return null;
      if (!Puff && smoke.list.length && smoke.list[0].constructor !== Object) Puff = smoke.list[0].constructor;
      if (!Puff) return null;
      if (!fin(x + y + z + o.vx + o.vy + o.vz + o.s1)) throw new Error('tankslug: bad puff');
      Object.assign(o, { x, y, z, lane: 2, age: -(o.wait || 0), rot: rand() * TAU, spin: rnd(0.4), tex: Math.floor(rand() * 4), key: 0, heat: 0 });
      if (o.o) o.seed = rand();
      const q = new Puff(o);
      q.tslug = true; q.floor = o.floor;
      smoke.list.push(q); smoke.extra++;
      puffs.push(q);
      return q;
    }
    function jet(kind, o) {
      if (jets >= CAP.jets || ejecta.list.length > 400) return null;
      if (!fin(o.x + o.y + o.z + o.vx + o.vy + o.vz + o.w1)) throw new Error('tankslug: bad jet');
      const p = Object.assign({ kind, age: 0, seed: rand(), dx: 0, dz: 0, key: 0, hot: 0, blow: 0.15, gk: 1, rank: 0, tslug: true }, o);
      ejecta.list.push(p); jets++;
      return p;
    }
    function gun(kind, p, o) {
      if (sparks >= CAP.sparks || guns.list.length > 1400) return null;
      if (!fin(p[0] + p[1] + p[2])) throw new Error('tankslug: bad spark');
      const q = Object.assign({ kind, x: p[0], y: p[1], z: p[2], vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 4, f1: 4, pull: 0.8, cover: 0.7, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0, tslug: true }, o);
      guns.list.push(q); sparks++;
      return q;
    }
    const spark = (at, d, sp, life, w, g, k, pull) => gun(SPARK, at, { vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, s0: w, s1: w * 0.7, l0: rr(0.04, 0.06), life,
      gain: k * rr(0.9, 1.3), heat: rr(1.05, 1.25), cool: 0.5, drag: rr(1.3, 2.5), grav: 11, g, hold: 0.5, cover: 0.8, pull });
    function ricochet(at, d, g, k, own, pull) {
      if (!rehearsal) stats.skips++;
      const sp = own ? 18 : 38;
      return gun(SPARK, at, { vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, s0: own ? 0.025 : 0.08, s1: own ? 0.015 : 0.05, l0: own ? 0.03 : 0.08, life: own ? 0.25 : rr(0.35, 0.5),
        gain: 2 * k, heat: 1.2, cool: 0.5, drag: 0.5, grav: 7, g, hold: 0.5, cover: 0.8, pull });
    }
    function room(x, y, z) {
      let near = 0;
      for (let i = recent.length - 1; i >= 0; i--) {
        const o = recent[i], age = clock - o.at;
        if (age > 1.5) { recent.splice(i, 1); continue; }
        near += (1 - smooth(2, 6, Math.hypot(o.x - x, o.z - z))) * (1 - smooth(0.5, 1.5, age));
      }
      recent.push({ x, z, at: clock });
      if (recent.length > 30) recent.shift();
      const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z) / Math.max(1, host.zoom ? host.zoom() : 1);
      const bud = host.budget ? host.budget() : 1, load = Math.max(puffs.length / CAP.puffs, jets / CAP.jets, sparks / CAP.sparks);
      const share = Math.max(0.4, mix(1, 0.5, smooth(0.3, 0.8, load)) * mix(1, 0.6, smooth(70, 150, dist)) * (0.75 + 0.25 * bud));
      if (share < 0.8 && !rehearsal) stats.thinned++;
      return { dist, share, room: 1 / (1 + 0.2 * Math.max(0, near - 1)), far: 1 + 0.3 * smooth(12, 45, dist) };
    }
    function colours(kind) {
      const B = BEDS[kind] || BEDS.sand, G = host.tint(kind === 'paved' ? 'bedrock' : kind);
      const dust = G.dust, dust2 = G.dust2 || dust;
      const earth = B.hard ? mixc([0.22, 0.21, 0.2], mulc(dust, B.dark), 0.6) : mulc(dust, B.dark);
      const end = B.hard ? mixc([0.5, 0.49, 0.48], dust, 0.5) : mixc(mulc(dust2, 0.62), G.grain || dust, 0.35);
      return { B, dust, earth, end, grain: G.grain || dust };
    }

    // ---------- in the ground ----------
    function kick(hub, x, g, z, fx, fz, lean, reach, side, s, share, c, wait, n, k0) {
      const B = c.B, sx = -fz, sz = fx, k = 6;
      const u = unit(fx * lean + sx * side, B.up, fz * lean + sz * side);
      const tone = rr(0.92, 1.1), life = T.life * rr(0.88, 1.12);
      const foot = mulc(c.earth, tone), head = mixc(foot, c.end, 0.3), W = T.body * s * Math.min(1.2, 1 / Math.sqrt(share));
      const links = Math.max(4, Math.round(n * share));
      for (let j = 0; j < links; j++) {
        const f = 0.1 + 0.9 * (j / (links - 1)), v = reach * k * f, spread = rnd(0.07) * f, w = wait + (1 - f) * 0.01;
        const ux = u[0] + sx * spread, uz = u[2] + sz * spread;
        puff(x + ux * 0.05, g + 0.15, z + uz * 0.05, {
          vx: ux * v, vy: u[1] * v, vz: uz * v, drag: k, grav: 1.5 + 3 * f, life: life * rr(0.9, 1.1), s0: W * (0.35 + 0.1 * f), s1: W * (0.55 + 0.45 * f) * rr(0.9, 1.1), grow: 9,
          a: T.alpha * B.a * k0, gain: 0.5, c0: mixc(foot, head, f), c1: mixc(foot, c.end, 0.35 + 0.45 * f), o: [u[0], mix(-0.4, 0.8, f), u[2]], solid: true, fin: 0.04, wait: w, drift: 0.3, blow: 0.3,
          wide: 0.75, tall: 1.6 - 0.3 * f, g, floor: g + 0.15, earth: [rr(0.5, 0.65), rr(0.6, 0.8), 0, w],
        });
      }
      // The dense spine of the spout, and grit that arcs over and falls back.
      const spine = reach * 4.4;
      jet(FINGER, { hub, x, y: g + 0.05, z, vx: u[0] * spine, vy: u[1] * spine, vz: u[2] * spine, k: 4.4, k2: 8, f0: 0.12, gk: 0.6, w0: 0.3 * s, w1: T.jet * W, a: B.a * k0,
        life: life * 0.95, g, grit: B.grit, c0: foot, c1: mixc(foot, c.end, 0.6), age: 0.03 - wait, rank: 0.5 });
      for (let i = 0, m = Math.max(2, Math.round(4 * share)); i < m; i++) {
        const sd = ((i + 0.5) / m - 0.5) * 1.1 + rnd(0.08), fw = 0.2 + (i % 3) * 0.25;
        const d = unit(u[0] + sx * sd + fx * fw, u[1] + rnd(0.12), u[2] + sz * sd + fz * fw), sp = reach * rr(2.2, 2.6);
        jet(FINGER, { hub, x, y: g + 0.05, z, vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, k: 0.9, k2: 2.2, f0: 0.2, gk: 1.3, w0: 0.12 * s, w1: T.jet * W * rr(0.45, 0.65), a: B.a * k0,
          life: rr(0.9, 1.15), g, grit: B.grit + 0.3, c0: mulc(foot, rr(0.85, 1.15)), c1: mixc(foot, c.end, 0.4), age: 0.02 - wait - rand() * 0.02, rank: 1 + i * 0.1, blow: 0.05 });
      }
      for (let i = 0, m = Math.round(5 * share); i < m; i++) {
        const up = rr(6, 9) * Math.sqrt(reach / 3.5), fw = rr(2.5, 5.5), sd = (i % 2 ? 1 : -1) * rr(0.8, 2);
        puff(x, g + 0.2, z, { vx: fx * fw + sx * sd, vy: up, vz: fz * fw + sz * sd, drag: 0.3, grav: 11, life: (up / 11) * 1.8, s0: 0.6 * s, s1: rr(1.2, 1.7) * s,
          a: 1, c0: mulc(c.grain, 0.25), c1: mulc(c.grain, 0.4), spray: 0.14, fin: 0.04, wait, g: g - 0.05 });
      }
    }

    function ground(x, g, z, fx, fz, soft) {
      if (puffs.length > CAP.puffs - 15 || jets > CAP.jets - 8) { stats.refused++; return false; }
      const kind = host.bed(x, z) || 'sand', c = colours(kind), B = c.B;
      const R = room(x, g, z), s = R.far * rr(0.9, 1.1) * (soft ? 0.85 : 1) * mix(0.75, 1, smooth(4, 10, R.dist)), share = R.share;
      const course = deal(), reach = T.reach * s, side = rand() < 0.5 ? -1 : 1, sx = -fz, sz = fx, hub = { x, y: g + 1.5, z };
      const k0 = mix(1, R.room, 0.5);
      let run = 1;
      if (course === 'spout') {
        kick(hub, x, g, z, fx, fz, rr(0.25, 0.4), reach * 1.1, rnd(0.08), s, share, c, 0, 8, k0);
        kick(hub, x, g, z, fx, fz, rr(0.9, 1.1), reach * 0.5, side * 0.25, s * 0.65, share * 0.6, c, 0.02, 3, k0);
        run = 0.7;
      } else if (course === 'skid') {
        kick(hub, x, g, z, fx, fz, rr(0.65, 0.8), reach * 1.1, rnd(0.08), s * 0.95, share, c, 0, 8, k0);
        kick(hub, x, g, z, fx, fz, rr(0.35, 0.45), reach * 0.8, -side * 0.2, s * 0.75, share * 0.7, c, 0.02, 5, k0);
        run = 1.4;
      } else if (course === 'fork') {
        kick(hub, x, g, z, fx, fz, rr(0.3, 0.45), reach * 1.05, side * rr(0.15, 0.3), s * 0.95, share, c, 0, 7, k0);
        kick(hub, x, g, z, fx, fz, rr(0.65, 0.85), reach * 0.85, -side * rr(0.4, 0.55), s * 0.8, share * 0.8, c, 0.02, 5, k0);
      } else {
        kick(hub, x, g, z, fx, fz, rr(0.4, 0.55), reach * 0.95, rnd(0.1), s * 0.95, share * 0.9, c, 0, 7, k0);
        const on = rr(1.3, 1.8) * s, x2 = x + fx * on + sx * side * 0.3, z2 = z + fz * on + sz * side * 0.3;
        kick(hub, x2, groundAt(x2, z2, g), z2, fx, fz, rr(0.45, 0.65), reach * 0.7, side * 0.2, s * 0.8, share * 0.8, c, 0.06, 5, k0);
        run = 1.3;
      }
      // A little dust running on ahead, close to the ground.
      for (let i = 0, m = Math.max(1, Math.round(2 * share)); i < m; i++) {
        const f = (i + 0.5) / m, v = reach * 1.5 * f * run * B.out, sd = rnd(0.5);
        puff(x, g + 0.25, z, { vx: fx * v + sx * sd, vy: 0.4, vz: fz * v + sz * sd, drag: 3, life: T.life * 0.9, s0: 0.4 * s, s1: 1.2 * s, grow: 5, a: 0.55 * B.a * k0,
          c0: mixc(c.earth, c.end, 0.5), c1: mixc(c.end, c.dust, 0.5), o: [fx * 0.6, 0, fz * 0.6], fin: 0.08, wait: 0.03, drift: 0.3, blow: 0.4, wide: 1.3, tall: 0.7, g: g - 0.1, earth: [0.3, 0.8, 0, 0.03] });
      }
      for (let i = 0, m = Math.round(B.clods * share); i < m; i++) {
        const d = unit(fx * rr(0.4, 1.2) + sx * rnd(0.7), rr(0.7, 1.2), fz * rr(0.3, 0.9) + sz * rnd(0.5)), sp = rr(6, 10), q = rand(), w = (0.06 + q * q * 0.07) * s;
        const col = B.hard ? mulc([0.24, 0.22, 0.2], rr(0.6, 1.3)) : mulc(c.grain, rr(0.25, 0.4));
        jet(CLOD, { hub, x, y: g + 0.3, z, vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, k: 0.4, k2: 0.05, f0: 1, gk: 1.1, w0: w, w1: w, a: 1, life: 1.5, g, grit: 0.4, blow: 0, c0: col, c1: col, age: -rr(0, 0.03), rank: 2 + q });
      }
      for (let i = 0, m = Math.round(7 * share); i < m; i++) {
        const up = rr(6.5, 9.5), fw = rr(2, 5.5), sd = (i % 2 ? 1 : -1) * rr(0.8, 2.6);
        puff(x, g + 0.2, z, { vx: fx * fw + sx * sd, vy: up, vz: fz * fw + sz * sd, drag: 0.1, grav: 13, life: (up / 13) * 1.9, s0: 0.17 * s, s1: 0.22 * s,
          a: 1, c0: mulc(c.earth, 0.7), c1: mulc(c.earth, 0.8), solid: true, fin: 0.04, wait: 0.02, g });
      }
      if (B.sparks) {
        const at = [x, g + 0.15, z];
        gun(STAR, at, { s0: 0.6 * s, s1: 0.75 * s, l0: 0, l1: 0, life: 0.08, gain: T.flash * 0.8, heat: 0.9, f0: 4 + Math.floor(rand() * 2), cover: 0.7, hold: 0.3, pull: 0.6 });
        for (let i = 0, m = Math.round(B.sparks * share); i < m; i++) spark(at, unit(fx + sx * rnd(0.5), rr(0.2, 0.9), fz + sz * rnd(0.5)), rr(8, 20), rr(0.25, 0.5), T.spark * rr(0.8, 1.1), g, 1.8, 0.4);
        if (rand() < B.skip) ricochet(at, unit(fx + sx * rnd(0.4), rr(0.15, 0.45), fz + sz * rnd(0.4)), g, 1, false, 0.4);
      }
      if (!rehearsal) { stats.ground++; stats.beds[kind] = (stats.beds[kind] || 0) + 1; }
      count(course);
      lastStrike = { x, z, fx, fz, course, kind };
      return true;
    }

    // ---------- on armour ----------
    function armor(h, fx, fz) {
      if (puffs.length > CAP.puffs - 6 || sparks > CAP.sparks - 25) { stats.refused++; return false; }
      const n = unit(h.nx, h.ny, h.nz), { x, y, z } = h, g = groundAt(x, z, y - 1.4);
      const own = !!h.own || Math.hypot(x - cam.x, y - cam.y, z - cam.z) < 6;
      const R = room(x, y, z), s = own ? 0.35 : R.far * (0.75 + 0.25 * (h.size || 1)), share = R.share * (own ? 0.5 : 1);
      const pull = own ? 0.3 : 1.4, gain = own ? 0.6 : 1;
      const face = (n[0] * (cam.x - x) + n[2] * (cam.z - z)) / (Math.hypot(cam.x - x, cam.z - z) || 1);
      const over = own ? 0 : smooth(0.1, -0.5, face); // on the far side, sparks and dust climb over the hull
      const dn = fx * n[0] + fz * n[2];
      let sl = [fx - n[0] * dn, -n[1] * dn, fz - n[2] * dn];
      const slide = Math.hypot(sl[0], sl[1], sl[2]);
      const tl = Math.hypot(n[0], n[2]), t0 = tl > 0.2 ? [-n[2] / tl, 0, n[0] / tl] : [1, 0, 0];
      const b0 = unit(t0[1] * n[2] - t0[2] * n[1], t0[2] * n[0] - t0[0] * n[2], t0[0] * n[1] - t0[1] * n[0]);
      if (b0[1] < 0) for (let i = 0; i < 3; i++) b0[i] = -b0[i];
      sl = slide > 0.15 ? unit(sl[0], sl[1], sl[2]) : rand() < 0.5 ? t0 : mulc(t0, -1);
      let ci = next(lastPlate, 3);
      if (slide > 0.55 && ci === 0) ci = lastPlate === 2 ? 1 : 2;
      lastPlate = ci;
      const course = PLATES[ci];
      const at = (f, u = 0, v = 0) => [x + n[0] * f + t0[0] * u + b0[0] * v, y + n[1] * f + b0[1] * v, z + n[2] * f + t0[2] * u + b0[2] * v];
      const dir = (f, u, v) => unit(n[0] * f + t0[0] * u + b0[0] * v, n[1] * f + b0[1] * v, n[2] * f + t0[2] * u + b0[2] * v);
      const off = (f, k, j, lift = 0.3 + over * 1.1) => {
        const d = [n[0] * f + sl[0] * k + t0[0] * rnd(j) + b0[0] * rnd(j), n[1] * f + sl[1] * k + b0[1] * rnd(j) + lift, n[2] * f + sl[2] * k + t0[2] * rnd(j) + b0[2] * rnd(j)];
        const e = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
        if (e < 0.1) for (let i = 0; i < 3; i++) d[i] += n[i] * (0.1 - e);
        return unit(d[0], d[1], d[2]);
      };
      const a0 = rand() * TAU, p = at(0.3, 0, over * 0.6);
      gun(STAR, p, { s0: 0.75 * s, s1: 0.9 * s, l0: 0, l1: 0, life: 0.08, gain: T.flash * gain, heat: 0.8, f0: 4 + Math.floor(rand() * 2), cover: 0.9, pull, hold: 0.4 });
      if (!own) gun(HALO, p, { s0: 1.3 * s, s1: 1.0 * s, life: 0.1, gain: 0.15, pull, hold: 0 });
      const nj = own ? 2 : course === 'bite' ? 5 : 3;
      for (let i = 0; i < nj; i++) {
        const a = a0 + (i / nj) * TAU + rnd(0.4), d = course === 'bite' ? dir(0.4, Math.cos(a), Math.abs(Math.sin(a)) * over + Math.sin(a) * 0.8 * (1 - over) + 0.2 + over) : off(0.35, 1, 0.35);
        const L = rr(1.1, 1.6) * s * (course === 'skid' ? 1.3 : 1);
        gun(JET, p, { ax: d[0], ay: d[1], az: d[2], s0: L * 0.1, s1: L * 0.12, l0: L * 0.8, l1: L, life: rr(0.07, 0.1), gain: T.flash * gain * 0.9, heat: 0.78, f0: Math.floor(rand() * 4), cover: 0.85, pull, hold: 0.4 });
      }
      const fans = [a0, a0 + rr(1.5, 2.5), a0 + rr(3.5, 4.8)], v0 = own ? 0.4 : 1, w = own ? 0.02 : T.spark * s;
      for (let i = 0, m = Math.max(5, Math.round(T.sparks * share * (course === 'bite' ? 1 : 0.85) * (own ? 0.6 : 1))); i < m; i++) {
        const slow = i % 3 === 0, a = fans[i % 3] + rnd(0.22);
        const d = course === 'bite' ? dir(rr(0.25, 0.8), Math.cos(a), Math.abs(Math.sin(a)) * over + Math.sin(a) * 0.8 * (1 - over) + 0.35 + over) : off(course === 'glance' ? rr(0.4, 0.8) : rr(0.15, 0.35), 1, course === 'glance' ? 0.4 : 0.22);
        spark(p, d, (slow ? rr(5, 9) : rr(12, 24)) * v0, (slow ? rr(0.5, 0.85) : rr(0.25, 0.5)) * (own ? 0.6 : 1), w * rr(0.85, 1.2), g, 1.8 * gain, pull);
      }
      if (course !== 'bite') for (let i = 0, m = own ? 1 : 2; i < m; i++) ricochet(p, off(course === 'glance' ? 0.8 : 0.3, 1, 0.15), g, gain, own, pull);
      // Dust knocked off the plate, sliding down it.
      const kind = host.bed(x, z) || 'sand', c = colours(kind === 'bedrock' || kind === 'paved' ? 'sand' : kind);
      const dust = mulc(mixc(c.dust, [0.5, 0.47, 0.42], 0.15), 0.85), lead = mixc(dust, [0.18, 0.16, 0.14], 0.6), W = T.hull * s;
      for (let i = 0, m = Math.max(2, Math.round(6 * share)); i < m; i++) {
        const a = fans[i % 3] + rnd(0.25), f = i / m, d = course === 'bite' ? dir(rr(0.7, 1), Math.cos(a) * 0.7, Math.sin(a) * 0.5 + 0.3 + over * 1.2) : off(0.7, 0.8, 0.3);
        const q = at(0.35, Math.cos(a) * 0.2, 0.1 + over * 0.5), v = rr(4, 7) * s * (0.6 + 0.7 * f) * (1 + over * 0.5);
        puff(q[0], q[1], q[2], { vx: d[0] * v, vy: d[1] * v, vz: d[2] * v, drag: 5, grav: 2, life: rr(0.9, 1.2) * (own ? 0.7 : 1), s0: W * 0.3, s1: W * rr(0.8, 1.1), grow: 7,
          a: (own ? 0.3 : 0.85) * (i ? 0.9 : 1.1), c0: mixc(lead, dust, 0.1 + 0.5 * f), c1: mixc(lead, dust, 0.8), o: [d[0], 0.4, d[2]], solid: true, fin: 0.05, wait: f * 0.03, drift: 0.3, blow: 0.4,
          wide: 0.95, tall: 1.1, g, floor: g + 0.2, earth: [0.3, 0.8, 0, f * 0.03] });
      }
      if (!own) {
        for (let i = 0, m = Math.round(3 * share); i < m; i++) {
          const q = at(0.25, (i - 1) * 0.9 + rnd(0.2), rnd(0.4));
          puff(q[0], q[1], q[2], { vx: n[0] * 1.2, vy: 0.8, vz: n[2] * 1.2, drag: 0.4, grav: 9, life: 0.6, s0: 0.5 * s, s1: 1.1 * s, a: 1, c0: mulc(c.grain, 0.4), c1: c.dust, spray: 0.12, fin: 0.06, wait: 0.02, g: g - 0.05 });
        }
        const hub = { x, y, z };
        for (let i = 0, m = Math.round(5 * share); i < m; i++) {
          const d = off(0.8, 0.6, 0.6), sp = rr(4, 8), ww = rr(0.03, 0.05) * s, col = mulc([0.12, 0.11, 0.1], rr(0.8, 1.4)), q = at(0.2);
          jet(CLOD, { hub, x: q[0], y: q[1], z: q[2], vx: d[0] * sp, vy: d[1] * sp + 1.5, vz: d[2] * sp, k: 0.4, k2: 0.04, f0: 1, gk: 1.1, w0: ww, w1: ww, a: 1, life: 1, g, grit: 0.2, blow: 0, c0: col, c1: col, rank: 2 + i * 0.1 });
        }
      }
      if (!rehearsal) { stats.armor++; if (own) stats.own++; }
      count(course);
      lastStrike = { x, z, fx, fz, course, kind: 'armor', own };
      return true;
    }

    // ---------- where each slug came from ----------
    // Kept on the round's own end, so that one that never landed cannot steer another.
    function note(end, a, kind, hit, trig, mine, to) {
      if (kind !== 'rocket' || !end || typeof end !== 'object' || !a || !fin(a.x + a.z)) return;
      if (!api.on()) return;
      const q = { a: { x: a.x, z: a.z }, trig: trig || null, to: to || null, soft: hit === 'soft', used: false };
      const on = (trig ? trig.on : end.on) || end.on;
      if (trig && trig.split) { if (on) shots.set(on, q); return; }
      shots.set(end, q);
      if (end.on && typeof end.on === 'object' && hit === 'armor') shots.set(end.on, q);
    }
    function from(key, x, z, n) {
      let q = key && typeof key === 'object' ? shots.get(key) : null;
      if (q) { shots.delete(key); if (q.used) q = null; }
      if (q) {
        q.used = true;
        const S = q.trig, drew = !!S && S.state === 'go' && !!S.from;
        const a = drew ? S.from : q.a, to = drew ? S.e : q.to;
        let l = Math.hypot(x - a.x, z - a.z), dx = x - a.x, dz = z - a.z;
        if (drew && S.dir && Math.hypot(S.dir.x, S.dir.z) > 0.1) { dx = S.dir.x; dz = S.dir.z; l = Math.hypot(dx, dz); }
        if (l > 0.1 && fin(l)) {
          if (drew) stats.drawn++; else stats.undrawn++;
          return { fx: dx / l, fz: dz / l, soft: q.soft, to: to && fin(to.x + to.z) ? to : null, drew };
        }
      }
      const l = n ? Math.hypot(n.nx, n.nz) : Math.hypot(x - cam.x, z - cam.z);
      if (!(l > 0.1)) return { fx: 1, fz: 0, soft: false, to: null, drew: false };
      return n ? { fx: -n.nx / l, fz: -n.nz / l, soft: false, to: null, drew: false } : { fx: (x - cam.x) / l, fz: (z - cam.z) / l, soft: false, to: null, drew: false };
    }

    // ---------- the older burst, kept unseen ----------
    function hidePuffs(n0) {
      for (let i = n0; i < smoke.list.length; i++) { const p = smoke.list[i]; if (p.lane !== 1) { p.tslugOld = true; hidPuffs.push(p); } }
    }
    function hideTrail(q) { if (q && q.lane !== 1) { q.tslugOld = true; hidPuffs.push(q); } }
    function hideBits(tail) {
      for (let i = host.bits.length - 1; i >= 0 && host.bits[i] !== tail; i--) { host.bits[i].tslugOld = true; hidBits.push(host.bits[i]); }
    }
    const lampSig = () => host.lights.map((o) => [o.life, o.glow, o.peak, o.l.position.x, o.l.position.z, o.tslugN]);
    function hideLamps(sig, k) {
      host.lights.forEach((o, i) => {
        const w = sig[i], q = o.l.position;
        if (!(o.life > 0) || o.life !== o.max || o.hold) return;
        if (o.tslugN !== undefined ? o.tslugN === w[5] : o.life === w[0] && o.glow === w[1] && o.peak === w[2] && q.x === w[3] && q.z === w[4]) return;
        let m = lamps.find((e) => e.o === o);
        if (!m) lamps.push((m = { o, laid: -1, plain: 0 }));
        Object.assign(m, { x: q.x, z: q.z, peak: o.peak, max: o.max, n: o.tslugN, k, laid: -1 });
      });
    }
    const owns = (m) => (m.o.life > 0 || m.o.glow > 0) && m.o.tslugN === m.n && m.o.peak === m.peak && m.o.max === m.max && m.o.l.position.x === m.x && m.o.l.position.z === m.z && !m.o.hold;
    function lift() {
      for (const m of lamps) { if (m.laid >= 0 && m.o.tslugN === m.n && m.o.l.intensity === m.laid) m.o.l.intensity = m.plain; m.laid = -1; }
    }
    function lay() {
      let k = 0;
      for (const m of lamps) {
        if (!owns(m)) continue;
        if (m.laid < 0 || m.o.l.intensity !== m.laid) {
          const plain = m.o.l.intensity;
          m.plain = plain;
          m.laid = m.o.l.intensity = plain * m.k;
        }
        lamps[k++] = m;
      }
      lamps.length = k;
    }
    function showGlow(on) {
      if (!glowGeo || !glowSlots.length) return;
      const a = glowGeo.attributes.iCol;
      for (let i = 0; i < glowSlots.length; i += 2) if (glowSlots[i] < glowGeo.instanceCount) a.array[glowSlots[i] * 4 + 3] = on ? glowSlots[i + 1] : 0;
      a.clearUpdateRanges(); a.addUpdateRange(0, glowGeo.instanceCount * 4); a.needsUpdate = true;
    }
    function showBits(on) {
      if (!hidBits.length || !host.bitAt) return;
      for (let i = 0; i < host.bits.length && i < host.bitMesh.count; i++) if (host.bits[i].tslugOld) host.bitAt(i, on);
      host.bitMesh.instanceMatrix.needsUpdate = true;
    }

    // ---------- a small gouge in place of a crater ----------
    // craters.add lays the older crater, so that its dice and the inset stay as they were. Only what is drawn is made smaller.
    const LONG = 1.9;
    const craterMesh = () => host.group && host.group.children.find((o) => o.name === 'craters');
    function gouge(x, z, fx, fz, g, k, ox = 0, oz = 0) {
      const mesh = craterMesh();
      const A = mesh && mesh.geometry && mesh.geometry.attributes, U = mesh && mesh.material && mesh.material.uniforms;
      if (!A || !A.position || !A.mark || !A.turn || !A.form || !U || !U.laid) return;
      const MAX = 48, V = A.position.count / MAX, id = U.laid.value - 1;
      if (!Number.isInteger(V) || id < 0) return;
      const v0 = (id % MAX) * V, P = A.position.array, R = A.turn.array, F = A.form.array;
      if (R[v0 * 4 + 2] !== id || !fin(A.mark.array[v0 * 4])) return;
      const c0 = R[v0 * 4], s0 = R[v0 * 4 + 1], st0 = F[v0 * 4], r = F[v0 * 4 + 3], r1 = r * k, P0 = P.slice(v0 * 3, (v0 + V) * 3), P1 = new Float32Array(V * 3);
      const mid = ((V - 1) / 2) * 3, lift0 = P0[mid + 1] - g(x, z);
      for (let i = 0; i < V * 3; i += 3) {
        const dx = P0[i] - x, dz = P0[i + 2] - z, lu = dx * c0 + dz * s0, lw = -dx * s0 + dz * c0;
        const qx = x + ox + fx * (lu * k * LONG + r1 * 0.3) - fz * lw * k, qz = z + oz + fz * (lu * k * LONG + r1 * 0.3) + fx * lw * k;
        P1[i] = qx; P1[i + 1] = g(qx, qz) + lift0; P1[i + 2] = qz;
      }
      prune(marks, (m) => m.v0 !== v0);
      const m = { id, v0, V, A, x, z, k, ox, oz, mir: F[v0 * 4 + 1], big: [P0, c0, s0, st0, r], small: [P1, fx, fz, st0 * LONG, r1],
        drawn: { x: x + ox + fx * r1 * 0.3, z: z + oz + fz * r1 * 0.3, c: fx, s: fz, st: st0 * LONG, r: r1 } };
      marks.push(m);
      if (!bigMarks) drawMark(m, true);
      cutMarks();
    }
    function drawMark(m, small) {
      const A = m.A, R = A.turn.array, F = A.form.array, q = small ? m.small : m.big;
      if (R[m.v0 * 4 + 2] !== m.id) return;
      A.position.array.set(q[0], m.v0 * 3);
      for (let v = m.v0; v < m.v0 + m.V; v++) { R[v * 4] = q[1]; R[v * 4 + 1] = q[2]; F[v * 4] = q[3]; F[v * 4 + 3] = q[4]; }
      for (const [n, n2] of [['position', 3], ['turn', 4], ['form', 4]]) { A[n].addUpdateRange(m.v0 * n2, m.V * n2); A[n].needsUpdate = true; }
      // What a hull drives over, for js/fp/craterride.js.
      const L = host.craters && host.craters.live, spot = L && L.spots && L.spots[m.id % 48];
      if (spot && spot.n === m.id) spot.drawn = small || insetOn ? m.drawn : null;
    }
    function showMarks(small) {
      for (const m of marks) drawMark(m, small);
      cutMarks(small);
      pitMarks(small);
    }
    /** Overlaps, in the frame of the gouge. */
    function cutMarks(small = !bigMarks && !insetOn) {
      if (!marks.length && !cutBig) return;
      const mesh = craterMesh(), U = mesh && mesh.material.uniforms, tex = U && U.cuts && U.cuts.value, C = tex && tex.image && tex.image.data;
      if (!C || !U.laid) return;
      const MAX = 48, K = C.length / (MAX * 4), A = mesh.geometry.attributes, V = A.position.count / MAX, P = A.position.array, R = A.turn.array, F = A.form.array;
      if (!Number.isInteger(K)) return;
      if (!cutBig || cutBig.length !== C.length) { cutBig = new Float32Array(C.length); cutSmall = new Float32Array(C.length); }
      for (let i = 0; i < C.length; i += 4) {
        if (C[i] !== cutSmall[i] || C[i + 1] !== cutSmall[i + 1] || C[i + 2] !== cutSmall[i + 2]) { cutBig[i] = C[i]; cutBig[i + 1] = C[i + 1]; cutBig[i + 2] = C[i + 2]; }
        cutSmall[i] = cutBig[i]; cutSmall[i + 1] = cutBig[i + 1]; cutSmall[i + 2] = cutBig[i + 2];
      }
      if (small && marks.length) {
        const mid = ((V - 1) / 2) * 3, laid = U.laid.value;
        for (let n = 0; n < Math.min(MAX, laid); n++) {
          const v = n * V, id = R[v * 4 + 2], own = marks.find((m) => m.id === id);
          const x = own ? own.x : P[v * 3 + mid], z = own ? own.z : P[v * 3 + mid + 2];
          const c = own ? own.big[1] : R[v * 4], sn = own ? own.big[2] : R[v * 4 + 1], st = own ? own.big[3] : F[v * 4], r = own ? own.big[4] : F[v * 4 + 3], mir = F[v * 4 + 1];
          for (let i = n * K * 4; i < (n + 1) * K * 4; i += 4) {
            if (C[i + 3] <= 0) continue;
            const lu = cutBig[i] * st * r, lw = cutBig[i + 1] * mir * r, dx = lu * c - lw * sn, dz = lu * sn + lw * c;
            const by = marks.find((m) => m.id > id && Math.abs(m.x - x - dx) + Math.abs(m.z - z - dz) < 0.05);
            if (by) cutSmall[i + 2] = cutBig[i + 2] * by.k;
            if (own) {
              const fx = own.small[1], fz = own.small[2], r1 = own.small[4];
              cutSmall[i] = ((dx - own.ox) * fx + (dz - own.oz) * fz - r1 * 0.3) / (r1 * own.small[3]);
              cutSmall[i + 1] = ((-(dx - own.ox) * fz + (dz - own.oz) * fx) * mir) / r1;
              cutSmall[i + 2] /= own.k * 1.3;
            }
          }
        }
      }
      for (let i = 0; i < C.length; i += 4) { C[i] = cutSmall[i]; C[i + 1] = cutSmall[i + 1]; C[i + 2] = cutSmall[i + 2]; }
      tex.needsUpdate = true;
    }
    function pitMarks(small = !bigMarks && !insetOn) {
      const pits = D.FPTerrain && D.FPTerrain.pits, A = pits && pits.uPits && pits.uPits.value;
      if (!A || !marks.length) return;
      for (let i = 0; i < A.length; i += 4) {
        if (!(A[i + 3] > 0)) continue;
        const m = marks.find((o) => Math.abs(o.x - A[i]) < 0.01 && Math.abs(o.z - A[i + 1]) < 0.01);
        if (m && Math.abs(A[i + 2] - (small ? m.big[4] : m.small[4]) * 0.9) < 0.01) A[i + 2] = (small ? m.small[4] : m.big[4]) * 0.9;
      }
    }
    /** The size of the mark a slug leaves. */
    const markSize = (r, kind) => r * T.mark * (BEDS[kind] || BEDS.sand).mark;

    // ---------- strikes ----------
    const on = () => api.on() && host.shown();
    const forget = (p) => { if (p && typeof p === 'object') { const q = shots.get(p); if (q) q.used = true; shots.delete(p); } };
    /** Runs the older strike and returns what it added. */
    function older(fn) {
      const b = { p: smoke.list.length, j: ejecta.list.length, g: guns.list.length, tail: host.bits.length ? host.bits[host.bits.length - 1] : null, sig: lampSig(), t: host.trails ? host.trails.length : 0 };
      catching = true;
      try { b.r = fn(); } finally { catching = false; }
      return b;
    }
    function hideOlder(b, lamp) {
      hidePuffs(b.p);
      hideBits(b.tail);
      hideLamps(b.sig, lamp);
      if (host.trails) for (let i = b.t; i < host.trails.length; i++) { host.trails[i].tslugOld = true; hidTrails.push(host.trails[i]); }
      for (let i = b.j; i < ejecta.list.length; i++) { const q = ejecta.list[i]; hidJets.push(q, q.a); q.a = 0; }
    }
    function eye() { cam = (host.eye && host.eye()) || cam; }

    function inGround(p, g, plain) {
      if (!on()) { forget(p); return plain(); }
      let f;
      try {
        eye();
        f = from(p, p.x, p.z, null);
        if (f.to && Math.hypot(f.to.x - p.x, f.to.z - p.z) < 3) {
          const l = Math.hypot(f.to.x - p.x, f.to.z - p.z);
          if (l > 0.01) f.at = f.to;
        }
        digging = { fx: f.fx, fz: f.fz, kind: host.bed(p.x, p.z), ox: f.at ? f.at.x - p.x : 0, oz: f.at ? f.at.z - p.z : 0 };
      } catch (e) { digging = null; drop(e); return plain(); }
      let b;
      try { b = older(plain); } finally { digging = null; }
      try {
        hideOlder(b, 0);
        const x = f.at ? f.at.x : p.x, z = f.at ? f.at.z : p.z;
        ground(x, f.at ? groundAt(x, z, g) : g, z, f.fx, f.fz, f.soft);
      } catch (e) { drop(e); }
      return b.r;
    }
    /** An armour hit that found no hull, or a wall. */
    function bare(p, plain) {
      if (!on()) { forget(p); return plain(); }
      let f, b;
      try { eye(); f = from(p, p.x, p.z, null); } catch (e) { drop(e); return plain(); }
      b = older(plain);
      try {
        hideOlder(b, T.lamp);
        armor({ x: p.x, y: p.y, z: p.z, nx: -f.fx, ny: 0.15, nz: -f.fz, size: 1 }, f.fx, f.fz);
      } catch (e) { drop(e); }
      return b.r;
    }
    /** The lamp of the plain hit kept for the inset, seen from the tank. */
    function hullLamp(plain) {
      if (!on()) return plain();
      const sig = lampSig(), r = plain();
      try { hideLamps(sig, T.lamp); } catch (e) { drop(e); }
      return r;
    }

    function onHit(h, s, e) {
      if (s !== 0.5) return counted(h, s, e);
      if (!on() || !h || !fin(h.x + h.y + h.z + h.nx + h.ny + h.nz)) { forget(h); return counted(h, s, e); }
      const ab = burstSys(), f0 = ab ? ab.flames.length : 0, b0 = ab ? ab.bursts.length : 0, g0 = guns.list.length, p0 = smoke.list.length;
      const r = counted(h, s, e);
      try {
        cam = e || cam;
        const f = from(h, h.x, h.z, h);
        if (guns.list.length === g0 && smoke.list.length === p0) return r;
        hidePuffs(p0);
        for (let i = g0; i < guns.list.length; i++) { const q = guns.list[i]; hidGuns.push(q, q.gain); q.tslugOld = true; q.gain = 0; }
        if (ab) {
          for (let i = f0; i < ab.flames.length; i++) hidFire.push(ab.flames[i]);
          ab.flames.length = f0;
          for (let i = b0; i < ab.bursts.length; i++) hidFire.push(ab.bursts[i]);
          ab.bursts.length = b0;
        }
        armor(h, f.fx, f.fz);
      } catch (err) { drop(err); }
      return r;
    }

    /** armorburst.js counts its flames, so the hidden ones are back in its lists while it throws another burst. */
    function counted(h, s, e) {
      const ab = hidFire.length ? burstSys() : null;
      if (!ab || !D.FPArmorBurst || !D.FPArmorBurst.on()) return hit0.call(guns, h, s, e);
      for (const q of hidFire) { q.tslugOld = true; (q.aburst ? ab.flames : ab.bursts).push(q); }
      let r;
      try { r = hit0.call(guns, h, s, e); } finally {
        prune(ab.flames, (q) => !q.tslugOld);
        prune(ab.bursts, (q) => !q.tslugOld);
        for (const q of hidFire) q.tslugOld = false;
      }
      return r;
    }
    /** Runs the hidden flames on unseen, so that they come back whole if this is switched off. */
    function rollHidden(ab, dt, e) {
      const fl = ab.flames, bu = ab.bursts, out = ab.host.smoke.flames, n = out.length;
      const kf = fl.splice(0), kb = bu.splice(0);
      for (const q of hidFire) (q.aburst ? fl : bu).push(q);
      try { ab.draw(dt, e); } finally {
        hidFire.length = 0;
        for (const q of fl) hidFire.push(q);
        for (const q of bu) hidFire.push(q);
        fl.length = bu.length = 0;
        for (const q of kf) fl.push(q);
        for (const q of kb) bu.push(q);
        out.length = n;
      }
    }
    function prune(L, alive) { let k = 0; for (let i = 0; i < L.length; i++) if (alive(L[i])) L[k++] = L[i]; L.length = k; }
    const prune2 = (L) => { let k = 0; for (let i = 0; i < L.length; i += 2) if (L[i].age < L[i].life) { L[k++] = L[i]; L[k++] = L[i + 1]; } L.length = k; };
    const young = (q) => q.age < q.life;
    function tally() {
      jets = sparks = 0;
      for (let i = 0; i < ejecta.list.length; i++) if (ejecta.list[i].tslug) jets++;
      for (let i = 0; i < guns.list.length; i++) if (guns.list[i].tslug) sparks++;
    }
    function step(dt) {
      clock += dt;
      if (!puffs.length && !jets && !sparks && !hidPuffs.length && !hidFire.length && !hidGuns.length && !hidGlow.length && !hidBits.length && !hidJets.length) return;
      prune(puffs, young); prune(hidPuffs, young); prune(hidGlow, young); prune(hidBits, (b) => b.life > 0);
      prune2(hidJets); prune2(hidGuns); prune(hidTrails, (t) => t.life > 0 && t.y >= t.g);
      for (const q of puffs) {
        if (q.floor !== undefined && q.y < q.floor && q.vy < 0) { q.y = q.floor; q.vy = 0; q.grav = 0; }
        if (!fin(q.x + q.y + q.z + q.a)) throw new Error('tankslug: bad puff');
      }
      tally();
      if (!rehearsal) { stats.puffs = Math.max(stats.puffs, puffs.length); stats.jets = Math.max(stats.jets, jets); stats.sparks = Math.max(stats.sparks, sparks); }
    }

    function strip() {
      for (const q of puffs) { q.age = q.life; q.a = 0; }
      prune(ejecta.list, (q) => !q.tslug);
      prune(guns.list, (q) => !q.tslug);
      puffs.length = recent.length = 0;
      jets = sparks = 0;
    }
    function restore() {
      const had = puffs.length + jets + sparks + hidPuffs.length + hidGuns.length + hidJets.length + lamps.length > 0;
      lift(); showGlow(true); showBits(true); showMarks(false);
      for (const t of hidTrails) t.tslugOld = false;
      hidTrails.length = 0;
      strip();
      for (const q of hidPuffs) q.tslugOld = false;
      for (const q of hidGlow) q.tslugOld = false;
      for (const q of hidBits) q.tslugOld = false;
      for (let i = 0; i < hidJets.length; i += 2) hidJets[i].a = hidJets[i + 1];
      const ab = burstSys(), abOn = !!ab && !!D.FPArmorBurst && D.FPArmorBurst.on();
      for (let i = 0; i < hidGuns.length; i += 2) {
        const q = hidGuns[i];
        q.tslugOld = false;
        if (q.gain === 0) q.gain = hidGuns[i + 1];
      }
      if (abOn) {
        for (const q of hidFire) { if (q.aburst) ab.flames.push(q); else ab.bursts.push(q); }
        if (hidFire.length && ab.host.shown() && ab.host.smoke.flames) {
          const out = ab.host.smoke.flames;
          for (const q of hidFire) if (q.aburst && q.t > 0 && q.a > 0.005 && !out.includes(q)) out.push(q);
        }
      }
      hidPuffs.length = hidGlow.length = hidBits.length = hidJets.length = hidGuns.length = hidFire.length = lamps.length = glowSlots.length = 0;
      insetOn = false; bigMarks = true;
      if (had && !rehearsal && host.shown()) { guns.update(0, cam); ejecta.update(0, cam); smoke.update(0, cam); }
    }
    function clear() {
      strip();
      bigMarks = false; hidTrails.length = 0; cutBig = cutSmall = null;
      hidPuffs.length = hidGlow.length = hidBits.length = hidJets.length = hidGuns.length = hidFire.length = lamps.length = glowSlots.length = marks.length = 0;
      shots = new WeakMap(); insetOn = false; digging = null;
    }
    function inset(v) {
      if (v) { if (!bigMarks && (lamps.length || glowSlots.length || hidBits.length || marks.length)) { lift(); showGlow(true); showBits(true); insetOn = true; showMarks(false); } }
      else if (insetOn) { insetOn = false; lay(); showGlow(false); showBits(false); showMarks(true); }
    }

    let hit0 = null;
    let ab0 = null;
    function burstSys() {
      if (host.burst) return host.burst();
      const ab = D.FPArmorBurst && D.FPArmorBurst.sys ? D.FPArmorBurst.sys() : null;
      if (ab && ab.host && ab.host.guns === guns) ab0 = ab;
      return ab0;
    }
    if (!rehearsal) burstSys();
    if (!rehearsal) {
      hit0 = guns.hit;
      guns.hit = onHit;
      const gUp0 = guns.update;
      guns.update = function (dt, e) {
        if (hidFire.length) {
          const ab = burstSys(), abOn = !!ab && !!D.FPArmorBurst && D.FPArmorBurst.on();
          if (!abOn) hidFire.length = 0;
          else if (dt > 0) try { rollHidden(ab, dt, e); } catch (err) { drop(err); }
        }
        if (hidGuns.length) {
          for (let i = 0; i < hidGuns.length; i += 2) if (hidGuns[i].gain !== 0) { hidGuns[i + 1] = hidGuns[i].gain; hidGuns[i].gain = 0; }
        }
        return gUp0.apply(this, arguments);
      };
      // Shell bursts count what is aloft, so ours step aside while they are thrown.
      const eBurst = ejecta.burst;
      if (eBurst) ejecta.burst = function () {
        if (!jets) return eBurst.apply(this, arguments);
        aside.length = 0;
        for (let i = 0; i < ejecta.list.length; i++) if (ejecta.list[i].tslug) aside.push(ejecta.list[i]);
        prune(ejecta.list, (q) => !q.tslug);
        try { return eBurst.apply(this, arguments); } finally {
          for (let i = 0; i < aside.length && ejecta.list.length < 480; i++) ejecta.list.push(aside[i]);
          aside.length = 0;
        }
      };
      const gClear = guns.clear;
      guns.clear = function () {
        hidGuns.length = hidFire.length = 0; sparks = 0;
        return gClear.apply(this, arguments);
      };
      const sUp = smoke.update;
      smoke.update = function (dt, e) {
        if (!hidPuffs.length || !on()) return sUp.apply(this, arguments);
        for (let i = 0; i < hidPuffs.length; i++) { const q = hidPuffs[i]; was[i] = q.only; q.only = 1; }
        try { return sUp.apply(this, arguments); } finally {
          for (let i = 0; i < hidPuffs.length; i++) hidPuffs[i].only = was[i];
        }
      };
      const spawn = host.glow.spawn, gUp = host.glow.update;
      glowGeo = (host.group.children.find((o) => o.geometry && o.geometry.attributes && o.geometry.attributes.iStretch) || {}).geometry || null;
      host.glow.spawn = function (q) {
        if (catching && q && !q.lane) { q.tslugOld = true; hidGlow.push(q); }
        return spawn.apply(this, arguments);
      };
      host.glow.update = function () {
        glowSlots.length = 0;
        const r = gUp.apply(this, arguments);
        if (!hidGlow.length || !glowGeo) return r;
        try {
          const a = glowGeo.attributes.iCol.array, pos = glowGeo.attributes.iPos.array, n = glowGeo.instanceCount;
          let j = 0;
          for (const q of hidGlow) {
            if (!q.tslugOld || q.age >= q.life) continue;
            const x = Math.fround(q.x), y = Math.fround(q.y), z = Math.fround(q.z);
            for (let i = j; i < n; i++) if (pos[i * 3] === x && pos[i * 3 + 1] === y && pos[i * 3 + 2] === z) { glowSlots.push(i, a[i * 4 + 3]); j = i + 1; break; }
          }
          if (!insetOn) showGlow(false);
        } catch (err) { drop(err); }
        return r;
      };
      const C = host.craters, add = C.add;
      C.add = function (x, z, r, cell, g, age) {
        const d = digging, old = !d && age > 0 && r < 3 && on();
        if (!d && !old) {
          const r0 = add.apply(this, arguments);
          if (marks.length) try { cutMarks(); } catch (e) { drop(e); }
          return r0;
        }
        const out = add.apply(this, arguments);
        try {
          const size = markSize(r, d ? d.kind : host.bed(x, z)), a = (x * 12.9898 + z * 78.233) % TAU, was = ways.get(spot(x, z));
          const fx = d ? d.fx : was ? was[0] : Math.cos(a), fz = d ? d.fz : was ? was[1] : Math.sin(a);
          if (d) { if (ways.size > 120) ways.delete(ways.keys().next().value); ways.set(spot(x, z), [fx, fz, d.ox, d.oz]); }
          gouge(x, z, fx, fz, g, size / r, d ? d.ox : was ? was[2] : 0, d ? d.oz : was ? was[3] : 0);
          if (d) stats.marks++;
        } catch (e) { drop(e); }
        return out;
      };
      const cUp = C.update;
      C.update = function () {
        const r = cUp.apply(this, arguments);
        if (marks.length && !bigMarks && !insetOn) try { pitMarks(true); } catch (e) { drop(e); }
        return r;
      };
    }

    function watch(fx) {
      const up = fx.update, cl = fx.clear, look = fx.overheadLook, over = fx.setOverhead, air = fx.setAir, view = fx.setView;
      const leave = () => { try { restore(); shots = new WeakMap(); } catch (e) { drop(e); } };
      fx.update = function (dt) {
        if (lamps.length) lift();
        try {
          if (!on()) { if (!bigMarks && puffs.length + jets + sparks + hidPuffs.length + hidGuns.length + lamps.length + marks.length > 0) restore(); }
          else { if (bigMarks) { bigMarks = false; showMarks(true); } step(dt); }
        } catch (e) { drop(e); }
        const r = up.apply(this, arguments);
        if (jets || sparks) tally();
        if (puffs.length) prune(puffs, young);
        if (lamps.length) try { if (on()) lay(); else restore(); } catch (e) { drop(e); }
        return r;
      };
      fx.clear = function () { try { clear(); } catch (e) { drop(e); } return cl.apply(this, arguments); };
      fx.overheadLook = function () {
        try { inset(true); } catch (e) { drop(e); }
        const o = look.apply(this, arguments), done = o.done;
        o.done = function () {
          const r = done.apply(this, arguments);
          try { inset(false); } catch (e) { drop(e); }
          return r;
        };
        return o;
      };
      fx.setOverhead = function (v) { if (v) leave(); return over.apply(this, arguments); };
      fx.setAir = function (v) { if (v) leave(); return air.apply(this, arguments); };
      fx.setView = function (c, h, u) { if (!u) leave(); return view.apply(this, arguments); };
    }

    return { ground, armor, inGround, bare, hullLamp, note, from, restore, clear, watch, inset, puffs, hidPuffs, hidGuns, hidFire, hidGlow, lamps, marks, host,
      hideTrail, step, get busy() { return puffs.length + jets + sparks > 0; }, get jets() { return jets; }, get sparks() { return sparks; },
      get last() { return lastStrike; }, setEye(e) { cam = e; }, setPuff(P) { Puff = P; } };
  }

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const s of live) try { s.restore(); } catch (e) { /* the older bursts go on */ }
  }

  function create(host) {
    try {
      if (!host || !host.smoke || !host.guns || !host.ejecta || !host.glow || !host.lights || !host.bits || !host.craters || !host.group) return null;
      if (!Array.isArray(host.smoke.list) || !Array.isArray(host.guns.list) || !Array.isArray(host.ejecta.list)) return null;
      const sys = make(host, false);
      live.add(sys);
      last = sys;
      return sys;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of boarding: rehearses every course and names the meshes that draw them. */
  function prepare(group) {
    if (!api.on() || !D.FPGunfire || !D.FPEjecta) return [];
    const keep = dice, lc = lastCourse, lp = lastPlate, kb = bag.slice();
    try {
      if (!stats.prepared) {
        let bed = 'sand';
        const G = { dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3], grain: [0.6, 0.45, 0.3] };
        const sys = make({ smoke: { list: [], extra: 0 }, guns: { list: [] }, ejecta: { list: [] }, lights: [], bits: [], shown: () => true, groundAt: () => 0, bed: () => bed, tint: () => G }, true);
        sys.setPuff(class { constructor(o) { Object.assign(this, o); } });
        sys.setEye({ x: 0, y: 3, z: 25 });
        for (bed of ['sand', 'spice', 'soil', 'pebbles', 'bedrock']) sys.ground(0, 0, 0, 1, 0, false);
        for (let i = 0; i < 4; i++) sys.armor({ x: 5, y: 1.5, z: 0, nx: -1, ny: 0.15, nz: 0, size: 1, own: i === 3 }, 1, 0);
        sys.step(0.02);
        if (!sys.puffs.length || !sys.jets || !sys.sparks) throw new Error('tankslug: rehearsal drew nothing');
        sys.clear();
      }
      const kids = (group && group.children) || [];
      const out = kids.filter((o) => o.name === 'gunfire' || o.name === 'ejecta').concat(kids.filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE).slice(0, 1));
      stats.prepared++;
      stats.meshes = out.length;
      return out;
    } catch (e) { drop(e); return []; } finally { dice = keep; lastCourse = lc; lastPlate = lp; bag = kb; }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('tankslug') === '0'; } catch (e) { off = false; }
  const api = {
    T, CAP, BEDS, COURSES, PLATES, create, prepare, drop, failed: false, error: '', stats,
    get off() { return off; },
    set off(v) { off = !!v; if (off) for (const s of live) try { s.restore(); } catch (e) { drop(e); } },
    on: () => !off && !api.failed,
    reseed(n) { dice = (Math.abs(n | 0) % 2147483646) || 7275; for (let i = 0; i < 3; i++) rand(); lastCourse = lastPlate = -1; bag = []; },
    sys: () => last,
  };
  D.FPTankSlug = api;
})(typeof window !== 'undefined' ? window : globalThis);
