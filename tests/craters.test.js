'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['craters', 'effects']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')));
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
});
describe('shell craters in the tank view', () => {
  const make = () => {
    const fx = D.FPEffects.create(THREE, new THREE.Scene()), cam = new THREE.PerspectiveCamera();
    cam.position.set(300, 3, 280);
    fx.setView(cam, () => 0, () => 'sand');
    const mesh = fx.group.getObjectByName('craters');
    const hit = (x, z) => fx.impact({ x, y: 0.6, z }, 'shell', false, 'ground');
    const run = (s) => { for (let t = 0; t < s; t += 0.1) fx.update(0.1); };
    const strength = (n) => mesh.geometry.attributes.turn.array[n * 81 * 4 + 3];
    return { fx, mesh, hit, run, strength };
  };
  it('lets a newer crater dig into the one under it', () => {
    const { mesh, hit, run } = make();
    hit(300, 300); hit(340, 300); run(1);
    const C = mesh.material.uniforms.cuts.value.image.data;
    assert.equal(C[3], 0);
    hit(302, 300); run(1);
    assert.ok(C[3] > 0.99 && Math.abs(Math.hypot(C[0], C[1]) - 0.45) < 0.15);
    assert.equal(C[16 + 3], 0, 'a crater far off is untouched');
    assert.equal(C[32 + 3], 0, 'the newest is whole');
  });
  it('fills in under quicksand and expires', () => {
    const { fx, mesh, hit, run, strength } = make();
    hit(300, 300); hit(360, 300); run(1);
    fx.churn([{ x: 300, z: 300, erase: 20 }]);
    fx.update(0.1);
    assert.ok(strength(0) > 0 && strength(0) < 1, 'fades rather than pops');
    run(1);
    assert.equal(strength(0), 0);
    assert.equal(strength(1), 1);
    for (let i = 0; i < 130; i++) fx.update(1);
    assert.equal(mesh.visible, false);
    assert.equal(D.FPTerrain.pits.uPits.value[3], 0);
  });
});
