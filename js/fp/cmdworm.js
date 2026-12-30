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
  const HIGH = 13; // height of the lip above the ground when surfaced
  const LOW = -24; // ... and when wholly under
  const BANK = 0.8; // where the sand piles highest, in body radii
  const DIVE = 3.2; // seconds to withdraw below the sand
  const PUSH = 1.2; // how far closing jaws thrust forward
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
  const THROAT = [[2.4, 0.8], [4, 0.79], [6, 0.775], [8, 0.75], [10.5, 0.71], [13, 0.66], [15.5, 0.59], [18, 0.5], [20, 0.4], [22, 0.27], [23.5, 0.13], [24, 0]];
  const GULLET = 24; // depth of the built throat
  function throat(s) {
    for (let i = 1; i < THROAT.length; i++) {
      const [s1, r1] = THROAT[i], [s0, r0] = THROAT[i - 1];
      if (s <= s1) return mix(r0, r1, sat((s - s0) / (s1 - s0)));
    }
    return 0;
  }
  // The faintest three-part set to the jaws; the mouth itself stays round.
  const lobe = (a) => Math.cos(a * 3 + 0.5);
  const outline = (a, s) => 1 + (lobe(a) * 0.022 + Math.sin(a * 2 + 1.3) * 0.018) * (1 - sstep(0, 22, s));

  // A heavy, blunt collar: thick armoured wall rolled over a rounded edge.
  const LIP = [[1.5, 0.815], [0.7, 0.84], [0.15, 0.875], [-0.2, 0.915], [-0.3, 0.96], [-0.15, 1.0], [0.25, 1.035], [0.8, 1.06], [1.5, 1.07]];
  function profile() {
    const rows = THROAT.slice().reverse().map(([s, r]) => ({ s, r, kind: 0 }));
    LIP.forEach(([s, r], i) => rows.push({ s, r, kind: 1, t: i / (LIP.length - 1) }));
    for (let s = 2.4; s <= LEN; s += s < 30 ? 0.9 : 2.2) rows.push({ s, r: 1.07 - 0.04 * sstep(3, 9, s) + 0.04 * sstep(12, 30, s), kind: 2 });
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
        const rag = around(a, 0, 8, 1, 3) * 1.4 + around(a, 5, 28, 1, 8) * 0.6;
        let d = row.s, h = 0;
        if (row.kind === 0) {
          d += rag * (1 - sstep(2, 7, s));
          // Folds of muscle running down the gullet.
          h = (Math.sin(a * 11 + around(a, s, 5, 8, 2) * 6) * 0.3 + around(a, s, 9, 5, 4) * 0.6) * sat(row.r * 2);
        } else {
          const outer = row.kind === 1 ? row.t * 0.5 : 0.5 + 0.5 * sstep(2, 7, s);
          d += rag * (1 - sstep(1, 10, s)) + lobe(a) * -0.35 * (1 - sstep(0, 12, s));
          const warp = around(a, s, 6, 16, 11) * 4;
          // Overlapping armour rings, each tucked under the one before.
          const ph = (s - 1.5 + warp * 0.6) / 6.5, f = ph - Math.floor(ph), seg = Math.floor(ph);
          const ring = (f < 0.8 ? mix(-0.45, 0.7, sstep(0, 0.75, f)) : mix(0.7, -0.45, sstep(0.8, 1, f))) * sstep(1.5, 4, s);
          // Each ring is broken into broad, uneven scutes.
          const sc = (a / TAU) * 13 + seg * 0.37 + around(a, s, 5, 10, 6) * 1.2, sf = sc - Math.floor(sc);
          const scute = (sstep(0, 0.18, sf) * (1 - sstep(0.82, 1, sf)) - 0.6) * 0.7 * sstep(1.5, 4, s);
          const lump = around(a, s + warp, 11, 6, 5) * 1.2 + around(a, s, 32, 2.6, 9) * 0.6;
          // The collar is a crown of thick plates with seams between them.
          const cc = (a / TAU) * 14 + around(a, 0, 6, 1, 17) * 1.5, cf = cc - Math.floor(cc);
          const crown = (sstep(0, 0.25, cf) * (1 - sstep(0.75, 1, cf)) - 0.55) * (1 - sstep(2, 6, s)) * sstep(0.1, 0.5, outer + 0.2);
          d -= crown * 0.7;
          h = lump * (0.5 + outer * 0.6) + (ring * 1.3 + scute) * outer + crown * 0.9;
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
        uv[k * 2] = (i / SIDES) * 4; uv[k * 2 + 1] = len / 23;
        const inner = row.kind === 0 ? 1 : row.kind === 1 ? sat(1 - row.t * 2.2) : 0;
        const deep = row.kind === 0 ? Math.pow(1 - sstep(2, 17, row.s), 1.5) : 1;
        let g = (0.97 + Math.max(-0.4, Math.min(0.2, H[k] * 0.4))) * deep * mix(1, 0.85, inner);
        g *= 0.92 + around(a, row.s, 7, 12, 31) * 0.3;
        col[o] = g; col[o + 1] = g * mix(1, 0.93, inner); col[o + 2] = g * mix(1, 0.88, inner);
        info[o] = row.s; info[o + 1] = inner; info[o + 2] = sat(H[k] * 0.5 + 0.5);
        if (j < rows.length - 1 && i < SIDES) idx.push(k, k + 1, k + W, k + 1, k + W + 1, k + W);
      }
    }
    return { rows, n, P, N, col, uv, info, idx };
  }

  /** Ranks of worn, hooked teeth bent back down the gullet, uneven enough to look grown. */
  function buildTeeth() {
    const rnd = seeded(77), pos = [], nor = [], col = [], idx = [];
    const ranks = [[2.8, 56, 3.5, 1], [4.3, 56, 3.9, 0.86], [6.0, 52, 4.0, 0.7], [7.9, 48, 3.9, 0.54], [10, 42, 3.6, 0.4], [12.3, 34, 3.2, 0.26]];
    const SECT = [[0, 1, 0.28], [0.5, 0.72, 0.8], [0.82, 0.42, 1.0]];
    ranks.forEach(([s0, n, size, shade], k) => {
      for (let i = 0; i < n; i++) {
        const a = ((i + rnd() * 0.8) / n) * TAU + k * 0.37;
        const clump = around(a, k * 3, 11, 4, 40);
        if (rnd() < 0.08 - clump * 0.3) continue; // gaps where teeth were lost
        const s = s0 + (rnd() - 0.5) * 1.4 + Math.sin(a * 4 + k) * 0.5;
        const c = Math.cos(a), sn = Math.sin(a);
        const r = R0 * throat(Math.max(2.4, s)) * outline(a, s) + 0.8;
        const l = size * (0.55 + rnd() * 0.65 + clump * 0.6), w = 0.32 + rnd() * 0.2 + l * 0.05;
        const back = l * (0.75 + rnd() * 0.7), sk = (rnd() - 0.5) * 1.4 + clump * 1.5, lit = shade * (0.6 + rnd() * 0.5 + clump * 0.3);
        const at = (t) => [r - l * (t * 1.25 - t * t * 0.4), sk * t, s + back * (0.15 * t + 0.85 * t * t)];
        const put3 = (q, side, d, nq, ns, nd, g) => {
          pos.push(c * q - sn * side, sn * q + c * side, d);
          const nl = Math.hypot(nq, ns, nd);
          nor.push((c * nq - sn * ns) / nl, (sn * nq + c * ns) / nl, nd / nl);
          const v = g * lit;
          col.push(v, v * mix(0.86, 0.95, g), v * mix(0.74, 0.88, g));
        };
        const base = pos.length / 3;
        for (const [t, m, g] of SECT) {
          const [q, side, d] = at(t);
          for (let e = 0; e < 3; e++) {
            const b = (e / 3) * TAU + 0.5, cs = Math.cos(b), cd = Math.sin(b);
            put3(q - cd * w * 0.5 * m, side + cs * w * m, d + cd * w * 1.3 * m, -0.5 - cd * 0.4, cs, cd * 0.8 - 0.45, g);
          }
        }
        const [q, side, d] = at(1);
        put3(q, side, d, -0.7, 0, -0.7, 1.1);
        for (let e = 0; e < 3; e++) {
          const g = (e + 1) % 3;
          for (let j = 0; j < 2; j++) {
            const A = base + j * 3, B = A + 3;
            idx.push(A + e, A + g, B + e, A + g, B + g, B + e);
          }
          idx.push(base + 6 + e, base + 6 + g, base + 9);
        }
      }
    });
    return { P: new Float32Array(pos), N: new Float32Array(nor), col: new Float32Array(col), idx };
  }

  /** Sheets of sand spilling over the lip into the gullet. */
  const CURTAINS = 9, FALL = 7, COLS = 8;
  function buildFalls() {
    const rnd = seeded(5), list = [], uv = [], idx = [];
    for (let c = 0; c < CURTAINS; c++) {
      const base = c * (FALL + 1) * (COLS + 1), seed = rnd();
      list.push({ a0: (c / CURTAINS) * TAU + rnd() * 0.3, span: 0.3 + rnd() * 0.4, base, len: 10 + rnd() * 6 });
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
    const m = new THREE.MeshStandardMaterial({ map: kit.T.diff, normalMap: kit.T.nor, normalScale: new THREE.Vector2(1.7, 1.7), vertexColors: true, roughness: 0.9 });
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
          vec3 flesh = mix(vec3(0.225, 0.17, 0.125), vec3(0.15, 0.105, 0.082), vI.y);
          flesh *= mix(vec3(0.84, 0.86, 0.9), vec3(1.16, 1.1, 1.02), nz.r);
          vec3 hideC = flesh * clamp(pow(max(lum, 0.01) / 0.24, 1.7), 0.4, 1.8);
          hideC *= 0.74 + 0.48 * vI.z;
          diffuseColor.rgb = hideC;
          // Sand clings low on the trunk, lies in the creases and runs off the lip after breaching.
          float over = vWp.y - uG.x;
          float run = texture2D(tN, vec2(vMapUv.x * 3.0, vI.x / 60.0 - uG.w * 0.2)).g;
          float cake = (1.0 - smoothstep(uG.z - 1.0, uG.z + 3.5, over + (nz.g - 0.5) * 6.0 + (lum - 0.24) * 16.0)) * 0.9;
          float film = smoothstep(0.6, 0.82, run + uG.y * 0.25 - 0.05) * uG.y;
          float grit = (1.0 - smoothstep(0.1, 0.5, vI.z)) * 0.4 * smoothstep(0.35, 0.65, nz.g);
          float dusted = smoothstep(0.55, 0.95, (vWn.y / max(length(vWn), 1e-4))) * smoothstep(0.45, 0.75, nz.r + (0.24 - lum)) * 0.3;
          float sandK = clamp(max(max(cake, film * 0.55), max(grit, dusted)), 0.0, 1.0) * (1.0 - vI.y * 0.85);`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * (0.85 + (lum - 0.2) * 1.5) * 0.92, sandK);`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, sandK * 0.6));');
    };
    m.customProgramCacheKey = () => 'cmd-worm';
    return m;
  }
  function toothMaterial() {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.55, 0.47, 0.37), roughness: 0.7, vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      // Deep in the throat the sun reaches only the upper ranks.
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = vNormal / max(length(vNormal), 1e-4);')
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nfloat tk = clamp(vColor.r * 1.3, 0.0, 1.0) * 0.85; reflectedLight.directDiffuse *= tk; reflectedLight.directSpecular *= tk * 0.6; reflectedLight.indirectDiffuse *= 0.45 + 0.6 * tk;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * 0.07;');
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
      if (m.map) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nfloat dk = mix(1.0, 0.6 * (1.0 - smoothstep(2.0, 16.0, vI.x)), vI.y); reflectedLight.directDiffuse *= dk; reflectedLight.directSpecular *= dk;')
        .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= 1.0 - vI.y * 0.98 * smoothstep(6.0, 18.0, vI.x);');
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
          vec2 uv = vec2(vQ.x * 0.9 + vQ.z * 7.0, t * 0.12 - uFall.y * 0.22);
          float s = texture2D(tN, uv).g * 0.5 + texture2D(tN, uv * vec2(2.3, 1.3) - vec2(0.3, uFall.y * 0.1)).g * 0.35 + texture2D(tN, uv * vec2(0.7, 4.0)).b * 0.15;
          float edge = 1.0 - smoothstep(0.05, 0.5, abs(vQ.x - 0.5));
          // Each sheet comes in at its own strength.
          float k = clamp(uFall.x * 1.6 - vQ.z * 0.7, 0.0, 1.0);
          float a = smoothstep(0.36, 0.7, s + (k - 0.6) * 0.25) * edge * k * smoothstep(0.0, 0.15, t) * (1.0 - smoothstep(0.3, 1.0, t));
          gl_FragColor = vec4(uTint * (0.7 + 0.45 * s) * (1.0 - t * 0.8), a * 0.7);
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
    tg.setIndex(K.teeth.idx);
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
      const q = 1 - 0.8 * sstep(HIGH, HIGH + 18, s) + Math.sin(v.t * 0.8 - s * 0.12) * 0.02;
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
      o.set([1 - sstep(2, 18, s), 0.3 * lobe(a), 1 - sstep(0, 14, s), Math.cos(a * 2), Math.sin(a * 2)], i * 5);
    }
    return o;
  }
  const out = [0, 0, 0];
  /** Place one vertex: the jaws draw in by three lobes and thrust forward as they close. */
  function put(v, f, X, i, x, z, s, dst, o) {
    const w = X[i * 5];
    let sc = v.k, d = (s - f[12]) * v.k;
    if (w > 0) {
      sc *= 1 + w * ((v.open - 1) * (1 - X[i * 5 + 1] * v.pinchK) + 0.008 * (v.bs * X[i * 5 + 3] + v.bc * X[i * 5 + 4]));
      d -= v.pinch * PUSH * X[i * 5 + 2] * v.k;
    }
    const a = x * sc, b = z * sc;
    dst[o] = f[0] + f[3] * a + f[6] * b + f[9] * d;
    dst[o + 1] = f[1] + f[4] * a + f[7] * b + f[10] * d;
    dst[o + 2] = f[2] + f[5] * a + f[8] * b + f[11] * d;
  }
  const X1 = new Float32Array(5);
  function toWorld(v, a, rad, s) {
    X1[0] = 1 - sstep(2, 18, s); X1[1] = 0.3 * lobe(a); X1[2] = 1 - sstep(0, 14, s); X1[3] = Math.cos(a * 2); X1[4] = Math.sin(a * 2);
    put(v, frameAt(v.b.fr, s), X1, 0, Math.cos(a) * rad, Math.sin(a) * rad, s, out, 0);
    return out;
  }
  function pose(v) {
    v.pinch = sat(1 - v.open); v.pinchK = sat(v.pinch * 3);
    v.bs = Math.sin(v.t * 1.1); v.bc = Math.cos(v.t * 1.1);
    const H = kit.hide, fr = v.b.fr, g = v.b.hide.geometry, P = g.attributes.position.array, N = g.attributes.normal.array;
    for (let j = 0; j < H.rows.length; j++) {
      const row = H.rows[j], f = frameAt(fr, row.s);
      for (let i = j * W, e = i + W; i < e; i++) {
        const o = i * 3;
        put(v, f, H.X, i, H.P[o], H.P[o + 1], H.P[o + 2], P, o);
        const m = H.N[o], n = H.N[o + 1], q = H.N[o + 2] - (row.kind ? v.pinch * 1.2 * H.X[i * 5] : 0);
        N[o] = f[3] * m + f[6] * n + f[9] * q;
        N[o + 1] = f[4] * m + f[7] * n + f[10] * q;
        N[o + 2] = f[5] * m + f[8] * n + f[11] * q;
      }
    }
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
    // Teeth share frames in runs; the head is nearly straight here.
    const T = kit.teeth.P, TN = kit.teeth.N, TX = kit.teeth.X, tg = v.b.teeth.geometry, Q = tg.attributes.position.array, QN = tg.attributes.normal.array;
    let at = -1, f = null;
    for (let i = 0, o = 0; o < T.length; i++, o += 3) {
      const s = Math.max(0, Math.min(LEN, Math.round(T[o + 2])));
      if (s !== at) (at = s), (f = frameAt(fr, s));
      put(v, f, TX, i, T[o], T[o + 1], T[o + 2], Q, o);
      const m = TN[o], n = TN[o + 1], q = TN[o + 2];
      QN[o] = f[3] * m + f[6] * n + f[9] * q;
      QN[o + 1] = f[4] * m + f[7] * n + f[10] * q;
      QN[o + 2] = f[5] * m + f[8] * n + f[11] * q;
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
          toWorld(v, a, R0 * outline(a, s) * (mix(0.86, 0.74, sstep(0, 0.2, t)) - t * 0.2), s);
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
      from: HIGH, shown: false, bites: 0, stoop: 0, gulp: 0, gulpT: 9, hx: 0, hz: 0,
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

  /** True where the wind would carry dust across the maw. */
  function upwind(a) {
    const H = D.FP && D.FP.command && D.FP.command.handles && D.FP.command.handles(), b = H && H.breeze;
    const l = b ? Math.hypot(b.x, b.z) : 0;
    return l > 0.5 && -(Math.cos(a) * b.x + Math.sin(a) * b.z) / l > 0.35;
  }

  function breach(env, v) {
    const R = R0 * v.k;
    v.mode = 'up';
    v.age = 0;
    if (!v.shown) return;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU + Math.random() * 0.2;
      if ((Math.sin(a) > 0.4 || upwind(a)) && i % 3) continue;
      const p = sandy(env, v, a, R * (1.25 + Math.random() * 0.3));
      if (p) env.fx.heave?.(p.x, p.y, p.z, Math.cos(a) * 1.3, Math.sin(a) * 1.3, 0.75, i % 2 === 0);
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
      if (bites > v.bites && v.chew < 0.6) v.chew = 1;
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
    if (speed > 3) (gx = (v.vx / speed) * 0.4), (gz = (v.vz / speed) * 0.4);
    else (gx = -P.tx * 0.32), (gz = -P.tz * 0.32);
    // Closing on prey, the head stoops toward it and brings the near lip down to the sand.
    let stoop = 0;
    if (w && v.mode === 'up' && D.Worms) {
      let prey = null, pd = 4.5;
      for (const u of env.game.units) {
        const d = Math.hypot(u.x - w.x, u.y - w.y);
        if (d < pd && D.Worms.isEdible(env.game, u)) (pd = d), (prey = u);
      }
      if (prey) {
        const dx = D.FPFrame.toWorldX(prey.x) - v.x, dz = D.FPFrame.toWorldZ(prey.y) - v.z, d = Math.hypot(dx, dz);
        stoop = (1 - sstep(R * 1.3, R * 2.6, d)) * sstep(R * 0.2, R * 0.8, d) * (1 - 0.7 * sstep(0.2, 0.9, dz / (d || 1)));
        if (d > 0.5) (v.hx = dx / d), (v.hz = dz / d);
      }
    }
    v.stoop += (stoop - v.stoop) * ease(stoop > v.stoop ? 5 : 1.6, dt);
    gx = mix(gx, v.hx * 0.45, v.stoop); gz = mix(gz, v.hz * 0.45, v.stoop);
    // Reach toward its true place when that lies close to rock.
    const off = Math.hypot(v.ox, v.oz);
    const reachK = sstep(2, 12, off);
    if (off > 2) (gx = mix(gx, (-v.ox / off) * 0.25, reachK)), (gz = mix(gz, (-v.oz / off) * 0.25, reachK));
    gz = gz * 0.6 + 0.18;
    gz = Math.min(gz, 0.26);
    gx += Math.sin(v.t * 0.45 + P.seed) * 0.04; gz += Math.cos(v.t * 0.37) * 0.03;
    const sl = slope(env, v, v.x, v.z, 4), sn = Math.hypot(sl[0], sl[1]);
    const tightK = 1 - sstep(R, R * 1.8, roomAt(env, v, v.x, v.z));
    if (sn > 1 && tightK > 0) {
      const ux = sl[0] / sn, uz = sl[1] / sn, into = Math.min(0, gx * ux + gz * uz + 0.1);
      gx -= ux * into * tightK; gz -= uz * into * tightK;
    }
    if (v.mode === 'down') (gx *= 0.4), (gz *= 0.4);
    const lk = v.mode === 'rumble' || (v.mode === 'up' && !v.leant) ? 1 : ease(v.mode === 'down' ? 1.0 : 2.6, dt);
    if (v.mode === 'up') v.leant = true;
    v.lx += (gx - v.lx) * lk; v.lz += (gz - v.lz) * lk;
    if (speed > 4 && v.mode === 'up') {
      const cur = Math.atan2(P.tz, P.tx), to = D.FPFrame.turnToward(cur, Math.atan2(-v.vz, -v.vx), dt * 1.4);
      const d = D.FPFrame.dir(to);
      P.tx = d.x; P.tz = d.z;
    }

    // Shape of body and ground through the worm's visit.
    v.chew = Math.max(0, v.chew - dt * 1.5);
    v.gulpT += dt;
    // A swallow: the jaws draw in once the prey is down, and the whole head sinks with it.
    v.gulp = sstep(0.45, 0.95, v.gulpT) * (1 - sstep(1.3, 2.3, v.gulpT));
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
      // A great mass: it gathers speed under the sand and comes to rest without bouncing.
      const rise = 1 - Math.pow(1 - sat(v.age / 1.15), 2.2);
      v.drive += (sat(speed / 20) - v.drive) * ease(2.5, dt);
      v.lift = mix(-8, HIGH, rise) + Math.sin(v.t * 0.6) * 0.3 - v.drive * 1 - v.stoop * 1.8 - v.gulp * 1.5;
      // Jaws snap shut quickly and open again slowly.
      const ct = 1 - v.chew, bite = v.chew > 0 ? sstep(0, 0.25, ct) * (1 - sstep(0.35, 1, ct)) : 0;
      v.open = mix(0.86, 1.03, sstep(0.1, 0.9, v.age)) - bite * 0.08 * sstep(0.5, 1, v.age) - v.gulp * 0.14;
      // Sand banks up against the trunk; the shaft itself stays hidden inside it.
      const g = sstep(0, 0.4, v.age), gave = v.gave || 0;
      P.dome = 8 * (v.heaved || 0) * (1 - g);
      P.crack = gave * (1 - g); P.tremor = (1 - g) + 0.25 * v.drive;
      P.depth = mix(9 * gave, 24, g); P.floor = mix(0.1, 0.5, g); P.lip = mix(1.3, 0.95, g);
      P.rim = 5.5 * g + 0.8 * v.drive; P.rimAt = BANK; P.rimW = mix(0.75, 0.85, g);
      P.churn = 1; P.flow = 0.8;
      P.tail += (4 + v.drive * 2.5 - P.tail) * ease(3, dt);
      film = mix(1, 0.3, sstep(0.3, 3, v.age));
      pour = (1 - sstep(0.15, 1.2, v.age)) * 0.55;
    } else {
      v.down += dt;
      const t = v.down, B = v.was, rose = v.from > LOW + 1;
      // The trunk withdraws; sand holds against it until the lip goes under, then slumps in over it.
      v.open = mix(v.open0, 0.88, sstep(0, 1.6, t));
      const s = sat(t / DIVE);
      v.lift = mix(v.from, LOW, s * s * (1.6 - 0.6 * s));
      const slump = rose ? sstep(5, -14, v.lift) : 1;
      const after = Math.max(0, t - DIVE), fill = sstep(-1, 7, t - DIVE), fade = 1 - sstep(SETTLE * 0.35, SETTLE, after);
      P.depth = rose ? mix(mix(B.depth, 8, slump), 3.5, fill) * fade : B.depth * (1 - sstep(0, 2, after));
      P.floor = mix(B.floor, -0.2, slump); P.lip = mix(B.lip, 2.1, slump);
      P.rim = mix(mix(B.rim, 2, slump), 1.0, fill) * fade;
      P.rimAt = mix(B.rimAt, 2.0, slump); P.rimW = mix(B.rimW, 1.0, slump);
      P.dome = B.dome * (1 - sstep(0, 1.5, rose ? t : after));
      P.crack = 0;
      P.tremor = B.tremor * (1 - sstep(0, 1.5, rose ? t : after));
      P.tail = B.tail * (1 - sstep(0.5, DIVE + 2, rose ? t : DIVE + after));
      P.flow = rose ? 1.3 * sstep(0, 0.8, t) * (1 - sstep(0.5, 4.5, after)) + B.flow * (1 - sstep(0, 0.8, t)) : 0;
      P.churn = B.churn * (1 - sstep(SETTLE * 0.25, SETTLE, after));
      film = 0.5;
      pour = rose ? sstep(6, -1, v.lift) * 0.8 : 0;
      if (after > SETTLE) return false;
    }
    P.x = v.x; P.z = v.z; P.r = R; P.t = v.t;
    return { film, pour, speed, R };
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
      const fr = v.b.fr, o = 8 * 12;
      P.cx = fr[o]; P.cy = fr[o + 1]; P.cz = fr[o + 2];
      P.kx = fr[o + 9] / fr[o + 10]; P.kz = fr[o + 11] / fr[o + 10];
      P.top = 6.5 * v.k;
      P.cut = v.lift > -12 ? R * 0.88 * Math.min(1, v.open) : 0;
      v.b.U.uG.value.set(v.y, st.film, 1.5, v.t % 1000);
      const fu = v.b.pour.material.uniforms, dc = env.fx.dustColor || [0.75, 0.52, 0.32];
      fu.uFall.value.set(st.pour, v.t % 1000);
      fu.uTint.value.set(dc[0] * 0.85, dc[1] * 0.85, dc[2] * 0.85);
      v.b.pour.visible = st.pour > 0.02;
      pose(v);
    } else if (v.b && v.mode === 'down') freeBody(v);

    if (!v.shown || dt <= 0) return;
    // Dust rolls outward from the edge of the disturbance and leaves the maw clear.
    let rate = 0, power = 0.5, at = 1.5;
    if (v.mode === 'rumble') (rate = 6 + v.ph * 10), (power = 0.4 + v.ph * 0.3), (at = 0.6 + Math.random());
    else if (v.mode === 'up') {
      const burst = 1 - sstep(0.2, 1.4, v.age);
      rate = 4 + burst * 6 + Math.min(10, st.speed * 0.3) + v.gulp * 3;
      power = 0.35 + burst * 0.35 + v.drive * 0.15;
      at = 1.6 + Math.random() * 0.35;
    } else if (v.down < DIVE + 1.5 && v.from > LOW + 1) {
      const s = sat(v.down / DIVE);
      rate = 10 * (1 - sstep(DIVE, DIVE + 1.5, v.down));
      power = 0.5;
      at = mix(1.4, 0.5, sstep(0.6, 1, s)) + Math.random() * 0.4;
    }
    v.dust += rate * dt;
    while (v.dust >= 1) {
      v.dust -= 1;
      let a = Math.random() * TAU;
      // Ploughing forward throws a bow wave; hanging back keeps the view into the maw open.
      if (v.mode === 'up' && st.speed > 6 && Math.random() < 0.6) a = Math.atan2(v.vz, v.vx) + (Math.random() < 0.5 ? 1 : -1) * (1.5 + Math.random() * 1.3);
      if (v.mode === 'up' && Math.sin(a) > 0.2 && Math.random() < 0.85) a = -a;
      if (v.mode === 'up' && upwind(a) && Math.random() < 0.8) a += Math.PI;
      const p = sandy(env, v, a, R * at);
      if (!p) continue;
      const inward = v.mode === 'down' && v.down > DIVE * 0.6 ? -0.6 : 1;
      const push = inward > 0 && v.mode === 'up' ? 1.3 : inward;
      env.fx.heave?.(p.x, p.y, p.z, Math.cos(a) * push, Math.sin(a) * push, power, v.mode === 'up' && (st.speed > 8 || v.age < 0.8) && Math.random() < 0.35);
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
      if (!TQ) (TQ = new THREE.Quaternion()), (TV = new THREE.Vector3()), (TQ2 = new THREE.Quaternion());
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
      // Swallowed units slide off the teeth and drop, end first, down the gullet.
      for (let i = falls.length - 1; i >= 0; i--) {
        const f = falls[i], v = f.w, o = f.v.obj;
        f.t += dt;
        if (f.t >= DROP || v.b !== f.b || !v.b.o.visible) {
          falls.splice(i, 1);
          continue;
        }
        const t = f.t, q = t / DROP;
        // It hangs a moment on the teeth, then gathers speed.
        const s = f.s0 + (GULLET + 5 - f.s0) * (0.18 * q + 0.82 * q * q);
        const room = R0 * throat(Math.min(s, 16)) * 0.5;
        const inward = sstep(0, 0.7, t), rad = mix(f.r0, Math.min(f.r0, 2.5), inward);
        const rr = Math.min(rad, mix(f.r0, room, sstep(0, 0.3, t)));
        inGullet(v, Math.cos(f.a) * rr, Math.sin(f.a) * rr, s, G3);
        // One taken straight from the sand is carried in over the lip first.
        const e = f.k0 + (1 - f.k0) * sstep(0, 0.3, t);
        const fr = v.b.fr;
        o.position.set(mix(fr[0] + f.ox, G3.x, e), mix(fr[1] + f.oy, G3.y, e) + Math.sin(e * Math.PI) * f.arc, mix(fr[2] + f.oz, G3.z, e));
        tipTo(o, f.q0, f.dx, f.dz, f.more * sstep(0, 0.9, t), f.roll * q);
        // Only far down in the dark does it give way to the narrowing throat.
        o.scale.setScalar(f.scale * (1 - 0.6 * sstep(0.75, 1, q)));
        f.v.flag = null;
        f.v.aloft = f.v.fallen = true;
        D.CmdUnits.draw(f.v, dt);
      }
    },

    /** Move the drawn hull of a unit onto heaving sand, or to the jaws that hold it. */
    carry(v, dt) {
      v.tip = null;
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
      const solid = o.crowd && o.crowd.K;
      if (w || v.held) {
        const H = v.held || (v.held = { k: 0, x: 0, y: 0, z: 0, t: 0, q: new THREE.Quaternion(), g: new THREE.Quaternion(), g0: new THREE.Quaternion() });
        H.k = sat(H.k + (w ? dt * 2.8 : -dt * 2));
        H.t += dt;
        if (w) {
          if (H.w !== w) {
            // Caught inside the rim, on the side it came from.
            const L = toLocal(w, p.x, p.y + h, p.z);
            H.r0 = Math.hypot(L.a, L.b);
            seat(w, L, H);
            H.w = w;
            H.g0.copy(o.quaternion).invert().premultiply(lieOn(v, p, h, H.g));
          }
          // Wedged on the teeth, working its way down.
          const sink = sstep(0, 1.2, H.t);
          const r1 = Math.max(R0 * 0.3, Math.min(H.r0, R0 * 0.48));
          H.r = mix(r1, r1 * 0.85, sink);
          H.s = 1.0 + sink * 1.8;
          H.ang = 0.55 + sink * 0.2;
          inGullet(w, Math.cos(H.a) * H.r, Math.sin(H.a) * H.r, H.s, H);
          H.arc = 4 * w.k * sstep(R0 * 0.6, R0 * 1.1, H.r0);
        }
        const e = sstep(0, 1, H.k), up = sstep(0, 0.7, H.k);
        v.shift = [(H.x - p.x) * e, h + (H.y - p.y - h) * up + Math.sin(e * Math.PI) * H.arc, (H.z - p.z) * e];
        v.aloft = e > 0.2;
        if (solid) {
          tipTo(null, o.quaternion, H.dx, H.dz, H.ang, 0, H.q);
          H.g.multiplyQuaternions(H.g0, o.quaternion);
          v.tip = H.g.slerp(H.q, e);
        }
        if (!w && H.k <= 0) (v.held = null), (v.aloft = false), (v.tip = null);
      } else if (h !== 0) {
        v.shift = [0, h, 0];
        if (solid && Math.abs(h) > 0.05) v.tip = lieOn(v, p, h, v.lie || (v.lie = new THREE.Quaternion()));
      } else v.shift = null;
    },

    /** Take over a unit the worm has swallowed. */
    swallow(game, v) {
      const u = v.u;
      if (!u || u.hp > 0 || !v.obj.visible) return;
      if (!(game.fx || []).some((f) => f.color === '#c2a05a' && f.x === u.x && f.y === u.y)) return;
      const o = v.obj, s = v.shift || [0, 0, 0], H = v.held;
      const w = (H && H.w) || host(o.position.x, o.position.z, 3);
      if (!w || !w.b) return;
      const x = o.position.x + s[0], y = o.position.y + s[1], z = o.position.z + s[2];
      const q0 = (v.tip || o.quaternion).clone();
      v.shift = null; v.tip = null;
      w.gulpT = 0;
      const fr = w.b.fr, L = toLocal(w, x, y, z);
      const f = { v, w, b: w.b, t: 0, q0, scale: o.scale.x, roll: ((u.id | 0) % 2 ? 1 : -1) * 0.35, ox: x - fr[0], oy: y - fr[1], oz: z - fr[2] };
      if (H && H.w === w) {
        const e = sstep(0, 1, H.k);
        Object.assign(f, { a: H.a, dx: H.dx, dz: H.dz, r0: H.r, s0: H.s, more: 1.35 - H.ang * e, k0: e >= 1 ? 1 : 0, arc: (1 - e) * H.arc });
      } else {
        const r = Math.hypot(L.a, L.b);
        seat(w, L, f);
        Object.assign(f, { r0: Math.min(r, R0 * 0.5), s0: Math.max(2, Math.min(8, L.s)), more: 1.35, k0: 0, arc: o.crowd && o.crowd.K ? 3 * w.k * sstep(R0 * 0.6, R0 * 1.1, r) : 0 });
      }
      const lim = Math.min(1, (R0 * w.k * 1.6) / (Math.hypot(f.ox, f.oz) || 1));
      f.ox *= lim; f.oz *= lim;
      falls.push(f);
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
  const DROP = 1.25; // seconds a swallowed unit takes to vanish down the gullet
  const G3 = { x: 0, y: 0, z: 0 }, L3 = { a: 0, b: 0, s: 0 };
  let TQ = null, TQ2 = null, TV = null;
  /** World position of a point in the gullet, in body units. */
  function inGullet(v, a, b, s, o) {
    const f = frameAt(v.b.fr, s), k = v.k, d = (s - f[12]) * k;
    a *= k; b *= k;
    o.x = f[0] + f[3] * a + f[6] * b + f[9] * d;
    o.y = f[1] + f[4] * a + f[7] * b + f[10] * d;
    o.z = f[2] + f[5] * a + f[8] * b + f[11] * d;
    return o;
  }
  function toLocal(v, x, y, z) {
    const f = v.b.fr, dx = (x - f[0]) / v.k, dy = (y - f[1]) / v.k, dz = (z - f[2]) / v.k;
    L3.a = dx * f[3] + dy * f[4] + dz * f[5];
    L3.b = dx * f[6] + dy * f[7] + dz * f[8];
    L3.s = dx * f[9] + dy * f[10] + dz * f[11];
    return L3;
  }
  /** Where in the mouth a unit is taken, and the way across the ground that leads inward from there. */
  function seat(v, L, o) {
    const f = v.b.fr;
    let wx = L.a * f[3] + L.b * f[6], wz = L.a * f[5] + L.b * f[8];
    const l = Math.hypot(wx, wz);
    if (l < 1) (wx = 0.3), (wz = -1); else (wx /= l), (wz /= l);
    if (l < R0 * 0.6) { wz -= 0.5 * (1 - l / (R0 * 0.6)); const m = Math.hypot(wx, wz) || 1; wx /= m; wz /= m; }
    // Keep clear of the near lip, which would hide it from above.
    if (wz > 0.3) {
      wx = (wx < 0 ? -1 : 1) * Math.max(Math.abs(wx), 0.7); wz = 0.3 + (wz - 0.3) * 0.3;
      const m = Math.hypot(wx, wz); wx /= m; wz /= m;
    }
    o.a = Math.atan2(wx * f[6] + wz * f[8], wx * f[3] + wz * f[5]);
    o.dx = -wx; o.dz = -wz;
  }
  /** Hulls lie along the slope of the heaving sand. */
  function lieOn(v, p, h, out) {
    const q = v.obj.quaternion;
    if (!ground || Math.abs(h) <= 0.05) return out.copy(q);
    // The shaft hidden inside a trunk is no slope to lie on.
    let k = sstep(0.05, 0.6, Math.abs(h));
    for (const c of worms.values()) if (c.mode !== 'rumble' && c.pit.depth > 10) k *= sstep(c.pit.r, c.pit.r * 1.5, Math.hypot(p.x - c.x, p.z - c.z));
    if (k <= 0) return out.copy(q);
    const gx = (ground.churnAt(p.x + 3, p.z) - ground.churnAt(p.x - 3, p.z)) / 6, gz = (ground.churnAt(p.x, p.z + 3) - ground.churnAt(p.x, p.z - 3)) / 6;
    const g = Math.hypot(gx, gz);
    return g > 0.01 ? tipTo(null, q, -gx / g, -gz / g, Math.min(0.4, Math.atan(g)) * k, 0, out) : out.copy(q);
  }
  /** Tip a hull down toward (dx, dz) by `ang`, with a little roll about its own length. */
  function tipTo(o, q0, dx, dz, ang, roll, out = o && o.quaternion) {
    TQ.setFromAxisAngle(TV.set(dz, 0, -dx), ang);
    out.copy(q0);
    if (roll) out.multiply(TQ2.setFromAxisAngle(TV.set(0, 0, 1), roll));
    return out.premultiply(TQ);
  }
})(typeof window !== 'undefined' ? window : globalThis);
