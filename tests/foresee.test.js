'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const D = globalThis.Dune2;
let THREE;
const file = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
function load(...names) {
  for (const f of names) { delete require.cache[require.resolve(file(f))]; require(file(f)); }
}
load('prelink', 'foresee');

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} };
  load('armor', 'hullform', 'numbers', 'ww1', 'scars', 'models', 'dress', 'works', 'turrets', 'ruins', 'site', 'buildsite', 'rollout', 'gather');
  D.FPModels.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  D.FPGather.init(THREE);
});

function print(...roots) {
  const h = crypto.createHash('sha1');
  const bytes = (a) => h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  for (const root of roots) {
    if (!root) { h.update('none'); continue; }
    const geo = (g) => { for (const k in g.attributes) (h.update(k), bytes(g.attributes[k].array)); h.update(String(g.drawRange.count)); };
    if (root.isBufferGeometry) { geo(root); continue; }
    root.traverse((o) => { if (o.isMesh) geo(o.geometry); });
  }
  return h.digest('hex');
}
const slices = (fn) => { let n = 1; while (!fn(0)) n++; return n; };

/** Just enough of a renderer: each material gets a program the first time it is drawn in a scene. */
function fake() {
  const props = new Map(), log = [], calls = [];
  const rt = new THREE.WebGLRenderTarget(4, 4);
  const gl = new Proxy({
    texSubImage2D: (...a) => calls.push(['sub', a[3], a[5]]),
    generateMipmap: () => calls.push(['mip']),
    pixelStorei: () => {},
  }, { get: (o, k) => (k in o ? o[k] : k) });
  const r = {
    log, calls,
    extensions: { has: () => true },
    capabilities: { maxTextureSize: 8192 },
    info: { programs: [] },
    shadowMap: { autoUpdate: true, needsUpdate: false },
    state: { activeTexture() {}, bindTexture() {}, unbindTexture() {} },
    properties: { get: (o) => { if (!props.has(o)) props.set(o, {}); return props.get(o); } },
    getContext: () => gl,
    getRenderTarget: () => rt,
    setRenderTarget() {},
    compile() {},
    initTexture(t) {
      const p = r.properties.get(t);
      if (p.__webglTexture) return;
      p.__webglTexture = {};
      calls.push([t.source.dataReady ? 'whole' : 'alloc', t.name]);
    },
    renderBufferDirect(cam, scene, g, m) {
      const p = r.properties.get(m);
      if (!p.currentProgram) {
        p.currentProgram = { program: {}, isReady: () => true, getUniforms: () => ({}) };
        r.info.programs.push(p.currentProgram);
        log.push({ m, scene, early: D.FPPrelink.walking });
      }
      p.currentProgram.getUniforms();
    },
    render(scene, cam) {
      for (const c of scene.children) c.traverseVisible((o) => { if (o.isMesh) r.renderBufferDirect(cam, scene, o.geometry, o.material, o, null); });
    },
  };
  return r;
}

function world() {
  const r = fake(), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  scene.fog = new THREE.FogExp2(0, 0);
  const fx = { group: new THREE.Group() };
  scene.add(fx.group);
  const begin = D.FPPrelink.install(THREE, r);
  begin();
  const run = (n, s = scene) => { for (let i = 0; i < n; i++) r.render(s, cam); };
  return { r, scene, cam, fx, begin, run };
}
const mesh = (m) => new THREE.Mesh(new THREE.BoxGeometry(), m || new THREE.MeshStandardMaterial());
const warmed = (r, m) => r.log.find((e) => e.m === m);


