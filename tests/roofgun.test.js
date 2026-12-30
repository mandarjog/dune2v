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

describe('commander roof gun', () => {
  for (const type of ['siegeTank', 'combatTank']) {
    it(`the Harkonnen ${type} barrel swings clear of its own hull`, () => {
      const o = D.FPWW1.build(type, 'enemy', true);
      o.updateMatrixWorld(true);
      const hull = hullOf(o), t = o.getObjectByName('turret');
      const len = -t.getObjectByName('muzzle').position.z;
      const rc = new THREE.Raycaster();
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2, dx = Math.sin(a), dz = -Math.cos(a);
        for (const dy of [0.3, 0.38, 0.46]) {
          rc.set(new THREE.Vector3(t.position.x, t.position.y + dy, t.position.z), new THREE.Vector3(dx, 0, dz));
          rc.far = len + 0.3;
          assert.equal(rc.intersectObject(hull, false).length, 0, `barrel hits the hull at ${i * 10} degrees`);
        }
      }
    });
  }
});
