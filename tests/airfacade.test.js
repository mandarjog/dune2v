'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'airroofs', 'airfacade']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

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

function make(type, id, owner = 'player') {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id, type, owner, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
  const obj = D.FPModels.building(type, owner, tileW, tileH);
  scene.add(obj);
  return { b, v: { obj, id, info: obj.userData, shadow: true, L: D.FPModels.layout(obj) } };
}
function view(type, id) {
  const { b, v } = make(type, id);
  D.FPScars.sync(game, b, v, 0.05);
  for (let i = 0; i < 200 && v.airRoof === undefined; i++) {
    D.AirRoofs.sync(THREE, b, v, game);
    if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  return { b, v };
}
/** Points spread over every triangle the walls gained. */
function points(v) {
  const out = [];
  let tris = 0;
  for (const e of v.airRoof.list) {
    const n = e.g1.userData.facade;
    if (!n) continue;
    tris += n;
    const a = e.g1.attributes.position.array;
    for (let i = a.length - n * 9; i < a.length; i += 9) {
      for (const [s, t] of [[0, 0], [1, 0], [0, 1], [1 / 3, 1 / 3], [0.5, 0], [0, 0.5], [0.5, 0.5]]) {
        out.push([0, 1, 2].map((k) => a[i + k] + (a[i + 3 + k] - a[i + k]) * s + (a[i + 6 + k] - a[i + k]) * t));
      }
    }
  }
  return { out, tris };
}
const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};

