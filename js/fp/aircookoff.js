/* global Dune2 */
/**
 * Ammunition cooking off inside a burning wreck, seen from the ornithopter.
 *
 * The plain cook-off of js/fp/effects.js is one round puff of fire. Here the rounds go off
 * in ragged bursts: billowing jets of flame are driven from the openings of the hull, fine sparks
 * and a few stray tracers are thrown out, and the soot they leave joins the column.
 * Each cook-off follows one of several courses, never the same one twice running.
 *
 * Drawn through the instances of js/fp/airguns.js, the rolling fire of js/fp/fuelfire.js,
 * the flame cards of js/fp/wreckfire.js and the column look of js/fp/airfire.js. The plain cook-off is kept for the inset.
 * Off with D.AirCookOff.off = true or ?aircookoff=0. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, LENS = 1 / Math.tan((35 * Math.PI) / 180);
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9248, prev = -1;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const fin = (v) => Number.isFinite(v);
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

  const SPARK = 0;
  const CAP = { cooks: 6, spare: 2, cards: 240, soot: 28, flames: 64, guns: 1700 };
  const T = { jet: 3.6, heat: 1.35, full: 1.18, spark: 0.07, sparks: 0.85, tracer: 0.08, soot: 0.14, sootR: 1.9, sootLife: 1.9, curl: 0.36 };
  const COURSES = ['belt', 'shell', 'torch', 'flank', 'chain'];
  const stats = { wrecks: 0, critical: 0, loose: 0, thinned: 0, skipped: 0, refused: 0, prepared: 0, meshes: 0, peakCooks: 0, peakCards: 0, peakSoot: 0, peakFlames: 0, belt: 0, shell: 0, torch: 0, flank: 0, chain: 0 };
  const live = new Set();
  let last = null;
  const world = () => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null);
  const SOOT = [0.035, 0.031, 0.028];

  /** Soot drawn as the column is, fading in and out smoothly. */
  function putSoot(p, m, A) {
    const M = p.air, t = p.age / p.life;
    const ok = D.FPAirFire.put(p, m, A);
    if (!ok) return false;
    const j = m * 4;
    A.iCol[j + 3] *= smooth(0, 0.12, p.age) * (1 - smooth(0.45, 1, t));
    A.iB[j + 2] = Math.max(A.iB[j + 2], M.glow * (1 - smooth(0.05, 0.7, p.age)));
    A.iB[j + 3] = Math.max(A.iB[j + 3], 0.35 + 0.4 * t);
    A.iD[j + 3] = 0.4;
    return true;
  }

  function nextCourse() {
    let k = Math.floor(rand() * COURSES.length);
    if (k === prev) k = (k + 1 + Math.floor(rand() * (COURSES.length - 1))) % COURSES.length;
    prev = k;
    return COURSES[k];
  }

  /** The openings of a hull in the world. Those of the flanks come out to the outer plate. */
  function openings(obj, F) {
    const P = F ? F.P : D.FPWreckFire.plan(obj);
    obj.updateMatrixWorld(true);
    const e = obj.matrixWorld.elements, U = obj.userData || {}, half = U.half || 1.5, len = U.len || 6;
    const list = P.vents.slice();
    for (const o of U.vents || []) if (!o.top && o.at[1] > 0.6 && o.n) list.push({ at: [o.at[0], o.at[1] + (o.h || 0.3) * 0.1, o.at[2]], n: o.n, side: true, real: true });
    const mounts = D.FPWW1 && D.FPWW1.mounts ? D.FPWW1.mounts(obj) : [];
    for (const m of mounts) if (m.arc) list.push({ at: [m.t.position.x, m.t.position.y + 0.15, m.t.position.z], n: [-Math.sin(m.arc[0]), -Math.cos(m.arc[0])], side: true, real: true });
    // Blown hatches at the ends of the hull, for when both flanks face the eye.
    for (const s of [-1, 1]) list.push({ at: [0, (U.height || 2.5) * 0.5, s * len * 0.45], n: [0, s], side: true, end: true });
    return list.map((v, i) => {
      let [x, y, z] = v.at;
      const spill = !!v.side && Math.hypot(v.n[0], v.n[1]) < 0.8;
      if (v.side) {
        const k = Math.hypot(v.n[0], v.n[1]) || 1, a = v.n[0] / k, b = v.n[1] / k;
        const edge = Math.min(Math.abs(a) > 0.1 ? half / Math.abs(a) : 9, Math.abs(b) > 0.1 ? (len * 0.5) / Math.abs(b) : 9);
        const out = x * a + z * b, want = edge * (spill ? 0.85 : 0.8);
        if (out < want) { x += a * (want - out); z += b * (want - out); }
        if (spill) y -= 0.25;
      }
      let nx = e[0] * v.n[0] + e[8] * v.n[1], nz = e[2] * v.n[0] + e[10] * v.n[1];
      const l = Math.hypot(nx, nz);
      if (l > 1e-4) { nx /= l; nz /= l; }
      return { x: e[0] * x + e[4] * y + e[8] * z + e[12], y: e[1] * x + e[5] * y + e[9] * z + e[13], z: e[2] * x + e[6] * y + e[10] * z + e[14], nx, nz, side: !!v.side, spill, end: !!v.end, i };
    });
  }

  /** host: { smoke, glow, guns, fires, wind, budget, groundAt, shown(), plain(x, y, z), world()? } */
  function make(host, rehearsal) {
    const list = [], cards = [], flames = [], soot = [], kept = [], keptSparks = [], slots = [], hidden = [];
    const guns = host.guns, wind = host.wind || { x: 0, z: 0 };
    let cam = { x: 0, y: 0, z: 0 }, zoom = 1, keeping = false, sparkGeo = null, insetOn = false;
    const W = () => (host.world ? host.world() : world());

    function gun(kind, x, y, z, o) {
      if (cards.length >= CAP.cards || guns.list.length >= CAP.guns) return null;
      const p = Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 0, f1: 0, pull: 2.2, cover: 0.6, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0, cook: true, fin: 0.03, ph: rand() * 20 }, o);
      p.g0 = p.gain; p.gain = 0;
      guns.list.push(p);
      cards.push(p);
      return p;
    }

    /** Which hull this cook-off comes from. */
    function source(x, y, z) {
      const w = W() || {}, R = w.remains || [];
      let r = null;
      for (let i = R.length - 1; i >= 0; i--) {
        const q = R[i];
        if (q.man || !q.spots || !q.v || !q.v.obj) continue;
        const s = q.spots[0];
        if (Math.abs(s.x - x) < 0.05 && Math.abs(s.z - z) < 0.05) { r = q; break; }
      }
      if (r) {
        let F = host.fires ? host.fires.glowAt(r.v.obj.position.x, r.v.obj.position.z) : null;
        if (F && F.r !== r) F = null;
        const obj = r.v.obj, P = F ? F.P : D.FPWreckFire.plan(obj);
        return { kind: 'wrecks', r, F, vents: openings(obj, F), scale: P.scale * Math.max(0.8, Math.min(1.5, obj.scale.x)), cx: obj.position.x, cz: obj.position.z };
      }
      // A critical hit on a live tank: the rounds go off behind the struck plate.
      const v = D.FPAirGuns && D.FPAirGuns.hullAt ? D.FPAirGuns.hullAt(x, z, 5, w.units, null) : null;
      if (v) {
        const o = v.obj.position, d = unit(x - o.x, 0, z - o.z), vs = openings(v.obj, null);
        return { kind: 'critical', r: null, F: null, obj: v.obj, ox: o.x, oy: o.y, oz: o.z, scale: 0.85, cx: o.x, cz: o.z,
          vents: [{ x, y, z, nx: d[0], nz: d[2], side: true, i: 0 }, vs[1], { x: x + d[0] * 0.2, y: y + 0.3, z: z + d[2] * 0.2, nx: d[0], nz: d[2], side: true, i: 2 }, ...vs.slice(2).filter((v) => !v.end)] };
      }
      const a = rand() * TAU;
      return { kind: 'loose', r: null, F: null, scale: 0.85, cx: x, cz: z, vents: [{ x, y, z, nx: 0, nz: 0, side: false, i: 0 }, { x: x + Math.cos(a) * 0.8, y, z: z + Math.sin(a) * 0.8, nx: 0, nz: 0, side: false, i: 1 },
        { x: x + Math.cos(a) * 1.1, y: y - 0.4, z: z + Math.sin(a) * 1.1, nx: Math.cos(a), nz: Math.sin(a), side: true, i: 2 },
        { x: x - Math.cos(a) * 1.1, y: y - 0.4, z: z - Math.sin(a) * 1.1, nx: -Math.cos(a), nz: -Math.sin(a), side: true, i: 3 }] };
    }

    /** Keeps a jet from the flank heading outward and upward. */
    function outward(V, d) {
      const o = d[0] * V.nx + d[2] * V.nz, s = -d[0] * V.nz + d[2] * V.nx;
      const a = Math.max(0.5, o), b = Math.max(-0.3 * a, Math.min(0.3 * a, s));
      return unit(V.nx * a - V.nz * b, Math.max(0.5 * a, Math.min(1.1 * a, d[1])), V.nz * a + V.nx * b);
    }
    /** The way a jet leaves vent V. Jets from the deck lean across the view, so that they read from above. */
    function aim(C, V, lean) {
      if (V.side) {
        const cx = Math.cos(C.across), cz = Math.sin(C.across), k = V.nx * cx + V.nz * cz, sg = Math.abs(k) > 0.2 ? Math.sign(k) : rand() < 0.5 ? 1 : -1;
        const b = 0.25 * (1 - Math.abs(k));
        return outward(V, [V.nx + cx * sg * b + rnd(0.12), rr(0.6, 0.75) + 0.3 * (1 - Math.abs(k)), V.nz + cz * sg * b + rnd(0.12)]);
      }
      // Away from the steady fire, which would swallow it.
      const M = C.vents[0] === V ? C.vents[1] : C.vents[0], k = (V.x - M.x) * Math.cos(C.across) + (V.z - M.z) * Math.sin(C.across);
      const away = Math.abs(k) > 0.3 && rand() < 0.85 ? k > 0 : rand() < 0.5;
      const a = C.across + (away ? 0 : Math.PI) + rnd(0.4);
      const l = lean * rr(1.3, 1.9);
      return unit(Math.cos(a) * l, 1, Math.sin(a) * l);
    }

    function schedule(C) {
      const V = C.vents, top = [V[0], V[1]];
      // A flank opening that can be seen, and that vents across the view rather than at it.
      const score = (v) => {
        const dx = cam.x - v.x, dz = cam.z - v.z, f = (v.nx * dx + v.nz * dz) / (Math.hypot(dx, dz) || 1), k = Math.abs(v.nx * Math.cos(C.across) + v.nz * Math.sin(C.across));
        return (f < -0.25 ? -2 + f : 0.5 * f) + 1.5 * k - (v.spill ? 0.15 : 0) - (v.i > 3 ? 0.08 : 0) - (v.end ? 0.15 : 0);
      };
      const all = V.slice(2).filter((v) => v.side).sort((a, b) => score(b) - score(a));
      const sides = [all[0], all.find((v) => v.nx * all[0].nx + v.nz * all[0].nz < 0.5) || all[1] || all[0]];
      if (sides[0].end) { const e = all.find((v) => !v.end); if (e && score(e) > 0.6) sides[1] = e; }
      const main = rand() < 0.6 ? top[1] : top[0], other = main === top[0] ? top[1] : top[0];
      const mainDir = aim(C, main, 1.1), sideDir = aim(C, sides[0], 1);
      const pop = (t, v, d, len, life, o) => C.pops.push(Object.assign({ t, v, d, len, life, sparks: 6, tracers: 0, soot: 0, torch: false, surge: false }, o));
      const wob = (d, k, v) => { const e = unit(d[0] + rnd(k), d[1] + rnd(k * 0.5), d[2] + rnd(k)); return v && v.side ? outward(v, e) : e; };
      const L = T.jet * C.s;
      let t = 0;
      if (C.course === 'belt') {
        // A belt of small rounds: quick pops in clumps, and tracers getting away.
        const n = Math.max(3, Math.round(rr(6, 9) * (0.5 + 0.5 * C.share))), beltDir = aim(C, main, 1.1);
        for (let i = 0; i < n; i++) {
          const k = rand(), v = i === 0 || k < 0.5 ? main : k < 0.8 ? sides[0] : other;
          pop(t, v, wob(v === main ? beltDir : v === sides[0] ? sideDir : aim(C, v, 1.1), 0.3, v), L * (i === 0 || i === 3 ? rr(1.15, 1.3) : rr(0.7, 0.95)), rr(0.14, 0.2),
            { sparks: rr(4, 7), tracers: i === 0 ? 2 : rand() < 0.5 ? 1 : 0, soot: i % 3 === 0 ? 1 : 0 });
          t += rand() < 0.25 ? rr(0.12, 0.2) : rr(0.04, 0.09);
        }
      } else if (C.course === 'shell') {
        // One heavy round, venting from two openings at once, and a weaker one after it.
        pop(0, main, mainDir, L * rr(1.15, 1.3), rr(0.32, 0.38), { sparks: 14, tracers: 2, soot: 1 });
        pop(rr(0.02, 0.05), sides[0], sideDir, L * rr(0.7, 0.9), rr(0.2, 0.26), { sparks: 7, soot: 0 });
        pop(rr(0.08, 0.14), other, aim(C, other, 0.8), L * rr(0.5, 0.6), rr(0.18, 0.24), { sparks: 5 });
        t = rr(0.28, 0.33);
        pop(t, sides[0], wob(sideDir, 0.3, sides[0]), L * rr(0.85, 1.0), rr(0.26, 0.3), { sparks: 8, tracers: 1, soot: 0 });
        pop(t + rr(0.07, 0.12), main, wob(mainDir, 0.35, main), L * rr(0.65, 0.8), 0.2, { sparks: 4, tracers: 1 });
      } else if (C.course === 'torch') {
        // Propellant burning under pressure: a long, sputtering jet.
        const v = rand() < 0.65 ? main : sides[0], d = v === main ? aim(C, v, 1.05) : sideDir;
        pop(0, v, d, L * rr(1.0, 1.15), rr(0.65, 0.8), { sparks: 6, soot: 1, torch: true, tracers: 2 });
        pop(rr(0.1, 0.18), v === main ? sides[0] : main, v === main ? sideDir : mainDir, L * rr(0.5, 0.65), rr(0.25, 0.32), { sparks: 5, soot: 0 });
        pop(rr(0.3, 0.45), other, aim(C, other, 1.1), L * rr(0.6, 0.75), 0.18, { sparks: 6, tracers: 1 });
              } else if (C.course === 'flank') {
        // Both flanks vent in turn, outward and upward.
        const d2 = aim(C, sides[1], 1);
        pop(0, sides[0], sideDir, L * rr(1.1, 1.25), rr(0.28, 0.34), { sparks: 10, tracers: 2, soot: 1 });
        pop(rr(0.06, 0.1), sides[1], d2, L * rr(0.6, 0.8), rr(0.2, 0.26), { sparks: 6, soot: 0 });
        pop(rr(0.12, 0.2), main, aim(C, main, 0.9), L * rr(0.5, 0.65), 0.22, { sparks: 5, tracers: 1, soot: 0 });
        t = rr(0.25, 0.35);
        for (let i = 0; i < 2; i++) {
          const k = i % 2;
          pop(t, sides[k], wob(k ? d2 : sideDir, 0.3, sides[k]), L * rr(0.75, 1.0), rr(0.18, 0.26), { sparks: 5, tracers: i === 0 || rand() < 0.6 ? 1 : 0, soot: i === 1 ? 1 : 0 });
          t += rr(0.06, 0.17);
        }
      } else {
        // A lone pop, a pause, and then the rack goes.
        pop(0, main, mainDir, L * rr(1.15, 1.3), rr(0.28, 0.32), { sparks: 8, tracers: 2, soot: 1 });
        t = rr(0.15, 0.21);
        const vs = [other, sides[0], main, sides[1], main];
        for (let i = 0; i < 5; i++) {
          const v = vs[i];
          pop(t, v, aim(C, v, 1.0), L * (i === 2 ? 1.1 : rr(0.55, 0.8)), i === 2 ? 0.3 : rr(0.14, 0.2), { sparks: i === 2 ? 10 : 5, tracers: i % 2, soot: i === 2 ? 1 : 0 });
          t += rr(0.04, 0.1);
        }
      }
      // What is left in the rack: a lingering surge or a few later pops.
      const late = C.course === 'flank' ? sides[0] : other;
      const surge = (t0, v, k) => pop(t0, v, aim(C, v, 1.2), L * k, rr(0.36, 0.42), { sparks: 7, tracers: 1, surge: true, soot: 0 });
      const straggle = (t0, v, k, tr) => pop(t0, v, aim(C, v, 1.2), L * k, rr(0.22, 0.28), { sparks: 5, tracers: tr });
      if (C.course === 'shell' || C.course === 'chain') {
        t = rr(0.56, 0.62);
        surge(t, late, rr(0.9, 1.0));
        straggle(t + rr(0.08, 0.18), sides[0], rr(0.75, 0.85), 1);
        straggle(t + rr(0.35, 0.5), main, rr(0.5, 0.65), 0);
      } else if (C.course === 'torch') {
        t = rr(0.58, 0.66);
        surge(t, late, rr(0.85, 1.0));
        straggle(t + rr(0.07, 0.13), sides[0], rr(0.7, 0.85), 1);
      } else {
        t = rr(0.64, 0.68);
        straggle(t, late, rr(0.95, 1.05), 1);
        t += rr(0.05, 0.09);
        straggle(t, C.course === 'flank' ? other : sides[0], rr(0.75, 0.85), 1);
        straggle(t + rr(0.12, 0.3), late, rr(0.6, 0.8), rand() < 0.5 ? 1 : 0);
      }
      if (C.kind !== 'wrecks') {
        // A critical hit is over sooner.
        C.pops = C.pops.filter((p) => p.t < 0.4);
        C.pops[0].v = V[0]; C.pops[0].d = aim(C, V[0], 0.6);
      }
      if (C.share < 0.5 && C.pops.length > 4) C.pops = C.pops.filter((p, i) => i < 2 || i % 2 === 0 || p.surge);
      C.pops.sort((a, b) => a.t - b.t);
      C.end = 0;
      for (const p of C.pops) C.end = Math.max(C.end, p.t + p.life);
    }

    function sparks(C, x, y, z, d, n, v) {
      const k = Math.max(1, Math.round(n * C.share * T.sparks)), fan = [0, 1, 2].map(() => unit(d[0] + rnd(0.7), d[1] + rnd(0.4) + 0.1, d[2] + rnd(0.7)));
      for (let i = 0; i < k; i++) {
        const f = fan[i % 3], slow = i % 3 === 0;
        let e = unit(f[0] + rnd(0.5), f[1] + rnd(0.45) + 0.1, f[2] + rnd(0.5));
        if (v && v.side) { const o = e[0] * v.nx + e[2] * v.nz; if (o < 0.2) e = unit(e[0] + v.nx * (0.4 - 2 * o), e[1], e[2] + v.nz * (0.4 - 2 * o)); }
        const sp = (slow ? rr(7, 15) : rr(12, 36)) * (0.8 + 0.2 * C.s), w = T.spark * (0.45 + 0.8 * rand() * rand()), o = rr(0, 2.2);
        gun(SPARK, x + d[0] * o + rnd(0.2), y + d[1] * o + rnd(0.2), z + d[2] * o + rnd(0.2), { vx: e[0] * sp, vy: Math.max(0.5, e[1] * sp), vz: e[2] * sp, s0: w, s1: w * 0.6, l0: rr(0.015, 0.05), l1: 1,
          age: -rr(0, 0.08) * rand(), life: slow ? rr(0.55, 1.1) : rr(0.25, 0.65), gain: rr(0.55, 1.1) * C.far, heat: rr(0.85, 1.1), cool: 0.55, drag: rr(1.2, 2.8), grav: 11, g: C.g, cover: 0.55, hold: 0.5, plate: d, fin: 0.03 });
      }
    }

    /** A loose tracer. Some are short and dim, some long and bright, and some tumble away in a curve. */
    function tracer(C, x, y, z, d, v, wait) {
      const e0 = unit(d[0] + rnd(0.9), Math.max(0.3, d[1] + rr(-0.3, 0.5)), d[2] + rnd(0.9)), e = v.side && e0[0] * v.nx + e0[2] * v.nz < 0.3 ? outward(v, e0) : e0;
      const kind = (C.strays++) % 4, bent = kind === 0 || kind === 2, long = kind === 1 || kind === 2;
      const sp = long ? rr(16, 28) : rr(9, 20), w = T.tracer * (long ? rr(0.7, 1.0) : rr(0.5, 0.85));
      const len = long ? rr(2.2, 3.5) : rr(0.5, 1.4), sg = rand() < 0.5 ? 1 : -1;
      const gain = (long ? rr(0.65, 0.9) : rr(0.35, 0.55)) * C.far, life = long ? rr(0.35, 0.7) : rr(0.18, 0.5);
      const delay = wait + (rand() < 0.3 ? 0 : rr(0.02, 0.2) * rand() + (rand() < 0.2 ? rr(0.1, 0.2) : 0));
      const f = { x, y, z, vx: e[0] * sp, vy: e[1] * sp, vz: e[2] * sp, drag: rr(0.8, 2.4), grav: rr(7, 14), curve: bent ? sg * rr(3, 5.5) : rnd(0.6), bend: bent ? -rr(2, 5) : 0,
        seg: bent ? rr(0.05, 0.08) : len / sp, wob: rr(0, 3), flick: rand() < 0.6 ? rr(0.3, 0.6) : 0.1, hz: rr(15, 50), trail: [[x, y, z, 0]], t: 0, v };
      const n = bent ? 3 : 1, heat = rr(0.6, 1.05), cool = rr(0.2, 0.55), ph = rand() * 20, hold = rr(0.35, 0.7);
      if (bent) f.seg = Math.max(0.05, Math.min(0.09, (len + 1.8) / sp / 3));
      else f.seg /= 1.5;
      for (let i = 0; i < n; i++) {
        const k = [1, 0.9, 0.7][i];
        gun(SPARK, x, y, z, { vx: f.vx, vy: f.vy, vz: f.vz, s0: w * (1 - i * 0.12), s1: w * 0.6, l0: f.seg, l1: 1, age: -delay, life, gain: gain * k, heat: heat - i * 0.06, cool,
          g: C.g, cover: 0.6, hold, fin: 0.04, stray: true, fly: f, part: i, ph, pull: 0.8 });
      }
    }
    function fly(f, dt) {
      const dr = Math.exp(-f.drag * dt), c = Math.cos(f.curve * dt), q = Math.sin(f.curve * dt), vx = f.vx;
      f.vx = (vx * c - f.vz * q) * dr; f.vz = (vx * q + f.vz * c) * dr;
      const h = Math.hypot(f.vx, f.vz) || 1e-3, sp = Math.hypot(h, f.vy), a = Math.max(-1.3, Math.min(1.3, Math.atan2(f.vy, h) + f.bend * dt));
      f.vx *= (sp * Math.cos(a)) / h; f.vz *= (sp * Math.cos(a)) / h;
      f.vy = sp * Math.sin(a) - f.grav * dt;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      f.t += dt;
      f.trail.push([f.x, f.y, f.z, f.t]);
      while (f.trail.length > 2 && f.t - f.trail[1][3] > f.seg * 3.5) f.trail.shift();
    }
    function trailAt(f, t, o) {
      const R = f.trail;
      let i = R.length - 1;
      while (i > 0 && R[i - 1][3] > t) i--;
      const a = R[Math.max(0, i - 1)], b = R[i], k = b[3] > a[3] ? clamp01((t - a[3]) / (b[3] - a[3])) : 1;
      o[0] = mix(a[0], b[0], k); o[1] = mix(a[1], b[1], k); o[2] = mix(a[2], b[2], k);
      return o;
    }
    const A0 = [0, 0, 0], A1 = [0, 0, 0];
    function stray(p, age, dt) {
      const f = p.fly;
      if (age <= 0) { p.gain = 0; return; }
      if (p.part === 0) fly(f, Math.min(dt, age));
      const t0 = f.t - p.part * f.seg;
      trailAt(f, t0, A0); trailAt(f, t0 - f.seg * 1.6, A1);
      const s = f.seg * 1.5;
      p.x = A0[0]; p.y = A0[1]; p.z = A0[2];
      p.vx = (A0[0] - A1[0]) / s; p.vy = (A0[1] - A1[1]) / s; p.vz = (A0[2] - A1[2]) / s;
      p.l0 = s;
      if (f.t < s) { const k = s / Math.min(s, age + 0.008); p.vx *= k; p.vy *= k; p.vz *= k; }
      const fl = 1 - f.flick * (0.5 + 0.5 * Math.sin(age * f.hz + p.ph) * Math.sin(age * f.hz * 0.37 + p.ph * 2));
      p.gain = t0 > 0.005 ? p.g0 * smooth(0, p.fin, age) * fl : 0;
      if (f.y < p.g + 0.2 && p.life - age > 0.06) p.life = age + 0.06;
    }

    function sootAt(C, x, y, z, d, len) {
      if (soot.length >= CAP.soot || host.smoke.list.length > 2200) return;
      const G = D.FPGunfire, was = G && G.rand;
      const sp = rr(3, 5) * (0.6 + 0.4 * C.s);
      const o = { x: x + d[0] * len * 0.75, y: y + d[1] * len * 0.75 + len * 0.3, z: z + d[2] * len * 0.75, vx: d[0] * sp * 0.6, vy: d[1] * sp * 0.6 + 2.5, vz: d[2] * sp, drag: 1.2, rise: 5.2,
        life: T.sootLife * rr(0.85, 1.15), s0: 0.8 * C.s, s1: T.sootR * rr(0.85, 1.15) * C.s, grow: 3, a: T.soot * rr(0.85, 1.1), c0: SOOT, c1: [0.07, 0.064, 0.06],
        heat: 0.5, burn: 0.8, spin: 0.3, fin: 0.12, g: C.g, lane: 2, wait: 0.12 };
      let p;
      if (G) G.rand = rand;
      try { p = host.smoke.spawn(o); } finally { if (G) G.rand = was; }
      if (!p || p === o) return;
      const sd = rand();
      p.air = { kind: 1, sd, x: C.cx, z: C.cz, col: null, tick: 0, a: rand() * TAU, r: 0.3 + 0.6 * rand(), pick: 0, cook: true, put: putSoot, glow: 0.12 };
      p.lit = C.F;
      soot.push({ p, C });
    }

    const rich = () => !!(D.FPFuelFire && D.FPBlastFire) && (!host.smoke.U || !!(host.smoke.U.blast && host.smoke.U.blast.value) || !!D.FPBlastFire.tex);
    /** One rolling pocket of fire. */
    function billow(J, u, size, o) {
      if (flames.length >= CAP.flames) return null;
      const f = Object.assign({ flame: true, cook: true, fuel: false, aloft: true, J, u, size, x: J.v.x, y: J.v.y, z: J.v.z, w: 1, h: 1, mode: 3, f: rand() * 64, f0: rand() < 0.5 ? 0 : 32, skip: rr(12, 18), fps: rr(28, 40),
        kind: 2 + (rand() < 0.5 ? 4 : 0), lx: 0, lz: 0, tilt: rnd(1.2), spin: J.spin * rr(0.8, 1.6), flip: rand() < 0.5 ? -1 : 1, heat: 1, hot: T.heat, cover: 0.8, seed: rand(), a: 0, str: 1,
        pull: J.v.side ? 0.6 : 1.3, vf: 0, age: 1, glow: 0.8, soot: 0.75, veil: rr(0.6, 0.9), fray: 0.3, bias: 0, key: 0, t: 0, life: J.life, burn: J.life, tall: rr(0.9, 1.25),
        ox: rnd(0.07), oy: rnd(0.06), ph: rand() * 20, role: 1, drift: 1 }, o);
      flames.push(f);
      return f;
    }

    function fire(C, P) {
      const v = P.v, d = P.d, L = P.len, x = v.x + d[0] * 0.1, y = v.y + d[1] * 0.1, z = v.z + d[2] * 0.1;
      if (flames.length > CAP.flames - 6) {
        // The oldest give way to the newest.
        let k = 0;
        for (let i = 0; i < flames.length; i++) if (flames[i].t < flames[i].life * 0.6) flames[k++] = flames[i];
        flames.length = k;
      }
      const room = CAP.flames - flames.length, big = room > 12 && (L > T.jet * C.s * 0.85 || P.torch || P.surge), h = Math.hypot(d[0], d[2]) || 1;
      const side = (d[0] * Math.cos(C.across) + d[2] * Math.sin(C.across)) > 0 ? 1 : -1;
      const J = { v, d, L, life: P.life, rich: rich(), spin: side * rr(1, 2), px: -d[2] / h, pz: d[0] / h, curl: T.curl * rr(0.8, 1.3), torch: P.torch || P.surge, ph: rand() * 20, bend: rnd(0.1), g: C.g, s: C.s };
      const life = P.life + 0.03, full = L * T.full, hot = T.heat + rnd(0.04);
      if (v.side && J.rich && room > 8) {
        // The opening itself: a dark torn mouth around a hot root.
        billow(J, 0, 1.8 * C.s, { fuel: true, role: 0, hot: 0.2, soot: 1.2, life: life + 0.25, burn: 0.1, pull: 0.5, tall: 0.8, fray: 0.5, ox: 0, oy: 0, bias: -0.4, spin: 0 });
      }
      billow(J, 0.08, full * 0.2, { role: 1, hot: hot + 0.05, life: life * 0.9, burn: life * 1.1, bias: 1.2, pull: v.side ? 0.6 : 1.4, ox: 0, oy: 0, tall: 0.95 });
      billow(J, 0.26, full * 0.4, { role: 2, hot: hot + 0.03, life: life * 0.95, burn: life * 1.1, bias: 0.9 });
      if (big || (C.share > 0.6 && room > 8)) billow(J, 0.48 + rnd(0.04), full * rr(0.54, 0.6), { role: 2, hot, life, burn: life, t: -0.015, bias: 0.6, oy: rnd(0.08) });
      billow(J, 0.72, full * rr(0.64, 0.7), { role: 3, hot: hot - 0.05, life: life + 0.03, burn: life, t: -0.025, bias: 0.3, oy: 0.04 });
      if (J.rich && (big || (C.share > 0.8 && room > 8))) billow(J, 0.8, full * rr(0.62, 0.7), { fuel: true, role: 5, hot: 0.75, soot: 0.9, life: life + 0.08, burn: life * 0.7, t: -0.03, bias: -0.1, oy: 0.24, fray: 0.5, tall: 1.1 });
      // A shred torn off its edge.
      if (big && C.share > 0.5) billow(J, rr(0.4, 0.65), full * rr(0.34, 0.42), { role: 4, hot: 1.3, life: life * 0.85, burn: life, t: -0.02, oy: rr(0.16, 0.24), ox: rnd(0.12), bias: 0.5, tall: 1.3 });
      sparks(C, x, y, z, d, P.sparks, v);
      for (let i = 0; i < P.tracers; i++) if (C.share > 0.45 || i === 0) tracer(C, x, y, z, d, v, i * rr(0.04, 0.12));
      for (let i = 0; i < P.soot; i++) if (i === 0 || C.share > 0.7) sootAt(C, x, y, z, d, L * (0.9 + i * 0.25));
      if (J.torch) { P.next = 0.08; P.roll = 0.16; P.J = J; }
    }

    function roll(f, dt) {
      const J = f.J, v = J.v, d = J.d, t = f.t / f.life, b = Math.min(1, f.t / f.burn);
      const go = 1 - Math.exp(-f.t * 24 - 0.4), u = f.u * (0.3 + 0.7 * go), fed = J.torch ? 1 + 0.1 * Math.sin(f.t * 17 + J.ph) : 1;
      const head = f.role === 3 || f.role === 5;
      const lift = J.curl * u * u + (head ? 0.18 : 0.08 * f.u) * t;
      const back = v.side ? 0.04 * u * u : 0.2 * u * u;
      const wob = (f.ox + J.bend * u + 0.05 * u * Math.sin(f.t * 9 + f.ph)) * J.L;
      const along = J.L * u * (1 - back) * fed + (head ? 0.3 * t : 0);
      let s = f.size * (0.6 + 0.4 * go) * (1 + (head ? 0.15 : 0.1) * t) * fed;
      if (f.role === 0) s = f.size;
      f.x = v.x + d[0] * along + J.px * wob;
      f.y = v.y + d[1] * along + (lift + f.oy + 0.04 * u * Math.sin(f.t * 11 + f.ph)) * J.L;
      f.z = v.z + d[2] * along + J.pz * wob;
      if (v.side) {
        // Never back over the armor.
        const o = (f.x - v.x) * v.nx + (f.z - v.z) * v.nz, want = f.role === 0 ? 0.15 : f.role === 1 ? 0.2 : s * 0.25;
        if (o < want) { f.x += v.nx * (want - o); f.z += v.nz * (want - o); }
      }
      f.y = Math.max(f.y, J.g + s * 0.25);
      const fade = smooth(0, 0.06, f.t) * (1 - smooth(J.torch ? 0.7 : 0.5, 1, t));
      f.w = s * (f.role === 2 ? 1.15 : 1); f.h = s * f.tall;
      f.tilt += f.spin * dt;
      f.a = fade;
      if (!f.fuel) {
        f.f = (f.f + dt * f.fps) % 64;
        const k = head ? smooth(0.1, 0.9, b) : smooth(0.5, 1, b);
        f.heat = f.hot - (head ? 0.55 : 0.3) * k;
        f.veil = 0.3 + 0.4 * f.u + (head ? 0.6 : 0.3) * k;
        f.cover = 0.68;
        f.vf = (f.seed * 64 + f.t * 16) % 64;
      } else {
        f.f = f.f0 + Math.min(30.99, f.skip + (30 - f.skip) * b);
        f.heat = f.role === 0 ? 0.15 : f.hot - 0.1 * b - 0.75 * smooth(0.1, 0.9, b);
        f.fray = 0.4 + smooth(0.2, 1, t) * 0.5;
        f.age = 1;
        f.glow = 1.1 * (1 - t);
        f.a = fade * (f.role === 0 ? 1 : 0.85);
        f.vf = (Math.floor(f.seed * 64) + f.t * 10) % 64;
      }
      const k = Math.max(0.1, Math.hypot(f.x - cam.x, f.y - cam.y, f.z - cam.z) - 7 - f.bias);
      f.key = k * k;
      if (!fin(f.key + f.h + f.a)) throw new Error('aircookoff: bad flame');
    }

    function start(x, y, z, eye) {
      if (!fin(x + y + z)) return false;
      cam = eye || cam;
      const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z) / zoom;
      let active = 0;
      for (const c of list) if (c.age < c.end) active++;
      if (active >= CAP.cooks + CAP.spare) { stats.skipped++; return 2; }
      if (active >= CAP.cooks) {
        // Only a nearer one than the rest may use the reserve.
        let far = 0;
        for (const c of list) if (c.age < c.end) far = Math.max(far, c.dist);
        if (dist > far) { stats.skipped++; return 2; }
      }
      const S = source(x, y, z), g = host.groundAt(x, z, y - 2);
      const bud = host.budget ? host.budget() : 1;
      const share = Math.max(0.35, mix(1, 0.5, smooth(1, CAP.cooks, active)) * mix(1, 0.55, smooth(100, 300, dist)) * mix(1, 0.5, smooth(80, 200, cards.length)) * (0.7 + 0.3 * bud));
      if (active >= CAP.cooks && !rehearsal) stats.thinned++;
      const s = S.scale * (1 + Math.min(0.5, Math.max(0, dist - 50) / 200));
      const C = Object.assign(S, { x, y, z, g: fin(g) ? g : y - 2, age: 0, dist, share: active >= CAP.cooks ? 0.35 : share, s, far: 1 + 0.15 * smooth(40, 120, dist),
        across: Math.atan2(cam.z - z, cam.x - x) + Math.PI / 2, course: nextCourse(), pops: [], i: 0, end: 0, strays: Math.floor(rand() * 4) });
      schedule(C);
      list.push(C);
      if (!rehearsal) { stats[C.kind]++; stats[C.course]++; stats.peakCooks = Math.max(stats.peakCooks, active + 1); }
      return true;
    }

    /** The plain sparks stay in place, unseen from the ornithopter, so that the inset draws them as before. */
    function showSparks(on) {
      if (!slots.length || !sparkGeo) return;
      const a = sparkGeo.attributes.iCol;
      for (let i = 0; i < slots.length; i += 2) if (slots[i] < sparkGeo.instanceCount) a.array[slots[i] * 4 + 3] = on ? slots[i + 1] : 0;
      a.clearUpdateRanges();
      a.addUpdateRange(0, sparkGeo.instanceCount * 4);
      a.needsUpdate = true;
    }
    function holdSparks() {
      if (sparkGeo) return true;
      const g = host.glow, up = guns.mesh && guns.mesh.parent;
      const m = up && up.children.find((o) => o.geometry && o.geometry.attributes && o.geometry.attributes.iStretch && o.geometry.attributes.iCol);
      if (!m || typeof g.update !== 'function' || !m.geometry.attributes.iCol.addUpdateRange) return false;
      sparkGeo = m.geometry;
      const update = g.update;
      g.update = function (dt) {
        slots.length = 0;
        const out = update.call(this, dt);
        if (!keptSparks.length) return out;
        // Found by where they are, which leaves the marks of js/fp/airwallhit.js alone.
        const a = sparkGeo.attributes.iCol.array, pos = sparkGeo.attributes.iPos.array, vel = sparkGeo.attributes.iA.array;
        let k = 0, j = 0;
        for (const q of keptSparks) {
          if (q.age >= q.life) continue;
          keptSparks[k++] = q;
          const x = Math.fround(q.x), y = Math.fround(q.y), z = Math.fround(q.z);
          for (let i = j; i < sparkGeo.instanceCount; i++) {
            if (pos[i * 3] !== x || pos[i * 3 + 1] !== y || pos[i * 3 + 2] !== z || vel[i * 4 + 1] !== Math.fround(q.vx) || a[i * 4 + 3] <= 0) continue;
            slots.push(i, a[i * 4 + 3]); a[i * 4 + 3] = 0; j = i + 1;
            break;
          }
        }
        keptSparks.length = k;
        if (slots.length) showSparks(false);
        return out;
      };
      return true;
    }

    function keep(x, y, z) {
      const puffs = host.smoke.list, n0 = puffs.length, spawn = host.glow.spawn, inPlace = holdSparks();
      host.glow.spawn = function (q) {
        const r = spawn.call(this, q);
        if (inPlace && !q.lane && q.ember == null && q.a > 0) keptSparks.push(q);
        else { q.lane = 1; kept.push(q); }
        return r;
      };
      keeping = true;
      try { host.plain(x, y, z); } finally { host.glow.spawn = spawn; keeping = false; }
      for (let i = n0; i < puffs.length; i++) { puffs[i].lane = 1; kept.push(puffs[i]); }
      guns.used = true;
    }

    function cook(x, y, z, eye) {
      if (keeping || !api.on() || !host.shown()) return false;
      try {
        if (!start(x, y, z, eye)) { stats.refused++; return false; }
      } catch (e) { drop(e); return false; }
      keep(x, y, z);
      return true;
    }

    function strip() {
      let k = 0;
      const out = host.smoke.flames;
      for (let i = 0; i < out.length; i++) if (!out[i].cook) out[k++] = out[i];
      out.length = k; k = 0;
      for (let i = 0; i < guns.list.length; i++) if (!guns.list[i].cook) guns.list[k++] = guns.list[i];
      guns.list.length = k; k = 0;
      const puffs = host.smoke.list;
      for (let i = 0; i < puffs.length; i++) {
        if (puffs[i].air && puffs[i].air.cook) { if (host.smoke.extra > 0) host.smoke.extra--; continue; }
        puffs[k++] = puffs[i];
      }
      puffs.length = k;
      list.length = cards.length = flames.length = soot.length = hidden.length = 0;
    }
    function restore() {
      const had = guns.list.length;
      strip();
      if (guns.list.length !== had && guns.update && host.shown()) guns.update(0, cam);
      for (const q of kept) if (q.lane === 1) q.lane = 0;
      showSparks(true);
      kept.length = keptSparks.length = slots.length = 0;
      insetOn = false;
    }
    function clear() {
      strip();
      kept.length = keptSparks.length = slots.length = 0;
      insetOn = false;
    }

    /** A live tank may drive on. */
    function follow(C) {
      const o = C.obj.position, dx = o.x - C.ox, dy = o.y - C.oy, dz = o.z - C.oz;
      if (!fin(dx + dy + dz) || Math.abs(dx) + Math.abs(dz) > 10) return;
      for (const v of C.vents) { v.x += dx; v.y += dy; v.z += dz; }
      C.ox = o.x; C.oy = o.y; C.oz = o.z;
    }
    function launch(dt, eye) {
      cam = eye || cam;
      const w = rehearsal ? null : W(), e = w && w.camera && w.camera.projectionMatrix && w.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / LENS) : 1;
      let k = 0;
      for (const C of list) {
        if (!fin(C.x + C.y + C.z + C.age)) throw new Error('aircookoff: bad cook-off');
        C.age += dt;
        if (C.obj) follow(C);
        while (C.i < C.pops.length && C.pops[C.i].t <= C.age) fire(C, C.pops[C.i++]);
        for (const P of C.pops) {
          if (!P.J || C.age > P.t + P.life * 0.8) continue;
          if (C.age >= P.t + P.next) {
            P.next += rr(0.06, 0.14);
            sparks(C, P.v.x + P.d[0] * 0.5, P.v.y + P.d[1] * 0.5, P.v.z + P.d[2] * 0.5, P.d, rr(2, 4));
            if (rand() < 0.3) tracer(C, P.v.x, P.v.y, P.v.z, P.d, P.v, 0);
          }
          if (C.age >= P.t + P.roll && flames.length < CAP.flames - 6) {
            // Another pocket driven out through the same jet.
            P.roll += rr(0.16, 0.26);
            billow(P.J, rr(0.55, 0.75), P.len * T.full * rr(0.5, 0.6), { role: 3, hot: T.heat - 0.05, life: rr(0.25, 0.35), burn: 0.3, bias: 0.5, oy: rnd(0.1) });
          }
        }
        if (C.age < C.end + T.sootLife * 1.2) list[k++] = C;
      }
      list.length = k;
      k = 0;
      for (const p of cards) {
        const age = p.age + dt;
        if (age >= p.life) continue;
        cards[k++] = p;
        if (p.fly) stray(p, age, dt);
        else p.gain = p.g0 * smooth(0, p.fin, age);
        if (!fin(p.x + p.y + p.z + p.gain)) throw new Error('aircookoff: bad card');
      }
      cards.length = k;
      if (!rehearsal) stats.peakCards = Math.max(stats.peakCards, k);
    }

    function draw(dt, eye) {
      cam = eye || cam;
      const out = host.smoke.flames;
      let k = 0;
      for (const f of flames) {
        f.t += dt;
        if (f.t >= f.life) continue;
        flames[k++] = f;
        if (f.t <= 0) continue;
        roll(f, dt);
        if (f.a > 0.01) out.push(f);
      }
      flames.length = k;
      if (!rehearsal) stats.peakFlames = Math.max(stats.peakFlames, k);
      k = 0;
      for (const o of soot) {
        const p = o.p;
        if (p.age >= p.life) continue;
        soot[k++] = o;
        if (p.age < 0) continue;
        // Drawn back into the column.
        const C = o.C, root = C.vents[0], up = Math.max(0, p.y - root.y), cx = root.x + wind.x * up * 0.12, cz = root.z + wind.z * up * 0.12;
        const pull = 1.1 * smooth(0.15, 0.8, p.age) * dt;
        p.vx += (cx - p.x) * pull; p.vz += (cz - p.z) * pull;
      }
      soot.length = k;
      if (!rehearsal) stats.peakSoot = Math.max(stats.peakSoot, k);
      if (kept.length > 60) {
        k = 0;
        for (const q of kept) if (q.age < q.life) kept[k++] = q;
        kept.length = k;
      }
    }

    const held = () => list.length + cards.length + flames.length + soot.length + kept.length + keptSparks.length > 0;
    /** Before the gunfire moves. */
    function before(dt, eye) {
      if (!held()) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        launch(dt, eye);
      } catch (e) { drop(e); }
    }
    function update(dt, eye) {
      if (!held()) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        draw(dt, eye);
      } catch (e) { drop(e); }
    }
    function inset(on) {
      const out = host.smoke.flames;
      if (on) {
        if (insetOn) return;
        showSparks(true);
        let k = 0;
        for (let i = 0; i < out.length; i++) {
          if (out[i].cook) { hidden.push(i, out[i]); continue; }
          out[k++] = out[i];
        }
        out.length = k;
        insetOn = true;
      } else if (insetOn) {
        showSparks(false);
        for (let i = 0; i < hidden.length; i += 2) out.splice(hidden[i], 0, hidden[i + 1]);
        hidden.length = 0;
        insetOn = false;
      }
    }
    return { cook, before, update, inset, restore, clear, start, launch, draw, list, cards, flames, soot, kept, keptSparks, host,
      get busy() { return list.length + cards.length + flames.length + soot.length > 0; } };
  }

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const s of live) try { s.restore(); } catch (e) { /* the plain cook-offs go on */ }
  }

  function create(host) {
    try {
      if (!D.FPAirGuns || !D.FPAirFire || !D.FPWreckFire || !host || !host.guns || !host.smoke || !host.fires) return null;
      const sys = make(host, false);
      live.add(sys);
      last = sys;
      return sys;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of takeoff: rehearses every course and names the meshes that draw them. */
  function prepare(group) {
    if (!api.on() || !D.FPAirGuns || !D.FPAirFire || !D.FPWreckFire) return [];
    const d0 = dice, p0 = prev;
    try {
      if (!stats.prepared) {
        const smoke = { list: [], flames: [], extra: 0, spawn(o) { const p = Object.assign({ age: -(o.wait || 0), rot: 0, key: 0, lit: null }, o); this.list.push(p); return p; } };
        const guns = { list: [] };
        const sys = make({ smoke, guns, glow: {}, fires: {}, shown: () => true, groundAt: () => 0, world: () => ({}) }, true);
        const eye = { x: 0, y: 20, z: 60 };
        for (let i = 0; i < COURSES.length; i++) sys.start(i * 10, 2, 0, eye);
        for (let i = 0; i < 8; i++) {
          sys.launch(0.04, eye);
          let k = 0;
          for (const p of guns.list) { p.age += 0.04; if (p.age < p.life) guns.list[k++] = p; }
          guns.list.length = k;
          smoke.flames.length = 0;
          sys.draw(0.04, eye);
          for (const p of smoke.list) p.age += 0.04;
        }
        if (!guns.list.length || !smoke.list.length) throw new Error('aircookoff: rehearsal drew nothing');
        const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iCol: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };
        putSoot(smoke.list[0], 0, A);
      }
      const kids = (group && group.children) || [];
      const out = kids.filter((o) => o.name === 'airguns').concat(kids.filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE).slice(0, 1));
      stats.prepared++;
      stats.meshes = out.length;
      return out;
    } catch (e) { drop(e); return []; } finally { dice = d0; prev = p0; }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('aircookoff') === '0'; } catch (e) { off = false; }
  const api = {
    T, CAP, COURSES, create, prepare, drop, failed: false, error: '', stats,
    get off() { return off; },
    set off(v) {
      off = !!v;
      if (off) for (const s of live) try { s.restore(); } catch (e) { drop(e); }
    },
    on: () => !off && !api.failed,
    reseed(n) {
      dice = 1 + ((Math.imul(Math.abs(n | 0) + 1, 2654435761) >>> 1) % 2147483645);
      prev = -1;
      rand(); rand();
    },
    sys: () => last,
  };
  D.AirCookOff = api;
})(typeof window !== 'undefined' ? window : globalThis);
