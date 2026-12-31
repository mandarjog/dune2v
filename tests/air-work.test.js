'use strict';
// The flight modules of a crowded battle skip work that cannot change the result. Counts work, not time.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');
for (const f of ['airtraffic', 'airpivot', 'detour', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'airtrigger', 'airabout', 'airapart', 'airway']) require('../js/fp/' + f + '.js');

function airBench(D, scale, count) {
  const DT = 1 / 30, L = D.AirFight.logic, views = new Map(), hulls = [], squads = [], remains = [];
  const game = D.Game.create(); D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false }); game.units = []; game.fx = []; game.projectiles = []; game.tick = 1; game.map.tiles.fill(D.config.terrain.SAND); D.Map.rebuildBlocked(game);
  const W = { gaps: 0, wayStones: 0, berthStones: 0, apartStones: 0, apartRoom: 0, sinks: 0, faces: 0, pivotTrig: 0, friendReads: 0, trigHulls: 0, aboutHulls: 0 };
  let who = '';
  const undo = [];
  const wrap = (o, k, f) => { const g = o[k]; o[k] = f(g); undo.push(() => { o[k] = g; }); };
  const as = (o, k, name) => wrap(o, k, (g) => function (...a) { const w = who; who = name; try { return g.apply(this, a); } finally { who = w; } });
  if (count) {
    wrap(D.AirBerth.kit, 'gap', (g) => (H, x, z, s) => { W.gaps++; return g(H, x, z, s); });
    wrap(D.AirBerth.kit, 'room', (g) => (l, x, z, s, m) => { if (who === 'apart') W.apartRoom++; return g(l, x, z, s, m); });
    wrap(D.AirBerth.kit, 'about', (g) => (x, z, r, out) => {
      g(x, z, r, out);
      if (who === 'trig' || who === 'about') for (const H of out) if (!H.watched) {
        let c = H.c; H.watched = true;
        Object.defineProperty(H, 'c', { get() { if (who === 'trig') W.trigHulls++; else if (who === 'about') W.aboutHulls++; return c; }, set(v) { c = v; }, configurable: true });
      }
      return out;
    });
    wrap(D.FPDetour, 'room', (g) => (l, x, z, m) => { if (who === 'way') W.wayStones += l.length; else if (who === 'apart') W.apartStones += l.length; else if (who === 'berth') W.berthStones += l.length; return g(l, x, z, m); });
    wrap(D.Crash, 'sink', (g) => (a, b, c, d, e, f) => { if (who === 'traffic') W.sinks++; return g(a, b, c, d, e, f); });
    wrap(D.Crash, 'face', (g) => (b, h) => { if (who === 'traffic') W.faces++; return g(b, h); });
    wrap(Math, 'cos', (g) => (a) => { if (who === 'pivot') W.pivotTrig++; return g(a); });
    as(D.AirTraffic, 'frame', 'traffic'); as(D.AirTraffic, 'step', 'traffic');
    as(D.FPDrive, 'step', 'drive'); as(D.AirPivot, 'step', 'pivot'); as(D.AirBerth, 'frame', 'berth'); as(D.AirBerth, 'squad', 'berth');
    for (const k of Object.keys(D.AirWay)) if (typeof D.AirWay[k] === 'function') as(D.AirWay, k, 'way');
    for (const k of ['squad', 'steer', 'stand', 'end', 'wake']) as(D.AirApart, k, 'apart');
    for (const k of ['squad', 'take', 'update', 'face']) as(D.AirTrigger, k, 'trig');
    for (const k of ['stride', 'turn', 'pace', 'paced']) as(D.AirAbout, k, 'about');
  }
  const keep = { loop: D.Loop, rounds: D.FPAirRounds, roll: D.AirRollout };
  D.Loop = { game };
  D.AirRollout = null;
  D.FPAirRounds = { squadOf: (v) => (v && v.S) || null, chestOf: (v, T, k) => ({ x: v.obj.position.x + T.Q.men[k].ox, y: 1, z: v.obj.position.z + T.Q.men[k].oz }) };
  const host = { cam: () => ({}), ground: () => 0, burst: () => true, loose() {}, drop() {} };
  D.AirBerth.leave(); L.reseed(7); D.AirTrigger.leave(); D.AirTrigger.reseed(3); D.AirTrigger.bind(host); D.AirAbout.reset(); D.AirPivot.enter();
  let seed = 11; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const stones = [];
  for (let i = 0; i < 160 * scale; i++) stones.push({ x: 270 + rnd() * 90, z: 270 + rnd() * 70 * scale, a: 0.4 + rnd(), b: 0.3 + rnd() * 0.6, yaw: rnd() * 3 });
  const rocks = D.FPDetour.field('air', stones);
  let id = 1;
  for (let i = 0; i < 24 * scale; i++) {
    const owner = i % 2 ? 'enemy' : 'player', x = 300 + (i % 6) * 7 + rnd() * 2, z = 285 + Math.floor(i / 6) * 8 + rnd() * 2, heading = (i % 2) * Math.PI + rnd() * 0.5;
    const u = D.Entities.createUnit(game, 'combatTank', owner, x / 10, z / 10); u.id = id++; u.facing = heading; u.weapon.cooldownLeft = 3;
    const mounts = [{ arc: [0.9, 0.9], t: {} }, { arc: [-0.9, 0.9], t: {} }];
    const drive = D.FPDrive.create(x, z, heading);
    const v = { u, parts: { mounts, fixed: true, turret: mounts[0].t }, hull: heading, aim: heading, drive, info: { len: 7 }, obj: { visible: true, position: { x, z }, rotation: { y: 0 } },
      airRide: { drive, on: null, held: false, hurry: 0 }, driveOpts: { type: 'combatTank', top: 10, travel: false, ahead: null, left: 0, face: null, crowd: null, free: () => true },
      go: i % 3 === 0, vx: i % 2 ? -6 : 6, x, z, i };
    views.set(u.id, v); hulls.push(v);
  }
  for (let i = 0; i < 4 * scale; i++) remains.push({ man: false, sink: 0, v: { u: { type: 'combatTank', hp: 0, id: id++ }, hull: i, obj: { position: { x: 296 + i * 5, z: 280 + i * 11 } } } });
  const spots = [[-0.75, 0.25], [0.05, -0.55], [0.75, 0.4]];
  for (let i = 0; i < 20 * scale; i++) {
    const owner = i % 2 ? 'enemy' : 'player', x = (i % 2 ? 340 : 294) + rnd() * 6, z = 283 + (i >> 1) * 3.4, k = id++;
    const yaw = i % 2 ? Math.PI / 2 : -Math.PI / 2;
    const Q = { x, z, vx: 0, vz: 0, run: false, aim: 0, head: yaw, want: yaw, men: spots.map(([ox, oz], j) => ({ id: k * 3 + j, ox, oz, dx: 0, dz: 0, step: 0, yaw })) };
    const C = { s: 1.35, dead: -1, q: Q, owner, men: spots.map(() => ({ yaw: 0, k: 1 })) };
    const u = { id: k, type: 'infantry', owner, hp: 40, x: x / 10, y: z / 10, weapon: { cooldownLeft: 0.3 + (i % 5) * 0.1 } };
    const S = C.fight = L.enlist(C, Q, k);
    S.Q = Q; S.F = null;
    L.think(S, Q, u, 0, false, false, true, false, 1);
    for (const M of S.men) {
      const dr = (M.dr = new Float32Array(16));
      if (count) Object.defineProperty(M, 'drawn', { get() { if (who === 'trig') W.friendReads++; return dr; }, set() {}, configurable: true });
      else M.drawn = dr;
    }
    const v = { u, info: { infantry: true }, obj: { position: { x, y: 0, z }, visible: true, crowd: C }, driveOpts: {}, drive: null, C, Q, S, yaw, i };
    game.units.push(u); views.set(k, v); squads.push(v);
  }
  const F = new Float64Array(1), U = new Uint32Array(F.buffer);
  let a = 0x811c9dc5, b = 0x9747b28c, n = 0, jumps = 0;
  const add = (v) => { F[0] = v; a = Math.imul(a ^ U[0], 0x01000193); b = Math.imul(b ^ U[1], 0x5bd1e995); a = Math.imul(a ^ U[1], 0x01000193); b = Math.imul(b ^ U[0], 0x5bd1e995); };
  const prev = new Map();
  const put = (k, x, z) => { add(x); add(z); const p = prev.get(k); if (p && Math.hypot(x - p[0], z - p[1]) > 1.2) jumps++; prev.set(k, [x, z]); };
  const step = () => {
    n++; game.tick++;
    D.AirTraffic.frame(game, views, remains);
    for (const v of hulls) {
      const o = v.driveOpts;
      if (v.go) {
        v.x += v.vx * DT; o.travel = true; o.ahead = { x: v.x + v.vx * 5, z: v.z }; o.left = 40; o.face = null;
      } else {
        const f = v.u.facing + (n % 120 < 60 ? 2 : -2);
        v.aimAt = v.airRide.on = { x: v.u.x + Math.cos(f) * 3, y: v.u.y + Math.sin(f) * 3, hp: 10 }; o.face = f;
      }
      v.u.x = v.x / 10;
      D.AirTraffic.step(v.u, v.drive, v.x, v.z, DT, o);
      v.hull = v.drive.heading; v.obj.position.x = v.drive.x; v.obj.position.z = v.drive.z;
      put(v.u.id, v.drive.x, v.drive.z); add(v.hull);
    }
    D.AirFight.begin(null, null, null, () => 0);
    L.listen(game, n * DT);
    for (const v of squads) {
      const Q = v.Q, S = v.S, run = v.i % 5 !== 0 && n < 120 + (v.i % 4) * 10;
      Q.vx = run ? (v.i % 2 ? -5 : 5) : 0; Q.vz = 0; Q.run = run; Q.aim = run ? 0 : 1;
      Q.x += Q.vx * DT; v.obj.position.x = Q.x; v.u.x = Q.x / 10;
      const fired = (v.u.weapon.cooldownLeft -= DT) <= 0;
      if (fired) v.u.weapon.cooldownLeft = 1;
      D.AirBerth.squad(v.C, Q, DT, rocks);
      L.think(S, Q, v.u, DT, run, !run, false, false, 1);
      D.AirTrigger.drawn(S, v);
      Q.men.forEach((P, i) => {
        const M = S.men[i], x = Q.x + P.ox + P.dx + M.ex + M.sx, z = Q.z + P.oz + P.dz + M.ez + M.sz;
        M.dr[12] = x; M.dr[14] = z;
        put(v.u.id * 3 + i + 1000, x, z); add(M.yaw);
        add(D.AirBerth.stoneCost(x, z, 0.6, 0.8));
      });
      if (fired) {
        const t = squads[v.i ^ 1], B = { src: v, kind: 'bullet', mine: true, trigMan: 0, man: { x: t.Q.x, y: 1, z: t.Q.z } };
        D.AirTrigger.take(B, S, t, { x: t.Q.x, y: 1, z: t.Q.z }, 0.2, host);
        add(B.trig === undefined ? -2 : B.trig);
      }
      if (S.trig) { add(S.trig.spare); add(S.trig.shut ? 1 : 0); }
    }
    D.AirShock.end(DT); D.AirTrigger.end(DT); D.AirTrigger.update(DT);
    return (a >>> 0).toString(16) + (b >>> 0).toString(16);
  };
  const end = () => {
    while (undo.length) undo.pop()();
    D.AirBerth.leave(); D.AirPivot.leave(); D.AirFight.leave();
    D.Loop = keep.loop; D.FPAirRounds = keep.rounds; D.AirRollout = keep.roll;
  };
  return { step, end, W, jumps: () => jumps, hulls, squads, game, views, remains };
}

