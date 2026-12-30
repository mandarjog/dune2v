'use strict';
// Soldiers in the tank view fall away from what killed them.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['soldiers', 'fall', 'detour']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldier falls follow the killing blow', () => {
  let THREE, set;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    const clip = (name, dir) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (dir * Math.PI) / 2);
      return new THREE.AnimationClip(name, 1.5, [
        new THREE.VectorKeyframeTrack('Hips.position', [0, 0.2, 1.1, 1.5], [0, 0.9, 0, 0, 0.88, 0, 0, 0.12, dir * 0.5, 0, 0.12, dir * 0.5]),
        new THREE.QuaternionKeyframeTrack('Hips.quaternion', [0, 0.2, 1.1, 1.5], [0, 0, 0, 1, 0, 0, 0, 1, ...q.toArray(), ...q.toArray()]),
      ]);
    };
    set = { fore: clip('fore', 1), back: clip('back', -1) };
  });
  afterEach(() => D.FPDetour.use(null));

  const flat = { heightAt: () => 0 };
  function man(hip = 0.9, terrain = flat) {
    const root = new THREE.Group(), holder = new THREE.Group(), model = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.position.set(200, terrain.heightAt(200, 300), 300); root.rotation.y = 0.7;
    model.rotation.y = Math.PI;
    root.add(holder); holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, hip, 0), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, 0);
    bone('Head', bone('Neck', chest, 0, 0.26, 0), 0, 0.09, 0);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.2 * k, 0.21, 0), 0.08 * k, -0.25, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      bone(side + 'Foot', bone(side + 'LowerLeg', bone(side + 'UpperLeg', hips, 0.1 * k, -0.04, 0), 0.02 * k, -0.4, 0), 0.02 * k, -0.38, -0.05);
    }
    const s = { holder, model, rifle, shade: new THREE.Object3D(), mixer: new THREE.AnimationMixer(model), cur: 'carry', mps: 0 };
    holder.add(s.shade);
    D.FPSoldiers.plant([s], root, terrain, 10);
    root.updateMatrixWorld(true);
    return s;
  }
  const at = (s, n) => s.model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
  const J = ['Head', 'Hips', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'];
  const joints = (s) => [...J.map((n) => at(s, n)), s.rifle.getWorldPosition(new THREE.Vector3())];
  const jump = (a, b) => Math.max(...a.map((p, i) => p.distanceTo(b[i])));
  const fwd = (s) => new THREE.Vector3(0, 0, 1).transformDirection(s.model.matrixWorld);
  const blow = (s, kind, a, power) => (s.blow = { kind, power: power || (kind === 'blast' ? 1 : 0.25), dx: Math.cos(a), dz: Math.sin(a), x: 200, z: 300 });
  function fall(s, terrain = flat) {
    const p0 = at(s, 'Hips');
    let last = joints(s), worst = 0, rise = 0, lean = 0, t = 0;
    const len = D.FPSoldiers.fall.begin(s, THREE, set, terrain, true);
    assert.ok(jump(last, joints(s)) < 1e-3, 'starts from the pose on screen');
    for (; t < len; t += DT) {
      s.mixer.update(DT);
      const now = joints(s);
      worst = Math.max(worst, jump(last.slice(0, 6), now.slice(0, 6)));
      rise = Math.max(rise, now[1].y - p0.y);
      if (!lean && t > 0.25) { const d = now[0].clone().sub(now[1]); lean = Math.atan2(Math.hypot(d.x, d.z), d.y); }
      last = now;
    }
    const went = at(s, 'Head').sub(p0).setY(0).normalize();
    return { went, worst, rise, lean, travel: at(s, 'Hips').sub(p0).setY(0).length() };
  }

  it('falls away from a shot, whichever side it comes from', () => {
    for (let i = 0; i < 12; i++) {
      const s = man(i % 3 ? 0.9 : 0.5), a = i * 0.9;
      blow(s, 'shot', a);
      const r = fall(s);
      assert.equal(s.fell, 'shot');
      assert.ok(r.went.x * Math.cos(a) + r.went.z * Math.sin(a) > 0.8, 'along the shot');
      assert.ok(r.worst < 0.2, 'smooth: ' + r.worst);
      assert.ok(r.rise < 0.03, 'not lifted');
      for (const n of J) { const y = at(s, n).y; assert.ok(y > 0 && y < 0.45, n + ' rests on the ground: ' + y); }
    }
  });

  it('is thrown off his feet and away by a shell', () => {
    for (let i = 0; i < 6; i++) {
      const s = man(), a = i * 1.1;
      blow(s, 'blast', a);
      const r = fall(s);
      assert.equal(s.fell, 'blast');
      assert.ok(r.rise > 0.1 && r.rise < 0.6, 'lifted: ' + r.rise);
      assert.ok(r.travel > 1.2 && r.travel < 3.2, 'thrown: ' + r.travel);
      assert.ok(r.went.x * Math.cos(a) + r.went.z * Math.sin(a) > 0.8);
      assert.ok(r.worst < 0.25, 'smooth: ' + r.worst);
    }
  });

  it('pitches a runner forwards headlong', () => {
    for (let i = 0; i < 4; i++) {
      const s = man(), f = fwd(s);
      s.cur = 'rifle-run'; s.mps = 7;
      blow(s, 'shot', Math.atan2(-f.z, -f.x) + 0.4 * i);
      const r = fall(s);
      assert.equal(s.fell, 'dive');
      assert.ok(r.went.dot(f) > 0.7);
      assert.ok(r.travel > 1.8, 'carried on: ' + r.travel);
      assert.ok(r.lean > 0.6, 'already pitched over: ' + r.lean);
    }
  });

  it('does not come to rest in a stone', () => {
    for (let i = 0; i < 8; i++) {
      const kind = i % 2 ? 'blast' : 'shot', s = man(), a = i * 0.8, r = kind === 'shot' ? 1 : 2;
      const F = D.FPDetour.field('ground', [{ x: 200 + Math.cos(a) * r, z: 300 + Math.sin(a) * r, a: 0.6 }]);
      D.FPDetour.use({ ground: F });
      blow(s, kind, a);
      fall(s);
      assert.equal(s.fell, kind);
      const L = F.near(200, 300, 6, []);
      for (const n of ['Head', 'Hips', 'LeftFoot', 'RightFoot']) { const p = at(s, n); assert.ok(D.FPDetour.room(L, p.x, p.z) > 0, kind + ' ' + n); }
    }
  });

  it('lays the body along a slope and drops the rifle', () => {
    const hill = { heightAt: (x, z) => 0.2 * (x - 200) + 0.1 * (z - 300) };
    const s = man(0.9, hill);
    blow(s, 'blast', 1);
    fall(s, hill);
    assert.equal(s.fell, 'blast');
    for (const n of ['Hips', 'Head']) { const p = at(s, n), h = p.y - hill.heightAt(p.x, p.z); assert.ok(h > 0.03 && h < 0.3, n + ' ' + h); }
    const g = s.rifle.localToWorld(new THREE.Vector3(0, 0.04, 0.8));
    assert.ok(Math.abs(g.y - hill.heightAt(g.x, g.z)) < 0.12);
    assert.equal(s.rifle.parent, s.holder);
  });

  describe('reading the cause from real combat', () => {
    const arena = () => {
      const game = D.Game.create();
      D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false, house: 'harkonnen' });
      game.units = []; game.map.tiles.fill(D.config.terrain.SAND); D.Map.rebuildBlocked(game);
      return game;
    };
    const add = (g, t, o, x, y) => D.Entities.createUnit(g, t, o, x, y);
    const victim = (g, x, y) => { const u = add(g, 'infantry', 'enemy', x, y); u.hp = 0.5; u.weapon.cooldownLeft = 1e9; return u; };

    it('knows a rifle shot, aimed or at the ground', () => {
      assert.ok(D.FPFall);
      for (const ground of [false, true]) {
        const g = arena(), k = add(g, 'infantry', 'player', 40, 40), u = victim(g, 42, 40);
        assert.ok(D.Combat.fireManual(g, k, ground ? null : u, 42.2, 40).ok);
        assert.ok(u.hp <= 0);
        const B = D.FPFall.cause(g, u);
        assert.equal(B.kind, 'shot');
        assert.ok(B.dx > 0.99);
      }
    });

    it('knows which way a shell was flying', () => {
      assert.ok(D.FPFall);
      for (const ground of [false, true]) {
        const g = arena(), k = add(g, 'combatTank', 'player', 40, 40), u = victim(g, 40, 43), lead = {};
        k.weapon.ammo = 3; k.weapon.volleyLeft = 2;
        assert.ok(D.Combat.fireManual(g, k, ground ? null : u, 40.3, 43).ok);
        for (let i = 0; i < 40 && u.hp > 0; i++) { D.FPFall.watch([lead], u, g); D.Game.tick(g, D.config.DT_SEC); }
        assert.ok(u.hp <= 0);
        const B = D.FPFall.blow(lead);
        assert.equal(B.kind, 'blast');
        assert.ok(B.dz > 0.95);
      }
    });

    it('claims no cause for a death without one', () => {
      assert.ok(D.FPFall);
      const g = arena(), u = victim(g, 40, 40);
      u.hp = 0; D.Combat.kill(g, u, 'player');
      assert.equal(D.FPFall.cause(g, u), null);
    });
  });
});
