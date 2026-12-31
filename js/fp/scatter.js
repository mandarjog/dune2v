/* global Dune2 */
/**
 * Small loose stones, pebbles and spice crust around the camera of the ground view.
 *
 * Placement is a pure function of world position. Stones are gathered from cached cells
 * around the camera into one instanced draw, plus one draw for the soft shade they cast.
 * Both are in the scene only while a ground-view frame is drawn, so the command view,
 * the flyover and the inset never see them. Presentation only: nothing here collides.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CELL = 8; // meters per cached cell
  const REACH = 64; // no stone is drawn beyond this
  const STEP = 4; // camera travel before the set is gathered again
  const TURN = 0.25; // radians turned before it is gathered again
  const MAX = 7000;
  const STRIDE = 16; // floats per stone

  /** Distance at which a stone of radius r has fully sunk away: about six pixels across. */
  const reachOf = (r) => Math.min(REACH, Math.max(16, r * 230));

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

  /** Reads the rendered ground: exact triangle heights and the layer weights of its shader. */
  function reader(terrain) {
    const geo = terrain.mesh.geometry;
    const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1;
    const W = geo.parameters.width, H = geo.parameters.height, cell = W / (nx - 1);
    const P = geo.attributes.position.array, L = geo.attributes.layers.array;
    const out = { y: 0, gx: 0, gz: 0, rock: 0, cliff: 0, spice: 0, swell: 0 };
    function at(x, z) {
      const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(ny - 1.001, z / cell));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = j * nx + i, b = a + nx, c = b + 1, d = a + 1;
      // The mesh splits each quad along b-d.
      let ka, kb, kc, wa, wb, wc;
      if (u + v <= 1) { ka = a; kb = d; kc = b; wb = u; wc = v; wa = 1 - u - v; }
      else { ka = c; kb = b; kc = d; wb = 1 - u; wc = 1 - v; wa = u + v - 1; }
      const ya = P[ka * 3 + 1], yb = P[kb * 3 + 1], yc = P[kc * 3 + 1];
      out.y = ya * wa + yb * wb + yc * wc;
      const sg = ka === a ? 1 : -1;
      out.gx = (sg * (yb - ya)) / cell; out.gz = (sg * (yc - ya)) / cell;
      const l = (o) => L[ka * 4 + o] * wa + L[kb * 4 + o] * wb + L[kc * 4 + o] * wc;
      out.rock = l(0); out.cliff = l(1); out.spice = l(2); out.swell = l(3);
      return out;
    }
    const rockAt = (x, z) => {
      const i = Math.max(0, Math.min(nx - 1, Math.round(x / cell))), j = Math.max(0, Math.min(ny - 1, Math.round(z / cell)));
      return L[(j * nx + i) * 4];
    };
    const spiceAt = (x, z) => {
      const fx = Math.max(0, Math.min(nx - 1.001, x / cell)), fz = Math.max(0, Math.min(ny - 1.001, z / cell));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = j * nx + i, b = a + nx, d = a + 1;
      if (u + v <= 1) return L[a * 4 + 2] * (1 - u - v) + L[d * 4 + 2] * u + L[b * 4 + 2] * v;
      return L[(b + 1) * 4 + 2] * (u + v - 1) + L[b * 4 + 2] * (1 - u) + L[d * 4 + 2] * (1 - v);
    };
    const copy = () => reader({ mesh: { geometry: { parameters: geo.parameters, attributes: { position: geo.attributes.position, layers: { array: L.slice(), version: geo.attributes.layers.version } } } } });
    return { at, rockAt, spiceAt, copy, W, H, version: () => geo.attributes.layers.version };
  }

  /** The stones of one cell, as a packed array. `blocked(x, z)` keeps them out of buildings. */
  function scatterCell(G, cx, cz, blocked, beyond) {
    const out = [];
    const x0 = cx * CELL, z0 = cz * CELL;
    let n = 0;
    const rnd = () => hash(cx, cz, 1000 + n++);

    function put(x, z, r, tall, flat) {
      const yaw = rnd() * 6.2832, stretch = 0.62 + rnd() * 0.38, seed = rnd(), vary = 0.85 + rnd() * 0.3;
      if (beyond ? !G.grows(x, z) : x < 1 || z < 1 || x > G.W - 1 || z > G.H - 1) return;
      if (blocked && blocked(x, z, r)) return;
      const g = G.at(x, z);
      if (g.cliff > 0.05 || Math.hypot(g.gx, g.gz) > 0.6) return;
      let soil = 0, bed = 0, drift = 0;
      if (g.rock > 0.02) {
        const mottle = noise(x * 0.35 + 7, z * 0.35 + 7) * 0.6 + noise(x * 1.1 + 3, z * 1.1 + 3) * 0.4;
        const pA = noise(x * 0.06 + 21, z * 0.06 + 21) * 0.6 + noise(x * 0.2 + 4, z * 0.2 + 4) * 0.4;
        const pC = noise(x * 0.05 + 83, z * 0.05 + 83) * 0.65 + noise(x * 0.18 + 31, z * 0.18 + 31) * 0.35;
        const dN = noise(x * 0.08 + 101, z * 0.16 + 101) * 0.7 + noise(x * 0.45, z * 0.45) * 0.3;
        soil = smooth(0.48, 0.66, pA + (mottle - 0.5) * 0.25);
        bed = smooth(0.54, 0.62, pC + (mottle - 0.5) * 0.15);
        drift = smooth(0.58, 0.75, dN) * 0.5;
      }
      // Loose ground swallows more of each stone.
      const soft = Math.max(1 - g.rock, drift);
      const h = tall * vary * (flat ? 1 : 1 - 0.3 * soft);
      out.push(x, g.y, z, r, yaw, stretch, h, seed, g.rock, soil, bed, drift, g.spice, g.swell, g.gx, g.gz);
    }

    function cluster(x, z, count, spread, r0, r1, tall, flat) {
      for (let k = 0; k < count; k++) {
        const a = rnd() * 6.2832, d = k === 0 ? 0 : r1 * 0.9 + spread * Math.pow(rnd(), 0.75);
        const big = k === 0 ? 0.55 + rnd() * 0.45 : Math.pow(rnd(), 2.2) * (1 - 0.5 * (d / spread));
        put(x + Math.cos(a) * d, z + Math.sin(a) * d, r0 + (r1 - r0) * big, tall, flat);
      }
    }

    const TRIES = 12;
    for (let t = 0; t < TRIES; t++) {
      const x = x0 + rnd() * CELL, z = z0 + rnd() * CELL;
      const roll = rnd(), size = rnd(), many = rnd();
      const g = G.at(x, z), rock = g.rock, spice = g.spice, swell = g.swell;
      if (g.cliff > 0.05) continue;
      // Stones gather in some stretches and leave others open.
      const field = smooth(0.32, 0.7, noise(x / 19, z / 19, 5) * 0.65 + noise(x / 7, z / 7, 6) * 0.35);
      // How near the margin between rock and sand this is.
      let near = rock;
      if (rock < 0.5) near = Math.max(rock, 0.6 * Math.max(G.rockAt(x + 7, z), G.rockAt(x - 7, z), G.rockAt(x, z + 7), G.rockAt(x, z - 7)));
      const edge = smooth(0.05, 0.4, near) * (1 - smooth(0.85, 1.0, rock));

      if (edge > 0.05 && roll < edge * (0.25 + 0.6 * field)) {
        // Scree spilled off the stony ground, thinning out over the sand.
        const k = 0.6 + 0.5 * near;
        cluster(x, z, 4 + Math.floor(many * 6), 1.1 + size * 1.2, 0.07, (0.2 + size * 0.22) * k + 0.05, 0.6, false);
        continue;
      }
      if (rock >= 0.5) {
        const mottle = noise(x * 0.35 + 7, z * 0.35 + 7) * 0.6 + noise(x * 1.1 + 3, z * 1.1 + 3) * 0.4;
        const pC = noise(x * 0.05 + 83, z * 0.05 + 83) * 0.65 + noise(x * 0.18 + 31, z * 0.18 + 31) * 0.35 + (mottle - 0.5) * 0.15;
        const pA = noise(x * 0.06 + 21, z * 0.06 + 21) * 0.6 + noise(x * 0.2 + 4, z * 0.2 + 4) * 0.4 + (mottle - 0.5) * 0.25;
        const dN = noise(x * 0.08 + 101, z * 0.16 + 101) * 0.7 + noise(x * 0.45, z * 0.45) * 0.3;
        const drift = smooth(0.58, 0.75, dN);
        if (pC > 0.6) {
          // Bare bedrock: a few flat flakes broken off it.
          if (roll < 0.12 + 0.35 * field) cluster(x, z, 2 + Math.floor(many * 4), 1.2, 0.09, 0.28 + size * 0.24, 0.36, false);
        } else if (pC > 0.5) {
          // Rubble along the broken rim of the bedrock.
          if (roll < 0.35 + 0.5 * field) cluster(x, z, 4 + Math.floor(many * 6), 1.4, 0.08, 0.26 + size * 0.22, 0.5, false);
        } else if (pA > 0.59) {
          // Packed soil: lone stones and small groups.
          if (roll < (0.12 + 0.4 * field) * (1 - 0.6 * drift)) cluster(x, z, 1 + Math.floor(many * 4), 1.0, 0.08, 0.22 + size * 0.2, 0.58, false);
        } else if (roll < (0.22 + 0.7 * field) * (1 - 0.6 * drift)) {
          // Gravel: drifts of pebbles around a larger stone.
          cluster(x, z, 4 + Math.floor(many * 8), 1.2 + size * 1.2, 0.07, 0.22 + size * 0.22, 0.6, false);
        }
        continue;
      }
      if (spice > 0.35) {
        // Spice crust: low caked plates, mostly in the hollows.
        const k = smooth(0.35, 0.8, spice) * (0.12 + 0.35 * field) * (1.25 - 0.6 * swell);
        if (roll < k) cluster(x, z, 3 + Math.floor(many * 5), 0.6 + size * 0.6, 0.08, 0.15 + size * 0.1, 0.4, true);
        continue;
      }
      // Open sand stays clean but for the odd half-buried stone.
      if (roll < 0.016 * field) cluster(x, z, 1 + Math.floor(many * 2.5), 0.5, 0.08, 0.18 + size * 0.14, 0.55, false);
    }
    return new Float32Array(out);
  }

  /** A broken chunk of stone, open underneath, with a skirt that runs below the ground. */
  function stoneGeometry(THREE) {
    const SEG = 8;
    const rings = [[1.02, -0.4], [1.0, 0.12], [0.84, 0.62], [0.5, 0.95]];
    const V = [], I = [];
    rings.forEach(([r, y], j) => {
      for (let i = 0; i < SEG; i++) {
        const a = ((i + (j % 2) * 0.5 + (hash(i, j, 76) - 0.5) * 0.4) / SEG) * Math.PI * 2;
        const wob = 0.8 + hash(i, j > 1 ? j : 1, 77) * 0.4;
        V.push([Math.cos(a) * r * wob, y + (j > 0 ? (hash(i, j, 78) - 0.5) * 0.3 : 0), Math.sin(a) * r * wob]);
      }
    });
    V.push([0.12, 1.0, -0.08]);
    for (let j = 0; j < rings.length - 1; j++) {
      for (let i = 0; i < SEG; i++) {
        const a = j * SEG + i, b = j * SEG + ((i + 1) % SEG), c = a + SEG, d = b + SEG;
        if (j % 2 === 0) I.push(a, c, b, b, c, d); else I.push(a, d, b, a, c, d);
      }
    }
    const last = (rings.length - 1) * SEG;
    for (let i = 0; i < SEG; i++) I.push(last + i, rings.length * SEG, last + ((i + 1) % SEG));
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(V.flat(), 3));
    g.setIndex(I);
    g.computeVertexNormals();
    return g;
  }

  const SINK = { value: new Float32Array(8) };
  const COMMON = `
    attribute vec4 iPos; attribute vec4 iForm; attribute vec4 iMix; attribute vec4 iGnd;
    uniform vec4 uEye; // camera position, and how far the set is gathered
    float sReach() { return min(uEye.w, clamp(iPos.w * 230.0, 16.0, ${REACH.toFixed(1)})); }
    // 1 near the camera, easing to 0 before the stone gets small enough to shimmer.
    uniform vec4 uSink[2]; // quicksand (D.FPWorm): centre, radius, strength
    float sKept() { float k = 1.0; for (int i = 0; i < 2; i++) if (uSink[i].w > 0.0) k *= 1.0 - uSink[i].w * (1.0 - smoothstep(uSink[i].z * 0.85, uSink[i].z * 1.25, distance(iPos.xz, uSink[i].xy))); return k; }
    float sShow() { float R = sReach(); return (1.0 - smoothstep(R * 0.6, R, distance(iPos.xyz, uEye.xyz))) * sKept(); }
  `;

  const COLOR = `
          // The color of the ground beneath, from the same recipe as the terrain.
          float macro = vn(wp * 0.02) * 0.6 + vn(wp * 0.09) * 0.4;
          float micro = vn(wp * 0.7);
          vec3 sand = textureLod(tSand, vec2(0.5), 12.0).rgb;
          sand = max(vec3(0.0), vec3(0.5, 0.41, 0.27) + (sand - vec3(0.5, 0.41, 0.27)) * 1.25);
          float sl = dot(sand, vec3(0.333));
          vec3 sandCol = sand * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro);
          vec3 gnd = textureLod(tGround, vec2(0.5), 12.0).rgb;
          vec3 soil = textureLod(tRock, vec2(0.5), 12.0).rgb * vec3(0.7, 0.64, 0.6);
          vec3 bed = textureLod(tBed, vec2(0.5), 12.0).rgb;
          bed = mix(vec3(dot(bed, vec3(0.333))), bed, 0.6) * vec3(1.75, 1.6, 1.45);
          vec3 groundCol = mix(mix(mix(gnd, soil, iMix.y * 0.8), bed, iMix.z), vec3(0.38, 0.27, 0.18) * (0.85 + macro * 0.3), iMix.w);
          float hue = vn(wp * 0.03 + 140.0) * 0.7 + vn(wp * 0.12 + 160.0) * 0.3;
          vec3 tintG = mix(vec3(1.14, 0.9, 0.78), vec3(0.84, 0.92, 1.02), smoothstep(0.3, 0.7, hue)) * (0.8 + macro * 0.45) * 1.1;
          float edge = (micro - 0.5) * 0.5 + (macro - 0.5) * 0.4;
          float wG = smoothstep(0.3, 0.7, iMix.x + edge * (1.0 - abs(iMix.x * 2.0 - 1.0)));
          float wSp = clamp(iGnd.x * (0.6 + micro * 0.8), 0.0, 1.0);
          vec3 spiceCol = vec3(0.55, 0.13, 0.03) * (0.45 + sl * 1.4);
          float swellK = mix(0.86, 1.08, iGnd.y);
          vec3 under = mix(mix(sandCol, spiceCol, wSp * 0.85), groundCol * tintG, wG) * swellK;
          // Stone from the same bed: ochre, rust and gray-brown, each its own shade.
          float s2 = fract(seed * 7.31), s3 = fract(seed * 13.7), s4 = fract(seed * 29.3);
          vec3 rockC = mix(gnd, bed, 0.15 + 0.7 * iMix.z) * tintG;
          vec3 kindC = s3 < 0.4 ? vec3(1.05, 0.95, 0.88) : s3 < 0.7 ? vec3(1.0, 0.8, 0.7) : vec3(0.84, 0.95, 1.15);
          rockC *= mix(kindC, vec3(1.0), iMix.z * 0.6) * (0.68 + 0.45 * s2) * swellK;
          rockC = mix(rockC, under * 0.85, 0.35 * (1.0 - wG));
          float crust = smoothstep(0.3, 0.6, iGnd.x) * (1.0 - wG);
          vec3 crustC = mix(under, spiceCol * swellK, 0.3) * (0.78 + 0.2 * s2);
          vUnder = under; vStone = mix(rockC, crustC, crust);`;

  function stoneMaterial(THREE, U) {
    const T = D.FPAssets.tex, W = D.FPRain;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
    mat.customProgramCacheKey = () => 'fp-scatter';
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, W.wetU, U, {
        tSand: { value: T.dsand.diff }, tGround: { value: T.gravel.diff }, tRock: { value: T.drock.diff },
        tBed: { value: T.rock.diff }, nBed: { value: T.rock.nor },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          ${COMMON}
          uniform sampler2D tSand, tGround, tRock, tBed;
          varying vec3 vUnder; varying vec3 vStone; varying vec4 vS; varying vec3 vWP; varying vec3 vWN; varying vec3 vGN;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }`)
        .replace('#include <beginnormal_vertex>', `
          vec2 wp = iPos.xz;
          float show = sShow(), seed = iForm.w, r = iPos.w;
          ${COLOR}

          // Each stone bends the shared shape its own way.
          vec3 p = position;
          float ang = atan(p.z, p.x);
          float lobe = 1.0 + 0.18 * sin(ang * 2.0 + seed * 40.0) + 0.14 * sin(ang * 3.0 + seed * 91.0);
          p.xz *= lobe;
          p.x += (s2 - 0.5) * 0.6 * max(p.y, 0.0);
          p.z += (s4 - 0.5) * 0.4 * max(p.y, 0.0);
          p.y *= 1.0 + (s4 - 0.5) * 0.8 * position.x;
          float tall = iForm.z * show;
          vec3 sc = vec3(1.0, max(tall, 0.02), iForm.y);
          vec3 nrm = normalize(normal / sc);
          nrm.x -= (s4 - 0.5) * 0.8 * max(normal.y, 0.0);
          p *= sc * r * mix(0.7, 1.0, show);
          p.y -= (1.0 - show) * 0.1 * r + 0.04 * r;
          float c = cos(iForm.x), s = sin(iForm.x);
          mat2 rot = mat2(c, s, -s, c);
          p.xz = rot * p.xz; nrm.xz = rot * nrm.xz;
          p.y += iGnd.z * p.x + iGnd.w * p.z;
          vGN = normalize(vec3(-iGnd.z, 1.0, -iGnd.w));
          vWN = normalize(nrm + vec3(-iGnd.z, 0.0, -iGnd.w) * nrm.y);
          vWP = iPos.xyz + p;
          vS = vec4(position.y, show, seed, 1.0 - wG * (1.0 - iMix.w));
          vec3 objectNormal = vWN;`)
        .replace('#include <begin_vertex>', 'vec3 transformed = show > 0.0 ? vWP : iPos.xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tBed, nBed;
          varying vec3 vUnder; varying vec3 vStone; varying vec4 vS; varying vec3 vWP; varying vec3 vWN; varying vec3 vGN;
          ${W.wetGLSL}
          vec3 sN; float sRough; float sAO;`)
        .replace('#include <map_fragment>', `
          // Half-flat faces, so the breaks read as fractured stone.
          vec3 face = normalize(cross(dFdx(vWP), dFdy(vWP)));
          vec3 wn = normalize(mix(normalize(vWN), face, 0.4));
          vec2 uv = (vWP.xz + vWP.y * vec2(0.8, -0.7)) * 0.55 + vS.z * 5.0;
          float L = dot(texture2D(tBed, uv).rgb, vec3(0.3, 0.55, 0.15)) / 0.162;
          vec2 bump = texture2D(nBed, uv).xy * 2.0 - 1.0;
          float show = vS.y, soft = vS.w;
          vec3 col = vStone * clamp(1.0 + (L - 1.0) * 1.2, 0.45, 1.7);
          // Shade where stone meets ground, and ground drifted up its foot.
          float hgt = vS.x + (L - 1.0) * 0.25;
          col *= mix(0.7, 1.0, smoothstep(0.0, 0.6, hgt));
          float foot = 1.0 - smoothstep(0.0, mix(0.2, 0.45, soft), hgt);
          float dust = smoothstep(0.8, 1.0, wn.y) * 0.12;
          col = mix(col, vUnder, max(foot * mix(0.5, 0.85, soft), dust));
          sN = normalize(wn + vec3(bump.x, bump.y * 0.4, bump.y) * 0.9);
          sN = normalize(mix(sN, vGN, foot * 0.5));
          // Sinking away, a stone takes on the look of the ground.
          col = mix(vUnder, col, show);
          sN = normalize(mix(vGN, sN, show));
          sAO = mix(1.0, mix(0.75, 1.0, smoothstep(0.0, 0.5, hgt)), show);
          sRough = 0.85;
          if (uWet.x > 0.0) {
            col = wetAlbedo(col, mix(0.62, 0.66, soft), uWet.x * 0.92);
            sRough = mix(0.85, 0.62, uWet.x * 0.8);
            wetSheen = uWet.x * mix(0.4, 0.1, soft);
          }
          diffuseColor.rgb = col;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(sN, 0.0)).xyz);')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.indirectDiffuse *= sAO; reflectedLight.indirectSpecular *= sAO;
          if (uWet.x > 0.0) reflectedLight.indirectSpecular += wetSky(normalize(cameraPosition - vWP), normalize(mix(wn, vGN, 0.5)), 0.7) * wetSheen;`);
    };
    return mat;
  }

  /** Soft shade on the ground around each stone, drawn out away from the sun. */
  function shadeMaterial(THREE, U) {
    return new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: `${COMMON}
        uniform vec4 uSun; // way the shade falls (x, z), its length per meter of height, its strength
        varying vec4 vQ; varying float vK;
        void main() {
          float show = sShow();
          float r = iPos.w * mix(0.7, 1.0, show) * (0.55 + 0.45 * iForm.y);
          float len = min(iPos.w * iForm.z * uSun.z, r * 3.0) * show;
          vec2 f = uSun.xy, sd = vec2(-f.y, f.x);
          float along = mix(-1.5 * r, len + 1.5 * r, position.x * 0.5 + 0.5);
          float across = position.y * 1.5 * r;
          vec2 o = f * along + sd * across;
          vec3 p = iPos.xyz + vec3(o.x, iGnd.z * o.x + iGnd.w * o.y + 0.01, o.y);
          vQ = vec4(along / r, across / r, len / r, show);
          vK = uSun.w;
          gl_Position = show > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec4 vQ; varying float vK;
        void main() {
          float contact = 1.0 - smoothstep(0.6, 1.45, length(vQ.xy));
          float t = clamp(vQ.x / max(vQ.z, 0.01), 0.0, 1.0);
          float d = length(vec2(vQ.x - t * vQ.z, vQ.y));
          float cast_ = (1.0 - smoothstep(0.55 - 0.3 * t, 1.15 + 0.3 * t, d)) * (1.0 - 0.6 * t);
          float k = max(contact * 0.32, cast_ * vK) * vQ.w;
          gl_FragColor = vec4(vec3(1.0) - k * vec3(1.0, 1.0, 0.92), 1.0);
        }`,
    });
  }

  let live = null;

  function create(THREE, scene, camera, sun) {
    const U = { uEye: { value: new THREE.Vector4() }, uSun: { value: new THREE.Vector4(1, 0, 1, 0.3) }, uSink: SINK };
    const data = new Float32Array(MAX * STRIDE);
    const buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    const attrs = ['iPos', 'iForm', 'iMix', 'iGnd'].map((n, i) => [n, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)]);
    const scan = D.FPStones ? D.FPStones.create(THREE, U, COLOR, STRIDE, MAX) : null;
    const sg = scan ? scan.far.sg : stoneGeometry(THREE);
    const qg = new THREE.InstancedBufferGeometry();
    qg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    qg.setIndex([0, 2, 1, 0, 3, 2]);
    if (!scan) for (const g of [sg, qg]) { for (const [n, a] of attrs) g.setAttribute(n, a); g.instanceCount = 0; }
    const stones = scan ? scan.far.stones : new THREE.Mesh(sg, stoneMaterial(THREE, U));
    const shade = scan ? scan.far.shade : new THREE.Mesh(qg, shadeMaterial(THREE, U));
    const meshes = scan ? scan.meshes : [stones, shade];
    stones.name = 'scatter'; shade.name = 'scatterShade';
    stones.receiveShadow = true;
    shade.material.side = THREE.DoubleSide;
    shade.renderOrder = -10;
    const group = new THREE.Group();
    group.name = 'groundScatter';
    group.visible = false;
    for (const m of meshes) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      // Drawn once, in the main pass; the ambient occlusion pass that follows skips them.
      m.onAfterRender = () => { if (!(D.FPPrelink && D.FPPrelink.walking)) m.visible = false; };
      group.add(m);
    }
    group.matrixAutoUpdate = false;
    scene.add(group);
    const scrub = D.FPScrub ? D.FPScrub.create(THREE, scene, camera, sun, group) : null;

    let ground = null, G = null, cells = new Map(), at = null, sig = '', seen = -1, checked = 0, blocks = [];
    const dir = new THREE.Vector3();
    // The loose stones laid out with the terrain are drawn here too, in the same stone.
    let laid = [], laidData = new Float32Array(0), laidSig = '';
    function adopt() {
      laid = scan && ground.group ? ground.group.children.filter((o) => o.isInstancedMesh && o.name === 'boulders' && o.geometry.attributes.seat) : [];
      laidSig = laid.map((o) => o.instanceMatrix.version).join();
      const out = [];
      for (const o of laid) {
        const m = o.instanceMatrix.array, seat = o.geometry.attributes.seat.array, seat2 = o.geometry.attributes.seat2.array;
        for (let i = 0; i < o.count; i++) {
          const k = i * 16;
          if (m[k] === 0 && m[k + 5] === 0) continue; // cleared for a building
          const x = m[k + 12], z = m[k + 14], s = seat[i * 4 + 3], seed = seat2[i * 4 + 2];
          const g = G.at(x, z);
          let soil = 0, bed = 0, drift = 0;
          if (g.rock > 0.02) {
            const mottle = noise(x * 0.35 + 7, z * 0.35 + 7) * 0.6 + noise(x * 1.1 + 3, z * 1.1 + 3) * 0.4;
            soil = smooth(0.48, 0.66, noise(x * 0.06 + 21, z * 0.06 + 21) * 0.6 + noise(x * 0.2 + 4, z * 0.2 + 4) * 0.4 + (mottle - 0.5) * 0.25);
            bed = smooth(0.54, 0.62, noise(x * 0.05 + 83, z * 0.05 + 83) * 0.65 + noise(x * 0.18 + 31, z * 0.18 + 31) * 0.35 + (mottle - 0.5) * 0.15);
            drift = smooth(0.58, 0.75, noise(x * 0.08 + 101, z * 0.16 + 101) * 0.7 + noise(x * 0.45, z * 0.45) * 0.3) * 0.5;
          }
          const soft = Math.max(1 - g.rock, drift);
          out.push(x, g.y, z, s * 1.1, Math.atan2(m[k + 2], m[k]), 0.7 + seed * 0.25, 0.51 * (1 - 0.1 * soft), 2 + Math.min(seed, 0.999), g.rock, soil, bed, drift, 0, g.swell, g.gx, g.gz);
        }
      }
      laidData = new Float32Array(out);
    }
    const blocked = (x, z, r) => blocks.some((b) => Math.abs(x - b[0]) < b[2] + r && Math.abs(z - b[1]) < b[3] + r);
    /** blocked() for one cell, with only the buildings that can reach its stones. */
    const blockedIn = (cx, cz, list) => {
      const x = (cx + 0.5) * CELL, z = (cz + 0.5) * CELL, near = list.filter((b) => Math.abs(x - b[0]) < b[2] + CELL && Math.abs(z - b[1]) < b[3] + CELL);
      return near.length ? (px, pz, r) => near.some((b) => Math.abs(px - b[0]) < b[2] + r && Math.abs(pz - b[1]) < b[3] + r) : null;
    };

    const spiceOf = (cx, cz) => {
      let s = 0;
      for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) s += G.at((cx + i / 2) * CELL, (cz + j / 2) * CELL).spice;
      return s;
    };
    const touches = (e, b) => Math.abs((e.cx + 0.5) * CELL - b[0]) < b[2] + CELL && Math.abs((e.cz + 0.5) * CELL - b[1]) < b[3] + CELL;

    /** Gathers the stones in reach; with a heading, only those that can be in view. */
    let yardV = -1;
    function gather(x, z, fx, fz, half) {
      const yard = D.FPYard && D.FPYard.state ? D.FPYard : null;
      const cosH = Math.cos(half), sinH = Math.sin(half);
      let n = 0;
      if (scan) {
        scan.begin();
        for (let i = 0; i < laidData.length; i += STRIDE) {
          const dx = laidData[i] - x, dz = laidData[i + 2] - z, dist = Math.hypot(dx, dz);
          if (dist > Math.min(240, Math.max(70, laidData[i + 3] * 420)) * scan.stretch() + STEP) continue;
          if (half < 3.1 && Math.abs(dz * fx - dx * fz) * cosH - (dx * fx + dz * fz) * sinH > STEP + 2) continue;
          if (yard && yard.cleared(laidData[i], laidData[i + 2], laidData[i + 3])) continue;
          scan.put(laidData, i, dist, STEP);
        }
      }
      if (lend) { lend.laidFar = scan.far.n; lend.laidNear = scan.near.n; lend.gen++; }
      const R = REACH + STEP, c0x = Math.floor((x - R) / CELL), c1x = Math.floor((x + R) / CELL);
      const c0z = Math.floor((z - R) / CELL), c1z = Math.floor((z + R) / CELL);
      if (cells.size > 900) cells = new Map();
      const list = [];
      for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
        const d = Math.hypot(Math.max(cx * CELL - x, 0, x - (cx + 1) * CELL), Math.max(cz * CELL - z, 0, z - (cz + 1) * CELL));
        if (d < R) list.push([d, cx, cz]);
      }
      list.sort((a, b) => a[0] - b[0]);
      let limit = REACH;
      for (const [d, cx, cz] of list) {
        const key = cx * 4096 + cz;
        let e = cells.get(key);
        if (!e) cells.set(key, (e = { cx, cz, spice: spiceOf(cx, cz), c: scatterCell(G, cx, cz, blocks.length ? blocked : null) }));
        const c = e.c;
        for (let i = 0; i < c.length; i += STRIDE) {
          const dx = c[i] - x, dz = c[i + 2] - z, dist = Math.hypot(dx, dz);
          if (dist > reachOf(c[i + 3]) + STEP) continue;
          if (yard && yard.cleared(c[i], c[i + 2], c[i + 3])) continue;
          if (half < 3.1) {
            const along = dx * fx + dz * fz, side = Math.abs(dz * fx - dx * fz);
            if (side * cosH - along * sinH > STEP + 2) continue;
          }
          if (n === MAX) { limit = Math.max(8, d - STEP); break; }
          if (scan) { if (!scan.put(c, i, dist, STEP)) { limit = Math.max(8, d - STEP); break; } n++; continue; }
          for (let k = 0; k < STRIDE; k++) data[n * STRIDE + k] = c[i + k];
          n++;
        }
        if (limit < REACH) break;
      }
      U.uEye.value.w = limit;
      if (scan) { scan.end(); return; }
      sg.instanceCount = qg.instanceCount = n;
      buf.clearUpdateRanges();
      buf.addUpdateRange(0, Math.max(1, n) * STRIDE);
      buf.needsUpdate = true;
    }

    // What js/fp/sightgravel.js needs to carry these stones farther through the sight.
    const lend = scan ? {
      scan, epoch: 0, ver: 0, gen: 0, laidFar: 0, laidNear: 0, ground: null, G: null, blocks: [],
      blocked: () => (blocks.length ? blocked : null),
      blockedIn: (cx, cz, list = blocks) => blockedIn(cx, cz, list),
      restore() { if (at) { gather(at[0], at[1], at[2], at[3], at[4]); for (const o of [scan.far, scan.near]) o.stones.visible = o.shade.visible = o.n > 0; } },
      shown() { for (const o of [scan.far, scan.near]) o.stones.visible = o.shade.visible = o.n > 0; if (scan.count() > 0) group.visible = true; },
    } : null;

    return {
      group, stones, scrub, scan, lend,
      show(terrain, game) {
        const p = camera.position;
        let dirty = false;
        if (terrain !== ground) { ground = terrain; G = reader(terrain); sig = ''; seen = G.version(); blocks = []; cells = new Map(); checked = 0; dirty = true; adopt(); if (scan) scan.ground(terrain); if (lend) { lend.epoch++; lend.ground = ground; lend.G = G; } }
        if (checked-- <= 0) {
          checked = 30;
          if (laid.length && laid.map((o) => o.instanceMatrix.version).join() !== laidSig) { adopt(); dirty = true; }
          // Only the cells under a change of spice or buildings are laid out again.
          if (G.version() !== seen) {
            seen = G.version();
            if (lend) lend.ver++;
            for (const [k, e] of cells) if (Math.abs(spiceOf(e.cx, e.cz) - e.spice) > 0.2) { cells.delete(k); dirty = true; }
          }
          const bs = (game && game.buildings) || [];
          let s = ':';
          for (const b of bs) s += b.id + ',';
          if (s !== sig) {
            sig = s;
            const T = D.FPFrame.TILE, old = blocks;
            blocks = bs.map((b) => [(b.tileX + b.tileW / 2) * T, (b.tileY + b.tileH / 2) * T, (b.tileW * T) / 2 + 0.3, (b.tileH * T) / 2 + 0.3, b.id]);
            if (lend) { lend.blocks = blocks; lend.ver++; }
            const was = new Set(old.map((b) => b[4])), now = new Set(blocks.map((b) => b[4]));
            const moved = old.filter((b) => !now.has(b[4])).concat(blocks.filter((b) => !was.has(b[4])));
            for (const [k, e] of cells) if (moved.some((b) => touches(e, b))) { cells.delete(k); dirty = true; }
          }
        }
        const e = camera.matrixWorld.elements, fl = Math.hypot(e[8], e[10]);
        const fx = fl > 0.3 ? -e[8] / fl : 0, fz = fl > 0.3 ? -e[10] / fl : 0;
        if (scan && scan.lens(camera)) dirty = true;
        if (D.FPYard && D.FPYard.stones !== yardV) { yardV = D.FPYard.stones; dirty = true; }
        if (dirty || !at || Math.hypot(p.x - at[0], p.z - at[1]) > STEP || ((fx || fz || at[2] || at[3]) && fx * at[2] + fz * at[3] < Math.cos(TURN))) {
          const wide = Math.atan(Math.tan((Math.max(70, camera.fov || 70) * Math.PI) / 360) * (camera.aspect || 1.6));
          at = [p.x, p.z, fx, fz, fx || fz ? Math.min(3.2, wide + TURN + 0.25) : 3.2];
          gather(p.x, p.z, fx, fz, at[4]);
        }
        U.uEye.value.set(p.x, p.y, p.z, U.uEye.value.w);
        dir.subVectors(sun.position, sun.target.position).normalize();
        const hl = Math.hypot(dir.x, dir.z) || 1;
        U.uSun.value.set(-dir.x / hl, -dir.z / hl, hl / Math.max(dir.y, 0.2), 0.42 * Math.min(1, sun.intensity / 3));
        group.visible = stones.visible = shade.visible = sg.instanceCount > 0;
        if (scan) {
          for (const o of [scan.far, scan.near]) o.stones.visible = o.shade.visible = o.n > 0;
          group.visible = scan.count() > 0;
          for (const o of laid) o.visible = false;
        }
        if (scrub && scrub.show(terrain, game)) group.visible = true;
      },
      /** Stones of radius minR or more within `range` of a point, as { x, y, z, r, h } in meters. */
      near(x, z, range, minR = 0.25) {
        const out = [];
        if (!G) return out;
        const take = (c) => {
          for (let i = 0; i < c.length; i += STRIDE) {
            if (c[i + 3] < minR || Math.hypot(c[i] - x, c[i + 2] - z) > range) continue;
            out.push({ x: c[i], y: c[i + 1], z: c[i + 2], r: c[i + 3] * 0.83, h: c[i + 3] * c[i + 6] * 0.95 });
          }
        };
        take(laidData);
        const reach = range + CELL / 2;
        for (let cz = Math.floor((z - reach) / CELL); cz <= Math.floor((z + reach) / CELL); cz++) {
          for (let cx = Math.floor((x - reach) / CELL); cx <= Math.floor((x + reach) / CELL); cx++) {
            const key = cx * 4096 + cz;
            let e = cells.get(key);
            if (!e) cells.set(key, (e = { cx, cz, spice: spiceOf(cx, cz), c: scatterCell(G, cx, cz, blocks.length ? blocked : null) }));
            take(e.c);
          }
        }
        return out;
      },
      hide() { group.visible = false; for (const o of laid) o.visible = true; },
      renew() { ground = null; if (lend) lend.ground = null; if (scrub) scrub.renew(); },
    };
  }

  D.FPScatter = {
    CELL, REACH, STRIDE, reachOf, reader, scatterCell, create,
    /** Up to two patches [x, z, radius, strength] where loose stones and scrub go under. */
    sunk: SINK,
    /** Show the scatter for one ground-view frame. */
    show(THREE, scene, camera, sun, terrain, game) {
      if (!live || live.scene !== scene) { live = create(THREE, scene, camera, sun); live.scene = scene; }
      if (!live.group.parent) scene.add(live.group);
      live.show(terrain, game);
    },
    /** The hidden meshes, made now if need be. */
    probe(THREE, scene, camera, sun) {
      if (!live || live.scene !== scene) { live = create(THREE, scene, camera, sun); live.scene = scene; live.group.removeFromParent(); }
      return live.group;
    },
    hide() { if (live) live.hide(); },
    stonesNear(x, z, range, minR) { return live ? live.near(x, z, range, minR) : []; },
    renew() { if (live) live.renew(); },
    get live() { return live; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
