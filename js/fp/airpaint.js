/* global Dune2 */
/**
 * Each tank's own hand-brushed camouflage seen from the ornithopter. It is the scheme and
 * pattern js/fp/fieldpaint.js gives that tank in the tank view, read from the same baked
 * texture. Each instance carries one number, the row of a small table that holds that
 * tank's values, so light and detailed hulls, dissolves, damaged hulls and wrecks agree.
 *
 * It is a branch of the batched armor shader behind one uniform that is zero outside
 * flight. D.AirPaint.off = true or ?airpaint=0 restores the old paint.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const W = 16, ROWS = 2048, NAME = 'aPaint';
  let seed = 250;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }
  const lum = (c) => 0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2];
  const lin = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
  const OLD = { usa: ['#5c5634', '#6c6040', '#46472e'], ger: ['#5d5f55', '#6a5440', '#4c5444'], uk: ['#6b5a3e', '#5a4c34', '#7a6a4a'] };
  // The old paint of flight was mixed without the tank view's extra contrast.
  const GAIN = {};
  for (const n in OLD) {
    const [b, a, c] = OLD[n].map((h) => lum(lin(h))), d = 0.49 * (a - b) + 0.17 * (c - b);
    GAIN[n] = (b + d) / (b + 1.2 * d);
  }
  GAIN.uk *= 1.05; // its schemes cover more of the hull with dark patches

  // x outline, y edge width, z and w where patches settle to their mean.
  const U = { apOn: { value: 0 }, apTex: { value: null }, apRows: { value: null }, apK: { value: new Float32Array([0.6, 0.75, 0.16, 0.5]) } };
  const stats = { spliced: 0, rows: 0, painted: 0, failed: 0, ahead: 0, error: '' };
  let THREE = null, table = null, on = false, off = false, broken = false, ready = false, renderer = null, tick = 0;
  let next = 1, cur = null, kinds = new WeakMap();
  const tanks = new Map(), mats = new Set(), meshes = new Set();
  const F = () => D.FPFieldPaint;

  function tables(three) {
    if (table) return;
    if (!three || !three.DataTexture || !three.DataArrayTexture) throw new Error('no array texture');
    THREE = three;
    own(() => {
      table = new Float32Array(W * 4 * ROWS);
      const t = new three.DataTexture(table, W, ROWS, three.RGBAFormat, three.FloatType);
      t.magFilter = t.minFilter = three.NearestFilter;
      t.generateMipmaps = false; t.needsUpdate = true;
      U.apRows.value = t;
      const s = new three.DataArrayTexture(new Uint8Array([128, 128, 128, 128]), 1, 1, 1);
      s.needsUpdate = true;
      U.apTex.value = s;
    });
  }

  /** One slice of the tank view's bake. True once the paint is ready. */
  function prepare(three, game, ms = 2, r) {
    if (broken || (off && !on)) return true;
    try {
      const fp = F();
      if (!fp || fp.broken) throw new Error('no field paint');
      tables(three);
      if (r) renderer = r;
      if (ready && U.apTex.value === fp.U.fpTex.value) return true;
      const t = fp.prepare(three, game, ms === Infinity ? ms : Math.min(ms, 2));
      if (t === false) return false;
      if (!t) throw new Error('field paint failed');
      U.apTex.value = t;
      ready = true;
      if (renderer && renderer.initTexture) { renderer.initTexture(t); renderer.initTexture(U.apRows.value); }
      stats.ahead++;
      sync();
    } catch (e) { drop(e); }
    return true;
  }

  // ---------- per tank ----------
  function kind(K) {
    if (K.airTank) K = K.airTank;
    let k = kinds.get(K);
    if (!k) {
      const off = K.parts.map((p) => { const c = p.path && p.path.length && K.tree ? K.tree.children[p.path[0]] : null; return c ? [c.position.x, c.position.y, c.position.z] : [0, 0, 0]; });
      const tur = K.parts.findIndex((p) => p.path && p.path.length && K.tree && K.tree.children[p.path[0]].name === 'turret');
      k = { off, tur, marks: null, spots: null, gen: 0, tried: -1, nation: K.info.nation || D.FPWW1.nationOf(K.owner) };
      kinds.set(K, k);
    }
    const want = K.near && K.near.marks ? K.near.marks : null;
    if (!k.spots || (want && want !== k.marks)) {
      let spots = want;
      if (!spots && k.tried !== tick) { k.tried = tick; spots = K.marks && (!K.marksAhead || K.marksAhead(0.5)) ? K.marks() : null; }
      if (spots) {
        k.marks = spots; k.gen++;
        const any = spots.some((s) => s.host);
        k.spots = k.off.map((o, i) => {
          const v = new Float32Array(20), host = i === 0 || !any || i !== k.tur ? 0 : 1;
          v.set([o[0], o[1], o[2], 1], 0);
          let n = 0;
          for (const s of spots) {
            if (n >= 4 || !s.m || (s.host || 0) !== host) continue;
            const e = s.m.elements, t = host ? k.off[k.tur] : [0, 0, 0];
            v.set([e[12] + t[0], e[13] + t[1], e[14] + t[2], Math.max(0.3, (s.w || 0.5) * 0.6)], 4 + n * 4);
            n++;
          }
          return v;
        });
      }
    }
    return k;
  }

  function claim(n) {
    if (next + n <= ROWS) { const r = next; next += n; return r; }
    // Full: take the rows of the tank longest out of sight.
    let old = null, key = null;
    for (const [k, t] of tanks) if (t.rows.length >= n && t.seen < tick - 2 && (!old || t.seen < old.seen)) { old = t; key = k; }
    if (!old) return 0;
    tanks.delete(key);
    old.gone = true;
    return old.rows[0];
  }

  function fill(T, k) {
    const fp = F(), v = T.look.v, share = fp.shares()[v[2] | 0];
    for (let i = 0; i < T.rows.length; i++) {
      const o = T.rows[i] * W * 4;
      table.fill(0, o, o + W * 4);
      table.set(v.subarray(0, 32), o);
      if (k.spots) table.set(k.spots[i], o + 32);
      else table.set([k.off[i][0], k.off[i][1], k.off[i][2], 1], o + 32);
      table.set([GAIN[k.nation] || 1, share ? share.line : 0.1, (v[2] | 0) === 3 ? 0.8 : 1, 0], o + 52);
    }
    T.gen = k.gen; T.K = k;
    U.apRows.value.needsUpdate = true;
  }

  /** The rows of one tank, one for each part. */
  function of(K, id) {
    const k = kind(K), key = k.nation + ':' + K.type + ':' + id;
    let T = tanks.get(key);
    if (T && T.rows.length < K.parts.length) { tanks.delete(key); T.gone = true; T = null; }
    if (!T) {
      const look = F().lookOf(k.nation, id);
      if (!look) return null;
      const r = claim(K.parts.length);
      if (!r) return null;
      T = { id, look, rows: K.parts.map((p, i) => r + i), gen: -1, K: null, seen: tick, gone: false };
      tanks.set(key, T);
      stats.rows = Math.max(stats.rows, next);
    }
    if (T.K !== k || T.gen !== k.gen) fill(T, k);
    T.seen = tick;
    return T;
  }

  /** Before the parts of a tank are added: they take its paint. */
  function use(v, C) {
    cur = null;
    if (v.u && v.u.id != null) C.apId = v.u.id;
    if (!ready || broken || !on || !C.K) return;
    try {
      const id = C.apId != null ? C.apId : C.airHulk ? C.airHulk.id : null;
      if (id == null) return;
      const k = kind(C.K);
      let T = C.ap;
      if (!T || T.gone || T.id !== id || T.K !== k || T.gen !== k.gen) T = C.ap = of(C.K, id);
      if (!T) return;
      T.seen = tick;
      cur = T.rows;
      stats.painted++;
    } catch (e) { drop(e); }
  }
  const row = (i) => (cur && i < cur.length ? cur[i] : 0);

  // ---------- batches ----------
  function attr(cap, size = 1) {
    return new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size).setUsage(THREE.DynamicDrawUsage);
  }
  /** Give a batch of live hulls the per-instance row. */
  function batch(B, geo, mat, cap) {
    if (broken || !mat || !mat.userData || !mat.userData.airPaint || !geo || !geo.setAttribute || !THREE) return B;
    try {
      if (mat.userData.airGather) return gear(B, geo, mat);
      let a = attr(Math.max(cap || 64, 256));
      geo.setAttribute(NAME, a);
      const add = B.add, end = B.end;
      B.ap = { i: 0 };
      note(mat);
      B.add = function (m4, col, dim, look) {
        const i = B.n, r = add.call(this, m4, col, dim, look);
        if (B.n > i) {
          if (i >= a.count) {
            const b = attr(Math.max(a.count * 2, i + 1));
            b.array.set(a.array);
            geo.dispose();
            geo.setAttribute(NAME, (a = b));
          }
          a.array[i] = row(B.ap.i);
        }
        return r;
      };
      B.end = function () {
        if (B.n && on) { a.clearUpdateRanges(); a.addUpdateRange(0, B.n); a.needsUpdate = true; }
        return end.call(this);
      };
    } catch (e) { drop(e); }
    return B;
  }
  /** Harvesters of js/fp/airgather.js have no attribute to spare: the row rides on the height of the heap. */
  function gear(B, geo, mat) {
    if (geo.attributes[NAME]) geo.deleteAttribute(NAME);
    note(mat);
    B.ap = { i: 0, gear: true };
    return B;
  }
  const pack = (B) => (B && B.ap && B.ap.gear ? 2 * row(B.ap.i) : 0);
  /** Both halves of a dissolve take the same row. */
  function fade(A, B, a, b, i) {
    const r = row(i);
    A.array[a] = r; B.array[b] = r;
  }
  /** The shader of those harvesters reads the row out of that pose. */
  function geared(sh) {
    const v = sh.vertexShader;
    if (!v || !v.includes('vPaint = ' + NAME + ';')) return;
    sh.vertexShader = v.replace('attribute float ' + NAME + '; ', '').replace('vPaint = ' + NAME + ';', 'vPaint = floor(look.w * 0.5);');
  }
  function note(m) {
    if (!m || meshes.has(m)) return;
    meshes.add(m);
    if (broken && stats.spliced) undo(m);
  }
  /** Number the parts of a kind, so each batch writes its own row. */
  function parts(list) {
    if (list) list.forEach((p, i) => { const b = p.batch || p; if (b && b.ap) b.ap.i = i; });
    return list;
  }
  const HULL = (names) => (broken || !F() || !THREE ? names : names.concat([NAME]));
  const keep = (v, C) => { if (v.u && v.u.id != null) C.apId = v.u.id; };

  // ---------- shading ----------
  function pars() {
    const fp = F(), src = fp.PARS, a = src.indexOf('float fpPlate'), b = src.indexOf('vec3 fpPaint');
    if (a < 0 || b < a) return null;
    const lay = src.slice(a, b).replace(/fpL\[3\]\.w/g, 'apL3.w').replace(/fpL\[1\]/g, 'apL1').replace(/fpL\[0\]/g, 'apL0')
      .replace(/fpPlate/g, 'apPlate').replace(/fpLay/g, 'apLay');
    if (/fp[A-Z]/.test(lay)) return null;
    return `
uniform float apOn; uniform vec4 apK; uniform mediump sampler2DArray apTex; uniform highp sampler2D apRows;
flat varying float vPaint;
vec4 apL0 = vec4(0.0), apL1 = vec4(0.0), apL3 = vec4(0.0);
vec3 apDx = vec3(0.0), apDy = vec3(0.0);
float apMean = -1.0;
vec4 apAt(int i, int r) { return texelFetch(apRows, ivec2(i, r), 0); }
${lay}
vec3 apPaint(vec3 col, vec3 p, vec2 uv, bool plate, float age, float bristle) {
  int r = int(vPaint + 0.5);
  apL0 = apAt(0, r); apL1 = apAt(1, r);
  vec4 l2 = apAt(2, r), l4 = apAt(4, r), l5 = apAt(5, r), l6 = apAt(6, r), l7 = apAt(7, r), l8 = apAt(8, r), lk = apAt(13, r);
  apL3 = apAt(3, r);
  vec3 q = p + l8.xyz;
  vec2 t = apLay(q) + apL0.xy;
  float px = length(abs(apDx) + abs(apDy));
  vec2 dx = apLay(apDx), dy = apLay(apDy);
  vec4 f = textureGrad(apTex, vec3(t, apL0.z), dx, dy);
  vec3 s = (f.rgb * 2.0 - 1.0) * 0.06 / apL0.w;
  float calm = 1.0 - smoothstep(0.008, 0.035, px);
  float br = calm > 0.0 ? textureGrad(apTex, vec3(t * 2.0 + 0.31, apL0.z), dx * 2.0, dy * 2.0).a - 0.5 : 0.0;
  float br2 = f.a - 0.5;
  s += (br * 0.035 + bristle * 0.05) * calm;
  // Edges as wide as a pixel, so they hold still in motion.
  float e = max(0.008, min(px * apK.y, 0.3));
  float s0 = -max(s.x, max(s.y, s.z));
  vec4 k = smoothstep(-e, e, vec4(s0, s));
  k /= max(k.x + k.y + k.z + k.w, 1e-3);
  vec3 c0 = l2.rgb;
  vec3 c = c0 * k.x + apL3.rgb * k.y + l4.rgb * k.z + l5.rgb * k.w;
  float edge = max(s0, max(s.x, max(s.y, s.z)));
  float tone = dot(k, vec4(0.0, 0.06, -0.04, 0.03));
  c *= 1.0 + (br * 0.32 * calm + br2 * 0.3) * l5.w + tone * br2 * 2.0;
  // Outlines are quieter from the air and go before they can shimmer. Their shade is spread over the hull.
  float line = apK.x * (1.0 - smoothstep(0.025, 0.08, px));
  float lw = 0.032 + br * 0.02, le = max(0.006, px * 0.8);
  float ln = (1.0 - smoothstep(lw - le, lw + le, edge)) * min(1.0, lw / le);
  ln *= apL1.w * line * clamp(0.95 + br2 * 0.4, 0.0, 1.0);
  float dark = apL1.w * lk.y * 0.7;
  c *= (1.0 - ln * 0.78) * (1.0 - dark) / (1.0 - dark * line);
  float far = smoothstep(apK.z * lk.z, apK.w * lk.z, px);
  c = mix(c, l7.rgb, far);
  float keep = 0.0;
  for (int i = 9; i < 13; i++) {
    vec4 n = apAt(i, r);
    if (n.w <= 0.0) continue;
    vec3 d = abs(q - n.xyz);
    float g = length(d * vec3(1.0, 1.5, 1.0)) + br2 * 0.12;
    keep = max(keep, 1.0 - smoothstep(n.w * 0.8, n.w + 0.2 + px, g));
  }
  float h = apPlate(uv);
  float rep = plate ? step(h, l2.w) * (1.0 - keep) * (1.0 - far) : 0.0;
  vec3 rc = (h < l2.w * 0.6 ? l6.rgb : c0 * 1.08) * (1.0 + br * 0.4 * calm + br2 * 0.3);
  c = mix(c, rc, rep * 0.92);
  c *= plate ? 1.0 + (fract(h * 7.31) - 0.5) * 0.1 * (1.0 - far) : 1.0;
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  c = mix(c, c * max(1.0, l4.w * 1.05 / max(l, 1e-3)), keep);
  c = mix(c, l7.rgb * 1.05, keep * 0.15);
  float g = lk.x * clamp(dot(col, vec3(0.3, 0.6, 0.1)) / max(l6.w, 1e-3), 0.75, 1.25);
  apMean = dot(l7.rgb, vec3(0.333)) * g;
  return c * g;
}
`;
  }
  const FROM = 'if (camoK > 0.0 && vS.w > 0.0) {';
  const TO = 'col *= 1.0 - ln * camoLine * ';
  const AT = 'float dusty = 1.0;';
  const BAND = 'float band = (1.0 - smoothstep(sideBand.y, sideBand.y + 0.1,';

  function splice(sh, geared) {
    const f = sh.fragmentShader, v = sh.vertexShader;
    if (!f || !v || !f.includes('#include <common>') || !v.includes('#include <common>') || !v.includes('#include <begin_vertex>') || !f.includes('float kh(') || !f.includes(AT)) return null;
    const a = f.indexOf(FROM), b = a < 0 ? -1 : f.indexOf(TO, a), end = b < 0 ? -1 : f.indexOf('}', b);
    const P = pars();
    if (end < 0 || !P) return null;
    let out = f.slice(0, a) + `if (apOn > 0.5 && vPaint > 0.5 && camoK > 0.0 && vS.w > 0.0) {
      col = apPaint(col, vP, uv, kind < 0.5 && vS.w < 2.5, 0.5, det.r);
    } else {` + f.slice(a, end + 1) + '}' + f.slice(end + 1);
    const kh = out.indexOf('float kh('), semi = out.indexOf('}', kh) + 1;
    out = out.slice(0, semi) + P + out.slice(semi);
    out = out.replace(AT, () => AT + ' if (apOn > 0.5) { apDx = dFdx(vP); apDy = dFdy(vP); }');
    // The recognition band stays even over the patches.
    if (out.includes(BAND)) out = out.replace(BAND, () => 'if (apMean >= 0.0) lumC = mix(lumC, apMean, 0.6);\n' + BAND);
    return {
      f: out,
      v: v.replace('#include <common>', () => `#include <common>\n${geared ? '' : 'attribute float ' + NAME + '; '}flat varying float vPaint;`)
        .replace('#include <begin_vertex>', () => `#include <begin_vertex>\nvPaint = ${geared ? 'floor(look.w * 0.5)' : NAME};`),
    };
  }
  function dress(sh, r, geared) {
    if (broken) return false;
    try {
      if (r && r.properties) renderer = r;
      const s = splice(sh, geared);
      if (!s) throw new Error('armor anchor missing');
      Object.assign(sh.uniforms, U);
      sh.fragmentShader = s.f; sh.vertexShader = s.v;
      stats.spliced++;
      return true;
    } catch (e) { drop(e); return false; }
  }

  let patched = false;
  function install() {
    const A = D.FPArmor;
    if (patched || !A || !A.material || !F()) return;
    const make0 = A.material;
    A.material = function (scheme) {
      const m = make0.apply(this, arguments);
      if (!broken && scheme && scheme.side && m && m.onBeforeCompile && m.userData) {
        const three = THREE || (D.CmdUnits && D.CmdUnits.kit && D.CmdUnits.kit.three());
        if (!three) return m;
        try { tables(three); } catch (e) { drop(e); return m; }
        const prev = m.onBeforeCompile, key = m.customProgramCacheKey;
        m.userData.airPaint = true;
        m.onBeforeCompile = function (sh, r) { prev.call(this, sh, r); dress(sh, r, false); };
        m.customProgramCacheKey = function () { return key.call(this) + (broken ? '-ap0' : ''); };
        mats.add(m);
      }
      return m;
    };
    patched = true;
  }
  /** The material of wrecks in js/fp/airfield.js. */
  function hulk(m) {
    if (broken || !F()) return m;
    const three = THREE || (D.CmdUnits && D.CmdUnits.kit && D.CmdUnits.kit.three());
    if (!three) return m;
    try { tables(three); } catch (e) { drop(e); return m; }
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = function (sh, r) { prev.call(this, sh, r); dress(sh, r, false); };
    m.userData.airPaint = true;
    mats.add(m);
    return m;
  }

  function sync() {
    const fp = F();
    U.apOn.value = on && ready && !off && !broken && fp && !fp.off && !fp.broken ? 1 : 0;
  }
  function drop(e) {
    if (!broken) { stats.failed++; stats.error = String((e && e.message) || e); console.warn('air paint skipped', stats.error); }
    broken = true; cur = null;
    sync();
    if (!stats.spliced) return;
    for (const m of new Set([...mats, ...meshes])) undo(m);
  }
  function undo(m) {
    try {
      const key = m.customProgramCacheKey;
      if (!String(key.call(m)).includes('-ap0')) m.customProgramCacheKey = function () { return key.call(this) + '-ap0'; };
      m.needsUpdate = true;
    } catch (err) { /* the uniform is off */ }
  }
  function watch() {
    const P = renderer && renderer.info && renderer.info.programs;
    if (!P || broken) return;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      if (p && p.diagnostics && p.diagnostics.runnable === false) {
        for (const m of new Set([...mats, ...meshes])) {
          const q = m && renderer.properties && renderer.properties.get(m);
          if (q && (q.currentProgram === p || (q.programs && [...q.programs.values()].includes(p)))) { drop(new Error('armor shader failed')); return; }
        }
      }
    }
  }

  try { if (global.location && /[?&]airpaint=0\b/.test(global.location.search || '')) off = true; } catch (e) { /* on */ }

  const api = {
    U, stats, NAME, GAIN, prepare, use, row, of, batch, parts, hulk, splice, dress, drop, HULL, install, pack, geared, fade, keep, note,
    done() { cur = null; },
    /** On only while the flight view draws. */
    set(v) {
      on = !!v;
      if (on && !broken) {
        if (!ready && !off) prepare(THREE || (D.CmdUnits && D.CmdUnits.kit && D.CmdUnits.kit.three()), D.Loop && D.Loop.game, Infinity);
        else if (F() && F().U.fpTex.value) U.apTex.value = F().U.fpTex.value;
      }
      if (!on) cur = null;
      sync();
    },
    enter(three, r) { if (r) renderer = r; if (!THREE && three) THREE = three; },
    end() {
      cur = null;
      if (!on) return;
      tick++;
      sync();
      if (tick % 20 === 3) watch();
    },
    leave() {
      on = false; cur = null;
      sync();
      for (const t of tanks.values()) t.gone = true;
      tanks.clear(); kinds = new WeakMap();
      next = 1;
      if (table) { table.fill(0); U.apRows.value.needsUpdate = true; }
    },
    /** The values the shader reads for one row. */
    read: (r) => (table && r > 0 ? table.slice(r * W * 4, r * W * 4 + 52) : null),
    get ready() { return ready; },
    get off() { return off; },
    set off(v) { off = !!v; if (!off && on && !ready && !broken) api.set(true); else sync(); },
    get broken() { return broken; },
  };
  install();
  D.AirPaint = api;
})(typeof window !== 'undefined' ? window : globalThis);
