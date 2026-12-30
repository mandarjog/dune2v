'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['craters', 'burnground', 'effects']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')));
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
});

describe('burnt ground around wrecks in the tank view', () => {
  const make = (surface = () => 'sand') => {
    const fx = D.FPEffects.create(THREE, new THREE.Scene()), cam = new THREE.PerspectiveCamera();
    cam.position.set(300, 3, 280);
    fx.setView(cam, () => 0, surface);
    const sys = D.FPBurnGround.sys;
    const run = (s) => { for (let t = 0; t < s; t += 0.1) fx.update(0.1); };
    const wreck = (x, z, yaw = 0) => {
      const obj = new THREE.Object3D();
      obj.position.set(x, 0, z); obj.rotation.y = yaw; obj.updateMatrixWorld(true);
      obj.broken = { sg: 1, at: [[1.5, 1.2, -1, 0.6]] };
      const r = { v: { obj, info: { len: 7.4, half: 2.2, tread: 1.2, treadW: 0.6 } }, left: 50, out: 0, sink: 0 };
      D.FPBurnGround.wreck(r);
      fx.explode({ x: x + 0.5, y: 0.6, z }, 1.4);
      return r;
    };
    const live = () => sys.marks.filter(Boolean);
    const old = () => fx.group.children.filter((m) => m.userData && m.userData.life > 0).length;
    return { fx, sys, run, wreck, live, old, cam };
  };

  it('fits the hull and its heading in place of the old smudge', () => {
    const { sys, wreck, live, old, run } = make();
    wreck(300, 300, 0.7); run(1);
    assert.equal(old(), 0);
    const [c] = live();
    assert.ok(Math.abs(c.x - 300) < 1e-6 && Math.abs(c.z - 300) < 1e-6);
    assert.ok(Math.abs(c.ax - Math.cos(0.7)) < 1e-6 && Math.abs(c.az + Math.sin(0.7)) < 1e-6);
    assert.ok(c.hy > c.hx * 1.8);
    const data = sys.mesh.material.uniforms.bgData.value.image.data;
    assert.ok(data[16] > c.hx && data[17] === -1 && data[19] > 0, 'fuel spills out under the breach');
    assert.ok(D.FPBurnGround.U.uBurnB.value[3] > 0.99, 'ripples are buried');
    assert.ok(sys.mesh.material.polygonOffset && sys.mesh.visible);
  });

  it('appears under the blast and spreads gradually', () => {
    const { showAt, spreadAt } = D.FPBurnGround;
    assert.equal(showAt(0), 0);
    assert.ok(showAt(0.3) > 0.2 && showAt(0.3) < 0.8);
    assert.equal(showAt(1), 1);
    assert.ok(spreadAt(2) < 0.35 && spreadAt(8) > 0.5 && spreadAt(8) < 0.8 && spreadAt(25) === 1);
    for (let t = 0; t < 25; t += 0.1) assert.ok(spreadAt(t + 0.1) - spreadAt(t) < 0.03);
  });

  it('suits each surface and leaves ripples alone on stone', () => {
    const { wreck, live, run } = make((x) => (x < 320 ? 'spice' : x < 360 ? 'pebbles' : 'bedrock'));
    wreck(300, 300); wreck(340, 300); wreck(380, 300); run(1);
    assert.deepEqual(live().map((c) => c.kind), [1, 2, 3]);
    assert.ok(D.FPBurnGround.U.uBurnB.value[3] > 0 && D.FPBurnGround.U.uBurnB.value[7] === 0);
  });

  it('yields to newer marks and craters', () => {
    const { fx, wreck, live, run } = make();
    wreck(300, 300); run(1); wreck(305, 302); run(1);
    fx.impact({ x: 300, y: 0.6, z: 304 }, 'shell', false, 'ground');
    const [a, b] = live();
    assert.equal(a.over.length, 1); assert.equal(b.over.length, 0);
    assert.equal(a.pits.length, 1);
  });

  it('fades smoothly once the hull has gone, and is capped', () => {
    const { fx, sys, wreck, live, run } = make();
    const r = wreck(300, 300); run(5);
    const [c] = live();
    r.left = 1; r.out = 2;
    let prev = 1;
    for (let i = 0; i < 200; i++) { fx.update(0.1); assert.ok(prev - c.k < 0.03); prev = c.k; }
    assert.equal(sys.count(), 0); assert.equal(sys.mesh.visible, false);
    assert.equal(D.FPBurnGround.U.uBurnB.value[3], 0);
    for (let i = 0; i < 30; i++) { wreck(200 + (i % 6) * 20, 300 + Math.floor(i / 6) * 20); fx.update(0.5); }
    assert.ok(live().length <= D.FPBurnGround.MAX);
    run(5);
    assert.ok(sys.count() <= D.FPBurnGround.KEEP);
  });

  it('is erased by quicksand and cleared with the other effects', () => {
    const { fx, sys, wreck, live, run } = make();
    wreck(300, 300); wreck(380, 300); run(1);
    const [a, b] = live();
    fx.churn([{ x: 300, z: 300, erase: 20 }]);
    fx.update(0.1);
    assert.ok(a.keep > 0 && a.keep < 1, 'fades rather than pops');
    run(1);
    assert.equal(sys.count(), 1); assert.equal(b.keep, 1);
    fx.clear();
    assert.equal(sys.count(), 0); assert.equal(sys.mesh.visible, false);
    assert.equal(D.FPBurnGround.U.uBurnB.value[3], 0);
  });

  it('leaves buildings, the command view and flight to the old marks', () => {
    const { fx, sys, old, cam } = make();
    fx.explode({ x: 300, y: 0.6, z: 300 }, 2.6);
    assert.equal(sys.count(), 0); assert.equal(old(), 1);
    fx.clear();
    fx.setAir(true); fx.explode({ x: 300, y: 0.6, z: 300 }, 1.4); fx.setAir(false);
    assert.equal(sys.count(), 0); assert.equal(old(), 1);
    fx.clear();
    fx.setView(cam, () => 0); fx.setOverhead(true); fx.explode({ x: 300, y: 0.6, z: 300 }, 1.4); fx.setOverhead(false);
    assert.equal(sys.count(), 0); assert.equal(old(), 1);
  });

  it('patches the terrain without losing its anchors, and loads after craters.js', () => {
    const root = path.join(__dirname, '..');
    const src = fs.readFileSync(path.join(root, 'js/fp/terrain.js'), 'utf8');
    const sh = { fragmentShader: src, uniforms: {} };
    assert.ok(D.FPBurnGround.patch(sh));
    assert.ok(sh.fragmentShader.includes('float pit = pitAt(vWPos.xz);') && sh.uniforms.uBurnA);
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const at = (f) => html.indexOf('js/fp/' + f + '.js');
    assert.ok(at('craters') < at('burnground') && at('burnground') < at('effects'));
    const view = fs.readFileSync(path.join(root, 'js/fp/view.js'), 'utf8');
    assert.ok(view.indexOf('D.FPWorm.swallow(game, v, camera)') < view.indexOf('D.FPBurnGround.wreck(r)'), 'swallowed vehicles leave no mark');
  });
});
