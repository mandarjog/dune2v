'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const open = (g, u) => D.Map.isWalkable(g.map, Math.floor(u.x), Math.floor(u.y));

/** Open rock with a construction yard at (20, 20) and spice along row 40. */
function stage(owner = 'player') {
  const n = 48 * 48, T = D.config.terrain;
  const tiles = new Uint8Array(n).fill(T.ROCK), spiceAmount = new Float32Array(n);
  for (let x = 20; x < 28; x++) { tiles[40 * 48 + x] = T.SPICE_HEAVY; spiceAmount[40 * 48 + x] = 700; }
  const g = D.Game.create();
  D.Game.startSkirmish(g, { id: 'test_build', width: 48, height: 48, tiles, spiceAmount, spawns: { player: { x: 2, y: 2 }, enemy: { x: 44, y: 44 } }, wormZones: [] },
    { owners: ['player', 'enemy'], startMode: 'mcv', generateMap: false });
  g.units = [];
  const add = (t, x, y, o = owner) => D.Entities.createBuilding(g, t, o, x, y, { complete: true });
  add('constructionYard', 20, 20);
  add('windtrap', 18, 20);
  D.Economy.tickPower(g);
  g.credits[owner] = 5000;
  const build = (t, x, y) => { const r = D.Economy.beginStructure(g, owner, t, x, y); assert.ok(r.ok, r.reason); return r.building; };
  return { g, add, build };
}
/** Run `n` ticks; returns ticks spent inside and the longest single step. */
function run(g, us, n) {
  let inside = 0, longest = 0;
  for (let i = 0; i < n; i++) {
    const was = us.map((u) => [u.x, u.y]);
    g.tick++;
    D.Orders.tick(g, 0.05);
    D.Economy.tick(g, 0.05);
    us.forEach((u, k) => {
      if (!open(g, u)) inside++;
      longest = Math.max(longest, Math.hypot(u.x - was[k][0], u.y - was[k][1]));
    });
  }
  return { inside, longest };
}
const move = (g, us, x, y) => D.Orders.issue(g, us.map((u) => u.id), { type: 'move', x, y });

for (const owner of ['player', 'enemy']) {
  test(owner + ' units walk off a building started on top of them', () => {
    const { g, build } = stage(owner);
    const us = [D.Entities.createUnit(g, 'combatTank', owner, 24.8, 23.9), D.Entities.createUnit(g, 'infantry', owner, 25.2, 24.3)];
    const b = build('windtrap', 24, 23);
    for (const u of us) assert.ok(!open(g, u));
    const r = run(g, us, 100);
    assert.ok(b.buildProgress < 1);
    for (const u of us) { assert.ok(open(g, u)); assert.equal(u.path.length, 0); }
    assert.ok(r.longest < 0.15, 'jumped ' + r.longest);
  });
}

test('a unit given an order while walking off carries it out', () => {
  const { g, build } = stage();
  const u = D.Entities.createUnit(g, 'quad', 'player', 25, 24);
  build('windtrap', 24, 23);
  run(g, [u], 3);
  move(g, [u], 25.5, 34.5);
  const r = run(g, [u], 400);
  assert.ok(r.longest < 0.2, 'jumped ' + r.longest);
  assert.equal(u.order, null);
  assert.ok(Math.hypot(u.x - 25.5, u.y - 34.5) < 1.5);
});

test('units beside a deploying MCV walk off the new yard', () => {
  const { g } = stage();
  const mcv = D.Entities.createUnit(g, 'mcv', 'player', 35.5, 10.5);
  const u = D.Entities.createUnit(g, 'infantry', 'player', 35.2, 10.2);
  assert.ok(D.Orders.tryDeploy(g, mcv));
  assert.ok(!open(g, u));
  run(g, [u], 100);
  assert.ok(open(g, u));
});

test('a unit under its own building steps onto open ground', () => {
  const { g, add, build } = stage();
  // A one-tile gap at (23, 23), the nearest edge for the unit.
  add('wall', 23, 22); add('wall', 22, 23); add('wall', 23, 24);
  const u = D.Entities.createUnit(g, 'infantry', 'player', 24.1, 23.5);
  build('windtrap', 24, 23);
  run(g, [u], 150);
  assert.ok(open(g, u));
  assert.ok(!(Math.floor(u.x) === 23 && Math.floor(u.y) === 23));
});