describe('work done by the flight modules in a crowded battle', () => {
  let B, W, plans, apart, lines, faults;
  before(() => {
    B = airBench(D, 1, true);
    for (let i = 0; i < 110; i++) B.step();
    W = B.W; plans = D.AirWay.stats().plans; apart = Object.assign({}, D.AirApart.stats); lines = D.AirTrigger.stats.lines;
    faults = D.AirWay.stats().faults + D.AirPivot.stats().faults;
  });
  after(() => B.end());
  const below = (k, most) => assert.ok(W[k] < most, `${k}: ${W[k]} is not below ${most}`);

  it('still plans ways, keeps men apart and looks along lines of fire', () => {
    assert.ok(plans > 150, 'plans ' + plans);
    assert.ok(apart.aside > 10);
    assert.ok(lines > 1000);
    assert.equal(faults, 0);
    assert.equal(B.jumps(), 0);
  });
  it('airway measures hulls and stones only where they can matter', () => {
    below('gaps', 620000);
    below('wayStones', 1500000);
  });
  it('airberth scans only the stones near a lane or a spot', () => below('berthStones', 40000));
  it('airapart asks for room only when it can change the choice', () => {
    below('apartRoom', 14000);
    below('apartStones', 200000);
  });
  it('airtraffic skips distant hulls and unchanged headings', () => {
    below('sinks', 40000);
    below('faces', 4000);
  });
});

