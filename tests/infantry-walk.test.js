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
    assert.ok(gap(g[0], g[3]) > 1.2);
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

  it('stops when the commander leaves', () => {
    const a = add('infantry', 'player', 48, 48);
    run(2);
    D.Pilot.exit(game, me);
    run(2);
    assert.equal(D.Pilot.onFoot(game, a), false);
    assert.equal(D.Pilot.chase(game, a, 50, 48), false);
  });
});
