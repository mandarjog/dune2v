'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['plume', 'airhurt', 'airrock', 'airworks', 'airsteady']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, scene, camera, units, K, paint, wall;

const box = (w, h, l) => new THREE.BoxGeometry(w, h, l).translate(0, h / 2, 0).toNonIndexed();
function batch(geo, mat) {
  const mesh = new THREE.InstancedMesh(geo, mat, 4);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.castShadow = mesh.receiveShadow = true;
  units.add(mesh);
  return { mesh, n: 0, add() {} };
}
const shader = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader });

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: { ww1strike: { arm: new THREE.Texture() } } };
  D.FPArmor = { material: () => new THREE.MeshStandardMaterial(), send() {} };
  units = new THREE.Group();
  paint = new THREE.MeshStandardMaterial();
  paint.userData.sideBand = new THREE.Vector4();
  const shared = { value: 7 };
  paint.onBeforeCompile = (sh) => { sh.uniforms.paint = shared; };
  paint.customProgramCacheKey = () => 'paint';
  const part = (p, geo) => ({ path: p, geo, batch: batch(geo, paint) });
  const tree = new THREE.Group(), t = new THREE.Group();
  t.position.set(0, 2.5, -1.5); tree.add(t);
  K = { info: { len: 7, height: 3, half: 1.8 }, tree, parts: [part([], box(3.6, 2.5, 7)), part([0], box(1.8, 1, 1.8))] };
  K.near = { parts: [part([], box(3.6, 2.5, 7)), part([0], box(1.8, 1, 1.8))] };
  wall = new THREE.MeshStandardMaterial();
  wall.customProgramCacheKey = () => 'wall';
  wall.bound = [];
  wall.onBeforeRender = function (r, s, c, g, o) { wall.bound.push(o.worn); };
  D.AirWorks.probe = () => [new THREE.Mesh(box(1, 1, 1), wall)];
});
afterEach(() => { D.AirSteady.off = false; D.AirSteady.leave(); D.AirHurt.leave(); });

function takeoff(more) {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000); camera.position.set(300, 30, 270);
  D.AirHurt.enter(THREE, { scene, camera, fx: {} });
  D.AirSteady.enter(THREE, Object.assign({ scene, camera, units }, more));
}
function tank(id = 1, health = 1) {
  const obj = K.tree.clone();
  obj.position.set(300, 0, 320); obj.updateMatrixWorld(true);
  obj.crowd = { K, s: 1.1, wear: new THREE.Color(0.2, 0.5, 0.8) };
  return { obj, u: { id, hp: health * 100, hpMax: 100 }, info: { len: 7, height: 3 } };
}
function frame(list, near, dt = 1 / 60) {
  let n = 0;
  for (const v of list) {
    const C = v.obj.crowd, N = near ? K.near : null;
    const hurt = D.AirHurt.take(v, v.obj, C, N, dt);
    const fade = D.AirSteady.hull(C, N, hurt, dt);
    if (fade) n++;
    const B = fade || hurt;
    if (B) for (const b of B) b.add(v.obj.matrixWorld, C.wear);
  }
  D.AirHurt.update(dt); D.AirSteady.update(dt);
  return n;
}
const drawn = () => scene.getObjectByName('air-steady').children.filter((o) => o.visible);

