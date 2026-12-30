/* global Dune2 */
/**
 * The horizon as the ornithopter sees it: layered ranges seated on the far edge of the open
 * desert beyond the map. Scenery for the flight only; flyover.js owns and shows it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const FOOT = 2750; // meters from the eye at which the ranges stand on the desert
  function hash(x, y) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const TAB = new Float32Array(256 * 256);
  for (let i = 0; i < TAB.length; i++) TAB[i] = hash(i & 255, (i >> 8) + 911);
  function noise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const x0 = ix & 255, x1 = (ix + 1) & 255, y0 = (iy & 255) << 8, y1 = ((iy + 1) & 255) << 8;
    const a = TAB[y0 + x0], b = TAB[y0 + x1], c = TAB[y1 + x0], d = TAB[y1 + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }
  function fbm(x, y, n) {
    let s = 0, a = 0.5, t = 0;
    for (let i = 0; i < n; i++) {
      s += noise(x, y) * a; t += a; a *= 0.5;
      const u = x * 1.6 - y * 1.2 + 17.3; y = x * 1.2 + y * 1.6 + 5.1; x = u;
    }
    return s / t;
  }
  /** Sharp crests with worn flanks. */
  function ridged(x, y, n) {
    let s = 0, a = 0.5, t = 0, w = 1;
    for (let i = 0; i < n; i++) {
      let r = 1 - Math.abs(noise(x, y) * 2 - 1);
      r *= r;
      s += r * a * w; t += a;
      w = Math.min(1, r * 1.6 + 0.25);
      a *= 0.5;
      const u = x * 1.6 - y * 1.2 + 31.7; y = x * 1.2 + y * 1.6 + 11.9; x = u;
    }
    return s / t;
  }
  function smooth(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  // ---------- runaway cliffs ----------
  const TAME = 20; // no cliff of the map stands this tall
  /**
   * In the far corner of large maps the crag cells run out and the rim shoots up a hundred meters.
   * For the flight only, bring such ground back to the height of the rim. Returns null when all is well.
   */
  function tame(THREE, ground, util) {
    const src = ground.U.tRel.value.image, { width: w, height: h, data } = src;
    const F = ground.U.uField.value, step = F.z / 8, pad = F.w * F.z;
    const dec = THREE.DataUtils.fromHalfFloat, enc = THREE.DataUtils.toHalfFloat;
    // Half floats above 20 m have an exponent of 19 or more.
    const lim = enc(TAME + 6);
    let i0 = w, j0 = h, i1 = -1, j1 = -1;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = data[(j * w + i) * 4];
      if (v > lim && v < 0x8000) { if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    }
    if (i1 < 0) return null;
    const M = 110;
    i0 = Math.max(0, i0 - M); j0 = Math.max(0, j0 - M); i1 = Math.min(w - 1, i1 + M); j1 = Math.min(h - 1, j1 + M);
    const bw = i1 - i0 + 1, bh = j1 - j0 + 1;
    const H0 = new Float32Array(bw * bh), H1 = new Float32Array(bw * bh), hot = new Float32Array(bw * bh);
    const cliff = ground.U.tG.value.image.data;
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = j * bw + i;
      H0[k] = dec(data[((j + j0) * w + i + i0) * 4]);
      hot[k] = H0[k] > TAME - 4 ? 1 : 0;
    }
    const near = util.blur(util.blur(hot, bw, bh, 30), bw, bh, 30);
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = j * bw + i, x = (i + i0 + 0.5) * step - pad, z = (j + j0 + 0.5) * step - pad;
      const c = cliff[((j + j0) * w + i + i0) * 4] / 255;
      // Broken rim of the usual height.
      const dc = ground.kit.cliffDist(x, z);
      const want = smooth(-3, 8, dc) * (7 + 6 * fbm(x / 45, z / 45, 2) + 4 * (ridged(x / 16, z / 16, 2) - 0.3)) + 0.5;
      const t = Math.max(smooth(0.0, 0.12, near[k]), smooth(TAME - 6, TAME, H0[k])) * (c > 0 || H0[k] > 4 ? 1 : 0);
      H1[k] = H0[k] + (Math.min(H0[k], want) - H0[k]) * t;
    }
    const S1 = util.blur(util.blur(H1, bw, bh, 1), bw, bh, 1);
    const out = new Uint16Array(data), drop = new Uint16Array(w * h * 4);
    const D1 = new Float32Array(bw * bh), K = new Float32Array(bw * bh);
    for (let k = 0; k < K.length; k++) K[k] = H0[k] - H1[k] > 0.3 ? 1 : 0;
    // Spread the hold a little, so lone needles between samples come down too.
    const hold = util.blur(util.blur(K, bw, bh, 4), bw, bh, 3);
    for (let k = 0; k < K.length; k++) {
      K[k] = Math.max(K[k], smooth(0.02, 0.3, hold[k]));
      if (K[k] > 0) { H1[k] = H0[k] + (Math.min(H0[k], S1[k]) - H0[k]) * K[k]; D1[k] = H0[k] - H1[k]; }
      else H1[k] = H0[k];
    }
    const gone = util.blur(Float32Array.from(K, (v) => (v > 0 ? 1 : 0)), bw, bh, 6);
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = j * bw + i, o = (j + j0) * w + i + i0;
      // Red: height to hold the ground to. Green: how firmly. Blue: stones here are buried.
      drop[o * 4] = enc(H1[k]); drop[o * 4 + 1] = enc(K[k]); drop[o * 4 + 2] = gone[j * bw + i] > 0.02 ? enc(1) : 0;
      const l = i > 0 ? k - 1 : k, r = i < bw - 1 ? k + 1 : k, u = j > 0 ? k - bw : k, d = j < bh - 1 ? k + bw : k;
      if (!(K[k] || K[l] || K[r] || K[u] || K[d])) continue;
      const nx = -(H1[r] - H1[l]) / (2 * step), nz = -(H1[d] - H1[u]) / (2 * step), n = Math.hypot(nx, nz, 1);
      out[o * 4] = enc(H1[k]); out[o * 4 + 2] = enc(nx / n); out[o * 4 + 3] = enc(nz / n);
    }
    const dropAt = (x, z) => {
      let fx = (x + pad) / step - 0.5 - i0, fz = (z + pad) / step - 0.5 - j0;
      if (fx < -1 || fz < -1 || fx > bw || fz > bh) return 0;
      fx = Math.max(0, Math.min(bw - 1.001, fx)); fz = Math.max(0, Math.min(bh - 1.001, fz));
      const i = fx | 0, j = fz | 0, a = fx - i, b = fz - j, k = j * bw + i;
      return (D1[k] * (1 - a) + D1[k + 1] * a) * (1 - b) + (D1[k + bw] * (1 - a) + D1[k + bw + 1] * a) * b;
    };
    const tex = new THREE.DataTexture(drop, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    const lower = (f) => (x, z) => f(x, z) - dropAt(x, z);
    return { rel: { image: { data: out, width: w, height: h }, type: THREE.HalfFloatType }, drop: tex, dropAt, heightAt: lower(ground.heightAt), rideAt: lower(ground.rideAt) };
  }
  const TAME_V = 'uniform sampler2D tDrop; uniform float uDrop;\nvec3 dropAt(vec2 p){ return uDrop > 0.5 ? textureLod(tDrop, churnUv(p, uField), 0.0).rgb : vec3(0.0); }\nfloat held(vec2 p, float y){ vec3 q = dropAt(p); return q.y > 0.0 ? mix(y, min(y, q.x), q.y) : y; }\n';
  // Past the foot of the ranges the desert, already lost in the air, dips out of their way.
  const SINK_V = 'uniform vec4 uFar;';
  const SINK = 'transformed.y -= 400.0 * smoothstep(uFar.y * 0.97, uFar.y * 1.12, length(position.xz - cameraPosition.xz));';

  // ---------- ranges seated on the far desert ----------
  // Spliced into the flight's copy of the horizon shader, whose uniforms it reads.
  const RANGE_GLSL = `
    uniform vec4 uRange; // x: dip of the foot (sine), y: veil of storm and rain, z: overcast, w: height scale
    float rH(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float rN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(rH(i), rH(i + vec2(1, 0)), f.x), mix(rH(i + vec2(0, 1)), rH(i + vec2(1, 1)), f.x), f.y); }
    float rLod = 0.0;
    float rMask(float u, float v){ return textureLod(map, vec2(u, clamp(v, 0.01, 0.99) * 0.5), rLod).r; }
    vec2 rRock(float u, float v){
      float m = rMask(u, v);
      if (m < 0.05 || v > 0.97) return vec2(0.0);
      float m2 = min(rMask(u, v + 0.006), min(rMask(u + 0.0003, v + 0.003), rMask(u - 0.0003, v + 0.003)));
      float cover = smoothstep(0.2, 0.75, mix(m, m2, 0.5)) * step(v, 0.97);
      float inner = (1.0 - smoothstep(0.4, 0.9, rMask(u, v + 0.015))) * 0.012;
      vec3 c = textureLod(map, vec2(u, 0.5 + clamp(v - inner, 0.01, 0.99) * 0.5), rLod).rgb;
      return vec2(dot(c, vec3(0.2126, 0.7152, 0.0722)), cover);
    }
    vec4 rOver(vec4 b, vec3 c, float a){ return vec4(c * a + b.rgb * (1.0 - a), a + b.a * (1.0 - a)); }
    float rSpan(float x, float a, float b){ return mix(a, b, abs(fract(x) * 2.0 - 1.0)); }
    vec4 rRange(vec3 d){
      vec3 A = uAir + airGlow(d);
      float e = (d.y - uRange.x) / uRange.w;
      // One level of detail for every layer, taken before any branch.
      float lod = log2(max(max(fwidth(vUv.x) * 4096.0, fwidth(e) * 3.75 * 192.0), 1.0));
      rLod = lod;
      if (e < -0.004) return vec4(A, 1.0);
      if (e > 0.13) return vec4(A, 0.0);
      vec2 r = normalize(d.xz + 1e-5);
      float f = dot(r, normalize(uAirSun.xz + 1e-5));
      float veil = uRange.y, keep = 1.0 - veil, wet = uRange.z;
      float lit = glowK * keep;
      float back = smoothstep(0.1, 1.0, f) * lit, front = smoothstep(0.2, -1.0, f) * lit;
      vec3 hi = A * mix(vec3(1.0), vec3(0.93, 0.96, 1.06), smoothstep(0.0, 0.1, e) * (1.0 - back) * keep);
      vec3 rock = tint * gain * mix(vec3(1.0), vec3(1.3, 1.08, 0.9), front) * (1.0 - 0.45 * back);
      float u = vUv.x;
      vec4 o = vec4(0.0);

      float gate = rN(r * 2.2 + 8.0);
      vec2 q = rRock(u + 0.43, 0.40 + e * 4.0 + 0.36 * (1.0 - smoothstep(0.4, 0.8, gate)));
      float rel = clamp(q.x / 0.22, 0.5, 1.8);
      vec3 c = rock * 0.26 * mix(1.0, rel, 0.6);
      o = rOver(o, mix(hi, c, (0.28 - 0.06 * wet) * keep), q.y);

      q = rRock(u, 0.385 + e * 3.75);
      rel = clamp(q.x / 0.22, 0.45, 2.0);
      float broad = rN(r * 4.0 + 3.0);
      c = rock * 0.29 * max(mix(1.0, rel, 1.3 - 0.5 * back), 0.2);
      float depth = 0.28 + 0.16 * broad + 0.12 * wet + 0.06 * back;
      float clear = (1.0 - depth) * mix(0.5, 1.0, smoothstep(0.005, 0.07, e)) * keep;
      o = rOver(o, mix(hi, c, clear), q.y);

      rLod = lod + 0.6;
      float swell = smoothstep(0.3, 0.75, rN(r * 3.5 + 17.0));
      q = rRock(rSpan(u * 1.5 + 0.2, 0.03, 0.5), 0.40 + (e + 0.003) * 6.5 + 0.12 * (1.0 - swell));
      rel = clamp(q.x / 0.22, 0.5, 1.9);
      c = rock * vec3(1.08, 1.0, 0.92) * 0.3 * max(mix(1.0, rel, 1.1 - 0.4 * back), 0.5);
      clear = (0.58 - 0.16 * wet - 0.12 * back) * mix(0.6, 1.0, smoothstep(0.0, 0.04, e)) * keep;
      o = rOver(o, mix(A, c, clear), q.y);

      rLod = lod + 1.1;
      float swell2 = smoothstep(0.25, 0.75, rN(r * 5.0 + 51.0));
      q = rRock(rSpan(u * 2.5 + 0.6, 0.76, 0.99), 0.50 + (e + 0.003) * 8.0 + 0.1 * (1.0 - swell2));
      rel = clamp(q.x / 0.22, 0.55, 1.8);
      c = mix(rock * 0.28, A * 0.7, 0.4) * max(mix(1.0, rel, 1.0), 0.6);
      clear = (0.64 - 0.2 * wet - 0.15 * back) * keep;
      o = rOver(o, mix(A, c, clear), q.y);

      vec3 res = o.rgb / max(o.a, 1e-3);
      // Dust lies along the foot, unevenly, and the foot itself is the color the desert ends in.
      float pool = exp(-max(e, 0.0) / 0.02) * (0.7 + 0.5 * broad);
      res = mix(res, A, 0.75 * min(pool, 1.0));
      float foot = 1.0 - smoothstep(0.0, 0.014, e);
      return vec4(mix(res, A, foot), mix(o.a, 1.0, foot));
    }
`;

  /** Sine of the elevation at which the desert, seen from height y, has given way to the ranges. */
  const dip = (y) => { const h = Math.max(0, y - 4); return -h / Math.hypot(FOOT, h); };

  D.AirLand = { FOOT, RANGE_GLSL, TAME_V, SINK_V, SINK, dip, tame };
})(typeof window !== 'undefined' ? window : globalThis);
