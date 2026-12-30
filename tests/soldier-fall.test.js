'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'soldiers.js'));

const D = globalThis.Dune2;

describe('soldier falls', () => {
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

  function man(terrain, hip = 0.9) {
    const root = new THREE.Group(), holder = new THREE.Group(), model = new THREE.Group();
    root.rotation.order = 'YXZ';
    root.position.set(20, terrain.heightAt(20, 30), 30); root.rotation.y = 0.7;
    holder.position.set(0.8, 0, 0.5); model.rotation.y = Math.PI;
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
    return { s, root };
  }
  const flat = { heightAt: () => 0 };
  const hill = { heightAt: (x, z) => 0.25 * (x - 20) + 0.1 * (z - 30) };
  const at = (s, n) => s.model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
  const joints = (s) => [...['Head', 'Hips', 'LeftHand', 'RightFoot'].map((n) => at(s, n)), s.rifle.getWorldPosition(new THREE.Vector3())];
  const jump = (a, b) => Math.max(...a.map((p, i) => p.distanceTo(b[i])));
  const run = (s, len, each) => { for (let t = 0; t < len; t += 1 / 60) { s.mixer.update(1 / 60); if (each) each(); } };

  it('starts from the pose and the rifle he had, even when the squad root is tilted', () => {
    const { s, root } = man(hill);
    const was = joints(s);
    root.rotation.x = 0.2; root.rotation.z = -0.1; root.position.y += 0.05;
    const len = D.FPSoldiers.fall.begin(s, THREE, set, hill);
    assert.ok(jump(was, joints(s)) < 1e-4);
    let last = was, worst = 0;
    run(s, len, () => { const now = joints(s); worst = Math.max(worst, jump(last, now)); last = now; });
    assert.ok(worst < 0.15, 'smooth: ' + worst);
  });

  it('drops the rifle under gravity and leaves it on the ground, attached for cleanup', () => {
    const { s } = man(flat);
    const y0 = s.rifle.getWorldPosition(new THREE.Vector3()).y;
    const len = D.FPSoldiers.fall.begin(s, THREE, set, flat);
    run(s, 0.1);
    const y1 = s.rifle.getWorldPosition(new THREE.Vector3()).y;
    assert.ok(y1 > y0 - 0.3 && y1 > 0.3, 'still in the air: ' + y1);
    run(s, len);
    for (const z of [-0.28, 0.8]) {
      const y = s.rifle.localToWorld(new THREE.Vector3(0, 0.04, z)).y;
      assert.ok(y > 0 && y < 0.1, 'lies on the ground: ' + y);
    }
    assert.equal(s.rifle.parent, s.holder);
  });

  it('lays the body along a slope', () => {
    for (let i = 0; i < 4; i++) {
      const { s } = man(hill);
      run(s, D.FPSoldiers.fall.begin(s, THREE, set, hill));
      for (const n of ['Hips', 'Head']) {
        const p = at(s, n), h = p.y - hill.heightAt(p.x, p.z);
        assert.ok(h > 0.05 && h < 0.2, n + ' ' + h);
      }
    }
  });

  it('never stands a kneeling man back up', () => {
    const { s } = man(flat, 0.5);
    const y0 = at(s, 'Hips').y;
    run(s, D.FPSoldiers.fall.begin(s, THREE, set, flat), () => assert.ok(at(s, 'Hips').y < y0 + 0.04));
    assert.ok(at(s, 'Hips').y < 0.2);
  });

  it('carries a runner forwards', () => {
    for (let i = 0; i < 3; i++) {
      const { s } = man(flat);
      s.cur = 'rifle-run'; s.mps = 7;
      const p0 = at(s, 'Hips'), fwd = new THREE.Vector3(0, 0, 1).transformDirection(s.model.matrixWorld);
      run(s, D.FPSoldiers.fall.begin(s, THREE, set, flat));
      assert.equal(s.cur, 'fore');
      assert.ok(at(s, 'Hips').sub(p0).dot(fwd) > 1);
    }
  });

  it('lays no two men down alike', () => {
    const seen = new Set();
    for (let i = 0; i < 5; i++) {
      const { s } = man(flat);
      run(s, D.FPSoldiers.fall.begin(s, THREE, set, flat));
      const p = at(s, 'LeftHand');
      seen.add(p.x.toFixed(2) + ',' + p.z.toFixed(2));
    }
    assert.equal(seen.size, 5);
  });
});
