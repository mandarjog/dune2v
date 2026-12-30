'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Dune2: D } = require('./setup.js');

const SRC = '#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>\nvS = surf; vOcc = occ; vP = position; vN = objectNormal;\nvColor = vec3(color.rgb); vW = instanceColor;';
const armor0 = D.FPArmor;
D.FPArmor = { material: () => ({ onBeforeCompile() {}, customProgramCacheKey: () => 'ww1-armor-far' }) };
require('../js/fp/airride.js');
const armor = D.FPArmor;
D.FPArmor = armor0;

const A = D.AirRide, F = D.FPFrame, DEG = 180 / Math.PI;
const flat = () => 0;
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
const mount = (arc, x = 0) => ({ t: { rotation: vec(), position: vec(x, 1.5, -1) }, gun: { rotation: vec(), position: vec(0, 0, -0.2) }, muzzle: { position: vec(0, 0, -1.6) }, arc, z: -0.2 });

function field(type = 'combatTank', gap = 30, mounts) {
  const G = D.Game.create();
  D.Scenario.startMassArmies(G, { perSide: 10, ai: false, sandworms: false });
  G.units = []; G.buildings = []; G.projectiles = []; G.fx = []; G.map.tiles.fill(D.config.terrain.SAND); D.Map.rebuildBlocked(G);
  const u = D.Entities.createUnit(G, type, 'player', 40, 40);
  const e = D.Entities.createUnit(G, 'combatTank', 'enemy', 40, 40 + gap);
  u.facing = 0; u.order = { type: 'move', x: 60, y: 40 };
  mounts = mounts || [mount([0.9, 0.9], -1.8), mount([-0.9, 0.9], 1.8)];
  const v = { u, info: { len: 8.1, tread: 1.3, grip: [-2, 2.6] }, obj: { position: vec(400, 0, 400), rotation: vec(), visible: true, crowd: { s: 1.1, K: {} } },
    parts: { mounts, turret: mounts[0].t, fixed: !!mounts[0].arc }, hull: 0, aim: 0, tilt: 0, roll: 0, kick: 0,
    drive: D.FPDrive.create(400, 400, 0), driveOpts: { type, top: D.config.units[type].speed * 10 } };
  const step = (dt = 1 / 60, H = flat, dist = 62) => {
    const s = v.drive; G.tick++;
    v.hull = s.heading; v.obj.position.x = s.x; v.obj.position.z = s.z; v.obj.rotation.y = F.yaw(v.hull);
    assert.ok(A.pose(G, v, dt, s.x, s.z, H, null, null, dist));
    return v;
  };
  const hold = (secs, dt = 1 / 60) => { const rows = []; for (let i = 0; i < Math.round(secs / dt); i++) { step(dt); rows.push({ aim: v.aim, p: (v.obj.rotation.x - v.tilt) * DEG, r: (v.obj.rotation.z - v.roll) * DEG, back: Math.hypot(v.obj.position.x - v.drive.x, v.obj.position.z - v.drive.z), yaw: mounts.map((m) => m.t.rotation.y) }); } return rows; };
  const drive = (secs, to, dt = 1 / 60) => {
    const s = v.drive, acc = v.driveOpts.top / 0.7 + 4, rows = [];
    for (let i = 0; i < Math.round(secs / dt); i++) {
      const k = (to < s.speed ? acc * 1.6 : acc) * dt;
      s.speed = s.speed < to ? Math.min(to, s.speed + k) : Math.max(to, s.speed - k);
      s.x += s.speed * dt; u.x = s.x / 10;
      rows.push(hold(dt, dt)[0]);
    }
    return rows;
  };
  const fire = (x, y, target) => {
    u.weapon.cooldownLeft = D.config.units[type].weapon.cooldown;
    G.projectiles.push({ src: u.id, tx: x, ty: y, targetId: target ? target.id : null });
  };
  return { G, u, e, v, step, hold, drive, fire, mounts };
}
const off = (v, to) => Math.abs(F.angleDiff(v.aim, to));
const most = (rows, f) => Math.max(...rows.map(f));

