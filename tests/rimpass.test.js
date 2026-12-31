'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'rimpass', 'footing', 'scatter', 'scrub', 'cmdterrain', 'airland', 'airrim']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, map, old, worn;
const N = 64, W = N * 10, CELL = 2.5, NX = N * 4 + 1;

function walled(edit) {
  const T = D.config.terrain, tiles = [], spiceAmount = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let t = x === 0 || y === 0 || x === N - 1 || y === N - 1 ? T.CLIFF : x > 20 && x < 30 && y < 12 ? T.ROCK : x > 35 && x < 42 && y > 50 ? T.SPICE : T.SAND;
    if (edit) t = edit(x, y, t);
    tiles.push(t);
    spiceAmount.push(t === T.SPICE ? 400 : 0);
  }
  return D.Map.createFromDef({ width: N, height: N, tiles, spiceAmount });
}
const build = (m, off) => { D.FPRimPass.off = !!off; try { return D.FPTerrain.build(THREE, m); } finally { D.FPRimPass.off = false; } };
const attrs = (t) => t.mesh.geometry.attributes;
const outerOf = (t) => t.group.children.find((c) => c.name === 'backdrop');

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
  map = walled();
  old = build(map, true);
  worn = build(map);
});

describe('sand passes through the tank view rim', () => {
  it('only takes rock away and leaves the field alone', () => {
    const a = attrs(old).position.array, b = attrs(worn).position.array;
    let sum0 = 0, sum1 = 0;
    for (let j = 0; j < NX; j++) for (let i = 0; i < NX; i++) {
      const k = j * NX + i, r = worn.rim.old[k], drop = a[k * 3 + 1] - b[k * 3 + 1];
      assert.ok(drop >= -1e-4 && drop <= r + 1e-4, `vertex ${i},${j} moved ${drop}`);
      if (Math.min(i, j, NX - 1 - i, NX - 1 - j) * CELL >= D.FPRimPass.BAND) {
        assert.equal(b[k * 3 + 1], a[k * 3 + 1]);
        for (let c = 0; c < 4; c++) assert.equal(attrs(worn).layers.array[k * 4 + c], attrs(old).layers.array[k * 4 + c]);
      }
      sum0 += r; sum1 += worn.rim.rock[k];
    }
    assert.ok(sum1 < sum0 * 0.6 && sum1 > sum0 * 0.07, `rock left ${sum1 / sum0}`);
  });

  it('opens wide passes and the corners, and keeps long low ridges', () => {
    const r = worn.rim.rock;
    let open = 0, all = 0;
    for (let i = 0; i < NX; i++) for (const k of [i, (NX - 1) * NX + i, i * NX, i * NX + NX - 1]) { all++; if (r[k] < 2) open++; }
    assert.ok(open / all > 0.35 && open / all < 0.85, `open ${open / all}`);
    for (const k of [0, NX - 1, (NX - 1) * NX, NX * NX - 1]) assert.equal(r[k], 0);
    for (const c of worn.rim.ridges) {
      assert.ok(c.s1 - c.s0 > 120, 'a ridge is long');
      assert.ok(c.tall <= D.FPRimPass.TALL);
      assert.ok(c.s1 - c.s0 > 10 * worn.rim.stats.top1, 'far longer than tall');
    }
  });

  it('puts no rock out on the plain', () => {
    const g = outerOf(worn).geometry, p = g.attributes.position.array, l = g.attributes.layers.array;
    for (let k = 0; k < p.length / 3; k++) {
      const x = p[k * 3], z = p[k * 3 + 2], d = Math.hypot(x - Math.min(W, Math.max(0, x)), z - Math.min(W, Math.max(0, z)));
      if (d >= D.FPRimPass.REACH) assert.equal(l[k * 4 + 1], 0);
      for (let c = 0; c < 4; c++) assert.ok(l[k * 4 + c] >= 0 && l[k * 4 + c] <= 1);
      assert.ok(g.attributes.apron.array[k * 3] >= 0 && g.attributes.apron.array[k * 3] <= 1);
      assert.ok(Number.isFinite(p[k * 3 + 1]));
      if (d > 0.01 && d < D.FPRimPass.REACH) {
        const was = old.heightAt(Math.min(W, Math.max(0, x)), Math.min(W, Math.max(0, z)));
        assert.ok(p[k * 3 + 1] <= Math.max(was, 12) + 1e-3);
      }
    }
  });

  it('stitches the outer desert to the map edge without gaps', () => {
    const g = outerOf(worn).geometry, p = g.attributes.position.array, n = g.attributes.normal.array, I = g.index.array;
    const ip = attrs(worn).position.array, inn = attrs(worn).normal.array;
    const seen = new Map();
    for (let k = 0; k < p.length / 3; k++) seen.set(p[k * 3] + ',' + p[k * 3 + 2], k);
    for (let j = 0; j < NX; j++) for (let i = 0; i < NX; i++) {
      if (i > 0 && j > 0 && i < NX - 1 && j < NX - 1) continue;
      const k = j * NX + i, v = seen.get(ip[k * 3] + ',' + ip[k * 3 + 2]);
      assert.ok(v !== undefined);
      assert.equal(p[v * 3 + 1], ip[k * 3 + 1]);
      assert.equal(n[v * 3 + 1], inn[k * 3 + 1]);
    }
    let area = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < I.length; k += 3) {
      const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
      const up = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
      assert.ok(up > 0, 'faces up');
      area += up / 2;
    }
    for (let k = 0; k < p.length; k += 3) { x0 = Math.min(x0, p[k]); x1 = Math.max(x1, p[k]); z0 = Math.min(z0, p[k + 2]); z1 = Math.max(z1, p[k + 2]); }
    assert.ok(Math.abs(area - ((x1 - x0) * (z1 - z0) - W * W)) < 5);
  });

  it('adds no mesh or material and keeps the simulation map', () => {
    assert.deepEqual(worn.group.children.map((c) => c.name), old.group.children.map((c) => c.name));
    assert.equal(outerOf(worn).material, worn.mesh.material);
    assert.ok(outerOf(worn).geometry.index.count < outerOf(old).geometry.index.count);
    assert.deepEqual(Array.from(map.tiles), Array.from(walled().tiles));
    assert.ok(!/ShaderMaterial|onBeforeCompile|Math\.random/.test(read('js/fp/rimpass.js')));
    for (const f of ['command', 'cmdterrain', 'flyover', 'airrim']) assert.ok(!read(`js/fp/${f}.js`).includes('FPRimPass'));
    assert.ok(read('index.html').includes('js/fp/rimpass.js'));
  });

  it('lets units and scrub follow the new ground', () => {
    assert.ok(Math.abs(worn.heightAt(0, 0) - worn.heightAt(-0.01, 0)) < 0.05);
    assert.ok(Math.abs(worn.heightAt(W / 2, 0) - worn.heightAt(W / 2, -0.01)) < 0.05);
    const G = worn.rim.reader(D.FPScatter.reader(worn));
    const rc = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3(), mesh = outerOf(worn);
    mesh.updateMatrixWorld(true);
    let out = 0;
    for (const cz of [-2, -6]) for (let c = 0; c < 40; c++) {
      const l = D.FPScrub.scrubCell(G, c, cz, null, D.FPScrub.tilesOf(map));
      for (let k = 0; k < l.length; k += D.FPScrub.STRIDE) {
        out++;
        rc.set(o.set(l[k], 100, l[k + 2]), down);
        assert.ok(Math.abs(l[k + 1] - rc.intersectObject(mesh)[0].point.y) < 0.06);
      }
    }
    assert.ok(out > 0);
  });

  it('survives reuse and harvested spice', () => {
    const m = walled(), t = build(m);
    const before = attrs(t).position.array.slice();
    m.spiceAmount.fill(0);
    assert.ok(D.FPTerrain.park(t, m));
    assert.equal(D.FPTerrain.reuse(THREE, m), t);
    assert.deepEqual(attrs(t).position.array, before);
    const l = outerOf(t).geometry.attributes.layers.array;
    for (let k = 2; k < l.length; k += 4) assert.equal(l[k], 0);
  });

  it('keeps ridges long on maps of any size', () => {
    for (const n of [16, 24, 32, 48, 64, 80, 96, 128]) {
      const l = D.FPRimPass.layout(n * 10, n * 10, () => true);
      for (let i = 0; i < l.length; i++) {
        const c = l[i];
        assert.ok(c.s0 > 0 && c.s1 < n * 10);
        assert.ok(c.s1 - c.s0 >= Math.min(149.9, n * 3), `${n}: ${c.s1 - c.s0}`);
        if (i && l[i - 1].side === c.side) assert.ok(c.s0 - l[i - 1].s1 >= Math.min(109.9, n * 1.4), 'a wide pass');
      }
    }
  });

  it('leaves maps with cliffs inside or without a rim alone', () => {
    assert.equal(build(walled((x, y, t) => (x === 30 && y === 30 ? D.config.terrain.CLIFF : t))).rim, null);
    assert.equal(build(walled((x, y, t) => (t === D.config.terrain.CLIFF ? D.config.terrain.SAND : t))).rim, null);
  });
});
