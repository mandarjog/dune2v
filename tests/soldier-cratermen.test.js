'use strict';
// Men walk into, kneel in and lie in the shell craters that js/fp/craterride.js opens.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['soldiers', 'farfolk', 'stood', 'lain', 'craters', 'blastmark', 'burnground', 'craterride', 'cratermen']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const R = D.FPCraterRide, M = D.FPCraterMen, F = D.FPFarFolk, DT = 1 / 60;
const flat = () => 0, land = { heightAt: flat }, game = {};
let THREE, geo, mat, C, group, shared, units, remains, cam, hulls, scene, seed = 5, calls = 0;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
function man(x, z) {
    const holder = new THREE.Group(), model = new THREE.Group();
    holder.position.set(x, 0, z); model.rotation.y = Math.PI; holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, 0.88, 0.04), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, -0.01);
    const head = bone('Head', bone('Neck', chest, 0, 0.26, -0.01), 0, 0.09, 0.02);
    const helm = new THREE.Object3D(); helm.name = 'helmet'; head.add(helm);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.205 * k, 0.205, -0.03), 0.08 * k, -0.245, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      const leg = bone(side + 'UpperLeg', hips, 0.095 * k, -0.04, 0), shin = bone(side + 'LowerLeg', leg, 0.025 * k, -0.4, -0.01);
      const f = bone(side + 'Foot', shin, 0.015 * k, -0.38, -0.05);
      leg.rotation.x = -0.25; shin.rotation.x = 0.5; f.rotation.x = -0.25;
    }
    const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
    const shade = new THREE.Mesh(geo, mat); shade.name = 'soldierShade'; shade.position.set(0, 0.04, -0.06); shade.rotation.order = 'YXZ'; holder.add(shade);
    return { holder, model, rifle, shade, cur: 'stand', still: 0, actions: { 'rifle-run': act(), 'rifle-walk': act(), stand: act(), aim: act() } };
  }



before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPTerrain = { noise: () => 0.5, pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
  Math.random = () => { calls++; seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const u = (v) => ({ value: v });
  shared = { overhead: u(0), shade0: u(null), shade1: u(null), shadeM0: u(new THREE.Matrix4()), shadeM1: u(new THREE.Matrix4()), shadeK: u(new THREE.Vector4()), sunK: u(1), fogDen: u(0), sunDir: u(new THREE.Vector3(0, 1, 0)) };
  geo = new THREE.PlaneGeometry(1.2, 1.45).rotateX(-Math.PI / 2); mat = new THREE.MeshBasicMaterial({ transparent: true });
  cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 500);
  cam.position.set(0, 3, 10); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
});
const bone = (s, n) => s.model.getObjectByName(n);
const at = (s, n) => bone(s, n).getWorldPosition(new THREE.Vector3());
const sole = (s, side) => bone(s, side + 'Foot').localToWorld(new THREE.Vector3(0, -0.1, 0.06));
const dump = (s) => { const o = []; s.holder.updateMatrixWorld(true); s.holder.traverse((q) => o.push(...q.matrix.elements)); return o; };
function frame(on = true) {
  M.undo();
  C.update(DT, cam.position);
  R.frame(on, game, DT, land, cam.position, remains);
  for (const h of hulls) { h.v.obj.rotation.y = D.FPFrame.yaw(0); D.FPRide.seatHull(h.v, DT, h.x, h.z, flat, 0); R.hull(h.v, DT, h.x, h.z); }
  M.seek(THREE, units, remains, cam, 1, land);
  R.end(remains, DT);
  M.pose(DT);
}
const frames = (n, on) => { for (let i = 0; i < n; i++) frame(on); };
function setup() {
  M.off = false; M._.reset();
  R.frame(false); R.off = R.broken = false;
  seed = 5;
  scene = new THREE.Scene(); group = new THREE.Group(); scene.add(group);
  units = new Map(); remains = []; hulls = [];
  C = D.FPCraters.create(THREE, group, shared, () => () => 'bedrock');
  R.attach(C, group, THREE);
  R.prepare();
  frames(50);
}
function squad(x, z) {
  const root = new THREE.Group(), s = man(0, 0), muzzle = new THREE.Object3D();
  root.position.set(x, 0, z); root.add(s.holder, muzzle); muzzle.position.set(0, 1.4, -1);
  scene.add(root);
  root.updateMatrixWorld(true);
  const v = { obj: root, parts: { soldiers: [s], muzzle } };
  units.set(units.size + 1, v);
  return { s, v, root };
}
const dig = (x = 0, z = 0) => { C.add(x, 0 + z, 5, 0, flat, 3); frames(40); };
const lie = (s) => { const h = bone(s, 'Hips'); h.position.y = 0.15; h.rotation.x = 1.5; s.holder.updateMatrixWorld(true); };
const veh = (x, z) => { const obj = new THREE.Object3D(); obj.rotation.order = 'YXZ'; return { x, z, v: { u: { type: 'trike' }, info: { len: 4.2, grip: [-1.32, 1.86], tread: 0.85 }, obj, hull: 0, tilt: 0, roll: 0, parts: {} } }; };

