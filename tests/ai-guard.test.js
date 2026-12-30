'use strict';
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

function setup(house) {
  const game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 20, ai: true, sandworms: false, house });
  D.config.features.sandworms = false;
  D.config.features.ai = true;
  const me = D.Game.me(game), ai = D.Game.foe(game);
  game.units = game.units.filter((u) => u.owner === ai);
  const cy = game.buildings.find((b) => b.owner === ai && b.type === 'constructionYard');
  const c = D.Entities.buildingCenter(cy);
  const far = (b) => { const p = D.Entities.buildingCenter(b); return Math.hypot(p.x - c.x, p.y - c.y); };
  const edge = game.buildings.filter((b) => b.owner === ai && b !== cy).sort((a, b) => far(b) - far(a))[0];
  return { game, me, ai, cy, c, edge };
}
const think = (game) => { game.tick += D.config.ai.tickEvery - (game.tick % D.config.ai.tickEvery); D.AI.tick(game, D.config.DT_SEC); };

describe('AI guard for its Construction Yard', () => {
  const was = D.config.features.ai;
  afterEach(() => { D.config.features.ai = was; });

  for (const house of ['atreides', 'harkonnen']) {
    it('sends some idle units to the yard when the base is hit (' + house + ')', () => {
      const { game, me, ai, c, edge } = setup(house);
      think(game);
      assert.equal(D.AI.guards(game, ai).length, 0);
      const e = D.Entities.buildingCenter(edge);
      const raider = D.Entities.createUnit(game, 'combatTank', me, e.x + 3, e.y);
      D.Combat.fireManual(game, raider, edge, e.x, e.y);
      for (let i = 0; i < 20; i++) D.Combat.tick(game, D.config.DT_SEC);
      assert.ok(edge.hp < edge.hpMax);
      D.Entities.removeUnit(game, raider);
      const busy = game.units.find((u) => u.owner === ai && u.weapon);
      D.Orders.issue(game, [busy.id], { type: 'move', x: 48, y: 48 });
      think(game);
      const ids = D.AI.guards(game, ai);
      const cfg = D.config.ai.hqGuard;
      assert.ok(ids.length >= cfg.min && ids.length <= cfg.max, 'guards: ' + ids.length);
      assert.ok(!ids.includes(busy.id), 'busy units keep their orders');
      const guards = ids.map((id) => D.Entities.getById(game, id));
      const gap = () => guards.reduce((s, u) => s + Math.hypot(u.x - c.x, u.y - c.y), 0) / guards.length;
      const before = gap();
      for (let i = 0; i < 500; i++) { game.tick++; D.Orders.tick(game, D.config.DT_SEC); }
      assert.ok(gap() < before - 3 && gap() < 8, `guards closed from ${before} to ${gap()}`);
    });
  }

  it('keeps guards home through an attack wave and releases them later', () => {
    const { game, ai, edge } = setup('atreides');
    D.AI.noteHit(game, edge);
    think(game);
    const ids = D.AI.guards(game, ai);
    const orders = ids.map((id) => D.Entities.getById(game, id).order);
    game.ai.waveAt = -1e6;
    think(game);
    assert.deepEqual(ids.map((id) => D.Entities.getById(game, id).order), orders);
    game.tick += (D.config.ai.hqGuard.holdSec + 1) / D.config.DT_SEC;
    think(game);
    assert.equal(D.AI.guards(game, ai).length, 0);
  });

  it('never commands the human side', () => {
    const { game, me } = setup('atreides');
    D.AI.noteHit(game, game.buildings.find((b) => b.owner === me));
    think(game);
    assert.equal(D.AI.guards(game, me).length, 0);
  });
});
