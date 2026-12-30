'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'hulk', 'wounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, tpl, marks;
const hullOf = (o) => o.children[0].levels[0].object;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  if (D.FPNumbers.init) D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('combatTank', 'player');
  marks = D.FPWW1.numberSpots(tpl);
});

function tank(id) {
  const u = { id, hp: 100, hpMax: 100, x: 0, y: 0 };
  const game = { units: [u], projectiles: [], fx: [] };
  const obj = tpl.clone(true);
  new THREE.Scene().add(obj);
  const v = { obj, marks, info: obj.userData };
  const puffs = [];
  const fx = { fume: (x, y, z, k) => puffs.push(k) };
  const step = (n = 1, me = false) => { let r; for (let i = 0; i < n; i++) r = D.FPWounds.sync(game, u, v, 0.05, 20, me, fx); return r; };
  return { u, game, v, obj, puffs, step };
}

describe('battle damage on living tanks', () => {
  it('leaves an undamaged tank alone', () => {
    const T = tank(3);
    assert.equal(T.step(20), false);
    assert.equal(hullOf(T.obj).material, hullOf(tpl).material);
    assert.equal(T.puffs.length, 0);
  });

  it('adds strikes and smoke as health falls and clears them on repair', () => {
    const T = tank(4);
    T.step();
    T.u.hp = 90; T.step(40);
    const few = T.obj.wounds.R.hull.length;
    assert.ok(few >= 1);
    assert.equal(T.puffs.length, 0);
    T.u.hp = 20; T.step(40);
    assert.ok(T.obj.wounds.R.hull.length > few);
    assert.ok(T.puffs.length > 0 && Math.max(...T.puffs) > 0.5);
    assert.equal(hullOf(T.obj).geometry, hullOf(tpl).geometry);
    assert.equal(hullOf(T.obj).material.customProgramCacheKey(), hullOf(tpl).material.customProgramCacheKey());
    T.u.hp = 100; T.step();
    assert.equal(T.obj.wounds, null);
    assert.equal(hullOf(T.obj).material, hullOf(tpl).material);
  });

  it('keeps strikes off painted numbers and on the side the fire came from', () => {
    const T = tank(5);
    T.step();
    // Facing +x in the world with no turn: the right flank.
    T.game.projectiles.push({ id: 1, targetId: 5, x: 5, y: 0 });
    D.FPWounds.watch(T.game, 0.05);
    T.u.hp = 30; T.step();
    const W = T.obj.wounds;
    for (const w of W.R.hull) {
      assert.equal(w.s, 0);
      for (const K of W.S.keep) assert.ok(Math.hypot(K.w[0] - w.p[0], K.w[1] - w.p[1], K.w[2] - w.p[2]) > K.r);
    }
  });

  it('adds no smoke to the driven tank', () => {
    const T = tank(6);
    T.u.hp = 20;
    assert.equal(T.step(40, true), false);
    assert.equal(T.puffs.length, 0);
  });

  it('breaks the track on the sagging side and survives being wrecked', () => {
    const T = tank(7);
    T.step();
    T.u.trackHits = 2; T.u.hp = 70; T.step(5);
    const G = T.obj.wounds.hosts[0].U.G;
    assert.equal(G[0], -1);
    assert.ok(G[2] > 0);
    assert.equal(hullOf(T.obj).material.userData.wounds.wdG.value, G);
    D.FPWW1.wreck(T.obj);
    assert.equal(T.obj.wounds, null);
    assert.ok(D.FPHulk.make(THREE, T.obj, () => 0, 7));
  });
});
