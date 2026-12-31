/* global Dune2 */
/** Wind-blown dust and sandstorms in the 3D view; thunderstorms ride along from rain.js. */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  /** Tileable cloudy noise. */
  function noiseTexture(THREE) {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    const lattice = (n, seed) => {
      const g = new Float32Array(n * n);
      for (let i = 0; i < g.length; i++) g[i] = D.FPTerrain.noise((i % n) + seed * 97, Math.floor(i / n) + seed * 31);
      return (x, y) => {
        const fx = x * n;
        const fy = y * n;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        let tx = fx - ix;
        let ty = fy - iy;
        tx = tx * tx * (3 - 2 * tx);
        ty = ty * ty * (3 - 2 * ty);
        const at = (a, b) => g[(b % n) * n + (a % n)];
        const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
        const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
        return a + (b - a) * ty;
      };
    };
    const oct = [lattice(4, 1), lattice(8, 2), lattice(16, 3), lattice(32, 4)];
    const fine = lattice(64, 5);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = x / S;
        const v = y / S;
        const n = oct[0](u, v) * 0.45 + oct[1](u, v) * 0.28 + oct[2](u, v) * 0.17 + oct[3](u, v) * 0.1;
        const i = (y * S + x) * 4;
        const b = 255 * (1 - Math.abs(oct[1](v + 0.3, u) - 0.5) * 1.4 - Math.abs(oct[2](v, u + 0.5) - 0.5) * 0.8 - Math.abs(oct[3](u + 0.2, v) - 0.5) * 0.5);
        data[i] = Math.max(0, Math.min(255, (n - 0.5) * 1.8 * 255 + 128));
        data[i + 1] = Math.max(0, Math.min(255, b));
        data[i + 2] = Math.max(0, Math.min(255, (oct[0](u + 0.5, v + 0.25) * 0.7 + fine(u, v) * 0.3 - 0.5) * 560 + 128));
        data[i + 3] = 255;
      }
    }
    const t = new THREE.DataTexture(data, S, S);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  const VERT = `
    attribute vec3 iPos; attribute vec4 iData; attribute float iGround;
    uniform vec3 windDir; uniform float fogDen; uniform vec3 sunDir; uniform float wisp; uniform float over; varying float vAhead;
    varying vec2 vUv; varying float vA; varying float vSeed; varying float vFog; varying float vH; varying float vTop;
    void main() {
      vUv = position.xy;
      vSeed = iData.w;
      vec4 mv = viewMatrix * vec4(iPos, 1.0);
      vec3 wv = (viewMatrix * vec4(windDir, 0.0)).xyz;
      float l = length(wv.xy);
      vec2 ax = l > 1e-3 ? wv.xy / l : vec2(1.0, 0.0);
      vec2 pe = vec2(-ax.y, ax.x);
      vec2 off = ax * position.x * iData.x * mix(1.0, iData.y, l) + pe * position.y * iData.x;
      vAhead = pow(max(dot(normalize(iPos - cameraPosition), sunDir), 0.0), 5.0);
      mv.xy += off;
      // World height of this corner, to soften where dust meets the ground.
      vec3 up = vec3(viewMatrix[1][0], viewMatrix[1][1], viewMatrix[1][2]);
      vH = iPos.y + dot(off, up.xy) - iGround;
      vTop = dot(off, up.xy) / max(iData.x, 1e-3);
      float d = max(0.1, -mv.z);
      vFog = 1.0 - exp(-fogDen * fogDen * d * d);
      vA = iData.z * smoothstep(0.4, 2.0 + iData.x * 0.8, d);
      if (wisp > 0.5 && over < 0.5) vA *= smoothstep(0.5, 0.9, abs(wv.x));
      mv.z += over * iData.x * 0.6;
      gl_Position = projectionMatrix * mv;
    }`;

  const FRAG = `
    uniform sampler2D map; uniform vec3 color; uniform vec3 fogCol; uniform float time; uniform float streak;
    uniform vec3 sunCol; uniform float backK; uniform float wisp; uniform float gale; uniform sampler2D lobes;
    varying vec2 vUv; varying float vA; varying float vSeed; varying float vFog; varying float vH; varying float vTop; varying float vAhead;
    void main() {
      float r = length(vUv) * 2.0;
      float body = 1.0 - smoothstep(0.15, 1.0, r);
      vec2 q = vUv * vec2(0.6, 0.9) + vSeed * 7.31 + vec2(-time * 0.08, time * 0.02);
      vec3 tx = texture2D(map, q).rgb;
      float fine = texture2D(map, q * vec2(1.3, 3.1) + vec2(-time * 0.1, 0.0)).b;
      float n = tx.r;
      float a = body * smoothstep(0.05, 0.85, n * 0.8 + tx.g * 0.25 + (fine - 0.5) * 0.35 + body * 0.12);
      // Long filaments where sand streams over the ground.
      if (wisp > 0.5) a = body * smoothstep(0.35, 0.9, texture2D(map, vec2(vUv.x * 0.25 - time * 0.12, vUv.y * 1.6) + vSeed * 3.7).r + (fine - 0.5) * 0.4);
      vec4 L = vec4(0.5);
      if (gale > 0.0 && streak < 0.5) {
        // In a storm the dust tears into rolling, ragged masses.
        vec2 g = vUv * vec2(0.45, 0.6) + vSeed * 5.17 + vec2(-time * 0.05, 0.0) + (n - 0.5) * 0.25;
        L = textureLod(lobes, g, 2.0);
        float torn = smoothstep(0.1, 0.8, (1.0 - r) * 1.2 + (L.r - 0.6) * 0.8 + (n - 0.5) * 0.9 + (fine - 0.5) * 0.3) * smoothstep(1.0, 0.6, r);
        a = mix(a, torn * (0.55 + 0.45 * smoothstep(0.2, 0.8, n)), gale);
      }
      a = mix(a, body, streak);
      a *= vA * smoothstep(-0.3, 1.0, vH);
      if (a < 0.004) discard;
      float shade = 0.72 + (tx.g - 0.6) * 0.5 + (n - 0.5) * 0.3 + vTop * 0.45;
      vec3 c = color * (0.95 * shade + 0.2);
      if (gale > 0.0) {
        float v = fract(vSeed * 13.7);
        if (streak > 0.5) c = mix(c, fogCol * (v < 0.5 ? 0.4 : 1.8), gale);
        else c = mix(c, fogCol * (0.6 + 0.75 * clamp((L.g - 0.6) * 1.6 + 0.5 + vTop * 0.6 + (v - 0.5) * 0.6, 0.0, 1.0)), gale);
      }
      // Dust lights up when the sun is behind it.
      c += sunCol * vAhead * backK * (0.55 - 0.3 * body);
      gl_FragColor = vec4(mix(c, fogCol, vFog * mix(0.45, 0.6, gale)), a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  /** `wisp` draws the fine filaments of sand driven along the ground. */
  function layer(THREE, group, tex, shared, max, streak, wisp, spare) {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    const pos = new Float32Array(max * 3);
    const data = new Float32Array(max * 4);
    const ground = new Float32Array(max);
    const attr = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', attr(pos, 3));
    geo.setAttribute('iData', attr(data, 4));
    geo.setAttribute('iGround', attr(ground, 1));
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: tex },
        windDir: { value: new THREE.Vector3(1, 0, 0) },
        fogDen: { value: 0 },
        fogCol: { value: new THREE.Color() },
        color: { value: new THREE.Color() },
        time: { value: 0 },
        streak: { value: streak },
        wisp: { value: wisp ? 1 : 0 },
        gale: { value: 0 },
        ...shared,
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    mesh.visible = false;
    group.add(mesh);
    const seeds = [];
    let sd = 77;
    const own = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < max; i++) {
      const rnd = spare && i >= spare ? own : Math.random;
      seeds.push({ x: rnd(), z: rnd(), h: rnd(), s: rnd(), k: 0.75 + rnd() * 0.5, p: rnd(), r: 0.6 + rnd() * 0.8 });
    }
    return { geo, mat, mesh, pos, data, ground, seeds, max };
  }

  /** Tileable cauliflower billows: r height, g and b light from upper left and upper right, a openness. */
  function billowTexture(THREE) {
    const S = 512, M = S - 1;
    let seed = 9173;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    let H = new Float32Array(S * S);
    const octaves = [[4, 0.8], [8, 0.8], [16, 0.6], [32, 0.4], [64, 0.22]];
    for (const [n, amp] of octaves) {
      const L = new Float32Array(S * S).fill(-1e9);
      const cell = S / n;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const cx = (i + rnd()) * cell, cy = (j + rnd()) * cell;
        const r = cell * (0.75 + rnd() * 0.55), lift = (rnd() - 0.5) * cell * 0.5;
        const R = Math.ceil(r), x0 = Math.floor(cx), y0 = Math.floor(cy);
        const k = cell * 0.2;
        for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
          const dx = x0 + x - cx, dy = y0 + y - cy, q = r * r - dx * dx - dy * dy;
          if (q <= 0) continue;
          const h = Math.sqrt(q) - r + lift;
          const o = ((y0 + y) & M) * S + ((x0 + x) & M);
          const a = L[o], m = Math.max(k - Math.abs(a - h), 0) / k;
          L[o] = Math.max(a, h) + m * m * k * 0.25;
        }
      }
      for (let o = 0; o < L.length; o++) H[o] += Math.max(L[o], -cell * 0.8) * amp;
    }
    // Bend the lobes so they read as churning dust and not as stacked balls.
    const W = new Float32Array(S * S), T = (Math.PI * 2) / S;
    const ph = [rnd() * 6, rnd() * 6, rnd() * 6, rnd() * 6];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const fx = x + 9 * Math.sin(y * T * 3 + ph[0] + Math.sin(x * T * 2)) + 1.5 * Math.sin((y * 7 + x * 5) * T + ph[1]);
      const fy = y + 9 * Math.sin(x * T * 3 + ph[2] + Math.sin(y * T * 2)) + 1.5 * Math.sin((x * 7 - y * 7) * T + ph[3]);
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const a = H[(iy & M) * S + (ix & M)], b = H[(iy & M) * S + ((ix + 1) & M)];
      const c = H[((iy + 1) & M) * S + (ix & M)], d = H[((iy + 1) & M) * S + ((ix + 1) & M)];
      W[y * S + x] = a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    }
    H = W;
    const at = (x, y) => H[(y & M) * S + (x & M)];
    let lo = 1e9, hi = -1e9;
    for (let o = 0; o < H.length; o++) { if (H[o] < lo) lo = H[o]; if (H[o] > hi) hi = H[o]; }
    // Softened copy for occlusion.
    const blur = (src, r) => {
      const t = new Float32Array(S * S), out = new Float32Array(S * S), w = 1 / (2 * r + 1);
      for (let y = 0; y < S; y++) { let s = 0; for (let x = -r; x <= r; x++) s += src[y * S + (x & M)]; for (let x = 0; x < S; x++) { t[y * S + x] = s * w; s += src[y * S + ((x + r + 1) & M)] - src[y * S + ((x - r) & M)]; } }
      for (let x = 0; x < S; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[(y & M) * S + x]; for (let y = 0; y < S; y++) { out[y * S + x] = s * w; s += t[((y + r + 1) & M) * S + x] - t[((y - r) & M) * S + x]; } }
      return out;
    };
    H = blur(H, 1);
    const B1 = blur(H, 6), B2 = blur(blur(H, 24), 24);
    const data = new Uint8Array(S * S * 4);
    const steps = [2, 4, 7, 11, 16, 23, 32, 44, 60];
    const lit = (x, y, h, gx, gy, sx) => {
      const lx = sx * 0.5, ly = 0.6, lz = 0.62;
      gx *= 0.8; gy *= 0.8; const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const diff = Math.max(0, ((-gx * lx - gy * ly + lz) * inv + 0.4) / 1.4);
      let sh = 0;
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const o = at(x + Math.round(sx * s * 0.7), y + Math.round(s * 0.72)) - (h + s * 0.8);
        if (o > 0) sh = Math.max(sh, Math.min(1, o / (s * 0.8 + 4)));
      }
      return diff * (1 - 0.55 * sh);
    };
    const b8 = (v) => Math.max(0, Math.min(255, v * 255));
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = y * S + x, h = H[o];
      const gx = (at(x + 1, y) - at(x - 1, y)) * 0.5 + (B1[y * S + ((x + 3) & M)] - B1[y * S + ((x - 3) & M)]) / 8;
      const gy = (at(x, y + 1) - at(x, y - 1)) * 0.5 + (B1[((y + 3) & M) * S + x] - B1[((y - 3) & M) * S + x]) / 8;
      data[o * 4] = b8((h - lo) / (hi - lo));
      data[o * 4 + 1] = b8(lit(x, y, h, gx, gy, -1));
      data[o * 4 + 2] = b8(lit(x, y, h, gx, gy, 1));
      data[o * 4 + 3] = b8(0.6 + (h - B1[o]) * 0.06 + (h - B2[o]) * 0.014);
    }
    const t = new THREE.DataTexture(data, S, S);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  // The haboob: banks of billowing dust, one behind another, each with a lobed crest.
  const WALL_VERT = `attribute vec3 bank; varying vec3 vP; varying vec3 vW; varying vec3 vN;
    void main(){ vP = bank; vN = normalize(mat3(modelMatrix) * normal);
      vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const WALL_FRAG = `uniform sampler2D map; uniform sampler2D lobes; uniform vec3 color; uniform vec3 fogCol; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunK;
    uniform float time; uniform float alpha; uniform float side; uniform sampler2D foot;
    varying vec3 vP; varying vec3 vW; varying vec3 vN;
    float dome(float u){
      float i = floor(u), m = 0.0;
      for (int k = -1; k <= 1; k++) {
        float c = i + float(k), r1 = fract(sin(c * 12.9898) * 43758.5453), r2 = fract(sin(c * 78.233) * 43758.5453);
        float dx = (u - c - 0.2 - 0.6 * r1) / (0.6 + 0.4 * r2);
        m = max(m, sqrt(max(1.0 - dx * dx, 0.0)) * (0.5 + 0.5 * r2));
      }
      return m - 0.6;
    }
    float crest(float x, float b){
      float t = time * 0.004;
      float big = texture2D(map, vec2(x / 2600.0 + b * 0.37 + t, 0.21 + b * 0.3)).r;
      float mid = texture2D(map, vec2(x / 900.0 + b * 0.61 - t, 0.63 + b * 0.2)).r;
      float h = b < 0.5 ? 330.0 : b < 1.5 ? 200.0 : 100.0;
      float vary = b < 0.5 ? 0.62 + 0.75 * big : 0.35 + 1.3 * big;
      return h * (vary + 0.4 * (mid - 0.5)) + dome(x / (h * 0.6) + b * 7.0) * h * 0.4 + dome(x / (h * 0.23) + b * 3.0) * h * 0.13;
    }
    void main(){
      float x = vP.x, y = vP.y, b = vP.z;
      float sc = b < 0.5 ? 520.0 : b < 1.5 ? 400.0 : 280.0;
      vec2 q = vec2(x, y) / sc + vec2(b * 0.43, b * 0.29 - time * 0.012);
      vec3 warp = texture2D(map, q * 1.7 + vec2(time * 0.01, -time * 0.02)).rgb;
      vec2 q1 = q + (warp.r - 0.5) * 0.04, q2 = q * 2.9 + vec2(0.31, -time * 0.02);
      vec4 L0 = texture2D(lobes, q1), F0 = texture2D(lobes, q2);
      // Light bleeds through dust, filling the narrow creases between billows.
      vec4 L = mix(L0, textureLod(lobes, q1, 3.0), 0.45), F = mix(F0, textureLod(lobes, q2, 2.5), 0.4);
      L.r = L0.r; F.r = F0.r;
      float top = crest(x, b);
      // Lobes push the crest outward, so the outline is made of the same billows as the face.
      float e = (top - y) / sc + clamp((L.r - 0.6) * 0.25, -0.05, 0.05) + (F.r - 0.6) * 0.08 + (warp.r - 0.5) * 0.04;
      float a = smoothstep(-0.01, 0.07, e);
      a = max(a, smoothstep(-0.07, 0.04, e) * 0.4 * (0.4 + warp.r * 0.6));
      a *= (1.0 - smoothstep(1050.0, 1500.0, abs(x))) * (1.0 - smoothstep(0.85, 1.0, y / (b < 0.5 ? 660.0 : b < 1.5 ? 460.0 : 260.0)));
      vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
      a *= alpha * smoothstep(10.0, 70.0, dist);
      if (a < 0.004) discard;
      float l1 = mix(L.g, L.b, side), l2 = mix(F.g, F.b, side);
      float lit = clamp((l1 - 0.25) * 1.45 - 0.06 + (l2 - 0.6) * 0.4, -0.3, 1.2);
      lit = 0.08 + 0.5 * (lit + sqrt(lit * lit + 0.03)) * 0.95;
      float ao = 0.66 + (L.a * 0.8 + F.a * 0.3 - 0.66) * 0.7;
      // Near the crest the mass turns away upward and catches more sky.
      float rim = 1.0 - smoothstep(0.0, 0.16, e);
      float up = smoothstep(-10.0, 260.0, y);
      float face = 0.75 + 0.35 * dot(normalize(vN), sunDir);
      float base = mix(0.36, 1.0, smoothstep(10.0, 170.0, y + (L.r - 0.5) * 60.0));
      vec3 amb = color * vec3(1.0, 0.84, 0.74) * (0.3 + 0.3 * up) * ao;
      vec3 key = color * mix(vec3(1.0), sunCol * 1.25, 0.6 * sunK) * (lit * 0.95 + rim * 0.2) * mix(0.7, 1.0, sunK) * face;
      vec3 c = (amb + key * (0.55 + 0.6 * ao)) * base;
      float back = pow(max(dot(V, sunDir), 0.0), 6.0) * sunK;
      c += sunCol * back * (0.08 + rim * 0.5);
      // Farther banks sink into the haze between them.
      float hz = (b < 0.5 ? 0.32 : b < 1.5 ? 0.14 : 0.04) + 0.12 * smoothstep(300.0, 1200.0, dist) + 0.1 * (1.0 - smoothstep(-10.0, 40.0, y)) + 0.15 * (1.0 - smoothstep(-5.0, 14.0, y));
      c = mix(c, fogCol * 0.95, max(hz, 1.0 - smoothstep(60.0, 260.0, dist)));
      // The foot dissolves into the dust skirt.
      float above = y - (texture2D(foot, vec2((x / 3000.0 + 0.5) * (96.0 / 97.0) + 0.5 / 97.0, 0.5)).r * 255.0 - 128.0);
      c = mix(c, mix(color * vec3(0.5, 0.42, 0.36), fogCol * vec3(0.95, 0.85, 0.75), 0.3), 0.7 * (1.0 - smoothstep(0.0, 40.0, above + (warp.r - 0.5) * 30.0)));
      gl_FragColor = vec4(c, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  // A skirt of loose dust spilling out ahead of the front, hiding where it meets the ground.
  const SKIRT_VERT = `varying vec3 vP; varying vec3 vW;
    void main(){ vP = vec3(uv, 0.0); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  const SKIRT_FRAG = `uniform sampler2D map; uniform vec3 color; uniform vec3 fogCol; uniform float time; uniform float alpha;
    varying vec3 vP; varying vec3 vW;
    void main(){
      float x = vP.x, v = vP.y;
      float n = texture2D(map, vec2(x / 420.0, v * 0.35 - time * 0.05)).r;
      float m = texture2D(map, vec2(x / 130.0 + time * 0.02, v * 0.8 - time * 0.12)).r;
      float t = v + (n - 0.5) * 0.35 + (m - 0.5) * 0.2;
      float a = smoothstep(0.05, 0.5, t) * (1.0 - smoothstep(0.5, 0.95, t));
      a *= smoothstep(0.0, 0.15, v) * (1.0 - smoothstep(0.85, 1.0, v));
      a *= 0.85 * (0.65 + 0.5 * m) * (1.0 - smoothstep(1050.0, 1500.0, abs(x)));
      float dist = length(vW - cameraPosition);
      a *= alpha * smoothstep(10.0, 90.0, dist);
      if (a < 0.004) discard;
      vec3 c = mix(color * vec3(0.5, 0.42, 0.36), fogCol * vec3(0.95, 0.85, 0.75), 0.3) * (0.85 + 0.3 * m + 0.15 * (n - 0.5));
      c = mix(c, fogCol * 0.95, 1.0 - smoothstep(60.0, 260.0, dist));
      gl_FragColor = vec4(c, min(a, 1.0));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function wallGeometry(THREE) {
    const pos = [], nor = [], bank = [], idx = [];
    const banks = [[-230, 660, 0], [-110, 460, 1], [0, 260, 2]];
    const NX = 96, NY = 14, R = 1500;
    for (const [z0, H, b] of banks) {
      const o = pos.length / 3;
      for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
        const x = (i / NX - 0.5) * 3000, v = j / NY, y = -60 + v * (H + 60);
        const th = x / R;
        // A bulging nose low down, leaning back toward the crest, with broad lobes along its length.
        const nose = 45 * Math.sin(Math.min(1, v * 1.6) * Math.PI) - 90 * v * v;
        const lobe = 50 * Math.sin(x / 170 + b * 2.1) + 25 * Math.sin(x / 71 + b * 4.0 + v * 2.0);
        const r = R - z0 - nose - lobe;
        pos.push(Math.sin(th) * r, y, R - Math.cos(th) * r);
        nor.push(-Math.sin(th) + 0.25 * Math.cos(x / 170 + b * 2.1), 0.3 + v * 0.5, Math.cos(th));
        bank.push(x, y, b);
        if (i < NX && j < NY) { const k = o + j * (NX + 1) + i; idx.push(k, k + 1, k + NX + 1, k + 1, k + NX + 2, k + NX + 1); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('bank', new THREE.Float32BufferAttribute(bank, 3));
    g.setIndex(idx);
    return g;
  }

  // Inside the storm: shells of churning dust around the eye. Each shell is depth-tested at its near
  // edge and gathers dust along the stretch of the ray beyond it, up to the ground.
  const VEIL_VERT = `attribute float shell; uniform vec3 radii; varying vec3 vD; varying float vS; varying vec2 vR;
    void main(){ vD = position; vS = shell; vR = shell < 0.5 ? vec2(radii.y, radii.z) : vec2(radii.x, radii.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * vR.x, 1.0); }`;
  const VEIL_FRAG = `uniform sampler2D map; uniform sampler2D lobes; uniform vec3 fogCol; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunK;
    uniform vec2 drift; uniform vec2 wind; uniform float time; uniform float alpha; uniform float ground; uniform float scale;
    varying vec3 vD; varying float vS; varying vec2 vR;
    // x: density, y: relief
    vec2 churn(vec2 q){
      vec3 n1 = texture2D(map, q).rgb;
      vec4 L = textureLod(lobes, q * 0.9 + (n1.r - 0.5) * 0.15, 1.5);
      float n2 = texture2D(map, q * vec2(1.7, 3.3) + (n1.r - 0.5) * 0.2 - vec2(time * 0.07, 0.0)).r;
      return vec2(smoothstep(0.25, 0.75, n1.r * 0.7 + (L.r - 0.1) * 0.3 + (n2 - 0.5) * 0.5), ((L.g + L.b) * 0.5 - 0.6) * 1.3 + (n2 - 0.5) * 0.6);
    }
    void main(){
      vec3 d = normalize(vD);
      float hEye = max(cameraPosition.y - ground, 0.5);
      float reach = d.y < -1e-3 ? hEye / -d.y : 1e5;
      float span = vR.y - vR.x;
      float cover = smoothstep(vR.x, vR.x + span * 0.7, reach);
      if (cover < 0.003) discard;
      float s = max(dot(d, sunDir), 0.0);
      float glow = (pow(s, 6.0) * 0.15 + pow(s, 30.0) * 0.45 + pow(s, 160.0) * 0.9) * sunK;
      bool far = vS < 0.5;
      vec2 across = vec2(-wind.y, wind.x);
      vec3 wt = vec3(abs(dot(d.xz, across)), abs(dot(d.xz, wind)), abs(d.y));
      wt = wt * wt * wt * wt; wt /= wt.x + wt.y + wt.z; wt = max(wt - 0.06, 0.0); wt /= wt.x + wt.y + wt.z;
      vec3 acc = vec3(0.0); float T = 1.0;
      for (int i = 0; i < 2; i++) {
        float fi = float(i);
        if (!far && i == 1) break;
        float r = vR.x + span * (0.3 + 0.6 * fi);
        float h = max(hEye + d.y * r, 0.0);
        vec3 w = (cameraPosition + d * r) / scale;
        w.xz -= drift * (0.8 + 0.3 * fi + 0.3 * vS) / scale;
        vec3 c3 = vec3(dot(w.xz, wind), w.y, dot(w.xz, across)) / (far ? 170.0 - 50.0 * fi : 80.0 - 20.0 * fi) + vec3(fi * 0.37 + vS * 0.21, fi * 0.61 - time * 0.01, fi * 0.13);
        vec2 ch = vec2(0.0);
        if (wt.x > 0.0) ch += wt.x * churn(vec2(c3.x, c3.y * 2.0));
        if (wt.y > 0.0) ch += wt.y * churn(vec2(c3.z * 1.3, c3.y * 1.8) + 0.5);
        if (wt.z > 0.0) ch += wt.z * churn(vec2(c3.x, c3.z * 2.0) + 0.25);
        float dens = ch.x;
        // Thickest near the ground.
        float low = exp(-h / (14.0 * scale));
        float a = min(0.92, (far ? 0.35 + 0.5 * dens : (scale > 1.5 ? 0.28 + 0.3 * dens : 0.08 + 0.32 * dens)) * (0.7 + 0.6 * low));
        float shade = max(0.3, 1.0 + ch.y + (0.5 - dens) * 0.6) * mix(1.12, 0.68, low);
        vec3 c = fogCol * shade * mix(vec3(1.03, 1.0, 0.97), vec3(1.0, 0.9, 0.82), low);
        c += sunCol * glow * (1.0 - 0.5 * dens);
        acc += T * a * c; T *= 1.0 - a;
      }
      float A = 1.0 - T;
      gl_FragColor = vec4(acc / max(A, 1e-3), A * alpha * cover);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function veilGeometry(THREE) {
    const sph = new THREE.SphereGeometry(1, 32, 16);
    const P = sph.attributes.position.array, I = sph.index.array, n = P.length / 3;
    const pos = new Float32Array(P.length * 2), sh = new Float32Array(n * 2), idx = [];
    for (let s = 0; s < 2; s++) {
      pos.set(P, s * P.length); sh.fill(s, s * n, (s + 1) * n);
      for (let i = 0; i < I.length; i++) idx.push(I[i] + s * n);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('shell', new THREE.BufferAttribute(sh, 1));
    g.setIndex(idx);
    return g;
  }

  const wrap = (v, n) => ((v % n) + n) % n;
  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  D.FPWeather = {
    create(THREE, scene) {
      const group = new THREE.Group();
      group.name = 'weather';
      scene.add(group);
      const tex = noiseTexture(THREE);
      const lobes = billowTexture(THREE);
      const light = { lobes: { value: lobes }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, backK: { value: 0 }, over: { value: 0 } };
      const streams = layer(THREE, group, tex, light, 120, 0, true);
      const calm = layer(THREE, group, tex, light, 40, 0);
      const sheets = layer(THREE, group, tex, light, 240, 0);
      const clouds = layer(THREE, group, tex, light, 220, 0);
      const grit = layer(THREE, group, tex, light, 1800, 1, false, 700);
      streams.mesh.renderOrder = 1;
      const still = { dir: { x: 0, y: -1 }, travel: { x: 0, y: 0 }, clock: 0 };
      grit.mesh.renderOrder = 3;

      const sunK = { value: 1 };
      const wallMat = new THREE.ShaderMaterial({
        uniforms: { map: { value: tex }, lobes: light.lobes, sunDir: light.sunDir, sunCol: light.sunCol, sunK, color: { value: new THREE.Color() }, fogCol: { value: new THREE.Color() }, time: { value: 0 }, alpha: { value: 0 }, side: { value: 0.5 }, foot: { value: null } },
        vertexShader: WALL_VERT,
        fragmentShader: WALL_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        forceSinglePass: true,
      });
      const wallGeo = wallGeometry(THREE);
      const veilU = { map: { value: tex }, lobes: light.lobes, sunDir: light.sunDir, sunCol: light.sunCol, sunK, fogCol: { value: new THREE.Color() }, radii: { value: new THREE.Vector3(25, 60, 150) }, drift: { value: new THREE.Vector2() }, wind: { value: new THREE.Vector2(1, 0) }, time: { value: 0 }, alpha: { value: 0 }, ground: { value: 0 }, scale: { value: 1 } };
      const murk = new THREE.Mesh(veilGeometry(THREE), new THREE.ShaderMaterial({ uniforms: veilU, vertexShader: VEIL_VERT, fragmentShader: VEIL_FRAG, transparent: true, depthWrite: false, side: THREE.BackSide }));
      murk.name = 'storm-veil';
      murk.frustumCulled = false;
      murk.renderOrder = 1.5;
      murk.visible = false;
      group.add(murk);
      const wall = new THREE.Mesh(wallGeo, wallMat);
      wall.frustumCulled = false;
      wall.renderOrder = 1;
      wall.visible = false;
      group.add(wall);

      const FN = 97, SN = 8, footData = new Uint8Array(FN * 4);
      const footTex = new THREE.DataTexture(footData, FN, 1);
      footTex.magFilter = footTex.minFilter = THREE.LinearFilter;
      wallMat.uniforms.foot.value = footTex;
      const skirtGeo = new THREE.BufferGeometry(), sPos = new Float32Array(FN * SN * 3), sUv = [], sIdx = [];
      for (let j = 0; j < SN; j++) for (let i = 0; i < FN; i++) {
        sUv.push((i / (FN - 1) - 0.5) * 3000, j / (SN - 1));
        if (i < FN - 1 && j < SN - 1) { const k = j * FN + i; sIdx.push(k, k + 1, k + FN, k + 1, k + FN + 1, k + FN); }
      }
      skirtGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
      skirtGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sUv, 2));
      skirtGeo.setIndex(sIdx);
      const wu = wallMat.uniforms;
      const skirt = new THREE.Mesh(skirtGeo, new THREE.ShaderMaterial({ uniforms: { map: wu.map, color: wu.color, fogCol: wu.fogCol, time: wu.time, alpha: wu.alpha }, vertexShader: SKIRT_VERT, fragmentShader: SKIRT_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
      skirt.frustumCulled = false;
      skirt.renderOrder = 1.2;
      wall.add(skirt);
      function laySkirt(terrain) {
        const cs = Math.cos(wall.rotation.y), sn = Math.sin(wall.rotation.y), P = wall.position;
        const gAt = (lx, lz) => terrain.heightAt(P.x + lx * cs + lz * sn, P.z - lx * sn + lz * cs) - P.y;
        for (let i = 0; i < FN; i++) {
          const x = (i / (FN - 1) - 0.5) * 3000, th = x / 1500, st = Math.sin(th), ct = Math.cos(th);
          const lobe = 50 * Math.sin(x / 170 + 4.2) + 25 * Math.sin(x / 71 + 8.0 + 0.4);
          const r0 = 1500 - lobe - 20;
          const g0 = gAt(st * r0, 1500 - ct * r0);
          footData[i * 4] = Math.max(0, Math.min(255, Math.round(g0 + 128)));
          const r1 = r0 - 130, g1 = gAt(st * r1, 1500 - ct * r1);
          for (let j = 0; j < SN; j++) {
            const v = j / (SN - 1), o = (j * FN + i) * 3;
            const r = r0 - 130 * (1 - v) * (1 - v) - 25;
            sPos[o] = st * r;
            sPos[o + 1] = g1 + (g0 - g1) * v - 6 + 65 * v * v;
            sPos[o + 2] = 1500 - ct * r;
          }
        }
        footTex.needsUpdate = true;
        skirtGeo.attributes.position.needsUpdate = true;
      }

      const dust = new THREE.Color(0.72, 0.5, 0.32);
      const rain = D.FPRain.create(THREE, group, tex);
      const haboob = D.FPHaboob ? D.FPHaboob.create(THREE, group, { sunDir: light.sunDir, sunCol: light.sunCol, sunK }) : null;
      const airHaboob = D.FPAirHaboob ? D.FPAirHaboob.create(THREE, group, { sunDir: light.sunDir, sunCol: light.sunCol, sunK }) : null;
      const gust = D.FPGust && !D.FPGust.off ? D.FPGust.create(THREE, group, { sunDir: light.sunDir, sunCol: light.sunCol, sunK }) : null;

      function fill(L, s, cam, terrain, o) {
        const n = Math.min(L.max, Math.round(o.count));
        L.mesh.visible = n > 0 && o.alpha > 0.002;
        if (!L.mesh.visible) return;
        const u = L.mat.uniforms;
        u.windDir.value.set(s.dir.x, 0, s.dir.y);
        u.fogDen.value = scene.fog.density;
        u.fogCol.value.copy(scene.fog.color);
        u.color.value.copy(dust).multiplyScalar(o.tint || 1);
        u.time.value = s.clock;
        u.gale.value = o.gale || 0;
        for (let i = 0; i < n; i++) {
          const p = L.seeds[i];
          const fast = o.fast && i >= o.extra;
          const R = fast ? o.fast : o.range, span = R * 2, sp = fast ? 1.7 : 1;
          const x = cam.x + wrap(p.x * span + s.travel.x * p.k * sp - cam.x, span) - R;
          const z = cam.z + wrap(p.z * span + s.travel.y * p.k * sp - cam.z, span) - R;
          const g = terrain.heightAt(x, z);
          const life = wrap(s.clock * o.rate * p.r + p.p, 1);
          const fade = Math.sin(life * Math.PI);
          const edge = 1 - smooth(R * 0.7, R, Math.hypot(x - cam.x, z - cam.z));
          const lift = o.lift(p, life);
          L.pos[i * 3] = x;
          L.pos[i * 3 + 1] = (o.base != null ? Math.max(g, o.base) : g) + lift;
          L.pos[i * 3 + 2] = z;
          L.ground[i] = g;
          L.data[i * 4] = o.size(p, life);
          L.data[i * 4 + 1] = o.stretch;
          const gate = o.extra && i >= o.extra ? o.extraK : 1;
          let gust = 1;
          if (o.gust) {
            // Gusts sweep across the desert in loose bands.
            const along = (x * s.dir.x + z * s.dir.y - (s.travel.x + s.travel.y) * (s.dir.x + s.dir.y) * 0.8) * 0.07;
            gust = 0.35 + 1.1 * smooth(0.2, 0.9, 0.5 + 0.5 * Math.sin(along + Math.sin((x * s.dir.y + z * s.dir.x) * 0.05) * 2));
          }
          L.data[i * 4 + 2] = (o.veil ? o.veil(x, z) : 1) * o.alpha * gate * fade * edge * gust * (0.6 + p.s * 0.6);
          L.data[i * 4 + 3] = p.p;
        }
        L.geo.instanceCount = n;
        L.geo.attributes.iPos.needsUpdate = true;
        L.geo.attributes.iData.needsUpdate = true;
        L.geo.attributes.iGround.needsUpdate = true;
      }

      return {
        group,
        rain,
        haboob,
        airHaboob,
        gust,
        /** Sand and water on the windshield while flying; a null state hides it. */
        shield(s, o, dt) {
          rain.shield(s, o, dust, dt);
        },
        setDust(c) {
          dust.setRGB(c[0], c[1], c[2]);
        },
        setLight(dir, k, col, glow) {
          light.sunDir.value.copy(dir);
          light.sunCol.value.copy(col);
          light.backK.value = k;
          if (glow != null) sunK.value = glow;
        },
        /** Sand driven across the ground seen by the command camera. */
        overhead(s, cam, terrain, R, dt, veil) {
          light.over.value = 1;
          rain.update(s, cam, terrain, 2, R, dt);
          rain.shield(null);
          // Rain lays the dust.
          const dry = s.kind === 'rain' ? 0 : 1, w = s.wind * dry, st = s.storm;
          still.dir = s.dir;
          still.clock = s.clock;
          still.travel.x += s.dir.x * 3 * (dt || 0);
          still.travel.y += s.dir.y * 3 * (dt || 0);
          grit.mesh.visible = wall.visible = murk.visible = false;
          if (haboob) haboob.hide();
          if (airHaboob) airHaboob.hide();
          if (gust) gust.hide();
          if (D.AirGust) D.AirGust.hide();
          const r = R * 1.15;
          fill(calm, still, cam, terrain, { veil, count: 24, range: r, rate: 0.04, alpha: 0.035 * (1 - st) * (1 - (s.rain || 0)), stretch: 2.5, size: (p) => 40 + p.s * 50, lift: () => 8, tint: 1.05 });
          fill(streams, s, cam, terrain, { veil, count: w < 0.01 ? 0 : 120, range: r, rate: 0.35, alpha: 0.26 * w, stretch: 4, gust: true, size: (p) => 10 + p.s * 14, lift: (p) => 3 + p.h * 3, tint: 1.15 });
          fill(sheets, s, cam, terrain, { veil, count: w > 0.01 || st > 0.01 ? 160 : 0, extra: 70, gust: st < 0.5, extraK: st, range: r, rate: 0.3, alpha: 0.22 * w * (1 - st * 0.6) + 0.06 * st, stretch: 3, size: (p, t) => (10 + p.s * 14) * (0.7 + t * 0.6), lift: (p, t) => 4 + t * 6, tint: 1.2 - st * 0.3 });
          fill(clouds, s, cam, terrain, { veil, count: st > 0.01 || w > 0.01 ? 160 : 0, extra: 40, extraK: st, range: r, rate: 0.15, alpha: 0.09 * w + 0.1 * st, stretch: 2, size: (p, t) => (35 + p.s * 50) * (0.7 + t * 0.5), lift: (p, t) => 10 + p.h * 20, tint: 1.05 - st * 0.3 });
        },
        update(s, cam, terrain, air, dt, facing) {
          rain.update(s, cam, terrain, air ? 1 : 0, 0, dt, facing);
          light.over.value = 0;
          const high = air ? 2.5 : 1;
          const w = s.kind === 'rain' ? 0 : s.wind;
          const st = s.storm;
          // Seen from a tank, the inside of a sandstorm is drawn by haboob.js.
          let own = haboob ? haboob.update(s, cam, terrain, !air, dt) : -1, inside = haboob;
          // And from the ornithopter by airhaboob.js.
          if (airHaboob) { const aloft = airHaboob.update(s, cam, terrain, !!air, dt); if (air) { own = aloft; inside = airHaboob; } }
          // With ?gust=1, ordinary gusts seen from a tank are drawn by gust.js.
          const keep = (own < 0 ? 1 : 1 - own) * (gust ? 1 - gust.update(s, cam, terrain, !air, dt, dust) : 1) * (D.AirGust ? 1 - D.AirGust.update(s, cam, !!air, dt) : 1);

          // A thin haze of dust drifts even in still air.
          still.dir = s.dir;
          still.clock = s.clock;
          still.travel.x += s.dir.x * 1.5 * (dt || 0);
          still.travel.y += s.dir.y * 1.5 * (dt || 0);
          fill(calm, still, cam, terrain, {
            count: 40,
            range: 90 * high,
            rate: 0.06,
            alpha: 0.07 * (1 - st) * (1 - (s.rain || 0)),
            stretch: 2.5,
            size: (p) => (5 + p.s * 6) * high,
            lift: (p) => (1 + p.h * 2.5) * high,
            tint: 1.05,
          });

          // Ribbons of sand snaking along the ground.
          fill(streams, s, cam, terrain, {
            count: air || w < 0.01 ? 0 : 120,
            range: 36,
            rate: 0.4,
            alpha: 0.4 * w * (1 - st * 0.7) * keep,
            stretch: 6,
            gust: true,
            size: (p) => 0.7 + p.s * 0.8,
            lift: (p) => 0.45 + p.h * 0.4,
            tint: 1.25,
          });

          // Low sheets of sand skimming the ground.
          fill(sheets, s, cam, terrain, {
            count: w > 0.01 ? (st > 0.01 && !air ? 240 : 120) : 0,
            extra: 120,
            gust: st < 0.5,
            extraK: st,
            range: 45 * high,
            rate: 0.35,
            alpha: 0.6 * w * (1 - st * (air ? 0.5 : 0.15)) * keep,
            gale: st,
            stretch: 3.5,
            size: (p, t) => (1.4 + p.s * 2.0) * (0.7 + t * 0.6) * high,
            lift: (p, t) => 0.4 + p.h * 1.0 + t * 1.4,
            tint: 1.2 - st * 0.3,
          });

          // Billowing clouds that fill the air in a storm.
          fill(clouds, s, cam, terrain, {
            count: st > 0.01 ? (air ? 140 : 220) : w > 0.01 ? 50 : 0,
            extra: 50,
            extraK: st,
            range: 80 * high,
            rate: 0.18,
            alpha: (0.16 * w + (air ? 0.14 : 0.16) * st) * keep,
            gale: st,
            stretch: 2.0 + st * 0.6,
            size: (p, t) => (5 + p.s * 8) * (0.7 + t * 0.5) * (1 + st * 0.6) * high,
            lift: (p, t) => 1.5 + (p.h + (p.h * p.h - p.h) * st) * (4 + st * 30) + t * 3,
            tint: 1.05 - st * 0.25,
          });

          // Fast grains streaking past the camera.
          fill(grit, s, cam, terrain, {
            count: w > 0.01 ? (st > 0.01 ? 1800 : 250) : 0,
            extra: 250,
            extraK: st,
            range: 22,
            fast: 16,
            rate: 0.8,
            alpha: (0.3 * w + 0.45 * st) * keep,
            gale: st,
            stretch: 10 + st * 4,
            base: cam.y - 3,
            size: (p) => (0.025 + p.s * 0.03) * (1 - st * 0.38),
            lift: (p) => 0.2 + p.h * (3.5 + st * 6),
            tint: 1.1,
          });

          // Churning layers of dust all around once inside the storm.
          murk.visible = st > 0.01 && !(own >= 0 && inside.level >= 1);
          if (murk.visible) {
            veilU.fogCol.value.copy(scene.fog.color);
            if (air) veilU.radii.value.set(45, 190, 440); else veilU.radii.value.set(28, 80, 180);
            veilU.scale.value = air ? 2.6 : 1;
            veilU.drift.value.set(s.travel.x, s.travel.y);
            veilU.wind.value.set(s.dir.x, s.dir.y);
            veilU.time.value = s.clock;
            veilU.alpha.value = own < 0 ? st : st * (1 - inside.level);
            veilU.ground.value = terrain.heightAt(cam.x, cam.z);
          }

          // The storm front, a wall of sand rolling in from upwind.
          const approaching = s.kind === 'storm' && s.front < 1;
          wall.visible = approaching;
          if (approaching) {
            const dist = 620 * (1 - s.front) - 60;
            const F = D.FPFrame;
            wall.position.set(cam.x - s.dir.x * dist, terrain.heightAt(cam.x, cam.z), cam.z - s.dir.y * dist);
            // The wall's face looks downwind, toward +z in its own frame.
            wall.rotation.y = F.yaw(F.facingFromDir(-s.dir.x, -s.dir.y));
            const u = wallMat.uniforms;
            laySkirt(terrain);
            u.color.value.copy(dust).multiplyScalar(0.95);
            u.fogCol.value.copy(scene.fog.color);
            u.time.value = s.clock;
            u.alpha.value = smooth(0, 0.12, s.front) * (1 - (own < 0 ? smooth(0.72, 1, s.front) : smooth(0.68, 0.92, s.front)));
            // Which way along the wall the sun lies.
            const sd = light.sunDir.value, along = sd.x * Math.cos(wall.rotation.y) - sd.z * Math.sin(wall.rotation.y);
            u.side.value = Math.max(0, Math.min(1, 0.5 + along));
          }
        },
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
