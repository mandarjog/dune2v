/* global Dune2 */
/**
 * Tank ruts seen from the tank view. The ribbon of track marks in effects.js keeps
 * its buffers, lifetime and erasure; this module adds the shading for the eye on the
 * ground. Each rut is a trench pressed into the sand: a packed floor printed by the
 * track shoes, walls that crumble in places and uneven berms of loose sand pushed
 * aside. The line of sight is walked down into a baked height field and the sunward
 * wall throws its shadow across the floor. Where ruts cross or tracks slide round,
 * the ground turns to churned sand and the marks share it instead of stacking.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };

  // In half-widths of the tread, as in effects.js.
  const RUT = 2.6, PRINT = 0.85, TILE = 16 * PRINT;
  const PRINTS = 32, LONG = PRINTS * PRINT; // the baked stretch holds two of the old tiles
  const W = 192, T = 1024, C = 256;
  const DEEP = 0.38, BERM = 0.15;
  const LOW = -0.6, HIGH = 0.42, HMAX = 1.5, GMAX = 2.0;
  const byte = (v) => Math.round(clamp01(v) * 255);
  const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / GMAX) * 127)));

  function noise(seed) {
    let s = seed;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const L = new Float32Array(64 * 64);
    for (let i = 0; i < L.length; i++) L[i] = r();
    // Value noise repeating every py cells along y (py <= 64) and every px along x.
    const N = (x, y, py = 64, px = 64) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = ((ix % px) + px) % px, b = (a + 1) % px, c = (((iy % py) + py) % py) << 6, d = (((((iy % py) + py) % py) + 1) % py) << 6;
      const p = L[c + a] + (L[c + b] - L[c + a]) * u, q = L[d + a] + (L[d + b] - L[d + a]) * u;
      return p + (q - p) * v;
    };
    return { r, N };
  }

  /** Box blur of a w by h field, wrapping along y and, if asked, along x. */
  function blur(A, w, h, B, wrap) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * B + 1;
    const X = wrap ? (x) => (x + w) % w : (x) => (x < 0 ? 0 : x >= w ? w - 1 : x);
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -B; x <= B; x++) s += A[y * w + X(x)];
      for (let x = 0; x < w; x++) { tmp[y * w + x] = s / n; s += A[y * w + X(x + B + 1)] - A[y * w + X(x - B)]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -B; y <= B; y++) s += tmp[((y + h) % h) * w + x];
      for (let y = 0; y < h; y++) { out[y * w + x] = s / n; s += tmp[((y + B + 1) % h) * w + x] - tmp[((y - B + h) % h) * w + x]; }
    }
    return out;
  }

  /**
   * Four maps. The trench: slopes, height and cover; then how steeply it rises toward
   * +x, -x, +y and -y; then the slopes and creases of the prints and how deep the hollow
   * is. The last is a tile of churned sand for ground that tracks have slid over or crossed.
   */
  function* bake() {
    const { r, N } = noise(29);
    const cu = (2 * RUT) / W, cv = LONG / T;
    // Noise of about `s` half-widths that repeats along the stretch.
    const tile = (x, y, s, o) => { const p = Math.max(1, Math.min(64, Math.round(LONG / s))); return N((x * p) / LONG + o, (y / LONG) * p, p); };
    const fbm = (x, y, s, o) => (tile(x, y, s, o) * 0.55 + tile(x, y, s / 2, o + 17) * 0.3 + tile(x, y, s / 4, o + 41) * 0.15 - 0.5) * 2.6;

    const prints = [];
    for (let i = 0; i < PRINTS; i++) prints.push({ k: 0.75 + r() * 0.4, at: (r() - 0.5) * 0.08, tilt: (r() - 0.5) * 0.1, l: 0.85 + r() * 0.2, rt: 0.85 + r() * 0.2, wide: 0.85 + r() * 0.35 });

    // Soft lumps of crumbled sand on the berms and a few fallen onto the floor.
    const clod = new Float32Array(W * T);
    for (let i = 0; i < 220; i++) {
      if (i % 40 === 39) yield 1;
      const inside = i % 6 === 0, sd = r() < 0.5 ? -1 : 1;
      const x = sd * (inside ? 0.35 + r() * 0.5 : 1.1 + r() * 0.45 + r() * r() * 0.75), y = r() * LONG;
      const big = r() * r(), rad = inside ? 0.1 + big * 0.12 : 0.14 + big * 0.24;
      const ht = rad * (inside ? 0.2 : 0.2) * (0.6 + 0.6 * r()), el = 0.75 + r() * 0.6, rot = r() * 3.14, cr = Math.cos(rot), sr = Math.sin(rot), wob = r() * 50;
      const n = Math.ceil((rad * 1.6) / cu), cx = Math.round((x + RUT) / cu), cy = Math.round(y / cv);
      for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) {
        const px = cx + k;
        if (px < 0 || px >= W) continue;
        const a = ((k * cr + j * sr) * cu) / (rad * el), b = ((j * cr - k * sr) * cu) / rad;
        const q = 1 - (a * a + b * b) * (0.8 + 0.4 * N(px * 0.35 + wob, (cy + j) * 0.35));
        if (q <= 0) continue;
        const at = ((cy + j + T) % T) * W + px;
        clod[at] = Math.max(clod[at], ht * q * q * (1.5 - 0.5 * q));
      }
    }
    yield;

    const H = new Float32Array(W * T), Hs = new Float32Array(W * T), Hf = new Float32Array(W * T);
    const A = new Uint8Array(W * T * 4), B = new Uint8Array(W * T * 4), M = new Uint8Array(W * T * 4);
    const side = [0, 23];
    for (let y = 0; y < T; y++) {
      if (y % 128 === 127) yield;
      else if (y % 16 === 15) yield 1;
      const v = (y + 0.5) * cv;
      const sink = 1 + fbm(5, v, 9, 3) * 0.22;
      const S = side.map((o) => {
        // Stretches where the wall has slumped back in.
        const slump = sm(0.0, 0.6, fbm(11, v, 3.4, o + 7));
        return {
          slump,
          wander: fbm(2, v, 4.5, o) * 0.12 + (tile(7, v, 0.9, o + 5) - 0.5) * 0.16,
          heap: Math.max(0.2, 0.9 + fbm(4, v, 3.0, o + 13) * 1.3) * (1 - 0.5 * slump),
          reach: 2.15 + fbm(9, v, 2.7, o + 29) * 0.5,
        };
      });
      for (let x = 0; x < W; x++) {
        const i = y * W + x, u = (x + 0.5) * cu - RUT, E = S[u < 0 ? 0 : 1], au = Math.abs(u);
        const edge = sm(RUT, RUT - 0.45, au);
        const n1 = fbm(u + 20, v, 1.3, 50), n2 = (tile(u + 20, v, 0.45, 8) - 0.5) * 2;
        const e = au + (E.wander + n1 * 0.12) * sm(0.2, 0.8, au);
        const foot = 0.7 - 0.25 * E.slump, crest = 1.4 + 0.12 * E.slump;
        const top = BERM * E.heap * sink, deep = DEEP * sink;
        // Flat packed floor, a wall at the angle sand rests at, a rounded crest and a long outer spill.
        const w = clamp01((e - foot) / (crest - foot));
        const wall = 0.75 * (w * w * (3 - 2 * w)) + 0.25 * w;
        const t = clamp01((e - crest) / (E.reach - crest + 0.1));
        const outer = top * (1 - t) * (1 - t) * (1 + 1.2 * t);
        let base = e < crest ? -deep + (deep + top) * wall : outer;
        if (e > crest - 0.12 && e < crest + 0.12) base -= 0.012 * (1 - Math.abs(e - crest) / 0.12);
        const cover = sm(E.reach + 0.1, E.reach - 0.6, e + n1 * 0.3 + n2 * 0.08) * edge;
        const loose = sm(foot - 0.05, crest, e);
        const lump = (n1 * 0.075 + n2 * 0.02) * (0.1 + 0.9 * loose) * cover;
        // Sand running down the wall in small chutes.
        const chute = (tile(u * 0.5 + 30, v, 0.8, 21) - 0.5) * 0.08 * sm(foot, foot + 0.2, e) * sm(crest + 0.1, crest - 0.15, e);
        Hs[i] = (base + lump * 0.7) * edge;

        // Each shoe presses a pad and squeezes a ridge of sand up between itself and the next.
        const q0 = v / PRINT + n1 * 0.1;
        const pi = Math.floor(q0);
        const P = prints[((pi % PRINTS) + PRINTS) % PRINTS];
        const f = q0 - pi - 0.5 - P.at - P.tilt * u;
        const span = u < 0 ? P.l : P.rt;
        const across = 1 - sm(span - 0.3, span + 0.1, au + n2 * 0.05);
        const whole = 0.5 + 0.5 * sm(-0.5, 0.3, fbm(u + 40, v, 1.1, 33));
        const fw = (f < 0 ? 0.17 : 0.3) * P.wide;
        const ridge = Math.exp(-((f / fw) ** 2));
        const groove = Math.exp(-(((f - 0.24 * P.wide) / 0.14) ** 2));
        const pr = (ridge * 0.1 - groove * 0.03) * P.k * whole * across;
        const fine = pr * (1 - 0.6 * E.slump * sm(0.3, 0.7, au)) + clod[i] * cover + lump * 0.3 + chute + n2 * 0.004 * cover;
        Hf[i] = fine * edge;
        H[i] = Math.max(LOW, Math.min(HIGH, Hs[i] + Hf[i]));
        A[i * 4 + 2] = byte((Math.max(LOW, Math.min(HIGH, Hs[i])) - LOW) / (HIGH - LOW));
        A[i * 4 + 3] = byte(cover);
        M[i * 4 + 3] = byte(clamp01(-base / DEEP) * edge);
      }
    }
    yield;
    const bl = blur(Hf, W, T, 5, false);
    yield 1;
    for (let y = 0; y < T; y++) for (let x = 0; x < W; x++) {
      if (x === 0 && y % 128 === 127) yield 1;
      const i = y * W + x, l = Math.max(0, x - 1), rt = Math.min(W - 1, x + 1);
      const dn = ((y + 1) % T) * W + x, up = ((y + T - 1) % T) * W + x;
      A[i * 4] = enc((Hs[y * W + rt] - Hs[y * W + l]) / ((rt - l) * cu));
      A[i * 4 + 1] = enc((Hs[dn] - Hs[up]) / (2 * cv));
      M[i * 4] = enc((Hf[y * W + rt] - Hf[y * W + l]) / ((rt - l) * cu));
      M[i * 4 + 1] = enc((Hf[dn] - Hf[up]) / (2 * cv));
      M[i * 4 + 2] = byte(0.5 + (Hf[i] - bl[i]) * 8);
    }
    yield;
    // How steeply the sand rises around each point, for the shadows the walls and prints cast.
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]], STEPS = [2, 4, 7, 11, 16, 23, 32, 44, 60];
    for (let d = 0; d < 4; d++) {
      const [dx, dy] = dirs[d], n = dx ? STEPS.length : 6;
      for (let y = 0; y < T; y++) for (let x = 0; x < W; x++) {
        if (x === 0 && y % 32 === 31) yield 1;
        const i = y * W + x, h0 = (dx ? Hs : H)[i];
        let best = 0;
        for (let k = 0; k < n; k++) {
          const s = STEPS[k], X = x + dx * s;
          if (X < 0 || X >= W) break;
          const g = ((dx ? Hs : H)[((y + dy * s + T) % T) * W + X] - h0) / (s * cu);
          if (g > best) best = g;
        }
        B[i * 4 + d] = byte(best / HMAX);
      }
      yield;
    }

    // Churned sand: overlapping gouges and heaps, slopes in R and G, height in B, crease in A.
    const G = new Float32Array(C * C), K = new Uint8Array(C * C * 4);
    for (let i = 0; i < 110; i++) {
      if (i % 40 === 39) yield 1;
      const cx = r() * C, cy = r() * C, len = 16 + r() * 30, wid = 7 + r() * 10, rot = r() * 3.14, cr = Math.cos(rot), sr = Math.sin(rot);
      const amp = (i % 2 ? 1 : -1) * (0.5 + r() * 0.8), n = Math.ceil(len * 1.8);
      for (let j = -n; j <= n; j++) for (let k = -n; k <= n; k++) {
        const a = (k * cr + j * sr) / len, b = (j * cr - k * sr) / wid, q = a * a + b * b;
        if (q > 3) continue;
        G[(((Math.round(cy) + j) % C + C) % C) * C + (((Math.round(cx) + k) % C + C) % C)] += amp * Math.exp(-q * 1.6);
      }
    }
    for (let y = 0; y < C; y++) {
      if (y % 32 === 31) yield 1;
      for (let x = 0; x < C; x++) G[y * C + x] += (N(x / 16, y / 16, 16, 16) - 0.5) * 0.9 + (N(x / 8, y / 8, 32, 32) - 0.5) * 0.5;
    }
    yield 1;
    const gb = blur(G, C, C, 8, true);
    yield 1;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      if (x === 0 && y % 128 === 127) yield 1;
      const i = y * C + x, at = (a, b) => G[((y + b + C) % C) * C + ((x + a + C) % C)];
      K[i * 4] = enc((at(1, 0) - at(-1, 0)) * 1.7); K[i * 4 + 1] = enc((at(0, 1) - at(0, -1)) * 1.7);
      K[i * 4 + 2] = byte(0.5 + G[i] * 0.25); K[i * 4 + 3] = byte(0.5 + (G[i] - gb[i]) * 0.35);
    }
    return [A, B, M, K];
  }

  let baked = null, baking = null, asked2 = [];

  const VPARS = `uniform float rLens; attribute vec4 rutx; attribute vec4 rcut; varying vec4 vR; varying vec4 vE; varying vec2 vAx; flat varying vec4 vCut; varying float vCutK;`;
  // vR: half-width in meters, how trodden the ground was, spice, distance as it looks.
  // vCut: the line of a newer rut across this stretch.
  // vE: toward the eye in the rut's frame; w: how much of the old tile one half-width spans.
  const VMAIN = `{ vec3 toE = cameraPosition - position; float lE = max(length(toE), 1e-3);
      vE = vec4(dot(toE.xz, across.xy) / lE, dot(toE.xz, along) / lE, toE.y / lE, rutx.x / clamp(rutx.x, 0.24, 0.5));
      float lens = projectionMatrix[1][1] * 0.7002;
      vR = vec4(rutx.xyz, lE / mix(1.0, lens, smoothstep(1.25, 1.9, lens)));
      vAx = across.xy;
      vCut = rcut; vCutK = smoothstep(0.0, 0.6, time - rutx.w); }`;

  const PARS = `
    uniform sampler2D rA, rB, rM, rK; uniform vec4 rWet; uniform float rOn; uniform float rMask;
    varying vec4 vR; varying vec4 vE; varying vec2 vAx; flat varying vec4 vCut; varying float vCutK;
    const float RR = ${RUT.toFixed(2)}, RL = ${LONG.toFixed(2)};
    vec2 rUV(vec2 p){ return vec2(clamp(p.x / (2.0 * RR) + 0.5, 0.004, 0.996), p.y / RL); }
    float rHigh(float b){ return b * ${(HIGH - LOW).toFixed(3)} + (${LOW.toFixed(3)}); }
    float rH(vec2 p, float lod){ return rHigh(textureLod(rA, rUV(p), lod).b); }
    const mat2 RMS = mat2(0.94, -0.34, 0.34, 0.94);
    float rRip(vec2 p, vec2 dx, vec2 dy, float t){
      vec3 c = t < 0.5 ? textureGrad(tSand, p / 24.0, dx / 24.0, dy / 24.0).rgb : textureGrad(tSand, RMS * p / 29.0 + 0.41, RMS * dx / 29.0, RMS * dy / 29.0).rgb;
      return (dot(c, vec3(0.333)) - 0.396) / 0.069; }
    // What takes the wind ripples back out of the ground beneath; mirrors terrain.js.
    vec3 rFlat(vec2 wp, vec2 gx, vec2 gy, vec3 wn, float lit, float dist){
      float t = smoothstep(0.4, 0.6, vn(wp * 0.025));
      vec2 a = wp / 24.0, b = RMS * wp / 29.0 + 0.41;
      vec3 alb = vec3(0.0), n = vec3(0.0);
      if (t < 1.0) { alb += (1.0 - t) * textureGrad(tSand, a, gx / 24.0, gy / 24.0).rgb; n += (1.0 - t) * textureGrad(nSand, a, gx / 24.0, gy / 24.0).rgb; }
      if (t > 0.0) { alb += t * textureGrad(tSand, b, RMS * gx / 29.0, RMS * gy / 29.0).rgb; n += t * textureGrad(nSand, b, RMS * gx / 29.0, RMS * gy / 29.0).rgb; }
      float la = dot(alb, vec3(0.333)), sH = (la - 0.396) / 0.069;
      float c1 = 0.397;
      float c0 = max(0.05, 0.393 + (la - 0.393) * 1.25);
      n = n * 2.0 - 1.0; n.xy *= 0.5;
      float sK = (1.0 - smoothstep(14.0, 32.0, dist)) * (1.0 - 0.6 * rWet.x);
      float dirK = 1.0, ambK = 1.0;
      if (sK > 0.0) {
        float rLow = 1.0 - smoothstep(0.3, 0.62, sunW.y);
        float mixK = smoothstep(0.0, 0.8, abs(t * 2.0 - 1.0));
        const float depth = 1.0;
        float lowK = sK * rLow * mixK;
        const float sMid = 0.397;
        if (lowK > 0.0 && lit > 0.0) {
          vec2 rTo = normalize(sunW.xz + 1e-5); float rTan = sunW.y / max(length(sunW.xz), 1e-3);
          vec2 bx = gx * 1.8 + vec2(0.035, 0.0), by = gy * 1.8 + vec2(0.0, 0.035);
          float o1 = (rRip(wp + rTo * 0.09, bx, by, t) - sH) * 0.036 - 0.08 * rTan;
          dirK = mix(1.0, 1.18 * (1.0 - 0.6 * smoothstep(-0.018, 0.022, o1)), lowK);
          c0 = mix(c0, sMid, 0.2 * lowK);
        }
        c0 = sMid + (c0 - sMid) * mix(1.0, depth, sK);
        float flank = smoothstep(-0.8, 0.6, sH);
        float shape = mix(0.875, 1.25, smoothstep(-0.6, 0.6, dot(n.xy, vec2(0.58, 0.81)) * 6.0));
        n.xy *= 1.1 * mix(1.0, depth * shape * (1.0 + 0.4 * mix(0.4, 1.0, flank)), sK);
        ambK = 1.0 + 0.05 * clamp(sH, -1.8, 1.8) * sK;
        dirK *= 1.0 - 0.06 * sK * mix(0.3, 1.4, flank);
      }
      n = normalize(n);
      float lean = 1.0 + 1.2 * (1.0 - smoothstep(0.06, 0.2, 1.0 - wn.y));
      wn = normalize(vec3(wn.x * lean, wn.y, wn.z * lean));
      vec3 tX = normalize(cross(wn, vec3(0.0, 0.0, 1.0))), tZ = cross(tX, wn);
      vec3 pn = normalize(wn + (tX * n.x + tZ * n.y) * 0.9);
      // Weighed against the ground as drawn.
      float low = smoothstep(0.35, 1.0, sunK);
      vec3 L = sunC * lit * mix(0.8, 0.42, low);
      vec3 r = (ambC + L * max(dot(wn, sunW), 0.0)) / max(ambC * ambK + L * max(dot(pn, sunW), 0.0) * dirK, vec3(1e-3));
      r = 1.0 + (r - 1.0) * mix(0.65, 0.8, low);
      return clamp(r * (1.0 + (clamp(c1 / c0, 0.6, 1.6) - 1.0) * 0.7) * 0.955, 0.6, 1.6);
    }
    float rLit2(sampler2D t, vec4 c, float bias, float r){
      vec2 o = vec2(r, r * 0.4); float z = c.z + bias;
      return 0.5 * (depthAt(t, c.xy + o, z) + depthAt(t, c.xy - o, z)); }
    float rLit(vec3 w){
      vec4 p = vec4(w + vec3(0.0, 0.05, 0.0), 1.0);
      if (shadeK.y > 0.0) { vec4 c = shadeM1 * p; vec2 e = abs(c.xy - 0.5) * 2.0;
        if (max(e.x, e.y) < 0.85 && c.z > 0.0 && c.z < 1.0) return rLit2(shade1, c, shadeK.w, 2.0 / 2048.0); }
      if (shadeK.x > 0.0) { vec4 c = shadeM0 * p;
        if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 1.0) return rLit2(shade0, c, shadeK.z, 1.0 / 2048.0); }
      return 1.0; }
    // How much of a shell crater lies here.
    float rPit(vec2 p, out float bowl){
      float k = 0.0; bowl = 0.0;
      if (p.x < uPitBox.x || p.y < uPitBox.y || p.x > uPitBox.z || p.y > uPitBox.w) return k;
      for (int i = 0; i < 16; i++) {
        vec4 c = uPits[i]; vec2 o = p - c.xy; float d = dot(o, o) / max(c.z * c.z, 1e-3);
        if (d < 1.0) { k = max(k, c.w * (1.0 - smoothstep(0.4, 0.95, d))); bowl = max(bowl, c.w * (1.0 - smoothstep(0.12, 0.4, d))); }
      }
      return k; }
    `;

  const MAIN = `if (rOn > 0.5 && close > 0.5 && overhead < 0.5 && vR.x > 0.0) {
      float age = vM.z, dist = vR.w, trod = min(vR.y, 1.0), swept = max(vR.y - 1.0, 0.0), spice = vR.z;
      float clear = smoothstep(0.35, 1.0, sunK);
      vec3 wn = vec3(vX.z, sqrt(max(1.0 - dot(vX.zw, vX.zw), 0.01)), vX.w);
      vec2 ax = normalize(vAx), al = vec2(ax.y, -ax.x);
      vec3 E = normalize(vE.xyz);
      float flatL = max(length(vSun.xy), 0.01);
      vec2 toSun = vSun.xy / flatL;
      float rise = clamp(vSun.z / flatL, 0.45, 1.0);
      vec3 L = normalize(vec3(toSun, rise));
      float far = 1.0 - smoothstep(35.0, 65.0, dist);
      float bowl, pit = rPit(vW.xz, bowl);
      const float KS = 1.0 / 4.0;
      vec2 kuv = vW.xz * KS;

      if (vX.x > 1.5) {
        // Ground churned round where tracks twisted on the spot.
        vec2 q = vM.xy; float r = length(q);
        float left = pow(1.0 - age, 1.35) * (1.0 - smoothstep(0.8, 1.0, age)) * smoothstep(0.0, 0.006, age) * vM.w;
        vec4 nz = texture2D(info, q * vec2(0.35, 0.14) + vWho);
        vec4 kk = textureGrad(rK, kuv, gx * KS, gy * KS);
        float body = (1.0 - smoothstep(0.35, 0.85, r + (nz.a - 0.5) * 0.5 + (kk.b - 0.5) * 0.4)) * (1.0 - smoothstep(0.85, 1.0, r));
        float amt = body * min(1.0, left * 1.4) * (1.0 - bowl);
        if (amt < 0.004) discard;
        float lit = rLit(vW);
        vec2 g = (kk.xy - 128.0 / 255.0) * (${GMAX.toFixed(1)} * 255.0 / 127.0);
        vec2 s = vec2(dot(g, ax), dot(g, al)) * 0.22;
        // Swept round in arcs.
        float ang = atan(q.y, q.x);
        float sw = sin(r * 16.0 + nz.a * 5.0 + ang * 2.0) * (0.4 + 0.6 * nz.b) * (1.0 - smoothstep(0.02, 0.06, fwidth(r)));
        s += q / max(r, 1e-3) * sw * 0.12;
        float sun = max(dot(normalize(vec3(-s, 1.0)), L), 0.0) / L.z;
        if (sun > 1.0) sun = 1.0 + 1.1 * ((sun - 1.0) / (sun + 0.3));
        float sky = mix(0.82, mix(0.55, 0.42, clear), lit);
        float k = (sky * (1.0 + (kk.a - 0.5) * 0.15) + (1.0 - sky) * sun) * (1.0 - 0.06 - 0.04 * (1.0 - clear));
        vec3 c = mix(vec3(1.0), vec3(k), amt * mix(0.6, 1.0, left));
        float press = vX.y * amt * far * (1.0 - pit) * (1.0 - rMask);
        if (press > 0.01) c *= mix(vec3(1.0), rFlat(vW.xz, gx, gy, wn, lit, dist), 0.9 * press);
        gl_FragColor = vec4(clamp(c, 0.3, 1.9) * 0.5, 1.0);
        return;
      }

      float scrub = vX.x, wide = 1.0 + 0.7 * scrub;
      vec2 p0 = vec2(vM.x * RR * wide, vM.y * ${TILE.toFixed(2)} / vE.w);
      vec2 px = dFdx(p0), py = dFdy(p0);
      float fwp = max(length(px), length(py));
      // Coarser noise that repeats far less often, so stretches differ.
      vec2 nz = textureGrad(info, vec2(vM.x * 0.11 + vWho, vM.y * 0.137), vec2(0.0), vec2(0.0)).ag;
      float worn = clamp(age + (nz.x - 0.5) * 0.4 * smoothstep(0.0, 0.3, age), 0.0, 1.0);
      float left = pow(1.0 - worn, 1.35) * (1.0 - smoothstep(0.8, 1.0, age)) * vM.w;
      if (left < 0.004) discard;
      // A newer rut crossing this one has pressed it out.
      float cut = 0.0;
      if (dot(vCut.zw, vCut.zw) > 0.0) {
        vec2 co = vW.xz - vCut.xy;
        float cd = abs(dot(co, vCut.zw)) + (nz.y - 0.5) * 0.5, cl = abs(dot(co, vec2(vCut.w, -vCut.z)));
        cut = vCutK * (1.0 - smoothstep(0.9, 1.9, cd)) * (1.0 - smoothstep(3.0, 5.0, cl));
      }
      // Stretches sink deeper or ride higher.
      float give = 0.8 + 0.4 * nz.y;
      float mid = smoothstep(6.0, 24.0, dist);
      float churn = max(min(1.0, scrub * 1.2), trod * 0.4);
      if (churn < 0.06) churn = 0.0;
      float fill = mix(0.55, 1.0, left) * give * (1.0 - 0.6 * scrub) * (1.0 - 0.2 * trod) * (1.0 - 0.6 * swept);
      // The trench keeps its width where the ribbon widens; its edges wander slowly.
      float sway = (nz.x - 0.5) * 0.22;
      vec2 sc = vec2(1.0 / (1.0 + 0.45 * scrub), 1.0);
      vec2 q0 = vec2(p0.x * sc.x + sway * sign(p0.x) * smoothstep(0.3, 1.0, abs(p0.x)), p0.y);
      vec2 dx = px * sc / vec2(2.0 * RR, RL), dy = py * sc / vec2(2.0 * RR, RL);
      float lod = clamp(log2(max(fwp, 1e-4) * ${(W / (2 * RUT)).toFixed(2)}), 0.0, 6.0);

      // Walk the line of sight down into the trench, held back across it so the near wall stays a slope.
      vec2 q = q0;
      if (churn == 0.0 && abs(q0.x) > 2.5) discard;
      float par = (1.0 - smoothstep(14.0, 26.0, dist)) * (1.0 - bowl);
      if (par > 0.0 && abs(q0.x) < 2.0) {
        vec2 ray = -E.xy / max(E.z, 0.5) * par * sc * vec2(0.4, 0.7);
        float ml = max(lod, 2.0), top = 0.1 * fill, dh = (top + 0.38 * fill) / 5.0;
        float h = top, gap = h - rH(q0 - ray * h, ml) * fill, prev = gap;
        for (int i = 0; i < 5; i++) {
          prev = gap; h -= dh;
          gap = h - rH(q0 - ray * h, ml) * fill;
          if (gap <= 0.0) { h += dh * (-gap) / max(prev - gap, 1e-5); break; }
        }
        q = q0 - ray * h;
      }

      vec2 uv = rUV(q);
      float blurK = 1.0 + worn * 5.0;
      vec4 a = textureGrad(rA, uv, dx * blurK, dy * blurK), m = textureGrad(rM, uv, dx * blurK, dy * blurK);
      float cover = a.a, hollow = m.a, loose = cover * (1.0 - smoothstep(0.1, 0.7, hollow)), crease = (m.b - 0.5) * 2.0;
      // Churned sand, laid in the world so that crossing ruts agree.
      vec4 kk = vec4(0.5);
      float ch = 0.0;
      if (churn > 0.02) {
        kk = textureGrad(rK, kuv, gx * KS, gy * KS);
        ch = churn * (1.0 - smoothstep(0.9, 2.3, abs(vM.x) * RR + (kk.b - 0.5) * 0.8 + (nz.y - 0.5) * 0.5));
      }
      float edgeK = 1.0 - smoothstep(0.86, 1.0, abs(vM.x));
      float amt = min(1.0, left * 1.5) * edgeK * (1.0 - 0.85 * bowl) * (1.0 - 0.8 * cut);
      if (amt < 0.004 || (max(cover, ch) * amt < 0.004 && abs(q.x) > 1.8)) discard;

      float lit = rLit(vW);
      // Distant prints would shimmer at a low angle.
      float sharp = (1.0 - smoothstep(0.08, 0.32, max(fw, fwp * 0.7))) * (1.0 - smoothstep(14.0, 32.0, dist));
      float fine = sharp * (1.0 - 0.75 * worn) * (0.7 + 0.6 * nz.x) * (1.0 - 0.8 * scrub) * (1.0 - 0.4 * trod) * (1.0 - 0.6 * swept);
      const float GK = ${GMAX.toFixed(1)} * 255.0 / 127.0;
      vec2 sf = (m.xy - 128.0 / 255.0) * fine * mix(0.5, 1.0, left);
      sf.y *= 1.0 - 0.3 * abs(toSun.y);
      vec2 s = ((a.xy - 128.0 / 255.0) * fill * (1.0 + 0.3 * mid) + sf) * GK;
      crease *= mix(fine, 1.0, ch);
      float nearK = 1.0 - smoothstep(8.0, 22.0, dist);
      if (nearK > 0.0) {
        // Crumbled sand on the walls and berms.
        const float SS = 0.8;
        vec2 gs = (textureGrad(rK, vW.zx * SS, gx.yx * SS, gy.yx * SS).yx - 128.0 / 255.0) * GK;
        s += vec2(dot(gs, ax), dot(gs, al)) * (0.14 + 0.4 * loose) * nearK * cover;
      }
      if (ch > 0.0) {
        vec2 g = (kk.xy - 128.0 / 255.0) * (${GMAX.toFixed(1)} * 255.0 / 127.0);
        float ck = ch * mix(0.5, 1.0, left) * (1.0 - 0.5 * smoothstep(20.0, 60.0, dist));
        // Sand dragged along the sweep.
        const vec2 DS = vec2(0.16, 0.035);
        vec4 dg = textureGrad(rK, p0 * DS + vWho, px * DS, py * DS);
        vec2 dgs = (dg.xy - 128.0 / 255.0) * GK * vec2(0.55, 0.25);
        s += mix(vec2(dot(g, ax), dot(g, al)) * 0.5, dgs + vec2(dot(g, ax), dot(g, al)) * 0.15, scrub) * ck;
        crease = mix(crease, (mix(kk.a, dg.a, scrub) - 0.5) * 1.0, ch);
      }

      vec3 N = normalize(vec3(-s, 1.0));
      float sun = max(dot(N, L), 0.0) / L.z;
      // The sunward wall shades the floor, and each print its neighbour.
      float shade = 0.0;
      if (lit > 0.0) {
        vec4 hz = textureGrad(rB, uv, dx * blurK, dy * blurK) * ${HMAX.toFixed(2)} * fill;
        float hx = (toSun.x > 0.0 ? hz.x : hz.y) * abs(toSun.x), hy = (toSun.y > 0.0 ? hz.z : hz.w) * abs(toSun.y) * fine / max(fill, 0.3);
        float sr = mix(0.85, 0.58, clear) - 0.08 * mid, pen = mix(0.5, 0.26, clear) + fwp * 0.4;
        shade = max(smoothstep(-pen, pen, hx - sr), 0.45 * smoothstep(-pen - 0.1, pen + 0.1, hy - sr)) * (1.0 - 0.4 * trod);
      }
      sun *= 1.0 - shade * mix(0.5, 0.85, clear);
      if (sun > 1.0) sun = 1.0 + (0.8 + 0.35 * mid) * mix(0.6, 1.0, clear) * ((sun - 1.0) / (sun + 0.2));
      float sky = mix(0.8, mix(0.52, 0.45, clear), lit);
      float hol = hollow * mix(0.65, 1.0, fill), alongK = 1.0 - abs(toSun.x);
      float ao = 1.0 - hol * (mix(0.27, 0.26, clear) + 0.14 * alongK + 0.14 * smoothstep(8.0, 36.0, dist)) + crease * mix(0.3, 0.22, clear);
      // Under a dull sky the far wall, seen square on, stands apart from the near one.
      float form = 1.0 + clamp(dot(N, E) - E.z, -0.3, 0.6) * (mix(0.32, 0.12, clear) + 0.3 * alongK);
      float k = (sky * ao + (1.0 - sky) * sun) * form;
      k += hol * 0.1 * clear * lit * (1.0 - min(sun, 1.0));
      k = max(k, 0.5);
      // Packed sand from below is a shade deeper and warmer; loose thrown sand a touch paler.
      float dull = (1.0 - clear * lit) * (1.0 - 0.5 * rWet.x);
      vec3 alb = mix(vec3(1.0), mix(vec3(0.93, 0.905, 0.885), vec3(0.89, 0.865, 0.845), max(dull, alongK * 0.8)), hol);
      alb *= 1.0 + (nz.x - 0.5) * 0.08 * cover + crease * 0.04;
      alb *= 1.0 - ch * (0.06 + 0.04 * dull) * (1.0 - hol);
      // Loose sand heaped along the lip dries a shade paler.
      float lip = smoothstep(0.02, 0.14, rHigh(a.b)) * cover * (1.0 - ch);
      alb *= 1.0 + lip * (0.06 + 0.08 * mid + 0.04 * (1.0 - clear)) * (1.0 - 0.6 * rWet.x);
      // On spice the tread turns up paler sand from beneath and heaps the crust aside.
      alb *= mix(vec3(1.0), vec3(0.86, 0.98, 1.05), spice * hol);
      alb *= 1.0 - spice * 0.12 * loose;
      float sh = clamp(1.0 - sun, 0.0, 1.0) * clear * lit;
      vec3 c = k * alb * mix(vec3(1.0), vec3(0.94, 0.98, 1.08), sh);
      c = mix(vec3(1.0), c, amt * mix(0.8, 1.0, left) * (1.0 - 0.5 * swept));
      float press = min(1.0, vX.y / (1.0 - 0.4 * spice)) * max(cover, ch * 0.9) * amt * far * (1.0 - pit) * (1.0 - rMask);
      if (press > 0.03) c *= mix(vec3(1.0), rFlat(vW.xz, gx, gy, wn, lit, dist), press);
      gl_FragColor = vec4(clamp(c, 0.3, 1.9) * 0.5, 1.0);
      return;
    }`;

  function textures(THREE) {
    if (!baked) {
      baking = baking || bake();
      let r;
      do r = baking.next(); while (!r.done);
      baked = r.value.map((m, i) => {
        const t = new THREE.DataTexture(m, i < 3 ? W : C, i < 3 ? T : C);
        t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
        t.wrapT = THREE.RepeatWrapping; t.wrapS = i < 3 ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
        t.anisotropy = i === 1 || i === 3 ? 2 : 4; t.needsUpdate = true;
        return t;
      });
    }
    return baked;
  }


  // ---------- ground pressed flat, read by terrain.js ----------
  const MASK = 1024, SPAN = 112;
  const groundU = { tRut: { value: null }, uRut: { value: new Float32Array([0, 0, 1 / SPAN, 0]) } };
  let groundKit;
  const GROUND_GLSL = `uniform sampler2D tRut; uniform vec4 uRut;
          float rutAt(vec2 p, float d) {
            #ifdef RELIEF
            if (uRut.w <= 0.0 || d > 50.0) return 0.0;
            vec2 q = (p - uRut.xy) * uRut.z;
            vec2 e = abs(q - 0.5);
            float m = max(e.x, e.y);
            if (m > 0.5) return 0.0;
            return textureLod(tRut, q, 0.0).r * (1.0 - smoothstep(32.0, 48.0, d)) * (1.0 - smoothstep(0.44 - 0.1 * (uRut.w - 1.0), 0.5, m));
            #else
            return 0.0;
            #endif
          }`;
  /** What terrain.js needs to press its ripples flat under ruts, or null. */
  let groundJob = null;
  function ground(THREE, sand) {
    prepareGround(THREE, sand, Infinity);
    return groundKit;
  }
  function prepareGround(THREE, sand, ms) {
    if (groundKit !== undefined) return true;
    if (!groundJob) groundJob = grounding(THREE, sand);
    const end = performance.now() + ms;
    while (!groundJob.next().done) if (performance.now() >= end) return false;
    groundJob = null;
    return true;
  }
  function* grounding(THREE, sand) {
    try {
      const a = sand && sand.diff && sand.diff.image, b = sand && sand.nor && sand.nor.image;
      if (!a || !b || !a.width || typeof document === 'undefined' || !THREE.WebGLRenderTarget) return (groundKit = null);
      const n = Math.min(1024, b.width), cv = document.createElement('canvas');
      cv.width = cv.height = n;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(a, 0, 0, n, n); const A = g.getImageData(0, 0, n, n).data;
      yield;
      g.drawImage(b, 0, 0, n, n); const B = g.getImageData(0, 0, n, n).data;
      yield;
      const lin = new Float32Array(256);
      for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
      const out = new Uint8Array(n * n * 4);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (x === 0 && !(y & 31)) yield;
        const i = (y * n + x) * 4, o = ((n - 1 - y) * n + x) * 4;
        out[o] = B[i]; out[o + 1] = B[i + 1];
        out[o + 2] = byte(((lin[A[i]] + lin[A[i + 1]] + lin[A[i + 2]]) * 0.333) / 0.213 / 2); out[o + 3] = 255;
      }
      const t = new THREE.DataTexture(out, n, n);
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.needsUpdate = true;
      const rt = new THREE.WebGLRenderTarget(MASK, MASK, { depthBuffer: false, generateMipmaps: false });
      groundU.tRut.value = rt.texture;
      groundKit = { U: Object.assign({ nGrain: { value: t } }, groundU), GLSL: GROUND_GLSL, rt };
    } catch (e) { groundKit = null; }
    return groundKit;
  }

  /** Draws the ruts from above into the mask, from the same buffers that show them. */
  function masker(THREE, group, mesh, U, MAX) {
    const MU = { time: U.time, laid: U.laid, rA: U.rA, box: { value: new Float32Array(4) } };
    let flat, eye, was, dir;
    const build = () => {
      const mat = new THREE.ShaderMaterial({
        uniforms: MU,
        vertexShader: `attribute vec4 mark; attribute vec4 across; attribute vec4 more; attribute vec4 rutx;
          uniform float time; uniform float laid; uniform vec4 box; varying vec4 vK; varying float vS;
          void main(){
            float age = max(clamp((time - mark.z) / 200.0, 0.0, 1.0), 1.0 - smoothstep(0.0, ${MAX / 4}.0, ${MAX}.0 - (laid - across.z)));
            float left = pow(1.0 - age, 1.35) * (1.0 - smoothstep(0.8, 1.0, age)) * mark.w;
            if (more.x > 1.5) left *= smoothstep(0.0, 0.006, age);
            vK = vec4(mark.xy, min(1.0, left * 1.6) * step(0.001, rutx.x), rutx.x / clamp(rutx.x, 0.24, 0.5));
            vS = more.x;
            gl_Position = vec4((position.xz - box.xy) * box.z * 2.0 - 1.0, 0.0, 1.0); }`,
        fragmentShader: `uniform sampler2D rA; varying vec4 vK; varying float vS;
          void main(){
            float k;
            if (vS > 1.5) k = 1.0 - smoothstep(0.45, 0.85, length(vK.xy));
            else {
              float x = vK.x * ${RUT.toFixed(2)} * (1.0 + 0.7 * vS) / (1.0 + 0.45 * vS);
              float c = textureLod(rA, vec2(clamp(x / ${(2 * RUT).toFixed(2)} + 0.5, 0.004, 0.996), vK.y * ${TILE.toFixed(2)} / vK.w / ${LONG.toFixed(2)}), 1.0).a;
              k = max(smoothstep(0.15, 0.8, c), vS * (1.0 - smoothstep(0.5, 0.85, abs(vK.x))));
              k *= 1.0 - smoothstep(0.86, 1.0, abs(vK.x));
            }
            gl_FragColor = vec4(k * vK.z); }`,
        blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
        depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      });
      flat = new THREE.Mesh(mesh.geometry, mat); eye = new THREE.Camera(); was = new THREE.Color(); dir = new THREE.Vector3();
      flat.frustumCulled = false;
    };
    let scene = null, owner = false, last = '', held = 0;
    const off = () => { if (owner) groundU.uRut.value[3] = 0; owner = false; last = ''; };
    function draw(r, cam) {
      if (!groundKit || !U.close.value || U.overhead.value > 0.5 || !cam.isPerspectiveCamera) return;
      if ((D.FPPrelink && D.FPPrelink.walking) || r.__rutBusy) return;
      const rt = groundKit.rt, B = groundU.uRut.value;
      const live = mesh.visible && mesh.geometry.drawRange.count > 0 && U.rA.value;
      if (!live && last) { off(); last = 'idle'; return; }
      if (!flat) build();
      cam.getWorldDirection(dir);
      const l = Math.hypot(dir.x, dir.z) || 1, e = cam.matrixWorld.elements;
      const lens = D.FPSight && D.FPSight.now(), span = lens ? lens.span : SPAN, ahead = lens ? lens.rut : 14, grid = lens ? 8 : 4;
      const x = Math.round((e[12] + (dir.x / l) * ahead) / grid) * grid - span / 2, z = Math.round((e[14] + (dir.z / l) * ahead) / grid) * grid - span / 2;
      U.rLens.value = lens ? Math.min(2, lens.z) : 1;
      if (owner && B[3] > 0) B[3] = lens ? 1 + lens.k : 1;
      const at = mesh.geometry.attributes;
      const key = live ? `${x},${z},${span},${U.laid.value},${at.mark.version},${Math.floor(U.time.value * 2)}` : 'idle';
      if (key === last && (owner || !live)) return;
      MU.box.value.set([x, z, 1 / span, 0]);
      const prev = r.getRenderTarget(), alpha = r.getClearAlpha(), auto = r.autoClear, sh = r.shadowMap.autoUpdate;
      r.getClearColor(was);
      r.__rutBusy = true;
      try {
        r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.autoClear = false; r.shadowMap.autoUpdate = false;
        r.clear(true, false, false);
        r.render(flat, eye);
      } finally {
        r.setRenderTarget(prev); r.setClearColor(was, alpha); r.autoClear = auto; r.shadowMap.autoUpdate = sh;
        r.__rutBusy = false;
      }
      last = key;
      if (live) { B[0] = x; B[1] = z; B[2] = 1 / span; B[3] = lens ? 1 + lens.k : 1; owner = true; }
    }
    return {
      probe() { if (!flat) build(); return { flat, eye }; },
      hook() {
        let s = group; while (s.parent) s = s.parent;
        if (!groundKit || !s.isScene || s === scene) return;
        scene = s;
        const before = s.onBeforeRender;
        s.onBeforeRender = function (r, sc, cam, ...rest) { before.call(this, r, sc, cam, ...rest); if (group.parent) draw(r, cam); };
      },
      off,
      hold(on) {
        if (!owner) return;
        if (on) { held = groundU.uRut.value[3]; groundU.uRut.value[3] = 0; } else groundU.uRut.value[3] = held;
      },
    };
  }

  /** Add the ground view's shading to the track-mark mesh. Returns null if it cannot. */
  function attach(THREE, group, U, MAX) {
    const mesh = group.children.find((o) => o.material && o.material.uniforms === U);
    const A = D.FPAssets && D.FPAssets.tex;
    if (!mesh || !A || !A.dsand) return null;
    const mat = mesh.material;
    const va = 'void main(){', vb = 'vSun = vec3(', fa = 'void main(){', fb = 'if (close > 0.5 && vX.x > 1.5) {';
    const vs = mat.vertexShader, fs = mat.fragmentShader;
    if (!vs.includes(va) || !vs.includes(vb) || !fs.includes(fa) || !fs.includes(fb)) return null;
    mat.vertexShader = vs.replace(va, VPARS + '\n' + va).replace(vb, VMAIN + '\n' + vb)
      .replace('vWho = across.w;', 'vWho = across.w; if (close > 0.5 && overhead < 0.5 && rutx.x > 0.0) { if (rLens > 1.0) { float lz = rLens; vis = (1.0 - smoothstep(90.0 * lz, 170.0 * lz, d)) * exp(-fogDen * fogDen * d * d); } }');
    mat.fragmentShader = fs.replace(fa, PARS + '\n' + fa).replace(fb, MAIN + '\n' + fb);
    const wet = D.FPRain && D.FPRain.wetU && D.FPRain.wetU.uWet;
    Object.assign(U, { rA: { value: null }, rB: { value: null }, rM: { value: null }, rK: { value: null }, rWet: wet || { value: new Float32Array(4) }, rOn: { value: 1 } });
    const data = new Float32Array(MAX * 16);
    const attr = new THREE.BufferAttribute(data, 4).setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute('rutx', attr);
    const side = mesh.geometry.attributes.across.array;
    const cdata = new Float32Array(MAX * 16), owner = new Int32Array(MAX), gap = new Float32Array(MAX);
    const cattr = new THREE.BufferAttribute(cdata, 4).setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute('rcut', cattr);
    const touch = (at, n) => {
      const o = (n % MAX) * 16, rs = at.updateRanges, last = rs[rs.length - 1];
      if (rs.length > 200) { at.clearUpdateRanges(); at.addUpdateRange(0, at.array.length); }
      else if (last && last.count === at.array.length) { /* all of it goes up anyway */ }
      else if (last && last.start + last.count === o) last.count += 16;
      else at.addUpdateRange(o, 16);
      at.needsUpdate = true;
    };

    let field = null, trod = 0, swept = 0;
    const spiceAt = (x, z) => {
      if (!field || !field.parent || !field.parent.parent) {
        const t = group.parent && group.parent.getObjectByName('terrain');
        field = t && t.geometry && t.geometry.attributes.layers && t.geometry.parameters ? t : null;
        if (!field) return 0;
      }
      const G = field.geometry, nx = G.parameters.widthSegments + 1, nz = G.parameters.heightSegments + 1, cell = G.parameters.width / (nx - 1);
      const i = Math.max(0, Math.min(nx - 1, Math.round(x / cell))), j = Math.max(0, Math.min(nz - 1, Math.round(z / cell)));
      return clamp01(G.attributes.layers.array[(j * nx + i) * 4 + 2]);
    };
    let next = null, asked = false; // what the stretch about to be laid carries
    const mask = masker(THREE, group, mesh, U, MAX);
    U.rMask = { value: 0 }; U.rLens = { value: 1 };
    let timed = false;
    const api = {
      U,
      mask,
      tick() { mask.hook(); U.rMask.value = groundKit ? 1 : 0; },
      /** Bake ahead of the first rut. */
      prepareAhead(ms) {
        if (U.rA.value) return true;
        if (!asked) asked2.push(api);
        asked = true;
        return api.prepareSlice(ms);
      },
      prepare() {
        if (U.rA.value) return;
        if (!asked) asked2.push(api);
        asked = true;
        if (timed) return;
        timed = true;
        const step = () => {
          if (U.rA.value) return;
          if (!baked && D.FPTankEase && D.FPTankEase.waiting('ruts')) return setTimeout(step, 10);
          if (!baked) {
            baking = baking || bake();
            let r = baking.next();
            while (!r.done && r.value) r = baking.next();
            if (!r.done) return setTimeout(step, 15);
            baking = (function* () { return r.value; })();
          }
          api.ready();
        };
        setTimeout(step, 60);
      },
      /** Carry on with that bake for about `ms`. True once it is done. */
      prepareSlice(ms) {
        if (!asked || U.rA.value) return true;
        const end = performance.now() + ms;
        if (!baked) {
          baking = baking || bake();
          let r = baking.next();
          while (!r.done) {
            if (performance.now() >= end) return false;
            r = baking.next();
          }
          baking = (function* () { return r.value; })();
        }
        api.ready();
        return true;
      },
      ready() { if (!U.rA.value) [U.rA.value, U.rB.value, U.rM.value, U.rK.value] = textures(THREE); },
      /** Note how trodden the ground is at B, let this rut press out those beneath, and say how far to wear them. */
      cross(cells, x, z, R, reach, wear, shows, B, half) {
        trod = swept = 0;
        let other = false;
        const cx = Math.floor(x / 2), cz = Math.floor(z / 2);
        let sum = 0;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          const list = cells.get((cx + i) * 4096 + cz + j);
          if (!list) continue;
          for (const o of list) {
            if (o.disc) { swept = Math.max(swept, sm(o.r, o.r * 0.5, Math.hypot(o.x - x, o.z - z)) * Math.min(1, shows(o.n) * 1.5)); continue; }
            if (o.id === R.id && R.on - o.on < 4) continue;
            const d = Math.hypot(o.x - x, o.z - z), r = (reach + o.r) * 0.75;
            if (d < r) sum += (1 - d / r) * Math.min(1, shows(o.n) * 1.5);
            if (d > 1.9) continue;
            // Only a clean crossing is cut out; sliding and doubling back just wear.
            const os = (o.n % MAX) * 16;
            if (o.id === R.id || B.scrub > 0.25 || Math.abs(side[os] * B.rx + side[os + 1] * B.rz) > 0.9) { if (d < r) other = true; continue; }
            // Distance of the old joint from the line of this rut.
            const off = Math.abs((o.x - x) * B.rx + (o.z - z) * B.rz);
            if (off > half * 2 + 1.0) continue;
            for (let k = 0; k < 2; k++) {
              const n = k ? o.next : o.n;
              if (n == null) continue;
              const s = n % MAX, c = s * 16;
              const has = cdata[c + 2] !== 0 || cdata[c + 3] !== 0;
              if (has && owner[s] !== R.id) { if (off < half * 1.5) other = true; continue; }
              if (has && gap[s] <= d) continue;
              const w = 1 / (half * (1 + 0.4 * (B.scrub || 0)));
              for (let v = 0; v < 16; v += 4) {
                cdata[c + v] = x; cdata[c + v + 1] = z; cdata[c + v + 2] = B.rx * w; cdata[c + v + 3] = B.rz * w;
                if (!has) data[c + v + 3] = B.t;
              }
              owner[s] = R.id; gap[s] = d;
              touch(cattr, n); if (!has) touch(attr, n);
            }
          }
        }
        trod = clamp01(sum * 0.8);
        return other ? Math.max(wear, 0.4) : wear;
      },
      /** Describe the end B of the stretch about to be laid. */
      end(R, A, B, half) {
        R.trod = (R.trod || 0) + (trod - (R.trod || 0)) * (trod > (R.trod || 0) ? 0.6 : 0.35);
        B.trod = swept > 0 ? 1 + swept : R.trod; B.spice = spiceAt(B.x, B.z);
        if (A.spice == null) { A.spice = B.spice; A.trod = B.trod; }
        next = half;
      },
      /** Fill in what stretch n carries. */
      put(n, a, b) {
        api.ready();
        const o = (n % MAX) * 16, disc = a.scrub > 1.5;
        const half = disc ? 1 : next || 0.3, sp = disc ? spiceAt((a.c[0].x + b.c[1].x) / 2, (a.c[0].z + b.c[1].z) / 2) : 0;
        for (let v = 0; v < 4; v++) {
          const e = v < 2 ? a : b, i = o + v * 4;
          data[i] = half; data[i + 1] = disc ? 0 : e.trod || 0; data[i + 2] = disc ? sp : e.spice || 0; data[i + 3] = 0;
        }
        cdata.fill(0, o, o + 16); touch(cattr, n);
        next = null;
      },
      /** Stretches laid for other views keep the old shading. */
      none(n) { const o = (n % MAX) * 16; data.fill(0, o, o + 16); cdata.fill(0, o, o + 16); touch(cattr, n); },
    };
    return api;
  }

  D.FPRuts = { attach, bake, ground, prepareGround, groundU, prepareSlice(ms) {
      const end = performance.now() + ms;
      while (asked2.length) {
        if (!asked2[0].prepareSlice(Math.max(0, end - performance.now()))) return false;
        asked2.shift();
      }
      return true;
    }, SIZE: { W, T, C, LOW, HIGH, DEEP, RUT } };
})(typeof window !== 'undefined' ? window : globalThis);
