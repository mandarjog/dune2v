'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
});

describe('running tracks', () => {
  it('carries the links forward over the top and back along the ground', () => {
    const L = D.FPArmor.loop(D.FPArmor.wrap([[-2, 0.5, 0.4], [2, 0.5, 0.4]]));
    let top = 0, low = 0;
    for (let s = 0; s < L.total; s += 0.1) {
      const [z, y, dz] = L.sample(s);
      if (Math.abs(z) > 1.5) continue;
      // Models face -z.
      if (y > 0.5) (top++, assert.ok(dz < -0.99));
      else (low++, assert.ok(dz > 0.99));
    }
    assert.ok(top > 10 && low > 10);
  });
});

describe('painted numbers', () => {
  it('finds small, black, outward-facing numbers on every tank', () => {
    for (const owner of ['player', 'enemy', 'p2']) for (const type of Object.keys(D.config.units)) {
      if (!D.FPWW1.has(type)) continue;
      const m = D.FPWW1.buildFar(type, owner);
      m.updateMatrixWorld(true);
      const parts = [];
      m.traverse((o) => o.isMesh && parts.push({ geo: o.geometry, m: o.matrixWorld.clone(), grade: D.FPNumbers.armorGrade }));
      const spots = D.FPNumbers.tank(owner + type, m.userData, () => ({ parts }));
      for (const side of ['left', 'right', 'top']) assert.ok(spots.some((s) => s.side === side), owner + ' ' + type + ' ' + side);
      for (const s of spots) {
        const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), at = new THREE.Vector3().setFromMatrixPosition(s.m);
        s.m.extractBasis(x, y, z);
        assert.ok(s.black && s.h <= 0.3 && s.h >= 0.1, owner + ' ' + type + ' size ' + s.h);
        assert.ok(new THREE.Vector3().crossVectors(x, y).dot(z) > 0.99);
        if (s.side === 'top') assert.ok(z.y > 0.6);
        else assert.ok(y.y > 0.6);
        if (s.side === 'right') assert.ok(z.x > 0.6 && at.x > 0 && x.z < -0.6); // seen from +x, text runs toward -z
        if (s.side === 'left') assert.ok(z.x < -0.6 && at.x < 0 && x.z > 0.6);
      }
    }
  });

  it('puts white numbers low on the walls of a building, twice a person\'s height up', () => {
    const on = (h) => {
      const geo = new THREE.BoxGeometry(16, h, 14).toNonIndexed().translate(0, 0.8 + h / 2, 0);
      return D.FPNumbers.spots('b' + h, () => D.FPNumbers.building(20, 20, 0.3, 0.8, [{ geo, grade: () => 1 }]));
    };
    const spots = on(12);
    assert.deepEqual(spots.map((s) => s.side).sort(), ['back', 'front', 'left', 'right']);
    for (const s of spots) {
      const y = s.m.elements[13] - 0.3;
      assert.ok(!s.black && s.h <= 0.7);
      assert.ok(Math.abs(y - 3.6) < 0.3, s.side + ' at ' + y);
    }
    // A wall too low for that keeps its number, as high as it fits.
    const low = on(2.6);
    assert.equal(low.length, 4);
    for (const s of low) assert.ok(s.m.elements[13] > 2.5 && s.m.elements[13] < 3.4);
  });
});

describe('tank cockpit', () => {
  require(path.join(__dirname, '..', 'js', 'fp', 'cabin.js'));
  const C = D.FPCabin;
  it('lets the eye roam a little, then swings after it and keeps the aim inside the port', () => {
    for (const nation of ['usa', 'ger', 'uk']) {
      const [l, r, u, d] = C.PORTS[nation];
      const s = C.follow({ yaw: null }, C.PORTS[nation], 1, -0.04, 0.016);
      assert.equal(s.yaw, 1);
      C.follow(s, C.PORTS[nation], 1.05, -0.04, 0.016);
      assert.equal(s.yaw, 1);
      for (const [look, pitch] of [[4, 0.3], [-3, -0.4], [9, 0]]) for (let i = 0; i < 60; i++) {
        C.follow(s, C.PORTS[nation], look, pitch, 0.016);
        assert.ok(look - s.yaw > -l && look - s.yaw < r);
        assert.ok(pitch - s.pitch > -d && pitch - s.pitch < u);
      }
      assert.ok(Math.abs(9 - s.yaw) < r * 0.5);
    }
  });
});
