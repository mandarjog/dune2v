'use strict';
// Detail lent to what the gun sight of the tank view looks at.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['ruts', 'effects', 'shadows', 'sight']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

const ground = { heightAt: () => 0 };
let id = 0;
function rig() {
  const camera = new THREE.PerspectiveCamera(70, 1.6, 0.15, 4000);
  camera.position.set(0, 4.5, 0); camera.lookAt(0, 0, -100); camera.updateMatrixWorld();
  const units = new Map(), buildings = new Map(), remains = [];
  const begin = (zoom, dt = 1 / 60) => {
    camera.fov = (Math.atan(Math.tan((35 * Math.PI) / 180) / zoom) * 360) / Math.PI; camera.updateProjectionMatrix();
    D.FPSight.begin(THREE, camera, units, buildings, remains, ground, zoom, dt, null);
  };
  const settle = (zoom, n = 90) => { for (let i = 0; i < n; i++) { begin(zoom); D.FPSight.end(); } begin(zoom); return D.FPSight.now(); };
  const squad = (x, z) => {
    const obj = new THREE.Group(); obj.position.set(x, 0, z);
    const soldiers = [0, 1].map(() => { const holder = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry()), shade = new THREE.Mesh(); shade.name = 'soldierShade'; shade.visible = false; holder.add(body, shade); obj.add(holder); return { holder, body, shade }; });
    soldiers[0].farLife = true; soldiers[0].at = { x, near: false };
    const ring = new THREE.Mesh(); obj.add(ring);
    const v = { obj, ring, shadow: false, info: { infantry: true }, parts: { soldiers } };
    units.set(++id, v); return v;
  };
  const house = (x, z) => {
    const obj = new THREE.Group(); obj.position.set(x, 0, z);
    const near = new THREE.BoxGeometry(), far = new THREE.BoxGeometry(); near.userData.far = far;
    const o = new THREE.Mesh(far); obj.add(o);
    const v = { obj, info: { height: 10 }, parts: {}, dress: { on: true, far: true, lod: 90, swap: [[o, far, near]] }, o, near, far };
    buildings.set(++id, v); return v;
  };
  return { camera, units, buildings, remains, begin, settle, squad, house };
}
afterEach(() => { D.FPSight.end(); D.FPSight.off = true; D.FPSight.begin(); D.FPSight.off = false; });

