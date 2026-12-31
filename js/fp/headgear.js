/* global Dune2 */
/**
 * Each man's own helmet and face in the tank view.
 *
 * His helmet keeps the shell of his nation and wears a cloth cover, hand-brushed camouflage,
 * netting, smeared earth or worn and dented paint, with a chin strap, a house flash and, on some
 * men, dust goggles. His face has its own skin, eyes, brows, stubble, moustache and dirt. Both
 * follow from his squad's id and his place in it, as his kit does in kitbag.js.
 *
 * The helmet is a copy of the stock shell with the same material. The face is a few values sent
 * with each draw of the body. Neither adds a draw call or a shader, and both are worn only inside
 * the frame the tank view draws.
 * `D.FPHeadgear.off = true` or ?headgear=0 restores the plain helmet and face. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SOURCE = 54495;
  const LIFT = 0.028;
  let off = false;
  try { off = new URLSearchParams(global.location.search).get('headgear') === '0'; } catch (e) { off = false; }
  let seed = 260;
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

  // ---------- helmet shading ----------
  const WORN = 0, CLOTH = 1, CAMO = 2, NET = 3, EARTH = 4, SCRIM = 5;
  const K_SHELL = 10, K_STRAP = 6, K_WEB = 7, K_GLASS = 8, K_SCRIM = 9, K_LINER = 5, K_BUCKLE = 16;
  const H_PARS = `
    uniform vec4 uHG; uniform vec4 uHG2; uniform vec3 uHG3;
    vec3 hgHash(vec2 p) { return fract(sin(vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(113.5, 271.9)))) * 4375.85); }
    float hgNet(vec2 q, float px) {
      vec2 c = vec2(q.x + q.y, q.x - q.y) / 0.024;
      vec2 f = abs(fract(c) - 0.5) * 0.024;
      float e = clamp(px, 0.0012, 0.006);
      float n = max(gIn(0.012 - f.x - 0.0024, e), gIn(0.012 - f.y - 0.0024, e));
      return mix(n, 0.36, smoothstep(0.0018, 0.006, px));
    }`;
  const H_BODY = `
      if (kind > 4.5) {
        vec3 hp = vK - vec3(0.0, ${LIFT.toFixed(3)}, 0.0);
        float hs = uHG.x, hw = uHG.y, nat = uHG2.w;
        float stahl = step(0.5, nat) * step(nat, 1.5);
        float e = clamp(px, 0.0012, 0.012);
        vec2 hq = vec2(hp.x + hp.y * 0.55, hp.z - hp.y * 0.65) + hs * vec2(3.1, 1.7);
        vec3 n1 = texture2D(tWear, hq * 2.6).rgb, n2 = texture2D(tWear, hq * 7.0).rgb;
        vec3 n0 = textureLod(tWear, hq * 1.7, 1.5).rgb;
        vec3 ng = texture2D(tGrain, hq * 8.0).rgb - 0.5;
        float ang = atan(hp.x, hp.z - 0.008);
        float rim = clamp(vKA.y, 0.0, 1.0);
        float dent = clamp(-vKA.y, 0.0, 1.0);
        gM = 0.0; gCloth = 0.0; gB = vec3(0.0);
        if (kind > 9.5 && kind < 15.5) {
          float st = kind - 10.0;
          vec3 paint = diffuseColor.rgb;
          float cloth = 0.0;
          vec3 hc = paint * (0.9 + 0.22 * n1.r);
          float brush = sin((hq.x * 0.8 + hq.y) * 260.0 + n2.r * 6.0) * mid;
          if (st < 0.5) {
            hc = mix(hc, vec3(gLum(hc)) * vec3(1.35, 1.3, 1.15), smoothstep(0.3, 0.8, n1.g) * 0.5);
            hc *= 1.08;
          } else if (st < 1.5) {
            // Hessian or canvas cover with seams and a draw cord.
            cloth = 1.0;
            vec3 cc = nat < 0.5 ? vec3(0.165, 0.14, 0.09) : stahl > 0.5 ? vec3(0.15, 0.152, 0.128) : vec3(0.2, 0.155, 0.095);
            cc *= 0.95 + 0.15 * hs;
            float seam = abs(sin(ang * 3.0 + hs * 3.0)) * length(hp.xz) * 0.5;
            hc = cc * (0.85 + 0.3 * n0.r) * (1.0 - 0.3 * gIn(seam - 0.0018, e) * mix(0.5, 1.0, mid));
            hc *= 1.0 + 0.07 * cos(ang * 6.0 + hs * 6.0);
            float cordY = stahl > 0.5 ? 0.108 : 0.108;
            hc *= 1.0 - 0.35 * gIn(abs(hp.y - cordY) - 0.002, e);
            float pt = gBox(vec2(hp.x - 0.05, hp.y - 0.135), vec2(0.0), vec2(0.018, 0.014));
            hc = mix(hc, cc * vec3(0.75, 0.78, 0.8), gIn(pt, e) * step(0.45, hs) * step(0.0, hp.z) * 0.8);
          } else if (st < 2.5) {
            vec3 c1 = nat < 0.5 ? vec3(0.21, 0.165, 0.095) : stahl > 0.5 ? vec3(0.2, 0.15, 0.08) : vec3(0.2, 0.16, 0.095);
            vec3 c2 = nat < 0.5 ? vec3(0.1, 0.065, 0.04) : stahl > 0.5 ? vec3(0.11, 0.065, 0.04) : vec3(0.09, 0.065, 0.045);
            vec3 c3 = nat < 0.5 ? vec3(0.07, 0.085, 0.048) : stahl > 0.5 ? vec3(0.07, 0.095, 0.06) : vec3(0.068, 0.082, 0.05);
            if (stahl > 0.5) {
              // 1918 angular patches parted by dark brush lines.
              vec2 q = (hq + (n1.r - 0.5) * 0.01) / 0.085, iq = floor(q), fq = fract(q);
              float d1 = 9.0, d2 = 9.0, id = 0.0;
              for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
                vec2 g = vec2(float(i), float(j));
                vec3 r = hgHash(iq + g);
                float dd = length(g + 0.15 + 0.7 * r.xy - fq);
                if (dd < d1) { d2 = d1; d1 = dd; id = r.z; } else if (dd < d2) d2 = dd;
              }
              hc = id < 0.3 ? c1 : id < 0.55 ? c2 : id < 0.8 ? c3 : paint * 1.1;
              float ln = gIn((d2 - d1) * 0.042 - 0.0028, e);
              hc = mix(hc, vec3(0.03, 0.027, 0.024), ln * mix(0.45, 0.8, mid));
            } else {
              float a1 = n0.r + 0.12 * sin(hq.x * 45.0 + hq.y * 35.0 + n0.g * 4.0) + (n1.g - 0.5) * 0.08, a2 = n0.g + 0.1 * cos(hq.y * 45.0 - hq.x * 30.0) + (n1.r - 0.5) * 0.08;
              float s1 = 0.015 + e * 3.0;
              hc = mix(c3, c1, smoothstep(0.52 - s1, 0.52 + s1, a1));
              hc = mix(hc, c2, smoothstep(0.6 - s1, 0.6 + s1, a2));
            }
            hc *= 0.94 + 0.12 * n2.r + 0.04 * brush;
          } else if (st < 3.5 || st > 4.5) {
            vec3 under = st > 4.5 ? paint * vec3(1.3, 1.22, 1.05) : paint * (0.95 + 0.2 * n0.r);
            if (st > 4.5) under = mix(under, vec3(0.15, 0.125, 0.08), smoothstep(0.45, 0.6, n0.r));
            float nt = hgNet(hq + (n0.rg - 0.5) * 0.02, px);
            vec3 cord = nat < 0.5 ? vec3(0.16, 0.14, 0.09) : stahl > 0.5 ? vec3(0.12, 0.115, 0.09) : vec3(0.17, 0.145, 0.095);
            if (st > 4.5) cord *= 0.55;
            hc = mix(under, cord, nt * 0.85);
            cloth = nt;
            gB = vec3(nt - 0.36, 0.0, 0.36 - nt) * 0.15 * mid;
          } else {
            // Earth smeared on by hand.
            float sm1 = smoothstep(0.38, 0.56, n0.r * 0.7 + n0.g * 0.35 + 0.07 * sin(hq.x * 50.0 + n0.g * 5.0) + (n1.g - 0.5) * 0.1);
            hc = mix(paint * (0.92 + 0.15 * n1.g), vec3(0.2, 0.15, 0.095) * (0.85 + 0.25 * n2.r), sm1 * 0.85);
            cloth = sm1;
          }
          // House flash on the brow, or on both sides when goggles sit there.
          float fa = uHG.w > 0.5 ? 1.0 : 0.0;
          float fy = (stahl > 0.5 ? 0.13 : 0.132) + (uHG.w > 0.5 ? 0.02 : 0.0);
          vec2 q = vec2((abs(ang) - fa) * 0.105, hp.y - fy);
          float fd = nat < 0.5 ? (abs(q.x) * 0.8 + abs(q.y) - 0.02) : stahl > 0.5 ? max(abs(q.x) - 0.014, max(q.y - 0.016, -q.y - 0.02 + abs(q.x) * 0.6)) : max(abs(q.x) - 0.018, abs(q.y) - 0.012);
          float flash = gIn(fd + (n2.g - 0.5) * 0.003, e) * (1.0 - 0.25 * smoothstep(0.6, 0.8, n2.r) * mid);
          hc = mix(hc, uHG2.rgb * (0.9 + 0.2 * n0.r), flash * 0.88);
          if (cloth > 0.5) {
            vec3 fo = textureLod(tFold, hq * 3.5, 2.0).rgb - 0.5;
            hc *= 1.0 + (ng.r * 0.3 + fo.z * 0.3) * mid;
            gB += vec3(fo.x, 0.0, fo.y) * 0.6 * mid;
            hc = mix(hc, vec3(0.24, 0.185, 0.12), smoothstep(0.5, 0.9, n1.g) * 0.25 * hw);
            gR = 0.93; gS = 0.35; gCloth = 0.9;
          } else {
            hc *= 1.0 + ng.r * 0.25 * mid;
            float soft = 0.03 + (1.0 - mid) * 0.15;
            float cv = n2.g * 0.7 + n1.g * 0.3 + rim * 0.35 + dent * 0.3 + (hw - 0.5) * 0.18;
            cv += st < 0.5 ? 0.12 : 0.0;
            float chip = smoothstep(0.97 - soft, 0.97 + soft, cv) * mix(0.4, 1.0, mid) * (1.0 - flash);
            hc = mix(hc, hc * 1.25, smoothstep(0.7, 0.95, cv) * 0.4);
            float rusty = smoothstep(0.35, 0.65, n1.r);
            hc = mix(hc, mix(vec3(0.16, 0.15, 0.14), vec3(0.11, 0.075, 0.05), rusty), chip * 0.75);
            float du = smoothstep(0.3, 0.95, kn.y) * smoothstep(0.3, 0.9, n1.g) * (0.1 + 0.25 * hw);
            hc = mix(hc, vec3(0.24, 0.185, 0.12), du);
            gR = max(mix(0.62 + 0.2 * n1.g, 0.9, du), 0.6 + (1.0 - mid) * 0.15);
            gM = chip * (1.0 - rusty) * 0.35;
            gS = 1.0 - du;
            gB += vec3(ng.r, 0.0, ng.g) * 0.12 * mid;
          }
          hc *= (1.0 - 0.12 * dent) * (1.0 + 0.16 * stahl);
          o = hc;
          if (!gl_FrontFacing) { o = paint * 0.8; gO *= 0.4; gR = 0.9; gS = 0.3; gM = 0.0; }
        } else if (kind < 5.5) {
          float fr = smoothstep(0.02, 0.06, vK.z) * (1.0 - smoothstep(0.1, 0.12, vK.y));
          o = mix(uHG3 * (1.1 + ng.b * 0.5), vec3(0.14, 0.09, 0.065), fr);
          gR = 0.85; gS = 0.4; gO = 0.85;
        } else if (kind < 6.5) {
          o = diffuseColor.rgb * (1.0 + ng.g * 0.7 * mid) * (0.9 + 0.2 * n2.r);
          gR = 0.6; gS = 0.8;
        } else if (kind < 7.5) {
          o = diffuseColor.rgb * (1.0 + ng.r * 0.6 * mid) * (0.9 + 0.2 * n2.r);
          gR = 0.92; gS = 0.35; gCloth = 0.9;
        } else if (kind < 8.5) {
          // Smoked, dusty glass.
          o = mix(vec3(0.04, 0.04, 0.036), vec3(0.08, 0.068, 0.05), smoothstep(0.4, 0.8, n2.g) * 0.4 + rim * 0.2);
          gR = 0.58; gS = 0.6;
        } else if (kind < 9.5) {
          o = diffuseColor.rgb * (1.0 + ng.r * 0.4 * mid) * (0.85 + 0.3 * n2.r);
          gR = 0.95; gS = 0.3; gCloth = 0.9;
        } else {
          o = diffuseColor.rgb * (0.9 + 0.2 * n2.r);
          gR = 0.6; gM = 0.4; gS = 0.7;
        }
      } else if (kind < 0.5) {`;

  // ---------- face shading ----------
  const F_PARS = `
    float hfE(vec2 p, vec2 c, vec2 r) { return length((p - c) / r); }`;
  const F_STRAP = `
      // The chin strap lies on the skin, so that it follows the jaw.
      if (uHF0.w > 0.5 && face > 0.5) {
        float hgA = abs(atan(x + 1e-6, z - 0.045)), hgY = y - 1.53;
        float hgS = pow(max(hgA / 1.25, 1e-4), 1.111);
        float hgC = -0.012 + 0.116 * pow(hgS, 1.6) - 0.004 * step(1.5, uHF1.w) * (1.0 - min(hgS, 1.0));
        float hgSl = 0.176 * pow(hgS, 0.6) * 1.111 * pow(max(hgA / 1.25, 1e-4), 0.111) / 1.25 / 0.09;
        float hgD = abs(hgY - hgC) / sqrt(1.0 + hgSl * hgSl);
        float hgE = clamp(vLod * 0.0018, 0.0008, 0.01);
        float hgW = 0.0052 + 0.0012 * (1.0 - smoothstep(0.1, 0.3, hgS));
        float hgOn = (1.0 - smoothstep(1.25, 1.35, hgA)) * step(0.05, length(vec2(x, z - 0.045)));
        float hgSt = gIn(hgD - hgW, hgE) * hgOn;
        float hgWeb = mod(floor(uHF1.w + 0.5), 2.0);
        vec3 hgCol = mix(vec3(0.085, 0.05, 0.03), vec3(0.14, 0.12, 0.07), hgWeb);
        hgCol *= 1.0 - 0.2 * smoothstep(hgW * 0.5, hgW, hgD);
        float hgBk = gIn(max(abs(hgA - 0.8) * 0.09 - 0.005, hgD - 0.0075), hgE) * step(0.0, x) * hgOn;
        o *= 1.0 - 0.15 * gIn(hgD - hgW - 0.002, hgE * 2.0) * hgOn;
        o = mix(o, hgCol, hgSt);
        o = mix(o, vec3(0.13, 0.11, 0.08), hgBk * 0.8);
        skin *= 1.0 - hgSt;
      }
`;
  const F_VPARS = '\nuniform vec4 uHF0; uniform vec4 uHF3;';
  const F_V = `
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2
    if (uHF0.w > 0.5 && position.y > 1.49 && position.y < 1.62) {
      float hfJ = smoothstep(1.495, 1.525, position.y) * (1.0 - smoothstep(1.56, 1.6, position.y)) * smoothstep(0.08, 0.12, position.z);
      transformed.x += position.x * uHF3.y * hfJ;
      vec2 hfN = vec2(position.x / 0.02, (position.y - 1.59) / 0.02);
      transformed.z += uHF3.z * exp(-dot(hfN, hfN)) * smoothstep(0.12, 0.15, position.z);
      vec2 hfQ = vec2(position.x / 0.03, (position.y - 1.525) / 0.015);
      float hfC = exp(-dot(hfQ, hfQ));
      transformed.z += uHF3.y * 0.04 * hfC * smoothstep(0.1, 0.13, position.z);
    }
    #endif`;
  // The lifted shell would bare the tabs of the old headgear at the back of the head.
  const F_TUCK = `
    if (uHF0.w > 0.5 && position.y > 1.56 && position.z < 0.05 && abs(position.x) < 0.2 && kit.x < 0.5) {
      vec2 hfH = vec2(0.0, 0.05), hfD = transformed.xz - hfH;
      float hfR = length(hfD), hfL = mix(0.095, 0.105, smoothstep(0.0, 0.08, -hfD.y));
      hfL = mix(0.2, hfL, smoothstep(1.56, 1.585, position.y));
      if (hfR > hfL) transformed.xz = hfH + hfD * (hfL / hfR);
    }`;
  const F_FACE = `
        float hfS = uHF2.w;
        float hfPx = clamp(vLod * 0.0022, 0.0006, 0.012);
        float hfE0 = max(hfPx * 0.8, 0.0008);
        float hfMid = 1.0 - smoothstep(0.004, 0.012, hfPx);
        float hfFine = 1.0 - smoothstep(0.0015, 0.005, hfPx);
        vec2 hfQ = vec2(x + z * 0.5, y) + hfS * vec2(2.3, 1.9);
        vec3 hfW = textureLod(tWear, hfQ * 3.5, 2.0).rgb;
        float hfG = (textureLod(tGrain, hfQ * 10.0, 1.5).g - 0.5) * 0.8;
        float hfFr = smoothstep(0.085, 0.11, z);
        vec2 hfP = vec2(ax, y);
        // Even out the blotches of the source paint.
        float hfSock = 1.0 - smoothstep(0.6, 1.8, hfE(hfP, vec2(0.031, 1.617), vec2(0.018, 0.011)));
        sk = uHF0.rgb * (1.12 * clamp(0.6 + 0.4 * sl, 0.88, 1.1));
        sk *= 1.0 + (hfW.r - 0.5) * 0.1 + hfG * 0.05 * hfFine;
        flush = max(1.0 - smoothstep(0.01, 0.035, length(vec2(ax - 0.044, y - 1.585))), 1.0 - smoothstep(0.005, 0.02, length(vec2(x, y - 1.59))));
        flush *= 0.5 + 0.7 * fract(hfS * 7.3);
        sk *= 1.0 - 0.2 * hfSock * hfFr;
        // Eyes: narrow, half shaded by the lid.
        float hfX = (ax - 0.031) / 0.014;
        float hfOpen = max(1.0 - hfX * hfX, 0.0);
        float hfY = y - 1.6155 - hfX * 0.0008;
        float hfAwake = step(uHF0.w, 1.5);
        float hfUp = 0.0032 * hfOpen * hfAwake, hfDn = -0.0024 * hfOpen * hfAwake;
        float hfEye = gIn(max(hfY - hfUp, hfDn - hfY), hfE0) * (1.0 - smoothstep(0.85, 1.05, abs(hfX))) * hfFr * hfAwake;
        vec3 hfWhite = mix(uHF0.rgb, vec3(0.28, 0.24, 0.21), 0.35) * 0.85;
        float hfI = length(vec2(ax - 0.031 + sign(x) * (fract(hfS * 3.1) - 0.5) * 0.002, hfY - 0.0005));
        vec3 hfIris = mix(vec3(0.06, 0.04, 0.028), vec3(0.07, 0.075, 0.075), step(0.6, fract(hfS * 5.7)));
        vec3 hfEc = mix(hfWhite, hfIris, gIn(hfI - 0.0048, hfE0 * 1.2));
        hfEc *= 1.0 - 0.3 * smoothstep(-0.001, 0.0032, hfY);
        sk = mix(sk, hfEc, hfEye * mix(0.55, 0.85, hfFine));
        float hfLid = gIn(abs(hfY - hfUp - 0.0008) - 0.0012, hfE0 * 1.3) * (1.0 - smoothstep(0.8, 1.15, abs(hfX))) * hfFr;
        sk *= 1.0 - 0.4 * hfLid;
        float hfBag = gIn(abs(hfY - hfDn + 0.004) - 0.0015, hfE0 * 2.0) * (1.0 - smoothstep(0.5, 1.0, abs(hfX))) * hfFr;
        sk *= 1.0 - 0.15 * hfBag * (0.5 + uHF3.w);
        // Brows.
        float hfBx = (ax - 0.031) / 0.02;
        float hfBy = 1.6265 + 0.0025 * (1.0 - hfBx * hfBx) + uHF3.w * 0.002 * hfBx;
        float hfBt = uHF3.x * (1.0 - 0.5 * smoothstep(-0.2, 1.0, hfBx));
        float hfBrow = gIn(abs(y - hfBy) - hfBt, hfE0 * 1.5) * (1.0 - smoothstep(0.8, 1.05, abs(hfBx))) * hfFr;
        sk = mix(sk, uHF1.rgb * (1.1 + hfG * 0.5 * hfFine), hfBrow * 0.82);
        // Nose shadow, nostrils, mouth.
        float hfNs = gIn(hfE(hfP, vec2(0.017, 1.6), vec2(0.004, 0.014)) - 1.0, 0.8) * hfFr;
        sk *= 1.0 - 0.16 * hfNs;
        float hfNt = gIn(hfE(hfP, vec2(0.007, 1.582), vec2(0.0035, 0.002)) - 1.0, 0.4) * hfFr;
        sk *= 1.0 - 0.35 * hfNt * hfMid;
        float hfMw = 0.024 + 0.004 * fract(hfS * 4.3);
        float hfMy = y - 1.553 + (fract(hfS * 8.1) - 0.4) * 0.003 * (ax / hfMw) * (ax / hfMw);
        float hfMo = (1.0 - smoothstep(0.75, 1.05, ax / hfMw)) * hfFr;
        float hfLip = gIn(abs(hfMy + 0.001) - 0.005 * max(1.0 - 0.6 * ax / hfMw, 0.0), hfE0 * 1.5) * hfMo;
        sk = mix(sk, uHF0.rgb * vec3(0.95, 0.75, 0.72), hfLip * 0.5);
        sk *= 1.0 - 0.35 * gIn(abs(hfMy) - 0.001, hfE0 * 1.2) * hfMo;
        float hfFold = gIn(abs(ax - 0.022 - (1.585 - y) * 0.35) - 0.0015, 0.003) * smoothstep(1.55, 1.56, y) * (1.0 - smoothstep(1.578, 1.588, y)) * hfFr;
        sk *= 1.0 - 0.14 * hfFold * (0.4 + uHF3.w);
        // Stubble and short beards.
        float hfJaw = (1.0 - smoothstep(1.565, 1.588, y - max(ax - 0.03, 0.0) * 0.4 + (hfW.g - 0.5) * 0.006)) * smoothstep(0.04, 0.07, z);
        hfJaw *= smoothstep(1.49, 1.51, y);
        float hfSt = hfJaw * (1.0 - hfLip) * uHF2.x;
        vec3 hfHc = uHF1.rgb * (1.0 + hfG * 0.5 * hfFine);
        sk = mix(sk, mix(sk * vec3(0.66, 0.66, 0.68), hfHc, 0.45 + 0.35 * smoothstep(0.7, 1.0, uHF2.x)), hfSt * (0.8 + 0.15 * hfW.g + 0.1 * hfG * hfFine));
        // Moustaches.
        float hfT = uHF2.y;
        if (hfT > 0.5) {
          float tw = hfT < 1.5 ? 0.024 : hfT < 2.5 ? 0.034 : hfT < 3.5 ? 0.036 : 0.03;
          float tx = ax / tw;
          float tc = hfT < 1.5 ? 1.565 - 0.004 * tx * tx : hfT < 2.5 ? 1.565 - 0.009 * tx * tx : hfT < 3.5 ? 1.564 + 0.008 * tx * tx * tx : 1.566 - 0.006 * tx * tx;
          float th = (hfT < 1.5 ? 0.0042 : hfT < 2.5 ? 0.0075 : hfT < 3.5 ? 0.0048 : 0.006) * max(1.0 - 0.7 * tx * tx, 0.2) * (0.85 + 0.15 * smoothstep(0.0, 0.3, tx));
          tash = gIn(abs(y - tc) - th + hfG * 0.002, hfE0 * 1.6) * (1.0 - smoothstep(0.8, 1.05, tx)) * hfFr * smoothstep(0.12, 0.13, z);
          sk = mix(sk, hfHc * (1.0 + 0.15 * (hfW.r - 0.5) + 0.1 * clamp((y - tc) / max(th, 0.001), -1.0, 1.0)), tash * 0.85);
        }
        // Dirt, more on one cheek, and dust.
        float hfSide = 0.75 + 0.35 * sign(x) * (fract(hfS * 6.1) > 0.5 ? 1.0 : -1.0);
        float hfDirt = smoothstep(0.42, 0.8, hfW.r * 0.6 + hfW.g * 0.5) * uHF2.z * hfSide;
        hfDirt += (1.0 - smoothstep(0.3, 1.5, hfE(hfP, vec2(0.045, 1.58), vec2(0.02, 0.012)) + (hfW.g - 0.5) * 0.6)) * uHF2.z * 0.3;
        sk *= mix(vec3(1.0), vec3(0.72, 0.64, 0.56), clamp(hfDirt, 0.0, 0.8) * (1.0 - hfEye) * 0.75);
        sk = mix(sk, vec3(0.3, 0.23, 0.16), smoothstep(0.5, 0.8, hfW.g) * uHF2.z * 0.12 * (1.0 - hfEye));
        // Short hair and sideburns.
        float hfLine = 1.545 + max(z + 0.02, 0.0) * 0.75;
        float hfBurn = gIn(abs(z - 0.075) - 0.008, 0.004) * smoothstep(1.575 - uHF2.x * 0.01, 1.59, y) * smoothstep(0.06, 0.07, ax);
        hair = max(smoothstep(hfLine - 0.008, hfLine + 0.012, y) * (1.0 - smoothstep(0.06, 0.08, z)), hfBurn);
        hair = max(hair, smoothstep(1.615, 1.63, y) * (1.0 - smoothstep(0.085, 0.115, z)) * smoothstep(0.04, 0.055, ax));
        sk = mix(sk, hfHc, hair * 0.92);
        hair = max(hair, max(hfBrow, hfSt * 0.6));
        hfBump = vec3(0.0, 0.15 * hfLid - 0.1 * hfBag, 0.0) * hfFine;
        hfBump.x += sign(x) * 0.2 * hfNs * hfMid;
        hfBump.y += 0.1 * tash * hfMid;`;

  const A_F0 = '      vec3 base = mix(vec3(0.19, 0.115, 0.08), vec3(0.34, 0.22, 0.168), smoothstep(0.55, 1.05, uLook.y));';
  const A_F1 = '      if (face > 0.5) {\n';
  const A_F2 = '      } else flush = max(';
  const A_FAR = '      hair = face * step(1.57, y) * step(z, 0.03);\n      sk *= 1.0 - 0.8 * hair;\n';
  const A_FB = '    gB *= 1.0 - metal;';
  const A_FS = '      o = mix(o, sk, skin);\n    }\n';
  const A_FD = '      sk *= mix(vec3(1.0), vec3(0.72, 0.64, 0.56), smoothstep(0.6, 0.9, w1.g) * uLook.x * 0.5);\n';
  const A_FP = 'vec3 gB = vec3(0.0);';
  const A_VP = 'attribute vec4 kit;';
  const A_VF = 'vAx = normalize(gSk[0]); vAy = normalize(gSk[1]);';
  const A_H = 'if (kind < 0.5) {';
  const A_VT = 'if (hr > lim) transformed.xz = hc + hd * (lim / hr); }';

  function shadeFace(sh) {
    const f = sh.fragmentShader, v = sh.vertexShader;
    const far = f.includes(A_FAR);
    if (![A_F0, A_FB, A_FP, A_FD, A_FS].every((a) => f.includes(a)) || ![A_VP, A_VF].every((a) => v.includes(a))) return false;
    if (!far && !(f.includes(A_F1) && f.includes(A_F2))) return false;
    let g = f.replace(A_FP, () => A_FP + ' vec3 hfBump = vec3(0.0);\nuniform vec4 uHF0; uniform vec4 uHF1; uniform vec4 uHF2; uniform vec4 uHF3;' + F_PARS);
    g = g.replace(A_F0, () => A_F0 + '\n      if (uHF0.w > 0.5) base = uHF0.rgb;');
    if (far) g = g.replace(A_FAR, () => `      if (uHF0.w > 0.5 && face > 0.5) { float flush;\n${F_FACE}\n sk *= mix(vec3(1.0), vec3(1.05, 0.9, 0.9), flush * 0.6);\n } else {\n${A_FAR} }`);
    else g = g.replace(A_F1, () => `      if (face > 0.5 && uHF0.w > 0.5) {\n${F_FACE}\n      } else if (face > 0.5) {\n`);
    g = g.replace(A_FB, () => A_FB + '\n    gB += hfBump;');
    g = g.replace(A_FS, () => A_FS + F_STRAP);
    g = g.replace(A_FD, () => '      if (uHF0.w < 0.5 || face < 0.5) ' + A_FD.trim() + '\n');
    sh.fragmentShader = g;
    sh.vertexShader = v.replace(A_VP, () => F_VPARS + '\n' + A_VP).replace(A_VF, () => A_VF + F_V).replace(A_VT, () => A_VT + F_TUCK);
    return true;
  }
  function shadeHelm(sh) {
    const f = sh.fragmentShader;
    if (!f.includes(A_H) || !f.includes(A_FP) || !f.includes('vKA.z')) return false;
    sh.fragmentShader = f.replace(A_FP, () => A_FP + H_PARS).replace(A_H, () => H_BODY.trim());
    return true;
  }

  // ---------- issues ----------
  const H = (name, st, o = {}) => Object.assign({ name, st, gog: 0, dent: 1, scrim: 0, tilt: 0, web: 0, loose: 0 }, o);
  const HELMS = {
    usa: [
      H('hand-brushed camouflage', CAMO, { tilt: 0.03 }),
      H('canvas cover', CLOTH, { web: 1, tilt: -0.04, dent: 0 }),
      H('dented, worn paint, dust goggles', WORN, { gog: 1, dent: 3, tilt: 0.05 }),
      H('netting with hessian scrim', SCRIM, { scrim: 1, dent: 0, web: 1 }),
      H('earth smeared by hand', EARTH, { dent: 2, tilt: -0.05, loose: 1 }),
      H('netting, dust goggles', NET, { gog: 1, dent: 0 }),
    ],
    ger: [
      H('1918 angular camouflage', CAMO, { tilt: 0.02 }),
      H('field grey cloth cover', CLOTH, { tilt: -0.03, dent: 0 }),
      H('dented, worn field grey, dust goggles', WORN, { gog: 1, dent: 3, tilt: 0.03 }),
      H('earth smeared by hand', EARTH, { dent: 2, tilt: -0.03, loose: 1 }),
      H('wire netting with scrim', SCRIM, { scrim: 1, dent: 0 }),
      H('angular camouflage, dust goggles', CAMO, { gog: 1, dent: 1, tilt: 0.04 }),
    ],
    uk: [
      H('hessian cover', CLOTH, { tilt: 0.04, dent: 0, web: 1 }),
      H('netting with hessian scrim', SCRIM, { scrim: 1, dent: 0, tilt: -0.03 }),
      H('dented, worn paint', WORN, { dent: 3, tilt: 0.05, loose: 1 }),
      H('hand-brushed camouflage', CAMO, { tilt: -0.05, web: 1 }),
      H('earth smeared, dust goggles', EARTH, { gog: 1, dent: 1 }),
      H('netting, dust goggles', NET, { gog: 1, dent: 0, tilt: 0.03 }),
    ],
  };
  const SKIN = [[0.37, 0.25, 0.19], [0.3, 0.19, 0.135], [0.35, 0.22, 0.165], [0.24, 0.155, 0.105], [0.33, 0.225, 0.165], [0.28, 0.18, 0.125], [0.17, 0.108, 0.075], [0.39, 0.265, 0.21]];
  const HAIR = [[0.035, 0.026, 0.02], [0.06, 0.04, 0.026], [0.15, 0.105, 0.06], [0.12, 0.06, 0.03], [0.045, 0.033, 0.025], [0.12, 0.11, 0.1]];
  // skin, hair, stubble, moustache, dirt, brow, jaw, nose, age
  const FACES = [
    [0, 1, 0.15, 1, 0.25, 0.0028, 0.03, 0.002, 0.2],
    [3, 0, 0.65, 0, 0.7, 0.0042, -0.03, 0.004, 0.5],
    [2, 3, 0.35, 2, 0.45, 0.0035, 0.04, -0.002, 0.9],
    [7, 2, 0.5, 0, 0.85, 0.003, -0.04, 0.0, 0.3],
    [1, 4, 0.25, 3, 0.3, 0.004, 0.03, 0.005, 0.7],
    [4, 0, 0.85, 4, 0.55, 0.0045, -0.02, 0.001, 0.4],
    [5, 5, 0.4, 2, 0.65, 0.0038, 0.03, 0.003, 1.0],
    [6, 0, 0.3, 1, 0.4, 0.0035, 0.02, -0.001, 0.5],
  ];
  const TASH = ['clean lip', 'trimmed moustache', 'walrus moustache', 'upturned moustache', 'chevron moustache'];
  const NATIONS = ['usa', 'ger', 'uk'];

  function hash(id) {
    const t = String(id);
    let h = 2166136261;
    for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
  }
  /** Mates never share a helmet or a face. */
  function issue(nat, id, i) {
    const h = hash(id + 'h'), n = 6;
    const num = Number(id), seq = Number.isInteger(num) && num >= 0;
    const K = D.FPKitBag;
    let wear = (h >>> 12) % 6;
    if (K && K.kitOf) { try { wear = K.kitOf(nat, id, i).wear; } catch (e) { /* own dice */ } }
    const first = seq ? (num * 5 + (hash(Math.floor(num / n) + 'g') % 2)) % n : h % n;
    const helm = (first + (1 + ((h >>> 5) % 5)) * i) % n;
    const faces = nat === 'usa' ? 8 : 7;
    const f0 = seq ? (num * 3 + ((h >>> 9) % 3)) % faces : (h >>> 9) % faces;
    const face = (f0 + (1 + ((h >>> 16) % (faces - 1))) * i) % faces;
    const F = FACES[face].slice();
    if (nat === 'uk' && F[3] === 3) F[3] = 4;
    if (nat === 'usa' && F[3] === 3) F[3] = 1;
    const k = hash(id + ':' + i);
    return { nat, helm, face, F, seed: ((k & 1023) + 0.5) / 1024, wear: clamp([0.5, 0.3, 0.65, 0.9, 0.45, 0.75][wear] + ((k >>> 12) % 100) / 500) };
  }
  const describe = (I) => ({ nat: I.nat, helm: I.helm, face: I.face, name: HELMS[I.nat][I.helm].name, tash: TASH[I.F[3]], goggles: !!HELMS[I.nat][I.helm].gog, seed: +I.seed.toFixed(3) });

  // ---------- the head ----------
  let T = null, head = null, radial = null;
  const RA = 32, RY = 20, RY0 = -0.05, RY1 = 0.12;
  function readHead(g, sk) {
    const k = sk.bones.findIndex((b) => b.name === 'Head');
    if (k < 0) throw new Error('head bone missing');
    head = new T.Vector3().setFromMatrixPosition(sk.boneInverses[k].clone().invert());
    const P = g.attributes.position.array, I = g.index.array;
    radial = new Float32Array(RA * RY);
    const put = (x, y, z) => {
      const j = Math.round(((y - RY0) / (RY1 - RY0)) * (RY - 1));
      if (j < 0 || j >= RY) return;
      const r = Math.hypot(x, z - 0.005);
      if (r > (y > 0.09 ? 0.11 : 0.13)) return;
      const a = ((Math.round((Math.atan2(x, z - 0.005) / (Math.PI * 2)) * RA) % RA) + RA) % RA;
      if (r > radial[j * RA + a]) radial[j * RA + a] = r;
    };
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      if (P[a + 1] < head.y - 0.06 || Math.abs(P[a]) > 0.15) continue;
      for (let u = 0; u <= 5; u++) for (let v = 0; v <= 5 - u; v++) {
        const p = u / 5, q = v / 5, r = 1 - p - q;
        put(P[a] * p + P[b] * q + P[c] * r - head.x, P[a + 1] * p + P[b + 1] * q + P[c + 1] * r - head.y, P[a + 2] * p + P[b + 2] * q + P[c + 2] * r - head.z);
      }
    }
    for (let pass = 0; pass < 8; pass++) for (let j = 0; j < RY; j++) for (let a = 0; a < RA; a++) {
      const q = j * RA + a;
      if (radial[q]) continue;
      let s = 0, n = 0;
      for (const w of [j * RA + ((a + 1) % RA), j * RA + ((a + RA - 1) % RA), (j + 1) * RA + a, (j - 1) * RA + a]) if (radial[w]) { s += radial[w]; n++; }
      if (n) radial[q] = s / n;
    }
    for (let q = 0; q < radial.length; q++) if (!radial[q]) radial[q] = 0.08;
  }
  function headR(a, y) {
    const fa = (((a / (Math.PI * 2)) * RA) % RA + RA) % RA, fy = Math.max(0, Math.min(RY - 1.001, ((y - RY0) / (RY1 - RY0)) * (RY - 1)));
    const i = Math.floor(fa), j = Math.floor(fy), u = fa - i, v = fy - j, i2 = (i + 1) % RA;
    return mix(mix(radial[j * RA + i], radial[j * RA + i2], u), mix(radial[(j + 1) * RA + i], radial[(j + 1) * RA + i2], u), v);
  }

  // ---------- helmet shapes ----------
  let B = null;
  const col = (h) => { const c = new T.Color(h); return [c.r, c.g, c.b]; };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function vtx(p, n, c, k, w, o) { B.p.push(p[0], p[1], p[2]); B.n.push(n[0], n[1], n[2]); B.c.push(c[0], c[1], c[2]); B.k.push(k, w, o); }
  function tri(a, b, c, c0, k, o) {
    let n = unit(cross(sub(b, a), sub(c, a)));
    const m = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
    if (dot(n, sub(m, o)) < 0) { n = n.map((v) => -v); const t = b; b = c; c = t; }
    for (const p of [a, b, c]) vtx(p, n, c0, k, 0, 0.95);
  }
  function quad(a, b, c, d, c0, k, o) { tri(a, b, c, c0, k, o); tri(a, c, d, c0, k, o); }
  /** A flat band along a path; `out` gives the outward direction. */
  function band(pts, out, w, t, c0, k) {
    const S = pts.map((p, i) => {
      const d = unit(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
      const s = unit(cross(d, out[i])), n = unit(cross(s, d));
      const ww = (typeof w === 'function' ? w(i / (pts.length - 1)) : w) / 2;
      return [add(add(p, s, ww), n, t), add(add(p, s, -ww), n, t), add(add(p, s, -ww), n, -t), add(add(p, s, ww), n, -t)];
    });
    for (let i = 0; i < S.length - 1; i++) {
      const m = add(pts[i], sub(pts[i + 1], pts[i]), 0.5);
      for (let e = 0; e < 4; e++) quad(S[i][e], S[i][(e + 1) % 4], S[i + 1][(e + 1) % 4], S[i + 1][e], c0, k, m);
    }
  }

  /** Outer radius of the shell at a height, for each of the directions. */
  function shellMap(P, K, stahl) {
    const A = 24, Y = 20, R = new Float32Array(A * Y);
    for (let t = 0; t < P.length; t += 9) {
      if (K[t] > 0.5 || (stahl && K[t + 1] > 0.79 && K[t + 1] < 0.81)) continue;
      for (let u = 0; u <= 4; u++) for (let v = 0; v <= 4 - u; v++) {
        const p = u / 4, q = v / 4, r = 1 - p - q;
        const x = P[t] * p + P[t + 3] * q + P[t + 6] * r, y = P[t + 1] * p + P[t + 4] * q + P[t + 7] * r, z = P[t + 2] * p + P[t + 5] * q + P[t + 8] * r - 0.008;
        const j = Math.round(((y - 0.1) / 0.09) * (Y - 1));
        if (j < 0 || j >= Y) continue;
        const a = ((Math.round((Math.atan2(x, z) / (Math.PI * 2)) * A) % A) + A) % A;
        R[j * A + a] = Math.max(R[j * A + a], Math.hypot(x, z));
      }
    }
    for (let pass = 0; pass < 6; pass++) for (let j = 0; j < Y; j++) for (let a = 0; a < A; a++) {
      const q = j * A + a;
      if (!R[q]) R[q] = Math.max(R[j * A + ((a + 1) % A)], R[j * A + ((a + A - 1) % A)]);
    }
    return (a, y) => {
      const fa = (((a / (Math.PI * 2)) * A) % A + A) % A, fy = Math.max(0, Math.min(Y - 1.001, ((y - 0.1) / 0.09) * (Y - 1)));
      const i = Math.floor(fa), j = Math.floor(fy), u = fa - i, v = fy - j, i2 = (i + 1) % A;
      return mix(mix(R[j * A + i], R[j * A + i2], u), mix(R[(j + 1) * A + i], R[(j + 1) * A + i2], u), v);
    };
  }

  const maps = new WeakMap();
  function shellOf(P, K, stahl) {
    if (!D.FPTankEase || !D.FPTankEase.on()) return shellMap(P, K, stahl);
    let m = maps.get(P);
    if (!m || m.K !== K || m.stahl !== stahl) maps.set(P, (m = { K, stahl, R: shellMap(P, K, stahl) }));
    return m.R;
  }
  function build(stock, nat, hi) {
    const S = HELMS[nat][hi], stahl = nat === 'ger';
    const P = stock.attributes.position.array, N = stock.attributes.normal.array, C = stock.attributes.color.array, K = stock.attributes.kitA.array;
    const R = shellOf(P, K, stahl);
    B = { p: [], n: [], c: [], k: [] };
    const ph = hash(nat + hi) / 4294967296 * 6;
    const dents = [];
    for (let d = 0; d < S.dent; d++) {
      const a = (d % 2 ? -1 : 1) * (0.55 + d * 0.7 + 0.2 * Math.sin(ph + d)), y = 0.145 + 0.02 * Math.sin(ph * 2 + d * 3);
      const r = R(a, y);
      dents.push([Math.sin(a) * r, y, Math.cos(a) * r + 0.008, 0.032 + 0.006 * d]);
    }
    const soft = S.st === CLOTH ? 0.004 : S.st === NET || S.st === SCRIM ? 0.002 : 0;
    const ct = Math.cos(S.tilt), st = Math.sin(S.tilt), cb = Math.cos(0.06), sb = Math.sin(0.06);
    const place = (x, y, z) => {
      // Tipped back a little about the head, and to one side.
      const yy = y - 0.08, y2 = yy * cb + z * sb, z2 = z * cb - yy * sb;
      return [x * ct - y2 * st, x * st + y2 * ct + 0.08 + LIFT, z2];
    };
    const turn = (x, y, z) => { const y2 = y * cb + z * sb, z2 = z * cb - y * sb; return [x * ct - y2 * st, x * st + y2 * ct, z2]; };
    for (let i = 0; i < P.length; i += 3) {
      let p = [P[i], P[i + 1], P[i + 2]], n = [N[i], N[i + 1], N[i + 2]];
      if (K[i] > 2.5) {
        // The liner keeps its place and closes the gap under the lifted shell.
        if (p[1] > 0.07) p[1] = 0.07 + (p[1] - 0.07) * 1.15;
        const lr = Math.hypot(p[0], p[2] - 0.005), la = Math.atan2(p[0], p[2] - 0.005);
        if (lr > 1e-4 && p[1] < 0.11) {
          const lim = Math.min(headR(la, p[1]), headR(la - 0.2, p[1]), headR(la + 0.2, p[1]), headR(la, p[1] + 0.01), headR(la, p[1] - 0.01)) - 0.008;
          const k = mix(Math.min(1, lim / lr), 1, sm((p[1] - 0.095) / 0.015));
          p[0] *= k; p[2] = 0.005 + (p[2] - 0.005) * k;
        }
        vtx(p, n, [C[i], C[i + 1], C[i + 2]], K_LINER, 0, 0.5);
        continue;
      }
      let w = K[i + 1], dent = 0;
      for (const d of dents) {
        const q = sub(p, d), r2 = dot(q, q) / (d[3] * d[3]);
        if (r2 > 4) continue;
        const g = Math.exp(-r2 * 1.5);
        dent = Math.max(dent, g);
        p = add(p, n, -0.007 * g);
        const t = sub(q, n.map((v) => v * dot(q, n)));
        n = unit(add(n, t, (-0.6 * g) / d[3]));
      }
      if (soft) {
        const a = Math.atan2(p[0], p[2]);
        p = add(p, n, soft * (1 + 0.5 * Math.sin(a * 5 + ph) * Math.sin(p[1] * 60 + ph)) * (1 - 0.5 * w));
      }
      if (!stahl && S.dent > 1 && w > 0.2) {
        const a = Math.atan2(p[0], p[2]);
        p[1] -= 0.006 * w * Math.exp(-Math.pow(Math.atan2(Math.sin(a - ph * 0.3 - 0.8), cos0(a - ph * 0.3 - 0.8)) / 0.35, 2));
      }
      vtx(place(p[0], p[1], p[2]), turn(n[0], n[1], n[2]), [C[i], C[i + 1], C[i + 2]], K_SHELL + S.st, dent > 0.15 && w < 0.15 ? -dent : w, K[i + 2]);
    }
    const on = (a, y, o) => { const r = R(a, y) + o + soft; return place(Math.sin(a) * r, y, Math.cos(a) * r + 0.008); };
    const outAt = (a, y) => { const s = (R(a, y - 0.005) - R(a, y + 0.005)) / 0.01; return turn(...unit([Math.sin(a), s, Math.cos(a)])); };

    // The ends of the chin strap under the brim. The rest of it is drawn on the jaw.
    const leather = col(nat === 'ger' ? '#4a372a' : nat === 'usa' ? '#5e4432' : '#6a4c34');
    const web = col(nat === 'uk' ? '#7d7359' : '#70684f');
    const sc = S.web ? web : leather, sk = S.web ? K_WEB : K_STRAP;
    for (const sg of [-1, 1]) {
      const a = sg * 1.2, y = 0.09, r = headR(a, y) + 0.003;
      const p = [Math.sin(a) * r, y, Math.cos(a) * r + 0.005], q = place(sg * 0.098, stahl ? 0.085 : 0.1, 0.035);
      const o = [Math.sin(a), 0, Math.cos(a)];
      band([p, add(p, sub(q, p), 0.5), q], [o, o, o], 0.011, 0.0015, sc, sk);
    }

    if (S.gog) {
      const y = stahl ? 0.128 : 0.124, gp = [], go = [];
      for (let i = 0; i <= 24; i++) {
        const a = 0.42 + (i / 24) * (Math.PI * 2 - 0.84);
        gp.push(on(a, y, 0.003)); go.push(outAt(a, y));
      }
      band(gp, go, 0.014, 0.0016, col(nat === 'ger' ? '#4a4438' : '#5c5240'), K_WEB);
      for (const sg of [-1, 1]) {
        const a = sg * 0.27, c = on(a, y, 0.0), n = outAt(a, y), u = unit(cross([0, 1, 0], n)), v = cross(n, u);
        const ring = (r, h, i) => { const t = (i / 12) * Math.PI * 2; return add(add(add(c, n, h), u, Math.cos(t) * r * 1.25), v, Math.sin(t) * r * 0.78); };
        for (let i = 0; i < 12; i++) {
          quad(ring(0.02, -0.006, i), ring(0.02, -0.006, i + 1), ring(0.019, 0.009, i + 1), ring(0.019, 0.009, i), leather, K_STRAP, c);
          quad(ring(0.019, 0.009, i), ring(0.019, 0.009, i + 1), ring(0.016, 0.011, i + 1), ring(0.016, 0.011, i), col('#5e574a'), K_BUCKLE, c);
          const f = add(c, n, 0.0105);
          vtx(f, n, [0.05, 0.05, 0.05], K_GLASS, 0, 1);
          vtx(ring(0.016, 0.01, i), n, [0.05, 0.05, 0.05], K_GLASS, 1, 1);
          vtx(ring(0.016, 0.01, i + 1), n, [0.05, 0.05, 0.05], K_GLASS, 1, 1);
        }
      }
      band([on(-0.1, y, 0.008), on(0, y, 0.01), on(0.1, y, 0.008)], [outAt(0, y), outAt(0, y), outAt(0, y)], 0.01, 0.002, leather, K_STRAP);
    }
    if (S.scrim) {
      const cols = nat === 'ger' ? ['#65604e', '#56584a', '#6f6650'] : nat === 'usa' ? ['#746a4e', '#5b573f', '#7f7356'] : ['#807255', '#665e45', '#73654a'];
      for (let i = 0; i < 14; i++) {
        const a = ph + i * 2.4, y = 0.12 + 0.055 * ((i * 0.618) % 1);
        const wrap = Math.atan2(Math.sin(a), Math.cos(a));
        if (Math.abs(wrap) < 0.45 && y < 0.16) continue;
        const da = 0.4 * Math.cos(i * 1.7), dy = 0.025 * Math.sin(i * 1.7);
        const sp = [], so = [];
        for (let k = 0; k < 5; k++) {
          const t = k / 4 - 0.5, aa = a + da * t, yy = Math.min(0.178, Math.max(0.11, y + dy * t));
          sp.push(on(aa, yy, 0.004 + 0.0015 * Math.sin(k * 2 + i)));
          so.push(outAt(aa, yy));
        }
        band(sp, so, (t) => 0.011 + 0.003 * Math.sin(t * 5 + i) - 0.004 * Math.abs(2 * t - 1), 0.0012, col(cols[i % 3]), K_SCRIM);
      }
    }
    const g = new T.BufferGeometry();
    for (const v of B.p) if (!Number.isFinite(v)) throw new Error('bad helmet vertex');
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(B.p), 3));
    g.setAttribute('normal', new T.BufferAttribute(new Float32Array(B.n), 3));
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(B.c), 3));
    g.setAttribute('kitA', new T.BufferAttribute(new Float32Array(B.k), 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    g.userData.headgear = true;
    B = null;
    return g;
  }
  const cos0 = Math.cos;

  // ---------- per-draw values ----------
  let U = null, Z = null;
  const bodies = new WeakMap(), helms = new WeakMap(), nations = new WeakMap();
  let active = false;
  const NAMES = ['uHF0', 'uHF1', 'uHF2', 'uHF3'], HNAMES = ['uHG', 'uHG2', 'uHG3'];
  function send(r, m, names, vals) {
    const A = D.FPArmor;
    for (let i = 0; i < names.length; i++) {
      U[names[i]].value = vals[i];
      A.send(r, m, names[i], vals[i]);
    }
  }
  function check(r, m) {
    const p = r.properties && r.properties.get(m).currentProgram;
    if (p && p.diagnostics && p.diagnostics.runnable === false) { undo(); throw new Error('headgear shader failed'); }
  }
  function dress(m, helm) {
    if (!m || dressed.has(m)) return;
    const key = m.customProgramCacheKey && m.customProgramCacheKey();
    if (helm ? key !== 'ww1-helmet-kit' : key !== 'ww1-soldier-kit' && key !== 'ww1-soldier-kit-far') return;
    const was = m.onBeforeCompile, before = m.onBeforeRender, wasKey = m.customProgramCacheKey;
    m.onBeforeCompile = function (sh, r) {
      was.call(this, sh, r);
      if (undone) return;
      const f0 = sh.fragmentShader, v0 = sh.vertexShader;
      try {
        if (!U) initU(T);
        if (!U || !(helm ? shadeHelm(sh) : shadeFace(sh))) throw new Error('soldier shader anchors missing');
        for (const k of helm ? HNAMES : NAMES) sh.uniforms[k] = U[k];
      } catch (e) { sh.fragmentShader = f0; sh.vertexShader = v0; undo(); drop(e); }
    };
    dressedAll.push([m, wasKey]);
    m.onBeforeRender = function (r, s, c, g, o) {
      before.apply(this, arguments);
      if (!U || undone) return;
      try {
        check(r, this);
        const M = active ? (helm ? helms.get(o) : bodies.get(o)) : null;
        if (helm) send(r, this, HNAMES, M ? M.h : Z.h);
        else send(r, this, NAMES, M ? M.f : Z.f);
      } catch (e) { drop(e); }
    };
    dressed.add(m);
  }
  const dressed = new WeakSet(), dressedAll = [];
  let undone = false;
  /** Only after a failed shader: the plain one, under a key of its own. */
  function undo() {
    if (undone) return;
    undone = true;
    for (const [m, key] of dressedAll) {
      m.customProgramCacheKey = function () { return key.call(this) + '-plain'; };
      m.needsUpdate = true;
    }
  }
  function initU(three) {
    if (U || !three) return;
    U = {};
    for (const k of NAMES.concat(HNAMES)) U[k] = { value: null };
    const z4 = new three.Vector4(0, 0, 0, 0), z3 = new three.Vector3();
    Z = { f: [z4, z4, z4, z4], h: [z4, z4, z3] };
    NAMES.forEach((k, i) => (U[k].value = Z.f[i]));
    HNAMES.forEach((k, i) => (U[k].value = Z.h[i]));
  }

  // ---------- preparation ----------
  let geos = null;
  const stock = {}, made = {};
  /** Six helmets of one nation, from the shell soldierkit.js has already made for it. */
  const half = {};
  function issueFor(nat, end = Infinity) {
    if (geos[nat]) return true;
    const K = D.FPSoldierKit;
    let h = half[nat];
    if (!h) {
      let s = made[nat];
      if (!s && !K.shell) return true;
      if (!s) s = own(() => K.shell(SHELLS[nat]));
      if (!s.attributes.kitA || !s.attributes.color || s.index) throw new Error('unknown helmet');
      h = half[nat] = { s, list: [], tris: 0, bytes: 0 };
      if (performance.now() >= end) return false;
    }
    return own(() => {
      while (h.list.length < HELMS[nat].length) {
        const q = build(h.s, nat, h.list.length);
        h.tris += q.attributes.position.count / 3;
        for (const k in q.attributes) h.bytes += q.attributes[k].array.byteLength;
        h.list.push(q);
        if (h.list.length < HELMS[nat].length && performance.now() >= end) return false;
      }
      const was = h.s.attributes.position.count / 3;
      geos[nat] = h.list;
      delete half[nat];
      const n = api.stats.prepared;
      api.stats.prepared += 6;
      api.stats.tris = Math.round((api.stats.tris * n + h.tris - 6 * was) / api.stats.prepared);
      api.stats.kb += Math.round(h.bytes / 1024);
      return true;
    });
  }
  /** Carry on with the helmets for about `ms`. True once nothing is left to do. */
  function prepareSlice(three, ms, only) {
    if (!D.FPTankEase || !D.FPTankEase.on()) { prepare(three, only); return true; }
    const end = performance.now() + ms;
    if (!geos) { prepare(three, '-'); if (!geos || performance.now() >= end) return !geos; }
    prepare(three, only, end);
    return api.off || api.failed || !Object.keys(half).length && NATIONS.every((n) => (only && n !== only) || geos[n] || (!made[n] && !D.FPSoldierKit.shell));
  }
  function prepare(three, only, end = Infinity) {
    if (api.off || api.failed) return false;
    hook();
    if (three) T = three;
    if (!T) return false;
    const S = D.FPSoldiers, K = D.FPSoldierKit;
    try {
      if (!geos) {
        if (!S || !K || !K.ready || !K.ready() || !S.rig || !K.dress) return false;
        const owner = Object.keys(owners)[0] || 'player';
        own(() => {
          initU(T);
          if (!D.FPArmor || !D.FPArmor.send) throw new Error('no per-draw values');
          const rig = S.rig(owner, 'infantry'), g = rig.geo, body = rig.model.getObjectByName('soldierBody');
          if (!g || !g.index || g.index.count !== SOURCE || !g.attributes.kit || !body || !body.skeleton) throw new Error('unknown soldier body');
          if (!dressed.has(body.material)) throw new Error('soldier shader not prepared');
          const hm = rig.model.getObjectByName('helmet');
          if (!hm || !dressed.has(hm.material)) throw new Error('helmet shader not prepared');
          readHead(g, body.skeleton);
        });
        geos = {};
      }
      for (const nat of NATIONS) { if (only && nat !== only) continue; const had = !!geos[nat]; if (!issueFor(nat, end)) return false; if (made[nat]) stock[nat] = made[nat]; if (!had && end !== Infinity && !only && performance.now() >= end) return false; }
    } catch (e) { drop(e); return false; }
    return true;
  }
  const owners = {};
  const SHELLS = { usa: { helmet: '#4e4a38', kind: 'brodie' }, ger: { helmet: '#4b4e48', kind: 'stahl' }, uk: { helmet: '#55524a', kind: 'brodie' } };

  // ---------- wearing ----------
  const men = new WeakMap(), born = new WeakMap(), seen = new Set(), worn = [];
  const houses = new Set();
  let units = null, armed = false, hooked = false, frameNo = 0, outer = null;

  function houseOf(owner) {
    const c = new T.Color(D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9');
    return c.lerp(new T.Color('#6a5e4c'), 0.48).multiplyScalar(0.72);
  }
  function enlist(s, id, i) {
    let M = men.get(s);
    if (M) return M;
    if (!s.model) return null;
    const body = s.model.getObjectByName('soldierBody'), helm = s.model.getObjectByName('helmet');
    if (!body || !helm) return null;
    const b = born.get(s) || { nat: nations.get(body.material), owner: null };
    if (!HELMS[b.nat]) return null;
    if (helm.geometry !== stock[b.nat]) return null;
    const I = issue(b.nat, id, i), F = I.F, S = HELMS[b.nat][I.helm];
    const hs = houseOf(b.owner);
    const skin = SKIN[F[0]], hair = HAIR[F[1]], v = 0.95 + 0.1 * I.seed;
    M = {
      s, body, helm, I, geo: geos[b.nat][I.helm], was: null, at: 0,
      f: [new T.Vector4(skin[0] * v, skin[1] * v, skin[2] * v, 1), new T.Vector4(hair[0], hair[1], hair[2], S.web + 2 * S.loose), new T.Vector4(F[2], F[3], clamp(F[4] * 0.7 + I.wear * 0.3), I.seed), new T.Vector4(F[5], F[6], F[7], F[8])],
      h: [new T.Vector4(I.seed, I.wear, S.st, S.gog), new T.Vector4(hs.r, hs.g, hs.b, NATIONS.indexOf(b.nat)), new T.Vector3(hair[0], hair[1], hair[2])],
    };
    houses.add(M.h[1]);
    men.set(s, M);
    return M;
  }
  function wear(M, down) {
    if (M.helm.geometry !== stock[M.I.nat]) return;
    M.was = M.helm.geometry;
    M.f[0].w = down || M.s.lain ? 2 : 1;
    worn.push(M);
    M.helm.geometry = M.geo;
    bodies.set(M.body, M);
    helms.set(M.helm, M);
    const ff = (M.s.mates && M.s.mates[0].farFolk) || M.s.farFolk;
    if (ff && ff.light) api.stats.far++;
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
      active = true;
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
      for (const M of seen) {
        if (M.at === frameNo) continue;
        const root = M.s.holder.parent;
        if (!root || !root.parent) { seen.delete(M); houses.delete(M.h[1]); continue; }
        if (!root.visible) continue;
        wear(M, true);
        api.stats.fallen++;
      }
      api.stats.men = worn.length;
      api.stats.frames++;
    } catch (e) { drop(e); }
  }
  function end() {
    active = false;
    for (let i = 0; i < worn.length; i++) {
      const M = worn[i];
      if (M.helm.geometry === M.geo) M.helm.geometry = M.was;
      M.was = null;
      bodies.delete(M.body);
      helms.delete(M.helm);
    }
    worn.length = 0;
    if (U) {
      NAMES.forEach((k, i) => (U[k].value = Z.f[i]));
      HNAMES.forEach((k, i) => (U[k].value = Z.h[i]));
    }
  }
  function drop(e) {
    end();
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
    api.stats.men = api.stats.far = api.stats.fallen = 0;
  }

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
    const F = D.FPFarFolk, S = D.FPSoldiers, K = D.FPSoldierKit;
    if (hooked || !F || !S || !K || !K.body || !K.kit || !K.dress) return;
    hooked = true;
    const body = K.body, kit = K.kit, dr = K.dress, init = K.init, fr = F.frame, create = S.create;
    K.init = function (three) { T = T || three; return init.apply(this, arguments); };
    K.body = function (m, id) {
      const r = body.apply(this, arguments);
      try {
        dress(r, false);
        if (r) nations.set(r, id);
        if (K.far) { dress(K.far(r), false); if (K.far(r)) nations.set(K.far(r), id); }
      } catch (e) { drop(e); }
      return r;
    };
    K.kit = function (plain, helm) {
      const r = kit.apply(this, arguments);
      try { if (helm) dress(r, true); } catch (e) { drop(e); }
      return r;
    };
    K.dress = function (model, id, U0) {
      const r = dr.apply(this, arguments);
      try {
        const h = model.getObjectByName('helmet');
        if (h) {
          dress(h.material, true);
          if (HELMS[id] && dressed.has(h.material) && h.geometry && !h.geometry.userData.headgear) {
            made[id] = h.geometry;
            if (U0 && SHELLS[id] && (U0.helmet !== SHELLS[id].helmet || U0.kind !== SHELLS[id].kind)) throw new Error('unknown helmet shell');
          }
        }
      } catch (e) { drop(e); }
      return r;
    };
    F.frame = function (three, camera, u) {
      T = T || three; units = u; armed = true;
      return fr.apply(this, arguments);
    };
    wrap();
    const G = D.FPGrip;
    if (G && G.add) {
      const add = G.add;
      G.add = function () {
        const b = F.begin;
        const res = add.apply(this, arguments);
        if (F.begin !== b) wrap();
        return res;
      };
    }
    S.create = function (owner) {
      const s = create.apply(this, arguments);
      try { if (s && D.FPWW1 && D.FPWW1.nationOf) { born.set(s, { owner, nat: D.FPWW1.nationOf(owner) }); owners[owner] = true; } } catch (e) { drop(e); }
      return s;
    };
  }

  const api = {
    off, failed: false, LIFT, NATIONS,
    stats: { men: 0, far: 0, fallen: 0, frames: 0, prepared: 0, tris: 0, kb: 0, error: '' },
    prepare, prepareSlice, begin, end, drop,
    get worn() { return worn.length; },
    lookOf(nat, id, i) { return HELMS[nat] ? describe(issue(nat, id, i)) : null; },
    of(s) { const M = men.get(s); return M ? describe(M.I) : null; },
    _: {
      HELMS, FACES, shadeFace, shadeHelm, headR, issue, men: () => seen, geos: () => geos, stock: () => stock, wearing: (o) => bodies.has(o) || helms.has(o),
      frame(u) { units = u; armed = true; },
      /** Recolour every house flash; returns the way back. */
      house(r, g, b) { const was = [...houses].map((h) => [h, h.x, h.y, h.z]); for (const h of houses) h.set(r, g, b, h.w); return () => { for (const [h, x, y, z] of was) h.set(x, y, z, h.w); }; },
    },
  };
  D.FPHeadgear = api;
  hook();
})(typeof window !== 'undefined' ? window : globalThis);
