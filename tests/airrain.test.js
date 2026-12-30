const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
for (const f of ['rain', 'airrain', 'cmdterrain']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, A = D.FPAirRain;

const compile = (m) => {
  const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}' };
  m.onBeforeCompile(sh);
  return sh;
};
const RIP = 'float rip = rp.z * 8.0;';
const ground = () => D.CmdTerrain.shader.patch({}, 'fly-ground', {}, '', '', '', D.CmdTerrain.shader.groundBody.replace('float rip = sin(ph * 6.2832);', RIP), '', '');
const outer = () => D.CmdTerrain.shader.patch({}, 'fly-outer', {}, '', '', '', 'gE = vec3(0.0);', '', '');

test('faster flight draws streaks out less than in proportion and thins them, without jumps', () => {
  const still = A.flight(0);
  assert.deepStrictEqual(still, { rush: 0, keep: 1, expo: 1, soft: 0 });
  let prev = still;
  for (let s = 1; s <= 120; s++) {
    const F = A.flight(s);
    assert.ok(F.rush > prev.rush && F.rush < s && F.rush - prev.rush < 1);
    assert.ok(F.keep <= prev.keep && F.keep >= 0.5 && F.expo > 0.5);
    prev = F;
  }
  // At boost the airstream outweighs the fall of the drops, but by far less than the true 95 m/s.
  assert.ok(A.flight(95).rush > 12 && A.flight(95).rush < 45);
});

test('rain layers nest from far to near and each drop has one layer', () => {
  const L = A.LAYERS, s = A.seeds(), count = L.map(() => 0);
  for (let i = 1; i < L.length; i++) assert.ok(L[i].box[0] < L[i - 1].box[0] && L[i].fade[0] < L[i - 1].fade[0]);
  assert.ok(L[0].alpha < L[1].alpha && L[1].alpha < L[2].alpha);
  for (let i = 3; i < s.length; i += 4) count[Math.floor(s[i])]++;
  assert.deepStrictEqual(count, L.map((l) => l.n));
});

test('soaked ground splices into the flight terrain inside the wet branch and adds no sampler', () => {
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'flyover.js'), 'utf8').includes(RIP));
  for (const [make, out] of [[ground, false], [outer, true]]) {
    const plain = compile(make()).fragmentShader;
    assert.ok(!plain.includes('uAR'), 'the shared terrain is untouched');
    const mats = A.dress({ ground: ground(), outer: outer() }, () => ({})), m = out ? mats.wetOuter : mats.wetGround, sh = compile(m), src = sh.fragmentShader;
    assert.strictEqual(compile(out ? mats.outer : mats.ground).fragmentShader, plain, 'dry ground keeps its own shader');
    assert.notStrictEqual(src, plain);
    assert.match(m.customProgramCacheKey(), /airrain$/);
    assert.strictEqual(sh.uniforms.uAR, A.U.uAR);
    assert.strictEqual((src.match(/sampler/g) || []).length, (plain.match(/sampler/g) || []).length);
    const call = src.indexOf('arSoak(lvl');
    assert.ok(call > src.indexOf('if (uWet.x > 0.0'));
    // The shared look stays behind for comparison.
    assert.ok(src.includes('} else if (uWet.x > 0.0)'));
  }
});

test('a terrain shader without the anchors is left as it was', () => {
  assert.strictEqual(A.splice('void main() {}', false), null);
  const warn = console.warn; console.warn = () => {};
  try {
    const bare = { onBeforeCompile() {}, customProgramCacheKey: () => 'x' };
    const sh = compile(A.dress({ ground: bare, outer: bare }, () => ({})).wetGround);
    assert.ok(!sh.fragmentShader.includes('uAR') && !sh.uniforms.uAR);
  } finally { console.warn = warn; }
});

test('the soaked twins are worn only while the ground is wet, also on a second flight', () => {
  const mats = A.dress({ ground: ground(), outer: outer() }, () => ({}));
  const g = { material: mats.ground }, st = { material: 'stone' }, o = { material: mats.outer };
  const W = { mats, parts: [{ o: g }, { o: st, stone: true }], outer: { group: { traverse: (f) => f(o) } } };
  const wet = D.FPRain.wetU.uWet.value;
  wet[0] = 0; A.tend(W);
  assert.strictEqual(g.material, mats.ground);
  wet[0] = 0.5; A.tend(W);
  assert.deepStrictEqual([g.material, o.material, st.material], [mats.wetGround, mats.wetOuter, 'stone']);
  g.material = mats.ground; // a new flight dresses the ground again
  A.tend(W);
  assert.strictEqual(g.material, mats.wetGround);
  wet[0] = 0; A.tend(W);
  assert.deepStrictEqual([g.material, o.material], [mats.ground, mats.outer]);
  assert.strictEqual(A.probe(W).length, 2);
});

test('in flight every streak follows the one airstream', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'airrain.js'), 'utf8');
  const rel = src.match(/vec3 rel = ([^;]*);/)[1];
  assert.match(rel, /- move$/);
  assert.match(rel, /mix\(1\.0, k, loose\)/);
});
