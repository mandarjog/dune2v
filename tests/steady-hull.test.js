'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require('../js/fp/ww1.js');

const F = D.FPFrame, DEG = 180 / Math.PI;
const SPONSONS = [[0.9, 0.9], [-0.9, 0.9]], BOW = [[0, 0.6]];
const step = (g, v, x, z, dt, aim) => (D.FPSteady ? D.FPSteady.step(g, v, v.drive, x, z, dt, v.driveOpts, aim, null) : D.FPDrive.step(v.drive, x, z, dt, v.driveOpts));

function hull(arcs = SPONSONS, type = 'combatTank', heading = 0) {
  const mounts = arcs.map((arc) => ({ arc, t: {} }));
  const u = { id: 3, type, x: 50, y: 50, facing: heading, weapon: { cooldownLeft: 3 } };
  return { u, parts: { mounts, fixed: !!arcs[0], turret: mounts[0].t }, hull: heading, aim: heading,
    drive: D.FPDrive.create(500, 500, heading), driveOpts: { type, top: 12, travel: false, ahead: null, left: 0, face: null, crowd: null, free: () => true } };
}

/** Hold a halted hull for `secs` with its target at bearing `aim` (or aim(t)). */
function hold(v, secs, aim, o = {}) {
  const dt = o.dt || 1 / 60, s = v.drive, r = { turned: 0, peak: 0, jerk: 0, backs: 0, moved: 0 };
  let dir = 0;
  for (let i = 0; i < Math.round(secs / dt); i++) {
    const a = typeof aim === 'function' ? aim(i * dt) : aim;
    if (o.crowd) o.crowd.update([s].concat(o.others || []));
    v.driveOpts.face = a;
    v.u.weapon.cooldownLeft = o.cool != null ? o.cool : 3;
    const h = s.heading, y = s.yaw, x0 = s.x, z0 = s.z;
    step(o.game || {}, v, 500, 500, dt, a);
    const d = F.angleDiff(h, s.heading);
    r.turned += Math.abs(d); r.peak = Math.max(r.peak, Math.abs(d) / dt); r.jerk = Math.max(r.jerk, Math.abs(s.yaw - y) / dt);
    r.moved += Math.hypot(s.x - x0, s.z - z0);
    if (Math.abs(d) / dt > 0.2) { if (dir && Math.sign(d) !== dir) r.backs++; dir = Math.sign(d); }
  }
  return r;
}
const off = (v, a) => Math.abs(F.angleDiff(v.drive.heading, a));

