/* global Dune2 */
/**
 * Terrain for the live 3D command view. Rock is a fractured sandstone shelf that
 * stands a little above the sand; the surface drawn is whichever of the rock and
 * the wind-shaped sand lies higher, so ledges, ramps and pools meet crisply.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const TILE = 10;
  const S = 8; // field samples per tile (1.25 m)
  const M = 2; // field samples per mesh vertex (2.5 m)
  const PAD = 10; // tiles of landscape beyond the map
  const WX = 0.86, WZ = 0.51; // prevailing wind that shaped the dunes and drifts
  const SHELF = 2.6; // height of the rock shelf

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => {
    const t = sat((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  function hash(x, y, s) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 2147483647)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  }
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Tiled gradient noise on a 256 lattice.
  const PERM = new Uint16Array(512);
  const GX = new Float32Array(256), GY = new Float32Array(256);
  (() => {
    const r = rng(4242);
    const p = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
    for (let i = 0; i < 256; i++) {
      const a = r() * Math.PI * 2;
      GX[i] = Math.cos(a);
      GY[i] = Math.sin(a);
    }
  })();
  function gn(x, y, per) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    let x0, y0, x1, y1;
    if (per) {
      x0 = ((xi % per) + per) % per; y0 = ((yi % per) + per) % per;
      x1 = (x0 + 1) % per; y1 = (y0 + 1) % per;
    } else {
      x0 = xi & 255; y0 = yi & 255; x1 = (x0 + 1) & 255; y1 = (y0 + 1) & 255;
    }
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = PERM[PERM[x0] + y0], b = PERM[PERM[x1] + y0], c = PERM[PERM[x0] + y1], d = PERM[PERM[x1] + y1];
    const n0 = GX[a] * fx + GY[a] * fy, n1 = GX[b] * (fx - 1) + GY[b] * fy;
    const n2 = GX[c] * fx + GY[c] * (fy - 1), n3 = GX[d] * (fx - 1) + GY[d] * (fy - 1);
    const p = n0 + (n1 - n0) * u, q = n2 + (n3 - n2) * u;
    return p + (q - p) * v; // about -0.7..0.7
  }
  function fbm(x, y, n) {
    let s = 0, a = 1, t = 0;
    for (let i = 0; i < (n || 3); i++) {
      s += gn(x, y) * a;
      t += a;
      const nx = x * 1.6 - y * 1.2 + 17.3;
      y = x * 1.2 + y * 1.6 + 5.1;
      x = nx;
      a *= 0.5;
    }
    return (s / t) * 1.6; // roughly -0.8..0.8
  }
  /** Stretched along the prevailing wind. */
  const wfbm = (x, z, along, across, o, n) => {
    const a = x * WX + z * WZ, c = z * WX - x * WZ;
    return fbm(a / along + o, c / across + o * 1.7, n || 3);
  };

  function blur(src, w, h, r) {
    let a = Float32Array.from(src), b = new Float32Array(src.length);
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      let s = 0;
      const o = y * w;
      for (let k = -r; k <= r; k++) s += a[o + clamp(k, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        b[o + x] = s * inv;
        s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += b[clamp(k, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = s * inv;
        s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
      }
    }
    return a;
  }

  // ---------- textures ----------
  const LAYERS = [
    ['sand', null, 'dsand'],
    ['bed', 'assets/cmd/bed', null],
    ['strata', 'assets/cmd/strata', null],
    ['scree', 'assets/cmd/scree', null],
    ['cliff', 'assets/cmd/cliff', null],
    ['soil', null, 'drock'],
  ];
  const loaded = {};
  let pending = null;

  function loadImage(url) {
    return new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('missing ' + url));
      i.src = new URL(url, document.baseURI).href;
    });
  }
  function preload() {
    if (!pending) {
      const jobs = [];
      for (const [name, base] of LAYERS) {
        if (!base) continue;
        loaded[name] = {};
        for (const [k, f] of [['diff', 'diff'], ['nor', 'nor_gl'], ['disp', 'disp']]) jobs.push(loadImage(`${base}_${f}.jpg`).then((i) => (loaded[name][k] = i)));
      }
      pending = Promise.all(jobs);
    }
    return pending;
  }

  let shared = null;
  /** Pack every surface into two array textures: tone+height and normal+chroma. */
  function sharedTex(THREE) {
    if (shared) return shared;
    const R = 1024, n = R * R, L = LAYERS.length;
    const cv = document.createElement('canvas');
    cv.width = cv.height = R;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const px = (img) => {
      g.drawImage(img, 0, 0, R, R);
      return g.getImageData(0, 0, R, R).data;
    };
    const A = new Uint8Array(n * 4 * L), B = new Uint8Array(n * 4 * L);
    LAYERS.forEach(([name, base, fp], l) => {
      const src = base ? loaded[name] : { diff: D.FPAssets.tex[fp].diff.image, nor: D.FPAssets.tex[fp].nor.image };
      const d = px(src.diff), nr = px(src.nor), ds = src.disp ? px(src.disp) : null;
      let mean = 0, hm = 0, hv = 0, wc = 0;
      const lum = new Float32Array(n), ht = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
        const y = (0.3 * r + 0.59 * gg + 0.11 * b) / 255;
        lum[i] = y;
        mean += y;
        wc += (r - b) / 255;
        ht[i] = ds ? ds[i * 4] / 255 : y;
        hm += ht[i];
      }
      mean /= n; hm /= n; wc /= n;
      let lv = 0;
      for (let i = 0; i < n; i++) (hv += (ht[i] - hm) ** 2), (lv += (lum[i] - mean) ** 2);
      hv = Math.sqrt(hv / n) || 0.1;
      lv = Math.sqrt(lv / n) || 0.1;
      for (let i = 0; i < n; i++) {
        const o = (l * n + i) * 4;
        // R: tone around 0.5 in standard deviations. G: height. B: warmth. A: finer contrast.
        A[o] = clamp(128 + ((lum[i] - mean) / lv) * 52, 0, 255);
        A[o + 1] = clamp(128 + ((ht[i] - hm) / hv) * 52, 0, 255);
        A[o + 2] = clamp(128 + ((d[i * 4] - d[i * 4 + 2]) / 255 - wc) * 600, 0, 255);
        A[o + 3] = 255;
        B[o] = nr[i * 4];
        B[o + 1] = nr[i * 4 + 1];
        B[o + 2] = 255;
        B[o + 3] = 255;
      }
    });
    const arr = (data) => {
      const t = new THREE.DataArrayTexture(data, R, R, L);
      t.format = THREE.RGBAFormat;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 8;
      t.needsUpdate = true;
      return t;
    };
    // Tileable noise: four independent channels.
    const N = 256;
    const nd = new Uint8Array(N * N * 4);
    const tf = (u, v, f, o, oct) => {
      let s = 0, a = 1, t = 0;
      for (let i = 0; i < oct; i++) {
        s += gn(u * f + o * f, v * f + o * 3 * f + 11, f) * a;
        t += a; a *= 0.5; f *= 2;
      }
      return s / t;
    };
    const r = rng(77);
    const white = new Float32Array(N * N).map(() => r());
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = x / N, v = y / N, o = (y * N + x) * 4;
        nd[o] = clamp(128 + tf(u, v, 4, 0, 5) * 420, 0, 255);
        nd[o + 1] = clamp(128 + tf(v, u, 8, 0, 4) * 400 + 0, 0, 255);
        const w0 = (white[y * N + x] + white[y * N + ((x + 1) & 255)] * 0.5 + white[((y + 1) & 255) * N + x] * 0.5) / 2;
        nd[o + 2] = clamp(128 + (w0 - 0.5) * 420, 0, 255);
        nd[o + 3] = clamp(255 * (1 - Math.abs(tf(u, v, 6, 0, 3)) * 4), 0, 255);
      }
    }
    const noise = new THREE.DataTexture(nd, N, N);
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
    noise.magFilter = THREE.LinearFilter;
    noise.minFilter = THREE.LinearMipmapLinearFilter;
    noise.generateMipmaps = true;
    noise.needsUpdate = true;
    shared = { A: arr(A), B: arr(B), noise };
    return shared;
  }

  // ---------- shaders ----------
  const GLSL_COMMON = `
    precision highp sampler2DArray;
    uniform sampler2DArray tA; uniform sampler2DArray tB; uniform sampler2D tN; uniform sampler2D tMap;
    uniform vec2 uMap; uniform vec3 uSand; uniform vec3 uRock; uniform float uFogOn; uniform vec3 uSun;
    varying vec3 vW; varying vec3 vWN;
    vec3 gN; float gR; float gSh = 1.0; vec3 gE;
    vec3 warm(vec3 c, float w){ return c * vec3(1.0 + w * 0.5, 1.0, 1.0 - w * 0.6); }
  `;
  // Shared tail: fog of war.
  const GLSL_TAIL = `
    #include <opaque_fragment>
    {
      vec2 mu = vW.xz / uMap;
      float f = texture2D(tMap, mu).g;
      float out_ = max(max(-vW.x, vW.x - uMap.x), max(-vW.z, vW.z - uMap.y));
      gl_FragColor.rgb *= 1.0 - 0.55 * smoothstep(0.0, 90.0, out_);
      gl_FragColor.rgb *= 1.0 - min(1.0, f * 1.08) * uFogOn;
    }`;

  // ---------- ground heaved by sandworms ----------
  // Each slot moves the loose sand around one worm. churn() and its GLSL twin below
  // share these constants; tG.a holds how deep the sand lies, so rock never moves.
  const PITS = 4;
  const PIT = { tailW: 1.0, domeW: 1.8, reach: 4.2, soft: 11 };
  const f1 = (v) => v.toFixed(3);
  /** Offset in meters at o = (dx, dz) from a pit's centre, before the sand mask. */
  function churn(P, dx, dz) {
    const R = P.r, r = Math.hypot(dx, dz), a = Math.atan2(dz, dx + 1e-4);
    const q = (r / R) * (1 + (0.1 * Math.sin(a * 2 + P.seed * 2.3) + 0.08 * Math.sin(a * 3 + P.seed) + 0.05 * Math.sin(a * 5 - P.seed * 1.7) + 0.025 * Math.sin(a * 8 + P.seed)) * sstep(0.8, 1.7, r / R));
    // Hollow: a rounded bowl.
    let h = -P.depth * (1 - sstep(P.floor, P.lip, q));
    const e = (q - P.rimAt) / P.rimW;
    // Sand is thrown up unevenly around the hole.
    const heap = 1 + 0.3 * Math.sin(a * 2 - P.seed) + 0.22 * Math.sin(a * 3 + P.seed * 3.1) + 0.12 * Math.sin(a * 7 + P.seed * 0.7);
    h += P.rim * heap * Math.exp(-e * e);
    const dm = 1 - sstep(0, PIT.domeW, q);
    h += P.dome * dm;
    if (P.tail > 0) {
      const b = (dx * P.tx + dz * P.tz) / R, s = (dz * P.tx - dx * P.tz) / R;
      const k = sstep(0.5, 2, b) * (1 - sstep(P.len * 0.5, P.len, b)) * (1 - sstep(PIT.reach - 1, PIT.reach, r / R));
      h += P.tail * k * Math.exp(-(s * s) / (PIT.tailW * PIT.tailW));
    }
    return h * (1 - sstep(PIT.reach - 0.8, PIT.reach, r / R));
  }
  const CHURN_GLSL = `
    uniform vec4 uPA[${PITS}]; uniform vec4 uPB[${PITS}]; uniform vec4 uPC[${PITS}]; uniform vec4 uPD[${PITS}]; uniform vec4 uPE[${PITS}]; uniform vec4 uPF[${PITS}]; uniform vec4 uPG[${PITS}];
    uniform float uPits;
    vec2 churnUv(vec2 p, vec4 f){ return ((p / f.z + f.w) * ${S}.0) / f.xy; }
    float churnQ(int i, vec2 o){
      float r = length(o) / uPA[i].z, a = atan(o.y, o.x + 1e-4), sd = uPA[i].w;
      return r * (1.0 + (0.1 * sin(a * 2.0 + sd * 2.3) + 0.08 * sin(a * 3.0 + sd) + 0.05 * sin(a * 5.0 - sd * 1.7) + 0.025 * sin(a * 8.0 + sd)) * smoothstep(0.8, 1.7, r));
    }
    float churnH(int i, vec2 o){
      float R = uPA[i].z, r = length(o) / R;
      if (r > ${f1(PIT.reach)}) return 0.0;
      float q = churnQ(i, o);
      vec4 B = uPB[i], C = uPC[i], E = uPD[i];
      float h = -B.x * (1.0 - smoothstep(B.y, B.z, q));
      float e = (q - C.y) / C.z;
      float a = atan(o.y, o.x + 1e-4), sd = uPA[i].w;
      float heap = 1.0 + 0.3 * sin(a * 2.0 - sd) + 0.22 * sin(a * 3.0 + sd * 3.1) + 0.12 * sin(a * 7.0 + sd * 0.7);
      h += C.x * heap * exp(-e * e);
      h += B.w * (1.0 - smoothstep(0.0, ${f1(PIT.domeW)}, q));
      if (E.z > 0.0) {
        vec2 t = vec2(dot(o, E.xy), dot(o, vec2(-E.y, E.x))) / R;
        float k = smoothstep(0.5, 2.0, t.x) * (1.0 - smoothstep(E.w * 0.5, E.w, t.x)) * (1.0 - smoothstep(${f1(PIT.reach - 1)}, ${f1(PIT.reach)}, r));
        h += E.z * k * exp(-(t.y * t.y) / ${f1(PIT.tailW * PIT.tailW)});
      }
      return h * (1.0 - smoothstep(${f1(PIT.reach - 0.8)}, ${f1(PIT.reach)}, r));
    }`;
  const CHURN_VHEAD = CHURN_GLSL + `
    uniform sampler2D tG; uniform vec4 uField;
    float churnAll(vec2 p){
      float h = 0.0;
      for (int i = 0; i < ${PITS}; i++) {
        if (uPA[i].z <= 0.0) continue;
        vec2 o = p - uPA[i].xy;
        if (max(abs(o.x), abs(o.y)) < uPA[i].z * ${f1(PIT.reach)}) h += churnH(i, o);
      }
      return h == 0.0 ? 0.0 : h * smoothstep(0.0, 1.0, texture2D(tG, churnUv(p, uField)).a);
    }`;

  const GROUND_LIFT = 'if (uPits > 0.5) transformed.y += churnAll(position.xz);';
  const STONE_LIFT = `if (uPits > 0.5 && (st.w < 0.5 || st.w > 1.5)) {
      float ch = churnAll(position.xz);
      transformed.y += ch - smoothstep(0.1, 1.2, abs(ch)) * 2.2;
    }`;

  // Rain-soaked ground. Applied after each surface is built, so patched copies of the bodies keep it.
  const WET_GROUND = `
    if (uWet.x > 0.0) {
      float wet = uWet.x, hard = max(rmask, smoothstep(0.3, 0.5, cliff));
      float foot = max(length(gdx), length(gdy)), blurW = smoothstep(0.5, 3.0, foot);
      // Hollows and the low ground between crests gather water.
      float hollow = clamp((1.02 - occ * 1.15) * 4.0, -0.4, 1.0);
      float gather = (n2.r - 0.5) * 1.7 + (n3.r - 0.5) * 0.5 + (n1.g - 0.5) * 0.8 + hollow * 0.5 - crest * 0.6;
      float level = (1.0 - smoothstep(0.02, 0.12, 1.0 - base.y)) * (1.0 - smoothstep(0.05, 0.3, cliff));
      float fill = smoothstep(0.35, 1.0, wet);
      float damp = smoothstep(0.12, 0.65, gather) * mix(0.5, 1.0, level);
      float brim = 0.5 + (1.0 - fill) * 0.4;
      float edgeW = 0.04 + blurW * 0.12;
      wetPool = smoothstep(brim - edgeW, brim + edgeW, gather - rh * 0.2 * rmask) * level * smoothstep(0.0, 0.3, fill) * 0.85 * rmask;
      wetPool *= 1.0 - smoothstep(0.2, 0.6, spice) * 0.8;
      col = wetAlbedo(col, mix(0.66, 0.7, hard), wet);
      float sandDamp = damp * mix(1.0, 0.25, smoothstep(0.6, 1.0, wet));
      col *= 1.0 - mix(sandDamp, damp, hard) * wet * 0.2;
      col = mix(col, mix(col, vec3(dot(col, vec3(0.333))), 0.35) * 0.55, wetPool);
      wetSheen = wet * mix(sandDamp * 0.06, 0.45 + 0.45 * smoothstep(-0.2, 0.25, rh) + 0.3 * (n2.g - 0.5), hard);
      dn *= 1.0 - wetPool * 0.9;
      gR = mix(gR, mix(0.85, 0.6, hard), wet * 0.7);
      wetN = normalize(base + vec3(dn.x, 0.0, dn.y) * mix(0.5, 0.2, blurW));
      gE *= 1.0 - wet * 0.6;
    }
    gSh = shadowT;`;
  const WET_STONE = `
    if (uWet.x > 0.0) {
      diffuseColor.rgb = wetAlbedo(diffuseColor.rgb, 0.66, uWet.x);
      wetSheen = uWet.x * 0.6;
      wetN = normalize(mix(normalize(gN), n, 0.5));
    }`;
  const WET_OTHER = `
    if (uWet.x > 0.0) diffuseColor.rgb = wetAlbedo(diffuseColor.rgb, 0.64, uWet.x);`;
  const WET_LIGHT = `
    if (uWet.x > 0.0) {
      vec3 V = normalize(cameraPosition - vW);
      // From high above, a true mirror of the sky would all but vanish, so lift it a little.
      vec3 over = uWetSky.rgb + vec3(0.62, 0.7, 1.0) * uWet.w * 0.35;
      float tilt = clamp(0.6 + dot(wetN.xz, normalize(uSun.xz + 1e-4)) * 2.5, 0.0, 1.6);
      vec3 film = (wetSky(V, wetN, 0.6) * 1.2 + over * 0.07 * tilt) * wetSheen;
      vec3 pool = wetSky(V, wetN, 0.1) * 0.9 + over * 0.36;
      reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * (1.0 - wetPool * 0.5) + mix(film, pool, wetPool);
    }`;

  function patch(mat, key, U, vertHead, vertBody, fragHead, fragBody, lift, tail) {
    const W = D.FPRain;
    if (W) fragBody = fragBody.includes('\n    gSh = shadowT;') ? fragBody.replace('\n    gSh = shadowT;', WET_GROUND) : fragBody + (fragBody.includes('bool isCliff') ? WET_STONE : WET_OTHER);
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      if (W) Object.assign(sh.uniforms, W.wetU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vWN;' + CHURN_VHEAD + vertHead)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + lift)
        .replace('#include <project_vertex>', `#include <project_vertex>
          vW = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal); ${vertBody}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + GLSL_COMMON + (W ? W.wetGLSL : '') + fragHead)
        .replace('#include <map_fragment>', fragBody)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gR;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(normalize(gN), 0.0)).xyz);')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gE;')
        .replace('#include <fog_fragment>', tail || '#include <fog_fragment>')
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= mix(0.25, 1.0, gSh); reflectedLight.directSpecular *= gSh;' + (W ? WET_LIGHT : ''))
        .replace('#include <opaque_fragment>', tail ? '#include <opaque_fragment>' : GLSL_TAIL);
    };
    mat.customProgramCacheKey = () => key;
    return mat;
  }

  const TERRAIN_HEAD = CHURN_GLSL + `
    uniform sampler2D tF; uniform sampler2D tG; uniform vec4 uField; uniform sampler2D tRel;
    const vec2 WD = vec2(${WX}, ${WZ});
    vec2 gdx, gdy;
    // One surface sample with a per-region offset, so repeats never line up.
    void surf(float L, vec2 p, float sc, float rot, float k, out vec4 a, out vec2 n){
      mat2 R = mat2(cos(rot), sin(rot), -sin(rot), cos(rot));
      vec2 uv = R * p / sc; vec2 dx = R * gdx / sc, dy = R * gdy / sc;
      float i = floor(k), f = fract(k);
      vec2 o1 = sin(vec2(3.0, 7.0) * (i + L * 3.0)), o2 = sin(vec2(3.0, 7.0) * (i + 1.0 + L * 3.0));
      a = textureGrad(tA, vec3(uv + o1, L), dx, dy);
      n = textureGrad(tB, vec3(uv + o1, L), dx, dy).xy * 2.0 - 1.0;
      if (f > 0.2) {
        vec4 a2 = textureGrad(tA, vec3(uv + o2, L), dx, dy);
        float t = smoothstep(0.25, 0.85, f + (a2.r - a.r) * 0.25);
        a = mix(a, a2, t);
        n = mix(n, textureGrad(tB, vec3(uv + o2, L), dx, dy).xy * 2.0 - 1.0, t);
      }
      // GL normal in image space (+v down) back to world xz.
      n = transpose(R) * vec2(n.x, -n.y);
    }`;

  const TERRAIN_BODY = `
    vec2 p = vW.xz;
    gdx = dFdx(p); gdy = dFdy(p);
    vec2 fu = ((p / uField.z + uField.w) * ${S}.0) / uField.xy;
    vec4 F = texture2D(tF, fu);   // depth into rock, scree, slab tone, cavity
    vec4 G = texture2D(tG, fu);   // cliff, crest, joint, depth of sand
    vec4 RL = texture2D(tRel, fu);
    float gap = RL.g;              // rock minus sand, meters
    float scree = F.g, tone = F.b, occ = F.a;
    vec2 bn = RL.ba;
    vec3 base = normalize(vec3(bn.x, sqrt(max(0.05, 1.0 - dot(bn, bn))), bn.y));
    float cliff = G.r, crest = G.g, joint = G.b, spice = texture2D(tMap, p / uMap).r;

    vec4 n1 = texture2D(tN, p / 410.0);
    vec4 n2 = texture2D(tN, p / 97.0 + 0.37);
    vec4 n3 = texture2D(tN, p / 23.0 + 0.71);
    float k = n1.r * 7.0 + n2.g * 1.5;
    vec2 wp = vec2(dot(p, WD), dot(p, vec2(-WD.y, WD.x)));

    // ---- sand ----
    vec4 sa; vec2 sn;
    
    vec3 col = vec3(0.0); vec2 dn = vec2(0.0);
    gR = 0.95; gE = vec3(0.0);
    // Rock first, so its relief can shape the contact with the sand.
    vec3 rcol = vec3(0.0); vec2 rn = vec2(0.0); float rh = 0.0; float rmask = 0.0;
    if (gap > -1.0) {
      vec4 ba, ta, ga; vec2 bnn, tnn, gnn;
      float wS = smoothstep(0.45, 0.65, n1.g * 0.8 + tone * 0.3 + (n2.r - 0.5) * 0.4 - 0.12) * 0.85;
      surf(1.0, p, 17.0, 0.5, k, ba, bnn);
      if (wS > 0.01) { surf(2.0, p, 19.0, 0.53, k + 3.0, ta, tnn); ba = mix(ba, ta, wS); bnn = mix(bnn, tnn, wS); }
      float wG = smoothstep(0.5, 0.8, (1.0 - n2.r) * 0.6 + n1.r * 0.5 + joint * 0.25 - 0.1) * 0.8;
      if (wG > 0.01) { surf(5.0, p, 13.0, 2.1, k + 1.0, ga, gnn); ba = mix(ba, ga, wG); bnn = mix(bnn, gnn, wG); ba.g -= wG * 0.12; }
      rh = (ba.g - 0.5) * 1.0 + (ba.r - 0.5) * 0.5;
      float t = clamp(1.0 + (ba.r - 0.5) * 1.25, 0.35, 1.7);
      vec3 rc = uRock * mix(vec3(0.82, 0.84, 0.9), vec3(1.16, 1.06, 0.94), clamp(tone * 0.6 + (n1.g - 0.2) * 0.8, 0.0, 1.0));
      rc = warm(rc, ba.b - 0.5);
      rcol = rc * t * (0.8 + 0.4 * n2.g);
      rcol *= mix(0.66, 1.08, smoothstep(0.1, 0.8, ba.g));
      // Broad bedding across the shelf.
      float strataB = texture2D(tN, mat2(0.6, -0.8, 0.8, 0.6) * p / vec2(260.0, 70.0) + n2.r * 0.05).r;
      rcol *= mix(vec3(0.82, 0.8, 0.8), vec3(1.15, 1.08, 1.0), smoothstep(0.35, 0.65, strataB));
      rcol *= 1.0 - smoothstep(0.2, 0.9, joint) * 0.25;
      rn = bnn * 1.15;
      rmask = smoothstep(-0.04, 0.04, gap + rh * (0.5 + F.r * 0.4) - joint * 0.1 + (n3.g - 0.5) * 0.3 * F.r);
    }

    vec3 gcol = vec3(0.0); vec2 gnn2 = vec2(0.0); float gmask = 0.0;
    if (scree > 0.01 && rmask < 1.0) {
      vec4 ga; vec2 gq;
      surf(3.0, p, 9.0, 1.1, k + 5.0, ga, gq);
      float gh = (ga.g - 0.5) * 0.9 + (ga.r - 0.5) * 0.5 + (n3.g - 0.5) * 0.5;
      gmask = smoothstep(-0.08, 0.12, scree * 1.3 - 0.55 + gh * 1.3) * 0.85;
      gcol = mix(uSand * 0.62, uRock * 0.95, 0.6) * clamp(1.0 + (ga.r - 0.5) * 1.5, 0.4, 1.7);
      gcol = warm(gcol, ga.b - 0.5);
      gnn2 = gq * 1.4;
    }

    if (rmask < 1.0) {
      surf(0.0, p, 30.0, 0.53, k + 2.0, sa, sn);
      // Wind ripples, meandering across the flow.
      float ph = wp.x / 2.4 + n1.g * 6.0 + n2.r * 1.6 + n3.r * 0.35;
      float rip = sin(ph * 6.2832);
      float rk = (0.15 + 0.45 * smoothstep(0.35, 0.7, n1.g * 0.6 + n2.g * 0.5)) * (1.0 - crest * 0.7);
      vec2 ripp = WD * cos(ph * 6.2832 + 0.6) * 0.2 * rk;
      vec3 sc = uSand * (0.88 + 0.24 * n1.r) * (0.95 + 0.1 * n2.g);
      sc = mix(sc, sc * vec3(1.06, 0.97, 0.9), smoothstep(0.4, 0.7, n1.g));
      sc *= 1.0 + (sa.r - 0.5) * 0.45 + rip * 0.025 * rk;
      sc *= 0.94 + crest * 0.14;
      // Sand settled on the shelf is dirtier and patchy.
      sc = mix(sc, mix(uSand * 0.85, uRock * 1.3, 0.3), F.r * 0.8);
      col = sc; dn = sn * 0.7 + ripp * (1.0 - F.r * 0.6);

      if (spice > 0.01) {
        // Spice lies in wind-combed streaks and settles in hollows and ripple troughs.
        vec4 st = texture2D(tN, vec2(wp.x / 160.0, wp.y / 38.0));
        vec4 st2 = texture2D(tN, vec2(wp.x / 40.0, wp.y / 14.0) + 0.3);
        float grit = texture2D(tN, p / 31.0).b;
        float grit2 = texture2D(tN, p / 67.0 + 0.5).b;
        vec4 ca = textureGrad(tA, vec3(p / 11.0, 3.0), gdx / 11.0, gdy / 11.0);
        float dep = spice * 1.3 + (st.r - 0.5) * 0.5 + (st2.g - 0.5) * 0.4 + (grit2 - 0.5) * 0.3 - rip * 0.02 - (crest - 0.4) * 0.25 + (ca.g - 0.5) * 0.2;
        float cover = smoothstep(0.22, 0.42, dep);
        float thick = smoothstep(0.5, 1.15, dep);
        float crust = smoothstep(0.75, 1.0, dep + (ca.r - 0.5) * 0.6 + (n3.a - 0.4) * 0.3);
        vec3 thin = vec3(0.6, 0.2, 0.05);
        vec3 deep = vec3(0.4, 0.09, 0.025);
        vec3 spc = mix(thin, deep, thick);
        spc *= clamp(0.75 + (ca.r - 0.5) * 1.3 + (grit - 0.5) * 0.5 + (grit2 - 0.5) * 0.5 + 0.25, 0.45, 1.6);
        spc = mix(spc, vec3(0.2, 0.05, 0.02) * (0.6 + ca.r), crust * 0.4);
        float vein = smoothstep(0.8, 1.0, n3.a) * thick * smoothstep(0.4, 0.7, n2.g);
        spc = mix(spc, vec3(0.75, 0.26, 0.06), vein * 0.3);
        // A dusting beyond the deposit itself.
        col = mix(col, col * vec3(1.05, 0.72, 0.55), smoothstep(-0.1, 0.3, dep) * 0.6);
        col = mix(col, spc, cover * 0.93);
        gmask *= 1.0 - cover * 0.85;
        vec2 cn = textureGrad(tB, vec3(p / 11.0, 3.0), gdx / 11.0, gdy / 11.0).xy * 2.0 - 1.0;
        dn = mix(dn, vec2(cn.x, -cn.y) * 1.2 + ripp, cover * (0.4 + crust * 0.6));
        float gl = step(0.93, texture2D(tN, p / 53.0).b) * cover;
        gE = vec3(1.0, 0.45, 0.15) * gl * 0.25;
      }
    }
    col = mix(col, gcol, gmask);
    dn = mix(dn, gnn2, gmask);
    // Fine sand still dusts the stone close to where it emerges.
    rcol = mix(rcol, uSand * 0.8, (1.0 - smoothstep(0.0, 0.35, gap + rh * 0.45)) * 0.25);
    col = mix(col, rcol, rmask);
    dn = mix(dn, rn, rmask);
    gR = mix(0.95, 0.78, rmask);

    if (cliff > 0.01) {
      vec3 w3 = pow(abs(base), vec3(4.0)); w3 /= w3.x + w3.y + w3.z;
      vec3 q = vW / 20.0;
      vec4 cx = texture(tA, vec3(q.z, q.y * 1.0 - q.x * 0.2, 4.0));
      vec4 cz = texture(tA, vec3(q.x, q.y - q.z * 0.2, 4.0));
      vec4 cy; vec2 cny; surf(2.0, p, 17.0, 1.9, k, cy, cny);
      vec4 ca = cx * w3.x + cy * w3.y + cz * w3.z;
      float strata = sin(vW.y * 1.7 + n2.r * 6.0) * 0.5 + 0.5;
      vec3 cc = mix(vec3(0.13, 0.085, 0.06), vec3(0.25, 0.16, 0.105), strata * 0.6 + n1.r * 0.4);
      cc *= clamp(1.0 + (ca.r - 0.5) * 1.5, 0.35, 1.8);
      cc *= 1.0 - joint * 0.5;
      vec2 nx = texture(tB, vec3(q.z, q.y, 4.0)).xy * 2.0 - 1.0, nz = texture(tB, vec3(q.x, q.y, 4.0)).xy * 2.0 - 1.0;
      vec2 cn = cny * w3.y + vec2(nx.y, nx.x) * w3.x + nz * w3.z;
      float cm = smoothstep(0.3, 0.42, cliff + (ca.g - 0.5) * 0.4);
      col = mix(col, cc, cm);
      dn = mix(dn, cn * 1.5, cm);
      gR = mix(gR, 0.85, cm);
    }
    float shadowT = 1.0;
    if ((gap > -1.9 && gap < 1.9 && F.r < 0.9) || cliff > 0.0 || scree > 0.2) {
      // Soft self-shadowing of ledges too fine for the mesh.
      vec2 dirT = normalize(uSun.xz) / (uField.z / ${S}.0) / uField.xy;
      float rise = uSun.y / length(uSun.xz);
      for (int i = 1; i <= 5; i++) {
        float t = float(i) * float(i) * 0.45 + 0.6;
        float hs = texture2D(tRel, fu + dirT * t).r;
        shadowT = min(shadowT, clamp(1.0 - (hs - RL.r - rise * t - 0.05) * (1.6 / sqrt(t)), 0.0, 1.0));
      }
    }
    if (uPits > 0.5 && G.a > 0.004) {
      float softM = smoothstep(0.0, 1.0, G.a);
      for (int i = 0; i < ${PITS}; i++) {
        if (uPA[i].z <= 0.0) continue;
        vec2 o = p - uPA[i].xy;
        float R = uPA[i].z, r = length(o);
        if (r > R * ${f1(PIT.reach)}) continue;
        vec4 E = uPE[i];    // churn, flow, tremor, time
        vec4 Fc = uPF[i];   // cut centre, cut radius, fissures
        // Clear the sand out of the trunk, following its lean.
        if (Fc.z > 0.0) {
          vec4 K = uPG[i];
          vec3 ax = normalize(vec3(K.y, 1.0, K.z)), rel = vec3(p.x - Fc.x, vW.y - K.x, p.y - Fc.y);
          float al = dot(rel, ax);
          // Only inside the wall of the trunk and beneath the lip.
          if (al < K.w && al > -60.0 && length(rel - ax * al) < Fc.z) discard;
        }
        vec2 rd = o / max(r, 0.01);
        float q = churnQ(i, o);
        float h0 = churnH(i, o) * softM;
        vec2 sl = vec2(churnH(i, o + vec2(1.2, 0.0)), churnH(i, o + vec2(0.0, 1.2))) * softM - h0;
        sl /= 1.2;
        vec2 tl = vec2(dot(o, uPD[i].xy), dot(o, vec2(-uPD[i].y, uPD[i].x))) / R;
        float wake = uPD[i].z > 0.0 ? smoothstep(0.4, 1.6, tl.x) * (1.0 - smoothstep(uPD[i].w * 0.4, uPD[i].w, tl.x)) * (1.0 - smoothstep(0.5, 1.5, abs(tl.y) + (n2.g - 0.5) * 0.8)) * min(1.0, uPD[i].z / 2.0) : 0.0;
        float amt = max((1.0 - smoothstep(max(uPC[i].y, 1.5) + 0.2, max(uPC[i].y, 1.5) + 1.1, q + (n2.r - 0.5) * 0.9)) * E.x, wake * 0.7 * E.x) * smoothstep(0.02, 0.5, G.a) * (1.0 - rmask);
        amt *= 1.0 - smoothstep(${f1(PIT.reach - 0.8)}, ${f1(PIT.reach)}, r / R);
        // Sand streams down the walls, crossfaded between two phases of its travel.
        float wall = (1.0 - smoothstep(uPB[i].z * 0.8, uPB[i].z * 1.2, q)) * smoothstep(0.5, 4.0, uPB[i].x);
        float ph0 = fract(E.w * 0.7), ph1 = fract(E.w * 0.7 + 0.5), bl = abs(ph0 * 2.0 - 1.0);
        vec2 go = rd * (smoothstep(0.0, 0.6, q) * E.y * 5.0);
        float flw = mix(texture2D(tN, (p + go * ph0) / 26.0).g, texture2D(tN, (p + go * ph1) / 26.0 + 0.37).g, bl);
        float grit = mix(texture2D(tN, (p + go * ph0 * 1.3) / 40.0).b, texture2D(tN, (p + go * ph1 * 1.3) / 40.0 + 0.5).b, bl);
        // Slide marks run straight downhill, fading out toward the middle.
        float gully = texture2D(tN, rd * 0.7 + vec2(q * 0.35 + uPA[i].w, ph0 * 0.0) + n3.r * 0.08 + n2.g * 0.3).g;
        gully = mix(0.5, gully, smoothstep(0.3, 1.1, q) * smoothstep(0.3, 0.7, n2.r + 0.1));
        vec4 cl = textureGrad(tA, vec3(p / 14.0 + 0.2, 3.0), gdx / 14.0, gdy / 14.0);
        vec2 cln = (textureGrad(tB, vec3(p / 14.0 + 0.2, 3.0), gdx / 14.0, gdy / 14.0).xy * 2.0 - 1.0) * vec2(1.0, -1.0);
        // Soft clods: slope of a noise heightfield.
        vec2 lu = p / 50.0 + 0.13;
        float l0 = textureLod(tN, lu, 2.5).r, l1 = textureLod(tN, lu + vec2(0.02, 0.0), 2.5).r, l2 = textureLod(tN, lu + vec2(0.0, 0.02), 2.5).r;
        // Fresh, loose sand turned up from below.
        vec3 lc = uSand * (0.88 + 0.22 * n1.r) * 0.95;
        lc = mix(lc, col, 0.35 * (1.0 - gmask));
        float stream = wall * (0.3 + 0.6 * min(E.y, 1.0));
        lc *= 1.0 + ((cl.r - 0.5) * 0.26 + (l0 - 0.5) * 0.16) * (1.0 - stream * 0.6);
        lc *= mix(1.0, 1.0 + 0.22 * (gully - 0.5) + (flw - 0.5) * (0.1 + 0.25 * min(E.y, 1.0)) + (grit - 0.5) * 0.15, stream);
        vec2 tng = vec2(-rd.y, rd.x);
        vec2 heaped = cln * 0.38 + vec2(l0 - l1, l0 - l2) * 1.8;
        vec2 ln = mix(heaped, tng * (gully - 0.5) * 0.4 + rd * (flw - 0.5) * 0.25 + heaped * 0.4, stream);
        col = mix(col, lc, amt);
        dn = mix(dn, ln, amt);
        gE *= 1.0 - amt;
        // Tremors run outward through the sand.
        if (E.z > 0.0) {
          float tw = E.z * softM * (1.0 - smoothstep(1.0, 3.2, q)) * smoothstep(0.25, 0.7, n2.g + n3.r * 0.4 - 0.15);
          float wv = sin(q * 10.0 - E.w * 10.0 + n2.r * 5.0 + n3.g * 1.5);
          dn += rd * wv * 0.16 * tw;
          col *= 1.0 + wv * 0.03 * tw;
        }
        // The crust splits over the rising head.
        if (Fc.w > 0.0) {
          float cr = texture2D(tN, o / R * 0.4 + uPA[i].w).a;
          float fis = smoothstep(0.97 - Fc.w * 0.12, 1.05, cr + (n3.g - 0.5) * 0.2) * (1.0 - smoothstep(0.4, 1.3, q)) * softM;
          col *= 1.0 - fis * 0.5;
        }
        // Deeper sand sees less sky.
        float deep = clamp(-h0 / max(4.0, uPB[i].x), 0.0, 1.0);
        col *= 1.0 - 0.5 * deep * deep * min(1.0, uPB[i].x / 8.0);
        // Shadow cast by the far side of the hollow.
        if (h0 < -0.2) {
          vec2 sd2 = normalize(uSun.xz);
          float rs = uSun.y / max(0.2, length(uSun.xz)), sh = 1.0;
          for (int j = 1; j <= 4; j++) {
            float t = R * (0.25 + float(j) * float(j) * 0.09);
            float hs = churnH(i, o + sd2 * t) * softM;
            sh = min(sh, clamp(1.0 - (hs - h0 - rs * t) / (1.0 + t * 0.12), 0.0, 1.0));
          }
          shadowT = min(shadowT, sh);
        }
        base = normalize(mix(base, vec3(0.0, 1.0, 0.0), amt * 0.8) + vec3(-sl.x, 0.0, -sl.y) * 1.35);
      }
    }
    gSh = shadowT;
    col *= occ * 1.15;
    diffuseColor.rgb = col;
    gN = normalize(base + vec3(dn.x, 0.0, dn.y));`;

  const STONE_HEAD = `
    varying vec4 vSt;`;
  const STONE_BODY = `
    vec3 q = vW;
    vec3 n = normalize(vWN);
    float steep = 1.0 - smoothstep(0.45, 0.8, n.y);
    bool isCliff = vSt.w > 1.5;
    vec4 n1 = texture2D(tN, q.xz / 410.0);
    vec4 n2 = texture2D(tN, q.xz / 97.0 + 0.37);
    float L = isCliff ? 2.0 : 1.0;
    vec2 tu = mat2(0.877, 0.479, -0.479, 0.877) * q.xz / 15.0;
    vec2 su = vec2((q.x + q.z * 0.7) / 14.0, -q.y / 10.0);
    vec4 a = mix(texture(tA, vec3(tu, L)), texture(tA, vec3(su, 4.0)), steep);
    vec2 ny = transpose(mat2(0.877, 0.479, -0.479, 0.877)) * ((texture(tB, vec3(tu, L)).xy * 2.0 - 1.0) * vec2(1.0, -1.0));
    vec2 nz = texture(tB, vec3(su, 4.0)).xy * 2.0 - 1.0;
    vec3 rc = uRock * mix(vec3(0.85, 0.86, 0.92), vec3(1.14, 1.05, 0.94), clamp(vSt.x * 0.6 + (n1.g - 0.2) * 0.8, 0.0, 1.0)) * (0.85 + 0.3 * n2.g);
    if (isCliff) rc = vec3(0.2, 0.13, 0.085) * (0.75 + vSt.x * 0.5);
    rc = warm(rc, a.b - 0.5) * clamp(1.0 + (a.r - 0.5) * 1.25, 0.4, 1.7) * 0.97;
    rc *= mix(0.66, 1.06, smoothstep(0.1, 0.8, a.g));
    rc *= 1.0 + sin(q.y * 6.0 + a.g * 4.0) * 0.1 * steep;
    float dust = (1.0 - steep) * vSt.z * smoothstep(0.3, 0.9, (1.0 - a.g) + n2.r * 0.4);
    rc = mix(rc, uSand * 0.72, clamp(dust, 0.0, 0.6));
    diffuseColor.rgb = rc * (0.5 + 0.5 * vSt.y);
    gN = normalize(n + vec3(ny.x, 0.0, ny.y) * (1.0 - steep) * 1.0 + vec3(nz.x, nz.y, -nz.x) * steep * 0.8);
    gR = 0.82; gE = vec3(0.0);`;

  // ---------- rock shapes ----------
  /** A fractured chunk: an irregular prism with a chipped, beveled top. Unit radius, y from -0.3 to 1. */
  function chunk(r, sides, taper, rough) {
    const ring = [];
    let a = r() * 6.28;
    const rad = [];
    for (let i = 0; i < sides; i++) {
      a += ((Math.PI * 2) / sides) * 1;
      const aa = a + (r() - 0.5) * (3.2 / sides);
      rad.push([aa, 0.62 + r() * 0.45, (r() - 0.5) * rough]);
    }
    const tiltX = (r() - 0.5) * 0.5, tiltZ = (r() - 0.5) * 0.5;
    const topY = (x, z, j) => 0.9 + x * tiltX + z * tiltZ + j;
    const lv = [
      { y: -0.35, s: 1.0 },
      { y: 0.5, s: 1 - taper * 0.4 },
      { y: 0.82, s: 1 - taper },
      { y: 1, s: (1 - taper) * 0.78 },
    ];
    for (const l of lv) {
      ring.push(rad.map(([aa, rr, j]) => {
        const k = rr * l.s * (0.9 + r() * 0.2);
        const x = Math.cos(aa) * k, z = Math.sin(aa) * k * 0.8;
        const y = l.y < 0 ? l.y : topY(x, z, j) * l.y + (r() - 0.5) * 0.08;
        return [x, y, z];
      }));
    }
    const tris = [];
    for (let l = 0; l < lv.length - 1; l++) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const A = ring[l][i], B = ring[l][j], C = ring[l + 1][i], E = ring[l + 1][j];
        // Angle grows from +x to +z, so outward faces wind A, C, B.
        tris.push(A, C, B, B, C, E);
      }
    }
    const c = [(r() - 0.5) * 0.3, topY(0, 0, 0.08), (r() - 0.5) * 0.3];
    for (let i = 0; i < sides; i++) tris.push(ring[3][i], c, ring[3][(i + 1) % sides]);
    return tris;
  }
  function pebble(r) {
    const n = 5;
    const ring = [], ring2 = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + r() * 0.6, k = 0.7 + r() * 0.4;
      ring.push([Math.cos(a) * k, -0.2, Math.sin(a) * k * 0.8]);
      const b = a + 0.4;
      ring2.push([Math.cos(b) * k * 0.68, 0.65 + r() * 0.3, Math.sin(b) * k * 0.55]);
    }
    const c = [0.1, 1.0, 0];
    const t = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      t.push(ring[i], ring2[i], ring[j], ring[j], ring2[i], ring2[j], ring2[i], c, ring2[j]);
    }
    return t;
  }

  // ---------- build ----------
  function build(THREE, map) {
    const t0 = performance.now();
    const T = D.config.terrain;
    const w = map.width, h = map.height;
    const TW = w + PAD * 2, TH = h + PAD * 2;
    const tile = (x, y) => map.tiles[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
    const C = 2; // coarse samples per tile
    const cw = TW * C, chh = TH * C;
    const coarse = (pred) => {
      const m = new Float32Array(cw * chh);
      for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) m[j * cw + i] = pred(tile(Math.floor(i / C) - PAD, Math.floor(j / C) - PAD)) ? 1 : 0;
      return m;
    };
    // Signed distance in meters, positive inside.
    const sdf = (m) => {
      const run = (inside) => {
        const d = new Float32Array(m.length);
        for (let i = 0; i < m.length; i++) d[i] = (m[i] > 0.5) === inside ? 1e4 : 0;
        for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
          const i = y * cw + x;
          let v = d[i];
          if (x > 0) v = Math.min(v, d[i - 1] + 1);
          if (y > 0) {
            v = Math.min(v, d[i - cw] + 1);
            if (x > 0) v = Math.min(v, d[i - cw - 1] + 1.414);
            if (x < cw - 1) v = Math.min(v, d[i - cw + 1] + 1.414);
          }
          d[i] = v;
        }
        for (let y = chh - 1; y >= 0; y--) for (let x = cw - 1; x >= 0; x--) {
          const i = y * cw + x;
          let v = d[i];
          if (x < cw - 1) v = Math.min(v, d[i + 1] + 1);
          if (y < chh - 1) {
            v = Math.min(v, d[i + cw] + 1);
            if (x < cw - 1) v = Math.min(v, d[i + cw + 1] + 1.414);
            if (x > 0) v = Math.min(v, d[i + cw - 1] + 1.414);
          }
          d[i] = v;
        }
        return d;
      };
      const a = run(true), b = run(false);
      const o = new Float32Array(m.length);
      for (let i = 0; i < o.length; i++) o[i] = clamp(m[i] > 0.5 ? a[i] - 0.5 : 0.5 - b[i], -14, 14) * (TILE / C);
      return blur(blur(o, cw, chh, 1), cw, chh, 1);
    };
    const rockD = sdf(coarse((t) => t === T.ROCK));
    // Erosion cuts notches and leaves spurs, held within half a tile of the true edge.
    for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) {
      const x = ((i + 0.5) / C - PAD) * TILE, z = ((j + 0.5) / C - PAD) * TILE, v = rockD[j * cw + i];
      if (Math.abs(v) < 30) rockD[j * cw + i] = v + clamp(fbm(x / 28 + 5, z / 28, 2) * 9, -3.5, 3.5) * (1 - sstep(15, 30, Math.abs(v)));
    }
    const cliffD = sdf(coarse((t) => t === T.CLIFF));
    const duneM = blur(blur(coarse((t) => t === T.DUNE), cw, chh, 4), cw, chh, 4);
    const samp = (f, n, m, per, x, z) => {
      const fx = clamp((x / TILE + PAD) * per - 0.5, 0, n - 1.001), fz = clamp((z / TILE + PAD) * per - 0.5, 0, m - 1.001);
      const ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz, i = iz * n + ix;
      const a = f[i] + (f[i + 1] - f[i]) * tx, b = f[i + n] + (f[i + n + 1] - f[i + n]) * tx;
      return a + (b - a) * tz;
    };
    const cd = (f, x, z) => samp(f, cw, chh, C, x, z);

    // Low-frequency fields at 5 m.
    const lo = (fn) => {
      const f = new Float32Array(cw * chh);
      for (let j = 0; j < chh; j++) for (let i = 0; i < cw; i++) f[j * cw + i] = fn(((i + 0.5) / C - PAD) * TILE, ((j + 0.5) / C - PAD) * TILE);
      return f;
    };
    const warpA = lo((x, z) => fbm(x / 160, z / 160, 2));
    const warpB = lo((x, z) => fbm(x / 70 + 40, z / 70, 2));
    const driftF = lo((x, z) => wfbm(x, z, 60, 20, 13, 3));
    const poolF = lo((x, z) => fbm(x / 34 + 90, z / 34, 3));
    const baseF = lo((x, z) => fbm(x / 120 + 7, z / 120 + 3, 2));

    // ---- fracture cells ----
    function cells(size, stretch, seed) {
      const ca = Math.cos(0.95), sa = Math.sin(0.95);
      const span = Math.max(TW, TH) * TILE * 2.2;
      const n = Math.ceil(span / size) + 4;
      const off = n >> 1;
      const px = new Float32Array(n * n), py = new Float32Array(n * n), id = new Float32Array(n * n), dc = new Float32Array(n * n).fill(NaN), r2 = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const k = j * n + i;
        px[k] = i + 0.02 + hash(i, j, seed) * 0.96;
        py[k] = j + 0.02 + hash(j, i, seed + 1) * 0.96;
        id[k] = hash(i, j, seed + 2);
        r2[k] = hash(i, j, seed + 3);
      }
      const out = { k: 0, edge: 0, lx: 0, ly: 0, d: 0, r: 0, r2: 0 };
      const ks = new Int32Array(9);
      const world = (u, v) => { const a = (u - off) * size * stretch, b = (v - off) * size; return [a * ca + b * sa, -a * sa + b * ca]; };
      out.world = (k) => world(px[k], py[k]);
      /** Outline of one cell in world space. */
      out.poly = (k) => {
        let P = [[-2, -2], [2, -2], [2, 2], [-2, 2]].map(([a, b]) => [px[k] + a, py[k] + b]);
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
          if (!i && !j) continue;
          const o = k + j * n + i, nx = px[o] - px[k], ny = py[o] - py[k], mx = (px[o] + px[k]) / 2, my = (py[o] + py[k]) / 2;
          const Q = [];
          for (let m = 0; m < P.length; m++) {
            const A = P[m], B = P[(m + 1) % P.length];
            const da = (A[0] - mx) * nx + (A[1] - my) * ny, db = (B[0] - mx) * nx + (B[1] - my) * ny;
            if (da <= 0) Q.push(A);
            if (da * db < 0) { const t = da / (da - db); Q.push([mix(A[0], B[0], t), mix(A[1], B[1], t)]); }
          }
          P = Q;
        }
        return P.map((q) => world(q[0], q[1]));
      };
      out.find = (x, z, field) => {
        const u = ((x * ca - z * sa) / size) / stretch + off, v = (x * sa + z * ca) / size + off;
        const iu = Math.floor(u), iv = Math.floor(v);
        let best = 1e9, bk = 0, c = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const k = (iv + j) * n + iu + i;
          const dx = px[k] - u, dy = py[k] - v, d = dx * dx + dy * dy;
          ks[c++] = k;
          if (d < best) (best = d), (bk = k);
        }
        // Distance to the nearest cell wall.
        let e = 9;
        const bx = px[bk], by = py[bk];
        for (let q = 0; q < 9; q++) {
          const k = ks[q];
          if (k === bk) continue;
          let dx = px[k] - bx, dy = py[k] - by;
          const l = Math.sqrt(dx * dx + dy * dy) || 1;
          dx /= l; dy /= l;
          const dd = ((bx + px[k]) / 2 - u) * dx + ((by + py[k]) / 2 - v) * dy;
          if (dd < e) e = dd;
        }
        if (dc[bk] !== dc[bk]) {
          const a = (bx - off) * size * stretch, b = (by - off) * size;
          dc[bk] = cd(field, a * ca + b * sa, -a * sa + b * ca);
        }
        out.k = bk; out.edge = e * size; out.lx = u - bx; out.ly = v - by; out.d = dc[bk]; out.r = id[bk]; out.r2 = r2[bk];
        return out;
      };
      return out;
    }
    const slabs = cells(6.8, 1.45, 11);
    const blocks = cells(13, 1.3, 31);
    const crags = cells(9, 1.4, 51);

    // ---- the field ----
    const fw = TW * S, fh = TH * S;
    const N = fw * fh;
    const H = new Float32Array(N); // drawn height
    const GAP = new Float32Array(N).fill(-4);
    const SCR = new Float32Array(N), TONE = new Float32Array(N), CLF = new Float32Array(N), CREST = new Float32Array(N), JOINT = new Float32Array(N);
    const HARD = new Uint8Array(N); // ground a sandworm cannot break
    const SAND = new Float32Array(N), EXPO = new Float32Array(N), COV = new Uint8Array(N), LIFT = new Float32Array(N);
    const step = TILE / S;
    const toW = (i) => (i + 0.5) * step - PAD * TILE;

    const seen = new Map();
    const PLATE = 11;
    const edgeShift = (r1, br) => (r1 - 0.5) * 3 + (br - 0.5) * 7 + 2;
    const capOf = (b2, r1) => 1 + b2 * 6 + (r1 - 0.5) * 3;
    const levelOf = (cdist, cap, r1) => (cdist > cap ? 1 : 0.38 + r1 * 0.3);
    const isLone = (cdist, r2) => cdist < -4 && cdist > -11 && r2 > 0.93;
    // Depth to which the shelf is broken into loose plates varies along the edge.
    const bandAt = (x, z) => clamp(6 + gn(x / 35 + 44, z / 35) * 22, 1, PLATE);
    for (let j = 0; j < fh; j++) {
      const z = toW(j);
      for (let i = 0; i < fw; i++) {
        const x = toW(i), k = j * fw + i;
        const d = cd(rockD, x, z), dc = cd(cliffD, x, z);
        const wa = cd(warpA, x, z), wb = cd(warpB, x, z);
        const du = cd(duneM, x, z);

        // Transverse dunes: long gentle windward ramps and short steep slip faces.
        const along = x * WX + z * WZ, across = z * WX - x * WZ;
        const ph = along / 52 + wa * 1.1 + wb * 0.18 + Math.sin(across / 30 + wa * 3) * 0.1;
        const f = ph - Math.floor(ph);
        const prof = f < 0.66 ? Math.pow(f / 0.66, 1.5) : 1 - (f - 0.66) / 0.34;
        const ph2 = (along * 0.8 + across * 0.6) / 31 + wb * 1.2 + wa;
        const f2 = ph2 - Math.floor(ph2);
        const prof2 = f2 < 0.7 ? Math.pow(f2 / 0.7, 1.4) : 1 - (f2 - 0.7) / 0.3;
        const amp = sat(0.55 + wb * 1.6) ;
        const near = sstep(-45, -8, Math.max(d, dc));
        const swell = cd(baseF, x, z) * 1.6;
        const duneH = (prof * (0.5 + du * 3.0) * (0.35 + amp * 0.9) + prof2 * (0.25 + du * 0.9) * (1.1 - amp * 0.7)) * (1 - near * 0.85);
        let sand = swell * (1 - near) + duneH - 0.1;
        CREST[k] = sat(prof * (0.25 + du * 0.9) * (1 - near));
        let y = sand;
        TONE[k] = 0.5;

        if (d > -40) {
          const dr = cd(driftF, x, z);
          const drift = sstep(0.0, 0.38, dr);
          // Which way the edge faces the wind: sand banks up on both faces, talus fans out elsewhere.
          let rock = -20, jt = 0, tone = 0.5;
          const nse = gn(x / 7 + 3, z / 7) ;
          let e = d;
          if (d > -14) {
            const wx = x + gn(x / 5, z / 5 + 50) * 1.6, wz = z + gn(x / 5 + 80, z / 5) * 1.6;
            const c = slabs.find(wx, wz, rockD);
            const r1 = c.r, r2v = c.r2, cEdge = c.edge, lx = c.lx, ly = c.ly, cdist = c.d;
            const b = blocks.find(wx, wz, rockD);
            if (!seen.has(c.k)) seen.set(c.k, [cdist, r1, r2v]);
            e = cdist + edgeShift(r1, b.r);
            // A few detached remnants survive just offshore.
            const lone = isLone(cdist, r2v);
            const ang = r2v * 6.283;
            const tilt = lx * Math.cos(ang) + ly * Math.sin(ang);
            const inner = sstep(6, 18, cdist);
            // Two benches: a capstone scarp set back from a lower, broken apron.
            const capAt = capOf(b.r2, r1);
            const level = levelOf(cdist, capAt, r1);
            let top = SHELF * level + (r1 - 0.5) * mix(0.6, 0.1, inner) + tilt * mix(0.8, 0.12, inner) + (b.r2 - 0.5) * 0.4 * (1 - inner * 0.5);
            const pool = cd(poolF, x, z);
            if (b.r2 > 0.82 && cdist > 10) top += sstep(0.82, 0.9, b.r2) * 0.8 * (0.5 + r1 * 0.8);
            const jw = mix(1.5, 0.9, inner);
            const open = sat(0.3 + wb * 3 + (r2v - 0.5));
            jt = (1 - sstep(0.0, jw, cEdge)) * mix(1, 0.5 * open, inner);
            const bigJ = (1 - sstep(0.0, 1.4, b.edge)) * sat(0.3 + pool * 2.5);
            jt = Math.max(jt, bigJ * 0.6);
            rock = top - jt * mix(0.6, 0.12, inner) + nse * 0.15 + sstep(0, 1.2, cEdge) * 0.12;
            if (lone) rock = -2;
            else rock -= Math.max(0, 0.6 - e) * 3;
            // Along the margin the rock is built from solid plates; the ground beneath sinks to carry them.
            if (cdist < bandAt(x, z) + 1 && !lone) rock = d > 2 ? Math.min(rock, top) - 0.7 : -3;
            tone = sat(0.5 + (b.r2 - 0.5) * 0.6 + (r1 - 0.5) * 0.3) ;
            // Smooth height of the shelf, for the sand that lies over it.
            const base = SHELF * mix(0.5, 1, sstep(2, 12, d));
            const streak = gn(along / 30 + 9, across / 7) * 1.6;
            const reach = 8 + drift * 16 + streak * 6;
            const over = (1 - sstep(0, reach, d)) * drift;
            const poolK = sstep(0.2, 0.42, pool + dr * 0.4);
            const fill = base - 0.55 + poolK * 0.7 + over * 1.25 + streak * 0.4;
            const ramp = mix(sand, SHELF * 0.75, sstep(-18, 2, d + streak * 3));
            const foot = sand + sstep(-10, 2, d) * 0.35;
            const s2 = d < 2 ? Math.max(mix(foot, ramp, drift), d > -3 ? mix(foot, fill, sstep(-3, 2, d)) : -9) : mix(Math.max(fill, mix(foot, ramp, drift)), fill, sstep(2, 8, d));
            sand = Math.max(sand, s2);

          } else {
            const ramp = mix(sand, SHELF * 0.75, sstep(-18, 2, d));
            sand += (ramp - sand) * drift;
          }
          const g = rock - sand;
          GAP[k] = clamp(g, -4, 4);
          EXPO[k] = 1 - drift;
          JOINT[k] = jt;
          TONE[k] = tone;
          if (g > -0.3 || d > 1.5) HARD[k] = 1;
          // Talus apron: wide below bare ledges, broken into chutes.
          const chute = sat(0.55 + fbmLod(x, z) );
          SCR[k] = sat(sstep(-12 - 8 * sat(gn(x / 40, z / 40 + 5) * 3 + 0.3), 3, d + (chute - 0.5) * 8) * (0.25 + 0.8 * (1 - drift)) * (0.6 + chute * 0.7));
          SCR[k] = Math.max(SCR[k], 0.8 * (1 - drift * 0.8) * sstep(-6, 1, d));
          if (d > 6) SCR[k] = Math.max(SCR[k] * (1 - sstep(6, 11, d)), (1 - sstep(0, 0.3, -g)) * 0.45 * (1 - drift * 0.8));
          y = Math.max(sand, rock);
        }
        SAND[k] = sand;

        if (dc > -24) {
          const wx = x + gn(x / 9, z / 9) * 3, wz = z + gn(x / 9 + 20, z / 9) * 3;
          const c = crags.find(wx, wz, cliffD);
          const e = clamp(mix(dc, c.d, 0.6) + (c.r - 0.5) * 3, dc - 3, dc + 3);
          const rise = sstep(-3, 5, e);
          // Terraced escarpment.
          const tr = rise * 4 + c.r2 * 0.8;
          const fl = Math.floor(tr);
          const terr = (fl + sstep(0.55, 1, tr - fl)) / 4;
          const cragH = 7 + wa * 5 + wb * 3;
          const ridge = 1 - Math.abs(gn(x / 14, z / 14 + 9)) * 2.2;
          // The southern rim stays lower so it hides less of the map.
          const low = 1 - 0.35 * sstep(h * TILE - 25, h * TILE, z);
          const hh = Math.max(0, terr) * cragH * low + rise * (2.2 + c.r * 1.4 + ridge * 2.0) + rise * (c.lx * 0.8);
          SCR[k] = Math.max(SCR[k], sstep(-14, 0, dc) * 0.95);
          if (hh > 0.05) {
            const cy = y * (1 - rise) + hh + 0.3;
            if (cy > y) {
              y = cy;
              CLF[k] = sat(0.35 + hh * 0.5);
              JOINT[k] = (1 - sstep(0.1, 1.4, c.edge)) * 0.5;
            }
          }
        }
        H[k] = y;
        if (dc > -2.5 || CLF[k] > 0) HARD[k] = 1;
      }
    }
    const fidx = (v) => Math.floor((v + PAD * TILE) / step);
    /** Mark the cells inside a convex-ish outline as hard. */
    function harden(poly) {
      let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      for (const [x, z] of poly) (a0 = Math.min(a0, x)), (a1 = Math.max(a1, x)), (b0 = Math.min(b0, z)), (b1 = Math.max(b1, z));
      for (let j = Math.max(0, fidx(b0)); j <= Math.min(fh - 1, fidx(b1)); j++) for (let i = Math.max(0, fidx(a0)); i <= Math.min(fw - 1, fidx(a1)); i++) {
        const x = toW(i), z = toW(j);
        let ins = false;
        for (let m = 0, l = poly.length - 1; m < poly.length; l = m++) {
          const A = poly[m], B = poly[l];
          if (A[1] > z !== B[1] > z && x < ((B[0] - A[0]) * (z - A[1])) / (B[1] - A[1]) + A[0]) ins = !ins;
        }
        if (ins) HARD[j * fw + i] = 1;
      }
    }
    function fbmLod(x, z) {
      return (gn(x / 18 + 31, z / 18) + gn(x / 6, z / 6 + 31) * 0.5) * 1.2;
    }
    const at = (f, x, z) => samp(f, fw, fh, S, x, z);

    // ---- broken rock ----
    const r = rng(9001);
    const shapes = Array.from({ length: 8 }, (_, i) => chunk(r, 5 + (i % 3), 0.12 + r() * 0.2, 0.3));
    const flat = Array.from({ length: 6 }, (_, i) => chunk(r, 5 + (i % 2), 0.06, 0.18));
    const pebbs = Array.from({ length: 5 }, () => pebble(r));
    const props = [];
    const CH = 24; // tiles per chunk
    const ncx = Math.ceil(TW / CH), ncy = Math.ceil(TH / CH);
    const bins = Array.from({ length: ncx * ncy }, () => []);
    const put = (shape, x, z, sx, sy, sz, yaw, pitch, roll, sink, dust, kind, cast) => {
      const y = Math.max(at(H, x, z), (at(H, x + 1.5, z + 1.5) + at(H, x - 1.5, z - 1.5)) / 2) - sink * sy;
      push({ shape, x, y, z, sx, sy, sz, yaw, pitch, roll, dust, kind: kind || 0, tone: r(), cast, ext: sx * 0.7 });
    };
    const push = (P) => {
      const i0 = Math.floor((P.x / TILE + PAD) / CH), j0 = Math.floor((P.z / TILE + PAD) / CH);
      if (i0 < 0 || j0 < 0 || i0 >= ncx || j0 >= ncy) return;
      bins[j0 * ncx + i0].push(P);
      props.push(P);
      // Boulders stay put; loose rubble goes down with the sand.
      if (P.kind !== 1 && P.sx >= (P.kind === 2 ? 2.2 : 3)) harden(Array.from({ length: 8 }, (_, i) => [P.x + Math.cos(i * 0.785) * P.sx * 0.9, P.z + Math.sin(i * 0.785) * P.sx * 0.9]));
    };
    const pickS = (a) => a[Math.floor(r() * a.length)];
    const grad = (f, x, z) => Math.atan2(cd(f, x, z + 4) - cd(f, x, z - 4), cd(f, x + 4, z) - cd(f, x - 4, z));
    const x0 = -PAD * TILE + 20, x1 = (w + PAD) * TILE - 20, z1 = (h + PAD) * TILE - 20;

    /** A solid plate of bedrock filling one fracture cell. */
    const plate = (poly, cx, cz, top, foot, tiltA, tiltK, inset, tone, dust) => {
      const n = poly.length;
      const rad = Math.max(1, Math.hypot(poly[0][0] - cx, poly[0][1] - cz));
      const tx = Math.cos(tiltA) * tiltK, tz = Math.sin(tiltA) * tiltK;
      const yAt = (x, z) => top + x * tx + z * tz;
      const ring = [];
      for (let i = 0; i < n; i++) {
        const A = poly[i], B = poly[(i + 1) % n];
        for (const t of [0.04, 0.35, 0.68]) {
          let x = (mix(A[0], B[0], t) - cx) * inset, z = (mix(A[1], B[1], t) - cz) * inset;
          const j = 1 + (r() - 0.55) * (t === 0.04 ? 0.1 : 0.26);
          ring.push([x * j, z * j]);
        }
      }
      harden(ring.map(([x, z]) => [cx + x * 1.05, cz + z * 1.05]));
      const bev = 0.2 + r() * 0.3;
      const bi = 0.9;
      const L = [
        ring.map(([x, z]) => [x * 1.03, foot - top, z * 1.03, 0.15]),
        ring.map(([x, z]) => [x * (0.97 + r() * 0.07), (foot - top) * 0.45 + (x * tx + z * tz) * 0.5, z * (0.97 + r() * 0.07), 0.6]),
        ring.map(([x, z]) => { const k = 0.93 + r() * 0.08; return [x * k, yAt(x, z) - top - bev - r() * 0.25, z * k, 0.85]; }),
        ring.map(([x, z]) => { const q = bi - r() * 0.1; return [x * q, yAt(x * q, z * q) - top + (r() - 0.5) * 0.25, z * q, 1]; }),
      ];
      const tris = [];
      const m = ring.length;
      for (let l = 0; l < 3; l++) for (let i = 0; i < m; i++) {
        const a = L[l][i], b = L[l][(i + 1) % m], c = L[l + 1][i], e = L[l + 1][(i + 1) % m];
        tris.push(a, c, b, b, c, e);
      }
      const c0 = [(r() - 0.5) * rad * 0.4, 0, (r() - 0.5) * rad * 0.4, 1];
      c0[1] = yAt(c0[0], c0[2]) - top + 0.1;
      const mid = L[3].map((q) => [q[0] * 0.6, yAt(q[0] * 0.6, q[2] * 0.6) - top + (r() - 0.4) * 0.3, q[2] * 0.6, 1]);
      for (let i = 0; i < m; i++) { const j2 = (i + 1) % m; tris.push(L[3][i], mid[i], L[3][j2], L[3][j2], mid[i], mid[j2], mid[i], c0, mid[j2]); }
      push({ shape: tris, x: cx, y: top, z: cz, sx: 1, sy: 1, sz: 1, yaw: 0, pitch: 0, roll: 0, dust, kind: 1, tone, cast: true, ext: rad * 0.6 });
    };
    for (const [k, [cdist, r1, r2v]] of seen) {
      if (cdist >= PLATE + 2 || cdist < -12) continue;
      const [cx, cz] = slabs.world(k);
      const lone = isLone(cdist, r2v);
      const B0 = blocks.find(cx, cz, rockD), br = B0.r, b2 = B0.r2;
      const e = cdist + edgeShift(r1, br);
      if ((cdist >= bandAt(cx, cz) + 2 || e <= 0.3 || (cdist < 0 && hash(k, 7, 3) < 0.18)) && !lone) continue;
      if (cd(cliffD, cx, cz) > -6) continue;
      const cap = capOf(b2, r1), hi = cdist > cap;
      // Plates of one block share a tilt, so they read as one fractured bed.
      let top = SHELF * levelOf(cdist, cap, r1) + (r1 - 0.5) * (hi ? 0.25 : 0.7) + (b2 - 0.5) * 0.45 + 0.05 - Math.max(0, cdist - bandAt(cx, cz)) * 0.15;
      const poly = slabs.poly(k);
      const groundY = at(SAND, cx, cz);
      let inset = hi ? 0.98 + r() * 0.03 : 0.8 + r() * 0.15, tiltK = hi ? 0.02 + r() * 0.04 : 0.06 + r() * 0.12;
      const tiltA = hi ? br * 6.28 + (r() - 0.5) : r2v * 6.283;
      if (lone) (top = groundY + 0.4 + r1 * 0.9), (inset = 0.5 + r1 * 0.25), (tiltK = 0.15);
      else if (!hi) inset = 0.6 + r() * 0.4;
      if (top < groundY - 0.5) continue;
      const tone = sat(0.5 + (b2 - 0.5) * 0.6 + (r1 - 0.5) * 0.25);
      const dust = 0.12 + (1 - at(EXPO, cx, cz)) * 0.4 + (hi ? 0 : 0.1);
      if (!lone && r2v < (hi ? 0.2 : 0.65) && poly.length > 3) {
        // Broken across into pieces that have slipped apart.
        const h2 = poly.length >> 1;
        for (const half of [poly.slice(0, h2 + 1), poly.slice(h2).concat([poly[0]])]) {
          let mx = 0, mz = 0;
          for (const q of half) (mx += q[0] / half.length), (mz += q[1] / half.length);
          plate(half, mx, mz, top + (r() - 0.6) * 0.6, groundY - 1.5, r() * 6.28, tiltK + 0.06, inset * 0.92, tone, dust);
        }
      } else {
        plate(poly, cx, cz, top, Math.min(groundY, top) - 1.6, tiltA, tiltK, inset, tone, dust);
        // A surviving upper bed sits on some plates.
        if (r() < 0.4) plate(poly.map(([x, z]) => [mix(cx, x, 0.55 + r() * 0.25) + (poly[1][0] - cx) * 0.25, mix(cz, z, 0.6) + (poly[1][1] - cz) * 0.25]), cx + (poly[1][0] - cx) * 0.25, cz + (poly[1][1] - cz) * 0.25, top + 0.35 + r() * 0.5, top - 0.8, tiltA, tiltK, inset, tone, dust);
      }
      for (let z = cz - 5; z <= cz + 5; z += step) for (let x = cx - 5; x <= cx + 5; x += step) {
        const kk = Math.floor((z + PAD * TILE) / step) * fw + Math.floor((x + PAD * TILE) / step);
        if (Math.hypot(x - cx, z - cz) < 3 * inset && kk >= 0 && kk < N) (COV[kk] = 1), (LIFT[kk] = Math.max(LIFT[kk], top));
      }
      // Rubble shed off the outer plates.
      if (cdist < 6) {
        const up = grad(rockD, cx, cz);
        const cnt = Math.floor(r() * 6 * (0.3 + at(EXPO, cx, cz)));
        for (let q = 0; q < cnt; q++) {
          const a = up + Math.PI + (r() - 0.5) * 2.2, dist = 5 + r() * r() * 12 + r() * 2;
          const s = 0.5 + Math.pow(r(), 2) * 1.8 * (1.2 - dist / 16);
          put(pickS(r() < 0.6 ? flat : shapes), cx + Math.cos(a) * dist, cz + Math.sin(a) * dist, s * 1.4, 0.35 + s * (0.3 + r() * 0.35), s, 0.95 + (r() - 0.5) * 1.6, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5, 0.3, 0.1, 0, s > 0.8);
        }
      }
    }

    // Ledge blocks and slabs.
    const G1 = 3.2;
    for (let z = x0; z < z1; z += G1) for (let x = x0; x < x1; x += G1) {
      const px = x + r() * G1, pz = z + r() * G1;
      const d = cd(rockD, px, pz);
      const dc = cd(cliffD, px, pz);
      if (dc > -9 && dc < 30) {
        if (r() < (dc < 10 && dc > -4 ? 0.12 : 0.015)) {
          const s = 1.8 + Math.pow(r(), 2) * 4.5;
          put(pickS(shapes), px, pz, s * 1.2, s * (0.6 + r() * 0.7), s, r() * 6.28, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5, 0.35, 0.12, 2, true);
        }
        continue;
      }
      if (dc > -12 || d < PLATE || d > 40) continue;
      const g = at(GAP, px, pz), q = r();
      if (g > 0.1) {
        const cl = gn(px / 30 + 71, pz / 30);
        if (cl > 0.28 && q < 0.3) {
          const s = 1 + r() * 2.2;
          put(pickS(flat), px, pz, s * 1.5, 0.25 + s * 0.22, s, 0.95 + (r() - 0.5) * 0.8, (r() - 0.5) * 0.25, (r() - 0.5) * 0.25, 0.3, 0.25, 0, true);
        } else if (q > 0.985) {
          const s = 0.8 + r() * 1.2;
          put(pickS(shapes), px, pz, s, s * 0.5, s * 0.8, r() * 6.28, 0.1, 0.1, 0.35, 0.3, 0, true);
        }
      }
    }
    // Scree: many small stones thinning out from the foot of each ledge.
    const G2 = 1.5;
    for (let z = x0; z < z1; z += G2) for (let x = x0; x < x1; x += G2) {
      const i = Math.floor((x + PAD * TILE) / step), j = Math.floor((z + PAD * TILE) / step), k = j * fw + i;
      if (COV[k]) continue;
      const sc = SCR[k];
      if (sc < 0.08 || GAP[k] > 0.4 || CLF[k] > 0.6) continue;
      if (r() > sc * sc * 0.6) continue;
      const px = x + r() * G2, pz = z + r() * G2;
      const s = 0.3 + Math.pow(r(), 3) * (0.3 + sc * 0.8);
      put(pickS(s > 0.75 ? shapes : pebbs), px, pz, s * 1.2, s * (0.5 + r() * 0.5), s, r() * 6.28, (r() - 0.5) * 0.6, (r() - 0.5) * 0.6, 0.2, 0.08, cd(cliffD, px, pz) > -10 ? 2 : 0, s > 0.9);
    }
    // Wind tails in the lee of larger fallen blocks.
    for (const P of props) {
      if (P.sx < 1.4 || cd(rockD, P.x, P.z) > 0 || P.kind) continue;
      const len = P.sx * 4;
      for (let t = 0.5; t < len; t += step * 0.8) {
        const fall = 1 - t / len;
        const half = P.sz * (0.4 + fall * 0.6);
        for (let c = -half; c <= half; c += step * 0.8) {
          const x = P.x + WX * t - WZ * c, z = P.z + WZ * t + WX * c;
          const i = Math.floor((x + PAD * TILE) / step), j = Math.floor((z + PAD * TILE) / step), k = j * fw + i;
          if (k < 0 || k >= N) continue;
          const add = P.sy * 0.6 * fall * (1 - (c / half) ** 2);
          const ny = SAND[k] + add;
          if (ny > H[k]) H[k] = ny;
          GAP[k] = Math.min(GAP[k], GAP[k] - add * 0.3);
          SCR[k] *= 1 - sat(add * 3) * 0.5;
        }
      }
    }

    // ---- bake into textures ----
    const wide = blur(blur(H, fw, fh, 3), fw, fh, 3);
    const tight = blur(H, fw, fh, 1), soft = blur(blur(tight, fw, fh, 1), fw, fh, 1);
    const F8 = new Uint8Array(N * 4), G8 = new Uint8Array(N * 4), R16 = new Uint16Array(N * 4);
    const half = THREE.DataUtils.toHalfFloat;
    // Meters of open sand to the nearest hard ground.
    const ROOM = new Float32Array(N);
    for (let k = 0; k < N; k++) ROOM[k] = HARD[k] ? 0 : 1e4;
    for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) {
      const k = j * fw + i;
      let v = ROOM[k];
      if (!v) continue;
      if (i > 0) v = Math.min(v, ROOM[k - 1] + 1);
      if (j > 0) {
        v = Math.min(v, ROOM[k - fw] + 1);
        if (i > 0) v = Math.min(v, ROOM[k - fw - 1] + 1.414);
        if (i < fw - 1) v = Math.min(v, ROOM[k - fw + 1] + 1.414);
      }
      ROOM[k] = v;
    }
    for (let j = fh - 1; j >= 0; j--) for (let i = fw - 1; i >= 0; i--) {
      const k = j * fw + i;
      let v = ROOM[k];
      if (!v) continue;
      if (i < fw - 1) v = Math.min(v, ROOM[k + 1] + 1);
      if (j < fh - 1) {
        v = Math.min(v, ROOM[k + fw] + 1);
        if (i > 0) v = Math.min(v, ROOM[k + fw - 1] + 1.414);
        if (i < fw - 1) v = Math.min(v, ROOM[k + fw + 1] + 1.414);
      }
      ROOM[k] = v;
    }
    for (let k = 0; k < N; k++) ROOM[k] = Math.min(80, ROOM[k] * step);
    const SOFT = blur(blur(ROOM.map((v) => sat((v - 2) / PIT.soft)), fw, fh, 2), fw, fh, 1);
    for (let j = 0; j < fh; j++) for (let i = 0; i < fw; i++) {
      const k = j * fw + i;
      const HN = GAP[k] < -1 && CLF[k] === 0 ? soft : H;
      const l = HN[i > 0 ? k - 1 : k], rr = HN[i < fw - 1 ? k + 1 : k], u = HN[j > 0 ? k - fw : k], dn = HN[j < fh - 1 ? k + fw : k];
      const rocky = GAP[k] > -0.5 || CLF[k] > 0;
      // Low relief is exaggerated in the shading so dunes read from above.
      const ex = CLF[k] > 0 ? 1.0 : mix(1.9, 1.6, sstep(-1.5, 0, GAP[k]));
      let nx = (-(rr - l) / (2 * step)) * ex, nz = (-(dn - u) / (2 * step)) * ex;
      const nl = Math.hypot(nx, nz, 1);
      const occ = clamp(1 + (H[k] - wide[k]) * 0.35 + (H[k] - tight[k]) * 0.4, 0.55, 1.12);
      F8[k * 4] = sstep(-2, 12, cd(rockD, toW(i), toW(j))) * 255;
      F8[k * 4 + 1] = SCR[k] * 255;
      F8[k * 4 + 2] = TONE[k] * 255;
      F8[k * 4 + 3] = clamp(occ / 1.15, 0, 1) * 255;
      G8[k * 4] = CLF[k] * 255;
      G8[k * 4 + 1] = CREST[k] * 255;
      G8[k * 4 + 2] = JOINT[k] * 255;
      G8[k * 4 + 3] = HARD[k] ? 0 : SOFT[k] * 255;
      R16[k * 4] = half(H[k]);
      R16[k * 4 + 1] = half(clamp(GAP[k], -2, 2));
      R16[k * 4 + 2] = half(nx / nl);
      R16[k * 4 + 3] = half(nz / nl);
    }
    const tex = (data, tw, th, type) => {
      const t = new THREE.DataTexture(data, tw, th, THREE.RGBAFormat, type || THREE.UnsignedByteType);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.needsUpdate = true;
      return t;
    };
    const mapData = new Uint8Array(w * h * 4);
    const tMap = tex(mapData, w, h);
    const ST = sharedTex(THREE);
    const U = {
      tA: { value: ST.A }, tB: { value: ST.B }, tN: { value: ST.noise }, tMap: { value: tMap },
      tF: { value: tex(F8, fw, fh) }, tG: { value: tex(G8, fw, fh) }, tRel: { value: tex(R16, fw, fh, THREE.HalfFloatType) },
      uField: { value: new THREE.Vector4(fw, fh, TILE, PAD) },
      uMap: { value: new THREE.Vector2(w * TILE, h * TILE) },
      uSand: { value: new THREE.Vector3(0.47, 0.335, 0.21) },
      uRock: { value: new THREE.Vector3(0.25, 0.2, 0.16) },
      uFogOn: { value: 0 },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uPits: { value: 0 },
    };
    for (const k of 'ABCDEFG') U['uP' + k] = { value: Array.from({ length: PITS }, () => new THREE.Vector4()) };
    const ground = patch(new THREE.MeshStandardMaterial({ roughness: 1 }), 'cmd-ground', U, '', '', TERRAIN_HEAD, TERRAIN_BODY, GROUND_LIFT);

    const stone = patch(new THREE.MeshStandardMaterial({ roughness: 1 }), 'cmd-stone', U, 'attribute vec4 st; varying vec4 vSt;', 'vSt = st;', STONE_HEAD, STONE_BODY, STONE_LIFT);
    const sunk = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    sunk.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + CHURN_VHEAD).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + GROUND_LIFT);
    };

    // ---- meshes ----
    const group = new THREE.Group();
    group.name = 'cmd-terrain';
    const mh = blur(H, fw, fh, 1);
    const heightAt = (x, z) => at(mh, x, z);
    const per = (CH * S) / M;
    const vs = step * M;
    for (let cj = 0; cj < ncy; cj++) for (let ci = 0; ci < ncx; ci++) {
      const nx = Math.min(per, (fw - ci * CH * S) / M), nz = Math.min(per, (fh - cj * CH * S) / M);
      const pos = new Float32Array((nx + 1) * (nz + 1) * 3), nor = new Float32Array(pos.length);
      for (let b = 0; b <= nz; b++) for (let a = 0; a <= nx; a++) {
        const x = (ci * per + a) * vs - PAD * TILE, z = (cj * per + b) * vs - PAD * TILE, o = (b * (nx + 1) + a) * 3;
        pos[o] = x; pos[o + 1] = heightAt(x, z); pos[o + 2] = z;
        nor[o + 1] = 1;
      }
      const idx = [];
      for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) {
        const i = b * (nx + 1) + a;
        idx.push(i, i + nx + 1, i + 1, i + 1, i + nx + 1, i + nx + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, ground);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.customDepthMaterial = sunk;
      group.add(mesh);

      const bin = bins[cj * ncx + ci];
      for (const cast of [true, false]) {
        const list = bin.filter((P) => P.cast === cast);
        if (!list.length) continue;
        let cnt = 0;
        for (const P of list) cnt += P.shape.length;
        const P3 = new Float32Array(cnt * 3), N3 = new Float32Array(cnt * 3), A4 = new Float32Array(cnt * 4);
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(0, 0, 0, 'YXZ'), v = new THREE.Vector3(), sc = new THREE.Vector3(), tr = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
        let o = 0;
        for (const P of list) {
          m4.compose(new THREE.Vector3(P.x, P.y, P.z), q.setFromEuler(eu.set(P.pitch, P.yaw, P.roll)), sc.set(P.sx, P.sy, P.sz));
          P.arr = P3; P.start = o; P.n = P.shape.length;
          for (let t = 0; t < P.shape.length; t += 3) {
            for (let c = 0; c < 3; c++) tr[c].fromArray(P.shape[t + c]).applyMatrix4(m4);
            e1.subVectors(tr[1], tr[0]); e2.subVectors(tr[2], tr[0]);
            v.crossVectors(e1, e2).normalize();
            for (let c = 0; c < 3; c++) {
              const s = P.shape[t + c];
              P3[o * 3] = tr[c].x; P3[o * 3 + 1] = tr[c].y; P3[o * 3 + 2] = tr[c].z;
              // A touch of rounding keeps facets from looking like cut gems.
              const l = Math.hypot(s[0], s[1], s[2]) || 1;
              const soft = P.kind === 1 ? 0.0 : 0.35;
              N3[o * 3] = v.x + (s[0] / l) * soft; N3[o * 3 + 1] = v.y + (s[1] / l) * soft; N3[o * 3 + 2] = v.z + (s[2] / l) * soft;
              A4[o * 4] = P.tone; A4[o * 4 + 1] = s.length > 3 ? s[3] : sat(s[1] * 1.3 + 0.1); A4[o * 4 + 2] = P.dust; A4[o * 4 + 3] = P.kind;
              o++;
            }
          }
        }
        const sg = new THREE.BufferGeometry();
        sg.setAttribute('position', new THREE.BufferAttribute(P3, 3));
        sg.setAttribute('normal', new THREE.BufferAttribute(N3, 3));
        sg.setAttribute('st', new THREE.BufferAttribute(A4, 4));
        sg.computeBoundingSphere();
        for (const P of list) (P.attr = sg.attributes.position);
        const sm = new THREE.Mesh(sg, stone);
        sm.castShadow = cast;
        sm.receiveShadow = true;
        group.add(sm);
      }
    }
    // Far surround, only glimpsed at the corners.
    const far = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2a2018 }));
    far.position.set(w * 5, -40, h * 5);
    group.add(far);

    function clearStones(x, z, hx, hz) {
      for (const P of props) {
        if (P.gone || !P.arr || Math.abs(P.x - x) > hx + P.ext || Math.abs(P.z - z) > hz + P.ext) continue;
        P.gone = true;
        P.arr.fill(0, P.start * 3, (P.start + P.n) * 3);
        P.attr.addUpdateRange(P.start * 3, P.n * 3);
        P.attr.needsUpdate = true;
      }
    }
    let sig = -1;
    function refreshSpice() {
      let s = 0;
      for (let i = 0; i < map.spiceAmount.length; i++) s += Math.floor(map.spiceAmount[i] / 40) * ((i % 97) + 1);
      if (s === sig) return;
      sig = s;
      const a = new Float32Array(w * h);
      for (let i = 0; i < a.length; i++) a[i] = map.spiceAmount[i] > 0 ? 0.25 + 0.75 * sat(map.spiceAmount[i] / 600) : 0;
      const b = blur(a, w, h, 1);
      for (let i = 0; i < a.length; i++) mapData[i * 4] = sat(mix(a[i], b[i], 0.65) * 1.1) * 255;
      tMap.needsUpdate = true;
    }
    refreshSpice();
    function setFog(fog) {
      U.uFogOn.value = fog ? 1 : 0;
      if (!fog) return;
      const a = new Float32Array(w * h);
      for (let i = 0; i < a.length; i++) a[i] = !fog.explored[i] ? 1 : !fog.visible[i] ? 0.6 : 0;
      const b = blur(a, w, h, 1);
      for (let i = 0; i < a.length; i++) mapData[i * 4 + 1] = mix(b[i], a[i], a[i] === 1 ? 0.6 : 0) * 255;
      tMap.needsUpdate = true;
    }
    function surfaceAt(x, z) {
      return at(GAP, x, z) > 0 || at(LIFT, x, z) > 0.5 ? 'bedrock' : at(SCR, x, z) > 0.5 ? 'pebbles' : 'sand';
    }
    /** Smoother ground for vehicles to ride on. */
    const ride = blur(blur(Float32Array.from(mh, (v, k) => Math.max(v, LIFT[k] - 0.2)), fw, fh, 1), fw, fh, 1);
    const rideAt = (x, z) => at(ride, x, z);

    /** Meters to the nearest rock, out to 80. */
    const roomAt = (x, z) => at(ROOM, x, z);
    let pits = [];
    /** Hand over the patches of ground that sandworms are moving. */
    function setPits(list) {
      pits = list.slice(0, PITS);
      U.uPits.value = pits.length ? 1 : 0;
      for (let i = 0; i < PITS; i++) {
        const P = pits[i];
        if (!P) {
          U.uPA.value[i].set(0, 0, 0, 0);
          U.uPF.value[i].set(0, 0, 0, 0);
        } else {
          U.uPA.value[i].set(P.x, P.z, P.r, P.seed);
          U.uPB.value[i].set(P.depth, P.floor, P.lip, P.dome);
          U.uPC.value[i].set(P.rim, P.rimAt, P.rimW, 0);
          U.uPD.value[i].set(P.tx, P.tz, P.tail, P.len);
          U.uPE.value[i].set(P.churn, P.flow, P.tremor, P.t);
          U.uPF.value[i].set(P.cx, P.cz, P.cut, P.crack);
          U.uPG.value[i].set(P.cy || 0, P.kx || 0, P.kz || 0, P.top || 0);
        }
      }
    }
    /** How far the sand at a point has been heaved or sunk. */
    function churnAt(x, z) {
      let h = 0;
      for (const P of pits) if (Math.abs(x - P.x) < P.r * PIT.reach && Math.abs(z - P.z) < P.r * PIT.reach) h += churn(P, x - P.x, z - P.z);
      return h ? h * sstep(0, 1, at(SOFT, x, z)) : 0;
    }

    function dispose() {
      group.traverse((o) => o.geometry && o.geometry.dispose());
      ground.dispose(); stone.dispose(); sunk.dispose(); far.material.dispose();
      for (const k of ['tMap', 'tF', 'tG', 'tRel']) U[k].value.dispose();
    }
    // The pieces another view needs to dress this same ground in materials of its own.
    const kit = { stone, far, pad: PAD * TILE, mesh: vs, cliffDist: (x, z) => cd(cliffD, x, z) };
    return { kit, props, group, heightAt, rideAt, roomAt, setPits, churnAt, surfaceAt, refreshSpice, clearStones, setFog, dispose, U, stats: { ms: performance.now() - t0, props: props.length } };
  }

  D.CmdTerrain = {
    SHELF, PITS, preload, build, noise: fbm,
    shader: { patch, groundHead: TERRAIN_HEAD, groundBody: TERRAIN_BODY, groundLift: GROUND_LIFT,
      stoneHead: STONE_HEAD, stoneBody: STONE_BODY, churnHead: CHURN_VHEAD,
      stoneLift: STONE_LIFT },
    util: { chunk, gn, fbm, blur, rng, WX, WZ },
  };
})(typeof window !== 'undefined' ? window : globalThis);
