/* global Dune2 */
/**
 * Chimney vapour and smoke seen from the ornithopter. The parcels of js/fp/airbase.js are
 * carried along a plume of their own: a jet stays joined to the mouth, bends over into the
 * wind, keeps a broad body when seen from above and frays as it thins out.
 *
 * It draws through the branch js/fp/chimney.js added to the smoke shader (iD.x = -8.25),
 * unchanged, in the same smoke mesh. Cards are marked `aloft`, so only flight shows them.
 * The parcels of js/fp/airbase.js go on as before, so switching this off, or a failure,
 * shows the old plumes at once. Presentation only, with no dice of its own.
 * Off with D.AirChimney.off = true or ?airchimney=0.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const clamp = (v, a, b) => (v > a ? (v < b ? v : b) : a);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  // Smooth noise without a period.
  const noise = (t, s) => { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return mix(hash(i + s * 57.3), hash(i + 1 + s * 57.3), u) * 2 - 1; };

  const T = { blow: 1.3, take: 0.85, lift: 0.85, gain: 1, stretch: 1.3, fray: 0.75, strand: 0.3, sway: 1.1, root: 1, wide: 1.6, above: 0.25, end: 0.5, most: 0.9, grow: 0.25, afar: 1.25, pull: 1 };

  // mouth: half width of the opening. tau: optical depth at rest and at work. thin: how fast it thins.
  // c0, c1: albedo at each end. dim: brightness under cloud. fray: how soon it tears.
  const KINDS = {
    vapour: { mouth: 0.7, w1: [2.9, 3.8], tau: [0.65, 1.05], thin: 0.95, c0: [0.62, 0.64], c1: [0.66, 0.66], tint: [1.0, 0.99, 0.98], dim: 0.52, fray: 1.0, end: 0.35, lift: 0.95 },
    coal: { mouth: 0.78, w1: [2.5, 3.9], tau: [0.6, 1.45], thin: 1.1, c0: [0.21, 0.13], c1: [0.28, 0.21], tint: [1.04, 0.98, 0.92], dim: 0.95, fray: 0.85, end: 0.3, lift: 1.05 },
    wood: { mouth: 0.25, w1: [1.6, 2.0], tau: [0.9, 1.2], thin: 1.0, c0: [0.48, 0.46], c1: [0.55, 0.55], tint: [0.96, 0.98, 1.03], dim: 0.7, fray: 1.0, end: 0.35, lift: 1 },
  };

  const stats = { frames: 0, cards: 0, most: 0, prepared: 0, meshes: 0 };
  let host = null, checked = null;

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    refresh();
  }
  function refresh() { if (host) { try { host(); } catch (e) { /* the next update draws the old plumes */ } } }

  function card() {
    return { fuel: true, stack: true, chimney: true, aloft: true, airChimney: true, x: 0, y: 0, z: 0, key: 0, ax: 0, ay: 1, az: 0, L: 1, sx: 1, sy: 0, sz: 0, W: 1,
      cell: 0, turn: 0, tear: 0, floor: 0, ox: 0, oy: 0, oz: 0, r: 0, g: 0, b: 0, a: 0, age: 0, glow: 0, pull: 0, flip: 1, held: false, back: 1 };
  }

  function drift(S, K, q, o, dt, wx, wz, ws) {
    const age = o.age + dt * 0.5, t = Math.min(1, age / q.life), s = S.M.s;
    const lift = q.lift * T.lift * K.lift * (1 - 0.25 * smooth(3, 9, ws));
    const up = q.up * 1.05 * Math.exp(-age / lift) + 0.3 * s * (1 - t);
    const take = (0.1 + 0.9 * (1 - Math.exp(-age / T.take))) * T.blow * o.gust;
    const sway = (0.1 + 0.7 * t) * (0.5 + o.w * 0.25) * T.sway;
    const hx = wx / ws, hz = wz / ws;
    const side = (o.meander + 0.5 * Math.sin(age * o.rate + o.phase)) * sway;
    const lift2 = Math.max(-0.4, o.bob) * sway * 0.4;
    o.x += (wx * take - hz * side + q.mx * sway * 0.3) * dt;
    o.y += (up + lift2) * dt;
    o.z += (wz * take + hx * side + q.mz * sway * 0.3) * dt;
    o.age += dt;
    o.w = o.w0 + (o.w1 - o.w0) * Math.pow(Math.min(1, o.age / q.life), 0.55);
  }

  function parcel(S, K, q, wx, wz, ws) {
    const work = S.work, s = S.M.s, seed = S.ph % 13, id = q.id + seed * 31;
    const old = D.AirBase.look(S.M.kind, work, s, S.M.k, {});
    const gale = smooth(4, 12, ws);
    const w0 = K.mouth * s;
    // Neighbours share slow, uneven swells; each keeps a small share of its own.
    const swell = 0.7 * noise(q.ph * 0.55, seed) + 0.3 * noise(q.ph * 1.3, seed + 3);
    const o = { x: S.x, y: S.y, z: S.z, age: 0, w0,
      w1: mix(K.w1[0], K.w1[1], work) * s * clamp(q.w1 / Math.max(0.1, old.w1), 0.7, 1.4) * (1 + 0.2 * swell), w: w0,
      tau: mix(K.tau[0], K.tau[1], work) * S.M.k * clamp(q.tau / Math.max(0.1, old.tau), 0.6, 1.4) * (1 - 0.25 * gale) * (1 + 0.15 * noise(q.ph * 0.8, seed + 5)),
      c0: mix(K.c0[0], K.c0[1], work), c1: mix(K.c1[0], K.c1[1], work),
      gust: 1 + 0.15 * noise(q.ph * 0.4, seed + 7), meander: 1.1 * noise(q.ph * 0.35, seed + 11) + 0.5 * noise(q.ph * 0.9, seed + 2),
      bob: noise(q.ph * 0.6, seed + 9), rate: 0.3 + 0.3 * hash(id + 4), phase: q.ph * 0.7 + seed,
      c: card(), f: null, step: S.acStep || 0.55,
      // The eddies of the shared branch run at an uneven pace, so that they do not repeat.
      flow: (q.age - S.t) * 0.5 + 1.6 * noise(q.ph * 0.45, seed + 4) + 0.5 * hash(id + 1) + (S.ph % 7),
      pace: 0.7 + 0.5 * hash(id + 2), turn: hash(id + 3) * 6.283, spin: (hash(id + 5) - 0.5) * 0.3,
      long: 0.88 + 0.24 * hash(id + 6), tear: 0.8 + 0.35 * hash(id + 7),
      lx: 2 * hash(id + 8) - 1, lz: 2 * hash(id + 9) - 1, ly: hash(id + 10) - 0.3 };
    const last = S.acLast;
    if (last && last.ac && last.ac.age > q.age && q.id === last.id + 1) o.step = S.acStep = clamp(last.ac.age - q.age, 0.15, 1.2);
    S.acLast = q;
    o.c.flip = q.c.flip;
    // Loose shreds at uneven intervals.
    if (hash(id + 11) < 0.4 && !(last && last.ac && last.ac.f && hash(id + 12) < 0.6)) {
      o.f = card(); o.f.flip = -q.c.flip;
      o.peel = 0.3 + 0.35 * hash(id + 13); o.peelAt = 0.2 + 0.25 * hash(id + 14);
      o.peelA = hash(id + 15) * 6.283; o.peelW = 0.8 + 0.5 * hash(id + 16);
    }
    const n = Math.ceil(q.age / 0.25);
    for (let i = 0; i < n; i++) drift(S, K, q, o, q.age / n, wx, wz, ws);
    o.age = q.age;
    return o;
  }

  /** Carry every parcel of a stack on, seen or not. */
  function follow(S, wx, wz, ws) {
    const K = KINDS[S.M.kind], N = S.nodes;
    if (!K) throw new Error('air chimney: unknown stack ' + S.M.kind);
    if (!Number.isFinite(wx + wz + ws) || ws <= 0) throw new Error('air chimney: bad wind');
    for (let i = 0; i < N.length; i++) {
      const q = N[i];
      if (!q.ac) q.ac = parcel(S, K, q, wx, wz, ws);
      else if (q.age > q.ac.age) { drift(S, K, q, q.ac, q.age - q.ac.age, wx, wz, ws); q.ac.age = q.age; }
    }
    const R = S.acRoot || (S.acRoot = { c: card(), k: 0, t: S.t, seen: false, tx: 0, ty: 1, tz: 0 });
    const dt = Math.max(0, S.t - R.t);
    R.k = S.on ? (R.seen ? Math.min(1, R.k + dt * 3) : 1) : Math.max(0, R.k - dt * 1.5);
    R.seen = true; R.t = S.t;
  }

  /** Lay a card along the flow, facing the eye. Returns how far it is seen side on. */
  function orient(c, tx, ty, tz, cam, hx, hz) {
    let vx = cam.x - c.x, vy = cam.y - c.y, vz = cam.z - c.z;
    const dist = Math.hypot(vx, vy, vz) || 1;
    vx /= dist; vy /= dist; vz /= dist;
    let sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx;
    const f = Math.min(1, Math.hypot(sx, sy, sz));
    const end = 1 - smooth(0.12, 0.45, f);
    if (f > 1e-4) { sx /= f; sy /= f; sz /= f; }
    if (end > 0) {
      // Seen end on, settle toward the crosswind axis, which stays put as the craft circles.
      let rx = -hz, ry = 0, rz = hx;
      let dp = rx * vx + rz * vz; rx -= vx * dp; ry -= vy * dp; rz -= vz * dp;
      let rl = Math.hypot(rx, ry, rz);
      if (rl < 0.2) { rx = -vy * vx; ry = 1 - vy * vy; rz = -vy * vz; rl = Math.hypot(rx, ry, rz) || 1; }
      rx /= rl; ry /= rl; rz /= rl;
      const ref = rx * sx + ry * sy + rz * sz;
      if (ref < 0) { rx = -rx; ry = -ry; rz = -rz; }
      sx = mix(sx, rx, end); sy = mix(sy, ry, end); sz = mix(sz, rz, end);
      dp = sx * vx + sy * vy + sz * vz; sx -= vx * dp; sy -= vy * dp; sz -= vz * dp;
      const sl = Math.hypot(sx, sy, sz);
      if (sl > 1e-4) { sx /= sl; sy /= sl; sz /= sl; } else { sx = rx; sy = ry; sz = rz; }
    }
    let ax = vy * sz - vz * sy, ay = vz * sx - vx * sz, az = vx * sy - vy * sx, al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    c.back = 1;
    if (c.held) {
      // Passing end on, keep the nearer of the two ways to lay the card and turn to it gradually.
      const dp = c.sx * vx + c.sy * vy + c.sz * vz;
      let px = c.sx - vx * dp, py = c.sy - vy * dp, pz = c.sz - vz * dp;
      const pl = Math.hypot(px, py, pz);
      if (pl > 0.5) {
        px /= pl; py /= pl; pz /= pl;
        let cos = px * sx + py * sy + pz * sz, sin = -(px * ax + py * ay + pz * az);
        if (cos < 0) { cos = -cos; sin = -sin; sx = -sx; sy = -sy; sz = -sz; ax = -ax; ay = -ay; az = -az; c.back = -1; }
        const turn = Math.atan2(sin, cos), most = mix(0.06, 0.2, smooth(0.4, 0.9, f));
        if (Math.abs(turn) > most) {
          const k = turn > 0 ? most : -most, cs = Math.cos(k), sn = Math.sin(k);
          const qx = vy * pz - vz * py, qy = vz * px - vx * pz, qz = vx * py - vy * px;
          sx = px * cs + qx * sn; sy = py * cs + qy * sn; sz = pz * cs + qz * sn;
          ax = qx * cs - px * sn; ay = qy * cs - py * sn; az = qz * cs - pz * sn;
        }
      }
    }
    c.ax = ax; c.ay = ay; c.az = az; c.sx = sx; c.sy = sy; c.sz = sz;
    c.key = dist * dist; c.held = true;
    return f;
  }

  function check(c) {
    if (!Number.isFinite(c.x + c.y + c.z + c.a + c.L + c.W + c.ax + c.ay + c.az + c.sx + c.sy + c.sz + c.r + c.g + c.b + c.key + c.glow + c.ox + c.oy + c.oz + c.pull + c.floor)) throw new Error('air chimney: bad parcel');
  }

  // The shared branch cuts hard at `floor`. Past the mouth it is kept under the whole card.
  function floorOf(S, c, t) {
    const low = c.y - Math.abs(c.ay) * c.L - Math.abs(c.sy) * c.W * (1 + Math.abs(c.oy)) - 0.3;
    return mix(S.y - 0.02, Math.min(S.y - 0.02, low), smooth(0.02, 0.12, t));
  }

  // Flying through a plume, it thins away before it fills the view.
  const by = (dist, w) => smooth(8 + w * 1.5, 26 + w * 5, dist);

  /** V: { cam, wx, wz, ws, hx, hz, zoom, grey, fade, unseen } */
  function draw(S, out, V) {
    const K = KINDS[S.M.kind], N = S.nodes, m = N.length, cam = V.cam, fade = V.fade;
    if (!K) throw new Error('air chimney: unknown stack ' + S.M.kind);
    if (!m) return 0;
    if (!Number.isFinite(cam.x + cam.y + cam.z + fade + V.zoom + V.grey) || V.zoom <= 0) throw new Error('air chimney: bad view');
    const dim = mix(1, K.dim, V.grey), warm = 1 - V.grey * 0.8;
    const tr = mix(1, K.tint[0], warm) * (1 - 0.02 * V.grey), tg = mix(1, K.tint[1], warm), tb = mix(1, K.tint[2], warm) * (1 + 0.03 * V.grey);
    const stackKey = (cam.x - S.x) ** 2 + (cam.y - S.y) ** 2 + (cam.z - S.z) ** 2, stackD = Math.sqrt(stackKey) || 1;
    const high = smooth(0.25, 0.85, (cam.y - S.y) / stackD);
    const seen = stackD / V.zoom, afar = mix(0.85, T.afar, smooth(30, 150, seen)), grow = 1 + T.grow * smooth(90, 420, seen);
    const o0 = N[m - 1].ac;
    let n = 0;

    // The jet stays pinned in the mouth.
    const R = S.acRoot;
    if (R.k > 0.01) {
      const c = R.c, y0 = N[m - 1];
      let tx = 0, ty = 0, tz = 0;
      for (let i = m - 1; i >= 0 && N[i].age < 2; i--) {
        const o = N[i].ac, k = Math.sin(Math.PI * N[i].age / 2);
        tx += (o.x - S.x) * k; ty += (o.y - S.y) * k; tz += (o.z - S.z) * k;
      }
      tx += V.wx * 0.05; ty += y0.up * 0.1; tz += V.wz * 0.05;
      let l = Math.hypot(tx, ty, tz);
      tx /= l; ty /= l; tz /= l;
      // Keep it upright, with enough lean that it shows from above.
      ty = Math.max(ty, 0.75); tx += V.hx * 0.25 * high; tz += V.hz * 0.25 * high;
      l = Math.hypot(tx, ty, tz); tx /= l; ty /= l; tz /= l;
      const w0 = o0.w0 * grow, L = w0 * 2.3 * T.root;
      c.x = S.x + tx * L * 0.25; c.y = S.y + ty * L * 0.25; c.z = S.z + tz * L * 0.25;
      const f = orient(c, tx, ty, tz, cam, V.hx, V.hz);
      c.L = L * mix(0.65, 1, smooth(0.1, 0.6, f)); c.W = w0 * (1.4 + 0.2 * high);
      c.ox = 0; c.oy = 0.25 * c.back; c.oz = 0.3 * f * c.back;
      c.glow = -S.t * 0.5 + 1.2 * noise(S.t * 0.4, S.ph % 13) + (S.ph % 7);
      // From above the lower half of the card must still cover the mouth.
      const low = c.y - Math.abs(c.ay) * c.L - Math.abs(c.sy) * c.W * 1.3 - 0.3;
      c.floor = mix(S.y - 0.02, Math.min(S.y - 0.02, low), smooth(0.45, 0.85, (cam.y - S.y) / stackD));
      c.turn = 0.4 * noise(S.t * 0.3, 3); c.cell = (S.t * 4 + (S.ph % 20)) % 64;
      c.age = 0; c.tear = 0.1; c.pull = 0.8 + 0.4 * high;
      const col = mix(K.c0[0], K.c0[1], S.work) * dim;
      c.r = col * tr; c.g = col * tg; c.b = col * tb;
      c.a = Math.min(1.5, mix(K.tau[0], K.tau[1], S.work) * S.M.k * 1.5 * Math.max(1, afar)) * R.k * fade * T.gain * by(stackD, o0.w0);
      check(c);
      if (c.a > 0.003) { out.push(c); n++; }
    }

    for (let i = 0; i < m; i++) {
      const q = N[i], o = q.ac, t = clamp01(q.age / q.life);
      const a = N[Math.max(0, i - 2)].ac, y = N[Math.min(m - 1, i + 2)].ac;
      // Past the youngest parcel the line runs on to the mouth, so that a new parcel turns nothing at once.
      const back = S.on ? clamp01((i + 2 - (m - 1)) / 2) * smooth(0, 0.6, y.age) : 0;
      const yx = mix(y.x, S.x, back), yy = mix(y.y, S.y, back), yz = mix(y.z, S.z, back);
      let tx = a.x - yx, ty = a.y - yy, tz = a.z - yz;
      const len = Math.hypot(tx, ty, tz);
      if (len < 1e-4) { tx = 0; ty = 1; tz = 0; } else { tx /= len; ty /= len; tz /= len; }
      if (V.unseen && V.unseen(o.x, o.y, o.z, o.w * 4 + 6)) continue;
      const span = a.age - y.age * (1 - back);
      const gap = Math.min(10, span > 1e-3 ? (len / span) * o.step : o.w * 0.5);
      const depth = o.tau * Math.pow(1 - t, K.thin) * (1 - smooth(K.end, 1, t)) * smooth(0, 0.5, q.age) * fade * T.gain * afar * (1 + 0.05 * high);
      const col = mix(o.c0, o.c1, Math.pow(t, 0.8)) * dim;
      const fray = clamp01(0.1 + smooth(0.08, 0.8, t) * K.fray * T.fray * o.tear);
      const taper = clamp(((a.w - mix(y.w, o0.w0, back)) / Math.max(0.1, len)) * 1.2, 0, 0.2);
      const c = o.c, spread = o.w * 0.5 * smooth(0.05, 0.7, t);
      c.x = o.x + o.lx * spread; c.y = o.y + o.ly * spread * 0.7; c.z = o.z + o.lz * spread;
      const f = orient(c, tx, ty, tz, cam, V.hx, V.hz);
      const dist = Math.sqrt(c.key), near = by(dist, o.w);
      if (near <= 0.003) continue;
      const endOn = 1 - smooth(0.3, 0.8, f);
      // Broader from above and end on, so that the plume keeps its body.
      const half = o.w * T.wide * grow * (1 + T.above * high * smooth(0.03, 0.3, t) + T.end * endOn * smooth(0.03, 0.25, t)), sp = gap * f;
      const L = Math.min(half * 1.8, Math.max(half * mix(0.95, T.stretch, smooth(0.1, 0.7, f)) * o.long, sp * 2.3));
      c.L = L; c.W = half;
      c.ox = ((o.lx * c.sx + o.ly * 0.7 * c.sy + o.lz * c.sz) * spread) / half;
      c.oy = taper * c.back; c.oz = 0.3 * o.pace * (L / half) * smooth(0.1, 0.6, f) * c.back;
      c.glow = o.flow;
      c.floor = floorOf(S, c, t);
      c.turn = o.turn + o.spin * q.age;
      c.cell = (q.c.f0 + q.age * 2) % 64;
      c.age = t; c.tear = fray;
      // Drawn toward the eye, so that the card does not cut through a roof.
      c.pull = Math.min(dist * 0.15, (0.6 + Math.min(5, (Math.abs(c.ay) * L + Math.abs(c.sy) * half) * 0.8 + 1.2 * high)) * T.pull);
      c.r = col * tr; c.g = col * tg; c.b = col * tb;
      c.a = Math.min(T.most, (depth * Math.max(sp, gap * 0.5)) / (0.6 * L)) * near;
      c.key = c.key * 0.8 + stackKey * 0.2;
      check(c);
      if (c.a > 0.003) { out.push(c); n++; }

      if (o.f && t > o.peelAt) {
        const g = o.f, off = smooth(o.peelAt, o.peelAt + 0.25, t);
        const peel = o.w * o.peel * (0.8 + 0.8 * t);
        const px = Math.cos(o.peelA) * peel, pz = Math.sin(o.peelA) * peel, py = (0.3 + 0.3 * Math.sin(o.peelA * 2)) * peel;
        g.x = o.x + px; g.y = o.y + py; g.z = o.z + pz;
        const f2 = orient(g, tx, ty, tz, cam, V.hx, V.hz);
        g.W = o.w * o.peelW * 1.15 * grow; g.L = g.W * mix(1, 1.35, f2);
        g.ox = clamp((px * g.sx + py * g.sy + pz * g.sz) / g.W, -0.6, 0.6);
        g.oy = 0; g.oz = 0.35 * o.pace * f2 * g.back;
        g.glow = o.flow + 2.3 + o.peelA;
        g.floor = floorOf(S, g, 1);
        g.turn = o.turn + o.peelA - o.spin * q.age; g.cell = (q.c.f0 + 20 + q.age * 1.7) % 64;
        g.age = t; g.tear = clamp01(0.45 + fray * 0.5);
        g.pull = c.pull;
        g.r = c.r; g.g = c.g; g.b = c.b;
        g.a = Math.min(0.6, depth * T.strand) * off * near;
        g.key = g.key * 0.8 + stackKey * 0.2;
        check(g);
        if (g.a > 0.003) { out.push(g); n++; }
      }
    }
    return n;
  }

  /** Called by js/fp/airbase.js for each stack. False leaves the stack to the old plumes. */
  function step(S, wx, wz, ws) {
    try {
      if (!api.on()) return false;
      api.follow(S, wx, wz, ws);
      return true;
    } catch (e) { drop(e); return false; }
  }
  function plume(S, out, V) {
    const at = out.length;
    try {
      if (!api.on()) return false;
      stats.cards += api.draw(S, out, V);
      return true;
    } catch (e) { out.length = at; drop(e); return false; }
  }

  const smokeOf = (group) => ((group && group.children) || []).filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE);
  const holds = (o) => !o.material.fragmentShader || o.material.fragmentShader.indexOf(D.FPChimney.FRAG) >= 0;

  function attach(refreshNow, group) {
    try {
      host = null;
      if (typeof refreshNow !== 'function') throw new Error('air chimney: no host');
      const list = smokeOf(group);
      if (list.length && D.FPChimney && !list.some(holds)) throw new Error('air chimney: shader branch missing');
      checked = list.find(holds) || null;
      host = refreshNow;
      return true;
    } catch (e) { drop(e); return false; }
  }
  function detach() { host = null; checked = null; }

  /** Ahead of takeoff: rehearse the work and name the mesh that draws it. */
  function prepare(group) {
    if (!api.on()) return [];
    try {
      const out = [], L = D.AirBase.look('vapour', 1, 1, 1, {});
      const nodes = [];
      for (let i = 0; i < 12; i++) nodes.push({ age: 9 - i * 0.75, life: 10, w1: L.w1, tau: L.tau, up: L.up, lift: L.lift, ph: i * 0.75, mx: 0.2, my: 0.1, mz: 0, id: i, c: { f0: i, flip: 1 } });
      const S = { x: 0, y: 12, z: 0, t: 10, ph: 3, work: 1, on: true, nodes, M: { kind: 'vapour', s: 1, k: 1 } };
      api.follow(S, 2.6, 0, 2.6);
      api.draw(S, out, { cam: { x: 10, y: 50, z: -50 }, wx: 2.6, wz: 0, ws: 2.6, hx: 1, hz: 0, zoom: 1, grey: 0, fade: 1, unseen: null });
      if (!out.length) throw new Error('air chimney: nothing drawn');
      const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iCol: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };
      D.FPStacks.put(out[0], 0, A);
      if (A.iD[0] !== D.FPChimney.CODE) throw new Error('air chimney: branch not taken');
      const list = smokeOf(group), found = list.filter(holds).slice(0, 1);
      if (list.length && !found.length) throw new Error('air chimney: shader branch missing');
      stats.prepared++; stats.meshes = found.length;
      return found;
    } catch (e) { drop(e); return []; }
  }

  function branch() {
    const C = D.FPChimney, S = D.FPStacks;
    if (!C || C.failed || !S || !D.AirBase || typeof S.put !== 'function' || typeof C.put !== 'function') return false;
    if (C.FRAG !== seenFrag || S.FRAG !== seenAll) { seenFrag = C.FRAG; seenAll = S.FRAG; present = typeof C.FRAG === 'string' && typeof S.FRAG === 'string' && S.FRAG.indexOf(C.FRAG) >= 0; }
    return present;
  }
  let seenFrag = null, seenAll = null, present = false;

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airchimney') === '0'; } catch (e) { off = false; }
  const api = {
    T, KINDS, follow, draw, step, plume, attach, detach, prepare, drop, stats, failed: false, error: '',
    get off() { return off; },
    set off(v) { off = !!v; refresh(); },
    on: () => !off && !api.failed && branch(),
    frame(n) { stats.frames++; if (n > stats.most) stats.most = n; },
    get mesh() { return checked; },
  };
  D.AirChimney = api;
})(typeof window !== 'undefined' ? window : globalThis);
