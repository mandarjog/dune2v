'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'wounds', 'rain', 'drench']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, R = D.FPDrench;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPArmor.init(THREE);
});
const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};

test('wetness follows the shared value and is off outside the tank view frame', () => {
  const w = D.FPRain.wetU.uWet.value, d = R.U.uDr.value;
  w.set([0.4, 0.8, 12, 0.5]);
  R.pass({});
  assert.deepEqual([...d].map((v) => +v.toFixed(2)), [0.4, 0.8, 12, 0.5]);
  R.pass(null);
  assert.equal(d[0], 0);
  R.off = true; R.pass({}); assert.equal(d[0], 0); R.off = false;
  w.set([0, 0, 0, 0]);
  R.pass({});
  assert.equal(d[0], 0);
});

test('only ground-view armor takes the rain, after its battle damage', () => {
  const sh = compile(D.FPArmor.material({ ground: true }));
  const s = sh.fragmentShader;
  assert.equal(sh.uniforms.uDr, R.U.uDr);
  assert.ok(sh.uniforms.vary);
  const pre = s.indexOf('vec2 drWas'), wd = s.indexOf(D.FPWounds.BODY), body = s.indexOf('if (uDr.x > 0.0 && kind != 6.0) {\n            float ny');
  assert.ok(pre > 0 && pre < wd && wd < body);
  const far = compile(D.FPArmor.material({}));
  assert.ok(!far.fragmentShader.includes('uDr') && !far.uniforms.uDr);
});

test('every wet block is gated, and building text adds no preprocessor lines', () => {
  const G = R.building({ uniforms: {}, frag: { common: '', color_fragment: '', aomap_fragment: '' } }, 0);
  assert.equal(G.uniforms.uDr, R.U.uDr);
  for (const k of ['color_fragment', 'aomap_fragment']) assert.match(G.frag[k].trim(), /^if \(uDr\.x > 0\.0/);
  for (const k in G.frag) assert.doesNotMatch(G.frag[k], /^\s*#/m);
  const T = R.building({ uniforms: {}, frag: { common: (s) => s, roughnessmap_fragment: (s) => s, aomap_fragment: '' } }, 'trim');
  assert.match(T.frag.roughnessmap_fragment('x'), /^x\s+if \(uDr\.x > 0\.0\)/);
  assert.equal(R.building(null, 0), null);
});

test('the module loads right after downpour.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /downpour\.js"><\/script>\s*<script src="js\/fp\/drench\.js">/);
});
