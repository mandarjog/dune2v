'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'scars', 'ww1', 'hulk', 'models', 'dress', 'works', 'machinery', 'ruins', 'spicedust', 'gather', 'unload']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, U = D.FPUnload, read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, scene;
const models = {};

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE); D.FPWW1.init(THREE); D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  scene = new THREE.Scene();
});

let ids = 10;
function world(id = 1) {
  const b = { id, type: 'refinery', owner: 'player', tileX: 10, tileY: 10, tileW: 3, tileH: 2, dockTileX: 11, dockTileY: 12, hp: 100, hpMax: 100, buildProgress: 1 };
  const game = { fx: [], buildings: [b], units: [], credits: { player: 0 }, spiceCap: { player: 5000 } };
  const obj = D.FPModels.building('refinery', 'player', 3, 2);
  obj.position.set(115, 0, 110);
  scene.add(obj);
  const v = { obj, id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  v.L = D.FPModels.layout(obj);
  v.marks = D.FPModels.numbers('refinery', 'player', 3, 2);
  D.FPScars.sync(game, b, v, 0.05);
  D.FPDress.ahead(THREE, b, 1e9);
  for (let i = 0; i < 200 && v.dress === undefined; i++) {
    D.FPDress.sync(THREE, b, v, 20, game);
    if (v.dress === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
  }
  const units = new Map(), buildings = new Map([[id, v]]), eye = { x: 140, y: 4, z: 140 };
  const W = { b, v, game, units, buildings, eye, R: v.dress.unload };
  W.harv = (nat, x, z, f, cargo = 700) => {
    if (!models[nat]) {
      const hid = D.Seats.houseId;
      D.Seats.houseId = () => ({ usa: 'atreides', ger: 'harkonnen', uk: 'ordos' })[nat];
      models[nat] = D.FPWW1.build('harvester', 'player', false);
      D.Seats.houseId = hid;
    }
    const o = models[nat].clone(true);
    scene.add(o);
    D.FPWW1.vary(o, 7);
    const u = { id: ids++, type: 'harvester', owner: 'player', hp: 100, x: 0, y: 0, cargo, cargoMax: 700, harvest: { state: 'moveToRefinery', refineryId: id, tileX: 30, tileY: 30 } };
    const w = { u, obj: o, info: o.userData, hull: f };
    game.units.push(u); units.set(u.id, w);
    W.put(u, x, z, f);
    return u;
  };
  W.put = (u, x, z, f) => {
    const w = units.get(u.id);
    u.x = 11.5 + x / 10; u.y = 11 + z / 10;
    w.obj.position.set(115 + x, 0, 110 + z);
    w.hull = f; w.obj.rotation.y = -f - Math.PI / 2;
    w.obj.updateMatrixWorld(true);
  };
  W.run = (sec, on = true, each) => {
    for (let i = 0; i < Math.round(sec * 30); i++) {
      for (const u of game.units) if (u.harvest.state === 'unload' && game.credits.player < game.spiceCap.player) {
        u.cargo = Math.max(0, u.cargo - 350 / 30);
        if (u.cargo <= 0.01) { u.cargo = 0; u.harvest.state = 'moveToSpice'; u.harvest.refineryId = null; }
      }
      D.FPGather.sync(THREE, game, units, 1 / 30, eye, on);
      U.sync(THREE, game, units, buildings, 1 / 30, eye, on);
      if (each) each();
    }
  };
  W.fill = (u) => units.get(u.id).gather.S.fill;
  W.head = () => [W.R.S.x + Math.cos(W.R.a.x) * W.R.r.x, W.R.h.x, W.R.S.z + Math.sin(W.R.a.x) * W.R.r.x];
  W.end = () => {
    U.clear(); game.units.length = 0;
    for (const w of units.values()) scene.remove(w.obj);
    units.clear(); buildings.clear(); game.buildings.length = 0;
    W.run(0.1); scene.remove(obj);
  };
  return W;
}

describe('refinery unloading arm', () => {
  it('loads right after the gathering gear and runs in the tank view alone', () => {
    assert.match(read('index.html'), /js\/fp\/gather\.js"><\/script>\s*<script src="js\/fp\/unload\.js">/);
    assert.ok(read('js/fp/view.js').includes('D.FPUnload.sync(THREE, game, units, buildings, dt, camera.position, !cmd && !st.flight)'));
    for (const f of ['foresee', 'tankahead']) assert.ok(read(`js/fp/${f}.js`).includes('D.FPUnload.prepare'));
  });

  it('belongs to the refinery, stays on its slab and leaves its numbers clear', () => {
    for (let id = 1; id <= 3; id++) {
      const W = world(id), R = W.R;
      assert.ok(R);
      assert.equal(R.root.name, 'mover');
      assert.ok(R.root.gear, 'takes the soot of the refinery');
      assert.ok(!W.v.parts.movers.includes(R.root), 'the roof fan keeps working alone');
      R.root.traverse((o) => { if (o.isMesh) assert.equal(o.material, W.v.L.mats.bsteel, 'no new shader'); });
      W.v.obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(R.parked);
      assert.ok(box.max.x - 115 < 15 && box.max.z - 110 < 10 && box.min.z - 110 > 7);
      for (const [, src, g] of W.v.dress.swap) {
        const a = g.attributes.position.array;
        for (let i = g.userData.kept * 3; i < a.length; i += 3) {
          assert.ok(Math.abs(a[i]) <= 15 && Math.abs(a[i + 2]) <= 10);
          for (const s of W.v.marks) {
            const e = s.m.elements, r = [a[i] - e[12], a[i + 1] - e[13], a[i + 2] - e[14]], d = (k) => r[0] * e[k] + r[1] * e[k + 1] + r[2] * e[k + 2];
            assert.ok(!(Math.abs(d(0)) < s.w / 2 && Math.abs(d(4)) < s.h / 2 && d(8) > -0.1 && d(8) < 2), 'covers a number');
          }
        }
        assert.ok(src);
      }
      new THREE.Scene().add(W.v.obj);
      assert.equal(R.root.visible, false, 'hidden from other views');
      scene.add(W.v.obj);
      assert.equal(R.root.visible, true);
      W.end();
    }
  });

  it('reaches the holds of every nation at every real stop', () => {
    const W = world();
    for (const nat of ['usa', 'ger', 'uk']) {
      const u = W.harv(nat, 0, 15, 0);
      W.run(0.1);
      const w = W.units.get(u.id), H = U.HOLDS[nat], P = w.gather.B.deadLo.attributes.position.array;
      for (const [x, z, sw] of H.spots) for (let i = 0; i < P.length; i += 3) {
        const dz = Math.max(0, Math.abs(P[i + 2] - z) - sw);
        if (Math.hypot(P[i] - x, dz) < 0.4) assert.ok(P[i + 1] < H.floor + 0.15, `${nat} spot ${x},${z} blocked at ${P[i]},${P[i + 1]},${P[i + 2]}`);
      }
      for (let k = 0; k <= 8; k++) for (const r of [0, 2.5, 5]) for (let f = 0; f < 6.28; f += 0.78) {
        const a = (k / 8) * Math.PI;
        W.put(u, Math.cos(a) * r, 15 + Math.sin(a) * r, f);
        const ok = H.spots.some(([x, z]) => { const p = new THREE.Vector3(x, 3, z).applyMatrix4(w.obj.matrixWorld); return U.reaches(W.R.S, p.x - 115, p.z - 110); });
        assert.ok(ok, `${nat} unreachable at ${a} ${r} ${f}`);
      }
      W.game.units.length = 0; W.units.clear();
    }
    W.end();
  });

  for (const nat of ['usa', 'ger', 'uk']) it(`draws the ${nat} heap into the refinery and stows`, () => {
    const W = world(), u = W.harv(nat, -3.4, 18.4, -0.78, 300);
    W.run(1.2);
    assert.equal(W.R.phase, 'meet');
    u.harvest.state = 'unload';
    const out = [], tint = () => ({ dust: [0.7, 0.3, 0.13], dust2: [0.7, 0.3, 0.13], grain: [0.7, 0.2, 0.08] });
    const S = D.FPSpiceDust.create({ wind: { x: 1, z: 2 }, budget: () => 1, out, tint, groundAt: () => 0, kindAt: () => 'rock', sun: { x: 0.68 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 } });
    let last = W.head(), step = null, worst = 0, jolt = 0, shown = 0, cards = 0, poured = 0, fed = 0;
    const each = () => {
      const h = W.head(), s = h.map((v, i) => v - last[i]);
      worst = Math.max(worst, Math.hypot(...s));
      if (step) jolt = Math.max(jolt, Math.hypot(s[0] - step[0], s[1] - step[1], s[2] - step[2]));
      last = h; step = s;
      poured = Math.max(poured, W.R.pour); fed = Math.max(fed, W.R.fed);
      if (W.R.fall.visible) assert.ok(Math.hypot(W.R.fall.position.x, W.R.fall.position.z) + 0.25 < U.G.hop, 'pours inside the hopper');
      shown = Math.max(shown, U.serving(u.id));
      out.length = 0;
      S.sync(W.game, W.units, 1 / 30, W.eye, null);
      S.update(1 / 30, W.eye);
      const mine = out.filter((c) => c.gather);
      cards = Math.max(cards, mine.length);
      for (const c of mine) assert.ok(c.y > 1.4 && Number.isFinite(c.x + c.y + c.z), 'spice stays off the ground');
      if (U.claims(u.id)) assert.equal(D.FPSpiceDust.phase(W.game, u), '');
    };
    W.run(0.2, true, each);
    assert.ok(W.fill(u) > 0.38, 'the heap waits for the arm');
    W.run(0.7, true, each);
    assert.equal(u.cargo, 0);
    assert.equal(shown, 1);
    assert.ok(W.fill(u) > 0 && W.fill(u) < 0.43);
    W.run(1.4, true, each);
    assert.equal(W.fill(u), 0);
    assert.ok(cards > 20 && cards <= 180, `${cards} cards`);
    W.run(4, true, each);
    assert.equal(W.R.phase, 'stow');
    assert.ok(W.R.merged && !W.R.work.visible && !U.busy());
    assert.ok(worst < 1.2 && jolt < 0.5, `no popping: ${worst} ${jolt}`);
    assert.equal(poured, 1); assert.equal(fed, 1);
    W.end();
  });

  it('serves two harvesters in turn', () => {
    const W = world(), a = W.harv('usa', -3, 18, -0.78, 250), b = W.harv('ger', 4, 17, -2.5, 400);
    W.run(1);
    a.harvest.state = 'unload';
    W.run(0.8);
    b.harvest.state = 'unload';
    let sa = 0, sb = 0;
    W.run(3, true, () => {
      const x = U.serving(a.id), y = U.serving(b.id);
      assert.ok(!(x > 0 && y > 0));
      sa = Math.max(sa, x); sb = Math.max(sb, y);
    });
    assert.ok(sa > 0.5 && sb > 0.5);
    assert.equal(W.fill(a), 0); assert.equal(W.fill(b), 0);
    W.end();
  });

  it('lets go when the harvester leaves, is destroyed or gathers again', () => {
    const W = world();
    let u = W.harv('usa', -3, 18, -0.78);
    W.run(1);
    u.harvest.state = 'unload';
    W.run(0.8);
    u.harvest.state = 'idle'; u.harvest.refineryId = null;
    W.run(4);
    assert.equal(W.R.phase, 'stow');
    assert.ok(Math.abs(W.fill(u) - u.cargo / 700) < 0.01);
    u.harvest.state = 'unload'; u.harvest.refineryId = 1;
    W.run(0.8);
    assert.ok(U.claims(u.id));
    D.FPWW1.wreck(W.units.get(u.id).obj);
    W.game.units.length = 0; W.units.clear();
    W.run(4);
    assert.equal(W.R.phase, 'stow');
    u = W.harv('uk', 2, 18, -1.57, 250);
    W.run(1);
    u.harvest.state = 'unload';
    W.run(0.8);
    u.harvest.state = 'harvest';
    W.run(0.1);
    assert.ok(W.fill(u) < 0.03 && !U.claims(u.id));
    W.end();
  });

  it('falls back to the plain drain out of reach and follows a moved dock', () => {
    const W = world(), u = W.harv('usa', -25, -15, 0);
    W.run(0.5);
    u.harvest.state = 'unload';
    W.run(0.6);
    assert.ok(!U.claims(u.id));
    assert.equal(D.FPSpiceDust.phase(W.game, u), 'spill');
    assert.ok(W.fill(u) < 0.8);
    W.game.units.length = 0; W.units.clear();
    W.run(3);
    W.b.dockTileX = 13; W.b.dockTileY = 11;
    W.run(0.1);
    assert.equal(W.R.S.id, 'east');
    const v = W.harv('ger', 22, 5, 3.14);
    W.run(1);
    v.harvest.state = 'unload';
    W.run(1);
    assert.ok(U.serving(v.id) > 0.5);
    W.run(0.1, false);
    assert.ok(!W.R.root.visible && !U.claims(v.id));
    W.end();
  });

  it('gives the flight view back the fittings it had and lets go of a settling hull', () => {
    const W = world(), R = W.R, worn = W.v.dress.swap.map((s) => s[0].geometry);
    assert.ok(R.merged && !R.parked.visible, 'the idle arm is drawn with the refinery');
    W.b.hp = 50;
    W.run(0.1);
    assert.ok(R.parked.visible && !R.merged, 'the arm of a damaged refinery can fall on its own');
    W.b.hp = 100;
    W.run(0.1);
    W.run(0.1, false);
    assert.ok(R.swaps.length > 0);
    for (const [s, , bare] of R.swaps) assert.equal(s[0].geometry, bare);
    W.run(0.1);
    assert.deepEqual(W.v.dress.swap.map((s) => s[0].geometry), worn);
    const u = W.harv('uk', -3, 18, -0.78, 500);
    W.run(1);
    u.harvest.state = 'unload';
    W.run(0.6);
    let last = W.head();
    W.put(u, -2, 17.5, -0.78);
    for (let i = 0; i < 10; i++) {
      W.run(1 / 30);
      const h = W.head();
      assert.ok(Math.hypot(h[0] - last[0], h[2] - last[2]) < 0.4);
      last = h;
    }
    assert.ok(U.serving(u.id) > 0.5);
    W.game.credits.player = 5000;
    const f = W.fill(u);
    W.run(0.5);
    assert.equal(W.fill(u), f, 'waits while the silos are full');
    W.end();
  });
});
