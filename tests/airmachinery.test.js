'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['numbers', 'scars', 'models', 'works', 'machinery', 'turrets', 'ruins', 'site', 'airroofs', 'airfacade', 'airworks', 'airwreck', 'airsite', 'airbase', 'airmachinery']) if (fs.existsSync(fp(f))) require(fp(f));
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const D = globalThis.Dune2;
let THREE, scene, game, views, units, camera, state, id = 100;
const DT = 1 / 20;
const A = () => D.AirMachinery;
const hook = (n, ...a) => (A() ? A()[n](...a) : undefined);
const need = () => assert.ok(A(), 'js/fp/airmachinery.js');

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  D.Renderer = { shouldDrawUnit: () => true };
  scene = new THREE.Scene();
});
function land() {
  hook('leave');
  D.AirWreck.leave(); D.AirSite.leave(); D.AirRoofs.leave(); D.AirWorks.leave();
}
afterEach(() => { land(); hook('toggle', true); scene.clear(); });

function setup() {
  game = { fx: [], buildings: [], units: [], projectiles: [], power: { player: { ratio: 1, prod: 100, need: 50 } }, credits: { player: 100 } };
  views = new Map(); units = new Map(); state = { time: 10 };
  camera = new THREE.PerspectiveCamera(); camera.position.set(0, 30, 60);
}
function takeoff() {
  D.AirWorks.enter(THREE, scene, game);
  D.AirSite.enter(THREE, { game, scene, camera, state, views });
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
  hook('enter', THREE, { game, state, units, buildings: views });
}
const meshes = (o) => { const out = []; o.traverseVisible((q) => { if (q.isMesh) out.push(q); }); return out; };
const look = (o) => meshes(o).map((q) => [q.geometry, q.material]);
function make(type, p = 1, tx = 0, k = id++) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id: k, type, owner: 'player', tileX: tx, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: p, buildQueue: [] };
  game.buildings.push(b);
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  obj.position.set((tx + tileW / 2) * 10, 0, (tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: k, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  views.set(b.id, v);
  for (let i = 0; i < 2000 && !D.AirRoofs.prepare(THREE, b, obj, 5); i++);
  return { b, v, m: v.parts.movers[0], was: look(obj) };
}
// The order of js/fp/view.js and js/fp/flyover.js.
function frame(dt = DT) {
  state.time += dt;
  D.AirSite.begin(dt);
  for (const b of game.buildings) {
    const v = views.get(b.id);
    if (!v) continue;
    if (b.buildProgress >= 1 && v.parts.movers.length && game.power[b.owner].ratio >= 0.5) D.FPModels.animate(v.parts, state.time + b.id * 1.7);
    D.FPScars.sync(game, b, v, dt);
    D.AirSite.sync(b, v, dt);
    D.AirRoofs.sync(THREE, b, v, game);
    D.AirWreck.sync(THREE, b, v);
    hook('sync', b, v, dt);
  }
  hook('update', dt);
}
const run = (sec, fn) => { for (let i = 0, n = Math.round(sec / DT); i < n; i++) { frame(); if (fn) fn(i); } };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const at = (S) => [S.m.rotation.y, S.m.position.z];
const moved = (a, b) => Math.abs(wrap(a[0] - b[0])) + Math.abs(a[1] - b[1]);
function travel(S, sec) { let p = at(S), d = 0; run(sec, () => { const q = at(S); d += moved(p, q); p = q; }); return d; }
const M = (S) => A().of(S.b.id).list[0];
const R = (S) => A().of(S.b.id).R;
const tank = (x, y) => ({ id: 90, type: 'combatTank', owner: 'player', x, y, facing: 0, hp: 50, hpMax: 100, _repairing: true });
const building = () => { const b = { id: 999, type: 'silo', owner: 'player', tileX: 9, tileY: 9, tileW: 1, tileH: 1, hp: 50, hpMax: 100, buildProgress: 0.5 }; game.buildings.push(b); return b; };
function solid(v) {
  const C = 0.25, cells = new Set(), key = (x, y, z) => (Math.floor(x / C) + 200) * 1e6 + (Math.floor(y / C) + 200) * 1000 + Math.floor(z / C) + 200;
  for (const o of v.obj.children.find((c) => c.name === 'body').children) {
    const a = o.geometry.attributes.position.array;
    for (let k = 0; k < a.length; k += 9) {
      if (Math.max(a[k + 1], a[k + 4], a[k + 7]) < 0.85) continue;
      const L = Math.max(Math.hypot(a[k] - a[k + 3], a[k + 1] - a[k + 4], a[k + 2] - a[k + 5]), Math.hypot(a[k] - a[k + 6], a[k + 1] - a[k + 7], a[k + 2] - a[k + 8]), Math.hypot(a[k + 3] - a[k + 6], a[k + 4] - a[k + 7], a[k + 5] - a[k + 8]));
      const n = Math.min(100, Math.ceil(L / 0.2) + 1);
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const u = i / n, w = j / n, s = 1 - u - w; cells.add(key(a[k] * s + a[k + 3] * u + a[k + 6] * w, a[k + 1] * s + a[k + 4] * u + a[k + 7] * w, a[k + 2] * s + a[k + 5] * u + a[k + 8] * w)); }
    }
  }
  return (x, y, z) => cells.has(key(x, y, z));
}
/** The first point of the meshes under `root` for which `hit` holds, in the model's frame. */
function firstHit(v, root, hit, keep = () => true) {
  v.obj.updateMatrixWorld(true);
  const o0 = v.obj.position;
  let found = null;
  root.traverseVisible((o) => {
    if (found || !o.isMesh) return;
    const a = o.geometry.attributes.position.array, e = o.matrixWorld.elements;
    for (let i = 0; i < a.length; i += 9) {
      const x = a[i], y = a[i + 1], z = a[i + 2];
      if (!keep(x, y, z, o)) continue;
      const p = [e[0] * x + e[4] * y + e[8] * z + e[12] - o0.x, e[1] * x + e[5] * y + e[9] * z + e[13] - o0.y, e[2] * x + e[6] * y + e[10] * z + e[14] - o0.z];
      if (hit(...p)) { found = o.parent.name + ' at ' + p.map((q) => q.toFixed(2)); return; }
    }
  });
  return found;
}
function bounds(root) {
  root.updateMatrixWorld(true);
  const B = new THREE.Box3(), q = new THREE.Vector3();
  root.traverseVisible((o) => { if (o.isMesh) { const a = o.geometry.attributes.position; for (let i = 0; i < a.count; i++) B.expandByPoint(q.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld)); } });
  return B;
}



