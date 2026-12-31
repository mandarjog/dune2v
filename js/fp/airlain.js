/* global Dune2 */
/**
 * The shade on the sand under soldiers seen from the ornithopter.
 *
 * Each man used to have one soft oval, whose dark core lay hidden under a man lying down, so
 * that his legs, arms and dropped rifle seemed laid over the sand. Here the shade follows the
 * pose he is drawn in: dark and narrow where a limb rests, wider and fainter where it is
 * raised. It reads the same baked poses as the body, so it follows falls, blast reactions and
 * crossfades, and it fades as a fallen man sinks.
 *
 * All of them are one instanced mesh that uses the picture of the stock oval, so that no new
 * shader is needed. The limbs are those of js/fp/lain.js. No man is moved or reposed.
 * `D.AirLain.off = true` or ?airlain=0 restores the old oval. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const N = 16; // cells along each side of a man's shade
  const V = (N + 1) * (N + 1);
  const MOST = 56, SPARE = 6; // men at once, and of them kept for those fading out
  const NEAR = 80, FAR = 110; // apparent metres over which the old oval comes back
  const EASE = 0.3; // seconds to fade in or out in a crowd
  const LIFT = 0.035; // metres above the sand
  const STILL = 0.012; // metres a joint may stir before the shade is fitted again
  const STRIDE = 19 * 12; // as in js/fp/airfight.js
  const OPACITY = 0.72;
  const CROWN = 17, LTOE = 18, RTOE = 19, LHAND = 20, RHAND = 21, PACK = 22, BUTT = 23, MUZZLE = 24, NP = 25, J = NP * 3;
  // From, to, radius, strength. The limbs of js/fp/lain.js, with the short ones joined.
  const LIMBS = [
    [0, 2, 0.18, 1], [2, 3, 0.14, 1], [5, 8, 0.11, 1], [11, 14, 0.12, 1], [1, PACK, 0.13, 0.9], [3, CROWN, 0.14, 1],
    [5, 6, 0.065, 0.95], [6, LHAND, 0.055, 0.95], [8, 9, 0.065, 0.95], [9, RHAND, 0.055, 0.95],
    [11, 12, 0.1, 1], [12, 13, 0.08, 1], [13, LTOE, 0.07, 0.85], [14, 15, 0.1, 1], [15, 16, 0.08, 1], [16, RTOE, 0.07, 0.85],
    [BUTT, MUZZLE, 0.04, 0.7],
  ];
  const NL = LIMBS.length;

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airlain') === '0'; } catch (e) { off = false; }
  let seed = 258;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** three.js draws on the shared random stream for its ids; keep those draws apart. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }

  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };

  /** The share of the stock oval at radius r, as shadeDecal() in js/fp/cmdunits.js draws it. */
  const oval = (r) => { const t = clamp((1 - r) / 0.75); return Math.pow(t, 1.3) * (0.6 + 0.4 * t) * Math.min(1, t * 3); };
  const LUT = new Float32Array(257);
  for (let i = 0; i <= 256; i++) {
    let lo = 0.25, hi = 1;
    for (let n = 0; n < 24; n++) { const m = (lo + hi) / 2; if (oval(m) > i / 256) lo = m; else hi = m; }
    LUT[i] = 0.5 + (i === 0 ? 0.995 : i === 256 ? 0.15 : (lo + hi) / 2) * 0.5;
  }
  const OVAL = new Float32Array(258);
  for (let i = 0; i < 258; i++) OVAL[i] = oval(i / 256);
  const uOf = (a) => { const f = clamp(a) * 256, i = Math.min(255, f | 0); return LUT[i] + (LUT[i + 1] - LUT[i]) * (f - i); };
  const EXPW = new Float32Array(256), EXPC = new Float32Array(256);
  for (let i = 0; i < 256; i++) { EXPW[i] = Math.exp((-i / 128) * 2.2); EXPC[i] = Math.exp((-i / 128) * 6); }

  let T = null, mesh = null, pos = null, uv = null, mat = null, stock = null, frustum = null, ball = null, fm = null, tmp = null;
  let unfit = null, lib = null, table = null, baked = 0, eye = null, group = null, groundAt = null;
  let fits = 0, frameNo = 0, fresh = true, crowded = false, live = false, n = 0, step = 1 / 60, lo = MOST, hi = -1, loU = MOST, hiU = -1;
  let men = new WeakMap();
  const slots = [], free = [], cands = [], pool = [];
  const P = new Float32Array(J), L = new Float32Array(J);
  const wide = new Float32Array(V), core = new Float32Array(V);

  // ---------- the joints of every baked pose ----------
  function bakeRow(r) {
    const R = lib.rest, d = lib.data, o = r * STRIDE, t = r * J;
    const put = (i, b, x, y, z) => {
      const q = o + b * 12;
      table[t + i * 3] = d[q] * x + d[q + 1] * y + d[q + 2] * z + d[q + 3];
      table[t + i * 3 + 1] = d[q + 4] * x + d[q + 5] * y + d[q + 6] * z + d[q + 7];
      table[t + i * 3 + 2] = d[q + 8] * x + d[q + 9] * y + d[q + 10] * z + d[q + 11];
    };
    const on = (i, b, x, y, z) => {
      const e = b * 12;
      put(i, b, R[e] * x + R[e + 1] * y + R[e + 2] * z + R[e + 3], R[e + 4] * x + R[e + 5] * y + R[e + 6] * z + R[e + 7], R[e + 8] * x + R[e + 9] * y + R[e + 10] * z + R[e + 11]);
    };
    for (let b = 0; b < 17; b++) on(b, b, 0, 0, 0);
    on(CROWN, 4, 0, 0.14, 0.02);
    on(LTOE, 13, 0, -0.06, 0.15);
    on(RTOE, 16, 0, -0.06, 0.15);
    on(PACK, 2, 0, -0.08, -0.16);
    for (let c = 0; c < 3; c++) {
      table[t + LHAND * 3 + c] = table[t + 21 + c] + (table[t + 21 + c] - table[t + 18 + c]) * 0.4;
      table[t + RHAND * 3 + c] = table[t + 30 + c] + (table[t + 30 + c] - table[t + 27 + c]) * 0.4;
    }
    put(BUTT, 18, 0, 0.02, -0.3);
    put(MUZZLE, 18, 0, 0.06, 0.85);
    for (let i = 0; i < J; i++) if (!Number.isFinite(table[t + i])) throw new Error('bad pose');
  }

  function make() {
    own(() => {
      const g = new T.BufferGeometry(), I = new Uint16Array(MOST * N * N * 6), nor = new Float32Array(MOST * V * 3);
      pos = new T.BufferAttribute(new Float32Array(MOST * V * 3), 3).setUsage(T.DynamicDrawUsage);
      uv = new T.BufferAttribute(new Float32Array(MOST * V * 2), 2).setUsage(T.DynamicDrawUsage);
      for (let i = 0; i < MOST * V; i++) { nor[i * 3 + 1] = 1; uv.array[i * 2] = LUT[0]; uv.array[i * 2 + 1] = 0.5; }
      let w = 0;
      for (let s = 0; s < MOST; s++) {
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
          const a = s * V + j * (N + 1) + i, b = a + N + 1;
          I[w++] = a; I[w++] = a + 1; I[w++] = b; I[w++] = a + 1; I[w++] = b + 1; I[w++] = b;
        }
        slots.push({ s, owner: null, p: new Float32Array(J), e: new Float64Array(16), o: new Float32Array(V), g: new Float32Array(25), k: -1, left: -1, flat: -1, ax: 0, az: 1, ox: 0, oz: 0, a0: 0, a1: 0, b0: 0, b1: 0, laid: false, px: 0, py: 0, pz: 0 });
      }
      for (let s = MOST - 1; s >= 0; s--) free.push(slots[s]);
      g.setAttribute('position', pos);
      g.setAttribute('normal', new T.BufferAttribute(nor, 3));
      g.setAttribute('uv', uv);
      g.setIndex(new T.BufferAttribute(I, 1));
      g.setDrawRange(0, 0);
      const src = stock.mesh.material;
      mat = src.clone();
      mat.onBeforeCompile = src.onBeforeCompile;
      mat.customProgramCacheKey = src.customProgramCacheKey;
      mat.opacity = OPACITY;
      // Instanced, as the stock oval is, so that it is drawn by the same shader.
      mesh = new T.InstancedMesh(g, mat, 1);
      mesh.setMatrixAt(0, new T.Matrix4());
      mesh.count = 1; mesh.visible = false; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = false;
      mesh.name = 'air-lain'; mesh.renderOrder = stock.mesh.renderOrder;
      mesh.onAfterRender = () => { pos.clearUpdateRanges(); uv.clearUpdateRanges(); lo = loU = MOST; hi = hiU = -1; };
      lo = loU = MOST; hi = hiU = -1;
      frustum = new T.Frustum(); ball = new T.Sphere(new T.Vector3(), 4); fm = new T.Matrix4(); tmp = new T.Matrix4();
    });
  }

  const footBatch = () => (D.CmdUnits && D.CmdUnits.kit && D.CmdUnits.kit.foot ? D.CmdUnits.kit.foot() : null);

  /** Work out the joints of every pose ahead of need. True once nothing is left to do. */
  function prepare(three, ms = Infinity) {
    if (api.off || api.failed) return true;
    try {
      const F = D.AirFight, l = F && F.poses ? F.poses() : null, b = footBatch();
      if (!l || !b || !three) return true;
      if (!l.rest || l.rest.length !== 17 * 12 || !l.data || l.data.length !== l.rows * STRIDE) { unfit = l; return true; }
      T = three;
      if (stock !== b || !mesh) { if (mesh) { if (mesh.parent) mesh.parent.remove(mesh); slots.length = free.length = 0; mesh = null; } stock = b; make(); }
      if (lib !== l) { lib = l; table = new Float32Array(l.rows * J); baked = 0; }
      const end = performance.now() + ms;
      while (baked < l.rows) {
        for (let i = 0; i < 32 && baked < l.rows; i++) bakeRow(baked++);
        if (performance.now() >= end) break;
      }
      api.stats.prepared = baked;
      return baked >= l.rows;
    } catch (e) { drop(e); return true; }
  }

  function clear(s) {
    pos.array.fill(0, s.s * V * 3, (s.s + 1) * V * 3);
    if (s.s < lo) lo = s.s;
    if (s.s > hi) hi = s.s;
  }
  function release(s) {
    if (!s.owner) return;
    s.owner.slot = null; s.owner = null; s.laid = false; s.k = -1;
    clear(s);
    let i = free.length;
    while (i > 0 && free[i - 1].s < s.s) i--;
    free.splice(i, 0, s);
  }
  function hide() { if (mesh) mesh.visible = false; api.stats.men = 0; }
  function reset() { for (const s of slots) release(s); men = new WeakMap(); fresh = true; crowded = false; hide(); }

  /** Hand the stock oval back after its batch has closed. */
  function late(e) {
    const B = footBatch();
    if (!B || !B.mesh) return;
    B.n = B.mesh.count;
    tmp.fromArray(e);
    B.add(tmp);
    B.end();
  }

  function drop(e) {
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
    try { for (let i = 0; i < n; i++) if (!pool[i].done) { pool[i].done = true; late(pool[i].s); } } catch (err) { /* the next frame draws them */ }
    n = 0; live = false;
    try { reset(); } catch (err) { hide(); }
  }

  function begin(three, g, cam, heightAt) {
    n = 0; live = false;
    eye = cam; group = g; groundAt = heightAt; T = three || T;
    if (api.off || api.failed) { if (!fresh) reset(); hide(); return; }
    try {
      if (!mesh || !lib || baked < lib.rows || lib !== D.AirFight.poses() || stock !== footBatch()) prepare(three, Infinity);
      if (api.failed || !mesh || !lib || baked < lib.rows || !g || !heightAt) return;
      if (mesh.parent !== g) g.add(mesh);
      frustum.setFromProjectionMatrix(fm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      live = true;
    } catch (e) { drop(e); }
  }

  /** Take over the shade of one man. False leaves the stock oval to be drawn. */
  function shade(M, W, W2, A, B, flat, left, dist, rise, sunk, F) {
    if (api.off || api.failed) return false;
    if (!live) {
      // The poses were baked on the spot at takeoff.
      if (!eye || !group || !D.AirFight.poses() || D.AirFight.poses() === unfit) return false;
      begin(T || (D.CmdUnits.kit && D.CmdUnits.kit.three()), group, eye, groundAt);
      if (!live) return false;
    }
    if (dist >= FAR) return false;
    const s = W2.elements;
    ball.center.set(s[12], s[13], s[14]);
    if (!frustum.intersectsSphere(ball)) return false;
    try {
      const c = pool[n] || (pool[n] = { e: new Float64Array(16), s: new Float64Array(16), a: new Float64Array(4), b: new Float64Array(4) });
      let m = men.get(M);
      if (!m) { m = { slot: null, seen: -9, crowd: 1, cut: -9, id: n + frameNo * 7, want: 1 }; men.set(M, m); }
      c.m = m; c.flat = flat; c.left = left; c.dist = dist; c.rise = rise; c.sunk = sunk; c.F = F; c.done = false;
      c.rank = dist - flat * 12 - (m.slot ? 2 : 0);
      for (let i = 0; i < 16; i++) { c.e[i] = W.elements[i]; c.s[i] = s[i]; }
      for (let i = 0; i < 4; i++) { c.a[i] = A[i]; c.b[i] = B[i]; }
      n++;
      // The oval batch grows when it would have, so that it draws on the shared random stream as before.
      if (stock.room) stock.room(n);
      return true;
    } catch (e) { drop(e); return false; }
  }

  function joints(c) {
    const a = c.a, b = c.b, e = c.e;
    const za = a[2] <= 0.01 ? 0 : a[2] >= 0.99 ? 1 : a[2], zb = b[2] <= 0.01 ? 0 : b[2] >= 0.99 ? 1 : b[2], w = a[3] >= 0.99 ? 1 : a[3];
    const a0 = a[0] * J, a1 = a[1] * J, b0 = b[0] * J, b1 = b[1] * J;
    const k0 = (1 - za) * w, k1 = za * w, k2 = (1 - zb) * (1 - w), k3 = zb * (1 - w);
    for (let i = 0; i < J; i++) L[i] = table[a0 + i] * k0 + table[a1 + i] * k1 + (w < 1 ? table[b0 + i] * k2 + table[b1 + i] * k3 : 0);
    for (let i = 0; i < J; i += 3) {
      const x = L[i], y = L[i + 1], z = L[i + 2];
      P[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
      P[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13] - c.sunk;
      P[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
  }

  function ground(x, z, c) {
    let g = groundAt(x, z);
    if (!Number.isFinite(g)) throw new Error('no ground');
    if (c.F && c.F.floor) { const f = c.F.floor(x, z); if (f > g) g = f; }
    else g += c.rise;
    return g;
  }
  function under(s, u, v) {
    const fu = clamp((u - s.a0) / (s.a1 - s.a0)) * 4, fv = clamp((v - s.b0) / (s.b1 - s.b0)) * 4;
    const i = Math.min(3, fu | 0), j = Math.min(3, fv | 0), x = fu - i, y = fv - j, q = j * 5 + i, g = s.g;
    return (g[q] * (1 - x) + g[q + 1] * x) * (1 - y) + (g[q + 5] * (1 - x) + g[q + 6] * x) * y;
  }

  const bb = [0, 0, 0, 0];
  function bounds(s, c, k, old) {
    let a0 = 9, a1 = -9, b0 = 9, b1 = -9;
    for (let i = 0; i < NP; i++) {
      const x = P[i * 3] - s.ox, z = P[i * 3 + 2] - s.oz, u = x * s.ax + z * s.az, v = x * s.az - z * s.ax;
      const m = (i === BUTT || i === MUZZLE ? 0.25 : i < 5 ? 0.42 : 0.32) * k;
      if (u - m < a0) a0 = u - m;
      if (u + m > a1) a1 = u + m;
      if (v - m < b0) b0 = v - m;
      if (v + m > b1) b1 = v + m;
    }
    if (old) for (let j = 0; j < 4; j++) {
      const cx = j & 1 ? 0.5 : -0.5, cz = j & 2 ? 0.5 : -0.5, e = c.s;
      const x = e[12] + e[0] * cx + e[8] * cz - s.ox, z = e[14] + e[2] * cx + e[10] * cz - s.oz;
      const u = x * s.ax + z * s.az, v = x * s.az - z * s.ax;
      if (u < a0) a0 = u;
      if (u > a1) a1 = u;
      if (v < b0) b0 = v;
      if (v > b1) b1 = v;
    }
    bb[0] = a0; bb[1] = a1; bb[2] = b0; bb[3] = b1;
  }

  function fit(s, c, k, left) {
    const e = c.e, K = s.e, scale = Math.hypot(e[0], e[1], e[2]);
    const up = 0.6 * (1 - sm(c.flat * 1.2)), wantOld = k < 0.999 || up > 0.01;
    let moved = !s.laid || s.px !== K[12] || s.pz !== K[14], stirred = Math.abs(s.k - k) > 0.02 || Math.abs(s.left - left) > 0.02 || Math.abs(s.flat - c.flat) > 0.02 || (s.k !== k && (k === 1 || k === 0)) || (s.left !== left && left === 1);
    const dx = e[12] - K[12], dz = e[14] - K[14], dy = e[13] - K[13], go = dx * dx + dz * dz, o = s.s * V, pa = pos.array, ua = uv.array;
    for (let i = 0; i < 16 && !moved; i++) if (Math.abs(e[i] - K[i]) > 0.004) moved = true;
    if (!moved && !stirred) {
      for (let i = 0; i < J; i++) if (Math.abs(P[i] - s.p[i]) > STILL) { stirred = true; break; }
      if (!stirred) return;
    }
    if (s.laid && go < 1 && Math.abs(s.k - k) < 0.1 && Math.abs(s.left - left) < 0.1) {
      // Men take turns. Between them a running man carries his shade along.
      const every = c.dist > 40 ? 3 : 2, bob = go > 1e-4 && c.flat < 0.05 ? 0.08 : 0.015, sudden = Math.abs(P[1] - s.p[1] - dy) > bob || Math.abs(P[13] - s.p[13] - dy) > bob || Math.abs(s.flat - c.flat) > 0.01;
      if (!sudden && ((frameNo + s.s) % every !== 0 || fits > MOST / 2)) {
        if (go > 1e-6) {
          const sx = e[12] - s.px, sz = e[14] - s.pz, sy = e[13] - s.py;
          for (let v = o * 3; v < (o + V) * 3; v += 3) { pa[v] += sx; pa[v + 1] += sy; pa[v + 2] += sz; }
          s.px = e[12]; s.py = e[13]; s.pz = e[14];
          if (s.s < lo) lo = s.s;
          if (s.s > hi) hi = s.s;
        }
        return;
      }
    }
    let keep = s.laid;
    if (keep && moved && go > 1e-6) {
      if (go > 4) keep = false;
      else { s.ox += dx; s.oz += dz; }
    }
    if (keep) {
      bounds(s, c, scale, wantOld);
      keep = bb[0] >= s.a0 && bb[1] <= s.a1 && bb[2] >= s.b0 && bb[3] <= s.b1 && (bb[1] - bb[0]) * (bb[3] - bb[2]) > 0.55 * (s.a1 - s.a0) * (s.b1 - s.b0);
    }
    if (!keep) {
      let ax = P[12] - (P[39] + P[48]) * 0.5, az = P[14] - (P[41] + P[50]) * 0.5;
      const l = Math.hypot(ax, az), hl = Math.hypot(e[8], e[10]) || 1;
      if (l > 0.6 * scale) { ax /= l; az /= l; } else { ax = e[8] / hl; az = e[10] / hl; }
      if (s.laid && s.ax * ax + s.az * az < 0) { ax = -ax; az = -az; }
      s.ax = ax; s.az = az; s.ox = P[0]; s.oz = P[2];
      bounds(s, c, scale, true);
      const pad = 0.12 * scale;
      s.a0 = bb[0] - pad; s.a1 = bb[1] + pad; s.b0 = bb[2] - pad; s.b1 = bb[3] + pad;
    }
    const da = (s.a1 - s.a0) / N, db = (s.b1 - s.b0) / N;
    if (!keep || moved) {
      for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
        const u = s.a0 + (i * (s.a1 - s.a0)) / 4, v = s.b0 + (j * (s.b1 - s.b0)) / 4;
        s.g[j * 5 + i] = ground(s.ox + s.ax * u + s.az * v, s.oz + s.az * u - s.ax * v, c);
      }
      const q = c.s, ix = 1 / Math.max(1e-5, q[0] * q[0] + q[2] * q[2]), iz = 1 / Math.max(1e-5, q[8] * q[8] + q[10] * q[10]);
      const lift = LIFT + Math.min(0.04, c.dist * 0.0005), g = s.g, per = N / 4;
      for (let j = 0; j <= N; j++) {
        const gj = Math.min(3, (j / per) | 0), fy = (j - gj * per) / per, b = s.b0 + j * db;
        for (let i = 0; i <= N; i++) {
          const gi = Math.min(3, (i / per) | 0), fx = (i - gi * per) / per, r = gj * 5 + gi;
          const v = j * (N + 1) + i, a = s.a0 + i * da;
          const x = s.ox + s.ax * a + s.az * b, z = s.oz + s.az * a - s.ax * b, rx = x - q[12], rz = z - q[14];
          pa[(o + v) * 3] = x; pa[(o + v) * 3 + 2] = z;
          pa[(o + v) * 3 + 1] = (g[r] * (1 - fx) + g[r + 1] * fx) * (1 - fy) + (g[r + 5] * (1 - fx) + g[r + 6] * fx) * fy + lift;
          const lx = (rx * q[0] + rz * q[2]) * ix, lz = (rx * q[8] + rz * q[10]) * iz;
          const rr = 512 * Math.sqrt(lx * lx + lz * lz), ri = rr | 0;
          s.o[v] = ri >= 256 ? 0 : OVAL[ri] + (OVAL[ri + 1] - OVAL[ri]) * (rr - ri);
        }
      }
      if (s.s < lo) lo = s.s;
      if (s.s > hi) hi = s.s;
    }
    for (let i = 0; i < 16; i++) K[i] = e[i];
    s.px = e[12]; s.py = e[13]; s.pz = e[14];
    s.p.set(P); s.k = k; s.left = left; s.flat = c.flat; s.laid = true;
    api.stats.fits++; fits++;

    // Far off the edges are kept a little wider, so that they do not crawl.
    const cell = Math.max(da, db), soft = Math.max(cell * 0.95, c.dist * 0.0018);
    wide.fill(0); core.fill(0);
    for (let l = 0; l < NL; l++) {
      const A = LIMBS[l][0] * 3, B = LIMBS[l][1] * 3, r = LIMBS[l][2] * scale, st = LIMBS[l][3];
      const u0 = (P[A] - s.ox) * s.ax + (P[A + 2] - s.oz) * s.az, v0 = (P[A] - s.ox) * s.az - (P[A + 2] - s.oz) * s.ax;
      const u1 = (P[B] - s.ox) * s.ax + (P[B + 2] - s.oz) * s.az, v1 = (P[B] - s.ox) * s.az - (P[B + 2] - s.oz) * s.ax;
      let ga = Math.max(0, P[A + 1] - under(s, u0, v0) - r * 0.8) / scale, gb = Math.max(0, P[B + 1] - under(s, u1, v1) - r * 0.8) / scale;
      // A man lying on a slope is held up by its high points.
      if (c.flat > 0.5) {
        const w = Math.min(1, (c.flat - 0.5) * 3);
        ga -= w * Math.min(0.25, Math.max(0, ga - Math.max(0, L[A + 1] - r * 0.8 / scale) - 0.02));
        gb -= w * Math.min(0.25, Math.max(0, gb - Math.max(0, L[B + 1] - r * 0.8 / scale) - 0.02));
      }
      if (ga > 0.9 && gb > 0.9) continue;
      const du = u1 - u0, dv = v1 - v0, il = 1 / Math.max(1e-5, du * du + dv * dv), dg = gb - ga;
      const w0 = Math.max(soft, (l === NL - 1 ? 0.08 : 0.14) * scale + r * 0.5), c0 = Math.max(soft * 0.8, 0.07 * scale + r * 0.4);
      const reach = r + w0 + Math.min(0.3, Math.max(ga, gb) * 0.4) * scale, r2 = reach * reach;
      const i0 = Math.max(1, Math.ceil((Math.min(u0, u1) - reach - s.a0) / da)), i1 = Math.min(N - 1, Math.floor((Math.max(u0, u1) + reach - s.a0) / da));
      const j0 = Math.max(1, Math.ceil((Math.min(v0, v1) - reach - s.b0) / db)), j1 = Math.min(N - 1, Math.floor((Math.max(v0, v1) + reach - s.b0) / db));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const pu = s.a0 + i * da - u0, pv = s.b0 + j * db - v0;
        const t = clamp((pu * du + pv * dv) * il), x = pu - du * t, z = pv - dv * t, d2 = x * x + z * z;
        if (d2 > r2) continue;
        const d = Math.sqrt(d2), gap = ga + dg * t, v = j * (N + 1) + i, q = Math.min(255, (gap * 128) | 0);
        const sw = st * EXPW[q] * (1 - sm((d - r * 0.85) / (w0 + Math.min(0.3, gap * 0.4) * scale)));
        const sc = st * EXPC[q] * (1 - sm((d - r * 0.8) / (c0 + gap * 0.6 * scale)));
        if (sw > wide[v]) wide[v] = sw;
        if (sc > core[v]) core[v] = sc;
      }
    }
    const old = stock.mesh.material.opacity / OPACITY, fade = sm(left);
    for (let v = 0; v < V; v++) {
      const w = wide[v] * 0.65, h = core[v] * 0.65, b = s.o[v] * old;
      const f = Math.max(w + h - w * h, b * up) * fade;
      ua[(o + v) * 2] = uOf(b + (f - b) * k);
    }
    if (s.s < loU) loU = s.s;
    if (s.s > hiU) hiU = s.s;
  }

  const byRank = (a, b) => a.rank - b.rank;
  function end(open, dt) {
    if (!open) { hide(); return; }
    if (!live) { hide(); return; }
    live = false;
    try {
      if (api.off || api.failed) { for (let i = 0; i < n; i++) { pool[i].done = true; late(pool[i].s); } n = 0; reset(); return; }
      frameNo++;
      step = Math.max(0, Math.min(0.1, dt || 0));
      cands.length = 0;
      for (let i = 0; i < n; i++) { cands.push(pool[i]); pool[i].m.want = 1; }
      const many = n > MOST || (crowded && n > MOST - SPARE);
      if (many) {
        cands.sort(byRank);
        const k = MOST - SPARE, cut = cands[k].rank;
        for (let i = 0; i < n; i++) cands[i].m.want = i < k ? sm((cut - cands[i].rank) / 4) : 0;
      }
      const by = step / EASE;
      for (let i = 0; i < n; i++) {
        const m = cands[i].m;
        if (fresh || (!m.slot && m.cut !== frameNo - 1 && !many)) m.crowd = m.want;
        else {
          if (!m.slot) m.crowd = m.cut === frameNo - 1 ? 0 : m.want;
          m.crowd = m.crowd < m.want ? Math.min(m.want, m.crowd + by) : Math.max(m.want, m.crowd - by);
        }
        m.seen = frameNo;
      }
      crowded = many;
      for (let i = 0; i < MOST; i++) {
        const m = slots[i].owner;
        if (m && (m.seen !== frameNo || m.crowd <= 0.001)) release(slots[i]);
      }
      fits = 0;
      for (let i = 0; i < n; i++) {
        const c = cands[i], m = c.m;
        if (!m.slot && m.crowd > 0.001 && free.length) { m.slot = free.pop(); m.slot.owner = m; }
        if (!m.slot) { m.cut = frameNo; c.done = true; late(c.s); continue; }
        joints(c);
        fit(m.slot, c, (1 - sm((c.dist - NEAR) / (FAR - NEAR))) * m.crowd, c.left);
      }
      for (let i = 0; i < n; i++) cands[i].done = true;
      let top = MOST;
      while (top > 0 && !slots[top - 1].owner) top--;
      mesh.geometry.setDrawRange(0, top * N * N * 6);
      if (hi >= lo) { pos.clearUpdateRanges(); pos.addUpdateRange(lo * V * 3, (hi - lo + 1) * V * 3); pos.needsUpdate = true; }
      if (hiU >= loU) { uv.clearUpdateRanges(); uv.addUpdateRange(loU * V * 2, (hiU - loU + 1) * V * 2); uv.needsUpdate = true; }
      mesh.visible = top > 0;
      api.stats.men = MOST - free.length;
      api.stats.tris = top * N * N * 2;
      api.stats.frames++;
      fresh = false;
      n = 0;
    } catch (e) { drop(e); }
  }

  function leave() { n = 0; live = false; eye = null; reset(); }

  const api = (D.AirLain = {
    N, MOST, NEAR, FAR, off, failed: false,
    stats: { men: 0, fits: 0, frames: 0, prepared: 0, tris: 0, error: '' },
    prepare, begin, shade, end, leave, drop,
    probe: () => mesh,
    _: { oval, uOf, LUT, LIMBS, table: () => table, slots, J },
  });
})(typeof window !== 'undefined' ? window : globalThis);
