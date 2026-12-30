'use strict';
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const DT = 0.05;

describe('Hull collisions', () => {
  let game, me, hulls, crowd;
  const add = (type, owner, x, y, f = 0) => {
    const u = D.Entities.createUnit(game, type, owner, x, y);
    u.facing = f;
    return u;
  };
  const pose = (u) => {
    const s = hulls.get(u);
    const b = D.Crash.box(u.type, 1);
    D.Crash.face(b, s ? s.heading : D.Crash.heading(u));
    return { b, x: s ? s.x : u.x * 10, z: s ? s.z : u.y * 10 };
  };
  const sunk = (a, c) => {
    const p = pose(a), q = pose(c);
    return D.Crash.sink(p.b, p.x, p.z, q.b, q.x, q.z);
  };
  /** Run the simulation, with drawn hulls when `crowd` is set. */
  const run = (secs, each) => {
    for (let t = 0; t < secs; t += DT) {
      D.Game.tick(game, DT);
      if (crowd && me.hp > 0) {
        D.Crash.frame(game, me, crowd, me.x * 10, me.y * 10, me.facing, [...hulls.values()]);
        for (const u of game.units) {
          if (u === me) continue;
          let s = hulls.get(u);
          if (!s) hulls.set(u, (s = D.FPDrive.create(u.x * 10, u.y * 10, u.facing))), (s.o = { type: u.type });
          s.o.top = D.Orders.speedOf(game, u) * 10;
          D.FPDrive.route(s.o, u, null);
          D.Crash.bind(game, me, u, s, s.o, crowd);
          D.FPDrive.step(s, u.x * 10, u.y * 10, DT, s.o);
        }
      }
      if (each) each();
    }
  };

  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false;
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    me = add('combatTank', 'player', 40.5, 40.5);
    D.Pilot.enter(game, me);
    hulls = new Map();
    crowd = null;
  });
  afterEach(() => D.Crash.clear());

  for (const drawn of [false, true]) {
    describe(drawn ? 'with drawn hulls' : 'in the simulation alone', () => {
      beforeEach(() => { if (drawn) crowd = D.Crash.crowd(); });

      it('stops the commander against another hull and damages both once', () => {
        const foe = add('harvester', 'enemy', 43.5, 40.5, Math.PI / 2);
        const at = [foe.x, foe.y];
        D.Pilot.setInput(me, 1, 0);
        let impact = 0;
        run(6, () => {
          impact = Math.max(impact, me.pilot.impact || 0);
          assert.ok(sunk(me, foe) < 0.1, 'hulls overlap');
        });
        assert.ok(impact > 0.3);
        assert.equal(me.pilot.speed, 0);
        assert.ok(me.hp < me.hpMax && foe.hp < foe.hpMax);
        assert.ok(Math.hypot(foe.x - at[0], foe.y - at[1]) < 0.05, 'the struck hull stays put');
        const hp = [me.hp, foe.hp];
        run(4);
        assert.deepEqual([me.hp, foe.hp], hp, 'leaning on a hull does no more harm');
        const x = me.x;
        D.Pilot.setInput(me, -1, 0);
        run(2);
        assert.ok(me.x < x - 0.3, 'backs away');
      });

      it('does not hurt anyone in a gentle touch', () => {
        const foe = add('harvester', 'enemy', 42, 40.5);
        D.Pilot.setInput(me, 0.3, 0);
        run(8);
        assert.equal(me.hp, me.hpMax);
        assert.equal(foe.hp, foe.hpMax);
      });

      it('can destroy a weakened vehicle', () => {
        const foe = add('harvester', 'enemy', 43.5, 40.5);
        foe.hp = 3;
        D.Pilot.setInput(me, 1, 0);
        run(6);
        assert.equal(foe.hp, 0);
        assert.ok(!game.units.includes(foe));
      });

      it('gets a vehicle past the parked commander without driving through', () => {
        const pal = add('combatTank', 'player', 37.5, 40.5);
        D.Orders.issue(game, [pal.id], { type: 'move', x: 46.5, y: 40.5 });
        run(25, () => assert.ok(sunk(me, pal) < 0.6, 'drove through the commander'));
        assert.ok(pose(pal).x > 440, 'arrived: ' + pose(pal).x);
      });

      it('keeps two crossing vehicles apart', () => {
        const a = add('combatTank', 'player', 42, 36, Math.PI / 2);
        const b = add('combatTank', 'player', 46, 44, Math.PI * 1.5);
        const c = add('combatTank', 'player', 42, 44, Math.PI * 1.5);
        D.Orders.issue(game, [a.id], { type: 'move', x: 42, y: 48 });
        D.Orders.issue(game, [c.id], { type: 'move', x: 42, y: 32 });
        D.Orders.issue(game, [b.id], { type: 'move', x: 38, y: 38 });
        run(30, () => {
          assert.ok(sunk(a, b) < 0.6 && sunk(a, c) < 0.6 && sunk(b, c) < 0.6);
        });
        assert.ok(pose(a).z > 450 && pose(c).z < 350, `${pose(a).z} ${pose(c).z}`);
      });
    });
  }

  it('meets a drawn hull where it is drawn', () => {
    crowd = D.Crash.crowd();
    const foe = add('harvester', 'enemy', 44, 40.5);
    run(0.2);
    const s = hulls.get(foe);
    s.x -= 3; // drawn three meters nearer than simulated
    foe.trackHits = 2;
    D.Pilot.setInput(me, 1, 0);
    run(6);
    assert.ok(sunk(me, foe) < 0.1);
    assert.ok(me.x * 10 < s.x - 7);
  });

  it('lets a parked friend pull out of the commander\'s lane', () => {
    crowd = D.Crash.crowd();
    const pal = add('combatTank', 'player', 44.5, 40.6, Math.PI / 2);
    run(0.5);
    D.Pilot.setInput(me, 1, 0);
    run(10, () => assert.ok(sunk(me, pal) < 0.6));
    assert.ok(me.x > 45.5, 'got past: ' + me.x);
  });

  it('deals out the places of a group move so that ways do not cross', () => {
    crowd = D.Crash.crowd();
    const us = [0, 1, 2, 3].map((i) => add('combatTank', 'player', 34, 42 + i * 1.5));
    run(0.2);
    D.Orders.issue(game, us.map((u) => u.id), { type: 'move', x: 46, y: 44 });
    // Send each to the place across from it.
    us.forEach((u, i) => {
      u.order.x = 46; u.order.y = 42 + (3 - i) * 1.5;
      u.path = [{ x: u.order.x, y: u.order.y }];
    });
    run(0.5);
    us.forEach((u, i) => {
      assert.equal(u.order.y, 42 + i * 1.5);
      assert.equal(u.path[u.path.length - 1].y, u.order.y);
    });
    run(30, () => { for (let i = 1; i < 4; i++) assert.ok(sunk(us[i - 1], us[i]) < 0.6); });
    us.forEach((u, i) => assert.ok(!u.order && Math.abs(pose(u).z - (420 + i * 15)) < 8, 'arrived'));
  });

  it('makes small corrections calmly among solid hulls and still comes round', () => {
    const drive = (bend) => {
      const c = D.Crash.crowd(), s = D.FPDrive.create(100, 100, 0);
      const o = { type: 'combatTank', top: 7, crowd: c, travel: true, left: 100 };
      const dx = Math.cos(bend), dz = Math.sin(bend);
      let x = 100, z = 100, most = 0;
      for (let i = 0; i < 100; i++) {
        c.update([s]);
        x += dx * 7 * DT; z += dz * 7 * DT;
        o.ahead = { x: x + dx * 10, z: z + dz * 10 };
        D.FPDrive.step(s, x, z, DT, o);
        most = Math.max(most, Math.abs(s.yaw));
      }
      assert.ok(Math.abs(D.FPFrame.angleDiff(s.heading, bend)) < 0.1, 'came round to ' + s.heading);
      return most;
    };
    assert.ok(drive(0.25) < 0.6);
    assert.ok(drive(1.5) > 1.5);
  });

  it('hurts the lighter hull more and harder hits more', () => {
    assert.equal(D.Crash.harm(2), 0);
    assert.ok(D.Crash.harm(11) > D.Crash.harm(7) * 1.5);
    const a = add('trike', 'player', 45, 45), b = add('combatTank', 'enemy', 46, 45);
    D.Game.tick(game, DT);
    D.Crash.crash(a, b, 8, 45.5, 45);
    assert.ok(a.hpMax - a.hp > b.hpMax - b.hp);
    const hp = a.hp;
    assert.equal(D.Crash.crash(b, a, 8, 45.5, 45), 0);
    assert.equal(a.hp, hp);
  });
});