describe('men in shell craters', () => {
  beforeEach(setup);

  it('loads after the crater ride and keeps its hooks', () => {
    const html = read('index.html');
    assert.ok(html.indexOf('js/fp/craterride.js') < html.indexOf('js/fp/cratermen.js'));
    assert.ok(html.indexOf('js/fp/cratermen.js') < html.indexOf('js/fp/view.js'));
    const view = read('js/fp/view.js');
    assert.ok(view.indexOf('D.FPCraterMen.seek(') < view.indexOf('D.FPCraterRide.end('));
    assert.ok(view.indexOf('D.FPCraterMen.pose(') > view.indexOf('updateRemains(dt);'));
    assert.ok(view.indexOf('D.FPCraterMen.undo()') < view.indexOf('D.FPCraterRide.frame('));
    assert.doesNotMatch(read('js/fp/cratermen.js'), /Math\.random|onBeforeCompile|ShaderMaterial|new T\.Mesh/);
  });

  it('plants both feet on the bowl without sliding them and gives the pose back', () => {
    const { s, v } = squad(0.8, 0);
    const was = dump(s), a = sole(s, 'Left'), b = sole(s, 'Right'), l = at(s, 'LeftFoot'), r = at(s, 'RightFoot');
    const grip = at(s, 'LeftHand').sub(at(s, 'RightHand')).length(), mz = v.parts.muzzle.position.y;
    dig();
    assert.equal(R.G.uCrN.value, 1);
    assert.ok(R.at(0.8, 0) < -0.1);
    for (const [side, p, q] of [['Left', a, l], ['Right', b, r]]) {
      const n = sole(s, side), f = at(s, side + 'Foot');
      assert.ok(Math.abs(n.y - R.at(n.x, n.z) - p.y) < 0.05, 'sole on the bowl');
      assert.ok(Math.hypot(f.x - q.x, f.z - q.z) < 1e-3, 'no slide');
    }
    assert.ok(Math.abs(at(s, 'LeftHand').sub(at(s, 'RightHand')).length() - grip) < 1e-6);
    assert.ok(v.parts.muzzle.position.y < mz - 0.1, 'muzzle goes down with him');
    assert.equal(v.obj.position.x, 0.8);
    M.undo();
    assert.deepEqual(dump(s), was);
    assert.equal(v.parts.muzzle.position.y, mz);
  });

  it('lays prone and fallen men on the bowl', () => {
    for (const dead of [false, true]) {
      setup();
      const { s, v } = squad(0.5, 0);
      lie(s);
      const names = ['Hips', 'Chest', 'LeftLowerLeg', 'LeftFoot', 'RightLowerLeg', 'RightFoot'];
      const was = names.map((n) => at(s, n).y);
      if (dead) { s.lain = []; s.idle = { gone: true }; units.clear(); remains.push({ man: true, v }); }
      dig();
      names.forEach((n, i) => { const p = at(s, n); assert.ok(Math.abs(p.y - R.at(p.x, p.z) - was[i]) < 0.08, n); });
    }
  });

  it('moves a man smoothly when a crater is dug or erased under him', () => {
    const { s } = squad(0, 0), y0 = at(s, 'Hips').y;
    let prev = y0, step = 0, low = y0;
    const go = (n) => { for (let i = 0; i < n; i++) { frame(); const y = at(s, 'Hips').y; step = Math.max(step, Math.abs(y - prev)); low = Math.min(low, y); prev = y; } };
    C.add(0, 0, 5, 0, flat, 3);
    go(40);
    assert.ok(low < y0 - 0.2);
    C.clear();
    go(40);
    assert.ok(Math.abs(prev - y0) < 1e-9);
    assert.ok(step < 0.1, 'step ' + step);
    assert.equal(R.G.uCrN.value, 0);
  });

  it('leaves undisturbed ground alone', () => {
    const { s } = squad(15, 0), was = dump(s);
    dig();
    assert.equal(M.stats.posed, 0);
    assert.equal(M.under(s), 0);
    assert.equal(R.G.uCrN.value, 0);
    assert.deepEqual(dump(s), was);
  });

  it('lets hulls have the eight bowls first and moves them as before', () => {
    const run = (off) => {
      setup(); M.off = off;
      for (let i = 0; i < 9; i++) { C.add(-15 + (i % 3) * 15, -35 + Math.floor(i / 3) * 15, 4, 0, flat, 3); hulls.push(veh(-15 + (i % 3) * 15, -35 + Math.floor(i / 3) * 15)); }
      const { s } = squad(25, 6);
      dig(25, 6);
      return { ys: hulls.map((h) => h.v.obj.position.y), n: R.G.uCrN.value, s, hips: at(s, 'Hips').y };
    };
    const off = run(true), on = run(false);
    assert.deepEqual(on.ys, off.ys);
    assert.equal(on.n, 8);
    assert.equal(M.stats.bowls, 0);
    assert.equal(on.hips, off.hips);
  });

  it('fits the contact shade to the bowl', () => {
    const { s } = squad(0, 0);
    dig();
    const ver = M.under(s);
    assert.ok(ver);
    assert.ok(M.shade(0, 0) < -0.2);
    F.frame(THREE, cam, units, 1, DT);
    F.begin(cam);
    try {
      const g = s.shade.geometry;
      assert.notEqual(g, geo);
      const p = g.attributes.position, q = new THREE.Vector3();
      let n = 0;
      for (let i = 0; i < p.count / 2; i++) {
        q.fromBufferAttribute(p, i).applyMatrix4(s.shade.matrixWorld);
        if (Math.hypot(q.x, q.z) > 0.5) continue;
        assert.ok(Math.abs(q.y - R.at(q.x, q.z)) < 0.1);
        n++;
      }
      assert.ok(n > 0);
    } finally { F.end(); }
  });

  it('is off outside the tank view, with its switch and after an error', () => {
    const { s } = squad(0, 0), was = dump(s);
    dig();
    const c0 = calls;
    frames(5);
    assert.equal(calls, c0);
    const decal = R.pits.decal, order = R.mesh.renderOrder;
    assert.equal(decal.material.transparent, false);
    assert.ok(decal.renderOrder > order && decal.renderOrder < 0, 'after the bowls open, before the men');
    M.off = true; frames(2);
    assert.deepEqual(dump(s), was);
    assert.equal(decal.material.transparent, true);
    assert.equal(decal.renderOrder, 1);
    assert.equal(R.G.uCrN.value, 0);
    M.off = false; frames(30);
    assert.equal(M.stats.posed, 1);
    frames(2, false);
    assert.deepEqual(dump(s), was);
    assert.equal(decal.material.transparent, true);
    assert.equal(decal.renderOrder, 1);
    assert.equal(M.stats.posed, 0);
    frames(40);
    assert.equal(M.stats.posed, 1);
    const f = R.at, w = console.warn;
    R.at = () => { throw new Error('test'); };
    console.warn = () => {};
    M._.state.get(s).key = NaN;
    frame();
    R.at = f; console.warn = w;
    assert.ok(M.broken);
    assert.ok(!R.broken);
    assert.deepEqual(dump(s), was);
    assert.equal(decal.material.transparent, true);
    frames(2);
    assert.equal(R.G.uCrN.value, 0);
  });
});