describe('steady flight view', () => {
  it('is loaded and hooked into flight only', () => {
    assert.match(read('index.html'), /airworks\.js"><\/script>\s*(<script src="js\/fp\/airfacade\.js"><\/script>\s*)?<script src="js\/fp\/airsteady\.js">/);
    const fly = read('js/fp/flyover.js');
    for (const h of ['enter', 'update', 'leave']) assert.ok(fly.includes('D.AirSteady.' + h + '('), h);
    assert.ok(read('js/fp/cmdunits.js').includes('air && !C.wreck && !v.aloft && D.AirSteady'));
    assert.ok(!read('js/fp/command.js').includes('AirSteady') && !read('js/fp/view.js').includes('AirSteady'));
  });

  it('dissolves one tank model into the other over a moment', () => {
    takeoff();
    const v = tank();
    assert.equal(frame([v], false), 0);
    let n = 0, last = 1, most = 0;
    while (frame([v], true) && n < 100) {
      n++;
      const k = v.obj.crowd.lod.k;
      most = Math.max(most, last - k); last = k;
      const M = drawn();
      assert.equal(M.length, 4);
      assert.equal(M.filter((m) => m.castShadow).length, 2, 'one shadow');
      for (const m of M) {
        assert.ok(Math.abs(m.geometry.attributes.aLod.getX(0) - k) < 1e-6);
        assert.ok(Math.abs(m.instanceColor.getZ(0) - 0.8) < 1e-6, 'keeps its weathering');
        assert.equal(m.material.userData, paint.userData);
      }
    }
    assert.ok(Math.abs(n / 60 - D.AirSteady.FADE) < 0.05, String(n));
    assert.ok(most < 0.05);
    assert.equal(drawn().length, 0);
    const sh = shader();
    scene.getObjectByName('air-steady').children[0].material.onBeforeCompile(sh);
    assert.equal(sh.uniforms.paint.value, 7, 'shares the paint');
    assert.ok(sh.fragmentShader.includes('discard'));
  });

  it('takes its model at once when newly seen, out of budget or not yet warm', () => {
    takeoff();
    const v = tank();
    assert.equal(frame([v], true), 0);
    for (let i = 0; i < 10; i++) frame([], true);
    assert.equal(frame([v], false), 0);
    const many = Array.from({ length: D.AirSteady.FADING + 3 }, (_, i) => tank(i + 2));
    frame(many, false);
    assert.equal(frame(many, true), D.AirSteady.FADING);
    D.AirSteady.off = true;
    assert.equal(frame(many, true), 0);
  });

  it('carries battle damage through the hand-over', () => {
    takeoff();
    const v = tank(5, 0.5);
    for (let i = 0; i < 5; i++) frame([v], false);
    const src = scene.getObjectByName('air-hurt').children.find((o) => o.visible && o.geometry.attributes.position.count > 3);
    const was = Array.from(src.geometry.attributes.aHurt.array.slice(0, 3));
    assert.equal(frame([v], true), 1);
    const M = drawn();
    assert.equal(M.length, 4);
    for (const m of M) assert.deepEqual(Array.from(m.geometry.attributes.aHurt.array.slice(0, 3)).map((x, i) => (i ? x : Math.floor(x / 2))), was.map((x, i) => (i ? x : Math.floor(x / 2))));
    assert.ok(!scene.getObjectByName('air-hurt').children.some((o) => o.visible && o.geometry.attributes.position.count > 3), 'drawn once');
  });

  it('carries the data of a wreck to both models', () => {
    takeoff();
    const mk = () => {
      const g = box(2, 2, 4), A = new THREE.InstancedBufferAttribute(new Float32Array(16), 4);
      g.setAttribute('aW', A);
      const m = new THREE.InstancedMesh(g, paint, 4);
      return { m, n: 0, A: [A], add() { return this.n++; }, set() {} };
    };
    const a = [mk()], b = [mk()], C = {};
    D.AirSteady.take(C, false, 0.02, () => a, () => b); D.AirSteady.update(0.02);
    const P = D.AirSteady.take(C, true, 0.02, () => a, () => b);
    P[0].set(P[0].add(new THREE.Matrix4()), 0, 1, 2, 3, 4);
    D.AirSteady.update(0.02);
    assert.equal(drawn().length, 2);
    for (const m of drawn()) assert.equal(m.geometry.attributes.aW.getW(0), 4);
  });

  function works() {
    const g = box(4, 4, 4), far = new THREE.BufferGeometry();
    far.setDrawRange(0, 24); g.userData.far = far;
    const obj = new THREE.Group(), o = new THREE.Mesh(g, wall);
    o.worn = { s: 1 }; o.castShadow = true; obj.add(o); scene.add(obj);
    const S = { on: true, works: true, home: scene, list: [{ o, g1: g, m1: wall }] };
    const v = { obj, airRoof: S }, views = new Map([[1, v]]);
    const at = (d, dt = 1 / 60) => { camera.position.set(0, 0, d); D.AirWorks.update(views, camera, dt); D.AirSteady.update(dt); };
    return { g, far, o, S, at };
  }

  it('dissolves the fittings of a structure with its damage bound', () => {
    takeoff();
    const { g, far, o, S, at } = works();
    at(200);
    assert.equal(o.geometry, far, 'first sight is immediate');
    at(90);
    assert.equal(o.geometry, far);
    const [m] = drawn();
    assert.deepEqual([m.geometry.drawRange.start, m.geometry.drawRange.count], [24, 12]);
    m.onBeforeRender(); m.material.onBeforeRender(null, scene, camera, m.geometry, m);
    assert.equal(wall.bound.pop(), o.worn);
    let n = 1;
    while (S.fit && n < 100) { at(90); n++; }
    assert.ok(n > 15 && n < 30);
    assert.equal(o.geometry, g);
    assert.equal(drawn().length, 0);
    at(200);
    assert.ok(S.fit);
    D.AirSteady.leave();
    assert.equal(o.geometry, far);
    assert.ok(!S.fit && !scene.getObjectByName('air-steady'));
  });

  it('keeps per-vertex rock values in range under multisampling', () => {
    const sh = { vertexShader: 'varying vec4 vSt;\n#include <begin_vertex>\nvSt = st;', fragmentShader: 'varying vec4 vSt;\nvec3 q = vW;\ngR = 0.95; gE = vec3(0.0);\nreflectedLight.directDiffuse *= mix(0.25, 1.0, gSh);' };
    assert.ok(D.AirRock.util.splice(sh));
    const f = sh.fragmentShader;
    assert.ok(f.includes('clamp(vSt.yz, 0.0, 1.0)') && f.includes('clamp(vRk.y, 0.0, 1.0)'));
    assert.ok(!/0\.5 \* vSt\.y|up \* vSt\.z/.test(f));
    const src = read('js/fp/airrock.js');
    assert.ok(src.includes('clamp(vK.x, 0.0, 1.0)') && src.includes('clamp(vQ.w, 0.0, 1.0)') && src.includes('k = clamp(k, 0.0, 0.62);'));
  });
});
