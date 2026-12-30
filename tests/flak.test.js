'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');
require('../js/save.js');

const flat = () => 0;
function dice(s = 7) { return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function arena() {
  const game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
  D.config.features.sandworms = false;
  game.units = [];
  game.buildings = [];
  game.power.enemy = { ratio: 1 };
  game.power.player = { ratio: 1 };
  return game;
}

function fly(game, f, secs) {
  const S = D.FPFlak.create(dice());
  const all = { fired: [], damage: 0, down: false, threat: 0 };
  for (let t = 0; t < secs; t += 0.05) {
    const r = D.FPFlak.step(S, game, f, 0.05, flat);
    all.fired.push(...r.fired);
    all.damage += r.damage;
    all.threat = Math.max(all.threat, S.threat);
    if (r.down) { all.down = true; break; }
  }
  return all;
}
const craft = (x, y, z) => ({ x, y, z, owner: 'player' });

describe('Fire at the ornithopter', () => {
  let game;
  beforeEach(() => { game = arena(); });

  it('damages a craft flying low over enemy units', () => {
    for (let i = 0; i < 4; i++) D.Entities.createUnit(game, 'combatTank', 'enemy', 40 + i, 40);
    const r = fly(game, craft(410, 20, 400), 60);
    assert.equal(r.threat, 2);
    assert.ok(r.damage > 0 && r.down);
  });

  it('ignores friendly units', () => {
    D.Entities.createUnit(game, 'combatTank', 'player', 40, 40);
    assert.equal(fly(game, craft(400, 15, 400), 5).fired.length, 0);
  });

  for (const type of ['constructionYard', 'gunTurret', 'longRangeTower']) {
    it(type + ' fires within its normal range and warns 10 m beyond it', () => {
      const b = D.Entities.createBuilding(game, type, 'enemy', 40, 40, { complete: true });
      const c = D.Entities.buildingCenter(b), reach = D.config.buildings[type].weapon.range * 10;
      const over = (h) => craft(c.x * 10, 5 + h, c.y * 10);
      const safe = fly(game, over(reach + 12), 8);
      assert.equal(safe.fired.length, 0);
      assert.equal(safe.threat, 0);
      const warned = fly(game, over(reach + 8), 8);
      assert.equal(warned.threat, 1);
      assert.ok(warned.fired.length > 0);
      assert.equal(warned.damage, 0);
      for (const r of warned.fired) assert.ok(r.warn && r.to.y < 5 + reach + 8, 'warning rounds fall short');
      const hit = fly(game, over(reach - 5), 30);
      assert.equal(hit.threat, 2);
      assert.ok(hit.damage > 0);
    });
  }

  it('leaves unpowered towers silent', () => {
    D.Entities.createBuilding(game, 'gunTurret', 'enemy', 40, 40, { complete: true });
    game.power.enemy = { ratio: 0.2 };
    assert.equal(fly(game, craft(405, 20, 405), 5).fired.length, 0);
  });

  it('is harder to hit at speed', () => {
    assert.ok(D.FPFlak.chance('shell', 20, 50, 60) < D.FPFlak.chance('shell', 20, 50, 0));
  });

  it('brings a shot-down craft to the ground', () => {
    const f = { x: 400, y: 40, z: 400, heading: 0, pitch: 0, roll: 0, speed: 30 };
    let t = 0;
    while (!D.FPFlak.fall(f, 0.05, flat, { w: 960, h: 960 }) && t < 10) t += 0.05;
    assert.ok(t < 5);
  });
});

describe('Replacing a lost ornithopter', () => {
  function skirmish() {
    const game = D.Game.create();
    D.Game.startSkirmish(game, D.MAPS.skirmish_large);
    return game;
  }

  it('takes three minutes in a skirmish and starts again from base', () => {
    const game = skirmish();
    const f = D.FPFlight.resume(game, flat);
    f.x += 200;
    D.FPFlight.park(game, f);
    assert.equal(D.FPFlak.lose(game), 180);
    assert.equal(D.FPFlak.clock(D.FPFlak.wait(game)), '3:00');
    assert.equal(D.FPFlak.rest(game, 179), false);
    assert.equal(D.FPFlak.clock(D.FPFlak.wait(game)), '0:01');
    assert.equal(D.FPFlak.rest(game, 1.5), true);
    assert.equal(D.FPFlak.wait(game), 0);
    assert.equal(D.FPFlak.hangar(game).hp, D.FPFlak.HP);
    assert.ok(!D.FPFlight.resume(game, flat).resumed);
  });

  it('is immediate in Mass armies', () => {
    const game = arena();
    assert.equal(D.FPFlak.lose(game), 0);
    assert.equal(D.FPFlak.wait(game), 0);
  });

  it('survives saving and loading, and clears for a new game', () => {
    const game = skirmish();
    D.FPFlak.lose(game);
    D.FPFlak.rest(game, 60);
    const data = JSON.parse(JSON.stringify(D.Save.serialize(game)));
    const back = D.Game.create();
    assert.ok(D.Save.loadInto(back, data));
    assert.equal(D.FPFlak.wait(back), 120);
    D.Game.startSkirmish(back, D.MAPS.skirmish_large);
    assert.equal(D.FPFlak.wait(back), 0);
  });

  it('mends a parked craft', () => {
    const game = skirmish();
    D.FPFlak.hangar(game).hp = 50;
    D.FPFlak.rest(game, 10);
    assert.ok(D.FPFlak.hangar(game).hp > 50);
  });
});
