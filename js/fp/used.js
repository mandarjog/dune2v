/* global Dune2 */
/**
 * Windtraps and silos that have each seen their own use, seen from the tank.
 * Each keeps the look it has in flight (js/fp/airused.js): the same paint, repairs, drift and
 * the same fittings on funnels, roofs and domes, with fittings of its own on walls and drums.
 * The fittings are merged into the private geometry of js/fp/dress.js and the look rides on
 * bPart.z, read only by the ground-view text of the building surfaces. No draw or program is added.
 * D.FPUsed.off = true shows them as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const BASE = 0.8, TAU = Math.PI * 2, FIRST = 3;
  const stats = { built: 0, patched: 0, prepared: 0, late: 0, kits: 0, failed: 0, verts: 0, refused: 0 };
  const NAMES = ['wall', 'clad', 'slab', 'bsteel'];
  let off = false, broken = false, made = new Map(), text = null, game = null, host = null, worn = new Set(), ticks = 0, linked = new Set();
  const skins = new Set(), books = new WeakMap(), sources = {};
  const put = (s, at, to) => { if (!s.includes(at)) throw new Error('used: missing ' + at); return s.replace(at, () => to); };
  const f = (n) => n.toFixed(3);
  const v3 = (a) => `vec3(${a.map(f).join(', ')})`, v4 = (a) => `vec4(${a.map(f).join(', ')})`;
  const table = (name, type, rows, fmt) => `${type} ${name}(float k) { ${rows.slice(0, -1).map((r, i) => `if (k < ${f(i + 0.5)}) return ${fmt(r)}; `).join('')}return ${fmt(rows[rows.length - 1])}; }\n`;
  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const own = rng(240);
  /** three.js names its geometry with Math.random; the simulation keeps its own draws. */
  function apart(fn) { const r = Math.random; Math.random = own; try { return fn(); } finally { Math.random = r; } }

  // The surfaces are those of js/fp/airused.js; `walls`, `win`, `funnel` and `drum` are for the ground.
  const TRAPS = [
    { deck: [1.5, 1.52, 1.52], lay: [1.0, 1.03, 1.08], side: [1, 0, 0.45, 0], drift: 0.0, fix: 0.1, tone: 1.05, fade: 0.0, panel: 0.15, band: 0, stain: 0.5,
      main: 'grey', win: [0, 3], walls: ['cistern', 'manifold', 'cistern', 'cistern'], funnel: 'risers', fit: ['bridge'], skirt: 0 },
    { deck: [0.58, 0.6, 0.64], lay: [1.25, 1.22, 1.18], side: [0, 1, 0.5, 1], drift: 0.08, fix: 0.25, tone: 1.3, fade: 0.2, panel: 0.25, band: 1, stain: 0.7,
      main: 'cream', win: [1, 1], walls: ['awning', 'cabinets', 'awning', 'ladder'], funnel: 'ladder', fit: ['gallery'], skirt: 1 },
    { deck: [1.12, 0.98, 0.78], lay: [0.78, 0.8, 0.82], side: [-1, 0, 0.4, 0], drift: 0.5, fix: 0.2, tone: 0.88, fade: 0.08, panel: 0.3, band: 0, stain: 0.9,
      main: 'olive', win: [2, 2], walls: ['tarp', 'stores', 'tarp', 'drums'], funnel: 'hoops', fit: ['braces'], skirt: 2 },
    { deck: [0.8, 0.92, 0.84], lay: [1.25, 1.18, 1.05], side: [1, 0, 0.4, 1], drift: 0.05, fix: 0.3, tone: 1.0, fade: 0.12, panel: 0.2, band: 2, stain: 0.6,
      main: 'cream', win: [3, 0], walls: ['fins', 'duct', 'fins', 'ladder'], funnel: 'fins', fit: ['mast'], skirt: 3 },
    { deck: [1.32, 1.24, 1.08], lay: [0.6, 0.6, 0.62], side: [0, -1, 0.3, 0], drift: 0.25, fix: 0.15, tone: 1.2, fade: 0.05, panel: 0.25, band: 3, stain: 0.65,
      main: 'grey', win: [0, 2], walls: ['duct', 'handler', 'duct', 'duct'], funnel: 'intakes', fit: ['ducts'], skirt: 1 },
    { deck: [0.72, 0.62, 0.58], lay: [1.08, 1.14, 1.16], side: [0, -1, 0.35, 1], drift: 0.18, fix: 0.25, tone: 1.4, fade: 0.16, panel: 0.2, band: 1, stain: 0.8,
      main: 'olive', win: [1, 3], walls: ['vessel', 'bottles', 'vessel', 'vessel'], funnel: 'vessel', fit: ['bridge', 'braces'], skirt: 2 },
  ];
  const SILOS = [
    { tone: [1.02, 0.92, 1.08, 0.88], fade: [0.05, 0.1, 0.0, 0.15], swap: 0.12, dust: 0.05, coat: 0, stain: 0.55, main: 'grey', drum: 'staves', kit: ['gauge', 'hatch'] },
    { tone: [1.15, 1.2, 1.1, 0.95], fade: [0.4, 0.35, 0.45, 0.25], swap: 0.25, dust: 0.2, coat: 1, stain: 0.7, main: 'cream', drum: 'bands', kit: ['chute', 'twin'] },
    { tone: [0.8, 1.12, 1.08, 0.85], fade: [0.0, 0.3, 0.2, 0.05], swap: 0.2, dust: 0.12, coat: 2, stain: 0.85, main: 'olive', drum: 'hoops', kit: ['stair', 'blower'] },
    { tone: [1.08, 0.82, 0.88, 1.2], fade: [0.25, 0.05, 0.1, 0.4], swap: 0.15, dust: 0.32, coat: 3, stain: 0.75, main: 'green', drum: 'gallery', kit: ['twin', 'gauge', 'blower'] },
  ];
  const LOOKS = { windtrap: TRAPS, silo: SILOS };

  // ---------- surfaces ----------
  function pars() {
    const rows = (g) => TRAPS.map(g), srows = (g) => SILOS.map(g);
    return `
    float guCode = 0.0; vec4 guPart = vec4(0.0);
    void guRead() { guCode = vPart.z > 1.5 ? floor(vPart.z * 0.5 + 0.005) : 0.0; guPart = vec4(vPart.xy, vPart.z - guCode * 2.0, vPart.w); }
    #define vPart guPart
    float guBox(vec2 p, vec2 h, float px) { vec2 q = abs(p) - h + 0.1; return 1.0 - smoothstep(-px, px, length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.1); }
    ${table('guDeck', 'vec3', rows((t) => t.deck), v3)}${table('guLay', 'vec3', rows((t) => t.lay), v3)}${table('guSide', 'vec4', rows((t) => t.side), v4)}
    ${table('guTrap', 'vec4', rows((t) => [t.drift, t.fix, t.tone, t.fade]), v4)}${table('guTrap2', 'vec4', rows((t) => [t.panel, t.band, t.stain, t.skirt]), v4)}
    ${table('guTone', 'vec4', srows((t) => t.tone), v4)}${table('guFade', 'vec4', srows((t) => t.fade), v4)}${table('guSilo4', 'vec4', srows((t) => [t.swap, t.dust, t.coat, t.stain]), v4)}
    float guPick(vec4 v, float i) { return i < 0.5 ? v.x : i < 1.5 ? v.y : i < 2.5 ? v.z : v.w; }
    `;
  }
  const HEAD = `
    float guOn = 0.0, guK = 0.0, guSilo = 0.0, guDrift = 0.0, guFix = 0.0, guStain = 1.0, guNew = 0.0;
    if (guCode > 0.5) {
      guOn = 1.0; guSilo = step(8.5, guCode); guK = guCode - 1.0 - guSilo * 8.0;
      if (guSilo < 0.5) { vec4 guT = guTrap(guK); guDrift = guT.x; guFix = guT.y; guStain = guTrap2(guK).z; }
      else { vec4 guT = guSilo4(guK); guDrift = guT.y; guFix = guT.x; guStain = guT.w; }
    }
  `;
  const WALL = `
    if (guOn > 0.5 && y > 0.75) {
      float guW = bn(vObj.xz * 0.3 + vObj.y * 0.25 + guK * 5.0);
      if (guSilo > 0.5) {
        vec2 guO = vObj.xz - vBox.xy;
        float guD = (guO.x > 0.0 ? 2.0 : 0.0) + (guO.y > 0.0 ? 1.0 : 0.0);
        col *= (0.92 + 0.06 * guK) * mix(1.0, guPick(guTone(guK), guD), 0.7) * (0.95 + 0.1 * guW);
      } else {
        vec4 guS = guSide(guK);
        vec3 guC = mix(vec3(1.0), guDeck(guK), 0.75), guL = mix(vec3(1.0), guLay(guK), 0.75);
        float guAt = dot(vObj.xz, guS.xy) - guS.z * 8.0 + (guW - 0.5) * 0.8;
        // The side relaid on the roof was rendered again below it.
        float guR = smoothstep(-0.08 - px, 0.08 + px, guAt);
        col *= mix(guC, guL, guR) * (0.95 + 0.1 * guW);
        float guU = abs(bN.x) > abs(bN.z) ? vObj.z : vObj.x;
        vec2 guSd = vec2(guK * 3.7, floor(bN.x * 2.0 + bN.z * 5.0 + 0.5));
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          vec2 guP = vec2((bh(guSd + fi * 5.3) - 0.5) * 12.0, 1.5 + bh(guSd + fi * 2.1 + 3.0) * 1.8);
          vec2 guH = vec2(0.6 + bh(guSd + fi + 2.0) * 0.9, 0.3 + bh(guSd + fi + 7.0) * 0.35);
          float guB = guBox(vec2(guU, vObj.y) - guP, guH, px + 0.06) * step(fi, guFix * 8.0) * bSide;
          col *= mix(1.0, mod(guK + fi, 2.0) < 0.5 ? 1.16 : 0.89, guB);
          guNew = max(guNew, guB);
        }
        // A lime-washed plinth on some.
        float guSk = guTrap2(guK).w;
        if (guSk > 0.5 && guSk < 1.5) col = mix(col, col * vec3(0.94, 0.95, 0.97), 1.0 - smoothstep(1.75, 1.85, y));
        if (guSk > 1.5 && guSk < 2.5) col *= mix(1.08, 1.0, smoothstep(1.75, 1.9, y));
        if (guSk > 2.5) col *= mix(vec3(1.0), vec3(1.06, 1.04, 1.0), smoothstep(3.75, 3.85, y));
      }
    }
  `;
  const DECK = `
    if (guOn > 0.5 && guSilo < 0.5 && boxed && bTop > 0.5 && y > 2.5) {
      vec4 guS = guSide(guK);
      float guR = smoothstep(-0.05 - px, 0.05 + px, dot(vBox.xy / vBox.zw, guS.xy) - guS.z);
      col *= mix(guDeck(guK), guLay(guK), guR) * (0.94 + 0.12 * bn(vObj.xz * 0.5 + guK * 3.0));
    }
  `;
  const CLAD = `
    if (guOn > 0.5) {
      float guG = dot(col, vec3(0.333));
      bool guDome = vBox.z == 0.0 && abs(tall - vBox.w * 0.5) < 0.06 && vBox.w > 1.5;
      if (guSilo < 0.5) {
        vec4 guT = guTrap(guK), guT2 = guTrap2(guK);
        if (vBox.z < -2.5 && tall > 5.0) {
          float guF = step(0.0, vObj.x);
          float guA = (atan(vBox.y, vBox.x) / 6.28318 + 0.5) * 8.0;
          float guI = floor(guA), guJ = floor((fromBot - 2.0) / 2.5 + 1.0);
          float guW = bn(vec2(cos(guA * 0.7854), sin(guA * 0.7854)) * 1.6 + vec2(fromBot * 0.3, guK * 4.0 + guF * 3.0));
          float guFd = guT.w * (0.7 + 0.6 * guW) * (0.8 + 0.4 * guF);
          float guTn = guT.z * (0.92 + 0.16 * guF);
          float guH = bh(vec2(guI, guJ) + vec2(guK * 11.0, guF * 5.0 + 2.0));
          float guRp = step(1.0 - guT2.x, guH) * step(1.0, guJ);
          vec2 guQ = vec2(fract(guA), fract((fromBot - 2.0) / 2.5 + 1.0));
          float guIn = smoothstep(0.0, 0.08 + px * 0.5, min(min(guQ.x, 1.0 - guQ.x), min(guQ.y, 1.0 - guQ.y)));
          guRp *= guIn;
          float guBd = 0.0;
          if (guT2.y > 0.5 && guT2.y < 1.5) guBd = smoothstep(4.55, 4.7, fromBot) * (1.0 - smoothstep(5.5, 5.65, fromBot));
          if (guT2.y > 1.5 && guT2.y < 2.5) guBd = smoothstep(2.2, 2.35, fromBot) * (1.0 - smoothstep(3.4, 3.55, fromBot)) * guF;
          if (guT2.y > 2.5) guBd = smoothstep(4.55, 4.7, fromBot) * (1.0 - guF);
          guNew = max(guRp, guBd);
          // Sun-faded or fresher, keeping the hue of the house.
          col = mix(col, vec3(guG), guFd * 0.5 * (1.0 - 0.8 * guNew)) * mix(guTn, guTn > 1.05 ? 0.88 : 1.25, guNew);
          // Fittings cover some of the house colour, so what is left keeps its strength.
          col = max(mix(vec3(dot(col, vec3(0.333))), col, 1.25 + 0.1 * guNew), 0.0) * (1.06 + 0.06 * guW);
        } else if (boxed && vBox.z > 5.0) {
          // The band of the house round the walls.
          float guU = abs(bN.x) > abs(bN.z) ? vObj.z : vObj.x;
          float guI = floor((guU + 20.0) / 1.5), guQ = fract((guU + 20.0) / 1.5);
          float guH = bh(vec2(guI, guK * 7.0 + floor(bN.x * 2.0 + bN.z * 5.0 + 0.5)));
          guNew = step(1.0 - guT2.x, guH) * smoothstep(0.0, 0.08 + px * 0.5, min(guQ, 1.0 - guQ));
          col = mix(col, vec3(guG), guT.w * 0.5 * (1.0 - 0.8 * guNew)) * mix(guT.z, guT.z > 1.05 ? 0.92 : 1.2, guNew);
          col = max(mix(vec3(dot(col, vec3(0.333))), col, 1.15), 0.0);
        } else col *= 0.97 + 0.06 * guT.z;
      } else {
        vec2 guO = vObj.xz - vBox.xy;
        float guD = (guO.x > 0.0 ? 2.0 : 0.0) + (guO.y > 0.0 ? 1.0 : 0.0);
        float guTn = guPick(guTone(guK), guD), guFd = guPick(guFade(guK), guD);
        vec4 guT = guSilo4(guK);
        vec3 guChalk = vec3(guG) * vec3(1.08, 1.02, 0.94);
        if (guDome) {
          float guRr = length(vBox.xy) / vBox.w;
          float guA = (atan(vBox.y, vBox.x) / 6.28318 + 0.5) * 8.0;
          float guI = floor(guA), guJ = step(0.62, guRr);
          float guW = bn(vBox.xy * 0.6 + guD * 3.0 + guK * 5.0);
          float guH = bh(vec2(guI, guJ) + vec2(guK * 13.0, guD * 7.0 + 1.0));
          float guArc = 0.7854 * max(length(vBox.xy), 0.05);
          float guIn = smoothstep(0.0, 0.08 + px, min(min(fract(guA), 1.0 - fract(guA)) * guArc, abs(guRr - 0.62) * vBox.w));
          float guRp = step(1.0 - guFix, guH) * guIn * smoothstep(0.25, 0.35, guRr);
          float guCt = 0.0;
          if (guT.z > 0.5 && guT.z < 1.5) guCt = 1.0 - smoothstep(0.6, 0.64, guRr);
          if (guT.z > 1.5 && guT.z < 2.5) guCt = smoothstep(0.78, 0.82, guRr);
          if (guT.z > 2.5) guCt = (1.0 - smoothstep(0.6, 0.64, guRr)) * step(1.5, mod(guD + 1.0, 3.0));
          vec3 guC = mix(col, guChalk, guFd * (0.8 + 0.4 * guW)) * guTn;
          guC = mix(guC, mix(col, guChalk, guFd * 0.4) * (guTn > 1.0 ? 0.87 : 1.13), guCt * 0.8);
          vec3 guN = mix(col, guChalk * 1.1, 0.45 + 0.2 * fract(guH * 31.0));
          guC = mix(guC, mix(guN, col * 0.92, step(1.08, guTn) * 0.8), guRp * 0.85);
          col = guC * (0.95 + 0.1 * guW);
          guNew = max(guRp, guCt);
        } else if (vBox.z < -2.5 && tall > 5.0) {
          float guA = (atan(vBox.y, vBox.x) / 6.28318 + 0.5) * 8.0, guY = fromBot / (tall / 5.0), guJ = floor(guY);
          float guH = bh(vec2(floor(guA), guJ) + vec2(guK * 9.0, guD * 4.0));
          float guW = bn(vec2(cos(guA * 0.7854), sin(guA * 0.7854)) * 1.8 + vec2(fromBot * 0.25, guD * 3.0 + guK * 5.0));
          float guIn = smoothstep(0.0, 0.06 + px * 0.5, min(min(fract(guA), 1.0 - fract(guA)), min(fract(guY), 1.0 - fract(guY))));
          float guRp = step(1.0 - guFix, guH) * guIn;
          // The coat of the dome is carried on to one course of the drum.
          float guCt = 0.0;
          if (guT.z > 0.5 && guT.z < 1.5) guCt = step(2.5, guJ) * step(guJ, 3.5);
          if (guT.z > 1.5 && guT.z < 2.5) guCt = step(0.5, guJ) * step(guJ, 1.5);
          if (guT.z > 2.5) guCt = step(1.5, guJ) * step(guJ, 2.5) * step(1.5, mod(guD + 1.0, 3.0));
          guCt *= smoothstep(0.03, 0.08 + px, min(fract(guY), 1.0 - fract(guY)));
          guNew = max(guRp, guCt * 0.8);
          col = mix(col, guChalk, guFd * (0.6 + 0.4 * guW) * (1.0 - 0.6 * guNew)) * mix(1.0, guTn, 0.9);
          col *= mix(1.0, guTn > 1.0 ? 0.84 : 1.2, guNew) * (0.95 + 0.1 * guW);
        }
      }
      bsR = mix(bsR, 0.45, guNew * 0.6);
    }
  `;
  const STEEL = `
    if (guOn > 0.5 && y > 1.0) col *= guSilo > 0.5 ? 0.94 + 0.06 * guK : 0.9 + 0.12 * guTrap(guK).z;
  `;
  const SAND = `
    if (guOn > 0.5 && vPart.x > -0.5) {
      float guSand0 = bSand;
      float guW = bn(vObj.xz * 0.35 + vObj.y * 0.2 + guK * 4.0);
      float guLee = smoothstep(-0.3, 0.8, dot(vObj.xz / max(length(vObj.xz), 0.1), vec2(cos(guK * 1.9), sin(guK * 1.9))));
      float guHeap = (1.0 - smoothstep(0.2, 0.6 + guDrift * 3.2 * (0.6 + 0.8 * guW), max(h, 0.0))) * bSide;
      bSand = clamp(bSand * (0.65 + guDrift * 1.4) + guDrift * (guHeap * (0.5 + 0.5 * guLee) + bTop * 0.4 * (0.5 + guW) + 0.12 * guW), 0.0, 0.85);
      bSand *= 1.0 - guNew * 0.4;
      GU_KEEP
    }
  `;

  function build(G, name) {
    const c = G.frag.color_fragment, k = name + c.length, hit = made.get(k);
    if (hit && hit.was === c) return hit.now;
    if (!text) { text = pars(); stats.built++; }
    if (!G.frag.common.includes('varying vec4 vPart;')) throw new Error('used: missing vPart');
    const after = '// What stands out from the wall around this point.';
    const paint = D.FPScars && D.FPScars.PAINT, at = paint && c.includes(paint) ? paint : after;
    let now = put(c, 'vec3 bN = normalize(vObjN);', 'guRead(); vec3 bN = normalize(vObjN);');
    now = put(now, 'vec3 base = diffuseColor.rgb;', HEAD + 'vec3 base = diffuseColor.rgb;');
    now = put(now, at, { wall: WALL, slab: DECK, clad: CLAD, bsteel: STEEL }[name] + '\n' + at);
    const st = 'stain = clamp(stain, 0.0, 1.0) * (1.0 - wPaint * 0.5);';
    now = put(now, st, st + ' if (guOn > 0.5) stain *= guStain * (1.0 - guNew * 0.6);');
    const mix = 'col = mix(col, sandC, bSand);';
    now = put(now, mix, SAND.replace('GU_KEEP', name === 'clad' ? 'if (guSilo < 0.5) bSand = min(bSand, guSand0 * 0.9);' : '') + mix);
    made.set(k, { was: c, now });
    return now;
  }
  const DECODER = `
    float guCode = 0.0; vec4 guPart = vec4(0.0);
    void guRead() { guCode = vPart.z > 1.5 ? floor(vPart.z * 0.5 + 0.005) : 0.0; guPart = vec4(vPart.xy, vPart.z - guCode * 2.0, vPart.w); }
    #define vPart guPart
  `;

  /** G is the ground-view text of a building surface. Anything that does not fit comes back as it was. */
  function surface(G, name, m) {
    if (!G || !NAMES.includes(name)) return G;
    if (m) skins.add(m);
    if (broken) return linked.size && G.frag.color_fragment.includes('vec3 bN = normalize(vObjN);') ? Object.assign({}, G, { frag: Object.assign({}, G.frag, { common: G.frag.common + DECODER, color_fragment: G.frag.color_fragment.replace('vec3 bN = normalize(vObjN);', 'guRead(); vec3 bN = normalize(vObjN);') }) }) : G;
    try {
      if (!stats.prepared && !made.has(name + G.frag.color_fragment.length)) stats.late++;
      const now = build(G, name);
      linked.add(name);
      stats.patched++;
      return Object.assign({}, G, { frag: Object.assign({}, G.frag, { common: G.frag.common + text, color_fragment: now }) });
    } catch (e) { fail(e); return G; }
  }
  /** Ahead of the first tank entry. The building materials link it with the rest. */
  function prepare(g) {
    know(g);
    if (broken) return false;
    try {
      for (const n of NAMES) {
        const G = sources[n] && sources[n]();
        if (G) build(G, n);
      }
      stats.prepared++;
      return true;
    } catch (e) { fail(e); return false; }
  }

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const CELL = 128;
  // The roof plant of js/fp/airroofs.js, so that the same look stands in the same places.
  /** A frame on a deck: u along the item, v across it. */
  function frame(K, x, y, z, turned) {
    const at = (u, h, v) => (turned ? [x + v, y + h, z + u] : [x + u, y + h, z + v]);
    return {
      at, y,
      box: (m, w, h, d, u, h0, v) => { const p = at(u, h0, v); K.box(m, turned ? d : w, h, turned ? w : d, p[0], p[1], p[2]); },
      post: (m, u, h0, v, h, r0, r1, seg) => { const p = at(u, h0, v); K.post(m, p[0], p[1], p[2], h, r0, r1, seg); },
    };
  }

  function grille(K, C, x, y, z, r) {
    K.lathe(C.galv, x, y, z, [[r + 0.08, 0], [r + 0.06, 0.14], [r - 0.02, 0.14], [r - 0.04, 0.04]], 12);
    K.post(C.dark, x, y, z, 0.05, r, r, 12);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.4, c = Math.cos(a), s = Math.sin(a);
      K.hexa(C.steel, [x + c * r * 0.5, y + 0.08, z + s * r * 0.5], [c * r * 0.4, 0, s * r * 0.4], [0, 0.02, 0], [-s * r * 0.16, 0.02, c * r * 0.16]);
    }
    K.post(C.galv, x, y, z, 0.13, r * 0.2, r * 0.16, 8);
  }

  const ITEMS = {
    // Air handler on rails, fans in its lid and louvres down its flanks.
    handler: { w: 3.4, d: 1.9, make(K, C, F, R, col) {
      for (const s of [-0.6, 0.6]) F.box(C.iron, 3.3, 0.2, 0.16, 0, 0, s);
      F.box(col, 3.1, 1.15, 1.6, 0, 0.2, 0);
      F.box(C.galv, 3.2, 0.07, 1.7, 0, 1.35, 0);
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++) F.box(C.dark, 0.8, 0.7, 0.04, -1 + i, 0.42, s * 0.81);
      for (const u of [-0.75, 0.75]) { const p = F.at(u, 1.42, 0); grille(K, C, p[0], p[1], p[2], 0.58); }
      F.box(C.grey, 0.2, 0.5, 0.5, 1.62, 0.5, 0.3);
    } },
    // Pitched rooflight on a kerb.
    light: { w: 3.6, d: 2.0, make(K, C, F) {
      F.box(C.curb, 3.4, 0.35, 1.8, 0, 0, 0);
      const e = sub(F.at(1.6, 0, 0), F.at(-1.6, 0, 0));
      K.prism(C.glaze, [F.at(-1.6, 0.35, -0.8), F.at(-1.6, 0.35, 0.8), F.at(-1.6, 0.95, 0)], e);
      K.bar(C.galv, F.at(-1.65, 0.96, 0), F.at(1.65, 0.96, 0), 0.14, 0.1);
      for (let i = 0; i <= 3; i++) for (const s of [-1, 1]) K.bar(C.steel, F.at(-1.6 + i * 1.0667, 0.95, 0), F.at(-1.6 + i * 1.0667, 0.36, s * 0.82), 0.08, 0.08);
      for (const s of [-1, 1]) K.bar(C.galv, F.at(-1.65, 0.38, s * 0.82), F.at(1.65, 0.38, s * 0.82), 0.12, 0.1);
    } },
    // Horizontal pressure vessel on saddles.
    vessel: { w: 3.6, d: 1.6, make(K, C, F, R, col) {
      for (const u of [-1, 1]) F.box(C.curb, 0.35, 0.5, 1.2, u, 0, 0);
      const m = R() < 0.5 ? C.tank : col;
      K.cyl(m, F.at(-1.3, 0.95, 0), F.at(1.3, 0.95, 0), 0.62, 0.62, 14, false);
      for (const s of [-1, 1]) { K.cyl(m, F.at(s * 1.3, 0.95, 0), F.at(s * 1.6, 0.95, 0), 0.62, 0.4, 14, false); K.cyl(m, F.at(s * 1.6, 0.95, 0), F.at(s * 1.72, 0.95, 0), 0.4, 0.12, 14); }
      for (const u of [-0.6, 0.6]) K.cyl(C.iron, F.at(u - 0.05, 0.95, 0), F.at(u + 0.05, 0.95, 0), 0.66, 0.66, 14, false);
      F.post(C.steel, 0.2, 1.5, 0, 0.3, 0.14, 0.14, 8);
      F.post(C.rust, 0.2, 1.8, 0, 0.06, 0.24, 0.24, 10);
    } },
    // Ductwork on stools, dropping through the deck at both ends.
    duct: { w: 4.6, d: 1.1, make(K, C, F) {
      F.box(C.galv, 4.2, 0.55, 0.8, 0, 0.4, 0);
      for (const s of [-1, 1]) { F.box(C.galv, 0.7, 0.45, 0.8, s * 1.75, 0, 0); F.box(C.iron, 0.9, 0.1, 1.0, s * 1.75, 0, 0); }
      for (let i = -2; i <= 2; i++) F.box(C.steel, 0.08, 0.62, 0.88, i * 0.8, 0.37, 0);
      for (const u of [-0.6, 0.6]) F.box(C.iron, 0.12, 0.4, 0.7, u, 0, 0);
    } },
    // A rack of pipes.
    rack: { w: 4.4, d: 1.3, make(K, C, F, R, col) {
      const ms = [C.galv, C.ochre, col];
      for (let i = 0; i < 3; i++) {
        const v = (i - 1) * 0.4, r = i === 1 ? 0.15 : 0.11;
        K.pipe(ms[i], [F.at(-2, 0, v), F.at(-2, 0.55, v), F.at(2, 0.55, v), F.at(2, 0, v)], r);
      }
      for (const u of [-1.1, 0, 1.1]) { F.box(C.iron, 0.14, 0.1, 1.25, u, 0.32, 0); F.box(C.curb, 0.4, 0.32, 1.1, u, 0, 0); }
    } },
    // Access hatch.
    hatch: { w: 1.6, d: 1.6, make(K, C, F, R, col) {
      F.box(C.curb, 1.4, 0.4, 1.4, 0, 0, 0);
      F.box(col, 1.5, 0.1, 1.5, 0, 0.4, 0);
      for (const v of [-0.4, 0, 0.4]) F.box(C.steel, 1.3, 0.05, 0.08, 0, 0.5, v);
      F.box(C.ochre, 0.1, 0.08, 0.5, 0.55, 0.5, 0);
    } },
    // A cluster of cowled vents.
    vents: { w: 2.2, d: 1.4, make(K, C, F) {
      for (const [u, v, h] of [[-0.6, -0.2, 0.9], [0.5, 0.2, 1.2]]) {
        const p = F.at(u, 0, v);
        K.post(C.iron, p[0], p[1], p[2], 0.12, 0.42, 0.36, 12);
        K.post(C.galv, p[0], p[1], p[2], h, 0.24, 0.24, 12);
        K.post(C.dark, p[0], p[1] + h, p[2], 0.14, 0.2, 0.2, 10);
        K.lathe(C.galv, p[0], p[1] + h + 0.1, p[2], [[0.46, 0], [0.44, 0.06], [0.12, 0.3], [0, 0.32]], 14);
      }
    } },
    // Condenser cabinet.
    cooler: { w: 1.8, d: 1.8, make(K, C, F, R, col) {
      F.box(C.curb, 1.7, 0.15, 1.7, 0, 0, 0);
      F.box(col, 1.5, 1.0, 1.5, 0, 0.15, 0);
      F.box(C.dark, 1.54, 0.6, 1.1, 0, 0.35, 0); F.box(C.dark, 1.1, 0.6, 1.54, 0, 0.35, 0);
      const p = F.at(0, 1.15, 0); grille(K, C, p[0], p[1], p[2], 0.55);
    } },
    vent: { w: 0.9, d: 0.9, make(K, C, F) {
      const p = F.at(0, 0, 0);
      K.post(C.iron, p[0], p[1], p[2], 0.1, 0.36, 0.3, 10);
      K.post(C.galv, p[0], p[1], p[2], 0.7, 0.2, 0.2, 10);
      K.post(C.dark, p[0], p[1] + 0.7, p[2], 0.12, 0.17, 0.17, 8);
      K.lathe(C.galv, p[0], p[1] + 0.8, p[2], [[0.4, 0], [0.38, 0.06], [0, 0.28]], 12);
    } },
    cabinet: { w: 1.1, d: 0.9, make(K, C, F, R, col) {
      F.box(C.curb, 1.1, 0.12, 0.9, 0, 0, 0);
      F.box(col, 0.9, 0.8, 0.65, 0, 0.12, 0);
      F.box(C.galv, 1.0, 0.06, 0.75, 0, 0.92, 0);
      F.box(C.dark, 0.6, 0.3, 0.69, 0, 0.45, 0);
    } },
    // Stores under a tarp.
    stores: { w: 2.4, d: 1.6, make(K, C, F, R) {
      F.box(C.iron, 2.2, 0.12, 1.4, 0, 0, 0);
      F.box(C.olive, 1.1, 0.8, 1.2, -0.5, 0.12, 0);
      F.box(C.cream, 0.9, 0.55, 1.0, 0.6, 0.12, 0.1);
      F.box(R() < 0.5 ? C.clad : C.ochre, 0.6, 0.4, 0.6, -0.5, 0.92, 0.1);
    } },
  };

  /** Free floor on one deck. */
  function floorOf(B, F, blocks) {
    const y = BASE + B.bh + 0.2, hx = B.bw * 0.45 - 0.35, hz = B.bd * 0.45 - 0.35, S = 0.25;
    const nx = Math.floor((hx * 2) / S), nz = Math.floor((hz * 2) / S), used = new Uint8Array(nx * nz);
    const x0 = B.x - hx, z0 = B.z - hz;
    const hAt = (x, z) => F.H[Math.floor((z + F.ext / 2) / F.cell) * CELL + Math.floor((x + F.ext / 2) / F.cell)];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + (i + 0.5) * S, z = z0 + (j + 0.5) * S;
      let busy = blocks.some((b) => Math.abs(x - b.x) < b.hx && Math.abs(z - b.z) < b.hz);
      for (let a = -1; a <= 1 && !busy; a++) for (let b = -1; b <= 1; b++) if (hAt(x + a * 0.3, z + b * 0.3) > y + 0.12) { busy = true; break; }
      used[j * nx + i] = busy ? 1 : 0;
    }
    const span = (x, z, w, d, m) => [Math.floor((x - w / 2 - m - x0) / S), Math.floor((z - d / 2 - m - z0) / S), Math.ceil((x + w / 2 + m - x0) / S), Math.ceil((z + d / 2 + m - z0) / S)];
    return {
      y, hx, hz,
      free(x, z, w, d, m = 0.3) {
        if (Math.abs(x - B.x) + w / 2 > hx || Math.abs(z - B.z) + d / 2 > hz) return false;
        const [a, b, c, e] = span(x, z, w, d, m);
        for (let j = Math.max(0, b); j < Math.min(nz, e); j++) for (let i = Math.max(0, a); i < Math.min(nx, c); i++) if (used[j * nx + i]) return false;
        return true;
      },
      take(x, z, w, d) {
        const [a, b, c, e] = span(x, z, w, d, 0);
        for (let j = Math.max(0, b); j < Math.min(nz, e); j++) for (let i = Math.max(0, a); i < Math.min(nx, c); i++) used[j * nx + i] = 1;
      },
    };
  }

  /** The calls of js/fp/airroofs.js, written into the kit of js/fp/dress.js. */
  function adapter(K) {
    return {
      begin: (m, k) => K.begin(m, k), quad: (...a) => K.quad(...a), end: () => K.end(),
      hexa: (m, c, X, Y, Z, k) => K.hexa(m, c, X, Y, Z, k),
      box: (m, w, h, d, x, y, z) => K.box(m, w, h, d, x, y + h / 2, z),
      bar: (m, a, b, t, t2) => K.bar(m, a, b, t, t2),
      cyl: (m, a, b, r0, r1, seg, cap) => K.cyl(m, a, b, r0, r1, Math.min(seg || 8, 12), cap === false ? 0 : Math.abs(b[1] - a[1]) > 0.9 * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) && b[1] > a[1] ? 2 : 3),
      post: (m, x, y, z, h, r0, r1, seg) => K.cyl(m, [x, y, z], [x, y + h, z], r0, r1, Math.min(seg || 8, 12), 2),
      lathe: (m, x, y, z, pts, seg) => K.lathe(m, x, y, z, pts, seg > 20 ? 24 : Math.min(seg || 8, 12)),
      prism: (m, p, e) => K.prism(m, p, e),
      pipe: (m, p, r) => K.pipe(m, p, r, 6),
    };
  }

  // ---------- walls of the windtrap ----------
  // Each fills one bay of half width `hw`, below the window or over it, and stays on the slab.
  const WALLS = {
    cistern(H, K, W, C, u, hw, col, s) {
      const p = W.at(u + s * (hw - 0.7), 0, 0.85);
      K.lathe(C.stone, p[0], BASE, p[2], [[0.62, 0], [0.62, 0.15], [0.55, 0.2]], 16);
      K.lathe(col, p[0], BASE + 0.2, p[2], [[0.55, 0], [0.55, 1.5], [0.45, 1.65], [0, 1.75]], 16);
      for (const h of [0.5, 1.0, 1.45]) K.lathe(C.galv, p[0], BASE + h, p[2], [[0.55, -0.04], [0.59, -0.03], [0.59, 0.03], [0.55, 0.04]], 16);
      K.pipe(C.galv, [[p[0], BASE + 1.9, p[2]], [p[0], BASE + 3.5, p[2]], W.at(u + s * (hw - 0.7), BASE + 3.6, 0.5), W.at(u + s * (hw - 0.7), BASE + 3.6, -0.2)], 0.09);
      H.manifold(K, W, C, u - s * 0.6, BASE + 0.2, BASE + 1.2, 1.4, C.galv);
    },
    manifold(H, K, W, C, u, hw) { H.manifold(K, W, C, u, BASE + 0.2, BASE + 1.25, Math.min(hw * 2 - 0.6, 2.6), C.galv); },
    drums(H, K, W, C, u, hw, col, s) {
      for (let i = 0; i < 4; i++) {
        const p = W.at(u + (i - 1.5) * 0.65, 0, 0.7 + (i % 2) * 0.15), m = i === 2 ? C.cream : col;
        K.lathe(m, p[0], BASE, p[2], [[0.29, 0], [0.29, 0.27], [0.31, 0.3], [0.29, 0.33], [0.29, 0.57], [0.31, 0.6], [0.29, 0.63], [0.29, 0.9], [0, 0.9]], 12);
      }
      W.box(C.galv, u + s * 0.3, BASE + 1.05, 1.8, 0.1, 0.1, 0.3);
    },
    awning(H, K, W, C, u, hw, col, s, win) {
      // Canvas shade over the window on two posts.
      W.run(C.canvas, u - hw, u + hw, [[0.3, win + 0.75], [1.3, win + 0.35], [1.3, win + 0.28], [0.3, win + 0.68]]);
      W.solid(C.canvas, u, win + 0.25, hw * 2, 0.16, 1.26, 1.32, 'plain');
      for (const k of [-1, 1]) W.solid(C.galv, u + k * (hw - 0.1), (BASE + win + 0.3) / 2, 0.08, win + 0.3 - BASE, 1.22, 1.3, 'plain');
      W.solid(C.wood, u + s * 0.3, BASE + 0.45, 1.6, 0.08, 0.45, 0.85, 'plain');
      for (const k of [-0.6, 0.6]) W.solid(C.galv, u + s * 0.3 + k, BASE + 0.21, 0.08, 0.42, 0.5, 0.8, 'plain');
      W.solid(col, u - s * 0.9, BASE + 0.35, 0.6, 0.7, 0.4, 0.9, 'plain');
    },
    cabinets(H, K, W, C, u, hw, col, s) {
      H.cabinet(W, C, u + s * (hw - 0.65), BASE + 0.75, 1.1, 1.0, col, 0);
      H.cabinet(W, C, u - s * 0.4, BASE + 0.65, 0.7, 0.8, C.grey, 0);
      W.pipe(C.galv, [[u - hw + 0.2, BASE + 1.2, 0.15], [u + hw - 0.2, BASE + 1.2, 0.15]], 0.06);
    },
    ladder(H, K, W, C, u, hw, col, s, win, top) {
      const lu = u + s * (hw - 0.35);
      H.ladder(K, W, C, lu, BASE + 0.1, top + 1.5, 0.65);
      H.cabinet(W, C, u - s * 0.5, BASE + 0.65, 0.9, 0.8, col, 0);
    },
    tarp(H, K, W, C, u, hw, col, s) {
      const l = Math.min(hw - 0.1, 1.4);
      W.solid(C.wood, u, BASE + 0.06, l * 2, 0.12, 0.4, 1.4, 'plain');
      W.run(C.canvas, u - l + 0.05, u + l - 0.05, [[0.45, BASE + 0.12], [1.35, BASE + 0.12], [1.3, BASE + 0.7], [1.0, BASE + 1.05], [0.6, BASE + 1.05], [0.45, BASE + 0.8]]);
      for (const k of [-0.6, 0.6]) {
        W.bar(C.olive, [u + k, BASE + 1.08, 0.6], [u + k, BASE + 1.08, 1.0], 0.08, 0.05);
        W.bar(C.olive, [u + k, BASE + 1.08, 1.0], [u + k, BASE + 0.72, 1.33], 0.08, 0.05);
        W.bar(C.olive, [u + k, BASE + 0.72, 1.33], [u + k, BASE + 0.15, 1.38], 0.08, 0.05);
      }
      W.solid(col, u + s * 0.9, BASE + 0.25, 0.4, 0.5, 1.0, 1.45, 'plain');
    },
    stores(H, K, W, C, u, hw, col, s, win, top, R) { H.stores(K, W, C, u, hw * 2, R); },
    fins(H, K, W, C, u, hw, col) {
      const l = Math.min(hw * 2 - 0.3, 2.8);
      W.solid(col, u, BASE + 0.2, l, 0.4, 0.4, 1.1);
      for (let i = 0; i < 7; i++) W.solid(C.galv, u + (i - 3) * (l - 0.3) / 6, BASE + 0.8, 0.18, 0.8, 0.45, 1.05, 'plain');
      W.solid(col, u, BASE + 1.25, l, 0.1, 0.4, 1.1, 'plain');
      W.pipe(C.galv, [[u + l / 2, BASE + 0.3, 0.75], [u + l / 2 + 0.1, BASE + 0.3, 0.75], [u + l / 2 + 0.1, BASE + 3.5, 0.75], [u + l / 2 + 0.1, BASE + 3.6, -0.2]], 0.08);
    },
    duct(H, K, W, C, u, hw, col, s, win, top) {
      const du = u + s * (hw - 0.5), o = 0.85;
      W.box(C.cream, du, (BASE + top + 0.6) / 2, 0.8, top + 0.6 - BASE, 0.35, o);
      for (let y = BASE + 0.6; y < top + 0.5; y += 0.7) W.box(C.galv, du, y, 0.88, 0.07, 0.33, o + 0.04);
      W.run(C.cream, du - 0.4, du + 0.4, [[-0.4, top + 0.6], [o, top + 0.6], [o - 0.1, top + 1.1], [0.4, top + 1.25], [-0.4, top + 1.25]]);
      W.box(col, u - s * 0.5, BASE + 0.5, hw * 2 - 1.2, 0.9, 0.3, 0.8);
      H.louvre(W, C, u - s * 0.5, BASE + 0.5, hw * 2 - 1.6, 0.55, 0.81, C.galv);
    },
    handler(H, K, W, C, u, hw, col) {
      W.solid(C.galv, u, BASE + 0.08, hw * 2 - 0.3, 0.16, 0.35, 1.3, 'plain');
      W.solid(col, u, BASE + 0.65, hw * 2 - 0.4, 1.0, 0.4, 1.25);
      W.solid(C.galv, u, BASE + 1.2, hw * 2 - 0.3, 0.08, 0.35, 1.3, 'plain');
      for (const k of [-0.7, 0.7]) H.louvre(W, C, u + k, BASE + 0.65, 0.9, 0.6, 1.26, C.galv);
    },
    vessel(H, K, W, C, u, hw, col) {
      const l = hw - 0.35;
      for (const k of [-0.8, 0.8]) W.solid(C.stone, u + k, BASE + 0.2, 0.3, 0.4, 0.5, 1.2);
      W.cyl(col, [u - l, BASE + 0.8, 0.85], [u + l, BASE + 0.8, 0.85], 0.5, 16, 0);
      for (const k of [-1, 1]) K.cyl(col, W.at(u + k * l, BASE + 0.8, 0.85), W.at(u + k * (l + 0.25), BASE + 0.8, 0.85), 0.5, 0.15, 16, 2);
      for (const k of [-0.5, 0.5]) W.cyl(C.galv, [u + k - 0.04, BASE + 0.8, 0.85], [u + k + 0.04, BASE + 0.8, 0.85], 0.53, 16, 0);
      W.pipe(C.galv, [[u + l - 0.1, BASE + 1.2, 0.85], [u + l - 0.1, BASE + 3.5, 0.85], [u + l - 0.1, BASE + 3.6, -0.2]], 0.09);
    },
    bottles(H, K, W, C, u, hw, col, s, win, top, R) { H.bottles(K, W, C, u + s * 0.5, 1.8, R); H.cabinet(W, C, u - s * 1.0, BASE + 0.7, 0.6, 0.8, col, 0); },
  };

  // ---------- funnels ----------
  const flare = (h) => (h < 2 ? 1.6 + 0.05 * h : h < 4.5 ? 1.7 + 0.2 * (h - 2) : 2.2 + 0.4 * (h - 4.5));
  function funnel(H, K, C, F, i, look, col) {
    const { x, y, z } = F, out = i ? 0 : Math.PI;
    const at = (a, r, h, s = 0) => [x + Math.cos(a) * r - Math.sin(a) * s, y + h, z + Math.sin(a) * r + Math.cos(a) * s];
    const on = (a, h, e = 0, s = 0) => at(a, flare(h) + e, h, s);
    for (const [r, yy] of [[1.7, 2], [2.2, 4.5]]) K.lathe(C.galv, x, y + yy, z, [[r - 0.05, -0.14], [r + 0.16, -0.08], [r + 0.18, 0.06], [r, 0.14]], 28);
    K.hoop(C.galv, x, y + 7.02, z, 3.15, 0.14, 28, 0, TAU, 4);
    K.lathe(C.steel, x, y + 0.8, z, [[2.0, -0.05], [2.0, 0.06], [1.6, 0.1]], 28);
    const hoop = (h, m, t = 1) => { const r = flare(h) + 0.14; K.lathe(m, x, y + h, z, [[r - 0.12, -0.08 * t], [r + 0.05, -0.06 * t], [r + 0.07, 0.06 * t], [r - 0.08, 0.08 * t]], 24); };
    const ladder = (a, top) => {
      for (const s of [-0.22, 0.22]) K.bar(C.galv, at(a, 2.6, 0.2, s), at(a, 2.6, top, s), 0.07);
      for (let h = 0.5; h < top; h += 0.35) K.rod(C.galv, at(a, 2.6, h, -0.22), at(a, 2.6, h, 0.22), 0.04);
      for (const h of [1.5, 3.2]) for (const s of [-0.22, 0.22]) K.bar(C.galv, on(a, h, 0, s), at(a, 2.6, h, s), 0.06);
    };
    const riser = (a, m) => {
      K.pipe(m, [at(a, 2.8, 0.2), at(a, 2.8, 0.8), on(a, 1.4, 0.4), on(a, 2, 0.4), on(a, 4.5, 0.4), on(a, 5.8, 0.35), on(a, 6.1, 0.05)], 0.14);
      for (const h of [2.5, 3.8]) K.bar(C.galv, on(a, h), on(a, h, 0.4), 0.08);
    };
    const b = Math.PI / 8;
    if (look.funnel === 'risers') {
      riser(out + b + 0.8, C.cream); riser(out - b - 0.8, C.galv); riser(out + b, C.cream);
      if (!i) ladder(out - b, 4.6);
    } else if (look.funnel === 'ladder') {
      if (!i) {
        ladder(out + b + 0.8, 4.5);
        for (let k = 0; k < 6; k++) { const a = k * TAU / 6 + b; K.bar(C.galv, on(a, 3.2, 0.05), at(a, 2.9, 4.2), 0.1); }
      } else {
        hoop(3.2, col); hoop(5.7, col);
        riser(out + b, C.cream);
        // A second, shorter walkway on the other funnel.
        K.lathe(C.galv, x, y + 2.1, z, [[1.75, -0.1], [2.6, -0.05], [2.6, 0.05], [1.75, 0.05]], 10, out - 0.9, out + 0.9);
        K.hoop(C.ochre, x, y + 2.9, z, 2.58, 0.05, 10, out - 0.9, out + 0.9, 3);
        for (let k = 0; k < 5; k++) { const a = out - 0.9 + k * 0.45; K.bar(C.galv, at(a, 2.58, 2.1), at(a, 2.58, 2.9), 0.08); }
      }
    } else if (look.funnel === 'hoops') {
      for (const h of [2.8, 3.6, 5.2, 5.9]) hoop(h, C.galv, 0.7);
      const a = out + (i ? 0.4 : 1.2), c = Math.cos(a), s = Math.sin(a);
      K.hexa(col, on(a, 3.2, 0.22), [c * 0.2, 0, s * 0.2], [0, 0.4, 0], [-s * 0.4, 0, c * 0.4]);
      K.pipe(C.galv, [on(a, 2.9, 0.25), on(a, 2, 0.3), on(a, 1.0, 0.3)], 0.08);
      for (let h = 1.2; h < 4.4; h += 0.35) K.rod(C.galv, on(out - 0.6, h, 0.3, -0.22), on(out - 0.6, h, 0.3, 0.22), 0.04);
      for (const e of [-0.22, 0.22]) for (const h of [1.2, 2.8, 4.2]) K.rod(C.galv, on(out - 0.6, h, 0, e), on(out - 0.6, h, 0.3, e), 0.04);
    } else if (look.funnel === 'fins') {
      for (let k = 0; k < 8; k++) {
        const a = b + k * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
        K.bar(k % 2 ? C.galv : col, on(a, 2.3, 0.2), on(a, 4.2, 0.2), 0.1, 0.45, [-s, 0, c]);
        K.bar(col, on(a, 4.8, 0.18), on(a, 6.2, 0.18), 0.1, 0.35, [-s, 0, c]);
        K.rod(C.galv, at(a, 1.95, 0.85), on(a, 2.4, 0.35), 0.05);
      }
    } else if (look.funnel === 'intakes') {
      for (const a of [out + b, out - b - 0.8, out + b + 0.8]) {
        const c = Math.cos(a), s = Math.sin(a);
        K.hexa(C.cream, on(a, 3.1, 0.3), [c * 0.35, 0, s * 0.35], [0, 0.55, 0], [-s * 0.55, 0, c * 0.55]);
        for (let k = 0; k < 4; k++) K.hexa(C.galv, on(a, 2.8 + k * 0.2, 0.68 - (k - 1.5) * 0.04), [c * 0.04, 0, s * 0.04], [0, 0.05, 0], [-s * 0.45, 0, c * 0.45], 'plain');
        for (const e of [-0.4, 0.4]) K.rod(C.galv, on(a, 1.5, 0, e), on(a, 2.6, 0.7, e), 0.05);
      }
      hoop(5.5, col);
    } else {
      hoop(3.2, col); hoop(5.8, col);
      riser(out + b, col);
      const a = out + (i ? -1.2 : 1.2), p = at(a, 2.6, 0);
      K.lathe(col, p[0], y + 0.2, p[2], [[0.45, 0], [0.45, 2.0], [0.3, 2.3], [0, 2.35]], 14);
      for (const h of [0.7, 1.6]) K.lathe(C.galv, p[0], y + h, p[2], [[0.45, -0.04], [0.49, -0.03], [0.49, 0.03], [0.45, 0.04]], 14);
      K.pipe(C.galv, [[p[0], y + 2.5, p[2]], [p[0], y + 3.2, p[2]], on(a, 3.4, 0)], 0.1);
      for (const e of [-0.12, 0.12]) K.rod(C.galv, at(a, 3.1, 0.5, e), at(a, 3.1, 1.9, e), 0.04);
      for (let h = 0.6; h < 1.9; h += 0.3) K.rod(C.galv, at(a, 3.1, h, -0.12), at(a, 3.1, h, 0.12), 0.04);
    }
  }

  // ---------- drums of the silo ----------
  const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  function drum(H, K, L, C, S, i, look, marks, R) {
    const { r, h, x, z } = S, top = BASE + h, col = C[look.main], trim = BASE + h * 0.85;
    const taken = marks.filter((m) => Math.hypot(m.p[0] - x, m.p[2] - z) < r + 0.8).map((m) => ({ a: Math.atan2(m.p[2] - z, m.p[0] - x), w: (m.hw + 0.1) / r, lo: m.p[1] - m.hh, hi: m.p[1] + m.hh }));
    const at = (a, rr, y, s = 0) => [x + Math.cos(a) * rr - Math.sin(a) * s, y, z + Math.sin(a) * rr + Math.cos(a) * s];
    const clear = (a, w, lo = 0, hi = 20) => taken.every((t) => angDiff(t.a, a) > t.w + w / r || hi < t.lo || lo > t.hi);
    const free = (a, reach, w) => {
      if (!clear(a, w)) return false;
      const [px, , pz] = at(a, r + reach, 0);
      if (Math.abs(px) > L.w / 2 - 0.4 - w * 0.5 || Math.abs(pz) > L.d / 2 - 0.4 - w * 0.5) return false;
      // The ways out between the drums.
      if ((Math.abs(px) < 1.4 + w * 0.5 && pz > 0) || (Math.abs(pz) < 1.2 + w * 0.5 && px > 0) || Math.hypot(px, pz) < 1.8) return false;
      return !L.silos.some((q) => q !== S && Math.hypot(q.x - px, q.z - pz) < q.r + 0.9);
    };
    const used = [];
    const pick = (start, reach, w) => {
      for (let k = 0; k < 30; k++) {
        const a = start + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.2;
        if (free(a, reach, w) && used.every(([q, e]) => angDiff(q, a) > (e + w) / r + 0.12)) { used.push([a, w]); return a; }
      }
      return null;
    };
    const slab = (m, a, y, rr, w, hh, d) => { const c = Math.cos(a), s = Math.sin(a); K.hexa(m, at(a, rr, y), [c * d / 2, 0, s * d / 2], [0, hh / 2, 0], [-s * w / 2, 0, c * w / 2], 'plain'); };
    const ring = (m, y, e, t) => {
      const hit = taken.filter((q) => y + t > q.lo && y - t < q.hi);
      const pts = [[r - 0.02, -t], [r + e, -t * 0.8], [r + e, t * 0.8], [r - 0.02, t]];
      if (!hit.length) { K.lathe(m, x, y, z, pts, 28); return; }
      const q = hit[0], a0 = q.a + q.w, a1 = q.a + TAU - q.w;
      if (taken.every((o) => o === q || y + t < o.lo || y - t > o.hi)) K.lathe(m, x, y, z, pts, 24, a0, a1);
    };
    const rail = (a0, a1, y, rr, m) => {
      const n = Math.max(2, Math.round((a1 - a0) * rr / 0.8));
      K.hoop(m, x, y + 1.0, z, rr, 0.06, n, a0, a1, 3);
      K.hoop(m, x, y + 0.5, z, rr, 0.05, n, a0, a1, 3);
      for (let k = 0; k <= n; k++) { const a = a0 + ((a1 - a0) * k) / n; K.bar(m, at(a, rr, y), at(a, rr, y + 1), 0.07); }
    };
    const out = Math.atan2(z, x), sg = i % 2 ? -1 : 1;
    K.lathe(C.steel, x, BASE + 1.0, z, [[r + 0.16, 0], [r, 0.12]], 28);
    K.lathe(C.steel, x, top, z, [[r - 0.02, -0.16], [r + 0.14, -0.12]], 28);

    const stair = look.kit[i % look.kit.length] === 'stair';
    const la = pick(out + sg * 0.6, 1.0, 0.5);
    if (la != null && !stair) {
      for (const s of [-0.25, 0.25]) {
        K.bar(C.galv, at(la, r + 0.3, BASE + 1.0, s), at(la, r + 0.3, top + 1.0, s), 0.07);
        for (let y = BASE + 1.6; y < top; y += 1.6) K.bar(C.galv, at(la, r - 0.05, y, s), at(la, r + 0.3, y, s), 0.05);
      }
      for (let y = BASE + 1.3; y < top + 0.2; y += 0.32) K.rod(C.galv, at(la, r + 0.3, y, -0.25), at(la, r + 0.3, y, 0.25), 0.04);
      if (look.drum !== 'bands') {
        const c = at(la, r + 0.6, 0);
        for (let y = BASE + 2.8; y <= top + 1.0; y += 0.9) K.hoop(C.galv, c[0], y, c[2], 0.38, 0.03, 6, la - 2.3, la + 2.3, 2);
        for (const k of [-1.5, 0, 1.5]) K.bar(C.galv, [c[0] + Math.cos(la + k) * 0.38, BASE + 2.8, c[2] + Math.sin(la + k) * 0.38], [c[0] + Math.cos(la + k) * 0.38, top + 1.0, c[2] + Math.sin(la + k) * 0.38], 0.05);
      }
    }
    if (stair && la != null) {
      // A stair wound up the drum, over a stretch that is clear.
      let best = null;
      for (let k = 0; k < 30 && !best; k++) {
        const a = la + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.2;
        let ok = true;
        for (let j = 0; j <= 6 && ok; j++) ok = free(a + j * 0.18, 0.9, 0.3);
        if (ok) best = a;
      }
      used.pop();
      if (best != null) {
        used.push([best + 0.54, 2.1]);
        const n = 16;
        for (let j = 0; j < n; j++) {
          const a = best + (j / n) * 1.08, y = BASE + 0.6 + (j / n) * (h - 0.6);
          slab(C.galv, a, y, r + 0.45, 0.32, 0.06, 0.7);
          if (j % 3 === 0) K.bar(C.ochre, at(a, r + 0.8, y), at(a, r + 0.8, y + 0.9), 0.06);
          if (j) {
            const b = a - 1.08 / n, y0 = y - (h - 0.6) / n;
            K.bar(C.ochre, at(b, r + 0.8, y0 + 0.9), at(a, r + 0.8, y + 0.9), 0.08);
            K.bar(col, at(b, r + 0.8, y0), at(a, r + 0.8, y), 0.08, 0.2);
            K.rod(C.ochre, at(b, r + 0.8, y0 + 0.45), at(a, r + 0.8, y + 0.45), 0.04);
          }
        }
      } else {
        used.push([la, 0.5]);
        for (const s of [-0.25, 0.25]) K.bar(C.galv, at(la, r + 0.3, BASE + 1.0, s), at(la, r + 0.3, top + 1.0, s), 0.07);
        for (let y = BASE + 1.3; y < top + 0.2; y += 0.32) K.rod(C.galv, at(la, r + 0.3, y, -0.25), at(la, r + 0.3, y, 0.25), 0.04);
      }
    }

    const kits = stair ? ['blower'] : look.kit.filter((k) => k !== 'stair');
    kits.forEach((k, j) => {
      const w = { gauge: 0.35, hatch: 0.8, chute: 0.8, twin: 0.5, blower: 0.9 }[k];
      const a = pick(out - sg * (j ? 0.1 : 0.7) + (R() - 0.5) * 0.2, 1.1, w);
      if (a == null) return;
      if (k === 'gauge') {
        slab(C.cream, a, BASE + 3.3, r + 0.14, 0.35, 4.0, 0.1);
        K.thin(true, () => { for (let q = 0; q < 10; q++) slab(C.galv, a, BASE + 1.5 + q * 0.4, r + 0.2, q % 2 ? 0.15 : 0.28, 0.05, 0.03); });
        slab(C.ochre, a, BASE + 1.8 + ((i + look.k) % 4) * 0.8, r + 0.24, 0.4, 0.15, 0.08);
        K.pipe(C.galv, [at(a, r + 0.25, BASE + 1.2, 0.3), at(a, r + 0.25, top + 0.4, 0.3), at(a, r * 0.75, top + 1.4, 0.3)], 0.1);
      } else if (k === 'hatch') {
        slab(col, a, BASE + 2.0, r + 0.1, 1.3, 1.5, 0.4);
        slab(C.galv, a, BASE + 2.0, r + 0.32, 1.0, 1.2, 0.05);
        slab(C.ochre, a + 0.08, BASE + 2.0, r + 0.37, 0.08, 0.3, 0.06);
        slab(col, a, BASE + 3.0, r + 0.35, 1.6, 0.08, 0.8);
        K.pipe(C.galv, [at(a, r + 0.3, BASE + 3.05), at(a, r + 0.3, top + 0.5), at(a, r * 0.75, top + 1.4), at(a, r * 0.65, top + 1.1)], 0.14, 10);
      } else if (k === 'chute') {
        slab(col, a, BASE + 3.2, r + 0.35, 1.2, 1.0, 0.8);
        K.cyl(col, at(a, r + 0.4, BASE + 2.7), at(a, r + 0.7, BASE + 1.8), 0.5, 0.2, 12, 3);
        K.cyl(C.galv, at(a, r + 0.7, BASE + 1.8), at(a, r + 0.7, BASE + 1.5), 0.2, 0.2, 10, 3);
        for (const s of [-0.5, 0.5]) K.bar(C.galv, at(a, r, BASE + 1.8, s), at(a, r + 0.7, BASE + 2.7, s), 0.08);
        slab(C.ochre, a, BASE + 2.75, r + 0.78, 1.1, 0.08, 0.05);
      } else if (k === 'twin') {
        for (const s of [-0.25, 0.25]) K.pipe(s > 0 ? col : C.galv, [at(a, r + 0.8, BASE, s), at(a, r + 0.8, BASE + 1.4, s), at(a, r + 0.4, BASE + 1.9, s), at(a, r + 0.4, top + 0.5, s), at(a, r * 0.75, top + 1.45, s), at(a, r * 0.65, top + 1.1, s)], 0.16, 10);
        for (const y of [2.6, 4.2, 5.2]) slab(C.galv, a, BASE + y, r + 0.25, 0.9, 0.1, 0.5);
      } else {
        slab(col, a, BASE + 0.7, r + 0.65, 1.5, 1.2, 0.8);
        K.cyl(C.galv, at(a, r + 1.05, BASE + 0.7), at(a, r + 1.12, BASE + 0.7), 0.45, 0.45, 16, 2);
        for (let q = -1; q <= 1; q++) K.bar(C.steel, at(a, r + 1.15, BASE + 0.7 + q * 0.2, -0.35), at(a, r + 1.15, BASE + 0.7 + q * 0.2, 0.35), 0.05);
        slab(C.galv, a, BASE + 3.3, r + 0.3, 0.6, 4.0, 0.45);
        for (const y of [2.2, 3.4, 4.6]) slab(col, a, BASE + y, r + 0.3, 0.7, 0.1, 0.52);
        slab(C.galv, a, BASE + 5.2, r + 0.25, 0.6, 0.4, 0.5);
      }
    });

    if (look.drum === 'staves') {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU + 0.13;
        const [px, , pz] = at(a, r + 0.2, 0);
        if ((Math.abs(px) < 0.9 && pz > 0) || (Math.abs(pz) < 0.9 && px > 0)) continue;
        if (!clear(a, 0.15) || used.some(([q, e]) => angDiff(q, a) < (e + 0.1) / r)) continue;
        slab(col, a, (BASE + 1.1 + trim - 0.3) / 2, r + 0.12, 0.2, trim - 0.3 - BASE - 1.1, 0.2);
      }
      rail(out - 1.1, out + 1.1, top, r + 0.05, C.ochre);
    } else if (look.drum === 'bands') {
      ring(col, BASE + h * 0.4, 0.18, 0.22); ring(col, BASE + h * 0.6, 0.18, 0.22);
      ring(C.galv, BASE + h * 0.2, 0.14, 0.08);
    } else if (look.drum === 'hoops') {
      for (const k of [0.3, 0.5, 0.7]) ring(C.galv, BASE + h * k, 0.16, 0.08);
      if (i % 2 === 0) rail(out - 0.9, out + 0.9, top, r + 0.05, C.ochre);
    } else {
      ring(col, BASE + h * 0.2, 0.16, 0.14);
      if (i !== 2) {
        // A walkway round the outer side, above the numbers.
        const y = trim - 0.45, a0 = out - 0.8, a1 = out + 0.8;
        if (clear(out, 3.0, y - 0.8, y + 1.1)) {
          K.lathe(C.galv, x, y, z, [[r, -0.1], [r + 0.8, -0.1], [r + 0.8, 0.02], [r, 0.02]], 12, a0, a1);
          rail(a0, a1, y, r + 0.78, C.ochre);
          for (let k = 0; k < 5; k++) { const a = a0 + ((a1 - a0) * k) / 4; K.bar(C.galv, at(a, r, y - 0.7), at(a, r + 0.7, y - 0.1), 0.08); }
        }
      }
    }
  }

  // ---------- the kit of one look ----------
  function kit(H, L, C, variant) {
    const k = variant - FIRST, look = Object.assign({ k }, LOOKS[L.type][k]), silo = L.type === 'silo';
    const air = D.AirUsed && D.AirUsed.kit(L, D.AirUsed.FIRST + k);
    if (!air) throw new Error('used: no flight kit');
    const T = H.THREE, of = (m, c) => ({ m, c: new T.Color(c) }), M = L.mats;
    Object.assign(C, { curb: of(M.wall, '#8a7b66'), paver: of(M.wall, '#9a8c78'), glaze: of(M.bsteel, '#3a4650'), blade: of(M.bsteel, '#55524c'), rib: of(M.clad, '#7a4a2e') });
    air.paint(C);
    const col = C[look.main];
    let n = k;
    const code = k + (silo ? 8 : 0);
    return {
      win: (r) => (silo ? 0 : look.win[r < 0.8 ? 0 : 1]),
      shade: col,
      bay(K, W, b, u, hw, top, R, hits) {
        if (hits(u - hw, u + hw, 0, 20)) return false;
        const kind = look.walls[n++ % look.walls.length];
        WALLS[kind](H, K, W, C, u, hw, col, n % 2 ? 1 : -1, b.win[0] || BASE + 1.86, top, R);
        return true;
      },
      pier(K, W, u, top, i, f) {
        if ((i + f + k) % 3) return;
        if (k === 2 || k === 5) W.run(C.wall2, u - 0.22, u + 0.22, [[0.3, BASE], [0.8, BASE], [0.8, BASE + 0.6], [0.45, BASE + 2.0], [0.3, BASE + 2.0]]);
        else if (k === 0 || k === 3) {
          W.pipe(C.galv, [[u, top + 0.3, 0.5], [u, BASE + 0.3, 0.5], [u, BASE + 0.15, 0.7]], 0.09);
          for (const y of [1.2, 2.4]) W.cyl(C.galv, [u, BASE + y, 0.5], [u, BASE + y + 0.08, 0.5], 0.12, 8, 0);
        }
      },
      *fit(K, marks, R) {
        const A = adapter(K);
        let hsh = 11; for (const ch of L.type) hsh = (hsh * 31 + ch.charCodeAt(0)) % 9973;
        const AR = rng(hsh * 7 + (D.AirUsed.FIRST + k) * 131 + 3);
        if (silo) {
          for (const [i, S] of L.silos.entries()) { drum(H, K, L, C, S, i, look, marks, R); yield; }
          air.fit(A, C, AR);
          return;
        }
        const blocks = [];
        air.room(blocks);
        L.funnels.forEach((F, i) => {
          funnel(H, K, C, F, i, look, col);
          blocks.push({ x: F.x, z: F.z, hx: 2.9, hz: 2.9 });
        });
        yield;
        const B = L.blocks[0], y = BASE + B.bh + 0.2, src = L.body.children.map((o) => o.geometry.attributes.position.array);
        const F = yield* D.AirRoofs.kit.raising(L, src, y + 0.12, y + 2.2);
        yield* air.furnish({ floorOf, frame, ITEMS }, A, C, B, F, AR, blocks);
        air.fit(A, C, AR);
        if (look.fit.includes('mast')) {
          // A taller vane, read from the ground.
          const x = (L.funnels[0].x + L.funnels[1].x) / 2, z = L.funnels[0].z + 1.2, y0 = L.funnels[0].y + 5.3;
          K.cyl(C.galv, [x, y0, z], [x, y0 + 3.0, z], 0.1, 0.07, 8, 2);
          K.bar(C.galv, [x - 0.6, y0 + 2.5, z], [x + 0.6, y0 + 2.5, z], 0.08);
          for (const s of [-0.6, 0.6]) K.cyl(C.cream, [x + s, y0 + 2.45, z], [x + s, y0 + 2.65, z], 0.12, 0.15, 8, 3);
          K.bar(C.ochre, [x, y0 + 3.0, z - 0.5], [x, y0 + 3.0, z + 0.5], 0.08, 0.25);
        }
        if (look.fit.includes('bridge')) {
          const [P, Q] = L.funnels, x = (P.x + Q.x) / 2;
          for (const s of [-0.5, 0.5]) K.bar(C.galv, [x + (s * 1.5), P.y + 0.2, P.z + 0.4], [x + s * 1.5, P.y + 4.3, P.z + 0.4], 0.12);
        }
      },
      wants: (m) => NAMES.some((n) => M[n] === m),
      tag(g, m) {
        const a = g.attributes.bPart;
        if (!a || !NAMES.some((n) => M[n] === m)) return;
        const arr = a.array, add = 2 * (code + 1);
        for (let j = 2; j < arr.length; j += 4) {
          if (arr[j] > 1.5) continue;
          if (m === M.slab && arr[j - 2] < 2) continue; // the footing keeps its own wear
          arr[j] += add;
        }
        a.needsUpdate = true;
      },
      k,
    };
  }

  // ---------- who wears what ----------
  function know(g) {
    if (!g || !g.buildings) return;
    try {
      game = g;
      let B = books.get(g);
      if (!B) books.set(g, (B = { of: new Map(), count: new Map(), n: -1, last: -1 }));
      const list = g.buildings, last = list.length ? list[list.length - 1].id : 0;
      if (B.n === list.length && B.last === last) return;
      B.n = list.length; B.last = last;
      const fresh = [];
      for (const b of list) if (LOOKS[b.type] && !B.of.has(b.id)) fresh.push(b);
      fresh.sort((a, b) => a.id - b.id);
      const A = D.AirUsed, flying = !!A && A.U.uUsed.value > 0.5;
      for (const b of fresh) {
        const key = b.owner + ':' + b.type, n = B.count.get(key) || 0, m = LOOKS[b.type].length;
        const seen = flying ? A.look(b) : -1;
        B.count.set(key, n + 1);
        B.of.set(b.id, seen >= 0 ? seen : n % m);
      }
    } catch (e) { fail(e); }
  }
  /** The look of `b`, or -1 for the old one. A building yet to come is not written down. */
  function look(b) {
    if (off || broken || !b || !LOOKS[b.type] || !Number.isFinite(b.id)) return -1;
    try {
      const m = LOOKS[b.type].length;
      if (!game) return Math.abs(b.id) % m;
      know(game);
      if (broken) return -1;
      const B = books.get(game);
      if (B.of.has(b.id)) return B.of.get(b.id);
      return (B.count.get(b.owner + ':' + b.type) || 0) % m;
    } catch (e) { fail(e); return -1; }
  }

  // ---------- on, off, fallback ----------
  function redress() {
    for (const v of worn) {
      if (!v.dress || !v.dress.used) { worn.delete(v); continue; }
      try { host.redress(v); } catch (e) { stats.failed++; }
    }
  }
  function relink() {
    const all = new Set(skins.values()), dbg = D.FP && D.FP.debug && D.FP.debug();
    if (dbg && dbg.scene) dbg.scene.traverse((o) => {
      const m = o.material;
      if (!m || !m.customProgramCacheKey) return;
      const key = m.customProgramCacheKey();
      if (/^surf-(wall|clad|slab|bsteel)(-|$)/.test(key) && !/-air/.test(key)) all.add(m);
    });
    for (const m of all) {
      m.defines = Object.assign({}, m.defines, { GU_PLAIN: 1 });
      m.needsUpdate = true;
    }
  }
  function fail(e) {
    stats.failed++;
    broken = true; made = new Map();
    if (global.console) console.warn('used looks skipped', e);
    try { redress(); } catch (e2) { /* the next frame tries again */ }
  }
  function refused() {
    const dbg = D.FP && D.FP.debug && D.FP.debug(), r = dbg && dbg.renderer;
    if (!r || !r.info || !r.info.programs) return false;
    for (const p of r.info.programs) if (p.diagnostics && p.diagnostics.runnable === false && /surf-(wall|clad|slab|bsteel)/.test(p.cacheKey) && !/-air/.test(p.cacheKey) && !(D.FPTankEase && D.FPTankEase.on() && /-hand-hand/.test(p.cacheKey))) return true;
    return false;
  }
  function tend(g) {
    if (broken) return;
    try {
      know(g);
      if (ticks++ % 30 !== 0 || !linked.size || !refused()) return;
      stats.refused++;
      relink();
      fail(new Error('used: program refused'));
    } catch (e) { fail(e); }
  }
  /** Runs a kit of js/fp/dress.js apart from the simulation's draws. */
  function* guarded(job) {
    for (;;) {
      let s;
      try { s = apart(() => job.next()); } catch (e) { fail(e); return null; }
      if (s.done) { stats.kits++; stats.verts += s.value.verts; return s.value; }
      yield;
    }
  }

  D.FPUsed = {
    stats, FIRST, sources, prepare, surface, know, look, kit, tend, guarded, apart, fail,
    get off() { return off; },
    set off(v) { off = !!v; try { redress(); } catch (e) { fail(e); } },
    has: (type) => !!LOOKS[type],
    peek(b) { const was = off; off = false; const k = look(b); off = was; return k; },
    count: (type) => (LOOKS[type] ? LOOKS[type].length : 0),
    ready: () => made.size,
    broken: () => broken,
    /** The key under which js/fp/dress.js keeps the kit of `b`, or `was`. */
    variant(b, was) { const k = look(b); return k < 0 ? was : FIRST + k; },
    key(b, was) { const k = look(b); return k < 0 ? was : 'u' + k; },
    host(h) { host = h; },
    wore(v) { worn.add(v); },
    drop() { made = new Map(); fail(new Error('used: dropped')); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
