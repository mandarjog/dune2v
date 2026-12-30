'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'airroofs']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const TYPES = ['constructionYard', 'windtrap', 'refinery', 'silo', 'barracks', 'lightFactory', 'heavyFactory', 'radar'];
let THREE, scene;
const game = { fx: [], buildings: [] };

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});

function view(type, id, progress = 1) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id, type, owner: 'player', tileW, tileH, hp: 100, hpMax: 100, buildProgress: progress };
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  scene.add(obj);
  const v = { obj, id, info: obj.userData, shadow: true, L: D.FPModels.layout(obj) };
  D.FPScars.sync(game, b, v, 0.05);
  for (let i = 0; i < 100 && v.airRoof === undefined && progress >= 1; i++) {
    D.AirRoofs.sync(THREE, b, v, game);
    if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  if (progress < 1) D.AirRoofs.sync(THREE, b, v, game);
  return { b, v };
}
const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};

describe('buildings seen from the ornithopter', () => {
  it('furnishes the roofs of every common building off the ground and inside the footprint', () => {
    for (const type of TYPES) for (let id = 1; id <= 2; id++) {
      const { v } = view(type, id);
      assert.ok(v.airRoof, type);
      let n = 0;
      for (const e of v.airRoof.list) {
        if (e.o.parent.name !== 'body' || !e.g1.userData.added) continue;
        const a = e.g1.attributes.position.array, c = a.length / 3;
        for (const k in e.g1.attributes) assert.equal(e.g1.attributes[k].count, c, `${type} ${k}`);
        for (let i = c - e.g1.userData.added * 3; i < c; i++) {
          const [x, y, z] = [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
          assert.ok(Number.isFinite(x + y + z), type);
          assert.ok(y > (type === 'constructionYard' ? 1.9 : 3), `${type} fitting low at ${y}`);
          assert.ok(Math.abs(x) <= v.L.w / 2 && Math.abs(z) <= v.L.d / 2, `${type} fitting outside at ${x},${z}`);
          n++;
        }
      }
      assert.ok(n > 600, `${type} gains rooftop fittings (${n})`);
    }
  });

  it('keeps each building drawing its own damage', () => {
    const { v } = view('refinery', 5);
    for (const e of v.airRoof.list) {
      if (e.m0 === e.m1) continue;
      assert.equal(e.m1.onBeforeRender, e.m0.onBeforeRender);
      assert.ok(e.m1.userData.worn);
      const sh = compile(e.m1);
      assert.ok(sh.uniforms.wState && sh.fragmentShader.includes('wState.x'));
      assert.ok(!sh.fragmentShader.includes('NUM_DIR_LIGHT_SHADOWS == 2'));
      if (e.m1.userData.bldg) assert.ok(sh.uniforms.tRoof && sh.fragmentShader.includes('rOcc = clamp'));
    }
  });

  it('opens the mouths of windtraps', () => {
    const { v } = view('windtrap', 6);
    const e = v.airRoof.list.find((q) => q.g0.attributes.aux && q.o.parent.name === 'body');
    const caps = (g) => { const P = g.attributes.position.array, N = g.attributes.normal.array; let n = 0; for (let i = 0; i < P.length; i += 9) if (N[i + 1] > 0.9 && Math.abs(P[i + 1] - 10.8) < 0.01 && Math.abs(Math.abs(P[i]) - 4) < 0.01) n++; return n; };
    assert.ok(caps(e.g0) > 0);
    assert.equal(caps(e.g1), 0);
  });

  it('prepares buildings out of sight without touching them', () => {
    const { tileW, tileH } = D.DATA.buildings.radar;
    const b = { id: 40, type: 'radar', owner: 'enemy', tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
    const obj = D.FPModels.building('radar', 'enemy', tileW, tileH), v = { obj };
    scene.add(obj);
    const g = { fx: [], buildings: [b] }, n = D.AirRoofs.stats.built;
    D.AirRoofs.tend(THREE, g, new Map([[40, v]]));
    assert.equal(D.AirRoofs.stats.built, n + 1);
    assert.ok(!v.worn && v.airRoof === undefined);
    D.FPScars.sync(g, b, v, 0.05);
    D.AirRoofs.sync(THREE, b, v, g);
    assert.ok(v.airRoof.on);
  });

  it('hands the shared model back to other views and on landing', () => {
    const { v } = view('constructionYard', 7);
    const e = v.airRoof.list.find((q) => q.g0 !== q.g1 && q.m0 !== q.m1);
    assert.equal(e.o.geometry, e.g1);
    assert.ok(compile(e.m0).fragmentShader.includes('NUM_DIR_LIGHT_SHADOWS == 2'));
    new THREE.Scene().add(v.obj);
    assert.equal(e.o.geometry, e.g0); assert.equal(e.o.material, e.m0);
    scene.add(v.obj);
    assert.equal(e.o.material, e.m1);
    assert.equal(view('refinery', 8, 0.5).v.airRoof, undefined);
    D.AirRoofs.leave();
    assert.equal(e.o.geometry, e.g0); assert.equal(e.o.material, e.m0);
  });
});
