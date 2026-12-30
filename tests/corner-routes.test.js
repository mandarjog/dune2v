'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const open = (g, x, y) => D.Map.isWalkable(g.map, Math.floor(x), Math.floor(y));

/** Open rock with a block of buildings in the middle. */
function stage(owner = 'enemy') {
  const g = D.Game.create();
  D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
  g.map.tiles.fill(D.config.terrain.ROCK);
  g.units = [];
  g.buildings = [];
  const add = (t, x, y) => { const b = D.Entities.createBuilding(g, t, owner, x, y, { complete: true }); D.Map.rebuildBlocked(g); return b; };
  add('windtrap', 46, 46);
  add('windtrap', 50, 46);
  for (let i = 0; i < 5; i++) add('wall', 47 + i, 50);
  return { g, add };
}
function group(g, owner, n = 16) {
  return Array.from({ length: n }, (_, i) => D.Entities.createUnit(g, i % 2 ? 'quad' : 'infantry', owner, 40.5 + (i % 4), 40.5 + (i >> 2)));
}
/** Ticks spent inside blocked tiles while the group walks to its places. */
function walk(g, us, ticks = 900) {
  let inside = 0;
  for (let t = 0; t < ticks && us.some((u) => u.order); t++) {
    g.tick++;
    D.Orders.tick(g, 0.05);
    for (const u of us) if (!open(g, u.x, u.y)) inside++;
  }
  return inside;
}
const send = (g, us, x = 48.5, y = 48.5, type = 'move') => D.Orders.issue(g, us.map((u) => u.id), { type, x, y });

for (const owner of ['enemy', 'player']) {
  test(owner + ' groups walk around buildings and walls to their places', () => {
    const { g } = stage(owner);
    const us = group(g, owner);
    send(g, us);
    const goals = us.map((u) => ({ x: u.order.x, y: u.order.y }));
    assert.equal(walk(g, us), 0);
    us.forEach((u, i) => {
      assert.equal(u.order, null);
      assert.ok(Math.hypot(u.x - goals[i].x, u.y - goals[i].y) < 1.5, 'unit missed its place');
    });
  });
}

test('groups walk around cliffs to their places', () => {
  const { g } = stage();
  g.buildings = [];
  D.Map.rebuildBlocked(g);
  for (let i = 0; i < 6; i++) g.map.tiles[47 * g.map.width + 46 + i] = g.map.tiles[50 * g.map.width + 45 + i] = D.config.terrain.CLIFF;
  const us = group(g, 'enemy');
  send(g, us);
  assert.equal(walk(g, us), 0);
  for (const u of us) assert.equal(u.order, null);
});

test('a lone unit close by does not cut a corner', () => {
  const { g } = stage();
  for (const [x, y, gx, gy] of [[45.9, 46.2, 46.5, 45.5], [45.95, 46.1, 46.5, 45.5], [48.05, 46.1, 47.5, 45.5], [46.1, 48.05, 45.5, 47.5], [45.5, 46.5, 46.5, 45.5]]) {
    g.units = [];
    const u = D.Entities.createUnit(g, 'infantry', 'enemy', x, y);
    send(g, [u], gx, gy);
    assert.equal(walk(g, [u]), 0);
    assert.equal(u.order, null);
  }
});

test('a place inside a sealed gap moves to open ground nearby', () => {
  const { g, add } = stage();
  for (let y = 60; y <= 64; y++) for (let x = 60; x <= 64; x++) if (x === 60 || x === 64 || y === 60 || y === 64) add('wall', x, y);
  const shut = (p) => p.x > 61 && p.x < 64 && p.y > 61 && p.y < 64;
  const us = group(g, 'enemy', 30);
  send(g, us, 59.5, 62.5);
  for (const u of us) assert.ok(!shut(u.order));
  assert.equal(walk(g, us, 1600), 0);
  for (const u of us) assert.equal(u.order, null);
});

test('routes over open ground are unchanged', () => {
  const routes = (flag) => {
    const { g } = stage();
    if (flag) g.replay = true;
    const us = group(g, 'enemy');
    send(g, us, 60.5, 30.5);
    return us.map((u) => u.path);
  };
  assert.deepEqual(routes(false), routes(true));
});

test('multiplayer, replay, server, spectator and driving keep the old routes', () => {
  const old = (set) => {
    const { g } = stage();
    const us = group(g, 'enemy');
    set(g);
    send(g, us);
    for (const u of us) {
      const a = u.path[u.path.length - 2], b = u.path[u.path.length - 1];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 1.25, 'the straight last leg was replaced');
    }
    assert.ok(walk(g, us) > 0);
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim', 'spectator']) old((g) => (g[flag] = true));
  old((g) => D.Pilot.enter(g, D.Entities.createUnit(g, 'combatTank', 'player', 15.5, 70.5)));
});
