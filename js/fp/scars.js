/* global Dune2 */
/**
 * What is marked on each building's own walls: its number, stenciled into the
 * surface, and the scars of the fire it has taken. Both are drawn by the building
 * materials of js/fp/models.js, so they share the wall's relief, grime and light.
 * Presentation only; positions are in the model's frame.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null, U = null, NONE = null, rubble = null;

  const SCARS = 16, MARKS = 4;
  const ADV = 0.66; // width of one figure over its height
  const CW = 128, CH = 192, GW = 112, GH = 168;
  const shapes = new Map();
  const ledger = new WeakMap(); // game -> Map(id -> record)

  // ---------- stencil figures ----------

  function stencil() {
    const c = document.createElement('canvas');
    c.width = CW * 10; c.height = CH;
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, CH);
    g.font = 'bold 200px "DIN Alternate", "DIN Condensed", "Bahnschrift", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
    const capH = g.measureText('0').actualBoundingBoxAscent || 140;
    // Where the bridges of a stencil hold each counter in place, across the figure.
    const BRIDGE = { 0: [0], 2: [-0.02], 3: [0.02], 4: [0.02], 5: [0.04], 6: [0.04], 8: [0], 9: [-0.04] };
    for (let i = 0; i < 10; i++) {
      const s = String(i), q = g.measureText(s === '1' ? '4' : s), own = g.measureText(s);
      const gw = (q.actualBoundingBoxLeft + q.actualBoundingBoxRight) || 110;
      const ky = (GH - 8) / capH, kx = Math.min(ky * (GW / (GH * ADV)), (GW * 0.8) / gw);
      const shift = ((own.actualBoundingBoxLeft || 0) - (own.actualBoundingBoxRight || 0)) / 2;
      g.save();
      g.beginPath(); g.rect(i * CW, 0, CW, CH); g.clip();
      g.translate(i * CW + CW / 2, CH / 2 + GH / 2 - 4);
      g.scale(kx, ky);
      g.strokeStyle = g.fillStyle = '#fff';
      g.lineWidth = 7 / ky;
      g.strokeText(s, shift, 0); g.fillText(s, shift, 0);
      g.restore();
      g.fillStyle = '#000';
      for (const b of BRIDGE[i] || []) g.fillRect(i * CW + CW / 2 + b * GW - 5, 0, 10, CH);
      if (i === 7) g.fillRect(i * CW + CW * 0.5, CH * 0.3, CW * 0.5, 9);
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 8;
    t.colorSpace = THREE.NoColorSpace;
    return t;
  }

  // ---------- shading ----------

  const PARS = `
    uniform vec4 wState;            // hurt, scars, marks, time
    uniform vec4 wNum;              // value, figures
    uniform vec4 wMark[${MARKS * 3}];
    uniform vec4 wScar[${SCARS * 2}];
    uniform sampler2D tStencil;
    float wh(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float wn(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(wh(i), wh(i + vec2(1,0)), f.x), mix(wh(i + vec2(0,1)), wh(i + vec2(1,1)), f.x), f.y); }
    float wf(vec2 x){ return wn(x) * 0.5 + wn(x * 2.07 + 5.3) * 0.3 + wn(x * 4.31 + 1.7) * 0.2; }
    // Distance to the nearest border between broken pieces.
    float wcell(vec2 x){
      vec2 i = floor(x), f = fract(x); float a = 8.0, b = 8.0;
      for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
        vec2 o = vec2(float(k), float(j));
        vec2 r = o + vec2(wh(i + o), wh(i + o + 17.3)) * 0.8 + 0.1 - f;
        float d = dot(r, r);
        if (d < a) { b = a; a = d; } else if (d < b) b = d;
      }
      return sqrt(b) - sqrt(a);
    }
    vec3 wGlow = vec3(0.0); vec3 wTilt = vec3(0.0); float wFlat = 0.0; float wShade = 1.0; float wPaint = 0.0;
    void wFrame(vec3 n, out vec3 t, out vec3 b){
      t = abs(n.y) > 0.8 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), n));
      b = cross(n, t);
    }`;

  /** Paint laid on before the wall's grime and sand. Needs col, detail, grit, fine, meso, px, gm. */
  const PAINT = `
    wPaint = 0.0;
    vec3 wDx = dFdx(vObj), wDy = dFdy(vObj); vec2 wGx = dFdx(gm), wGy = dFdy(gm);
    for (int i = 0; i < ${MARKS}; i++) {
      if (float(i) >= wState.z) break;
      vec4 A = wMark[i * 3], X = wMark[i * 3 + 1], Y = wMark[i * 3 + 2];
      vec3 rel = vObj - A.xyz, Z = cross(X.xyz, Y.xyz);
      float dz = dot(rel, Z);
      if (abs(dz) > 0.45 || dot(bN, Z) < 0.55) continue;
      vec2 m = vec2(dot(rel, X.xyz), dot(rel, Y.xyz)) / A.w;   // in figure heights
      vec2 half2 = vec2(X.w * 0.5 + 0.2, 0.68);
      vec2 e = abs(m) - half2;
      if (max(e.x, e.y) > 0.12) continue;
      float aa = max(px / A.w, 0.004);
      vec2 wm = m * A.w * 9.0 + float(i) * 13.0 + mod(wNum.x, 61.0);
      float wear = wf(wm * 0.8) * 0.65 + wn(wm * 5.0) * 0.35;
      float pits = textureGrad(tGrit, gm * 2.3 + 0.11, wGx * 2.3, wGy * 2.3).r - 0.5;
      // The brushed field behind the figures, ragged at its edges.
      float rag = (wn(wm * vec2(1.3, 2.1)) - 0.5) * 0.05 + (wn(wm * 6.0) - 0.5) * 0.02;
      float field = 1.0 - smoothstep(-aa, aa, max(e.x, e.y) + rag);
      float brush = wn(vec2(wm.x * 0.35, wm.y * 7.0));
      // Figures, each set down a touch unevenly.
      float fx = m.x / ${ADV.toFixed(3)} + wNum.y * 0.5;
      float slot = clamp(floor(fx), 0.0, wNum.y - 1.0);
      float pw = 1.0;
      for (int k = 0; k < 8; k++) if (float(k) < wNum.y - 1.0 - slot) pw *= 10.0;
      float dig = mod(floor((wNum.x + 0.5) / pw), 10.0);
      vec2 sc = vec2(${(CW / GW).toFixed(4)}, ${(CH / GH).toFixed(4)});
      vec2 jig = (vec2(wh(vec2(slot, wNum.x)), wh(vec2(slot + 9.0, wNum.x))) - 0.5) * 0.025;
      vec2 cell = (vec2(fx - slot - 0.5, m.y) + jig + pits * 0.02) / sc + 0.5;
      vec2 gs = vec2(1.0 / ${ADV.toFixed(3)}, 1.0) / (sc * vec2(10.0, 1.0) * A.w);
      float ink = textureGrad(tStencil, vec2((dig + clamp(cell.x, 0.01, 0.99)) / 10.0, clamp(cell.y, 0.01, 0.99)), vec2(dot(wDx, X.xyz), dot(wDx, Y.xyz)) * gs, vec2(dot(wDy, X.xyz), dot(wDy, Y.xyz)) * gs).r;
      ink *= step(abs(cell.x - 0.5), 0.5) * step(abs(cell.y - 0.5), 0.5);
      float fig = smoothstep(0.3, 0.7, ink + pits * 0.5 * near);
      // Flaked and scoured paint shows the wall through it.
      float hold = smoothstep(0.28, 0.46, wear + pits * 0.35 - max(0.0, max(e.x, e.y) + 0.12) * 0.8);
      hold = mix(0.85, hold, near);
      vec3 relief = mix(vec3(1.0), detail, 0.75) * (1.0 + grit.g * 0.5 + (meso - 0.5) * 0.25);
      vec3 ground = vec3(0.034, 0.032, 0.03) * relief * (0.8 + brush * 0.5);
      vec3 chalk = vec3(0.66, 0.62, 0.53) * relief * (0.85 + wear * 0.25);
      float fa = field * mix(0.62, 0.9, hold);
      col = mix(col, ground, fa);
      col = mix(col, chalk, fig * mix(0.35, 0.93, smoothstep(0.28, 0.4, wear + pits * 0.6 + (1.0 - near) * 0.2)));
      wPaint = max(fa, fig);
      break;
    }`;

  /** Battle damage over the finished surface. kind: 0 concrete, 1 sheet, 2 steel. */
  const DAMAGE = (kind) => `
    if (wState.x > 0.0 || wState.y > 0.0) {
      float hurt = wState.x;
      vec3 T0, B0; wFrame(bN, T0, B0);
      vec2 fp = vec2(dot(vObj, T0), dot(vObj, B0)) + vSeed;
      float above = smoothstep(0.75, 1.3, y);
      // Soot and scorch spreading over the whole building as it weakens.
      float sm = wf(vec2(sq.x * 0.3, y * 0.16 + sq.y * 0.12 * bTop) + 31.0);
      float grimeK = smoothstep(0.72 - hurt * 0.42, 0.95 - hurt * 0.4, sm + grit.g * 0.25) * smoothstep(0.1, 0.5, hurt);
      col *= mix(1.0, 0.25, grimeK * 0.9 * (0.35 + 0.65 * above));
      col *= 1.0 - hurt * 0.18;
      ${kind === 0 ? `
      // Cracks opening through the concrete.
      if (hurt > 0.15 && near > 0.0 && (!boxed || min(vBox.z, vBox.w) > 1.0)) {
        vec2 cp = fp * 0.75 + (vec2(wn(fp * 2.3), wn(fp * 2.3 + 9.0)) - 0.5) * 0.35 + (wn(fp * 11.0) - 0.5) * 0.04;
        float cr = wcell(cp);
        float zone = smoothstep(0.74 - hurt * 0.25, 0.82 - hurt * 0.25, wf(fp * 0.35 + 4.0));
        float crack = (1.0 - smoothstep(0.002, 0.008 + px * 0.8, cr)) * zone * near * smoothstep(0.15, 0.4, hurt) * above;
        col *= 1.0 - crack * 0.65;
      }
      // Edges knocked away.
      float bite = (1.0 - smoothstep(0.0, 0.1 + hurt * 0.7, edgeD + (wf(fp * 2.5) - 0.5) * 0.9 + grit.g)) * (boxed ? 1.0 : 0.0) * smoothstep(0.25, 0.8, hurt) * big;
      col = mix(col, mix(base, vec3(0.22, 0.2, 0.18), 0.7) * (0.6 + wn(fp * 30.0) * 0.5), smoothstep(0.3, 0.5, bite) * 0.7);` : kind === 1 ? `
      float scorch = smoothstep(0.62 - hurt * 0.3, 0.95 - hurt * 0.3, wf(fp * 0.7 + 8.0) + grit.g * 0.4) * smoothstep(0.2, 0.6, hurt);
      col = mix(col, vec3(0.06, 0.045, 0.035) * detail * (0.7 + wn(fp * 14.0) * 0.6), scorch * 0.7);
      bRust = max(bRust, scorch * 0.6);` : ''}

      for (int i = 0; i < ${SCARS}; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2], Q = wScar[i * 2 + 1];
        vec3 rel = vObj - S.xyz;
        float R = S.w;
        if (dot(rel, rel) > R * R * 16.0) continue;
        vec3 N = Q.xyz, T, B; wFrame(N, T, B);
        float along = dot(rel, N);
        float keep = (1.0 - smoothstep(R * 0.6, R * 1.3, abs(along))) * smoothstep(-0.1, 0.5, dot(bN, N));
        if (keep <= 0.0) continue;
        vec2 p = vec2(dot(rel, T), dot(rel, B)) / R;
        float sd = floor(Q.w), type = fract(Q.w) * 4.0;   // 0 bullets, 1 shell, 2 breach
        sd = mod(sd, 97.0);
        float r = length(p);
        float n1 = wf(p * 2.2 + sd), n2 = wn(p * 9.0 + sd * 1.7);
        float aa = clamp(px / R, 0.01, 0.3);
        if (type < 0.5) {
          // A burst of small-arms fire: a scatter of chips.
          if (r > 1.2) continue;
          vec2 gq = p * 3.2 + sd;
          vec2 ci = floor(gq);
          float hsh = wh(ci);
          vec2 o = fract(gq) - (0.3 + 0.4 * vec2(wh(ci + 3.1), wh(ci + 7.7)));
          float on = step(hsh, 0.75 - r * 0.6) * keep;
          float d = length(o) + (n2 - 0.5) * 0.08;
          float chip = (1.0 - smoothstep(0.16, 0.2 + aa * 3.0, d)) * on;
          float hole = (1.0 - smoothstep(0.05, 0.08 + aa * 3.0, d)) * on;
          col = mix(col, ${kind === 0 ? 'vec3(0.42, 0.39, 0.35) * (0.8 + n2 * 0.4)' : 'vec3(0.16, 0.15, 0.14)'}, chip * 0.8);
          col = mix(col, vec3(0.015), hole);
          continue;
        }
        float breach = step(1.5, type);
        vec2 dir = p / max(r, 1e-3);
        // Soot thrown out in rays and drawn up the wall.
        float rays = wn(dir * 3.0 + sd) * 0.6 + wn(dir * 8.0 + sd) * 0.4;
        float upright = 1.0 - step(0.6, abs(N.y));
        vec2 pp = vec2(p.x, p.y > 0.0 ? mix(p.y, p.y * 0.55, upright) : p.y * 1.2);
        float lick = wf(vec2(p.x * 3.0, p.y * 0.8) + sd + 3.0);
        float soot = (1.0 - smoothstep(0.6, 2.3, length(pp) + (n1 - 0.5) * 1.0 + (rays - 0.5) * 1.1 + (lick - 0.5) * 0.8)) * keep;
        soot *= (1.0 - smoothstep(3.0, 4.0, r)) * (0.75 + 0.25 * lick);
        col = mix(col, vec3(0.025, 0.022, 0.02) * (0.7 + n2 * 0.6), soot * (0.8 + breach * 0.12));
        wFlat = max(wFlat, soot * 0.4);
        if (r > 2.8) continue;
        float jag = wn(p * 5.0 + sd * 2.3);
        float rr = r + (n1 - 0.5) * 0.7 + (jag - 0.5) * 0.22 + (n2 - 0.5) * 0.12;
        float pit = (1.0 - smoothstep(0.95 - aa, 0.95 + aa, rr)) * keep;
        float deep = clamp(1.0 - rr / 0.95, 0.0, 1.0);
        ${kind === 0 ? `
        // Cracks wandering out from the hit.
        vec2 cq = p * 1.6 + (vec2(n1, wn(p * 3.0 + sd + 4.0)) - 0.5) * 0.8 + (n2 - 0.5) * 0.08;
        float crack = (1.0 - smoothstep(0.006, 0.02 + aa * 1.5, wcell(cq + sd))) * (1.0 - smoothstep(1.0, 2.4, r + (wn(p * 1.5 + sd + 9.0) - 0.5) * 1.4)) * keep * near;
        col *= 1.0 - crack * 0.75;
        // A dusting of powdered cement around the spall.
        float dusting = (1.0 - smoothstep(0.9, 1.6, rr + (jag - 0.5) * 0.6)) * keep * (1.0 - upright * step(0.0, p.y) * 0.6);
        col = mix(col, vec3(0.26, 0.23, 0.2), dusting * 0.18);
        // Spalled concrete: broken faces, scorched toward the middle.
        float lump = wcell(p * 7.0 + sd + n2 * 0.3);
        float agg = wn(p * 30.0 + sd) * 0.6 + wn(p * 13.0 + sd) * 0.4;
        vec3 raw = mix(base, vec3(0.22, 0.2, 0.18), 0.6) * (0.6 + agg * 0.75) * (0.82 + smoothstep(0.0, 0.3, lump) * 0.25);
        raw *= mix(0.85, 0.16, smoothstep(-0.05, 0.45, deep + (n1 - 0.5) * 0.35 + (jag - 0.5) * 0.2));
        float cr = 0.36 + breach * 0.2;
        float core = (1.0 - smoothstep(cr - aa, cr + 0.06 + aa, rr + (jag - 0.5) * 0.2)) * keep;
        vec3 inside = mix(raw, vec3(0.012, 0.011, 0.01), core * (0.8 + breach * 0.2));
        // Reinforcing bars across the breaches.
        vec2 bq = p * R + (n1 - 0.5) * 0.12;
        vec2 bar = abs(fract(bq / 0.3 + sd * 0.1) - 0.5) * 0.3;
        float rebar = (1.0 - smoothstep(0.012, 0.022 + px, min(bar.x, bar.y))) * core * breach * step(0.45, wn(p * 2.5 + sd + 5.0)) * near;
        inside = mix(inside, vec3(0.06, 0.035, 0.022), rebar);
        col = mix(col, inside, pit);
        wTilt += (T * -dir.x + B * -dir.y) * pit * (1.0 - deep * 0.6) * 0.8 + (T * (agg - 0.5) + B * (n2 - 0.5)) * pit * 0.9;
        wShade = min(wShade, 1.0 - pit * deep * 0.6);` : `
        float rebar = 0.0;
        // Torn sheet: scorched, buckled and holed.
        float cr = 0.38 + breach * 0.18;
        float tear = wn(dir * 2.2 + sd + 7.0) * 0.7 + wn(dir * 6.0 + sd) * 0.3;
        float core = (1.0 - smoothstep(cr - aa, cr + 0.03 + aa, r + (tear - 0.5) * 0.45 + (jag - 0.5) * 0.12)) * keep;
        float burnt = (1.0 - smoothstep(0.4, 1.3, rr + (n2 - 0.5) * 0.3)) * keep;
        vec3 torn = mix(vec3(0.09, 0.055, 0.035), vec3(0.035, 0.033, 0.031), smoothstep(0.3, 0.7, jag)) * detail * (0.6 + n1 * 0.8);
        col = mix(col, torn, burnt * 0.9);
        col = mix(col, vec3(0.008), core);
        wTilt += (T * dir.x + B * dir.y) * burnt * (1.0 - core) * (0.3 + (tear - 0.5)) * 0.8;`}
        wFlat = max(wFlat, pit);
        // Embers still glowing deep inside some breaches.
        if (breach > 0.5 && hurt > 0.5 && mod(sd, 2.0) < 1.0) {
          float fl = wf(vec2(p.x * 5.0 + sd, p.y * 4.0 - wState.w * 1.6));
          float heat = core * (1.0 - rebar) * smoothstep(0.45, 0.85, fl - (p.y + 0.15) * 0.9) * smoothstep(0.5, 0.85, hurt);
          wGlow += vec3(1.5, 0.3, 0.03) * heat * heat * 1.6;
        }
      }
      bSand *= 1.0 - wFlat;
    }`;

  /** Soot and burns for trim and fittings that use the plainer materials. */
  const TRIM = `
    if (wState.x > 0.0 || wState.y > 0.0) {
      float k = wState.x * 0.55 * (0.5 + wf(vObj.xy * 0.6 + vObj.z * 0.4));
      for (int i = 0; i < ${SCARS}; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2];
        if (fract(wScar[i * 2 + 1].w) < 0.1) continue;
        k = max(k, 1.0 - smoothstep(S.w * 0.6, S.w * 1.8, length(vObj - S.xyz)));
      }
      diffuseColor.rgb *= 1.0 - clamp(k, 0.0, 1.0) * 0.85;
    }`;

  /** Windows blown out around the hits. */
  const GLASS = `
    float gone = 0.0, burn = 0.0;
    if (wState.x > 0.0 || wState.y > 0.0) {
      vec2 gp = vec2(vObj.x + vObj.z, vObj.y);
      float pane = wh(floor(gp / vec2(0.9, 0.7)));
      gone = step(pane, wState.x * 0.9 - 0.1);
      for (int i = 0; i < ${SCARS}; i++) {
        if (float(i) >= wState.y) break;
        vec4 S = wScar[i * 2];
        float ty = fract(wScar[i * 2 + 1].w) * 4.0;
        if (ty < 0.5) continue;
        float d = length(vObj - S.xyz) / S.w;
        gone = max(gone, step(d, 2.2));
        if (ty > 1.5) burn = max(burn, 1.0 - smoothstep(0.8, 2.5, d));
      }
      float shard = step(0.72, wn(gp * 7.0)) * 0.5;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.004), gone * (1.0 - shard));
      gone *= 1.0 - shard;
      float fl = wf(vec2(gp.x * 3.0, gp.y * 3.0 - wState.w * 1.5));
      wGlow = vec3(0.6, 0.13, 0.015) * gone * burn * smoothstep(0.5, 0.85, wState.x) * smoothstep(0.35, 0.9, fl);
    }`;

  // ---------- per-building state ----------

  function state() {
    const v4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
    return { s: new THREE.Vector4(), num: new THREE.Vector4(), mark: v4(MARKS * 3), scar: v4(SCARS * 2) };
  }

  function init(three) {
    if (THREE) return;
    THREE = three;
    NONE = state();
    U = { wState: { value: NONE.s }, wNum: { value: NONE.num }, wMark: { value: NONE.mark }, wScar: { value: NONE.scar }, tStencil: { value: typeof document !== 'undefined' ? stencil() : null } };
  }

  // Which program each renderer has bound.
  const boundBy = new WeakMap();
  function bound(renderer) {
    const state = renderer.state;
    let B = boundBy.get(state);
    if (!B) {
      B = { program: null, gl: renderer.getContext() };
      const use = state.useProgram, reset = state.reset;
      state.useProgram = (p) => { B.program = p; return use(p); };
      state.reset = () => { B.program = null; return reset(); };
      boundBy.set(state, B);
    }
    return B;
  }

  /**
   * Hand one building's scars and number to the material all buildings share.
   * three.js uploads a standard material's uniforms only when the material changes
   * (`uniformsNeedUpdate` is for ShaderMaterial alone), so buildings drawn one after
   * another would all wear those of the first, and that one changes as the camera moves.
   */
  function bind(renderer, scene, camera, geometry, material) {
    send(this.worn || NONE, renderer, material);
  }

  /**
   * Every draw with a building material, bound or not. Concrete, buildings going up,
   * their scaffolding and moving machinery share these materials; left alone they
   * would wear the damage of whichever building happened to be drawn before them.
   */
  function bindAny(renderer, scene, camera, geometry, o) {
    if (o.onBeforeRender === bind) return;
    let W = o.worn;
    for (let q = o.parent; !W && q && !q.isScene; q = q.parent) W = q.gear;
    send(W || NONE, renderer, this);
  }

  /** Have every mesh drawn with material `m` wear its own damage. */
  function guard(m) { m.onBeforeRender = bindAny; return m; }

  /** What the moving machinery of a building wears: its soot, without scars or numbers laid out in the body's frame. */
  function gearOf(R) {
    return R.gear || (R.gear = { s: new THREE.Vector4(), num: NONE.num, mark: NONE.mark, scar: NONE.scar });
  }

  function send(W, renderer, material) {
    U.wState.value = W.s; U.wNum.value = W.num; U.wMark.value = W.mark; U.wScar.value = W.scar;
    const SH = D.FPShutters; if (SH) SH.send(W);
    if (!renderer || !renderer.state || (D.FPPrelink && D.FPPrelink.walking)) return;
    // With its program already bound, three.js may skip the upload: send these now.
    // Otherwise binding the program makes three.js upload everything itself.
    const B = bound(renderer), p = renderer.properties.get(material).currentProgram;
    if (!p || !p.program || B.program !== p.program) return;
    const S = p.getUniforms();
    S.setValue(B.gl, 'wState', W.s);
    if (SH) SH.send(W, S, B.gl);
    if (W.s.z > 0) { S.setValue(B.gl, 'wNum', W.num); S.setValue(B.gl, 'wMark', W.mark); }
    if (W.s.y > 0) S.setValue(B.gl, 'wScar', W.scar);
  }

  /** Give a material the shared uniforms. */
  function uniforms(sh) { Object.assign(sh.uniforms, U); }

  /** A copy of a plain material that also takes damage, for use on buildings only. */
  function worn(src, glass) {
    const m = src.clone();
    m.userData = Object.assign({}, src.userData);
    const before = src.onBeforeCompile, key = src.customProgramCacheKey();
    m.onBeforeCompile = (sh, r) => {
      before.call(src, sh, r);
      uniforms(sh);
      if (glass) {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;' + PARS)
          .replace('#include <color_fragment>', '#include <color_fragment>' + GLASS)
          .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - gone;')
          .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 1.0, gone);')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += wGlow;');
      } else {
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + PARS).replace('#include <roughnessmap_fragment>', TRIM + '\n#include <roughnessmap_fragment>');
      }
    };
    m.customProgramCacheKey = () => key + (glass ? '-worn-glass' : '-worn');
    return guard(m);
  }

  // ---------- the shape of a model ----------

  function shapeOf(key, obj) {
    if (shapes.has(key)) return shapes.get(key);
    const body = obj.getObjectByName('body');
    const list = [];
    let top = 0, ext = 0;
    for (const o of body.children) {
      const kind = o.material.userData.kind;
      const a = o.geometry.attributes.position.array;
      for (let i = 0; i < a.length; i += 9) {
        const ux = a[i + 3] - a[i], uy = a[i + 4] - a[i + 1], uz = a[i + 5] - a[i + 2];
        const vx = a[i + 6] - a[i], vy = a[i + 7] - a[i + 1], vz = a[i + 8] - a[i + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
        if (l < 1e-6) continue;
        const hi = Math.max(a[i + 1], a[i + 4], a[i + 7]);
        if (hi < 0.9) continue; // the foundation
        const solid = kind === 0 || kind === 1;
        if (solid && l > 2) top = Math.max(top, hi);
        ext = Math.max(ext, Math.abs(a[i]), Math.abs(a[i + 2]));
        const wide = l / Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz));
        list.push({ wide, t: a.subarray(i, i + 9), n: [nx / l, ny / l, nz / l], area: l / 2, kind: kind == null ? 3 : kind, solid });
      }
    }
    // Places a stray round may land: broad faces of the main masses.
    const faces = list.filter((f) => f.solid && f.area > 1.2 && f.n[1] > -0.2 && f.wide > 0.35);
    let total = 0;
    for (const f of faces) total += (f.w = f.area * (f.n[1] > 0.7 ? 0.5 : 1));
    const S = { list, faces, total, top: Math.max(top, 3), ext };
    shapes.set(key, S);
    return S;
  }

  /** First surface of a shape along a ray. */
  function cast(S, o, d, far) {
    let best = far || 1e9, hit = null;
    for (const f of S.list) {
      const n = f.n, dn = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
      if (dn > -1e-4) continue;
      const t = f.t;
      const ax = t[0], ay = t[1], az = t[2];
      const dist = ((ax - o[0]) * n[0] + (ay - o[1]) * n[1] + (az - o[2]) * n[2]) / dn;
      if (dist < 0 || dist >= best) continue;
      const px = o[0] + d[0] * dist - ax, py = o[1] + d[1] * dist - ay, pz = o[2] + d[2] * dist - az;
      const ux = t[3] - ax, uy = t[4] - ay, uz = t[5] - az, vx = t[6] - ax, vy = t[7] - ay, vz = t[8] - az;
      const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz;
      const wu = px * ux + py * uy + pz * uz, wv = px * vx + py * vy + pz * vz, den = uv * uv - uu * vv;
      const s = (uv * wv - vv * wu) / den, q = (uv * wu - uu * wv) / den;
      if (s < -1e-4 || q < -1e-4 || s + q > 1.0001) continue;
      best = dist; hit = f;
    }
    return hit && { p: [o[0] + d[0] * best, o[1] + d[1] * best, o[2] + d[2] * best], n: hit.n, kind: hit.kind, t: best };
  }

  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  /** Whether a struck point has wall on both sides of it, unlike a post or a corner. */
  function broad(S, h) {
    const t = Math.abs(h.n[1]) > 0.8 ? [1, 0, 0] : norm([h.n[2], 0, -h.n[0]]);
    const back = h.n.map((c) => -c);
    for (const k of [-0.9, 0.9]) {
      const q = cast(S, [0, 1, 2].map((i) => h.p[i] + t[i] * k + h.n[i]), back, 1.8);
      if (!q) return false;
    }
    return true;
  }

  /** A point somewhere on the outside of the building. */
  function anywhere(R, roof, side) {
    const S = R.shape, rnd = R.rnd;
    for (let k = 0; k < 40; k++) {
      let pick = rnd() * S.total, f = S.faces[S.faces.length - 1];
      for (const c of S.faces) if ((pick -= c.w) <= 0) { f = c; break; }
      if (!f) return null;
      if (roof != null && (f.n[1] > 0.7) !== roof && k < 30) continue;
      // Spread round the building.
      if (!roof && side != null && k < 28 && f.n[0] * Math.cos(side) + f.n[2] * Math.sin(side) < 0.6) continue;
      let a = rnd(), b = rnd();
      if (a + b > 1) (a = 1 - a), (b = 1 - b);
      const t = f.t, p = [0, 1, 2].map((i) => t[i] + (t[i + 3] - t[i]) * a + (t[i + 6] - t[i]) * b);
      if (p[1] < 2.0 && k < 34) continue;
      // Only what can be reached from outside.
      const out = norm([f.n[0], f.n[1] + 0.15, f.n[2]]);
      const from = [0, 1, 2].map((i) => p[i] + out[i] * 30);
      const h = cast(S, from, out.map((c) => -c), 31);
      if (!h || h.t < 29 || h.kind > 1) continue;
      if (k < 34 && !broad(S, h)) continue;
      // Not tucked away between two masses.
      if (k < 26 && Math.abs(f.n[1]) < 0.6 && [-0.8, 0.8].some((a) => {
        const c = Math.cos(a), s = Math.sin(a), d = [f.n[0] * c - f.n[2] * s, 0.1, f.n[0] * s + f.n[2] * c];
        return cast(S, [p[0] + f.n[0] * 0.3, p[1], p[2] + f.n[2] * 0.3], d, 8);
      })) continue;
      if (k < 34 && R.spots && R.spots.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1.8)) continue;
      if (k < 30 && R.scars.some((s) => Math.hypot(s.p[0] - p[0], s.p[1] - p[1], s.p[2] - p[2]) < 3)) continue;
      return h;
    }
    return null;
  }

  // ---------- records ----------

  function record(game, b, obj) {
    let L = ledger.get(game);
    if (!L) ledger.set(game, (L = new Map()));
    let R = L.get(b.id);
    if (R && R.type !== b.type) R = null;
    if (!R) {
      const T = D.FPFrame.TILE;
      R = { id: b.id, type: b.type, shape: shapeOf(b.type + b.tileW + 'x' + b.tileH, obj), W: state(), scars: [], rnd: rng(b.id + 7), marked: false, last: null, wait: 0, emit: 0, size: Math.min(1.15, 0.7 + Math.min(b.tileW, b.tileH) * T * 0.02), rev: 0 };
      L.set(b.id, R);
    }
    return R;
  }

  function pack(R) {
    R.scars.forEach((s, i) => {
      R.W.scar[i * 2].set(s.p[0], s.p[1], s.p[2], s.r);
      R.W.scar[i * 2 + 1].set(s.n[0], s.n[1], s.n[2], s.seed + s.type / 4 + 0.01);
    });
    R.W.s.y = R.scars.length;
    R.rev++;
  }

  function widen(R, s) {
    s.r = Math.min(s.max, s.r * 1.12);
    if (s.r > s.max * 0.97) s.type = 2;
    pack(R);
  }

  function add(R, h, type, r, most) {
    // Rounds landing on an old wound widen it.
    for (const s of R.scars) {
      if ((s.type === 0) !== (type === 0)) continue;
      if (Math.hypot(s.p[0] - h.p[0], s.p[1] - h.p[1], s.p[2] - h.p[2]) < s.r * 0.8) {
        if (type > 0) widen(R, s);
        return s;
      }
    }
    if (type > 0 && most != null) {
      // As many scars as the damage taken allows: one close by takes the blow.
      let n = 0, near = null, best = Infinity;
      for (const s of R.scars) {
        if (s.type === 0) continue;
        n++;
        const d = Math.hypot(s.p[0] - h.p[0], s.p[1] - h.p[1], s.p[2] - h.p[2]);
        if (d < best) (best = d), (near = s);
      }
      if (near && n >= most) { if (best < near.r * 2) widen(R, near); return near; }
    }
    if (R.scars.length >= SCARS) {
      let i = R.scars.findIndex((s) => s.type === 0);
      if (i < 0) {
        if (type === 0) return null;
        i = R.scars.findIndex((s) => s.type === 1);
        if (i < 0) i = 0;
      }
      R.scars.splice(i, 1);
    }
    const s = { p: h.p, n: h.n, kind: h.kind, type, r, max: r * 1.5, seed: 1 + Math.floor(R.rnd() * 90) };
    R.scars.push(s);
    pack(R);
    return s;
  }

  const shellR = (R, k) => (1.0 + R.rnd() * 0.45) * R.size * (k || 1);

  const hurtOf = (b) => Math.max(0, Math.min(1, 1 - b.hp / b.hpMax));
  const wantOf = (hurt) => (hurt <= 0.001 ? 0 : Math.min(13, Math.ceil(hurt * 15)));
  const SPARE = 3; // scars that seen hits may leave beyond what the damage taken calls for

  /** Keep the count of scars in step with the damage taken, seen or not. */
  function settle(R, b) {
    const hurt = hurtOf(b), mended = R.at != null && b.hp > R.at;
    R.at = b.hp;
    R.W.s.x = hurt;
    gearOf(R).s.x = hurt;
    const want = wantOf(hurt);
    let have = R.scars.filter((s) => s.type > 0).length;
    // Only repair takes scars away; more fire never does.
    if (mended && (have > want + SPARE || (want === 0 && R.scars.length))) {
      R.scars = want === 0 ? [] : R.scars.filter((s) => s.type > 0).slice(0, want);
      pack(R);
      have = R.scars.length;
    }
    let tries = 0;
    while (have < want && tries++ < 4) {
      const h = anywhere(R, have % 5 === 4, (have + R.id) * 1.5708);
      if (!h) break;
      add(R, h, 1, shellR(R));
      have++;
    }
    // The worst of the damage breaks through.
    const holes = hurt > 0.4 ? Math.min(4, 1 + Math.floor((hurt - 0.4) * 7)) : 0;
    let open = R.scars.filter((s) => s.type === 2).length;
    for (const s of R.scars) {
      if (open >= holes) break;
      if (s.type !== 1) continue;
      s.type = 2; s.r = Math.max(s.r, 1.4 * R.size); s.max = Math.max(s.max, s.r);
      open++;
      pack(R);
    }
    return have >= want || tries < 4;
  }

  // ---------- rubble ----------

  function rubbleKit() {
    if (rubble) return rubble;
    const g = new THREE.IcosahedronGeometry(1, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.75 + 0.5 * Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7));
      p.setXYZ(i, x * k * 1.2, y * k * 0.6, z * k);
    }
    g.computeVertexNormals();
    return (rubble = { g, m: new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }) });
  }

  const PER = 9;
  function lay(v, R) {
    if (v.rubble && v.rubble.spall) return; // js/fp/spall.js lays its own
    if (v.rubbleRev === R.rev) return;
    v.rubbleRev = R.rev;
    const piles = R.scars.filter((s) => s.type > 0 && s.n[1] < 0.6);
    if (!piles.length) { if (v.rubble) v.rubble.count = 0; return; }
    if (!v.rubble) {
      const K = rubbleKit();
      v.rubble = new THREE.InstancedMesh(K.g, K.m, SCARS * PER);
      v.rubble.name = 'rubble';
      v.rubble.receiveShadow = true;
      v.rubble.castShadow = true;
      v.rubble.frustumCulled = false;
      v.obj.add(v.rubble);
    }
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), at = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
    let n = 0;
    for (const s of piles) {
      const rnd = rng(s.seed * 31 + Math.round(s.p[0] * 10));
      const out = norm([s.n[0], 0, s.n[2]]);
      const count = s.type === 2 ? PER : 5;
      for (let i = 0; i < count; i++) {
        const o = 0.35 + rnd() * rnd() * 1.8, w = (rnd() - 0.5) * s.r * 2.2;
        const x = s.p[0] + out[0] * o - out[2] * w, z = s.p[2] + out[2] * o + out[0] * w;
        const floor = cast(R.shape, [x, s.p[1], z], [0, -1, 0], s.p[1]);
        const y = floor ? floor.p[1] : 0.8;
        const size = (0.07 + rnd() * rnd() * 0.28) * (s.type === 2 ? 1.3 : 1);
        M.compose(at.set(x, y + size * 0.3, z), q.setFromEuler(e.set(rnd() * 3, rnd() * 3, rnd() * 3)), sc.set(size, size, size * (0.7 + rnd() * 0.6)));
        v.rubble.setMatrixAt(n, M);
        const l = 0.6 + rnd() * 0.6;
        if (s.kind === 0) c.setRGB(0.24 * l, 0.2 * l, 0.155 * l); else c.setRGB(0.07 * l, 0.06 * l, 0.055 * l);
        v.rubble.setColorAt(n++, c);
      }
    }
    v.rubble.count = n;
    v.rubble.instanceMatrix.needsUpdate = true;
    if (v.rubble.instanceColor) v.rubble.instanceColor.needsUpdate = true;
  }

  // ---------- API ----------

  const api = {
    PARS, PAINT, DAMAGE, TRIM, init, uniforms, worn, guard,
    /** An undamaged state that wears only a number, for js/fp/buildsite.js. */
    stencil(spots, value) { if (!NONE) return null; const R = { W: state() }; api.number({ worn: R }, spots, value); return R.W; },

    /** Tie a building's view to its record and bring the damage up to date. */
    sync(game, b, v, dt) {
      if (b.type === 'concrete' || b.buildProgress < 1) return null;
      let R = v.worn;
      if (!R) {
        R = v.worn = record(game, b, v.obj);
        if (v.marks) api.number(v, v.marks, b.id);
        const body = v.obj.getObjectByName('body');
        for (const o of body.children) if (o.material.userData.worn) (o.worn = R.W), (o.onBeforeRender = bind);
        for (const c of v.obj.children) if (c.name === 'mover' || c.name === 'turret') c.gear = gearOf(R);
      }
      R.b = b;
      if (D.FPShutters) D.FPShutters.tend(game, b, R.W);
      R.W.s.w = (R.W.s.w + dt) % 600;
      // A fresh hit gets a moment to leave its own mark before one is made up.
      if (R.last !== b.hp) {
        if (R.last != null && b.hp < R.last && !R.wait) R.wait = 0.05;
        if (R.last == null || b.hp > R.last || (R.wait -= dt) <= 0) { R.wait = 0; if (settle(R, b)) R.last = b.hp; else if (R.last != null) R.wait = 0.01; }
      }
      lay(v, R);
      return R;
    },

    /** Stencil the building's number at its spots. */
    number(v, spots, value) {
      const R = v.worn;
      if (!R || R.marked) return;
      R.marked = true;
      R.spots = spots.map((s) => [s.m.elements[12], s.m.elements[13], s.m.elements[14]]);
      const digits = String(value).length;
      R.W.num.set(value, digits, 0, 0);
      const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
      spots.slice(0, MARKS).forEach((s, i) => {
        const h = Math.min(s.h, s.w / (digits * ADV)), e = s.m.elements;
        s.m.extractBasis(X, Y, Z);
        R.W.mark[i * 3].set(e[12], e[13], e[14], h);
        R.W.mark[i * 3 + 1].set(X.x, X.y, X.z, digits * ADV);
        R.W.mark[i * 3 + 2].set(Y.x, Y.y, Y.z, 0);
      });
      R.W.s.z = Math.min(MARKS, spots.length);
    },

    /** Where a ray in world space meets the building. */
    aim(v, o, d) {
      const R = v.worn;
      if (!R) return null;
      const c = v.obj.position;
      return cast(R.shape, [o.x - c.x, o.y - c.y, o.z - c.z], [d.x, d.y, d.z], 260);
    },

    /** Where a round fired from `from` (world) comes down on the building. */
    strike(v, from, heavy, spread) {
      const R = v.worn;
      if (!R) return null;
      const c = v.obj.position, S = R.shape;
      const o = [from.x - c.x, from.y - c.y, from.z - c.z];
      const l = Math.hypot(o[0], o[2]) || 1, sx = -o[2] / l, sz = o[0] / l;
      for (let k = 0; k < 8; k++) {
        const w = (Math.random() - 0.5) * S.ext * (spread || 1.1) * (1 - k / 8);
        const y = 1.6 + Math.random() * Math.max(0.5, Math.min(S.top, 9) - 2.2);
        const t = [sx * w, y, sz * w];
        // Artillery drops in from above.
        const src = heavy ? [o[0] * 0.5, o[1] + l * 0.45, o[2] * 0.5] : [o[0], Math.max(o[1], 2), o[2]];
        const h = cast(S, src, norm([t[0] - src[0], t[1] - src[1], t[2] - src[2]]));
        if (h && ((h.kind < 2 && broad(S, h)) || k > 5)) return h;
      }
      return anywhere(R);
    },

    /** Leave the mark of a round. kind: 'bullet', 'rocket' or 'shell'. */
    hit(v, h, kind, heavy) {
      const R = v.worn;
      if (!R || !h) return;
      if (kind === 'bullet') { if (Math.random() < 0.5) add(R, h, 0, 0.9 + Math.random() * 0.4); }
      else add(R, h, 1, shellR(R, kind === 'rocket' ? 0.75 : heavy ? 1.3 : 1), R.b ? wantOf(hurtOf(R.b)) + SPARE : null);
    },

    /** The world position just off a struck point. */
    world(v, h, off, out) {
      const c = v.obj.position;
      return out.set(c.x + h.p[0] + h.n[0] * off, c.y + h.p[1] + h.n[1] * off, c.z + h.p[2] + h.n[2] * off);
    },

    /** The breach that smokes, in world space. */
    vent(v, out) {
      const R = v.worn;
      if (!R) return null;
      const s = R.scars.find((q) => q.type === 2 && q.n[1] > 0.6) || R.scars.find((q) => q.type === 2);
      return s ? api.world(v, s, 0.8, out) : null;
    },

    /** Smoke from a badly hurt building seen from the ground. */
    smoke(v, fx, dt) {
      const R = v.worn;
      const own = R && fx.breach && fx.breach(v); // drawn by js/fp/breach.js
      if (!R || R.W.s.x < 0.5 || (R.emit -= dt) > 0) return;
      const hurt = R.W.s.x;
      R.emit = 0.3;
      const p = api.vent(v, new THREE.Vector3());
      if (p && own) fx.breach(v, p, hurt > 0.7 ? 0.6 : 0.4);
      else if (p) fx.burn(p.x, p.y, p.z, hurt > 0.7 ? 0.6 : 0.4);
    },
  };
  D.FPScars = api;
})(typeof window !== 'undefined' ? window : globalThis);
