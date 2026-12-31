/* global Dune2 */
/**
 * Signs of a working base, seen from the ornithopter.
 * Stacks: refineries vent pale vapour that swells while a harvester unloads, heavy
 * factories bank thin grey smoke and pour coal smoke while they build, and a barracks
 * stovepipe trails a wisp. Seen from above a rising column is foreshortened, so each
 * plume is carried farther downwind and spreads wider than in the tank view
 * (js/fp/stacks.js), and stays light enough to see units through.
 * Harvesters: a gathering machine churns a broad, low body of spice dust around its bow
 * and flanks, and a connected plume of it leaves downwind, spreads and settles
 * (after js/fp/spicedust.js). Unloading lets out a brief low spill beside the dock.
 *
 * Stacks and harvesters out of sight go on working, so their plumes are already aloft
 * when they come into view. Cards are drawn inside the smoke mesh of js/fp/effects.js
 * through the branches it already has for chimney smoke and flight dust, and only in
 * flight. The older puffs are kept for the tactical inset. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 184;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const clamp = (v, a, b) => (v > a ? (v < b ? v : b) : a);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const surge = (t, ph) => 0.5 + 0.24 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.1 * Math.sin(t * 4.3 + ph * 5.1);
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);

  const BASE = 0.8; // top of a building's slab in js/fp/models.js
  const TILE = 10;
  const STACKS = 10; // stacks smoking at once
  const PARCELS = 360; // parcels of all stacks together
  const MILLS = 6; // harvesters raising dust at once
  const CARDS = 220; // cards of dust drawn in all
  const LENS = 1 / Math.tan((35 * Math.PI) / 180);

  const T = {
    far: 560, near: 400, blow: 1.3, gain: 1.1, wide: 1.05, every: 0.55, ease: 0.22, hold: 8, most: 0.85, grow: 0.3, afar: 1.35,
    // Harvesters.
    reach: 380, churn: 0.42, heave: 0.55, haze: 0.48, life: 7.5, pace: 0.8, size: 0.92, drift: 1.1, spill: 1.1,
    tone: 0.62, rich: 1.0, pale: 0.25, lift: 1.08, dull: 1.1, ash: 0.1, rise: 2.4, rest: 2.0, shade: 0.25,
  };

  // Per kind of stack, at rest [0] and at work [1]: seconds aloft, half width at the mouth and at
  // the end, optical depth, exit speed (m/s), seconds of buoyancy, albedo at each end.
  // `dim` and `thin` scale brightness and depth under an overcast sky.
  const KINDS = {
    vapour: { life: [8.5, 10.5], w0: 0.8, w1: [3.8, 4.8], tau: [0.42, 0.75], up: [3.2, 4.0], lift: 2.2, c0: [0.72, 0.72], c1: [0.78, 0.78], tint: [1.0, 0.99, 0.97], tear: 0.2, fade: 0.4, dim: 0.95, thin: 1.0, every: 1, hold: 1 },
    coal: { life: [9.5, 12], w0: 0.8, w1: [3.2, 5.0], tau: [0.45, 1.15], up: [3.0, 3.8], lift: 2.5, c0: [0.28, 0.16], c1: [0.4, 0.25], tint: [1.08, 0.98, 0.88], tear: 0.05, fade: 0.45, dim: 1.0, thin: 1.1, every: 1 },
    wood: { life: [7, 8], w0: 0.35, w1: [2.0, 2.5], tau: [0.7, 1.0], up: [2.0, 2.4], lift: 2.2, c0: [0.56, 0.54], c1: [0.64, 0.64], tint: [0.96, 0.98, 1.03], tear: 0.15, fade: 0.4, dim: 0.95, thin: 1, every: 1.1, far: 0.6 },
  };

  /** The mouths of a building's stacks in its own frame, matching js/fp/models.js and js/fp/airroofs.js. */
  function mouths(type, tileW, tileH, id) {
    const hw = tileW * 5, hd = tileH * 5;
    if (type === 'refinery') return [{ kind: 'vapour', at: [-hw * 0.6, BASE + 12, -hd * 0.5], s: 1, k: 1 }];
    if (type === 'heavyFactory') return [
      { kind: 'coal', at: [hw * 0.7, BASE + 10, -hd * 0.6], s: 1, k: 1 },
      { kind: 'coal', at: [hw * 0.45, BASE + 8, -hd * 0.6], s: 0.72, k: 0.6 },
    ];
    if (type === 'barracks') {
      const n = (id || 0) % 6;
      return [{ kind: 'wood', at: [((n % 3) - 1) * 4, BASE + 4.6, (n < 3 ? -hd : hd) * 0.4 + 1.2], s: 1, k: 1 }];
    }
    return [];
  }

  /** How hard a building works: -1 when its fires are out, 0 banked, 1 at full draught. */
  function load(game, b, unloading) {
    if (b.buildProgress < 1 || b.hp <= 0) return -1;
    if (b.hpMax && b.hp / b.hpMax < 0.5) return -1; // its own fires smoke instead
    const p = game.power && game.power[b.owner];
    if (p && p.ratio < 0.5) return 0;
    if (b.type === 'refinery') return unloading && unloading.has(b.id) ? 1 : 0.1;
    return b.buildQueue && b.buildQueue.length ? 1 : 0;
  }

  function look(kind, work, s, k, out) {
    const K = KINDS[kind], o = out || {};
    o.life = mix(K.life[0], K.life[1], work) * (0.6 + 0.4 * s);
    o.w0 = K.w0 * s;
    o.w1 = mix(K.w1[0], K.w1[1], work) * s * T.wide;
    o.tau = mix(K.tau[0], K.tau[1], work) * k * T.gain;
    o.up = mix(K.up[0], K.up[1], work) * (0.5 + 0.5 * s);
    o.lift = K.lift;
    o.c0 = mix(K.c0[0], K.c0[1], work);
    o.c1 = mix(K.c1[0], K.c1[1], work);
    return o;
  }

  /** What a harvester is doing: 'dig', 'spill' or ''. */
  function phase(game, u) {
    const h = u.harvest;
    if (!h || u.pilot || u.hp <= 0) return '';
    if (h.state === 'harvest' || h.state === 'harvesting') return 'dig';
    if (h.state === 'unload') {
      const cap = game.spiceCap && game.spiceCap[u.owner], cr = game.credits && game.credits[u.owner];
      return cap != null && cr >= cap ? '' : 'spill';
    }
    return '';
  }

  // Per nation, in meters: bow, stern, half width of the hull at the ground.
  const FIT = { usa: [3.3, 3.0, 1.6], ger: [3.9, 3.9, 1.7], uk: [4.3, 4.2, 1.65] };
  const SPICE = [0.98, 0.6, 0.44]; // on plain sand dust

  // Cards for the chimney smoke branch of js/fp/stacks.js and the dust branch of js/fp/airdust.js.
  const smokeCard = () => ({ fuel: true, stack: true, aloft: true, x: 0, y: 0, z: 0, key: 0, ax: 0, ay: 1, az: 0, L: 1, sx: 1, sy: 0, sz: 0, W: 1,
    cell: 0, f0: Math.floor(rand() * 64), turn: 0, tear: 0, floor: 0, ox: 0, oy: 0, oz: 0, r: 0, g: 0, b: 0, a: 0, age: 0, glow: 0, pull: 0, flip: rand() < 0.5 ? -1 : 1 });
  const dustCard = () => ({ dust: true, fuel: true, aloft: true, key: 0, x: 0, y: 0, z: 0, ax: 1, ay: 0, az: 0, L: 1, sx: 0, sy: 1, sz: 0, W: 1,
    cell: Math.floor(rand() * 16), turn: rnd(0.7) + (rand() < 0.5 ? Math.PI : 0), spin: rnd(0.15), flip: rand() < 0.5 ? -1 : 1, loose: 0,
    r: 0, g: 0, b: 0, a: 0, age: 0, expo: 0, pull: 0, ground: 0, ox: 0, oy: 0, own: 0.7, t0: 0, o: rnd(1), big: rr(0.88, 1.12) });

  /** host: { game, buildings, units, wind, budget, sun, sunDir, dust, groundAt, zoom, aim, wet, seesB, seesU, nation } */
  function create(host) {
    const W = host.wind, game = host.game;
    const stacks = new Map(), mills = new Map();
    const unloading = new Set(), found = [];
    const cam = { x: 0, y: 0, z: 0 }, aim = { x: 0, z: 0 };
    let count = 0, scan = 0, fresh = 1.5, live = 0, working = 0, drawn = 0, zoom = 1, share = 1, millShare = 1, rate = 1;
    let wx = 0, wz = 0, ws = 0, hx = 1, hz = 0, grey = 0, wet = 1;
    const far = (x, y, z) => Math.hypot(x - cam.x, y - cam.y, z - cam.z) / zoom;
    let lx = 0, ly = 0, lz = 0, cull = false;
    // Whether a body of radius r lies wholly outside the view.
    const unseen = (x, y, z, r) => {
      if (!cull) return false;
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, ahead = dx * lx + dy * ly + dz * lz;
      return ahead < -r || Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - ahead * ahead)) > Math.max(0, ahead) * 2.3 + r * 2.4;
    };
    const rank = (x, z, d) => 20 + d * 0.5 + Math.hypot(x - aim.x, z - aim.z) / zoom;

    // ---------- choosing ----------

    function choose() {
      unloading.clear();
      found.length = 0;
      const units = game.units || [];
      for (let i = 0; i < units.length; i++) {
        const u = units[i], h = u.harvest;
        if (!h) continue;
        if (h.state === 'unload') unloading.add(h.refineryId);
        const ph = D.AirUnload && D.AirUnload.claims(u.id) ? '' : phase(game, u);
        if (!ph) continue;
        const v = host.units && host.units.get(u.id);
        if (v && (v.aloft || v.held || v.fallen)) continue;
        const x = u.x * TILE, z = u.y * TILE;
        if (Math.abs(x - cam.x) > T.reach * zoom || Math.abs(z - cam.z) > T.reach * zoom) continue;
        const d = far(x, host.groundAt(x, z), z);
        if (d > T.reach || (host.seesU && !host.seesU(game, u))) continue;
        const had = mills.get(u.id);
        found.push({ u, v, ph, d, rank: rank(x, z, d) * (had && had.want ? 0.7 : 1) });
      }
      if (found.length > MILLS) { found.sort((a, b) => a.rank - b.rank); found.length = MILLS; }
      for (const M of mills.values()) M.want = '';
      for (const f of found) {
        let M = mills.get(f.u.id);
        if (!M) {
          M = mill(f.u, f.v);
          // Work already under way is shown in full, unless it begins in plain sight.
          M.warm = f.ph === 'dig' && (fresh > 0 || f.d > T.reach * 0.75 || !M.seen);
          if (M.warm && M.seen && fresh <= 0) M.show = 0;
        }
        M.u = f.u; M.want = f.ph;
        if (f.ph === 'spill') {
          const b = (game.buildings || []).find((q) => q.id === f.u.harvest.refineryId);
          let ox = M.dx, oz = M.dz;
          if (b) { ox = (b.tileX + b.tileW / 2) * TILE - M.x; oz = (b.tileY + b.tileH / 2) * TILE - M.z; }
          const l = Math.hypot(ox, oz) || 1;
          M.ox = ox / l; M.oz = oz / l;
        }
      }
      working = found.length;

      found.length = 0;
      const list = game.buildings || [];
      for (let n = 0; n < list.length; n++) {
        const b = list[n];
        if (b.type !== 'refinery' && b.type !== 'heavyFactory' && b.type !== 'barracks') continue;
        const v = host.buildings && host.buildings.get(b.id);
        if (!v || !v.obj || v.site || v.airSite) continue;
        const o = v.obj.position, d = far(o.x, o.y, o.z);
        if (d > T.far) continue;
        const work = load(game, b, unloading);
        if (work < 0 || (host.seesB && !host.seesB(game, b))) continue;
        const ms = mouths(b.type, b.tileW, b.tileH, b.id);
        for (let i = 0; i < ms.length; i++) {
          const key = b.id * 4 + i, reach = T.far * (KINDS[ms[i].kind].far || 1);
          if (d > reach) continue;
          const had = stacks.get(key);
          // Working stacks come first, and those already smoking hold on a little.
          found.push({ key, b, v, M: ms[i], work, d, reach, rank: (rank(o.x, o.z, d) / (reach / T.far)) * (had && had.on ? 0.75 : 1) * (1.15 - 0.3 * work) * (i ? 1.2 : 1) });
        }
      }
      if (found.length > STACKS) { found.sort((p, q) => p.rank - q.rank); found.length = STACKS; }
      for (const S of stacks.values()) S.on = false;
      for (const f of found) {
        let S = stacks.get(f.key);
        if (!S) {
          const o = f.v.obj.position, M = f.M;
          S = { key: f.key, b: f.b, v: f.v, M, K: KINDS[M.kind], x: o.x + M.at[0], y: o.y + M.at[1], z: o.z + M.at[2], base: o.y, nodes: [], acc: rand(), ph: rand() * 100,
            t: rand() * 30, work: f.work, want: f.work, on: true, show: 0, id: 0, L: {}, warm: true, hold: 0, reach: f.reach, keep: 1 };
          // A building just finished, or repaired, starts from its mouth; any other is found smoking.
          const born = born0.get(f.b.id);
          if (born && fresh <= 0 && f.d < f.reach * 0.7) S.warm = false;
          // Chosen again in plain sight, or just scouted: the plume eases in.
          S.ease = fresh <= 0 && !!f.v.obj.visible && f.d < f.reach * (T.near / T.far);
          stacks.set(f.key, S);
        }
        S.b = f.b; S.v = f.v; S.on = true; S.want = f.work; S.keep = 1;
        if (S.K.hold) { if (f.work >= 1) S.hold = T.hold; else if (S.hold > 0 && f.work > 0) S.want = 1; }
      }
      live = found.length;
      // Remember which buildings were cold, so that lighting up is seen to begin.
      for (let n = 0; n < list.length; n++) {
        const b = list[n];
        if (b.type !== 'refinery' && b.type !== 'heavyFactory' && b.type !== 'barracks') continue;
        const v = host.buildings && host.buildings.get(b.id);
        if (load(game, b, null) < 0 || (v && (v.site || v.airSite))) born0.set(b.id, true); else born0.delete(b.id);
      }
      for (const S of stacks.values()) {
        if (S.on) continue;
        const b = S.b, v = host.buildings.get(b.id);
        // Out of range or crowded out: fade away whole. Cold or gone: what is aloft drifts off.
        if (v && load(game, b, null) >= 0) S.keep = 0;
      }
      wet = host.wet ? host.wet() : 1;
    }
    const born0 = new Map();

    // ---------- frames of cards ----------

    // View and axes of the card being placed, and how much of the flow lies across the view.
    let vx = 0, vy = 1, vz = 0, dist = 1, fx = 1, fy = 0, fz = 0, gx = 0, gy = 1, gz = 0, across = 1;

    function face(x, y, z, tx, ty, tz) {
      vx = cam.x - x; vy = cam.y - y; vz = cam.z - z;
      dist = Math.hypot(vx, vy, vz) || 1;
      vx /= dist; vy /= dist; vz /= dist;
      let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
      const f = (across = Math.min(1, Math.hypot(sx, sy, sz)));
      if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
      const end = 1 - smooth(0.12, 0.45, f);
      if (end > 0) {
        // Seen end on, settle toward a level axis fixed in the world.
        let rx = -hz, ry = 0, rz = hx;
        let dp = rx * vx + rz * vz; rx -= vx * dp; ry -= vy * dp; rz -= vz * dp;
        let rl = Math.hypot(rx, ry, rz);
        if (rl < 0.2) { rx = 0; ry = 1; rz = 0; dp = vy; rx -= vx * dp; ry -= vy * dp; rz -= vz * dp; rl = Math.hypot(rx, ry, rz) || 1; }
        rx /= rl; ry /= rl; rz /= rl;
        if (rx * sx + ry * sy + rz * sz < 0) { rx = -rx; ry = -ry; rz = -rz; }
        sx = mix(sx, rx, end); sy = mix(sy, ry, end); sz = mix(sz, rz, end);
        dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
        const sl = Math.hypot(sx, sy, sz);
        if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = rx; sy = ry; sz = rz; }
      }
      gx = sx; gy = sy; gz = sz;
      fx = sy * vz - sz * vy; fy = sz * vx - sx * vz; fz = sx * vy - sy * vx;
      const al = Math.hypot(fx, fy, fz) || 1; fx /= al; fy /= al; fz /= al;
    }

    // ---------- stacks ----------

    function emit(S) {
      const L = S.L, t = S.t * 0.35;
      const g = surge(S.t * 0.55, S.ph), g2 = surge(S.t * 0.8, S.ph + 7);
      const a = rand() * TAU, o = rr(0.3, 1);
      const n = { x: S.x, y: S.y, z: S.z, age: 0, life: L.life * rr(0.95, 1.05), w0: L.w0, w1: L.w1 * (0.7 + 0.6 * g2) * rr(0.94, 1.06),
        tau: L.tau * (0.65 + 0.7 * g), up: L.up * (0.88 + 0.24 * g2), lift: L.lift, c0: L.c0, c1: L.c1, ph: S.t,
        mx: wander(t, S.ph), mz: wander(t, S.ph + 40), my: wander(t * 1.3, S.ph + 80),
        w: L.w0, a: 0, c: smokeCard(), ox: Math.cos(a) * o, oy: rnd(0.7), oz: Math.sin(a) * o, turn: rnd(1.2), spin: rnd(0.1), id: S.id++ };
      S.nodes.push(n);
      count++;
      return n;
    }

    function drift(S, q, dt) {
      q.age += dt;
      const t = q.age / q.life;
      const up = q.up * Math.exp(-q.age / q.lift) * (1 / (1 + Math.max(0, ws - 3) * 0.03)) + 0.3 * S.M.s * (1 - t);
      const take = (0.2 + 0.8 * (1 - Math.exp(-q.age / 1.2))) * T.blow;
      const sway = (0.3 + 0.7 * t) * (0.6 + q.w * 0.28);
      const roll = q.ph * 0.6 + q.age * 0.3 + S.ph;
      q.x += (wx * take + (q.mx + 0.5 * Math.sin(roll)) * sway) * dt;
      q.y += (up + (q.my * 0.6 + 0.4 * Math.sin(roll * 1.3 + 1)) * sway * 0.5) * dt;
      q.z += (wz * take + (q.mz + 0.5 * Math.cos(roll * 0.9 + 2)) * sway) * dt;
      q.w = q.w0 + (q.w1 - q.w0) * Math.pow(Math.min(1, t), 0.6);
      q.a = q.tau * (1 - 0.5 * t) * (1 - smooth(S.K.fade, 1, t)) * smooth(0, 0.6, q.age + 0.15);
    }

    function step(S, dt, r) {
      S.t += dt;
      if (S.hold > 0) S.hold -= dt;
      S.work += clamp(S.want - S.work, -dt * T.ease, dt * T.ease * (S.K.hold ? 3 : 1.5));
      const L = look(S.M.kind, S.work, S.M.s, S.M.k, S.L);
      const gale = smooth(4, 12, ws);
      L.life *= 1 - 0.5 * gale; L.tau *= 1 - 0.4 * gale; L.w1 *= 1 + 0.15 * gale;
      if (S.on && count < PARCELS) {
        const every = (T.every * S.K.every) / (r * (1 + 0.7 * gale));
        S.acc += dt / every;
        let n = Math.min(3, Math.floor(S.acc));
        S.acc = Math.min(1, S.acc - n);
        while (n-- > 0) drift(S, emit(S), n * every);
      }
      const N = S.nodes;
      let m = 0;
      for (let i = 0; i < N.length; i++) {
        const q = N[i];
        if (q.age + dt >= q.life) { count--; continue; }
        drift(S, q, dt);
        N[m++] = q;
      }
      N.length = m;
    }

    function drawStack(S, out) {
      const N = S.nodes, m = N.length, K = S.K, tint = K.tint;
      const fade = smooth(0, 1, S.show) * (1 - smooth(S.reach * (T.near / T.far), S.reach, far(S.x, S.y, S.z))) * share;
      if (fade <= 0.003 || !m) return;
      const mid = N[m >> 1], span = Math.hypot(N[0].x - S.x, N[0].y - S.y, N[0].z - S.z) * 0.6 + 20;
      if (unseen(mid.x, mid.y, mid.z, span)) return;
      if (aloft) {
        const at = out.length;
        Object.assign(view, { wx, wz, ws, hx, hz, zoom, grey, fade });
        try { if (D.AirChimney.plume(S, out, view)) return; } catch (e) { out.length = at; lost(e); }
      }
      const dim = mix(1, K.dim, grey), deep = mix(1, K.thin, grey), warm = 1 - grey * 0.8;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.age / q.life;
        const thin = smooth(0.2, 0.4, t), keep = q.id & 1 ? 1 - thin : 1;
        if (keep <= 0) continue;
        const o = N[Math.max(0, i - 2)], y = i < m - 1 ? N[Math.min(m - 1, i + 2)] : null;
        const yx = y ? y.x : S.on ? S.x : q.x, yy = y ? y.y : S.on ? S.y : q.y, yz = y ? y.z : S.on ? S.z : q.z;
        let tx = o.x - yx, ty = o.y - yy, tz = o.z - yz;
        const len = Math.hypot(tx, ty, tz), segs = Math.min(2, i) + (y ? Math.min(2, m - 1 - i) : S.on ? 1 : 0);
        if (len < 1e-4) { tx = hx; ty = 0.5; tz = hz; const l = Math.hypot(tx, ty, tz); tx /= l; ty /= l; tz /= l; } else { tx /= len; ty /= len; tz /= len; }
        const gap = Math.min(12, segs ? len / segs : q.w * 0.5) * (2 / (2 - thin));
        if (unseen(q.x, q.y, q.z, q.w * 4 + 4)) continue;
        face(q.x, q.y, q.z, tx, ty, tz);
        // Flying through a plume, it thins away before it fills the view.
        const by = smooth(8 + q.w * 1.5, 26 + q.w * 5, dist);
        if (by <= 0.003) continue;
        const c = q.c, grow = 1 + T.grow * smooth(90, 420, dist / zoom);
        const half = q.w * 1.6 * grow, sp = gap * across;
        const L = Math.min(half * 1.8, Math.max(half * 1.2, sp * 1.8));
        const spread = q.w * 0.5 * smooth(0.05, 0.6, t);
        const lead = L * 0.25 * (1 - smooth(0, 0.25, t));
        c.x = q.x + q.ox * spread + tx * lead; c.y = q.y + q.oy * spread * 0.6 + ty * lead; c.z = q.z + q.oz * spread + tz * lead;
        c.floor = S.y - 0.3 - (S.y - S.base) * smooth(0.08, 0.35, t);
        c.ax = -fx; c.ay = -fy; c.az = -fz; c.L = L; c.sx = gx; c.sy = gy; c.sz = gz; c.W = half;
        c.turn = q.turn + q.spin * q.age;
        c.cell = (c.f0 + q.age * 2.4) % 64;
        const sw = q.ph * 0.45 + S.ph + q.age * 0.07;
        c.ox = 0.13 * Math.sin(sw); c.oy = 0.13 * Math.cos(sw * 0.73);
        c.oz = q.oy * 0.6;
        // The crown of the plume takes more sun than its underside.
        c.glow = clamp(q.oy * 0.6 + 0.1 * vy, -1, 1);
        const col = clamp01(mix(q.c0, q.c1, Math.pow(t, 0.8)) * dim);
        c.r = col * mix(1, tint[0], warm); c.g = col * mix(1, tint[1], warm); c.b = col * mix(1, tint[2], warm);
        const eff = Math.max(sp, gap * 0.4);
        c.a = Math.min(T.most, (q.a * eff * deep) / (0.6 * L)) * keep * fade * by;
        c.age = clamp01(t);
        c.tear = clamp01(K.tear + (1 - clamp01(q.tau / 1.2)) * 0.12 + smooth(0.15, 0.85, t) * 0.85);
        c.pull = Math.min(2, q.w * 0.8) * (1 - t) + 0.2;
        c.key = dist * dist;
        if (c.a > 0.008) out.push(c);
      }
    }

    // js/fp/airchimney.js draws the plumes while it can. A failure part way through sends every stack back.
    const view = { cam, wx: 0, wz: 0, ws: 0, hx: 1, hz: 0, zoom: 1, grey: 0, fade: 0, unseen };
    let aloft = false, drawing = false, again = false, lastOut = null;
    function lost(e) { aloft = false; try { D.AirChimney.drop(e); } catch (e2) { /* the old plumes stay */ } }
    function follow(S) {
      if (!aloft) return;
      try { if (!D.AirChimney.step(S, wx, wz, ws)) aloft = false; } catch (e) { lost(e); }
    }
    function redraw(send = true) {
      if (drawing) { again = true; return; }
      if (!lastOut) return;
      let n = 0;
      for (let i = 0; i < lastOut.length; i++) { const c = lastOut[i]; if (!(c.stack && c.aloft && !c.airExhaust)) lastOut[n++] = c; }
      lastOut.length = n;
      const mine = [];
      try { aloft = !!D.AirChimney && D.AirChimney.on(); } catch (e) { lost(e); }
      drawing = true;
      for (const S of stacks.values()) { follow(S); drawStack(S, mine); }
      drawing = false;
      if (again) { again = false; mine.length = 0; aloft = false; for (const S of stacks.values()) drawStack(S, mine); }
      for (const c of mine) lastOut.push(c);
      if (send && host.redraw) host.redraw(mine);
    }

    // ---------- harvesters ----------

    function mill(u, v) {
      const nat = (v && v.info && v.info.nation) || (host.nation ? host.nation(u.owner) : 'usa');
      const F = FIT[nat] || FIT.usa;
      const M = { id: u.id, u, v: null, bow: F[0], stern: F[1], wide: F[2], sc: 1.1, x: u.x * TILE, z: u.y * TILE, g: 0, dx: 1, dz: 0,
        work: 0, spill: 0, want: '', t: rand() * 20, ph: rand() * 100, rich: 1, warm: false, seen: false, show: 1,
        churn: [], heaves: [], nodes: [], acc: 0, n: 0, ox: 1, oz: 0, tick: 0 };
      // [ahead, aside, half width, weight]: around the bow and back along both flanks.
      const b = M.bow, w = M.wide, L = M.bow + M.stern;
      const spots = [[b + 1.0, 0, 2.6, 1.2], [b + 0.3, w + 1.1, 2.5, 1.05], [b + 0.3, -w - 1.1, 2.5, 1.05],
        [b - L * 0.4, w + 1.2, 2.3, 0.75], [b - L * 0.4, -w - 1.2, 2.3, 0.75],
        [b - L * 0.8, w + 1.1, 2.1, 0.55], [b - L * 0.8, -w - 1.1, 2.1, 0.55]];
      for (const s of spots) M.churn.push({ f: s[0], s: s[1], h: s[2] * rr(0.92, 1.08), k: s[3], ph: rand() * 50, c: dustCard() });
      for (let i = 0; i < 5; i++) M.heaves.push(heave(M, { t: i / 5, c: dustCard(), aft: i >= 4 ? 1 : 0 }));
      mills.set(u.id, M);
      place(M);
      ground(M);
      return M;
    }

    function heave(M, h) {
      const a = rnd(1.8);
      h.f = M.bow + 0.4 + Math.cos(a) * 0.8; h.s = Math.sin(a) * (M.wide + 0.6);
      h.vf = Math.cos(a) * rr(0.6, 1.5) - 0.6; h.vs = Math.sin(a) * rr(0.9, 1.9);
      h.up = rr(1.0, 2.0); h.life = rr(1.6, 2.4); h.k = rr(0.75, 1.25); h.big = rr(0.85, 1.2);
      if (h.aft) { h.f = rr(-M.stern * 0.8, 0.5); h.s = h.aft * (M.wide + 0.8); h.vf = rr(-1.5, 0); h.vs = h.aft * rr(0.8, 1.6); h.up *= 0.7; h.k *= 0.6; }
      h.c.cell = Math.floor(rand() * 16);
      return h;
    }

    /** Follow the drawn hull, or the simulation while the hull is out of sight. */
    function place(M) {
      const v = host.units && host.units.get(M.id);
      M.seen = !!(v && v.obj && v.obj.visible);
      M.v = v || null;
      let f = M.u.facing || 0;
      if (M.seen) {
        const o = v.obj.position;
        M.x = o.x; M.z = o.z;
        if (v.hull != null) f = v.hull;
        M.sc = clamp((v.obj.scale && v.obj.scale.x) || 1.1, 0.8, 1.8);
      } else { M.x = M.u.x * TILE; M.z = M.u.y * TILE; }
      M.dx = Math.cos(f); M.dz = Math.sin(f);
    }
    const atX = (M, f, s) => M.x + (M.dx * f - M.dz * s) * M.sc;
    const atZ = (M, f, s) => M.z + (M.dz * f + M.dx * s) * M.sc;

    function ground(M) {
      M.g = host.groundAt(M.x, M.z);
      const map = game.map;
      if (!map || !map.spiceAmount) return;
      let n = 0;
      for (let i = 0; i < 9; i++) {
        const tx = Math.floor(M.x / TILE) + (i % 3) - 1, tz = Math.floor(M.z / TILE) + Math.floor(i / 3) - 1;
        if (tx >= 0 && tz >= 0 && tx < map.width && tz < map.height && map.spiceAmount[tz * map.width + tx] > 40) n++;
      }
      M.rich = 0.45 + 0.55 * (n / 9);
    }

    function puff(M, spill) {
      const g = 0.5 + 0.5 * wander(M.t * 0.5, M.ph), g2 = 0.5 + 0.5 * wander(M.t * 0.7, M.ph + 9);
      let x, z, ux, uz;
      if (spill) {
        const f = M.ox * M.dx + M.oz * M.dz, s = -M.ox * M.dz + M.oz * M.dx;
        const reach = (Math.abs(f) * M.bow * 0.7 + Math.abs(s) * (M.wide + 0.4) + 0.3) * M.sc;
        const sg = M.n & 1 ? 1 : -1, along = sg * rr(0.8, 2.6), side = sg * rr(2.2, 3.8);
        x = M.x + M.ox * reach - M.oz * along; z = M.z + M.oz * reach + M.ox * along;
        ux = -M.ox * 1.0 - M.oz * side; uz = -M.oz * 1.0 + M.ox * side;
      } else {
        const f = M.bow * 0.6;
        x = atX(M, f, 0) + hx * 1.5; z = atZ(M, f, 0) + hz * 1.5;
        ux = -M.dx * 0.6 + hx * 0.8; uz = -M.dz * 0.6 + hz * 0.8;
      }
      const gy = host.groundAt(x, z), id = M.n++;
      const q = { x, z, g: gy, gt: gy, vx: ux, vz: uz, age: 0, t: 0, id, spill, tick: rand() * 0.3,
        life: (spill ? 3.6 : T.life) * (0.88 + 0.24 * g), w0: spill ? 1.3 : 1.8, w1: (spill ? 3.2 : 5.2) * (0.8 + 0.45 * g2) * T.size, w: 1.5, h: 1,
        tau: (spill ? T.spill * M.spill : T.haze * M.work * wet) * (0.65 + 0.7 * g), a: 0, lift: 0.6 + 0.8 * g2,
        sway: wander(M.t * 0.3, M.ph + 4), c: dustCard(), sh: id & 3 || spill ? null : dustCard() };
      M.nodes.push(q);
      return q;
    }

    function move(q, dt) {
      q.age += dt;
      const t = (q.t = Math.min(1, q.age / q.life)), dr = Math.exp(-1.2 * dt);
      q.vx *= dr; q.vz *= dr;
      const blow = T.drift * (0.35 + 0.65 * smooth(0, 1.5, q.age)) * (0.8 + 0.2 * q.lift);
      const sw = q.sway * 1.2 * smooth(0, 2, q.age);
      q.x += (q.vx + wx * blow - hz * sw) * dt;
      q.z += (q.vz + wz * blow + hx * sw) * dt;
      if ((q.tick += dt) > 0.5) { q.tick = 0; q.gt = host.groundAt(q.x, q.z); }
      q.g += (q.gt - q.g) * Math.min(1, dt * 3);
      q.w = q.w0 + (q.w1 - q.w0) * (1 - Math.exp(-t * 2.4)) / 0.91;
      q.h = 0.9 + (q.spill ? 0.8 : 1.8) * q.lift * smooth(0, 0.4, t) * (1 - 0.55 * smooth(0.5, 1, t));
      q.a = q.tau * smooth(0, q.spill ? 0.35 : 0.6, q.age) * (1 - 0.45 * t) * (1 - smooth(0.4, 1, t));
    }

    function labour(M, dt) {
      M.t += dt;
      const dig = M.want === 'dig' ? 1 : 0, sp = M.want === 'spill' ? 1 : 0;
      M.work = dig ? Math.min(1, M.work + dt / T.rise) : Math.max(0, M.work - dt / T.rest);
      M.spill = sp ? Math.min(1, M.spill + dt / 0.4) : Math.max(0, M.spill - dt / 0.8);
      for (const h of M.heaves) { h.t += dt / h.life; if (h.t >= 1) { h.t -= Math.floor(h.t); heave(M, h); } }
      if ((M.work > 0.05 && dig) || (M.spill > 0.05 && sp)) {
        const every = sp ? 0.22 : T.pace / rate;
        M.acc += dt / every;
        let n = Math.min(3, Math.floor(M.acc));
        M.acc = Math.min(1, M.acc - n);
        while (n-- > 0) move(puff(M, !!sp), n * every);
      }
      const N = M.nodes;
      let m = 0;
      for (let i = 0; i < N.length; i++) { const q = N[i]; move(q, dt); if (q.age < q.life) N[m++] = q; }
      N.length = m;
    }

    const deep = [0, 0, 0], pale = [0, 0, 0], LUM = [0.3, 0.55, 0.15];
    function colours(M) {
      const base = host.dust || [0.75, 0.52, 0.32], k = clamp01(T.rich * M.rich), g = T.tone * mix(1, T.dull, grey);
      let l = 0;
      for (let i = 0; i < 3; i++) { deep[i] = base[i] * mix(1, SPICE[i], k) * g; l += deep[i] * LUM[i]; }
      // Fine dust hanging in the air is a little paler than the ground it came from.
      for (let i = 0; i < 3; i++) { pale[i] = mix(mix(deep[i], base[i] * g, T.pale), l * 1.15, T.ash) * T.lift; deep[i] = mix(deep[i], l, T.ash * 0.6); }
    }

    let fade = 1;
    function show(c, out, x, g, h, z, half, L, a, loose, tone, age, pull, expo) {
      a *= fade * smooth(5 + half, 14 + half * 2, dist);
      if (a < 0.01 || drawn >= CARDS) return;
      c.x = x; c.y = g + h; c.z = z;
      c.ax = fx; c.ay = fy; c.az = fz; c.sx = gx; c.sy = gy; c.sz = gz;
      c.L = L; c.W = half; c.a = Math.min(a, 3); c.loose = clamp01(loose); c.age = clamp01(age); c.t0 = age;
      const k = clamp01(tone);
      c.r = mix(deep[0], pale[0], k); c.g = mix(deep[1], pale[1], k); c.b = mix(deep[2], pale[2], k);
      c.ground = g; c.pull = pull; c.expo = expo; c.own = 0.75; c.ox = 0; c.oy = 0;
      const d = Math.hypot(cam.x - x, cam.y - c.y, cam.z - z) || 1;
      c.key = d * d;
      out.push(c); drawn++;
    }
    // A low, wide body looks flatter from the side.
    const flat = () => Math.sqrt(Math.max(0, 1 - gy * gy) + gy * gy * 0.42);

    function drawMill(M, out) {
      face(M.x, M.g + 1, M.z, M.dx, 0, M.dz);
      const d0 = dist / zoom;
      fade = smooth(0, 1, M.show) * millShare * (1 - smooth(T.reach * 0.7, T.reach, d0));
      if (fade <= 0.01 || unseen(M.x, M.g, M.z, 25 + ws * T.life * T.drift)) return;
      colours(M);
      const afar = smooth(50, 160, d0), grow = (1 + 0.15 * afar + 0.25 * smooth(120, 300, d0)) * T.size * M.sc, lift = mix(1, T.afar, afar);
      const close = 1 - smooth(110, 170, d0);
      const k = smooth(0, 1, M.work) * (0.5 + 0.5 * wet);
      const calm = D.AirGather ? D.AirGather.calm(M.id, d0) : 0;
      if (k > 0.005) {
        const surgeK = 0.85 + 0.3 * wander(M.t * 1.2, M.ph);
        for (let i = 0; i < M.churn.length; i++) {
          const q = M.churn[i];
          const w1 = wander(M.t * 1.1, q.ph), w2 = wander(M.t * 0.9, q.ph + 20);
          const x = atX(M, q.f + w1 * 0.7, q.s + w2 * 0.35) + wx * 0.3, z = atZ(M, q.f + w1 * 0.7, q.s + w2 * 0.35) + wz * 0.3;
          // Dust gathers on the lee side and is thinner upwind.
          const lee = 0.85 + 0.3 * clamp(((x - M.x) * hx + (z - M.z) * hz) / 4, -1, 1);
          const half = q.h * grow * (0.65 + 0.35 * k) * (1 + 0.15 * w2);
          face(x, M.g + 1.2, z, M.dx, 0, M.dz);
          const hw = half * 1.35 * flat();
          const less = 1 - q.k / 1.25;
          show(q.c, out, x, M.g, 0.9 + half * 0.25, z, hw, hw * 1.3, T.churn * q.k * lee * k * surgeK * (0.9 + 0.4 * w1) * lift * (1 - calm * (i < 3 ? 0.85 : 0.6)), 0.4 + 0.35 * less, 0.2 + 0.6 * less, M.t * 0.6, 0.4, 0);
        }
        if (close > 0.01) {
          for (const h of M.heaves) {
            const t = h.t, e = 1 - (1 - t) * (1 - t);
            const f = h.f + h.vf * e * 1.3, sd = h.s + h.vs * e * 1.3;
            const x = atX(M, f, sd) + wx * t * 1.0, z = atZ(M, f, sd) + wz * t * 1.0;
            face(x, M.g + 1.2, z, M.dx, 0, M.dz);
            const hw = mix(1.3, 2.8, Math.sqrt(t)) * h.big * grow * 1.3 * flat();
            const up = 0.6 + h.up * Math.sin(Math.PI * (t * 0.85 + 0.05));
            show(h.c, out, x, M.g, up, z, hw, hw * 1.2, T.heave * h.k * surgeK * k * close * smooth(0, 0.2, t) * (1 - smooth(0.4, 1, t)) * (1 - calm * 0.85), 0.35 + 0.55 * t, 0.2 + 0.7 * t, t * 4, 0.5, 0.02);
          }
        }
      }
      const N = M.nodes, m = N.length, sun = host.sunDir;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.t;
        // As billows swell, every other one melts into its neighbours.
        const thin = q.spill ? 0 : smooth(0.35, 0.6, t), keep = q.id & 1 ? 1 - thin : 1;
        if (keep <= 0) continue;
        let tx = hx, tz = hz, gap = Math.max(1.2, (ws * T.drift) * T.pace / rate) * (2 / (2 - thin));
        if (q.spill) { const l = Math.hypot(q.vx, q.vz); if (l > 0.05) { tx = q.vx / l; tz = q.vz / l; } gap = 2; }
        face(q.x, q.g + q.h, q.z, tx, 0, tz);
        const half = q.w * 1.45 * flat() * grow * q.c.big, sp = gap * across;
        const L = Math.min(half * 1.7, Math.max(half * 1.15, sp * 1.6));
        const eff = Math.max(sp, gap * 0.35);
        const a = Math.min(2.5, (q.a * eff) / (0.5 * L));
        const off = q.c.o * q.w * 0.3 * smooth(0.02, 0.5, t);
        if (q.sh && sun && T.shade > 0 && grey < 0.9 && close > 0.02 && drawn < CARDS && t < 0.7) {
          const c = q.sh, sl = Math.hypot(sun.x, sun.z) || 1, reach = Math.min(7, ((q.h * 0.8 + q.w * 0.3) / Math.max(0.25, sun.y)) * sl);
          const sa = Math.min(1.5, (q.a * gap * (2 - thin) * 2) / (0.96 * q.w)) * T.shade * fade * close * (1 - smooth(0.5, 0.7, t));
          if (sa > 0.006) {
            c.x = q.x - (sun.x / sl) * reach; c.z = q.z - (sun.z / sl) * reach; c.y = q.g + 0.3;
            c.ax = tx; c.ay = 0; c.az = tz; c.sx = tz; c.sy = 0; c.sz = -tx;
            c.W = q.w * 1.6; c.L = Math.max(c.W * 1.5, Math.min(c.W * 2.4, gap * (2 - thin) * 3)); c.a = sa; c.loose = 1; c.age = t; c.t0 = 0;
            c.ground = q.g - 20; c.pull = 1.5; c.own = -1; c.ox = c.oy = 0; c.r = c.g = c.b = 0;
            c.key = (dist + q.w * 2 + 6) ** 2;
            out.push(c); drawn++;
          }
        }
        show(q.c, out, q.x - tz * off, q.g, q.h, q.z + tx * off, half, L, q.spill ? a * 0.8 : a * lift * keep * (1 - calm * 0.6 * (1 - smooth(0.1, 0.5, t))), 0.3 + smooth(0.05, 0.8, t) * 0.65, q.spill ? 0.1 + 0.4 * t : 0.4 + 0.6 * t, q.age, 0.5 + 0.6 * smooth(0.05, 0.3, t), 0);
      }
    }

    // ---------- each frame ----------

    function update(dt, eye, out) {
      cam.x = eye.x; cam.y = eye.y; cam.z = eye.z;
      zoom = host.zoom ? host.zoom() : 1;
      aim.x = cam.x; aim.z = cam.z;
      if (host.aim) host.aim(aim);
      const V = host.view ? host.view() : null;
      cull = !!V;
      if (V) { lx = -V[8]; ly = -V[9]; lz = -V[10]; }
      const w0 = Math.hypot(W.x, W.z), cap = Math.min(1, 9 / Math.max(w0, 1e-3));
      wx = W.x * cap; wz = W.z * cap; ws = w0 * cap;
      if (w0 > 0.05) { hx = W.x / w0; hz = W.z / w0; }
      // In still air plumes still lean off a little.
      if (ws < 1.2) { wx = hx * 1.2; wz = hz * 1.2; ws = 1.2; }
      // Flight lights smoke with a stronger sun than the tank view does.
      grey = host.sun ? 1 - smooth(0.42, 0.64, host.sun.x) : 0;
      if ((scan -= dt) <= 0) { scan = 0.3; choose(); }
      const budget = host.budget ? host.budget() : 1;
      const wantS = Math.max(0.7, Math.min(1, Math.sqrt(7 / Math.max(1, live)))) * (0.8 + 0.2 * budget);
      const wantM = Math.max(0.65, Math.min(1, Math.sqrt(3 / Math.max(1, working))));
      const e = fresh > 0 ? 1 : Math.min(1, dt);
      share += (wantS - share) * e; millShare += (wantM - millShare) * e;
      rate = Math.max(0.75, Math.min(1, 3 / Math.max(1, working))) * (0.75 + 0.25 * budget);
      const r = Math.max(0.75, Math.min(1, 6 / Math.max(1, live))) * (0.8 + 0.2 * budget);
      fresh -= dt;

      const from = out.length;
      try { aloft = !!D.AirChimney && D.AirChimney.on(); } catch (e) { lost(e); }
      const c0 = aloft ? D.AirChimney.stats.cards : 0;
      drawing = true; again = false; lastOut = out;
      for (const [key, S] of stacks) {
        if (S.on && (host.buildings.get(S.b.id) !== S.v || S.b.hp <= 0)) { S.on = false; scan = 0; }
        if (S.warm) {
          S.warm = false;
          const n = Math.ceil(S.K.life[1] / 0.4);
          for (let i = 0; i < n; i++) step(S, 0.4, r);
          S.show = S.ease ? 0 : 1;
        }
        if (dt > 0) {
          S.show = S.keep ? Math.min(1, S.show + dt * 0.8) : Math.max(0, S.show - dt * 0.6);
          step(S, dt, r);
        }
        if (!S.on && (!S.nodes.length || S.show <= 0)) { count -= S.nodes.length; stacks.delete(key); continue; }
        follow(S);
        drawStack(S, out);
      }
      drawing = false;
      if (again) { again = false; aloft = false; out.length = from; for (const S of stacks.values()) drawStack(S, out); }
      else if (aloft && D.AirChimney.stats.cards > c0) try { D.AirChimney.frame(D.AirChimney.stats.cards - c0); } catch (e) { lost(e); again = false; out.length = from; for (const S of stacks.values()) drawStack(S, out); }
      drawn = 0;
      for (const [id, M] of mills) {
        if (M.want && (phase(game, M.u) !== M.want || (D.AirUnload && D.AirUnload.claims(id)))) { M.want = ''; scan = 0; }
        place(M);
        if (M.v && (M.v.aloft || M.v.held || M.v.fallen)) { M.want = ''; M.gone = true; }
        M.show = M.gone ? Math.max(0, M.show - dt * 2) : Math.min(1, M.show + dt);
        if ((M.tick -= dt) <= 0) { M.tick = 1; ground(M); }
        if (M.warm) {
          M.warm = false; M.work = 1;
          for (let i = 0; i < Math.ceil(T.life / 0.3); i++) labour(M, 0.3);
        }
        if (dt > 0) labour(M, dt);
        if ((!M.want && M.work <= 0 && M.spill <= 0 && !M.nodes.length) || (M.gone && M.show <= 0)) { mills.delete(id); continue; }
        drawMill(M, out);
      }
      if (D.AirGather) D.AirGather.streams(dt, cam, out, host, zoom, mills, colours, deep, pale, unseen, millShare);
    }

    return {
      update, stacks, mills, redraw,
      get parcels() { return count; },
      get live() { return live; },
      get working() { return working; },
      get cards() { return drawn; },
      clear() { stacks.clear(); lastOut = null; mills.clear(); born0.clear(); found.length = 0; count = live = working = drawn = 0; scan = 0; fresh = 1.5; share = millShare = 1; },
    };
  }

  let C = null;
  const api = {
    create, mouths, load, look, phase, T, KINDS, FIT, SPICE, STACKS, PARCELS, MILLS, CARDS,
    off: false,
    /** For comparison: `plain` draws the older puffs while the plumes go on unseen. */
    plain: false,
    reseed: (n) => { dice = n || 184; },

    enter(THREE, ctx) {
      if (C) api.leave();
      const fx = ctx.fx;
      if (!fx || !fx.airBase || !D.AirDust) return;
      const out = [];
      const H = {
        old: false,
        update(dt, cam, into) {
          if (!C) return;
          H.old = api.plain;
          out.length = 0;
          C.S.update(clamp(dt || 0, 0, 0.25), cam, out);
          if (!api.plain) for (let i = 0; i < out.length; i++) into.push(out[i]);
        },
        clear() { if (C) C.S.clear(); },
        on: () => !api.off && !!D.AirDust.tex,
      };
      if (!fx.airBase(H)) return;
      D.AirDust.load(THREE);
      const G = ctx.terrain, groundAt = (x, z) => (G && G.heightAt ? G.heightAt(x, z) : 0);
      const S = create({
        game: ctx.game, buildings: ctx.buildings, units: ctx.units, wind: H.wind, budget: H.budget, sun: H.sun, sunDir: ctx.dir || null,
        redraw: (list) => { if (C && !api.plain && H.redraw) H.redraw(list); },
        dust: fx.dustColor || [0.75, 0.52, 0.32], groundAt,
        seesB: (g, b) => !D.Renderer || !D.Renderer.shouldDrawBuilding || D.Renderer.shouldDrawBuilding(g, b),
        seesU: (g, u) => !D.Renderer || !D.Renderer.shouldDrawUnit || D.Renderer.shouldDrawUnit(g, u),
        nation: (o) => (D.FPWW1 && D.FPWW1.nationOf ? D.FPWW1.nationOf(o) : 'usa'),
        zoom: () => { const e = ctx.camera && ctx.camera.projectionMatrix && ctx.camera.projectionMatrix.elements; return e ? Math.max(1, e[5] / LENS) : 1; },
        view: () => (ctx.camera && ctx.camera.matrixWorld ? ctx.camera.matrixWorld.elements : null),
        aim: (o) => {
          const e = ctx.camera && ctx.camera.matrixWorld && ctx.camera.matrixWorld.elements;
          if (!e) return;
          const up = Math.max(5, e[13] - groundAt(e[12], e[14]));
          const l = Math.hypot(e[8], e[10]) || 1, r = Math.min(260, up / Math.max(0.3, e[9] + 0.2));
          o.x = e[12] - (e[8] / l) * r; o.z = e[14] - (e[10] / l) * r;
        },
        wet: () => { const w = D.Weather && D.Weather.forGame && ctx.game ? D.Weather.forGame(ctx.game) : null; return w && w.rain > 0 ? 1 - 0.5 * clamp01(w.rain) : 1; },
      });
      C = { fx, H, S, out };
      if (D.AirChimney) try { D.AirChimney.attach(() => { if (C && C.S === S) S.redraw(); }, fx.group); } catch (e) { try { D.AirChimney.drop(e); } catch (e2) { /* the old plumes stay */ } }
    },
    leave() {
      if (!C) return;
      if (D.AirChimney) try { D.AirChimney.detach(); } catch (e) { /* landing goes on */ }
      C.fx.airBase(null);
      C.S.clear();
      C.out.length = 0;
      C = null;
    },
    stats() { return C ? { stacks: C.S.live, parcels: C.S.parcels, harvesters: C.S.working, dust: C.S.cards, cards: C.out.length, on: !!C.fx.airBase() } : {}; },
    debug: () => C && C.S,
  };
  D.AirBase = api;
})(typeof window !== 'undefined' ? window : globalThis);
