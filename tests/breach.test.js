'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'breach']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, scene;
const eye = { x: 0, y: 4, z: -45 };

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});

let nextId = 1;
function view(type, health) {
  const { tileW, tileH, hp } = D.DATA.buildings[type];
  const game = {};
  const b = { id: nextId++, type, owner: 'player', tileW, tileH, hp: hp * health, hpMax: hp, buildProgress: 1 };
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData };
  const sync = () => { for (let i = 0; i < 8; i++) D.FPScars.sync(game, b, v, 0.05); };
  sync();
  return { b, v, sync };
}

function system() {
  const host = { puffs: [], gun: [], flames: [], wind: { x: 0, z: 3 }, budget: () => 1, groundAt: () => 0,
    dust: () => ({ dust: [0.6, 0.5, 0.4], dust2: [0.5, 0.45, 0.4] }), material: new THREE.MeshStandardMaterial(),
    cloud(x, y, z, o) { const p = Object.assign({ vx: 0, vy: 0, vz: 0, age: 0 }, o, { x, y, z, lane: 2 }); host.puffs.push(p); return p; } };
  const B = D.FPBreach.create(THREE, scene, host);
  const run = (v, secs, each) => {
    for (let i = 0; i < Math.round(secs * 30); i++) {
      if (v) B.feed(v);
      host.flames.length = 0;
      for (const p of host.puffs) p.age += 1 / 30;
      B.update(1 / 30, eye);
      if (each) each(host.flames);
    }
  };
  return { B, host, run };
}

const finite = (o) => ['x', 'y', 'z'].every((k) => Number.isFinite(o[k]));

describe('hits and fire on buildings in the tank view', () => {
  it('answers differently on concrete and steel', () => {
    const p = { x: 500, y: 5, z: 500 }, n = { x: 0, y: 0, z: -1 };
    const a = system(), b = system();
    a.B.hit(p, n, false, true, { x: 500, y: 4, z: 470 });
    b.B.hit(p, n, false, false, { x: 500, y: 4, z: 470 });
    const sparks = (s) => s.host.gun.filter((q) => q.kind === 0).length;
    assert.ok(sparks(b) > sparks(a) * 3, 'steel throws more sparks');
    assert.ok(a.B.chunks.length > b.B.chunks.length, 'concrete drops more rubble');
    assert.ok(a.host.puffs.some((q) => q.spray) && !b.host.puffs.some((q) => q.spray), 'only concrete sheds grit');
    const mean = (s) => s.host.puffs.reduce((t, q) => t + q.c1[0], 0) / s.host.puffs.length;
    assert.ok(mean(a) > mean(b) * 1.5, 'concrete dust is pale, steel smoke dark');
    for (const s of [a, b]) {
      assert.ok([...s.host.puffs, ...s.host.gun, ...s.B.chunks].every(finite));
      s.run(null, 8);
      assert.equal(s.B.chunks.length, 0);
      assert.equal(s.B.mesh.count, 0);
    }
  });

  it('draws no shared random numbers', () => {
    const s = system(), { v } = view('heavyFactory', 0.2), was = Math.random;
    let used = 0;
    Math.random = () => (used++, 0.5);
    try { s.run(v, 1); s.B.hit({ x: 0, y: 4, z: -9 }, { x: 0, y: 0, z: -1 }, true, false, eye); s.run(v, 1); } finally { Math.random = was; }
    assert.equal(used, 0);
  });

  it('burns steadily out of breaches on every building', () => {
    for (const type of Object.keys(D.DATA.buildings)) {
      if (type === 'concrete') continue;
      const s = system(), { v } = view(type, 0.2);
      s.run(v, 2);
      const F = s.B.fires.get(v);
      assert.ok(F && F.vents.length, type + ' burns');
      for (const V of F.vents) assert.ok(v.worn.scars.includes(V.src) && V.src.type > 0);
      const kept = F.vents.slice();
      let low = Infinity;
      s.run(v, 2, (fl) => { low = Math.min(low, s.B.lobes.length); for (const q of fl) assert.ok(finite(q) && q.key >= 0 && Number.isFinite(q.a + q.w + q.h + q.f)); });
      assert.ok(low > 0, type + ' fire never drops out');
      assert.deepEqual(F.vents, kept);
      assert.ok(s.host.puffs.length > 0 && s.host.puffs.every(finite));
    }
  });

  it('stays dark on a lightly damaged building', () => {
    const s = system(), { v } = view('refinery', 0.7);
    s.run(v, 1);
    assert.equal(s.B.fires.size, 0);
    assert.equal(s.host.puffs.length, 0);
  });

  it('dies down gradually when repaired', () => {
    const s = system(), { b, v, sync } = view('constructionYard', 0.2);
    s.run(v, 2);
    b.hp = b.hpMax; sync();
    s.run(v, 0.3);
    assert.ok(s.host.flames.length > 0, 'does not vanish in one frame');
    s.run(v, 4);
    assert.equal(s.B.fires.size, 0);
    assert.equal(s.host.flames.length, 0);
    const n = s.host.puffs.length;
    s.run(v, 1);
    assert.equal(s.host.puffs.length, n);
  });

  it('goes down with a collapsing building', () => {
    const s = system(), { b, v } = view('refinery', 0.2);
    s.run(v, 2);
    const F = s.B.fires.get(v), n = s.host.puffs.length, y = F.vents[0].y;
    b.hp = 0;
    s.run(null, 0.5);
    assert.ok(F.on > 0 && F.on < 1 && F.vents[0].y < y);
    s.run(null, 2.5);
    assert.equal(s.B.fires.size, 0);
    assert.equal(s.host.flames.length, 0);
    assert.equal(s.host.puffs.length, n);
  });

  it('leaves the older smoke to the inset', () => {
    const { v } = view('silo', 0.2), calls = [];
    D.FPScars.smoke(v, { breach: (w, p) => (calls.push(p ? 'inset' : 'feed'), true), burn: () => calls.push('old') }, 0.1);
    assert.deepEqual(calls, ['feed', 'inset']);
    calls.length = 0; v.worn.emit = 0;
    D.FPScars.smoke(v, { breach: () => false, burn: () => calls.push('old') }, 0.1);
    assert.deepEqual(calls, ['old']);
  });
});
