'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'stones', 'scatter']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
});
after(() => { delete D.FPStones; });

function map() {
  const T = D.config.terrain, w = 24, h = 24, tiles = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) tiles.push(x < 16 ? T.ROCK : T.SAND);
  return D.Map.createFromDef({ width: w, height: h, tiles, spiceAmount: tiles.map(() => 0) });
}

function drawn(sc) {
  const out = [], S = D.FPScatter.STRIDE;
  for (const o of [sc.scan.far, sc.scan.near]) for (let i = 0; i < o.n; i++) out.push(Array.from(o.data.subarray(i * S, i * S + S)));
  return out;
}

describe('scanned stones', () => {
  it('are distinct, similarly sized and rooted below the ground', () => {
    const S = D.FPStones.decode(), side = D.FPStones.FINE + 1;
    assert.equal(S.length, D.FPStones.KINDS);
    S.forEach((s, k) => {
      let top = 0;
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const y = s.fine[(j * side + i) * 3 + 1];
        assert.ok(Number.isFinite(y));
        top = Math.max(top, y);
        if (i === 0 || j === 0 || i === side - 1 || j === side - 1) assert.ok(y < 0, 'rim of ' + k);
      }
      assert.ok(top > 0.7 && top < 1.3, 'top ' + top);
      assert.ok(s.ex > 0.7 && s.ex < 1.4 && s.ez > 0.6 && s.ez < 1.3);
      if (k) assert.notDeepEqual(Array.from(s.fine), Array.from(S[k - 1].fine));
    });
  });

  it('ease the fine grid exactly onto the coarse one, with faces turned outward', () => {
    const { FINE, COARSE, decode, geometry } = D.FPStones, s = decode()[0];
    const coarse = geometry(THREE, COARSE), fine = geometry(THREE, FINE);
    for (const g of [coarse, fine]) {
      const P = g.attributes.position, I = g.index.array;
      const at = (v) => new THREE.Vector3().fromArray(g === fine ? s.fine : s.coarse, P.getX(v) * 3);
      const at2 = (v) => { const q = at(v); if (P.getY(v) > 0.5) q.y -= 0.5; return q; };
      let out = 0;
      for (let t = 0; t < I.length; t += 3) {
        const a = at2(I[t]), b = at2(I[t + 1]), c = at2(I[t + 2]);
        const n = b.clone().sub(a).cross(c.clone().sub(a));
        if (n.dot(a.add(b).add(c)) > 0) out++;
      }
      assert.ok(out > (I.length / 3) * 0.95, out + ' of ' + I.length / 3);
    }
    // A fine point midway along a coarse edge lies on that edge.
    const step = FINE / COARSE, side = FINE + 1, i0 = 2 * step, j = 2 * step;
    for (let c = 0; c < 3; c++) {
      const a = s.coarse[(j * side + i0) * 3 + c], b = s.coarse[(j * side + i0 + step) * 3 + c];
      assert.ok(Math.abs(s.coarse[(j * side + i0 + step / 2) * 3 + c] - (a + b) / 2) < 1e-5);
    }
  });

  it('draw the terrain stones in their place and keep them out from under buildings', () => {
    const t = D.FPTerrain.build(THREE, map());
    const laid = t.group.children.filter((o) => o.isInstancedMesh && o.name === 'boulders');
    assert.ok(laid.length);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(), sun = new THREE.DirectionalLight();
    sun.position.set(10, 5, 3);
    cam.position.set(80, 3, 120); cam.lookAt(80, 0, 120.01); cam.updateMatrixWorld();
    const sc = D.FPScatter.create(THREE, scene, cam, sun), game = { buildings: [] };
    sc.show(t, game);
    assert.ok(laid.every((o) => !o.visible));
    const all = drawn(sc), big = all.filter((a) => a[7] >= 2);
    assert.ok(big.length > 0 && sc.scan.near.n > 0 && sc.scan.far.n > 0);
    sc.hide();
    assert.ok(laid.every((o) => o.visible) && !sc.group.visible);
    const listed = sc.near(80, 120, 30, 0.3);
    assert.ok(listed.length > 0 && listed.every((s) => s.r > 0.2 && s.h > 0 && Math.hypot(s.x - 80, s.z - 120) <= 30));
    assert.ok(listed.some((s) => big.some((a) => a[0] === s.x && a[2] === s.z)));
    const [x, , z] = big[0];
    t.clearStones(x, z, 5, 5);
    for (let i = 0; i < 40; i++) { sc.show(t, game); sc.hide(); }
    assert.ok(!drawn(sc).some((a) => a[7] >= 2 && Math.abs(a[0] - x) < 5 && Math.abs(a[2] - z) < 5));
  });
});
