/* global Dune2 */
/**
 * Destroyed tanks and shelled ground seen from the ornithopter.
 *
 * A knocked-out hull heaves, buckles and settles onto one side; its deck is torn
 * open over the fire, a free turret or a section of the roof is thrown clear, a
 * track runs off and plates lie about on scorched, churned sand. Paint burns away
 * outward from the breach over the life of the fire.
 *
 * Shells that burst in the ground dig the craters of js/fp/craters.js, retuned
 * for the longer sight lines of flight. Everything lives in a group of its own
 * that the tactical inset never draws, and is taken down on landing.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = sat((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, t) => a + (b - a) * t;
  const hash = (id, k) => Math.abs(Math.sin(id * 12.9898 + k * 78.233) * 43758.5453) % 1;

  const BURN = 16, COOL = 32; // seconds for the paint to burn off and for the embers to die
  const MARKS = 32, MG = 8, MV = (MG + 1) * (MG + 1), MARK_LIFE = 90;
  const REACH = 420; // shells bursting farther off than this leave no crater

  let THREE = null, C = null, root = null, kit = null;
  let seed = 0x51f15e;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  const stats = { wrecks: 0, craters: 0, marks: 0, erased: 0, ms: 0, worst: 0, drawn: 0 };

  // ---------- instancing ----------
  function batch(geo, mat, cap, shadow, attrs) {
    const m = new THREE.InstancedMesh(geo, mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.castShadow = m.receiveShadow = !!shadow;
    m.count = 0;
    m.visible = false;
    const A = (attrs || []).map((name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      return a;
    });
    root.add(m);
    const B = {
      m, n: 0, A, cap,
      add(m4) {
        if (B.n >= cap) return -1;
        m4.toArray(m.instanceMatrix.array, B.n * 16);
        return B.n++;
      },
      set(i, k, x, y, z, w) { if (i < 0) return; const a = A[k].array, o = i * 4; a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = w; },
      end() {
        m.count = B.n;
        m.visible = B.n > 0;
        if (B.n) for (const a of [m.instanceMatrix].concat(A)) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, B.n * a.itemSize);
          a.needsUpdate = true;
        }
        B.n = 0;
      },
    };
    return B;
  }

  /** The same vertices under a geometry of our own, to carry per-wreck data. */
  function lend(geo) {
    const g = new THREE.BufferGeometry();
    for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    if (geo.index) g.setIndex(geo.index);
    g.setDrawRange(geo.drawRange.start, geo.drawRange.count);
    return g;
  }

  // ---------- the hull ----------
  // aW: heat left, this wreck's own pattern, how far the burn has spread, how far the hull has buckled.
  // aH: the main breach and its radius. aG: a second breach. aK: side and end that caved in, hull height and length.
  const BEND = `
    vec3 bendHull(vec3 p){
      float k = aW.w, H = aK.z, L = aK.w;
      if (k <= 0.0 || H <= 0.0) return p;
      float up = smoothstep(0.25 * H, H, p.y);
      float cave = smoothstep(-0.05, 0.42, p.z * aK.y / L) * smoothstep(-1.6, 1.2, p.x * aK.x);
      vec2 o = p.xz - aH.xz;
      float r = length(o) / max(aH.w, 0.1);
      float near = 1.0 - smoothstep(0.6, 2.6, r);
      vec3 q = p;
      // The blast bellies the sides out around the breach and drops the deck into it.
      q.xz += o / max(length(o), 0.2) * near * 0.16 * aH.w * smoothstep(0.2 * H, 0.7 * H, p.y);
      q.y -= up * (near * 0.13 * H + (0.5 + 0.5 * sin(p.z * 1.1 + p.x * 1.7 + aW.y * 9.0)) * 0.07 * H);
      q.y *= 1.0 - 0.42 * cave;
      q.x *= 1.0 - 0.14 * cave;
      q.z -= aK.y * cave * 0.05 * L;
      return mix(p, q, k);
    }`;

  const CHAR = `
    vec3 wGlow = vec3(0.0);
    float wIn = 0.0;
    {
      float heat = vA.x, burn = vA.z, open = smoothstep(0.0, 0.5, vA.w);
      vec3 q = vP + vA.y * 23.0;
      float px = length(fwidth(vP));
      float fineK = 1.0 - smoothstep(0.03, 0.12, px);
      float b1 = kn(q * 0.8) * 0.65 + kn(q * 2.1 + 3.0) * 0.35;
      float b2 = kn(q * 4.5 + 11.0);
      float rag = (b1 - 0.5) * 0.7 + (b2 - 0.5) * 0.45 * mix(0.4, 1.0, fineK);
      vec3 S = vec3(1.2, 0.7, 0.85);
      vec3 oa = (vP - vH.xyz) * S / max(vH.w, 0.01), og = (vP - vG.xyz) * vec3(1.0, 0.9, 1.0) / max(vG.w, 0.01);
      float da = vH.w > 0.0 ? length(oa) : 9.0, dg = vG.w > 0.0 ? length(og) : 9.0;
      bool first = da < dg;
      float d0 = min(da, dg);
      vec3 o = first ? oa : og;
      // Torn along a few long splits rather than a round edge.
      float ang = atan(o.z, o.x + 1e-4);
      // Plate tears in straight runs between corners.
      float sec = (ang / 6.2832 + 0.5) * 9.0 + vA.y * 9.0, si = floor(sec), sf = fract(sec);
      float j0 = kh(vec3(mod(si, 9.0), vA.y * 31.0, 1.7)), j1 = kh(vec3(mod(si + 1.0, 9.0), vA.y * 31.0, 1.7));
      float tear = (mix(j0, j1, sf) - 0.5) * 0.55 + 0.06 * sin(ang * 3.0 + vA.y * 20.0);
      float d = d0 + rag * 0.35 + tear;
      float aa = clamp(fwidth(d0), 0.02, 0.3);
      float hole = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, d)) * open;
      float lip = (1.0 - smoothstep(1.0, 1.22 + aa, d)) * open * (1.0 - hole);
      float soot = 1.0 - smoothstep(0.9, 3.4, d0 + (b1 - 0.5) * 1.6);

      // The burn creeps out from the breaches and over the deck first.
      float lum = dot(col, vec3(0.333));
      float field = burn * 1.75 - 0.15 + soot * 0.75 + up * 0.12 + (b1 - 0.5) * 0.9 + (b2 - 0.5) * 0.3 + det2.r * 0.6 - smoothstep(2.5, 5.5, d0) * 0.45;
      float charred = smoothstep(0.45, 0.55 + aa, field);
      float singe = smoothstep(0.2, 0.5, field) * (1.0 - charred);

      float scale = kn(q * 1.5 + 5.0);
      vec3 oxide = mix(vec3(0.07, 0.058, 0.05), vec3(0.15, 0.085, 0.052), smoothstep(0.38, 0.72, b1 * 0.7 + scale * 0.3 + det2.r * 0.8 + burn * 0.05));
      vec3 ch = mix(oxide, vec3(0.16, 0.15, 0.14), smoothstep(0.55, 0.78, scale + det.r * 0.5) * 0.55 * (0.3 + 0.7 * up));
      ch = mix(ch, vec3(0.035, 0.031, 0.029), clamp(soot * 0.8 + smoothstep(0.62, 0.8, 1.0 - b1) * 0.45, 0.0, 1.0));
      ch *= (1.0 + det.r * 1.5 + det2.r * 0.8) * mix(0.6, 1.0, kO);
      if (kind > 2.5 && kind < 3.5) ch *= 0.7;
      if (kind > 3.5 && kind < 6.5) ch = vec3(0.025, 0.022, 0.02);
      // Sand settles on the deck as the wreck cools.
      ch = mix(ch, vec3(0.3, 0.22, 0.14), up * smoothstep(0.6, 0.85, b2 * 0.5 + scale * 0.5) * 0.35 * (1.0 - heat) * (1.0 - soot));
      col = mix(col, col * vec3(0.55, 0.42, 0.32), singe * 0.8);
      col = mix(col, ch, charred);
      kR = mix(kR, 0.88, charred); kM = mix(kM, 0.08, charred);
      // Bare, burred steel along the torn edge.
      col = mix(col, vec3(0.16, 0.12, 0.09) * (1.0 + det.r), lip * 0.55);

      if (hole > 0.0) {
        // Look down into the hull onto one floor, so that every face the breach cuts shows the same inside.
        vec3 E = normalize(vEyeL);
        vec4 hc = first ? vH : vG;
        float R = hc.w;
        vec2 par = -E.xz / max(E.y, 0.45);
        vec2 c0 = hc.xz;
        vec2 fl = vP.xz + par * clamp(vP.y - (hc.y - R * 0.55), 0.0, R);
        vec2 mid = vP.xz + par * clamp(vP.y - (hc.y - R * 0.25), 0.0, R * 0.6);
        float wall = smoothstep(0.8, 1.3, length((fl - c0) * (first ? S.xz : vec2(1.0))) / R);
        // A couple of bent frame members left across the opening.
        vec2 mq = (mid - c0) / R;
        float bendK = (kn(vec3(mq * 1.5, vA.y * 9.0)) - 0.5) * 0.5, fw = 0.05 + px / R;
        float rib = (1.0 - smoothstep(0.04, 0.04 + fw, abs(mq.y - 0.3 + mq.x * 0.35 + bendK))) * smoothstep(-0.7, -0.3, mq.x);
        float beam = (1.0 - smoothstep(0.04, 0.04 + fw, abs(mq.x + 0.35 - mq.y * 0.25 - bendK))) * smoothstep(0.6, 0.2, mq.y);
        float frame = max(rib, beam) * (first ? 1.0 : 0.0);
        float bed = kn(vec3(fl * 2.6, vA.y * 17.0)) * 0.65 + kn(vec3(fl * 6.0, 3.0)) * 0.35;
        vec3 inside = mix(vec3(0.01, 0.009, 0.008), vec3(0.04, 0.03, 0.024), smoothstep(0.4, 0.8, bed));
        inside = mix(inside, vec3(0.045, 0.035, 0.03), wall * 0.6);
        inside = mix(inside, vec3(0.06, 0.05, 0.042), frame);
        col = mix(col, inside, hole);
        wIn = hole;
        if (heat > 0.01) {
          // Firelight fills the hull from a seat of flame low inside; as it dies only embers are left.
          float flick = kn(vec3(fl * 1.8, wT * 0.6 + vA.y * 9.0));
          float seat = length((fl - c0) / R - vec2(vA.y - 0.5, 0.2 - vA.y * 0.4) * 0.6);
          float core = 1.0 - smoothstep(0.0, 1.1, seat + (flick - 0.5) * 0.8);
          float coal = smoothstep(0.62 - heat * 0.15, 0.85 - heat * 0.1, bed + core * 0.2);
          float g = clamp(core * smoothstep(0.1, 0.7, heat) * (0.35 + 0.65 * bed) + coal * 0.55 * (0.5 + 0.5 * flick), 0.0, 1.0) * (first ? 1.0 : 0.6);
          wGlow = mix(vec3(0.7, 0.1, 0.015), vec3(2.0, 0.6, 0.1), g * g) * g * hole * min(1.0, heat * 1.5) * (1.0 - frame * 0.8) * (1.0 - wall * 0.5);
          wGlow += vec3(0.4, 0.1, 0.02) * lip * heat * 0.4;
        }
      }
      kR = mix(kR, 1.0, hole); kM *= 1.0 - hole; kO *= 1.0 - hole * 0.6; kN *= 1.0 - hole; dusty *= 1.0 - hole;
    }`;

  const VARY = 'varying vec4 vA; varying vec4 vH; varying vec4 vG; varying vec3 vEyeL;';
  const ATTR = 'attribute vec4 aW; attribute vec4 aH; attribute vec4 aG; attribute vec4 aK;';

  /** The camouflage of a live batch, read back from its material. */
  function camoOf(live) {
    try {
      const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      live.onBeforeCompile(sh, null);
      const U = sh.uniforms;
      if (U.camoK && U.camoK.value > 0) return [U.camoA.value.clone(), U.camoB.value.clone(), U.camoK.value, U.camoLine.value];
    } catch (e) { /* plain paint will do */ }
    return null;
  }

  function hullMaterial(live) {
    const m = D.FPArmor.material({ camo: live ? camoOf(live) : null });
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.uniforms.wT = kit.clock;
      sh.uniforms.wFill = kit.fill;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + ATTR + VARY + BEND)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed = bendHull(transformed);
          vA = aW; vH = aH; vG = aG;
          
          vEyeL = (cameraPosition - instanceMatrix[3].xyz) * mat3(instanceMatrix);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + VARY + 'uniform float wT; uniform float wFill;')
        .replace(/if \(burnt > 0\.5\) \{[\s\S]*?kR = 0\.85; kM = 0\.15;\s*\}/, CHAR)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += wGlow;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.indirectDiffuse *= wFill;
          reflectedLight.indirectDiffuse += diffuseColor.rgb * 0.12 * (1.0 - wIn);
          reflectedLight.indirectSpecular *= 1.0 - wIn;`);
      if (D.AirForm) D.AirForm.wreck(sh, live);
    };
    m.customProgramCacheKey = () => 'air-hulk';
    return D.AirPaint ? D.AirPaint.hulk(m) : m;
  }

  function depthMaterial() {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + ATTR + BEND)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = bendHull(transformed);');
    };
    m.customProgramCacheKey = () => 'air-hulk-depth';
    return m;
  }

  /** Height of the deck over a coarse grid, in the model's meters. */
  function survey(geo, L, half) {
    const NX = 10, NZ = 20, x0 = -half, z0 = -L / 2, sx = (2 * half) / NX, sz = L / NZ;
    const top = new Float32Array(NX * NZ);
    const P = geo.attributes.position.array, I = geo.index ? geo.index.array : null, n = I ? I.length : P.length / 3;
    for (let i = 0; i < n; i += 3) {
      const a = (I ? I[i] : i) * 3, b = (I ? I[i + 1] : i + 1) * 3, c = (I ? I[i + 2] : i + 2) * 3;
      const ax = P[a], az = P[a + 2], bx = P[b] - ax, bz = P[b + 2] - az, cx = P[c] - ax, cz = P[c + 2] - az;
      const d = bx * cz - cx * bz;
      if (Math.abs(d) < 1e-5) continue;
      const i0 = Math.max(0, Math.floor((ax + Math.min(0, bx, cx) - x0) / sx)), i1 = Math.min(NX - 1, Math.floor((ax + Math.max(0, bx, cx) - x0) / sx));
      const j0 = Math.max(0, Math.floor((az + Math.min(0, bz, cz) - z0) / sz)), j1 = Math.min(NZ - 1, Math.floor((az + Math.max(0, bz, cz) - z0) / sz));
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
        const px = x0 + (k + 0.5) * sx - ax, pz = z0 + (j + 0.5) * sz - az;
        const u = (px * cz - cx * pz) / d, v = (bx * pz - px * bz) / d;
        if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
        const y = P[a + 1] + u * (P[b + 1] - P[a + 1]) + v * (P[c + 1] - P[a + 1]);
        if (y > top[j * NX + k]) top[j * NX + k] = y;
      }
    }
    return (x, z, fall) => {
      const k = Math.max(0, Math.min(NX - 1, Math.floor((x - x0) / sx))), j = Math.max(0, Math.min(NZ - 1, Math.floor((z - z0) / sz)));
      let y = top[j * NX + k];
      if (y < 0.3) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) y = Math.max(y, top[Math.max(0, Math.min(NZ - 1, j + dj)) * NX + Math.max(0, Math.min(NX - 1, k + dk))]);
      return y > 0.3 ? y : fall;
    };
  }

  const HULL = ['aW', 'aH', 'aG', 'aK'];
  function hullBatches(parts, mat, cap) {
    return parts.map((p, i) => {
      const g = lend(p.geo); g.deleteAttribute('aPaint');
      const b = batch(g, mat, cap, true, D.AirPaint ? D.AirPaint.HULL(HULL) : HULL), cut = p.geo.userData && p.geo.userData.split;
      if (!i) b.m.customDepthMaterial = kit.depth;
      // The light tail of a detailed model casts its shadow.
      if (cut) { b.m.onBeforeShadow = () => g.setDrawRange(cut[0], cut[1]); b.m.onAfterShadow = () => g.setDrawRange(0, cut[0]); }
      return b;
    });
  }

  function kindOf(K) {
    let B = kit.kinds.get(K);
    if (B) return B;
    if (K.airTank) { B = D.AirTanks.derive(K, kindOf(K.airTank), hullBatches, 24); kit.kinds.set(K, B); return B; }
    const I = K.info, L = I.len, H = I.height, half = I.half || 1.5;
    const live = K.parts[0].batch && K.parts[0].batch.mesh && K.parts[0].batch.mesh.material;
    const mat = hullMaterial(live);
    const parts = hullBatches(K.parts, mat, 24);
    const tur = K.parts[1] ? K.tree.children[K.parts[1].path[0]].position.clone() : null;
    let th = 1;
    if (tur) { const g = K.parts[1].geo; if (!g.boundingBox) g.computeBoundingBox(); th = Math.max(0.4, g.boundingBox.max.y); }
    B = { parts, near: null, mat, tur, th, L, H, half, deck: survey(K.parts[0].geo, L, half) };
    kit.kinds.set(K, B);
    return B;
  }

  // ---------- loose wreckage ----------
  /** Collects flat-shaded faces with a color each. */
  function smith() {
    const pos = [], col = [];
    const tri = (a, b, c, k) => { pos.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) col.push(...k); };
    const quad = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); };
    /** A slab between four top corners, `t` thick. */
    const slab = (q, t, k, e) => {
      const lo = q.map((p) => [p[0], p[1] - t, p[2]]);
      quad(q[0], q[3], q[2], q[1], k);
      quad(lo[0], lo[1], lo[2], lo[3], e || k);
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(q[i], q[j], lo[j], lo[i], e || k); }
    };
    const done = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.computeVertexNormals();
      return g;
    };
    return { tri, quad, slab, done };
  }
  const tone = (c, k) => c.map((v) => v * k);
  const IRON = [0.07, 0.058, 0.05], RUST = [0.14, 0.075, 0.042], SOOT = [0.035, 0.031, 0.029], EDGE = [0.12, 0.1, 0.085];

  /** A run of shed track, 0.6 wide and 4 long, paying out toward +z and curling toward +x. */
  function trackGeo() {
    const S = smith(), N = 14;
    const at = (t) => [t * t * 1.3, t * 4, 0.05 + 0.5 * Math.pow(sat(1 - t * 5), 2) + 0.12 * Math.exp(-(((t - 0.62) / 0.08) ** 2))];
    for (let i = 0; i < N; i++) {
      const a = at(i / N), b = at((i + 1) / N), dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz), nx = (dz / l) * 0.3, nz = (-dx / l) * 0.3;
      const k = 0.8 + hash(i, 5) * 0.4;
      const c = (p, s, f, lift) => [mix(a[0], b[0], f) + nx * s, mix(a[2], b[2], f) + 0.06 + lift, mix(a[1], b[1], f) + nz * s];
      S.slab([c(0, -1, 0, 0), c(0, 1, 0, 0), c(0, 1, 1, 0), c(0, -1, 1, 0)], 0.08, tone(i % 3 ? IRON : RUST, k * 0.8), SOOT);
      S.slab([c(0, -1, 0.3, 0.05), c(0, 1, 0.3, 0.05), c(0, 1, 0.6, 0.05), c(0, -1, 0.6, 0.05)], 0.05, tone(EDGE, k * 0.6), SOOT);
    }
    return S.done();
  }

  /** A torn plate about a meter across, creased over its middle. Hinged at x = 0 and reaching to x = 1. */
  function plateGeo() {
    const S = smith();
    const rows = [[0, -0.45, 0.45, 0], [0.4, -0.5, 0.4, 0.1], [0.75, -0.4, 0.42, 0.08], [1, -0.3, 0.05, 0.02]];
    for (let i = 0; i < 3; i++) {
      const [x0, a0, b0, y0] = rows[i], [x1, a1, b1, y1] = rows[i + 1];
      const m0 = (a0 + b0) / 2 + 0.08, m1 = (a1 + b1) / 2 + 0.05;
      const k = i === 0 ? SOOT : i === 1 ? IRON : tone(RUST, 0.75);
      S.slab([[x0, y0, a0], [x1, y1, a1], [x1, y1 + 0.06, m1], [x0, y0 + 0.04, m0]], 0.06, tone(k, 1.1), EDGE);
      S.slab([[x0, y0 + 0.04, m0], [x1, y1 + 0.06, m1], [x1, y1 - 0.04, b1], [x0, y0, b0]], 0.06, tone(k, 0.9), EDGE);
    }
    return S.done();
  }

  /** A section of deck blown off whole: a broad buckled plate with a stiffener and a sprung hatch. */
  function chunkGeo() {
    const S = smith(), N = 4;
    const at = (i, j) => {
      const u = i / N - 0.5, v = j / N - 0.5, edge = i === 0 || j === 0 || i === N || j === N ? 1 : 0;
      const x = u * 1.5 * (1 - 0.18 * v) + (hash(i * 7 + j, 3) - 0.5) * 0.16 * edge, z = v * 1.1 + (hash(i * 7 + j, 4) - 0.5) * 0.16 * edge;
      return [x, 0.08 + 0.28 * Math.max(0, 0.5 - Math.abs(u * 1.6 + v * 0.8)) + 0.22 * Math.max(0, u + v - 0.4), z];
    };
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if ((i === 0 && j === 0) || (i === N - 1 && j === N - 1)) continue;
      const k = tone(IRON, 0.65 + i * 0.12);
      S.slab([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], 0.07, k, tone(EDGE, 0.7));
    }
    S.slab([[-0.6, 0.3, -0.05], [0.6, 0.26, 0.05], [0.6, 0.26, 0.15], [-0.6, 0.3, 0.05]], 0.12, IRON, SOOT);
    S.slab([[0.05, 0.22, -0.4], [0.5, 0.2, -0.4], [0.52, 0.5, -0.12], [0.08, 0.55, -0.1]], 0.05, tone(RUST, 0.8), tone(EDGE, 0.7));
    return S.done();
  }

  function scrapMaterial() {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.1, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.wFill = kit.fill;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aS; varying vec3 vL;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= aS.rgb; vL = position + aS.w * 13.0;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vL; uniform float wFill;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float mottle = sin(vL.x * 7.0 + sin(vL.z * 5.0) * 2.0) * sin(vL.z * 9.0 + vL.y * 6.0);
          diffuseColor.rgb *= 1.0 + 0.3 * mottle;`)
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * wFill + diffuseColor.rgb * 0.12;');
    };
    m.customProgramCacheKey = () => 'air-scrap';
    return m;
  }

  // ---------- scorched ground ----------
  /** Two burn marks side by side: soot, churned earth, and the slope of that earth. */
  let marking = null, marked = null;
  /** Carry the burn marks on for about `ms`. True once they are done. */
  function markOn(ms) {
    if (marked) return true;
    if (!marking) marking = markPixels();
    const t0 = performance.now();
    for (;;) {
      let s;
      try { s = marking.next(); } catch (e) { marking = null; throw e; }
      if (s.done) { marked = s.value; marking = null; return true; }
      if (performance.now() - t0 > ms) return false;
    }
  }
  function bakeMarks() {
    markOn(Infinity);
    const out = marked, S = 256, W = S * 2;
    marked = null;
    const t = new THREE.DataTexture(out, W, S);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }
  function* markPixels() {
    const S = 256, W = S * 2, out = new Uint8Array(W * S * 4);
    let s = 913;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const lat = new Float32Array(4096).map(() => r());
    const N = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = ix & 63, b = (ix + 1) & 63, c = (iy & 63) << 6, d = ((iy + 1) & 63) << 6;
      return mix(mix(lat[c + a], lat[c + b], u), mix(lat[d + a], lat[d + b], u), v);
    };
    const F = (x, y) => N(x, y) * 0.55 + N(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + N(x * 4.3 + 1, y * 4.3 + 9) * 0.15;
    const H = new Float32Array(S * S);
    for (let k = 0; k < 2; k++) {
      const o = k * 23 + 5;
      const rows = (j0, j1) => { for (let j = j0; j < j1; j++) for (let i = 0; i < S; i++) {
        const u = ((i + 0.5) / S) * 2 - 1, v = ((j + 0.5) / S) * 2 - 1, d = Math.hypot(u, v) + 1e-5, ca = u / d, sa = v / d;
        const n1 = F(u * 2.5 + o, v * 2.5 + o) - 0.5, n2 = F(u * 7 + o, v * 7 + 30) - 0.5, n3 = N(u * 26 + o, v * 26) - 0.5;
        // Streaks of burnt fuel and blast thrown outward, heavier to one side.
        const ray = N(ca * 3 + d * 0.8 + o, sa * 3 + 11) * 0.6 + N(ca * 8 + d * 1.5 + o, sa * 8 + 40) * 0.4 - 0.5;
        const side = 1 + 0.22 * ca;
        const e = d / side + n1 * 0.4 + ray * 0.45 * sm(0.2, 0.6, d) + n2 * 0.18;
        const edge = sm(0.98, 0.8, d);
        const soot = sat(sm(0.8, 0.28, e) * (0.85 + n2 * 0.7 + n3 * 0.15) + sm(0.95, 0.5, e) * sat(ray * 3) * 0.35) * edge;
        const earth = sm(0.92, 0.55, d / side + n1 * 0.35 + n2 * 0.2 + ray * 0.2) * edge;
        H[j * S + i] = (N(u * 5 + o, v * 5 + 30) - 0.5 + n1 * 1.2 + ray * 0.8) * earth;
        const q = (j * W + k * S + i) * 4;
        out[q] = soot * 255; out[q + 1] = earth * 255;
      } };
      for (let j = 0; j < S; j += 16) { rows(j, j + 16); yield; }
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const at = (a, b) => H[Math.max(0, Math.min(S - 1, b)) * S + Math.max(0, Math.min(S - 1, a))];
        const q = (j * W + k * S + i) * 4;
        out[q + 2] = 128 + Math.max(-127, Math.min(127, (at(i + 1, j) - at(i - 1, j)) * 700));
        out[q + 3] = 128 + Math.max(-127, Math.min(127, (at(i, j + 1) - at(i, j - 1)) * 700));
      }
      yield;
    }
    return out;
  }

  const blend2x = () => ({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });

  function makeMarks() {
    const pos = new Float32Array(MARKS * MV * 3), uv = new Float32Array(MARKS * MV * 4), idx = [];
    for (let n = 0; n < MARKS; n++) for (let j = 0; j < MG; j++) for (let i = 0; i < MG; i++) {
      const o = n * MV + j * (MG + 1) + i;
      idx.push(o, o + MG + 1, o + 1, o + 1, o + MG + 1, o + MG + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('mk', new THREE.BufferAttribute(uv, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    // Per mark: strength, turn (cos, sin), slot of the atlas. `over` holds up to two newer marks lying across it.
    const state = [], over = [];
    for (let i = 0; i < MARKS; i++) { state.push(new THREE.Vector4(0, 1, 0, 0)); over.push(new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)); }
    const U = Object.assign({ tMark: { value: bakeMarks() }, mS: { value: state }, mO: { value: over } }, kit.light);
    const mat = new THREE.ShaderMaterial(Object.assign(blend2x(), {
      uniforms: U,
      vertexShader: `attribute vec4 mk; uniform vec4 mS[${MARKS}]; uniform float fogDen;
        varying vec4 vK; varying vec4 vS; varying vec3 vW;
        void main(){
          vec4 s = mS[int(mk.z + 0.5)];
          vec4 mv = modelViewMatrix * vec4(position, 1.0); float d = max(-mv.z, 0.0);
          vK = mk; vS = vec4(s.x * (1.0 - smoothstep(380.0, 600.0, d)) * exp(-fogDen * fogDen * d * d), s.yzw); vW = position;
          vec3 to = cameraPosition - position; float l = max(length(to), 1e-3);
          float pull = min(min(0.12 / max(to.y / l, 0.05), 1.5), l * 0.5);
          gl_Position = s.x > 0.003 ? projectionMatrix * viewMatrix * vec4(position + to / l * pull, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `uniform sampler2D tMark; uniform vec4 mO[${MARKS * 2}]; uniform vec3 sunDir; uniform float sunK;
        varying vec4 vK; varying vec4 vS; varying vec3 vW;
        void main(){
          vec2 q = vK.xy;
          vec2 gx = dFdx(q) * vec2(0.25, 0.5), gy = dFdy(q) * vec2(0.25, 0.5);
          if (dot(q, q) > 0.97) discard;
          vec4 m = textureGrad(tMark, (clamp(q, -0.99, 0.99) * 0.5 + 0.5 + vec2(floor(vS.w + 0.5), 0.0)) * vec2(0.5, 1.0), gx, gy);
          int i = int(vK.z + 0.5) * 2;
          float keep = 1.0;
          for (int k = 0; k < 2; k++) { vec4 o = mO[i + k]; if (o.z > 0.0) keep *= 1.0 - o.w * (1.0 - smoothstep(0.35, 0.85, length(vW.xz - o.xy) / o.z)); }
          float w = vS.x * keep;
          if (w * (m.r + m.g) < 0.004) discard;
          float clear = smoothstep(0.35, 1.0, sunK);
          vec2 g = (m.ba - 0.502) * 2.0;
          vec2 gw = vec2(g.x * vS.y - g.y * vS.z, g.x * vS.z + g.y * vS.y);
          float rel = -dot(gw, normalize(sunDir.xz + 1e-4)) * mix(0.12, 0.25, clear);
          vec3 c = vec3(1.0) * (1.0 + rel * m.g);
          c *= mix(vec3(1.0), vec3(0.86, 0.82, 0.79), m.g);
          c *= mix(vec3(1.0), vec3(0.3, 0.28, 0.28), m.r * 0.9);
          gl_FragColor = vec4(clamp(mix(vec3(1.0), c, w), 0.3, 1.4) * 0.5, 1.0);
        }`,
    }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'air-scorch';
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.visible = false;
    root.add(mesh);
    return { mesh, geo, pos, uv, state, over, list: new Array(MARKS).fill(null), next: 0, used: 0 };
  }

  function addMark(x, z, r) {
    const M = kit.marks;
    // Reuse a free slot, or the oldest.
    let n = M.list.findIndex((m) => !m);
    if (n < 0) { n = 0; for (let i = 1; i < MARKS; i++) if (M.list[i].t < M.list[n].t) n = i; }
    const a = rnd() * TAU, c = Math.cos(a), s = Math.sin(a), cell = rnd() < 0.5 ? 0 : 1;
    for (let j = 0, v = n * MV; j <= MG; j++) for (let i = 0; i <= MG; i++, v++) {
      const u = (i / MG) * 2 - 1, w = (j / MG) * 2 - 1, px = x + (u * c - w * s) * r, pz = z + (u * s + w * c) * r;
      M.pos[v * 3] = px; M.pos[v * 3 + 1] = C.ground(px, pz) + 0.02; M.pos[v * 3 + 2] = pz;
      M.uv[v * 4] = u; M.uv[v * 4 + 1] = w; M.uv[v * 4 + 2] = n; M.uv[v * 4 + 3] = 0;
    }
    for (const k of ['position', 'mk']) { const A = M.geo.attributes[k]; A.addUpdateRange(n * MV * A.itemSize, MV * A.itemSize); A.needsUpdate = true; }
    const me = { x, z, r, t: C.time, k: 1, gone: false, over: [], n };
    for (const o of M.list) if (o && o.n !== n && Math.hypot(o.x - x, o.z - z) < (o.r + r) * 0.8) {
      o.over.unshift(me);
      if (o.over.length > 2) o.over.length = 2;
    }
    M.list[n] = me;
    // Wear the oldest away before its slot is needed.
    const held = M.list.filter((o) => o && !o.gone);
    if (held.length > MARKS - 6) held.reduce((a, b) => (a.t < b.t ? a : b)).gone = true;
    M.state[n].set(0, c, s, cell);
    M.used = Math.max(M.used, n + 1);
    M.geo.setDrawRange(0, M.used * MG * MG * 6);
    stats.marks++;
    return me;
  }

  const markK = (m) => (m ? sm(0.05, 1.4, C.time - m.t) * (1 - sm(MARK_LIFE * 0.6, MARK_LIFE, C.time - m.t)) * m.k : 0);
  function stepMarks(dt) {
    const M = kit.marks;
    let any = false;
    for (let n = 0; n < M.used; n++) {
      const m = M.list[n];
      if (!m) continue;
      if (m.gone) m.k = Math.max(0, m.k - dt / (m.wiped ? 0.5 : 3));
      if (C.time - m.t > MARK_LIFE || m.k <= 0) { M.list[n] = null; M.state[n].x = 0; m.k = 0; continue; }
      M.state[n].x = markK(m);
      for (let i = 0; i < 2; i++) { const o = m.over[i]; if (o) M.over[n * 2 + i].set(o.x, o.z, o.r, markK(o)); else M.over[n * 2 + i].z = 0; }
      any = true;
    }
    M.mesh.visible = any;
  }

  // ---------- craters ----------
  function swap(src, pairs) {
    for (const [a, b] of pairs) src = src.replace(a, b);
    return src;
  }
  function makeCraters() {
    if (!D.FPCraters) return null;
    const L = kit.light;
    const shared = Object.assign({ overhead: { value: 1 }, shade0: { value: null }, shade1: { value: null }, shadeM0: { value: new THREE.Matrix4() }, shadeM1: { value: new THREE.Matrix4() }, shadeK: { value: new THREE.Vector4() } }, L);
    const pits = (D.AirBlast || D.FPCraters).create(THREE, root, shared);
    if (!pits) return null;
    const mesh = root.getObjectByName('craters');
    mesh.name = 'air-craters';
    const mat = mesh.material;
    mat.vertexShader = swap(mat.vertexShader, [
      ['(overhead > 0.5 ? 1.0 : 1.0 - smoothstep(150.0, 260.0, d))', '(1.0 - smoothstep(380.0, 600.0, d))'],
      ['min(0.07 / max(to.y / l, 0.05), 1.2)', 'min(0.12 / max(to.y / l, 0.05), 1.5)'],
    ]);
    mat.fragmentShader = swap(mat.fragmentShader, [
      ['float par = (1.0 - smoothstep(40.0, 80.0, dist))', 'float par = (1.0 - smoothstep(30.0, 60.0, dist))'],
      ['float nearK = 1.0 - smoothstep(25.0, 55.0, dist);', 'float nearK = 1.0 - smoothstep(20.0, 45.0, dist);'],
      // From the air the bowl must read by its relief and the earth thrown round it.
      ['* mix(0.5, 1.0, fill);', '* mix(0.5, 1.0, fill) * (rock ? 1.0 : 1.15);'],
      ['float rise = clamp(vSun.z / flatL, 0.42, 0.7);', 'float rise = clamp(vSun.z / flatL, 0.4, 0.6);'],
      ['float sky = mix(0.5, 0.38, clear);', 'float sky = mix(0.45, 0.34, clear);'],
      ['mix(1.15 + 0.3 * afar, 0.8 + 0.3 * afar, clear)', 'mix(1.3 + 0.2 * afar, 1.0 + 0.2 * afar, clear)'],
      ['float bared = stony ? 0.0 : (1.0 - smoothstep(0.5, 0.85, length(q0))) * (1.0 - hollow);', 'float bared = 0.0;'],
      ['alb *= 1.0 - thrown * (stony ? 0.04 : 0.0)', 'alb *= mix(vec3(1.0), stony ? vec3(1.12, 1.1, 1.08) : vec3(0.9, 0.87, 0.85), thrown); alb *= 1.0'],
      ['mix(vec3(0.78, 0.74, 0.71), vec3(0.88, 0.84, 0.81), clear)', 'mix(vec3(0.74, 0.7, 0.67), vec3(0.82, 0.78, 0.75), clear)'],
      ['(stony ? 0.58 : mix(0.62, 0.52, clear))', '(stony ? 0.6 : mix(0.66, 0.6, clear))'],
    ]);
    mesh.onBeforeRender = (r) => {
      const sun = C && C.sun, K4 = shared.shadeK.value;
      if (sun && sun.castShadow && sun.shadow.map && r.shadowMap.enabled) {
        shared.shade0.value = sun.shadow.map.texture; shared.shadeM0.value = sun.shadow.matrix; K4.x = 1; K4.z = sun.shadow.bias;
      } else K4.x = 0;
    };
    if (pits.airBlast) pits.airBlast.dress();
    pits.prepare();
    return { pits, mesh, shared, U: mat.uniforms };
  }

  function dig(x, z, r) {
    const P = kit.craters;
    if (!P) return false;
    const cam = C.camera.position;
    if (Math.hypot(x - cam.x, z - cam.z) > REACH) return false;
    if (C.churnAt && Math.abs(C.churnAt(x, z)) > 0.05) return true;
    // Wait for the shapes rather than bake them all in one frame.
    if (!P.U.relief.value) { if (C.wait.length < 24 && !C.wait.some((c) => Math.hypot(c[0] - x, c[1] - z) < r * 0.3)) C.wait.push([x, z, r]); return true; }
    // A shell landing in a fresh crater adds nothing and would only use up the stock.
    for (const c of C.dug) if (C.time - c[3] < 20 && Math.hypot(c[0] - x, c[1] - z) < r * 0.4) return true;
    const under = C.surfaceAt ? C.surfaceAt(x, z) : 'sand';
    own(() => (P.pits.airBlast && P.pits.airBlast.dig(x, z, r, under, C.ground)) || P.pits.add(x, z, r, under === 'bedrock' ? 3 : under === 'pebbles' ? 2 : 0, C.ground));
    C.dug.push([x, z, r, C.time]);
    if (C.dug.length > 48) C.dug.shift();
    stats.craters++;
    return true;
  }

  /** Quicksand fills in craters and wipes out scorch for good. */
  function erase(x, z, r) {
    if (!C || !(r > 1)) return;
    if (kit.craters) kit.craters.pits.erase(x, z, r);
    if (C.dug.length) C.dug = C.dug.filter((c) => Math.hypot(c[0] - x, c[1] - z) > r * 0.75);
    if (C.wait.length) C.wait = C.wait.filter((c) => Math.hypot(c[0] - x, c[1] - z) > r);
    for (const m of kit.marks.list) if (m && !m.wiped && Math.hypot(m.x - x, m.z - z) < r + m.r * 0.3) { m.gone = m.wiped = true; stats.erased++; }
  }

  // ---------- effects ----------
  const isSmudge = (o) => o.isMesh && o.userData.life !== undefined && o.userData.x !== undefined && o.material && o.material.map;
  function hideSmudge(r, scene) {
    if (C && !api.off && scene === C.scene && this.airHid === this.userData.x + this.userData.z * 4096) this.geometry.setDrawRange(0, 0);
  }
  function showSmudge() { this.geometry.setDrawRange(0, Infinity); }
  /** The flat smudges of js/fp/effects.js stay for the inset and are left out of the flight view where ours replace them. */
  function claim(x, z) {
    const list = C.fx.group ? C.fx.group.children : [];
    for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i];
      if (!isSmudge(o) || Math.abs(o.userData.x - x) > 0.01 || Math.abs(o.userData.z - z) > 0.01) continue;
      o.airHid = x + z * 4096;
      if (o.onBeforeRender !== hideSmudge) { o.onBeforeRender = hideSmudge; o.onAfterRender = showSmudge; C.smudges.add(o); }
    }
  }
  function release(x, z) {
    for (const o of C.smudges) if (Math.abs(o.userData.x - x) < 0.01 && Math.abs(o.userData.z - z) < 0.01) o.airHid = null;
  }

  function listen(fx) {
    if (!fx) return;
    const wrap = (name, after) => {
      const f = fx[name];
      if (typeof f !== 'function') return;
      const w = function (...a) {
        const out = f.apply(this, a);
        if (C) try { after(...a); } catch (e) { warn(e); }
        return out;
      };
      C.hooks.push([name, f, w]);
      fx[name] = w;
    };
    wrap('impact', (p, kind, heavy, hit) => {
      if (kind === 'bullet' || hit === 'armor') return;
      const s = kind === 'rocket' ? 0.65 : heavy ? 1.35 : 1.0;
      // Under a heavy barrage only some shells leave a mark, so that the field does not churn over.
      C.spare = Math.min(32, C.spare + (C.time - C.spareAt) * 2.5); C.spareAt = C.time;
      if (kit.craters && C.spare < 1 && Math.hypot(p.x - C.camera.position.x, p.z - C.camera.position.z) < REACH) return claim(p.x, p.z);
      const was = stats.craters + C.wait.length;
      if (dig(p.x, p.z, 4.6 * s)) { if (stats.craters + C.wait.length > was) C.spare--; claim(p.x, p.z); } else release(p.x, p.z);
    });
    wrap('explode', (p, s) => {
      const W = C.fresh.find((w) => Math.hypot(w.x - p.x, w.z - p.z) < 4);
      if (W) return claim(p.x, p.z);
      if (s >= 2.5) return release(p.x, p.z);
      if (dig(p.x, p.z, 5 * Math.min(1.6, s))) claim(p.x, p.z); else release(p.x, p.z);
    });
    wrap('churn', (list) => {
      for (const P of list) erase(P.x, P.z, P.erase != null ? P.erase : P.r * 1.8 * Math.min(1, (P.churn || 0) * 1.5));
    });
  }

  // ---------- one wreck ----------
  /** Where a point in the hull's frame lies on the ground, as height above the hull's own plane. */
  function rest(W, x, z) {
    const c = Math.cos(W.ry), s = Math.sin(W.ry), wx = W.x + (x * c + z * s) * W.s, wz = W.z + (-x * s + z * c) * W.s;
    return ((W.apron || C.ground)(wx, wz) - W.y) / W.s;
  }

  function breakUp(v, K, r) {
    const t0 = performance.now();
    const o = v.obj, B = kindOf(K), I = K.info, { L, H, half } = B;
    const id = v.u ? v.u.id : Math.round(o.position.x * 7 + o.position.z * 13);
    const h = (k) => hash(id, k + 140);
    const side = h(1) < 0.5 ? -1 : 1, end = h(2) < 0.65 ? 1 : -1;
    const W = { B, K, r, id, side, end, x: o.position.x, z: o.position.z, s: o.crowd.s || 1, t: r ? r.age : 0, born: C.time - (r ? r.age : 0),
      y0: r ? r.y : o.position.y, rx: o.rotation.x, ry: o.rotation.y, rz: o.rotation.z, flat: 0, seed: h(3) };
    W.y = W.y0 + v.info.height * 0.12;
    if (v.apron) W.apron = v.apron;
    // The main breach opens over the engine, where the fire comes out.
    const R = Math.max(0.7, Math.min(1.6, Math.min(half, (I.tread || half) + 0.4) * 0.9));
    let hz = L * (0.08 + h(4) * 0.12), hx = side * half * 0.12 * h(5);
    if (B.tur && Math.abs(B.tur.z - hz) < R * 1.3) hz = Math.min(L * 0.33, B.tur.z + R * 1.5);
    W.hole = [hx, B.deck(hx, hz, H * 0.75), hz, R];
    if (B.tur) W.hole2 = [B.tur.x, B.tur.y, B.tur.z, Math.max(0.45, Math.min(1.0, half * 0.5))];
    else { const z = -L * (0.14 + h(6) * 0.1), x = half * 0.4; W.hole2 = [x, B.deck(x, z, H * 0.7) - 0.1, z, h(7) < 0.75 ? R * 0.62 : 0]; }
    W.roll = -side * (0.1 + h(8) * 0.1);
    W.pitch = (h(9) - 0.5) * 0.1 + end * 0.03;
    W.yaw = (h(10) - 0.5) * 0.35;
    W.drop = H * (0.14 + h(11) * 0.07);
    W.kick = 0.35 + h(12) * 0.3;

    const crowd = C.live.size;
    const size = Math.min(1.35, 0.65 + L * 0.08);
    const blow = Math.atan2(end * 0.6, side) + (h(13) - 0.5) * 1.2;
    W.bits = [];
    const n = crowd > 10 ? 2 : crowd > 6 ? 4 : 6;
    for (let i = 0; i < n; i++) {
      const a = i % 4 === 3 ? blow + Math.PI + (h(20 + i) - 0.5) * 2 : blow + (h(20 + i) - 0.5) * 2.4;
      const out = 0.4 + h(30 + i) * h(35 + i) * (i < 2 ? 2.0 : 3.4);
      const x = Math.cos(a) * (half + out), z = Math.sin(a) * (L * 0.45 + out);
      W.bits.push({ x, z, g: rest(W, x, z), s: (i < 2 ? 1.3 + h(40 + i) * 0.5 : 0.55 + h(40 + i) * 0.6) * size, yaw: h(50 + i) * TAU, tip: (h(60 + i) - 0.5) * 0.3, up: 2.5 + h(70 + i) * 3.5, dur: 0.8 + h(80 + i) * 0.7, tint: 0.8 + h(90 + i) * 0.5 });
    }
    // Petals of deck plate folded back round the breach.
    W.petals = [];
    const np = crowd > 10 ? 2 : 3;
    for (let i = 0; i < np; i++) {
      const a = h(14) * TAU + (i / np) * TAU + (h(100 + i) - 0.5) * 0.8;
      const x = hx + (Math.cos(a) * R) / 1.2 * 0.9, z = hz + (Math.sin(a) * R) / 0.85 * 0.9;
      W.petals.push({ x: Math.max(-half * 0.8, Math.min(half * 0.8, x)), z, y: B.deck(x, z, W.hole[1]), a, lift: 0.35 + h(110 + i) * 0.55, s: Math.min(1.1, R * (0.55 + h(120 + i) * 0.3)) });
    }
    // The shed track runs out from one end.
    const tl = L * (0.55 + h(15) * 0.25), tx = side * (I.tread || half * 0.8), tz = end * L * 0.3;
    W.track = { x: tx, z: tz, g: rest(W, tx, tz), g2: rest(W, tx, tz + end * tl), len: tl, w: Math.max(0.5, I.treadW || 0.6) / 0.6 };

    const ox = -side * (half + 1.3 + h(16) * 1.8), oz = (B.tur ? B.tur.z : hz) + (h(17) - 0.5) * L * 0.6;
    if (B.tur) {
      const c = o.children[K.parts[1].path[0]];
      W.tur = { p: c.position.clone(), yaw: c.rotation.y, thrown: h(18) < 0.75, spin: (h(19) - 0.5) * 3 };
      if (W.tur.thrown) Object.assign(W.tur, { x: ox, z: oz, y: rest(W, ox, oz) + B.th * 0.3, rx: 0.3, rz: side * (h(21) < 0.4 ? 2.7 : 1.2), up: 4.5 + h(22) * 2, dur: 1.4 });
      else Object.assign(W.tur, { x: c.position.x - side * 0.4, z: c.position.z + 0.2, y: c.position.y - 0.1, rx: -0.25, rz: side * 0.35, up: 1, dur: 0.8 });
      if (W.tur.thrown && W.tur.rz && Math.abs(W.tur.rz) > 2) W.tur.y += B.th * 0.5;
    } else if (L > 4.5) {
      W.chunk = { x: ox, z: oz, g: rest(W, ox, oz), s: Math.min(1.7, 0.8 + half * 0.35), yaw: h(19) * TAU, up: 3.5 + h(22) * 2, tip: (h(21) - 0.5) * 0.4 };
    }

    // Scorched sand round the hull and a crater blown out beside it.
    const c = Math.cos(W.ry), s = Math.sin(W.ry), world = (x, z) => [W.x + (x * c + z * s) * W.s, W.z + (-x * s + z * c) * W.s];
    if (v.airRoll && D.AirRollout) D.AirRollout.hulk(v.airRoll, W, rest);
    if (!(v.airRoll && v.airRoll.under) && !(C.churnAt && Math.abs(C.churnAt(W.x, W.z)) > 0.05)) {
      const [mx, mz] = world(Math.cos(blow) * 0.8, hz * 0.3 + Math.sin(blow) * 0.8);
      W.mark = addMark(mx, mz, (L * 0.9 + 3) * W.s);
      const [cx, cz] = world(-side * (half + 2.5), -end * (L * 0.5 + 2.5 + h(23) * 2));
      dig(cx, cz, (3 + L * 0.25) * W.s);
    }
    C.live.add(W);
    C.fresh.push(W);
    o.crowd.airHulk = W;
    const ms = performance.now() - t0;
    stats.wrecks++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms);
    return W;
  }

  const find = (v) => { const L = C.remains; for (let i = L.length - 1; i >= 0; i--) if (L[i].v === v) return L[i]; return null; };

  /** Note a living unit, so that wrecks give way beneath it. */
  function alive(v, o, crowd) {
    if (!C || !C.live.size || v.aloft || crowd.dead >= 0) return;
    const A = C.alive[C.aliveN] || (C.alive[C.aliveN] = [0, 0, 0]);
    const man = !crowd.K && D.AirBerth && D.AirBerth.live() ? D.AirBerth.shiftOf(v) : null;
    A[0] = o.position.x + (man ? man.x : 0); A[1] = o.position.z + (man ? man.z : 0); A[2] = crowd.K ? v.info.len * 0.4 : !crowd.K && D.AirBerth && D.AirBerth.live() ? -1.2 : 2.2;
    C.aliveN++;
  }

  function scrap(B, m, tint, k) {
    const i = B.add(m);
    B.set(i, 0, tint, tint * 0.97, tint * 0.94, k);
  }

  const none = () => null;
  const paint = (b, i, k, B) => { if (B.parts[k].A.length > 4 && D.AirPaint) b.set(i, 4, D.AirPaint.row(k), 0, 0, 0); };
  /** Draw a wreck. False leaves it to the plain hull. */
  function draw(v, o, crowd, dt, near, shade) {
    if (!C || api.off || api.broken || !crowd.K) return false;
    let W = crowd.airHulk;
    if (W && W.K !== crowd.K && (W.K.airGather || crowd.K.airGather || W.K.airTank || crowd.K.airTank)) { const B2 = kindOf(crowd.K); W.K = crowd.K; W.B = B2; }
    if (!W) {
      try { W = breakUp(v, crowd.K, find(v)); } catch (e) { warn(e); api.broken = true; return false; }
    }
    dt = Math.max(0, dt || 0);
    const { E, Q, P, S, G, M, T, U } = kit;
    const B = W.B, { H, L } = B, r = W.r, p = o.position;
    W.t = r ? r.age : W.t + dt;
    W.seen = C.frame;
    const t = W.t, gone = sat(r ? r.sink : (W.y0 - p.y) / (v.info.height * 1.2));
    const s = o.scale.x;

    let over = 0;
    const reach = v.info.len * 0.42;
    for (let i = 0; i < C.aliveN; i++) {
      const A = C.alive[i], dx = A[0] - p.x, dz = A[1] - p.z, rr = reach + A[2];
      if (dx > rr || dx < -rr || dz > rr || dz < -rr) continue;
      over = Math.max(over, 1 - sm(rr * 0.5, rr, Math.hypot(dx, dz)));
    }
    W.flat += (over - W.flat) * Math.min(1, dt * 4);
    const low = 1 - W.flat * 0.7;

    const lift = v.shift ? v.shift[1] : 0;
    G.compose(P.set(p.x, W.y + lift, p.z), Q.setFromEuler(E.set(W.rx, W.ry, W.rz)), S.set(s, s, s));
    const sinkBy = gone * H * 1.3;

    // Heave, drop, rock and sag.
    const settle = sm(0.1, 1.3, t), bend = sm(0.02, 0.4, t);
    const hop = t < 0.7 ? Math.sin((t / 0.7) * Math.PI) * W.kick : 0;
    const rock = t > 0.7 && t < 2.5 ? Math.sin((t - 0.7) * 11) * Math.exp(-(t - 0.7) * 3.5) * 0.05 : 0;
    const heat = Math.pow(sat(1 - t / COOL), 1.3) * (1 - gone);
    const burn = 0.12 + 0.88 * Math.pow(sat(t / BURN), 0.6);
    M.compose(P.set(0, hop - W.drop * settle * low - sinkBy, 0),
      Q.setFromEuler(E.set(W.pitch * settle + hop * 0.25 * W.end + rock, W.yaw * settle, W.roll * settle * low - hop * 0.2 * W.side + rock)),
      S.set(1, (1 - 0.08 * settle) * low, 1)).premultiply(G);
    // Close by, the detailed model, within the same budget as living tanks.
    const N = near && D.AirMen && D.AirMen.wantsTank(crowd, p, W.K.near !== undefined) ? near(W.K) : null;
    if (N && !B.near) B.near = B.airNear ? B.airNear(N) : hullBatches(N.parts, B.mat, 12);
    let parts = N ? B.near : B.parts;
    if (D.AirSteady && near && W.K.near) {
      if (!B.near) B.near = B.airNear ? B.airNear(W.K.near) : hullBatches(W.K.near.parts, B.mat, 12);
      parts = D.AirSteady.take(crowd, !!N, dt, () => B.near, () => B.parts) || parts;
    } else if (D.AirSteady && near) D.AirSteady.take(crowd, false, dt, none, none);
    const hb = parts[0], i0 = hb.add(M), a = W.hole, g = W.hole2;
    hb.set(i0, 0, heat, W.seed, burn, bend);
    hb.set(i0, 1, a[0], a[1], a[2], a[3]);
    hb.set(i0, 2, g[0], g[1], g[2], g[3]);
    hb.set(i0, 3, W.side, W.end, H, L); paint(hb, i0, 0, B);
    stats.drawn++;
    const own_ = W.K.shade;
    if (shade && own_) shade(T.makeScale(own_[0], 1, own_[1]).setPosition(0, 0.25 - sinkBy, own_[2]).premultiply(G));

    if (W.tur) {
      const R = W.tur, k = Math.min(1, t / R.dur), e = R.thrown ? k : 1 - (1 - k) * (1 - k), arc = 4 * k * (1 - k) * R.up;
      T.compose(P.set(mix(R.p.x, R.x, e), mix(R.p.y, R.y, e) + arc, mix(R.p.z, R.z, e)), Q.setFromEuler(E.set(R.rx * e + (R.thrown ? arc * 0.3 : 0), R.yaw + R.spin * e, R.rz * e)), S.set(1, 1, 1));
      if (R.thrown) U.makeScale(1, low, 1).setPosition(0, -sinkBy, 0).premultiply(G).multiply(T); else U.multiplyMatrices(M, T);
      const tb = parts[1], i1 = tb.add(U);
      tb.set(i1, 0, 0, W.seed, Math.min(1, burn + 0.1) * (R.thrown ? 0.8 : 1), 1);
      tb.set(i1, 1, 0, -0.5, 0, 0.9 * (R.thrown ? 0.6 : 1));
      tb.set(i1, 2, 0, 0, 0, 0); tb.set(i1, 3, 0, 0, 0, 0); paint(tb, i1, 1, B);
      for (let i = 2; i < parts.length; i++) {
        const b = parts[i], j = b.add(T.multiplyMatrices(M, o.children[W.K.parts[i].path[0]].matrix));
        b.set(j, 0, 0, W.seed, burn, 1); b.set(j, 1, 0, 0, 0, 0.8); b.set(j, 2, 0, 0, 0, 0); b.set(j, 3, 0, 0, 0, 0); paint(b, j, i, B);
      }
    }
    if (gone >= 1) return true;

    const open = sm(0.05, 0.45, t);
    if (open > 0.01) for (const f of W.petals) {
      const q = f.s * open;
      T.compose(P.set(f.x, f.y - H * 0.1 - 0.05, f.z), Q.setFromEuler(E.set(0, -f.a, f.lift * open + (1 - open) * 1.2)), S.set(q, q, q * 1.1));
      scrap(kit.plate, T.premultiply(M), 1.0, f.a);
    }
    const down = gone * 1.5;
    if (W.chunk) {
      const c = W.chunk, k = Math.min(1, t / 1.2), arc = 4 * k * (1 - k) * c.up;
      T.compose(P.set(mix(a[0], c.x, k), mix(a[1], c.g - 0.08, k) + arc - down, mix(a[2], c.z, k)), Q.setFromEuler(E.set(c.tip + (1 - k) * 6, c.yaw + (1 - k) * 3, (1 - k) * 2)), S.set(c.s, c.s * low, c.s));
      scrap(kit.chunk, T.premultiply(G), 1.05, W.seed);
    }
    // The track and plates lie in a level frame, each on the ground under it.
    U.compose(P.set(p.x, W.y + lift, p.z), Q.setFromEuler(E.set(0, W.ry, 0)), S.set(s, s, s));
    const tr = W.track, pay = sm(0.15, 1.1, t);
    if (pay > 0.01) {
      const slope = Math.atan2(tr.g2 - tr.g, tr.len);
      // Curling away from the hull on either hand.
      const flip = W.side * W.end < 0 ? -1 : 1;
      T.compose(P.set(tr.x, tr.g - 0.02 - down, tr.z), Q.setFromEuler(E.set(-slope, W.end > 0 ? 0 : Math.PI, 0)), S.set(tr.w * flip, 1.3, (tr.len / 4) * pay));
      scrap(kit.track, T.premultiply(U), 1.1, W.seed);
    }
    for (const b of W.bits) {
      const k = Math.min(1, t / b.dur), bounce = t > b.dur && t < b.dur + 0.3 ? Math.sin(((t - b.dur) / 0.3) * Math.PI) * 0.25 : 0;
      T.compose(P.set(mix(a[0], b.x, k), mix(a[1], b.g + 0.04, k) + 4 * k * (1 - k) * b.up + bounce - down, mix(a[2], b.z, k)),
        Q.setFromEuler(E.set(b.tip + (1 - k) * 7, b.yaw, (1 - k) * 4)), S.set(b.s, b.s, b.s));
      scrap(kit.plate, T.premultiply(U), b.tint, b.yaw);
    }
    return true;
  }

  // ---------- setting up ----------
  let warned = false;
  function warn(e) { if (!warned) { warned = true; console.warn('air wreckage skipped', e); } }

  function build() {
    root = new THREE.Group();
    root.name = 'air-field';
    kit = {
      kinds: new Map(), clock: { value: 0 }, fill: { value: 1.3 },
      light: { sunK: { value: 1 }, fogDen: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) } },
      E: new THREE.Euler(0, 0, 0, 'YXZ'), Q: new THREE.Quaternion(), P: new THREE.Vector3(), S: new THREE.Vector3(),
      G: new THREE.Matrix4(), M: new THREE.Matrix4(), T: new THREE.Matrix4(), U: new THREE.Matrix4(),
    };
    kit.depth = depthMaterial();
    const sm_ = scrapMaterial();
    kit.track = batch(trackGeo(), sm_, 48, false, ['aS']);
    kit.track.m.receiveShadow = true;
    kit.plate = batch(plateGeo(), sm_, 400, true, ['aS']);
    kit.chunk = batch(chunkGeo(), sm_, 48, true, ['aS']);
    kit.marks = makeMarks();
    kit.craters = makeCraters();

    // Stand-ins drawn once with nothing to show, so that the first kill compiles no shader.
    const g = new THREE.BufferGeometry();
    for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['surf', 4], ['occ', 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(new Float32Array(n * 3), n));
    const probe = batch(g, hullMaterial(null), 1, true, D.AirPaint ? D.AirPaint.HULL(HULL) : HULL);
    probe.m.customDepthMaterial = kit.depth;
    const scrapProbe = batch(g, sm_, 1, true, ['aS']);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    kit.probes = [probe, scrapProbe].map((b) => { b.m.setMatrixAt(0, zero); b.m.count = 1; return b.m; });
    for (const src of [kit.marks.mesh, kit.craters && kit.craters.mesh]) {
      if (!src) continue;
      const pg = new THREE.BufferGeometry();
      for (const k in src.geometry.attributes) { const n = src.geometry.attributes[k].itemSize; pg.setAttribute(k, new THREE.Float32BufferAttribute(new Float32Array(n * 3), n)); }
      const m = new THREE.Mesh(pg, src.material);
      m.frustumCulled = false;
      root.add(m);
      kit.probes.push(m);
    }
    for (const m of kit.probes) m.onAfterRender = (r, sc) => { if (!(D.FPPrelink && D.FPPrelink.walking) && !sc.overrideMaterial) m.visible = false; };
  }

  /** Get the shapes of one more kind of vehicle ready ahead of its first loss. */
  function prepare() {
    if (!C.units) return;
    for (const v of C.units.values()) {
      let K = v.obj && v.obj.crowd && v.obj.crowd.K;
      if (K && D.AirGather) K = D.AirGather.ready(K, true) || K;
      if (K && !kit.kinds.has(K)) { kindOf(K); return; }
    }
  }

  const api = {
    stats, off: false, broken: false, draw, alive, erase, dig: (x, z, r) => !!C && dig(x, z, r),
    /** ctx: { game, scene, camera, terrain, fx, sun, dir, remains, units }. */
    enter(three, ctx) {
      THREE = three;
      if (C) api.leave();
      try {
        if (!kit) build();
        const G = ctx.terrain;
        C = Object.assign({ ground: G.heightAt, surfaceAt: G.surfaceAt, churnAt: G.churnAt, remains: [], time: 0, frame: 0, live: new Set(), fresh: [], alive: [], aliveN: 0, dug: [], wait: [], spare: 32, spareAt: 0, hooks: [], smudges: new Set() }, ctx);
        api.broken = false;
        if (kit.craters && kit.craters.pits.airBlast) kit.craters.pits.airBlast.enter(C);
        for (const m of kit.probes) m.visible = true;
        root.visible = !api.off;
        C.scene.add(root);
        listen(C.fx);
      } catch (e) { warn(e); api.leave(); }
    },
    update(dt) {
      if (!C) return;
      dt = Math.max(0, dt || 0);
      C.time += dt; C.frame++;
      kit.clock.value = (kit.clock.value + dt) % 1000;
      const L = kit.light;
      if (C.dir) L.sunDir.value.copy(C.dir);
      if (C.sun) {
        const c = C.sun.color, grey = sm(0.5, 1.0, c.b / Math.max(c.r, 0.01));
        L.sunK.value = Math.min(1, C.sun.intensity / 3.4) * (1 - 0.5 * grey);
        kit.fill.value = 1.25 + 0.6 * grey;
      }
      if (C.scene.fog) L.fogDen.value = C.scene.fog.density || 0;
      for (const b of kit.kinds.values()) { for (const p of b.parts) p.end(); if (b.near) for (const p of b.near) p.end(); }
      kit.track.end(); kit.plate.end(); kit.chunk.end();
      stats.shown = stats.drawn; stats.drawn = 0;
      C.aliveN = 0;
      if (C.fresh.length) C.fresh = C.fresh.filter((w) => C.time - w.born < 1);
      if (C.frame % 30 === 0) for (const w of C.live) if (w.r ? !C.remains.includes(w.r) : C.frame - w.seen > 600) C.live.delete(w);
      if (C.frame % 4 === 0 && !api.broken) try { prepare(); } catch (e) { warn(e); api.broken = true; }
      stepMarks(dt);
      const P = kit.craters;
      if (P) {
        if (C.wait.length && P.U.relief.value) { const w = C.wait; C.wait = []; for (const c of w) dig(c[0], c[1], c[2]); }
        P.pits.update(dt, C.camera.position);
      }
    },
    leave() {
      if (!C) return;
      for (const [name, f, w] of C.hooks) if (C.fx[name] === w) C.fx[name] = f;
      for (const o of C.smudges) { delete o.airHid; delete o.onBeforeRender; delete o.onAfterRender; o.geometry.setDrawRange(0, Infinity); }
      for (const b of kit.kinds.values()) for (const p of b.parts.concat(b.near || [])) { p.n = 0; p.end(); }
      for (const b of [kit.track, kit.plate, kit.chunk]) { b.n = 0; b.end(); }
      const M = kit.marks;
      M.list.fill(null); M.used = 0; M.geo.setDrawRange(0, 0); M.mesh.visible = false;
      for (const s of M.state) s.x = 0;
      if (kit.craters) { kit.craters.pits.clear(); kit.craters.shared.shade0.value = null; if (kit.craters.pits.airBlast) kit.craters.pits.airBlast.leave(); }
      root.removeFromParent();
      C = null;
    },
    /** What lies on the field now. */
    count() {
      if (!C) return { wrecks: 0, marks: 0, craters: 0 };
      return { wrecks: C.live.size, marks: kit.marks.list.filter((m) => m && !m.gone).length, craters: C.dug.length + C.wait.length };
    },
    probe: () => (C && kit ? kit.probes[0] : null),
    /** Bake the burn marks ahead of a flight (js/fp/airahead.js). True once nothing is left to do. */
    prepare: (ms) => !!kit || markOn(ms),
    /** The stand-ins of the first frame of a flight, made ahead of it. */
    probesAhead(three) {
      THREE = THREE || three;
      if (!kit) try { build(); } catch (e) { kit = root = null; throw e; }
      return kit.probes;
    },
    /** For comparison. */
    toggle(on) { api.off = !on; if (root) root.visible = on; },
  };
  D.AirField = api;
})(typeof window !== 'undefined' ? window : globalThis);