describe('halted tanks turning to aim', () => {
  it('lets sponson guns take a target off the bow without moving the hull', () => {
    const v = hull();
    assert.equal(hold(v, 4, 0.9).turned, 0);
    assert.equal(hold(v, 4, -1.0, { cool: 0.5 }).turned, 0);
  });

  it('lets a bow gun take up small offsets', () => {
    const v = hull(BOW);
    assert.equal(hold(v, 4, 0.35).turned, 0);
  });

  it('stays still while targets flick from side to side inside the guns\' reach', () => {
    const v = hull();
    const r = hold(v, 12, (t) => (Math.floor(t / 1.2) % 2 ? 0.8 : -0.7), { cool: 0.5 });
    assert.equal(r.turned, 0);
  });

  it('ignores a target that leaves the guns\' reach only for a moment', () => {
    const v = hull(BOW);
    assert.equal(hold(v, 6, (t) => (t % 1.5 < 0.25 ? 1.2 : 0.1)).turned, 0);
  });

  it('pivots unhurriedly, without lurching, to bring a target astern into reach', () => {
    const v = hull();
    const r = hold(v, 6, 2.4);
    assert.ok(r.peak <= 1.2, `peak ${r.peak}`);
    assert.ok(r.jerk < 6, `angular acceleration ${r.jerk}`);
    assert.ok(off(v, 2.4) < 0.8, `left ${off(v, 2.4)}`);
    assert.equal(r.moved, 0);
    assert.equal(v.drive.yaw, 0);
    assert.equal(hold(v, 3, 2.4).turned, 0);
  });

  it('brings a bow gun round in time when a shot is due', () => {
    const v = hull(BOW);
    hold(v, 2.2, 1.6, { cool: 0.5 });
    assert.ok(off(v, 1.6) < 0.6, `left ${off(v, 1.6)}`);
  });

  it('does not undo a turn at once for a passing target', () => {
    const v = hull(BOW);
    hold(v, 2.6, 1.0);
    assert.ok(off(v, 1.0) < 0.3);
    const r = hold(v, 1.2, -0.2);
    assert.ok(r.turned < 0.05, `turned back ${r.turned * DEG}`);
    hold(v, 6, -0.2);
    assert.ok(off(v, -0.2) < 0.45, 'but does come round in the end');
  });

  it('follows a target that keeps moving away', () => {
    const v = hull(BOW);
    const r = hold(v, 8, (t) => 0.8 + t * 0.25, { cool: 0.5 });
    assert.ok(off(v, 2.8) < 0.6);
    assert.equal(r.backs, 0);
  });

  it('behaves alike at 30 and 120 frames a second', () => {
    const a = hull(BOW), b = hull(BOW);
    hold(a, 1.5, 2, { dt: 1 / 30 }); hold(b, 1.5, 2, { dt: 1 / 120 });
    assert.ok(Math.abs(F.angleDiff(a.drive.heading, b.drive.heading)) < 0.12);
    hold(a, 4, 2, { dt: 1 / 30 }); hold(b, 4, 2, { dt: 1 / 120 });
    assert.ok(Math.abs(F.angleDiff(a.drive.heading, b.drive.heading)) < 0.03);
  });

  it('waits rather than grind into a neighbor alongside', () => {
    const crowd = D.FPDrive.crowd({ hit: () => 0 });
    const v = hull(BOW), n = hull(BOW);
    v.driveOpts.crowd = crowd; v.drive.type = n.drive.type = 'combatTank';
    n.drive.z = 504.2;
    const r = hold(v, 5, 1.5, { crowd, others: [n.drive], cool: 0.5 });
    assert.ok(r.turned < 0.05, `turned ${r.turned}`);
    assert.equal(r.moved, 0);
    n.drive.z = 530;
    hold(v, 5, 1.5, { crowd, others: [n.drive], cool: 0.5 });
    assert.ok(off(v, 1.5) < 0.5, 'and comes round once the way is clear');
  });

  it('comes round the long way when the short way astern is shut', () => {
    const crowd = D.FPDrive.crowd({ hit: () => 0 });
    const v = hull(BOW), n = hull(BOW);
    v.driveOpts.crowd = crowd; v.drive.type = n.drive.type = 'combatTank';
    const sink = D.Crash.sink;
    // A neighbor that only the short way round would run into.
    D.Crash.sink = (a, x, z, b, bx, bz) => (Math.atan2(a.s, a.c) > 0.2 && Math.atan2(a.s, a.c) < 1.2 ? 2 : 0);
    n.drive.z = 504.2;
    let r;
    try { r = hold(v, 8, 2.2, { crowd, others: [n.drive], cool: 0.5 }); } finally { D.Crash.sink = sink; }
    assert.ok(r.turned > 3, `turned ${r.turned}`);
    assert.ok(off(v, 2.2) < 0.6, `left ${off(v, 2.2)}`);
    assert.equal(r.backs, 0);
  });

  it('stays steady while a route flickers on and off without setting it moving', () => {
    const v = hull();
    hold(v, 0.5, 0);
    let turned = 0;
    for (let i = 0; i < 180; i++) {
      Object.assign(v.driveOpts, i % 6 < 3 ? { travel: true, ahead: { x: 501, z: 500 }, left: 1 } : { travel: false, ahead: null, left: 0 });
      turned += hold(v, 1 / 60, 0.9).turned;
    }
    assert.equal(v.drive.mode, 0);
    assert.equal(turned, 0);
  });

  it('does not overshoot on a long frame', () => {
    const v = hull(BOW);
    const r = hold(v, 8, 1.5, { dt: 0.4, cool: 0.5 });
    assert.ok(off(v, 1.5) < 0.5);
    assert.ok(r.turned < 1.5, `turned ${r.turned}`);
    assert.equal(r.backs, 0);
  });

  it('keeps a barrel on the target it fires at', () => {
    const rot = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });
    for (const arcs of [SPONSONS, BOW]) {
      const v = hull(arcs);
      v.parts.mounts = arcs.map((arc) => ({ arc, t: { rotation: rot() }, gun: { rotation: rot(), position: rot() }, muzzle: { position: { x: 0, y: 0, z: -1 } }, z: 0, reach: 0 }));
      v.kick = 0;
      for (const a of [0.9, -0.8, 2.5, -2.4, 0.3, -1.4, 0.6]) {
        let m = null;
        for (let i = 0; i < 240; i++) {
          hold(v, 1 / 60, a, { cool: 0.5 });
          v.aim = F.turnToward(v.aim, a, 6 / 60);
          m = D.FPWW1.aim(v.parts.mounts, F.angleDiff(F.yaw(v.drive.heading), F.yaw(v.aim)), 0, null);
          D.FPRide.layGuns(v, 1 / 60, m);
        }
        assert.ok(m, `nothing bears on ${a}`);
        const err = Math.abs(F.angleDiff(F.facingFromYaw(F.yaw(v.drive.heading) + m.t.rotation.y), a)) * DEG;
        assert.ok(err < 3, `barrel ${err} degrees off ${a}`);
      }
    }
  });

  it('reads asymmetric gun arcs the right way round', () => {
    // Mount yaw runs against map facing: a gun on the left bears on negative offsets.
    const v = hull([[0, 0.6], [1.2, 0.9], [-0.5, 0.5]]);
    if (!D.FPSteady) assert.fail('no D.FPSteady');
    assert.equal(D.FPSteady.outside(v.parts.mounts, -1.9), 0);
    assert.ok(D.FPSteady.outside(v.parts.mounts, 1.9) > 0.5);
  });

  it('leaves moving hulls, free turrets, escorts and multiplayer to the follower', () => {
    const same = (make, run) => {
      const a = make(), b = make();
      for (let i = 0; i < 240; i++) { run(a, i, true); run(b, i, false); }
      assert.equal(a.drive.heading, b.drive.heading); assert.equal(a.drive.x, b.drive.x); assert.equal(a.drive.z, b.drive.z);
    };
    const go = (v, on, x, z, aim, g = {}) => (on ? step(g, v, x, z, 1 / 60, aim) : D.FPDrive.step(v.drive, x, z, 1 / 60, v.driveOpts));
    same(() => hull(), (v, i, on) => { Object.assign(v.driveOpts, { travel: true, ahead: { x: 520 + i * 0.15, z: 520 }, left: 100, face: 2 }); go(v, on, 510 + i * 0.15, 510 + i * 0.05, 2); });
    same(() => hull([null], 'quad'), (v, i, on) => { v.driveOpts.face = 2; go(v, on, 500, 500, 2); });
    same(() => hull(), (v, i, on) => { v.driveOpts.face = 2; go(v, on, 500, 500, null); });
    same(() => hull(), (v, i, on) => { v.driveOpts.face = 2; go(v, on, 500, 500, 2, { multiplayer: true }); });
    for (const flag of ['replay', 'spectator', '_serverSim']) same(() => hull(), (v, i, on) => { v.driveOpts.face = 2; go(v, on, 500, 500, 2, { [flag]: true }); });
  });

  it('is used only in the tank view', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    const uses = src.split('\n').filter((l) => l.includes('D.FPSteady'));
    assert.equal(uses.length, 1);
    assert.match(uses[0], /me && !cmd && !st\.flight && D\.FPSteady/);
    const page = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(page, /js\/fp\/ride\.js"><\/script>\s*<script src="js\/fp\/steady\.js">/);
  });
});
