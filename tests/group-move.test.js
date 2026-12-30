'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const MIX = ['combatTank', 'quad', 'infantry', 'trike', 'trooper'];

function stage(flag, ground = 'SAND') {
  const g = D.Game.create();
  D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
  g.map.tiles.fill(D.config.terrain[ground]);
  D.Map.rebuildBlocked(g);
  g.units = [];
  if (flag) g[flag] = true;
  const us = [];
  // Spawned back to front and scrambled sideways, so id order would cross.
  for (let i = 0; i < 36; i++) us.push(D.Entities.createUnit(g, MIX[i % MIX.length], 'player', 40.5 + Math.floor(i / 6) * 1.2, 70.5 + ((i * 5) % 6) * 1.2));
  return { g, us, ids: us.map((u) => u.id) };
}
const length = (u) => {
  let l = 0, p = u;
  for (const q of u.path) (l += Math.hypot(q.x - p.x, q.y - p.y)), (p = q);
  return l;
};
const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const crossings = (us) => {
  let n = 0;
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) {
    const a = us[i], b = us[j];
    if (side(a, a.order, b) * side(a, a.order, b.order) < 0 && side(b, b.order, a) * side(b, b.order, a.order) < 0) n++;
  }
  return n;
};

test('a group heads straight for its own places without crossing', () => {
  for (const type of ['move', 'attack-move']) {
    const { g, us, ids } = stage();
    D.Orders.issue(g, ids, { type, x: 62.5, y: 80.5 });
    assert.equal(new Set(us.map((u) => u.order.x + ',' + u.order.y)).size, us.length);
    for (const u of us) assert.ok(length(u) < Math.hypot(u.order.x - u.x, u.order.y - u.y) + 0.01);
    const old = stage('multiplayer');
    D.Orders.issue(old.g, old.ids, { type, x: 62.5, y: 80.5 });
    assert.ok(crossings(us) < crossings(old.us) / 4, crossings(us) + ' vs ' + crossings(old.us));
    // The front rank takes the far side.
    const front = us.slice(30), rear = us.slice(0, 6);
    const avg = (l) => l.reduce((a, u) => a + u.order.x, 0) / l.length;
    assert.ok(avg(front) > avg(rear) + 3);
  }
});

test('places behind a wall are reached around it', () => {
  const { g, us, ids } = stage();
  for (let y = 60; y < 96; y++) if (y !== 66 && y !== 67) g.map.tiles[y * g.map.width + 55] = D.config.terrain.CLIFF;
  D.Orders.issue(g, ids, { type: 'move', x: 57.5, y: 74.5 });
  for (const u of us) {
    let p = u;
    for (const q of u.path) {
      for (let k = 1; k <= 8; k++) {
        const x = p.x + ((q.x - p.x) * k) / 8, y = p.y + ((q.y - p.y) * k) / 8;
        assert.ok(D.Map.isWalkable(g.map, Math.floor(x), Math.floor(y)), 'path crosses the wall');
      }
      p = q;
    }
  }
  const goals = us.map((u) => ({ x: u.order.x, y: u.order.y }));
  for (let t = 0; t < 20 * 120 && us.some((u) => u.order); t++) D.Game.tick(g, 0.05);
  us.forEach((u, i) => {
    assert.ok(!u.order);
    assert.ok(Math.hypot(u.x - goals[i].x, u.y - goals[i].y) < 1.5);
  });
});

test('multiplayer, replays, the server and the AI keep the shared route', () => {
  const kept = (us) => {
    const sorted = us.slice().sort((a, b) => a.id - b.id);
    assert.equal(Math.floor(sorted[0].order.x), 62);
    assert.equal(Math.floor(sorted[0].order.y), 80);
    assert.ok(us.some((u) => length(u) > Math.hypot(u.order.x - u.x, u.order.y - u.y) + 1));
  };
  for (const flag of ['multiplayer', 'replay', '_serverSim']) {
    const { g, us, ids } = stage(flag);
    D.Orders.issue(g, ids, { type: 'move', x: 62.5, y: 80.5 });
    kept(us);
  }
  const { g, us, ids } = stage();
  for (const u of us) u.owner = 'enemy';
  D.Orders.issue(g, ids, { type: 'attack-move', x: 62.5, y: 80.5 });
  kept(us);
});

test('a hull stops where its unit stops instead of backing up', () => {
  const { g, us, ids } = stage(null, 'ROCK');
  D.Orders.issue(g, ids, { type: 'move', x: 62.5, y: 74.5 });
  const hulls = us.filter((u) => D.config.units[u.type].kind === 'vehicle').map((u) => ({ u, s: D.FPDrive.create(u.x * 10, u.y * 10, 0), o: { type: u.type, top: D.Orders.speedOf(g, u) * 10, free: () => true } }));
  let backed = 0;
  for (let t = 0; t < 20 * 35; t++) {
    D.Game.tick(g, 0.05);
    for (const h of hulls) {
      D.FPDrive.step(h.s, h.u.x * 10, h.u.y * 10, 0.05, D.FPDrive.route(h.o, h.u, null));
      if (h.s.speed < -0.8 && !h.backed) (h.backed = true), backed++;
    }
  }
  assert.equal(backed, 0);
  for (const h of hulls) assert.ok(!h.u.order && Math.hypot(h.s.x - h.u.x * 10, h.s.z - h.u.y * 10) < 2.5);
});
