'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'dress', 'works', 'turrets', 'ruins']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const TYPES = ['gunTurret', 'longRangeTower', 'wall', 'repairYard'];
let THREE, scene;
const game = { fx: [], buildings: [], units: [], projectiles: [] };

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});

function view(type, id, progress = 1) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id, type, owner: 'player', tileW, tileH, hp: 100, hpMax: 100, buildProgress: progress };
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  scene.add(obj);
  const v = { obj, id, info: obj.userData, shadow: true };
  v.L = D.FPModels.layout(obj);
  v.parts = D.FPModels.parts(obj);
  b.tileX = b.tileY = 0;
  v.marks = D.FPModels.numbers(type, 'player', tileW, tileH);
  D.FPScars.sync(game, b, v, 0.05);
  for (let i = 0; i < 200 && v.dress === undefined && progress >= 1; i++) {
    D.FPDress.sync(THREE, b, v, 20, game);
    if (v.dress === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  if (progress < 1) D.FPDress.sync(THREE, b, v, 20, game);
  return { b, v };
}
function points(root, only, step = 1) {
  const out = [];
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), p = new THREE.Vector3(), m = new THREE.Matrix4();
  (only || root).traverse((o) => {
    if (!o.isMesh || !o.visible || !o.parent.visible) return;
    m.multiplyMatrices(inv, o.matrixWorld);
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i += step) { p.fromBufferAttribute(a, i).applyMatrix4(m); out.push([p.x, p.y, p.z]); }
  });
  return out;
}
const bodyOf = (v) => v.obj.children.find((c) => c.name === 'body');

