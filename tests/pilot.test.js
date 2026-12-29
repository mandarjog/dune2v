'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

function arena() {
  const game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
  D.config.features.sandworms = false;
  D.config.features.recharge = true;
  game.units = [];
  const map = game.map;
  map.tiles.fill(D.config.terrain.SAND);
  D.Map.rebuildBlocked(game);
  return game;
}

function run(game, n) {
  for (let i = 0; i < n; i++) D.Game.tick(game, D.config.DT_SEC);
}

describe('Pilot', () => {
  let game;
  let tank;
  beforeEach(() => {
    game = arena();
    tank = D.Entities.createUnit(game, 'combatTank', 'player', 48.5, 48.5);
    tank.facing = 0;
  });

  it('only allows own vehicles in single player', () => {
    const inf = D.Entities.createUnit(game, 'infantry', 'player', 40, 40);
    const foe = D.Entities.createUnit(game, 'combatTank', 'enemy', 60, 60);
    assert.equal(D.Pilot.canPilot(game, tank), true);
    assert.equal(D.Pilot.canPilot(game, inf), false);
    assert.equal(D.Pilot.canPilot(game, foe), false);
    D.Game.startSkirmish(game, D.MAPS.skirmish_large);
    assert.equal(D.Pilot.available(game), true);
    game.multiplayer = true;
    assert.equal(D.Pilot.available(game), false);
  });

  it('drives forward along facing and steers right', () => {
    D.Pilot.enter(game, tank);
    D.Pilot.setInput(tank, 1, 0);
    run(game, 40);
    assert.ok(tank.x > 49.5);
    assert.ok(Math.abs(tank.y - 48.5) < 1e-6);
    assert.ok(tank.pilot.speed <= D.config.units.combatTank.speed + 1e-9);
    D.Pilot.setInput(tank, 0, 1);
    run(game, 10);
    // Facing +x, turning right points toward +y (down the map).
    assert.ok(Math.sin(tank.facing) > 0.5);
  });

  it('stops at cliffs', () => {
    D.Map.setTile(game.map, 50, 48, D.config.terrain.CLIFF);
    D.Map.rebuildBlocked(game);
    D.Pilot.enter(game, tank);
    D.Pilot.setInput(tank, 1, 0);
    run(game, 80);
    assert.ok(tank.x < 50);
  });

  it('does not auto-fire or chase while piloted, and ignores orders', () => {
    const foe = D.Entities.createUnit(game, 'harvester', 'enemy', 50.5, 48.5);
    D.Pilot.enter(game, tank);
    D.Orders.issue(game, [tank.id], { type: 'move', x: 30, y: 30 });
    run(game, 40);
    assert.equal(foe.hp, foe.hpMax);
    assert.equal(tank.x, 48.5);
    assert.ok(tank.pilot);
  });

  it('fires manually with the commander cooldown and magazine', () => {
    const foe = D.Entities.createUnit(game, 'harvester', 'enemy', 51, 48.5);
    D.Pilot.enter(game, tank);
    assert.equal(tank.weapon.ammoMax, 8);
    const r = D.Pilot.fire(game, tank, { targetId: foe.id });
    assert.equal(r.ok, true);
    assert.equal(r.targetId, foe.id);
    assert.equal(game.projectiles[0].src, tank.id);
    assert.equal(Math.floor(tank.weapon.ammo), 7);
    assert.equal(D.Pilot.fire(game, tank, { targetId: foe.id }).reason, 'cooldown');
    run(game, 20);
    assert.ok(foe.hp < foe.hpMax);
  });

  it('can fire all eight shells in one burst, even with recharge off', () => {
    D.config.features.recharge = false;
    D.Pilot.enter(game, tank);
    for (let i = 0; i < 8; i++) {
      assert.equal(D.Pilot.fire(game, tank, { x: 52, y: 48.5 }).ok, true, 'shot ' + i);
      assert.equal(Math.floor(tank.weapon.ammo), 7 - i);
      run(game, Math.ceil(D.config.pilot.shotInterval / D.config.DT_SEC) + 1);
    }
    assert.equal(D.Pilot.fire(game, tank, { x: 52, y: 48.5 }).reason, 'ammo');
    run(game, Math.ceil((D.config.pilot.regenDelay + 1.1) / D.config.DT_SEC));
    assert.ok(tank.weapon.ammo >= 1);
    D.config.features.recharge = true;
  });

  it('recharges faster while piloted and restores the normal magazine on exit', () => {
    D.Pilot.enter(game, tank);
    tank.weapon.ammo = 0;
    run(game, 40);
    assert.ok(Math.abs(tank.weapon.ammo - 2) < 0.01, 'ammo ' + tank.weapon.ammo);
    tank.weapon.ammo = 8;
    D.Pilot.exit(game, tank);
    assert.equal(tank.weapon.ammoMax, 3);
    assert.equal(tank.weapon.ammo, 3);
  });

  it('triples HP while piloted and restores it on exit', () => {
    tank.hp = 110;
    D.Pilot.enter(game, tank);
    assert.equal(tank.hpMax, 660);
    assert.equal(tank.hp, 330);
    tank.hp -= 30;
    D.Pilot.exit(game, tank);
    assert.equal(tank.hpMax, 220);
    assert.equal(tank.hp, 100);
  });

  it('clamps ground fire to weapon range', () => {
    D.Pilot.enter(game, tank);
    const r = D.Pilot.fire(game, tank, { x: 80, y: 48.5 });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.x - (48.5 + D.config.units.combatTank.weapon.range * D.config.pilot.rangeScale)) < 1e-6);
  });

  it('commands nearby units', () => {
    const near = D.Entities.createUnit(game, 'trike', 'player', 46.5, 48.5);
    const far = D.Entities.createUnit(game, 'trike', 'player', 20.5, 48.5);
    const foe = D.Entities.createUnit(game, 'harvester', 'enemy', 56, 48.5);
    D.Pilot.enter(game, tank);
    assert.equal(D.Pilot.command(game, tank, 'follow').count, 1);
    assert.equal(near.order.type, 'follow');
    assert.equal(far.order, null);
    D.Pilot.command(game, tank, 'fire', { targetId: foe.id });
    assert.equal(near.order.type, 'attack');
    assert.equal(near.order.targetId, foe.id);
    D.Combat.kill(game, foe, 'player');
    run(game, 3);
    assert.equal(near.order.type, 'follow');
    D.Pilot.command(game, tank, 'fire', { x: 50, y: 50 });
    assert.equal(near.order.type, 'attack-ground');
    assert.equal(near.order.x, 50);
    D.Pilot.command(game, tank, 'hold');
    assert.equal(near.order, null);
  });

  it('collides with other units instead of passing through', () => {
    const other = D.Entities.createUnit(game, 'harvester', 'enemy', 50, 48.5);
    D.Pilot.enter(game, tank);
    D.Pilot.setInput(tank, 1, 0);
    const min = D.Pilot.bodyRadius(tank) + D.Pilot.bodyRadius(other);
    for (let i = 0; i < 60; i++) {
      run(game, 1);
      assert.ok(Math.hypot(tank.x - other.x, tank.y - other.y) >= min - 0.02);
    }
    assert.ok(tank.x < other.x);
  });

  it('escorts keep formation behind the pilot', () => {
    const esc = [];
    for (let i = 0; i < 6; i++) esc.push(D.Entities.createUnit(game, 'trike', 'player', 50 + (i % 3), 47 + Math.floor(i / 3) * 3));
    D.Pilot.enter(game, tank);
    D.Pilot.command(game, tank, 'follow');
    D.Pilot.setInput(tank, 0.5, 0);
    for (let i = 0; i < 120; i++) {
      run(game, 1);
      for (const e of esc) assert.ok(Math.hypot(e.x - tank.x, e.y - tank.y) >= D.Pilot.bodyRadius(e) + D.Pilot.bodyRadius(tank) - 0.02);
    }
    D.Pilot.setInput(tank, 0, 0);
    run(game, 80);
    for (const e of esc) {
      assert.ok(e.x < tank.x, 'escort behind pilot');
      assert.ok(Math.hypot(e.x - tank.x, e.y - tank.y) < 5);
    }
  });

  it('returns the unit to normal control on exit', () => {
    D.Pilot.enter(game, tank);
    D.Pilot.exit(game, tank);
    D.Orders.issue(game, [tank.id], { type: 'move', x: 40.5, y: 48.5 });
    assert.equal(tank.order.type, 'move');
  });
});

