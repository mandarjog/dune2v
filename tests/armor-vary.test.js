'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'hulk', 'wounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, tpl, marks;
const hullOf = (o, level = 0) => o.children[0].levels[level].object;
const meshesOf = (o) => { const out = []; o.traverse((m) => m.isMesh && m.geometry.attributes.rim && out.push(m)); return out; };

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  if (D.FPNumbers.init) D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('combatTank', 'player');
  marks = D.FPWW1.numberSpots(tpl);
});

/** Uploads uniforms the way three.js r170 does: only when the program or the material changes. */
function renderer() {
  const props = new Map(), programs = new Map();
  let bound = null, last = -1;
  const R = {
    getContext: () => ({}),
    state: {
      useProgram(p) { if (bound === p) return false; bound = p; return true; },
      reset() { bound = null; },
    },
    properties: { get(m) { if (!props.has(m)) props.set(m, {}); return props.get(m); } },
    frame(meshes) {
      last = -1;
      return meshes.map((o) => {
        const m = o.material;
        o.onBeforeRender(R, null, null, o.geometry, m, null);
        m.onBeforeRender(R, null, null, o.geometry, o, null);
        const P = R.properties.get(m);
        if (!P.currentProgram) {
          const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
          m.onBeforeCompile(sh, R);
          const key = m.customProgramCacheKey();
          if (!programs.has(key)) {
            const p = { program: {}, gpu: null, lights: 0 };
            p.uniforms = { setValue(gl, name, v) { assert.equal(bound, p.program, 'uniform sent to an unbound program'); if (name === 'vary') p.gpu = v.toArray(); } };
            p.getUniforms = () => p.uniforms;
            programs.set(key, p);
          }
          P.currentProgram = programs.get(key);
          P.uniforms = sh.uniforms;
        }
        const p = P.currentProgram;
        let refresh = false;
        if (R.state.useProgram(p.program)) { refresh = true; p.lights = R.now; }
        if (m.id !== last) { last = m.id; refresh = true; }
        if (m.isShaderMaterial && m.uniformsNeedUpdate) refresh = true;
        if (refresh && P.uniforms.vary) p.uniforms.setValue(null, 'vary', P.uniforms.vary.value);
        assert.equal(p.lights, R.now, 'lights of this frame reach the program');
        return p.gpu;
      });
    },
    now: 0,
  };
  const other = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  other.material.customProgramCacheKey = () => 'other';
  return (meshes) => { R.now++; return R.frame([other, ...meshes]).slice(1); };
}

function tank(id) {
  const obj = tpl.clone(true);
  new THREE.Scene().add(obj);
  D.FPWW1.vary(obj, id);
  return obj;
}
const alone = (o) => renderer()([hullOf(o)])[0];

describe('per-tank paint', () => {
  it('stays on its own tank whatever order tanks are drawn in', () => {
    const tanks = [tank(11), tank(12), tank(13)];
    const want = tanks.map(alone);
    assert.notDeepEqual(want[0], want[1]);
    assert.equal(hullOf(tanks[0]).material, hullOf(tanks[1]).material);
    const draw = renderer();
    for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0], [1, 0, 2]]) {
      const list = order.flatMap((i) => meshesOf(tanks[i]).map((m) => [m, i]));
      draw(list.map((q) => q[0])).forEach((got, k) => assert.deepEqual(got, want[list[k][1]]));
      // Hull and mounts of different tanks interleaved, as depth sorting leaves them.
      const mixed = list.slice().sort((a, b) => meshesOf(tanks[a[1]]).indexOf(a[0]) - meshesOf(tanks[b[1]]).indexOf(b[0]));
      draw(mixed.map((q) => q[0])).forEach((got, k) => assert.deepEqual(got, want[mixed[k][1]]));
    }
  });

  it('survives running tracks, the far model and battle damage', () => {
    const a = tank(21), b = tank(22), want = alone(a), draw = renderer();
    const check = (m) => assert.deepEqual(draw([hullOf(b), m])[1], want);
    check(hullOf(a, 1));
    D.FPWW1.run(a, 0.1, 0, 0.1);
    assert.ok(a.running);
    check(hullOf(a));
    check(hullOf(a, 1));
    const u = { id: 21, hp: 40, hpMax: 100, x: 0, y: 0 }, game = { units: [u], projectiles: [], fx: [] };
    const v = { obj: a, marks, info: a.userData };
    for (let i = 0; i < 40; i++) D.FPWounds.sync(game, u, v, 0.05, 20, false, { fume() {} });
    assert.ok(a.wounds);
    for (const m of meshesOf(a)) check(m);
    D.FPWounds.strip(a);
    D.FPWW1.release(a);
    check(hullOf(a));
  });
});
