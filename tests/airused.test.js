'use strict';
const { test, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['slabwear', 'numbers', 'scars', 'models', 'works', 'turrets', 'ruins', 'site', 'airslabs', 'airused', 'airroofs', 'airfacade', 'airworks', 'airwreck', 'airsite', 'airahead']) if (fs.existsSync(fp(f))) require(fp(f));
let THREE, scene, game, views;
const TRAPS = [2, 9, 11, 15, 17, 21], SILOS = [13, 20, 23, 24];

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});
afterEach(() => { land(); if (D.AirUsed) D.AirUsed.off = false; scene.clear(); });

const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const count = (s, c) => s.split(c).length - 1;
function base() {
  game = { fx: [], buildings: [], units: [], projectiles: [], power: {} };
  const add = (id, type) => { const { tileW, tileH } = D.DATA.buildings[type]; game.buildings.push({ id, type, owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 }); };
  TRAPS.forEach((id) => add(id, 'windtrap')); SILOS.forEach((id) => add(id, 'silo')); add(30, 'refinery');
  game.buildings.sort((a, b) => a.id - b.id);
}
function takeoff() {
  views = new Map();
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 30, 60);
  D.AirWorks.enter(THREE, scene, game);
  D.AirSite.enter(THREE, { game, scene, camera, state: { time: 10 }, views });
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
  if (D.AirUsed) D.AirUsed.enter(game);
}
function land() { D.AirWreck.leave(); D.AirSite.leave(); D.AirRoofs.leave(); D.AirWorks.leave(); }
function model(b) {
  const obj = D.FPModels.building(b.type, 'player', b.tileW, b.tileH);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj), L: D.FPModels.layout(obj) };
  views.set(b.id, v);
  return v;
}
function step(b, v, n = 1) { for (let i = 0; i < n; i++) { D.FPScars.sync(game, b, v, 0.05); D.AirRoofs.sync(THREE, b, v, game); D.AirWreck.sync(THREE, b, v); } }
function view(b) {
  const v = model(b);
  D.AirRoofs.prepare(THREE, b, v.obj, Infinity);
  D.AirRoofs.prepare(THREE, b, v.obj, Infinity);
  step(b, v);
  assert.ok(v.airRoof, b.type);
  return v;
}
const of = (type) => game.buildings.filter((b) => b.type === type);
function print(v) {
  let h = 7;
  for (const e of v.airRoof.list) for (const k of ['position', 'color', 'aRoof']) {
    const a = e.g1.attributes[k];
    if (!a) continue;
    for (let i = 0; i < a.array.length; i += 3) h = (h * 31 + Math.round(a.array[i] * 100)) % 1000000007;
  }
  return h;
}
const prints = (type) => of(type).map((b) => print(views.get(b.id)));
const part = (v, key) => v.airRoof.list.find((e) => e.m0.customProgramCacheKey() === key && e.o.parent.name === 'body');
const code = (g) => (g.attributes.aRoof ? g.attributes.aRoof.array[2] : 0);
const without = (m) => { const A = D.AirUsed; D.AirUsed = undefined; try { return compile(m); } finally { D.AirUsed = A; } };
const fresh = () => { delete require.cache[require.resolve(fp('airused'))]; require(fp('airused')); return D.AirUsed; };

test('six windtraps and four silos each wear a look of their own', () => {
  base(); takeoff();
  for (const b of game.buildings) view(b);
  assert.equal(new Set(prints('windtrap')).size, 6);
  assert.equal(new Set(prints('silo')).size, 4);
  for (const type of ['windtrap', 'silo']) {
    const codes = of(type).map((b) => code(part(views.get(b.id), 'surf-clad').g1));
    assert.equal(new Set(codes).size, codes.length);
    assert.ok(codes.every((c) => c > 1.5));
    const tris = of(type).map((b) => views.get(b.id).airRoof.list.reduce((s, e) => s + e.g1.attributes.position.count, 0));
    assert.ok(new Set(tris).size >= codes.length - 1, 'different fittings');
  }
  const ref = views.get(30);
  assert.ok(ref.airRoof.list.every((e) => code(e.g1) <= 1), 'other buildings are left alone');
});

