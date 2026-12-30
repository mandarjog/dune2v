'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const MIX = ['combatTank', 'quad', 'infantry', 'trike', 'trooper', 'combatTank'];
const tough = (e) => ((e.hp = e.hpMax = 1e6), e);
const at = (t) => (t.tileW != null ? D.Entities.buildingCenter(t) : t);
const inRange = (u, t) => D.Combat.inWeaponRange(D.config.units[u.type].weapon, Math.hypot(at(t).x - u.x, at(t).y - u.y));
const step = (g) => { g.tick++; D.Orders.tick(g, 0.05); D.Combat.tick(g, 0.05); };

function stage(owner = 'player', n = 24) {
  const g = D.Game.create();
  D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
  g.map.tiles.fill(D.config.terrain.ROCK);
  D.Map.rebuildBlocked(g);
  g.units = [];
  const us = [];
  for (let i = 0; i < n; i++) us.push(tough(D.Entities.createUnit(g, MIX[i % MIX.length], owner, 42.5 + Math.floor(i / 6) * 1.1, 70.5 + ((i * 5) % 6) * 1.1)));
  return { g, us, ids: us.map((u) => u.id), foe: owner === 'player' ? 'enemy' : 'player' };
}

/** Watch a fight: drop-outs from range and the longest step in one tick. */
function watch(g, us, sec) {
  const was = new Map();
  let drops = 0, longest = 0;
  for (let i = 0; i < sec * 20; i++) {
    const prev = us.map((u) => [u.x, u.y]);
    step(g);
    us.forEach((u, k) => {
      longest = Math.max(longest, Math.hypot(u.x - prev[k][0], u.y - prev[k][1]));
      const t = u.order && u.order.type === 'attack' ? D.Entities.getById(g, u.order.targetId) : null;
      const now = !!t && inRange(u, t), w = was.get(u);
      if (w && w.t === t && w.in && !now) drops++;
      was.set(u, { t, in: now });
    });
  }
  return { drops, longest };
}
const stacked = (us) => {
  let n = 0;
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) if (Math.hypot(us[i].x - us[j].x, us[i].y - us[j].y) < 0.3) n++;
  return n;
};

for (const owner of ['player', 'enemy']) {
  test(owner + ' units on attack-move hold range without shuffling or jumping', () => {
    const { g, us, ids, foe } = stage(owner);
    const b = tough(D.Entities.createBuilding(g, 'barracks', foe, 58, 72, { complete: true }));
    D.Map.rebuildBlocked(g);
    D.Orders.issue(g, ids, { type: 'attack-move', x: 57, y: 73 });
    const r = watch(g, us, 40);
    assert.equal(r.drops, 0, 'units were shoved out of range');
    assert.ok(r.longest <= 0.111, 'a unit jumped ' + r.longest.toFixed(2) + ' tiles in one tick');
    for (const u of us) assert.ok(u.order && u.order.targetId === b.id && inRange(u, b), u.type + ' is not fighting');
    assert.ok(stacked(us) <= 2, stacked(us) + ' pairs stand inside each other');
    assert.ok(b.hp < 1e6);
  });
}

test('the unit that calls its friends into a fight joins it', () => {
  for (const owner of ['player', 'enemy']) {
    const { g, us, ids, foe } = stage(owner, 12);
    const t = tough(D.Entities.createUnit(g, 'combatTank', foe, 52, 73));
    D.Orders.issue(g, ids, { type: 'attack-move', x: 70, y: 73 });
    watch(g, us, 15);
    for (const u of us) assert.ok(u.order && u.order.targetId === t.id && inRange(u, t), u.type + ' drove on past the fight');
  }
});

test('idle defenders that pick their own target stay in range', () => {
  const { g, us } = stage('player', 12);
  const t = tough(D.Entities.createUnit(g, 'combatTank', 'enemy', 47.5, 73));
  const r = watch(g, us.concat(t), 15);
  assert.equal(r.drops, 0);
  assert.ok(r.longest <= 0.111, 'a unit jumped ' + r.longest.toFixed(2) + ' tiles in one tick');
  for (const u of us) assert.ok(inRange(u, t));
});

