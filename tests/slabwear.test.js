'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['slabwear', 'numbers', 'scars', 'models', 'drench']) if (fs.existsSync(path.join(__dirname, '..', 'js/fp', f + '.js'))) require(path.join(__dirname, '..', 'js/fp', f + '.js'));
const W = D.FPSlabWear, GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
});
const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};
const model = (type, w = 3, d = 2) => { const o = D.FPModels.building(type, 'player', w, d); return { o, L: D.FPModels.layout(o) }; };
function branches(src) {
  let near = '', far = '', at = 0;
  for (;;) {
    const a = src.indexOf(GATE, at);
    if (a < 0) return { near, far: far + src.slice(at) };
    far += src.slice(at, a);
    const re = /^[ \t]*#(if|ifdef|ifndef|else|endif)\b.*$/gm;
    re.lastIndex = a + GATE.length;
    let depth = 0, mid = -1, end = -1, m;
    while ((m = re.exec(src))) {
      if (m[1].startsWith('if')) depth++;
      else if (m[1] === 'else') { if (!depth) mid = m.index; } else if (depth) depth--;
      else { end = m.index; break; }
    }
    near += src.slice(a, mid); far += src.slice(mid, end);
    at = end;
  }
}
const cell = (sh, L, x, z) => {
  const t = sh.uniforms.tPlan.value.image, P = L.plan;
  const k = ((P.oy + Math.floor((z / P.ext + 0.5) * 64)) * t.width + P.ox + Math.floor((x / P.ext + 0.5) * 64)) * 4;
  return [...t.data.slice(k, k + 4)];
};

test('the slab shader wears in the ground view only, before damage and rain', () => {
  const { L } = model('heavyFactory');
  const sh = compile(L.mats.slab), { near, far } = branches(sh.fragmentShader);
  assert.match(near, /swSand/);
  assert.doesNotMatch(far, /uSw|swSand/);
  assert.doesNotMatch(sh.vertexShader, /uSw|swSand/);
  assert.equal(L.mats.slab.customProgramCacheKey(), 'surf-slab');
  const at = near.indexOf('float swSand'), mix = near.indexOf('col = mix(col, sandC, bSand);');
  assert.ok(at > 0 && at < mix);
  assert.ok(mix < near.indexOf(D.FPScars.DAMAGE(0).slice(0, 40)));
  assert.ok(mix < near.indexOf('uDr.x'));
  for (const k of ['vec2 plan = texture2D(tPlan', 'float rim', 'float macro', 'float meso', 'float mot', 'float bSand;']) assert.ok(near.includes(k), k);
  assert.match(near, /vPart\.x < -1\.0/);
  assert.match(near, /vec2 swS = swB \? vSeed/);
  assert.doesNotMatch(near.slice(near.indexOf('vec3 swT'), mix), /texture2D|discard|dFdx|fwidth/);
  assert.doesNotMatch(compile(L.mats.wall).fragmentShader, /uSw/);
});

test('the off switch restores the slab without a recompile', () => {
  const sh = compile(model('heavyFactory').L.mats.slab);
  assert.ok(sh.uniforms.uSw);
  assert.equal(sh.uniforms.uSw.value, 1);
  W.off = true;
  assert.equal(sh.uniforms.uSw.value, 0);
  W.off = false;
  assert.equal(sh.uniforms.uSw.value, 1);
});

test('paths run out of gates and doors and spice lies at the refinery', () => {
  const f = model('heavyFactory').L, sh = compile(f.mats.slab);
  const tread = cell(sh, f, f.gate.hw * 0.5, 9), middle = cell(sh, f, 0, 9), aside = cell(sh, f, 12, 9);
  assert.ok(tread[2] > 200);
  assert.ok(middle[2] > 120 && middle[2] < tread[2]);
  assert.equal(aside[2], 0);
  assert.equal(middle[3], 255);
  const r = model('refinery').L;
  assert.ok(cell(sh, r, 3, 8.5)[3] < 80);
  assert.ok(cell(sh, r, 3, 9.5)[2] > 60);
  assert.ok(cell(sh, r, -14, -9)[3] > 200);
  const later = model('refinery').L;
  assert.equal(later.plan, r.plan);
  const fresh = model('barracks', 2, 2);
  const way = fresh.o.userData.ways[0];
  assert.ok(cell(sh, fresh.L, 9.3, way[1])[2] > 40);
  assert.equal(fresh.L.mats.slab, f.mats.slab);
});

