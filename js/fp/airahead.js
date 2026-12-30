/* global Dune2 */
/**
 * Work done ahead of need during an ornithopter flight, a little each frame, so that
 * nothing has to be built all at once in the frame that first shows it.
 *
 * The detailed models of the vehicles nearest the craft are built before it comes close
 * enough to want them, and buildings taking damage are broken up before they fall. Both
 * go into the caches the flight already reads. Whatever is wanted early is finished on
 * the spot, and the result is the same either way. Work left half done is dropped on landing.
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

  const api = (D.AirAhead = {
    off: false, stats, MODELS, REACH,
    /** ctx: { game, camera, units, buildings }. */
    enter(three, ctx) {
      api.leave();
      if (ctx && ctx.game && ctx.camera) C = Object.assign({ wait: SETTLE, idle: 0, todo: [], model: null }, ctx);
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
