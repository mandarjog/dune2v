/* global Dune2 */
/**
 * Shells bursting on armor, seen from the tank.
 *
 * js/fp/gunfire.js drew that fire with a few cards that broke into flecks. Here a compact flash
 * opens into overlapping pockets of burning gas that splash across the plate, stall, roll upward
 * and cool into the soot. Each burst takes one of five courses.
 *
 * Drawn with the lobes of js/fp/fuelfire.js, sorted among the smoke. The plain burst still runs and
 * keeps its sparks, soot and dust; its fire is hidden. Off with D.FPArmorBurst.off = true or
 * ?armorburst=0, or on any failure, it is as it was. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9270, bag = [], prev = -1;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const fin = (v) => Number.isFinite(v);

  const JET = 1, STAR = 2, LOBE = 3, HALO = 4;
  const CAP = { flames: 64, bursts: 16, least: 3 };
  const T = { size: 3.6, heat: 1.14, reach: 1.4, burn: 0.4, life: 0.44, rise: 0.04, soot: 0.18, flash: 0.68, flashGain: 0.7, flashHeat: 0.88 };
  const COURSES = ['splash', 'climb', 'rebound', 'glance', 'fork'];
  // [across the plate, up, out from the plate, size, delay]
  const SHAPES = {
    splash: [[1.15, 0.1, 0.35, 0.95, 0.01], [-1.1, 0.15, 0.35, 0.9, 0.015], [0.55, 0.5, 0.5, 1, 0.02], [-0.5, 0.55, 0.45, 0.95, 0.03], [0.05, 0.85, 0.4, 0.85, 0.05], [1.6, 0.4, 0.4, 0.7, 0.05], [-1.5, 0.45, 0.35, 0.65, 0.06]],
    climb: [[0.15, 0.8, 0.35, 1.05, 0.01], [0.3, 1.45, 0.3, 1.1, 0.03], [-0.4, 0.45, 0.5, 0.85, 0.02], [0.5, 2.0, 0.2, 0.95, 0.06], [0.7, 0.35, 0.45, 0.75, 0.03], [0.0, 1.2, 0.6, 0.8, 0.08], [0.85, 1.7, 0.25, 0.65, 0.09]],
    rebound: [[0.1, 0.35, 1.2, 1.15, 0.01], [0.5, 0.7, 0.8, 1, 0.02], [-0.45, 0.55, 0.85, 1, 0.025], [0.0, 1.0, 1.0, 0.95, 0.05], [0.75, 0.15, 0.6, 0.75, 0.03], [-0.6, 0.1, 0.7, 0.75, 0.04], [0.2, 0.6, 1.6, 0.8, 0.07]],
    glance: [[0.8, 0.35, 0.35, 1.05, 0.01], [1.4, 0.65, 0.35, 1.05, 0.025], [1.95, 0.95, 0.4, 0.95, 0.045], [0.4, 0.6, 0.6, 0.85, 0.03], [1.1, 0.05, 0.5, 0.7, 0.04], [-0.5, 0.2, 0.4, 0.65, 0.03], [1.6, 1.35, 0.3, 0.7, 0.08]],
    fork: [[0.5, 0.55, 0.4, 1.05, 0.01], [-0.5, 0.4, 0.4, 0.95, 0.02], [0.95, 1.1, 0.4, 1.05, 0.04], [-1.05, 0.75, 0.45, 0.95, 0.05], [0.05, 0.65, 0.8, 0.95, 0.03], [1.2, 1.55, 0.35, 0.8, 0.08], [-1.45, 0.9, 0.4, 0.7, 0.09]],
  };
  const KEPT = ['gain', 'heat', 's0', 's1', 'l0', 'l1', 'hold', 'cover'];
  const stats = { bursts: 0, thinned: 0, refused: 0, prepared: 0, meshes: 0, peakFlames: 0, peakBursts: 0, splash: 0, climb: 0, rebound: 0, glance: 0, fork: 0 };
  const live = new Set();
  let last = null;
  const world = () => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null);

  /** Each course once in five, and never the same one twice running. */
  function nextCourse() {
    if (!bag.length) {
      bag = COURSES.map((_, i) => i);
      for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)), t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
      if (bag[bag.length - 1] === prev) { const t = bag[0]; bag[0] = bag[bag.length - 1]; bag[bag.length - 1] = t; }
    }
    prev = bag.pop();
    return COURSES[prev];
  }

  function make(host, rehearsal) {
    const flames = [], bursts = [], kept = [];
    const guns = host.guns, wind = host.wind || { x: 0, z: 0 };
    let cam = { x: 0, y: 0, z: 0 };
    const W = () => (rehearsal ? null : host.world ? host.world() : world());

    function keep(p) {
      const was = {};
      for (const k of KEPT) was[k] = p[k];
      kept.push({ p, was });
    }
    function hide(from) {
      const list = guns.list;
      for (let i = from; i < list.length; i++) {
        const p = list[i];
        if (p.kind === LOBE) { keep(p); p.gain = 0; p.s0 = p.s1 = 0; }
        else if (p.kind === STAR) { keep(p); p.gain *= T.flashGain; p.heat *= T.flashHeat; p.s0 *= T.flash; p.s1 *= T.flash; p.hold = 0.2; p.cover = 0.6; }
        else if (p.kind === JET) { keep(p); p.gain *= 0.6; p.heat *= 0.88; p.s0 *= 0.8; p.s1 *= 0.8; p.l0 *= 0.75; p.l1 *= 0.75; p.hold = 0.2; p.cover = 0.6; }
        else if (p.kind === HALO) { keep(p); p.gain *= 0.8; }
      }
    }

    function hullAt(x, z) {
      const w = W();
      if (!w || !w.units) return null;
      let best = null, bd = 36;
      for (const v of w.units.values()) {
        if (!v || !v.obj || !v.drive || v.obj.visible === false) continue;
        const o = v.obj.position, d = (o.x - x) ** 2 + (o.z - z) ** 2;
        if (d < bd) { bd = d; best = v.obj; }
      }
      return best;
    }

    function lobe(B, t, u, o, size, lag, core) {
      const s = B.s, R = T.reach * s * B.reach, sd = B.side * t;
      const f = { fuel: true, aburst: true, B, x: B.x, y: B.y, z: B.z, w: 1, h: 1, mode: 3, f: 0, f0: rand() < 0.5 ? 0 : 32, skip: rr(3, 6), end: rr(10, 13),
        lx: 0, lz: 0, tilt: rnd(1.4), spin: (sd >= 0 ? -1 : 1) * rr(1.4, 2.8), flip: rand() < 0.5 ? -1 : 1, heat: 1, hot: T.heat + (core ? 0.1 : rnd(0.06) - 0.03 * Math.hypot(t, u)),
        cover: 0.9, seed: rand(), a: 0, pull: 0.8, vf: 0, age: 0, glow: 0.8, soot: core ? 0.1 : T.soot * rr(0.8, 1.2), veil: 0.5, fray: 0.1, bias: 0, key: 0,
        t: -lag, life: T.life * B.long * rr(0.95, 1.05), burn: T.burn * B.long * rr(0.9, 1.08), tall: B.tall * rr(0.92, 1.08), wide: B.wide,
        size: T.size * s * size * B.fat, dx: (B.tx * sd + B.nx * o) * R, dy: (u + B.ny * o) * R, dz: (B.tz * sd + B.nz * o) * R,
        lift: rr(0.5, 0.9) * s, ph: rand() * 20, core, front: core ? 1.2 : rr(0.2, 0.8) - 0.3 * u, wx: 0, wz: 0 };
      flames.push(f);
      return f;
    }

    /** Returns false when there is no room, and the plain burst stays. */
    function start(h, s, eye) {
      if (!h || !fin(h.x + h.y + h.z + h.nx + h.ny + h.nz + s) || !(s > 0)) return false;
      cam = eye || cam;
      const room = CAP.flames - flames.length;
      if (room < CAP.least || bursts.length >= CAP.bursts) { stats.refused++; return false; }
      const far = Math.hypot(h.x - cam.x, h.y - cam.y, h.z - cam.z), near = !!h.own || far < 7;
      const S = s * (h.size || 1), small = S < 0.7;
      const nl = Math.hypot(h.nx, h.ny, h.nz) || 1, tl = Math.hypot(h.nx, h.nz) || 1;
      const g = host.groundAt ? host.groundAt(h.x, h.z, h.y - 1.4) : h.y - 1.4;
      const bud = host.budget ? clamp01(host.budget()) : 1;
      const full = small ? 5 : 8;
      const n = Math.max(CAP.least, Math.min(room, Math.round(full * (bursts.length > 5 ? 0.6 + 0.1 * bud : 1) * (far > 120 ? 0.7 : 1))));
      const course = nextCourse();
      const B = { course, x: h.x, y: h.y, z: h.z, nx: h.nx / nl, ny: h.ny / nl, nz: h.nz / nl, tx: -h.nz / tl, tz: h.nx / tl, g: fin(g) ? g : h.y - 1.4,
        s: S * (near ? 0.55 : 1) * (1 + 0.25 * smooth(30, 100, far)) * (small ? 1.4 : 1) * (S > 1.1 ? 0.9 : 1), k: near ? 0.7 : 1, side: rand() < 0.5 ? -1 : 1,
        reach: rr(0.9, 1.1) * (small ? 0.85 : 1), long: rr(0.92, 1.08) * (small ? 0.8 : 1), fat: rr(0.95, 1.08) * (1 + (full - n) * 0.06),
        tall: course === 'climb' ? 1.15 : course === 'splash' ? 0.9 : 1.02, wide: course === 'splash' || course === 'glance' ? 1.15 : 1,
        age: 0, end: T.life * 1.2, obj: null, ox: 0, oz: 0, mx: 0, mz: 0 };
      B.end *= B.long;
      B.obj = hullAt(h.x, h.z);
      if (B.obj) { B.ox = B.obj.position.x; B.oz = B.obj.position.z; }
      bursts.push(B);
      lobe(B, 0, 0.15, 0.4, 1.1, -0.005, true);
      const shape = SHAPES[course];
      for (let i = 0; i < n - 1; i++) {
        const q = shape[i];
        const f = lobe(B, q[0] + rnd(0.12), q[1] + rnd(0.1), q[2] + rnd(0.08), q[3] * rr(0.92, 1.08), q[4] * 0.5, false);
        if (i === 4 || i === 5) { f.mode = 2; f.f = rand() * 64; f.cover = 0.85; f.hot += 0.08; f.lift *= 1.6; f.front = 1; }
      }
      if (!rehearsal) {
        stats.bursts++; stats[course]++;
        if (n < full) stats.thinned++;
        stats.peakFlames = Math.max(stats.peakFlames, flames.length);
        stats.peakBursts = Math.max(stats.peakBursts, bursts.length);
      }
      return true;
    }

    function roll(f, dt) {
      const B = f.B, t = f.t / f.life, b = Math.min(1, f.t / f.burn);
      const go = 1 - Math.exp(-f.t * 22);
      const s = f.size * (0.7 + 0.3 * go) * (1 + 0.04 * t);
      const wob = Math.sin(f.t * 6 + f.ph) * 0.08 * B.s * t;
      f.wx += wind.x * 0.25 * t * dt; f.wz += wind.z * 0.25 * t * dt;
      const stay = f.core ? 1 : 0.75;
      f.x = B.x + f.dx * go + B.nx * (0.3 + 0.2 * s) + B.tx * wob + f.wx + B.mx * stay;
      f.z = B.z + f.dz * go + B.nz * (0.3 + 0.2 * s) + B.tz * wob + f.wz + B.mz * stay;
      f.y = Math.max(B.g + s * 0.32, B.y + f.dy * go + f.lift * t * t * 1.5 + 0.15 * B.s);
      const dist = Math.hypot(f.x - cam.x, f.y - cam.y, f.z - cam.z);
      const face = (B.nx * (cam.x - B.x) + B.nz * (cam.z - B.z)) / (Math.hypot(cam.x - B.x, cam.z - B.z) || 1);
      f.w = s * f.wide; f.h = s * f.tall;
      f.tilt += f.spin * dt;
      f.a = smooth(0, T.rise, f.t) * (1 - smooth(0.45, 1, t)) * smooth(2, 5, dist) * B.k;
      f.heat = f.hot - 0.05 * b - 0.14 * smooth(0.3, 1, b);
      if (f.mode === 2) { f.f = (f.f + dt * 30) % 64; f.w = s * 0.85; f.h = s * 1.1; f.veil = 0.3 + 0.4 * t; }
      else f.f = f.f0 + f.skip + (f.end - f.skip) * (0.75 * b + 0.25 * t);
      f.fray = 0.05 + 0.3 * smooth(0.5, 1, t);
      f.age = t * 1.3;
      f.glow = 1.2 * (1 - b);
      f.vf = f.mode === 2 ? (Math.floor(f.seed * 64) + f.t * 12) % 64 : Math.floor(f.seed * 64);
      f.pull = 0.2 + (0.4 + 0.25 * s) * smooth(-0.4, 0.2, face);
      // Ahead of its own soot while it burns, back among it as it cools.
      const key = Math.max(0.1, dist - 1.2 - f.front - 2 * (1 - smooth(0.6, 1, b)));
      f.key = key * key;
      if (!fin(f.key + f.h + f.a + f.heat)) throw new Error('armorburst: bad flame');
    }

    function draw(dt, eye) {
      cam = eye || cam;
      let k = 0;
      for (const B of bursts) {
        B.age += dt;
        if (B.age > B.end) continue;
        bursts[k++] = B;
        if (B.obj) {
          const mx = B.obj.position.x - B.ox, mz = B.obj.position.z - B.oz;
          if (fin(mx + mz) && mx * mx + mz * mz < 100) { B.mx = mx; B.mz = mz; } else B.obj = null;
        }
      }
      bursts.length = k;
      const out = host.smoke.flames;
      k = 0;
      for (const f of flames) {
        f.t += dt;
        if (f.t >= f.life) continue;
        flames[k++] = f;
        if (f.t <= 0) continue;
        roll(f, dt);
        if (f.a > 0.005) out.push(f);
      }
      flames.length = k;
      k = 0;
      for (const q of kept) if (q.p.age < q.p.life) kept[k++] = q;
      kept.length = k;
    }

    function strip() {
      const out = host.smoke.flames;
      let k = 0;
      for (let i = 0; i < out.length; i++) if (!out[i].aburst) out[k++] = out[i];
      out.length = k;
      flames.length = bursts.length = 0;
    }
    function restore() {
      const held = flames.length + kept.length > 0;
      for (const q of kept) Object.assign(q.p, q.was);
      kept.length = 0;
      strip();
      if (held && !rehearsal) {
        if (host.shown() && guns.list.length) guns.update(0, cam);
        if (host.smoke.update) host.smoke.update(0, cam);
      }
    }
    function clear() { strip(); kept.length = 0; }

    const sys = { start, draw, restore, clear, hide, flames, bursts, kept, host };
    if (!rehearsal) {
      const hit = guns.hit, up0 = guns.update, drop0 = guns.clear, fires = host.fires, up = fires.update, clear0 = fires.clear;
      guns.hit = function (h, s, eye) {
        const from = guns.list.length, r = hit.call(this, h, s, eye);
        if (guns.list.length === from) return r;
        try {
          if (api.on() && host.shown() && sys.start(h, s, eye)) hide(from);
        } catch (e) { drop(e); }
        return r;
      };
      guns.clear = function () { step = 0; clear(); return drop0.call(this); };
      let step = 0; // js/fp/aftermath.js may run the fires ahead on their own
      guns.update = function (dt, eye) { step += dt; return up0.call(this, dt, eye); };
      fires.update = function (dt, eye) {
        const r = up.call(this, dt, eye), st = step;
        step = 0;
        if (flames.length + kept.length + bursts.length) {
          try {
            if (!api.on() || !host.shown()) restore();
            else sys.draw(st, eye);
          } catch (e) { drop(e); }
        }
        return r;
      };
      fires.clear = function () { clear(); return clear0.call(this); };
    }
    return sys;
  }

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const s of live) try { s.restore(); } catch (e) { /* the plain bursts go on */ }
  }

  /** host: { smoke, guns, fires, wind, budget, groundAt, shown() }. */
  function create(host) {
    try {
      if (!D.FPGunfire || !D.FPFuelFire || !host || !host.guns || !host.smoke || !host.fires || !Array.isArray(host.smoke.flames) || !Array.isArray(host.guns.list)) return null;
      const sys = make(host, false);
      live.add(sys);
      last = sys;
      return sys;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of boarding: rehearses every course and names the meshes that draw them. */
  function prepare(group) {
    if (!api.on() || !D.FPGunfire || !D.FPFuelFire) return [];
    const d0 = dice, b0 = bag.slice(), p0 = prev;
    try {
      if (!stats.prepared) {
        const smoke = { flames: [] }, guns = { list: [] };
        const sys = make({ smoke, guns, shown: () => true, groundAt: () => 0 }, true);
        const eye = { x: 0, y: 3, z: 20 };
        for (let i = 0; i < COURSES.length; i++) {
          const from = guns.list.length;
          for (const kind of [JET, STAR, LOBE, HALO]) guns.list.push({ kind, age: 0, life: 0.4, gain: 1, heat: 1, s0: 1, s1: 1, l0: 1, l1: 1, hold: 0.5, cover: 0.8 });
          sys.start({ x: i * 5, y: 1.5, z: 0, nx: 0, ny: 0.15, nz: 1, size: 1 }, i === 4 ? 0.5 : 1, eye);
          sys.hide(from);
        }
        for (let i = 0; i < 6; i++) { smoke.flames.length = 0; sys.draw(0.04, eye); }
        if (!smoke.flames.length) throw new Error('armorburst: rehearsal drew nothing');
        sys.restore();
      }
      const kids = (group && group.children) || [];
      const out = kids.filter((o) => o.name === 'gunfire').concat(kids.filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE).slice(0, 1));
      stats.prepared++;
      stats.meshes = out.length;
      return out;
    } catch (e) { drop(e); return []; } finally { dice = d0; bag = b0; prev = p0; }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('armorburst') === '0'; } catch (e) { off = false; }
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
      bag = []; prev = -1;
      rand(); rand();
    },
    leave() { for (const s of live) try { for (const q of s.kept) Object.assign(q.p, q.was); s.clear(); } catch (e) { drop(e); } },
    sys: () => last,
  };
  D.FPArmorBurst = api;
})(typeof window !== 'undefined' ? window : globalThis);