describe('building walls seen from the ornithopter', () => {
  it('gives the walls of every common building depth inside the footprint', () => {
    for (const type of TYPES) for (let id = 1; id <= 2; id++) {
      const { v } = view(type, id);
      const { out, tris } = points(v);
      assert.ok(tris > 500 && tris < 5000, `${type} gains ${tris} triangles`);
      let low = 0;
      for (const [x, y, z] of out) {
        assert.ok(Number.isFinite(x + y + z), type);
        assert.ok(Math.abs(x) <= v.L.w / 2 && Math.abs(z) <= v.L.d / 2, `${type} fitting outside at ${x},${z}`);
        assert.ok(y > 0.5, `${type} fitting under the slab at ${y}`);
        if (y < 3) low++;
      }
      assert.ok(low > 100, `${type} has fittings on its lower walls`);
      for (const e of v.airRoof.list) for (const k in e.g1.attributes) assert.equal(e.g1.attributes[k].count, e.g1.attributes.position.count, `${type} ${k}`);
    }
  });

  it('leaves painted numbers and doorways clear', () => {
    for (const type of TYPES) for (let id = 1; id <= 2; id++) {
      const { b, v } = view(type, id);
      const { out } = points(v);
      for (const s of D.FPModels.numbers(type, 'player', b.tileW, b.tileH)) {
        const e = s.m.elements, l = Math.hypot(e[8], e[10]), nx = e[8] / l, nz = e[10] / l;
        const hit = out.find(([x, y, z]) => {
          const dx = x - e[12], dz = z - e[14], o = dx * nx + dz * nz, u = dx * -nz + dz * nx;
          return o > -0.2 && o < 2 && Math.abs(u) < s.w / 2 && Math.abs(y - e[13]) < s.h / 2;
        });
        assert.ok(!hit, `${type} covers its number at ${hit}`);
      }
      for (const B of v.L.blocks) B.faces.forEach((F, f) => F && F.bays.forEach((q) => {
        if (!q.door) return;
        const sg = f & 1 ? -1 : 1;
        const hit = out.find(([x, y, z]) => {
          const u = (f < 2 ? x - B.x : z - B.z) - q.u, o = f < 2 ? (z - B.z) * sg - B.bd / 2 : (x - B.x) * sg - B.bw / 2;
          return o > -0.1 && o < 2.5 && Math.abs(u) < q.door.dw / 2 && y < 0.8 + q.door.dh;
        });
        assert.ok(!hit, `${type} blocks a door at ${hit}`);
      }));
      const G = v.L.gate;
      if (G) assert.ok(!out.some(([x, y, z]) => Math.abs(x) < G.hw - 0.1 && y < 0.8 + G.h - 0.3 && z > G.z - 0.1), `${type} blocks its gate`);
    }
  });

  it('bakes elevations into the roof atlas and keeps inputs in range', () => {
    assert.ok(D.AirFacade.stats.mapped >= TYPES.length);
    const { v } = view('refinery', 3);
    let tagged = 0;
    for (const e of v.airRoof.list) {
      const A = e.g1.attributes.aFace;
      if (!A) continue;
      for (let i = 0; i < A.array.length; i++) assert.ok(A.array[i] >= 0 && A.array[i] <= 1);
      for (let i = 3; i < A.array.length; i += 4) if (A.array[i] === 1) tagged++;
    }
    assert.ok(tagged > 1000);
  });

  it('adds no shader, sampler or mesh and keeps damage', () => {
    const { v } = view('heavyFactory', 4);
    let meshes = 0; v.obj.traverse((o) => { if (o.isMesh) meshes++; });
    const plain = make('heavyFactory', 40).v.obj;
    let meshes0 = 0; plain.traverse((o) => { if (o.isMesh) meshes0++; });
    assert.equal(meshes, meshes0);
    let patched = 0;
    for (const e of v.airRoof.list) {
      if (e.m0 === e.m1 || !e.m1.userData.bldg) continue;
      assert.equal(e.m1.onBeforeRender, e.m0.onBeforeRender);
      const sh = compile(e.m1);
      assert.ok(sh.uniforms.wState);
      assert.ok(!compile(e.m0).fragmentShader.includes('vFace'), 'shared material untouched');
      if (!sh.uniforms.uFace) continue;
      patched++;
      assert.ok(sh.vertexShader.includes('vFace = clamp(aFace, 0.0, 1.0)'));
      assert.ok(sh.fragmentShader.includes('bAO *= 1.0 - fOcc'));
      assert.ok(sh.fragmentShader.includes('float fK'));
      assert.ok(!/sampler2D tFace/.test(sh.fragmentShader));
    }
    assert.ok(patched >= 3);
  });

  it('prepares walls out of sight a slice at a time without drawing on the game\'s random numbers', () => {
    const { b, v } = make('radar', 41, 'enemy');
    const g = { fx: [], buildings: [b] }, views = new Map([[41, v]]), n = D.AirRoofs.stats.built, s0 = D.AirFacade.stats.slices;
    const r = Math.random; let drawn = 0;
    Math.random = () => { drawn++; return r(); };
    let calls = 0;
    try {
      while (!D.AirFacade.prepare(v.L, (41 * 5 + 1) % 2, 0) && calls < 2000) calls++;
    } finally { Math.random = r; }
    assert.ok(calls > 2 && calls < 2000, `${calls} slices`);
    assert.equal(drawn, 0);
    assert.ok(D.AirFacade.stats.slices > s0);
    for (let i = 0; i < 500 && D.AirRoofs.stats.built === n; i++) D.AirRoofs.tend(THREE, g, views);
    assert.equal(D.AirRoofs.stats.built, n + 1);
  });

  it('hands the shared model back to other views and on landing', () => {
    const { v } = view('constructionYard', 5);
    const e = v.airRoof.list.find((q) => q.g1.userData.facade);
    assert.equal(e.o.geometry, e.g1);
    const views = new Map([[5, v]]), g = e.g1;
    D.AirFacade.toggle(views, false);
    assert.equal(e.o.geometry.drawRange.count, g.attributes.position.count - g.userData.facade * 3);
    D.AirFacade.toggle(views, true);
    assert.equal(e.o.geometry, g);
    new THREE.Scene().add(v.obj);
    assert.equal(e.o.geometry, e.g0); assert.equal(e.o.material, e.m0);
    scene.add(v.obj);
    D.AirRoofs.leave();
    assert.equal(e.o.geometry, e.g0); assert.equal(e.o.material, e.m0);
  });
});
