'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2 } = require('./setup.js');

function sandMap() {
  const w = 16;
  const h = 16;
  const n = w * h;
  const tiles = new Uint8Array(n);
  const spice = new Float32Array(n);
  const T = Dune2.config.terrain;
  for (let i = 0; i < n; i++) tiles[i] = T.SAND;
  tiles[5] = T.SPICE_HEAVY;
  spice[5] = 600;
  tiles[6] = T.SPICE;
  spice[6] = 200;
  return {
    id: 'test_idle_spice',
    width: w,
    height: h,
    tiles,
    spiceAmount: spice,
    spawns: { player: { x: 2, y: 2 }, enemy: { x: 12, y: 12 } },
    wormZones: [],
  };
}

describe('idle workers and spice fade', () => {
  it('treats idle / stuck harvesters as idle workers, not ones harvesting', () => {
    const game = Dune2.Game.create();
    Dune2.Game.startSkirmish(game, sandMap(), {
      owners: ['player', 'enemy'],
      startMode: 'mcv',
      generateMap: false,
    });
    game.units = [];
    const idle = Dune2.Entities.createUnit(game, 'harvester', 'player', 3.5, 3.5);
    idle.harvest = { state: 'idle' };
    const busy = Dune2.Entities.createUnit(game, 'harvester', 'player', 4.5, 3.5);
    busy.harvest = { state: 'harvest', tileX: 5, tileY: 0 };
    const stuck = Dune2.Entities.createUnit(game, 'harvester', 'player', 5.5, 3.5);
    stuck.harvest = { state: 'moveToSpice', tileX: 5, tileY: 0 };
    stuck.stuck = true;
    const tank = Dune2.Entities.createUnit(game, 'combatTank', 'player', 6.5, 3.5);

    assert.equal(Dune2.Orders.isIdleWorker(idle), true);
    assert.equal(Dune2.Orders.isIdleWorker(busy), false);
    assert.equal(Dune2.Orders.isIdleWorker(stuck), true);
    assert.equal(Dune2.Orders.isIdleWorker(tank), false);
    assert.equal(Dune2.Orders.isIdleArmy(tank), true);
    assert.equal(Dune2.Orders.isIdleArmy(idle), false);
  });

  it('fades heavy spice to light then sand when depleted', () => {
    const game = Dune2.Game.create();
    Dune2.Game.startSkirmish(game, sandMap(), {
      owners: ['player', 'enemy'],
      startMode: 'mcv',
      generateMap: false,
    });
    const T = Dune2.config.terrain;
    assert.equal(Dune2.Map.tileAt(game.map, 5, 0), T.SPICE_HEAVY);
    Dune2.Map.setSpice(game.map, 5, 0, 200);
    assert.equal(Dune2.Map.tileAt(game.map, 5, 0), T.SPICE);
    Dune2.Map.setSpice(game.map, 5, 0, 0);
    assert.equal(Dune2.Map.tileAt(game.map, 5, 0), T.SAND);
    assert.equal(Dune2.Map.spiceAt(game.map, 5, 0), 0);
    Dune2.Map.setSpice(game.map, 6, 0, 0);
    assert.equal(Dune2.Map.tileAt(game.map, 6, 0), T.SAND);
  });
});
