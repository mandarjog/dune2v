'use strict';
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const DT = 0.05;

describe('Drawn hulls kept apart near the commander', () => {
  let game, me, hulls, crowd, remains;
  const add = (type, owner, x, y, f = 0) => {
    const u = D.Entities.createUnit(game, type, owner, x, y);
    u.facing = f;
    return u;
  };
  const wreck = (type, x, y, f = 0) => {
    const r = { man: false, sink: 0, v: { u: { type, hp: 0 }, hull: f, obj: { position: { x: x * 10, z: y * 10 } } } };
    remains.push(r);
    D.FPWrecks.sync(game, me, remains);
    return r;
  };
  const sunk = (a, ta, b, tb) => {
    const A = D.Crash.box(ta, 1), B = D.Crash.box(tb, 1);
    D.Crash.face(A, a.heading); D.Crash.face(B, b.heading);
    return D.Crash.sink(A, a.x, a.z, B, b.x, b.z);
  };
  const inWreck = (u, r) => sunk(hulls.get(u), u.type, { x: r.v.obj.position.x, z: r.v.obj.position.z, heading: r.v.hull }, r.v.u.type);
  const hull = (u) => {
    let s = hulls.get(u);
    if (!s) hulls.set(u, (s = D.FPDrive.create(u.x * 10, u.y * 10, u.facing))), (s.o = { type: u.type, free: (x, z) => D.Map.isWalkable(game.map, Math.floor(x / 10), Math.floor(z / 10)) });
    return s;
  };
  const run = (secs, each) => {
    for (let t = 0; t < secs; t += DT) {
      D.Game.tick(game, DT);
      D.Crash.frame(game, me, crowd, me.x * 10, me.y * 10, me.facing, [...hulls.values()]);
      for (const u of game.units) {
        if (u === me) continue;
        const s = hull(u);
        s.o.top = D.Orders.speedOf(game, u) * 10;
        D.Crash.bind(game, me, u, s, s.o, crowd);
        D.FPDrive.route(s.o, u, null);
        s.o.wrecks = game.wrecks ? game.wrecks.forHull(u, s) : null;
        D.FPDrive.step(s, u.x * 10, u.y * 10, DT, s.o);
      }
      D.FPWrecks.sync(game, me, remains);
      if (each) each();
    }
  };

  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false;
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    me = add('combatTank', 'player', 40.5, 40.5);
    D.Pilot.enter(game, me);
    hulls = new Map();
    crowd = D.Crash.crowd();
    remains = [];
  });
  afterEach(() => { D.Crash.clear(); D.FPWrecks.clear(); });

  for (const [type, far] of [['combatTank', 10], ['siegeTank', 5], ['trike', 5]]) it(`drives a ${type} round a new wreck that its simulated unit had already run into`, () => {
    const u = add(type, 'player', 42, 44);
    run(0.2);
    D.Orders.issue(game, [u.id], { type: 'move', x: 56, y: 44 });
    run(2);
    const s = hulls.get(u);
    // The hull trails its unit, which is already where the wreck appears.
    const ahead = (D.Crash.size(type)[0] + D.Crash.size('combatTank')[0]) / 10 + 0.15;
    const wx = s.x / 10 + ahead, goal = wx + far;
    u.x = wx - 0.4; u.y = s.z / 10;
    u.order.x = goal; u.order.y = u.y; u.path = [{ x: goal, y: u.y }];
    const r = wreck('combatTank', wx, u.y);
    assert.ok(game.wrecks.list[0].pass.has(u), 'the simulated unit is let through');
    const hp = u.hp;
    let most = 0;
    run(30, () => (most = Math.max(most, inWreck(u, r))));
    assert.ok(most < 0.5, 'drove ' + most.toFixed(2) + ' m into the wreck');
    assert.ok(!u.order && s.x > (goal - 1.2) * 10, 'stopped short at ' + (s.x / 10).toFixed(1) + ' of ' + goal.toFixed(1));
    assert.equal(u.hp, hp);
  });

  it('still gets by in the end when a wreck plugs the only way', () => {
    for (let x = 40; x < 60; x++) for (const y of [43, 44, 46, 47]) D.Map.setTile(game.map, x, y, D.config.terrain.CLIFF);
    D.Map.rebuildBlocked(game);
    const u = add('combatTank', 'player', 43.5, 45.5);
    run(0.2);
    wreck('combatTank', 47.5, 45.5);
    D.Orders.issue(game, [u.id], { type: 'move', x: 53.5, y: 45.5 });
    run(60);
    assert.ok(hulls.get(u).x > 500, 'left behind at ' + hulls.get(u).x);
  });

  it('sets down hulls first drawn on top of one another on free ground', () => {
    const us = [add('combatTank', 'player', 44, 43), add('combatTank', 'player', 44.2, 43.05), add('quad', 'player', 44.1, 43.1, 1)];
    run(DT);
    for (let i = 0; i < 3; i++) {
      const s = hulls.get(us[i]);
      assert.ok(Math.hypot(s.x - us[i].x * 10, s.z - us[i].y * 10) <= 10.5, 'kept near its unit');
      for (let j = i + 1; j < 3; j++) assert.ok(sunk(s, us[i].type, hulls.get(us[j]), us[j].type) < 0.35, 'hulls overlap');
    }
  });

  it('leaves a hull with room where it is, and never jumps one already drawn', () => {
    const a = add('combatTank', 'player', 44, 43);
    run(DT);
    assert.equal(hulls.get(a).x, 440);
    // Drawn from afar before it came within reach of solid traffic.
    const b = add('combatTank', 'player', 44.1, 43.1);
    const s = hull(b);
    const soft = D.FPDrive.crowd();
    D.FPDrive.step(s, s.x, s.z, DT, { type: b.type, top: 7, crowd: soft });
    soft.update([s]);
    D.Crash.bind(game, me, b, s, s.o, crowd);
    assert.equal(s.x, b.x * 10);
  });
});
