'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const run = (game, n) => { for (let i = 0; i < n; i++) D.Game.tick(game, D.config.DT_SEC); };

describe('Commander controls', () => {
  let game, tank;
  const add = (type, owner, x, y) => D.Entities.createUnit(game, type, owner, x, y);
  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false;
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    tank = add('combatTank', 'player', 40.5, 40.5);
    tank.facing = 0;
    D.Pilot.enter(game, tank);
  });

  it('reaches twice as far without changing the shared weapon', () => {
    const foe = add('harvester', 'enemy', 47.5, 40.5);
    assert.equal(D.Pilot.fire(game, tank, { targetId: foe.id }).targetId, foe.id);
    run(game, 30);
    assert.ok(foe.hp < foe.hpMax);
    assert.equal(D.config.units.combatTank.weapon.range, 4);
    assert.ok(D.Pilot.sightOf(tank) > D.Pilot.weaponOf(tank).range);
  });

  it('makes weak spots harder to hit past normal range', () => {
    const near = D.config.units.combatTank.weapon.range, far = D.Pilot.weaponOf(tank).range;
    const low = D.config.pilot.farPrecision;
    assert.equal(D.Pilot.precision(tank, near), 1);
    assert.ok(Math.abs(D.Pilot.precision(tank, (near + far) / 2) - (1 + low) / 2) < 1e-9);
    assert.ok(Math.abs(D.Pilot.precision(tank, far) - low) < 1e-9);
    const rand = Math.random;
    const shoot = (from, foe, roll) => {
      from.weapon.cooldownLeft = 0;
      Math.random = () => roll;
      const r = D.Pilot.fire(game, from, { targetId: foe.id, part: 'crew' });
      Math.random = rand;
      let seen = null;
      const look = () => { for (const f of game.fx || []) if (f.partHit) seen = f.partHit; };
      look();
      for (let i = 0; i < 30; i++) (run(game, 1), look());
      return [!!r.strayed, seen];
    };
    const foe = add('combatTank', 'enemy', 47.5, 40.5);
    foe.hp = foe.hpMax = 5000;
    assert.deepEqual(shoot(tank, foe, 0.99), [true, 'stray']);
    assert.ok(!foe.critHits && foe.hp < 5000);
    assert.deepEqual(shoot(tank, foe, 0.01), [false, 'critical']);
    const quad = add('quad', 'player', 47.5, 46);
    D.Pilot.enter(game, quad);
    assert.deepEqual(shoot(quad, foe, 0.99), [true, 'stray']);
    assert.equal(foe.critHits, 1);
  });

  it('eases into a turn', () => {
    D.Pilot.setInput(tank, 0, 1);
    run(game, 1);
    const first = tank.facing;
    run(game, 10);
    const f = tank.facing;
    run(game, 1);
    assert.ok(first > 0 && first < (tank.facing - f) * 0.6);
  });

  it('brings the hull round to the aim and stops there', () => {
    D.Pilot.setInput(tank, 0, 0, 5.5, { align: true });
    run(game, 60);
    assert.ok(Math.abs(D.FPFrame.angleDiff(tank.facing, 5.5)) < 0.01);
  });

  it('runs overdrive until spent, then recovers', () => {
    const top = D.Orders.speedOf(game, tank);
    D.Pilot.setInput(tank, 1, 0, 0, { boost: true });
    run(game, 40);
    assert.ok(Math.abs(tank.pilot.speed - top * D.config.pilot.boostScale) < 1e-6);
    run(game, 90);
    assert.ok(tank.pilot.spent && !tank.pilot.boosting);
    D.Pilot.setInput(tank, 0, 0, 0, { boost: false });
    run(game, 200);
    assert.equal(tank.pilot.charge, 1);
  });

  it('slides along a wall at a shallow angle', () => {
    for (let x = 35; x < 70; x++) D.Map.setTile(game.map, x, 41, D.config.terrain.CLIFF);
    D.Map.rebuildBlocked(game);
    tank.facing = 0.35;
    D.Pilot.setInput(tank, 1, 0);
    run(game, 40);
    const x = tank.x;
    run(game, 40);
    assert.ok(tank.x - x > D.Orders.speedOf(game, tank) * 2 * 0.75, 'moved ' + (tank.x - x));
    assert.ok(tank.y < 41);
  });

  it('eases around a clipped corner', () => {
    D.Map.setTile(game.map, 43, 41, D.config.terrain.CLIFF);
    D.Map.rebuildBlocked(game);
    tank.y = 40.85;
    D.Pilot.setInput(tank, 1, 0);
    run(game, 140);
    assert.ok(tank.x > 44, 'x ' + tank.x);
  });

  it('has friends step aside', () => {
    const pal = add('combatTank', 'player', 42.5, 40.5);
    D.Pilot.setInput(tank, 1, 0);
    const min = D.Pilot.bodyRadius(tank) * 2;
    for (let i = 0; i < 120; i++) {
      run(game, 1);
      assert.ok(Math.hypot(tank.x - pal.x, tank.y - pal.y) >= min - 0.02);
    }
    assert.ok(tank.x > pal.x + 0.5);
  });

  it('sends the squad ahead and can still recall it', () => {
    const pal = add('trike', 'player', 39, 40.5);
    const r = D.Pilot.command(game, tank, 'advance', { x: 56, y: 40.5 });
    assert.equal(r.count, 1);
    assert.equal(pal.order.type, 'attack-move');
    run(game, 320);
    assert.ok(pal.x - tank.x > D.Pilot.SQUAD_RADIUS);
    assert.equal(D.Pilot.command(game, tank, 'follow').count, 1);
  });

  it('takes the squad along into another vehicle', () => {
    const next = add('quad', 'player', 38, 40.5);
    const pal = add('trike', 'player', 37, 42);
    D.Pilot.command(game, tank, 'follow');
    assert.equal(D.Pilot.nearestVehicle(game, tank.x, tank.y), next);
    assert.ok(D.Pilot.transfer(game, tank, next));
    assert.ok(!tank.pilot && next.pilot);
    assert.equal(pal.order.targetId, next.id);
    assert.deepEqual(next.pilot.escort, [pal.id]);
  });

  it('directs the nearest troops from the air', () => {
    const near = add('trike', 'player', 60, 60), far = add('trike', 'player', 20, 20);
    add('harvester', 'player', 64, 60);
    const foe = add('harvester', 'enemy', 66, 60);
    const r = D.Pilot.direct(game, 'player', { targetId: foe.id }, 1);
    assert.deepEqual(r.ids, [near.id]);
    assert.equal(near.order.targetId, foe.id);
    assert.equal(far.order, null);
    D.Pilot.direct(game, 'player', { x: 50, y: 60 });
    assert.equal(far.order.type, 'attack-move');
  });
});

