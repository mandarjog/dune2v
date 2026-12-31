/* global Dune2 */
/**
 * Soft hand-overs of detail in the tank view, beside the one js/fp/detail.js gives living tanks.
 *
 * Wrecks used to grow their holes and thrown plates in one frame at 75 m, buildings their
 * ladders and rails at 90 m or as the gun sight lent them, and squads their shadows at 50 m
 * or through the sight. Here each of those dissolves over a moment. What is shown before and
 * after is unchanged. Everything is lent for the length of one ground-view frame and handed
 * back afterwards. `D.FPHandover.off = true` or ?handover=0 restores the outright swaps.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const FADE = 0.4; // seconds one hand-over takes
  const OUT = 78, IN = 70; // meters, as for living tanks
  const MOST = 2; // the most the sight stretches those distances
  const EXTRA = 3; // wrecks beyond OUT that keep their near model through the sight
  const WRECKS = 3, FITS = 8, MEN = 24; // dissolving at once; others wait their turn
  const STALE = 0.5; // seconds out of the picture after which a thing just takes its model

  const CELL = `
float handCell(vec2 p) {
  uvec2 q = uvec2(p);
  uint h = q.x * 1664525u + q.y * 1013904223u;
  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;
  return (float(h & 65535u) + 0.5) / 65536.0;
}`;
  const PARS = '\nuniform vec2 uHand;' + CELL;
  // Last, so that the screen derivatives the finish relies on stay whole.
  const BODY = '\n{ if ((handCell(gl_FragCoord.xy) < uHand.x) != (uHand.y > 0.5)) discard; }';
  // So side 0 keeps the share 1 - k and side 1 keeps k. Shadows take the side their model takes.

  let seed = 235;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** three.js draws on Math.random for its ids; keep those draws apart. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }

  const hand = { value: null };
  let THREE = null, fwd = null, clock = 0, on = false, buildings = null, remains = null, frame = 0;
  let twins = new WeakMap(), wrecks = new WeakMap(), fits = new WeakMap(), squads = new WeakMap(), alive = new WeakMap();
  const kept = new Map(); // one twin of each kind kept for good, so its program outlives the others
  const list = [], extra = [], undo = [], lesser = [], hidden = [], blobs = [];
  const tails = new WeakMap();
  let depth = null, depthSkin = null, blob = null, blobSrc = null, normal = null, aoSoft = false, aoPass = false;

  let off = false;
  try { off = new URLSearchParams(global.location.search).get('handover') === '0'; } catch (e) { off = false; }

  function drop(e) {
    api.failed = true;
    api.stats.errors++;
    api.stats.error = String((e && e.message) || e);
    try { restore(); } catch (e2) { /* nothing left to put back */ }
    try { if (hand.value) hand.value.set(0, 0); } catch (e2) { /* as above */ }
    try { reset(); } catch (e2) { /* as above */ }
  }

  function reset() {
    wrecks = new WeakMap(); fits = new WeakMap(); squads = new WeakMap(); alive = new WeakMap();
    api.stats.wrecks = api.stats.fits = api.stats.men = api.stats.extra = 0;
  }

  const kindOf = (m) => (m && m.isMeshStandardMaterial && !m.transparent && !m.isMeshPhysicalMaterial ? m.customProgramCacheKey() + '|' + (m.map ? 1 : 0) + (m.normalMap ? 1 : 0) + (m.vertexColors ? 1 : 0) + (m.side === 2 ? 1 : 0) : null);

  function patch(sh, body, anchor, top = '#include <common>') {
    if (!sh.fragmentShader.includes(top) || !sh.fragmentShader.includes(anchor)) throw new Error('hand-over anchor missing');
    sh.uniforms.uHand = hand;
    sh.fragmentShader = sh.fragmentShader.replace(top, () => top + PARS).replace(anchor, () => anchor + body);
  }

  const sources = new WeakMap();
  const once = () => !!D.FPTankEase && D.FPTankEase.on();
  function twinOf(src) {
    // A twin lent for this frame is already one: a twin of it would not compile.
    if (once() && sources.has(src)) src = sources.get(src);
    const was = twins.get(src);
    if (was && was.handVersion === src.version) return was;
    return own(() => {
      if (!hand.value) hand.value = new THREE.Vector2(0, 0);
      const ud = src.userData;
      let t;
      src.userData = {};
      try { t = src.clone(); } finally { src.userData = ud; }
      t.userData = ud;
      if (src.defines) t.defines = Object.assign({}, src.defines);
      t.handVersion = src.version;
      t.onBeforeCompile = (sh, r) => {
        src.onBeforeCompile.call(src, sh, r);
        try { patch(sh, BODY, '#include <dithering_fragment>'); } catch (e) { drop(e); }
      };
      const key = kindOf(src) + '-hand', prog = src.customProgramCacheKey() + '-hand';
      t.customProgramCacheKey = () => prog;
      t.onBeforeRender = function (r, s, c, g, o, grp) {
        try {
          src.onBeforeRender.call(t, r, s, c, g, o, grp);
          const L = o.hand;
          if (L) hand.value.set(L.S.k, L.far); else hand.value.set(0, 0);
          D.FPArmor.send(r, t, 'uHand', hand.value);
        } catch (e) { drop(e); }
      };
      t.handKey = key;
      const free = () => { src.removeEventListener('dispose', free); if (twins.get(src) === t) twins.delete(src); if (kept.get(key) !== t) t.dispose(); };
      src.addEventListener('dispose', free);
      twins.set(src, t);
      sources.set(t, src);
      if (!kept.has(key)) kept.set(key, t);
      if (was && kept.get(key) !== was) was.dispose();
      return t;
    });
  }

  function linked(r, m) {
    const p = m && r.properties && r.properties.get(m).currentProgram;
    if (!p || !p.program || (p.isReady && !p.isReady())) return false;
    if (p.diagnostics && p.diagnostics.runnable === false) throw new Error('hand-over shader failed');
    return true;
  }
  const ready = (r, kind) => !!kind && (api.always || linked(r, kept.get(kind + '-hand')));

  // ---------- shadows ----------
  /** three.js calls this on the caster itself. */
  function beforeShade(r, o, cam, shadeCam, g, m, grp) {
    try {
      if (this.handWas) this.handWas.call(this, r, o, cam, shadeCam, g, m, grp);
      if (m !== this.customDepthMaterial) return;
      m.map = null; m.alphaMap = null; // opaque casters: one program serves them all
      hand.value.set(this.handShade ? this.handShade.k : 1, this.handShade && this.handShade.far ? 1 : 0);
      D.FPArmor.send(r, m, 'uHand', hand.value);
    } catch (e) { drop(e); }
  }
  const canShade = (m) => m.customDepthMaterial === undefined && !m.isInstancedMesh && m.material && m.material.isMaterial && !(m.material.alphaTest > 0) && !m.material.displacementMap;
  function lendShade(m, S) {
    const was = m.onBeforeShadow, own2 = Object.prototype.hasOwnProperty.call(m, 'onBeforeShadow');
    undo.push(() => { m.customDepthMaterial = undefined; m.handShade = null; m.handWas = null; if (own2) m.onBeforeShadow = was; else delete m.onBeforeShadow; });
    m.customDepthMaterial = depthOf(!!m.isSkinnedMesh);
    m.handShade = S; m.handWas = was; m.onBeforeShadow = beforeShade;
  }
  function depthOf(skin) {
    if (skin ? depthSkin : depth) return skin ? depthSkin : depth;
    const m = own(() => {
      if (!hand.value) hand.value = new THREE.Vector2(0, 0);
      const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      d.onBeforeCompile = (sh) => {
        try { patch(sh, BODY, '#include <clipping_planes_fragment>'); } catch (e) { drop(e); }
      };
      d.customProgramCacheKey = () => 'hand-depth';
      d.side = THREE.BackSide;
      d.fog = false;
      return d;
    });
    if (skin) depthSkin = m; else depth = m;
    return m;
  }
  /** The same scatter for the normals the occlusion pass reads. */
  function normalOf() {
    if (normal) return normal;
    normal = own(() => {
      if (!hand.value) hand.value = new THREE.Vector2(0, 0);
      const m = new THREE.MeshNormalMaterial({ blending: THREE.NoBlending });
      m.onBeforeCompile = (sh) => {
        try { patch(sh, BODY, '#include <normal_fragment_maps>', '#include <packing>'); } catch (e) { drop(e); }
      };
      m.customProgramCacheKey = () => 'hand-normal';
      m.onBeforeRender = (r, s, c, g, o) => {
        try {
          const L = o.hand;
          if (L) hand.value.set(L.S.k, L.far); else hand.value.set(0, 0);
          D.FPArmor.send(r, m, 'uHand', hand.value);
        } catch (e) { drop(e); }
      };
      return m;
    });
    return normal;
  }
  const shadeReady = (r) => api.always || (linked(r, depth) && linked(r, depthSkin));

  function blobOf(src) {
    if (blob && blobSrc === src) return blob;
    blobSrc = src;
    blob = own(() => {
      const m = src.clone();
      m.visible = true;
      m.onBeforeCompile = src.onBeforeCompile;
      m.customProgramCacheKey = src.customProgramCacheKey;
      m.onBeforeRender = (r, s, c, g, o) => {
        try {
          const v = o.handShade;
          m.opacity = src.opacity * (v ? v.b : 1);
          D.FPArmor.send(r, m, 'opacity', m.opacity);
        } catch (e) { drop(e); }
      };
      return m;
    });
    return blob;
  }

  // ---------- helpers ----------
  const toward = (k, want, step) => (Math.abs(want - k) <= step * 1.01 ? want : k + (want > k ? step : -step));
  const choose = (far, e) => (far ? e > IN : e > OUT);
  const stretch = (zoom) => Math.max(1, Math.min(MOST, zoom || 1));
  const rank = (S) => S.rank * (S.x ? 0.8 : 1);
  const byRank = (a, b) => rank(a) - rank(b);

  // ---------- wrecks ----------
  function wreckOf(obj) {
    let S = wrecks.get(obj);
    if (S !== undefined) return S;
    const lods = [];
    obj.traverse((o) => { if (o.isLOD && o.levels.length === 2 && o.levels[0].object.isMesh && o.levels[1].object.isMesh) lods.push(o); });
    S = lods.length ? { obj, lods, far: false, k: 0, seen: -1, d: 0, e: 0, rank: 0, x: false, hooks: [] } : null;
    if (S) for (const o of lods) for (let i = 0; i < 2; i++) S.hooks.push({ S, o, mesh: o.levels[i].object, far: i });
    if (S) { S.nearShade = { k: 0, far: 0 }; S.farShade = { k: 0, far: 1 }; }
    if (S) {
      const a = alive.get(obj);
      if (a && clock - a.seen <= STALE) { S.seen = a.seen; S.far = a.far; S.k = a.far ? 1 : 0; }
    }
    wrecks.set(obj, S);
    return S;
  }

  function noteAlive(units) {
    for (const v of units.values()) {
      const obj = v.obj;
      if (!obj || !obj.visible || !v.parts || !v.parts.mounts || obj.charred) continue;
      const l = obj.children[0];
      if (!l || !l.isLOD || l.levels.length !== 2) continue;
      let a = alive.get(obj);
      if (!a) alive.set(obj, (a = { seen: 0, far: false }));
      a.seen = clock;
      a.far = !l.levels[0].object.visible || (l.levels[1].object.visible && l.levels[0].object.lodFade && l.levels[0].object.lodFade.S.far);
    }
  }

  function lendWreck(S) {
    const mid = S.k > 0 && S.k < 1;
    for (let i = 0; i < S.hooks.length; i++) {
      const H = S.hooks[i], m = H.mesh, mat = m.material, cast = m.castShadow, o = H.o;
      const vis = m.visible, auto = o.autoUpdate, level = o._currentLevel;
      undo.push(() => {
        m.material = mat; m.castShadow = cast; m.hand = null;
        if (api.failed) { m.visible = vis; o.autoUpdate = auto; o._currentLevel = level; return; }
        m.visible = H.far === (S.k < 0.5 ? 0 : 1);
        o.autoUpdate = true; o._currentLevel = S.k < 0.5 ? 0 : 1;
      });
      o.autoUpdate = false;
      if (!mid) { m.visible = H.far === S.k; continue; }
      m.visible = true;
      m.material = twinOf(mat);
      m.hand = H;
      if (cast && S.soft && canShade(m)) { S.nearShade.k = S.farShade.k = S.k; lendShade(m, H.far ? S.farShade : S.nearShade); }
      else if ((S.k < 0.5) === !!H.far) m.castShadow = false;
      if (!aoSoft && (S.k < 0.5) === !!H.far) lesser.push(m);
    }
  }

  function stepWrecks(r, c, fx, fz, half, zoom, step) {
    if (!remains) return;
    const z = stretch(zoom);
    list.length = extra.length = 0;
    for (let i = 0; i < remains.length; i++) {
      const w = remains[i], v = w.v, obj = v && v.obj;
      if (w.man || !obj || !obj.visible || !v.parts || !v.parts.mounts || !obj.charred) continue;
      const S = wreckOf(obj);
      if (!S) continue;
      const dx = obj.position.x - c.x, dz = obj.position.z - c.z;
      S.d = Math.hypot(dx, obj.position.y - c.y, dz);
      if (clock - S.seen > STALE) S.x = false;
      S.e = S.d;
      if (z > 1 && S.d > IN && S.d / z < OUT) {
        const along = (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1);
        const room = half + Math.atan(6 / Math.max(S.d, 1)) + (S.x ? 0.1 : 0.03);
        if (along > Math.cos(Math.min(Math.PI, room))) {
          S.e = S.d / z; S.rank = S.d * (0.5 + Math.acos(Math.min(1, along)) / half);
          extra.push(S);
        }
      }
      list.push(S);
    }
    if (extra.length > EXTRA) {
      extra.sort(byRank);
      for (let i = EXTRA; i < extra.length; i++) extra[i].e = extra[i].d;
      extra.length = EXTRA;
    }
    const soft = api.always || linked(r, depth);
    let fading = 0;
    for (const S of list) if (S.k > 0 && S.k < 1) fading++;
    for (const S of list) {
      const fresh = clock - S.seen > STALE;
      let ok = true;
      for (let i = 0; ok && i < S.hooks.length; i++) ok = ready(r, kindOf(S.hooks[i].mesh.material));
      if (!ok) { S.seen = -1; continue; }
      S.seen = clock;
      S.x = S.e < S.d;
      S.far = fresh ? S.e > (IN + OUT) / 2 : choose(S.far, S.e);
      const want = S.far ? 1 : 0;
      if (fresh) { S.k = want; } else if (S.k !== want) {
        const mid = S.k > 0 && S.k < 1;
        if (mid || fading < WRECKS) {
          S.k = toward(S.k, want, step);
          if (!mid) fading++;
        }
      }
      S.soft = soft;
      lendWreck(S);
    }
    api.stats.wrecks = fading; api.stats.extra = extra.length;
    list.length = extra.length = 0;
  }

  // ---------- fittings ----------
  function tailOf(g) {
    const far = g.userData.far;
    if (!far || far.attributes.position !== g.attributes.position || g.index || g.groups.length || g.drawRange.start !== 0 || far.drawRange.start !== 0 || g.drawRange.count < g.attributes.position.count) return null;
    let t = tails.get(g);
    if (!t) t = own(() => {
      const n = new THREE.BufferGeometry();
      for (const k in g.attributes) n.setAttribute(k, g.attributes[k]);
      n.boundingSphere = g.boundingSphere; n.boundingBox = g.boundingBox;
      n.userData = g.userData;
      tails.set(g, n);
      return n;
    });
    t.setDrawRange(far.drawRange.count, Math.max(0, g.attributes.position.count - far.drawRange.count));
    return t;
  }

  function siblingOf(o, S) {
    let s = S.sib.get(o);
    if (!s) {
      s = own(() => new THREE.Mesh(o.geometry, o.material));
      s.name = 'handover';
      s.matrixAutoUpdate = false;
      s.raycast = () => {};
      S.sib.set(o, s);
    }
    if (o.matrixAutoUpdate) o.updateMatrix();
    s.matrix.copy(o.matrix);
    s.matrixWorldNeedsUpdate = true;
    s.receiveShadow = o.receiveShadow;
    s.frustumCulled = o.frustumCulled;
    s.renderOrder = o.renderOrder;
    s.layers.mask = o.layers.mask;
    s.userData = o.userData;
    s.worn = o.worn;
    s.onBeforeRender = o.onBeforeRender;
    s.visible = o.visible;
    return s;
  }

  function lendFit(S, sw, shade) {
    for (let i = 0; i < sw.length; i++) {
      const o = sw[i][0], g = sw[i][2], far = g && g.userData.far;
      if (!far || (o.geometry !== g && o.geometry !== far) || !o.parent || !o.visible || !ready(S.r, kindOf(o.material))) continue;
      const geo = o.geometry, mat = o.material, cast = o.castShadow;
      const s = siblingOf(o, S), tail = tailOf(g), twin = twinOf(mat);
      undo.push(() => {
        o.geometry = geo; o.material = mat; o.castShadow = cast; o.hand = null;
        if (s.parent) s.parent.remove(s);
        s.hand = null;
      });
      s.material = twin;
      if (tail) {
        o.geometry = far;
        s.geometry = tail;
        s.hand = S.near;
        const soft = shade && cast && canShade(s);
        s.castShadow = cast && (soft || S.k < 0.5);
        if (soft) lendShade(s, S.shade);
        if (!aoSoft && S.k >= 0.5) lesser.push(s);
      } else {
        o.geometry = g; o.material = twin; o.hand = S.near;
        s.geometry = far; s.hand = S.farH;
        if (shade && cast && canShade(o) && canShade(s)) {
          o.castShadow = s.castShadow = true;
          lendShade(o, S.nearShade); lendShade(s, S.farShade);
        } else {
          o.castShadow = cast && S.k < 0.5;
          s.castShadow = cast && S.k >= 0.5;
        }
        if (!aoSoft) lesser.push(S.k < 0.5 ? s : o);
      }
      o.parent.add(s);
      s.updateMatrixWorld(true);
    }
  }

  function stepFits(r, c, fx, fz, half, step) {
    if (!buildings) return;
    let fading = 0;
    for (const v of buildings.values()) { const S = fits.get(v); if (S && S.k > 0 && S.k < 1) fading++; }
    const shade = api.always || linked(r, depth);
    for (const v of buildings.values()) {
      const dr = v.dress;
      if (!dr || !dr.on || !v.obj.visible || v.obj.parent !== dr.home || v.site) { fits.delete(v); continue; }
      const sw = dr.swap;
      let want = -1, ok = false;
      for (let i = 0; i < sw.length; i++) {
        const o = sw[i][0], g = sw[i][2], far = g && g.userData.far;
        if (!far || (o.geometry !== g && o.geometry !== far)) continue;
        want = o.geometry === far ? 1 : 0;
        if (!ok) ok = ready(r, kindOf(o.material));
      }
      if (!ok || want < 0) { fits.delete(v); continue; }
      let S = fits.get(v);
      if (!S) {
        S = { k: want, seen: clock, sib: new WeakMap(), near: null, farH: null, shade: { k: 0, far: 0 } };
        S.nearShade = { k: 0, far: 0 }; S.farShade = { k: 0, far: 1 };
        S.near = { S, far: 0 }; S.farH = { S, far: 1 };
        fits.set(v, S);
        continue;
      }
      const p = v.obj.position, dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz) || 1;
      const room = half + Math.atan(((v.info && v.info.radius) || 12) * 1.5 / d);
      const seen = (dx * fx + dz * fz) / d > Math.cos(Math.min(Math.PI, room));
      const fresh = clock - S.seen > STALE || !seen;
      S.seen = clock;
      if (fresh) { S.k = want; continue; }
      if (S.k === want) continue;
      const mid = S.k > 0 && S.k < 1;
      if (mid || fading < FITS) { S.k = toward(S.k, want, step); if (!mid) fading++; }
      if (S.k === want) continue;
      if (S.k === 0 || S.k === 1) {
        for (let i = 0; i < sw.length; i++) {
          const o = sw[i][0], g = sw[i][2], far = g && g.userData.far;
          if (!far || (o.geometry !== g && o.geometry !== far) || !ready(r, kindOf(o.material))) continue;
          const geo = o.geometry;
          undo.push(() => { o.geometry = geo; });
          o.geometry = S.k ? far : g;
        }
        continue;
      }
      S.shade.k = S.nearShade.k = S.farShade.k = S.k; S.r = r;
      lendFit(S, sw, shade);
    }
    api.stats.fits = fading;
  }

  // ---------- squad shadows ----------
  function castersOf(S, v) {
    if (S.n !== v.obj.children.length) {
      S.n = v.obj.children.length; S.list = []; S.casts = new Set();
      v.obj.traverse((o) => { if (o.isMesh && o !== v.ring && o !== v.parts.contact && o.name !== 'soldierShade') S.list.push(o); });
    }
    return S.list;
  }

  function stepSquad(v, step) {
    const ss = v.parts && v.parts.soldiers;
    if (!ss || !ss.length) return;
    if (!v.obj.visible) return;
    let S = squads.get(v);
    if (!S) squads.set(v, (S = { k: 0, b: 0, seen: -1, n: -1, list: null, frame: 0, feet: new Set(), far: 1 }));
    const L = castersOf(S, v);
    if (!L.length) return;
    let want = 0;
    for (let i = 0; i < L.length; i++) if (L[i].castShadow) want = 1;
    if (want) { S.casts.clear(); for (let i = 0; i < L.length; i++) if (L[i].castShadow) S.casts.add(L[i]); }
    let foot = 0;
    for (let i = 0; i < ss.length; i++) if (ss[i].shade && ss[i].shade.visible) { foot = 1; break; }
    if (foot) { S.feet.clear(); for (let i = 0; i < ss.length; i++) if (ss[i].shade && ss[i].shade.visible) S.feet.add(ss[i].shade); }
    const fresh = clock - S.seen > STALE;
    S.seen = clock; S.frame = frame;
    if (fresh) { S.k = want; S.b = foot; return; }
    if (S.k === want && S.b === foot) return;
    const mid = (S.k > 0 && S.k < 1) || (S.b > 0 && S.b < 1);
    if (mid || menFading < MEN) { S.k = toward(S.k, want, step); S.b = toward(S.b, foot, step); menFading++; }
    if (S.k !== want) for (let i = 0; i < L.length; i++) {
      const m = L[i];
      if (!S.casts.has(m) || !canShade(m)) continue;
      const cast = m.castShadow;
      undo.push(() => { m.castShadow = cast; });
      m.castShadow = S.k > 0;
      lendShade(m, S);
    }
    if (S.b !== foot) for (let i = 0; i < ss.length; i++) {
      const b = ss[i].shade;
      if (!b || !ss[i].holder.visible || !S.feet.has(b)) continue;
      const vis = b.visible, mat = b.material;
      undo.push(() => { b.visible = vis; b.material = mat; b.handShade = null; });
      b.material = blobOf(mat);
      blob.color.copy(mat.color);
      b.visible = S.b > 0;
      b.handShade = S;
      blobs.push(b);
    }
  }
  let menFading = 0;

  function stepMen(r, units, step) {
    if (!shadeReady(r)) return;
    menFading = 0;
    for (const v of units.values()) if (v.info && v.info.infantry) stepSquad(v, step);
    if (remains) for (let i = 0; i < remains.length; i++) if (remains[i].man) stepSquad(remains[i].v, step);
    api.stats.men = menFading;
  }

  function restore() {
    on = false;
    let err = null;
    for (let i = 0; i < hidden.length; i++) hidden[i].visible = true;
    for (let i = undo.length - 1; i >= 0; i--) { try { undo[i](); } catch (e) { err = e; } }
    undo.length = lesser.length = hidden.length = blobs.length = list.length = extra.length = 0;
    if (err) throw err;
  }

  const api = {
    FADE, OUT, IN, MOST, EXTRA, WRECKS, FITS, MEN, choose, stretch,
    off, failed: false, always: false,
    stats: { wrecks: 0, fits: 0, men: 0, extra: 0, frames: 0, errors: 0, error: '', warmed: 0 },
    drop,
    get active() { return on; },
    /** Whether the shaders linked ahead are there. */
    ready(r) { const out = {}; for (const [k, t] of kept) out[k] = linked(r, t); out.depth = linked(r, depth); out.depthSkin = linked(r, depthSkin); out.normal = linked(r, normal); return out; },
    get lent() { return undo.length; },

    /** Stand-ins that get the dissolving shaders ready ahead of need. */
    warm(three, obj, hulk) {
      if (api.off || api.failed) return [];
      try {
        THREE = three;
        const out = [];
        const lod = obj && obj.children && obj.children[0], hull = lod && lod.isLOD && lod.levels[0] && lod.levels[0].object;
        if (hull && hull.isMesh && hulk && kindOf(hulk)) out.push(standIn(hull, hulk));
        if (hull && hull.isMesh) {
          const d = depthOf(false);
          d.needsUpdate = true;
          out.push(own(() => new THREE.Mesh(hull.geometry, d)));
        }
        if (hull && hull.isMesh) {
          const n = normalOf();
          n.needsUpdate = true;
          out.push(own(() => new THREE.Mesh(hull.geometry, n)));
        }
        for (const o of out) o.handWarm = true;
        api.stats.warmed += out.length;
        return out;
      } catch (e) { drop(e); return []; }
    },
    sourceOf(m) { return (once() && sources.get(m)) || m; },
    warmFit(three, o, done) {
      if (api.off || api.failed) return null;
      try {
        THREE = three;
        let m = o.material;
        if (once() && m) {
          if (sources.has(m)) m = sources.get(m);
          else if (m.handKey || (m.customProgramCacheKey && /-hand$/.test(m.customProgramCacheKey()))) return null;
        }
        const kind = kindOf(m);
        if (!kind || !m.userData || !m.userData.worn || !o.geometry || !o.geometry.attributes.position) return null;
        if (!done || done.has(kind)) return null;
        done.add(kind);
        api.stats.warmed++;
        return standIn(o, m);
      } catch (e) { drop(e); return null; }
    },
    warmMen(three, rig) {
      if (api.off || api.failed) return null;
      try {
        THREE = three;
        let body = null;
        rig.traverse((o) => { if (!body && o.isSkinnedMesh) body = o; });
        if (!body) return null;
        api.stats.warmed++;
        return own(() => {
          const s = body.clone(false);
          s.material = depthOf(true);
          s.material.needsUpdate = true;
          s.castShadow = s.receiveShadow = false;
          s.handWarm = true;
          return s;
        });
      } catch (e) { drop(e); return null; }
    },
    /** What the sight was handed this frame. */
    note(b, r) { buildings = b; remains = r; },

    begin(three, renderer, camera, units, zoom, dt) {
      try {
        if (on || undo.length) restore();
        if (api.off || api.failed) { if (api.stats.frames) { api.stats.frames = 0; reset(); } return; }
        THREE = three;
        if (!fwd) fwd = own(() => new THREE.Vector3());
        dt = Math.max(0, Math.min(dt || 0, 0.1));
        clock += dt; frame++;
        camera.getWorldDirection(fwd);
        const fl = Math.hypot(fwd.x, fwd.z) || 1, fx = fwd.x / fl, fz = fwd.z / fl;
        const half = Math.atan(1 / camera.projectionMatrix.elements[0]), step = dt / FADE;
        on = true;
        api.stats.frames++;
        aoSoft = !!aoPass && (api.always || linked(renderer, normal));
        noteAlive(units);
        stepWrecks(renderer, camera.position, fx, fz, half, zoom, step);
        stepFits(renderer, camera.position, fx, fz, half, step);
        stepMen(renderer, units, step);
      } catch (e) { drop(e); }
    },
    end() {
      try { if (on || undo.length) restore(); } catch (e) { drop(e); }
      buildings = remains = null;
    },
    occlusion(pass) {
      if (pass.renderOverride) {
        const draw = pass.renderOverride;
        pass.renderOverride = function (r, m, t, c, a) {
          if (!on || !aoSoft || !undo.length) return draw.call(this, r, m, t, c, a);
          const stock = r.renderBufferDirect;
          r.renderBufferDirect = function (cam, sc, g, mat, o, grp) {
            if (mat === m && o.hand) {
              try {
                normal.side = m.side;
                const L = o.hand;
                hand.value.set(L.S.k, L.far);
                D.FPArmor.send(r, normal, 'uHand', hand.value);
                mat = normal;
              } catch (e) { drop(e); }
            }
            return stock.call(this, cam, sc, g, mat, o, grp);
          };
          try { return draw.call(this, r, m, t, c, a); } finally { r.renderBufferDirect = stock; }
        };
        aoPass = true;
      }
      const hide = pass.overrideVisibility, show = pass.restoreVisibility;
      pass.overrideVisibility = function () {
        hide.call(this);
        if (!on) return;
        try {
          for (let i = 0; i < lesser.length; i++) if (lesser[i].visible) { hidden.push(lesser[i]); lesser[i].visible = false; }
          for (let i = 0; i < blobs.length; i++) if (blobs[i].visible) { hidden.push(blobs[i]); blobs[i].visible = false; }
        } catch (e) { drop(e); }
      };
      pass.restoreVisibility = function () {
        show.call(this);
        if (!hidden.length) return;
        try { for (let i = 0; i < hidden.length; i++) hidden[i].visible = true; hidden.length = 0; } catch (e) { drop(e); }
      };
    },
  };

  function standIn(o, m) {
    const t = twinOf(m);
    return own(() => {
      const s = new THREE.Mesh(o.geometry, kept.get(t.handKey) || t);
      s.castShadow = false; s.receiveShadow = o.receiveShadow;
      s.handWarm = true;
      return s;
    });
  }

  // js/fp/view.js calls these only around a tank-view frame.
  const det = D.FPDetail, sight = D.FPSight;
  if (det && sight && !det.hand) try {
    det.hand = true;
    const b = det.begin, e = det.end, occ = det.occlusion, sb = sight.begin, se = sight.end;
    sight.begin = function (three, camera, units, blds, rem, ...rest) {
      api.end();
      api.note(blds, rem);
      return sb.call(this, three, camera, units, blds, rem, ...rest);
    };
    det.begin = function (...a) { b.apply(this, a); api.begin(...a); };
    sight.end = function () { api.end(); return se.apply(this, arguments); };
    det.end = function () { api.end(); return e.apply(this, arguments); };
    det.occlusion = function (pass) { occ.call(this, pass); try { api.occlusion(pass); } catch (err) { drop(err); } };
  } catch (err) { drop(err); }

  D.FPHandover = api;
})(typeof window !== 'undefined' ? window : globalThis);
