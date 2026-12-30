'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['cmdterrain', 'airland']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });


function fakeGround(n, height) {
  const data = new Uint16Array(n * n * 4), g = new Uint8Array(n * n * 4).fill(255);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[(j * n + i) * 4] = THREE.DataUtils.toHalfFloat(height(i, j));
  const at = (x, z) => height(Math.min(n - 1, Math.floor((x + 100) / 1.25)), Math.min(n - 1, Math.floor((z + 100) / 1.25)));
  return { data, U: { tRel: { value: { image: { width: n, height: n, data } } }, tG: { value: { image: { data: g } } }, uField: { value: new THREE.Vector4(n, n, 10, 10) } },
    kit: { cliffDist: () => 20 }, heightAt: at, rideAt: at };
}

describe('country beyond the map in flight', () => {
  it('raises no modelled bluffs in front of the ranges', () => {
    assert.ok(D.AirLand.RANGE_GLSL.includes('rRange'));
    assert.equal(D.AirLand.build, undefined);
    assert.equal(D.AirLand.buildRim, undefined);
  });

  it('lowers the foot of the ranges as the craft climbs', () => {
    assert.equal(D.AirLand.dip(0) + 0, 0);
    assert.ok(D.AirLand.dip(100) < D.AirLand.dip(30) && D.AirLand.dip(260) < D.AirLand.dip(100));
  });

  it('brings a runaway cliff down without touching the shared ground', () => {
    const util = D.CmdTerrain.util;
    assert.equal(D.AirLand.tame(THREE, fakeGround(200, () => 12), util), null);
    const g = fakeGround(240, (i, j) => (i > 180 && j > 180 ? 120 : 10));
    const copy = g.data.slice();
    const t = D.AirLand.tame(THREE, g, util);
    assert.deepEqual(g.data, copy);
    const x = 210 * 1.25 - 100;
    assert.ok(t.heightAt(x, x) < 20 && t.rideAt(x, x) < 20);
    assert.equal(t.heightAt(-90, -90), 10);
  });
});
