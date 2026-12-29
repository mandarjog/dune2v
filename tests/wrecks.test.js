'use strict';
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const R = 0.32; // a combat tank's hull
const C = R * 2;

function run(game, n, each) {
  for (let i = 0; i < n; i++) {
    D.Game.tick(game, D.config.DT_SEC);
    if (each) each();
  }
}
const gap = (u, x, y) => Math.hypot(u.x - x, u.y - y);

describe('Wrecks', () => {
  let game;
  let me;
  const tank = (x, y, type = 'combatTank') => D.Entities.createUnit(game, type, 'player', x, y);
  const wreck = (x, y) => D.FPWrecks.add(game, me, x, y, R);
  const move = (u, x, y) => D.Orders.issue(game, [u.id], { type: 'move', x, y });

  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false;
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    me = tank(40.5, 40.5);
    me.facing = 0;
    D.Pilot.enter(game, me);
  });
  afterEach(() => D.FPWrecks.clear());

  it('stops the piloted vehicle dead against a wreck and lets it back away', () => {
    wreck(43.5, 40.5);
    D.Pilot.setInput(me, 1, 0);
    let impact = 0;
    run(game, 120, () => (impact = Math.max(impact, me.pilot.impact || 0)));
    assert.ok(impact > 0.15);
    assert.ok(Math.abs(gap(me, 43.5, 40.5) - C) < 0.01, 'rests against the hull');
    assert.equal(me.pilot.speed, 0);
    const x = me.x;
    me.pilot.impact = 0;
    run(game, 40);
    assert.equal(me.pilot.impact, 0, 'leaning on a wreck does not keep bumping');
    assert.equal(me.x, x);
    assert.equal(me.y, 40.5);
    D.Pilot.setInput(me, -1, 0);
    run(game, 40);
    assert.ok(me.x < x - 0.3);
  });

  it('does not slide the piloted vehicle sideways off a glancing hit', () => {
    wreck(43.5, 40.9);
    D.Pilot.setInput(me, 1, 0);
    run(game, 160);
    assert.equal(me.y, 40.5);
    assert.ok(me.x < 43.5);
  });

  it('routes other vehicles around a wreck without turning back and forth', () => {
    const u = tank(50.5, 50.5);
    wreck(55.5, 50.5);
    move(u, 60.5, 50.5);
    let least = Infinity;
    let turns = 0;
    let last = null;
    run(game, 400, () => {
      least = Math.min(least, gap(u, 55.5, 50.5));
      if (u.path.length && last != null && Math.abs(D.FPFrame.angleDiff(last, u.facing)) > 0.2) turns++;
      last = u.facing;
    });
    assert.ok(least >= C, 'kept clear: ' + least);
    assert.ok(gap(u, 60.5, 50.5) < 0.6);
    assert.ok(!u.order);
    assert.ok(turns <= 8, 'turns: ' + turns);
  });

  it('finds a way around a cluster of wrecks and around one beside a cliff', () => {
    const u = tank(50.5, 50.5);
    const ws = [[55.5, 50.5], [55.5, 49.5], [55.7, 51.5]];
    for (const [x, y] of ws) wreck(x, y);
    move(u, 60.5, 50.5);
    const v = tank(50.5, 70.5);
    for (let x = 45; x < 66; x++) D.Map.setTile(game.map, x, 69, D.config.terrain.CLIFF);
    D.Map.rebuildBlocked(game);
    wreck(55.5, 70.6);
    ws.push([55.5, 70.6]);
    move(v, 60.5, 70.5);
    run(game, 500, () => {
      for (const [x, y] of ws) assert.ok(gap(u, x, y) >= C - 1e-6 && gap(v, x, y) >= C - 1e-6);
    });
    assert.ok(gap(u, 60.5, 50.5) < 0.6);
    assert.ok(gap(v, 60.5, 70.5) < 0.6);
  });

  it('parks beside a goal that lies under a wreck', () => {
    const u = tank(50.5, 50.5);
    wreck(55.5, 50.5);
    move(u, 55.5, 50.5);
    run(game, 300, () => assert.ok(gap(u, 55.5, 50.5) >= C));
    assert.ok(!u.order);
    assert.ok(gap(u, 55.5, 50.5) < 1.6);
  });

  it('lets a vehicle through when a wreck plugs the only way', () => {
    for (let x = 48; x < 62; x++) {
      for (const y of [48, 49, 51, 52]) D.Map.setTile(game.map, x, y, D.config.terrain.CLIFF);
    }
    D.Map.rebuildBlocked(game);
    const u = tank(50.5, 50.5);
    wreck(55.5, 50.5);
    move(u, 60.5, 50.5);
    run(game, 400);
    assert.ok(gap(u, 60.5, 50.5) < 0.6);
  });

  it('lets units already overlapping a new wreck drive out, then blocks them', () => {
    const u = tank(50.5, 50.5);
    wreck(50.6, 50.5);
    wreck(40.7, 40.5);
    move(u, 56.5, 50.5);
    D.Pilot.setInput(me, 1, 0);
    run(game, 300);
    assert.ok(gap(u, 56.5, 50.5) < 0.6);
    assert.ok(me.x > 45);
    D.Pilot.setInput(me, 0, 0);
    run(game, 40);
    me.x = 42;
    me.facing = Math.PI;
    D.Pilot.setInput(me, 1, 0);
    run(game, 100);
    assert.ok(me.x > 40.7 + C - 0.01);
  });

  it('takes escorts around a wreck', () => {
    me.x = 50.5;
    me.y = 50.5;
    const u = tank(45.5, 50.5);
    D.Pilot.command(game, me, 'follow');
    const slot = D.Pilot.slotOf(game, u, me);
    const wx = (u.x + slot.x) / 2;
    const wy = (u.y + slot.y) / 2;
    wreck(wx, wy);
    run(game, 300, () => assert.ok(gap(u, wx, wy) >= C - 1e-6));
    assert.ok(gap(u, slot.x, slot.y) < 0.5);
  });

  it('leaves infantry alone and makes no obstacle of fallen soldiers', () => {
    const u = tank(50.5, 50.5, 'infantry');
    wreck(55.5, 50.5);
    move(u, 60.5, 50.5);
    let least = Infinity;
    run(game, 400, () => (least = Math.min(least, gap(u, 55.5, 50.5))));
    assert.ok(least < 0.2);
    D.FPWrecks.sync(game, me, [{ man: true, sink: 0, v: { u, obj: { position: { x: 500, z: 500 } } } }]);
    assert.ok(!game.wrecks);
  });

  it('clears obstacles as wrecks sink, on leaving, and outside single player', () => {
    const r = { man: false, sink: 0, v: { u: { type: 'combatTank' }, obj: { position: { x: 500, z: 500 } } } };
    D.FPWrecks.sync(game, me, [r]);
    assert.equal(game.wrecks.list[0].x, 50);
    assert.ok(!Object.keys(game).includes('wrecks'));
    r.sink = 0.1;
    D.FPWrecks.sync(game, me, [r]);
    assert.ok(game.wrecks);
    r.sink = 0.6;
    D.FPWrecks.sync(game, me, [r]);
    assert.ok(!game.wrecks);
    r.sink = 0;
    D.FPWrecks.sync(game, me, [r]);
    D.FPWrecks.sync(game, null, [r]);
    assert.ok(!game.wrecks);
    D.FPWrecks.sync(game, me, [r]);
    D.Pilot.exit(game, me);
    game.wrecks.route(me);
    assert.ok(!game.wrecks);
    D.Pilot.enter(game, me);
    game.multiplayer = true;
    D.FPWrecks.sync(game, me, [r]);
    assert.ok(!game.wrecks);
  });

  it('drives the drawn hull around a wreck along its own axis', () => {
    for (const [type, off] of [['combatTank', 0], ['combatTank', 0.4], ['trike', -0.2], ['siegeTank', 0.1]]) {
      D.FPWrecks.clear();
      const u = tank(50.5, 50.5, type);
      u.facing = 0;
      wreck(56.5, 50.5 + off);
      move(u, 63.5, 50.5);
      const s = D.FPDrive.create(u.x * 10, u.y * 10, 0);
      const o = { type, top: D.Orders.speedOf(game, u) * 10, free: () => true };
      const c = (R + D.Pilot.bodyRadius(u)) * 10;
      let least = Infinity;
      for (let i = 0; i < 1400; i++) {
        const x0 = u.x * 10;
        const z0 = u.y * 10;
        run(game, 1);
        for (let k = 1; k <= 3; k++) {
          D.FPDrive.route(o, u, null);
          o.wrecks = game.wrecks.forHull(u, s);
          const px = s.x;
          const pz = s.z;
          D.FPDrive.step(s, x0 + ((u.x * 10 - x0) * k) / 3, z0 + ((u.y * 10 - z0) * k) / 3, 1 / 60, o);
          assert.ok(Math.abs(-Math.sin(s.heading) * (s.x - px) + Math.cos(s.heading) * (s.z - pz)) < 1e-6);
          least = Math.min(least, Math.hypot(s.x - 565, s.z - 505 - off * 10));
        }
        if (!u.order && !s.mode && i > 100) break;
      }
      assert.ok(least > c * 0.84, type + ' hull came within ' + least);
      assert.ok(Math.hypot(s.x - u.x * 10, s.z - u.y * 10) < 6, type + ' hull arrived');
      game.units = game.units.filter((q) => q !== u);
    }
  });
});
