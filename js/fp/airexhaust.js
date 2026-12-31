/* global Dune2 */
/**
 * Engine exhaust seen from the ornithopter. Every pipe of a vehicle trails one connected
 * stream that stays joined to its mouth: a thin wisp at idle, greyer and wider when the
 * tank pulls away, climbs or turns. It borrows the engine load of js/fp/exhaust.js and the
 * smoke branch of js/fp/stacks.js, so there is no new mesh or shader. The plain puffs are
 * still made for the tactical inset. Presentation only.
 * Off with D.AirExhaust.off = true or ?airexhaust=0.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  let dice = 237;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const surge = (t, ph) => 0.5 + 0.24 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.1 * Math.sin(t * 4.3 + ph * 5.1);
  const wander = (t, ph) => 0.55 * Math.sin(t * 1.13 + ph) + 0.3 * Math.sin(t * 2.71 + ph * 1.7) + 0.15 * Math.sin(t * 5.3 + ph * 3.1);
  const finite = (v) => typeof v === 'number' && isFinite(v);
  const BASE = 1 / Math.tan((35 * Math.PI) / 180);

  const MOST = 420; // parcels of all vehicles together
  const TANKS = 16; // vehicles whose exhaust is drawn
  const SHARE = 7; // vehicles drawn in full before each thins

  const T = {
    far: 230, near: 170,
    // At idle [0] and full load [1]. Wreck soot is 0.035.
    tau: [1.5, 4], life: [2, 2.3], wide: [0.58, 1.15], jet: [2.2, 6.5],
    c0: [0.22, 0.11], c1: [0.3, 0.2],
    every: 0.14, step: 0.8, reach: 13, hold: 1.3,
    veil: 0.8, gain: 1, floor: 0.0055,
  };

  // The mouths of the detailed models of js/fp/ww1.js, which the light models used in flight
  // do not record. x, y, z, direction, radius. Kept here so that no model is built for it.
  const MOUTHS = {
    'usa Steam Tank': [[-0.5, 3.55, 1.8, 0, 1, 0, 0.13], [0.5, 3.55, 1.8, 0, 1, 0, 0.13]],
    'usa Mark VIII Liberty': [[-0.5, 2.45, 2.86, 0, 0, 1, 0.052], [0.5, 2.45, 2.86, 0, 0, 1, 0.052]],
    'usa Holt Gas-Electric': [[-1.75, 3.1, 3, 0, 0.987, 0.158, 0.052]],
    'usa Christie M1919': [[0, 2.6, 3.6, 0, 0.991, 0.132, 0.052]],
    'usa M1917': [[-0.72, 1.42, 1.56, 0, 0, 1, 0.052]],
    'usa Ford 3-Ton M1918': [[-0.5, 1.3, 1.95, 0, 0, 1, 0.04], [0.5, 1.3, 1.95, 0, 0, 1, 0.04]],
    'ger A7V': [[-0.6, 2.82, 1.7, 0, 1, 0, 0.14], [0.6, 2.82, 1.7, 0, 1, 0, 0.14]],
    'ger K-Wagen': [[-0.5, 3.65, 2.2, 0, 1, 0, 0.12], [0.5, 3.65, 2.2, 0, 1, 0, 0.12]],
    'ger A7V Überlandwagen': [[1, 4, 1.55, 0.19, 0.982, 0, 0.075]],
    'ger A7V/U': [[0.85, 3.2, -0.1, 0, 0.981, 0.196, 0.052]],
    'ger LK II': [[-0.94, 1.22, -0.1, 0, 0, 1, 0.045], [0.94, 1.22, -0.1, 0, 0, 1, 0.045]],
    'ger LK I': [[-0.81, 1.22, 0.3, 0, 0, 1, 0.045], [0.81, 1.22, 0.3, 0, 0, 1, 0.045]],
    'uk Mark V': [[0.5, 2.17, 1.06, 0, 0, 1, 0.052]],
    'uk Mark I': [[0.5, 2.79, 0.8, 0, 0.987, 0.158, 0.052]],
    'uk Mark IX': [[0.76, 2.9, 2.46, 0, 0, 1, 0.052]],
    'uk Gun Carrier Mark I': [[0.9, 3.2, 3.4, 0, 0.981, 0.196, 0.052]],
    'uk Medium Mark A Whippet': [[-1.02, 1.56, 0.08, 0, 0, 1, 0.055], [1.02, 1.56, 0.08, 0, 0, 1, 0.055]],
    'uk Medium Mark D': [[0.3, 1.42, 1.66, 0, 0, 1, 0.052]],
  };
  for (const k in MOUTHS) MOUTHS[k] = MOUTHS[k].map((p) => ({ at: p.slice(0, 3), dir: p.slice(3, 6), r: p[6] }));

  /** Every pipe of a vehicle in its own frame. */
  function pipesOf(v) {
    const U = (v.obj && v.obj.userData) || {};
    if (U.pipes && U.pipes.length) return U.pipes;
    const m = MOUTHS[U.nation + ' ' + U.model];
    if (m) return m;
    return D.FPExhaust.pipesOf(v);
  }
  const loadOf = (e) => D.FPExhaust.loadOf(e);

  function card() {
    return { fuel: true, stack: true, aloft: true, airExhaust: true, x: 0, y: 0, z: 0, key: 0, ax: 0, ay: 1, az: 0, L: 1, sx: 1, sy: 0, sz: 0, W: 1,
      cell: 0, turn: 0, tear: 0, floor: 0, ox: 0, oy: 0, oz: 0, r: 0, g: 0, b: 0, a: 0, age: 0, glow: 0, pull: 0, flip: 1, f0: 0 };
  }
  function node() {
    return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, cx: 0, cy: 0, cz: 0, age: 0, life: 1, w0: 0.1, w1: 0.5, tau: 1, c0: 0.3, c1: 0.4,
      ph: 0, mx: 0, my: 0, mz: 0, w: 0.1, a: 0, ox: 0, oy: 0, oz: 0, turn: 0, spin: 0, id: 0, floor: 0, c: card(), faced: false, see: -1 };
  }
  const gone = (v) => !v.obj || v.obj.visible === false || !!(v.obj.crowd && v.obj.crowd.wreck) || !!v.fallen || !!v.aloft || !!v.held;
  /** A tank rolling out of its factory has fumes of its own. */
  const rolling = (v) => !!v.airRoll && (v.airRoll.hidden || v.airRoll.rolled <= 6 || v.airRoll.chase);

  /** host: { wind, budget, out, puffs, shown(), groundAt, camera, sun, redraw() } */
  function make(host) {
    const W = host.wind, tanks = new Map(), order = [], spare = [], kept = [];
    let count = 0, live = 0, fresh = 1, drawn = 0, zoom = 1;

    function tank(v) {
      const pipes = pipesOf(v);
      if (!pipes.length) return null;
      const info = v.obj.userData || v.info || {};
      const len = info.len || 6, half = info.half || 1.5;
      const sc = Math.max(0.8, Math.min(1.15, 0.65 + len * 0.05));
      const K = { v, obj: v.obj, len, sc, high: info.height || 2.5, ux: 0, uy: 0, uz: 0, ud: 0, share: pipes.length > 1 ? 0.75 : 1, pipes: [], fed: true, on: false, show: 0, k: 1, fx: 1, fz: 0,
        x: 0, y: 0, z: 0, hull: 0, speed: 0, yaw: 0, grade: 0, pull: 0, work: 0, load: 0, idle: 0, rest: 1, prev: 0, acc: 0,
        mps: 0, sign: 1, s01: 0, dt: 0, d: 0, score: 0, seen: false, warm: false, t: 0, ph: rand() * 50, beat: 0, rate: 1, miss: 0, vx: 0, vz: 0 };
      for (const p of pipes) {
        let dx = p.dir[0], dy = p.dir[1], dz = p.dir[2];
        const side = Math.abs(p.at[0]) > half * 0.55 || (dy < 0.5 && p.at[2] < 0 && Math.abs(p.at[0]) > 0.4);
        // A pipe on the flank blows a little outward, clear of the hull.
        if (side) dx += Math.sign(p.at[0]) * 0.35;
        else if (pipes.length > 1) dx += Math.sign(p.at[0]) * 0.08;
        if (dy < 0.5) dy += 0.25; // low jets lift clear of the track dust
        const l = Math.hypot(dx, dy, dz) || 1;
        const root = node();
        root.c.f0 = Math.floor(rand() * 64);
        root.c.flip = rand() < 0.5 ? -1 : 1;
        K.pipes.push({ at: p.at, dir: [dx / l, dy / l, dz / l], r: p.r || 0.06, up: dy / l, x: 0, y: 0, z: 0, jx: 0, jy: 1, jz: 0,
          px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, nodes: [], acc: rand(), id: 0, ph: rand() * 50, root, rootA: 0, gap: 0 });
      }
      tanks.set(v, K);
      return K;
    }

    function place(K) {
      const o = K.obj, sh = K.v.shift;
      if (o.updateMatrix) o.updateMatrix();
      if (o.updateWorldMatrix) o.updateWorldMatrix(true, false);
      const e = o.matrixWorld.elements;
      K.k = Math.hypot(e[0], e[1], e[2]) || 1;
      const fl = Math.hypot(e[8], e[10]) || 1;
      K.fx = -e[8] / fl; K.fz = -e[10] / fl;
      for (const P of K.pipes) {
        const a = P.at, d = P.dir;
        P.x = e[0] * a[0] + e[4] * a[1] + e[8] * a[2] + e[12] + (sh ? sh[0] : 0);
        P.y = e[1] * a[0] + e[5] * a[1] + e[9] * a[2] + e[13] + (sh ? sh[1] : 0);
        P.z = e[2] * a[0] + e[6] * a[1] + e[10] * a[2] + e[14] + (sh ? sh[2] : 0);
        P.jx = e[0] * d[0] + e[4] * d[1] + e[8] * d[2];
        P.jy = e[1] * d[0] + e[5] * d[1] + e[9] * d[2];
        P.jz = e[2] * d[0] + e[6] * d[1] + e[10] * d[2];
        const l = Math.hypot(P.jx, P.jy, P.jz) || 1;
        P.jx /= l; P.jy /= l; P.jz /= l;
        if (!finite(P.x + P.y + P.z + P.jx + P.jy + P.jz)) throw new Error('exhaust: bad pipe');
      }
    }

    function drop(K) {
      for (const P of K.pipes) {
        count -= P.nodes.length;
        for (const q of P.nodes) if (spare.length < MOST) spare.push(q);
        P.nodes.length = 0;
        P.rootA = 0;
      }
    }

    function engine(K, dt) {
      const o = K.obj.position, h = finite(K.v.hull) ? K.v.hull : Math.atan2(K.fz, K.fx);
      const fx = K.fx, fz = K.fz;
      const moved = Math.hypot(o.x - K.x, o.z - K.z);
      if (!K.seen || moved > 12) {
        drop(K);
        K.speed = K.s01; K.prev = K.s01; K.pull = 0; K.yaw = 0; K.acc = 0; K.rest = K.s01 < 0.05 ? 1 : 0;
        K.idle = K.rest; K.vx = fx * K.mps * K.sign; K.vz = fz * K.mps * K.sign;
        K.grade = 0; K.load = loadOf(K);
        K.warm = fresh > 0;
        for (const P of K.pipes) { P.px = P.x; P.py = P.y; P.pz = P.z; P.vx = K.vx; P.vy = 0; P.vz = K.vz; }
        if (K.seen) K.show = 0;
        K.seen = true; K.hull = h;
      } else if (dt > 0) {
        const dyaw = Math.atan2(Math.sin(h - K.hull), Math.cos(h - K.hull));
        K.yaw += (dyaw / dt - K.yaw) * (1 - Math.exp(-dt * 6));
        K.vx = (o.x - K.x) / dt; K.vz = (o.z - K.z) / dt;
        for (const P of K.pipes) { P.vx = (P.x - P.px) / dt; P.vy = (P.y - P.py) / dt; P.vz = (P.z - P.pz) / dt; }
      }
      K.x = o.x; K.y = o.y; K.z = o.z; K.hull = h;
      if (dt <= 0) return;
      const u = K.v.u || {};
      const s = clamp01(K.s01);
      K.speed += (s - K.speed) * (1 - Math.exp(-dt * 8));
      K.acc += ((K.speed - K.prev) / dt - K.acc) * (1 - Math.exp(-dt * 5));
      K.prev = K.speed;
      // Pulling away from rest is the hardest work the engine does.
      if (s < 0.04) K.rest = Math.min(1, K.rest + dt * 1.5);
      else if (K.rest > 0.3 && s > 0.05) { K.pull = Math.max(K.pull, K.rest); K.rest = 0; }
      K.pull = Math.max(K.pull * Math.exp(-dt / T.hold), 0.8 * smooth(0.08, 0.5, K.acc) * (1 - 0.4 * K.speed));
      if (K.rest > 0) K.pull *= Math.exp(-dt * 1.5);
      const l = K.len * K.k * 0.5;
      const g0 = host.groundAt(o.x - fx * l, o.z - fz * l, o.y), g1 = host.groundAt(o.x + fx * l, o.z + fz * l, o.y);
      const grade = ((g1 - g0) / (2 * l)) * K.sign;
      if (finite(grade)) K.grade += (grade - K.grade) * (1 - Math.exp(-dt * 4));
      const hs = u.harvest && u.harvest.state;
      K.work = hs === 'harvest' || hs === 'harvesting' ? 0.25 : 0;
      const want = clamp01(loadOf(K) + 0.08 * K.speed);
      K.load += (want - K.load) * (1 - Math.exp(-dt * (want > K.load ? 6 : 1.6)));
      K.beat += dt * (5 + 5 * K.load);
      K.t += dt;
    }

    function emit(K, P, x, y, z) {
      const q = spare.length ? spare.pop() : node();
      const L = K.load, t = K.t * 1.6;
      const g = surge(t, P.ph), g2 = surge(t * 1.3, P.ph + 7);
      // The slow chuff of an idling engine.
      const chuff = 1 + 0.16 * (1 - L) * Math.sin(K.beat);
      const jet = mix(T.jet[0], T.jet[1], L) * (0.9 + 0.2 * g2);
      const speed = Math.hypot(P.vx, P.vz);
      q.x = x; q.y = y; q.z = z;
      q.vx = P.jx * jet; q.vy = P.jy * jet; q.vz = P.jz * jet;
      q.cx = P.vx * 0.55; q.cy = P.vy * 0.5; q.cz = P.vz * 0.55;
      q.age = 0; q.load = L;
      q.life = Math.min(mix(T.life[0], T.life[1], L), T.reach / Math.max(1, speed * 0.7));
      q.life = Math.max(0.7, q.life) * (0.95 + 0.1 * rand()) * (0.8 + 0.2 * K.rate);
      q.w0 = P.r * K.k + 0.1;
      q.w1 = mix(T.wide[0], T.wide[1], L) * K.sc * K.k * (0.85 + 0.3 * g2) * (1 + 0.1 * (1 - P.up));
      q.tau = mix(T.tau[0], T.tau[1], L) * (0.8 + 0.4 * g) * chuff * K.share * T.gain;
      q.c0 = mix(T.c0[0], T.c0[1], L); q.c1 = mix(T.c1[0], T.c1[1], L);
      q.ph = K.t; q.mx = wander(t, P.ph); q.my = wander(t * 1.3, P.ph + 80); q.mz = wander(t, P.ph + 40);
      q.w = q.w0; q.a = 0;
      const a = rand() * TAU, o = 0.3 + 0.7 * rand();
      q.ox = Math.cos(a) * o; q.oy = rnd(0.6); q.oz = Math.sin(a) * o;
      q.turn = rnd(1.2); q.spin = rnd(0.5); q.id = P.id++;
      q.floor = P.up > 0.6 ? y - 0.06 : K.y + 0.1;
      q.faced = false; q.see = -1;
      q.c.f0 = Math.floor(rand() * 64); q.c.flip = rand() < 0.5 ? -1 : 1;
      P.nodes.push(q);
      count++;
      return q;
    }

    function drift(K, P, q, dt, wx, wz) {
      q.age += dt;
      const t = q.age / q.life;
      const kj = Math.exp(-dt * 3.2), kc = Math.exp(-dt * 2.6);
      q.vx *= kj; q.vy *= kj; q.vz *= kj;
      q.cx *= kc; q.cy *= kc; q.cz *= kc;
      const take = 0.55 * (1 - Math.exp(-q.age * 2.5));
      const sway = (0.15 + 0.5 * t) * (0.6 + q.w * 0.6);
      const roll = q.ph * 2.2 + q.age * 1.1 + P.ph;
      const lift = (1 + 0.8 * q.load + 0.7 * (1 - P.up)) * Math.exp(-q.age * 0.9) + 0.15;
      q.x += (q.vx + q.cx + wx * take + (q.mx + 0.5 * Math.sin(roll)) * sway) * dt;
      q.y += (q.vy + q.cy + lift + (q.my * 0.5 + 0.4 * Math.sin(roll * 1.3 + 1)) * sway * 0.5) * dt;
      q.z += (q.vz + q.cz + wz * take + (q.mz + 0.5 * Math.cos(roll * 0.9 + 2)) * sway) * dt;
      q.w = q.w0 + (q.w1 - q.w0) * Math.pow(Math.min(1, t), 0.55 - 0.1 * q.load);
      q.a = q.tau * (1 - 0.4 * t) * (1 - smooth(0.35, 1, t)) * smooth(0, 0.06, q.age);
    }

    function step(K, P, dt, wx, wz) {
      const N = P.nodes;
      let m = 0;
      for (let i = 0; i < N.length; i++) {
        const q = N[i];
        if (q.age + dt >= q.life) { count--; if (spare.length < MOST) spare.push(q); continue; }
        drift(K, P, q, dt, wx, wz);
        N[m++] = q;
      }
      N.length = m;
      if (K.on) {
        const speed = Math.hypot(P.vx, P.vy, P.vz);
        const rate = Math.max(1 / T.every, (speed * 0.8) / T.step) * K.rate;
        const before = P.acc;
        P.acc += dt * rate;
        let n = Math.floor(P.acc);
        if (n > 3) n = 3;
        for (let i = 0; i < n && count < room; i++) {
          // Laid along the path the mouth has come, so that the stream stays unbroken.
          const f = clamp01((i + 1 - before) / Math.max(1e-6, dt * rate));
          const q = emit(K, P, mix(P.px, P.x, f), mix(P.py, P.y, f), mix(P.pz, P.z, f));
          drift(K, P, q, (1 - f) * dt, wx, wz);
        }
        P.acc = clamp01(P.acc - Math.floor(P.acc));
      }
      P.rootA = clamp01(P.rootA + (K.on ? dt * 5 : -dt * 3));
      const sp = Math.hypot(P.vx, P.vy, P.vz);
      P.gap = (sp * 0.4 + mix(T.jet[0], T.jet[1], K.load)) / (Math.max(1 / T.every, (sp * 0.8) / T.step) * K.rate);
      P.px = P.x; P.py = P.y; P.pz = P.z;
    }

    let lx = 0, ly = -0.5, lz = -1, camX = 0, camY = 0, camZ = 0, dim = 1, deep = 1, crowd = 1, ease = 1, room = MOST;

    /** Turn a card along the flow and toward the eye, without flipping. */
    function face(q, tx, ty, tz, vx, vy, vz) {
      const c = q.c;
      let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
      const f = Math.hypot(sx, sy, sz);
      if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
      const end = 1 - smooth(0.08, 0.4, f);
      if (q.faced && sx * c.sx + sy * c.sy + sz * c.sz < 0) { sx = -sx; sy = -sy; sz = -sz; }
      if (end > 0) {
        let rx, ry, rz;
        if (q.faced) { rx = c.sx; ry = c.sy; rz = c.sz; } else {
          rx = vz; ry = 0; rz = -vx;
          const rl = Math.hypot(rx, rz);
          if (rl > 1e-3) { rx /= rl; rz /= rl; } else { rx = 1; rz = 0; }
          if (rx * sx + rz * sz < 0) { rx = -rx; rz = -rz; }
        }
        sx = mix(sx, rx, end); sy = mix(sy, ry, end); sz = mix(sz, rz, end);
        const dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
        const sl = Math.hypot(sx, sy, sz);
        if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = 1; sy = 0; sz = 0; }
      }
      let ax = vy * sz - vz * sy, ay = vz * sx - vx * sz, az = vx * sy - vy * sx;
      const al = Math.hypot(ax, ay, az) || 1;
      c.ax = ax / al; c.ay = ay / al; c.az = az / al;
      c.sx = sx; c.sy = sy; c.sz = sz;
      q.faced = true;
      return f;
    }

    /** Thin exhaust that drifts in front of another vehicle. */
    function veil(K, vx, vy, vz, dist) {
      let k = 0;
      for (let i = 0; i < order.length; i++) {
        const o = order[i];
        if (o === K || o.ud < dist + 0.5) continue;
        const c = -(vx * o.ux + vy * o.uy + vz * o.uz);
        if (c < 0.8) continue;
        const x = (vx + o.ux) * o.ud, y = (vy + o.uy) * o.ud, z = (vz + o.uz) * o.ud;
        const q = (1 - smooth(0.7, 1.4, Math.sqrt(x * x + y * y + z * z) / (o.len * o.k * 0.55))) * smooth(0.5, 4, o.ud - dist);
        if (q > k) k = q;
      }
      return 1 - T.veil * k;
    }

    /** Eased, so that exhaust crossing a hull does not blink. */
    function clear(K, q, vx, vy, vz, dist) {
      const want = veil(K, vx, vy, vz, dist);
      q.see = q.see < 0 ? want : q.see + (want - q.see) * ease;
      return q.see * smooth(6, 12, dist);
    }
    /** Wider with distance, so that the stream reads from high up. */
    const grow = (dist) => 1 + 0.45 * smooth(40, 150, dist / zoom);

    function put(q, t, a, dist) {
      const c = q.c;
      const col = mix(q.c0, q.c1, Math.pow(t, 0.8)) * dim;
      c.r = col; c.g = col * 0.97; c.b = col * 0.94;
      c.a = Math.min(1.2, a) * deep;
      c.age = t;
      c.tear = clamp01(0.08 + smooth(0.15, 0.9, t) * 0.7);
      c.turn = q.turn + q.spin * q.age;
      c.cell = (c.f0 + q.age * 5) % 64;
      c.oz = c.glow = q.oy * 0.5;
      c.pull = 0.12 + Math.min(0.5, q.w * 0.6) * (1 - t);
      c.key = dist * dist;
      if (!finite(c.x + c.y + c.z + c.a + c.L + c.W + c.key + c.ax + c.ay + c.az + c.sx + c.sy + c.sz + c.r + c.floor)) throw new Error('exhaust: bad parcel');
      if (c.a > 0.003) { host.out.push(c); drawn++; }
    }

    function draw(K, P, fade) {
      const N = P.nodes, m = N.length;
      const joined = K.on || P.rootA > 0;
      for (let i = 0; i < m; i++) {
        const q = N[i], t = q.age / q.life;
        const thin = smooth(0.3, 0.55, t), keep = q.id & 1 ? 1 - thin : 1;
        if (keep <= 0) continue;
        const o = N[Math.max(0, i - 2)], y = i < m - 1 ? N[Math.min(m - 1, i + 2)] : null;
        const yx = y ? y.x : joined ? P.x : q.x, yy = y ? y.y : joined ? P.y : q.y, yz = y ? y.z : joined ? P.z : q.z;
        let tx = o.x - yx, ty = o.y - yy, tz = o.z - yz;
        const len = Math.hypot(tx, ty, tz), segs = Math.min(2, i) + (y ? Math.min(2, m - 1 - i) : joined ? 1 : 0);
        if (len < 1e-4) { tx = P.jx; ty = P.jy; tz = P.jz; } else { tx /= len; ty /= len; tz /= len; }
        const gap = (segs ? len / segs : q.w * 0.5) * (2 / (2 - thin));
        let vx = camX - q.x, vy = camY - q.y, vz = camZ - q.z;
        const dist = Math.hypot(vx, vy, vz) || 1;
        vx /= dist; vy /= dist; vz /= dist;
        const k = clear(K, q, vx, vy, vz, dist);
        if (k <= 0.01) continue;
        const f = face(q, tx, ty, tz, vx, vy, vz);
        const c = q.c, half = Math.max(q.w * 1.7 * grow(dist), (T.floor * dist) / zoom), sp = gap * f;
        const L = Math.min(half * 3, Math.max(half * 1.35, sp * 2.4));
        const spread = q.w * 0.4 * smooth(0.08, 0.6, t);
        const lead = L * 0.35 * (1 - smooth(0, 0.2, t));
        c.x = q.x + q.ox * spread + tx * lead; c.y = q.y + q.oy * spread + ty * lead; c.z = q.z + q.oz * spread + tz * lead;
        c.floor = mix(q.floor, K.y + 0.1, smooth(0.2, 0.5, t));
        c.L = L; c.W = half;
        const sw = q.ph * 1.4 + P.ph + q.age * 0.2;
        c.ox = 0.13 * Math.sin(sw); c.oy = 0.13 * Math.cos(sw * 0.73);
        const eff = Math.max(sp, gap * 0.2);
        const rise = smooth(0, 0.06, q.age), eased = smooth(0, 0.15, q.age);
        put(q, t, Math.min(1.1, (q.a * eff) / (Math.max(1e-4, rise) * 0.55 * L)) * eased * keep * fade * k * (1 - 0.3 * t * (1 - f)) * (1 + 0.3 * smooth(60, 150, dist / zoom)), dist);
      }
      // The jet at the mouth, pinned to it.
      if (P.rootA <= 0) return;
      const r = P.root, c = r.c, L0 = K.load;
      let vx = camX - P.x, vy = camY - P.y, vz = camZ - P.z;
      const dist = Math.hypot(vx, vy, vz) || 1;
      vx /= dist; vy /= dist; vz /= dist;
      const k = clear(K, r, vx, vy, vz, dist);
      if (k <= 0.01) return;
      const jet = mix(T.jet[0], T.jet[1], L0);
      let tx = P.jx * jet - P.vx * 0.4, ty = P.jy * jet - P.vy * 0.5 + 0.3, tz = P.jz * jet - P.vz * 0.4;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      let len = 0.3 + 0.08 * tl;
      len = Math.max(len, 0.8 * (P.gap || 0));
      const f = face(r, tx, ty, tz, vx, vy, vz);
      const w = Math.max((P.r * K.k * 1.1 + 0.12 + 0.15 * L0) * 1.7 * grow(dist), (T.floor * dist) / zoom);
      c.L = Math.max(w * 1.2, Math.min(1.8, len) * f);
      c.W = w;
      c.x = P.x + tx * c.L * 0.7; c.y = P.y + ty * c.L * 0.7; c.z = P.z + tz * c.L * 0.7;
      c.floor = P.up > 0.6 ? P.y - 0.08 : K.y + 0.1;
      c.ox = 0.13 * Math.sin(K.t * 1.4 + P.ph); c.oy = 0.13 * Math.cos((K.t * 1.4 + P.ph) * 0.73);
      r.age = K.t * 2; r.c0 = mix(T.c0[0], T.c0[1], L0); r.c1 = r.c0; r.w = w;
      r.turn = 0.3 * Math.sin(K.t * 0.7 + P.ph); r.oy = 0;
      const chuff = 1 + 0.16 * (1 - L0) * Math.sin(K.beat);
      put(r, 0, mix(T.tau[0], T.tau[1], L0) * 0.5 * chuff * K.share * T.gain * P.rootA * fade * k, dist);
    }

    function feed(v, mps, sign, s01) {
      if (!v || !v.obj || !v.obj.matrixWorld) return false;
      if (!finite(mps + sign + s01)) throw new Error('air exhaust: bad motion');
      if (gone(v) || rolling(v)) return false;
      let K = tanks.get(v);
      if (K && K.obj !== v.obj) { drop(K); tanks.delete(v); K = null; }
      if (!K) K = tank(v);
      if (!K) return false;
      if (!K.seen) place(K);
      K.fed = true; K.mps = Math.abs(mps); K.sign = sign < 0 ? -1 : 1; K.s01 = clamp01(s01);
      return true;
    }

    function update(dt, cam) {
      drawn = 0;
      if (!tanks.size) return;
      if (!finite(dt) || !finite(cam.x + cam.y + cam.z)) throw new Error('air exhaust: no view');
      dt = Math.min(0.1, Math.max(0, dt));
      camX = cam.x; camY = cam.y; camZ = cam.z;
      const C = host.camera, e = C && C.matrixWorld && C.matrixWorld.elements;
      if (e) { lx = -e[8]; ly = -e[9]; lz = -e[10]; }
      if (!finite(lx + ly + lz)) throw new Error('air exhaust: no view');
      const pe = C && C.projectionMatrix && C.projectionMatrix.elements;
      zoom = pe && finite(pe[5]) ? Math.max(1, pe[5] / BASE) : 1;
      const ws = Math.hypot(W.x, W.z), cap = Math.min(1, 7 / Math.max(ws, 1e-3));
      const wx = W.x * cap, wz = W.z * cap;
      const grey = host.sun ? 1 - smooth(0.32, 0.62, host.sun.x) : 0;
      dim = mix(1, 0.92, grey); deep = mix(1, 1.1, grey);
      ease = 1 - Math.exp(-dt * 6);
      // Battle smoke and wreck fire keep their room in the shared mesh.
      room = Math.max(0, Math.min(MOST, 2450 - host.puffs.length - host.out.length));
      order.length = 0;
      for (const K of tanks.values()) {
        const o = K.obj.position, dx = o.x - cam.x, dy = o.y - cam.y, dz = o.z - cam.z;
        const d = Math.hypot(dx, dy, dz) || 1, ahead = (dx * lx + dy * ly + dz * lz) / d;
        K.d = d / zoom;
        K.miss = K.fed ? 0 : K.miss + dt;
        if ((K.fed || (K.miss < 0.08 && !gone(K.v) && !rolling(K.v))) && K.d < T.far && ahead > 0.3) {
          const off = Math.sqrt(Math.max(0, 1 - ahead * ahead)) * zoom;
          K.score = (20 + K.d) * (0.5 + off) * (K.on ? 0.7 : 1) * (K.s01 > 0.05 || K.load > 0.1 ? 0.8 : 1);
          order.push(K);
        }
      }
      if (order.length > TANKS) { order.sort((a, b) => a.score - b.score); order.length = TANKS; }
      for (const K of tanks.values()) K.on = false;
      for (const K of order) {
        K.on = true;
        const o = K.obj.position, x = o.x - cam.x, y = o.y + K.high * 0.5 - cam.y, z = o.z - cam.z, d = Math.hypot(x, y, z) || 1;
        K.ux = x / d; K.uy = y / d; K.uz = z / d; K.ud = d;
      }
      live = order.length;
      let pipes = 0;
      for (const K of order) pipes += K.pipes.length;
      const rate = Math.max(0.55, Math.min(1, (SHARE * 1.8) / Math.max(1, pipes))) * (0.75 + 0.25 * host.budget());
      const want = Math.max(0.55, Math.min(1, (SHARE * 1.5) / Math.max(1, pipes)));
      crowd += (want - crowd) * (fresh > 0.9 ? 1 : 1 - Math.exp(-dt * 2));
      for (const [v, K] of tanks) {
        const alive = K.fed || (K.miss < 0.08 && !gone(v) && !rolling(v));
        if (K.fed) {
          place(K);
          engine(K, dt);
          K.rate += (rate - K.rate) * (1 - Math.exp(-dt * 2));
          if (K.warm && K.on) {
            K.rate = rate;
            for (let i = 0; i < 16; i++) {
              const back = (15 - i) * 0.1;
              for (const P of K.pipes) { P.x -= K.vx * back; P.z -= K.vz * back; P.px = P.x - K.vx * 0.1; P.pz = P.z - K.vz * 0.1; }
              K.t += 0.1;
              for (const P of K.pipes) { step(K, P, 0.1, wx, wz); P.x += K.vx * back; P.z += K.vz * back; P.px = P.x; P.pz = P.z; }
            }
            K.show = 1;
          }
          K.warm = false;
        } else if (!alive) {
          K.seen = false;
        }
        if (!K.fed) { K.vx = K.vz = 0; for (const P of K.pipes) P.vx = P.vy = P.vz = 0; }
        if (dt > 0) {
          if (alive) K.show = clamp01(K.show + (K.on ? dt * 2 : -dt * 2));
          for (const P of K.pipes) step(K, P, dt, wx, wz);
        }
        let n = 0;
        for (const P of K.pipes) n += P.nodes.length;
        if (!alive && !n) { tanks.delete(v); continue; }
        if (!K.on && alive && K.show <= 0 && n) drop(K);
        const fade = K.show * (1 - smooth(T.near, T.far, K.d)) * crowd;
        if (fade > 0.003 && !api.hide) for (const P of K.pipes) draw(K, P, fade);
        if (dt > 0) K.fed = false;
      }
      fresh -= dt;
      stats.frames++;
      if (drawn > stats.most) stats.most = drawn;
    }

    function clear0() {
      for (const K of tanks.values()) drop(K);
      tanks.clear();
      order.length = 0;
      count = live = drawn = 0;
      fresh = 1; crowd = 1;
    }

    function strip() {
      const out = host.out;
      let n = 0;
      for (let i = 0; i < out.length; i++) if (!out[i].airExhaust) out[n++] = out[i];
      out.length = n;
      drawn = 0;
    }

    /** Show again the plain puffs kept for the inset. */
    function restore() {
      for (const p of kept) if (p.lane === 1) p.lane = 0;
      kept.length = 0;
      strip();
      clear0();
      if (host.redraw) host.redraw();
    }

    function hide(p) {
      p.lane = 1;
      kept.push(p);
      if (kept.length > 200) {
        let n = 0;
        for (const q of kept) if (q.age < q.life && q.lane === 1) kept[n++] = q;
        kept.length = n;
      }
    }

    function hideKept() {
      const l = host.puffs;
      for (let i = 0; i < l.length; i++) if (l[i].lane === 0 && (l[i].airPuff || (host.fume && l[i].c0 === host.fume && l[i].s0 === 0.25))) hide(l[i]);
    }

    return { feed, update, clear0, restore, hide, hideKept, strip, tanks, kept,
      get busy() { return tanks.size > 0; }, get count() { return count; }, get live() { return live; }, get drawn() { return drawn; } };
  }

  const stats = { frames: 0, most: 0, fed: 0, prepared: 0, meshes: 0 };
  let C = null, host = null, last = null;

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    try { if (C) C.restore(); } catch (e) { /* the next update draws the plain puffs */ }
  }

  /** The engine of one effects system. */
  function create(h) {
    try {
      if (!D.FPStacks || typeof D.FPStacks.put !== 'function' || !D.FPStacks.VERT || !D.FPStacks.FRAG) throw new Error('air exhaust: no smoke branch');
      if (!D.FPExhaust || typeof D.FPExhaust.loadOf !== 'function' || typeof D.FPExhaust.pipesOf !== 'function') throw new Error('air exhaust: no engine load');
      if (!h || !h.wind || !Array.isArray(h.out) || !Array.isArray(h.puffs) || typeof h.shown !== 'function' || typeof h.budget !== 'function') throw new Error('air exhaust: no host');
      const sys = make(h);
      let was = false, keep = false;
      const on = () => {
        try { return api.on() && !!h.shown(); } catch (e) { drop(e); return false; }
      };
      const wake = () => { if (!was) { was = true; sys.hideKept(); } };
      const b = {
        on, sys, host: h,
        restore() { was = false; keep = false; sys.restore(); },
        refresh() {
          const now = on();
          if (was && !now) b.restore();
          else if (!was && now) { wake(); if (h.redraw) h.redraw(); }
        },
        feed(v, mps, sign, s01) {
          keep = false;
          try {
            if (!on()) return false;
            wake();
            stats.fed++;
            keep = sys.feed(v, mps, sign, s01);
            return keep;
          } catch (e) { drop(e); return false; }
        },
        /** Keep the plain puff of the tank just fed for the inset alone. */
        keep(p) {
          try {
            if (!p || !finite(p.age) || !keep) return false;
            keep = false;
            p.airPuff = true;
            if (!on()) return false;
            wake();
            sys.hide(p);
            return true;
          } catch (e) { drop(e); return false; }
        },
        update(dt, cam) {
          keep = false;
          try {
            if (!on()) { if (was || sys.busy) b.restore(); return; }
            wake();
            sys.update(dt, cam);
          } catch (e) { drop(e); }
        },
        clear() {
          try { sys.clear0(); sys.kept.length = 0; sys.strip(); } catch (e) { drop(e); }
        },
        get busy() { return was || sys.busy; },
        get count() { return sys.count; },
        get live() { return sys.live; },
        get drawn() { return sys.drawn; },
        tanks: sys.tanks,
      };
      return b;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of takeoff: rehearse the work and name the mesh that draws it. */
  function prepare(group) {
    try {
      if (!api.on() || !D.FPStacks || !D.FPExhaust) return [];
      const out = [], keep = dice, f0 = stats.frames, m0 = stats.most;
      const sys = make({ wind: { x: 1, z: 0.5 }, budget: () => 1, out, puffs: [], groundAt: () => 0, camera: null, sun: null });
      const e = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const v = { hull: 0, obj: { position: { x: 0, y: 0, z: 0 }, matrixWorld: { elements: e }, userData: { len: 7, half: 1.5, pipes: MOUTHS['usa Steam Tank'] } } };
      const eye = { x: 0, y: 20, z: 40 };
      for (let i = 0; i < 8; i++) {
        e[12] = v.obj.position.x = i * 0.2;
        sys.feed(v, i, 1, i / 8);
        out.length = 0;
        sys.update(0.05, eye);
      }
      const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iCol: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };
      if (!out.length) throw new Error('air exhaust: rehearsal drew nothing');
      D.FPStacks.put(out[0], 0, A);
      dice = keep; stats.frames = f0; stats.most = m0;
      stats.prepared++;
      const list = ((group && group.children) || []).filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE && (!o.material.fragmentShader || o.material.fragmentShader.indexOf(D.FPStacks.FRAG) >= 0)).slice(0, 1);
      stats.meshes = list.length;
      return list;
    } catch (e) { drop(e); return []; }
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airexhaust') === '0'; } catch (e) { off = false; }
  const api = {
    T, MOST, TANKS, MOUTHS, create, prepare, drop, loadOf, pipesOf, failed: false, error: '', hide: false, stats,
    get off() { return off; },
    set off(v) {
      off = !!v;
      try { if (C) C.refresh(); } catch (e) { drop(e); }
    },
    on: () => !off && !api.failed,
    reseed(n) { dice = n || 237; },
    enter(ctx) {
      try {
        api.leave();
        if (api.failed || !ctx || !ctx.fx || !ctx.fx.airEngine) return;
        const h = ctx.fx.airEngine();
        if (!h) return;
        h.camera = ctx.camera;
        h.groundAt = (x, z, y) => (ctx.terrain && ctx.terrain.heightAt ? ctx.terrain.heightAt(x, z) : y);
        let up = true;
        const shown = h.shown;
        h.shown = () => up && shown();
        const b = create(h);
        if (!b) return;
        C = last = b; host = ctx.fx;
        b.end = () => { up = false; };
        dice = 237;
        ctx.fx.airEngine(b);
        b.refresh();
      } catch (e) { drop(e); api.leave(); }
    },
    leave() {
      const b = C, fx = host;
      C = host = null;
      if (!b) return;
      try { b.end(); b.restore(); } catch (e) { api.failed = true; api.error = String((e && e.message) || e); }
      try { if (fx && fx.airEngine) fx.airEngine(null); } catch (e) { /* setAir(false) lets go of it */ }
    },
    feed(v, mps, sign, s01) { return !!C && C.feed(v, mps, sign, s01); },
    sys: () => C,
    last: () => last,
  };
  D.AirExhaust = api;
})(typeof window !== 'undefined' ? window : globalThis);
