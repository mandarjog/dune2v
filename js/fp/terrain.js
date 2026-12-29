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

  /** Layered PBR terrain: sand, packed rock ground, cliff faces and spice. */
  function terrainMaterial(THREE) {
    const T = D.FPAssets.tex;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    const W = D.FPRain;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, W.wetU, {
        tSand: { value: T.dsand.diff },
        nSand: { value: T.dsand.nor },
        tGrain: { value: T.sand.diff },
        nGrain: { value: T.sand.nor },
        tGround: { value: T.gravel.diff },
        nGround: { value: T.gravel.nor },
        tRock: { value: T.drock.diff },
        nRock: { value: T.drock.nor },
        tBed: { value: T.rock.diff },
        nBed: { value: T.rock.nor },
        tCliff: { value: T.dcliff.diff },
        nCliff: { value: T.dcliff.nor },
      });
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec4 layers; varying vec4 vLayers; varying vec3 vWPos; varying vec3 vWNrm;'
        )
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvLayers = layers; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);'
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D tSand, nSand, tGrain, nGrain, tGround, nGround, tRock, nRock, tBed, nBed, tCliff, nCliff;
          varying vec4 vLayers; varying vec3 vWPos; varying vec3 vWNrm;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
          float ph(vec2 p){ uvec2 q = uvec2(ivec2(p)); uint h = q.x * 374761393u + q.y * 668265263u;
            h = (h ^ (h >> 13u)) * 1274126177u; return float(h ^ (h >> 16u)) / 4294967296.0; }
          float pn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(ph(i),ph(i+vec2(1,0)),f.x), mix(ph(i+vec2(0,1)),ph(i+vec2(1,1)),f.x), f.y); }
          vec3 tn(sampler2D s, vec2 uv){ return texture2D(s, uv).xyz * 2.0 - 1.0; }
          vec3 gNrm; float gRough;
          ${W.wetGLSL}
          float wetCloud = 1.0;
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
          `vec2 wp = vWPos.xz;
           float macro = vn(wp * 0.02) * 0.6 + vn(wp * 0.09) * 0.4;
           float micro = vn(wp * 0.7);
           // Wind ripples about half a meter apart, with fine grain on top.
           vec2 uvS = wp / 24.0;
           vec2 uvS2 = mat2(0.94, -0.34, 0.34, 0.94) * wp / 29.0 + 0.41;
           float mixS = smoothstep(0.4, 0.6, vn(wp * 0.025));
           vec3 sand = mix(texture2D(tSand, uvS).rgb, texture2D(tSand, uvS2).rgb, mixS);
           sand = max(vec3(0.0), vec3(0.5, 0.41, 0.27) + (sand - vec3(0.5, 0.41, 0.27)) * 1.25);
           vec2 uvF = wp / 2.2;
           float near = 1.0 - smoothstep(6.0, 30.0, length(vViewPosition));
           float grain = dot(texture2D(tGrain, uvF).rgb, vec3(0.333)) / 0.213;
           sand *= mix(1.0, clamp(grain, 0.6, 1.4), 0.5 * near);
           float sl = dot(sand, vec3(0.333));
           vec3 sandCol = sand * mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), macro);
           vec3 nS = mix(tn(nSand, uvS), tn(nSand, uvS2), mixS);
           nS.xy *= 0.5;
           nS.xy += tn(nGrain, uvF).xy * 0.8 * near;

           // Stony ground: gravel of mixed sizes, bare bedrock, packed soil and drifted sand.
           float pA = pn(wp * 0.06 + 21.0) * 0.6 + pn(wp * 0.2 + 4.0) * 0.4;
           float pB = vn(wp * 0.09 + 57.0) * 0.6 + vn(wp * 0.3 + 9.0) * 0.4;
           float pC = pn(wp * 0.05 + 83.0) * 0.65 + pn(wp * 0.18 + 31.0) * 0.35;
           vec2 uvG = wp / 4.5;
           vec2 uvG2 = mat2(0.6, 0.8, -0.8, 0.6) * wp / 10.0;
           float mixG = smoothstep(0.4, 0.6, pB);
           vec3 gnd = mix(texture2D(tGround, uvG).rgb, texture2D(tGround, uvG2).rgb, mixG);
           vec3 nG = mix(tn(nGround, uvG), tn(nGround, uvG2), mixG);
           float gl = dot(gnd, vec3(0.333));
           // Mottling at a few meters breaks up the even spread of pebbles.
           float mottle = pn(wp * 0.35 + 7.0) * 0.6 + pn(wp * 1.1 + 3.0) * 0.4;
           gnd *= 0.82 + mottle * 0.36;

           // Packed soil, darker and smoother.
           float wSoil = smoothstep(0.48, 0.66, pA + (mottle - 0.5) * 0.25);
           vec2 uvR = mat2(0.7, -0.7, 0.7, 0.7) * wp / 7.0;
           vec3 soil = texture2D(tRock, uvR).rgb * vec3(0.7, 0.64, 0.6);
           vec3 groundCol = mix(gnd, soil, wSoil * 0.8);
           nG = mix(nG, tn(nRock, uvR) * vec3(0.7, 0.7, 1.0), wSoil * 0.8);

           // Exposed cracked bedrock, with gravel lying in its hollows.
           vec2 uvB = mat2(0.8, 0.6, -0.6, 0.8) * wp / 8.0;
           vec3 bed = texture2D(tBed, uvB).rgb;
           float bl = dot(bed, vec3(0.333));
           bed = mix(vec3(bl), bed, 0.6) * vec3(1.75, 1.6, 1.45);
           float wBed = smoothstep(0.54, 0.62, pC + (bl - 0.15) * 0.8 + (mottle - 0.5) * 0.15);
           wBed *= 1.0 - smoothstep(0.24, 0.34, gl) * 0.6;
           groundCol = mix(groundCol, bed, wBed);
           nG = mix(nG, tn(nBed, uvB), wBed);

           // Thin drifts of sand that settle between the stones.
           float dN = pn(wp * vec2(0.08, 0.16) + 101.0) * 0.7 + pn(wp * 0.45) * 0.3;
           float wDrift = smoothstep(0.58, 0.75, dN) * (1.0 - smoothstep(0.16, 0.3, gl) * 0.7) * 0.65;
           vec3 drift = vec3(0.38, 0.27, 0.18) * mix(clamp(grain, 0.75, 1.25), clamp(gl / 0.19, 0.6, 1.4), 0.5) * (0.85 + macro * 0.3);
           groundCol = mix(groundCol, drift, wDrift);
           nG = mix(nG, vec3(0.0, 0.0, 1.0), wDrift * 0.4);

           // Broad color shifts between rust, ochre and gray stone.
           float hue = vn(wp * 0.03 + 140.0) * 0.7 + vn(wp * 0.12 + 160.0) * 0.3;
           vec3 tintG = mix(vec3(1.14, 0.9, 0.78), vec3(0.84, 0.92, 1.02), smoothstep(0.3, 0.7, hue));
           groundCol *= tintG * (0.8 + macro * 0.45) * 1.1;

           vec3 bw = pow(abs(vWNrm), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
           vec3 cp = vWPos / 22.0;
           vec3 cq = vWPos / 9.0 + 0.37;
           vec3 cliffCol = texture2D(tCliff, cp.zy).rgb * bw.x + texture2D(tCliff, cp.xz).rgb * bw.y + texture2D(tCliff, cp.xy).rgb * bw.z;
           vec3 cliff2 = texture2D(tCliff, cq.zy).rgb * bw.x + texture2D(tCliff, cq.xz).rgb * bw.y + texture2D(tCliff, cq.xy).rgb * bw.z;
           cliffCol = mix(cliffCol, cliff2, 0.45);
           cliffCol = mix(vec3(0.41, 0.28, 0.14), cliffCol, 0.7) * (0.8 + macro * 0.4);
           vec3 nC = tn(nCliff, cp.zy) * bw.x + tn(nCliff, cp.xz) * bw.y + tn(nCliff, cp.xy) * bw.z;

           float edge = (micro - 0.5) * 0.5 + (macro - 0.5) * 0.4;
           float wG = smoothstep(0.3, 0.7, vLayers.x + edge * (1.0 - abs(vLayers.x * 2.0 - 1.0)));
           float slope = 1.0 - vWNrm.y;
           float wC = clamp(max(vLayers.y, smoothstep(0.25, 0.45, slope)), 0.0, 1.0);
           float wSp = clamp(vLayers.z * (0.6 + micro * 0.8), 0.0, 1.0);

           vec3 spiceCol = vec3(0.55, 0.13, 0.03) * (0.45 + sl * 1.4);
           vec3 col = mix(sandCol, spiceCol, wSp * 0.85);
           col = mix(col, groundCol, wG);
           col = mix(col, cliffCol * 0.85, wC);
           // Troughs of the ground swells sit slightly darker than their crests.
           col *= mix(0.86, 1.08, vLayers.w);
           gNrm = normalize(mix(mix(nS, nG, wG), nC, wC));
           gRough = mix(0.92, mix(0.85, 0.7, wBed), wG);
           if (uWet.x > 0.0) {
             float wet = uWet.x, dist = length(vViewPosition);
             float hard = max(wG, wC);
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
             gRough = mix(gRough, 0.4, wetPool);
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
             float gK = smoothstep(380.0, 700.0, gD2) * smoothstep(0.5, 5.0, vWPos.y) * gSun.w * (1.0 - smoothstep(0.0022, 0.0045, fogDensity));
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
           if (uWet.x > 0.0) {
             vec3 V = normalize(cameraPosition - vWPos);
             vec3 film = wetSky(V, wetN, 0.7) * wetSheen * 1.3;
             vec3 pool = (wetSky(V, wetN, 0.15) * 1.1 + uWetSky.rgb * 0.1) * wetCloud;
             vec3 add = mix(film, pool, wetPool);
             add += uWetSky.rgb * wetRing * wetPool * 0.5 * (1.0 + uWet.w * 2.0);
             reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * (1.0 - wetPool * 0.6) + add;
             reflectedLight.directSpecular *= 1.0 - wetPool * 0.5;
           }`
        );
    };
    return mat;
  }

  function rockGeometry(THREE, seed, detail) {
    const g = new THREE.IcosahedronGeometry(1, detail == null ? 3 : detail);
    const p = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const n = fbm(v.x * 1.3 + seed + v.y * 0.7, v.z * 1.3 + seed * 2 + v.y);
      const strata = Math.sin(v.y * 9 + n * 3) * 0.05;
      const s = 0.7 + n * 0.6 + strata;
      p.setXYZ(i, v.x * s, Math.max(-0.3, v.y * s * 0.75), v.z * s);
    }
    g.computeVertexNormals();
    return g;
  }

  D.FPTerrain = {
    noise,
    fbm,

    build(THREE, map) {
      const T = D.config.terrain;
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

      for (let j = 0; j < ny; j++) {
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
          y += (cw * 0.7 + strata * 0.3) * (16 + fbm(mx * 0.3, my * 0.3) * 16);
          const k = j * nx + i;
          heights[k] = y;
          layers[k * 4] = r;
          layers[k * 4 + 1] = smooth(0.05, 0.4, cw);
          layers[k * 4 + 3] = swell;
        }
      }

      const geo = new THREE.PlaneGeometry(w * F.TILE, h * F.TILE, nx - 1, ny - 1);
      geo.rotateX(-Math.PI / 2);
      geo.translate((w * F.TILE) / 2, 0, (h * F.TILE) / 2);
      const pos = geo.attributes.position;
      for (let k = 0; k < pos.count; k++) pos.setY(k, heights[k]);
      geo.computeVertexNormals();
      geo.setAttribute('layers', new THREE.BufferAttribute(layers, 4));
      const mat = terrainMaterial(THREE);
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
      }
      paint();

      function heightAt(wx, wz) {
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

      const W = w * F.TILE;
      const H = h * F.TILE;
      const span = Math.max(W, H);
      const outer = new THREE.PlaneGeometry(span * 4, span * 4, 160, 160);
      outer.rotateX(-Math.PI / 2);
      outer.translate(W / 2, 0, H / 2);
      const op = outer.attributes.position;
      const ol = new Float32Array(op.count * 4);
      for (let k = 0; k < op.count; k++) {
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
      outer.computeVertexNormals();
      outer.setAttribute('layers', new THREE.BufferAttribute(ol, 4));
      const backdrop = new THREE.Mesh(outer, mat);
      backdrop.name = 'backdrop';

      const group = new THREE.Group();
      group.add(mesh, backdrop);

      const rockTex = D.FPAssets.tex.drock;
      const rockMat = new THREE.MeshStandardMaterial({
        map: rockTex.diff,
        normalMap: rockTex.nor,
        roughnessMap: rockTex.arm,
        aoMap: rockTex.arm,
        color: 0xffffff,
      });
      // Boulders along cliffs and scattered stones on rock.
      const spots = [];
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
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const tint = new THREE.Color();
      const stones = [];
      for (let variant = 0; variant < 6; variant++) {
        const small = variant >= 3;
        const list = spots.filter((b, i) => i % 3 === variant % 3 && b.s < 1 === small);
        const geo = small ? rockGeometry(THREE, variant * 13 + 1, 1) : rockGeometry(THREE, variant * 13 + 1);
        const inst = new THREE.InstancedMesh(geo, rockMat, Math.max(1, list.length));
        list.forEach((b, i) => {
          const o = b.o ? 7 : 0;
          const x = F.toWorldX(b.tx + 0.1 + hash(b.tx + o, b.ty) * 0.8);
          const z = F.toWorldZ(b.ty + 0.1 + hash(b.ty + o, b.tx) * 0.8);
          q.setFromEuler(e.set(0, hash(i, variant) * 6.28, 0));
          m4.compose(new THREE.Vector3(x, heightAt(x, z) - b.s * 0.1, z), q, new THREE.Vector3(b.s, b.s * (small ? 0.7 : 1), b.s * 0.85));
          inst.setMatrixAt(i, m4);
          if (small) stones.push({ inst, i, x, z });
          const k = 0.7 + hash(i, variant + 40) * 0.5;
          inst.setColorAt(i, tint.setRGB(k, k * (0.9 + hash(i, 3) * 0.15), k * (0.85 + hash(i, 5) * 0.2)));
        });
        inst.count = list.length;
        inst.castShadow = !small;
        inst.receiveShadow = true;
        inst.name = 'boulders';
        group.add(inst);
      }

      // Loose stones give way to whatever is built on top of them.
      function clearStones(x, z, hx, hz) {
        const none = new THREE.Matrix4().makeScale(0, 0, 0);
        for (const s of stones) {
          if (s.gone || Math.abs(s.x - x) > hx + 0.5 || Math.abs(s.z - z) > hz + 0.5) continue;
          s.gone = true;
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

      return { group, mesh, heightAt, surfaceAt, refreshSpice, clearStones, soak };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
