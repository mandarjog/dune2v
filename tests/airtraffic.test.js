'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Dune2: D } = require('./setup.js');
require('../js/fp/airtraffic.js');

const DT = 0.05;

describe('Hulls kept apart as seen from the ornithopter', () => {
  let game, views, remains, worst, slide, jolt;

  const add = (type, x, y, f = 0) => {
    const u = D.Entities.createUnit(game, type, 'player', x, y);
    u.facing = f;
    return u;
  };
  const wreck = (type, x, y, f = 0) => {
    const r = { man: false, sink: 0, v: { u: { type, hp: 0 }, hull: f, obj: { position: { x: x * 10, z: y * 10 } } } };
    remains.push(r);
    return r;
  };
  const sunk = (a, ta, b, tb) => {
    const A = D.Crash.box(ta, 1), B = D.Crash.box(tb, 1);
    D.Crash.face(A, a.heading); D.Crash.face(B, b.heading);
    return Math.max(0, D.Crash.sink(A, a.x, a.z, B, b.x, b.z));
  };
  const hull = (u) => views.get(u.id).drive;
  const lag = (u) => Math.hypot(hull(u).x - u.x * 10, hull(u).z - u.y * 10);
  const go = (u, x, y) => D.Orders.issue(game, [u.id], { type: 'move', x, y });

  const run = (secs) => {
    for (let t = 0; t < secs; t += DT) {
      D.Game.tick(game, DT);
      D.AirTraffic.frame(game, views, remains);
      for (const u of game.units) {
        let v = views.get(u.id);
        if (!v) views.set(u.id, (v = { u, drive: D.FPDrive.create(u.x * 10, u.y * 10, u.facing), o: { type: u.type, free: () => true, face: null } }));
        const s = v.drive, x0 = s.x, z0 = s.z, v0 = s.speed, seen = !!s.lane;
        v.o.top = D.Orders.speedOf(game, u) * 10;
        D.FPDrive.route(v.o, u, null);
        D.AirTraffic.step(u, s, u.x * 10, u.y * 10, DT, v.o);
        if (seen) {
          slide += Math.abs((s.z - z0) * Math.cos(s.heading) - (s.x - x0) * Math.sin(s.heading));
          jolt = Math.max(jolt, Math.abs(s.speed - v0));
        }
      }
      const L = [...views.values()];
      L.forEach((a, i) => {
        for (const b of L.slice(i + 1)) worst = Math.max(worst, sunk(a.drive, a.u.type, b.drive, b.u.type));
        for (const r of remains) if (r.sink < 0.35) worst = Math.max(worst, sunk(a.drive, a.u.type, { x: r.v.obj.position.x, z: r.v.obj.position.z, heading: r.v.hull }, r.v.u.type));
      });
    }
  };

  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    views = new Map(); remains = [];
    worst = slide = jolt = 0;
  });

  it('steers round a parked tank on its route and arrives close to its unit', () => {
    const a = add('combatTank', 40.5, 45.5);
    add('combatTank', 45.5, 45.5);
    run(0.5);
    go(a, 52.5, 45.5);
    run(25);
    assert.ok(worst < 1, `overlap ${worst}`);
    assert.ok(slide < 0.01, `slid ${slide}`);
    assert.ok(jolt < 5, `jolt ${jolt}`);
    assert.ok(lag(a) < 4, `lag ${lag(a)}`);
  });

  it('steers round a wreck, and drives over one that has sunk away', () => {
    const a = add('combatTank', 40.5, 45.5);
    const r = wreck('combatTank', 45.5, 45.5, 0.4);
    run(0.5);
    go(a, 52.5, 45.5);
    run(25);
    assert.ok(worst < 1, `overlap ${worst}`);
    assert.ok(lag(a) < 4, `lag ${lag(a)}`);
    r.sink = 0.6;
    go(a, 40.5, 45.5);
    for (let i = 0; i < 40; i++) { run(0.5); assert.equal(hull(a).lane.lane, 0); assert.ok(!hull(a).way); }
  });

  it('keeps a tank overtaking a slower one on the same route mostly clear of it', () => {
    const a = add('combatTank', 37.5, 45.5), b = add('siegeTank', 39, 45.5);
    run(0.5);
    go(a, 64, 45.5); go(b, 60, 45.5);
    let drawn = 0, sim = 0;
    for (let i = 0; i < 500; i++) {
      run(0.1);
      if (sunk(hull(a), a.type, hull(b), b.type) > 1.5) drawn++;
      if (sunk({ x: a.x * 10, z: a.y * 10, heading: 0 }, a.type, { x: b.x * 10, z: b.y * 10, heading: 0 }, b.type) > 1.5) sim++;
    }
    assert.ok(sim > 20 && drawn < sim / 2, `${drawn} of ${sim}`);
    assert.ok(lag(a) < 6 && lag(b) < 6);
  });

  it('sets a newly shown hull down clear of another', () => {
    const a = add('combatTank', 45, 45), b = add('combatTank', 45.1, 45.05);
    run(DT);
    assert.ok(sunk(hull(a), a.type, hull(b), b.type) < 0.5);
    run(8);
    assert.ok(sunk(hull(a), a.type, hull(b), b.type) < 1);
    assert.ok(lag(b) < 8);
  });

  it('stops short of a taken spot, and never loses touch with its unit', () => {
    const a = add('combatTank', 40, 45), b = add('combatTank', 48.5, 45.5);
    run(0.5);
    go(a, 48.6, 45.5);
    run(25);
    assert.ok(sunk(hull(a), a.type, hull(b), b.type) < 1);
    assert.ok(lag(a) < D.AirTraffic.LEASH + 2, `lag ${lag(a)}`);
  });

  it('gets through a wall of tanks without falling far behind', () => {
    const a = add('combatTank', 40.5, 45.5);
    for (let i = -6; i <= 6; i++) wreck('siegeTank', 45, 45 + i * 0.9, Math.PI / 2);
    run(0.5);
    go(a, 52.5, 45.5);
    let far = 0;
    for (let i = 0; i < 50; i++) { run(0.5); far = Math.max(far, lag(a)); }
    assert.ok(far < D.AirTraffic.LEASH + 8, `fell ${far} m behind`);
    assert.ok(lag(a) < 5);
  });

  it('leaves the simulation and ordinary driving alone', () => {
    const a = add('combatTank', 40.5, 45.5);
    add('combatTank', 45.5, 45.5);
    go(a, 52.5, 45.5);
    D.Game.tick(game, DT);
    const before = JSON.stringify(game.units);
    const s = D.FPDrive.create(a.x * 10, a.y * 10, 0), o = { type: a.type, top: 8, free: () => true };
    views.set(a.id, { u: a, drive: s, o });
    for (let i = 0; i < 40; i++) { D.AirTraffic.frame(game, views, remains); D.FPDrive.route(o, a, null); D.AirTraffic.step(a, s, a.x * 10, a.y * 10, DT, o); }
    assert.equal(JSON.stringify(game.units), before);
    assert.equal(o.crowd, null);
    assert.ok(!D.FPDrive.crowd().air && !D.Crash.crowd().air);
    const src = fs.readFileSync(path.join(__dirname, '..', 'js/fp/view.js'), 'utf8');
    for (const line of src.split('\n').filter((l) => l.includes('D.AirTraffic'))) assert.match(line, /cmd && cmd\.air && D\.AirTraffic/);
  });
});
