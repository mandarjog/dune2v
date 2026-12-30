'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2 } = require('./setup.js');

describe('Scenario.mass armies', () => {
  it('starts a normal playing skirmish with large armies both sides', () => {
    const game = Dune2.Game.create();
    const r = Dune2.Scenario.startMassArmies(game, { perSide: 40, ai: true });
    assert.equal(game.phase, 'playing');
    assert.equal(game.multiplayer, false);
    assert.equal(game.localOwner, 'player');
    assert.ok(r.player >= 35, 'player army ' + r.player);
    assert.ok(r.enemy >= 35, 'enemy army ' + r.enemy);
    assert.ok(
      game.buildings.some((b) => b.owner === 'player' && b.type === 'constructionYard')
    );
    assert.ok(
      game.buildings.some((b) => b.owner === 'enemy' && b.type === 'constructionYard')
    );
    // Enemy-only gun turret ring near CY; player has none from scenario boost
    const pTurrets = game.buildings.filter(
      (b) => b.owner === 'player' && b.type === 'gunTurret'
    ).length;
    const eTurrets = game.buildings.filter(
      (b) => b.owner === 'enemy' && b.type === 'gunTurret'
    );
    assert.equal(pTurrets, 0, 'player has no scenario turrets');
    assert.ok(
      eTurrets.length >= 6,
      'enemy defense turrets ' + eTurrets.length + ' (need ≥6)'
    );
    const cy = game.buildings.find(
      (b) => b.owner === 'enemy' && b.type === 'constructionYard'
    );
    assert.ok(cy, 'enemy CY');
    const cx = cy.tileX + cy.tileW / 2;
    const cyY = cy.tileY + cy.tileH / 2;
    for (const t of eTurrets) {
      const d = Math.hypot(t.tileX + 0.5 - cx, t.tileY + 0.5 - cyY);
      assert.ok(d <= 14, 'turret near CY dist=' + d.toFixed(1) + ' @' + t.tileX + ',' + t.tileY);
    }
    // Turrets need powerRatio ≥ 0.5 or they stay offline
    const ePow = game.power.enemy;
    assert.ok(
      ePow && ePow.ratio >= 0.5,
      'enemy power for turrets got ' + (ePow && ePow.ratio)
    );
    // Mass defaults FOW off so defenses are visible
    assert.equal(Dune2.config.features.fog, false);
    assert.equal(Dune2.config.features.ai, true);
    // Select-all path: issue move should path (hybrid flow for large group)
    const ids = game.units.filter((u) => u.owner === 'player' && u.type !== 'harvester').map((u) => u.id);
    assert.ok(ids.length >= 30);
    Dune2.Orders.issue(game, ids.slice(0, 40), { type: 'move', x: 48.5, y: 48.5 });
    assert.match(game.stats.pathLastBackend, /^flow/);
    let withPath = 0;
    for (const id of ids.slice(0, 40)) {
      const u = game.units.find((x) => x.id === id);
      if (u && u.path && u.path.length) withPath++;
    }
    assert.ok(withPath >= 30, 'mass move paths ' + withPath);
  });

  const HOUSES = ['atreides', 'harkonnen', 'ordos'];
  const start = (opts) => {
    const game = Dune2.Game.create();
    const r = Dune2.Scenario.startMassArmies(game, Object.assign({ ai: false, sandworms: false }, opts));
    return { game, r };
  };

  it('places every unit on open ground clear of buildings', () => {
    for (const house of HOUSES) for (const perSide of [10, 80, 250]) {
      const { game, r } = start({ house, perSide });
      assert.equal(r.player, perSide);
      assert.equal(r.enemy, perSide);
      const { width: W, height: H } = game.map;
      const open = new Uint8Array(W * H), todo = [[W >> 1, H >> 1]];
      open[(H >> 1) * W + (W >> 1)] = 1;
      while (todo.length) {
        const [x, y] = todo.pop();
        for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (a < 0 || b < 0 || a >= W || b >= H || open[b * W + a] || !Dune2.Map.isWalkable(game.map, a, b)) continue;
          open[b * W + a] = 1;
          todo.push([a, b]);
        }
      }
      const seen = new Set();
      for (const u of game.units) {
        const x = Math.floor(u.x), y = Math.floor(u.y);
        assert.ok(open[y * W + x], `${house} ${perSide}: ${u.type} trapped at ${x},${y}`);
        assert.ok(!seen.has(y * W + x), 'two units on one tile');
        seen.add(y * W + x);
        if (u.type === 'harvester') continue;
        const near = game.buildings.find((b) => b.type !== 'concrete' && x >= b.tileX - 1 && x <= b.tileX + b.tileW && y >= b.tileY - 1 && y <= b.tileY + b.tileH);
        assert.ok(!near, `${u.type} against a ${near && near.type}`);
      }
    }
  });

  it('lets the player take any house, each with its own special unit', () => {
    for (const house of HOUSES) {
      const { game, r } = start({ house, perSide: 80 });
      const me = Dune2.Game.me(game), foe = Dune2.Game.foe(game);
      assert.equal(Dune2.Seats.houseId(me), house);
      assert.notEqual(me, foe);
      assert.equal(game.units.filter((u) => u.owner === me && u.type !== 'harvester').length, r.player);
      const turrets = game.buildings.filter((b) => b.type === 'gunTurret');
      assert.ok(turrets.length >= 6 && turrets.every((b) => b.owner === foe));
      assert.ok(game.power[foe].ratio >= 0.5);
      assert.ok(game.units.some((u) => Dune2.Pilot.canPilot(game, u)));
      for (const o of [me, foe]) {
        const h = Dune2.Seats.houseId(o);
        const n = (t) => game.units.filter((u) => u.owner === o && u.type === t).length;
        assert.equal(n('siegeTank') > 0, h === 'harkonnen');
        assert.equal(n('saboteur') > 0, h === 'ordos');
        for (const u of game.units) if (u.owner === o) assert.ok(Dune2.Seats.allows(o, Dune2.config.units[u.type]));
      }
    }
    const { game } = start({ house: 'harkonnen', perSide: 250 });
    assert.equal(game.units.filter((u) => u.type === 'siegeTank').length, Dune2.config.units.siegeTank.maxCount);
    assert.equal(Dune2.Scenario.parseOpts(new URLSearchParams('house=ordos')).house, 'ordos');
  });
});