describe('ground-view turrets, walls and repair yards', () => {
  it('rebuilds each inside its footprint and clear of its numbers', () => {
    for (const type of TYPES) for (let id = 1; id <= 3; id++) {
      const { v } = view(type, id);
      assert.ok(v.dress && v.dress.works, type);
      const pts = points(v.obj, bodyOf(v));
      assert.ok(pts.length > 3000, type + ' gains detail');
      for (const p of pts) {
        assert.ok(p.every(Number.isFinite), type);
        assert.ok(Math.abs(p[0]) <= v.L.w / 2 + 1e-4 && Math.abs(p[2]) <= v.L.d / 2 + 1e-4, `${type} outside its footprint at ${p}`);
        for (const s of v.marks) {
          const e = s.m.elements, r = [p[0] - e[12], p[1] - e[13], p[2] - e[14]], d = (i) => r[0] * e[i] + r[1] * e[i + 1] + r[2] * e[i + 2];
          assert.ok(!(Math.abs(d(0)) < s.w / 2 && Math.abs(d(4)) < s.h / 2 && d(8) > 0.01 && d(8) < 2), `${type} covers its number at ${p}`);
        }
      }
    }
  });

  it('gives every mesh its own damage', () => {
    for (const type of TYPES) {
      const { v } = view(type, 5);
      for (const o of bodyOf(v).children) assert.equal(o.worn, v.worn.W, type);
      for (const o of bodyOf(v).children) assert.ok(o.material.userData.worn, type);
      if (v.dress.jib) for (const o of v.dress.jib.children) assert.ok(o.material.userData.worn, type);
      v.obj.traverse((o) => {
        if (!o.isMesh || !o.visible || !o.parent.visible || !o.material.userData.worn) return;
        if (o.parent.name === 'body') return;
        let q = o.parent;
        while (q && !q.gear) q = q.parent;
        assert.ok(q, `${type}: ${o.parent.name} finds its building's damage`);
      });
    }
  });

  it('keeps turret pivots, muzzles and recoil, and the guns clear of base and head', () => {
    for (const type of ['gunTurret', 'longRangeTower']) for (let id = 1; id <= 2; id++) {
      const { b, v } = view(type, id);
      const plain = D.FPModels.parts(D.FPModels.building(type, 'player', 1, 1));
      for (const k of ['turret', 'gun', 'muzzle']) assert.ok(v.parts[k].position.equals(plain[k].position), k);
      assert.deepEqual(v.parts.gun.userData.lay, plain.gun.userData.lay);
      D.FPTurrets.sync(game, b, v, 0.05, () => 0, false, 1);
      const K = v.lay.K, lay = v.parts.gun.userData.lay;
      assert.equal(v.lay.tubes.length, lay.xs.length);
      v.lay.tubes.forEach((t, i) => {
        const bb = t.children[0].geometry.boundingBox;
        assert.ok(Math.abs(-bb.min.z - lay.len) < 0.01, 'barrel ends at the muzzle');
        assert.ok(Math.abs((bb.min.x + bb.max.x) / 2 - lay.xs[i]) < 0.01);
      });
      v.parts.turret.rotation.y = 0;
      // Highest fixed point at each distance from the axis.
      const top = new Array(60).fill(-1);
      for (const p of points(v.obj, bodyOf(v))) { const k = Math.floor(Math.hypot(p[0], p[2]) * 10); top[k] = Math.max(top[k], p[1]); }
      for (let k = 1; k < 60; k++) if (k < 30) top[k] = Math.max(top[k], v.parts.turret.position.y);
      const cradle = v.parts.gun.children.find((c) => c.name === 'cradle');
      const cb = cradle.children[0].geometry.boundingBox, mr = lay.heavy ? 0.5 : 0.4, hw = lay.heavy ? 0.625 : 0.875;
      const head = points(v.parts.turret, v.parts.turret.children.find((c) => c.name === 'turretBody'), 3);
      const g = v.parts.gun.position;
      for (const p of head) {
        if (Math.abs(p[0]) > hw) continue;
        assert.ok(Math.hypot(p[1] - g.y, p[2] - g.z) > mr - 0.01 || p[2] > g.z, `${type} head meets the mantlet at ${p}`);
      }
      for (const pitch of [K.lo, 0, K.hi + K.nod]) {
        v.parts.gun.rotation.x = pitch;
        const gun = points(v.obj, v.parts.gun, 3);
        for (const p of gun) {
          const k = Math.floor(Math.hypot(p[0], p[2]) * 10);
          for (let j = Math.max(0, k - 2); j <= Math.min(59, k + 2); j++) assert.ok(p[1] > top[j], `${type} gun meets its base at pitch ${pitch}`);
        }
        // Nothing of the head stands in the path of the barrels ahead of the mantlet.
        const inv = v.parts.gun.matrixWorld.clone().invert(), q = new THREE.Vector3(), reach = lay.heavy ? 0.62 : 0.32;
        for (const p of head) {
          q.set(p[0], p[1] + v.parts.turret.position.y, p[2]).applyMatrix4(inv);
          if (q.z < -mr - 0.05 && q.z > cb.min.z) for (const x of lay.xs) assert.ok(Math.hypot(q.x - x, q.y) > reach, `${type} head in the gun's path at ${p}, pitch ${pitch}`);
        }
      }
    }
  });

  it('hands the shared model back to other views', () => {
    const { b, v } = view('gunTurret', 7);
    const head = v.parts.turret.getObjectByName('turretBody').children[0], own = head.geometry, paint = head.material;
    const shared = D.FPModels.building('gunTurret', 'player', 1, 1).getObjectByName('turretBody').children[0];
    assert.notEqual(own, shared.geometry);
    new THREE.Scene().add(v.obj);
    assert.equal(head.geometry, shared.geometry);
    assert.equal(head.material, shared.material);
    scene.add(v.obj);
    assert.equal(head.geometry, own);
    assert.equal(head.material, paint);
    D.FPDress.sync(THREE, b, v, 150, game);
    const far = head.geometry;
    assert.ok(far.attributes.position.count < own.attributes.position.count / 2, 'a lighter head from afar');
    D.FPDress.sync(THREE, b, v, 20, game);
    assert.equal(head.geometry, own);
    const y = view('repairYard', 8).v;
    new THREE.Scene().add(y.obj);
    assert.ok(y.dress.old.visible && !y.dress.jib.visible);
    scene.add(y.obj);
  });

  it('falls with its building', () => {
    TYPES.forEach((type, i) => {
      const { v } = view(type, 20 + i);
      v.obj.position.set(100 * i, 0, 0);
      game.fx.push({ kill: 'building', x: 10 * i, y: 0 });
      assert.ok(D.FPRuins.fall(THREE, game, v, { heightAt: () => 0.3 }, null, { x: 100 * i, z: 30 }), type);
      for (let t = 0; t < 3; t += 0.1) D.FPRuins.update(0.1);
    });
    D.FPRuins.clear();
  });
});