describe('Ornithopter hover', () => {
  it('holds still, strafes right and resumes its pace', () => {
    const f = { x: 480, y: 60, z: 480, heading: 0, pitch: 0.2, roll: 0, speed: 20, pace: 20, wantHeading: 0, wantPitch: 0.2, takeoff: 0 };
    const fly = (input, s) => { for (let i = 0; i < s * 60; i++) D.FPFlight.step(f, input, 1 / 60, () => 0, { w: 960, h: 960 }); };
    D.FPFlight.hover(f);
    fly({}, 4);
    const x = f.x;
    fly({}, 2);
    assert.ok(Math.abs(f.x - x) < 0.01);
    fly({ strafe: 1 }, 1);
    assert.ok(f.z > 485 && f.roll < 0);
    fly({ lift: 1 }, 1);
    assert.ok(f.y > 65);
    D.FPFlight.hover(f, false);
    fly({}, 4);
    assert.ok(Math.abs(f.speed - 20) < 1);
  });
});

describe('FPControls', () => {
  const C = D.FPControls;
  it('clamps and resets preferences', () => {
    assert.equal(C.set('sens', 99), C.SENS[1]);
    C.set('invertY', true);
    assert.ok(C.lift(10) > 0);
    C.reset();
    assert.ok(C.lift(10) < 0 && C.prefs.sens === 1);
  });
  it('magnifies and slows the mouse alike', () => {
    const t = (f) => Math.tan((f * Math.PI) / 360);
    assert.ok(Math.abs(t(70) / t(C.fov(70, 3)) - 3) < 1e-9);
    assert.ok(Math.abs(C.sens(3) * 3 - C.sens(1)) < 1e-12);
  });
  it('puts the chase camera behind the hull', () => {
    const c = C.chase(100, 0, 100, 7, 3, Math.PI / 2, -0.1, 1);
    assert.ok(c.z < 90 && Math.abs(c.x - 100) < 1e-9 && c.y > 3);
  });
});