test('the look stays across flights and when a neighbour is lost', () => {
  base(); takeoff();
  for (const b of game.buildings) view(b);
  const was = prints('windtrap'), silos = prints('silo');
  land();
  assert.ok(D.AirUsed);
  assert.equal(D.AirUsed.held(), 0);
  assert.equal(D.AirUsed.U.uUsed.value, 0);
  game.buildings = game.buildings.filter((b) => b.id !== TRAPS[0]);
  takeoff();
  for (const b of game.buildings.slice().reverse()) view(b);
  assert.deepEqual(prints('windtrap'), was.slice(1));
  assert.deepEqual(prints('silo'), silos);
});

test('the off switch gives back the old looks and the shared model is untouched', () => {
  base(); takeoff();
  for (const b of game.buildings) view(b);
  const on = prints('windtrap'), v = views.get(TRAPS[0]), e = part(v, 'surf-clad');
  const sh = compile(e.m1);
  assert.equal(sh.uniforms.uUsed.value, 1);
  const draws = v.airRoof.list.length;
  new THREE.Scene().add(v.obj);
  for (const q of v.airRoof.list) { assert.equal(q.o.geometry, q.g0); assert.equal(q.o.material, q.m0); assert.equal(q.g0.attributes.aRoof, undefined); }
  assert.doesNotMatch(compile(e.m0).fragmentShader, /uUsed|vUsed/);
  const fp0 = D.FP;
  D.FP = { debug: () => ({ scene }) };
  try {
    e.m1.onBeforeRender(null, new THREE.Scene(), null, e.g1, e.o);
    assert.equal(sh.uniforms.uUsed.value, 0);
    e.m1.onBeforeRender(null, scene, null, e.g1, e.o);
    assert.equal(sh.uniforms.uUsed.value, 1);
  } finally { D.FP = fp0; }
  scene.add(v.obj);
  D.AirUsed.off = true;
  assert.equal(sh.uniforms.uUsed.value, 0);
  assert.equal(v.airRoof.list.length, draws);
  assert.ok(new Set(prints('windtrap')).size <= 2);
  assert.ok(new Set(prints('silo')).size <= 2);
  for (const b of game.buildings) for (const q of views.get(b.id).airRoof.list) { assert.ok(code(q.g1) <= 1); assert.equal(q.o.geometry, q.g1); }
  D.AirUsed.off = false;
  assert.deepEqual(prints('windtrap'), on);
  land();
  assert.equal(e.o.geometry, e.g0); assert.equal(e.o.material, e.m0);
});

test('the wear goes into the same programs, before paint and damage', () => {
  base(); takeoff();
  const v = view(of('windtrap')[0]);
  for (const key of ['surf-slab', 'surf-wall', 'surf-clad', 'surf-bsteel']) {
    const m = part(v, key).m1, sh = compile(m), old = without(m), f = sh.fragmentShader;
    assert.equal(m.customProgramCacheKey(), key + '-air');
    assert.equal(count(f, 'sampler2D'), count(old.fragmentShader, 'sampler2D'));
    assert.equal(count(sh.vertexShader, 'attribute '), count(old.vertexShader, 'attribute '));
    assert.equal(count(f, '{'), count(f, '}'));
    assert.equal(count(f, '('), count(f, ')'));
    const at = f.indexOf('if (uUsed > 0.5 && vUsed > 0.5)');
    assert.ok(at > 0 && at < f.indexOf('col = mix(col, sandC, bSand);'));
    if (key !== 'surf-bsteel') assert.ok(f.lastIndexOf('if (auOn > 0.5') < f.indexOf(D.FPScars.PAINT));
    assert.match(sh.vertexShader, /vUsed = 0\.0;\s+if \(aRoof\.z > 1\.5\)/);
    assert.ok(sh.uniforms.wState && f.includes('wState.x'));
  }
  const f = compile(part(v, 'surf-slab').m1).fragmentShader;
  assert.match(f, /float has = step\(0\.68, pr1\) \* \(1\.0 - auOn\)/, 'no outlined patches');
  assert.match(f, /uAsl/);
});

