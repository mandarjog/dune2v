/* global Dune2 */
/**
 * Keeps what the ornithopter sees from changing in one frame.
 *
 * Vehicles: when the eight detailed models change places at once, sixteen hand over together.
 * js/fp/airsteady.js dissolved eight and swapped the rest outright. Here it has room for all of
 * them, in the same batches and with the same shaders.
 *
 * Buildings: walls, roofs, used looks, the unloading arm and working machinery that arrive after
 * the building was first seen dissolve in. While they do, both looks are drawn in a group of
 * their own that the inset never sees. Their shaders are linked before takeoff
 * (js/fp/airahead.js); a look without them arrives as it did.
 *
 * Off with D.AirEase.off or ?airease=0. After an error everything swaps as it did before.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const ROOM = 24; // vehicles dissolving at once
  const FADE = 0.5; // seconds a building takes to change its look
  const BUILT = 6; // buildings changing at once
  const STALE = 3; // frames out of the picture after which a building just takes its look
  const KEY = '-airease';

  const PARS = `
uniform vec2 uEase;
float easeCell(vec2 p) {
  uvec2 q = uvec2(p);
  uint h = q.x * 1664525u + q.y * 1013904223u;
  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;
  return (float(h & 65535u) + 0.5) / 65536.0;
}
`;
  const BODY = `
{ if ((easeCell(gl_FragCoord.xy) < uEase.x) == (uEase.y > 0.5)) discard; }`;

  let THREE = null, C = null, root = null, frame = 0, off = false, seen = new WeakMap();
  const twins = new WeakMap(), warm = new Map();
  const ease = { value: null };
  const stats = { hulls: 0, built: 0, cut: 0, links: 0, failed: 0 };
  try { off = !!global.location && /[?&]airease=0\b/.test(global.location.search || ''); } catch (e) { off = false; }

  // three.js draws on Math.random for its ids; nothing here may shift what the game draws.
  let seed = 254;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  const live = () => !off && !api.broken;
  function fail(e) {
    stats.failed++;
    if (!api.broken) console.warn('air easing skipped', e);
    api.broken = true;
    try { if (C) { for (const F of C.list.slice()) settle(F); } } catch (e2) { /* the group goes */ }
    try { if (root) { root.clear(); root.removeFromParent(); } } catch (e2) { /* nothing left */ }
    if (C) { C.list = []; C.snap = null; }
  }

  // ---------- vehicles ----------
  const meshOf = (b) => b && (b.mesh || b.m);
  /** Whether every batch of this pair has room for one more. */
  function fits(A, B, halves) {
    try {
      if (api.fault === 'hull') throw new Error('air ease: forced');
      for (let i = 0; i < A.length; i++) {
        for (const b of [A[i], B[i]]) {
          const H = halves.get(b);
          if (H && H.n >= H.m.instanceMatrix.count) return false;
        }
      }
      const nb = A[0];
      if (!nb.set && nb.A && nb.n >= nb.m.instanceMatrix.count) return false;
      stats.hulls++;
      return true;
    } catch (e) { fail(e); return false; }
  }

  // ---------- twins ----------
  const kindOf = (m) => m.customProgramCacheKey();
  const usable = (o) => o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.material && !Array.isArray(o.material) && o.geometry;
  const canEase = (m) => !!m && !m.transparent && !m.isShaderMaterial && (m.isMeshStandardMaterial || m.isMeshBasicMaterial) && !!m.userData;
  const variant = (g, m, recv) => [kindOf(m), m.type, m.side, !!recv, !!m.vertexColors, !!m.map, !!m.normalMap, m.alphaTest > 0, !!m.flatShading,
    g.attributes.color ? g.attributes.color.itemSize : 0, !!g.attributes.uv, !!g.attributes.tangent].join('|');

  function splice(sh) {
    if (!sh.fragmentShader.includes('#include <dithering_fragment>')) return false;
    sh.uniforms.uEase = ease;
    sh.fragmentShader = PARS + sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>' + BODY);
    return true;
  }

  /** The same material, bound to the same damage, that draws only its share of the pixels. */
  function twinOf(src) {
    let t = twins.get(src);
    if (t) return t;
    t = own(() => {
      const c = src.clone();
      c.userData = src.userData;
      c.onBeforeCompile = (sh, r) => {
        src.onBeforeCompile.call(src, sh, r);
        if (!splice(sh)) c.easeBad = true;
      };
      c.customProgramCacheKey = () => kindOf(src) + KEY;
      c.onBeforeRender = function (r, s, cam, g, o, grp) {
        const F = o.ease;
        // A twin drawn for the first time has no program yet, and three.js may keep the one bound before.
        const W = F && warm.get(variant(g, src, o.receiveShadow)), via = W && W.mesh && r.properties && !r.properties.get(c).currentProgram ? W.mesh.material : c;
        if (F) ease.value.set(F.k, o.easeOld ? 1 : 0);
        src.onBeforeRender.call(via, r, s, cam, g, o, grp);
        if (F && D.FPArmor && D.FPArmor.send) D.FPArmor.send(r, via, 'uEase', ease.value);
      };
      return c;
    });
    twins.set(src, t);
    return t;
  }

  function link(g, src, recv, V) {
    const key = variant(g, src, recv);
    if (warm.has(key)) return false;
    const r = V.renderer, W = { ok: false };
    warm.set(key, W);
    const t = twinOf(src);
    const prev = r.getRenderTarget();
    try {
      own(() => {
        const m = new THREE.Mesh(g, t), grp = new THREE.Group();
        m.receiveShadow = !!recv; m.frustumCulled = false;
        grp.add(m);
        W.mesh = m;
        r.setRenderTarget(V.composer.readBuffer);
        stats.links++;
        r.compileAsync(grp, V.camera, V.scene).then(() => {
          const p = r.properties && r.properties.get(t).currentProgram;
          W.ok = !t.easeBad && !(p && p.diagnostics && p.diagnostics.runnable === false);
        }, () => {});
      });
    } catch (e) { warm.delete(key); throw e; } finally { r.setRenderTarget(prev); }
    return true;
  }

  function init(three) {
    THREE = THREE || three;
    if (!ease.value) ease.value = new THREE.Vector2(0, 0);
  }

  /** Chores that link the twins of every building material on the map, before takeoff. */
  function ahead(three, game, buildings, V) {
    const out = [];
    if (!live() || C || !buildings || !V || !V.renderer || !V.renderer.compileAsync || !V.composer || !V.scene || !D.AirRoofs || !D.AirRoofs.skin) return out;
    try {
      init(three);
      const types = new Set();
      for (const b of game.buildings || []) {
        const v = buildings.get(b.id), k = b.type + ':' + b.owner;
        if (!v || !v.obj || v.site || b.type === 'concrete' || types.has(k)) continue;
        types.add(k);
        out.push(() => {
          if (!live() || C) return true;
          try {
            let n = 0;
            v.obj.traverse((o) => {
              if (n || !usable(o) || !canEase(o.material) || o.material.colorWrite === false || o.material.visible === false) return;
              const S = v.airRoof, e = S && S.list.find((q) => q.o === o), m0 = e ? e.m0 : o.material;
              const m1 = o.material.userData.bldg || o.material.userData.worn ? D.AirRoofs.skin(three, m0) : m0;
              if (link(e ? e.g0 : o.geometry, m0, o.receiveShadow, V)) n++;
              else if (m1 !== m0 && link(o.geometry, m1, o.receiveShadow, V)) n++;
              if (!n && m1 !== m0 && !o.receiveShadow && link(o.geometry, m1, true, V)) n++;
            });
            return !n;
          } catch (e) { fail(e); return true; }
        });
      }
    } catch (e) { fail(e); return []; }
    return out;
  }
  const ready = (g, m, recv) => { const W = warm.get(variant(g, m, recv)); return !!W && W.ok; };

  // ---------- buildings ----------
  const wornOf = (o) => { if (o.worn) return o.worn; for (let q = o.parent; q && !q.isScene; q = q.parent) if (q.gear) return q.gear; return null; };
  function shown(o, top) { for (let q = o; q && q !== top; q = q.parent) if (!q.visible) return false; return true; }

  function waiting(b, v) {
    const S = v.airRoof;
    if (S === undefined) return true;
    if (!S || !S.on || S.held || S.fit) return false;
    if (b.hp <= 0) return false;
    if (b.type === 'refinery') return !!D.AirUnload && !!D.AirUnload.rig && !D.AirUnload.off && !D.AirUnload.rig(b.id) && v.airUnload !== S;
    if (b.type === 'constructionYard' || b.type === 'repairYard') return !!D.AirMachinery && !!D.AirMachinery.of && !D.AirMachinery.off && !D.AirMachinery.of(b.id);
    return false;
  }

  function snapshot(v) {
    const list = new Map();
    v.obj.updateMatrixWorld(true);
    v.obj.traverse((o) => {
      if (!usable(o) || !shown(o, v.obj)) return;
      list.set(o, { g: o.geometry, m: o.material, at: o.matrixWorld.clone(), worn: wornOf(o), cast: o.castShadow });
    });
    return list;
  }

  /** Before the building is dressed in this frame. */
  function before(b, v) {
    if (!C || !live()) return;
    try {
      C.snap = null;
      if (v.airEase) hide(v.airEase, false);
      if (b.type === 'concrete') return;
      const was = seen.get(v);
      if (b.buildProgress < 1 || v.site || v.airSite) { seen.set(v, -1e9); return; }
      if (was === -1e9 && v.airRoof === undefined) { seen.set(v, -1e9 - 1); return; }
      if (was === -1e9 - 1 && v.airRoof === undefined) return;
      seen.set(v, C.frame);
      if (was === undefined || C.frame - was > STALE || !waiting(b, v)) return;
      C.snap = { v, S: v.airRoof, list: snapshot(v) };
    } catch (e) { fail(e); }
  }

  function follow(r, s, cam, g, m) {
    const o = this.src;
    if (!this.easeOld) {
      this.matrixWorld.copy(o.matrixWorld);
      this.worn = wornOf(o);
    }
    o.onBeforeRender.call(this, r, s, cam, g, m);
  }

  function shadowFollow(r, o, c, sc, g, m, grp) {
    if (!this.easeOld) this.matrixWorld.copy(this.src.matrixWorld);
    this.src.onBeforeShadow.call(this, r, o, c, sc, g, m, grp);
  }

  function half(F, o, g, m, old) {
    const h = new THREE.Mesh(g, twinOf(m));
    h.src = o; h.ease = F; h.easeOld = old;
    h.matrixAutoUpdate = false; h.matrixWorldAutoUpdate = false; h.frustumCulled = false;
    h.receiveShadow = o.receiveShadow; h.renderOrder = o.renderOrder;
    if (o.customDepthMaterial) h.customDepthMaterial = o.customDepthMaterial;
    h.layers.mask = o.layers.mask;
    h.onBeforeRender = follow;
    h.onBeforeShadow = shadowFollow; h.onAfterShadow = o.onAfterShadow;
    F.group.add(h);
    return h;
  }

  function pair(F, o, w) {
    const e = { o, now: half(F, o, o.geometry, o.material, false), old: null, cast: o.castShadow };
    if (w) {
      e.old = half(F, o, w.g, w.m, true);
      e.old.matrixWorld.copy(w.at); e.old.worn = w.worn; e.cast = w.cast;
    }
    return e;
  }

  function hide(F, on) {
    if (F.hidden === on) return;
    F.hidden = on;
    for (const e of F.parts) {
      if (!e.now) continue;
      if (on) {
        e.was = e.o.visible;
        if (e.o.children.length) { e.mask = e.o.layers.mask; e.o.layers.mask = 0; } else e.o.visible = false;
      } else if (e.mask !== undefined) { e.o.layers.mask = e.mask; e.mask = undefined; } else if (e.was) e.o.visible = true;
    }
  }

  function settle(F) {
    hide(F, false);
    F.group.removeFromParent();
    F.v.obj.removeEventListener('added', F.hook);
    if (F.v.airEase === F) delete F.v.airEase;
    if (C) { const i = C.list.indexOf(F); if (i >= 0) C.list.splice(i, 1); }
  }

  function jumped(a, b) {
    const x = a.elements, y = b.elements;
    let s = 0;
    for (let i = 0; i < 16; i++) s += Math.abs(x[i] - y[i]);
    return s > 0.25;
  }

  /** After the building is dressed in this frame. */
  function after(b, v) {
    if (!C) return;
    if (!C.snap || C.snap.v !== v) { if (v.airEase) try { tend(v.airEase, 0); } catch (e) { fail(e); } return; }
    const snap = C.snap;
    C.snap = null;
    try {
      const S = v.airRoof;
      if (!S || !S.on || S.held || S.fit || v.obj.parent !== S.home) { if (v.airEase) settle(v.airEase); return; }
      if (api.fault === 'built') throw new Error('air ease: forced');
      v.obj.updateMatrixWorld(true);
      const had = v.airEase;
      if (had) {
        hide(had, false);
        // Machinery that arrives during the dissolve joins it.
        v.obj.traverse((o) => {
          if (!usable(o) || had.parts.some((e) => e.o === o) || !shown(o, v.obj)) return;
          const w = snap.list.get(o);
          if (w && w.g === o.geometry && w.m === o.material) return;
          if (!canEase(o.material) || !ready(o.geometry, o.material, o.receiveShadow) || (w && (!canEase(w.m) || !ready(w.g, w.m, o.receiveShadow)))) return;
          own(() => had.parts.push(pair(had, o, w)));
        });
        tend(had, 0);
        return;
      }
      const parts = [];
      let lost = 0;
      const still = !!snap.S && !(D.AirMachinery && D.AirMachinery.of && D.AirMachinery.of(b.id));
      v.obj.traverse((o) => {
        if (!usable(o) || !shown(o, v.obj)) return;
        const w = snap.list.get(o);
        if (w && w.g === o.geometry && w.m === o.material && (still || !jumped(w.at, o.matrixWorld))) return;
        if (!canEase(o.material) || !ready(o.geometry, o.material, o.receiveShadow) || (w && (!canEase(w.m) || !ready(w.g, w.m, o.receiveShadow)))) { lost++; if (api.missed.size < 20) api.missed.add(kindOf(o.material)); return; }
        parts.push({ o, w });
      });
      if (!parts.length) { if (lost) stats.cut++; return; }
      if (C.list.length >= BUILT) { stats.cut++; return; }
      own(() => {
        const F = { v, S, k: 0, parts: [], hidden: false, group: new THREE.Group(), hook: null };
        F.hook = () => {
          if (v.obj.parent !== S.home) { hide(F, false); F.group.visible = false; }
          else { F.group.visible = true; if (F.armed) try { tend(F, 0); } catch (e) { fail(e); } }
        };
        for (const { o, w } of parts) F.parts.push(pair(F, o, w));
        v.airEase = F;
        C.list.push(F);
        v.obj.addEventListener('added', F.hook);
        root.add(F.group);
        stats.built++;
        // Buildings are dressed after update(), so the first step is taken here.
        tend(F, C.dt);
      });
    } catch (e) { fail(e); }
  }

  function within(o, top) { for (let q = o; q; q = q.parent) if (q === top) return true; return false; }

  function tend(F, dt) {
    const { v, S } = F;
    if (!live() || v.airRoof !== S || !S.on || S.held || S.fit || !v.obj.visible || v.obj.parent !== S.home) { settle(F); return; }
    if (v.obj.hasEventListener && S.hook && !v.obj.hasEventListener('added', S.hook)) { settle(F); return; }
    F.k = Math.min(1, F.k + Math.min(Math.max(dt, 0), 0.1) / FADE);
    if (F.k >= 0.999) { settle(F); return; }
    v.obj.updateMatrixWorld(true);
    const late = F.k >= 0.5;
    for (const e of F.parts) {
      const o = e.o, on = shown(o, v.obj) && within(o, v.obj);
      if (!ready(o.geometry, o.material, o.receiveShadow)) { settle(F); return; }
      e.now.geometry = o.geometry;
      e.now.material = twinOf(o.material);
      e.now.onAfterShadow = o.onAfterShadow;
      e.now.matrixWorld.copy(o.matrixWorld);
      e.now.visible = on;
      e.now.castShadow = late && o.castShadow;
      if (e.old) e.old.castShadow = !late && o.castShadow && e.cast;
    }
    F.armed = true;
    hide(F, true);
  }

  function unarm() {
    for (const F of C.list) { hide(F, false); F.armed = false; }
  }

  const api = {
    ROOM, FADE, BUILT, stats, missed: new Set(), broken: false, fault: null, own, splice, fits, ahead, before, after,
    get off() { return off; },
    set off(on) { off = !!on; if (off && C) try { for (const F of C.list.slice()) settle(F); } catch (e) { fail(e); } },
    /** How many vehicles a dissolving batch holds, and how many may dissolve now. */
    room: (n) => (!api.broken ? Math.max(n, ROOM) : n),
    fading: (n) => (live() && C ? Math.max(n, ROOM) : n),
    /** Room past the first n. The last few places are kept for those already dissolving. */
    spare: (k, n, mid) => live() && !!C && k < (mid ? ROOM : ROOM - 4) && k >= n,
    busy: (v) => !!v.airEase,
    enter(three, ctx) {
      if (C) api.leave();
      try {
        init(three);
        if (!root) root = own(() => { const g = new THREE.Group(); g.name = 'air-ease'; return g; });
        frame += STALE + 1;
        seen = new WeakMap();
        C = Object.assign({ frame, list: [], snap: null, dt: 1 / 60 }, ctx);
        if (!api.broken) C.scene.add(root);
      } catch (e) { fail(e); C = null; }
    },
    /** Every building is itself again while the frame is laid out. */
    begin() { if (C && C.list.length) try { unarm(); } catch (e) { fail(e); } },
    update(dt) {
      if (!C) return;
      try {
        if (api.fault === 'update') throw new Error('air ease: forced');
        C.dt = dt || 0;
        for (const F of C.list.slice()) tend(F, C.dt);
      } catch (e) { fail(e); }
      frame = ++C.frame;
    },
    drop(v) { if (C && v && v.airEase) try { settle(v.airEase); } catch (e) { fail(e); } },
    leave() {
      if (!C) return;
      try { for (const F of C.list.slice()) settle(F); } catch (e) { fail(e); }
      if (root) root.removeFromParent();
      C = null;
    },
    warmed: () => [...warm.values()].filter((W) => W.ok).length,
  };
  D.AirEase = api;
})(typeof window !== 'undefined' ? window : globalThis);
