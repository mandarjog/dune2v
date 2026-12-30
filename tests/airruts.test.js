'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['rain', 'airrain', 'cmdterrain', 'airspice', 'airruts']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, A = D.AirRuts, N = A.STRIDE;

const pose = (x, z, a = 0) => ({ x, z, d: { x: Math.cos(a), z: Math.sin(a) } });
function drive(R, x, z, a, len, bend = 0, run = [null, null]) {
  let p = pose(x, z, a);
  for (let i = 0; i < len / 3; i++) {
    const m = a + bend * 1.5; a += bend * 3;
    const q = pose(p.x + Math.cos(m) * 3, p.z + Math.sin(m) * 3, a);
    R.lay(p, q, 1.6, 0.8, run); p = q;
  }
  return { p, run, a };
}
const at = (R, i, k) => R.data[i * N + k];

const compile = (m) => {
  const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}' };
  m.onBeforeCompile(sh);
  return sh;
};
const HEAD = 'const vec2 OWD = vec2(0.86, 0.51); float gFoot; vec2 odx, ody; vec2 tapN(float L, vec2 uv, vec2 dx, vec2 dy){ return vec2(0.0); }';
const ground = (tMap) => D.AirSpice.dress(D.CmdTerrain.shader.patch({}, 'fly-ground', { tMap }, '', '', HEAD,
  D.CmdTerrain.shader.groundBody.replace('float ph = wp.x / 2.4 + n1.g * 6.0 + n2.r * 1.6 + n3.r * 0.35;', 'vec3 rp = ripples(p, wp, n1, n2, crest);').replace('float rip = sin(ph * 6.2832);', 'float rip = rp.z * 8.0;'), '', '// air'));

test('the flight ground reads ruts without another sampler and keeps spice and rain', () => {
  const tMap = { value: 'spice' };
  const plain = compile(ground(tMap)).fragmentShader, m = A.dress(ground(tMap)), sh = compile(m), src = sh.fragmentShader;
  assert.ok(src.includes('rtRead(TN'));
  assert.strictEqual((src.match(/sampler/g) || []).length, (plain.match(/sampler/g) || []).length);
  assert.strictEqual(sh.uniforms.tMap.value, 'spice', 'the spice map stays bound while no ruts lie');
  assert.notStrictEqual(sh.uniforms.tMap, tMap);
  assert.ok(src.includes('asEdge(m, w, z)'));
  assert.ok(src.indexOf('rtRead(TN') < src.indexOf('col = mix(col, rcol, rmask);'), 'rock covers ruts');
  const wet = D.FPAirRain.dress({ ground: m, outer: ground(tMap) }, () => ({}));
  const w = compile(wet.wetGround).fragmentShader;
  assert.ok(w.includes('rtRead(TN') && w.includes('arRip = rp.z'));
  assert.strictEqual(A.splice(plain + ' texture2D(tMap, p);'), null, 'an unknown reader of the spice map turns ruts off');
});

test('a rut is a trench between berms and wears away steadily', () => {
  assert.ok(A.profile(0).depth > 0.99 && A.profile(3.5).depth === 0);
  assert.ok(A.profile(1.65).berm > 0.9 && A.profile(0).berm < 0.01);
  assert.strictEqual(A.left(0), 1); assert.strictEqual(A.left(1), 0);
  for (let a = 0.05; a < 1; a += 0.05) assert.ok(A.left(a) < A.left(a - 0.05));
});

test('stretches join end to end, taper in and out, and follow curves', () => {
  const R = A.record(1000, 1000);
  const { run } = drive(R, 100, 100, 0, 60, 0.06);
  assert.ok(R.laid > 20, 'curves are subdivided');
  for (let i = 1; i < R.laid; i++) assert.ok(Math.hypot(at(R, i, 0) - at(R, i - 1, 2), at(R, i, 1) - at(R, i - 1, 3)) < 1e-3);
  assert.strictEqual(at(R, 0, 8), 0);
  assert.strictEqual(at(R, R.laid - 1, 9), 1);
  R.end(run);
  assert.strictEqual(at(R, R.laid - 1, 9), 0);
  // The middle of a quarter turn lies on the arc.
  const mid = A.curve(pose(10, 0, Math.PI / 2), pose(0, 10, Math.PI), 0.5, 1, Math.hypot(10, 10));
  assert.ok(Math.abs(Math.hypot(mid.x, mid.z) - 10) < 0.6);
});

test('twisting on the spot leaves one scuffed patch', () => {
  const R = A.record(1000, 1000), run = [null, null];
  R.lay(pose(200, 200, 0), pose(200.3, 200, 0.8), 1.6, 0.8, run);
  R.scuff(200.5, 200, 1.6, 0.4, 0.8, 0.6);
  assert.strictEqual(R.laid, 1); assert.strictEqual(at(R, 0, 19), 1);
});

