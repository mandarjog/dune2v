'use strict';
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'scars', 'models', 'dress', 'works', 'machinery', 'rollout', 'ruins', 'airrollout', 'airroofs', 'airfacade', 'airwreck', 'airtraffic', 'detour', 'fall', 'airmen', 'airberth']) if (fs.existsSync(fp(f))) require(fp(f));
const R = D.AirRollout;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const DT = 0.05;
let THREE, scene, game, units, buildings, remains, camera, puffs, ctx;
const free = (x, z) => D.Map.isWalkable(game.map, Math.floor(x / 10), Math.floor(z / 10));

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE);
});

function factory(type, tx = 40, ty = 60) {
  const b = D.Entities.createBuilding(game, type, 'player', tx, ty, { complete: true });
  const obj = D.FPModels.building(type, 'player', b.tileW, b.tileH);
  obj.position.set((tx + b.tileW / 2) * 10, -0.3, (ty + b.tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  buildings.set(b.id, v);
  D.FPScars.sync(game, b, v, DT);
  return b;
}
function sync() {
  for (const b of game.buildings) {
    const v = buildings.get(b.id);
    if (!v) continue;
    D.FPScars.sync(game, b, v, DT);
    for (let i = 0; i < 200 && v.airRoof === undefined; i++) {
      D.AirRoofs.sync(THREE, b, v, game);
      if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
    }
    D.AirWreck.sync(THREE, b, v);
  }
}
function takeoff() {
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
  R.enter(THREE, ctx);
  sync();
}
function land() { D.AirWreck.leave(); R.leave(); D.AirRoofs.leave(); D.AirBerth.leave(); units.clear(); remains.length = 0; }
function viewOf(u) {
  let v = units.get(u.id);
  if (v) return v;
  const obj = new THREE.Group();
  obj.position.set(u.x * 10, 0, u.y * 10);
  v = { u, obj, hull: u.facing || 0, aim: u.facing || 0, info: { exhaust: [0, 3, 2], height: 3, len: 6 }, parts: { turret: {} } };
  units.set(u.id, v);
  return v;
}
const body = (b) => buildings.get(b.id).obj.children.find((c) => c.name === 'body');
const worn = (b) => body(b).children.map((o) => o.geometry);
const leaks = () => { let n = 0; scene.traverse((o) => { if (o.name === 'air-rollout' || (o.geometry && o.geometry.userData.airRollout)) n++; }); return n; };
function frame(dt = DT) {
  D.Game.tick(game, dt);
  R.begin(dt);
  D.AirTraffic.frame(game, units, remains);
  const live = new Set();
  for (const u of game.units) {
    live.add(u.id);
    if (D.config.units[u.type].kind !== 'vehicle') continue;
    const v = viewOf(u), x = u.x * 10, z = u.y * 10;
    if (!v.drive) { v.drive = D.FPDrive.create(x, z, v.hull); v.driveOpts = { type: u.type, free, avoid: null, face: null }; v.aimIn = 0; v.aimAt = null; }
    const s = v.drive, o = v.driveOpts;
    o.top = D.Orders.speedOf(game, u) * 10;
    D.FPDrive.route(o, u, null);
    D.AirTraffic.step(u, s, x, z, dt, o);
    v.hull = s.heading;
    v.aim = D.FPFrame.turnToward(v.aim, v.hull, 4 * dt);
    v.obj.position.set(s.x, v.apron ? v.apron(s.x, s.z) : 0, s.z);
  }
  for (const [id, v] of units) if (!live.has(id)) {
    R.gone(v);
    remains.push({ v, man: false, age: 0, left: 50, y: v.obj.position.y - 0.36, fall: 0, emit: 0, sink: 0, out: 0 });
    units.delete(id);
  }
  for (let i = remains.length - 1; i >= 0; i--) {
    const r = remains[i];
    r.age += dt; r.left -= dt;
    if (r.out) r.sink += dt / r.out;
    if (r.sink >= 1) remains.splice(i, 1);
  }
}
const run = (sec, fn) => { for (let i = 0; i < Math.round(sec / DT); i++) { frame(); if (fn) fn(i); } };
const build = (b, t) => { const u = D.Economy.spawnUnit(game, b, t); frame(); return u; };
const hull = (u) => units.get(u.id).drive;
const lag = (u) => Math.hypot(hull(u).x - u.x * 10, hull(u).z - u.y * 10);
const sunk = (a, b) => {
  const A = D.Crash.box(a.type, 1), B = D.Crash.box(b.type, 1), s = hull(a), t = hull(b);
  D.Crash.face(A, s.heading); D.Crash.face(B, t.heading);
  return Math.max(0, D.Crash.sink(A, s.x, s.z, B, t.x, t.z));
};
function meets(meshes, x, y, to) {
  const rc = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));
  for (const o of meshes) {
    o.updateMatrixWorld(true);
    const p = o.getWorldPosition(new THREE.Vector3());
    rc.set(new THREE.Vector3(p.x + x, p.y + y, p.z + 20), new THREE.Vector3(0, 0, -1));
    rc.far = 20 - to;
    if (rc.intersectObject(o, false).length) return true;
  }
  return false;
}
function watch(u) {
  const s = hull(u), top = D.config.units[u.type].speed * 10;
  let px = s.x, pz = s.z, ph = s.heading;
  return () => {
    const d = Math.hypot(s.x - px, s.z - pz);
    assert.ok(d < (top * 1.7 + 6) * DT + 0.05, 'no jump ' + d);
    if (d > 0.02 && R.has(u)) assert.ok(Math.abs(-(s.x - px) * Math.sin(s.heading) + (s.z - pz) * Math.cos(s.heading)) < 0.03, 'no sideways driving');
    assert.ok(Math.abs(D.FPFrame.angleDiff(ph, s.heading)) < 0.3, 'no snap of heading');
    px = s.x; pz = s.z; ph = s.heading;
  };
}
const sim = () => JSON.stringify(game.units.map((u) => [u.id, u.x, u.y, u.hp, u.facing]));

