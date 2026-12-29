'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'scatter.js'));

const D = globalThis.Dune2;
const S = D.FPScatter;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, gravel: set, drock: set, rock: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
});

/** 400 m square: sand on the west half, rock on the east, spice in one corner. */
function ground() {
  const n = 160, geo = new THREE.PlaneGeometry(400, 400, n, n);
  geo.rotateX(-Math.PI / 2);
  geo.translate(200, 0, 200);
  const pos = geo.attributes.position, L = new Float32Array(pos.count * 4);
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), z = pos.getZ(k);
    pos.setY(k, Math.sin(x * 0.3) * 0.3 + Math.cos(z * 0.25) * 0.3);
    L[k * 4] = Math.max(0, Math.min(1, (x - 195) / 10));
    L[k * 4 + 2] = x < 100 && z < 150 ? 1 : 0;
    L[k * 4 + 3] = 0.5;
  }
  geo.setAttribute('layers', new THREE.BufferAttribute(L, 4));
  return { mesh: new THREE.Mesh(geo) };
}

function count(G, x0, x1, z0, z1, blocked) {
  let n = 0;
  for (let cx = x0; cx < x1; cx++) for (let cz = z0; cz < z1; cz++) n += S.scatterCell(G, cx, cz, blocked).length / S.STRIDE;
  return n;
}

describe('ground scatter', () => {
  it('is the same every time for the same place', () => {
    const G = S.reader(ground());
    const a = S.scatterCell(G, 35, 20), b = S.scatterCell(S.reader(ground()), 35, 20);
    assert.deepEqual(Array.from(a), Array.from(b));
  });

  it('gathers on rock and its edge and leaves open sand nearly clean', () => {
    const G = S.reader(ground());
    const sand = count(G, 14, 22, 20, 40), rock = count(G, 30, 38, 20, 40);
    const edge = count(G, 24, 25, 20, 40), spice = count(G, 2, 10, 2, 17);
    assert.ok(rock > 500, 'rock ' + rock);
    assert.ok(sand < rock / 15, 'sand ' + sand);
    assert.ok(edge > sand / 8 * 5, 'edge ' + edge);
    assert.ok(spice > sand, 'spice ' + spice);
  });

  it('sits on the rendered triangles and stays out of buildings', () => {
    const t = ground(), G = S.reader(t);
    t.mesh.updateMatrixWorld();
    const ray = new THREE.Raycaster(new THREE.Vector3(301.3, 10, 151.9), new THREE.Vector3(0, -1, 0));
    for (const [x, z] of [[301.3, 151.9], [300.4, 150.3]]) {
      ray.ray.origin.set(x, 10, z);
      assert.ok(Math.abs(ray.intersectObject(t.mesh)[0].point.y - G.at(x, z).y) < 1e-3);
    }
    assert.equal(count(G, 30, 34, 20, 24, () => true), 0);
  });

  it('is visible only while a ground frame is drawn', () => {
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight();
    sun.position.set(10, 5, 3);
    cam.position.set(300, 3, 200);
    const sc = S.create(THREE, scene, cam, sun);
    assert.equal(sc.group.visible, false);
    sc.show(ground(), { buildings: [] });
    assert.equal(sc.group.visible, true);
    assert.ok(sc.stones.geometry.instanceCount > 0);
    sc.hide();
    assert.equal(sc.group.visible, false);
  });
});
