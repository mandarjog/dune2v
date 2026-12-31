/* global Dune2 */
/**
 * Gets vehicle models that nobody has ordered yet ready for the tank view, a few milliseconds
 * a frame: the hull, its painted numbers, the fittings of light vehicles, its shading, the
 * places where it can be struck and its model in the tactical inset. Each is the work that
 * would otherwise be done at first sight, and the first sight shows all of it at once.
 * Nothing is drawn early. If a model is needed sooner, the rest is done on the spot.
 *
 * js/fp/prelink.js calls it once the entry frames are over, and js/fp/tankahead.js once it
 * has nothing left to do in the command view.
 * D.FPNewModels.off = true or ?newmodels=0 restores the build at first sight.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const BUDGET = 2.5; // ms a frame in the tank view
  const SHARED = 1.8; // ms a frame while js/fp/prelink.js builds a model too
  const IDLE = 1.5; // ms a frame in the command view
  const SETTLE = 14; // frames after the entry walks before any of this
  const LOOK = 60; // frames between looks for more to do
  const MOST = 12; // most models built ahead on spec
  const ORDER = ['combatTank', 'siegeTank', 'quad', 'trike', 'harvester', 'mcv'];
  let off = false;
  try { if (global.location && /[?&]newmodels=0\b/.test(global.location.search || '')) off = true; } catch (e) { /* on */ }

  let seed = 276, drawn = 0;
  const ownRandom = () => { drawn++; return ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296); };
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }
  /** The ids the build at first sight would have drawn, so that what follows it draws the same. */
  const repay = (n) => { for (let i = 0; i < n; i++) Math.random(); };
  const now = () => performance.now();
  // Liveries and rivet heads are made once, by whichever model needs them first.
  const common = new Map();
  let noting = null;
  function shared(k, fresh) {
    if (fresh) { if (noting) { common.set(k, 0); noting.add(k); } return; }
    if (!common.has(k)) return;
    if (noting) { noting.add(k); return; }
    const n = common.get(k);
    common.delete(k);
    repay(n);
  }
  function counted(set, fn) {
    const d0 = drawn, A = D.FPArmor;
    if (!A.shared) A.shared = shared;
    const had = new Set(common.keys());
    noting = set;
    try { return fn(); } finally {
      noting = null;
      let n = 0;
      for (const k of common.keys()) if (!had.has(k)) { const c = k[0] === 'r' ? 4 : 8; common.set(k, c); n += c; }
      counted.n = drawn - d0 - n;
    }
  }
  function payCommon(set) {
    for (const k of set) {
      if (!common.has(k)) continue;
      const n = common.get(k);
      common.delete(k);
      repay(n);
    }
  }
  const stats = { done: false, slices: 0, ms: 0, worst: 0, built: 0, ready: 0, used: 0, early: 0, errors: 0, error: '', slow: {} };
  const jobs = new Map(), gears = new Map();
  const PAUSE = 4; // frames left free after a new model was first seen
