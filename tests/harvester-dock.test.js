'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const step = (g, n = 1) => { for (let i = 0; i < n; i++) { g.tick++; D.Orders.tick(g, 0.05); } };

/** One refinery at (20, 20) with its dock at (21, 22), and a loaded harvester on its way home. */
function stage(owner = 'player') {
  const n = 48 * 48, T = D.config.terrain;
  const tiles = new Uint8Array(n).fill(T.ROCK), spiceAmount = new Float32Array(n);
  for (let x = 18; x < 26; x++) { tiles[36 * 48 + x] = T.SPICE_HEAVY; spiceAmount[36 * 48 + x] = 700; }
  const g = D.Game.create();
  D.Game.startSkirmish(g, { id: 'test_dock', width: 48, height: 48, tiles, spiceAmount, spawns: { player: { x: 2, y: 2 }, enemy: { x: 40, y: 40 } }, wormZones: [] },
    { owners: ['player', 'enemy'], startMode: 'mcv', generateMap: false });
  g.units = [];
  g.credits[owner] = 0;
  const add = (t, x, y) => D.Entities.createBuilding(g, t, owner, x, y, { complete: true });
  const ref = add('refinery', 20, 20);
  assert.deepEqual([ref.dockTileX, ref.dockTileY], [21, 22]);
  const u = D.Entities.createUnit(g, 'harvester', owner, 21.5, 30.5);
  D.Orders.issue(g, [u.id], { type: 'harvest', tileX: 21, tileY: 36 });
  u.cargo = 300;
  Object.assign(u.harvest, { state: 'moveToRefinery', tileX: 21, tileY: 36, refineryId: null });
  u.path = [];
  return { g, ref, u, add };
}
const rim = (add, skip = () => false) => {
  for (let y = 19; y <= 22; y++) for (let x = 19; x <= 23; x++) {
    if ((x === 19 || x === 23 || y === 19 || y === 22) && !skip(x, y)) add('wall', x, y);
  }
};

for (const owner of ['player', 'enemy']) {
  test(owner + ' harvester unloads beside a dock that a later building covers', () => {
    const { g, ref, u, add } = stage(owner);
    add('silo', 21, 22);
    step(g, 400);
    assert.equal(g.credits[owner], 300);
    assert.deepEqual([ref.dockTileX, ref.dockTileY], [20, 22]);
    assert.equal(u.harvest.state, 'moveToSpice');
  });
}

test('a dock covered while the harvester is on its way moves', () => {
  const { g, ref, add } = stage();
  step(g, 40);
  add('silo', 21, 22);
  step(g, 400);
  assert.equal(g.credits.player, 300);
  assert.ok(D.Map.isWalkable(g.map, ref.dockTileX, ref.dockTileY));
});

test('a dock walled into a gap moves to open ground', () => {
  const { g, ref, add } = stage();
  add('wall', 20, 22); add('wall', 22, 22); add('wall', 21, 23);
  step(g, 500);
  assert.equal(g.credits.player, 300);
  assert.deepEqual([ref.dockTileX, ref.dockTileY], [19, 21]);
});

test('a refinery open only on its north side still takes loads', () => {
  const { g, ref, add } = stage();
  rim(add, (x, y) => x === 21 && y === 19);
  step(g, 600);
  assert.equal(g.credits.player, 300);
  assert.deepEqual([ref.dockTileX, ref.dockTileY], [21, 19]);
});

test('a refinery walled in on every side is passed over for another', () => {
  for (const late of [false, true]) {
    const { g, u, add } = stage();
    const other = add('refinery', 34, 28);
    if (late) step(g, 20);
    rim(add);
    step(g, 5);
    assert.equal(u.harvest.refineryId, other.id);
    step(g, 500);
    assert.equal(g.credits.player, 300);
  }
});

test('a harvester walled into a gap walks out and unloads', () => {
  const { g, u, add } = stage();
  add('gunTurret', 20, 30); add('gunTurret', 22, 30); add('gunTurret', 21, 29); add('gunTurret', 21, 31);
  step(g, 500);
  assert.equal(g.credits.player, 300);
  assert.ok(u.cargo === 0);
});

test('with no refinery left a harvester waits still and delivers once one is built', () => {
  const { g, ref, u, add } = stage();
  u.x = 21.5; u.y = 36.5;
  u.harvest.state = 'harvest';
  u.cargo = 700;
  g.spiceCap.player = 2000;
  D.Entities.removeBuilding(g, ref);
  const v = D.Entities.createUnit(g, 'harvester', 'player', 21.6, 36.5);
  D.Orders.issue(g, [v.id], { type: 'harvest', tileX: 21, tileY: 36 });
  v.cargo = 700;
  Object.assign(v.harvest, { state: 'harvest', tileX: 21, tileY: 36 });
  step(g, 200);
  const at = [u.x, u.y, v.x, v.y];
  step(g, 200);
  assert.deepEqual([u.x, u.y, v.x, v.y], at);
  assert.ok(D.Orders.isIdleWorker(u));
  assert.equal(u.cargo, 700);
  add('refinery', 20, 28);
  step(g, 500);
  assert.equal(g.credits.player, 1400);
});

test('an open dock stays where it is', () => {
  const { g, ref, add } = stage();
  add('silo', 22, 22);
  step(g, 400);
  assert.equal(g.credits.player, 300);
  assert.deepEqual([ref.dockTileX, ref.dockTileY], [21, 22]);
});

test('multiplayer, replay, server, spectator and driving keep the fixed dock', () => {
  const old = (set) => {
    const { g, ref, u, add } = stage();
    set(g);
    add('silo', 21, 22);
    step(g, 400);
    assert.deepEqual([ref.dockTileX, ref.dockTileY], [21, 22]);
    assert.equal(g.credits.player, 0);
    assert.equal(u.cargo, 300);
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim', 'spectator']) old((g) => (g[flag] = true));
  old((g) => D.Pilot.enter(g, D.Entities.createUnit(g, 'combatTank', 'player', 5.5, 5.5)));
});
