'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['craters', 'airfield']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE, scene, fx, remains, K;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPArmor = { material: () => new THREE.MeshStandardMaterial() };
  const tree = new THREE.Group(), t = new THREE.Group();
  t.position.set(0, 2, -1); tree.add(t);
  K = { info: { len: 7, height: 3, half: 1.8, tread: 1.3, treadW: 0.6 }, tree,
    parts: [{ path: [], geo: new THREE.BoxGeometry(3.6, 2.5, 7).translate(0, 1.25, 0).toNonIndexed() }, { path: [0], geo: new THREE.BoxGeometry(1.5, 1, 1.5).translate(0, 0.5, 0) }] };
});
afterEach(() => D.AirField.leave());

function takeoff() {
  scene = new THREE.Scene(); remains = [];
  fx = { group: new THREE.Group(), impact() {}, explode() {}, churn() {} };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(300, 30, 280);
  D.AirField.enter(THREE, { scene, camera, terrain: { heightAt: () => 0, surfaceAt: () => 'sand', churnAt: () => 0 }, fx, remains });
}
function wreck(x, z, id) {
  const obj = K.tree.clone();
  obj.rotation.order = 'YXZ'; obj.scale.setScalar(1.1); obj.position.set(x, -0.4, z);
  obj.crowd = { K, s: 1.1, wreck: true };
  const v = { obj, u: { id }, info: { len: 7.7, height: 3.3 } };
  remains.push({ v, age: 0, y: -0.4, sink: 0 });
  return v;
}
function run(s, list = []) {
  for (let t = 0; t < s; t += 0.1) {
    for (const r of remains) r.age += 0.1;
    for (const v of list) D.AirField.draw(v, v.obj, v.obj.crowd, 0.1);
    D.AirField.update(0.1);
  }
}
const drawn = () => scene.getObjectByName('air-field').children.filter((o) => o.isInstancedMesh && o.visible && o.geometry.attributes.position.count > 3);

describe('wrecks and craters seen from the ornithopter', () => {
  it('draws a broken hull, its turret and debris, and leaves scorch behind', () => {
    takeoff();
    const v = wreck(300, 300, 7);
    run(3, [v]);
    assert.equal(D.AirField.stats.shown, 1);
    assert.ok(drawn().length >= 4);
    for (const m of drawn()) assert.ok(m.instanceMatrix.array.every(Number.isFinite));
    assert.deepEqual(D.AirField.count(), { wrecks: 1, marks: 1, craters: 1 });
  });

  it('gives way under a living unit', () => {
    takeoff();
    const v = wreck(300, 300, 7);
    run(3, [v]);
    const live = { info: { len: 7 }, obj: { position: { x: 300, z: 300 } } };
    for (let i = 0; i < 20; i++) { D.AirField.alive(live, live.obj, { K }); run(0.05, [v]); }
    assert.ok(v.obj.crowd.airHulk.flat > 0.9);
  });

  it('digs craters for shells in the ground only, and quicksand erases them with the scorch', () => {
    takeoff();
    const v = wreck(300, 300, 3);
    run(2, [v]);
    fx.impact({ x: 340, y: 0, z: 300 }, 'shell', false, 'armor');
    fx.impact({ x: 340, y: 0, z: 300 }, 'bullet', false, 'ground');
    assert.equal(D.AirField.count().craters, 1);
    fx.impact({ x: 340, y: 0, z: 300 }, 'shell', true, 'ground');
    fx.impact({ x: 340.2, y: 0, z: 300 }, 'shell', true, 'ground');
    assert.equal(D.AirField.count().craters, 2, 'a second shell in the same spot adds none');
    fx.churn([{ x: 300, z: 300, erase: 20 }]);
    run(1, [v]);
    assert.deepEqual(D.AirField.count(), { wrecks: 1, marks: 0, craters: 1 });
  });

  it('cleans up on landing', () => {
    takeoff();
    run(1, [wreck(300, 300, 5)]);
    D.AirField.leave();
    assert.equal(scene.children.length, 0);
    assert.equal(fx.impact.toString(), 'impact() {}');
    takeoff();
    assert.deepEqual(D.AirField.count(), { wrecks: 0, marks: 0, craters: 0 });
  });
});