describe('vehicles driving out of factory gates seen from the ornithopter', () => {
  beforeEach(() => {
    assert.ok(R, 'js/fp/airrollout.js');
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    scene = new THREE.Scene(); units = new Map(); buildings = new Map(); remains = []; puffs = 0;
    camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
    camera.position.set(415, 25, 670);
    ctx = { game, camera, units, buildings, ground: () => 0, fx: { exhaust() { puffs++; }, airExhaust() { puffs++; } }, sees: () => true };
    R.off = false;
  });
  afterEach(() => { if (R) { R.off = false; land(); } });

  it('is loaded after airunload.js and hooked into flight', () => {
    assert.match(read('index.html'), /js\/fp\/airunload\.js"><\/script>\s*<script src="js\/fp\/airrollout\.js">/);
    const fly = read('js/fp/flyover.js');
    for (const k of ['enter', 'begin', 'gone', 'fall', 'leave']) assert.ok(fly.includes(`D.AirRollout.${k}(`), k);
    assert.ok(fly.indexOf('D.AirRollout.leave()') < fly.indexOf('D.AirRoofs.leave()'));
    assert.equal(read('js/fp/airahead.js').split('D.AirRollout.chores(').length, 3);
    for (const f of ['airtraffic', 'airberth', 'cmdunits', 'command', 'airshade', 'airfield']) assert.ok(read(`js/fp/${f}.js`).includes('D.AirRollout'), f);
    assert.ok(!/Math\.random\(\)|D\.rng|D\.Path|D\.Crash\.(bind|frame|crowd)/.test(read('js/fp/airrollout.js')));
  });

  it('is prepared in slices before takeoff without the tank view having run', () => {
    const b = factory('heavyFactory'), v = buildings.get(b.id), was = worn(b), out = [], probes = [];
    const r = Math.random; let calls = 0;
    const kit = D.FPRollout.kit, hall = kit.hall, warn = console.warn, failed = [];
    kit.hall = () => { throw new Error('x'); }; console.warn = () => {};
    try {
      R.chores(THREE, game, buildings, null, failed);
      let k = 0;
      while (!failed[0](0.5) && k++ < 5000);
      assert.ok(R.broken && !R.ready(b, v));
    } finally { kit.hall = hall; console.warn = warn; R.broken = false; }
    R.chores(THREE, game, buildings, null, out, (list, fn) => (ms) => { if (!fn(ms)) return false; probes.push(...list()); return true; });
    assert.equal(out.length, 1);
    let n = 0;
    while (!R.ready(b, v) && n++ < 5000) { if (out[0](0.5)) break; }
    assert.ok(n > 2, 'sliced');
    assert.ok(R.ready(b, v));
    assert.equal(probes.length, 3);
    assert.deepEqual(worn(b), was);
    assert.equal(leaks(), 0);
    takeoff(); frame();
    const spot = R.stats().onSpot;
    const u = D.Economy.spawnUnit(game, b, 'combatTank');
    R.begin(DT); D.AirTraffic.frame(game, units, remains);
    const w = viewOf(u); w.drive = D.FPDrive.create(u.x * 10, u.y * 10, 0); w.driveOpts = { type: u.type, free, top: 8 };
    D.FPDrive.route(w.driveOpts, u, null);
    Math.random = () => { calls++; return r(); };
    try { assert.ok(R.step(u, w.drive, u.x * 10, u.y * 10, DT, w.driveOpts)); for (let i = 0; i < 60; i++) { R.begin(DT); R.frame(game, units, remains); R.step(u, w.drive, u.x * 10, u.y * 10, DT, w.driveOpts); } } finally { Math.random = r; }
    assert.equal(calls, 0);
    assert.equal(R.stats().onSpot, spot);
  });

  for (const type of ['lightFactory', 'heavyFactory']) it(`drives every ${type} vehicle out and shuts the gate as it was`, () => {
    const b = factory(type), plain = worn(b);
    takeoff(); frame();
    const shut = worn(b);
    for (const kind of D.config.buildings[type].produces) {
      const u = build(b, kind), t = R.trip(u), G = R.gate(b.id), S = D.FPRollout.SIZE[kind];
      assert.ok(t && G, kind + ' ' + R.stats().last);
      assert.ok(t.m.z - t.cz < G.H.z, 'starts inside');
      assert.ok(G.grp.children.length <= 3);
      for (const x of [-S[0], 0.3, S[0]]) for (const y of [1.2, 2.2, 0.8 + S[3] * t.kIn]) assert.ok(!meets(body(b).children, x, y, G.H.back + 1), `${kind} way blocked at ${x},${y}`);
      assert.ok(units.get(u.id).apron(t.m.x, t.m.z) > 0.3, 'on the workshop floor');
      const step = watch(u);
      let most = 0;
      run(12, () => {
        step();
        const s = hull(u);
        if (s.z - t.cz - S[2] * t.kIn < G.H.z && s.z - t.cz + S[1] * t.kIn > G.H.z - 0.3) assert.ok(G.lift > S[3] * t.kIn, 'shutter clear');
        most = Math.max(most, G.open);
      });
      assert.equal(most, 1);
      assert.ok(!R.has(u));
      assert.ok(lag(u) < 8, kind + ' ' + lag(u));
      assert.equal(R.gate(b.id), null);
      assert.deepEqual(worn(b), shut);
      assert.ok(!units.get(u.id).apron && !units.get(u.id).airRoll);
      game.units = []; units.clear(); run(0.1);
    }
    assert.ok(puffs > 5);
    land();
    assert.deepEqual(worn(b), plain);
    assert.equal(leaks(), 0);
  });

  it('queues builds in a row and catches a trike ordered away at once', () => {
    const b = factory('heavyFactory'), l = factory('lightFactory', 46, 60);
    takeoff(); frame();
    const a = build(b, 'combatTank'), c = build(b, 'siegeTank');
    assert.ok(R.has(a) && R.has(c));
    assert.ok(R.trip(c).hidden);
    const t = build(l, 'trike');
    D.Orders.issue(game, [t.id], { type: 'move', x: 58, y: 72 });
    const wa = watch(a), wt = watch(t);
    run(12, () => { wa(); wt(); if (!hull(c).airHide) assert.ok(sunk(a, c) < 0.6); });
    assert.ok(!R.has(a) && !R.has(c) && !R.has(t));
    assert.ok(lag(t) < 9 && lag(c) < 9 && lag(a) < 9);
    game.units = []; units.clear(); run(0.1);
    const e = build(b, 'combatTank');
    D.Orders.issue(game, [e.id], { type: 'move', x: 44, y: 50 });
    const we = watch(e);
    run(14, we);
    assert.ok(!R.has(e), 'rounds the corner of its factory');
    assert.ok(lag(e) < 9);
  });

  it('drives round hulls parked before the gate', () => {
    const b = factory('heavyFactory');
    takeoff(); frame();
    const p = buildings.get(b.id).obj.position;
    const parked = [-6, 0, 6].map((x) => D.Entities.createUnit(game, 'combatTank', 'player', (p.x + x) / 10, (p.z + 20) / 10));
    run(1);
    const u = build(b, 'combatTank');
    assert.ok(R.has(u), R.stats().last);
    const w = watch(u);
    run(12, () => { w(); if (R.has(u)) for (const q of parked) assert.ok(sunk(u, q) < 0.6); });
    assert.ok(!R.has(u));
  });

  it('opens a damaged gate and lets a hull escape a destroyed factory', () => {
    const b = factory('heavyFactory');
    takeoff(); frame();
    b.hp = b.hpMax * 0.3; sync();
    const u = build(b, 'combatTank');
    assert.ok(R.has(u));
    run(1);
    assert.ok(R.gate(b.id).hurt > 0.5);
    const v = buildings.get(b.id), w = watch(u);
    D.Combat.kill(game, b, 'enemy');
    R.fall(v);
    assert.equal(R.gate(b.id), null);
    assert.equal(leaks(), 0);
    buildings.delete(b.id);
    run(10, w);
    assert.ok(!R.has(u));
    assert.ok(lag(u) < 9);
  });

  it('keeps a wreck in the doorway and clears it for the next build', () => {
    const b = factory('heavyFactory');
    takeoff(); frame();
    const u = build(b, 'combatTank'), t = R.trip(u), v = units.get(u.id);
    for (let i = 0; i < 100 && t.m.z - t.cz < t.H.z; i++) frame();
    const x = t.m.x, z = t.m.z;
    D.Combat.kill(game, u, 'enemy');
    run(3);
    assert.equal(v.obj.position.x, x); assert.equal(v.obj.position.z, z);
    assert.ok(R.gate(b.id).lift > D.FPRollout.SIZE.combatTank[3] * t.kIn);
    assert.ok(v.apron(x, z) > 0.3);
    const g = R.insetWreck(remains[0]);
    assert.ok(Math.hypot(g.x - u.x * 10, g.z - u.y * 10) < 8);
    const n = build(b, 'combatTank');
    assert.ok(R.has(n));
    assert.equal(R.insetLeft(remains).length, 1);
    run(12);
    assert.ok(!R.has(n));
    assert.equal(R.insetLeft(remains).length, 1);
  });

  it('resumes on takeoff and leaves nothing on landing', () => {
    const b = factory('heavyFactory'), plain = worn(b);
    takeoff(); frame();
    const u = build(b, 'combatTank');
    run(2);
    const x = hull(u).x, z = hull(u).z;
    land();
    assert.deepEqual(worn(b), plain);
    assert.equal(leaks(), 0);
    // Units move before buildings are dressed on the first frame of a flight.
    D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
    R.enter(THREE, ctx);
    const bv = buildings.get(b.id);
    buildings.delete(b.id);
    frame();
    buildings.set(b.id, bv);
    frame();
    assert.ok(R.has(u), R.stats().last);
    assert.ok(Math.hypot(hull(u).x - x, hull(u).z - z) < 1.5);
    sync();
    run(10);
    land();
    const c = D.Economy.spawnUnit(game, b, 'combatTank');
    for (let i = 0; i < 20; i++) D.Game.tick(game, DT);
    takeoff(); frame();
    assert.ok(R.has(c));
    assert.ok(R.gate(b.id).open > 0.5);
  });

  it('warns soldiers ahead of the hull and leaves the simulation alone', () => {
    const b = factory('heavyFactory');
    takeoff(); frame();
    const u = build(b, 'combatTank'), t = R.trip(u);
    const g = R.inset(u);
    assert.ok(Math.hypot(g.drive.x - u.x * 10, g.drive.z - u.y * 10) < 8);
    assert.ok(D.AirBerth.room(u.x * 10, u.y * 10) > 2 || Math.hypot(u.x * 10 - t.m.x, u.y * 10 - t.m.z) < 20);
    const K = D.AirBerth.kit, near = K.about(t.m.x, t.m.z + 8, 5, []);
    assert.ok(K.room(near, t.m.x, t.m.z + 8, true, 5) < 1, 'soldiers see the hull coming');
    const folk = K.folk, z0 = t.m.z;
    K.folk = () => [{ nx: t.m.x, nz: t.m.z + t.size[1] * t.k + 0.3 }];
    try { run(1.8); } finally { K.folk = folk; }
    assert.ok(t.men > 0 && t.m.speed <= 1.5 && t.m.z - z0 < 2, 'waits for a soldier');
    for (let i = 0; i < 60; i++) {
      const was = sim();
      R.begin(DT); D.AirTraffic.frame(game, units, remains);
      D.AirTraffic.step(u, hull(u), u.x * 10, u.y * 10, DT, units.get(u.id).driveOpts);
      assert.equal(sim(), was);
    }
  });

  it('falls back cleanly when off or broken', () => {
    const b = factory('heavyFactory');
    takeoff(); frame();
    const shut = worn(b);
    R.off = true;
    const u = build(b, 'combatTank');
    assert.ok(!R.has(u));
    assert.ok(lag(u) < 8);
    R.off = false; frame();
    const c = build(b, 'combatTank');
    assert.ok(R.has(c));
    const goal = D.FPRollout.kit.goalOf, warn = console.warn;
    D.FPRollout.kit.goalOf = () => { throw new Error('x'); }; console.warn = () => {};
    try { run(4); } finally { D.FPRollout.kit.goalOf = goal; console.warn = warn; }
    assert.ok(R.broken && !R.has(c));
    assert.deepEqual(worn(b), shut);
    assert.equal(leaks(), 0);
    assert.ok(lag(c) < 9);
    assert.ok(!units.get(c.id).airRoll && !hull(c).transit);
  });
});
