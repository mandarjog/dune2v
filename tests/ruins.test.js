'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'ruins.js'));

const D = globalThis.Dune2;
let THREE, tpl;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  tpl = { one: model([[14, 7, 14, 0, 0]]), two: model([[7, 7, 12, -5, 0], [7, 5, 12, 5, 0]]) };
});
afterEach(() => D.FPRuins.clear());

function mesh(boxes, uvScale) {
  const geos = boxes.map(([w, h, d, x, z, y]) => new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y == null ? 0.8 + h / 2 : y, z));
  const n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
  const A = { position: [new Float32Array(n * 3), 3], normal: [new Float32Array(n * 3), 3], uv: [new Float32Array(n * 2), 2], color: [new Float32Array(n * 3).fill(0.3), 3], bPart: [new Float32Array(n * 4), 4], bBox: [new Float32Array(n * 4), 4], bPlan: [new Float32Array(n * 4), 4] };
  let o = 0;
  geos.forEach((g, i) => {
    g.computeBoundingBox();
    const c = g.attributes.position.count, bb = g.boundingBox;
    A.position[0].set(g.attributes.position.array, o * 3);
    A.normal[0].set(g.attributes.normal.array, o * 3);
    for (let k = o; k < o + c; k++) { A.bPart[0].set([bb.min.y, bb.max.y, 0.1 + i * 0.2, 0], k * 4); A.bBox[0].set([0, 0, boxes[i][0] / 2, boxes[i][2] / 2], k * 4); }
    o += c;
  });
  const geo = new THREE.BufferGeometry();
  for (const k in A) geo.setAttribute(k, new THREE.BufferAttribute(...A[k]));
  const mat = new THREE.MeshStandardMaterial();
  mat.userData = { bldg: true, kind: 0, uvScale };
  return new THREE.Mesh(geo, mat);
}
function model(boxes) {
  const root = new THREE.Group(), body = new THREE.Group();
  body.name = 'body';
  body.add(mesh([[19.4, 2.8, 19.4, 0, 0, -0.6]], 5.5), mesh(boxes, 4.5));
  root.add(body);
  root.userData = { height: 8 };
  return root;
}
const terrain = { heightAt: () => 0.3 };
function world() { return { scene: new THREE.Scene(), game: { fx: [], buildings: [] } }; }
function destroy(W, id, tx, kind = 'one', killed = true) {
  const obj = tpl[kind].clone(true);
  obj.position.set(tx * 10 + 10, 0, 10);
  W.scene.add(obj);
  if (killed) W.game.fx.push({ kill: 'building', x: tx + 1, y: 1 });
  return D.FPRuins.fall(THREE, W.game, { obj, info: obj.userData, id }, terrain, null, { x: obj.position.x, z: 40 });
}
const run = (s) => { for (let t = 0; t < s; t += 0.05) D.FPRuins.update(0.05); };

describe('building ruins', () => {
  it('lets a destroyed building fall and leaves rubble without touching the shared model', () => {
    for (const kind of ['one', 'two']) {
      const W = world(), shared = tpl[kind].children[0].children[1].geometry, was = shared.attributes.position.array.slice();
      assert.ok(destroy(W, 1, 0, kind));
      run(0.8);
      assert.ok(D.FPRuins.stats().list[0].obj, 'still falling');
      run(4);
      const r = D.FPRuins.stats().list[0];
      assert.equal(r.obj, null);
      assert.equal(r.grp.position.y, 0);
      assert.ok(r.grp.children[0].geometry.attributes.position.count > 300);
      assert.deepEqual(shared.attributes.position.array, was);
      D.FPRuins.clear();
      assert.equal(W.scene.children.length, 0);
    }
  });

  it('breaks even a single block into pieces that move apart and end under the ground', () => {
    const W = world();
    assert.ok(destroy(W, 3, 0, 'one'));
    const r = D.FPRuins.stats().list[0];
    assert.ok(r.parts.length >= 4, 'several pieces');
    const parts = r.parts.slice();
    run(0.9);
    const moved = parts.map((s) => new THREE.Vector3(s.x, s.y + 2, s.z).applyMatrix4(s.holder.matrix).sub(new THREE.Vector3(s.x, s.y + 2, s.z)));
    assert.ok(moved.some((m) => m.distanceTo(moved[0]) > 0.5), 'pieces move on their own');
    while (r.age + 0.05 < r.end) D.FPRuins.update(0.05);
    for (const s of parts) for (const m of s.holder.children) {
      if (!m.geometry) continue;
      m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox.clone().applyMatrix4(s.holder.matrix);
      assert.ok(bb.max.y < 0.5, 'buried before it is removed: ' + bb.max.y);
    }
    run(0.2);
    assert.equal(r.obj, null);
  });

  it('gives every piece and the heap its own damage', () => {
    const W = world(), obj = tpl.two.clone(true), worn = { s: new THREE.Vector4() }, bind = () => {};
    obj.position.set(10, 0, 10); W.scene.add(obj);
    for (const o of obj.children[0].children) (o.worn = worn), (o.onBeforeRender = bind);
    W.game.fx.push({ kill: 'building', x: 1, y: 1 });
    assert.ok(D.FPRuins.fall(THREE, W.game, { obj, info: obj.userData, id: 5 }, terrain, null, { x: 10, z: 40 }));
    const r = D.FPRuins.stats().list[0];
    let n = 0;
    for (const root of [r.obj, r.grp]) root.traverse((o) => {
      if (!o.isMesh || !o.material.userData.bldg) return;
      n++;
      assert.ok(o.worn); assert.equal(o.onBeforeRender, bind);
    });
    assert.ok(n > 4);
  });

  it('ignores buildings removed without being destroyed', () => {
    assert.equal(destroy(world(), 1, 0, 'one', false), false);
  });

  it('keeps a bounded number and lets them expire', () => {
    const W = world();
    for (let i = 0; i < 12; i++) { destroy(W, i + 1, i * 3); run(0.6); }
    run(3);
    assert.equal(D.FPRuins.stats().count, D.FPRuins.KEEP);
    run(100);
    assert.equal(D.FPRuins.stats().count, 0);
  });

  it('clears the site when a new building goes up there, but not for a neighbour', () => {
    const W = world();
    W.game.buildings.push({ id: 50, type: 'concrete', tileX: 0, tileY: 0, tileW: 1, tileH: 1 });
    destroy(W, 1, 0);
    run(4);
    W.game.buildings.push({ id: 51, type: 'windtrap', tileX: 2, tileY: 0, tileW: 2, tileH: 2 });
    run(1);
    assert.equal(D.FPRuins.stats().count, 1);
    W.game.buildings.push({ id: 52, type: 'windtrap', tileX: 1, tileY: 1, tileW: 2, tileH: 2 });
    run(1);
    assert.equal(D.FPRuins.stats().count, 0);
  });
});
