/* global Dune2 */
/**
 * What a battle has left behind, kept across changes of view.
 *
 * Every change of view clears the remains and craters of the one before. This keeps a
 * short record of the vehicles destroyed and the shells that struck the ground while
 * the player could see them, whichever view was open. When the player takes a tank,
 * the nearest of those are laid out again as old as they are: hulls charred and settled,
 * smoke columns standing, craters weathered, each with only the life it had left.
 *
 * The record lives on the client alone and is never kept in multiplayer or replays.
 * Only combat kills leave wrecks, so nothing swallowed by a sandworm comes back, and
 * quicksand wipes out whatever lay under it.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const M = 10; // meters per tile

  const LIFE = 50; // seconds a wreck lasts in js/fp/view.js
  const KEEP = 7; // wrecks standing at once there
  const LEAST = 6; // seconds a wreck must have left to be worth bringing back
  const REACH = 300; // meters within which wrecks are left there
  const PIT_LIFE = 120, PITS = 36; // craters last this long; beyond 36 of 48 the oldest begin to go
  const PIT_REACH = 220;
  const LOG_WRECKS = 64, LOG_PITS = 160;
  const SMOKE = 9.5; // seconds of smoke it takes to fill a column
  const RUT_LIFE = 200, TRAIL = 6000, STRIDE = 7; // seconds ruts last; stretches of path kept
  const RUT_REACH = 110, RUT_MOST = 650; // meters from the player, and meters of path laid out again
  const FUNNEL = 2.6; // tiles of ground a surfaced worm wipes clean (21 m * 1.25)
  const T = {
    room: 7, // meters kept clear around the player's hull
    lane: 22, // meters kept clear straight ahead and behind it
    gap: 1.5, // meters kept clear around other hulls
    lead: 10, // meters kept clear ahead of a hull under way
    apart: 5, // meters between wrecks
    foot: 0.8, // meters kept clear between a soldier and a wreck
    nudge: 5, // how far a wreck may be shifted off occupied ground
    ways: 0.6, // share of the ways out that must stay open to the player
    budget: 14, // ms after which farther wrecks go without broken-up hulls
    hulk: 110, // meters within which broken-up hulls are built
    columns: 2.5, // full columns' worth of smoke before restored wrecks share a budget
    space: 2, // load, over that, at which they share it in full
  };

  let dice = 0x2f6e2b1;
  const rnd = () => ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0) / 4294967296);
  const hash = (id, k) => { let h = Math.imul((id | 0) ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  /** Run with dice of our own, leaving Math.random as it was. */
  function own(fn, seed) {
    const r = Math.random, was = dice;
    if (seed != null) dice = (Math.imul(seed | 0, 2654435761) >>> 0) || 1;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; if (seed != null) dice = was; }
  }
  const now = () => (global.performance ? performance.now() : Date.now());
  const heatAt = (age) => Math.max(0.25, 1 - age / 35);
  const isVehicle = (u) => { const def = D.config.units[u.type]; return !!def && def.kind === 'vehicle'; };
  const walkable = (map, x, y) => D.Map.isWalkable(map, Math.floor(x), Math.floor(y));

  let L = null; // the record of one game
  let S = null; // the tank view now open
  let kit = null; // what js/fp/effects.js lends
  const stats = { wrecks: 0, pits: 0, trail: 0, trailMs: 0, refused: 0, nudged: 0, ms: 0, watchMs: 0, watches: 0, aheadMs: 0 };

  const allowed = (game) => !api.off && !!game && !!game.map && !game.multiplayer && !game.replay && !!D.Pilot && D.Pilot.available(game);
  /**
   * Seconds of play. Remains age in real time whatever the game's speed, so this follows
   * the frames; with no frames to follow it goes by ticks.
   */
  const clock = (game) => (L && L.game === game && L.framed ? L.now : (game.tick || 0) * (D.config.DT_SEC || 0.05));

  function reset() {
    L = null;
    S = null;
    chores.length = 0;
    chore = null;
    asked.clear();
  }

  function record(game) {
    if (!allowed(game) || game.phase !== 'playing') { if (L || S) reset(); return null; }
    if (!L || L.game !== game || L.map !== game.map || game.tick < L.tick) {
      reset();
      L = { game, map: game.map, tick: game.tick, now: 0, framed: false, wrecks: [], pits: [], trail: new Float32Array(TRAIL * STRIDE), laid: 0, paths: new Map(), pathAt: -1e9, kinds: [], seen: new WeakSet(), fleet: [], fleetAt: -1e9, wormAt: -1e9, worms: new Map(), me: D.Game.me(game) };
      muster();
    }
    L.tick = game.tick;
    return L;
  }

  function muster() {
    const out = L.fleet;
    out.length = 0;
    for (const u of L.game.units) if (isVehicle(u)) out.push(u);
    L.fleetAt = L.game.tick;
  }

  function sees(x, y) {
    const g = L.game;
    if (!D.Map.fogVisible(g)) return true;
    return D.Map.isVisible(g, L.me, Math.floor(x), Math.floor(y));
  }

  function lost(f, t) {
    let u = null;
    for (let i = 0; i < L.fleet.length; i++) {
      const o = L.fleet[i];
      if (o.hp <= 0 && o.x === f.x && o.y === f.y && o.owner === f.owner) { u = o; L.fleet.splice(i, 1); break; }
    }
    if (!u) return;
    if (D.FPWW1 && D.FPWW1.has && !D.FPWW1.has(u.type)) return;
    if (u.owner !== L.me && !sees(u.x, u.y)) return;
    const p = L.paths.get(u.id);
    if (p) { const d = Math.hypot(u.x * M - p.x, u.y * M - p.z); if (d > 0.8 && d < 20 && sandy(u.x, u.y)) stretch(p, u.x * M, u.y * M, t); }
    const w = { id: u.id, type: u.type, owner: u.owner, x: u.x, y: u.y, h: u.facing || 0, aim: u.facing || 0, t, end: t + LIFE, exact: false, pose: null, shown: false, r: null };
    L.wrecks.push(w);
    if (L.wrecks.length > LOG_WRECKS) L.wrecks.shift();
    want(w);
  }

  /** Whether a shell coming down at (x, y) struck a hull or a wall, as js/fp/view.js judges it. */
  function struck(x, y, t) {
    const g = L.game;
    for (const u of g.units) if (Math.abs(u.x - x) < 0.25 && Math.abs(u.y - y) < 0.25 && isVehicle(u)) return true;
    for (let i = L.wrecks.length - 1; i >= 0 && t - L.wrecks[i].t < 0.2; i--) {
      const w = L.wrecks[i];
      if (Math.abs(w.x - x) < 0.25 && Math.abs(w.y - y) < 0.25) return true;
    }
    for (const b of g.buildings) if (b.type !== 'concrete' && x > b.tileX && y > b.tileY && x < b.tileX + b.tileW && y < b.tileY + b.tileH) return true;
    return false;
  }

  function dig(x, y, s, t, r, cell) {
    const P = L.pits;
    // A shell landing in a fresh crater adds nothing.
    for (let i = P.length - 1, n = 0; i >= 0 && n < 48; i--, n++) {
      const p = P[i];
      if (t - p.t < 30 && Math.abs(p.x - x) < 0.15 && Math.abs(p.y - y) < 0.15) return;
    }
    P.push({ x, y, s, t, r: r || 0, cell: cell == null ? -1 : cell, seed: (P.length * 7919 + Math.floor(x * 977 + y * 613)) | 0 });
    if (P.length > LOG_PITS) P.shift();
    if (kit && !S) kit.ahead();
  }

  /** Quicksand wipes out for good what lay within r tiles of (x, y). */
  function erase(x, y, r) {
    if (!L || !(r > 0)) return;
    const out = (o) => Math.hypot(o.x - x, o.y - y) > r;
    if (L.pits.length) L.pits = L.pits.filter(out);
    if (L.wrecks.length) L.wrecks = L.wrecks.filter(out);
    const A = L.trail, X = x * M, Z = y * M, r2 = r * r * M * M;
    for (let n = Math.max(0, L.laid - TRAIL); n < L.laid; n++) {
      const i = (n % TRAIL) * STRIDE;
      if (A[i + 5] < 0) continue;
      const dx = (A[i] + A[i + 2]) / 2 - X, dz = (A[i + 1] + A[i + 3]) / 2 - Z;
      if (dx * dx + dz * dz < r2) A[i + 5] = -1;
    }
  }

  // ---------- paths driven ----------
  function sandy(x, y) {
    const K = D.config.terrain, k = D.Map.tileAt(L.game.map, Math.floor(x), Math.floor(y));
    return k !== K.ROCK && k !== K.CLIFF;
  }
  function kindOf(u) {
    const key = u.type + ':' + u.owner;
    let i = L.kinds.findIndex((k) => k.key === key);
    if (i < 0) i = L.kinds.push({ key, type: u.type, owner: u.owner, gauge: 0, width: 0 }) - 1;
    return i;
  }
  function stretch(p, x, z, t) {
    const i = (L.laid++ % TRAIL) * STRIDE, A = L.trail;
    A[i] = p.x; A[i + 1] = p.z; A[i + 2] = x; A[i + 3] = z; A[i + 4] = t; A[i + 5] = p.id; A[i + 6] = p.kind;
    p.x = x; p.z = z;
  }
  /** Note where each vehicle has driven since the last look. */
  function trace(t) {
    L.pathAt = t;
    const units = S && S.H.units, fog = D.Map.fogVisible(L.game);
    for (const u of L.fleet) {
      if (u.hp <= 0) continue;
      let x = u.x * M, z = u.y * M;
      if (units) {
        const v = units.get(u.id);
        if (v && v.drive) { x = v.drive.x; z = v.drive.z; }
        else if (v && u.pilot) { x = v.obj.position.x; z = v.obj.position.z; }
      }
      let p = L.paths.get(u.id);
      if (!p) { L.paths.set(u.id, { x, z, id: u.id, kind: kindOf(u), u }); continue; }
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 2.5) continue;
      if (d > 20 || !sandy(x / M, z / M) || !sandy(p.x / M, p.z / M) || (fog && u.owner !== L.me && !sees(u.x, u.y))) { p.x = x; p.z = z; continue; }
      stretch(p, x, z, t);
    }
    if (L.paths.size > L.fleet.length + 8) for (const [id, p] of L.paths) if (p.u.hp <= 0) L.paths.delete(id);
  }

  function worms(game) {
    const list = game.worms;
    if (!list || !list.length) { if (L.worms.size) L.worms.clear(); return; }
    const rumble = (D.config.worms && D.config.worms.rumbleSec) || 2;
    for (const w of list) {
      const r = w.phase === 'surface' || (w.phase === 'dive' && w.phaseT < 0.6) ? FUNNEL : w.phase === 'rumble' && w.phaseT > rumble * 0.5 ? 1.4 : 0;
      if (!r) continue;
      const was = L.worms.get(w.id);
      if (was && was.r === r && Math.hypot(was.x - w.x, was.y - w.y) < 0.2 && game.tick - was.tick < 20) continue;
      L.worms.set(w.id, { x: w.x, y: w.y, r, tick: game.tick });
      erase(w.x, w.y, r);
    }
  }

  /** Note what has happened since the last look. Called before each tick, and once a frame with its length. */
  function watch(game, dt) {
    const t0 = api.timing ? now() : 0, frame = dt != null;
    const R = record(game);
    if (R) {
      if (frame) {
        if (!R.framed) { R.now = clock(game); R.framed = true; }
        R.now += Math.max(0, Math.min(0.25, dt));
      }
      const fx = game.fx, t = clock(game);
      if (fx && fx.length) {
        // Losses first: the shell that killed a tank struck its hull.
        let fresh = null;
        for (let i = fx.length - 1; i >= 0; i--) {
          const f = fx[i];
          if (R.seen.has(f)) break;
          R.seen.add(f);
          if (f.type === 'explode') {
            if (f.kill === 'vehicle') lost(f, t);
            else if (f.impact && f.wk === 'shell') (fresh || (fresh = [])).push(f);
          } else if (f.type === 'tracer' && f.wk === 'rocket') (fresh || (fresh = [])).push(f);
        }
        if (fresh) for (let i = fresh.length - 1; i >= 0; i--) {
          const f = fresh[i], gun = f.type === 'tracer';
          const x = gun ? f.x1 : f.x, y = gun ? f.y1 : f.y;
          if (x == null || !sees(x, y)) continue;
          // Close by, the tank view reports the craters it really dug.
          if (S && S.me && Math.hypot(x - S.me.x, y - S.me.y) * M < 340) continue;
          if (!struck(x, y, t)) dig(x, y, gun ? 0.55 : f.heavy ? 1.5 : 1, t);
        }
      }
      if (game.tick - R.fleetAt >= 10) {
        muster();
        if (R.wrecks.length && t > R.wrecks[0].end) R.wrecks = R.wrecks.filter((w) => t < w.end);
        if (R.pits.length && t - R.pits[0].t > PIT_LIFE) R.pits = R.pits.filter((p) => t - p.t < PIT_LIFE);
      }
      if (t - R.pathAt >= 0.4 || t < R.pathAt) {
        trace(t);
        if (kit && !S && R.laid > 0) kit.aheadRuts();
      }
      if (game.tick - R.wormAt >= 4) { R.wormAt = game.tick; worms(game); }
    }
    if (api.timing) { stats.watchMs += now() - t0; stats.watches++; }
    if (R && frame && !S && (chore || chores.length)) tend();
  }

  // ---------- getting ready while another view is open ----------
  const chores = [], asked = new Set();
  let chore = null, rest = 0;
  const AHEAD = 12; // most kinds of wreck made ready ahead

  function want(w) {
    if (!kit || S || api.noAhead) return;
    kit.ahead();
    const key = w.type + ':' + w.owner;
    if (asked.has(w.id) || asked.size > 64) return;
    if (!asked.has(key)) { if ([...asked].filter((k) => typeof k === 'string').length >= AHEAD) return; asked.add(key); }
    asked.add(w.id);
    chores.push({ type: w.type, owner: w.owner, id: w.id, obj: null });
    if (chores.length > 16) chores.shift();
  }

  /** One short slice of building models and wreck damage ahead of need. */
  function tend() {
    if (rest-- > 0) return;
    rest = 1;
    const Mo = D.FPModels, H = D.FPHulk;
    if (!Mo || !Mo.prepareUnit || !H || !H.prepare) { chores.length = 0; chore = null; return; }
    const t0 = now();
    try {
      own(() => {
        const c = chore || (chore = chores.shift());
        if (!c.obj) {
          if (!Mo.hasUnit(c.type, c.owner, false) && !Mo.prepareUnit(c.type, c.owner, false, 1)) return;
          c.obj = Mo.unit(c.type, c.owner, false);
          if (D.FPWreckFire) D.FPWreckFire.plan(c.obj);
          return;
        }
        if (D.FPLightKit && !D.FPLightKit.wears(c.obj)) { if (!D.FPLightKit.prepare(kit.THREE, c.obj, 1)) return; D.FPLightKit.fit(kit.THREE, c.obj); }
        if (D.FPTankKit && !D.FPTankKit.wears(c.obj)) { if (!D.FPTankKit.prepare(kit.THREE, c.obj, 1)) return; D.FPTankKit.fit(kit.THREE, c.obj, c.id); }
        if (H.ready(c.obj, c.id) || H.prepare(kit.THREE, c.obj, c.id, 1)) chore = null;
      });
    } catch (e) { chores.length = 0; chore = null; api.noAhead = true; }
    stats.aheadMs += now() - t0;
  }

  // ---------- choosing where wrecks may stand ----------
  const radius = (type) => D.Pilot.bodyRadius({ type }) * M;
  function hull(type, x, z, h, grow) {
    const b = D.Crash.box(type, 1);
    D.Crash.face(b, h);
    if (grow) { b.l += grow; b.w += grow; b.r = Math.hypot(b.l, b.w); }
    return { b, x, z, h, rad: radius(type) };
  }
  const touch = (A, B) => D.Crash.sink(A.b, A.x, A.z, B.b, B.x, B.z) > 0;
  function segDist(ax, az, bx, bz, x, z) {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const k = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    return Math.hypot(ax + dx * k - x, az + dz * k - z);
  }

  /** The hulls standing about, where they are drawn and where the simulation has them. */
  function crowd(game, me, units) {
    const out = [];
    for (const u of game.units) {
      if (u === me || u.hp <= 0 || !isVehicle(u)) continue;
      if (Math.abs(u.x - me.x) * M > REACH + 40 || Math.abs(u.y - me.y) * M > REACH + 40) continue;
      const v = units && units.get(u.id), s = v && v.drive;
      const x = u.x * M, z = u.y * M, h = u.facing || 0;
      const o = hull(u.type, s ? s.x : x, s ? s.z : z, s ? s.heading : h, 0);
      o.sim = s && Math.hypot(s.x - x, s.z - z) > 0.3 ? hull(u.type, x, z, h, 0) : null;
      const p = u.path && u.path.length && !(D.Combat.isImmobile && D.Combat.isImmobile(u)) ? u.path[0] : null;
      if (p) {
        const dx = p.x * M - x, dz = p.y * M - z, l = Math.hypot(dx, dz);
        if (l > 0.5) { o.ax = x + (dx / l) * T.lead; o.az = z + (dz / l) * T.lead; o.sx = x; o.sz = z; }
        const e = u.path[u.path.length - 1];
        o.ex = e.x * M; o.ez = e.y * M;
      }
      out.push(o);
    }
    return out;
  }

  /** The men on foot about, as [x, z, r]: where each is drawn, or the ground his squad takes up. */
  function afoot(game, me, units) {
    const out = [];
    for (const u of game.units) {
      if (u.hp <= 0 || Math.abs(u.x - me.x) * M > REACH + 20 || Math.abs(u.y - me.y) * M > REACH + 20) continue;
      const def = D.config.units[u.type];
      if (!def || def.kind === 'vehicle') continue;
      const v = units && units.get(u.id), o = v && v.obj, ss = v && v.parts && v.parts.soldiers;
      if (o && o.visible !== false && ss && ss.length) {
        const c = Math.cos(o.rotation.y), s = Math.sin(o.rotation.y);
        for (const m of ss) {
          const p = m.holder.position, i = m.idle;
          out.push({ x: o.position.x + p.x * c + p.z * s, z: o.position.z - p.x * s + p.z * c, r: 0 });
          if (i && i.homeX != null && Math.abs(i.homeX - p.x) + Math.abs(i.homeZ - p.z) > 0.2) out.push({ x: o.position.x + i.homeX * c + i.homeZ * s, z: o.position.z - i.homeX * s + i.homeZ * c, r: 0 });
        }
        if (Math.hypot(o.position.x - u.x * M, o.position.z - u.y * M) < 0.5) continue;
      }
      out.push({ x: u.x * M, z: u.y * M, r: 1 });
    }
    return out;
  }
  /** Whether a man stands under wreck W or hard against it, by the box js/fp/idle.js keeps him out of. */
  function treads(W, type, men) {
    const [l, w0] = D.Crash.size(type), w = w0 + (type === 'combatTank' || type === 'siegeTank' ? 0.3 : 0);
    for (const m of men) {
      const dx = m.x - W.x, dz = m.z - W.z, r = m.r + T.foot;
      const a = Math.abs(dx * W.b.c + dz * W.b.s) - l, b = Math.abs(dz * W.b.c - dx * W.b.s) - w;
      if (a < r && b < r && Math.hypot(Math.max(a, 0), Math.max(b, 0)) < r) return true;
    }
    return false;
  }

  const WAYS = 16, OUT = 24;
  /** Which of sixteen ways out from the player are open. */
  function waysOut(game, P, others, placed, known) {
    const open = [];
    for (let i = 0; i < WAYS; i++) {
      const a = P.h + (i / WAYS) * TAU, ex = P.x + Math.cos(a) * OUT, ez = P.z + Math.sin(a) * OUT;
      let ok = known ? known[i] : true;
      if (!known) for (let k = 6; k <= OUT && ok; k += 6) ok = walkable(game.map, (P.x + Math.cos(a) * k) / M, (P.z + Math.sin(a) * k) / M);
      if (ok) for (const o of others) if (segDist(P.x, P.z, ex, ez, o.x, o.z) < P.rad + o.rad) { ok = false; break; }
      if (ok) for (const o of placed) if (segDist(P.x, P.z, ex, ez, o.x, o.z) < P.rad + o.rad + 1) { ok = false; break; }
      open.push(ok);
    }
    return open;
  }

  function fits(game, W, P, others, placed) {
    const d = Math.hypot(W.x - P.x, W.z - P.z);
    if (d < W.rad + P.rad + T.room) return false;
    if (d < T.lane + 14) {
      const c = Math.cos(P.h), s = Math.sin(P.h);
      if (segDist(P.x - c * T.lane * 0.7, P.z - s * T.lane * 0.7, P.x + c * T.lane, P.z + s * T.lane, W.x, W.z) < W.rad + P.rad + 1.5) return false;
    }
    for (const o of placed) if (Math.hypot(o.x - W.x, o.z - W.z) < o.rad + W.rad + T.apart || touch(W, o)) return false;
    for (const o of others) {
      const need = o.rad + W.rad + T.gap;
      if (Math.hypot(o.x - W.x, o.z - W.z) < need || touch(W, o)) return false;
      if (o.sim && (Math.hypot(o.sim.x - W.x, o.sim.z - W.z) < need || touch(W, o.sim))) return false;
      if (o.ax != null && segDist(o.sx, o.sz, o.ax, o.az, W.x, W.z) < o.rad + W.rad) return false;
      if (o.ex != null && Math.hypot(o.ex - W.x, o.ez - W.z) < o.rad + W.rad) return false;
    }
    return walkable(game.map, W.x / M, W.z / M);
  }

  function inSight(game, me, x, y, sight) {
    if (!D.Map.fogVisible(game)) return true;
    if (Math.hypot(x - me.x, y - me.y) <= sight) return true;
    const tx = Math.floor(x), ty = Math.floor(y);
    return D.Map.isVisible(game, me.owner, tx, ty) || D.Map.isExplored(game, me.owner, tx, ty);
  }

  /** How much a thing at (x, z) meters matters to the player: nearer and ahead count for more. */
  function rank(P, x, z, age) {
    const dx = x - P.x, dz = z - P.z, d = Math.hypot(dx, dz) || 1;
    const fore = (dx * Math.cos(P.h) + dz * Math.sin(P.h)) / d;
    return d * (1.25 - 0.35 * fore) + age * 0.8;
  }

  /**
   * The wrecks to lay out for `me`, oldest first: [{ w, x, z, age, left }].
   * `units` maps ids to drawn hulls ({ drive: { x, z, heading } }) and may be left out.
   */
  function choose(game, me, units, most) {
    if (!L || L.game !== game) return [];
    const t = clock(game), P = hull(me.type, me.x * M, me.y * M, me.facing || 0, 0);
    const sight = D.Pilot.sightOf ? D.Pilot.sightOf(me) : 8;
    const list = [];
    for (const w of L.wrecks) {
      const left = w.end - t, age = t - w.t, x = w.x * M, z = w.y * M;
      if (left < LEAST || age < 0 || Math.hypot(x - P.x, z - P.z) > REACH || !inSight(game, me, w.x, w.y, sight)) continue;
      list.push({ w, x, z, age, left, k: rank(P, x, z, age) - (w.shown ? 15 : 0) });
    }
    list.sort((a, b) => a.k - b.k);
    if (!list.length) return [];
    const others = crowd(game, me, units), men = afoot(game, me, units), placed = [], out = [];
    const near = others.filter((o) => Math.hypot(o.x - P.x, o.z - P.z) < OUT + 10);
    const free = waysOut(game, P, near, []), base = free.filter(Boolean).length;
    const cap = most == null ? KEEP : most;
    for (const c of list) {
      if (out.length >= cap) break;
      let spot = null;
      const far = c.w.exact ? Math.min(2, T.nudge) : T.nudge;
      const by = others.filter((o) => (Math.abs(o.x - c.x) < 30 && Math.abs(o.z - c.z) < 30) || (o.ex != null && Math.abs(o.ex - c.x) < 16 && Math.abs(o.ez - c.z) < 16));
      const feet = men.filter((m) => Math.abs(m.x - c.x) < 14 && Math.abs(m.z - c.z) < 14);
      // Deep inside a crowd there is nowhere to shift to.
      if (by.length > 3 && by.filter((o) => Math.hypot(o.x - c.x, o.z - c.z) < 9).length > 3) { stats.refused++; continue; }
      for (let ring = 0; ring <= far && !spot; ring += ring ? 1.5 : 2) {
        const n = ring ? 8 : 1;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + hash(c.w.id, 9) * TAU;
          const x = c.x + Math.cos(a) * ring, z = c.z + Math.sin(a) * ring;
          const W = hull(c.w.type, x, z, c.w.h, T.gap * 0.5);
          if ((feet.length && treads(W, c.w.type, feet)) || !fits(game, W, P, by, placed)) continue;
          if (Math.hypot(x - P.x, z - P.z) < OUT + 10) {
            const left = waysOut(game, P, [], placed.concat(W), free).filter(Boolean).length;
            if (left < Math.ceil(base * T.ways) || left < Math.min(base, 3)) continue;
          }
          spot = W;
          if (ring) stats.nudged++;
          break;
        }
      }
      if (!spot) { stats.refused++; continue; }
      placed.push(spot);
      out.push({ w: c.w, x: spot.x, z: spot.z, age: c.age, left: c.left });
    }
    return out.sort((a, b) => b.age - a.age);
  }

  /** The craters to lay out for `me`, oldest first. */
  function choosePits(game, me, most) {
    if (!L || L.game !== game) return [];
    const t = clock(game), P = { x: me.x * M, z: me.y * M, h: me.facing || 0 };
    const sight = D.Pilot.sightOf ? D.Pilot.sightOf(me) : 8;
    const list = [];
    for (const p of L.pits) {
      const age = t - p.t, x = p.x * M, z = p.y * M;
      if (age < 0 || age > PIT_LIFE - 8 || Math.hypot(x - P.x, z - P.z) > PIT_REACH || !inSight(game, me, p.x, p.y, sight)) continue;
      list.push({ p, x, z, age, k: rank(P, x, z, age * 0.5) });
    }
    list.sort((a, b) => a.k - b.k);
    list.length = Math.min(list.length, most == null ? PITS : most);
    return list.sort((a, b) => b.age - a.age);
  }

  /** Paths driven near `me`, oldest first: [{ id, kind, pts: [[x, z, age], ...] }]. */
  function chooseTrails(game, me, most) {
    if (!L || L.game !== game || !L.laid) return [];
    const t = clock(game), A = L.trail, P = { x: me.x * M, z: me.y * M, h: me.facing || 0 };
    const sight = D.Pilot.sightOf ? D.Pilot.sightOf(me) : 8;
    const found = [];
    for (let n = Math.max(0, L.laid - TRAIL); n < L.laid; n++) {
      const i = (n % TRAIL) * STRIDE, age = t - A[i + 4];
      if (A[i + 5] < 0 || age > RUT_LIFE - 20 || age < 0) continue;
      const x = A[i + 2], z = A[i + 3];
      if (Math.abs(x - P.x) > RUT_REACH || Math.abs(z - P.z) > RUT_REACH || Math.hypot(x - P.x, z - P.z) > RUT_REACH) continue;
      if (!inSight(game, me, x / M, z / M, sight)) continue;
      found.push({ i, age, k: rank(P, x, z, age * 0.4) });
    }
    const out = [], open = new Map();
    for (const f of found) {
      const i = f.i, id = A[i + 5];
      let c = open.get(id), e = c && c.pts[c.pts.length - 1];
      if (!c || e[0] !== A[i] || e[1] !== A[i + 1]) { c = { id, kind: L.kinds[A[i + 6]], pts: [[A[i], A[i + 1], f.age]], k: 0, len: 0 }; out.push(c); open.set(id, c); }
      c.pts.push([A[i + 2], A[i + 3], f.age]);
      c.k += f.k; c.len += Math.hypot(A[i + 2] - A[i], A[i + 3] - A[i + 1]);
    }
    for (const c of out) c.k /= c.pts.length - 1;
    out.sort((p, q) => p.k - q.k);
    const cap = most == null ? RUT_MOST : most, worn = new Map(), kept = [];
    const cell = (p, q) => Math.floor((p[0] + q[0]) / 12) * 4096 + Math.floor((p[1] + q[1]) / 12);
    let sum = 0;
    for (const c of out) {
      if (sum >= cap) break;
      // Where many have passed over the same ground, the first few passes stand for the rest.
      let over = 0;
      for (let i = 1; i < c.pts.length; i++) if ((worn.get(cell(c.pts[i - 1], c.pts[i])) || 0) > 14) over++;
      if (over > (c.pts.length - 1) * 0.5) continue;
      for (let i = 1; i < c.pts.length; i++) { const k = cell(c.pts[i - 1], c.pts[i]); worn.set(k, (worn.get(k) || 0) + Math.hypot(c.pts[i][0] - c.pts[i - 1][0], c.pts[i][1] - c.pts[i - 1][1])); }
      sum += c.len; kept.push(c);
    }
    return kept.sort((p, q) => q.pts[q.pts.length - 1][2] - p.pts[p.pts.length - 1][2]);
  }

  /** Round off the corners of a path, keeping its ends. */
  function ease(pts) {
    for (let pass = 0; pass < 2 && pts.length > 2; pass++) {
      const o = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], at = (k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
        if (i > 0) o.push(at(0.25));
        if (i < pts.length - 2) o.push(at(0.75));
      }
      o.push(pts[pts.length - 1]);
      pts = o;
    }
    return pts;
  }

  /** Lay one path down as ruts. Returns the run, left open. */
  function rut(c, gauge, width, end) {
    let pts = c.pts.slice();
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (len < 8) return null;
    if (end) {
      const e = pts[pts.length - 1], d = Math.hypot(end.x - e[0], end.z - e[1]);
      const b = pts[Math.max(0, pts.length - 3)], bx = e[0] - b[0], bz = e[1] - b[1], bl = Math.hypot(bx, bz) || 1;
      const along = (bx * end.d.x + bz * end.d.z) / bl;
      const off = Math.abs((end.x - e[0]) * -bz + (end.z - e[1]) * bx) / bl, fore = ((end.x - e[0]) * bx + (end.z - e[1]) * bz) / bl;
      if (d < 12 && along > 0.6 && fore > -1.5 && off < 2 + Math.max(0, fore) * 0.6) { if (d < 3 && pts.length > 2) pts.pop(); pts.push([end.x, end.z, e[2]]); } else end = null;
    }
    pts = ease(pts);
    const run = [null, null];
    const pose = (x, z, dx, dz) => { const l = Math.hypot(dx, dz) || 1; return { x, z, d: { x: dx / l, z: dz / l } }; };
    let a = pose(pts[0][0], pts[0][1], pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], q = pts[i + 1], seg = Math.hypot(p[0] - a.x, p[1] - a.z);
      if (seg < 1.2 && q) continue;
      if (seg < 0.3) continue;
      let dx = p[0] - a.x, dz = p[1] - a.z;
      if (q) { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; dx = dx / seg + (q[0] - p[0]) / l; dz = dz / seg + (q[1] - p[1]) / l; }
      else if (end) { dx = end.d.x; dz = end.d.z; }
      const b = pose(p[0], p[1], dx, dz);
      const n = Math.ceil(seg / 2.4), from = a;
      for (let k = 1; k <= n; k++) {
        const f = k / n, m = k === n ? b : pose(from.x + (b.x - from.x) * f, from.z + (b.z - from.z) * f, from.d.x + (b.d.x - from.d.x) * f, from.d.z + (b.d.z - from.d.z) * f);
        kit.rut(a, m, gauge, width, run, p[2]);
        a = m;
      }
    }
    stats.trail += len;
    return { run, a, joined: !!end };
  }

  function gaugeOf(k, units) {
    if (k.gauge) return k;
    let info = null;
    for (const v of units.values()) if (v.u && v.u.type === k.type && v.u.owner === k.owner && v.info && v.info.tread) { info = v.info; break; }
    if (!info && D.FPModels && D.FPWW1 && D.FPWW1.has(k.type) && D.FPModels.hasUnit(k.type, k.owner, false)) info = D.FPModels.unit(k.type, k.owner, false).userData;
    if (info) { k.gauge = info.tread; k.width = info.treadW; return k; }
    const w = D.Crash.size(k.type)[1];
    return { gauge: w * 0.72, width: w * 0.36 };
  }

  function layTrails(game, me) {
    const t0 = now(), units = S.H.units, list = chooseTrails(game, me), last = new Map();
    for (const c of list) last.set(c.id, c);
    const moved = new Map();
    for (const r of S.H.remains) if (r.restored && r.v.u) moved.set(r.v.u.id, { x: r.v.obj.position.x, z: r.v.obj.position.z, d: D.FPFrame.dir(r.v.hull) });
    own(() => {
      for (const c of list) {
        if (D.FPWW1 && D.FPWW1.has && !D.FPWW1.has(c.kind.type)) continue;
        const k = gaugeOf(c.kind, units), v = last.get(c.id) === c ? units.get(c.id) : null;
        let end = null;
        if (v && v.obj.visible && v.parts && v.parts.mounts && (!v.mark || (!v.mark.run[0] && !v.mark.run[1]))) end = { x: v.obj.position.x, z: v.obj.position.z, d: D.FPFrame.dir(v.hull) };
        else if (last.get(c.id) === c) end = moved.get(c.id) || null;
        const got = rut(c, k.gauge, k.width, end);
        if (!got) continue;
        // A hull still standing at the end of its path carries the same ruts on.
        if (got.joined && v) v.mark = { x: got.a.x, z: got.a.z, d: got.a.d, run: got.run };
        else if (!got.joined) kit.fx.endTracks(got.run);
      }
    });
    if (list.length) kit.rutsDone();
    stats.trailMs = now() - t0;
  }

  // ---------- effects ----------
  /** Called once by js/fp/effects.js with the parts this needs. */
  function lend(fx, o) {
    const C = o.craters, add = C.add;
    let asked0 = false, rutsAsked = false, laying = false;
    const ground = () => { const v = o.view(); return v.under && v.ground ? v : null; };
    C.add = function (x, z, r, cell, g, age) {
      if (!laying && S && L && ground()) dig(x / M, z / M, 1, clock(L.game), r, cell);
      return add.apply(C, arguments);
    };
    const churn = fx.churn;
    fx.churn = function (list) {
      if (L && list && list.length) for (const P of list) {
        const r = P.erase != null ? P.erase : P.r * 1.8 * Math.min(1, (P.churn || 0) * 1.5);
        if (r > 1 && (L.pits.length || L.wrecks.length)) {
          const was = wiped.get(P);
          if (was && Math.abs(was.x - P.x) + Math.abs(was.z - P.z) < 1.5 && Math.abs(was.r - r) < 1 && L.tick - was.tick < 20) continue;
          wiped.set(P, { x: P.x, z: P.z, r, tick: L.tick });
          erase(P.x / M, P.z / M, r / M);
        }
      }
      return churn.apply(fx, arguments);
    };
    if (o.fuel) {
      // In a crowd of restored fires the lesser tongues and lobes are drawn as from farther off.
      const draw = o.fuel.draw;
      o.fuel.draw = (F, dt, cam, size, lean, detail, out) => draw(F, dt, cam, size, lean, F.r.ease ? detail * (1 - 0.75 * F.r.ease) : detail, out);
    }
    const burnt = () => (C.burnt && D.FPBurnGround && !D.FPBurnGround.off ? D.FPBurnGround.sys : null);
    kit = {
      THREE: o.THREE, fx,
      bakes: { craters: C, ruts: o.marks && o.marks.deep },
      ahead() {
        if (asked0 || api.noAhead) return;
        asked0 = true;
        C.prepare();
        if (D.FPBlastFire) D.FPBlastFire.load(o.THREE);
      },
      aheadRuts() {
        if (rutsAsked || api.noAhead || api.noRuts) return;
        rutsAsked = true;
        if (o.marks && o.marks.deep) o.marks.deep.prepare();
      },
      rutsOn: () => !api.noRuts && !!o.ruts && o.ruts.on && !!ground(),
      rutsReady: () => !o.marks.deep || !!o.marks.deep.U.rA.value,
      rut(a, b, gauge, width, run, age) {
        const U = o.marks.U.time, was = U.value;
        U.value = was - age;
        try { o.layRuts(a, b, gauge, width, run); } finally { U.value = was; }
      },
      rutsDone() { o.marks.update(1, 0); },
      pitsReady: () => C.ready !== false,
      burnReady: () => !burnt() || burnt().ready,
      smokeReady: () => !o.columns || (D.FPColumn && D.FPColumn.off) || o.columnOn(),
      dig(c) {
        const v = ground();
        if (!v) return false;
        const B = o.BEDS[v.under(c.x, c.z)] || o.BEDS.sand;
        laying = true;
        try {
          own(() => C.add(c.x, c.z, c.p.r || B.size * c.p.s * 0.95, c.p.cell >= 0 ? c.p.cell : B.cell === 0 ? (rnd() < 0.5 ? 0 : 1) : B.cell, v.ground, Math.max(0.3, c.age)), c.p.seed);
        } finally { laying = false; }
        return true;
      },
      settle() { const v = ground(); if (v) C.update(0.6, v.cam); },
      burn(r) {
        const v = ground(), sys = burnt();
        if (!v || !sys) return false;
        const f = D.FPBurnGround.fit(r), c = sys.add(f, v.ground, v.under(f.x, f.z));
        c.t -= r.age;
        return true;
      },
      smoke(list) { const v = ground(); if (v && list.length) own(() => kindle(fx, o, v, list)); },
      share(list) { const v = ground(); if (v) share(list, v.cam, 0.3); },
    };
    return kit;
  }
  const wiped = new WeakMap();

  /** Carry one puff of smoke on by `secs`, as the smoke pool would. */
  function carry(p, secs, W) {
    const n = Math.ceil(secs / 0.5), dt = secs / n, drag = Math.exp(-p.drag * dt);
    for (let i = 0; i < n; i++) {
      p.age += dt;
      p.vx *= drag; p.vz *= drag;
      p.vy = p.vy * drag - p.grav * dt + p.rise * dt;
      const up = Math.max(0, Math.min(1, (p.y - p.g) / 12));
      const blow = p.blow * (0.25 + 0.75 * Math.min(1, p.age / 1.2)) * (0.6 + up * 0.7);
      p.x += (p.vx + W.x * blow) * dt; p.y += p.vy * dt; p.z += (p.vz + W.z * blow) * dt;
      p.rot += p.spin * dt;
    }
  }

  /**
   * Many columns standing close by are the dearest thing laid out here. Beyond a budget
   * every other parcel melts into its neighbours once clear of the fire, and
   * js/fp/column.js gives those the smoke it carried. The nearest fire keeps the most
   * of its detail. `ease` moves toward the new share gently once the wrecks stand.
   */
  function share(list, cam, ease) {
    let load = 0, first = null, fd = Infinity;
    for (const r of list) {
      if (r.out) continue;
      const p = r.v.obj.position, d = Math.hypot(p.x - cam.x, p.z - cam.z), hot = heatAt(r.age) > 0.5;
      // What a column costs goes with how much of the view it fills.
      load += Math.max(0.15, Math.min(1.5, 35 / Math.max(10, d))) * (hot ? 1 : 0.6);
      if (hot && d < fd) { fd = d; first = r; }
    }
    const s = Math.max(1, Math.min(T.space, load / T.columns));
    for (const r of list) {
      const want = (T.space > 1 ? (s - 1) / (T.space - 1) : 0) * (r === first ? 0.6 : 1);
      r.ease = ease && r.ease != null ? r.ease + (want - r.ease) * ease : want;
    }
    return s;
  }

  /** Light the fires of wrecks already burning and raise the smoke they would have given off. */
  function kindle(fx, o, v, list) {
    const cam = v.cam, W = o.wind, puffs = o.smoke.list;
    const gust = 1 + Math.min(0.6, Math.hypot(W.x, W.z) / 20);
    const joined = !!o.columns && o.columnOn();
    const cols = [];
    share(list, cam);
    for (const r of list) {
      const p = r.v.obj.position, far = Math.hypot(p.x - cam.x, p.z - cam.z), k = heatAt(r.age);
      if (o.fires && far < 160) { const F = o.fires.feed(r, k); if (F) F.on = 1; }
      const span = Math.min(SMOKE, r.age);
      // The plain puffs, which the inset shows.
      for (let back = span; back > 0.05;) {
        const kb = heatAt(r.age - back), s = r.spots[rnd() < 0.65 ? 0 : 1];
        const n0 = puffs.length;
        fx.burn(s.x, s.y, s.z, kb, r);
        let keep = n0;
        for (let i = n0; i < puffs.length; i++) {
          const q = puffs[i];
          if (q.life <= back) continue;
          carry(q, back, W);
          puffs[keep++] = q;
        }
        puffs.length = keep;
        back += -((far < 120 ? 0.16 + (1 - kb) * 0.2 : 0.4) / gust);
      }
      const s = r.spots[0];
      fx.burn(s.x, s.y, s.z, k, r);
      r.emit = 0.1 + rnd() * 0.2;
      if (joined && o.columns.cols.has(r)) cols.push({ r, C: o.columns.cols.get(r), span });
    }
    if (o.fires) for (let i = 0; i < 8; i++) o.fires.update(0.1, cam);
    if (cols.length) {
      const out = o.fires.items, step = 0.2;
      let most = 0;
      for (const c of cols) { most = Math.max(most, c.span); o.columns.cols.delete(c.r); }
      const held = out.length;
      for (let back = most; back > 1e-6; back -= step) {
        for (const c of cols) {
          if (c.span < back - step) continue;
          o.columns.cols.set(c.r, c.C);
          c.C.fed = 0; c.C.k = heatAt(c.r.age - back);
        }
        out.length = held;
        o.columns.update(step, cam);
      }
      out.length = held;
      for (const c of cols) { o.columns.cols.set(c.r, c.C); c.C.fed = 0; c.C.k = heatAt(c.r.age); }
    }
  }

  // ---------- the tank view ----------
  function tilt(terrain, x, z, h, len) {
    const c = Math.cos(h), s = Math.sin(h), a = len / 2, w = len / 4, at = terrain.heightAt;
    return { pitch: Math.atan2(at(x + c * a, z + s * a) - at(x - c * a, z - s * a), len), roll: Math.atan2(at(x - s * w, z + c * w) - at(x + s * w, z - c * w), len / 2) };
  }

  /** Stand one wreck up in the pose js/fp/view.js would have left it in. */
  function build(H, c, broken) {
    const THREE = H.THREE, w = c.w, F = D.FPFrame, terrain = H.terrain;
    return own(() => {
      const obj = D.FPModels.unit(w.type, w.owner, false);
      obj.rotation.order = 'YXZ';
      const parts = D.FPModels.parts(obj);
      if (!parts.mounts) return null;
      const info = obj.userData;
      D.FPWW1.vary(obj, w.id);
      const u = { id: w.id, type: w.type, owner: w.owner, x: c.x / M, y: c.z / M, facing: w.h, hp: 0, hpMax: 1 };
      const v = { u, obj, parts, info, ring: { visible: false }, driven: false, hull: w.h, aim: w.aim, roll: 0, tilt: 0, walk: 0, kick: 0, shadow: true, dust: 0, gunZ: parts.gun ? parts.gun.position.z : 0, drive: null };
      const g = tilt(terrain, c.x, c.z, w.h, info.len);
      v.tilt = g.pitch; v.roll = g.roll;
      obj.position.set(c.x, terrain.heightAt(c.x, c.z), c.z);
      obj.rotation.set(g.pitch, F.yaw(w.h), g.roll);
      D.FPWW1.aim(parts.mounts, F.angleDiff(F.yaw(w.h), F.yaw(w.aim)), 0, null);
      H.scene.add(obj);
      const r = { v, man: false, age: c.age, left: c.left, y: obj.position.y, fall: 0, emit: 0, sink: 0, out: 0, bang: Infinity, restored: true };
      if (D.FPLightKit) D.FPLightKit.fit(THREE, obj);
      if (D.FPTankKit) D.FPTankKit.restore(THREE, obj, w.id);
      D.FPWW1.wreck(obj);
      obj.rotation.z += (rnd() - 0.5) * 0.12;
      obj.rotation.x -= rnd() * 0.05;
      r.y -= info.height * 0.12;
      const pose = w.pose;
      if (pose) { obj.rotation.x = pose.rx; obj.rotation.z = pose.rz; if (Math.hypot(pose.x - c.x, pose.z - c.z) < 0.01) r.y = pose.y; }
      obj.position.y = r.y;
      obj.updateMatrixWorld(true);
      const sc = obj.scale.x;
      r.spots = [[0, info.height * 0.72, info.len * 0.15], [v.info.half * 0.4, info.height * 0.6, -info.len * 0.15]].map((s) => new THREE.Vector3(...s).divideScalar(sc).applyMatrix4(obj.matrixWorld));
      if (broken && D.FPHulk) {
        try { D.FPHulk.make(THREE, obj, (x, z) => terrain.heightAt(x, z), w.id); } catch (e) { /* the plain hull will do */ }
      }
      if (pose && pose.mounts && pose.mounts.length === parts.mounts.length) parts.mounts.forEach((m, i) => {
        const q = pose.mounts[i];
        m.t.rotation.order = q.order;
        m.t.position.fromArray(q.tp); m.t.rotation.set(q.tr[0], q.tr[1], q.tr[2], q.order);
        m.gun.rotation.set(q.gr[0], q.gr[1], q.gr[2]);
      });
      obj.updateMatrixWorld(true);
      // Settled and burnt to its age from the first frame, with nothing thrown about.
      if (D.FPScorch) D.FPScorch.step(r, Infinity);
      w.r = r;
      return r;
    }, w.id);
  }

  /** The tank view has opened. Things are laid out on its first frame, once hulls have found their places. */
  function enter(game, me, H) {
    if (!record(game)) return;
    watch(game);
    chores.length = 0; chore = null; asked.clear();
    trace(clock(game));
    S = { H, me, due: true, pits: null, burns: null, smokes: null, waited: 0, look: 0 };
    for (const w of L.wrecks) w.r = null;
  }

  function lay(game, me) {
    const t0 = now(), H = S.H;
    stats.wrecks = stats.pits = stats.refused = stats.nudged = stats.trail = stats.trailMs = 0;
    const have = H.remains.filter((r) => !r.man && !r.out).length;
    const picks = choose(game, me, H.units, Math.max(0, KEEP - have));
    const px = me.x * M, pz = me.y * M;
    const made = [];
    // Nearest first, so that any saving falls on the farthest.
    for (const c of picks.slice().sort((a, b) => Math.hypot(a.x - px, a.z - pz) - Math.hypot(b.x - px, b.z - pz))) {
      const d = Math.hypot(c.x - px, c.z - pz);
      let r = null;
      try { r = build(H, c, d < T.hulk && (d < 45 || now() - t0 < T.budget)); } catch (e) { warn(e); }
      if (r) made.push(r);
    }
    S.made = made.slice();
    made.sort((a, b) => b.age - a.age);
    H.remains.unshift(...made);
    if (made.length && D.FPWrecks) D.FPWrecks.sync(game, me, H.remains);
    stats.wrecks = made.length;
    if (kit) {
      S.trails = kit.rutsOn();
      S.pits = choosePits(game, me);
      S.burns = made.slice();
      S.smokes = made.slice();
      dress(0);
    }
    stats.ms = now() - t0;
  }

  /** Craters, burnt ground and smoke, each as soon as what it is drawn with has loaded. */
  function dress(dt) {
    S.waited += dt;
    if (S.trails && kit.rutsReady()) { S.trails = false; layTrails(L.game, S.me); }
    if (S.pits && (!S.pits.length || kit.pitsReady())) {
      for (const c of S.pits) if (kit.dig({ x: c.x, z: c.z, age: c.age + S.waited, p: c.p })) stats.pits++;
      if (S.pits.length) kit.settle();
      S.pits = null;
    }
    if (S.burns && (!S.burns.length || kit.burnReady())) {
      for (const r of S.burns) if (!r.out && r.v.obj.parent) kit.burn(r);
      if (S.burns.length) kit.settle();
      S.burns = null;
    }
    if (S.smokes && (!S.smokes.length || kit.smokeReady() || S.waited > 1.5)) {
      kit.smoke(S.smokes.filter((r) => !r.out && r.v.obj.parent));
      S.smokes = null;
    }
  }

  /** Keep the record true to the wrecks standing in the tank view. */
  function follow(game, last) {
    if (!S || !L) return;
    const t = clock(game), live = S.H.remains;
    for (const r of live) {
      if (r.man || !r.v || !r.v.u) continue;
      let w = r.kept;
      if (w === undefined) {
        w = r.kept = L.wrecks.find((q) => q.id === r.v.u.id) || null;
        if (w) {
          const p = r.v.obj.position;
          w.r = r; w.shown = true; w.exact = true;
          w.x = p.x / M; w.y = p.z / M; w.h = r.v.hull; w.aim = r.v.aim != null ? r.v.aim : r.v.hull;
          w.t = t - r.age;
        }
      }
      if (!w) continue;
      w.end = r.out && r.left >= 3 ? t : t + r.left;
      if (last) {
        const o = r.v.obj, rest = r.scorch && r.scorch.rest;
        const still = !(r.scorch && r.scorch.moving);
        w.pose = { x: o.position.x, z: o.position.z, y: r.y, rx: rest ? rest.x : o.rotation.x, rz: rest ? rest.z : o.rotation.z,
          mounts: still && o.broken ? r.v.parts.mounts.map((m) => ({ order: m.t.rotation.order, tp: m.t.position.toArray(), tr: [m.t.rotation.x, m.t.rotation.y, m.t.rotation.z], gr: [m.gun.rotation.x, m.gun.rotation.y, m.gun.rotation.z] })) : null };
        if (r.craterRide && D.FPCraterRide) D.FPCraterRide.forget(r, w.pose);
      }
    }
    // One that has gone from the view stays gone.
    for (const w of L.wrecks) if (w.r && !live.includes(w.r)) { w.end = t; w.r = null; }
  }

  /** Once a frame in the tank view, after hulls have moved and before remains are updated. */
  function frame(game, me, dt) {
    if (!S || !L || L.game !== game) return;
    S.me = me;
    try {
      if (S.due) { S.due = false; lay(game, me); follow(game, false); return; }
      if (S.pits || S.burns || S.smokes || S.trails) dress(dt);
      if ((S.look -= dt) <= 0) {
        S.look = 0.5; follow(game, false);
        if (kit && S.made && S.made.length) { S.made = S.made.filter((r) => r.v.obj.parent); kit.share(S.made); }
      }
    } catch (e) { warn(e); S.pits = S.burns = S.smokes = null; S.trails = false; }
  }

  /** Before the remains of any view are cleared away. */
  function leave(game, remains) {
    if (!L || L.game !== game) { S = null; return; }
    if (S) {
      if (!S.due) { follow(game, true); trace(clock(game)); }
      S = null;
    } else {
      // What was seen from above or from the air comes back where it was drawn.
      for (const r of remains || []) {
        if (r.man || r.out || !r.v || !r.v.u) continue;
        const w = L.wrecks.find((q) => q.id === r.v.u.id);
        if (!w || w.exact) continue;
        const p = r.v.obj.position;
        if (Math.hypot(p.x / M - w.x, p.z / M - w.y) < 3) { w.x = p.x / M; w.y = p.z / M; }
        if (r.v.hull != null) w.h = r.v.hull;
        if (r.v.aim != null) w.aim = r.v.aim;
        w.shown = true;
      }
    }
    for (const w of L.wrecks) w.r = null;
    L.wrecks = L.wrecks.filter((w) => clock(game) < w.end);
  }

  let warned = false;
  function warn(e) { if (!warned) { warned = true; console.warn('battlefield remains skipped', e); } }

  const api = (D.FPAftermath = {
    off: false, noAhead: false, noRuts: false, RUT_MOST, timing: false, T, stats, LIFE, KEEP, PITS, PIT_LIFE, LOG_WRECKS, LOG_PITS,
    watch, enter, frame, leave, lend, share, choose, choosePits, chooseTrails, erase, reset, heatAt,
    log: () => L,
    bakes: () => (kit ? kit.bakes : null),
    count: () => ({ wrecks: L ? L.wrecks.length : 0, pits: L ? L.pits.length : 0, trail: L ? Math.min(TRAIL, L.laid) : 0 }),
  });
})(typeof window !== 'undefined' ? window : globalThis);
