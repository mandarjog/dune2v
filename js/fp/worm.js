/* global Dune2 */
/**
 * Sandworm presentation: a colossal, rock-hided tube that arches out of the sand
 * with a round maw lined by rings of needle teeth, shedding streams of sand.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const SIDES = 96;
  const W = SIDES + 1;
  const RADIUS = 10.8;
  const GIRTH = RADIUS / 9; // the teeth were laid out for a radius of 9
  const SEG = 7.4; // length of one armour segment
  const LENGTH = 84; // outer body length from lip to buried tail
  const RIGID = 14.5; // length of the stiff head section that holds the teeth
  const TILES = 4; // repeats of the hide texture around the body
  const REPEAT = (TAU * RADIUS * 1.03) / TILES; // meters per repeat of the hide texture
  const SCALE = 1.35; // world meters per model unit

  let shared = null;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const smooth = (a, b, v) => {
    const t = clamp01((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };

  function seeded(seed) {
    let s = seed;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  }

  /** Noise that wraps seamlessly around the body; roughly `cells` bumps per turn, `along` meters each. */
  function around(a, d, cells, along, seed) {
    const k = cells / TAU;
    return D.FPTerrain.noise(Math.cos(a) * k + d / along + seed, Math.sin(a) * k + d / (along * 1.31) + seed * 1.7);
  }

  // Throat profile: [meters behind the lip, fraction of RADIUS].
  const THROAT = [[1.4, 0.78], [2.4, 0.76], [3.5, 0.735], [4.8, 0.7], [6.2, 0.65], [7.7, 0.59], [9.2, 0.51], [10.6, 0.42], [11.9, 0.32], [13, 0.2], [13.8, 0.1], [14.2, 0]];
  function throatRadius(d) {
    for (let i = 1; i < THROAT.length; i++) {
      if (d <= THROAT[i][0]) {
        const [d0, r0] = THROAT[i - 1];
        const [d1, r1] = THROAT[i];
        return RADIUS * (r0 + (r1 - r0) * clamp01((d - d0) / (d1 - d0)));
      }
    }
    return 0;
  }
  /** Faint three-lobed outline of the maw. */
  const lobe = (a, d) => 1 + Math.cos((a - Math.PI / 2) * 3) * 0.025 * (1 - smooth(2, 16, d));

  /** Rows of the surface from the back of the throat, out over the blunt rim, to the tail. */
  function profile() {
    const rows = THROAT.slice().reverse().map(([d, r]) => ({ d, r, inner: 1, kind: 'throat' }));
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const c = Math.cos(t * Math.PI);
      // A heavy, blunt rim around the maw.
      rows.push({ d: 1.0 - Math.pow(Math.sin(t * Math.PI), 0.9) * 1.5, r: 0.885 - Math.sign(c) * Math.pow(Math.abs(c), 0.9) * 0.095, inner: clamp01(1 - t * 2), kind: 'lip' });
    }
    for (let d = 1.5; d <= LENGTH; d += d < 66 ? 0.52 : 1.5) {
      // A near-constant cylinder, thickening slowly toward the buried end.
      rows.push({ d, r: 0.98 + 0.04 * smooth(1, 8, d) + 0.08 * smooth(12, 60, d), inner: 0, kind: 'body' });
    }
    return rows;
  }

  /**
   * One armour segment over f in [0, 1): tucked in under the segment ahead, swelling
   * toward its trailing edge, then dropping into the next crease.
   */
  function segment(f) {
    return f < 0.82 ? -0.4 + 0.72 * (1 - Math.pow(1 - f / 0.82, 2.2)) : 0.32 - 0.72 * smooth(0.82, 1, f);
  }

  /**
   * Precompute the unrolled hide. Each vertex is (a, b, c): across, up, and tailward.
   * a × b = c, so triangles wound (i, i + 1, next row) face outward.
   */
  function buildHide() {
    const rows = profile();
    const n = rows.length * W;
    const P = new Float32Array(n * 3);
    const H = new Float32Array(n);
    const info = new Float32Array(n * 4); // distance from the lip, segment phase, inside, relief
    rows.forEach((row, j) => {
      const d = Math.max(0, row.d);
      for (let s = 0; s <= SIDES; s++) {
        const i = j * W + s;
        const a = ((s % SIDES) / SIDES) * TAU;
        let c = row.d;
        let h;
        const wobble = (around(a, 2, 8, 3, 23) - 0.5) * 1.5 + (around(a, 3, 28, 3, 29) - 0.5) * 0.9;
        const warp = (around(a, d, 5, 18, 3) - 0.5) * 3.2 + (around(a, d, 20, 7, 7) - 0.5) * 1.1;
        // Segments lengthen gradually toward the buried end.
        const q = row.d - 5 + warp;
        const ph = (q - 0.003 * q * Math.abs(q)) / SEG;
        if (row.kind === 'throat') {
          c += wobble * (1 - smooth(1, 4, d));
          h = Math.sin(a * 18 + around(a, d, 8, 4, 31) * 4) * 0.2 * clamp01(row.r * 2);
        } else {
          // A chipped rim around the maw.
          const edge = row.kind === 'lip' ? 1 : 1 - smooth(1, 8, d);
          const outer = row.kind === 'lip' ? 0 : smooth(0.8, 4, d);
          c += wobble * edge;
          h = ((around(a, 0, 14, 3, 5) - 0.5) * 0.7 + (around(a, 1, 36, 3, 9) - 0.5) * 0.4) * (1 - outer) * (1 - row.inner * 0.6);
          if (outer > 0) {
            const f = ph - Math.floor(ph);
            // Segments stand out in places and wear smooth in others.
            const seg = segment(f) * smooth(4, 8, d) * (0.5 + 1.0 * around(a, d, 8, 10, 55));
            const broad = (around(a, d, 7, 12, 17) - 0.5) * 0.6;
            // Ridges and furrows that run along the body.
            const ridge = Math.pow(1 - Math.abs(around(a + warp * 0.02, d, 26, 9, 41) * 2 - 1), 2) - 0.35;
            const knob = (around(a, d, 40, 2.4, 61) - 0.5) * 0.3;
            h += (seg + broad + ridge * 0.25 + knob) * outer;
          }
        }
        const rad = RADIUS * row.r * lobe(a, d) + (row.r ? h : 0);
        P.set([Math.cos(a) * rad, Math.sin(a) * rad, c], i * 3);
        H[i] = h;
        info.set([row.d, ph, row.inner, clamp01(h * 0.9 + 0.5)], i * 4);
      }
    });

    const N = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const idx = [];
    let vlen = 0;
    rows.forEach((row, j) => {
      if (j) vlen += Math.hypot(row.d - rows[j - 1].d, (row.r - rows[j - 1].r) * RADIUS);
      const j0 = Math.max(0, j - 1) * W;
      const j1 = Math.min(rows.length - 1, j + 1) * W;
      const deep = row.kind === 'throat' ? smooth(1, 9, row.d) : 0;
      for (let s = 0; s <= SIDES; s++) {
        const i = j * W + s;
        const m = s % SIDES;
        const l = (j * W + ((m + SIDES - 1) % SIDES)) * 3;
        const r = (j * W + ((m + 1) % SIDES)) * 3;
        const p0 = (j0 + s) * 3;
        const p1 = (j1 + s) * 3;
        const ux = P[r] - P[l], uy = P[r + 1] - P[l + 1], uz = P[r + 2] - P[l + 2];
        const vx = P[p1] - P[p0], vy = P[p1 + 1] - P[p0 + 1], vz = P[p1 + 2] - P[p0 + 2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        const len = Math.hypot(x, y, z);
        if (len < 1e-6) N.set([0, 0, -1], i * 3);
        else N.set([x / len, y / len, z / len], i * 3);
        uv.set([(s / SIDES) * TILES, vlen / REPEAT], i * 2);
        // Baked shading in grooves, under the belly and deep in the throat.
        const up = Math.sin((m / SIDES) * TAU);
        let k = 0.9 + Math.max(-0.3, Math.min(0.12, H[i] * 0.4));
        k *= 1 - 0.28 * clamp01(-up);
        k *= (1 - row.inner * 0.45) * Math.pow(1 - deep, 1.6);
        col.set([k * (1 + row.inner * 0.05), k * (1 - row.inner * 0.15), k * (1 - row.inner * 0.25)], i * 3);
        if (j < rows.length - 1 && s < SIDES) idx.push(i, i + 1, i + W, i + 1, i + W + 1, i + W);
      }
    });
    return { rows, n, P, N, uv, col, info, idx };
  }

  /** Tileable fractal noise in four independent channels. */
  function noiseTexture(THREE) {
    const S = 256;
    const data = new Uint8Array(S * S * 4);
    const rnd = seeded(91);
    for (let ch = 0; ch < 4; ch++) {
      const acc = new Float32Array(S * S);
      let amp = 1;
      for (let cells = 4; cells <= 64; cells *= 2, amp *= 0.55) {
        const g = Float32Array.from({ length: cells * cells }, rnd);
        for (let y = 0; y < S; y++) {
          const fy = (y / S) * cells, iy = Math.floor(fy), ty = smooth(0, 1, fy - iy);
          const y0 = iy * cells, y1 = ((iy + 1) % cells) * cells;
          for (let x = 0; x < S; x++) {
            const fx = (x / S) * cells, ix = Math.floor(fx), tx = smooth(0, 1, fx - ix), x1 = (ix + 1) % cells;
            const top = g[y0 + ix] + (g[y0 + x1] - g[y0 + ix]) * tx;
            const bot = g[y1 + ix] + (g[y1 + x1] - g[y1 + ix]) * tx;
            acc[y * S + x] += (top + (bot - top) * ty) * amp;
          }
        }
      }
      let lo = Infinity, hi = -Infinity;
      for (const q of acc) (lo = Math.min(lo, q)), (hi = Math.max(hi, q));
      for (let i = 0; i < acc.length; i++) data[i * 4 + ch] = clamp01(((acc[i] - lo) / (hi - lo) - 0.5) * 1.5 + 0.5) * 255;
    }
    const tex = new THREE.DataTexture(data, S, S);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Weathered, cracked hide over overlapping segments, with wrinkles fine enough to
   * give the body its size and sand caught in the creases, on the back and at the foot.
   */
  function hideMaterial(THREE, T, grain) {
    const m = new THREE.MeshStandardMaterial({ map: T.diff, normalMap: T.nor, normalScale: new THREE.Vector2(1.5, 1.5), color: new THREE.Color(1.05, 0.97, 0.88), roughness: 0.93, vertexColors: true });
    const U = { tGrain: { value: grain }, uWorm: { value: new THREE.Vector3() } }; // foot height, freshness, time
    m.userData.U = U;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 info; varying vec4 vW; varying vec2 vWG;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = info; vWG = vec2(position.y, objectNormal.y);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tGrain; uniform vec3 uWorm; varying vec4 vW; varying vec2 vWG;')
        .replace('#include <map_fragment>', `
          const vec3 wL = vec3(0.3, 0.59, 0.11);
          vec2 wUv = vMapUv;
          vec2 wFine = wUv * vec2(3.0, 3.0) + vec2(0.37, 0.61);
          vec3 wA = texture2D(map, wUv).rgb;
          vec3 wB = texture2D(map, wFine).rgb;
          float wDist = length(vViewPosition);
          float wNear = 1.0 - smoothstep(60.0, 220.0, wDist);
          vec3 wTex = wA * mix(vec3(1.0), clamp(wB / 0.25, 0.45, 1.7), 0.25 + 0.35 * wNear);
          float wLum = dot(wTex, wL);
          vec4 wN = texture2D(tGrain, wUv * 0.5);
          vec4 wM = texture2D(tGrain, wUv * 1.5 + 0.21);
          // Grain drawn out along the body.
          float wStr = texture2D(tGrain, wUv * vec2(4.0, 0.45)).b;
          float wOut = 1.0 - vW.z;
          float wBody = smoothstep(4.0, 8.0, vW.x) * wOut;
          float wSegK = wBody * (0.3 + 0.7 * smoothstep(0.3, 0.65, wN.g));
          float wPh = vW.y + (wM.r - 0.5) * 0.1 + (wLum - 0.25) * 0.08;
          float wF = fract(wPh);
          float wCrease = (1.0 - smoothstep(0.01, 0.1 + 0.07 * wN.g, wF < 0.6 ? wF : (1.0 - wF) * 2.6)) * wSegK;
          float wEdge = smoothstep(0.55, 0.82, wF) * (1.0 - smoothstep(0.84, 0.95, wF)) * wSegK;
          // Fine wrinkles circling each segment.
          float wWr = sin((wPh * 9.0 + wM.g * 4.0 + wN.b * 2.0) * 6.2832);
          float wWrK = wBody * (0.3 + 0.7 * wNear) * smoothstep(0.4, 0.75, wM.a);

          vec3 wC = wTex * diffuse;
          wC = mix(vec3(dot(wC, wL)), wC, mix(1.0, 0.8, wOut)) * mix(vec3(1.0), vec3(0.98, 0.97, 0.98), wOut);
          wC *= mix(vec3(0.86, 0.87, 0.9), vec3(1.16, 1.1, 1.03), wN.r);
          wC *= 0.88 + 0.24 * wStr;
          wC *= 1.04 + 0.16 * wEdge - 0.5 * wCrease;
          wC *= 1.0 + 0.07 * wWr * wWrK;
          diffuseColor.rgb = wC;

          float wRough = (wLum - 0.25) * 2.2;
          float wHeld = (1.0 - smoothstep(0.02, 0.3, wF)) * smoothstep(0.0, 0.05, wF) * wBody * smoothstep(0.38, 0.62, wN.g + wRough * 0.5 + (wStr - 0.5) * 0.5);
          float wBack = smoothstep(0.45, 0.95, vWG.y + (wN.a - 0.5) * 0.7 + wRough * 0.4) * 0.45;
          float wRun = texture2D(tGrain, vec2(wUv.x * 3.0, vW.x / 60.0 - uWorm.z * 0.05)).g;
          float wFilm = smoothstep(0.68, 0.9, wRun + uWorm.y * 0.15 + wRough * 0.3) * uWorm.y * 0.45;
          float wFoot = (1.0 - smoothstep(1.0, 7.0, vWG.x - uWorm.x + (wN.b - 0.5) * 8.0 + (wStr - 0.5) * 5.0 + wRough * 3.0)) * 0.8;
          float wSand = clamp(max(max(wHeld * 0.75, wBack), max(wFilm, wFoot)), 0.0, 1.0) * wOut;
          float wOcc = 1.0 - 0.4 * wCrease;`)
        .replace('#include <color_fragment>', `
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.36, 0.23) * (0.85 + 0.3 * wM.r + wRough * 0.4) * (1.0 - 0.3 * wCrease), wSand);
          #include <color_fragment>`)
        .replace('#include <normal_fragment_maps>', `
          vec3 mapN = texture2D(normalMap, wUv).xyz * 2.0 - 1.0;
          vec3 wN2 = texture2D(normalMap, wFine).xyz * 2.0 - 1.0;
          mapN.xy = (mapN.xy * 1.3 + wN2.xy * (0.5 + 0.7 * wNear)) * (1.0 - 0.55 * wSand);
          // Sharpen the lip of each segment and the wrinkles across it.
          float wStep = smoothstep(0.78, 0.9, wF) * (1.0 - smoothstep(0.93, 1.0, wF));
          mapN.y += (wStep * 0.5 - (1.0 - smoothstep(0.0, 0.2, wF)) * 0.25) * wSegK + cos((wPh * 9.0 + wM.g * 4.0 + wN.b * 2.0) * 6.2832) * 0.14 * wWrK;
          normal = normalize(tbn * mapN);`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          float wDeep = mix(1.0, 1.0 - smoothstep(3.0, 10.0, vW.x), step(0.99, vW.z));
          reflectedLight.directDiffuse *= wDeep * mix(1.0, wOcc, 0.6);
          reflectedLight.directSpecular *= wDeep * wOcc;
          reflectedLight.indirectSpecular *= wOcc;`);
    };
    m.customProgramCacheKey = () => 'fp-worm-hide';
    return m;
  }

  /** Concentric rings of hooked teeth in the head frame: lip at z = 0, throat toward +z. */
  function buildTeeth(THREE) {
    const rnd = seeded(5);
    const pos = [];
    const col = [];
    // Slightly stouter teeth in front, finer bristles behind them.
    const rings = [[1.7, 84, 2.6, 1.35], [2.6, 96, 2.9, 1.2], [3.6, 100, 2.9, 1.05], [4.7, 90, 2.8, 1], [6.1, 82, 2.5, 1], [7.6, 70, 2.1, 1], [9.1, 56, 1.6, 1], [10.6, 44, 1.2, 1]];
    for (const [depth, count, size, heft] of rings) {
      const shade = Math.pow(1 - smooth(1, 11, depth), 1.5);
      for (let i = 0; i < count; i++) {
        const a = ((i + rnd()) / count) * TAU;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const z = depth + (rnd() - 0.5) * 0.8;
        const r0 = throatRadius(z) * lobe(a, z) + 0.55;
        const len = size * GIRTH * (0.6 + rnd() * 0.7);
        const inward = len * 0.85;
        const back = len * (0.45 + rnd() * 0.35);
        const skew = (rnd() - 0.5) * 0.8;
        const w = (0.13 + rnd() * 0.1) * GIRTH * heft;
        const at = (r, q, zz) => [c * r - s * q, s * r + c * q, zz];
        // Hooked: straight in at first, then curling back down the throat.
        const sec = (t, k) => {
          const [x, y, zz] = at(r0 - inward * (1 - Math.pow(1 - t, 1.4)), skew * t, z + back * t * t);
          return [[x - s * w * k, y + c * w * k, zz + w * 0.5 * k], [x + s * w * k, y - c * w * k, zz + w * 0.5 * k], [x, y, zz - w * 1.5 * k]];
        };
        const A = sec(0, 1);
        const B = sec(0.4, 0.72);
        const C = sec(0.72, 0.42);
        const tip = sec(1, 0)[0];
        const l = shade * (0.5 + rnd() * 0.7);
        const tri = (p, q, r, k0, k1, k2, e) => {
          pos.push(...p, ...q, ...r);
          const f = e === 0 ? 0.6 : e === 1 ? 1 : 0.8; // each face catches light differently
          for (const k of [k0, k1, k2]) col.push(k * l * f, k * l * f * 0.9, k * l * f * 0.76);
        };
        for (let e = 0; e < 3; e++) {
          const f = (e + 1) % 3;
          tri(A[e], A[f], B[e], 0.15, 0.15, 0.7, e);
          tri(A[f], B[f], B[e], 0.15, 0.7, 0.7, e);
          tri(B[e], B[f], C[e], 0.7, 0.7, 1.05, e);
          tri(B[f], C[f], C[e], 0.7, 1.05, 1.05, e);
          tri(C[e], C[f], tip, 1.05, 1.05, 1.3, e);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }

  /** Tileable streaks for falling sand. */
  function streakTexture(THREE) {
    const SW = 64;
    const SH = 256;
    const data = new Uint8Array(SW * SH * 4);
    const rnd = seeded(3);
    const cols = [];
    for (let x = 0; x < SW; x++) cols.push([1 + Math.floor(rnd() * 4), rnd() * TAU, 5 + Math.floor(rnd() * 9), rnd() * TAU, 0.4 + rnd() * 0.8]);
    for (let y = 0; y < SH; y++) {
      for (let x = 0; x < SW; x++) {
        const q = cols[x & ~1];
        const t = (y / SH) * TAU;
        const v = 0.5 + 0.3 * Math.sin(t * q[0] + q[1]) + 0.2 * Math.sin(t * q[2] + q[3]);
        data.set([255, 255, 255, clamp01(v * q[4] * (0.7 + rnd() * 0.6) - 0.15) * 255], (y * SW + x) * 4);
      }
    }
    const tex = new THREE.DataTexture(data, SW, SH);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  function streamMaterial(THREE, tex) {
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null }, time: { value: 0 }, fade: { value: 0 }, tint: { value: new THREE.Color(0.62, 0.45, 0.29) } }]);
    uniforms.map.value = tex;
    return new THREE.ShaderMaterial({
      uniforms,
      fog: true,
      vertexShader: `
        attribute vec2 info; varying vec2 vUv; varying vec2 vInfo;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv; vInfo = info;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform float time; uniform float fade; uniform vec3 tint;
        varying vec2 vUv; varying vec2 vInfo;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float t = sqrt(max(vUv.y, 0.0) + 0.02);
          float a = texture2D(map, vec2(vUv.x * 0.7 + vInfo.y, t * 1.6 + vInfo.y - time)).a;
          a += texture2D(map, vec2(vUv.x * 1.3 - vInfo.y, t * 1.1 + 0.3 * vInfo.y - time * 0.8)).a * 0.6;
          float edge = smoothstep(0.0, 0.45, 0.5 - abs(vUv.x - 0.5));
          float alpha = clamp(a * 1.5, 0.0, 1.0) * edge * fade * smoothstep(0.0, 0.06, vInfo.x) * (1.0 - 0.6 * vInfo.x);
          gl_FragColor = vec4(tint * (0.8 + 0.3 * a), alpha * 0.75);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  function resources(THREE) {
    if (shared) return shared;
    const T = D.FPAssets.tex.worm;
    const grain = noiseTexture(THREE);
    const tooth = new THREE.MeshStandardMaterial({ color: 0xb8a890, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide });
    const S = D.FPAssets.tex.sand;
    const sand = new THREE.MeshStandardMaterial({ map: S.diff, normalMap: S.nor, color: new THREE.Color(1.6, 1.15, 0.75), roughness: 1 });
    const mound = new THREE.RingGeometry(0.001, 1, 48, 12);
    mound.rotateX(-Math.PI / 2);
    const mp = mound.attributes.position;
    for (let i = 0; i < mp.count; i++) {
      const x = mp.getX(i);
      const z = mp.getZ(i);
      const n = D.FPTerrain.fbm(x * 3 + 5, z * 3 + 2);
      mp.setY(i, Math.pow(Math.max(0, 1 - Math.hypot(x, z)), 1.6) * (0.7 + n * 0.6) - 0.05);
    }
    mound.computeVertexNormals();
    const muv = mound.attributes.uv;
    for (let i = 0; i < muv.count; i++) muv.setXY(i, muv.getX(i) * 6, muv.getY(i) * 3);

    // Streams of sand pour from both flanks and the underside.
    const rnd = seeded(21);
    const streams = [];
    for (let i = 0; i < 16; i++) {
      const drop = 0.35 + rnd() * 0.9;
      streams.push({ d: 1.5 + Math.pow(rnd(), 1.2) * 40, a: i % 2 ? -drop : Math.PI + drop, w: 1.6 + rnd() * 3, seed: rnd() });
    }
    shared = { T, grain, spare: [], tooth, sand, mound, hide: buildHide(), teeth: buildTeeth(THREE), streak: streakTexture(THREE), streams };
    return shared;
  }

  function makeBody(THREE, R) {
    const H = R.hide;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(H.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(H.n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(H.uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(H.col, 3));
    geo.setAttribute('info', new THREE.BufferAttribute(H.info, 4));
    geo.setIndex(H.idx);
    const mesh = new THREE.Mesh(geo, R.spare.pop() || hideMaterial(THREE, R.T, R.grain));
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  const FALL_ROWS = 6;
  function makeStreams(THREE, R) {
    const per = (FALL_ROWS + 1) * 2;
    const n = R.streams.length * per;
    const uv = new Float32Array(n * 2);
    const info = new Float32Array(n * 2);
    const idx = [];
    R.streams.forEach((st, k) => {
      for (let r = 0; r <= FALL_ROWS; r++) {
        const i = k * per + r * 2;
        const t = r / FALL_ROWS;
        uv.set([0, t * t, 1, t * t], i * 2);
        info.set([t, st.seed, t, st.seed], i * 2);
        if (r < FALL_ROWS) idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('info', new THREE.BufferAttribute(info, 2));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, streamMaterial(THREE, R.streak));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  // The body behind the stiff head, as (forward, up) offsets from the worm's position.
  const NECK = [-12, 20.5];
  const SPINE = [[-24, 22.3], [-34, 20], [-42, 14], [-47.5, 5.5], [-51.5, -5], [-56.5, -18], [-64, -32], [-74, -46]];
  const PIVOT = 49.5; // how far behind the worm's position the body leaves the sand
  const HOLE = 70; // distance along the spine to just below ground
  const SAMPLES = 100; // one frame per meter

  // Frame layout: origin, across, up, tailward (12 floats).
  const FR = new Float64Array(12);
  function frameAt(fr, d) {
    const q = Math.max(0, Math.min(SAMPLES - 1.001, d));
    const i = Math.floor(q) * 12;
    const t = q - Math.floor(q);
    for (let e = 0; e < 12; e++) FR[e] = fr[i + e] + (fr[i + 12 + e] - fr[i + e]) * t;
    return FR;
  }
  /** A point on the hide at frame f, angle a and radius r, in model units. */
  const onHide = (f, a, r, out) => out.set(
    f[0] + (f[3] * Math.cos(a) + f[6] * Math.sin(a)) * r,
    f[1] + (f[4] * Math.cos(a) + f[7] * Math.sin(a)) * r,
    f[2] + (f[5] * Math.cos(a) + f[8] * Math.sin(a)) * r);

  function placeHide(v, H) {
    const geo = v.tube.geometry;
    const pos = geo.attributes.position.array;
    const nor = geo.attributes.normal.array;
    for (let j = 0; j < H.rows.length; j++) {
      const d = Math.max(0, H.rows[j].d);
      const [px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz] = frameAt(v.frames, d);
      for (let i = j * W * 3, e = i + W * 3; i < e; i += 3) {
        const a = H.P[i], b = H.P[i + 1], c = H.P[i + 2] - d;
        pos[i] = px + ax * a + bx * b + cx * c;
        pos[i + 1] = py + ay * a + by * b + cy * c;
        pos[i + 2] = pz + az * a + bz * b + cz * c;
        const m = H.N[i], n = H.N[i + 1], q = H.N[i + 2];
        nor[i] = ax * m + bx * n + cx * q;
        nor[i + 1] = ay * m + by * n + cy * q;
        nor[i + 2] = az * m + bz * n + cz * q;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
  }

  function placeStreams(v, R, terrain) {
    const attr = v.falls.geometry.attributes.position;
    const out = attr.array;
    const p = v.tmp;
    const q = v.tmp2;
    let w = 0;
    for (const st of R.streams) {
      const f = frameAt(v.frames, st.d);
      onHide(f, st.a, RADIUS * 0.97, p);
      onHide(f, st.a, RADIUS * 0.97 + 1.8, q);
      const o0 = v.body.position;
      const ground = (terrain.heightAt(o0.x + p.x * SCALE, o0.z + p.z * SCALE) - o0.y) / SCALE;
      const drop = Math.max(0, p.y - ground + 1);
      const ang = Math.atan2(f[11], f[9]) + (st.seed - 0.5) * 2.6;
      const sx = Math.cos(ang);
      const sz = Math.sin(ang);
      for (let r = 0; r <= FALL_ROWS; r++) {
        const t = r / FALL_ROWS;
        const half = st.w * (0.25 + t * 0.6);
        // Falling sand clears the hide and trails a moving worm.
        const o = Math.sqrt(t);
        const x = p.x + (q.x - p.x) * o - (v.last.vx * 0.6 * t) / SCALE;
        const y = p.y - drop * t * t;
        const z = p.z + (q.z - p.z) * o - (v.last.vz * 0.6 * t) / SCALE;
        out[w++] = x - sx * half;
        out[w++] = y;
        out[w++] = z - sz * half;
        out[w++] = x + sx * half;
        out[w++] = y;
        out[w++] = z + sz * half;
      }
    }
    attr.needsUpdate = true;
    const u = v.falls.material.uniforms;
    u.time.value = v.t * 1.1;
    u.fade.value = smooth(0.2, 0.7, v.rise) * (1 - 0.5 * smooth(2.5, 6, v.age));
  }

  D.FPWorm = {
    create(THREE, scene) {
      const R = resources(THREE);
      const group = new THREE.Group();
      const body = new THREE.Group();
      const tube = makeBody(THREE, R);
      const head = new THREE.Mesh(R.teeth, R.tooth);
      head.frustumCulled = false;
      head.receiveShadow = true;
      const falls = makeStreams(THREE, R);
      body.add(tube, head, falls);
      body.scale.setScalar(SCALE);
      body.visible = false;
      const mound = new THREE.Mesh(R.mound, R.sand);
      const heap = new THREE.Mesh(R.mound, R.sand);
      for (const m of [mound, heap]) m.receiveShadow = m.castShadow = true;
      heap.visible = false;
      group.add(body, mound, heap);
      scene.add(group);
      const ctrl = [NECK, NECK, NECK, ...SPINE].map(() => new THREE.Vector3());
      const curve = new THREE.CatmullRomCurve3(ctrl);
      curve.arcLengthDivisions = 240;
      return {
        group, body, tube, head, falls, mound, heap, ctrl, curve, frames: new Float64Array(SAMPLES * 12),
        tmp: new THREE.Vector3(), tmp2: new THREE.Vector3(), m4: new THREE.Matrix4(),
        heading: 0, rise: 0, age: 0, t: Math.random() * 10, dust: 0, grit: 0, last: null, breached: false,
      };
    },

    dispose(v) {
      v.tube.geometry.dispose();
      // Kept for the next worm, so the hide's program is not compiled again.
      if (shared.spare.length < 2) shared.spare.push(v.tube.material);
      else v.tube.material.dispose();
      v.falls.geometry.dispose();
      v.falls.material.dispose();
    },

    update(THREE, v, w, dt, terrain, fx) {
      const F = D.FPFrame;
      const R = resources(THREE);
      // Glide between simulation ticks and turn only on sustained travel.
      const tx = F.toWorldX(w.x);
      const tz = F.toWorldZ(w.y);
      if (!v.last) v.last = { x: tx, z: tz, vx: 0, vz: 0 };
      const L = v.last;
      const k = 1 - Math.exp(-dt * 10);
      const x = L.x + (tx - L.x) * k;
      const z = L.z + (tz - L.z) * k;
      if (dt > 0) {
        const a = 1 - Math.exp(-dt * 3);
        L.vx += ((x - L.x) / dt - L.vx) * a;
        L.vz += ((z - L.z) / dt - L.vz) * a;
      }
      L.x = x;
      L.z = z;
      const gy = terrain.heightAt(x, z);
      v.t += dt;
      if (Math.hypot(L.vx, L.vz) > 4) v.heading = F.turnToward(v.heading, F.facingFromDir(L.vx, L.vz), dt * 1.2);

      const surfaced = w.phase === 'surface';
      if (surfaced) {
        v.age += dt;
        v.rise = 1 - Math.pow(1 - clamp01(v.age / 1.5), 2);
      } else {
        v.rise = Math.max(0, v.rise - dt / 0.75);
      }
      const lift = v.rise;

      // The body slides out along its own spine. The hole starts near where the ground heaved.
      const shift = (1 - lift) * 40;
      const hd = F.dir(v.heading);
      const rear = (PIVOT - shift) * SCALE;
      const bx = x - hd.x * rear;
      const bz = z - hd.z * rear;
      const by = terrain.heightAt(bx, bz);
      if (surfaced && !v.breached) {
        v.breached = true;
        fx.sandBurst(bx, by, bz, 1.8);
      }

      // Churned sand around the hole and beneath the maw.
      const rumble = w.phase === 'rumble' ? Math.min(1, w.phaseT / 2) : w.phase === 'dive' ? Math.max(0, 1 - w.phaseT / 0.8) : 1;
      const shake = Math.sin(v.t * 23) * 0.15;
      const settle = smooth(0, 0.25, v.age);
      const back = rear * settle;
      const mx = x - hd.x * back;
      const mz = z - hd.z * back;
      v.mound.position.set(mx, terrain.heightAt(mx, mz) - 0.3, mz);
      const ms = w.phase === 'dive' ? 36 : 11 + rumble * 3 + lift * 22;
      v.mound.scale.set(ms, (w.phase === 'dive' ? 6 * rumble + lift * 6 : 2 + rumble * 3 + lift * 7) + shake, ms);
      v.mound.rotation.y = v.t * 0.3;
      v.heap.visible = lift > 0.05;
      v.heap.position.set(x, gy - 0.3, z);
      v.heap.scale.set(6 + lift * 11, lift * 3.2 - 0.4 + shake, 6 + lift * 11);
      v.heap.rotation.y = -v.t * 0.4;

      v.body.visible = lift > 0.01;
      if (v.body.visible) {
        const fwd = new THREE.Vector3(hd.x, 0, hd.z);
        // Right-hand side (forward × up): heading 0 gives forward (1, 0, 0) and right (0, 0, 1).
        const right = new THREE.Vector3(-hd.z, 0, hd.x);
        const UP = new THREE.Vector3(0, 1, 0);
        // The body is built in model units around the worm's position.
        v.body.position.set(x, gy, z);
        const floor = (by - gy) / SCALE;
        const put = (out, f, h, i) => {
          const q = 1 - i / (SPINE.length + 1);
          const sway = Math.sin(v.t * 0.8 - i * 0.4) * 1.6 * q;
          const bob = Math.sin(v.t * 0.7 - i * 0.3) * 1.2 * q;
          return out.set(fwd.x * (f + shift), floor * clamp01(i / 4) + h + bob, fwd.z * (f + shift)).addScaledVector(right, sway);
        };
        // The maw leans down toward its prey.
        const pitch = -0.28 + Math.sin(v.t * 0.9) * 0.05;
        const yaw = Math.sin(v.t * 0.6) * 0.08;
        const look = fwd.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(right, yaw);
        look.y = Math.sin(pitch);
        look.normalize();
        const tail = look.clone().negate();
        const neck = put(v.ctrl[1], NECK[0], NECK[1], 1);
        v.ctrl[0].copy(neck).addScaledVector(look, RIGID);
        // Continue along the head axis briefly so the spine leaves the neck without a kink.
        v.ctrl[2].copy(neck).addScaledVector(tail, 5);
        SPINE.forEach(([f, h], i) => put(v.ctrl[i + 3], f, h, i + 3));
        v.curve.updateArcLengths();
        const total = v.curve.getLength();
        const joint = v.curve.getLengths()[v.curve.arcLengthDivisions / (v.ctrl.length - 1)];
        const slide = (1 - lift) * HOLE;

        const P = new THREE.Vector3();
        const T = new THREE.Vector3();
        const A = new THREE.Vector3();
        const B = new THREE.Vector3();
        const frame = (dist) => {
          P.copy(neck).addScaledVector(tail, dist - RIGID);
          T.copy(tail);
          if (dist > RIGID) {
            const s = joint + dist - RIGID;
            const u = Math.min(1, s / total);
            v.curve.getPointAt(u, P);
            v.curve.getTangentAt(u, T);
            P.addScaledVector(T, Math.max(0, s - total));
            T.lerp(tail, 1 - smooth(0, 5, dist - RIGID)).normalize();
          }
          // across × up = tailward, matching the unrolled hide.
          A.crossVectors(UP, T).normalize();
          B.crossVectors(T, A);
        };
        for (let i = 0; i < SAMPLES; i++) {
          frame(slide + i);
          v.frames.set([P.x, P.y, P.z, A.x, A.y, A.z, B.x, B.y, B.z, T.x, T.y, T.z], i * 12);
        }
        placeHide(v, R.hide);
        v.tube.material.userData.U.uWorm.value.set(floor, 1 - smooth(1.5, 5, v.age), v.t);
        placeStreams(v, R, terrain);
        const dc = fx.dustColor;
        if (dc) v.falls.material.uniforms.tint.value.setRGB(dc[0] * 0.95, dc[1] * 0.95, dc[2] * 0.95);
        frame(slide + 5);
        v.head.position.copy(P).addScaledVector(T, -5);
        v.head.quaternion.setFromRotationMatrix(v.m4.makeBasis(A, B, T));
      }

      // Dust kicked up around the worm.
      v.dust -= dt;
      if (v.dust <= 0) {
        v.dust = surfaced ? 0.03 : 0.06;
        const strength = surfaced ? 0.75 : 0.4 + rumble * 0.5;
        for (let i = 0; i < (surfaced ? 1 : 2); i++) {
          const a = Math.random() * TAU;
          const front = surfaced && Math.random() < 0.4;
          const r = front ? 6 + Math.random() * 9 : 10 + (v.breached ? 10 : 0) + Math.random() * 10;
          const px = (front ? x : mx) + Math.cos(a) * r;
          const pz = (front ? z : mz) + Math.sin(a) * r;
          fx.sandPlume(px, terrain.heightAt(px, pz), pz, Math.cos(a), Math.sin(a), front ? 0.5 : strength);
        }
      }
      // Loose grit sheds from the hide, heaviest just after breaching.
      if (surfaced && lift > 0.3 && dt > 0) {
        v.grit -= dt;
        while (v.grit <= 0) {
          v.grit += 0.04;
          const st = R.streams[Math.floor(Math.random() * R.streams.length)];
          const f = frameAt(v.frames, st.d);
          const p = onHide(f, st.a, RADIUS, v.tmp);
          fx.sandFall(x + p.x * SCALE, gy + p.y * SCALE, z + p.z * SCALE, L.vx * 0.8 + (p.x - f[0]) * 0.25, L.vz * 0.8 + (p.z - f[2]) * 0.25, 1 - 0.6 * smooth(2, 6, v.age));
        }
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
