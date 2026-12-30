'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'ruins', 'airroofs', 'airwreck']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const TYPES = ['constructionYard', 'windtrap', 'refinery', 'silo', 'barracks', 'lightFactory', 'heavyFactory', 'radar'];
let THREE, scene, game, id = 100;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});
afterEach(() => { D.AirWreck.leave(); D.AirRoofs.leave(); });

function takeoff() {
  game = { fx: [], buildings: [] };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 30, 60);
  D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
}
function view(type, tx = 0, ty = 0) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id: id++, type, owner: 'player', tileX: tx, tileY: ty, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
  game.buildings.push(b);
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  obj.position.set((tx + tileW / 2) * 10, 0, (ty + tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true };
  for (let i = 0; i < 100 && v.airRoof === undefined; i++) {
    step(b, v);
    if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  return { b, v, mesh: obj.getObjectByName('body').children.find((o) => o.worn) };
}
function step(b, v, n = 1) { for (let i = 0; i < n; i++) { D.FPScars.sync(game, b, v, 0.05); D.AirRoofs.sync(THREE, b, v, game); D.AirWreck.sync(THREE, b, v); } }
const holes = (W) => { let n = 0; for (let i = 0; i < W.s.y; i++) if ((W.scar[i * 2 + 1].w % 1) * 4 > 2.9) n++; return n; };
function kill(b, v) {
  game.buildings = game.buildings.filter((q) => q !== b);
  game.fx.push({ kill: 'building', x: b.tileX + b.tileW / 2, y: b.tileY + b.tileH / 2 });
  return D.AirWreck.fall(v);
}

describe('damaged and destroyed buildings seen from the ornithopter', () => {
  it('blows openings into the roof of every common building as damage grows, and clears them on repair', () => {
    takeoff();
    for (const type of TYPES) {
      const { b, v, mesh } = view(type);
      assert.equal(mesh.worn.s.x, 0); assert.equal(mesh.worn.s.y, 0);
      b.hp = 70; step(b, v, 6);
      const some = holes(mesh.worn);
      assert.ok(some >= 1, `${type} opens at 70%`);
      b.hp = 15; step(b, v, 6);
      assert.ok(holes(mesh.worn) >= Math.min(2, v.airWreck.holes.length) && holes(mesh.worn) >= some, type);
      assert.equal(holes(v.worn.W), 0, 'shared scars untouched');
      b.hp = 100; step(b, v, 2);
      assert.equal(mesh.worn.s.x, 0); assert.equal(mesh.worn.s.y, 0);
      for (const e of v.airRoof.list) assert.equal(e.o.geometry, e.g1);
    }
  });

  it('keeps the per-draw binding and hands the shared scars to other views and on landing', () => {
    takeoff();
    const { b, v, mesh } = view('heavyFactory');
    const bind = mesh.onBeforeRender;
    b.hp = 20; step(b, v, 6);
    const own = mesh.worn;
    assert.notEqual(own, v.worn.W); assert.equal(mesh.onBeforeRender, bind);
    const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
    mesh.material.onBeforeCompile(sh);
    assert.ok(sh.uniforms.wState && sh.uniforms.aSun && sh.fragmentShader.includes('aUnder('));
    new THREE.Scene().add(v.obj);
    assert.equal(mesh.worn, v.worn.W);
    for (const e of v.airRoof.list) assert.equal(e.o.geometry, e.g0);
    scene.add(v.obj);
    assert.equal(mesh.worn, own);
    const list = v.airRoof.list;
    D.AirWreck.leave(); D.AirRoofs.leave();
    assert.equal(mesh.worn, v.worn.W);
    for (const e of list) assert.equal(e.o.geometry, e.g0);
  });

  it('brings destroyed buildings down in pieces, within the ruin limits, and clears on rebuild and landing', () => {
    takeoff();
    const a = view('constructionYard');
    assert.equal(D.AirWreck.fall(a.v), false, 'only a destroyed building falls');
    assert.ok(kill(a.b, a.v));
    const r = D.FPRuins.stats().list[0];
    assert.ok(r.parts.length >= 4);
    assert.ok(scene.getObjectByName('air-ruins'));
    for (let i = 0; i < 80; i++) D.AirWreck.update(0.05);
    assert.equal(r.obj, null);
    game.buildings.push({ id: 9999, type: 'constructionYard', tileX: 0, tileY: 0, tileW: 2, tileH: 2 });
    for (let i = 0; i < 30; i++) D.AirWreck.update(0.05);
    assert.equal(D.FPRuins.stats().count, 0);
    for (let i = 0; i < D.FPRuins.KEEP + 2; i++) { const q = view('silo', (i % 4) * 3, 3 + Math.floor(i / 4) * 3); assert.ok(kill(q.b, q.v)); for (let k = 0; k < 12; k++) D.AirWreck.update(0.05); }
    for (let i = 0; i < 80; i++) D.AirWreck.update(0.05);
    assert.equal(D.FPRuins.stats().count, D.FPRuins.KEEP);
    D.AirWreck.leave();
    assert.equal(D.FPRuins.stats().count, 0);
    assert.equal(scene.getObjectByName('air-ruins'), undefined);
  });
});