test('fittings keep clear of the fans and stay inside the footprint', () => {
  base(); takeoff();
  for (const b of of('windtrap').concat(of('silo'))) {
    const v = view(b), L = v.L;
    assert.ok(v.airRoof.used);
    const now = v.airRoof.list.map((e) => e.g1);
    D.AirUsed.off = true;
    const was = v.airRoof.list.map((e) => e.g1);
    D.AirUsed.off = false;
    const inside = (g) => {
      const a = g.attributes.position.array, n = a.length / 3, out = new Set();
      for (let i = n - (g.userData.added || 0) * 3; i < n; i++) {
        const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
        const hit = b.type === 'windtrap' ? L.funnels.some((F) => Math.hypot(x - F.x, z - F.z) < 2.5 && Math.abs(y - F.y - 6.1) < 0.35)
          : Math.hypot(x, z) < 1.45 && Math.abs(y - 9.52) < 0.35;
        if (hit) out.add([x, y, z].map((q) => q.toFixed(2)).join());
      }
      return out;
    };
    v.airRoof.list.forEach((e, j) => {
      const g = now[j];
      for (const k in g.attributes) assert.equal(g.attributes[k].count, g.attributes.position.count);
      if (e.o.parent.name !== 'body') {
        g.computeBoundingBox();
        assert.ok(Math.max(g.boundingBox.max.x, g.boundingBox.max.z) < (b.type === 'windtrap' ? 2.6 : 1.6));
        return;
      }
      const old = inside(was[j]);
      for (const k of inside(g)) assert.ok(old.has(k), `${b.type} fitting in a fan at ${k}`);
      const a = g.attributes.position.array;
      for (let i = a.length - (g.userData.added || 0) * 9; i < a.length; i += 3) {
        assert.ok(Number.isFinite(a[i] + a[i + 1] + a[i + 2]));
        assert.ok(Math.abs(a[i]) <= L.w / 2 + 0.01 && Math.abs(a[i + 2]) <= L.d / 2 + 0.01);
      }
    });
  }
});

test('damage and construction follow the look', () => {
  base(); takeoff();
  for (const b of [of('windtrap')[1], of('silo')[1]]) {
    const v = view(b);
    b.hp = 15; step(b, v, 8);
    const A = v.airWreck;
    assert.ok(A && A.W.s.y > 0);
    for (const off of [true, false]) {
      D.AirUsed.off = off;
      for (const F of A.fit) {
        assert.equal(F.e.o.geometry, F.g || F.e.g1);
        if (F.g) assert.equal(F.g.attributes.position, F.e.g1.attributes.position);
      }
    }
    assert.ok(A.fit.some((F) => code(F.e.g1) > 1.5));
  }
  const b = Object.assign({}, of('windtrap')[0], { id: 40, buildProgress: 0.5 });
  game.buildings.push(b);
  const v = model(b);
  const V = D.AirRoofs.ahead(THREE, b, v.obj);
  assert.ok(V.used !== undefined);
  for (const p of [0.5, 0.8, 1]) {
    b.buildProgress = p;
    D.AirSite.begin(0.05);
    D.FPScars.sync(game, b, v, 0.05);
    D.AirSite.sync(b, v, 1);
    D.AirRoofs.sync(THREE, b, v, game);
    if (p < 1) assert.ok(v.airSite);
  }
  assert.equal(v.airRoof.used, V);
});

