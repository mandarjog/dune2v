'use strict';
const { test, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['slabwear', 'numbers', 'scars', 'models', 'works', 'turrets', 'ruins', 'airslabs', 'airroofs', 'airfacade', 'airworks', 'airwreck', 'airahead']) if (fs.existsSync(fp(f))) require(fp(f));
let THREE, scene, game, id = 1;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
  game = { fx: [], buildings: [], units: [], projectiles: [] };
});
afterEach(() => { D.AirWreck.leave(); D.AirRoofs.leave(); D.AirWorks.leave(); if (D.AirSlabs) D.AirSlabs.off = false; scene.clear(); });

const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};
const world = () => ({ U: { uSand: { value: new THREE.Vector3(0.5, 0.3, 0.2) }, uRock: { value: new THREE.Vector3(0.2, 0.15, 0.1) }, uSun: { value: new THREE.Vector3(0, 1, 0) } } });
function view(type) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id: id++, type, owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  scene.add(obj);
  D.AirWorks.enter(THREE, scene, game);
  D.AirWreck.enter(THREE, { game, scene, camera: new THREE.PerspectiveCamera(), ground: () => 0, fx: null });
  D.AirRoofs.prepare(THREE, b, obj, Infinity);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj), L: D.FPModels.layout(obj) };
  D.FPScars.sync(game, b, v, 0.05);
  for (let i = 0; i < 100 && v.airRoof === undefined; i++) {
    D.AirRoofs.sync(THREE, b, v, game);
    if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  assert.ok(v.airRoof, type);
  return v;
}
const part = (v, key) => v.airRoof.list.find((e) => e.m0.customProgramCacheKey() === key && e.o.parent.name === 'body');
const without = (m) => { const A = D.AirSlabs; D.AirSlabs = undefined; try { return compile(m); } finally { D.AirSlabs = A; } };
const samplers = (s) => (s.match(/sampler2D/g) || []).length;
const fresh = () => { delete require.cache[require.resolve(fp('airslabs'))]; require(fp('airslabs')); return D.AirSlabs; };
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const count = (s, c) => s.split(c).length - 1;

