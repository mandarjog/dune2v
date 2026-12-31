/* global Dune2 */
/**
 * The hand-over between the light and the detailed model of a vehicle seen from the
 * ornithopter. The two differ enough that swapping them in one frame shows, so one
 * dissolves into the other over a moment. Only vehicles in mid hand-over are drawn here,
 * in a group of their own that the inset never sees; every other vehicle keeps its batch.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const FADE = 0.4; // seconds one model takes to dissolve into the other
  const FADING = 8; // vehicles dissolving at once; any more swap outright
  const STALE = 4; // frames out of the picture after which a vehicle just takes its model

  // A fixed scatter over the pixels: each belongs to exactly one of the two models.
  const PARS = `
flat varying vec2 vLod;
float lodCell(vec2 p) {
  uvec2 q = uvec2(p);
  uint h = q.x * 1664525u + q.y * 1013904223u;
  h ^= h >> 16; h *= 2246822519u; h ^= h >> 13; h *= 3266489917u; h ^= h >> 16;
  return (float(h & 65535u) + 0.5) / 65536.0;
}`;
  // Last, so that the screen derivatives the finish relies on stay whole.
  const BODY = `
{ if ((lodCell(gl_FragCoord.xy) < vLod.x) != (vLod.y > 0.5)) discard; }`;

  let THREE = null, C = null, root = null;
  const twins = new WeakMap(), halves = new WeakMap(), pairs = new WeakMap();
  const warm = {}; // kind of shader -> { mesh, ok }
  let live = [], used = [], frame = 0;
  const stats = { fading: 0, begun: 0, cut: 0, most: 0, fittings: 0 };
  const BUILT = 12; // structures whose fittings dissolve at once
  const skins = new WeakMap(), tails = new WeakMap(), warmB = {};
  const shown = { value: 1 };
  let built = [];

  const meshOf = (b) => b && (b.mesh || b.m);
  const kindOf = (m) => m.customProgramCacheKey();

  function splice(sh) {
    const v = sh.vertexShader, f = sh.fragmentShader;
    if (!v.includes('#include <begin_vertex>') || !f.includes('#include <dithering_fragment>')) return false;
    sh.vertexShader = v.replace('#include <common>', '#include <common>\nattribute vec2 aLod; flat varying vec2 vLod;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLod = aLod;');
    sh.fragmentShader = f.replace('#include <common>', '#include <common>' + PARS).replace('#include <dithering_fragment>', '#include <dithering_fragment>' + BODY);
    return true;
  }

  /** The same armor, sharing every value of `src`, that draws only part of its pixels. */
  function twinOf(src) {
    let t = twins.get(src);
    if (t) return t;
    t = new THREE.MeshStandardMaterial({ vertexColors: src.vertexColors, map: src.map, normalMap: src.normalMap, roughness: src.roughness, metalness: src.metalness, side: src.side });
    t.userData = src.userData;
    t.onBeforeCompile = (sh, r) => { src.onBeforeCompile(sh, r); splice(sh); };
    const key = kindOf(src) + '-airsteady';
    t.customProgramCacheKey = () => key;
    twins.set(src, t);
    if (D.AirPaint && t.userData.airPaint) D.AirPaint.note(t);
    return t;
  }

  /** A batch beside `src` for vehicles in mid hand-over. The light model alone casts the shadow. */
  function half(src, far, cap) {
    const geo = src.geometry, g = new THREE.BufferGeometry(), extra = [];
    for (const k in geo.attributes) {
      const a = geo.attributes[k];
      if (a.isInstancedBufferAttribute) {
        const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * a.itemSize), a.itemSize).setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(k, b); extra.push([a, b]);
      } else g.setAttribute(k, a);
    }
    if (geo.index) g.setIndex(geo.index);
    g.setDrawRange(geo.drawRange.start, geo.drawRange.count);
    const lod = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < cap; i++) lod.array[i * 2 + 1] = far ? 1 : 0;
    g.setAttribute('aLod', lod);
    const m = new THREE.InstancedMesh(g, twinOf(src.material), cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (src.instanceColor) { m.setColorAt(0, new THREE.Color(1, 1, 1)); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
    m.frustumCulled = false;
    m.receiveShadow = src.receiveShadow;
    m.castShadow = !!far && src.castShadow;
    if (far && src.customDepthMaterial) m.customDepthMaterial = src.customDepthMaterial;
    m.count = 0; m.visible = false;
    root.add(m);
    const all = [m.instanceMatrix, lod].concat(m.instanceColor ? [m.instanceColor] : [], extra.map((e) => e[1]));
    const H = {
      m, n: 0, lod, extra, src, ap: g.attributes.aPaint,
      put(m4, col, k) {
        const i = H.n++;
        if (!i) live.push(H);
        m4.toArray(m.instanceMatrix.array, i * 16);
        if (col && m.instanceColor) { const c = m.instanceColor.array; c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
        lod.array[i * 2] = k;
        return i;
      },
      /** Take over what the source batch wrote for its instance `j`. */
      take(j, i) {
        for (let e = 0; e < extra.length; e++) {
          const a = extra[e][0], s = a.itemSize, to = extra[e][1].array;
          for (let q = 0; q < s; q++) to[i * s + q] = a.array[j * s + q];
        }
      },
      end() {
        m.count = H.n; m.visible = H.n > 0;
        if (H.n) for (const a of all) { a.clearUpdateRanges(); a.addUpdateRange(0, H.n * a.itemSize); a.needsUpdate = true; }
        H.n = 0;
      },
    };
    return H;
  }

  function halfOf(b, far) {
    let H = halves.get(b);
    if (!H) halves.set(b, (H = half(meshOf(b), far, D.AirEase ? D.AirEase.room(FADING) : FADING)));
    return H;
  }

  /** Stand-in batches that draw both models of one part. */
  function pairOf(near, far) {
    let P = pairs.get(near);
    if (P) return P;
    if (near.airTwin && D.AirTanks) return D.AirTanks.twin(near, far, pairOf, (p) => pairs.set(near, p));
    P = near.map((nb, i) => {
      const fb = far[i], A = halfOf(nb, false), B = halfOf(fb, true);
      const X = {
        k: 0,
        add(m4, col) {
          const a = A.put(m4, col, X.k), b = B.put(m4, col, X.k);
          // Damage is written by the source batch itself, so it stays bound as it was.
          if (A.extra.length > (A.ap ? 1 : 0) && !nb.set) {
            const j = nb.n;
            nb.add(m4, col);
            if (nb.n > j) { A.take(j, a); B.take(j, b); nb.n = j; }
          }
          if (A.ap && B.ap && !nb.set && D.AirPaint) D.AirPaint.fade(A.ap, B.ap, a, b, i);
          X.b = b;
          return a;
        },
        set(i, k, x, y, z, w) {
          const a = A.extra[k][1].array, b = B.extra[k][1].array, o = i * 4, p = X.b * 4;
          a[o] = b[p] = x; a[o + 1] = b[p + 1] = y; a[o + 2] = b[p + 2] = z; a[o + 3] = b[p + 3] = w;
        },
      };
      return X;
    });
    pairs.set(near, P);
    return P;
  }

  /** Get the dissolving shaders of one kind ready in the background. */
  function prepare(src) {
    if (!src || !src.material) return;
    const kind = kindOf(src.material);
    if (warm[kind]) return;
    const H = half(src, false, 1), m = H.m, W = (warm[kind] = { mesh: m, ok: false });
    m.removeFromParent();
    m.count = 1; m.visible = true;
    const r = C.renderer;
    if (!r) { W.ok = true; return; }
    if (!r.compileAsync) return;
    const g = new THREE.Group(); g.add(m);
    const prev = r.getRenderTarget();
    try {
      if (C.composer) r.setRenderTarget(C.composer.readBuffer);
      r.compileAsync(g, C.camera, C.scene).then(() => { W.ok = true; }, () => {});
    } catch (e) { /* vehicles keep swapping outright */ } finally { r.setRenderTarget(prev); }
  }

  function seek() {
    const g = C.units;
    if (!g) return;
    for (const o of g.children) if (o.isInstancedMesh && o.instanceColor && o.material.userData && o.material.userData.sideBand && !o.material.userData.airGather) { prepare(o); C.sought = true; return; }
  }

  const ready = (b) => { const W = warm[kindOf(meshOf(b).material)]; return !!W && W.ok; };

  /** Advance one vehicle's share of its light model. */
  function step(k, want, dt) {
    const s = Math.min(Math.max(dt, 0), 0.1) / FADE;
    return Math.abs(want - k) <= s * 1.01 ? want : k + (want > k ? s : -s);
  }

  /**
   * Called for each vehicle drawn in flight with whether it now wants its detailed model.
   * Returns the batches to draw it in while it dissolves, or null.
   * `near` and `far` give the batches of each model and are asked for only then.
   */
  function take(crowd, full, dt, near, far) {
    if (!C || api.off) return null;
    const want = full ? 0 : 1;
    let S = crowd.lod;
    if (!S) S = crowd.lod = { k: want, at: C.frame };
    if (C.frame - S.at > STALE) S.k = want;
    S.at = C.frame;
    if (S.k === want) return null;
    const mid = S.k > 0 && S.k < 1;
    if (C.n >= FADING && (!D.AirEase || !D.AirEase.spare(C.n, FADING, mid, C.frame))) { S.k = want; stats.cut++; return null; }
    try {
      const A = near(), B = A && far();
      if (!A || !B || A.length !== B.length || !meshOf(A[0]) || !ready(A[0])) { S.k = want; return null; }
      if (C.n >= FADING && !D.AirEase.fits(A, B, halves, FADING)) { S.k = want; stats.cut++; return null; }
      // A source batch with no room left cannot pass its damage on.
      if (!A[0].set && A[0].A && A[0].n >= A[0].m.instanceMatrix.count) { S.k = want; return null; }
      S.k = step(S.k, want, dt);
      if (S.k === want) return null;
      const P = C.n >= FADING && !pairs.has(A) ? D.AirEase.own(() => pairOf(A, B)) : pairOf(A, B);
      for (let i = 0; i < P.length; i++) P[i].k = S.k;
      if (!mid) stats.begun++;
      C.n++;
      return P;
    } catch (e) {
      console.warn('air hand-over skipped', e);
      api.off = true; S.k = want;
      return null;
    }
  }

  const batchesOf = (K) => K.airLod || (K.airLod = K.parts.map((p) => p.batch));
  let curK = null, curHurt = null;
  const nearLive = () => (curHurt ? D.AirHurt.side(curK.near) : batchesOf(curK.near));
  const farLive = () => (curHurt ? D.AirHurt.side(null) : batchesOf(curK));

  // ---------- fittings of turrets, walls and repair yards ----------
  const BPARS = PARS.replace('flat varying vec2 vLod;', 'uniform float uLodShown;');
  const BBODY = `
{ if (lodCell(gl_FragCoord.xy) >= uLodShown) discard; }`;

  /** A building's own material, bound to the same damage, that draws only part of its pixels. */
  function skinOf(src) {
    let t = skins.get(src);
    if (t) return t;
    t = src.clone();
    t.userData = src.userData;
    t.onBeforeCompile = (sh, r) => {
      src.onBeforeCompile(sh, r);
      sh.uniforms.uLodShown = shown;
      sh.fragmentShader = BPARS + '\n' + sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>' + BBODY);
    };
    const key = kindOf(src) + '-airsteady';
    t.customProgramCacheKey = () => key;
    t.onBeforeRender = function (r, s, c, g, o, grp) {
      src.onBeforeRender.call(t, r, s, c, g, o, grp);
      if (!o.fit) return;
      shown.value = o.fit.k;
      if (D.FPArmor && D.FPArmor.send) D.FPArmor.send(r, t, 'uLodShown', shown.value);
    };
    skins.set(src, t);
    return t;
  }

  function prepareBuilt(list) {
    const g = new THREE.Group(), made = [];
    for (const o of list || []) {
      const kind = kindOf(o.material);
      if (warmB[kind]) continue;
      const m = new THREE.Mesh(o.geometry, skinOf(o.material));
      m.receiveShadow = true; m.frustumCulled = false;
      g.add(m); made.push((warmB[kind] = { mesh: m, ok: !C.renderer }));
    }
    const r = C.renderer;
    if (!made.length || !r || !r.compileAsync) return;
    const prev = r.getRenderTarget();
    try {
      if (C.composer) r.setRenderTarget(C.composer.readBuffer);
      r.compileAsync(g, C.camera, C.scene).then(() => { for (const W of made) W.ok = true; }, () => {});
    } catch (e) { /* fittings keep switching outright */ } finally { r.setRenderTarget(prev); }
  }

  /** Only the fittings that the far geometry leaves out. */
  function tailOf(g) {
    let t = tails.get(g);
    if (t) return t;
    t = new THREE.BufferGeometry();
    for (const k in g.attributes) t.setAttribute(k, g.attributes[k]);
    t.boundingSphere = g.boundingSphere; t.boundingBox = g.boundingBox;
    const from = g.userData.far.drawRange.count;
    t.setDrawRange(from, g.attributes.position.count - from);
    tails.set(g, t);
    return t;
  }

  const dress = (S, far) => { for (const e of S.list) { e.g1 = (far && e.g2.userData.far) || e.g2; if (S.on) e.o.geometry = e.g1; } };
  function follow() { this.matrixWorld.copy(this.src.matrixWorld); this.worn = this.src.worn || this.gear; }
  function shadowFollow() { this.matrixWorld.copy(this.src.matrixWorld); }

  function settle(F) {
    for (const m of F.meshes) m.removeFromParent();
    dress(F.S, !!F.S.far);
    F.S.fit = null;
  }

  /**
   * Called when a structure of airworks.js changes its detail. True if its fittings will
   * dissolve; the structure then wears its far geometry until they are whole.
   */
  function fittings(v, S, dt) {
    if (!C || api.off || !(dt > 0)) return false;
    if (S.fit) return true;
    if (built.length >= BUILT) return false;
    const list = S.list.filter((e) => e.g2 && e.g2.userData.far);
    if (!list.length || !list.every((e) => { const W = warmB[kindOf(e.m1)]; return W && W.ok && e.o.geometry === e.g1; })) return false;
    const F = (S.fit = { v, S, k: S.far ? 1 : 0, meshes: [] });
    for (const e of list) {
      const m = new THREE.Mesh(tailOf(e.g2), skinOf(e.m1));
      let gear = null;
      for (let q = e.o.parent; !gear && q && !q.isScene; q = q.parent) gear = q.gear || null;
      m.src = e.o; m.fit = F; m.gear = gear; m.worn = e.o.worn || gear;
      m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
      m.matrixWorld.copy(e.o.matrixWorld);
      m.receiveShadow = e.o.receiveShadow; m.renderOrder = e.o.renderOrder;
      m.castShadow = e.o.castShadow && F.k > 0.5;
      m.onBeforeRender = follow; m.onBeforeShadow = shadowFollow;
      root.add(m); F.meshes.push(m);
    }
    dress(S, true);
    built.push(F); stats.fittings++;
    return true;
  }

  function tendBuilt(dt) {
    if (!built.length) return;
    built = built.filter((F) => {
      const { v, S } = F, want = S.far ? 0 : 1;
      const gone = api.off || v.airRoof !== S || !S.on || S.held || !v.obj.visible || v.obj.parent !== S.home;
      F.k = gone ? want : step(F.k, want, dt);
      if (F.k === want) { settle(F); return false; }
      for (const m of F.meshes) { m.matrixWorld.copy(m.src.matrixWorld); m.castShadow = m.src.castShadow && F.k > 0.5; }
      return true;
    });
  }

  function flush() {
    for (const H of used) if (!H.n) H.end();
    for (const H of live) H.end();
    used = live; live = [];
  }

  const api = {
    FADE, FADING, STALE, BUILT, step, splice, take, fittings, stats, off: false,
    /** The dissolving twins of building materials, whose shaders may be linked ahead of a flight. */
    twins(list) {
      const seen = new Set(), out = [];
      for (const [g, m] of list) { const kind = kindOf(m); if (warmB[kind] || seen.has(kind)) continue; seen.add(kind); out.push([g, skinOf(m)]); }
      return out;
    },
    /** ctx: { scene, camera, renderer, composer, units }. */
    enter(three, ctx) {
      THREE = three;
      if (C) api.leave();
      if (!root) { root = new THREE.Group(); root.name = 'air-steady'; }
      frame += STALE + 1;
      C = Object.assign({ frame, n: 0, sought: false }, ctx);
      C.scene.add(root);
      seek();
      if (D.AirHurt && D.AirHurt.probe) prepare(D.AirHurt.probe());
      if (D.AirField && D.AirField.probe) prepare(D.AirField.probe());
      if (D.AirWorks && D.AirWorks.probe) prepareBuilt(D.AirWorks.probe());
    },
    prepare: (src) => { if (C) prepare(src); },
    clock: () => (C ? C.frame : -1), pair: (a, b) => pairOf(a, b), room: () => (C && !api.off ? FADING - Math.max(C.n, stats.fading) : 0),
    /** The same ahead of a flight, under the lights of view. */
    prepareAhead(three, src, view) {
      if (C || !src || !src.material || !view || !view.renderer || !view.renderer.compileAsync) return;
      THREE = THREE || three;
      if (!root) { root = new three.Group(); root.name = 'air-steady'; }
      const kind = kindOf(src.material);
      C = { renderer: view.renderer, composer: view.composer, camera: view.camera, scene: view.scene };
      try { prepare(src); } catch (e) { delete warm[kind]; throw e; } finally { C = null; }
    },
    /** For a living vehicle of cmdunits.js. */
    hull(crowd, N, hurt, dt) {
      if (!C || api.off) return null;
      const S = crowd.lod;
      if (crowd.airTank && D.AirTanks) { const e = D.AirTanks.ease(crowd, N, hurt, dt, C.frame); if (e) { if (S) S.at = C.frame; return e; } }
      if (S && S.k === (N ? 0 : 1)) { S.at = C.frame; return null; }
      if (!crowd.K.near) { if (S) { S.k = 1; S.at = C.frame; } else crowd.lod = { k: 1, at: C.frame }; return null; }
      curK = crowd.K; curHurt = hurt;
      return take(crowd, !!N, dt, nearLive, farLive);
    },
    update(dt) {
      if (!C) return;
      flush();
      tendBuilt(dt || 0);
      stats.fading = C.n; stats.most = Math.max(stats.most, C.n);
      C.n = 0; frame = ++C.frame;
      if (!C.sought && C.frame % 10 === 0) seek();
    },
    leave() {
      if (!C) return;
      for (const F of built) settle(F);
      built = [];
      for (const H of live) H.n = 0;
      flush();
      root.removeFromParent();
      stats.fading = 0;
      C = null;
    },
    warmed: () => [warm, warmB].flatMap((w) => Object.keys(w).map((k) => k + (w[k].ok ? '' : ' (waiting)'))),
  };
  D.AirSteady = api;
})(typeof window !== 'undefined' ? window : globalThis);
