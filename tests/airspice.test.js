const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
for (const f of ['rain', 'airrain', 'cmdterrain', 'airspice']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, A = D.AirSpice;

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const compile = (m) => {
  const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}' };
  m.onBeforeCompile(sh);
  return sh.fragmentShader;
};
const HEAD = 'const vec2 OWD = vec2(0.86, 0.51); float gFoot; vec2 odx, ody;';
const RIP = 'float rip = rp.z * 8.0;';
const flightBody = () => D.CmdTerrain.shader.groundBody.replace('float ph = wp.x / 2.4 + n1.g * 6.0 + n2.r * 1.6 + n3.r * 0.35;', 'vec3 rp = ripples(p, wp, n1, n2, crest);').replace('float rip = sin(ph * 6.2832);', RIP);
const ground = () => D.CmdTerrain.shader.patch({}, 'fly-ground', {}, '', '', HEAD, flightBody(), '', '');
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test('the flight ground swaps in the new spice and keeps everything around it', () => {
  const plain = compile(ground()), m = A.dress(ground()), src = compile(m);
  assert.ok(src.includes('asEdge(m, w, z)'));
  assert.ok(!src.includes('gE = vec3(1.0, 0.45, 0.15)'));
  assert.ok(!plain.includes('asEdge'), 'the shared terrain is untouched');
  assert.strictEqual((src.match(/sampler/g) || []).length, (plain.match(/sampler/g) || []).length, 'no sampler added');
  assert.strictEqual((src.match(/uniform /g) || []).length, (plain.match(/uniform /g) || []).length, 'no uniform added');
  const tail = 'col = mix(col, gcol, gmask);';
  assert.strictEqual(src.slice(src.indexOf(tail)), plain.slice(plain.indexOf(tail)));
  const count = (s, ch) => s.split(ch).length;
  assert.strictEqual(count(src, '{'), count(src, '}'));
  assert.strictEqual(count(src, '('), count(src, ')'));
  assert.strictEqual(m.customProgramCacheKey(), 'fly-ground-airspice');
  assert.strictEqual(compile({ onBeforeCompile: A.plain }), plain);
});

test('rain-soaked twins inherit the new spice and keep their anchors', () => {
  const mats = D.FPAirRain.dress({ ground: A.dress(ground()), outer: D.CmdTerrain.shader.patch({}, 'fly-outer', {}, '', '', '', 'gE = vec3(0.0);', '', '') }, () => ({}));
  const wet = compile(mats.wetGround);
  assert.ok(wet.includes('asEdge(m, w, z)') && wet.includes('arSoak(lvl'));
  assert.match(mats.wetGround.customProgramCacheKey(), /airspice-airrain$/);
});

test('flyover dresses the ground before rain twins are made, and the page loads the module', () => {
  const fly = read('js/fp/flyover.js');
  for (const a of ['vec3 rp = ripples(', 'float gFoot;', 'const vec2 OWD', RIP]) assert.ok(fly.includes(a), a);
  const at = fly.indexOf('D.AirSpice.dress(ground)');
  assert.ok(at > 0 && at < fly.indexOf('D.FPAirRain.dress('));
  const html = read('index.html');
  assert.ok(html.indexOf('js/fp/airspice.js') > 0 && html.indexOf('js/fp/airspice.js') < html.indexOf('js/fp/flyover.js'));
  assert.ok(!read('js/fp/cmdterrain.js').includes('AirSpice'));
});

test('a shader without the anchors is left alone', () => {
  assert.strictEqual(A.splice('void main() {}'), null);
  const shared = compile(D.CmdTerrain.shader.patch({}, 'cmd-ground', {}, '', '', '', D.CmdTerrain.shader.groundBody, '', ''));
  assert.strictEqual(A.splice(shared), null, 'the command view shader cannot take it');
});

test('thick spice is darker and fuller than thin, and harvesting thins it back to sand', () => {
  const sand = [0.47, 0.335, 0.21];
  // Map values as cmdterrain stores them: 150, 270 and 600 units of spice.
  const [thin, light, thick] = [150, 270, 600].map((v) => A.depth(Math.min(1, (0.25 + 0.75 * Math.min(1, v / 600)) * 1.1)));
  assert.ok(lum(A.mean(thick)) < lum(A.mean(light)) * 0.8);
  assert.ok(lum(A.mean(light)) < lum(A.mean(thin)));
  assert.ok(A.fill(thick) > A.fill(light));
  const c = A.mean(thick);
  assert.ok(c[0] > c[1] * 2.5 && c[1] > c[2], 'still rust red');
  let prev = -1;
  for (let s = 0; s <= 1; s += 0.02) {
    const k = A.fill(A.depth(s));
    assert.ok(k >= prev && k < 1);
    prev = k;
  }
  assert.strictEqual(A.cover(A.depth(0)), 0);
  A.mean(A.depth(0)).forEach((v, i) => assert.ok(Math.abs(v - sand[i]) < 0.03));
});

test('the average colour stays near that of the shared look', () => {
  // Measured means of the shared spice body at three depths.
  for (const [dep, want] of [[0.3, [0.481, 0.193, 0.086]], [0.7, [0.378, 0.14, 0.063]], [1.3, [0.27, 0.077, 0.037]]]) {
    A.body(dep).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.08, `${dep}: ${v}`));
  }
});

test('softened drift edges cover the intended share of the ground', () => {
  const r = D.CmdTerrain.util.rng(5), Z = [];
  for (let i = 0; i < 20000; i++) Z.push(Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(2 * Math.PI * r()));
  for (const w of [A.T.soft, A.T.soft + 0.6]) for (const m of [0.2, 0.5, 0.72, 0.92]) {
    const th = A.threshold(m, w);
    let s = 0;
    for (const z of Z) { const t = Math.min(1, Math.max(0, (z - th + w) / (2 * w))); s += t * t * (3 - 2 * t); }
    assert.ok(Math.abs(s / Z.length - m) < 0.03, `${m} @ ${w}: ${s / Z.length}`);
  }
});

test('fine detail fades smoothly as the pixel footprint grows', () => {
  assert.deepStrictEqual(A.detail(0.05), { fine: 1, mid: 1, crust: 1 });
  assert.deepStrictEqual(A.detail(5), { fine: 0, mid: 0, crust: 0 });
  let prev = A.detail(0);
  for (let f = 0.01; f < 3; f += 0.01) {
    const d = A.detail(f);
    for (const k in d) assert.ok(d[k] <= prev[k] && prev[k] - d[k] < 0.05);
    assert.ok(d.fine <= d.crust && d.crust <= d.mid);
    prev = d;
  }
});

test('the body is only trimmed slightly between sunset and overcast', () => {
  assert.strictEqual(A.sky(Math.sin((18 * Math.PI) / 180)), 1);
  const g = A.sky(Math.sin((40 * Math.PI) / 180));
  assert.ok(g > 0.9 && g < 1.1);
});

test('patches lean with the wind by at most 2:1 and no cracked bedrock is used', () => {
  for (const k of ['patch', 'drift', 'lobe']) assert.ok(A.T[k][0] / A.T[k][1] >= 1 && A.T[k][0] / A.T[k][1] <= 2, k);
  const src = compile(A.dress(ground()));
  const block = src.slice(src.indexOf('if (spice > 0.01) {'), src.indexOf('col = mix(col, gcol, gmask);'));
  assert.ok(!/, 1\.0\)/.test(block) && !block.includes('tapN(1.0'));
  assert.ok(block.includes('rpz'), 'ripples take part in the sorting');
});
