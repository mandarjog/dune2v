/* global Dune2 */
/**
 * The worn steel factory gates of the tank view (js/fp/shutters.js), seen from the ornithopter.
 * Each factory wears the gate it wears there, read from that module's book, and the pattern
 * rides up with the gate when a vehicle rolls out (js/fp/airrollout.js).
 *
 * It is spliced into the flight copy of the steel material (js/fp/airroofs.js), in the same
 * program and before battle damage. Edges keep their weight as pixels grow, and detail finer
 * than a pixel settles to its mean. No geometry, draws or samplers are added.
 * D.AirGates.off = true or ?airgates=0 shows the black gate.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const KEY = 'surf-bsteel', PLAIN = '-nogate';
  const NONE = { x: 0, y: 0, z: 0, w: 0 }, SUN = [-0.7, 0.5, -0.5];
  const U = {
    uAgOn: { value: 0 }, uAgA: { value: NONE }, uAgB: { value: NONE }, uAgC: { value: NONE },
    uAgSun: { value: SUN.slice() }, uAgLit: { value: [2.20, 3.60, 0.10] }, // albedo, sky and bounce off the apron
  };
  const stats = { slices: 0, built: 0, patched: 0, late: 0, failed: 0, refused: 0, frames: 0, lifts: 0, draws: 0 };
  let off = false, mask = false, flying = false, broken = false, dead = false, away = false, ticks = 0;
  let world = null, game = null, job = null, text = null, made = null, skins = new Set();
  let gates = new Map(), bound = new WeakMap(), lifts = new WeakMap(), fallen = new WeakMap();
  try { if (global.location && /[?&]airgates=0(&|$)/.test(global.location.search)) off = true; } catch (e) { /* stays on */ }

  // Nothing here may shift what the game draws.
  let seed = 261;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  const put = (s, at, to) => { if (!s.includes(at)) throw new Error('air gates: missing ' + at); return s.replace(at, () => to); };
  const rename = (s) => s.replace(/\bsh([A-Z])/g, 'ag$1').replace(/\bbsLine\(/g, 'agEdgeW(').replace(/\bbsRib\(/g, 'agRibW(').replace(/\btGrain\b/g, 'tGrit');

  function pars(s) {
    s = s.replace(/uniform float uShOn;[^\n]*\n/, '');
    if (/uniform/.test(s)) throw new Error('air gates: uniforms');
    // Dusty glass that does not flash as the craft passes.
    s = put(s, 'id > 0.88 ? 0.6 : 0.14 + dirt * 0.4', 'id > 0.88 ? 0.6 : 0.38 + dirt * 0.2');
    s = put(s, 'vec3(0.1, 0.12, 0.14) * roof', 'vec3(0.11, 0.13, 0.15) * roof');
    s = put(s, 'smoothstep(-0.6 * px - 0.002, 0.6 * px + 0.002, d)', 'smoothstep(-0.75 * px - 0.002, 0.75 * px + 0.002, d)');
    return `
    uniform float uAgOn; uniform vec4 uAgA; uniform vec4 uAgB; uniform vec4 uAgC; uniform vec3 uAgSun; uniform vec3 uAgLit;
    float agOn = 0.0, agGlass = 0.0, agRust = 0.0, agDust = 0.0, agLow = 0.0, agOcc = 1.0, agSun = 1.0, agHouseK = 0.0;
    vec3 agCol = vec3(0.0);
    float agEdgeW(float d, float w, float px){ return rLine(d, max(w, 0.018), px); }
    float agRibW(float x){ float t = abs(fract(x) - 0.5) * 2.0; return 1.0 - smoothstep(0.2, 0.9, t); }
    ` + rename(s);
  }

  function body(s) {
    const a = s.indexOf('if (uShOn > 0.5'), b = s.indexOf('float shW = shA.z'), c = s.indexOf('col = shCol;');
    if (a < 0 || b < a || c < b) throw new Error('air gates: text');
    let t = s.slice(b, c);
    const sub = (x, y) => { t = put(t, x, y); };
    sub('abs(vObj.z - vBox.y - shZ - vBox.w) < 0.03 && abs(vObj.x - vBox.x) < 0.05', 'abs(vObj.z - vBox.y - shZ - vBox.w) < 0.03 + uAgC.y && abs(vObj.x - vBox.x) < 0.05 + uAgC.z');
    sub('vec2 shP = vec2(vBox.x, vObj.y - 0.8 - shA.y);', 'float agLift = max(0.0, shA.y + uAgC.x * vBox.x / shW);\n        vec2 shP = vec2(vBox.x, vObj.y - 0.8 - agLift);');
    sub('clamp(max(length(shDx), length(shDy)), 0.0015, 0.3)', 'clamp(max(length(shDx), length(shDy)) * 0.8 + min(length(shDx), length(shDy)) * 0.2, 0.004, 0.3)');
    sub('shNear = 1.0 - smoothstep(0.03, 0.12, shPx)', 'shNear = 1.0 - smoothstep(0.04, 0.14, shPx)');
    // Broad marks that carry to the craft.
    sub('vec3 shHouse = shB.rgb;', 'vec3 shHouse = max(mix(vec3(dot(shB.rgb, vec3(0.333))), shB.rgb, 1.4), 0.0) * 1.35;');
    sub('else if (shK < 2.5) shC0 = vec3(0.15, 0.165, 0.125);', 'else if (shK < 2.5) shC0 = vec3(0.19, 0.21, 0.16);');
    sub('else shC0 = mix(shHouse, vec3(0.16, 0.155, 0.145), 0.25);', 'else shC0 = mix(shHouse, vec3(0.2, 0.195, 0.185), 0.2);');
    sub('shCol *= 0.94 + 0.12 * shSec;', 'shCol *= 0.9 + 0.2 * shSec;');
    sub('if (shK < 0.5) shMark = step(abs(shI - 2.0), 0.5);', 'if (shK < 0.5) shMark = shIn((0.5 - abs(shRow - 2.5)) * shPitch, shPx);');
    sub('else if (shK < 1.5) shMark = step(abs(shI - 3.0), 1.0);', 'else if (shK < 1.5) shMark = shIn((1.0 - abs(shRow - 3.5)) * shPitch, shPx);');
    sub('shCol *= 1.0 - 0.1 * shIn2 + (shCell - 0.5) * 0.08 * shIn2; shCol *= 1.0 - 0.3 * bsLine(shD - 0.01, 0.008, shPx) * shInner;',
      'shCol *= 1.0 - 0.2 * shIn2 + (shCell - 0.5) * 0.12 * shIn2; shCol *= 1.0 - 0.5 * bsLine(shD - 0.01, 0.02, shPx) * shInner; shCol *= 1.0 + 0.18 * shBev * step(0.0, -shO.y);');
    sub('shCol *= 1.0 - 0.55 * shGap + (shSf - 0.5) * 0.12 * shSk;', 'shCol *= 1.0 - 0.6 * shGap + (shSf - 0.5) * 0.3 * shSk;');
    sub('shCol *= 1.0 + (shRib - 0.5) * 0.22 * shRk * (1.0 - shSt);', 'shCol *= 1.0 + (shRib - 0.5) * 0.45 * shRk * (1.0 - shSt);');
    sub('shCol *= 1.0 + 0.05 * shSt - 0.5 * bsLine(shStile, 0.01, shPx);', 'shCol *= 1.0 + 0.2 * shSt - 0.6 * bsLine(shStile, 0.02, shPx);');
    sub('float shBr = shIn(0.05 - abs(shDd), shPx) * shIn2;', 'float shBr = shIn(0.07 - abs(shDd), shPx) * shIn2;');
    sub('shCol *= 1.0 - 0.3 * shIn2 * (1.0 - shBr); shCol *= 1.0 - 0.4 * bsLine(abs(shDd) - 0.055, 0.015, shPx) * shIn2;', 'shCol *= 1.0 - 0.35 * shIn2 * (1.0 - shBr) + 0.15 * shBr; shCol *= 1.0 - 0.5 * bsLine(abs(shDd) - 0.075, 0.02, shPx) * shIn2;');
    sub('float shSeam = bsLine(shBw * 0.5 - abs(shBf), 0.008, shPx)', 'float shSeam = bsLine(shBw * 0.5 - abs(shBf), 0.02, shPx)');
    sub('if (shK < 0.5 || shK > 3.5) shCol *= 1.0 - 0.45 * shSeam;', 'if (shK < 0.5 || shK > 3.5) shCol *= 1.0 - 0.6 * shSeam;');
    sub('shCol = mix(shCol, shC0, 0.3) * 0.88;', 'shCol = mix(shCol, shC0, 0.3) * 1.15;');
    sub('if (shSr > 0.86 && shMark < 0.5) shCol = shSr > 0.94 ? vec3(0.2, 0.1, 0.065) : vec3(0.31, 0.315, 0.31);',
      'if (shSr > 0.86 && shMark < 0.5) shCol = mix(shCol, shSr > 0.94 ? vec3(0.2, 0.1, 0.065) : vec3(0.31, 0.315, 0.31), shSk);');
    sub('float shSk = 1.0 - smoothstep(0.025, 0.07, shPx);', 'float shSk = 1.0 - smoothstep(0.025, 0.065, shPx);');
    sub('float shHg = shIn(shBox(shHq, vec2(0.05, 0.11), 0.015), shPx);', 'float shHg = shIn(shBox(shHq, vec2(0.05, 0.11), 0.015), shPx) * (1.0 - smoothstep(0.06, 0.14, shPx));');
    sub('smoothstep(0.62, 0.7, shWb.g', 'smoothstep(0.62 - shPx, 0.7 + shPx, shWb.g');
    sub('shCol = mix(shCol, vec3(shLum) * vec3(1.08, 1.02, 0.94) * 1.08, shFade * 0.3 * shPaint);', 'shCol = mix(shCol, vec3(shLum) * vec3(1.08, 1.02, 0.94) * 1.08, shFade * 0.25 * shPaint);');
    sub('float shHead = shH - shP.y - shA.y;', 'float shHead = shH - shP.y - agLift;');
    sub('shOcc *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.5, shHead));', 'shOcc *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.5, shHead));');
    return `
    vec2 agDx = dFdx(vObj.xy), agDy = dFdy(vObj.xy);
    if (uAgOn > 0.5 && uAgA.x > 0.5 && boxed && abs(vPart.w) < 0.001 && vBox.z > 3.0 && abs(vBox.w - 0.225) < 0.035 && vBox.x * vBox.x < 40.0) {
      vec4 agA = uAgA, agB = uAgB;
      float agZ = 8.0;
      vec2 dpx = agDx, dpy = agDy;
      vec3 V = normalize(transpose(mat3(viewMatrix)) * vViewPosition), L = uAgSun;
      ${rename(t)}
        // The black gate is gone; this steel is as light as it is on the ground.
        agCol *= 1.0 + clamp(agN.y, -0.6, 0.6) * 0.35;
        col = max(agCol, 0.0) * mix(uAgLit.x, uAgLit.x * 0.7, agGlassK);
        col /= 1.0 + max(max(col.r, max(col.g, col.b)) - 0.5, 0.0);
        agCol = col;
        rTilt = vec3(agN.x, agN.y, 0.0) * 0.8 * step(0.5, bN.z);
        rRough = clamp(agRo, 0.4, 0.9); rMetal = agMe * 0.4;
        rSheet = 1.6; rFilm = 0.6;
        agOcc = agOcc0; agSun = agSun0;
        agGlass = agGlassK;
        agLow = 1.0 - smoothstep(0.2, 1.6, agP.y);
        agDust *= agPaint * (0.6 + 0.6 * agAge);
        agHouseK = agK > 3.5 ? 1.0 : agMark;
      }
    }
    `.replace(/\bagOcc\b(?! = agOcc0)/g, 'agOcc0').replace(/\bagSun\b(?! = agSun0)/g, 'agSun0');
  }

  function* build() {
    const S = D.FPShutters;
    if (!S || !S.text || typeof S.text.pars !== 'string' || typeof S.text.body !== 'string') throw new Error('air gates: no gates');
    const p = pars(S.text.pars);
    yield;
    const b = body(S.text.body);
    if (/\b(uSh[A-Z]\w*|bs[A-Z]\w*|tGrain|gT|gB|nb|darkK|under|sampler2D)\b/.test(p + b)) throw new Error('air gates: unknown input');
    for (const [, n] of p.matchAll(/(?:float|vec[234]|void) (ag\w+)\(/g)) if (new RegExp('\\b' + n + '\\b(?!\\()').test(p + b)) throw new Error('air gates: ' + n);
    text = { p, b };
    stats.built++;
  }

  function splice(s) {
    let o = put(s, 'float bSand;', text.p + '\nfloat bSand;');
    const at = '// Run-off hanging from the top of each mass.';
    o = put(o, at, text.b + at);
    o = put(o, 'bRust *= 1.0 - wPaint * 0.6;', 'bRust *= 1.0 - wPaint * 0.6; if (agOn > 0.5) { bRust = agRust * 0.25; col = mix(agCol, col, 0.2 * (1.0 - agGlass)); }');
    o = put(o, 'col = mix(col, sandC, bSand);', `if (agOn > 0.5) {
        col = mix(agCol, col, 0.5);
        bSand = clamp(bSand * (0.15 + 0.35 * agLow) + agDust * 0.15, 0.0, 0.4) * (1.0 - agGlass * 0.7);
      }
      col = mix(col, sandC, bSand);`);
    o = put(o, 'diffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);', 'if (agOn > 0.5) bAO = mix(1.0, bAO, 0.5); bAO *= mix(1.0, agOcc, 1.0 - wFlat * 0.5);\ndiffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);');
    o = put(o, 'reflectedLight.indirectDiffuse *= bAO;', 'reflectedLight.indirectDiffuse *= bAO;\n      reflectedLight.directDiffuse *= mix(1.0, agSun, 0.8 * (1.0 - wFlat));');
    o = put(o, 'reflectedLight.directSpecular *= 1.0 - wFlat * 0.7;', `reflectedLight.directSpecular *= 1.0 - wFlat * 0.7;
      if (agOn > 0.5) {
        // Sky and light off the apron reach the gate under its housing.
        reflectedLight.indirectDiffuse *= uAgLit.y;
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.indirectDiffuse += directionalLights[0].color * RECIPROCAL_PI * vec3(1.0, 0.92, 0.82) * uAgLit.z * material.diffuseColor * bAO * wShade * (1.0 - 0.3 * (1.0 - agLow));
        #endif
      }`);
    if (o.includes('#include <dithering_fragment>')) o = put(o, '#include <dithering_fragment>', '#include <dithering_fragment>\n      if (uAgOn > 1.5 && agOn > 0.5) gl_FragColor.rgb = vec3(1.0, agHouseK, 0.0);');
    return o;
  }

  function fail(e) {
    stats.failed++;
    broken = true;
    U.uAgOn.value = 0;
    if (global.console) console.warn('air gates skipped', e);
  }
  function die(e) {
    dead = true; job = null; text = null; made = null;
    fail(e);
    try {
      for (const m of skins) m.needsUpdate = true;
      const dbg = D.FP && D.FP.debug && D.FP.debug();
      if (dbg && dbg.scene) dbg.scene.traverse((o) => {
        const m = o.material;
        if (m && m.customProgramCacheKey && m.customProgramCacheKey().startsWith(KEY + '-air')) m.needsUpdate = true;
      });
    } catch (e2) { /* the gates are off */ }
    skins = new Set();
  }

  /** One slice of the work ahead of takeoff. True once nothing is left to do. */
  function prepare(g) {
    if (dead) return true;
    return own(() => {
      try {
        if (g && D.FPShutters && D.FPShutters.know) D.FPShutters.know(g);
        if (text) return true;
        if (!job) job = build();
        stats.slices++;
        if (job.next().done) job = null;
        return !job;
      } catch (e) { die(e); return true; }
    });
  }

  /** Into the flight copy of the steel material. Anything that does not fit is left as it was. */
  function patch(sh, key, m) {
    if (key !== KEY || dead) return false;
    try {
      if (!text) { stats.late++; while (!prepare()); }
      if (!text) return false;
      const was = sh.fragmentShader;
      if (!made || made.was !== was) made = { was, now: splice(was) };
      Object.assign(sh.uniforms, U);
      if (m) skins.add(m);
      sh.fragmentShader = made.now;
      stats.patched++;
      return true;
    } catch (e) {
      for (const k in U) delete sh.uniforms[k];
      die(e);
      return false;
    }
  }

  // ---------- who wears what ----------
  const tank = () => D.FPShutters;
  const isFactory = (b) => !!b && (b.type === 'lightFactory' || b.type === 'heavyFactory');
  const live = () => flying && !off && !broken && !away && !!tank() && !tank().off;
  const show = () => { U.uAgOn.value = live() ? (mask ? 2 : 1) : 0; };

  /** The gate the tank view gives `b`. */
  function look(b) {
    const S = tank();
    if (!S || !isFactory(b)) return -1;
    if (game) S.know(game);
    return S.look(b);
  }

  function gate(b) {
    const S = tank(), k = S.look(b);
    let g = gates.get(b.id);
    if (g && g.owner === b.owner && g.k === k && g.type === b.type) return g;
    const G = S.text.gateOf(b), h = S.text.houseOf(b.owner);
    g = { id: b.id, owner: b.owner, type: b.type, k, a: { x: k + 1, y: 0, z: G.hw, w: G.h }, b: { x: h[0], y: h[1], z: h[2], w: S.text.seedOf(b) }, c: { x: 0, y: 0, z: 0, w: 0 }, site: false, door: null };
    gates.set(b.id, g);
    return g;
  }

  /** Ties the factory's gate to its body, its damage and its site. */
  function wear(b, v, g0) {
    if (dead || !isFactory(b) || !v || !v.obj || !tank() || !tank().text) return;
    try {
      if (g0 && !flying) enter(g0, world);
      if (!flying) return;
      const S = tank();
      S.know(game);
      const g = gate(b);
      g.site = b.buildProgress < 1 || !!v.airSite;
      g.c.y = g.site ? 0.4 : 0; g.c.z = g.site ? 3.5 : 0;
      bound.set(v.obj, g);
      if (v.worn && v.worn.W) bound.set(v.worn.W, g);
      if (v.airWreck && v.airWreck.W) bound.set(v.airWreck.W, g);
      if (v.worn && v.worn.gear) bound.set(v.worn.gear, null);
    } catch (e) { fail(e); }
  }

  function find(o) {
    const w = o.worn && bound.has(o.worn) ? bound.get(o.worn) : undefined;
    if (w === null) return null;
    for (let q = o.src || o; q && !q.isScene; q = q.parent) {
      if (q.name === 'mover' || q.name === 'turret' || q.name === 'air-machinery' || q.gear) return null;
      if (bound.has(q)) return bound.get(q);
    }
    return w || null;
  }

  /** Before a piece of steel is drawn. */
  function send(o, r, m) {
    const g = U.uAgOn.value > 0.5 && o ? find(o) : null;
    let a = NONE, b = NONE, c = NONE;
    if (g) {
      const l = lifts.get(o.src || o);
      a = l ? l.a : g.a; b = g.b; c = l ? l.c : g.c;
      if (l) { l.a.x = g.a.x; l.a.z = g.a.z; l.a.w = g.a.w; }
      stats.draws++;
    }
    U.uAgA.value = a; U.uAgB.value = b; U.uAgC.value = c;
    if (r && m && D.FPArmor && D.FPArmor.send) {
      D.FPArmor.send(r, m, 'uAgOn', U.uAgOn.value);
      D.FPArmor.send(r, m, 'uAgA', a);
      D.FPArmor.send(r, m, 'uAgB', b);
      D.FPArmor.send(r, m, 'uAgC', c);
      D.FPArmor.send(r, m, 'uAgLit', U.uAgLit.value);
    }
  }

  /** The pattern rides up with the door of js/fp/airrollout.js. `tilt` is that of a damaged gate. */
  function lift(G, tilt, shut) {
    if (!G || !G.door) return;
    try {
      if (shut || G.closed || !(G.lift > 0)) { lifts.delete(G.door); return; }
      let l = lifts.get(G.door);
      if (!l) lifts.set(G.door, (l = { a: { x: 0, y: 0, z: 0, w: 0 }, c: { x: 0, y: 0, z: 0, w: 0 } }));
      l.a.y = G.lift; l.c.x = tilt || 0; l.c.y = tilt ? 0.15 : 0;
      stats.lifts++;
    } catch (e) { fail(e); }
  }
  const lifted = (door) => { const l = door && lifts.get(door); return l ? l.a.y : 0; };

  function guard(m, key) {
    if (!m || key !== KEY) return m;
    const was = m.onBeforeRender;
    m.onBeforeRender = function (r, s, c, g, o, grp) {
      try {
        const dbg = D.FP && D.FP.debug && D.FP.debug(), out = !!(dbg && dbg.scene && s && s.isScene && s !== dbg.scene);
        if (out !== away) { away = out; show(); }
        if (dead && this !== m && !fallen.has(this)) { fallen.set(this, 1); this.needsUpdate = true; }
        send(o, r, this);
      } catch (e) { fail(e); }
      if (was) return was.call(this, r, s, c, g, o, grp);
    };
    return m;
  }

  function refused() {
    const dbg = D.FP && D.FP.debug && D.FP.debug(), r = dbg && dbg.renderer;
    if (!r || !r.info || !r.info.programs) return false;
    for (const p of r.info.programs) {
      if (!p.diagnostics || p.diagnostics.runnable !== false || !/surf-bsteel-air/.test(p.cacheKey) || p.cacheKey.includes(PLAIN)) continue;
      if (D.AirUsed && D.AirUsed.key() && !p.cacheKey.includes(D.AirUsed.key())) continue;
      if (D.AirSlabs && D.AirSlabs.key() && !p.cacheKey.includes(D.AirSlabs.key())) continue;
      return true;
    }
    return false;
  }

  function tend(g, views) {
    if (dead || broken) return;
    try {
      if (!flying) enter(g, world);
      if (g) game = g;
      if (skins.size && refused()) { stats.refused++; die(new Error('air gates: program refused')); return; }
      const s = world && world.U && world.U.uSun && world.U.uSun.value;
      if (s && Number.isFinite(s.x + s.y + s.z)) { U.uAgSun.value[0] = s.x; U.uAgSun.value[1] = s.y; U.uAgSun.value[2] = s.z; }
      away = false;
      show();
      if (game && views && game.buildings) {
        const list = game.buildings;
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          if (isFactory(b)) { const v = views.get(b.id); if (v) wear(b, v); }
        }
      }
      stats.frames++;
    } catch (e) { fail(e); }
  }
  function enter(g, W) {
    try {
      game = g || null; world = W || null; flying = true; away = false; ticks = 0;
      if (game && tank() && tank().know) tank().know(game);
      show();
      if (!dead && skins.size && refused()) { stats.refused++; die(new Error('air gates: program refused')); }
    } catch (e) { fail(e); }
  }
  function leave() {
    flying = false; away = false; mask = false; ticks = 0; broken = dead; world = null; game = null;
    gates = new Map(); bound = new WeakMap(); lifts = new WeakMap();
    U.uAgOn.value = 0; U.uAgA.value = NONE; U.uAgB.value = NONE; U.uAgC.value = NONE;
    job = null;
  }

  D.AirGates = {
    U, stats, prepare, patch, guard, enter, tend, wear, lift, lifted, leave, look, send, own, ownRandom,
    get off() { return off; },
    set off(v) { off = !!v; show(); },
    /** For measuring: shows the gates in red, and their house paint in yellow. */
    get mask() { return mask; },
    set mask(v) { mask = !!v; show(); },
    of: (b) => (b && gates.get(b.id)) || null,
    ready: () => !!text || dead,
    broken: () => broken,
    key: () => (dead ? PLAIN : ''),
    held: () => gates.size + (game ? 1 : 0) + (world ? 1 : 0) + (flying ? 1 : 0) + (job ? 1 : 0),
    fail,
  };
})(typeof window !== 'undefined' ? window : globalThis);
