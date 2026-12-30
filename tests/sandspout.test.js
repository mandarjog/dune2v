'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['quicksand', 'sandspout', 'worm']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2, DT = 1 / 30;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: {} };
});

const unit = (id, type, x, z) => {
  const obj = new THREE.Group();
  obj.rotation.order = 'YXZ';
  obj.position.set(x, 0, z);
  return { u: { id, type, x: x / 10, y: z / 10, hp: 50 }, obj, info: { height: 3, len: 7 }, parts: { contact: { visible: true }, soldiers: [] }, hull: 0, tilt: 0, roll: 0 };
};
function stage() {
  const scene = new THREE.Scene(), terrain = { group: new THREE.Group(), heightAt: () => 0 };
  const fx = { churn() {}, swirl() {}, sift() {} };
  const w = { id: 1, x: 30, y: 30, phase: 'surface', phaseT: 0, chew: { 1: { n: 1 }, 2: { n: 1 } }, swallows: 0 };
  const v = D.FPWorm.create(THREE, scene);
  const all = [];
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      for (const u of all) { u.obj.position.set(u.u.x * 10, 0, u.u.y * 10); u.obj.rotation.set(0, 0, 0); D.FPWorm.carry(u, DT); }
      w.phaseT += DT;
      D.FPWorm.update(THREE, v, w, DT, terrain, fx);
      D.FPWorm.tend(DT);
    }
  };
  const gulp = (u) => {
    u.u.hp = 0;
    all.splice(all.indexOf(u), 1);
    return D.FPWorm.swallow({ fx: [{ x: u.u.x, y: u.u.y, color: '#c2a05a' }] }, u);
  };
  return { scene, terrain, fx, w, v, all, frame, gulp };
}
describe('dust over quicksand in the tank view', () => {
  it('raises a mass of dust that is gone before the funnel has filled', () => {
    const { v, frame, terrain, fx } = stage(), S = v.kit.spout;
    assert.equal(S.group.parent, v.falls, 'kept out of the occlusion pass with the veil');
    frame(90);
    assert.ok(S.mass.visible && S.U.uM.value.x > 20);
    let t = 0;
    while (D.FPWorm.linger(THREE, v, DT, terrain, fx)) {
      t += DT;
      if (t > D.FPQuicksand.FILL) assert.ok(!S.mass.visible && !S.boil.visible);
    }
    v.group.removeFromParent();
    assert.equal(S.mass.visible, false);
  });

  it('throws up dust where a hull goes under, spares safe units and settles again', () => {
    const { scene, v, all, frame, gulp } = stage(), S = v.kit.spout;
    frame(60);
    const tank = unit(1, 'combatTank', 306, 300), harv = unit(2, 'harvester', 300, 312);
    for (const u of [tank, harv]) scene.add(u.obj), all.push(u);
    frame(15);
    assert.equal(gulp(harv), false);
    assert.equal(S.bursts.length, 0);
    assert.ok(gulp(tank));
    frame(20);
    assert.ok(S.boil.visible);
    frame(120);
    assert.equal(S.bursts.length, 0);
    assert.equal(S.boil.visible, false);
    D.FPWorm.dispose(v);
  });

  it('lifts occlusion behind the dust only while the dust stands', () => {
    const m = { uniforms: { cameraWorldMatrix: { value: null }, uDustAO: { value: 0 } },
      fragmentShader: 'uniform float uDustAO;\nvoid main() {\nif (uDustAO > 0.0) ao = 1.0;\ngl_FragColor = FRAGMENT_OUTPUT;\n}' };
    D.FPSandspout.occlusion({ gtaoMaterial: m });
    assert.ok(m.fragmentShader.includes('if (uDustAO > 0.0)') && m.fragmentShader.includes('spoutCover('));
    const n = m.uniforms.uSpoutN;
    assert.equal(n.value, 0);
    const { scene, v, frame } = stage();
    frame(30);
    assert.equal(n.value, 1);
    v.group.visible = false; D.FPWorm.tend(DT);
    assert.equal(n.value, 0);
    v.group.visible = true; frame(1);
    assert.equal(n.value, 1);
    scene.remove(v.group);
    assert.equal(n.value, 0);
  });

  it('leaves nothing behind when the view is left mid-swallow', () => {
    const { scene, v, all, frame, gulp } = stage(), S = v.kit.spout;
    const tank = unit(1, 'combatTank', 306, 300);
    scene.add(tank.obj); all.push(tank);
    frame(40);
    assert.ok(gulp(tank));
    frame(10);
    D.FPWorm.clear();
    scene.remove(v.group);
    assert.equal(S.bursts.length, 0);
    assert.ok(!S.mass.visible && !S.boil.visible);
    assert.equal(scene.children.length, 0);
  });
});
