'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['frame', 'rain', 'airrain', 'cmdterrain', 'airspice', 'airruts', 'terrain', 'yard', 'airyard']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, A = D.AirYard, Y = D.FPYard;
let THREE;
test.before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

const compile = (m) => {
  const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <project_vertex>',
    fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}' };
  m.onBeforeCompile(sh);
  return sh;
};
const HEAD = 'const vec2 OWD = vec2(0.86, 0.51); float gFoot; vec2 odx, ody; uniform sampler2D tVeil; uniform float uVeil; vec2 tapN(float L, vec2 uv, vec2 dx, vec2 dy){ return vec2(0.0); }';
const TAIL = '{ vec2 p = vW.xz; float haze = 0.5; float v = texture2D(tVeil, (p + (haze - 0.5) * 50.0) / uMap).r * uVeil; }';
const ground = () => D.AirRuts.dress(D.AirSpice.dress(D.CmdTerrain.shader.patch({}, 'fly-ground', { tMap: { value: 'spice' }, tVeil: { value: 'veil' } }, '', '', HEAD,
  D.CmdTerrain.shader.groundBody.replace('float ph = wp.x / 2.4 + n1.g * 6.0 + n2.r * 1.6 + n3.r * 0.35;', 'vec3 rp = ripples(p, wp, n1, n2, crest);').replace('float rip = sin(ph * 6.2832);', 'float rip = rp.z * 8.0;'), '', TAIL)));

/** Rock, with spice east of tile 30 and a cliff west of tile 3. */
function map() {
  const T = D.config.terrain, w = 40, h = 40, tiles = [], spiceAmount = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    tiles.push(x < 3 ? T.CLIFF : x < 30 ? T.ROCK : T.SPICE);
    spiceAmount.push(x < 30 ? 0 : 500);
  }
  return D.Map.createFromDef({ width: w, height: h, tiles, spiceAmount });
}
const GATE = [[0, 0, 5.4, 1]];
function place(views, id, type, tx, ty, tw, th, ways) {
  views.set(id, { obj: { userData: { ways: ways || [] } } });
  return { id, type, owner: 'player', tileX: tx, tileY: ty, tileW: tw, tileH: th, buildProgress: 1 };
}
const apron = () => { let m = 0; for (let x = 112; x <= 118; x++) for (let z = 121; z <= 125; z++) m = Math.max(m, A.at(x, z)); return m; };
const run = (sec) => { for (let i = 0; i < sec * 20; i++) A.update(0.05); };
const strip = (L) => L.map(({ x, z, dx, dz, len, bend, k, gate }) => ({ x, z, dx, dz, len, bend, k, gate }));

test('the flight ground takes worked ground without another sampler and keeps spice, ruts and rain', () => {
  const plain = compile(ground()).fragmentShader, m = A.dress(ground()), sh = compile(m), src = sh.fragmentShader;
  assert.ok(src.includes('vec4 yd = ydRead(p, foot)'));
  assert.strictEqual((src.match(/sampler/g) || []).length, (plain.match(/sampler/g) || []).length);
  assert.strictEqual(sh.uniforms.tVeil.value, 'veil', 'the veil stays bound outside a flight');
  assert.ok(src.includes('asEdge(m, w, z)') && src.includes('rtRead(TN'));
  const at = src.indexOf('vec4 yd = ydRead(p);');
  assert.ok(at < src.indexOf('if (cliff > 0.01) {') && at < src.indexOf('float wet = uWet.x'), 'cliffs and rain lie over it');
  const w = compile(D.FPAirRain.dress({ ground: m, outer: ground() }, () => ({})).wetGround).fragmentShader;
  assert.ok(w.includes('vec4 yd = ydRead(p, foot)') && w.includes('arRip = rp.z'));
  assert.strictEqual(A.splice(plain + ' texture2D(tVeil, p);'), null);
  const fly = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'flyover.js'), 'utf8');
  assert.ok(fly.includes('texture2D(tVeil, (p + (haze - 0.5) * 50.0) / uMap).r'));
});

test('reads the ground as the tank view does and lays the same lanes', () => {
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  const mp = map(), t = D.FPTerrain.build(THREE, mp), L = t.mesh.geometry.attributes.layers.array, G = A.grid(mp);
  assert.strictEqual(G.L.length, L.length);
  for (let i = 0; i < L.length; i += 4) for (let c = 0; c < 3; c++) assert.ok(Math.abs(G.L[i + c] - L[i + c]) < 1e-5);
  const views = new Map();
  const game = { map: mp, buildings: [place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE), place(views, 2, 'constructionYard', 16, 10, 2, 2), place(views, 3, 'refinery', 26, 12, 3, 2)] };
  Y.sync(THREE, game, t, views, 0.05, { x: 120, z: 140 });
  const stones = Y.stones, state = Y.state;
  A.enter(THREE, { game, views });
  run(0.1);
  assert.ok(A.stats.lanes >= 3);
  for (const b of game.buildings) assert.deepStrictEqual(strip(A.lanes(b.id)), strip(state.sites.get(b.id).lanes));
  assert.strictEqual(Y.state, state); assert.strictEqual(Y.stones, stones);
  A.leave();
});

