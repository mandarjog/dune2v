'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'footing', 'scatter']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
});

/** Rock in the west, a cliff in one corner, spice in the east. */
function makeMap(shift = 0) {
  const T = D.config.terrain, w = 24, h = 24, tiles = [], spiceAmount = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = x < 4 && y < 4 ? T.CLIFF : x < 12 + shift ? T.ROCK : x > 15 ? T.SPICE : y > 18 ? T.DUNE : T.SAND;
    tiles.push(t);
    spiceAmount.push(t === T.SPICE ? 400 : 0);
  }
  return D.Map.createFromDef({ width: w, height: h, tiles, spiceAmount });
}

const digest = (a) => crypto.createHash('sha1').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');

function snapshot(t) {
  return t.group.children.map((c) => ({
    name: c.name, visible: c.visible, color: c.material.color.toArray(), rough: c.material.roughness,
    attrs: Object.fromEntries(Object.entries(c.geometry.attributes).map(([k, a]) => [k, digest(a.array)])),
    inst: c.instanceMatrix ? digest(c.instanceMatrix.array) : null,
  }));
}

function freed(t) {
  const f = { n: 0 };
  t.mesh.geometry.addEventListener('dispose', () => f.n++);
  return f;
}

describe('ground terrain kept between visits', () => {
  it('comes back exactly as a new build would be after changes made while away', () => {
    const map = makeMap(), t = D.FPTerrain.reuse(THREE, map);
    t.refreshSpice();
    t.clearStones(60, 120, 30, 40);
    t.soak(1);
    assert.notDeepEqual(snapshot(t), snapshot(D.FPTerrain.build(THREE, map)));
    assert.equal(D.FPTerrain.park(t, map), true);
    for (let y = 0; y < 24; y++) for (let x = 16; x < 24; x++) D.Map.setSpice(map, x, y, y < 12 ? 0 : 120);
    const again = D.FPTerrain.reuse(THREE, map);
    assert.ok(again === t);
    const fresh = D.FPTerrain.build(THREE, map);
    assert.deepEqual(snapshot(again), snapshot(fresh));
    for (const g of [again, fresh]) {
      g.clearStones(40, 150, 15, 15);
      g.refreshSpice();
      D.Map.setSpice(map, 20, 20, 500);
      g.refreshSpice();
      D.Map.setSpice(map, 20, 20, 120);
      g.soak(0.5);
    }
    assert.deepEqual(snapshot(again), snapshot(fresh));
  });

  it('lays loose stones out again when harvested ground gains one', () => {
    const T = D.config.terrain;
    let found = 0;
    for (let y = 1; y < 23; y++) for (let x = 1; x < 23; x++) {
      let h = (x * 3 * 374761393 + y * 7 * 668265263) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      if (((h ^ (h >>> 16)) >>> 0) / 4294967296 >= 0.004) continue;
      const map = makeMap();
      map.tiles.fill(T.SPICE);
      for (let i = 0; i < 24 * 24; i++) if (i % 24 > 18 && i !== y * 24 + x) map.tiles[i] = T.ROCK;
      const t = D.FPTerrain.reuse(THREE, map);
      t.clearStones(120, 120, 200, 200);
      D.FPTerrain.park(t, map);
      D.Map.setTile(map, x, y, T.SAND);
      assert.ok(D.FPTerrain.reuse(THREE, map) === t);
      assert.deepEqual(snapshot(t), snapshot(D.FPTerrain.build(THREE, map)));
      found++;
    }
    assert.ok(found > 0);
  });

  it('is rebuilt when a tile changes in a way that shows', () => {
    const T = D.config.terrain;
    for (const [x, y, to] of [[6, 10, T.SAND], [14, 10, T.DUNE], [14, 10, T.CLIFF], [14, 10, T.ROCK]]) {
      const map = makeMap(), t = D.FPTerrain.reuse(THREE, map), f = freed(t);
      D.FPTerrain.park(t, map);
      D.Map.setTile(map, x, y, to);
      const again = D.FPTerrain.reuse(THREE, map);
      assert.ok(again !== t);
      assert.equal(f.n, 1);
      assert.deepEqual(snapshot(again), snapshot(D.FPTerrain.build(THREE, map)));
    }
  });

  it('is freed when another game begins, and leaves other views\' ground alone', () => {
    const a = makeMap(), b = makeMap(2), other = { group: new THREE.Group() };
    let t = D.FPTerrain.reuse(THREE, a), f = freed(t);
    assert.equal(D.FPTerrain.park(t, a), true);
    assert.equal(D.FPTerrain.park(null, b), false);
    assert.equal(f.n, 1);
    assert.equal(D.FPTerrain.park(other, b), false);
    t = D.FPTerrain.reuse(THREE, a); f = freed(t);
    assert.equal(D.FPTerrain.park(t, b), false);
    D.FPTerrain.park(t, a);
    const u = D.FPTerrain.reuse(THREE, b);
    assert.ok(u !== t);
    assert.equal(f.n, 1);
    assert.deepEqual(snapshot(u), snapshot(D.FPTerrain.build(THREE, b)));
  });

  it('lays banks and scattered stones out afresh', () => {
    const map = makeMap(), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight();
    sun.position.set(10, 5, 3);
    cam.position.set(140, 3, 120);
    cam.updateMatrixWorld();
    const views = new Map(), b = { id: 1, type: 'windtrap', tileX: 15, tileY: 10, tileW: 2, tileH: 2, buildProgress: 1 };
    const obj = new THREE.Group();
    obj.position.set(160, 1, 110);
    views.set(1, { obj });
    const game = { map, buildings: [b] };
    const lay = (t) => {
      D.FPFooting.sync(THREE, game, t, views);
      D.FPScatter.show(THREE, scene, cam, sun, t, game);
      const g = D.FPScatter.live.stones.geometry;
      return { banks: snapshot(t), stones: digest(g.attributes.iPos.data.array.subarray(0, g.instanceCount * D.FPScatter.STRIDE)) };
    };
    const t = D.FPTerrain.reuse(THREE, map);
    const was = lay(t);
    D.FPTerrain.park(t, map);
    D.Map.setSpice(map, 16, 12, 380); // too little to be noticed during one visit
    cam.position.x += 1;
    cam.updateMatrixWorld();
    assert.equal(D.FPTerrain.reuse(THREE, map), t);
    const now = lay(t);
    assert.notDeepEqual(now, was);
    assert.deepEqual(now, lay(D.FPTerrain.build(THREE, map)));
  });
});
