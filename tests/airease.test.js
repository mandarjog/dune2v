'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['airsteady', 'airease']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, scene, camera, units, K, wall, airWall, g0, g1, renderer, view, compiles;

const box = (w, h, l) => new THREE.BoxGeometry(w, h, l).translate(0, h / 2, 0).toNonIndexed();
function batch(geo, mat) {
  const mesh = new THREE.InstancedMesh(geo, mat, 4);
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.castShadow = mesh.receiveShadow = true;
  units.add(mesh);
  return { mesh, n: 0, add() {} };
}
const shader = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader });
const tick = () => new Promise((r) => setTimeout(r, 0));

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPArmor = { material: () => new THREE.MeshStandardMaterial(), send() {} };
  units = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial();
  paint.userData.sideBand = new THREE.Vector4();
  paint.customProgramCacheKey = () => 'paint';
  const part = (p, geo) => ({ path: p, geo, batch: batch(geo, paint) });
  const tree = new THREE.Group(), t = new THREE.Group();
  tree.add(t);
  K = { info: { len: 7, height: 3, half: 1.8 }, tree, parts: [part([], box(3.6, 2.5, 7)), part([0], box(1.8, 1, 1.8))] };
  K.near = { parts: [part([], box(3.6, 2.5, 7)), part([0], box(1.8, 1, 1.8))] };
  wall = new THREE.MeshStandardMaterial();
  wall.userData.bldg = true;
  wall.customProgramCacheKey = () => 'wall';
  airWall = new THREE.MeshStandardMaterial();
  airWall.userData.bldg = true;
  airWall.customProgramCacheKey = () => 'wall-air';
  airWall.onBeforeCompile = (sh) => { sh.uniforms.shared = { value: 7 }; };
  g0 = box(8, 5, 8); g1 = box(8, 6, 8);
  D.AirRoofs = { skin: (th, m) => (m === wall ? airWall : m) };
  compiles = 0;
  renderer = { getRenderTarget: () => null, setRenderTarget() {}, properties: { get: () => ({}) }, compileAsync() { compiles++; return Promise.resolve(); } };
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
  view = { scene, camera, renderer, composer: { readBuffer: {} } };
  const b = building(1);
  for (const c of D.AirEase.ahead(THREE, { buildings: [b.b] }, new Map([[1, b.v]]), view)) while (!c());
  await tick();
});
afterEach(() => { D.AirEase.off = false; D.AirEase.broken = false; D.AirEase.fault = null; D.AirEase.leave(); D.AirSteady.leave(); });

function takeoff() {
  scene = new THREE.Scene();
  D.AirSteady.enter(THREE, { scene, camera, units });
  D.AirEase.enter(THREE, { scene });
}
function tank() {
  const obj = K.tree.clone();
  obj.crowd = { K, s: 1.1, wear: new THREE.Color(0.2, 0.5, 0.8) };
  return obj;
}
function hulls(list, near) {
  let swaps = 0;
  list.forEach((o, i) => {
    const was = o.crowd.lod ? o.crowd.lod.k : null;
    const fade = D.AirSteady.hull(o.crowd, near(i) ? K.near : null, null, 1 / 60);
    if (fade) for (const b of fade) b.add(o.matrixWorld, o.crowd.wear);
    if (was !== null && Math.abs(o.crowd.lod.k - was) > 0.5) swaps++;
  });
  D.AirSteady.update(1 / 60);
  return swaps;
}
function exchange() {
  const list = Array.from({ length: 16 }, tank);
  hulls(list, (i) => i < 8);
  let swaps = 0;
  for (let f = 0; f < 40; f++) swaps += hulls(list, (i) => i >= 8);
  list.forEach((o, i) => assert.equal(o.crowd.lod.k, i >= 8 ? 0 : 1));
  return swaps;
}
function building(id, mat = wall) {
  const obj = new THREE.Group(), o = new THREE.Mesh(g0, mat);
  o.castShadow = o.receiveShadow = true; o.worn = { id };
  obj.add(o); scene.add(obj);
  return { b: { id, type: 'windtrap', buildProgress: 1 }, v: { obj }, o };
}
function dress(B) {
  const { obj } = B.v, S = { on: true, home: obj.parent, list: [{ o: B.o, g0, g1, m0: B.o.material, m1: airWall }] };
  S.hook = () => { S.on = obj.parent === S.home; B.o.geometry = S.on ? g1 : g0; B.o.material = S.on ? airWall : wall; };
  obj.addEventListener('added', S.hook);
  B.v.airRoof = S;
  B.o.geometry = g1; B.o.material = airWall;
}
function frame(B, now) {
  D.AirEase.begin();
  D.AirEase.update(1 / 60);
  D.AirEase.before(B.b, B.v);
  if (now) dress(B);
  D.AirEase.after(B.b, B.v);
}
const group = () => scene.getObjectByName('air-ease');
const halves = () => { const out = []; group().traverse((o) => { if (o.isMesh) out.push(o); }); return out; };

