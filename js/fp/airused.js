/* global Dune2 */
/**
 * Windtraps and silos that have each seen their own use, seen from the ornithopter.
 * Every one keeps a look of its own: its roof relaid in its own stock, sun-faded or fresher paint,
 * a few replaced panels, drifted sand and a handful of fittings. The fittings are merged into the
 * roofs of js/fp/airroofs.js and the look rides on aRoof.z, so no draw or program is added.
 * D.AirUsed.off = true shows them as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const BASE = 0.8, TAU = Math.PI * 2;
  const U = { uUsed: { value: 0 } };
  const stats = { slices: 0, built: 0, patched: 0, late: 0, kits: 0, failed: 0, frames: 0, tris: 0 };
  let off = false, flying = false, broken = false, dead = false, away = false, ticks = 0, job = null, text = null, made = new Map();
  let skins = new Set(), worn = new Set(), game = null, host = null;
  // Which look each building of a match has, so that it is the same on every flight.
  const books = new WeakMap();

  const put = (s, at, to) => { if (!s.includes(at)) throw new Error('air used: missing ' + at); return s.replace(at, () => to); };
  const f = (n) => n.toFixed(3);
  const v3 = (a) => `vec3(${a.map(f).join(', ')})`, v4 = (a) => `vec4(${a.map(f).join(', ')})`;
  const table = (name, type, rows, fmt) => `${type} ${name}(float k) { ${rows.slice(0, -1).map((r, i) => `if (k < ${f(i + 0.5)}) return ${fmt(r)}; `).join('')}return ${fmt(rows[rows.length - 1])}; }\n`;

  // ---------- the looks ----------
  const TRAPS = [
    // deck stock, relaid stock, relaid side (x, z, reach, turned rolls), drift, patches, paint tone, fade, funnel panels, band
    { deck: [1.5, 1.52, 1.52], lay: [1.0, 1.03, 1.08], side: [1, 0, 0.45, 0], drift: 0.0, fix: 0.1, tone: 1.05, fade: 0.0, panel: 0.15, band: 0, lining: 0.45,
      main: 'grey', blades: 5, menu: ['cistern', 'cistern', 'cistern', 'cistern', 'vessel', 'drums', 'drums', 'rack', 'rack'], fit: ['bridge'] },
    { deck: [0.58, 0.6, 0.64], lay: [1.25, 1.22, 1.18], side: [0, 1, 0.5, 1], drift: 0.08, fix: 0.25, tone: 1.3, fade: 0.2, panel: 0.25, band: 1, lining: 0.6,
      main: 'cream', blades: 8, menu: ['light', 'light', 'light', 'strip', 'strip', 'strip', 'cooler', 'vents'], fit: ['gallery'] },
    { deck: [1.12, 0.98, 0.78], lay: [0.78, 0.8, 0.82], side: [-1, 0, 0.4, 0], drift: 0.5, fix: 0.2, tone: 0.88, fade: 0.08, panel: 0.3, band: 0, lining: 0.25,
      main: 'olive', blades: 4, menu: ['tarp', 'tarp', 'tarp', 'stores', 'bundle', 'bundle', 'bundle', 'drums', 'drums'], fit: ['braces'] },
    { deck: [0.8, 0.92, 0.84], lay: [1.25, 1.18, 1.05], side: [1, 0, 0.4, 1], drift: 0.05, fix: 0.3, tone: 1.0, fade: 0.12, panel: 0.2, band: 2, lining: 0.55,
      main: 'cream', blades: 7, menu: ['fins', 'fins', 'fins', 'fins', 'fins', 'duct', 'duct', 'cooler', 'vent'], fit: ['mast'] },
    { deck: [1.32, 1.24, 1.08], lay: [0.6, 0.6, 0.62], side: [0, -1, 0.3, 0], drift: 0.25, fix: 0.15, tone: 1.2, fade: 0.05, panel: 0.25, band: 3, lining: 0.35,
      main: 'grey', blades: 6, menu: ['handler', 'handler', 'handler', 'vessel', 'vessel', 'cooler', 'duct', 'rack', 'cabinet'], fit: ['ducts'] },
    { deck: [0.72, 0.62, 0.58], lay: [1.08, 1.14, 1.16], side: [0, -1, 0.35, 1], drift: 0.18, fix: 0.25, tone: 1.4, fade: 0.16, panel: 0.2, band: 1, lining: 0.55,
      main: 'olive', blades: 9, menu: ['vessel', 'vessel', 'vessel', 'vessel', 'cistern', 'drums', 'rack', 'rack', 'vents'], fit: ['bridge', 'braces'] },
  ];
  // dome tone and fade, per drum; crowns; links between neighbours
  const SILOS = [
    { tone: [1.02, 0.92, 1.08, 0.88], fade: [0.05, 0.1, 0.0, 0.15], swap: 0.12, dust: 0.05, coat: 0, crowns: ['cowl', 'cowl', 'cowl', 'cowl'], links: [[0, 2, 'walk'], [1, 3, 'walk']] },
    { tone: [1.15, 1.2, 1.1, 0.95], fade: [0.4, 0.35, 0.45, 0.25], swap: 0.25, dust: 0.2, coat: 1, crowns: ['ring', 'ring', 'ring', 'ring'], links: [[0, 1, 'duct'], [1, 3, 'duct']] },
    { tone: [0.8, 1.12, 1.08, 0.85], fade: [0.0, 0.3, 0.2, 0.05], swap: 0.2, dust: 0.12, coat: 2, crowns: ['house', 'cap', 'cap', 'house'], links: [[2, 3, 'walk']] },
    { tone: [1.08, 0.82, 0.88, 1.2], fade: [0.25, 0.05, 0.1, 0.4], swap: 0.15, dust: 0.32, coat: 3, crowns: ['cap', 'cowl', 'ring', 'cap'], links: [[0, 2, 'duct'], [0, 1, 'walk'], [1, 3, 'walk']] },
  ];
  const LOOKS = { windtrap: TRAPS, silo: SILOS };
  const FIRST = 2; // variants 0 and 1 of js/fp/airroofs.js are the old ones

  // ---------- surfaces ----------
  const VERT = `vRoof = aRoof; vUsed = 0.0;
    if (aRoof.z > 1.5) { vUsed = aRoof.z > 15.0 ? aRoof.z - 19.0 : aRoof.z - 1.0; vRoof.z = aRoof.z > 15.0 ? 0.0 : 1.0; }`;
  const DECODE = 'vRoof = aRoof; vRoof.z = aRoof.z > 15.0 ? 0.0 : min(aRoof.z, 1.0);';

  function pars() {
    const rows = (g) => TRAPS.map(g), srows = (g) => SILOS.map(g);
    return `
    uniform float uUsed; varying float vUsed;
    float auOn = 0.0, auK = 0.0, auSilo = 0.0, auDrift = 0.0, auFix = 0.3;
    // A soft-edged rectangle with rounded corners.
    float auBox(vec2 p, vec2 h, float px) { vec2 q = abs(p) - h + 0.12; return 1.0 - smoothstep(-px, px, length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.12); }
    ${table('auDeck', 'vec3', rows((t) => t.deck), v3)}${table('auLay', 'vec3', rows((t) => t.lay), v3)}${table('auSide', 'vec4', rows((t) => t.side), v4)}
    ${table('auTrap', 'vec4', rows((t) => [t.drift, t.fix, t.tone, t.fade]), v4)}${table('auTrap2', 'vec4', rows((t) => [t.panel, t.band, 0, 0]), v4)}
    ${table('auTone', 'vec4', srows((t) => t.tone), v4)}${table('auFade', 'vec4', srows((t) => t.fade), v4)}${table('auSilo4', 'vec4', srows((t) => [t.swap, t.dust, t.coat, 0]), v4)}
    float auPick(vec4 v, float i) { return i < 0.5 ? v.x : i < 1.5 ? v.y : i < 2.5 ? v.z : v.w; }
    `;
  }

  const HEAD = `
    if (uUsed > 0.5 && vUsed > 0.5) {
      auOn = 1.0; auSilo = step(8.5, vUsed); auK = floor(vUsed + 0.5) - 1.0 - auSilo * 8.0;
      if (auSilo < 0.5) { vec4 auT = auTrap(auK); auDrift = auT.x; auFix = auT.y; }
      else { vec4 auT = auSilo4(auK); auDrift = auT.y; auFix = auT.x; }
    }
  `;

  const DECK = `
    if (auOn > 0.5 && rDeck > 0.5) {
      vec4 auS = auSide(auK);
      vec2 auSd = vec2(auK * 7.3, auK * 3.1) + floor(vSeed * 2.0);
      float auW = bn(vObj.xz * 0.28 + auSd) * 0.65 + bn(vObj.xz * 0.8 + auSd) * 0.35;
      // One side of the deck was relaid later, on a line that follows the rolls.
      float auHalf = dot(vBox.zw, abs(auS.xy));
      bool auAx = (vBox.z >= vBox.w) != (auS.w > 0.5);
      float auRoll = auAx == (abs(auS.x) > 0.5) ? 2.1 : 1.25, auSg = auS.x + auS.y;
      float auAt = dot(vBox.xy, abs(auS.xy)) + 20.0;
      float auCut = floor((20.0 + auSg * auS.z * auHalf) / auRoll + 0.5) * auRoll;
      auCut += (floor(bh(vec2(floor(dot(vBox.xy, abs(auS.yx)) / 2.5), auK)) * 2.0)) * 1.25 * step(2.0, auRoll);
      float auR = smoothstep(-0.03 - rpx, 0.03 + rpx, (auAt - auCut) * auSg);
      vec3 auC = col * mix(auDeck(auK), auLay(auK), auR);
      auC *= 0.92 + 0.16 * auW;
      // A few repairs in the same stock, without an edge.
      for (int i = 0; i < 4; i++) {
        float fi = float(i);
        vec2 auP = (vec2(bh(vec2(fi, 3.0) + auSd), bh(vec2(fi, 8.0) + auSd)) - 0.5) * vBox.zw * 1.5;
        vec2 auH = vec2(0.9 + bh(vec2(fi, 5.0) + auSd) * 0.8, 0.6 + bh(vec2(fi, 6.0) + auSd) * 0.5);
        if (mod(fi + auK, 2.0) > 0.5) auH = auH.yx;
        float auB = auBox(vBox.xy - auP, auH, rpx + 0.04) * step(fi, auFix * 12.0);
        auC *= mix(1.0, mod(fi + auK, 3.0) < 1.5 ? 0.8 : 1.2, auB);
      }
      col = auC;
      float auE = min(ex.x, ex.y);
      float auSideD = smoothstep(-0.3, 0.8, dot(vBox.xy / vBox.zw, vec2(0.8, 0.6)));
      rLie += (auDrift - 0.12) * (0.8 + 0.8 * auSideD + 0.8 * (auW - 0.5)) + auDrift * (1.0 - smoothstep(0.5, 3.0, auE)) * 0.6;
      rFilm = 0.4 + auDrift;
    }
  `;

  const WALL = `
    if (auOn > 0.5 && y > 1.2) {
      float auW = bn(vObj.xz * 0.3 + vObj.y * 0.2 + auK * 5.0);
      vec3 auC = auSilo > 0.5 ? vec3(0.94 + 0.05 * auK) : mix(vec3(1.0), auDeck(auK), 0.4);
      col *= auC * (0.95 + 0.1 * auW);
      if (auSilo < 0.5 && boxed && bSide > 0.5) {
        // A rendered repair on one bay.
        vec2 auP = vec2((abs(bN.x) > abs(bN.z) ? vObj.z : vObj.x), vObj.y);
        vec2 auSd = vec2(auK * 3.7, floor(bN.x * 2.0 + bN.z * 5.0));
        vec2 auO = vec2((bh(auSd) - 0.5) * 9.0, 2.3);
        col *= mix(1.0, mod(auK, 2.0) < 0.5 ? 1.14 : 0.9, auBox(auP - auO, vec2(1.3 + bh(auSd + 2.0), 0.7), wpx + 0.05));
      }
    }
  `;

  const CLAD = `
    if (auOn > 0.5) {
      float auG = dot(col, vec3(0.333));
      bool auDome = vBox.z == 0.0 && abs(tall - vBox.w * 0.5) < 0.06 && vBox.w > 1.5;
      if (auSilo < 0.5) {
        vec4 auT = auTrap(auK), auT2 = auTrap2(auK);
        bool auFun = vBox.z < -2.5 && tall > 5.0;
        if (auFun) {
          float auF = step(0.0, vObj.x);
          float auA = (atan(vBox.y, vBox.x) / 6.28318 + 0.5) * 8.0;
          float auI = floor(auA), auJ = floor((fromBot - 2.0) / 2.5 + 1.0);
          float auW = bn(vec2(cos(auA * 0.7854), sin(auA * 0.7854)) * 1.6 + vec2(fromBot * 0.3, auK * 4.0 + auF * 3.0));
          // Sun-faded or fresher, keeping the hue of the house.
          float auFd = auT.w * (0.7 + 0.6 * auW) * (0.8 + 0.4 * auF);
          float auTn = auT.z * (0.92 + 0.16 * auF);
          float auH = bh(vec2(auI, auJ) + vec2(auK * 11.0, auF * 5.0 + 2.0));
          float auRp = step(1.0 - auT2.x, auH) * step(1.0, auJ);
          vec2 auQ = vec2(fract(auA), fract((fromBot - 2.0) / 2.5 + 1.0));
          float auIn = smoothstep(0.0, 0.08 + wpx * 0.5, min(min(auQ.x, 1.0 - auQ.x), min(auQ.y, 1.0 - auQ.y)));
          auRp *= auIn;
          // A band recoated round one course.
          float auBd = 0.0;
          if (auT2.y > 0.5 && auT2.y < 1.5) auBd = smoothstep(4.55, 4.7, fromBot) * (1.0 - smoothstep(5.5, 5.65, fromBot));
          if (auT2.y > 1.5 && auT2.y < 2.5) auBd = smoothstep(2.2, 2.35, fromBot) * (1.0 - smoothstep(3.4, 3.55, fromBot)) * auF;
          if (auT2.y > 2.5) auBd = smoothstep(4.55, 4.7, fromBot) * (1.0 - auF);
          float auNew = max(auRp, auBd);
          col = mix(col, vec3(auG), auFd * (1.0 - 0.8 * auNew)) * mix(auTn, auTn > 1.05 ? 0.9 : 1.25, auNew);
          col = mix(col, max(mix(vec3(dot(col, vec3(0.333))), col, 1.15), 0.0), auNew);
          col *= 0.95 + 0.1 * auW;
        } else col *= 0.97 + 0.06 * auT.z;
      } else {
        vec2 auO = vObj.xz - vBox.xy;
        float auD = (auO.x > 0.0 ? 2.0 : 0.0) + (auO.y > 0.0 ? 1.0 : 0.0);
        float auTn = auPick(auTone(auK), auD), auFd = auPick(auFade(auK), auD);
        vec4 auT = auSilo4(auK);
        vec3 auChalk = vec3(auG) * vec3(1.08, 1.02, 0.94);
        if (auDome) {
          float auRr = length(vBox.xy) / vBox.w;
          float auA = (atan(vBox.y, vBox.x) / 6.28318 + 0.5) * 8.0;
          float auI = floor(auA), auJ = step(0.62, auRr);
          float auW = bn(vBox.xy * 0.6 + auD * 3.0 + auK * 5.0);
          float auH = bh(vec2(auI, auJ) + vec2(auK * 13.0, auD * 7.0 + 1.0));
          float auArc = 0.7854 * max(length(vBox.xy), 0.05);
          float auIn = smoothstep(0.0, 0.08 + rpx, min(min(fract(auA), 1.0 - fract(auA)) * auArc, abs(auRr - 0.62) * vBox.w));
          float auRp = step(1.0 - auFix, auH) * auIn * smoothstep(0.25, 0.35, auRr);
          float auCt = 0.0;
          if (auT.z > 0.5 && auT.z < 1.5) auCt = 1.0 - smoothstep(0.6, 0.64, auRr);
          if (auT.z > 1.5 && auT.z < 2.5) auCt = smoothstep(0.78, 0.82, auRr);
          if (auT.z > 2.5) auCt = (1.0 - smoothstep(0.6, 0.64, auRr)) * step(1.5, mod(auD + 1.0, 3.0));
          vec3 auC = mix(col, auChalk, auFd * (0.8 + 0.4 * auW)) * auTn;
          auC = mix(auC, mix(col, auChalk, auFd * 0.4) * (auTn > 1.0 ? 0.85 : 1.15), auCt * 0.8);
          vec3 auN = mix(col, auChalk * 1.1, 0.45 + 0.2 * fract(auH * 31.0));
          auC = mix(auC, mix(auN, col * 0.92, step(1.08, auTn) * 0.8), auRp * 0.85);
          col = auC * (0.95 + 0.1 * auW);
          rLie += auDrift * (0.3 + 0.5 * auW) * (1.0 - 0.5 * auRr);
          rFilm = 0.5 + auDrift;
        } else if (vBox.z < -2.5 && tall > 5.0) {
          float auA = (atan(vBox.y, vBox.x) / 6.28318 + 0.5) * 8.0, auJ = floor(fromBot / (tall / 5.0));
          float auH = bh(vec2(floor(auA), auJ) + vec2(auK * 9.0, auD * 4.0));
          float auIn = smoothstep(0.0, 0.06 + wpx * 0.5, min(min(fract(auA), 1.0 - fract(auA)), min(fract(fromBot / (tall / 5.0)), 1.0 - fract(fromBot / (tall / 5.0)))));
          col *= mix(1.0, auTn, 0.6) * mix(1.0, auTn > 1.08 ? 0.88 : 1.14, step(1.0 - auFix, auH) * auIn);
        }
      }
    }
  `;

  const STEEL = `
    if (auOn > 0.5 && rGlaze < 0.5 && y > 1.5) {
      float auTn = auSilo > 0.5 ? 0.94 + 0.05 * auK : 0.9 + 0.1 * auTrap(auK).z;
      col *= auTn;
      rLie += auDrift * 0.3 * bTop;
    }
  `;

  function* build() {
    const t = { p: pars() };
    yield;
    t.deck = [
      ['bool alongX = vBox.z >= vBox.w;', 'bool alongX = (vBox.z >= vBox.w) != (auOn > 0.5 && auSide(auK).w > 0.5);'],
      ['vec3 stock = style < 0.4 ? vec3(1.02, 1.0, 0.97) : style < 0.75 ? vec3(0.92, 0.94, 0.97) : vec3(1.08, 1.0, 0.9);', 'vec3 stock = auOn > 0.5 ? vec3(1.0) : style < 0.4 ? vec3(1.02, 1.0, 0.97) : style < 0.75 ? vec3(0.92, 0.94, 0.97) : vec3(1.08, 1.0, 0.9);'],
      ['float has = step(0.68, pr1);', 'float has = step(0.68, pr1) * (1.0 - auOn);'],
      ['felt *= 1.0 - seam * 0.42 - tar * 0.1;', 'felt *= 1.0 - (seam * 0.42 + tar * 0.1) * (1.0 - auOn * 0.3);'],
      ['felt *= 1.0 - wet * 0.16;', 'felt *= 1.0 - wet * 0.16 * (1.0 - auOn * 0.3);'],
    ];
    t.clad = [
      ['col *= 1.0 - max(gs, rs) * 0.5;', 'col *= 1.0 - max(gs, rs) * 0.5 * (1.0 - auOn * 0.3);'],
      ['col = mix(col, col * vec3(0.55, 0.45, 0.4), runD * 0.55);', 'col = mix(col, col * vec3(0.55, 0.45, 0.4), runD * 0.55 * (1.0 - auOn * (0.6 - auDrift)));'],
    ];
    yield;
    t.body = { deck: DECK, wall: WALL, clad: CLAD, steel: STEEL };
    text = t;
    stats.built++;
  }

  function prepare() {
    if (broken || text) return true;
    try {
      if (!job) job = build();
      stats.slices++;
      if (job.next().done) job = null;
      return !job;
    } catch (e) { fail(e); return true; }
  }

  function splice(s, kind) {
    let o = put(s, 'float bSand;', text.p + '\nfloat bSand;');
    const at = 'float wpx = max(length(fwidth(vObj)) * 0.7, 0.004);';
    o = put(o, at, at + HEAD);
    for (const [a, b] of text[kind] || []) o = put(o, a, b);
    const end = kind === 'steel' ? '// Run-off hanging from the top of each mass.' : D.FPScars.PAINT;
    return put(o, end, text.body[kind] + end);
  }

  function patch(sh, kind, slab, m) {
    const was = sh.fragmentShader, vwas = sh.vertexShader;
    if (broken) {
      if (dead && vwas.includes('vRoof = aRoof;')) sh.vertexShader = vwas.replace('vRoof = aRoof;', DECODE);
      return false;
    }
    try {
      if (!text) { stats.late++; while (!prepare()); }
      if (!text) return false;
      const k = kind === 0 ? (slab ? 'deck' : 'wall') : kind === 1 ? 'clad' : 'steel';
      const hit = made.get(k);
      let now;
      if (hit && hit.was === was) now = hit.now;
      else { now = splice(was, k); made.set(k, { was, now }); }
      const v = put(put(vwas, '#include <common>', '#include <common>\nvarying float vUsed;'), 'vRoof = aRoof;', VERT);
      sh.uniforms.uUsed = U.uUsed;
      sh.vertexShader = v; sh.fragmentShader = now;
      if (m) skins.add(m);
      stats.patched++;
      return true;
    } catch (e) {
      delete sh.uniforms.uUsed;
      sh.fragmentShader = was;
      sh.vertexShader = vwas.replace('vRoof = aRoof;', DECODE);
      die(e);
      return false;
    }
  }

  function guard(m) {
    const was = m.onBeforeRender;
    m.onBeforeRender = function (r, s, c, g, o, grp) {
      try {
        const dbg = D.FP && D.FP.debug && D.FP.debug(), out = !!(dbg && dbg.scene && s && s.isScene && s !== dbg.scene);
        if (out !== away) {
          away = out; show();
          if (D.FPArmor && D.FPArmor.send) D.FPArmor.send(r, this, 'uUsed', U.uUsed.value);
        }
      } catch (e) { fail(e); }
      if (was) return was.call(this, r, s, c, g, o, grp);
    };
    return m;
  }

  // ---------- fittings ----------
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  const ITEMS = {
    // Round water cistern with a hooped drum and a lid.
    cistern: { w: 2.2, d: 2.2, make(K, C, F, R, col) {
      const p = F.at(0, 0, 0);
      K.post(C.curb, p[0], p[1], p[2], 0.2, 1.1, 1.08, 16);
      K.post(col, p[0], p[1] + 0.2, p[2], 1.3, 0.98, 0.98, 18);
      for (const h of [0.5, 1.1]) K.post(C.steel, p[0], p[1] + h, p[2], 0.1, 1.03, 1.03, 18);
      K.lathe(C.galv, p[0], p[1] + 1.5, p[2], [[1.06, 0], [1.0, 0.12], [0.5, 0.35], [0, 0.4]], 18);
      K.post(C.clad, p[0], p[1] + 1.85, p[2], 0.12, 0.38, 0.36, 12);
    } },
    // A row of drums.
    drums: { w: 2.6, d: 1.0, make(K, C, F, R, col) {
      for (let i = 0; i < 3; i++) {
        const p = F.at(-0.85 + i * 0.85, 0, 0), m = [col, C.cream, C.rust][i];
        K.post(m, p[0], p[1], p[2], 1.0, 0.38, 0.38, 12);
        K.post(C.steel, p[0], p[1] + 0.95, p[2], 0.08, 0.4, 0.4, 12);
        K.post(m, p[0], p[1] + 1.02, p[2], 0.04, 0.32, 0.32, 12);
      }
    } },
    // A low, narrow rooflight.
    strip: { w: 3.6, d: 1.2, make(K, C, F) {
      F.box(C.curb, 3.5, 0.3, 1.15, 0, 0, 0);
      F.box(C.glaze, 3.2, 0.3, 0.95, 0, 0.3, 0);
      for (let i = 0; i < 4; i++) F.box(C.galv, 0.2, 0.08, 1.05, -1.6 + i * 1.067, 0.58, 0);
    } },
    // A narrow bundle under canvas.
    bundle: { w: 2.8, d: 1.2, make(K, C, F, R, col) {
      F.box(C.steel, 2.7, 0.1, 1.15, 0, 0, 0);
      const a = F.at(-1.25, 0, 0), b = F.at(1.25, 0, 0);
      K.prism(R() < 0.6 ? C.canvas : C.ochre, [F.at(-1.25, 0.1, -0.55), F.at(-1.25, 0.1, 0.55), F.at(-1.25, 0.6, 0.5), F.at(-1.25, 0.85, 0.1), F.at(-1.25, 0.85, -0.1), F.at(-1.25, 0.6, -0.5)], [b[0] - a[0], 0, b[2] - a[2]]);
      for (const s of [-0.6, 0.6]) for (const q of [-1, 1]) K.bar(C.olive, F.at(s, 0.88, 0), F.at(s, 0.63, q * 0.52), 0.12, 0.05);
      F.box(col, 0.4, 0.4, 0.4, 1.15, 0.1, 0.3);
    } },
    // Stores under a canvas cover.
    tarp: { w: 3.0, d: 2.0, make(K, C, F, R, col) {
      F.box(C.steel, 2.8, 0.12, 1.8, 0, 0, 0);
      const m = R() < 0.6 ? C.canvas : C.ochre, a = F.at(-1.3, 0, 0), b = F.at(1.3, 0, 0);
      K.prism(m, [F.at(-1.3, 0.12, -0.9), F.at(-1.3, 0.12, 0.9), F.at(-1.3, 0.75, 0.85), F.at(-1.3, 1.15, 0.2), F.at(-1.3, 1.15, -0.2), F.at(-1.3, 0.75, -0.85)], [b[0] - a[0], 0, b[2] - a[2]]);
      for (const u of [-0.7, 0.7]) {
        K.bar(C.olive, F.at(u, 1.18, -0.22), F.at(u, 1.18, 0.22), 0.12, 0.05);
        for (const s of [-1, 1]) K.bar(C.olive, F.at(u, 1.18, s * 0.22), F.at(u, 0.78, s * 0.87), 0.12, 0.05);
      }
      F.box(col, 0.5, 0.5, 0.5, 1.2, 0.12, 0.5);
    } },
    // A bank of condensing fins.
    fins: { w: 3.8, d: 1.4, make(K, C, F, R, col) {
      F.box(C.curb, 3.6, 0.15, 1.3, 0, 0, 0);
      F.box(col, 3.4, 0.3, 1.2, 0, 0.15, 0);
      for (let i = 0; i < 6; i++) F.box(C.galv, 0.28, 0.85, 1.15, -1.4 + i * 0.56, 0.45, 0);
      F.box(C.clad, 3.4, 0.1, 0.3, 0, 1.3, 0);
    } },
  };

  function bridge(K, C, a, b, w, rail) {
    const d = unit([b[0] - a[0], 0, b[2] - a[2]]), s = [-d[2], 0, d[0]], len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    K.bar(C.steel, a, b, w, 0.14);
    K.bar(C.galv, add(a, [0, 0.08, 0]), add(b, [0, 0.08, 0]), w * 0.7, 0.04);
    const n = Math.max(1, Math.round(len / 2.2));
    for (const k of [-1, 1]) {
      const o = [s[0] * k * w * 0.5, 0, s[2] * k * w * 0.5];
      K.bar(rail, add(add(a, o), [0, 0.75, 0]), add(add(b, o), [0, 0.75, 0]), 0.16, 0.14);
      for (let q = 0; q <= n; q++) { const p = add(add(a, d, (len * q) / n), o); K.bar(rail, p, add(p, [0, 0.75, 0]), 0.16, 0.16); }
    }
  }

  const TRAP_FIT = {
    // Catwalk between the two funnels, below their mouths.
    bridge(K, C, A, B) { bridge(K, C, [A.x + 2.15, A.y + 4.4, A.z], [B.x - 2.15, B.y + 4.4, B.z], 1.1, C.ochre); },
    // Service gallery round one funnel.
    gallery(K, C, A) {
      K.lathe(C.steel, A.x, A.y + 4.3, A.z, [[2.1, -0.2], [3.0, -0.05], [3.0, 0.1], [2.1, 0.1]], 24);
      K.lathe(C.galv, A.x, A.y + 4.4, A.z, [[3.0, 0], [3.0, 0.3], [2.9, 0.3], [2.9, 0]], 24);
      K.lathe(C.ochre, A.x, A.y + 5.05, A.z, [[3.0, 0], [3.0, 0.12], [2.9, 0.12], [2.9, 0]], 24);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.3, x = A.x + Math.cos(a) * 2.95, z = A.z + Math.sin(a) * 2.95; K.bar(C.steel, [x, A.y + 4.4, z], [x, A.y + 5.1, z], 0.12, 0.12); }
    },
    // Props shoring up the funnels.
    braces(K, C, A, B) {
      for (const F of [A, B]) for (const a of [0.8, 2.35, 3.95, 5.5]) {
        const c = Math.cos(a), s = Math.sin(a);
        K.bar(C.galv, [F.x + c * 3.0, F.y + 0.2, F.z + s * 3.0], [F.x + c * 2.15, F.y + 4.4, F.z + s * 2.15], 0.22, 0.22);
        K.box(C.curb, 0.6, 0.3, 0.6, F.x + c * 3.0, F.y + 0.2, F.z + s * 3.0);
      }
    },
    mast(K, C, A, B) {
      const x = (A.x + B.x) / 2, z = A.z + 1.2;
      K.box(C.curb, 1.0, 0.4, 1.0, x, A.y + 0.2, z);
      K.post(C.steel, x, A.y + 0.6, z, 4.6, 0.22, 0.14, 8);
      K.lathe(C.cream, x, A.y + 5.1, z, [[0.2, 0], [0.8, 0.25], [0.85, 0.35], [0.2, 0.2]], 14);
      K.bar(C.galv, [x - 0.7, A.y + 4.6, z], [x + 0.7, A.y + 4.6, z], 0.14, 0.14);
    },
    // A duct looped between the funnels.
    ducts(K, C, A, B) {
      K.box(C.galv, B.x - A.x - 3.4, 0.9, 1.1, (A.x + B.x) / 2, A.y + 2.4, A.z);
      for (const k of [-1, 0, 1]) K.box(C.steel, 0.14, 1.0, 1.2, (A.x + B.x) / 2 + k * 1.3, A.y + 2.35, A.z);
      K.box(C.galv, 1.0, 2.3, 1.0, (A.x + B.x) / 2, A.y + 0.2, A.z);
    },
  };
  const TRAP_ROOM = { bridge: [], gallery: [], braces: [], mast: [{ x: 0, z: 1.2, hx: 0.8, hz: 0.8 }], ducts: [{ x: 0, z: 0, hx: 1, hz: 0.8 }] };

  const CROWNS = {
    cap(K, C, x, y, z, r) { K.lathe(C.steel, x, y, z, [[r * 0.26, -0.1], [r * 0.32, 0.22], [r * 0.32, 0.3], [0.25, 0.5], [0, 0.52]], 16); },
    cowl(K, C, x, y, z, r) {
      K.lathe(C.steel, x, y, z, [[r * 0.26, -0.1], [r * 0.26, 0.2], [0.5, 0.3], [0.5, 0.8]], 16);
      K.lathe(C.cream, x, y + 0.75, z, [[1.15, 0], [1.12, 0.12], [0.3, 0.6], [0, 0.65]], 16);
    },
    ring(K, C, x, y, z, r) {
      K.lathe(C.galv, x, y, z, [[r * 0.42, -0.25], [r * 0.45, -0.05], [r * 0.45, 0.12], [r * 0.25, 0.15]], 18);
      K.lathe(C.clad, x, y, z, [[r * 0.26, 0.05], [r * 0.26, 0.35], [0.3, 0.55], [0, 0.58]], 16);
    },
    house(K, C, x, y, z) {
      K.box(C.steel, 2.1, 0.35, 1.8, x, y - 0.2, z);
      K.box(C.grey, 1.8, 1.0, 1.5, x, y + 0.15, z);
      K.prism(C.clad, [[x - 1.0, y + 1.15, z - 0.85], [x - 1.0, y + 1.15, z + 0.85], [x - 1.0, y + 1.55, z]], [2.0, 0, 0]);
    },
  };

  function silos(K, C, L, look, R) {
    L.silos.forEach((S, i) => {
      const { r, h, x, z } = S, top = BASE + h;
      const dome = (a, t, lift = 0.04) => [x + Math.cos(a) * Math.cos(t) * (r + lift), top + Math.sin(t) * (r * 0.5 + lift), z + Math.sin(a) * Math.cos(t) * (r + lift)];
      K.lathe(C.steel, x, top, z, [[r + 0.14, -0.12], [r + 0.14, 0.02], [r - 0.05, 0.1]], 28);
      for (let k = 0; k < 16; k += 2) {
        const a = (k / 16) * TAU, w = [-Math.sin(a) * 0.06, 0, Math.cos(a) * 0.06];
        K.begin(C.rib, 'plain');
        for (let j = 0; j < 4; j++) {
          const p = dome(a, j * 0.32, 0.05), q = dome(a, (j + 1) * 0.32, 0.05), n = unit([p[0] - x, (p[1] - top) * 4 + 0.3, p[2] - z]);
          K.quad(add(p, w, -1), add(p, w), add(q, w), add(q, w, -1), n);
        }
        K.end();
      }
      CROWNS[look.crowns[i % 4]](K, C, x, top + r * 0.5, z, r);
      // Hatches and a vent on the outer shoulder.
      const out = Math.atan2(z, x), n = 1 + ((i + look.k) % 2);
      for (let j = 0; j < n; j++) {
        const a = out + (j ? -0.75 : 0.2) + (R() - 0.5) * 0.3, p = dome(a, 0.75, 0);
        if ((i + j + look.k) % 3 === 0) {
          K.post(C.galv, p[0], p[1] - 0.2, p[2], 0.9, 0.25, 0.25, 10);
          K.lathe(C.cream, p[0], p[1] + 0.65, p[2], [[0.55, 0], [0.5, 0.1], [0, 0.35]], 12);
        } else {
          K.post(C.steel, p[0], p[1] - 0.25, p[2], 0.45, 0.5, 0.5, 12);
          K.post(C.galv, p[0], p[1] + 0.2, p[2], 0.08, 0.56, 0.56, 12);
        }
      }
      if ((i + look.k) % 3 === 1) {
        // Steps down the dome.
        const a = out - 0.2;
        for (let j = 0; j < 6; j++) {
          const p = dome(a, 0.2 + j * 0.16, 0.1);
          K.hexa(C.galv, p, [Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14], [0, 0.05, 0], [-Math.sin(a) * 0.4, 0, Math.cos(a) * 0.4]);
        }
      }
    });
    for (const [i, j, kind] of look.links) {
      const A = L.silos[i], B = L.silos[j];
      if (!A || !B) continue;
      const y = BASE + A.h + A.r * 0.5 + 0.35, d = unit([B.x - A.x, 0, B.z - A.z]);
      const a = [A.x + d[0] * 0.9, y, A.z + d[2] * 0.9], b = [B.x - d[0] * 0.9, y, B.z - d[2] * 0.9];
      if (kind === 'walk') bridge(K, C, a, b, 1.0, C.ochre);
      else {
        // Enclosed conveyor.
        K.bar(C.grey, add(a, [0, 0.35, 0]), add(b, [0, 0.35, 0]), 1.0, 0.7);
        K.bar(C.cream, add(a, [0, 0.75, 0]), add(b, [0, 0.75, 0]), 1.1, 0.1);
        for (let q = 1; q < 5; q++) { const p = add(a, d, q * 1.3); K.bar(C.steel, add(p, [0, 0.36, 0]), add(add(p, d, 0.14), [0, 0.36, 0]), 1.08, 0.78); }
      }
      for (const p of [a, b]) K.box(C.steel, 0.6, 0.5, 0.6, p[0], y - 0.55, p[2]);
    }
  }

  /** What js/fp/airroofs.js needs to lay out look `variant`. */
  function kit(L, variant) {
    const list = LOOKS[L.type], k = variant - FIRST;
    if (!list || !list[k]) return null;
    const look = Object.assign({ k }, list[k]);
    const silo = L.type === 'silo';
    return {
      face: k % 2, blades: look.blades || 6, lining: look.lining,
      menu: look.menu, main: look.main, items: ITEMS,

      paint(C) {
        C.canvas = { m: C.olive.m, c: C.olive.c.clone().lerp(C.cream.c, 0.55) };
        if (!silo) C.blade = { m: C.blade.m, c: C.blade.c.clone().lerp(C.galv.c, [0, 0.45, 0.2, 0.6, 0.3, 0.5][k]) };
      },
      room(blocks) {
        if (silo) return;
        for (const n of look.fit) {
          for (const b of TRAP_ROOM[n]) blocks.push(b);
          if (n === 'braces') for (const F of L.funnels) for (const a of [0.8, 2.35, 3.95, 5.5]) blocks.push({ x: F.x + Math.cos(a) * 3, z: F.z + Math.sin(a) * 3, hx: 0.45, hz: 0.45 });
        }
      },
      *furnish(T, K, C, B, F, R, blocks) {
        const G = T.floorOf(B, F, blocks), main = C[look.main], cols = [C.grey, C.cream, C.olive, C.clad];
        const side = k % 2 ? -1 : 1, flip = k % 3 ? -1 : 1;
        let n = 0;
        for (const name of look.menu) {
          const I = ITEMS[name] || T.ITEMS[name], s = n % 2 ? -side : side;
          let done = false;
          for (const q of [s, -s]) for (let j = 0; j < 26 && !done; j++) for (let i = 0; i < 90 && !done; i++) {
            const x = flip * (G.hx - I.w / 2 - 0.1 - i * 0.15), z = q * (G.hz - I.d / 2 - 0.1 - j * 0.15);
            if (!G.free(x, z, I.w, I.d, 0.1)) continue;
            I.make(K, C, T.frame(K, x, G.y, z, false), R, R() < 0.75 ? main : cols[Math.floor(R() * 4)]);
            G.take(x, z, I.w, I.d);
            done = true;
          }
          n++;
          yield;
        }
        // A walkway along one parapet, where there is room left.
        for (let x = -G.hx + 0.5; x < G.hx - 0.5; x += 0.9) {
          const z = side * (G.hz - 0.45);
          if (G.free(x, z, 0.8, 0.8, 0.02)) { K.box(C.paver, 0.8, 0.05, 0.8, x, G.y, z); G.take(x, z, 0.8, 0.8); }
        }
        for (let j = 0, more = 3; j < 80 && more > 0; j++) {
          const I = T.ITEMS[['vent', 'cabinet', 'vent'][j % 3]];
          const x = (R() * 2 - 1) * (G.hx - I.w / 2), z = (R() * 2 - 1) * (G.hz - I.d / 2);
          if (!G.free(x, z, I.w, I.d, 0.3)) continue;
          I.make(K, C, T.frame(K, x, G.y, z, false), R, main);
          G.take(x, z, I.w + 0.6, I.d + 0.6);
          more--;
        }
      },
      fit(K, C, R) {
        if (silo) { silos(K, C, L, look, R); return true; }
        const [A, B] = L.funnels;
        if (A && B) for (const n of look.fit) TRAP_FIT[n](K, C, A, B);
        return false;
      },
      tag(three, V, merge) {
        const code = k + (silo ? 8 : 0);
        L.body.children.forEach((o, i) => {
          if (!o.geometry.attributes.bPart) return;
          const g = V.swap[i] || (V.swap[i] = merge(o.geometry, null, null, null));
          if (g === o.geometry) throw new Error('air used: shared geometry');
          let a = g.attributes.aRoof;
          const mapped = !!a;
          if (!a) { a = new three.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3); g.setAttribute('aRoof', a); }
          for (let j = 2; j < a.array.length; j += 3) a.array[j] = (mapped ? 2 : 20) + code;
        });
        V.used = k;
        stats.kits++; stats.tris += V.tris || 0;
      },
    };
  }

  // ---------- who wears what ----------
  function book(g) {
    let B = books.get(g);
    if (!B) books.set(g, (B = { of: new Map(), count: new Map(), n: -1, last: -1 }));
    return B;
  }
  function assign(B, b) {
    const key = b.owner + ':' + b.type, n = B.count.get(key) || 0;
    B.count.set(key, n + 1);
    B.of.set(b.id, n % LOOKS[b.type].length);
  }
  function know(g, fly) {
    if (!g || !g.buildings) return;
    try {
      if (fly && !flying) { flying = true; away = false; ticks = 0; show(); }
      game = g;
      const B = book(g), list = g.buildings, last = list.length ? list[list.length - 1].id : 0;
      if (B.n === list.length && B.last === last) return;
      B.n = list.length; B.last = last;
      const fresh = [];
      for (const b of list) if (LOOKS[b.type] && !B.of.has(b.id)) fresh.push(b);
      fresh.sort((a, b) => a.id - b.id);
      for (const b of fresh) assign(B, b);
    } catch (e) { fail(e); }
  }
  /** The variant of js/fp/airroofs.js that b wears, or -1 for the old one. */
  function variant(b) {
    if (off || broken || !b || !LOOKS[b.type]) return -1;
    try {
      if (!Number.isFinite(b.id)) return -1;
      if (!game) return FIRST + (Math.abs(b.id) % LOOKS[b.type].length);
      know(game);
      const B = book(game);
      if (!B.of.has(b.id)) assign(B, b);
      return FIRST + B.of.get(b.id);
    } catch (e) { fail(e); return -1; }
  }

  // ---------- on, off, fallback ----------
  const show = () => { U.uUsed.value = flying && !off && !broken && !away ? 1 : 0; };
  function dress() {
    for (const v of worn) {
      const S = v.airRoof;
      if (!S || !S.L || (v.obj.hasEventListener && !v.obj.hasEventListener('added', S.hook))) continue;
      const on = !off && !broken;
      if (S.usedOn === on) continue;
      if (on && !S.used) { const W = host.lay(S.L, S.b, S.obj); if (W && W.used !== undefined) S.used = W; }
      if (on && (broken || !S.used)) continue;
      host.redress(v, S, on ? S.used : host.old(S));
      S.usedOn = on;
    }
  }
  function fail(e) {
    stats.failed++;
    broken = true; job = null; text = null; made = new Map();
    U.uUsed.value = 0;
    if (global.console) console.warn('air used skipped', e);
    try { dress(); } catch (e2) { /* the shader is off */ }
  }
  function die(e) {
    dead = true;
    fail(e);
    for (const m of skins) m.needsUpdate = true;
    skins = new Set();
  }
  function refused() {
    const dbg = D.FP && D.FP.debug && D.FP.debug(), r = dbg && dbg.renderer;
    if (!r || !r.info || !r.info.programs) return false;
    for (const p of r.info.programs) if (p.diagnostics && p.diagnostics.runnable === false && /surf-[a-z]+-air/.test(p.cacheKey) && !/-plain|-unused|-airease/.test(p.cacheKey) && (!D.AirGates || !D.AirGates.key() || !p.cacheKey.includes('surf-bsteel-air') || p.cacheKey.includes(D.AirGates.key()))) return true;
    return false;
  }
  function enter(g) {
    try { flying = true; away = false; ticks = 0; know(g); show(); } catch (e) { fail(e); }
  }
  function tend(g) {
    if (broken) return;
    try {
      if (!flying) enter(g); else know(g);
      if (ticks++ % 30 === 0 && skins.size && refused()) { die(new Error('air used: program refused')); return; }
      away = false;
      show();
      stats.frames++;
    } catch (e) { fail(e); }
  }
  function leave() {
    flying = false; away = false; ticks = 0; broken = dead; game = null;
    worn = new Set(); job = null; text = null; made = new Map();
    U.uUsed.value = 0;
  }

  D.AirUsed = {
    U, stats, FIRST, prepare, patch, guard, enter, tend, leave, know, variant, kit,
    get off() { return off; },
    set off(v) { off = !!v; show(); try { dress(); } catch (e) { fail(e); } },
    ready: () => !!text || broken,
    key: () => (dead ? '-unused' : ''),
    has: (type) => !!LOOKS[type],
    count: (type) => (LOOKS[type] ? LOOKS[type].length : 0),
    host(h) { host = h; },
    wore(v) { worn.add(v); },
    fail,
    look: (b) => { const k = variant(b); return k < 0 ? -1 : k - FIRST; },
    held: () => (job ? 1 : 0) + (text ? 1 : 0) + made.size + worn.size + (game ? 1 : 0) + (flying ? 1 : 0),
  };
})(typeof window !== 'undefined' ? window : globalThis);
