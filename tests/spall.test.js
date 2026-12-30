'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'spall', 'models', 'ruins', 'airroofs']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, scene;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});
afterEach(() => D.FPRuins.clear());

let nextId = 1;
function view(game, type, health) {
  const { tileW, tileH, hp } = D.DATA.buildings[type];
  const b = { id: nextId++, type, owner: 'player', tileW, tileH, hp: hp * health, hpMax: hp, buildProgress: 1 };
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true };
  sync(game, b, v);
  return { b, v };
}
function sync(game, b, v) {
  for (let i = 0; i < 8; i++) D.FPScars.sync(game, b, v, 0.05);
  for (let i = 0; i < 50; i++) {
    D.FPSpall.sync(THREE, b, v, 20);
    if (!v.spall.S || v.spall.key === v.worn.rev + ':' + Math.min(4, Math.floor(v.worn.W.s.x * 5))) return;
    const t = performance.now(); while (performance.now() - t < 13);
  }
  assert.fail('debris never laid');
}
const verts = (v) => v.rubble.children.reduce((n, m) => n + m.geometry.attributes.position.count, 0);

describe('battle damage seen from the ground', () => {
  it('replaces the damage only in the ground view branch of the building shaders', () => {
    const { v } = view({}, 'constructionYard', 1);
    let seen = 0;
    for (const o of v.obj.getObjectByName('body').children) {
      const m = o.material;
      if (!m.userData.worn) continue;
      const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
      m.onBeforeCompile(sh);
      const shared = D.AirRoofs.ungate(sh.fragmentShader);
      assert.ok(!/dSun|dShape|dCell/.test(shared), 'other views keep their shader');
      assert.ok(!shared.includes(D.FPSpall.TRIM) && !shared.includes(D.FPSpall.GLASS));
      if (m.userData.bldg) {
        seen++;
        assert.ok(sh.fragmentShader.includes('dSun'));
        assert.ok(shared.includes(D.FPScars.DAMAGE(m.userData.kind)), 'the shared damage is untouched');
        const src = D.FPSpall.DAMAGE(m.userData.kind);
        assert.equal(src.split('{').length, src.split('}').length, 'balanced braces');
      }
    }
    assert.ok(seen >= 2);
  });

  it('piles up debris as health falls and clears it on repair', () => {
    const game = {}, { b, v } = view(game, 'constructionYard', 1);
    assert.equal(verts(v), 0);
    b.hp = b.hpMax * 0.8; sync(game, b, v);
    const light = verts(v);
    b.hp = b.hpMax * 0.2; sync(game, b, v);
    assert.ok(light > 0 && verts(v) > light, `${light} then ${verts(v)}`);
    assert.equal(v.obj.children.filter((c) => c.name === 'rubble').length, 0, 'the shared rubble is not laid as well');
    b.hp = b.hpMax; sync(game, b, v);
    assert.equal(verts(v), 0);
  });

  it('keeps debris low and inside the footprint of every building', () => {
    const game = {};
    for (const type of Object.keys(D.DATA.buildings)) {
      if (type === 'concrete') continue;
      const { b, v } = view(game, type, 0.2);
      if (!v.rubble || !v.rubble.spall) continue;
      for (const m of v.rubble.children) {
        assert.ok(m.material.userData.bldg, 'wears a material already compiled');
        const p = m.geometry.attributes.position.array;
        for (let i = 0; i < p.length; i += 3) {
          assert.ok(Number.isFinite(p[i] + p[i + 1] + p[i + 2]));
          assert.ok(Math.abs(p[i]) < b.tileW * 5 + 0.6 && Math.abs(p[i + 2]) < b.tileH * 5 + 0.6, `${type} debris at ${p[i]}, ${p[i + 2]}`);
        }
      }
      for (const at of v.spall.rest.values()) if (at) assert.ok(at.floor < 2.2, `${type} debris rests on a ledge at ${at.floor}`);
      scene.remove(v.obj);
    }
  });

  it('hides from other views and goes with the building when it falls', () => {
    const game = { fx: [], buildings: [] }, { b, v } = view(game, 'heavyFactory', 0.3);
    const other = new THREE.Group();
    other.add(v.obj);
    assert.equal(v.rubble.visible, false);
    scene.add(v.obj);
    assert.equal(v.rubble.visible, true);
    v.obj.position.set(b.tileW * 5, 0, b.tileH * 5);
    game.fx.push({ kill: 'building', x: b.tileW / 2, y: b.tileH / 2 });
    assert.ok(D.FPRuins.fall(THREE, game, v, { heightAt: () => 0.3 }, null, { x: 10, y: 3, z: 40 }));
    for (let t = 0; t < 5; t += 0.05) D.FPRuins.update(0.05);
    assert.equal(v.rubble.children.length, 0);
    assert.equal(v.rubble.parent, null);
  });
});
