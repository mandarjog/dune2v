'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'wreckfire', 'hulk', 'scorch']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, tpl;
const hullOf = (o) => o.children[0].levels[0].object;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('quad', 'player');
});

/** Knock out a tank the way view.js does. */
function kill(id) {
  const scene = new THREE.Scene(), obj = tpl.clone(true);
  scene.add(obj);
  obj.rotation.order = 'YXZ';
  obj.position.set(10, 2, 5);
  obj.rotation.set(0.02, 0.7, 0.01);
  D.FPScorch.note(obj);
  D.FPWW1.wreck(obj);
  obj.rotation.z += 0.05; obj.rotation.x -= 0.03;
  obj.position.y -= obj.userData.height * 0.12;
  obj.updateMatrixWorld(true);
  D.FPHulk.make(THREE, obj, () => 2, id);
  const r = { v: { obj, u: { id } }, age: 0, y: obj.position.y, out: 0 };
  const step = (age, dist = 20) => { r.age = age; obj.position.y = r.y; D.FPScorch.step(r, dist); };
  return { obj, r, step, rest: obj.rotation.clone(), geo: hullOf(obj).geometry };
}

describe('a tank dying in the ground view', () => {
  it('heaves, throws its debris and comes to rest exactly in its final pose', () => {
    const { obj, r, step, rest, geo } = kill(3);
    const P = geo.attributes.position.array, p0 = P.slice(), from = obj.broken.from * 3;
    const turret = D.FPWW1.mounts(obj)[0].t, t0 = turret.position.clone();
    step(0);
    assert.ok(Math.abs(obj.position.y - 2) < 1e-6, 'starts where the live tank stood');
    assert.ok(Math.abs(obj.rotation.z - 0.01) < 1e-6);
    step(0.25);
    assert.ok(obj.position.y > 2.1, 'the blast lifts the hull');
    assert.ok(turret.position.y > t0.y + 0.1, 'the turret jumps');
    let moved = 0;
    for (let i = from; i < P.length; i += 3) if (Math.hypot(P[i] - p0[i], P[i + 1] - p0[i + 1], P[i + 2] - p0[i + 2]) > 0.3) moved++;
    assert.ok(moved > 100, 'debris is in flight');
    assert.ok(P.every(Number.isFinite));
    assert.deepEqual(P.slice(0, from), p0.slice(0, from));
    for (let t = 0.3; t < 4; t += 0.1) step(t);
    assert.equal(obj.position.x, 10); assert.equal(obj.position.z, 5); assert.equal(obj.position.y, r.y);
    assert.ok(obj.rotation.equals(rest));
    assert.ok(turret.position.distanceTo(t0) < 1e-9);
    assert.deepEqual(P, p0);
  });

  it('settles at once when retired early, and far wrecks skip the motion', () => {
    const a = kill(4);
    a.step(0.2); a.r.out = 1.5; a.step(0.3);
    assert.equal(a.obj.position.y, a.r.y);
    const b = kill(5);
    b.step(0.2, 200);
    assert.equal(b.obj.position.y, b.r.y);
  });

  it('burns outward over time and cools', () => {
    const { obj, step } = kill(6);
    const U = obj.charred.userData.scorch;
    step(0.1);
    const early = U.scAge.value.y;
    assert.equal(U.scAge.value.z, 1);
    assert.ok(U.camoK.value > 0 && U.scFire.value[0].w > 0);
    step(10);
    assert.ok(U.scAge.value.y > early + 0.4);
    step(40);
    assert.equal(U.scAge.value.y, 1); assert.equal(U.scAge.value.z, 0);
    // The command view's wreck finish is untouched.
    assert.equal(D.FPArmor.material({ burnt: true }).customProgramCacheKey(), 'ww1-armor');
  });
});
