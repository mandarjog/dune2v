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
  function* buildHide() {
    const rows = profile();
    const n = rows.length * W;
    const P = new Float32Array(n * 3);
    const H = new Float32Array(n);
    const info = new Float32Array(n * 4); // distance from the lip, segment phase, inside, relief
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j];
      if (j % 8 === 7) yield;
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
    }

    const N = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const idx = [];
    let vlen = 0;
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j];
      if (j % 8 === 7) yield;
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
    }
    return { rows, n, P, N, uv, col, info, idx };
  }

  /** Tileable fractal noise in four independent channels. */
  function* noiseTexture(THREE) {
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
        yield;
      }
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < acc.length; i++) { const q = acc[i]; lo = Math.min(lo, q); hi = Math.max(hi, q); }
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
  function* buildTeeth(THREE) {
    const rnd = seeded(5);
    const pos = [];
    const col = [];
    // Slightly stouter teeth in front, finer bristles behind them.
    const rings = [[1.7, 84, 2.6, 1.35], [2.6, 96, 2.9, 1.2], [3.6, 100, 2.9, 1.05], [4.7, 90, 2.8, 1], [6.1, 82, 2.5, 1], [7.6, 70, 2.1, 1], [9.1, 56, 1.6, 1], [10.6, 44, 1.2, 1]];
    for (const [depth, count, size, heft] of rings) {
      yield;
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

  /** Tileable relief of loose, slumped sand: slope in RG, height in B, breakup in A. */
  function reliefTexture(THREE, grain) {
    const S = 256;
    const src = grain.image.data;
    const h = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) {
      const a = src[i * 4] / 255, b = src[i * 4 + 1] / 255;
      // Soft billows with creased hollows between them.
      h[i] = a * 0.55 + Math.abs(b - 0.5) * 1.3;
    }
    const data = new Uint8Array(S * S * 4);
    const at = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        data[i] = clamp01(0.5 - (at(x + 1, y) - at(x - 1, y)) * 9) * 255;
        data[i + 1] = clamp01(0.5 - (at(x, y + 1) - at(x, y - 1)) * 9) * 255;
        data[i + 2] = clamp01(h[y * S + x]) * 255;
        data[i + 3] = src[i + 3];
      }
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
   * The terrain's own material, so heaped sand matches the ground in every mood and
   * weather. Where the sand is heaped, wind ripples give way to churned, sliding sand.
   */
  function heapMaterial(THREE, R, ground) {
    const U = { tHeap: { value: R.relief }, uHeap: { value: new THREE.Vector4() }, uHeapC: { value: new THREE.Vector2() } }; // forward xz, flow time, flow; center xz
    if (!ground) return new THREE.MeshStandardMaterial({ map: D.FPAssets.tex.sand.diff, color: new THREE.Color(1.3, 1.1, 0.9), roughness: 1 });
    const m = new THREE.MeshStandardMaterial({ roughness: ground.roughness, metalness: ground.metalness, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    m.userData.U = U;
    m.onBeforeCompile = (sh, r) => {
      ground.onBeforeCompile(sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 heap; varying vec4 vHeap;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeap = heap;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tHeap; uniform vec4 uHeap; uniform vec2 uHeapC; varying vec4 vHeap;')
        // Heaped sand stays sand however steep it lies.
        .replace('float slope = 1.0 - vWNrm.y;', 'float slope = (1.0 - vWNrm.y) * (1.0 - vHeap.x);')
        .replace('diffuseColor.rgb *= col;', `
          if (vHeap.x > 0.002) {
            vec2 hF = uHeap.xy, hR = vec2(-hF.y, hF.x);
            vec2 hD = wp - uHeapC;
            vec2 hL = vec2(dot(hD, hF), dot(hD, hR));
            float hLen = max(length(hL), 0.5);
            vec2 hOut = hL / hLen;
            // Sand slides outward in two overlapping phases.
            float hPh = fract(uHeap.z), hPh2 = fract(uHeap.z + 0.5);
            float hMix = abs(hPh * 2.0 - 1.0);
            vec2 hPush = hOut * uHeap.w * vHeap.z;
            vec2 hUv = hL / 26.0;
            vec4 hA = mix(texture2D(tHeap, hUv - hPush * (hPh - 0.5)), texture2D(tHeap, hUv + 0.37 - hPush * (hPh2 - 0.5)), hMix);
            vec2 hUv2 = hL / 9.0 + 0.19;
            vec4 hB = mix(texture2D(tHeap, hUv2 - hPush * 2.2 * (hPh - 0.5)), texture2D(tHeap, hUv2 + 0.61 - hPush * 2.2 * (hPh2 - 0.5)), hMix);
            // Runnels down the slope, sampled around the hole without a seam.
            vec2 hRing = hOut * 3.5 + vec2(hLen, hLen * 0.7) * 0.012;
            float hRun = texture2D(tHeap, hRing - vec2(uHeap.z * 0.08)).a;
            float hK = smoothstep(0.0, 1.0, vHeap.x + (hA.a - 0.5) * 0.5 * (1.0 - abs(vHeap.x * 2.0 - 1.0)));
            vec3 hAvg = textureLod(tSand, uvS, 7.0).rgb * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro);
            vec3 hSp = vec3(0.55, 0.13, 0.03) * (0.45 + sl * 1.4);
            hAvg = mix(hAvg, hSp, wSp * 0.7) * mix(0.86, 1.08, vLayers.w);
            float hGrit = dot(texture2D(tGrain, hL / 7.0).rgb, vec3(0.333)) / 0.213;
            float hTone = 0.98 + (hA.b - 0.45) * 0.2 + (hB.b - 0.45) * 0.14 + (hRun - 0.5) * 0.16 * vHeap.z;
            hTone *= mix(1.0, clamp(hGrit, 0.7, 1.3), 0.45);
            hTone *= mix(1.0, clamp(grain, 0.6, 1.4), 0.5 * near);
            vec3 hCol = hAvg * hTone;
            if (uWet.x > 0.0) hCol = wetAlbedo(hCol, 0.66, uWet.x * 0.92);
            col = mix(col, hCol, hK * 0.92);
            vec2 hS = (hA.rg * 2.0 - 1.0) * 0.3 + (hB.rg * 2.0 - 1.0) * 0.28 + tn(nGrain, hL / 7.0).xy * 0.35 + vec2(-hOut.y, hOut.x) * (hRun - 0.5) * 0.4 * vHeap.z;
            vec2 hW = hF * hS.x + hR * hS.y;
            gNrm = normalize(mix(gNrm, vec3(hW + tn(nGrain, uvF).xy * 0.6 * near, 1.0), hK));
            #ifdef RELIEF
            gDirect = mix(gDirect, 1.0, hK); gAmb = mix(gAmb, 1.0, hK); gSheen *= 1.0 - hK;
            #endif
          }
          col *= 1.0 - vHeap.y;
          diffuseColor.rgb *= col;`);
    };
    m.customProgramCacheKey = () => 'fp-worm-heap';
    return m;
  }

  // The heap grid in meters from the hole: along the heading and across it.
  const HF0 = -60, HF1 = 102, HS = 60, HSTEP = 3;
  const HNF = Math.round((HF1 - HF0) / HSTEP) + 1, HNS = Math.round((2 * HS) / HSTEP) + 1;
  const CORE = 15.5; // radius of the body where it leaves the sand

  /** Static shape of the displaced sand around a fully risen worm. */
  function buildHeap() {
    const n = HNF * HNS;
    const N = D.FPTerrain.noise;
    const f = new Float32Array(n), s = new Float32Array(n);
    const collar = new Float32Array(n), dome = new Float32Array(n), drift = new Float32Array(n);
    const core = new Float32Array(n), occ = new Float32Array(n), edge = new Float32Array(n);
    const idx = [];
    for (let j = 0; j < HNF; j++) {
      for (let i = 0; i < HNS; i++) {
        const k = j * HNS + i;
        const a = (f[k] = HF0 + j * HSTEP), b = (s[k] = -HS + i * HSTEP);
        const ang = Math.atan2(b, a), ca = Math.cos(ang), sa = Math.sin(ang);
        const r = Math.hypot(a * 0.92, b);
        // An uneven outline with lobes of slumped sand.
        const wob = (N(ca * 1.3 + 7, sa * 1.3 + 3) - 0.5) * 0.7 + (N(ca * 3.4 + 1, sa * 3.4 + 9) - 0.5) * 0.35;
        const lump = N(a / 14 + 4, b / 14 + 8) - 0.5 + (N(a / 8 + 2, b / 8 + 1) - 0.5) * 0.4;
        const reach = 30 * (1 + wob * 0.8) + 8 * Math.max(0, -ca);
        const t = clamp01((r - CORE + 1) / reach);
        // Steep against the hide, easing out into the plain.
        const prof = Math.pow(1 - t, 1.8);
        const tall = 8 * (1 + wob * 0.6) * (1 + 0.1 * ca);
        collar[k] = Math.max(0, tall * prof + lump * 2.2 * prof * (0.4 + t * 1.5));
        core[k] = 1 - smooth(CORE - 9, CORE - 1, r);
        occ[k] = 0.22 * (1 - smooth(CORE - 1, CORE + 9, r));
        const q = clamp01(Math.hypot(a, b) / (46 * (1 + wob * 0.6)));
        dome[k] = Math.pow(1 - q * q, 2.2) * 5 + lump * 1.6 * (1 - q);
        // Sand that has poured off the belly gathers in a low drift beneath it.
        const da = (a - 40) / 34, db = b / (24 * (1 + (N(a / 14, 3.3) - 0.5) * 0.6));
        const dq = clamp01(1 - (da * da + db * db));
        drift[k] = Math.max(0, dq * dq * 0.9 + lump * 0.3 * dq);
        edge[k] = smooth(0, 9, Math.min(a - HF0, HF1 - a, HS - Math.abs(b)));
        // With forward +x and across +z, this winding faces up.
        if (j < HNF - 1 && i < HNS - 1) idx.push(k, k + 1, k + HNS, k + 1, k + HNS + 1, k + HNS);
      }
    }
    return { n, f, s, collar, dome, drift, core, occ, edge, idx };
  }

  /** Exact heights, normals and layers of the rendered ground. */
  function groundReader(terrain) {
    const geo = terrain.mesh && terrain.mesh.geometry;
    if (!geo || !geo.parameters || !geo.attributes.layers || !geo.attributes.normal) return null;
    const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1;
    const cell = geo.parameters.width / (nx - 1);
    const P = geo.attributes.position.array, Nn = geo.attributes.normal.array, L = geo.attributes.layers.array;
    return (x, z, o, k) => {
      const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(ny - 1.001, z / cell));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = j * nx + i;
      let ka, kb, kc, wa, wb, wc;
      if (u + v <= 1) (ka = a), (kb = a + 1), (kc = a + nx), (wb = u), (wc = v), (wa = 1 - u - v);
      else (ka = a + nx + 1), (kb = a + nx), (kc = a + 1), (wb = 1 - u), (wc = 1 - v), (wa = u + v - 1);
      o.y[k] = P[ka * 3 + 1] * wa + P[kb * 3 + 1] * wb + P[kc * 3 + 1] * wc;
      o.gx[k] = Nn[ka * 3] * wa + Nn[kb * 3] * wb + Nn[kc * 3] * wc;
      o.gz[k] = Nn[ka * 3 + 2] * wa + Nn[kb * 3 + 2] * wb + Nn[kc * 3 + 2] * wc;
      for (let e = 0; e < 4; e++) o.lay[k * 4 + e] = L[ka * 4 + e] * wa + L[kb * 4 + e] * wb + L[kc * 4 + e] * wc;
    };
  }

  function makeHeap(THREE, R) {
    const H = R.heap;
    const geo = new THREE.BufferGeometry();
    const dyn = (name, size) => {
      const at = new THREE.BufferAttribute(new Float32Array(H.n * size), size).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, at);
      return at.array;
    };
    const st = { pos: dyn('position', 3), nor: dyn('normal', 3), lay: dyn('layers', 4), info: dyn('heap', 4), y: new Float32Array(H.n), gx: new Float32Array(H.n), gz: new Float32Array(H.n), h: new Float32Array(H.n), soft: new Float32Array(H.n), key: [NaN, NaN, NaN, NaN], terrain: null, read: null };
    geo.setIndex(H.idx);
    const mesh = new THREE.Mesh(geo, R.plain);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.userData.st = st;
    return mesh;
  }

  /**
   * Lay the heap over the ground around (cx, cz). `swell` raises the dome of a rumble,
   * `up` the collar around the risen body, `spread` scales the whole patch.
   */
  function placeHeap(THREE, v, R, terrain, cx, cz, hd, spread, swell, up, push, dt) {
    const H = R.heap, mesh = v.mound, o = mesh.userData.st;
    if (o.terrain !== terrain) {
      o.terrain = terrain;
      o.read = groundReader(terrain);
      o.key[0] = NaN;
      // The terrain's shader is the same on every map, so a pooled material serves on.
      if (o.read && !mesh.material.userData.U) mesh.material = heapMaterial(THREE, R, terrain.mesh.material);
      else if (!o.read && mesh.material.userData.U) (mesh.material.dispose(), (mesh.material = R.plain));
    }
    const K = o.key;
    const moved = !(Math.abs(K[0] - cx) + Math.abs(K[1] - cz) < 0.02 && Math.abs(K[2] - v.heading) < 1e-4 && Math.abs(K[3] - spread) < 1e-3);
    const fx = hd.x, fz = hd.z;
    if (moved) {
      K[0] = cx; K[1] = cz; K[2] = v.heading; K[3] = spread;
      for (let k = 0; k < H.n; k++) {
        const a = H.f[k] * spread, b = H.s[k] * spread;
        const x = (o.pos[k * 3] = cx + fx * a - fz * b), z = (o.pos[k * 3 + 2] = cz + fz * a + fx * b);
        if (o.read) o.read(x, z, o, k);
        else (o.y[k] = terrain.heightAt(x, z)), (o.gx[k] = o.gz[k] = 0);
        // Loose sand thins out over stone and never climbs a cliff.
        const hard = Math.max(smooth(0.35, 0.8, o.lay[k * 4]) * 0.75, smooth(0.05, 0.4, o.lay[k * 4 + 1]));
        o.soft[k] = 1 - hard * smooth(CORE, CORE + 14, Math.hypot(H.f[k], H.s[k]));
        o.lay[k * 4] = o.lay[k * 4 + 1] = 0;
      }
      mesh.geometry.attributes.layers.needsUpdate = true;
    }
    const open = smooth(0.15, 0.6, up); // keep the emerging maw clear
    const heave = v.t * 1.3;
    for (let k = 0; k < H.n; k++) {
      const a = H.f[k];
      let c = H.collar[k] * up * (1 - H.core[k] * (1 - open) * 0.85);
      if (c > 0.05) {
        // A moving worm shoves sand up ahead of its foot; the heap breathes slowly.
        c *= 1 + push * 0.45 * clamp01(a / 25) + 0.06 * Math.sin(heave + a * 0.21 + H.s[k] * 0.17);
      }
      const d = H.drift[k] * up;
      const h = (o.h[k] = Math.max(0, Math.max(c, H.dome[k] * swell) + d * 0.8 + Math.min(c, d) * 0.3) * H.edge[k] * o.soft[k]);
      // The rim dips just under the ground where both look the same.
      o.pos[k * 3 + 1] = o.y[k] + h + 0.04 - 0.3 * (1 - smooth(0, 0.12, h));
      const i4 = k * 4;
      o.info[i4] = smooth(0.08, 1.0, h);
      o.info[i4 + 1] = H.occ[k] * up;
      o.info[i4 + 2] = smooth(0.5, 3, h);
    }
    const inv = 1 / (2 * HSTEP * spread);
    for (let j = 0; j < HNF; j++) {
      for (let i = 0; i < HNS; i++) {
        const k = j * HNS + i;
        const ga = i > 0 && i < HNS - 1 && j > 0 && j < HNF - 1 ? (o.h[k + HNS] - o.h[k - HNS]) * inv : 0;
        const gb = i > 0 && i < HNS - 1 ? (o.h[k + 1] - o.h[k - 1]) * inv : 0;
        const nx = o.gx[k] - (fx * ga - fz * gb), nz = o.gz[k] - (fz * ga + fx * gb);
        const l = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        o.nor[k * 3] = nx * l; o.nor[k * 3 + 1] = l; o.nor[k * 3 + 2] = nz * l;
      }
    }
    const A = mesh.geometry.attributes;
    A.position.needsUpdate = A.normal.needsUpdate = A.heap.needsUpdate = true;
    const U = mesh.material.userData.U;
    if (U) {
      v.flow = (v.flow + dt * (0.35 + 0.5 * (1 - up) + push * 0.5)) % 1000;
      U.uHeap.value.set(fx, fz, v.flow, 0.12);
      U.uHeapC.value.set(cx, cz);
    }
  }

  function streamMaterial(THREE, tex) {
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      map: { value: null }, time: { value: 0 }, fade: { value: 0 }, tint: { value: new THREE.Color(0.62, 0.45, 0.29) },
      sunDir: { value: new THREE.Vector3(0.5, 0.6, 0.6).normalize() }, sunCol: { value: new THREE.Vector3(0.6, 0.5, 0.4) }, ambCol: { value: new THREE.Vector3(0.55, 0.58, 0.62) },
    }]);
    uniforms.map.value = tex;
    return new THREE.ShaderMaterial({
      uniforms,
      fog: true,
      vertexShader: `
        attribute vec4 side; attribute vec4 info; attribute vec2 outward;
        varying vec4 vUv; varying vec4 vInfo; varying vec3 vLit;
        uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 ambCol;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
          vec3 toEye = cameraPosition - wp;
          vec2 e = normalize(toEye.xz + vec2(1e-4, 0.0));
          vec2 ax = vec2(-e.y, e.x);
          float sc = length(modelMatrix[0].xyz);
          float seen = 1.0;
          if (info.y == 0.0 && info.z == 0.0) {
            // Loose falls under the belly turn to face the eye.
            wp.xz += ax * side.x * side.y * sc;
          } else {
            // Sheets that follow the hide thin out when seen edge-on.
            seen = smoothstep(0.25, 0.6, abs(dot(info.yz, ax)));
          }
          vUv = vec4(side.x, side.z, side.x * side.y, side.w);
          vInfo = info;
          vInfo.w *= seen;
          // Light wraps around the falling mass; sand under the belly sits in its shade.
          vec3 n = normalize(vec3(outward.x + ax.x * side.x * 0.8, 0.35, outward.y + ax.y * side.x * 0.8));
          float diff = smoothstep(-0.6, 0.9, dot(n, sunDir));
          float ahead = pow(max(dot(-normalize(toEye), sunDir), 0.0), 4.0);
          vec3 amb = mix(ambCol, vec3(dot(ambCol, vec3(0.333))), 0.6);
          vLit = amb * mix(0.75, 0.95, side.w) + sunCol * (diff * mix(0.55, 1.05, side.w) + ahead * 0.4);
          vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
          vInfo.w *= smoothstep(4.0, 22.0, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform float time; uniform float fade; uniform vec3 tint;
        varying vec4 vUv; varying vec4 vInfo; varying vec3 vLit;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          float x = vUv.x, fall = vUv.y, m = vUv.z, t = vUv.w, seed = vInfo.x;
          // Everything is laid out in time of fall, so it stretches as it speeds up.
          float q = fall - time;
          float surge = texture2D(map, vec2(seed * 3.1, q * 0.2 + seed)).r;
          float sway = (texture2D(map, vec2(seed * 1.7 + 0.3, q * 0.25)).g - 0.5) * 0.6 * t;
          float xs = x + sway;
          vec4 n1 = texture2D(map, vec2(m / 12.0 + seed * 5.3, q * 0.6 + seed * 2.9));
          // Clumps and grains drawn out a little by their speed.
          vec4 n2 = texture2D(map, vec2(m / 4.0 + seed * 1.3, q * 1.0 + seed * 4.1));
          float speck = texture2D(map, vec2(m / 1.6 + seed, q * 2.0 + seed * 3.3)).a;
          float chan = texture2D(map, vec2(x * 0.25 + seed * 7.7, q * 0.2)).b;
          float body = 1.0 - abs(xs);
          float ragged = body + (n1.r - 0.5) * 1.0 + (n2.g - 0.5) * 0.6;
          float amount = vInfo.w * fade * (0.3 + 1.2 * smoothstep(0.3, 0.75, surge));
          float fill = chan * 0.4 + n1.b * 0.45 + n2.r * 0.4 + speck * 0.1;
          float dense = smoothstep(0.15, 0.75, ragged) * smoothstep(0.82 - amount * 0.5, 1.12 - amount * 0.45, fill);
          dense *= (1.0 - 0.6 * smoothstep(0.3, 1.0, t)) * (0.65 + 0.7 * speck);
          // A veil of dust spreads around the core and gathers toward the ground.
          float veil = smoothstep(-0.1, 0.8, ragged) * (0.3 + 1.0 * n1.a) * mix(0.15, 0.55, smoothstep(0.25, 0.9, t)) * min(amount, 1.2);
          float rim = 1.0 - smoothstep(0.65, 1.0, abs(x));
          float top = smoothstep(0.12, 0.42, t + (n1.g - 0.5) * 0.2 + (n2.b - 0.5) * 0.12) * smoothstep(0.0, 0.08, t);
          float ends = top * (1.0 - smoothstep(0.7, 1.0, t + (n1.a - 0.5) * 0.2)) * (1.0 - smoothstep(0.93, 1.0, t));
          float alpha = clamp(dense * 0.85 + veil * 0.6, 0.0, 0.88) * rim * ends * smoothstep(0.0, 0.25, vInfo.w);
          if (alpha < 0.004) discard;
          // Clumps catch the light unevenly; the core is denser and a little darker.
          float shade = 0.9 + (n2.a - 0.5) * 0.5 + (n1.g - 0.5) * 0.35 + (speck - 0.5) * 0.35;
          vec3 c = tint * mix(vec3(0.94, 0.92, 0.9), vec3(0.88, 0.79, 0.7), clamp(dense, 0.0, 1.0)) * vLit * shade;
          gl_FragColor = vec4(c, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
  }

  let building = null;
  /** Build the shared resources; with a budget in ms, stop partway and return null. */
  function resources(THREE, budget) {
    if (shared) return shared;
    if (!building) building = build(THREE);
    const t0 = budget ? performance.now() : 0;
    while (!building.next().done) if (budget && performance.now() - t0 > budget) return null;
    building = null;
    return shared;
  }

  function* build(THREE) {
    const T = D.FPAssets.tex.worm;
    const grain = yield* noiseTexture(THREE);
    const tooth = new THREE.MeshStandardMaterial({ color: 0xb8a890, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide });

    // Sheets of sand pour off both flanks and the lower rim of the maw; loose falls hang under the belly.
    const rnd = seeded(21);
    const streams = [];
    for (let i = 0; i < 10; i++) {
      const drop = 0.6 + rnd() * 0.5;
      const heavy = i % 3 === 0;
      streams.push({ d: 6 + ((i + rnd() * 0.7) / 10) * 30, a: i % 2 ? -drop : Math.PI + drop, w: (heavy ? 5 : 3.4) + rnd() * 1.5, k: heavy ? 1.1 : 0.7 + rnd() * 0.3, seed: rnd(), out: 0.6 + rnd() * 0.8, cols: 4, kind: 'flank' });
    }
    for (let i = 0; i < 3; i++) {
      streams.push({ d: 1.2, a: -Math.PI / 2 + (i - 1) * 0.62 + (rnd() - 0.5) * 0.15, w: 3.2 + rnd() * 1.2, k: 1 + rnd() * 0.2, seed: rnd(), out: 0.5, cols: 4, kind: 'lip' });
    }
    for (let i = 0; i < 4; i++) {
      streams.push({ d: 6 + i * 8 + rnd() * 3, a: -Math.PI / 2 + (rnd() - 0.5) * 0.7, w: 3.5 + rnd() * 1.5, k: 0.6 + rnd() * 0.2, seed: rnd(), out: 0, cols: 1, kind: 'free' });
    }
    const hide = yield* buildHide(), teeth = yield* buildTeeth(THREE);
    yield;
    const relief = reliefTexture(THREE, grain);
    yield;
    shared = { T, grain, spare: [], kits: [], tooth, hide, teeth, relief, heap: buildHeap(), streams };
    shared.plain = heapMaterial(THREE, shared, null);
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

  const FALL_ROWS = 8;
  function makeStreams(THREE, R) {
    let n = 0;
    const idx = [];
    for (const st of R.streams) {
      const W1 = st.cols + 1;
      for (let r = 0; r < FALL_ROWS; r++) {
        for (let c = 0; c < st.cols; c++) {
          const i = n + r * W1 + c;
          idx.push(i, i + 1, i + W1, i + 1, i + W1 + 1, i + W1);
        }
      }
      n += (FALL_ROWS + 1) * W1;
    }
    const geo = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['side', 4], ['info', 4], ['outward', 2]]) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, streamMaterial(THREE, R.grain));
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

  function placeStreams(v, R, terrain, fx) {
    const A = v.falls.geometry.attributes;
    const out = A.position.array, side = A.side.array, info = A.info.array, ow = A.outward.array;
    const p = v.tmp;
    const o0 = v.body.position;
    const fresh = 1 - smooth(2, 6, v.age);
    let w = 0;
    const C = v.cols;
    for (const st of R.streams) {
      const free = st.kind === 'free', lip = st.kind === 'lip';
      let f = frameAt(v.frames, st.d);
      onHide(f, st.a, RADIUS * (free ? 1.08 : 0.95), p);
      const cx = p.x, cy = p.y, cz = p.z;
      let ox = p.x - f[0], oz = p.z - f[2];
      const ol = Math.hypot(ox, oz) || 1;
      ox /= ol; oz /= ol;
      const ground = (terrain.heightAt(o0.x + cx * SCALE, o0.z + cz * SCALE) - o0.y) / SCALE;
      const drop = Math.max(0, cy - ground + 1.5);
      const secs = Math.sqrt((2 * drop * SCALE) / 16);
      // Lighter cascades dry up first as the hide sheds its load.
      const k = st.k * smooth(1.5, 6, drop) * (0.55 + 0.4 * Math.min(1, st.k) + 0.4 * fresh);
      // Each column of a sheet starts inside the hide at its own point.
      for (let c = 0; c <= st.cols; c++) {
        const e = (c / st.cols) * 2 - 1;
        if (free) (C[c * 3] = cx), (C[c * 3 + 1] = cy), (C[c * 3 + 2] = cz);
        else {
          f = frameAt(v.frames, lip ? st.d : st.d + e * st.w * 0.8);
          onHide(f, lip ? st.a + (e * st.w * 0.8) / RADIUS : st.a, RADIUS * 0.94, p);
          C[c * 3] = p.x; C[c * 3 + 1] = p.y; C[c * 3 + 2] = p.z;
        }
      }
      let lx = 0, lz = 0;
      if (!free) {
        lx = C[st.cols * 3] - C[0]; lz = C[st.cols * 3 + 2] - C[2];
        const ll = Math.hypot(lx, lz);
        if (ll > 1e-3) (lx /= ll), (lz /= ll);
        else lx = 1;
      }
      for (let r = 0; r <= FALL_ROWS; r++) {
        const t = r / FALL_ROWS;
        const half = st.w * (0.8 + t * 0.7);
        // Falling sand clears the hide and trails a moving worm.
        const o = st.out * (1 - (1 - t) * (1 - t)) * 1.6;
        const lag = (0.2 * t * Math.min(secs, 2)) / SCALE;
        for (let c = 0; c <= st.cols; c++, w++) {
          const e = (c / st.cols) * 2 - 1;
          const grow = free ? 0 : e * (half - st.w * 0.8);
          const y0 = C[c * 3 + 1];
          const fall = Math.max(0, y0 - ground + 1.5);
          out[w * 3] = C[c * 3] + lx * grow + ox * o - v.last.vx * lag;
          out[w * 3 + 1] = y0 - fall * t * t;
          out[w * 3 + 2] = C[c * 3 + 2] + lz * grow + oz * o - v.last.vz * lag;
          side[w * 4] = e; side[w * 4 + 1] = half; side[w * 4 + 2] = t * secs; side[w * 4 + 3] = t;
          info[w * 4] = st.seed; info[w * 4 + 1] = lx; info[w * 4 + 2] = lz; info[w * 4 + 3] = k;
          ow[w * 2] = ox; ow[w * 2 + 1] = oz;
        }
      }
    }
    A.position.needsUpdate = A.side.needsUpdate = A.info.needsUpdate = A.outward.needsUpdate = true;
    const u = v.falls.material.uniforms;
    u.time.value = v.t;
    u.fade.value = smooth(0.25, 0.75, v.rise) * (1 - 0.3 * smooth(2.5, 6, v.age));
    // Share the light that falls on the dust around it.
    if (!v.air && fx.group) {
      const c = fx.group.children.find((m) => m.material && m.material.uniforms && m.material.uniforms.ambCol && m.material.uniforms.sunDir);
      v.air = c ? c.material.uniforms : {};
    }
    if (v.air && v.air.sunDir) {
      u.sunDir.value.copy(v.air.sunDir.value);
      u.sunCol.value.copy(v.air.sunCol.value);
      u.ambCol.value.copy(v.air.ambCol.value);
    }
  }

  /** Free the sand of a worm that has gone, keeping a couple of sets for the next. */
  function freeSand(v) {
    if (v.freed) return;
    v.freed = true;
    v.falls.removeFromParent();
    v.mound.removeFromParent();
    const st = v.mound.userData.st;
    if (shared.kits.length < 2) {
      st.key[0] = NaN;
      st.terrain = st.read = null;
      shared.kits.push({ falls: v.falls, mound: v.mound });
      return;
    }
    v.falls.geometry.dispose();
    v.falls.material.dispose();
    v.mound.geometry.dispose();
    if (v.mound.material !== shared.plain) v.mound.material.dispose();
  }

  D.FPWorm = {
    /** Build ahead for about `budget` ms. True once everything is built. */
    prepare(THREE, budget) {
      return !!resources(THREE, budget);
    },

    /** A stand-in worm whose shaders can be compiled early. Its materials wait in the pools for the next worm. */
    sample(THREE, terrain) {
      const R = resources(THREE);
      const g = new THREE.Group();
      const tube = makeBody(THREE, R), head = new THREE.Mesh(R.teeth, R.tooth);
      head.receiveShadow = true;
      const kit = R.kits.pop() || { falls: makeStreams(THREE, R), mound: makeHeap(THREE, R) };
      if (groundReader(terrain) && !kit.mound.material.userData.U) kit.mound.material = heapMaterial(THREE, R, terrain.mesh.material);
      kit.mound.visible = kit.falls.visible = true;
      g.add(tube, head, kit.falls, kit.mound);
      R.spare.push(tube.material);
      R.kits.push(kit);
      g.userData.done = () => tube.geometry.dispose();
      return g;
    },

    create(THREE, scene) {
      const R = resources(THREE);
      const group = new THREE.Group();
      const body = new THREE.Group();
      const tube = makeBody(THREE, R);
      const head = new THREE.Mesh(R.teeth, R.tooth);
      head.frustumCulled = false;
      head.receiveShadow = true;
      const kit = R.kits.pop() || { falls: makeStreams(THREE, R), mound: makeHeap(THREE, R) };
      const { falls, mound } = kit;
      falls.visible = true;
      mound.visible = false;
      body.add(tube, head, falls);
      body.scale.setScalar(SCALE);
      body.visible = false;
      group.add(body, mound);
      scene.add(group);
      const ctrl = [NECK, NECK, NECK, ...SPINE].map(() => new THREE.Vector3());
      const curve = new THREE.CatmullRomCurve3(ctrl);
      curve.arcLengthDivisions = 240;
      const v = {
        group, body, tube, head, falls, mound, ctrl, curve, frames: new Float64Array(SAMPLES * 12),
        tmp: new THREE.Vector3(), m4: new THREE.Matrix4(),
        heading: 0, rise: 0, age: 0, t: Math.random() * 10, dust: 0, grit: 0, last: null, breached: false,
        cols: new Float64Array(15), flow: 0, swell: 0, heaped: 0, push: 0, air: null, freed: false,
      };
      // Leaving the view drops the group without disposing it.
      group.addEventListener('removed', () => D.FPWorm.dispose(v));
      return v;
    },

    dispose(v) {
      if (v.freed) return; // once only, or the same material would be pooled twice
      v.tube.geometry.dispose();
      // Kept for the next worm, so the hide's program is not compiled again.
      if (shared.spare.length < 2) shared.spare.push(v.tube.material);
      else v.tube.material.dispose();
      freeSand(v);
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
      const back = rear * smooth(0, 0.25, v.age);
      const mx = x - hd.x * back;
      const mz = z - hd.z * back;
      const dive = w.phase === 'dive';
      // The dome of the rumble opens into a collar around the body, which sinks back as it dives.
      v.swell = w.phase === 'rumble' ? 0.35 + 0.65 * smooth(0, 1, rumble) : Math.max(0, v.swell - dt * 1.5);
      if (surfaced) v.heaped = Math.max(v.heaped, smooth(0, 1.3, v.age));
      else v.heaped = Math.min(v.heaped, dive ? smooth(0, 1, rumble) : 0);
      const pace = clamp01(Math.hypot(L.vx, L.vz) / 20);
      v.push += (pace - v.push) * (1 - Math.exp(-dt * 2));
      const spread = 0.45 + 0.55 * (dive ? 1 : smooth(0, 1.2, v.age));
      v.mound.visible = v.swell + v.heaped > 0.01;
      if (v.mound.visible) placeHeap(THREE, v, R, terrain, mx, mz, hd, spread, dive ? 0 : v.swell, v.heaped, v.push, dt);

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
        placeStreams(v, R, terrain, fx);
        const dc = fx.dustColor;
        const wet = D.FPRain && D.FPRain.wetU ? 1 - 0.35 * D.FPRain.wetU.uWet.value[0] : 1;
        if (dc) v.falls.material.uniforms.tint.value.setRGB(dc[0] * wet, dc[1] * wet, dc[2] * wet);
        frame(slide + 5);
        v.head.position.copy(P).addScaledVector(T, -5);
        v.head.quaternion.setFromRotationMatrix(v.m4.makeBasis(A, B, T));
      }

      // Dust rolls off the collar of heaped sand and rises where the cascades land.
      v.dust -= dt;
      if (v.dust <= 0 && !(dive && rumble < 0.3)) {
        const fresh = 1 - smooth(1.5, 5, v.age);
        v.dust = surfaced ? 0.035 + 0.02 * (1 - fresh) * (1 - v.push) : 0.06;
        const strength = surfaced ? 0.7 + 0.15 * fresh + 0.15 * v.push : 0.4 + rumble * 0.5;
        for (let i = 0; i < (surfaced ? 1 : 2); i++) {
          const a = Math.random() * TAU;
          const ca = Math.cos(a), sa = Math.sin(a);
          if (surfaced && lift > 0.6 && Math.random() < 0.25) {
            // Beneath the belly, clear of the ground in front of the maw.
            const along = 30 + Math.random() * 30, across = (Math.random() - 0.5) * 26;
            const px = mx + hd.x * along - hd.z * across, pz = mz + hd.z * along + hd.x * across;
            fx.sandPlume(px, terrain.heightAt(px, pz), pz, ca, sa, 0.3 + 0.25 * fresh);
            continue;
          }
          const r = v.breached ? CORE + 3 + Math.random() * 12 : 8 + Math.random() * 10;
          const px = mx + ca * r, pz = mz + sa * r;
          fx.sandPlume(px, terrain.heightAt(px, pz) + (v.breached ? 3 * v.heaped : 0.5), pz, ca, sa, strength);
        }
      }
      // Loose grit sheds from the hide, heaviest just after breaching.
      if (surfaced && lift > 0.3 && dt > 0) {
        v.grit -= dt;
        while (v.grit <= 0) {
          v.grit += 0.05 + 0.05 * smooth(2, 6, v.age);
          const st = R.streams[Math.floor(Math.random() * R.streams.length)];
          const f = frameAt(v.frames, st.d);
          const p = onHide(f, st.a, RADIUS, v.tmp);
          fx.sandFall(x + p.x * SCALE, gy + p.y * SCALE, z + p.z * SCALE, L.vx * 0.8 + (p.x - f[0]) * 0.25, L.vz * 0.8 + (p.z - f[2]) * 0.25, 1 - 0.6 * smooth(2, 6, v.age));
        }
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
