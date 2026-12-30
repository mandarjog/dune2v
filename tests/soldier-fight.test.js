'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'soldiers.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'idle.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers in a fight', () => {
  let THREE;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 0.2 ? 'run' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
  });

  function man(x, z) {
    const holder = new THREE.Group(), model = new THREE.Group();
    holder.position.set(x, 0, z); model.rotation.y = Math.PI; holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, 0.92, 0.04), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, -0.01);
    const head = bone('Head', bone('Neck', chest, 0, 0.26, -0.01), 0, 0.09, 0.02);
    const helm = new THREE.Object3D(); helm.name = 'helmet'; head.add(helm);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.205 * k, 0.205, -0.03), 0.08 * k, -0.245, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      bone(side + 'Foot', bone(side + 'LowerLeg', bone(side + 'UpperLeg', hips, 0.095 * k, -0.04, 0), 0.025 * k, -0.4, -0.01), 0.015 * k, -0.38, -0.05);
    }
    const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
    return { holder, model, rifle, shade: new THREE.Object3D(), cur: 'stand', still: 0, actions: { run: act(), stand: act(), aim: act() } };
  }

  function squad(order = { type: 'attack', targetId: 9 }) {
    const root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    root.position.set(50, 0, 50);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const u = { x: 5, y: 5, hp: 40, owner: 'player', order, weapon: { cooldownLeft: 0 } }, game = { units: [u], speedMult: 1 };
    const S = { root, ss, u, game, mz, dist: 10, ter: { heightAt: () => 0 } };
    S.step = (aiming = true, speed = 0) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      D.FPIdle.update(ss, DT, speed, aiming, u, game, root, S.ter, S.dist);
    };
    S.run = (secs, aiming = true, speed = 0, each) => { for (let t = 0; t < secs; t += DT) { S.step(aiming, speed); if (each) each(); } return S; };
    S.fire = () => { u.weapon.cooldownLeft = 2.4; };
    S.step(false);
    return S;
  }
  const world = (o) => o.getWorldPosition(new THREE.Vector3());
  const joint = (s, n) => s.model.worldToLocal(world(s.model.getObjectByName(n)));
  const barrel = (s) => new THREE.Vector3(0, 0, 1).applyQuaternion(s.model.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(s.rifle.getWorldQuaternion(new THREE.Quaternion())));
  const onRifle = (s, n) => s.rifle.worldToLocal(world(s.model.getObjectByName(n)));
  const JOINTS = ['Head', 'Hips', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot', 'LeftLowerLeg', 'RightLowerLeg'];
  // Largest move of any joint in one frame while `fn` runs.
  function watch(s) {
    let last = JOINTS.map((n) => joint(s, n));
    const W = { jump: 0, see: () => { const now = JOINTS.map((n) => joint(s, n)); now.forEach((p, i) => (W.jump = Math.max(W.jump, p.distanceTo(last[i])))); last = now; } };
    return W;
  }
  const pin = (s, kind) => { assert.ok(D.FPIdle.drill, 'fighting stances exist'); D.FPIdle.drill(s, kind); };

  it('gives squadmates different stances, some of them low', () => {
    let low = 0, differ = 0;
    const kinds = new Set();
    for (let n = 0; n < 12; n++) {
      const S = squad().run(3.5);
      const [a, b] = S.ss.map((s) => joint(s, 'Head').y);
      if (Math.min(a, b) < 1.3) low++;
      if (Math.abs(a - b) > 0.08) differ++;
      for (const s of S.ss) if (s.idle.fight) kinds.add(s.idle.fight.to);
      for (const s of S.ss) assert.ok(barrel(s).z > 0.98, 'aims ahead');
    }
    assert.ok(low >= 6, 'men get down to fire: ' + low);
    assert.ok(differ >= 8, 'mates differ: ' + differ);
    assert.ok(kinds.size >= 3, 'several stances: ' + [...kinds]);
  });

  it('does not drop every man at the same instant', () => {
    const times = [];
    for (let n = 0; n < 8; n++) {
      const S = squad();
      let t = 0;
      while (t < 4 && S.ss.every((s) => joint(s, 'Hips').y > 0.8)) { S.step(); t += DT; }
      if (t < 4) times.push(t);
    }
    assert.ok(times.length >= 4 && Math.max(...times) - Math.min(...times) > 0.3, 'staggered: ' + times);
  });

  it('keeps the flash on the barrel and both hands on the rifle in every stance', () => {
    const heights = {};
    for (const kind of ['stand', 'crouch', 'kneel', 'heel']) {
      const S = squad(), s = S.ss[0];
      pin(s, kind);
      S.run(2);
      const tip = s.rifle.localToWorld(new THREE.Vector3(0, 0.07, 0.8));
      assert.ok(world(S.mz).distanceTo(tip) < 0.02, kind + ': flash off by ' + world(S.mz).distanceTo(tip));
      heights[kind] = world(S.mz).y;
      const l = onRifle(s, 'LeftHand');
      assert.ok(Math.hypot(l.x, l.y) < 0.06 && l.z > 0.15, kind + ': left hand on the fore-end');
      assert.ok(onRifle(s, 'RightHand').length() < 0.02, kind + ': right hand on the grip');
      assert.ok(joint(s, 'LeftFoot').y < 0.12, kind + ': front foot down');
      if (kind === 'kneel') assert.ok(joint(s, 'RightLowerLeg').y < 0.16, 'knee on the ground: ' + joint(s, 'RightLowerLeg').y);
      assert.ok(joint(s, 'RightLowerLeg').y > 0.03 && joint(s, 'LeftLowerLeg').y > 0.2, kind + ': knees above ground');
    }
    assert.ok(heights.stand - heights.kneel > 0.3 && heights.stand - heights.crouch > 0.12, JSON.stringify(heights));
  });

  it('works the rifle between shots and is back on aim for the next', () => {
    const S = squad(), s = S.ss[0];
    pin(s, 'kneel');
    S.run(2);
    const seen = new Set();
    let moved = 0, freed = 0;
    for (let n = 0; n < 10; n++) {
      S.fire();
      S.step();
      assert.ok(barrel(s).z > 0.97, 'on aim when the shot leaves: ' + barrel(s).z);
      assert.ok(onRifle(s, 'RightHand').length() < 0.03, 'hand on the grip when the shot leaves');
      S.run(0.4);
      const W = watch(s), y0 = joint(s, 'Head').y;
      let tipLow = 9, tipHigh = -9;
      S.run(1.95, true, 0, () => {
        W.see();
        if (s.idle.fight.act) seen.add(s.idle.fight.act);
        const y = s.model.worldToLocal(s.rifle.localToWorld(new THREE.Vector3(0, 0, 0.8))).y - y0;
        tipLow = Math.min(tipLow, y); tipHigh = Math.max(tipHigh, y);
        if (onRifle(s, 'RightHand').length() > 0.06) freed++;
      });
      if (tipHigh - tipLow > 0.05) moved++;
      assert.ok(W.jump < 0.12, 'no snapping: ' + W.jump);
    }
    assert.ok(moved >= 7, 'rifle moves between shots: ' + moved);
    assert.ok(freed > 0 && seen.has('bolt') && seen.has('reload'), 'works the bolt and reloads: ' + [...seen]);
  });

  it('stays in the fight between shots fired without an attack order', () => {
    const S = squad({ type: 'follow' }), s = S.ss[0];
    pin(s, 'kneel');
    S.fire();
    S.run(1);
    S.run(1.35, false);
    assert.equal(s.cur, 'aim');
    assert.ok(joint(s, 'Hips').y < 0.6, 'still kneeling: ' + joint(s, 'Hips').y);
  });

  it('gets down and up again smoothly and hands the legs back to the stride', () => {
    const S = squad(null), s = S.ss[0];
    S.run(1, false, 7);
    pin(s, 'kneel');
    const W = watch(s);
    S.u.order = { type: 'attack', targetId: 9 };
    S.run(2.5, true, 0, W.see);
    assert.ok(joint(s, 'Hips').y < 0.6);
    assert.ok(W.jump < 0.1, 'going down: ' + W.jump);
    S.u.order = { type: 'move' };
    S.run(0.8, false, 7, W.see);
    assert.ok(W.jump < 0.14, 'getting up: ' + W.jump);
    assert.equal(s.idle.posed, false, 'the stride has the body back');
    assert.equal(S.mz.position.y, 1.4);
  });

  it('turns on the spot from a kneel and comes up for the turn', () => {
    const S = squad(), s = S.ss[0];
    pin(s, 'kneel');
    S.run(2);
    const at = world(s.holder);
    let top = 0;
    for (let i = 0; i < 150; i++) {
      S.root.rotation.y = Math.min(2.5, (i + 1) * (8 / 60));
      S.step();
      top = Math.max(top, joint(s, 'Hips').y);
      assert.ok(world(s.holder).distanceTo(at) < 1e-6);
    }
    assert.ok(Math.abs(s.holder.rotation.y) < 0.01);
    assert.ok(top > 0.65, 'rises to turn: ' + top);
    assert.ok(joint(s, 'Hips').y < 0.6, 'kneels again');
  });

  it('settles his feet on sloping ground and leaves distant men to the clip', () => {
    const S = squad(), s = S.ss[0];
    S.ter = { heightAt: (x, z) => 0.15 * (x - 50) + 0.1 * (z - 50) };
    pin(s, 'crouch');
    S.run(2);
    const p = world(s.model.getObjectByName('LeftFoot')), o = world(s.holder);
    assert.ok(Math.abs(p.y - S.ter.heightAt(p.x, p.z) + S.ter.heightAt(o.x, o.z) - 0.1) < 0.015);
    S.dist = 90;
    S.run(0.2);
    assert.equal(s.idle.posed, false);
    assert.equal(S.mz.position.y, 1.4);
  });

  it('falls from the stance he held', () => {
    const S = squad(), s = S.ss[0];
    pin(s, 'kneel');
    S.run(2);
    s.mixer = new THREE.AnimationMixer(s.model);
    const clip = (name, dir) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (dir * Math.PI) / 2);
      return new THREE.AnimationClip(name, 1.5, [
        new THREE.VectorKeyframeTrack('Hips.position', [0, 0.2, 1.1, 1.5], [0, 0.9, 0, 0, 0.88, 0, 0, 0.12, dir * 0.5, 0, 0.12, dir * 0.5]),
        new THREE.QuaternionKeyframeTrack('Hips.quaternion', [0, 0.2, 1.1, 1.5], [0, 0, 0, 1, 0, 0, 0, 1, ...q.toArray(), ...q.toArray()]),
      ]);
    };
    const pts = () => [...JOINTS.map((n) => world(s.model.getObjectByName(n))), world(s.rifle)];
    const was = pts(), y0 = was[1].y;
    assert.ok(y0 < 0.6);
    const len = D.FPSoldiers.fall.begin(s, THREE, { fore: clip('fore', 1), back: clip('back', -1) }, S.ter);
    pts().forEach((p, i) => assert.ok(p.distanceTo(was[i]) < 1e-3));
    for (let t = 0; t < len; t += DT) { s.mixer.update(DT); assert.ok(world(s.model.getObjectByName('Hips')).y < y0 + 0.04); }
  });
});
