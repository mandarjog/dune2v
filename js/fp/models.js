/* global Dune2 */
/**
 * Procedural vehicle, infantry and building models. Vehicles come from D.FPWW1.
 * All models face local -z and sit on y = 0. Units are meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let THREE = null;
  const templates = new Map();
  const layouts = new WeakMap(); // a building body's first geometry -> its layout
  const mats = {};

  /**
   * PBR material driven by vertex colors. The texture supplies wear and
   * detail; dust settles on upward faces and near the ground.
   */
  function surface(name, set, o) {
    const T = D.FPAssets.tex[set];
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T ? T.diff : null,
      normalMap: T ? T.nor : null,
      roughnessMap: T && T.arm ? T.arm : null,
      roughness: o.rough != null ? o.rough : 1,
      metalness: o.metal || 0,
      normalScale: new THREE.Vector2(o.ns || 1, o.ns || 1),
    });
    m.userData.uvScale = o.uv || 2;
    const detail = (o.detail != null ? o.detail : 0.6).toFixed(2);
    const dust = (o.dust != null ? o.dust : 0.35).toFixed(2);
    const gain = (o.gain || 2.2).toFixed(2);
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
        .replace(
          '#include <map_fragment>',
          T
            ? `vec3 tx = texture2D(map, vMapUv).rgb;
               float lum = dot(tx, vec3(0.299, 0.587, 0.114));
               diffuseColor.rgb *= mix(1.0, clamp(lum * ${gain}, 0.35, 1.6), ${detail});`
            : ''
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float up = clamp(vObjN.y, 0.0, 1.0);
           float low = 1.0 - smoothstep(0.0, 1.6, vObj.y);
           float dz = clamp((up * 0.5 + low * 0.6) * ${dust}, 0.0, 0.6);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.38, 0.22), dz);
           ${
             name === 'paint'
               ? `vec2 cell = floor(vMapUv * 2.0);
                  vec2 f = fract(vMapUv * 2.0);
                  float seam = 1.0 - smoothstep(0.0, 0.025, min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)));
                  float pv = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
                  diffuseColor.rgb *= (0.94 + pv * 0.1) * (1.0 - seam * 0.15);`
               : ''
           }`
        );
    };
    m.customProgramCacheKey = () => 'surf-' + name;
    mats[name] = m;
    return m;
  }

  /** Weathered vehicle armor: camouflage, chipped edges, grime streaks, rust and dust. */
  function armorSurface() {
    const T = D.FPAssets.tex.armor;
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T.diff,
      normalMap: T.nor,
      roughnessMap: T.arm,
      roughness: 0.8,
      metalness: 0.15,
      normalScale: new THREE.Vector2(0.9, 0.9),
    });
    m.userData.uvScale = 2.2;
    m.userData.aux = true;
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aux; varying vec4 vAux; varying vec3 vObj; varying vec3 vObjN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux; vObj = position; vObjN = objectNormal;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec4 vAux; varying vec3 vObj; varying vec3 vObjN;
          float ah(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          float an(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(ah(i), ah(i + vec3(1,0,0)), f.x), mix(ah(i + vec3(0,1,0)), ah(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(ah(i + vec3(0,0,1)), ah(i + vec3(1,0,1)), f.x), mix(ah(i + vec3(0,1,1)), ah(i + vec3(1,1,1)), f.x), f.y), f.z); }
          float aWear; float aDust; float aGrime;`
        )
        .replace('#include <map_fragment>', 'vec3 tx = texture2D(map, vMapUv).rgb;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 base = diffuseColor.rgb;
           float lum = dot(tx, vec3(0.299, 0.587, 0.114));
           float rustK = clamp((tx.r - tx.b) * 18.0 - 0.15, 0.0, 1.0);
           vec3 q = vec3(vObj.x, vAux.y, vObj.z);
           // Two-tone camouflage over the house color.
           float c1 = an(q * 0.7) * 0.75 + an(q * 2.0) * 0.25;
           float c2 = an(q * 0.9 + 13.0) * 0.75 + an(q * 2.7 + 5.0) * 0.25;
           float bl = dot(base, vec3(0.333));
           vec3 dark = base * vec3(0.28, 0.3, 0.32);
           vec3 tan = mix(base, vec3(0.3, 0.22, 0.13) * (0.7 + bl * 2.5), 0.75);
           vec3 col = mix(base, dark, smoothstep(0.5, 0.53, c1) * vAux.w);
           col = mix(col, tan, smoothstep(0.55, 0.58, c2) * vAux.w);
           col *= 0.86 + vAux.z * 0.28;
           col *= mix(1.0, clamp(lum * 8.0, 0.45, 1.5), 0.7);

           // Plate seams and rivets.
           vec2 pu = vMapUv * vec2(1.6, 2.2) + vAux.z;
           vec2 cell = floor(pu);
           vec2 f = fract(pu);
           float sd = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
           float seam = 1.0 - smoothstep(0.0, 0.02, sd);
           float pv = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
           vec2 rv = fract(pu * 8.0) - 0.5;
           float rivet = (1.0 - smoothstep(0.08, 0.14, length(rv))) * step(sd, 0.07) * step(0.035, sd);
           col *= (0.9 + pv * 0.2) * (1.0 - seam * 0.45);
           col *= 1.0 + rivet * 0.35;

           // Grime running down the sides.
           float side = 1.0 - abs(vObjN.y);
           float streak = an(vec3(vObj.x * 9.0, vObj.y * 0.7, vObj.z * 9.0));
           aGrime = smoothstep(0.45, 0.8, streak) * side;
           col *= 1.0 - aGrime * 0.35;

           // Chipped paint on edges and scattered scuffs.
           float chip = an(vObj * 14.0) * 0.6 + an(vObj * 37.0) * 0.4;
           float edge = vAux.x * smoothstep(0.35, 0.55, chip);
           float scuff = smoothstep(0.72, 0.78, chip) * 0.7;
           aWear = clamp(max(edge, scuff), 0.0, 1.0);
           vec3 metal = vec3(0.26, 0.24, 0.22) * (0.7 + lum * 3.0);
           col = mix(col, metal, aWear * 0.85);
           col = mix(col, vec3(0.22, 0.08, 0.03), rustK * (0.25 + aWear * 0.4));

           float up = clamp(vObjN.y, 0.0, 1.0);
           float low = 1.0 - smoothstep(0.2, 1.8, vAux.y);
           float dn = an(vObj * 3.0);
           aDust = clamp((up * 0.25 + low * 0.5) * (0.4 + dn), 0.0, 0.55);
           col = mix(col, vec3(0.42, 0.3, 0.18), aDust * 0.6);
           diffuseColor.rgb = col;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           roughnessFactor = mix(roughnessFactor, 0.35, aWear);
           roughnessFactor = mix(roughnessFactor, 1.0, aDust);`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
           metalnessFactor = mix(metalnessFactor, 0.8, aWear) * (1.0 - aDust);`
        );
    };
    m.customProgramCacheKey = () => 'surf-armor';
    mats.armor = m;
    return m;
  }

  /**
   * Ground plan of each building, baked into one shared atlas: R is tight
   * contact with the masses standing on the slab, G their wider reach.
   */
  const PLAN = 64, PLANS = 16;
  let planTex = null, planN = 0;
  function planAtlas() {
    if (!planTex) {
      planTex = new THREE.DataTexture(new Uint8Array(PLAN * PLANS * PLAN * PLANS * 4), PLAN * PLANS, PLAN * PLANS, THREE.RGBAFormat);
      planTex.magFilter = planTex.minFilter = THREE.LinearFilter;
      planTex.needsUpdate = true;
    }
    return planTex;
  }

  function blurPlan(src, r) {
    let a = src;
    for (let pass = 0; pass < 2; pass++) {
      for (const dir of [1, PLAN]) {
        const out = new Float32Array(PLAN * PLAN);
        for (let j = 0; j < PLAN; j++) {
          for (let i = 0; i < PLAN; i++) {
            const c = dir === 1 ? i : j, k = j * PLAN + i;
            let s = 0;
            for (let t = -r; t <= r; t++) {
              const q = Math.max(0, Math.min(PLAN - 1, c + t));
              s += a[k + (q - c) * dir];
            }
            out[k] = s / (2 * r + 1);
          }
        }
        a = out;
      }
    }
    return a;
  }

  function bakePlan(builder, w, d) {
    if (planN >= PLANS * PLANS) return null;
    const tex = planAtlas();
    const ext = Math.max(w, d) + 2, cell = ext / PLAN;
    const occ = new Float32Array(PLAN * PLAN);
    for (const list of builder.parts.values()) {
      for (const p of list) {
        const bb = p.g.boundingBox || (p.g.computeBoundingBox(), p.g.boundingBox);
        const hx = (bb.max.x - bb.min.x) / 2, hz = (bb.max.z - bb.min.z) / 2;
        // Only masses that stand on the slab and rise well above it.
        if (bb.min.y > 1.3 || bb.max.y < 2.2 || Math.min(hx, hz) < 0.2) continue;
        const cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
        const i0 = Math.max(0, Math.floor((cx - hx + ext / 2) / cell)), i1 = Math.min(PLAN - 1, Math.floor((cx + hx + ext / 2) / cell));
        const j0 = Math.max(0, Math.floor((cz - hz + ext / 2) / cell)), j1 = Math.min(PLAN - 1, Math.floor((cz + hz + ext / 2) / cell));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const x = (i + 0.5) * cell - ext / 2 - cx, z = (j + 0.5) * cell - ext / 2 - cz;
            const inside = p.round ? (x / hx) ** 2 + (z / hz) ** 2 < 1 : Math.abs(x) < hx + cell * 0.3 && Math.abs(z) < hz + cell * 0.3;
            if (inside) occ[j * PLAN + i] = 1;
          }
        }
      }
    }
    const tight = blurPlan(occ, Math.max(1, Math.round(1.0 / cell)));
    const wide = blurPlan(occ, Math.max(2, Math.round(2.2 / cell)));
    const ox = (planN % PLANS) * PLAN, oy = Math.floor(planN / PLANS) * PLAN;
    planN++;
    const data = tex.image.data;
    for (let j = 0; j < PLAN; j++) {
      for (let i = 0; i < PLAN; i++) {
        const k = ((oy + j) * PLAN * PLANS + ox + i) * 4;
        data[k] = Math.min(255, tight[j * PLAN + i] * 255);
        data[k + 1] = Math.min(255, wide[j * PLAN + i] * 255);
        data[k + 3] = 255;
      }
    }
    tex.needsUpdate = true;
    return { ext, ox, oy };
  }

  // ---------- building surfaces seen from the ground ----------

  const GROUND = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
  const gated = (near, far) => `\n${GROUND}\n${near}\n#else\n${far}\n#endif\n`;

  /**
   * Let `old` patch a shader, then give the ground view its own text at the
   * chunks named in `near`. Every other view keeps exactly what `old` wrote.
   */
  function groundOnly(m, make) {
    const old = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      const G = make();
      if (!G) return old.call(m, sh, r);
      const mark = (s, keys) => keys.reduce((t, k) => t.replace(`#include <${k}>`, `//@${k}[\n#include <${k}>\n//@${k}]`), s);
      const fk = Object.keys(G.frag);
      sh.fragmentShader = mark(sh.fragmentShader, fk);
      old.call(m, sh, r);
      Object.assign(sh.uniforms, G.uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + G.vpars).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + G.vbody);
      for (const k of fk) {
        const a = sh.fragmentShader.indexOf(`//@${k}[`), b = sh.fragmentShader.indexOf(`//@${k}]`);
        const was = sh.fragmentShader.slice(a + k.length + 4, b);
        const now = typeof G.frag[k] === 'function' ? G.frag[k](was) : G.frag[k];
        sh.fragmentShader = sh.fragmentShader.slice(0, a) + gated(now, was) + sh.fragmentShader.slice(b + k.length + 4);
      }
    };
  }

  /**
   * The four elevations of each building, in one shared atlas. R: how far below
   * the nearest overhang, G: how much water that overhang sheds, B: shade from
   * what stands out beside, A: how far out the outermost surface lies.
   */
  const EW = 128, EH = 64, EC = 16, ER = 16, ETOP = 16, EREACH = 5;
  let elevTex = null, elevN = 0;
  function elevAtlas() {
    if (!elevTex) {
      elevTex = new THREE.DataTexture(new Uint8Array(EW * EC * EH * ER * 4), EW * EC, EH * ER, THREE.RGBAFormat);
      elevTex.magFilter = elevTex.minFilter = THREE.LinearFilter;
      elevTex.needsUpdate = true;
    }
    return elevTex;
  }
  // Side 0 +z, 1 -z, 2 +x, 3 -x.
  const sideOf = (nx, ny, nz) => (Math.abs(ny) > 0.6 ? -1 : Math.abs(nx) > Math.abs(nz) ? (nx > 0 ? 2 : 3) : nz > 0 ? 0 : 1);
  function bakeElev(builder, w, d) {
    if (elevN + 4 > EC * ER) return null;
    const tex = elevAtlas(), data = tex.image.data;
    const ext = Math.max(w, d) + 2, cw = ext / EW, ch = ETOP / EH, S = EW * EC;
    const parts = [];
    for (const [mat, list] of builder.parts) {
      if (mat === mats.glow) continue;
      for (const p of list) {
        const bb = p.g.boundingBox || (p.g.computeBoundingBox(), p.g.boundingBox);
        if (bb.max.y < 0.9) continue;
        const hx = (bb.max.x - bb.min.x) / 2, hz = (bb.max.z - bb.min.z) / 2;
        if (Math.max(hx, hz) < 0.12) continue;
        parts.push({ bb, hx, hz, cx: (bb.max.x + bb.min.x) / 2, cz: (bb.max.z + bb.min.z) / 2, round: p.round || p.dome, dome: p.dome });
      }
    }
    const at = [];
    const NONE = -1e3;
    for (let f = 0; f < 4; f++) {
      const D0 = new Float32Array(EW * EH).fill(NONE);
      const sg = f & 1 ? -1 : 1;
      for (const p of parts) {
        const cu = f < 2 ? p.cx : p.cz, hu = f < 2 ? p.hx : p.hz, co = (f < 2 ? p.cz : p.cx) * sg, ho = f < 2 ? p.hz : p.hx;
        if (p.bb.max.y - p.bb.min.y < 0.05) continue;
        const i0 = Math.max(0, Math.ceil((cu - hu + ext / 2) / cw - 0.5)), i1 = Math.min(EW - 1, Math.floor((cu + hu + ext / 2) / cw - 0.5));
        let j0 = Math.max(0, Math.ceil(p.bb.min.y / ch - 0.5)), j1 = Math.min(EH - 1, Math.floor(p.bb.max.y / ch - 0.5));
        if (j1 < j0) { j0 = j1 = Math.max(0, Math.min(EH - 1, Math.floor((p.bb.min.y + p.bb.max.y) / 2 / ch))); }
        for (let i = i0; i <= i1; i++) {
          let o = co + ho, top = j1;
          if (p.round) {
            const t = ((i + 0.5) * cw - ext / 2 - cu) / hu, q = Math.sqrt(Math.max(0, 1 - t * t));
            o = co + ho * q;
            if (p.dome) top = Math.min(j1, Math.floor((p.bb.min.y + (p.bb.max.y - p.bb.min.y) * q) / ch));
          }
          for (let j = j0; j <= top; j++) { const k = j * EW + i; if (o > D0[k]) D0[k] = o; }
        }
      }
      const slot = elevN++, ox = (slot % EC) * EW, oy = Math.floor(slot / EC) * EH;
      at.push([ox, oy]);
      const fall = new Float32Array(EW * EH).fill(EREACH), shed = new Float32Array(EW * EH);
      for (let i = 0; i < EW; i++) {
        let from = 0, amt = 0, lip = NONE;
        for (let j = EH - 1; j >= 0; j--) {
          const k = j * EW + i, o = D0[k];
          if (o === NONE) { amt = 0; continue; }
          const up = j < EH - 1 ? D0[k + EW] : NONE;
          const step = up - o;
          if (up !== NONE && step > 0.06 && step < 2.5) {
            const a = Math.min(1, 0.5 + step * 2.2);
            // A slight lip under a deep one does not stop the water.
            if (amt > 0 && step < 0.12 && lip > up + 0.1 && (from - j) * ch < 2) { from = Math.round((from + j + 1) / 2); amt = Math.max(a, amt * 0.9); lip = up; }
            else { from = j + 1; amt = a; lip = up; }
          } else if (up === NONE || step <= -0.06) amt = 0;
          if (amt > 0) { fall[k] = Math.min(EREACH, (from - j - 0.5) * ch); shed[k] = amt; }
        }
        // Carry each run up into the lip, so filtering leaves no gap under it.
        for (let j = 0; j < EH - 1; j++) {
          const k = j * EW + i;
          if (shed[k] > 0 && fall[k] < ch && !(shed[k + EW] > 0 && fall[k + EW] < ch * 3)) { fall[k + EW] = 0; shed[k + EW] = shed[k]; }
        }
      }
      const R = 4;
      for (let j = 0; j < EH; j++) {
        for (let i = 0; i < EW; i++) {
          const k = j * EW + i, o = D0[k];
          let occ = 0;
          if (o !== NONE) {
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              for (let s = 1; s <= R; s++) {
                const a = i + di * s, b = j + dj * s;
                if (a < 0 || a >= EW || b < 0 || b >= EH) break;
                const q = D0[b * EW + a] - o;
                if (q > 0.1 && q < 3) { occ += (1 - (s - 1) / R) * Math.min(1, q * 2.5) * (dj < 0 ? 0.6 : 1); break; }
              }
            }
          }
          const t = ((oy + j) * S + ox + i) * 4;
          data[t] = (fall[k] / EREACH) * 255;
          data[t + 1] = shed[k] * 255;
          data[t + 2] = Math.min(1, occ * 0.8) * 255;
          data[t + 3] = o === NONE ? 0 : Math.max(1, Math.min(255, ((o + ext / 2) / ext) * 255));
        }
      }
    }
    tex.needsUpdate = true;
    return { ext, at };
  }

  const G_VPARS = 'attribute vec4 bAux; varying vec4 vBAux; varying vec3 vEye; varying vec3 vAx; varying vec3 vAy;';
  const G_VBODY = `vBAux = bAux; vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    vAx = normalize(mat3(modelViewMatrix) * vec3(1.0, 0.0, 0.0)); vAy = normalize(mat3(modelViewMatrix) * vec3(0.0, 1.0, 0.0));`;
  const G_PARS = `
    varying vec4 vBAux; varying vec3 vEye; varying vec3 vAx; varying vec3 vAy;
    uniform sampler2D tWear;
    mat3 bsToView(){ vec3 a = normalize(vAx), b = normalize(vAy); return mat3(a, b, cross(a, b)); }
    float bsLine(float d, float w, float px){ float s = max(px, 0.002); return (1.0 - smoothstep(w - s * 0.5, w + s, abs(d))) * min(1.0, (w * 2.0 + 0.004) / (w * 2.0 + s)); }`;

  // A sky over a darker horizon, so that smooth metal and glass read as such.
  const gEnv = (k) => `
    #if defined( RE_IndirectSpecular ) && defined( USE_ENVMAP )
    {
      vec3 gRef = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
      float gW = 0.03 + material.roughness * 0.5;
      float gSky = smoothstep(-gW, gW + 0.06, gRef.y);
      float gAz = atan(gRef.z, gRef.x);
      float gAround = 0.85 + 0.22 * sin(gAz * 3.0 + gRef.y * 5.0) + 0.12 * sin(gAz * 7.0 - gRef.y * 9.0);
      vec3 gShape = mix(vec3(0.62, 0.54, 0.46), vec3(1.35) * gAround, gSky);
      radiance *= mix(vec3(1.0), gShape, (1.0 - smoothstep(0.5, 0.9, material.roughness)) * ${k});
    }
    #endif`;

  function groundTextures() {
    const X = D.FPAssets.tex, c = X.bldgcast, w = X.bldgwear;
    if (!c || !c.nor || !w || !w.arm || !w.nor) return null;
    return { tCast: { value: c.nor }, tWear: { value: w.arm }, tGrain: { value: w.nor }, tElev: { value: elevAtlas() } };
  }

  function groundSurface(name, o) {
    const U = groundTextures();
    if (!U) return null;
    const f = (v) => v.toFixed(3), kind = o.kind, W = D.FPScars, slab = name === 'slab';
    const pars = `#include <common>
      uniform sampler2D tPlan; uniform sampler2D tGrit; uniform sampler2D tGritS; uniform sampler2D tCast; uniform sampler2D tGrain; uniform sampler2D tElev;
      varying vec3 vObj; varying vec3 vObjN; varying vec4 vPart; varying vec4 vBox; varying vec4 vPlan; varying vec2 vSeed;
      float bh(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float bn(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(bh(i), bh(i + vec2(1,0)), f.x), mix(bh(i + vec2(0,1)), bh(i + vec2(1,1)), f.x), f.y); }
      float bf(vec2 x){ return bn(x) * 0.55 + bn(x * 2.13 + 7.1) * 0.3 + bn(x * 4.37 + 3.3) * 0.15; }
      float bSand; float bAO; float bWear; float bRust;${W ? W.PARS : 'float wFlat = 0.0; float wPaint = 0.0;'}
      ${G_PARS}${W && D.FPSpall ? D.FPSpall.PARS : ''}
      float bsR = 0.8; float bsM = 0.0; float bsSun = 1.0; float bsOcc = 1.0; float bsSpec = 1.0; vec3 bsTilt = vec3(0.0);
      // Profile of a ribbed sheet: 1 on the crest, 0 in the trough.
      float bsRib(float x){ float t = abs(fract(x) - 0.5) * 2.0; return 1.0 - smoothstep(0.2, 0.9, t); }`;

    let body = '';
    if (kind === 0) body = `
      // Formwork panels on broad cast faces, sawn bays on slabs.
      vec2 cellS = ${slab ? 'vec2(2.5, 2.5)' : 'vec2(2.4, 1.2)'};
      float span = abs(bN.y) > 0.7 ? min(vBox.z, vBox.w) * 2.0 : (abs(bN.x) > abs(bN.z) ? vBox.w : vBox.z) * 2.0;
      float cast_ = boxed ? smoothstep(1.6, 2.2, span) * (${slab ? '1.0' : 'smoothstep(1.6, 2.4, tall) * bSide'}) : 0.0;
      ${slab ? 'if (bSide > 0.5) { cellS = vec2(2.5, 8.0); }' : ''}
      vec2 fp0 = vec2(gm.x, gm.y - vPart.z * 1.7 * ${f(o.uv)});
      fp0.x -= vPart.z * 3.1 * ${f(o.uv)};
      ${slab ? '' : 'fp0.y -= 0.2;'}
      // Joints sit a little back in the face.
      vec2 pq = fp0 - gV.xy * 0.012 * cast_ * close;
      vec2 pc = floor(pq / cellS), pf = (fract(pq / cellS) - 0.5) * cellS;
      float pr = bh(pc + vPart.z * 17.0);
      vec2 jd = cellS * 0.5 - abs(pf);
      ${slab ? 'if (bSide > 0.5) jd.y = 9.0;' : ''}
      float sc = ${slab ? '0.24' : '0.3'};
      vec2 cuv = gm * sc + vSeed * 0.13;
      vec3 cA = textureGrad(tCast, cuv + cast_ * vec2(pr * 7.3, pr * 3.1), gdx * sc, gdy * sc).rgb;
      if (cast_ < 0.5) {
        // Elsewhere two layings of the scan trade places, so it never repeats.
        vec3 cB = textureGrad(tCast, vec2(-cuv.x, cuv.y) * 0.73 + 0.41, vec2(-gdx.x, gdx.y) * sc * 0.73, vec2(-gdy.x, gdy.y) * sc * 0.73).rgb;
        cB.r = 1.0 - cB.r;
        cA = mix(cA, cB, smoothstep(0.42, 0.58, macro));
      }
      float tone = cA.b - 0.5;
      float lum = 1.0 + tone * 1.5;
      vec3 detail = vec3(clamp(1.0 + tone * 1.2, 0.65, 1.35));
      vec2 nb = (cA.rg - 0.5) * 2.0 * 0.9 * (0.45 + 0.55 * mid);
      vec3 col = base * detail * (0.94 + vPart.z * 0.12);
      col *= 1.1 + macro * 0.32;
      col *= 1.0 + (meso - 0.5) * 0.32 + mot * 0.55;
      col = mix(col, col * vec3(1.05, 1.0, 0.93), smoothstep(0.4, 0.7, meso));
      col = mix(col, vec3(dot(col, vec3(0.333))) * vec3(1.02, 1.0, 0.98), 0.12 * smoothstep(0.55, 0.8, macro + mot));
      bsR = clamp(0.86 + tone * 0.5 - mot * 0.4, 0.7, 1.0);
      float under = 9.0; // metres below the nearest joint above
      if (cast_ > 0.0) {
        col *= mix(1.0, 0.93 + pr * 0.14, cast_);
        nb += (vec2(pr, fract(pr * 13.7)) - 0.5) * 0.05 * cast_;
        float jw = ${slab ? '0.014' : '0.009'};
        float jx = bsLine(jd.x, jw, px), jy = bsLine(jd.y, jw, px);
        float joint = max(jx, jy) * cast_;
        col *= 1.0 - joint * ${slab ? '0.5' : '0.3'};
        bsOcc *= 1.0 - joint * 0.4;
        float bw = 0.035 + px;
        vec2 bev = (1.0 - smoothstep(0.0, bw, jd)) * sign(pf) * cast_ * mid;
        nb += bev * 0.4;
        bsR = mix(bsR, 1.0, joint);
        ${slab ? '' : `
        under = mix(9.0, jd.y * step(0.0, pf.y) + (cellS.y * 0.5 - pf.y) * step(pf.y, -0.0001), cast_);
        // Holes left by the form ties.
        vec2 th = abs(pf) - vec2(0.6, 0.3);
        float tr = length(th);
        float hole = (1.0 - smoothstep(0.016, 0.024 + px, tr)) * cast_ * near;
        float lipH = (1.0 - smoothstep(0.03, 0.05 + px, tr)) * cast_ * near;
        col *= 1.0 - hole * 0.4 - (lipH - hole) * 0.08;
        nb -= th * sign(pf) / max(tr, 1e-3) * (lipH - hole * 0.5) * 0.5;
        bsOcc *= 1.0 - hole * 0.6;
        float tieRun = (1.0 - smoothstep(0.01, 0.05 + px, abs(th.x))) * step(abs(pf.y) , 0.3) * step(0.0, pf.y) * (1.0 - smoothstep(0.0, 0.3, 0.3 - pf.y)) * step(0.5, fract(pr * 5.1 + sign(pf.x) * 0.3));
        col *= mix(vec3(1.0), vec3(0.72, 0.6, 0.5), tieRun * cast_ * near * 0.8);`}
      }`;
    else if (kind === 1) body = `
      // Ribbed sheet, lapped in lengths.
      float drum = (!boxed && vBox.z < -0.5 && abs(vBox.z + vBox.w) < 0.05) ? 1.0 : 0.0;
      float formed = (boxed || drum > 0.5 || (vBox.z == 0.0 && vPlan.z > 0.5 && vPart.w == 0.0)) ? 1.0 : 0.0;
      float ribs = 4.0; // per metre; twelve to a turn of the old texture
      float ribK = formed * (1.0 - smoothstep(0.035, 0.1, px));
      float depth = 0.02 * ribK;
      float rx = gm.x;
      if (ribK > 0.0) {
        // Walk down into the troughs.
        float hgt = 1.0, prev = 1.0, hit = 0.0;
        for (int i = 1; i <= 6; i++) {
          float t = float(i) / 6.0;
          float s = bsRib((gm.x - gV.x * depth * t) * ribs);
          if (s >= 1.0 - t) { float a = prev - (1.0 - t + 1.0 / 6.0), b = s - (1.0 - t); hit = t - (1.0 / 6.0) * b / max(b - a, 1e-4); break; }
          prev = s; hit = t;
        }
        rx = gm.x - gV.x * depth * hit;
      }
      float ph = rx * ribs;
      float crest = bsRib(ph);
      float slope = (bsRib(ph + 0.04) - bsRib(ph - 0.04)) / 0.08 * ribs * 0.02;
      float crestM = mix(0.5, crest, ribK);
      // Shade one rib throws on the next.
      float sh1 = bsRib(ph + gL.x * 0.03 * (1.0 - crest) * ribs);
      bsSun = mix(1.0, 1.0 - 0.4 * clamp((sh1 - crest) * 1.6, 0.0, 1.0), ribK * step(0.0, gLn));
      vec2 nb = vec2(-slope * 1.2 * ribK, 0.0);
      bsOcc = mix(1.0, 0.85 + 0.15 * crest, ribK);

      float colI = floor(gm.x);
      float course = boxed ? 3.0 : 2.0;
      vec2 sh2 = vec2(gm.x, (gm.y + (boxed ? bh(vec2(colI, 3.0)) * 2.0 : 0.6)) / course);
      float sheet = bh(floor(sh2) + vPart.z * 31.0);
      float lapped = formed * (1.0 - smoothstep(0.1, 0.3, px));
      float lapY = fract(sh2.y) * course;          // above the lower edge of this sheet
      float lapX = min(fract(sh2.x), 1.0 - fract(sh2.x));
      float under = mix(9.0, course - lapY, formed);
      vec2 nbw = (texture2D(tCast, gm * 0.07 + sheet).rg - 0.5) * 0.25;
      nb += nbw + (vec2(sheet, fract(sheet * 7.7)) - 0.5) * 0.08 * lapped;
      float lap = bsLine(min(lapY, course - lapY), 0.012, px) * lapped * (boxed ? 0.5 : 0.8);
      float seam = bsLine(lapX, 0.008, px) * lapped * 0.6;
      nb.y -= (1.0 - smoothstep(0.0, 0.04 + px, lapY)) * 0.6 * lapped * mid;
      float lum = 1.0 + gr * 1.2;
      vec3 detail = vec3(clamp(1.0 + gr * 0.8 + (crestM - 0.5) * 0.25, 0.6, 1.4));
      vec3 col = base * detail * (0.98 + vPart.z * 0.12 - 0.14 * smoothstep(0.12, 0.2, bl)) * mix(0.93, 1.0, ribK);
      col *= mix(1.0, 0.9 + sheet * 0.2, lapped);
      col *= 0.95 + macro * 0.24;
      col *= 1.0 + (crestM - 0.5) * 0.12;
      col *= 1.0 - lap * 0.5 - seam * 0.4;
      // Fasteners along each lap.
      float bolt = (1.0 - smoothstep(0.012, 0.018 + px, length(vec2((fract(gm.x * 2.0) - 0.5) * 0.5 - 0.125, lapY - 0.07)))) * lapped * close;
      col = mix(col, vec3(0.05), bolt * 0.8);
      // Sun fades the paint; crests chalk first.
      float fade = clamp(smoothstep(0.4, 0.75, meso * 0.6 + macro * 0.4 + mot * 0.5) * 0.8 + (crestM - 0.5) * 0.3 + (sheet - 0.5) * 0.3 * lapped, 0.0, 1.0);
      col = max(mix(vec3(dot(col, vec3(0.333))), col, 1.2), 0.0);
      col = mix(col, vec3(bl) * vec3(1.08, 1.0, 0.9) * 1.1, fade * 0.28);
      bsR = mix(0.42, 0.62, fade) + gr * 0.2 + (sheet - 0.5) * 0.1;
      bsM = 0.15 * (1.0 - fade * 0.6);
      bsSpec = 1.3;`;
    else body = `
      float under = 9.0;
      float lum = 1.0 + gr * 0.9;
      vec3 detail = vec3(clamp(lum, 0.7, 1.3));
      vec3 gn = texture2D(tGrain, gm * 0.7 + vPart.z).rgb - 0.5;
      vec2 nb = gn.rg * 0.18 * mid;
      float darkK = 1.0 - smoothstep(0.025, 0.05, bl);
      // Bare steel reflects most of what falls on it.
      vec3 col = base * mix(3.6, 2.2, darkK) * detail * (0.92 + vPart.z * 0.16);
      col = mix(col, vec3(dot(col, vec3(0.333))), 0.3);
      bsR = clamp(0.38 + gr * 0.3 + mot * 0.4 + (vPart.z - 0.5) * 0.1, 0.24, 0.7);
      bsM = mix(0.8, 0.35, darkK);
      // Broad dark panels are slatted: roller shutters and louvres.
      float span = (abs(bN.x) > abs(bN.z) ? vBox.w : vBox.z) * 2.0;
      if (boxed && darkK > 0.5 && bSide > 0.5 && ((span > 4.0 && tall > 2.5) || (span > 1.0 && span < 2.2 && abs(tall - 0.7) < 0.02))) {
        float pitch = tall > 2.5 ? 0.16 : 0.1;
        float k = 1.0 - smoothstep(0.02, 0.06, px);
        float s = fract((vObj.y - gV.y * 0.015) / pitch);
        nb.y += (0.5 - s) * 1.4 * k;
        float gap = bsLine(min(s, 1.0 - s) * pitch, 0.008, px) * k;
        col = col * 1.5 * (1.0 - gap * 0.7);
        bsOcc *= 1.0 - gap * 0.6;
        bsR = 0.45 + gr * 0.4; bsM = 0.6;
      }`;

    const color = `#include <color_fragment>
      vec3 bN = normalize(vObjN);
      float bTop = smoothstep(0.35, 0.9, bN.y);
      float bSide = 1.0 - smoothstep(0.35, 0.9, abs(bN.y));
      vec2 sp = vec2(vObj.x * 0.83 + vObj.z * 1.19, vObj.y + vObj.z * 0.71 - vObj.x * 0.6);
      vec2 sq = sp + vSeed;
      vec2 gm = vMapUv * ${f(o.uv)};
      vec2 gdx = dFdx(gm), gdy = dFdy(gm);
      float px = max(length(gdx), length(gdy));
      float near = 1.0 - smoothstep(0.03, 0.12, px);
      float mid = 1.0 - smoothstep(0.02, 0.08, px);
      float close = 1.0 - smoothstep(0.008, 0.025, px);

      // The frame of the face, in the model's space.
      vec3 dpx = dFdx(vObj), dpy = dFdy(vObj);
      float gdet = gdx.x * gdy.y - gdy.x * gdx.y;
      gdet = abs(gdet) < 1e-12 ? 1e-12 : gdet;
      vec3 gT = (dpx * gdy.y - dpy * gdx.y) / gdet, gB = (dpy * gdx.x - dpx * gdy.x) / gdet;
      gT -= bN * dot(gT, bN); gB -= bN * dot(gB, bN);
      gT = dot(gT, gT) > 1e-8 ? normalize(gT) : vec3(1.0, 0.0, 0.0);
      gB = dot(gB, gB) > 1e-8 ? normalize(gB) : vec3(0.0, 1.0, 0.0);
      vec3 V = normalize(vEye - vObj);
      vec2 gV = vec2(dot(V, gT), dot(V, gB)) / max(dot(V, bN), 0.3);
      mat3 toV = bsToView();
      vec3 L = directionalLights[0].direction * toV;
      float gLn = dot(L, bN);
      vec2 gL = vec2(dot(L, gT), dot(L, gB)) / max(gLn, 0.2);

      vec3 wA = texture2D(tWear, sq * 0.071).rgb;
      vec3 wB = texture2D(tWear, gm * 0.29 + vPart.z * 3.7 + vSeed * 0.1).rgb;
      float macro = clamp(0.5 + (wA.b - 0.5) * 0.9 + (bn(sq * 0.22) - 0.5) * 0.6, 0.0, 1.0);
      float meso = bn(sq * 0.9 + 17.0) * 0.65 + bn(sq * 2.1 + 4.0) * 0.35;
      float mot = wB.b - 0.5;
      float flake = wB.g;
      vec3 grit = vec3(mot, mot * 0.6, wB.r - 0.3) * 0.6;
      float gr = texture2D(tGrain, gm * 0.53 + 0.37).b - 0.5;
      float fine = gr * 0.5;

      vec3 base = diffuseColor.rgb;
      float bl = dot(base, vec3(0.333));
      float y = vObj.y + vPart.w;
      float h = y - 0.8;
      float fromBot = vObj.y - vPart.x, fromTop = vPart.y - vObj.y, tall = vPart.y - vPart.x;
      float big = smoothstep(0.8, 2.5, tall);
      bool boxed = vBox.z > 0.0;
      vec2 ex = abs(vBox.zw) - abs(vBox.xy);
      float ey = min(fromBot, fromTop);
      float e3a = min(ex.x, min(ex.y, ey)), e3c = max(ex.x, max(ex.y, ey));
      float edgeD = boxed ? ex.x + ex.y + ey - e3a - e3c : ey;
      float thin = min(min(vBox.z, vBox.w) * 2.0, tall);
      ${body}
      ${W && kind < 2 ? W.PAINT : ''}

      // What stands out from the wall around this point.
      vec4 el = textureLod(tElev, vBAux.xy, 0.0);
      float seen = vBAux.w * step(0.0, vObj.y) * step(vObj.y, 15.5) * (1.0 - smoothstep(0.35, 0.7, (el.a - vBAux.z) * 24.0));
      float ledgeD = el.r * ${f(EREACH)}, ledge = el.g * seen;

      // Water runs off every ledge and the head of each mass.
      float along = gm.x + vSeed.x;
      float r1 = textureGrad(tWear, vec2(along * 0.16, (y + ledgeD) * 0.013 + vPart.z), gdx * vec2(0.16, 0.0), gdy * vec2(0.16, 0.0)).r;
      float r2 = textureGrad(tWear, vec2(along * 0.23 + 0.3, vPart.z * 1.7 + 0.2), gdx * vec2(0.23, 0.0), gdy * vec2(0.23, 0.0)).r;
      float r3 = textureGrad(tWear, vec2(along * 0.21 + 0.6, (gm.y + under) * 0.37), gdx * vec2(0.21, 0.0), gdy * vec2(0.21, 0.0)).r;
      float grp = smoothstep(0.25, 0.7, bn(vec2(along * 0.8, vPart.z * 9.0 + 2.0)));
      float topD = vPlan.w > 0.0 && vObj.y < vPlan.w ? vPlan.w - vObj.y : fromTop;
      float reachT = (0.6 + 6.0 * r1 * (0.4 + 0.6 * r1) * (0.5 + grp)) * (0.4 + 0.6 * big);
      float runT = (1.0 - smoothstep(reachT * 0.25, reachT, topD + mot * 0.4)) * (0.35 + 0.65 * smoothstep(0.1, 0.5, r1)) * (0.35 + 0.65 * big);
      float reachL = 0.15 + 4.0 * r2 * r2 * (0.5 + 0.7 * grp);
      float runL = (1.0 - smoothstep(reachL * 0.35, reachL, ledgeD + mot * 0.3)) * ledge * (0.25 + 0.75 * smoothstep(0.3, 0.7, r2));
      float reachJ = 0.1 + ${kind === 0 ? '0.9' : '2.2'} * r3 * r3 * (0.3 + grp);
      float runJ = (1.0 - smoothstep(reachJ * 0.2, reachJ, under)) * smoothstep(0.15, 0.6, r3);
      float run = max(runT, runL) * bSide;
      float stain = clamp(max(run, runJ * bSide * 0.45), 0.0, 1.0) * (0.75 + mot * 0.8 + gr * 0.6);
      stain = clamp(stain, 0.0, 1.0) * (1.0 - wPaint * 0.5);
      col *= mix(vec3(1.0), vec3(0.44, 0.4, 0.36), stain * ${f(Math.min(1, o.stain * 1.05))});
      ${kind === 0 ? `
      // Pale lime leached out under some ledges.
      float lime = runL * smoothstep(0.7, 0.9, r3) * bSide * (1.0 - wPaint);
      col = mix(col, col * 1.2 + 0.01, lime * 0.3);` : ''}

      // Rust.
      float aa = 0.02 + px * 2.0;
      ${kind === 0 ? 'bRust = 0.0;' : kind === 1 ? `
      float lowEdge = (1.0 - smoothstep(0.0, 0.35, lapY)) * lapped;
      float rustF = flake * 0.6 + run * 0.15 + runJ * 0.2 + lowEdge * 0.2 + (macro - 0.5) * 0.5 + (crestM - 0.5) * -0.06 + (sheet - 0.5) * 0.2 * lapped + 0.14;
      float spots = smoothstep(0.93 - aa, 0.93 + aa, rustF) * (1.0 - wPaint * 0.8);
      float bleed = clamp(max(runJ * 0.8, run * 0.6) * smoothstep(0.35, 0.7, meso + (sheet - 0.5) * 0.4), 0.0, 1.0) * bSide * (1.0 - wPaint * 0.6);
      vec3 rustC = mix(vec3(0.17, 0.09, 0.05), vec3(0.11, 0.06, 0.035), clamp(0.5 + gr * 2.0, 0.0, 1.0));
      col = mix(col, rustC * 1.2, bleed * 0.35);
      col = mix(col, rustC * (1.0 + gr), spots * 0.65);
      bRust = max(spots, bleed * 0.5);` : `
      float rustF = flake * 0.7 + 0.25 + run * 0.2 + (macro - 0.5) * 0.4 + (1.0 - smoothstep(0.0, 1.0, h)) * 0.12;
      bRust = smoothstep(0.97 - aa * 2.0, 1.03 + aa * 2.0, rustF) * 0.7 * (1.0 - darkK);
      col = mix(col, vec3(0.13, 0.06, 0.03) * (1.0 + gr * 1.5), bRust);`}

      // Worn arrises.
      float solid = (boxed ? 1.0 : 0.0) * smoothstep(0.12, 0.3, thin) * smoothstep(0.9, 0.98, max(abs(bN.x), max(abs(bN.y), abs(bN.z))));
      float ew = min(${kind === 0 ? '0.08 + 0.16 * meso' : '0.03 + 0.05 * meso'}, 0.25 * thin);
      float bite = 1.0 - edgeD / max(ew, 0.01) + (flake - 0.7) * 1.3;
      float soft = 0.06 + px / max(ew, 0.02);
      bWear = smoothstep(0.35 - soft, 0.35 + soft, bite) * solid * (1.0 - smoothstep(ew, ew * 2.5, edgeD));
      ${kind === 0 ? `
      vec3 agg = textureGrad(tGrain, gm * 1.1, gdx * 1.1, gdy * 1.1).rgb - 0.5;
      vec3 raw = mix(col, mix(base, vec3(bl), 0.3) * (1.15 + agg.b * 1.0), 0.7);
      float lipW = smoothstep(0.2, 0.35, bite) * (1.0 - bWear) * solid * (1.0 - smoothstep(ew, ew * 2.5, edgeD)) * mid;
      col *= 1.0 - lipW * 0.15;
      col = mix(col, raw, bWear * 0.8);
      nb = mix(nb, agg.rg * 1.6 * mid, bWear);
      bsR = mix(bsR, 1.0, bWear);` : `
      float old = smoothstep(0.55, 0.75, meso + mot);
      vec3 bare = mix(vec3(0.42, 0.4, 0.38), vec3(0.14, 0.065, 0.03), old) * (1.0 + gr);
      col = mix(col, bare, bWear * 0.85);
      bsM = mix(bsM, mix(0.9, 0.0, old), bWear); bsR = mix(bsR, mix(0.32, 0.9, old), bWear);`}
      // Edges are never knife sharp: bend the shading over them so they catch light.
      vec3 bend = vec3(0.0);
      if (boxed) {
        float bw2 = min(0.06, thin * 0.3) + px;
        vec3 e3 = vec3(ex.x, ey, ex.y);
        vec3 s3 = vec3(sign(vBox.x), fromTop < fromBot ? 1.0 : -1.0, sign(vBox.y));
        vec3 k3 = (1.0 - smoothstep(0.0, bw2 + 0.04, e3)) * (1.0 - abs(bN));
        bend = k3 * s3 * ${kind === 0 ? '0.35' : '0.6'} * mid;
      }

      // Grime splashed up from the ground.
      float grime = (1.0 - smoothstep(0.0, 1.8 + meso * 1.6, max(h, 0.0) + (flake - 0.5) * 0.5)) * bSide * (h < -0.02 ? 0.35 : 1.0);
      col *= mix(vec3(1.0), vec3(0.64, 0.58, 0.52), grime * 0.75);
      float foot = (1.0 - smoothstep(0.0, 0.4 + meso * 0.7, fromBot + mot * 0.5)) * bSide * big;
      col *= 1.0 - foot * 0.18;

      // Sand.
      vec2 plan = texture2D(tPlan, vPlan.xy).rg * vPlan.z;
      float onSlab = 1.0 - smoothstep(1.0, 1.6, y);
      float driftH = 0.25 + 1.15 * smoothstep(0.3, 0.75, bn(vec2(sq.x * 0.28, 5.0)) * 0.7 + bn(vec2(sq.x * 0.7, 9.0)) * 0.3);
      vec3 grain = texture2D(tGritS, gm * 0.45).rgb;
      float gl = dot(grain, vec3(0.333));
      float hs = h < -0.02 && vPart.x < 0.5 ? (y - 0.1) * 1.5 + 0.4 : h;
      float heap = (1.0 - smoothstep(driftH * 0.25, driftH * 1.1, hs + (meso - 0.5) * 0.5 + mot * 0.5 + gr * 0.4)) * bSide * 0.75;
      float rim = boxed ? 1.0 - smoothstep(0.0, 1.6, min(ex.x, ex.y)) : 0.0;
      float lie = smoothstep(0.36, 0.74, macro * 0.6 + meso * 0.35 + plan.g * 0.8 * onSlab + rim * 0.2 + (flake - 0.5) * 0.1 + mot * 0.1 - 0.1) * bTop;
      float film = (bTop * 0.2 + (1.0 - smoothstep(0.0, 3.0, h)) * ${kind === 0 ? '0.22' : '0.14'}) * (0.5 + meso);
      bSand = clamp(max(max(heap, lie * mix(0.6, 0.85, onSlab)), film) * ${f(o.dust)}, 0.0, 0.9);
      vec3 sandC = vec3(0.46, 0.335, 0.21) * (0.92 + (meso - 0.5) * 0.35 + gr * 0.5) * clamp(1.0 + (gl - 0.23) * 2.0, 0.75, 1.25);
      col = mix(col, sandC, bSand);
      ${W ? (D.FPSpall || W).DAMAGE(kind) : ''}

      bAO = 1.0 - smoothstep(0.0, 0.45, plan.r) * 0.65 * onSlab * bTop - plan.g * 0.3 * onSlab * bTop;
      bAO *= mix(0.7, 1.0, smoothstep(-0.1, 1.8, h) + (1.0 - bSide) * (1.0 - smoothstep(-0.1, 1.8, h)));
      bAO *= 1.0 - 0.35 * smoothstep(0.3, 0.9, -bN.y);
      ${slab ? 'bAO = mix(bAO, mix(0.72, 1.0, smoothstep(-0.2, 0.8, y)), bSide);' : ''}
      float nook = el.b * seen;
      bAO *= 1.0 - nook * 0.25;
      float keep = 1.0 - max(wFlat, bSand * 0.75);
      bsTilt = (gT * nb.x + gB * nb.y) * keep * (1.0 - wPaint * 0.3) + bend;
      bsSun = mix(1.0, bsSun, keep); bsOcc = mix(1.0, bsOcc, 0.4 + 0.6 * keep);
      bsR = mix(bsR, 0.95, max(bSand, bRust)); bsR = mix(bsR, 0.95, max(wFlat, wPaint));
      bsR = max(bsR, mix(0.65, ${kind === 2 ? '0.3' : '0.25'}, mid));
      bsM *= (1.0 - max(bSand, bRust)) * (1.0 - max(wFlat, wPaint));
      ${kind === 2 ? '// Where damage dulls the steel its bright reflectance no longer applies.\n      col *= mix(1.0, 0.45, clamp(max(wFlat, bSand * 0.6), 0.0, 1.0));' : ''}
      diffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6) * mix(1.0, bsOcc, 0.5);`;
    return {
      uniforms: U, vpars: G_VPARS, vbody: G_VBODY,
      frag: {
        common: pars,
        map_fragment: '',
        color_fragment: color,
        roughnessmap_fragment: 'float roughnessFactor = clamp(bsR, 0.05, 1.0);',
        metalnessmap_fragment: 'float metalnessFactor = bsM;',
        normal_fragment_maps: `normal = normalize(nonPerturbedNormal + bsToView() * bsTilt${W ? ' + mat3(viewMatrix) * wTilt' : ''});`,
        lights_physical_fragment: '#include <lights_physical_fragment>\nmaterial.specularColor *= mix(bsSpec, 1.0, metalnessFactor);',
        lights_fragment_maps: '#include <lights_fragment_maps>' + (kind ? gEnv('1.0') : ''),
        aomap_fragment: `#include <aomap_fragment>
          reflectedLight.indirectDiffuse *= bAO * bsOcc;
          reflectedLight.indirectSpecular *= bAO * bsOcc * ${kind === 0 ? '0.7' : kind === 1 ? '0.95' : '1.25'};
          reflectedLight.directDiffuse *= bsSun;
          reflectedLight.directSpecular *= bsSun * ${kind === 0 ? '0.6' : kind === 1 ? '0.7' : '0.8'} * (1.0 - bSand * 0.6);
          reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(2.5));
          ${W ? 'reflectedLight.indirectDiffuse *= wShade; reflectedLight.indirectSpecular *= wShade * (1.0 - wFlat * 0.7); reflectedLight.directSpecular *= 1.0 - wFlat * 0.7;' : ''}${W && D.FPSpall ? D.FPSpall.AFTER : ''}`,
      },
    };
  }

  /** Windows: a pane set back in a reveal, a dim room behind it and the sky on its face. */
  function groundGlass() {
    const U = groundTextures();
    if (!U) return null;
    return {
      uniforms: { tWear: U.tWear },
      vpars: G_VPARS + ' varying vec3 vGN; flat varying vec2 vGC;',
      vbody: G_VBODY + ` vGN = objectNormal;
        vec3 gT0 = abs(objectNormal.y) > 0.8 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), objectNormal));
        vGC = floor((vec2(dot(position, gT0), position.y) - bAux.xy) * 10.0 + 0.37);`,
      frag: {
        common: (was) => was + G_PARS + `
          varying vec3 vGN; flat varying vec2 vGC;
          vec3 bsIn = vec3(0.0); vec3 bsN = vec3(0.0); float bsGlass = 1.0; float bsSun = 1.0; float bsR = 0.08; float bsOpen = 1.0; float bsDirt = 0.0; float bsVar = 0.5;`,
        color_fragment: (was) => was + `
          {
            vec3 N = normalize(vGN);
            mat3 toV = bsToView();
            vec3 V = normalize(vEye - vObj);
            vec3 L = directionalLights[0].direction * toV;
            vec3 T = abs(N.y) > 0.8 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), N)), B = cross(N, T);
            bsN = N;
            diffuseColor.rgb = vec3(0.01);
            if (vBAux.z > 0.0) {
              vec2 p = vBAux.xy, hs = vBAux.zw;
              vec2 c = vGC * 0.1;
              float px = max(length(fwidth(p)), 0.002);
              float vn = max(dot(V, N), 0.15);
              vec2 ray = -vec2(dot(V, T), dot(V, B)) / vn;   // travel per metre of depth
              float ln = dot(L, N);
              vec2 lray = vec2(dot(L, T), dot(L, B)) / max(ln, 0.15);
              float dep = 0.16;
              vec2 sr = mix(vec2(-1.0), vec2(1.0), step(0.0, ray));
              vec2 lim = (hs * sr - p) / (sr * max(abs(ray), vec2(1e-4)));
              float tHit = min(lim.x, lim.y);
              if (tHit < dep) {
                // The reveal.
                bool sx = lim.x < lim.y;
                vec2 q = p + ray * tHit;
                bsN = sx ? -T * sr.x : -B * sr.y;
                float k = tHit / dep;
                float n = textureLod(tWear, vec2(q.x + q.y, tHit) * 0.8 + c, 1.0).b;
                diffuseColor.rgb = vec3(0.07, 0.065, 0.06) * (0.7 + n * 0.6);
                bsGlass = 0.0; bsR = 0.85; bsOpen = 1.0 - k * 0.6;
                vec2 out2 = abs(q + lray * tHit) - hs;
                bsSun = 1.0 - smoothstep(-0.01, 0.03, max(out2.x, out2.y));
              } else {
                vec2 q = clamp(p + ray * dep, -hs, hs);
                float panes = hs.x > 3.0 ? 8.0 : max(1.0, floor((hs.x * 2.0 + 0.3) / 1.1 + 0.5));
                float pw = hs.x * 2.0 / panes;
                float pi = min(floor((q.x + hs.x) / pw), panes - 1.0);
                vec2 pf = vec2(mod(q.x + hs.x, pw) - pw * 0.5, q.y);
                float id = wh(vGC + pi * 3.7 + 0.5);
                float id2 = wh(vGC + 11.3); bsVar = id;
                vec2 out2 = abs(q + lray * dep) - hs;
                bsSun = (1.0 - smoothstep(-0.02, 0.03, max(out2.x, out2.y))) * step(0.0, ln);
                vec2 e = hs - abs(q);
                bsOpen = 0.45 + 0.55 * smoothstep(0.0, 0.25, min(e.x, hs.y - q.y + 0.05));
                // Sash.
                float fr = min(e.x, e.y);
                float sash = 1.0 - smoothstep(0.03, 0.035 + px, fr);
                // The room behind.
                vec3 ro = vec3(q, 0.0), rd = vec3(ray, 1.0);
                vec3 lo = vec3(-hs.x - 0.8, -hs.y - 1.3, 0.0), hi = vec3(hs.x + 0.8, hs.y + 0.9, 3.5);
                vec3 tt = (mix(lo, hi, step(0.0, rd)) - ro) / vec3(sr * max(abs(ray), vec2(1e-4)), 1.0);
                float tr = clamp(min(min(tt.x, tt.y), tt.z), 0.0, 3.5);
                vec3 hp = ro + rd * tr;
                float wallK = tt.z <= min(tt.x, tt.y) ? 1.0 : tt.y < tt.x ? (rd.y > 0.0 ? 0.7 : 0.55) : 0.8;
                float fall = 1.0 - hp.z / 5.0;
                float stuff = smoothstep(0.5, 0.6, wn(vec2(hp.x * 1.3 + hp.z, hp.y * 0.8) + id2 * 40.0)) * step(hp.y, 0.1 + id2 * 0.4);
                float rn = wn(vec2(hp.x + hp.z, hp.y) * 2.5 + id2 * 9.0);
                vec3 room = vec3(0.05, 0.045, 0.04) * wallK * fall * (1.0 - stuff * 0.6) * (0.7 + rn * 0.6);
                float lit = step(0.82, id2);
                float lamp = exp(-dot(hp.xy - vec2((id2 - 0.9) * 8.0, hs.y + 0.5), hp.xy - vec2((id2 - 0.9) * 8.0, hs.y + 0.5)) * 0.5);
                room += vec3(0.2, 0.11, 0.045) * lit * (0.08 + lamp * 0.9) * wallK * (1.0 - stuff * 0.6) * (0.6 + rn * 0.6);
                // Some windows have their blinds part drawn.
                float drop = id2 < 0.3 ? mix(0.1, 0.9, fract(id2 * 7.0)) : 0.0;
                vec2 bq = p + ray * (dep + 0.08);
                float blind = step(hs.y - drop * hs.y * 2.0, bq.y) * step(0.01, drop);
                float slat = 0.75 + 0.25 * sin(bq.y * 120.0) * (1.0 - smoothstep(0.005, 0.02, px));
                room = mix(room, vec3(0.06, 0.055, 0.047) * slat * (0.6 + 0.6 * bsSun) + lit * vec3(0.12, 0.07, 0.03), blind);
                vec3 wr = textureLod(tWear, (q + c) * 0.45, clamp(log2(px * 460.0), 0.0, 8.0)).rgb;
                bsDirt = clamp((1.0 - smoothstep(0.0, 0.3, q.y + hs.y)) * 0.5 + (wr.b - 0.5) * 0.8 + wr.r * 0.25, 0.0, 0.8);
                bsIn = room * (1.0 - sash);
                bsN = normalize(N + (T * (id - 0.5) + B * (fract(id * 9.1) - 0.5)) * 0.07 + (T + B) * (wr.b - 0.5) * 0.03);
                bsR = 0.1 + bsDirt * 0.3;
                diffuseColor.rgb = mix(vec3(0.3, 0.24, 0.17) * bsDirt * 0.25, vec3(0.05, 0.05, 0.05), sash);
                bsGlass = 1.0 - sash; bsR = mix(bsR, 0.5, sash);
              }
            }
            ${D.FPSpall ? D.FPSpall.GLASS : ''}
            bsGlass *= 1.0 - gone;
            bsIn *= 1.0 - gone * 0.5;
            diffuseColor.rgb *= 1.0 - gone;
            bsR = mix(bsR, 1.0, gone);
          }`,
        roughnessmap_fragment: 'float roughnessFactor = bsR;',
        metalnessmap_fragment: 'float metalnessFactor = 0.0;',
        normal_fragment_maps: 'normal = normalize(bsToView() * bsN);',
        emissivemap_fragment: (was) => was + '\ntotalEmissiveRadiance += bsIn;',
        lights_physical_fragment: '#include <lights_physical_fragment>\nmaterial.specularColor = mix(material.specularColor, vec3(0.09, 0.1, 0.11) * (0.7 + bsVar * 0.6), bsGlass);',
        lights_fragment_maps: '#include <lights_fragment_maps>' + gEnv('bsGlass'),
        aomap_fragment: `#include <aomap_fragment>
          reflectedLight.directDiffuse *= bsSun; reflectedLight.directSpecular = mix(min(reflectedLight.directSpecular, vec3(1.0)), vec3(0.0), step(0.01, bsGlass)) * bsSun;
          reflectedLight.indirectDiffuse *= bsOpen;
          reflectedLight.indirectSpecular *= bsOpen * (1.0 - gone) * mix(1.0, 1.5, bsGlass);`,
      },
    };
  }

  /** Painted trim: enamel with a sheen, worn through to steel on its edges. */
  function groundTrim() {
    const U = groundTextures();
    if (!U) return null;
    return {
      uniforms: { tWear: U.tWear }, vpars: '', vbody: '',
      frag: {
        common: (was) => was + '\nuniform sampler2D tWear;',
        roughnessmap_fragment: (was) => (D.FPSpall && D.FPScars.TRIM ? was.replace(D.FPScars.TRIM, () => D.FPSpall.TRIM) : was) + `
          vec3 tw = texture2D(tWear, vMapUv * 0.8 + vAux.z).rgb;
          roughnessFactor = clamp(0.4 + (tw.b - 0.5) * 0.6 + tw.r * 0.15, 0.28, 0.7);
          roughnessFactor = mix(roughnessFactor, 0.35, aWear);
          roughnessFactor = mix(roughnessFactor, 1.0, aDust);`,
        lights_physical_fragment: '#include <lights_physical_fragment>\nmaterial.specularColor *= mix(1.8, 1.0, metalnessFactor);',
        lights_fragment_maps: '#include <lights_fragment_maps>' + gEnv('1.0'),
        aomap_fragment: '#include <aomap_fragment>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular * 0.7, vec3(2.0));',
      },
    };
  }

  /** Weathered building surface: stained, streaked, worn at its edges and silted with sand. */
  function buildingSurface(name, set, o) {
    const T = D.FPAssets.tex[set];
    const m = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: T.diff,
      normalMap: T.nor,
      roughnessMap: T.arm,
      roughness: o.rough,
      metalness: o.metal,
      normalScale: new THREE.Vector2(o.ns, o.ns),
    });
    m.userData.uvScale = o.uv;
    m.userData.bldg = true;
    m.userData.wrap = !!o.wrap;
    const f = (v) => v.toFixed(3);
    const kind = o.kind; // 0 concrete, 1 painted sheet, 2 bare steel
    const W = D.FPScars;
    m.userData.kind = kind;
    m.userData.worn = !!W;
    if (W) W.guard(m);
    m.onBeforeCompile = (sh) => {
      if (W) W.uniforms(sh);
      sh.uniforms.tPlan = { value: planAtlas() };
      sh.uniforms.tGrit = { value: D.FPAssets.tex.ww1detail.nor };
      sh.uniforms.tGritS = { value: D.FPAssets.tex.sand.diff };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 bPart; attribute vec4 bBox; attribute vec4 bPlan;
          varying vec3 vObj; varying vec3 vObjN; varying vec4 vPart; varying vec4 vBox; varying vec4 vPlan; varying vec2 vSeed;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vObj = position; vObjN = objectNormal; vPart = bPart; vBox = bBox; vPlan = bPlan;
          vSeed = bPlan.z > 0.5 ? fract(modelMatrix[3].xz * vec2(0.0137, 0.0291)) * 40.0 : vec2(0.0);`);
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D tPlan; uniform sampler2D tGrit; uniform sampler2D tGritS;
          varying vec3 vObj; varying vec3 vObjN; varying vec4 vPart; varying vec4 vBox; varying vec4 vPlan; varying vec2 vSeed;
          float bh(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
          float bn(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(bh(i), bh(i + vec2(1,0)), f.x), mix(bh(i + vec2(0,1)), bh(i + vec2(1,1)), f.x), f.y); }
          float bf(vec2 x){ return bn(x) * 0.55 + bn(x * 2.13 + 7.1) * 0.3 + bn(x * 4.37 + 3.3) * 0.15; }
          float bSand; float bAO; float bWear; float bRust;${W ? W.PARS : ''}`
        )
        .replace('#include <map_fragment>', `
          vec3 bN = normalize(vObjN);
          float bTop = smoothstep(0.35, 0.9, bN.y);
          float bSide = 1.0 - smoothstep(0.35, 0.9, abs(bN.y));
          // Metres across the face; along-wall coordinate stays continuous round corners.
          vec2 sp = vec2(vObj.x * 0.83 + vObj.z * 1.19, vObj.y + vObj.z * 0.71 - vObj.x * 0.6);
          vec2 sq = sp + vSeed;
          float macro = bf(sq * 0.22);
          float meso = bf(sq * 0.9 + 17.0);
          vec2 gm = vMapUv * ${f(o.uv)};
          vec3 grit = texture2D(tGrit, gm * 0.31 + vPart.z).rgb - 0.5;
          float fine = texture2D(tGrit, gm * 1.13 + 0.37).g - 0.5;
          ${kind === 0 ? `
          vec3 txA = texture2D(map, vMapUv).rgb;
          vec3 txB = texture2D(map, vec2(-vMapUv.x, vMapUv.y) * 0.61 + vec2(0.37, 0.11)).rgb;
          vec3 tx = mix(txA, txB, smoothstep(0.4, 0.6, macro) * 0.7);` : 'vec3 tx = texture2D(map, vMapUv).rgb;'}`)
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float lum = dot(tx, vec3(0.299, 0.587, 0.114)) / ${f(o.mean)};
           vec3 detail = mix(vec3(lum), tx / ${o.meanRGB ? `vec3(${o.meanRGB.map(f).join(',')})` : f(o.mean)}, ${f(o.chroma)});
           detail = clamp(1.0 + (detail - 1.0) * ${f(o.contrast)}, 0.45, 1.6);
           vec3 base = diffuseColor.rgb;
           float bl = dot(base, vec3(0.333));
           vec3 col = base * detail * (0.93 + vPart.z * 0.14);

           float y = vObj.y + vPart.w;
           float h = y - 0.8;                 // above the slab
           float fromBot = vObj.y - vPart.x, fromTop = vPart.y - vObj.y, tall = vPart.y - vPart.x;
           float big = smoothstep(0.8, 2.5, tall);
           bool boxed = vBox.z > 0.0;
           vec2 ex = abs(vBox.zw) - abs(vBox.xy);
           float ey = min(fromBot, fromTop);
           // Distance to the nearest edge of this face.
           float e3a = min(ex.x, min(ex.y, ey)), e3c = max(ex.x, max(ex.y, ey));
           float edgeD = boxed ? ex.x + ex.y + ey - e3a - e3c : ey;
           float px = max(fwidth(gm.x), fwidth(gm.y));
           float near = 1.0 - smoothstep(0.03, 0.12, px);

           // Sun-bleached and damp patches.
           col *= 0.78 + macro * 0.52;
           col *= 1.0 + (meso - 0.5) * 0.4 + grit.g * 0.6;
           ${kind === 0 ? `
           col = mix(col, col * vec3(1.06, 1.0, 0.92), smoothstep(0.4, 0.7, meso));
           // Faint pour lines of the formwork.
           float pl = abs(fract((y + 0.3) / 1.6) - 0.5) * 1.6;
           float pour = (1.0 - smoothstep(0.01, 0.03 + px, 0.8 - pl)) * bSide * big * near;
           col *= 1.0 - pour * 0.22;` : `
           ${kind === 1 ? `// Each lapped sheet has weathered on its own.
           vec2 sh2 = vec2(gm.x / 1.0, (gm.y + bh(vec2(floor(gm.x), 3.0)) * 2.0) / 3.0);
           float sheet = bh(floor(sh2) + vPart.z * 31.0);
           float lapped = abs(vBox.z) > 0.01 ? 1.0 : 0.0;
           col *= mix(1.0, 0.9 + sheet * 0.2, lapped);
           float lap = abs(fract(sh2.y + 0.5) - 0.5) * 3.0;
           col *= 1.0 - (1.0 - smoothstep(0.015, 0.05 + px, lap)) * 0.3 * lapped * (1.0 - smoothstep(0.08, 0.3, px));` : ''}
           // Faded paint.
           col = mix(col, vec3(bl) * vec3(1.08, 1.0, 0.9) * 1.15, smoothstep(0.42, 0.72, meso * 0.6 + macro * 0.4) * 0.4);`}

           ${W && kind < 2 ? W.PAINT : ''}
           // Run-off hanging from the top of each mass.
           float s1 = bn(vec2(sq.x * 1.7, y * 0.12 + vPart.z * 9.0));
           float s2 = bn(vec2(sq.x * 6.0, y * 0.35 + 3.0));
           float reach = (1.0 + 6.0 * s1 * s1 + 1.5 * s2) * (0.5 + 0.5 * big);
           float drip = vPlan.w > 0.0 && vObj.y < vPlan.w ? vPlan.w - vObj.y : fromTop;
           float run = (1.0 - smoothstep(0.0, reach, drip)) * smoothstep(0.28, 0.68, s1 * 0.6 + s2 * 0.4 + grit.b * 0.6);
           float wash = smoothstep(0.55, 0.9, s1 * 0.55 + s2 * 0.45) * 0.5;
           float stain = clamp(max(run, wash) * bSide * (0.35 + 0.65 * big), 0.0, 1.0);
           col *= mix(vec3(1.0), vec3(0.46, 0.42, 0.38), stain * ${f(o.stain)});

           // Rust bleeds down sheet metal.
           bRust = smoothstep(0.62, 1.0, s1 * 0.45 + s2 * 0.2 + meso * 0.5 + run * 0.25 + grit.g * 0.8 - 0.08) * ${f(o.rust)} * (0.4 + 0.6 * bSide);
           ${W ? 'bRust *= 1.0 - wPaint * 0.6;' : ''}
           col = mix(col, vec3(0.15, 0.09, 0.06) * (0.7 + lum * 0.4), bRust);

           // Chipped arrises.
           float chipN = grit.g * 3.0 + fine * 2.0 + (meso - 0.5);
           float ew = min(0.12 + 0.2 * meso, 0.25 * min(min(vBox.z, vBox.w) * 2.0, tall));
           bWear = (1.0 - smoothstep(0.0, max(ew, 0.01), edgeD + chipN * ew * 0.6)) * (boxed ? 1.0 : 0.0) * smoothstep(0.25, 0.6, min(min(vBox.z, vBox.w) * 2.0, tall) + 0.2);
           ${kind === 0 ? 'col = mix(col, col * 1.25 + 0.01, bWear * 0.6);' : 'col = mix(col, vec3(0.12, 0.1, 0.085) * (0.8 + lum * 0.4), bWear * 0.6);'}

           // Grime splashed up from the ground.
           float grime = (1.0 - smoothstep(0.0, 2.2 + meso * 1.8, max(h, 0.0))) * bSide * (h < -0.02 ? 0.35 : 1.0);
           col *= mix(vec3(1.0), vec3(0.62, 0.56, 0.5), grime * 0.8);
           // Soot in the lee of each part's foot.
           float foot = (1.0 - smoothstep(0.0, 0.5 + meso * 0.8, fromBot)) * bSide * big;
           col *= 1.0 - foot * 0.2;

           // Sand drifted against the walls and over the slab.
           vec2 plan = texture2D(tPlan, vPlan.xy).rg * vPlan.z;
           float onSlab = 1.0 - smoothstep(1.0, 1.6, y);
           float driftH = 0.25 + 1.25 * smoothstep(0.3, 0.75, bf(vec2(sq.x * 0.28, 5.0)));
           vec3 grain = texture2D(tGritS, gm * 0.45).rgb;
           float gl = dot(grain, vec3(0.333));
           float hs = h < -0.02 && vPart.x < 0.5 ? (y - 0.1) * 1.5 + 0.4 : h;
           float heap = (1.0 - smoothstep(driftH * 0.3, driftH * 1.05, hs + (meso - 0.5) * 0.6 + fine * 0.6)) * bSide * 0.8;
           float rim = boxed ? 1.0 - smoothstep(0.0, 1.6, min(ex.x, ex.y)) : 0.0;
           float lie = smoothstep(0.36, 0.74, macro * 0.6 + meso * 0.35 + plan.g * 0.8 * onSlab + rim * 0.2 + fine * 0.4 - 0.1) * bTop;
           float film = (bTop * 0.22 + (1.0 - smoothstep(0.0, 3.0, h)) * 0.25) * (0.5 + meso);
           bSand = clamp(max(max(heap, lie * mix(0.6, 0.85, onSlab)), film) * ${f(o.dust)}, 0.0, 0.9);
           vec3 sandC = vec3(0.46, 0.335, 0.21) * (0.92 + (meso - 0.5) * 0.35 + fine * 0.5) * clamp(1.0 + (gl - 0.23) * 2.0, 0.75, 1.25);
           col = mix(col, sandC, bSand);
           ${W ? W.DAMAGE(kind) : ''}

           // Contact shade where masses meet the slab and the slab meets the ground.
           bAO = 1.0 - smoothstep(0.0, 0.45, plan.r) * 0.65 * onSlab * bTop - plan.g * 0.3 * onSlab * bTop;
           bAO *= mix(0.7, 1.0, smoothstep(-0.1, 1.8, h) + (1.0 - bSide) * (1.0 - smoothstep(-0.1, 1.8, h)));
           bAO *= 1.0 - 0.35 * smoothstep(0.3, 0.9, -bN.y);
           ${name === 'slab' ? 'bAO = mix(bAO, mix(0.72, 1.0, smoothstep(-0.2, 0.8, y)), bSide);' : ''}
           diffuseColor.rgb = col * mix(1.0, bAO, 0.6);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           roughnessFactor = clamp(roughnessFactor + (meso - 0.5) * 0.25, ${f(o.minRough)}, 1.0);
           roughnessFactor = mix(roughnessFactor, 1.0, max(bSand, bRust));
           ${W ? 'roughnessFactor = mix(roughnessFactor, 0.95, max(wFlat, wPaint));' : ''}`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
           metalnessFactor *= 1.0 - max(bSand, bRust);
           ${W ? 'metalnessFactor *= 1.0 - max(wFlat, wPaint);' : ''}`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           normal = normalize(mix(normal, nonPerturbedNormal, bSand * 0.7));
           ${W ? 'normal = normalize(mix(normal, nonPerturbedNormal, max(wFlat * 0.5, wPaint * 0.25)) + mat3(viewMatrix) * wTilt);' : ''}`
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           reflectedLight.indirectDiffuse *= bAO; reflectedLight.indirectSpecular *= bAO * ${f(o.spec)};
           reflectedLight.directSpecular *= ${f(o.spec)} * (1.0 - bSand * 0.6);
           ${W ? 'reflectedLight.indirectDiffuse *= wShade; reflectedLight.indirectSpecular *= wShade * (1.0 - wFlat * 0.7); reflectedLight.directSpecular *= 1.0 - wFlat * 0.7;' : ''}`
        );
      if (W) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += wGlow;');
    };
    m.customProgramCacheKey = () => 'surf-' + name;
    if (D.FPSlabWear) D.FPSlabWear.sources[name] = () => groundSurface(name, o);
    if (D.FPUsed) D.FPUsed.sources[name] = () => (D.FPSlabWear ? D.FPSlabWear.surface(groundSurface(name, o), name) : groundSurface(name, o));
    if (D.FPShutters && name === 'bsteel') D.FPShutters.sources[name] = () => { const G = D.FPSlabWear ? D.FPSlabWear.surface(groundSurface(name, o), name) : groundSurface(name, o); return D.FPUsed ? D.FPUsed.surface(G, name) : G; };
    groundOnly(m, () => { let G = D.FPSlabWear ? D.FPSlabWear.surface(groundSurface(name, o), name) : groundSurface(name, o); if (D.FPUsed) try { G = D.FPUsed.surface(G, name, m); } catch (e) { /* as it was */ } if (D.FPShutters) try { G = D.FPShutters.surface(G, name, m); } catch (e) { /* as it was */ } return D.FPDrench ? D.FPDrench.building(G, kind) : G; });
    mats[name] = m;
    return m;
  }

  function initMaterials() {
    armorSurface();
    buildingSurface('wall', 'castwall', { kind: 0, uv: 4.5, rough: 1.15, minRough: 0.8, metal: 0, ns: 1.0, mean: 0.088, meanRGB: [0.108, 0.083, 0.062], chroma: 0.5, contrast: 1.4, stain: 1.0, rust: 0, dust: 1, spec: 0.6 });
    buildingSurface('clad', 'cladding', { kind: 1, wrap: true, uv: 3, rough: 1.15, minRough: 0.6, metal: 0.15, ns: 0.55, mean: 0.19, chroma: 0.3, contrast: 0.75, stain: 0.75, rust: 0.4, dust: 0.85, spec: 0.55 });
    buildingSurface('slab', 'castwall', { kind: 0, uv: 5.5, rough: 1.15, minRough: 0.8, metal: 0, ns: 0.9, mean: 0.088, meanRGB: [0.108, 0.083, 0.062], chroma: 0.4, contrast: 1.3, stain: 0.6, rust: 0, dust: 1, spec: 0.6 });
    buildingSurface('bsteel', 'steel', { kind: 2, wrap: true, uv: 2, rough: 1.2, minRough: 0.55, metal: 0.3, ns: 0.8, mean: 0.065, chroma: 0, contrast: 0.8, stain: 0.5, rust: 0.25, dust: 0.5, spec: 0.7 });
    surface('paint', 'armor', { rough: 0.75, metal: 0.35, uv: 2.5, detail: 0.55, gain: 9, ns: 0.6, dust: 0.45 });
    surface('steel', 'steel', { rough: 0.6, metal: 0.7, uv: 1.2, detail: 0.8, gain: 7, ns: 0.8, dust: 0.3 });
    surface('rubber', 'steel', { rough: 1, metal: 0, uv: 1, detail: 0.3, gain: 7, ns: 0.8, dust: 0.15 });
    surface('concrete', 'concrete', { rough: 1, metal: 0, uv: 6, detail: 0.8, gain: 3.2, ns: 1, dust: 0.3 });
    surface('cloth', 'steel', { rough: 1, metal: 0, uv: 0.6, detail: 0.25, gain: 7, ns: 0.4, dust: 0.2 });
    mats.glass = new THREE.MeshStandardMaterial({ color: 0x0c1418, roughness: 0.08, metalness: 0.9 });
    mats.glass.userData.uvScale = 1;
    mats.glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    mats.glow.userData.uvScale = 1;
    if (D.FPScars) {
      D.FPScars.init(THREE);
      mats.barmor = D.FPScars.worn(mats.armor);
      mats.bglass = D.FPScars.worn(mats.glass, true);
      mats.barmor.userData.worn = mats.bglass.userData.worn = true;
      groundOnly(mats.bglass, groundGlass);
      groundOnly(mats.barmor, () => (D.FPDrench ? D.FPDrench.building(groundTrim(), 'trim') : groundTrim()));
    }
  }

  function palette(owner) {
    const hex = D.Seats && D.Seats.color ? D.Seats.color(owner) : owner === 'player' ? '#4a90d9' : '#c0392b';
    const base = new THREE.Color(hex);
    const C = (c) => new THREE.Color(c);
    const s = (m, c, camo) => ({ m: mats[m], c: C(c), camo: camo || 0 });
    return {
      hull: s('paint', base.clone().lerp(C('#5a5244'), 0.5).multiplyScalar(0.45)),
      hull2: s('paint', base.clone().lerp(C('#3e392f'), 0.6).multiplyScalar(0.35)),
      accent: s('paint', base.clone().lerp(C('#b8a888'), 0.2).multiplyScalar(0.6)),
      steel: s('steel', '#4a4844'),
      wheel: s('steel', '#8a8070'),
      dark: s('steel', '#26241f'),
      rubber: s('rubber', '#1d1b19'),
      glass: s('glass', '#ffffff'),
      cloth: s('cloth', base.clone().lerp(C('#6b5d45'), 0.65)),
      armorI: s('paint', base.clone().lerp(C('#5e5646'), 0.45).multiplyScalar(0.55)),
      skin: s('cloth', '#9a7458'),
      concrete: s('concrete', '#8f806a'),
      concrete2: s('concrete', '#6f6352'),
      bldg: s('paint', base.clone().lerp(C('#7a6c58'), 0.7).multiplyScalar(0.5)),
      spice: s('paint', '#9a4214'),
      armor: s('armor', base.clone().lerp(C('#6a604c'), 0.25).multiplyScalar(0.62), 1),
      armor2: s('armor', base.clone().lerp(C('#3a362c'), 0.45).multiplyScalar(0.48), 0.7),
      plate: s('armor', C('#8a7656').lerp(base, 0.2).multiplyScalar(0.5), 0.3),
      stripe: s('armor', base.clone().lerp(C('#d8ccb0'), 0.08).multiplyScalar(0.8)),
      mark: s('armor', '#c8bca0'),
      hazard: s('armor', '#b8862a'),
      canvas: s('cloth', '#7a6a4c'),
      canvas2: s('cloth', '#5a5040'),
      wall: s('wall', '#a89478'),
      wall2: s('wall', '#85735c'),
      slab: s('slab', '#80725f'),
      clad: s('clad', base.clone().lerp(C('#7d705c'), 0.6).multiplyScalar(0.72)),
      clad2: s('clad', '#7d776c'),
      trim: s('armor', base.clone().lerp(C('#9a8c74'), 0.32).multiplyScalar(0.68)),
      tank: s('clad', '#8f5a38'),
      light: s('glow', base.clone().lerp(C('#ffffff'), 0.4).multiplyScalar(3)),
      warm: s('glow', C('#ffb060').multiplyScalar(3)),
      visor: s('glow', C('#ffb347').multiplyScalar(1.6)),
    };
  }

  function Builder(lift) {
    this.parts = new Map();
    this.lift = lift || 0;
  }

  Builder.prototype.add = function (geo, mat, x, y, z, rx, ry, rz, sx, sy, sz) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    // Bevel faces of extruded parts carry edge wear.
    let wear = this.preWear || null;
    this.preWear = null;
    if (!wear && mat.m.userData.aux && this.bevelAxis != null) {
      const na = g.attributes.normal.array;
      wear = new Float32Array(na.length / 3);
      for (let i = 0; i < wear.length; i++) {
        if (this.bevelAxis === 3) {
          const mx = Math.max(Math.abs(na[i * 3]), Math.abs(na[i * 3 + 1]), Math.abs(na[i * 3 + 2]));
          wear[i] = mx < 0.97 ? 1 : 0;
        } else {
          const a = Math.abs(na[i * 3 + this.bevelAxis]);
          wear[i] = a > 0.15 && a < 0.97 ? 1 : 0;
        }
      }
    }
    this.bevelAxis = null;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x || 0, y || 0, z || 0),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
      new THREE.Vector3(sx || 1, sy || 1, sz || 1)
    );
    const shape = this.shape || 0;
    this.shape = 0;
    g.applyMatrix4(m);
    if (!this.parts.has(mat.m)) this.parts.set(mat.m, []);
    const upright = !rx && !ry && !rz;
    this.parts.get(mat.m).push({ g, c: mat.c, camo: mat.camo, wear, round: (shape === 2 || shape === 3) && upright, dome: shape === 3, arch: shape === 4, boxed: shape === 1 && upright, drip: this.drip || 0, crude: this.crude });
    return this;
  };

  /** Chamfered box: an extruded rounded rectangle with beveled edges. */
  Builder.prototype.box = function (mat, w, h, d, x, y, z, rx, ry, rz, bevel) {
    const b = Math.min(bevel != null ? bevel : 0.04, w / 4, h / 4, d / 4);
    this.shape = 1;
    if (b < 0.008) return this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
    const s = new THREE.Shape();
    const hw = w / 2 - b;
    const hh = h / 2 - b;
    const armor = mat.m.userData.aux;
    if (armor) {
      // Chamfered corners give every edge a bevel that can show wear.
      const c = Math.min(b, hw / 2, hh / 2);
      s.moveTo(-hw + c, -hh);
      s.lineTo(hw - c, -hh);
      s.lineTo(hw, -hh + c);
      s.lineTo(hw, hh - c);
      s.lineTo(hw - c, hh);
      s.lineTo(-hw + c, hh);
      s.lineTo(-hw, hh - c);
      s.lineTo(-hw, -hh + c);
    } else {
      s.moveTo(-hw, -hh);
      s.lineTo(hw, -hh);
      s.lineTo(hw, hh);
      s.lineTo(-hw, hh);
    }
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 1, curveSegments: 1 });
    g.translate(0, 0, -(d - 2 * b) / 2);
    this.bevelAxis = armor ? 3 : null;
    return this.add(g, mat, x, y, z, rx, ry, rz);
  };
  Builder.prototype.cyl = function (mat, rt, rb, h, x, y, z, rx, ry, rz, seg) {
    this.shape = (seg || 16) >= 10 ? 2 : 0;
    return this.add(new THREE.CylinderGeometry(rt, rb, h, seg || 16), mat, x, y, z, rx, ry, rz);
  };
  Builder.prototype.tube = function (mat, r, len, x, y, z, seg) {
    return this.cyl(mat, r, r, len, x, y, z, Math.PI / 2, 0, 0, seg);
  };
  Builder.prototype.axle = function (mat, r, len, x, y, z, seg) {
    return this.cyl(mat, r, r, len, x, y, z, 0, 0, Math.PI / 2, seg);
  };
  Builder.prototype.sphere = function (mat, r, x, y, z, sx, sy, sz) {
    return this.add(new THREE.SphereGeometry(r, 16, 10), mat, x, y, z, 0, 0, 0, sx, sy, sz);
  };
  Builder.prototype.capsule = function (mat, r, len, x, y, z, rx, ry, rz) {
    return this.add(new THREE.CapsuleGeometry(r, len, 4, 10), mat, x, y, z, rx, ry, rz);
  };
  /** Side profile extruded across x. pts are [z, y]. */
  Builder.prototype.profile = function (mat, pts, width, x, bevel) {
    const b = bevel != null ? bevel : 0.06;
    const s = new THREE.Shape();
    pts.forEach((p, i) => (i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1])));
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.01, width - 2 * b), bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 2 });
    g.translate(0, 0, -(width - 2 * b) / 2);
    // rotateY(-PI/2) maps shape +x onto world +z.
    g.rotateY(-Math.PI / 2);
    this.bevelAxis = 0;
    return this.add(g, mat, x || 0, 0, 0);
  };
  /** Top-down outline extruded upward. pts are [x, z]. */
  Builder.prototype.plan = function (mat, pts, height, y, taper) {
    const s = new THREE.Shape();
    pts.forEach((p, i) => (i ? s.lineTo(p[0], -p[1]) : s.moveTo(p[0], -p[1])));
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
    // rotateX(-PI/2): shape -y becomes +z, extrusion becomes +y.
    g.rotateX(-Math.PI / 2);
    if (mat.m.userData.aux) {
      const na = g.attributes.normal.array;
      this.preWear = new Float32Array(na.length / 3);
      for (let i = 0; i < this.preWear.length; i++) {
        const a = Math.abs(na[i * 3 + 1]);
        this.preWear[i] = a > 0.15 && a < 0.97 ? 1 : 0;
      }
    }
    if (taper) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 - taper * Math.max(0, p.getY(i) / height);
        p.setX(i, p.getX(i) * k);
        p.setZ(i, p.getZ(i) * k);
      }
      g.computeVertexNormals();
    }
    return this.add(g, mat, 0, y || 0, 0);
  };
  Builder.prototype.lathe = function (mat, pts, x, y, z, seg) {
    this.shape = 2;
    return this.add(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg || 20), mat, x, y, z);
  };

  Builder.prototype.build = function (name) {
    const grp = new THREE.Group();
    grp.name = name || '';
    for (const [material, list] of this.parts) {
      let n = 0;
      for (const { g } of list) n += g.attributes.position.count;
      const p = new Float32Array(n * 3);
      const nr = new Float32Array(n * 3);
      const uv = new Float32Array(n * 2);
      const col = new Float32Array(n * 3);
      const aux = material.userData.aux ? new Float32Array(n * 4) : null;
      const sc = 1 / material.userData.uvScale;
      const bl = material.userData.bldg;
      const bPart = bl ? new Float32Array(n * 4) : null, bBox = bl ? new Float32Array(n * 4) : null, bPlan = bl ? new Float32Array(n * 4) : null;
      const plan = this.plan2;
      const pane = material === mats.glass && this.plan2;
      const bAux = (bl && this.elev) || pane ? new Float32Array(n * 4) : null;
      let o = 0;
      let pi = 0;
      const crude = [];
      for (const { g, c, camo, wear, round, dome, arch, boxed, drip, crude: drop } of list) {
        if (drop) crude.push([o, g.attributes.position.count]);
        const rnd = (Math.sin(++pi * 91.7 + this.lift * 13.1) * 43758.5453) % 1;
        const pa = g.attributes.position.array;
        const na = g.attributes.normal.array;
        const cnt = g.attributes.position.count;
        p.set(pa, o * 3);
        nr.set(na, o * 3);
        let cx = 0, cz = 0, hx = 0, hz = 0, y0 = 0, y1 = 0, turns = 0;
        if (bl || pane) {
          if (!g.boundingBox) g.computeBoundingBox();
          const bb = g.boundingBox;
          cx = (bb.min.x + bb.max.x) / 2; cz = (bb.min.z + bb.max.z) / 2;
          hx = (bb.max.x - bb.min.x) / 2; hz = (bb.max.z - bb.min.z) / 2;
          y0 = bb.min.y; y1 = bb.max.y;
          // Whole texture repeats round a drum, so the seam closes.
          if (round && hx > 0.5) turns = Math.max(1, Math.round(2 * Math.PI * hx * sc));
        }
        for (let i = 0; i < cnt; i++) {
          const k = i * 3;
          const ax = Math.abs(na[k]);
          const ay = Math.abs(na[k + 1]);
          const az = Math.abs(na[k + 2]);
          // Box projection in object space keeps texel density uniform.
          let u;
          let v;
          if (ax >= ay && ax >= az) {
            u = pa[k + 2];
            v = pa[k + 1];
          } else if (ay >= az) {
            u = pa[k];
            v = pa[k + 2];
          } else {
            u = pa[k];
            v = pa[k + 1];
          }
          uv[(o + i) * 2] = u * sc;
          uv[(o + i) * 2 + 1] = v * sc;
          if (bl) {
            const j = (o + i) * 4;
            // One projection per triangle, so no face is smeared between two.
            const q0 = (i - (i % 3)) * 3;
            const fx = Math.abs(na[q0] + na[q0 + 3] + na[q0 + 6]) / 3, fy = Math.abs(na[q0 + 1] + na[q0 + 4] + na[q0 + 7]) / 3, fz = Math.abs(na[q0 + 2] + na[q0 + 5] + na[q0 + 8]) / 3;
            if (fx >= fy && fx >= fz) { u = pa[k + 2]; v = pa[k + 1]; } else if (fy >= fz) { u = pa[k]; v = pa[k + 2]; } else { u = pa[k]; v = pa[k + 1]; }
            uv[(o + i) * 2] = u * sc;
            uv[(o + i) * 2 + 1] = v * sc;
            if (arch && fx < 0.7) {
              uv[(o + i) * 2] = pa[k] * sc;
              uv[(o + i) * 2 + 1] = Math.atan2(pa[k + 1] - y0, pa[k + 2] - cz) * hz * sc;
            } else if (turns && (dome || fy < 0.7)) {
              const t0 = (i - (i % 3)) * 3;
              const ang = (q) => (Math.hypot(pa[q] - cx, pa[q + 2] - cz) < 1e-3 ? null : Math.atan2(pa[q + 2] - cz, pa[q] - cx));
              let a0 = ang(t0);
              if (a0 === null) a0 = ang(t0 + 3);
              if (a0 === null) a0 = ang(t0 + 6) || 0;
              let a = ang(k);
              if (a === null) a = a0;
              if (a - a0 > Math.PI) a -= 2 * Math.PI; else if (a0 - a > Math.PI) a += 2 * Math.PI;
              uv[(o + i) * 2] = (-a / (2 * Math.PI)) * turns;
              uv[(o + i) * 2 + 1] = (dome ? Math.atan2((pa[k + 1] - y0) * 2, Math.hypot(pa[k] - cx, pa[k + 2] - cz)) * hx * 0.75 : pa[k + 1]) * sc;
            }
            if (!material.userData.wrap) { uv[(o + i) * 2] += Math.abs(rnd) * 3.1; uv[(o + i) * 2 + 1] += Math.abs(rnd) * 1.7; }
            bPart[j] = y0; bPart[j + 1] = y1; bPart[j + 2] = Math.abs(rnd); bPart[j + 3] = this.lift;
            bBox[j] = pa[k] - cx; bBox[j + 1] = pa[k + 2] - cz; bBox[j + 2] = boxed ? hx : dome || arch ? 0 : -Math.max(hx, 0.02); bBox[j + 3] = hz;
            if (plan) {
              const S = PLAN * PLANS;
              bPlan[j] = (plan.ox + ((pa[k] / plan.ext) + 0.5) * PLAN) / S;
              bPlan[j + 1] = (plan.oy + ((pa[k + 2] / plan.ext) + 0.5) * PLAN) / S;
              bPlan[j + 2] = 1;
            }
            bPlan[j + 3] = drip;
          }
          if (bAux) {
            const j = (o + i) * 4, q0 = (i - (i % 3)) * 3;
            const f = sideOf(na[q0] + na[q0 + 3] + na[q0 + 6], (na[q0 + 1] + na[q0 + 4] + na[q0 + 7]) / 3, na[q0 + 2] + na[q0 + 5] + na[q0 + 8]);
            if (f >= 0) {
              const sg = f & 1 ? -1 : 1, al = f < 2 ? pa[k] : pa[k + 2], out = (f < 2 ? pa[k + 2] : pa[k]) * sg;
              if (pane) {
                // Only the broad faces of a pane are windows.
                const hu = f < 2 ? hx : hz;
                if (boxed && hu > (f < 2 ? hz : hx)) {
                  bAux[j] = (al - (f < 2 ? cx : cz)) * (f < 2 ? sg : -sg);
                  bAux[j + 1] = pa[k + 1] - (y0 + y1) / 2; bAux[j + 2] = hu; bAux[j + 3] = (y1 - y0) / 2;
                }
              } else {
                const E = this.elev, [ox, oy] = E.at[f];
                bAux[j] = (ox + ((al / E.ext) + 0.5) * EW) / (EW * EC);
                bAux[j + 1] = (oy + (pa[k + 1] / ETOP) * EH) / (EH * ER);
                bAux[j + 2] = (out + E.ext / 2) / E.ext; bAux[j + 3] = 1;
              }
            }
          }
          col[(o + i) * 3] = c.r;
          col[(o + i) * 3 + 1] = c.g;
          col[(o + i) * 3 + 2] = c.b;
          if (aux) {
            const j = (o + i) * 4;
            aux[j] = wear ? wear[i] : 0.25;
            aux[j + 1] = pa[k + 1] + this.lift;
            aux[j + 2] = Math.abs(rnd);
            aux[j + 3] = camo;
          }
        }
        o += cnt;
        g.dispose();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      if (aux) geo.setAttribute('aux', new THREE.BufferAttribute(aux, 4));
      if (bl) {
        geo.setAttribute('bPart', new THREE.BufferAttribute(bPart, 4));
        geo.setAttribute('bBox', new THREE.BufferAttribute(bBox, 4));
        geo.setAttribute('bPlan', new THREE.BufferAttribute(bPlan, 4));
      }
      if (bAux) geo.setAttribute('bAux', new THREE.BufferAttribute(bAux, 4));
      geo.computeBoundingSphere();
      if (crude.length) geo.userData.crude = crude;
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = material !== mats.glow;
      mesh.receiveShadow = true;
      grp.add(mesh);
    }
    return grp;
  };

  function muzzle(parent, x, y, z) {
    const m = new THREE.Object3D();
    m.name = 'muzzle';
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  function turretGroup(root, y, z) {
    const t = new THREE.Group();
    t.name = 'turret';
    t.position.set(0, y, z);
    root.add(t);
    return t;
  }

  function gunGroup(t, y, z) {
    const gun = new THREE.Group();
    gun.name = 'gun';
    gun.position.set(0, y, z);
    t.add(gun);
    return gun;
  }

  function cannon(gb, P, x, len, r) {
    gb.tube(P.steel, r, len, x, 0, -len / 2, 14);
    gb.tube(P.hull2, r * 1.45, len * 0.35, x, 0, -len * 0.2, 14);
    gb.tube(P.hull2, r * 1.2, len * 0.32, x, 0, -len * 0.74, 14);
    gb.tube(P.dark, r * 1.6, 0.45, x, 0, -len * 0.5, 14);
    gb.tube(P.accent, r * 1.24, 0.12, x, 0, -len * 0.62, 14);
    gb.box(P.dark, r * 3.2, r * 2.6, 0.5, x, 0, -len + 0.2, 0, 0, 0, 0.03);
    for (let i = 0; i < 2; i++) gb.tube(P.dark, r * 1.26, 0.05, x, 0, -len * (0.72 + i * 0.1), 12);
  }

  /** A turned part along the bore. pts are [radius, distance forward of the trunnion], breech first. */
  function turned(gb, mat, pts, x, y, seg) {
    const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg || 12);
    g.rotateX(-Math.PI / 2);
    return gb.add(g, mat, x || 0, y || 0, 0);
  }

  /** Head and guns of a defensive turret. The guns pitch about a trunnion and slide back in their cradles. */
  function emplacement(root, P, y, lrt) {
    const t = turretGroup(root, y, 0);
    const tb = new Builder(y);
    const gunSteel = { m: P.steel.m, c: new THREE.Color('#5a5750'), camo: 0 };
    const bore = { m: P.steel.m, c: new THREE.Color('#0c0b0a'), camo: 0 };
    const iron = { m: P.armor.m, c: new THREE.Color('#1c1a17'), camo: 0 };
    // Race ring between the concrete and the head.
    tb.cyl(iron, 1.75, 1.9, 0.26, 0, 0.1, 0, 0, 0, 0, 20);
    const out = [[-1.0, -1.75], [1.0, -1.75], [1.65, -0.85], [1.65, 1.25], [1.15, 1.9], [-1.15, 1.9], [-1.65, 1.25], [-1.65, -0.85]];
    const H = 1.25, taper = 0.2, y0 = 0.2;
    tb.plan(P.armor, out, H, y0, taper);
    const band = (h) => 1 - (taper * (h - y0)) / H + 0.012;
    for (const s of [-1, 1]) {
      const lean = Math.atan((taper * 1.65) / H);
      tb.box(P.stripe, 0.14, 0.24, 1.8, s * 1.65 * band(0.8), 0.8, 0.2, 0, 0, s * lean, 0.02);
    }
    tb.box(P.armor2, 1.9, 0.6, 0.5, 0, 0.72, 1.95, 0, 0, 0, 0.06);
    // Commander's cupola and a loader's hatch.
    const roof = y0 + H + 0.04;
    tb.cyl(P.armor2, 0.42, 0.48, 0.24, 0.55, roof + 0.1, 0.55, 0, 0, 0, 16);
    tb.cyl(iron, 0.455, 0.47, 0.07, 0.55, roof + 0.13, 0.55, 0, 0, 0, 16);
    tb.cyl(P.plate, 0.36, 0.4, 0.07, 0.55, roof + 0.25, 0.55, 0, 0, 0, 16);
    tb.cyl(P.plate, 0.36, 0.38, 0.08, -0.6, roof + 0.03, 0.45, 0, 0, 0, 14);
    tb.box(P.armor2, 0.34, 0.2, 0.3, -0.6, roof + 0.08, -0.6, 0, 0, 0, 0.03);
    tb.box(iron, 0.24, 0.07, 0.04, -0.6, roof + 0.1, -0.755, 0, 0, 0, 0);
    t.add(tb.build('turretBody'));

    const gy = 0.82, gz = -1.5, len = lrt ? 6.1 : 3.7;
    const gun = gunGroup(t, gy, gz);
    const xs = lrt ? [0] : [-0.46, 0.46];
    const r = lrt ? 0.28 : 0.135;
    gun.userData = { lay: { xs, len, heavy: lrt, reach: -gz } };
    // Mantlet and cradles pitch with the guns but stay put in recoil.
    const cb = new Builder(y + gy);
    const mw = lrt ? 1.25 : 1.75, mr = lrt ? 0.5 : 0.4;
    cb.axle(P.armor2, mr, mw, 0, 0, 0, 16);
    for (const s of [-1, 1]) cb.axle(P.plate, mr * 0.62, 0.12, s * (mw / 2 + 0.04), 0, 0, 14);
    const cl = lrt ? 2.5 : 1.55;
    for (const x of xs) {
      const c = r * 1.55;
      turned(cb, P.armor2, [[c, 0.1], [c, cl * 0.55], [c * 0.9, cl * 0.6], [c * 0.9, cl - 0.08], [c * 0.8, cl], [r * 0.9, cl]], x, 0, 12);
      turned(cb, P.stripe, [[c * 0.9, cl * 0.72], [c * 0.95, cl * 0.73], [c * 0.95, cl * 0.84], [c * 0.9, cl * 0.85]], x, 0, 12);
      // Recoil cylinder over the bore.
      const ry = c + r * 0.42, rr = r * 0.5;
      turned(cb, P.plate, [[rr, 0.2], [rr, cl * 0.9], [rr * 0.6, cl * 0.95], [0, cl * 0.95]], x, ry, 10);
      cb.box(P.armor2, r * 1.1, c + rr, 0.14, x, c * 0.75, -cl * 0.78, 0, 0, 0, 0.02);
    }
    gun.add(cb.build('cradle'));
    for (const x of xs) {
      const gb = new Builder(y + gy);
      const mb = lrt ? 0.75 : 0.46, e = len - mb, k = r * 1.5;
      turned(gb, gunSteel, [[r * 1.15, -0.6], [r * 1.15, cl + 0.5], [r * 1.02, cl + 0.6], [r * 0.92, e - 0.1], [r * 1.05, e], [k, e + 0.06], [k, e + mb * 0.36], [r * 1.0, e + mb * 0.38], [r * 1.0, e + mb * 0.62], [k, e + mb * 0.64], [k, len - 0.04], [k * 0.9, len], [r * 0.62, len]], x, 0, 12);
      const mid = cl + (e - cl) * 0.55;
      turned(gb, P.dark, [[r * 0.9, mid], [r * 1.14, mid + 0.03], [r * 1.14, mid + r], [r * 0.9, mid + r + 0.03]], x, 0, 12);
      turned(gb, bore, [[r * 0.62, len], [r * 0.6, len - 0.3], [0, len - 0.3]], x, 0, 12);
      gun.add(gb.build('barrel'));
    }
    muzzle(gun, xs[0], 0, -len - 0.1);
  }

  function squad(type, owner) {
    const root = new THREE.Group();
    const spots = type === 'saboteur' ? [[0, 0]] : [[-0.7, -0.4], [0.8, 0.6]];
    const soldiers = [];
    for (const [x, z] of spots) {
      const s = D.FPSoldiers.create(owner, type);
      s.holder.position.set(x, 0, z);
      root.add(s.holder);
      soldiers.push(s);
    }
    muzzle(root, -0.5, 1.4, -1.0);
    root.userData = { eye: [0, 1.7, 0], radius: 1.3, height: 1.9, len: 2.5, infantry: true };
    root.soldiers = soldiers;
    // three.js gives each drawn skeleton a bone texture and keeps it until told otherwise.
    // Should the squad be drawn again, three.js makes a new one.
    root.addEventListener('removed', () => root.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose(); }));
    return root;
  }

  function building(P0, type, w, d) {
    const steel = (e) => Object.assign({}, e, { m: mats.bsteel });
    const P = Object.assign({}, P0, { steel: steel(P0.steel), wheel: steel(P0.wheel), dark: steel(P0.dark) });
    const root = new THREE.Group();
    const b = new Builder();
    const hw = w / 2;
    const hd = d / 2;
    let height = 6;
    // Moving machinery built around its own pivot.
    const mover = (kind, x, y, z, rate, fn, tiltX) => {
      const piv = new THREE.Group();
      piv.name = 'mover';
      piv.position.set(x, y, z);
      piv.userData = { kind, rate, x, y, z, ph: x * 1.3 + z };
      const mb = new Builder(y);
      fn(mb);
      const body = mb.build('moverBody');
      if (tiltX) body.rotation.x = tiltX;
      piv.add(body);
      root.add(piv);
      return piv;
    };
    const fan = (x, y, z, r, rate) => mover('spin', x, y, z, rate, (m) => {
      m.cyl(P.dark, r, r, 0.1, 0, 0, 0, 0, 0, 0, 16);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; m.box(P.wheel, r * 1.0, 0.1, r * 0.4, Math.cos(a) * r * 0.5, 0.12, Math.sin(a) * r * 0.5, 0.3, -a, 0, 0); }
    });
    const smoke = [];
    const ways = []; // [side, along, half width, wide]: where a ramp meets the slab in the ground view
    const L = { type, w, d, P, blocks: [], silos: [], huts: [], funnels: [], stacks: [] }; // what stands where, for js/fp/dress.js
    if (type === 'concrete') {
      b.box(P.slab, w - 0.2, 1.6, d - 0.2, 0, -0.6, 0, 0, 0, 0, 0.05);
      root.add(b.build('body'));
      root.userData = { height: 0.3 };
      return root;
    }
    b.box(P.slab, w - 0.6, 2.8, d - 0.6, 0, -0.6, 0, 0, 0, 0, 0.15);
    const base = 0.8;
    // Expansion joints across the foundation.
    for (let x = -hw + 5; x < hw - 1; x += 5) b.box(P.steel, 0.08, 0.02, d - 1, x, base + 0.005, 0, 0, 0, 0, 0);
    for (let z = -hd + 5; z < hd - 1; z += 5) b.box(P.steel, w - 1, 0.02, 0.08, 0, base + 0.005, z, 0, 0, 0, 0);
    const vent = (x, y, z, s) => {
      b.box(P.clad2, s, s * 0.6, s, x, y + s * 0.3, z, 0, 0, 0, 0.05);
      b.cyl(P.dark, s * 0.35, s * 0.35, 0.1, x, y + s * 0.6 + 0.05, z, 0, 0, 0, 12);
    };
    const pipe = (x, y0, y1, z, r) => b.cyl(P.steel, r, r, y1 - y0, x, (y0 + y1) / 2, z, 0, 0, 0, 8);
    // Boxes laid on the walls of a mass. f: 0 +z, 1 -z, 2 +x, 3 -x; u along the wall, o out from it.
    const walls = (cx, cz, hx, hz) => (f, mat, len, h, dep, u, y, o, bev) => {
      const s = f & 1 ? -1 : 1;
      if (f < 2) b.box(mat, len, h, dep, cx + u, y, cz + s * (hz + o), 0, 0, 0, bev || 0);
      else b.box(mat, dep, h, len, cx + s * (hx + o), y, cz + u, 0, 0, 0, bev || 0);
    };
    const leaf = { m: mats.bsteel, c: new THREE.Color('#5d5a50'), camo: 0 };
    // A doorway at human scale: steel leaves set back in a concrete porch under a canopy.
    const door = (W, f, u, y0, dw, dh, deep, hood) => {
      const jw = 0.32, top = y0 + dh;
      W(f, P.dark, dw, dh, deep - 0.3, u, y0 + dh / 2, (deep - 0.3) / 2);
      const leaves = dw > 1.5 ? [-1, 1] : [0];
      const lw = dw / leaves.length - 0.1;
      for (const k of leaves) {
        const lu = u + (k * dw) / 4;
        W(f, leaf, lw, dh - 0.12, 0.06, lu, y0 + dh / 2 - 0.02, deep - 0.28);
        W(f, P.dark, lw * 0.6, 0.4, 0.04, lu, y0 + dh * 0.74, deep - 0.24);
        W(f, P.wheel, 0.06, 0.3, 0.08, lu + (k ? -k : 1) * (lw / 2 - 0.14), y0 + 1.05, deep - 0.22);
      }
      for (const k of [-1, 1]) W(f, P.wall2, jw, dh, deep, u + k * (dw + jw) / 2, y0 + dh / 2, deep / 2, 0.04);
      W(f, P.wall2, dw + 2 * jw, 0.35, deep + 0.04, u, top + 0.175, (deep + 0.04) / 2, 0.04);
      W(f, P.slab, dw + 0.5, 0.16, deep + 0.45, u, y0 + 0.08, (deep + 0.45) / 2);
      if (hood) {
        W(f, P.slab, dw + 1.3, 0.2, deep + hood, u, top + 0.45, (deep + hood) / 2, 0.04);
        W(f, P.trim, dw + 1.34, 0.12, 0.06, u, top + 0.45, deep + hood + 0.02);
      }
      W(f, P.warm, 0.5, 0.1, 0.12, u, top + 0.17, deep + 0.08);
    };
    // Stair head on a roof.
    const stair = (x, y, z, f) => {
      const sx = 3.0, sz = 2.8, sh = 2.7, W = walls(x, z, sx / 2, sz / 2);
      b.box(P.wall, sx, sh, sz, x, y + sh / 2, z, 0, 0, 0, 0.1);
      b.box(P.slab, sx + 0.4, 0.25, sz + 0.4, x, y + sh + 0.1, z, 0, 0, 0, 0.05);
      b.box(P.trim, sx + 0.1, 0.25, sz + 0.1, x, y + sh - 0.35, z, 0, 0, 0, 0);
      W(f, P.dark, 1.2, 2.1, 0.08, 0, y + 1.05, 0.02);
      W(f, leaf, 1.0, 1.95, 0.06, 0, y + 1.0, 0.07);
      W((f + 2) % 4, P.dark, 1.3, 0.5, 0.08, 0, y + 1.6, 0.02);
    };
    // Water tank raised on legs.
    const cistern = (x, y, z, r) => {
      const lift = 1.5, th = r * 1.7;
      for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.box(P.steel, 0.22, lift, 0.22, x + i * r * 0.62, y + lift / 2, z + j * r * 0.62, 0, 0, 0, 0);
      b.box(P.steel, r * 1.7, 0.2, r * 1.7, x, y + lift, z, 0, 0, 0, 0);
      pipe(x, y, y + lift, z, 0.14);
      b.cyl(P.clad2, r, r, th, x, y + lift + 0.1 + th / 2, z, 0, 0, 0, 16);
      for (const k of [0.2, 0.8]) b.cyl(P.dark, r + 0.06, r + 0.06, 0.14, x, y + lift + 0.1 + th * k, z, 0, 0, 0, 16);
      b.cyl(P.clad, 0.15, r + 0.12, r * 0.6, x, y + lift + 0.1 + th + r * 0.3, z, 0, 0, 0, 16);
    };
    // Capped exhaust flue.
    const flue = (x, y, z, h) => {
      b.cyl(P.steel, 0.28, 0.32, h, x, y + h / 2, z, 0, 0, 0, 8);
      b.cyl(P.dark, 0.2, 0.5, 0.3, x, y + h + 0.3, z, 0, 0, 0, 8);
      b.cyl(P.dark, 0.2, 0.2, 0.2, x, y + h + 0.08, z, 0, 0, 0, 8);
    };
    // Louvered plant housing.
    const plant = (x, y, z, sx, sz) => {
      b.box(P.clad2, sx, 1.5, sz, x, y + 0.75, z, 0, 0, 0, 0.06);
      b.box(P.steel, sx + 0.2, 0.15, sz + 0.2, x, y + 1.55, z, 0, 0, 0, 0);
      b.box(P.dark, sx + 0.06, 0.7, sz * 0.7, x, y + 0.8, z, 0, 0, 0, 0);
      b.box(P.dark, sx * 0.7, 0.7, sz + 0.06, x, y + 0.8, z, 0, 0, 0, 0);
      b.cyl(P.dark, Math.min(sx, sz) * 0.32, Math.min(sx, sz) * 0.32, 0.2, x, y + 1.7, z, 0, 0, 0, 12);
    };
    // o.blank leaves one bay of each wall windowless for the building's number;
    // o.doors maps a wall to the bay holding its doorway; o.bare lists walls left plain.
    const block = (bw, bh, bd, x, z, o) => {
      o = o || {};
      const W = walls(x, z, bw / 2, bd / 2);
      const rec = { x, z, bw, bh, bd, faces: [] };
      L.blocks.push(rec);
      // Sloped plinth and main concrete body.
      b.box(P.wall2, bw + 0.5, 1.0, bd + 0.5, x, base + 0.5, z, 0, 0, 0, 0.2);
      b.drip = base + bh * 0.47;
      b.box(P.wall, bw, bh, bd, x, base + bh / 2, z, 0, 0, 0, 0.25);
      b.drip = 0;
      // Clad band with window slits.
      b.box(P.clad, bw + 0.16, bh * 0.3, bd + 0.16, x, base + bh * 0.62, z, 0, 0, 0, 0.06);
      b.box(P.trim, bw + 0.24, 0.3, bd + 0.24, x, base + bh - 0.7, z, 0, 0, 0, 0.04);
      // Parapet and roof deck.
      b.box(P.slab, bw * 0.9, 0.2, bd * 0.9, x, base + bh + 0.1, z, 0, 0, 0, 0.04);
      for (const s of [-1, 1]) {
        b.box(P.wall2, bw + 0.2, 0.5, 0.35, x, base + bh + 0.25, z + s * (bd / 2 - 0.1), 0, 0, 0, 0.05);
        b.box(P.wall2, 0.35, 0.5, bd + 0.2, x + s * (bw / 2 - 0.1), base + bh + 0.25, z, 0, 0, 0, 0.05);
        for (const t of [-1, 1]) b.box(P.wall2, 0.9, bh, 0.9, x + s * (bw / 2 - 0.15), base + bh / 2, z + t * (bd / 2 - 0.15), 0, 0, 0, 0.1);
      }
      const low = bh < 4.5, wy = base + bh * 0.62;
      for (let f = 0; f < 4; f++) {
        if (o.bare && o.bare.includes(f)) continue;
        const len = f < 2 ? bw : bd, n = Math.max(2, Math.floor(len / 4 + 0.25)), bay = len / n;
        for (let i = 1; i < n; i++) W(f, P.wall2, 0.6, bh, 0.6, -len / 2 + i * bay, base + bh / 2, 0.05, 0.08);
        const gate = o.doors && o.doors[f] != null ? (o.doors[f] + n) % n : -1;
        const spare = o.blank ? (gate === 1 ? 0 : 1) : -1;
        const face = (rec.faces[f] = { f, len, n, bay, bays: [] });
        for (let i = 0; i < n; i++) {
          const u = -len / 2 + (i + 0.5) * bay;
          const at = { u, win: [], ww: Math.min(bay - 1.5, 3.4), spare: i === spare, door: null };
          face.bays.push(at);
          if (i === spare) continue;
          if (i === gate) {
            const dh = low ? 2.1 : 2.3, dw = bay > 3.6 ? 1.8 : 1.3;
            // The canopy stays over the slab.
            const room = (f < 2 ? hd - Math.abs(z) - bd / 2 : hw - Math.abs(x) - bw / 2) - 0.4 - 0.65;
            door(W, f, u, base, dw, dh, 0.65, low ? 0 : Math.max(0.2, Math.min(0.6, room)));
            at.door = { dw, dh, hood: low ? 0 : Math.max(0.2, Math.min(0.6, room)) };
            if ((f < 2 ? hd - (f & 1 ? -z : z) - bd / 2 : hw - (f & 1 ? -x : x) - bw / 2) < 5.5) ways.push([f, (f < 2 ? x : z) + u, dw / 2 + 0.3, 0]);
            if (dh + 0.6 > bh * 0.62 - 0.5) continue;
          }
          const ww = Math.min(bay - 1.5, 3.4);
          // Tall masses show a second storey.
          for (const y of bh > 9 ? [wy, base + bh - 1.65] : [wy]) {
            at.win.push(y);
            W(f, P.dark, ww, 0.8, 0.12, u, y, 0.1);
            W(f, P.glass, ww - 0.3, 0.5, 0.14, u, y, 0.12);
            W(f, P.steel, ww + 0.1, 0.1, 0.3, u, y - 0.45, 0.15);
            W(f, P.wall2, ww + 0.3, 0.16, 0.4, u, y + 0.5, 0.2);
            const bars = Math.round(ww / 1.1);
            for (let k = 1; k < bars; k++) W(f, P.dark, 0.08, 0.5, 0.06, u - ww / 2 + (k * ww) / bars, y, 0.2);
          }
        }
      }
      if (!o.roof) {
        vent(x + bw * 0.2, base + bh + 0.2, z - bd * 0.15, Math.min(2.2, bw * 0.2));
        vent(x - bw * 0.22, base + bh + 0.2, z + bd * 0.12, Math.min(1.6, bw * 0.15));
        b.axle(P.steel, 0.15, bw * 0.5, x, base + bh + 0.45, z + bd * 0.3, 8);
      }
      b.box(P.light, 0.6, 0.15, 0.1, x + bw * 0.25, base + bh * 0.9, z + bd / 2 + 0.2, 0, 0, 0, 0);
    };
    const silo = (r, h, x, z, top) => {
      b.cyl(P.wall2, r + 0.3, r + 0.5, 1.0, x, base + 0.5, z, 0, 0, 0, 28);
      b.cyl(P.clad2, r, r, h, x, base + h / 2, z, 0, 0, 0, 28);
      for (let i = 1; i < 5; i++) b.cyl(P.steel, r + 0.08, r + 0.08, 0.15, x, base + (h * i) / 5, z, 0, 0, 0, 28);
      b.cyl(P.trim, r + 0.1, r + 0.1, 0.5, x, base + h * 0.85, z, 0, 0, 0, 28);
      b.shape = 3;
      b.add(new THREE.SphereGeometry(r, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), top, x, base + h, z, 0, 0, 0, 1, 0.5, 1);
      b.cyl(P.dark, r * 0.2, r * 0.25, 0.5, x, base + h + r * 0.5, z, 0, 0, 0, 10);
      L.silos.push({ r, h, x, z });
      // Ladder.
      b.crude = true;
      for (const s of [-1, 1]) b.box(P.dark, 0.06, h, 0.06, x + s * 0.3, base + h / 2, z + r + 0.2, 0, 0, 0, 0);
      for (let y = 0.5; y < h; y += 0.6) b.box(P.dark, 0.6, 0.05, 0.05, x, base + y, z + r + 0.2, 0, 0, 0, 0);
      b.crude = false;
    };
    switch (type) {
      case 'constructionYard':
        block(w * 0.7, 6, d * 0.55, 0, hd * 0.25, { doors: { 0: 1, 3: -1 }, roof: true });
        block(w * 0.3, 10, d * 0.3, -hw * 0.45, -hd * 0.4, { doors: { 1: 1 }, bare: [0], roof: true });
        // Clear of the crane's swinging load.
        stair(-hw * 0.42, base + 6.2, hd * 0.52, 2);
        cistern(hw * 0.4, base + 6.2, hd * 0.55, 1.3);
        plant(hw * 0.05, base + 6.2, hd * 0.6, 2.2, 1.6);
        flue(-hw * 0.62, base + 10.2, -hd * 0.55, 2.2);
        b.box(P.wall2, 1.6, 1.2, 1.6, hw * 0.5, base + 0.6, -hd * 0.45, 0, 0, 0, 0.1);
        b.crude = true;
        for (const [ox, oz] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) b.box(P.hazard, 0.15, 14, 0.15, hw * 0.5 + ox, 7.5, -hd * 0.45 + oz, 0, 0, 0, 0);
        for (let y = 2; y < 14; y += 1.2) b.box(P.hazard, 0.85, 0.1, 0.85, hw * 0.5, y, -hd * 0.45, 0, 0, 0, 0);
        b.crude = false;
        L.crane = { x: hw * 0.5, z: -hd * 0.45, y: 14 };
        mover('sway', hw * 0.5, 14, -hd * 0.45, 0.22, (m) => {
          m.box(P.hazard, 12, 0.7, 0.8, -4, 0, 0, 0, 0, 0, 0.05);
          m.box(P.clad, 2, 1.5, 1.5, 1.5, -0.5, 0);
          m.box(P.glass, 0.8, 0.6, 1.0, -0.6, -0.8, 0, 0, 0, 0, 0);
          m.cyl(P.dark, 0.06, 0.06, 5, -8, -2.5, 0, 0, 0, 0, 4);
          m.box(P.slab, 1.4, 0.8, 1.0, -8, -5.2, 0, 0, 0, 0, 0.05);
        });
        b.cyl(P.steel, 0.08, 0.15, 5, -hw * 0.45, base + 12.5, -hd * 0.4, 0, 0, 0, 6);
        b.sphere(P.light, 0.2, -hw * 0.45, base + 15, -hd * 0.4);
        height = 14;
        break;
      case 'windtrap':
        block(w * 0.8, 3, d * 0.8, 0, 0, { blank: true, doors: { 0: 3, 1: 3, 3: 0 } });
        for (const x of [-hw * 0.4, hw * 0.4]) {
          L.funnels.push({ x, y: base + 3, z: 0 });
          b.lathe(P.clad, [[1.6, 0], [1.7, 2], [2.2, 4.5], [3.2, 7], [3.0, 7], [2.0, 4.5], [1.5, 2]], x, base + 3, 0, 28);
          b.cyl(P.trim, 3.25, 3.1, 0.4, x, base + 9.8, 0, 0, 0, 0, 28);
          b.cyl(P.steel, 1.8, 1.8, 0.2, x, base + 4.5, 0, 0, 0, 0, 24);
          b.cyl(P.dark, 1.6, 1.6, 0.2, x, base + 5, 0, 0, 0, 0, 20);
          b.cyl(P.wall2, 1.9, 2.1, 0.7, x, base + 3.45, 0, 0, 0, 0, 20);
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            // Ribs follow the flare of the funnel.
            for (const [r0, y0, r1, y1] of [[1.78, 2, 2.28, 4.5], [2.28, 4.5, 3.12, 6.6]]) {
              const rr = (r0 + r1) / 2;
              b.box(P.steel, 0.2, Math.hypot(r1 - r0, y1 - y0) + 0.05, 0.3, x + Math.cos(a) * rr, base + 3 + (y0 + y1) / 2, Math.sin(a) * rr, 0, -a, -Math.atan2(r1 - r0, y1 - y0), 0);
            }
          }
          mover('spin', x, base + 8.5, 0, 3.2, (m) => {
            for (let i = 0; i < 5; i++) {
              const a = (i / 5) * Math.PI * 2;
              m.box(P.wheel, 2.2, 0.1, 0.7, Math.cos(a) * 1.2, 0, Math.sin(a) * 1.2, 0.4, -a, 0, 0);
            }
            m.cyl(P.dark, 0.5, 0.5, 0.3, 0, 0, 0, 0, 0, 0, 10);
          });
        }
        height = 11;
        break;
      case 'refinery':
        block(w * 0.5, 6, d * 0.7, -hw * 0.4, 0, { doors: { 0: 2, 1: 2, 3: 0 }, bare: [2], roof: true });
        stair(-hw * 0.72, base + 6.2, hd * 0.42, 2);
        cistern(-hw * 0.08, base + 6.2, -hd * 0.42, 1.4);
        plant(-hw * 0.36, base + 6.2, -hd * 0.45, 2.4, 2.0);
        flue(-hw * 0.05, base + 6.2, hd * 0.5, 3.2);
        flue(-hw * 0.14, base + 6.2, hd * 0.5, 2.6);
        for (const z of [-hd * 0.35, hd * 0.35]) silo(3, 7, hw * 0.45, z, P.tank);
        b.axle(P.steel, 0.4, 6, hw * 0.05, base + 4, 0, 12);
        b.axle(P.steel, 0.25, 6, hw * 0.05, base + 3, 1, 10);
        b.cyl(P.clad2, 0.7, 0.9, 12, -hw * 0.6, base + 6, -hd * 0.5, 0, 0, 0, 14);
        for (let i = 1; i < 4; i++) b.cyl(P.dark, 0.85, 0.85, 0.2, -hw * 0.6, base + 6 + i * 1.5, -hd * 0.5, 0, 0, 0, 14);
        b.cyl(P.trim, 0.8, 0.8, 0.6, -hw * 0.6, base + 11.5, -hd * 0.5, 0, 0, 0, 14);
        smoke.push([-hw * 0.6, base + 12.2, -hd * 0.5]);
        L.stacks.push({ x: -hw * 0.6, z: -hd * 0.5, r0: 0.9, r1: 0.7, h: 12 });
        fan(-hw * 0.4, base + 6.3, hd * 0.1, 2.0, 2);
        height = 12;
        break;
      case 'silo':
        for (const x of [-hw * 0.42, hw * 0.42]) for (const z of [-hd * 0.42, hd * 0.42]) silo(3.4, 7, x, z, P.tank);
        b.axle(P.steel, 0.25, hw, 0, base + 5, 0, 8);
        b.cyl(P.steel, 0.5, 0.6, 8.5, 0, base + 4.25, 0, 0, 0, 0, 10);
        fan(0, base + 8.6, 0, 1.4, 2);
        height = 9;
        break;
      case 'barracks':
        for (const z of [-hd * 0.4, hd * 0.4]) {
          L.huts.push({ z, r: 3.2, len: w * 0.8 });
          b.shape = 4;
          b.add(new THREE.CylinderGeometry(3.2, 3.2, w * 0.8, 24, 1, false, 0, Math.PI), P.clad, 0, base, z, 0, 0, Math.PI / 2);
          for (let i = 0; i < 8; i++) b.add(new THREE.TorusGeometry(3.25, 0.12, 6, 20, Math.PI), P.steel, -w * 0.35 + i * w * 0.1, base, z, 0, Math.PI / 2, 0);
          b.box(P.trim, w * 0.82, 0.3, 1.0, 0, base + 3.25, z);
          b.box(P.wall2, 0.3, 2.6, 2.2, w * 0.4 + 0.05, base + 1.3, z, 0, 0, 0, 0.05);
          b.box(P.dark, 0.35, 2.2, 1.6, w * 0.4 + 0.08, base + 1.1, z);
          ways.push([2, z, 1.1, 0]);
          b.crude = true;
          for (let i = -1; i <= 1; i++) b.cyl(P.steel, 0.25, 0.3, 0.8, i * 4, base + 3.5, z + 1.2, 0, 0, 0, 8);
          b.crude = false;
        }
        smoke.push([4, base + 4, -hd * 0.4 + 1.2]);
        height = 5;
        break;
      case 'lightFactory':
      case 'heavyFactory': {
        const heavy = type === 'heavyFactory';
        const bh = heavy ? 7 : 5.5;
        block(w * 0.85, bh, d * 0.8, 0, 0, { doors: { 1: 1, 2: -1, 3: -1 }, roof: true });
        ways.push([0, 0, w * 0.18, 1]);
        L.gate = { hw: w * 0.18, h: bh * 0.7, z: d * 0.4 };
        b.box(P.dark, w * 0.36, bh * 0.7, 0.4, 0, base + bh * 0.35, d * 0.4 + 0.2, 0, 0, 0, 0.05);
        for (let i = 0; i < 8; i++) b.box(P.steel, w * 0.36, 0.08, 0.5, 0, base + 0.5 + (i * bh * 0.65) / 8, d * 0.4 + 0.25, 0, 0, 0, 0);
        for (const s of [-1, 1]) b.box(P.hazard, 0.4, bh * 0.72, 0.5, s * (w * 0.18 + 0.2), base + bh * 0.36, d * 0.4 + 0.2, 0, 0, 0, 0.03);
        // Sawtooth roof lights: a clad slope rising to an upright glazed face.
        const sw = w * 0.2, sl = d * 0.7, rise = heavy ? 2.3 : 1.9, ry = base + bh;
        const tooth = new THREE.Shape();
        tooth.moveTo(-sw / 2, 0); tooth.lineTo(sw / 2, 0); tooth.lineTo(sw / 2, rise); tooth.lineTo(-sw / 2, 0.5); tooth.closePath();
        for (let i = -1; i <= 1; i++) {
          const tx = i * w * 0.27, gx = tx + sw / 2;
          const g = new THREE.ExtrudeGeometry(tooth, { depth: sl, bevelEnabled: false });
          g.translate(0, 0, -sl / 2);
          b.add(g, P.clad, tx, ry, 0);
          b.box(P.dark, 0.1, rise - 0.9, sl - 0.8, gx + 0.03, ry + 0.6 + (rise - 0.9) / 2, 0, 0, 0, 0, 0);
          b.box(P.glass, 0.1, rise - 1.15, sl - 1.1, gx + 0.06, ry + 0.6 + (rise - 0.9) / 2, 0, 0, 0, 0, 0);
          for (let k = 1; k < 8; k++) b.box(P.steel, 0.08, rise - 0.9, 0.12, gx + 0.12, ry + 0.6 + (rise - 0.9) / 2, -sl / 2 + (k * sl) / 8, 0, 0, 0, 0);
          b.box(P.trim, 0.4, 0.22, sl + 0.2, gx - 0.05, ry + rise, 0, 0, 0, 0, 0);
        }
        if (heavy) {
          b.cyl(P.clad2, 0.8, 1, 10, hw * 0.7, base + 5, -hd * 0.6, 0, 0, 0, 14);
          b.cyl(P.trim, 0.9, 0.9, 0.5, hw * 0.7, base + 9.5, -hd * 0.6, 0, 0, 0, 14);
          b.cyl(P.clad2, 0.6, 0.8, 8, hw * 0.45, base + 4, -hd * 0.6, 0, 0, 0, 12);
          smoke.push([hw * 0.7, base + 10.2, -hd * 0.6]);
          L.stacks.push({ x: hw * 0.7, z: -hd * 0.6, r0: 1, r1: 0.8, h: 10 }, { x: hw * 0.45, z: -hd * 0.6, r0: 0.8, r1: 0.6, h: 8 });
        }
        fan(-w * 0.135 + 0.2, base + bh + 0.3, hd * 0.45, 1.3, 2.5);
        b.box(P.warm, 0.5, 0.3, 0.3, 0, base + bh * 0.75, d * 0.4 + 0.3, 0, 0, 0, 0);
        height = bh + 2;
        break;
      }
      case 'repairYard':
        b.box(P.clad2, w * 0.8, 0.2, d * 0.8, 0, base + 0.1, 0);
        ways.push([0, 0, w * 0.2, 1], [1, 0, w * 0.2, 1]);
        for (const x of [-hw * 0.8, hw * 0.8]) for (const z of [-hd * 0.7, hd * 0.7]) b.box(P.wall, 1.0, 7, 1.0, x, base + 3.5, z, 0, 0, 0, 0.1);
        for (const x of [-hw * 0.8, hw * 0.8]) b.box(P.clad, 1.1, 1.1, d * 0.75, x, base + 7, 0, 0, 0, 0, 0.1);
        mover('slide', 0, base + 7.4, 0, hd * 0.5, (m) => {
          m.box(P.hazard, w * 0.8, 0.8, 1, 0, 0, 0, 0, 0, 0, 0.05);
          m.box(P.dark, 1.2, 1.0, 1.4, w * 0.1, -0.8, 0);
          m.cyl(P.dark, 0.06, 0.06, 3, w * 0.1, -2.8, 0, 0, 0, 0, 4);
        });
        b.box(P.clad, 3, 2.5, 3, -hw * 0.5, base + 1.25, -hd * 0.6, 0, 0, 0, 0.1);
        height = 8;
        break;
      case 'radar':
        block(w * 0.6, 5, d * 0.6, 0, 0, { doors: { 0: 0, 1: 1 }, roof: true });
        stair(-hw * 0.33, base + 5.2, hd * 0.33, 2);
        plant(hw * 0.33, base + 5.2, -hd * 0.33, 2.2, 2.0);
        flue(hw * 0.38, base + 5.2, hd * 0.38, 2.4);
        b.cyl(P.steel, 0.6, 1, 5, 0, base + 7.5, 0);
        mover('spin', 0, base + 10, 0, 1.1, (m) => {
          m.lathe(P.clad2, [[0, 0], [2, 0.4], [3.5, 1.2], [4, 1.8], [3.8, 1.8], [0, 0.2]], 0, 0, 0, 28);
          m.box(P.trim, 7, 0.2, 0.8, 0, 1.85, 0, 0, 0, 0, 0);
          m.cyl(P.dark, 0.12, 0.12, 3, 0, 1.5, 0, 0, 0, 0, 6);
          m.sphere(P.light, 0.3, 0, 3, 0);
        }, 0.55);
        height = 13;
        break;
      case 'wall':
        b.box(P.wall, w - 0.4, 4, d - 0.4, 0, 2, 0, 0, 0, 0, 0.2);
        b.box(P.wall2, w - 0.1, 1.0, d - 0.1, 0, 0.5, 0, 0, 0, 0, 0.15);
        b.box(P.trim, w - 0.3, 0.3, d - 0.3, 0, 3.4, 0, 0, 0, 0, 0.04);
        for (let i = -1; i <= 1; i++) b.box(P.wall2, w * 0.22, 0.8, d - 0.6, i * w * 0.32, 4.4, 0, 0, 0, 0, 0.08);
        height = 4;
        break;
      case 'gunTurret':
      case 'longRangeTower': {
        const lrt = type === 'longRangeTower';
        const th = lrt ? 7 : 2.5;
        b.cyl(P.wall, 3, 4, th, 0, base + th / 2, 0, 0, Math.PI / 8, 0, 8);
        b.cyl(P.trim, 3.1, 3.15, 0.4, 0, base + th - 0.4, 0, 0, Math.PI / 8, 0, 8);
        emplacement(root, P, base + th, lrt);
        height = th + 2.5;
        break;
      }
      default:
        block(w * 0.8, 5, d * 0.8, 0, 0, { doors: { 0: 0, 1: -1 } });
    }
    b.plan2 = bakePlan(b, w, d);
    if (D.FPSlabWear) try { D.FPSlabWear.plan(planAtlas(), b.plan2, PLAN, L, ways); } catch (e) { /* the slab stays plain */ }
    b.elev = bakeElev(b, w, d);
    const body = b.build('body');
    if (mats.barmor) for (const o of body.children) {
      if (o.material === mats.armor) o.material = mats.barmor;
      else if (o.material === mats.glass) o.material = mats.bglass;
    }
    root.add(body);
    root.userData = { height, smoke, ways };
    L.plan = b.plan2; L.mats = mats; L.body = body;
    L.mover = L.crane ? root.children.find((c) => c.name === 'mover').children[0] : null;
    if (body.children[0]) layouts.set(body.children[0].geometry, L);
    return root;
  }

  function ornithopter(P) {
    const root = new THREE.Group();
    const b = new Builder();
    // Fuselage: a tapered dragonfly body.
    b.sphere(P.hull, 1.3, 0, 0, -0.5, 1, 0.85, 2.4);
    b.sphere(P.glass, 1.0, 0, 0.35, -2.3, 0.95, 0.75, 1.5);
    b.cyl(P.hull2, 0.25, 0.8, 6, 0, 0.1, 4.6, Math.PI / 2, 0, 0, 14);
    b.box(P.accent, 0.3, 0.12, 4.5, 0, 1.05, 0.2, 0, 0, 0, 0.04);
    b.profile(P.hull2, [[6.5, 0.2], [7.8, 1.6], [8.2, 1.6], [7.6, 0.1]], 0.15, 0, 0.03);
    b.box(P.hull2, 3.2, 0.1, 0.9, 0, 0.2, 7.2, 0, 0, 0, 0.03);
    b.box(P.light, 0.15, 0.15, 0.15, 0, 1.65, 8.0, 0, 0, 0, 0);
    for (const s of [-1, 1]) {
      b.tube(P.steel, 0.35, 2.4, s * 1.25, 0.3, 0.6, 14);
      b.tube(P.dark, 0.28, 0.3, s * 1.25, 0.3, 1.9, 12);
      b.cyl(P.dark, 0.06, 0.06, 1.4, s * 0.8, -1.1, -1.2, 0, 0, s * 0.4, 6);
      b.cyl(P.dark, 0.06, 0.06, 1.4, s * 0.8, -1.1, 1.0, 0, 0, s * 0.4, 6);
      b.tube(P.steel, 0.07, 3.6, s * 1.1, -1.75, -0.1, 8);
      b.box(P.accent, 0.1, 0.3, 2.6, s * 1.28, -0.2, -0.6, 0, 0, 0, 0.03);
    }
    root.add(b.build('hull'));

    const wingMat = mats.wing || (mats.wing = new THREE.MeshStandardMaterial({
      color: 0xc8b89a, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false,
    }));
    const wings = [];
    for (const s of [-1, 1]) {
      for (let i = 0; i < 2; i++) {
        const pivot = new THREE.Group();
        pivot.name = 'wing';
        pivot.position.set(s * 1.3, 0.75, -0.6 + i * 1.8);
        pivot.userData.side = s;
        pivot.userData.phase = i * Math.PI + (s > 0 ? 0.4 : 0);
        const len = i ? 6.5 : 7.5;
        const shape = new THREE.Shape();
        shape.moveTo(0, -0.35);
        shape.quadraticCurveTo(len * 0.5, -0.9, len, -0.15);
        shape.quadraticCurveTo(len * 0.6, 0.7, 0, 0.4);
        shape.closePath();
        const g = new THREE.ShapeGeometry(shape, 8);
        g.rotateX(Math.PI / 2);
        if (s < 0) g.scale(-1, 1, 1);
        const blade = new THREE.Mesh(g, wingMat);
        pivot.add(blade);
        mats.spar = mats.spar || new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.5, metalness: 0.6 });
        const spar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.08), mats.spar);
        spar.position.set((s * len) / 2, 0, -0.3);
        spar.castShadow = true;
        pivot.add(spar);
        root.add(pivot);
        wings.push(pivot);
      }
    }
    root.userData = { eye: [0, 0.6, -2.4], radius: 4, height: 3, len: 10 };
    return root;
  }

  function template(key, make) {
    if (!templates.has(key)) templates.set(key, make());
    return templates.get(key).clone(true);
  }

  D.FPModels = {
    init(three) {
      THREE = three;
      initMaterials();
      D.FPSoldiers.init(three);
      D.FPWW1.init(three);
      D.FPNumbers.init(three);
    },

    unit(type, owner, piloted) {
      if (D.FPNewModels && D.FPWW1.has(type)) D.FPNewModels.used(type, owner, piloted);
      if (D.FPWW1.has(type)) return template('u:' + type + ':' + owner + (piloted ? ':p' : ''), () => (!piloted && D.FPWW1.takeOwn && D.FPWW1.takeOwn(type, owner)) || D.FPWW1.build(type, owner, piloted));
      return squad(type, owner);
    },

    /** Whether unit() has this vehicle's model to hand. */
    hasUnit(type, owner, piloted) {
      return templates.has('u:' + type + ':' + owner + (piloted ? ':p' : ''));
    },
    /** Build a vehicle's model ahead of need, about `ms` milliseconds at a time. True once ready. */
    prepareUnit(type, owner, piloted, ms) {
      const key = 'u:' + type + ':' + owner + (piloted ? ':p' : '');
      if (templates.has(key)) return true;
      if (!piloted && D.FPNewModels && D.FPNewModels.holds(type, owner)) return D.FPNewModels.carry(type, owner, ms);
      if (!D.FPWW1.prepare(type, owner, piloted, ms)) return false;
      templates.set(key, D.FPWW1.build(type, owner, piloted));
      return true;
    },
    /** Keep the model js/fp/newmodels.js built ahead, or a copy of it without asking for it. */
    keepUnit(type, owner, obj) {
      const key = 'u:' + type + ':' + owner;
      if (!templates.has(key)) templates.set(key, obj || D.FPWW1.takeOwn(type, owner) || D.FPWW1.build(type, owner, false));
    },
    copyUnit: (type, owner) => templates.get('u:' + type + ':' + owner).clone(true),

    ornithopter(owner) {
      return template('orni:' + owner, () => ornithopter(palette(owner)));
    },

    building(type, owner, tileW, tileH) {
      const T = D.FPFrame.TILE;
      return template('b:' + type + ':' + owner + ':' + tileW + 'x' + tileH, () =>
        building(palette(owner), type, tileW * T, tileH * T)
      );
    },

    /** The masses, bays and materials a building model was laid out with. */
    layout(obj) {
      const body = obj.children.find((c) => c.name === 'body'), o = body && body.children[0];
      return (o && layouts.get(o.geometry)) || null;
    },

    /** Where a building wears its number: low on every wall. Given `ms`, only looks for that long and says whether they are known. */
    numbers(type, owner, tileW, tileH, ms) {
      const w = tileW * D.FPFrame.TILE, d = tileH * D.FPFrame.TILE;
      const key = 'b:' + type + tileW + 'x' + tileH, make = () => {
        const root = D.FPModels.building(type, owner, tileW, tileH);
        root.updateMatrixWorld(true);
        const parts = [];
        const solid = new Set([mats.wall, mats.clad, mats.slab, mats.concrete, mats.paint]);
        root.traverse((o) => {
          if (!o.isMesh || o.parent.name === 'barrel') return;
          let still = true;
          for (let p = o; p; p = p.parent) if (p.name === 'mover' || p.name === 'turret') still = false;
          // Concrete takes the stencil best, then cladding; metal fittings may cross a stroke.
          // Glass, machinery and bright trim may not.
          const bare = [mats.glass, mats.glow, mats.armor, mats.bglass, mats.barmor].includes(o.material);
          const grade = !still || bare ? 0 : o.material === mats.clad ? 0.92 : solid.has(o.material) ? 1 : 0.2;
          parts.push({ geo: o.geometry, m: o.matrixWorld.clone(), grade: () => grade });
        });
        // 0.3 is where the ground meets the model (view.js buildingView), 0.8 the top of its slab.
        // The windtrap's low walls end under the funnels on its roof.
        return D.FPNumbers.building(w, d, 0.3, 0.8, parts, type === 'windtrap' ? 3.8 : 0);
      };
      return ms === undefined ? D.FPNumbers.spots(key, make) : D.FPNumbers.seekAhead(key, make, ms);
    },
    /** Look for a building's number spots ahead of need. True once they are known. */
    prepareNumbers(type, owner, tileW, tileH, ms) {
      return D.FPModels.numbers(type, owner, tileW, tileH, ms);
    },

    /** Advance a building's machinery. */
    animate(parts, t) {
      for (const m of parts.movers) {
        const u = m.userData;
        if (u.kind === 'spin') m.rotation.y = t * u.rate + u.ph;
        else if (u.kind === 'sway') m.rotation.y = 0.3 + Math.sin(t * u.rate) * 0.6;
        else m.position.z = Math.sin(t * 0.4 + u.ph) * u.rate;
      }
    },

    /** Named moving parts of a cloned model. */
    parts(obj) {
      if (obj.userData.nation) {
        const mounts = D.FPWW1.mounts(obj);
        const m = mounts[0];
        const contact = obj.getObjectByName('contact');
        return { mounts, contact, fixed: !!(m && m.arc), turret: m ? m.t : null, gun: m ? m.gun : null, muzzle: m ? m.muzzle : null, wheels: [], soldiers: [] };
      }
      return {
        turret: obj.getObjectByName('turret') || null,
        gun: obj.getObjectByName('gun') || null,
        muzzle: obj.getObjectByName('muzzle') || null,
        wheels: [],
        movers: obj.children.filter((c) => c.name === 'mover'),
        soldiers: obj.soldiers || [],
      };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
