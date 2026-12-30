'use strict';
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

const DT = 0.05;

describe('Escorts', () => {
  let game, me, hulls, crowd;
  const add = (type, x, y, f = 0) => {
    const u = D.Entities.createUnit(game, type, 'player', x, y);
    u.facing = f;
    return u;
  };
  const run = (secs, each) => {
    for (let t = 0; t < secs - 1e-9; t += DT) {
      D.Game.tick(game, DT);
      if (crowd) {
        D.Crash.frame(game, me, crowd, me.x * 10, me.y * 10, me.facing, [...hulls.values()]);
        for (const u of game.units) {
          if (u === me) continue;
          let s = hulls.get(u);
          if (!s) hulls.set(u, (s = D.FPDrive.create(u.x * 10, u.y * 10, u.facing))), (s.o = { type: u.type });
          s.o.top = D.Orders.speedOf(game, u) * 10;
          D.Crash.bind(game, me, u, s, s.o, crowd);
          const leader = D.Pilot.escortLeader(game, u);
          D.FPDrive.route(s.o, u, leader && D.Pilot.slotOf(game, u, leader));
          s.o.avoid = { x: me.x * 10, z: me.y * 10, r: (D.Pilot.bodyRadius(me) + D.Pilot.bodyRadius(u)) * 10 };
          D.FPDrive.step(s, u.x * 10, u.y * 10, DT, s.o);
        }
      }
      if (each && each() === false) return;
    }
  };
  const offSlot = (u) => {
    const q = D.Pilot.slotOf(game, u, me), s = hulls.get(u);
    return Math.hypot((s ? s.x / 10 : u.x) - q.x, (s ? s.z / 10 : u.y) - q.y);
  };

  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false;
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    me = add('combatTank', 46, 40.3);
    D.Pilot.enter(game, me);
    hulls = new Map();
    crowd = null;
  });
  afterEach(() => D.Crash.clear());

  for (const type of ['infantry', 'combatTank']) {
    it(`gets ${type} round a corner that the straight line clips`, () => {
      D.Entities.createBuilding(game, 'refinery', 'player', 41, 41);
      D.Map.rebuildBlocked(game);
      me.facing = Math.PI * 1.5;
      const u = add(type, 43.95, 43.001);
      D.Pilot.command(game, me, 'follow');
      run(10);
      assert.ok(offSlot(u) < 0.4, 'still off its slot by ' + offSlot(u));
    });
  }

  it('holds the formation while the commander turns on the spot, then brings it round', () => {
    const u = add('combatTank', 44, 38.5);
    D.Pilot.command(game, me, 'follow');
    run(5);
    const was = D.Pilot.slotOf(game, u, me);
    D.Pilot.setInput(me, 0, 1);
    run(1);
    D.Pilot.setInput(me, 0, 0);
    run(0.3);
    const now = D.Pilot.slotOf(game, u, me);
    assert.ok(Math.hypot(now.x - was.x, now.y - was.y) < 1e-6, 'formation held');
    run(10);
    const then = D.Pilot.slotOf(game, u, me);
    assert.ok((then.x - me.x) * Math.cos(me.facing) + (then.y - me.y) * Math.sin(me.facing) < 0, 'formation is behind again');
    assert.ok(offSlot(u) < 0.4);
  });

  it('lets the commander turn about and drive back through the escorts', () => {
    crowd = D.Crash.crowd();
    const types = ['combatTank', 'quad', 'trike', 'combatTank', 'quad', 'combatTank', 'trike', 'combatTank'];
    const es = types.map((t, i) => add(t, 43 - Math.floor(i / 4) * 1.3, 37.5 + (i % 4) * 1.8));
    D.Pilot.command(game, me, 'follow');
    run(6);
    let blocked = 0, hits = 0;
    const watch = () => {
      if (me.pilot.blocked) blocked += DT;
      hits += (D.Crash.take() || []).length;
    };
    for (const dir of [Math.PI, 0]) {
      D.Pilot.setInput(me, 0, 1);
      run(4, () => Math.abs(D.FPFrame.angleDiff(me.facing, dir)) > 0.08);
      const x = me.x;
      D.Pilot.setInput(me, 1, 0);
      run(8, watch);
      assert.ok(Math.abs(me.x - x) > 4.5, 'drove on: ' + Math.abs(me.x - x));
    }
    assert.ok(blocked < 0.5, 'blocked for ' + blocked);
    assert.equal(hits, 0);
    D.Pilot.setInput(me, 0, 0);
    run(12);
    for (const u of es) assert.ok(offSlot(u) < 0.8, u.type + ' off its slot by ' + offSlot(u));
  });
});
