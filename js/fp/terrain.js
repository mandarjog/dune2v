/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const SUB = 4; // samples per tile
  const BUMP = 0.9; // peak-to-trough height of the gentle ground swells, about half a soldier

  function hash(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function noise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  /** Value noise shared bit for bit with the terrain shader, so patches can be looked up here. */
  function patchHash(x, y) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function patchNoise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = patchHash(ix, iy);
    const b = patchHash(ix + 1, iy);
    const c = patchHash(ix, iy + 1);
    const d = patchHash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  function fbm(x, y) {
    return noise(x, y) * 0.6 + noise(x * 2.1 + 7, y * 2.1 + 3) * 0.28 + noise(x * 4.3 + 1, y * 4.3 + 9) * 0.12;
  }

  function blur(src, w, h, r) {
    const tmp = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += src[y * w + Math.max(0, Math.min(w - 1, x + k))];
        tmp[y * w + x] = s / (2 * r + 1);
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) s += tmp[Math.max(0, Math.min(h - 1, y + k)) * w + x];
        out[y * w + x] = s / (2 * r + 1);
      }
    }
    return out;
  }

  function mask(map, pred) {
    const m = new Float32Array(map.width * map.height);
    for (let i = 0; i < m.length; i++) m[i] = pred(map.tiles[i]) ? 1 : 0;
    return m;
  }

  function sampleMask(m, w, h, x, y) {
    const fx = Math.max(0, Math.min(w - 1.001, x - 0.5));
    const fy = Math.max(0, Math.min(h - 1.001, y - 0.5));
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const i = iy * w + ix;
    const a = m[i] + (m[i + 1] - m[i]) * tx;
    const b = m[i + w] + (m[i + w + 1] - m[i + w]) * tx;
    return a + (b - a) * ty;
  }

  function smooth(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  // Shell craters near the eye, where the blast has wiped out the wind ripples.
  // Each holds x, z, radius and strength; the box bounds them all.
  const PITS = 16;
  const pits = { uPits: { value: new Float32Array(PITS * 4) }, uPitBox: { value: new Float32Array([1, 1, 0, 0]) } };

  // The bedrock's normal map with its scanned height in the blue channel. Until it has
  // loaded, or if it cannot, the plain normal map serves and the height counts as level.
  const bedRelief = { map: { value: null }, on: { value: 0 } };
  let bedAsked = false;
  let bedHeld = false, bedLater = null, bedDue = false;
  function showBed() {
    if (!bedHeld || bedDue) return;
    bedDue = true;
    setTimeout(() => {
      bedHeld = false;
      if (!bedLater) return;
      bedRelief.map.value = bedLater;
      bedRelief.on.value = 1;
    }, 0);
  }
  function loadBedRelief(THREE, plain) {
    if (!bedRelief.map.value) bedRelief.map.value = plain;
    if (bedAsked || typeof document === 'undefined' || !document.baseURI || !THREE.TextureLoader) return;
    bedAsked = true;
    new THREE.TextureLoader().load(new URL('assets/fp/bedrelief_nor.jpg', document.baseURI).href, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.colorSpace = THREE.NoColorSpace;
      if (bedHeld) { bedLater = t; return; }
      bedRelief.map.value = t;
      bedRelief.on.value = 1;
    }, undefined, () => { bedAsked = false; });
  }

  /** Layered PBR terrain: sand, packed rock ground, cliff faces and spice. */
  function terrainMaterial(THREE) {
    const T = D.FPAssets.tex;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    const W = D.FPRain;
    loadBedRelief(THREE, T.rock.nor);
    // Ground pressed flat under tank ruts. The grain's brightness moves into the spare
    // channel of its normal map, which frees a sampler for the mask.
    const R = D.FPRuts && D.FPRuts.ground ? D.FPRuts.ground(THREE, T.sand) : null;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, W.wetU, pits, D.FPDownpour && D.FPDownpour.soakU, D.FPShadows && D.FPShadows.hullU, {
        tSand: { value: T.dsand.diff },
        nSand: { value: T.dsand.nor },
        tGrain: { value: T.sand.diff },
        nGrain: { value: T.sand.nor },
        tGround: { value: T.gravel.diff },
        nGround: { value: T.gravel.nor },
        tRock: { value: T.drock.diff },
        nRock: { value: T.drock.nor },
        tBed: { value: T.rock.diff },
        nBed: bedRelief.map,
        uBedH: bedRelief.on,
        tCliff: { value: T.cliffwall.diff },
        nCliff: { value: T.cliffwall.nor },
      }, R && R.U);
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec4 layers; varying vec4 vLayers; varying vec3 vWPos; varying vec3 vWNrm; attribute vec3 apron; varying vec4 vApron;'
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvLayers = layers; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);\n'
          // Detail is chosen by how far off it looks: through the sight, distant ground is nearer.
          + 'float lens = projectionMatrix[1][1] * 0.7002; vApron = vec4(apron, 1.0 / mix(1.0, lens, smoothstep(1.25, 1.9, lens)));'
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          #define SUN_GROUND
          uniform sampler2D tSand, nSand, tGrain, nGrain, tGround, nGround, tRock, nRock, tBed, nBed, tCliff, nCliff;
          varying vec4 vLayers; varying vec3 vWPos; varying vec3 vWNrm; varying vec4 vApron;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
          float ph(vec2 p){ uvec2 q = uvec2(ivec2(p)); uint h = q.x * 374761393u + q.y * 668265263u;
            h = (h ^ (h >> 13u)) * 1274126177u; return float(h ^ (h >> 16u)) / 4294967296.0; }
          float pn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(ph(i),ph(i+vec2(1,0)),f.x), mix(ph(i+vec2(0,1)),ph(i+vec2(1,1)),f.x), f.y); }
          vec3 tn(sampler2D s, vec2 uv){ return texture2D(s, uv).xyz * 2.0 - 1.0; }
          vec3 tng(sampler2D s, vec2 uv, vec2 dx, vec2 dy){ return textureGrad(s, uv, dx, dy).xyz * 2.0 - 1.0; }
          const mat2 MS = mat2(0.94, -0.34, 0.34, 0.94);
          // Blend of two layouts of one texture; a layout with no weight is not read.
          vec3 mixT(sampler2D s, vec2 a, vec2 ax, vec2 ay, vec2 b, vec2 bx, vec2 by, float t) {
            if (t <= 0.0) return textureGrad(s, a, ax, ay).rgb;
            if (t >= 1.0) return textureGrad(s, b, bx, by).rgb;
            return mix(textureGrad(s, a, ax, ay).rgb, textureGrad(s, b, bx, by).rgb, t);
          }
          const mat2 MG = mat2(0.6, 0.8, -0.8, 0.6), MR = mat2(0.7, -0.7, 0.7, 0.7), MB = mat2(0.8, 0.6, -0.6, 0.8);
          vec3 gNrm; float gRough; vec3 gCliffN = vec3(0.0); float gCliffK = 0.0;
          #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
          #define RELIEF
          #endif
          uniform float uBedH;
          float bedH(float b) { return (b - 0.5) / 0.17 * uBedH; }
          float gDirect = 1.0, gAmb = 1.0, gSheen = 0.0;
          // Wind frame of the ripples: x runs across their crests.
          const mat2 MW = mat2(0.58, -0.81, 0.81, 0.58);
          // Value noise with its gradient.
          vec3 pnd(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f), du=6.0*f*(1.0-f);
            float a=ph(i), b=ph(i+vec2(1,0)), c=ph(i+vec2(0,1)), d=ph(i+vec2(1,1)), k=a-b-c+d;
            return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y, du*(vec2(b-a,c-a)+k*u.yx)); }
          // The sand and gravel maps are brightest where they stand highest: height in standard deviations.
          float ripH(vec2 p, vec2 dx, vec2 dy, float t) {
            vec3 c = t < 0.5 ? textureGrad(tSand, p / 24.0, dx / 24.0, dy / 24.0).rgb : textureGrad(tSand, MS * p / 29.0 + 0.41, MS * dx / 29.0, MS * dy / 29.0).rgb;
            return (dot(c, vec3(0.333)) - 0.396) / 0.069;
          }
          float gravH(vec2 p, vec2 dx, vec2 dy, float t) {
            vec3 c = t < 0.5 ? textureGrad(tGround, p / 4.5, dx / 4.5, dy / 4.5).rgb : textureGrad(tGround, MG * p / 10.0, MG * dx / 10.0, MG * dy / 10.0).rgb;
            return (dot(c, vec3(0.333)) - 0.196) / 0.079;
          }
          ${W.wetGLSL}
          float wetCloud = 1.0;${D.FPDownpour ? D.FPDownpour.soakHead : ''}
          ${R ? R.GLSL : 'float rutAt(vec2 p, float d) { return 0.0; }'}
          uniform vec4 uPits[${PITS}]; uniform vec4 uPitBox;
          float pitAt(vec2 p) {
            float k = 0.0;
            if (p.x < uPitBox.x || p.y < uPitBox.y || p.x > uPitBox.z || p.y > uPitBox.w) return k;
            float rag = -1.0;
            for (int i = 0; i < ${PITS}; i++) {
              vec4 c = uPits[i];
              vec2 o = p - c.xy;
              float d = dot(o, o) / max(c.z * c.z, 1e-3);
              if (d < 1.0) {
                if (d > 0.32 && rag < 0.0) rag = 0.38 * smoothstep(0.2, 0.8, vn(p * 1.1) * 0.8 + 0.1 + 0.1 * sin(p.x * 5.1 + p.y * 3.7) * sin(p.y * 4.3 - p.x * 2.9));
                k = max(k, c.w * (d < 0.32 ? 1.0 : 1.0 - smoothstep(0.0, 0.3, d - 0.32 - rag)));
              }
            }
            return k;
          }
          // Rings spreading from where drops land.
          float wetRings(vec2 p, float cell, float salt) {
            vec2 g = p / cell + salt, id = floor(g);
            float r = h21(id + salt);
            float t = uWet.z * (1.1 + r * 0.7) + r * 9.0, gen = mod(floor(t), 97.0), age = fract(t);
            vec2 key = id + gen * 3.7;
            if (h21(key + 1.3) > uWet.y * 0.8) return 0.0;
            vec2 o = fract(g) - (0.3 + 0.4 * vec2(h21(key + 4.1), h21(key + 8.3)));
            float d = abs(length(o) - age * 0.28);
            return (1.0 - smoothstep(0.0, 0.045 + age * 0.03, d)) * (1.0 - age) * smoothstep(0.0, 0.08, age);
          }`
        )
        .replace(
          '#include <map_fragment>',
          `// On the apron below a cliff the ground's pattern is laid along the slope instead of straight down.
           vec2 wp = vWPos.xz + vApron.yz;
           float apronK = vApron.x;
           float macro = vn(wp * 0.02) * 0.6 + vn(wp * 0.09) * 0.4;
           float micro = vn(wp * 0.7);
           float edge = (micro - 0.5) * 0.5 + (macro - 0.5) * 0.4;
           float wG = smoothstep(0.3, 0.7, vLayers.x + edge * (1.0 - abs(vLayers.x * 2.0 - 1.0)));
           float rDist = length(vViewPosition) * vApron.w;
           float wSoft = wG, cover = wG;
           vec3 rSun = vec3(0.0, 1.0, 0.0); vec2 rTo = vec2(1.0, 0.0); float rLow = 0.0, rNear = 0.0, rTan = 1.0;
           #ifdef RELIEF
           rSun = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz;
           rTo = normalize(rSun.xz + 1e-5);
           rTan = rSun.y / max(length(rSun.xz), 1e-3);
           rLow = 1.0 - smoothstep(0.3, 0.62, rSun.y);
           rNear = (1.0 - smoothstep(14.0, 32.0, rDist)) * (1.0 - 0.6 * uWet.x);
           // Near the eye the meeting of sand and stone is decided by height, over a wider band.
           float rBand = 1.0 - abs(vLayers.x * 2.0 - 1.0);
           float rBlend = 1.0 - smoothstep(40.0, 90.0, rDist);
           if (rBlend > 0.0 && rBand > 0.0) {
             cover = smoothstep(0.1, 0.9, vLayers.x + edge * rBand);
             wG = max(wG, cover);
           }
           #endif
           // Footprint of a pixel on the ground, for reads inside branches.
           vec2 gWx = dFdx(wp), gWy = dFdy(wp);
           // Wind ripples about half a meter apart, with fine grain on top.
           vec2 uvS = wp / 24.0;
           vec2 uvS2 = MS * wp / 29.0 + 0.41;
           float mixS = smoothstep(0.4, 0.6, vn(wp * 0.025));
           vec3 sand = mixT(tSand, uvS, gWx / 24.0, gWy / 24.0, uvS2, MS * gWx / 29.0, MS * gWy / 29.0, mixS);
           float sH = (dot(sand, vec3(0.333)) - 0.396) / 0.069;
           sand = max(vec3(0.0), vec3(0.5, 0.41, 0.27) + (sand - vec3(0.5, 0.41, 0.27)) * 1.25);
           vec2 uvF = wp / 2.2;
           float near = 1.0 - smoothstep(6.0, 30.0, length(vViewPosition) * vApron.w);
           float grain = 1.0;
           ${R ? 'vec3 grn = vec3(0.5); if (near > 0.0 || wG > 0.0) { grn = textureGrad(nGrain, uvF, gWx / 2.2, gWy / 2.2).rgb; grain = grn.b * 2.0; }'
    : 'if (near > 0.0 || wG > 0.0) grain = dot(textureGrad(tGrain, uvF, gWx / 2.2, gWy / 2.2).rgb, vec3(0.333)) / 0.213;'}
           // Loose sand sliding off a cliff holds only faint ripples and a few soft runnels.
           float runnel = 0.0;
           if (apronK > 0.0) {
             runnel = (vn(vWPos.xz * 0.45 + 71.0) * 0.6 + vn(vWPos.xz * 1.3 + 13.0) * 0.4 - 0.5) * apronK;
             sand = mix(sand, vec3(0.51, 0.409, 0.271), 0.6 * apronK) * (1.0 + runnel * 0.22);
           }
           float pit = pitAt(vWPos.xz);
           if (pit > 0.0) sand = mix(sand, vec3(0.51, 0.409, 0.271), 0.85 * pit);
           float rutK = rutAt(vWPos.xz, rDist);
           if (rutK > 0.0) sand = mix(sand, vec3(0.512, 0.409, 0.271), 0.94 * rutK);
           sand *= mix(1.0, clamp(grain, 0.6, 1.4), 0.5 * near);
           float sl = dot(sand, vec3(0.333));
           vec3 sandCol = sand * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro);
           vec3 nS = mixT(nSand, uvS, gWx / 24.0, gWy / 24.0, uvS2, MS * gWx / 29.0, MS * gWy / 29.0, mixS) * 2.0 - 1.0;
           nS.xy *= 0.5 * (1.0 - 0.7 * apronK) * (1.0 - 0.92 * pit) * (1.0 - 0.95 * rutK);
           float sDirect = 1.0, sAmb = 1.0;
           #ifdef RELIEF
           float sK = rNear * (1.0 - apronK) * (1.0 - pit) * (1.0 - rutK);
           if (sK > 0.0 && cover < 1.0) {
             float mixK = smoothstep(0.0, 0.8, abs(mixS * 2.0 - 1.0)) * (1.0 - smoothstep(0.5, 0.75, cover));
             // Low forms the wind has heaped up, a few meters across.
             vec2 fq = MW * wp * vec2(0.22, 0.11);
             vec3 fm = pnd(fq + 500.0);
             vec2 form = (fm.yz * vec2(1.0, 0.5)) * MW;
             float depth = 1.0 + 0.15 * (smoothstep(0.25, 0.75, fm.x) * 1.6 - 0.8);
             float lowK = sK * rLow * mixK;
             vec3 sMid = vec3(0.512, 0.409, 0.271) * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro) * mix(1.0, clamp(grain, 0.6, 1.4), 0.5 * near);
             // Crests throw short shadows into the troughs behind them under a low sun.
             if (rLow > 0.0 && mixK > 0.0) {
               vec2 bx = gWx * 1.6 + vec2(0.03, 0.0), by = gWy * 1.6 + vec2(0.0, 0.03);
               float o1 = (ripH(wp + rTo * 0.06, bx, by, mixS) - sH) * 0.032 - 0.06 * rTan;
               float o2 = (ripH(wp + rTo * 0.13, bx * 1.3, by * 1.3, mixS) - sH) * 0.032 - 0.13 * rTan;
               float occ = smoothstep(-0.014, 0.02, max(o1, o2));
               sDirect = mix(1.0, 1.18 * (1.0 - 0.6 * occ), lowK);
               // The painted trough shading gives way in part to the real shadows.
               sandCol = mix(sandCol, sMid, 0.2 * lowK);
             }
             sandCol = sMid + (sandCol - sMid) * mix(1.0, depth, sK);
             // Wind ripples have a long gentle windward face and a short steep lee.
             float flank = smoothstep(-0.8, 0.6, sH);
             float lee = dot(nS.xy, vec2(0.58, 0.81)) * 6.0;
             float shape = mix(1.0 - 0.25 * 0.5, 1.0 + 0.25, smoothstep(-0.6, 0.6, lee));
             nS.xy *= mix(1.0, depth * shape * (1.0 + 0.4 * mix(0.4, 1.0, flank)), sK);
             nS.xy -= form * 0.06 * sK;
             // Coarser, warmer grains gather in the troughs; crests are fine and pale.
             sandCol *= mix(vec3(1.0), mix(vec3(1.02, 0.97, 0.92), vec3(0.99, 1.02, 1.06), flank), 0.5 * sK);
             sandCol *= mix(1.0, 1.03, sK * rLow);
             // Troughs see less of the sky than crests.
             sAmb = 1.0 + 0.05 * clamp(sH, -1.8, 1.8) * sK;
             gSheen = sK * mix(0.3, 1.4, flank);
           }
           #endif
           sH *= 1.0 - rutK;
           if (near > 0.0) nS.xy += ${R ? '(grn.xy * 2.0 - 1.0)' : 'tng(nGrain, uvF, gWx / 2.2, gWy / 2.2).xy'} * 0.8 * near * (1.0 - 0.4 * rutK);

           float pA = 0.5, pB = 0.5, mottle = 0.5, gl = 0.0, bl = 0.0, wSoil = 0.0, wBed = 0.0, wDrift = 0.0;
           float rDirect = 1.0, rAmb = 1.0;
           vec3 groundOut = vec3(0.0), nG = vec3(0.0, 0.0, 1.0);
           // Open sand shows none of the stony ground, so skip it there.
           if (wG > 0.0) {
             // Stony ground: gravel of mixed sizes, bare bedrock, packed soil and drifted sand.
             pA = pn(wp * 0.06 + 21.0) * 0.6 + pn(wp * 0.2 + 4.0) * 0.4;
             pB = vn(wp * 0.09 + 57.0) * 0.6 + vn(wp * 0.3 + 9.0) * 0.4;
             float pC = pn(wp * 0.05 + 83.0) * 0.65 + pn(wp * 0.18 + 31.0) * 0.35;
             float mixG = smoothstep(0.4, 0.6, pB);
             vec2 gp = wp;
             #ifdef RELIEF
             // Walk the line of sight down into the stones, so the nearer ones hide those behind.
             float pK = 1.0 - smoothstep(7.0, 15.0, rDist);
             vec3 pV = normalize(cameraPosition - vWPos);
             vec2 pRay = -pV.xz / max(pV.y, 0.3);
             // Relief read from one layout eases out where two layouts cross, under bedrock and under deep sand.
             float oneG = smoothstep(0.2, 0.45, cover) * smoothstep(0.0, 0.8, abs(mixG * 2.0 - 1.0)) * (1.0 - smoothstep(0.56, 0.64, pC));
             if (pK * oneG > 0.0) {
               float dep = 0.012 * (mixG < 0.5 ? 1.0 : 2.2) * pK * oneG;
               vec2 mx = gWx * 1.5 + vec2(0.012, 0.0), my = gWy * 1.5 + vec2(0.0, 0.012);
               vec2 st = pRay * dep * 1.2;
               vec2 q = wp - st * 0.7;
               float prev = 0.0;
               for (int i = 0; i < 3; i++) {
                 float ray = 0.84 - 1.2 * float(i);
                 float gap = ray - clamp(gravH(q, mx, my, mixG), -1.6, 1.6);
                 if (gap <= 0.0) { if (i > 0) q -= st * (-gap / max(prev - gap, 1e-3)); break; }
                 prev = gap; q += st;
               }
               gp = q;
             }
             #endif
             vec2 uvG = gp / 4.5;
             vec2 uvG2 = MG * gp / 10.0;
             vec3 gnd = mixT(tGround, uvG, gWx / 4.5, gWy / 4.5, uvG2, MG * gWx / 10.0, MG * gWy / 10.0, mixG);
             nG = mixT(nGround, uvG, gWx / 4.5, gWy / 4.5, uvG2, MG * gWx / 10.0, MG * gWy / 10.0, mixG) * 2.0 - 1.0;
             gl = dot(gnd, vec3(0.333));
             float gH = clamp((gl - 0.196) / 0.079, -2.0, 3.0);
             #ifdef RELIEF
             // Turn the relief of the turned layout back into the world's frame.
             if (mixG > 0.0) nG.xy = mix(nG.xy, nG.xy * MG, mixG);
             nG.xy *= mix(1.0, 1.2, rNear);
             if (rNear > 0.0) {
               rAmb = 1.0 + 0.13 * clamp(gH, -1.6, 1.6) * rNear;
               if (rLow > 0.0 && oneG > 0.0) {
                 float sc = mixG < 0.5 ? 1.0 : 2.2;
                 float o1 = (gravH(gp + rTo * 0.04 * sc, gWx * 1.3, gWy * 1.3, mixG) - gH) * 0.016 - 0.04 * rTan;
                 float occ = smoothstep(-0.008, 0.012, o1);
                 rDirect = mix(1.0, 1.2 * (1.0 - 0.75 * occ), rNear * rLow * oneG);
               }
             }
             #endif
             // Mottling at a few meters breaks up the even spread of pebbles.
             mottle = pn(wp * 0.35 + 7.0) * 0.6 + pn(wp * 1.1 + 3.0) * 0.4;
             gnd *= 0.82 + mottle * 0.36;

             // Packed soil, darker and smoother.
             wSoil = smoothstep(0.48, 0.66, pA + (mottle - 0.5) * 0.25);
             vec2 uvR = MR * wp / 7.0;
             vec3 soil = vec3(0.0);
             if (wSoil > 0.0) soil = textureGrad(tRock, uvR, MR * gWx / 7.0, MR * gWy / 7.0).rgb * vec3(0.7, 0.64, 0.6);
             // Declared as before, since footing.js patches this line.
             vec3 groundCol = mix(gnd, soil, wSoil * 0.8);
             if (wSoil > 0.0) {
               vec3 nR = tng(nRock, uvR, MR * gWx / 7.0, MR * gWy / 7.0) * vec3(0.7, 0.7, 1.0);
               #ifdef RELIEF
               nR.xy = nR.xy * MR;
               rDirect = mix(rDirect, 1.0, wSoil * 0.8); rAmb = mix(rAmb, 1.0, wSoil * 0.6);
               #endif
               nG = mix(nG, nR, wSoil * 0.8);
             }

             // Exposed cracked bedrock, with gravel lying in its hollows.
             vec2 uvB = MB * wp / 8.0;
             vec3 bed = textureGrad(tBed, uvB, MB * gWx / 8.0, MB * gWy / 8.0).rgb;
             bl = dot(bed, vec3(0.333));
             bed = mix(vec3(bl), bed, 0.6) * vec3(1.75, 1.6, 1.45);
             wBed = smoothstep(0.54, 0.62, pC + (bl - 0.15) * 0.8 + (mottle - 0.5) * 0.15);
             wBed *= 1.0 - smoothstep(0.24, 0.34, gl) * 0.6;
             float bH = clamp((bl - 0.155) / 0.048, -2.0, 2.5);
             #ifdef RELIEF
             vec3 nB = vec3(0.0, 0.0, 1.0);
             vec2 bp = uvB;
             float bEdge = 1.0 - abs(wBed * 2.0 - 1.0);
             if (wBed > 0.0) {
               vec2 bdx = MB * gWx / 8.0, bdy = MB * gWy / 8.0;
               vec3 raw = textureGrad(nBed, bp, bdx, bdy).rgb;
               nB = raw * 2.0 - 1.0;
               nB.z = mix(nB.z, sqrt(max(1.0 - dot(nB.xy, nB.xy), 0.05)), uBedH);
               bH = mix(bH, clamp(bedH(raw.b), -2.2, 2.2), uBedH);
               nB.xy = nB.xy * MB * mix(1.0, 1.4, rNear);
             }
             // Bedrock breaks through the gravel along its own relief.
             wBed = mix(wBed, smoothstep(0.32, 0.68, wBed + (bH * 0.22 - gH * 0.2) * bEdge), rBlend * 0.9);
             // Sand and grit settle in the cracks of the rock.
             float crack = (1.0 - smoothstep(-1.6, -0.5, bH)) * uBedH * rBlend;
             bed = mix(bed, vec3(0.30, 0.215, 0.14) * mix(1.0, clamp(grain, 0.75, 1.25), 0.8), crack * 0.45);
             #endif
             groundCol = mix(groundCol, bed, wBed);
             #ifdef RELIEF
             if (wBed > 0.0) {
               float bDirect = 1.0;
               if (rNear > 0.0 && rLow > 0.0 && uBedH > 0.5) {
                 vec2 sd = MB * rTo / 8.0, bdx = MB * gWx / 8.0 * 1.5, bdy = MB * gWy / 8.0 * 1.5;
                 float o1 = (bedH(textureGrad(nBed, bp + sd * 0.12, bdx, bdy).b) - bH) * 0.07 - 0.12 * rTan;
                 bDirect = mix(1.0, 1.15 * (1.0 - 0.75 * smoothstep(-0.025, 0.03, o1)), rNear * rLow);
               }
               rDirect = mix(rDirect, bDirect, wBed);
               rAmb = mix(rAmb, 1.0 + 0.16 * clamp(bH, -1.8, 1.5) * rNear, wBed);
               nG = mix(nG, nB, wBed);
             }
             #else
             if (wBed > 0.0) { vec3 nB = tng(nBed, uvB, MB * gWx / 8.0, MB * gWy / 8.0); nB.z = mix(nB.z, sqrt(max(1.0 - dot(nB.xy, nB.xy), 0.05)), uBedH); nG = mix(nG, nB, wBed); }
             #endif
             float stH = mix(gH * (1.0 - 0.5 * wSoil), bH + 0.4, wBed);

             // Thin drifts of sand that settle between the stones.
             float dN = pn(wp * vec2(0.08, 0.16) + 101.0) * 0.7 + pn(wp * 0.45) * 0.3;
             wDrift = smoothstep(0.58, 0.75, dN) * (1.0 - smoothstep(0.16, 0.3, gl) * 0.7) * 0.65;
             vec3 drift = vec3(0.38, 0.27, 0.18) * mix(clamp(grain, 0.75, 1.25), clamp(gl / 0.19, 0.6, 1.4), 0.5) * (0.85 + macro * 0.3);
             #ifdef RELIEF
             // Sand lies whole in the hollows while the taller stones stand clear of it.
             float dFill = smoothstep(0.56, 0.8, dN);
             float dHard = smoothstep(-0.5, 0.5, dFill * 2.8 - 1.6 - stH * 0.9) * smoothstep(0.0, 0.2, dFill);
             float dK = rBlend * (1.0 - apronK);
             wDrift = mix(wDrift, max(dHard * 0.85, wDrift * 0.45), dK);
             drift = mix(drift, vec3(0.37, 0.262, 0.172) * (1.0 + 0.09 * clamp(sH, -1.5, 1.5)) * mix(1.0, clamp(grain, 0.7, 1.3), 1.0) * (0.85 + macro * 0.3), dK);
             rDirect = mix(rDirect, 1.0, wDrift); rAmb = mix(rAmb, 1.0, wDrift);
             #endif
             groundCol = mix(groundCol, drift, wDrift);
             nG = mix(nG, vec3(0.0, 0.0, 1.0), wDrift * 0.4);
             #ifdef RELIEF
             nG = mix(nG, vec3(nS.xy * 0.7, 1.0), wDrift * 0.6 * dK);
             #endif

             // Broad color shifts between rust, ochre and gray stone.
             float hue = vn(wp * 0.03 + 140.0) * 0.7 + vn(wp * 0.12 + 160.0) * 0.3;
             vec3 tintG = mix(vec3(1.14, 0.9, 0.78), vec3(0.84, 0.92, 1.02), smoothstep(0.3, 0.7, hue));
             groundCol *= tintG * (0.8 + macro * 0.45) * 1.1;
             #ifdef RELIEF
             if (rBlend > 0.0 && rBand > 0.0 && cover < 1.0) {
               // Tongues of sand run out over the stones with the wind.
               vec2 wq = MW * wp;
               float tongue = (pn(wq * vec2(0.13, 0.42) + 311.0) - 0.5) * 2.6 + (pn(wq * vec2(0.7, 1.4) + 77.0) - 0.5) * 1.4;
               float ends = smoothstep(0.0, 0.25, cover) * (1.0 - smoothstep(0.75, 1.0, cover));
               float base = (cover - 0.5) * 4.8 + 0.1 + tongue * ends;
               // Only the larger stones break the surface of the sand ahead of the edge.
               float bigH = mix(clamp(gravH(gp, gWx + vec2(0.025, 0.0), gWy + vec2(0.0, 0.025), mixG) * 1.3, -1.5, 2.5) * (1.0 - 0.5 * wSoil), bH + 0.4, wBed);
               float lvl = base + (bigH * 0.45 + stH * 0.2 - clamp(sH, -1.5, 1.5) * 0.12) * (0.4 + 0.6 * ends);
               float aa = 0.14 + 0.6 * smoothstep(10.0, 60.0, rDist);
               float hard = smoothstep(-aa, aa, lvl);
               hard *= smoothstep(0.0, 0.1, cover);
               hard = max(hard, smoothstep(0.9, 1.0, cover));
               // A thin veil of blown sand lingers in the gaps beyond the edge.
               float veil = (1.0 - smoothstep(0.0, 1.8, base)) * smoothstep(-1.2, 0.0, base) * 0.4 * (1.0 - 0.6 * smoothstep(0.0, 1.5, stH)) * (1.0 - smoothstep(0.8, 1.0, cover)) * rBlend;
               groundCol = mix(groundCol, sandCol * 0.88, veil);
               nG = mix(nG, vec3(0.0, 0.0, 1.0), veil * 0.5);
               rDirect = mix(rDirect, 1.0, veil); rAmb = mix(rAmb, 1.0, veil);
               // Where the sand thins out its ripples die down a little.
               float thin = smoothstep(-1.4, 0.2, base) * smoothstep(0.0, 0.15, cover) * rBlend;
               vec3 sMid2 = vec3(0.512, 0.409, 0.271) * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro) * mix(1.0, clamp(grain, 0.6, 1.4), 0.6);
               sandCol = mix(sandCol, sMid2 * vec3(0.97, 0.95, 0.93), thin * 0.35);
               nS.xy *= 1.0 - 0.35 * thin;
               sDirect = mix(sDirect, 1.0, thin * 0.5); sAmb = mix(sAmb, 1.0, thin * 0.5);
               // Contact shade where sand meets stone.
               sandCol *= 1.0 - 0.12 * smoothstep(-0.5, 0.0, lvl) * rBlend;
               wG = mix(wSoft, hard, rBlend);
             } else if (rBlend > 0.0 && rBand > 0.0) wG = mix(wSoft, 1.0, rBlend);
             #endif
             groundOut = groundCol;
           }
           vec3 groundCol = groundOut;
           float slope = 1.0 - vWNrm.y;
           float wC = clamp(max(vLayers.y, smoothstep(0.25, 0.45, slope)), 0.0, 1.0);
           float wSp = clamp(vLayers.z * (0.6 + micro * 0.8), 0.0, 1.0);

           // Cliff walls: bedded sandstone, cut by gullies, with sand lying on the ledges and at the foot.
           vec3 cliffCol = vec3(0.0);
           vec3 nC = vec3(0.0, 0.0, 1.0);
           vec3 cdx = dFdx(vWPos), cdy = dFdy(vWPos);
           if (wC > 0.0) {
             vec3 cn = normalize(vWNrm);
             vec3 bw = pow(abs(cn) * vec3(1.5, 1.0, 1.5), vec3(6.0)); bw /= (bw.x + bw.y + bw.z);
             vec2 wp = vWPos.xz;
             float cDist = length(vViewPosition) * vApron.w;
             float cNear = 1.0 - smoothstep(40.0, 140.0, cDist);
             float cMid = 1.0 - smoothstep(150.0, 420.0, cDist);
             // Gullies run down the fall line.
             vec2 gp = wp / 9.0;
             float g0 = vn(gp) * 0.65 + vn(gp * 2.6 + 5.0) * 0.35;
             float gX = vn(gp + vec2(0.12, 0.0)) * 0.65 + vn(gp * 2.6 + vec2(5.31, 5.0)) * 0.35;
             float gZ = vn(gp + vec2(0.0, 0.12)) * 0.65 + vn(gp * 2.6 + vec2(5.0, 5.31)) * 0.35;
             vec2 gGrad = vec2(gX - g0, gZ - g0) / 1.08;
             // Beds of uneven thickness, warped and broken up along the wall.
             float along = (wp.x + wp.y * 0.7) / 14.0;
             float brk = vn(vec2(along, vWPos.y / 5.0) + 31.0);
             float bedY = vWPos.y / 4.0 + (vn(wp / 50.0) - 0.5) * 2.0 + (g0 - 0.5) * 0.7 + (vn(wp / 4.0) - 0.5) * 0.2;
             bedY += 0.35 * sin(bedY * 1.7);
             float bedI = floor(bedY), bedF = fract(bedY);
             float bedR2 = h21(vec2(bedI, 19.0));
             float bedAA = clamp((length(cdx) + length(cdy)) * 0.4, 0.03, 0.3);
             float bedOn = (0.35 + 0.65 * smoothstep(0.25, 0.6, brk)) * cMid;
             float lip = smoothstep(0.0, 0.35 + bedAA, bedF) * (1.0 - smoothstep(0.75 - bedAA, 1.0, bedF));

             const float S1 = 1.0 / 13.0, S2 = 1.0 / 5.0, S3 = 1.0 / 37.0;
             vec3 cp = vWPos * S1 + vec3(g0 * 0.15, g0 * 0.05, g0 * 0.15);
             vec3 cq = vWPos * S2 + 0.37;
             vec3 cr = vWPos * S3 + 0.61;
             vec3 ax = cdx * S1, ay = cdy * S1, bx = cdx * S2, by = cdy * S2, ex = cdx * S3, ey = cdy * S3;
             const vec3 CL = vec3(0.3, 0.55, 0.15);
             float wallL = (dot(textureGrad(tCliff, cp.zy, ax.zy, ay.zy).rgb, CL) * bw.x + dot(textureGrad(tCliff, cp.xy, ax.xy, ay.xy).rgb, CL) * bw.z) / 0.117;
             float bigL = (dot(textureGrad(tBed, cr.zy, ex.zy, ey.zy).rgb, CL) * bw.x + dot(textureGrad(tBed, cr.xy, ex.xy, ey.xy).rgb, CL) * bw.z) / 0.162 + bw.y;
             float topL = dot(textureGrad(tBed, cp.xz * 1.3, ax.xz * 1.3, ay.xz * 1.3).rgb, CL) / 0.162;
             float L = (wallL + topL) * mix(1.0, clamp(bigL, 0.5, 1.6), 0.45);
             float L2 = 1.0;
             vec2 t1 = textureGrad(nCliff, cp.zy, ax.zy, ay.zy).xy * 2.0 - 1.0;
             vec2 t2 = textureGrad(nCliff, cp.xy, ax.xy, ay.xy).xy * 2.0 - 1.0;
             vec2 t3 = textureGrad(nBed, cp.xz * 1.3, ax.xz * 1.3, ay.xz * 1.3).xy * 2.0 - 1.0;
             vec2 e1 = textureGrad(nBed, cr.zy, ex.zy, ey.zy).xy * 2.0 - 1.0;
             vec2 e2 = textureGrad(nBed, cr.xy, ex.xy, ey.xy).xy * 2.0 - 1.0;
             vec3 pert = vec3(0.0, t1.y, t1.x) * bw.x + vec3(t2.x, t2.y, 0.0) * bw.z + vec3(t3.x, 0.0, t3.y) * bw.y;
             pert += (vec3(0.0, e1.y, e1.x) * bw.x + vec3(e2.x, e2.y, 0.0) * bw.z) * 0.7;
             if (cNear > 0.0) {
               float f = (dot(textureGrad(tBed, cq.zy, bx.zy, by.zy).rgb, CL) * bw.x
                 + dot(textureGrad(tBed, cq.xz, bx.xz, by.xz).rgb, CL) * bw.y
                 + dot(textureGrad(tBed, cq.xy, bx.xy, by.xy).rgb, CL) * bw.z) / 0.162;
               L2 = mix(1.0, f, 0.6 * cNear);
               vec2 u1 = textureGrad(nBed, cq.zy, bx.zy, by.zy).xy * 2.0 - 1.0;
               vec2 u2 = textureGrad(nBed, cq.xy, bx.xy, by.xy).xy * 2.0 - 1.0;
               vec2 u3 = textureGrad(nBed, cq.xz, bx.xz, by.xz).xy * 2.0 - 1.0;
               pert += (vec3(0.0, u1.y, u1.x) * bw.x + vec3(u2.x, u2.y, 0.0) * bw.z + vec3(u3.x, 0.0, u3.y) * bw.y) * 0.9 * cNear;
             }
             float steep = smoothstep(0.12, 0.45, slope);
             float band = smoothstep(0.0, 1.0, vn(vec2(bedY * 1.3, 3.5)));
             vec3 stoneT = mix(vec3(0.25, 0.13, 0.06), vec3(0.29, 0.19, 0.11), mix(0.45, band, steep));
             stoneT *= mix(1.0, (0.85 + brk * 0.3) * (1.0 + (bedR2 - 0.5) * 0.16 * bedOn), steep);
             float Lc = clamp(1.0 + (L * L2 - 1.0) * 1.6, 0.2, 2.2);
             cliffCol = stoneT * Lc * (0.85 + macro * 0.3);
             // Hollows and the undersides of beds hold shade.
             float hollow = smoothstep(0.25, 0.7, g0);
             float cav = mix(1.0, 0.6 + 0.5 * hollow, steep) * mix(1.0, 0.7 + 0.38 * lip, steep * bedOn);
             cav *= mix(0.65, 1.08, smoothstep(0.45, 1.25, L));
             cliffCol *= cav;
             // Each bed juts out a little: its top faces up, its underside down.
             float ledge = (smoothstep(0.65, 0.9, bedF) * (1.0 - smoothstep(0.9, 1.0, bedF)) * 0.9 - (1.0 - smoothstep(0.0, 0.35, bedF)) * 0.7) * steep * bedOn;
             vec3 cN = normalize(cn + pert * 1.6 - vec3(gGrad.x, 0.0, gGrad.y) * 6.0 * steep + vec3(0.0, ledge, 0.0));
             // Sand settles on upward faces and banks up against the foot of the wall.
             float ragC = (L - 1.0) * 0.3 + (g0 - 0.5) * 0.5 + (micro - 0.5) * 0.15;
             float onLedge = smoothstep(0.88, 1.0, mix(cn.y, cN.y, 0.4) + ragC * 0.2) * 0.5;
             float foot = (1.0 - smoothstep(0.15, 0.7, vLayers.y + ragC)) * step(0.0001, vLayers.y);
             float driftC = clamp(max(onLedge, foot), 0.0, 1.0);
             // Ripples drawn from above smear on a slope, so the banked sand is smoother there.
             vec3 bank = mix(sandCol, vec3(0.50, 0.335, 0.175) * (0.9 + macro * 0.2) * mix(1.0, clamp(L2, 0.75, 1.25), 0.5), steep * 0.8);
             vec3 under = mix(bank, groundCol, wG);
             cliffCol = mix(cliffCol / 0.85, under, driftC);
             gCliffN = normalize(mix(cN, normalize(cn + pert * 0.25), driftC * 0.8));
             gCliffK = wC * (1.0 - driftC * (0.7 - 0.6 * steep));
           }

           vec3 spiceCol = vec3(0.55, 0.13, 0.03) * (0.45 + sl * 1.4);
           vec3 col = mix(sandCol, spiceCol, wSp * 0.85);
           float spRough = 0.0, spSheen = 0.0;
           #ifdef RELIEF
           // Spice as a mineral deposit: heavy grains settle in ripple troughs and lie in wind-laid drifts,
           // thin ochre dust gives way to deep rust, and the thickest ground cakes into clotted crust.
           if (vLayers.z > 0.002 && wG < 1.0) {
             float spS = vLayers.z, spK = spS * 0.85;
             float spOn = smoothstep(0.0, 0.08, spS);
             float spNear = 1.0 - smoothstep(22.0, 70.0, rDist);
             float spMid = 1.0 - smoothstep(45.0, 170.0, rDist);
             float spStill = (1.0 - max(pit, rutK)) * (1.0 - 0.8 * apronK);
             float spHeavy = smoothstep(0.55, 0.95, spS);
             // Drifts drawn out along the wind, bent so they never run straight.
             vec2 spQ = MW * wp;
             float spBend = pn(spQ * 0.1 + 613.0) - 0.5;
             spQ += vec2(spBend, macro - 0.5) * 8.0;
             float spA = pn(spQ * vec2(0.13, 0.286) + 401.0);
             float spB = pn(spQ * vec2(0.38, 0.836) + 517.0);
             float spC2 = 0.5, spFea = 0.0;
             if (spNear > 0.0) {
               spC2 = pn(spQ * vec2(1.1, 2.42) + 911.0);
               // Feathery grain of the deposit, read from the soil texture.
               vec2 spSc = vec2(1.0 / 16.0, 1.0 / 8.0);
               vec2 spU = (MW * wp) * spSc, spUx = (MW * gWx) * spSc, spUy = (MW * gWy) * spSc;
               spFea = clamp((dot(textureGrad(tRock, spU, spUx * 2.0 + vec2(0.004, 0.0), spUy * 2.0 + vec2(0.0, 0.004)).rgb, vec3(0.333)) - 0.204) / 0.05, -2.2, 2.2);
             }
             float spDrift = (spA * 0.42 + spB * 0.36 + mix(0.5, spC2, spNear) * 0.22 - 0.5) / 0.128;
             float spGrit = clamp((grain - 1.0) / 0.13, -2.5, 2.5) * near;
             float spRip = clamp(sH, -2.0, 2.0);
             float wR0 = mix(0.85, 0.5, spHeavy);
             float wR = wR0 * spNear * spStill, wF = 0.45 * spNear, wGr = 0.18 * near;
             float spZ = spDrift * 0.65 - spRip * wR + spFea * wF + spGrit * wGr;
             float spN0 = 0.625 + wR0 * wR0;
             float spN1 = 0.4225 + wR * wR + wF * wF + wGr * wGr;
             spZ /= sqrt(spN1);
             // Share of the ground the deposit covers: scattered tongues where thin, a broken sheet where thick.
             float spM = mix(0.27, 0.8, smoothstep(0.05, 0.95, spS));
             float spTh = -log(spM / (1.0 - spM)) / 1.62;
             float spW = 0.6 + 0.8 * (1.0 - spNear);
             float spCov = smoothstep(spTh - spW, spTh + spW, spZ);
             // As the fine sorting fades with distance the broad drifts weaken with it, leaving no bare blotches.
             float spVar = mix(0.4, 1.0, spMid) * mix(1.0, sqrt(spN1 / spN0), 0.85);
             // The spread is centred on the old strength, so the average colour of a field holds.
             float spSpan = min(mix(0.62, 0.3, spHeavy), min(spK * 0.75 / spM, (1.0 - spK) / (1.0 - spM))) * spVar;
             float spD = (spCov - spM) * spSpan * (1.0 - 0.7 * max(pit, rutK));
             float spR = spK + spD;
             // Body of the deposit carries the ripples' own light and shade.
             float spBody = 1.0 + (sl / 0.397 - 1.0) * 0.62;
             vec3 spCol = vec3(0.55, 0.13, 0.03) * max(spBody, 0.0);
             // Thin dust is ochre, thick spice a deeper rust.
             float spT = clamp(spD * 3.0, -1.0, 1.0);
             spCol *= vec3(1.0) + vec3(0.03, -0.2, -0.3) * spT;
             spCol *= mix(vec3(1.0, 1.1, 1.12), vec3(1.0, 0.98, 0.97), spHeavy);
             // Within a thick bed the mineral shifts between cinnamon and deep rust.
             float spC = 0.0;
             if (spS > 0.45) spC = (pn(wp * 0.16 + 733.0) * 0.55 + pn(wp * 0.55 + 811.0) * 0.45 - 0.5) / 0.152;
             float spBed = clamp(spC * 0.7 + spDrift * 0.7, -2.0, 2.0) * spHeavy * mix(0.5, 1.0, spMid) * 1.2;
             spCol *= vec3(1.0 - 0.08 * spBed, 1.0 - 0.18 * spBed, 1.0 - 0.18 * spBed);
             vec3 spOut = mix(sandCol, spCol, spR);
             // Sorting shows more in hue than in brightness.
             spOut *= 1.0 + spD * 0.3;
             spOut *= 1.0 + 0.042 * spGrit * spK;
             // Caked crust where the deposit lies thickest; loose, matte powder elsewhere.
             float spCrK = smoothstep(0.45, 0.85, spS) * spStill * (1.0 - smoothstep(22.0, 60.0, rDist));
             if (spCrK > 0.0) {
               spC += (0.5 - vLayers.w) * 0.8 + spFea * 0.35;
               vec2 cu = MG * wp / 4.0, cx = MG * gWx / 4.0, cy = MG * gWy / 4.0;
               float cH = 0.0, cG = 0.0, spCr = 0.0, cLip = 0.0, spE = spC - spRip * 0.35;
               vec2 cN = vec2(0.0);
               if (spE > -1.6) {
                 vec3 cRaw = textureGrad(nBed, cu, cx, cy).rgb;
                 cG = clamp((dot(textureGrad(tRock, cu * 1.3, cx * 1.3, cy * 1.3).rgb, vec3(0.333)) - 0.204) / 0.082, -2.0, 2.5);
                 cH = mix(cG, clamp(bedH(cRaw.b), -2.2, 2.2), uBedH);
                 cN = (cRaw.xy * 2.0 - 1.0) * MG;
                 spCr = smoothstep(0.1, 0.4, spE + (cH * 0.7 + cG * 0.5) * 0.6);
                 cLip = (1.0 - abs(spCr * 2.0 - 1.0)) * spCrK;
                 spCr *= spCrK;
               }
               vec3 spMean = mix(vec3(0.53, 0.354, 0.19), vec3(0.55, 0.13, 0.03), spK);
               if (spCr > 0.0) {
                 cN += (tng(nRock, cu * 1.3, cx * 1.3, cy * 1.3).xy) * MG * 0.3;
                 // Compacted mineral: a deeper rust, with paler grains on the raised crumbs.
                 vec3 crustCol = mix(spOut, spMean, 0.7) * vec3(0.93, 0.84, 0.84) * (1.0 + 0.16 * (cH * 0.6 + cG * 0.6));
                 crustCol *= mix(vec3(1.0), vec3(1.05, 1.35, 1.6), smoothstep(0.8, 2.4, cG) * 0.8);
                 spOut = mix(spOut, crustCol, spCr * 0.95) * (1.0 - 0.06 * cLip);
                 nS.xy = nS.xy * (1.0 - 0.6 * spCr) + cN * 1.1 * spCr;
                 sDirect = mix(sDirect, 1.0 + 0.14 * cH * rLow, spCr * 0.8);
                 sAmb = mix(sAmb, 1.0 + 0.13 * clamp(cH, -1.8, 1.5), spCr);
                 // A faint, broad sheen on the raised crumbs; nothing small enough to sparkle.
                 spSheen = 0.8 * spCr * smoothstep(-0.2, 1.5, cH) * (1.0 - smoothstep(12.0, 30.0, rDist));
               }
               // Loose powder: a little paler and fully matte.
               float spPw = (1.0 - spCr) * spCrK;
               spOut *= 1.0 + vec3(0.04, 0.08, 0.08) * spPw;
               nS.xy *= 1.0 - 0.15 * spPw * smoothstep(0.0, 1.5, spDrift);
               spRough = -0.12 * spCr + 0.08 * spPw;
             }
             col = mix(col, spOut, spOn);
           }
           #endif
           col = mix(col, groundCol, wG);
           col = mix(col, cliffCol * 0.85, wC);
           // Troughs of the ground swells sit slightly darker than their crests.
           col *= mix(0.86, 1.08, vLayers.w);
           gNrm = normalize(mix(mix(nS, nG, wG), nC, wC));
           gRough = mix(0.92 + spRough * (1.0 - wC), mix(0.85, 0.7, wBed), wG);
           #ifdef RELIEF
           gDirect = mix(mix(sDirect, rDirect, wG), 1.0, wC);
           gAmb = mix(mix(sAmb, rAmb, wG), 1.0, wC);
           gSheen = (gSheen * (1.0 - wSp) + spSheen) * (1.0 - wG) * (1.0 - wC) * (1.0 - uWet.x);
           #endif
           if (uWet.x > 0.0) {
             float wet = uWet.x, dist = length(vViewPosition);
             float hard = max(wG, wC);
             // Rain reads these patches on open sand too.
             if (wG <= 0.0) {
               pA = pn(wp * 0.06 + 21.0) * 0.6 + pn(wp * 0.2 + 4.0) * 0.4;
               pB = vn(wp * 0.09 + 57.0) * 0.6 + vn(wp * 0.3 + 9.0) * 0.4;
               mottle = pn(wp * 0.35 + 7.0) * 0.6 + pn(wp * 1.1 + 3.0) * 0.4;
             }
             // Water runs off into the troughs between swells.
             float rag = (mottle - 0.5) * 0.4 + (pB - 0.5) * 0.6 + (micro - 0.5) * 0.1;
             float level = vLayers.w + rag;
             // Within a trough the water stands in separate hollows a few meters across.
             float basin = level + (vn(wp * 0.28 + 211.0) - 0.5) * 0.7 + (mottle - 0.5) * 0.2;
             float flat_ = (1.0 - smoothstep(0.02, 0.08, slope)) * (1.0 - wC);
             float fill = smoothstep(0.35, 1.0, wet);
             float damp = max(1.0 - smoothstep(0.1, 0.45, level), 1.0 - smoothstep(0.05, 0.3, basin)) * (1.0 - wC);
             // Porous sand drinks it in; stone and packed soil hold shallow pools.
             float brim = 0.04 - (1.0 - fill) * 0.3;
             float grit = mix((sl - 0.4) * 0.12, (mix(gl, bl, wBed) - mix(0.19, 0.15, wBed)) * 0.35, wG);
             float soft = 0.03 + smoothstep(20.0, 120.0, dist) * 0.08;
             wetPool = (1.0 - smoothstep(brim - soft, brim + soft, basin + grit)) * flat_ * smoothstep(0.0, 0.3, fill) * smoothstep(0.4, 0.9, wG);
             float soakK = wet * (0.85 + 0.15 * mottle);
             col = wetAlbedo(col, mix(0.66, 0.62, hard), soakK);
             // Damp patches show while sand is soaking or drying and even out once it is soaked through.
             float sandDamp = damp * mix(1.0, 0.25, smoothstep(0.6, 1.0, wet));
             col *= 1.0 - wet * mix(sandDamp * 0.36, damp * 0.25, wG);
             col = mix(col, mix(col, vec3(dot(col, vec3(0.333))), 0.3) * 0.6, wetPool);
             // Bare stone shines more than loose gravel; sand stays matte.
             float stone = mix(0.35, 0.9, max(wBed, wSoil * 0.7)) * (1.0 - wDrift * 0.7);
             stone *= 0.6 + 0.7 * smoothstep(0.3, 0.7, mottle) + damp * 0.3;
             wetSheen = wet * mix(sandDamp * 0.08, mix(stone, 0.4, wC), hard);
             if (dist < 24.0 && uWet.y > 0.0 && wetPool > 0.02) {
               wetRing = (wetRings(wp, 0.7, 0.0) + wetRings(wp, 1.0, 3.3)) * (1.0 - smoothstep(10.0, 24.0, dist));
             }
             gNrm = normalize(mix(gNrm, vec3(0.0, 0.0, 1.0), wetPool * 0.85));
             gRough = mix(gRough, mix(0.88, 0.62, hard), wet * 0.8);
             gRough = mix(gRough, 0.4, wetPool);${D.FPDownpour ? D.FPDownpour.soakBody : ''}
           }
           diffuseColor.rgb *= col;`
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace(
          '#include <fog_fragment>',
          `vec3 gLit = gl_FragColor.rgb;
           #include <fog_fragment>
           #if defined( USE_FOG ) && defined( FOG_EXP2 )
           if (gSun.w > 0.0) {
             // Seen from afar, the cliffs around the field become the nearest ridge of the range.
             float gD2 = length(vGRay);
             float gK = smoothstep(380.0, 700.0, gD2 * sqrt(vApron.w)) * smoothstep(0.5, 5.0, vWPos.y) * gSun.w * (1.0 - smoothstep(0.0022, 0.0045, fogDensity));
             if (gK > 0.001) {
               vec3 gDir2 = vGRay / gD2;
               vec3 gA = gAir(fogColor, gDir2);
               float along = (vWPos.x + vWPos.z) * 0.7 + (vWPos.x - vWPos.z) * 0.3;
               vec2 gp = vec2(along / 45.0 + vWPos.y / 60.0, vWPos.y / 22.0);
               float gully = vn(gp) * 0.6 + vn(gp * vec2(2.7, 1.8) + 9.0) * 0.4;
               float mass = vn(vWPos.xz / 160.0 + 3.0);
               float gF = gFacing(gDir2);
               float gBack = smoothstep(0.1, 1.0, gF) * (1.0 - smoothstep(0.4, 0.8, gSun.y));
               vec3 stone = fogColor * vec3(0.5, 0.4, 0.35) * (0.4 + 1.2 * smoothstep(0.2, 0.8, gully)) * (1.0 - 0.35 * gBack);
               stone = mix(stone, gLit * (0.55 + 0.6 * gully), 0.45);
               float veil = mix(0.55, 0.25, smoothstep(1.0, 14.0, vWPos.y)) + (mass - 0.5) * 0.3;
               vec3 ridge = mix(stone, mix(gPlain(gA), gA, smoothstep(0.0, 20.0, vWPos.y)), veil);
               gl_FragColor.rgb = mix(gl_FragColor.rgb, ridge, gK);
             }
           }
           #endif`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `vec3 wn = normalize(vWNrm);
           // Lean gentle slopes a little further so the swells catch the light.
           float lean = 1.0 + 1.2 * (1.0 - smoothstep(0.06, 0.2, 1.0 - wn.y));
           wn = normalize(vec3(wn.x * lean, wn.y, wn.z * lean));
           vec3 tX = normalize(cross(wn, vec3(0.0, 0.0, 1.0)));
           vec3 tZ = cross(tX, wn);
           vec3 pn = normalize(wn + (tX * gNrm.x + tZ * gNrm.y) * 0.9);
           if (gCliffK > 0.0) pn = normalize(mix(pn, gCliffN, gCliffK));
           normal = normalize((viewMatrix * vec4(pn, 0.0)).xyz);
           if (uWet.x > 0.0) {
             // Soften the fine relief the sky is mirrored in, so it never sparkles.
             float far = smoothstep(10.0, 80.0, length(vViewPosition));
             wetN = normalize(mix(pn, normalize(vWNrm), mix(0.6, 0.95, far)));
             wetN = normalize(mix(wetN, vec3(0.0, 1.0, 0.0), wetPool * 0.8));
             wetCloud = mix(0.7, 1.3, smoothstep(0.3, 0.7, pA));
           }`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
           #ifdef RELIEF
           // Relief of the ground: its own small shadows and the sky its hollows cannot see.
           reflectedLight.directDiffuse *= gDirect;
           reflectedLight.indirectDiffuse *= 1.0 - (1.0 - min(gDirect, 1.0)) * vec3(0.12, 0.11, 0.07);
           reflectedLight.directSpecular *= min(gDirect, 1.0);
           reflectedLight.indirectDiffuse *= gAmb;
           reflectedLight.indirectSpecular *= gAmb;
           if (gSheen > 0.0) {
             // Fine grains scatter a soft sheen forward at grazing angles.
             vec3 sV = normalize(cameraPosition - vWPos);
             float graze = 1.0 - clamp(dot(sV, pn), 0.0, 1.0);
             graze *= graze; graze *= graze;
             float fwd = clamp(dot(-sV, rSun) * 0.5 + 0.5, 0.0, 1.0);
             reflectedLight.directSpecular += reflectedLight.directDiffuse * vec3(1.0, 1.02, 1.06) * (0.16 * 3.0 * graze * (0.35 + fwd * fwd) * gSheen);
             reflectedLight.directDiffuse *= 1.0 - 0.06 * gSheen;
             reflectedLight.indirectSpecular += reflectedLight.indirectDiffuse * vec3(0.95, 1.0, 1.1) * (0.16 * 1.2 * graze * gSheen);
             reflectedLight.indirectDiffuse *= 1.0 - 0.03 * gSheen;
           }
           #endif
           if (uWet.x > 0.0) {
             vec3 V = normalize(cameraPosition - vWPos);
             vec3 film = wetSky(V, wetN, 0.7) * wetSheen * 1.3;
             vec3 pool = (wetSky(V, wetN, 0.15) * 1.1 + uWetSky.rgb * 0.1) * wetCloud;
             vec3 add = mix(film, pool, wetPool);
             add += uWetSky.rgb * wetRing * wetPool * 0.5 * (1.0 + uWet.w * 2.0);${D.FPDownpour ? 'vec3 soakN = pn;' + D.FPDownpour.soakLight : ''}
             reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * (1.0 - wetPool * 0.6) + add;
             reflectedLight.directSpecular *= 1.0 - wetPool * 0.5;
           }`
        );
      if (D.FPBurnGround) D.FPBurnGround.patch(sh);
    };
    return mat;
  }

  function noise3(x, y, z) {
    const iz = Math.floor(z);
    let f = z - iz;
    f = f * f * (3 - 2 * f);
    const a = noise(x + iz * 37.3, y + iz * 17.1);
    const b = noise(x + (iz + 1) * 37.3, y + (iz + 1) * 17.1);
    return a + (b - a) * f;
  }

  /**
   * A weathered block of desert rock: fracture faces with worn edges, beds that jut and recede,
   * and a foot that runs deep enough to stay buried on a slope. `cav` holds how open each point is.
   */
  function rockGeometry(THREE, seed, detail, small) {
    const src = new THREE.IcosahedronGeometry(1, detail);
    const sp = src.attributes.position;
    const rnd = (k) => hash(seed * 7 + k, seed * 3 + k * 11);
    const kind = seed % 3;
    // Block, slab and wedge proportions.
    const ex = [1.25, 1.3, 1.18][kind], ey = [0.85, 0.76, 0.92][kind], ez = [1.15, 1.18, 1.12][kind];
    const cuts = [];
    const nCuts = small ? 6 : 9;
    for (let k = 0; k < nCuts; k++) {
      const a = (k / nCuts) * 6.283 + rnd(k) * 0.9;
      const up = k === 0 ? 0.95 : -0.05 + rnd(k + 20) * 0.75;
      const c = Math.sqrt(1 - up * up);
      cuts.push({ x: Math.cos(a) * c, y: up, z: Math.sin(a) * c, d: k === 0 ? 0.78 + rnd(k + 40) * 0.12 : 0.74 + rnd(k + 40) * 0.2 });
    }
    const cracks = [];
    for (let k = 0; k < (small ? 1 : 3); k++) {
      const a = rnd(k + 60) * 6.283, up = rnd(k + 70) * 0.8 - 0.2;
      const c = Math.sqrt(1 - up * up);
      cracks.push({ x: Math.cos(a) * c, y: up, z: Math.sin(a) * c, o: (rnd(k + 80) - 0.5) * 0.9 });
    }
    const bedTilt = (rnd(99) - 0.5) * 0.5;
    const beds = 2.5 + rnd(98) * 2.5;
    const depth = small ? 0.6 : 0.5;
    const smin = (a, b, k) => {
      const h = Math.max(k - Math.abs(a - b), 0) / k;
      return Math.min(a, b) - h * h * k * 0.25;
    };
    const shape = (x, y, z) => {
      // Below the waist the block carries straight on down.
      const low = Math.max(0, -y);
      const yy = y < 0 ? 0 : y;
      const hl = Math.hypot(x, z) || 1e-4;
      const dx = y < 0 ? x / hl : x, dz = y < 0 ? z / hl : z;
      let r = 1.12;
      for (const c of cuts) {
        const t = dx * c.x + yy * c.y + dz * c.z;
        if (t > 0.05) r = smin(r, c.d / t, small ? 0.25 : 0.2);
      }
      const px = dx * r, py = (y < 0 ? -low * 0.3 : y * r), pz = dz * r;
      const n1 = noise3(px * 1.6 + seed, py * 1.6, pz * 1.6) - 0.5;
      const n2 = small ? 0 : noise3(px * 4.2 + seed, py * 4.2, pz * 4.2) - 0.5;
      const n3 = small ? 0 : noise3(px * 9 + seed, py * 9, pz * 9) - 0.5;
      let d = n1 * 0.18 + n2 * 0.08 + n3 * 0.03;
      let open = 0.85 + n1 * 0.5 + n2 * 1.5;
      if (!small) {
        const by = (py + px * bedTilt) * beds + n1 * 0.8;
        const bi = Math.floor(by), bf = by - bi;
        const jut = (hash(bi + 50, seed) - 0.5) * 0.07;
        const side = 1 - smooth(0.6, 0.95, yy);
        const groove = 1 - smooth(0, 0.22, Math.min(bf, 1 - bf));
        d += (jut - groove * 0.035) * side;
        open -= groove * 0.2 * side;
      }
      for (const c of cracks) {
        const t = Math.abs(px * c.x + py * c.y + pz * c.z - c.o + n1 * 0.25 + n2 * 0.1);
        const g = 1 - smooth(0.0, small ? 0.2 : 0.1, t);
        d -= g * (small ? 0.08 : 0.07) * smooth(-0.1, 0.3, y);
        open -= g * 0.35;
      }
      r += d * (0.4 + 0.6 * smooth(0, 0.4, y)) + low * 0.1;
      const oy = y < 0 ? -low * depth : y * r * ey;
      return [dx * r * ex, oy, dz * r * ez, Math.max(0.25, Math.min(1.1, open))];
    };

    const count = sp.count;
    const P = new Float32Array(count * 3), C = new Float32Array(count);
    const key = new Int32Array(count);
    const seen = new Map();
    for (let i = 0; i < count; i++) {
      const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i);
      const id = Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
      let j = seen.get(id);
      if (j === undefined) {
        j = i;
        seen.set(id, i);
        const l = Math.hypot(x, y, z);
        const o = shape(x / l, y / l, z / l);
        P[i * 3] = o[0]; P[i * 3 + 1] = o[1]; P[i * 3 + 2] = o[2]; C[i] = o[3];
      } else {
        P[i * 3] = P[j * 3]; P[i * 3 + 1] = P[j * 3 + 1]; P[i * 3 + 2] = P[j * 3 + 2]; C[i] = C[j];
      }
      key[i] = j;
    }
    src.dispose();
    // Fit every shape to about the same footprint.
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, top = 0;
    for (let i = 0; i < count; i++) {
      x0 = Math.min(x0, P[i * 3]); x1 = Math.max(x1, P[i * 3]);
      z0 = Math.min(z0, P[i * 3 + 2]); z1 = Math.max(z1, P[i * 3 + 2]);
      top = Math.max(top, P[i * 3 + 1]);
    }
    const fx = [2.3, 2.45, 2.15][kind] / (x1 - x0), fz = [2.15, 2.1, 2.0][kind] / (z1 - z0), fy = [0.8, 0.7, 0.88][kind] / top;
    for (let i = 0; i < count; i++) {
      P[i * 3] = (P[i * 3] - (x0 + x1) / 2) * fx;
      P[i * 3 + 2] = (P[i * 3 + 2] - (z0 + z1) / 2) * fz;
      if (P[i * 3 + 1] > 0) P[i * 3 + 1] *= fy;
    }
    // Smooth across worn curves, keep the sharper breaks.
    const F = new Float32Array(count);
    const around = new Map();
    for (let t = 0; t < count / 3; t++) {
      const i = t * 9;
      const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2];
      const vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      F[t * 3] = nx / l; F[t * 3 + 1] = ny / l; F[t * 3 + 2] = nz / l;
      for (let k = 0; k < 3; k++) {
        const id = key[t * 3 + k];
        let a = around.get(id);
        if (!a) around.set(id, (a = []));
        a.push(t);
      }
    }
    const N = new Float32Array(count * 3);
    const crease = small ? 0.5 : 0.6;
    for (let i = 0; i < count; i++) {
      const t = (i / 3) | 0;
      let nx = 0, ny = 0, nz = 0;
      for (const u of around.get(key[i])) {
        const dt = F[t * 3] * F[u * 3] + F[t * 3 + 1] * F[u * 3 + 1] + F[t * 3 + 2] * F[u * 3 + 2];
        if (dt < crease) continue;
        nx += F[u * 3]; ny += F[u * 3 + 1]; nz += F[u * 3 + 2];
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      N[i * 3] = nx / l; N[i * 3 + 1] = ny / l; N[i * 3 + 2] = nz / l;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    g.setAttribute('cav', new THREE.BufferAttribute(C, 1));
    return g;
  }

  /** Triplanar desert stone for boulders and loose stones, with sand banked against the foot. */
  function rockMaterial(THREE) {
    const T = D.FPAssets.tex;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, {
        tStone: { value: T.rock.diff },
        nStone: { value: T.rock.nor },
        aStone: { value: T.rock.arm },
        tWall: { value: T.cliffwall.diff },
        nWall: { value: T.cliffwall.nor },
        tGrit: { value: T.sand.diff },
      });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float cav; attribute vec4 seat; attribute vec4 seat2; attribute vec3 groundN; attribute vec3 tintC; varying vec3 vTint; varying float vLens;
          varying vec3 vRP; varying vec3 vRN; varying vec4 vSeat; varying vec4 vSeat2; varying vec3 vGroundN;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
          mat4 rM = modelMatrix * instanceMatrix;
          vRP = (rM * vec4(transformed, 1.0)).xyz;
          vRN = normalize(mat3(rM) * objectNormal);
          vSeat = vec4(vRP.y - (seat.x * vRP.x + seat.y * vRP.z + seat.z), seat.w, cav, 0.0);
          vGroundN = normalize(vec3(-seat.x, 1.0, -seat.y)); vTint = vec3(1.0);
          #else
          vRP = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vRN = normalize(mat3(modelMatrix) * objectNormal);
          vSeat = seat;
          vGroundN = groundN; vTint = tintC;
          #endif
          vSeat2 = seat2;
          float lens = projectionMatrix[1][1] * 0.7002; vLens = 1.0 / mix(1.0, lens, smoothstep(1.25, 1.9, lens));`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D tStone, nStone, aStone, tWall, nWall, tGrit;
          varying vec3 vRP; varying vec3 vRN; varying vec4 vSeat; varying vec4 vSeat2; varying vec3 vGroundN; varying vec3 vTint; varying float vLens;
          float rh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float rn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(rh(i),rh(i+vec2(1,0)),f.x), mix(rh(i+vec2(0,1)),rh(i+vec2(1,1)),f.x), f.y); }
          vec3 rN; float rAO; float rRough;`)
        .replace('#include <map_fragment>', `
          vec3 wn = normalize(vRN);
          vec3 bw = pow(abs(wn), vec3(5.0)); bw /= (bw.x + bw.y + bw.z);
          float rS = vSeat.y, rSmall = vSeat2.w;
          // Texture scale follows the size of the stone, in meters.
          float sc = 1.0 / mix(clamp(rS * 0.8, 3.0, 6.0), clamp(rS * 2.4, 0.5, 1.6), rSmall);
          vec3 tp = vRP * sc + vSeat2.z * 7.0;
          const vec3 LUM = vec3(0.3, 0.55, 0.15);
          vec3 c1 = texture2D(tStone, tp.zy).rgb * bw.x + texture2D(tStone, tp.xz).rgb * bw.y + texture2D(tStone, tp.xy).rgb * bw.z;
          vec2 n1 = texture2D(nStone, tp.zy).xy * 2.0 - 1.0, n2 = texture2D(nStone, tp.xz).xy * 2.0 - 1.0, n3 = texture2D(nStone, tp.xy).xy * 2.0 - 1.0;
          vec3 pert = vec3(0.0, n1.y, n1.x) * bw.x + vec3(n2.x, 0.0, n2.y) * bw.y + vec3(n3.x, n3.y, 0.0) * bw.z;
          vec2 arm = texture2D(aStone, tp.zy).rg * bw.x + texture2D(aStone, tp.xz).rg * bw.y + texture2D(aStone, tp.xy).rg * bw.z;
          float L = dot(c1, LUM) / 0.162;
          float rDist = length(vViewPosition);
          vec3 tq = vRP * sc * 3.1 + 0.31;
          vec2 m1 = texture2D(nStone, tq.zy).xy * 2.0 - 1.0, m2 = texture2D(nStone, tq.xz).xy * 2.0 - 1.0, m3 = texture2D(nStone, tq.xy).xy * 2.0 - 1.0;
          float fine = 1.0 - smoothstep(15.0, 60.0, rDist * vLens);
          pert += (vec3(0.0, m1.y, m1.x) * bw.x + vec3(m2.x, 0.0, m2.y) * bw.y + vec3(m3.x, m3.y, 0.0) * bw.z) * 0.7 * fine;
          // Bedding shows on the flanks of the larger blocks.
          vec3 tw = vRP * sc * 0.55 + vSeat2.z * 3.0;
          float wl = (dot(texture2D(tWall, tw.zy).rgb, LUM) * bw.x + dot(texture2D(tWall, tw.xy).rgb, LUM) * bw.z) / 0.117 + bw.y;
          vec2 w1 = texture2D(nWall, tw.zy).xy * 2.0 - 1.0, w3 = texture2D(nWall, tw.xy).xy * 2.0 - 1.0;
          float bedK = (1.0 - rSmall) * 0.8;
          pert += (vec3(0.0, w1.y, w1.x) * bw.x + vec3(w3.x, w3.y, 0.0) * bw.z) * bedK;
          L = mix(L, L * 0.6 + clamp(wl, 0.4, 1.8) * 0.4 * (1.0 - bw.y) + L * 0.4 * bw.y, bedK);

          float broad = rn(vRP.xz * sc * 1.5 + vRP.y * sc);
          vec3 stoneT = mix(vec3(0.40, 0.225, 0.105), vec3(0.36, 0.25, 0.16), vSeat2.z * 0.8);
          stoneT = mix(stoneT, vec3(0.36, 0.25, 0.17) * (0.8 + vSeat2.z * 0.4), rSmall);
          vec3 rc = stoneT * clamp(1.0 + (L - 1.0) * 1.2, 0.2, 2.2) * (0.9 + broad * 0.2) * vTint;
          float open = vSeat.z;
          rAO = clamp(open * mix(0.7, 1.15, arm.r), 0.35, 1.0);
          rc *= mix(0.7, 1.05, smoothstep(0.4, 1.0, open));
          rN = normalize(wn + pert * 1.4);

          // Sand drifted against the foot, and a dusting on top.
          float hgt = vSeat.x / max(rS, 0.15);
          float rag = (L - 1.0) * 0.12 + (rn(vRP.xz / max(rS, 0.3) * 1.8) - 0.5) * 0.3;
          float foot = (1.0 - smoothstep(0.0, 0.1, hgt + rag * 0.5 - 0.03)) * (1.0 - rSmall * 0.5) * (1.0 - 0.6 * smoothstep(0.3, 0.8, vSeat2.y));
          float dust = smoothstep(0.7, 0.98, rN.y + rag * 0.8) * mix(0.4, 0.15, rSmall);
          float grit = clamp(dot(texture2D(tGrit, (vRP.xz + vRP.y * vec2(0.6, 0.8)) / 2.2).rgb, vec3(0.333)) / 0.213, 0.7, 1.3);
          vec3 sandC = vec3(0.5, 0.35, 0.19) * grit;
          vec3 soilC = vec3(0.36, 0.21, 0.09) * grit;
          vec3 under = mix(mix(sandC, soilC, vSeat2.x), vec3(0.27, 0.17, 0.1) * grit, smoothstep(0.3, 0.8, vSeat2.y));
          // Contact shade just above where stone meets ground.
          rc *= mix(0.82, 1.0, smoothstep(0.0, 0.3, hgt));
          rc = mix(rc, mix(sandC, soilC, vSeat2.x * 0.6), dust);
          rc = mix(rc, under, foot);
          rN = normalize(mix(rN, vGroundN, foot * 0.6));
          rAO = mix(rAO, 1.0, foot);
          rRough = mix(0.8, 0.97, arm.g);
          diffuseColor.rgb *= rc;`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rRough * roughness;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(rN, 0.0)).xyz);')
        .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= rAO; reflectedLight.indirectSpecular *= rAO;`);
    };
    return mat;
  }

  /**
   * The sloping apron at the foot of each cliff. Per vertex: how much of it lies on that slope,
   * and an offset that unfolds the ground pattern up the slope so it is not stretched there.
   */
  function apronOf(rise, nx, ny, cell) {
    const out = new Float32Array(nx * ny * 3);
    const at = (i, j) => rise[Math.max(0, Math.min(ny - 1, j)) * nx + Math.max(0, Math.min(nx - 1, i))];
    const lean = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const r = rise[j * nx + i];
        // The steepest side of this vertex, so the foot of a tilted quad is covered too.
        const gx = Math.max(Math.abs(at(i + 1, j) - r), Math.abs(at(i - 1, j) - r)) / cell;
        const gz = Math.max(Math.abs(at(i, j + 1) - r), Math.abs(at(i, j - 1) - r)) / cell;
        lean[j * nx + i] = smooth(0.2, 0.6, Math.hypot(gx, gz));
      }
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        let m = lean[k];
        if (m < 1) {
          let n = 0;
          if (i > 0) n = Math.max(n, lean[k - 1]);
          if (i < nx - 1) n = Math.max(n, lean[k + 1]);
          if (j > 0) n = Math.max(n, lean[k - nx]);
          if (j < ny - 1) n = Math.max(n, lean[k + nx]);
          m = Math.max(m, n * 0.3);
        }
        out[k * 3] = m;
        if (rise[k] <= 0) continue;
        // Uphill, taken over a few cells so the unfolding stays smooth.
        const ux = at(i + 2, j) - at(i - 2, j) + at(i + 1, j) - at(i - 1, j);
        const uz = at(i, j + 2) - at(i, j - 2) + at(i, j + 1) - at(i, j - 1);
        const l = Math.hypot(ux, uz);
        if (l < 1e-3) continue;
        const o = (Math.min(rise[k], 12) * 0.5) / l;
        out[k * 3 + 1] = ux * o;
        out[k * 3 + 2] = uz * o;
      }
    }
    return out;
  }

  // The ground view's terrain waits here while another view has the scene.
  const renewers = new WeakMap(); // terrain -> { map, renew }
  let parked = null, making = null;

  function free(t) {
    t.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }

  /** What a tile contributes to the shape of the ground. */
  function shapeOf(t) {
    const T = D.config.terrain;
    return t === T.ROCK || t === T.DUNE || t === T.CLIFF ? t + 1 : 0;
  }

  /** Whether a tile of open sand carries a stone. Harvested spice turns into such sand. */
  function sandStone(t, tx, ty, w, h) {
    return t === D.config.terrain.SAND && tx >= 1 && ty >= 1 && tx < w - 1 && ty < h - 1 && hash(tx * 3, ty * 7) < 0.004;
  }

  D.FPTerrain = {
    noise,
    pits,
    fbm,

    /**
     * Keep `t` for the next visit to the ground view of `map`. False when `t` is not ours
     * to keep or belongs to another map; the caller then frees it.
     */
    park(t, map) {
      if (parked && renewers.get(parked).map !== map) (free(parked), (parked = null));
      const r = t && renewers.get(t);
      if (!r || r.map !== map) return false;
      if (parked && parked !== t) free(parked);
      parked = t;
      return true;
    },

    /** Fetch the bed relief ahead, to be shown as usual once the terrain is taken up. */
    prepareBed(THREE) {
      if (!bedAsked) bedHeld = true;
      loadBedRelief(THREE, D.FPAssets.tex.rock.nor);
    },
    bedAhead: () => bedLater,
    /** Build the terrain of `map` about `ms` at a time and park it. The terrain once ready, else null. */
    prepare(THREE, map, ms) {
      if (parked && renewers.get(parked).map === map) return parked;
      if (!making || making.map !== map || making.THREE !== THREE) making = { THREE, map, job: building(THREE, map) };
      const end = performance.now() + ms;
      for (;;) {
        const s = making.job.next();
        if (s.done) { making = null; D.FPTerrain.park(s.value, map); return s.value; }
        if (performance.now() >= end) return null;
      }
    },

    /** The terrain parked for `map`, brought to the state a new build would have, or a new one. */
    reuse(THREE, map) {
      showBed();
      if (making) {
        if (making.map === map && !parked) D.FPTerrain.prepare(THREE, map, Infinity);
        making = null;
      }
      const t = parked;
      parked = null;
      if (t) {
        if (renewers.get(t).renew(map)) return t;
        free(t);
      }
      return D.FPTerrain.build(THREE, map);
    },

    build(THREE, map) {
      showBed();
      const job = building(THREE, map);
      let s;
      do s = job.next(); while (!s.done);
      return s.value;
    },
  };

  function* building(THREE, map) {
      const T = D.config.terrain;
      const built = map.tiles.slice();
      const F = D.FPFrame;
      const w = map.width;
      const h = map.height;
      const rock = blur(mask(map, (t) => t === T.ROCK), w, h, 1);
      const dune = blur(mask(map, (t) => t === T.DUNE), w, h, 2);
      const cliff = blur(mask(map, (t) => t === T.CLIFF), w, h, 1);

      const nx = w * SUB + 1;
      const ny = h * SUB + 1;
      const heights = new Float32Array(nx * ny);
      const layers = new Float32Array(nx * ny * 4);
      const rise = new Float32Array(nx * ny);

      for (let j = 0; j < ny; j++) {
        yield;
        for (let i = 0; i < nx; i++) {
          const mx = i / SUB;
          const my = j / SUB;
          const r = smooth(0.25, 0.75, sampleMask(rock, w, h, mx, my));
          const dn = sampleMask(dune, w, h, mx, my);
          const c = sampleMask(cliff, w, h, mx, my);
          const ridge = 1 - Math.abs(noise(mx * 0.11 + my * 0.05, my * 0.16) * 2 - 1);
          const sand = (fbm(mx * 0.09, my * 0.09) - 0.5) * 2.4 + ridge * ridge * (0.6 + dn * 2.0);
          const plateau = 0.7 + (noise(mx * 0.4, my * 0.4) - 0.5) * 0.15;
          let y = sand + (plateau - sand) * r;
          // Gentle swells every 8 to 15 meters.
          const sw = noise(mx * 0.8 + 17, my * 0.8 + 5) * 0.7 + noise(mx * 1.4 + 3, my * 1.4 + 29) * 0.3;
          const swell = smooth(0.25, 0.75, sw);
          y += (swell - 0.5) * BUMP;
          const cw = smooth(0.3, 0.85, c);
          const strata = Math.floor(cw * 6) / 6;
          const k = j * nx + i;
          rise[k] = (cw * 0.7 + strata * 0.3) * (16 + fbm(mx * 0.3, my * 0.3) * 16);
          y += rise[k];
          heights[k] = y;
          layers[k * 4] = r;
          layers[k * 4 + 1] = smooth(0.05, 0.4, cw);
          layers[k * 4 + 3] = swell;
        }
      }

      const rim = D.FPRimPass ? yield* D.FPRimPass.wear(map, nx, ny, F.TILE / SUB, heights, rise, layers) : null;
      yield;
      const geo = new THREE.PlaneGeometry(w * F.TILE, h * F.TILE, nx - 1, ny - 1);
      yield;
      geo.rotateX(-Math.PI / 2);
      yield;
      geo.translate((w * F.TILE) / 2, 0, (h * F.TILE) / 2);
      const pos = geo.attributes.position;
      for (let k = 0; k < pos.count; k++) pos.setY(k, heights[k]);
      yield;
      geo.computeVertexNormals();
      yield;
      geo.setAttribute('layers', new THREE.BufferAttribute(layers, 4));
      geo.setAttribute('apron', new THREE.BufferAttribute(apronOf(rise, nx, ny, F.TILE / SUB), 3));
      if (rim) rim.calm(geo.attributes.apron.array);
      yield;
      if (D.FPRuts && D.FPRuts.prepareGround) {
        while (!D.FPRuts.prepareGround(THREE, D.FPAssets.tex.sand, 0)) yield;
        yield;
      }
      const mat = terrainMaterial(THREE);
      yield;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      mesh.name = 'terrain';

      function paint() {
        const spice = new Float32Array(w * h);
        for (let i = 0; i < spice.length; i++) spice[i] = Math.min(1, map.spiceAmount[i] / 500);
        const sp = blur(spice, w, h, 1);
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) layers[(j * nx + i) * 4 + 2] = sampleMask(sp, w, h, i / SUB, j / SUB);
        }
        geo.attributes.layers.needsUpdate = true;
        if (rim) rim.spice();
      }
      paint();
      yield;

      function heightAt(wx, wz) {
        if (rim && (wx < 0 || wz < 0 || wx > w * F.TILE || wz > h * F.TILE)) return rim.outside(wx, wz);
        const fx = Math.max(0, Math.min(nx - 1.001, (wx / F.TILE) * SUB));
        const fy = Math.max(0, Math.min(ny - 1.001, (wz / F.TILE) * SUB));
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const tx = fx - ix;
        const ty = fy - iy;
        const k = iy * nx + ix;
        const a = heights[k] + (heights[k + 1] - heights[k]) * tx;
        const b = heights[k + nx] + (heights[k + nx + 1] - heights[k + nx]) * tx;
        return a + (b - a) * ty;
      }

      /** What the rendered ground is at a world point: sand, pebbles, soil or bedrock. */
      function surfaceAt(wx, wz) {
        const i = Math.max(0, Math.min(nx - 1, Math.round((wx / F.TILE) * SUB)));
        const j = Math.max(0, Math.min(ny - 1, Math.round((wz / F.TILE) * SUB)));
        const k = (j * nx + i) * 4;
        if (layers[k + 1] > 0.3) return 'bedrock';
        if (layers[k] < 0.6) return 'sand';
        const n = patchNoise;
        const mottle = n(wx * 0.35 + 7, wz * 0.35 + 7) * 0.6 + n(wx * 1.1 + 3, wz * 1.1 + 3) * 0.4;
        const pA = n(wx * 0.06 + 21, wz * 0.06 + 21) * 0.6 + n(wx * 0.2 + 4, wz * 0.2 + 4) * 0.4;
        const pC = n(wx * 0.05 + 83, wz * 0.05 + 83) * 0.65 + n(wx * 0.18 + 31, wz * 0.18 + 31) * 0.35;
        const dN = n(wx * 0.08 + 101, wz * 0.16 + 101) * 0.7 + n(wx * 0.45, wz * 0.45) * 0.3;
        if (smooth(0.54, 0.62, pC + (mottle - 0.5) * 0.15) > 0.5) return 'bedrock';
        if (smooth(0.58, 0.75, dN) > 0.6) return 'sand';
        if (smooth(0.48, 0.66, pA + (mottle - 0.5) * 0.25) > 0.6) return 'soil';
        return 'pebbles';
      }

      /** How thickly spice colors the rendered ground at a world point, 0 to 1. */
      function spiceAt(wx, wz) {
        const i = Math.max(0, Math.min(nx - 1, Math.round((wx / F.TILE) * SUB)));
        const j = Math.max(0, Math.min(ny - 1, Math.round((wz / F.TILE) * SUB)));
        return layers[(j * nx + i) * 4 + 2];
      }

      const W = w * F.TILE;
      const H = h * F.TILE;
      const span = Math.max(W, H);
      const outer = rim ? yield* rim.outer(THREE, geo, geo.attributes.apron.array) : new THREE.PlaneGeometry(span * 4, span * 4, 160, 160);
      yield;
      if (!rim) {
      outer.rotateX(-Math.PI / 2);
      outer.translate(W / 2, 0, H / 2);
      const op = outer.attributes.position;
      const ol = new Float32Array(op.count * 4);
      for (let k = 0; k < op.count; k++) {
        if (!(k & 1023)) yield;
        const x = op.getX(k);
        const z = op.getZ(k);
        const out = Math.hypot(Math.max(-x, 0, x - W), Math.max(-z, 0, z - H));
        const edge = heightAt(x, z);
        // The plain runs on low and open, so the ranges behind it stand on the same ground.
        const far = fbm(x * 0.004, z * 0.004) * 10;
        // Cliffs at the map's rim fall away quickly instead of running on as a wall.
        const reach = Math.min(900, span) + (200 - Math.min(900, span)) * smooth(2, 8, edge - far);
        op.setY(k, out <= 0 ? edge - 8 : edge + (far - edge) * smooth(0, reach, out));
        ol[k * 4 + 3] = 0.5;
      }
      yield;
      outer.computeVertexNormals();
      outer.setAttribute('layers', new THREE.BufferAttribute(ol, 4));
      outer.setAttribute('apron', new THREE.BufferAttribute(new Float32Array(op.count * 3), 3));
      }
      const backdrop = new THREE.Mesh(outer, mat);
      backdrop.name = 'backdrop';

      const group = new THREE.Group();
      group.add(mesh, backdrop);

      yield;
      const rockMat = rockMaterial(THREE);
      yield;
      // Boulders along cliffs and scattered stones on rock.
      const spots = [];
      const findSpots = () => {
        spots.length = 0;
        for (let ty = 1; ty < h - 1; ty++) {
          for (let tx = 1; tx < w - 1; tx++) {
            const t = map.tiles[ty * w + tx];
            const r = hash(tx * 3, ty * 7);
            if (t === T.CLIFF && r < 0.45) spots.push({ tx, ty, s: 3 + hash(tx, ty + 9) * 6 });
            else if (t === T.ROCK) {
              // Loose stones gather in clusters across the stony ground.
              const cl = noise(tx * 0.18 + 60, ty * 0.18 + 11);
              if (r < 0.08 + smooth(0.5, 0.8, cl) * 0.5) spots.push({ tx, ty, s: 0.12 + Math.pow(hash(tx, ty + 9), 2.5) * 0.55 });
              if (hash(tx + 31, ty) < smooth(0.55, 0.85, cl) * 0.6) spots.push({ tx, ty, s: 0.1 + hash(ty, tx + 5) * 0.25, o: 1 });
            }
            else if ((t === T.SAND || t === T.DUNE) && r < 0.004) spots.push({ tx, ty, s: 0.3 + hash(tx, ty + 9) * 0.5 });
          }
        }
      };
      yield;
      for (let i = 0; i < built.length; i++) built[i] = shapeOf(built[i]) === shapeOf(map.tiles[i]) ? map.tiles[i] : built[i];
      findSpots();
      yield;
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const tint = new THREE.Color();
      const stones = [];
      // Place and heading of every stone.
      const placed = [];
      const place = () => {
        placed.length = 0;
        for (let variant = 0; variant < 6; variant++) {
          const small = variant >= 3;
          const list = spots.filter((b, i) => i % 3 === variant % 3 && b.s < 1 === small);
          list.forEach((b, i) => {
            const o = b.o ? 7 : 0;
            const x = F.toWorldX(b.tx + 0.1 + hash(b.tx + o, b.ty) * 0.8);
            const z = F.toWorldZ(b.ty + 0.1 + hash(b.ty + o, b.tx) * 0.8);
            placed.push({ s: b.s, small, x, z, i, variant, yaw: hash(i, variant) * 6.28 });
          });
        }
      };
      place();
      const up = new THREE.Vector3(0, 1, 0);
      const tilt = new THREE.Quaternion();
      const nrm = new THREE.Vector3();
      const groundMix = (x, z) => {
        const ci = Math.max(0, Math.min(nx - 1, Math.round((x / F.TILE) * SUB)));
        const cj = Math.max(0, Math.min(ny - 1, Math.round((z / F.TILE) * SUB)));
        const ck = (cj * nx + ci) * 4;
        return [layers[ck], layers[ck + 1]];
      };
      const tintOf = (b) => {
        const k = 0.82 + hash(b.i, b.variant + 40) * 0.32;
        return tint.setRGB(k, k * (0.93 + hash(b.i, 3) * 0.12), k * (0.9 + hash(b.i, 5) * 0.18));
      };
      const pick = (b, n) => Math.floor(hash(Math.floor(b.x * 3), Math.floor(b.z * 3)) * n);

      // Large boulders are bedded one by one: each one's foot follows the ground it rests on.
      const big = placed.filter((b) => !b.small);
      if (big.length) {
        const BIG = 6;
        const shapes = [];
        for (let v = 0; v < BIG; v++) { shapes.push(rockGeometry(THREE, v * 17 + 3, big.length > 150 ? 4 : 7, false)); yield; }
        const n = shapes[0].attributes.position.count;
        const total = n * big.length;
        const P = new Float32Array(total * 3), N = new Float32Array(total * 3), C = new Float32Array(total * 3);
        const S1 = new Float32Array(total * 4), S2 = new Float32Array(total * 4), G = new Float32Array(total * 3);
        const pt = new THREE.Vector3(), nm = new THREE.Vector3(), nm3 = new THREE.Matrix3();
        for (let bi = 0; bi < big.length; bi++) {
          const b = big[bi];
          if (!(bi & 1)) yield;
          const { x, z, s } = b;
          const geo = shapes[pick(b, BIG)].attributes;
          const r = s * 0.7;
          const g0 = heightAt(x, z);
          const gx = (heightAt(x + r, z) - heightAt(x - r, z)) / (2 * r);
          const gz = (heightAt(x, z + r) - heightAt(x, z - r)) / (2 * r);
          nrm.set(-gx * 0.75, 1, -gz * 0.75).normalize();
          tilt.setFromUnitVectors(up, nrm);
          q.setFromEuler(e.set(0, b.yaw, 0)).premultiply(tilt);
          const sy = s * (0.9 + hash(b.i, b.variant + 70) * 0.2);
          const sx = s * (0.95 + hash(b.i, b.variant + 71) * 0.12);
          const scl = new THREE.Vector3(sx, sy, s * 0.9);
          m4.compose(new THREE.Vector3(x, g0, z), q, scl);
          // Sink the block until most of its rim is in the ground.
          const gaps = [];
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * 6.283;
            pt.set(Math.cos(a) * 0.85, 0, Math.sin(a) * 0.85).applyMatrix4(m4);
            gaps.push(pt.y - heightAt(pt.x, pt.z));
          }
          gaps.sort((u, v) => u - v);
          const sink = Math.max(0, Math.min(s * 0.4, gaps[8])) + s * 0.06;
          m4.compose(new THREE.Vector3(x, g0 - sink, z), q, scl);
          nm3.getNormalMatrix(m4);
          const [lay, cl] = groundMix(x, z);
          const seed = hash(b.i, b.variant + 90);
          tintOf(b);
          const gl = Math.hypot(gx, 1, gz);
          for (let i = 0; i < n; i++) {
            const o = bi * n + i;
            const ly = geo.position.getY(i);
            pt.fromBufferAttribute(geo.position, i).applyMatrix4(m4);
            nm.fromBufferAttribute(geo.normal, i).applyMatrix3(nm3).normalize();
            const g = heightAt(pt.x, pt.z);
            // Whatever of the foot is still in the air reaches down to the ground; the crown keeps its shape.
            const bend = 1 - smooth(-0.4, 0.25, ly);
            const drop = Math.max(0, Math.min(s * 0.5, pt.y - (g + (ly + 0.1) * sy)));
            let y = pt.y - drop * bend;
            if (ly < -0.35) y = Math.min(y, g - s * 0.1);
            P[o * 3] = pt.x; P[o * 3 + 1] = y; P[o * 3 + 2] = pt.z;
            N[o * 3] = nm.x; N[o * 3 + 1] = nm.y; N[o * 3 + 2] = nm.z;
            C[o * 3] = tint.r; C[o * 3 + 1] = tint.g; C[o * 3 + 2] = tint.b;
            S1[o * 4] = y - g; S1[o * 4 + 1] = s; S1[o * 4 + 2] = geo.cav.getX(i); S1[o * 4 + 3] = 0;
            S2[o * 4] = lay; S2[o * 4 + 1] = cl; S2[o * 4 + 2] = seed; S2[o * 4 + 3] = 0;
            G[o * 3] = -gx / gl; G[o * 3 + 1] = 1 / gl; G[o * 3 + 2] = -gz / gl;
          }
        }
        yield;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
        geo.setAttribute('tintC', new THREE.BufferAttribute(C, 3));
        geo.setAttribute('seat', new THREE.BufferAttribute(S1, 4));
        geo.setAttribute('seat2', new THREE.BufferAttribute(S2, 4));
        geo.setAttribute('groundN', new THREE.BufferAttribute(G, 3));
        const rocks = new THREE.Mesh(geo, rockMat);
        rocks.castShadow = true;
        rocks.receiveShadow = true;
        rocks.name = 'boulders';
        group.add(rocks);
      }

      const SMALL = 4;
      const layStones = () => {
        for (let v = 0; v < SMALL; v++) {
          const list = placed.filter((b) => b.small && pick(b, SMALL) === v);
          if (!list.length) continue;
          const geo = rockGeometry(THREE, v * 17 + 5, 2, true);
          const inst = new THREE.InstancedMesh(geo, rockMat, list.length);
          const seat = new Float32Array(list.length * 4);
          const seat2 = new Float32Array(list.length * 4);
          list.forEach((b, i) => {
            const { x, z, s } = b;
            const r = s * 0.8;
            const g0 = heightAt(x, z);
            const gx = (heightAt(x + r, z) - heightAt(x - r, z)) / (2 * r);
            const gz = (heightAt(x, z + r) - heightAt(x, z - r)) / (2 * r);
            // Lean with the slope and bed the stone into it.
            nrm.set(-gx * 0.8, 1, -gz * 0.8).normalize();
            tilt.setFromUnitVectors(up, nrm);
            q.setFromEuler(e.set(0, b.yaw, 0)).premultiply(tilt);
            m4.compose(new THREE.Vector3(x, g0 - s * 0.08, z), q, new THREE.Vector3(s, s * 0.8, s * 0.9));
            inst.setMatrixAt(i, m4);
            stones.push({ inst, i, x, z });
            inst.setColorAt(i, tintOf(b));
            const [lay, cl] = groundMix(x, z);
            // Ground height under the stone, as a plane through its center.
            seat.set([gx, gz, g0 - gx * x - gz * z, s], i * 4);
            seat2.set([lay, cl, hash(b.i, b.variant + 90), 1], i * 4);
          });
          geo.setAttribute('seat', new THREE.InstancedBufferAttribute(seat, 4));
          geo.setAttribute('seat2', new THREE.InstancedBufferAttribute(seat2, 4));
          inst.count = list.length;
          inst.castShadow = false;
          inst.receiveShadow = true;
          inst.name = 'boulders';
          group.add(inst);
        }
      };
      yield;
      layStones();
      yield;

      // Loose stones give way to whatever is built on top of them.
      const cleared = [];
      function clearStones(x, z, hx, hz) {
        const none = new THREE.Matrix4().makeScale(0, 0, 0);
        for (const s of stones) {
          if (s.gone || Math.abs(s.x - x) > hx + 0.5 || Math.abs(s.z - z) > hz + 0.5) continue;
          s.gone = true;
          s.was = s.inst.instanceMatrix.array.slice(s.i * 16, s.i * 16 + 16);
          cleared.push(s);
          s.inst.setMatrixAt(s.i, none);
          s.inst.instanceMatrix.needsUpdate = true;
        }
      }

      let spiceSig = -1;
      function refreshSpice() {
        let sig = 0;
        for (let i = 0; i < map.spiceAmount.length; i++) sig += Math.floor(map.spiceAmount[i] / 50);
        if (sig === spiceSig) return;
        const first = spiceSig < 0;
        spiceSig = sig;
        if (!first) paint();
      }

      let soaked = 0;
      /** Loose stones darken with the ground they lie on. */
      function soak(w) {
        if (w === soaked) return;
        soaked = w;
        rockMat.color.setRGB(1 - 0.38 * w, 1 - 0.42 * w, 1 - 0.46 * w);
        rockMat.roughness = 1 - 0.45 * w;
      }


      /** Undo what a visit left behind and take in what changed since. False if the shape changed. */
      function renew(m) {
        if (m !== map || m.width !== w || m.height !== h) return false;
        let moved = false;
        for (let i = 0; i < built.length; i++) {
          const a = built[i], b = m.tiles[i];
          if (a === b) continue;
          if (shapeOf(a) !== shapeOf(b)) return false;
          const tx = i % w, ty = (i / w) | 0;
          if (sandStone(a, tx, ty, w, h) !== sandStone(b, tx, ty, w, h)) moved = true;
        }
        if (moved) {
          // One stone more renumbers those after it. Boulders are costly, so leave that to a new build.
          findSpots();
          place();
          const now = placed.filter((b) => !b.small);
          if (now.some((b, k) => b.i !== big[k].i || b.variant !== big[k].variant)) return false;
          const extra = group.children.slice(big.length ? 3 : 2);
          for (const o of extra) {
            group.remove(o);
            if (o.isInstancedMesh) (o.geometry.dispose(), o.dispose());
          }
          stones.length = cleared.length = 0;
          layStones();
          for (const o of extra) if (!o.isInstancedMesh) group.add(o);
        }
        built.set(m.tiles);
        // Stones come back; the buildings still standing clear theirs again.
        for (const s of cleared) {
          s.inst.instanceMatrix.array.set(s.was, s.i * 16);
          s.inst.instanceMatrix.needsUpdate = true;
          s.inst.boundingSphere = s.inst.boundingBox = null;
          s.gone = false;
          s.was = null;
        }
        cleared.length = 0;
        paint();
        spiceSig = -1;
        soak(0);
        if (D.FPFooting && D.FPFooting.renew) D.FPFooting.renew(out);
        if (D.FPYard) D.FPYard.renew(out);
        if (D.FPScatter && D.FPScatter.renew) D.FPScatter.renew();
        return true;
      }

      const out = { group, mesh, heightAt, surfaceAt, spiceAt, refreshSpice, clearStones, soak, rim };
      renewers.set(out, { map, renew });
      yield;
      if (D.FPYard) D.FPYard.install(THREE, out);
      return out;
  }
})(typeof window !== 'undefined' ? window : globalThis);