describe('base machinery that works when needed, seen from the ornithopter', () => {
  it('parks the gantry over an empty deck and works it while a vehicle is repaired', () => {
    setup();
    const S = make('repairYard');
    takeoff(); run(1);
    assert.equal(travel(S, 10), 0, 'still over an empty deck');
    const rest = at(S);
    const u = tank(1.5, 0.6);
    game.units.push(u);
    let p = at(S), d = 0, worst = 0, first = -1;
    run(15, () => { const q = at(S), s = moved(p, q); d += s; worst = Math.max(worst, s); if (first < 0 && s > 0) first = s; p = q; });
    assert.ok(d > 3, 'works ' + d);
    assert.ok(first < 0.01 && worst < 0.15, `eased ${first} ${worst}`);
    u._repairing = false;
    run(20);
    assert.deepEqual(at(S), rest);
  });

  it('keeps the yard crane parked until its owner builds', () => {
    setup();
    const S = make('constructionYard');
    takeoff(); run(1);
    assert.equal(travel(S, 15), 0, 'still while idle');
    const site = building();
    assert.ok(travel(S, 25) > 0.5, 'lifts while building');
    site.buildProgress = 1;
    for (let i = 0; i < 800 && !(M(S).parked && !A().of(S.b.id).work); i++) frame();
    assert.ok(M(S).parked);
    assert.ok(M(S).loads.every((s) => s >= 0), 'loads are set down');
    const n = M(S).lifts;
    run(45);
    assert.ok(M(S).lifts > n, 'tidies now and then');
  });

  it('drives fans, radar and windtraps by what their building does', () => {
    setup();
    const list = ['heavyFactory', 'refinery', 'radar', 'windtrap', 'silo'].map((t, i) => make(t, 1, i * 5)), F = list[0], E = list[1];
    takeoff(); run(6);
    const rate = () => { let p = list.map(at); const d = list.map(() => 0); run(2, () => { const q = list.map(at); q.forEach((x, i) => { d[i] += moved(p[i], x) / 2; }); p = q; }); return d; };
    const [f0, e0, w0, t0, l0] = rate();
    for (const r of [f0, e0, w0, t0, l0]) assert.ok(r > 0.2, 'idle machinery still stirs');
    F.b.buildQueue.push({});
    game.units.push({ id: 91, type: 'harvester', owner: 'player', x: 6, y: 3, hp: 50, hpMax: 100, harvest: { state: 'unload', refineryId: E.b.id } });
    game.units.push({ id: 92, type: 'combatTank', owner: 'enemy', x: 12, y: 5, hp: 50, hpMax: 100 });
    game.power.player.need = 100;
    run(8);
    const [f1, e1, w1, t1, l1] = rate();
    assert.ok(f1 > f0 * 2.5 && e1 > e0 * 2.5 && l1 > l0 * 2.5);
    assert.ok(w1 > w0 * 1.3 && t1 > t0 * 1.1);
    F.b.buildQueue.length = 0;
    run(10);
    assert.ok(Math.abs(rate()[0] - f0) < 0.01);
  });

  it('coasts down when power fails and picks up again without a jump', () => {
    setup();
    const list = ['radar', 'refinery', 'repairYard', 'constructionYard'].map((t, i) => make(t, 1, i * 5));
    game.units.push(tank(12, 2.5));
    building();
    takeoff(); run(6);
    let last = list.map(at), worst = 0;
    const watch = () => list.forEach((S, i) => { const q = at(S); worst = Math.max(worst, moved(last[i], q)); last[i] = q; });
    game.power.player.ratio = 0.2;
    run(0.2, watch);
    assert.ok(travel(list[0], 0.5) > 0.1, 'coasts');
    last = list.map(at);
    run(12, watch);
    for (const S of list) assert.equal(travel(S, 1), 0, S.b.type + ' stops');
    game.power.player.ratio = 1;
    run(10, watch);
    assert.ok(worst < 0.15, 'largest step ' + worst);
    const full = travel(list[0], 3);
    list[0].b.hp = 20;
    run(6);
    assert.ok(travel(list[0], 3) < full * 0.85, 'labours when hurt');
  });

  it('carries loads clear of the roof and keeps them where they were set down', () => {
    need();
    for (const k of [3, 4]) {
      setup();
      const S = make('constructionYard', 1, 0, k);
      building();
      takeoff(); run(0.5);
      const hit = solid(S.v), r = R(S), m = M(S);
      const pos = () => r.loads.map((g) => g.getWorldPosition(new THREE.Vector3()));
      let p = pos(), worst = 0, held = m.held, grip = 0;
      run(90, (i) => {
        const q = pos();
        q.forEach((x, j) => { const d = x.distanceTo(p[j]); worst = Math.max(worst, d); if (held !== m.held) grip = Math.max(grip, d); });
        p = q; held = m.held;
        if (i % 6 === 0) for (const g of [r.hook, ...r.loads]) assert.equal(firstHit(S.v, g, hit, (x, y, z, o) => o.parent.name !== 'load' || y > 0.3), null);
        if (i % 12 === 0) assert.equal(firstHit(S.v, S.m.children[0], hit, (x) => x < -3), null);
      });
      assert.ok(m.lifts >= 3, 'lifts ' + m.lifts);
      assert.ok(worst < 0.3, 'load step ' + worst);
      assert.ok(grip < 0.04, 'load taken and set down ' + grip);
      land(); scene.clear();
    }
  });

  it('keeps the gantry clear of its deck and of large flight hulls', () => {
    need();
    for (const k of [3, 4, 5]) {
      setup();
      const S = make('repairYard', 1, 0, k), u = tank(1.5, 1);
      takeoff(); run(0.5);
      const hit = solid(S.v);
      game.units.push(u);
      run(25, (i) => { if (i % 6 === 0) assert.equal(firstHit(S.v, R(S).hook, hit), null); });
      units.set(90, { hull: 0, obj: { position: new THREE.Vector3(15, 0.3, 10), scale: { x: 1.4 } }, info: { height: 2.4, len: 8, half: 2 } });
      run(5);
      run(10, (i) => { if (i % 5 === 0) assert.equal(firstHit(S.v, R(S).hook, (x, y, z) => Math.abs(x) < 5.6 && Math.abs(z) < 2.8 && y < 3.6), null); });
      land(); scene.clear();
    }
  });

  it('holds the crane back while a vehicle stands on the yard spot', () => {
    need();
    setup();
    const S = make('constructionYard');
    takeoff(); run(1);
    const s = M(S).spots[0];
    units.set(5, { obj: { position: new THREE.Vector3(S.v.obj.position.x + s.x, 0, S.v.obj.position.z + s.z), scale: { x: 1 } }, info: { len: 6 } });
    building();
    assert.equal(travel(S, 5), 0);
    units.clear();
    assert.ok(travel(S, 20) > 0.5);
  });

  it('stands still while going up and is handed over without a jump', () => {
    for (const type of ['constructionYard', 'repairYard', 'radar']) {
      setup();
      const S = make(type, 0.9);
      takeoff(); run(0.5);
      assert.equal(travel(S, 3), 0, type + ' still on its site');
      S.b.buildProgress = 0.995;
      run(1);
      const p = at(S), B = bounds(S.m);
      S.b.buildProgress = 1;
      frame();
      assert.ok(moved(p, at(S)) < 0.01, type + ' handover');
      const C = bounds(S.m);
      assert.ok(B.min.distanceTo(C.min) < 0.3 && B.max.distanceTo(C.max) < 0.3, `${type}: ${B.min.toArray()} ${C.min.toArray()}`);
      land(); scene.clear();
    }
  });

  it('falls with its building and leaves resting loads in place', () => {
    need();
    setup();
    const S = make('constructionYard');
    takeoff(); run(1);
    const loads = R(S).loads.slice();
    const p = loads.map((g) => g.getWorldPosition(new THREE.Vector3()));
    A().fall(S.v);
    loads.forEach((g, i) => assert.ok(g.getWorldPosition(new THREE.Vector3()).distanceTo(p[i]) < 1e-6));
    game.buildings = [];
    game.fx.push({ kill: 'building', x: 1, y: 1 });
    const down = D.AirWreck.fall(S.v);
    A().fell(S.v, down);
    assert.ok(down);
    for (const g of loads) { let q = g; while (q.parent) q = q.parent; assert.equal(q, scene); }
    A().leave();
    assert.ok(!S.v.obj.getObjectByName('air-machinery'));
    assert.ok(!S.v.obj.getObjectByName('load'));
  });

  it('gives the old motion to the inset, on landing, when off and after a failure', () => {
    need();
    setup();
    const list = ['constructionYard', 'repairYard', 'radar'].map((t, i) => make(t, 1, i * 5));
    takeoff(); run(3);
    const old = (S) => {
      const ref = D.FPModels.parts(D.FPModels.building(S.b.type, 'player', S.b.tileW, S.b.tileH));
      D.FPModels.animate(ref, state.time + S.b.id * 1.7);
      return [ref.movers[0].rotation.y, ref.movers[0].position.z];
    };
    for (const S of list) {
      const mine = at(S), other = new THREE.Scene();
      assert.notDeepEqual(mine, old(S));
      other.add(S.v.obj);
      assert.deepEqual(at(S), old(S));
      assert.deepEqual(look(S.v.obj), S.was);
      scene.add(S.v.obj);
      assert.deepEqual(at(S), mine);
    }
    const clean = () => {
      for (const S of list) { assert.deepEqual(at(S), old(S)); assert.ok(!S.v.obj.getObjectByName('air-machinery')); }
      for (const S of list.slice(0, 2)) for (const G of S.v.airRoof.V.gear) { let o = S.v.obj; for (const i of G.path) o = o.children[i]; assert.equal(o.geometry, G.g); }
    };
    A().toggle(false);
    clean();
    run(1);
    clean();
    A().toggle(true);
    run(1);
    const pose = D.FPMachinery.kit.pose, warn = console.warn;
    D.FPMachinery.kit.pose = () => { throw new Error('test'); };
    console.warn = () => {};
    try { frame(); } finally { D.FPMachinery.kit.pose = pose; console.warn = warn; }
    assert.ok(A().broken);
    run(1);
    clean();
    land();
    for (const S of list) assert.deepEqual(look(S.v.obj), S.was);
    takeoff(); run(1);
    assert.equal(A().stats().live, 3);
    A().leave();
    assert.equal(A().stats().live, 0);
    clean();
  });

  it('prepares its kits ahead in slices and leaves the simulation and Math.random alone', () => {
    need();
    setup();
    const list = ['constructionYard', 'repairYard'].map((t, i) => make(t, 1, i * 5));
    const sim = JSON.stringify(game), out = [], probes = [];
    A().dropAhead();
    A().chores(THREE, game, views, null, out, (l, fn) => () => { const d = fn(0); if (d) probes.push(...l()); return d; });
    assert.equal(out.length, 2);
    const r = Math.random, k0 = A().stats().kits;
    let calls = 0, n = 0;
    Math.random = () => { calls++; return 0.5; };
    try { for (const fn of out) while (!fn()) assert.ok(++n < 20000); } finally { Math.random = r; }
    assert.equal(calls, 0);
    if (A().stats().kits > k0) assert.ok(n > 3);
    assert.ok(probes.length >= 2);
    for (const S of list) assert.deepEqual(look(S.v.obj), S.was, 'nothing changes before takeoff');
    const spot = A().stats().spot;
    takeoff();
    Math.random = () => { calls++; return 0.5; };
    try { for (const S of list) { D.AirRoofs.sync(THREE, S.b, S.v, game); A().sync(S.b, S.v, DT); } } finally { Math.random = r; }
    assert.equal(calls, 0);
    run(5);
    assert.equal(A().stats().spot, spot);
    assert.equal(JSON.stringify(game), sim);
    assert.ok(!/Math\.random\(\)|D\.rng|ShaderMaterial/.test(read('js/fp/airmachinery.js')));
  });

  it('is driven from flight only', () => {
    assert.match(read('index.html'), /js\/fp\/airmachinery\.js/);
    assert.match(read('js/fp/flyover.js'), /AirMachinery\.sync/);
    assert.match(read('js/fp/flyover.js'), /AirMachinery\.leave/);
    assert.equal(read('js/fp/airahead.js').match(/AirMachinery\.chores\(/g).length, 2);
    for (const f of ['view', 'command', 'cmdunits', 'drive', 'machinery']) assert.doesNotMatch(read(`js/fp/${f}.js`), /D\.AirMachinery/);
  });
});