describe('the wreck shader when the driven tank is already moving', () => {
  let hulk, runs, tank, hull;
  const keep = {};
  beforeEach(() => {
    for (const k of ['FPWW1', 'FPArmor', 'FPScorch', 'FPWreckFire', 'FPDetail', 'FPModels', 'FPSoldiers', 'FPRuins', 'FPDress', 'FPBuildSite', 'FPForesee']) keep[k] = D[k];
    hulk = new THREE.MeshStandardMaterial(); runs = [];
    tank = new THREE.Group(); tank.userData.nation = 'usa';
    const lod = new THREE.LOD(); hull = mesh(); lod.addLevel(hull, 0); tank.add(lod);
    D.FPWW1 = { has: () => false, run(v) { if (!v.running) { hull.material = new THREE.MeshStandardMaterial(); v.running = { x: 0, y: 0 }; } v.running.x += 1; } };
    D.FPArmor = { material: () => hulk };
    D.FPScorch = {}; D.FPWreckFire = {};
    D.FPDetail = { warm: (T, v, r) => { runs.push(r); return []; } };
    for (const k of ['FPModels', 'FPSoldiers', 'FPRuins', 'FPDress', 'FPBuildSite', 'FPForesee']) delete D[k];
    load('prelink');
  });
  const restore = () => { for (const k in keep) D[k] = keep[k]; };

  it('is warmed ahead and leaves the tracks as they were', () => {
    try {
      const { r, scene, fx, begin, run } = world();
      D.FPWW1.run(tank); D.FPWW1.run(tank);
      const mat = hull.material, ran = tank.running;
      scene.add(tank);
      begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, unit: tank });
      run(30);
      assert.equal(warmed(r, hulk).early, true);
      assert.ok(runs[0] && runs[0] !== mat, 'a kept stand-in for the running tracks');
      assert.equal(warmed(r, runs[0]).early, true);
      assert.equal(hull.material, mat);
      assert.equal(tank.running, ran);
      assert.equal(ran.x, 2);
    } finally { restore(); }
  });

  it('is left alone in the command view', () => {
    try {
      const { r, scene, fx, begin, run } = world();
      D.FPWW1.run(tank);
      begin.later(scene, { fx, game: { units: [] }, over: {}, unit: tank });
      run(30);
      assert.equal(warmed(r, hulk), undefined);
    } finally { restore(); }
  });

  it('hands work ahead to the ground view only, after the view has opened', () => {
    try {
      let asked = 0, baked = 0;
      D.FPForesee = { chores: () => asked++, prepareBakes: () => (baked++, true), forget() {} };
      const { scene, fx, begin, run } = world();
      const game = { units: [], buildings: [] }, S = { fx, game, buildings: new Map(), units: new Map() };
      begin.later(scene, Object.assign({ air: true }, S)); run(60);
      begin(); begin.later(scene, Object.assign({ over: {} }, S)); run(60);
      assert.equal(asked + baked, 0);
      begin(); begin.later(scene, Object.assign({ ground: true }, S)); run(10);
      assert.equal(asked + baked, 0, 'nothing on entering');
      run(60);
      assert.equal(baked, 1);
      assert.ok(asked > 0);
    } finally { restore(); }
  });
});

