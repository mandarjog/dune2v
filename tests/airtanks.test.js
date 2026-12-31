'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'ownhull', 'hulk', 'lightkit', 'tankkit', 'airtanks', 'scars', 'models', 'fieldpaint', 'gather', 'airbase', 'airgather', 'airride', 'airform', 'airpaint', 'airahead', 'plume', 'craters', 'airfield', 'airhurt', 'airease', 'airsteady', 'cmdunits']) require(fp(f));
const D = globalThis.Dune2, A = D.AirPaint, S = D.AirTanks;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOUSE = { usa: 'atreides', ger: 'harkonnen', uk: 'ordos', uk2: 'ordos' };
let THREE, scene, camera, remains, near = false, id = 6;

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
  D.AirMen = { wantsTank: () => near, end() {} };
  D.FPDustTrail = { tex: t, load() {} };
  D.AirRide.install && D.AirRide.install();
  D.AirForm.install();
  A.install();
  camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000); camera.position.set(0, 30, 20);
  remains = [];
  const fx = { group: new THREE.Group(), impact() {}, explode() {}, churn() {} };
  D.AirField.enter(THREE, { scene, camera, terrain: { heightAt: () => 0, surfaceAt: () => 'sand', churnAt: () => 0 }, fx, remains });
  D.AirHurt.enter(THREE, { scene, camera, fx });
  while (!A.prepare(THREE, null, 5));
  D.AirSteady.enter(THREE, { scene, camera, units: D.CmdUnits.group() });
});
afterEach(() => { near = false; S.off = false; S.instant = false; D.CmdUnits.setAir(null); });


const tank = (nat = 'usa', type = 'combatTank') => {
  const obj = D.CmdUnits.unit(type, nat);
  return { obj, info: obj.userData, u: { id: id++, type, owner: nat, x: 0, y: 0, hp: 100, hpMax: 100 } };
};
function frame(list, n = 1, dt = 0.05) {
  for (let i = 0; i < n; i++) {
    for (const v of list) D.CmdUnits.draw(v, dt);
    D.CmdUnits.end(dt);
    D.AirField.update(dt); D.AirHurt.update(dt); D.AirSteady.update(dt);
  }
}
const kits = (root = scene) => { const l = []; root.traverseVisible((o) => { if (o.isInstancedMesh && o.count && o.geometry.userData.airKit) l.push(o); }); return l; };
const drawn = (name) => { const l = []; scene.getObjectByName(name).traverseVisible((o) => { if (o.isInstancedMesh && o.count && o.geometry.index) l.push(o); }); return l; };
const calls = (fn) => {
  const r = Math.random; let n = 0;
  Math.random = () => { n++; return r(); };
  try { fn(); } finally { Math.random = r; }
  return n;
};
const IDS = [0, 1, 2, 3, 4];
const models = [];
const kept = (g, to) => {
  const A = g.attributes, I = g.index && g.index.array, n = to || (I ? I.length : A.position.count), out = { gun: 0, track: 0, mark: 0 };
  for (let j = 0; j < n; j++) {
    const i = I ? I[j] : j, k = Math.round(A.surf.getX(i));
    if (A.aGun && A.aGun.getW(i) > 0.5) out.gun++;
    if (k === 3) out.track++;
    if (k === 7) out.mark++;
  }
  return out;
};
const bytes = (g) => Object.values(g.attributes).reduce((s, a) => s + (a.isInstancedBufferAttribute ? 0 : a.array.byteLength), 0);

