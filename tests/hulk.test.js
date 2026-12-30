'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'hulk']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
const hullOf = (o) => o.children[0].levels[0].object;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
});

describe('damaged wreck hulls', () => {
  it('breaks the tracks and armor of a wreck and leaves live hulls whole', () => {
    const scene = new THREE.Scene();
    const tpl = D.FPWW1.build('combatTank', 'player');
    const whole = hullOf(tpl).geometry;
    const a = tpl.clone(true), b = tpl.clone(true);
    scene.add(a, b);
    const ground = (x) => 0.3 + x * 0.02;
    const r = D.FPHulk.make(THREE, a, ground, 5);
    assert.ok(r.thrown > 0 && r.holes > 0);
    assert.notEqual(hullOf(a).geometry, whole);
    assert.equal(hullOf(tpl).geometry, whole);
    const g = hullOf(a).geometry;
    for (const k of ['position', 'normal']) assert.ok(g.attributes[k].array.every(Number.isFinite));
    assert.equal(hullOf(a).children.length, 0);
    // What lies around the hull stays low and close, so the wreck's footprint still matches its collision.
    const P = g.attributes.position.array, box = whole.boundingBox;
    assert.ok(P.length > r.from * 3);
    for (let i = r.from * 3; i < P.length; i += 3) {
      assert.ok(P[i + 1] - ground(P[i]) < 0.6);
      assert.ok(Math.abs(P[i]) < box.max.x + 2.6 && P[i + 2] > box.min.z - 2.6 && P[i + 2] < box.max.z + 2.6);
    }
    // The same seed gives the same damage.
    const r2 = D.FPHulk.make(THREE, b, ground, 5);
    assert.equal(r2.from, r.from);
    let freed = false;
    g.addEventListener('dispose', () => (freed = true));
    scene.remove(a);
    D.FPHulk.sweep();
    assert.ok(freed && r2);
  });
});
