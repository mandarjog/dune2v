'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'hulk', 'spicedust', 'gather']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2, G = D.FPGather, A = D.FPSpiceDust;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, root;
const models = new Map();
const hullOf = (o) => o.children[0].levels[0].object;
const gear = (W) => hullOf(W.obj).material.userData.runGear.value;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  G.init(THREE);
  root = new THREE.Group();
});

function world(seat = 'player', state = 'harvest', driven = false) {
  if (!models.has(seat)) models.set(seat, D.FPWW1.build('harvester', seat, false));
  const obj = models.get(seat).clone(true);
  obj.position.set(200, 0, 200);
  root.add(obj);
  D.FPWW1.vary(obj, 7);
  const u = { id: 7, type: 'harvester', owner: seat, hp: 100, x: 20, y: 20, cargo: 350, cargoMax: 700, harvest: { state, tileX: 21, tileY: 20 } };
  const v = { u, obj, info: obj.userData, driven, hull: 0 };
  const W = { u, v, obj, game: { units: [u], buildings: [] }, views: new Map([[u.id, v]]), eye: { x: 200, y: 4.5, z: 180 } };
  W.run = (sec, on = true) => { for (let i = 0; i < Math.max(1, Math.round(sec * 30)); i++) G.sync(THREE, W.game, W.views, 1 / 30, W.eye, on); };
  W.end = () => root.remove(obj);
  return W;
}

