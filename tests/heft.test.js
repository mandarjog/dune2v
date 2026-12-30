'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require('../js/fp/ww1.js');

const R = D.FPRide, F = D.FPFrame, DEG = 180 / Math.PI;
const flat = () => 0;
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; } });
const mount = (arc, len = 1.6) => ({ t: { rotation: vec(), position: vec() }, gun: { rotation: vec(), position: vec(0, 0, -0.2) }, muzzle: { position: vec(0, 0, -len) }, arc, z: -0.2, reach: 0 });

/** A watched vehicle as the view holds it. */
function hull(type = 'combatTank', o = {}) {
  const info = o.info || { len: 7.4, grip: [-1.95, 2.65], tread: 1.2 };
  const mounts = o.mounts || [mount([0.9, 0.9]), mount([-0.9, 0.9])];
  const u = o.u || { id: 3, type, x: 0, y: 0, facing: 0 };
  const top = D.config.units[type].speed * 10;
  return { u, info, obj: { position: vec(u.x * 10, 0, u.y * 10), rotation: vec(), visible: true },
    parts: { mounts, turret: mounts[0] && mounts[0].t, contact: { position: vec(0, 0.12, 0), rotation: vec() } },
    hull: 0, aim: 0, kick: 0, drive: D.FPDrive.create(u.x * 10, u.y * 10, 0), driveOpts: { type, top } };
}

/** Drive a hull toward `to` m/s the way the follower does, and record how it sits. */
function run(v, secs, to, o = {}) {
  const dt = o.dt || 1 / 60, s = v.drive, top = v.driveOpts.top, rows = [];
  const accel = top / 0.7 + 4;
  for (let i = 0; i < Math.round(secs / dt); i++) {
    const rate = (Math.abs(to) < Math.abs(s.speed) ? accel * 1.6 : accel) * dt;
    s.speed = s.speed < to ? Math.min(to, s.speed + rate) : Math.max(to, s.speed - rate);
    s.yaw = o.yaw || 0;
    s.heading += s.yaw * dt;
    s.x += Math.cos(s.heading) * s.speed * dt;
    s.z += Math.sin(s.heading) * s.speed * dt;
    v.hull = s.heading;
    if (!o.keepAim) v.aim = v.hull;
    R.seatHull(v, dt, s.x, s.z, flat, 0);
    v.kick = Math.max(0, v.kick - dt * 2.5);
    rows.push({ pitch: v.obj.rotation.x * DEG, roll: v.obj.rotation.z * DEG, y: v.obj.position.y });
  }
  return rows;
}
const hi = (rows, k) => Math.max(...rows.map((r) => r[k]));
const lo = (rows, k) => Math.min(...rows.map((r) => r[k]));
const parked = (type, o) => { const v = hull(type, o); run(v, 0.1, 0); return v; };

describe('weight of other vehicles', () => {
  it('lifts the nose pulling away, settles at speed, dips it braking and comes to rest', () => {
    const v = parked();
    const away = run(v, 1.5, 12);
    assert.ok(hi(away, 'pitch') > 1.8 && hi(away, 'pitch') < 5.2, `squat ${hi(away, 'pitch')}`);
    run(v, 2.5, 12);
    for (const r of run(v, 1, 12)) assert.equal(r.pitch + r.roll + r.y, 0);
    const stop = run(v, 1.5, 0);
    assert.ok(lo(stop, 'pitch') < -1.8 && lo(stop, 'pitch') > -5.2, `dive ${lo(stop, 'pitch')}`);
    assert.ok(hi(stop, 'pitch') < 0.8, 'only a soft rebound');
    run(v, 2, 0);
    assert.equal(v.obj.rotation.x, 0);
    assert.equal(v.obj.position.y, 0);
    assert.equal(v.parts.contact.position.y, 0.12);
    assert.equal(v.parts.contact.rotation.x + 0, 0);
  });

  it('ignores small corrections of speed', () => {
    const v = parked();
    run(v, 5, 10);
    for (let i = 0; i < 10; i++) for (const r of run(v, 0.3, i % 2 ? 10 : 10.4)) assert.ok(Math.abs(r.pitch) < 0.1);
  });

  it('leans out of a turn', () => {
    const v = parked();
    run(v, 3, 10);
    assert.ok(hi(run(v, 1, 10, { yaw: 1.2 }), 'roll') > 0.8);
    const w = parked();
    run(w, 3, 10);
    assert.ok(lo(run(w, 1, 10, { yaw: -1.2 }), 'roll') < -0.8);
  });

  it('rocks away from its own cannon fire, and not from machine guns', () => {
    const fire = (type, aim) => { const v = parked(type); v.aim = aim; v.kick = 1; return run(v, 2, 0, { keepAim: true }); };
    const ahead = fire('combatTank', 0);
    assert.ok(hi(ahead, 'pitch') > 1.8 && hi(ahead, 'pitch') < 5.2);
    assert.ok(lo(ahead, 'pitch') > -1);
    assert.equal(ahead[ahead.length - 1].pitch, 0);
    assert.ok(hi(fire('combatTank', Math.PI / 2), 'roll') > 1, 'firing right lifts the right side');
    assert.ok(lo(fire('combatTank', -Math.PI / 2), 'roll') < -1);
    assert.equal(hi(fire('quad', 0), 'pitch'), 0);
  });

  it('keeps long tracks in the ground and moves smoothly', () => {
    const v = parked('combatTank', { info: { len: 7.4, grip: [-3.1, 3.1], tread: 1.15 } });
    run(v, 3, 12);
    v.drive.speed = 0; // ran into something
    v.kick = 1;
    const rows = run(v, 2, 0);
    for (let i = 0; i < rows.length; i++) {
      const tip = (Math.abs(rows[i].pitch) / DEG) * 3;
      assert.ok(rows[i].y + tip < 0.14, 'lifted end stays near the ground');
      if (i) assert.ok(Math.abs(rows[i].pitch - rows[i - 1].pitch) < 1.2);
    }
  });

  it('moves alike at 30 and 120 frames a second', () => {
    const peak = (fps) => { const v = parked(); const a = hi(run(v, 3, 12, { dt: 1 / fps }), 'pitch'); v.kick = 1; return [a, hi(run(v, 1, 12, { dt: 1 / fps }), 'pitch')]; };
    const a = peak(30), b = peak(120);
    a.forEach((p, i) => assert.ok(Math.abs(p - b[i]) < 0.3, `${p} vs ${b[i]}`));
  });

  it('starts level again after a jump or with a new hull', () => {
    const v = parked();
    run(v, 0.5, 12);
    assert.ok(v.obj.rotation.x > 0.01);
    v.drive.x += 100;
    run(v, 1 / 60, 12);
    assert.equal(v.obj.rotation.x, 0);
    assert.equal(v.parts.contact.position.y, 0.12);
  });
});

