/* global Dune2 */
/**
 * How a knocked-out tank dies in the ground view. The blast heaves the hull, which
 * drops back and sags onto its broken track while torn plates tumble out and the
 * parted track pays out onto the sand. The paint then burns away outward from the
 * openings over the life of the fire, leaving flaked edges, heat scale, flash rust,
 * pale ash and fans of soot. Everything ends in the pose view.js chose.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const mix = (a, b, k) => a + (b - a) * k;

  // ---------- finish ----------
  const PARS = `
          varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN; varying vec4 vE; varying vec3 vWP; varying vec3 vWN; varying vec3 vH; varying vec3 vHN;
          uniform sampler2D tOcc; uniform sampler2D tDet; uniform sampler2D tWear; uniform sampler2D tSkin; uniform sampler2D tMud;
          uniform vec3 camoA; uniform vec3 camoB; uniform float camoK;
          uniform vec4 charVents[4]; uniform vec4 charSeed; uniform float charTime;
          // scAge: seconds since the kill, how far the burn has spread, heat left inside, clock.
          // scHull: height, length, half width, the end the fire spares. scFire, scHole: openings in hull space.
          uniform vec4 scAge; uniform vec4 scHull; uniform vec4 scFire[4]; uniform vec4 scHole[2];
          float kR = 0.9; float kM = 0.0; float kN = 1.0; float kO = 1.0; vec2 kB = vec2(0.0); float kGl = 0.5; vec3 kGlow = vec3(0.0);
          float kFar = 0.0; bool isLink = false;
          vec2 kWave(vec2 p) {
            vec2 a = vec2(2.3, 1.1), b = vec2(-1.4, 3.1), c = vec2(4.7, -3.3);
            float w = sin(dot(p, vec2(0.9, -1.3)));
            return a * cos(dot(p, a) + w * 1.5) * 0.4 + b * cos(dot(p, b) + 1.7 - w) * 0.3 + c * cos(dot(p, c) + w * 2.0) * 0.12;
          }
          // Fan of smoke climbing a wall from an opening: d is along the wall and up from it.
          float kFan(vec2 d, float w, float wob) {
            float rise = max(d.y, 0.0);
            float wide = w + rise * 0.55;
            float x = (d.x + wob * (0.3 + rise * 0.6)) / wide;
            return exp(-x * x * 0.8) * smoothstep(-w * 1.3, w * 0.2, d.y) * exp(-rise * 0.25);
          }`;

  const BODY = `
          float kind = floor(vS.x + 0.5);
          vec3 col = diffuseColor.rgb;
          vec2 uv = vMapUv;
          vec3 N0 = normalize(vN), WN = normalize(vWN), HN = normalize(vHN);
          bool loose = abs(vS.w + 1.5) < 0.1;
          float height = vS.z;
          float spread = scAge.y, heatIn = scAge.z, clk = scAge.w;
          float H = scHull.x, L = scHull.y;
          vec2 sh = charSeed.xy;
          float px = length(fwidth(vP));
          kFar = smoothstep(0.012, 0.06, px);
          float near = 1.0 - smoothstep(0.004, 0.025, px);
          float aa = 0.015 + kFar * 0.1 + (1.0 - near) * 0.03;
          vec2 mu = uv * (kind < 0.5 ? 3.2 : 2.0);
          vec3 det = texture2D(tDet, uv * 1.7).rgb - 0.5;
          vec3 det2 = texture2D(tDet, uv.yx * 0.43 + 0.31 + sh).rgb - 0.5;
          vec3 wr = texture2D(tWear, mu * 0.55 + sh * 0.37).rgb;
          float wr2 = texture2D(tWear, mu * 1.25 + 0.5 + sh.yx).r;
          vec3 sk = texture2D(tSkin, mu * 0.9).rgb - 0.5;
          vec3 md = texture2D(tMud, mu * 0.8 + 0.21 + sh).rgb - 0.5;
          float side = 1.0 - abs(N0.y);
          float up = smoothstep(0.3, 1.0, N0.y);
          bool known = kind == 3.0 && vE.w > 19.0;
          isLink = known || (kind == 3.0 && vS.y > 0.4);
          float edge = vE.x < -0.5 || isLink ? 9.0 : min(min(vE.x, vE.y), min(vE.z, vE.w));

          vec3 q = vH + charSeed.xyz * 40.0;
          float b1 = kn(q * 0.55) * 0.65 + kn(q * 1.7 + 5.0) * 0.35;
          float b2 = kn(q * 1.3 + 21.0);
          // Smoke drawn up the walls.
          vec2 wall = vec2(abs(HN.x) > abs(HN.z) ? vH.z : vH.x, vH.y);
          float streak = texture2D(tWear, vec2(wall.x * 0.45, wall.y * 0.16) + sh).g;
          float lick = kn(vec3(q.x * 1.8, vH.y * 0.5, q.z * 1.8) + 9.0);
          float flakeF = (wr.r * 0.6 + wr2 * 0.4 - 0.5);

          // Where the fire got at the plate.
          float hk = clamp(vH.y / H, 0.0, 1.2);
          float core = 0.0, fan = 0.0, blast = 0.0, inHole = 0.0;
          if (!loose) {
            for (int i = 0; i < 4; i++) {
              vec4 F = scFire[i];
              vec3 d = vH - F.xyz;
              if (i < 2) {
                vec3 e = d; e.y *= e.y < 0.0 ? 0.75 : 0.5; e.z *= 0.8;
                core = max(core, F.w * exp(-dot(e, e) / (0.6 + H * L * 0.16)));
              } else {
                float along = abs(F.x) > scHull.z * 0.3 ? d.z : d.x;
                float off = abs(F.x) > scHull.z * 0.3 ? d.x : d.z;
                float on = exp(-off * off / 0.8);
                fan = max(fan, F.w * on * kFan(vec2(along, d.y), 0.32, lick - 0.5));
                core = max(core, 0.55 * F.w * exp(-dot(d, d) / (0.3 + H * 0.3)));
              }
            }
            for (int i = 0; i < 2; i++) {
              vec4 O = scHole[i];
              if (O.w <= 0.0) continue;
              vec3 d = vH - O.xyz;
              float on = exp(-d.x * d.x / 0.5);
              float r = length(vec2(d.z * 0.75, d.y)) / O.w;
              blast = max(blast, on * exp(-max(r - 0.8, 0.0) * 0.9));
              fan = max(fan, on * kFan(vec2(d.z, d.y - O.w * 0.3), O.w * 1.15, lick - 0.5));
              inHole = max(inHole, (1.0 - smoothstep(1.0, 1.5, r)) * (1.0 - smoothstep(0.3, 0.6, abs(d.x))));
            }
          }
          float spare = smoothstep(-0.1, 0.5, vH.z * scHull.w / L);
          float dose = 0.4 + hk * 0.3 + up * 0.12 + core * 0.5 + blast * 0.6 + fan * 0.25 - spare * 0.32 + (b1 - 0.5) * 0.7 + (lick - 0.5) * 0.3 * side;
          if (loose) dose = 0.7 + (b2 - 0.5) * 0.9 + (b1 - 0.5) * 0.6;
          float th = loose ? mix(0.62, 0.5, spread) : mix(1.18, 0.5, spread);
          float f = dose - th;

          // Light the fire throws on the plate now.
          float lit = 0.0, hot = 0.0;
          for (int i = 0; i < 4; i++) {
            vec4 F = charVents[i];
            if (F.w <= 0.0) continue;
            vec3 dv = F.xyz - vWP;
            float d2 = dot(dv, dv);
            if (d2 > 60.0) continue;
            float face = clamp(dot(WN, dv * inversesqrt(d2 + 0.01)) * 0.6 + 0.45, 0.0, 1.0);
            lit += F.w * face / (0.7 + d2 * 0.6);
            hot = max(hot, F.w * exp(-d2 / 1.1));
          }

          float grain = max(0.3, 1.0 + det.r * 1.3 + md.b * 0.9 + det2.r * 0.6);
          // Soot: thick in the fans over openings, thinner over the rest of the burnt plate.
          float sootF = fan * (0.7 + 0.4 * spread) + smoothstep(0.0, 0.6, f) * (0.4 + 0.3 * up) + (lick - 0.5) * 0.7 * side + (streak - 0.16) * 0.45 * side + (b2 - 0.5) * 0.6 + (wr.b - 0.5) * 0.15 + blast * 0.25;
          float soot = smoothstep(0.2, 1.0, sootF) * 0.86;
          vec3 sootC = vec3(0.024, 0.022, 0.021) * max(0.5, 1.0 + det.r * 1.2 + md.b * 0.6);
          // Heat scale and the rust that blooms on it as the fire dies.
          float rustK = smoothstep(0.3, 0.75, b2 + (wr.b - 0.5) * 0.5 + md.b * 0.4 + streak * 0.4 * side) * mix(0.45, 1.0, spread);
          vec3 scaleC = vec3(0.06, 0.057, 0.055);
          vec3 rustC = mix(vec3(0.085, 0.05, 0.035), vec3(0.135, 0.077, 0.048), clamp(0.5 + md.b * 2.0 + (wr2 - 0.5), 0.0, 1.0));
          vec3 oxide = mix(scaleC, rustC, rustK * 0.85) * grain;
          float seam = 0.0, burnt = smoothstep(-0.05, 0.1, f);

          if (kind < 1.5 || kind == 7.0) {
            bool plate = kind < 0.5, mark = kind > 6.5;
            vec3 tx = texture2D(map, uv).rgb;
            vec3 oc = plate ? texture2D(tOcc, uv).rgb : vec3(1.0, 0.62, 0.0);
            float pv = plate ? tx.r - 0.5 : det.r * 0.6;
            float grime = plate ? tx.g : clamp(det2.r * 1.6 + 0.1, 0.0, 1.0);
            seam = 1.0 - oc.r;
            if (camoK > 0.0 && vS.w > 0.0 && f < 0.4) {
              vec3 c = vec3(vP.x + vP.z * 0.37 + sh.x * 9.0, height, vP.z - vP.x * 0.21 + sh.y * 9.0) * camoK;
              float brush = det2.r * 0.12 + det.r * 0.04;
              float n1 = kn(c) * 0.7 + kn(c * 2.6 + 4.0) * 0.3 + brush;
              float n2 = kn(c * 1.2 + 17.0) * 0.7 + kn(c * 3.0 + 9.0) * 0.3 - brush;
              float e = max(0.025, min(px * camoK * 0.8, 0.08));
              float a1 = smoothstep(0.52 - e, 0.52 + e, n1);
              col = mix(mix(col, camoA, a1), camoB, smoothstep(0.56 - e, 0.56 + e, n2) * (1.0 - a1));
            }
            float lum = dot(col, vec3(0.3, 0.6, 0.1));
            // Paint the fire has not reached: smoked over as time goes on.
            vec3 paint = max(mix(vec3(lum), col, mix(1.15, 0.8, spread)), 0.0) * (1.06 + pv + det2.r * 0.4 + sk.b * 0.25);
            paint = mix(paint, paint * vec3(0.45, 0.42, 0.38), clamp(grime * 0.9, 0.0, 1.0) * (0.14 + side * 0.4));
            paint *= mix(1.0, 0.66, spread) * mix(0.85, 1.0, 1.0 - clamp(streak * 1.5, 0.0, 1.0) * side * spread);
            // Ahead of the front the paint browns and blisters.
            float ff = f + flakeF * 0.32 + (plate ? (tx.b - 0.2) * 0.08 : 0.0) + (1.0 - smoothstep(0.0, 0.08, edge)) * 0.06;
            float singe = smoothstep(-0.4, 0.0, ff);
            paint = mix(paint, paint * vec3(0.62, 0.5, 0.4), singe);
            paint = mix(paint, vec3(0.035, 0.026, 0.02) * grain, smoothstep(-0.12, 0.0, ff) * 0.8);
            burnt = smoothstep(-aa, aa, ff);
            // Behind it: scale and rust, with chalky ash where the paint calcined.
            vec3 bare = oxide * (1.0 + pv * 0.9);
            float ashF = smoothstep(0.05, 0.35, f) * 0.55 + (b1 - 0.5) * 0.9 - (b2 - 0.5) * 0.6 + (wr.r - 0.5) * 0.45 + up * 0.1;
            float ash = smoothstep(0.45 - aa, 0.85 + aa, ashF);
            vec3 ashC = mix(vec3(0.11, 0.104, 0.099), vec3(0.16, 0.152, 0.144), clamp(wr2 + md.b, 0.0, 1.0)) * (1.0 + pv * 0.9 + det.r * 1.0);
            bare = mix(bare, ashC, ash * 0.7);
            // A browned tide mark just inside the burnt edge.
            bare = mix(vec3(0.06, 0.04, 0.03) * grain, bare, smoothstep(0.0, 0.1, ff));
            col = mix(paint, bare, burnt);
            float s = soot * mix(0.55, 1.0, burnt);
            col = mix(col, sootC, s);
            float rimK = (1.0 - smoothstep(0.0, 0.04 + px, edge + (wr2 - 0.5) * 0.06)) * (mark ? 0.0 : 1.0);
            col = mix(col, vec3(0.16, 0.15, 0.14), rimK * 0.4 * (1.0 - s * 0.7));
            col *= mix(0.35, 1.0, oc.r);
            kO = oc.r; kN = plate ? 1.6 : 0.0;
            kR = mix(0.45 + sk.b * 0.4 + singe * 0.25, mix(0.6, 0.92, max(rustK, ash)) + md.b * 0.3, burnt);
            kR = mix(kR, 0.95, s);
            kM = 0.35 * burnt * (1.0 - rustK) * (1.0 - ash) * (1.0 - s);
            // Plate warped by the heat, blisters ahead of the front, pits behind it.
            float warp = (0.05 + 0.13 * burnt * (0.4 + core + blast)) * (plate ? 1.0 : 0.6);
            kB = kWave(mu * 1.3 + sh * 9.0) * warp + sk.rg * 0.25;
            kB += md.rg * (0.55 * burnt + 0.5 * singe * (1.0 - burnt)) * (1.0 - kFar * 0.8);
            kGl = mix(1.0, 0.6, max(burnt * max(rustK, ash), s));
          } else if (kind < 3.5) {
            // Running gear and fittings.
            float tint = clamp(col.r / 0.075, 0.4, 1.8);
            float g = smoothstep(-0.3, 0.15, f + flakeF * 0.3);
            float shine = known ? smoothstep(0.45, 1.0, vE.w - 20.0) : smoothstep(0.5, 1.0, vS.y);
            shine *= smoothstep(0.3, 0.7, wr.r + det.r);
            vec3 iron = kind < 2.5 ? col * vec3(1.9, 1.95, 2.05) : vec3(0.05, 0.046, 0.043) * (0.7 + tint * 0.35);
            iron = mix(iron, vec3(0.22, 0.22, 0.225), shine * 0.7 * (1.0 - g * 0.6));
            vec3 cooked = mix(vec3(0.055, 0.053, 0.052), rustC * 0.8, rustK * 0.8) * (0.7 + tint * 0.3);
            col = mix(iron, cooked, g * 0.85) * grain;
            float s = soot * 0.8;
            col = mix(col, sootC * 1.3, s);
            kM = mix(0.7, 0.25, g * (0.5 + rustK * 0.5)) * (1.0 - s);
            kR = mix(0.45, 0.85, g * rustK) - shine * 0.1 + md.b * 0.3;
            kN = 0.0; kB = md.rg * 0.4 * (1.0 - kFar); kGl = 0.85;
            burnt = g;
          } else if (kind < 5.5) {
            // Charred wood and cloth, still glowing in the cracks while the fire lasts.
            float g = smoothstep(-0.5, -0.1, f);
            col = mix(col * (1.0 + det.g) * 0.7, vec3(0.022, 0.021, 0.02) * grain, g);
            col = mix(col, vec3(0.15, 0.145, 0.14), up * g * smoothstep(0.0, 0.2, det2.r) * 0.6);
            kR = 1.0; kN = 0.0; kGl = 0.2;
            float crack = smoothstep(0.08, 0.22, (kind < 4.5 ? det.g : det.b) + det2.r * 0.6);
            float breathe = 0.6 + 0.4 * sin(clk * 2.3 + b1 * 20.0);
            kGlow += vec3(2.2, 0.45, 0.05) * crack * breathe * clamp(lit * 2.5 + charVents[0].w * 0.25, 0.0, 1.0);
          } else if (kind < 6.5) {
            // Openings show the fire inside.
            col = vec3(0.01); kR = 1.0; kN = 0.0; kO = 0.2; kGl = 0.0;
            if (inHole > 0.0) {
              vec2 fp = vec2(vH.z + vH.x, vH.y);
              float roll = texture2D(tWear, vec2(fp.x * 0.6, fp.y * 0.5 - clk * 0.4) + sh, 2.0).b;
              float roll2 = texture2D(tWear, vec2(fp.x * 1.1 + 0.3, fp.y * 0.9 - clk * 0.7), 1.5).b;
              float fl = 0.5 + (roll * 0.6 + roll2 * 0.4 - 0.5) * 1.3;
              // Through a breach: fire rolling low in the hull, and embers after it has gone.
              vec4 O = abs(vH.x - scHole[0].x) < abs(vH.x - scHole[1].x) || scHole[1].w <= 0.0 ? scHole[0] : scHole[1];
              float low = clamp(0.5 - (vH.y - O.y) / (O.w * 2.0), 0.0, 1.0);
              float t = clamp((fl - 0.6 + low * 0.4) * 1.8, 0.0, 1.0) * heatIn * inHole;
              vec3 fire = mix(vec3(0.7, 0.09, 0.01), vec3(1.9, 0.55, 0.08), smoothstep(0.3, 1.0, t));
              kGlow += fire * t;
              float coal = smoothstep(0.62, 0.8, wr2 + (fl - 0.5) * 0.3) * smoothstep(0.45, 0.9, low);
              kGlow += vec3(1.2, 0.2, 0.02) * coal * inHole * (0.25 + 0.75 * heatIn) * (1.0 - smoothstep(30.0, 46.0, scAge.x));
            } else {
              float inside = clamp(hot * 1.6, 0.0, 1.0) * (0.75 + 0.25 * sin(clk * 7.0 + vP.z * 3.0 + vP.x * 2.0));
              kGlow += vec3(1.4, 0.36, 0.05) * inside * smoothstep(0.35, 0.65, b2 * 0.7 + wr.b * 0.3);
            }
          } else {
            col = mix(col * 0.6, vec3(0.05, 0.042, 0.035) * grain, burnt); kR = 0.7; kM = 0.4; kN = 0.0;
          }
          if (kind < 3.5 || kind > 6.5) {
            // Ash settled on the decks.
            float dustA = up * burnt * smoothstep(0.5, 0.8, wr.b + (b2 - 0.5) * 0.8 + seam * 0.3) * 0.45 * spread;
            col = mix(col, vec3(0.17, 0.163, 0.155) * grain, dustA);
            // Earth caked low on the hull, baked darker where it burned.
            float load = (1.0 - smoothstep(0.3, 1.3, height + det2.r * 0.5 + (b1 - 0.5))) * 1.1 + seam * 0.2;
            float cake = smoothstep(0.85 - aa, 1.05 + aa, load + (wr.b - 0.5) * 0.9 * smoothstep(0.0, 0.3, load));
            if (loose) cake = smoothstep(0.55, 0.85, wr.b + (b2 - 0.5)) * 0.6;
            vec3 earth = mix(vec3(0.2, 0.14, 0.088), vec3(0.3, 0.22, 0.14), clamp(height * 0.6 + up * 0.4, 0.0, 1.0)) * max(0.4, 1.0 + md.b * 1.4);
            earth = mix(earth, earth * vec3(0.55, 0.52, 0.5), burnt * 0.8);
            float dk = cake * (isLink ? 0.5 : mix(0.75, 0.55, burnt));
            col = mix(col, earth, dk);
            kR = mix(kR, 0.95, dk); kM *= 1.0 - dk;
          }
          float ao = clamp(vOcc, 0.0, 1.0);
          kO *= ao;
          col = max(col, 0.0) * mix(0.5, 1.0, ao);
          diffuseColor.rgb = col;
          // Firelight on the plate, and dull red heat beside the openings.
          float flick = 0.85 + 0.15 * sin(clk * 8.0 + vWP.x * 1.3) * sin(clk * 5.3 + vWP.z);
          kGlow += (col * 2.5 + 0.02) * vec3(1.0, 0.42, 0.12) * min(lit, 2.0) * 1.9 * flick * mix(0.6, 1.0, ao);
          float embers = smoothstep(0.62, 0.85, b2 + (wr2 - 0.5) * 0.5 + seam * 0.15);
          float glowK = max(hot, heatIn * blast * blast * 0.7);
          kGlow += vec3(0.9, 0.16, 0.015) * glowK * embers * (0.7 + 0.3 * sin(clk * 1.7 + b1 * 12.0)) * (kind > 5.5 && kind < 6.5 ? 0.0 : 1.0);
          // Frames inside a breach catch the fire.
          if (inHole > 0.0 && kind > 2.5 && kind < 3.5 && vOcc < 0.5) kGlow += vec3(0.16, 0.035, 0.005) * heatIn * inHole * flick;`;

  const LIGHT = `float kFill = 1.0;
           #if NUM_DIR_LIGHTS > 0
           vec3 kSun = directionalLights[0].color;
           kFill = mix(1.0, 1.7 * ao, smoothstep(0.45, 1.0, kSun.b / max(kSun.r, 0.001)));
           #endif
           reflectedLight.indirectDiffuse *= kO * kFill;
           reflectedLight.indirectSpecular *= kO * kGl * mix(1.0, max(kFill, 1.0), kM); reflectedLight.directSpecular *= kGl;
           #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
           reflectedLight.indirectDiffuse += material.diffuseColor * RECIPROCAL_PI * sunBounce * kO * 0.5 * mix(1.3, 0.7, smoothstep(0.3, 2.8, height));
           #endif`;

  function dress(THREE, m, U, noise, env) {
    const T = D.FPAssets.tex, W = T.ww1wear || {}, M = T.ww1mud || {};
    U.tWear = { value: W.arm || U.tDet.value };
    U.tSkin = { value: W.nor || U.tDet.value };
    U.tMud = { value: M.nor || U.tDet.value };
    U.scInv = { value: new THREE.Matrix4() };
    U.scAge = { value: new THREE.Vector4(40, 1, 0, 0) };
    U.scHull = { value: new THREE.Vector4(2.5, 6, 1.5, 1) };
    U.scFire = { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -1e3, 0, 0)) };
    U.scHole = { value: [0, 1].map(() => new THREE.Vector4(0, -1e3, 0, 0)) };
    const WD = D.FPWounds && D.FPWounds.WRECK ? D.FPWounds : null;
    if (WD) WD.wreckUniforms(U);
    m.userData.scorch = U;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      const fpBody = D.FPFieldPaint ? D.FPFieldPaint.wreck(sh, BODY, THREE) : BODY;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 surf; attribute float occ; attribute vec4 rim; uniform mat4 scInv; varying vec4 vS; varying float vOcc; varying vec3 vP; varying vec3 vN; varying vec4 vE; varying vec3 vWP; varying vec3 vWN; varying vec3 vH; varying vec3 vHN;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
         vS = surf; vOcc = occ; vP = position; vN = objectNormal; vE = rim;
         vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = mat3(modelMatrix) * objectNormal;
         vH = (scInv * vec4(vWP, 1.0)).xyz; vHN = mat3(scInv) * vWN;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>' + noise + PARS + (fpBody !== BODY ? D.FPFieldPaint.pars() : '') + (WD ? WD.WRECK_PARS : ''))
        .replace('#include <map_fragment>', '')
        .replace('#include <color_fragment>', '#include <color_fragment>' + (WD ? fpBody.replace('float ao = clamp(vOcc, 0.0, 1.0);', () => WD.WRECK + '\nfloat ao = clamp(vOcc, 0.0, 1.0);') : fpBody))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(max(kR, 0.25 + kFar * 0.35), 0.2, 1.0);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = kM;')
        .replace('#include <normal_fragment_maps>', `vec3 mapN = texture2D(normalMap, vMapUv).xyz * 2.0 - 1.0;
         mapN.xy = mapN.xy * kN + kB;
         normal = normalize(tbn * mapN);`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += kGlow;')
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>' + env)
        .replace('#include <aomap_fragment>', LIGHT);
    };
    m.customProgramCacheKey = () => 'ww1-armor-scorch';
    if (D.FPFieldPaint) D.FPFieldPaint.wreckUniforms(U, m);
    return m;
  }

  // ---------- motion ----------
  const SETTLE = 3.2; // seconds until the hull lies still
  const HOP = 0.5;

  function rng(seed) {
    let s = (Math.imul((seed | 0) + 17, 0x85ebca6b) >>> 0) || 1;
    const f = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    f.r = (a, b) => a + f() * (b - a);
    f(); f();
    return f;
  }

  const poseOf = (o) => ({ p: o.position.clone(), r: [o.rotation.x, o.rotation.y, o.rotation.z] });

  /** Remember how a tank stood just before it was wrecked. */
  function note(obj) {
    if (!api.on) return;
    obj.stood = { y: obj.position.y, x: obj.rotation.x, z: obj.rotation.z, mounts: D.FPWW1.mounts(obj).map((m) => ({ t: poseOf(m.t), gun: poseOf(m.gun) })) };
    if (D.FPWounds && D.FPWounds.bequest) obj.stood.wounds = D.FPWounds.bequest(obj);
  }

  /** How far the fire has spread over the hull, and the heat still inside it. */
  const spreadAt = (age) => 0.1 * smooth(0, 1.5, age) + 0.9 * (1 - Math.pow(1 - clamp01((age - 0.8) / 18), 1.8));
  const heatAt = (age) => 1 - smooth(8, 26, age);

  /**
   * Offsets of the hull from its final pose at `t` seconds: lift in meters, pitch and roll in radians.
   * `S` holds the starting offsets and the strength of the kick.
   */
  function heave(S, t, out) {
    if (t >= SETTLE) { out.y = out.x = out.z = 0; return out; }
    const hop = S.hop;
    let lift = 0;
    if (t < hop) { const u = t / hop; lift = S.amp * 4 * u * (1 - u); }
    const a = Math.max(0, t - hop);
    // Most of the drop comes with the landing; the rest is a slow sag.
    const slam = 1 - Math.exp(-a * 7);
    const sag = smooth(0.3, SETTLE - hop, a);
    const k = 0.6 * slam + 0.4 * sag;
    const end = 1 - smooth(SETTLE - 0.8, SETTLE, t);
    const rock = Math.exp(-a * 3.2) * Math.sin(a * 11) * (t > hop ? 1 : 0);
    // The kick throws one side up; on landing the hull rocks and then leans over.
    const kick = t < hop ? Math.sin(Math.PI * (t / hop) * 0.85) : Math.sin(Math.PI * 0.85) * Math.exp(-a * 6) * Math.cos(a * 9);
    out.y = S.dy * (1 - k) + lift + rock * S.amp * 0.12 * end;
    out.x = S.dx * (1 - k) + (kick * S.kx + rock * S.kx * 0.25) * end;
    out.z = S.dz * (1 - k) + (kick * S.kz + rock * S.kz * 0.3) * end;
    return out;
  }

  function begin(r, dist) {
    const obj = r.v.obj, U = obj.userData, mat = obj.charred;
    const stood = obj.stood;
    obj.stood = null;
    const su = mat && mat.userData.scorch;
    if (!su) return (r.scorch = { off: true });
    const B = obj.broken, rnd = rng(r.v.u ? r.v.u.id : 1);
    const H = U.height || 2.5, L = U.len || 6;
    const L0 = D.FPWW1.livery && D.FPWW1.livery(U.nation), camo = L0 && L0.scheme && L0.scheme.camo;
    if (camo) { su.camoA.value.set(camo[0]); su.camoB.value.set(camo[1]); }
    su.camoK.value = camo ? camo[2] : 0;
    if (D.FPWounds && D.FPWounds.inherit) D.FPWounds.inherit(su, stood && stood.wounds);
    if (D.FPFieldPaint) D.FPFieldPaint.inherit(su, obj);
    const plan = D.FPWreckFire && D.FPWreckFire.plan(obj);
    su.scFire.value.forEach((u, i) => {
      const v = plan && plan.vents[i];
      if (v) u.set(v.at[0], v.at[1], v.at[2], i === 0 ? 1 : i === 1 ? 0.7 : 0.8);
      else u.set(0, -1e3, 0, 0);
    });
    su.scHole.value.forEach((u, i) => {
      const h = B && B.at && B.at[i];
      if (h) u.set(h[0], h[1], h[2], h[3]); else u.set(0, -1e3, 0, 0);
    });
    // The end away from the main fire keeps more of its paint.
    const mz = plan ? plan.vents[0].at[2] : 1;
    su.scHull.value.set(H, L, U.half || 1.5, mz >= 0 ? -1 : 1);
    const S = (r.scorch = { su, moving: false, off: false, o: { y: 0, x: 0, z: 0 }, y: NaN });
    if (!stood || dist > 90 || !B || !B.pieces) return S;

    const sg = B.sg || 1, mass = Math.max(0.7, Math.min(1.3, 6 / L));
    S.rest = { y: r.y, x: obj.rotation.x, z: obj.rotation.z };
    S.dy = stood.y - r.y; S.dx = stood.x - obj.rotation.x; S.dz = stood.z - obj.rotation.z;
    S.hop = HOP * rnd.r(1.0, 1.2);
    S.amp = Math.min(0.5, H * 0.16) * mass * rnd.r(0.9, 1.15);
    S.kz = sg * rnd.r(0.07, 0.1) * mass;
    S.kx = (rnd() < 0.5 ? -1 : 1) * rnd.r(0.05, 0.075) * mass;
    obj.updateMatrixWorld(true);
    S.M = obj.matrixWorld.clone();
    S.inv = S.M.clone();
    S.mounts = D.FPWW1.mounts(obj).map((m, i) => ({ m, a: stood.mounts[i], b: { t: poseOf(m.t), gun: poseOf(m.gun) }, pop: m.arc ? 0 : rnd.r(0.22, 0.34), spin: rnd.r(-0.5, 0.5) })).filter((q) => q.a);
    S.bits = debris(obj, B, U, rnd);
    S.moving = true;
    return S;
  }

  /** Plan the flight of everything that ends up on the ground. */
  function debris(obj, B, U, rnd) {
    const geo = obj.children[0].levels[0].object.geometry;
    const P = geo.attributes.position, N = geo.attributes.normal, from = B.from * 3;
    const p0 = P.array.slice(from), n0 = N.array.slice(from);
    const mid = (a, b) => {
      const c = [0, 0, 0];
      for (let i = a * 3 - from; i < b * 3 - from; i += 3) { c[0] += p0[i]; c[1] += p0[i + 1]; c[2] += p0[i + 2]; }
      return c.map((v) => v / (b - a));
    };
    const list = [];
    let last = 0;
    for (const q of B.pieces) {
      if (q.b <= q.a) continue;
      if (q.fly) {
        const c = mid(q.a, q.b), s = c[0] < 0 ? -1 : 1;
        const h = (B.at || []).find((o) => o[0] * s > 0);
        const src = h && Math.abs(h[2] - c[2]) < 2.5 ? [h[0] - s * 0.1, h[1], h[2] + rnd.r(-0.3, 0.3)] : [s * (U.half || 1.5) * 0.7, (U.height || 2.5) * 0.5, c[2] * 0.8];
        const big = q.size > 0.6;
        const ang = rnd() * TAU, ax = [Math.cos(ang), rnd.r(-0.3, 0.3), Math.sin(ang)], l = Math.hypot(...ax);
        const bit = { a: q.a, b: q.b, c, src, ax: ax.map((v) => v / l), turn: TAU * (big ? 1 : 1 + Math.floor(rnd() * 2)) * (rnd() < 0.5 ? -1 : 1),
          t0: rnd.r(0, 0.08), dur: rnd.r(0.8, 1.25) * (big ? 0.9 : 1.1), apex: rnd.r(1.3, 2.4) * (big ? 0.85 : 1.3), hop: rnd.r(0.08, 0.2) };
        last = Math.max(last, bit.t0 + bit.dur + 0.3);
        list.push(bit);
      } else {
        const n = Math.floor((q.b - q.a) / q.link), cs = [];
        for (let i = 0; i < n; i++) cs.push(mid(q.a + i * q.link, q.a + (i + 1) * q.link));
        if (!n) continue;
        const dur = q.kind === 'fall' ? 0.9 : 0.8, t0 = 0.05;
        list.push({ a: q.a, b: q.b, cs, link: q.link, kind: q.kind, t0, dur, pitch: n > 1 ? Math.hypot(cs[1][0] - cs[0][0], cs[1][2] - cs[0][2]) : 0.2 });
        last = Math.max(last, t0 + dur);
      }
    }
    return { P, N, from, p0, n0, list, end: last };
  }

  /** Lay the loose pieces out for time `t`, in the frame of the hull as it stands now. */
  function scatter(S, t) {
    const G = S.bits, P = G.P.array, N = G.N.array, p0 = G.p0, n0 = G.n0, o0 = G.from;
    // Rest frame -> present frame of the hull.
    const e = S.inv.copy(S.su.scInv.value).multiply(S.M).elements;
    const put = (i, x, y, z, nx, ny, nz) => {
      const j = i + o0;
      P[j] = e[0] * x + e[4] * y + e[8] * z + e[12];
      P[j + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      P[j + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      N[j] = e[0] * nx + e[4] * ny + e[8] * nz;
      N[j + 1] = e[1] * nx + e[5] * ny + e[9] * nz;
      N[j + 2] = e[2] * nx + e[6] * ny + e[10] * nz;
    };
    for (const b of G.list) {
      const i0 = b.a * 3 - o0, i1 = b.b * 3 - o0;
      if (b.cs) {
        const n = b.cs.length, u = clamp01((t - b.t0) / b.dur);
        const root = b.cs[0], back = Math.sign(root[2] - b.cs[n - 1][2]) || 1;
        for (let k = 0; k < n; k++) {
          const c = b.cs[k], w = n > 1 ? k / (n - 1) : 1;
          let dx = 0, dy = 0, dz = 0;
          if (u < 1) {
            if (b.kind === 'trail') {
              // The run pays out from under the hull along its own path, with a wave running down it.
              const g = 1 - (1 - u) * (1 - u), at = k - (1 - g) * n;
              let q;
              if (at >= 0) { const i = Math.floor(at), A = b.cs[i], C = b.cs[Math.min(n - 1, i + 1)]; q = [mix(A[0], C[0], at - i), mix(A[1], C[1], at - i), mix(A[2], C[2], at - i)]; }
              else q = [root[0], root[1], root[2] + back * Math.min(1.5, -at * b.pitch)];
              dx = q[0] - c[0]; dz = q[2] - c[2];
              dy = q[1] - c[1] + (at > 0 ? Math.sin(Math.PI * u) * 0.35 * Math.sin(Math.PI * clamp01(at / n)) : 0);
            } else {
              // The upper run drops off the wheel.
              const v = clamp01(u * 1.5 - (1 - w) * 0.5), g = v * v;
              const top = b.cs[0];
              dx = (top[0] - c[0]) * (1 - g) * 0.6; dz = (top[2] - c[2]) * (1 - g) * 0.6;
              dy = (Math.max(top[1], c[1]) - c[1]) * (1 - g) * 0.8;
            }
          }
          for (let i = i0 + k * b.link * 3, end = i + b.link * 3; i < end; i += 3) put(i, p0[i] + dx, p0[i + 1] + dy, p0[i + 2] + dz, n0[i], n0[i + 1], n0[i + 2]);
        }
        continue;
      }
      const s = t - b.t0, u = clamp01(s / b.dur);
      const c = b.c;
      let x = c[0], y = c[1], z = c[2], ang = 0;
      if (u < 1) {
        const g = 1 - (1 - u) * (1 - u);
        x = mix(b.src[0], c[0], g); z = mix(b.src[2], c[2], g);
        y = mix(b.src[1], c[1], u) + b.apex * 4 * u * (1 - u);
        ang = b.turn * (1 - u);
      } else {
        const v = (s - b.dur) / 0.3;
        if (v < 1) { y += b.hop * 4 * v * (1 - v); ang = Math.sin(Math.PI * v) * 0.25 * Math.sign(b.turn); }
      }
      if (ang === 0 && u >= 1) {
        for (let i = i0; i < i1; i += 3) put(i, p0[i], p0[i + 1] + (y - c[1]), p0[i + 2], n0[i], n0[i + 1], n0[i + 2]);
        continue;
      }
      const [ax, ay, az] = b.ax, co = Math.cos(ang), si = Math.sin(ang), k = 1 - co;
      const m0 = co + ax * ax * k, m1 = ax * ay * k - az * si, m2 = ax * az * k + ay * si;
      const m3 = ay * ax * k + az * si, m4 = co + ay * ay * k, m5 = ay * az * k - ax * si;
      const m6 = az * ax * k - ay * si, m7 = az * ay * k + ax * si, m8 = co + az * az * k;
      for (let i = i0; i < i1; i += 3) {
        const vx = p0[i] - c[0], vy = p0[i + 1] - c[1], vz = p0[i + 2] - c[2], nx = n0[i], ny = n0[i + 1], nz = n0[i + 2];
        put(i, x + m0 * vx + m1 * vy + m2 * vz, y + m3 * vx + m4 * vy + m5 * vz, z + m6 * vx + m7 * vy + m8 * vz,
          m0 * nx + m1 * ny + m2 * nz, m3 * nx + m4 * ny + m5 * nz, m6 * nx + m7 * ny + m8 * nz);
      }
    }
    upload(G);
  }

  function upload(G) {
    for (const A of [G.P, G.N]) {
      A.clearUpdateRanges();
      A.addUpdateRange(G.from, A.array.length - G.from);
      A.needsUpdate = true;
    }
  }

  function blend(o, a, b, k) {
    o.position.lerpVectors(a.p, b.p, k);
    o.rotation.x = mix(a.r[0], b.r[0], k);
    o.rotation.z = mix(a.r[2], b.r[2], k);
    o.rotation.y = mix(a.r[1], b.r[1], k);
  }

  function mounts(S, t) {
    for (const q of S.mounts) {
      const { m, a, b } = q;
      if (t >= SETTLE) { blend(m.t, a.t, b.t, 1); blend(m.gun, a.gun, b.gun, 1); continue; }
      if (q.pop) {
        // The turret jumps off its ring and comes down askew.
        const T = 0.5, u = clamp01(t / T), after = Math.max(0, t - T);
        blend(m.t, a.t, b.t, u);
        m.t.position.y += q.pop * 4 * u * (1 - u) + (after > 0 && after < 0.25 ? 0.06 * Math.sin((Math.PI * after) / 0.25) : 0);
        m.t.rotation.z += Math.sin(Math.PI * u) * 0.15 * Math.sign(b.t.r[2] || 1);
        m.t.rotation.y += Math.sin(Math.PI * u) * q.spin * 0.3;
      } else blend(m.t, a.t, b.t, 1);
      // Guns jerk up with the blast and then droop.
      const k = smooth(0.5, 2.2, t), jerk = Math.exp(-t * 5) * Math.sin(Math.min(t, 1.5) * 9);
      blend(m.gun, a.gun, b.gun, k);
      m.gun.rotation.x += 0.1 * jerk * (1 - smooth(1.5, 2.5, t));
    }
  }

  /** Advance one wreck. Called each frame once view.js has set its height. */
  function step(r, dist) {
    if (!api.on) return;
    const S = r.scorch || begin(r, dist);
    if (S.off) return;
    const obj = r.v.obj, su = S.su, t = r.age;
    su.scAge.value.set(t, spreadAt(t), heatAt(t), t);
    if (S.moving) {
      const done = t >= SETTLE || r.out;
      const o = heave(S, done ? SETTLE : t, S.o);
      obj.position.y += o.y;
      obj.rotation.x = S.rest.x + o.x;
      obj.rotation.z = S.rest.z + o.z;
      mounts(S, done ? SETTLE : t);
      obj.updateMatrixWorld(true);
      su.scInv.value.copy(obj.matrixWorld).invert();
      S.y = obj.position.y;
      if (done) {
        const G = S.bits;
        G.P.array.set(G.p0, G.from); G.N.array.set(G.n0, G.from);
        upload(G);
        S.moving = false; S.bits = S.mounts = null;
      } else scatter(S, t);
    } else if (S.y !== obj.position.y) {
      obj.updateMatrixWorld(true);
      su.scInv.value.copy(obj.matrixWorld).invert();
      S.y = obj.position.y;
    }
  }

  const api = (D.FPScorch = { on: true, dress, note, step, heave, spreadAt, heatAt, SETTLE });
})(typeof window !== 'undefined' ? window : globalThis);
