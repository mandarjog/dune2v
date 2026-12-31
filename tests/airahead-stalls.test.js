'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'scars', 'models', 'dress', 'works', 'ruins', 'gather', 'unload', 'airbase', 'airgather', 'airunload', 'airroofs', 'airfacade', 'airwreck', 'airform', 'airahead', 'cmdunits', 'airsmokeshade', 'airhurt', 'plume', 'airsteady']) require(fp(f));
const D = globalThis.Dune2, A = D.AirGather, U = D.AirUnload;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOUSE = { usa: 'atreides', ger: 'harkonnen', uk: 'ordos' };
let THREE, scene, ids = 10;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const { mergeGeometries } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'addons', 'utils', 'BufferGeometryUtils.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }), mergeGeometries };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  D.FPNumbers.batch = () => ({ end() {}, add() {} });
  scene = new THREE.Scene();
  D.CmdUnits.init(THREE, scene);
  D.Seats = { houseId: (o) => HOUSE[o], color: () => '#4a90d9' };
  D.AirMen = { wantsTank: () => false, end() {} };
  D.FPDustTrail = { tex: t, load() {} };
  D.AirForm.install();
});
afterEach(() => land());
function land() { D.AirWreck.leave(); U.leave(); A.leave(); D.AirRoofs.leave(); D.CmdUnits.setAir(null); scene.clear(); }


const reload = (f) => { delete require.cache[require.resolve(fp(f))]; require(fp(f)); };
const camera = () => { const c = new THREE.PerspectiveCamera(70, 1.6, 1, 5000); c.position.set(0, 30, 0); return c; };
function rig() {
  const o = { linked: [], warmed: [], passed: [], target: null, looked: 0 };
  const prog = () => ({ program: {}, isReady: () => true, getUniforms: () => o.looked++ });
  const r = {
    autoClear: true, shadowMap: { autoUpdate: false, needsUpdate: false },
    getRenderTarget: () => o.target, setRenderTarget: (t) => { o.target = t; }, initTexture() {},
    compileAsync: (g) => { o.linked.push(g.children[0].material); return Promise.resolve(); },
  };
  const link = {
    warm: (s, c, roots) => { roots[0].traverse((m) => { if (m.isMesh) o.warmed.push({ m: m.material, depth: m.customDepthMaterial, cast: m.castShadow, auto: r.shadowMap.autoUpdate }); }); return [prog()]; },
    pass: (s, c, t) => { o.passed.push(t); return [prog()]; },
  };
  o.view = { renderer: r, composer: { readBuffer: {} }, scene: new THREE.Scene(), camera: camera() };
  o.link = link;
  return o;
}
const KEYS = ['AirAhead', 'AirShade', 'AirSmokeShade', 'AirGather', 'AirUnload', 'AirRollout', 'AirBlast', 'AirRoofs', 'AirForm', 'AirField', 'AirHurt', 'AirWreck', 'CmdUnits', 'FP', 'AirSteady'];
let keep;
function isolate() {
  keep = {};
  for (const k of KEYS) { keep[k] = D[k]; D[k] = undefined; }
  reload('airahead');
  return D.AirAhead;
}
function restore() { D.AirAhead.leave(); Object.assign(D, keep); }
const mat = () => new THREE.MeshStandardMaterial();
const geo = () => new THREE.BoxGeometry();
const ctxOf = (o, more) => Object.assign({ game: { buildings: [], units: [] }, units: new Map(), buildings: new Map(), world: {}, view: o.view }, more);

