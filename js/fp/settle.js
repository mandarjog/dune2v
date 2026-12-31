/* global Dune2 */
/**
 * How the dust and smoke of a fight age, seen from a tank.
 *
 * The puffs of js/fp/effects.js keep most of their depth for the greater part of their
 * life while they go on swelling, climbing and wandering apart, each on its own. After a
 * few bursts that leaves a thin veil over the fight with no source to be seen.
 *
 * Here the puffs of one burst, hit, shot or explosion age together as one cloud. Nothing
 * changes while the cloud is fresh. After that its puffs stop wandering and keep their
 * place in it. The root of the cloud stays over the place it came from and the wind leans
 * the rest of it over, faster higher up. Dust falls back and spreads along the ground,
 * and smoke that has cooled stops climbing. The cloud thins from its fringe and top
 * inward, so the core over the source is the last to go. Where clouds pile up on one
 * another the older ones give way sooner; one standing alone keeps its body.
 *
 * The puffs themselves move and live as before: what is worked out here is laid over them
 * only when they are drawn for the tank view. The tactical inset, the command view and the
 * ornithopter see the plain puffs, and no random numbers are drawn.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (v) => { v = clamp01(v); return v * v * (3 - 2 * v); };

  const T = {
    ease: 0.8, // seconds over which ageing takes hold
    keep: 0.95, // share of each puff's own wandering that is taken back
    gather: 0.7, // pull per second toward each puff's place in the cloud
    narrow: 0.72, // share of its width across the wind that the cloud keeps
    grow: 0.45, // share of later swelling kept in a thick fight (0.25 more alone)
    erode: 0.25, // how much further the fringe is eaten away
    body: 0.95, // how much of the plain thinning the core holds off
    wind: 0.85, // share of the wind that carries the cloud
    flat: 0.45, // how far settling dust spreads sideways
    lone: 2.0, // span of a cloud standing alone
    crowded: 0.95, // span of one in a thick fight
    load0: 1.5, load1: 3.8, // clouds in view (a burst at 40 m counts one) over which they go from lone to crowded
    pile: 0.4, // how much sooner an older cloud clears under a newer one
    near: 12, // metres within which clouds pile up
    eye: 14, // metres from the eye within which old dust thins further
  };

  // hold: seconds left untouched. span: seconds from then until gone. sink: m/s downward
  // (negative climbs on). lift: share of the puff's own climb kept. fall: how steeply it thins.
  const KINDS = {
    dust: { hold: 1.0, span: 2.6, sink: 1.3, lift: 0, flat: 1, fall: 1.1 },
    low: { hold: 1.0, span: 2.4, sink: 0.4, lift: 0, flat: 0.8, fall: 1.1 },
    strand: { hold: 1.0, span: 1.6, sink: 1.0, lift: 0, flat: 0.6, fall: 1.4 },
    soot: { hold: 0.9, span: 2.0, sink: 0.1, lift: 0.3, flat: 0.5, fall: 1.3 },
    hang: { hold: 0.9, span: 2.1, sink: 0.2, lift: 0.2, flat: 0.6, fall: 1.3 },
    gas: { hold: 0.7, span: 2.0, sink: 0, lift: 0.25, flat: 0.7, fall: 1.3 },
    blast: { hold: 2.1, span: 4.0, sink: 0, lift: 0.65, flat: 0.4, fall: 1.1, loose: 0.3 },
    ring: { hold: 1.3, span: 2.6, sink: 0.4, lift: 0, flat: 0.9, fall: 1.3 },
  };

  /** What a puff of a cloud of `what` is. */
  function kindOf(p, what, g) {
    const strand = !!p.o && !p.heat && !p.earth && p.fin === 0.5 && p.drift === 1.6;
    const low = p.wide >= 1.25 && !p.heat && p.y - g < 2;
    if (what === 'blast') return strand ? 'strand' : p.heat ? 'blast' : 'ring';
    if (what === 'gun') return low ? 'low' : 'gas';
    if (what === 'hit') return low ? 'low' : p.earth || p.heat ? 'soot' : 'hang';
    if (strand) return 'strand';
    if (p.heat) return 'soot';
    return low ? 'low' : 'dust';
  }

  /** Depth left at u (0 fresh, 1 gone): eases out of the fresh look and tails off. */
  function fade(u, fall) {
    if (u <= 0) return 1;
    if (u >= 1) return 0;
    // Soft start, then a steady thinning with a long, faint tail.
    const v = u * u * (3 - 2 * u);
    return Math.pow(1 - v, fall);
  }

  const sizeOf = (p, age) => {
    const t = clamp01(age / p.life);
    const grow = p.grow ? 0.55 * (1 - Math.exp(-age * p.grow)) + 0.45 * Math.pow(t, 0.7) : Math.pow(t, 0.6);
    return (p.s0 + (p.s1 - p.s0) * grow) * 1.15;
  };
  const plainAt = (p, age) => { const t = clamp01(age / p.life); return (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5); };

  const massOf = (p, age) => { const z = sizeOf(p, age); return p.a * plainAt(p, age) * z * z; };
  // The core holds its body against the plain thinning; the fringe gives way first.
  function bodyOf(R, age) {
    const now = plainAt(R.p, age);
    return now > 0.01 && now < R.a0 ? Math.min(2, 1 + (R.a0 / now - 1) * T.body * Math.min(1, (1 - R.edge) * 1.3) * smooth((age - R.hold) / 1.1) * smooth((1 - age / R.p.life) / 0.25)) : 1;
  }

  /** host: { wind, ground(x, z, fallback) } */
  function create(host) {
    const wind = host.wind || { x: 0, z: 0 };
    const ground = host.ground || ((x, z, f) => f);
    const clouds = [], spent = [];
    let crowd = 0, load = 0, drawn = 0, gone = 0;

    /**
     * Take the puffs list[from..to) as one cloud born at (x, g, z).
     * what: 'burst', 'hit', 'gun' or 'blast'.
     */
    function take(list, from, to, what, x, g, z, s) {
      if (api.off || !(to > from) || !Number.isFinite(x + g + z)) return null;
      s = s || 1;
      const C = { what, x, g, z, s, age: 0, ax: x, az: z, cx: x, cy: g, cz: z, pile: 0, left: 1, fit: 1, puffs: [], weight: what === 'gun' ? 0.35 : what === 'hit' ? 0.6 : what === 'blast' ? 1.2 : 0.5 + 0.5 * s };
      let mx = 0, mz = 0;
      for (let i = from; i < to; i++) {
        const p = list[i];
        if (!p || p.lane === 1 || p.only || p.spray || p.grav || p.lit || !p.wispy || p.life < 1.2 || p.settle) continue;
        const k = kindOf(p, what, g), K = KINDS[k];
        const run = p.drag > 0 ? 1 / p.drag : 1;
        let hold = K.hold;
        if (p.heat && p.burn > 0) hold = Math.max(hold, p.burn * Math.max(1, p.lobe && p.hub ? p.hub[3] : 1) + 0.1);
        if (p.earth) hold = Math.max(hold, p.earth[0] + p.earth[1] * 0.45);
        if (hold > p.life - 0.5) continue;
        const R = {
          p, C, K, k, hold, span: K.span, rx: p.x + p.vx * run, ry: p.y + (p.vy + p.rise * hold) * run - g, rz: p.z + p.vz * run,
          out: 0, edge: 0, dx: 0, dy: 0, dz: 0, ox: 0, oz: 0, wx: 0, wz: 0, t: 0, u: 0, a: 1, size: 0, size0: 0, a0: 1, spin: 0, g0: 0, g1: 0,
          on: false, vary: (p.seed * 7.13) % 1,
        };
        C.puffs.push(R);
        mx += R.rx; mz += R.rz;
      }
      const n = C.puffs.length;
      if (!n) return null;
      // A shell's dust stays over its crater. Gas from a gun and soot off a plate stay where they were thrown.
      const off = what === 'gun' ? 0.8 : what === 'hit' ? 0.6 : 0;
      C.ax = x + (mx / n - x) * off; C.az = z + (mz / n - z) * off;
      const ws = Math.hypot(wind.x, wind.z), ux = ws > 0.1 ? wind.x / ws : 0, uz = ws > 0.1 ? wind.z / ws : 0;
      let far = 1, top = 1;
      for (const R of C.puffs) { R.out = Math.hypot(R.rx - C.ax, R.rz - C.az); if (R.out > far) far = R.out; if (R.ry > top) top = R.ry; }
      for (const R of C.puffs) {
        // The fringe, the top and the upwind side go first; the core over the source stays longest.
        const out = clamp01(R.out / far), up = clamp01(R.ry / top), lee = ((R.rx - C.ax) * ux + (R.rz - C.az) * uz) / far;
        const edge = (R.edge = clamp01(R.k === 'blast' ? out * 0.6 + up * 0.4 : R.k === 'low' || R.k === 'ring' ? out * 0.9 - lee * 0.1 : out * 0.5 + up * 0.5 - lee * 0.25));
        R.span = Math.max(1.1, R.K.span * (R.k === 'blast' ? 1.4 - 0.65 * edge : 1.9 - 1.15 * edge) * (0.9 + 0.2 * R.vary));
        R.p.settle = R;
      }
      clouds.push(C);
      return C;
    }

    /** How much younger dust lies over each cloud, on the ground or along the same line of sight. */
    function piles(cam) {
      for (let c = 0; c < clouds.length; c++) {
        const C = clouds[c], reach = T.near * Math.max(1, C.s);
        const vx = C.cx - cam.x, vz = C.cz - cam.z, d0 = Math.max(1, Math.hypot(vx, vz));
        let sum = 0;
        for (let o = c + 1; o < clouds.length; o++) {
          const O = clouds[o], dx = O.cx - C.cx, dz = O.cz - C.cz, d = Math.sqrt(dx * dx + dz * dz);
          if (d > 45) continue;
          const across = Math.abs(dx * vz - dz * vx) / d0;
          const over = Math.max(1 - d / reach, 0.7 * (1 - across / reach) * (1 - d / 45));
          if (over > 0) sum += over * O.weight * O.left;
        }
        C.pile = sum;
      }
    }

    function update(dt, cam) {
      if (!(dt > 0)) return;
      let sum = 0, n = 0;
      const ws = Math.sqrt(wind.x * wind.x + wind.z * wind.z), ux = ws > 0.1 ? wind.x / ws : 1, uz = ws > 0.1 ? wind.z / ws : 0;
      piles(cam);
      for (let c = 0; c < clouds.length; c++) {
        const C = clouds[c];
        C.age += dt;
        const thick = Math.max(crowd * 0.75, smooth(C.pile / 1.2));
        const pace = (T.lone + (T.crowded - T.lone) * thick) / (1 + T.pile * 0.5 * Math.min(1, C.pile));
        const grow = T.grow + 0.25 * (1 - thick);
        let cx = 0, cy = 0, cz = 0, live = 0, left = 0, was0 = 0, now0 = 0, fresh0 = 0;
        for (let i = 0; i < C.puffs.length; i++) {
          const R = C.puffs[i], p = R.p, K = R.K;
          const age = p.age + dt;
          if (age >= p.life) continue;
          if (R.u >= 1) { was0 += massOf(p, age); continue; }
          if (age > R.hold) {
            // Where js/fp/effects.js is about to move this puff.
            const drag = Math.exp(-p.drag * dt), vx = p.vx * drag, vy = p.vy * drag + p.rise * dt, vz = p.vz * drag;
            let wx = 0, wy = 0, wz = 0;
            if (p.drift) {
              const q = p.drift * Math.min(1, age / 1.5), ph = p.seed * 40 + age * 0.7;
              wx = Math.sin(ph) * q; wz = Math.cos(ph * 1.3) * q; wy = Math.sin(ph * 0.8 + 2) * q * 0.5;
              if (p.lean && age > 0.6) { const l = Math.min(1, (age - 0.6) * 1.2); wx += p.lean[0] * l; wy += p.lean[1] * l; wz += p.lean[2] * l; }
            }
            const blow = p.blow * (0.25 + 0.75 * Math.min(1, age / 1.2)) * (0.6 + clamp01((p.y - p.g) / 12) * 0.7);
            if (!R.on) {
              R.on = true;
              R.size = R.size0 = sizeOf(p, Math.max(R.hold, p.age));
              R.a0 = plainAt(p, Math.max(R.hold, p.age));
              R.ox = p.x - C.ax; R.oz = p.z - C.az;
              R.g0 = R.g1 = ground(p.x, p.z, C.g);
              // The fringe has gone before the plain puff would have; the core lasts about as long.
              R.span = Math.min(R.span, Math.max(1.1, ((p.life - R.hold) * (2.2 - 1.3 * R.edge)) / T.lone));
            }
            R.t += dt / pace;
            R.u = Math.min(1, R.t / R.span);
            R.a = fade(R.u, K.fall);
            const e = smooth((age - R.hold) / T.ease), edt = e * dt;
            const was = sizeOf(p, Math.max(R.hold, p.age));
            R.size += Math.max(0, sizeOf(p, age) - was) * (1 - (1 - grow) * e);
            R.spin += p.spin * 0.75 * edt;

            const y = p.y + R.dy, h = Math.max(0, y - R.g1);
            // One wind for the whole cloud: slow at its root, faster higher up.
            const shear = T.wind * (0.12 + 1.1 * smooth(h / 6)) * (0.92 + 0.16 * R.vary);
            R.wx += wind.x * shear * edt; R.wz += wind.z * shear * edt;
            const tight = 1 - (K.loose || 0), keep = T.keep * tight;
            // Narrow across the wind, drawn out along it.
            const along = R.ox * ux + R.oz * uz, across = R.oz * ux - R.ox * uz;
            const narrow = 1 - (1 - T.narrow) * tight * smooth(R.u * 2.2);
            const ta = along * (along > 0 ? 1 : narrow), tc = across * narrow;
            const tx = C.ax + R.wx + ux * ta - uz * tc, tz = C.az + R.wz + uz * ta + ux * tc;
            const x = p.x + R.dx + wind.x * shear * edt, z = p.z + R.dz + wind.z * shear * edt;
            const pull = T.gather * tight;
            R.dx += (-(wx + vx) * keep + wind.x * (shear - blow) + (tx - x) * pull) * edt;
            R.dz += (-(wz + vz) * keep + wind.z * (shear - blow) + (tz - z) * pull) * edt;
            // Dust falls back, faster from higher up, and comes to rest just over the ground.
            const rest = 0.6 + 0.22 * R.size;
            const sink = K.sink > 0 ? K.sink * (0.6 + Math.min(1.5, h / 5)) * clamp01((h - rest) / 1.2) : K.sink;
            const lift = K.lift * (R.k === 'blast' ? 0.5 + 0.8 * clamp01(h / 8) : 1);
            R.dy += (-wy * keep - vy * (1 - lift) - sink) * edt;
            // Follow the ground it drifts over.
            if (R.k !== 'blast') {
              const g1 = ground(p.x + R.dx, p.z + R.dz, R.g1);
              if (Number.isFinite(g1)) { const dg = (g1 - R.g1) * Math.min(1, dt * 8); R.g1 += dg; R.dy += dg * e; }
            }
          }
          if (R.u >= 1) continue;
          const mass = massOf(p, age);
          was0 += mass;
          if (R.on) {
            const k = R.size / Math.max(1e-3, sizeOf(p, age));
            now0 += mass * k * k * R.a * bodyOf(R, age) * (1 + 0.15 * (1 - R.edge) * smooth((age - R.hold) / 1.1));
          } else fresh0 += mass;
          live++;
          left += R.a;
          cx += p.x + R.dx; cy += p.y + R.dy; cz += p.z + R.dz;
        }
        if (!live) { spent.push(C); continue; }
        clouds[n++] = C;
        C.cx = cx / live; C.cy = cy / live; C.cz = cz / live;
        C.left = left / C.puffs.length;
        // Never more dust from the cloud as a whole than the plain puffs would show.
        const fit = now0 > 0 && now0 > was0 - fresh0 ? Math.max(0, was0 - fresh0) / now0 : 1;
        C.fit += (fit - C.fit) * Math.min(1, dt * (fit < C.fit ? 8 : 1.5));
        const d = Math.max(12, Math.hypot(C.cx - cam.x, C.cz - cam.z));
        if (d < 220) sum += C.weight * C.left * Math.min(1.6, 40 / d);
      }
      clouds.length = n;
      if (spent.length > 40) {
        let k = 0;
        for (const C of spent) if (C.puffs.some((R) => R.p.age < R.p.life)) spent[k++] = C;
        spent.length = k;
      }
      load = sum;
      const want = smooth((sum - T.load0) / (T.load1 - T.load0));
      crowd += (want - crowd) * (1 - Math.exp(-dt * (want > crowd ? 2.5 : 0.8)));
      if (!n) crowd = 0;
    }

    /** Depth key of a puff where it is drawn; -1 once it has cleared. */
    function key(R, cam) {
      if (R.u >= 1) { gone++; return -1; }
      const p = R.p, x = p.x + R.dx - cam.x, y = p.y + R.dy - cam.y, z = p.z + R.dz - cam.z;
      return x * x + y * y + z * z;
    }

    /** Lay the ageing over instance m, just written for the plain puff. */
    function put(R, m, arr, cam) {
      if (!R.on) return;
      const { iPos, iCol, iA, iB, iD, iE } = arr, j = m * 4, i = m * 3, p = R.p, u = R.u;
      iPos[i] += R.dx; iPos[i + 1] += R.dy; iPos[i + 2] += R.dz;
      iB[j] += R.g1 - R.g0;
      if (iA[j] > R.size) iA[j] = R.size;
      iA[j + 1] -= R.spin;
      if (p.earth && iE) iE[j + 1] -= R.spin * 0.4;
      const e = smooth((p.age - R.hold) / 1.1);
      let a = R.a * bodyOf(R, p.age) * R.C.fit;
      const ex = iPos[i] - cam.x, ey = iPos[i + 1] - cam.y, ez = iPos[i + 2] - cam.z, d = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (d < T.eye) a *= 1 - 0.5 * e * smooth(1 - d / T.eye);
      iCol[j + 3] *= a;
      iA[j + 3] = Math.max(0, Math.min(0.72, iA[j + 3] + T.erode * e * (R.edge * 1.3 - 0.45 + u * 0.3)));
      // Drawn out along the wind, as far as the wind crosses the line of sight.
      const ws = Math.sqrt(wind.x * wind.x + wind.z * wind.z), dh = Math.sqrt(ex * ex + ez * ez);
      const cross = ws > 0.1 && dh > 0.1 ? Math.abs(wind.x * ez - wind.z * ex) / (ws * dh) : 0;
      const f = T.flat * R.K.flat * e * (0.45 + 0.55 * cross) * (0.6 + 0.6 * R.edge);
      if (p.earth) {
        const w0 = iD[j + 2];
        iD[j + 2] = w0 + f;
        iB[j + 3] *= w0 / (w0 + f);
      } else {
        const w0 = iD[j + 2], k = iD[j];
        const area = (w) => (1 + (w - 1) * k) * (1 - (w - 1) * k * 0.6);
        iD[j + 2] = w0 + f;
        iB[j + 3] *= Math.min(1, area(w0) / Math.max(0.05, area(w0 + f)));
      }
      drawn++;
    }

    const sys = {
      take, update, key, put, clouds,
      get busy() { return clouds.length > 0; },
      get crowd() { return crowd; },
      get load() { return load; },
      stats() { const o = { clouds: clouds.length, load, crowd, drawn, gone }; drawn = gone = 0; return o; },
      clear() {
        for (const L of [clouds, spent]) { for (const C of L) for (const R of C.puffs) R.p.settle = null; L.length = 0; }
        crowd = load = 0;
      },
    };
    last = sys;
    return sys;
  }

  let last = null;
  // `plain` draws the untouched puffs while the ageing runs on, for comparing one frame.
  const api = { create, fade, kindOf, T, KINDS, off: false, plain: false, sys: () => last };
  D.FPSettle = api;
})(typeof window !== 'undefined' ? window : globalThis);