describe('FPFrame', () => {
  it('round-trips facing through yaw', () => {
    for (const f of [0, 0.7, Math.PI / 2, 2.5, -1.2]) {
      const back = D.FPFrame.facingFromYaw(D.FPFrame.yaw(f));
      assert.ok(Math.abs(D.FPFrame.angleDiff(f, back)) < 1e-9);
    }
  });
});

describe('FPFlight', () => {
  const flat = () => 0;
  const bounds = { w: 960, h: 960 };
  function craft() {
    return { x: 480, y: 60, z: 480, heading: 0, pitch: 0, roll: 0, speed: 38, wantHeading: 0, wantPitch: 0, takeoff: 0, spotted: new Set(), owner: 'player' };
  }
  it('glides forward along its heading and banks right on a right turn', () => {
    const f = craft();
    for (let i = 0; i < 60; i++) D.FPFlight.step(f, {}, 1 / 60, flat, bounds);
    assert.ok(f.x > 510 && Math.abs(f.z - 480) < 1e-6);
    for (let i = 0; i < 30; i++) D.FPFlight.step(f, { turn: 1 }, 1 / 60, flat, bounds);
    assert.ok(Math.sin(f.heading) > 0.1);
    assert.ok(f.roll < 0);
  });
  it('boosts faster and never drops into the ground', () => {
    const f = craft();
    for (let i = 0; i < 180; i++) D.FPFlight.step(f, { boost: true }, 1 / 60, flat, bounds);
    assert.ok(f.speed > 80);
    for (let i = 0; i < 300; i++) D.FPFlight.step(f, { lift: -1 }, 1 / 60, flat, bounds);
    assert.ok(f.y >= D.FPFlight.MIN_ALT * 0.6 - 1e-6);
  });
  it('slows to a crawl, holds it, and picks cruise back up', () => {
    const f = craft();
    const fly = (input, s) => {
      for (let i = 0; i < s * 60; i++) D.FPFlight.step(f, input, 1 / 60, flat, bounds);
    };
    fly({ throttle: -1 }, 4);
    assert.ok(f.speed < 5);
    fly({}, 3);
    assert.ok(Math.abs(f.speed - D.FPFlight.CRAWL) < 0.5);
    const y = f.y;
    fly({ lift: 1 }, 2);
    assert.ok(f.y > y + 8, 'still climbs at a crawl');
    f.pitch = f.wantPitch = 0;
    fly({ throttle: 1 }, 1.7);
    fly({}, 6);
    assert.ok(Math.abs(f.speed - D.FPFlight.CRUISE) < 3);
    fly({ throttle: -1 }, 1);
    fly({ boost: true }, 0.1);
    assert.equal(f.pace, D.FPFlight.CRUISE);
  });
  it('launches toward the enemy and spots hostiles', () => {
    const game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    const f = D.FPFlight.launch(game, flat);
    const foe = game.buildings.find((b) => b.owner === 'enemy' && b.type === 'constructionYard');
    const c = D.Entities.buildingCenter(foe);
    const want = Math.atan2(c.y - D.FPFrame.toMapY(f.z), c.x - D.FPFrame.toMapX(f.x));
    assert.ok(Math.abs(D.FPFrame.angleDiff(f.heading, want)) < 1e-6);
    f.x = D.FPFrame.toWorldX(c.x);
    f.z = D.FPFrame.toWorldZ(c.y);
    assert.ok(D.FPFlight.scan(game, f).fresh > 0);
    assert.equal(D.FPFlight.scan(game, f).fresh, 0);
  });
});