test('repeated passes churn the ground up to a limit', () => {
  const R = A.record(1000, 1000);
  drive(R, 100, 300, 0, 60);
  const one = at(R, R.laid - 1, 17);
  for (let i = 0; i < 8; i++) drive(R, 100, 300, 0, 60);
  const many = at(R, R.laid - 1, 17);
  assert.ok(one < 0.1 && many > 0.5 && many <= 1, `${one} ${many}`);
  assert.ok(A.churnOf(1000) <= 1);
});

test('no ruts on concrete', () => {
  const R = A.record(1000, 1000, (x) => x > 130);
  drive(R, 100, 300, 0, 90);
  for (let i = 0; i < R.laid; i++) assert.ok(at(R, i, 0) <= 130);
});

test('quicksand erases ruts for good and later ruts stay', () => {
  const R = A.record(1000, 1000);
  drive(R, 100, 400, 0, 150);
  R.scuff(160, 405, 1.6, 0.4, 0, 1);
  const all = R.count();
  assert.ok(R.count(160, 400, 10) > 3);
  R.churn([{ x: 160, z: 400, erase: 20 }]);
  assert.strictEqual(R.count(160, 400, 12), 0);
  assert.ok(R.count() > all * 0.6);
  assert.strictEqual(R.passes(160, 400), 0);
  R.churn([]);
  drive(R, 140, 400, 0, 40);
  assert.ok(R.count(160, 400, 10) > 3);
  R.churn([{ x: 160, z: 400, r: 12, churn: 1 }]);
  assert.strictEqual(R.count(160, 400, 12), 0);
});

test('wind and time fill ruts in', () => {
  const R = A.record(1000, 1000), S = A.record(1000, 1000);
  drive(R, 100, 100, 0, 30); drive(S, 100, 100, 0, 30);
  for (let i = 0; i < 110; i++) { R.step(1); S.step(1, 2); }
  assert.ok(R.count() > 0); assert.strictEqual(S.count(), 0);
});

test('flight listens to the shared effects, hides the old ribbon only in its own scene, and restores all on landing', async () => {
  const THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const scene = new THREE.Scene(), group = new THREE.Group(), geo = new THREE.BufferGeometry();
  geo.setAttribute('across', new THREE.Float32BufferAttribute([0, 0, 0, 0], 4));
  geo.setDrawRange(0, 60);
  const old = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: { laid: { value: 10 } } }));
  const before = () => {}; old.onBeforeRender = before; group.add(old);
  let calls = 0;
  const fx = { group, tracks() { calls++; }, endTracks() {}, churn() {}, clearTracks() {}, impact() {} };
  const orig = Object.assign({}, fx);
  const v = { mark: { run: [null, null] }, obj: new THREE.Object3D(), parts: { mounts: [] }, info: { tread: 1.6, treadW: 0.8 }, hull: 0 };
  v.obj.position.set(300, 0, 300);
  const hidden = Object.assign({}, v, { mark: {}, obj: new THREE.Object3D() }); hidden.obj.visible = false; hidden.obj.position.set(500, 0, 500);
  const terrain = { U: { tMap: { value: {} }, uMap: { value: new THREE.Vector2(1000, 1000) } }, heightAt: () => 0 };
  A.enter(THREE, { scene, camera: new THREE.PerspectiveCamera(), terrain, fx, units: new Map([[1, v], [2, hidden]]) });
  fx.tracks(pose(100, 100), pose(103, 100), 1.6, 0.8, [null, null]);
  assert.strictEqual(calls, 1, 'the inset still gets its tracks');
  assert.strictEqual(A.count(), 1);
  for (let i = 0; i < 30; i++) { v.hull += 0.05; hidden.hull += 0.05; A.update(0.02); }
  assert.strictEqual(A.count(300, 300, 5), 1);
  assert.strictEqual(A.count(500, 500, 5), 0, 'unseen vehicles leave nothing');
  old.onBeforeRender(null, scene, null, geo); assert.strictEqual(geo.drawRange.count, 0);
  old.onAfterRender(); assert.strictEqual(geo.drawRange.count, 60);
  old.onBeforeRender(null, new THREE.Scene(), null, geo); assert.strictEqual(geo.drawRange.count, 60);
  fx.churn([{ x: 100, z: 100, erase: 20 }]);
  assert.strictEqual(A.count(100, 100, 10), 0);
  fx.clearTracks(); assert.strictEqual(A.count(), 0);
  A.leave();
  for (const k in orig) assert.strictEqual(fx[k], orig[k]);
  assert.strictEqual(old.onBeforeRender, before);
  assert.ok(!Object.prototype.hasOwnProperty.call(old, 'onAfterRender'));
});

test('loaded before the flyover and hooked into it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('js/fp/airruts.js') > 0 && html.indexOf('js/fp/airruts.js') < html.indexOf('js/fp/flyover.js'));
  const fly = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'flyover.js'), 'utf8');
  for (const k of ['dress', 'enter', 'update', 'leave']) assert.ok(fly.includes(`D.AirRuts.${k}(`));
});
