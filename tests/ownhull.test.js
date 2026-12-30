'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'ownhull', 'hulk']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
const hullOf = (o) => o.children[0].levels[0].object;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
});

const built = new Map();
const own = (seat, type) => {
  const k = seat + type;
  if (!built.has(k)) built.set(k, D.FPWW1.build(type, seat, true));
  return built.get(k);
};
/** The same model with the dressing left off. */
const plain = (type, seat, piloted) => {
  const keep = D.FPOwnHull;
  D.FPOwnHull = null;
  try { return D.FPWW1.build(type, seat, piloted); } finally { D.FPOwnHull = keep; }
};
const same = (a, b) => {
  for (const k in a.attributes) assert.deepEqual(Buffer.from(a.attributes[k].array.buffer), Buffer.from(b.attributes[k].array.buffer), k);
};
/** Where each link rides its loop, in order. */
const links = (g) => {
  const R = g.attributes.run.array, P = g.attributes.position.array, out = [];
  let last = null;
  for (let i = 0; i < R.length / 4; i++) {
    if (R[i * 4 + 3] !== 1) continue;
    const key = [R[i * 4], R[i * 4 + 1], R[i * 4 + 2], Math.sign(P[i * 3])].join();
    if (key !== last) out.push((last = key));
  }
  return out;
};
const box = (g) => { g.computeBoundingBox(); return g.boundingBox; };

describe('the hull of the tank being driven', () => {
  it('is loaded right after ww1.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /js\/fp\/ww1\.js"><\/script>\s*<script src="js\/fp\/ownhull\.js">/);
  });

  it('costs ordinary tanks and distant models nothing', () => {
    const o = D.FPWW1.build('quad', 'p2', false);
    assert.equal(D.FPOwnHull.plain(hullOf(o).geometry), null);
    same(hullOf(o).geometry, hullOf(plain('quad', 'p2', false)).geometry);
    const p = own('p2', 'combatTank'), q = plain('combatTank', 'p2', true);
    same(p.children[0].levels[1].object.geometry, q.children[0].levels[1].object.geometry);
    assert.deepEqual(p.userData, q.userData);
    assert.equal(p.children.length, q.children.length);
    const at = (m) => D.FPWW1.mounts(m).map((k) => [k.t.position.toArray(), k.gun.position.toArray(), k.muzzle.position.toArray()]);
    assert.deepEqual(at(p), at(q));
  });

  for (const seat of ['player', 'enemy', 'p2']) for (const type of ['combatTank', 'siegeTank', 'trike']) {
    it(`${seat} ${type} keeps its links, its outline and its numbers`, () => {
      const o = own(seat, type), g = hullOf(o).geometry, was = D.FPOwnHull.plain(g);
      assert.ok(was, 'the near hull is dressed');
      assert.deepEqual(Object.keys(g.attributes).sort(), Object.keys(was.attributes).sort());
      for (const k in g.attributes) {
        assert.equal(g.attributes[k].count, g.attributes.position.count);
        assert.ok(g.attributes[k].array.every(Number.isFinite), k + ' is finite');
      }
      assert.deepEqual(links(g), links(was));
      const a = box(g), b = box(was);
      for (const ax of ['x', 'y', 'z']) {
        assert.ok(a.min[ax] > b.min[ax] - 0.06 && a.max[ax] < b.max[ax] + 0.06, `outline holds along ${ax}`);
      }
      // Nothing new stands over a painted number.
      const P = g.attributes.position.array, R = g.attributes.run.array;
      const known = new Set();
      const Q = was.attributes.position.array;
      for (let i = 0; i < Q.length; i += 3) known.add(Q[i] + ',' + Q[i + 1] + ',' + Q[i + 2]);
      for (const s of D.FPWW1.numberSpots(o)) {
        if (s.host) continue;
        const inv = s.m.clone().invert(), v = new THREE.Vector3();
        for (let i = 0; i < P.length; i += 3) {
          if (R[(i / 3) * 4 + 3]) continue;
          v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(inv);
          if (Math.abs(v.x) < s.w * 0.3 && Math.abs(v.y) < s.h * 0.4 && v.z > 0 && v.z < 0.3) assert.ok(known.has(P[i] + ',' + P[i + 1] + ',' + P[i + 2]), `a fitting covers the ${s.side} number`);
        }
      }
    });
  }

  it('leaves the roof gun free to swing', () => {
    for (const seat of ['player', 'enemy', 'p2']) for (const type of ['combatTank', 'siegeTank']) {
      const o = own(seat, type), m = D.FPWW1.mounts(o)[0], c = m.t.position, len = -m.muzzle.position.z;
      const g = hullOf(o).geometry, P = g.attributes.position.array, Q = D.FPOwnHull.plain(g).attributes.position.array;
      const known = new Set();
      for (let i = 0; i < Q.length; i += 3) known.add(Q[i] + ',' + Q[i + 1] + ',' + Q[i + 2]);
      for (let i = 0; i < P.length; i += 3) {
        const r = Math.hypot(P[i] - c.x, P[i + 2] - c.z);
        if (r > len + 0.3 || known.has(P[i] + ',' + P[i + 1] + ',' + P[i + 2])) continue;
        // Clear of the mount, and below the barrel and its recoil cylinder at the steepest dip.
        const lim = r < 0.75 ? c.y : c.y + 0.38 - (r < len * 0.5 + 0.4 ? 0.24 : 0.12) - Math.sin(0.12) * r;
        assert.ok(P[i + 1] < lim, `${seat} ${type}: a fitting reaches the gun at ${r.toFixed(2)} m`);
      }
    }
  });

  it('runs its tracks and breaks up as a wreck', () => {
    const o = D.FPWW1.build('combatTank', 'enemy', true);
    D.FPWW1.run(o, 0.5, 0.1, 0.1);
    assert.ok(o.running && o.running.x > 0);
    assert.ok(hullOf(o).material.userData.runBy);
    D.FPWW1.wreck(o);
    const b = D.FPHulk.make(THREE, o, null, 3);
    assert.ok(b && b.thrown > 0, 'links are thrown from the wreck');
  });

  it('is built the same a little at a time', () => {
    let n = 0;
    while (!D.FPWW1.prepare('combatTank', 'player', true, 5)) assert.ok(++n < 5000);
    const o = D.FPWW1.build('combatTank', 'player', true);
    assert.equal(hullOf(o).geometry.attributes.position.count, hullOf(own('player', 'combatTank')).geometry.attributes.position.count);
  });

  it('adds its track finish inside the ground armor shader only', () => {
    const src = (scheme) => {
      const m = D.FPArmor.material(scheme), L = THREE.ShaderLib.standard;
      const sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
      m.onBeforeCompile(sh);
      return sh.fragmentShader;
    };
    assert.equal(src({ ground: true }).split('isLink && vS.w > 0.5').length, 2);
    assert.ok(!src({}).includes('isLink && vS.w > 0.5'));
  });
});
