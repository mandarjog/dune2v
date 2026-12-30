'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'turrets.js'));

const T = D.FPTurrets, F = D.FPFrame, dt = 1 / 60, flat = () => 0;
const node = (name, x = 0, y = 0, z = 0) => ({ name, position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, children: [], userData: {} });

function rig(type = 'gunTurret') {
  const heavy = type === 'longRangeTower';
  const turret = node('turret', 0, heavy ? 7.8 : 3.3), gun = node('gun', 0, 0.82, -1.5), muzzle = node('muzzle');
  const xs = heavy ? [0] : [-0.46, 0.46];
  gun.userData.lay = { xs, len: heavy ? 6.1 : 3.7, heavy, reach: 1.5 };
  gun.children = [node('cradle'), ...xs.map(() => node('barrel')), muzzle];
  const b = { id: 1, type, owner: 'player', tileX: 20, tileY: 20, tileW: 1, tileH: 1, buildProgress: 1 };
  const game = { units: [], projectiles: [], power: { player: { ratio: 1 } } };
  const v = { obj: Object.assign(node('root', 205, -0.3, 205), { visible: true }), parts: { turret, gun, muzzle }, aim: 0 };
  let id = 0;
  const step = (n = 1) => { for (let i = 0; i < n; i++) T.sync(game, b, v, dt, flat, false, 1); };
  const foe = (a, r) => { const u = { owner: 'enemy', hp: 10, x: 20.5 + Math.cos(a) * r, y: 20.5 + Math.sin(a) * r }; game.units.push(u); return u; };
  const shoot = (u) => {
    b._aimFacing = Math.atan2(u.y - 20.5, u.x - 20.5);
    const p = { id: ++id, src: 1, fromTurret: true, x: 20.5, y: 20.5, tx: u.x, ty: u.y, speed: heavy ? 3.6 : 5.6 };
    game.projectiles.push(p);
    return { p, f: { type: 'muzzle', src: 1, x: 20.5, y: 20.5 } };
  };
  return { v, b, game, gun, turret, muzzle, step, foe, shoot };
}
const off = (v, a) => Math.abs(F.angleDiff(F.facingFromYaw(v.parts.turret.rotation.y), a));

describe('defensive turret presentation', () => {
  beforeEach(() => { T.due.length = 0; });

  it('starts turning from where the head rests', () => {
    const r = rig();
    r.step();
    assert.ok(off(r.v, -Math.PI / 2) < 1e-9);
    const u = r.foe(0.5, 4);
    r.b._aimFacing = Math.atan2(u.y - 20.5, u.x - 20.5);
    let prev = r.v.aim;
    for (let i = 0; i < 120; i++) {
      r.step();
      assert.ok(Math.abs(F.angleDiff(prev, r.v.aim)) <= T.GUN.rate * dt + 1e-9);
      prev = r.v.aim;
    }
    assert.ok(off(r.v, 0.5) < 0.01);
  });

  it('adopts the aim at once when first seen mid-fight', () => {
    const r = rig();
    r.foe(1, 4); r.b._aimFacing = 1;
    r.step();
    assert.ok(off(r.v, 1) < 1e-9);
  });

  it('turns to meet an enemy before it is in range', () => {
    const r = rig();
    r.step();
    r.foe(1.2, 6.5);
    r.step(120);
    assert.ok(off(r.v, 1.2) < 0.01);
  });

  it('holds a wide shot until the barrel is on the mark', () => {
    const r = rig();
    r.step();
    const { p, f } = r.shoot(r.foe(1.2, 4.5));
    const copy = JSON.stringify(r.game);
    r.step();
    assert.ok(T.hold(r.v, f) && T.waits(r.v, p));
    let n = 1;
    while (T.waits(r.v, p) && n < 100) (r.step(), n++);
    assert.ok(n * dt <= 0.45 + dt);
    assert.ok(off(r.v, 1.2) < 1e-6);
    assert.equal(T.due.length, 1);
    assert.equal(T.hold(r.v, T.due[0]), false);
    assert.equal(JSON.stringify(r.game), copy);
  });

  it('fires a laid shot at once, alternating barrels', () => {
    const r = rig();
    const u = r.foe(0, 4); r.b._aimFacing = 0;
    r.step();
    const tubes = r.gun.children.filter((c) => c.name === 'barrel');
    let s = r.shoot(u); r.step();
    assert.equal(T.hold(r.v, s.f), false);
    assert.equal(r.muzzle.position.x, -0.46);
    r.step(4);
    assert.ok(tubes[0].position.z > 0.5 && tubes[1].position.z === 0);
    r.step(90);
    assert.equal(tubes[0].position.z, 0);
    s = r.shoot(u); r.step();
    assert.equal(r.muzzle.position.x, 0.46);
  });

  it('raises the long gun along the arc of its shell', () => {
    const r = rig('longRangeTower');
    const u = r.foe(0, 6); r.b._aimFacing = 0;
    r.step();
    r.shoot(u); r.step();
    assert.ok(r.gun.rotation.x > 0.2 && r.gun.rotation.x <= T.HEAVY.hi);
    assert.ok(T.bore(r.v).y > 0.2);
  });

  it('leaves a round already well on its way alone', () => {
    const r = rig();
    r.step();
    const { p } = r.shoot(r.foe(1, 5));
    p.x = 23; p.y = 23;
    r.step();
    assert.equal(T.waits(r.v, p), false);
  });
});
