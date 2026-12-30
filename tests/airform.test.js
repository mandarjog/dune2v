'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Dune2: D } = require('./setup.js');

const armor0 = D.FPArmor;
D.FPArmor = { material: () => ({ userData: {}, onBeforeCompile() {}, customProgramCacheKey: () => 'ww1-armor-far' }) };
require('../js/fp/airform.js');
const armor = D.FPArmor;
D.FPArmor = armor0;
const A = D.AirForm;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function box(out, [x0, y0, z0], [x1, y1, z1]) {
  const c = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  for (const [a, b, d, e] of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]])
    for (const i of [a, b, d, a, d, e]) out.push(...c(i));
  return out;
}
// A plain hull with one sponson on its +x flank.
const hull = () => new Float32Array(box(box([], [-1.5, 0, -4], [1.5, 3, 4]), [1.5, 0.8, -0.8], [2.3, 2, 0.8]));
const shader = (extra = '') => ({
  uniforms: {},
  vertexShader: '#include <common>\n' + extra + '\n#include <begin_vertex>',
  fragmentShader: '#include <common>\nvec3 N0 = normalize(vN);\n#include <lights_fragment_end>',
});
const THREE = { DataTexture: class { constructor(a) { this.image = { data: a }; } } };

describe('form shading of hulls in flight', () => {
  const { B, out } = A.bakeTile(hull(), null, true);
  const at = (v, u, w) => {
    const V = A.VIEWS[v], ua = V[4], va = V[5];
    const i = Math.floor(((u - B.lo[ua]) / (B.hi[ua] - B.lo[ua])) * (V[2] - 2)) + 1;
    const j = Math.floor(((w - B.lo[va]) / (B.hi[va] - B.lo[va])) * (V[3] - 2)) + 1;
    const o = ((V[1] + j) * 128 + V[0] + i) * 4;
    return { open: out[o + 1] / 255, fall: out[o + 2] / 255, edge: out[o + 3] / 255 };
  };

  it('shades the flank beside and beneath a sponson', () => {
    const free = at(0, 3.3, 1.8).open;
    assert.ok(at(0, 1.0, 1.6).open < free - 0.1);
    assert.ok(at(0, 0, 0.65).open < at(0, 0, 2.5).open - 0.2);
    assert.ok(at(0, 0, 1.6).open > at(0, 1.0, 1.6).open);
  });

  it('lets light fall off down each face', () => {
    assert.ok(at(1, 0, 2.7).fall > at(1, 0, 0.4).fall + 0.4);
    assert.ok(at(0, 0, 1.85).fall > at(0, 0, 0.95).fall + 0.2);
    assert.ok(at(1, 0, 2.9).edge > 0.2);
  });

  it('is on only in flight and shares one field per model', () => {
    assert.equal(A.U.afA.value[0], 0);
    A.set({ x: 0 }); assert.equal(A.U.afA.value[0], 1);
    A.set(null); assert.equal(A.U.afA.value[0], 0);
    const kind = () => ({ type: 'combatTank', info: { nation: 'usa' }, parts: [{ path: [], geo: { attributes: { position: { array: hull() } } }, batch: { mesh: { material: armor.material({ side: {} }) } } }] });
    const k1 = kind(), k2 = kind();
    A.bake(k1, THREE); A.bake(k2, THREE);
    assert.equal(A.stats.baked, 1);
    const m = k1.parts[0].batch.mesh.material, sh = shader();
    m.onBeforeCompile(sh);
    assert.equal(sh.uniforms.afA, A.U.afA);
    assert.equal(sh.uniforms.afHi, m.userData.airForm.hi);
    assert.ok(sh.uniforms.afHi.value[3] > 0);
    assert.match(sh.fragmentShader, /if \(afA\.x > 0\.0\)/);
    assert.equal(armor.material({ ground: true }).userData.airForm, undefined);
    const w = shader('attribute vec4 aK;');
    A.wreck(w, m);
    assert.equal(w.uniforms.afHi, sh.uniforms.afHi);
    assert.match(w.vertexShader, /afHull = aK\.z/);
  });

  it('follows the flight switch that the inset clears', () => {
    assert.match(read('index.html'), /airride\.js"><\/script>\s*<script src="js\/fp\/airform\.js">/);
    assert.match(read('js/fp/cmdunits.js'), /setAir\(eye\) \{\s*air = eye \|\| null;\s*if \(D\.AirForm\) D\.AirForm\.set\(air\);/);
  });
});

describe('form shading baked ahead of takeoff', () => {
  it('bakes one projection at a time and takes its place only when wanted', () => {
    const m = armor.material({ side: {} });
    const K = { type: 'siegeTank', info: { nation: 'ahead' }, parts: [{ path: [], geo: { attributes: { position: { array: hull() } } }, batch: { mesh: { material: m } } }] };
    const had = A.stats.baked;
    let n = 1;
    while (!A.prepare(K, -1)) n++;
    assert.ok(n >= A.VIEWS.length);
    assert.equal(A.stats.baked, had);
    assert.equal(m.userData.airForm.hi.value[3], 0);
    A.bake(K, THREE);
    assert.equal(A.stats.baked, had + 1);
    const F = m.userData.airForm, x = F.lo.value[3], y = F.hi.value[3] - 1, atlas = A.U.afMap.value.image.data;
    const { out } = A.bakeTile(hull(), null, true);
    for (let j = 0; j < 64; j++) assert.deepEqual(atlas.subarray(((y + j) * 1024 + x) * 4, ((y + j) * 1024 + x + 128) * 4), out.subarray(j * 512, (j + 1) * 512));
  });
});