test('walking off never crosses other walls or enemy buildings', () => {
  for (const [fence, by] of [['wall', 'player'], ['gunTurret', 'enemy']]) {
    const { g, add, build } = stage();
    for (let y = 22; y <= 25; y++) for (let x = 23; x <= 26; x++) if (x === 23 || x === 26 || y === 22 || y === 25) add(fence, x, y, by);
    const u = D.Entities.createUnit(g, 'infantry', 'player', 25, 24);
    build('windtrap', 24, 23);
    run(g, [u], 100);
    assert.ok(u.x > 24 && u.x < 26 && u.y > 23 && u.y < 25, 'crossed ' + fence);
  }
});

test('units walk around a building started across their route', () => {
  for (const n of [1, 8]) {
    const { g, build } = stage();
    const us = Array.from({ length: n }, (_, i) => D.Entities.createUnit(g, 'quad', 'player', 24.5 + (i % 3) * 0.8, 14.5 + Math.floor(i / 3) * 0.8));
    move(g, us, 25, 34);
    run(g, us, 10);
    build('windtrap', 24, 23);
    assert.equal(run(g, us, 600).inside, 0);
    for (const u of us) { assert.equal(u.order, null); assert.ok(u.y > 30); }
  }
});

test('units stop beside a building started on their destination', () => {
  const { g, build } = stage();
  const us = [0, 1, 2].map((i) => D.Entities.createUnit(g, 'infantry', 'player', 24.5 + i, 32.5));
  move(g, us, 25, 24);
  run(g, us, 10);
  build('windtrap', 24, 23);
  const r = run(g, us, 500);
  assert.equal(r.inside, 0);
  assert.ok(r.longest < 0.1);
  for (const u of us) { assert.equal(u.order, null); assert.ok(Math.hypot(u.x - 25, u.y - 24) < 4); }
});

test('a harvester drives around a building started across its route', () => {
  const { g, add, build } = stage();
  add('refinery', 24, 16);
  const u = D.Entities.createUnit(g, 'harvester', 'player', 25.5, 18.5);
  D.Orders.issue(g, [u.id], { type: 'harvest', tileX: 25, tileY: 40 });
  run(g, [u], 10);
  build('windtrap', 25, 24);
  assert.equal(run(g, [u], 700).inside, 0);
  assert.ok(u.cargo > 0);
});

test('a wall finished across a route still holds units out', () => {
  const { g, add } = stage();
  for (let y = 28; y <= 36; y++) for (let x = 28; x <= 36; x++) if ((x === 28 || x === 36 || y === 28 || y === 36) && !(x === 32 && y === 28)) add('wall', x, y);
  const u = D.Entities.createUnit(g, 'infantry', 'player', 32.5, 24.5);
  move(g, [u], 32.5, 32.5);
  run(g, [u], 5);
  add('wall', 32, 28);
  assert.equal(run(g, [u], 400).inside, 0);
  assert.ok(!(u.x > 29 && u.x < 36 && u.y > 29 && u.y < 36));
});

test('multiplayer, replay, server, spectator and driving keep the old behavior', () => {
  const old = (set) => {
    const { g, build } = stage();
    const u = D.Entities.createUnit(g, 'infantry', 'player', 25, 24);
    const v = D.Entities.createUnit(g, 'quad', 'player', 21, 27);
    set(g);
    move(g, [v], 21, 14);
    build('windtrap', 24, 23);
    build('windtrap', 20, 23);
    assert.ok(run(g, [v], 150).inside > 0, 'route was changed');
    assert.deepEqual([u.x, u.y], [25, 24]);
    D.Economy.onStructureComplete(g, g.buildings.find((b) => b.tileX === 24));
    assert.ok(open(g, u));
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim', 'spectator']) old((g) => (g[flag] = true));
  old((g) => D.Pilot.enter(g, D.Entities.createUnit(g, 'combatTank', 'player', 5.5, 40.5)));
});
