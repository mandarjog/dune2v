/* global Dune2 */
/**
 * Sparse dry desert scrub in the ground view: low shrubs and tufts of cured grass in loose
 * clusters, thickest along rock margins and below cliffs, in the hollows of the sand and on
 * packed soil.
 *
 * Each clump is a picture baked from photo-scanned plants (assets/fp/scrub_*.jpg), turned to
 * the camera and lit through its baked normals. One instanced draw for the plants and one for
 * the shade they throw. Driven by D.FPScatter, so only ground-view frames show it.
 * Presentation only: nothing here collides, and hulls press the plants flat as they pass.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CELL = 16; // meters per cached cell
  const REACH = 230; // no clump is drawn beyond this at the normal field of view
  const FAR = 480; // nor beyond this through the zoomed sight
  const STEP = 8;
  const TURN = 0.2;
  const MAX = 3000;
  const STRIDE = 12;
  const TALLEST = 1.0; // meters; about waist high at most, well under a soldier
  const HULLS = 12;
  const CLEAR = 6; // meters kept bare around buildings

  // The atlas holds 4 x 4 views, two of each of eight clumps. The root sits 0.15 up each cell
  // and the plant spans 0.94 of its width; these are the heights above the root.
  const TOPS = [0.659, 0.643, 0.472, 0.446, 0.487, 0.591, 0.525, 0.594, 0.668, 0.748, 0.481, 0.437, 0.528, 0.514, 0.543, 0.568];
  const SHRUBS = [0, 1, 2, 3, 4, 7], GRASS = [5, 6];

  const reachOf = (h) => Math.min(REACH, 90 + h * 190);

  function hash(x, y, s) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s || 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function noise(x, y, s) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, s), b = hash(ix + 1, iy, s), c = hash(ix, iy + 1, s), d = hash(ix + 1, iy + 1, s);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function smooth(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  // Ground once under spice stays bare after it is harvested.
  const sown = new WeakMap();
  function tilesOf(map) {
    if (!map || !map.tiles || !D.config || !D.FPFrame) return null;
    let bare = sown.get(map);
    if (!bare || bare.length !== map.tiles.length) sown.set(map, (bare = new Uint8Array(map.tiles.length)));
    const T = D.config.terrain, K = D.FPFrame.TILE;
    for (let i = 0; i < bare.length; i++) if (map.tiles[i] === T.SPICE || map.tiles[i] === T.SPICE_HEAVY || (map.spiceAmount && map.spiceAmount[i] > 0)) bare[i] = 1;
    const idx = (x, z) => Math.max(0, Math.min(map.height - 1, Math.floor(z / K))) * map.width + Math.max(0, Math.min(map.width - 1, Math.floor(x / K)));
    return {
      dune: (x, z) => map.tiles[idx(x, z)] === T.DUNE,
      bare: (x, z) => !!(bare[idx(x, z)] || bare[idx(x + 6, z)] || bare[idx(x - 6, z)] || bare[idx(x, z + 6)] || bare[idx(x, z - 6)]),
    };
  }

  /** Coarse surroundings of the ground, worked out once per 8 m: rock margin, cliff foot, hollow. */
  const fields = new WeakMap();
  function fieldOf(G) {
    let f = fields.get(G);
    if (f) return f;
    const K = 8, nx = Math.ceil(G.W / K) + 1, nz = Math.ceil(G.H / K) + 1, memo = new Float32Array(nx * nz * 3).fill(-1);
    f = (x, z) => {
      const i = Math.max(0, Math.min(nx - 1, Math.round(x / K))), j = Math.max(0, Math.min(nz - 1, Math.round(z / K))), o = (j * nx + i) * 3;
      if (memo[o] < 0) {
        const cx = i * K, cz = j * K, g = G.at(cx, cz), y = g.y;
        let lo = g.rock, hi = g.rock, foot = 0, around = 0;
        for (let k = 0; k < 6; k++) {
          const a = k * 1.0472, dx = Math.cos(a), dz = Math.sin(a);
          const r = G.rockAt(cx + dx * 14, cz + dz * 14);
          lo = Math.min(lo, r); hi = Math.max(hi, r);
          if (G.at(cx + dx * 22, cz + dz * 22).cliff > 0.3) foot = 1;
          around += G.at(cx + dx * 18, cz + dz * 18).y / 6;
        }
        memo[o] = smooth(0.1, 0.7, hi - lo); memo[o + 1] = foot;
        // Water gathers in the low ground.
        memo[o + 2] = smooth(-0.5, 0.5, around - y);
      }
      return memo.subarray(o, o + 3);
    };
    fields.set(G, f);
    return f;
  }

  /** How readily scrub takes root at a spot, 0 to about 1. */
  function favor(G, x, z, tiles) {
    const g = G.at(x, z), rock = g.rock, swell = g.swell;
    if (g.cliff > 0.03 || g.spice > 0.08 || Math.hypot(g.gx, g.gz) > 0.35) return 0;
    if (tiles && tiles.bare(x, z)) return 0;
    const [margin, foot, hollow] = fieldOf(G)(x, z);
    let k;
    if (rock > 0.5) {
      const pA = noise(x * 0.06 + 21, z * 0.06 + 21) * 0.6 + noise(x * 0.2 + 4, z * 0.2 + 4) * 0.4;
      const pC = noise(x * 0.05 + 83, z * 0.05 + 83) * 0.65 + noise(x * 0.18 + 31, z * 0.18 + 31) * 0.35;
      k = (0.3 + 0.4 * smooth(0.45, 0.65, pA)) * (1 - 0.85 * smooth(0.52, 0.62, pC));
    } else {
      k = 0.3 + 0.35 * hollow + 0.15 * (1 - swell);
      if (tiles && tiles.dune(x, z)) k *= 0.45;
    }
    k = Math.max(k, 0.95 * margin, 0.9 * foot);
    // Stands of growth with open stretches between.
    const stand = smooth(0.3, 0.62, noise(x / 55, z / 55, 301) * 0.7 + noise(x / 21, z / 21, 302) * 0.3);
    return k * (0.06 + 0.94 * stand);
  }

  /** The clumps of one cell. `blocked(x, z, r)` keeps them clear of buildings. */
  function scrubCell(G, cx, cz, blocked, tiles) {
    const out = [];
    let n = 0;
    const rnd = () => hash(cx, cz, 5000 + n++);
    const put = (x, z, kind, h) => {
      const view = kind * 2 + (rnd() < 0.5 ? 0 : 1), flip = rnd() < 0.5 ? -1 : 1, seed = rnd(), wide = 0.85 + rnd() * 0.3;
      if (G.grows ? !G.grows(x, z) : x < 4 || z < 4 || x > G.W - 4 || z > G.H - 4) return;
      h = Math.min(TALLEST, GRASS.includes(kind) ? h * 0.8 : h);
      const r = Math.min(1.3, ((h * 0.47) / TOPS[view]) * wide);
      if (blocked && blocked(x, z, r)) return;
      const g = G.at(x, z);
      if (g.cliff > 0.03 || g.spice > 0.12 || Math.hypot(g.gx, g.gz) > 0.4) return;
      if (tiles && tiles.bare(x, z)) return;
      out.push(x, g.y, z, h, view, r * flip, seed, g.rock, g.gx, g.gz, g.swell, reachOf(h));
    };
    const pick = (l) => l[Math.floor(rnd() * l.length)];
    for (let t = 0; t < 3; t++) {
      const x = (cx + rnd()) * CELL, z = (cz + rnd()) * CELL;
      const roll = rnd(), size = rnd(), many = rnd(), spin = rnd() * 6.2832;
      const k = favor(G, x, z, tiles);
      if (roll >= k * 0.5) continue;
      // One kind of shrub leads each stand.
      const lead = SHRUBS[Math.floor(hash(Math.floor(x / 70), Math.floor(z / 70), 303) * SHRUBS.length)];
      const grassy = G.at(x, z).rock < 0.5 ? 0.4 : 0.25;
      const main = rnd() < grassy * 0.3 ? pick(GRASS) : rnd() < 0.65 ? lead : pick(SHRUBS);
      put(x, z, main, 0.62 + 0.4 * size * (0.6 + 0.4 * k));
      const count = Math.floor(many * many * (3 + 7 * k));
      for (let i = 0; i < count; i++) {
        const a = spin + i * 2.4 + rnd(), d = 1.2 + 5 * Math.pow(rnd(), 1.6);
        const kind = rnd() < grassy ? pick(GRASS) : rnd() < 0.7 ? main : pick(SHRUBS);
        put(x + Math.cos(a) * d * 1.5, z + Math.sin(a) * d * 0.8, kind, 0.34 + 0.42 * rnd() * (1 - d / 11));
      }
    }
    return new Float32Array(out);
  }

  const COMMON = `
    attribute vec4 iPos; // root, height
    attribute vec4 iForm; // view, signed half width, seed, rock
    attribute vec4 iGnd; // slope x, z, swell, reach
    uniform vec4 uEye; // camera, and the magnification of the sight
    uniform vec4 uHullA[${HULLS}]; // center, heading
    uniform vec4 uHullB[${HULLS}]; // half length, half width
    const float TOPS[16] = float[16](${TOPS.map((t) => t.toFixed(3)).join(', ')});
    float kTop() { return TOPS[int(iForm.x + 0.5)]; }
    uniform vec4 uSink[2]; // quicksand (D.FPWorm): centre, radius, strength
    float sKept() { float k = 1.0; for (int i = 0; i < 2; i++) if (uSink[i].w > 0.0) k *= 1.0 - uSink[i].w * (1.0 - smoothstep(uSink[i].z * 0.85, uSink[i].z * 1.25, distance(iPos.xz, uSink[i].xy))); return k; }
    float kShow() {
      float R = min(iGnd.w * uEye.w, ${FAR.toFixed(1)});
      float d = distance(iPos.xyz, cameraPosition);
      return (1.0 - smoothstep(R * 0.55, R, d)) * smoothstep(0.8, 2.5, d) * sKept();
    }
    float kCrush() {
      float c = 0.0;
      if (distance(iPos.xz, uEye.xz) > 90.0) return c;
      for (int i = 0; i < ${HULLS}; i++) {
        if (uHullB[i].x <= 0.0) break;
        vec2 d = iPos.xz - uHullA[i].xy, f = uHullA[i].zw;
        vec2 q = abs(vec2(dot(d, f), dot(d, vec2(-f.y, f.x)))) - uHullB[i].xy;
        c = max(c, 1.0 - smoothstep(-0.2, 0.9, max(q.x, q.y)));
      }
      return c;
    }
    // Atlas coordinates of a point given in cell units from the root.
    vec2 kUv(vec2 q) {
      float v = floor(iForm.x + 0.5);
      vec2 cell = vec2(mod(v, 4.0), 3.0 - floor(v / 4.0));
      return (cell + vec2(0.5 + q.x * sign(iForm.y), 0.15 + q.y)) * 0.25;
    }
  `;

  function plantMaterial(THREE, U) {
    const T = D.FPAssets.tex.scrub, W = D.FPRain;
    const mat = new THREE.MeshStandardMaterial({
      roughness: 0.9, metalness: 0, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide,
      // Coverage comes from alpha; the picture's own alpha is left whole.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    mat.customProgramCacheKey = () => 'fp-scrub';
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, W.wetU, U, { tScrub: { value: T.diff }, tMask: { value: T.mask } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          ${COMMON}
          uniform vec4 uWind; // direction x, z, strength, clock
          varying vec2 vK; varying vec4 vQ; varying vec3 vTint; varying vec3 vRight; varying vec3 vTo; varying vec2 vFlip;`)
        .replace('#include <beginnormal_vertex>', `
          float show = kShow(), crush = kCrush(), top = kTop(), seed = iForm.z;
          float r = abs(iForm.y), h = iPos.w;
          vec2 q = vec2(position.x * 0.5, mix(-0.15, top + 0.03, position.y));
          vK = kUv(q);
          vec3 to = cameraPosition - iPos.xyz;
          float dist = length(to); to /= max(dist, 1e-3);
          vec2 hz = normalize(to.xz + vec2(1e-5, 0.0));
          vec3 right = vec3(hz.y, 0.0, -hz.x);
          // Lean back toward a high camera, so the clump keeps its body seen from above.
          float lean = clamp(asin(clamp(to.y, -0.2, 0.99)) - 0.15, 0.0, 1.0) * 0.8;
          vec3 up = vec3(-hz.x * sin(lean), cos(lean), -hz.y * sin(lean));
          float grow = mix(0.55, 1.0, show);
          float sx = (r / 0.47) * grow, sy = (h / top) * grow * (1.0 - 0.8 * crush);
          vec3 p = right * q.x * sx + up * q.y * sy;
          float lift = max(q.y / top, 0.0);
          float ph = uWind.w * 2.2 + dot(iPos.xz, uWind.xy) * 0.15 + seed * 6.28;
          float sway = (0.012 + 0.07 * uWind.z) * (sin(ph) + 0.5 * sin(ph * 2.3 + 1.0)) + 0.1 * uWind.z;
          p.xz += uWind.xy * sway * lift * lift * h;
          p.y += (iGnd.x * p.x + iGnd.y * p.z) * 0.7 - 0.04 * h;
          vec3 wp = iPos.xyz + p;
          // Slide toward the eye along the line of sight: the same picture, clear of the ground.
          vec3 ray = normalize(cameraPosition - wp);
          float under = iPos.y + iGnd.x * p.x + iGnd.y * p.z + 0.03 - wp.y;
          float slide = clamp(max(r * 0.35, under / max(ray.y, 0.05)), 0.0, min(r * 1.6, dist * 0.5));
          wp += ray * slide;
          float s2 = fract(seed * 7.31), s3 = fract(seed * 13.7);
          vTint = mix(vec3(1.2, 1.04, 0.9), vec3(1.04, 1.08, 1.02), s2) * (0.92 + 0.25 * s3);
          vQ = vec4(q.x / 0.47, q.y / top, show, dist / uEye.w);
          vRight = right; vTo = vec3(hz.x, 0.0, hz.y); vFlip = vec2(crush, sign(iForm.y));
          vec3 objectNormal = vec3(0.0, 1.0, 0.0);`)
        .replace('#include <begin_vertex>', 'vec3 transformed = show > 0.0 ? wp : iPos.xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tScrub, tMask;
          varying vec2 vK; varying vec4 vQ; varying vec3 vTint; varying vec3 vRight; varying vec3 vTo; varying vec2 vFlip;
          ${W.wetGLSL}`)
        .replace('#include <map_fragment>', `
          vec3 m = texture2D(tMask, vK).rgb;
          // Keep thin twigs from thinning away in the smaller mip levels.
          vec2 tx = vK * 2048.0;
          float lod = max(0.0, 0.5 * log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx)))));
          float cov = m.r * (1.0 + 0.12 * min(lod, 5.0));`)
        .replace('#include <alphatest_fragment>', `
          float soft = mix(0.22, 0.5, smoothstep(0.5, 4.0, lod));
          float cut = mix(1.1, 0.42, vQ.z);
          diffuseColor.a = clamp((cov - cut) / soft + 0.5, 0.0, 1.0) * smoothstep(0.0, 0.5, vQ.z) * mix(1.0, 0.8, smoothstep(50.0, 150.0, vQ.w));
          if (diffuseColor.a < 0.12) discard;
          vec3 col = texture2D(tScrub, vK).rgb * vTint;
          // Dust settles on the lower stems.
          col = mix(col, vec3(0.26, 0.19, 0.11), 0.2 * (1.0 - smoothstep(-0.1, 0.3, vQ.y)));
          // Far off, the ground shows through the gaps between twigs.
          col = mix(col, vec3(0.3, 0.23, 0.15), 0.5 * smoothstep(25.0, 140.0, vQ.w));
          if (uWet.x > 0.0) col = wetAlbedo(col, 0.7, uWet.x * 0.9);
          diffuseColor.rgb = col;`)
        .replace('#include <normal_fragment_maps>', `
          vec2 bn = m.gb * 2.0 - 1.0;
          bn.x *= vFlip.y;
          vec3 kN = normalize(vRight * (bn.x + vQ.x * 0.5) + vec3(0.0, 0.55 + bn.y * 0.6 + vQ.y * 0.3, 0.0) + vTo * 0.6);
          normal = normalize((viewMatrix * vec4(kN, 0.0)).xyz);`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          float kAO = mix(0.75, 1.0, smoothstep(-0.1, 0.7, vQ.y));
          reflectedLight.indirectDiffuse *= kAO;
          reflectedLight.indirectSpecular *= 0.25 * kAO;
          reflectedLight.directSpecular *= 0.3;
          // A little extra for the light that passes through thin leaves and stems.
          reflectedLight.directDiffuse *= 1.1;
          reflectedLight.indirectDiffuse *= 1.8;`);
    };
    return mat;
  }

  /** The clump's own outline thrown on the ground away from the sun, over a soft contact shade. */
  function shadeMaterial(THREE, U) {
    return new THREE.ShaderMaterial({
      uniforms: Object.assign({ tMask: { value: D.FPAssets.tex.scrub.mask } }, U),
      side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `${COMMON}
        uniform vec4 uSun;
        varying vec4 vQ; varying vec4 vC; varying float vK;
        void main() {
          float show = kShow(), r = abs(iForm.y) * mix(0.55, 1.0, show), h = iPos.w * mix(0.55, 1.0, show);
          float len = min(h * uSun.z * 0.8, 2.4);
          vec2 f = uSun.xy, sd = vec2(-f.y, f.x);
          float along = mix(-1.1 * r, len + 1.1 * r, position.y), across = position.x * 1.2 * r;
          vec2 o = f * along + sd * across;
          vec3 p = iPos.xyz + vec3(o.x, iGnd.x * o.x + iGnd.y * o.y + 0.06, o.y);
          vQ = vec4(across / r, along / r, len / r, show * (1.0 - kCrush()));
          vC = vec4(kUv(vec2(0.0)), 0.47 * sign(iForm.y) * 0.25, kTop() * 0.25);
          vK = uSun.w;
          gl_Position = vQ.w > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D tMask;
        varying vec4 vQ; varying vec4 vC; varying float vK;
        void main() {
          float contact = 1.0 - smoothstep(0.1, 0.8, length(vQ.xy));
          // The outline laid down from the root, broken up by the gaps in the foliage.
          float t = clamp(vQ.y / max(vQ.z, 0.01), 0.0, 1.0);
          vec2 uv = vC.xy + vec2(clamp(vQ.x, -1.0, 1.0) * vC.z, (0.15 + 0.8 * t) * vC.w);
          float gaps = clamp(textureLod(tMask, uv, 3.0 + 1.5 * t).r * 2.2, 0.0, 1.0);
          float d = length(vec2(vQ.x, vQ.y - t * vQ.z));
          float body = (1.0 - smoothstep(0.45 - 0.2 * t, 1.0, d)) * mix(0.6, 1.0, gaps);
          float k = max(contact * 0.3, body * vK * (1.0 - 0.45 * t)) * vQ.w;
          gl_FragColor = vec4(vec3(1.0) - k * vec3(1.0, 1.0, 0.9), 1.0);
        }`,
    });
  }

  function create(THREE, scene, camera, sun, group) {
    const vecs = () => ({ value: Array.from({ length: HULLS }, () => new THREE.Vector4()) });
    const U = { uEye: { value: new THREE.Vector4(0, 0, 0, 1) }, uSun: { value: new THREE.Vector4(1, 0, 1, 0.3) }, uWind: { value: new THREE.Vector4(1, 0, 0, 0) }, uHullA: vecs(), uHullB: vecs(), uSink: (D.FPScatter && D.FPScatter.sunk) || { value: new Float32Array(8) } };
    const data = new Float32Array(MAX * STRIDE);
    const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    const quad = (rows) => {
      const g = new THREE.InstancedBufferGeometry(), P = [], I = [];
      for (let j = 0; j <= rows; j++) {
        P.push(-1, j / rows, 0, 1, j / rows, 0);
        if (j < rows) I.push(j * 2, j * 2 + 1, j * 2 + 3, j * 2, j * 2 + 3, j * 2 + 2);
      }
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setIndex(I);
      ['iPos', 'iForm', 'iGnd'].forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
      g.instanceCount = 0;
      return g;
    };
    const pg = quad(3), sg = quad(1);
    const plants = new THREE.Mesh(pg, plantMaterial(THREE, U));
    const shade = new THREE.Mesh(sg, shadeMaterial(THREE, U));
    plants.name = 'scrub'; shade.name = 'scrubShade';
    plants.receiveShadow = true;
    shade.renderOrder = -10;
    for (const m of [plants, shade]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.onAfterRender = () => { if (!(D.FPPrelink && D.FPPrelink.walking)) m.visible = false; };
      group.add(m);
    }

    let ground = null, G = null, tiles = null, cells = new Map(), at = null, sig = '', checked = 0, blocks = [];
    const dir = new THREE.Vector3(), near = [];
    const blocked = (x, z, r) => blocks.some((b) => Math.abs(x - b[0]) < b[2] + r && Math.abs(z - b[1]) < b[3] + r);
    const touches = (e, b) => Math.abs((e.cx + 0.5) * CELL - b[0]) < b[2] + CELL && Math.abs((e.cz + 0.5) * CELL - b[1]) < b[3] + CELL;

    function gather(x, z, fx, fz, half, zoom) {
      const cosH = Math.cos(half), sinH = Math.sin(half);
      const inView = (dx, dz, pad) => half > 3.1 || Math.abs(dz * fx - dx * fz) * cosH - (dx * fx + dz * fz) * sinH <= pad;
      const R = Math.min(FAR, REACH * zoom) + STEP + 8;
      if (cells.size > 6000) cells = new Map();
      let n = 0;
      for (let cz = Math.floor((z - R) / CELL); cz <= Math.floor((z + R) / CELL); cz++) {
        for (let cx = Math.floor((x - R) / CELL); cx <= Math.floor((x + R) / CELL); cx++) {
          const pad = G.pad || 0;
          if (cx * CELL < -pad || cz * CELL < -pad || cx * CELL > G.W + pad || cz * CELL > G.H + pad) continue;
          const mx = (cx + 0.5) * CELL - x, mz = (cz + 0.5) * CELL - z;
          if (Math.hypot(mx, mz) > R + CELL || !inView(mx, mz, STEP + CELL + 8)) continue;
          const key = cx * 4096 + cz + (pad ? 2048 : 0);
          let e = cells.get(key);
          if (!e) cells.set(key, (e = { cx, cz, c: scrubCell(G, cx, cz, blocks.length ? blocked : null, tiles) }));
          const c = e.c;
          for (let i = 0; i < c.length && n < MAX; i += STRIDE) {
            const dx = c[i] - x, dz = c[i + 2] - z;
            if (Math.hypot(dx, dz) > Math.min(FAR, c[i + 11] * zoom) + STEP || !inView(dx, dz, STEP + 5)) continue;
            for (let k = 0; k < STRIDE; k++) data[n * STRIDE + k] = c[i + k];
            n++;
          }
        }
      }
      pg.instanceCount = sg.instanceCount = n;
      buf.clearUpdateRanges();
      buf.addUpdateRange(0, Math.max(1, n) * STRIDE);
      buf.needsUpdate = true;
    }

    function hulls(p) {
      near.length = 0;
      for (const o of scene.children) {
        const u = o.userData;
        if (!u.nation || !u.half || !u.len) continue;
        const d = Math.hypot(o.position.x - p.x, o.position.z - p.z);
        if (d < 80) near.push([d, o]);
      }
      near.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < HULLS; i++) {
        const o = near[i] && near[i][1];
        if (!o) { U.uHullB.value[i].x = 0; break; }
        const a = o.rotation.y;
        U.uHullA.value[i].set(o.position.x, o.position.z, -Math.sin(a), -Math.cos(a));
        U.uHullB.value[i].set(o.userData.len / 2, o.userData.half * 0.9, 0, 0);
      }
    }

    return {
      plants, shade,
      show(terrain, game) {
        const p = camera.position;
        let dirty = false;
        if (terrain !== ground) {
          ground = terrain; G = D.FPScatter.reader(terrain); if (terrain.rim) G = terrain.rim.reader(G); tiles = tilesOf(game && game.map);
          cells = new Map(); blocks = []; sig = ''; checked = 0; dirty = true;
        }
        if (checked-- <= 0) {
          checked = 30;
          const bs = (game && game.buildings) || [];
          let s = ':';
          for (const b of bs) s += b.id + ',';
          if (s !== sig) {
            sig = s;
            const T = D.FPFrame.TILE, old = blocks;
            blocks = bs.map((b) => [(b.tileX + b.tileW / 2) * T, (b.tileY + b.tileH / 2) * T, (b.tileW * T) / 2 + CLEAR, (b.tileH * T) / 2 + CLEAR, b.id]);
            const was = new Set(old.map((b) => b[4])), now = new Set(blocks.map((b) => b[4]));
            const moved = old.filter((b) => !now.has(b[4])).concat(blocks.filter((b) => !was.has(b[4])));
            for (const [k, e] of cells) if (moved.some((b) => touches(e, b))) { cells.delete(k); dirty = true; }
          }
        }
        const e = camera.matrixWorld.elements, fl = Math.hypot(e[8], e[10]);
        const fx = fl > 0.3 ? -e[8] / fl : 0, fz = fl > 0.3 ? -e[10] / fl : 0;
        const lens = 1 / Math.tan(((camera.fov || 70) * Math.PI) / 360) * 0.7002;
        const zoom = 1 + (lens - 1) * smooth(1.25, 1.9, lens);
        if (dirty || !at || Math.hypot(p.x - at[0], p.z - at[1]) > STEP || zoom > at[4] || zoom < at[4] * 0.7 || ((fx || fz || at[2] || at[3]) && fx * at[2] + fz * at[3] < Math.cos(TURN))) {
          // Gather a little past the present magnification while the sight zooms in.
          const reachZ = zoom > 1 ? Math.min(4.5, zoom * 1.25) : 1;
          at = [p.x, p.z, fx, fz, reachZ];
          const wide = Math.atan(Math.tan((Math.max(70, camera.fov || 70) * Math.PI) / 360) * (camera.aspect || 1.6));
          gather(p.x, p.z, fx, fz, fx || fz ? Math.min(3.2, wide + TURN + 0.25) : 3.2, reachZ);
        }
        U.uEye.value.set(p.x, p.y, p.z, zoom);
        dir.subVectors(sun.position, sun.target.position).normalize();
        const hl = Math.hypot(dir.x, dir.z) || 1;
        U.uSun.value.set(-dir.x / hl, -dir.z / hl, hl / Math.max(dir.y, 0.2), 0.55 * Math.min(1, sun.intensity / 3));
        const w = D.Weather && game && game.map ? D.Weather.forGame(game) : null;
        if (w) U.uWind.value.set(w.dir.x, w.dir.y, Math.min(1.5, (w.wind || 0) + (w.storm || 0) * 0.5), w.clock % 6283.1853);
        if (pg.instanceCount) hulls(p);
        plants.visible = shade.visible = pg.instanceCount > 0;
        return plants.visible;
      },
      renew() { ground = null; },
    };
  }

  D.FPScrub = {
    CELL, REACH, STRIDE, TALLEST, TOPS, reachOf, favor, scrubCell, tilesOf,
    create(THREE, scene, camera, sun, group) {
      const t = D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.scrub;
      return t && t.diff && t.mask ? create(THREE, scene, camera, sun, group) : null;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
