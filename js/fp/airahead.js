/* global Dune2 */
/**
 * Work done ahead of need during an ornithopter flight, a little each frame, so that
 * nothing has to be built all at once in the frame that first shows it.
 *
 * The detailed models of the vehicles nearest the craft are built before it comes close
 * enough to want them, and buildings taking damage are broken up before they fall. Both
 * go into the caches the flight already reads. Whatever is wanted early is finished on
 * the spot, and the result is the same either way. Work left half done is dropped on landing.
 *
 * Before takeoff, while the command view runs, the same is done for what the first frame
 * of a flight would otherwise build at once: the form shading of hulls, the walls and roofs of
 * buildings, the shade around them, the poses of soldiers and burn marks. The large pictures
 * only a flight or the ground view shows go up to the GPU a band at a time meanwhile, and a
 * few shaders are linked.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const BUDGET = 2; // ms of work per frame
  const SETTLE = 60; // frames to let a new flight draw first
  const LOOK = 15; // frames between looks for work
  const MODELS = 8; // most close-up models built ahead per session
  const REACH = 450; // meters within which a vehicle's close-up model is worth having ready
  const RUINS = 6, RUIN_REACH = 520, HURT = 0.75; // as in js/fp/airwreck.js and js/fp/prelink.js

  let C = null, made = 0;
  const stats = { models: 0, ms: 0, worst: 0, slices: 0 };

  // three.js draws on Math.random for its ids; work ahead must not shift what the game draws.
  let seed = 1;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  /** What is worth doing now, most pressing first. */
  function chores() {
    const out = [], cam = C.camera.position, U = D.CmdUnits, W = D.AirWreck;
    if (W && W.prepare && C.buildings) {
      const hurt = [];
      for (const b of C.game.buildings || []) {
        if (b.type === 'concrete' || b.hp <= 0 || b.buildProgress < 1 || !(b.hp < b.hpMax * HURT)) continue;
        const v = C.buildings.get(b.id);
        if (!v || !v.obj || !v.obj.visible || !v.airRoof || v.airSite) continue;
        const p = v.obj.position, d = Math.hypot(p.x - cam.x, p.z - cam.z);
        if (d < RUIN_REACH) hurt.push({ v, rank: (b.hp / b.hpMax) * 300 + d * 0.3 });
      }
      hurt.sort((a, b) => a.rank - b.rank);
      for (const { v, rank } of hurt.slice(0, RUINS)) out.push({ rank, fn: (ms) => !v.obj.parent || W.prepare(v, ms) });
    }
    if (U && U.nearAhead && C.units && (made < MODELS || C.model)) {
      const zoom = Math.max(1, 70 / (C.camera.fov || 70)), best = new Map();
      for (const v of C.units.values()) {
        const K = v.obj && v.obj.crowd && v.obj.crowd.K;
        if (!K || K.near !== undefined || v.aloft) continue;
        const p = v.obj.position, d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) / zoom;
        if (d < REACH && !(best.get(K) <= d)) best.set(K, d);
      }
      // Finish the one under way before starting another.
      if (C.model && C.model.near === undefined) best.set(C.model, -1000);
      for (const [K, d] of best) out.push({ rank: 100 + d, fn: (ms) => {
        if (K.near !== undefined) { if (C.model === K) C.model = null; return true; }
        if (C.model !== K && made >= MODELS) return true;
        C.model = K;
        if (!U.nearAhead(K, ms)) return false;
        C.model = null; made++; stats.models++;
        return true;
      } });
    }
    if (D.AirGather && D.AirGather.chores && C.units) D.AirGather.chores(C.units, cam, out);
    if (D.AirUnload && D.AirUnload.chores && C.buildings) D.AirUnload.chores(C.three, C.game, C.buildings, cam, out);
    if (D.AirRollout && D.AirRollout.chores && C.buildings) D.AirRollout.chores(C.three, C.game, C.buildings, cam, out);
    return out.sort((a, b) => a.rank - b.rank);
  }

  function work() {
    if (C.wait-- > 0) return;
    if (D.FPRuins && D.FPRuins.busy && D.FPRuins.busy()) return;
    if (!C.todo.length) {
      if (C.idle-- > 0) return;
      C.idle = LOOK;
      C.todo = chores();
      if (!C.todo.length) return;
    }
    const t0 = performance.now(), end = t0 + BUDGET;
    own(() => {
      while (C.todo.length) {
        const left = end - performance.now();
        if (left <= 0) return;
        if (!C.todo[0].fn(left)) return;
        C.todo.shift();
      }
    });
    const ms = performance.now() - t0;
    stats.ms += ms; stats.slices++;
    if (ms > stats.worst) stats.worst = ms;
  }

  // ---------- before takeoff ----------
  const IDLE = 2; // ms of work per frame of the command view
  const WALLS = 24; // most layouts prepared ahead per session
  let B = null, walled = 0;
  const before = { ms: 0, worst: 0, slices: 0, hulls: 0, walls: 0, maps: 0, links: 0 };

  // ---------- pictures and shaders before takeoff ----------
  const BAND = 1 << 18; // pixels of a picture sent up in one frame
  const asked = new WeakSet(), linked = new WeakSet();
  let copies = [], half = null, coming = 0, unguard = null, rutted = false, order = 0;

  const fresh = (r, t) => !!t && t.isTexture && !t.isDataTexture && !t.isRenderTargetTexture && t.version > 0 && !!t.image && !asked.has(t) && !r.properties.get(t).__webglTexture;

  /** Ask for decoded copies of the pictures the first frame of a flight would send up. */
  function askMaps() {
    const V = B.view, r = V.renderer, P = D.FPPrelink;
    if (!P || !P.bitmapOf || !r || !r.properties || !r.initTexture) return;
    const ask = (t, lone) => {
      if (!fresh(r, t)) return;
      asked.add(t);
      const copy = P.bitmapOf(B.three, t);
      if (!copy) return;
      coming++;
      const rank = ++order;
      copy.then((bm) => { coming--; if (bm) { copies.push({ t, bm, lone, r, rank }); copies.sort((a, b) => a.rank - b.rank); } });
    };
    const U = V.backdrop && V.backdrop.sky && V.backdrop.sky.material.uniforms;
    // Scrub first: takeoff itself waits for it.
    if (B.world.scrub && D.AirScrub && D.AirScrub.maps) for (const t of D.AirScrub.maps()) ask(t, true);
    if (U && U.gPano) { ask(U.gPano.value, true); ask(U.gPano2.value, true); }
    if (B.world.rock && D.AirRock && D.AirRock.maps) for (const t of D.AirRock.maps()) ask(t, true);
    // Shared with the walls of the ground view, so these go up whole.
    const X = (D.FPAssets && D.FPAssets.tex) || {};
    if (X.bldgcast) ask(X.bldgcast.nor, false);
    if (X.bldgwear) { ask(X.bldgwear.arm, false); ask(X.bldgwear.nor, false); }
  }

  /** Send the next band of the picture under way, or all that is left of it. */
  function fill(all) {
    const H = half, r = H.r, gl = r.getContext(), st = r.state, tex = r.properties.get(H.t).__webglTexture;
    if (tex && !gl.isContextLost()) {
      st.activeTexture(gl.TEXTURE0);
      st.bindTexture(gl.TEXTURE_2D, tex, gl.TEXTURE0);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, H.t.unpackAlignment);
      do {
        const [y, n] = H.list[H.i++];
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, H.bm.width, n, gl.RGBA, gl.UNSIGNED_BYTE, H.bm);
      } while (all && H.i < H.list.length);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      if (H.i >= H.list.length && H.t.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
      st.unbindTexture();
      if (H.i < H.list.length) return;
      before.maps++;
    }
    H.bm.close();
    half = null;
    if (unguard) { unguard(); unguard = null; }
  }

  /** Finish a picture part way up, before anything may draw with it. */
  function settle() {
    if (!half) return;
    try { fill(true); } catch (e) { abandon(); }
  }
  function abandon() {
    if (half) { half.t.needsUpdate = true; try { half.bm.close(); } catch (e) { /* gone */ } }
    half = null; copies = [];
    if (unguard) { unguard(); unguard = null; }
    api.noMaps = true;
  }

  /** One step of sending pictures up. True if it took this frame's share. */
  function send() {
    if (api.noMaps) return false;
    try {
      if (half) { fill(false); return true; }
      while (copies.length) {
        const { t, bm, lone, r } = copies.shift();
        // Drawn meanwhile, or too large to go up as it is.
        if (r.properties.get(t).__webglTexture || Math.max(bm.width, bm.height) > r.capabilities.maxTextureSize) { bm.close(); continue; }
        // three.js sets the storage aside and we fill it from the copy, as js/fp/prelink.js does.
        t.source.dataReady = false;
        try { r.initTexture(t); } finally { t.source.dataReady = true; }
        half = { t, bm, r, list: D.FPPrelink.bands(bm.width, bm.height, BAND), i: 0 };
        if (lone) {
          // Whatever else takes the scene over, it finds the picture whole.
          const was = r.render;
          const guard = function (...a) { if (!D.Command || !D.Command.active || !D.Command.active()) settle(); return was.apply(this, a); };
          r.render = guard;
          unguard = () => { if (r.render === guard) r.render = was; };
        }
        fill(!lone);
        return true;
      }
    } catch (e) { abandon(); }
    return false;
  }

  /** Chores that start the link of one shader each, under the lights of the scene. list: [geo, mat, like, scene]. */
  function links(list) {
    const V = B.view, r = V.renderer;
    if (!r || !r.compileAsync || !V.composer || !V.scene) return [];
    const out = [];
    for (const [geo, m, like, scene] of list) {
      if (!geo || !m || linked.has(m)) continue;
      linked.add(m);
      out.push(() => {
        const g = new B.three.Group(), prev = r.getRenderTarget();
        let o;
        if (like && like.isInstancedMesh) { o = new B.three.InstancedMesh(geo, m, 1); if (like.instanceColor) o.setColorAt(0, new B.three.Color(1, 1, 1)); }
        else o = new B.three.Mesh(geo, m);
        o.receiveShadow = like ? like.receiveShadow : true; g.add(o);
        r.setRenderTarget(V.composer.readBuffer);
        try { r.compileAsync(g, V.camera, scene || V.scene).catch(() => {}); before.links++; } catch (e) { /* linked at first use */ } finally { r.setRenderTarget(prev); }
        return true;
      });
    }
    return out;
  }
  const then = (list, fn) => (ms) => { if (!fn(ms)) return false; B.todo.splice(1, 0, ...links(list())); return true; };

  /** What every flight's first frame builds, whatever stands on the map. */
  function common(out) {
    const W = B.world, Sh = D.AirShade, Fi = D.AirFight, Si = D.AirSite, Fd = D.AirField, g = B.game;
    askMaps();
    const Wr = D.AirWreck;
    if (Wr && Wr.probe) out.push(() => { B.todo.splice(1, 0, ...links(Wr.probe(B.three))); return true; });
    if (Sh && Sh.prepare) out.push(then(() => (Sh.probe ? Sh.probe(W) : []), (ms) => !Sh.prepare || Sh.prepare(B.three, W, g, B.units, ms)));
    if (Fi && Fi.prepare) {
      const me = D.Game && D.Game.me ? D.Game.me(g) : 'player';
      out.push((ms) => !Fi.prepare || Fi.prepare(B.three, me || 'player', ms));
      if (D.AirShock) out.push((ms) => D.AirShock.prepare(B.three, me || 'player', ms));
      if (D.AirAbout) out.push((ms) => D.AirAbout.prepare(B.three, me || 'player', ms));
    }
    if (Si && Si.prepare && Si.probe) out.push(then(Si.probe, () => !Si.prepare || Si.prepare(B.three, g)));
    if (Fd && Fd.prepare) out.push((ms) => Fd.prepare(ms));
    if (D.AirBlast) out.push((ms) => D.AirBlast.prepare(B.three, ms, B.view && B.view.renderer));
    const Wk = D.AirWorks, St = D.AirSteady, Ru = D.AirRuts;
    if (Wk && Wk.prepare && Wk.probe) out.push(then(() => {
      const list = Wk.probe().map((o) => [o.geometry, o.material]);
      return St && St.twins ? list.concat(St.twins(list)) : list;
    }, () => !Wk.prepare || Wk.prepare(B.three, g)));
    if (Ru && Ru.probe && !rutted) out.push(() => { rutted = true; B.todo.splice(1, 0, ...links(Ru.probe(B.three))); return true; });
  }

  function waiting() {
    const out = [], F = D.AirForm, R = D.AirRoofs;
    if (B.world && B.view) common(out);
    if (F && F.prepare && B.units) {
      const seen = new Set();
      for (const v of B.units.values()) {
        const K = v.obj && v.obj.crowd && v.obj.crowd.K;
        if (!K || K.airForm || K.airFormAhead || seen.has(K)) continue;
        seen.add(K);
        out.push((ms) => { if (!F.prepare(K, ms)) return false; before.hulls++; return true; });
      }
    }
    if (D.AirGather && D.AirGather.chores && B.units) D.AirGather.chores(B.units, null, out, (list, fn) => then(list, fn));
    if (D.AirUnload && D.AirUnload.chores && B.buildings) D.AirUnload.chores(B.three, B.game, B.buildings, null, out, (list, fn) => then(list, fn));
    if (D.AirRollout && D.AirRollout.chores && B.buildings) D.AirRollout.chores(B.three, B.game, B.buildings, null, out, (list, fn) => then(list, fn));
    if (R && R.prepare && B.buildings && walled < WALLS) {
      const me = D.Game && D.Game.me ? D.Game.me(B.game) : null, list = [];
      for (const b of B.game.buildings || []) {
        if (b.type === 'concrete' || b.buildProgress < 1 || B.done.has(b.id)) continue;
        const v = B.buildings.get(b.id);
        if (v && v.obj && !v.site) list.push({ b, v });
      }
      // One's own base is what a flight opens over.
      list.sort((p, q) => (q.b.owner === me) - (p.b.owner === me));
      for (const { b, v } of list) {
        let began = false;
        out.push((ms) => {
          if (!began && walled >= WALLS) return true;
          const t = performance.now(), ok = R.prepare(B.three, b, v.obj, ms);
          if (!began && (!ok || performance.now() - t > 0.3)) (began = true), walled++;
          if (!ok) return false;
          B.done.add(b.id);
          if (began) before.walls++;
          return true;
        });
      }
    }
    return out;
  }

  function idle() {
    const t0 = performance.now(), end = t0 + IDLE;
    // A band costs the main thread little, so other work goes on in the same frame.
    const sent = (half || copies.length) && send();
    if (!B.todo.length) {
      if (B.idle-- <= 0) { B.idle = 90; B.todo = waiting(); }
      if (!B.todo.length && !sent) return;
    }
    own(() => {
      while (B.todo.length) {
        const left = end - performance.now();
        if (left <= 0) return;
        if (!B.todo[0](left)) return;
        B.todo.shift();
      }
    });
    const ms = performance.now() - t0;
    before.ms += ms; before.slices++;
    if (ms > before.worst) before.worst = ms;
  }

  const api = (D.AirAhead = {
    off: false, stats, before, MODELS, REACH,
    settle,
    /** True while pictures are still on their way up. */
    sending: () => coming > 0 || !!half || copies.length > 0,
    /** A little work ahead of takeoff, once a frame of the command view. ctx: { game, units, buildings, world, view }. */
    prepareBefore(three, ctx) {
      if (C || api.off || api.broken || !ctx || !ctx.game) return;
      if (!B || B.game !== ctx.game) B = { game: ctx.game, idle: 0, todo: [], done: new Set() };
      B.three = three; B.units = ctx.units; B.buildings = ctx.buildings; B.world = ctx.world; B.view = ctx.view;
      try { idle(); } catch (e) { console.warn('build-ahead before flight skipped', e); api.broken = true; B = null; }
    },
    /** ctx: { game, camera, units, buildings }. */
    enter(three, ctx) {
      settle();
      api.leave();
      if (B) (B.todo = []), (B.idle = 0);
      if (ctx && ctx.game && ctx.camera) C = Object.assign({ wait: SETTLE, idle: 0, todo: [], model: null, three }, ctx);
    },
    prepare() {
      if (!C || api.off) return;
      try { work(); } catch (e) { console.warn('flight build-ahead skipped', e); api.leave(); }
    },
    leave() {
      if (!C) return;
      C = null;
      if (D.CmdUnits && D.CmdUnits.dropAhead) D.CmdUnits.dropAhead();
    },
    busy: () => !!C && C.todo.length > 0,
  });
})(typeof window !== 'undefined' ? window : globalThis);