let list = [], look = 0, settle = SETTLE, pause = 0, spec = 0, game0 = null, inside = false;
  const isVehicle = (t) => !!D.FPWW1.has(t);
  const keyOf = (t, o) => t + ':' + o;
  const usable = () => !!(D.FPModels && D.FPModels.keepUnit && D.FPWW1 && D.FPWW1.prepareOwn);

  function plan(game) {
    const M = D.FPModels, out = [], seen = new Set(), owners = new Set();
    const me = D.Game && D.Game.me ? D.Game.me(game) : null;
    if (me != null) owners.add(me);
    const foe = D.Game && D.Game.foe ? D.Game.foe(game) : null;
    if (foe != null) owners.add(foe);
    const makers = new Set();
    const add = (t, o, rank) => {
      if (!isVehicle(t) || o == null) return;
      const k = keyOf(t, o);
      if (seen.has(k)) return;
      seen.add(k);
      let J = jobs.get(k);
      if (J && J.over) return;
      if (!J) {
        const had = M.hasUnit(t, o, false);
        if (!had && spec >= MOST) return;
        if (!had) spec++;
        jobs.set(k, (J = { t, o, k, stage: 0, obj: null, owed: 0, holding: false, waived: false, far: 0, over: false, had, uses: new Set(), farUses: new Set() }));
      }
      out.push({ J, rank });
    };
    for (const b of game.buildings || []) {
      if (b.hp <= 0) continue;
      owners.add(b.owner);
      makers.add(b.owner + ':' + b.type);
      for (const q of b.buildQueue || []) add(q.type, b.owner, 0);
    }
    for (const u of game.units || []) {
      if (u.hp <= 0) continue;
      owners.add(u.owner);
      if (!u.pilot && isVehicle(u.type)) add(u.type, u.owner, M.hasUnit(u.type, u.owner, false) ? 2 : 1);
    }
    const defs = (D.config && D.config.units) || {};
    const types = ORDER.concat(Object.keys(defs).filter((t) => !ORDER.includes(t))).filter(isVehicle);
    types.forEach((t, i) => {
      for (const o of owners) {
        const def = defs[t] || {}, maker = def.builtAt || (i < 2 ? 'heavyFactory' : '');
        const heavy = t === 'combatTank' || t === 'siegeTank';
        const soon = makers.has(o + ':' + maker);
        add(t, o, (heavy ? 10 : 20) + (soon ? 0 : 5) + i * 0.1 + (o === me ? 0.05 : 0));
      }
    });
    return out.sort((a, b) => a.rank - b.rank).map((e) => e.J);
  }

  function build(J, ms) {
    const M = D.FPModels, W = D.FPWW1;
    if (M.hasUnit(J.t, J.o, false)) return true;
    if (!J.holding && W.preparing(J.t, J.o, false)) {
      // Another builder began it. Its own count of draws stands.
      J.waived = true;
      return M.prepareUnit(J.t, J.o, false, ms);
    }
    J.holding = true;
    const s0 = W.standIns();
    const over = counted(J.uses, () => own(() => W.prepareOwn(J.t, J.o, ms)));
    J.owed += counted.n - 4 * (W.standIns() - s0);
    if (!over) return false;
    own(() => M.keepUnit(J.t, J.o));
    J.holding = false;
    stats.built++;
    return true;
  }

  /** Wear the light fittings on a copy of our own, leaving their count of wearers as it was. */
  function wear(THREE, obj) {
    const L = D.FPLightKit;
    if (!L || !L.fit || !L.fit(THREE, obj)) return;
    const geos = [];
    obj.traverse((m) => { if (m.isMesh) geos.push([m, m.geometry]); });
    L.strip(obj);
    for (const [m, g] of geos) m.geometry = g;
  }

  const STAGES = [
    ['build', (THREE, J, ms) => build(J, ms)],
    ['numbers', (THREE, J, ms) => {
      if (!J.obj) J.obj = own(() => D.FPModels.copyUnit(J.t, J.o));
      return own(() => D.FPWW1.prepareNumbers(J.obj, ms));
    }],
    ['light', (THREE, J, ms) => !D.FPLightKit || own(() => D.FPLightKit.prepare(THREE, J.obj, ms))],
    ['form', (THREE, J, ms) => !D.FPHullForm || !D.FPHullForm.prepare || own(() => D.FPHullForm.prepare(J.obj, THREE, ms))],
    ['gather', (THREE, J, ms) => {
      const G = D.FPGather;
      if (J.t !== 'harvester' || !G || !G.prepare) return true;
      const hi = J.obj.children[0].levels[0].object.geometry;
      if (!J.gear) J.gear = { hi, n: 0, uses: new Set() };
      const over = counted(J.gear.uses, () => own(() => G.prepare(THREE, J.obj, ms)));
      J.gear.n += counted.n;
      if (J.gear.n > 0) gears.set(hi, J);
      return over;
    }],
    ['wounds', (THREE, J, ms) => {
      const W = D.FPWounds;
      if (!W || !W.prepare) return true;
      return own(() => {
        if (!J.marks) {
          J.marks = D.FPWW1.numberSpots(J.obj);
          wear(THREE, J.obj);
          const G = J.gear && D.FPGather.planned && !D.FPGather.off ? D.FPGather.planned(J.gear.hi) : null;
          if (G) { J.obj.children[0].levels[0].object.geometry = G.hi; J.obj.children[0].levels[1].object.geometry = G.lo; }
        }
        return W.prepare(J.obj, J.marks, ms);
      });
    }],
    ['inset', (THREE, J, ms) => {
      const C = D.CmdUnits;
      if (!C || !C.farAhead || !C.asCommand || C.hasFar(J.t, J.o)) return true;
      const over = counted(J.farUses, () => own(() => C.asCommand(() => C.farAhead(J.t, J.o, ms, () => { const n = J.far; J.far = 0; payCommon(J.farUses); repay(n); }))));
      J.far += counted.n;
      return over;
    }],
  ];

  function fail(e) {
    stats.errors++;
    stats.error = String(e && e.message || e);
    api.broken = true;
    try {
      for (const J of jobs.values()) {
        if (J.holding) {
          D.FPWW1.dropOwn(J.t, J.o);
          if (D.FPNumbers && D.FPNumbers.drop) D.FPNumbers.drop(D.FPWW1.nationOf(J.o) + ':' + J.t);
          J.holding = false; J.owed = 0;
        }
        J.obj = null; J.over = true; J.far = 0;
      }
      if (D.FPWounds && D.FPWounds.drop) D.FPWounds.drop();
      if (D.CmdUnits && D.CmdUnits.dropFar) D.CmdUnits.dropFar();
      if (D.FPHullForm && D.FPHullForm.drop) D.FPHullForm.drop();
    } catch (e2) { /* the usual path builds what is missing */ }
    list = [];
    stats.done = true;
  }

  function work(THREE, game, ms) {
    if (api.off || api.broken || !game || !usable()) return;
    if (game0 !== game) { game0 = game; look = 0; }
    if (!list.length && look-- > 0) return;
    const t0 = now();
    inside = true;
    try {
      if (look-- <= 0 || !list.length) { list = plan(game); look = LOOK; }
      stats.done = !list.length;
      while (list.length) {
        const J = list[0], left = ms - (now() - t0);
        if (left <= 0) break;
        const [name, fn] = STAGES[J.stage], a = now();
        const over = name === 'build' || name === 'inset' || name === 'gather' ? fn(THREE, J, left) : counted(J.uses, () => fn(THREE, J, left));
        const d = now() - a;
        if (d > (stats.slow[name] || 0)) stats.slow[name] = +d.toFixed(1);
        if (!over) break;
        if (++J.stage === STAGES.length) { J.over = true; J.obj = null; list.shift(); stats.ready++; }
      }
      if (!list.length) stats.done = true;
    } catch (e) { fail(e); }
    inside = false;
    const d = now() - t0;
    stats.slices++;
    stats.ms += d;
    if (d > stats.worst) stats.worst = d;
  }

  const api = (D.FPNewModels = {
    off, broken: false, stats, BUDGET,
    /** One slice in the tank view. `busy`: js/fp/prelink.js builds a model in this frame too. */
    tend(THREE, S, cam, busy) {
      if (api.off || api.broken || !S) return;
      if (settle > 0) { settle--; return; }
      if (pause > 0) { pause--; return; }
      work(THREE, S.game, busy ? SHARED : BUDGET);
    },
    /** One slice in the command view, once js/fp/tankahead.js is idle. */
    idle(THREE, game) { work(THREE, game, IDLE); },
    /** The tank view closed. What is built is kept. */
    rest() { settle = SETTLE; look = 0; list = []; },
    /** The first sight of a model. */
    used(t, o, p) {
      if (p || inside || !jobs.size) return;
      const J = jobs.get(keyOf(t, o));
      if (!J) return;
      try { api.seen(J, t, o); } catch (e) {
        try { D.FPWW1.dropOwn(t, o); } catch (e2) { /* the usual path builds it */ }
        J.holding = false; J.owed = 0; J.waived = true;
        fail(e);
      }
    },
    seen(J, t, o) {
      if (J.holding) {
        J.holding = false;
        pause = PAUSE;
        stats.early++;
        const s0 = D.FPWW1.standIns();
        const obj = counted(J.uses, () => own(() => D.FPWW1.takeOwn(t, o)));
        const n = J.owed + counted.n - 4 * (D.FPWW1.standIns() - s0);
        J.owed = 0;
        if (obj) {
          D.FPModels.keepUnit(t, o, obj);
          if (!J.waived) { payCommon(J.uses); repay(n); }
        }
        J.waived = true;
        return;
      }
      if (!J.seen) { J.seen = true; if (!J.had) pause = PAUSE; }
      if (J.owed) {
        const n = J.owed;
        J.owed = 0;
        stats.used++;
        pause = PAUSE;
        if (!J.waived) { payCommon(J.uses); repay(n); }
      }
    },
    /** The first fitting of a harvester's gear. */
    fitted(hi) {
      const J = gears.get(hi);
      if (!J) return;
      gears.delete(hi);
      const n = J.gear.n;
      J.gear.n = 0;
      if (J.waived || J.had) { for (const k of J.gear.uses) common.delete(k); return; }
      payCommon(J.gear.uses);
      repay(n);
    },
    holds(t, o) { const J = jobs.get(keyOf(t, o)); return !!J && J.holding; },
    /** Another builder carries on with a model begun here. */
    carry(t, o, ms) {
      const J = jobs.get(keyOf(t, o));
      api.waive(t, o);
      try { const over = build(J, ms); api.waive(t, o); return over; } catch (e) { fail(e); return false; }
    },
    owes(t, o) { const J = jobs.get(keyOf(t, o)); return !!J && !J.waived && (J.holding || J.owed > 0); },
    waive(t, o) { const J = jobs.get(keyOf(t, o)); if (J) { J.waived = true; J.owed = 0; for (const k of J.uses) common.delete(k); if (J.gear) for (const k of J.gear.uses) common.delete(k); } },
  });
})(typeof window !== 'undefined' ? window : globalThis);
