'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'works', 'turrets', 'ruins', 'airroofs', 'airworks', 'airwreck']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const TYPES = ['gunTurret', 'longRangeTower', 'wall', 'repairYard'];
const BUDGET = { gunTurret: 4000, longRangeTower: 4500, wall: 900, repairYard: 9000 };
let THREE, scene, game;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});
afterEach(() => { D.AirWreck.leave(); D.AirRoofs.leave(); D.AirWorks.leave(); scene.clear(); });

function takeoff() {
  game = { fx: [], buildings: [], units: [], projectiles: [] };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 30, 60);
  D.AirWorks.enter(THREE, scene, game);
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
}
const meshes = (o) => { const out = []; o.traverse((q) => { if (q.isMesh && !q.isInstancedMesh) out.push(q); }); return out; };
function step(b, v, n = 1) { for (let i = 0; i < n; i++) { D.FPScars.sync(game, b, v, 0.05); D.AirRoofs.sync(THREE, b, v, game); D.AirWreck.sync(THREE, b, v); } }
function dress(b, v) {
  for (let i = 0; i < 200 && v.airRoof === undefined; i++) {
    step(b, v);
    if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
}
function view(type, id, progress = 1, tx = 0) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id, type, owner: 'player', tileX: tx, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: progress };
  game.buildings.push(b);
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  obj.position.set((tx + tileW / 2) * 10, 0, tileH * 5);
  scene.add(obj);
  const v = { obj, id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj), L: D.FPModels.layout(obj) };
  v.marks = D.FPModels.numbers(type, 'player', tileW, tileH);
  v.was = meshes(obj).map((o) => [o, o.geometry, o.material]);
  if (progress >= 1) dress(b, v); else step(b, v);
  return { b, v };
}
function points(root, only) {
  const out = [];
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), p = new THREE.Vector3(), m = new THREE.Matrix4();
  for (const o of meshes(only || root)) {
    m.multiplyMatrices(inv, o.matrixWorld);
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) { p.fromBufferAttribute(a, i).applyMatrix4(m); out.push([p.x, p.y, p.z]); }
  }
  return out;
}
const shared = (v) => v.was.every(([o, g, m]) => o.geometry === g && o.material === m);

