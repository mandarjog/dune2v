'use strict';
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'slabwear', 'shutters', 'airgates', 'numbers', 'ww1', 'scars', 'used', 'models', 'dress', 'works', 'machinery', 'rollout', 'ruins', 'airrollout', 'airslabs', 'airused', 'airroofs', 'airfacade', 'airworks', 'airwreck', 'airtraffic', 'detour', 'fall', 'airmen', 'airberth', 'airahead']) if (fs.existsSync(fp(f))) require(fp(f));
const R = D.AirRollout;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const DT = 0.05;
let THREE, scene, game, units, buildings, remains, camera, puffs, ctx;
const free = (x, z) => D.Map.isWalkable(game.map, Math.floor(x / 10), Math.floor(z / 10));

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE);
});

function factory(type, tx = 40, ty = 60) {
  const b = D.Entities.createBuilding(game, type, 'player', tx, ty, { complete: true });
  const obj = D.FPModels.building(type, 'player', b.tileW, b.tileH);
  obj.position.set((tx + b.tileW / 2) * 10, -0.3, (ty + b.tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  buildings.set(b.id, v);
  D.FPScars.sync(game, b, v, DT);
  return b;
}
function sync() {
  for (const b of game.buildings) {
    const v = buildings.get(b.id);
    if (!v) continue;
    D.FPScars.sync(game, b, v, DT);
    for (let i = 0; i < 200 && v.airRoof === undefined; i++) {
      D.AirRoofs.sync(THREE, b, v, game);
      if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
    }
    D.AirWreck.sync(THREE, b, v);
  }
}
function takeoff() {
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
  if (D.AirGates) D.AirGates.enter(game, { U: { uSun: { value: new THREE.Vector3(0, 1, 0) } } });
  R.enter(THREE, ctx);
  sync();
}

function viewOf(u) {
  let v = units.get(u.id);
  if (v) return v;
  const obj = new THREE.Group();
  obj.position.set(u.x * 10, 0, u.y * 10);
  v = { u, obj, hull: u.facing || 0, aim: u.facing || 0, info: { exhaust: [0, 3, 2], height: 3, len: 6 }, parts: { turret: {} } };
  units.set(u.id, v);
  return v;
}
function frame(dt = DT) {
  D.Game.tick(game, dt);
  R.begin(dt);
  D.AirTraffic.frame(game, units, remains);
  const live = new Set();
  for (const u of game.units) {
    live.add(u.id);
    if (D.config.units[u.type].kind !== 'vehicle') continue;
    const v = viewOf(u), x = u.x * 10, z = u.y * 10;
    if (!v.drive) { v.drive = D.FPDrive.create(x, z, v.hull); v.driveOpts = { type: u.type, free, avoid: null, face: null }; v.aimIn = 0; v.aimAt = null; }
    const s = v.drive, o = v.driveOpts;
    o.top = D.Orders.speedOf(game, u) * 10;
    D.FPDrive.route(o, u, null);
    D.AirTraffic.step(u, s, x, z, dt, o);
    v.hull = s.heading;
    v.aim = D.FPFrame.turnToward(v.aim, v.hull, 4 * dt);
    v.obj.position.set(s.x, v.apron ? v.apron(s.x, s.z) : 0, s.z);
  }
  for (const [id, v] of units) if (!live.has(id)) {
    R.gone(v);
    remains.push({ v, man: false, age: 0, left: 50, y: v.obj.position.y - 0.36, fall: 0, emit: 0, sink: 0, out: 0 });
    units.delete(id);
  }
  for (let i = remains.length - 1; i >= 0; i--) {
    const r = remains[i];
    r.age += dt; r.left -= dt;
    if (r.out) r.sink += dt / r.out;
    if (r.sink >= 1) remains.splice(i, 1);
  }
}
const A = D.AirGates;
const compile = (m) => { const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader }; m.onBeforeCompile(sh); return sh; };
const without = (m) => { const k = D.AirGates; D.AirGates = undefined; try { return compile(m); } finally { D.AirGates = k; } };
const steel = (b) => buildings.get(b.id).airRoof.list.find((e) => e.m0.customProgramCacheKey() === 'surf-bsteel' && e.o.parent.name === 'body');
const tend = () => D.AirRoofs.tend(THREE, game, buildings);
const drawn = (b, o) => { const e = steel(b); e.m1.onBeforeRender(null, scene, null, e.g1, o || e.o); return Object.assign({}, D.AirGates.U.uAgA.value); };
const fresh = () => { delete require.cache[require.resolve(fp('airgates'))]; require(fp('airgates')); return D.AirGates; };
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const count = (s, c) => s.split(c).length - 1;
let list, fp0;

beforeEach(() => {
  game = D.Game.create();
  D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
  game.units = []; game.buildings = [];
  game.map.tiles.fill(D.config.terrain.SAND);
  D.Map.rebuildBlocked(game);
  scene = new THREE.Scene(); units = new Map(); buildings = new Map(); remains = [];
  camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
  camera.position.set(415, 25, 670);
  ctx = { game, camera, units, buildings, ground: () => 0, fx: { exhaust() {}, airExhaust() {} }, sees: () => true };
  fp0 = D.FP;
  D.FP = { debug: () => ({ scene }) };
  list = ['heavyFactory', 'heavyFactory', 'heavyFactory', 'lightFactory', 'lightFactory'].map((t, i) => factory(t, 40 + i * 4));
  takeoff();
});
afterEach(() => { D.AirWreck.leave(); R.leave(); D.AirRoofs.leave(); D.AirBerth.leave(); D.AirGates = A; if (A) A.off = false; D.FPShutters.off = false; D.FP = fp0; });

test('the worn gate is painted in the flight steel, in the same program and before damage', () => {
  assert.ok(A);
  while (!A.prepare(game));
  const e = steel(list[0]), key = e.m1.customProgramCacheKey(), sh = compile(e.m1), f = sh.fragmentShader, old = without(e.m1);
  assert.equal(A.stats.failed, 0);
  assert.equal(A.stats.late, 0);
  assert.equal(e.m1.customProgramCacheKey(), 'surf-bsteel-air');
  assert.equal(key, 'surf-bsteel-air');
  assert.equal(count(f, 'sampler2D'), count(old.fragmentShader, 'sampler2D'));
  assert.equal(sh.vertexShader, old.vertexShader);
  const at = f.indexOf('if (uAgOn > 0.5'), end = f.indexOf('// Run-off hanging from the top of each mass.');
  assert.ok(at > 0 && at < end && end < f.indexOf('wState.x > 0.0'));
  const body = f.slice(at, f.indexOf('agHouseK = agK > 3.5'));
  assert.equal((body.match(/dFdx|dFdy|fwidth|\bbs[A-Z]|tGrain|\buSh|\bsh[A-Z]/) || [''])[0], '');
  assert.equal(count(body, '{'), count(body, '}') + 2);
  assert.equal(count(body, '('), count(body, ')'));
  assert.equal(count(f, '{'), count(f, '}'));
  assert.equal(count(f, 'float agOn'), 1);
  for (const [, n] of f.matchAll(/(?:float|vec[234]|void) (ag\w+)\(/g)) assert.doesNotMatch(body, new RegExp('\\b' + n + '\\b(?!\\()'));
  assert.match(body, /vec2 agP = vec2\(vBox\.x, vObj\.y - 0\.8 - agLift\)/);
  for (const n of ['float rLine(', 'tGrit', 'float rTilt', 'float rSheet', 'float rFilm', 'bool boxed']) if (n !== 'float rTilt') assert.ok(f.includes(n) || old.vertexShader.includes(n), n);
  assert.equal(sh.uniforms.uAgOn, A.U.uAgOn);
  assert.notEqual(sh.uniforms.uAgA, sh.uniforms.uShA); assert.ok(!f.includes('uShA'));
  assert.doesNotMatch(compile(e.m0).fragmentShader, /uAgOn/);
  for (const q of buildings.get(list[0].id).airRoof.list) if (q !== e && q.m0.customProgramCacheKey() !== 'surf-bsteel') assert.equal(compile(q.m1).fragmentShader, without(q.m1).fragmentShader);
});

test('the gate is lit from the sky and the apron, and only the gate', () => {
  while (!A.prepare(game));
  const f = compile(steel(list[0]).m1).fragmentShader;
  assert.ok(A.U.uAgLit.value[0] > 1.5 && A.U.uAgLit.value[1] > 1.5);
  const at = f.indexOf('reflectedLight.indirectDiffuse *= uAgLit.y');
  assert.ok(at > 0);
  assert.ok(f.lastIndexOf('if (agOn > 0.5)', at) > f.indexOf('reflectedLight.indirectDiffuse *= bAO;'));
  assert.ok(f.indexOf('col = mix(agCol, col') < f.indexOf('wState.x > 0.0'), 'damage lies over the gate');
  assert.match(f, /agHouse = max\(mix\(/);
  assert.equal((f.match(/#if/g) || []).length, count(f, '#endif'));
});

test('the flight model still carries the gate and its eight bars', () => {
  for (const b of [list[0], list[3]]) {
    const e = steel(b), P = e.g1.attributes.position.array, B = e.g1.attributes.bBox.array, Q = e.g1.attributes.bPart.array, G = D.FPShutters.text.gateOf(b), bars = new Set();
    let leaf = 0;
    for (let i = 0; i < P.length / 3; i++) {
      const tall = Q[i * 4 + 1] - Q[i * 4], hw = B[i * 4 + 2], hd = B[i * 4 + 3];
      if (Math.abs(Q[i * 4 + 3]) >= 0.001 || Math.abs(hw - G.hw) >= 0.02 || Math.abs(P[i * 3 + 2] - B[i * 4 + 1] - 8 - hd) >= 0.03 || Math.abs(P[i * 3] - B[i * 4]) >= 0.05) continue;
      if (Math.abs(tall - 0.08) < 0.006 && Math.abs(hd - 0.25) < 0.006) bars.add(Q[i * 4].toFixed(2));
      else if (Math.abs(tall - G.h) < 0.02 && Math.abs(hd - 0.2) < 0.006 && Math.abs(Q[i * 4] - 0.8) < 0.02) leaf++;
    }
    assert.equal(bars.size, 8); assert.ok(leaf > 0);
  }
});

test('each factory wears the gate it wears in the tank view', () => {
  tend();
  const seen = new Set();
  for (const b of list) {
    const v = buildings.get(b.id), a = drawn(b), W = {};
    D.FPShutters.tend(game, b, W);
    assert.deepEqual(a, W.shutter.a);
    assert.deepEqual(A.U.uAgB.value, W.shutter.b);
    assert.equal(A.look(b), D.FPShutters.look(b));
    seen.add(a.x);
    D.FPShutters.lift(v.worn.W, 2);
    assert.equal(drawn(b).y, 0, 'the tank lift is not reused');
    D.FPShutters.lift(v.worn.W, 0);
  }
  assert.equal(seen.size, 5);
  const r = factory('refinery', 40, 66);
  sync(); tend();
  assert.equal(drawn(r).x, 0);
});

test('damage, collapse, dissolve twins and sites keep the gate, and machinery does not wear it', () => {
  const b = list[0], v = buildings.get(b.id), e = steel(b);
  tend();
  const k = drawn(b).x;
  b.hp = b.hpMax * 0.3;
  for (let i = 0; i < 5; i++) { D.FPScars.sync(game, b, v, 0.05); D.AirWreck.sync(THREE, b, v); D.AirWreck.update(0.05); tend(); }
  assert.equal(drawn(b).x, k);
  const twin = new THREE.Mesh(e.g1, e.m1); twin.src = e.o; twin.worn = e.o.worn; scene.add(twin);
  assert.equal(drawn(b, twin).x, k);
  const chunk = new THREE.Mesh(e.g1, e.m1); chunk.worn = e.o.worn;
  const holder = new THREE.Group(); holder.add(chunk); v.obj.add(holder);
  assert.equal(drawn(b, chunk).x, k);
  const site = new THREE.Mesh(e.g1, e.m1); v.obj.add(site);
  assert.equal(drawn(b, site).x, k);
  const rig = new THREE.Group(); rig.name = 'air-machinery';
  const part = new THREE.Mesh(e.g1, e.m1); part.worn = e.o.worn; rig.add(part); v.obj.add(rig);
  assert.equal(drawn(b, part).x, 0);
  b.buildProgress = 0.5; tend(); drawn(b, site);
  assert.ok(A.U.uAgC.value.z > 0);
  b.buildProgress = 1; tend(); drawn(b);
  assert.equal(A.U.uAgC.value.z, 0);
});

test('the pattern rides up with the gate as a vehicle rolls out', () => {
  const b = list[0];
  tend();
  const k = drawn(b).x;
  D.Economy.spawnUnit(game, b, 'combatTank');
  let most = 0, door = null;
  for (let i = 0; i < 60; i++) {
    frame(0.05);
    const G = R.gate(b.id);
    if (!G) continue;
    door = G.door;
    const a = drawn(b, door);
    assert.equal(a.x, k);
    assert.equal(a.y, G.lift);
    assert.equal(A.lifted(door), G.lift);
    most = Math.max(most, a.y);
  }
  assert.ok(most > 1, 'the gate opened');
  assert.equal(drawn(b).y, 0);
  const G = { door: new THREE.Mesh(), lift: 2 };
  A.lift(G, 0.3);
  A.lift(G, 0, true);
  assert.equal(A.lifted(G.door), 0);
  R.leave();
  assert.equal(A.lifted(door), 0);
  assert.match(read('js/fp/airrollout.js'), /D\.AirGates\.lift\(G, hurt \* 0\.5 \* Math\.sin\(PI \* e\)\)/);
});

test('the off switch, the inset, landing and re-entering', () => {
  const b = list[1], e = steel(b);
  tend();
  const k = drawn(b).x;
  assert.equal(A.U.uAgOn.value, 1);
  A.off = true;
  assert.equal(A.U.uAgOn.value, 0);
  assert.equal(drawn(b).x, 0);
  assert.equal(D.FPShutters.off, false);
  A.off = false;
  D.FPShutters.off = true; tend();
  assert.equal(A.U.uAgOn.value, 0);
  D.FPShutters.off = false; tend();
  e.m1.onBeforeRender(null, new THREE.Scene(), null, e.g1, e.o);
  assert.equal(A.U.uAgOn.value, 0);
  assert.equal(drawn(b).x, k);
  assert.equal(A.U.uAgOn.value, 1);
  D.AirWreck.leave(); R.leave(); D.AirRoofs.leave();
  assert.equal(A.held(), 0);
  assert.equal(A.U.uAgOn.value, 0);
  assert.equal(e.o.material, e.m0);
  takeoff(); tend();
  assert.equal(drawn(b).x, k);
  assert.equal(A.U.uAgOn.value, 1);
});

test('a failure falls back to the black gate', () => {
  const b = list[0], e = steel(b), old = without(e.m1), text = D.FPShutters.text;
  try {
    let N = fresh();
    D.FPShutters.text = Object.assign({}, text, { body: 'nothing' });
    quiet(() => { while (!N.prepare(game)); });
    D.FPShutters.text = text;
    assert.equal(compile(e.m1).fragmentShader, old.fragmentShader);
    N = fresh();
    const odd = { uniforms: {}, fragmentShader: old.fragmentShader.replace('col = mix(col, sandC, bSand);', '') }, was = odd.fragmentShader;
    assert.equal(quiet(() => N.patch(odd, 'surf-bsteel')), false);
    assert.equal(odd.fragmentShader, was);
    assert.deepEqual(odd.uniforms, {});
    N = fresh();
    N.enter(game, null);
    quiet(() => N.tend(game, { get() { throw new Error('no'); } }));
    assert.equal(N.U.uAgOn.value, 0);
    N.leave(); N.enter(game, null);
    assert.equal(N.U.uAgOn.value, 1);
    const sh = compile(e.m1);
    assert.match(sh.fragmentShader, /uAgOn/);
    D.FP = { debug: () => ({ scene, renderer: { info: { programs: [{ diagnostics: { runnable: false }, cacheKey: 'surf-bsteel-air' }] } } }) };
    quiet(() => { for (let i = 0; i < 40; i++) N.tend(game, buildings); });
    assert.equal(N.stats.refused, 1);
    assert.equal(compile(e.m1).fragmentShader, old.fragmentShader);
    assert.equal(e.m1.customProgramCacheKey(), 'surf-bsteel-air-nogate');
    assert.equal(N.U.uAgOn.value, 0);
    assert.equal(D.FPShutters.broken(), false);
    for (const f of ['airused', 'airslabs']) {
      const m = /\(!D\.AirGates \|\| !D\.AirGates\.key\(\).*?p\.cacheKey\.includes\(D\.AirGates\.key\(\)\)\)/.exec(read(`js/fp/${f}.js`));
      const sees = new Function('D', 'p', 'return ' + m[0] + ';');
      assert.equal(sees(D, { cacheKey: 'surf-wall-air' }), true, f + ' still sees refused walls');
      assert.equal(sees(D, { cacheKey: 'surf-bsteel-air' }), false, f + ' ignores the old gate program');
      assert.equal(sees(D, { cacheKey: 'surf-bsteel-air-nogate' }), true);
    }
  } finally { D.FPShutters.text = text; D.AirGates = A; }
});

test('prepared ahead of takeoff, with its own dice and no trace in the simulation', () => {
  const N = fresh(), rnd = Math.random, before = JSON.stringify(game.buildings);
  let calls = 0;
  try {
    Math.random = () => { calls++; return 0.5; };
    assert.equal(N.prepare(game), false);
    assert.equal(N.ready(), false);
    while (!N.prepare(game));
    N.enter(game, null);
    N.tend(game, buildings);
    N.send(steel(list[0]).o);
    N.own(() => Math.random());
    N.leave();
    assert.equal(calls, 0);
    assert.equal(N.held(), 0);
  } finally { Math.random = rnd; D.AirGates = A; }
  assert.equal(JSON.stringify(game.buildings), before);
  const x = A.ownRandom();
  assert.ok(x >= 0 && x < 1);
  assert.match(read('js/fp/airahead.js'), /D\.AirGates\.prepare\(g\)/);
  assert.match(read('index.html'), /js\/fp\/shutters\.js"><\/script>\s*<script src="js\/fp\/airgates\.js">/);
  assert.match(read('js/fp/flyover.js'), /D\.AirGates\.enter\(game, W\)/);
  assert.doesNotMatch(read('js/fp/airgates.js'), /Math\.random\(\)|D\.rng/);
});
