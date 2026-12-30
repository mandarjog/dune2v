'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const MIX = ['combatTank', 'quad', 'infantry', 'trike', 'trooper', 'combatTank'];

function stage(flag, n = 30, owner = 'player') {
  const g = D.Game.create();
  D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
  g.map.tiles.fill(D.config.terrain.ROCK);
  D.Map.rebuildBlocked(g);
  g.units = [];
  if (flag) g[flag] = true;
  const us = [];
  for (let i = 0; i < n; i++) {
    const u = D.Entities.createUnit(g, MIX[i % MIX.length], owner, 40.5 + Math.floor(i / 6) * 1.1, 70.5 + ((i * 5) % 6) * 1.1);
    u.hp = u.hpMax = 1e6;
    us.push(u);
  }
  return { g, us, ids: us.map((u) => u.id) };
}
const tough = (e) => ((e.hp = e.hpMax = 1e6), e);
const building = (g, type = 'barracks') => {
  const b = tough(D.Entities.createBuilding(g, type, 'enemy', 56, 72, { complete: true }));
  D.Map.rebuildBlocked(g);
  return b;
};
const foe = (g, owner = 'enemy') => tough(D.Entities.createUnit(g, 'combatTank', owner, 57.5, 73.5));
const at = (t) => (t.tileW != null ? D.Entities.buildingCenter(t) : t);
const inRange = (u, t) => D.Combat.inWeaponRange(D.config.units[u.type].weapon, Math.hypot(at(t).x - u.x, at(t).y - u.y));
const run = (g, sec) => { for (let i = 0; i < sec * 20; i++) D.Game.tick(g, 0.05); };
/** Run and count how often a unit drops back out of range. */
const drops = (g, us, t, sec) => {
  let n = 0;
  const was = us.map((u) => inRange(u, t));
  for (let i = 0; i < sec * 20; i++) {
    D.Game.tick(g, 0.05);
    us.forEach((u, k) => {
      const now = inRange(u, t);
      if (was[k] && !now) n++;
      was[k] = now;
    });
  }
  return n;
};
const closest = (us) => {
  let m = Infinity;
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) m = Math.min(m, Math.hypot(us[i].x - us[j].x, us[i].y - us[j].y));
  return m;
};

test('a group attacking one target spreads out in range and stays there', () => {
  for (const make of [(g) => building(g), (g) => building(g, 'gunTurret'), (g) => foe(g)]) {
    const { g, us, ids } = stage();
    const t = make(g);
    D.Orders.issue(g, ids, { type: 'attack', targetId: t.id });
    assert.equal(drops(g, us, t, 35), 0, 'units were shoved out of range of ' + t.type);
    for (const u of us) assert.ok(inRange(u, t), u.type + ' is out of range of ' + t.type);
    assert.ok(closest(us) > 0.5, 'units stand ' + closest(us).toFixed(2) + ' apart');
    const before = us.map((u) => [u.x, u.y]), hp = t.hp;
    run(g, 8);
    assert.deepEqual(us.map((u) => [u.x, u.y]), before);
    assert.ok(t.hp < hp, 'the group keeps firing');
  }
});

test('units already in range stay where they are', () => {
  const { g, us, ids } = stage(null, 6);
  const t = tough(D.Entities.createUnit(g, 'combatTank', 'enemy', 42.5, us[0].y));
  const was = [us[0].x, us[0].y];
  D.Orders.issue(g, ids, { type: 'attack', targetId: t.id });
  run(g, 5);
  assert.deepEqual([us[0].x, us[0].y], was);
});

test('the group follows a moving target and spreads out again', () => {
  const { g, us, ids } = stage();
  const t = foe(g);
  D.Orders.issue(g, ids, { type: 'attack', targetId: t.id });
  run(g, 30);
  D.Orders.issue(g, [t.id], { type: 'move', x: 66.5, y: 80.5 });
  run(g, 12);
  assert.equal(drops(g, us, t, 38), 0);
  assert.ok(Math.hypot(t.x - 66.5, t.y - 80.5) < 1.5);
  for (const u of us) assert.ok(inRange(u, t), u.type + ' lost the target');
  assert.ok(closest(us) > 0.4, 'units stand ' + closest(us).toFixed(2) + ' apart');
});

test('posts behind a wall are reached around it', () => {
  const { g, us, ids } = stage();
  for (let y = 55; y < 96; y++) if (y !== 62 && y !== 63) g.map.tiles[y * g.map.width + 52] = D.config.terrain.CLIFF;
  const t = building(g);
  D.Orders.issue(g, ids, { type: 'attack', targetId: t.id });
  for (let i = 0; i < 180; i++) {
    assert.equal(drops(g, us, t, 0.5), 0);
    for (const u of us) assert.ok(D.Map.isWalkable(g.map, Math.floor(u.x), Math.floor(u.y)));
  }
  for (const u of us) assert.ok(inRange(u, t), u.type + ' never got round the wall');
});

test('multiplayer, replays, the server, spectators, the AI and driving keep the old chase', () => {
  const old = ({ g, us, ids }, t) => {
    const c = at(t), ways = us.map((u) => D.Path.find(g.map, u.x, u.y, c.x, c.y) || []);
    D.Orders.issue(g, ids, { type: 'attack', targetId: t.id });
    us.forEach((u, i) => {
      assert.deepEqual(u.order, { type: 'attack', targetId: t.id });
      assert.deepEqual(u.path, ways[i]);
    });
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim', 'spectator']) {
    const s = stage(flag);
    old(s, foe(s.g));
  }
  const ai = stage(null, 30, 'enemy');
  old(ai, foe(ai.g, 'player'));
  const drive = stage();
  D.Pilot.enter(drive.g, D.Entities.createUnit(drive.g, 'combatTank', 'player', 20.5, 40.5));
  old(drive, foe(drive.g));
  // Taking the wheel after the order hands the chase back.
  const later = stage();
  const t = foe(later.g);
  D.Orders.issue(later.g, later.ids, { type: 'attack', targetId: t.id });
  assert.ok(later.us[0].order.post);
  D.Pilot.enter(later.g, D.Entities.createUnit(later.g, 'combatTank', 'player', 20.5, 40.5));
  run(later.g, 1);
  for (const u of later.us) assert.ok(!u.order.post && u.path.length);
});
