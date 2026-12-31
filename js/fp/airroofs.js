/* global Dune2 */
/**
 * Buildings as seen from the ornithopter, where roofs fill most of the view.
 *
 * During a flight each building wears private copies of its materials and geometry.
 * The materials add to the shared surfaces what only shows from above: membrane laid in lapped strips over flat decks, patched and
 * ponded, shade and drifted sand around everything standing on them, seamed and
 * streaked sheet roofs and gores on domes. The geometry adds plant, ducts,
 * rooflights, walkways and catwalks, opens the mouths of windtraps and gives the
 * fans real blades in shrouds.
 *
 * Whoever borrows a building for another view (the tactical inset) gets the shared
 * model back, and the shared model itself is never touched.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const BASE = 0.8, VARIANTS = 2;
  const CELL = 128, COLS = 8, TOP = 16; // roof atlas: texels per model, models per row, metres of height
  const GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
  const stats = { built: 0, ms: 0, worst: 0, tris: 0 };
  const made = new WeakMap();
  const skins = new Map();
  let atlas = null, slots = 0, rows = COLS, spare = 0, live = new Set(), frameAt = -1, spent = 0, opened = 0, lastGame = null, next = 0;

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const TAU = Math.PI * 2;

  // ---------- surfaces ----------

  function roofAtlas() {
    if (!atlas) {
      if (D.AirFacade) rows = COLS + D.AirFacade.ROWS;
      atlas = new THREE.DataTexture(new Uint8Array(CELL * COLS * CELL * rows * 4), CELL * COLS, CELL * rows, THREE.RGBAFormat);
      atlas.magFilter = atlas.minFilter = THREE.LinearFilter;
      atlas.needsUpdate = true;
    }
    return atlas;
  }

  /** Keep only the shared views' side of each gated chunk. */
  function ungate(src) {
    let out = '', at = 0;
    for (;;) {
      const a = src.indexOf(GATE, at);
      if (a < 0) return out + src.slice(at);
      out += src.slice(at, a);
      const re = /^[ \t]*#(if|ifdef|ifndef|else|endif)\b.*$/gm;
      re.lastIndex = a + GATE.length;
      let depth = 0, mid = -1, end = -1, m;
      while ((m = re.exec(src))) {
        if (m[1] === 'endif') { if (!depth) { end = m.index; break; } depth--; }
        else if (m[1] === 'else') { if (!depth) mid = m.index + m[0].length; }
        else depth++;
      }
      if (end < 0 || mid < 0) return src;
      out += src.slice(mid, end);
      at = end + m[0].length;
    }
  }

  const PARS = `
    uniform sampler2D tRoof; uniform sampler2D tWear; uniform sampler2D tCast; varying vec3 vRoof;
    float rOcc = 0.0; float rDeck = 0.0; float rGlaze = 0.0; float rLie = 0.0; float rRough = -1.0; float rMetal = 0.0; float rFilm = 1.0; float rSheet = 0.0;
    vec4 rMap = vec4(0.0); vec3 rTilt = vec3(0.0);
    // A line of half width w that keeps its weight, and does not alias, as pixels grow.
    float rLine(float d, float w, float px){ float s = max(px * 0.75, 0.004); return (1.0 - smoothstep(w - s, w + s, abs(d))) * min(1.0, w * 2.4 / (w * 2.0 + s)); }
    float rBox(vec2 p, vec2 h, float px){ vec2 q = abs(p) - h; return 1.0 - smoothstep(-px, px, max(q.x, q.y)); }`;

  const MAP = `
      rMap = textureLod(tRoof, vRoof.xy, 0.0) * vRoof.z;
      // Shade belongs to the deck the things around it stand on.
      float rOn = (1.0 - smoothstep(0.25, 0.7, abs(vObj.y - rMap.r * ${TOP.toFixed(1)}))) * vRoof.z;
      float rTight = rMap.g * rOn, rWide = rMap.b * rOn;
      vec2 rdx = dFdx(vObj.xz), rdy = dFdy(vObj.xz);
      float rpx = max(mix(max(length(rdx), length(rdy)), (length(rdx) + length(rdy)) * 0.5, 0.6), 0.004);
      float rFar = 1.0 - smoothstep(0.25, 0.7, rpx);
      float wpx = max(length(fwidth(vObj)) * 0.7, 0.004);`;

  const DECK = `
      if (boxed && bN.y > 0.9 && y > 2.5 && min(vBox.z, vBox.w) > 2.2) {
        rDeck = 1.0;
        // Rolls of membrane run along the longer side of the deck.
        bool alongX = vBox.z >= vBox.w;
        vec2 q = (alongX ? vBox.xy : vBox.yx) + 20.0;
        vec2 sd = vSeed + vPart.z * 13.0;
        float style = bh(floor(vSeed * 3.0) + 1.7);
        float sw = 1.25, sl = 4.2;
        float row = floor(q.y / sw);
        float off = bh(vec2(row, 5.0) + sd) * sl;
        vec2 cell = vec2(floor((q.x + off) / sl), row);
        vec2 f = vec2(fract((q.x + off) / sl) * sl, fract(q.y / sw) * sw);
        float tone1 = bh(cell + sd);
        float edge = min(ex.x, ex.y);
        // Ballast and the grain of the felt, at a scale that carries to the air.
        vec3 g1 = textureGrad(tCast, vObj.xz * 0.16 + sd, rdx * 0.16, rdy * 0.16).rgb - 0.5;
        vec3 g2 = textureGrad(tCast, vObj.zx * 0.43 + sd.yx, rdx.yx * 0.43, rdy.yx * 0.43).rgb - 0.5;
        vec3 w1 = textureGrad(tWear, vObj.xz * 0.045 + sd * 0.37, rdx * 0.045, rdy * 0.045).rgb;
        float big1 = bn(vObj.xz * 0.33 + sd) * 0.6 + bn(vObj.xz * 0.9 + sd) * 0.4;
        // Each building's roof was laid from its own stock.
        vec3 stock = style < 0.4 ? vec3(1.02, 1.0, 0.97) : style < 0.75 ? vec3(0.92, 0.94, 0.97) : vec3(1.08, 1.0, 0.9);
        vec3 felt = mix(base, vec3(bl), 0.35) * stock * 1.5;
        felt *= 1.0 + g1.b * 1.3 + g2.b * 0.9 + (w1.b - 0.5) * 0.5;
        felt *= mix(1.0, 0.9 + tone1 * 0.2, 0.35 + 0.65 * rFar);
        felt *= 0.9 + big1 * 0.24;
        // Lapped seams, tarred over.
        float dS = min(f.y, sw - f.y), dE = min(f.x, sl - f.x);
        float seam = max(rLine(dS, 0.035, rpx), rLine(dE, 0.03, rpx) * 0.8);
        float tar = max(1.0 - smoothstep(0.0, 0.22 + rpx, dS), (1.0 - smoothstep(0.0, 0.18 + rpx, dE)) * 0.7) * rFar;
        felt *= 1.0 - seam * 0.42 - tar * 0.1;
        float lip = (1.0 - smoothstep(0.0, 0.08 + rpx, f.y)) * rFar;
        // Repairs: sheets of newer felt torched over the old.
        vec2 pc = floor((q + 3.0) / 3.4), pf = (fract((q + 3.0) / 3.4) - 0.5) * 3.4;
        float pr1 = bh(pc + sd + 9.0), pr2 = bh(pc + sd + 21.0);
        vec2 ph = vec2(0.5 + pr2 * 0.8, 0.4 + fract(pr1 * 17.0) * 0.5);
        vec2 po = (vec2(pr2, fract(pr2 * 7.0)) - 0.5) * 0.6;
        float has = step(0.68, pr1);
        float patch1 = rBox(pf - po, ph, rpx + 0.01) * has;
        float patchE = (rBox(pf - po, ph + 0.07, rpx + 0.01) * has - patch1);
        felt = mix(felt, felt * (pr2 < 0.5 ? vec3(0.68, 0.68, 0.7) : vec3(1.2, 1.18, 1.14)), patch1 * 0.85);
        felt *= 1.0 - clamp(patchE, 0.0, 1.0) * 0.35;
        // Where water stood and dried, leaving a ring of silt.
        float pond = bn(vObj.xz * 0.42 + sd * 1.3) * 0.7 + bn(vObj.xz * 1.3 + sd) * 0.3 + (w1.b - 0.5) * 0.25;
        float wet = smoothstep(0.6, 0.66, pond), ring = smoothstep(0.57, 0.61, pond) - smoothstep(0.61, 0.66, pond);
        felt *= 1.0 - wet * 0.16;
        felt = mix(felt, felt * vec3(1.12, 1.08, 1.0), ring * 0.6);
        // Upstand of flashing round the parapet.
        float flash = 1.0 - smoothstep(0.3 - rpx, 0.34 + rpx, edge);
        felt = mix(felt, felt * vec3(0.62, 0.62, 0.64), flash * 0.8);
        felt *= 1.0 - rLine(edge - 0.32, 0.03, rpx) * 0.4;
        // Grime washed off the plant.
        felt = mix(felt, felt * vec3(0.62, 0.55, 0.48), clamp(rWide * 1.1 - 0.15 + (big1 - 0.5) * 0.5, 0.0, 1.0) * 0.35);
        col = felt;
        vec2 tilt = (g1.rg * 0.8 + g2.gr * 0.5) * (1.0 - patch1 * 0.5) + (alongX ? vec2(0.0, -lip) : vec2(-lip, 0.0)) * 0.4;
        rTilt = vec3(tilt.x, 0.0, tilt.y);
        rRough = mix(0.9, 0.65, patch1 * 0.7) - wet * 0.1;
        rLie = (1.0 - smoothstep(0.2, 1.5 + big1, edge)) * 0.3 + rWide * 0.35 + rTight * 0.15 - 0.1;
        rFilm = 0.7;
      } else if (boxed && bN.y > 0.9 && y < 1.5) {
        // Sawn bays in the apron, each poured a little differently.
        vec2 q = vObj.xz / 2.5, c = floor(q), f = (fract(q) - 0.5) * 2.5;
        vec2 jd = 1.25 - abs(f);
        vec3 g1 = textureGrad(tCast, vObj.xz * 0.12 + vSeed, rdx * 0.12, rdy * 0.12).rgb - 0.5;
        col *= (0.96 + bh(c + vSeed) * 0.16) * (1.0 + g1.b * 0.8);
        col *= 1.0 - rLine(min(jd.x, jd.y), 0.025, rpx) * 0.4;
        rTilt = vec3(g1.r, 0.0, g1.g) * 0.6;
      }`;

  const WALL = `
      if (bSide > 0.5 && boxed && tall > 2.0) {
        // Formwork lifts and bays on broad cast walls.
        float across = abs(bN.x) > abs(bN.z) ? vObj.z : vObj.x;
        float span = (abs(bN.x) > abs(bN.z) ? vBox.w : vBox.z) * 2.0;
        if (span > 2.0) {
          vec2 q = vec2(across, vObj.y - 0.2) / vec2(2.4, 1.2), c = floor(q), f = (fract(q) - 0.5) * vec2(2.4, 1.2);
          vec2 jd = vec2(1.2, 0.6) - abs(f);
          col *= 0.96 + bh(c + vPart.z * 17.0) * 0.12;
          col *= 1.0 - rLine(min(jd.x, jd.y), 0.015, wpx) * 0.3;
        }
      }`;

  const SHEET = `
      {
        bool dome = vBox.z == 0.0 && abs(tall - vBox.w * 0.5) < 0.06 && vBox.w > 1.5;
        bool arch = vBox.z == 0.0 && !dome && abs(tall - vBox.w) < 0.06;
        bool tooth = vBox.z < -1.5 && vBox.w > 3.0 && bN.y > 0.8 && abs(bN.x) > 0.1;
        vec2 sd = vSeed + vPart.z * 7.0;
        if (dome) {
          // Gores of plate welded over the crown of a tank.
          vec2 c = vBox.xy; float rr = length(c) / vBox.w;
          float n = 16.0, a = (atan(c.y, c.x) / 6.28318 + 0.5) * n;
          float gi = floor(a), gf = fract(a);
          float arc = 6.28318 * max(length(c), 0.05) / n;
          float t1 = bh(vec2(gi, step(0.62, rr)) + sd);
          vec3 w1 = textureGrad(tWear, vec2(a * 0.11, rr * 0.35) + sd, vec2(rpx * 0.05, 0.0), vec2(0.0, rpx * 0.1)).rgb;
          float streak = bn(vec2(a * 2.5, rr * 1.5) + sd) * 0.6 + bn(vec2(a * 6.0, rr * 3.0) + sd) * 0.4;
          col *= (0.88 + t1 * 0.3) * 1.2;
          col = mix(col, vec3(dot(col, vec3(0.333))) * vec3(1.15, 1.02, 0.9), step(0.8, t1) * 0.35);
          float gs = rLine(min(gf, 1.0 - gf) * arc, 0.035, rpx) * smoothstep(0.15, 0.3, rr);
          float rs = rLine((rr - 0.62) * vBox.w, 0.04, rpx);
          col *= 1.0 - max(gs, rs) * 0.5;
          float runD = smoothstep(0.5, 0.8, streak + w1.r * 0.25) * smoothstep(0.2, 0.9, rr);
          col = mix(col, col * vec3(0.55, 0.45, 0.4), runD * 0.55);
          col *= mix(0.7, 1.0, smoothstep(0.2, 0.45, rr));
          col *= mix(1.0, 0.8, smoothstep(0.85, 1.0, rr));
          rRough = 0.55 + t1 * 0.2; rMetal = 0.05;
          rLie = -0.12; rFilm = 0.6; rSheet = 0.5;
        } else if (tooth || arch) {
          // Sheets run down the fall of the roof.
          vec2 q = tooth ? vec2(vBox.y, vBox.x) : vec2(vBox.x, gm.y);
          float fall = tooth ? 0.5 - vBox.x / -vBox.z : abs(vBox.y) / vBox.w; // 0 at the ridge, 1 at the eave
          float sw = tooth ? 1.0 : 2.0, sl = tooth ? 2.6 : 3.2;
          float ci = floor(q.x / sw), cf = fract(q.x / sw) * sw;
          float off = bh(vec2(ci, 2.0) + sd) * 0.8;
          float ri = floor((q.y + off) / sl), rf = fract((q.y + off) / sl) * sl;
          float t1 = bh(vec2(ci, ri) + sd), t2 = bh(vec2(ci, ri) * 2.3 + sd + 4.0);
          vec3 w1 = textureGrad(tWear, vec2(q.x * 0.13, q.y * 0.035) + sd, vec2(rpx * 0.13, 0.0), vec2(0.0, rpx * 0.035)).rgb;
          float streak = bn(vec2(q.x * 2.2, q.y * 0.3) + sd) * 0.6 + bn(vec2(q.x * 5.0, q.y * 0.6) + sd) * 0.4;
          vec3 c0 = base * detail * (tooth ? 1.32 : 1.15);
          c0 = max(mix(vec3(dot(c0, vec3(0.333))), c0, 1.15), 0.0);
          c0 *= tooth ? 0.9 + t1 * 0.2 : 0.95 + t1 * 0.1;
          c0 *= 0.92 + macro * 0.2;
          // Now and then a sheet was replaced with bare galvanised stock, or has faded further.
          float swap = tooth ? step(0.94, t2) * rFar : 0.0;
          c0 = mix(c0, vec3(0.2, 0.2, 0.195) * detail, swap * 0.55);
          c0 = mix(c0, vec3(bl) * 1.2, step(t2, 0.12) * (tooth ? 0.35 : 0.15));
          // Standing seams and the corrugation between them.
          float s1 = rLine(min(cf, sw - cf), 0.03, rpx);
          float s2 = rLine(min(rf, sl - rf), 0.035, rpx);
          float corr = sin(cf * 12.566) * (1.0 - smoothstep(0.04, 0.11, rpx));
          c0 *= 1.0 + corr * 0.05;
          c0 *= 1.0 - (s1 * 0.4 + s2 * 0.35) * (tooth ? 1.0 : 0.6);
          // Run-off darkens toward the eave and below each lap.
          float runS = smoothstep(0.45, 0.8, streak + w1.r * 0.3) * (0.3 + 0.7 * fall);
          float below = (1.0 - smoothstep(0.0, 1.2, rf)) * smoothstep(0.4, 0.7, streak);
          c0 = mix(c0, c0 * vec3(0.62, 0.58, 0.54), clamp(runS * 0.4 + below * 0.25, 0.0, 1.0) * (tooth ? 0.8 : 0.6));
          float rustS = smoothstep(0.72, 0.9, streak * 0.6 + t2 * 0.35 + fall * 0.2 + w1.g * 0.2 - 0.1);
          c0 = mix(c0, vec3(0.16, 0.085, 0.05), rustS * (tooth ? 0.3 : 0.25));
          c0 *= mix(1.0, 0.8, smoothstep(0.8, 1.0, fall) * (tooth ? 1.0 : 0.0));
          float k = tooth ? 1.0 : smoothstep(0.2, 0.6, bN.y);
          col = mix(col, c0, k);
          rTilt = (tooth ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) * (corr * 0.18 + (t1 - 0.5) * 0.08) * k;
          rSheet = k;
          if (k > 0.5) { rRough = mix(0.5 + t1 * 0.2, 0.42, swap); rMetal = 0.08 + swap * 0.25; rFilm = 0.75; }
          rLie = (tooth ? smoothstep(0.6, 1.0, fall) * 0.25 : 0.0) - 0.1 * k;
        }
      }`;

  const STEEL = `
      if (vPlan.w < -0.5) rGlaze = 1.0;`;

  function roofed(src, kind, slab) {
    const W = D.FPScars;
    let s = ungate(src), ok = true;
    const put = (at, to) => { if (!s.includes(at)) ok = false; else s = s.replace(at, () => to); };
    put('float bSand;', PARS + '\nfloat bSand;');
    const body = MAP + (kind === 0 ? (slab ? DECK : WALL) : kind === 1 ? SHEET : STEEL);
    if (kind < 2) put(W.PAINT, body + W.PAINT);
    else put('// Run-off hanging from the top of each mass.', body + '\n// Run-off hanging from the top of each mass.');
    if (kind === 1) put('col = mix(col, vec3(0.15, 0.09, 0.06) * (0.7 + lum * 0.4), bRust);', 'bRust *= 1.0 - rSheet * 0.8;\ncol = mix(col, vec3(0.15, 0.09, 0.06) * (0.7 + lum * 0.4), bRust);');
    put('plan.g * 0.8 * onSlab + rim * 0.2', 'plan.g * 0.8 * onSlab + rim * 0.2 * (1.0 - rDeck) + rLie');
    put('float film = (bTop * 0.22 +', 'float film = (bTop * 0.22 * rFilm +');
    if (kind === 2) put('col = mix(col, sandC, bSand);', `if (rGlaze > 0.5) {
        // Rooflight glazing: dusty panes over a dark hall.
        float pane = bh(floor(vObj.xz / 1.1) + vSeed);
        col = vec3(0.05, 0.06, 0.068) * (0.75 + pane * 0.7);
        bSand = clamp(0.04 + (meso - 0.4) * 0.3 + (macro - 0.5) * 0.2, 0.0, 0.22); bRust = 0.0;
        rRough = 0.3 + pane * 0.1; rTilt = vec3(pane - 0.5, 0.0, fract(pane * 7.0) - 0.5) * 0.08;
      }
      col = mix(col, sandC, bSand);`);
    put('diffuseColor.rgb = col * mix(1.0, bAO, 0.6);', `
      // Soot laid down around stacks, and the shade at the foot of all that stands on a roof.
      col = mix(col, col * vec3(0.45, 0.43, 0.41), rMap.a * smoothstep(2.0, 3.0, y) * (0.6 + meso * 0.6) * (1.0 - wPaint));
      rOcc = clamp(rTight * 0.6 + rWide * 0.3, 0.0, 0.7) * smoothstep(0.3, 0.8, bN.y);
      bAO *= 1.0 - rOcc * 0.7;
      col *= 1.0 - rOcc * 0.08;
      diffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);`);
    put('roughnessFactor = mix(roughnessFactor, 1.0, max(bSand, bRust));', 'if (rRough > 0.0) roughnessFactor = rRough;\nroughnessFactor = mix(roughnessFactor, 1.0, max(bSand, bRust));');
    put('metalnessFactor *= 1.0 - max(bSand, bRust);', 'if (rRough > 0.0) metalnessFactor = rMetal;\nmetalnessFactor *= 1.0 - max(bSand, bRust);');
    put('normal = normalize(mix(normal, nonPerturbedNormal, bSand * 0.7));', 'normal = normalize(mix(normal, nonPerturbedNormal, max(max(bSand * 0.7, rGlaze), rSheet * 0.6)) + mat3(viewMatrix) * rTilt * (1.0 - bSand * 0.6));');
    put('reflectedLight.indirectDiffuse *= bAO;', `reflectedLight.indirectDiffuse *= bAO;
      if (rGlaze > 0.5) { reflectedLight.indirectSpecular *= 3.0; reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.6)); }`);
    return ok ? s : null;
  }

  /** The flight's own copy of a building material. */
  function skin(src) {
    if (skins.has(src)) return skins.get(src);
    let m = src;
    const U = src.userData || {}, X = D.FPAssets.tex;
    if (U.bldg && U.worn && D.FPScars && X.bldgcast && X.bldgwear) {
      m = src.clone();
      m.userData = Object.assign({}, U);
      const key = src.customProgramCacheKey(), before = src.onBeforeCompile;
      m.onBeforeCompile = (sh, r) => {
        before.call(src, sh, r);
        const s = roofed(sh.fragmentShader, U.kind, key === 'surf-slab');
        if (!s) { console.warn('roofs: shader anchor missing in ' + key); return; }
        sh.uniforms.tRoof = { value: roofAtlas() };
        sh.uniforms.tWear = { value: X.bldgwear.arm };
        sh.uniforms.tCast = { value: X.bldgcast.nor };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRoof; varying vec3 vRoof;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoof = aRoof;');
        sh.fragmentShader = s;
        if (D.AirUsed) D.AirUsed.patch(sh, U.kind, key === 'surf-slab', m);
        if (D.AirSlabs) D.AirSlabs.patch(sh, key, m);
        if (D.AirGates) D.AirGates.patch(sh, key, m);
        if (D.AirFacade) D.AirFacade.patch(sh, U.kind, key === 'surf-slab');
        if (D.AirWreck) sh.fragmentShader = D.AirWreck.patch(sh.fragmentShader, U.kind, sh);
        if (D.AirShade) sh.fragmentShader = D.AirShade.building(sh.fragmentShader, sh);
      };
      m.customProgramCacheKey = () => key + '-air' + (D.AirSlabs ? D.AirSlabs.key() : '') + (D.AirUsed ? D.AirUsed.key() : '') + (D.AirGates && key === 'surf-bsteel' ? D.AirGates.key() : '');
      D.FPScars.guard(m);
      if (D.AirSlabs) D.AirSlabs.guard(m, key);
      if (D.AirUsed) D.AirUsed.guard(m);
      if (D.AirGates) D.AirGates.guard(m, key);
    }
    skins.set(src, m);
    skins.set(m, m); // already a flight copy, as on a site (js/fp/airsite.js)
    return m;
  }

  // ---------- geometry ----------

  function Kit(L, lift) { this.L = L; this.lift = lift || 0; this.out = new Map(); this.n = 0; this.seed = 0.21; }
  Kit.prototype.begin = function (mat, kind) { this.seed = (this.seed + 0.618034) % 1; this.cur = { mat, kind: kind || 'plain', t: [] }; };
  Kit.prototype.tri = function (a, b, c, na, nb, nc) {
    const g = cross(sub(b, a), sub(c, a));
    if (!na) na = nb = nc = unit(g);
    else if (dot(g, na) + dot(g, nb) + dot(g, nc) < 0) { let t = b; b = c; c = t; t = nb; nb = nc; nc = t; }
    this.cur.t.push(a, na, b, nb, c, nc);
  };
  Kit.prototype.quad = function (a, b, c, d, n, nb, nc, nd) {
    if (n && !nb) nb = nc = nd = n;
    this.tri(a, b, c, n, nb, nc); this.tri(a, c, d, n, nc, nd);
  };
  Kit.prototype.end = function () {
    const { mat, kind, t } = this.cur, m = mat.m;
    if (!t.length) return;
    let B = this.out.get(m);
    if (!B) this.out.set(m, (B = { position: [], normal: [], uv: [], color: [], bPart: [], bBox: [], bPlan: [], aux: [] }));
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < t.length; i += 2) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], t[i][k]); hi[k] = Math.max(hi[k], t[i][k]); }
    const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2, hx = Math.max(0.01, (hi[0] - lo[0]) / 2), hz = Math.max(0.01, (hi[2] - lo[2]) / 2);
    const sc = 1 / (m.userData.uvScale || 1), wrap = m.userData.wrap, plan = !this.lift && this.L.plan;
    const turns = kind === 'drum' && hx > 0.5 ? Math.max(1, Math.round(TAU * hx * sc)) : 0;
    const bx = kind === 'box' ? hx : kind === 'drum' ? -hx : -Math.min(0.4, hx), bz = kind === 'plain' ? 0.6 : hz;
    for (let i = 0; i < t.length; i += 6) {
      const f = [0, 1, 2].map((k) => Math.abs(t[i + 1][k] + t[i + 3][k] + t[i + 5][k]) / 3);
      let a0 = 0;
      if (turns) for (let k = 0; k < 6; k += 2) { const q = t[i + k]; if (Math.hypot(q[0] - cx, q[2] - cz) > 1e-3) { a0 = Math.atan2(q[2] - cz, q[0] - cx); break; } }
      for (let k = 0; k < 6; k += 2) {
        const q = t[i + k], n = t[i + k + 1];
        let u, v;
        if (f[0] >= f[1] && f[0] >= f[2]) { u = q[2]; v = q[1]; } else if (f[1] >= f[2]) { u = q[0]; v = q[2]; } else { u = q[0]; v = q[1]; }
        u *= sc; v *= sc;
        if (turns && f[1] < 0.7) {
          let a = Math.hypot(q[0] - cx, q[2] - cz) < 1e-3 ? a0 : Math.atan2(q[2] - cz, q[0] - cx);
          if (a - a0 > Math.PI) a -= TAU; else if (a0 - a > Math.PI) a += TAU;
          u = (-a / TAU) * turns; v = q[1] * sc;
        }
        if (!wrap) { u += this.seed * 3.1; v += this.seed * 1.7; }
        const k2 = mat.shade ? mat.shade(q) : 1;
        B.position.push(q[0], q[1], q[2]); B.normal.push(n[0], n[1], n[2]); B.uv.push(u, v);
        B.color.push(mat.c.r * k2, mat.c.g * k2, mat.c.b * k2);
        B.aux.push(0.15, q[1] + this.lift, this.seed, 0);
        B.bPart.push(lo[1], hi[1], this.seed, this.lift);
        B.bBox.push(q[0] - cx, q[2] - cz, bx, bz);
        if (plan) B.bPlan.push((plan.ox + (q[0] / plan.ext + 0.5) * 64) / 1024, (plan.oy + (q[2] / plan.ext + 0.5) * 64) / 1024, 1, mat.glaze ? -1 : 0);
        else B.bPlan.push(0, 0, 0, mat.glaze ? -1 : 0);
        this.n++;
      }
    }
  };
  /** A box about c with half-extent axes. Faces looking down are left out unless `under`. */
  Kit.prototype.hexa = function (mat, c, X, Y, Z, kind, under) {
    this.begin(mat, kind);
    const A = [X, Y, Z];
    for (let i = 0; i < 3; i++) {
      const N = A[i], S = A[(i + 1) % 3], T = A[(i + 2) % 3], n = unit(N);
      for (const s of [1, -1]) {
        const nn = mul(n, s);
        if (!under && nn[1] < -0.9) continue;
        const o = add(c, N, s);
        this.quad(add(add(o, S, -1), T, -1), add(add(o, S, 1), T, -1), add(add(o, S, 1), T, 1), add(add(o, S, -1), T, 1), nn);
      }
    }
    this.end();
  };
  /** An upright box standing on y. */
  Kit.prototype.box = function (mat, w, h, d, x, y, z) { this.hexa(mat, [x, y + h / 2, z], [w / 2, 0, 0], [0, h / 2, 0], [0, 0, d / 2], 'box'); };
  Kit.prototype.bar = function (mat, a, b, t, t2) {
    const d = sub(b, a), dir = unit(d), s = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), q = cross(dir, s);
    this.hexa(mat, add(a, d, 0.5), mul(s, t / 2), mul(q, (t2 || t) / 2), mul(d, 0.5), 'plain');
  };
  Kit.prototype.cyl = function (mat, a, b, r0, r1, seg, cap) {
    if (r1 == null) r1 = r0;
    seg = seg || 10;
    const d = sub(b, a), len = Math.hypot(d[0], d[1], d[2]), dir = unit(d);
    const s = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), q = cross(dir, s);
    this.begin(mat, Math.abs(dir[1]) > 0.999 ? 'drum' : 'plain');
    const ring = (i) => add(mul(s, Math.cos((i / seg) * TAU)), q, Math.sin((i / seg) * TAU));
    const lean = (r0 - r1) / len, back = mul(dir, -1);
    for (let i = 0; i < seg; i++) {
      const u = ring(i), v = ring(i + 1), nu = unit(add(u, dir, lean)), nv = unit(add(v, dir, lean));
      const a1 = add(a, u, r0), a2 = add(a, v, r0), b1 = add(b, u, r1), b2 = add(b, v, r1);
      if (r1 > 0) this.quad(a1, a2, b2, b1, nu, nv, nv, nu); else this.tri(a1, a2, b, nu, nv, unit(add(nu, nv)));
      if (cap !== false) {
        if (r1 > 0) this.tri(b, b1, b2, dir, dir, dir);
        if (dir[1] < 0.9) this.tri(a, a1, a2, back, back, back);
      }
    }
    this.end();
  };
  Kit.prototype.post = function (mat, x, y, z, h, r0, r1, seg) { this.cyl(mat, [x, y, z], [x, y + h, z], r0, r1, seg); };
  /** Turned about an upright axis; pts [r, y] run up the outside. */
  Kit.prototype.lathe = function (mat, x, y, z, pts, seg) {
    this.begin(mat, 'drum');
    for (let j = 0; j < pts.length - 1; j++) {
      const [r0, y0] = pts[j], [r1, y1] = pts[j + 1], l = Math.hypot(r1 - r0, y1 - y0) || 1, nr = (y1 - y0) / l, ny = -(r1 - r0);
      for (let i = 0; i < seg; i++) {
        const t0 = (i / seg) * TAU, t1 = ((i + 1) / seg) * TAU, c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const n0 = [c0 * nr, ny / l, s0 * nr], n1 = [c1 * nr, ny / l, s1 * nr];
        const A = [x + c0 * r0, y + y0, z + s0 * r0], B = [x + c1 * r0, y + y0, z + s1 * r0], C = [x + c1 * r1, y + y1, z + s1 * r1], E = [x + c0 * r1, y + y1, z + s0 * r1];
        if (r1 === 0) this.tri(A, B, C, n0, n1, n1); else if (r0 === 0) this.tri(A, C, E, n0, n1, n0); else this.quad(A, B, C, E, n0, n1, n1, n0);
      }
    }
    this.end();
  };
  Kit.prototype.prism = function (mat, pts, ext) {
    this.begin(mat, 'plain');
    const mid = pts.reduce((m, p) => add(m, p, 1 / pts.length), [0, 0, 0]), c = add(mid, ext, 0.5), far = pts.map((p) => add(p, ext));
    const face = (a, b, e, f) => {
      let n = unit(cross(sub(b, a), sub(e, a)));
      if (dot(n, sub(add(a, sub(e, a), 0.5), c)) < 0) n = mul(n, -1);
      if (n[1] < -0.9) return;
      if (f) this.quad(a, b, e, f, n); else this.tri(a, b, e, n, n, n);
    };
    for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; face(pts[i], pts[j], far[j], far[i]); }
    for (let i = 1; i < pts.length - 1; i++) { face(pts[0], pts[i], pts[i + 1]); face(far[0], far[i], far[i + 1]); }
    this.end();
  };
  Kit.prototype.pipe = function (mat, pts, r) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = unit(sub(b, a));
      this.cyl(mat, i ? add(a, d, -r * 0.8) : a, i < pts.length - 2 ? add(b, d, r * 0.8) : b, r, r, 6, false);
    }
  };

  /** A copy of `src` without the triangles `cut` names, followed by what the kit made. */
  function merge(src, B, cut, roof) {
    const P = src.attributes.position.array, N = src.attributes.normal.array, n0 = P.length / 3, n1 = B ? B.position.length / 3 : 0;
    let keep = null, kept = n0;
    if (cut) {
      keep = []; kept = 0;
      for (let i = 0; i < n0; i += 3) if (!cut(P, N, i * 3)) { keep.push(i); kept += 3; }
    }
    const g = new THREE.BufferGeometry();
    for (const name in src.attributes) {
      const A = src.attributes[name], w = A.itemSize, out = new Float32Array((kept + n1) * w);
      if (keep) { const from = A.array, n3 = 3 * w; for (let k = 0; k < keep.length; k++) for (let q = 0, s = keep[k] * w, o = k * n3; q < n3; q++) out[o + q] = from[s + q]; }
      else out.set(A.array);
      if (n1 && B[name]) { const more = B[name], o = kept * w; for (let i = 0; i < more.length; i++) out[o + i] = more[i]; }
      g.setAttribute(name, new THREE.BufferAttribute(out, w));
    }
    if (roof && src.attributes.bPart) {
      const Q = g.attributes.position.array, R = new Float32Array(Q.length);
      for (let i = 0; i < Q.length; i += 3) {
        R[i] = (roof.ox + (Q[i] / roof.ext + 0.5) * CELL) / (CELL * COLS);
        R[i + 1] = (roof.oy + (Q[i + 2] / roof.ext + 0.5) * CELL) / (CELL * rows);
        R[i + 2] = 1;
      }
      g.setAttribute('aRoof', new THREE.BufferAttribute(R, 3));
    }
    g.computeBoundingSphere(); g.computeBoundingBox();
    g.userData.added = n1 / 3;
    return g;
  }

  function blank(g) {
    const e = new THREE.BufferGeometry();
    for (const k in g.attributes) e.setAttribute(k, new THREE.BufferAttribute(new Float32Array(0), g.attributes[k].itemSize));
    return e;
  }

  // ---------- what stands on the roofs ----------

  /** Highest surface over each cell of the model's plan. */
  function heights(L, lists, lo = 1, hi = 1e9) {
    const F = plan(L);
    for (const P of lists) raise(F, P, 0, P.length, lo, hi);
    return F;
  }
  /** The same, resting now and then. */
  function* raising(L, lists, lo = 1, hi = 1e9) {
    const F = plan(L), PIECE = 9 * 5000;
    for (const P of lists) for (let i = 0; i < P.length; i += PIECE) { raise(F, P, i, Math.min(P.length, i + PIECE), lo, hi); yield; }
    return F;
  }
  function plan(L) {
    const ext = Math.max(L.w, L.d) + 2;
    return { H: new Float32Array(CELL * CELL), ext, cell: ext / CELL };
  }
  function raise({ H, ext, cell }, P, from, to, lo, hi) {
    for (let i = from; i < to; i += 9) {
      const ax = (P[i] + ext / 2) / cell, az = (P[i + 2] + ext / 2) / cell, bx = (P[i + 3] + ext / 2) / cell - ax, bz = (P[i + 5] + ext / 2) / cell - az, cx = (P[i + 6] + ext / 2) / cell - ax, cz = (P[i + 8] + ext / 2) / cell - az;
      const d = bx * cz - cx * bz, top = Math.max(P[i + 1], P[i + 4], P[i + 7]);
      if (top < lo || Math.min(P[i + 1], P[i + 4], P[i + 7]) > hi) continue;
      const i0 = Math.max(0, Math.floor(ax + Math.min(0, bx, cx))), i1 = Math.min(CELL - 1, Math.floor(ax + Math.max(0, bx, cx)));
      const j0 = Math.max(0, Math.floor(az + Math.min(0, bz, cz))), j1 = Math.min(CELL - 1, Math.floor(az + Math.max(0, bz, cz)));
      if (Math.abs(d) < 0.05 || (i1 - i0 < 2 && j1 - j0 < 2)) {
        // Upright or tiny faces: mark the cells their corners fall in.
        for (let k = 0; k < 9; k += 3) {
          const ci = Math.floor((P[i + k] + ext / 2) / cell), cj = Math.floor((P[i + k + 2] + ext / 2) / cell);
          if (ci >= 0 && cj >= 0 && ci < CELL && cj < CELL && P[i + k + 1] > H[cj * CELL + ci]) H[cj * CELL + ci] = P[i + k + 1];
        }
        continue;
      }
      for (let j = j0; j <= j1; j++) for (let c = i0; c <= i1; c++) {
        const x = c + 0.5 - ax, z = j + 0.5 - az, u = (x * cz - cx * z) / d, v = (bx * z - x * bz) / d;
        if (u < -0.01 || v < -0.01 || u + v > 1.01) continue;
        const y = P[i + 1] + u * (P[i + 4] - P[i + 1]) + v * (P[i + 7] - P[i + 1]);
        if (y > H[j * CELL + c]) H[j * CELL + c] = y;
      }
    }
  }

  function blur(src, r) {
    let a = src;
    for (let pass = 0; pass < 2; pass++) for (const dir of [1, CELL]) {
      const out = new Float32Array(CELL * CELL);
      for (let l = 0; l < CELL; l++) {
        const o = dir === 1 ? l * CELL : l;
        let s = 0;
        for (let t = -r; t <= r; t++) s += a[o + Math.max(0, Math.min(CELL - 1, t)) * dir];
        for (let c = 0; c < CELL; c++) {
          out[o + c * dir] = s / (2 * r + 1);
          s += a[o + Math.min(CELL - 1, c + r + 1) * dir] - a[o + Math.max(0, c - r) * dir];
        }
      }
      a = out;
    }
    return a;
  }

  /** R: height of the deck each cell belongs to. G, B: tight and wide shade from what stands on it. A: soot. */
  const whole = (job) => { for (;;) { const s = job.next(); if (s.done) return s.value; } };
  const bake = (L, F) => whole(baking(L, F));
  function* baking(L, F) {
    if (slots >= COLS * COLS || !L.blocks.length) return null;
    const { ext, cell } = F, { deck, occ } = decks(L, F);
    yield;
    const tight = blur(occ, Math.max(1, Math.round(0.45 / cell)));
    yield;
    const wide = blur(occ, Math.max(2, Math.round(1.5 / cell)));
    yield;
    // Another layout may have taken the last slot meanwhile.
    if (slots >= COLS * COLS) return null;
    return store(L, ext, cell, deck, tight, wide);
  }
  function decks(L, { H, ext, cell }) {
    const n = CELL * CELL;
    const deck = new Float32Array(n), occ = new Float32Array(n);
    const blocks = L.blocks.slice().sort((a, b) => a.bh - b.bh);
    for (const B of blocks) {
      const y = BASE + B.bh + 0.2;
      for (let j = 0; j < CELL; j++) for (let i = 0; i < CELL; i++) {
        const x = (i + 0.5) * cell - ext / 2, z = (j + 0.5) * cell - ext / 2;
        if (Math.abs(x - B.x) > B.bw / 2 + 0.3 || Math.abs(z - B.z) > B.bd / 2 + 0.3) continue;
        const k = j * CELL + i;
        deck[k] = y;
        occ[k] = Math.max(0, Math.min(1, (H[k] - y - 0.12) / 0.9));
      }
    }
    return { deck, occ };
  }
  function store(L, ext, cell, deck, tight, wide) {
    const tex = roofAtlas(), data = tex.image.data, ox = (slots % COLS) * CELL, oy = Math.floor(slots / COLS) * CELL;
    slots++;
    for (let j = 0; j < CELL; j++) for (let i = 0; i < CELL; i++) {
      const k = j * CELL + i, o = ((oy + j) * CELL * COLS + ox + i) * 4;
      const x = (i + 0.5) * cell - ext / 2, z = (j + 0.5) * cell - ext / 2;
      let soot = 0;
      for (const S of L.stacks) {
        // Carried a little downwind.
        const d = Math.hypot((x - S.x - 1.6) * 0.7, z - S.z + 1.0);
        soot = Math.max(soot, 1 - d / 5);
      }
      data[o] = Math.min(255, Math.round((deck[k] / TOP) * 255));
      data[o + 1] = Math.min(255, tight[k] * 1.7 * 255);
      data[o + 2] = Math.min(255, wide[k] * 1.6 * 255);
      data[o + 3] = Math.max(0, soot) * 0.55 * 255;
    }
    tex.needsUpdate = true;
    return { ext, ox, oy };
  }

  function paints(L) {
    const P = L.P, M = L.mats;
    const of = (m, c, k = 1) => ({ m, c: new THREE.Color(c).multiplyScalar(k) });
    return {
      wall: P.wall, wall2: P.wall2, paver: of(M.wall, '#9a8c78'), cope: of(M.wall, '#9a8c78'), curb: of(M.wall, '#8a7b66'),
      steel: of(M.bsteel, '#5a5852'), galv: of(M.bsteel, '#7a786f'), iron: of(M.bsteel, '#34322e'), dark: of(M.bsteel, '#1c1b19'), blade: of(M.bsteel, '#55524c'),
      glaze: Object.assign(of(M.bsteel, '#3a4650'), { glaze: true }),
      clad: P.clad, clad2: P.clad2, tank: P.tank, rib: of(M.clad, '#7a4a2e'),
      grey: of(M.clad, '#84847c'), cream: of(M.clad, '#9a907a'), olive: of(M.clad, '#6e6e58'), ochre: of(M.clad, '#a88850', 0.85), rust: of(M.clad, '#7a4a36'),
    };
  }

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

  const MENU = {
    refinery: ['vessel', 'handler', 'rack', 'duct', 'vents', 'cooler', 'vessel', 'hatch', 'vents'],
    // Low plant only, under the swing of the crane.
    constructionYard: ['light', 'duct', 'stores', 'rack', 'hatch', 'cooler', 'light', 'hatch', 'vents'],
    radar: ['handler', 'light', 'cooler', 'vents', 'hatch', 'cooler', 'hatch'],
    windtrap: ['handler', 'duct', 'rack', 'cooler', 'vents', 'hatch', 'cooler', 'duct', 'vents'],
  };

  function* furnish(K, C, L, B, F, R, blocks, variant) {
    const G = floorOf(B, F, blocks);
    const menu = (MENU[L.type] || ['light', 'handler', 'cooler', 'duct', 'vents', 'hatch']).slice();
    const cols = [C.grey, C.cream, C.olive, C.clad];
    const main = cols[Math.floor(R() * 3)];
    // A walkway of pavers across the deck, kept clear.
    const alongX = B.bw >= B.bd;
    let best = null;
    for (let t = -0.7; t <= 0.7; t += 0.1) {
      let run = [];
      const len = (alongX ? G.hx : G.hz) - 0.5, off = t * (alongX ? G.hz : G.hx);
      for (let s = -len; s <= len; s += 0.9) {
        const x = B.x + (alongX ? s : off), z = B.z + (alongX ? off : s);
        if (G.free(x, z, 0.8, 0.8, 0.05)) run.push([x, z]); else run = [];
        if (!best || run.length > best.length) best = run;
      }
    }
    if (best && best.length > 5 && G.hx * G.hz > 30) for (const [x, z] of best) { K.box(C.paver, 0.8, 0.05, 0.8, x, G.y, z); G.take(x, z, 0.8, 0.8); }
    yield;
    if (variant) menu.reverse();
    const area = G.hx * G.hz * 4;
    let budget = Math.min(menu.length, Math.max(3, Math.round(area / 11)));
    for (const name of menu) {
      if (budget <= 0) break;
      const I = ITEMS[name];
      const first = R() < 0.5;
      let done = false;
      for (let k = 0; k < 120 && !done; k++) {
        const turned = k < 70 ? first : !first, w = turned ? I.d : I.w, d = turned ? I.w : I.d;
        if (w > G.hx * 2 || d > G.hz * 2) continue;
        const x = B.x + (R() * 2 - 1) * (G.hx - w / 2), z = B.z + (R() * 2 - 1) * (G.hz - d / 2);
        if (!G.free(x, z, w, d, 0.3)) continue;
        I.make(K, C, frame(K, x, G.y, z, turned), R, R() < 0.7 ? main : cols[Math.floor(R() * 4)]);
        G.take(x, z, w, d);
        budget--; done = true;
      }
      yield;
    }
    // Fill what is left with smaller fittings.
    let more = Math.round(area / 25) + 2;
    for (let k = 0; k < 160 && more > 0; k++) {
      const I = ITEMS[['vent', 'cabinet', 'vent', 'hatch'][k % 4]];
      const x = B.x + (R() * 2 - 1) * (G.hx - I.w / 2), z = B.z + (R() * 2 - 1) * (G.hz - I.d / 2);
      if (!G.free(x, z, I.w, I.d, 0.35)) continue;
      I.make(K, C, frame(K, x, G.y, z, false), R, main);
      G.take(x, z, I.w + 0.8, I.d + 0.8);
      more--;
    }
  }

  /** A lattice tower crane in place of the ladder mast and solid jib. */
  function crane(K, C, L, obj, V, tip) {
    const { x, z, y } = L.crane, M = L.mats;
    const yel = { m: M.barmor || M.armor, c: L.P.hazard.c };
    const h = 0.55, y0 = BASE + 1.2, y1 = y - 0.6, n = 9, st = (y1 - y0) / n;
    if (!tip) {
    const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * h, z + b * h]);
    for (const [a, b] of cs) K.box(yel, 0.16, y1 - y0, 0.16, a, y0, b);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
      const A = cs[k], B = cs[(k + 1) % 4], ya = y0 + i * st, yb = ya + st, f = (i + k) % 2;
      K.bar(yel, [A[0], yb, A[1]], [B[0], yb, B[1]], 0.1);
      K.bar(yel, [A[0], f ? ya : yb, A[1]], [B[0], f ? yb : ya, B[1]], 0.1);
    }
    K.box(yel, 1.4, 0.3, 1.4, x, y1 - 0.1, z);
    K.post(C.iron, x, y1 + 0.2, z, 0.3, 0.7, 0.7, 12);
    }
    const i = tip ? -1 : obj.children.findIndex((c) => c.name === 'mover'), body = tip ? null : obj.children[i].children[0];
    const J = tip ? K : new Kit(L, y), Y = { m: M.armor, c: L.P.hazard.c };
    J.box(Y, 1.5, 0.4, 1.4, 0, -0.3, 0);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) J.bar(Y, [a * 0.55, 0.1, b * 0.5], [a * 0.12, 2.6, b * 0.12], 0.13);
    const x0 = -0.7, x1 = tip || -10, m = 8, dx = (x0 - x1) / m, ht = (q) => 0.95 - (q / m) * 0.6;
    for (const s of [-1, 1]) J.bar(Y, [x0, 0, s * 0.42], [x1, 0, s * 0.42], 0.13);
    for (let q = 0; q < m; q++) {
      const a = x0 - q * dx, b = a - dx;
      J.bar(Y, [a, ht(q), 0], [b, ht(q + 1), 0], 0.13);
      J.bar(Y, [b, 0, -0.42], [b, 0, 0.42], 0.1);
      for (const s of [-1, 1]) J.bar(Y, q % 2 ? [a, 0, s * 0.42] : [a, ht(q), 0], q % 2 ? [b, ht(q + 1), 0] : [b, 0, s * 0.42], 0.1);
    }
    for (const s of [-1, 1]) {
      J.bar(Y, [0.7, 0, s * 0.55], [3.4, 0, s * 0.55], 0.14, 0.25);
      J.bar(C.iron, [0, 2.6, s * 0.1], [-6.5, 0.65, s * 0.05], 0.08);
      J.bar(C.iron, [0, 2.6, s * 0.1], [3.2, 0.1, s * 0.5], 0.08);
      if (!tip) J.bar(C.iron, [-8, -0.2, s * 0.2], [-8, -4.6, s * 0.1], 0.07);
    }
    J.box(C.steel, 2.7, 0.08, 1.1, 2.05, 0.1, 0);
    if (!tip) {
    J.box(C.iron, 0.8, 0.25, 1.0, -8, -0.3, 0);
    J.box(Y, 0.5, 0.5, 0.3, -8, -5.0, 0);
    }
    // Cab, ballast and the slung load keep the materials they had.
    J.box(C.clad, 1.2, 1.3, 1.0, -0.9, -1.3, 1.15);
    J.box(C.clad, 1.0, 0.6, 0.9, 1.4, 0.18, 0);
    J.box({ m: M.glass, c: new THREE.Color(1, 1, 1) }, 1.24, 0.55, 1.04, -0.9, -0.7, 1.15);
    for (let q = 0; q < 3; q++) J.box(L.P.slab, 0.36, 1.3, 1.4, 2.3 + q * 0.42, -0.9, 0);
    if (tip) return;
    J.box(L.P.slab, 2.2, 0.5, 1.0, -8, -5.6, 0);
    body.children.forEach((o, j) => { const B = J.out.get(o.material); if (B) V.gear.push({ path: [i, 0, j], g: merge(blank(o.geometry), B) }); });
  }

  /** Coping stones along the parapet. */
  function coping(K, C, B) {
    const y = BASE + B.bh + 0.5;
    for (const s of [-1, 1]) {
      K.box(C.cope, B.bw + 0.36, 0.12, 0.52, B.x, y, B.z + s * (B.bd / 2 - 0.1));
      K.box(C.cope, 0.52, 0.12, B.bd - 0.72, B.x + s * (B.bw / 2 - 0.1), y, B.z);
    }
  }

  function shroud(K, C, x, y, z, r, floor) {
    // Kerb, drum and a rolled lip round the rotor.
    const top = y + 0.42;
    K.lathe(C.galv, x, floor, z, [[r + 0.3, 0], [r + 0.3, 0.1], [r + 0.12, 0.16], [r + 0.12, top - floor - 0.08], [r + 0.2, top - floor - 0.04], [r + 0.16, top - floor + 0.04], [r + 0.02, top - floor + 0.02]], 28);
    K.lathe(C.iron, x, floor, z, [[r + 0.02, top - floor + 0.02], [r + 0.02, 0.05]], 28);
    K.post(C.dark, x, floor, z, Math.max(0.06, y - floor - 0.04), r + 0.03, r + 0.03, 24);
    // Guard bars over the mouth.
    for (let i = 0; i < 2; i++) {
      const a = (i / 2) * Math.PI + 0.6, c = Math.cos(a) * (r + 0.1), s = Math.sin(a) * (r + 0.1);
      K.bar(C.iron, [x - c, top + 0.06, z - s], [x + c, top + 0.06, z + s], 0.08, 0.06);
    }
    K.post(C.iron, x, top + 0.02, z, 0.1, 0.22, 0.2, 10);
  }

  /** A rotor of pitched, tapered blades about a domed hub. */
  function rotor(K, C, r, n, y) {
    K.lathe(C.steel, 0, y, 0, [[r * 0.24, -0.12], [r * 0.24, 0.08], [r * 0.16, 0.2], [0, 0.26]], 14);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, c = Math.cos(a), s = Math.sin(a);
      const P = (t, w, lift) => [c * t - s * w, y + lift, s * t + c * w];
      const w0 = r * 0.1, w1 = Math.min(r * 0.2, (r * 2.2) / n), t0 = r * 0.2, t1 = r * 0.97, tm = r * 0.65;
      K.begin(C.blade, 'plain');
      const sec = [[t0, w0, 0.09], [tm, w1, 0.07], [t1, w1 * 0.7, 0.04]];
      for (let k = 0; k < 2; k++) {
        const [ta, wa, la] = sec[k], [tb, wb, lb] = sec[k + 1];
        const A = P(ta, -wa, la), B = P(tb, -wb, lb), E = P(tb, wb, -lb), G = P(ta, wa, -la);
        let nn = unit(cross(sub(B, A), sub(G, A)));
        if (nn[1] < 0) nn = mul(nn, -1);
        K.quad(A, B, E, G, nn);
      }
      K.end();
    }
  }

  const works = (L) => !!D.AirWorks && D.AirWorks.has(L.type);
  /** Lays out one model, resting between its stages. `took` tells the time spent on it so far. */
  function* build(L, obj, variant, took) {
    if (works(L)) {
      const T = { THREE, merge, blank, heights, bake, raising, baking };
      const V = D.AirWorks.steps ? yield* D.AirWorks.steps(T, L, variant, took) : D.AirWorks.build(T, L, variant), ms = took();
      stats.built++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms); stats.tris += V.tris;
      return V;
    }
    const C = paints(L), K = new Kit(L), M = L.mats, own = variant >= VARIANTS && D.AirUsed ? D.AirUsed.kit(L, variant) : null;
    if (own) own.paint(C);
    let hsh = 11; for (const ch of L.type) hsh = (hsh * 31 + ch.charCodeAt(0)) % 9973;
    const R = rng(hsh * 7 + variant * 131 + 3);
    const V = { swap: [], gear: [], cut: null };
    const src = L.body.children.map((o) => o.geometry.attributes.position.array);
    const blocks = [];
    const movers = obj.children.map((c, i) => ({ c, i })).filter((q) => q.c.name === 'mover');
    const factory = !!L.gate;

    // Fans.
    for (const { c, i } of movers) {
      const u = c.userData, body = c.children[0];
      // The fans of the works sit wedged between their roof lights; those stay as they are.
      if (factory || u.kind !== 'spin' || !body || body.children.length !== 1 || body.children[0].material !== M.bsteel) continue;
      const g = body.children[0].geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox, J = new Kit(L, u.y);
      if (L.funnels.length) rotor(J, C, 2.45, own ? own.blades : 6, 0.6);
      else {
        const r = Math.max(bb.max.x, bb.max.z);
        rotor(J, C, r, 6, 0.12);
        const B = L.blocks[0];
        if (B) shroud(K, C, u.x, u.y, u.z, r, BASE + B.bh + 0.2);
        else {
          K.lathe(C.steel, u.x, u.y - 0.5, u.z, [[0.5, 0], [r + 0.12, 0.4], [r + 0.12, 0.85], [r + 0.18, 0.9], [r + 0.02, 0.92]], 24);
          K.lathe(C.iron, u.x, u.y - 0.5, u.z, [[r + 0.02, 0.92], [r + 0.02, 0.42]], 24);
          K.post(C.dark, u.x, u.y - 0.1, u.z, 0.04, r + 0.03, r + 0.03, 20);
        }
        blocks.push({ x: u.x, z: u.z, hx: r + 0.4, hz: r + 0.4 });
      }
      V.gear.push({ path: [i, 0, 0], g: merge(blank(g), J.out.get(M.bsteel)) });
      yield;
    }


    if (L.crane) { crane(K, C, L, obj, V); if (D.AirMachinery) D.AirMachinery.reserve(L, V, blocks, { Kit, merge, blank, raising, C, jib: (J, tip) => crane(J, C, L, obj, V, tip) }); yield; }

    for (const B of L.blocks) {
      coping(K, C, B);
      if (factory) continue;
      if (own && B === L.blocks[0]) own.room(blocks);
      // Only what rises from the deck itself is in the way.
      const y = BASE + B.bh + 0.2;
      if (own) yield* own.furnish({ floorOf, frame, ITEMS }, K, C, B, yield* raising(L, src, y + 0.12, y + 2.2), R, blocks);
      else yield* furnish(K, C, L, B, yield* raising(L, src, y + 0.12, y + 2.2), R, blocks, variant);
    }
    yield;

    // Windtrap mouths stand open over their fans.
    if (L.funnels.length) {
      const yTop = L.funnels[0].y + 7;
      V.cut = (P, N, i) => Math.abs(N[i + 1]) > 0.9 && Math.abs(P[i + 1] - (yTop - 0.2)) < 0.3;
      for (const { x, y, z } of L.funnels) {
        const trim = { m: M.barmor || M.armor, c: L.P.trim.c };
        K.lathe(trim, x, y + 6.6, z, [[3.27, 0.4], [3.2, 0.5], [2.95, 0.5], [2.9, 0.3]], 28);
        const lining = { m: M.bsteel, c: L.P.clad.c.clone().lerp(C.steel.c, own && own.lining ? own.lining : 0.5), shade: (q) => 0.15 + 0.55 * Math.max(0, Math.min(1, (q[1] - y - 2) / 5)) };
        K.lathe(lining, x, y, z, [[2.97, 6.95], [1.97, 4.5], [1.47, 2.0]], 28);
        K.post(C.iron, x, y + 2, z, 4.0, 0.3, 0.3, 10);
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * TAU + 0.3;
          K.bar(C.iron, [x, y + 5.1, z], [x + Math.cos(a) * 2.3, y + 5.1, z + Math.sin(a) * 2.3], 0.14, 0.14);
        }
        for (const [r, yy] of [[1.7, 2], [2.2, 4.5]]) K.lathe(C.galv, x, y + yy, z, [[r - 0.05, -0.14], [r + 0.16, -0.08], [r + 0.18, 0.06], [r, 0.14]], 28);
        yield;
      }
    }

    // Factory roofs: rooflights let into each slope, ventilators along the ridge, gutters in the valleys.
    if (factory) {
      const B = L.blocks[0], heavy = L.type === 'heavyFactory';
      const sw = L.w * 0.2, sl = L.d * 0.7, rise = heavy ? 2.3 : 1.9, ry = BASE + B.bh;
      const yAt = (u) => ry + 0.5 + ((u + sw / 2) / sw) * (rise - 0.5);
      const clear = (x, z, m) => !L.stacks.some((S) => Math.hypot(S.x - x, S.z - z) < S.r0 + m) && !blocks.some((b) => Math.abs(x - b.x) < b.hx + m && Math.abs(z - b.z) < b.hz + m);
      const slope = (m, tx, u0, u1, z0, z1, lift, th) => {
        const a = [tx + u0, yAt(u0) + lift, (z0 + z1) / 2], b = [tx + u1, yAt(u1) + lift, (z0 + z1) / 2];
        const X = mul(sub(b, a), 0.5), n = unit([-X[1], X[0], 0]);
        K.hexa(m, add(a, X), X, mul(n, th / 2), [0, 0, (z1 - z0) / 2]);
      };
      for (let i = -1; i <= 1; i++) {
        const tx = i * L.w * 0.27, bays = Math.round(sl / 3.5), st = sl / bays;
        for (let k = 0; k < bays; k++) {
          const zc = -sl / 2 + (k + 0.5) * st;
          if (!clear(tx, zc, 1.6)) continue;
          const pick = (k + i + variant + 4) % 3;
          if (pick !== 2) {
            const u0 = -sw * 0.12, u1 = sw * 0.26, hz = st * 0.36;
            slope(C.galv, tx, u0 - 0.08, u1 + 0.08, zc - hz - 0.08, zc + hz + 0.08, 0.06, 0.14);
            slope(C.glaze, tx, u0, u1, zc - hz, zc + hz, 0.12, 0.1);
            for (const q of [-1, 0, 1]) slope(C.galv, tx, u0, u1, zc + q * hz * 0.5 - 0.05, zc + q * hz * 0.5 + 0.05, 0.18, 0.06);
          } else {
            const u = sw * 0.22, y0 = yAt(u) - 0.2;
            K.post(C.galv, tx + u, y0, zc, 0.8, 0.42, 0.36, 14);
            K.lathe(C.galv, tx + u, y0 + 0.8, zc, [[0.36, 0], [0.55, 0.15], [0.58, 0.4], [0.42, 0.62], [0, 0.72]], 14);
            K.post(C.dark, tx + u, y0 + 0.72, zc, 0.1, 0.4, 0.4, 14);
          }
        }
        // Gutter along the eave and a flashing at each gable.
        K.box(C.iron, 0.4, 0.16, sl, tx - sw / 2 - 0.15, ry + 0.36, 0);
        for (const s of [-1, 1]) slope(C.galv, tx, -sw / 2, sw / 2, s * (sl / 2) - 0.1, s * (sl / 2) + 0.1, 0.03, 0.12);
        yield;
      }
    }

    // Domes: raised seams, a crown walkway and catwalks between neighbours.
    const fitted = own && own.fit(K, C, R);
    if (own) yield;
    for (const S of fitted ? [] : L.silos) {
      const { r, h, x, z } = S, top = BASE + h;
      const dome = (a, t, lift = 0.04) => [x + Math.cos(a) * Math.cos(t) * (r + lift), top + Math.sin(t) * (r * 0.5 + lift), z + Math.sin(a) * Math.cos(t) * (r + lift)];
      K.lathe(C.steel, x, top, z, [[r + 0.14, -0.12], [r + 0.14, 0.02], [r - 0.05, 0.1]], 28);
      for (let i = 0; i < 16; i += 2) {
        const a = (i / 16) * TAU;
        K.begin(C.rib, 'plain');
        const w = [-Math.sin(a) * 0.06, 0, Math.cos(a) * 0.06];
        for (let k = 0; k < 4; k++) {
          const p = dome(a, k * 0.32, 0.05), q = dome(a, (k + 1) * 0.32, 0.05), n = unit([p[0] - x, (p[1] - top) * 4 + 0.3, p[2] - z]);
          K.quad(add(p, w, -1), add(p, w), add(q, w), add(q, w, -1), n);
        }
        K.end();
      }
      K.lathe(C.iron, x, top + r * 0.5, z, [[r * 0.26, -0.1], [r * 0.32, 0.22], [r * 0.32, 0.3], [0.25, 0.5], [0, 0.52]], 16);
      // Inspection hatch on the shoulder.
      const a = R() * TAU, p = dome(a, 0.75, 0);
      K.post(C.steel, p[0], p[1] - 0.2, p[2], 0.4, 0.4, 0.4, 12);
      K.post(C.galv, p[0], p[1] + 0.2, p[2], 0.06, 0.46, 0.46, 12);
      yield;
    }
    for (let i = 0; i < (L.silos.length === 2 ? 1 : 0); i++) for (let j = i + 1; j < L.silos.length; j++) {
      const A = L.silos[i], B = L.silos[j];
      if (Math.abs(A.x - B.x) > 0.1 && Math.abs(A.z - B.z) > 0.1) continue;
      const y = BASE + A.h + A.r * 0.5 + 0.55, d = unit([B.x - A.x, 0, B.z - A.z]), s = [-d[2], 0, d[0]];
      const a = add([A.x, y, A.z], d, 0.6), b = add([B.x, y, B.z], d, -0.6);
      K.bar(C.steel, a, b, 0.9, 0.1);
      for (const k of [-1, 1]) {
        K.bar(C.ochre, add(add(a, s, k * 0.45), [0, 0.95, 0]), add(add(b, s, k * 0.45), [0, 0.95, 0]), 0.08, 0.08);
        const len = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.round(len / 2.4);
        for (let q = 0; q <= n; q++) { const p = add(add(a, d, (len * q) / n), s, k * 0.45); K.bar(C.ochre, p, add(p, [0, 0.95, 0]), 0.08, 0.08); }
      }
      for (const p of [a, b]) K.box(C.iron, 0.5, 0.5, 0.5, p[0], y - 0.55, p[2]);
    }

    // Open mouths on the stacks.
    for (const S of L.stacks) {
      const top = BASE + S.h, r1 = S.r1;
      K.lathe(C.iron, S.x, top, S.z, [[r1, -0.2], [r1 + 0.14, -0.12], [r1 + 0.14, 0.14], [r1 - 0.1, 0.14], [r1 - 0.12, -0.1]], 20);
      K.post(C.dark, S.x, top, S.z, 0.04, r1 - 0.1, r1 - 0.1, 16);
      const roof = BASE + L.blocks[0].bh + 0.2, rr = S.r0 + ((S.r1 - S.r0) * (roof - BASE)) / S.h;
      if (!factory) K.lathe(C.curb, S.x, roof, S.z, [[rr + 0.4, 0], [rr + 0.32, 0.45], [rr - 0.05, 0.55]], 20);
    }

    // Huts: ventilators along the crown and cowls on the stovepipes.
    for (const H of L.huts) {
      for (let i = -1; i <= 1; i++) {
        const px = i * 4, pz = H.z + 1.2;
        K.post(C.iron, px, BASE + 3.8, pz, 0.7, 0.16, 0.16, 10);
        K.lathe(C.iron, px, BASE + 4.6, pz, [[0.36, 0], [0.05, 0.25], [0, 0.26]], 12);
      }
      for (const px of variant ? [-5, -1, 3] : [-3, 1, 5]) {
        const pz = H.z - 1.3;
        K.post(C.galv, px, BASE + 2.6, pz, 0.9, 0.4, 0.36, 12);
        K.lathe(C.galv, px, BASE + 3.5, pz, [[0.36, 0], [0.52, 0.14], [0.54, 0.36], [0.4, 0.56], [0, 0.64]], 12);
      }
    }

    if (!K.n && !V.gear.length) return null;
    const lists = src.concat([...K.out.values()].map((b) => b.position));
    yield;
    const roof = yield* baking(L, yield* raising(L, lists));
    yield;
    const face = D.AirFacade ? D.AirFacade.add(L, own ? own.face : variant, K) : null;
    yield;
    for (const o of L.body.children) {
      const B = K.out.get(o.material), crude = L.crane && o.geometry.userData.crude;
      const cut = crude ? (P, N, i) => crude.some(([s0, c]) => i / 3 >= s0 && i / 3 < s0 + c) : V.cut && o.material.userData.aux ? V.cut : null;
      V.swap.push(B || cut || (roof && o.geometry.attributes.bPart) ? merge(o.geometry, B, cut, roof) : null);
      yield;
    }
    if (own) { V.tris = K.n / 3; own.tag(THREE, V, merge); }
    if (face) D.AirFacade.finish(L, V, face);
    V.tris = K.n / 3;
    const ms = took();
    stats.built++; stats.ms += ms; stats.worst = Math.max(stats.worst, ms); stats.tris += V.tris;
    return V;
  }

  // ---------- wearing ----------

  function wear(S, on) {
    if (S.on === on) return;
    S.on = on;
    for (const e of S.list) { e.o.geometry = on ? e.g1 : e.g0; e.o.material = on ? e.m1 : e.m0; }
  }

  function attach(v, V) {
    const obj = v.obj, body = obj.children.find((c) => c.name === 'body');
    const S = { V, on: false, list: [], home: obj.parent };
    const swap = new Map();
    if (V) {
      body.children.forEach((o, i) => { if (V.swap[i]) swap.set(o, V.swap[i]); });
      for (const G of V.gear) { let o = obj; for (const i of G.path) o = o && o.children[i]; if (o) swap.set(o, G.g); }
    }
    obj.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || !o.material || Array.isArray(o.material)) return;
      const m1 = skin(o.material), g1 = swap.get(o) || o.geometry;
      if (m1 !== o.material || g1 !== o.geometry) S.list.push({ o, g0: o.geometry, g1, m0: o.material, m1 });
    });
    // Whoever borrows the model for another view gets the shared one.
    S.hook = () => wear(S, obj.parent === S.home && !api.off);
    obj.addEventListener('added', S.hook);
    if (V && V.works) S.works = true;
    v.airRoof = S;
    live.add(v);
    wear(S, !api.off);
    return S;
  }

  const oldOf = (b) => (D.AirWorks && D.AirWorks.has(b.type) ? (b.id * 7 + 1) % D.AirWorks.VARIANTS : (b.id * 5 + 1) % VARIANTS);
  const usedOf = (b) => (D.AirUsed ? D.AirUsed.variant(b) : -1);
  const variantOf = (b, L) => {
    const k = usedOf(b);
    if (k < 0) return oldOf(b);
    // The last places in the roof atlas are kept for the looks every building had.
    if (slots < COLS * COLS - 12) return k;
    const list = listOf(L), half = begun.get(L);
    if (list[k] !== undefined || (half && half[k])) return k;
    const had = [];
    for (let i = VARIANTS; i < list.length; i++) if (list[i]) had.push(i);
    return had.length ? had[k % had.length] : oldOf(b);
  };
  const faceOf = (k) => (k >= VARIANTS && D.AirUsed ? (k - VARIANTS) % VARIANTS : k);
  let seed = 7;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const listOf = (L) => { let list = made.get(L); if (!list) made.set(L, (list = [])); return list; };
  // Elevations of the walls lie in rows of their own past the roofs (js/fp/airfacade.js).
  const walls = { atlas: roofAtlas, cell: CELL, reserve: (n) => (COLS * COLS + spare + n > COLS * rows ? -1 : (spare += n, COLS * COLS + spare - n)) };
  const ready = (L, k) => !D.AirFacade || works(L) || (D.AirFacade.host(THREE, walls), D.AirFacade.prepare(L, works(L) ? k : faceOf(k), 1.5));
  // Layouts under way, begun ahead of a flight or wanted at once.
  const begun = new WeakMap();
  /** Carry on with a layout for about `ms`. True once it is finished. */
  function carry(L, obj, k, ms) {
    if (D.AirFacade) D.AirFacade.host(THREE, walls);
    let list = begun.get(L);
    if (!list) begun.set(L, (list = []));
    let J = list[k];
    if (!J) { J = list[k] = { ms: 0, t0: 0, v: null }; J.job = build(L, obj, k, () => J.ms + performance.now() - J.t0); }
    if (!J.job) return true;
    J.t0 = performance.now();
    const own = k >= VARIANTS && D.AirUsed && !works(L), rnd = Math.random;
    if (own) Math.random = ownRandom;
    try {
      for (;;) {
        const s = J.job.next();
        if (s.done) { J.v = s.value; break; }
        if (performance.now() - J.t0 > ms) { J.ms += performance.now() - J.t0; return false; }
      }
    } catch (e) { console.warn('roofs skipped', e); J.v = null; if (own) D.AirUsed.fail(e); }
    finally { if (own) Math.random = rnd; }
    J.job = null;
    return true;
  }
  const make = (L, obj, k) => { carry(L, obj, k, Infinity); const list = begun.get(L), V = list[k].v; list[k] = null; return V; };
  /** The layout b wears. The old one is laid out first, as it was, and stands in for a look that failed. */
  function lay(L, b, obj) {
    const list = listOf(L), k = variantOf(b, L), o = oldOf(b);
    if (list[o] === undefined) list[o] = make(L, obj, o);
    if (list[k] === undefined) list[k] = make(L, obj, k);
    return list[k] || list[o];
  }
  const old = (S) => { const list = listOf(S.L), o = oldOf(S.b); if (list[o] === undefined) list[o] = make(S.L, S.obj, o); return list[o]; };
  function redress(v, S, V) {
    const body = S.obj.children.find((c) => c.name === 'body'), swap = new Map();
    if ('V' in S) S.V = V;
    if (V) {
      body.children.forEach((o, i) => { if (V.swap[i]) swap.set(o, V.swap[i]); });
      for (const G of V.gear) { let o = S.obj; for (const i of G.path) o = o && o.children[i]; if (o) swap.set(o, G.g); }
    }
    for (const e of S.list) {
      if (e.extra) continue;
      e.g1 = swap.get(e.o) || e.g0;
      delete e.g3; delete e.g4;
      if (S.on) e.o.geometry = e.g1;
    }
    const A = v.airWreck;
    if (A && A.fit) {
      for (const F of A.fit) if (F.own) F.own.dispose();
      A.fit = A.holes.length ? S.list.filter((e) => e.o.parent === body && e.g1.userData.added && !e.g1.index).map((e) => ({ e, g: null, own: null })) : [];
      A.mask = -1; A.rev = -1;
      if (D.AirWreck && D.AirWreck.sync) D.AirWreck.sync(THREE, S.b, v);
    }
  }
  const host = { old, redress, lay };

  const api = {
    stats, off: false, ungate,
    kit: { Kit, merge, blank, raising, paints },
    skin(three, src) { THREE = three; return skin(src); },
    /** Dress a building seen in flight. Call after its scars are bound. */
    sync(three, b, v, game) {
      if (v.airRoof !== undefined || v.airSite) return;
      THREE = three;
      if (b.type === 'concrete') { attach(v, null); return; }
      if (b.buildProgress < 1 || v.site || (D.FPScars && !v.worn)) return;
      const L = D.FPModels.layout && D.FPModels.layout(v.obj);
      if (!L) { v.airRoof = null; return; }
      if (D.AirUsed) D.AirUsed.know(game, true);
      const list = listOf(L), k = variantOf(b, L);
      if (list[k] === undefined) {
        // Freely as the flight opens, a little each frame after.
        const now = performance.now();
        if (game !== lastGame) (lastGame = game), (opened = now), (next = 0);
        if (now - frameAt > 12) (frameAt = now), (spent = 0);
        if (spent > (now - opened < 1500 ? 60 : 4)) return;
        if (now - opened >= 1500 && !ready(L, k)) { spent += performance.now() - now; return; }
        lay(L, b, v.obj);
        spent += performance.now() - now;
      }
      const V = lay(L, b, v.obj), S = attach(v, V);
      if (D.AirUsed && D.AirUsed.has(b.type)) {
        S.L = L; S.b = b; S.obj = v.obj; S.used = V && V.used !== undefined ? V : null; S.usedOn = !!S.used;
        D.AirUsed.host(host); D.AirUsed.wore(v);
      }
    },
    /** Prepare what buildings still out of sight will wear, one model a frame, so none changes as it comes into view. */
    tend(three, game, views) {
      THREE = three;
      if (D.AirGates) D.AirGates.tend(game, views);
      if (D.AirUsed) D.AirUsed.tend(game);
      if (D.AirSlabs) D.AirSlabs.tend();
      if (game !== lastGame) (lastGame = game), (opened = performance.now()), (next = 0);
      const now = performance.now();
      if (now < next) return;
      next = now + 500;
      for (const b of game.buildings) {
        const v = views.get(b.id);
        if (!v || v.airRoof !== undefined || b.type === 'concrete' || b.buildProgress < 1) continue;
        const L = D.FPModels.layout && D.FPModels.layout(v.obj);
        if (!L) continue;
        const list = listOf(L), k = variantOf(b, L);
        if (list[k] !== undefined) continue;
        if (!ready(L, k)) { next = 0; return; }
        lay(L, b, v.obj);
        next = 0;
        return;
      }
    },
    /** What a building still going up will wear (js/fp/airsite.js). */
    ahead(three, b, obj) {
      THREE = three;
      const L = D.FPModels.layout && D.FPModels.layout(obj);
      if (!L) return null;
      return lay(L, b, obj);
    },
    /** Work ahead of a flight on the walls and roofs a building will wear (js/fp/airahead.js). True once nothing is left to do. */
    prepare(three, b, obj, ms) {
      THREE = three;
      const L = obj && D.FPModels.layout && D.FPModels.layout(obj);
      if (!L) return true;
      let k = variantOf(b, L);
      if (listOf(L)[k] !== undefined) return true;
      if (k !== oldOf(b) && listOf(L)[oldOf(b)] === undefined) k = oldOf(b);
      const t0 = performance.now(), half = begun.get(L);
      if (!(half && half[k])) {
        if (works(L)) {
          const T = D.FPFrame ? D.FPFrame.TILE : 10;
          if (D.FPModels.prepareNumbers && D.FPNumbers && !D.FPModels.prepareNumbers(L.type, 'player', Math.round(L.w / T), Math.round(L.d / T), ms)) return false;
        } else if (D.AirFacade && !D.AirFacade.off && D.AirFacade.has(L.type)) {
          D.AirFacade.host(THREE, walls);
          if (!D.AirFacade.prepare(L, works(L) ? k : faceOf(k), ms)) return false;
        }
        if (api.off) return true;
      }
      const left = ms - (performance.now() - t0);
      if (left <= 0 && ms > 0) return false;
      if (!carry(L, obj, k, left)) return false;
      listOf(L)[k] = make(L, obj, k);
      if (listOf(L)[variantOf(b, L)] !== undefined) return true;
      return ms === Infinity && api.prepare(three, b, obj, ms);
    },
    /** Give every building back its shared look. */
    leave() {
      for (const v of live) { wear(v.airRoof, false); v.obj.removeEventListener('added', v.airRoof.hook); delete v.airRoof; }
      live = new Set();
      lastGame = null, next = 0;
      if (D.AirGates) D.AirGates.leave();
      if (D.AirSlabs) D.AirSlabs.leave();
      if (D.AirUsed) D.AirUsed.leave();
    },
    /** For comparison. */
    toggle(on) { api.off = !on; for (const v of live) wear(v.airRoof, on && v.obj.parent === v.airRoof.home); },
  };
  D.AirRoofs = api;
})(typeof window !== 'undefined' ? window : globalThis);