describe('hull queries of airberth', () => {
  let L, reads;
  before(() => {
    const hulls = [];
    for (let i = 0; i < 12; i++) hulls.push({ x: 300 + i * 3, z: 300 + (i % 3) * 6, h: 0.3 * i, sp: 8, type: 'combatTank', wreck: false });
    D.AirBerth.set(hulls);
    L = D.AirBerth.kit.about(315, 305, 40, []).map((H) => {
      const c = H.c, copy = Object.assign({}, H);
      Object.defineProperty(copy, 'c', { get() { reads++; return c; } });
      return copy;
    });
    reads = 0;
  });
  after(() => D.AirBerth.leave());

  it('gives the same answers with fewer exact tests', () => {
    const K = D.AirBerth.kit;
    let seed = 3; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const want = [], got = [], Q = [];
    for (let i = 0; i < 300; i++) Q.push([290 + rnd() * 55, 290 + rnd() * 30, 290 + rnd() * 55, 290 + rnd() * 30]);
    for (const [x, z, x1, z1] of Q) {
      let m = 1;
      for (const H of L) {
        if (x > H.x1 + m || x < H.x0 - m || z > H.z1 + m || z < H.z0 - m) continue;
        const g = K.gap(H, x, z, false);
        if (g < m) m = g;
      }
      want.push(m, L.every((H) => K.enters(H, x, z, (x1 - x) * 0.2, (z1 - z) * 0.2, 0.3) >= 1));
    }
    const all = reads;
    reads = 0;
    for (const [x, z, x1, z1] of Q) got.push(K.room(L, x, z, false, 1), K.open(L, x, z, x + (x1 - x) * 0.2, z + (z1 - z) * 0.2, 0.3));
    assert.deepEqual(got, want);
    assert.ok(reads < all * 0.4, `${reads} exact tests of ${all}`);
  });
  it('forgets hulls that are gone', () => {
    D.AirBerth.set([]);
    assert.equal(D.AirBerth.kit.about(315, 305, 40, []).length, 0);
    assert.equal(D.AirBerth.room(300, 300), 5);
    assert.equal(D.AirBerth.stoneCost(300, 300, 1, 0), 0);
  });
});

describe('off switches of the flight modules', () => {
  it('are kept and stop the work', () => {
    const mods = ['AirApart', 'AirPivot', 'AirWay', 'AirAbout', 'AirTrigger', 'AirShock', 'AirBerth', 'AirTraffic'];
    for (const m of mods) assert.equal(D[m].off, false, m);
    D.AirWay.off = D.AirApart.off = D.AirPivot.off = true;
    const B = airBench(D, 1, true), was = D.AirWay.stats().plans;
    try {
      for (let i = 0; i < 20; i++) B.step();
      assert.equal(D.AirWay.stats().plans - was, 0);
      assert.equal(D.AirPivot.stats().held, 0);
      assert.equal(B.W.wayStones, 0);
      assert.ok(B.W.berthStones > 0);
    } finally {
      B.end();
      D.AirWay.off = D.AirApart.off = D.AirPivot.off = false;
    }
  });
});
