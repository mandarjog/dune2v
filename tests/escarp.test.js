'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'escarp']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
});

function makeMap(rimmed) {
  const T = D.config.terrain, w = 40, h = 40, tiles = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) tiles.push(rimmed && (x === 0 || y === 0 || x === w - 1 || y === h - 1) ? T.CLIFF : T.SAND);
  return D.Map.createFromDef({ width: w, height: h, tiles });
}
const scarps = (t) => t.group.children.filter((o) => o.name === 'escarp');

describe('escarpments beyond the rim', () => {
  it('stand outside the field or on its rim of cliff, and leave the ground as it was', () => {
    const map = makeMap(true), W = 400;
    const E = D.FPEscarp;
    D.FPEscarp = null;
    const plain = D.FPTerrain.build(THREE, map);
    D.FPEscarp = E;
    const t = D.FPTerrain.build(THREE, map);
    assert.deepEqual(t.mesh.geometry.attributes.position.array, plain.mesh.geometry.attributes.position.array);
    const list = scarps(t);
    assert.ok(list.length > 0);
    let high = 0;
    for (const m of list) {
      const P = m.geometry.attributes.position.array;
      assert.ok(!m.castShadow);
      for (let i = 0; i < P.length; i += 3) {
        const out = Math.max(-P[i], P[i] - W, -P[i + 2], P[i + 2] - W);
        assert.ok(out >= -D.FPFrame.TILE - 0.01, 'reaches ' + -out + ' m into the field');
        assert.ok(Number.isFinite(P[i + 1]));
        high = Math.max(high, P[i + 1]);
      }
    }
    assert.ok(high > 25);
  });

  it('are absent where the rim is open', () => {
    assert.equal(scarps(D.FPTerrain.build(THREE, makeMap(false))).length, 0);
  });

  it('survive the terrain being kept between visits', () => {
    const map = makeMap(true), t = D.FPTerrain.reuse(THREE, map), n = scarps(t).length;
    assert.ok(D.FPTerrain.park(t, map));
    assert.equal(scarps(D.FPTerrain.reuse(THREE, map)).length, n);
    assert.ok(fs.statSync(path.join(__dirname, '..', 'assets', 'fp', 'crag_nor.jpg')).size < 3e6);
  });
});
