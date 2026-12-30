/* global Dune2 */
/**
 * Shells bursting on buildings and fire inside them, seen from the tank.
 * Concrete gives off a short flash swallowed by a fan of pulverized masonry,
 * sprays of grit and broken blocks that fall and bounce at its foot. Sheet steel
 * answers with a hard flash, a shower of sparks, fire rolling out of the tear and
 * dark soot. A burning building vents through its breaches and the windows blown
 * out beside them: flame licks up the wall from the top of each opening and soot
 * rolls out after it. Everything is drawn through the pools of js/fp/effects.js,
 * which keeps the older effects for the other views. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  // Its own dice, so that everything else in the effects falls as before.
  let dice = 9125;
  const rand = () => ((dice = (dice * 16807) % 2147483647) / 2147483647);
  const rnd = (a) => (rand() - 0.5) * 2 * a;
  const rr = (a, b) => a + rand() * (b - a);
  const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const fin = (v) => Number.isFinite(v);
  const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const mulc = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const surge = (t, ph) => 0.5 + 0.26 * Math.sin(t * 0.83 + ph) + 0.16 * Math.sin(t * 1.97 + ph * 2.3) + 0.08 * Math.sin(t * 4.3 + ph * 5.1);

  const SOOT = [0.035, 0.031, 0.028], SOOT2 = [0.17, 0.165, 0.16], CHAR = [0.07, 0.062, 0.056];
  const FUME = [0.085, 0.08, 0.075], FUME2 = [0.27, 0.26, 0.25];
  const CEMENT = [0.66, 0.6, 0.52], CEMENT2 = [0.46, 0.41, 0.355];
  const BASE = 0.8; // top of a building's foundation
  const CHUNKS = 240, LOBES = 320, MOST = 3;
  const FROM = [0.5, 0.58, 0.68]; // damage at which each breach of a building catches

  /** The hash of js/fp/scars.js, to know which lesser wounds js/fp/spall.js has broken open. */
  function wh(x, y) {
    const f = Math.fround, fr = (v) => f(v - Math.floor(v));
    let a = fr(f(x * f(0.1031))), b = fr(f(y * f(0.1031))), c = a;
    const d = f(f(f(a * f(b + f(33.33))) + f(b * f(c + f(33.33)))) + f(c * f(a + f(33.33))));
    a = f(a + d); b = f(b + d); c = f(c + d);
    return fr(f(f(a + b) * c));
  }
  const opensAt = (s) => (s.type === 2 ? 0 : 0.42 + 0.6 * wh(s.seed % 97, 17) + 0.15);

  // ---------- the building ----------

  /** First solid surface of a shape along a ray, as a distance or -1. */
  function cast(S, ox, oy, oz, dx, dy, dz, far) {
    let best = far, hit = null;
    for (const f of S.faces) {
      const n = f.n, dn = n[0] * dx + n[1] * dy + n[2] * dz;
      if (dn > -1e-4) continue;
      const t = f.t, ax = t[0], ay = t[1], az = t[2];
      const d = ((ax - ox) * n[0] + (ay - oy) * n[1] + (az - oz) * n[2]) / dn;
      if (d < 0 || d >= best) continue;
      const px = ox + dx * d - ax, py = oy + dy * d - ay, pz = oz + dz * d - az;
      const ux = t[3] - ax, uy = t[4] - ay, uz = t[5] - az, vx = t[6] - ax, vy = t[7] - ay, vz = t[8] - az;
      const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
      const wu = px * ux + py * uy + pz * uz, wv = px * vx + py * vy + pz * vz, den = uv * uv - uu * vv;
      const s = (uv * wv - vv * wu) / den, q = (uv * wu - uu * wv) / den;
      if (s < -1e-3 || q < -1e-3 || s + q > 1.001) continue;
      best = d; hit = f;
    }
    return hit ? { t: best, kind: hit.kind } : null;
  }

  const known = new WeakMap();
  /** What a model is made of, and its windows. */
  function stuffOf(v) {
    const S = v.worn.shape, body = v.obj.children && v.obj.children.find((c) => c.name === 'body');
    let K = known.get(S);
    const dressed = !!(v.dress && v.dress.on);
    if (K && (K.dressed || !dressed)) return K;
    let a0 = 0, a1 = 0;
    for (const f of S.faces) if (Math.abs(f.n[1]) < 0.6) { if (f.kind === 0) a0 += f.area; else a1 += f.area; }
    const panes = [];
    for (const o of (body && body.children) || []) {
      const m = o.material, g = o.geometry && o.geometry.attributes;
      if (!m || !g || !g.position || !g.bAux || m.userData.kind != null) continue;
      const P = g.position.array, A = g.bAux.array;
      for (let i = 0; i + 8 < P.length && panes.length < 60; i += 9) {
        const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2];
        const vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz);
        if (l < 0.25) continue;
        nx /= l; ny /= l; nz /= l;
        if (Math.abs(ny) > 0.3 || A[(i / 3) * 4 + 2] <= 0) continue;
        const y0 = Math.min(P[i + 1], P[i + 4], P[i + 7]), y1 = Math.max(P[i + 1], P[i + 4], P[i + 7]);
        const x0 = Math.min(P[i], P[i + 3], P[i + 6]), x1 = Math.max(P[i], P[i + 3], P[i + 6]);
        const z0 = Math.min(P[i + 2], P[i + 5], P[i + 8]), z1 = Math.max(P[i + 2], P[i + 5], P[i + 8]);
        const w = Math.hypot(x1 - x0, z1 - z0), h = y1 - y0, c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
        if (w < 0.6 || h < 0.45 || c[1] < 2) continue;
        if (panes.some((q) => Math.hypot(q.p[0] - c[0], q.p[1] - c[1], q.p[2] - c[2]) < 0.3)) continue;
        panes.push({ p: c, n: [nx, 0, nz], w, h });
      }
    }
    K = { stone: a0 >= a1, panes, dressed };
    known.set(S, K);
    return K;
  }

  /** How far the wall runs on above a point on it. */
  function wallAbove(S, p, nx, nz) {
    let up = 0.8;
    for (let h = 1.5; h < 9; h += 1.5) {
      const q = cast(S, p[0] + nx * 1.5, p[1] + h, p[2] + nz * 1.5, -nx, 0, -nz, 3);
      if (!q) break;
      up = h + 0.7;
    }
    return up;
  }

  /** A broken block: one flat cast face and rough fractured sides. */
  function blockGeo(THREE) {
    const n = 6, top = [], mid = [], bot = [], out = [];
    const R = [1, 0.78, 1.05, 0.7, 0.95, 0.82], A = [0, 1.0, 2.2, 3.0, 4.3, 5.2];
    for (let i = 0; i < n; i++) {
      const c = Math.cos(A[i]) * R[i], s = Math.sin(A[i]) * R[i];
      top.push([c * 0.85, 0.5, s * 0.85]);
      mid.push([c * 1.08, 0.15 - (i % 3) * 0.15, s * 1.08]);
      bot.push([c * 0.6, -0.5 + (i % 2) * 0.15, s * 0.6]);
    }
    const tri = (a, b, c) => out.push(...a, ...b, ...c);
    for (let i = 1; i < n - 1; i++) { tri(top[0], top[i + 1], top[i]); tri(bot[0], bot[i], bot[i + 1]); }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(top[i], top[j], mid[j]); tri(top[i], mid[j], mid[i]);
      tri(mid[i], mid[j], bot[j]); tri(mid[i], bot[j], bot[i]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    g.computeVertexNormals();
    return g;
  }

  function flame(o) {
    return Object.assign({ fuel: true, x: 0, y: 0, z: 0, w: 1, h: 1, f: 0, mode: 0, lx: 0, lz: 0, tilt: 0, flip: rand() < 0.5 ? -1 : 1, heat: 1, cover: 0.8, seed: rand(), a: 1, pull: 0.6, vf: 0, age: 0, glow: 0, soot: 0.5, veil: 0.6, fray: 0, bias: 0, key: 0 }, o);
  }

  /**
   * host: { cloud(x, y, z, o), budget, groundAt, dust(x, z), wind, gun (list of D.FPGunfire),
   * flames (list drawn by D.FPFuelFire), material for debris }.
   */
  function create(THREE, scene, host) {
    const W = host.wind;
    const seen = new Set();
    const fires = new Map();
    const lobes = [], chunks = [], held = [], motes = [];
    let clock = 0, cam = { x: 0, y: 0, z: 0 };
    const count = (n) => Math.max(1, Math.round(n * host.budget()));

    const mesh = new THREE.InstancedMesh(blockGeo(THREE), host.material, CHUNKS);
    mesh.name = 'breach-debris';
    mesh.frustumCulled = false;
    mesh.count = 0;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), Sc = new THREE.Vector3(), C = new THREE.Color();
    mesh.setColorAt(0, C.setRGB(1, 1, 1));
    scene.add(mesh);

    const cloud = (x, y, z, o) => host.cloud(x, y, z, o);
    /** Smoke that must stay outside the wall it came from. */
    const keep = (p, x, z, nx, nz, top, off) => { if (p && p.lane === 2 && held.length < 500) held.push({ p, x, z, nx, nz, top, off }); return p; };

    /**
     * One part of a cloud of masonry dust. Its puffs overlap, move and thin together,
     * and are held young in the pool so that they never fray into separate strands.
     * `to` is where the blast carries it, `drift` where it goes on afterwards.
     */
    function mote(from, to, drift, o) {
      if (motes.length > 300) return;
      const col = o.c0.slice();
      const p = cloud(from[0], from[1], from[2], { life: 40, s0: o.s0, s1: o.s0, a: 0, c0: col, c1: col, o: o.o, fin: 0.001, spin: 0.35, blow: 0, solid: true, gain: 0.25, wide: o.wide || 1.1, tall: o.tall || 1, g: o.g, earth: o.earth || null });
      if (!p || p.lane !== 2) return;
      p.back = 0.35;
      motes.push({ p, x: from[0], y: from[1], z: from[2], to, drift, t: -(o.wait || 0), rate: o.rate || 5, life: o.life, hold: o.hold || 0.3, fin: o.fin || 0.06, s0: o.s0, s1: o.s1, a: o.a, c0: o.c0, c1: o.c1, col, swell: o.swell || 0.4, age0: o.earth ? 0 : 3 });
    }

    // Flashes and sparks ride in D.FPGunfire's list.
    const gun = (kind, x, y, z, o) => {
      if (!host.gun || host.gun.length > 1300) return;
      host.gun.push(Object.assign({ kind, x, y, z, vx: 0, vy: 0, vz: 0, ax: 1, ay: 0, az: 0, s0: 1, s1: 1, l0: 1, l1: 1, age: 0, life: 0.1, gain: 1, heat: 1, cool: 0.5,
        f0: 4, f1: 4, pull: 0, cover: 0.5, drag: 0, grav: 0, g: -1e9, seed: rand(), hold: 0.4, key: 0 }, o));
    };
    const spark = (x, y, z, vx, vy, vz, life, w, g, k) => gun(0, x, y, z, { vx, vy, vz, s0: w, s1: w * 0.6, l0: rr(0.03, 0.05), life, gain: k * rr(0.7, 1.2), heat: rr(1.05, 1.35), cool: 0.75, drag: rr(1.2, 3), grav: 11, g, cover: 0.45, hold: 0.5 });

    function chunk(x, y, z, vx, vy, vz, s, flat, col, floor, wait, trail) {
      if (chunks.length >= CHUNKS) return;
      chunks.push({ x, y, z, vx, vy, vz, s, flat, len: rr(0.7, 1.3), col, floor, wait: wait || 0, life: rr(2.8, 4), rx: rand() * 6, ry: rand() * 6, rz: rand() * 6, spin: rr(5, 13) * (rand() < 0.5 ? -1 : 1), rest: false, trail: trail || null, acc: 0 });
    }

    function buildingAt(x, z) {
      let best = null, bd = 1e9;
      for (const v of seen) {
        const o = v.obj.position, b = v.worn.b, T = D.FPFrame ? D.FPFrame.TILE : 10;
        if (!b) continue;
        const dx = Math.abs(x - o.x) - (b.tileW * T) / 2, dz = Math.abs(z - o.z) - (b.tileH * T) / 2;
        if (dx > 1.5 || dz > 1.5) continue;
        const d = Math.max(dx, dz);
        if (d < bd) (bd = d), (best = v);
      }
      return best;
    }

    // ---------- a shell bursting ----------

    /** p lies 0.6 m off the wall; n points out of it. */
    function hit(p, n, heavy, stone, eye) {
      cam = eye;
      if (!fin(p.x + p.y + p.z + n.x + n.y + n.z)) return;
      let nx = n.x, ny = n.y, nz = n.z;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const s = heavy ? 1.35 : 1;
      const wx = p.x - nx * 0.6, wy = p.y - ny * 0.6, wz = p.z - nz * 0.6;
      const far = Math.hypot(wx - cam.x, wy - cam.y, wz - cam.z);
      const v = buildingAt(wx, wz);
      let floor = host.groundAt(p.x, p.z, p.y - 3), tone = null, paint = null;
      const roof = Math.abs(ny) > 0.7;
      let tx = roof ? 1 : -nz, tz = roof ? 0 : nx;
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      // The other way across the face.
      const bx = roof ? 0 : ny * tz, by = roof ? 0 : nz * tx - nx * tz, bz = roof ? 1 : -ny * tx;
      let up = 4;
      if (v) {
        const o = v.obj.position, S = v.worn.shape, lx = wx - o.x, ly = wy - o.y, lz = wz - o.z;
        // A fitting struck in front of a wall answers as the wall behind it.
        if (!stone) {
          const q = cast(S, lx + nx * 0.3, ly + ny * 0.3, lz + nz * 0.3, -nx, -ny, -nz, 2.5);
          stone = q ? q.kind === 0 : stuffOf(v).stone;
        }
        if (!roof) {
          const q = cast(S, lx + nx * 1.6, ly, lz + nz * 1.6, 0, -1, 0, ly + 1);
          floor = o.y + (q ? ly - q.t : BASE);
          up = wallAbove(S, [lx, ly, lz], nx, nz);
        } else floor = Math.min(floor, wy);
        const K = v.spall && v.spall.S;
        if (K) (tone = K.tone), (paint = K.paint);
      }
      const g = Math.min(floor, host.groundAt(p.x, p.z, floor));
      const drop = Math.max(0, wy - floor);
      const at = (f, t = 0, u = 0) => [wx + nx * f + tx * t + bx * u, wy + ny * f + by * u, wz + nz * f + tz * t + bz * u];
      const dir = (f, t, u) => { const a = nx * f + tx * t + bx * u, b = ny * f + by * u, c = nz * f + tz * t + bz * u, l = Math.hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };
      const many = far > 160 ? 0.35 : far > 90 ? 0.65 : 1, room = 0.5 + 0.5 * host.budget();
      const G = host.dust(wx, wz);
      if (stone) {
        const pale = mixc(CEMENT, G.dust, 0.25), mid = mixc(CEMENT2, G.dust2, 0.25), dark = mixc(CHAR, mid, 0.5);
        // A short flash, soon swallowed by the dust.
        gun(2, ...at(0.4), { s0: 2.0 * s, s1: 2.5 * s, l0: 0, l1: 0, life: 0.08, gain: 1.1, heat: 1.2, cool: 0.5, f0: 6 + Math.floor(rand() * 2), cover: 0.85, pull: 1.4, hold: 0.5 });
        for (let i = 0, m = Math.round(6 * s * many); i < m; i++) {
          const a = rand() * TAU, d = dir(rr(0.3, 1.2), Math.cos(a), Math.sin(a) + 0.3), sp = rr(12, 28);
          spark(...at(0.4), d[0] * sp, d[1] * sp, d[2] * sp, rr(0.1, 0.28), 0.03, floor, 1.1);
        }
        for (let i = 0; i < 2; i++) {
          const d = dir(1, rnd(0.7), rr(-0.2, 0.7)), f0 = (i ? 32 : 0) + rr(4, 7);
          gun(3, ...at(0.8), { vx: d[0] * 7, vy: d[1] * 7 + 1, vz: d[2] * 7, drag: 7, ax: d[0], ay: d[1], az: d[2], s0: 1.1 * s, s1: rr(2.2, 2.7) * s, l0: 1.35, l1: 1.1, life: rr(0.22, 0.3),
            f0, f1: f0 + 8, heat: 0.25, cool: 1.0, cover: 0.2, pull: 1.2, hold: 0.4 });
        }

        // One uneven blast of pulverized masonry: a dense core thrown out from the
        // impact, filled in behind, with a softer ragged fringe around it.
        const a0 = rand() * TAU, k = 0.6 + 0.4 * s;
        const lt = (Math.cos(a0) < 0 ? -1 : 1) * rr(0.25, 0.45), lu = rr(0.3, 0.5); // the way the whole blast leans
        const axis = dir(1.8, lt, lu), reach = rr(2.6, 3.2) * k;
        const body = mixc(mid, pale, 0.45), end = mixc(mid, pale, 0.7), warm = mixc(body, dark, 0.3);
        const life = rr(2.8, 3.1), sink = [nx * 0.25, -0.15, nz * 0.25];
        const full = host.budget() > 0.55 ? 1 : 0.6, gain = full < 1 ? 1.25 : 1;
        // Lighting varies gently across the whole cloud, alike in neighbouring parts.
        const lit = (t, u) => [nx * 0.5 + tx * t * 0.45, 0.1 + u * 0.6, nz * 0.5 + tz * t * 0.45];
        const part = (f, t, u, o) => {
          const to = [axis[0] * f * reach + tx * t * k + bx * u * k, axis[1] * f * reach + by * u * k, axis[2] * f * reach + tz * t * k + bz * u * k];
          mote(at(0.6, t * 0.15, u * 0.15), to, [sink[0] + tx * t * 0.12, sink[1] + u * 0.1, sink[2] + tz * t * 0.12], Object.assign({ life, o: lit(t, u), c0: body, c1: end, g: g - 0.6, wide: rr(1.0, 1.25), tall: rr(0.95, 1.1) }, o));
        };
        // The core, from the crater out to the head of the blast.
        for (let i = 0, m = Math.round(6 * full); i < m; i++) {
          const f = 0.1 + (0.9 * i) / (m - 1), w = 0.25 + f * 0.5;
          part(f, rnd(w), rnd(w), { s0: 1.3 * s, s1: (2.4 + f * 0.9) * s * gain, a: 0.68, c0: mixc(warm, body, f), wait: 0.01 + f * 0.03, rate: 5.5, hold: 0.18 });
        }
        // A few faint billows inside give the core some grain.
        for (let i = 0, m = Math.round(5 * full); i < m; i++) {
          const f = 0.3 + (0.6 * i) / m;
          part(f, rnd(0.8), rnd(0.7) + 0.1, { s0: 1.0 * s, s1: (1.8 + f * 0.6) * s, a: 0.42, c0: mulc(mixc(warm, body, 0.6), 0.95), c1: body, wait: 0.02, rate: 5.5, hold: 0.2, life: 1.6, earth: [0.2, 0.6, i ? 0 : 0.4, 0.02] });
        }
        // The body around it, heavier on the leaning side.
        const ph = rand() * TAU;
        for (let i = 0, m = Math.round(8 * s * full); i < m; i++) {
          const a = a0 + (i / m) * TAU + rnd(0.25), ca = Math.cos(a), sa = Math.sin(a);
          const r = (0.9 + 0.5 * (ca * lt + sa * lu) + 0.35 * Math.sin(a * 3 + ph)) * rr(0.85, 1.1);
          part(rr(0.3, 0.85), ca * r + lt * 0.4, sa * r * 1.0 + 0.2 + lu * 0.4, { s0: 0.9 * s, s1: rr(2.0, 2.6) * s * gain, a: 0.42, c0: mulc(body, 1 + sa * 0.13), c1: mulc(end, 1 + sa * 0.1), wait: 0.02 + rand() * 0.04, rate: rr(4.5, 6), hold: 0.15 });
        }
        // Two or three longer throws, each filled in along its length so it stays joined to the core.
        const la = Math.atan2(lu, lt);
        for (let i = 0; i < 3; i++) {
          const a = la + [-1.3, 0.1, 1.5][i] + rnd(0.3), ca = Math.cos(a), sa = Math.sin(a), L = (i === 1 ? 2.6 : rr(1.8, 2.3));
          for (let j = full < 1 ? 2 : 1; j <= 3; j++) {
            const q = j / 3;
            part(0.5 + q * 0.6, ca * L * q, sa * L * q * 0.9 + 0.2, { s0: 0.8 * s, s1: (2.3 - q * 0.7) * s, a: 0.5 - q * 0.15, c0: mulc(body, 1.02 + sa * 0.1), c1: end, wait: 0.02 + q * 0.03, rate: 7, hold: 0.12, life: life * (0.95 - q * 0.2), wide: 1.1 });
          }
        }
        // A thin, ragged fringe thrown a little farther.
        for (let i = 0, m = Math.round(4 * s * full); i < m; i++) {
          const a = Math.atan2(lu, lt) + rnd(1.8), ca = Math.cos(a), sa = Math.sin(a), r = rr(1.6, 2.3);
          part(rr(0.6, 1.15), ca * r + lt * 0.6, sa * r * 0.9 + lu * 0.7, { s0: 0.7 * s, s1: rr(1.7, 2.3) * s, a: 0.32, c0: end, wait: 0.03 + rand() * 0.05, rate: 7, hold: 0.1, life: life * 0.75, wide: 1.25 });
        }
        // Grit arcing out and raining down.
        if (far < 80 && host.budget() > 0.5) for (let i = 0, m = count(5 * s); i < m; i++) {
          const a = a0 + ((i + rnd(0.35)) / m) * TAU, d = dir(i ? rr(0.9, 1.8) : 3, Math.cos(a), Math.sin(a) * 0.75 + 0.3);
          for (let j = 0; j < 2; j++) {
            const o2 = rr(4, 10) * s, u2 = rr(2, 8), life = Math.min(1.6, (u2 + Math.sqrt(u2 * u2 + 24 * drop)) / 12);
            cloud(...at(0.5), { vx: d[0] * o2, vy: u2, vz: d[2] * o2, drag: 0.3, grav: 12, life, s0: 0.7 * s, s1: rr(1.8, 2.6) * s, a: 1, c0: mulc(mid, j ? 0.55 : 0.9), c1: j ? mid : pale, spray: 0.13, fin: 0.04, g: floor });
          }
        }
        if (!roof && drop > 1.2) {
          // The heavy dust slumps down the wall and rolls out along its foot.
          const land = Math.min(1.1, Math.sqrt((2 * drop) / 12) + 0.1);
          for (let i = 0, m = count(3); i < m; i++) {
            const f = (i + 1) / (m + 0.5), t = rnd(0.5), [x, y, z] = at(1.3, t, -0.4);
            mote([x, y, z], [nx * 0.6, (floor + 1.0 - y) * f, nz * 0.6], [nx * 0.3, -0.2, nz * 0.3], { s0: 1.1 * s, s1: 2.2 * s, a: 0.24, c0: mixc(mid, body, 0.6), c1: body, o: lit(0, -0.5), wait: 0.2 + i * 0.1, rate: 2.5, fin: 0.25, life: 1.9, hold: 0.25, g: floor - 0.6 });
          }
          for (let i = 0, m = count(6 * s); i < m; i++) {
            const t = ((i + 0.5) / m - 0.5) * 2 + rnd(0.15), hi = i % 2, [x, , z] = at(1.2, t * 0.5);
            const r = rr(1.4, 2.2) * k, c = mixc(mid, pale, hi ? 0.7 : 0.4);
            mote([x, floor + 0.7, z], [(nx * 0.8 + tx * t * 1.1) * r, hi ? rr(0.7, 1.1) : rr(0.1, 0.4), (nz * 0.8 + tz * t * 1.1) * r], [nx * 0.3 + tx * t * 0.2, 0.15, nz * 0.3 + tz * t * 0.2],
              { s0: 1.1 * s, s1: rr(2.1, 2.6) * s, a: 0.36, c0: c, c1: mixc(c, end, 0.5), o: lit(t, hi ? 0.8 : -0.6), wait: land * 0.8 + rand() * 0.12, rate: 3, fin: 0.25, life: 2.2, hold: 0.15, wide: rr(1.1, 1.3), tall: 1.05, g: floor - 0.5 });
          }
          // Grit trickling from the crater for a moment after.
          if (far < 70) for (let i = 0; i < 3; i++) {
            cloud(...at(0.3, rnd(0.6), -0.5), { vx: nx * 0.6, vy: -1, vz: nz * 0.6, drag: 0.2, grav: 11, life: Math.min(1.4, land + 0.1), s0: 0.4, s1: 1.0, a: 0.85, c0: mid, c1: pale, spray: 0.16, fin: 0.08, wait: 0.4 + i * 0.35, g: floor });
          }
        }
        // Broken blocks: a few heavy ones that drop close, many chips thrown wide.
        if (far < 110) {
          const base = tone || [0.26, 0.2, 0.14], grey = (base[0] + base[1] + base[2]) / 3, fresh = base.map((c) => (c * 0.6 + grey * 0.4) * 1.5);
          const m = Math.round(26 * s * many * room * (chunks.length > 120 ? 0.5 : 1));
          for (let i = 0; i < m; i++) {
            const big = i < 7 * s, late = i >= m - 4;
            const a = rand() * TAU, ca = Math.cos(a), sa = Math.sin(a);
            const d = late ? dir(1, rnd(0.5), 0) : dir(rr(0.5, 1.1), ca * 1.2, sa * 0.7 + 0.45);
            const sp = late ? rr(0.6, 1.8) : big ? rr(4, 8.5) : rr(7, 15) * (0.7 + 0.3 * s);
            const size = (big ? rr(0.2, 0.32) : rr(0.08, 0.17)) * (0.8 + 0.25 * s);
            const q = rand(), col = mulc(q < 0.4 ? fresh : q < 0.7 ? base : [0.07, 0.065, 0.06], rr(0.75, 1.1));
            chunk(...at(0.4, ca * 0.5, sa * 0.5), d[0] * sp, d[1] * sp + (late ? 0 : rr(1, 4)), d[2] * sp, size, rr(0.7, 1.1), col, floor, late ? rr(0.3, 1.3) : 0, big && i < 3 && far < 70 ? pale : null);
          }
        }
        return;
      }

      // Sheet steel: a hard flash and a shower of sparks.
      gun(2, ...at(0.4), { s0: 2.6 * s, s1: 3.3 * s, l0: 0, l1: 0, life: 0.12, gain: 1.5, heat: 1.25, cool: 0.5, f0: 6 + Math.floor(rand() * 2), cover: 0.9, pull: 1.5, hold: 0.5 });
      gun(4, ...at(0.6), { s0: 5 * s, s1: 4 * s, life: 0.12, gain: 0.28, pull: 1.6, hold: 0 });
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + rnd(0.8), d = dir(rr(0.6, 1.2), Math.cos(a), Math.sin(a) * 0.7 + 0.4), L = rr(2.6, 3.6) * s;
        gun(1, ...at(0.3), { ax: d[0], ay: d[1], az: d[2], s0: L * 0.3, s1: L * 0.38, l0: L * 0.8, l1: L * 1.1, life: rr(0.09, 0.14), gain: 1, heat: 1.1, cool: 0.5, f0: Math.floor(rand() * 4), cover: 0.8, pull: 1.3, hold: 0.5 });
      }
      for (let i = 0, m = Math.round(40 * s * many * room); i < m; i++) {
        const a = rand() * TAU, d = dir(rr(0.15, 1.2), Math.cos(a), Math.sin(a) * 0.85 + 0.35), slow = i % 3 === 0;
        const sp = (slow ? rr(4, 11) : rr(14, 40)) * (0.7 + 0.3 * s);
        spark(...at(0.4), d[0] * sp, d[1] * sp, d[2] * sp, slow ? rr(0.6, 1.3) : rr(0.12, 0.4), slow ? 0.04 : 0.035, floor, 1.2);
      }
      // Fire bursts out through the tear and rolls up the wall. It plays only the whole,
      // early frames of the simulation and hands over to soot before they break into flecks.
      const hub = [wx + nx * 1.2, wz + nz * 1.2, 0.3, 1.0, 2.0 * s, 4];
      for (let i = 0, m = host.budget() > 0.5 ? 4 : 3; i < m; i++) {
        const a = (i / m) * TAU + rnd(0.6), r = i ? rr(0.5, 1) : 0;
        const d = dir(1, Math.cos(a) * r, Math.sin(a) * r + 0.2), sp = rr(5, 10) * s * (i ? 1 : 0.6);
        const q = cloud(...at(1.1 * s, Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5), {
          vx: d[0] * sp, vy: d[1] * sp + 1.5, vz: d[2] * sp, drag: 5, rise: 2.5, life: rr(1.3, 2.0), s0: 1.0 * s, s1: rr(2.6, 3.4) * s, grow: 9, a: 0.72,
          c0: CHAR, c1: FUME2, o: d, heat: 1.5, burn: rr(0.5, 0.6), fin: 0.015, spin: 1.5, drift: 1, g,
        });
        if (q && q.lane === 2) { q.lobe = 1.8; q.glow = 0.6; q.hub = hub; q.seed = (Math.floor(q.seed * 3.77) + 0.05) / 3.77; }
      }
      if (far < 120) for (let i = 0; i < 2; i++) {
        const t = rnd(0.6);
        lobe(...at(0.9, t, 0.4 + i * 0.4), { vx: nx * rr(3, 5) + tx * t * 2, vy: rr(3, 4.5), vz: nz * rr(3, 5) + tz * t * 2, drag: 3, lift: 3, wait: 0.06 + i * 0.06, life: rr(1.0, 1.3), burn: rr(0.42, 0.48), s0: 2.0 * s, s1: rr(3.2, 3.8) * s, hot: 1.12, quick: 2, skip: rr(4, 6), soot: 0.55, bias: 1.8, pull: 1 });
      }
      const top = wy + up;
      for (let i = 0, m = count(7 * s); i < m; i++) {
        const t = rnd(1.1), u = rr(-0.2, 1.1), d = dir(rr(0.4, 1.1), t, u), sp = rr(4, 11) * (0.6 + 0.4 * s), wait = 0.1 + rand() * 0.1;
        const q = cloud(...at(1.0, t * 0.5, u * 0.4), {
          vx: d[0] * sp, vy: d[1] * sp + 1.5, vz: d[2] * sp, drag: 3.6, rise: rr(3, 5.5), life: rr(1.8, 3.0), s0: 1.2 * s, s1: rr(2.6, 3.9) * s, grow: 5,
          a: rr(0.55, 0.7), c0: mulc(CHAR, rr(0.8, 1.3)), c1: SOOT2, o: d, fin: 0.08, wait, spin: 1.2, drift: 1.2, wide: rr(0.9, 1.25), tall: rr(0.95, 1.2), g,
          earth: [rr(0.25, 0.45), rr(0.6, 0.9), 1.5, wait],
        });
        if (!roof) keep(q, wx, wz, nx, nz, top, 0.8);
      }
      for (let i = 0, m = count(4 * s); i < m; i++) {
        const t = rnd(1), sp = rr(1.5, 4) * s;
        cloud(...at(1.4, t * s, rr(0.4, 1.6) * s), {
          vx: (nx + tx * t) * sp, vy: rr(2.5, 4) + i, vz: (nz + tz * t) * sp, drag: 1.3, rise: rr(1.4, 2.4), life: rr(2.8, 4.2), s0: 1.6 * s, s1: rr(3.6, 5) * s, grow: 2,
          a: 0.45, c0: FUME, c1: FUME2, o: [nx + tx * t, rr(0, 0.8), nz + tz * t], fin: 0.3, wait: 0.2 + rand() * 0.25, drift: 1.4, wide: rr(0.85, 1.3), spin: 0.5, g,
        });
      }
      // Torn shards of sheet.
      if (far < 110) {
        const base = paint || [0.2, 0.2, 0.2], grey = (base[0] + base[1] + base[2]) / 3, dull = base.map((c) => (c * 0.5 + grey * 0.5) * 0.6);
        for (let i = 0, m = Math.round(10 * s * many * room); i < m; i++) {
          const a = rand() * TAU, d = dir(rr(0.5, 1.2), Math.cos(a), Math.sin(a) * 0.8 + 0.4), sp = rr(4, 11);
          const big = i < 4;
          chunk(...at(0.3), d[0] * sp, d[1] * sp + 2, d[2] * sp, big ? rr(0.18, 0.28) : rr(0.07, 0.13), big ? 0.12 : 0.3, mulc(i % 2 ? dull : [0.06, 0.055, 0.05], rr(0.7, 1.2)), floor, 0, null);
        }
      }
    }

    // ---------- fire inside ----------

    function lobe(x, y, z, o) {
      if (lobes.length >= LOBES) return null;
      const q = flame(Object.assign({ mode: 3, x, y, z, vx: 0, vy: 2, vz: 0, t: 0, wait: 0, life: rr(1.2, 1.7), burn: rr(0.75, 1.1), s0: 1.5, s1: 3, tall: rr(1.1, 1.35),
        f0: rand() < 0.5 ? 32 : 0, skip: rr(6, 11), tilt: rnd(0.9), spin: rnd(0.5), hot: rr(1.0, 1.12), cover: 0.85, soot: 0.55, pull: 0.8, bias: rr(-0.3, 1.4), drag: 1.6, lift: 2.6, quick: 0, F: null }, o));
      lobes.push(q);
      return q;
    }

    function vent(F, src, p, n, r, rank, pane) {
      const o = F.v.obj.position, S = F.R.shape;
      const roof = n[1] > 0.6, l = Math.hypot(n[0], n[2]) || 1;
      const nx = roof ? 0 : n[0] / l, nz = roof ? 0 : n[2] / l;
      const V = { src, pane: !!pane, rank, roof, nx, nz, tx: -nz, tz: nx, x: o.x + p[0], y: o.y + p[1], z: o.z + p[2], y0: o.y + p[1], r,
        half: pane ? Math.min(1.1, pane.w * 0.4) : r * 0.5, high: pane ? Math.min(1.2, pane.h * 0.5) : r * 0.5,
        up: roof ? 0 : wallAbove(S, p, nx, nz), now: 0, want: 0, next: rand() * 0.2, puff: rand() * 0.2, ph: rand() * 50, gone: false, tongues: [],
        lit: { vents: [{ at: { y: o.y + p[1] } }], light: 0, on: 1 } };
      const k = pane || rank ? 2 : 3;
      for (let j = 0; j < k; j++) {
        V.tongues.push(flame({ side: k === 3 ? [0, -0.6, 0.6][j] + rnd(0.12) : (j ? 0.45 : -0.45) + rnd(0.1), deep: rnd(0.5), s: j ? rr(0.75, 0.95) : 1.1, wide: rr(0.8, 1.0),
          f: rand() * 64, fps: rr(22, 30), mode: j % 2, ph: rand() * 50, bias: rr(0.4, 1.4), drop: rnd(0.12) }));
      }
      F.vents.push(V);
      return V;
    }

    /** Choose the openings that burn. One chosen keeps burning while its breach lasts. */
    function choose(F) {
      const R = F.R, hurt = R.W.s.x;
      F.rev = R.rev; F.lvl = Math.floor(hurt * 20); F.dressed = !!(F.v.dress && F.v.dress.on);
      for (const V of F.vents) if (!R.scars.includes(V.src)) V.gone = true;
      const live = F.vents.filter((V) => !V.gone && !V.pane);
      const most = F.small ? 1 : MOST;
      const o = F.v.obj.position;
      const clear = (p, gap) => !live.some((V) => Math.hypot(V.x - o.x - p[0], V.y0 - o.y - p[1], V.z - o.z - p[2]) < gap);
      const open = R.scars.filter((s) => s.type > 0 && s.n[1] > -0.3 && opensAt(s) <= hurt && !F.vents.some((V) => V.src === s && !V.pane));
      // Breaches before lesser wounds, walls before roofs, so that the fire is seen coming out of the building.
      const order = (s) => (s.type === 2 ? 0 : 4) + (s.n[1] > 0.6 ? 2 : 0) + (s.p[1] < 2.6 ? 1 : 0);
      open.sort((a, b) => order(a) - order(b));
      for (const s of open) {
        if (live.length >= most) break;
        let rank = 0;
        while (live.some((V) => V.rank === rank)) rank++;
        if (rank > 0 && hurt < FROM[rank] - 0.05) break;
        if (!clear(s.p, 2.6) || (live.length && s.type !== 2 && live.length > 1)) continue;
        live.push(vent(F, s, s.p, s.n, Math.min(2.2, s.r * (s.type === 2 ? 1.15 : 1.0)), rank));
      }
      // A window blown out near a hit on the same wall.
      if (!F.small && hurt > 0.64 && !F.vents.some((V) => V.pane && !V.gone)) {
        let best = null, bs = 1e9, by = null;
        for (const w of stuffOf(F.v).panes) {
          if (!clear(w.p, 2.4)) continue;
          for (const s of R.scars) {
            if (s.type === 0) continue;
            const d = Math.hypot(w.p[0] - s.p[0], w.p[1] - s.p[1], w.p[2] - s.p[2]) / s.r;
            if (d > 2.2 || d < 0.8) continue;
            let near = 1e9;
            for (const V of live) if (V.nx * w.n[0] + V.nz * w.n[2] > 0.7) near = Math.min(near, Math.hypot(V.x - o.x - w.p[0], V.y0 - o.y - w.p[1], V.z - o.z - w.p[2]));
            const sc = near + d;
            if (near < 12 && sc < bs) (bs = sc), (best = w), (by = s);
          }
        }
        if (best) vent(F, by, best.p, best.n, 1, 2, best);
      }
    }

    /** Called each frame for every building near by. Returns whether its fire is drawn here. */
    function feed(v) {
      const R = v.worn;
      if (!R) return false;
      seen.add(v);
      let F = fires.get(v);
      const hurt = R.W.s.x;
      if (!F) {
        if (hurt < FROM[0]) return true;
        if (!R.scars.some((s) => s.type === 2 && s.n[1] > -0.3)) return false;
        F = { v, R, vents: [], rev: -1, lvl: -1, fed: 0, fall: -1, on: 1, small: R.type === 'wall' || /urret|Tower/.test(R.type) };
        fires.set(v, F);
      }
      if (F.fall >= 0) return true;
      F.fed = 0;
      if (F.rev !== R.rev || F.lvl !== Math.floor(hurt * 20) || F.dressed !== !!(v.dress && v.dress.on)) choose(F);
      F.hurt = hurt;
      return F.vents.length > 0;
    }

    function emitSmoke(F, V, k, far) {
      const main = V.rank === 0 && !V.pane, big = smooth(0.62, 0.78, F.hurt);
      const o = F.v.obj.position, g = host.groundAt(V.x, V.z, o.y);
      const t = rnd(V.half), out = V.roof ? 0 : rr(1.8, 3.2), sc = F.small ? 0.6 : 1;
      const x = V.x + V.nx * 0.6 + V.tx * t, y = V.y + (V.roof ? 0.8 : V.high + 0.4 + k * 0.6), z = V.z + V.nz * 0.6 + V.tz * t;
      const sway = Math.sin(clock * 0.7 + V.ph) * 0.5;
      let q;
      if (main) {
        const s1 = (6.2 + 3.8 * big) * rr(0.8, 1.2) * sc * (0.6 + 0.4 * k);
        q = cloud(x, y, z, { vx: V.nx * out + V.tx * sway + rnd(0.7), vy: rr(2.6, 3.8), vz: V.nz * out + V.tz * sway + rnd(0.7), drag: 0.35, rise: 0.95 + 0.25 * big,
          life: (4 + 4.0 * big) * rr(0.85, 1.15), s0: 1.3 + 0.5 * k, s1, a: (0.47 + 0.11 * big) * (0.5 + 0.5 * k), c0: mixc(FUME, SOOT, big), c1: mixc(FUME2, SOOT2, big), spin: 0.3, fin: 0.35, g });
      } else {
        q = cloud(x, y, z, { vx: V.nx * out * 0.8 + rnd(0.5), vy: rr(2.4, 3.4), vz: V.nz * out * 0.8 + rnd(0.5), drag: 0.5, rise: 1.3,
          life: rr(2.0, 3.0) * (V.pane ? 0.75 : 1), s0: 1.0, s1: rr(3.2, 4.4) * (V.pane ? 0.7 : 1), a: 0.42 * k, c0: SOOT, c1: SOOT2, spin: 0.5, fin: 0.35, g });
      }
      if (main && q && D.FPSmokeShade) D.FPSmokeShade.puff(q, V.x, V.y0, V.z);
      if (q && q.lane === 2) {
        if (V.lit.light > 0.05) q.lit = V.lit;
        if (!V.roof) keep(q, V.x, V.z, V.nx, V.nz, V.y + V.up, 0.4);
      }
      // Soot rolling straight out over the lip of the opening ties the column to it.
      if (main && !V.roof && far < 90 && V.fire > 0.3 && rand() < 0.8 * host.budget()) {
        const c = cloud(V.x + V.nx * 0.5 + V.tx * t, V.y + V.high + 0.3, V.z + V.nz * 0.5 + V.tz * t, { vx: V.nx * 1.6 + rnd(0.4), vy: rr(2.4, 3.4), vz: V.nz * 1.6 + rnd(0.4), drag: 0.8, rise: 2.0,
          life: rr(1.4, 2.0), s0: 1.3, s1: rr(3.2, 4.0), a: 0.55 * k, c0: SOOT, c1: SOOT, spin: 0.6, fin: 0.3, g });
        if (c && c.lane === 2) { c.lit = V.lit; keep(c, V.x, V.z, V.nx, V.nz, V.y + V.up, 0.4); }
      }
    }

    function burn(F, V, dt, far, share, out) {
      const k = V.now, fl = V.fire;
      const facing = V.roof ? 1 : smooth(-0.5, 0.0, (V.nx * (cam.x - V.x) + V.nz * (cam.z - V.z)) / Math.max(1, Math.hypot(cam.x - V.x, cam.z - V.z)));
      const size = (V.pane ? 2.0 : (1.9 + V.r * 1.0) * (V.rank ? 0.72 : 1)) * (F.small ? 0.55 : 1);
      const ws = Math.hypot(W.x, W.z), lean = Math.min(0.3, ws * 0.04) / Math.max(ws, 0.01);
      V.lit.light = 1.4 * fl; V.lit.on = F.on; V.lit.vents[0].at.y = V.y + 1.5;
      if (fl > 0.02 && facing > 0 && far < 170) {
        const whole = 0.85 + 0.3 * surge(clock * 0.8, V.ph);
        for (let j = 0; j < V.tongues.length; j++) {
          if (j > 0 && (far > 90 || (j > 1 && share < 0.6))) break;
          const T = V.tongues[j], flick = (0.8 + 0.4 * surge(clock * 1.7, T.ph)) * whole;
          T.f = (T.f + dt * T.fps) % 64;
          const h = size * T.s * (0.4 + 0.6 * fl) * flick * (V.roof ? 1 : 0.88);
          const along = T.side * V.half * (V.roof ? 1.2 : 1.45);
          if (V.roof) { T.x = V.x + along; T.z = V.z + T.deep * V.half; T.y = V.y - 0.3; }
          else { T.x = V.x + V.nx * 0.4 + V.tx * along; T.z = V.z + V.nz * 0.4 + V.tz * along; T.y = V.y - V.high * 0.6 + T.drop; }
          T.h = h; T.w = h * T.wide * (V.roof ? 1.05 : 1.15);
          // Out of the opening and up the wall.
          T.lx = W.x * lean * 0.6 + V.nx * 0.25 + V.tx * T.side * 0.2; T.lz = W.z * lean * 0.6 + V.nz * 0.25 + V.tz * T.side * 0.2;
          T.a = clamp01(fl * 2.2) * facing * F.on;
          T.heat = 0.98 + 0.16 * fl; T.cover = 0.8; T.veil = 0.7;
          T.pull = V.roof ? 1.2 : 1.0;
          T.vf = (T.seed * 64 + clock * 12) % 64;
          out.push(T);
        }
        if (dt > 0 && F.fall < 0 && fl > 0.2) {
          V.next -= dt * (0.5 + fl * 0.7);
          if (V.next <= 0) {
            V.next = (V.rank || V.pane ? rr(0.18, 0.32) : rr(0.09, 0.17)) / share / (far > 90 ? 0.5 : 1);
            const kk = 0.45 + 0.55 * fl, t = rnd(V.half * (V.roof ? 0.6 : 1.05)), lick = rand() < 0.25;
            const push = V.roof ? 0 : rr(1.8, 3.0);
            const x = V.x + V.nx * 0.5 + V.tx * t + (V.roof ? rnd(V.half) : 0), z = V.z + V.nz * 0.5 + V.tz * t + (V.roof ? rnd(V.half) : 0);
            const y = V.y + (V.roof ? size * 0.25 : V.high * rr(0.5, 1.1));
            const vx = V.nx * push + V.tx * t * 1.1 + (V.roof ? rnd(0.6) : 0), vz = V.nz * push + V.tz * t * 1.1 + (V.roof ? rnd(0.6) : 0);
            if (lick) lobe(x, y + size * 0.25, z, { mode: 2, f: rand() * 64, vx, vy: rr(2.4, 3.4), vz, life: rr(0.45, 0.7), s0: size * rr(0.5, 0.7) * kk, s1: size * rr(0.75, 1.0) * kk, hot: 1.25, bias: rr(0.6, 1.8), F, drag: 2.4 });
            else lobe(x, y, z, { vx, vy: rr(1.2, 2.2), vz, s0: size * rr(0.58, 0.76) * kk, s1: size * rr(1.0, 1.25) * kk, tall: V.roof ? rr(1.05, 1.25) : rr(1.05, 1.25), burn: rr(0.7, 1.0), hot: rr(1.0, 1.1),
              pull: Math.min(1.2, size * 0.28), F, drag: V.roof ? 0.5 : 2.6, lift: V.roof ? 2.2 : 3.0, bias: rr(0.2, 1.8) });
            if (far < 70 && rand() < 0.12) gun(0, x, y + 1, z, { vx: vx + rnd(1.5) + W.x * 0.5, vy: rr(3, 6), vz: vz + rnd(1.5) + W.z * 0.5, s0: 0.03, s1: 0.015, l0: 0.03, life: rr(0.8, 1.6), gain: 0.9, heat: 1.0, cool: 0.6, drag: 0.6, grav: -0.5, cover: 0.3, hold: 0.5 });
          }
        }
      }
      if (dt > 0 && F.fall < 0 && k > 0.05) {
        V.puff -= dt;
        if (V.puff <= 0) {
          const main = V.rank === 0 && !V.pane;
          V.puff = (main ? 0.3 : 0.42) * rr(0.8, 1.2) / (main ? 1 : Math.max(0.5, share));
          if (rand() < host.budget() * 1.2 + 0.1 && (main || far < 120)) emitSmoke(F, V, k, far);
        }
      }
    }

    function update(dt, eye) {
      cam = eye;
      clock += dt;
      const out = host.flames, first = out.length;
      let burning = 0;
      for (const F of fires.values()) if (F.fall < 0 && F.hurt >= FROM[0]) burning++;
      const share = Math.max(0.35, Math.min(1, 3 / Math.max(1, burning)) * (0.4 + 0.6 * host.budget()));
      for (const [v, F] of fires) {
        const o = v.obj.position, far = Math.hypot(o.x - cam.x, o.z - cam.z);
        F.fed += dt;
        if (F.fall < 0) {
          const b = F.R.b;
          if (b && b.hp <= 0) F.fall = 0;
          else if (F.fed > 0.25) { if (far > 200) { fires.delete(v); continue; } F.fall = 0; }
        }
        if (F.fall >= 0) {
          // The building comes down and takes its fire with it.
          F.fall += dt;
          F.on = 1 - smooth(0.1, 0.9, F.fall);
          if (F.fall > 2.2) { fires.delete(v); continue; }
        }
        let any = false;
        for (let i = F.vents.length - 1; i >= 0; i--) {
          const V = F.vents[i], from = V.pane ? 0.66 : FROM[V.rank];
          if (F.fall < 0) {
            V.want = V.gone ? 0 : F.hurt < from ? 0 : 0.45 + 0.55 * smooth(from, from + 0.25, F.hurt);
            V.now += Math.max(-dt * 0.7, Math.min(dt * 1.2, V.want - V.now));
          } else V.y = Math.max(o.y + 1, V.y0 - 4 * F.fall * F.fall);
          // The first breach smokes a while before it is fully alight.
          V.fire = V.now * (V.rank || V.pane ? 1 : 0.3 + 0.7 * smooth(0.55, 0.74, F.hurt));
          if (V.now <= 0.01) { if (V.gone) F.vents.splice(i, 1); continue; }
          any = true;
          burn(F, V, dt, far, share, out);
        }
        if (!any && F.fall < 0 && F.hurt < FROM[0]) fires.delete(v);
      }

      let n = 0;
      for (let i = 0; i < lobes.length; i++) {
        const q = lobes[i];
        if (q.wait > 0) { q.wait -= dt; lobes[n++] = q; continue; }
        q.t += dt;
        const on = q.F ? q.F.on : 1;
        if (q.t >= q.life || on <= 0) continue;
        lobes[n++] = q;
        const t = q.t / q.life, b = Math.min(1, q.t / q.burn), dr = Math.exp(-q.drag * dt);
        q.vx *= dr; q.vz *= dr; q.vy = q.vy * Math.exp(-Math.min(q.drag, 1.5) * 0.5 * dt) + q.lift * dt;
        q.x += (q.vx + W.x * 0.2 * (0.4 + t)) * dt; q.y += q.vy * dt; q.z += (q.vz + W.z * 0.2 * (0.4 + t)) * dt;
        q.tilt += q.spin * dt;
        if (q.mode === 2) {
          q.f = (q.f + dt * 28) % 64;
          q.h = q.s0 + (q.s1 - q.s0) * t; q.w = q.h * 0.75;
          q.a = Math.sin(Math.PI * Math.min(1, t)) * on;
          q.heat = q.hot * (1.2 - 0.7 * t); q.veil = 0.3 + t * 0.9;
          q.vf = (q.seed * 64 + clock * 12) % 64;
          out.push(q);
          continue;
        }
        q.f = q.f0 + Math.min(30.99, q.skip + ((q.quick ? 24 : 21) - q.skip) * b + 6 * t);
        if (q.quick === 2) q.f = q.f0 + q.skip + 4 * b + 8 * t;
        const gr = q.quick ? 1 - Math.exp(-q.t * 5) * 0.8 - 0.2 * (1 - t) : 1 - (1 - t) * (1 - t);
        q.w = q.s0 + (q.s1 - q.s0) * gr; q.h = q.w * q.tall;
        q.heat = q.quick === 2 ? q.hot - 0.1 * b - smooth(0.6, 1, b) * 1.4 : q.hot - 0.1 * b - smooth(0.6, 1, b) * 0.8;
        q.a = (q.quick ? 0.6 + 0.4 * smooth(0, 0.04, t) : smooth(0, 0.1, t)) * (1 - smooth(0.55, 1, t)) * on;
        q.fray = smooth(0.3, 1, t) * 0.8; q.age = q.quick ? 1 : t * 1.5;
        q.glow = (1 - t) * 1.2;
        q.vf = Math.floor(q.seed * 64);
        out.push(q);
      }
      lobes.length = n;
      for (let i = first; i < out.length; i++) {
        const T = out[i], y = T.y + (T.mode > 1.5 ? 0 : T.h * 0.3);
        const d = Math.max(0, Math.sqrt((T.x - cam.x) ** 2 + (y - cam.y) ** 2 + (T.z - cam.z) ** 2) - 1.2 - T.bias);
        T.key = d * d;
      }

      n = 0;
      for (let i = 0; i < motes.length; i++) {
        const M = motes[i], p = M.p;
        M.t += dt;
        if (M.t >= M.life) { p.age = p.life; continue; }
        motes[n++] = M;
        if (M.t < 0) continue;
        const t = M.t / M.life, e = 1 - Math.exp(-M.t * M.rate);
        M.x += (M.drift[0] + W.x * 0.2) * dt; M.y += M.drift[1] * dt; M.z += (M.drift[2] + W.z * 0.2) * dt;
        p.x = M.x + M.to[0] * e; p.y = M.y + M.to[1] * e; p.z = M.z + M.to[2] * e;
        p.s0 = p.s1 = M.s0 + (M.s1 - M.s0) * (0.65 * e + 0.35 * t) + M.swell * t;
        const left = 1 - smooth(M.hold, 1, t);
        p.a = M.a * 0.92 * clamp01(M.t / M.fin) * Math.pow(left, 1.5);
        // Only a little of the pool's own fraying.
        p.age = p.earth ? M.t + 0.01 : M.age0 + t * 10;
        const c = clamp01(M.t / 0.8);
        for (let j = 0; j < 3; j++) M.col[j] = M.c0[j] + (M.c1[j] - M.c0[j]) * c;
      }
      motes.length = n;

      // Smoke climbs the outside of the wall, whatever the wind.
      n = 0;
      for (let i = 0; i < held.length; i++) {
        const H = held[i], p = H.p;
        if (p.age >= p.life || p.y > H.top + 1) continue;
        held[n++] = H;
        const t = clamp01(p.age / p.life), want = H.off + (p.s0 + (p.s1 - p.s0) * Math.pow(t, 0.6)) * 0.22;
        const d = (p.x - H.x) * H.nx + (p.z - H.z) * H.nz;
        if (d < want) { const m = Math.min(want - d, 4 * dt); p.x += H.nx * m; p.z += H.nz * m; }
      }
      held.length = n;

      n = 0;
      let m = 0;
      for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (c.wait > 0) { c.wait -= dt; chunks[n++] = c; continue; }
        if ((c.life -= dt) <= 0) continue;
        chunks[n++] = c;
        if (!c.rest) {
          c.vy -= 13 * dt;
          c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
          c.rx += c.spin * dt; c.rz += c.spin * 0.6 * dt;
          if (c.trail && (c.acc += dt) > 0.07) {
            c.acc = 0;
            cloud(c.x, c.y, c.z, { vx: c.vx * 0.15, vy: c.vy * 0.1, vz: c.vz * 0.15, drag: 2, life: rr(0.5, 0.8), s0: 0.3, s1: rr(0.8, 1.1), a: 0.35, c0: c.trail, c1: c.trail, wisp: true, fin: 0.05, g: c.floor - 0.5 });
          }
          const low = c.floor + c.s * 0.3 * c.flat;
          if (c.y < low) {
            c.y = low; c.trail = null;
            c.vy *= -0.28; c.vx *= 0.5; c.vz *= 0.5; c.spin *= 0.5;
            if (c.vy < 1.3) { c.rest = true; c.rx = rnd(0.25); c.rz = rnd(0.25); }
          }
        }
        const s = c.s * Math.min(1, c.life * 2);
        Q.setFromEuler(E.set(c.rx, c.ry, c.rz));
        mesh.setMatrixAt(m, M.compose(P.set(c.x, c.y, c.z), Q, Sc.set(s * c.len, s * c.flat, s)));
        mesh.setColorAt(m++, C.setRGB(c.col[0], c.col[1], c.col[2]));
      }
      chunks.length = n;
      mesh.count = m;
      if (m) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
      if (dt > 0) seen.clear();
    }

    return {
      mesh, hit, feed, update, fires, lobes, chunks,
      get busy() { return fires.size + lobes.length + chunks.length + held.length + motes.length > 0; },
      clear() { fires.clear(); for (const M of motes) M.p.age = M.p.life; motes.length = 0; lobes.length = chunks.length = held.length = 0; mesh.count = 0; },
    };
  }

  D.FPBreach = { create, reseed: (n) => { dice = n || 9125; } };
})(typeof window !== 'undefined' ? window : globalThis);