describe('Resuming a flight', () => {
  it('keeps position, heading, speed and hover within one game', () => {
    const game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    const ground = () => 0, bounds = { w: 960, h: 960 };
    const f = D.FPFlight.resume(game, ground);
    assert.ok(!f.resumed);
    Object.assign(f, { x: 400, y: 80, z: 500, heading: 1, wantHeading: 1.2, speed: 12, pace: 12, takeoff: 0 });
    D.FPFlight.park(game, f);
    const g = D.FPFlight.resume(game, ground);
    assert.deepEqual([g.x, g.y, g.z, g.heading, g.wantHeading, g.speed, g.pace], [400, 80, 500, 1, 1, 12, 12]);
    D.FPFlight.hover(g, true);
    for (let i = 0; i < 300; i++) D.FPFlight.step(g, {}, 1 / 60, ground, bounds);
    const x = g.x;
    D.FPFlight.park(game, g);
    const h = D.FPFlight.resume(game, ground);
    D.FPFlight.step(h, {}, 1 / 60, ground, bounds);
    assert.ok(h.hover && h.speed < 0.1 && Math.abs(h.x - x) < 0.01);
    const other = D.Game.create();
    D.Scenario.startMassArmies(other, { perSide: 10, ai: false, sandworms: false });
    assert.ok(!D.FPFlight.resume(other, ground).resumed);
  });
});
