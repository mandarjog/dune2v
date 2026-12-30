'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'ruins.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'site.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'cmdruins.js'));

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
afterEach(() => { D.FPSite.clear(); D.FPRuins.clear(); D.CmdRuins.clear(); });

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

describe('building sites in the command view', () => {
  const over = (W, p, dt = 1) => { W.b.buildProgress = p; D.FPSite.frame(); return D.FPSite.overhead(THREE, W.b, W.v, dt, 1, null); };

  it('raises the walls in step with progress and leaves the tank view its own plan', () => {
    const G = world(0.3); at(G, 0.3);
    const tank = G.v.site.P, n = tank.members.length, r = tank.members[0].r;
    const W = world(0.1);
    assert.ok(over(W, 0.1));
    assert.notEqual(W.v.site.P, tank);
    assert.equal(tank.members.length, n); assert.equal(tank.members[0].r, r); assert.equal(tank.end, 0.87);
    assert.equal(W.lamp.visible, false);
    let y = top(W.wall), k = D.FPSite.share(W.v);
    for (const p of [0.3, 0.5, 0.7]) {
      over(W, p);
      assert.ok(top(W.wall) > y && D.FPSite.share(W.v) > k);
      assert.ok(W.v.site.W.n > 100 && W.v.site.W.n < W.v.site.W.cap);
      y = top(W.wall); k = D.FPSite.share(W.v);
    }
    over(W, 0.99);
    assert.equal(W.v.site.W.n, 0, 'nothing temporary is left just before completion');
    assert.equal(W.wall.geometry.drawRange.count, 36);
  });

  it('hands the model back before anything else reads it', () => {
    const W = world(0.5), src = W.wall.geometry;
    over(W, 0.5);
    W.b.buildProgress = 1; D.FPSite.frame();
    assert.equal(W.wall.geometry, src);
    assert.equal(W.lamp.visible, true);
    assert.equal(D.FPSite.stats().count, 0);
    assert.equal(over(W, 1), false);
  });

  it('spreads rebuilding over frames when many sites are open', () => {
    const all = Array.from({ length: 12 }, () => world(0.2));
    for (const W of all) over(W, 0.2);
    const c0 = D.FPSite.stats().cuts;
    D.FPSite.frame();
    for (const W of all) { W.b.buildProgress = 0.3; D.FPSite.overhead(THREE, W.b, W.v, 0.01, 1, null); }
    assert.equal(D.FPSite.stats().cuts, c0, 'waits its turn');
    for (let i = 0; i < 90; i++) { D.FPSite.frame(); for (const W of all) D.FPSite.overhead(THREE, W.b, W.v, 1 / 60, 1, null); }
    assert.ok(all.every((W) => W.v.site.p === 0.3));
  });

  it('dresses a borrowed tank-view site for the tactical map and gives it back as it was', () => {
    const W = world(0.4), other = new THREE.Scene();
    at(W, 0.4);
    const S = W.v.site, cut = W.wall.geometry, n = S.W.n, spots = S.spots.slice(), built = S.built;
    other.add(W.v.obj); D.FPSite.aloft(W.v);
    assert.equal(W.wall.geometry, cut);
    assert.ok(S.aloft.mesh.visible && !S.W.mesh.visible && S.aloft.n > 100);
    assert.ok(D.FPSite.share(W.v) < 1);
    W.scene.add(W.v.obj);
    assert.ok(!S.aloft.mesh.visible && S.W.mesh.visible && !S.over);
    assert.equal(S.W.n, n); assert.deepEqual(S.spots, spots); assert.equal(S.built, built);
    at(W, 1);
    assert.equal(W.v.obj.children.length, tpl.children.length);
  });

  it('collapses as far as it was built and frees its geometry', () => {
    const W = world(0.4);
    over(W, 0.4);
    const cut = W.wall.geometry;
    let freed = false; cut.addEventListener('dispose', () => (freed = true));
    const ctx = { game: { fx: [{ kill: 'building', x: 1, y: 1 }], buildings: [], units: [] }, parent: new THREE.Group(), ground: () => 0.3, fx: null };
    assert.ok(D.CmdRuins.fall(THREE, ctx, W.v));
    const r = D.CmdRuins.stats().list[0];
    assert.equal(W.wall.geometry, cut);
    assert.ok(!r.full && r.top < r.P.top * 0.7 && r.P.top > 8);
    for (let t = 0; t < 5; t += 0.05) D.CmdRuins.update(0.05);
    assert.ok(freed);
    assert.equal(D.FPSite.stats().count, 0);
  });
});
