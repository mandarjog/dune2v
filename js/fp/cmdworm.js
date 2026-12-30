/* global Dune2 */
/**
 * Sandworms seen from the command camera. The same massive, ringed cylinder as in
 * first person, reared up out of a collapsing pit with its round maw to the sky.
 * The sand around it is the terrain itself; the body keeps clear of rock, and it
 * goes on sinking well after the simulation has let the worm go.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const R0 = 14; // body radius, meters
  const SIDES = 84;
  const W = SIDES + 1;
  const LEN = 64; // depth of the built trunk
  const HIGH = 14; // height of the lip above the ground when surfaced
  const LOW = -24; // ... and when wholly under
  const BANK = 0.8; // where the sand piles highest, in body radii
  const DIVE = 3.2; // seconds to withdraw below the sand
  const PUSH = 3; // how far closing jaws thrust forward
  const SETTLE = 14; // seconds for the hollow to fade afterwards

  let THREE = null, parent = null, kit = null, ground = null;
  const worms = new Map();
  const falls = [], spare = [];

  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, v) => {
    const t = sat((v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
  function seeded(s) {
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  }
  /** Noise that wraps around the trunk. */
  const around = (a, d, cells, along, o) => {
    const k = cells / TAU;
    return D.CmdTerrain.noise(Math.cos(a) * k + d / along + o, Math.sin(a) * k + (d / along) * 0.6 + o * 1.7, 2);
  };

  // ---------- the body, in its own frame: x, z across and s down from the lip ----------
  const THROAT = [[2.6, 0.8], [5, 0.78], [7.5, 0.75], [10, 0.7], [12.5, 0.63], [14.5, 0.54], [16.5, 0.42], [18, 0.28], [19, 0.13], [19.4, 0]];
  function throat(s) {
    for (let i = 1; i < THROAT.length; i++) {
      const [s1, r1] = THROAT[i], [s0, r0] = THROAT[i - 1];
      if (s <= s1) return mix(r0, r1, sat((s - s0) / (s1 - s0)));
    }
    return 0;
  }
  const lobe = (a) => Math.cos(a * 3 + 0.5);
  const outline = (a, s) => 1 + lobe(a) * 0.07 * (1 - sstep(0, 22, s));

  function profile() {
    const rows = THROAT.slice().reverse().map(([s, r]) => ({ s, r, kind: 0 }));
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      rows.push({ s: 1.5 - Math.sin(t * Math.PI) * 1.9, r: 0.905 - Math.cos(t * Math.PI) * 0.1, kind: 1, t });
    }
    for (let s = 2.4; s <= LEN; s += 0.9) rows.push({ s, r: 1.005 + 0.06 * sstep(3, 30, s), kind: 2 });
    return rows;
  }

  function* buildHide() {
    const rows = profile(), n = rows.length * W;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = new Float32Array(n * 2), info = new Float32Array(n * 3);
    const H = new Float32Array(n);
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j];
      if (j % 8 === 7) yield;
      const s = Math.max(0, row.s);
      for (let i = 0; i <= SIDES; i++) {
        const a = ((i % SIDES) / SIDES) * TAU, k = j * W + i;
        const rag = around(a, 0, 9, 1, 3) * 1.8 + around(a, 5, 30, 1, 8) * 0.8;
        let d = row.s, h = 0;
        if (row.kind === 0) {
          d += rag * (1 - sstep(2, 7, s));
          h = Math.sin(a * 14 + around(a, s, 6, 6, 2) * 5) * 0.35 * sat(row.r * 2);
        } else {
          const outer = row.kind === 1 ? row.t * 0.5 : 0.5 + 0.5 * sstep(2, 7, s);
          d += rag * (1 - sstep(1, 10, s)) + lobe(a) * -1.1 * (1 - sstep(0, 12, s));
          const warp = around(a, s, 6, 16, 11) * 5;
          // Overlapping armour rings, each tucked under the one before.
          const ph = (s - 5 + warp * 0.8) / 7.5, f = ph - Math.floor(ph);
          const ring = (f < 0.82 ? mix(-0.5, 0.75, sstep(0, 0.7, f)) : mix(0.75, -0.5, sstep(0.82, 1, f))) * sstep(5, 9, s);
          const lump = around(a, s + warp, 12, 6, 5) * 1.5 + around(a, s, 34, 2.5, 9) * 0.8;
          const plate = Math.pow(Math.abs(around(a, s, 20, 9, 21)), 0.6) * 1.6 - 0.5;
          h = lump * (0.5 + outer * 0.7) + (ring * 1.25 + plate) * outer;
        }
        const rad = row.r ? R0 * row.r * outline(a, s) + h : 0;
        H[k] = h;
        P[k * 3] = Math.cos(a) * rad; P[k * 3 + 1] = Math.sin(a) * rad; P[k * 3 + 2] = d;
      }
    }
    const idx = [];
    let len = 0;
    for (let j = 0; j < rows.length; j++) {
      const row = rows[j];
      if (j % 8 === 7) yield;
      if (j) len += Math.hypot(row.s - rows[j - 1].s, (row.r - rows[j - 1].r) * R0);
      for (let i = 0; i <= SIDES; i++) {
        const m = i % SIDES, k = j * W + i, o = k * 3, a = (m / SIDES) * TAU;
        const l = (j * W + ((m + SIDES - 1) % SIDES)) * 3, r = (j * W + ((m + 1) % SIDES)) * 3;
        const u = (Math.max(0, j - 1) * W + i) * 3, v = (Math.min(rows.length - 1, j + 1) * W + i) * 3;
        const ax = P[r] - P[l], ay = P[r + 1] - P[l + 1], az = P[r + 2] - P[l + 2];
        const bx = P[v] - P[u], by = P[v + 1] - P[u + 1], bz = P[v + 2] - P[u + 2];
        const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, nl = Math.hypot(x, y, z);
        if (nl < 1e-6) N[o + 2] = -1;
        else (N[o] = x / nl), (N[o + 1] = y / nl), (N[o + 2] = z / nl);
        uv[k * 2] = (i / SIDES) * 3; uv[k * 2 + 1] = len / 30;
        const inner = row.kind === 0 ? 1 : row.kind === 1 ? sat(1 - row.t * 2.2) : 0;
        const deep = row.kind === 0 ? Math.pow(1 - sstep(1.5, 13, row.s), 1.6) : 1;
        let g = (0.95 + Math.max(-0.5, Math.min(0.25, H[k] * 0.4))) * deep * mix(1, 0.8, inner);
        g *= 0.88 + around(a, row.s, 7, 12, 31) * 0.35;
        col[o] = g * mix(1, 1.05, inner); col[o + 1] = g * mix(1, 0.82, inner); col[o + 2] = g * mix(1, 0.72, inner);
        info[o] = row.s; info[o + 1] = inner; info[o + 2] = sat(H[k] * 0.5 + 0.5);
        if (j < rows.length - 1 && i < SIDES) idx.push(k, k + 1, k + W, k + 1, k + W + 1, k + W);
      }
    }
    return { rows, n, P, N, col, uv, info, idx };
  }

  /** Dense ranks of bristle-like teeth hooked back down the gullet, thick enough to read from far above. */
  function buildTeeth() {
    const rnd = seeded(77), pos = [], col = [];
    const ranks = [[2.6, 64, 4.2, 1], [4.0, 60, 4.6, 0.85], [5.6, 54, 4.6, 0.66], [7.4, 48, 4.4, 0.48], [9.4, 40, 4.0, 0.32], [11.5, 32, 3.4, 0.18]];
    ranks.forEach(([s0, n, size, shade], k) => {
      for (let i = 0; i < n; i++) {
        const a = ((i + rnd() * 0.9) / n) * TAU + k * 0.37, s = s0 + (rnd() - 0.5) * 1.3 + Math.sin(a * 4 + k) * 0.4;
        const c = Math.cos(a), sn = Math.sin(a);
        const r = R0 * throat(Math.max(2.6, s)) * outline(a, s) + 0.9, l = size * (0.65 + rnd() * 0.6), w = 0.28 + rnd() * 0.26;
        const back = l * (0.7 + rnd() * 0.6), sk = (rnd() - 0.5) * 1.0, lit = shade * (0.45 + rnd() * 0.7);
        const at = (q, side, d) => [c * q - sn * side, sn * q + c * side, d];
        const sec = (q, side, d, m) => [at(q, side - w * m, d), at(q, side + w * m, d), at(q + 0.1, side, d - w * 2 * m)];
        const A = sec(r, 0, s, 1), B = sec(r - l * 0.62, sk * 0.5, s + back * 0.35, 0.75), C = at(r - l * 0.85, sk, s + back);
        const tri = (p, q, t, k0, k1, k2) => {
          pos.push(...p, ...q, ...t);
          for (const g of [k0, k1, k2]) col.push(g * lit, g * lit * 0.94, g * lit * 0.85);
        };
        for (let e = 0; e < 3; e++) {
          const f = (e + 1) % 3;
          tri(A[e], A[f], B[e], 0.3, 0.3, 0.85);
          tri(A[f], B[f], B[e], 0.3, 0.85, 0.85);
          tri(B[e], B[f], C, 0.85, 0.85, 1.1);
        }
      }
    });
    return { P: new Float32Array(pos), col: new Float32Array(col) };
  }

  /** Sheets of sand spilling over the lip into the gullet. */
  const CURTAINS = 9, FALL = 7, COLS = 8;
  function buildFalls() {
    const rnd = seeded(5), list = [], uv = [], idx = [];
    for (let c = 0; c < CURTAINS; c++) {
      const base = c * (FALL + 1) * (COLS + 1), seed = rnd();
      list.push({ a0: (c / CURTAINS) * TAU + rnd() * 0.3, span: 0.35 + rnd() * 0.35, base, len: 8 + rnd() * 5 });
      for (let r = 0; r <= FALL; r++) for (let q = 0; q <= COLS; q++) {
        uv.push(q / COLS, r / FALL, seed);
        const i = base + r * (COLS + 1) + q;
        if (r < FALL && q < COLS) idx.push(i, i + 1, i + COLS + 1, i + 1, i + COLS + 2, i + COLS + 1);
      }
    }
    return { list, n: uv.length / 3, uv: new Float32Array(uv), idx };
  }

  let building = null;
  function resources(budget) {
    if (kit) return kit;
    if (!building) building = build();
    const t0 = budget ? performance.now() : 0;
    while (!building.next().done) if (budget && performance.now() - t0 > budget) return null;
    building = null;
    return kit;
  }
  function* build() {
    const T = D.FPAssets.tex.worm;
    const k = { hide: yield* buildHide(), teeth: buildTeeth(), falls: buildFalls(), T };
    yield;
    k.hide.X = flex(k.hide.P);
    k.teeth.X = flex(k.teeth.P);
    kit = k;
  }

  /** Hide material: darker and rougher than the sand, caked where it meets the ground. */
  function hideMaterial(U) {
    const m = new THREE.MeshStandardMaterial({ map: kit.T.diff, normalMap: kit.T.nor, normalScale: new THREE.Vector2(1.8, 1.8), vertexColors: true, roughness: 0.92 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 info; varying vec3 vI; varying vec3 vWp; varying vec3 vWn;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvI = info; vWp = (modelMatrix * vec4(transformed, 1.0)).xyz; vWn = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tN; uniform vec3 uSand; uniform vec4 uG; varying vec3 vI; varying vec3 vWp; varying vec3 vWn;')
        .replace('#include <map_fragment>', `
          vec3 tx = texture2D(map, vMapUv).rgb;
          vec3 t2 = texture2D(map, vMapUv * 2.7 + 0.3).rgb;
          float lum = dot(tx * 0.65 + t2 * 0.35, vec3(0.3, 0.59, 0.11));
          vec4 nz = texture2D(tN, vMapUv * vec2(0.6667, 0.5));
          // Weathered, leathery rock of a hide; dull red-brown within.
          vec3 flesh = mix(vec3(0.24, 0.18, 0.13), vec3(0.16, 0.09, 0.065), vI.y);
          flesh *= mix(vec3(0.8, 0.82, 0.86), vec3(1.2, 1.1, 1.0), nz.r);
          vec3 hideC = flesh * clamp(pow(max(lum, 0.01) / 0.24, 1.8), 0.35, 1.9);
          hideC *= 0.7 + 0.55 * vI.z;
          diffuseColor.rgb = hideC;
          // Sand clings low on the trunk and runs off the lip after breaching.
          float over = vWp.y - uG.x;
          float run = texture2D(tN, vec2(vMapUv.x * 2.0, vI.x / 40.0 - uG.w * 0.25)).g;
          float cake = (1.0 - smoothstep(2.0, 6.5, over + (nz.g - 0.5) * 6.0 + (lum - 0.24) * 18.0)) * 0.85;
          float film = smoothstep(0.62, 0.8, run + uG.y * 0.25 - 0.05) * uG.y;
          float grit = (1.0 - vI.z) * smoothstep(1.0, 6.0, vI.x) * 0.35 * smoothstep(0.3, 0.6, nz.r);
          float sandK = clamp(max(max(cake, film * 0.6), grit * 0.6), 0.0, 1.0) * (1.0 - vI.y * 0.7);`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * (0.85 + (lum - 0.2) * 1.5) * 0.95, sandK);`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, sandK * 0.6));');
    };
    m.customProgramCacheKey = () => 'cmd-worm';
    return m;
  }
  function toothMaterial() {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.52, 0.45, 0.36), roughness: 0.55, vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      // Deep in the throat the sun reaches only the upper ranks.
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nfloat tk = clamp(vColor.r * 1.3, 0.0, 1.0) * 0.75; reflectedLight.directDiffuse *= tk; reflectedLight.directSpecular *= tk;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.18;');
    };
    m.customProgramCacheKey = () => 'cmd-teeth';
    return m;
  }
  /** Sunlight dies away down the gullet, and fog of war dims the body like the ground. */
  function fogTail(m, ground) {
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      prev(sh);
      sh.uniforms.tMap = ground.U.tMap; sh.uniforms.uMap = ground.U.uMap; sh.uniforms.uFogOn = ground.U.uFogOn;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFog;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvFog = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFog; uniform sampler2D tMap; uniform vec2 uMap; uniform float uFogOn;')
        .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= 1.0 - min(1.0, texture2D(tMap, vFog / uMap).g * 1.08) * uFogOn;');
      if (m.map) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nfloat dk = mix(1.0, 0.55 * (1.0 - smoothstep(2.0, 14.0, vI.x)), vI.y); reflectedLight.directDiffuse *= dk; reflectedLight.directSpecular *= dk;')
        .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= 1.0 - vI.y * smoothstep(5.0, 13.0, vI.x);');
    };
    return m;
  }

  function fallMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      vertexShader: `attribute vec3 fq; varying vec3 vQ;
        #include <common>
        #include <fog_pars_vertex>
        void main(){ vQ = fq; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
        }`,
      fragmentShader: `uniform sampler2D tN; uniform vec2 uFall; uniform vec3 uTint; varying vec3 vQ;
        #include <common>
        #include <fog_pars_fragment>
        void main(){
          float t = vQ.y;
          vec2 uv = vec2(vQ.x * 0.5 + vQ.z * 7.0, t * 0.25 - uFall.y * 0.3);
          float s = texture2D(tN, uv).g * 0.55 + texture2D(tN, uv * vec2(2.1, 0.8) - vec2(0.3, uFall.y * 0.12)).r * 0.45;
          float edge = 1.0 - smoothstep(0.1, 0.5, abs(vQ.x - 0.5));
          // Each sheet comes in at its own strength.
          float k = clamp(uFall.x * 1.6 - vQ.z * 0.7, 0.0, 1.0);
          float a = smoothstep(0.32, 0.62, s + (k - 0.6) * 0.3) * edge * k * smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.4, 1.0, t));
          gl_FragColor = vec4(uTint * (0.75 + 0.5 * s) * (1.0 - t * 0.75), a * 0.9);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: true,
    });
  }

  function makeBody(ground) {
    const K = resources(), H = K.hide;
    const U = { tN: ground.U.tN, uSand: ground.U.uSand, uG: { value: new THREE.Vector4() } };
    const dyn = (n) => new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', dyn(H.n));
    g.setAttribute('normal', dyn(H.n));
    g.setAttribute('uv', new THREE.BufferAttribute(H.uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(H.col, 3));
    g.setAttribute('info', new THREE.BufferAttribute(H.info, 3));
    g.setIndex(H.idx);
    const hide = new THREE.Mesh(g, fogTail(hideMaterial(U), ground));
    hide.castShadow = hide.receiveShadow = true;
    hide.frustumCulled = false;
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', dyn(K.teeth.P.length / 3));
    tg.setAttribute('normal', dyn(K.teeth.P.length / 3));
    tg.setAttribute('color', new THREE.BufferAttribute(K.teeth.col, 3));
    const teeth = new THREE.Mesh(tg, fogTail(toothMaterial(), ground));
    teeth.frustumCulled = false;
    teeth.receiveShadow = true;
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', dyn(K.falls.n));
    fg.setAttribute('fq', new THREE.BufferAttribute(K.falls.uv, 3));
    fg.setIndex(K.falls.idx);
    const fm = fallMaterial();
    Object.assign(fm.uniforms, { tN: U.tN, uFall: { value: new THREE.Vector2() }, uTint: { value: new THREE.Vector3(1, 0.7, 0.45) } });
    const pour = new THREE.Mesh(fg, fm);
    pour.frustumCulled = false;
    pour.renderOrder = 1;
    const o = new THREE.Group();
    o.add(hide, teeth, pour);
    o.visible = false;
    parent.add(o);
    return { ground, o, hide, teeth, pour, U, fr: new Float32Array((LEN + 2) * 12) };
  }

  // ---------- posing ----------
  /**
   * Lay out the spine from the lip downward: the head leans along (lx, lz) and the
   * trunk straightens beneath it. Frames hold origin, A, B and T, with A × B = T.
   */
  function laySpine(v) {
    const fr = v.b.fr, k = v.k;
    let x = 0, y = 0, z = 0;
    for (let s = 0; s < LEN + 2; s++) {
      const q = 1 - 0.8 * sstep(HIGH, HIGH + 18, s) + Math.sin(v.t * 1.1 - s * 0.12) * 0.04;
      let tx = -v.lx * q, ty = -1, tz = -v.lz * q;
      const l = Math.hypot(tx, ty, tz);
      tx /= l; ty /= l; tz /= l;
      // A is a fixed bearing of this worm's own, squared off against T.
      let ax = v.ca - tx * (v.ca * tx + v.sa * tz), ay = -ty * (v.ca * tx + v.sa * tz), az = v.sa - tz * (v.ca * tx + v.sa * tz);
      const al = Math.hypot(ax, ay, az);
      ax /= al; ay /= al; az /= al;
      const o = s * 12;
      fr[o] = x; fr[o + 1] = y; fr[o + 2] = z;
      fr[o + 3] = ax; fr[o + 4] = ay; fr[o + 5] = az;
      fr[o + 6] = ty * az - tz * ay; fr[o + 7] = tz * ax - tx * az; fr[o + 8] = tx * ay - ty * ax;
      fr[o + 9] = tx; fr[o + 10] = ty; fr[o + 11] = tz;
      x += tx * k; y += ty * k; z += tz * k;
    }
    // Pin the trunk where it leaves the ground when fully risen, so it slides out along itself.
    const pin = Math.round(HIGH) * 12, ox = v.x - fr[pin], oz = v.z - fr[pin + 2], oy = v.y + v.lift * k;
    for (let s = 0; s < LEN + 2; s++) (fr[s * 12] += ox), (fr[s * 12 + 1] += oy), (fr[s * 12 + 2] += oz);
  }

  const F12 = new Float64Array(13); // the last holds the depth sampled
  function frameAt(fr, s) {
    const q = Math.max(0, Math.min(LEN, s)), i = Math.floor(q), t = q - i, o = i * 12;
    for (let e = 0; e < 12; e++) F12[e] = fr[o + e] + (fr[o + 12 + e] - fr[o + e]) * t;
    F12[12] = q;
    return F12;
  }

  /** Per-vertex terms for flexing the jaws: weight, lobe, thrust, breath phase (cos, sin). */
  function flex(P) {
    const n = P.length / 3, o = new Float32Array(n * 5);
    for (let i = 0; i < n; i++) {
      const s = P[i * 3 + 2], a = Math.atan2(P[i * 3 + 1], P[i * 3]);
      o.set([1 - sstep(2, 16, s), 0.35 * lobe(a), 1 - sstep(0, 14, s), Math.cos(a * 3), Math.sin(a * 3)], i * 5);
    }
    return o;
  }
  const out = [0, 0, 0];
  /** Place one vertex: the jaws draw in by three lobes and thrust forward as they close. */
  function put(v, f, X, i, x, z, s, dst, o) {
    const w = X[i * 5];
    let sc = v.k, d = (s - f[12]) * v.k;
    if (w > 0) {
      sc *= 1 + w * ((v.open - 1) * (1 - X[i * 5 + 1] * v.pinchK) + 0.02 * (v.bs * X[i * 5 + 3] + v.bc * X[i * 5 + 4]));
      d -= v.pinch * PUSH * X[i * 5 + 2] * v.k;
    }
    const a = x * sc, b = z * sc;
    dst[o] = f[0] + f[3] * a + f[6] * b + f[9] * d;
    dst[o + 1] = f[1] + f[4] * a + f[7] * b + f[10] * d;
    dst[o + 2] = f[2] + f[5] * a + f[8] * b + f[11] * d;
  }
  const X1 = new Float32Array(5);
  function toWorld(v, a, rad, s) {
    X1[0] = 1 - sstep(2, 16, s); X1[1] = 0.35 * lobe(a); X1[2] = 1 - sstep(0, 14, s); X1[3] = Math.cos(a * 3); X1[4] = Math.sin(a * 3);
    put(v, frameAt(v.b.fr, s), X1, 0, Math.cos(a) * rad, Math.sin(a) * rad, s, out, 0);
    return out;
  }
  function pose(v) {
    v.pinch = sat(1 - v.open); v.pinchK = sat(v.pinch * 3);
    v.bs = Math.sin(v.t * 1.7); v.bc = Math.cos(v.t * 1.7);
    const H = kit.hide, fr = v.b.fr, g = v.b.hide.geometry, P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let j = 0; j < H.rows.length; j++) {
      const row = H.rows[j], f = frameAt(fr, row.s);
      for (let i = j * W, e = i + W; i < e; i++) {
        const o = i * 3;
        put(v, f, H.X, i, H.P[o], H.P[o + 1], H.P[o + 2], P, o);
        const m = H.N[o], n = H.N[o + 1], q = H.N[o + 2] - (row.kind ? v.pinch * 1.4 * H.X[i * 5] : 0);
        N[o] = f[3] * m + f[6] * n + f[9] * q;
        N[o + 1] = f[4] * m + f[7] * n + f[10] * q;
        N[o + 2] = f[5] * m + f[8] * n + f[11] * q;
      }
    }
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
    // Teeth share frames in runs; the head is nearly straight here.
    const T = kit.teeth.P, TX = kit.teeth.X, tg = v.b.teeth.geometry, Q = tg.attributes.position.array, QN = tg.attributes.normal.array;
    let at = -1, f = null;
    for (let i = 0, o = 0; o < T.length; i++, o += 3) {
      const s = Math.max(0, Math.min(LEN, Math.round(T[o + 2])));
      if (s !== at) (at = s), (f = frameAt(fr, s));
      put(v, f, TX, i, T[o], T[o + 1], T[o + 2], Q, o);
    }
    for (let o = 0; o < T.length; o += 9) {
      const ax = Q[o + 3] - Q[o], ay = Q[o + 4] - Q[o + 1], az = Q[o + 5] - Q[o + 2];
      const bx = Q[o + 6] - Q[o], by = Q[o + 7] - Q[o + 1], bz = Q[o + 8] - Q[o + 2];
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      for (let e = 0; e < 9; e += 3) (QN[o + e] = x), (QN[o + e + 1] = y), (QN[o + e + 2] = z);
    }
    tg.attributes.position.needsUpdate = tg.attributes.normal.needsUpdate = true;
    if (!v.b.pour.visible) return;
    const C = v.b.pour.geometry.attributes.position;
    for (const c of kit.falls.list) {
      let i = c.base;
      for (let r = 0; r <= FALL; r++) {
        const t = r / FALL, s = 0.2 + t * c.len;
        for (let q = 0; q <= COLS; q++, i++) {
          const a = c.a0 + (c.span * q) / COLS;
          toWorld(v, a, R0 * outline(a, s) * (mix(0.87, 0.79, sstep(0, 0.2, t)) - t * 0.3), s);
          C.array[i * 3] = out[0]; C.array[i * 3 + 1] = out[1]; C.array[i * 3 + 2] = out[2];
        }
      }
    }
    C.needsUpdate = true;
  }

  // ---------- keeping off the rock ----------
  function roomAt(env, v, x, z) {
    let d = env.ground.roomAt(x, z);
    for (const b of v.blocks) {
      const dx = Math.max(b[0] - x, 0, x - b[2]), dz = Math.max(b[1] - z, 0, z - b[3]);
      d = Math.min(d, Math.hypot(dx, dz));
    }
    return d;
  }
  function slope(env, v, x, z, e) {
    return [roomAt(env, v, x + e, z) - roomAt(env, v, x - e, z), roomAt(env, v, x, z + e) - roomAt(env, v, x, z - e)];
  }
  const WANT = R0 * 1.15 + 2; // open sand needed around the body's axis
  const score = (room, off) => Math.min(room, WANT * 0.8) * 3 + sat((room - WANT * 0.8) / (WANT * 0.2)) * 4 - off * 0.7;
  /** The nearest spot with enough open sand to hold the body. */
  function berth(env, v, x, z) {
    const want = WANT, T0 = roomAt(env, v, x, z);
    if (T0 >= want) return { x, z, room: T0 };
    // Search outward in rings for the closest place that fits.
    let best = { x, z, room: T0, s: score(T0, 0) };
    for (let r = 2.5; r <= 25; r += 2.5) {
      const n = 12 + r;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, d = roomAt(env, v, px, pz);
        const s = score(d, r);
        if (s > best.s) best = { x: px, z: pz, room: d, s };
      }
    }
    return best;
  }
  function findBlocks(game, v) {
    const T = D.FPFrame.TILE;
    v.blocks = [];
    for (const b of game.buildings || []) {
      const x0 = b.tileX * T, z0 = b.tileY * T, x1 = x0 + b.tileW * T, z1 = z0 + b.tileH * T;
      if (Math.abs((x0 + x1) / 2 - v.sx) < 110 && Math.abs((z0 + z1) / 2 - v.sz) < 110) v.blocks.push([x0, z0, x1, z1]);
    }
  }
  function groundUnder(env, x, z) {
    let y = env.ground.heightAt(x, z);
    for (let i = 0; i < 6; i++) y += env.ground.heightAt(x + Math.cos(i) * 12, z + Math.sin(i) * 12);
    return y / 7;
  }

  function create(env, w) {
    const F = D.FPFrame, sx = F.toWorldX(w.x), sz = F.toWorldZ(w.y);
    const tw = Math.random() * TAU;
    const v = {
      id: w.id, sx, sz, vx: 0, vz: 0, ox: 0, oz: 0, blocks: [], look: 0, mode: 'rumble', t: 0, ph: 0, age: 0, down: 0,
      lift: LOW, open: 0.4, k: 1, lx: 0, lz: 0, chew: 0, dust: 0, drive: 0, ca: Math.cos(tw), sa: Math.sin(tw),
      from: HIGH, shown: false, bites: 0,
      pit: { x: sx, z: sz, r: R0, seed: tw, depth: 0, floor: 0, lip: 1.8, dome: 0, rim: 0, rimAt: BANK, rimW: 0.75, tx: 1, tz: 0, tail: 0, len: 4, churn: 0, flow: 0, tremor: 0, t: 0, cx: 0, cz: 0, cut: 0, crack: 0 },
    };
    // The buried body lies away from whatever the worm is after, out in open sand.
    findBlocks(env.game, v);
    const b = berth(env, v, sx, sz);
    v.ox = v.gx = b.x - sx; v.oz = v.gz = b.z - sz;
    v.x = b.x; v.z = b.z; v.y = groundUnder(env, v.x, v.z);
    v.k = v.gk = fit(b.room);
    let prey = null, pd = 1e9;
    for (const u of env.game.units) {
      const d = Math.hypot(u.x - w.x, u.y - w.y);
      if (d < pd && D.Worms && D.Worms.isEdible(env.game, u)) (pd = d), (prey = u);
    }
    let best = -1e9;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU, dx = Math.cos(a), dz = Math.sin(a);
      const room = Math.min(roomAt(env, v, v.x + dx * 30, v.z + dz * 30), roomAt(env, v, v.x + dx * 50, v.z + dz * 50));
      const away = prey && pd > 0.5 ? -(dx * (prey.x - w.x) + dz * (prey.y - w.y)) / pd : Math.cos(a - tw) * 0.5;
      // Prefer a tail that trails across the view, where the swell shows its shape.
      const s = Math.min(room, 20) + away * 8 + Math.abs(dx) * 2;
      if (s > best) (best = s), (v.pit.tx = dx), (v.pit.tz = dz);
    }
    return v;
  }
  const fit = (room) => Math.max(0.6, Math.min(1, (room + 1) / WANT));

  /** A point on open sand around the worm, or null. */
  function sandy(env, v, a, r) {
    const x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r;
    return roomAt(env, v, x, z) > 3 && env.seen(x, z) ? { x, z, y: env.ground.heightAt(x, z) + env.ground.churnAt(x, z) } : null;
  }

  function breach(env, v) {
    const R = R0 * v.k;
    v.mode = 'up';
    v.age = 0;
    if (!v.shown) return;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * TAU + Math.random() * 0.15, p = sandy(env, v, a, R * (1.0 + Math.random() * 0.3));
      if (p) env.fx.heave?.(p.x, p.y, p.z, Math.cos(a), Math.sin(a), 1, true);
    }
  }

  function update(env, v, w, dt) {
    const P = v.pit;
    v.t += dt;
    v.sim = w;
    if (w) {
      const F = D.FPFrame, tx = F.toWorldX(w.x), tz = F.toWorldZ(w.y), e = ease(9, dt);
      const mx = (tx - v.sx) * e, mz = (tz - v.sz) * e;
      if (dt > 0) (v.vx += (mx / dt - v.vx) * ease(4, dt)), (v.vz += (mz / dt - v.vz) * ease(4, dt));
      v.sx += mx; v.sz += mz;
      if (w.phase !== 'dive' && (v.look -= dt) <= 0) {
        v.look = 0.1;
        findBlocks(env.game, v);
        const b = berth(env, v, tx, tz);
        // Hold the present berth unless a clearly better one turns up, so the body never dithers.
        const here = roomAt(env, v, tx + v.gx, tz + v.gz);
        if (score(b.room, Math.hypot(b.x - tx, b.z - tz)) > score(here, Math.hypot(v.gx, v.gz)) + 3) (v.gx = b.x - tx), (v.gz = b.z - tz);
        v.gk = fit(roomAt(env, v, tx + v.gx, tz + v.gz));
      }
      let bites = w.swallows | 0;
      for (const id in w.chew || {}) bites += w.chew[id].n | 0;
      if (bites > v.bites) v.chew = 1;
      v.bites = bites;
    } else (v.vx *= 1 - ease(4, dt)), (v.vz *= 1 - ease(4, dt));
    v.ox += (v.gx - v.ox) * ease(3, dt); v.oz += (v.gz - v.oz) * ease(3, dt);
    v.k += (v.gk - v.k) * ease(2, dt);
    v.x = v.sx + v.ox; v.z = v.sz + v.oz;
    v.y += (groundUnder(env, v.x, v.z) - v.y) * ease(5, dt);
    const R = R0 * v.k;
    v.shown = env.inView(v.x, v.z, R * 4.5) && env.seen(v.sx, v.sz);

    const cfg = D.config.worms || {};
    const speed = Math.hypot(v.vx, v.vz);
    if (w && w.phase === 'surface' && v.mode === 'rumble') {
      breach(env, v);
      // Joined midway through, as when coming back from a vehicle.
      if (w.phaseT > 3) v.age = 1.5;
    }
    if (v.mode !== 'down' && (!w || w.phase === 'dive')) {
      v.mode = 'down';
      v.down = 0;
      v.from = v.lift;
      v.open0 = v.open;
      v.was = Object.assign({}, P);
      if (v.lift <= LOW + 1) v.down = DIVE; // it never came up
    }

    // Lean along the way it travels and a little toward the viewer, hardly at all toward rock.
    let gx = 0, gz = 0;
    if (speed > 3) (gx = (v.vx / speed) * 0.42), (gz = (v.vz / speed) * 0.42);
    else (gx = -P.tx * 0.3), (gz = -P.tz * 0.3);
    // Reach toward its true place when that lies close to rock.
    const off = Math.hypot(v.ox, v.oz);
    const reachK = sstep(2, 12, off);
    if (off > 2) (gx = mix(gx, (-v.ox / off) * 0.25, reachK)), (gz = mix(gz, (-v.oz / off) * 0.25, reachK));
    gz = gz * 0.6 + 0.2;
    gx += Math.sin(v.t * 0.7 + P.seed) * 0.07; gz += Math.cos(v.t * 0.55) * 0.05;
    const sl = slope(env, v, v.x, v.z, 4), sn = Math.hypot(sl[0], sl[1]);
    const tightK = 1 - sstep(R, R * 1.8, roomAt(env, v, v.x, v.z));
    if (sn > 1 && tightK > 0) {
      const ux = sl[0] / sn, uz = sl[1] / sn, into = Math.min(0, gx * ux + gz * uz + 0.1);
      gx -= ux * into * tightK; gz -= uz * into * tightK;
    }
    if (v.mode === 'down') gx = gz = 0;
    const lk = v.mode === 'rumble' || (v.mode === 'up' && !v.leant) ? 1 : ease(v.mode === 'down' ? 1.2 : 2.2, dt);
    if (v.mode === 'up') v.leant = true;
    v.lx += (gx - v.lx) * lk; v.lz += (gz - v.lz) * lk;
    if (speed > 4 && v.mode === 'up') {
      const cur = Math.atan2(P.tz, P.tx), to = D.FPFrame.turnToward(cur, Math.atan2(-v.vz, -v.vx), dt * 1.4);
      const d = D.FPFrame.dir(to);
      P.tx = d.x; P.tz = d.z;
    }

    // Shape of body and ground through the worm's visit.
    v.chew = Math.max(0, v.chew - dt * 1.6);
    let pour = 0, film = 0.3;
    if (v.mode === 'rumble') {
      const q = sat(w.phaseT / (cfg.rumbleSec || 2));
      v.ph += (q - v.ph) * ease(14, dt);
      // The ground heaves, then its crown gives way just before the head comes through.
      const give = (v.gave = sstep(0.68, 0.95, v.ph));
      v.heaved = sstep(0, 0.7, v.ph);
      P.dome = 8 * v.heaved;
      P.tremor = 0.4 + 0.6 * sstep(0, 0.4, v.ph);
      P.churn = sstep(0.05, 0.7, v.ph);
      P.crack = sstep(0.45, 0.9, v.ph);
      P.tail = 4 * v.heaved;
      P.depth = 9 * give; P.floor = 0.1; P.lip = 1.3;
      P.rim = 0; P.rimAt = BANK; P.flow = 1.2 * give;
    } else if (v.mode === 'up') {
      v.age += dt;
      const rise = 1 - Math.pow(1 - sat(v.age / 0.95), 2.5);
      const over = Math.sin(sat((v.age - 0.2) / 1.4) * Math.PI) * 2.5;
      v.drive += (sat(speed / 20) - v.drive) * ease(2.5, dt);
      v.lift = mix(-10, HIGH, rise) + over + Math.sin(v.t * 0.9) * 0.8 - v.drive * 2;
      const bite = v.chew > 0 ? Math.sin((1 - v.chew) * Math.PI) : 0;
      v.open = mix(0.78, 1.06, sstep(0.1, 0.7, v.age)) - bite * 0.16 * sstep(0.7, 1.1, v.age) + Math.sin(v.t * 1.3) * 0.03;
      // Sand banks up against the trunk; the shaft itself stays hidden inside it.
      const g = sstep(0, 0.4, v.age), gave = v.gave || 0;
      P.dome = 8 * (v.heaved || 0) * (1 - g);
      P.crack = gave * (1 - g); P.tremor = (1 - g) + 0.25 * v.drive;
      P.depth = mix(9 * gave, 20, g); P.floor = mix(0.1, 0.35, g); P.lip = mix(1.3, 0.95, g);
      P.rim = 6 * g + 1.5 * v.drive; P.rimAt = BANK;
      P.churn = 1; P.flow = 0.8;
      P.tail += (4 + v.drive * 2.5 - P.tail) * ease(3, dt);
      film = mix(1, 0.3, sstep(0.3, 3, v.age));
      pour = (1 - sstep(0.2, 1.6, v.age)) * 0.7;
    } else {
      v.down += dt;
      const t = v.down, B = v.was, rose = v.from > LOW + 1;
      // The trunk withdraws; sand holds against it until the lip goes under, then slumps in over it.
      v.open = mix(v.open0, 0.85, sstep(0, 1.6, t));
      const s = sat(t / DIVE);
      v.lift = mix(v.from, LOW, s * (0.7 + 0.3 * s) * mix(0.6, 1, sstep(0, 0.4, s)));
      const slump = rose ? sstep(5, -14, v.lift) : 1;
      const after = Math.max(0, t - DIVE), fill = sstep(-1, 7, t - DIVE), fade = 1 - sstep(SETTLE * 0.35, SETTLE, after);
      P.depth = rose ? mix(mix(B.depth, 8, slump), 3.5, fill) * fade : B.depth * (1 - sstep(0, 2, after));
      P.floor = mix(B.floor, -0.2, slump); P.lip = mix(B.lip, 2.1, slump);
      P.rim = mix(mix(B.rim, 2, slump), 1.1, fill) * fade;
      P.rimAt = mix(B.rimAt, 2.0, slump);
      P.dome = B.dome * (1 - sstep(0, 1.5, rose ? t : after));
      P.crack = 0;
      P.tremor = B.tremor * (1 - sstep(0, 1.5, rose ? t : after));
      P.tail = B.tail * (1 - sstep(0.5, DIVE + 2, rose ? t : DIVE + after));
      P.flow = rose ? 1.3 * sstep(0, 0.8, t) * (1 - sstep(0.5, 4.5, after)) + B.flow * (1 - sstep(0, 0.8, t)) : 0;
      P.churn = B.churn * (1 - sstep(SETTLE * 0.25, SETTLE, after));
      film = 0.5;
      pour = rose ? sstep(6, -1, v.lift) : 0;
      if (after > SETTLE) return false;
    }
    P.x = v.x; P.z = v.z; P.r = R; P.t = v.t;
    return { film, pour, speed: speed };
  }

  function present(env, v, st, dt) {
    const P = v.pit, R = st.R;
    P.cut = 0;
    const solid = v.shown && v.mode !== 'rumble' && v.lift > LOW + 0.5;
    if (solid && !v.b) v.b = takeBody(env.ground);
    if (v.b) v.b.o.visible = solid;
    if (solid) {
      laySpine(v);
      // Open the ground inside the trunk so the gullet can run below it.
      const fr = v.b.fr;
      P.cx = mix(fr[0], fr[19 * 12], 0.5); P.cz = mix(fr[2], fr[19 * 12 + 2], 0.5);
      P.cut = v.lift > 3 ? R * 0.72 : 0;
      v.b.U.uG.value.set(v.y, st.film, 0, v.t % 1000);
      const fu = v.b.pour.material.uniforms, dc = env.fx.dustColor || [0.75, 0.52, 0.32];
      fu.uFall.value.set(st.pour, v.t % 1000);
      fu.uTint.value.set(dc[0] * 0.85, dc[1] * 0.85, dc[2] * 0.85);
      v.b.pour.visible = st.pour > 0.02;
      pose(v);
    } else if (v.b && v.mode === 'down') freeBody(v);

    if (!v.shown || dt <= 0) return;
    // Dust rolls outward from the edge of the disturbance and leaves the maw clear.
    let rate = 0, power = 0.5, at = 1.5;
    if (v.mode === 'rumble') (rate = 8 + v.ph * 16), (power = 0.45 + v.ph * 0.35), (at = 0.6 + Math.random());
    else if (v.mode === 'up') {
      const burst = 1 - sstep(0.2, 1.4, v.age);
      rate = 6 + burst * 25 + Math.min(50, st.speed * 1.1);
      power = 0.45 + burst * 0.55 + v.drive * 0.3;
      at = 1.35 + Math.random() * 0.3;
    } else if (v.down < DIVE + 1.5 && v.from > LOW + 1) {
      const s = sat(v.down / DIVE);
      rate = 16 * (1 - sstep(DIVE, DIVE + 1.5, v.down));
      power = 0.6;
      at = mix(1.4, 0.5, sstep(0.6, 1, s)) + Math.random() * 0.4;
    }
    v.dust += rate * dt;
    while (v.dust >= 1) {
      v.dust -= 1;
      let a = Math.random() * TAU;
      // Ploughing forward throws a bow wave; hanging back keeps the view into the maw open.
      if (v.mode === 'up' && st.speed > 6 && Math.random() < 0.6) a = Math.atan2(v.vz, v.vx) + (Math.random() < 0.5 ? 1 : -1) * (0.7 + Math.random() * 1.6);
      else if (v.mode === 'up' && Math.sin(a) > 0.3 && Math.random() < 0.7) a = -a;
      const p = sandy(env, v, a, R * at);
      if (!p) continue;
      const inward = v.mode === 'down' && v.down > DIVE * 0.6 ? -0.6 : 1;
      env.fx.heave?.(p.x, p.y, p.z, Math.cos(a) * inward, Math.sin(a) * inward, power, v.mode === 'up' && (st.speed > 8 || v.age < 1));
    }
  }

  function freeBody(v) {
    const b = v.b;
    parent.remove(b.o);
    v.b = null;
    if (spare.length < 2 && b.ground === ground) spare.push(b);
    else dropBody(b);
  }
  function dropBody(b) {
    for (const m of [b.hide, b.teeth, b.pour]) (m.geometry.dispose(), m.material.dispose());
  }
  /** Bodies are kept for reuse, which also spares recompiling their shaders. */
  function takeBody(g) {
    while (spare.length && spare[spare.length - 1].ground !== g) dropBody(spare.pop());
    const b = spare.pop();
    if (!b) return makeBody(g);
    parent.add(b.o);
    return b;
  }

  function host(x, z, reach) {
    for (const v of worms.values()) if (v.b && v.b.o.visible && Math.hypot(x - v.b.fr[0], z - v.b.fr[2]) < R0 * v.k * reach) return v;
    return null;
  }

  D.CmdWorms = {
    init(three, layer) {
      THREE = three;
      parent = layer;
    },

    sync(env, dt) {
      ground = env.ground;
      if (!worms.size && !(env.game.worms && env.game.worms.length) && !falls.length) return;
      if (!kit) resources();
      const live = new Map();
      for (const w of env.game.worms || []) {
        live.set(w.id, w);
        let v = worms.get(w.id);
        if (!v) worms.set(w.id, (v = create(env, w)));
        // Reused ids after a load belong to another worm.
        else if ((v.mode === 'down' && w.phase !== 'dive') || Math.hypot(D.FPFrame.toWorldX(w.x) - v.sx, D.FPFrame.toWorldZ(w.y) - v.sz) > 80) {
          if (v.b) freeBody(v);
          worms.set(w.id, create(env, w));
        }
      }
      for (const [id, v] of worms) {
        const st = update(env, v, live.get(id), dt);
        if (!st) {
          if (v.b) freeBody(v);
          worms.delete(id);
          continue;
        }
        v.st = st;
      }
      // Living worms first, then the freshest hollows.
      const list = [...worms.values()].filter((v) => v.shown).sort((a, b) => a.down - b.down).slice(0, D.CmdTerrain.PITS);
      for (const v of worms.values()) if (v.shown && !list.includes(v)) v.shown = false;
      env.ground.setPits(list.map((v) => v.pit));
      for (const v of worms.values()) present(env, v, v.st, dt);
      env.ground.setPits(list.map((v) => v.pit));
      env.fx.churn?.(list.map((v) => v.pit));
      // Swallowed units tumble down the gullet.
      for (let i = falls.length - 1; i >= 0; i--) {
        const f = falls[i], v = f.w, o = f.v.obj;
        f.t += dt / 1.3;
        if (f.t >= 1 || v.b !== f.b || !v.b.o.visible) {
          falls.splice(i, 1);
          continue;
        }
        const fr = v.b.fr, e = sstep(0, 0.6, f.t), drop = f.t * f.t * 20 * v.k, pull = 1 - 0.75 * e;
        o.position.set(fr[0] + f.dx * pull + fr[9] * drop, mix(f.y, fr[1] + 1, e) + fr[10] * drop, fr[2] + f.dz * pull + fr[11] * drop);
        o.rotation.x = f.rx + f.t * 1.8 * f.spin;
        o.rotation.z = f.rz + f.t * 1.3;
        o.scale.setScalar(f.s * (1 - 0.5 * sstep(0.5, 1, f.t)));
        f.v.flag = null;
        f.v.aloft = f.v.fallen = true;
        D.CmdUnits.draw(f.v, dt);
      }
    },

    /** Move the drawn hull of a unit onto heaving sand, or to the jaws that hold it. */
    carry(v, dt) {
      if (!worms.size && !v.held) {
        v.shift = null;
        return;
      }
      const o = v.obj, p = o.position, u = v.u;
      const h = ground ? ground.churnAt(p.x, p.z) : 0;
      let w = null;
      if (u && u.hp > 0) for (const c of worms.values()) {
        const g = c.sim;
        if (c.mode !== 'up' || !c.b || !c.b.o.visible || !g || !g.chew || !g.chew[u.id]) continue;
        const reach = ((D.config.worms || {}).swallowRadiusTiles || 1.6) + 0.8;
        if (Math.hypot(u.x - g.x, u.y - g.y) < reach) w = c;
      }
      if (w || v.held) {
        const H = v.held || (v.held = { k: 0, x: 0, y: 0, z: 0 });
        H.k = sat(H.k + (w ? dt * 2.5 : -dt * 2));
        if (w) {
          // Caught on the inner rim, on the side it came from.
          const fr = w.b.fr, a = Math.atan2(p.z - fr[2] || 0.1, p.x - fr[0]), r = R0 * w.k * 0.55;
          toGullet(fr, Math.cos(a) * r, Math.sin(a) * r, 3.5 * w.k, H);
          H.w = w;
        }
        const e = sstep(0, 1, H.k);
        v.shift = [(H.x - p.x) * e, h + (H.y - p.y - h) * e, (H.z - p.z) * e];
        v.aloft = e > 0.2;
        if (!w && H.k <= 0) (v.held = null), (v.aloft = false);
      } else if (h !== 0) v.shift = [0, h, 0];
      else v.shift = null;
    },

    /** Take over a unit the worm has swallowed. */
    swallow(game, v) {
      const u = v.u;
      if (!u || u.hp > 0 || !v.obj.visible) return;
      if (!(game.fx || []).some((f) => f.color === '#c2a05a' && f.x === u.x && f.y === u.y)) return;
      const o = v.obj, s = v.shift || [0, 0, 0];
      const w = (v.held && v.held.w) || host(o.position.x, o.position.z, 3);
      if (!w || !w.b) return;
      const x = o.position.x + s[0], y = o.position.y + s[1], z = o.position.z + s[2];
      v.shift = null;
      w.chew = 1;
      const fr = w.b.fr;
      let dx = x - fr[0], dz = z - fr[2];
      const lim = Math.min(1, (R0 * w.k * 1.6) / (Math.hypot(dx, dz) || 1));
      dx *= lim; dz *= lim;
      falls.push({ v, w, b: w.b, t: 0, y, dx, dz, rx: o.rotation.x, rz: o.rotation.z, s: o.scale.x, spin: Math.random() < 0.5 ? -1 : 1 });
    },

    clear(g) {
      for (const v of worms.values()) if (v.b) freeBody(v);
      worms.clear();
      falls.length = 0;
      // Spares outlive a change of view, so their shaders are compiled once.
      ground = null;
      if (g) g.setPits([]);
      D.FP.debug().fx.churn?.([]);
    },

    /** Get a body ready ahead of the first worm. Returns it, hidden and pooled, once built. */
    prepare(g, budget) {
      if (!g || !g.U || !resources(budget)) return null;
      for (const v of worms.values()) if (v.b) return v.b.o;
      ground = g;
      const b = takeBody(g);
      b.o.visible = false;
      freeBody({ b });
      return b.o;
    },

    debug: () => [...worms.values()],
  };
  /** Offset from the lip centre, given as a world-horizontal offset laid into the mouth plane. */
  function toGullet(fr, dx, dz, drop, outv) {
    const a = dx * fr[3] + dz * fr[5], b = dx * fr[6] + dz * fr[8];
    outv.x = fr[0] + fr[3] * a + fr[6] * b + fr[9] * drop;
    outv.y = fr[1] + fr[4] * a + fr[7] * b + fr[10] * drop;
    outv.z = fr[2] + fr[5] * a + fr[8] * b + fr[11] * drop;
  }
})(typeof window !== 'undefined' ? window : globalThis);
