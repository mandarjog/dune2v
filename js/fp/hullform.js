/* global Dune2 */
/**
 * Form in the light on tank hulls seen from the tank view.
 *
 * At sunset the light off the sand reaches every shaded side alike, so flank and end
 * match and a flank is as bright at its foot as at its head; under overcast decks and
 * flanks match too. The far model carries no occlusion at all. Here the fill light on
 * armor is shared out by which way each face of the hull looks, falls off down each side,
 * and is held back around sponsons and under overhangs by a soft volume of openness
 * baked once per model and shared by its near and far versions.
 *
 * Nothing here follows the camera, so a face keeps its light while the player circles.
 * The code lives in the ground-view armor shader behind the two-shadow gate of
 * js/fp/shadows.js, so other views compile and draw as before.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CELL = 0.25, NX = 28, NY = 22, NZ = 52, SLOTS = 32, N = NX * NY * NZ;
  const AW = NX * SLOTS;
  const FAR = 64; // added to the slot number for the far model
  const MINE = 128; // and for the tank being driven
  const REACH = 0.35; // meters off the surface at which the volume is read
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const v4 = (x, y, z, w) => ({ value: new Float32Array([x, y, z, w]) });

  // A: strength, separation, falloff, openness.
  // B: gain of fill light at sunset and under overcast, then the same for sunlight.
  const U = {
    hfA: v4(1, 1, 1, 1),
    hfB: v4(0.87, 0.82, 0.93, 0.92),
    hfAt: v4(0, 0, 0, 0),
    hfVol: { value: null },
  };
  const stats = { baked: 0, ms: 0, worst: 0, reused: 0, aheadWorst: 0 };
  const models = new Map();
  const placed = new WeakMap(); // mesh -> vec4 for hfAt
  let vol = null, used = 0;

  // ---------- baking ----------
  // The solid is kept in a grid with a margin, so that no ray needs a bounds test.
  const PAD = 8, PX = NX + 2 * PAD, PY = NY + 2 * PAD, PZ = NZ + 2 * PAD, SY = PX, SZ = PX * PY;
  const pad = (i, j, k) => (k + PAD) * SZ + (j + PAD) * SY + i + PAD;
  let solid = null;
  const STEPS = [1.2, 2.4, 3.8, 5.6, 7.6], HEFT = [1, 0.9, 0.75, 0.6, 0.45];
  const flat = (x, y, z) => Math.round(z) * SZ + Math.round(y) * SY + Math.round(x);

  /** Rays over the half space about `n`, leaning toward the sky. Each is [weight, ...offsets]. */
  function fan(n, lean) {
    const t = Math.abs(n[1]) > 0.5 ? [1, 0, 0] : [0, 1, 0];
    const b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
    const rays = [];
    const add = (cn, ct, cb) => {
      let d = [0, 1, 2].map((k) => n[k] * cn + t[k] * ct + b[k] * cb);
      const l = Math.hypot(d[0], d[1], d[2]); d = d.map((v) => v / l);
      const w = 1 + lean * d[1];
      rays.push([w].concat(STEPS.map((s) => flat(d[0] * s, d[1] * s, d[2] * s))));
    };
    add(1, 0, 0);
    for (let r = 0; r < 4; r++) { const a = (r + 0.5) * Math.PI / 2; add(0.8, 0.6 * Math.cos(a), 0.6 * Math.sin(a)); }
    for (let r = 0; r < 8; r++) { const a = r * Math.PI / 4; add(0.35, 0.94 * Math.cos(a), 0.94 * Math.sin(a)); }
    const tot = rays.reduce((s, r) => s + r[0], 0);
    const W = new Float32Array(rays.length * STEPS.length), O = new Int32Array(rays.length * STEPS.length);
    rays.forEach((r, i) => STEPS.forEach((_, s) => { O[i * STEPS.length + s] = r[s + 1]; W[i * STEPS.length + s] = (r[0] * HEFT[s]) / tot; }));
    return { O, W };
  }
  const FANS = [fan([1, 0, 0], 0.8), fan([-1, 0, 0], 0.8), fan([0, 1, 0], 0), fan([0, 0, 1], 0.8), fan([0, 0, -1], 0.8)];
  const NS = STEPS.length;
  function openness(F, q, S) {
    const O = F.O, W = F.W;
    let h = 0;
    for (let r = 0; r < O.length; r += NS) {
      for (let s = r; s < r + NS; s++) if (S[q + O[s]]) { h += W[s]; break; }
    }
    return 1 - h;
  }

  /** Box blur along one axis of a field laid out x, y, z. */
  function blur(A, B, axis, r) {
    const len = axis === 0 ? NX : axis === 1 ? NY : NZ, st = axis === 0 ? 1 : axis === 1 ? NX : NX * NY;
    const n1 = axis === 0 ? NY : NX, s1 = axis === 0 ? NX : 1, n2 = axis === 2 ? NY : NZ, s2 = axis === 2 ? NX : NX * NY;
    const inv = 1 / (2 * r + 1);
    for (let b = 0; b < n2; b++) for (let a = 0; a < n1; a++) {
      const o = a * s1 + b * s2;
      let s = A[o] * (r + 1);
      for (let i = 1; i <= r; i++) s += A[o + i * st];
      for (let i = 0; i < len; i++) {
        B[o + i * st] = s * inv;
        s += A[o + Math.min(len - 1, i + r + 1) * st] - A[o + Math.max(0, i - r) * st];
      }
    }
  }

  /**
   * Bake openness around a model given as triangles in its own frame.
   * Returns the origin of the volume and RGBA bytes: openness for flanks, for decks and
   * for ends, each 0.5 where it is usual for that kind of face on this model, and the
   * height on the hull, 0.5 at the middle of its sides.
   */
  function bake(P) {
    if (!solid) solid = new Uint8Array(PX * PY * PZ); else solid.fill(0);
    const job = baking(P, solid);
    for (;;) { const r = job.next(); if (r.done) return r.value; }
  }
  function* baking(P, S) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    const inv = 1 / CELL;
    const o = [(lo[0] + hi[0]) / 2 - (NX * CELL) / 2, -CELL, (lo[2] + hi[2]) / 2 - (NZ * CELL) / 2];
    const G = new Uint8Array(N);
    for (let t = 0; t < P.length; t += 9) {
      if (t % 1800 === 0) yield;
      const px = (P[t] - o[0]) * inv, py = (P[t + 1] - o[1]) * inv, pz = (P[t + 2] - o[2]) * inv;
      const ux = (P[t + 3] - P[t]) * inv, uy = (P[t + 4] - P[t + 1]) * inv, uz = (P[t + 5] - P[t + 2]) * inv;
      const vx = (P[t + 6] - P[t]) * inv, vy = (P[t + 7] - P[t + 1]) * inv, vz = (P[t + 8] - P[t + 2]) * inv;
      const wx = ux - vx, wy = uy - vy, wz = uz - vz;
      const l = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, wx * wx + wy * wy + wz * wz));
      const s = Math.min(60, Math.max(1, Math.ceil(l * 1.5))), f = 1 / s;
      for (let a = 0; a <= s; a++) for (let b = 0; b <= s - a; b++) {
        const i = Math.floor(px + (ux * a + vx * b) * f), j = Math.floor(py + (uy * a + vy * b) * f), k = Math.floor(pz + (uz * a + vz * b) * f);
        if (i >= 0 && j >= 0 && k >= 0 && i < NX && j < NY && k < NZ) G[(k * NY + j) * NX + i] = 1;
      }
    }
    // Fill what lies inside the shell both across and upright.
    const C = NX * NZ, ylo = new Int8Array(C).fill(99), yhi = new Int8Array(C).fill(-1);
    const xlo = new Int8Array(NY * NZ).fill(99), xhi = new Int8Array(NY * NZ).fill(-1);
    let k0 = NZ, k1 = -1, j1 = 0;
    for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      if (!G[(k * NY + j) * NX + i]) continue;
      const c = k * NX + i, r = k * NY + j;
      if (j < ylo[c]) ylo[c] = j; yhi[c] = j;
      if (i < xlo[r]) xlo[r] = i; xhi[r] = i;
      if (k < k0) k0 = k; if (k > k1) k1 = k; if (j > j1) j1 = j;
    }
    const out = new Uint8Array(N * 4).fill(128);
    if (k1 < 0) return { o, out, roof: 2 };
    for (let k = k0; k <= k1; k++) for (let j = 0; j <= j1; j++) {
      const r = k * NY + j;
      for (let i = xlo[r]; i <= xhi[r]; i++) {
        const c = k * NX + i;
        if (G[r * NX + i] || (j > ylo[c] && j < yhi[c])) S[pad(i, j, k)] = 1;
      }
    }

    yield;
    const tops = [];
    for (let c = 0; c < C; c++) if (yhi[c] >= 0) tops.push(yhi[c]);
    tops.sort((a, b) => a - b);
    const roof = Math.max(1.2, o[1] + (tops[Math.floor(tops.length * 0.8)] + 0.5) * CELL);
    let hs = 0, hn = 0;
    for (let k = k0; k <= k1; k++) for (let j = 2; j <= j1; j++) if (xhi[k * NY + j] >= 0) { hs += Math.min(1.2, (o[1] + (j + 0.5) * CELL) / roof); hn++; }
    const hr = hn ? hs / hn : 0.5;

    // For each kind of face, openness just off the surface, carried a little way in and out
    // so that filtering at the surface reads cleanly. Elsewhere it is the usual value.
    const mid = NX / 2, midZ = Math.round((k0 + k1) / 2);
    const F = new Float32Array(N), T = new Float32Array(N), lines = [];
    // One sweep from outside inward along a line of cells.
    const sweep = (i, j, k, st, pst, len, f) => {
      const q = pad(i, j, k), w = (k * NY + j) * NX + i;
      let d = 0;
      while (d < len && !S[q + d * pst]) d++;
      if (d === len) return;
      const v0 = openness(FANS[f], q + (d - 1) * pst, S), v1 = openness(FANS[f], q + (d - 3) * pst, S);
      lines.push((v0 + v1) / 2);
      for (let e = Math.max(0, d - 6); e < Math.min(len, d + 5); e++) F[w + e * st] = e >= d - 1 ? v0 : e === d - 2 ? (v0 + v1) / 2 : v1;
    };
    for (let c = 0; c < 3; c++) {
      F.fill(-1); lines.length = 0;
      if (c === 0) for (let k = k0; k <= k1; k++) { for (let j = 0; j <= j1; j++) { sweep(NX - 1, j, k, -1, -1, mid, 0); sweep(0, j, k, 1, 1, mid, 1); } yield; }
      if (c === 1) for (let k = k0; k <= k1; k++) { for (let i = 0; i < NX; i++) sweep(i, NY - 1, k, -NX, -SY, NY, 2); yield; }
      if (c === 2) for (let j = 0; j <= j1; j++) { for (let i = 0; i < NX; i++) { sweep(i, j, NZ - 1, -NX * NY, -SZ, NZ - midZ, 3); sweep(i, j, 0, NX * NY, SZ, midZ, 4); } yield; }
      let m = 0, m2 = 0;
      for (const v of lines) { m += v; m2 += v * v; }
      const n = lines.length || 1; m = lines.length ? m / n : 0.8;
      const sc = 0.22 / clamp(Math.sqrt(Math.max(0, m2 / n - m * m)), 0.07, 0.2);
      for (let w = 0; w < N; w++) F[w] = F[w] < 0 ? 0.5 : clamp(0.5 + (F[w] - m) * sc, 0, 1);
      blur(F, T, 0, 1); yield; blur(T, F, 1, 1); yield; blur(F, T, 2, 1); yield;
      for (let w = 0; w < N; w++) out[w * 4 + c] = Math.round(clamp(0.53 + (T[w] - 0.5) * 1.2, 0, 1) * 255);
      yield;
    }
    for (let j = 0; j < NY; j++) {
      const v = Math.round(clamp(0.5 + ((o[1] + (j + 0.5) * CELL) / roof - hr) * 1.1, 0, 1) * 255);
      for (let k = 0; k < NZ; k++) for (let i = 0; i < NX; i++) out[((k * NY + j) * NX + i) * 4 + 3] = v;
    }
    return { o, out, roof };
  }

  /** Triangles of a geometry moved into the model's frame. */
  function gather(list) {
    let n = 0;
    for (const g of list) n += g.P.length;
    const out = new Float32Array(n);
    let w = 0;
    for (const { P, t, a } of list) {
      const c = Math.cos(a || 0), s = Math.sin(a || 0);
      for (let i = 0; i < P.length; i += 3) {
        out[w++] = P[i] * c + P[i + 2] * s + t[0]; out[w++] = P[i + 1] + t[1]; out[w++] = -P[i] * s + P[i + 2] * c + t[2];
      }
    }
    return out;
  }

  const posOf = (g) => (g && !g.index && g.attributes && g.attributes.position && g.attributes.position.array.length ? g.attributes.position.array : null);
  const lodIn = (o) => o && o.children.find((c) => c.isLOD && c.levels && c.levels.length);
  const farOf = (L) => { const g = L.levels[L.levels.length - 1].object.geometry; return posOf((D.FPLightKit && D.FPLightKit.plain(g)) || (D.FPTankKit && D.FPTankKit.plain(g)) || g); };

  const keyOf = (u) => u.nation + ':' + String(u.key).split(':')[1];
  function shapeOf(root, P) {
    const list = [{ P, t: [0, 0, 0] }];
    for (const c of root.children) {
      const L = !c.isLOD && lodIn(c), Q = L && farOf(L);
      if (Q) list.push({ P: Q, t: [c.position.x, c.position.y, c.position.z], a: c.userData.arc ? c.userData.arc[0] : 0 });
    }
    return list;
  }
  const sameShape = (a, b) => a.length === b.length && a.every((p, i) => p.P === b[i].P && p.a === b[i].a && p.t.every((x, k) => x === b[i].t[k]));
  const ahead = new Map(); // model key -> { P, job, F, ms }
  /** Bake a model's volume ahead of need, about `ms` at a time. It takes its place when first bound. */
  function prepare(root, THREE, ms) {
    const lod = root && root.children && root.children[0];
    if (!lod || !lod.isLOD || !lod.levels.length || !root.userData || !root.userData.key) return true;
    const key = keyOf(root.userData), P = farOf(lod);
    if (models.has(key) || !P || !THREE || !THREE.Data3DTexture || used >= SLOTS) return true;
    let a = ahead.get(key);
    if (!a) { const shape = shapeOf(root, P); ahead.set(key, (a = { shape, job: baking(gather(shape), new Uint8Array(PX * PY * PZ)), F: null, ms: 0 })); }
    if (a.F) return true;
    const t0 = performance.now();
    let r;
    do r = a.job.next(); while (!r.done && performance.now() - t0 < ms);
    const spent = performance.now() - t0;
    a.ms += spent; stats.aheadWorst = Math.max(stats.aheadWorst, spent);
    if (!r.done) return false;
    a.F = r.value; a.job = null;
    return true;
  }

  function modelFor(root, lod, THREE) {
    const key = keyOf(root.userData);
    let M = models.get(key);
    if (M !== undefined) return M;
    models.set(key, null);
    const P = farOf(lod);
    if (!P || !THREE || !THREE.Data3DTexture || used >= SLOTS) return null;
    const t0 = performance.now();
    const a = ahead.get(key);
    ahead.delete(key);
    let F = null;
    const shape = shapeOf(root, P), fits = !!a && sameShape(a.shape, shape);
    if (fits) {
      F = a.F;
      while (!F) { const r = a.job.next(); if (r.done) F = r.value; }
      stats.reused++;
    } else F = bake(gather(shape));
    if (!vol) {
      vol = new Uint8Array(N * SLOTS * 4).fill(128);
      const t = new THREE.Data3DTexture(vol, AW, NY, NZ);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false; t.unpackAlignment = 1;
      U.hfVol.value = t;
    }
    const slot = used++;
    for (let r = 0; r < NY * NZ; r++) vol.set(F.out.subarray(r * NX * 4, (r + 1) * NX * 4), (r * AW + slot * NX) * 4);
    U.hfVol.value.needsUpdate = true;
    const ms = performance.now() - t0;
    stats.baked++; stats.ms += ms + (fits ? a.ms : 0); stats.worst = Math.max(stats.worst, ms);
    M = { o: F.o, slot };
    models.set(key, M);
    return M;
  }

  /** Find where each part of a tank lies in its model's volume. */
  function bind(root, THREE) {
    try {
      const lod = root && root.children && root.children[0];
      if (!lod || !lod.isLOD || !lod.levels.length || !root.userData || !root.userData.key) return;
      const M = modelFor(root, lod, THREE);
      if (!M) return;
      const mine = /:p$/.test(root.userData.key) ? MINE : 0;
      // Kept by mesh, so that it outlasts a change of geometry or material.
      const put = (L, x, y, z) => L.levels.forEach((l, i) => {
        if (l.object) placed.set(l.object, new Float32Array([x - M.o[0], y - M.o[1], z - M.o[2], M.slot + 1 + (i ? FAR : 0) + mine]));
      });
      put(lod, 0, 0, 0);
      for (const c of root.children) {
        if (c.isLOD || !c.children.length) continue;
        const L = lodIn(c);
        if (L) put(L, c.position.x, c.position.y, c.position.z);
        const gun = c.children.find((q) => q.name === 'gun'), G = lodIn(gun);
        if (G) put(G, c.position.x + gun.position.x, c.position.y + gun.position.y, c.position.z + gun.position.z);
      }
    } catch (e) { console.warn('hull form skipped', e); }
  }

  const NONE = new Float32Array(4);
  /** Before each draw: the place of this part in the volume. */
  function at(mesh) {
    U.hfAt.value.set((mesh && placed.get(mesh)) || NONE);
    return U.hfAt.value;
  }

  // ---------- shading ----------
  const GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
  const PARS = `
${GATE}
uniform vec4 hfA; uniform vec4 hfB; uniform vec4 hfAt; uniform highp sampler3D hfVol;
#ifdef HF_RUN
varying vec3 hfP;
#else
#define hfP vP
#endif
#endif
`;

  const BODY = `
${GATE}
if (hfA.x * hfAt.w > 0.0 && kind != 6.0) {
  float hfW4 = hfAt.w;
  float hfMine = step(${MINE}.5, hfW4); hfW4 -= hfMine * ${MINE}.0;
  float hfFar = step(${FAR}.5, hfW4);
  float hfSlot = hfW4 - 1.0 - hfFar * ${FAR}.0;
  float hfDist = length(vViewPosition);
  // Markings keep their colour. The commander's own gun and what lies at arm's length stay as they were.
  float hfK = min(hfA.x, 1.0) * smoothstep(2.0 + 2.0 * hfMine, 5.0 + 3.0 * hfMine, hfDist);
  hfK *= kind == 7.0 ? 0.5 : own ? 0.6 : isLink ? 0.7 : 1.0;
  hfK *= step(vE.w, 39.0);

  mat3 hfM = mat3(viewMatrix);
  vec3 hfN = nonPerturbedNormal * hfM;
  vec3 hfL = directionalLights[0].direction * hfM;
  vec3 hfSun = directionalLights[0].color;
  float hfGrey = smoothstep(0.45, 1.0, hfSun.b / max(hfSun.r, 0.001));
  float hfNl = clamp(dot(hfN, hfL), 0.0, 1.0);
  float hfMiss = 1.0 - smoothstep(0.08, 0.5, hfNl);
  float hfUp = smoothstep(0.3, 0.9, hfN.y);
  float hfDown = smoothstep(0.15, 0.8, -hfN.y);
  float hfSide = clamp(1.0 - hfUp - hfDown, 0.0, 1.0);
  // Distant hulls, which haze flattens, take a little more.
  float hfOff = smoothstep(30.0, 110.0, hfDist);

  // The baked volume.
  vec3 hfC = clamp((hfP + hfAt.xyz + N0 * ${REACH.toFixed(2)}) * ${(1 / CELL).toFixed(2)}, vec3(0.5), vec3(${NX}.0, ${NY}.0, ${NZ}.0) - 0.5);
  vec4 hfV = textureLod(hfVol, vec3((hfC.x + hfSlot * ${NX}.0) / ${AW}.0, hfC.y / ${NY}.0, hfC.z / ${NZ}.0), 0.0);
  vec3 hfAx = N0 * N0; hfAx *= hfAx;
  float hfVis = dot(hfV.rgb, hfAx) / max(hfAx.x + hfAx.y + hfAx.z, 1e-4) - 0.5;
  float hfRise = hfV.a - 0.5;

  // Sky from above. Under overcast decks take more of it than sides. Under a low sun
  // decks already stand apart from sunlit flanks by being dimmer, so they stay so.
  float hfTilt = clamp(hfN.y, -1.0, 1.0);
  float hfDome = 1.0 + max(hfTilt, 0.0) * mix(-0.08, 0.7 + 0.9 * hfOff, hfGrey) + min(hfTilt, 0.0) * 0.4 - 0.1 * hfGrey * hfSide;

  // Long flanks take more of the light around them than short ends, whichever way the hull stands.
  // Under overcast the ends of nearby hulls are dark already and need little more.
  float hfAxis = N0.x * N0.x - N0.z * N0.z - 0.5;
  float hfLow = mix(mix(0.65, 0.35, hfMine), mix(0.3, 0.65, hfOff), hfGrey * (1.0 - hfMine));
  hfAxis = (max(hfAxis, 0.0) + min(hfAxis, 0.0) * hfLow) * hfSide * hfA.y * (1.0 + 0.6 * hfOff) * mix(1.0, 0.5 + 0.5 * hfOff, hfGrey);
  float hfSep = max(0.6, 1.0 + 0.32 * hfAxis);

  // Light falls off down the side of the hull toward the ground.
  float hfFall = 1.0 + hfA.z * mix(1.1, 0.6, hfGrey) * (max(hfRise, 0.0) * 1.3 + min(hfRise, 0.0) * 0.75) * (1.0 - hfUp * 0.85);
  // Held back beside sponsons and beneath overhangs.
  float hfOcc = 1.0 + hfA.w * 1.35 * hfVis * (1.0 + 0.4 * hfFar) * (1.0 - hfDown);
  // Rivets and the swell of the plate catch the sky even in shade.
  float hfRel = 1.0 + clamp(dot(normal - nonPerturbedNormal, hfM[1]) * 2.4, -0.35, 0.35) * (1.0 - kFar);

  float hfKeep = 1.0 + mix(hfOff * 0.05, 0.01 + 0.13 * smoothstep(12.0, 45.0, hfDist) - 0.08 * smoothstep(50.0, 100.0, hfDist), hfGrey);
  float hfShape = hfFall * hfOcc;
  float hfGi = hfDome * hfSep * hfShape * hfRel * mix(hfB.x, hfB.y, hfGrey) * hfKeep * (1.0 + 0.12 * hfMiss * hfSide);
  // Sunlight itself: faces that meet it squarely stand out from those it grazes.
  float hfSq = mix(mix(0.85, 1.09, smoothstep(0.25, 0.9, hfNl)), 0.95 + (0.25 + 0.3 * hfOff) * hfUp, hfGrey);
  float hfGd = mix(1.0, hfShape, 0.9) * mix(1.0, hfSq, hfA.y) * (1.0 + 0.15 * hfAxis) * mix(hfB.z, hfB.w, hfGrey) * hfKeep;
  hfGi = mix(1.0, clamp(hfGi, 0.55, 2.2), hfK); hfGd = mix(1.0, clamp(hfGd, 0.6, 1.6), hfK);

  // Sky light runs a little cooler than light off the sand.
  float hfCool = clamp(hfRise * 0.8 + hfTilt * 0.5, -0.6, 0.8) * (1.0 - hfGrey * 0.5) * hfK;
  reflectedLight.indirectDiffuse *= hfGi * vec3(1.0 - 0.06 * hfCool, 1.0, 1.0 + 0.1 * hfCool);
  reflectedLight.directDiffuse *= hfGd;
  reflectedLight.indirectSpecular *= mix(1.0, min(hfGi, 1.6), 0.85);
  reflectedLight.directSpecular *= mix(1.0, hfGd, 0.8);
}
#endif
`;

  /** The light code to follow that of the ground-view armor shader. */
  function dress(sh) {
    if (!sh.fragmentShader.includes('#include <common>')) { api.broken = true; return ''; }
    Object.assign(sh.uniforms, U);
    // Links of running tracks leave the place they were built in.
    const run = sh.vertexShader.includes('runTo') && sh.vertexShader.includes('#include <project_vertex>');
    if (run) sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + GATE + '\nvarying vec3 hfP;\n#endif\n')
      .replace('#include <project_vertex>', GATE + '\nhfP = transformed;\n#endif\n#include <project_vertex>');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + (run ? '\n#define HF_RUN' : '') + PARS);
    return BODY;
  }

  const api = {
    U, stats, broken: false, bake, gather, bind, prepare, drop: () => ahead.clear(), at, dress, BODY, PARS,
    grid: { CELL, NX, NY, NZ, SLOTS, FAR, MINE },
    set(v) { U.hfA.value[0] = v; },
  };
  D.FPHullForm = api;
})(typeof window !== 'undefined' ? window : globalThis);
