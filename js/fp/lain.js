/* global Dune2 */
/**
 * The shade on the sand under men who lie down, in the tank view.
 *
 * A man used to lose the shade under his feet on the first frame of his fall, so that he and
 * his rifle seemed laid over the sand. Here that same shade stays and follows his body: dark
 * and narrow where a limb rests, wider and fainter where it is raised. It lies on the ground
 * beneath him and fades as he sinks. Living men on their bellies get it too.
 *
 * Only the geometry of the existing `soldierShade` is swapped, and only inside the frame the
 * tank view draws. Its material, the bones and the rifle are left alone.
 * `D.FPLain.off = true` or ?lain=0 restores the old shade. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const N = 26; // cells along each side of a man's shade
  const V = (N + 1) * (N + 1);
  const MOST = 32; // men at once
  const SPARE = 4; // of them, kept in a crowd for those fading out
  const EASE = 0.3; // seconds to fade in or out in a crowd
  const NEAR = 52, FAR = 70; // metres over which it fades
  const JOIN = 0.25; // seconds from the standing shade to the fitted one
  const LIFT = 0.02; // metres above the sand
  const SINK = 0.5; // metres sunk at which it is gone
  const STILL = 0.008; // metres a joint may stir before the shade is fitted again
  const BONES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand',
    'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot'];
  const CROWN = 17, LTOE = 18, RTOE = 19, LHAND = 20, RHAND = 21, PACK = 22, BUTT = 23, MUZZLE = 24, NP = 25;
  // From, to, radius, strength.
  const LIMBS = [
    [0, 1, 0.18, 1], [1, 2, 0.18, 1], [2, 3, 0.14, 1], [5, 8, 0.11, 1], [11, 14, 0.12, 1], [1, PACK, 0.13, 0.9],
    [3, 4, 0.07, 0.9], [4, CROWN, 0.15, 1],
    [5, 6, 0.065, 0.95], [6, 7, 0.055, 0.95], [7, LHAND, 0.05, 0.9], [8, 9, 0.065, 0.95], [9, 10, 0.055, 0.95], [10, RHAND, 0.05, 0.9],
    [11, 12, 0.1, 1], [12, 13, 0.08, 1], [13, LTOE, 0.08, 1], [14, 15, 0.1, 1], [15, 16, 0.08, 1], [16, RTOE, 0.08, 1],
    [BUTT, MUZZLE, 0.04, 0.8],
  ];
  const NL = LIMBS.length;

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('lain') === '0'; } catch (e) { off = false; }
  let seed = 249;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** three.js draws on the shared random stream for its ids; keep those draws apart. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }

  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };

  // The stock shade is a round spot. Each vertex reads the spot at the radius that gives its shade.
  const LUT = new Float32Array(257);
  for (let i = 0; i <= 256; i++) {
    const q = 0.5 - Math.sin(Math.asin(1 - (2 * i) / 256) / 3);
    const r = i === 0 ? 1.01 : i === 256 ? 0.12 : 1 - q / 1.2;
    LUT[i] = 0.5 + (r * 31.5) / 64;
  }
  const EXPW = new Float32Array(256), EXPC = new Float32Array(256);
  for (let i = 0; i < 256; i++) { EXPW[i] = Math.exp((-i / 128) * 2.2); EXPC[i] = Math.exp((-i / 128) * 6); }
  const uOf = (a) => {
    const f = clamp(a) * 256, i = Math.min(255, f | 0);
    return LUT[i] + (LUT[i + 1] - LUT[i]) * (f - i);
  };
  /** The share of the stock shade at radius r, 0 to 1. */
  const oval = (r) => sm((1 - r) * 1.2);

  let T = null, inv = null, tmp = null, fwd = null, index = null, blank = null;
  let made = 0, frameNo = 0, terrain = null, units = null, zoom = 1, clock = 0, step = 0, armed = false, hooked = false, fresh = true, crowded = false;
  const pool = [], free = [], lent = [], cands = [];
  const fallen = new Set(), bellies = new Set();
  const men = new WeakMap();
  const seg = new Float32Array(NL * 8);
  const P = new Float32Array(NP * 3), G = new Float32Array(NP), wide = new Float32Array(V), core = new Float32Array(V);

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
    return { g, pos, uv, owner: null, g0: new Float32Array(V), o: new Float32Array(V), w: new Float32Array(V), c: new Float32Array(V), e: new Float64Array(16), laid: false, terrain: null, ax: 1, az: 0, ox: 0, oz: 0, a0: 0, a1: 0, b0: 0, b1: 0 };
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
        inv = new T.Matrix4(); tmp = new T.Vector3(); fwd = new T.Vector3();
      }
      while (pool.length < MOST) { const p = make(); pool.push(p); free.push(p); }
      // Lent to a fallen man whose shade has faded away, so that a dissolve cannot bring the old oval back.
      if (!blank) {
        blank = new T.BufferGeometry();
        const uv = new Float32Array(12);
        for (let i = 0; i < 6; i++) { uv[i * 2] = LUT[0]; uv[i * 2 + 1] = 0.5; }
        blank.setAttribute('position', new T.BufferAttribute(new Float32Array(18), 3));
        blank.setAttribute('normal', new T.BufferAttribute(new Float32Array(18), 3));
        blank.setAttribute('uv', new T.BufferAttribute(uv, 2));
        blank.setIndex([0, 1, 2, 3, 4, 5]);
        blank.boundingSphere = new T.Sphere(new T.Vector3(), 1);
      }
    });
    api.stats.prepared = pool.length;
    return true;
  }

  function state(s) {
    let M = men.get(s);
    if (M) return M;
    if (!s.model || !s.holder || !s.shade || s.shade.name !== 'soldierShade') return null;
    const bones = BONES.map((n) => s.model.getObjectByName(n));
    if (bones.some((b) => !b)) return null;
    let reach = 0.8;
    const gun = s.rifle;
    if (gun && gun.geometry) {
      if (!gun.geometry.boundingBox) gun.geometry.computeBoundingBox();
      reach = Math.min(1.2, gun.geometry.boundingBox.max.z - (s.heavy ? 0.05 : 0.25));
    }
    M = { s, bones, reach, slot: null, was: false, t: -1, y0: 0, lain: false, d: 0, k: 0, seen: 0, vis: false, geo: null, from: 0, live: 0, ax: 0, az: 1, fade: 1, p: new Float32Array(NP * 3), k0: new Float64Array(19), fitted: 0, crowd: 1, cut: -9, had: false, live0: 0, want: 1, id: made++ };
    men.set(s, M);
    return M;
  }

  function note(s, was) {
    const M = state(s);
    if (!M || M.lain || !s.lain) return;
    M.lain = true; M.was = was; M.t = clock; M.from = M.live; M.had = false;
    if (M.slot && M.crowd > 0) M.from = M.live / M.crowd;
    else if (!M.slot) { M.from = 0; M.crowd = 1; }
    bellies.delete(M);
    M.y0 = s.holder.parent ? s.holder.parent.position.y : 0;
    fallen.add(M);
  }

  function put(i, o, x, y, z) {
    tmp.set(x, y, z).applyMatrix4(o.matrixWorld);
    P[i * 3] = tmp.x; P[i * 3 + 1] = tmp.y; P[i * 3 + 2] = tmp.z;
  }
  function extend(i, a, b, k) {
    for (let c = 0; c < 3; c++) P[i * 3 + c] = P[b * 3 + c] + (P[b * 3 + c] - P[a * 3 + c]) * k;
  }
  function read(M) {
    const B = M.bones, s = M.s;
    for (let i = 0; i < 17; i++) put(i, B[i], 0, 0, 0);
    put(CROWN, B[4], 0, 0.14, 0.02);
    put(LTOE, B[13], 0, -0.06, 0.15);
    put(RTOE, B[16], 0, -0.06, 0.15);
    extend(LHAND, 6, 7, 0.4); extend(RHAND, 9, 10, 0.4);
    put(PACK, B[2], 0, -0.08, -0.16);
    const gun = s.rifle;
    if (gun && gun.visible) { put(BUTT, gun, 0, 0.02, -0.3); put(MUZZLE, gun, 0, 0.06, M.reach); } else { put(BUTT, B[1], 0, 0, 0); put(MUZZLE, B[1], 0, 0, 0); }
  }

  let bowl = null; // js/fp/cratermen.js, under a man in a crater
  const ground = (x, z, y) => {
    if (!terrain || !terrain.heightAt) return y;
    const g = terrain.heightAt(x, z);
    if (!Number.isFinite(g)) throw new Error('no ground');
    return bowl ? g + bowl(x, z) : g;
  };
  const PROBES = [V >> 1, 5 * (N + 1) + 5, 5 * (N + 1) + N - 5, (N - 5) * (N + 1) + 5, (N - 5) * (N + 1) + N - 5];
  /** Whether a shell has moved the sand under the grid. */
  function dug(slot) {
    for (let n = 0; n < PROBES.length; n++) {
      const c = PROBES[n], u = slot.a0 + ((c % (N + 1)) * (slot.a1 - slot.a0)) / N, v = slot.b0 + (((c / (N + 1)) | 0) * (slot.b1 - slot.b0)) / N;
      if (Math.abs(ground(slot.ox + slot.ax * u + slot.az * v, slot.oz + slot.az * u - slot.ax * v, slot.g0[c]) - slot.g0[c]) > 0.01) return true;
    }
    return false;
  }
  function shifted(M) {
    const e = M.s.shade.matrixWorld.elements, K = M.k0;
    for (let i = 0; i < 16; i++) if (Math.abs(e[i] - K[i + 3]) > 0.004) return true;
    return false;
  }

  function moved(M, k, old, fade) {
    const e = M.s.shade.matrixWorld.elements, K = M.k0;
    if (Math.abs(K[0] - k) > 0.01 || Math.abs(K[1] - old) > 0.01 || Math.abs(K[2] - fade) > 0.01) return true;
    if ((K[0] !== k && (k === 0 || k === 1)) || (K[1] !== old && old === 0) || (K[2] !== fade && fade === 1)) return true;
    for (let i = 0; i < 16; i++) if (Math.abs(e[i] - K[i + 3]) > 0.004) return true;
    for (let i = 0; i < NP * 3; i++) if (Math.abs(P[i] - M.p[i]) > STILL) return true;
    return false;
  }

  function fit(M, k, old, fade, dist) {
    const sh = M.s.shade, slot = M.slot, e = sh.matrixWorld.elements, K = M.k0;
    const base = e[13], same = slot.owner === M;
    const dugMen = D.FPCraterMen, ver = dugMen ? dugMen.under(M.s) : 0, dugUp = same && (ver !== (slot.bowl || 0) || ((frameNo + M.id) % 8 === 0 && dug(slot)));
    slot.bowl = ver; bowl = ver ? dugMen.shade : null;
    if (same && !dugUp && !moved(M, k, old, fade)) return;
    slot.owner = M;
    K[0] = k; K[1] = old; K[2] = fade;
    for (let i = 0; i < 16; i++) K[i + 3] = e[i];
    M.p.set(P);
    M.fitted = frameNo;
    api.stats.fits++;

    for (let i = 0; i < NP; i++) G[i] = ground(P[i * 3], P[i * 3 + 2], base);
    let ax = slot.ax, az = slot.az, ox = slot.ox, oz = slot.oz;
    let a0 = 9, a1 = -9, b0 = 9, b1 = -9;
    const bounds = () => {
      a0 = b0 = 9; a1 = b1 = -9;
      for (let i = 0; i < NL; i++) {
        const L = LIMBS[i], A = L[0] * 3, B = L[1] * 3, r = L[2], o = i * 8;
        const ga = Math.max(0, P[A + 1] - G[L[0]] - r * 0.8), gb = Math.max(0, P[B + 1] - G[L[1]] - r * 0.8);
        const ua = (P[A] - ox) * ax + (P[A + 2] - oz) * az, va = (P[A] - ox) * az - (P[A + 2] - oz) * ax;
        const ub = (P[B] - ox) * ax + (P[B + 2] - oz) * az, vb = (P[B] - ox) * az - (P[B + 2] - oz) * ax;
        seg[o] = ua; seg[o + 1] = va; seg[o + 2] = ub - ua; seg[o + 3] = vb - va;
        seg[o + 4] = 1 / Math.max(1e-5, seg[o + 2] * seg[o + 2] + seg[o + 3] * seg[o + 3]);
        seg[o + 5] = ga; seg[o + 6] = gb - ga;
        seg[o + 7] = i === NL - 1 && !(M.s.rifle && M.s.rifle.visible) ? 0 : L[3];
        for (let j = 0; j < 2; j++) {
          const g = j ? gb : ga;
          if (g > 1.6) continue;
          const u = j ? ub : ua, v = j ? vb : va, m = r * 1.6 + 0.2 + Math.min(0.3, g * 0.4);
          a0 = Math.min(a0, u - m); a1 = Math.max(a1, u + m); b0 = Math.min(b0, v - m); b1 = Math.max(b1, v + m);
        }
      }
      if (old > 0) for (let j = 0; j < 4; j++) {
        const cx = j & 1 ? 0.6 : -0.6, cz = j & 2 ? 0.725 : -0.725;
        const x = e[12] + e[0] * cx + e[8] * cz - ox, z = e[14] + e[2] * cx + e[10] * cz - oz;
        const u = x * ax + z * az, v = x * az - z * ax;
        a0 = Math.min(a0, u - 0.05); a1 = Math.max(a1, u + 0.05); b0 = Math.min(b0, v - 0.05); b1 = Math.max(b1, v + 0.05);
      }
      if (a0 > a1) { a0 = b0 = -0.5; a1 = b1 = 0.5; }
    };
    // The grid stays where it is while he moves about inside it, so that its ground is kept.
    let keep = same && !dugUp && slot.terrain === terrain;
    if (keep) {
      bounds();
      keep = a0 >= slot.a0 && a1 <= slot.a1 && b0 >= slot.b0 && b1 <= slot.b1 && (a1 - a0) * (b1 - b0) > 0.6 * (slot.a1 - slot.a0) * (slot.b1 - slot.b0);
    }
    if (!keep) {
      // Along the body once he is down, along his stance before.
      ax = P[12] - (P[39] + P[48]) * 0.5; az = P[14] - (P[41] + P[50]) * 0.5;
      const l = Math.hypot(ax, az), hl = Math.hypot(e[8], e[10]) || 1;
      if (l > 0.5) { ax /= l; az /= l; } else { ax = e[8] / hl; az = e[10] / hl; }
      if (M.ax * ax + M.az * az < 0) { ax = -ax; az = -az; }
      M.ax = ax; M.az = az;
      ox = P[0]; oz = P[2];
      bounds();
      slot.ax = ax; slot.az = az; slot.ox = ox; slot.oz = oz; slot.terrain = terrain;
      slot.a0 = a0 - 0.1; slot.a1 = a1 + 0.1; slot.b0 = b0 - 0.1; slot.b1 = b1 + 0.1;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const u = slot.a0 + (i * (slot.a1 - slot.a0)) / N, v = slot.b0 + (j * (slot.b1 - slot.b0)) / N;
        slot.g0[j * (N + 1) + i] = ground(ox + ax * u + az * v, oz + az * u - ax * v, base);
      }
      slot.laid = false;
    }
    a0 = slot.a0; a1 = slot.a1; b0 = slot.b0; b1 = slot.b1;
    const da = (a1 - a0) / N, db = (b1 - b0) / N, pos = slot.pos.array, uv = slot.uv.array;
    let relaid = !slot.laid;
    for (let i = 0; i < 16 && !relaid; i++) if (Math.abs(e[i] - slot.e[i]) > 1e-5) relaid = true;
    if (relaid) {
      inv.copy(sh.matrixWorld).invert();
      const ie = inv.elements, lift = LIFT + Math.min(0.02, dist * 0.0004);
      let low = 9, high = -9;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
        const c = j * (N + 1) + i, u = a0 + i * da, v = b0 + j * db;
        const x = ox + ax * u + az * v, z = oz + az * u - ax * v, y = slot.g0[c] + lift;
        const lx = ie[0] * x + ie[4] * y + ie[8] * z + ie[12], ly = ie[1] * x + ie[5] * y + ie[9] * z + ie[13], lz = ie[2] * x + ie[6] * y + ie[10] * z + ie[14];
        pos[c * 3] = pos[(c + V) * 3] = lx;
        pos[c * 3 + 1] = pos[(c + V) * 3 + 1] = ly;
        pos[c * 3 + 2] = pos[(c + V) * 3 + 2] = lz;
        slot.o[c] = oval(Math.sqrt((lx * lx) / 0.36 + (lz * lz) / 0.525625));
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
      slot.laid = true;
    }

    wide.fill(0); core.fill(0);
    for (let n = 0; n < NL; n++) {
      const o = n * 8, r = LIMBS[n][2], s = seg[o + 7];
      if (!s) continue;
      const ua = seg[o], va = seg[o + 1], du = seg[o + 2], dv = seg[o + 3], ga = seg[o + 5], dg = seg[o + 6];
      const w0 = (n === NL - 1 ? 0.1 : 0.2) + r * 0.6, reach = r + w0 + Math.min(0.3, Math.max(ga, ga + dg) * 0.4);
      const i0 = Math.max(1, Math.ceil((Math.min(ua, ua + du) - reach - a0) / da)), i1 = Math.min(N - 1, Math.floor((Math.max(ua, ua + du) + reach - a0) / da));
      const j0 = Math.max(1, Math.ceil((Math.min(va, va + dv) - reach - b0) / db)), j1 = Math.min(N - 1, Math.floor((Math.max(va, va + dv) + reach - b0) / db));
      const r2 = reach * reach;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const pu = a0 + i * da - ua, pv = b0 + j * db - va;
        const t = clamp((pu * du + pv * dv) * seg[o + 4]);
        const x = pu - du * t, z = pv - dv * t, d2 = x * x + z * z;
        if (d2 > r2) continue;
        const d = Math.sqrt(d2), gap = ga + dg * t, c = j * (N + 1) + i, q = Math.min(255, (gap * 128) | 0);
        const sw = s * EXPW[q] * (1 - sm((d - r) / (w0 + Math.min(0.3, gap * 0.4))));
        const sc = s * EXPC[q] * (1 - sm((d - r * 0.9) / (0.09 + r * 0.4 + gap * 0.6)));
        if (sw > wide[c]) wide[c] = sw;
        if (sc > core[c]) core[c] = sc;
      }
    }
    if (old > 0) { slot.w.set(wide); slot.c.set(core); }
    const kw = 0.92 * k, kc = 0.8 * k * fade;
    for (let c = 0; c < V; c++) {
      let a = wide[c] * kw;
      if (old > 0 && slot.o[c] * old > a) a = slot.o[c] * old;
      uv[c * 2] = uOf(a * fade);
      uv[(c + V) * 2] = uOf(core[c] * kc);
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

  function lying(s) {
    const I = s.idle;
    if (!I) return 0;
    const F = I.fight;
    let u = F && F.gnd && F.w > 0 ? sm((F.gnd.u - 0.3) / 0.65) * clamp(F.w) : 0;
    if (I.shock && I.shock.on && D.FPShock && D.FPShock.belly) u = Math.max(u, sm((D.FPShock.belly(s) - 0.2) / 0.6));
    return u;
  }

  function consider(M, cam, k) {
    const s = M.s, sh = s.shade;
    if (!sh.geometry || !sh.geometry.attributes.uv || sh.geometry.attributes.position.count !== 4 || !shown(s.model)) return;
    const e = s.holder.matrixWorld.elements;
    const dx = e[12] - cam.x, dz = e[14] - cam.z, d = Math.hypot(dx, dz);
    if (d > 6 && dx * fwd.x + dz * fwd.z < -4) return;
    const fade = 1 - sm((d / zoom - NEAR) / (FAR - NEAR));
    if (fade <= 0) return;
    M.d = d; M.k = k; M.fade = fade; M.want = 1;
    cands.push(M);
  }

  function belly(M, cam) {
    const s = M.s, lead = s.mates ? s.mates[0] : s, u = lying(s);
    if (u <= 0 || !s.shade) return;
    // Beyond 70 m the gun sight shows the shade later in the frame.
    const sighted = zoom > 1 && lead.farLife && lead.at && lead.at.near === false;
    if (s.shade.visible || sighted) consider(M, cam, u);
  }

  const byD = (a, b) => a.d - b.d;

  /** The nearest keep their shade. Those at the edge of a crowd fade in and out. */
  function muster() {
    const many = cands.length > MOST || (crowded && cands.length > MOST - SPARE);
    if (many) {
      cands.sort(byD);
      const n = MOST - SPARE, cut = cands[n].d;
      let w = n, spared = 0;
      for (let i = 0; i < n; i++) cands[i].want = sm((cut - cands[i].d) / 3);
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

  function begin(camera) {
    end();
    if (!armed) return;
    armed = false;
    if (api.off || api.failed) { if (pool.length > free.length) for (const p of pool) if (p.owner) release(p.owner); api.stats.men = 0; fresh = true; return; }
    try {
      if (!prepare(T)) return;
      frameNo++;
      camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z) || 1;
      fwd.x /= fl; fwd.z /= fl;
      const cam = camera.position;
      cands.length = 0;
      if (units) for (const v of units.values()) {
        const ss = v.parts && v.parts.soldiers;
        if (ss) for (let i = 0; i < ss.length; i++) { const L = ss[i].lain && men.get(ss[i]); if (L && L.lain) L.y0 = v.obj.position.y; }
      }
      for (const M of fallen) {
        const s = M.s, root = s.holder.parent;
        if (!root || !root.parent || !s.lain) { release(M); fallen.delete(M); M.lain = false; M.live = 0; continue; }
        const sunk = Math.max(0, M.y0 - root.position.y);
        const k = 1 - sm(sunk / SINK);
        if (k > 0) consider(M, cam, k);
      }
      for (const M of bellies) M.live = 0;
      if (units) for (const v of units.values()) {
        const ss = v.parts && v.parts.soldiers;
        if (!ss) continue;
        for (let i = 0; i < ss.length; i++) {
          const s = ss[i];
          if (s.lain) { const L = men.get(s); if (!L || !L.lain) { note(s, false); const M = men.get(s); if (M) { M.t = -9; consider(M, cam, 1); } } continue; }
          let M = men.get(s);
          if (M) M.live0 = frameNo;
          if (!v.obj.visible || lying(s) <= 0) { if (M) bellies.delete(M); continue; }
          M = M || state(s);
          if (!M) continue;
          M.live0 = frameNo;
          bellies.add(M);
          belly(M, cam);
        }
      }
      // A man lying beside a mate who has fallen keeps his shade until he falls too.
      for (const M of bellies) {
        if (M.live0 === frameNo) continue;
        const root = M.s.holder.parent;
        if (!root || !root.parent || M.s.lain || lying(M.s) <= 0) { bellies.delete(M); continue; }
        belly(M, cam);
      }
      muster();
      for (let i = 0; i < pool.length; i++) { const o = pool[i].owner; if (o && o.seen !== frameNo) release(o); }
      for (let i = 0; i < cands.length; i++) {
        const M = cands[i], s = M.s, sh = s.shade;
        const kept = M.slot && M.slot.owner === M;
        let k = M.k * M.fade * M.crowd, old = 1 - k, fade = 1;
        if (M.lain) {
          const j = sm((clock - M.t) / JOIN);
          old = M.was ? (1 - M.from) * (1 - sm((clock - M.t) / (JOIN * 2.5))) : 0;
          const f0 = M.was ? Math.min(M.from, M.fade) : 0;
          k = f0 + (M.fade - f0) * j;
          fade = M.k * M.crowd;
        } else M.live = k;
        // Living men on their bellies stir little: fit them every other frame, or every fourth far off.
        let rest = kept && !M.lain && (frameNo + M.id) % (M.d / zoom > 25 ? 4 : 2) !== 0 && Math.abs(M.k0[0] - k) < 0.05;
        if (rest) { sh.updateWorldMatrix(true, false); rest = !shifted(M) && (!D.FPCraterMen || D.FPCraterMen.under(s) === (M.slot.bowl || 0)); }
        if (!M.slot) M.slot = free.pop();
        if (!M.slot) break;
        if (!rest) { s.holder.updateMatrixWorld(true); read(M); fit(M, k, old, fade, M.d); }
        M.vis = sh.visible; M.geo = sh.geometry;
        lent.push(M);
        sh.geometry = M.slot.g;
        if (M.lain) { sh.visible = true; M.had = true; }
      }
      api.stats.men = lent.length;
      api.stats.frames++;
      for (const M of fallen) {
        const sh = M.s.shade;
        if (M.slot || !M.had || !sh.geometry || sh.geometry.attributes.position.count !== 4) continue;
        M.vis = sh.visible; M.geo = sh.geometry;
        lent.push(M);
        sh.geometry = blank; sh.visible = false;
      }
      fresh = false;
    } catch (e) { drop(e); }
  }

  function end() {
    if (D.FPStood) D.FPStood.end();
    for (let i = 0; i < lent.length; i++) {
      const M = lent[i], sh = M.s.shade;
      sh.geometry = M.geo;
      sh.visible = M.vis;
    }
    lent.length = 0;
  }

  function drop(e) {
    end();
    for (const p of pool) if (p.owner) release(p.owner);
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
    api.stats.men = 0;
    fresh = true;
  }

  function hook() {
    const F = D.FPFarFolk, S = D.FPSoldiers;
    if (hooked || !F || !S) return;
    hooked = true;
    const fr = F.frame, b = F.begin, e = F.end, plant = S.plant, die = S.die;
    F.frame = function (three, camera, u, z, dt) {
      T = T || three; units = u; zoom = Math.max(1, z || 1);
      step = Math.max(0, Math.min(0.1, dt || 0));
      clock += step;
      armed = true;
      return fr.apply(this, arguments);
    };
    F.begin = function (camera) { b.apply(this, arguments); begin(camera); if (D.FPStood) D.FPStood.begin(camera); };
    F.end = function () { if (D.FPStood) D.FPStood.end(); end(); return e.apply(this, arguments); };
    S.plant = function (ss, root, t) { if (t) terrain = t; return plant.apply(this, arguments); };
    S.die = function (s) {
      const ms = s.mates || [s], was = ms.map((m) => !!(m.shade && m.shade.visible) && !m.lain);
      const r = die.apply(this, arguments);
      try {
        if (!api.failed) for (let i = 0; i < ms.length; i++) {
          const m = ms[i];
          if (!m.lain) continue;
          const M = state(m);
          if (!M || M.lain) continue;
          const live = !!(D.FPIdle && D.FPIdle.hulls && !D.FPIdle.held);
          note(m, live && was[i]);
          if (!live) M.t = -9;
        }
      } catch (err) { drop(err); }
      return r;
    };
  }

  const api = {
    N, MOST, NEAR, FAR, JOIN, off, failed: false,
    stats: { men: 0, fits: 0, frames: 0, prepared: 0, error: '' },
    prepare, begin, end, drop,
    get lent() { return lent.length; },
    _: { men: () => men, oval, uOf, LUT, lying },
  };
  D.FPLain = api;
  hook();
})(typeof window !== 'undefined' ? window : globalThis);
