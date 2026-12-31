/* global Dune2 */
/**
 * Photo-scanned stones for the ground scatter (js/fp/scatter.js).
 *
 * Eight desert rocks, each resampled onto the same dome-shaped grid, so one instanced draw
 * holds every kind. Their relief, tone and occlusion are baked into two atlases that share
 * that grid's layout. Near the eye a finer grid is drawn; with distance it eases into the
 * coarse one, so the change between them cannot be seen.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const KINDS = 8, FINE = 16, COARSE = 4, SIDE = FINE + 1;
  const TILE = 512, PAD = 16, COLS = 4, ROWS = 2;
  // Distance, in radii of the stone, over which the fine grid eases into the coarse one.
  const EASE0 = 26, EASE1 = 38;
// Pebbles smaller than this always use the coarse grid.
const SMALL = 0.12;
  const SCALE = [[1.5156, 1.3411, 1.2882], [1.3306, 1.4275, 1.1976], [1.4753, 1.3792, 1.1508], [1.4358, 1.3235, 1.1773], [1.3534, 1.2773, 1.1098], [1.4488, 1.1302, 1.2315], [1.4738, 1.1786, 1.1053], [1.4538, 1.1579, 1.1339]];
  const RADII = 'oaWstL3DyMrPyMC2rqypqq2gn6Sstb7EycnEurCqp6eqsaGeoqmyvsjNycO3raemqa+2paCjr7jE0tjSyLmppKius7uqpKazqq61trzCu66srbS3vK+qq7aslpadoqu6w6+0uLq/tbCyv7ibjJSaoq29rK+5vsS9ubvGwqaQj5OdurGmrLnBx8XCxtLbsZqRmKTAuKiuvMLKzMnR5eOznpieqMHUurm/wcXOzNLk5bSnqbC4wOLPvrq8wM3Jyc7PvcPO1Ojw7c66tLW6ycLAurS0t8Ti//Lgz7qxsbXBuralm5qgrcDc4dXHvLKvs7u0ppiRlZ2pusvW0si9tbG0t6yfkpGXoK27x87Sy8O7tbaxppmSlZymsr7Jz9LRy8O8ueLn7uji2tLJwry3tLS4vsTJ2t7m5+La0Me/uLSxs7nAxs3R1N3k4trOxbu0sLC0u8LK08rLz9nYz8C2qaamqK+1ws7VycXH1dPKtaqdoKKjpLDE0tvKxMTP0s6+sKmkoZ6bqsXU3MzFxdDVzbmuqJ+XlZOmxNPZzsnI0tzPvaqgl5SSkKTBztLTzs3Z59PGrqGYl5qfp7rFytfS1eP47NCypZqZo6ips7vB2tXb7P/018u8rqepo6Sss7nb2eLz/u7e1dDEvbKhoamus93d6PTz7+rd08jCtKWhqKux3tzj6ePd19XT0c3CtKqqrK/e2dzTysbDxcvP0MzGvLOwsNzVz8nEwL7AxMnOzszIwLi02tXPycbDwsTHy87Q1dDKwry+wMC/vry6uLe4vMTLz9DOzLu7vby7ubi1s7W7xMvNzMjHtbe/w8HBwLaus7zH0tPNxMKysrvKz8jCs6m0wsvQzcW9vLKvtsTayruup7K0tbzEu7a2tbG2wNXr0quap6qmu720r7C6trm/0OTEpZGfo6S4uK6qrcC8wcbU4sigkJmjpLO3raqtxcLI09/qzqORn6Wnp7uxrrDJxs3f7PDNppOapKqowrq2uM3L0eb18siwmp2lrrS/xsLC0s/T7//v18WrprOxvcjSzs7V0dXp//zy59DBysnF1N3a2NfS1dzX0M3N09be5ODf5eHg1tHOx8G/u7vAx9DZ4eLl4uTUzcfCwL26ubzCy9LX2dzf5NHMyMXDwL29wMbN1Nnb3eDjuLe3trO0usXS29rUzMW/urm4t7e0sa+zv8zU1M7Fvri2u7e3u7ixqKexvsfNx8G7t7jAtrW+vriinJultMbEv7i6vsW0s7nCy7uakpy2ysW9ub/DybWytcTW462VorK4urm9w8bLu7a2xdv0v6SfoZaiqb3Gy8/Ev7/K6Pi7k4uJioqZusnO1MzIzNb0+7qOhIGAgoyyy8/X0NDS5P/wr4mAfnR3gqjJzdPQztLj/9KalIR2cXSCp8fKzs7KzNvprZ2XiXp5doOkxcrMy8bCztO1sK2bh4B+gaPHzs/Iwr7Gxby0uLaupaOhqcjT1MS8ubq7uLGvtsfUz8nHzNXYvre0tLe0sbK7ytXZ29bV1t67t7a3t7W0tr/N2dza2tvZ3vDv7ejj3tvX0MS3rquqq7C27ezs6OPd29XMv7Krqqmss77p6fb27ePb0sa4sKysr7a9yOXl8f/34s+9rqKfpau4w8jR4ODq9OfXwaiZj4+SnL7P0dbc3ePl29fHrZiMiIucydvX2Nra3drPzc23oJKNkqTW3dzb2NjZ08bDzMeuoJacs9va19vW1tfNvbzL17+ro6nB2tfU1tXU1Mq5ucnXy760ucbV1NLT1NPUyLi6ycrIysfDxM7R0dHV1dbHt7y/v8HCycjByM7Qz9jX2Me5u76+wb++vb7ByMrN29vby8rMy8nHwsG9vb3Aw8rg4ODf4N7Z0svFwb+7ubq9xOXk5+jm4tzTy8O/vby5t7i+6+7x8Ork3dbNxsG+vLu5ubqwsre8uLi1uLm9wL25tbCsqLStsLW2tLKztrm7ubWwqqWkv7Kus7W0sbK2u7u4tK+noaTJvrK2tbOzsrW8v764r6OfpM/Iu7m6ur28usLExcGroaCk1c3Hw7vAytXRzsjYv62kpKnTzsrFuLzN2dO+wdK5sKussdHNzMe9s8jMxru8vrm5tbW5zcnKycGsxMS9tri2t8DBwMPJxcTJx7nOwMKytry7yczKzcbCwsfB2NvMx8S5vcHN1dLUyMLG1OPw5dvAw769xc3X19nHxMvj9fz/+OHbyb3CzNPX18nJ0uv27+zi0sa/vcDHzNDVzs/X3dvZ08zBtrKtr7bByNHV1dfW09DNyMC3sayqrbW/ydnb29nW09HMxLy2sa2tsrrCz8i+tKynpqeqsbrH2Or3//jQy8O3raajo6evusrd7/by7dHNzsS3raenqrG90Obx7eXf0c7W3869tLKyt8bX2tfd1dHQz9fn+N/Px7/Dw7WtxczIxs7N1+T66tXLwLWmm527wL6+y8jQ4/fru66nnpaTl7O5t7rHxMnb/PC5pZ6UjY2Vsre3u8TAwtD28LWuoI+LipKwu7q9v7q6yOzisrChlIyLk7HCwsS6tbXC5NKvsqWZkIyWtcrLzLawr73hyrS6sKWZkpm51NTVs66sveHLvsfCtquin73d3d2xrq+9vL/Q2dfPycjEx+Li5LKwsa+/z9LMxsTL1uDj5uTqtLKzu8TLycXBv8TO1tvf4+m1uL7Gy8zLyMTCxc7W3N/j5tfX19bTz8nCv8LM1t7i5OXl1dTW1NLOx7+8wMvW3ODi4ePT1Nre3NfMwL7E0uDn6ebd3tLT19/g5tnNydLj+v374dbX0dPT1sTMz9Pg8//99e3a0dLQ0dPJvsTM09zw7ePl4NXNz87N0cO7vL3H0tXN3NjX1cvNysnNvrmzuLe/vMjV0M/NyMrHxsW7ubCqqrC0wdDKx8bCxcbEwLy4pZyeqbS6zMrEwb3AxMC7vKqZl6GstLfFzMe/u77AvLi2nJieqba8v8LJysG9v7y4trCanKS3vsPEx8TOxL/BubezqaSnusjNy8nGx8vGwMO3sa6ts8DJy8jCv8DDxse/w7OrqrG7wsXFw8LAvr2+v7/Cr62xusLGx8bFw8LBwMDBwsM=';

  /** Direction of a point of the grid, as it was baked. */
  function dirOf(a, b) {
    let r, th;
    if (Math.abs(a) > Math.abs(b)) { r = a; th = (Math.PI / 4) * (b / a); }
    else { r = b; th = b === 0 ? 0 : Math.PI / 2 - (Math.PI / 4) * (a / b); }
    if (r < 0) { r = -r; th += Math.PI; }
    const phi = r * Math.PI * 0.5 * 1.12, s = Math.sin(phi); // runs a little below the ground line
    return [s * Math.cos(th), Math.cos(phi), s * Math.sin(th)];
  }

  let shapes = null;
  /** Per kind: fine points, the same points on the coarse grid, and half extents. */
  function decode() {
    if (shapes) return shapes;
    const raw = typeof atob === 'function' ? atob(RADII) : Buffer.from(RADII, 'base64').toString('latin1');
    const step = FINE / COARSE;
    shapes = [];
    for (let k = 0; k < KINDS; k++) {
      const fine = new Float32Array(SIDE * SIDE * 3), coarse = new Float32Array(SIDE * SIDE * 3);
      const rad = (i, j) => raw.charCodeAt(k * SIDE * SIDE + j * SIDE + i) / 255;
      let ex = 0, ez = 0, nr = 0;
      for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
        const d = dirOf((i / FINE) * 2 - 1, (j / FINE) * 2 - 1), r = rad(i, j), o = (j * SIDE + i) * 3;
        for (let c = 0; c < 3; c++) fine[o + c] = d[c] * r * SCALE[k][c];
        if (i === 0 || j === 0 || i === FINE || j === FINE) { ex += fine[o] * fine[o]; ez += fine[o + 2] * fine[o + 2]; nr++; }
      }
      // Half axes of the ellipse that fits the foot.
      ex = Math.sqrt((2 * ex) / nr); ez = Math.sqrt((2 * ez) / nr);
      // The coarse grid sits on the mean of its surroundings, so the outline keeps its size.
      const knot = (i, j) => {
        let s = 0, w = 0;
        for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
          const a = i + u, b = j + v;
          if (a < 0 || b < 0 || a > FINE || b > FINE) continue;
          const q = u || v ? 1 : 3; s += rad(a, b) * q; w += q;
        }
        const d = dirOf((i / FINE) * 2 - 1, (j / FINE) * 2 - 1), r = (s / w) * 1.03;
        return [d[0] * r * SCALE[k][0], d[1] * r * SCALE[k][1], d[2] * r * SCALE[k][2]];
      };
      for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
        const ci = Math.min(COARSE - 1, Math.floor(i / step)), cj = Math.min(COARSE - 1, Math.floor(j / step));
        const u = (i - ci * step) / step, v = (j - cj * step) / step;
        const A = knot(ci * step, cj * step), B = knot((ci + 1) * step, cj * step), C = knot(ci * step, (cj + 1) * step), E = knot((ci + 1) * step, (cj + 1) * step);
        const o = (j * SIDE + i) * 3;
        for (let c = 0; c < 3; c++) coarse[o + c] = u + v <= 1 ? A[c] + (B[c] - A[c]) * u + (C[c] - A[c]) * v : E[c] + (C[c] - E[c]) * (1 - u) + (B[c] - E[c]) * (1 - v);
      }
      shapes.push({ fine, coarse, ex, ez });
    }
    return shapes;
  }

  /** Grid of n cells with a skirt around its rim. position: point index, skirt flag. */
  function geometry(THREE, n) {
    const step = FINE / n, V = [], UV = [], I = [];
    const add = (i, j, skirt) => { V.push(j * SIDE + i, skirt, 0); UV.push(i / FINE, j / FINE); return V.length / 3 - 1; };
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) add(i * step, j * step, 0);
    const at = (i, j) => j * (n + 1) + i;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) I.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i + 1, j), at(i, j + 1));
    const rim = [];
    for (let i = 0; i < n; i++) rim.push([i, 0]);
    for (let j = 0; j < n; j++) rim.push([n, j]);
    for (let i = n; i > 0; i--) rim.push([i, n]);
    for (let j = n; j > 0; j--) rim.push([0, j]);
    const low = rim.map(([i, j]) => add(i * step, j * step, 1));
    for (let q = 0; q < rim.length; q++) {
      const w = (q + 1) % rim.length, a = at(...rim[q]), b = at(...rim[w]);
      // Walking the rim this way, the outside lies on the same hand throughout.
      I.push(a, b, low[q], b, low[w], low[q]);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex(I);
    g.instanceCount = 0;
    return g;
  }

  // The atlases are fetched as soon as the page starts, long before a tank is entered.
  const images = {};
  let waiting = null;
  if (typeof Image !== 'undefined' && typeof document !== 'undefined' && document.baseURI) {
    for (const m of ['nor', 'arm']) {
      const im = new Image();
      im.onload = () => { images[m] = im; if (waiting) waiting(); };
      im.src = new URL('assets/fp/stones_' + m + '.jpg', document.baseURI).href;
    }
  }

  let kit = null;
  function shared(THREE) {
    if (kit) return kit;
    const S = decode(), n = SIDE * SIDE;
    const data = new Float32Array(n * 2 * KINDS * 4);
    S.forEach((s, k) => {
      for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) {
        data[(k * n * 2 + i * 2) * 4 + c] = s.fine[i * 3 + c];
        data[(k * n * 2 + i * 2 + 1) * 4 + c] = s.coarse[i * 3 + c];
      }
    });
    const pts = new THREE.DataTexture(data, n * 2, KINDS, THREE.RGBAFormat, THREE.FloatType);
    pts.needsUpdate = true;
    const flat = (r, g, b) => { const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t; };
    const U = { tPts: { value: pts }, tStoneN: { value: flat(128, 255, 128) }, tStoneA: { value: flat(128, 210, 128) }, uScan: { value: 0 } };
    waiting = () => {
      if (!images.nor || !images.arm || U.uScan.value) return;
      for (const [m, u] of [['nor', U.tStoneN], ['arm', U.tStoneA]]) {
        const t = new THREE.Texture(images[m]);
        t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8;
        t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
        t.needsUpdate = true; u.value = t;
      }
      U.uScan.value = 1;
    };
    waiting();
    return (kit = U);
  }

  const COMMON = `
    attribute vec4 iPos; attribute vec4 iForm; attribute vec4 iMix; attribute vec4 iGnd;
    uniform vec4 uEye; uniform float uLens;
    // The larger stones of the terrain carry a seed above 2 and are seen from farther off.
    float sFar() { return step(1.5, iForm.w); }
    float sReach() { return sFar() > 0.5 ? clamp(iPos.w * 420.0, 70.0, 240.0) / uLens : min(uEye.w, clamp(iPos.w * 230.0, 16.0, 64.0)); }
    uniform vec4 uSink[2]; // quicksand (D.FPWorm): centre, radius, strength
    float sKept() { float k = 1.0; for (int i = 0; i < 2; i++) if (uSink[i].w > 0.0) k *= 1.0 - uSink[i].w * (1.0 - smoothstep(uSink[i].z * 0.85, uSink[i].z * 1.25, distance(iPos.xz, uSink[i].xy))); return k; }
    float sShow() { float R = sReach(); return (1.0 - smoothstep(R * mix(0.6, 0.75, sFar()), R, distance(iPos.xyz, uEye.xyz))) * sKept(); }
    float sSeed() { return fract(iForm.w); }
    // Flatter stones take the slab-like scans.
    float sKind() {
      float h = fract(sSeed() * 57.13 + 0.37);
      if (sFar() > 0.5) return floor(h * 4.0);
      return iForm.z < 0.43 ? (h < 0.4 ? 6.0 : h < 0.75 ? 7.0 : 5.0) : floor(h * ${KINDS}.0);
    }
    vec2 sSpan() { return vec2(0.82, mix(0.66, 0.88, (iForm.y - 0.62) / 0.38)); }
  `;

  const GND = `
        uniform highp sampler2D tGnd; uniform vec3 uGnd; // cell size and grid size of the terrain
        float gndAt(vec2 p) {
          vec2 g = clamp(p / uGnd.x, vec2(0.0), uGnd.yz - 1.001);
          ivec2 i = ivec2(floor(g)); vec2 t = g - vec2(i);
          float a = texelFetch(tGnd, i, 0).r, d = texelFetch(tGnd, i + ivec2(1, 0), 0).r;
          float b = texelFetch(tGnd, i + ivec2(0, 1), 0).r, c = texelFetch(tGnd, i + ivec2(1, 1), 0).r;
          return t.x + t.y <= 1.0 ? a + (d - a) * t.x + (b - a) * t.y : c + (b - c) * (1.0 - t.x) + (d - c) * (1.0 - t.y);
        }
`;

  const f = (x) => x.toFixed(5);

  function material(THREE, U, colorGLSL, fine) {
    const T = D.FPAssets.tex, W = D.FPRain, K = shared(THREE), Z = D.FPSightGravel;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
    mat.customProgramCacheKey = () => 'fp-stones-' + (fine ? 'near' : 'far') + (Z ? '-sight' : '');
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, W.wetU, U, K, {
        tSand: { value: T.dsand.diff }, tGround: { value: T.gravel.diff }, tRock: { value: T.drock.diff }, tBed: { value: T.rock.diff },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          ${Z ? Z.common(COMMON) : COMMON}
          ${GND}
          uniform sampler2D tSand, tGround, tRock, tBed; uniform highp sampler2D tPts;
          varying vec3 vUnder; varying vec3 vStone; varying vec4 vS; varying vec3 vWP; varying vec3 vWN; varying vec3 vGN;
          varying vec4 vUV; varying vec4 vXf; varying vec3 vSc;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }`)
        .replace('#include <beginnormal_vertex>', `
          vec2 wp = iPos.xz;
          float show = sShow(), seed = sSeed(), r = iPos.w, far = sFar();
          ${colorGLSL}
          // The terrain's own stones keep their warmer sandstone tone.
          if (far > 0.5) vStone = mix(vec3(0.3, 0.19, 0.115) * (0.82 + s2 * 0.36), vStone, 0.35);
          int kind = int(sKind() + 0.5), pi = int(position.x + 0.5) * 2;
          vec3 p = texelFetch(tPts, ivec2(pi + 1, kind), 0).xyz;
          ${fine ? `float ease = smoothstep(${f(EASE0)}, ${f(EASE1)}, distance(iPos.xyz, uEye.xyz) * uLens / r);
          p = mix(texelFetch(tPts, ivec2(pi, kind), 0).xyz, p, ease);` : ''}
          vec2 guv = uv;
          float soft = 1.0 - wG * (1.0 - iMix.w);
          if (position.y > 0.5) {
            // The foot runs on below the ground, spreading a little.
            p = vec3(p.x * 1.04, p.y - 0.5, p.z * 1.04);
            guv = 0.5 + (uv - 0.5) * 0.9;
          }
          // Each stone leans its own way and is bedded to its own depth.
          float lean = (s4 - 0.5) * 0.35;
          p.y += lean * p.x * smoothstep(0.0, 0.8, p.y);
          vec2 span = sSpan();
          float tall = iForm.z * show;
          vec3 sc = vec3(span.x, max(tall, 0.02), span.y);
          float sink = (0.0 + 0.08 * fract(seed * 3.77) + 0.06 * soft) * r * max(iForm.z, 0.4);
          vec3 q = p * sc * r * mix(0.7, 1.0, show);
          q.y -= (1.0 - show) * 0.1 * r + sink;
          float c = cos(iForm.x), s = sin(iForm.x);
          mat2 rot = mat2(c, s, -s, c);
          q.xz = rot * q.xz;
          float plane = iGnd.z * q.x + iGnd.w * q.z;
          // The foot follows the ground itself; the crown keeps its shape.
          float bend = 1.0 - smoothstep(0.0, 0.7, p.y);
          float lie = bend > 0.0 ? gndAt(iPos.xz + q.xz) - iPos.y : plane;
          q.y += (lie - plane) * bend;
          float above = (q.y + plane - lie) / max(r * sc.y, 0.01);
          q.y += plane;
          vGN = normalize(vec3(-iGnd.z, 1.0, -iGnd.w));
          vSc = 1.0 / sc;
          vXf = vec4(c, s, iGnd.z, iGnd.w);
          vec3 nrm = normalize(vec3(p.x, max(p.y, 0.0) * 1.3 + 0.1, p.z) * vSc);
          nrm.xz = rot * nrm.xz;
          vWN = normalize(nrm + vec3(-iGnd.z, 0.0, -iGnd.w) * nrm.y);
          vWP = iPos.xyz + q;
          vS = vec4(above, show, r, soft);
          vec2 cell = vec2(mod(float(kind), ${COLS}.0), floor(float(kind) / ${COLS}.0 + 0.01));
          vec2 auv = (cell * ${TILE}.0 + ${PAD}.0 + guv * ${TILE - 2 * PAD}.0) / vec2(${TILE * COLS}.0, ${TILE * ROWS}.0);
          vUV = vec4(auv, crust, far);
          vec3 objectNormal = vWN;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = show > 0.0 ? vWP : iPos.xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tStoneN, tStoneA; uniform float uScan;
          varying vec3 vUnder; varying vec3 vStone; varying vec4 vS; varying vec3 vWP; varying vec3 vWN; varying vec3 vGN;
          varying vec4 vUV; varying vec4 vXf; varying vec3 vSc;
          ${W.wetGLSL}
          vec3 sN; float sRough; float sAO; float sDir;`)
        .replace('#include <map_fragment>', `
          float show = vS.y, soft = vS.w, crust = vUV.z;
          vec3 A = texture2D(tStoneA, vUV.xy).rgb;
          vec3 on = texture2D(tStoneN, vUV.xy).xyz * 2.0 - 1.0;
          on = normalize(on * vSc);
          on.xz = mat2(vXf.x, vXf.y, -vXf.y, vXf.x) * on.xz;
          on = normalize(on + vec3(-vXf.z, 0.0, -vXf.w) * on.y);
          float L = mix(1.0, A.r * 2.0, 1.0 - 0.5 * crust), ao = A.g, warm = (A.b - 0.5) * 2.5;
          vec3 wn = normalize(mix(normalize(vWN), on, uScan * (1.0 - 0.6 * crust)));
          vec3 col = vStone * clamp(1.0 + (L - 1.0) * 0.8, 0.45, 1.7);
          col *= vec3(1.0 + warm * 0.07, 1.0, 1.0 - warm * 0.1);
          col *= mix(0.78, 1.1, smoothstep(0.4, 1.0, ao));
          // Grit and sand lie in the hollows of the foot and creep up its cracks.
          float hgt = vS.x + (L - 1.0) * 0.35 + (ao - 0.85) * 0.5;
          col *= mix(mix(0.8, 0.92, soft), 1.0, smoothstep(0.0, 0.5, hgt));
          float foot = 1.0 - smoothstep(0.0, mix(0.2, 0.36, soft), hgt);
          float dust = smoothstep(0.75, 1.0, wn.y) * (0.1 + 0.08 * soft) + (1.0 - smoothstep(0.45, 0.8, ao)) * 0.12 * smoothstep(0.3, 0.8, wn.y);
          col = mix(col, vUnder * mix(0.92, 1.04, clamp(L * 0.5, 0.0, 1.0)), max(foot * mix(0.55, 0.85, soft), dust));
          sN = normalize(mix(wn, vGN, foot * mix(0.55, 0.8, soft)));
          col = mix(vUnder, col, show);
          sN = normalize(mix(vGN, sN, show));
          sAO = mix(1.0, mix(mix(0.62, 1.08, smoothstep(0.35, 1.0, ao)) * mix(0.75, 1.0, smoothstep(0.0, 0.5, hgt)), 1.0, foot * soft * 0.7), show);
          // Sunlight is kept out of the deepest cracks.
          sDir = mix(1.0, mix(0.75, 1.05, smoothstep(0.4, 0.95, ao)), show * (1.0 - foot));
          sRough = mix(0.93, 0.72, smoothstep(0.7, 1.5, L) * (1.0 - foot));
          if (uWet.x > 0.0) {
            col = wetAlbedo(col, mix(0.62, 0.66, soft), uWet.x * 0.92);
            sRough = mix(sRough, 0.6, uWet.x * 0.8);
            wetSheen = uWet.x * mix(0.4, 0.1, soft);
          }
          diffuseColor.rgb = col;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(sN, 0.0)).xyz);')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= sAO; reflectedLight.indirectSpecular *= sAO;
          reflectedLight.directDiffuse *= sDir; reflectedLight.directSpecular *= sDir;
          if (uWet.x > 0.0) reflectedLight.indirectSpecular += wetSky(normalize(cameraPosition - vWP), normalize(mix(wn, vGN, 0.5)), 0.7) * wetSheen;`);
      if (Z) { sh.vertexShader = Z.patch(sh.vertexShader, false); sh.fragmentShader = Z.patch(sh.fragmentShader, false); }
    };
    return mat;
  }

  /** Shade on the ground: a tight dark seam, a soft halo, and a shadow that softens away from the stone. */
  function shadeMaterial(THREE, U) {
    const ext = decode().map((s) => `vec2(${f(s.ex)}, ${f(s.ez)})`).join(', ');
    return new THREE.ShaderMaterial({
      uniforms: U,
      side: THREE.DoubleSide,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `${COMMON}
        uniform vec4 uSun;
        ${GND}
        const vec2 EXT[${KINDS}] = vec2[${KINDS}](${ext});
        varying vec4 vQ; varying vec4 vE; varying vec2 vK;
        void main() {
          float show = sShow();
          float r = iPos.w * mix(0.7, 1.0, show);
          vec2 e = EXT[int(sKind() + 0.5)] * sSpan() * 0.95;
          float c = cos(iForm.x), s = sin(iForm.x);
          vec2 f = uSun.xy, sd = vec2(-f.y, f.x);
          // The stone's long axis in the frame of the shadow.
          vec2 ax = vec2(c, s);
          vec2 la = vec2(dot(ax, f), dot(ax, sd));
          float len = min(iForm.z * 0.95 * uSun.z, 2.4) * show;
          float m = max(e.x, e.y) * 1.6;
          float along = mix(-m, len + m, position.x * 0.5 + 0.5);
          float across = position.y * m;
          vec2 o = (f * along + sd * across) * r;
          vec3 p = iPos.xyz + vec3(o.x, 0.0, o.y);
          p.y = gndAt(p.xz) + 0.008 + 0.0006 * distance(iPos.xyz, uEye.xyz);
          vQ = vec4(along, across, len, show);
          vE = vec4(la, e);
          vK = vec2(uSun.w * (1.0 - smoothstep(0.3, 0.6, iGnd.x) * 0.4), mix(0.6, 1.0, iMix.x) * (1.0 - smoothstep(0.3, 0.6, iGnd.x) * 0.4));
          gl_Position = show > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec4 vQ; varying vec4 vE; varying vec2 vK;
        float ell(vec2 q) { vec2 l = vec2(dot(q, vE.xy), dot(q, vec2(-vE.y, vE.x))); return length(l / vE.zw); }
        void main() {
          float d0 = ell(vQ.xy);
          float contact = ((1.0 - smoothstep(0.95, 1.3, d0)) * 0.24 + (1.0 - smoothstep(0.85, 1.55, d0)) * 0.16) * vK.y;
          float t = clamp(vQ.x / max(vQ.z, 0.01), 0.0, 1.0);
          float d = ell((vQ.xy - vec2(t * vQ.z, 0.0)) / (1.0 - 0.3 * t));
          float w = 0.1 + 0.35 * t;
          float cast_ = (1.0 - smoothstep(1.0 - w, 1.0 + w, d)) * (1.0 - 0.6 * t * t);
          // Nothing under the stone itself, where the decal could creep over its foot.
          float k = min(0.6, max(contact, cast_ * vK.x * 1.2) + contact * 0.2 * cast_) * vQ.w * smoothstep(0.6, 0.9, d0);
          gl_FragColor = vec4(vec3(1.0) - k * vec3(1.0, 0.98, 0.9), 1.0);
        }`,
    });
  }

  /** Two sets of stones, coarse and fine, each with its shade. */
  function create(THREE, U, colorGLSL, STRIDE, MAX) {
    U.uLens = { value: 1 };
    U.tGnd = { value: null }; U.uGnd = { value: new THREE.Vector3(1, 2, 2) };
    const NEAR = 1200;
    const shadeMat = shadeMaterial(THREE, U);
    if (D.FPSightGravel) for (const k of ['vertexShader', 'fragmentShader']) shadeMat[k] = D.FPSightGravel.patch(shadeMat[k].replace(COMMON, () => D.FPSightGravel.common(COMMON)), true);
    const set = (n, cap, fine) => {
      const data = new Float32Array(cap * STRIDE);
      const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
      const sg = geometry(THREE, n), qg = new THREE.InstancedBufferGeometry();
      // The near shade is a small grid, so it lies on uneven ground.
      const qn = fine ? 4 : 1, QV = [], QI = [];
      for (let j = 0; j <= qn; j++) for (let i = 0; i <= qn; i++) QV.push((i / qn) * 2 - 1, (j / qn) * 2 - 1, 0);
      for (let j = 0; j < qn; j++) for (let i = 0; i < qn; i++) { const a = j * (qn + 1) + i; QI.push(a, a + qn + 1, a + 1, a + 1, a + qn + 1, a + qn + 2); }
      qg.setAttribute('position', new THREE.Float32BufferAttribute(QV, 3));
      qg.setIndex(QI);
      qg.instanceCount = 0;
      ['iPos', 'iForm', 'iMix', 'iGnd'].forEach((a, i) => { const at = new THREE.InterleavedBufferAttribute(buf, 4, i * 4); sg.setAttribute(a, at); qg.setAttribute(a, at); });
      const stones = new THREE.Mesh(sg, material(THREE, U, colorGLSL, fine)), shade = new THREE.Mesh(qg, shadeMat);
      stones.name = fine ? 'scatterNear' : 'scatter'; shade.name = 'scatterShade';
      stones.receiveShadow = true; shade.renderOrder = -10;
      const o = { data, buf, sg, qg, stones, shade, n: 0, cap };
      o.done = () => {
        sg.instanceCount = qg.instanceCount = o.n;
        buf.clearUpdateRanges(); buf.addUpdateRange(0, Math.max(1, o.n) * STRIDE); buf.needsUpdate = true;
      };
      return o;
    };
    const far = set(COARSE, MAX, false), near = set(FINE, NEAR, true);
    if (D.FPSightGravel) D.FPSightGravel.attach(THREE, U, [far, near]);
    let lens = 1;
    return {
      far, near, meshes: [far.stones, far.shade, near.stones, near.shade],
      lens(camera) {
        const l = 1 / Math.tan(((camera.fov || 70) * Math.PI) / 360) * 0.7002;
        const v = 1 / (1 + (Math.min(l, 4) - 1) * Math.max(0, Math.min(1, (l - 1.25) / 0.65)));
        U.uLens.value = v;
        const moved = Math.abs(v - lens) > 0.05 * lens;
        if (moved) lens = v;
        return moved;
      },
      /** Take the heights of the terrain mesh, for the shade to lie on. */
      ground(terrain) {
        const geo = terrain.mesh.geometry, P = geo.attributes.position.array;
        const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1, h = new Float32Array(nx * ny);
        for (let i = 0; i < h.length; i++) h[i] = P[i * 3 + 1];
        if (U.tGnd.value) U.tGnd.value.dispose();
        const t = new THREE.DataTexture(h, nx, ny, THREE.RedFormat, THREE.FloatType);
        t.needsUpdate = true; U.tGnd.value = t;
        U.uGnd.value.set(geo.parameters.width / (nx - 1), nx, ny);
      },
      begin() { far.n = near.n = 0; },
      /** How much farther the terrain's stones are drawn through the zoomed sight. */
      stretch() { return 1.06 / lens; },
      /** Where a stone at `dist` goes: the fine set while it can come within easing range. */
      slot(dist, r, slack) {
        const o = r >= SMALL && (dist - slack) * lens < r * EASE1 * 1.05 && near.n < NEAR ? near : far;
        if (o.n >= o.cap) return null;
        return o;
      },
      put(c, i, dist, slack) {
        const o = this.slot(dist, c[i + 3], slack);
        if (!o) return false;
        o.data.set(c.subarray(i, i + STRIDE), o.n++ * STRIDE);
        return true;
      },
      end() { far.done(); near.done(); },
      count() { return far.n + near.n; },
    };
  }

  D.FPStones = { KINDS, FINE, COARSE, decode, geometry, create, ready: () => !!(kit && kit.uScan.value) };
})(typeof window !== 'undefined' ? window : globalThis);
