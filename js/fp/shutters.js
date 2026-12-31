/* global Dune2 */
/**
 * Painted steel gates on the factories, seen from the tank. The closed gate used to be a black
 * panel with eight even bars. Here it is a sectional or roller gate of its own: pressed panels,
 * vision lights, a wicket door, hinges, a worn kick strip, a replaced section and the house's
 * colour. Neighbouring factories of one house wear different gates.
 *
 * Only the ground-view text of the steel shader is patched, in the same program. No geometry is
 * added. Sand, battle damage and rain lie over it, and the pattern rides up with the gate when a
 * vehicle rolls out. `D.FPShutters.off = true` or ?shutters=0 restores the black gate.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const LOOKS = ['sectional', 'roller', 'ribbed', 'braced', 'house'];
  const SITES = 6;
  const NONE = { x: 0, y: 0, z: 0, w: 0 };
  const U = {
    uShOn: { value: 1 }, uShA: { value: NONE }, uShB: { value: NONE },
    uShSites: { value: new Float32Array(SITES * 12) }, uShN: { value: 0 },
  };
  const stats = { built: 0, failed: 0, prepared: 0, refused: 0, late: 0, lifts: 0 };
  let broken = false, made = null, ticks = 0, linked = false, game = null, off = false;
  const skins = new Set(), books = new WeakMap(), sources = {};
  try { if (global.location && /[?&]shutters=0(&|$)/.test(global.location.search)) { off = true; U.uShOn.value = 0; } } catch (e) { /* stays on */ }

  const PARS = `
    uniform float uShOn; uniform vec4 uShA; uniform vec4 uShB; uniform vec4 uShSites[${SITES * 3}]; uniform float uShN;
    float shIn(float d, float px){ return smoothstep(-0.6 * px - 0.002, 0.6 * px + 0.002, d); }
    float shBox(vec2 p, vec2 h, float r){ vec2 q = abs(p) - h + r; return -(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r); }
    vec2 shOut(vec2 p, vec2 h){ vec2 q = abs(p) - h; return q.x > q.y ? vec2(sign(p.x), 0.0) : vec2(0.0, sign(p.y)); }
    // Even stripes of 0.5 duty, fading to their mean once a pixel covers them.
    float shStripe(float x, float w){
      float t = abs(fract(x) - 0.5) * 2.0, s = clamp(w * 2.0, 0.03, 1.0);
      return mix(smoothstep(0.5 - s * 0.5, 0.5 + s * 0.5, t), 0.5, smoothstep(0.3, 0.8, w));
    }
    // Vision light: rubber frame, the sky and the dim hall behind it. Returns its coverage.
    float shLight(vec2 p, vec2 h, float r, float px, vec2 v, float id, float dirt, inout vec3 c, inout vec2 n, inout float ro, inout float me){
      float d = shBox(p, h, r), k = shIn(d, px);
      if (k <= 0.0) return 0.0;
      vec2 o = shOut(p, h);
      float glass = shIn(d - 0.035, px);
      vec2 q = p - v * 0.05;
      float sky = smoothstep(-0.02, 0.06, q.y / h.y * 0.12 - v.y * 0.6 + 0.02);
      float roof = 0.75 + 0.25 * sin(q.x * 2.0 + id * 9.0);
      vec3 g = mix(vec3(0.025, 0.025, 0.025), vec3(0.1, 0.12, 0.14) * roof, sky);
      g += vec3(0.11, 0.075, 0.035) * (1.0 - smoothstep(0.0, 0.05, abs(q.y - h.y * 0.45))) * step(0.4, fract(id * 3.7));
      float bar = bsLine(p.x, 0.012, px) * step(0.25, h.x);
      float shade = 1.0 - 0.5 * (1.0 - smoothstep(0.0, 0.06, h.y - 0.035 - p.y));
      g = mix(g * shade, vec3(0.2, 0.16, 0.11), dirt * 0.25);
      if (id > 0.88) {
        // Boarded over with a steel plate.
        g = vec3(0.1, 0.095, 0.085) * (1.0 - dirt * 0.3);
        vec2 b = abs(p) - h + 0.07;
        g *= 1.0 - 0.5 * (1.0 - smoothstep(0.008, 0.014 + px, length(b)));
      }
      c = mix(c, mix(vec3(0.04, 0.038, 0.035), g, glass * (1.0 - bar)), k);
      n = mix(n, o * 0.5 * (1.0 - glass), k);
      ro = mix(ro, mix(0.8, id > 0.88 ? 0.6 : 0.14 + dirt * 0.4, glass), k);
      me = mix(me, 0.0, k);
      return k * glass;
    }`;

  const BODY = `
    float shOn = 0.0, shGlass = 0.0, shRust = 0.0, shDust = 0.0, shLow = 0.0;
    if (uShOn > 0.5 && boxed && abs(vPart.w) < 0.001 && vBox.z > 3.0 && abs(vBox.w - 0.225) < 0.035 && vBox.x * vBox.x < 40.0) {
      vec4 shA = uShA, shB = uShB;
      float shZ = 8.0;
      if (shA.x < 0.5) {
        for (int i = 0; i < ${SITES}; i++) {
          if (float(i) >= uShN) break;
          vec4 shS = uShSites[i * 3];
          if (abs(shS.x - vSeed.x) + abs(shS.y - vSeed.y) < 0.02) { shA = vec4(shS.z, 0.0, shS.w, uShSites[i * 3 + 1].w); shB = uShSites[i * 3 + 1]; shB.w = uShSites[i * 3 + 2].x; }
        }
      }
      float shW = shA.z, shH = shA.w;
      bool shBar = abs(tall - 0.08) < 0.006 && abs(vBox.w - 0.25) < 0.006;
      bool shLeaf = abs(tall - shH) < 0.02 && abs(vBox.w - 0.2) < 0.006 && abs(vPart.x - 0.8) < 0.02;
      if (shA.x > 0.5 && (shBar || shLeaf) && abs(vBox.z - shW) < 0.02 && abs(vObj.z - vBox.y - shZ - vBox.w) < 0.03 && abs(vObj.x - vBox.x) < 0.05) {
        shOn = 1.0;
        float shK = floor(shA.x + 0.5) - 1.0, shId = shB.w;
        vec2 shP = vec2(vBox.x, vObj.y - 0.8 - shA.y);
        vec2 shDx = dpx.xy, shDy = dpy.xy;
        float shPx = clamp(max(length(shDx), length(shDy)), 0.0015, 0.3);
        float shMid = 1.0 - smoothstep(0.015, 0.06, shPx), shNear = 1.0 - smoothstep(0.03, 0.12, shPx);
        vec2 shV = V.xy / max(V.z, 0.3), shL = L.xy / max(L.z, 0.25);
        float shLit = smoothstep(0.0, 0.2, L.z);
        vec4 shR = vec4(bh(vec2(shId, 1.7)), bh(vec2(shId, 5.3)), bh(vec2(shId, 8.1)), bh(vec2(shId, 13.9)));
        float shAge = 0.35 + 0.65 * shR.x, shSide = shR.y < 0.5 ? -1.0 : 1.0;
        vec3 shHouse = shB.rgb;

        vec3 shWa = textureGrad(tWear, shP * 0.11 + shId * 0.37, shDx * 0.11, shDy * 0.11).rgb;
        vec3 shWb = textureGrad(tWear, shP * 0.43 + shId * 0.61, shDx * 0.43, shDy * 0.43).rgb;
        vec3 shWc = textureGrad(tWear, shP * vec2(0.35, 0.03) + shId * 0.23, shDx * vec2(0.35, 0.03), shDy * vec2(0.35, 0.03)).rgb;
        vec3 shGn = textureGrad(tGrain, shP * 0.8 + shId, shDx * 0.8, shDy * 0.8).rgb - 0.5;
        vec3 shCn = textureGrad(tCast, shP * 0.22 + shId * 0.5, shDx * 0.22, shDy * 0.22).rgb - 0.5;
        float shMot = shWb.b - 0.5, shMac = shWa.b - 0.5;
        float shBlot = bn(shP * 0.8 + shId * 3.0) * 0.65 + bn(shP * 2.3 + shId) * 0.35;

        // Sections lie between the eight bars of the gate.
        float shPitch = shH * 0.65 / 5.6;
        float shRow = (shP.y - 0.5) / shPitch;
        float shI = clamp(floor(shRow), -1.0, 7.0);
        float shLo = shI < 0.0 ? 0.0 : 0.5 + shI * shPitch, shHi = shI < 0.0 ? 0.5 : shI > 6.5 ? shH : shLo + shPitch;
        float shUp = shP.y - shLo, shDn = shHi - shP.y, shTall = shHi - shLo;
        float shSec = bh(vec2(shI + 3.0, shId));
        float shCols = shW > 4.5 ? 8.0 : 6.0, shCw = 2.0 * shW / shCols;
        float shCx = (shP.x + shW) / shCw, shJ = clamp(floor(shCx), 0.0, shCols - 1.0);
        vec2 shC = vec2((shCx - shJ - 0.5) * shCw, shUp - shTall * 0.5);
        float shCell = bh(vec2(shJ, shI * 3.0 + shId));
        float shBays = shW > 4.5 ? 4.0 : 3.0, shBw = 2.0 * shW / shBays;
        float shBx = (shP.x + shW) / shBw, shBi = clamp(floor(shBx), 0.0, shBays - 1.0);
        float shBf = (shBx - shBi - 0.5) * shBw;

        vec3 shC0 = vec3(0.2, 0.21, 0.2);
        float shRo = 0.55, shMe = 0.08;
        if (shK < 0.5) shC0 = vec3(0.2, 0.2, 0.18);
        else if (shK < 1.5) { shC0 = vec3(0.26, 0.265, 0.265); shRo = 0.5; shMe = 0.4; }
        else if (shK < 2.5) shC0 = vec3(0.15, 0.165, 0.125);
        else if (shK < 3.5) shC0 = vec3(0.2, 0.17, 0.125);
        else shC0 = mix(shHouse, vec3(0.16, 0.155, 0.145), 0.25);
        vec3 shCol = shC0;
        vec2 shN = shGn.rg * 0.12 * shMid + shCn.rg * 0.22 * shNear;
        float shOcc = 1.0, shSun = 1.0, shEdge = 0.0, shRun = 0.0, shNew = 0.0;
        float shGlassK = 0.0;
        float shInner = step(-0.5, shI) * step(shI, 6.5);

        // A section or two that was replaced.
        float shRep = floor(shR.z * 3.0);
        if (abs(shI - shRep) < 0.5 && abs(shBi - floor(shR.w * shBays)) < 0.5) shNew = 1.0;
        if (shAge > 0.6 && abs(shI - 5.0) < 0.5 && abs(shBi - floor(shR.z * shBays)) < 0.5) shNew = 2.0;
        if (shK > 0.5 && shK < 1.5) shNew = 0.0;
        if (shNew > 0.5) {
          shCol = shNew < 1.5 ? vec3(0.17, 0.095, 0.065) : vec3(0.28, 0.285, 0.28);
          if (shK > 3.5 && shNew < 1.5) shCol = vec3(0.24, 0.24, 0.22);
          if (shNew > 1.5) { shMe = 0.45; shRo = 0.5; }
        }
        shCol *= 0.94 + 0.12 * shSec;

        // The house's colour.
        float shMark = 0.0;
        if (shK < 0.5) shMark = step(abs(shI - 2.0), 0.5);
        else if (shK < 1.5) shMark = step(abs(shI - 3.0), 1.0);
        else if (shK < 2.5) shMark = shIn(0.22 - abs(shP.y - shH * 0.55 - abs(shP.x) * 0.35 + 0.8), shPx);
        else if (shK < 3.5) shMark = max(shIn(0.55 - abs(shP.x * shSide - (shP.y - shH * 0.5) * 1.3), shPx), shIn(0.12 - abs(shP.x * shSide - (shP.y - shH * 0.5) * 1.3 - 0.85), shPx));
        else shMark = 0.0;
        shMark *= 1.0 - step(0.5, shNew);
        shCol = mix(shCol, shHouse, shMark);
        if (shK > 0.5 && shK < 1.5) { shMe = mix(shMe, 0.08, shMark); shRo = mix(shRo, 0.55, shMark); }
        if (shK > 3.5) shCol = mix(shCol, vec3(0.3, 0.28, 0.23), step(abs(shI - 4.0), 0.5) * (1.0 - step(0.5, shNew)) * shIn(0.06 - abs(shC.y), shPx));

        if (shK < 0.5 || shK > 3.5) {
          // Pressed panels.
          vec2 shHh = vec2(shCw * 0.5 - 0.09, shTall * 0.5 - 0.1);
          float shD = shBox(shC, shHh, 0.04);
          float shIn2 = shIn(shD, shPx) * shInner;
          float shBev = (1.0 - smoothstep(0.01, 0.045 + shPx, abs(shD - 0.02))) * shIn(shD + 0.01, shPx) * shInner;
          vec2 shO = shOut(shC, shHh);
          shN -= shO * shBev * 0.75 * shNear;
          shCol *= 1.0 - 0.1 * shIn2 + (shCell - 0.5) * 0.08 * shIn2; shCol *= 1.0 - 0.3 * bsLine(shD - 0.01, 0.008, shPx) * shInner;
          shOcc *= 1.0 - 0.25 * shBev;
          shSun *= 1.0 - 0.35 * shLit * shIn2 * (1.0 - smoothstep(0.0, 0.06, shD)) * max(dot(shO, shL), 0.0);
          shEdge = max(shEdge, shBev);
          shDust = shIn2 * (1.0 - smoothstep(0.0, 0.08, shC.y + shHh.y));
          float shLightRow = shK < 0.5 ? 3.0 : 3.0;
          if (abs(shI - shLightRow) < 0.5 && (shK < 0.5 || mod(shJ, 2.0) < 0.5 || shJ == 1.0)) {
            shGlassK = shLight(shC, vec2(shCw * 0.5 - 0.16, shTall * 0.5 - 0.13), shK < 0.5 ? 0.07 : 0.03, shPx, shV, shCell, 0.3 + shMac, shCol, shN, shRo, shMe);
          }
          if (abs(shI - shLightRow + 1.0) < 0.5) shRun = step(abs(shC.x), shCw * 0.5 - 0.16) * (1.0 - shDn / shTall);
        } else if (shK < 1.5) {
          // Rolled slats, three to a section.
          float shSp = shPitch / 3.0, shSl = shP.y / shSp, shSi = floor(shSl), shSf = fract(shSl);
          float shSk = 1.0 - smoothstep(0.025, 0.07, shPx);
          float shSr = bh(vec2(shSi, shId + 2.0));
          if (shSr > 0.86 && shMark < 0.5) shCol = shSr > 0.94 ? vec3(0.2, 0.1, 0.065) : vec3(0.31, 0.315, 0.31);
          shCol *= 1.0 + (shSr - 0.5) * 0.14 * shSk;
          shN.y += (shSf - 0.5) * 0.7 * shSk;
          float shGap = bsLine(min(shSf, 1.0 - shSf) * shSp, 0.007, shPx) * shSk;
          shCol *= 1.0 - 0.55 * shGap + (shSf - 0.5) * 0.12 * shSk;
          shOcc *= 1.0 - 0.4 * shGap;
          shEdge = shGap + (1.0 - smoothstep(0.0, 0.03, abs(shSf - 0.5) * shSp)) * 0.3 * shSk;
          shDust = (1.0 - smoothstep(0.1, 0.35, abs(shSf - 0.75))) * 0.4 * shSk;
          // Spangle of the zinc.
          shCol *= 1.0 + (bn(shP * 14.0) - 0.5) * 0.12 * (1.0 - smoothstep(0.01, 0.04, shPx)) * (1.0 - shMark);
          if (abs(shI - 2.0) < 0.5) {
            vec2 shQ = vec2(shC.x, shC.y);
            vec2 shQ2 = vec2(shQ.x - sign(shQ.x) * shCw * 0.2, shQ.y);
            shGlassK = shLight(shQ2, vec2(shCw * 0.13, 0.07), 0.05, shPx, shV, shCell, 0.35 + shMac, shCol, shN, shRo, shMe);
          }
          if (abs(shI - 1.0) < 0.5) shRun = 0.7 * (1.0 - shDn / shTall);
        } else if (shK < 2.5) {
          // Upright ribs between stiles.
          float shRp = 0.2, shRf = shP.x / shRp, shRk = 1.0 - smoothstep(0.02, 0.06, shPx);
          float shStile = shBw * 0.5 - abs(shBf);
          float shSt = shIn(0.07 - shStile, shPx);
          float shRib = bsRib(shRf), shSlope = (bsRib(shRf + 0.05) - bsRib(shRf - 0.05)) * 0.9;
          shN.x -= shSlope * shRk * (1.0 - shSt);
          shCol *= 1.0 + (shRib - 0.5) * 0.22 * shRk * (1.0 - shSt);
          shOcc *= 1.0 - 0.15 * (1.0 - shRib) * shRk * (1.0 - shSt);
          shSun *= 1.0 - 0.25 * shLit * (1.0 - shRib) * shRk * (1.0 - shSt) * min(abs(shL.x), 1.0);
          shCol *= 1.0 + (bh(vec2(shBi, shId + 7.0)) - 0.5) * 0.1;
          shCol *= 1.0 + 0.05 * shSt - 0.5 * bsLine(shStile, 0.01, shPx);
          shEdge = max(bsLine(shStile - 0.07, 0.012, shPx), shRib * 0.4 * shRk);
          shN.x += sign(shBf) * 0.4 * bsLine(shStile - 0.07, 0.015, shPx);
          if (abs(shI - 5.0) < 0.5) {
            shGlassK = shLight(vec2(shBf, shC.y), vec2(shBw * 0.5 - 0.25, shTall * 0.5 - 0.12), 0.02, shPx, shV, bh(vec2(shBi, shId)), 0.3 + shMac, shCol, shN, shRo, shMe);
          }
          if (abs(shI - 4.0) < 0.5) shRun = 1.0 - shDn / shTall;
        } else {
          // Plates braced across, with rivets.
          vec2 shQ = vec2(shBf, shC.y), shHh = vec2(shBw * 0.5 - 0.08, shTall * 0.5 - 0.08);
          float shD = shBox(shQ, shHh, 0.01);
          float shIn2 = shIn(shD, shPx) * shInner;
          float shDir = mod(shBi + shI, 2.0) < 0.5 ? 1.0 : -1.0;
          vec2 shDg = normalize(vec2(shHh.x, shHh.y * shDir)), shDp = vec2(-shDg.y, shDg.x);
          float shDd = dot(shQ, shDp);
          float shBr = shIn(0.05 - abs(shDd), shPx) * shIn2;
          shCol *= 1.0 - 0.3 * shIn2 * (1.0 - shBr); shCol *= 1.0 - 0.4 * bsLine(abs(shDd) - 0.055, 0.015, shPx) * shIn2;
          shN -= shOut(shQ, shHh) * 0.6 * bsLine(shD, 0.02, shPx) * shInner * shNear; shCol *= 1.0 - 0.35 * bsLine(shD - 0.015, 0.015, shPx) * shInner;
          shN += shDp * sign(shDd) * 0.6 * bsLine(abs(shDd) - 0.05, 0.015, shPx) * shIn2 * shNear;
          shOcc *= 1.0 - 0.25 * bsLine(shD, 0.02, shPx) * shInner;
          shSun *= 1.0 - 0.3 * shLit * shIn2 * (1.0 - shBr) * (1.0 - smoothstep(0.0, 0.07, abs(shDd) - 0.04)) * max(dot(shDp * sign(shDd), -shL), 0.0);
          shEdge = max(bsLine(shD, 0.015, shPx) * shInner, bsLine(abs(shDd) - 0.05, 0.012, shPx) * shIn2);
          shDust = shIn2 * (1.0 - smoothstep(0.0, 0.08, shQ.y + shHh.y));
          vec2 shRv = vec2(shBw * 0.5 - abs(shBf) - 0.04, (fract(shP.y * 6.0) - 0.5) / 6.0);
          float shRiv = (1.0 - smoothstep(0.012, 0.018 + shPx, length(shRv))) * shMid;
          shN += shRv * 25.0 * shRiv;
          shCol *= 1.0 - 0.2 * shRiv;
          shCol *= 1.0 - 0.5 * bsLine(shBw * 0.5 - abs(shBf), 0.008, shPx);
          if (abs(shI - 3.0) < 0.5 && (shBi == 1.0 || shBi == shBays - 2.0)) {
            shCol = mix(shCol, shC0, shIn(shBox(shQ, vec2(0.45, 0.14), 0.02), shPx));
            shGlassK = shLight(shQ, vec2(0.4, 0.09), 0.02, shPx, shV, shCell * 0.8, 0.3 + shMac, shCol, shN, shRo, shMe);
          }
        }

        // Seams between bays and the shade each bar casts.
        float shSeam = bsLine(shBw * 0.5 - abs(shBf), 0.008, shPx) * step(abs(shP.x), shW - 0.2);
        if (shK < 0.5 || shK > 3.5) shCol *= 1.0 - 0.45 * shSeam;
        float shUnder = shI > 6.5 ? shH - shP.y : shDn - 0.04;
        if (!shBar) {
          float shCast = 0.1 * clamp(shL.y, 0.0, 2.0);
          shSun *= 1.0 - 0.6 * shLit * shIn(shCast - shUnder, shPx * 1.5 + 0.01) * step(shI, 6.5);
          shOcc *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.07, shUnder)) * step(shI, 6.5);
          shDust = max(shDust, (1.0 - smoothstep(0.0, 0.06, shUp - 0.04)) * step(-0.5, shI) * 0.6);
          shEdge = max(shEdge, 0.6 * (1.0 - smoothstep(0.0, 0.04, abs(shUp - 0.05))));
        } else {
          shCol = mix(shCol, shC0, 0.3) * 0.88;
          shN = shGn.rg * 0.15 * shMid;
          shEdge = 0.8;
          shGlassK = 0.0;
          shRo = 0.55;
        }

        // Hinges over the bars.
        if (shK < 0.5 || shK > 1.5) {
          float shHd = shP.y - 0.5 - clamp(floor(shRow + 0.5), 0.0, 7.0) * shPitch;
          float shHx = (fract(shBx + 0.5) - 0.5) * shBw;
          if (abs(shP.x) > shW - 0.5) shHx = abs(shP.x) - (shW - 0.3);
          vec2 shHq = vec2(shHx, shHd);
          float shHg = shIn(shBox(shHq, vec2(0.05, 0.11), 0.015), shPx);
          shCol = mix(shCol, vec3(0.07, 0.068, 0.062) * (1.0 + shMot), shHg);
          shN = mix(shN, shOut(shHq, vec2(0.05, 0.11)) * 0.3, shHg);
          shRo = mix(shRo, 0.5, shHg); shMe = mix(shMe, 0.4, shHg);
          shRun = max(shRun, (1.0 - smoothstep(0.01, 0.06, abs(shHx))) * step(shHd, -0.08) * (1.0 - smoothstep(0.1, 0.4, -shHd)) * step(0.45, bh(vec2(floor(shBx + 0.5), shI + shId))));
        }

        // Kick strip.
        float shKick = shIn(0.44 - shP.y, shPx);
        if (shKick > 0.0) {
          float shHz = shStripe((shP.x * shSide + shP.y) / 0.6, shPx * 1.4 / 0.6);
          vec3 shKc = mix(vec3(0.05, 0.047, 0.042), vec3(0.42, 0.26, 0.05), shHz);
          if (shK > 2.5 && shK < 3.5) shKc = vec3(0.12, 0.115, 0.105) * (1.0 + 0.15 * (bsRib((shP.x + shP.y) * 8.0) - 0.5) * shMid);
          float shKw = smoothstep(0.62, 0.7, shWb.g * 0.6 + shBlot * 0.4 + 0.08 * shAge);
          shCol = mix(shCol, mix(shKc, vec3(0.2, 0.19, 0.18), shKw * 0.7), shKick);
          shRo = mix(shRo, 0.6, shKick); shMe = mix(shMe, 0.1 + 0.3 * shKw, shKick);
          shEdge = max(shEdge, shKick * 0.5);
        }

        // Wicket door for the crew.
        if (shK < 0.5 || (shK > 1.5 && shK < 2.5) || shK > 3.5) {
          float shWx = shSide * (shW - shBw * 0.5);
          vec2 shWq = vec2(shP.x - shWx, shP.y - 1.25), shWh = vec2(0.48, 1.02);
          float shWd = shBox(shWq, shWh, 0.02);
          if (shBar && shWd > 0.0) discard;
          float shWk = shIn(shWd, shPx), shWf = shIn(shWd + 0.07, shPx);
          if (shWf > 0.0) {
            vec3 shWc0 = mix(shC0, shHouse, shK > 3.5 ? 0.0 : 0.85) * 0.92;
            if (shK > 3.5) shWc0 = vec3(0.19, 0.185, 0.17);
            vec2 shW1 = shWq + vec2(0.0, 0.45);
            float shWp = shBox(shW1, vec2(0.3, 0.4), 0.03);
            vec2 shWn = shGn.rg * 0.12 * shMid - shOut(shW1, vec2(0.3, 0.4)) * 0.6 * bsLine(shWp, 0.02, shPx) * shNear;
            vec3 shWcol = shWc0 * (1.0 - 0.06 * shIn(shWp, shPx));
            float shWr = 0.55, shWm = 0.08;
            float shWg = shLight(shWq - vec2(0.0, 0.5), vec2(0.2, 0.24), 0.04, shPx, shV, 0.3 + shR.w * 0.4, 0.3 + shMac, shWcol, shWn, shWr, shWm);
            // Handle and hinges.
            vec2 shHn = shWq - vec2(-shSide * 0.34, -0.1);
            float shHnd = shIn(shBox(shHn, vec2(0.035, 0.1), 0.01), shPx);
            shHnd = max(shHnd, shIn(shBox(shHn - vec2(shSide * 0.06, 0.03), vec2(0.08, 0.02), 0.01), shPx));
            float shHgs = shIn(shBox(vec2(shWq.x - shSide * 0.46, abs(shWq.y) - 0.65), vec2(0.04, 0.1), 0.01), shPx);
            shWcol = mix(shWcol, vec3(0.35, 0.34, 0.32), shHnd);
            shWcol = mix(shWcol, vec3(0.06), shHgs);
            shWm = mix(shWm, 0.6, shHnd);
            shWcol = mix(shWcol, vec3(0.15, 0.14, 0.13), shIn(-0.85 - shWq.y, shPx));
            shWcol *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.15, length(shHn))) * (1.0 - shHnd);
            shCol = mix(shCol, vec3(0.1, 0.095, 0.09), shWf * (1.0 - shWk));
            shCol = mix(shCol, shWcol, shWk);
            shCol *= 1.0 - 0.7 * bsLine(shWd, 0.012, shPx);
            shN = mix(shN, shWn, shWk);
            shRo = mix(shRo, shWr, shWk); shMe = mix(shMe, shWm, shWk);
            shGlassK = mix(shGlassK, shWg, shWf);
            shSun = mix(shSun, 1.0 - 0.4 * shLit * (1.0 - smoothstep(0.0, 0.06, shWh.y - shWq.y)), shWk);
            shOcc = mix(shOcc, 1.0, shWk);
            shEdge = mix(shEdge, bsLine(shWd, 0.03, shPx), shWf);
            shDust *= 1.0 - shWk; shRun *= 1.0 - shWk;
          }
        }

        // Faded paint, dents and scuffs where vehicles squeeze through.
        float shPaint = 1.0 - shGlassK;
        float shFade = smoothstep(0.35, 0.8, shBlot + shMac + 0.2 * shAge) * shAge;
        float shLum = dot(shCol, vec3(0.333));
        shCol = mix(shCol, vec3(shLum) * vec3(1.08, 1.02, 0.94) * 1.08, shFade * 0.3 * shPaint);
        shCol *= 1.0 + (shMot * 0.6 + shMac * 0.5 + shGn.b * 0.35) * shPaint;
        shRo += (shFade * 0.12 + shMot * 0.3) * shPaint;
        vec2 shDt = vec2(shP.x * 0.7 + shId, shP.y * 1.1);
        float shD0 = bn(shDt);
        float shDk = (1.0 - smoothstep(0.8, 2.2, shP.y)) * shPaint * shNear * shAge;
        shN += vec2(bn(shDt + vec2(0.1, 0.0)) - shD0, bn(shDt + vec2(0.0, 0.1)) - shD0) * 1.6 * shDk;
        float shSc = bn(vec2(shP.x * 1.8 + shId, shP.y * 16.0)) * bn(vec2(shP.x * 0.6, shP.y * 3.0 + shId));
        float shScuff = smoothstep(0.42, 0.6, shSc + (shWb.g - 0.5) * 0.4) * (1.0 - smoothstep(0.6, 1.8, shP.y)) * shPaint * shNear;
        shCol = mix(shCol, vec3(0.09, 0.085, 0.08), shScuff * 0.45);

        // Small chips along the edges.
        float shAa = 0.03 + shPx;
        float shCh = smoothstep(0.92 - shAa, 0.92 + shAa, shWb.g * 0.75 + shEdge * 0.14 + shAge * 0.12 + (shBlot - 0.5) * 0.2) * shPaint;
        shCh *= mix(0.6, 1.0, shMid) * (1.0 - 0.7 * step(0.5, shNew));
        shCol = mix(shCol, mix(vec3(0.3, 0.29, 0.27), vec3(0.14, 0.08, 0.05), step(0.55, shBlot)), shCh * 0.7);
        shMe = mix(shMe, 0.4, shCh * 0.5);

        // Rust bled from hinges and seams.
        float shSt2 = smoothstep(0.2, 0.6, shWc.r + (shBlot - 0.5) * 0.4) * smoothstep(0.35, 0.65, bn(vec2(shP.x * 1.3 + shId, shI * 1.7)));
        float shRs = clamp(shSt2 * (shRun * 0.7 + (1.0 - shDn / shTall) * 0.25 * shAge + (1.0 - smoothstep(0.0, 1.0, shP.y)) * 0.4), 0.0, 1.0);
        shRs *= shPaint * (0.5 + 0.6 * shAge) * (1.0 - 0.7 * step(0.5, shNew));
        shCol = mix(shCol, vec3(0.12, 0.075, 0.048) * (1.0 + shGn.b), shRs * 0.55);
        shRust = shRs * 0.6;

        // Guides at both sides and the shadow of the housing.
        float shGuide = shW - abs(shP.x);
        shOcc *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.25, shGuide));
        shCol *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.2, shGuide));
        float shHead = shH - shP.y - shA.y;
        shOcc *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.5, shHead));
        shSun *= 1.0 - 0.4 * shLit * (1.0 - smoothstep(0.1, 0.5, shHead));

        col = shCol;
        nb = vec2(dot(gT, vec3(1.0, 0.0, 0.0)) * shN.x, dot(gB, vec3(0.0, 1.0, 0.0)) * shN.y);
        bsR = shRo; bsM = shMe; bsOcc = shOcc; bsSun = shSun; bsSpec = 1.2;
        darkK = 1.0;
        shGlass = shGlassK;
        shLow = 1.0 - smoothstep(0.2, 1.6, shP.y);
        shDust *= shPaint * (0.6 + 0.6 * shAge);
        under = 9.0;
      }
    }`;

  const AT = '// What stands out from the wall around this point.';
  const RUST = 'bRust = smoothstep(0.97 - aa * 2.0, 1.03 + aa * 2.0, rustF) * 0.7 * (1.0 - darkK);';
  const MIX = 'col = mix(col, sandC, bSand);';
  const DULL = 'col *= mix(1.0, 0.45, clamp(max(wFlat, bSand * 0.6), 0.0, 1.0));';
  const put = (s, at, to) => { if (!s.includes(at)) throw new Error('shutters: missing ' + at); return s.replace(at, () => to); };

  function build(c) {
    if (made && made.was === c) return made.now;
    let now = put(c, AT, BODY + '\n' + AT);
    now = put(now, RUST, RUST + ' bRust = max(bRust, shRust);');
    now = put(now, MIX, 'if (shOn > 0.5) bSand = clamp(bSand * (0.5 + 0.5 * shLow) + shDust * 0.3, 0.0, 0.7) * (1.0 - shGlass * 0.7);\n' + MIX);
    now = put(now, DULL, 'col *= mix(1.0, 0.45, clamp(max(wFlat, bSand * 0.6), 0.0, 1.0) * (1.0 - shOn * (1.0 - wFlat)));');
    made = { was: c, now };
    stats.built++;
    return now;
  }

  /** G is the ground-view text of a building surface. Anything that does not fit comes back as it was. */
  function surface(G, name, m) {
    if (!G || name !== 'bsteel') return G;
    if (m) skins.add(m);
    if (broken) return G;
    try {
      if (typeof G.frag.common !== 'string' || !G.frag.common.includes('float bsRib(')) throw new Error('shutters: common');
      if (!stats.prepared && (!made || made.was !== G.frag.color_fragment)) stats.late++;
      const now = build(G.frag.color_fragment);
      linked = true;
      return Object.assign({}, G, { uniforms: Object.assign({}, G.uniforms, U), frag: Object.assign({}, G.frag, { common: G.frag.common + PARS, color_fragment: now }) });
    } catch (e) { fail(e); return G; }
  }

  // ---------- who wears what ----------
  const isFactory = (b) => !!b && (b.type === 'lightFactory' || b.type === 'heavyFactory');
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  function houseOf(owner) {
    let hex = '';
    try { hex = D.Seats && D.Seats.color ? D.Seats.color(owner) : ''; } catch (e) { hex = ''; }
    if (!/^#[0-9a-f]{6}$/i.test(hex)) hex = owner === 'player' ? '#4a90d9' : '#c0392b';
    const n = parseInt(hex.slice(1), 16), c = [lin((n >> 16) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)];
    const grey = [0.2, 0.17, 0.13], out = c.map((v, i) => v * 0.65 + grey[i] * 0.35);
    const l = out[0] * 0.3 + out[1] * 0.5 + out[2] * 0.2, k = 0.15 / Math.max(l, 0.03);
    return out.map((v) => Math.min(0.4, v * Math.min(k, 1.6) * 0.85));
  }
  const gateOf = (b) => {
    const T = (D.FPFrame && D.FPFrame.TILE) || 10;
    return { hw: b.tileW * T * 0.18, h: (b.type === 'heavyFactory' ? 7 : 5.5) * 0.7, z: b.tileH * T * 0.4 };
  };

  /** Each factory keeps its gate. A new one takes the first gate its neighbours do not wear. */
  function know(g) {
    if (!g || !g.buildings) return null;
    let B = books.get(g);
    if (!B) books.set(g, (B = { of: new Map(), n: -1, last: -1, sites: [] }));
    game = g;
    const list = g.buildings, last = list.length ? list[list.length - 1].id : 0;
    if (B.n === list.length && B.last === last) return B;
    B.n = list.length; B.last = last;
    const all = list.filter(isFactory);
    for (const b of all.slice().sort((p, q) => p.id - q.id)) {
      if (B.of.has(b.id)) continue;
      const used = new Array(LOOKS.length).fill(0);
      for (const o of all) {
        if (!B.of.has(o.id)) continue;
        const d = Math.hypot(o.tileX - b.tileX, o.tileY - b.tileY);
        used[B.of.get(o.id)] += (o.owner === b.owner ? 1 : 0.5) * (1 + 10 / (1 + d));
      }
      let k = 0;
      for (let i = 1; i < LOOKS.length; i++) if (used[i] < used[k] - 1e-6) k = i;
      B.of.set(b.id, k);
    }
    return B;
  }
  const look = (b) => {
    if (!isFactory(b)) return -1;
    const B = know(game);
    return B && B.of.has(b.id) ? B.of.get(b.id) : Math.abs(b.id | 0) % LOOKS.length;
  };
  const seedOf = (b) => 1 + ((Math.abs(b.id | 0) * 37) % 53) * 0.5;

  /** Factories going up have no record of their own yet. */
  function sites(B) {
    let n = 0;
    const A = U.uShSites.value;
    for (const b of game.buildings) {
      if (n >= SITES) break;
      if (!isFactory(b) || b.buildProgress >= 1) continue;
      const c = D.Entities.buildingCenter(b), x = D.FPFrame.toWorldX(c.x), z = D.FPFrame.toWorldZ(c.y), G = gateOf(b), h = houseOf(b.owner);
      const f = (v) => v - Math.floor(v), o = n * 12;
      A[o] = f(x * 0.0137) * 40; A[o + 1] = f(z * 0.0291) * 40; A[o + 2] = B.of.get(b.id) + 1; A[o + 3] = G.hw;
      A[o + 4] = h[0]; A[o + 5] = h[1]; A[o + 6] = h[2]; A[o + 7] = G.h;
      A[o + 8] = seedOf(b);
      n++;
    }
    U.uShN.value = n;
  }

  /** Ties the gate to the record js/fp/scars.js keeps of building `b`. */
  function tend(g, b, W) {
    if (broken) return;
    try {
      const B = know(g);
      if (isFactory(b) && W) {
        if (!W.shutter || W.shutter.owner !== b.owner || W.shutter.id !== b.id) {
          const G = gateOf(b), h = houseOf(b.owner), lift = W.shutter ? W.shutter.a.y : 0;
          W.shutter = { id: b.id, owner: b.owner, a: { x: look(b) + 1, y: lift, z: G.hw, w: G.h }, b: { x: h[0], y: h[1], z: h[2], w: seedOf(b) } };
        }
      }
      if (B && B.seen !== B.last + B.n * 1e5) { B.seen = B.last + B.n * 1e5; sites(B); }
      if (ticks++ % 30 !== 0) return;
      if (B) sites(B);
      if (linked && refused()) { stats.refused++; relink(); fail(new Error('shutters: program refused')); }
    } catch (e) { fail(e); }
  }
  function site(g) {
    if (broken) return;
    try { const B = know(g); if (B) sites(B); } catch (e) { fail(e); }
  }

  /** Before a building is drawn. `S` is set when three.js would skip the upload. */
  function send(W, S, gl) {
    const s = W.shutter;
    U.uShA.value = s ? s.a : NONE; U.uShB.value = s ? s.b : NONE;
    if (S && linked && !broken) { S.setValue(gl, 'uShA', U.uShA.value); S.setValue(gl, 'uShB', U.uShB.value); }
  }
  function lift(W, y) {
    if (!W || !W.shutter) return;
    W.shutter.a.y = y > 0 ? y : 0;
    stats.lifts++;
  }

  // ---------- ahead, off, fallback ----------
  function prepare(g) {
    if (broken) return false;
    try {
      const G = sources.bsteel && sources.bsteel();
      if (G) build(G.frag.color_fragment);
      stats.prepared++;
      site(g);
      return true;
    } catch (e) { fail(e); return false; }
  }
  function refused() {
    const dbg = D.FP && D.FP.debug && D.FP.debug(), r = dbg && dbg.renderer;
    if (!r || !r.info || !r.info.programs) return false;
    for (const p of r.info.programs) if (p.diagnostics && p.diagnostics.runnable === false && /surf-bsteel/.test(p.cacheKey) && !/-air|SH_PLAIN/.test(p.cacheKey) && !(D.FPTankEase && D.FPTankEase.on() && /-hand-hand/.test(p.cacheKey))) return true;
    return false;
  }
  function relink() {
    const all = new Set(skins), dbg = D.FP && D.FP.debug && D.FP.debug();
    if (dbg && dbg.scene) dbg.scene.traverse((o) => {
      const m = o.material;
      if (!m || !m.customProgramCacheKey) return;
      const key = m.customProgramCacheKey();
      if (/^surf-bsteel(-|$)/.test(key) && !/-air/.test(key)) all.add(m);
    });
    for (const m of all) { m.defines = Object.assign({}, m.defines, { SH_PLAIN: 1 }); m.needsUpdate = true; }
  }
  function fail(e) {
    stats.failed++;
    broken = true; made = null;
    U.uShOn.value = 0; U.uShA.value = NONE; U.uShN.value = 0;
    if (global.console) console.warn('shutters skipped', e);
  }

  D.FPShutters = {
    U, stats, LOOKS, sources, surface, prepare, know, look, tend, site, send, lift, fail,
    text: { pars: PARS, body: BODY, houseOf, gateOf, seedOf },
    get off() { return off; },
    set off(v) { off = !!v; U.uShOn.value = off || broken ? 0 : 1; },
    ready: () => (made ? 1 : 0),
    broken: () => broken,
    drop() { made = null; fail(new Error('shutters: dropped')); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
