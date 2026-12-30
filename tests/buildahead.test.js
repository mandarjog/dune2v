'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');

const D = globalThis.Dune2;
let THREE;
const file = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');

/** A fresh copy of these modules, with empty caches. */
function load(...names) {
  for (const f of names) { delete require.cache[require.resolve(file(f))]; require(file(f)); }
}

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} };
  load('armor', 'numbers', 'ww1', 'scars', 'models');
  D.FPModels.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
});

function print(...roots) {
  const h = crypto.createHash('sha1');
  const bytes = (a) => h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  for (const root of roots) root.traverse((o) => {
    h.update(JSON.stringify([o.type, o.name, o.visible, o.position.toArray(), o.rotation.toArray(), o.castShadow, !!o.worn]));
    if (!o.isMesh) return;
    for (const k in o.geometry.attributes) (h.update(k), bytes(o.geometry.attributes[k].array));
    if (o.geometry.index) bytes(o.geometry.index.array);
  });
  return h.digest('hex');
}
const ground = (x, z) => 0.3 + Math.sin(x * 0.2) * 0.2 + z * 0.001;

describe('wrecks worked out ahead', () => {
  const hull = () => { const o = D.FPModels.unit('combatTank', 'player'); o.position.set(50, 0.2, 60); return o; };
  const wreck = (prep) => {
    load('hulk');
    const o = hull();
    assert.equal(D.FPHulk.ready(o, 9), false);
    const steps = prep(o);
    const r = D.FPHulk.make(THREE, o, ground, 9);
    assert.equal(D.FPHulk.ready(hull(), 9), true);
    return { steps, sum: print(o) + JSON.stringify(r) };
  };

  it('match wrecks worked out at once, whether finished early or not', () => {
    const now = wreck(() => 0);
    const later = wreck((o) => { let n = 0; while (!D.FPHulk.prepare(THREE, o, 9, 0)) n++; return n; });
    assert.ok(later.steps > 5);
    assert.equal(later.sum, now.sum);
    assert.equal(wreck((o) => { for (let i = 0; i < 4; i++) D.FPHulk.prepare(THREE, o, 9, 0); }).sum, now.sum);
  });

  it('leaves alone what cannot be wrecked', () => {
    load('hulk');
    assert.equal(D.FPHulk.prepare(THREE, new THREE.Group(), 3, 1), true);
    assert.equal(D.FPHulk.ready(hull(), undefined), true);
  });
});

describe('ruins worked out ahead', () => {
  afterEach(() => D.FPRuins.clear());
  const terrain = { heightAt: ground };
  function site(type, id, far) {
    const { tileW, tileH } = D.DATA.buildings[type];
    const scene = new THREE.Scene(), game = { fx: [], buildings: [] };
    const b = { id, type, owner: 'player', tileW, tileH, tileX: 10, tileY: 10, hp: 30, hpMax: 100, buildProgress: 1 };
    const obj = D.FPModels.building(type, 'player', tileW, tileH);
    obj.position.set((10 + tileW / 2) * 10, 0, (10 + tileH / 2) * 10);
    scene.add(obj);
    const v = { obj, id, info: obj.userData, shadow: true };
    D.FPScars.sync(game, b, v, 0.05);
    const cam = { x: obj.position.x - 20, y: 3, z: obj.position.z + far };
    const kill = (spread) => {
      game.fx = [{ kill: 'building', x: 10 + tileW / 2, y: 10 + tileH / 2 }];
      assert.ok(D.FPRuins.fall(THREE, game, v, terrain, null, cam, spread));
      return D.FPRuins.stats().list[0];
    };
    return { v, cam, kill };
  }
  function ruin(type, far, prep, spread, dt = 1 / 60) {
    load('ruins');
    const S = site(type, 7, far);
    const steps = prep ? prep(S) : 0;
    const r = S.kill(spread);
    const first = print(r.obj);
    while (r.age < 0.3) {
      D.FPRuins.update(dt);
      if (r.grp.visible) assert.ok(r.grp.children.length > 0, 'whole before it shows');
    }
    assert.ok(r.grp.visible);
    assert.equal(D.FPRuins.busy(), false);
    const sum = first + print(r.grp) + JSON.stringify([r.fires, r.tall, r.depth, r.W.s.x, r.W.s.y, r.W.scar.map((q) => q.toArray())]);
    D.FPRuins.clear();
    return { steps, sum };
  }
  const all = (S) => { let n = 0; while (!D.FPRuins.prepare(THREE, S.v, S.cam, 0)) n++; return n; };
  const some = (S) => { for (let i = 0; i < 5; i++) D.FPRuins.prepare(THREE, S.v, S.cam, 0); return 5; };

  it('match ruins worked out at once, whether finished early or not', () => {
    for (const [type, far] of [['refinery', 30], ['windtrap', 200]]) {
      const now = ruin(type, far, null, false).sum;
      const later = ruin(type, far, all, true);
      assert.ok(later.steps > 5);
      assert.equal(later.sum, now);
      assert.equal(ruin(type, far, some, true).sum, now);
      assert.equal(ruin(type, far, null, true, 0.1).sum, now);
    }
  });

  it('lays the heap out after the fall begins', () => {
    load('ruins');
    const r = site('barracks', 3, 30).kill(true);
    assert.equal(r.grp.children.length, 0);
    assert.equal(r.grp.visible, false);
    assert.ok(D.FPRuins.busy());
    D.FPRuins.update(1 / 60);
    assert.equal(r.grp.children.length, 0);
    D.FPRuins.clear();
    assert.equal(D.FPRuins.busy(), false);
  });

  it('starts over when the building has changed since', () => {
    const hide = (S) => { const c = S.v.obj.children.find((o) => o.name === 'body').children; c[c.length - 1].visible = false; };
    const now = ruin('heavyFactory', 30, hide, false).sum;
    assert.equal(ruin('heavyFactory', 30, (S) => { all(S); hide(S); }, true).sum, now);
  });
});

describe('building fittings worked out ahead', () => {
  function dress(type, prep) {
    load('numbers', 'works', 'dress');
    D.FPNumbers.init(THREE);
    const { tileW, tileH } = D.DATA.buildings[type];
    const b = { id: 4, type, owner: 'player', tileW, tileH, hp: 100, hpMax: 100, buildProgress: 0.5 };
    const steps = prep ? prep(b) : 0;
    b.buildProgress = 1;
    const scene = new THREE.Scene(), obj = D.FPModels.building(type, 'player', tileW, tileH);
    scene.add(obj);
    const v = { obj, id: b.id, info: obj.userData, shadow: true }, game = { fx: [], buildings: [b] };
    D.FPScars.sync(game, b, v, 0.05);
    D.FPDress.sync(THREE, b, v, 20, game);
    assert.ok(v.dress);
    return { steps, sum: print(obj) + JSON.stringify(D.FPModels.numbers(type, 'player', tileW, tileH).map((s) => [s.side, s.w, s.h, s.m.elements])) };
  }

  it('match fittings worked out at once', () => {
    for (const type of ['silo', 'gunTurret']) {
      const now = dress(type).sum;
      const later = dress(type, (b) => { let n = 0; while (!D.FPDress.prepare(THREE, b, 50, 0)) n++; return n; });
      assert.ok(later.steps > 5);
      assert.equal(later.sum, now);
      const cut = dress(type, (b) => { for (let i = 0; i < later.steps - 1; i++) D.FPDress.prepare(THREE, b, 50, 0); });
      assert.equal(cut.sum, now);
    }
  });
});
