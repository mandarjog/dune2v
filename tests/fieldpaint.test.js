'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'ownhull', 'fieldpaint', 'hulk', 'wounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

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
  const r = Math.random; let n = 0;
  Math.random = () => { n++; return r(); };
  try { while (D.FPFieldPaint.prepare(THREE, null, 2) === false); } finally { Math.random = r; }
  assert.equal(n, 0, 'baking leaves Math.random alone');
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
            p.uniforms = { setValue(gl, name, v) { assert.equal(bound, p.program, 'uniform sent to an unbound program'); if (name === 'fpL') p.gpu = Array.from(v); if (name === 'fpOn') p.on = v; } };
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
        if (refresh && P.uniforms.fpL) { p.uniforms.setValue(null, 'fpL', P.uniforms.fpL.value); p.uniforms.setValue(null, 'fpOn', P.uniforms.fpOn.value); }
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

const F = D.FPFieldPaint;
const compile = (m) => {
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.onBeforeCompile(sh, null);
  return sh;
};
const lum = (v, i) => 0.3 * v[i] + 0.6 * v[i + 1] + 0.1 * v[i + 2];

describe('field paint', () => {
  it('gives neighbouring tanks different schemes and keeps each tank its own', () => {
    for (let i = 1; i < 200; i++) assert.notEqual(F.schemeOf(i), F.schemeOf(i + 1));
    for (const n of ['usa', 'ger', 'uk']) {
      const seen = new Set();
      for (let i = 0; i < 6; i++) seen.add(F.lookOf(n, i).s);
      assert.equal(seen.size, 6);
      assert.equal(F.lookOf(n, 3), F.lookOf(n, 3));
    }
    const a = tank(7), b = tank(7);
    assert.deepEqual(F.part(hullOf(a)), F.part(hullOf(b)));
    assert.deepEqual(F.part(hullOf(a)), F.part(hullOf(a, 1)), 'near and far models wear the same paint');
  });

  it('keeps the brightness of the old livery and adds contrast to it', () => {
    for (const n of ['usa', 'ger', 'uk']) for (let i = 0; i < 6; i++) {
      const v = F.lookOf(n, i).v, want = F.oldMean(n);
      assert.ok(Math.abs(lum(v, 28) / want - 1) < 0.03, n + i);
      const l = [8, 12, 16, 20].map((k) => lum(v, k));
      assert.ok(Math.max(...l) / Math.min(...l) > 1.8, n + i);
      assert.ok(Math.min(...l) > want * 0.4, 'darkest coat stays readable');
    }
    for (const s of F.shares()) for (const c of s.c) assert.ok(c > 0.08);
  });

  it('sends each tank its own paint whatever the draw order', () => {
    const tanks = [tank(11), tank(12), tank(13)], draw = renderer();
    D.FPWW1.run(tanks[1], 0.1, 0, 0.1);
    const u = { id: 13, hp: 40, hpMax: 100, x: 0, y: 0 }, game = { units: [u], projectiles: [], fx: [] };
    const v = { obj: tanks[2], marks, info: tanks[2].userData };
    for (let i = 0; i < 40; i++) D.FPWounds.sync(game, u, v, 0.05, 20, false, { fume() {} });
    assert.ok(tanks[2].wounds);
    for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) {
      const list = order.flatMap((i) => meshesOf(tanks[i]));
      draw(list).forEach((got, k) => assert.deepEqual(got, Array.from(F.part(list[k]))));
    }
    D.FPWounds.strip(tanks[2]);
  });

  it('keeps the painted numbers clear and leaves the model alone', () => {
    const a = tank(5), v = F.part(hullOf(a));
    const spot = marks.find((s) => !s.host);
    assert.ok(Math.abs(v[36] - spot.m.elements[12]) < 1e-4 && v[39] > 0);
    assert.equal(hullOf(a).geometry, hullOf(tpl).geometry);
    assert.equal(hullOf(a).material, hullOf(tpl).material);
  });

  it('paints every armor part and hands it on to a stand-in and a wreck', () => {
    const a = tank(8);
    for (const m of meshesOf(a)) assert.ok(F.part(m), 'every part is painted');
    const s = new THREE.Mesh(hullOf(a).geometry, hullOf(a).material);
    hullOf(a).parent.add(s);
    s.onBeforeRender = hullOf(a).onBeforeRender;
    assert.deepEqual(renderer()([s])[0], Array.from(F.part(hullOf(a))));
    const su = {};
    F.wreckUniforms(su);
    F.inherit(su, a);
    assert.deepEqual(su.fpL.value, F.part(hullOf(a)));
    const other = meshesOf(a).find((m) => F.part(m) !== F.part(hullOf(a)));
    if (other) { F.burnt(other, { userData: { scorch: su } }, null, a); assert.deepEqual(su.fpL.value, F.part(other)); }
  });

  it('lives in the ground shader only and is on only during a tank-view frame', () => {
    const L = D.FPWW1.livery('usa'), g = compile(L.ground), c = compile(L.mat);
    assert.ok(g.fragmentShader.includes('fpPaint(col'));
    assert.ok(g.fragmentShader.includes(F.GATE));
    assert.ok(g.fragmentShader.includes('col *= 1.0 - ln * camoLine * 0.7;'), 'old paint is kept');
    assert.ok(g.fragmentShader.includes(D.FPWounds.BODY));
    assert.equal(L.ground.customProgramCacheKey(), 'ww1-armor-ground');
    assert.ok(!c.fragmentShader.includes('fpPaint') && !c.uniforms.fpL);
    assert.equal(F.U.fpOn.value, 0);
    F.begin(); assert.equal(F.U.fpOn.value, 1);
    F.off = true; assert.equal(F.U.fpOn.value, 0);
    F.off = false; F.end(); assert.equal(F.U.fpOn.value, 0);
  });

  it('does not touch Math.random', () => {
    const tank0 = tpl.clone(true), r = Math.random; let n = 0;
    Math.random = () => { n++; return r(); };
    try { F.bind(tank0, 77, THREE); } finally { Math.random = r; }
    assert.equal(n, 0);
  });

  it('falls back to the old paint', () => {
    assert.equal(F.splice('nothing here'), null);
    const L = D.FPWW1.livery('usa');
    F.begin();
    F.drop(new Error('test'));
    assert.equal(F.U.fpOn.value, 0);
    assert.ok(!compile(L.ground).fragmentShader.includes('fpPaint'));
    assert.notEqual(L.ground.customProgramCacheKey(), 'ww1-armor-ground');
    F.end();
  });
});
