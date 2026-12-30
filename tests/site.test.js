'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'ruins.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'site.js'));

const D = globalThis.Dune2;
let THREE, tpl;

function mesh(geos, uvScale) {
  geos = geos.map((g) => g.toNonIndexed());
  const n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
  const A = { position: [new Float32Array(n * 3), 3], normal: [new Float32Array(n * 3), 3], uv: [new Float32Array(n * 2), 2], color: [new Float32Array(n * 3).fill(0.3), 3], bPart: [new Float32Array(n * 4), 4], bBox: [new Float32Array(n * 4), 4], bPlan: [new Float32Array(n * 4), 4] };
  let o = 0;
  geos.forEach((g, i) => {
    g.computeBoundingBox();
    const c = g.attributes.position.count, bb = g.boundingBox;
    A.position[0].set(g.attributes.position.array, o * 3);
    A.normal[0].set(g.attributes.normal.array, o * 3);
    for (let k = o; k < o + c; k++) { A.bPart[0].set([bb.min.y, bb.max.y, 0.1 + i * 0.2, 0], k * 4); A.bBox[0].set([0, 0, 5, 5], k * 4); }
    o += c;
  });
  const geo = new THREE.BufferGeometry();
  for (const k in A) geo.setAttribute(k, new THREE.BufferAttribute(...A[k]));
  const mat = new THREE.MeshStandardMaterial();
  mat.userData = { bldg: true, kind: 0, uvScale };
  return new THREE.Mesh(geo, mat);
}

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  tpl = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  body.add(mesh([new THREE.BoxGeometry(19.4, 2.8, 19.4).translate(0, -0.6, 0)], 5.5), mesh([new THREE.BoxGeometry(12, 8, 12).translate(0, 4.8, 0)], 4.5));
  body.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.MeshBasicMaterial()));
  const t = new THREE.Group(); t.name = 'turret'; t.position.y = 8.8;
  t.add(mesh([new THREE.BoxGeometry(3, 1.5, 3).translate(0, 0.75, 0)], 4.5));
  tpl.add(t, body);
  tpl.userData = { height: 10 };
});
afterEach(() => { D.FPSite.clear(); D.FPRuins.clear(); });

function world(p) {
  const scene = new THREE.Scene(), obj = tpl.clone(true);
  obj.position.set(10, 0, 10); scene.add(obj);
  const body = obj.getObjectByName('body');
  return { scene, v: { obj, info: obj.userData, id: 1, shadow: true }, b: { type: 'windtrap', buildProgress: p }, wall: body.children[1], slab: body.children[0], lamp: body.children[2], head: obj.getObjectByName('turret').children[0] };
}
const top = (m) => { const p = m.geometry.attributes.position.array; let y = -1e9; for (let i = 0; i < m.geometry.drawRange.count; i++) y = Math.max(y, p[i * 3 + 1]); return y; };
const at = (W, p) => { W.b.buildProgress = p; return D.FPSite.sync(THREE, W.b, W.v, 1, 30, null); };

describe('building sites', () => {
  it('raises the walls from a full foundation without touching the shared model', () => {
    const shared = tpl.getObjectByName('body').children[1].geometry, was = shared.attributes.position.array.slice();
    const W = world(0.2);
    assert.ok(at(W, 0.2));
    assert.notEqual(W.wall.geometry, shared);
    assert.equal(W.slab.geometry.drawRange.count, 36);
    assert.equal(W.head.geometry.drawRange.count, 0);
    assert.equal(W.lamp.visible, false);
    assert.ok(W.v.obj.getObjectByName('site').geometry.drawRange.count > 100);
    const low = top(W.wall);
    at(W, 0.5);
    assert.ok(low > 1 && top(W.wall) > low + 1 && top(W.wall) < 8.8);
    at(W, 0.2);
    assert.ok(Math.abs(top(W.wall) - low) < 1e-4, 'can go back');
    assert.deepEqual(shared.attributes.position.array, was);
  });

  it('hands the finished building back untouched', () => {
    const W = world(0.5), src = W.wall.geometry;
    at(W, 0.5);
    assert.equal(at(W, 1), false);
    assert.equal(W.wall.geometry, src);
    assert.equal(W.lamp.visible, true);
    assert.equal(W.v.obj.children.length, tpl.children.length);
    assert.equal(D.FPSite.stats().count, 0);
    at(W, 0.4); D.FPSite.clear();
    assert.equal(W.wall.geometry, src);
  });

  it('shows the plain model while the command map borrows it', () => {
    const W = world(0.5), src = W.wall.geometry, other = new THREE.Scene();
    at(W, 0.5);
    other.add(W.v.obj);
    assert.equal(W.wall.geometry, src);
    assert.equal(W.v.obj.getObjectByName('site').visible, false);
    W.scene.add(W.v.obj);
    assert.notEqual(W.wall.geometry, src);
  });

  it('falls as far as it was built', () => {
    const W = world(0.4);
    at(W, 0.4);
    const cut = W.wall.geometry;
    let freed = false; cut.addEventListener('dispose', () => (freed = true));
    const game = { fx: [{ kill: 'building', x: 1, y: 1 }], buildings: [] };
    assert.ok(D.FPRuins.fall(THREE, game, W.v, { heightAt: () => 0.3 }, null, { x: 10, z: 40 }));
    const r = D.FPRuins.stats().list[0];
    assert.equal(W.wall.geometry, cut);
    assert.ok(r.top < 8);
    for (let t = 0; t < 5; t += 0.05) D.FPRuins.update(0.05);
    assert.ok(freed);
    assert.equal(D.FPSite.stats().count, 0);
  });
});
