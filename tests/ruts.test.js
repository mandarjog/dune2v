'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['ruts', 'effects']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE, was;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')));
  was = [D.FPAssets, D.FPTerrain];
  const pair = () => ({ diff: new THREE.Texture(), nor: new THREE.Texture() });
  D.FPAssets = { tex: { drock: pair(), dsand: pair() } };
  D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
});
after(() => { [D.FPAssets, D.FPTerrain] = was; });

describe('tank ruts in the tank view', () => {
  const make = (ground = true) => {
    const fx = D.FPEffects.create(THREE, new THREE.Scene()), cam = new THREE.PerspectiveCamera();
    cam.position.set(300, 3, 280);
    if (ground) fx.setView(cam, () => 0, () => 'sand'); else { fx.setView(cam, () => 0); fx.setOverhead(true); }
    const mesh = fx.group.children.find((o) => o.geometry.attributes.across);
    const g = mesh.geometry, P = g.attributes.position.array, M = g.attributes.mark.array, X = g.attributes.rutx.array, C = g.attributes.rcut.array;
    const lay = (x0, z0, x1, z1) => {
      const run = [null, null], len = Math.hypot(x1 - x0, z1 - z0), d = { x: (x1 - x0) / len, z: (z1 - z0) / len };
      for (let s = 0; s < len; s += 1.25) fx.tracks({ x: x0 + d.x * s, z: z0 + d.z * s, d }, { x: x0 + d.x * (s + 1.25), z: z0 + d.z * (s + 1.25), d }, 1.2, 0.6, run);
      fx.endTracks(run);
    };
    const run = (s) => { for (let t = 0; t < s; t += 0.1) fx.update(0.1); };
    const segs = () => Array.from({ length: g.drawRange.count / 6 }, (_, i) => ({ x: (P[i * 12] + P[i * 12 + 3]) / 2, z: (P[i * 12 + 2] + P[i * 12 + 5]) / 2, k: M[i * 16 + 3], half: X[i * 16], trod: X[i * 16 + 1], cut: Math.abs(((P[i * 12] + P[i * 12 + 3]) / 2 - C[i * 16]) * C[i * 16 + 2] + ((P[i * 12 + 2] + P[i * 12 + 5]) / 2 - C[i * 16 + 1]) * C[i * 16 + 3]), has: C[i * 16 + 2] !== 0 || C[i * 16 + 3] !== 0 }));
    return { fx, mesh, lay, run, segs };
  };

  it('bakes a trench with a sunken floor, raised berms and level edges', () => {
    const { W, T, LOW, HIGH, RUT } = D.FPRuts.SIZE, g = D.FPRuts.bake();
    let r; do r = g.next(); while (!r.done);
    const A = r.value[0], col = (u) => Math.round(((u + RUT) / (2 * RUT)) * W);
    const mean = (x, c) => { let s = 0; for (let y = 0; y < T; y++) s += A[(y * W + x) * 4 + c] / 255; return s / T; };
    const h = (u) => LOW + mean(col(u), 2) * (HIGH - LOW);
    assert.ok(h(0) < -0.25);
    assert.ok(h(1.35) > 0.04 && h(-1.35) > 0.04);
    assert.ok(Math.abs(h(-2.58)) < 0.01);
    assert.equal(mean(0, 3), 0);
    assert.equal(mean(W - 1, 3), 0);
  });

  it('shades ruts laid under the tracks and shares ground where they cross', () => {
    const { mesh, lay, run, segs } = make();
    assert.ok(mesh.material.fragmentShader.includes('rOn > 0.5'));
    lay(280, 300, 320, 300); run(0.2);
    const first = segs();
    assert.ok(first.length > 50);
    for (const s of first) { assert.ok(Math.abs(Math.abs(s.z - 300) - 1.2) < 0.01); assert.ok(Math.abs(s.half - 0.3) < 1e-6); assert.equal(s.trod, 0); }
    lay(300, 280, 300, 320); run(2);
    const all = segs(), old = all.slice(0, first.length), now = all.slice(first.length);
    assert.ok(old.some((s) => Math.abs(s.x - 301.2) < 0.5 && s.has && s.cut < 1.7), 'the newer rut presses the older out');
    assert.ok(old.filter((s) => Math.abs(s.x - 290) < 1).every((s) => s.k === 1 && !s.has));
    assert.ok(now.every((s) => !s.has));
    lay(299, 280, 303, 320); run(2);
    assert.ok(Math.min(...segs().slice(0, first.length).map((s) => s.k)) < 0.7, 'a third pass wears the oldest down');
    assert.ok(Math.max(...now.map((s) => s.trod)) > 0.3, 'the newer rut knows the ground was trodden');
  });

  it('is erased for good by quicksand', () => {
    const { fx, lay, run, segs } = make();
    lay(260, 300, 360, 300); run(0.2);
    const live = (a, b) => segs().filter((s) => s.x > a && s.x < b && s.k > 0.1).length;
    const n = live(290, 310), off = live(340, 355);
    assert.ok(n > 20);
    fx.churn([{ x: 300, z: 300, erase: 20 }]);
    run(1); run(5);
    assert.equal(live(290, 310), 0);
    assert.equal(live(340, 355), off);
    lay(285, 300, 315, 300); run(1);
    assert.ok(live(290, 310) >= n * 0.9);
  });

  it('draws the ground mask from the same ruts and drops it when they are cleared', () => {
    const doc = globalThis.document;
    globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }) }) }) };
    const img = { image: { width: 4 } };
    let kit;
    try { kit = D.FPRuts.ground(THREE, { diff: img, nor: img }); } finally { globalThis.document = doc; }
    assert.ok(kit && kit.U.nGrain.value);
    const { fx, mesh, lay, run } = make();
    const scene = fx.group.parent, cam = new THREE.PerspectiveCamera(), B = D.FPRuts.groundU.uRut.value;
    cam.position.set(300, 3, 280); cam.updateMatrixWorld();
    const drawn = [];
    const r = { shadowMap: {}, autoClear: true, getRenderTarget: () => null, getClearAlpha: () => 1, getClearColor() {}, setRenderTarget() {}, setClearColor() {}, clear() {}, render: (m) => drawn.push(m.geometry) };
    lay(280, 300, 320, 300); run(0.2);
    scene.onBeforeRender(r, scene, cam);
    assert.equal(drawn[drawn.length - 1], mesh.geometry);
    assert.equal(B[3], 1);
    const n = drawn.length;
    fx.churn([{ x: 300, z: 300, erase: 20 }]); run(1);
    scene.onBeforeRender(r, scene, cam);
    assert.ok(drawn.length > n, 'erasing ruts redraws the mask');
    const look = fx.overheadLook(cam, 0, 0, true, 300, 50);
    assert.equal(B[3], 0);
    look.done();
    assert.equal(B[3], 1);
    fx.clearTracks();
    assert.equal(B[3], 0);
  });

  it('leaves the command view on the old shading', () => {
    const { mesh, lay, run, segs } = make(false);
    lay(280, 300, 320, 300); run(0.2);
    assert.equal(mesh.material.uniforms.close.value, 0);
    assert.ok(segs().length > 0 && segs().every((s) => s.half === 0));
  });
});