describe('Ornithopter recon fog', () => {
  it('opens fog temporarily and closes it again', () => {
    const game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false, fog: true });
    D.Map.initFog(game);
    D.Map.recomputeFog(game, 'player');
    const i = D.Map.idx(game.map, 48, 48);
    assert.equal(game.fog.player.explored[i], 0);
    game.recon = { owner: 'player', x: 48.5, y: 48.5, r: 5 };
    run(game, 1);
    assert.equal(game.fog.player.visible[i], 1);
    assert.equal(game.fog.player.explored[i], 1);
    game.recon = null;
    run(game, 20);
    assert.equal(game.fog.player.visible[i], 1, 'lingers briefly');
    run(game, 80);
    assert.equal(game.fog.player.visible[i], 0);
    assert.equal(game.fog.player.explored[i], 0);
    assert.equal(game.reconTrail, null);
  });
});

describe('FPMood', () => {
  it('keeps one mood per game and is selectable only in testing', () => {
    const game = D.Game.create();
    D.Game.startSkirmish(game, D.MAPS.skirmish_large);
    assert.equal(D.FPMood.selectable(game), false);
    const m = D.FPMood.forGame(game);
    assert.ok(D.FPMood.names.includes(m));
    assert.equal(D.FPMood.forGame(game), m);
    D.Scenario.startMassArmies(game, { perSide: 2, ai: false, sandworms: false });
    assert.equal(D.FPMood.selectable(game), true);
    const a = D.FPMood.forGame(game);
    const b = D.FPMood.next(game);
    assert.notEqual(a, b);
    assert.equal(D.FPMood.forGame(game), b);
  });

  it('drifts between moods over three minutes and holds each extreme for a minute', () => {
    const game = D.Game.create();
    D.Game.startSkirmish(game, D.MAPS.skirmish_large);
    D.FPMood.set(game, 'sunset');
    const at = (sec) => (D.FPMood.update(game, sec), D.FPMood.blend(game));
    assert.equal(at(60), 0);
    assert.ok(Math.abs(at(90) - 0.5) < 1e-9);
    assert.equal(at(90), 1);
    assert.equal(at(60), 1);
    assert.ok(Math.abs(at(90) - 0.5) < 1e-9);
    assert.equal(at(90), 0);
    const m = D.FPMood.mix(0.5);
    assert.ok(m.sunIntensity < D.FPMood.get('sunset').sunIntensity && m.sunIntensity > D.FPMood.get('overcast').sunIntensity);
  });
});

