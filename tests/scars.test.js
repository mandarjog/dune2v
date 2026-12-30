'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'scars.js'));

const D = globalThis.Dune2;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPScars.init(THREE);
});

function view() {
  const obj = new THREE.Group(), body = new THREE.Group();
  body.name = 'body';
  const mat = new THREE.MeshStandardMaterial();
  mat.userData = { kind: 0, worn: true };
  body.add(new THREE.Mesh(new THREE.BoxGeometry(14, 8, 12).toNonIndexed().translate(0, 4.8, 0), mat));
  obj.add(body);
  obj.position.set(100, 2, 50);
  return { obj };
}
const settle = (game, b, v) => { for (let i = 0; i < 6; i++) D.FPScars.sync(game, b, v, 0.05); return v.worn; };

describe('building scars', () => {
  it('keeps the mark of the first shell where it struck', () => {
    const game = {}, b = { id: 5, type: 'box', tileW: 2, tileH: 2, hp: 800, hpMax: 800, buildProgress: 1 }, v = view();
    settle(game, b, v);
    const h = D.FPScars.aim(v, { x: 101, y: 6, z: 80 }, { x: 0, y: 0, z: -1 });
    assert.ok(Math.abs(h.p[2] - 6) < 1e-4 && h.n[2] > 0.99);
    b.hp -= 5;
    D.FPScars.hit(v, h, 'shell');
    const R = settle(game, b, v);
    assert.equal(R.scars.length, 1);
    assert.deepEqual(R.scars[0].p, h.p);
    // Another view of the same game finds the same scar.
    assert.equal(settle(game, b, view()), R);
  });

  it('gathers scars as health falls and loses them when repaired', () => {
    const game = {}, b = { id: 6, type: 'box', tileW: 2, tileH: 2, hp: 600, hpMax: 800, buildProgress: 1 }, v = view();
    const R = settle(game, b, v), few = R.scars.length;
    assert.ok(few > 0 && !R.scars.some((s) => s.type === 2));
    b.hp = 100;
    settle(game, b, v);
    assert.ok(R.scars.length > few && R.scars.some((s) => s.type === 2));
    assert.ok(D.FPScars.vent(v, new THREE.Vector3()));
    b.hp = 800;
    settle(game, b, v);
    assert.equal(R.scars.length, 0);
  });

  it('lands incoming fire on the side facing the shooter', () => {
    const game = {}, b = { id: 7, type: 'box', tileW: 2, tileH: 2, hp: 800, hpMax: 800, buildProgress: 1 }, v = view();
    settle(game, b, v);
    for (let i = 0; i < 10; i++) assert.ok(D.FPScars.strike(v, { x: 140, y: 4, z: 50 }).n[0] > 0.9);
  });

  it('draws each building with its own scars and number whatever the draw order', () => {
    const game = {}, shared = new THREE.MeshStandardMaterial();
    shared.userData = { kind: 0, worn: true };
    const spot = { h: 0.65, w: 2, m: new THREE.Matrix4().makeTranslation(0, 3.6, 6) };
    const meshes = [11, 12, 13].map((id, i) => {
      const b = { id, type: 'box', tileW: 2, tileH: 2, hp: [800, 500, 200][i], hpMax: 800, buildProgress: 1 }, v = view();
      const o = v.obj.children[0].children[0];
      o.material = shared;
      settle(game, b, v);
      D.FPScars.number(v, [spot], id);
      return o;
    });
    // Uploads uniforms the way three.js r170 does: only when the program or the material changes.
    const sh = { uniforms: {} };
    D.FPScars.uniforms(sh);
    let bound = null;
    const flat = (v) => (Array.isArray(v) ? v.flatMap((q) => q.toArray()) : v.toArray());
    const p = { program: {}, gpu: {} }, other = {};
    p.uniforms = { setValue(gl, name, v) { assert.equal(bound, p.program, 'uniform sent to an unbound program'); p.gpu[name] = flat(v); } };
    p.getUniforms = () => p.uniforms;
    const R = {
      getContext: () => ({}),
      state: { useProgram(q) { if (bound === q) return false; bound = q; return true; }, reset() { bound = null; } },
      properties: { get: () => ({ currentProgram: p }) },
    };
    for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
      R.state.useProgram(other);
      let last = null;
      for (const i of order) {
        const o = meshes[i], W = o.worn;
        o.onBeforeRender(R, null, null, o.geometry, shared, null);
        const fresh = R.state.useProgram(p.program) || last !== shared;
        last = shared;
        if (fresh) for (const k of ['wState', 'wNum', 'wMark', 'wScar']) p.uniforms.setValue(null, k, sh.uniforms[k].value);
        assert.deepEqual(p.gpu.wState, flat(W.s));
        assert.deepEqual(p.gpu.wNum, flat(W.num));
        assert.deepEqual(p.gpu.wMark, flat(W.mark));
        if (W.s.y > 0) assert.deepEqual(p.gpu.wScar, flat(W.scar));
      }
    }
  });
});