test('a crowd of idle units eases apart', () => {
  const { g, us } = stage('player', 8);
  us.forEach((u, i) => { u.x = 45 + Math.cos(i) * 0.15; u.y = 72 + Math.sin(i) * 0.15; });
  us[1].x = us[0].x; // two on the very same spot
  us[1].y = us[0].y;
  const r = watch(g, us, 6);
  assert.ok(r.longest <= 0.08, 'a unit jumped ' + r.longest.toFixed(2) + ' tiles in one tick');
  assert.equal(stacked(us), 0);
});

test('a move order still leads an army out of a melee', () => {
  const { g, us, ids } = stage('player', 18);
  for (let i = 0; i < 6; i++) tough(D.Entities.createUnit(g, 'combatTank', 'enemy', 48.5, 70.5 + i));
  watch(g, us, 6);
  assert.ok(us.every((u) => u.order && u.order.type === 'attack'));
  D.Orders.issue(g, ids, { type: 'move', x: 30, y: 73 });
  for (let i = 0; i < 10; i++) step(g);
  for (const u of us) assert.ok(u.order.type === 'move' && u.path.length, u.type + ' lost its path');
  watch(g, us, 30);
  for (const u of us) assert.ok(u.x < 36, u.type + ' stayed in the melee');
});

test('out of scope the old separation shove remains', () => {
  const shove = (setup) => {
    const { g, us } = stage('player', 2);
    us[1].x = us[0].x + 0.2;
    us[1].y = us[0].y;
    setup(g);
    g.tick = 2;
    const x = us[0].x;
    step(g);
    return Math.abs(us[0].x - x);
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim', 'spectator']) assert.ok(shove((g) => (g[flag] = true)) > 0.5, flag);
  assert.ok(shove((g) => D.Pilot.enter(g, D.Entities.createUnit(g, 'combatTank', 'player', 15.5, 40.5))) > 0.5, 'driving');
  assert.ok(shove(() => {}) <= 0.08);
});

test('chasers drive to free spots and keep clear of each other', () => {
  for (const owner of ['player', 'enemy']) {
    const { g, us, ids, foe } = stage(owner, 0);
    for (let i = 0; i < 8; i++) {
      const u = tough(D.Entities.createUnit(g, 'combatTank', owner, 44 + (i % 4) * 0.3, 72 + Math.floor(i / 4) * 0.3 + i * 0.01));
      us.push(u);
      ids.push(u.id);
    }
    const b = tough(D.Entities.createBuilding(g, 'barracks', foe, 58, 71, { complete: true }));
    D.Map.rebuildBlocked(g);
    D.Orders.issue(g, ids, { type: 'attack-move', x: 57, y: 72 });
    const r = watch(g, us, 30);
    assert.equal(r.drops, 0);
    for (const u of us) assert.ok(inRange(u, b));
    for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) assert.ok(Math.hypot(us[i].x - us[j].x, us[i].y - us[j].y) > 0.6, 'tanks parked inside each other');
  }
});

test('a chaser fights the enemy in reach instead of driving through it', () => {
  const { g } = stage('player', 0);
  const u = tough(D.Entities.createUnit(g, 'combatTank', 'player', 44, 72));
  const far = tough(D.Entities.createUnit(g, 'combatTank', 'enemy', 48.5, 72));
  step(g);
  assert.equal(u.order.targetId, far.id);
  far.x = 60;
  const near = tough(D.Entities.createUnit(g, 'combatTank', 'enemy', 47, 73));
  watch(g, [u], 2);
  assert.equal(u.order.targetId, near.id);
  assert.ok(u.x < 45);
  // An explicit order keeps its target.
  D.Orders.issue(g, [u.id], { type: 'attack', targetId: far.id });
  watch(g, [u], 2);
  assert.equal(u.order.targetId, far.id);
});
