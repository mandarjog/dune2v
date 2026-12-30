'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
const hullOf = (o) => o.children[0].levels[0].object;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
});

const shape = (m) => {
  const out = [];
  m.traverse((o) => {
    out.push([o.type, o.name, o.position.toArray(), o.children.length, o.userData]);
    if (o.isMesh) for (const k in o.geometry.attributes) out.push(k, Buffer.from(o.geometry.attributes[k].array.buffer).toString('base64'));
  });
  return out;
};

describe('vehicle models built a little at a time', () => {
  it('match models built at once, whether finished early or not', () => {
    const now = shape(D.FPWW1.build('combatTank', 'player', true));
    let steps = 0;
    while (!D.FPWW1.prepare('combatTank', 'player', true, 0.5)) steps++;
    assert.ok(steps > 5);
    const later = D.FPWW1.build('combatTank', 'player', true);
    assert.deepEqual(shape(later), now);
    assert.ok(D.FPWW1.numberSpots(later).length >= 3);

    const plain = shape(D.FPWW1.build('quad', 'enemy'));
    for (let i = 0; i < 4; i++) assert.equal(D.FPWW1.prepare('quad', 'enemy', false, 0), false);
    assert.deepEqual(shape(D.FPWW1.build('quad', 'enemy')), plain);
  });

  it('finds the same number spots when another search runs in between', () => {
    const a = D.FPWW1.buildFar('trike', 'player'), b = D.FPWW1.buildFar('harvester', 'player');
    const src = (m) => () => {
      m.updateMatrixWorld(true);
      const parts = [];
      m.traverse((o) => o.isMesh && parts.push({ geo: o.geometry, m: o.matrixWorld.clone(), grade: D.FPNumbers.armorGrade }));
      return { parts };
    };
    const flat = (s) => s.map((q) => [q.side, q.w, q.h, q.m.elements]);
    const want = flat(D.FPNumbers.tank('test-a', a.userData, src(a)));
    let i = 0;
    while (!D.FPNumbers.prepare('test-b', a.userData, src(a), 0)) D.FPNumbers.prepare('test-c', b.userData, src(b), 0), i++;
    assert.ok(i > 5);
    assert.deepEqual(flat(D.FPNumbers.tank('test-b', a.userData, src(a))), want);
  });
});
