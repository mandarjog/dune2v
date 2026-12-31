/* global Dune2 */
/**
 * Ammunition cooking off inside a burning wreck, seen from the tank.
 *
 * The plain cook-off of js/fp/effects.js is one round burst over the engine. Here the rounds go off
 * in ragged courses: billowing jets of fire are driven out of the breaches, hatches, louvres and gun
 * ports of the hull, roll upward and blacken, and light the plate and the ground beside them. Fine
 * sparks and stray tracers get away, and the last of the rack lingers on. A critical hit does the
 * same on a live tank and goes with it.
 *
 * Drawn with the lobes of js/fp/fuelfire.js and the sparks of js/fp/gunfire.js, which js/fp/sparks.js
 * refines. The plain cook-off still runs and is kept for the inset.
 * Off with D.FPTankCookOff.off = true or ?tankcookoff=0. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, LENS = 1 / Math.tan((35 * Math.PI) / 180);
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9263, prev = -1;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const fin = (v) => Number.isFinite(v);
  const unit = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

  const SPARK = 0, CELL = 0.25;
  const CAP = { cooks: 4, spare: 2, flames: 72, sparks: 100, soot: 14, guns: 1300 };
  const T = { jet: 3.7, heat: 1.17, full: 1.15, curl: 0.55, spark: 0.045, sparks: 1.5, tracer: 0.075, soot: 0.32, lamp: 45, reach: 20, rise: 12, fall: 3.5, hull: 1.3 };
  const COURSES = ['belt', 'shell', 'torch', 'flank', 'chain'];
  const SOOT = [0.035, 0.031, 0.028];
  const stats = { wrecks: 0, critical: 0, loose: 0, restored: 0, lost: 0, thinned: 0, skipped: 0, refused: 0, prepared: 0, meshes: 0, peakCooks: 0, peakFlames: 0, peakSparks: 0, peakSoot: 0, belt: 0, shell: 0, torch: 0, flank: 0, chain: 0, breach: 0, hatch: 0, port: 0, deck: 0 };
  const live = new Set();
  let last = null, struck = null;
  const world = () => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null);
  const courses = () => (D.AirCookOff && Array.isArray(D.AirCookOff.COURSES) && D.AirCookOff.COURSES.length === 5 ? D.AirCookOff.COURSES : COURSES);

  function nextCourse() {
    const C = courses();
    let k = Math.floor(rand() * C.length);
    if (k === prev) k = (k + 1 + Math.floor(rand() * (C.length - 1))) % C.length;
    prev = k;
    return C[k];
  }

  // ---------- the outside of a hull ----------
  const roofs = new Map();
  /** The highest plate over each cell of a hull, from its simplest model. */
  function roofOf(obj) {
    const U = obj.userData || {}, key = U.key || U.nation + ':' + U.model;
    if (roofs.has(key)) return roofs.get(key);
    const ext = Math.max(U.len || 6, (U.half || 2) * 2) * 0.5 + 1, n = Math.ceil((ext * 2) / CELL), G = new Float32Array(n * n).fill(-1);
    const lod = obj.children && obj.children[0], parts = [];
    if (lod && lod.isLOD && lod.levels.length) parts.push([lod, 0, 0, 0]);
    for (const t of obj.children || []) {
      if (t.name !== 'turret') continue;
      const l = t.children.find((c) => c.isLOD);
      if (l) parts.push([l, t.position.x, t.position.y, t.position.z]);
    }
    for (const [l, ox, oy, oz] of parts) {
      const g0 = l.levels[l.levels.length - 1].object.geometry, g = (D.FPTankKit && D.FPTankKit.plain(g0)) || g0, A = g && g.attributes;
      if (!A || !A.position || g.index) continue;
      const P = A.position.array, S = A.surf && A.surf.array;
      for (let i = 0; i + 8 < P.length; i += 9) {
        if (S) { const kd = Math.round(S[(i / 3) * 4]); if (kd === 2 || kd === 5 || kd === 6 || kd === 8) continue; }
        const ax = (P[i] + ox + ext) / CELL, az = (P[i + 2] + oz + ext) / CELL;
        const bx = (P[i + 3] + ox + ext) / CELL - ax, bz = (P[i + 5] + oz + ext) / CELL - az;
        const cx = (P[i + 6] + ox + ext) / CELL - ax, cz = (P[i + 8] + oz + ext) / CELL - az;
        const det = bx * cz - cx * bz;
        if (Math.abs(det) < 1e-3) continue;
        const x0 = Math.max(0, Math.floor(ax + Math.min(0, bx, cx))), x1 = Math.min(n - 1, Math.floor(ax + Math.max(0, bx, cx)));
        const z0 = Math.max(0, Math.floor(az + Math.min(0, bz, cz))), z1 = Math.min(n - 1, Math.floor(az + Math.max(0, bz, cz)));
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
          const px = x + 0.5 - ax, pz = z + 0.5 - az;
          const u = (px * cz - cx * pz) / det, v = (bx * pz - px * bz) / det;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const y = P[i + 1] + oy + u * (P[i + 4] - P[i + 1]) + v * (P[i + 7] - P[i + 1]);
          if (y > G[z * n + x]) G[z * n + x] = y;
        }
      }
    }
    const R = { G, n, ext };
    roofs.set(key, R);
    return R;
  }
  function roofAt(R, x, z) {
    const i = Math.floor((x + R.ext) / CELL), j = Math.floor((z + R.ext) / CELL);
    return i < 0 || j < 0 || i >= R.n || j >= R.n ? -1 : R.G[j * R.n + i];
  }
  /** How far out the outermost plate is on that side of the hull. */
  function skinAt(K, side, u, y) {
    if (!K) return -1e9;
    const i = Math.floor((u + K.ext) / CELL), j = Math.floor(y / CELL);
    if (i < 0 || j < 0 || i >= K.nu || j >= K.nv) return -1e9;
    return K.G[side][j * K.nu + i];
  }
  const sideOf = (a, b) => (Math.abs(a) >= Math.abs(b) ? (a > 0 ? 0 : 1) : b < 0 ? 2 : 3);

  /** The real openings of a hull, in its own frame. */
  function openings(obj, F) {
    const U = obj.userData || {}, P = F ? F.P : D.FPWreckFire.plan(obj);
    const K = D.FPSmallArms && D.FPSmallArms.skinOf ? D.FPSmallArms.skinOf(obj) : null, R = roofOf(obj);
    const list = [];
    const add = (at, n, kind, rank, w) => {
      let [x, y, z] = at, a = n[0], b = n[1];
      const side = Math.hypot(a, b) > 0.3;
      if (side) {
        const l = Math.hypot(a, b);
        a /= l; b /= l;
        const s = sideOf(a, b), sg = s === 0 || s === 3 ? 1 : -1;
        let out = -1e9;
        for (let k = 0; k < 3; k++) out = Math.max(out, skinAt(K, s, s < 2 ? z : x, y + k * CELL));
        if (out > -1e8 && out < 12) {
          if (s < 2) { if (x * sg < out) x = out * sg; } else if (z * sg < out) z = out * sg;
        } else if (!K) {
          const half = U.half || 1.5, len = U.len || 6;
          const edge = Math.min(Math.abs(a) > 0.1 ? half / Math.abs(a) : 9, Math.abs(b) > 0.1 ? (len * 0.5) / Math.abs(b) : 9) * 0.85;
          const o = x * a + z * b;
          if (o < edge) { x += a * (edge - o); z += b * (edge - o); }
        }
      } else {
        a = b = 0;
        const top = roofAt(R, x, z);
        if (top > y && top < y + 1.5) y = top;
      }
      if (!fin(x + y + z)) return;
      for (const o of list) if (o.side === side && Math.hypot(o.lx - x, o.ly - y, o.lz - z) < 0.6) return;
      list.push({ lx: x, ly: y, lz: z, la: a, lb: b, side, kind, rank, w: w || 0.4, x: 0, y: 0, z: 0, nx: 0, nz: 0, lit: 0, i: list.length });
    };
    // Breaches blown in the flanks.
    const holes = obj.broken && obj.broken.at;
    if (Array.isArray(holes)) for (const h of holes) if (h && h.length >= 3 && Math.abs(h[0]) > 0.1) add([h[0], h[1], h[2]], [Math.sign(h[0]), 0], 'breach', 1, (h[3] || 0.4) * 2);
    const mounts = D.FPWW1 && D.FPWW1.mounts ? D.FPWW1.mounts(obj) : [];
    for (const o of U.vents || []) {
      if (o.top) add(o.at, [0, 0], 'hatch', 0.9, o.w);
      else if (o.n && o.at[1] > 0.5) add([o.at[0], o.at[1] + (o.h || 0.3) * 0.1, o.at[2]], o.n, 'hatch', 0.6 + Math.min(0.3, (o.w || 0.3) * (o.h || 0.3)), o.w);
    }
    for (const m of mounts) {
      const p = m.t.position;
      if (m.arc) add([p.x, p.y + 0.15, p.z], [-Math.sin(m.arc[0]), -Math.cos(m.arc[0])], 'port', 0.7, 0.4);
      else {
        // The loosened ring of the turret.
        for (const sg of [-1, 1]) {
          let k = 0.4;
          while (k < (U.half || 1.5) * 0.8 && roofAt(R, p.x + sg * k, p.z) > p.y + 0.3) k += 0.1;
          add([p.x + sg * (k + 0.1), p.y + 0.1, p.z + sg * 0.1], [0, 0], 'port', 0.8, 0.5);
        }
      }
    }
    add(P.vents[0].at, [0, 0], 'deck', 0.5, 0.8);
    add(P.vents[1].at, [0, 0], 'deck', 0.5, 0.6);
    if (list.filter((o) => !o.side).length < 2) add([0, P.vents[1].at[1], -P.vents[0].at[2] - 0.6], [0, 0], 'deck', 0.4, 0.5);
    for (let i = 2; i < P.vents.length; i++) {
      const v = P.vents[i], s = Math.sign(v.n[0]) || 1;
      if (list.some((o) => o.side && o.la * s > 0.4)) continue;
      // No opening on this flank: fire spills over the edge of the deck.
      const top = roofAt(R, v.at[0], v.at[2]);
      list.push({ lx: v.at[0], ly: Math.max(v.at[1], top), lz: v.at[2], la: s, lb: 0, side: true, spill: true, kind: 'deck', rank: 0.1, w: 0.5, x: 0, y: 0, z: 0, nx: 0, nz: 0, lit: 0, i: list.length });
    }
    return { list, R, K, scale: P.scale, main: P.vents[0].at };
  }

  /** host: { smoke, glow, guns, fires, fuel, wind, budget, groundAt, lights, shown(), plain(x, y, z), world()? } */
  function make(host, rehearsal) {
    const list = [], sparks = [], flames = [], soot = [], kept = [], hidden = [], hullLit = [];
    const guns = host.guns, wind = host.wind || { x: 0, z: 0 }, lights = host.lights || [];
    let cam = { x: 0, y: 0, z: 0 }, zoom = 1, updating = false, keeping = false, insetOn = false, clock = 0, pending = null, strays = 0;
    const W = () => (host.world ? host.world() : world());
    const lamps = []; // { s, C, was, on }
    const flared = new Set(), oldLobes = [];

    function spark(x, y, z, o) {
      if (sparks.length >= CAP.sparks || guns.list.length >= CAP.guns) return null;
      const p = Object.assign({ kind: SPARK, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 0.03, s1: 0.02, l0: 0.04, l1: 1, age: 0, life: 0.5, gain: 1, heat: 1, cool: 0.6,
        f0: 4, f1: 4, pull: 0.3, cover: 0.5, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.5, key: 0, tcook: true, fin: 0.03, wait: 0, sent: false }, o);
      p.g0 = p.gain; p.gain = 0;
      sparks.push(p);
      return p;
    }

    function place(C) {
      const obj = C.obj;
      if (!obj) return;
      obj.updateMatrixWorld(true);
      const e = obj.matrixWorld.elements;
      for (const v of C.vents) {
        v.x = e[0] * v.lx + e[4] * v.ly + e[8] * v.lz + e[12];
        v.y = e[1] * v.lx + e[5] * v.ly + e[9] * v.lz + e[13];
        v.z = e[2] * v.lx + e[6] * v.ly + e[10] * v.lz + e[14];
        let nx = e[0] * v.la + e[8] * v.lb, nz = e[2] * v.la + e[10] * v.lb;
        const l = Math.hypot(nx, nz);
        if (l > 1e-4) { nx /= l; nz /= l; }
        v.nx = nx; v.nz = nz;
      }
      const yaw = Math.atan2(e[8], e[0]);
      if (C.yaw != null) {
        const k = yaw - C.yaw, c = Math.cos(k), s = Math.sin(k);
        if (Math.abs(k) > 1e-6) {
          for (const p of C.pops) { const x = p.d[0]; p.d[0] = x * c + p.d[2] * s; p.d[2] = p.d[2] * c - x * s; }
          C.across -= k;
        }
      }
      C.yaw = yaw;
      C.e = e;
    }

    function source(x, y, z, crit) {
      const w = W() || {}, R = w.remains || [];
      let r = null, v = null;
      if (!crit) for (let i = R.length - 1; i >= 0; i--) {
        const q = R[i];
        if (q.man || !q.spots || !q.v || !q.v.obj) continue;
        const s = q.spots[0];
        if (Math.abs(s.x - x) < 0.05 && Math.abs(s.z - z) < 0.05) { r = q; break; }
      }
      if (!r) {
        const me = w.state && w.state.unitId;
        let bd = 6;
        const near = (q, k) => {
          if (!q || !q.obj || !q.drive || q.obj.visible === false || (q.info && q.info.infantry) || !q.obj.userData || !q.obj.userData.model) return;
          const o = q.obj.position, d = Math.hypot(o.x - x, o.z - z) + k + (q.u && q.u.id === me ? 2 : 0);
          if (d < bd) { bd = d; v = q; }
        };
        if (w.units) for (const q of w.units.values()) near(q, 0);
        if (!v) for (let i = R.length - 1; i >= 0; i--) {
          const q = R[i];
          if (q.man || q.age > 2 || q.out) continue;
          const was = v;
          near(q.v, 0);
          if (v !== was) r = q;
        }
      }
      const obj = v ? v.obj : r ? r.v.obj : null;
      if (obj) {
        let F = null;
        if (r && host.fires) { F = host.fires.glowAt(obj.position.x, obj.position.z); if (F && F.r !== r) F = null; }
        const O = openings(obj, F);
        return { kind: crit || !r ? 'critical' : 'wrecks', r, F, obj, vents: O.list, R: O.R, K: O.K, main: O.main, scale: O.scale * Math.max(0.8, Math.min(1.5, obj.scale.x)), yaw: null };
      }
      const a = rand() * TAU, c = Math.cos(a), s = Math.sin(a);
      const at = (dx, dy, dz, nx, nz, i) => ({ x: x + dx, y: y + dy, z: z + dz, nx, nz, side: !!(nx || nz), kind: 'deck', rank: 0.5, w: 0.5, lit: 0, i });
      return { kind: 'loose', r: null, F: null, obj: null, scale: 0.8, vents: [at(0, 0, 0, 0, 0, 0), at(c * 0.8, 0, s * 0.8, 0, 0, 1), at(c, -0.4, s, c, s, 2), at(-c, -0.4, -s, -c, -s, 3)] };
    }

    /** Keeps a jet from the flank heading outward and upward. */
    function outward(V, d) {
      const o = d[0] * V.nx + d[2] * V.nz, s = -d[0] * V.nz + d[2] * V.nx;
      const a = Math.max(0.5, o), b = Math.max(-0.25 * a, Math.min(0.25 * a, s));
      return unit(V.nx * a - V.nz * b, Math.max(0.45 * a, Math.min(1.2 * a, d[1])), V.nz * a + V.nx * b);
    }
    function aim(C, V, lean) {
      const cx = Math.cos(C.across), cz = Math.sin(C.across);
      if (V.side) {
        const k = V.nx * cx + V.nz * cz, sg = Math.abs(k) > 0.2 ? Math.sign(k) : rand() < 0.5 ? 1 : -1;
        const b = 0.2 * (1 - Math.abs(k)), face = 1 - Math.abs(k);
        return outward(V, [V.nx + cx * sg * b + rnd(0.08), rr(0.5, 0.65) + 0.45 * face + (V.spill ? 0.3 : 0), V.nz + cz * sg * b + rnd(0.08)]);
      }
      // Away from the steady fire, and across the view.
      const k = (V.x - C.mx) * cx + (V.z - C.mz) * cz;
      const away = Math.abs(k) > 0.3 && rand() < 0.85 ? k > 0 : rand() < 0.5;
      const a = C.across + (away ? 0 : Math.PI) + rnd(0.35), l = lean * rr(1.0, 1.5);
      return unit(Math.cos(a) * l, 1, Math.sin(a) * l);
    }

    function schedule(C) {
      const V = C.vents, cx = Math.cos(C.across), cz = Math.sin(C.across);
      const sideScore = (v) => {
        const dx = cam.x - v.x, dz = cam.z - v.z, f = (v.nx * dx + v.nz * dz) / (Math.hypot(dx, dz) || 1), k = Math.abs(v.nx * cx + v.nz * cz);
        if (C.kind === 'critical') return (f < -0.2 ? -2 + f : -0.8 * f) + 2.2 * k + v.rank * 0.5 + rr(0, 0.15);
        return (f < -0.2 ? -2 + f : 0.4 * f) + 1.8 * k + v.rank * 0.8 + rr(0, 0.15);
      };
      const topScore = (v) => v.rank + Math.min(1.3, Math.hypot(v.x - C.mx, v.z - C.mz) * 0.5) + rr(0, 0.3);
      const rank = (l, f) => l.map((v) => [f(v), v]).sort((a, b) => b[0] - a[0]).map((q) => q[1]);
      const tops = rank(V.filter((v) => !v.side), topScore), all = rank(V.filter((v) => v.side), sideScore);
      const main = tops[0], other = tops[1] || main;
      const s0 = (C.kind === 'critical' && all[0] && Math.abs(all[0].nx * cx + all[0].nz * cz) < 0.5 ? other : all[0]) || other;
      const s1 = C.kind === 'critical' && s0 === other ? other : all.find((v) => v !== s0 && v.nx * s0.nx + v.nz * s0.nz < 0.5 && sideScore(v) > 0) || all.find((v) => v !== s0 && sideScore(v) > 0.3) || s0;
      const mainDir = aim(C, main, 1), sideDir = aim(C, s0, 1);
      const pop = (t, v, d, len, life, o) => C.pops.push(Object.assign({ t, v, d: d.slice(), len, life: life * (o && (o.torch || o.surge) ? 1.1 : 1.35), sparks: 5, tracers: 0, soot: 0, torch: false, surge: false }, o));
      const wob = (d, k, v) => { const e = unit(d[0] + rnd(k), d[1] + rnd(k * 0.5), d[2] + rnd(k)); return v.side ? outward(v, e) : unit(e[0], Math.max(0.45, e[1]), e[2]); };
      const L = T.jet * C.s;
      let t = 0;
      if (C.course === 'belt') {
        // A belt of small rounds: quick pops in clumps, and tracers getting away.
        const n = Math.max(3, Math.round(rr(6, 8) * (0.5 + 0.5 * C.share)));
        for (let i = 0; i < n; i++) {
          const k = rand(), v = i === 0 || k < 0.45 ? main : k < 0.8 ? s0 : other;
          pop(t, v, wob(v === main ? mainDir : v === s0 ? sideDir : aim(C, v, 1), 0.25, v), L * (i === 0 || i === 3 ? rr(1.05, 1.2) : rr(0.7, 0.9)), rr(0.2, 0.28),
            { sparks: rr(3, 6), tracers: i === 0 ? 2 : rand() < 0.5 ? 1 : 0, soot: i % 3 === 0 ? 1 : 0 });
          t += rand() < 0.25 ? rr(0.14, 0.22) : rr(0.06, 0.1);
        }
      } else if (C.course === 'shell') {
        // One heavy round, venting from two openings at once.
        pop(0, main, mainDir, L * rr(1.15, 1.3), rr(0.4, 0.48), { sparks: 12, tracers: 2, soot: 1 });
        pop(rr(0.03, 0.06), s0, sideDir, L * rr(0.75, 0.95), rr(0.3, 0.36), { sparks: 6 });
        pop(rr(0.09, 0.14), other, aim(C, other, 0.8), L * rr(0.55, 0.65), rr(0.25, 0.3), { sparks: 4 });
        t = rr(0.3, 0.36);
        pop(t, s0, wob(sideDir, 0.25, s0), L * rr(0.85, 1.0), rr(0.3, 0.36), { sparks: 7, tracers: 1, soot: 1 });
        pop(t + rr(0.08, 0.12), main, wob(mainDir, 0.3, main), L * rr(0.65, 0.8), 0.28, { sparks: 4, tracers: 1 });
      } else if (C.course === 'torch') {
        // Propellant burning under pressure: a long, rolling jet.
        const v = rand() < 0.6 ? main : s0, d = v === main ? aim(C, v, 0.95) : sideDir;
        pop(0, v, d, L * rr(1.05, 1.2), rr(0.7, 0.85), { sparks: 6, soot: 1, torch: true, tracers: 2 });
        pop(rr(0.1, 0.18), v === main ? s0 : main, v === main ? sideDir : mainDir, L * rr(0.6, 0.75), rr(0.3, 0.36), { sparks: 5 });
        pop(rr(0.3, 0.45), other, aim(C, other, 1), L * rr(0.6, 0.75), 0.26, { sparks: 5, tracers: 1 });
      } else if (C.course === 'flank') {
        // The flanks vent in turn, outward and upward.
        const d2 = aim(C, s1, 1);
        pop(0, s0, sideDir, L * rr(1.1, 1.25), rr(0.36, 0.42), { sparks: 9, tracers: 2, soot: 1 });
        pop(rr(0.07, 0.11), s1, d2, L * rr(0.7, 0.9), rr(0.28, 0.34), { sparks: 5 });
        pop(rr(0.12, 0.2), main, aim(C, main, 0.8), L * rr(0.6, 0.75), 0.28, { sparks: 4, tracers: 1 });
        t = rr(0.28, 0.36);
        for (let i = 0; i < 2; i++) {
          pop(t, i ? s1 : s0, wob(i ? d2 : sideDir, 0.25, i ? s1 : s0), L * rr(0.8, 1.0), rr(0.26, 0.32), { sparks: 5, tracers: i ? 0 : 1, soot: i });
          t += rr(0.08, 0.16);
        }
      } else {
        // A lone pop, a pause, and then the rack goes.
        pop(0, main, mainDir, L * rr(1.1, 1.25), rr(0.34, 0.4), { sparks: 7, tracers: 2, soot: 1 });
        t = rr(0.16, 0.22);
        const vs = [other, s0, main, s1, main];
        for (let i = 0; i < 5; i++) {
          const v = vs[i];
          pop(t, v, aim(C, v, 1), L * (i === 2 ? 1.1 : rr(0.6, 0.85)), i === 2 ? 0.38 : rr(0.22, 0.28), { sparks: i === 2 ? 8 : 4, tracers: i % 2, soot: i === 2 ? 1 : 0 });
          t += rr(0.06, 0.11);
        }
      }
      // What is left in the rack: a lingering surge and a few stragglers.
      const late = C.course === 'flank' ? s0 : other;
      t = Math.max(0.52, Math.min(0.62, t + 0.1)) + rr(0, 0.06);
      pop(t, late, aim(C, late, 1), L * rr(0.9, 1.05), rr(0.6, 0.75), { sparks: 6, tracers: 1, surge: true, soot: 1 });
      pop(t + rr(0.12, 0.2), late === s0 ? main : s0, aim(C, late === s0 ? main : s0, 1), L * rr(0.7, 0.85), rr(0.3, 0.38), { sparks: 4, tracers: 1 });
      pop(t + rr(0.42, 0.55), main, wob(mainDir, 0.3, main), L * rr(0.55, 0.7), rr(0.3, 0.36), { sparks: 4, tracers: rand() < 0.5 ? 1 : 0 });
      if (C.kind === 'wrecks') pop(t + rr(0.7, 0.85), late, aim(C, late, 0.8), L * rr(0.55, 0.68), rr(0.32, 0.38), { sparks: 4 });
      else C.pops = C.pops.filter((p, i) => i < 2 || p.surge || p.t > 0.85 || (i % 2 === 0 && i < 5));
      C.tail = [main, late];
      if (C.share < 0.6 && C.pops.length > 5) C.pops = C.pops.filter((p, i) => i < 2 || i % 2 === 0 || p.surge);
      C.pops.sort((a, b) => a.t - b.t);
      C.end = 0;
      for (const p of C.pops) C.end = Math.max(C.end, p.t + p.life);
    }

    function throwSparks(C, v, d, n, embers) {
      const k = Math.max(1, Math.round(n * C.share * T.sparks)), fan = [0, 1, 2].map(() => unit(d[0] + rnd(0.6), d[1] + rnd(0.35) + 0.1, d[2] + rnd(0.6)));
      const wide = T.spark * (1 + 0.8 * smooth(15, 80, C.dist));
      for (let i = 0; i < k; i++) {
        const f = fan[i % 3], slow = embers || i % 3 === 0;
        let e = unit(f[0] + rnd(0.45), f[1] + rnd(0.4) + 0.1, f[2] + rnd(0.45));
        if (v.side) { const o = e[0] * v.nx + e[2] * v.nz; if (o < 0.3) e = unit(e[0] + v.nx * (0.5 - 2 * o), e[1], e[2] + v.nz * (0.5 - 2 * o)); }
        const sp = embers ? rr(2, 5) : slow ? rr(5, 11) : rr(10, 24), w = wide * rr(0.7, 1.1), o = rr(0.1, 0.9);
        spark(v.x + d[0] * o + v.nx * 0.2, v.y + d[1] * o, v.z + d[2] * o + v.nz * 0.2, { vx: e[0] * sp + C.vx, vy: Math.max(0.8, e[1] * sp), vz: e[2] * sp + C.vz, s0: w, s1: w * 0.6,
          l0: rr(0.02, 0.045), wait: rr(0, 0.1) * rand(), life: embers ? rr(0.9, 1.5) : slow ? rr(0.6, 1.1) : rr(0.3, 0.6), gain: rr(0.8, 1.2), heat: rr(0.85, 1.05), cool: 0.65,
          drag: rr(1.3, 2.6), grav: embers ? 1.5 : 10, g: C.g + 0.03, cover: 0.5, hold: 0.45, ember: !!embers });
      }
    }

    /** A loose tracer. Some are short and dim, some long and brighter, and some tumble away in a curve. */
    function tracer(C, v, d, wait) {
      const e0 = unit(d[0] + rnd(0.8), Math.max(0.4, d[1] + rr(-0.2, 0.5)), d[2] + rnd(0.8)), e = v.side && e0[0] * v.nx + e0[2] * v.nz < 0.3 ? outward(v, e0) : e0;
      const kind = (C.strays++) % 4, bent = kind === 0 || kind === 2, long = kind === 1 || kind === 2;
      const sp = long ? rr(16, 26) : rr(9, 18), w = T.tracer * (long ? rr(0.8, 1) : rr(0.6, 0.85)) * (1 + 0.4 * smooth(20, 80, C.dist));
      const len = long ? rr(1.8, 2.8) : rr(0.6, 1.2), sg = rand() < 0.5 ? 1 : -1;
      const gain = long ? rr(0.85, 1.05) : rr(0.5, 0.65), life = long ? rr(0.4, 0.7) : rr(0.25, 0.5);
      const x = v.x + e[0] * 0.3, y = v.y + e[1] * 0.3, z = v.z + e[2] * 0.3;
      const f = { x, y, z, vx: e[0] * sp, vy: e[1] * sp, vz: e[2] * sp, drag: rr(0.8, 2), grav: rr(7, 12), curve: bent ? sg * rr(2.5, 4.5) : rnd(0.5), bend: bent ? -rr(1.5, 3) : 0,
        seg: 0.05, trail: [[x, y, z, 0]], t: 0, wait: wait + rr(0, 0.12), started: false };
      const n = bent ? 4 : 1;
      f.seg = bent ? Math.max(0.03, Math.min(0.06, (len + 1) / sp / 4)) : len / sp;
      const heat = rr(0.6, 0.85), ph = rand() * 20, seed = rand();
      for (let i = 0; i < n; i++) {
        const k = [1, 0.85, 0.65, 0.45][i];
        spark(x, y, z, { s0: w * (1 - i * 0.1), s1: w * 0.7, l0: f.seg, wait: f.wait, life, gain: gain * k, heat: heat - i * 0.04, cool: 0.3,
          g: C.g + 0.03, cover: 0.6, hold: 0.5, fin: 0.05, fly: f, part: i, ph, seed, pull: 0.3, tl: 0 });
      }
    }
    function fly(f, dt) {
      const dr = Math.exp(-f.drag * dt), c = Math.cos(f.curve * dt), q = Math.sin(f.curve * dt), vx = f.vx;
      f.vx = (vx * c - f.vz * q) * dr; f.vz = (vx * q + f.vz * c) * dr;
      const h = Math.hypot(f.vx, f.vz) || 1e-3, sp = Math.hypot(h, f.vy), a = Math.max(-1.3, Math.min(1.3, Math.atan2(f.vy, h) + f.bend * dt));
      f.vx *= (sp * Math.cos(a)) / h; f.vz *= (sp * Math.sin(a)) / h;
      f.vy = sp * Math.sin(a) - f.grav * dt;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      f.t += dt;
      f.trail.push([f.x, f.y, f.z, f.t]);
      while (f.trail.length > 2 && f.t - f.trail[1][3] > f.seg * 5) f.trail.shift();
    }
    function trailAt(f, t, o) {
      const R = f.trail;
      let i = R.length - 1;
      while (i > 0 && R[i - 1][3] > t) i--;
      const a = R[Math.max(0, i - 1)], b = R[i], k = b[3] > a[3] ? clamp01((t - a[3]) / (b[3] - a[3])) : 1;
      o[0] = mix(a[0], b[0], k); o[1] = mix(a[1], b[1], k); o[2] = mix(a[2], b[2], k);
    }
    const A0 = [0, 0, 0], A1 = [0, 0, 0];
    function stray(p, age, dt) {
      const f = p.fly;
      if (p.part === 0 || !f.started) { fly(f, Math.min(dt, age)); f.started = true; f.tick = clock; }
      const t0 = f.t - p.part * f.seg;
      trailAt(f, t0, A0); trailAt(f, t0 - f.seg * 1.2, A1);
      p.x = A0[0]; p.y = A0[1]; p.z = A0[2];
      p.tx = A0[0] - A1[0]; p.ty = A0[1] - A1[1]; p.tz = A0[2] - A1[2];
      p.tl = Math.hypot(p.tx, p.ty, p.tz);
      p.vx = p.vy = p.vz = 0;
      const fl = 0.9 + 0.1 * Math.sin(age * 12 + p.ph);
      p.gain = t0 > 0.005 ? p.g0 * smooth(0, p.fin, age) * smooth(0, 0.04, t0) * fl : 0;
      if (f.y < p.g + 0.2 && p.life - age > 0.08) p.life = age + 0.08;
    }

    /** Tracers keep their own tails, after js/fp/sparks.js has shaped the sparks. */
    function tails() {
      const geo = guns.mesh && guns.mesh.geometry, L = guns.list;
      if (!geo || !geo.attributes.iA || !L.length) return;
      const { iA, iB, iC, iD } = geo.attributes, A = iA.array, B = iB.array, Cc = iC.array, E = iD.array;
      const n = Math.min(L.length, geo.instanceCount), scale = guns.mesh.material.uniforms.scale.value || 600;
      let any = false;
      for (let i = 0; i < n; i++) {
        const p = L[i];
        if (!p.tcook || !p.fly) continue;
        const j = i * 4, t = clamp01(p.age / p.life), d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z), l = Math.max(p.tl, 1e-4);
        A[j] = p.x; A[j + 1] = p.y; A[j + 2] = p.z; A[j + 3] = Math.max(p.s0 * (1 - 0.3 * t), (1.1 * d) / scale);
        B[j] = p.tx / l; B[j + 1] = p.ty / l; B[j + 2] = p.tz / l; B[j + 3] = l;
        Cc[j + 3] = p.gain * (1 - smooth(p.hold, 1, t));
        E[j + 1] = p.heat * (1 - p.cool * t);
        any = true;
      }
      if (!any) return;
      for (const a of [iA, iB, iC, iD]) { a.clearUpdateRanges(); a.addUpdateRange(0, geo.instanceCount * 4); a.needsUpdate = true; }
    }

    function sootAt(C, v, d, len) {
      if (soot.length >= CAP.soot || host.smoke.list.length > 2200) return;
      const G = D.FPGunfire, was = G && G.rand;
      const o = { x: v.x + d[0] * len * 0.8, y: v.y + d[1] * len * 0.8 + len * 0.35, z: v.z + d[2] * len * 0.8, vx: d[0] * 2, vy: 2.6, vz: d[2] * 2, drag: 1, rise: 2.2,
        life: rr(1.6, 2.1), s0: 0.9 * C.s, s1: rr(2.6, 3.3) * C.s, grow: 2.5, a: T.soot * rr(0.85, 1.1), c0: SOOT, c1: SOOT,
        heat: 0.4, burn: 0.6, spin: 0.4, fin: 0.25, g: C.g, lane: 2, wait: 0.15, wisp: true, drift: 0.6 };
      let p;
      if (G) G.rand = rand;
      try { p = host.smoke.spawn(o); } finally { if (G) G.rand = was; }
      if (!p || p === o) return;
      p.tcook = true;
      p.lit = C.F;
      soot.push({ p, C });
    }

    /** One rolling pocket of fire. */
    function billow(J, u, size, o) {
      if (flames.length >= CAP.flames) return null;
      const f = Object.assign({ fuel: true, tcook: true, J, u, size, x: J.v.x, y: J.v.y, z: J.v.z, w: 1, h: 1, mode: 3, f: 0, f0: rand() < 0.5 ? 0 : 32, skip: rr(6, 9), fps: rr(24, 32),
        lx: 0, lz: 0, tilt: rnd(1.2), spin: J.spin * rr(0.8, 1.5), flip: rand() < 0.5 ? -1 : 1, heat: 1, hot: T.heat, cover: 0.92, seed: rand(), a: 0,
        pull: 0.5, vf: 0, age: 1, glow: 0.8, soot: 0.5, veil: 0.5, fray: 0.2, bias: 0, key: 0, t: 0, life: J.life, burn: J.life, tall: rr(0.95, 1.15),
        ox: rnd(0.1), oy: rnd(0.08), ph: rand() * 20, role: 1, lag: 0, dx: 0, dz: 0, kill: 1 }, o);
      if (f.mode === 2) f.f = rand() * 64;
      flames.push(f);
      return f;
    }

    function fire(C, P) {
      const v = P.v, d = P.d, L = P.len;
      const room = CAP.flames - flames.length, big = room > 14 && (C.share > 0.7 || room > 30) && (L > T.jet * C.s * 0.85 || P.torch || P.surge), h = Math.hypot(d[0], d[2]) || 1;
      const side = d[0] * Math.cos(C.across) + d[2] * Math.sin(C.across) > 0 ? 1 : -1;
      const J = { C, v, d, L, life: P.life, spin: side * rr(1.8, 3), curl: T.curl * rr(0.85, 1.25), torch: P.torch || P.surge, ph: rand() * 20, bend: rnd(0.15), h, first: P.t < 0.07 };
      const life = P.life + 0.04, full = L * T.full, hot = T.heat + rnd(0.03), st = J.first ? 0.5 : 1;
      if (!rehearsal) stats[v.kind]++;
      if (room > 3) {
        billow(J, 0.05, Math.max(0.9, full * 0.36), { role: 1, hot: hot + 0.05, life: life + 0.05, burn: life * 1.4, bias: 1.2, ox: 0, oy: 0, soot: 0.2 });
        billow(J, 0.18, full * 0.6, { role: 2, hot: hot + 0.03, life: life + 0.08, burn: life * 1.35, bias: 1, soot: 0.25, t: -0.008 * st });
        if (big || room > 8) billow(J, 0.32 + rnd(0.03), full * rr(0.74, 0.82), { role: 2, hot, life: life + 0.1, burn: life * 1.3, t: -0.018 * st, bias: 0.8, soot: 0.3 });
        if (big || (C.share > 0.5 && room > 10)) billow(J, 0.46 + rnd(0.03), full * rr(0.9, 1.0), { role: 2, hot: hot - 0.02, life: life + 0.15, burn: life * 1.25, t: -0.028 * st, bias: 0.6, soot: 0.4 });
        billow(J, 0.6, full * rr(1.15, 1.25), { role: 3, hot: hot - 0.03, life: life + 0.4, burn: life * 1.4, t: -0.035 * st, bias: 0.4, oy: 0.04, soot: 0.55 });
        if (big || (C.share > 0.8 && room > 12)) billow(J, 0.7, full * rr(0.95, 1.05), { role: 5, hot: 0.9, soot: 0.8, life: life + 0.55, burn: life * 1.1, t: -0.06, bias: -0.1, oy: 0.2, fray: 0.4, tall: 1.1 });
        // A shred torn off its edge.
        if (big && C.share > 0.75) billow(J, rr(0.55, 0.7), full * rr(0.7, 0.8), { role: 2, hot: hot - 0.02, life: life + 0.1, burn: life * 1.2, t: -0.03, oy: rr(-0.12, -0.02), ox: (rand() < 0.5 ? -1 : 1) * rr(0.12, 0.18), bias: 0.9, soot: 0.4 });
      }
      throwSparks(C, v, d, P.sparks);
      for (let i = 0; i < P.tracers; i++) if (C.share > 0.45 || i === 0) tracer(C, v, d, i * rr(0.05, 0.12));
      for (let i = 0; i < P.soot; i++) if ((i === 0 || C.share > 0.7) && (C.kind !== 'critical' || P.t < 0.07)) sootAt(C, v, d, L);
      if (J.torch) { P.next = 0.1; P.roll = 0.08; P.J = J; }
      else if (big) { P.next = 9; P.roll = 0.08; P.J = J; }
    }

    /** Keeps a pocket outside the hull. */
    function outside(C, f, s) {
      const v = f.J.v;
      if (v.side && !v.spill) {
        const o = (f.x - v.x) * v.nx + (f.z - v.z) * v.nz, want = f.role === 1 ? 0.15 : s * (f.u < 0.3 ? 0.15 : 0.25);
        if (o < want) { f.x += v.nx * (want - o); f.z += v.nz * (want - o); }
      }
      if (C.obj && C.e) {
        const e = C.e, sc = e[0] * e[0] + e[1] * e[1] + e[2] * e[2] || 1;
        const dx = f.x - e[12], dy = f.y - e[13], dz = f.z - e[14];
        const lx = (e[0] * dx + e[1] * dy + e[2] * dz) / sc, ly = (e[4] * dx + e[5] * dy + e[6] * dz) / sc, lz = (e[8] * dx + e[9] * dy + e[10] * dz) / sc;
        const top = roofAt(C.R, lx, lz);
        if (top > 0) {
          if (v.side && !v.spill && C.K) {
            const sd = sideOf(v.la, v.lb), sg = sd === 0 || sd === 3 ? 1 : -1, out = skinAt(C.K, sd, sd < 2 ? lz : lx, ly);
            if (out > -1e8 && top > ly) {
              const o = (sd < 2 ? lx : lz) * sg, want = out + (f.role === 1 ? 0.08 : s * (f.u < 0.3 ? 0.1 : 0.24)) / Math.sqrt(sc);
              if (o < want) {
                const k = (want - o) * sg, b = sd < 2 ? 0 : 8;
                f.x += e[b] * k; f.y += e[b + 1] * k; f.z += e[b + 2] * k;
              }
            }
          } else {
            const want = top + (f.role === 1 ? 0.1 : s * 0.22) / Math.sqrt(sc);
            if (ly < want) { const k = want - ly; f.x += e[4] * k; f.y += e[5] * k; f.z += e[6] * k; }
          }
        }
      }
      f.y = Math.max(f.y, C.g + s * 0.32);
    }

    function roll(f, dt) {
      const J = f.J, C = J.C, v = J.v, d = J.d, t = f.t / f.life, b = Math.min(1, f.t / f.burn);
      const head = f.role === 3 || f.role === 5;
      const go = 1 - Math.exp(-f.t * (f.stream ? 6 : J.first ? 14 : 11) - (f.stream ? 0.1 : J.first ? 0.4 : 0.25)), u = f.u * (0.2 + 0.8 * go);
      const fed = J.torch ? 1 + 0.06 * Math.sin(f.t * 9 + J.ph) : 1;
      const lift = J.curl * u * u * (v.side ? 1 : 0.7) + (head ? 0.25 : 0.1 * f.u) * t;
      const back = (v.side ? 0.15 : 0.3) * u * u + (head ? 0.25 * t * t : 0);
      const h = Math.hypot(d[0], d[2]) || 1, px = -d[2] / h, pz = d[0] / h;
      const wob = (f.ox + J.bend * u * u + 0.12 * u * Math.sin(f.t * 6 + f.ph)) * J.L;
      const along = J.L * u * (1 - back) * fed + (head ? 0.3 * t : 0);
      const s = f.size * (0.55 + 0.45 * go) * (1 + (head ? 0.3 : 0.15) * t) * fed * (C.kind === 'critical' ? 0.9 : 1);
      // The head is left a little behind by a tank that drives on.
      f.dx += (wind.x * 0.15 - C.vx * 0.25) * u * dt; f.dz += (wind.z * 0.15 - C.vz * 0.25) * u * dt;
      f.x = v.x + d[0] * along + px * wob + f.dx;
      f.y = v.y + d[1] * along + (lift + f.oy + 0.08 * u * Math.sin(f.t * 7 + f.ph)) * J.L;
      f.z = v.z + d[2] * along + pz * wob + f.dz;
      outside(C, f, s);
      const dist = Math.hypot(f.x - cam.x, f.y - cam.y, f.z - cam.z);
      const fade = smooth(0, 0.06, f.t) * (1 - smooth(J.torch ? 0.65 : 0.55, 1, t)) * smooth(2.5, 6, dist) * f.kill * (C.kind === 'critical' ? 0.85 : 1);
      f.w = s * 1.05; f.h = s * f.tall;
      f.tilt += f.spin * dt;
      f.a = fade;
      const k = head ? smooth(0.3, 1, b) : smooth(0.5, 1, b);
      if (f.mode === 2) {
        f.f = (f.f + dt * f.fps) % 64;
        f.heat = f.hot - 0.4 * k;
        f.veil = 0.35 + 0.5 * k;
        f.w = s * 0.8;
      } else {
        f.f = f.f0 + Math.min(30.99, f.skip + (30 - f.skip) * (0.8 * b + 0.2 * t));
        f.heat = f.hot - (head ? 0.7 : 0.35) * k;
        f.fray = 0.15 + smooth(0.3, 1, t) * 0.6;
        f.age = 1;
        f.glow = 1.1 * (1 - t);
      }
      f.vf = (Math.floor(f.seed * 64) + f.t * 8) % 64;
      // From the far flank the plate hides it.
      if (v.side) {
        const face = (v.nx * (cam.x - v.x) + v.nz * (cam.z - v.z)) / (Math.hypot(cam.x - v.x, cam.z - v.z) || 1);
        f.pull = mix(0.1, 0.5 + 0.15 * s, smooth(-0.3, 0.2, face));
      } else f.pull = 0.5 + 0.15 * s;
      if (C.kind === 'critical') f.pull *= 0.6;
      const key = Math.max(0.1, dist - 4.5 - f.bias);
      f.key = key * key;
      if (!fin(f.key + f.h + f.a)) throw new Error('tankcookoff: bad flame');
      const e = fade * Math.max(0, f.heat - 0.4) * s;
      C.e0 += e; C.ex += f.x * e; C.ey += f.y * e; C.ez += f.z * e;
      v.lit += e;
    }

    function start(x, y, z, eye, crit) {
      if (!fin(x + y + z)) return false;
      cam = eye || cam;
      const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z) / zoom;
      let active = 0, far = 0;
      for (const c of list) if (c.age < c.end) { active++; far = Math.max(far, c.dist); }
      if (active >= CAP.cooks + CAP.spare || (active >= CAP.cooks && dist > far && !crit)) {
        // The furthest cook-off gives way to a nearer one.
        const o = list.filter((c) => c.age < c.end).sort((a, b) => b.dist - a.dist)[0];
        if (!o || (!crit && dist >= o.dist)) { stats.skipped++; return 2; }
        o.i = o.pops.length; o.end = o.age; active--;
        for (const p of o.pops) p.J = null;
      }
      const S = source(x, y, z, crit), g = host.groundAt(x, z, y - 2);
      const bud = host.budget ? host.budget() : 1;
      const share = Math.max(0.4, mix(1, 0.5, smooth(0, CAP.cooks - 1, active)) * mix(1, 0.6, smooth(60, 180, dist)) * (0.8 + 0.2 * bud));
      if (active >= CAP.cooks && !rehearsal) stats.thinned++;
      const s = S.scale * (S.kind === 'critical' ? 0.66 : 1) * (1 + 0.4 * smooth(20, 110, dist));
      const C = Object.assign(S, { x, y, z, g: fin(g) ? g : y - 2, age: 0, dist, share: active >= CAP.cooks ? 0.4 : share, s, vx: 0, vz: 0, ox: 0, oz: 0, mx: x, mz: z,
        across: Math.atan2(cam.z - z, cam.x - x) + Math.PI / 2, course: nextCourse(), pops: [], i: 0, end: 0, strays: Math.floor(rand() * 4),
        e0: 0, ex: 0, ey: 0, ez: 0, light: 0, lx: x, ly: y, lz: z, embers: 0.5, lamp: null, ph: rand() * 10 });
      if (C.obj) {
        place(C);
        const e = C.e, m = C.main;
        C.mx = e[0] * m[0] + e[4] * m[1] + e[8] * m[2] + e[12]; C.mz = e[2] * m[0] + e[6] * m[1] + e[10] * m[2] + e[14];
        C.ox = e[12]; C.oz = e[14];
      }
      schedule(C);
      list.push(C);
      if (!rehearsal) {
        stats[C.kind]++; stats[C.course]++;
        if (C.r && C.r.restored) stats.restored++;
        stats.peakCooks = Math.max(stats.peakCooks, active + 1);
      }
      return C;
    }

    // ---------- light ----------
    // The plain flash keeps its lamp. What is drawn is laid over it and taken off again before
    // the effects move on, so that the inset and every later flash find the lamps as they were.
    function lay(L) {
      if (L.on) return;
      const s = L.s, l = s.l, C = L.C;
      L.was = [l.position.x, l.position.y, l.position.z, l.intensity, l.decay, l.distance, l.color.r, l.color.g, l.color.b];
      const k = C.light, base = L.mine ? 0 : l.intensity;
      if (L.mine || base <= 0.01) {
        l.position.set(C.lx, C.ly, C.lz);
        l.intensity = T.lamp * k;
        l.decay = 1.3; l.distance = T.reach;
        l.color.setRGB(1, 0.3 + 0.12 * k, 0.06 + 0.04 * k);
      } else {
        // Over the steady firelight of a wreck.
        const w = smooth(0, 0.3, k), b = base * mix(1, 0.5, w) * (0.4 + 0.6 * L.ease);
        l.intensity = b + T.lamp * k;
        l.decay = mix(l.decay, 1.3, w); l.distance = mix(l.distance, T.reach, w);
        l.color.setRGB(mix(l.color.r, 1, w), mix(l.color.g, 0.3 + 0.12 * k, w), mix(l.color.b, 0.06 + 0.04 * k, w));
        l.position.set(mix(l.position.x, C.lx, w), mix(l.position.y, C.ly, w), mix(l.position.z, C.lz, w));
      }
      L.on = true;
    }
    function lift(L) {
      if (!L.on) return;
      const l = L.s.l, w = L.was;
      l.position.set(w[0], w[1], w[2]); l.intensity = w[3]; l.decay = w[4]; l.distance = w[5]; l.color.setRGB(w[6], w[7], w[8]);
      L.on = false;
    }
    function liftAll() { for (const L of lamps) lift(L); }
    function claim(C, s) {
      for (let i = lamps.length - 1; i >= 0; i--) if (lamps[i].s === s) { lift(lamps[i]); lamps[i].C.lamp = null; lamps.splice(i, 1); }
      const L = { s, C, was: null, on: false, mine: true, ease: 1, life: s.life, peak: s.peak, glow: s.glow, x: s.l.position.x, z: s.l.position.z };
      lamps.push(L);
      C.lamp = L;
      return L;
    }
    const taken = (s) => lamps.some((L) => L.s === s);
    function freeLamp() {
      // The lamp of the wreck fires is the one that gunfire takes last.
      const h = lights[3];
      if (h && !taken(h) && !(h.glow > 0) && (h.hold || h.life <= 0)) return h;
      for (let i = Math.min(3, lights.length) - 1; i >= 0; i--) {
        const s = lights[i];
        if (!taken(s) && !s.glow && s.life <= 0 && !s.hold) return s;
      }
      return null;
    }
    function tendLamps() {
      for (let i = lamps.length - 1; i >= 0; i--) {
        const L = lamps[i], s = L.s;
        const stolen = L.mine && (L.lost || s.glow > 0 || (!s.hold && (s.life > L.life + 1e-6 || (s.life > 0 && (s.peak !== L.peak || s.l.position.x !== L.x || s.l.position.z !== L.z)))));
        const stolen2 = !L.mine && (L.lost || s.glow > 0 || (s.life > 0 && !s.hold));
        if (stolen && !L.lost && s === lights[3] && s.hold) { L.mine = false; L.ease = 0; }
        else if (stolen || stolen2 || (L.C.age > L.C.end && L.C.light < 0.01)) {
          L.C.lamp = null;
          lamps.splice(i, 1);
          if (stolen || stolen2) L.C.lost = true;
          continue;
        }
        L.life = s.life;
        if (L.mine && s.hold) { L.mine = false; L.ease = 0; }
      }
      for (const C of list) {
        if (C.lamp || C.dist * zoom > 120 || (C.age > C.end && !C.lost) || C.light < 0.02) continue;
        const s = freeLamp();
        if (!s) {
          // Nowhere to go: the next lamp it finds rises from nothing.
          if (C.lost) { C.light = 0; C.lost = false; if (!rehearsal) stats.lost++; }
          continue;
        }
        const L = claim(C, s);
        L.mine = !s.hold;
        if (!L.mine && C.lost) L.ease = 0;
        if (!C.lost && C.age > 0.05) C.light = 0;
        C.lost = false;
      }
    }
    function layAll() { for (const L of lamps) if (!L.lost) lay(L); }
    /** A flash between two frames: the other cook-offs keep their light. */
    function relay() {
      if (!lamps.length || keeping || updating || insetOn) return;
      try {
        if (!api.on() || !host.shown()) return;
        tendLamps();
        layAll();
      } catch (e) { drop(e); }
    }

    function hullLight() {
      for (const C of list) {
        const F = C.F;
        if (!F || !F.mat || F.obj.charred !== F.mat || !F.mat.userData.char) continue;
        const U = F.mat.userData.char.vents;
        for (const v of C.vents) {
          if (v.glow < 0.01 || !v.glow) continue;
          let bi = 0, bd = 1e9;
          for (let i = 0; i < F.vents.length; i++) {
            const q = F.vents[i].at, d = Math.hypot(q.x - v.x, q.y - v.y, q.z - v.z) + (!!F.vents[i].v.side === v.side ? 0 : 1);
            if (d < bd) { bd = d; bi = i; }
          }
          const u = U[bi];
          if (!u) continue;
          hullLit.push([u, u.x, u.y, u.z, u.w]);
          const w = Math.min(1, v.glow);
          u.set(mix(u.x, v.x + v.nx * 0.7, w), mix(u.y, v.y + 0.6, w), mix(u.z, v.z + v.nz * 0.7, w), u.w + T.hull * w);
        }
      }
    }
    function hullOff() {
      for (let i = hullLit.length - 1; i >= 0; i--) { const h = hullLit[i]; h[0].set(h[1], h[2], h[3], h[4]); }
      hullLit.length = 0;
    }

    // ---------- the plain cook-off, kept for the inset ----------
    // The plain sparks stay in place, unseen from the tank, so that the inset draws them as before.
    let sparkGeo = null;
    const slots = [];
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
        if (!kept.length) return out;
        try {
          const a = sparkGeo.attributes.iCol.array, pos = sparkGeo.attributes.iPos.array, vel = sparkGeo.attributes.iA.array;
          let j = 0;
          for (const q of kept) {
            if (!q.tcookHeld || q.age >= q.life) continue;
            const x = Math.fround(q.x), y = Math.fround(q.y), z = Math.fround(q.z);
            for (let i = j; i < sparkGeo.instanceCount; i++) {
              if (pos[i * 3] !== x || pos[i * 3 + 1] !== y || pos[i * 3 + 2] !== z || vel[i * 4 + 1] !== Math.fround(q.vx) || a[i * 4 + 3] <= 0) continue;
              slots.push(i, a[i * 4 + 3]); j = i + 1;
              break;
            }
          }
          showSparks(insetOn);
        } catch (e) { drop(e); }
        return out;
      };
      return true;
    }
    // So do its puffs, hidden only while they are drawn, so that what tends them finds them as before.
    let puffsHeld = false;
    function holdPuffs() {
      if (puffsHeld) return true;
      const s = host.smoke, update = s.update;
      if (typeof update !== 'function') return false;
      const was = [];
      s.update = function (dt, eye) {
        if (!kept.length) return update.call(this, dt, eye);
        for (const q of kept) if (q.tcookOld) { was.push(q, q.only); q.only = 1; }
        try { return update.call(this, dt, eye); } finally {
          for (let i = 0; i < was.length; i += 2) was[i].only = was[i + 1];
          was.length = 0;
        }
      };
      return (puffsHeld = true);
    }
    function keep(x, y, z, C) {
      const puffs = host.smoke.list, n0 = puffs.length, spawn = host.glow.spawn, inPlace = holdSparks(), veiled = holdPuffs();
      const sig = lights.map((s) => [s.life, s.peak, s.l.position.x, s.l.position.z, s.glow]);
      host.glow.spawn = function (q) {
        if (inPlace && !q.lane && q.ember == null && q.a > 0) { q.tcookHeld = true; kept.push(q); } else if (!q.lane && q.ember == null) { q.lane = 1; kept.push(q); }
        return spawn.call(this, q);
      };
      keeping = true;
      pending = { C, s: null };
      try { host.plain(x, y, z); } finally { host.glow.spawn = spawn; keeping = false; }
      for (let i = n0; i < puffs.length; i++) {
        const p = puffs[i];
        p.tcookWas = p.only;
        if (!veiled) p.only = 1;
        p.tcookOld = true;
        kept.push(p);
      }
      let s = pending.s;
      if (!s) for (let i = 0; i < lights.length; i++) {
        const o = lights[i], b = sig[i];
        if (o.life !== b[0] || o.peak !== b[1] || o.l.position.x !== b[2] || o.l.position.z !== b[3]) { s = o; break; }
      }
      pending = null;
      if (s && C) {
        const o = lamps.find((L) => L.s === s);
        if (o) { lamps.splice(lamps.indexOf(o), 1); o.C.lamp = null; o.C.lost = true; }
        claim(C, s);
      }
    }
    /** The lamp the plain cook-off has just taken. */
    function lamp(s) {
      if (pending) pending.s = s;
      for (const L of lamps) if (L.s === s) L.lost = true;
      relay();
    }

    function cook(x, y, z, eye) {
      const crit = !!struck;
      struck = null;
      if (keeping || !api.on() || !host.shown()) return false;
      let C;
      try {
        liftAll();
        C = start(x, y, z, eye, crit);
        if (!C) { stats.refused++; return false; }
      } catch (e) { drop(e); return false; }
      try { keep(x, y, z, C === 2 ? null : C); } catch (e) { drop(e); }
      try { layAll(); } catch (e) { drop(e); }
      return true;
    }

    function strip() {
      let k = 0;
      const out = host.smoke.flames;
      for (let i = 0; i < out.length; i++) if (!out[i].tcook) out[k++] = out[i];
      out.length = k; k = 0;
      for (let i = 0; i < guns.list.length; i++) if (!guns.list[i].tcook) guns.list[k++] = guns.list[i];
      guns.list.length = k; k = 0;
      const puffs = host.smoke.list;
      for (let i = 0; i < puffs.length; i++) {
        if (puffs[i].tcook) { if (host.smoke.extra > 0) host.smoke.extra--; continue; }
        puffs[k++] = puffs[i];
      }
      puffs.length = k;
      liftAll();
      hullOff();
      lamps.length = list.length = sparks.length = flames.length = soot.length = 0;
      strays = 0;
    }
    function restore() {
      const had = guns.list.length;
      strip();
      if (guns.list.length !== had && guns.update && host.shown()) guns.update(0, cam);
      showSparks(true);
      slots.length = 0;
      for (const q of kept) {
        if (q.tcookOld) { if (!puffsHeld) q.only = q.tcookWas; q.tcookOld = false; } else if (q.tcookHeld) q.tcookHeld = false; else if (q.lane === 1) q.lane = 0;
      }
      for (const q of hidden) host.smoke.flames.push(q);
      kept.length = hidden.length = 0;
      for (const F of flared) F.tcookBang = false;
      for (const q of host.smoke.flames) if (q.tcookOld) q.tcookOld = false;
      for (const q of oldLobes) q.tcookOld = false;
      oldLobes.length = 0;
      flared.clear();
      insetOn = false;
    }
    function clear() {
      strip();
      kept.length = hidden.length = oldLobes.length = slots.length = 0;
      flared.clear();
      insetOn = false;
    }

    function launch(dt, eye) {
      cam = eye || cam;
      clock += dt;
      const w = rehearsal ? null : W(), e = w && w.camera && w.camera.projectionMatrix && w.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / LENS) : 1;
      let k = 0;
      for (const C of list) {
        if (!fin(C.x + C.y + C.z + C.age)) throw new Error('tankcookoff: bad cook-off');
        C.age += dt;
        if (C.obj) {
          place(C);
          if (dt > 0) {
            const vx = (C.e[12] - C.ox) / dt, vz = (C.e[14] - C.oz) / dt, ok = Math.hypot(vx, vz) < 25;
            C.vx = mix(C.vx, ok ? vx : 0, 0.5); C.vz = mix(C.vz, ok ? vz : 0, 0.5);
          }
          C.ox = C.e[12]; C.oz = C.e[14];
          const g = host.groundAt(C.ox, C.oz, C.g);
          if (fin(g)) C.g = g;
          if (!C.r && C.obj.charred && w && w.remains) {
            // Destroyed while it was going off.
            C.r = w.remains.find((q) => q.v && q.v.obj === C.obj) || null;
          }
          if (C.r && !C.F && host.fires) { const F = host.fires.glowAt(C.ox, C.oz); if (F && F.r === C.r) C.F = F; }
          if (((C.r && C.r.out) || !C.obj.parent) && !C.gone) { C.gone = true; C.i = C.pops.length; C.end = C.age; for (const p of C.pops) p.J = null; }
        }
        while (C.i < C.pops.length && C.pops[C.i].t <= C.age) fire(C, C.pops[C.i++]);
        for (const P of C.pops) {
          if (!P.J || C.age > P.t + P.life * 0.8) continue;
          if (C.age >= P.t + P.next) {
            P.next += rr(0.1, 0.18);
            throwSparks(C, P.v, P.d, rr(2, 4));
            if (rand() < 0.25) tracer(C, P.v, P.d, 0);
          }
          if (C.age >= P.t + P.roll) {
            // Another pocket driven out through the same jet.
            P.roll += rr(0.09, 0.15) / Math.max(0.6, C.share);
            if (flames.length < CAP.flames - (C.share > 0.9 ? 8 : 20)) {
              billow(P.J, rr(0.5, 0.7), P.len * T.full * rr(0.85, 1.0), { role: 3, stream: true, hot: T.heat - 0.03, life: rr(0.55, 0.7), burn: 0.55, bias: 0.7, oy: rnd(0.08), soot: 0.5 });
            }
          }
        }
        if (C.age > C.embers && C.age < C.end + 0.3 && C.i > 0 && !C.gone && C.kind !== 'critical') {
          C.embers += rr(0.08, 0.16);
          const v = C.tail[rand() < 0.5 ? 0 : 1];
          throwSparks(C, v, v.side ? [v.nx * 0.6, 0.8, v.nz * 0.6] : [0, 1, 0], 2, true);
        }
        if (C.age < C.end + 2.3) list[k++] = C;
      }
      list.length = k;
      k = 0;
      strays = 0;
      for (const p of sparks) {
        if (!p.sent) {
          p.wait -= dt;
          if (p.wait > 0) { sparks[k++] = p; continue; }
          if (guns.list.length >= CAP.guns) continue;
          p.sent = true;
          p.age = 0;
          if (p.ember) { p.ev = [p.vx, p.vy, p.vz]; p.vx = p.vy = p.vz = 0; }
          guns.list.push(p);
        }
        const age = p.age + dt;
        if (age >= p.life) continue;
        sparks[k++] = p;
        if (p.ev && p.age > 0) { p.vx = p.ev[0]; p.vy = p.ev[1]; p.vz = p.ev[2]; p.ev = null; }
        if (p.fly) { stray(p, age, dt); strays++; } else p.gain = p.g0 * smooth(0, p.fin, age);
        if (!fin(p.x + p.y + p.z + p.gain)) throw new Error('tankcookoff: bad spark');
      }
      sparks.length = k;
      if (!rehearsal) stats.peakSparks = Math.max(stats.peakSparks, k);
    }

    function draw(dt, eye) {
      cam = eye || cam;
      const out = host.smoke.flames;
      hidden.length = 0;
      let k = 0;
      if (oldLobes.length) {
        for (let i = 0; i < out.length; i++) {
          const q = out[i];
          if (q.quick && q.tcookOld) { hidden.push(q); continue; }
          out[k++] = q;
        }
        out.length = k;
      }
      for (const L of lamps) L.ease = Math.min(1, L.ease + dt * 4);
      for (const C of list) { C.e0 = C.ex = C.ey = C.ez = 0; for (const v of C.vents) v.lit = 0; }
      k = 0;
      for (const f of flames) {
        f.t += dt;
        if (f.t >= f.life) continue;
        flames[k++] = f;
        if (f.t <= 0) continue;
        if (f.J.C.gone) f.kill = Math.max(0, f.kill - dt * 2);
        roll(f, dt);
        if (f.a > 0.005) out.push(f);
      }
      flames.length = k;
      if (!rehearsal) stats.peakFlames = Math.max(stats.peakFlames, k);
      k = 0;
      for (const o of soot) {
        const p = o.p;
        if (p.age >= p.life) continue;
        soot[k++] = o;
        if (p.age < 0 || !o.C.r) continue;
        // Drawn back into the column.
        const C = o.C, up = Math.max(0, p.y - C.g), cx = C.ox + wind.x * up * 0.12, cz = C.oz + wind.z * up * 0.12;
        const pull = 0.9 * smooth(0.3, 1, p.age) * dt;
        p.vx += (cx - p.x) * pull; p.vz += (cz - p.z) * pull;
      }
      soot.length = k;
      if (!rehearsal) stats.peakSoot = Math.max(stats.peakSoot, k);
      for (const C of list) {
        const want = (1 - Math.exp(-C.e0 / (10 * C.s))) * (0.95 + 0.05 * Math.sin(C.age * 8 + C.ph));
        C.light += (want - C.light) * (1 - Math.exp(-dt * (want > C.light ? T.rise : T.fall)));
        if (C.e0 > 1e-3) {
          const x = C.ex / C.e0, y = Math.max(C.g + 3, Math.min(C.g + 5, C.ey / C.e0)), z = C.ez / C.e0;
          const m = C.placed ? 1 - Math.exp(-dt * 6) : 1;
          C.lx = mix(C.lx, x, m); C.ly = mix(C.ly, y, m); C.lz = mix(C.lz, z, m);
          C.placed = true;
        } else { C.lx += C.vx * dt; C.lz += C.vz * dt; }
        for (const v of C.vents) {
          const g = 1 - Math.exp(-v.lit / 2.5), o = v.glow || 0;
          v.glow = o + (g - o) * (1 - Math.exp(-dt * (g > o ? T.rise : T.fall)));
        }
        if (!fin(C.light + C.lx + C.ly + C.lz)) throw new Error('tankcookoff: bad light');
      }
      hullLight();
      if (kept.length > 40) {
        k = 0;
        for (const q of kept) if (q.age < q.life) kept[k++] = q;
        kept.length = k;
      }
    }

    const held = () => list.length + sparks.length + flames.length + soot.length + kept.length + lamps.length + flared.size + oldLobes.length > 0;
    /** Before the effects move. */
    function before(dt, eye) {
      struck = null;
      updating = true;
      if (!held()) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        liftAll();
        hullOff();
        hidden.length = 0;
        launch(dt, eye);
      } catch (e) { drop(e); }
    }
    function update(dt, eye) {
      if (!held()) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        draw(dt, eye);
        if (strays) tails();
      } catch (e) { drop(e); }
    }
    function after() {
      updating = false;
      if (!held()) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        tendLamps();
        layAll();
        for (const F of flared) if (F.flare <= 0) flared.delete(F);
        if (oldLobes.length) { let k = 0; for (const q of oldLobes) if (q.t < q.life && q.t + 0.01 < 3 && flared.size + list.length + kept.length > 0) oldLobes[k++] = q; oldLobes.length = k; }
      } catch (e) { drop(e); }
    }
    function inset(on) {
      try {
        if (on) {
          if (insetOn) return;
          insetOn = true;
          liftAll();
          hullOff();
          showSparks(true);
        } else if (insetOn) {
          insetOn = false;
          if (!held()) return;
          layAll();
          hullLight();
          showSparks(false);
        }
      } catch (e) { drop(e); }
    }

    if (!rehearsal) {
      const fuel = host.fuel, flare = fuel.flare, drawFuel = fuel.draw;
      fuel.flare = function (F) {
        const ok = flare.call(this, F);
        if (ok && keeping) { flared.add(F); F.tcookBang = true; }
        return ok;
      };
      fuel.draw = function (F, dt, eye, size, lean, detail, out) {
        const n = out.length;
        const r = drawFuel.call(this, F, dt, eye, size, lean, detail, out);
        if (F.tcookBang) {
          for (let i = n; i < out.length; i++) if (out[i].quick && out[i].t <= dt * 1.01 && !out[i].tcookOld) { out[i].tcookOld = true; oldLobes.push(out[i]); }
          if (F.flare <= 0.6) F.tcookBang = false;
        }
        return r;
      };
      const up = guns.update;
      guns.update = function (dt, eye) {
        const r = up.call(this, dt, eye);
        if (strays && api.on()) try { tails(); } catch (e) { drop(e); }
        return r;
      };
    }
    return { cook, before, update, after, inset, restore, clear, start, launch, draw, list, sparks, flames, soot, kept, hidden, lamps, hullLit, lamp, liftAll, layAll, relay, tendLamps, host,
      slots,
      get busy() { return list.length + sparks.length + flames.length + soot.length > 0; } };
  }

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const s of live) try { s.restore(); } catch (e) { /* the plain cook-offs go on */ }
  }

  function create(host) {
    try {
      if (!D.FPGunfire || !D.FPWreckFire || !D.FPFuelFire || !host || !host.guns || !host.smoke || !host.fires || !host.fuel) return null;
      const sys = make(host, false);
      live.add(sys);
      last = sys;
      return sys;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of boarding: rehearses every course and names the meshes that draw them. */
  function prepare(group) {
    if (!api.on() || !D.FPGunfire || !D.FPWreckFire || !D.FPFuelFire) return [];
    const d0 = dice, p0 = prev;
    try {
      if (!stats.prepared) {
        const smoke = { list: [], flames: [], extra: 0, spawn(o) { const p = Object.assign({ age: -(o.wait || 0), rot: 0, key: 0, lit: null }, o); this.list.push(p); return p; } };
        const guns = { list: [] };
        const sys = make({ smoke, guns, glow: {}, fires: {}, shown: () => true, groundAt: () => 0, world: () => ({}) }, true);
        const eye = { x: 0, y: 3, z: 20 };
        for (let i = 0; i < COURSES.length; i++) sys.start(i * 10, 2, 0, eye, i === 4);
        for (let i = 0; i < 12; i++) {
          sys.launch(0.04, eye);
          let k = 0;
          for (const p of guns.list) { p.age += 0.04; if (p.age < p.life) guns.list[k++] = p; }
          guns.list.length = k;
          smoke.flames.length = 0;
          sys.draw(0.04, eye);
          for (const p of smoke.list) p.age += 0.04;
        }
        if (!guns.list.length || !smoke.flames.length) throw new Error('tankcookoff: rehearsal drew nothing');
      }
      const kids = (group && group.children) || [];
      const out = kids.filter((o) => o.name === 'gunfire').concat(kids.filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE).slice(0, 1));
      stats.prepared++;
      stats.meshes = out.length;
      return out;
    } catch (e) { drop(e); return []; } finally { dice = d0; prev = p0; }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('tankcookoff') === '0'; } catch (e) { off = false; }
  const api = {
    T, CAP, COURSES, create, prepare, drop, openings, failed: false, error: '', stats,
    get off() { return off; },
    set off(v) {
      off = !!v;
      if (off) for (const s of live) try { s.restore(); } catch (e) { drop(e); }
    },
    on: () => !off && !api.failed,
    /** The next cook-off is a critical hit. */
    critical() { struck = true; },
    reseed(n) {
      dice = 1 + ((Math.imul(Math.abs(n | 0) + 1, 2654435761) >>> 1) % 2147483645);
      prev = -1;
      rand(); rand();
    },
    sys: () => last,
  };
  D.FPTankCookOff = api;
})(typeof window !== 'undefined' ? window : globalThis);
