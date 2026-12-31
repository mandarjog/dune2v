'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'scars', 'models', 'dress', 'works', 'ruins', 'gather', 'unload', 'airbase', 'airgather', 'airunload', 'airroofs', 'airfacade', 'airwreck', 'airform', 'airahead', 'cmdunits']) require(fp(f));
const D = globalThis.Dune2, A = D.AirGather, U = D.AirUnload;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOUSE = { usa: 'atreides', ger: 'harkonnen', uk: 'ordos' };
let THREE, scene, ids = 10;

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
  D.AirMen = { wantsTank: () => false, end() {} };
  D.FPDustTrail = { tex: t, load() {} };
  D.AirForm.install();
});
afterEach(() => land());
function land() { D.AirWreck.leave(); U.leave(); A.leave(); D.AirRoofs.leave(); D.CmdUnits.setAir(null); scene.clear(); }

function world(dock = [1, 2], id = 1) {
  const b = { id, type: 'refinery', owner: 'player', tileX: 10, tileY: 10, tileW: 3, tileH: 2, dockTileX: 10 + dock[0], dockTileY: 10 + dock[1], hp: 100, hpMax: 100, buildProgress: 1 };
  const game = { fx: [], buildings: [b], units: [], credits: { player: 0 }, spiceCap: { player: 5000 } };
  const obj = D.FPModels.building('refinery', 'player', 3, 2);
  obj.position.set(115, 0, 110);
  scene.add(obj);
  const v = { obj, id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  const camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
  camera.position.set(115, 25, 150);
  const units = new Map(), buildings = new Map([[id, v]]);
  const W = { b, v, game, units, buildings, camera, L: D.FPModels.layout(obj), plain: obj.children.find((c) => c.name === 'body').children.map((o) => o.geometry) };
  W.dock = D.FPUnload.dockOf(b);
  W.takeoff = () => {
    D.AirWreck.enter(THREE, { game, scene, camera, ground: () => 0, fx: null });
    A.enter(THREE, { scene });
    U.enter(THREE, { game, camera, units, buildings });
    D.CmdUnits.setAir(camera.position);
    for (let i = 0; i < 100 && v.airRoof === undefined; i++) {
      W.sync();
      if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
    }
    W.R = U.rig(id);
  };
  W.sync = () => { if (!buildings.has(id)) return; D.FPScars.sync(game, b, v, 0.05); D.AirRoofs.sync(THREE, b, v, game); U.fit(b, v); D.AirWreck.sync(THREE, b, v); };
  W.harv = (nat, x, z, f, cargo = 700, state = 'moveToRefinery') => {
    const o = D.CmdUnits.unit('harvester', nat);
    const u = { id: ids++, type: 'harvester', owner: 'player', hp: 100, hpMax: 100, x: 0, y: 0, cargo, cargoMax: 700, harvest: { state, refineryId: id, tileX: 30, tileY: 30 } };
    const w = { u, obj: o, info: o.userData };
    game.units.push(u); units.set(u.id, w);
    W.put(u, x, z, f);
    return u;
  };
  W.put = (u, x, z, f) => {
    const w = units.get(u.id);
    u.x = 11.5 + x / 10; u.y = 11 + z / 10;
    w.obj.position.set(115 + x, 0, 110 + z);
    w.obj.rotation.y = -f - Math.PI / 2;
    w.obj.updateMatrixWorld(true);
  };
  W.run = (sec, each) => {
    for (let i = 0; i < Math.round(sec * 30); i++) {
      for (const u of game.units) if (u.harvest.state === 'unload' && game.credits.player < game.spiceCap.player) {
        u.cargo = Math.max(0, u.cargo - 350 / 30);
        if (u.cargo <= 0.01) { u.cargo = 0; u.harvest.state = 'moveToSpice'; u.harvest.refineryId = null; }
      }
      W.sync();
      for (const w of units.values()) D.CmdUnits.draw(w, 1 / 30);
      D.CmdUnits.end(1 / 30);
      U.update(1 / 30);
      if (each) each();
    }
  };
  W.fill = (u) => A.rig(u.id).S.fill;
  W.head = () => [W.R.S.x + Math.cos(W.R.a.x) * W.R.r.x, W.R.h.x, W.R.S.z + Math.sin(W.R.a.x) * W.R.r.x];
  W.draws = () => { let n = 0; obj.traverseVisible((o) => { if (o.isMesh) n++; }); return n; };
  return W;
}
const streams = (cam, zoom = 1) => {
  const out = [];
  A.streams(0.5, cam, out, { groundAt: () => 0, wind: { x: 2, z: 0 }, sun: { x: 0.7 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 } }, zoom, new Map(), () => {}, [0.5, 0.3, 0.2], [0.6, 0.4, 0.28], null, 1);
  return out;
};

describe('unloading seen from the ornithopter', () => {
  it('loads after airgather and is hooked into flight only', () => {
    assert.match(read('index.html'), /js\/fp\/airgather\.js"><\/script>\s*<script src="js\/fp\/airunload\.js">/);
    const fly = read('js/fp/flyover.js');
    for (const k of ['enter', 'fit', 'update', 'fall', 'leave']) assert.ok(fly.includes(`D.AirUnload.${k}(`), k);
    assert.ok(fly.indexOf('D.AirUnload.fit(') < fly.indexOf('D.AirWreck.sync('));
    assert.ok(fly.indexOf('D.AirUnload.leave()') < fly.indexOf('D.AirRoofs.leave()'));
    for (const f of ['view', 'command', 'cmdunits']) assert.ok(!read(`js/fp/${f}.js`).includes('AirUnload'));
    assert.equal(read('js/fp/airahead.js').split('D.AirUnload.chores(').length, 3);
    assert.ok(!/Math\.random\(\)|D\.rng/.test(read('js/fp/airunload.js')));
  });

  it('is prepared ahead in slices with the flight skin and without shifting Math.random', () => {
    const W = world(), out = [];
    let list = null, n = 0, calls = 0;
    U.chores(THREE, W.game, W.buildings, null, out, (l, fn) => { list = l; return fn; });
    assert.equal(out.length, 1);
    while (!D.AirRoofs.prepare(THREE, W.b, W.v.obj, 5));
    const r = Math.random;
    Math.random = () => { calls++; return 0.5; };
    try { while (!out[0](0.01)) assert.ok(++n < 20000); } finally { Math.random = r; }
    assert.ok(n > 3, 'built over several slices');
    assert.ok(U.ready(W.b, W.v));
    assert.equal(list()[0][1], D.AirRoofs.skin(THREE, W.L.mats.bsteel));
    const before = U.stats().onSpot;
    W.takeoff();
    assert.ok(W.R);
    assert.equal(U.stats().onSpot, before);
    assert.ok(W.R.mesh.material === W.R.e.m1, 'no new shader');
    assert.equal(calls, 0);
  });

  it('costs no draw idle, one working, and is undone for other views and on landing', () => {
    const W = world();
    W.takeoff();
    const R = W.R, idle = W.draws();
    U.hide(true);
    assert.equal(W.draws(), idle);
    U.hide(false);
    assert.ok(!R.mesh.visible && R.e.g1.userData.arm > 0);
    const u = W.harv('usa', -3, 18, -0.8, 500);
    W.run(2.5);
    u.harvest.state = 'unload';
    W.run(1);
    assert.equal(W.draws(), idle + 1);
    assert.equal(R.e.g1.drawRange.count, R.e.g1.userData.arm);
    const other = new THREE.Scene();
    other.add(W.v.obj);
    assert.equal(R.root.visible, false);
    assert.deepEqual(W.v.obj.children.find((c) => c.name === 'body').children.slice(0, W.plain.length).map((o) => o.geometry), W.plain);
    scene.add(W.v.obj);
    assert.equal(R.root.visible, true);
    D.AirWreck.leave(); U.leave(); A.leave(); D.AirRoofs.leave();
    assert.ok(!W.v.obj.children.includes(R.root));
    assert.deepEqual(W.v.obj.children.find((c) => c.name === 'body').children.slice(0, W.plain.length).map((o) => o.geometry), W.plain);
    assert.equal(U.stats().rigs, 0);
    assert.ok(!U.claims(u.id));
  });

  it('reaches every harvester at every dock and keeps the arm off the roof', () => {
    const W = world();
    W.takeoff();
    const docks = [[1, 2], [0, 2], [2, 2], [-1, 1], [3, 1], [-1, 0], [3, 0], [1, -1], [0, -1], [2, -1], [-1, 2], [3, 2], [-1, -1], [3, -1]];
    for (const [x, y] of docks) {
      const S = U.stationFor((x - 1) * 10, (y - 0.5) * 10);
      assert.ok(S, `dock ${x},${y}`);
      for (let a = S.a0; a <= S.a1 + 1e-6; a += 0.05) for (let r = 0; r < 12; r += 0.5) {
        const px = S.x + Math.cos(a) * r, pz = S.z + Math.sin(a) * r;
        assert.ok(!(px > -13.9 && px < 1.8 && Math.abs(pz) < 7.3), `${S.id} over the roof at ${px},${pz}`);
        assert.ok(Math.hypot(px - 6.75, Math.abs(pz) - 3.5) > 3.2, `${S.id} over a silo`);
      }
      assert.ok(Math.abs(S.x) + (S.r || 1.38) < 15.2 && Math.abs(S.z) + 1.05 < 10.1, 'pedestal on the slab');
    }
    for (const nat of Object.keys(HOUSE)) {
      const u = W.harv(nat, 0, 15, 0);
      W.run(0.1);
      const H = U.holdOf(A.rig(u.id).W), o = W.units.get(u.id).obj;
      for (const sp of H.spots) for (const [x, z] of sp.path) assert.ok(x > sp.h.b.x0 && x < sp.h.b.x1 && z > sp.h.b.z0 && z < sp.h.b.z1);
      for (const [dx, dy] of docks) {
        const cx = (dx - 1) * 10, cz = (dy - 0.5) * 10, S = U.stationFor(cx, cz);
        for (let k = 0; k < 8; k++) for (let f = 0; f < 6.28; f += 0.78) {
          const x = cx + Math.cos(k * 0.785) * 4.5, z = cz + Math.sin(k * 0.785) * 4.5;
          if (Math.abs(x) < 18 && Math.abs(z) < 13) continue;
          W.put(u, x, z, f);
          const ok = H.spots.some((sp) => { const [a, b] = U.spotAt(sp, 0.5, []), p = new THREE.Vector3(a, 3, b).applyMatrix4(o.matrixWorld); return U.reaches(S, p.x - 115, p.z - 110); });
          assert.ok(ok, `${nat} unreachable at ${x},${z} ${f}`);
        }
      }
    }
  });

  for (const nat of Object.keys(HOUSE)) it(`empties the ${nat} heap into the refinery and stows`, () => {
    const W = world();
    W.takeoff();
    W.run(0.3);
    const u = W.harv(nat, -3.4, 18.4, -0.78, 600), R = W.R;
    let last = W.head(), worst = 0;
    const each = () => {
      const h = W.head();
      worst = Math.max(worst, Math.hypot(h[0] - last[0], h[1] - last[1], h[2] - last[2]));
      last = h;
      if (R.job && R.phase === 'draw') assert.ok(R.h.x >= R.job.y - 1e-6, 'head stays above the heap');
    };
    W.run(3, each);
    assert.equal(R.phase, 'meet');
    assert.ok(R.swung > 0.9, `eased swing ${R.swung}`);
    u.harvest.state = 'unload';
    W.run(0.1, each);
    assert.ok(W.fill(u) > 0.8, 'the heap waits for the head');
    let front = 0, pour = 0, fed = 0, cards = 0, clods = 0, prev = W.fill(u);
    W.run(1.2, () => {
      each();
      front = Math.max(front, R.front); pour = Math.max(pour, R.pour); fed = Math.max(fed, R.fed);
      clods = Math.max(clods, R.parts.slice(9).filter((p) => p.visible).length);
      assert.ok(W.fill(u) <= prev + 1e-9 && W.fill(u) >= u.cargo / 700 - 1e-9, 'shrinks with the load');
      prev = W.fill(u);
      const out = streams(W.camera.position);
      cards = Math.max(cards, out.length);
      for (const c of out) assert.ok(c.aloft && c.airGather && c.y > 1.4 && Number.isFinite(c.x + c.y + c.z));
    });
    assert.ok(W.fill(u) > 0 && W.fill(u) < 0.6);
    assert.ok(front === 1 && pour === 1 && fed === 1 && clods > 8 && cards > 15, `${front} ${pour} ${fed} ${clods} ${cards}`);
    assert.ok(streams(new THREE.Vector3(115, 100, 350), 4).length > 10, 'through zoom');
    assert.ok(R.mesh.geometry.attributes.position.array.every(Number.isFinite));
    W.run(6, each);
    assert.equal(W.fill(u), 0);
    assert.equal(R.phase, 'stow');
    assert.ok(!R.mesh.visible && R.idle);
    assert.equal(streams(W.camera.position).length, 0);
    assert.ok(worst < 0.9, `no popping: ${worst}`);
  });

  it('serves harvesters in turn', () => {
    const W = world();
    W.takeoff();
    const a = W.harv('usa', -3, 18, -0.78, 250), b = W.harv('ger', 4, 17, -2.5, 400);
    W.run(2);
    a.harvest.state = 'unload';
    W.run(0.8);
    b.harvest.state = 'unload';
    let sa = 0, sb = 0;
    W.run(4, () => {
      const x = U.serving(a.id), y = U.serving(b.id);
      assert.ok(!(x > 0 && y > 0));
      sa = Math.max(sa, x); sb = Math.max(sb, y);
    });
    assert.ok(sa > 0.5 && sb > 0.5);
    assert.equal(W.fill(a), 0); assert.equal(W.fill(b), 0);
  });

  it('lets go of interrupted deliveries and destroyed harvesters, and waits for full silos', () => {
    const W = world();
    W.takeoff();
    const u = W.harv('usa', -3, 18, -0.78);
    W.run(2);
    u.harvest.state = 'unload';
    W.run(1);
    W.game.credits.player = 5000;
    const f = W.fill(u);
    W.run(0.5);
    assert.equal(W.fill(u), f);
    W.game.credits.player = 0;
    u.harvest.state = 'idle'; u.harvest.refineryId = null;
    W.run(5);
    assert.equal(W.R.phase, 'stow');
    assert.ok(Math.abs(W.fill(u) - u.cargo / 700) < 0.01);
    u.harvest.state = 'unload'; u.harvest.refineryId = 1;
    W.run(1.5);
    assert.ok(U.claims(u.id));
    u.hp = 0;
    D.CmdUnits.wreck(W.units.get(u.id));
    W.game.units.length = 0; W.units.clear();
    W.run(5);
    assert.equal(W.R.phase, 'stow');
    assert.ok(!U.claims(u.id));
  });

  it('is already working when taking off mid-delivery and leaves nothing on landing', () => {
    const W = world(), u = W.harv('uk', -3, 18, -0.78, 400, 'unload');
    W.takeoff();
    W.run(1 / 30);
    assert.equal(W.R.phase, 'draw');
    assert.equal(W.R.pour, 1);
    assert.ok(Math.abs(W.fill(u) - u.cargo / 700) < 0.03);
    const g = A.rig(u.id);
    D.AirWreck.leave(); U.leave();
    assert.equal(g.S.held, null);
    assert.equal(U.stats().rigs, 0);
    A.leave(); D.AirRoofs.leave();
    W.takeoff();
    W.run(1 / 30);
    assert.equal(W.R.phase, 'draw');
  });

  it('works on a damaged refinery and falls with it', () => {
    const W = world();
    W.takeoff();
    W.b.hp = 20;
    const u = W.harv('ger', -3, 18, -0.78);
    W.run(2.5);
    u.harvest.state = 'unload';
    W.run(1);
    const R = W.R, g = R.e.o.geometry;
    if (g.index) assert.ok(g.index.array[g.drawRange.count - 1] < R.e.g1.userData.arm, 'stowed arm hidden');
    assert.ok(U.serving(u.id) > 0.5);
    W.game.buildings.length = 0; W.buildings.clear();
    W.game.fx.push({ kill: 'building', x: 11.5, y: 11 });
    U.fall(W.v);
    D.AirWreck.fall(W.v);
    u.harvest.state = 'idle'; u.harvest.refineryId = null;
    W.run(1);
    assert.ok(!U.claims(u.id) && R.mesh.visible && R.root.visible);
    assert.ok(R.parts.slice(4).every((p) => !p.visible));
    assert.ok(Math.abs(W.fill(u) - u.cargo / 700) < 0.01);
  });

  it('serves a west dock and leaves the simulation and the tank arm alone', () => {
    const W = world([-1, 1]);
    W.takeoff();
    assert.equal(W.R.S.id, 'west-south');
    const u = W.harv('usa', -22, 6, 0, 500);
    const s0 = JSON.stringify(W.game), t0 = D.FPUnload.stats();
    W.run(2);
    assert.equal(JSON.stringify(W.game), s0);
    u.harvest.state = 'unload';
    W.run(1.2);
    assert.ok(U.serving(u.id) > 0.5);
    const t1 = D.FPUnload.stats();
    assert.equal(t1.served, t0.served); assert.equal(t1.built, t0.built); assert.equal(t1.cards, t0.cards);
    assert.equal(D.FPUnload.STATIONS.length, 4);
    assert.equal(D.FPUnload.G.max, 15.4);
  });

  it('waits for a hull still catching up with its dock', () => {
    const W = world();
    W.takeoff();
    W.run(0.2);
    const u = W.harv('usa', -3, 18, -0.8, 350);
    W.run(2);
    const o = W.units.get(u.id).obj;
    o.position.set(115 - 9, 0, 110 + 25);
    o.updateMatrixWorld(true);
    u.harvest.state = 'unload';
    W.run(0.3);
    assert.ok(U.claims(u.id) && W.fill(u) > 0.45);
    let shown = 0;
    W.run(1.8, () => {
      o.position.x = Math.min(112, o.position.x + 0.15); o.position.z = Math.max(128, o.position.z - 0.15);
      o.updateMatrixWorld(true);
      shown = Math.max(shown, U.serving(u.id));
    });
    assert.ok(shown > 0.5);
    W.run(1.5);
    assert.ok(W.fill(u) < 0.05);
  });

  it('follows a dock moved in flight and serves every side', () => {
    const W = world();
    W.takeoff();
    W.b.hp = 30;
    W.run(0.2);
    for (const [dx, dy] of [[3, 0], [1, -1], [-1, 0], [1, 2]]) {
      W.b.dockTileX = 10 + dx; W.b.dockTileY = 10 + dy;
      for (let i = 0; i < 40; i++) { W.sync(); if (U.rig(1).dx === W.b.dockTileX && U.rig(1).dz === W.b.dockTileY) break; }
      W.R = U.rig(1);
      const [x, z] = D.FPUnload.dockOf(W.b);
      assert.ok(U.reaches(W.R.S, x, z), `dock ${dx},${dy}`);
      const u = W.harv('uk', x, z, Math.atan2(-z, -x), 500);
      W.run(2);
      u.harvest.state = 'unload';
      W.run(1);
      assert.ok(U.serving(u.id) > 0.5, `dock ${dx},${dy}`);
      if (W.v.airWreck) assert.ok(W.v.airWreck.fit.some((F) => F.e === W.R.e));
      const g = W.R.e.o.geometry;
      if (g.index) assert.ok(g.index.array[g.drawRange.count - 1] < W.R.e.g1.userData.arm, 'stowed arm hidden');
      else assert.equal(g.drawRange.count, W.R.e.g1.userData.arm);
      W.game.units.length = 0; W.units.clear();
      W.run(5);
      assert.equal(W.R.phase, 'stow');
    }
    land();
    W.v.obj.children.find((c) => c.name === 'body').children.forEach((o, i) => assert.equal(o.geometry, W.plain[i]));
  });
});
