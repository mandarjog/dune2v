'use strict';
// Soldiers seen close in the tank view close their fingers round the rifle and open them when they let go.
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['grip', 'detour', 'drive', 'soldiers', 'fall', 'idle', 'farfolk']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;
const NAMES = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'LeftUpperArm', 'LeftLowerArm', 'LeftHand', 'RightUpperArm', 'RightLowerArm', 'RightHand',
  'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg', 'RightLowerLeg', 'RightFoot'];
const UP = [-1, 0, 1, 2, 3, 2, 5, 6, 2, 8, 9, 0, 11, 12, 0, 14, 15];
const OFF = [[0, 0.92, 0.04], [0, 0.11, 0], [0, 0.15, -0.01], [0, 0.26, -0.01], [0, 0.09, 0.02],
  [0.205, 0.205, -0.03], [0.08, -0.245, 0], [0.08, -0.23, 0.07], [-0.205, 0.205, -0.03], [-0.08, -0.245, 0], [-0.08, -0.23, 0.07],
  [0.095, -0.04, 0], [0.025, -0.4, -0.01], [0.015, -0.38, -0.05], [-0.095, -0.04, 0], [-0.025, -0.4, -0.01], [-0.015, -0.38, -0.05]];

describe('hands on the rifle', () => {
  let THREE, geo, made = 0;
  const G = () => D.FPGrip;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    G().init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
    // A stand-in body: a few triangles on the chest, each forearm and each hand.
    const rest = [];
    OFF.forEach((o, i) => rest.push(new THREE.Vector3(...o).add(UP[i] < 0 ? new THREE.Vector3() : rest[UP[i]])));
    const pos = [], si = [], idx = [];
    const tri = (b, at) => { const n = pos.length / 3; for (const d of [[0, 0, 0], [0.02, 0, 0.01], [0, 0.01, 0.02]]) { pos.push(at.x + d[0], at.y + d[1], at.z + d[2]); si.push(b, 0, 0, 0); } idx.push(n, n + 1, n + 2); };
    tri(2, rest[2]);
    for (const h of [7, 10]) {
      const ax = rest[h].clone().sub(rest[h - 1]).normalize();
      for (const t of [-0.1, -0.01, 0.01, 0.1, 0.16]) tri(t > 0.05 ? h : h - 1, rest[h].clone().addScaledVector(ax, t));
    }
    const n = pos.length / 3, fill = (k, v) => { const a = new Float32Array(n * k); for (let i = 0; i < n; i++) a.set(v, i * k); return new THREE.BufferAttribute(a, k); };
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', fill(3, [1, 0, 0]));
    geo.setAttribute('uv', fill(2, [0.5, 0.5]));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(si), 4));
    geo.setAttribute('skinWeight', fill(4, [1, 0, 0, 0]));
    geo.setAttribute('region', fill(4, [0, 1, 0, 0]));
    geo.setAttribute('kit', fill(4, [0, 1, 0, 0]));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
  });

  function man(heavy) {
    const holder = new THREE.Group(), model = new THREE.Group();
    holder.add(model);
    const bones = [];
    NAMES.forEach((nm, i) => { const b = new THREE.Bone(); b.name = nm; b.position.set(...OFF[i]); (UP[i] < 0 ? model : bones[UP[i]]).add(b); bones.push(b); });
    model.updateMatrixWorld(true);
    const body = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
    body.name = 'soldierBody'; model.add(body); body.bind(new THREE.Skeleton(bones));
    model.rotation.y = Math.PI;
    const helm = new THREE.Object3D(); helm.name = 'helmet'; bones[4].add(helm);
    const rifle = new THREE.Object3D(); bones[10].add(rifle); rifle.position.set(0, -0.04, -0.03);
    const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
    const s = { holder, model, rifle, body, bones, heavy: !!heavy, shade: new THREE.Object3D(), cur: 'stand', still: 0, actions: { 'rifle-run': act(), 'rifle-walk': act(), stand: act(), aim: act() } };
    G().add(s, 1.1);
    return s;
  }

  function squad(o = {}) {
    const scene = new THREE.Scene(), root = new THREE.Group(), s = man(o.heavy), ss = [s];
    root.position.set(100 + made++ * 50, 0, 100); root.add(s.holder); scene.add(root);
    s.mates = ss;
    const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 500);
    cam.position.set(root.position.x, 2, root.position.z - (o.dist || 8));
    const units = new Map([[1, { obj: root, parts: { soldiers: ss } }]]);
    const u = { id: made, x: root.position.x / 10, y: 10, hp: 400, owner: 'player', order: null, weapon: { cooldownLeft: 0 } };
    const game = { units: [], fx: [], projectiles: [], buildings: [] }, ter = { heightAt: () => 0 };
    const S = { s, cam, root, units, u, draw() {
      G().frame(units, DT);
      scene.updateMatrixWorld(true);
      G().begin(cam);
      const worn = s.body.geometry !== geo;
      if (worn) s.body.skeleton.update();
      G().end();
      return worn;
    } };
    S.step = (aim = false, speed = 0) => { root.position.z -= speed * DT; cam.position.z -= speed * DT; D.FPIdle.update(ss, DT, speed, aim, u, game, root, ter, 8); return S.draw(); };
    S.run = (secs, aim, speed, each) => { for (let t = 0; t < secs; t += DT) { S.step(aim, speed); if (each) each(); } return S; };
    return S;
  }

  /** Joints of each digit, in the rifle's frame. */
  function joints(s, side) {
    const g = s.grip, H = g.hands[side].H, inv = new THREE.Matrix4().copy(s.body.matrixWorld).invert().multiply(s.rifle.matrixWorld).invert();
    return H.L.digits.map((d, i) => {
      const pts = [];
      for (let j = 0; j < 3; j++) pts.push(new THREE.Vector3().setFromMatrixPosition(g.local[H.base + 1 + i * 3 + j]).applyMatrix4(inv));
      pts.push(new THREE.Vector3(0, d.len[2], 0).applyMatrix4(g.local[H.base + 3 + i * 3]).applyMatrix4(inv));
      return pts;
    });
  }
  /** How far round the stock a finger goes, in radians, and how deep it sinks in. */
  function around(s, pts) {
    let turn = 0, deep = 0, last = null;
    for (const p of pts) {
      const c = G()._.section(s.grip.gun, p.z, {});
      const a = Math.atan2(p.y - c.cy, p.x);
      if (last !== null) turn += Math.atan2(Math.sin(a - last), Math.cos(a - last));
      last = a;
      deep = Math.max(deep, 1 - Math.hypot(p.x / c.a, (p.y - c.cy) / c.b));
    }
    return { turn, deep };
  }
  function holds(s, side, what) {
    const h = s.grip.hands[side];
    assert.equal(h.k, 1, what + ': hand ' + side + ' holds');
    const J = joints(s, side), f = around(s, J[1]), t = around(s, J[4]);
    assert.ok(Math.abs(f.turn) > 1.5, what + ': fingers wrap ' + f.turn.toFixed(2));
    assert.ok(f.turn * t.turn < 0, what + ': thumb goes the other way');
    for (let i = 0; i < 4; i++) assert.ok(around(s, J[i].slice(1)).deep < 0.15, what + ': finger ' + i + ' stays out of the stock');
  }

  it('wraps fingers one way and thumb the other from any side', () => {
    const _ = G()._;
    for (const heavy of [false, true]) for (const side of [0, 1]) for (const dir of [1, -1]) for (let th = 0; th < 6; th += 1.1) {
      const gun = { heavy, end: heavy ? 0.5 : 0.62, len: 0.78 }, L = _.layout(side);
      const g = _.seat(L, th, dir, 0.3, 0.3, (z, o) => _.section(gun, z, o), { p: new THREE.Vector3(), q: new THREE.Quaternion(), c: _.curls() });
      const s = { grip: { gun } };
      const J = L.digits.map((d, i) => {
        const at = d.root.clone().applyQuaternion(g.q).add(g.p), q = g.q.clone(), pts = [at.clone()];
        for (let j = 0; j < 3; j++) { q.multiply(g.c[i * 3 + j]); at.addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(q), d.len[j]); pts.push(at.clone()); }
        return pts;
      });
      const f = around(s, J[1]), t = around(s, J[4]);
      assert.ok(Math.abs(f.turn) > 1.5 && f.turn * t.turn < 0);
      for (let i = 0; i < 4; i++) assert.ok(around(s, J[i].slice(1)).deep < 0.1);
    }
  });

  it('holds in carries and in firing stances', () => {
    for (const how of ['low', 'port', 'cradle']) { const S = squad().run(1); D.FPIdle.force(S.s, how); S.run(1); holds(S.s, 0, how); holds(S.s, 1, how); }
    for (const k of ['stand', 'crouch', 'kneel']) {
      const S = squad().run(0.2, true); D.FPIdle.drill(S.s, k); S.run(2.5, true);
      const F = S.s.idle.fight; F.act = null; F.next = null; F.stay = 99; S.run(0.5, true);
      if (!F.offR) holds(S.s, 1, k);
      holds(S.s, 0, k);
    }
  });

  it('takes the trooper by the pistol grip', () => {
    const S = squad({ heavy: true }).run(1); D.FPIdle.force(S.s, 'port'); S.run(1);
    assert.ok(S.s.grip.hands[1].pistol && S.s.grip.hands[1].k === 1);
    holds(S.s, 0, 'trooper');
  });

  it('opens the free hand, and the right hand while it works the bolt', () => {
    const S = squad().run(1); D.FPIdle.force(S.s, 'ground'); S.run(1.5);
    assert.equal(S.s.grip.hands[0].k, 0);
    holds(S.s, 1, 'ground');
    const F = squad().run(0.2, true); D.FPIdle.drill(F.s, 'stand'); F.run(2, true);
    D.FPIdle.drill(F.s, null, 'reload');
    let low = 1, jump = 0, last = F.s.grip.hands[1].p.clone();
    F.run(2.6, true, 0, () => { const h = F.s.grip.hands[1]; low = Math.min(low, h.k); jump = Math.max(jump, h.p.distanceTo(last)); last = h.p.clone(); });
    assert.equal(low, 0);
    assert.equal(F.s.grip.hands[0].k, 1);
    assert.ok(jump < 0.12, 'wrist moves ' + jump.toFixed(3) + ' m in a frame');
  });

  it('lets go gently in a fall', () => {
    const S = squad().run(1); D.FPIdle.force(S.s, 'port'); S.run(1);
    S.s.holder.attach(S.s.rifle);
    G().fall(S.s);
    S.draw();
    const k = S.s.grip.hands[0].k;
    assert.ok(k > 0 && k < 1);
    for (let i = 0; i < 30; i++) assert.ok(S.draw());
    assert.equal(S.s.grip.hands[0].k, 0);
  });

  it('leaves the rig, the rifle and the shared body alone', () => {
    const S = squad().run(1); D.FPIdle.force(S.s, 'port'); S.run(1);
    const was = S.s.bones.map((b) => b.quaternion.toArray().join()), at = S.s.rifle.position.toArray().join(), n = geo.index.count;
    assert.ok(S.draw());
    assert.deepEqual(S.s.bones.map((b) => b.quaternion.toArray().join()), was);
    assert.equal(S.s.rifle.position.toArray().join(), at);
    assert.equal(S.s.body.geometry, geo);
    assert.equal(S.s.body.skeleton.bones.length, 17);
    assert.equal(geo.index.count, n);
    const g = G()._.rig().geo, kit = g.attributes.kit.array, w = g.attributes.skinWeight.array;
    for (let i = 0; i < kit.length; i += 4) assert.ok(kit[i] >= 0 && kit[i] <= 1 && kit[i + 1] >= 0.25 && kit[i + 1] <= 1 && Math.abs(kit[i + 2]) <= 1 && kit[i + 3] >= 0 && kit[i + 3] <= 1);
    for (let i = 0; i < w.length; i += 4) assert.ok(Math.abs(w[i] + w[i + 1] + w[i + 2] + w[i + 3] - 1) < 1e-5);
  });

  it('is spent only near the eye or through the sight', () => {
    const S = squad({ dist: 50 });
    assert.equal(S.draw(), false);
    S.cam.fov = 70 / 3; S.cam.updateProjectionMatrix();
    assert.equal(S.draw(), true);
    S.cam.fov = 70; S.cam.updateProjectionMatrix();
    assert.equal(S.draw(), false);
    G().off = true; S.cam.position.z = S.root.position.z - 5;
    assert.equal(S.draw(), false);
    G().off = false;
  });
});