describe('work ahead in the tank view', () => {
  it('is registered in index.html', () => {
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').includes('js/fp/foresee.js'));
  });

  it('builds the same harvester gear in slices', () => {
    const obj = D.FPModels.unit('harvester', 'enemy', false);
    const fit = (o) => { const v = { obj: o, u: { id: 3, type: 'harvester', harvest: { state: 'harvest' } } }; const R = D.FPGather.fit(v); return print(R.B.hi, R.B.lo, R.B.dead, R.B.deadLo); };
    const at = fit(obj.clone(true));
    load('gather'); D.FPGather.init(THREE);
    const n = slices((ms) => D.FPGather.prepare(THREE, obj, ms));
    assert.ok(n > 5, 'slices: ' + n);
    assert.equal(D.FPGather.stats().plans.length, 1);
    assert.equal(fit(obj.clone(true)), at);
    assert.equal(D.FPGather.stats().plans.length, 1);
    load('gather'); D.FPGather.init(THREE);
    for (let i = 0; i < 4; i++) D.FPGather.prepare(THREE, obj, 0);
    assert.equal(fit(obj.clone(true)), at, 'finished on the spot when needed sooner');
  });

  it('plans the same building site in slices', () => {
    const open = (type) => {
      const { tileW, tileH } = D.DATA.buildings[type];
      const b = { id: 4, type, owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 50, hpMax: 100, buildProgress: 0.4 };
      const obj = D.FPModels.building(type, 'player', tileW, tileH);
      const v = { obj, id: 4, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
      new THREE.Scene().add(obj);
      D.FPBuildSite.begin({ buildings: [b], units: [], fx: [], power: {} }, { time: 10 }, null);
      D.FPSite.sync(THREE, b, v, 1, 30, null);
      return print(obj) + JSON.stringify(v.site.P.members);
    };
    for (const type of ['refinery', 'gunTurret']) {
      load('site', 'buildsite'); D.FPBuildSite.wait = 1e9;
      const at = open(type);
      load('site', 'buildsite'); D.FPBuildSite.wait = 1e9;
      const { tileW, tileH } = D.DATA.buildings[type];
      const obj = D.FPModels.building(type, 'player', tileW, tileH);
      const V = D.FPDress.ahead(THREE, { id: 4, type, owner: 'player', tileW, tileH }, 1e9);
      assert.ok(slices((ms) => D.FPSite.prepare(THREE, obj, type, ms)) > 3);
      assert.ok(slices((ms) => D.FPBuildSite.prepare(THREE, obj, type, V, ms)) > 3);
      const planned = D.FPBuildSite.stats.planned;
      assert.equal(open(type), at);
      assert.equal(D.FPBuildSite.stats.planned, planned, 'nothing left to plan');
    }
  });

  it('bakes the same hull shading in slices and keeps its place for later', () => {
    const a = D.FPModels.unit('combatTank', 'player', false), b = D.FPModels.unit('siegeTank', 'player', false);
    const hash = () => crypto.createHash('sha1').update(D.FPHullForm.U.hfVol.value.image.data).digest('hex');
    const bind = () => { D.FPHullForm.bind(a.clone(true), THREE); D.FPHullForm.bind(b.clone(true), THREE); return hash(); };
    load('hullform');
    const at = bind();
    load('hullform');
    assert.ok(slices((ms) => D.FPHullForm.prepare(b, THREE, ms)) > 5);
    assert.equal(D.FPHullForm.stats.baked, 0);
    assert.equal(bind(), at);
    assert.equal(D.FPHullForm.stats.reused, 1);
  });

  it('cuts the same factory doorway in slices', () => {
    const { tileW, tileH } = D.DATA.buildings.heavyFactory;
    const b = { id: 5, type: 'heavyFactory', owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 50, hpMax: 100, buildProgress: 1, buildQueue: [] };
    const obj = D.FPModels.building(b.type, 'player', tileW, tileH);
    const L = D.FPModels.layout(obj), body = obj.children.find((c) => c.name === 'body');
    const cuts = () => body.children.filter((o) => o.isMesh).map((o) => { const c = D.FPRollout.cut(o.geometry, D.FPRollout.hallOf(L), o.material === L.mats.bsteel); return c ? print(c.g, c.door) : 'none'; }).join();
    const v = { obj, id: 5, dress: null }, crash = D.Crash;
    D.Crash = D.Crash || {};
    const env = { game: { buildings: [b], units: [] }, units: new Map(), buildings: new Map([[5, v]]), eye: { x: 0, y: 0, z: 0 } };
    load('rollout'); D.FPRollout.frame(THREE, 0.01, env);
    const at = cuts();
    load('rollout'); D.FPRollout.frame(THREE, 0.01, env);
    assert.equal(D.FPRollout.due(b, v), true);
    assert.ok(slices((ms) => D.FPRollout.prepare(b, v, ms)) > 5);
    assert.equal(D.FPRollout.due(b, v), false);
    assert.equal(cuts(), at);
    D.Crash = crash;
  });

  it('bakes the same ruts and craters with finer pauses', () => {
    load('ruts', 'craters');
    for (const m of [D.FPRuts, D.FPCraters]) {
      const g = m.bake(); let r, fine = 0;
      while (!(r = g.next()).done) if (r.value) fine++;
      assert.ok(fine > 5);
      assert.equal(m.prepareSlice(1), true, 'starts nothing of its own');
    }
  });

  it('asks for harvesters out of sight and sites not yet placed', () => {
    load('foresee');
    const game = { units: [{ id: 1, type: 'harvester', owner: 'enemy', hp: 10, x: 50, y: 50 }], buildings: [{ id: 2, type: 'constructionYard', owner: 'player', hp: 10, hpMax: 10, buildProgress: 1, tileX: 0, tileY: 0, buildQueue: [] }] };
    const list = [];
    D.FPForesee.chores(THREE, { game, units: new Map(), buildings: new Map() }, { x: 0, z: 0 }, (rank, fn) => list.push({ rank, fn }));
    list.sort((p, q) => p.rank - q.rank);
    assert.ok(list.length > 1);
    slices(list[0].fn);
    assert.equal(D.FPForesee.stats.gear, 1);
    slices(list[1].fn);
    assert.equal(D.FPForesee.stats.sites, 1);
  });

  it('plans the same fitted site ahead, whichever variant is asked for first', () => {
    const type = 'refinery', { tileW, tileH } = D.DATA.buildings[type];
    const run = (ahead) => {
      load('dress', 'site', 'buildsite');
      const b = { id: 5, type, owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 50, hpMax: 100, buildProgress: 0.4 };
      if (ahead) {
        const model = D.FPModels.building(type, 'player', tileW, tileH);
        slices((ms) => D.FPSite.prepare(THREE, model, type, ms));
        slices((ms) => D.FPBuildSite.prepare(THREE, model, type, null, ms));
        for (const id of [6, 7, 5]) {
          let V;
          slices((ms) => (V = D.FPDress.ahead(THREE, Object.assign({}, b, { id }), ms)) !== undefined);
          slices((ms) => D.FPBuildSite.prepare(THREE, model, type, V, ms));
        }
      }
      const obj = D.FPModels.building(type, 'player', tileW, tileH);
      const v = { obj, id: 5, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
      const cam = new THREE.PerspectiveCamera();
      new THREE.Scene().add(obj);
      const game = { buildings: [b], units: [], fx: [], power: {} };
      for (let i = 0; i < 100; i++) {
        D.FPBuildSite.begin(game, { time: 10 }, cam);
        D.FPSite.sync(THREE, b, v, 0.5, 30, null);
      }
      const S = D.FPBuildSite.list()[0].S;
      assert.ok(S.V);
      return S.meshes.map((m) => print(m.g)).join() + JSON.stringify(S.spots);
    };
    assert.equal(run(true), run(false));
  });

  it('asks for a harvester in sight that has not started work', () => {
    load('foresee');
    const u = { id: 1, type: 'harvester', owner: 'enemy', hp: 10, x: 5, y: 5 }, v = { u, obj: { visible: true } };
    const S = { game: { units: [u], buildings: [] }, units: new Map([[1, v]]), buildings: new Map() };
    const ask = () => { const list = []; D.FPForesee.chores(THREE, S, { x: 0, z: 0 }, (rank, fn) => list.push(fn)); return list; };
    v.gather = {};
    assert.equal(ask().length, 0);
    v.gather = undefined;
    assert.equal(ask().length, 1);
  });
});
