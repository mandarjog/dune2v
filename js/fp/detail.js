/* global Dune2 */
/**
 * Which version of each tank the ground view draws, and the hand-over between the two.
 *
 * The near and far models of a tank differ enough that swapping them in one frame shows.
 * Here the choice follows how large the tank looks, so the gun sight keeps the near model
 * farther out, and one model dissolves into the other over a moment. Everything is applied
 * only while a ground-view frame is drawn and put back afterwards.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const OUT = 78, IN = 70; // meters, as seen without zoom, at which the far and the near model take over
  const FADE = 0.4; // seconds one model takes to dissolve into the other
  const EXTRA = 3; // tanks beyond OUT that may keep their near model through the sight
  const CROWD = 12; // and fewer when that many near models are in view already
  const FADING = 4; // tanks dissolving at once; any more swap outright
  const MOST = 2; // the most the sight stretches these distances
  const STALE = 0.5; // seconds out of the picture after which a tank just takes its model

  const fade = { value: null };
  // A fixed scatter over the pixels: each belongs to exactly one of the two models.
  const PARS = `
uniform vec2 uLodFade; // share of the far model, and which model this is
float lodCell(vec2 p) {
  uvec2 q = uvec2(p);
  uint h = q.x * 1664525u + q.y * 1013904223u;
  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;
  return (float(h & 65535u) + 0.5) / 65536.0;
}`;
  // Last, so that the screen derivatives the finish relies on stay whole.
  const BODY = `
{ if ((lodCell(gl_FragCoord.xy) < uLodFade.x) != (uLodFade.y > 0.5)) discard; }`;

  let THREE = null;
  const twins = new WeakMap(), states = new WeakMap();
  const warm = {}; // one twin of each kind kept for good, so its program outlives the others
  const list = [], extra = [], swapped = [], lesser = [];
  let clock = 0, fwd = null, on = false;

  const kindOf = (m) => (m && m.userData && m.userData.vary && m.isMeshStandardMaterial ? (m.userData.runBy ? 'run' : 'still') : null);

  /** The same armor, sharing every value of `src`, that draws only part of its pixels. */
  function twinOf(src) {
    let t = twins.get(src);
    if (t) return t;
    if (!fade.value) fade.value = new THREE.Vector2(0, 0);
    t = new THREE.MeshStandardMaterial({ vertexColors: src.vertexColors, map: src.map, normalMap: src.normalMap, roughness: src.roughness, metalness: src.metalness, side: src.side });
    t.userData = src.userData;
    t.onBeforeCompile = (sh, r) => {
      src.onBeforeCompile(sh, r);
      sh.uniforms.uLodFade = fade;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + PARS).replace('#include <dithering_fragment>', '#include <dithering_fragment>' + BODY);
    };
    const key = src.customProgramCacheKey() + '-fade';
    t.customProgramCacheKey = () => key;
    t.onBeforeRender = function (r, s, c, g, o, grp) {
      src.onBeforeRender(r, s, c, g, o, grp);
      const L = o.lodFade;
      if (!L) return;
      fade.value.set(L.S.k, L.far);
      D.FPArmor.send(r, t, 'uLodFade', fade.value);
    };
    const free = () => { src.removeEventListener('dispose', free); twins.delete(src); if (warm.run !== t && warm.still !== t) t.dispose(); };
    src.addEventListener('dispose', free);
    twins.set(src, t);
    return t;
  }

  function ready(r, kind) {
    if (api.always) return true;
    const w = warm[kind], p = w && r.properties && r.properties.get(w).currentProgram;
    return !!p && !!p.program && (!p.isReady || p.isReady());
  }

  function stateOf(obj) {
    let S = states.get(obj);
    if (S !== undefined) return S;
    const lods = [];
    obj.traverse((o) => { if (o.isLOD && o.levels.length === 2 && o.levels[0].object.isMesh && o.levels[1].object.isMesh) lods.push(o); });
    S = lods.length ? { obj, lods, far: false, k: 0, seen: -1, d: 0, e: 0, rank: 0, x: false, hooks: [] } : null;
    if (S) for (const o of lods) for (let i = 0; i < 2; i++) {
      const mesh = o.levels[i].object;
      S.hooks.push({ S, o, mesh, far: i, mat: null, cast: false });
    }
    states.set(obj, S);
    return S;
  }

  /** Whether a tank `e` meters off in appearance should wear its far model. */
  const choose = (far, e) => (far ? e > IN : e > OUT);
  /** How much the sight stretches the reach of the near model. */
  const stretch = (zoom) => Math.max(1, Math.min(MOST, zoom || 1));
  // Those nearest the middle of the sight first; a tank already chosen holds on a little.
  const rank = (S) => S.rank * (S.x ? 0.8 : 1);
  const byRank = (a, b) => rank(a) - rank(b);

  // ---------- a kit built late ----------
  const EASE = 0.6, EASING = 6, PATIENCE = 1.5;
  const lent = [];
  let dice = 259;
  const rnd = () => ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) { const r = Math.random; Math.random = rnd; try { return fn(); } finally { Math.random = r; } }
  /** The plain hull, drawn beside the fitted one while the kit comes in. */
  function sibling(m, g) {
    return own(() => {
      const s = new THREE.Mesh(g, m.material);
      s.matrixAutoUpdate = false;
      s.raycast = () => {};
      s.onBeforeRender = (r, sc, c, geo, mat, grp) => (m.onBeforeRender === m.tankKitHook ? m.tankKitWas : m.onBeforeRender).call(m, r, sc, c, geo, mat, grp);
      return s;
    });
  }
  function ease(E, m, src, kit) {
    if (!E.sibs) E.sibs = E.list.map(([q, g]) => sibling(q, g));
    const s = E.sibs[E.list.findIndex((q) => q[0] === m)];
    const mat = m.material, cast = m.castShadow, twin = own(() => twinOf(mat));
    if (m.matrixAutoUpdate) m.updateMatrix();
    s.matrix.copy(m.matrix);
    s.matrixWorld.copy(m.matrixWorld);
    s.matrixWorldNeedsUpdate = true;
    s.receiveShadow = m.receiveShadow;
    s.frustumCulled = m.frustumCulled;
    s.renderOrder = m.renderOrder;
    s.layers.mask = m.layers.mask;
    s.userData = m.userData;
    s.material = twin;
    s.lodFade = E.plain;
    s.castShadow = cast && E.k < 0.5;
    s.visible = true;
    m.material = twin;
    m.lodFade = E.kit;
    m.castShadow = cast && E.k >= 0.5;
    lesser.push(m);
    m.parent.add(s);
    lent.push({ m, s, mat, cast, kit });
  }

  const api = {
    OUT, IN, FADE, EXTRA, CROWD, FADING, MOST, choose, stretch,
    off: false,
    eases: true,
    always: false, // dissolve even before the shaders are warm
    stats: { near: 0, fading: 0, extra: 0, easing: 0 },
    warmed: warm,

    /** Stand-ins that get the dissolving shaders ready ahead of need. */
    warm(three, obj, run) {
      THREE = three;
      const out = [], lod = obj.children[0], hull = lod && lod.isLOD && lod.levels[0] && lod.levels[0].object;
      if (!hull || !hull.isMesh || !obj.userData.nation) return out;
      for (const m of [D.FPWW1.livery(obj.userData.nation).ground, run]) {
        const kind = kindOf(m);
        if (!kind) continue;
        if (!warm[kind]) { warm[kind] = twinOf(m); twins.delete(m); }
        const s = new THREE.Mesh(hull.geometry, warm[kind]);
        s.castShadow = false; s.receiveShadow = hull.receiveShadow;
        out.push(s);
      }
      return out;
    },

    /** Before a ground-view frame is drawn. `units` holds the views of view.js. */
    begin(three, renderer, camera, units, zoom, dt) {
      if (api.off) {
        const K = D.FPTankKit;
        if (K && K.easing && K.easing.size) for (const obj of [...K.easing.keys()]) K.eased(obj, true);
        return;
      }
      THREE = three;
      if (!fwd) fwd = new THREE.Vector3();
      clock += dt;
      camera.getWorldDirection(fwd);
      const fl = Math.hypot(fwd.x, fwd.z) || 1, fx = fwd.x / fl, fz = fwd.z / fl;
      const P = camera.projectionMatrix.elements, half = Math.atan(1 / P[0]);
      const z = stretch(zoom), c = camera.position;
      list.length = extra.length = 0;
      const K = D.FPTankKit && D.FPTankKit.easing ? D.FPTankKit : null;
      let crowd = 0;
      for (const v of units.values()) {
        const obj = v.obj;
        if (!obj.visible || !v.parts || !v.parts.mounts || obj.charred || obj.broken) {
          if (K && K.easing.size && K.easing.has(obj)) K.eased(obj, true);
          continue;
        }
        const S = stateOf(obj);
        if (!S) continue;
        const dx = obj.position.x - c.x, dz = obj.position.z - c.z;
        S.dx = dx; S.dz = dz;
        S.d = Math.hypot(dx, obj.position.y - c.y, dz);
        if (clock - S.seen > STALE) { S.far = S.d > (IN + OUT) / 2; S.k = S.far ? 1 : 0; S.x = false; }
        S.e = S.d;
        if (z > 1 && S.d / z < OUT) {
          const along = (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1);
          const room = half + Math.atan(6 / Math.max(S.d, 1)) + (S.x ? 0.1 : 0.03);
          if (along > Math.cos(Math.min(Math.PI, room))) {
            if (S.d > IN) { S.e = S.d / z; S.rank = S.d * (0.5 + Math.acos(Math.min(1, along)) / half); extra.push(S); } else if (S.d > 8) crowd++;
          }
        }
        list.push(S);
      }
      const room = Math.max(1, Math.min(EXTRA, CROWD - crowd));
      if (extra.length > room) {
        extra.sort(byRank);
        for (let i = room; i < extra.length; i++) extra[i].e = extra[i].d;
        extra.length = room;
      }
      let near = 0, fading = 0, easing = 0;
      for (const S of list) {
        const fresh = clock - S.seen > STALE;
        const unseen = S.seen < 0;
        S.seen = clock;
        S.x = S.e < S.d;
        S.far = fresh ? S.e > (IN + OUT) / 2 : choose(S.far, S.e);
        const want = S.far ? 1 : 0, E = K && K.easing.size ? K.easing.get(S.obj) : null, obj = S.obj, dx = S.dx, dz = S.dz;
        if (E) {
          if (!E.kit) { E.kit = { S: E, far: 1 }; E.plain = { S: E, far: 0 }; }
          const m = E.list[S.k < 0.5 ? 0 : 1][0], kind = kindOf(m.material);
          const along = (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1);
          const hidden = along < Math.cos(Math.min(Math.PI, half + Math.atan(6 / Math.max(S.d, 1)) + 0.05)) || !obj.visible;
          if (E.k === 0 && (hidden || unseen || !kind)) K.eased(obj, true);
          else if (S.k === 0 || S.k === 1) {
            if (!ready(renderer, kind)) {
              E.waited += dt;
              if (E.waited > PATIENCE) K.eased(obj, true);
            } else if (E.k > 0 || easing < EASING) {
              E.k += Math.min(dt, 0.1) / EASE;
              if (E.k >= 1) K.eased(obj, false);
              else easing++;
            }
            if (K.easing.has(obj)) {
              for (let i = 0; i < S.hooks.length; i++) {
                const H = S.hooks[i];
                H.o.autoUpdate = false;
                H.mesh.visible = H.far === S.k;
              }
              const l = E.list[S.k];
              if (S.k === 0) near++;
              if (E.k > 0) ease(E, l[0], l[1], l[2]);
              else { l[0].geometry = l[1]; lent.push({ m: l[0], kit: l[2], src: l[1] }); }
              continue;
            }
          }
        }
        if (E && K.easing.has(obj) && E.k === 0 && S.k > 0 && S.k < 1) {
          for (const l of E.list) { l[0].geometry = l[1]; lent.push({ m: l[0], kit: l[2], src: l[1] }); }
        }
        if (S.k !== want) {
          let ok = !fresh && (fading < FADING || (S.k > 0 && S.k < 1));
          for (let i = 0; ok && i < S.hooks.length; i++) { const kind = kindOf(S.hooks[i].mesh.material); ok = !!kind && ready(renderer, kind); }
          const step = Math.min(dt, 0.1) / FADE;
          S.k = !ok || Math.abs(want - S.k) <= step * 1.01 ? want : S.k + (want > S.k ? step : -step);
        }
        const mid = S.k > 0 && S.k < 1;
        if (mid) fading++; else if (!S.k) near++;
        for (let i = 0; i < S.hooks.length; i++) {
          const H = S.hooks[i], m = H.mesh;
          H.o.autoUpdate = false;
          if (!mid) { m.visible = H.far === S.k; continue; }
          m.visible = true;
          H.mat = m.material; H.cast = m.castShadow;
          m.material = twinOf(H.mat);
          m.lodFade = H;
          if ((S.k < 0.5) === !!H.far) { m.castShadow = false; lesser.push(m); }
          swapped.push(H);
        }
      }
      api.stats.near = near; api.stats.fading = fading; api.stats.extra = extra.length; api.stats.easing = easing;
      on = true;
    },

    /** After that frame: hand every model back as it was. */
    end() {
      if (!on) return;
      on = false;
      for (let i = 0; i < swapped.length; i++) {
        const H = swapped[i], m = H.mesh;
        m.material = H.mat; m.castShadow = H.cast; m.lodFade = null; H.mat = null;
        m.visible = H.far === (H.S.k < 0.5 ? 0 : 1);
      }
      for (let i = 0; i < lent.length; i++) {
        const L = lent[i];
        if (L.src) { if (L.m.geometry === L.src) L.m.geometry = L.kit; continue; }
        L.m.material = L.mat; L.m.castShadow = L.cast; L.m.lodFade = null;
        if (L.s.parent) L.s.parent.remove(L.s);
      }
      lent.length = 0;
      swapped.length = lesser.length = 0;
      for (let i = 0; i < list.length; i++) { const L = list[i].lods; for (let j = 0; j < L.length; j++) L[j].autoUpdate = true; }
      list.length = extra.length = 0;
    },

    /** The occlusion pass sees one model of a dissolving tank. */
    occlusion(pass) {
      const hide = pass.overrideVisibility, show = pass.restoreVisibility;
      pass.overrideVisibility = function () { hide.call(this); for (let i = 0; i < lesser.length; i++) lesser[i].visible = false; };
      pass.restoreVisibility = function () { show.call(this); for (let i = 0; i < lesser.length; i++) lesser[i].visible = true; };
    },
  };
  D.FPDetail = api;
})(typeof window !== 'undefined' ? window : globalThis);