describe('turrets, walls and repair yards seen from the ornithopter', () => {
  it('rebuilds each inside its footprint, clear of its numbers, on the meshes it had', () => {
    takeoff();
    for (const type of TYPES) for (let id = 1; id <= 3; id++) {
      const { v } = view(type, id);
      assert.ok(v.airRoof && v.airRoof.works, type);
      assert.equal(meshes(v.obj).length, v.was.length, `${type} adds no draw calls`);
      const tris = points(v.obj).length / 3;
      assert.ok(tris > (type === 'wall' ? 400 : 1500) && tris < BUDGET[type], `${type} has ${tris} triangles`);
      for (const o of meshes(v.obj)) {
        const g = o.geometry, n = g.attributes.position.count;
        assert.ok(n > 0, `${type} ${o.parent.name} is empty`);
        for (const k in g.attributes) { assert.equal(g.attributes[k].count, n); assert.ok(g.attributes[k].array.every(Number.isFinite), `${type} ${k}`); }
      }
      for (const p of points(v.obj, v.obj.getObjectByName('body'))) {
        assert.ok(Math.abs(p[0]) <= v.L.w / 2 + 1e-3 && Math.abs(p[2]) <= v.L.d / 2 + 1e-3, `${type} outside its footprint at ${p}`);
        for (const s of v.marks) {
          const e = s.m.elements, r = [p[0] - e[12], p[1] - e[13], p[2] - e[14]], d = (i) => r[0] * e[i] + r[1] * e[i + 1] + r[2] * e[i + 2];
          assert.ok(!(Math.abs(d(0)) < s.w / 2 && Math.abs(d(4)) < s.h / 2 && d(8) > 0.01 && d(8) < 2), `${type} covers its number at ${p}`);
        }
      }
    }
  });

  it('keeps turret pivots and muzzles, and the guns clear of the base', () => {
    takeoff();
    for (const type of ['gunTurret', 'longRangeTower']) for (let id = 1; id <= 3; id++) {
      const { b, v } = view(type, id);
      const plain = D.FPModels.parts(D.FPModels.building(type, 'player', 1, 1));
      for (const k of ['turret', 'gun', 'muzzle']) assert.ok(v.parts[k].position.equals(plain[k].position), k);
      for (const [o, g] of v.was) if (o.parent.name !== 'body') assert.notEqual(o.geometry, g, o.parent.name);
      D.FPTurrets.sync(game, b, v, 0.05, () => 0, true, 1);
      const K = v.lay.K, lay = v.parts.gun.userData.lay;
      v.lay.tubes.forEach((t, i) => {
        const bb = t.children[0].geometry.boundingBox;
        assert.ok(Math.abs(-bb.min.z - lay.len) < 0.01, 'barrel ends at the muzzle');
        assert.ok(Math.abs((bb.min.x + bb.max.x) / 2 - lay.xs[i]) < 0.01);
      });
      v.parts.turret.rotation.y = 0;
      const top = new Array(80).fill(-1);
      for (const p of points(v.obj, v.obj.getObjectByName('body'))) { const k = Math.floor(Math.hypot(p[0], p[2]) * 10); top[k] = Math.max(top[k], p[1]); }
      for (let k = 0; k < 30; k++) top[k] = Math.max(top[k], v.parts.turret.position.y);
      for (const pitch of [K.lo, 0, K.hi + K.nod]) {
        v.parts.gun.rotation.x = pitch;
        for (const p of points(v.obj, v.parts.gun)) {
          const k = Math.floor(Math.hypot(p[0], p[2]) * 10);
          for (let j = Math.max(0, k - 2); j <= Math.min(79, k + 2); j++) assert.ok(p[1] > top[j], `${type} gun meets its base at pitch ${pitch}`);
        }
      }
    }
  });

  it('keeps each building drawing its own damage', () => {
    takeoff();
    for (const type of TYPES) {
      const { b, v } = view(type, 9);
      b.hp = 30; step(b, v, 5);
      assert.ok(v.airWreck.W.s.x > 0, type);
      for (const o of v.obj.getObjectByName('body').children) {
        assert.equal(o.worn, v.airWreck.W, type);
        assert.notEqual(o.onBeforeRender, THREE.Object3D.prototype.onBeforeRender);
      }
      for (const e of v.airRoof.list) assert.equal(e.m1.onBeforeRender, e.m0.onBeforeRender);
      for (const c of v.obj.children) if (c.name === 'mover' || c.name === 'turret') assert.ok(c.gear, type);
    }
  });

  it('waits for construction, then hands the shared model back to other views and on landing', () => {
    takeoff();
    assert.ok(scene.getObjectByName('air-works-probe').children.length >= 5);
    for (const type of TYPES) {
      const { b, v } = view(type, 12, 0.5);
      assert.equal(v.airRoof, undefined);
      assert.ok(shared(v));
      b.buildProgress = 1; dress(b, v);
      assert.ok(!shared(v));
      new THREE.Scene().add(v.obj);
      assert.ok(shared(v), `${type} borrowed`);
      scene.add(v.obj);
      assert.ok(v.airRoof.list.every((e) => e.o.geometry === e.g1 && e.o.material === e.m1));
      D.AirWorks.toggle(new Map([[1, v]]), false);
      assert.ok(v.was.every(([o, g]) => o.geometry === g));
      D.AirWorks.toggle(new Map([[1, v]]), true);
      assert.ok(!shared(v));
      D.AirWreck.leave(); D.AirRoofs.leave(); D.AirWorks.leave();
      assert.ok(shared(v), `${type} after landing`);
      assert.ok(!scene.getObjectByName('air-works-probe'));
      takeoff();
    }
  });

  it('draws less from afar and still hands the shared model back', () => {
    takeoff();
    for (const type of TYPES) {
      const { b, v } = view(type, 30), views = new Map([[b.id, v]]);
      const count = () => meshes(v.obj).reduce((n, o) => n + Math.min(o.geometry.drawRange.count, o.geometry.attributes.position.count), 0);
      const near = count(), cam = new THREE.PerspectiveCamera(70);
      cam.position.set(v.obj.position.x, 100, 300);
      D.AirWorks.update(views, cam);
      assert.ok(count() < near * 0.9, type);
      new THREE.Scene().add(v.obj);
      assert.ok(shared(v));
      scene.add(v.obj);
      cam.position.set(v.obj.position.x, 20, 30);
      D.AirWorks.update(views, cam);
      assert.equal(count(), near);
    }
  });

  it('falls with its building', () => {
    TYPES.forEach((type, i) => {
      takeoff();
      const { b, v } = view(type, 20 + i, 1, i * 5);
      game.buildings = [];
      game.fx.push({ kill: 'building', x: b.tileX + b.tileW / 2, y: b.tileY + b.tileH / 2 });
      assert.ok(D.AirWreck.fall(v), type);
      for (let t = 0; t < 3; t += 0.1) D.AirWreck.update(0.1);
      assert.equal(D.FPRuins.stats().count, 1);
      D.AirWreck.leave(); D.AirRoofs.leave();
    });
  });
});
