/* global Dune2 */
/**
 * Used and weathered foundation slabs seen from the ornithopter. The wear of the tank view
 * (js/fp/slabwear.js) is carried into the flight's own building materials (js/fp/airroofs.js):
 * sand drifted over the edges along the prevailing wind, soft oil and tread scuffs at gates and
 * on the repair deck, spilled spice at the refinery, small chips and hairline cracks.
 * It adds no geometry, draws, textures or programs, and reads the plan atlas as it is.
 * The sand has the colour of the flight terrain, and detail finer than a pixel fades out.
 * D.AirSlabs.off = true shows the slabs as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const SAND = [0.47, 0.335, 0.21], ROCK = [0.25, 0.2, 0.16], SUN = [-0.7, 0.5, -0.5];
  const U = { uAsl: { value: 0 }, uAslSand: { value: SAND.slice() }, uAslRock: { value: ROCK.slice() }, uAslSun: { value: SUN.slice() } };
  const stats = { slices: 0, built: 0, patched: 0, late: 0, failed: 0, frames: 0 };
  const KINDS = { 'surf-slab': 'slab', 'surf-wall': 'wall', 'surf-bsteel': 'steel' };
  let off = false, mask = 0, flying = false, broken = false, dead = false, world = null, skins = new Set(), ticks = 0, away = false, job = null, src = null, text = null, made = new Map();

  const put = (s, at, to) => { if (!s.includes(at)) throw new Error('air slabs: missing ' + at); return s.replace(at, () => to); };
  const MIX = 'col = mix(col, sandC, bSand);', HEAD = 'vec3 swT = vec3(0.0); float swOil = 0.0, swCov = 0.0;';
  const GATE = 'if (uSw > 0.5 && boxed && vPart.x < -1.0) {';
  const SLAB = 'boxed && vPart.x < -1.0 && vPart.y < 1.5';
  const DECK = 'boxed && abs(vPart.x - 0.8) < 0.03 && abs(vPart.y - 1.0) < 0.03 && min(vBox.z, vBox.w) > 3.0';
  const STEEL = 'if (uAsl > 0.5 && boxed && vPlan.z > 0.5 && tall < 0.03 && abs(y - 0.805) < 0.02 && min(vBox.z, vBox.w) < 0.05) discard;\n';

  /** The text of the tank view's wear, leaving that module as it was. */
  function extract() {
    const W = D.FPSlabWear;
    if (!W || !W.surface) throw new Error('air slabs: no wear');
    const stub = { uniforms: {}, frag: { common: '', color_fragment: [MIX, 'float keep = 1.0 - max(wFlat, bSand * 0.75);',
      'bsTilt = (gT * nb.x + gB * nb.y) * keep * (1.0 - wPaint * 0.3) + bend;', 'bsM *= (1.0 - max(bSand, bRust)) * (1.0 - max(wFlat, wPaint));'].join('\n') } };
    const keep = Object.assign({}, W.stats), a = W.U.tSwSand.value, b = W.U.tSwSandN.value, none = W.ready && W.ready() === 0;
    let out;
    try { out = W.surface(stub, 'slab'); } finally { Object.assign(W.stats, keep); W.U.tSwSand.value = a; W.U.tSwSandN.value = b; if (none && W.drop) W.drop(); }
    if (!out || out === stub) throw new Error('air slabs: no wear text');
    const c = out.frag.color_fragment, i = c.indexOf(HEAD), j = c.indexOf(MIX);
    if (i < 0 || j < i) throw new Error('air slabs: wear text');
    return { pars: out.frag.common, wear: c.slice(i, j) };
  }

  function pars(s) {
    s = put(s, 'uniform float uSw; uniform float uSwBank; uniform sampler2D tSwSand; uniform sampler2D tSwSandN;', '');
    if (/sampler2D/.test(s)) throw new Error('air slabs: sampler');
    s = put(s, 'swV(q * vec2(3.1, 5.2) + 7.0) * 0.45', 'aslN(q * vec2(3.1, 5.2) + 7.0, 5.2, px) * 0.45');
    s = put(s, 'return vec4(c, cov);', 'return vec4(mix(vec3(dot(c, vec3(0.33))), c, 0.68) * 0.85, cov * 0.8);');
    return `uniform float uAsl; uniform vec3 uAslSand; uniform vec3 uAslRock; uniform vec3 uAslSun;
      float aslCov = 0.0, aslOil = 0.0; vec3 aslMask = vec3(0.0); float aslOn = 0.0;
      // Noise that settles to its mean as pixels grow.
      float aslN(vec2 q, float f, float px){ return mix(bn(q), 0.5, smoothstep(0.15, 0.5, px * f)); }
      ` + s;
  }

  const SAND_BODY = `if (swSand > 0.005) {
        vec2 aslP = swWp + swOut * swD * 0.6;
        float asl1 = bn(aslP * 0.03), asl2 = bn(aslP * 0.11 + 7.0);
        vec3 swSc = uAslSand * (0.88 + 0.24 * asl1) * (0.95 + 0.1 * asl2);
        swSc = mix(swSc, swSc * vec3(1.06, 0.97, 0.9), smoothstep(0.4, 0.7, asl2));
        swSc *= vec3(1.04, 0.99, 0.93);
        swSc = mix(swSc, mix(uAslSand * 0.95, uAslRock * 1.3, 0.2), 0.4);
        float swDeep = smoothstep(0.0, 1.2, swF);
        // Ripples across the wind, gone before they are finer than a pixel.
        float aslK = (1.0 - smoothstep(0.035, 0.08, max(abs(dot(gdx, swW)), abs(dot(gdy, swW))) + 0.3 * aslPx)) * (0.3 + 0.7 * swDeep) * smoothstep(0.25, 0.7, bn(aslP * 0.35 + 3.0));
        float aslPh = (swU * 1.8 + bn(aslP * 0.6) * 2.2 + bn(aslP * 1.7) * 0.3) * 6.2832;
        float aslRip = sin(aslPh) * aslK;
        float aslGr = clamp((dot(textureGrad(tGritS, aslP * 0.23, gdx * 0.23, gdy * 0.23).rgb, vec3(0.333)) - 0.22) * 1.5, -0.2, 0.2);
        swSc *= 1.0 + aslGr * 0.6 + aslRip * 0.02 + (aslN(vec2(swV2 * 1.6, swU * 0.35), 1.6, aslPx) - 0.5) * 0.14 + (bn(vec2(swV2 * 0.8, swU * 0.5) + 9.0) - 0.5) * 0.08;
        swSand = clamp(swSand + aslRip * 0.05 * swSand * (1.0 - swSand) * 4.0, 0.0, 1.0);
        vec2 aslT = -swW * cos(aslPh) * aslK * 0.06 + swG.rg * 0.08 * aslFine + swOut * 0.08 * (1.0 - swDeep);
        swT = vec3(aslT.x, 0.0, aslT.y) * swSand * swTop + vec3(0.0, 0.4, 0.0) * (1.0 - bN.y) * swSand;
        bSand = swFilm + swSand * (1.0 - swFilm);
        sandC = (sandC * swFilm * (1.0 - swSand) + swSc * swSand) / max(bSand, 0.001);
        swCov = swSand;
        swOil *= 1.0 - swSand;
      }

      `;

  function wear(s, deck) {
    const a = s.indexOf('if (swSand > 0.005) {'), b = s.indexOf('// Spice spilled');
    if (a < 0 || b < a) throw new Error('air slabs: sand');
    s = s.slice(0, a) + SAND_BODY + s.slice(b);
    s = put(s, HEAD, '');
    s = put(s, GATE, '');
    s = s.slice(0, s.lastIndexOf('}'));
    // Loose concrete stands on the middle of a tile, where this rounding would fall on its edge.
    s = put(s, 'floor((swWp - vObj.xz) * 0.1 + 0.5) * 1.37', 'floor((swWp - vObj.xz) * 0.2 + 0.37) * 0.71');
    s = put(s, 'float swPx = min(px, 0.12);', 'float swPx = min(aslPx, 0.2);');
    s = put(s, 'float swAng = 0.95 + (swK.x - 0.5) * 1.3 + step(0.6, swK.z) * 3.14159;', 'float swAng = 0.536 + (swK.x - 0.5) * 0.3;');
    s = put(s, 'float swU = dot(vObj.xz, swW), swV2 = dot(vObj.xz, swC);', 'float swU = dot(swWp, swW), swV2 = dot(swWp, swC);');
    s = put(s, 'float swJoint = bsLine(swJ, 0.014, px) * cast_;', 'float swJoint = rLine(swJ, 0.025, aslPx) * cast_ * (0.4 + 0.6 * aslFine);');
    s = put(s, 'nb += (vec2(swR, swR2) - 0.5) * (0.04 + 0.05 * swSunk) * swTop + swN * swLip * 0.2;', 'nb += ((vec2(swR, swR2) - 0.5) * (0.04 + 0.05 * swSunk) * swTop + swN * swLip * 0.15 * aslFine) * cast_;');
    s = put(s, 'swCr = bsLine(swC1, swCw, swPx) * swEnd;', 'swCr = rLine(swC1, swCw * 1.3, aslPx) * swEnd * aslFine;');
    s = put(s, 'swCr = max(swCr, bsLine(', 'swCr = max(swCr, aslFine * rLine(');
    s = put(s, 'swCw * 0.7, swPx)', 'swCw, aslPx)');
    s = put(s, 'float swCor = 0.22 + 0.2 * swCr2;', 'float swCor = 0.18 + 0.14 * swCr2;');
    s = put(s, 'float swChip = swIn(swCh, swPx);', 'float swChip = swIn(swCh, swPx) * aslFine;');
    s = put(s, 'vec3 swAgg = col * (1.25 + swG.b * 0.7 + agg.b * 0.6) / (1.0 - 0.5 * swJoint);', 'vec3 swAgg = col * (1.2 + swG.b * 0.5 + agg.b * 0.4) / (1.0 - 0.4 * swJoint);');
    s = put(s, 'swAgg *= (1.0 + swWall * swLit * 0.3) * (1.0 - 0.5 * swJoint);', 'swAgg *= (1.0 + swWall * swLit * 0.25) * (1.0 - 0.4 * swJoint);');
    s = put(s, 'float swScuff = bn(vec2(swA * 7.0, swO * 0.6));', 'float swScuff = aslN(vec2(swA * 7.0, swO * 0.6), 7.0, aslPx);');
    s = put(s, 'float swBar = bsLine(fract(swO * 5.0 + swR * 0.2) - 0.5, 0.16, swPx * 5.0)', 'float swBar = (0.3 + (rLine(fract(swO * 3.0 + swR * 0.2) - 0.5, 0.16, aslPx * 3.0) - 0.3) * (1.0 - smoothstep(0.04, 0.1, aslPx)))');
    s = put(s, 'step(0.35, bn(vec2(swA * 3.0, swO * 1.3)));', '(0.6 + 0.4 * smoothstep(0.3, 0.5, aslN(vec2(swA * 3.0, swO * 1.3), 3.0, aslPx)));');
    s = put(s, 'float swDrip = smoothstep(0.62, 0.8, bn(swOq * vec2(6.0, 3.0) + 31.0)) * 0.4;', 'float swDrip = mix(0.04, smoothstep(0.62, 0.8, bn(swOq * vec2(6.0, 3.0) + 31.0)) * 0.4, aslFine);');
    s = put(s, 'float swRk2 = bn(vec2(swA * 9.0, 3.0)) * bn(vec2(swA * 1.3, 7.0));', 'float swRk2 = aslN(vec2(swA * 9.0, 3.0), 9.0, aslPx) * bn(vec2(swA * 1.3, 7.0));');
    s = put(s, '(bn(vec2(swA * 14.0, swO * 1.2)) - 0.5) * 0.2', '(aslN(vec2(swA * 14.0, swO * 1.2), 14.0, aslPx) - 0.5) * 0.2');
    s = put(s, 'float swTg = bn(vec2(swV2 * 0.28, swU * 0.1) + swS) * 0.7 + bn(vec2(swV2 * 0.8, swU * 0.25) + swS) * 0.3;', 'float swTg = bn(vec2(swV2 * 0.22, swU * 0.08) + 3.7) * 0.7 + bn(vec2(swV2 * 0.7, swU * 0.2) + swS) * 0.3;');
    s = put(s, 'float swWw = 0.8 + 0.5 * max(-dot(swOut, swW), 0.0);', 'float swWw = 0.85 + 0.55 * max(-dot(swOut, swW), 0.0);');
    s = put(s, 'float swReach = (smoothstep(0.38, 0.72, swTg) * (1.9 + 0.9 * swK.w) - 0.4) * swWw;', 'float swReach = (smoothstep(0.32, 0.68, swTg) * (2.4 + 0.7 * swK.w) - 0.25) * swWw;');
    s = put(s, 'float swCn2 = 0.8 + 1.5 * bh(sign(vBox.xy) * 5.0 + swS * 1.3);', 'float swCn2 = 0.9 + 1.4 * bh(sign(vBox.xy) * 5.0 + swS * 1.3);');
    s = put(s, 'if (!swB) swF = swReach * 0.5 - swO - 0.3;', 'if (!swB) swF = swReach * 0.8 - swO - 0.1;');
    s = put(s, 'swF = max(swF, (swP.g * 1.2 + bn(vObj.xz * 0.5 + swS * 2.0) * 0.8 - 0.95) * 1.5);', 'swF = max(swF, (max(swP.g, rWide * 0.6) * 1.25 + bn(vObj.xz * 0.5 + swS * 2.0) * 0.8 - 0.95) * 1.5);');
    s = put(s, 'swF += (bn(vec2(swV2 * 2.5, swU * 1.1) + swS) - 0.5) * 0.7 + (gl - 0.22) * 1.2 + swG.r * 0.1;', 'swF += (aslN(vec2(swV2 * 2.5, swU * 1.1) + swS, 2.5, aslPx) - 0.5) * 0.7 + (gl - 0.22) * 0.8 * aslFine + swG.r * 0.08 * aslFine;');
    s = put(s, 'swF -= swPath * 0.7 + swGate * 0.5;', 'swF -= swPath * 0.6 + swGate * 0.6;');
    s = put(s, 'float swSand = smoothstep(-0.6, 0.7, swF + swWisp * 0.15);', 'float swSand = smoothstep(-0.35 - aslPx * 2.0, 0.5 + aslPx * 2.0, swF + swWisp * 0.2);');
    s = put(s, 'float swSide = smoothstep(-0.6, 0.7, swF + swWisp * 0.15 + smoothstep(0.1, 0.5, swD) * 0.6 * smoothstep(-0.6, 0.2, swF));', 'float swSide = smoothstep(-0.2 - aslPx * 2.0, 0.8 + aslPx * 2.0, swF + swWisp * 0.15 + smoothstep(0.1, 0.5, swD) * 0.5 * smoothstep(-0.4, 0.3, swF)) * 0.9;');
    s = put(s, 'float swWisp = smoothstep(0.45, 0.75, bn(vec2(swV2 * 4.0, swU * 0.9) + swS));', 'float swWisp = smoothstep(0.45, 0.75, aslN(vec2(swV2 * 2.6, swU * 0.6) + swS, 2.6, aslPx));');
    s = put(s, 'float swWw = 0.85 + 0.55 * max(-dot(swOut, swW), 0.0);', 'vec2 aslO = normalize(sign(vBox.xy) * (1.0 - smoothstep(0.0, 1.5, abs(swE - swO))) + 1e-4); float swWw = 0.85 + 0.55 * max(-dot(aslO, swW), 0.0);');
    s = put(s, 'bn(swOq * 7.0 + swS * 2.0) * 0.4', 'aslN(swOq * 7.0 + swS * 2.0, 7.0, aslPx) * 0.4');
    s = put(s, 'bn(swOq * vec2(4.0, 2.2) + swS) * 0.6', 'aslN(swOq * vec2(4.0, 2.2) + swS, 4.0, aslPx) * 0.6');
    s = put(s, 'swSand = max(swSand, smoothstep(-1.1, 0.0, swF) * swWisp * 0.3);', `swSand = max(swSand, smoothstep(-1.3, 0.0, swF) * swWisp * 0.3);
      // Sand lies in the joints beyond the edge of the drift.
      swSand = max(swSand, swJoint * (0.25 + 0.5 * smoothstep(-2.5, -0.3, swF)) * (1.0 - 0.5 * swGate));`);
    s = put(s, 'float swSk = mix(smoothstep(0.2, 1.4, swO), mix(0.85, 1.0, swTop), uSwBank);', 'float swSk = mix(smoothstep(0.05, 0.8, swO), 1.0, swTop);');
    s = put(s, 'vec4 swSm = swSpice(swWp + swOut * swD, swSp, swPx);', 'vec4 swSm = swSpice(swWp + swOut * swD, swSp, aslPx); aslMask.b = swSm.a;');
    if (deck) {
      s = put(s, 'vec2 swOq = vec2(swA, swO);', 'vec2 swOq = mat2(0.8, -0.6, 0.6, 0.8) * vObj.xz * 0.6 + vec2(bn(vObj.xz * 0.4), bn(vObj.xz * 0.4 + 5.0)) * 0.8;');
      s = put(s, 'step(swOh, 0.8)', 'step(swOh, 0.6)');
      s = put(s, 'col *= mix(vec3(1.0), vec3(0.6, 0.57, 0.54), swOil);', 'swOil *= 0.5 + 0.5 * (1.0 - smoothstep(3.0, 7.0, abs(vObj.x))); col *= mix(vec3(1.0), vec3(0.6, 0.57, 0.54), swOil);');
      s = put(s, 'float swBar = ', 'float swBar = 0.3 * ');
      s = put(s, 'swF -= swPath * 0.6 + swGate * 0.6;', 'swF -= 0.3 + 0.6 * (1.0 - smoothstep(2.5, 5.0, abs(vObj.x)));');
      s = put(s, 'float swScuff = aslN(vec2(swA * 7.0, swO * 0.6), 7.0, aslPx);', 'float swScuff = aslN(vObj.xz * vec2(3.0, 0.6), 3.0, aslPx);');
    }
    if (/\b(uSw|uSwBank|tSwSand|tSwSandN|bsLine|dpx|dpy|toV|bend|bsTilt)\b|dFdx|fwidth|texture2D/.test(s)) throw new Error('air slabs: unknown input');
    return s;
  }

  function body(s, deck) {
    return `
    if (uAsl > 0.5 && ${deck ? DECK : SLAB}) {
      vec3 swT = vec3(0.0); float swOil = 0.0, swCov = 0.0;
      float aslPx = bN.y > 0.6 ? max(rpx, 0.9 * max(length(rdx), length(rdy))) : wpx;
      float aslFine = 1.0 - smoothstep(0.035, 0.09, aslPx);
      float aslTop = step(0.9, bN.y);
      vec2 gdx = aslTop > 0.5 ? rdx : vec2(aslPx, 0.0), gdy = aslTop > 0.5 ? rdy : vec2(0.0, aslPx);
      vec3 gT = aslTop > 0.5 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-bN.z, 0.0, bN.x) + vec3(1e-4, 0.0, 0.0));
      vec3 gB = aslTop > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      vec2 gL = vec2(dot(uAslSun, gT), dot(uAslSun, gB)) / max(dot(uAslSun, bN), 0.3);
      vec2 pc = floor(vObj.xz / 2.5), pf = (fract(vObj.xz / 2.5) - 0.5) * 2.5, jd = 1.25 - abs(pf);
      float cast_ = aslTop;
      vec2 nb = vec2(0.0);
      float mot = grit.g;
      vec3 agg = grit;
      vec3 aslWas = col;
      float aslOld = bSand;
      ${deck ? 'col *= (0.96 + bh(pc + vSeed) * 0.1) * (1.0 - rLine(min(jd.x, jd.y), 0.025, aslPx) * (0.15 + 0.15 * aslFine) * aslTop);' : ''}
      ${wear(s, deck)}
      col = mix(col, aslWas, wPaint * 0.5);
      rTilt = rTilt * (1.0 - swCov) + (gT * nb.x + gB * nb.y) * (1.0 - swCov) * (0.5 + 0.5 * aslFine) + swT * 2.0;
      aslCov = swCov; aslOil = swOil;
      aslMask.r = uAsl > 2.5 ? aslOld : bSand;
      aslMask.g = swOil;
      aslOn = 1.0;
      if (uAsl > 2.5) aslMask.gb = vec2(0.0);
    }
    `;
  }

  function* build() {
    src = extract();
    yield;
    const p = pars(src.pars);
    const t = { p };
    t.slab = body(src.wear, false);
    yield;
    t.wall = body(src.wear, true);
    yield;
    t.steel = STEEL;
    text = t; src = null;
    stats.built++;
  }

  function fail(e) {
    stats.failed++;
    broken = true; job = null; src = null; text = null; made = new Map();
    U.uAsl.value = 0;
    if (global.console) console.warn('air slabs skipped', e);
  }

  /** One slice of the work ahead of takeoff. True once nothing is left to do. */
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
    if (kind === 'steel') {
      const at = '// Run-off hanging from the top of each mass.';
      return put(put(s, 'float bSand;', 'uniform float uAsl;\nfloat bSand;'), at, text.steel + at);
    }
    let o = put(s, 'float bSand;', text.p + '\nfloat bSand;');
    o = put(o, MIX, text[kind] + MIX);
    o = put(o, 'diffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);', 'bAO = mix(bAO, 1.0, aslCov * 0.5);\ndiffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);');
    o = put(o, 'roughnessFactor = mix(roughnessFactor, 1.0, max(bSand, bRust));', 'roughnessFactor = mix(roughnessFactor, 0.7, aslOil);\nroughnessFactor = mix(roughnessFactor, 1.0, max(bSand, bRust));');
    if (!o.includes('rTilt * (1.0 - bSand * 0.6)')) throw new Error('air slabs: tilt');
    if (o.includes('#include <dithering_fragment>')) o = put(o, '#include <dithering_fragment>', '#include <dithering_fragment>\nif (uAsl > 1.5 && aslOn > 0.5) gl_FragColor.rgb = aslMask;');
    return o;
  }

  /** Into the flight copy of a building material. Anything that does not fit is left as it was. */
  function patch(sh, key, m) {
    const kind = KINDS[key];
    if (!kind || broken) return false;
    try {
      if (!text) { stats.late++; while (!prepare()); }
      if (!text) return false;
      const was = sh.fragmentShader, hit = made.get(kind);
      let now;
      if (hit && hit.was === was) now = hit.now;
      else { now = splice(was, kind); made.set(kind, { was, now }); }
      Object.assign(sh.uniforms, U);
      if (m) skins.add(m);
      sh.fragmentShader = now;
      stats.patched++;
      return true;
    } catch (e) {
      for (const k in U) delete sh.uniforms[k];
      fail(e); dead = true;
      for (const k of skins) k.needsUpdate = true;
      skins = new Set();
      return false;
    }
  }

  function copy(to, u, d) {
    const v = u && u.value;
    if (!v) { to[0] = d[0]; to[1] = d[1]; to[2] = d[2]; return; }
    const x = v.x !== undefined ? v.x : v.r, y = v.y !== undefined ? v.y : v.g, z = v.z !== undefined ? v.z : v.b;
    if (!Number.isFinite(x + y + z)) throw new Error('air slabs: colour');
    to[0] = x; to[1] = y; to[2] = z;
  }
  const show = () => { U.uAsl.value = flying && !off && !broken && !away ? (mask ? 1 + mask : 1) : 0; };

  /** A flight material drawn by another view, such as the inset, draws the old slabs there. */
  function guard(m, key) {
    if (!m || !KINDS[key]) return m;
    const was = m.onBeforeRender;
    m.onBeforeRender = function (r, s, c, g, o, grp) {
      try {
        const dbg = D.FP && D.FP.debug && D.FP.debug(), out = !!(dbg && dbg.scene && s && s.isScene && s !== dbg.scene);
        if (out !== away) {
          away = out; show();
          if (D.FPArmor && D.FPArmor.send) D.FPArmor.send(r, this, 'uAsl', U.uAsl.value);
        }
      } catch (e) { fail(e); }
      if (was) return was.call(this, r, s, c, g, o, grp);
    };
    return m;
  }

  /** A program the driver refused is linked again without the wear. */
  function refused() {
    const dbg = D.FP && D.FP.debug && D.FP.debug(), r = dbg && dbg.renderer;
    if (!r || !r.info || !r.info.programs) return false;
    for (const p of r.info.programs) if (p.diagnostics && p.diagnostics.runnable === false && /surf-(slab|wall|bsteel)-air/.test(p.cacheKey) && !p.cacheKey.includes('-airease') && (!D.AirGates || !D.AirGates.key() || !p.cacheKey.includes('surf-bsteel-air') || p.cacheKey.includes(D.AirGates.key())) && (!D.AirUsed || !D.AirUsed.key() || p.cacheKey.includes(D.AirUsed.key()))) return true;
    return false;
  }

  function tend() {
    if (!flying || broken) return;
    try {
      if (ticks++ % 30 === 0 && skins.size && refused()) {
        fail(new Error('air slabs: program refused'));
        dead = true;
        for (const m of skins) m.needsUpdate = true;
        skins = new Set();
        return;
      }
      const W = world && world.U;
      if (W) { copy(U.uAslSand.value, W.uSand, SAND); copy(U.uAslRock.value, W.uRock, ROCK); copy(U.uAslSun.value, W.uSun, SUN); }
      away = false;
      show();
      stats.frames++;
    } catch (e) { fail(e); }
  }
  function enter(W) {
    try { world = W || null; flying = true; away = false; tend(); } catch (e) { fail(e); }
  }
  function leave() {
    flying = false; world = null; mask = 0; broken = dead; ticks = 0; away = false;
    U.uAsl.value = 0;
    try { copy(U.uAslSand.value, null, SAND); copy(U.uAslRock.value, null, ROCK); copy(U.uAslSun.value, null, SUN); } catch (e) { /* the wear is off */ }
    dropAhead();
  }
  function dropAhead() { job = null; src = null; text = null; made = new Map(); }

  D.AirSlabs = {
    U, stats, prepare, patch, guard, enter, tend, leave, dropAhead,
    get off() { return off; },
    set off(v) { off = !!v; show(); },
    /** For measuring: 1 shows sand, oil and spice as red, green and blue; 2 shows the sand there was. */
    get mask() { return mask; },
    set mask(v) { mask = v === 1 || v === 2 ? v : 0; show(); },
    ready: () => !!text || broken,
    key: () => (dead ? '-plain' : ''),
    held: () => (job ? 1 : 0) + (src ? 1 : 0) + (text ? 1 : 0) + made.size + (world ? 1 : 0) + (flying ? 1 : 0),
  };
})(typeof window !== 'undefined' ? window : globalThis);