test('solid fill stays by the walls and gates, and keeps off spice and cliffs', () => {
  const views = new Map();
  const game = { map: map(), buildings: [place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE), place(views, 2, 'constructionYard', 28, 10, 2, 2), place(views, 3, 'windtrap', 3, 25, 2, 2)] };
  A.enter(THREE, { game, views });
  run(0.1);
  assert.ok(apron() > 0.9, 'apron before the gate');
  assert.ok(A.at(98, 110) > 0.7, 'margin at the wall');
  let sum = 0, n = 0;
  for (let x = 80; x < 92; x++) for (let z = 100; z < 120; z++) { sum += A.at(x, z); n++; }
  assert.ok(sum / n < 0.4, 'only patches further out');
  assert.strictEqual(A.at(200, 300), 0);
  assert.strictEqual(A.at(315, 110), 0, 'spice');
  assert.strictEqual(A.at(15, 260), 0, 'cliff');
  A.leave();
  assert.strictEqual(apron(), 0);
  assert.strictEqual(A.debug(), null);
});

test('grows with construction, fades with its building and leaves its neighbors alone', () => {
  const views = new Map();
  const game = { map: map(), buildings: [place(views, 1, 'constructionYard', 16, 6, 2, 2)] };
  A.enter(THREE, { game, views });
  run(0.1);
  const b = place(views, 2, 'heavyFactory', 10, 10, 3, 2, GATE);
  b.buildProgress = 0.05; game.buildings.push(b);
  run(0.5);
  assert.strictEqual(apron(), 0);
  b.buildProgress = 0.5; run(2);
  const half = apron();
  assert.ok(half > 0.2 && half < 0.8);
  b.buildProgress = 1; run(2);
  assert.ok(apron() > 0.9);
  const kept = A.lanes(1);
  game.buildings = game.buildings.filter((q) => q !== b);
  run(1.5);
  const mid = apron();
  assert.ok(mid > 0.2 && mid < 0.8, 'fades');
  run(2.5);
  assert.strictEqual(apron(), 0);
  assert.strictEqual(A.lanes(1), kept, 'neighbors keep their lanes');
  A.leave();
});

test('follows fog of war', () => {
  const views = new Map(), was = D.Renderer;
  D.Renderer = { shouldDrawBuilding: (g, b) => b.owner === 'player' };
  try {
    const e = place(views, 2, 'heavyFactory', 10, 10, 3, 2, GATE); e.owner = 'enemy';
    A.enter(THREE, { game: { map: map(), buildings: [e] }, views });
    run(0.2);
    assert.strictEqual(apron(), 0);
    D.Renderer.shouldDrawBuilding = () => true;
    run(3);
    assert.ok(apron() > 0.9);
  } finally { A.leave(); D.Renderer = was; }
});

test('loaded before the flyover and hooked into it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('js/fp/airyard.js') > 0 && html.indexOf('js/fp/airyard.js') < html.indexOf('js/fp/flyover.js'));
  const fly = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'flyover.js'), 'utf8');
  for (const k of ['twins', 'probe', 'wear', 'enter', 'update', 'leave']) assert.ok(fly.includes(`D.AirYard.${k}(`));
});

test('only chunks near worked ground wear the twin, and follow the swap to wet ground', () => {
  const views = new Map(), game = { map: map(), buildings: [place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE)] };
  const g = ground(), mats = A.twins(D.FPAirRain.dress({ ground: g, outer: ground() }, () => ({})), () => ({}));
  assert.ok(compile(mats.yardWet).fragmentShader.includes('arRip = rp.z'));
  assert.ok(!compile(g).fragmentShader.includes('ydRead'));
  const part = (x) => ({ o: { material: mats.ground }, box: { min: { x, z: 0 }, max: { x: x + 150, z: 400 } } });
  const W = { mats, parts: [part(50), part(300)], U: { tVeil: { value: { version: 0, image: { width: 40, height: 40, data: new Uint8Array(6400) } } } } };
  A.enter(THREE, { game, views, world: W, renderer: { initTexture() {}, copyTextureToTexture() {} } });
  run(0.1);
  assert.strictEqual(W.parts[0].o.material, mats.yardGround);
  assert.strictEqual(W.parts[1].o.material, mats.ground);
  for (const P of W.parts) P.o.material = mats.wetGround;
  A.wear();
  assert.strictEqual(W.parts[0].o.material, mats.yardWet);
  assert.strictEqual(W.parts[1].o.material, mats.wetGround);
  A.leave();
  assert.strictEqual(W.parts[0].o.material, mats.wetGround);
});
