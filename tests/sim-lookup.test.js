'use strict';
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

// The plain scans that the accelerated lookups must agree with.
function naiveHostile(game, u, mode) {
  const def = D.config.units[u.type];
  if (!def) return null;
  let radius;
  let minR = 0;
  if (mode === 'weapon') {
    if (!def.weapon) return null;
    radius = def.weapon.range;
    minR = def.weapon.minRange != null ? def.weapon.minRange : 0;
  } else radius = def.sight != null ? def.sight : 3;
  let best = null;
  let bestD = radius + 0.01;
  for (const o of game.units) {
    if (o.owner === u.owner || o.hp <= 0) continue;
    if (!D.Combat.canSee(game, u.owner, o.x, o.y)) continue;
    const d = Math.hypot(u.x - o.x, u.y - o.y);
    if (d < minR || d >= bestD) continue;
    bestD = d;
    best = o;
  }
  for (const b of game.buildings) {
    if (b.owner === u.owner || b.hp <= 0 || b.type === 'concrete') continue;
    const c = D.Entities.buildingCenter(b);
    if (!D.Combat.canSee(game, u.owner, c.x, c.y)) continue;
    const d = Math.hypot(u.x - c.x, u.y - c.y);
    if (d < minR || d >= bestD) continue;
    bestD = d;
    best = b;
  }
  return best;
}

function naiveById(game, id) {
  return game.units.find((u) => u.id === id) || game.buildings.find((b) => b.id === id) || null;
}

function melee(fog) {
  const game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 80, ai: false, fog, sandworms: false });
  const cy = game.buildings.find((b) => b.owner === 'enemy' && b.type === 'constructionYard');
  // Snap to a coarse lattice so that many distances tie.
  game.units.forEach((u, i) => {
    u.x = cy.tileX - 8 + ((i * 7) % 24) * 0.5;
    u.y = cy.tileY + 4 + ((i * 11) % 20) * 0.5;
  });
  game.units[3].x = -2;
  game.units[4].x = -1;
  game.units[3].y = game.units[4].y = 10;
  D.Map.recomputeFog(game, 'player');
  D.Map.recomputeFog(game, 'enemy');
  return game;
}

describe('accelerated sim lookups', () => {
  afterEach(() => {
    D.Combat.endScan();
    D.config.features.fog = true;
  });

  for (const fog of [false, true]) {
    it('find the same nearest hostile as a plain scan (fog ' + (fog ? 'on' : 'off') + ')', () => {
      const game = melee(fog);
      if (fog) {
        const vis = game.fog.player.visible;
        for (let i = 0; i < vis.length; i += 3) vis[i] = 0;
      }
      let found = 0;
      const check = () => {
        for (const u of game.units) {
          for (const mode of [null, 'weapon']) {
            const want = naiveHostile(game, u, mode);
            assert.equal(D.Combat.findHostileInRadius(game, u, mode), want);
            if (want) found++;
          }
        }
      };
      check();
      D.Combat.beginScan(game);
      check();
      // Deaths inside one scan phase.
      game.units.filter((u, i) => i % 3 === 0).forEach((u) => D.Combat.kill(game, u, null));
      const b = game.buildings.find((x) => x.owner === 'enemy' && x.type !== 'constructionYard');
      D.Combat.kill(game, b, null);
      check();
      assert.ok(found > 100);
    });
  }

  it('resolve ids like a plain scan across spawns, removals and swaps', () => {
    const game = melee(false);
    const check = () => {
      for (let id = -1; id <= D.Entities.peekNextId() + 1; id++) {
        assert.equal(D.Entities.getById(game, id), naiveById(game, id));
      }
      for (const id of [null, undefined, NaN, '1']) assert.equal(D.Entities.getById(game, id), null);
    };
    check();
    D.Entities.createUnit(game, 'trike', 'player', 40, 40);
    check();
    D.Entities.removeUnit(game, game.units[5]);
    D.Entities.createUnit(game, 'trike', 'player', 40, 40);
    check();
    D.Entities.removeBuilding(game, game.buildings[0]);
    check();
    game.units.reverse();
    check();
    game.units = game.units.slice(10);
    check();
  });
});
