'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['escarp', 'cmdterrain', 'airland']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

const build = (W, H, rim) => D.AirLand.build(THREE, W, H, () => 2, () => rim, () => new THREE.MeshStandardMaterial(), D.CmdTerrain.util.blur);

function fakeGround(n, height) {
  const data = new Uint16Array(n * n * 4), g = new Uint8Array(n * n * 4).fill(255);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[(j * n + i) * 4] = THREE.DataUtils.toHalfFloat(height(i, j));
  const at = (x, z) => height(Math.min(n - 1, Math.floor((x + 100) / 1.25)), Math.min(n - 1, Math.floor((z + 100) / 1.25)));
  return { data, U: { tRel: { value: { image: { width: n, height: n, data } } }, tG: { value: { image: { data: g } } }, uField: { value: new THREE.Vector4(n, n, 10, 10) } },
    kit: { cliffDist: () => 20 }, heightAt: at, rideAt: at };
}

describe('country beyond the map in flight', () => {
  it('stands clear of the field on maps of any size', () => {
    for (const [W, H, rim] of [[640, 640, 1], [480, 800, 0]]) {
      const L = build(W, H, rim);
      assert.ok(L.group.children.length > 0 && L.group.children.length <= 8);
      let high = 0;
      for (const m of L.group.children) {
        assert.ok(!m.castShadow && !m.material.transparent);
        const P = m.geometry.attributes.position.array;
        for (let i = 0; i < P.length; i += 3) {
          const out = Math.hypot(Math.max(-P[i], P[i] - W, 0), Math.max(-P[i + 2], P[i + 2] - H, 0));
          assert.ok(out > D.AirLand.NEAR - 10, 'rock ' + out + ' m from the field');
          assert.ok(Number.isFinite(P[i + 1]));
          high = Math.max(high, P[i + 1]);
        }
      }
      assert.ok(high > 60);
    }
  });

  it('keeps the same layout for the same map', () => {
    assert.deepEqual(D.AirLand.layout(960, 960), D.AirLand.layout(960, 960));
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

describe('escarpment behind the rim in flight', () => {
  const out = (W, H, x, z) => { const a = Math.max(-x, x - W), b = Math.max(-z, z - H); return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b); };
  // A field ringed by a 12 m embankment.
  const bank = (W, H) => (x, z) => { const e = out(W, H, x, z); return e < -12 ? 0 : e < 0 ? e + 12 : e < 60 ? 12 : e < 90 ? 12 - ((e - 60) * 7) / 30 : 5; };
  const rimOf = (W, H, has) => D.AirLand.buildRim(THREE, W, H, bank(W, H), has, () => new THREE.MeshStandardMaterial(), D.CmdTerrain.util.blur, null);

  it('varies in height along the rim and stays off the field', () => {
    const W = 640, H = 640, R = rimOf(W, H, () => 1);
    assert.ok(R.group.children.length > 0 && R.group.children.length <= 8);
    for (const m of R.group.children) {
      assert.ok(!m.castShadow && !m.material.transparent);
      const P = m.geometry.attributes.position.array;
      for (let i = 0; i < P.length; i += 3) {
        assert.ok(Number.isFinite(P[i + 1]));
        assert.ok(out(W, H, P[i], P[i + 2]) > -14, 'rock over the field');
      }
    }
    const tops = [];
    for (let u = 20; u < W - 20; u += 20) { let t = 0; for (let e = 0; e < 200; e += 8) t = Math.max(t, R.heightAt(u, -e)); tops.push(t); }
    assert.ok(Math.max(...tops) > 25 && Math.max(...tops) - Math.min(...tops) > 10);
    assert.ok(Math.max(...tops) < 70);
  });

  it('leaves heights inside the map and the ground under its boulders alone', () => {
    const W = 480, H = 640, R = rimOf(W, H, () => 1), g = bank(W, H), ride = R.ride(g);
    for (let x = 0; x <= W; x += 5) for (const z of [0, 3, 10, 200, H]) assert.equal(ride(x, z), g(x, z));
    const { width, height, data } = R.tex.image, U = R.U.uRim.value, dec = THREE.DataUtils.fromHalfFloat;
    let cut = 0;
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const k = (j * width + i) * 4, e = out(W, H, U.x + (i + 0.5) / width / U.z, U.y + (j + 0.5) / height / U.w);
      if (dec(data[k]) > 0) { cut++; assert.ok(e > D.AirLand.RIM_KEEP); }
      if (dec(data[k + 2]) > 0.5) assert.ok(e > D.AirLand.RIM_KEEP);
    }
    assert.ok(cut > 0 && D.AirLand.RIM_KEEP > 12);
  });

  it('is absent where no cliffs bound the map', () => {
    assert.equal(rimOf(640, 640, () => 0), null);
    const R = rimOf(640, 640, (x) => (x > 320 ? 1 : 0));
    for (const m of R.group.children) {
      const P = m.geometry.attributes.position.array;
      for (let i = 0; i < P.length; i += 3) assert.ok(P[i] > 200);
    }
  });
});
