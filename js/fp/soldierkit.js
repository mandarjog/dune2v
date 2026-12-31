/* global Dune2 */
/**
 * The finish of infantry seen from the ground: folded wool serge, canvas and leather
 * equipment, skin, painted steel helmets and walnut rifles. Only the ground view's
 * shaders take this path; every other view keeps the plain shading of soldiers.js.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const GROUND = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
  const gated = (near, far) => `\n${GROUND}\n${near}\n#else\n${far}\n#endif\n`;

  // What each nation's equipment is made of. hide: 1 for leather pouches and straps, 0 for canvas webbing.
  const ISSUE = {
    usa: { pouch: '#6c664c', bag: '#5c5840', strap: '#45342a', hide: 0, cross: 1, button: '#6b5a38', puttee: '#7a7058' },
    ger: { pouch: '#3e2c20', bag: '#5a5442', strap: '#352820', hide: 1, cross: 1, button: '#6e6a60', puttee: '#5c6058' },
    uk: { pouch: '#80775c', bag: '#675e46', strap: '#7d755c', hide: 0, cross: 0, button: '#8a7040', puttee: '#75684e' },
  };
  // Per man: [mud, stubble, scuffing of leather, helmet wear, moustache].
  const MEN = [
    [0.9, 0.8, 0.7, 0.8, 0.0],
    [0.25, 0.2, 0.3, 0.3, 1.0],
    [0.6, 0.55, 0.9, 0.6, 0.0],
    [0.45, 1.0, 0.5, 1.0, 0.0],
    [1.0, 0.4, 0.6, 0.5, 0.8],
  ];

  const ready = () => !!(D.FPAssets && D.FPAssets.tex && D.FPAssets.tex.kitfold && D.FPAssets.tex.kitfold.nor);

  // ---------- body bake ----------

  /** Adds `kit`: x arm, y openness to light, z how convex the surface is, w how much cloth bunches here. */
  function bake(g, bones) {
    const p = g.attributes.position.array, nr = g.attributes.normal.array, I = g.index.array;
    const si = g.attributes.skinIndex.array, sw = g.attributes.skinWeight.array;
    const n = p.length / 3;
    const isArm = bones.map((b) => (/Arm|Hand/.test(b) ? 1 : 0));
    // Weld across texture seams.
    const W = new Int32Array(n), ids = new Map(), first = [];
    for (let i = 0; i < n; i++) {
      const k = (Math.round(p[i * 3] * 2000) + 2000) * 16e6 + (Math.round(p[i * 3 + 1] * 2000) + 100) * 4000 + Math.round(p[i * 3 + 2] * 2000) + 2000;
      let id = ids.get(k);
      if (id === undefined) (id = first.length), ids.set(k, id), first.push(i);
      W[i] = id;
    }
    const m = first.length;
    const P = new Float32Array(m * 3), N = new Float32Array(m * 3), arm = new Float32Array(m);
    for (let i = 0; i < n; i++) {
      const o = W[i] * 3;
      for (let c = 0; c < 3; c++) (P[o + c] = p[i * 3 + c]), (N[o + c] += nr[i * 3 + c]);
    }
    for (let i = 0; i < m; i++) {
      const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
      N[i * 3] /= l; N[i * 3 + 1] /= l; N[i * 3 + 2] /= l;
      for (let c = 0; c < 4; c++) arm[i] += isArm[si[first[i] * 4 + c]] * sw[first[i] * 4 + c];
    }

    // Curvature from the neighbours' lie against the normal.
    const cur = new Float32Array(m), cnt = new Float32Array(m);
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = W[I[t + e]], b = W[I[t + ((e + 1) % 3)]];
      const dx = P[b * 3] - P[a * 3], dy = P[b * 3 + 1] - P[a * 3 + 1], dz = P[b * 3 + 2] - P[a * 3 + 2];
      const l = Math.hypot(dx, dy, dz);
      if (l < 1e-5) continue;
      cur[a] -= (dx * N[a * 3] + dy * N[a * 3 + 1] + dz * N[a * 3 + 2]) / l; cnt[a]++;
      cur[b] += (dx * N[b * 3] + dy * N[b * 3 + 1] + dz * N[b * 3 + 2]) / l; cnt[b]++;
    }
    for (let i = 0; i < m; i++) cur[i] = cnt[i] ? cur[i] / cnt[i] : 0;
    const smooth = (A) => {
      const s = new Float32Array(m), c = new Float32Array(m);
      for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
        const a = W[I[t + e]], b = W[I[t + ((e + 1) % 3)]];
        s[a] += A[b]; c[a]++; s[b] += A[a]; c[b]++;
      }
      for (let i = 0; i < m; i++) if (c[i]) A[i] = A[i] * 0.4 + (s[i] / c[i]) * 0.6;
    };
    smooth(cur);

    // Arms and trunk are voxelised apart, since the arms leave their rest pose.
    const C = 0.02, GX = 56, GY = 100, GZ = 40;
    const cell = (x, y, z) => {
      const i = Math.floor(x / C) + 28, j = Math.floor(y / C) + 4, k = Math.floor(z / C) + 20;
      return i < 0 || j < 0 || k < 0 || i >= GX || j >= GY || k >= GZ ? -1 : (j * GZ + k) * GX + i;
    };
    const trunk = new Uint8Array(GX * GY * GZ), limbs = new Uint8Array(GX * GY * GZ);
    for (let t = 0; t < I.length; t += 3) {
      const a = W[I[t]] * 3, b = W[I[t + 1]] * 3, c = W[I[t + 2]] * 3;
      const G = arm[a / 3] > 0.5 ? limbs : trunk;
      const len = Math.max(Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]), Math.hypot(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]));
      const s = Math.min(6, Math.max(1, Math.ceil(len / C)));
      for (let u = 0; u <= s; u++) for (let v = 0; v <= s - u; v++) {
        const fu = u / s, fv = v / s, fw = 1 - fu - fv;
        const q = cell(P[a] * fw + P[b] * fu + P[c] * fv, P[a + 1] * fw + P[b + 1] * fu + P[c + 1] * fv, P[a + 2] * fw + P[b + 2] * fu + P[c + 2] * fv);
        if (q >= 0) G[q] = 1;
      }
    }
    // The helmet's brim.
    for (let x = -0.15; x <= 0.15; x += C) for (let z = -0.12; z <= 0.2; z += C) if (Math.hypot(x, z - 0.04) < 0.15) trunk[cell(x, 1.63, z)] = 1;
    const ND = 24, dirs = [];
    for (let i = 0; i < ND; i++) {
      const y = 1 - (2 * (i + 0.5)) / ND, r = Math.sqrt(1 - y * y), a = i * 2.4;
      dirs.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
    const steps = [0.035, 0.055, 0.08, 0.11, 0.15, 0.2];
    const ao = new Float32Array(m);
    for (let i = 0; i < m; i++) {
      const nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
      const x = P[i * 3] + nx * 0.012, y = P[i * 3 + 1] + ny * 0.012, z = P[i * 3 + 2] + nz * 0.012;
      const limb = arm[i] > 0.5, G = limb ? limbs : trunk;
      let occ = 0, tot = 0;
      for (let d = 0; d < ND * 3; d += 3) {
        const dx = dirs[d], dy = dirs[d + 1], dz = dirs[d + 2];
        const w = dx * nx + dy * ny + dz * nz;
        if (w < 0.3) continue;
        tot += w;
        for (let s = 0; s < 6; s++) {
          const r = steps[s], q = cell(x + dx * r, y + dy * r, z + dz * r);
          if (q < 0) break;
          if (G[q]) { occ += w * (1 - s * 0.13); break; }
          // The trunk still shades a raised arm a little.
          if (limb && trunk[q]) { occ += w * 0.4 * (1 - s * 0.13); break; }
        }
      }
      ao[i] = tot ? Math.max(0.25, 1 - (occ / tot) * 1.25) : 1;
    }
    smooth(ao); smooth(ao);

    const near = (d, r) => Math.max(0, 1 - d / r);
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const k = W[i], x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2], ax = Math.abs(x);
      let bunch;
      if (arm[k] > 0.5) bunch = 0.4 + 0.55 * near(Math.abs(y - 1.14), 0.13) + 0.3 * near(Math.abs(y - 0.96), 0.06);
      else if (y < 0.82) bunch = 0.4 + 0.55 * near(Math.abs(y - 0.5), 0.12) + 0.4 * near(Math.hypot(ax, y - 0.74), 0.16);
      else bunch = 0.3 + 0.45 * near(Math.abs(y - 1.07), 0.14) + 0.4 * near(Math.hypot(ax - 0.17, y - 1.3), 0.1) + (z < 0 ? 0.15 : 0);
      out[i * 4] = arm[k];
      out[i * 4 + 1] = ao[k];
      out[i * 4 + 2] = Math.max(-1, Math.min(1, cur[k] * 5));
      out[i * 4 + 3] = bunch;
    }
    g.setAttribute('kit', new THREE.BufferAttribute(out, 4));
  }

  // ---------- shared light ----------

  const COMMON = `
    uniform sampler2D tFold; uniform sampler2D tGrain; uniform sampler2D tWear;
    float gR = 0.9; float gM = 0.0; float gS = 1.0; float gO = 1.0; float gCloth = 0.0; float gSkin = 0.0; float gLow = 0.5;
    float gLum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
    float gBox(vec2 p, vec2 c, vec2 h) { vec2 d = abs(p - c) - h; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
    float gIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }`;

  const ENV = `
    #if defined( RE_IndirectSpecular ) && defined( USE_ENVMAP ) && !defined( G_FAR )
    {
      // Glossy kit mirrors a brighter sky over darker ground.
      vec3 gRef = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
      float gW = 0.05 + material.roughness * 0.5;
      vec3 gShape = mix(vec3(0.72, 0.64, 0.56), vec3(1.35), smoothstep(-gW, gW + 0.1, gRef.y));
      radiance *= mix(vec3(1.0), gShape, 1.0 - smoothstep(0.55, 0.9, material.roughness));
    }
    #endif`;

  const LIGHT = `
    {
      vec3 gSunC = directionalLights[0].color;
      vec3 gL = directionalLights[0].direction;
      float gNL = dot(normal, gL);
      float gFill = mix(1.05, 1.25, smoothstep(0.45, 1.0, gSunC.b / max(gSunC.r, 0.001)));
      float gGraze = 1.0 - saturate(dot(normal, geometryViewDir));
      float gSheen = gGraze * gGraze * gGraze * gCloth;
      vec3 gAlb = material.diffuseColor;
      // Wool: a soft sheen where fibres catch the light at grazing angles, strongest against the sun.
      // directLight.color is left unshadowed past the terminator, so trust it only on the lit side.
      float gBack = saturate(0.5 - 0.5 * dot(geometryViewDir, gL));
      vec3 gSun = directLight.color * (RECIPROCAL_PI * smoothstep(0.0, 0.25, gNL));
      reflectedLight.directDiffuse = reflectedLight.directDiffuse * mix(1.0, gO, 0.5)
        + (gAlb * 1.2 + 0.006) * gSun * (gSheen * (0.7 + 1.4 * gBack * gBack));
      #ifndef G_FAR
      // Skin: light carried under the surface warms the edge of the shadow.
      reflectedLight.directDiffuse += gAlb * vec3(1.0, 0.42, 0.25) * gSun * ((1.0 - smoothstep(0.1, 0.6, gNL)) * 0.4 * gSkin);
      #endif
      // More of the sunlight thrown up by the sand, most of it low on the body.
      reflectedLight.indirectDiffuse = (reflectedLight.indirectDiffuse * (gFill + gSheen * 0.7)
        + gAlb * sunBounce * (RECIPROCAL_PI * mix(0.4, 0.9, gLow))) * gO;
      reflectedLight.indirectSpecular *= gO * gO * mix(1.0, gFill, gM);
    }`;

  function maps() {
    const T = D.FPAssets.tex;
    // Soldiers cover few pixels; plain mip filtering is enough and far cheaper in a crowd.
    for (const t of [T.kitfold.nor, T.kitcloth.arm, T.kitwear.arm]) t.anisotropy = 1;
    return { tFold: { value: T.kitfold.nor }, tGrain: { value: T.kitcloth.arm }, tWear: { value: T.kitwear.arm } };
  }

  /** Swap the plain shading of a soldiers.js material for `parts` in the ground view. */
  function patch(m, uni, vpars, vbody, fpars, parts, key) {
    const plain = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      plain(sh, r);
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + vpars)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vbody);
      let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + gated(COMMON + fpars, ''));
      for (const [chunk, [old, now]] of Object.entries(parts)) {
        const inc = `#include <${chunk}>`;
        const was = old === undefined ? inc : old;
        if (!f.includes(was)) throw new Error('soldierkit: missing ' + chunk);
        f = f.replace(was, () => gated(now, was));
      }
      sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => key;
    return m;
  }

  // ---------- body ----------

  const BODY_V = 'attribute vec4 kit; varying vec4 vKit; varying vec3 vAx; varying vec3 vAy; varying float vLod;';
  const BODY_VB = `vKit = kit; vLod = length(modelViewMatrix[3].xyz) / projectionMatrix[1][1];
    #ifdef USE_SKINNING
    mat3 gSk = mat3(modelViewMatrix) * mat3(bindMatrixInverse) * mat3(skinMatrix) * mat3(bindMatrix);
    #else
    mat3 gSk = mat3(modelViewMatrix);
    #endif
    vAx = normalize(gSk[0]); vAy = normalize(gSk[1]);` + gated(`// Tuck what is left of the old headgear inside the helmet.
    if (position.y > 1.6) { vec2 hc = vec2(0.0, 0.05), hd = position.xz - hc; float hr = length(hd), lim = mix(0.2, 0.08, smoothstep(1.628, 1.642, position.y)); if (hr > lim) transformed.xz = hc + hd * (lim / hr); }`, '');
  const BODY_F = `
    varying vec4 vKit; varying vec3 vAx; varying vec3 vAy; varying float vLod;
    const float gNearA = 5.0, gNearB = 8.0;
    uniform vec3 uPouch; uniform vec3 uBag; uniform vec3 uStrap; uniform vec3 uButton; uniform vec3 uPuttee;
    uniform vec4 uIssue; uniform vec4 uMan;
    vec3 gB = vec3(0.0);`;

  // Level of detail is chosen per man from how large he stands on screen, so the scope keeps the detail.
  const BODY = `
    vec3 c = texture2D(map, vMapUv).rgb;
    float lum = gLum(c);
    float x = vRest.x, y = vRest.y, z = vRest.z, ax = abs(x);
    vec3 rn = normalize(vRN);
    float near = 1.0 - smoothstep(gNearA, gNearB, vLod);
    float arm = smoothstep(0.35, 0.65, vKit.x), trunk = 1.0 - arm;
    float face = step(1.4, y);
    float skin = max(step(0.5, vR.x) * smoothstep(1.25, 1.6, c.r / max(c.g, 0.002)), step(0.5, vR.x) * (1.0 - face));
    skin = max(skin, smoothstep(1.515, 1.53, y) * step(0.5, vR.x));
    vec2 off = uLook.zw * 3.1;
    vec2 qw = vec2(x + z * 0.7, y + z * 0.4) + off;
    vec3 w1 = texture2D(tWear, qw * 1.1).rgb;

    // ---- what is worn where ----
    float e = 0.004 + vLod * 0.0006;
    float hide = uIssue.x;
    float front = smoothstep(0.0, 0.05, z);
    float pouch = 0.0, bag = 0.0, pack = 0.0, belt = 0.0, brace = 0.0, crossS = 0.0, halo = 1.0;
    if (y > 0.85 && y < 1.52 && trunk > 0.0) {
      // Ammunition pouches stand proud of the chest.
      float pouchD = max(gBox(vec2(ax, y), vec2(0.132, 1.097), vec2(0.07, 0.073)), (0.188 - max(ax - 0.1, 0.0) * 0.35) - z);
      // Haversack and canteen on the hips.
      float bagD = max(gBox(vec2(z, y), vec2(0.05, 0.978), vec2(0.095, 0.088)), 0.212 - ax);
      float packD = max(gBox(vec2(x, y), vec2(0.0, 1.115), vec2(0.15, 0.14)), z + 0.128);
      // Belt, braces and the cross strap.
      float beltD = max(abs(y - 1.075) - 0.024, ax - 0.2);
      float braceX = 0.128 + (y - 1.3) * 0.06;
      float braceD = max(abs(ax - braceX) - 0.017, max(1.08 - y, y - 1.5));
      float crossD = max(abs((x + 0.09) - (1.41 - y) * 0.95) * 0.72 - 0.016, max(1.08 - y, max(y - 1.47, 0.03 - z)));
      pouch = gIn(pouchD, e) * trunk; bag = gIn(bagD, e) * trunk; pack = gIn(packD, e) * trunk;
      float free = trunk * (1.0 - max(pouch, max(bag, pack)));
      belt = gIn(beltD, e) * free; brace = gIn(braceD, e) * free; crossS = gIn(crossD, e) * free * (1.0 - belt);
      halo = min(min(pouchD, bagD), min(packD, min(beltD, min(braceD, crossD))));
    }
    float strap = max(max(belt, brace), crossS);
    float gear = max(max(pouch, bag), max(pack, strap));
    float under = (1.0 - smoothstep(0.0, 0.03, halo)) * trunk * (1.0 - gear);
    float pstrap = gIn(abs(ax - 0.075) - 0.012, e) * pack;
    float boot = max(1.0 - step(0.12, y) * (1.0 - step(lum, 0.08) * step(y, 0.16)), uBoots * gIn(y - 0.44, e));
    float leatherK = max(max(max(max(pouch, pack), max(belt, brace)) * hide, crossS * uIssue.y), max(pstrap, boot));

    // ---- wool ----
    float legs = max(smoothstep(2.85, 3.15, c.g / max(c.b, 0.002)) * (1.0 - step(0.84, y)) * step(0.4, y), (1.0 - smoothstep(0.79, 0.81, y)) * trunk);
    float shade = (0.95 + 0.08 * hide) * clamp(lum / 0.135, 0.3, 2.0);
    vec3 tint = mix(uCloth, uLegs, legs) * (0.9 + 0.2 * w1.r);
    // Sun-bleached on the shoulders.
    float bleach = clamp(smoothstep(0.2, 0.9, rn.y) * 0.5 + smoothstep(0.5, 0.95, w1.r) * 0.5 + (y - 1.1) * 0.4, 0.0, 1.0);
    tint = mix(tint, vec3(gLum(tint)) * vec3(1.2, 1.14, 1.04), bleach * 0.35);
    vec3 o = tint * shade;
    float puttee = gIn(y - 0.445, e) * (1.0 - uBoots) * (1.0 - boot);
    o = mix(o, uPuttee * clamp(lum / 0.22, 0.75, 1.25) * (0.9 + 0.2 * w1.r), puttee);

    // ---- equipment ----
    float gshade = clamp(lum / 0.16 * 0.8 + 0.2, 0.45, 1.5);
    float scuff = clamp(smoothstep(0.1, 0.7, vKit.z) * 0.7 + smoothstep(0.6, 0.95, w1.g) * 0.4, 0.0, 1.0) * (0.4 + uMan.z * 0.8);
    if (gear > 0.0) {
      vec3 gc = mix(mix(mix(mix(uWeb, uStrap, crossS), uPouch, pouch), uBag, bag), uPack, pack);
      gc *= 0.9 + 0.2 * w1.g;
      gc *= mix(vec3(1.0), vec3(1.7, 1.65, 1.6), scuff * 0.4 * leatherK);
      gc = mix(gc, vec3(0.07, 0.04, 0.024), pstrap);
      o = mix(o, gc * gshade, gear);
    }
    vec3 bc = mix(vec3(0.075, 0.045, 0.028), vec3(0.026, 0.023, 0.022), uBoots) * (0.85 + 0.3 * w1.g);
    bc = mix(bc, bc * 1.8 + 0.006, scuff * 0.3) * (1.0 - 0.5 * gIn(y - 0.022, e));
    o = mix(o, bc, boot);
    float buckD = gBox(vec2(x, y), vec2(0.0, 1.075), vec2(0.02, 0.018));
    float metal = gIn(buckD, e) * step(0.15, z) * trunk;
    // Armband.
    float bandD = abs(y - 1.27) - 0.027;
    float band = smoothstep(0.6, 0.9, vKit.x) * step(0.17, x) * gIn(bandD, e);
    o = mix(o, uBand * clamp(lum / 0.13, 0.6, 1.3) * (0.9 + 0.3 * w1.g), band);

    // ---- skin ----
    float hair = 0.0, tash = 0.0;
    if (skin > 0.0) {
      vec3 base = mix(vec3(0.19, 0.115, 0.08), vec3(0.34, 0.22, 0.168), smoothstep(0.55, 1.05, uLook.y));
      float sl = clamp(lum / mix(0.38, 0.44, face), mix(0.3, 0.55, face * (1.0 - smoothstep(1.59, 1.61, y))), 1.3);
      vec3 sk = base * sl * (1.0 + 0.15 * face);
      // Keep the lips and the flush of the source paint.
      float red = clamp((c.r / max(c.g, 0.01) - 1.9) * 1.2, -0.3, 1.0);
      sk *= 1.0 + vec3(0.05, -0.08, -0.06) * red;
      float flush;
      if (face > 0.5) {
        flush = max(1.0 - smoothstep(0.01, 0.035, length(vec2(ax - 0.042, y - 1.578))), 1.0 - smoothstep(0.005, 0.02, length(vec2(x, y - 1.59))));
        // Stubble along the jaw and lip; some men wear a moustache.
        float jaw = (1.0 - smoothstep(1.565, 1.585, y - ax * 0.1)) * smoothstep(0.03, 0.07, z);
        float mouth = 1.0 - smoothstep(0.6, 1.0, length(vec2(x / 0.026, (y - 1.551) / 0.008)));
        sk *= mix(vec3(1.0), vec3(0.55, 0.55, 0.58), jaw * (1.0 - mouth) * uMan.y * 0.6);
        tash = (1.0 - smoothstep(0.6, 1.0, length(vec2(x / 0.03, (y - 1.568 + ax * 0.15) / 0.006)))) * step(0.12, z) * uMan.w;
        sk = mix(sk, vec3(0.06, 0.04, 0.028), tash * 0.7);
        // Eyes sit in the shade of the brow.
        sk *= mix(0.72, 1.0, smoothstep(0.8, 2.2, length(vec2((ax - 0.031) / 0.016, (y - 1.617) / 0.009))));
        // Short hair at the back of the head and over the ears.
        float hairline = 1.545 + max(z + 0.02, 0.0) * 0.75;
        hair = smoothstep(hairline - 0.008, hairline + 0.012, y) * (1.0 - smoothstep(0.06, 0.08, z));
        sk = mix(sk, mix(vec3(0.03, 0.022, 0.016), vec3(0.07, 0.045, 0.026), fract(uLook.z * 7.0 + 0.2)), hair * 0.92);
      } else flush = max(1.0 - smoothstep(0.0, 0.03, abs(y - 0.81)), (1.0 - smoothstep(0.73, 0.78, y)) * 0.7);
      sk *= mix(vec3(1.0), vec3(1.05, 0.9, 0.9), flush * 0.6);
      sk *= mix(vec3(1.0), vec3(0.72, 0.64, 0.56), smoothstep(0.6, 0.9, w1.g) * uLook.x * 0.5);
      o = mix(o, sk, skin);
    }

    // ---- detail kept for men seen close ----
    float fh = 0.0, grit = 0.0, spatN = 0.0, ragN = 0.0, mid = 0.0;
    float bunch = vKit.w * (1.0 - gear * 0.75) * (0.6 + 0.7 * w1.g) * (1.0 - skin) * (1.0 - puttee) * (1.0 - boot);
    {
      float px = max(vLod * 0.0022, 5e-4); // about one pixel of a 900-line frame
      float fe = clamp(px, 0.0015, 0.02);
      float fine = (1.0 - smoothstep(0.002, 0.007, px)) * near;
      mid = (1.0 - smoothstep(0.008, 0.025, px)) * near;
      // Surfaces lie in the body's own frame, seen from the front or from the side.
      bool side = abs(rn.x) > 0.62;
      vec2 q = side ? vec2(z, y) : vec2(x, y + z * 0.35 * smoothstep(0.7, 0.9, abs(rn.y)));
      float lod = log2(max(px * 512.0, 1e-3));
      // Folds run across the limb.
      float tilt = side ? 0.0 : 0.33 * sign(x + 1e-4);
      mat2 rot = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt));
      float fs = mix(1.7, 2.1, step(0.5, arm));
      vec3 f = textureLod(tFold, rot * q * fs + off, max(lod + log2(fs), 0.0)).rgb - 0.5;
      vec2 s = f.xy * rot;
      vec3 fold = side ? vec3(0.0, s.y, s.x) : vec3(s, 0.0);
      fh = f.z * near;
      vec3 w2 = textureLod(tWear, qw * 3.3 + 0.5, max(lod + 1.7, 0.0)).rgb;
      vec3 gr = textureLod(tGrain, q * 5.0, max(lod + 2.3, 0.0)).rgb - 0.5;
      ragN = (w2.g - 0.5) * 0.18 * near;
      spatN = smoothstep(0.3, 0.6, w1.b) * mid;
      grit = mix(gr.r * 0.6, gr.g * 0.7, leatherK) * mix(0.4 * near, 1.0, fine) * (1.0 - skin * 0.8);
      o *= (1.0 + grit + fh * 0.6 * bunch + (w2.r - 0.5) * 0.12 * near);
      // Sweat under the arms, cloth rubbed pale at elbows and knees.
      float wool = (1.0 - gear) * (1.0 - skin) * (1.0 - boot) * near;
      float sweat = (1.0 - smoothstep(0.04, 0.13, length(vec2(ax - 0.18, y - 1.27)) + (w1.g - 0.5) * 0.05)) * uLook.x;
      float rub = max(arm * (1.0 - smoothstep(0.03, 0.09, abs(y - 1.14) + ragN * 0.2)) * smoothstep(0.0, 0.6, -rn.z + abs(rn.x) * 0.5),
                      trunk * (1.0 - smoothstep(0.03, 0.1, abs(y - 0.5) + ragN * 0.2)) * smoothstep(0.2, 0.8, rn.z));
      o *= 1.0 + (rub * 0.13 - sweat * 0.2) * wool;
      // Seams of the placket and cuffs, stitching on the straps.
      float placket = gIn(abs(x - 0.022) - 0.002, fe) * front * trunk * step(0.83, y) * step(y, 1.42);
      float cy = y - (ax - 0.35) * 0.3 - 0.965;
      float cuff = gIn(abs(cy) - 0.0025, fe) * arm;
      o *= 1.0 - 0.35 * max(placket, cuff) * mid * wool - 0.08 * arm * step(cy, 0.0) * wool;
      gB = fold * 1.7 * bunch * mix(0.5, 1.0, mid) * near;
      // Puttees wound up the shin.
      if (puttee > 0.0) {
        float turn = fract(y / 0.034 + atan(z + 0.025, ax - 0.128) / 6.2832);
        float wrapK = puttee * (1.0 - smoothstep(0.004, 0.012, px)) * near;
        float lip = smoothstep(0.0, 0.18, turn) * (1.0 - smoothstep(0.75, 1.0, turn) * 0.6);
        o *= mix(1.0, 0.68 + 0.45 * lip, wrapK);
        gB.y += (0.5 - turn) * 0.7 * wrapK;
      }
      // Tunic buttons and pouch snaps.
      float btn = gIn(length(vec2(x - 0.008, (fract((y - 0.86) / 0.085) - 0.5) * 0.085)) - 0.008, fe) * step(0.84, y) * step(y, 1.42) * front * trunk * (1.0 - gear);
      float snap = gIn(length(vec2(abs(ax - 0.135) - 0.03, y - 1.105)) - 0.0065, fe) * pouch * step(0.2, z);
      metal = max(metal, max(btn, snap) * mid);
      o *= 1.0 - 0.25 * gIn(abs(bandD + 0.004) - 0.002, fe) * mid * band;
    }
    o = mix(o, uButton * (0.8 + 0.4 * w1.g), metal);
    gB *= 1.0 - metal;

    // ---- earth ----
    float dk = uLook.x;
    float rag = (w1.g - 0.5) * 0.35 + ragN;
    float dust = (1.0 - smoothstep(0.0, 0.45 + 0.45 * dk, y + rag)) * (0.35 + 0.3 * dk);
    float knee = (1.0 - smoothstep(0.04, 0.13, abs(y - 0.5) + rag * 0.25)) * smoothstep(0.1, 0.7, rn.z) * dk * 0.5;
    float settle = smoothstep(0.4, 0.9, rn.y) * smoothstep(0.3, 0.8, w1.g) * (0.1 + 0.2 * dk);
    dust = clamp(max(max(dust, knee), max(settle, smoothstep(0.55, 1.0, w1.r) * 0.15 * dk)), 0.0, 0.75);
    dust *= (1.0 - skin * 0.85) * (1.0 - band * 0.6) * (1.0 - 0.6 * leatherK) * (1.0 - metal * 0.7);
    vec3 earth = vec3(0.29, 0.215, 0.14) * (1.0 + grit + fh * 0.5) * mix(0.8, 1.1, clamp(lum / 0.16, 0.0, 1.0));
    o = mix(o, earth, dust);
    // Dried mud caked low, with spatter thrown above it.
    float top = 0.06 + 0.24 * uMan.x;
    float soft = 0.09 + e * 2.0;
    float cake = (1.0 - smoothstep(top - soft, top + soft, y + rag * 0.8)) * (0.45 + 0.35 * w1.r);
    float spat = spatN * (1.0 - smoothstep(top, top + 0.45, y)) * uMan.x;
    float mud = clamp(max(cake, spat * 0.6), 0.0, 0.8) * (1.0 - skin) * trunk * (1.0 - 0.55 * uBoots);
    o = mix(o, mix(vec3(0.15, 0.105, 0.068), vec3(0.24, 0.175, 0.115), w1.r) * (1.0 + grit), mud);
    float soil = max(dust, mud);
    o *= 0.96 * (1.0 - 0.3 * under);
    diffuseColor.rgb = max(o, 0.0);

    // ---- response to light ----
    gCloth = (1.0 - skin) * (1.0 - leatherK) * (1.0 - metal) * (1.0 - mud * 0.7);
    float fur = max(tash, hair);
    gSkin = skin * (1.0 - fur);
    gR = mix(0.92, mix(0.52, 0.7, w1.g) + boot * 0.06 + grit * 0.4 - scuff * 0.06, leatherK);
    gR = mix(gR, 0.4 + 0.2 * w1.g, metal);
    gR = mix(gR, 0.56 + fur * 0.3, skin);
    gR = max(mix(gR, 1.0, soil), 0.6 - 0.3 * mid);
    gM = metal * 0.5 * (1.0 - soil);
    gS = mix(mix(mix(0.3, 1.0, leatherK), 0.7, skin) * (1.0 - soil * 0.7), 1.0, metal);
    float open = vKit.y * mix(0.8, 1.0, smoothstep(0.0, 0.3, y));
    open = mix(open, max(open, 0.7), face) * (1.0 - 0.2 * face * smoothstep(1.58, 1.64, y)) * (1.0 - 0.35 * under);
    gO = clamp(open * clamp(1.0 + min(vKit.z, 0.0) * 0.35 + min(fh, 0.0) * 0.6 * bunch, 0.5, 1.0), 0.2, 1.0);
    gLow = 1.0 - smoothstep(0.2, 1.6, y);`;

  const cut = (src, from, to) => { const i = src.indexOf(from), j = src.indexOf(to, i); return src.slice(0, i) + src.slice(j); };
  // Men seen small get the same shading without the close detail, in a lighter program of its own.
  const BODY_FAR = cut(cut(BODY, '    {\n      float px', '    o = mix(o, uButton'), '      if (face > 0.5) {', '      sk *= mix(vec3(1.0), vec3(0.72')
    .replace('float near = 1.0 - smoothstep(gNearA, gNearB, vLod);', 'const float near = 0.0;')
    .replace('float scuff = clamp(smoothstep(0.1, 0.7, vKit.z) * 0.7 + smoothstep(0.6, 0.95, w1.g) * 0.4, 0.0, 1.0) * (0.4 + uMan.z * 0.8);', 'float scuff = 0.3 * (0.4 + uMan.z * 0.8);')
    .replace('      float flush;\n', '      hair = face * step(1.57, y) * step(z, 0.03);\n      sk *= 1.0 - 0.8 * hair;\n');

  const BODY_N = `
    {
      {
        vec3 b = vAx * gB.x + vAy * gB.y + cross(vAx, vAy) * gB.z;
        normal = normalize(normal + b - normal * dot(b, normal));
      }
    }`;

  // The source normal map is all but flat, so its tangent frame is not worked out.
  const NO_TBN = 'float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;\nvec3 normal = normalize( vNormal ) * faceDirection;\nvec3 nonPerturbedNormal = normal;';

  const SURF = {
    roughnessmap_fragment: 'float roughnessFactor = clamp(gR, 0.25, 1.0);',
    metalnessmap_fragment: 'float metalnessFactor = gM;',
    lights_physical_fragment: '#include <lights_physical_fragment>\nmaterial.specularColor *= mix(gS, 1.0, metalnessFactor);',
    lights_fragment_maps: '#include <lights_fragment_maps>' + ENV,
  };

  /** Find the text soldiers.js put in place of a chunk, so it can be kept for other views. */
  function capture(m, parts) {
    const probe = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    let f = '';
    for (const k of Object.keys(parts)) f += `\u0001#include <${k}>\u0002`;
    probe.fragmentShader = f;
    m.onBeforeCompile(probe);
    const got = probe.fragmentShader.split('\u0001').slice(1).map((s) => s.replace('\u0002', ''));
    const out = {};
    Object.keys(parts).forEach((k, i) => (out[k] = [got[i], parts[k]]));
    return out;
  }

  function body(m, id, look, L) {
    if (!ready()) return m;
    const S = ISSUE[id] || ISSUE.usa, M = MEN[look % MEN.length];
    const col = (h, k) => ({ value: new THREE.Color(h).multiplyScalar(k) });
    const v = 1.03 - (L[0] - 1) * 0.6;
    const uni = Object.assign(maps(), {
      uPouch: col(S.pouch, v), uBag: col(S.bag, 0.95 + (look % 3) * 0.08), uStrap: col(S.strap, v), uButton: col(S.button, 1.3), uPuttee: col(S.puttee, 0.9 + (L[0] - 0.9) * 0.7),
      uIssue: { value: new THREE.Vector4(S.hide, S.cross, 0, 0) },
      uMan: { value: new THREE.Vector4(M[0], M[1], M[2], M[4]) },
    });
    const far = m.clone();
    far.onBeforeCompile = m.onBeforeCompile;
    patch(far, uni, BODY_V, BODY_VB, '\n#define G_FAR' + BODY_F, capture(far, Object.assign({ map_fragment: BODY_FAR, normal_fragment_begin: NO_TBN, normal_fragment_maps: '', aomap_fragment: LIGHT }, SURF)), 'ww1-soldier-kit-far');
    const parts = capture(m, Object.assign({ map_fragment: BODY, normal_fragment_begin: NO_TBN, normal_fragment_maps: BODY_N, aomap_fragment: LIGHT }, SURF));
    patch(m, uni, BODY_V, BODY_VB, BODY_F, parts, 'ww1-soldier-kit');
    twins.set(m, [m, far]); twins.set(far, [m, far]);
    return m;
  }
  const twins = new WeakMap();
  const NEAR_B = 8; // gNearB: past this the two programs draw alike
  /** Pick the program for how large this man stands on screen. It takes effect on the next frame. */
  function pick(renderer, scene, camera) {
    const t = twins.get(this.material);
    if (!t || !camera.isPerspectiveCamera) return;
    const e = this.matrixWorld.elements, c = camera.matrixWorld.elements;
    this.material = t[Math.hypot(e[12] - c[12], e[13] - c[13], e[14] - c[14]) / camera.projectionMatrix.elements[5] > NEAR_B ? 1 : 0];
  }

  // ---------- helmet and rifle ----------

  // kitA: x kind (0 paint or wood, 1 steel, 2 leather, 3 hair or lining, 4 bright steel), y wear on rims, z openness.
  const KIT_V = 'attribute vec3 kitA; varying vec3 vKA; varying vec3 vKN;';
  const KIT_VB = 'vKA = kitA; vKN = normal;';
  const KIT_F = 'varying vec3 vKA; varying vec3 vKN; uniform vec4 uKit; vec3 gB = vec3(0.0);';

  const HELM = `
    #include <color_fragment>
    {
      vec3 kn = normalize(vKN);
      float kind = floor(vKA.x + 0.5);
      float px = max(length(fwidth(vK)), 1e-4), mid = 1.0 - smoothstep(0.003, 0.012, px);
      vec2 kq = vec2(vK.x + vK.y * 0.6, vK.z - vK.y * 0.7) + uKit.xy;
      vec3 w1 = texture2D(tWear, kq * 2.2).rgb, w2 = texture2D(tWear, kq * 6.0).rgb;
      vec3 gr = texture2D(tGrain, kq * 9.0).rgb - 0.5;
      vec3 o = diffuseColor.rgb;
      gO = vKA.z; gLow = 0.3;
      if (kind < 0.5) {
        // Sand-textured paint over pressed steel, knocked through along the rim.
        float wear = uKit.z;
        o *= uKit.w * (0.88 + 0.24 * w1.r) * (1.0 + gr.r * 0.5 * mid);
        float soft = 0.03 + (1.0 - mid) * 0.2;
        float chipV = w2.g * 0.75 + w1.g * 0.25 + vKA.y * 0.35 + (wear - 0.5) * 0.15;
        float chip = smoothstep(0.98 - soft, 0.98 + soft, chipV) * mid;
        float scuff = smoothstep(0.7, 1.0, chipV) * (1.0 - chip);
        o = mix(o, o * 1.25, scuff * 0.4);
        float rusty = smoothstep(0.4, 0.7, w1.r);
        o = mix(o, mix(vec3(0.2, 0.2, 0.2), vec3(0.09, 0.05, 0.03), rusty), chip);
        float dust = smoothstep(0.3, 0.95, kn.y) * smoothstep(0.3, 0.9, w1.g * 0.6 + w2.r * 0.5) * (0.15 + 0.3 * wear);
        o = mix(o, vec3(0.26, 0.195, 0.13), dust);
        gR = mix(0.5 + 0.2 * w1.g + gr.r * 0.3, mix(0.35, 0.85, rusty), chip);
        gR = max(mix(gR, 1.0, dust * 1.5), 0.35 + (1.0 - mid) * 0.25);
        gM = chip * (1.0 - rusty) * 0.8;
        gS = 1.3 * (1.0 - dust);
        gB = vec3(gr.r, 0.0, gr.g) * 0.15 * mid;
        if (!gl_FrontFacing) { gO *= 0.35; gR = 0.9; gS = 0.3; }
      } else if (kind < 2.5) {
        o *= 1.0 + gr.g; gR = 0.5; gS = 1.0;
      } else {
        // Inside the shell: hair behind, shadowed skin where the face has gaps.
        float fr = smoothstep(0.02, 0.06, vK.z) * (1.0 - smoothstep(0.1, 0.12, vK.y));
        o = mix(vec3(0.04, 0.028, 0.02) * (1.0 + gr.b), vec3(0.07, 0.04, 0.03), fr);
        gR = 0.85; gS = 0.4; gO = 0.7;
      }
      diffuseColor.rgb = o;
    }`;

  const RIFLE = `
    #include <color_fragment>
    {
      float kind = floor(vKA.x + 0.5);
      float px = max(length(fwidth(vK)), 1e-4), mid = 1.0 - smoothstep(0.003, 0.012, px);
      vec2 kq = vec2(vK.z, vK.x * 1.3 + vK.y) + uKit.xy;
      vec3 w1 = texture2D(tWear, kq * 2.5).rgb, w2 = texture2D(tWear, kq * 7.0).rgb;
      vec3 gr = texture2D(tGrain, kq * vec2(1.2, 5.0)).rgb - 0.5;
      vec3 o;
      gO = vKA.z; gLow = 0.5;
      // Hands polish the wrist and the fore-end.
      float held = max(1.0 - smoothstep(0.04, 0.14, abs(vK.z + 0.03)), 1.0 - smoothstep(0.05, 0.16, abs(vK.z - 0.3)));
      if (kind < 0.5) {
        o = vec3(0.085, 0.045, 0.026) * uKit.w * (1.0 + gr.b * 1.1) * (0.85 + 0.3 * w1.r);
        o = mix(o, o * vec3(1.5, 1.45, 1.4), vKA.y * 0.4 * w2.g);
        gR = 0.5 + gr.b * 0.3 - held * 0.1 + (w1.g - 0.5) * 0.15;
        gS = 1.1;
      } else if (kind < 1.5) {
        // Blued steel, rubbed bright where it is handled.
        float bare = clamp(vKA.y * 0.6 * smoothstep(0.3, 0.8, w2.g) + held * 0.25 + smoothstep(0.75, 0.95, w2.g) * 0.4, 0.0, 1.0);
        o = mix(vec3(0.07, 0.073, 0.082), vec3(0.26, 0.26, 0.26), bare * 0.6) * (1.0 + gr.g);
        gM = 0.8; gR = 0.4 + (w1.g - 0.5) * 0.2;
      } else if (kind < 2.5) {
        o = vec3(0.09, 0.05, 0.028) * (1.0 + gr.g * 1.2); gR = 0.5; gS = 1.1;
      } else {
        o = vec3(0.2, 0.2, 0.21) * (0.85 + 0.3 * w2.g); gM = 0.85; gR = 0.4;
      }
      float dust = smoothstep(0.6, 1.0, w1.g) * 0.2 * uKit.z;
      o = mix(o, vec3(0.22, 0.165, 0.11), dust);
      gM *= 1.0 - dust;
      gR = max(mix(gR, 1.0, dust), 0.3 + (1.0 - mid) * 0.3);
      diffuseColor.rgb = o;
    }`;

  const KIT_N = '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(gB, 0.0)).xyz);';

  const kitMats = {};
  function kit(plain, helm, look) {
    const key = (helm ? 'h' : 'r') + look;
    if (kitMats[key]) return kitMats[key];
    let m = plain;
    if (look) {
      m = plain.clone();
      m.onBeforeCompile = plain.userData.plain || plain.onBeforeCompile;
    } else plain.userData.plain = plain.onBeforeCompile;
    const M = MEN[look % MEN.length];
    const uni = Object.assign(maps(), { uKit: { value: new THREE.Vector4(look * 0.37, look * 0.61, M[3], [0.95, 1.12, 1.0, 1.06, 0.92][look % 5]) } });
    const parts = capture(m, Object.assign({ color_fragment: helm ? HELM : RIFLE, normal_fragment_maps: KIT_N, aomap_fragment: LIGHT }, SURF));
    return (kitMats[key] = patch(m, uni, KIT_V, KIT_VB, KIT_F, parts, helm ? 'ww1-helmet-kit' : 'ww1-rifle-kit'));
  }

  // ---------- finer kit for men on the ground ----------

  class Parts {
    constructor() { this.list = []; }
    /** kind as in kitA; wear and open are numbers or functions of the position. */
    add(g, hex, kind, wear, open) {
      const q = g.index ? g.toNonIndexed() : g;
      for (const k of Object.keys(q.attributes)) if (k !== 'position' && k !== 'normal') q.deleteAttribute(k);
      const c = new THREE.Color(hex), P = q.attributes.position, n = P.count;
      const col = new Float32Array(n * 3), a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
        a[i * 3] = kind;
        a[i * 3 + 1] = typeof wear === 'function' ? wear(P.getX(i), P.getY(i), P.getZ(i)) : wear || 0;
        a[i * 3 + 2] = typeof open === 'function' ? open(P.getX(i), P.getY(i), P.getZ(i)) : open === undefined ? 1 : open;
      }
      q.setAttribute('color', new THREE.BufferAttribute(col, 3));
      q.setAttribute('kitA', new THREE.BufferAttribute(a, 3));
      this.list.push(q);
      return this;
    }
    done() { return D.FPAssets.mergeGeometries(this.list); }
  }

  /** A rounded solid through sections [z, yCenter, halfWidth, halfHeight] along z. */
  function loft(secs, seg, square) {
    seg = seg || 10;
    const pw = square || 0.7, pos = [], idx = [];
    const sq = (v) => Math.sign(v) * Math.pow(Math.abs(v), pw);
    for (const [z, yc, hw, hh, xc] of secs) for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push((xc || 0) + sq(Math.cos(a)) * hw, yc + sq(Math.sin(a)) * hh, z);
    }
    for (let s = 0; s < secs.length - 1; s++) for (let i = 0; i < seg; i++) {
      const a = s * seg + i, b = s * seg + ((i + 1) % seg), c = a + seg, d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
    const last = (secs.length - 1) * seg;
    for (let i = 1; i < seg - 1; i++) idx.push(0, i + 1, i, last, last + i, last + i + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }
  const tube = (r0, r1, z0, z1, y, x, seg) => new THREE.CylinderGeometry(r1, r0, z1 - z0, seg || 10).rotateX(Math.PI / 2).translate(x || 0, y, (z0 + z1) / 2);
  const block = (w, h, d, x, y, z) => loft([[z - d / 2, y, w * 0.42, h * 0.42, x], [z - d / 2 + Math.min(0.004, d / 4), y, w / 2, h / 2, x], [z + d / 2 - Math.min(0.004, d / 4), y, w / 2, h / 2, x], [z + d / 2, y, w * 0.42, h * 0.42, x]], 8, 0.45);

  function rifle(U, kind, plain) {
    const wood = '#4a3222', steel = '#2c2b2a', bright = '#55544f';
    const L = U.rifle - 0.32, K = new Parts();
    const edge = (x, y) => Math.min(1, Math.abs(x) * 40) * 0.6;
    // Butt, wrist and fore-end in one piece of walnut.
    const end = kind === 'trooper' ? 0.5 : L * 0.8;
    const stock = [
      [-0.33, -0.014, 0.02, 0.062], [-0.3, -0.012, 0.022, 0.062], [-0.2, -0.004, 0.021, 0.05], [-0.12, 0.004, 0.018, 0.036],
      [-0.07, 0.012, 0.016, 0.024], [-0.03, 0.024, 0.017, 0.022], [0.01, 0.036, 0.021, 0.03], [0.14, 0.04, 0.022, 0.03],
      [0.2, 0.046, 0.021, 0.026], [end * 0.7, 0.05, 0.019, 0.022], [end, 0.054, 0.016, 0.017],
    ];
    K.add(loft(stock, 10, 0.65), wood, 0, edge);
    K.add(loft([[-0.336, -0.014, 0.019, 0.06], [-0.328, -0.014, 0.021, 0.063]], 12, 0.65), steel, 1, 0.8);
    // Trigger guard.
    K.add(new THREE.TorusGeometry(0.022, 0.004, 4, 8, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2).scale(1, 0.8, 1.3).translate(0, 0.008, 0.0), steel, 1, 0.5, 0.8);
    const by = kind === 'trooper' ? 0.075 : 0.07;
    // Bolt handle and knob.
    K.add(new THREE.CylinderGeometry(0.005, 0.005, 0.045, 6).rotateZ(Math.PI / 2 - 0.4).translate(-0.036, by - 0.008, 0.0), steel, 4);
    K.add(new THREE.SphereGeometry(0.01, 8, 6).translate(-0.058, by - 0.018, 0.0), steel, 4);
    if (kind === 'trooper') {
      K.add(tube(0.026, 0.017, 0.03, 1.175, by, 0, 12), steel, 1, 0.2);
      K.add(tube(0.028, 0.028, -0.06, 0.22, by, 0, 12), steel, 1, 0.3);
      K.add(tube(0.022, 0.022, 1.1, 1.16, by, 0, 10), steel, 1, 0.7);
      K.add(block(0.028, 0.1, 0.042, 0, -0.04, -0.02), wood, 0, 0.3);
      K.add(tube(0.03, 0.03, 0.885, 0.915, by, 0, 10), steel, 1, 0.6);
      for (const s of [-1, 1]) K.add(tube(0.007, 0.007, 0.61, 0.91, 0.055, s * 0.028, 6), steel, 1, 0.3);
      K.add(block(0.012, 0.02, 0.04, 0, by + 0.032, 0.3), steel, 1, 0.5);
    } else {
      K.add(tube(0.014, 0.011, 0.0, L, by, 0, 10), steel, 1, 0.2);
      K.add(tube(0.019, 0.019, -0.03, 0.15, by, 0, 12), steel, 1, 0.3);
      K.add(tube(0.011, 0.011, -0.06, -0.03, by, 0, 8), steel, 1, 0.6);
      K.add(block(0.026, 0.03, 0.07, 0, -0.002, 0.09), steel, 1, 0.5, 0.85);
      K.add(block(0.016, 0.014, 0.05, 0, by + 0.016, 0.2), steel, 1, 0.5);
      for (const t of [0.45, 0.74]) {
        const zz = L * t, r = t > 0.6 ? 0.019 : 0.023;
        K.add(loft([[zz - 0.01, 0.058, r, 0.03], [zz + 0.01, 0.058, r, 0.03]], 10, 0.7), steel, 1, 0.6);
      }
      K.add(block(0.005, 0.014, 0.015, 0, by + 0.016, L - 0.02), steel, 1, 0.5);
      // Bayonet: grip, guard and a tapering blade.
      K.add(tube(0.011, 0.011, L - 0.1, L - 0.01, 0.05, 0, 8), wood, 0, 0.3);
      K.add(block(0.012, 0.06, 0.01, 0, 0.058, L - 0.01), steel, 1, 0.6);
      K.add(loft([[L - 0.01, 0.05, 0.003, 0.012], [L + 0.18, 0.05, 0.0025, 0.01], [L + 0.26, 0.052, 0.0005, 0.001]], 4, 1), bright, 4);
      // Sling hanging slack beneath.
      const sl = [];
      for (let i = 0; i <= 8; i++) {
        const t = i / 8, zz = -0.24 + t * (L * 0.45 + 0.24);
        sl.push([zz, -0.05 + t * 0.075 - Math.sin(t * Math.PI) * 0.05, 0.013, 0.0025]);
      }
      K.add(loft(sl, 4, 1), '#4a3222', 2, 0, 0.8);
    }
    const g = K.done();
    // Falls measure the rifle by its bounds, so keep those of the plain one.
    if (!plain.boundingBox) plain.computeBoundingBox();
    g.boundingBox = plain.boundingBox.clone();
    return g;
  }

  function helmet(U) {
    const K = new Parts(), c = U.helmet;
    const curve = (pts, n) => new THREE.SplineCurve(pts.map((p) => new THREE.Vector2(p[0], p[1]))).getPoints(n);
    let g;
    if (U.kind === 'brodie') {
      const prof = [new THREE.Vector2(0.158, 0.074), new THREE.Vector2(0.164, 0.073), new THREE.Vector2(0.167, 0.077), new THREE.Vector2(0.164, 0.082),
        ...curve([[0.158, 0.083], [0.135, 0.089], [0.114, 0.098], [0.107, 0.108], [0.103, 0.128], [0.088, 0.155], [0.055, 0.176], [0.001, 0.186]], 10)];
      g = new THREE.LatheGeometry(prof, 24).scale(1, 1, 1.08).translate(0, 0.0, 0.01);
      K.add(g, c, 0, (x, y, z) => THREE.MathUtils.smoothstep(Math.hypot(x, (z - 0.01) / 1.08), 0.15, 0.166),
        (x, y, z) => 1 - 0.3 * (1 - Math.min(1, Math.abs(Math.hypot(x, (z - 0.01) / 1.08) - 0.112) / 0.02)));
    } else {
      const prof = curve([[0.143, 0.018], [0.136, 0.045], [0.124, 0.072], [0.116, 0.095], [0.114, 0.125], [0.1, 0.158], [0.065, 0.184], [0.001, 0.194]], 12);
      g = new THREE.LatheGeometry(prof, 24);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const f = z / (Math.hypot(x, z) || 1);
        const k = THREE.MathUtils.smoothstep(f, 0.25, 0.8);
        const lowY = y < 0.1 ? 0.1 - (0.1 - y) * (1 - k * 0.68) : y;
        const s = y < 0.1 ? 1 - k * 0.12 * Math.min(1, (0.1 - y) / 0.04) : 1;
        p.setXYZ(i, x * s * 0.95, lowY, z * s * 1.1 + 0.005);
      }
      g.computeVertexNormals();
      K.add(g, c, 0, (x, y, z) => 1 - THREE.MathUtils.smoothstep(y, 0.02, 0.05 + 0.07 * THREE.MathUtils.smoothstep(z, 0.05, 0.12)));
      // Ventilation lugs.
      for (const s of [-1, 1]) K.add(new THREE.CylinderGeometry(0.009, 0.011, 0.016, 8).rotateZ(Math.PI / 2).translate(s * 0.108, 0.125, 0.03), c, 0, 0.8);
    }
    const inner = new THREE.SphereGeometry(0.1, 14, 10).scale(0.86, 1, 1.0);
    const ip = inner.attributes.position;
    for (let i = 0; i < ip.count; i++) {
      const y = ip.getY(i);
      if (y < 0) ip.setXYZ(i, ip.getX(i), y * 0.75, ip.getZ(i) > 0 ? ip.getZ(i) * (1 + y * 6) : ip.getZ(i));
    }
    inner.computeVertexNormals();
    K.add(inner.translate(0, 0.07, 0.005), '#3a2c22', 3, 0, 0.5);
    return K.done();
  }

  const geos = {};
  D.FPSoldierKit = {
    ready,
    /** The distant twin of a body material. */
    far: (m) => (twins.has(m) ? twins.get(m)[1] : null),
    shell: (U) => helmet(U),
    init(three, g, bones) {
      THREE = three;
      if (ready()) bake(g, bones);
    },
    body,
    /** The plain kit material, given the ground finish; the stand-in geometry gets the attribute it reads. */
    kit(plain, helm) { return ready() ? kit(plain, helm, 0) : plain; },
    tag(g) {
      if (ready() && !g.attributes.kitA) {
        const n = g.attributes.position.count, a = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) a[i * 3 + 2] = 1;
        g.setAttribute('kitA', new THREE.BufferAttribute(a, 3));
      }
      return g;
    },
    /** Dress one man of the ground view. */
    dress(model, id, U, kind, look) {
      if (!ready()) return;
      const h = model.getObjectByName('helmet'), r = model.getObjectByName('rifle');
      model.getObjectByName('soldierBody').onBeforeRender = pick;
      h.geometry = geos['h' + id] || (geos['h' + id] = helmet(U));
      const rk = 'r' + id + kind;
      r.geometry = geos[rk] || (geos[rk] = rifle(U, kind, r.geometry));
      h.material = kit(kitMats.h0, true, look);
      r.material = kit(kitMats.r0, false, look);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
