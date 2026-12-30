'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'hullform', 'numbers', 'ww1']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, tpl, other;
const hullOf = (o, level = 0) => o.children[0].levels[level].object;
const meshesOf = (o) => { const out = []; o.traverse((m) => m.isMesh && m.geometry.attributes.rim && out.push(m)); return out; };
const at = (m) => Array.from(D.FPHullForm.at(m));
const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  if (D.FPNumbers.init) D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('combatTank', 'player');
  other = D.FPWW1.build('siegeTank', 'player');
});

function box(x0, y0, z0, x1, y1, z1) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).toNonIndexed();
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return { P: g.attributes.position.array, t: [0, 0, 0] };
}

describe('form in the light on hulls in the tank view', () => {
  it('is loaded right after armor.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /js\/fp\/armor\.js"><\/script>\s*<script src="js\/fp\/hullform\.js">/);
  });

  it('holds light back beside a sponson and keeps the open flank near the middle', () => {
    const F = D.FPHullForm, { CELL, NX, NY, NZ } = F.grid;
    const { o, out } = F.bake(F.gather([box(-1.5, 0, -4, 1.5, 2.5, 4), box(1.5, 0.6, -0.8, 2.5, 1.8, 0.8), box(-2.5, 0.6, -0.8, -1.5, 1.8, 0.8)]));
    const read = (x, y, z, c) => {
      const [i, j, k] = [x, y, z].map((v, a) => Math.max(0, Math.min([NX, NY, NZ][a] - 1, Math.floor((v - o[a]) / CELL))));
      return out[((k * NY + j) * NX + i) * 4 + c] / 255;
    };
    const beside = read(1.85, 1.2, 1.1, 0), open = read(1.85, 1.2, 3.2, 0), face = read(2.85, 1.2, 0, 0);
    assert.ok(beside < open - 0.1, `beside ${beside}, open ${open}`);
    assert.ok(face > beside + 0.1, `face ${face}`);
    assert.ok(Math.abs(beside - read(-1.85, 1.2, 1.1, 0)) < 0.08, 'both flanks alike');
    assert.ok(read(1.85, 2.2, 3, 3) > read(1.85, 0.4, 3, 3));
    assert.ok(read(0, 2.85, 2, 1) > 0.35 && read(0, 2.85, 2, 1) < 0.7);
  });

  it('bakes once per model and places every part, near and far', () => {
    const F = D.FPHullForm, a = tpl.clone(true), b = tpl.clone(true);
    D.FPWW1.vary(a, 1);
    const n = F.stats.baked;
    D.FPWW1.vary(b, 2);
    assert.equal(F.stats.baked, n);
    for (const m of meshesOf(a)) assert.ok(at(m)[3] > 0, m.name);
    assert.deepEqual(at(hullOf(a)), at(hullOf(b)));
    assert.equal(at(hullOf(a, 1))[3], at(hullOf(a))[3] + F.grid.FAR);
    hullOf(b).geometry = hullOf(b).geometry.clone();
    assert.deepEqual(at(hullOf(b)), at(hullOf(a)));
    assert.deepEqual(at(new THREE.Mesh()), [0, 0, 0, 0]);
  });

  it('hands each draw its own place when the material is shared', () => {
    const a = tpl.clone(true), b = other.clone(true);
    D.FPWW1.vary(a, 1); D.FPWW1.vary(b, 2);
    const ma = hullOf(a), mb = hullOf(b), m = ma.material;
    mb.material = m;
    const sh = compile(m), gpu = {};
    let bound = null;
    const p = { program: {}, getUniforms: () => ({ setValue(gl, name, v) { gpu[name] = Array.from(v.toArray ? v.toArray() : v); } }) };
    const R = { getContext: () => ({}), state: { useProgram(q) { const c = bound !== q; bound = q; return c; }, reset() { bound = null; } }, properties: { get: () => ({ currentProgram: p }) } };
    ma.onBeforeRender(R, null, null, ma.geometry, m);
    R.state.useProgram(p.program);
    gpu.hfAt = Array.from(sh.uniforms.hfAt.value);
    const first = gpu.hfAt;
    mb.onBeforeRender(R, null, null, mb.geometry, m);
    assert.deepEqual(gpu.hfAt, at(mb));
    assert.notDeepEqual(gpu.hfAt, first);
    ma.onBeforeRender(R, null, null, ma.geometry, m);
    assert.deepEqual(gpu.hfAt, first);
  });

  it('lives only in the ground-view shader, behind the two-shadow gate, and ignores the view direction', () => {
    const F = D.FPHullForm, scheme = D.FPWW1.livery(tpl.userData.nation).scheme;
    const g = compile(D.FPArmor.material(Object.assign({}, scheme, { ground: true })));
    assert.ok(g.fragmentShader.includes(F.BODY) && g.uniforms.hfAt === F.U.hfAt);
    assert.match(F.BODY.trim(), /^#if defined\( USE_SHADOWMAP \) && NUM_DIR_LIGHT_SHADOWS == 2/);
    assert.ok(!/geometryViewDir|cameraPosition/.test(F.BODY));
    const c = compile(D.FPArmor.material(Object.assign({}, scheme)));
    assert.ok(!c.fragmentShader.includes('hfAt') && !c.uniforms.hfAt);
  });
});
