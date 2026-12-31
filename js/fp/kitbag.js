/* global Dune2 */
/**
 * Each man's own kit in the tank view.
 *
 * The plain loaf on the back of the soldier model is folded flat and a kit of his nation is
 * strapped on in its place: packs, bedrolls, entrenching tools, mess tins, canteens, haversacks
 * and gas mask tins. His uniform wears in its own way too. What he carries follows from his
 * squad's id and his place in it, so he keeps it for life.
 *
 * The kit is part of a copy of the body, with the body's material, so it adds no draw calls and
 * no shaders. That copy is worn only inside the frame the tank view draws. All of it lies behind
 * the trunk, inside the arms. No bone, rifle or man is moved.
 * `D.FPKitBag.off = true` or ?kitbag=0 restores the plain pack. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SOURCE = 54495;
  const WEARS = 6;
  const WIDE = 0.172, HIGH = 1.445, LOW = 0.86; // the room behind the trunk that arms, head and legs leave free
  let off = false;
  try { off = new URLSearchParams(global.location.search).get('kitbag') === '0'; } catch (e) { off = false; }
  const never = off;
  let seed = 255;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** three.js draws on the shared random stream for its ids; keep those draws apart. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
  const mix = (a, b, k) => a + (b - a) * k;

  // ---------- shading ----------
  const CANVAS = 0, WOOL = 1, LEATHER = 2, TIN = 3, PAINT = 4, WOOD = 5, HIDE = 6, WEB = 7, FELT = 8, RUBBER = 9;
  const PLAIN = 0, FLAP = 1, ROLL = 2, COIL = 3, RIBS = 4, MESS = 5, CRADLE = 6, SACK = 7, TORN = 8, LACE = 9, COVER = 10, STRAP = 11, BAND = 12;

  const VPARS = '\nvarying vec4 vKB; varying vec3 vKC;';
  const VBODY = `
    vKB = vec4(0.0); vKC = vec3(0.0);
    if (region.z > 1.5) {
      vKB = vec4(region.z - 1.0, kit.x, uv);
      vKC = vec3(region.x, region.y, region.w);
      vR = vec4(0.0, 1.0, 0.0, 0.0);
      vKit = vec4(0.0, kit.y, kit.z, kit.w);
    } else if (region.z < -0.5) {
      vKB = vec4(region.z, 0.0, 0.0, 0.0);
      vR.z = 0.0;
    }`;
  const FPARS = `
    vec4 kbWear(float k) {
      // bleach, seat and knee dust, patches, grime
      if (k < 1.5) return vec4(0.15, 0.85, 0.0, 0.45);
      if (k < 2.5) return vec4(0.9, 0.2, 0.0, 0.1);
      if (k < 3.5) return vec4(0.35, 0.4, 1.0, 0.25);
      if (k < 4.5) return vec4(0.1, 0.3, 0.0, 0.8);
      if (k < 5.5) return vec4(0.75, 0.7, 0.6, 0.15);
      return vec4(0.5, 0.15, 0.8, 0.5);
    }`;

  // Before the equipment is laid on. `vKB.x` below zero is the wear of this man's uniform.
  const WEAR_A = `
    if (vKB.x < -0.5) {
      float kb = -vKB.x;
      vec4 kw = kbWear(kb);
      vec3 kn = texture2D(tWear, qw * 1.6 + kb * vec2(0.37, 0.21)).rgb;
      float cloth0 = (1.0 - gear) * (1.0 - boot) * (1.0 - skin) * (1.0 - band);
      float kl = gLum(o);
      float kbSun = clamp(smoothstep(0.1, 0.8, rn.y) + smoothstep(1.15, 1.4, y) * 0.6 + smoothstep(0.5, 0.8, kn.r) * 0.6, 0.0, 1.0);
      o = mix(o, vec3(kl) * vec3(1.22, 1.16, 1.05), kbSun * kw.x * 0.6 * cloth0);
      o *= 1.0 + (kn.g - 0.5) * 0.22 * cloth0;
      // Trousers from another issue.
      float kbLeg = (kb > 2.5 && kb < 3.5) || kb > 5.5 ? 1.0 : 0.0;
      o *= mix(vec3(1.0), kb > 5.5 ? vec3(1.08, 1.12, 1.2) : vec3(1.18, 1.1, 0.98), kbLeg * legs * (1.0 - puttee) * cloth0);
      float kbPut = kb > 1.5 && kb < 2.5 ? 1.15 : kb > 3.5 && kb < 4.5 ? 0.88 : 1.0;
      o *= mix(1.0, kbPut, puttee * cloth0);
      // Field repairs on the elbows, knees and seat.
      if (kw.z > 0.0) {
        float kbS = kb > 5.0 ? -1.0 : 1.0;
        float kbR = (kn.g - 0.5) * 0.02;
        float kbD1 = gBox(vec2((ax - 0.29) * 0.8, y - 1.135), vec2(0.0), vec2(0.04, 0.045)) + (x * kbS > 0.0 || kw.z > 0.7 ? 0.0 : 1.0);
        float kbD2 = gBox(vec2(ax - 0.12, y - 0.53), vec2(0.0), vec2(0.05, 0.06)) + (x * kbS < 0.0 && rn.z > 0.1 ? 0.0 : 1.0);
        float kbD3 = gBox(vec2(x + kbS * 0.07, y - 0.86), vec2(0.0), vec2(0.05, 0.04)) + (rn.z < -0.2 ? 0.0 : 1.0);
        float kbD = min(kbD1 + step(arm, 0.5), min(kbD2, kbD3) + step(0.5, arm)) + kbR;
        float kbP = gIn(kbD, e) * cloth0 * (1.0 - puttee);
        vec3 kbC = mix(uCloth, uLegs, 0.5) * (kb > 4.0 ? vec3(1.25, 1.18, 1.08) : vec3(0.78, 0.8, 0.82)) * shade;
        o = mix(o, kbC * (1.0 + grit), kbP * 0.9);
        o *= 1.0 - 0.3 * gIn(abs(kbD) - 0.003, e) * cloth0 * (1.0 - puttee) * near;
      }
      float kbG = smoothstep(0.5, 0.75, kn.r * 0.6 + kn.g * 0.45) * kw.y;
      float kbSeat = (1.0 - smoothstep(0.04, 0.14, abs(y - 0.88) + (kn.g - 0.5) * 0.1)) * smoothstep(0.0, 0.6, -rn.z);
      float kbElb = arm * (1.0 - smoothstep(0.03, 0.12, abs(y - 1.13) + (kn.g - 0.5) * 0.08));
      float kbFr = smoothstep(0.2, 0.8, rn.z) * (1.0 - smoothstep(0.05, 0.25, abs(y - 0.95))) * step(5.0, kb);
      float kbDust = clamp(max(max(kbSeat, kbElb), kbFr) * kw.y * 0.65 + kbG * 0.3, 0.0, 0.65);
      o = mix(o, vec3(0.28, 0.21, 0.14) * (1.0 + grit), kbDust * cloth0);
      float kbGr = smoothstep(0.5, 0.78, kn.g * 0.5 + kn.r * 0.55) * kw.w;
      kbGr = max(kbGr, (1.0 - smoothstep(0.02, 0.1, abs(y - 1.0) + (kn.g - 0.5) * 0.06)) * kw.w * 0.6);
      o *= 1.0 - 0.28 * kbGr * cloth0;
      o *= 1.0 - 0.02 * cloth0;
    }`;
  const KIT = `
    if (vKB.x > 0.5) {
      float kKind = floor(vKB.x - 0.5), kDet = floor(vKB.y + 0.5);
      vec2 kq = vKB.zw;
      float kPx = max(vLod * 0.0022, 5e-4);
      float kE = clamp(kPx * 0.8, 0.0015, 0.012);
      float kMid = 1.0 - smoothstep(0.006, 0.02, kPx);
      float kFine = (1.0 - smoothstep(0.002, 0.006, kPx)) * near;
      vec3 kw = texture2D(tWear, qw * 2.3 + kKind * 0.17).rgb;
      float kOut = smoothstep(0.2, 0.6, -rn.z);
      float kLeather = 0.0, kMetal = 0.0, kLine = 0.0, kBump = 0.0;
      vec3 kc = vKC * (0.72 + 0.2 * kw.r);
      vec3 kStrapC = mix(vec3(0.075, 0.045, 0.028), vec3(0.17, 0.15, 0.1), step(0.5, vKit.w) * (1.0 - uIssue.x));
      if (kDet > 0.5 && kDet < 1.5) {
        // Flap and two straps of a webbing pack.
        float fl = kq.y - 0.02 + 0.03 * smoothstep(0.05, 0.13, abs(kq.x));
        float flap = smoothstep(-kE, kE, fl) * kOut;
        kc *= 1.0 + 0.06 * flap;
        kLine = gIn(abs(fl) - 0.004, kE) * kOut;
        float st = gIn(abs(abs(kq.x) - 0.065) - 0.013, kE) * kOut * gIn(fl - 0.05, kE);
        kc = mix(kc, kStrapC * (0.9 + 0.2 * kw.g), st);
        kLeather = st * (1.0 - step(0.5, vKit.w) * (1.0 - uIssue.x));
        float bk = gBox(vec2(abs(kq.x) - 0.065, fl + 0.02), vec2(0.0), vec2(0.016, 0.012));
        kMetal = gIn(abs(bk) - 0.004, kE) * kOut * kMid;
      } else if (kDet > 1.5 && kDet < 2.5) {
        // Rolled blanket: the loose edge and its straps.
        kLine = gIn(abs(kq.y - 0.01) - 0.004, kE) * 0.6;
        kc *= 1.0 + 0.05 * smoothstep(-0.01, 0.04, kq.y) + 0.05 * sin(kq.x * 90.0 + kq.y * 40.0) * kMid;
        float st = gIn(abs(abs(kq.x) - vKit.w) - 0.013, kE);
        kc = mix(kc, vec3(0.07, 0.045, 0.028) * (0.9 + 0.2 * kw.g), st);
        kLeather = st;
        kMetal = gIn(abs(gBox(vec2(abs(kq.x) - vKit.w, kq.y + 0.015), vec2(0.0), vec2(0.015, 0.01))) - 0.004, kE) * kMid;
        if (kKind > 0.5 && kKind < 1.5) kc *= 1.0 - 0.18 * gIn(abs(abs(kq.x) - vKit.w - 0.04) - 0.006, kE) * step(0.5, fract(uLook.z * 5.0 + 0.3));
      } else if (kDet > 2.5 && kDet < 3.5) {
        // The coil at the end of a roll.
        float kr = length(kq);
        float ka = atan(kq.y, kq.x + 1e-5) / 6.2832;
        float kt = fract(kr / 0.016 + ka);
        float kf = (1.0 - smoothstep(0.003, 0.008, kPx)) ;
        kLine = (1.0 - smoothstep(0.0, 0.25, kt)) * kf * 0.8 + (1.0 - smoothstep(0.004, 0.01, kr));
        kc *= 0.92 + 0.12 * kt * kf;
      } else if (kDet > 3.5 && kDet < 4.5) {
        // Gas mask tin: pressed ribs, lid seam and latch.
        float kr = sin(kq.x * 6.2832 / 0.022);
        float kf = 1.0 - smoothstep(0.003, 0.008, kPx);
        float lid = smoothstep(0.07, 0.075, kq.x);
        kc *= 1.0 + kr * 0.08 * kf * (1.0 - lid);
        kBump = kr * kf * (1.0 - lid);
        kLine = gIn(abs(kq.x - 0.072) - 0.004, kE);
        float st = gIn(abs(kq.y - 0.0) - 0.012, kE) * gIn(abs(kq.x - 0.06) - 0.04, kE);
        kc = mix(kc, vec3(0.12, 0.11, 0.08), st);
        kMetal = gIn(gBox(vec2(kq.x - 0.07, kq.y), vec2(0.0), vec2(0.012, 0.014)) , kE) * kMid;
      } else if (kDet > 4.5 && kDet < 5.5) {
        // Mess tin lid, its rim and the strap across it.
        float kr = length(kq / vec2(0.085, 0.07));
        kLine = gIn(abs(kr - 0.86) - 0.025, kE * 12.0) * 0.35;
        float st = gIn(abs(kq.x) - 0.013, kE);
        kc = mix(kc, kStrapC, st);
        kLeather = st;
        kMetal = gIn(abs(gBox(vec2(kq.x, kq.y), vec2(0.0), vec2(0.015, 0.01))) - 0.004, kE) * kMid;
        kKind = mix(kKind, 2.0, st);
      } else if (kDet > 5.5 && kDet < 6.5) {
        // Canteen in its felt, held in a cradle.
        float st = max(gIn(abs(kq.y + 0.01) - 0.01, kE), gIn(abs(abs(kq.x) - 0.028) - 0.008, kE) * kOut);
        kc = mix(kc, kStrapC * (0.9 + 0.2 * kw.g), st);
        kLeather = st * (1.0 - step(0.5, vKit.w) * (1.0 - uIssue.x));
        kMetal = gIn(length(vec2(abs(kq.x) - 0.028, kq.y + 0.01)) - 0.007, kE) * kOut * kMid;
      } else if (kDet > 6.5 && kDet < 7.5) {
        // Haversack flap with two buttons.
        float fl = kq.y + 0.01 + 0.02 * smoothstep(0.04, 0.1, abs(kq.x));
        kc *= 1.0 + 0.08 * smoothstep(-kE, kE, fl) * kOut;
        kLine = gIn(abs(fl) - 0.004, kE) * kOut;
        float st = gIn(abs(abs(kq.x) - 0.045) - 0.009, kE) * gIn(abs(fl) - 0.035, kE) * kOut;
        kc = mix(kc, kStrapC, st);
        kLeather = st * uIssue.x;
        kMetal = gIn(length(vec2(abs(kq.x) - 0.045, fl + 0.02)) - 0.007, kE) * kOut * kMid;
      } else if (kDet > 7.5 && kDet < 8.5) {
        // Tornister: leather binding and buckled straps.
        float bd = max(abs(kq.x) - 0.105, abs(kq.y) - 0.105);
        float edge = smoothstep(-kE, kE, bd);
        float st = gIn(abs(abs(kq.x) - 0.07) - 0.012, kE) * gIn(kq.y + 0.04, kE) * kOut;
        float lk = max(max(edge, st), 1.0 - kOut);
        kc = mix(kc, vec3(0.08, 0.05, 0.03) * (0.9 + 0.25 * kw.g), lk);
        kKind = mix(kKind, 2.0, step(0.5, lk));
        kMetal = gIn(abs(gBox(vec2(abs(kq.x) - 0.07, kq.y + 0.08), vec2(0.0), vec2(0.015, 0.011))) - 0.004, kE) * kOut * kMid;
        kLine = gIn(abs(bd) - 0.003, kE) * 0.6;
      } else if (kDet > 8.5 && kDet < 9.5) {
        // Laced haversack of 1910.
        float st = gIn(abs(abs(kq.y) - 0.07) - 0.012, kE) * kOut;
        float lace = gIn(abs(kq.x) - 0.012, kE) * kOut;
        float fl = kq.y - 0.11;
        kLine = max(gIn(abs(fl) - 0.004, kE) * kOut, gIn(abs(kq.x) - 0.003, kE) * kOut * 0.7);
        kc *= 1.0 - 0.15 * lace * (0.5 + 0.5 * sin(kq.y * 250.0) * kFine);
        kc = mix(kc, kStrapC * 0.85, st);
        kMetal = gIn(abs(gBox(vec2(kq.x, abs(kq.y) - 0.07), vec2(0.0), vec2(0.012, 0.014))) - 0.004, kE) * kOut * kMid;
      } else if (kDet > 9.5 && kDet < 10.5) {
        float fl = kq.y - 0.03;
        kLine = gIn(abs(fl) - 0.004, kE) * kOut;
        float st = gIn(abs(kq.x) - 0.012, kE) * gIn(abs(fl) - 0.04, kE) * kOut;
        kc = mix(kc, kStrapC, st);
        kMetal = gIn(length(vec2(kq.x, fl + 0.025)) - 0.008, kE) * kOut * kMid;
      } else if (kDet > 11.5) {
        float st = gIn(abs(abs(kq.x) - vKit.w) - 0.012, kE);
        kc = mix(kc, vec3(0.07, 0.045, 0.028), st);
        kLeather = st;
      }

      float kWear = clamp(vKit.z, 0.0, 1.0);
      vec3 kg = vec3(0.0);
      float kF = 0.0;
      gB = vec3(0.0);
      #ifndef G_FAR
      {
        bool ks = abs(rn.x) > 0.65;
        vec2 q2 = ks ? vec2(z, y) : vec2(x, y + z * 0.35 * smoothstep(0.7, 0.9, abs(rn.y)));
        float kl = log2(max(kPx * 512.0, 1e-3));
        kg = textureLod(tGrain, q2 * 6.0, max(kl + 2.6, 0.0)).rgb - 0.5;
        vec3 kf = textureLod(tFold, q2 * 3.0 + off, max(kl + 1.6, 0.0)).rgb - 0.5;
        kF = kf.z * near;
        float soft = kKind < 1.5 || (kKind > 6.5 && kKind < 8.5) ? 1.0 : kKind > 8.5 ? 0.6 : 0.0;
        gB = (ks ? vec3(0.0, kf.y, kf.x) : vec3(kf.xy, 0.0)) * 0.8 * soft * kMid * near;
        if (kKind > 5.5 && kKind < 6.5) {
          float hair = textureLod(tGrain, vec2(q2.x * 14.0, q2.y * 3.0), max(kl + 3.0, 0.0)).b - 0.5;
          kc *= 1.0 + hair * 0.7 * kMid * near;
          gB = vec3(hair * 0.5, 0.0, 0.0) * kMid * near;
        }
      }
      #endif
      gB.y += kBump * 0.35;
      float kR = 0.9, kM = 0.0, kS = 0.35, kC = 1.0;
      if (kKind < 1.5 || (kKind > 6.5 && kKind < 8.5)) {
        kc *= 1.0 + kg.r * (0.3 + 0.3 * kFine) * near + kF * 0.3;
        kc = mix(kc, kc * 1.25 + 0.01, kWear * smoothstep(0.4, 0.8, kw.g) * 0.4);
        kc *= 1.0 - 0.12 * smoothstep(0.6, 0.85, kw.g);
        kR = 0.92;
      } else if (kKind < 2.5) {
        kLeather = 1.0; kC = 0.0;
      } else if (kKind < 3.5) {
        // Dull aluminium or tinned steel, sooted underneath.
        kc *= 1.0 + kg.g * 0.4 * near;
        kc = mix(kc, vec3(0.07, 0.065, 0.06), smoothstep(0.4, 0.85, kw.r) * 0.45);
        kR = 0.58 + 0.12 * kw.g; kM = 0.35; kS = 1.0; kC = 0.0;
      } else if (kKind < 4.5) {
        float chip = smoothstep(0.72, 0.85, kw.g * 0.8 + kWear * 0.25) * kMid;
        kc = mix(kc * (1.0 + kg.r * 0.3 * near), vec3(0.17, 0.16, 0.15), chip * 0.7);
        kR = 0.58 + 0.12 * kw.g; kM = chip * 0.4; kS = 0.9; kC = 0.0;
      } else if (kKind < 5.5) {
        kc = mix(kc, vec3(gLum(kc)), 0.35) * (1.0 + kg.b * 0.8 * near + 0.1 * (kw.g - 0.5));
        kR = 0.62; kS = 0.7; kC = 0.0;
      } else if (kKind < 6.5) {
        // Calfskin, mottled and rubbed.
        float mot = smoothstep(0.52, 0.64, kw.r * 0.7 + kw.g * 0.35);
        kc = mix(kc, vec3(0.16, 0.14, 0.11), mot * 0.3);
        kR = 0.85; kC = 0.8;
      } else {
        kc *= 1.0 + kg.g * 0.4 * near + kF * 0.3;
        kc = mix(kc, kc * 1.3, kWear * 0.4);
        kR = 0.68; kS = 0.7; kC = 0.3;
      }
      if (kLeather > 0.0) {
        kc = mix(kc, kc * (1.0 + kg.g * 0.7 * near) * (1.0 + kWear * 0.4), kLeather);
        kR = mix(kR, 0.55 + 0.12 * kw.g, kLeather); kS = mix(kS, 1.0, kLeather); kC *= 1.0 - kLeather; kM *= 1.0 - kLeather;
      }
      kc *= 1.0 - 0.4 * clamp(kLine, 0.0, 1.0);
      kc = mix(kc, uButton * (0.8 + 0.4 * kw.g), kMetal);
      float kDust = (smoothstep(0.3, 0.9, rn.y) * 0.15 + smoothstep(0.55, 0.9, kw.g) * 0.1) * (0.5 + uLook.x * 0.6);
      kc = mix(kc, vec3(0.28, 0.21, 0.14), kDust);
      diffuseColor.rgb = max(kc, 0.0);
      gCloth = kC * (1.0 - kMetal);
      gSkin = 0.0;
      gR = max(mix(mix(kR, 0.5, kMetal), 0.95, kDust), 0.62 - 0.2 * kMid);
      gM = max(kM, kMetal * 0.5) * (1.0 - kDust);
      gS = mix(kS, 1.0, kMetal);
      gO = clamp(vKit.y * (1.0 - 0.25 * clamp(kLine, 0.0, 1.0)), 0.25, 1.0);
      gLow = 0.4;
    }`;

  const A_WEAR = '    o = mix(o, uButton * (0.8 + 0.4 * w1.g), metal);';
  const A_KIT = '    gLow = 1.0 - smoothstep(0.2, 1.6, y);';
  const A_PACK = 'pack = gIn(packD, e) * trunk;';
  const A_HALO2 = 'halo = min(min(pouchD, bagD), min(packD, min(beltD, min(braceD, crossD))));';
  const A_PLAIN = 'diffuseColor.rgb = mix(o, earth, dirt);';
  const A_VB = 'vKit = kit; vLod';
  const A_VF = 'vAx = normalize(gSk[0]); vAy = normalize(gSk[1]);';
  const A_FP = 'vec3 gB = vec3(0.0);';
  const A_VP = 'attribute vec4 kit;';

  function shade(sh) {
    const f = sh.fragmentShader, v = sh.vertexShader;
    if (![A_WEAR, A_KIT, A_PACK, A_HALO2, A_FP, '#include <common>', 'float packD = max('].every((a) => f.includes(a)) || ![A_VB, A_VF, A_VP].every((a) => v.includes(a))) return false;
    const at = f.indexOf(A_FP);
    let g = f.slice(0, at + A_FP.length) + FPARS + f.slice(at + A_FP.length);
    g = g.replace('float packD = max(', 'float packD = (vKB.x < -0.5 ? 1.0 : 0.0) + max(');
    g = g.replace(A_WEAR, () => WEAR_A + '\n' + A_WEAR);
    g = g.replace(A_KIT, () => A_KIT + KIT);
    // The plain branch, should the tank view ever draw without its two shadow maps.
    if (g.includes(A_PLAIN)) g = g.replace(A_PLAIN, () => A_PLAIN + '\n#if !(defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2)\nif (vKB.x > 0.5) diffuseColor.rgb = vKC;\n#endif\n');
    g = g.replace('#include <common>', '#include <common>\nvarying vec4 vKB; varying vec3 vKC;');
    sh.fragmentShader = g;
    sh.vertexShader = v.replace(A_VP, () => VPARS + '\n' + A_VP).replace(A_VF, () => A_VF + VBODY);
    return true;
  }

  const nations = new WeakMap();
  function dressShader(m, id) {
    if (!m || nations.has(m)) return;
    const key = m.customProgramCacheKey && m.customProgramCacheKey();
    if (key !== 'ww1-soldier-kit' && key !== 'ww1-soldier-kit-far') return;
    const was = m.onBeforeCompile;
    m.onBeforeCompile = function (sh, r) {
      was.call(this, sh, r);
      try {
        if (!shade(sh)) drop(new Error('soldier shader anchors missing'));
      } catch (e) { drop(e); }
    };
    nations.set(m, id);
  }

  // ---------- the back ----------
  const C = 0.02, NX = 23, NY = 41, Y0 = 0.7;
  let backZ = null, backW = null, bones = null;
  const cellOf = (i, j) => j * NX + i;

  function readBack(g, names) {
    const P = g.attributes.position.array, K = g.attributes.kit.array, SI = g.attributes.skinIndex.array, SW = g.attributes.skinWeight.array;
    const I = g.index.array, n = P.length / 3;
    const isArm = names.map((b) => /Arm|Hand|Head|Neck/.test(b));
    bones = ['Hips', 'Spine', 'Chest'].map((b) => names.indexOf(b));
    if (bones.some((b) => b < 0)) throw new Error('soldier bones missing');
    backZ = new Float32Array(NX * NY).fill(9);
    const used = new Uint8Array(n);
    for (let t = 0; t < I.length; t++) used[I[t]] = 1;
    const sums = new Float32Array(NY * 4);
    for (let i = 0; i < n; i++) {
      if (!used[i] || K[i * 4] > 0.4) continue;
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const a = Math.round(x / C) + 11, b = Math.round((y - Y0) / C);
      if (a < 0 || b < 0 || a >= NX || b >= NY) continue;
      if (Math.abs(x) < 0.1 && z < -0.04) {
        for (let k = 0; k < 4; k++) {
          const bi = SI[i * 4 + k], w = SW[i * 4 + k], j = bones.indexOf(bi);
          if (j >= 0) sums[b * 4 + j] += w;
          else if (!isArm[bi]) sums[b * 4] += w;
          else if (names[bi] === 'Neck') sums[b * 4 + 2] += w;
        }
        sums[b * 4 + 3] += 1;
      }
    }
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      if (K[a * 4] > 0.4 || K[b * 4] > 0.4 || K[c * 4] > 0.4) continue;
      const ax = P[a * 3], ay = P[a * 3 + 1], bx = P[b * 3], by = P[b * 3 + 1], cx = P[c * 3], cy = P[c * 3 + 1];
      const az = P[a * 3 + 2], bz = P[b * 3 + 2], cz = P[c * 3 + 2];
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(det) < 1e-9) continue;
      const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) / C + 11)), i1 = Math.min(NX - 1, Math.floor(Math.max(ax, bx, cx) / C + 11));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - Y0) / C)), j1 = Math.min(NY - 1, Math.floor((Math.max(ay, by, cy) - Y0) / C));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = (i - 11) * C - ax, y = Y0 + j * C - ay;
        const u = (x * (cy - ay) - (cx - ax) * y) / det, v = ((bx - ax) * y - x * (by - ay)) / det;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const z = az + (bz - az) * u + (cz - az) * v, q = cellOf(i, j);
        if (z < backZ[q]) backZ[q] = z;
      }
    }
    for (let pass = 0; pass < 6; pass++) {
      const o = backZ.slice();
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
        if (backZ[cellOf(i, j)] < 9) continue;
        let s = 0, k = 0;
        for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const p = i + u, q = j + v;
          if (p < 0 || q < 0 || p >= NX || q >= NY || backZ[cellOf(p, q)] >= 9) continue;
          s += backZ[cellOf(p, q)]; k++;
        }
        if (k) o[cellOf(i, j)] = s / k;
      }
      backZ = o;
    }
    for (let i = 0; i < backZ.length; i++) if (backZ[i] >= 9) backZ[i] = -0.03;
    // Bridge over the loaf.
    const ja = Math.round((0.95 - Y0) / C), jb = Math.round((1.29 - Y0) / C);
    for (let i = 0; i < NX; i++) {
      const za = backZ[cellOf(i, ja)], zb = backZ[cellOf(i, jb)];
      for (let j = ja + 1; j < jb; j++) {
        const c = cellOf(i, j), l = mix(za, zb, (j - ja) / (jb - ja));
        if (Math.abs((i - 11) * C) < 0.17) backZ[c] = l;
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      const o = backZ.slice();
      for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
        const q = cellOf(i, j);
        o[q] = 0.4 * backZ[q] + 0.15 * (backZ[q - 1] + backZ[q + 1] + backZ[q - NX] + backZ[q + NX]);
      }
      backZ = o;
    }
    backW = new Float32Array(NY * 3);
    for (let j = 0; j < NY; j++) {
      const s = sums[j * 4] + sums[j * 4 + 1] + sums[j * 4 + 2];
      for (let k = 0; k < 3; k++) backW[j * 3 + k] = s > 0 ? sums[j * 4 + k] / s : j > 0 ? backW[(j - 1) * 3 + k] : k === 0 ? 1 : 0;
    }
    for (let pass = 0; pass < 3; pass++) {
      const o = backW.slice();
      for (let j = 1; j < NY - 1; j++) for (let k = 0; k < 3; k++) o[j * 3 + k] = (backW[(j - 1) * 3 + k] + 2 * backW[j * 3 + k] + backW[(j + 1) * 3 + k]) / 4;
      backW = o;
    }
  }
  function back(x, y) {
    const fx = Math.max(0, Math.min(NX - 1.001, x / C + 11)), fy = Math.max(0, Math.min(NY - 1.001, (y - Y0) / C));
    const i = fx | 0, j = fy | 0, u = fx - i, v = fy - j;
    return mix(mix(backZ[cellOf(i, j)], backZ[cellOf(i + 1, j)], u), mix(backZ[cellOf(i, j + 1)], backZ[cellOf(i + 1, j + 1)], u), v);
  }
  function weights(y) {
    const f = Math.max(0, Math.min(NY - 1.001, (y - Y0) / C)), j = f | 0, v = f - j;
    return [0, 1, 2].map((k) => mix(backW[j * 3 + k], backW[(j + 1) * 3 + k], v));
  }

  // ---------- shapes ----------
  let B = null, low = false, hex = null;
  const col = (h, k = 1) => { const c = hex.set(h); return [c.r * k, c.g * k, c.b * k]; };
  const sp = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

  function vert(p, n, uv, M, ao, wear) {
    B.p.push(p[0], p[1], p[2]); B.n.push(n[0], n[1], n[2]); B.uv.push(uv[0], uv[1]);
    B.reg.push(M.c[0], M.c[1], 2 + M.k, M.c[2]);
    B.kit.push(M.d || 0, ao, wear, M.w || 0);
    const w = weights(M.y === undefined ? p[1] : mix(M.y, p[1], M.bend === undefined ? 0.3 : M.bend));
    B.si.push(bones[0], bones[1], bones[2], 0);
    B.sw.push(w[0], w[1], w[2], 0);
    return B.p.length / 3 - 1;
  }
  /** A closed grid of points, wound to face outward from `inside`. */
  function grid(rows, cols, at, M, inside, wrap) {
    const P = [], U = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const r = at(j, i); P.push(r); U.push(r.uv); }
    const N = P.map(() => [0, 0, 0]), T = [];
    const W = wrap ? cols : cols - 1;
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < W; i++) {
      const a = j * cols + i, b = j * cols + ((i + 1) % cols), c = a + cols, d = b + cols;
      T.push(a, b, c, b, d, c);
    }
    let vol = 0;
    for (let t = 0; t < T.length; t += 3) {
      const a = P[T[t]].p, b = P[T[t + 1]].p, c = P[T[t + 2]].p;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const o = inside(T[t], a);
      vol += nx * (a[0] - o[0]) + ny * (a[1] - o[1]) + nz * (a[2] - o[2]);
      for (let k = 0; k < 3; k++) { const q = N[T[t + k]]; q[0] += nx; q[1] += ny; q[2] += nz; }
    }
    const s = vol < 0 ? -1 : 1, base = B.p.length / 3;
    // Weld the poles and seams for smooth light.
    const weld = new Map();
    P.forEach((r, i) => {
      const k = Math.round(r.p[0] * 2000) + ',' + Math.round(r.p[1] * 2000) + ',' + Math.round(r.p[2] * 2000);
      const w = weld.get(k);
      if (w) { w[0] += N[i][0]; w[1] += N[i][1]; w[2] += N[i][2]; } else weld.set(k, N[i].slice());
      r.k = k;
    });
    P.forEach((r, i) => {
      const w = weld.get(r.k), l = Math.hypot(w[0], w[1], w[2]) || 1;
      const n = [(s * w[0]) / l, (s * w[1]) / l, (s * w[2]) / l];
      const gap = back(r.p[0], r.p[1]) - r.p[2];
      const ao = clamp(0.55 + 0.45 * sm(gap / 0.08) + 0.06 * n[1]) * (r.ao || 1);
      vert(r.p, n, U[i], r.M || M, ao, r.wear || 0.2);
    });
    for (let t = 0; t < T.length; t += 3) {
      const a = P[T[t]].p, b = P[T[t + 1]].p, c = P[T[t + 2]].p;
      const same = (u, v) => Math.abs(u[0] - v[0]) + Math.abs(u[1] - v[1]) + Math.abs(u[2] - v[2]) < 1e-6;
      if (same(a, b) || same(b, c) || same(a, c)) continue;
      if (s > 0) B.idx.push(base + T[t], base + T[t + 1], base + T[t + 2]);
      else B.idx.push(base + T[t], base + T[t + 2], base + T[t + 1]);
    }
  }

  /** A soft rounded bag. Its inner face lies on the back, or on `on`. */
  function bag(x, y, w, h, d, M, o = {}) {
    const e1 = o.e1 || 0.45, e2 = o.e2 || 0.45, rows = low ? 6 : 11, cols = low ? 10 : 16;
    const sag = o.sag === undefined ? 0.06 : o.sag, lump = o.lump === undefined ? 0.04 : o.lump, ph = o.ph || 1;
    const rot = o.rot || 0, cr = Math.cos(rot), sr = Math.sin(rot);
    const on = o.on;
    const inner = (px, py) => (on === undefined ? back(px, py) + 0.02 : typeof on === 'function' ? on(px, py) : on);
    const mat = Object.assign({ y }, M);
    grid(rows, cols, (j, i) => {
      const v = -Math.PI / 2 + (Math.PI * j) / (rows - 1), u = (Math.PI * 2 * i) / cols + Math.PI / 2;
      const cv = sp(Math.cos(v), e1), sy = sp(Math.sin(v), e1), cx = sp(Math.cos(u), e2), cz = sp(Math.sin(u), e2);
      let lx = w * 0.5 * cv * cx * (1 - sag * sy) * (1 + (o.taper || 0) * sy);
      const ly = h * 0.5 * sy;
      const bumps = 1 + lump * (Math.sin(lx * 38 + ph) * Math.sin(ly * 29 + ph * 2) + 0.5 * Math.sin(ly * 61 + lx * 20));
      lx *= 1 + lump * 0.4 * Math.sin(ly * 40 + ph);
      const px = x + lx * cr - ly * sr, py = y + lx * sr + ly * cr;
      const k = (0.5 - 0.5 * cv * cz) * d * bumps * (1 - sag * 0.6 * sy);
      // The inner face is flattened against the back.
      const pz = inner(px, py) - (cz > 0 ? k * 0.8 : k);
      const wear = clamp(Math.abs(cx * cz) * 1.5 * cv + Math.abs(sy) * 0.4);
      return { p: [px, py, pz], uv: [lx, ly], wear, ao: 0.97 + 0.03 * sy };
    }, mat, () => [x, y, inner(x, y) - d * 0.5], true);
    return (px, py) => {
      const dx = px - x, dy = py - y, lx = dx * cr + dy * sr, ly = -dx * sr + dy * cr;
      const sy = Math.min(1, Math.abs(ly) / (h * 0.5)), cv = Math.pow(Math.max(0, 1 - Math.pow(sy, 2 / e1)), e1 / 2);
      const sx = Math.min(1, Math.abs(lx) / Math.max(1e-3, w * 0.5 * cv));
      const cz = Math.pow(Math.max(0, 1 - Math.pow(sx, 2 / e2)), e2 / 2);
      return inner(px, py) - (0.5 + 0.5 * cv * cz) * d;
    };
  }

  /** A roll along a path in the plane of the back. */
  function roll(path, r, M, o = {}) {
    const cols = low ? 8 : 12, flat = o.flat || 0.92, strap = o.strap === undefined ? 0.08 : o.strap;
    const L = [0];
    for (let i = 1; i < path.length; i++) L.push(L[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const len = L[L.length - 1];
    const point = (s) => {
      let i = 1;
      while (i < L.length - 1 && L[i] < s) i++;
      const t = clamp((s - L[i - 1]) / (L[i] - L[i - 1] || 1)), a = path[i - 1], b = path[i];
      const l = L[i] - L[i - 1] || 1;
      const dir = (k) => {
        const p = path[Math.max(0, k - 1)], q = path[Math.min(path.length - 1, k + 1)], m = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        return [(q[0] - p[0]) / m, (q[1] - p[1]) / m];
      };
      const d0 = dir(i - 1), d1 = dir(i), tx = mix(d0[0], d1[0], t), ty = mix(d0[1], d1[1], t), m = Math.hypot(tx, ty) || 1;
      return [mix(a[0], b[0], t), mix(a[1], b[1], t), tx / m, ty / m];
    };
    const n = low ? Math.max(4, path.length) : Math.max(9, path.length * 2);
    const ss = [];
    for (let j = 0; j < n; j++) ss.push((len * j) / (n - 1));
    if (!low) for (const s of [-strap, strap, 0.012 - len / 2, len / 2 - 0.012]) if (Math.abs(s) < len / 2) ss.push(s + len / 2);
    ss.sort((a, b) => a - b);
    const S = ss.filter((s, i) => i === 0 || s - ss[i - 1] > 0.004);
    if (S[S.length - 1] < len) S[S.length - 1] = len;
    const mat = Object.assign({ d: ROLL, w: strap, y: path[0][1], bend: 0.8 }, M);
    const coil = { c: mat.c, k: mat.k, d: COIL, y: mat.y, bend: 0.8 };
    const cen = S.map((s) => {
      const [x, y, tx, ty] = point(s);
      const z = (o.on === undefined ? back(x, y) + 0.015 : o.on) - r * flat;
      return [x, y, z, tx, ty];
    });
    const rows = S.length + 6;
    const qOf = (j) => Math.max(0, Math.min(S.length - 1, j - 3));
    grid(rows, cols + 1, (j, i) => {
      const q = qOf(j), c = cen[q], s = S[q] - len / 2, e = Math.min(j, rows - 1 - j);
      const end = e === 0 ? 0 : e === 1 ? 0.55 : 1;
      const pinch = 1 - 0.1 * Math.exp(-Math.pow((Math.abs(s) - strap) / 0.014, 2));
      const lip = q === 0 || q === S.length - 1 ? 0.82 : 1;
      const rr = r * end * pinch * lip * (1 + 0.03 * Math.sin(s * 40 + (o.ph || 0)));
      const a = (Math.PI * 2 * i) / cols + Math.PI / 2;
      const ca = Math.cos(a) * rr, sa = Math.sin(a) * rr * flat;
      const out = j < 2 ? -0.012 * (1 - end) : j > rows - 3 ? 0.012 * (1 - end) : 0;
      const p = [c[0] - c[4] * ca + c[3] * out, c[1] + c[3] * ca + c[4] * out, c[2] + sa];
      const cap = e < 3;
      return { p, uv: cap ? [ca, sa] : [s, ((Math.PI * 2 * i) / cols - Math.PI) * r], M: cap ? coil : mat, wear: 0.3, ao: 0.98 };
    }, mat, (t) => { const j = (t / (cols + 1)) | 0, c = cen[qOf(j)], k = j < 3 ? 0.05 : j > rows - 4 ? -0.05 : 0; return [c[0] + c[3] * k, c[1] + c[4] * k, c[2]]; }, false);
  }

  /** A tube from a to b: handles, tins and scabbards. */
  function tube(a, b, prof, M, o = {}) {
    const cols = o.cols || (low ? 6 : 10);
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz) || 1;
    const t = [dx / l, dy / l, dz / l];
    let ux = -t[1], uy = t[0], uz = 0, m = Math.hypot(ux, uy);
    if (m < 1e-3) { ux = 1; uy = 0; m = 1; }
    ux /= m; uy /= m;
    const vx = t[1] * uz - t[2] * uy, vy = t[2] * ux - t[0] * uz, vz = t[0] * uy - t[1] * ux;
    const mat = Object.assign({ y: (a[1] + b[1]) / 2 }, M), flat = o.flat || 1;
    const P = [[0, 0], ...prof, [1, 0]];
    grid(P.length, cols + 1, (j, i) => {
      const [s, r] = P[j], an = (Math.PI * 2 * i) / cols + (vz > 0 ? 1 : -1) * Math.PI / 2, ca = Math.cos(an) * r, sa = Math.sin(an) * r * flat;
      const p = [a[0] + dx * s + ux * ca + vx * sa, a[1] + dy * s + uy * ca + vy * sa, a[2] + dz * s + uz * ca + vz * sa];
      return { p, uv: [(s - 0.5) * l, ((Math.PI * 2 * i) / cols - Math.PI) * r], wear: s < 0.1 || s > 0.9 ? 0.8 : 0.3 };
    }, mat, (k) => { const s = clamp(P[(k / (cols + 1)) | 0][0]) * 0.9 + 0.05; return [a[0] + dx * s, a[1] + dy * s, a[2] + dz * s]; }, false);
  }

  /** Shoulder braces from the top of the pack over the shoulders. */
  function braces(x, y, z, M) {
    for (const s of [-1, 1]) {
      const pts = [];
      const n = low ? 3 : 6;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1), py = mix(y - 0.02, 1.445, t), px = s * mix(x, 0.125, t);
        const pz = mix(z + 0.01, back(px, py) - 0.004, sm(t * 3));
        pts.push([px, py, Math.min(pz, back(px, py) - 0.004)]);
      }
      const mat = Object.assign({ d: PLAIN, y: 1.35, bend: 1 }, M);
      grid(n, 4, (j, i) => {
        const p = pts[j], q = j === n - 1 ? 0.6 : 1, ox = [-0.015, 0.015, 0.015, -0.015][i] * q, oz = [-0.005, -0.005, 0.012, 0.012][i] * q + (j === n - 1 ? 0.01 : 0);
        return { p: [p[0] + ox, p[1], p[2] + oz], uv: [ox, p[1]], wear: 0.3 };
      }, mat, (k) => [pts[(k / 4) | 0][0], pts[(k / 4) | 0][1], pts[(k / 4) | 0][2] + 0.003], true);
    }
  }

  // ---------- items ----------
  const M = (c, k, d, w) => ({ c, k, d, w });
  const items = {
    pack(x, y, w, h, d, c, k, det, o = {}) {
      braces(Math.min(0.1, w * 0.36), y + h / 2 - 0.01, back(0, y + h / 2) - 0.03, M((o.brace || c).map((v) => v * 0.85), o.braceK === undefined ? WEB : o.braceK, 0));
      return bag(x, y, w, h, d, M(c, k, det, det === BAND ? w * 0.28 : 1), o);
    },
    roll(x, y, len, r, c, k, o = {}) {
      const tilt = o.tilt || 0, sag = o.sag || 0.008;
      y = Math.min(y, 1.4 - r - Math.abs(tilt));
      len = Math.min(len, 0.31);
      const path = [];
      for (let i = 0; i <= 4; i++) { const t = i / 2 - 1; path.push([x + (t * len) / 2, y + t * tilt - sag * t * t, 0]); }
      roll(path, r, M(c, k), Object.assign({ strap: len * 0.27 }, o));
    },
    horseshoe(x, y, w, h, r, c, k) {
      y -= 0.025; w = Math.min(w, 0.162 - r); h -= 0.03;
      const path = [[x - w * 0.88, y - h], [x - w * 0.92, y - h * 0.5], [x - w * 0.95, y + 0.01], [x - w * 0.65, y + 0.05], [x, y + 0.06], [x + w * 0.65, y + 0.05], [x + w * 0.95, y + 0.01], [x + w * 0.92, y - h * 0.5], [x + w * 0.88, y - h]];
      roll(path, r, M(c, k), { strap: 0.09 });
    },
    mess(x, y, on, c, k, o = {}) {
      const w = o.w || 0.17, h = o.h || 0.12;
      bag(x, y, w, h, o.d || 0.05, M(c, k, MESS, 1), { on: typeof on === 'function' ? (a, b) => on(a, b) + 0.012 : on, e1: o.e1 || 0.6, e2: o.e2 || 0.55, sag: 0, lump: 0.01, rot: o.rot || 0 });
    },
    canteen(x, y, c, o = {}) {
      const w = o.w || 0.12, h = o.h || 0.15;
      bag(x, y, w, h, 0.065, M(c, FELT, CRADLE, 1), { e1: 0.85, e2: 0.8, sag: 0.05, lump: 0.01, taper: -0.08, on: o.on });
      const z = (o.on === undefined ? back(x, y + h / 2) + 0.02 : o.on) - 0.032;
      tube([x, y + h / 2 - 0.01, z], [x, y + h / 2 + 0.025, z], [[0, 0.016], [0.6, 0.015], [0.7, 0.02], [1, 0.018]], M(col('#77746c'), TIN, 0), { cols: 6 });
    },
    haversack(x, y, c, o = {}) {
      bag(x, y, o.w || 0.17, o.h || 0.15, 0.07, M(c, CANVAS, SACK, 1), { e1: 0.5, e2: 0.55, sag: 0.08, lump: 0.06, rot: o.rot || 0, on: o.on });
    },
    gas(x, y, c, tilt = 0) {
      const l = 0.2, r = 0.048, dx = Math.sin(tilt) * l * 0.5, dy = Math.cos(tilt) * l * 0.5;
      const z0 = back(x - dx, y - dy) - r + 0.012, z1 = back(x + dx, y + dy) - r + 0.012;
      tube([x - dx, y - dy, z0], [x + dx, y + dy, z1], [[0, r * 0.92], [0.03, r], [0.84, r], [0.85, r * 1.08], [0.98, r * 1.08], [1, r * 0.95]], M(c, PAINT, RIBS), { cols: low ? 7 : 12 });
    },
    gasBag(x, y, c, o = {}) {
      bag(x, y, 0.13, 0.16, 0.075, M(c, CANVAS, SACK, 1), { e1: 0.5, e2: 0.55, sag: 0.05, lump: 0.03, rot: o.rot || 0, on: o.on });
    },
    /** American T-handle shovel in its cover, on the back of the haversack. */
    shovel(x, y, on, c) {
      const z = on(x, y) + 0.006;
      tube([x, y - 0.04, z - 0.012], [x, y - 0.24, on(x, y - 0.24) - 0.006], [[0, 0.015], [1, 0.014]], M(col('#5f4a36'), WOOD, 0), { cols: 6 });
      tube([x - 0.05, y - 0.245, on(x, y - 0.24) - 0.008], [x + 0.05, y - 0.245, on(x, y - 0.24) - 0.008], [[0, 0.012], [0.1, 0.016], [0.9, 0.016], [1, 0.012]], M(col('#56422f'), WOOD, 0), { cols: 6 });
      bag(x, y + 0.02, 0.15, 0.16, 0.035, M(c, CANVAS, COVER, 1), { on: (a, b) => on(a, b) + 0.012, e1: 0.6, e2: 0.6, sag: 0, taper: 0.15, lump: 0.01 });
    },
    /** British entrenching tool head in its cover, and the helve beside it. */
    helve(x, y, on, c) {
      const z = (a, b) => on(a, b) + 0.012;
      tube([x - 0.08, y - 0.2, on(x - 0.08, y - 0.2) - 0.004], [x - 0.08, y + 0.1, on(x - 0.08, y + 0.1) - 0.004], [[0, 0.013], [0.5, 0.015], [1, 0.016]], M(col('#66513b'), WOOD, 0), { cols: 6 });
      bag(x + 0.02, y, 0.15, 0.08, 0.04, M(c, CANVAS, COVER, 1), { on: z, e1: 0.55, e2: 0.55, sag: 0, lump: 0.01, rot: 0.12 });
    },
    /** German spade in its leather frame. */
    spade(x, y, on, tilt = 0) {
      const z = typeof on === 'function' ? (a, b) => on(a, b) + 0.012 : (a, b) => back(a, b) + 0.015;
      const dx = Math.sin(tilt), dy = Math.cos(tilt);
      tube([x, y, z(x, y) - 0.012], [x - dx * 0.2, y - dy * 0.2, z(x - dx * 0.2, y - dy * 0.2) - 0.012], [[0, 0.015], [0.9, 0.014], [1, 0.017]], M(col('#5f4b37'), WOOD, 0), { cols: 6 });
      bag(x + dx * 0.03, y + dy * 0.03, 0.13, 0.15, 0.035, M(col('#4a3426'), LEATHER, COVER, 0), { on: z, e1: 0.4, e2: 0.5, sag: 0, lump: 0.01, rot: -tilt });
      bag(x + dx * 0.03, y + dy * 0.03, 0.09, 0.1, 0.041, M(col('#4c4d4a'), PAINT, 0), { on: z, e1: 0.4, e2: 0.5, sag: 0, lump: 0.01, rot: -tilt });
    },
    scabbard(x, y, c, tilt = 0) {
      const z = back(x, y) - 0.01, dx = Math.sin(tilt), dy = Math.cos(tilt);
      tube([x, y, z], [x - dx * 0.25, y - dy * 0.25, z], [[0, 0.018], [0.9, 0.014], [1, 0.01]], M(c, LEATHER, 0), { cols: 6, flat: 0.6 });
      tube([x - dx * 0.01, y - dy * 0.01, z], [x + dx * 0.08, y + dy * 0.08, z], [[0, 0.014], [0.2, 0.013], [1, 0.015]], M(col('#56422f'), WOOD, 0), { cols: 6, flat: 0.8 });
    },
    /** Sandbag or grenade bag of canvas. */
    sack(x, y, c, o = {}) {
      bag(x, y, o.w || 0.14, o.h || 0.17, 0.08, M(c, CANVAS, PLAIN), { e1: 0.75, e2: 0.75, sag: 0.15, lump: 0.1, taper: -0.15, rot: o.rot || 0, on: o.on });
      const z = (o.on === undefined ? back(x, y) + 0.02 : o.on) - 0.04;
      tube([x, y + (o.h || 0.17) * 0.38, z], [x, y + (o.h || 0.17) * 0.55, z], [[0, 0.03], [0.3, 0.02], [1, 0.035]], M(c, CANVAS, 0), { cols: 6 });
    },
    /** Stick grenade tucked behind the belt. */
    stick(x, y, tilt) {
      const z = back(x, y) - 0.02, dx = Math.sin(tilt), dy = Math.cos(tilt);
      tube([x - dx * 0.12, y - dy * 0.12, z], [x + dx * 0.06, y + dy * 0.06, z], [[0, 0.016], [0.5, 0.014], [1, 0.014]], M(col('#5f4b37'), WOOD, 0), { cols: 6 });
      tube([x + dx * 0.05, y + dy * 0.05, z - 0.005], [x + dx * 0.12, y + dy * 0.12, z - 0.005], [[0, 0.03], [1, 0.03]], M(col('#55584f'), PAINT, 0), { cols: 8 });
    },
  };

  // ---------- issues ----------
  const I = {};
  let made = null;
  const PART = { pack: 'pack', roll: 'bedroll', horseshoe: 'bedroll', mess: 'mess', canteen: 'canteen', haversack: 'haversack', gas: 'gas', gasBag: 'gas', shovel: 'tool', helve: 'tool', spade: 'tool', scabbard: 'bayonet', sack: 'haversack', stick: 'grenade' };
  for (const k in items) I[k] = (...a) => { if (made && !made.includes(PART[k])) made.push(PART[k]); return items[k](...a); };
  const KITS = {
    usa: [
      { name: 'M1910 haversack, long roll, T-handle shovel, canteen', parts: [], make() {
        const c = col('#6f684c'), w = col('#7d7458');
        made.push('bedroll');
        roll([[0, 0.88], [0, 1.0], [0, 1.1]], 0.065, M(col('#85785c'), CANVAS), { strap: 0.04 });
        const f = I.pack(0, 1.22, 0.25, 0.3, 0.13, c, CANVAS, LACE, { e1: 0.4, brace: w, sag: 0.02 });
        I.shovel(0, 1.25, f, col('#7a7154'));
        I.canteen(-0.115, 0.97, col('#6b6448'));
      } },
      { name: 'M1910 haversack, blanket roll, mess tin, gas bag, canteen', parts: [], make() {
        const c = col('#7a7254'), w = col('#847a5c');
        const f = I.pack(0, 1.17, 0.27, 0.27, 0.13, c, CANVAS, LACE, { e1: 0.4, brace: w, sag: 0.03 });
        I.roll(0, 1.35, 0.33, 0.06, col('#544b38'), WOOL, { tilt: 0.008 });
        I.mess(0.01, 1.17, f, col('#76746b'), TIN);
        I.gasBag(0.09, 0.97, col('#6a6448'), { rot: 0.06 });
        I.canteen(-0.1, 0.96, col('#756c4e'));
      } },
      { name: 'fighting pack, mess tin, haversack, canteen', parts: [], make() {
        const c = col('#655f45'), w = col('#7d7458');
        const f = I.pack(0, 1.24, 0.24, 0.22, 0.11, c, CANVAS, FLAP, { e1: 0.45, brace: w, sag: 0.05, ph: 2 });
        I.mess(-0.01, 1.23, f, col('#76746b'), TIN, { rot: 0.1 });
        I.haversack(-0.07, 1.0, col('#8a8060'), { rot: -0.05 });
        I.canteen(0.1, 0.99, col('#7b7253'));
      } },
      { name: 'horseshoe roll, haversack, shovel, canteen, mess tin', parts: [], make() {
        const c = col('#857a5b'), w = col('#7d7458');
        const f = I.pack(0, 1.2, 0.22, 0.25, 0.11, c, CANVAS, LACE, { e1: 0.45, brace: w, ph: 3 });
        I.horseshoe(0, 1.32, 0.128, 0.22, 0.045, col('#50483a'), WOOL);
        I.shovel(0, 1.22, f, col('#6d6549'));
        I.canteen(0.09, 0.98, col('#6f684a'));
        I.mess(-0.07, 0.98, back(-0.07, 0.98) + 0.015, col('#76746b'), TIN, { w: 0.14, h: 0.12 });
      } },
      { name: 'M1910 haversack, shelter roll, mess tin, gas bag', parts: [], make() {
        const c = col('#70694d'), w = col('#7d7458');
        const f = I.pack(0, 1.25, 0.26, 0.24, 0.12, c, CANVAS, FLAP, { e1: 0.42, brace: w, ph: 4 });
        I.roll(0, 1.07, 0.29, 0.058, col('#8a7e62'), CANVAS, { tilt: -0.01, ph: 2 });
        I.mess(0.03, 1.25, f, col('#76746b'), TIN);
        I.gasBag(-0.09, 0.95, col('#625c43'), { rot: -0.08 });
      } },
      { name: 'ammunition sack, shelter roll, shovel, two canteens', parts: [], make() {
        const c = col('#7c7356'), w = col('#7d7458');
        const f = I.pack(0, 1.2, 0.23, 0.22, 0.12, c, CANVAS, SACK, { e1: 0.6, brace: w, sag: 0.1, ph: 5 });
        I.roll(0, 1.34, 0.32, 0.055, col('#8a7e62'), CANVAS, { tilt: 0.015, ph: 3 });
        I.shovel(-0.02, 1.2, f, col('#625c44'));
        I.canteen(0.1, 0.99, col('#6a6347'));
        I.canteen(-0.1, 0.99, col('#827858'));
      } },
    ],
    ger: [
      { name: 'calfskin Tornister, horseshoe roll, mess tin, gas tin, canteen', parts: [], make() {
        const l = col('#4a3426');
        const f = I.pack(0, 1.2, 0.24, 0.25, 0.12, col('#56422f'), HIDE, TORN, { e1: 0.3, e2: 0.35, brace: l, braceK: LEATHER, sag: 0, lump: 0.01 });
        I.horseshoe(0, 1.33, 0.135, 0.24, 0.042, col('#5c5f55'), WOOL);
        I.mess(0, 1.22, f, col('#55584f'), PAINT, { e1: 0.5, e2: 0.5, w: 0.15, h: 0.13 });
        I.gas(0.07, 0.98, col('#66695e'), 0.4);
        I.canteen(-0.1, 0.98, col('#6b6250'));
      } },
      { name: 'assault pack, greatcoat roll, spade, bread bag, gas tin', parts: [], make() {
        const l = col('#4a3426');
        const f = I.pack(0, 1.25, 0.22, 0.16, 0.1, col('#8a7d5e'), CANVAS, BAND, { e1: 0.6, brace: l, braceK: LEATHER, sag: 0.02, lump: 0.06 });
        I.spade(0.02, 1.23, f, 0.2);
        I.roll(0, 1.36, 0.32, 0.05, col('#5f6258'), WOOL, { tilt: 0.012 });
        I.haversack(-0.08, 1.01, col('#8a7e60'), { rot: 0.05, w: 0.16 });
        I.gas(0.1, 0.99, col('#5f6258'), 0.15);
      } },
      { name: 'canvas Tornister, shelter roll, spade, bread bag, canteen', parts: [], make() {
        const l = col('#4a3426');
        const f = I.pack(0, 1.2, 0.27, 0.27, 0.12, col('#6b6a58'), CANVAS, FLAP, { e1: 0.32, e2: 0.35, brace: l, braceK: LEATHER, sag: 0.01, lump: 0.02 });
        I.roll(0, 1.375, 0.32, 0.052, col('#82765a'), CANVAS, { tilt: -0.01 });
        I.spade(0.02, 1.22, f, 0.1);
        I.haversack(-0.08, 0.98, col('#7d7256'), { w: 0.15, h: 0.13 });
        I.canteen(0.1, 0.98, col('#6b6250'));
      } },
      { name: 'greatcoat horseshoe, mess tin, gas tin, stick grenades', parts: [], make() {
        const l = col('#4a3426');
        braces(0.1, 1.3, back(0, 1.3) - 0.02, M(l, LEATHER, 0));
        I.horseshoe(0, 1.32, 0.12, 0.26, 0.055, col('#62655a'), WOOL);
        I.mess(0, 1.22, back(0, 1.22) + 0.01, col('#76746b'), TIN, { e1: 0.5, e2: 0.5, w: 0.15, h: 0.13 });
        I.gas(-0.06, 1.0, col('#66695e'), 1.4);
        I.stick(0.11, 1.0, -0.1);
        I.stick(0.14, 1.04, 0.05);
      } },
      { name: 'calfskin Tornister, mess tin, gas tin, spade, bread bag', parts: [], make() {
        const l = col('#4a3426');
        const f = I.pack(0, 1.23, 0.27, 0.28, 0.13, col('#5f4a36'), HIDE, TORN, { e1: 0.3, e2: 0.35, brace: l, braceK: LEATHER, sag: 0, lump: 0.01 });
        I.mess(0, 1.27, f, col('#76746b'), TIN, { e1: 0.5, e2: 0.5, w: 0.16, h: 0.13 });
        I.gas(-0.06, 1.02, col('#5d6157'), 1.5);
        I.spade(0.1, 1.05, undefined, 0.05);
        I.haversack(-0.08, 0.92, col('#8c8062'), { w: 0.14, h: 0.09 });
      } },
      { name: 'sandbag, greatcoat roll, spade, gas tin, bread bag', parts: [], make() {
        const l = col('#4a3426');
        const f = I.pack(0, 1.2, 0.22, 0.24, 0.11, col('#8a7e62'), CANVAS, BAND, { e1: 0.7, e2: 0.7, brace: l, braceK: LEATHER, sag: 0.12, lump: 0.08, taper: -0.1 });
        I.roll(0, 1.36, 0.33, 0.055, col('#55584e'), WOOL, { tilt: 0.015, ph: 1 });
        I.spade(0, 1.21, f, -0.15);
        I.gas(-0.1, 0.99, col('#6a6c61'), -0.15);
        I.haversack(0.07, 0.98, col('#7f7559'), { w: 0.15, h: 0.14 });
      } },
    ],
    uk: [
      { name: '1908 large pack, groundsheet roll, mess tin, canteen, haversack', parts: [], make() {
        const c = col('#8a8062'), w = col('#948b6e');
        const f = I.pack(0, 1.2, 0.27, 0.27, 0.13, c, CANVAS, FLAP, { e1: 0.35, e2: 0.4, brace: w, sag: 0.03 });
        I.roll(0, 1.375, 0.33, 0.052, col('#4f4c3a'), RUBBER, { tilt: 0.005 });
        I.mess(0, 1.18, f, col('#76746b'), TIN, { e1: 0.55, e2: 0.55, w: 0.16, h: 0.11 });
        I.canteen(-0.1, 0.98, col('#7d7256'));
        I.haversack(0.07, 0.98, col('#7a7055'), { w: 0.15, h: 0.12 });
      } },
      { name: '1908 small pack, entrenching tool, haversack, canteen', parts: [], make() {
        const c = col('#7d7458'), w = col('#8c8468');
        const f = I.pack(0, 1.25, 0.24, 0.21, 0.11, c, CANVAS, FLAP, { e1: 0.4, brace: w, sag: 0.06, ph: 2 });
        I.helve(0, 1.22, f, col('#8f8566'));
        I.haversack(0.07, 1.01, col('#94896a'), { rot: 0.05, w: 0.17, h: 0.15 });
        I.canteen(-0.1, 1.0, col('#6f664c'));
      } },
      { name: 'battle order, mess tin, blanket roll, gas bag, canteen', parts: [], make() {
        const c = col('#91876a'), w = col('#8c8468');
        const f = I.pack(0, 1.24, 0.23, 0.19, 0.1, c, CANVAS, FLAP, { e1: 0.42, brace: w, ph: 3 });
        I.mess(0.01, 1.23, f, col('#76746b'), TIN, { e1: 0.55, e2: 0.55, w: 0.16, h: 0.11, rot: -0.06 });
        I.roll(0, 1.09, 0.28, 0.055, col('#5e4f3a'), WOOL, { tilt: -0.012 });
        I.gasBag(0.09, 0.98, col('#80765a'), { rot: 0.05 });
        I.canteen(-0.09, 0.98, col('#857a5c'));
      } },
      { name: '1908 large pack, entrenching tool, groundsheet roll, canteen, mess tin', parts: [], make() {
        const c = col('#766c52'), w = col('#8c8468');
        const f = I.pack(0, 1.22, 0.27, 0.29, 0.13, c, CANVAS, FLAP, { e1: 0.35, e2: 0.4, brace: w, sag: 0.04, ph: 4 });
        I.helve(0.01, 1.2, f, col('#958b6c'));
        I.roll(0, 1.04, 0.28, 0.04, col('#524d3c'), RUBBER, { tilt: 0.008 });
        I.canteen(0.1, 0.94, col('#8a7e60'));
        I.mess(-0.07, 0.94, back(-0.07, 0.94) + 0.015, col('#76746b'), TIN, { e1: 0.55, e2: 0.55, w: 0.14, h: 0.1 });
      } },
      { name: 'horseshoe roll, small pack, mess tin, canteen, sandbag', parts: [], make() {
        const c = col('#857b5e'), w = col('#8c8468');
        const f = I.pack(0, 1.22, 0.21, 0.2, 0.1, c, CANVAS, FLAP, { e1: 0.45, brace: w, ph: 5 });
        I.horseshoe(0, 1.33, 0.13, 0.22, 0.045, col('#5b4d39'), WOOL);
        I.mess(0, 1.21, f, col('#76746b'), TIN, { e1: 0.55, e2: 0.55, w: 0.15, h: 0.1 });
        I.canteen(-0.09, 0.99, col('#7d7256'));
        I.sack(0.07, 1.0, col('#8f8466'), { w: 0.13, h: 0.14 });
      } },
      { name: 'haversack on the back, greatcoat roll, entrenching tool, gas bag, canteen', parts: [], make() {
        const c = col('#9a8f70'), w = col('#8c8468');
        const f = I.pack(0, 1.2, 0.25, 0.22, 0.11, c, CANVAS, SACK, { e1: 0.55, e2: 0.55, brace: w, sag: 0.08, lump: 0.06, ph: 6 });
        I.roll(0, 1.35, 0.33, 0.058, col('#6a5a42'), WOOL, { tilt: 0.012, ph: 2 });
        I.helve(0, 1.19, f, col('#74694f'));
        I.gasBag(-0.09, 0.99, col('#7a7055'), { rot: -0.06 });
        I.canteen(0.09, 0.99, col('#8a7e60'));
      } },
    ],
  };
  const NATIONS = Object.keys(KITS);

  // ---------- bodies ----------
  let T = null, full = null, light = null, sets = null, kitData = null, ranges = null, kitCount = 0, farRanges = null, kitIdx = null, farIdx = null;
  const variants = new Map();

  function* buildKits() {
    B = { p: [], n: [], uv: [], reg: [], kit: [], si: [], sw: [], idx: [] };
    ranges = {}; farRanges = {};
    kitIdx = []; farIdx = [];
    let worst = [0, 0, 9, 0];
    api.stats.clamped = 0;
    for (const nat of NATIONS) {
      ranges[nat] = []; farRanges[nat] = [];
      for (const K of KITS[nat]) for (const lo of [false, true]) {
        low = lo;
        const v0 = B.p.length / 3;
        B.idx = []; made = [];
        K.make();
        K.parts = made;
        for (let i = v0; i < B.p.length / 3; i++) {
          const x = B.p[i * 3], y = B.p[i * 3 + 1], z = B.p[i * 3 + 2];
          if (!Number.isFinite(x + y + z + B.n[i * 3] + B.n[i * 3 + 1] + B.n[i * 3 + 2])) throw new Error('bad kit vertex');
          if (Math.abs(x) > WIDE + 0.005 || y > HIGH + 0.005 || y < LOW + 0 - 0.005) api.stats.clamped++;
          if (Math.abs(x) > WIDE - 0.012) B.p[i * 3] = Math.sign(x) * (WIDE - 0.012 * Math.exp((WIDE - 0.012 - Math.abs(x)) / 0.012));
          if (y > HIGH) B.p[i * 3 + 1] = HIGH;
          if (y < LOW) B.p[i * 3 + 1] = LOW;
          if (z > -0.04) B.p[i * 3 + 2] = -0.04;
          worst = [Math.max(worst[0], Math.abs(B.p[i * 3])), Math.max(worst[1], B.p[i * 3 + 1]), Math.min(worst[2], B.p[i * 3 + 1]), Math.min(worst[3], B.p[i * 3 + 2])];
        }
        const out = lo ? farIdx : kitIdx;
        (lo ? farRanges : ranges)[nat].push([out.length, B.idx.length]);
        for (const i of B.idx) out.push(i);
        yield;
      }
    }
    kitData = B; kitCount = B.p.length / 3; B = null;
    api.stats.reach = worst.map((v) => +v.toFixed(3));
  }

  /** The body with its loaf folded flat and every kit after it. */
  function bodySet(g) {
    const A = g.attributes, n = A.position.count;
    if (!A.kit || !A.region || !A.skinIndex || !A.uv) throw new Error('soldier body attributes missing');
    const add = { position: kitData.p, normal: kitData.n, uv: kitData.uv, skinIndex: kitData.si, skinWeight: kitData.sw, region: kitData.reg, kit: kitData.kit };
    const out = {};
    for (const k in A) {
      const src = A[k], arr = new src.array.constructor((n + kitCount) * src.itemSize);
      arr.set(src.array);
      if (add[k]) arr.set(add[k], n * src.itemSize);
      out[k] = new T.BufferAttribute(arr, src.itemSize);
    }
    const P = out.position.array, N = out.normal.array, K = out.kit.array;
    const uv = out.uv.array;
    let cloth = -1, best = 9;
    for (let i = 0; i < n; i++) {
      if (K[i * 4] > 0.2) continue;
      const d = Math.hypot(P[i * 3] - 0.04, P[i * 3 + 1] - 1.33) + (P[i * 3 + 2] > -0.08 ? 1 : 0);
      if (d < best) { best = d; cloth = i; }
    }
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      if (K[i * 4] > 0.5 || y < 0.95 || y > 1.29 || Math.abs(x) > 0.17) continue;
      const b = back(x, y);
      if (z >= b) continue;
      const k = sm((b - z) / 0.03);
      P[i * 3 + 2] = b;
      const dx = (back(x + 0.02, y) - back(x - 0.02, y)) / 0.04, dy = (back(x, y + 0.02) - back(x, y - 0.02)) / 0.04;
      const nx = mix(N[i * 3], dx, k), ny = mix(N[i * 3 + 1], dy, k), nz = mix(N[i * 3 + 2], -1, k), l = Math.hypot(nx, ny, nz) || 1;
      N[i * 3] = nx / l; N[i * 3 + 1] = ny / l; N[i * 3 + 2] = nz / l;
      K[i * 4 + 1] = 0.8; K[i * 4 + 2] = 0;
      if (cloth >= 0 && k > 0.3) { uv[i * 2] = uv[cloth * 2]; uv[i * 2 + 1] = uv[cloth * 2 + 1]; }
      out.region.array[i * 4 + 1] = Math.max(out.region.array[i * 4 + 1], 0.75);
      if (k > 0.3) { const w = weights(y); for (let c = 0; c < 4; c++) { out.skinIndex.array[i * 4 + c] = c < 3 ? bones[c] : 0; out.skinWeight.array[i * 4 + c] = c < 3 ? w[c] : 0; } }
    }
    const reg = out.region.array, wears = [];
    for (let w = 0; w < WEARS; w++) {
      const r = reg.slice();
      for (let i = 0; i < n; i++) r[i * 4 + 2] = -1 - w;
      wears.push(new T.BufferAttribute(r, 4));
    }
    return { n, attrs: out, wears, idx: new Map(), made: new Map() };
  }


  function variant(base, set, nat, kit, wear, lo) {
    const ik = nat + kit + (lo ? 'l' : 'f'), key = ik + wear;
    let v = set.made.get(key);
    if (v) return v;
    v = own(() => {
      let ix = set.idx.get(ik);
      if (!ix) {
        const [s, c] = (lo ? farRanges : ranges)[nat][kit], src = lo ? farIdx : kitIdx;
        const arr = new (set.n + kitCount > 65535 ? Uint32Array : Uint16Array)(base.length + c);
        arr.set(base);
        for (let i = 0; i < c; i++) arr[base.length + i] = src[s + i] + set.n;
        ix = new T.BufferAttribute(arr, 1);
        set.idx.set(ik, ix);
      }
      const o = new T.BufferGeometry();
      for (const k in set.attrs) o.setAttribute(k, k === 'region' ? set.wears[wear] : set.attrs[k]);
      o.setIndex(ix);
      o.boundingSphere = full.boundingSphere ? full.boundingSphere.clone() : new T.Sphere(new T.Vector3(0, 1, 0), 2);
      o.boundingBox = full.boundingBox ? full.boundingBox.clone() : null;
      o.userData.kitbag = true;
      return o;
    });
    set.made.set(key, v);
    return v;
  }

  function prepare(three) {
    if (api.off || api.failed) return false;
    hook();
    if (three) T = three;
    if (!T) return false;
    if (sets) { grips(); return true; }
    const S = D.FPSoldiers, F = D.FPFarFolk, K = D.FPSoldierKit;
    if (!job && (!S || !F || !K || !K.ready || !K.ready() || !S.rig)) return false;
    job = job || building(S, F);
    return run(Infinity) && !!sets;
  }
  let job = null;
  /** Carry on with the kits for about `ms`. True once nothing is left to do. */
  function prepareSlice(three, ms) {
    if (api.off || api.failed) return true;
    if (!D.FPTankEase || !D.FPTankEase.on()) { prepare(three); return true; }
    hook();
    if (three) T = three;
    if (!T) return true;
    if (sets) { grips(); return true; }
    const S = D.FPSoldiers, F = D.FPFarFolk, K = D.FPSoldierKit;
    if (!job && (!S || !F || !K || !K.ready || !K.ready() || !S.rig)) return true;
    job = job || building(S, F);
    return run(ms);
  }
  function run(ms) {
    try {
      const end = performance.now() + ms;
      return own(() => {
        do {
          if (job.next().done) { job = null; return true; }
        } while (ms === Infinity || performance.now() < end);
        return false;
      });
    } catch (e) { job = null; sets = null; drop(e); return true; }
  }
  /** The kits are handed out only once all of them are made. */
  function* building(S, F) {
    const rig = S.rig('player', 'infantry');
    const g = rig.geo, body = rig.model.getObjectByName('soldierBody');
    if (!g || !g.index || g.index.count !== SOURCE || !g.attributes.kit || !body || !body.skeleton) throw new Error('unknown soldier body');
    if (!nations.has(body.material)) throw new Error('soldier shader not prepared');
    hex = new T.Color();
    yield;
    readBack(g, body.skeleton.bones.map((b) => b.name));
    yield;
    yield* buildKits();
    full = g;
    light = F.decode();
    if (!light || !light.length || light.length >= SOURCE) throw new Error('unknown far body');
    const set = bodySet(g);
    yield;
    for (const nat of NATIONS) {
      for (let k = 0; k < KITS[nat].length; k++) {
        variant(g.index.array, set, nat, k, k, false);
        variant(light, set, nat, k, k, true);
      }
      yield;
    }
    sets = new Map([[g.attributes.position, set]]);
    grips();
    api.stats.prepared = NATIONS.length * KITS.usa.length;
    let a = 0, b = 0;
    for (const nat of NATIONS) for (let k = 0; k < KITS[nat].length; k++) { a += ranges[nat][k][1] / 3; b += farRanges[nat][k][1] / 3; }
    api.stats.nearTris = Math.round(a / api.stats.prepared);
    api.stats.farTris = Math.round(b / api.stats.prepared);
  }
  /** The body with jointed hands, once grip.js has made it. */
  function grips() {
    const G = D.FPGrip, r = G && G._ && G._.rig && G._.rig();
    if (!r || !r.geo || r.src !== full || sets.has(r.geo.attributes.position)) return;
    const set = own(() => bodySet(r.geo));
    sets.set(r.geo.attributes.position, set);
    for (const nat of NATIONS) for (let k = 0; k < KITS[nat].length; k++) variant(r.geo.index.array, set, nat, k, k, false);
  }

  // ---------- who carries what ----------
  function hash(id) {
    const t = String(id);
    let h = 2166136261;
    for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
  }
  /** Mates never carry the same kit. */
  function issue(nat, id, i) {
    const n = KITS[nat].length, h = hash(id), step = 1 + ((h >>> 8) % (n - 1));
    const num = Number(id), seq = Number.isInteger(num) && num >= 0;
    // Squads made one after another are issued in turn, so that neighbours differ.
    const first = seq ? (num * 5 + (hash(Math.floor(num / n) + 'k') % 2)) % n : h % n;
    const kit = (first + step * i) % n;
    const wear = ((seq ? (num * 5 + 1 + (hash(Math.floor(num / WEARS) + 'w') % 3)) % WEARS : (h >>> 16) % WEARS) + (1 + ((h >>> 20) % (WEARS - 1))) * i) % WEARS;
    return { nat, kit, wear };
  }

  const men = new WeakMap(), nationOf = new WeakMap(), seen = new Set(), worn = [];
  let units = null, armed = false, hooked = false, frameNo = 0, outer = null;

  function enlist(s, id, i) {
    let M = men.get(s);
    if (M) return M;
    const body = s.model && s.model.getObjectByName('soldierBody');
    if (!body) return null;
    const nat = nationOf.get(s) || nations.get(body.material);
    if (!KITS[nat]) return null;
    const k = issue(nat, id, i);
    M = { s, body, nat, kit: k.kit, wear: k.wear, was: null, last: null, geo: null, at: 0 };
    men.set(s, M);
    return M;
  }
  function wear(M) {
    const b = M.body, g = b.geometry;
    if (!g || !g.index) return;
    if (g !== M.last) {
      const set = sets.get(g.attributes.position);
      if (!set) return;
      const lo = g !== full && g.attributes.position === full.attributes.position;
      if (lo && g.index.count !== light.length) return;
      M.geo = variant(lo ? light : g.index.array, set, M.nat, M.kit, M.wear, lo);
      M.lo = lo;
      M.last = g;
    }
    if (!b.boundingSphere && b.computeBoundingSphere) own(() => b.computeBoundingSphere());
    M.was = g;
    worn.push(M);
    b.geometry = M.geo;
    if (M.lo) api.stats.far++;
  }
  function begin() {
    end();
    if (!armed) return;
    armed = false;
    api.stats.men = api.stats.far = api.stats.fallen = 0;
    if (api.off || api.failed) return;
    try {
      if (!prepare(T)) return;
      frameNo++;
      if (units) for (const [id, v] of units) {
        const ss = v.parts && v.parts.soldiers;
        if (!ss) continue;
        for (let i = 0; i < ss.length; i++) {
          const M = enlist(ss[i], id, i);
          if (!M) continue;
          M.at = frameNo;
          seen.add(M);
          if (v.obj.visible) wear(M);
        }
      }
      // Men who fell, or are about to, after their squad was lost.
      for (const M of seen) {
        if (M.at === frameNo) continue;
        const root = M.s.holder.parent;
        if (!root || !root.parent) { seen.delete(M); continue; }
        if (!root.visible) continue;
        wear(M);
        api.stats.fallen++;
      }
      api.stats.men = worn.length;
      api.stats.frames++;
    } catch (e) { drop(e); }
  }
  function end() {
    for (let i = 0; i < worn.length; i++) {
      const M = worn[i];
      if (M.body.geometry === M.geo) M.body.geometry = M.was;
      M.was = null;
    }
    worn.length = 0;
  }
  function drop(e) {
    end();
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
    api.stats.men = api.stats.far = api.stats.fallen = 0;
  }

  /** Outside grip.js, which needs the plain body when it begins. */
  function wrap() {
    const F = D.FPFarFolk;
    if (!F) return;
    if (outer) outer.live = false;
    const me = (outer = { live: true }), b = F.begin, e = F.end;
    F.begin = function (camera) {
      if (me.live) end();
      const r = b.apply(this, arguments);
      if (me.live) begin();
      return r;
    };
    F.end = function () { if (me.live) end(); return e.apply(this, arguments); };
  }
  function hook() {
    const F = D.FPFarFolk, S = D.FPSoldiers, K = D.FPSoldierKit, G = D.FPGrip;
    if (hooked || !F || !S || !K || !K.body) return;
    hooked = true;
    const body = K.body, fr = F.frame, create = S.create;
    K.body = function (m, id) {
      const r = body.apply(this, arguments);
      try {
        dressShader(r, id);
        if (K.far) dressShader(K.far(r), id);
      } catch (e) { drop(e); }
      return r;
    };
    F.frame = function (three, camera, u) {
      T = T || three; units = u; armed = true;
      return fr.apply(this, arguments);
    };
    wrap();
    if (G && G.add) {
      const add = G.add;
      G.add = function () {
        const b = F.begin;
        const r = add.apply(this, arguments);
        if (F.begin !== b) wrap();
        return r;
      };
    }
    S.create = function (owner) {
      const s = create.apply(this, arguments);
      try { if (s && D.FPWW1 && D.FPWW1.nationOf) nationOf.set(s, D.FPWW1.nationOf(owner)); } catch (e) { drop(e); }
      return s;
    };
  }

  const api = {
    off, failed: false, WIDE, HIGH, LOW, WEARS, NATIONS,
    stats: { men: 0, far: 0, fallen: 0, frames: 0, prepared: 0, nearTris: 0, farTris: 0, clamped: 0, error: '' },
    prepare, prepareSlice, begin, end, drop,
    get worn() { return worn.length; },
    /** What man i of squad id carries. */
    kitOf(nat, id, i) {
      if (job) prepare(T);
      const k = issue(nat, id, i), K = KITS[nat][k.kit];
      return Object.assign(k, { name: K.name, parts: K.parts.slice() });
    },
    /** What this man carries, once he has been seen from the tank. */
    of(s) { const M = men.get(s); return M ? { nat: M.nat, kit: M.kit, wear: M.wear, name: KITS[M.nat][M.kit].name } : null; },
    _: { KITS, shade, kits: () => { if (job) prepare(T); return { kitData, ranges, farRanges, kitIdx, farIdx, bones }; }, back, men: () => seen, frame(u) { units = u; armed = true; } },
  };
  D.FPKitBag = api;
  hook();
})(typeof window !== 'undefined' ? window : globalThis);
