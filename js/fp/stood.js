/* global Dune2 */
/**
 * The shade on the sand under men on their feet or knees, in the tank view.
 *
 * One soft oval used to sit under a man's hips. Here that same shade follows his boots, knees
 * and legs: dark and narrow where they touch the sand, wider and fainter as a foot lifts.
 * When he lies down or falls it blends into the shade of js/fp/lain.js, which is left as it was.
 *
 * Only the geometry of the existing `soldierShade` is swapped, and only inside the frame the
 * tank view draws. Its material, the bones and the rifle are left alone.
 * `D.FPStood.off = true` or ?stood=0 restores the oval. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const N = 26; // cells along each side, as in lain.js
  const V = (N + 1) * (N + 1);
  const MOST = 28; // men at once
  const FITS = 3; // refits in one frame, unless a man has waited longer
  const SPARE = 4; // of them, kept in a crowd for those fading out
  const EASE = 0.3; // seconds to fade in or out in a crowd
  const NEAR = 44, FAR = 60; // apparent metres over which the oval returns
  const LIFT = 0.022;
  const WIDE = 0.88, CORE = 0.8; // strengths of the two layers // metres above the sand
  const STILL = 0.01;
  const BONES = ['Hips', 'Chest', 'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot', 'LeftHand', 'RightHand'];
  const LHEEL = 10, LTOE = 11, RHEEL = 12, RTOE = 13, BUTT = 14, MUZZLE = 15, NP = 16;
  // From, to, radius, strength, height of the joint above the underside of the limb.
  const LIMBS = [
    [LHEEL, LTOE, 0.065, 1, 0.02], [RHEEL, RTOE, 0.065, 1, 0.02],
    [3, 4, 0.07, 0.95, 0.1], [6, 7, 0.07, 0.95, 0.1],
    [2, 3, 0.1, 0.95, 0.1], [5, 6, 0.1, 0.95, 0.1],
    [2, 5, 0.14, 0.9, 0.12], [0, 1, 0.17, 0.8, 0.14],
    [8, 8, 0.06, 0.9, 0.06], [9, 9, 0.06, 0.9, 0.06],
    [BUTT, MUZZLE, 0.04, 0.8, 0.04],
  ];
  const NL = LIMBS.length;

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('stood') === '0'; } catch (e) { off = false; }
  let seed = 267;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** three.js draws on the shared random stream for its ids; keep those draws apart. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
  const LUT = new Float32Array(257);
  for (let i = 0; i <= 256; i++) {
    const q = 0.5 - Math.sin(Math.asin(1 - (2 * i) / 256) / 3);
    const r = i === 0 ? 1.01 : i === 256 ? 0.12 : 1 - q / 1.2;
    LUT[i] = 0.5 + (r * 31.5) / 64;
  }
  const uOf = (a) => {
    const f = clamp(a) * 256, i = f >= 255 ? 255 : f | 0;
    return LUT[i] + (LUT[i + 1] - LUT[i]) * (f - i);
  };
  const oval = (r) => sm((1 - r) * 1.2);
  const EXPW = new Float32Array(256), EXPC = new Float32Array(256);
  for (let i = 0; i < 256; i++) { EXPW[i] = Math.exp((-i / 128) * 3); EXPC[i] = Math.exp((-i / 128) * 8); }

  let T = null, inv = null, fwd = null, index = null;
  let made = 0, frameNo = 0, terrain = null, units = null, zoom = 1, step = 0, armed = false, hooked = false, fresh = true, crowded = false;
  let cosView = 0, tanView = 1, camX = 0, camY = 0, camZ = 0, stretch = 0, vu = 0, vv = 0, pu0 = 0, pv0 = 0;
  const pool = [], free = [], lent = [], cands = [];
  const men = new WeakMap(), active = new Set();
  const seg = new Float32Array(NL * 8);
  const P = new Float32Array(NP * 3), G = new Float32Array(NP), wide = new Float32Array(V), core = new Float32Array(V);
  const now = () => (global.performance && global.performance.now ? global.performance.now() : 0);

  function make() {
    const g = new T.BufferGeometry();
    const pos = new T.BufferAttribute(new Float32Array(V * 6), 3).setUsage(T.DynamicDrawUsage);
    const uv = new T.BufferAttribute(new Float32Array(V * 4), 2).setUsage(T.DynamicDrawUsage);
    const nor = new Float32Array(V * 6);
    for (let i = 0; i < V * 2; i++) { nor[i * 3 + 1] = 1; uv.array[i * 2] = LUT[0]; uv.array[i * 2 + 1] = 0.5; }
    g.setAttribute('position', pos);
    g.setAttribute('normal', new T.BufferAttribute(nor, 3));
    g.setAttribute('uv', uv);
    g.setIndex(index);
    g.boundingSphere = new T.Sphere(new T.Vector3(), 3);
    return { g, pos, uv, owner: null, g0: new Float32Array(V), o: new Float32Array(V), e: new Float64Array(16), laid: false, terrain: null, ax: 1, az: 0, ox: 0, oz: 0, a0: 0, a1: 0, b0: 0, b1: 0, joined: false, ver: -1, jslot: null };
  }

  function prepare(three) {
    if (api.off || api.failed) return false;
    hook();
    if (three) T = three;
    if (!T && global.THREE) T = global.THREE;
    if (!T) return false;
    if (pool.length === MOST) return true;
    own(() => {
      if (!index) {
        const I = [];
        for (let l = 0; l < 2; l++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
          const a = l * V + j * (N + 1) + i, b = a + N + 1;
          I.push(a, a + 1, b, a + 1, b + 1, b);
        }
        index = new T.BufferAttribute(new Uint16Array(I), 1);
        inv = new T.Matrix4(); fwd = new T.Vector3();
      }
      while (pool.length < MOST) { const p = make(); pool.push(p); free.push(p); }
    });
    api.stats.prepared = pool.length;
    return true;
  }

  function state(s) {
    let M = men.get(s);
    if (M !== undefined) return M;
    if (!s.model || !s.holder || !s.shade || s.shade.name !== 'soldierShade') return null;
    const bones = BONES.map((n) => s.model.getObjectByName(n));
    if (bones.some((b) => !b)) { men.set(s, null); return null; }
    let reach = 0.8;
    const gun = s.rifle;
    if (gun && gun.geometry) {
      if (!gun.geometry.boundingBox) gun.geometry.computeBoundingBox();
      reach = Math.min(1.2, gun.geometry.boundingBox.max.z - (s.heavy ? 0.05 : 0.25));
    }
    const chain = [];
    let legs = 0;
    for (let i = 0; i < bones.length; i++) {
      const up = [];
      for (let o = bones[i]; o && o !== s.holder; o = o.parent) if (!chain.includes(o)) up.push(o);
      for (let k = up.length - 1; k >= 0; k--) chain.push(up[k]);
      if (i === 7) legs = chain.length;
    }
    M = { s, bones, chain, legs, reach, seenFit: 0, slot: null, d: 0, rank: 0, k: 0, seen: 0, geo: null, p: new Float32Array(NP * 3), k0: new Float64Array(20), fitted: 0, crowd: 1, cut: -9, want: 1, id: made++, L: null, held: 0, ax: 0, az: 1, w: 0 };
    men.set(s, M);
    return M;
  }

  function put(i, o, x, y, z) {
    const e = o.matrixWorld.elements;
    P[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    P[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    P[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  function pose(M) {
    const s = M.s, C = M.chain;
    s.holder.updateWorldMatrix(true, false);
    for (let i = 0; i < M.legs; i++) { const o = C[i]; if (o.matrixAutoUpdate) o.updateMatrix(); o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix); }
    s.shade.updateMatrix();
    s.shade.matrixWorld.multiplyMatrices(s.shade.parent.matrixWorld, s.shade.matrix);
    // Hands and rifle held high are not followed.
    M.high = M.bones[1].matrixWorld.elements[13] - s.shade.matrixWorld.elements[13] > 1.15;
    if (M.high) return;
    for (let i = M.legs; i < C.length; i++) { const o = C[i]; if (o.matrixAutoUpdate) o.updateMatrix(); o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix); }
    if (s.rifle) s.rifle.updateWorldMatrix(true, false);
  }
  function read(M) {
    const B = M.bones, s = M.s;
    for (let i = 0; i < 10; i++) {
      const e = B[i < 8 || !M.high ? i : 1].matrixWorld.elements;
      P[i * 3] = e[12]; P[i * 3 + 1] = e[13]; P[i * 3 + 2] = e[14];
    }
    put(LHEEL, B[4], 0.01, -0.1, -0.04);
    put(LTOE, B[4], 0.02, -0.1, 0.18);
    put(RHEEL, B[7], -0.01, -0.1, -0.04);
    put(RTOE, B[7], -0.02, -0.1, 0.18);
    const gun = s.rifle;
    if (gun && gun.visible && !M.high) { put(BUTT, gun, 0, 0.02, -0.3); put(MUZZLE, gun, 0, 0.06, M.reach); } else { put(BUTT, B[1], 0, 0, 0); put(MUZZLE, B[1], 0, 0, 0); }
  }

  let bowl = null; // js/fp/cratermen.js, under a man in a crater
  const ground = (x, z, y) => {
    if (!terrain || !terrain.heightAt) return y;
    const g = terrain.heightAt(x, z);
    if (!Number.isFinite(g)) throw new Error('no ground');
    return bowl ? g + bowl(x, z) : g;
  };
  const PROBES = [V >> 1, 6 * (N + 1) + 6, 6 * (N + 1) + 20, 20 * (N + 1) + 6, 20 * (N + 1) + 20];
  function dug(slot) {
    for (let n = 0; n < PROBES.length; n++) {
      const c = PROBES[n], u = slot.a0 + ((c % (N + 1)) * (slot.a1 - slot.a0)) / N, v = slot.b0 + (((c / (N + 1)) | 0) * (slot.b1 - slot.b0)) / N;
      if (Math.abs(ground(slot.ox + slot.ax * u + slot.az * v, slot.oz + slot.az * u - slot.ax * v, slot.g0[c]) - slot.g0[c]) > 0.01) return true;
    }
    return false;
  }
  function shifted(M, tol) {
    const e = M.s.shade.matrixWorld.elements, K = M.k0;
    for (let i = 0; i < 16; i++) if (Math.abs(e[i] - K[i + 4]) > tol) return true;
    return false;
  }
  function moved(M, k, far, tol) {
    const K = M.k0;
    if (Math.abs(K[0] - k) > 0.03 || (K[0] !== k && (k === 0 || k === 1)) || Math.abs(K[1] - far) > 0.08 || Math.abs(K[2] - M.graze) > 0.08) return true;
    if (shifted(M, 0.005)) return true;
    for (let i = 0; i < NP * 3; i++) {
      const j = (i / 3) | 0;
      if ((j >= 8 && j < 10) || j >= BUTT || j === 1) { if (P[j * 3 + 1] - P[LHEEL * 3 + 1] > 0.6 && M.p[j * 3 + 1] - M.p[LHEEL * 3 + 1] > 0.6) continue; }
      if (Math.abs(P[i] - M.p[i]) > tol) return true;
    }
    return false;
  }

  let ax = 1, az = 0, ox = 0, oz = 0, a0 = 0, a1 = 0, b0 = 0, b1 = 0;
  /** Seen at a grazing angle, the shade is drawn out along the view and brought forward by its lift. */
  function view(M) {
    const dx = P[0] - camX, dz = P[2] - camZ, l = Math.hypot(dx, dz) || 1;
    vu = (dx * ax + dz * az) / l; vv = (dx * az - dz * ax) / l;
    stretch = 0.4 * M.graze;
    pu0 = vu * M.pull; pv0 = vv * M.pull;
  }
  function bounds(M, far) {
    a0 = b0 = 9; a1 = b1 = -9;
    view(M);
    for (let i = 0; i < NL; i++) {
      const L = LIMBS[i], A = L[0] * 3, B = L[1] * 3, r = L[2], o = i * 8;
      const ga = Math.max(0, P[A + 1] - G[L[0]] - L[4] - 0.015), gb = Math.max(0, P[B + 1] - G[L[1]] - L[4] - 0.015);
      const ua = (P[A] - ox) * ax + (P[A + 2] - oz) * az - pu0, va = (P[A] - ox) * az - (P[A + 2] - oz) * ax - pv0;
      const ub = (P[B] - ox) * ax + (P[B + 2] - oz) * az - pu0, vb = (P[B] - ox) * az - (P[B + 2] - oz) * ax - pv0;
      seg[o] = ua; seg[o + 1] = va; seg[o + 2] = ub - ua; seg[o + 3] = vb - va;
      const al = (seg[o + 2] * vu + seg[o + 3] * vv) * stretch, mu = seg[o + 2] - vu * al, mv = seg[o + 3] - vv * al;
      seg[o + 4] = 1 / Math.max(1e-5, mu * mu + mv * mv);
      seg[o + 5] = ga; seg[o + 6] = gb - ga;
      seg[o + 7] = (i === NL - 1 && (M.high || !(M.s.rifle && M.s.rifle.visible))) || (i >= 8 && M.high) || Math.min(ga, gb) > 0.8 ? 0 : L[3];
      if (i >= 8 && seg[o + 7] === 0) continue;
      for (let j = 0; j < 2; j++) {
        const g = j ? gb : ga;
        if (i >= 8 && g > 0.6) continue;
        const u = j ? ub : ua, v = j ? vb : va, m = r + 0.21 + 0.1 * far + Math.min(0.2, g * 0.4);
        const ma = m * (1 + (Math.abs(vu) * stretch) / (1 - stretch)), mb = m * (1 + (Math.abs(vv) * stretch) / (1 - stretch));
        if (u - ma < a0) a0 = u - ma;
        if (u + ma > a1) a1 = u + ma;
        if (v - mb < b0) b0 = v - mb;
        if (v + mb > b1) b1 = v + mb;
      }
    }
    const hu = (P[0] - ox) * ax + (P[2] - oz) * az - pu0, hv = (P[0] - ox) * az - (P[2] - oz) * ax - pv0;
    a0 = Math.min(a0, hu - 0.5); a1 = Math.max(a1, hu + 0.5); b0 = Math.min(b0, hv - 0.5); b1 = Math.max(b1, hv + 0.5);
  }

  function paint(far, da, db) {
    wide.fill(0); core.fill(0);
    const ida = 1 / da, idb = 1 / db, ka = 1 + (Math.abs(vu) * stretch) / (1 - stretch), kb = 1 + (Math.abs(vv) * stretch) / (1 - stretch);
    for (let n = 0; n < NL; n++) {
      const o = n * 8, r = LIMBS[n][2], s = seg[o + 7];
      if (!s) continue;
      const ua = seg[o], va = seg[o + 1], du = seg[o + 2], dv = seg[o + 3], ga = seg[o + 5], dg = seg[o + 6], il = seg[o + 4];
      const al = (du * vu + dv * vv) * stretch, mu = du - vu * al, mv = dv - vv * al;
      const w0 = (n === NL - 1 ? 0.1 : 0.18) + r * 0.4 + 0.1 * far, c0 = 0.08 + r * 0.3 + 0.08 * far;
      const reach = r + w0 + Math.min(0.2, Math.max(ga, ga + dg) * 0.4);
      const i0 = Math.max(1, Math.ceil((Math.min(ua, ua + du) - reach * ka - a0) * ida)), i1 = Math.min(N - 1, Math.floor((Math.max(ua, ua + du) + reach * ka - a0) * ida));
      const j0 = Math.max(1, Math.ceil((Math.min(va, va + dv) - reach * kb - b0) * idb)), j1 = Math.min(N - 1, Math.floor((Math.max(va, va + dv) + reach * kb - b0) * idb));
      const r2 = reach * reach, rc = r * (0.9 + 0.2 * far);
      for (let j = j0; j <= j1; j++) {
        const pv = b0 + j * db - va;
        for (let i = i0; i <= i1; i++) {
          const pu = a0 + i * da - ua, pl = (pu * vu + pv * vv) * stretch, qu = pu - vu * pl, qv = pv - vv * pl;
          const t = clamp((qu * mu + qv * mv) * il);
          const x = qu - mu * t, z = qv - mv * t, d2 = x * x + z * z;
          if (d2 > r2) continue;
          const d = Math.sqrt(d2), gap = ga + dg * t, c = j * (N + 1) + i, q = Math.min(255, (gap * 128) | 0);
          const sw = s * EXPW[q] * (1 - sm((d - r) / (w0 + Math.min(0.2, gap * 0.4))));
          const sc = s * EXPC[q] * (1 - sm((d - rc) / (c0 + gap * 0.5)));
          if (sw > wide[c]) wide[c] = sw;
          if (sc > core[c]) core[c] = sc;
        }
      }
    }
    // A faint share of the sky hidden by the body above, so that a runner in mid-air is still held.
    const hu = (P[0] - ox) * ax + (P[2] - oz) * az - pu0, hv = (P[0] - ox) * az - (P[2] - oz) * ax - pv0;
    const i0 = Math.max(1, Math.ceil((hu - 0.5 - a0) * ida)), i1 = Math.min(N - 1, Math.floor((hu + 0.5 - a0) * ida));
    const j0 = Math.max(1, Math.ceil((hv - 0.5 - b0) * idb)), j1 = Math.min(N - 1, Math.floor((hv + 0.5 - b0) * idb));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = a0 + i * da - hu, z = b0 + j * db - hv, c = j * (N + 1) + i;
      const sw = 0.3 * (1 - sm(Math.sqrt(x * x + z * z) / 0.5));
      if (sw > wide[c]) wide[c] = sw;
    }
  }

  function lay(slot, base) {
    const g0 = slot.g0, da = (slot.a1 - slot.a0) / N, db = (slot.b1 - slot.b0) / N;
    for (let j = 0; j <= N; j += 2) for (let i = 0; i <= N; i += 2) {
      const u = slot.a0 + i * da, v = slot.b0 + j * db;
      g0[j * (N + 1) + i] = ground(ox + ax * u + az * v, oz + az * u - ax * v, base);
    }
    // Where the sand bends, as on a crater rim, every vertex is sampled.
    let bend = 0;
    for (let j = 2; j < N; j += 2) for (let i = 2; i < N; i += 2) {
      const c = j * (N + 1) + i;
      const b = Math.max(Math.abs(g0[c - 2] + g0[c + 2] - 2 * g0[c]), Math.abs(g0[c - 2 * (N + 1)] + g0[c + 2 * (N + 1)] - 2 * g0[c]));
      if (b > bend) bend = b;
    }
    const fine = bend > 0.01;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      if (!(i & 1) && !(j & 1)) continue;
      const c = j * (N + 1) + i;
      if (fine) {
        const u = slot.a0 + i * da, v = slot.b0 + j * db;
        g0[c] = ground(ox + ax * u + az * v, oz + az * u - ax * v, base);
      } else if (i & 1 && j & 1) g0[c] = 0.25 * (g0[c - N - 2] + g0[c - N] + g0[c + N] + g0[c + N + 2]);
      else if (i & 1) g0[c] = 0.5 * (g0[c - 1] + g0[c + 1]);
      else g0[c] = 0.5 * (g0[c - N - 1] + g0[c + N + 1]);
    }
    if (fine) {
      for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) {
        const c = j * (N + 1) + i, b = Math.max(0, 2 * g0[c] - g0[c - 1] - g0[c + 1], 2 * g0[c] - g0[c - N - 1] - g0[c + N + 1]);
        wide[c] = Math.min(0.02, b * 0.5);
      }
      for (let j = 1; j < N; j++) for (let i = 1; i < N; i++) g0[j * (N + 1) + i] += wide[j * (N + 1) + i];
    }
    slot.laid = false;
  }

  function place(M, slot, base) {
    const sh = M.s.shade, e = sh.matrixWorld.elements, pos = slot.pos.array;
    inv.copy(sh.matrixWorld).invert();
    const ie = inv.elements, lift = LIFT + Math.min(0.02, M.d * 0.0004);
    const da = (a1 - a0) / N, db = (b1 - b0) / N;
    let low = 9, high = -9;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const c = j * (N + 1) + i, u = a0 + i * da, v = b0 + j * db;
      const x = ox + ax * u + az * v, z = oz + az * u - ax * v, y = slot.g0[c] + lift;
      const lx = ie[0] * x + ie[4] * y + ie[8] * z + ie[12], ly = ie[1] * x + ie[5] * y + ie[9] * z + ie[13], lz = ie[2] * x + ie[6] * y + ie[10] * z + ie[14];
      pos[c * 3] = pos[(c + V) * 3] = lx;
      pos[c * 3 + 1] = pos[(c + V) * 3 + 1] = ly;
      pos[c * 3 + 2] = pos[(c + V) * 3 + 2] = lz;
      if (ly < low) low = ly;
      if (ly > high) high = ly;
    }
    slot.pos.needsUpdate = true;
    const cu = (a0 + a1) / 2, cv = (b0 + b1) / 2, mx = ox + ax * cu + az * cv, mz = oz + az * cu - ax * cv;
    const bs = slot.g.boundingSphere;
    bs.center.set(mx, ground(mx, mz, base), mz).applyMatrix4(inv);
    const sc = Math.min(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[8], e[9], e[10])) || 1;
    bs.radius = (Math.hypot(a1 - a0, b1 - b0) * 0.6) / sc + (high - low) + 0.3;
    for (let i = 0; i < 16; i++) slot.e[i] = e[i];
    slot.laid = true; slot.oval = false;
  }

  function fit(M, k, far) {
    const sh = M.s.shade, slot = M.slot, e = sh.matrixWorld.elements, K = M.k0, base = e[13];
    const same = slot.owner === M && !slot.joined;
    const dugMen = D.FPCraterMen, ver = dugMen ? dugMen.under(M.s) : 0, dugUp = same && (ver !== (slot.bowl || 0) || ((frameNo + M.id) % 6 === 0 && dug(slot)));
    slot.bowl = ver; bowl = ver ? dugMen.shade : null;
    if (same && !dugUp && !moved(M, k, far, STILL + 0.01 * far)) return;
    slot.owner = M; slot.joined = false; slot.jslot = null;
    K[0] = k; K[1] = far; K[2] = M.graze;
    for (let i = 0; i < 16; i++) K[i + 4] = e[i];
    M.p.set(P);
    M.fitted = frameNo;
    api.stats.fits++;
    for (let i = 0; i < NP; i++) G[i] = M.high && (i === 8 || i === 9 || i >= BUTT) ? G[1] : ground(P[i * 3], P[i * 3 + 2], base);
    ax = slot.ax; az = slot.az; ox = slot.ox; oz = slot.oz;
    const span = (old) => {
      bounds(M, far);
      if (old) for (let j = 0; j < 4; j++) {
        const cx = j & 1 ? 0.6 : -0.6, cz = j & 2 ? 0.725 : -0.725;
        const x = e[12] + e[0] * cx + e[8] * cz - ox, z = e[14] + e[2] * cx + e[10] * cz - oz;
        const u = x * ax + z * az, v = x * az - z * ax;
        a0 = Math.min(a0, u - 0.05); a1 = Math.max(a1, u + 0.05); b0 = Math.min(b0, v - 0.05); b1 = Math.max(b1, v + 0.05);
      }
    };
    // The grid stays where it is while he stirs inside it, so that planted boots keep still.
    let keep = same && !dugUp && slot.terrain === terrain;
    if (keep) {
      span(k < 1);
      keep = a0 >= slot.a0 && a1 <= slot.a1 && b0 >= slot.b0 && b1 <= slot.b1 && (a1 - a0) * (b1 - b0) > 0.55 * (slot.a1 - slot.a0) * (slot.b1 - slot.b0);
    }
    if (!keep) {
      const hl = Math.hypot(e[8], e[10]) || 1;
      ax = e[8] / hl; az = e[10] / hl;
      if (M.ax * ax + M.az * az < 0) { ax = -ax; az = -az; }
      M.ax = ax; M.az = az;
      ox = P[0]; oz = P[2];
      span(k < 1);
      const pad = M.s.mps > 0.3 ? 0.3 : 0.12;
      // Stepped sizes keep the cells alike from one grid to the next.
      const ha = Math.ceil((a1 - a0 + 2 * pad) / 0.26) * 0.13, hb = Math.ceil((b1 - b0 + 2 * pad) / 0.26) * 0.13;
      const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
      slot.ax = ax; slot.az = az; slot.ox = ox; slot.oz = oz; slot.terrain = terrain;
      slot.a0 = ca - ha; slot.a1 = ca + ha; slot.b0 = cb - hb; slot.b1 = cb + hb;
      lay(slot, base);
    }
    a0 = slot.a0; a1 = slot.a1; b0 = slot.b0; b1 = slot.b1;
    let relaid = !slot.laid;
    for (let i = 0; i < 16 && !relaid; i++) if (Math.abs(e[i] - slot.e[i]) > 1e-5) relaid = true;
    if (relaid) place(M, slot, base);
    if (k < 1 && !slot.oval) {
      const pos = slot.pos.array;
      for (let c = 0; c < V; c++) slot.o[c] = oval(Math.sqrt((pos[c * 3] * pos[c * 3]) / 0.36 + (pos[c * 3 + 2] * pos[c * 3 + 2]) / 0.525625));
      slot.oval = true;
    }
    paint(far, (a1 - a0) / N, (b1 - b0) / N);
    const uv = slot.uv.array;
    for (let c = 0; c < V; c++) {
      const w = wide[c] * WIDE;
      uv[c * 2] = uOf(k < 1 ? slot.o[c] + (w - slot.o[c]) * k : w);
      uv[(c + V) * 2] = uOf(core[c] * CORE * k);
    }
    slot.uv.needsUpdate = true;
  }

  /** While lain.js takes a man over, its oval share is replaced by this shade on a copy of its grid. */
  function join(M, k, far) {
    const L = M.L, ls = L.slot, slot = M.slot, K = M.k0, e = M.s.shade.matrixWorld.elements;
    const same = slot.owner === M && slot.joined && slot.jslot === ls;
    const ver = ls.uv.version;
    bowl = D.FPCraterMen && D.FPCraterMen.under(M.s) ? D.FPCraterMen.shade : null;
    if (same && slot.ver === ver && !moved(M, k, far, STILL + 0.01 * far)) return;
    slot.owner = M; slot.joined = true; slot.jslot = ls; slot.ver = ver; slot.laid = false;
    K[0] = k; K[1] = far; K[2] = M.graze;
    for (let i = 0; i < 16; i++) K[i + 4] = e[i];
    M.p.set(P);
    M.fitted = frameNo;
    api.stats.fits++;
    for (let i = 0; i < NP; i++) G[i] = ground(P[i * 3], P[i * 3 + 2], e[13]);
    ax = ls.ax; az = ls.az; ox = ls.ox; oz = ls.oz;
    bounds(M, far);
    a0 = ls.a0; a1 = ls.a1; b0 = ls.b0; b1 = ls.b1;
    slot.pos.array.set(ls.pos.array);
    slot.pos.needsUpdate = true;
    slot.g.boundingSphere.copy(ls.g.boundingSphere);
    paint(far, (a1 - a0) / N, (b1 - b0) / N);
    const lk = L.k0[0], old = L.k0[1], fade = L.k0[2], kw = 0.92 * lk, kc = 0.8 * lk * fade, uv = slot.uv.array;
    for (let c = 0; c < V; c++) {
      const w = (ls.o[c] + (wide[c] * WIDE - ls.o[c]) * k) * old;
      const a = Math.max(ls.w[c] * kw, w);
      uv[c * 2] = uOf(a * fade);
      uv[(c + V) * 2] = uOf(Math.max(ls.c[c] * kc, core[c] * CORE * k * old * fade));
    }
    slot.uv.needsUpdate = true;
  }

  function shown(o) {
    let p = o;
    for (; p.parent; p = p.parent) if (!p.visible) return false;
    return p.visible && !!p.isScene;
  }
  function release(M) {
    if (!M.slot) return;
    M.slot.owner = null;
    free.push(M.slot);
    M.slot = null;
  }

  function consider(M, cam, lain) {
    const s = M.s, sh = s.shade, e = s.holder.matrixWorld.elements;
    const dx = e[12] - cam.x, dz = e[14] - cam.z, d = Math.hypot(dx, dz);
    const fade = 1 - sm((d / zoom - NEAR) / (FAR - NEAR));
    if (fade <= 0) return;
    if (d > 4 && (dx * fwd.x + dz * fwd.z + 3) / d < cosView) return;
    const L = lain && lain._.men().get(s);
    let k = fade, J = null;
    if (L && L.slot && L.slot.owner === L && sh.geometry === L.slot.g) {
      if (!(L.k0[1] > 0.002) || !L.slot.w) return;
      if (L.lain && M.held < frameNo - 1) return;
      J = L;
    } else {
      if (s.lain || !sh.geometry || !sh.geometry.attributes.uv || sh.geometry.attributes.position.count !== 4) return;
      const lead = s.mates ? s.mates[0] : s;
      const sighted = zoom > 1 && lead.farLife && lead.at && lead.at.near === false;
      if (!sh.visible && !sighted) return;
      if (lain) k *= 1 - lain._.lying(s);
      if (k <= 0.002) return;
    }
    if (!shown(s.model)) return;
    M.d = d; M.k = k; M.want = 1; M.L = J;
    const up = Math.max(0.05, (camY - e[13]) / Math.max(d, 1));
    M.graze = sm((0.22 - up) / 0.14);
    M.pull = Math.min(0.3, (LIFT + Math.min(0.02, d * 0.0004)) / up) * M.graze;
    // In a crowd the nearest are kept, and through the sight those near its middle.
    M.rank = d / zoom + (zoom > 1.15 ? (8 * Math.abs(dx * fwd.z - dz * fwd.x)) / (Math.max(d, 1) * tanView) : 0);
    cands.push(M);
  }
  const byD = (a, b) => a.rank - b.rank;

  function muster() {
    const many = cands.length > MOST || (crowded && cands.length > MOST - SPARE);
    if (many) {
      cands.sort(byD);
      const n = MOST - SPARE, cut = cands[n].rank;
      let w = n, spared = 0;
      for (let i = 0; i < n; i++) cands[i].want = sm((cut - cands[i].rank) / 3);
      for (let i = n; i < cands.length; i++) {
        const M = cands[i];
        if (M.slot && M.crowd > 0 && spared < SPARE) { M.want = 0; cands[w++] = M; spared++; } else M.cut = frameNo;
      }
      cands.length = w;
    }
    const by = step / EASE;
    for (let i = 0; i < cands.length; i++) {
      const M = cands[i];
      if (fresh || (!M.slot && M.cut !== frameNo - 1 && !many)) M.crowd = M.want;
      else {
        if (!M.slot) M.crowd = M.cut === frameNo - 1 ? 0 : M.want;
        M.crowd = M.crowd < M.want ? Math.min(M.want, M.crowd + by) : Math.max(M.want, M.crowd - by);
      }
      M.seen = frameNo;
    }
    crowded = many;
  }

  function clear() {
    for (const p of pool) if (p.owner) release(p.owner);
    active.clear();
    api.stats.men = 0;
    fresh = true;
  }

  function begin(camera) {
    end();
    if (!armed) return;
    armed = false;
    if (api.off || api.failed) { if (pool.length > free.length || active.size) clear(); return; }
    const t0 = now();
    try {
      if (!prepare(T)) return;
      frameNo++;
      camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z) || 1;
      fwd.x /= fl; fwd.z /= fl;
      const pe = camera.projectionMatrix && camera.projectionMatrix.elements;
      tanView = pe && pe[0] > 0 ? 1 / pe[0] : 1; cosView = Math.cos(Math.atan(tanView));
      const cam = camera.position, lain = D.FPLain;
      camX = cam.x; camY = cam.y; camZ = cam.z;
      cands.length = 0;
      if (units) for (const v of units.values()) {
        const ss = v.parts && v.parts.soldiers;
        if (!ss || !v.obj.visible) continue;
        const r = v.obj.position;
        if (Math.hypot(r.x - cam.x, r.z - cam.z) / zoom > FAR + 8) continue;
        for (let i = 0; i < ss.length; i++) {
          const s = ss[i], M = state(s);
          if (!M) continue;
          M.live = frameNo;
          consider(M, cam, lain);
        }
      }
      // Men who are falling, or waiting to fall beside a mate.
      for (const M of active) {
        if (M.live === frameNo) continue;
        const root = M.s.holder.parent;
        if (!root || !root.parent) { active.delete(M); continue; }
        consider(M, cam, lain);
      }
      muster();
      cands.sort(byD);
      for (let i = 0; i < pool.length; i++) { const o = pool[i].owner; if (o && o.seen !== frameNo) { release(o); active.delete(o); } }
      const f0 = api.stats.fits;
      for (let i = 0; i < cands.length; i++) {
        const M = cands[i];
        if (M.k * M.crowd <= 0.002) { M.cut = frameNo; release(M); active.delete(M); continue; }
        if (!M.slot) M.slot = free.pop();
        if (!M.slot) break;
        M.turn = frameNo;
      }
      // New men and runners are fitted first, and those who waited longest. Others carry their shade along for a frame or two.
      for (let pass = 0; pass < 3; pass++) for (let i = 0; i < cands.length; i++) {
        const M = cands[i], s = M.s;
        if (M.turn !== frameNo || M.seenFit === frameNo) continue;
        const kept = M.slot.owner === M && !M.L && !M.slot.joined, runs = s.mps > 0.3;
        const k = M.k * M.crowd, ad = M.d / zoom, far = sm((ad - 4) / 8);
        const every = runs ? (ad > 8 ? 2 : 1) : ad > 12 ? 3 : ad > 6 ? 2 : 1;
        const waited = frameNo - M.seenFit, free0 = kept && Math.abs(M.k0[0] - k) < 0.15 && (!D.FPCraterMen || D.FPCraterMen.under(s) === (M.slot.bowl || 0));
        const rank = !free0 || waited >= every + 2 ? 0 : runs ? 1 : 2;
        if (rank !== pass) continue;
        if (free0) {
          if (waited < every) continue;
          const fits = api.stats.fits - f0;
          if (fits >= FITS && waited < every + 2) continue;
          if (fits >= FITS + 2 && waited < every + 3) continue;
          if (fits >= FITS + 3 && waited < every + 5) continue;
        }
        pose(M);
        read(M);
        M.seenFit = frameNo;
        if (M.L) join(M, k, far); else fit(M, k, far);
      }
      for (let i = 0; i < cands.length; i++) {
        const M = cands[i];
        if (M.turn !== frameNo) continue;
        const sh = M.s.shade;
        M.held = frameNo;
        M.geo = sh.geometry;
        lent.push(M);
        active.add(M);
        sh.geometry = M.slot.g;
      }
      api.stats.men = lent.length;
      api.stats.frames++;
      fresh = false;
    } catch (e) { drop(e); }
    api.stats.ms += now() - t0;
  }

  function end() {
    for (let i = 0; i < lent.length; i++) lent[i].s.shade.geometry = lent[i].geo;
    lent.length = 0;
  }

  function drop(e) {
    end();
    clear();
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
  }

  function hook() {
    const F = D.FPFarFolk, S = D.FPSoldiers;
    if (hooked || !F || !S) return;
    hooked = true;
    const fr = F.frame, plant = S.plant;
    F.frame = function (three, camera, u, z, dt) {
      T = T || three;
      if (u !== units) clear();
      units = u; zoom = Math.max(1, z || 1);
      step = Math.max(0, Math.min(0.1, dt || 0));
      armed = true;
      return fr.apply(this, arguments);
    };
    S.plant = function (ss, root, t) { if (t) terrain = t; return plant.apply(this, arguments); };
  }

  const api = {
    N, MOST, NEAR, FAR, off, failed: false,
    stats: { men: 0, fits: 0, frames: 0, prepared: 0, ms: 0, error: '' },
    prepare, begin, end, drop,
    get lent() { return lent.length; },
    _: {
      men: () => men, oval, uOf, LUT, slots: pool,
      /** For inspection: shows the shade of before inside this same frame. */
      peek(on) { for (let i = 0; i < lent.length; i++) lent[i].s.shade.geometry = on ? lent[i].geo : lent[i].slot.g; },
    },
  };
  D.FPStood = api;
  hook();
})(typeof window !== 'undefined' ? window : globalThis);