describe('fittings and loads of tanks seen from the ornithopter', () => {
  it('is loaded right after tankkit.js and prepared ahead in airahead.js', () => {
    const html = read('index.html');
    assert.match(html, /tankkit\.js"><\/script>\s*<script src="js\/fp\/airtanks\.js"/);
    assert.ok(html.indexOf('airfight.js') < html.indexOf('airclear.js'));
    assert.ok(html.indexOf('airshade.js') < html.indexOf('airahead.js'));
    assert.equal(read('js/fp/airahead.js').split('D.AirTanks.chores(').length - 1, 2);
    for (const f of ['view', 'command', 'tankkit']) assert.ok(!read('js/fp/' + f + '.js').includes('D.AirTanks'), f);
    assert.doesNotMatch(read('js/fp/airtanks.js'), /onBeforeCompile|new THREE\.\w*Material|customProgramCacheKey/);
  });

  it('builds in slices with its own dice before takeoff', () => {
    const v0 = tank('uk2'), K0 = v0.obj.crowd.K, survey = D.FPTankKit.parts.survey, warn = console.warn;
    D.FPTankKit.parts.survey = () => { throw new Error('test'); };
    console.warn = () => {};
    try { S.finish(K0); } finally { D.FPTankKit.parts.survey = survey; console.warn = warn; }
    assert.equal(S.stats().failed, 1);
    assert.equal(S.kindOf(K0, 1), null, 'a model that fails keeps the plain hull');
    D.CmdUnits.setAir(camera.position);
    assert.equal(S.wear(v0, v0.obj.crowd, 0.05), false);
    D.CmdUnits.setAir(null);
    assert.ok(D.CmdUnits.kit.nearKind(K0));
    for (const nat of ['usa', 'ger', 'uk']) for (const type of ['combatTank', 'siegeTank']) {
      const v = tank(nat, type), K = v.obj.crowd.K, out = [];
      S.chores(new Map([[1, v]]), null, out);
      assert.equal(out.length, 1);
      let slices = 0;
      const n = calls(() => { while (!out[0](0.5) && slices < 2000) slices++; });
      assert.equal(n, 0, 'Math.random is left alone');
      assert.ok(slices > 5);
      assert.equal(K.near, undefined, 'the plain detailed model waits for its turn');
      assert.equal(kits().length, 0, 'nothing is drawn in the command view');
      models.push({ key: nat + ':' + type, nat, type, K, all: IDS.map((i) => S.kindOf(K, i)) });
    }
    assert.equal(S.stats().ahead, 6);
    assert.equal(S.stats().failed, 1);
    for (const m of models) D.CmdUnits.kit.nearKind(m.K);
  });

  it('carries the load of the tank view', () => {
    for (let i = 0; i < 200; i++) assert.equal(S.loadOf(i), D.FPTankKit.loadOf(i));
    for (const m of models) {
      const o = D.FPWW1.build(m.type, m.nat);
      D.FPWW1.numberSpots(o);
      while (!D.FPTankKit.prepare(THREE, o, 50));
      for (const i of IDS) {
        assert.ok(D.FPTankKit.fit(THREE, o, i));
        const t = o.children[0].levels[0].object.geometry.userData.tankKit;
        for (const g of [m.all[i].parts[0].geo, m.all[i].near.parts[0].geo]) {
          assert.equal(g.userData.airKit.load, t.load);
          assert.deepEqual(g.userData.airKit.list, t.list, m.key);
        }
        D.FPTankKit.strip(o);
      }
    }
  });

  it('shares hull, turrets and paint between loads', () => {
    let copied = 0;
    for (const m of models) {
      const K = m.K, a = m.all[0];
      for (const X of m.all) {
        assert.equal(X.parts[0].geo.attributes.position, a.parts[0].geo.attributes.position);
        assert.equal(X.near.parts[0].geo.attributes.position, a.near.parts[0].geo.attributes.position);
        assert.equal(X.airWreck[0].geo.attributes.position, a.parts[0].geo.attributes.position);
        assert.equal(X.parts[0].batch.mesh.material, K.parts[0].batch.mesh.material);
        assert.deepEqual(X.parts.slice(1), K.parts.slice(1));
        assert.deepEqual(X.near.parts.slice(1), K.near.parts.slice(1));
        assert.equal(X.near.marks, K.near.marks);
        assert.equal(X.info, K.info, 'exhausts stay');
        assert.ok(X.parts[0].geo.userData.airKit.deck > 100, 'the light model keeps deck fittings');
        assert.ok(X.parts[0].geo.attributes.position.array.every(Number.isFinite));
      }
      assert.equal(new Set(m.all.map((X) => X.parts[0].geo.index)).size, 5);
      copied += 5 * (bytes(K.parts[0].geo) + bytes(K.near.parts[0].geo));
      const s = S.stats().models[m.key];
      assert.ok(s.after[1] - s.before[1] < 1500, m.key + ' light model budget');
      assert.ok(s.after[0] - s.before[0] < 4500, m.key + ' detailed model budget');
    }
    assert.ok(S.stats().bytes < 22e6, 'added memory ' + S.stats().bytes);
    assert.ok(S.stats().bytes < copied / 3);
  });

  it('keeps the shared buffer when a batch grows', () => {
    const g = models[0].all[0].parts[0].geo, all = g.attributes, index = g.index;
    let seen = null;
    const look = () => { seen = Object.values(g.attributes); assert.equal(g.index, null); };
    g.addEventListener('dispose', look);
    g.dispose();
    g.removeEventListener('dispose', look);
    assert.ok(seen.length > 0 && seen.every((a) => a.isInstancedBufferAttribute));
    assert.equal(g.attributes, all);
    assert.equal(g.index, index);
    assert.match(read('js/fp/wreckfire.js'), /obj\.crowd\.K\.airTank \|\| obj\.crowd\.K/);
  });

  it('keeps tracks, guns and insignia, and leaves numbers clear', () => {
    for (const m of models) for (const X of m.all) {
      const f = X.parts[0].geo, n = X.near.parts[0].geo, p = m.K.near.parts[0].geo;
      assert.deepEqual(kept(f, f.userData.airKit.from), kept(m.K.parts[0].geo), m.key);
      assert.deepEqual(kept(n, n.userData.airKit.from), kept(p, p.userData.split[0]), m.key);
      assert.equal(kept(f).gun, kept(m.K.parts[0].geo).gun, 'fittings do not swing with the guns');
      const P = f.attributes.position, I = f.index.array;
      for (const s of X.marks()) {
        if (s.host) continue;
        const e = s.m.elements;
        for (let j = f.userData.airKit.from; j < I.length; j++) {
          const x = P.getX(I[j]) - e[12], y = P.getY(I[j]) - e[13], z = P.getZ(I[j]) - e[14], o = x * e[8] + y * e[9] + z * e[10];
          if (o > 0.02 && o < 0.4 && Math.abs(x * e[0] + y * e[1] + z * e[2]) < s.w * 0.4 && Math.abs(x * e[4] + y * e[5] + z * e[6]) < s.h * 0.4) assert.fail(m.key + ' covers a number');
        }
      }
      const C = S.clearance(m.K), Q = n.attributes.position, J = n.index.array;
      let inside = 0;
      for (let j = n.userData.airKit.from; j < n.userData.split[0]; j++) if (C.inTrack(Q.getX(J[j]), Q.getY(J[j]), Q.getZ(J[j]))) inside++;
      assert.ok(inside < 10, m.key + ' fittings in the tracks ' + inside);
    }
  });

  it('draws each load in flight only', () => {
    id = Math.ceil(id / 5) * 5;
    const L = IDS.map(() => tank('usa')), K = L[0].obj.crowd.K, plain = K.parts[0].geo;
    frame(L);
    assert.equal(kits().length, 0);
    D.CmdUnits.setAir(camera.position);
    frame(L, 2);
    assert.equal(kits().length, 5);
    assert.equal(new Set(kits().map((o) => o.geometry.userData.airKit.load)).size, 5);
    assert.equal(K.parts[0].batch.mesh.count, 0);
    assert.equal(L[0].obj.crowd.K, K, 'the plain model is back after drawing');
    for (const v of L) {
      const o = S.kindOf(K, v.u.id).parts[0].batch.mesh;
      assert.equal(o.count, 1);
      assert.ok(v.obj.crowd.ap.rows.includes(o.geometry.attributes.aPaint.getX(0)), 'its own camouflage');
    }
    assert.equal(D.CmdUnits.asCommand(() => kits().length), 0, 'inset');
    assert.equal(kits().length, 5);
    D.CmdUnits.setAir(null);
    frame(L);
    assert.equal(kits().length, 0);
    assert.equal(K.parts[0].batch.mesh.geometry, plain);
    D.CmdUnits.setAir(camera.position);
    frame(L, 2);
    for (const v of L) assert.equal(S.kindOf(K, v.u.id).parts[0].batch.mesh.count, 1);
  });

  it('leaves light vehicles alone', () => {
    D.CmdUnits.setAir(camera.position);
    for (const t of ['trike', 'quad', 'harvester']) {
      const v = tank('uk', t), K = v.obj.crowd.K;
      assert.equal(S.fits(K), false);
      S.finish(K);
      assert.equal(S.kindOf(K, 1), null);
      assert.equal(S.wear(v, v.obj.crowd, 0.05), false);
    }
  });

  it('dissolves both ways and shares damage and wreck preparation', () => {
    D.CmdUnits.setAir(camera.position);
    id = Math.ceil(id / 5) * 5;
    const L = IDS.map(() => tank('ger', 'siegeTank')), K = L[0].obj.crowd.K;
    frame(L, 3);
    D.AirSteady.prepare(K.parts[0].batch.mesh);
    near = true; frame(L);
    assert.equal(drawn('air-steady').length, 10);
    frame(L, 15);
    for (const v of L) assert.equal(S.kindOf(K, v.u.id).near.parts[0].batch.mesh.count, 1);
    near = false; frame(L);
    assert.equal(drawn('air-steady').length, 10);
    frame(L, 15);
    for (const v of L) v.u.hp = 30;
    frame(L, 10);
    const hurt = drawn('air-hurt');
    assert.equal(hurt.length, 5);
    assert.equal(new Set(hurt.map((o) => o.material)).size, 1);
    assert.equal(new Set(hurt.map((o) => o.geometry.attributes.position)).size, 1);
    const uids = L.map((v) => v.u.id);
    for (const v of L) { remains.push({ v, age: 0, y: 0, sink: 0 }); D.CmdUnits.wreck(v); }
    frame(L, 5);
    assert.equal(new Set(L.map((v) => v.obj.crowd.airHulk.B.mat)).size, 1);
    L.forEach((v, i) => {
      const W = v.obj.crowd.airHulk, X = S.kindOf(K, uids[i]);
      assert.equal(W.K, X);
      assert.equal(W.B.parts[0].m.geometry.index, X.airWreck[0].geo.index);
    });
    assert.equal(S.stats().wreckKinds, 5);
    remains.length = 0;
    frame([]);
  });

  it('dissolves a kit that arrives late', () => {
    D.CmdUnits.setAir(camera.position);
    const v = tank('uk'), K = v.obj.crowd.K;
    const was = S.wear;
    S.wear = () => false;
    frame([v], 2);
    S.wear = was;
    const X = S.kindOf(K, v.u.id);
    S.wear(v, v.obj.crowd, 0.05); S.shed(v.obj.crowd);
    v.obj.crowd.airTank = { lod: { k: 1, at: -1 }, full: null, flight: 0, begun: false };
    const e0 = S.stats().eased;
    frame([v]);
    assert.equal(S.stats().eased, e0 + 1);
    frame([v], 15);
    assert.equal(X.parts[0].batch.mesh.count, 1);
    assert.equal(S.stats().snapped, 0);
  });

  it('has an off switch and falls back to the plain hull', () => {
    assert.ok(read('js/fp/airtanks.js').includes('airtanks=0'));
    const v = tank('uk', 'siegeTank'), K = v.obj.crowd.K;
    D.CmdUnits.setAir(camera.position);
    S.off = true; frame([v]);
    assert.equal(kits().length, 0);
    assert.equal(K.parts[0].batch.mesh.count, 1);
    S.off = false; frame([v]);
    assert.equal(kits().length, 1);
    const warn = console.warn;
    console.warn = () => {};
    try { S.drop(new Error('test')); } finally { console.warn = warn; }
    frame([v]);
    assert.equal(kits().length, 0);
    assert.equal(K.parts[0].batch.mesh.count, 1);
    assert.equal(v.obj.crowd.K, K);
  });
});
