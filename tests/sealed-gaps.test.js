'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const step = (g, n = 1) => { for (let i = 0; i < n; i++) { g.tick++; D.Orders.tick(g, 0.05); } };

/** A barracks whose rally point lies in a one-tile gap sealed by buildings. */
function stage(owner = 'player', fence = 'wall') {
  const g = D.Game.create();
  D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
  g.map.tiles.fill(D.config.terrain.ROCK);
  g.units = [];
  const add = (t, x, y) => D.Entities.createBuilding(g, t, owner, x, y, { complete: true });
  const b = add('barracks', 40, 40); // rally at (41, 43.5)
  add(fence, 40, 42); add(fence, 41, 42);
  add(fence, 40, 43); add(fence, 42, 43); add(fence, 41, 44);
  D.Map.rebuildBlocked(g);
  assert.equal(Math.floor(b.rallyX), 41);
  assert.equal(Math.floor(b.rallyY), 43);
  return { g, b, add };
}
const inGap = (p) => Math.floor(p.x) === 41 && Math.floor(p.y) === 43;

for (const owner of ['player', 'enemy']) {
  test(owner + ' units leave a factory on open ground', () => {
    const { g, b } = stage(owner);
    const us = [];
    for (let i = 0; i < 12; i++) {
      const u = D.Economy.spawnUnit(g, b, 'infantry');
      assert.ok(!inGap(u), 'spawned inside the sealed gap');
      us.push(u);
    }
    D.Orders.issue(g, us.map((u) => u.id), { type: 'move', x: 41, y: 55 });
    step(g, 600);
    for (const u of us) assert.ok(Math.hypot(u.x - 41, u.y - 55) < 5, 'unit stayed behind');
  });
}

test('a crowded factory still puts units on open ground', () => {
  const { g, b } = stage();
  for (let i = 0; i < 120; i++) assert.ok(!inGap(D.Economy.spawnUnit(g, b, 'infantry')));
});

test('units moved off a new building land on open ground', () => {
  const { g } = stage();
  // The first free tile around (42, 44) in the old order is the gap.
  const p = D.Economy.findEscapeTile(g, 42.5, 44.5);
  assert.ok(!inGap(p));
  assert.ok(D.Map.isWalkable(g.map, Math.floor(p.x), Math.floor(p.y)));
});

test('a unit walled in by new buildings walks out without jumping', () => {
  const { g } = stage('enemy', 'gunTurret');
  const u = D.Entities.createUnit(g, 'infantry', 'enemy', 41.5, 43.5);
  D.Orders.issue(g, [u.id], { type: 'attack-move', x: 41, y: 55 });
  let longest = 0;
  for (let i = 0; i < 600; i++) {
    const x = u.x, y = u.y;
    step(g);
    longest = Math.max(longest, Math.hypot(u.x - x, u.y - y));
  }
  assert.ok(Math.hypot(u.x - 41, u.y - 55) < 1.5, 'unit is still walled in');
  assert.ok(longest < 0.05, 'jumped ' + longest);
});

test('walls and enemy buildings still hold a unit in', () => {
  for (const fence of ['wall', 'gunTurret']) {
    const { g } = stage('player', fence);
    const u = D.Entities.createUnit(g, 'infantry', 'enemy', 41.5, 43.5);
    D.Orders.issue(g, [u.id], { type: 'move', x: 41, y: 55 });
    step(g, 300);
    assert.ok(inGap(u), 'escaped through ' + fence);
  }
});

test('stopping a unit on its way out holds it', () => {
  const { g } = stage('player', 'gunTurret');
  const u = D.Entities.createUnit(g, 'infantry', 'player', 41.5, 43.5);
  D.Orders.issue(g, [u.id], { type: 'move', x: 41, y: 55 });
  step(g, 5);
  D.Orders.stop(g, [u.id]);
  const x = u.x, y = u.y;
  step(g, 20);
  assert.equal(u.x, x);
  assert.equal(u.y, y);
});

test('an open rally point is used as before', () => {
  const { g, add } = stage();
  const b = add('barracks', 60, 60);
  assert.deepEqual(D.Economy.spawnPoint(g, b), { x: 61.5, y: 63.5 });
});

test('multiplayer, replay, server, spectator and driving keep the old spawn', () => {
  const old = (set) => {
    const { g, b } = stage();
    set(g);
    assert.ok(inGap(D.Economy.spawnPoint(g, b)));
    assert.ok(inGap(D.Economy.findEscapeTile(g, 42.5, 44.5)));
    const u = D.Entities.createUnit(g, 'infantry', 'player', 41.5, 43.5);
    D.Orders.issue(g, [u.id], { type: 'move', x: 41, y: 55 });
    step(g, 200);
    assert.ok(inGap(u));
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim', 'spectator']) old((g) => (g[flag] = true));
  old((g) => D.Pilot.enter(g, D.Entities.createUnit(g, 'combatTank', 'player', 15.5, 70.5)));
});
