/* global Dune2 */
/**
 * Shells bursting on buildings, seen from the ornithopter.
 *
 * The plain hit of js/fp/effects.js is the same round fireball on concrete and on
 * sheet steel. Here, as js/fp/breach.js does for the tank, the struck face answers.
 * Masonry throws an uneven, diffuse burst of dust in the colour of the wall outward
 * from the face, with chips and blocks that fall and bounce. Steel answers with a
 * brief flash, fine sparks and soot. Roofs answer as the roof is made.
 *
 * Drawn through the cards of js/fp/airburst.js, js/fp/airguns.js and the blocks of
 * js/fp/breach.js. The plain hit is kept for the tactical inset.
 * Off with D.AirWallHit.off = true or ?airwallhit=0. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, LENS = 1 / Math.tan((35 * Math.PI) / 180);
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9244;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const mixc = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const fin = (v) => Number.isFinite(v);
  const lumOf = (c) => c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;
  const along = (v, k, t) => (v * (1 - Math.exp(-k * t))) / k;

  const EARTH = 0, CLOD = 1, MAX = 420, CHUNKS = 240, GUNS = 1600, BASE = 0.8;
  const SOOT0 = [0.075, 0.065, 0.056], SOOT1 = [0.17, 0.147, 0.127], CHAR = [0.07, 0.06, 0.052];
  const T = { reach: 3.5, body: 2.0, alpha: 1.3, life: 3.3, tone: 0.295, wear: 0.45, blow: 0.4, blocks: 11, chips: 30, block: 0.4,
    flash: 0.42, sparks: 56, spark: 0.07, soot: 0.9, sootR: 1.9, sootLife: 2.4 };
  const stats = { stone: 0, steel: 0, roofs: 0, refused: 0, prepared: 0, meshes: 0, cards: 0, blocks: 0 };
  const live = new Set();
  let last = null;
  const world = () => (D.FP && D.FP.command && D.FP.command.handles ? D.FP.command.handles() : null);

  // ---------- what was struck ----------

  /** Distance along a ray to a triangle, or -1. */
  function tri(t, o, d, n) {
    const dn = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
    if (dn > -1e-4) return -1;
    const ax = t[0], ay = t[1], az = t[2];
    const dist = ((ax - o[0]) * n[0] + (ay - o[1]) * n[1] + (az - o[2]) * n[2]) / dn;
    if (dist < 0) return -1;
    const px = o[0] + d[0] * dist - ax, py = o[1] + d[1] * dist - ay, pz = o[2] + d[2] * dist - az;
    const ux = t[3] - ax, uy = t[4] - ay, uz = t[5] - az, vx = t[6] - ax, vy = t[7] - ay, vz = t[8] - az;
    const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
    const wu = px * ux + py * uy + pz * uz, wv = px * vx + py * vy + pz * vz, den = uv * uv - uu * vv;
    const s = (uv * wv - vv * wu) / den, q = (uv * wu - uu * wv) / den;
    return s < -1e-3 || q < -1e-3 || s + q > 1.001 ? -1 : dist;
  }

  const known = new WeakMap();
  /** The broad faces of the body as it is drawn, with their colours. */
  function skinOf(v) {
    const S = v.worn.shape, body = v.obj.children && v.obj.children.find((c) => c.name === 'body');
    const parts = ((body && body.children) || []).filter((o) => o.geometry && o.geometry.attributes && o.geometry.attributes.position && !o.geometry.index &&
      o.material && o.material.userData && (o.material.userData.kind === 0 || o.material.userData.kind === 1));
    const key = body || S, K = known.get(key);
    if (K && K.parts.length === parts.length && K.parts.every((g, i) => g === parts[i].geometry)) return K;
    const faces = [], area = [0, 0, 0, 0], sum = [[0, 0, 0, 0], [0, 0, 0, 0]];
    for (const o of parts) {
      const kind = o.material.userData.kind, P = o.geometry.attributes.position.array, col = o.geometry.attributes.color;
      const C = col && col.itemSize === 3 ? col.array : null;
      for (let i = 0; i + 8 < P.length; i += 9) {
        const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2];
        const vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
        if (l < 1.2 || ny / l < -0.2 || Math.max(P[i + 1], P[i + 4], P[i + 7]) < 0.9) continue;
        const c = C ? [(C[i] + C[i + 3] + C[i + 6]) / 3, (C[i + 1] + C[i + 4] + C[i + 7]) / 3, (C[i + 2] + C[i + 5] + C[i + 8]) / 3] : null;
        faces.push({ t: P.subarray(i, i + 9), n: [nx / l, ny / l, nz / l], kind, c });
        area[(ny / l > 0.6 ? 2 : 0) + kind] += l / 2;
        if (c) { const s = sum[kind]; s[0] += c[0] * l; s[1] += c[1] * l; s[2] += c[2] * l; s[3] += l; }
      }
    }
    if (!faces.length) for (const f of S.faces) {
      faces.push({ t: f.t, n: f.n, kind: f.kind, c: null });
      area[(f.n[1] > 0.6 ? 2 : 0) + (f.kind === 0 ? 0 : 1)] += f.area;
    }
    const out = { parts: parts.map((o) => o.geometry), faces, wall: area[0] >= area[1], roof: area[2] + area[3] > 0 ? area[2] >= area[3] : area[0] >= area[1],
      tone: sum[0][3] ? sum[0].slice(0, 3).map((c) => c / sum[0][3]) : [0.26, 0.2, 0.14],
      paint: sum[1][3] ? sum[1].slice(0, 3).map((c) => c / sum[1][3]) : [0.2, 0.2, 0.2] };
    known.set(key, out);
    return out;
  }

  function cast(K, o, d, far) {
    let best = far, hit = null;
    for (const f of K.faces) {
      const t = tri(f.t, o, d, f.n);
      if (t >= 0 && t < best) { best = t; hit = f; }
    }
    return hit && { t: best, f: hit };
  }

  function buildingAt(list, x, y, z, n) {
    let best = null, bd = 1e9;
    const tile = D.FPFrame ? D.FPFrame.TILE : 10;
    for (const v of list.values()) {
      if (!v || !v.worn || !v.worn.shape || !v.obj) continue;
      const o = v.obj.position, b = v.worn.b;
      const hx = b && b.tileW ? (b.tileW * tile) / 2 : v.worn.shape.ext || 10, hz = b && b.tileH ? (b.tileH * tile) / 2 : hx;
      const d = Math.max(Math.abs(x - o.x) - hx, Math.abs(z - o.z) - hz);
      if (d > 1.5) continue;
      const q = cast(skinOf(v), [x - o.x + n[0] * 0.5, y - o.y + n[1] * 0.5, z - o.z + n[2] * 0.5], [-n[0], -n[1], -n[2]], 3);
      const sc = q ? Math.abs(q.t - 0.5) : 4 + d;
      if (sc < bd) { bd = sc; best = v; }
    }
    return best;
  }

  /** The dust of crushed masonry of colour `c`: its hue, kept off chalk white. */
  function dustOf(c, sand, grey) {
    const l = lumOf(c) || 0.2;
    const hue = c.map((v) => v / l);
    const warm = mixc(hue, [1.2, 0.97, 0.74], 0.25);
    const k = T.tone * Math.max(0.88, Math.min(1.08, 0.85 + (l - 0.15) * 0.8)) * mix(1, 0.97, grey);
    const s = lumOf(sand) || 0.5;
    return mixc(mulc(warm, k), mulc(sand, k / s), 0.12);
  }

  /** What the face struck at w answers as. */
  function matter(list, w, n, stone) {
    const roof = n[1] > 0.6;
    const v = list ? buildingAt(list, w[0], w[1], w[2], n) : null;
    if (!v) return { v: null, K: null, roof, stone: !!stone, tone: [0.26, 0.2, 0.14], paint: [0.2, 0.2, 0.2], n, floor: null, up: 4 };
    const K = skinOf(v), o = v.obj.position, l = [w[0] - o.x, w[1] - o.y, w[2] - o.z];
    // A fitting struck in front of a wall, or standing on a roof, answers as what is behind it.
    let q = cast(K, [l[0] + n[0] * 0.4, l[1] + n[1] * 0.4, l[2] + n[2] * 0.4], [-n[0], -n[1], -n[2]], 3);
    if (roof && (!q || q.f.n[1] < 0.5)) q = cast(K, [l[0], l[1] + 0.4, l[2]], [0, -1, 0], 4) || q;
    if (!q) q = cast(K, [l[0], l[1] + 0.4, l[2]], [0, -1, 0], 4);
    const is = q ? q.f.kind === 0 : roof ? K.roof : K.wall;
    const out = { v, K, roof, stone: is, tone: is && q && q.f.c ? q.f.c : K.tone, paint: !is && q && q.f.c ? q.f.c : K.paint, n, floor: null, up: 4 };
    if (roof) out.floor = w[1] - (q ? Math.max(0, q.t - 0.4) : 0);
    else {
      const f = cast(K, [l[0] + n[0] * 1.5, l[1], l[2] + n[2] * 1.5], [0, -1, 0], l[1] + 1);
      out.floor = o.y + (f ? l[1] - f.t : BASE);
      out.up = 0.8;
      for (let h = 1.5; h < 9; h += 1.5) {
        if (!cast(K, [l[0] + n[0] * 1.5, l[1] + h, l[2] + n[2] * 1.5], [-n[0], 0, -n[2]], 3)) break;
        out.up = h + 0.7;
      }
    }
    return out;
  }

  /**
   * host: { smoke, glow, guns, burst, debris (breach mesh), bits, bitMesh, bitAt(i), wind, budget, dust,
   * groundAt, sun, shown(), plain(p, n, heavy, stone), buildings()? }
   */
  function make(THREE, host, rehearsal) {
    const list = [], spare = [], chunks = [], recent = [], kept = [], keptBits = [], keptSparks = [], slots = [], soot = [];
    const wind = host.wind || { x: 0, z: 0 }, guns = host.guns, mesh = host.debris;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), Sc = new THREE.Vector3(), C = new THREE.Color();
    let cam = { x: 0, y: 0, z: 0 }, zoom = 1, clock = 0, drawn = 0, owned = false, hid = false, insetOn = false, keeping = false;
    const buildings = () => (host.buildings ? host.buildings() : (world() || {}).buildings);

    function add(kind, H, o) {
      const p = spare.pop() || { airBurst: true, airWall: true, fuel: true, aloft: true, key: 0 };
      p.kind = kind; p.H = H; p.age = 0; p.life = 1;
      p.x0 = H.x; p.y0 = H.y; p.z0 = H.z; p.vx = 0; p.vy = 0; p.vz = 0; p.k = 4; p.vt = 0;
      p.ax = 0; p.ay = 1; p.az = 0; p.w0 = 1; p.w1 = 2; p.l0 = 1.3; p.l1 = 1.1; p.grow = 5;
      p.A = 1; p.fin = 0.06; p.hold = 0.25; p.blow = 0.6; p.hot = 0; p.st0 = 0.3; p.wear0 = T.wear; p.colT = 0.8;
      p.flat = 1; p.pull = 0.6; p.front = 0; p.ox = 0; p.oy = 0; p.oz = 0; p.ground = H.g; p.wander = 0.3;
      p.seed = rand(); p.cell = Math.floor(rand() * 16); p.turn = rand() * TAU;
      p.frame = (rand() < 0.5 ? 0 : 32) + 16 + Math.floor(rand() * 10);
      p.glow = p.wear = p.streak = p.t = 0;
      p.r = p.g = p.b = p.a = 0; p.x = p.y = p.z = 0; p.L = p.W = 1; p.dx = p.dz = 0;
      Object.assign(p, o);
      list.push(p);
      return p;
    }
    function gun(kind, at, o) {
      if (guns.list.length >= GUNS) return null;
      const p = Object.assign({ kind, x: at[0], y: at[1], z: at[2], vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 0, f1: 0, pull: 1.2, cover: 0.5, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0, airWall: true }, o);
      guns.list.push(p);
      return p;
    }
    function spark(at, d, sp, life, w, g, k, plate) {
      return gun(0, at, { vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, s0: w, s1: w * 0.6, l0: rr(0.016, 0.045), l1: 1, life, gain: k * rr(0.65, 1.15),
        heat: rr(0.95, 1.25), cool: 0.65, drag: rr(1.3, 3.0), grav: 11, g, cover: 0.55, hold: 0.5, pull: 1.6, plate });
    }
    function smoke(H, at, d, sp, o) {
      const f0 = Math.floor(rand() * 64);
      const p = gun(5, at, { vx: d[0] * sp, vy: d[1] * sp, vz: d[2] * sp, ax: d[0], ay: d[1], az: d[2], s0: o.r0, s1: o.r1, l0: o.st, l1: o.st * 0.8 + 0.2, gain: o.a,
        f0, f1: f0, pull: 1.5, cover: 1, rise: o.rise, grow: o.grow, fin: o.fin || 0.08, blow: o.blow, loose: o.loose || 0, glow: o.glow || 0, front: o.front || 0,
        o: [d[0] * 0.7, d[1] * 0.6, d[2] * 0.7], c0: o.c0, c1: o.c1, drag: o.drag, life: o.life, age: -(o.wait || 0) });
      if (p) { p.H = H; soot.push(p); }
    }
    function chunk(H, at, d, sp, up, s, flat, col, wait) {
      if (chunks.length >= CHUNKS) return;
      const vx = d[0] * sp, vy = d[1] * sp + up, vz = d[2] * sp;
      const c = { H, x: at[0], y: at[1], z: at[2], vx, vy, vz, s, flat, len: rr(0.65, 1.6), col, floor: H.floor, wait: wait || 0, age: 0, life: rr(2.6, 3.6),
        rx: rand() * 6, ry: rand() * 6, rz: rand() * 6, spin: rr(4, 12) * (rand() < 0.5 ? -1 : 1), rest: false };
      c.floor = floorFor(H, c);
      chunks.push(c);
    }
    /** Where a block comes down: on the roof, on a ledge or on the ground. */
    function floorFor(H, c) {
      const fall = (c.vy + Math.sqrt(c.vy * c.vy + 26 * Math.max(0, c.y - H.floor))) / 13;
      const x = c.x + c.vx * fall, z = c.z + c.vz * fall;
      if (H.K && H.v) {
        const o = H.v.obj.position, top = Math.max(c.y, H.floor) + 0.5 - o.y;
        const q = cast(H.K, [x - o.x, top, z - o.z], [0, -1, 0], top + 1);
        if (q) return o.y + top - q.t;
      }
      const g = host.groundAt(x, z, H.g);
      return fin(g) ? Math.min(g, c.y) : H.g;
    }

    function stoneHit(H, at, dir, s, share, dist, m) {
      const n = H.n, t = H.t, b = H.b;
      const grey = host.sun ? 1 - smooth(0.42, 0.64, host.sun.x) : 0;
      const dust = mulc(dustOf(m.tone, host.dust || [0.75, 0.52, 0.32], grey), H.roof ? 1.08 : 1);
      const body = mulc(dust, 0.95), end = mulc(dust, 1.06), warm = mixc(dust, CHAR, 0.55), grit = mixc(dust, CHAR, 0.6);
      const a0 = rand() * TAU, lt = (Math.cos(a0) < 0 ? -1 : 1) * rr(0.3, 0.5), lu = H.roof ? Math.sin(a0) * 0.45 : rr(0.25, 0.45);
      const reach = T.reach * s * rr(0.9, 1.1) * (H.roof ? 0.75 : 1), life = T.life * (0.8 + 0.2 * share) * mix(0.75, 1, H.room);
      const full = Math.min(1.3, 1 / Math.sqrt(share)) * (H.roof ? 1.1 : 1);

      // A short flash, swallowed at once by the dust.
      gun(2, at(0.5), { s0: 1.5 * s, s1: 2.0 * s, l0: 0, l1: 0, life: 0.08, gain: 0.62, heat: 0.9, cool: 0.5, f0: 4 + Math.floor(rand() * 2), cover: 0.85, hold: 0.4, pull: 1.6 });
      for (let i = 0; i < 3; i++) {
        const a = a0 + i * 2.1, d = dir(1, Math.cos(a) * 0.8, Math.sin(a) * 0.7 + 0.2), L = rr(2.2, 3.4) * s;
        gun(1, at(0.4), { ax: d[0], ay: d[1], az: d[2], s0: L * 0.4, s1: L * 0.5, l0: L * 0.8, l1: L * 1.05, life: rr(0.08, 0.11), gain: 0.55, heat: 0.85, cool: 0.5, f0: Math.floor(rand() * 4), cover: 0.8, hold: 0.4, pull: 1.6 });
      }
      const f0 = (rand() < 0.5 ? 0 : 32) + rr(6, 8), fd = dir(1, lt, lu);
      gun(3, at(0.8), { vx: fd[0] * 7, vy: fd[1] * 7, vz: fd[2] * 7, drag: 7, ax: fd[0], ay: fd[1], az: fd[2], s0: 1.3 * s, s1: 2.4 * s, l0: 1.4, l1: 1.15, life: 0.2,
        f0, f1: f0 + 10, heat: 0.1, cool: 0.42, cover: 0.25, hold: 0.4, gain: 0.8, pull: 1.5 });
      for (let i = 0, k = Math.round(4 * share); i < k; i++) {
        const a = rand() * TAU;
        spark(at(0.4), dir(rr(0.4, 1), Math.cos(a), Math.sin(a) * 0.6 + 0.3), rr(10, 18), rr(0.12, 0.25), 0.045, H.floor, 0.8, n);
      }

      const part = (f, u, w, o) => {
        const x = n[0] * f + t[0] * u + b[0] * w, y = n[1] * f + t[1] * u + b[1] * w, z = n[2] * f + t[2] * u + b[2] * w;
        const l = Math.hypot(x, y, z) || 1, k = o.k || 5, p = at(0.7, u * 0.12, w * 0.12);
        return add(EARTH, H, Object.assign({ x0: p[0], y0: p[1], z0: p[2], vx: x * k, vy: y * k, vz: z * k, k, vt: -0.25,
          ax: x / l, ay: y / l, az: z / l, ox: x / l * 0.6, oy: clamp01(0.5 + w * 0.2) * 1.2 - 0.4, oz: z / l * 0.6, life, c0: body, c1: end }, o));
      };
      const W = T.body * s * Math.sqrt(full) * (H.roof ? 0.9 : 1);

      // The core, one connected body from the crater out to the head of the blast.
      for (let i = 0, k = Math.max(3, Math.round(5 * share)); i < k; i++) {
        const f = 0.15 + (0.85 * i) / (k - 1), w = 0.3 + f * 0.5;
        part(reach * f, (lt * f + rnd(w) * 0.4) * s * 1.5, (lu * f + rnd(w) * 0.4) * s * 1.5, { w0: W * 0.5, w1: W * (1.05 + f * 0.25), l0: 1.4, l1: 1.2, A: T.alpha * full,
          c0: mixc(warm, body, 0.2 + f * 0.7), c1: mixc(end, warm, 0.4 * (1 - f)), colT: 1.1, age: 0.01 - f * 0.02, fin: 0.06, hot: 0.9 * (1 - f * 0.5), hold: 0.3, vt: H.roof ? -0.2 : -0.3, k: 6 });
      }
      // Three longer throws, each filled in along its length.
      const la = Math.atan2(lu, lt), heads = [];
      for (let i = 0; i < 3; i++) {
        const a = la + [-1.5, 0.1, 1.4][i] + rnd(0.35), ca = Math.cos(a), sa = Math.sin(a), L = (i === 1 ? 4.1 : rr(2.0, 3.3)) * s * (H.roof ? 0.85 : 1);
        heads.push(dir(1, ca * 0.9, sa * 0.9 + 0.2));
        const k = share > 0.6 ? 3 : 2;
        for (let j = 1; j <= k; j++) {
          const q = j / k;
          part(reach * (0.45 + q * 0.65), ca * L * q, sa * L * q * 0.9 + 0.2, { w0: W * 0.4, w1: W * (1.0 - q * 0.25), l0: rr(1.5, 1.8), l1: 1.35, A: T.alpha * (0.9 - q * 0.3) * full,
            c0: mulc(mixc(body, warm, 0.25 * (1 - q)), 1 + sa * 0.2), c1: mulc(end, 1 + sa * 0.18), age: -q * 0.025, k: 7, hold: 0.25, st0: 0.6, wear0: T.wear + 0.1, life: life * (0.95 - q * 0.15), hot: 0.3 });
        }
        // Grit shooting out ahead of it.
        const h = heads[i], sp = reach * rr(2.6, 3.4), p = at(0.6);
        add(EARTH, H, { x0: p[0], y0: p[1], z0: p[2], vx: h[0] * sp, vy: h[1] * sp + 2, vz: h[2] * sp, k: 2.8, vt: -2, ax: h[0], ay: h[1], az: h[2], w0: 0.6 * s, w1: 1.2 * s, l0: 1.9, l1: 1.4,
          grow: 6, life: rr(0.8, 1.1), A: 1.0, fin: 0.04, hold: 0.2, c0: grit, c1: mixc(body, grit, 0.4), st0: 0.75, wear0: 0.3, ox: h[0], oy: 0.3, oz: h[2], front: 0.6, blow: 0.2 });
      }
      // A thin, ragged fringe.
      for (let i = 0, k = Math.max(2, Math.round(5 * share)); i < k; i++) {
        const a = a0 + ((i + rnd(0.4)) / k) * TAU, ca = Math.cos(a), sa = Math.sin(a), r = rr(1.8, 2.8) * s;
        part(reach * rr(0.35, 0.9), ca * r + lt, sa * r * 0.85 + lu, { w0: W * 0.5, w1: W * rr(0.95, 1.2), l0: 1.5, l1: 1.3, A: 0.55 * full, c0: end, age: -0.03, k: 5, hold: 0.15,
          st0: 0.3, wear0: 0.8, life: life * 0.85, blow: 0.9 });
      }
      // The heavy dust slumps down the wall, or rolls out over the roof.
      const drop = Math.max(0, H.y - H.floor);
      if (!H.roof && drop > 1.2) {
        for (let i = 0, k = Math.max(2, Math.round(3 * share)); i < k; i++) {
          const f = (i + 1) / k, u = rnd(1.2), p = at(1.3, u);
          add(EARTH, H, { x0: p[0], y0: p[1] - 0.5, z0: p[2], vx: n[0] * 3 * f + t[0] * u * 2, vy: -(drop - 0.5) * 2.4 * f, vz: n[2] * 3 * f + t[2] * u * 2, k: 2.4, vt: -0.1,
            ax: t[0] * 0.6, ay: -0.8, az: t[2] * 0.6, w0: W * 0.5, w1: W * 1.05, l0: 1.4, l1: 1.3, grow: 3, age: -0.15 - i * 0.08, life: life * 0.8, A: 0.6 * full, fin: 0.25, hold: 0.2,
            c0: body, c1: end, st0: 0.2, wear0: 0.7, ox: n[0] * 0.5, oy: -0.3, oz: n[2] * 0.5, blow: 0.4 });
        }
      } else if (H.roof) {
        for (let i = 0, k = Math.max(2, Math.round(4 * share)); i < k; i++) {
          const a = a0 + ((i + rnd(0.4)) / k) * TAU, ca = Math.cos(a), sa = Math.sin(a), p = at(0.6);
          const r = rr(2.2, 3.4) * s;
          add(EARTH, H, { x0: p[0], y0: p[1], z0: p[2], vx: ca * r * 3, vy: 0.8, vz: sa * r * 3, k: 3, vt: 0, ax: -sa, ay: 0.05, az: ca, w0: W * 0.5, w1: W * 1.1, l0: 1.4, l1: 1.3,
            grow: 3.5, flat: 0.75, age: -0.05, life: life * 0.7, A: 0.65 * full, fin: 0.12, hold: 0.2, c0: body, c1: end, st0: 0.15, wear0: 0.75, ox: ca * 0.5, oy: 0, oz: sa * 0.5, blow: 0.4 });
        }
      }

      // Broken blocks and chips.
      const base = m.tone, gr = lumOf(base), fresh = base.map((c) => (c * 0.8 + gr * 0.2) * 1.05);
      const big = 1 + Math.min(0.5, Math.max(0, dist - 30) / 120);
      // In a long barrage the oldest settled rubble shrinks away sooner.
      for (let i = 0; i < chunks.length - 170; i++) if (chunks[i].rest && chunks[i].life > 0.7) chunks[i].life = 0.7;
      const nb = Math.max(3, Math.round(T.blocks * s * share)), nc = Math.max(6, Math.round(T.chips * s * share));
      for (let i = 0; i < nb + nc; i++) {
        const heavy = i < nb, late = i >= nb + nc - 5, a = rand() * TAU, h = heads[i % 3];
        let d = late ? dir(1, rnd(0.6), 0) : i % 2 ? dir(rr(0.6, 1.1), Math.cos(a) * 1.3, Math.sin(a) * 0.9 + 0.35) : [h[0] + rnd(0.5), h[1] + rnd(0.4), h[2] + rnd(0.5)];
        const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
        if (dn < 0.3) d = [d[0] + n[0] * (0.3 - dn), d[1] + n[1] * (0.3 - dn), d[2] + n[2] * (0.3 - dn)];
        const dl = Math.hypot(d[0], d[1], d[2]) || 1;
        d = [d[0] / dl, d[1] / dl, d[2] / dl];
        const sp = late ? rr(0.8, 2) : heavy ? rr(10, 15) : rr(10, 17), q = rand();
        const size = (heavy ? T.block * rr(0.65, 1.15) : 0.07 + rand() * rand() * 0.2) * big * (0.8 + 0.2 * s);
        const col = mulc(q < 0.2 ? fresh : q < 0.5 ? mulc(base, 0.55) : mulc(base, 0.28), rr(0.8, 1.1));
        chunk(H, at(0.5, Math.cos(a) * 0.6, Math.sin(a) * 0.6), d, sp, late ? 0 : rr(1.5, 4.5), size, rr(0.45, 1), col, late ? rr(0.3, 1.1) : 0);
      }
      for (let i = 0, k = Math.round(8 * share); i < k; i++) {
        const h = heads[i % 3], a = rand() * TAU, d = i % 2 ? h : dir(0.8, Math.cos(a), Math.sin(a) * 0.7 + 0.3), sp = rr(9, 16), p = at(0.6);
        const w = rr(0.04, 0.08) * big, c = mulc(i % 3 ? mixc(grit, body, 0.4) : end, rr(0.75, 1.1));
        add(CLOD, H, { x0: p[0], y0: p[1], z0: p[2], vx: (d[0] + rnd(0.3)) * sp, vy: (d[1] + rnd(0.2)) * sp + 2, vz: (d[2] + rnd(0.3)) * sp, k: 0.3, vt: -12 / 0.3, w0: w, w1: w,
          life: rr(0.5, 1.1), A: 0.85, fin: 0.04, c0: c, c1: c, blow: 0, front: 3, wander: 0 });
      }
    }

    function steelHit(H, at, dir, s, share, dist, m) {
      const n = H.n, a0 = rand() * TAU, pull = 1.8;
      gun(2, at(0.5), { s0: 1.7 * s, s1: 2.3 * s, l0: 0, l1: 0, life: 0.08, gain: T.flash, heat: 0.85, cool: 0.5, f0: 4 + Math.floor(rand() * 2), cover: 0.8, pull, hold: 0.45 });
      if (share > 0.6) gun(4, at(0.8), { s0: 4.5 * s, s1: 3.6 * s, life: 0.1, gain: 0.08, pull, hold: 0 });
      for (let i = 0, k = 3 + Math.floor(rand() * 2); i < k; i++) {
        const a = a0 + (i / k) * TAU + rnd(0.6), d = dir(rr(0.5, 1.1), Math.cos(a), Math.sin(a) * 0.8 + 0.3), L = rr(2.2, 4.0) * s;
        gun(1, at(0.35), { ax: d[0], ay: d[1], az: d[2], s0: L * 0.28, s1: L * 0.34, l0: L * 0.8, l1: L * 1.05, life: rr(0.08, 0.12), gain: T.flash, heat: 0.85, cool: 0.5,
          f0: Math.floor(rand() * 4), cover: 0.75, pull, hold: 0.45 });
      }
      const F = rand() < 0.5 ? 0 : 32;
      for (let i = 0; i < 2; i++) {
        const a = a0 + i * 2.8, d = dir(1, Math.cos(a) * 0.8, Math.sin(a) * 0.6 + 0.3), sp = rr(6, 10) * s, f0 = (i ? 32 - F : F) + rr(6, 8);
        gun(3, at(0.9, Math.cos(a) * 0.3, Math.sin(a) * 0.3), { vx: d[0] * sp, vy: d[1] * sp + 1, vz: d[2] * sp, drag: 7, ax: d[0], ay: d[1], az: d[2], s0: 0.9 * s, s1: rr(1.3, 1.7) * s,
          l0: 1.6, l1: 1.3, life: rr(0.14, 0.19), gain: 0.55, f0, f1: f0 + 10, heat: 0.08, cool: 0.42, cover: 0.25, pull, hold: 0.5 });
      }
      // Fine sparks glance off the sheet, bunched in a few uneven fans.
      const fans = [0, 1, 2].map((i) => a0 + i * 2.1 + rnd(0.6)), w0 = T.spark * (0.8 + 0.25 * s), far = 1 + 0.4 * smooth(30, 80, dist);
      for (let i = 0, k = Math.max(8, Math.round(T.sparks * s * share)); i < k; i++) {
        const a = i % 4 ? fans[i % 3] + rnd(0.5) : rand() * TAU, slow = i % 3 === 0;
        const d = dir(rr(0.2, 1.1), Math.cos(a), Math.sin(a) * 0.85 + (H.roof ? 0 : 0.4));
        spark(at(0.8, Math.cos(a) * 0.4, Math.sin(a) * 0.4), d, (slow ? rr(6, 11.5) : rr(13, 34)) * (0.7 + 0.3 * s), slow ? rr(0.6, 1.1) : rr(0.2, 0.6), w0 * rr(0.7, 1.3), H.floor, 1.05 * far, n);
      }
      // Soot thrown off the plate, rising up it.
      const z0 = T.sootR * s * Math.min(1.15, 1 / Math.sqrt(share)), thin = T.soot * H.room, life = T.sootLife * mix(0.8, 1, H.room), lean = rnd(0.4);
      for (let i = 0, k = Math.max(2, Math.round(3 * share)); i < k; i++) {
        const d = dir(1, lean + rnd(0.3), rr(0.2, 0.7)), p = at(1.1 + i * 0.4);
        smoke(H, p, d, 4 + i * 3, { st: rr(1.4, 1.7), drag: 4, rise: rr(2, 3), life: life * rr(0.9, 1.1), r0: z0 * 0.5, r1: z0 * rr(0.9, 1.1), grow: 7, a: thin,
          c0: mulc(SOOT0, rr(0.9, 1.2)), c1: SOOT1, wait: 0.02 + i * 0.02, blow: 0.8, glow: 0.25, front: 1.2, loose: 0.3 });
      }
      for (let i = 0, k = Math.max(3, Math.round(6 * share)); i < k; i++) {
        const a = fans[i % 3] + rnd(0.4), d = dir(rr(0.7, 1.1), Math.cos(a) * 0.9 + lean, H.roof ? Math.sin(a) * 0.9 : rr(0, 1.1));
        smoke(H, at(1.2), d, rr(7, 14) * s, { st: rr(1.5, 2.1), drag: 3.6, rise: rr(2, 3.5), life: life * rr(0.7, 1.0), r0: z0 * 0.4, r1: z0 * rr(0.75, 1.0), grow: 6, a: thin * rr(0.7, 0.9),
          c0: mixc(SOOT0, SOOT1, rr(0.1, 0.4)), c1: mulc(SOOT1, 1.15), wait: 0.04 + rand() * 0.07, blow: 1, glow: 0.15, front: 0.5, loose: 0.5 });
      }
      for (let i = 0, k = Math.max(1, Math.round(3 * share)); i < k; i++) {
        const d = dir(1, rnd(0.8), rr(0.4, 1.2));
        smoke(H, at(1.5), d, rr(3, 6), { st: rr(1.6, 2.1), drag: 1.8, rise: rr(1.2, 2), life: life * 1.2, r0: z0 * 0.6, r1: z0 * rr(1.0, 1.3), grow: 2.5, a: thin * 0.55,
          c0: SOOT1, c1: mulc(SOOT1, 1.3), fin: 0.3, wait: 0.15 + rand() * 0.2, blow: 1.3, loose: 0.7 });
      }
      const gr = lumOf(m.paint), dull = m.paint.map((c) => (c * 0.5 + gr * 0.5) * 0.7), big = 1 + Math.min(0.5, Math.max(0, dist - 30) / 120);
      for (let i = 0, k = Math.round(7 * s * share); i < k; i++) {
        const a = rand() * TAU, d = dir(rr(0.5, 1.1), Math.cos(a), Math.sin(a) * 0.8 + 0.3);
        chunk(H, at(0.4), d, rr(5, 11), 2, rr(0.12, 0.25) * big, 0.15, mulc(i % 2 ? dull : [0.06, 0.055, 0.05], rr(0.7, 1.2)), 0);
      }
    }

    function throwHit(p, n, heavy, stone, eye) {
      if (!fin(p.x + p.y + p.z + n.x + n.y + n.z)) return false;
      const nl = Math.hypot(n.x, n.y, n.z);
      if (nl < 1e-3) return false;
      const busy = list.length + (host.burst ? host.burst.list.length : 0);
      if (list.length > MAX - 40 || busy > 700 || guns.list.length > GUNS - 90) { stats.refused++; return false; }
      cam = eye || cam;
      const N = [n.x / nl, n.y / nl, n.z / nl], w = [p.x - N[0] * 0.6, p.y - N[1] * 0.6, p.z - N[2] * 0.6];
      const m = matter(buildings(), w, N, stone);
      const tl = Math.hypot(N[0], N[2]), t = tl > 0.2 ? [-N[2] / tl, 0, N[0] / tl] : [1, 0, 0];
      let b = [t[1] * N[2] - t[2] * N[1], t[2] * N[0] - t[0] * N[2], t[0] * N[1] - t[1] * N[0]];
      const bl = Math.hypot(b[0], b[1], b[2]) || 1;
      b = [b[0] / bl, b[1] / bl, b[2] / bl];
      const at = (f, u = 0, v = 0) => [w[0] + N[0] * f + t[0] * u + b[0] * v, w[1] + N[1] * f + b[1] * v, w[2] + N[2] * f + t[2] * u + b[2] * v];
      const dir = (f, u, v) => { const x = N[0] * f + t[0] * u + b[0] * v, y = N[1] * f + b[1] * v, z = N[2] * f + t[2] * u + b[2] * v, l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
      const g = host.groundAt(p.x, p.z, p.y - 3), ground = fin(g) ? g : p.y - 3;
      const floor = m.floor == null ? (m.roof ? w[1] : Math.min(w[1], ground)) : Math.min(w[1], Math.max(m.floor, ground));
      let near = 0;
      for (let i = recent.length - 1; i >= 0; i--) {
        const o = recent[i], age = clock - o.at;
        if (age > 3) { recent.splice(i, 1); continue; }
        near += (1 - smooth(5, 15, Math.hypot(o.x - w[0], o.z - w[2]))) * (1 - smooth(1.5, 3, age));
      }
      recent.push({ x: w[0], z: w[2], at: clock });
      const dist = Math.hypot(w[0] - cam.x, w[1] - cam.y, w[2] - cam.z) / zoom, bud = host.budget ? host.budget() : 1;
      const room = 1 / (1 + 0.3 * Math.max(0, near - 1.2));
      const share = Math.max(0.4, mix(1, 0.45, smooth(80, 300, busy)) * mix(1, 0.6, smooth(120, 300, dist)) * (0.65 + 0.35 * bud) * (0.6 + 0.4 * room) * (chunks.length > 160 ? 0.7 : 1));
      const s = (heavy ? 1.3 : 1) * (1 + Math.min(0.3, Math.max(0, dist - 45) / 220));
      const H = { x: w[0], y: w[1], z: w[2], n: N, t, b, roof: m.roof, stone: m.stone, floor, g: floor - 0.3, ground, top: w[1] + m.up, room, v: m.v, K: m.K, gone: false };
      if (m.stone) stoneHit(H, at, dir, s, share, dist, m); else steelHit(H, at, dir, s, share, dist, m);
      if (!rehearsal) { stats[m.stone ? 'stone' : 'steel']++; if (m.roof) stats.roofs++; }
      return true;
    }

    /** The plain sparks stay where they were, unseen from the ornithopter, so that the inset draws them exactly as before. */
    let sparkGeo = null;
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
        if (!keptSparks.length) return update.call(this, dt);
        for (const q of keptSparks) { q.wallA = q.a; q.a = -q.a; }
        let out;
        try { out = update.call(this, dt); } finally { for (const q of keptSparks) q.a = q.wallA; }
        let k = 0;
        for (const q of keptSparks) if (q.age < q.life) keptSparks[k++] = q;
        keptSparks.length = k;
        const a = sparkGeo.attributes.iCol.array;
        for (let i = 0; i < sparkGeo.instanceCount; i++) if (a[i * 4 + 3] < 0) { slots.push(i, -a[i * 4 + 3]); a[i * 4 + 3] = 0; }
        return out;
      };
      return true;
    }

    /** The plain hit, kept for the inset. */
    function keep(p, n, heavy, stone) {
      const puffs = host.smoke.list, n0 = puffs.length, bits = host.bits, tail = bits.length ? bits[bits.length - 1] : null;
      const spawn = host.glow.spawn, inPlace = holdSparks();
      host.glow.spawn = function (q) {
        if (inPlace && !q.lane && q.ember == null && q.a > 0) keptSparks.push(q);
        else { q.lane = 1; kept.push(q); }
        return spawn.call(this, q);
      };
      keeping = true;
      try { host.plain(p, n, heavy, stone); } finally { host.glow.spawn = spawn; keeping = false; }
      for (let i = n0; i < puffs.length; i++) { puffs[i].lane = 1; kept.push(puffs[i]); }
      for (let i = bits.length - 1; i >= 0 && bits[i] !== tail; i--) { bits[i].airWall = true; keptBits.push(bits[i]); }
      guns.used = true;
    }

    function hit(p, n, heavy, stone, eye) {
      if (keeping || !api.on() || !host.shown()) return false;
      try {
        if (!throwHit(p, n, heavy, stone, eye)) return false;
      } catch (e) { drop(e); return false; }
      keep(p, n, heavy, stone);
      return true;
    }

    function strip() {
      const out = host.smoke.flames;
      let k = 0;
      for (let i = 0; i < out.length; i++) {
        const f = out[i];
        if (f.airWall || (f.src && f.src.airWall)) continue;
        out[k++] = f;
      }
      out.length = k;
      k = 0;
      for (let i = 0; i < guns.list.length; i++) if (!guns.list[i].airWall) guns.list[k++] = guns.list[i];
      guns.list.length = k;
      while (list.length) spare.push(list.pop());
      chunks.length = recent.length = soot.length = 0;
      drawn = 0;
      if (owned) { mesh.count = 0; mesh.visible = true; owned = false; }
      hid = false;
    }
    function showBits(on) {
      if (!keptBits.length || !host.bitAt) return;
      for (let i = 0; i < host.bits.length; i++) if (host.bits[i].airWall) host.bitAt(i, on);
      host.bitMesh.instanceMatrix.needsUpdate = true;
    }
    /** Back to the plain hits. */
    function restore() {
      const had = guns.list.length;
      strip();
      if (guns.list.length !== had && guns.update && host.shown()) guns.update(0, cam);
      for (const q of kept) if (q.lane === 1) q.lane = 0;
      showSparks(true);
      showBits(true);
      for (const b of keptBits) b.airWall = false;
      kept.length = keptBits.length = keptSparks.length = slots.length = 0;
      insetOn = false;
    }
    function clear() {
      strip();
      kept.length = keptBits.length = keptSparks.length = slots.length = 0;
      insetOn = false;
    }

    /** Keeps soot outside the face it came from. */
    function holdSoot() {
      let k = 0;
      for (let i = 0; i < soot.length; i++) {
        const p = soot[i];
        if (p.age >= p.life) continue;
        soot[k++] = p;
        const H = p.H;
        if (!H.roof && p.y > H.top + 1) continue;
        const want = 0.6 + p.s1 * 0.35, d = (p.x - H.x) * H.n[0] + (p.y - H.y) * H.n[1] + (p.z - H.z) * H.n[2];
        if (d < want) { const e = want - d; p.x += H.n[0] * e; p.y += H.n[1] * e; p.z += H.n[2] * e; }
        if (p.gs && p.gs.src === p) { p.gs.ground = H.g; p.gs.pull = 1.2 + p.s1 * 0.5; }
      }
      soot.length = k;
    }

    function step(dt, eye) {
      cam = eye || cam; clock += dt;
      const W = rehearsal ? null : world(), e = W && W.camera && W.camera.projectionMatrix && W.camera.projectionMatrix.elements;
      zoom = e ? Math.max(1, e[5] / LENS) : 1;
      const out = host.smoke.flames;
      if (host.tex) host.tex();
      let n = 0;
      drawn = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i], H = p.H;
        p.age += dt;
        if (p.age >= p.life) { spare.push(p); continue; }
        if (p.age <= 0) { list[n++] = p; continue; }
        const age = p.age, t = age / p.life;
        const bl = p.blow * T.blow * (0.2 + 0.8 * smooth(0.1, 1.4, age)) * dt;
        p.dx += wind.x * bl; p.dz += wind.z * bl;
        const e1 = p.wander * smooth(0.3, 2, age), ph = p.seed * 40 + age * 0.8;
        p.x = p.x0 + along(p.vx, p.k, age) + p.dx + Math.sin(ph) * e1;
        p.y = p.y0 + along(p.vy - p.vt, p.k, age) + p.vt * age;
        p.z = p.z0 + along(p.vz, p.k, age) + p.dz + Math.cos(ph * 1.3) * e1;
        if (p.kind === CLOD && age > 0.1 && p.y < H.floor) { spare.push(p); continue; }
        list[n++] = p;
        const gr = 0.75 * (1 - Math.exp(-age * p.grow)) + 0.25 * t;
        p.W = mix(p.w0, p.w1, gr);
        const ct = smooth(0, p.colT, age);
        p.r = mix(p.c0[0], p.c1[0], ct); p.g = mix(p.c0[1], p.c1[1], ct); p.b = mix(p.c0[2], p.c1[2], ct);
        p.t = t;
        if (p.kind === CLOD) {
          const ex = Math.exp(-p.k * age), vx = p.vx * ex, vy = (p.vy - p.vt) * ex + p.vt, vz = p.vz * ex, sp = Math.hypot(vx, vy, vz) || 1;
          p.ax = vx / sp; p.ay = vy / sp; p.az = vz / sp;
          p.L = p.W * (1.1 + p.seed) + Math.min(0.15, sp * 0.008);
          p.a = p.A * smooth(0, p.fin, age) * smooth(0, 0.6, p.y - H.floor) * smooth(0, 0.25, p.life - age);
          p.pull = 0.5;
        } else {
          if (p.y < p.ground + 0.4) p.y = p.ground + 0.4;
          p.L = p.W * mix(p.l0, p.l1, smooth(0.15, 1.6, age));
          // Outside the face, and lifted toward the eye so that it never cuts into it.
          let d = (p.x - H.x) * H.n[0] + (p.y - H.y) * H.n[1] + (p.z - H.z) * H.n[2];
          const want = 0.5 + p.W * 0.4, held = H.roof ? 1 : 1 - smooth(H.top, H.top + 2, p.y);
          if (d < want) {
            const e2 = (want - d) * held;
            p.x += H.n[0] * e2; p.y += H.n[1] * e2; p.z += H.n[2] * e2;
            d += e2;
          }
          const cx = cam.x - p.x, cy = cam.y - p.y, cz = cam.z - p.z, cl = Math.hypot(cx, cy, cz) || 1;
          const facing = (cx * H.n[0] + cy * H.n[1] + cz * H.n[2]) / cl;
          const need = Math.max(0, p.L * 0.9 - d) / Math.max(0.35, facing);
          p.pull = 0.6 + Math.min(need, 4) * smooth(0, 0.3, facing) * held;
          p.a = Math.min(3, p.A * smooth(0, p.fin, age) * (1 - smooth(p.hold, 1, t)) * (1 - 0.25 * t)) * mix(1, H.room, 0.4 + 0.6 * smooth(0.1, 0.8, age));
          p.wear = clamp01(p.wear0 + (0.9 - p.wear0) * smooth(0.2, 2.6, age));
          p.streak = p.st0 * (1 - 0.7 * smooth(0.2, 1.4, age));
          p.glow = p.hot * 0.7 * Math.pow(clamp01(1 - age / 0.2), 1.5);
        }
        if (!fin(p.x + p.y + p.z + p.a + p.L)) throw new Error('airwallhit: bad card');
        if (p.a < 0.006) continue;
        const k = Math.max(0.1, Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) - p.front);
        p.key = k * k;
        out.push(p); drawn++;
      }
      list.length = n;

      n = 0;
      let m = 0;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i], H = c.H;
        if (c.wait > 0) { c.wait -= dt; chunks[n++] = c; continue; }
        c.age += dt;
        if ((c.life -= dt) <= 0) continue;
        chunks[n++] = c;
        if (!H.gone && H.v && H.v.worn && H.v.worn.b && H.v.worn.b.hp <= 0) H.gone = true;
        if (H.gone && c.floor > H.ground) { c.floor = H.ground; if (c.rest) { c.rest = false; c.vx = c.vy = c.vz = 0; } }
        if (!c.rest) {
          c.vy -= 13 * dt;
          c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
          c.rx += c.spin * dt; c.rz += c.spin * 0.6 * dt;
          const low = c.floor + c.s * 0.3 * c.flat;
          if (c.y < low && c.vy < 0) {
            c.y = low;
            c.vy *= -0.28; c.vx *= 0.45; c.vz *= 0.45; c.spin *= 0.5;
            if (c.vy < 1.3) { c.rest = true; c.rx = rnd(0.25); c.rz = rnd(0.25); }
          }
        }
        const s = c.s * smooth(0, 0.06, c.age) * smooth(0, 0.7, c.life);
        Q.setFromEuler(E.set(c.rx, c.ry, c.rz));
        mesh.setMatrixAt(m, M.compose(P.set(c.x, c.y, c.z), Q, Sc.set(s * c.len, s * c.flat, s)));
        mesh.setColorAt(m++, C.setRGB(c.col[0], c.col[1], c.col[2]));
      }
      chunks.length = n;
      if (m || owned) {
        mesh.count = m;
        if (m) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
        owned = m > 0;
      }
      if (kept.length > 200) {
        let k = 0;
        for (const q of kept) if (q.age < q.life) kept[k++] = q;
        kept.length = k;
        k = 0;
        for (const q of keptBits) if (q.life > 0) keptBits[k++] = q;
        keptBits.length = k;
      }
      if (!rehearsal) { stats.cards = Math.max(stats.cards, drawn); stats.blocks = Math.max(stats.blocks, m); }
    }

    function update(dt, eye) {
      if (!list.length && !chunks.length && !kept.length && !keptSparks.length && !soot.length && !owned) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        holdSoot();
        step(dt, eye);
      } catch (e) { drop(e); }
    }
    /** Before the gunfire moves. */
    function before() {
      if (!soot.length) return;
      try {
        if (!api.on() || !host.shown()) { restore(); return; }
        holdSoot();
      } catch (e) { drop(e); }
    }
    function inset(on) {
      if (on) {
        if (owned) { mesh.visible = false; hid = true; }
        if (keptBits.length || slots.length) { showBits(true); showSparks(true); insetOn = true; }
      } else {
        if (hid) { mesh.visible = true; hid = false; }
        if (insetOn) { showBits(false); showSparks(false); insetOn = false; }
      }
    }
    return { hit, update, before, inset, restore, clear, throwHit, step, holdSoot, list, chunks, soot, kept, keptSparks, host,
      get busy() { return list.length + chunks.length + soot.length > 0; }, get drawn() { return drawn; } };
  }

  function drop(err) {
    api.failed = true;
    if (err) api.error = String((err && err.message) || err);
    for (const s of live) try { s.restore(); } catch (e) { /* the plain hits go on */ }
  }

  function create(THREE, host) {
    try {
      if (!D.FPAirBurst || !D.FPAirGuns || !host || !host.guns || !host.debris || !host.smoke) return null;
      const sys = make(THREE, host, false);
      live.add(sys);
      last = sys;
      return sys;
    } catch (e) { drop(e); return null; }
  }

  /** Ahead of takeoff: rehearses a hit on each material and names the meshes that draw it. */
  function prepare(group, THREE) {
    if (!api.on() || !D.FPAirBurst || !D.FPAirGuns) return [];
    const keep = dice;
    try {
      const T3 = THREE || (last && last.T3) || (world() && world().THREE) || global.THREE;
      if (!T3) return [];
      if (!stats.prepared) rehearse(T3);
      const kids = (group && group.children) || [];
      const out = kids.filter((o) => o.material && o.material.uniforms && o.material.uniforms.wisps && o.geometry && o.geometry.attributes.iE).slice(0, 1);
      const blocks = group && group.parent && group.parent.children.find((o) => o.name === 'breach-debris');
      if (blocks) out.push(blocks);
      stats.prepared++;
      stats.meshes = out.length;
      return out;
    } catch (e) { drop(e); return []; } finally { dice = keep; }
  }
  function rehearse(T3) {
      const debris = { count: 0, visible: true, setMatrixAt() {}, setColorAt() {}, instanceMatrix: {}, instanceColor: {} };
      const sys = make(T3, { smoke: { list: [], flames: [] }, guns: { list: [] }, debris, bits: [], shown: () => true, groundAt: () => 0, buildings: () => null }, true);
      const eye = { x: 0, y: 20, z: 30 };
      sys.throwHit({ x: 0, y: 5, z: 0.6 }, { x: 0, y: 0, z: 1 }, false, true, eye);
      sys.throwHit({ x: 9, y: 5, z: 0.6 }, { x: 0, y: 0, z: 1 }, true, false, eye);
      sys.throwHit({ x: 0, y: 8, z: 0 }, { x: 0, y: 1, z: 0 }, false, true, eye);
      for (let i = 0; i < 6; i++) { sys.host.smoke.flames.length = 0; sys.holdSoot(); sys.step(0.05, eye); }
      const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iCol: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };
      if (!sys.host.smoke.flames.length || !debris.count) throw new Error('airwallhit: rehearsal drew nothing');
      D.FPAirBurst.put(sys.host.smoke.flames[0], 0, A);
  }

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airwallhit') === '0'; } catch (e) { off = false; }
  const api = {
    T, create, prepare, drop, matter, dustOf, failed: false, error: '', stats,
    get off() { return off; },
    set off(v) {
      off = !!v;
      if (off) for (const s of live) try { s.restore(); } catch (e) { drop(e); }
    },
    on: () => !off && !api.failed,
    reseed(n) { dice = (Math.abs(n | 0) % 2147483646) || 9244; },
    sys: () => last,
  };
  D.AirWallHit = api;
})(typeof window !== 'undefined' ? window : globalThis);