describe('guns of other vehicles', () => {
  const lay = (v, dt = 1 / 60) => {
    v.kick = Math.max(0, v.kick - dt * 2.5);
    const m = D.FPWW1.aim(v.parts.mounts, F.angleDiff(F.yaw(v.hull), F.yaw(v.aim)), v.kick, null);
    R.layGuns(v, dt, m);
    return m;
  };

  it('runs the firing barrel back and home again', () => {
    const v = hull();
    v.aim = 1;
    lay(v);
    v.kick = 1;
    let most = 0;
    for (let i = 0; i < 60; i++) {
      lay(v);
      most = Math.max(most, v.parts.mounts[1].gun.position.z + 0.2);
      assert.equal(v.parts.mounts[0].gun.position.z, -0.2);
    }
    assert.ok(most > 0.25 && most <= 0.4);
    assert.equal(v.parts.mounts[1].gun.position.z, -0.2);
  });

  it('swings a limited mount round inside its arc instead of jumping', () => {
    const v = hull();
    const q = v.parts.mounts[0]; // bears to the left
    v.aim = 0.9; lay(v);
    let was = q.t.rotation.y;
    for (let i = 0; i < 120; i++) {
      v.aim = i < 60 ? 2.6 : -1.5;
      lay(v);
      const y = q.t.rotation.y;
      assert.ok(Math.abs(y - was) < 0.2, 'no jump');
      assert.ok(y >= -1e-9 && y <= 1.8 + 1e-9, 'inside the arc');
      was = y;
    }
    assert.ok(Math.abs(was - 1.5) < 1e-6);
  });

  function field(gap) {
    const G = D.Game.create();
    D.Scenario.startMassArmies(G, { perSide: 10, ai: false, sandworms: false });
    G.units = []; G.buildings = []; G.map.tiles.fill(D.config.terrain.SAND); D.Map.rebuildBlocked(G);
    const u = D.Entities.createUnit(G, 'combatTank', 'player', 40, 40);
    const e = D.Entities.createUnit(G, 'combatTank', 'enemy', 40, 40 + gap);
    u.facing = 0; u.order = { type: 'move', x: 60, y: 40 };
    const v = hull('combatTank', { u });
    const hold = (secs) => { const rows = []; for (let i = 0; i < Math.round(secs * 60); i++) { v.aim = R.track(G, v, null, 1 / 60, () => null); rows.push(v.aim); } return rows; };
    return { G, u, e, v, hold };
  }
  const off = (v, to) => Math.abs(F.angleDiff(v.aim, to));

  it('lays the gun before the enemy is in range, gathering pace smoothly', () => {
    const { v, hold } = field(5); // range is 4 tiles
    const rows = hold(2);
    assert.ok(off(v, Math.PI / 2) < 0.01);
    const steps = rows.map((a, i) => Math.abs(a - (i ? rows[i - 1] : 0)));
    assert.ok(steps[0] < Math.max(...steps) * 0.3, 'eases in');
    assert.ok(Math.max(...steps) * 60 < 6.5);
  });

  it('stays laid through a lull, then comes back round slowly', () => {
    const { G, e, v, hold } = field(3);
    hold(1.5);
    assert.ok(off(v, Math.PI / 2) < 0.01);
    e.hp = 0; G.units = G.units.filter((q) => q !== e);
    hold(2);
    assert.ok(off(v, Math.PI / 2) < 0.01, 'holds');
    const rows = hold(5);
    assert.ok(off(v, 0) < 0.01, 'returns');
    for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i] - rows[i - 1]) * 60 < 1.7);
  });

  it('follows a new order at once and lays where a killing shot went', () => {
    const { G, u, v, hold } = field(3);
    hold(1.5);
    const other = D.Entities.createUnit(G, 'combatTank', 'enemy', 43.5, 40);
    u.order = { type: 'attack', targetId: other.id };
    hold(1 / 60);
    assert.equal(v.track.on, other);
    hold(1);
    assert.ok(off(v, 0) < 0.01);
    // The shot kills it; the gun stays on that bearing for a moment.
    other.hp = 0; G.units = G.units.filter((q) => q !== other);
    u.facing = 0; u.weapon.cooldownLeft = 3.6;
    hold(0.3);
    assert.ok(off(v, 0) < 0.05);
  });

  it('is used only for watched vehicles in the tank view', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    const uses = src.split('\n').filter((l) => /FPRide\.(track|layGuns)\(/.test(l));
    assert.equal(uses.length, 3);
    for (const l of uses) assert.match(l, /me && !cmd && D\.FPRide\./);
  });
});
