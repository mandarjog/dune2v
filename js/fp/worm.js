/* global Dune2 */
/**
 * Sandworm presentation in the tank view: a whirlpool of quicksand (D.FPQuicksand).
 * The ground is opened over the funnel, a patch of the terrain's own sand sinks into
 * it, and a low veil of dust turns above. A tall mass of dust (D.FPSandspout) warns
 * from afar, and more dust boils up where a hull goes under.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const LOOK = { r: 21, depth: 8, rim: 2.0, wake: 1.2, bank: 1.3 };
  const N = 64; // cells across the patch
  const NV = (N + 1) * (N + 1);
  const EXT = 2.6; // half width of the patch, in radii
  const SKIRT = 3; // outer cells that lie over the ground instead of replacing it
  const Q = () => D.FPQuicksand;

  let shared = null;
  const live = new Set();
  const falls = [];
  const held = new Set();
  let lowered = null; // terrain drawn early while a funnel is open

  /** Exact heights, normals and layers of the rendered ground. */
  function groundReader(terrain) {
    const geo = terrain && terrain.mesh && terrain.mesh.geometry;
    if (!geo || !geo.parameters || !geo.attributes.layers || !geo.attributes.normal) return null;
    const nx = geo.parameters.widthSegments + 1, ny = geo.parameters.heightSegments + 1;
    const cell = geo.parameters.width / (nx - 1);
    const P = geo.attributes.position.array, Nn = geo.attributes.normal.array, L = geo.attributes.layers.array;
    const read = (x, z, o, k) => {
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
    read.hard = (x, z) => {
      const k = (Math.max(0, Math.min(ny - 1, Math.round(z / cell))) * nx + Math.max(0, Math.min(nx - 1, Math.round(x / cell)))) * 4;
      return Math.max(L[k], L[k + 1] * 2);
    };
    return read;
  }

  /** The terrain's own material, so the funnel matches the ground in every mood and weather. */
  function sandMaterial(THREE, ground) {
    const S = Q();
    if (!ground) {
      const T = D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.sand;
      return new THREE.MeshStandardMaterial({ map: (T && T.diff) || null, color: new THREE.Color(0.6, 0.45, 0.3), roughness: 1 });
    }
    const U = { tQS: { value: S.texture(THREE) }, uQA: { value: new THREE.Vector4() }, uQB: { value: new THREE.Vector4() }, uQC: { value: new THREE.Vector4() }, uQD: { value: new THREE.Vector4() }, uQE: { value: new THREE.Vector4() } };
    const m = new THREE.MeshStandardMaterial({ roughness: ground.roughness, metalness: ground.metalness, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    m.userData.U = U;
    m.onBeforeCompile = (sh, r) => {
      ground.onBeforeCompile(sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 qsI; varying vec4 vQI;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvQI = qsI;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec4 uQA, uQB, uQC, uQD, uQE; varying vec4 vQI;\n' + S.SHAPE_GLSL + S.FLOW_GLSL)
        // Sinking sand stays sand however steep it lies.
        .replace('float slope = 1.0 - vWNrm.y;', 'float slope = (1.0 - vWNrm.y) * (1.0 - vQI.x);')
        .replace('diffuseColor.rgb *= col;', `
          // vQI: loose share, height offset, sunlight reaching here, fade at the patch's edge
          float qSh = 1.0, qAmb = 1.0;
          if (vQI.x > 0.002) {
            vec2 qo = (vWPos.xz - uQA.xy) / uQA.z;
            float qr = length(qo), qsd = uQA.w;
            vec2 qrd = qo / max(qr, 1e-3);
            float qq = qsOutline(qr, atan(qo.y, qo.x + 1e-4), qsd);
            vec2 qgx = gWx / uQA.z, qgy = gWy / uQA.z;
            vec4 qn = textureGrad(tQS, vWPos.xz / 60.0, gWx / 60.0, gWy / 60.0);
            vec4 qm = textureGrad(tQS, vWPos.xz / 14.0 + 0.3, gWx / 14.0, gWy / 14.0);
            vec2 qtl = vec2(dot(qo, uQC.xy), dot(qo, vec2(-uQC.y, uQC.x)));
            float qwake = 0.0;
            if (uQC.w > 0.0 && qtl.x > 0.2) qwake = smoothstep(0.2, 1.0, qtl.x) * (1.0 - smoothstep(1.0, 2.3, qtl.x + (qn.a - 0.5) * 0.6)) * (1.0 - smoothstep(0.35, 0.9, abs(qtl.y) + (qn.a - 0.5) * 0.5)) * uQC.w;
            float qk = max(1.0 - smoothstep(1.15, 1.75, qq + (qn.a - 0.5) * 0.6 + (qm.a - 0.5) * 0.2), qwake) * uQD.x * vQI.x;
            vec3 qAvg = vec3(0.51, 0.409, 0.271) * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro);
            qAvg = mix(qAvg, vec3(0.55, 0.13, 0.03) * 1.0, wSp * 0.6) * mix(0.86, 1.08, vLayers.w);
            float qTone = 0.97 + (qm.r - 0.5) * 0.16 + (qn.a - 0.5) * 0.12;
            vec2 qLean = (qm.gb - 0.5) * 0.7 + (qn.gb - 0.5) * 0.5;
            if (qwake > 0.0) {
              vec4 wf = textureGrad(tQS, vec2(qtl.y * 1.3, qtl.x * 0.45 + qsd), qgx, qgy);
              qTone += (wf.r - 0.5) * 0.3 * qwake;
              qLean += vec2(-uQC.y, uQC.x) * (wf.g - 0.5) * 0.9 * qwake;
            }
            float qin = 1.0 - smoothstep(0.95, 1.3, qq + (qm.a - 0.5) * 0.15);
            if (qq < 1.45) {
              vec2 lean;
              vec4 fl = qsFlow(qo, qgx, qgy, uQB.w, qsd, uQD.y, lean);
              float k = qin * (0.35 + 0.65 * uQD.y) * smoothstep(0.0, 0.12, qr);
              qTone += (fl.x - 0.5) * 0.7 * k;
              qLean = mix(qLean, lean * (1.0 + 0.5 * fl.w), k);
              vec2 sm = qsSlump(qo, qq, qsd, uQB.w) * uQB.y;
              qLean -= qrd * sm.x * 0.6;
              qTone -= sm.y * 0.1;
            }
            qTone *= mix(1.0, clamp(grain, 0.6, 1.4), 0.5 * near);
            vec3 qCol = qAvg * qTone;
            if (uWet.x > 0.0) qCol = wetAlbedo(qCol, 0.66, uWet.x * 0.92);
            col = mix(col, qCol, qk * 0.95);
            gNrm = normalize(mix(gNrm, vec3(qLean + tng(nGrain, uvF, gWx / 2.2, gWy / 2.2).xy * 0.5 * near, 1.0), qk));
            #ifdef RELIEF
            gDirect = mix(gDirect, 1.0, qk); gAmb = mix(gAmb, 1.0, qk); gSheen *= 1.0 - qk;
            #endif
            if (uQD.z > 0.0) {
              float tw = uQD.z * vQI.x * (1.0 - smoothstep(0.9, 2.0, qq)) * smoothstep(0.25, 0.65, qn.a + 0.1);
              float wv = sin(qr * 16.0 - uQD.w * 12.0 + qn.a * 8.0 + qm.a * 3.0);
              gNrm = normalize(gNrm + vec3(qrd * wv * 0.22 * tw, 0.0));
              col *= 1.0 + wv * 0.06 * tw;
            }
            float deep = clamp(-vQI.y / max(3.0, uQB.x), 0.0, 1.0) * smoothstep(1.0, 6.0, uQB.x);
            float throat = (1.0 - smoothstep(0.02, 0.32, qr + (qm.a - 0.5) * 0.08)) * uQB.y * smoothstep(2.0, 7.0, uQB.x);
            qAmb = 1.0 - 0.45 * deep * deep - 0.1 * deep;
            qSh = mix(1.0, vQI.z, 0.85);
            col *= mix(vec3(1.0), vec3(0.66, 0.6, 0.56), deep) * (1.0 - 0.5 * throat * throat);
            if (uQE.x > 0.0) {
              // Seen from a tank the lower walls sink into a deeper, darker throat.
              float maw = 1.0 - clamp((qq + (qn.a - 0.5) * 0.3 + (qTone - 0.97) * 0.6) / 1.05, 0.0, 1.0);
              maw = maw * maw * (1.6 - 0.6 * maw) * uQB.y * smoothstep(2.0, 7.0, uQB.x) * uQE.x;
              col *= mix(vec3(1.0), vec3(0.55, 0.48, 0.45), maw);
              qAmb *= 1.0 - 0.3 * maw; qSh *= 1.0 - 0.45 * maw;
            }
          }
          diffuseColor.rgb *= col;`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.directDiffuse *= qSh; reflectedLight.directSpecular *= qSh;
          reflectedLight.indirectDiffuse *= qAmb; reflectedLight.indirectSpecular *= qAmb;`);
    };
    m.customProgramCacheKey = () => 'fp-quicksand';
    return m;
  }

  /**
   * Clears the depth of the ground over the funnel, so that what lies below shows.
   * Only the ground has been drawn by then, and a written depth is what gets tested.
   */
  function punchMaterial(THREE) {
    return new THREE.ShaderMaterial({
      vertexShader: `attribute float qsOpen; varying float vOpen;
        void main(){ vOpen = qsOpen; vec3 to = cameraPosition - position; float l = max(length(to), 1e-3);
          gl_Position = projectionMatrix * viewMatrix * vec4(position + to / l * min(0.6, l * 0.2), 1.0); }`,
      fragmentShader: `varying float vOpen; void main(){ if (vOpen < 0.5) discard; gl_FragColor = vec4(0.0); gl_FragDepth = 1.0; }`,
      colorWrite: false, depthWrite: true, depthTest: true, depthFunc: THREE.AlwaysDepth, side: THREE.DoubleSide,
    });
  }

  function resources(THREE, budget) {
    if (shared) return shared;
    if (!Q().texture(THREE, budget)) return null;
    // Grid lines crowd toward the middle.
    const line = new Float32Array(N + 1), edge = new Float32Array(NV), idx = [], inner = [];
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * 2 - 1;
      line[i] = (0.62 * t + 0.38 * t * t * t) * EXT;
    }
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const k = j * (N + 1) + i;
      edge[k] = Math.min(i, j, N - i, N - j);
      if (i < N && j < N) {
        idx.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2);
        if (Math.min(i, j, N - i - 1, N - j - 1) >= SKIRT) inner.push(k, k + N + 1, k + 1, k + 1, k + N + 1, k + N + 2);
      }
    }
    shared = { THREE, line, edge, idx, inner, kits: [], punch: punchMaterial(THREE), plain: sandMaterial(THREE, null), limit: line[N - SKIRT - 2] };
    return shared;
  }

  function makeKit(R) {
    const { THREE } = R;
    const geo = new THREE.BufferGeometry(), pgeo = new THREE.BufferGeometry();
    const dyn = (g, name, size) => {
      const at = new THREE.BufferAttribute(new Float32Array(NV * size), size).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, at);
      return at.array;
    };
    const st = { pos: dyn(geo, 'position', 3), nor: dyn(geo, 'normal', 3), lay: dyn(geo, 'layers', 4), info: dyn(geo, 'qsI', 4),
      flat: dyn(pgeo, 'position', 3), open: dyn(pgeo, 'qsOpen', 1),
      y: new Float32Array(NV), gx: new Float32Array(NV), gz: new Float32Array(NV), h: new Float32Array(NV), soft: new Float32Array(NV),
      at: [NaN, NaN, NaN], terrain: null, read: null };
    geo.setIndex(R.idx);
    pgeo.setIndex(R.inner);
    const mound = new THREE.Mesh(geo, R.plain);
    mound.frustumCulled = false;
    mound.receiveShadow = true;
    mound.renderOrder = -2;
    mound.name = 'quicksand';
    const hole = new THREE.Mesh(pgeo, R.punch);
    hole.frustumCulled = false;
    hole.renderOrder = -3;
    hole.name = 'quicksand-hole';
    // The occlusion pass draws everything with a material of its own; open the ground there too.
    hole.onBeforeRender = (r, scene, camera, g, mat) => {
      if (mat === R.punch || !scene.overrideMaterial || (D.FPPrelink && D.FPPrelink.walking)) return;
      r.renderBufferDirect(camera, null, g, R.punch, hole, null);
      g.setDrawRange(0, 0);
    };
    hole.onAfterRender = (r, scene, camera, g) => g.setDrawRange(0, Infinity);
    const veil = Q().veil(THREE, false);
    veil.material.uniforms.uGain.value.set(1.25, 0.8);
    const falls = new THREE.Group();
    falls.add(veil);
    const spout = D.FPSandspout ? D.FPSandspout.create(THREE) : null;
    if (spout) falls.add(spout.group);
    return { mound, hole, falls, veil, spout, st };
  }
  function dress(kit, terrain) {
    const R = shared, st = kit.st;
    if (st.terrain === terrain) return;
    st.terrain = terrain;
    st.read = groundReader(terrain);
    st.at[0] = NaN;
    // The terrain's shader is the same on every map, so a pooled material serves on.
    if (st.read && !kit.mound.material.userData.U) kit.mound.material = sandMaterial(R.THREE, terrain.mesh.material);
    else if (!st.read && kit.mound.material.userData.U) (kit.mound.material.dispose(), (kit.mound.material = R.plain));
  }
  function freeKit(kit) {
    for (const m of [kit.mound, kit.hole, kit.falls]) m.removeFromParent();
    if (kit.spout) D.FPSandspout.reset(kit.spout);
    kit.st.terrain = kit.st.read = null;
    kit.st.at[0] = NaN;
    if (shared.kits.length < 2) return void shared.kits.push(kit);
    kit.mound.geometry.dispose(); kit.hole.geometry.dispose(); kit.veil.material.dispose();
    if (kit.spout) D.FPSandspout.dispose(kit.spout);
    if (kit.mound.material !== shared.plain) kit.mound.material.dispose();
  }

  /** Draw the ground before the openings in it, and both before anything standing on it. */
  function lower(terrain) {
    if (lowered && lowered.terrain === terrain) return;
    raise();
    if (!terrain || !terrain.group) return;
    lowered = { terrain, was: [] };
    for (const o of terrain.group.children) if (o.name === 'terrain' || o.name === 'backdrop') (lowered.was.push([o, o.renderOrder]), (o.renderOrder = -4));
  }
  function raise() {
    if (!lowered) return;
    for (const [o, was] of lowered.was) o.renderOrder = was;
    lowered = null;
  }

  /** Loose stones and scrub go under with the sand. */
  function sinkScatter() {
    const A = D.FPScatter && D.FPScatter.sunk && D.FPScatter.sunk.value;
    if (!A) return;
    A.fill(0);
    let i = 0;
    for (const v of live) {
      if (i > 1 || !v.pit || !v.group.visible) continue;
      const k = Q().sstep(0.5, 3, v.pit.depth) * Math.max(0, v.softC);
      if (k > 0) A.set([v.pit.x, v.pit.z, v.pit.r * 1.3, k], 4 * i++);
    }
  }

  /** How freely the sand gives way at a point: 0 on rock and cliff. */
  function softAt(v, x, z) {
    const read = v.kit.st.read;
    if (!read) return 1;
    const S = Q();
    let hard = read.hard(x, z);
    for (let i = 0; i < 6; i++) hard = Math.max(hard, read.hard(x + Math.cos(i * 1.047) * 5, z + Math.sin(i * 1.047) * 5) * 0.5);
    return 1 - S.sstep(0.15, 0.7, hard);
  }
  /** Offset of the sand at a world point, as drawn. */
  function offsetAt(v, x, z) {
    const P = v.pit, S = Q();
    let h = S.height(P, x - P.x, z - P.z);
    if (!h) return 0;
    const e = Math.max(Math.abs(x - P.x), Math.abs(z - P.z)) / v.scale;
    h *= v.softC * (1 - S.sstep(shared.limit * 0.8, shared.limit, e));
    if (h < 0) for (const p of v.pads) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r * 2) h *= 1 - p.k * (1 - S.sstep(p.r, p.r * 2, d));
    }
    return h;
  }

  function place(v, terrain, sun) {
    const R = shared, S = Q(), kit = v.kit, o = kit.st, P = v.pit, L = R.line;
    const sc = (v.scale = LOOK.r * v.s.k);
    const moved = !(Math.abs(o.at[0] - P.x) + Math.abs(o.at[1] - P.z) < 0.02 && Math.abs(o.at[2] - sc) < 1e-3);
    if (moved) {
      o.at[0] = P.x; o.at[1] = P.z; o.at[2] = sc;
      for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
        const x = P.x + L[i] * sc, z = P.z + L[j] * sc;
        o.pos[k * 3] = o.flat[k * 3] = x; o.pos[k * 3 + 2] = o.flat[k * 3 + 2] = z;
        if (o.read) o.read(x, z, o, k);
        else (o.y[k] = terrain.heightAt(x, z)), (o.gx[k] = o.gz[k] = 0);
        o.flat[k * 3 + 1] = o.y[k];
        o.soft[k] = 1 - S.sstep(0.1, 0.5, Math.max(o.lay[k * 4], o.lay[k * 4 + 1] * 2));
      }
      // Ease the sand down toward any rock.
      const tmp = o.h;
      for (let pass = 0; pass < 3; pass++) {
        for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
          const a = o.soft[k], l = i > 0 ? o.soft[k - 1] : a, r = i < N ? o.soft[k + 1] : a, u = j > 0 ? o.soft[k - N - 1] : a, d = j < N ? o.soft[k + N + 1] : a;
          tmp[k] = Math.min(a, (a * 2 + l + r + u + d) / 6);
        }
        o.soft.set(tmp);
      }
      for (let k = 0; k < NV; k++) {
        o.open[k] = o.soft[k] > 0.02 ? 1 : 0;
        if (o.soft[k] > 0.5) o.lay[k * 4] = o.lay[k * 4 + 1] = 0;
      }
      const A = kit.mound.geometry.attributes, B = kit.hole.geometry.attributes;
      A.layers.needsUpdate = B.position.needsUpdate = B.qsOpen.needsUpdate = true;
    }
    // Sunlight across the hollow.
    let sx = sun ? sun.x : 0.5, sz = sun ? sun.z : 0.5;
    const sl = Math.hypot(sx, sz) || 1, rise = Math.max(0.25, (sun ? sun.y : 0.6) / sl);
    sx /= sl; sz /= sl;
    const lim = R.limit, pads = v.pads;
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
      const ex = L[i], ez = L[j], e = Math.max(Math.abs(ex), Math.abs(ez));
      const dx = ex * sc, dz = ez * sc;
      let h = 0;
      const soft = o.soft[k] * v.softC;
      if (e < lim && soft > 0) {
        h = S.height(P, dx, dz) * soft * (1 - S.sstep(lim * 0.8, lim, e));
        if (h < 0) for (let n = 0; n < pads.length; n++) {
          const p = pads[n], d = Math.hypot(P.x + dx - p.x, P.z + dz - p.z);
          if (d < p.r * 2) h *= 1 - p.k * (1 - S.sstep(p.r, p.r * 2, d));
        }
      }
      o.h[k] = h;
      let lit = 1;
      if (h < -0.3) {
        for (let n = 1; n <= 3; n++) {
          const t = P.r * (0.15 + n * n * 0.1);
          const hs = -P.depth * S.profile(Math.hypot(dx + sx * t, dz + sz * t) / P.r, P.cone);
          lit = Math.min(lit, S.sat(1 - (hs - h - rise * t) / (0.8 + t * 0.2)));
        }
      }
      const edge = R.edge[k], fade = S.sstep(0.5, SKIRT + 3, edge) * S.sstep(0, 0.5, soft);
      // Over the ground outside the opening, dipping under it at the very edge.
      const lift = o.open[k] ? 0.03 : -0.2;
      o.pos[k * 3 + 1] = o.y[k] + h + lift - 0.3 * (1 - S.sstep(0, 1.5, edge));
      const i4 = k * 4;
      o.info[i4] = fade; o.info[i4 + 1] = h; o.info[i4 + 2] = lit; o.info[i4 + 3] = 0;
    }
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
      let ga = 0, gb = 0;
      if (i > 0 && i < N) ga = (o.h[k + 1] - o.h[k - 1]) / ((L[i + 1] - L[i - 1]) * sc);
      if (j > 0 && j < N) gb = (o.h[k + N + 1] - o.h[k - N - 1]) / ((L[j + 1] - L[j - 1]) * sc);
      const nx = o.gx[k] - ga * 1.15, nz = o.gz[k] - gb * 1.15, l = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      o.nor[k * 3] = nx * l; o.nor[k * 3 + 1] = l; o.nor[k * 3 + 2] = nz * l;
    }
    const A = kit.mound.geometry.attributes;
    A.position.needsUpdate = A.normal.needsUpdate = A.qsI.needsUpdate = true;
    const U = kit.mound.material.userData.U;
    if (U) {
      U.uQA.value.set(P.x, P.z, P.r, P.seed);
      U.uQB.value.set(P.depth, P.cone, P.rim, P.clock);
      U.uQC.value.set(P.tx, P.tz, P.wake, P.trail);
      U.uQD.value.set(P.churn, P.flow, P.tremor, P.t);
      U.uQE.value.x = v.tank ? 1 : 0;
    }
  }

  /**
   * How far down a hull rides. From a low eye the near lip soon hides the floor, so
   * hulls go only part of the way down and are buried by the sand closing over them.
   */
  const ride = (v, x, z) => {
    const h = offsetAt(v, x, z);
    return h < 0 ? h + (-0.9 * (1 - Math.exp(h / 0.9)) - h) * v.low : h;
  };

  function hostAt(x, z, reach) {
    let best = null, bd = reach;
    for (const v of live) {
      if (!v.s || !v.group.visible) continue;
      const d = Math.hypot(x - v.pit.x, z - v.pit.z);
      if (d < bd) (bd = d), (best = v);
    }
    return best;
  }
  const tall = (u) => (u.info && u.info.infantry ? 1.9 : (u.info && u.info.height) || 3);
  /** Lean an object (order YXZ) down toward (dx, dz). */
  function lean(o, rx, rz, dx, dz, ang) {
    const yaw = o.rotation.y, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    o.rotation.x = rx - (dx * fx + dz * fz) * ang;
    o.rotation.z = rz - (dx * -fz + dz * fx) * ang;
  }
  function shade(u, on) {
    const c = u.parts && u.parts.contact;
    if (c) c.visible = on;
    if (!on && u.parts && u.parts.soldiers) for (const s of u.parts.soldiers) if (s.shade) s.shade.visible = false;
  }
  function release(u) {
    const H = u.sunk;
    if (!H) return;
    u.sunk = null;
    held.delete(u);
    if (u.parts && u.parts.contact) u.parts.contact.visible = true;
    const s0 = u.parts && u.parts.soldiers && u.parts.soldiers[0];
    if (s0 && s0.at) s0.at.x = null;
    u.obj.rotation.x = u.tilt || 0; u.obj.rotation.z = u.roll || 0;
  }
  function drop(i) {
    const f = falls[i];
    falls.splice(i, 1);
    if (f.v.obj.parent) f.v.obj.parent.remove(f.v.obj);
    if (f.v.obj.running && D.FPWW1 && D.FPWW1.release) D.FPWW1.release(f.v.obj);
  }
  const G3 = {};

  function advance(v, w, dt, terrain, fx) {
    const S = Q();
    if (!v.s) {
      v.s = S.create(w, LOOK);
      v.pit = v.s.pit;
      v.last = v.s;
      v.y = terrain.heightAt(v.s.x, v.s.z);
      v.softC = -1;
    }
    dress(v.kit, terrain);
    lower(terrain);
    v.terrain = terrain; v.fx = fx;
    const s = v.s, was = s.mode;
    if (!S.step(s, w, dt)) return false;
    const P = s.pit;
    v.rise = s.open; v.age = s.age;
    if (v.air === undefined) v.air = S.airOf(fx);
    if ((v.seek -= dt) <= 0 || v.softC < 0) {
      v.seek = 0.15;
      const c = softAt(v, P.x, P.z);
      v.softGoal = S.sstep(0.05, 0.5, c);
      if (v.softC < 0) v.softC = v.softGoal;
    }
    v.softC += (v.softGoal - v.softC) * S.ease(4, dt);
    // The far side stands a little higher, so that its wall shows from a low eye.
    const eye = D.FP && D.FP.command && D.FP.command.handles && D.FP.command.handles();
    const cam = (eye && eye.camera && eye.camera.position) || v.eye;
    v.tank = !(eye && eye.state && eye.state.flight);
    if (cam) {
      let bx = P.x - cam.x, bz = P.z - cam.z;
      const d = Math.hypot(bx, bz) || 1, k = S.sstep(P.r * 0.6, P.r * 1.6, d) * (1 - S.sstep(15, 40, cam.y - v.y));
      bx = (bx / d) * k; bz = (bz / d) * k;
      const e = v.banked ? S.ease(2.5, dt) : 1;
      v.banked = true;
      P.bx += (bx - P.bx) * e; P.bz += (bz - P.bz) * e;
      // Seen from afar it stands a little prouder.
      v.far = S.sstep(45, 130, d) * k;
      v.low = 1 - S.sstep(12, 30, cam.y - v.y);
      P.bank *= 1 + 0.6 * v.far;
    }
    v.y += (terrain.heightAt(P.x, P.z) - v.y) * S.ease(6, dt);
    if (fx.churn && P.erase > 0 && v.softC > 0.3) fx.churn([P]);
    const on = P.churn > 0.005 && v.softC > 0.01;
    v.kit.mound.visible = v.kit.hole.visible = on;
    if (on) place(v, terrain, v.air && v.air.sunDir.value);
    const strength = P.veil * v.softC;
    v.kit.veil.visible = strength > 0.01;
    if (v.kit.veil.visible) {
      v.kit.veil.material.uniforms.uGain.value.x = (v.tank && v.kit.spout ? 0.4 : 0.7) + 0.8 * v.far;
      S.placeVeil(v.kit.veil, s, v.y, 6 + 3.5 * v.far, strength, fx, v.air);
    }
    if (v.kit.spout) {
      const o = v.air2 || (v.air2 = {});
      o.y = v.y; o.soft = v.softC; o.eye = cam; o.air = v.air; o.fx = fx; o.terrain = terrain; o.off = !v.tank; o.breeze = eye && eye.breeze;
      D.FPSandspout.update(v.kit.spout, s, dt, o);
    }
    if (dt <= 0 || v.softC < 0.3 || !fx.swirl) return true;

    const R = P.r;
    const puff = (a, r, sp, out, k, size, grains) => {
      const c = Math.cos(a), n = Math.sin(a), x = P.x + c * r, z = P.z + n * r;
      if (v.kit.st.read && v.kit.st.read.hard(x, z) > 0.4) return;
      const y = terrain.heightAt(x, z) + offsetAt(v, x, z);
      const vx = (-n + c * out) * sp + s.vx * 0.5, vz = (c + n * out) * sp + s.vz * 0.5;
      if (grains) fx.sift(x, y, z, vx, vz, k);
      else fx.swirl(x, y, z, vx, vz, k, size);
    };
    if (was === 'rumble' && s.mode === 'up' && s.age < 0.5 && !(v.kit.spout && v.tank)) for (let i = 0; i < 8; i++) puff((i / 8) * TAU + Math.random() * 0.5, R * (0.9 + Math.random() * 0.3), 12, 0.1, 0.4, 1.1);
    let rate = 0, k = 0.5, lo = 0.6, hi = 1.15, out = -0.25, sp = 11, grit = 0;
    if (s.mode === 'rumble') (rate = 10 + s.ph * 16), (k = 0.35 + s.ph * 0.35), (lo = 0.2), (hi = 1.3), (out = 0.4 - s.ph * 0.7), (sp = 3 + s.ph * 5), (grit = 10 + s.ph * 20);
    else if (s.mode === 'up') (rate = 9 + 8 * v.far + s.drive * 6), (k = 0.4 + s.drive * 0.15), (grit = 20), (lo = 0.85), (hi = 1.2);
    else if (s.rose && s.down < S.FILL) (rate = 10 * (1 - s.down / S.FILL)), (k = 0.45), (lo = 0.2), (hi = 1), (out = -0.6), (sp = 6);
    if (s.mode === 'up' && v.kit.spout && v.tank) rate = 0; // the mass of dust carries it
    v.dust += rate * dt;
    while (v.dust >= 1) {
      v.dust -= 1;
      let a = Math.random() * TAU;
      if (s.mode === 'up' && s.drive > 0.3 && Math.random() < 0.5) a = Math.atan2(P.tz, P.tx) + (Math.random() - 0.5) * 2.6;
      // Mostly over the far side, leaving the near wall in view.
      else if (s.mode === 'up' && Math.random() < 0.85 && (P.bx || P.bz)) a = Math.atan2(P.bz, P.bx) + (Math.random() - 0.5) * 3.0;
      puff(a, R * S.mix(lo, hi, Math.random()), sp, out, k + 0.45 * v.far, 1.2 + 1.1 * v.far);
    }
    v.grit += grit * dt;
    while (v.grit >= 1) {
      v.grit -= 1;
      puff(Math.random() * TAU, R * S.mix(0.5, 1.25, Math.random()), sp * 0.8, out, 0.9, 1, true);
    }
    return true;
  }

  D.FPWorm = {
    /** True while any quicksand is about. */
    busy: false,

    /** Build ahead for about `budget` ms. True once everything is built. */
    prepare(THREE, budget) {
      if (D.FPSandspout) D.FPSandspout.load(THREE);
      return !!resources(THREE, budget);
    },

    /** A stand-in whose shaders can be compiled early. Its materials wait in the pool for the next worm. */
    sample(THREE, terrain) {
      const R = resources(THREE), g = new THREE.Group();
      const kit = R.kits.pop() || makeKit(R);
      dress(kit, terrain);
      kit.mound.visible = kit.hole.visible = kit.veil.visible = true;
      if (kit.spout) kit.spout.mass.visible = kit.spout.boil.visible = true;
      g.add(kit.mound, kit.hole, kit.falls);
      kit.st.terrain = kit.st.read = null;
      R.kits.push(kit);
      return g;
    },

    create(THREE, scene) {
      const R = resources(THREE), group = new THREE.Group();
      const kit = R.kits.pop() || makeKit(R);
      kit.mound.visible = kit.hole.visible = kit.veil.visible = false;
      if (kit.spout) D.FPSandspout.reset(kit.spout);
      kit.falls.visible = true;
      group.add(kit.hole, kit.mound, kit.falls);
      scene.add(group);
      const v = { group, kit, falls: kit.falls, mound: kit.mound, s: null, pit: null, last: null, heading: 0, rise: 0, age: 0,
        dust: 0, grit: 0, seek: 0, softC: -1, softGoal: 1, scale: LOOK.r, y: 0, pads: [], tank: true, freed: false, air: undefined, banked: false, low: 1, far: 0 };
      live.add(v);
      D.FPWorm.busy = true;
      // Leaving the view drops the group without disposing it.
      group.addEventListener('removed', () => D.FPWorm.dispose(v));
      return v;
    },

    dispose(v) {
      if (v.freed) return; // once only, or the same kit would be pooled twice
      v.freed = true;
      live.delete(v);
      freeKit(v.kit);
      for (let i = falls.length - 1; i >= 0; i--) if (falls[i].w === v) drop(i);
      sinkScatter();
      if (!live.size) {
        raise();
        for (const u of [...held]) release(u);
        D.FPWorm.busy = false;
      }
    },

    update(THREE, v, w, dt, terrain, fx) {
      if (!v.freed) advance(v, w, dt, terrain, fx);
    },

    /** Go on filling in after the simulation has dropped the worm. False once settled. */
    linger(THREE, v, dt, terrain, fx) {
      return !v.freed && !!v.s && v.group.visible && advance(v, null, dt, terrain, fx);
    },

    /** Lay a unit on the moving sand and sink it in when caught. Called once its pose is set. */
    carry(u, dt) {
      const o = u.obj, p = o.position, S = Q();
      if (u.driven || S.safe(u.u)) {
        // The ground holds under these.
        const v = hostAt(p.x, p.z, LOOK.r * 1.6);
        if (v && v.pads.length < 6) v.pads.push({ x: p.x, z: p.z, r: Math.max(2.5, ((u.info && u.info.len) || 3) * 0.6), k: 1 });
        return;
      }
      let v = hostAt(p.x, p.z, LOOK.r * EXT);
      let H = u.sunk;
      if (!v && !H) return;
      const caught = v && S.holds(v.s, u.u) ? v : null;
      if (caught && !H) held.add(u), (H = u.sunk = { k: 0, t: 0, w: v, under: 0, tilt: 0, turn: 0 });
      if (!v) v = H.w;
      let x = p.x, z = p.z, dx = 0, dz = 0, ang = 0, under = 0;
      if (H) {
        if (caught) (H.w = v = caught), (H.t += dt);
        H.k = S.sat(H.k + (caught ? dt * 3 : -dt * 1.5));
        const e = S.sstep(0, 1, H.k), sink = S.sstep(0, 1, H.t);
        dx = H.w.pit.x - x; dz = H.w.pit.z - z;
        const d = Math.hypot(dx, dz);
        if (d > 0.5) (dx /= d), (dz /= d); else (dx = Math.cos(u.hull || 0)), (dz = Math.sin(u.hull || 0));
        const pull = Math.min(d * 0.2, 2.5) * e * (0.5 + 0.5 * sink);
        x += dx * pull; z += dz * pull;
        H.under = under = e * (0.1 + 0.15 * sink);
        H.tilt = ang = e * (0.28 + 0.15 * sink);
        H.turn = e * 0.25 * (0.4 + sink);
        if (!caught && H.k <= 0) return release(u);
      }
      const h = v.freed ? 0 : ride(v, x, z);
      if (!H && Math.abs(h) < 0.02) return;
      const base = v.terrain.heightAt(x, z) - v.terrain.heightAt(p.x, p.z);
      p.x = x; p.z = z;
      p.y += base + h - under * tall(u);
      if (u.info && u.info.infantry) return shade(u, false);
      if (!v.freed) {
        const gx = (offsetAt(v, x + 3, z) - offsetAt(v, x - 3, z)) / 6, gz = (offsetAt(v, x, z + 3) - offsetAt(v, x, z - 3)) / 6, g = Math.hypot(gx, gz);
        const lie = Math.min(0.45, Math.atan(g));
        if (lie > ang && g > 1e-3) (ang = lie), (dx = -gx / g), (dz = -gz / g);
      }
      if (H) o.rotation.y -= H.turn;
      // Beyond the range where the view sets the lean each frame, start again from level.
      const rx = o.rotation.x === u.leanX ? u.tilt || 0 : o.rotation.x, rz = o.rotation.z === u.leanZ ? u.roll || 0 : o.rotation.z;
      lean(o, rx, rz, dx, dz, ang);
      u.leanX = o.rotation.x; u.leanZ = o.rotation.z;
      if (H) shade(u, false);
    },

    /** Take over a unit the worm has swallowed. True if it will be drawn going under. */
    swallow(game, u, camera) {
      const S = Q();
      if (!live.size || !u.obj.visible || u.driven || !S.swallowed(game, u.u)) return false;
      const o = u.obj, p = o.position, H = u.sunk;
      if (camera && Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > 300) return false;
      const w = (H && !H.w.freed && H.w) || hostAt(p.x, p.z, LOOK.r * 2);
      if (!w || !w.s.rose || falls.length > 12) return false;
      const ht = tall(u), under = H ? H.under : 0;
      held.delete(u);
      u.sunk = null;
      w.s.gulpT = 0;
      if (u.ring) u.ring.visible = false;
      shade(u, false);
      falls.push({ v: u, w, t: 0, cx: w.pit.x, cz: w.pit.z, ox: p.x - w.pit.x, oz: p.z - w.pit.z, H: ht, under,
        dy: p.y + under * ht - (w.terrain.heightAt(p.x, p.z) + ride(w, p.x, p.z)),
        tilt: H ? H.tilt : 0.1, yaw: o.rotation.y, rx: u.tilt || 0, rz: u.roll || 0, man: !!(u.info && u.info.infantry) });
      const f = falls[falls.length - 1];
      if (w.tank && w.kit.spout && !f.man) {
        // Dust boils up where the hull goes under, carried down the wall and round with the sand.
        const g = S.drag(f, 0, G3), l = Math.hypot(g.dx, g.dz) || 1;
        const dx = (g.dx - g.dz * 0.8) / l, dz = (g.dz + g.dx * 0.8) / l;
        const m = Math.hypot(dx, dz) || 1;
        f.dx = dx / m; f.dz = dz / m;
        f.b = D.FPSandspout.burst(w.kit.spout, p.x, w.terrain.heightAt(p.x, p.z) + ride(w, p.x, p.z), p.z, f.dx, f.dz,
          Math.max(0.7, Math.min(1.3, (((u.info && u.info.len) || 7) * 0.62) / 4.5)), 1);
      }
      return true;
    },

    /** Once a frame, after the worms have moved: draw swallowed units under. */
    tend(dt) {
      const S = Q();
      for (let i = falls.length - 1; i >= 0; i--) {
        const f = falls[i], w = f.w, o = f.v.obj;
        f.t += dt;
        if (f.t >= S.DROP || w.freed) { drop(i); continue; }
        const g = S.drag(f, f.t, G3), q = f.t / S.DROP;
        f.cx += (w.pit.x - f.cx) * S.ease(2.5, dt); f.cz += (w.pit.z - f.cz) * S.ease(2.5, dt);
        const x = f.cx + S.mix(f.ox, g.x, 0.5), z = f.cz + S.mix(f.oz, g.z, 0.5), ground = w.terrain.heightAt(x, z);
        const floor = ground + ride(w, x, z);
        // At the last it drops through to the floor of the funnel.
        const y = floor + f.dy * (1 - S.sstep(0, 0.3, f.t)) - S.mix(f.under, 1.4, f.b ? S.mix(q * q * 0.5, q, S.sstep(0.5, 0.85, q)) : q * q) * f.H;
        o.position.set(x, S.mix(y, Math.min(y, ground + offsetAt(w, x, z) - 1.8 * f.H), S.sstep(0.8, 1, q)), z);
        o.rotation.y = f.yaw - g.turn;
        if (!f.man) lean(o, f.rx, f.rz, g.dx, g.dz, g.tilt * (f.b ? 0.7 + 0.35 * S.sstep(0, 0.4, q) : 0.7));
        if (f.b) {
          // The hull lurches as the ground gives way beneath it.
          const lurch = Math.sin(f.t * 7) * 0.09 * (1 - q) * S.sstep(0, 0.2, f.t);
          o.rotation.z += lurch; o.rotation.x -= lurch * 0.6;
          f.b.x += (x - f.b.x) * S.ease(3, dt); f.b.z += (z - f.b.z) * S.ease(3, dt);
          if (w.fx.sift && q < 0.75 && Math.random() < dt * 40) w.fx.sift(x - f.dx * 3 + (Math.random() - 0.5) * 6, floor + 1.5, z - f.dz * 3 + (Math.random() - 0.5) * 6, f.dx * 9, f.dz * 9, 1);
        }
        if (!f.man && !f.b && w.fx.swirl && Math.random() < dt * 10 && q > 0.3 && q < 0.9) w.fx.swirl(x + (Math.random() - 0.5) * 6, floor - 0.8, z + (Math.random() - 0.5) * 6, -g.dz * 7 + g.dx * 3, g.dx * 7 + g.dz * 3, 0.5, 0.7);
      }
      for (const u of held) if (!u.obj.parent) (u.sunk = null), held.delete(u);
      for (const v of live) {
        v.pads.length = 0;
        if (!v.group.visible && v.kit.spout) D.FPSandspout.hide(v.kit.spout);
      }
      sinkScatter();
    },

    /** Forget everything in flight when the view closes. */
    clear() {
      while (falls.length) drop(falls.length - 1);
      for (const u of [...held]) release(u);
      for (const v of live) {
        v.pads.length = 0;
        if (v.kit.spout) D.FPSandspout.hide(v.kit.spout);
      }
    },

    debug: () => ({ worms: [...live], falling: falls.map((f) => f.v.obj) }),
  };
})(typeof window !== 'undefined' ? window : globalThis);