describe('Tank motion seen from the ornithopter', () => {
  it('lifts the nose pulling away, dips it braking and sits still at a steady speed', () => {
    const { v, hold, drive } = field();
    hold(0.2);
    const go = drive(3, v.driveOpts.top);
    assert.ok(most(go, (r) => r.p) > 1.5 && most(go, (r) => r.p) < 6);
    assert.ok(most(go.slice(-40), (r) => Math.abs(r.p)) < 0.05, 'still at cruise');
    const stop = drive(3, 0);
    assert.ok(most(stop, (r) => -r.p) > 1.5);
    assert.equal(stop[stop.length - 1].p, 0);
  });

  it('ignores small corrections of speed', () => {
    const { v, hold, drive } = field();
    hold(0.2); drive(3, 8);
    for (let i = 0; i < 120; i++) { v.drive.speed = 8 + 0.3 * Math.sin(i / 5); v.drive.x += v.drive.speed / 60; assert.equal(hold(1 / 60)[0].p, 0); }
  });

  it('rocks and gives back under a cannon shot, then settles exactly', () => {
    const { v, hold, fire } = field();
    hold(0.2);
    fire(44, 40);
    const rows = hold(3);
    assert.ok(most(rows, (r) => r.p) > 2 && most(rows, (r) => r.p) < 6.5);
    assert.ok(most(rows, (r) => r.back) > 0.15 && most(rows, (r) => r.back) < 0.5);
    assert.equal(v.obj.position.x, v.drive.x); assert.equal(v.obj.rotation.x, v.tilt);
    assert.equal(v.drive.x, 400, 'the path is untouched');
  });

  it('moves alike at 30 and 120 frames a second', () => {
    const peak = (dt) => { const { hold, fire } = field(); hold(0.2, dt); fire(44, 40); return most(hold(1, dt), (r) => r.p); };
    assert.ok(Math.abs(peak(1 / 30) - peak(1 / 120)) < 0.4);
  });

  it('leaves far hulls and machine guns without recoil', () => {
    const a = field(); a.hold(0.2); a.fire(44, 40);
    for (let i = 0; i < 30; i++) a.step(1 / 60, flat, 200);
    assert.equal(a.v.obj.rotation.x, a.v.tilt);
    const b = field('quad', 30, [mount(null)]); b.hold(0.2); b.fire(43, 40);
    assert.equal(most(b.hold(1), (r) => Math.abs(r.p)), 0);
  });

  it('appears seated on a slope', () => {
    const { v, step } = field();
    step(1 / 60, (x) => x * 0.2);
    assert.ok(Math.abs(v.obj.rotation.x - Math.atan(0.2)) < 0.01);
    assert.ok(Math.abs(v.obj.position.y - 80) < 0.02);
  });

  it('lays a turret before the enemy is in range, easing in', () => {
    const { e, v, hold } = field('quad', 30, [mount(null)]);
    hold(0.2); e.y = 45; // range 3.2
    const rows = hold(2.5);
    assert.ok(off(v, Math.PI / 2) < 0.01);
    const sp = rows.map((r, i) => Math.abs(F.angleDiff(i ? rows[i - 1].aim : 0, r.aim)) * 60);
    const first = sp.find((q) => q > 0);
    assert.ok(first < Math.max(...sp) * 0.5 && Math.max(...sp) < 6.5);
    for (let i = 1; i < sp.length; i++) assert.ok(Math.abs(sp[i] - sp[i - 1]) < 2.5);
  });

  it('comes into view already laid', () => {
    const { v, step } = field('quad', 3, [mount(null)]);
    step();
    assert.ok(off(v, Math.PI / 2) < 1e-6);
  });

  it('keeps its enemy between shots and through a lull', () => {
    const { G, u, e, v, hold } = field('quad', 3, [mount(null)]);
    u.weapon.cooldownLeft = 2; hold(0.3);
    const o = D.Entities.createUnit(G, 'combatTank', 'enemy', 42.5, 40);
    hold(0.5);
    assert.equal(v.airRide.on, e);
    u.weapon.cooldownLeft = 0.2; hold(1);
    assert.equal(v.airRide.on, o, 'turns to the nearer one before firing');
    assert.ok(off(v, 0) < 0.01);
    v.drive.heading = 1;
    e.hp = o.hp = 0; G.units = [u];
    hold(2);
    assert.ok(off(v, 0) < 0.01, 'holds');
    hold(4);
    assert.ok(off(v, 1) < 0.01, 'comes home');
  });

  it('swings the sponson gun that bears and recoils only that barrel', () => {
    const { e, v, hold, fire, mounts } = field();
    hold(0.2); e.y = 43;
    const rows = hold(1.5);
    assert.ok(Math.abs(mounts[1].t.rotation.y + Math.PI / 2) < 0.02);
    assert.ok(Math.abs(mounts[0].t.rotation.y - 0.9) < 0.01);
    for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i].yaw[1] - rows[i - 1].yaw[1]) < 0.12);
    assert.ok(v.onTarget && v.parts.muzzle === mounts[1].muzzle);
    fire(40, 43, e); hold(0.1);
    assert.equal(v.airRide.shotBy, 1); assert.ok(v.airRide.back > 0.9);
    hold(1); assert.equal(v.airRide.back, 0);
  });

  it('turns an idle gun on the craft it fires at and recoils with that fire', () => {
    const { G, u, e, v, hold } = field();
    e.hp = 0; G.units = [u];
    hold(0.2);
    const S = D.FPFlak.create(() => 0.5), f = { x: 400, y: 15, z: 425, owner: 'enemy', heading: 0 };
    let shots = 0, back = 0, rock = 0;
    for (let i = 0; i < 240; i++) {
      const r = hold(1 / 60)[0];
      back = Math.max(back, v.airRide.back); rock = Math.max(rock, Math.abs(r.r));
      shots += D.FPFlak.step(S, G, f, 1 / 60, flat).fired.length;
    }
    assert.ok(shots > 0);
    assert.ok(off(v, Math.PI / 2) < 0.01);
    assert.ok(back > 0.9 && rock > 0.5);
    assert.equal(u.weapon.cooldownLeft || 0, 0, 'the battle\'s own gun is untouched');
  });

  it('carries the guns\' pose in the instance color and keeps the weathering', () => {
    for (const w of [0, 0.3, 0.99999]) for (const c of [0, 1, 2047, 4095]) {
      const p = Math.fround(A.pack(w, c));
      assert.equal(A.unpack(p), c);
      assert.ok(Math.abs(p - 2 * Math.floor(p * 0.5) - w) < 0.001);
    }
    assert.equal(A.unpack(1), -1);
  });

  it('tags the merged guns and patches only batched armor', () => {
    class Attr { constructor(a, n) { this.array = a; this.itemSize = n; this.count = a.length / n; } }
    const geo = (n) => ({ attributes: { position: new Attr(new Float32Array(n * 3), 3) }, userData: {}, setAttribute(k, a) { this.attributes[k] = a; } });
    const node = (name, children = [], o = {}) => Object.assign({ name, children, position: vec() }, o);
    const mesh = (n) => node('m', [], { isMesh: true, geometry: geo(n) });
    const t = node('turret', [mesh(3), node('gun', [mesh(6)])], { position: vec(1, 1, -2) });
    const src = node('', [t, mesh(9)]);
    const K = { type: 'combatTank' }, g = geo(18), ms = [{ t, arc: [0.9, 0.9] }];
    A.rig(K, src, ms, [g], null);
    const a = g.attributes.aGun.array;
    assert.deepEqual([...a.slice(0, 2), a[3], a[15], a[39]], [1, -2, 1, 9, 0]);
    const near = geo(36); near.userData.split = [18, 18];
    A.rig(K, src, ms, [near], [{ geo: g }]);
    assert.equal(near.attributes.aGun.array[18 * 4 + 15], 9);
    const bad = { type: 'combatTank' }; A.rig(bad, src, ms, [geo(20)], null);
    assert.ok(!bad.airGuns, 'a model that does not match stays rigid');

    const { v, hold } = field('combatTank', 3);
    hold(0.1);
    const C = { K, wear: { r: 0.2, g: 0.5, b: 0.7 } };
    assert.ok(A.unpack(A.tint(v, C, 0).r) >= 0);
    C.wreck = true; assert.equal(A.tint(v, C, 0), C.wear);

    const sh = { vertexShader: SRC }; armor.material({ side: {} }).onBeforeCompile(sh);
    assert.ok(sh.vertexShader.includes('attribute vec4 aGun') && !sh.vertexShader.includes('vW = instanceColor;'));
    const plain = { vertexShader: SRC }; armor.material({}).onBeforeCompile(plain);
    assert.equal(plain.vertexShader, SRC);
  });

  it('is wired in for flight only', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const arm = read('js/fp/armor.js');
    assert.ok(arm.includes('vW = instanceColor;') && arm.includes('vN = objectNormal;'));
    assert.match(read('index.html'), /airtraffic\.js"><\/script>\s*<script src="js\/fp\/airride\.js">/);
    assert.match(read('js/fp/view.js'), /drive && cmd && cmd\.air && D\.AirRide && D\.AirRide\.pose/);
    assert.match(read('js/fp/cmdunits.js'), /air && C\.K\.airGuns \? D\.AirRide\.tint/);
    const { G, v } = field();
    A.off = true;
    try { assert.equal(A.pose(G, v, 0.016, 400, 400, flat, null, null, 62), false); } finally { A.off = false; }
  });
});
