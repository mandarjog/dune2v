'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'terrain.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'footing.js'));

const D = globalThis.Dune2;
const F = D.FPFooting;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
});

const height = (x, z) => Math.sin(x * 0.4) * 0.4 + Math.cos(z * 0.3) * 0.3;

function ground() {
  const geo = new THREE.PlaneGeometry(200, 200, 80, 80);
  geo.rotateX(-Math.PI / 2);
  geo.translate(100, 0, 100);
  const pos = geo.attributes.position, L = new Float32Array(pos.count * 4);
  for (let k = 0; k < pos.count; k++) { pos.setY(k, height(pos.getX(k), pos.getZ(k))); L[k * 4] = 1; L[k * 4 + 3] = 0.5; }
  geo.computeVertexNormals();
  geo.setAttribute('layers', new THREE.BufferAttribute(L, 4));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  const group = new THREE.Group();
  group.add(mesh);
  return { group, mesh };
}

function place(views, id, type, tx, ty, n, ways) {
  const b = { id, type, tileX: tx, tileY: ty, tileW: n, tileH: n, buildProgress: 1 };
  const obj = new THREE.Group();
  obj.position.set((tx + n / 2) * 10, 0.4, (ty + n / 2) * 10);
  obj.userData.ways = ways || [];
  views.set(id, { obj });
  return b;
}

describe('banks around building foundations', () => {
  it('climb the slab face without covering its top and end under the ground', () => {
    const views = new Map(), t = ground(), b = place(views, 1, 'windtrap', 8, 8, 2);
    const s = F.slabOf(b, views.get(1)), B = F.bank(s, [s], F.reader(t)), R = F.ROWS.length;
    let covered = 0;
    for (let c = 0; c < B.C; c++) {
      const k = c * R, face = s.top - B.y[k];
      assert.ok(B.h[k] > 0 && B.h[k] < face - 0.15, 'a lip of concrete stays');
      covered += B.h[k] / face;
      const e = k + R - 1;
      assert.ok(B.pos[e * 3 + 1] < B.y[e], 'the toe is buried');
      assert.equal(B.info[e * 4], 0);
    }
    assert.ok(covered / B.C > 0.3);
  });

  it('run up to the lip before a doorway', () => {
    const views = new Map(), t = ground(), b = place(views, 1, 'windtrap', 8, 8, 2, [[0, 0, 1.2, 0]]);
    const s = F.slabOf(b, views.get(1)), B = F.bank(s, [s], F.reader(t));
    const c = B.cols.findIndex((q) => q.dz === 1 && Math.abs(q.x) < 0.6), k = c * F.ROWS.length;
    assert.ok(s.top - (B.y[k] + B.h[k]) < 0.15);
  });

  it('stay off neighboring concrete', () => {
    const views = new Map(), t = ground();
    const a = F.slabOf(place(views, 1, 'windtrap', 8, 8, 2), views.get(1));
    const o = F.slabOf(place(views, 2, 'concrete', 10, 8, 1), views.get(2));
    const B = F.bank(a, [a, o], F.reader(t));
    for (let k = 0; k < B.n; k++) {
      const x = B.pos[k * 3], z = B.pos[k * 3 + 2];
      if (Math.abs(x - o.x) < o.hx && Math.abs(z - o.z) < o.hz) assert.ok(B.pos[k * 3 + 1] < o.top);
    }
  });

  it('follow construction and go when the building goes', () => {
    const views = new Map(), t = ground(), b = place(views, 1, 'windtrap', 8, 8, 2);
    const game = { buildings: [b] };
    b.buildProgress = 0.2;
    const L = F.sync(THREE, game, t, views);
    assert.equal(L.mesh.parent, t.group);
    assert.equal(L.banks[0].grow, 0);
    b.buildProgress = 1;
    F.sync(THREE, game, t, views);
    assert.equal(L.banks[0].grow, 1);
    // Faces point up.
    const g = L.mesh.geometry, P = g.attributes.position, I = g.index.array;
    const v = (i) => new THREE.Vector3().fromBufferAttribute(P, I[i]);
    for (let i = 0; i < I.length; i += 3) {
      if (I[i] % F.ROWS.length === 0) continue; // tucked inside the slab
      const n = v(i + 1).sub(v(i)).cross(v(i + 2).sub(v(i)));
      assert.ok(n.y >= -1e-6);
    }
    game.buildings = [];
    F.sync(THREE, game, t, views);
    assert.equal(L.mesh.visible, false);
  });

  it('patch lines the terrain shader still has', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'footing.js'), 'utf8');
    const terrain = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'terrain.js'), 'utf8');
    const anchors = [...src.matchAll(/\.replace\('([^'#][^']*)'/g)].map((m) => m[1]);
    assert.ok(anchors.length >= 5);
    for (const a of anchors) assert.ok(terrain.includes(a), a);
  });
});
