/* global Dune2 */
/**
 * Form shading for vehicle hulls seen from the ornithopter.
 *
 * Under the low flight sun a sunlit flank takes more sun than the deck while the sky
 * favours the deck, so the two come out alike; flanks turned away get no light off the
 * sand and sink. The per-vertex occlusion of the light models also cannot show where a
 * sponson meets a long flank. Here, for hulls in flight only, the light on armor is
 * remodelled and each model gets a small baked field of openness and face falloff,
 * shared by its light and detailed versions.
 *
 * The code sits in the shared batched armor shader behind one uniform that is zero
 * outside flight, so the command view and the tactical inset draw as before.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const TW = 128, TH = 64, COLS = 8, ROWS = 8, AW = TW * COLS, AH = TH * ROWS;
  // Projections in a tile: [x, y, w, h, u axis, v axis, depth axis, sign]
  const VIEWS = [
    [0, 0, 64, 32, 2, 1, 0, 1],
    [64, 0, 64, 32, 2, 1, 0, -1],
    [0, 32, 64, 32, 2, 0, 1, 1],
    [64, 32, 32, 32, 0, 1, 2, -1],
    [96, 32, 32, 32, 0, 1, 2, 1],
  ];
  const PAD = 1;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const v4 = (x, y, z, w) => ({ value: new Float32Array([x, y, z, w]) });

  // Tunables. A: strength, key raise, bounce, gain. B: openness, falloff, separation, shoulder.
  // C: gain at sunset, gain under overcast, shaping of sky light.
  const U = {
    afA: v4(0, 1.15, 1.05, 1),
    afB: v4(1.2, 1.35, 1.15, 1.5),
    afC: v4(0.74, 0.81, 1.2, 1),
    afMap: { value: null },
  };
  let atlas = null, used = 0, on = false;
  const tiles = new Map();
  const stats = { baked: 0, ms: 0, worst: 0 };

  // ---------- baking ----------
  function tris(list) {
    let n = 0;
    for (const g of list) n += g.P.length;
    const out = new Float32Array(n);
    let o = 0;
    for (const g of list) {
      const P = g.P, t = g.o || [0, 0, 0];
      for (let i = 0; i < P.length; i += 3) { out[o++] = P[i] + t[0]; out[o++] = P[i + 1] + t[1]; out[o++] = P[i + 2] + t[2]; }
    }
    return out;
  }

  function bounds(P) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    for (let k = 0; k < 3; k++) if (hi[k] - lo[k] < 0.5) hi[k] = lo[k] + 0.5;
    return { lo, hi };
  }

  /** Outermost depth over one projection, in meters along its outward axis. */
  function depths(P, B, V) {
    const w = V[2] - 2 * PAD, h = V[3] - 2 * PAD, ua = V[4], va = V[5], da = V[6], sg = V[7];
    const lu = B.lo[ua], lv = B.lo[va];
    const su = w / (B.hi[ua] - lu), sv = h / (B.hi[va] - lv);
    const Z = new Float32Array(w * h).fill(-1e9);
    for (let t = 0; t < P.length; t += 9) {
      const ax = (P[t + ua] - lu) * su, ay = (P[t + va] - lv) * sv, ad = P[t + da] * sg;
      const bx = (P[t + 3 + ua] - lu) * su - ax, by = (P[t + 3 + va] - lv) * sv - ay, bd = P[t + 3 + da] * sg - ad;
      const cx = (P[t + 6 + ua] - lu) * su - ax, cy = (P[t + 6 + va] - lv) * sv - ay, cd = P[t + 6 + da] * sg - ad;
      const det = bx * cy - cx * by;
      const pi = Math.min(w - 1, ax | 0), pj = Math.min(h - 1, ay | 0);
      if (pi >= 0 && pj >= 0 && ad > Z[pj * w + pi]) Z[pj * w + pi] = ad;
      if (Math.abs(det) < 1e-6) continue;
      const i0 = Math.max(0, Math.floor(ax + Math.min(0, bx, cx))), i1 = Math.min(w - 1, Math.floor(ax + Math.max(0, bx, cx)));
      const j0 = Math.max(0, Math.floor(ay + Math.min(0, by, cy))), j1 = Math.min(h - 1, Math.floor(ay + Math.max(0, by, cy)));
      for (let j = j0; j <= j1; j++) {
        const py = j + 0.5 - ay;
        for (let i = i0; i <= i1; i++) {
          const px = i + 0.5 - ax;
          const s = (px * cy - cx * py) / det;
          if (s < -0.01) continue;
          const r = (bx * py - px * by) / det;
          if (r < -0.01 || s + r > 1.01) continue;
          const d = ad + s * bd + r * cd, c = j * w + i;
          if (d > Z[c]) Z[c] = d;
        }
      }
    }
    return { Z, w, h, mu: 1 / su, mv: 1 / sv };
  }

  /** Soften three fields at once along each surface. */
  function blur(A, B, C, Z, w, h) {
    const OA = new Float32Array(A.length), OB = new Float32Array(A.length), OC = new Float32Array(A.length);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const c = j * w + i, z = Z[c];
      if (z < -1e8) continue;
      let sa = 0, sb = 0, sc = 0, n = 0;
      const b0 = j > 0 ? -1 : 0, b1 = j < h - 1 ? 1 : 0, a0 = i > 0 ? -1 : 0, a1 = i < w - 1 ? 1 : 0;
      for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
        const q = c + b * w + a, zq = Z[q];
        if (zq < -1e8 || Math.abs(zq - z) > 0.35) continue;
        const k = a || b ? 1 : 2;
        sa += A[q] * k; sb += B[q] * k; sc += C[q] * k; n += k;
      }
      OA[c] = sa / n; OB[c] = sb / n; OC[c] = sc / n;
    }
    return { open: OA, fall: OB, edge: OC };
  }

  // Walk up or down this face while it stays one surface.
  function walk(Z, w, h, i, j, z, dir, jump) {
    let prev = z, k = 0, y = j + dir;
    for (; y >= 0 && y < h; y += dir) {
      const q = Z[y * w + i];
      if (q < -1e8 || Math.abs(q - prev) > jump || Math.abs(q - z) > 0.9) return k;
      prev = q; k++;
    }
    return k;
  }

  /** Openness, place on the face and shoulder for one projection. */
  function field(F, side, grounded) {
    const { Z, w, h, mu, mv } = F, n = w * h;
    const open = new Float32Array(n), edge = new Float32Array(n);
    let fall = new Float32Array(n);
    const REACH = 1.6, STEPS = 6, DIRS = 8;
    const DX = new Int32Array(DIRS * STEPS), DY = new Int32Array(DIRS * STEPS), RR = new Float64Array(DIRS * STEPS), FD = new Float64Array(DIRS * STEPS);
    const WT = new Float64Array(DIRS), RIM = new Float64Array(DIRS);
    let tot = 0;
    for (let d = 0; d < DIRS; d++) {
      const a = (d / DIRS) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
      // On a flank the sky is overhead, so what juts out above hides the most.
      WT[d] = side ? 0.35 + 1.65 * Math.max(0, dy) + 0.3 * Math.abs(dx) : 1;
      RIM[d] = !side ? 0.5 : dy > -0.1 ? Math.max(0, dy) + 0.3 : 0;
      for (let s = 1; s <= STEPS; s++) {
        const r = (REACH * s * s) / (STEPS * STEPS) + 0.12, o = d * STEPS + s - 1;
        DX[o] = Math.round((dx * r) / mu); DY[o] = Math.round((dy * r) / mv); RR[o] = r * r; FD[o] = 1 - (0.5 * r) / (REACH + 0.2);
      }
      tot += WT[d];
    }
    const jump = Math.max(0.22, mv * 1.6), floor = side && grounded;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const c = j * w + i, z = Z[c];
      if (z < -1e8) continue;
      let hid = 0, drop = 0;
      for (let d = 0, o = 0; d < DIRS; d++) {
        const rim = RIM[d], o2 = o + 2, o1 = o + STEPS;
        let m = 0;
        for (; o < o1; o++) {
          const x = i + DX[o], y = j + DY[o];
          const q = floor && y < 0 ? z + 1.5 : x < 0 || y < 0 || x >= w || y >= h ? -1e9 : Z[y * w + x];
          const up = q - z - 0.06;
          if (up > 0) { const k = (up / Math.sqrt(up * up + RR[o])) * FD[o]; if (k > m) m = k; }
          if (o < o2 && rim) { const dn = z - Math.max(q, z - 1); if (dn > 0.2) drop += Math.min(1, dn / 0.6) * rim; }
        }
        hid += m * WT[d];
      }
      open[c] = clamp(1 - (1.9 * hid) / tot, 0, 1);
      edge[c] = clamp(drop / (side ? 2.2 : 3), 0, 1);
      if (side) {
        const up = (walk(Z, w, h, i, j, z, 1, jump) + 0.5) * mv, dn = (walk(Z, w, h, i, j, z, -1, jump) + 0.5) * mv;
        const rel = dn / (up + dn), met = Math.exp(-up / 1.3);
        fall[c] = clamp(0.55 * rel + 0.45 * met, 0, 1);
      } else fall[c] = 0.5;
    }
    if (side) {
      // Even out the falloff along the face, so one rivet or hatch leaves no streak.
      const O = new Float32Array(n);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const c = j * w + i;
        if (Z[c] < -1e8) continue;
        let s = 0, k = 0;
        for (let a = -4; a <= 4; a++) {
          const x = i + a;
          if (x < 0 || x >= w || Math.abs(Z[c + a] - Z[c]) > 0.3) continue;
          s += fall[c + a] * (5 - Math.abs(a)); k += 5 - Math.abs(a);
        }
        O[c] = s / k;
      }
      fall = O;
    }
    return blur(open, fall, edge, Z, w, h);
  }

  /** Spread into the empty texels so filtering at the outline stays clean. */
  function spread(val, has, w, h) {
    const was = new Uint8Array(has.length);
    for (let pass = 0; pass < 3; pass++) {
      was.set(has);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const c = j * w + i;
        if (was[c]) continue;
        const r = i < w - 1 && was[c + 1] ? c + 1 : -1, l = i > 0 && was[c - 1] ? c - 1 : -1;
        const u = j < h - 1 && was[c + w] ? c + w : -1, d = j > 0 && was[c - w] ? c - w : -1;
        const n = (r >= 0) + (l >= 0) + (u >= 0) + (d >= 0);
        if (!n) continue;
        for (let k = 0; k < 4; k++) {
          let s = 0;
          if (r >= 0) s += val[r * 4 + k];
          if (l >= 0) s += val[l * 4 + k];
          if (u >= 0) s += val[u * 4 + k];
          if (d >= 0) s += val[d * 4 + k];
          val[c * 4 + k] = s / n;
        }
        has[c] = 1;
      }
    }
  }

  /** Bake one projection of a model into an RGBA tile. */
  function bakeView(P, B, V, grounded, out) {
    const F = depths(P, B, V), side = V[6] !== 1, S = field(F, side, grounded);
    const da = V[6], sg = V[7], span = B.hi[da] - B.lo[da], d0 = sg > 0 ? B.lo[da] : -B.hi[da];
    const { Z, w, h } = F;
    const val = new Float32Array(w * h * 4), has = new Uint8Array(w * h);
    for (let c = 0; c < w * h; c++) if (Z[c] > -1e8) {
      has[c] = 1;
      val[c * 4] = clamp((Z[c] - d0) / span, 0, 1); val[c * 4 + 1] = S.open[c]; val[c * 4 + 2] = S.fall[c]; val[c * 4 + 3] = S.edge[c];
    }
    spread(val, has, w, h);
    for (let j = 0; j < V[3]; j++) for (let i = 0; i < V[2]; i++) {
      const c = clamp(j - PAD, 0, h - 1) * w + clamp(i - PAD, 0, w - 1), o = ((V[1] + j) * TW + V[0] + i) * 4;
      if (has[c]) for (let k = 0; k < 4; k++) out[o + k] = Math.round(val[c * 4 + k] * 255);
      else { out[o] = 0; out[o + 1] = 255; out[o + 2] = 128; out[o + 3] = 0; }
    }
  }

  /** Bake the five projections of a model into an RGBA tile. */
  function bakeTile(own, others, grounded) {
    const B = bounds(own), P = others && others.length ? tris([{ P: own }, { P: others }]) : own;
    const out = new Uint8Array(TW * TH * 4);
    for (const V of VIEWS) bakeView(P, B, V, grounded, out);
    return { B, out };
  }

  // Tiles baked ahead of need, one projection at a time. They take their place in the atlas only when wanted.
  const early = new Map();
  function earlyFor(key, own, others, grounded) {
    let E = early.get(key);
    if (!E) early.set(key, (E = { B: bounds(own), P: others && others.length ? tris([{ P: own }, { P: others }]) : own, grounded, out: new Uint8Array(TW * TH * 4), v: 0, ms: 0 }));
    return E;
  }
  function advance(E) {
    const t0 = performance.now();
    bakeView(E.P, E.B, VIEWS[E.v++], E.grounded, E.out);
    E.ms += performance.now() - t0;
    return E.v >= VIEWS.length;
  }

  const posOf = (g) => (g && !g.index && g.attributes && g.attributes.position ? g.attributes.position.array : null);

  function tileFor(key, own, others, grounded, THREE) {
    let T = tiles.get(key);
    if (T) return T;
    if (used >= COLS * ROWS) return null;
    if (!atlas) {
      atlas = new Uint8Array(AW * AH * 4);
      const t = new THREE.DataTexture(atlas, AW, AH, THREE.RGBAFormat, THREE.UnsignedByteType);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      U.afMap.value = t;
    }
    const t0 = performance.now(), E = early.get(key);
    if (E) { early.delete(key); while (E.v < VIEWS.length) advance(E); }
    const { B, out } = E || bakeTile(own, others, grounded);
    const ms = performance.now() - t0 + (E ? E.ms : 0);
    stats.baked++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms);
    const tx = (used % COLS) * TW, ty = Math.floor(used / COLS) * TH;
    used++;
    for (let j = 0; j < TH; j++) atlas.set(out.subarray(j * TW * 4, (j + 1) * TW * 4), ((ty + j) * AW + tx) * 4);
    U.afMap.value.needsUpdate = true;
    T = { B, x: tx, y: ty };
    tiles.set(key, T);
    return T;
  }

  const keyOf = (K) => ((K.info && K.info.nation) || K.owner) + ':' + K.type;
  const partsOf = (K) => K.parts.map((p) => {
    const c = p.path.length && K.tree ? K.tree.children[p.path[0]] : null;
    return { P: posOf(p.geo), o: c ? [c.position.x, c.position.y, c.position.z] : [0, 0, 0] };
  });
  const formOf = (p) => { const m = p.batch && p.batch.mesh && p.batch.mesh.material; return m && m.userData && m.userData.airForm; };

  /** Bake what bake() will want for about `ms` milliseconds. True once all of it is in hand. */
  function prepare(K, ms) {
    if (K.airForm || K.airFormAhead) return true;
    try {
      const end = performance.now() + ms;
      const list = K.parts && K.parts.length ? partsOf(K) : null, key = keyOf(K);
      if (list && list[0].P) for (let i = 0; i < list.length; i++) {
        const id = key + ':' + i;
        if (!formOf(K.parts[i]) || !list[i].P || tiles.has(id)) continue;
        if (!early.has(id) && used + early.size >= COLS * ROWS) break;
        const E = early.get(id) || earlyFor(id, list[i].P, i ? null : tris(list.slice(1).filter((q) => q.P)), !i);
        while (E.v < VIEWS.length) {
          advance(E);
          if (performance.now() > end) return false;
        }
      }
    } catch (e) { /* bake() reports it */ }
    K.airFormAhead = true;
    return true;
  }

  /** Give the parts of one kind of vehicle their baked field. */
  function bake(K, THREE) {
    K.airForm = true;
    try {
      if (!THREE || !K.parts || !K.parts.length) return;
      const key = keyOf(K), list = partsOf(K);
      if (!list[0].P) return;
      K.parts.forEach((p, i) => {
        const m = p.batch && p.batch.mesh && p.batch.mesh.material, F = m && m.userData && m.userData.airForm;
        if (!F || !list[i].P) return;
        // The turret shades the deck around it.
        const T = tileFor(key + ':' + i, list[i].P, i ? null : tris(list.slice(1).filter((q) => q.P)), !i, THREE);
        if (!T) return;
        const { lo, hi } = T.B;
        F.lo.value.set([lo[0], lo[1], lo[2], T.x]);
        F.hi.value.set([hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], T.y + 1]);
      });
    } catch (e) { console.warn('air form skipped', e); }
  }

  // ---------- shading ----------
  const PARS = `
uniform vec4 afA; uniform vec4 afB; uniform vec4 afC; uniform vec4 afLo; uniform vec4 afHi; uniform sampler2D afMap;
vec4 afLook(vec4 R, vec2 uv) {
  vec2 t = vec2(afLo.w, afHi.w - 1.0) + R.xy + ${PAD.toFixed(1)} + clamp(uv, 0.0, 1.0) * (R.zw - ${(2 * PAD).toFixed(1)});
  return textureLod(afMap, t / vec2(${AW.toFixed(1)}, ${AH.toFixed(1)}), 0.0);
}
// x: openness, y: place on the face (1 at its head), z: shoulder.
vec3 afField(vec4 R, vec2 uv, float d, float span) {
  vec4 s = afLook(R, uv);
  float behind = smoothstep(0.25, 0.9, (s.r - d) * span);
  return vec3(mix(s.g, min(s.g, 0.35), behind), mix(s.b, 0.3, behind), s.a * (1.0 - behind));
}
`;

  const rect = (i) => `vec4(${VIEWS[i].slice(0, 4).map((v) => v.toFixed(1)).join(', ')})`;

  const body = (keep, hole) => `
#if NUM_DIR_LIGHTS > 0 && defined( RE_Direct )
if (afA.x > 0.0) {
  vec3 afN = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
  vec3 afL = inverseTransformDirection(directionalLights[0].direction, viewMatrix);
  vec3 afV = inverseTransformDirection(geometryViewDir, viewMatrix);
  vec3 afSun = directionalLights[0].color;
  float afGrey = smoothstep(0.45, 1.0, afSun.b / max(afSun.r, 0.001));
  float afPow = dot(afSun, vec3(0.2126, 0.7152, 0.0722));
  // How clear the sky is: rain and storms dim the sun.
  float afClear = clamp(afPow / mix(3.2, 1.85, afGrey), 0.0, 1.0);
  float afKeep = clamp(${keep}, 0.0, 1.0);

  vec3 afW3 = vec3(0.2126, 0.7152, 0.0722);
  vec3 afAlb = max(material.diffuseColor, vec3(0.004));
  float afA1 = dot(afAlb, afW3);
  float afDir = dot(reflectedLight.directDiffuse, afW3) / afA1;
  float afFull = max(afPow * RECIPROCAL_PI, 0.05);
  float afNl = max(dot(afN, afL), 0.0);
  float afLit = clamp(afDir / afFull, 0.0, 1.2);
  #ifdef ASMK_KEEP
  afLit = clamp(afDir / (afFull * max(asmkKeep, 0.3)), 0.0, 1.2);
  #endif

  // The baked field.
  vec3 afF = vec3(0.8, 0.5, 0.0);
  float afHave = 0.0;
  ${hole}
  if (afHi.w > 0.5 && afHave >= 0.0) {
    vec3 q = clamp((vP - afLo.xyz) / afHi.xyz, 0.0, 1.0);
    vec3 w = N0 * N0; w *= w; w.y *= step(0.0, N0.y);
    w /= max(w.x + w.y + w.z, 1e-4);
    vec3 f = vec3(0.0);
    if (w.x > 0.02) f += w.x * (N0.x > 0.0 ? afField(${rect(0)}, q.zy, q.x, afHi.x) : afField(${rect(1)}, q.zy, 1.0 - q.x, afHi.x));
    if (w.y > 0.02) f += w.y * afField(${rect(2)}, q.zx, q.y, afHi.y);
    if (w.z > 0.02) f += w.z * (N0.z < 0.0 ? afField(${rect(3)}, q.xy, 1.0 - q.z, afHi.z) : afField(${rect(4)}, q.xy, q.z, afHi.z));
    float ws = dot(w, step(0.02, w));
    if (ws > 0.3) { afF = f / ws; afHave = 1.0; }
  }
  float afUp = smoothstep(0.25, 0.85, afN.y);
  float afSide = 1.0 - afUp;

  // Sun: move weight from sunlit flanks onto decks, as a higher sun would.
  vec3 afHiL = normalize(vec3(afL.x, max(afL.y, 0.05) + afA.y * mix(0.8, 0.9, afGrey), afL.z));
  float afNl2 = max(dot(afN, afHiL), 0.0);
  float afKd = clamp((afNl2 + 0.15) / (afNl + 0.15), 0.5, 1.7) * mix(0.85, 1.12, afUp);

  // Faces turned differently take different shares, even where the sun treats them alike.
  vec2 afAz = normalize(afL.xz + 1e-4);
  vec2 afKey = vec2(afAz.x * 0.77 - afAz.y * 0.64, afAz.x * 0.64 + afAz.y * 0.77);
  float afTurn = dot(afN.xz, afKey);
  // And from beside the eye, on the sunny hand, so two visible sides seldom match.
  vec2 afVz = normalize(afV.xz + 1e-4);
  vec2 afPerp = vec2(-afVz.y, afVz.x);
  float afHand = clamp(dot(afPerp, afAz) * 3.0, -1.0, 1.0);
  vec2 afEyeD = afVz * 0.55 + afPerp * 0.84 * afHand;
  float afEye = dot(afN.xz, afEyeD) - 0.4;
  float afSep = max(0.45, 1.0 + afB.z * afSide * (0.4 * afTurn + 0.65 * afEye));

  float afHv = max(afHave, 0.0);
  float afOpen = mix(1.0, mix(0.3, 1.18, afF.x), afB.x * afHv * mix(1.0, 0.8, afUp));
  float afFall = mix(1.0, mix(0.52, 1.42, afF.y), afB.y * afSide * afHv);
  float afEdge = 1.0 + 0.4 * afB.w * afF.z * afHv;

  // Light off the sand onto what the sun misses.
  float afMiss = 1.0 - smoothstep(0.05, 0.45, afLit);
  vec3 afBack = afSun * vec3(0.62, 0.52, 0.42) * RECIPROCAL_PI * afA.z * mix(0.46, 0.5, afGrey) * afClear;
  vec3 afAdd = material.diffuseColor * afBack * afMiss * (0.25 + 0.75 * afSide) * mix(0.5, 1.0, clamp(vOcc, 0.0, 1.0));

  float afGain = afA.w * mix(afC.x, afC.y, afGrey);
  float afG = afSep * afOpen * afFall * afEdge * afGain;
  // Shade keeps its detail: what the sun misses is never pushed far down.
  float afGi = mix(afG, max(afG, 0.55 * afGain), afMiss);
  float afKi = mix(1.0, mix(mix(0.9, 0.85, afGrey), mix(1.15, 1.25, afGrey), afUp), afC.z);
  vec3 dD = reflectedLight.directDiffuse * afKd * afG;
  vec3 iD = (reflectedLight.indirectDiffuse * afKi + afAdd) * afGi;
  float afK = clamp(afA.x, 0.0, 1.0) * mix(1.0, 0.5, afKeep);
  reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, dD, afK);
  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, iD, afK);
  reflectedLight.directSpecular *= mix(1.0, clamp(afKd * afG, 0.3, 1.5), afK);
  reflectedLight.indirectSpecular *= mix(1.0, clamp(afG * afKi, 0.3, 1.5), afK);
}
#endif
`;

  function splice(sh, F, keep, hole) {
    const f = sh.fragmentShader;
    if (!f || !f.includes('#include <lights_fragment_end>') || !f.includes('vec3 N0 = normalize(vN);')) return false;
    Object.assign(sh.uniforms, U, { afLo: F.lo, afHi: F.hi });
    sh.fragmentShader = f
      .replace('#include <common>', '#include <common>' + PARS)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>' + body(keep, hole));
    if (D.AirSmokeShade) D.AirSmokeShade.unit(sh);
    return true;
  }
  const slot = () => ({ lo: v4(0, 0, 0, 0), hi: v4(1, 1, 1, 0) });

  let patched = false;
  function install() {
    const A = D.FPArmor;
    if (patched || !A || !A.material) return;
    const make0 = A.material;
    A.material = function (scheme) {
      const m = make0.apply(this, arguments);
      if (scheme && scheme.side && m && m.onBeforeCompile && m.userData) {
        const prev = m.onBeforeCompile, key = m.customProgramCacheKey, F = (m.userData.airForm = slot());
        m.onBeforeCompile = function (sh, r) {
          prev.call(this, sh, r);
          if (!splice(sh, F, 'mark', '')) api.broken = true;
        };
        m.customProgramCacheKey = function () { return key.call(this) + '-form'; };
      }
      return m;
    };
    patched = true;
  }

  const api = {
    U, stats, broken: false, off: false, bake, prepare, bakeTile, install, VIEWS,
    /** On only while the flight view draws. */
    set(v) { on = !!v; U.afA.value[0] = on && !api.off ? 1 : 0; if (D.AirSmokeShade) D.AirSmokeShade.setAir(on); },
    /** Wrecks of js/fp/airfield.js: the hull keeps its field, loose turrets do without. */
    wreck(sh, live) {
      const F = (live && live.userData && live.userData.airForm) || slot();
      if (!sh.vertexShader.includes('#include <begin_vertex>') || !sh.vertexShader.includes('aK')) return;
      if (!splice(sh, F, 'wIn', 'if (afHull < 0.5) afHave = -1.0;')) return;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nflat varying float afHull;').replace('#include <begin_vertex>', '#include <begin_vertex>\nafHull = aK.z > 0.0 ? 1.0 : 0.0;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nflat varying float afHull;');
    },
  };
  install();
  D.AirForm = api;
})(typeof window !== 'undefined' ? window : globalThis);
