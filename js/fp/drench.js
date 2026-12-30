/* global Dune2 */
/**
 * Rain on tanks and buildings seen from a tank. Paint, dust and concrete soak darker and richer,
 * a film of water on decks and roofs mirrors the storm cloud and catches lightning, and runnels
 * run down upright plates and from the ledges of walls. Undersides and sheltered corners stay drier.
 * The code is spliced into the ground-view shaders of armor.js and models.js. It follows the
 * wetness of rain.js and runs only while the tank view's own frame is drawn.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const v4 = (...a) => ({ value: new Float32Array(a.length ? a : [0, 0, 0, 0]) });

  // uDr: how soaked, rain falling, clock, flash. Zero outside the tank view's frame.
  // uDrSky: light of the sky mirrored in water, and how far the storm deck covers it.
  // uDrBolt: way toward the strike (xy), turn of the deck, whether the deck is loaded.
  // uDrK: gain of the mirrored sky, contrast of its cloud, strength of the film, depth of the soaking.
  // uDrK2: sheen on upright faces, runnels, drops landing, light of the flash.
  // uDrK3: share kept at long range, soaking of buildings, film on buildings, run-off on walls.
  // uDrK4: film on tank decks: most it reflects at grazing angles, gain of its sky, contrast of its cloud, light of the flash.
  const U = {
    uDr: v4(), uDrSky: v4(), uDrBolt: v4(0, -1, 0, 0), tDrDeck: { value: null },
    uDrK: v4(2.4, 2.2, 1.0, 1.0), uDrK2: v4(1.0, 1.0, 1.0, 1.2), uDrK3: v4(0.55, 1.0, 1.0, 1.0), uDrK4: v4(0.95, 2.6, 1.4, 0.35),
  };

  const PARS = `
    uniform vec4 uDr; uniform vec4 uDrSky; uniform vec4 uDrBolt; uniform vec4 uDrK; uniform vec4 uDrK2; uniform vec4 uDrK3; uniform vec4 uDrK4;
    uniform sampler2D tDrDeck;
    float drDeck = 0.0, drFace = 0.0, drFilm = 0.0, drBlur = 0.5, drOpen = 1.0, drDrop = 0.0, drLift = 0.0, drFlat = 0.5, drKeep = 1.0;
    vec2 drTilt = vec2(0.0);
    vec3 drH(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
    // Water in the pores darkens a surface and deepens its color.
    vec3 drSoak(vec3 c, float dark, float rich, float k) {
      float l = dot(c, vec3(0.3, 0.55, 0.15));
      return mix(c, max(vec3(0.0), mix(vec3(l), c, rich)) * dark, k);
    }
    // Wetness spreads unevenly: what holds water wets first and dries last.
    float drSpread(float w, float hold) { return clamp(w * 1.6 - (1.0 - clamp(hold, 0.0, 1.0)) * 0.6, 0.0, 1.0); }
    // Runnels down an upright face. p in meters, y up. x: cover, y: slope across, z: slope along.
    vec3 drRun(vec2 p, float pitch, float px, float seed) {
      float c = floor(p.x / pitch);
      vec3 h = drH(vec2(c, seed));
      float wander = sin(p.y * (5.0 + h.y * 4.0) + h.z * 40.0) * 0.11;
      float off = (fract(p.x / pitch) - 0.5 - (h.x - 0.5) * 0.4 - wander) * pitch;
      // A slug of water slides down each channel and leaves a thinner thread behind.
      float len = 0.7 + h.y * 0.9;
      float rate = floor(240.0 + h.z * 300.0) / 600.0;
      float t = fract(p.y / len + uDr.z * rate + h.x * 7.0);
      float head = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.05, 0.55, t));
      float w = pitch * (0.08 + 0.1 * h.y) * (1.0 + head * 0.6);
      float ww = max(w, px * 0.9);
      float cover = (1.0 - smoothstep(ww * 0.2, ww + px * 0.6, abs(off))) * min(1.0, w / ww * 1.2);
      cover *= smoothstep(0.3, 0.5, fract(h.x * 7.31 + h.z));
      float live = mix(0.6, 0.5 + 0.5 * head, uDr.y);
      return vec3(cover * live, clamp(off / ww, -1.0, 1.0) * cover, head * cover * (1.0 - 2.0 * smoothstep(0.0, 0.1, t)) * uDr.y);
    }
    // Drops striking standing water. xy: slope, z: the splash itself.
    vec3 drRings(vec2 p, float cell, float px, float seed) {
      vec2 q = p / cell + seed, c = floor(q), f = fract(q) - 0.5;
      vec3 h = drH(c + seed * 17.0);
      float t = uDr.z * (floor(900.0 + h.z * 900.0) / 600.0) + h.x * 13.0;
      float age = fract(t);
      vec3 g = drH(c + mod(floor(t), 61.0) * 3.7 + seed);
      vec2 o = (f - (g.xy - 0.5) * 0.4) * cell;
      float r = length(o), R = cell * (0.06 + 0.24 * sqrt(age));
      float w = max(cell * 0.035, px * 0.8);
      float ring = (1.0 - smoothstep(0.0, w, abs(r - R))) * (1.0 - age) * (1.0 - age) * step(g.z, uDr.y * 0.8);
      float splash = (1.0 - smoothstep(0.0, max(cell * 0.07, px), r)) * (1.0 - smoothstep(0.0, 0.18, age)) * step(g.z, uDr.y * 0.8);
      return vec3(o / max(r, 1e-4) * ring, splash + ring * 0.35);
    }
    // The storm deck in direction R, near 1 on average.
    float drCloud(vec3 R, float blur) {
      float y = clamp(R.y, 0.0, 1.0), el = 1.0 - sqrt(1.0 - y); // near asin(y) over a quarter turn
      float az = atan(R.z, R.x + 1e-5) / 6.2831853 + 0.5 + uDrBolt.z;
      float L = 1.0;
      if (uDrBolt.w > 0.5) {
        L = textureLod(tDrDeck, vec2(az, clamp(el, 0.04, 0.96)), mix(3.0, 7.0, blur)).r * 4.3;
      } else {
        L = 1.0 + 0.25 * sin(az * 18.85 + el * 7.0) * sin(az * 31.4 - el * 11.0);
      }
      return clamp(1.0 + (L - 1.0) * mix(uDrK.y, uDrK4.z, drDeck) * mix(1.0, 1.5, blur), 0.35, 2.6);
    }
    // Light arriving from direction R: cloud overhead, haze and ranges at the horizon, wet ground below.
    vec3 drSky(vec3 R, float blur) {
      float w = 0.03 + blur * 0.3;
      float up = smoothstep(-w, w + 0.04, R.y);
      vec3 air = uDrSky.rgb;
      float cl = drCloud(R, blur);
      vec3 sky = air * cl * mix(vec3(0.9, 0.97, 1.12), vec3(1.06, 1.01, 0.95), smoothstep(0.6, 1.6, cl));
      sky = mix(air * 0.95, sky, smoothstep(0.0, 0.12 + w, R.y));
      vec3 ground = air * vec3(0.5, 0.44, 0.38) * mix(1.0, 0.7, smoothstep(0.0, 0.6, -R.y));
      vec3 c = mix(ground, sky, up);
      if (uDr.w > 0.001) {
        vec2 b = normalize(uDrBolt.xy + 1e-4), rh = normalize(R.xz + 1e-4);
        float near = max(dot(rh, b), 0.0);
        float streak = pow(near, mix(30.0, 8.0, blur)) * (1.0 - smoothstep(0.25, 0.8, R.y)) * smoothstep(-0.1, 0.08, R.y);
        float lobe = pow(near, 4.0) * up;
        c += vec3(0.62, 0.7, 1.0) * uDr.w * mix(uDrK2.w, uDrK4.w, drDeck) * (0.06 * up + 0.3 * lobe * cl + 1.1 * streak);
      }
      return c;
    }
    // Share of light a film of water throws back. Wider than strict Fresnel, as the light on hulls is lifted too.
    float drF(vec3 V, vec3 N, float lo, float hi, float blur) {
      float m = 1.0 - clamp(dot(N, V), 0.0, 1.0), m2 = m * m;
      return mix(lo, hi * mix(1.0, 0.6, blur), m2 * mix(m, 1.0, 0.35 + 0.5 * blur));
    }
  `;

  // ---------- armor ----------
  // Before the dust is laid: rain rinses the thin film off decks and upright plates.
  const A_DUST = `
          if (uDr.x > 0.0 && kind != 6.0) {
            float drW = drSpread(uDr.x, 0.5 + mid * 3.0) * smoothstep(-0.5, -0.05, dot(gN, upV));
            earth = drSoak(earth, 0.42, 1.3, drW * min(1.0, uDrK.w));
            float drWash = drW * 0.6 * (1.0 - cake) * (1.0 - clamp(grit * 3.0, 0.0, 1.0));
            dust *= 1.0 - drWash;
            solid *= 1.0 - drWash;
          }`;
  const A_PRE = `
          vec2 drWas = vec2(kGl, kSpec);`;
  // After battle damage, before occlusion.
  const A_BODY = `
          if (uDr.x > 0.0 && kind != 6.0) {
            float ny = dot(gN, upV);
            float dist = length(vViewPosition);
            float afar = smoothstep(30.0, 110.0, dist);
            float occ = clamp(vOcc, 0.0, 1.0);
            // Undersides and tucked-away corners stay drier.
            float open = smoothstep(-0.55, -0.05, ny) * mix(0.35, 1.0, smoothstep(0.45, 0.85, occ));
            float top = smoothstep(0.35, 0.85, ny);
            float steep = 1.0 - smoothstep(0.45, 0.8, abs(ny));
            float lod = log2(max(px, 1e-4) * 1024.0);
            bool isMark = kind == 7.0, isSoft = kind > 3.5 && kind < 5.5;
            bool isTrack = kind > 2.5 && kind < 3.5;
            // What battle damage did here: holes hold no film and soot dulls it.
            float hurt = clamp((drWas.x - kGl) * 1.4 + (drWas.y - kSpec) * 1.5, 0.0, 1.0);
            float hole = clamp(1.0 - kSpec / max(min(drWas.y, 0.6), 0.05), 0.0, 1.0);

            // Where the film lies thicker on a deck: a few broad, soft patches.
            vec2 dp = vP.xz + sh * 5.0 + vP.y * 0.37;
            vec3 fld = top > 0.0 ? textureLod(tWear, dp * 0.2, max(lod - 2.5 + 4.0, 5.5)).rgb : vec3(0.5);
            float deckK = smoothstep(0.2, 0.6, ny);
            float groove = smoothstep(0.1, 0.6, seam) * (1.0 - smoothstep(0.006, 0.025, px));
            float mud = smoothstep(0.1, 0.7, solid) * (1.0 - 0.6 * smoothstep(0.006, 0.03, px));
            float lie = clamp((fld.b - 0.5) * 2.2 + (fld.r - 0.5) * 0.8 + mix(mid * 2.5, broad * 2.0, deckK) + 0.5, 0.0, 1.0);
            float w = drSpread(uDr.x, lie * 0.7 + top * 0.3 + groove * 0.5) * open;
            float gather = smoothstep(0.15, 0.9, uDr.x);
            float pool = smoothstep(0.7 - gather * 0.45, 1.15 - gather * 0.4, lie + hollowK * 0.15);
            pool *= smoothstep(0.7, 0.95, ny) * smoothstep(0.0, 0.3, gather);

            // Runnels down upright plates, fed from the top rim and from seams.
            float run = 0.0, sheet = 0.0; vec2 tilt = vec2(0.0);
            if (steep > 0.01 && !isTrack && !isSoft) {
              vec2 sp = vec2(vP.x * 0.83 + vP.z * 1.13 + sh.x * 9.0, vP.y + sh.y * 3.0);
              float sc = own ? 2.5 : 1.0; sp *= sc;
              float band = textureLod(tWear, vec2(sp.x * 0.4, sp.y * 0.14), max(lod - 1.3 + 0.8, 2.5)).g;
              float wide = textureLod(tWear, vec2(sp.x * 0.26 + 0.4, sp.y * 0.05), max(lod - 1.9, 4.0)).b;
              float fed = below < 8.0 ? 1.0 - smoothstep(0.2, (1.4 + wide * 1.5) / sc, below) : 0.7;
              sheet = smoothstep(0.4, 0.7, wide) * (0.4 + 0.6 * fed);
              float fine = 1.0 - smoothstep(0.01, 0.035, px * sc);
              run = smoothstep(0.12, 0.4, band) * (0.4 + 0.6 * fed) * 0.7;
              if (fine > 0.0) {
                vec3 a = drRun(sp, 0.15, px * sc, 3.0);
                float fine2 = 1.0 - smoothstep(0.006, 0.016, px * sc);
                vec3 b = fine2 > 0.0 ? drRun(sp + 1.7, 0.085, px * sc, 8.0) * fine2 : vec3(0.0);
                float k = fine * (0.3 + 0.7 * max(fed * 0.8, sheet));
                run = max(run, max(a.x, b.x * 0.8) * k);
                tilt = vec2(a.y + b.y, a.z + b.z) * k;
              }
              // Water collects above the lower rim of a plate and in its seams.
              float sill = (1.0 - smoothstep(0.0, 0.12 + wide * 0.1, above)) * 0.8;
              // On sloped plate the water spreads thin and even.
              float fallK = steep * (1.0 - 0.8 * deckK);
              run = clamp(max(run * uDrK2.y, max(sill, groove * 0.6)), 0.0, 1.0) * fallK;
              sheet *= fallK;
              tilt *= fallK;
            }

            // Soaking: paint deepens a little, wood and cloth a lot, bare steel hardly.
            float porous = isSoft ? 1.0 : smoothstep(0.6, 0.9, kR) * (1.0 - dust) * 0.6;
            float dark = mix(0.7, 0.56, porous);
            dark = mix(dark, 1.0, kM);
            dark *= 1.0 - 0.25 * max(run, sheet * 0.8) - 0.14 * pool;
            // Pale scuffs on sloped plate sink further, so they do not read as chalk.
            dark *= 1.0 - 0.35 * deckK * (1.0 - top * 0.6) * (isMark ? 0.0 : smoothstep(0.08, 0.2, dot(col, vec3(0.3, 0.55, 0.15))));
            float rich = isMark ? 1.15 : 1.45;
            float k = w * min(uDrK.w, 1.5) * mix(1.0, uDrK3.x, afar) * (1.0 - hole) * (1.0 - hurt * 0.4) * (isMark ? 0.6 : 1.0);
            col = drSoak(col, mix(dark, 0.92, dust), rich, clamp(k, 0.0, 1.0));

            // The film over it.
            float hold = isSoft ? 0.25 : isTrack ? (isLink ? 0.55 : 0.3) : 1.0;
            // Bare gun steel already mirrors the sky; water only adds a broken sheen to it.
            float gun = vE.w > 39.0 && kind > 1.5 ? 1.0 : 0.0;
            hold *= mix(1.0, 0.4, max(kM * (1.0 - 0.6 * deckK), gun * 0.8)) * mix(1.0, 0.55, gun);
            hold *= mix(1.0, mix(0.7, 0.85, deckK), mud) * (1.0 - hole) * (1.0 - hurt * 0.6) * (isMark ? 0.6 : 1.0);
            float deck = deckK * mix(mix(0.9, 0.6, top), 1.2, pool) * mix(0.85, 1.0, top);
            float wall = steep * (0.25 + 0.35 * sheet + 0.6 * run) * uDrK2.x * (1.0 - deckK);
            float slope = max(deck, wall);
            drFilm = clamp(slope, 0.0, 1.2) * w * hold * uDrK.z * mix(1.0, 0.8, afar);
            drDeck = deckK;
            drBlur = clamp(mix(0.55, mix(0.15, 0.35, deckK), max(pool, run * 0.5)) + mud * 0.2 * (1.0 - deckK) + kFar * 0.35 + (isTrack ? 0.3 : 0.0), 0.0, 1.0);
            drFlat = mix(mix(0.7, 0.85, deckK * (1.0 - top)), 0.85, pool) * (1.0 - kFar * 0.3);
            drOpen = mix(0.25, 1.0, smoothstep(0.4, 0.95, occ)) * mix(0.6, 1.0, clamp(kGl + 0.2, 0.0, 1.0));
            // Seams and the gaps around rivets stay dark under the film.
            drOpen *= 1.0 - deckK * 0.5 * smoothstep(0.2, 0.6, seam);
            drLift = steep * (0.12 + 0.14 * max(run, sheet * 0.7)) * (1.0 - deckK);
            drFace = steep * (0.03 * sheet + 0.07 * run) * (1.0 - deckK);
            drKeep = mix(1.0, 0.2, kM);

            // Gentle swell of the water over the plate.
            vec2 q = mu * (own ? 4.0 : 1.8) + sh * 3.0;
            vec2 sw = vec2(cos(q.x * 2.3 + q.y * 1.1 + sin(q.y * 1.3) * 1.5), cos(q.y * 3.1 - q.x * 1.4 + sin(q.x * 0.9))) * mix(0.045, 0.04, deckK);
            tilt = tilt * vec2(0.45, 0.25) + sw * (1.0 - kFar);
            // Drops landing on decks near the eye.
            float nearD = (1.0 - smoothstep(0.004, 0.011, px)) * top * uDr.y;
            if (nearD > 0.01 && !isTrack) {
              vec3 r1 = drRings(mu, 0.16, px, 1.3), r2 = drRings(mu, 0.23, px, 5.1);
              float on = nearD * uDrK2.z * hold;
              tilt += (r1.xy + r2.xy) * 0.12 * on * (0.3 + 0.7 * pool);
              drDrop = (r1.z + r2.z) * on * w * 0.4;
            }
            drTilt = tilt;
            float canted = deckK * (1.0 - smoothstep(0.8, 0.97, ny)) * w * 0.6 * (1.0 - kM) * (1.0 - gun);
            // Under the even film, the mottled sheen of the dry paint on sloped plate quietens.
            kSpec = mix(kSpec, min(kSpec, 0.7), canted);
            kR = mix(kR, max(0.3, kR * 0.7), clamp(drFilm, 0.0, 1.0) * 0.8 * (1.0 - canted));
            kR = mix(kR, max(kR, 0.6), canted);
          }`;

  const light = (tiltExpr, gain, lo, hi, deck) => `
          if (uDr.x > 0.0 && drFilm > 0.001) {
            vec3 dN = normalize(mix(normal, nonPerturbedNormal, drFlat) + ${tiltExpr});
            vec3 dV = inverseTransformDirection(geometryViewDir, viewMatrix);
            vec3 dW = inverseTransformDirection(dN, viewMatrix);
            dW = normalize(dW + vec3(0.0, drLift, 0.0));
            vec3 dR = reflect(-dV, dW);
            float dF = drF(dV, dW, ${lo} + drFace, ${hi}, drBlur) * drFilm;
            // Once the storm has passed the brighter sky is held back.
            vec3 dSky = drSky(dR, drBlur) * ${gain} * mix(0.6, 1.0, uDrSky.w);${deck ? `
            // On decks a thin film: clear when looked down on, a mirror only toward grazing angles.
            float dM = 1.0 - clamp(dot(dV, dW), 0.0, 1.0);
            float dG = uDrK4.x * dM * dM * mix(dM, 1.0, 0.6) * mix(1.0, 0.85, drBlur);
            dF = mix(dF, (0.04 + dG / (1.0 + 0.6 * dG)) * drFilm, drDeck);
            vec3 dTint = diffuseColor.rgb / max(max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)), 0.02);
            dSky *= mix(vec3(1.0), mix(vec3(1.0), dTint, 0.15) * uDrK4.y / uDrK.x, drDeck);` : ''}
            float dTake = clamp(drFilm, 0.0, 1.0) * drKeep;
            reflectedLight.indirectSpecular *= 1.0 - 0.6 * dTake;
            reflectedLight.indirectDiffuse *= 1.0 - 0.5 * dF;
            reflectedLight.directDiffuse *= 1.0 - 0.5 * dF;
            reflectedLight.indirectSpecular += dSky * dF * drOpen;
            reflectedLight.indirectSpecular += uDrSky.rgb * drDrop * (0.35 + uDr.w * 1.5) * drOpen;
          }`;
  const A_LIGHT = light('tbn[0] * drTilt.x + tbn[1] * drTilt.y', 'uDrK.x', '0.08', '0.8', true);

  /** Splice the wet look into a ground-view armor shader. */
  function armor(sh) {
    let s = sh.fragmentShader;
    const put = (at, to) => { if (!s.includes(at)) return false; s = s.replace(at, () => to); return true; };
    const dustAt = 'col = mix(col, earth, dust);', aoAt = 'float ao = clamp(vOcc, 0.0, 1.0);', endAt = 'vec3 totalDiffuse';
    const preAt = D.FPWounds && s.includes(D.FPWounds.BODY) ? D.FPWounds.BODY : aoAt;
    if (![dustAt, aoAt, endAt, '#include <common>'].every((a) => s.includes(a))) return false;
    put('#include <common>', '#include <common>' + PARS);
    put(dustAt, A_DUST + '\n' + dustAt);
    put(preAt, A_PRE + '\n' + preAt);
    put(aoAt, A_BODY + '\n' + aoAt);
    put(endAt, A_LIGHT + '\n' + endAt);
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = s;
    return true;
  }

  // ---------- buildings ----------
  const bBody = (kind) => `
      if (uDr.x > 0.0) {
        float dist = length(vViewPosition);
        float afar = smoothstep(60.0, 220.0, dist);
        float lod = log2(max(px, 1e-4) * 1024.0);
        // Under a deep overhang and on every underside the wall stays drier.
        float deep = smoothstep(0.9, 1.0, ledge) * (1.0 - smoothstep(0.2, 1.2, ledgeD));
        float hidden = vBAux.w * smoothstep(1.5, 4.0, (el.a - vBAux.z) * 24.0);
        float open = smoothstep(-0.6, -0.1, bN.y) * (1.0 - 0.35 * deep) * (1.0 - 0.4 * hidden) * (1.0 - 0.2 * nook);
        // Run-off from the head of each wall, from ledges and joints, and splash-back at the foot.
        float r4 = textureLod(tWear, vec2(along * 0.09 + 0.7, y * 0.015 + vPart.z), max(lod - 3.4, 2.0)).r;
        float reach = (1.5 + 9.0 * r4 * r4 * (0.6 + grp)) * (0.5 + 0.5 * big) * (0.4 + 0.6 * uDr.x);
        float fall = (1.0 - smoothstep(reach * 0.3, reach, topD + mot * 0.6)) * smoothstep(0.5, 0.8, r4);
        float reach2 = 0.4 + 5.0 * r2 * (0.5 + 0.7 * grp);
        float fall2 = (1.0 - smoothstep(reach2 * 0.4, reach2, ledgeD + mot * 0.4)) * ledge * smoothstep(0.3, 0.75, r2);
        float splash = (1.0 - smoothstep(0.1, 0.7 + meso * 0.9, max(h, 0.0) + mot * 0.5)) * step(-0.05, h);
        float runoff = clamp(max(max(max(fall, fall2), run), max(runJ * 0.7, splash * 0.8)) * bSide * uDrK3.w, 0.0, 1.0);
        float patchy = clamp(0.5 + (macro - 0.5) * 1.2 + (meso - 0.5) * 0.9 + mot * 0.8, 0.0, 1.0);
        float w = drSpread(uDr.x, max(runoff, patchy * 0.8 + bTop * 0.3)) * open;

        // Standing water on slabs and flat roofs.
        float flatK = smoothstep(0.85, 0.97, bN.y);
        float gather = smoothstep(0.2, 1.0, uDr.x);
        float basin = (1.0 - macro) * 0.55 + (1.0 - meso) * 0.3 + (0.5 - mot) * 0.5 + 0.08 + plan.g * 0.12 * onSlab - rim * 0.1;
        float th = mix(0.85, 0.56, gather), ew2 = 0.05 + px * 0.8;
        float pool = smoothstep(th - ew2, th + ew2, basin) * flatK * (boxed ? smoothstep(0.4, 1.2, min(vBox.z, vBox.w)) : 1.0) * smoothstep(0.0, 0.3, gather) * (1.0 - bSand * 0.5);

        float porous = ${kind === 0 ? '1.0' : kind === 1 ? 'mix(0.45, 0.85, bRust)' : 'mix(0.25, 0.8, bRust)'};
        porous = max(porous, bSand);
        float dark = mix(mix(0.88, 0.7, runoff), mix(0.86, 0.45, max(runoff, max(bTop * 0.7, patchy * 0.3))), porous);
        dark *= 1.0 - 0.12 * pool;
        float k = w * uDrK3.y * mix(1.0, 0.7, afar) * (1.0 - wPaint * 0.55) * (1.0 - wFlat * 0.5) * (1.0 - bsM * 0.8);
        diffuseColor.rgb = drSoak(diffuseColor.rgb, dark, 1.3, clamp(k, 0.0, 1.0));

        vec2 tilt = vec2(0.0);
        float rill = 0.0;
        float fine = (1.0 - smoothstep(0.015, 0.05, px)) * bSide;
        if (fine > 0.0) {
          vec3 a = drRun(vec2(along, y) * 0.5, 0.12, px * 0.5, 4.0);
          rill = a.x * fine * (0.25 + 0.75 * runoff);
          tilt = a.yz * vec2(0.4, 0.2) * fine;
        }
        ${kind === 1 ? 'rill = max(rill, (1.0 - crestM) * ribK * bSide * 0.6);' : ''}
        float deck = bTop * mix(${kind === 0 ? '0.25' : '0.15 + 0.35 * patchy'}, ${kind === 0 ? '0.75' : '0.9'}, pool);
        float wall = bSide * (${kind === 0 ? '0.04 + 0.5 * runoff + 0.4 * rill' : '0.15 + 0.4 * runoff + 0.45 * rill'});
        drFace = bSide * (0.05 * runoff + 0.07 * rill) + 0.04 * pool;
        drFilm = clamp(max(deck, wall), 0.0, 1.0) * w * uDrK3.z * (1.0 - wFlat * 0.7) * (1.0 - wPaint * 0.5) * (1.0 - bSand * 0.6 * (1.0 - pool));
        drBlur = clamp(mix(${kind === 0 ? '0.65' : '0.5'}, 0.1, pool) - max(rill, runoff * 0.6) * 0.3 + (1.0 - mid) * 0.25, 0.0, 1.0);
        drFlat = mix(${kind === 1 ? '0.2' : '0.5'}, 0.95, pool);
        drOpen = mix(0.3, 1.0, bAO * bsOcc) * (1.0 - 0.5 * hidden);
        drLift = bSide * (0.1 + 0.15 * max(rill, runoff));
        drKeep = mix(1.0, 0.4, bsM);
        float nearD = (1.0 - smoothstep(0.01, 0.03, px)) * pool * uDr.y;
        if (nearD > 0.01) {
          vec3 q1 = drRings(gm, 0.45, px, 2.1), q2 = drRings(gm, 0.6, px, 7.3);
          tilt += (q1.xy + q2.xy) * 0.25 * nearD;
          drDrop = (q1.z + q2.z) * nearD * uDrK2.z;
        }
        drTilt = tilt;
        bsR = mix(bsR, max(0.35, bsR * 0.65), drFilm * 0.7);
      }`;
  const B_LIGHT = light('toV * (gT * drTilt.x + gB * drTilt.y)', 'uDrK.x * 0.7', '0.05', '0.75');

  // Painted trim on buildings.
  const T_BODY = `
          if (uDr.x > 0.0) {
            vec3 tN = normalize(vObjN);
            float open = smoothstep(-0.55, -0.05, tN.y);
            float w = drSpread(uDr.x, tw.b) * open;
            diffuseColor.rgb = drSoak(diffuseColor.rgb, mix(0.78, 0.6, aDust), 1.3, clamp(w * uDrK3.y, 0.0, 1.0));
            drFilm = w * mix(0.35 + aGrime * 0.4, 0.8, smoothstep(0.3, 0.9, tN.y)) * uDrK3.z * (1.0 - wFlat * 0.7);
            drBlur = 0.4; drFlat = 0.4; drLift = 0.12 * (1.0 - abs(tN.y));
          }`;
  const T_LIGHT = light('vec3(0.0)', 'uDrK.x * 0.8', '0.06', '0.75');

  /** Add the wet look to the ground-only text of a building material (see groundOnly in models.js). */
  function building(G, kind) {
    if (!G) return G;
    const add = (k, text) => { const was = G.frag[k]; G.frag[k] = typeof was === 'function' ? (s) => was(s) + text : was + text; };
    if (kind === 'trim') {
      add('common', PARS); add('roughnessmap_fragment', T_BODY); add('aomap_fragment', T_LIGHT);
    } else {
      add('common', PARS); add('color_fragment', bBody(kind)); add('aomap_fragment', B_LIGHT);
    }
    G.uniforms = Object.assign({}, G.uniforms, U);
    return G;
  }

  // ---------- per frame ----------
  let turn = 0;
  /** Call with the rain layer before the tank view's frame is drawn, and with nothing after. */
  function pass(rain) {
    const W = D.FPRain && D.FPRain.wetU, d = U.uDr.value;
    if (!rain || api.off || !W || !(W.uWet.value[0] > 0)) { d[0] = 0; return; }
    const w = W.uWet.value, s = W.uWetSky.value, b = W.uWetBolt.value;
    d[0] = Math.min(1, w[0]); d[1] = w[1]; d[2] = w[2]; d[3] = w[3];
    const T = rain.thunder, deck = D.FPThunder && D.FPThunder.deck ? D.FPThunder.deck() : null;
    const K = U.uDrSky.value, B = U.uDrBolt.value;
    K[0] = s[0]; K[1] = s[1]; K[2] = s[2]; K[3] = Math.min(1, w[1] / 0.6);
    if (T && T.sky && T.sky.visible && T.U && T.U.uK) turn = T.U.uK.value.y;
    B[0] = b[0]; B[1] = b[1]; B[2] = turn; B[3] = deck ? 1 : 0;
    U.tDrDeck.value = deck;
  }

  const api = { U, pass, armor, building, off: false };
  D.FPDrench = api;
})(typeof window !== 'undefined' ? window : globalThis);
