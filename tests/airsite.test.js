'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'works', 'turrets', 'ruins', 'site', 'airroofs', 'airworks', 'airwreck', 'airsite']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, scene, game, views, id = 100;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});
afterEach(() => { D.AirWreck.leave(); D.AirSite.leave(); D.AirRoofs.leave(); D.AirWorks.leave(); scene.clear(); });

function takeoff() {
  game = { fx: [], buildings: [], units: [], projectiles: [], power: {} };
  views = new Map();
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 30, 60);
  D.AirWorks.enter(THREE, scene, game);
  D.AirSite.enter(THREE, { game, scene, camera, state: { time: 10 }, views });
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
}
const meshes = (o) => { const out = []; o.traverse((q) => { if (q.isMesh) out.push(q); }); return out; };
const look = (o) => meshes(o).map((q) => [q.geometry, q.material, q.visible]);
function make(type, p, tx = 0) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id: id++, type, owner: 'player', tileX: tx, tileY: 0, tileW, tileH, hp: 50, hpMax: 100, buildProgress: p };
  game.buildings.push(b);
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  obj.position.set((tx + tileW / 2) * 10, 0, (tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  views.set(b.id, v);
  return { b, v, was: look(obj) };
}
function step({ b, v }, p) {
  if (p != null) b.buildProgress = p;
  D.AirSite.begin(0.05);
  v.obj.scale.y = Math.max(0.08, b.buildProgress);
  D.FPScars.sync(game, b, v, 0.05);
  D.AirSite.sync(b, v, 1);
  D.AirRoofs.sync(THREE, b, v, game);
  D.AirWreck.sync(THREE, b, v);
}
const drawn = (v) => v.airSite.cutters.reduce((n, c) => n + c.g.drawRange.count, 0);
function areaOf(v) {
  let a = 0;
  for (const c of v.airSite.cutters) {
    const P = c.g.attributes.position.array;
    for (let i = 0; i < c.g.drawRange.count * 3; i += 9) {
      const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
      a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
  }
  return a;
}
const types = () => Object.keys(D.DATA.buildings);

describe('buildings going up seen from the ornithopter', () => {
  it('builds every type from its finished flight model and clears the works before the end', () => {
    takeoff();
    for (const type of types()) {
      const S = make(type, 0.02);
      step(S);
      const A = S.v.airSite;
      assert.ok(A, type + ' has a site');
      assert.equal(S.v.obj.scale.y, 1);
      const G = A.S.works.attributes;
      assert.ok(G.position.count > 30, type);
      for (const k in G) assert.ok(G[k].array.every(Number.isFinite), type + ' ' + k);
      for (let i = 0; i < G.aT.count; i++) assert.ok(G.aT.getZ(i) + G.aT.getW(i) <= 1, type + ' works remain at the end');
      const early = areaOf(S.v);
      step(S, 0.6);
      const mid = areaOf(S.v);
      step(S, 0.99);
      const full = A.cutters.reduce((n, c) => n + c.m.g.attributes.position.count, 0);
      assert.equal(drawn(S.v), full, type + ' is whole before completion');
      assert.ok(early < mid && mid < areaOf(S.v), `${type} grows: ${early} ${mid} ${areaOf(S.v)}`);
      const worn = A.cutters.map((c) => [c.o, c.m.g, c.m1]);
      S.b.hp = 100; step(S, 1);
      assert.equal(S.v.airSite, undefined);
      assert.ok(!S.v.obj.getObjectByName('air-site'));
      for (const [o, g, m] of worn) { assert.equal(o.geometry, g, type + ' hands over the same geometry'); assert.ok(o.material === m, type + ' hands over the same material'); }
      assert.equal(D.AirRoofs.skin(THREE, worn[0][2]), worn[0][2]);
    }
  });

  it('advances without large jumps', () => {
    takeoff();
    for (const type of ['refinery', 'heavyFactory', 'barracks', 'gunTurret']) {
      const S = make(type, 0);
      step(S);
      const area = () => areaOf(S.v);
      let prev = area(), worst = 0;
      for (let i = 1; i < 200; i++) { step(S, i / 200); const a = area(); worst = Math.max(worst, Math.abs(a - prev)); prev = a; }
      assert.ok(worst / prev < 0.06, `${type} jumps ${(worst / prev).toFixed(3)}`);
    }
  });

  it('gives the shared model to whoever borrows it and on landing', () => {
    takeoff();
    const S = make('refinery', 0.5);
    step(S);
    const other = new THREE.Scene();
    other.add(S.v.obj);
    assert.deepEqual(look(S.v.obj), S.was);
    scene.add(S.v.obj);
    assert.ok(S.v.obj.getObjectByName('air-site'));
    assert.notEqual(meshes(S.v.obj)[0].geometry, S.was[0][0]);
    D.AirSite.leave();
    assert.deepEqual(look(S.v.obj), S.was);
    assert.equal(D.AirSite.count(), 0);
    assert.ok(!scene.getObjectByName('air-sites'));
  });

  it('brings a half-built site down as it stands and frees it', () => {
    takeoff();
    const S = make('lightFactory', 0.5);
    step(S);
    let freed = 0; const n = S.v.airSite.cutters.length;
    for (const c of S.v.airSite.cutters) c.g.addEventListener('dispose', () => freed++);
    game.buildings = [];
    game.fx.push({ kill: 'building', x: S.b.tileX + S.b.tileW / 2, y: S.b.tileY + S.b.tileH / 2 });
    assert.ok(D.AirSite.fall(S.v, D.AirWreck.fall));
    const r = D.FPRuins.stats().list[0];
    assert.ok(S.v.obj.getObjectByName('air-site'));
    assert.ok(r.top < 6, 'rubble is scaled to the work done');
    assert.equal(D.AirSite.count(), 0);
    D.AirWreck.leave();
    assert.equal(freed, n);

    const T = make('radar', 0.4, 5);
    step(T);
    let gone = 0; T.v.airSite.cutters[0].g.addEventListener('dispose', () => gone++);
    assert.equal(D.AirSite.fall(T.v, () => false), false);
    assert.equal(gone, 1);
    assert.deepEqual(look(T.v.obj), T.was);
  });
});
