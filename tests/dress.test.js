'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'dress', 'ruins']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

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
  const v = { obj, id, info: obj.userData, shadow: true };
  v.L = D.FPModels.layout(obj);
  v.marks = D.FPModels.numbers(type, 'player', tileW, tileH);
  D.FPScars.sync(game, b, v, 0.05);
  for (let i = 0; i < 200 && v.dress === undefined && progress >= 1; i++) {
    D.FPDress.sync(THREE, b, v, 20, game);
    if (v.dress === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  if (progress < 1) D.FPDress.sync(THREE, b, v, 20, game);
  return { b, v };
}
/** Points the dressing added. */
function added(v) {
  const out = [];
  const take = (g, from) => { const a = g.attributes.position.array; for (let i = from * 3; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]]); };
  for (const [, src, g] of v.dress.swap) take(g, src.attributes.position.count - (src.userData.crude || []).reduce((n, c) => n + c[1], 0));
  for (const o of v.dress.extra) take(o.geometry, 0);
  return out;
}
const all = [];

describe('ground-view building dressing', () => {
  it('dresses every common building inside its footprint', () => {
    for (const type of TYPES) for (let id = 1; id <= 3; id++) {
      const { v } = view(type, id);
      assert.ok(v.dress, type);
      const pts = added(v);
      assert.ok(pts.length > 3000, type + ' gains fittings');
      for (const p of pts) {
        assert.ok(p.every(Number.isFinite), type);
        assert.ok(Math.abs(p[0]) <= v.L.w / 2 && Math.abs(p[2]) <= v.L.d / 2, `${type} fitting outside at ${p}`);
      }
      all.push({ type, v, pts });
    }
  });

  it('varies from one building to the next', () => {
    for (const type of ['constructionYard', 'heavyFactory', 'silo']) {
      const [a, b] = all.filter((q) => q.type === type);
      const sum = (q) => q.pts.reduce((n, p) => n + p[0] + p[1] * 3 + p[2] * 7, 0);
      assert.notEqual(sum(a), sum(b), type);
    }
  });

  it('keeps numbers, doorways and factory gates clear', () => {
    for (const { type, v, pts } of all) {
      for (const s of v.marks) {
        const e = s.m.elements;
        for (const p of pts) {
          const r = [p[0] - e[12], p[1] - e[13], p[2] - e[14]], d = (i) => r[0] * e[i] + r[1] * e[i + 1] + r[2] * e[i + 2];
          assert.ok(!(Math.abs(d(0)) < s.w / 2 && Math.abs(d(4)) < s.h / 2 && d(8) > -0.1 && d(8) < 2), `${type} covers its number`);
        }
      }
      for (const B of v.L.blocks) for (const F of B.faces) if (F) for (const bay of F.bays) if (bay.door) {
        const sg = F.f & 1 ? -1 : 1;
        for (const p of pts) {
          const u = F.f < 2 ? p[0] - B.x : p[2] - B.z, o = F.f < 2 ? (p[2] - B.z) * sg - B.bd / 2 : (p[0] - B.x) * sg - B.bw / 2;
          assert.ok(!(Math.abs(u - bay.u) < bay.door.dw / 2 && o > 0 && o < 3 && p[1] < 0.8 + bay.door.dh), `${type} blocks a door`);
        }
      }
      const G = v.L.gate;
      if (G) for (const p of pts) assert.ok(!(Math.abs(p[0]) < G.hw - 0.1 && p[2] > G.z + 0.6 && p[1] < 0.8 + G.h - 0.3), `${type} blocks its gate`);
    }
  });

  it('leaves the shared model to other views and to buildings going up', () => {
    const { v } = view('constructionYard', 9);
    const [o, src, own] = v.dress.swap[0];
    assert.equal(o.geometry, own);
    assert.equal(D.FPModels.building('constructionYard', 'player', 2, 2).getObjectByName('body').children[0].geometry, src);
    new THREE.Scene().add(v.obj);
    assert.equal(o.geometry, src);
    assert.ok(v.dress.old.visible && !v.dress.jib.visible);
    scene.add(v.obj);
    assert.equal(o.geometry, own);
    assert.equal(view('refinery', 10, 0.5).v.dress, undefined);
  });

  it('falls with its building', () => {
    for (const [i, type] of ['constructionYard', 'heavyFactory', 'barracks'].entries()) {
      const { v } = view(type, 20 + i);
      v.obj.position.set(100 * i, 0, 0);
      game.fx.push({ kill: 'building', x: 10 * i, y: 0 });
      assert.ok(D.FPRuins.fall(THREE, game, v, { heightAt: () => 0.3 }, null, { x: 100 * i, z: 30 }));
      for (let t = 0; t < 3; t += 0.1) D.FPRuins.update(0.1);
    }
    D.FPRuins.clear();
  });
});
