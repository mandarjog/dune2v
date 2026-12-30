'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'scrub.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'scatter.js'));

const D = globalThis.Dune2;
const S = D.FPScrub;
let THREE, saved;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  saved = [D.FPAssets, D.FPRain];
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), mask: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, gravel: set, drock: set, rock: set, scrub: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
});
after(() => { [D.FPAssets, D.FPRain] = saved; });

/** 640 m square: sand in the west, rock in the east, spice in one corner, a cliff along the south. */
function ground() {
  const n = 256, geo = new THREE.PlaneGeometry(640, 640, n, n);
  geo.rotateX(-Math.PI / 2);
  geo.translate(320, 0, 320);
  const pos = geo.attributes.position, L = new Float32Array(pos.count * 4);
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), z = pos.getZ(k);
    pos.setY(k, Math.sin(x * 0.07) * 0.8 + Math.cos(z * 0.09) * 0.6);
    L[k * 4] = Math.max(0, Math.min(1, (x - 315) / 10));
    L[k * 4 + 1] = z > 620 ? 1 : 0;
    L[k * 4 + 2] = x <= 150 && z <= 150 ? 1 : 0;
    L[k * 4 + 3] = 0.5;
  }
  geo.setAttribute('layers', new THREE.BufferAttribute(L, 4));
  return { mesh: new THREE.Mesh(geo) };
}

function all(G, blocked) {
  const out = [];
  for (let cx = 0; cx < 40; cx++) for (let cz = 0; cz < 40; cz++) {
    const c = S.scrubCell(G, cx, cz, blocked);
    for (let i = 0; i < c.length; i += S.STRIDE) out.push(Array.from(c.subarray(i, i + S.STRIDE)));
  }
  return out;
}

describe('desert scrub', () => {
  it('grows in the same places every time', () => {
    const a = all(D.FPScatter.reader(ground())), b = all(D.FPScatter.reader(ground()));
    assert.ok(a.length > 300, 'clumps ' + a.length);
    assert.deepEqual(a, b);
  });

  it('stays low and sparse, off spice and cliffs, and thicker along the rock margin', () => {
    const G = D.FPScatter.reader(ground()), list = all(G);
    let cover = 0, margin = 0, open = 0;
    for (const [x, y, z, h, view, r] of list) {
      assert.ok(h > 0 && h <= S.TALLEST && Math.abs(r) <= 1.31);
      assert.ok(view >= 0 && view < S.TOPS.length);
      assert.ok(Math.abs(y - G.at(x, z).y) < 1e-3);
      assert.ok(!(x < 150 && z < 150) && z < 621);
      cover += Math.PI * r * r;
      if (z > 200 && z < 580) { if (Math.abs(x - 320) < 10) margin++; else if (x > 100 && x < 280) open++; }
    }
    assert.ok(cover < 640 * 640 * 0.03, 'cover ' + cover);
    assert.ok(margin > open / 9, `margin ${margin}, open ${open}`);
    assert.equal(all(G, () => true).length, 0);
  });

  it('leaves harvested spice ground bare', () => {
    const map = { width: 8, height: 8, tiles: new Uint8Array(64), spiceAmount: new Float32Array(64) };
    map.tiles[27] = D.config.terrain.SPICE; map.spiceAmount[27] = 400;
    assert.ok(S.tilesOf(map).bare(35, 35));
    map.tiles[27] = D.config.terrain.SAND; map.spiceAmount[27] = 0;
    assert.ok(S.tilesOf(map).bare(35, 35));
    assert.ok(!S.tilesOf(map).bare(75, 75));
  });

  it('shows only in ground frames, clear of buildings, and reaches farther through the sight', () => {
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(70, 1.6), sun = new THREE.DirectionalLight();
    sun.position.set(10, 5, 3);
    cam.position.set(320, 4, 600);
    cam.updateMatrixWorld();
    const t = ground(), game = { buildings: [{ id: 1, tileX: 30, tileY: 50, tileW: 4, tileH: 4 }] };
    const sc = D.FPScatter.create(THREE, scene, cam, sun);
    sc.show(t, game);
    const g = sc.scrub.plants.geometry, a = g.attributes.iPos.data.array, n = g.instanceCount;
    assert.ok(n > 20 && sc.group.visible);
    for (let i = 0; i < n * S.STRIDE; i += S.STRIDE) assert.ok(Math.abs(a[i] - 320) > 26 || Math.abs(a[i + 2] - 520) > 26);
    cam.fov = 18;
    sc.show(t, game);
    assert.ok(g.instanceCount > n);
    sc.hide();
    assert.equal(sc.group.visible, false);
  });

  it('ships its atlas', () => {
    for (const m of ['diff', 'mask']) assert.ok(fs.statSync(path.join(__dirname, '..', 'assets', 'fp', `scrub_${m}.jpg`)).size > 10000);
  });
});