describe('Vehicle terrain speed and aimed hits', () => {
  let game;
  let tank;
  let foe;
  const shoot = (part, from = tank, at = foe) => {
    from.weapon.cooldownLeft = 0;
    if (from.weapon.ammoMax) from.weapon.ammo = from.weapon.ammoMax;
    assert.ok(D.Pilot.fire(game, from, { targetId: at.id, x: at.x, y: at.y, part }).ok);
    run(game, 20);
  };
  beforeEach(() => {
    game = arena();
    tank = D.Entities.createUnit(game, 'combatTank', 'player', 48.5, 48.5);
    tank.facing = 0;
  });
  const addFoe = () => {
    foe = D.Entities.createUnit(game, 'combatTank', 'enemy', 51.5, 48.5);
    foe.hp = foe.hpMax = 5000;
    run(game, 2);
    D.Pilot.enter(game, tank);
    tank.hp = tank.hpMax = 5000;
    return foe;
  };

  it('slows vehicles, not infantry, to 60% in sand', () => {
    const inf = D.Entities.createUnit(game, 'infantry', 'player', 40.5, 40.5);
    const top = D.config.units.combatTank.speed;
    assert.ok(Math.abs(D.Orders.speedOf(game, tank) - top * 0.6) < 1e-9);
    assert.equal(D.Orders.speedOf(game, inf), D.config.units.infantry.speed);
    D.Orders.issue(game, [tank.id], { type: 'move', x: 60.5, y: 48.5 });
    run(game, 2);
    const x0 = tank.x;
    run(game, 20);
    assert.ok(Math.abs(tank.x - x0 - top * 0.6) < 0.03, 'moved ' + (tank.x - x0));

    D.Pilot.enter(game, tank);
    D.Pilot.setInput(tank, 1, 0);
    run(game, 40);
    assert.ok(Math.abs(tank.pilot.speed - top * 0.6) < 1e-9);
    game.map.tiles.fill(D.config.terrain.ROCK);
    run(game, 40);
    assert.ok(Math.abs(tank.pilot.speed - top) < 1e-9);
  });

  it('disables a vehicle after two hits on its tracks', () => {
    addFoe();
    shoot('track');
    assert.equal(D.Combat.isImmobile(foe), false);
    shoot('track');
    assert.equal(D.Combat.isImmobile(foe), true);
    const [x, y] = [foe.x, foe.y];
    D.Orders.issue(game, [foe.id], { type: 'move', x: 60, y: 60 });
    run(game, 40);
    assert.deepEqual([foe.x, foe.y], [x, y]);
  });

  it('destroys a vehicle after two critical hits', () => {
    addFoe();
    shoot('crew');
    assert.equal(foe.critHits, 1);
    assert.ok(game.units.includes(foe));
    shoot(undefined);
    assert.ok(game.units.includes(foe));
    shoot('crew');
    assert.ok(!game.units.includes(foe));
  });

  it('also counts aimed machine-gun hits and keeps the damage in saves', () => {
    addFoe();
    const quad = D.Entities.createUnit(game, 'quad', 'player', 51.5, 51);
    D.Pilot.enter(game, quad);
    shoot('crew', quad);
    shoot('track', quad);
    if (!D.Save) require('../js/save.js');
    const copy = D.Game.create();
    assert.ok(D.Save.loadInto(copy, JSON.parse(JSON.stringify(D.Save.serialize(game)))));
    const back = copy.units.find((u) => u.id === foe.id);
    assert.equal(back.critHits, 1);
    assert.equal(back.trackHits, 1);
  });
});