test('a failure falls back to the old look', () => {
  const keep = D.AirUsed;
  try {
    base(); takeoff();
    let A = fresh();
    A.enter(game);
    for (const b of game.buildings) view(b);
    const m = part(views.get(TRAPS[0]), 'surf-clad').m1, old = without(m);
    const odd = { uniforms: {}, vertexShader: old.vertexShader, fragmentShader: 'float bSand;' };
    assert.equal(quiet(() => A.patch(odd, 1, false, m)), false);
    assert.equal(odd.fragmentShader, 'float bSand;');
    assert.deepEqual(odd.uniforms, {});
    assert.equal(compile(m).fragmentShader, old.fragmentShader);
    assert.notEqual(m.customProgramCacheKey(), 'surf-clad-air');
    assert.ok(new Set(prints('windtrap')).size <= 2);
    assert.ok(views.get(TRAPS[0]).airRoof.list.every((e) => code(e.g1) <= 1));
    land();
    A = fresh();
    A.enter(game);
    for (const b of game.buildings) view(b);
    compile(part(views.get(TRAPS[0]), 'surf-clad').m1);
    const fp0 = D.FP;
    D.FP = { debug: () => ({ renderer: { info: { programs: [{ diagnostics: { runnable: false }, cacheKey: 'surf-clad-air' }] } } }) };
    try { quiet(() => { for (let i = 0; i < 40; i++) A.tend(game); }); } finally { D.FP = fp0; }
    assert.equal(A.U.uUsed.value, 0);
    assert.ok(new Set(prints('silo')).size <= 2);
    land();
    A = fresh();
    A.enter(game);
    A.kit = () => { throw new Error('no'); };
    const b = { id: 50, type: 'windtrap', owner: 'enemy', tileW: 2, tileH: 2, hp: 100, hpMax: 100, buildProgress: 1 };
    const obj = D.FPModels.building('windtrap', 'enemy', 2, 2);
    const V = quiet(() => D.AirRoofs.ahead(THREE, b, obj));
    assert.ok(V && V.used === undefined && V.swap.some(Boolean));
    assert.ok(V.swap.every((g) => !g || code(g) <= 1));
  } finally { land(); D.AirUsed = keep; }
});

test('text and kits are prepared in slices ahead of takeoff, with no Math.random', () => {
  assert.ok(D.AirUsed);
  const keep = D.AirUsed, A = fresh(), rnd = Math.random;
  const keys = ['AirAhead', 'AirShade', 'AirWorks', 'AirRoofs', 'AirWreck', 'AirSite', 'FP', 'AirSteady', 'AirRuts', 'CmdUnits'];
  const was = Object.fromEntries(keys.map((k) => [k, D[k]]));
  let calls = 0;
  base();
  try {
    Math.random = () => { calls++; return 0.5; };
    assert.equal(A.prepare(), false);
    let n = 1;
    while (!A.prepare()) n++;
    assert.ok(n >= 2 && A.stats.slices >= 3);
    A.enter(game); A.tend(game); A.variant(game.buildings[0]); A.leave();
    assert.equal(calls, 0);
    Math.random = rnd;
    for (const k of keys) D[k] = undefined;
    delete require.cache[require.resolve(fp('airahead'))]; require(fp('airahead'));
    let readyAtProbe = null;
    D.AirWorks = { prepare: () => true, probe: () => { if (readyAtProbe === null) readyAtProbe = A.ready(); return []; } };
    const ctx = { game, units: new Map(), buildings: new Map(), world: {}, view: { renderer: {}, scene, camera: new THREE.PerspectiveCamera() } };
    for (let i = 0; i < 20; i++) D.AirAhead.prepareBefore(THREE, ctx);
    assert.equal(readyAtProbe, true);
  } finally { Math.random = rnd; Object.assign(D, was); }
  try {
    takeoff();
    const b = { id: 60, type: 'silo', owner: 'enemy', tileW: 2, tileH: 2, hp: 100, hpMax: 100, buildProgress: 1 };
    game.buildings.push(b);
    const obj = D.FPModels.building('silo', 'enemy', 2, 2);
    A.off = true;
    D.AirRoofs.prepare(THREE, b, obj, Infinity);
    A.off = false;
    let slices = 0;
    Math.random = () => { calls++; return 0.5; };
    while (!D.AirRoofs.prepare(THREE, b, obj, 0) && slices < 500) slices++;
    Math.random = rnd;
    assert.ok(slices > 3);
    assert.equal(calls, 0);
    assert.ok(D.AirRoofs.ahead(THREE, b, obj).used !== undefined);
  } finally { Math.random = rnd; D.AirUsed = keep; }
  const html = read('index.html');
  assert.ok(html.indexOf('js/fp/airused.js') > 0 && html.indexOf('js/fp/airused.js') < html.indexOf('js/fp/airroofs.js'));
  assert.doesNotMatch(read('js/fp/airused.js'), /Math\.random/);
});