describe('gathering gear of harvesters', () => {
  it('loads right after the spice dust and runs in the tank view alone', () => {
    const html = read('index.html');
    assert.match(html, /js\/fp\/spicedust\.js"><\/script>\s*<script src="js\/fp\/gather\.js">/);
    assert.ok(read('js/fp/view.js').includes('if (!cmd && D.FPGather) D.FPGather.sync(THREE, game, units, dt, camera.position, !st.flight);'));
    assert.ok(A.VERT.indexOf('iD.x < -10.5') < A.VERT.indexOf('iD.x < -9.5') && A.VERT.includes('iD.x < -10.5'));
    assert.ok(A.FRAG.includes('vD.x < -10.5'));
    assert.notEqual(G.finish('} else if (kind < 5.5) {'), '} else if (kind < 5.5) {');
    assert.ok(read('js/fp/armor.js').includes('} else if (kind < 5.5) {'));
    assert.ok(read('js/fp/armor.js').includes('D.FPGather.RUN_BODY'));
  });

  it('fits every nation its own gear without touching the shared model', () => {
    const seen = new Set();
    for (const seat of ['player', 'enemy', 'p2']) {
      const W = world(seat), src = hullOf(W.obj).geometry, n = src.attributes.position.count, kids = W.obj.children.length;
      W.run(0.1);
      const R = W.v.gather;
      assert.ok(R, seat);
      seen.add(R.B.id);
      assert.equal(hullOf(W.obj).geometry, R.B.hi);
      assert.equal(hullOf(models.get(seat)).geometry, src);
      assert.equal(src.attributes.position.count, n);
      assert.equal(W.obj.children.length, kids, 'no extra draw calls');
      for (const g of [R.B.hi, R.B.lo]) {
        for (const k of ['position', 'normal']) assert.ok(g.attributes[k].array.every(Number.isFinite), `${R.B.id} ${k}`);
        const codes = new Set(g.attributes.run.array.filter((q, i) => i % 4 === 3));
        for (const c of [3, 4, 6]) assert.ok(codes.has(c), `${R.B.id} code ${c}`);
      }
      assert.ok(R.B.tris < 14000, `${R.B.tris} triangles`);
      assert.equal(W.obj.children[0].levels[1].object.material, hullOf(W.obj).material);
      const g0 = gear(W).x; W.run(0.5);
      assert.notEqual(gear(W).x, g0, 'the drum turns');
      W.end();
      assert.equal((G.sync(THREE, { units: [] }, new Map(), 0, W.eye, true), G.stats().rigs), 0);
    }
    assert.equal(seen.size, 3);
  });

  it('leaves a driven harvester and the flight view alone', () => {
    const W = world('player', 'harvest', true);
    W.run(0.2);
    assert.ok(!W.v.gather);
    W.end();
    const F = world();
    const src = hullOf(F.obj).geometry;
    F.run(0.1);
    F.run(0.1, false);
    assert.equal(hullOf(F.obj).geometry, src);
    assert.notEqual(F.obj.children[0].levels[1].object.material, hullOf(F.obj).material);
    F.end();
  });

  it('idles through short stops and stows smoothly afterwards', () => {
    const W = world('player', 'moveToSpice');
    W.run(0.1);
    const S = W.v.gather.S;
    assert.equal(S.down, 0);
    W.u.harvest.state = 'harvest';
    W.run(4);
    assert.ok(S.down === 1 && S.spin === 1 && S.feed === 1);
    W.u.harvest.state = 'moveToSpice';
    W.run(5);
    assert.equal(S.down, 1, 'stays down on the way to the next tile');
    assert.ok(S.spin > 0.2 && S.spin < 0.6 && S.feed === 0);
    W.u.harvest.state = 'moveToRefinery';
    let last = S.down, worst = 0;
    for (let i = 0; i < 150; i++) { W.run(1 / 30); worst = Math.max(worst, Math.abs(S.down - last)); last = S.down; }
    assert.ok(S.down === 0 && S.spin === 0);
    assert.ok(worst < 0.03);
    W.end();
  });

  it('shows how full the harvester is', () => {
    const W = world();
    W.run(0.1);
    const R = W.v.gather, rest = R.B.Ld.base * R.B.rest[0] + R.B.rest[1], y = () => rest * gear(W).z + gear(W).w;
    const half = y();
    W.u.cargo = 700; W.run(2);
    assert.ok(y() > half + 0.1);
    W.u.cargo = 0; W.run(3);
    assert.ok(y() < rest - 0.2, 'an empty hold shows its floor');
    W.end();
  });

  it('leaves the head on the wreck, charred', () => {
    const W = world();
    W.run(0.1);
    const R = W.v.gather;
    W.game.units.length = 0; W.views.clear();
    D.FPWW1.wreck(W.obj);
    W.run(0.1);
    assert.ok(R.dead);
    assert.equal(hullOf(W.obj).geometry, R.B.dead);
    assert.ok(!hullOf(W.obj).material.userData.runGear, 'charred');
    const codes = new Set(R.B.dead.attributes.run.array.filter((q, i) => i % 4 === 3));
    assert.ok(codes.has(3) && !codes.has(6));
    W.end();
  });

  it('draws streams of spice into the intake within budget', () => {
    const W = world();
    W.run(0.1);
    const out = [], tint = () => ({ dust: [0.7, 0.3, 0.13], dust2: [0.7, 0.3, 0.13], grain: [0.7, 0.2, 0.08] });
    const S = A.create({ wind: { x: 1, z: 2 }, budget: () => 1, out, tint, groundAt: () => 0, kindAt: () => 'spice', sun: { x: 0.68 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 } });
    S.sync(W.game, W.views, 1 / 30, W.eye, null);
    S.update(1 / 30, W.eye);
    const mine = out.filter((c) => c.gather);
    assert.ok(mine.length > 40 && mine.length <= G.MOST, `${mine.length}`);
    assert.ok(mine.every((c) => c.fuel && c.spice && Number.isFinite(c.x + c.y + c.z + c.ax + c.a + c.key)));
    const mouth = new THREE.Vector3(0, 0.5, W.v.gather.B.mouth[0]).applyMatrix4(W.obj.matrixWorld);
    const low = mine.filter((c) => c.mode === 1);
    const inward = low.filter((c) => (mouth.x - c.x) * c.ax + (mouth.z - c.z) * c.az > 0);
    assert.ok(inward.length > low.length * 0.8);
    const arr = { iPos: new Float32Array(3) };
    for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iCol']) arr[k] = new Float32Array(4);
    A.put(mine[0], 0, arr);
    assert.equal(arr.iD[0], -11);
    W.end();
  });
});
