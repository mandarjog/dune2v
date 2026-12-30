'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');
if (!D.Save) require('../js/save.js');

function arena() {
  D.config.build.maxArmySize = 35;
  const game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false, house: 'harkonnen' });
  D.config.features.recharge = true;
  game.units = [];
  game.map.tiles.fill(D.config.terrain.SAND);
  D.Map.rebuildBlocked(game);
  return game;
}
const run = (game, sec) => { for (let i = 0; i < Math.round(sec * 20); i++) D.Game.tick(game, D.config.DT_SEC); };
const add = (game, type, owner, x, y) => D.Entities.createUnit(game, type, owner, x, y);
const passive = (u) => ((u.weapon.cooldownLeft = 1e9), u);
const copy = (game) => JSON.parse(JSON.stringify(D.Save.serialize(game)));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

describe('saboteur balance', () => {
  let game, sab;
  beforeEach(() => {
    game = arena();
    sab = passive(add(game, 'saboteur', 'player', 48.5, 48.5));
  });
  const hurt = () => {
    const foe = add(game, 'infantry', 'enemy', 47, 48.5);
    assert.ok(D.Combat.fireManual(game, foe, sab, sab.x, sab.y).ok);
    D.Entities.removeUnit(game, foe);
  };

  for (const type of ['infantry', 'combatTank']) {
    it(`one ${type} kills a passive saboteur`, () => {
      const foe = add(game, type, 'enemy', 46.5, 48.5);
      D.Orders.issue(game, [foe.id], { type: 'attack', targetId: sab.id });
      for (let s = 0; s < 120 && sab.hp > 0; s++) run(game, 1);
      assert.equal(sab.hp, 0);
    });
  }

  it('regen waits 10 s after damage, then resumes at 2 HP/s', () => {
    sab.hp = 40;
    hurt();
    const hp = sab.hp;
    assert.ok(hp < 40);
    run(game, 6);
    hurt(); // a second hit restarts the wait
    const hp2 = sab.hp;
    run(game, 10);
    assert.equal(sab.hp, hp2);
    run(game, 5);
    near(sab.hp, hp2 + 10);
  });

  it('splash and detonation also hold off regen', () => {
    const foe = add(game, 'infantry', 'enemy', 47, 48.5);
    assert.ok(D.Combat.fireManual(game, foe, null, sab.x, sab.y).ok);
    assert.equal(sab.regenWait, 10);
    delete sab.regenWait;
    const bomb = add(game, 'saboteur', 'enemy', 49.5, 48.5);
    assert.ok(D.Orders.tryDetonate(game, bomb));
    assert.equal(sab.regenWait, 10);
    assert.equal(foe.regenWait, undefined);
  });

  it('keeps the wait through saves and keyframes, and loads saves without it', () => {
    hurt();
    run(game, 4);
    const data = copy(game);
    for (const load of ['loadInto', 'applyReplayKeyframe', 'applyNetState']) {
      const back = D.Game.create();
      assert.ok(D.Save.loadInto(back, copy(game)));
      assert.ok(D.Save[load](back, JSON.parse(JSON.stringify(data))));
      near(back.units.find((u) => u.id === sab.id).regenWait, 6);
    }
    const old = copy(game);
    for (const u of old.units) { delete u.regenWait; u.hpMax = 100; u.hp = 50; }
    const back = D.Game.create();
    assert.ok(D.Save.loadInto(back, old));
    const u = back.units[0];
    assert.equal(u.regenWait, undefined);
    run(back, 1);
    near(u.hp, 52);
  });

  it('caps saboteurs at 5 in production and mass armies', () => {
    const g = D.Game.create();
    D.Scenario.startMassArmies(g, { perSide: 250, ai: false, sandworms: false, house: 'ordos' });
    const mine = () => g.units.filter((u) => u.owner === 'p2' && u.type === 'saboteur');
    assert.equal(mine().length, 5);
    assert.equal(g.units.filter((u) => u.type === 'siegeTank').length, 12);
    const bar = g.buildings.find((b) => b.owner === 'p2' && b.type === 'barracks');
    assert.ok(bar);
    assert.equal(D.Economy.enqueueUnit(g, bar.id, 'saboteur').reason, 'type_cap');
    D.Entities.removeUnit(g, mine()[0]);
    assert.ok(D.Economy.enqueueUnit(g, bar.id, 'saboteur').ok);
    assert.equal(D.Economy.enqueueUnit(g, bar.id, 'saboteur').reason, 'type_cap');

    const h = D.Game.create();
    D.Scenario.startMassArmies(h, { perSide: 80, ai: false, sandworms: false, house: 'ordos' });
    assert.equal(h.units.filter((u) => u.type === 'saboteur').length, 4);
    assert.equal(h.units.filter((u) => u.type === 'siegeTank').length, 8);
  });
});

describe('piloted siege tank', () => {
  let game, siege;
  beforeEach(() => {
    game = arena();
    siege = add(game, 'siegeTank', 'enemy', 48.5, 48.5);
  });
  const shoot = (u, t, part) => {
    const hp = t.hp;
    u.weapon.cooldownLeft = 0;
    assert.ok(D.Pilot.fire(game, u, { targetId: t.id, part }).ok);
    run(game, 2);
    return hp - t.hp;
  };

  it('drives with 675 HP and 20-damage shells', () => {
    const foe = passive(add(game, 'trike', 'player', 52.5, 48.5));
    foe.hp = foe.hpMax = 1000;
    assert.ok(D.Pilot.enter(game, siege));
    assert.equal(siege.hpMax, 675);
    assert.equal(siege.hp, 675);
    assert.equal(siege.weapon.ammoMax, 8);
    assert.equal(D.Pilot.weaponOf(siege).damage, 20);
    assert.equal(shoot(siege, foe), 22); // 20 × 1.1
    assert.ok(D.Pilot.fire(game, siege, { x: foe.x, y: foe.y }).ok);
    run(game, 2);
    assert.equal(foe.hp, 1000 - 44);
    assert.equal(D.config.units.siegeTank.weapon.damage, 27);
    D.Pilot.exit(game, siege);
    assert.equal(siege.hpMax, 300);
    siege.weapon.ammo = 3;
    D.Orders.issue(game, [siege.id], { type: 'attack', targetId: foe.id });
    run(game, 2);
    assert.equal(foe.hp, 1000 - 44 - 29); // 27 × 1.1
  });

  it('keeps its health through entering, leaving and saving', () => {
    siege.hp = 173;
    for (let i = 0; i < 5; i++) {
      D.Pilot.enter(game, siege);
      near(siege.hp, 173 * 2.25);
      D.Pilot.exit(game, siege);
      near(siege.hp, 173);
      assert.equal(siege.hpMax, 300);
    }
    D.Pilot.enter(game, siege);
    siege.hp -= 45;
    const saved = copy(game).units.find((u) => u.id === siege.id);
    near(saved.hp, 153);
    assert.equal(saved.hpMax, 300);
    const other = add(game, 'combatTank', 'enemy', 44.5, 48.5);
    assert.ok(D.Pilot.transfer(game, siege, other));
    near(siege.hp, 153);
    assert.equal(other.hpMax, 660);
    assert.equal(D.Pilot.weaponOf(other).damage, 18);
  });

  it('still destroys a vehicle with two crew hits', () => {
    const foe = passive(add(game, 'combatTank', 'player', 52.5, 48.5));
    D.Pilot.enter(game, siege);
    assert.equal(shoot(siege, foe, 'crew'), 20);
    shoot(siege, foe, 'crew');
    assert.equal(foe.hp, 0);
  });
});