test('the flight slab wears sand, oil and spice before damage, in the same program', () => {
  const v = view('refinery'), e = part(v, 'surf-slab');
  const sh = compile(e.m1), f = sh.fragmentShader, old = without(e.m1);
  assert.match(f, /float swSand/);
  assert.match(f, /swSpice\(swWp/);
  assert.match(f, /swOil = clamp/);
  assert.match(f, /vec3 swSc = uAslSand/);
  assert.equal(e.m1.customProgramCacheKey(), 'surf-slab-air');
  assert.equal(samplers(f), samplers(old.fragmentShader));
  assert.equal(sh.vertexShader, old.vertexShader);
  const at = f.indexOf('if (uAsl > 0.5 && boxed && vPart.x < -1.0'), mix = f.indexOf('col = mix(col, sandC, bSand);');
  assert.ok(at > 0 && at < mix);
  assert.ok(mix < f.indexOf('if (wState.x > 0.0 && ') || f.indexOf('wState.x', mix) > mix);
  const body = f.slice(at, mix);
  assert.doesNotMatch(body, /dFdx|dFdy|fwidth|texture2D|discard|\*\s*\*|\/\s*\*[^/]|\buSw|bsLine|tSwSand/);
  assert.equal(count(body, '{'), count(body, '}'));
  assert.equal(count(body, '('), count(body, ')'));
  // The seed of loose concrete holds still wherever a tile centre puts it.
  const seed = body.match(/floor\(\(swWp - vObj\.xz\) \* ([\d.]+) \+ ([\d.]+)\)/);
  assert.ok(seed);
  for (let k = 0; k < 100; k++) {
    const q = (5 * k) * Number(seed[1]) + Number(seed[2]);
    assert.equal(Math.floor(q - 0.01), Math.floor(q + 0.01));
  }
  assert.match(body, /swChip = swIn\(swCh, swPx\) \* aslFine/);
  // The roof deck is left alone.
  const deck = (s) => s.slice(s.indexOf('if (boxed && bN.y > 0.9 && y > 2.5'), s.indexOf('// Sawn bays'));
  assert.equal(deck(f), deck(old.fragmentShader));
  assert.equal(compile(part(v, 'surf-clad').m1).fragmentShader, without(part(v, 'surf-clad').m1).fragmentShader);
  assert.match(compile(part(v, 'surf-bsteel').m1).fragmentShader, /uAsl > 0\.5 && boxed && vPlan\.z > 0\.5 && tall < 0\.03/);
});

test('the repair deck wears too, and the gates select the geometry they are meant for', () => {
  D.AirWorks.enter(THREE, scene, game);
  const v = view('repairYard'), e = part(v, 'surf-wall');
  const f = compile(e.m1).fragmentShader;
  assert.match(f, /uAsl > 0\.5 && boxed && abs\(vPart\.x - 0\.8\) < 0\.03 && abs\(vPart\.y - 1\.0\) < 0\.03/);
  const at = f.indexOf('if (uAsl > 0.5 && boxed'), body = f.slice(at, f.indexOf('col = mix(col, sandC, bSand);'));
  assert.doesNotMatch(body, /\*\s*\*|dFdx|texture2D/);
  assert.equal(count(body, '('), count(body, ')'));
  const P = e.g1.attributes.bPart.array, B = e.g1.attributes.bBox.array;
  let n = 0;
  for (let i = 0; i < P.length; i += 4) if (Math.abs(P[i] - 0.8) < 0.03 && Math.abs(P[i + 1] - 1) < 0.03 && B[i + 2] > 0 && Math.min(B[i + 2], B[i + 3]) > 3) n++;
  assert.ok(n > 0);
  const s = part(v, 'surf-slab').g1.attributes.bPart.array;
  let k = 0;
  for (let i = 0; i < s.length; i += 4) if (s[i] < -1 && s[i + 1] < 1.5) k++;
  assert.ok(k > 0);
});

test('the off switch is its own uniform and landing lets go of everything', () => {
  const A = D.AirSlabs;
  assert.ok(A);
  const v = view('heavyFactory'), e = part(v, 'surf-slab'), sh = compile(e.m1);
  A.enter(world());
  assert.equal(sh.uniforms.uAsl.value, 1);
  assert.deepEqual(sh.uniforms.uAslSand.value, [0.5, 0.3, 0.2]);
  A.off = true;
  assert.equal(sh.uniforms.uAsl.value, 0);
  assert.equal(D.FPSlabWear.off, false);
  A.off = false;
  assert.equal(sh.uniforms.uAsl.value, 1);
  D.FPSlabWear.off = true;
  assert.equal(sh.uniforms.uAsl.value, 1);
  D.FPSlabWear.off = false;
  // The inset borrows the shared model.
  new THREE.Scene().add(v.obj);
  assert.equal(e.o.material, e.m0);
  const shared = compile(e.m0);
  assert.doesNotMatch(shared.fragmentShader, /uAsl|asl/);
  assert.equal(shared.uniforms.uAsl, undefined);
  assert.equal(e.m0.customProgramCacheKey(), 'surf-slab');
  const fp0 = D.FP;
  D.FP = { debug: () => ({ scene }) };
  try {
    e.m1.onBeforeRender(null, new THREE.Scene(), null, e.g1, e.o);
    assert.equal(sh.uniforms.uAsl.value, 0);
    e.m1.onBeforeRender(null, scene, null, e.g1, e.o);
    assert.equal(sh.uniforms.uAsl.value, 1);
  } finally { D.FP = fp0; }
  scene.add(v.obj);
  D.AirRoofs.leave();
  assert.equal(e.o.material, e.m0);
  assert.equal(sh.uniforms.uAsl.value, 0);
  assert.equal(A.held(), 0);
  assert.deepEqual(sh.uniforms.uAslSand.value, [0.47, 0.335, 0.21]);
  D.AirRoofs.tend(THREE, game, new Map());
  assert.equal(sh.uniforms.uAsl.value, 0);
});

test('a failure falls back to the old slabs', () => {
  const e = part(view('radar'), 'surf-slab').m1, old = without(e);
  const keep = D.AirSlabs, W = D.FPSlabWear;
  try {
    let A = fresh();
    D.FPSlabWear = { U: W.U, stats: {}, surface() { throw new Error('no'); } };
    assert.equal(quiet(() => A.prepare()), true);
    D.FPSlabWear = W;
    assert.equal(compile(e).fragmentShader, old.fragmentShader);
    A = fresh();
    const odd = { uniforms: {}, fragmentShader: old.fragmentShader.replace('rTilt * (1.0 - bSand * 0.6)', 'rTilt') }, was = odd.fragmentShader;
    assert.equal(quiet(() => A.patch(odd, 'surf-slab')), false);
    assert.equal(odd.fragmentShader, was);
    assert.deepEqual(odd.uniforms, {});
    A = fresh();
    const sh = compile(e), w = world();
    A.enter(w);
    assert.equal(sh.uniforms.uAsl.value, 1);
    w.U.uSand.value.x = NaN;
    quiet(() => D.AirRoofs.tend(THREE, game, new Map()));
    assert.equal(sh.uniforms.uAsl.value, 0);
    A.leave();
    A.enter(world());
    assert.equal(sh.uniforms.uAsl.value, 1);
    const fp0 = D.FP;
    D.FP = { debug: () => ({ renderer: { info: { programs: [{ diagnostics: { runnable: false }, cacheKey: 'surf-slab-air' }] } } }) };
    try { quiet(() => { for (let i = 0; i < 40; i++) A.tend(); }); } finally { D.FP = fp0; }
    assert.equal(compile(e).fragmentShader, old.fragmentShader);
    A.leave(); A.enter(world());
    assert.equal(A.U.uAsl.value, 0);
    assert.notEqual(e.customProgramCacheKey(), 'surf-slab-air');
  } finally { D.FPSlabWear = W; D.AirSlabs = keep; }
});

test('the text is prepared in slices ahead of takeoff and uses no Math.random', () => {
  assert.ok(D.AirSlabs);
  const keep = D.AirSlabs, A = fresh(), rnd = Math.random, stats = Object.assign({}, D.FPSlabWear.stats), cached = D.FPSlabWear.ready();
  const keys = ['AirAhead', 'AirShade', 'AirWorks', 'AirRoofs', 'AirWreck', 'AirSite', 'FP', 'AirSteady', 'AirRuts', 'CmdUnits'];
  const was = Object.fromEntries(keys.map((k) => [k, D[k]]));
  let calls = 0;
  try {
    Math.random = () => { calls++; return 0.5; };
    assert.equal(A.prepare(), false);
    assert.equal(A.ready(), false);
    let n = 1;
    while (!A.prepare()) n++;
    assert.ok(n >= 3);
    A.enter(world()); A.tend(); A.leave();
    assert.equal(calls, 0);
    Math.random = rnd;
    assert.deepEqual(D.FPSlabWear.stats, stats);
    if (!cached) assert.equal(D.FPSlabWear.ready(), 0);
    for (const k of keys) D[k] = undefined;
    delete require.cache[require.resolve(fp('airahead'))]; require(fp('airahead'));
    let readyAtProbe = null;
    D.AirWorks = { prepare: () => true, probe: () => { if (readyAtProbe === null) readyAtProbe = A.ready(); return []; } };
    const ctx = { game: { buildings: [], units: [] }, units: new Map(), buildings: new Map(), world: {}, view: { renderer: {}, scene, camera: new THREE.PerspectiveCamera() } };
    for (let i = 0; i < 20; i++) D.AirAhead.prepareBefore(THREE, ctx);
    assert.equal(readyAtProbe, true);
    A.enter(world());
    D.AirAhead.enter(THREE, { game: ctx.game, camera: ctx.view.camera });
    assert.equal(A.ready(), true);
    D.AirAhead.leave();
    A.leave();
    assert.equal(A.held(), 0);
  } finally { Math.random = rnd; Object.assign(D, was); D.AirSlabs = keep; }
  const html = read('index.html'), fly = read('js/fp/flyover.js');
  assert.ok(html.indexOf('js/fp/airslabs.js') > 0 && html.indexOf('js/fp/airslabs.js') < html.indexOf('js/fp/airroofs.js'));
  assert.match(fly, /D\.AirSlabs\.enter\(W\)/);
  assert.doesNotMatch(read('js/fp/airslabs.js'), /Math\.random/);
});
