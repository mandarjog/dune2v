'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'rounds.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'turrets.js'));

const R = D.FPRounds, tick = D.config.DT_SEC;

function arena() {
  const game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
  game.units = game.units.filter((u) => u.owner !== 'player').slice(0, 1);
  game.map.tiles.fill(D.config.terrain.SAND);
  D.Map.rebuildBlocked(game);
  return game;
}

describe('FPRounds', () => {
  it('knows the tick on which the simulation bursts a shell', () => {
    const game = arena();
    for (const type of ['combatTank', 'siegeTank']) {
      const u = D.Entities.createUnit(game, type, 'player', 40, 40);
      for (const d of [0.8, 1.6, 2.2, 3.6, 3.37, 4.4]) {
        u.weapon.cooldownLeft = 0; u.weapon.ammo = 8;
        assert.ok(D.Combat.fireManual(game, u, null, 40 + d, 40).ok);
        const s = game.projectiles[game.projectiles.length - 1];
        const want = Math.round(R.timeLeft(s, 0, tick) / tick);
        let n = 0;
        while (game.projectiles.includes(s)) { D.Combat.tick(game, tick); n++; }
        assert.equal(want, n, `${type} at ${d}`);
      }
      game.units.splice(game.units.indexOf(u), 1);
    }
  });

  it('flies evenly from the muzzle and arrives with the burst', () => {
    const f = R.begin({ x: 0, y: 2, z: 0 }, { x: 40, y: 0.25, z: 0 }, false, () => 0);
    const dt = 1 / 60, total = 0.5, steps = [];
    let k = 0;
    for (let i = 1; i < 30; i++) {
      R.advance(f, dt, total - i * dt);
      steps.push(f.k - k); k = f.k;
    }
    for (const s of steps) assert.ok(Math.abs(s - 1 / 30) < 1e-6);
    assert.ok(Math.abs(f.speed - f.len / total) < 1e-3);
    assert.equal(R.advance(f, dt, 0), 1);
  });

  it('keeps the arcs turrets are laid on, and clears a rise', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    assert.ok(src.includes(`over() ? 14 : ${R.ARC_HEAVY}`) && src.includes(`over() ? 1.5 : ${R.ARC}`));
    const K = { lo: -9, hi: 9 };
    assert.ok(Math.abs(D.FPTurrets.elevation(K, true, 0, 60, 0, false) - Math.atan2(Math.PI * R.ARC_HEAVY, 60)) < 1e-9);
    assert.ok(Math.abs(D.FPTurrets.elevation(K, false, 0, 60, 0, false) - Math.atan2(Math.PI * R.ARC, 60)) < 1e-9);
    const m = { x: 0, y: 2, z: 0 }, e = { x: 40, y: 1.2, z: 0 };
    assert.equal(R.begin(m, e, false, () => 0).arc, R.ARC);
    const hill = (x) => 3 * Math.max(0, 1 - Math.abs(x - 20) / 10);
    const f = R.begin(m, e, false, hill);
    for (let x = 5; x <= 35; x++) assert.ok(R.heightOn(f, x / 40) > hill(x));
  });
});