describe('detail through the gun sight', () => {
  it('does nothing without zoom', () => {
    const r = rig(), s = r.squad(0, -100), h = r.house(5, -150);
    assert.equal(r.settle(1), null);
    assert.equal(s.parts.soldiers[0].body.castShadow, false);
    assert.equal(h.o.geometry, h.far);
  });

  it('eases in and out', () => {
    const r = rig();
    r.begin(3); const k1 = D.FPSight.now().k; D.FPSight.end();
    assert.ok(k1 > 0 && k1 < 0.2, 'first frame ' + k1);
    assert.equal(r.settle(3).k, 1);
    r.begin(1); assert.ok(D.FPSight.now() && D.FPSight.now().k > 0.8); D.FPSight.end();
    assert.equal(r.settle(1), null);
  });

  it('lends shadows to men in view for one frame only', () => {
    const r = rig(), s = r.squad(2, -100), out = r.squad(80, -60), back = r.squad(0, 90);
    const L = r.settle(3);
    assert.ok(Math.abs(L.focus - 100) < 3, 'focus ' + L.focus);
    for (const m of s.parts.soldiers) { assert.equal(m.body.castShadow, true); assert.equal(m.shade.visible, true); assert.equal(m.shade.castShadow, false); }
    assert.equal(s.ring.castShadow, false);
    assert.equal(s.shadow, false);
    assert.equal(out.parts.soldiers[0].body.castShadow, false);
    assert.equal(back.parts.soldiers[0].body.castShadow, false);
    D.FPSight.end();
    for (const m of s.parts.soldiers) { assert.equal(m.body.castShadow, false); assert.equal(m.shade.visible, false); assert.equal(m.holder.visible, true); }
  });

  it('keeps to its budgets in a crowd', () => {
    const r = rig(), S = [], B = [];
    for (let i = 0; i < 60; i++) S.push(r.squad((i % 10) - 5, -70 - i));
    for (let i = 0; i < 30; i++) B.push(r.house((i % 6) * 3 - 8, -110 - i * 3));
    r.settle(3);
    assert.equal(S.filter((s) => s.parts.soldiers[0].body.castShadow).length, D.FPSight.MEN);
    assert.equal(B.filter((b) => b.o.geometry === b.near).length, D.FPSight.FITTED);
    D.FPSight.end();
    assert.ok(B.every((b) => b.o.geometry === b.far));
  });

  it('leaves geometry another system has replaced alone', () => {
    const r = rig(), h = r.house(0, -150), other = new THREE.BoxGeometry();
    h.o.geometry = other;
    r.settle(3); assert.equal(h.o.geometry, other);
    D.FPSight.end(); assert.equal(h.o.geometry, other);
  });

  it('moves both shadow maps out to the subject on their own texel grids', () => {
    const r = rig(), scene = new THREE.Scene(), sun = new THREE.DirectionalLight();
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = sc.bottom = -80; sc.right = sc.top = 80; sc.near = 10; sc.far = 500; sc.updateProjectionMatrix();
    scene.add(sun, sun.target);
    const near = D.FPShadows.create(THREE, scene, r.camera, sun);
    const dir = new THREE.Vector3(0.8, 0.4, 0.3).normalize();
    let seen;
    const composer = { renderer: { shadowMap: { render() {} } }, render: () => {
      sun.shadow.updateMatrices(sun); near.light.shadow.updateMatrices(near.light);
      const p = new THREE.Vector3(1, 0, -120);
      seen = { w: p.clone().applyMatrix4(sun.shadow.matrix), n: p.clone().applyMatrix4(near.light.shadow.matrix), code: near.light.shadow.radius };
    } };
    const draw = () => {
      sun.target.position.set(r.camera.position.x, 0, r.camera.position.z); sun.position.copy(sun.target.position).addScaledVector(dir, 250);
      const was = sun.position.clone();
      near.render(composer, 0.016, ground);
      assert.ok(sun.position.equals(was));
      return seen;
    };
    const inside = (q) => q.x > 0.1 && q.x < 0.9 && q.y > 0.1 && q.y < 0.9;
    r.squad(0, -120);
    r.settle(1); let s = draw(); D.FPSight.end();
    assert.ok(!inside(s.n) && s.code < 1);
    r.settle(3); s = draw(); D.FPSight.end();
    assert.ok(inside(s.w) && inside(s.n));
    assert.equal(Math.floor(s.code), 64);
    const fr = (v) => (v * 2048) % 1, first = [fr(s.w.x), fr(s.w.y), fr(s.n.x), fr(s.n.y)];
    for (let i = 1; i < 8; i++) {
      r.camera.position.x = i * 0.137; r.camera.updateMatrixWorld();
      r.begin(3); s = draw(); D.FPSight.end();
      [fr(s.w.x), fr(s.w.y), fr(s.n.x), fr(s.n.y)].forEach((v, j) => { const e = Math.abs(v - first[j]); assert.ok(Math.min(e, 1 - e) < 2e-3, 'slip ' + e); });
    }
  });

  it('gives hulls in view their shade and lets those behind wait', () => {
    const r = rig(); r.settle(3);
    assert.ok(D.FPSight.hull(0, -120, 120, 100) < 85);
    assert.ok(D.FPSight.hull(0, -175, 175, 100) >= 100);
    assert.ok(D.FPSight.hull(0, 70, 70, 100) > 70);
  });

  it('carries the rut mask out with the sight and brings it back', () => {
    const was = [D.FPAssets, D.FPTerrain, globalThis.document];
    const pair = () => ({ diff: new THREE.Texture(), nor: new THREE.Texture() });
    D.FPAssets = { tex: { drock: pair(), dsand: pair() } };
    D.FPTerrain = { noise: () => 0.5, pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
    globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }) }) }) };
    try {
      const img = { image: { width: 4 } };
      assert.ok(D.FPRuts.ground(THREE, { diff: img, nor: img }));
      globalThis.document = was[2];
      const scene = new THREE.Scene(), fx = D.FPEffects.create(THREE, scene), r = rig(), B = D.FPRuts.groundU.uRut.value;
      fx.setView(r.camera, () => 0, () => 'sand');
      const run = [null, null], d = { x: 0, z: -1 };
      for (let i = 0; i < 20; i++) fx.tracks({ x: 0, z: -100 - i * 1.25, d }, { x: 0, z: -101.25 - i * 1.25, d }, 1.2, 0.6, run);
      fx.endTracks(run); fx.update(0.2);
      const gl = { shadowMap: {}, autoClear: true, getRenderTarget: () => null, getClearAlpha: () => 1, getClearColor() {}, setRenderTarget() {}, setClearColor() {}, clear() {}, render() {} };
      const covers = (z) => { const q = (z - B[1]) * B[2]; return q > 0.1 && q < 0.9; };
      scene.onBeforeRender(gl, scene, r.camera);
      assert.equal(B[3], 1); assert.ok(!covers(-110));
      r.settle(3); scene.onBeforeRender(gl, scene, r.camera); D.FPSight.end();
      assert.ok(covers(-110));
      r.settle(1); scene.onBeforeRender(gl, scene, r.camera);
      assert.equal(B[3], 1); assert.ok(!covers(-110));
    } finally { [D.FPAssets, D.FPTerrain, globalThis.document] = was; }
  });

  it('is wired into the ground view only', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(read('index.html'), /detail\.js"><\/script>\s*<script src="js\/fp\/sight\.js">/);
    const src = read('js/fp/view.js'), a = src.indexOf('if (cmd || st.flight) composer.render(dt);');
    assert.equal(src.split('D.FPSight.begin').length, 2);
    assert.ok(a > 0 && src.indexOf('D.FPSight.begin') > a && src.indexOf('D.FPSight.end') > src.indexOf('nearShadows.render'));
  });
});