describe('eased flight view', () => {
  it('is loaded and hooked into flight only', () => {
    assert.match(read('index.html'), /airahead\.js"><\/script>\s*<script src="js\/fp\/airease\.js">/);
    const fly = read('js/fp/flyover.js');
    for (const h of ['enter', 'begin', 'before', 'after', 'update', 'drop', 'leave']) assert.ok(fly.includes('D.AirEase.' + h + '('), h);
    assert.ok(read('js/fp/airahead.js').includes('D.AirEase.ahead('));
    assert.ok(!read('js/fp/command.js').includes('AirEase') && !read('js/fp/view.js').includes('AirEase'));
  });

  it('dissolves all sixteen hulls when eight change places', () => {
    takeoff();
    assert.equal(exchange(), 0);
    D.AirEase.off = true;
    assert.equal(exchange(), 8);
  });

  it('dissolves a late building look and leaves the building as it was', () => {
    takeoff();
    const B = building(2), c0 = compiles;
    frame(B, false);
    frame(B, true);
    assert.ok(D.AirEase.busy(B.v));
    assert.equal(B.o.visible, false, 'hidden in the frame it is dressed');
    assert.ok(B.v.airEase.k > 0 && B.v.airEase.k < 0.05);
    const H = halves();
    assert.equal(H.length, 2);
    assert.deepEqual(H.map((h) => h.geometry).sort((a, b) => a.id - b.id), [g0, g1]);
    assert.equal(H.filter((h) => h.castShadow).length, 1);
    const sh = shader();
    H.find((h) => h.geometry === g1).material.onBeforeCompile(sh);
    assert.equal(sh.uniforms.shared.value, 7);
    assert.ok(sh.fragmentShader.includes('uEase.y'));
    let n = 1, last = B.v.airEase.k;
    while (D.AirEase.busy(B.v) && n < 60) {
      frame(B, false); n++;
      if (B.v.airEase) { assert.ok(B.v.airEase.k - last < 0.05); last = B.v.airEase.k; }
    }
    assert.ok(Math.abs(n / 60 - D.AirEase.FADE) < 0.05, String(n));
    assert.equal(halves().length, 0);
    assert.equal(B.o.visible, true);
    assert.equal(B.o.geometry, g1);
    assert.equal(B.o.material, airWall);
    assert.equal(compiles, c0, 'nothing linked in flight');
  });

  it('leaves a building first seen dressed alone', () => {
    takeoff();
    const B = building(3);
    frame(B, true);
    assert.ok(!D.AirEase.busy(B.v));
  });

  it('gives the inset the shared building and lets go on landing', () => {
    takeoff();
    const B = building(4), inset = new THREE.Scene();
    frame(B, false); frame(B, true);
    inset.add(B.v.obj);
    assert.equal(B.o.visible, true);
    assert.equal(B.o.material, wall);
    assert.ok(!inset.getObjectByName('air-ease'));
    scene.add(B.v.obj);
    assert.equal(B.o.visible, false);
    D.AirEase.leave();
    assert.equal(B.o.visible, true);
    assert.ok(!group() && !D.AirEase.busy(B.v));
  });

  it('swaps outright when off, not linked or failed', () => {
    takeoff();
    D.AirEase.off = true;
    const A = building(5);
    frame(A, false); frame(A, true);
    assert.ok(!D.AirEase.busy(A.v) && A.o.visible);
    D.AirEase.off = false;
    const cold = new THREE.MeshStandardMaterial();
    cold.customProgramCacheKey = () => 'cold';
    const B = building(6, cold), c0 = compiles;
    frame(B, false); frame(B, true);
    assert.ok(!D.AirEase.busy(B.v) && B.o.visible);
    assert.equal(compiles, c0);
    const C = building(7);
    frame(C, false); frame(C, true);
    assert.ok(D.AirEase.busy(C.v));
    const warn = console.warn; console.warn = () => {};
    D.AirEase.fault = 'update';
    try { frame(C, false); } finally { console.warn = warn; }
    assert.ok(D.AirEase.broken && !D.AirEase.busy(C.v) && C.o.visible);
    assert.equal(exchange(), 8);
    assert.equal(D.AirSteady.off, false);
  });

  it('draws nothing from Math.random', () => {
    const r = Math.random;
    let n = 0;
    takeoff();
    const B = building(8);
    const cold = new THREE.MeshStandardMaterial();
    cold.customProgramCacheKey = () => 'cold2';
    const K2 = building(9, cold), c0 = compiles;
    Math.random = () => { n++; return r(); };
    try {
      D.AirEase.leave();
      for (const c of D.AirEase.ahead(THREE, { buildings: [K2.b] }, new Map([[9, K2.v]]), view)) while (!c());
      assert.ok(compiles > c0);
      D.AirEase.enter(THREE, { scene });
      frame(B, false); frame(B, true);
      for (let i = 0; i < 40; i++) frame(B, false);
      D.AirEase.leave();
    } finally { Math.random = r; }
    assert.equal(n, 0);
  });
});
