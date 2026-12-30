'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

describe('Infantry on foot near the commander', () => {
  let game, me;
  const add = (t, o, x, y) => D.Entities.createUnit(game, t, o, x, y);
  const ids = (a) => a.map((u) => u.id);
  const squad = (o, x, y, n, t) => Array.from({ length: n }, (_, i) => add(t || (i % 3 === 2 ? 'trooper' : 'infantry'), o, x + (i % 4) * 0.9, y + Math.floor(i / 4) * 0.9));
  /** Run n ticks and return the longest single step any soldier took, in walking steps. */
  function run(n) {
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const was = game.units.filter((u) => D.config.units[u.type].kind === 'infantry').map((u) => [u, u.x, u.y]);
      D.Game.tick(game, D.config.DT_SEC);
      for (const [u, x, y] of was) if (u.hp > 0) worst = Math.max(worst, Math.hypot(u.x - x, u.y - y) / (D.config.units[u.type].speed * D.config.DT_SEC));
    }
    return worst;
  }
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  beforeEach(() => {
    D.rng.seed(7);
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    me = add('harvester', 'player', 48.5, 43.5);
    D.Pilot.enter(game, me);
  });

  it('steps apart without jumping', () => {
    const a = add('infantry', 'player', 48, 48), b = add('infantry', 'player', 48.3, 48.05);
    assert.ok(run(100) < 1.6);
    assert.ok(gap(a, b) > 0.55, 'gap ' + gap(a, b));
  });

  it('keeps its target in range while making room', () => {
    const e = add('harvester', 'enemy', 52, 48);
    e.hp = e.hpMax = 1e5;
    const g = [0, 1, 2, 3].map((i) => add('infantry', 'player', 49.55 + (i % 2) * 0.05, 47.7 + i * 0.2));
    D.Orders.issue(game, ids(g), { type: 'attack', targetId: e.id });
    let worst = 0;
    for (let i = 0; i < 160; i++) {
      worst = Math.max(worst, run(1));
      for (const u of g) assert.ok(gap(u, e) <= D.config.units.infantry.weapon.range, 'left range');
    }
    assert.ok(worst < 1.6);
    assert.ok(gap(g[0], g[3]) > 0.9, 'spread ' + gap(g[0], g[3]));
  });

  it('gets a whole group to where it was sent', () => {
    const g = squad('player', 41, 47, 12);
    D.Orders.issue(game, ids(g), { type: 'move', x: 54.5, y: 49.5 });
    assert.ok(run(700) < 1.6);
    for (const u of g) {
      assert.equal(u.order, null);
      assert.ok(gap(u, { x: 54.5, y: 49.5 }) < 4);
    }
  });

  it('brings a whole group into range of one target', () => {
    const e = add('harvester', 'enemy', 53, 48.5);
    e.hp = e.hpMax = 1e5;
    const g = squad('player', 42, 47, 12);
    g.push(add('combatTank', 'player', 46, 48.5));
    D.Orders.issue(game, ids(g), { type: 'attack', targetId: e.id });
    assert.ok(run(700) < 1.6);
    for (const u of g) assert.ok(gap(u, e) <= D.config.units[u.type].weapon.range + 1e-6, u.type + ' at ' + gap(u, e));
  });

  it('walks round a wall', () => {
    for (let y = 44; y < 54; y++) game.map.tiles[y * game.map.width + 48] = D.config.terrain.CLIFF;
    D.Map.rebuildBlocked(game);
    me.y = 40.5;
    const g = squad('player', 43, 48, 4, 'infantry');
    const e = add('harvester', 'enemy', 51.5, 48.5);
    e.hp = e.hpMax = 1e5;
    D.Orders.issue(game, ids(g), { type: 'attack', targetId: e.id });
    for (let i = 0; i < 900; i++) {
      D.Game.tick(game, D.config.DT_SEC);
      for (const u of g) assert.ok(D.Map.isWalkable(game.map, Math.floor(u.x), Math.floor(u.y)));
    }
    for (const u of g) assert.ok(gap(u, e) <= 2.5 + 1e-6, 'at ' + gap(u, e));
  });

  it('plays out the same fight twice', () => {
    const fight = () => {
      D.rng.seed(11);
      D.Entities.setNextId(500);
      const g = D.Game.create();
      D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
      g.units = [];
      g.map.tiles.fill(D.config.terrain.SAND);
      D.Map.rebuildBlocked(g);
      game = g;
      D.Pilot.enter(g, add('harvester', 'player', 48.5, 43.5));
      const a = squad('player', 42, 47, 8), b = squad('enemy', 52, 47, 8);
      D.Orders.issue(g, ids(a), { type: 'attack-move', x: 54, y: 48 });
      D.Orders.issue(g, ids(b), { type: 'attack-move', x: 43, y: 48 });
      assert.ok(run(600) < 1.6);
      return g.units.map((u) => [u.x, u.y, u.hp].join()).join(';');
    };
    assert.equal(fight(), fight());
  });

  it('turns from a far shared target to an enemy in reach', () => {
    const far = add('combatTank', 'enemy', 56, 48), near = add('infantry', 'enemy', 50, 49);
    far.hp = far.hpMax = near.hp = near.hpMax = 1e5;
    // A chain of friends carries the far target back to the soldier.
    for (let x = 49.5; x < 53; x += 1.5) add('trike', 'player', x, 48).hp = 1e5;
    const a = add('infantry', 'player', 48, 48);
    near.x = 60;
    run(3);
    assert.equal(a.order && a.order.targetId, far.id);
    near.x = 49.5; near.y = 49;
    run(15);
    assert.equal(a.order.targetId, near.id);
  });

  it('keeps an ordered target', () => {
    const far = add('harvester', 'enemy', 54, 48), near = add('harvester', 'enemy', 49, 49.5);
    far.hp = far.hpMax = near.hp = near.hpMax = 1e5;
    const a = add('infantry', 'player', 48, 48);
    D.Orders.issue(game, [a.id], { type: 'attack', targetId: far.id });
    run(20);
    assert.equal(a.order.targetId, far.id);
  });

  it('closes inside its reach and then holds still', () => {
    const e = add('harvester', 'enemy', 53, 48);
    e.hp = e.hpMax = 1e5;
    const g = squad('player', 47, 47.5, 6, 'infantry');
    D.Orders.issue(game, ids(g), { type: 'attack-move', x: 56, y: 48 });
    run(200);
    const was = g.map((u) => [u.x, u.y]);
    run(100);
    g.forEach((u, i) => {
      assert.ok(gap(u, e) < 2.5 - 0.1, 'inside reach: ' + gap(u, e));
      assert.ok(Math.hypot(u.x - was[i][0], u.y - was[i][1]) < 0.02, 'held still');
    });
  });

  it('chooses to fight from beside a halted friendly tank', () => {
    const e = add('harvester', 'enemy', 53, 48);
    e.hp = e.hpMax = 1e5;
    const tank = add('combatTank', 'player', 51.6, 48.9);
    tank.trackHits = 2;
    const a = add('infantry', 'player', 48.5, 48);
    D.Orders.issue(game, [a.id], { type: 'attack-move', x: 56, y: 48 });
    run(200);
    assert.ok(gap(a, tank) < 0.8, 'beside the tank: ' + gap(a, tank));
    assert.ok(gap(a, e) > gap(tank, e), 'on the far side from the enemy');
  });

  it('stops when the commander leaves', () => {
    const a = add('infantry', 'player', 48, 48);
    run(2);
    D.Pilot.exit(game, me);
    run(2);
    assert.equal(D.Pilot.onFoot(game, a), false);
    assert.equal(D.Pilot.chase(game, a, 50, 48), false);
  });
});