test('no geometry is added and the plan keeps its contact channels', () => {
  const { o, L } = model('radar', 2, 2), sh = compile(L.mats.slab);
  const slab = o.getObjectByName('body').children.find((c) => c.material === L.mats.slab);
  slab.geometry.computeBoundingBox();
  assert.ok(Math.abs(slab.geometry.boundingBox.min.y + 2) < 1e-5);
  assert.ok(cell(sh, L, 0, 0)[0] > 200);
  assert.equal(cell(sh, L, 9.5, 9.5)[0], 0);
  assert.ok(cell(sh, L, 9.5, 9.5).length === 4 && W);
  assert.doesNotMatch(read('js/fp/slabwear.js'), /Math\.random|BufferGeometry|Mesh\(|heightAt/);
});

test('a failed preparation is dropped and rebuilt later', () => {
  assert.ok(W);
  W.drop();
  assert.equal(W.prepare(), true);
  assert.equal(W.ready(), 2);
  const good = W.sources.bsteel;
  W.drop();
  W.sources.bsteel = () => ({ uniforms: {}, frag: { common: '', color_fragment: 'x' } });
  assert.throws(() => W.prepare());
  assert.equal(W.ready(), 0);
  const bad = W.sources.bsteel();
  assert.equal(W.surface(bad, 'bsteel'), bad);
  W.sources.bsteel = good;
  W.prepare();
  assert.equal(W.ready(), 2);
  assert.match(read('js/fp/tankahead.js'), /D\.FPSlabWear\) add\('slab wear'/);
});

test('the module loads before the models and keeps the script order', () => {
  const html = read('index.html'), i = (n) => html.indexOf(`js/fp/${n}.js`);
  assert.ok(i('slabwear') > 0 && i('slabwear') < i('models'));
  assert.ok(i('footing') < i('yard') && i('yard') < i('scars') && i('scars') < i('models'));
  assert.match(html, /downpour\.js"><\/script>\s*<script src="js\/fp\/drench\.js">/);
});

test('chips are small with lit edges, cracks are rare and oil keeps to gates', () => {
  const { near } = branches(compile(model('heavyFactory').L.mats.slab).fragmentShader);
  assert.doesNotMatch(near, /swRim|bsLine\(swF \+ 0\.04/);
  const w = near.match(/float w = ([\d.]+) \+ ([\d.]+) \* h2, r = ([\d.]+) \+ ([\d.]+) \* h3/);
  assert.ok(w && 2 * (+w[1] + +w[2]) < 0.2 && +w[3] + +w[4] < 0.2);
  const nicks = near.slice(near.indexOf('vec2 swNicks('), near.indexOf('vec2 swNicks(') + 400);
  const cellOf = nicks.match(/floor\(a \/ ([\d.]+)\)/), along = nicks.match(/fract\(a \/ ([\d.]+)\) - 0\.5 - \(bh\(vec2\(c, s \+ 2\.7\)\) - 0\.5\) \* ([\d.]+)\) \* ([\d.]+)/);
  assert.ok(cellOf && along && cellOf[1] === along[1] && along[1] === along[3], 'a chip stays in its own cell');
  assert.ok(0.5 * along[2] * along[3] + +w[1] + +w[2] < 0.5 * along[3], 'a chip is not cut off at the cell edge');
  assert.match(near, /swWall \* swLit/);
  const cw = near.match(/float swCw = ([\d.]+) \+ ([\d.]+)/);
  assert.ok(cw && +cw[1] + +cw[2] < 0.012);
  assert.match(near, /if \(swTop > 0\.5 && \(swGate > 0\.01/);
  assert.match(near, /float swJoint = bsLine\(swJ, 0\.014, px\)/);
  const y = model('repairYard', 2, 2), sh = compile(y.L.mats.slab);
  assert.ok(cell(sh, y.L, 8.5, 0)[2] > 120);
  const r = model('radar', 2, 2).L;
  for (let x = -9; x < 9; x += 1) for (let z = -9; z < 9; z += 1) assert.ok(cell(sh, r, x, z)[2] < 120);
});

test('sand on the slab is the terrain sand and spice runs on over the bank', () => {
  const sh = compile(model('refinery').L.mats.slab), { near } = branches(sh.fragmentShader);
  assert.equal(sh.uniforms.tSwSand.value, D.FPAssets.tex.dsand.diff);
  assert.equal(sh.uniforms.tSwSandN.value, D.FPAssets.tex.dsand.nor);
  const tint = 'mix(vec3(0.95, 0.78, 0.62), vec3(1.12, 0.95, 0.78), ';
  assert.ok(read('js/fp/terrain.js').includes(tint) && near.includes(tint));
  assert.match(near, /float swSand = smoothstep\(-0\.6, 0\.7/);
  const rows = [0, 0.12, 0.27, 0.45, 0.65, 0.85, 1], cols = [{ x: 3, z: 9.7 }, { x: -14, z: -9.7 }];
  const B = { s: { b: { type: 'refinery' }, x: 0, z: 0, hx: 14.7, hz: 9.7 }, C: 2, n: 14, cols, reach: [3, 3], pos: new Float32Array(42) };
  cols.forEach((c, i) => rows.forEach((t, j) => { B.pos[(i * 7 + j) * 3] = c.x; B.pos[(i * 7 + j) * 3 + 2] = c.z + Math.sign(c.z) * t * 3; }));
  const out = W.bank(B, rows);
  assert.ok(out[0] > 0.6 && out[2] > 0.2 && out[2] < out[0] && out[6] === 0);
  assert.ok(out.slice(7).every((v) => v === 0));
  const wet = 'if (uWet.x > 0.0) {\n             float wet = uWet.x';
  assert.ok(read('js/fp/terrain.js').includes(wet));
  const b = { uniforms: {}, vertexShader: 'varying vec4 vBank; vBank = bank;', fragmentShader: 'varying vec4 vBank;' + wet };
  W.footing(b);
  assert.equal(b.uniforms.uSw, W.U.uSw);
  assert.ok(b.fragmentShader.indexOf('vSwSpill > 0.01') > 0 && b.fragmentShader.indexOf('vSwSpill > 0.01') < b.fragmentShader.indexOf(wet));
  const odd = { uniforms: {}, vertexShader: 'a', fragmentShader: 'b' };
  W.footing(odd);
  assert.equal(odd.vertexShader, 'a');
  assert.equal(W.U.uSwBank.value, 0);
  W.drop();
});

test('a failed plan leaves the plan as baked and the building is still made', () => {
  const data = new Uint8Array(64 * 64 * 4).fill(9), tex = { image: { data, width: 64 } }, P = { ext: 32, ox: 0, oy: 0 };
  const ways = [[0, 0, 3, 1], { get 0() { throw new Error('bad'); }, 1: 0 }];
  ways[1][Symbol.iterator] = function* () { yield 0; throw new Error('bad'); };
  assert.equal(W.plan(tex, P, 64, { type: 'refinery', w: 30, d: 20, silos: [] }, ways), false);
  assert.equal(W.plan(tex, P, 64, { type: 'refinery', w: 30, d: 20 }, []), false);
  assert.ok(data.every((v) => v === 9));
  assert.equal(W.plan(null, P, 64, {}, []), false);
  const good = W.plan;
  W.plan = () => { throw new Error('bad'); };
  try {
    const { o, L } = model('windtrap', 4, 3);
    assert.ok(o.getObjectByName('body').children.length > 0 && L.plan);
  } finally { W.plan = good; }
});

test('a failed preparation does not stop the rest of the prewarm', () => {
  const line = read('js/fp/tankahead.js').split('\n').find((l) => l.includes("add('slab wear'"));
  const chores = [], failed = [];
  let dropped = 0;
  const add = (name, fn) => chores.push(fn), fail = (e, c) => failed.push(c.chore);
  new Function('D', 'add', 'fail', line)({ FPSlabWear: { prepare() { throw new Error('bad'); }, drop() { dropped++; } } }, add, fail);
  assert.equal(chores.length, 1);
  assert.doesNotThrow(chores[0]);
  assert.deepEqual(failed, ['slab wear']);
  assert.equal(dropped, 1);
});