describe('takeoff work moved ahead', () => {
  it('links smoke shade, wrecks, damage and shadows before takeoff', () => {
    const X = isolate(), o = rig(), smoke = mat(), sunk = new THREE.MeshDepthMaterial(), hurt = new THREE.InstancedMesh(geo(), mat(), 1), field = new THREE.InstancedMesh(geo(), mat(), 1);
    hurt.castShadow = field.castShadow = true;
    const rt = {};
    Object.assign(D, {
      FP: { command: { ahead: () => ({ link: o.link }) } },
      AirSmokeShade: { prepare: () => true, probe: () => [[geo(), smoke, { receiveShadow: true }], [geo(), mat(), {}, new THREE.Scene(), rt]] },
      AirField: { prepare: () => true, probesAhead: () => [field] },
      AirHurt: { probeAhead: () => hurt },
    });
    try {
      const world = { parts: [{ o: new THREE.Mesh(geo(), mat()), cast: true, stone: false }], mats: { ground: mat(), stone: mat(), sunk, sunkStone: mat() } };
      const ctx = ctxOf(o, { world });
      for (let i = 0; i < 20; i++) X.prepareBefore(THREE, ctx);
      assert.ok(o.linked.includes(smoke));
      assert.deepEqual(o.passed, [rt]);
      assert.ok(o.warmed.some((w) => w.depth === sunk && w.cast && w.auto));
      assert.ok(o.warmed.some((w) => w.m === hurt.material) && o.warmed.some((w) => w.m === field.material));
      assert.equal(o.warmed.length, 3, 'each once');
      assert.equal(o.looked, 4);
      assert.equal(o.target, null);
      assert.equal(o.view.renderer.autoClear, true);
      assert.equal(o.view.renderer.shadowMap.autoUpdate, false);
    } finally { restore(); }
  });

  it('builds the base kits before burn marks and goes on after a failed step', () => {
    const X = isolate(), o = rig(), seen = [];
    Object.assign(D, {
      AirShade: { prepare: () => { seen.push('shade'); throw new Error('forced'); } },
      AirBlast: { prepare: () => { seen.push('blast'); return true; } },
      AirUnload: { chores: (t, g, b, c, out) => out.push(() => { seen.push('unload'); return true; }) },
      AirRollout: { chores: (t, g, b, c, out) => out.push(() => { seen.push('rollout'); return true; }) },
    });
    const warn = console.warn;
    console.warn = () => {};
    try {
      const ctx = ctxOf(o);
      for (let i = 0; i < 10; i++) X.prepareBefore(THREE, ctx);
      assert.deepEqual(seen, ['shade', 'unload', 'rollout', 'blast']);
      assert.ok(!X.broken);
    } finally { console.warn = warn; restore(); }
  });

  it('starts the base kits at once after an early takeoff and drops halves on landing', () => {
    const X = isolate(), o = rig(), m = mat();
    let left = 3, dropped = 0;
    const kit = (t, g, b, c, out, then) => { if (left > 0) out.push({ rank: 5, fn: then(() => [[geo(), m, { receiveShadow: true }]], () => --left <= 0) }); };
    Object.assign(D, { AirRollout: { chores: kit, dropAhead: () => dropped++ }, AirGather: { chores() {}, dropAhead: () => dropped++ }, AirUnload: { chores() {}, dropAhead: () => dropped++ } });
    try {
      X.enter(THREE, { game: { buildings: [] }, camera: camera(), units: new Map(), buildings: new Map(), view: o.view });
      for (let i = 0; i < 10; i++) X.prepare();
      assert.equal(left, 0);
      assert.deepEqual(o.linked, [m]);
      X.leave();
      assert.equal(dropped, 3);
      assert.equal(X.busy(), false);
    } finally { restore(); }
  });

  it('builds the same smoke shade in slices, again after a failure', () => {
    const S = D.AirSmokeShade, land = () => mat();
    let calls = 0, fail = false;
    const world = () => ({ ground: { heightAt: (x, z) => { calls++; if (fail && calls > 400) throw new Error('forced'); return Math.sin(x * 0.05) * 3 + z * 0.01; }, kit: { mesh: 5, pad: 0 } }, U: { uMap: { value: new THREE.Vector2(200, 200) } }, mats: { land } });
    const fly = (W) => {
      S.enter(THREE, { world: W, scene: new THREE.Scene(), camera: camera(), dir: { x: 1, y: 0.5, z: 0 }, k: 0 });
      const k = S.debug().kit, out = [k.h, k.lo, k.hi].map((a) => Array.from(a));
      S.leave();
      return out;
    };
    const now = fly(world());
    const W = world();
    calls = 0; fail = true;
    assert.equal(S.prepare(THREE, W, 0), false);
    assert.ok(calls < 41 * 41, 'a slice reads part of the ground');
    assert.throws(() => { while (!S.prepare(THREE, W, 0)); });
    fail = false;
    let n = 0;
    while (!S.prepare(THREE, W, 0)) assert.ok(++n < 1000);
    assert.ok(n > 5);
    assert.equal(S.probe(W).length, 2);
    calls = 0;
    assert.deepEqual(fly(W), now);
    assert.equal(calls, 0);
  });

  it('rebuilds the unloading arm after a failed slice', () => {
    const b = { id: 1, type: 'refinery', owner: 'player', tileX: 10, tileY: 10, tileW: 3, tileH: 2, dockTileX: 11, dockTileY: 12, hp: 100, hpMax: 100, buildProgress: 1 };
    const obj = D.FPModels.building('refinery', 'player', 3, 2);
    const v = { obj, id: 1, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
    const kit = D.FPDress.kit;
    while (!D.AirRoofs.prepare(THREE, b, obj, 50));
    D.FPDress.kit = () => { throw new Error('forced'); };
    try { assert.throws(() => { while (!U.prepare(THREE, b, v, 5)); }); } finally { D.FPDress.kit = kit; }
    let n = 0;
    while (!U.prepare(THREE, b, v, 5)) assert.ok(++n < 1000);
    assert.ok(U.ready(b, v));
    assert.equal(U.stats().built, 1);
  });

  it('drops half-built harvester gear on landing and builds it again', () => {
    const K = D.CmdUnits.unit('harvester', 'usa').crowd.K, group = D.CmdUnits.group(), n0 = group.children.length;
    let n = 0;
    while (group.children.length === n0) { assert.equal(A.prepare(K, 0), false); assert.ok(++n < 5000); }
    A.enter(THREE, { scene });
    A.leave();
    assert.equal(group.children.length, n0);
    assert.equal(A.prepare(K, 0), false, 'starts again');
    while (!A.prepare(K, 5)) assert.ok(++n < 5000);
    assert.ok(A.twin(K));
  });
});
