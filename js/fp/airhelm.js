/* global Dune2 */
/**
 * Worn, painted steel helmets seen from the ornithopter.
 *
 * Each man wears the helmet he wears in the tank view (js/fp/headgear.js): a cloth cover,
 * hand-brushed camouflage, netting, scrim, smeared earth or dented paint, with dust and goggles.
 * His house is brushed on in one broad, worn, matte mark. Further off that paint spreads
 * over the shell, so that the houses stay as easy to tell apart as before.
 * The paint is unrolled from the crown, so that it does not stretch on the brim or the skirt.
 *
 * Only the paint changes. The shell, the kits, the poses and the muzzles stay where they are.
 * No draw call, triangle, vertex attribute or shader is added, and the full figure gains no varying.
 * `D.AirHelm.off = true` or ?airhelm=0 restores the plain helmet. Any error does the same.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const NATIONS = ['usa', 'ger', 'uk'];
  const NH = 6, NS = 32, NW = 4, NB = 17, STEP = 4;
  // Olive drab, field grey, khaki.
  const STEEL = { usa: '#4b4a2b', ger: '#4a4f44', uk: '#5f5438' };
  // Apparent distance at which the house paint begins to spread, and at which it covers the shell.
  const FAR0 = 24, FAR1 = 42;
  const BASE = 1 / Math.tan((35 * Math.PI) / 180);
  let off = false;
  try { off = new URLSearchParams(global.location.search).get('airhelm') === '0'; } catch (e) { off = false; }
  const never = off;
  let seed = 265;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  rnd.__own = true;
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  function dice(id, i) {
    const t = id + ':' + i;
    let h = 2166136261 ^ 265;
    for (let k = 0; k < t.length; k++) h = Math.imul(h ^ t.charCodeAt(k), 16777619);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  }
  const src = () => D.FPHeadgear;
  const usable = () => !never && !api.failed && !!src() && !src().off && !src().failed && !!src().lookOf && !!src()._ && !!src()._.shadeHelm && !!src()._.HELMS;

  // ---------- who wears what ----------
  /** The helmet of man i of squad id. The first two men wear what they wear in the tank view. */
  function helmOf(nat, id, i) {
    const K = src();
    if (!K || !K.lookOf || !K._ || !NATIONS.includes(nat)) return null;
    const used = [];
    let out = null;
    for (let j = 0; j <= i; j++) {
      let helm = K.lookOf(nat, id, j).helm;
      if (j >= 2) for (let s = 0; s < NH && used.includes(helm); s++) helm = (helm + 1) % NH;
      used.push(helm);
      if (j === i) {
        const L = K.lookOf(nat, id, i), I = K._.issue(nat, id, i), E = K._.HELMS[nat][helm];
        let wear = I.wear;
        if (j >= 2 && D.AirKit && D.AirKit.kitOf) {
          const k = D.AirKit.kitOf(nat, id, j);
          if (k) wear = [0.5, 0.3, 0.65, 0.9, 0.45, 0.75][k.wear] + 0.1 * dice(id, i);
        }
        out = { nat, helm, name: E.name, style: E.st, goggles: !!E.gog, seed: L.seed, wear, tone: dice(id, i) };
      }
    }
    return out;
  }
  const code = (h) => {
    const s = Math.min(NS - 1, Math.floor(h.seed * NS)), w = Math.min(NW - 1, Math.max(0, Math.floor((h.wear - 0.3) * 5.5)));
    return STEP * (1 + h.helm + NH * Math.max(0, NATIONS.indexOf(h.nat)) + NH * 3 * (s + NS * w));
  };
  function decode(v) {
    const c = Math.floor(v / STEP) - 1;
    if (c < 0) return null;
    const r = Math.floor(c / (NH * 3));
    return { helm: c % NH, nat: NATIONS[Math.floor(c / NH) % 3], seed: r % NS, wear: Math.floor(r / NS) % NW };
  }

  // ---------- the tank view's helmet paint ----------
  let text = null, table = null;
  const swap = (s, a, b) => {
    if (!s.includes(a)) throw new Error('flight helmet anchor missing: ' + a.slice(0, 40));
    return s.replace(a, () => b);
  };
  const rename = (s) => s
    .replace(/\bgIn\(/g, 'ahIn(').replace(/\bgBox\(/g, 'ahBox(').replace(/\bgLum\(/g, 'ahLum(')
    .replace(/\bhg(Hash|Net)\b/g, 'ah$1')
    .replace(/\btexture2D\(tWear,/g, 'textureGrad(ahWear, ').replace(/\btexture2D\(tGrain,/g, 'textureGrad(ahGrain, ')
    .replace(/\btextureLod\(tWear,/g, 'textureLod(ahWear,').replace(/\btextureLod\(tFold,/g, 'textureLod(ahFold,')
    .replace(/\buHG2\b/g, 'ahG2').replace(/\buHG3\b/g, 'ahG3').replace(/\buHG\b/g, 'ahG')
    .replace(/\bvKA\b/g, 'ahKA').replace(/\bvK\b/g, 'ahK');
  // textureGrad needs two gradients; they are found once for the whole helmet.
  const grads = (s) => s.replace(/textureGrad\((ah\w+), ([^)]*?)\* ([\d.]+)\)/g, 'textureGrad($1, $2* $3, ahDx * $3, ahDy * $3)');
  function extract() {
    const P0 = 'vec3 gB = vec3(0.0);', MID = 'vKA.z', H0 = 'if (kind < 0.5) {';
    const sh = { vertexShader: '', fragmentShader: P0 + MID + H0 };
    if (!src()._.shadeHelm(sh)) throw new Error('helmet shading missing');
    const f = sh.fragmentShader, a = f.indexOf(P0), b = f.indexOf(MID, a), c = f.indexOf('if (kind > 4.5) {', b), e = f.lastIndexOf('} else if (kind < 0.5) {');
    if (a < 0 || b < 0 || c < 0 || e < c) throw new Error('helmet shading missing');
    let pars = f.slice(a + P0.length, b).replace(/uniform vec[34] uHG[23]?;/g, '');
    let body = f.slice(c + 'if (kind > 4.5) {'.length, e);
    // Coarser netting, read from the air and gone before it can shimmer.
    pars = swap(pars, 'vec2 c = vec2(q.x + q.y, q.x - q.y) / 0.024;', 'vec2 c = vec2(q.x + q.y, q.x - q.y) / 0.05;');
    pars = swap(pars, 'vec2 f = abs(fract(c) - 0.5) * 0.024;', 'vec2 f = abs(fract(c) - 0.5) * 0.05;');
    pars = swap(pars, 'float e = clamp(px, 0.0012, 0.006);', 'float e = clamp(px * 0.9, 0.0015, 0.012);');
    pars = swap(pars, 'gIn(0.012 - f.x - 0.0024, e), gIn(0.012 - f.y - 0.0024, e)', 'gIn(0.025 - f.x - 0.0055, e), gIn(0.025 - f.y - 0.0055, e)');
    pars = swap(pars, 'mix(n, 0.36, smoothstep(0.0018, 0.006, px))', 'mix(n, 0.33, smoothstep(0.006, 0.016, px))');
    body = swap(body, 'float e = clamp(px, 0.0012, 0.012);', 'float e = clamp(px * 1.1, 0.0015, 0.025);');
    body = swap(body, 'vec2 hq = vec2(hp.x + hp.y * 0.55, hp.z - hp.y * 0.65) + hs * vec2(3.1, 1.7);', 'vec2 hq = ahQ0 + hs * vec2(3.1, 1.7);');
    body = swap(body, 'vec3 n1 = texture2D(tWear, hq * 2.6).rgb, n2 = texture2D(tWear, hq * 7.0).rgb;', 'vec3 n1 = texture2D(tWear, hq * 1.8).rgb, n2 = texture2D(tWear, hq * 3.0).rgb;');
    body = swap(body, 'float brush = sin((hq.x * 0.8 + hq.y) * 260.0 + n2.r * 6.0) * mid;', 'float brush = (n2.r - 0.5) * 2.0 * mid;');
    body = swap(body, 'atan(hp.x, hp.z - 0.008)', 'atan(hp.x + 1e-5, hp.z - 0.008)');
    body = swap(body, 'float stahl = step(0.5, nat) * step(nat, 1.5);', 'float stahl = ahStahl;');
    // Worn paint keeps its colour.
    body = swap(body, 'hc = mix(hc, vec3(gLum(hc)) * vec3(1.35, 1.3, 1.15), smoothstep(0.3, 0.8, n1.g) * 0.5);', 'hc = mix(hc, paint * 1.2, smoothstep(0.4, 0.8, n1.g) * 0.5);');
    body = swap(body, 'hc *= 1.08;', 'hc *= 1.05;');
    // Covers: khaki canvas, field grey cloth, hessian. Four panels, and no seams across the brim.
    body = swap(body, 'vec3 cc = nat < 0.5 ? vec3(0.165, 0.14, 0.09) : stahl > 0.5 ? vec3(0.15, 0.152, 0.128) : vec3(0.2, 0.155, 0.095);', 'vec3 cc = nat < 0.5 ? vec3(0.15, 0.12, 0.06) : nat < 1.5 ? vec3(0.13, 0.13, 0.095) : vec3(0.17, 0.125, 0.065);');
    body = swap(body, 'float seam = abs(sin(ang * 3.0 + hs * 3.0)) * length(hp.xz) * 0.5;', 'float seam = min(abs(ahQ0.x), abs(ahQ0.y)) + 0.05 * smoothstep(0.11, 0.13, length(ahQ0));');
    body = swap(body, 'hc = cc * (0.85 + 0.3 * n0.r) * (1.0 - 0.3 * gIn(seam - 0.0018, e) * mix(0.5, 1.0, mid));', 'ahSeam = gIn(seam - 0.006, e) * mix(0.5, 1.0, mid); hc = cc * (0.9 + 0.2 * n0.r) * (1.0 - 0.5 * ahSeam);');
    body = swap(body, 'hc *= 1.0 + 0.07 * cos(ang * 6.0 + hs * 6.0);', 'hc *= 1.0 + 0.14 * sign(ahQ0.x * ahQ0.y);');
    body = swap(body, 'gIn(abs(hp.y - cordY) - 0.002, e)', 'gIn(abs(hp.y - cordY) - 0.003, e)');
    body = swap(body, 'hc *= 1.0 - 0.35 * gIn(abs(hp.y - cordY)', 'hc *= 1.0 - 0.2 * gIn(abs(hp.y - cordY)');
    // Camouflage: ochre, brown, olive.
    body = swap(body, 'vec3 c1 = nat < 0.5 ? vec3(0.21, 0.165, 0.095) : stahl > 0.5 ? vec3(0.2, 0.15, 0.08) : vec3(0.2, 0.16, 0.095);', 'vec3 c1 = nat < 0.5 ? vec3(0.21, 0.15, 0.06) : nat < 1.5 ? vec3(0.21, 0.145, 0.06) : vec3(0.22, 0.16, 0.07);');
    body = swap(body, 'vec3 c2 = nat < 0.5 ? vec3(0.1, 0.065, 0.04) : stahl > 0.5 ? vec3(0.11, 0.065, 0.04) : vec3(0.09, 0.065, 0.045);', 'vec3 c2 = vec3(0.085, 0.048, 0.028);');
    body = swap(body, 'vec3 c3 = nat < 0.5 ? vec3(0.07, 0.085, 0.048) : stahl > 0.5 ? vec3(0.07, 0.095, 0.06) : vec3(0.068, 0.082, 0.05);', 'vec3 c3 = vec3(0.045, 0.06, 0.03);');
    body = swap(body, 'if (stahl > 0.5) {\n', 'if (nat > 0.5 && nat < 1.5) {\n');
    body = swap(body, '/ 0.085, iq = floor(q)', '/ 0.1, iq = floor(q)');
    body = swap(body, 'gIn((d2 - d1) * 0.042 - 0.0028, e)', 'gIn((d2 - d1) * 0.05 - 0.004, e)');
    body = swap(body, 'ln * mix(0.45, 0.8, mid)', 'ln * mix(0.45, 0.8, mid) * (1.0 - smoothstep(0.015, 0.04, px))');
    body = swap(body, 'float a1 = n0.r + 0.12 * sin(hq.x * 45.0 + hq.y * 35.0 + n0.g * 4.0)', 'float a1 = 0.5 + 0.16 * sin(hq.x * 34.0 + hq.y * 22.0 + n0.g * 4.0) + 0.5 * (n0.r - 0.5)');
    body = swap(body, 'a2 = n0.g + 0.1 * cos(hq.y * 45.0 - hq.x * 30.0)', 'a2 = 0.56 + 0.15 * cos(hq.y * 30.0 - hq.x * 26.0 + n0.r * 4.0) + 0.4 * (n0.g - 0.5)');
    body = swap(body, 'float s1 = 0.015 + e * 3.0;', 'float s1 = 0.02 + e * 4.0;');
    body = swap(body, 'hc = mix(under, cord, nt * 0.85);', 'hc = mix(under * 0.8, cord * 1.2, nt * 0.95);');
    body = swap(body, 'float sm1 = smoothstep(0.38, 0.56, n0.r * 0.7 + n0.g * 0.35 + 0.07 * sin(hq.x * 50.0 + n0.g * 5.0) + (n1.g - 0.5) * 0.1);', 'float sm1 = smoothstep(0.5, 0.6, 0.5 + 0.12 * sin(hq.x * 30.0 + hq.y * 20.0 + n0.g * 5.0) + 0.5 * (n0.r - 0.5) + (n1.g - 0.5) * 0.1);');
    body = swap(body, 'vec3(0.2, 0.15, 0.095) * (0.85 + 0.25 * n2.r), sm1 * 0.85', 'vec3(0.21, 0.15, 0.08) * (0.9 + 0.2 * n2.r), sm1 * 0.9');
    // The house mark goes on before the wear, so that the wear shows on it.
    body = swap(body, 'float flash = gIn(fd + (n2.g - 0.5) * 0.003, e) * (1.0 - 0.25 * smoothstep(0.6, 0.8, n2.r) * mid);', 'float flash = 0.0;');
    body = swap(body, 'hc = mix(hc, uHG2.rgb * (0.9 + 0.2 * n0.r), flash * 0.88);', 'hc = ahHouse(hc, nat, st, paint, n0, n1, n2, e, px, hq);');
    body = swap(body, 'float chip = smoothstep(0.97 - soft, 0.97 + soft, cv) * mix(0.4, 1.0, mid)', 'float chip = smoothstep(0.95 - soft, 0.95 + soft, cv) * mix(0.3, 0.7, mid)');
    body = swap(body, 'hc = mix(hc, hc * 1.25, smoothstep(0.7, 0.95, cv) * 0.4);', 'hc = mix(hc, hc * 1.08, smoothstep(0.7, 0.95, cv) * 0.4);');
    body = swap(body, 'hc = mix(hc, mix(vec3(0.16, 0.15, 0.14), vec3(0.11, 0.075, 0.05), rusty), chip * 0.75);', 'hc = mix(hc, mix(vec3(0.1, 0.095, 0.085), vec3(0.075, 0.05, 0.035), rusty), chip * 0.7);');
    body = swap(body, 'hc = mix(hc, vec3(0.24, 0.185, 0.12), du);', 'hc = mix(hc, vec3(0.17, 0.13, 0.075), du * 0.45);');
    body = swap(body, 'hc = mix(hc, vec3(0.24, 0.185, 0.12), smoothstep(0.5, 0.9, n1.g) * 0.25 * hw);', 'hc = mix(hc, vec3(0.17, 0.13, 0.075), smoothstep(0.5, 0.9, n1.g) * 0.12 * hw);');
    body = swap(body, 'hc *= (1.0 - 0.12 * dent) * (1.0 + 0.16 * stahl);', 'hc *= 1.0 - 0.12 * dent;');
    body = swap(body, 'if (!gl_FrontFacing) { o = paint * 0.8; gO *= 0.4; gR = 0.9; gS = 0.3; gM = 0.0; }', 'if (!gl_FrontFacing) { o = mix(paint, o, 0.6) * 0.8; gR = 0.9; gM = 0.0; }');
    pars = rename(pars);
    body = grads(rename(body)).replace(/\bdiffuseColor\.rgb/g, 'ahSteel0');
    if (/\buniform\b|\buHG|\btWear\b|\btGrain\b|\btFold\b|\bvKA?\b|texture2D/.test(pars + body)) throw new Error('helmet shading changed');
    return { pars, body };
  }

  function prepare() {
    if (!usable()) return true;
    if (text && table) return true;
    const t0 = performance.now();
    try {
      own(() => {
        text = text || extract();
        const L = [];
        for (const nat of NATIONS) {
          const H = src()._.HELMS[nat];
          if (!H || H.length !== NH) throw new Error('unknown helmets');
          for (const h of H) {
            if (!(h.st >= 0 && h.st <= 5)) throw new Error('unknown helmet');
            L.push(h.st, h.gog ? 1 : 0, h.dent || 0, h.scrim ? 1 : 0);
          }
        }
        table = new Float32Array(L);
        tableU.value = table;
        api.stats.prepared = 18; api.stats.bytes += table.byteLength;
      });
    } catch (e) { drop(e); } finally { api.stats.prepMs += performance.now() - t0; }
    return true;
  }

  // Unrolls the shell from the crown. The same length along the dome, the brim and the skirt.
  const UNROLL = `
    vec2 ahUnroll(vec3 p, float stahl) {
      vec2 q = p.xz - vec2(0.0, 0.01);
      float r = length(q);
      float top = stahl > 0.5 ? 0.2 : 0.185;
      float drop = max(top - p.y, 0.0);
      float arc = stahl > 0.5 ? 0.8 * r + 0.75 * drop : 0.9 * r + 0.4 * min(drop, 0.09);
      return q / max(r, 1e-4) * arc;
    }`;
  const HEAD = `
    uniform sampler2D ahWear; uniform sampler2D ahGrain; uniform sampler2D ahFold;
    uniform vec4 ahTable[18]; uniform vec3 ahSteel[3]; uniform float ahMask; uniform float ahShellK;
    vec4 ahG = vec4(0.0), ahG2 = vec4(0.0); vec3 ahG3 = vec3(0.04, 0.03, 0.02), ahK = vec3(0.0), ahKA = vec3(0.0);
    vec3 ahSide = vec3(0.0);
    vec2 ahDx = vec2(0.0), ahDy = vec2(0.0), ahQ0 = vec2(0.0);
    float ahMark = 0.0, ahAway = 0.0, ahRough = -1.0, ahMetal = 0.0, ahSpec = 1.0, ahSeam = 0.0, ahStahl = 0.0;
    float ahLum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
    float ahBox(vec2 p, vec2 c, vec2 h) { vec2 d = abs(p - c) - h; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
    float ahIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }
    ${UNROLL}
    // One broad mark for each house: a diamond, a shield or a wide bar.
    float ahCrown(vec2 p, float nat) {
      if (nat < 0.5) return (abs(p.x) * 0.95 + abs(p.y) * 0.9 - 0.17) * 0.75;
      if (nat < 1.5) return max(abs(p.x) - 0.145, max(p.y - 0.11, -p.y - 0.22 + abs(p.x) * 0.65));
      return ahBox(p, vec2(0.0, -0.005), vec2(0.19, 0.105)) - 0.005;
    }
    vec3 ahHouse(vec3 hc, float nat, float st, vec3 steel, vec3 n0, vec3 n1, vec3 n2, float e, float px, vec2 hq) {
      vec2 p = ahQ0;
      float ragged = (n0.r - 0.5) * 0.045 + (n1.g - 0.5) * 0.02;
      float m = ahIn(ahCrown(p, nat) + ragged, e * 1.3 + 0.002);
      float hw = ahG.y;
      // Brushed on by hand, rubbed through in patches.
      float rub = smoothstep(0.6, 0.85, n1.g * 0.6 + n2.r * 0.5) * (0.15 + 0.2 * hw);
      vec3 paint = max(vec3(0.0), mix(vec3(ahLum(ahSide)), ahSide, nat < 0.5 ? 1.35 : nat < 1.5 ? 1.15 : 1.22)) * (nat < 0.5 ? 0.95 : nat < 1.5 ? 0.92 : 0.88) * (1.0 + 0.12 * n0.r);
      float under = clamp(ahLum(hc) / max(ahLum(steel), 0.02), 0.4, 2.0);
      float cloth = st > 0.5 && st < 1.5 ? 1.0 : 0.0;
      if (st < 0.5) paint *= 0.92 + 0.12 * n1.r;
      else if (cloth > 0.5) paint = mix(paint, hc, 0.08) * (1.0 - 0.45 * ahSeam) * (1.0 + 0.13 * sign(p.x * p.y));
      else if (st < 2.5) paint = mix(paint * (0.55 + 0.45 * under), hc, 0.18 + 0.12 * smoothstep(1.5, 2.0, under));
      else if (st > 3.5 && st < 4.5) paint = mix(paint, hc, 0.45 * smoothstep(1.3, 1.9, under));
      vec3 o = mix(hc, paint, m * (0.95 - rub * (1.0 - ahAway)));
      if (st > 2.5 && (st < 3.5 || st > 4.5)) {
        float nt = ahNet(hq + (n0.rg - 0.5) * 0.02, px);
        o = mix(o, st > 4.5 ? vec3(0.07, 0.06, 0.04) : vec3(0.17, 0.145, 0.09), nt * m * 0.85);
      }
      ahMark = m;
      return o;
    }`;
  const fHead = () => HEAD.replace('float ahIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }', 'float ahIn(float d, float e) { return 1.0 - smoothstep(-e, e, d); }\n' + text.pars);

  const fBody = () => `
    vec3 ahShell(float cd, vec3 hp0, float px, float away, vec3 side, vec3 was, float farK, float farG, float farS) {
      float c0 = floor(cd + 0.5) + 0.5;
      float hi = floor(mod(c0, 18.0)), rest = floor(c0 / 18.0);
      float nat = floor((hi + 0.5) / 6.0), stahl = ahStahl;
      vec4 tb = ahTable[int(hi)];
      float hs = (mod(rest + 0.5, 32.0)) / 32.0, hw = 0.38 + 0.18 * mod(floor((rest + 0.5) / 32.0), 4.0), gone = floor((rest + 0.5) / 128.0) / 15.0;
      float st = tb.x, kind = 10.0 + st;
      ahG = vec4(hs, hw, st, tb.y);
      ahSide = side * 0.95; ahG2 = vec4(ahSide, nat);
      ahAway = away; ahMark = 0.0; ahSeam = 0.0;
      vec2 p = hp0.xz - vec2(0.0, 0.01);
      float r = length(p / vec2(1.0, 1.08));
      // From the position alone, so that the facets of the shell leave no marks.
      vec3 kn = normalize(vec3(p.x, max(hp0.y - 0.09, 0.01) * 1.2, p.y) + vec3(1e-4));
      if (stahl < 0.5) kn = normalize(mix(kn, vec3(0.0, 1.0, 0.0), smoothstep(0.105, 0.125, r)));
      float rim = stahl > 0.5 ? 1.0 - smoothstep(0.03, 0.05 + 0.05 * smoothstep(0.06, 0.12, hp0.z), hp0.y) : smoothstep(0.15, 0.165, r);
      float dent = 0.0, shade = 0.0;
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        if (fi > tb.z - 0.5) break;
        float a = (i == 1 ? -1.0 : 1.0) * (0.55 + fi * 0.7 + hs * 6.0);
        vec2 q = ahQ0 - vec2(sin(a), cos(a)) * (0.07 + 0.03 * fi);
        float g = exp(-dot(q, q) * 600.0);
        dent = max(dent, g);
        shade += g * clamp(q.y * 35.0, -1.0, 1.0);
      }
      ahKA = vec3(kind, rim > 0.15 ? rim * 0.6 : -dent * 0.6, 1.0);
      ahK = hp0 + vec3(0.0, ${(src().LIFT || 0).toFixed(3)}, 0.0);
      vec3 steel = ahSteel[int(nat)] * (nat < 0.5 ? 1.08 : nat < 1.5 ? 1.25 : 0.98);
      vec3 ahSteel0 = steel;
      float mid = 1.0 - smoothstep(0.004, 0.018, px);
      float gM = 0.0, gCloth = 0.0, gR = 0.8, gS = 1.0, gO = 1.0;
      vec3 gB = vec3(0.0), o = steel;
      { ${text.body} }
      float ang = atan(p.x + 1e-5, p.y), e = clamp(px * 1.1, 0.0015, 0.025);
      vec2 hq = ahQ0 + hs * vec2(3.1, 1.7);
      vec3 n0 = textureLod(ahWear, hq * 1.7, 1.5).rgb, n1 = textureGrad(ahWear, hq * 2.4, ahDx * 2.4, ahDy * 2.4).rgb;
      o *= 1.0 + 0.5 * shade * mid;
      if (stahl < 0.5) {
        // Dust settles where the brim meets the dome.
        float rg = (r - 0.115) / 0.015, ring = exp(-rg * rg);
        o *= 1.0 - 0.12 * ring;
        o = mix(o, vec3(0.16, 0.12, 0.07), ring * (0.1 + 0.15 * hw));
      } else {
        vec2 lug = vec2(hp0.y - 0.125, hp0.z - 0.03);
        float l = ahIn(length(lug) - 0.012, e) * step(0.07, abs(hp0.x)) * (1.0 - tb.y);
        o = mix(o, steel * 1.5, l * 0.8);
      }
      // Bare steel along the rim.
      float bare = rim * (0.3 + 0.4 * smoothstep(0.3, 0.7, n1.g)) * (1.0 - step(0.5, st) * step(st, 1.5) * 0.7);
      o = mix(o, vec3(0.1, 0.095, 0.08), bare * 0.4);
      gM = max(gM, bare * 0.3);
      if (tb.w > 0.5) {
        // Hessian scrim knotted into the net.
        for (int i = 0; i < 7; i++) {
          float fi = float(i), a = hs * 6.0 + fi * 2.4;
          vec2 q = ahQ0 - vec2(sin(a), cos(a)) * (0.05 + 0.1 * fract(fi * 0.618 + 0.3));
          float t = 0.9 * sin(fi * 1.7 + hs * 3.0);
          q = mat2(cos(t), sin(t), -sin(t), cos(t)) * q;
          float s = ahIn(ahBox(q, vec2(0.0), vec2(0.025, 0.011)) - 0.004 + (n1.g - 0.5) * 0.008, e);
          vec3 sc = mod(fi, 3.0) < 0.5 ? vec3(0.17, 0.13, 0.07) : mod(fi, 3.0) < 1.5 ? vec3(0.08, 0.08, 0.04) : vec3(0.14, 0.11, 0.06);
          o = mix(o, sc * (0.9 + 0.2 * n1.r), s * 0.9 * (1.0 - 0.2 * ahMark));
          gR = mix(gR, 0.95, s);
        }
      }
      if (tb.y > 0.5) {
        float gy = stahl > 0.5 ? 0.128 : 0.124;
        float strap = ahIn(abs(hp0.y - gy) - 0.008, e) * step(0.42, abs(ang)) * (1.0 - smoothstep(0.12, 0.14, r));
        o = mix(o, vec3(0.07, 0.055, 0.04), strap * 0.8);
        vec2 q = vec2((abs(ang) - 0.3) * 0.105 / 1.25, (hp0.y - gy) / 0.8);
        float l = length(q);
        float ring = ahIn(l - 0.026, e), glass = ahIn(l - 0.019, e);
        o = mix(o, vec3(0.12, 0.09, 0.06), ring);
        o = mix(o, vec3(0.03, 0.032, 0.033) + vec3(0.05, 0.05, 0.045) * smoothstep(0.0, 0.015, q.y), glass);
        gR = mix(gR, 0.55, glass);
      }
      // Far off the house paint covers the shell again, with patches of wear left in it.
      vec3 far = was * farG + (side - vec3(ahLum(side))) * farK;
      far = mix(far, o, farS);
      float patch0 = smoothstep(0.56, 0.6, n0.r * 0.7 + n1.g * 0.4) * (1.0 - 0.5 * ahMark);
      far = mix(far, mix(steel, o, 0.5) * 0.7, patch0 * 0.4);
      far = mix(vec3(ahLum(far)), far, nat < 0.5 ? 0.84 : nat < 1.5 ? 0.86 : 0.89);
      o = mix(o, far, away);
      // The fallen: the house paint drains away and the shell goes dull.
      vec3 dead = mix(vec3(ahLum(o)), o, 0.35) * mix(vec3(0.82, 0.78, 0.7), vec3(0.72, 0.68, 0.6), away);
      o = mix(o, dead, gone);
      ahRough = clamp(gR + 0.1 * ahMark + 0.2 * gone, 0.75, 1.0);
      ahMetal = gM * 0.4 * (1.0 - away) * (1.0 - gone);
      ahSpec = (0.8 - 0.2 * ahMark) * (1.0 - 0.5 * gone);
      if (ahMask > 0.5) return ahMask > 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 1.0);
      return max(o, vec3(0.0));
    }`;

  const VREAD = `
    vec3 ahLook = vec3(look.rg - ${STEP}.0 * floor(look.rg / ${STEP}.0), look.b);
    float ahCd = floor(look.r / ${STEP}.0) - 1.0, ahGone = floor(look.g / ${STEP}.0);`;
  const VFAR = `float ahDist = length((modelViewMatrix * instanceMatrix * vec4(0.0, 1.0, 0.0, 1.0)).xyz) / max(1.0, projectionMatrix[1][1] / ${BASE.toFixed(4)});
    float ahAwayV = smoothstep(${FAR0}.0, ${FAR1}.0, ahDist);`;
  const PX = `ahDx = dFdx(ahQ0); ahDy = dFdy(ahQ0);
    float ahPx = max(max(length(ahDx), length(ahDy)), 1e-4);`;
  const LIGHT = 'reflectedLight.indirectSpecular *= ahSpec; reflectedLight.directSpecular *= ahSpec;';

  function shadeFull(sh) {
    let v = sh.vertexShader, f = sh.fragmentShader;
    v = swap(v, 'vColor = vec3(color.rgb);', VREAD + 'vColor = vec3(color.rgb);');
    v = swap(v, 'vLook = look;', 'vLook = look; vLook.rgb = ahLook;');
    v = swap(v, 'vR = region;', `vR = region;
      if (ahCd > -0.5 && region.w > 2.5) { ${VFAR} vR = vec4(normal.xy, ahAwayV, 4.0 + ahCd + 2304.0 * ahGone); }`);
    f = swap(f, '#include <common>', '#include <common>\n' + fHead() + fBody());
    f = swap(f, 'vec3 c = diffuseColor.rgb;', `vec3 ahP = vRest;
      float ahNatF = floor(mod(floor(vR.w - 3.5) + 0.5, 18.0) / 6.0);
      ahStahl = ahShellK < 0.0 ? step(0.5, ahNatF) * step(ahNatF, 1.5) : ahShellK;
      ahQ0 = ahUnroll(ahP, ahStahl); ${PX}\n vec3 c = diffuseColor.rgb;`);
    f = swap(f, 'diffuseColor.rgb = mix(diffuseColor.rgb, k, kit);', `if (vR.w > 3.5 && shell > 0.5) {
        k = ahShell(vR.w - 4.0, ahP, ahPx, vR.z, vSide, k, 0.07, 1.02, 0.4);
      }\n diffuseColor.rgb = mix(diffuseColor.rgb, k, kit);`);
    f = swap(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (ahRough > 0.0) roughnessFactor = ahRough;');
    f = swap(f, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (ahRough > 0.0) metalnessFactor = ahMetal;');
    f = swap(f, 'reflectedLight.directSpecular *= mix(0.4, 0.6, kit);', 'reflectedLight.directSpecular *= mix(0.4, 0.6, kit);\n' + LIGHT);
    return [v, f];
  }

  // The light helmet, read in the frame of the full one. Its brim is an upright ring, so the height of that
  // ring is laid out along the brim or the skirt. The dome is rounded off again in the fragment shader.
  const VLIGHT = `
    float ahNat = floor(mod(max(ahCd, 0.0) + 0.5, 18.0) / 6.0);
    bool ahHat = ahCd > -0.5 && abs(bones.x - ${NB}.0) < 0.5 && abs(hold) < 8.0;
    vec3 ahHP = position;
    if (ahHat) {
      vec2 ahR = position.xz - vec2(0.0, 0.01);
      bool ahDome = team.x > 0.35;
      if (ahNat > 0.5 && ahNat < 1.5) {
        if (ahDome) ahHP = vec3(ahR.x / 0.1404, (position.y - 0.04) / 0.156, ahR.y / 0.1495);
        else {
          float ahK = clamp((0.035 - position.y) / 0.03, 0.0, 1.0);
          vec2 ahD = normalize(ahR);
          float ahF = smoothstep(0.25, 0.8, ahD.y);
          float ahW = mix(0.11, 0.135, ahK);
          ahHP = vec3(ahD.x * ahW, 0.1 - ahK * mix(0.075, 0.03, ahF), ahD.y * ahW * 1.12 + 0.01);
        }
      } else if (ahDome) ahHP = vec3(ahR.x / 0.1404, (position.y - 0.04) / 0.13, ahR.y / 0.1495);
      else {
        float ahK = clamp((0.075 - position.y) / 0.03, 0.0, 1.0);
        vec2 ahD = normalize(ahR);
        float ahW = mix(0.11, 0.16, ahK);
        ahHP = vec3(ahD.x * ahW, mix(0.098, 0.082, ahK), ahD.y * ahW * 1.08 + 0.01);
      }
    }
    ${VFAR}`;
  const FLIGHT = `
    float ahNatF = floor(mod(floor(ahCdF + 0.5) + 0.5, 18.0) / 6.0);
    ahStahl = step(0.5, ahNatF) * step(ahNatF, 1.5);
    vec3 ahP = ahP0;
    if (ahT > 0.35) {
      vec3 ahU = normalize(vec3(ahP0.x, max(ahP0.y, 0.0), ahP0.z) + vec3(1e-5));
      ahP = ahStahl > 0.5 ? vec3(ahU.x * 0.11, 0.1 + ahU.y * 0.1, ahU.z * 0.123 + 0.01) : vec3(ahU.x * 0.108, 0.1 + ahU.y * 0.085, ahU.z * 0.117 + 0.01);
    }
    ahQ0 = ahUnroll(ahP, ahStahl);
    ${PX}`;

  function shadeLight(sh) {
    let v = sh.vertexShader, f = sh.fragmentShader;
    const kitted = v.includes('akV4 = vec4(akP, team.x);');
    if (kitted) {
      v = swap(v, 'akLook = look.rgb;', VREAD + VLIGHT + `
        if (ahHat) { akV4 = vec4(ahHP, 4.0 + ahCd + 2304.0 * ahGone); akV1 = vec4(instanceColor.rgb, ahAwayV); vKB.w = team.x; }
        akLook = ahLook;`);
      f = swap(f, '#include <common>', '#include <common>\n#define ahP0 akV4.xyz\n#define ahCdF (akV4.w - 4.0)\n#define ahS akV1.rgb\n#define ahA akV1.w\n#define ahT vKB.w\n');
    } else {
      const V = '\nvarying vec4 ahV1; varying vec4 ahV2; varying vec4 ahV3;\n';
      v = swap(v, '#include <common>', '#include <common>\n' + V);
      v = swap(v, 'vec3 cloth = color.rgb * look.rgb;', VREAD + VLIGHT + `
        ahV1 = vec4(ahHP, ahHat ? 4.0 + ahCd + 2304.0 * ahGone : 0.0); ahV2 = vec4(instanceColor.rgb, ahAwayV); ahV3 = vec4(normal, team.x);
        vec3 cloth = color.rgb * look.rgb;`);
      f = swap(f, '#include <common>', '#include <common>\n' + V + '#define ahP0 ahV1.xyz\n#define ahCdF (ahV1.w - 4.0)\n#define ahS ahV2.rgb\n#define ahA ahV2.w\n#define ahT ahV3.w\n');
    }
    v = swap(v, 'vec3 cloth = color.rgb * look.rgb;', 'vec3 cloth = color.rgb * ahLook;');
    f = swap(f, 'void main() {', fHead() + fBody() + '\nvoid main() {');
    f = swap(f, '#include <color_fragment>', `#include <color_fragment>
      { ${FLIGHT}
      if (ahCdF > -0.5) diffuseColor.rgb = ahShell(ahCdF, ahP, ahPx, ahA, ahS, diffuseColor.rgb, ahT > 0.35 ? 0.05 : 0.03, 1.02, 0.45); }`);
    f = swap(f, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (ahRough > 0.0) roughnessFactor = ahRough;');
    f = swap(f, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (ahRough > 0.0) metalnessFactor = ahMetal;');
    f = swap(f, 'reflectedLight.directSpecular *= 0.4;', 'reflectedLight.directSpecular *= 0.4;\n' + LIGHT);
    return [v, f];
  }

  let T = null, renderer = null, checked = 0, broken = false, on = false, full = 0, light = 0;
  const tableU = { value: null }, maskU = { value: 0 }, wearU = { value: null }, grainU = { value: null }, foldU = { value: null };
  const dressed = new Map(), known = new Map();
  const tex = () => (D.FPAssets && D.FPAssets.tex) || {};
  function maps() {
    const t = tex();
    wearU.value = (t.kitwear && t.kitwear.arm) || null;
    grainU.value = (t.kitcloth && t.kitcloth.arm) || wearU.value;
    foldU.value = (t.kitfold && t.kitfold.nor) || wearU.value;
    return !!wearU.value;
  }
  /** The same program, with room for the paint. */
  function dress(m, kind) {
    if (!m || !usable() || !T) return;
    const had = dressed.get(m);
    if (had && had.fn === m.onBeforeCompile) return;
    prepare();
    if (api.failed) return;
    const was = m.onBeforeCompile, patch = kind === 'full' ? shadeFull : shadeLight;
    const u = own(() => ({ ahShellK: { value: m.userData.ahShellK === undefined ? -1 : m.userData.ahShellK }, ahTable: tableU, ahSteel: { value: NATIONS.map((n) => new T.Color(STEEL[n])) }, ahMask: maskU, ahWear: wearU, ahGrain: grainU, ahFold: foldU }));
    const fn = function (sh, r) {
      was.call(this, sh, r);
      if (broken) return;
      try {
        maps();
        const [v, f] = patch(sh);
        Object.assign(sh.uniforms, u);
        sh.vertexShader = v; sh.fragmentShader = f;
        renderer = r || renderer;
        m.userData.ahOk = true;
      } catch (e) { m.userData.ahOk = false; drop(e); }
    };
    dressed.set(m, { was, fn, kind, u });
    m.onBeforeCompile = fn;
  }
  /** Lets js/fp/airkit.js dress the material first. */
  function undress(m) {
    const had = dressed.get(m);
    if (!had || had.fn !== m.onBeforeCompile) return;
    m.onBeforeCompile = had.was;
    dressed.delete(m);
    m.userData.ahKind = had.kind;
  }
  function redress(m) {
    if (m && m.userData.ahKind) { const k = m.userData.ahKind; delete m.userData.ahKind; dress(m, k); }
  }
  /** The full figure's material, from js/fp/airmen.js. */
  function paint(m, three) {
    try { if (three) T = T || three; dress(m, 'full'); } catch (e) { drop(e); }
    return m;
  }
  /** A batch of flight figures, as it is made. */
  function add(S, key, geo, mat, three) {
    try {
      if (three) T = T || three;
      if (!usable()) return;
      const lo = key.startsWith('l:'), nat = lo ? key.slice(2) : key.split(':')[0];
      if (!NATIONS.includes(nat)) return;
      const A = geo && geo.attributes;
      if (!A || !A.bones || !A.hold || !A[lo ? 'team' : 'region']) throw new Error('unknown flight figure');
      if (!lo && A.position) {
        // The paint follows the shell this figure wears.
        let wide = 0;
        for (let i = 0; i < A.region.count; i++) if (A.region.getW(i) > 2.5) wide = Math.max(wide, Math.abs(A.position.getX(i)));
        if (wide > 0.12) mat.userData.ahShellK = wide > 0.155 ? 0 : 1;
      }
      dress(mat, lo ? 'light' : 'full');
      if (dressed.has(mat) && mat.userData.ahShellK !== undefined) dressed.get(mat).u.ahShellK.value = mat.userData.ahShellK;
      known.set(S, { nat, lo, mat });
    } catch (e) { drop(e); }
  }
  function bare() {
    for (const S of known.keys()) {
      const L = S.look;
      if (!L || !L.array) continue;
      const a = L.array;
      let any = false;
      for (let i = 0; i < a.length; i += 4) if (a[i] >= STEP) { a[i] -= STEP * Math.floor(a[i] / STEP); a[i + 1] -= STEP * Math.floor(a[i + 1] / STEP); any = true; }
      if (any) { L.clearUpdateRanges(); L.needsUpdate = true; }
    }
  }
  function drop(e) {
    on = false;
    api.failed = true;
    api.stats.error = String((e && e.message) || e || 'dropped');
    api.stats.men = api.stats.full = api.stats.light = 0;
    try { bare(); } catch (err) { /* the next frame draws plain helmets */ }
    console.warn('air helmets skipped', e);
  }
  /** Before js/fp/airkit.js looks: a program that failed is linked again without this paint. */
  function check() {
    const progs = renderer && renderer.info && renderer.info.programs;
    if (broken || !progs || progs.length === checked || !dressed.size) return;
    checked = progs.length;
    const bad = progs.filter((q) => q.diagnostics && q.diagnostics.runnable === false && /air-fight-(soldier|light)/.test(q.cacheKey));
    if (!bad.length) return;
    broken = true;
    for (const q of bad) q.diagnostics = Object.assign({}, q.diagnostics, { runnable: true, ahFailed: true });
    for (const [m, had] of dressed) {
      if (m.onBeforeCompile !== had.fn) continue;
      m.onBeforeCompile = had.was;
      const key = m.customProgramCacheKey();
      m.customProgramCacheKey = () => key + '-nohelm';
      m.needsUpdate = true;
    }
    drop(new Error('helmet shader did not compile'));
  }

  /** js/fp/airkit.js went back to its plain shaders. */
  function restore() {
    if (!usable()) return;
    for (const [m, had] of dressed) if (m.onBeforeCompile !== had.fn) {
      dress(m, had.kind);
      const key = m.customProgramCacheKey();
      m.customProgramCacheKey = () => key + '-helm';
      m.needsUpdate = true;
    }
  }
  function begin(three) {
    full = light = 0;
    try {
      if (three) T = T || three;
      on = !off && usable() && maps();
      if (!on) { if (api.stats.men) bare(); return; }
      prepare();
      restore();
      on = !api.failed;
    } catch (e) { drop(e); }
  }
  function squad(Q, nat) {
    const L = new Float32Array(Q.men.length);
    for (let i = 0; i < L.length; i++) L[i] = code(helmOf(nat, Q.id, i));
    Q.ah = L; Q.ahNat = nat; Q.ahId = Q.id;
    api.stats.bytes += L.byteLength;
    return L;
  }
  /** Called after man i of squad Q has been put in batch S. */
  function put(S, Q, i, gone) {
    if (!on) return true;
    try {
      const E = known.get(S);
      if (!E) return true;
      const a = S.look.array, o = (S.n - 1) * 4;
      if (o < 0 || a[o] >= STEP) return true;
      a[o] += (Q.ah && Q.ahNat === E.nat && Q.ahId === Q.id ? Q.ah : squad(Q, E.nat))[i];
      if (gone > 0.03) a[o + 1] += STEP * Math.round(gone * 15);
      if (E.lo) light++; else full++;
    } catch (e) { drop(e); }
    return true;
  }
  function end() {
    try {
      check();
      if (on) for (const m of dressed.keys()) if (m.userData.ahOk === false) throw new Error('helmet shader missing');
    } catch (e) { drop(e); }
    api.stats.full = on ? full : 0; api.stats.light = on ? light : 0; api.stats.men = on ? full + light : 0;
  }
  function leave() {
    on = false;
    api.stats.men = api.stats.full = api.stats.light = 0;
    try { bare(); } catch (e) { drop(e); }
  }

  const api = (D.AirHelm = {
    failed: false,
    get off() { return off; },
    set off(v) { off = !!v; if (off) leave(); },
    get mask() { return maskU.value > 0.5; },
    set mask(v) { maskU.value = v === 2 ? 2 : v ? 1 : 0; },
    stats: { men: 0, full: 0, light: 0, prepared: 0, tris: 0, draws: 0, bytes: 0, prepMs: 0, error: '' },
    prepare, paint, add, begin, put, end, leave, drop, check, undress, redress, restore, helmOf,
    of(Q, i) {
      const c = Q && Q.ah ? decode(Q.ah[i]) : null;
      return c ? { nat: c.nat, helm: c.helm, name: src()._.HELMS[c.nat][c.helm].name } : null;
    },
    _: { code, decode, shadeFull, shadeLight, dice, FAR0, FAR1, known, extract, table: () => table },
  });
})(typeof window !== 'undefined' ? window : globalThis);
