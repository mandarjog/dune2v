'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'scars', 'models', 'ruins', 'airroofs', 'airwreck', 'airahead', 'cmdunits']) require(fp(f));

const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, keep;

const print = (root) => {
  const h = crypto.createHash('sha1');
  const add = (g) => { for (const k of Object.keys(g.attributes).sort()) { const a = g.attributes[k].array; h.update(k); h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)); } };
  if (root.isBufferGeometry) add(root); else root.traverse((o) => { if (o.isMesh) { add(o.geometry); h.update(String(o.castShadow)); } });
  return h.digest('hex');
};

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const { mergeGeometries } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'addons', 'utils', 'BufferGeometryUtils.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }), mergeGeometries };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  const batch = D.FPNumbers.batch;
  D.FPNumbers.batch = () => ({ end() {}, add() {} });
  D.CmdUnits.init(THREE, new THREE.Scene());
  D.FPNumbers.batch = batch;
  keep = { CmdUnits: D.CmdUnits, AirWreck: D.AirWreck, FPRuins: D.FPRuins };
});
afterEach(() => { D.AirAhead.leave(); Object.assign(D, keep); D.AirWreck.leave(); D.AirRoofs.leave(); });

const camera = (x = 0, y = 30, z = 60) => { const c = new THREE.PerspectiveCamera(70, 1.6, 1, 5000); c.position.set(x, y, z); return c; };

describe('work done ahead during flight', () => {
  it('is loaded after airshade and hooked into flight only', () => {
    assert.match(read('index.html'), /airshade\.js"><\/script>\s*(<script src="js\/fp\/airsmokeshade\.js"><\/script>\s*)?<script src="js\/fp\/airahead\.js">/);
    for (const h of ['enter', 'prepare', 'leave']) assert.ok(read('js/fp/flyover.js').includes(`D.AirAhead.${h}(`), h);
    assert.ok(!read('js/fp/command.js').includes('AirAhead') && !read('js/fp/view.js').includes('AirAhead'));
  });

  it('builds the nearest models first, one at a time, within a cap, and drops work on landing', () => {
    const order = [], units = new Map();
    let dropped = 0;
    D.CmdUnits = { nearAhead: (K, ms) => { assert.ok(ms <= 2); order.push(K.name); if (--K.left > 0) return false; K.near = {}; return true; }, dropAhead: () => dropped++ };
    D.AirWreck = undefined;
    const tank = (name, x) => { const K = { name, left: 3 }; units.set(name, { obj: { crowd: { K }, position: { x, y: 0, z: 0 } } }); return K; };
    tank('far', 300); tank('near', 100); tank('beyond', 5000);
    D.AirAhead.enter(THREE, { game: { buildings: [] }, camera: camera(0, 30, 0), units, buildings: new Map() });
    D.AirAhead.prepare();
    assert.equal(order.length, 0, 'lets the flight settle first');
    for (let i = 0; i < 200; i++) D.AirAhead.prepare();
    assert.deepEqual(order, ['near', 'near', 'near', 'far', 'far', 'far']);
    for (let i = 0; i < 20; i++) tank('k' + i, 50 + i);
    for (let i = 0; i < 600; i++) D.AirAhead.prepare();
    assert.equal(D.AirAhead.stats.models, D.AirAhead.MODELS);
    D.AirAhead.leave();
    assert.equal(dropped, 1);
    const n = order.length;
    for (let i = 0; i < 100; i++) D.AirAhead.prepare();
    assert.equal(order.length, n);
  });

  it('readies damaged buildings in reach, the worst hurt first', () => {
    const asked = [], buildings = new Map(), game = { buildings: [] };
    D.CmdUnits = {};
    D.AirWreck = { prepare: (v) => (asked.push(v.id), true) };
    const house = (id, hp, x, buildProgress = 1) => { buildings.set(id, { id, airRoof: {}, obj: { visible: true, parent: {}, position: { x, z: 0 } } }); game.buildings.push({ id, type: 'refinery', hp, hpMax: 100, buildProgress }); };
    house(1, 100, 10); house(2, 60, 50); house(3, 10, 50); house(4, 10, 900); house(5, 10, 50, 0.5);
    D.AirAhead.enter(THREE, { game, camera: camera(0, 30, 0), units: new Map(), buildings });
    for (let i = 0; i < 70; i++) D.AirAhead.prepare();
    assert.deepEqual(asked, [3, 2]);
  });

  it('builds the same close-up tank model in slices as at once, also when cut short', () => {
    const seats = D.Seats;
    D.Seats = { houseId: () => 'atreides', color: () => '#4a90d9' };
    try {
      const eye = new THREE.Vector3(0, 10, 10);
      D.CmdUnits.setAir(eye);
      D.AirMen = { wantsTank: () => true, end() {} };
      const now = (owner) => { const o = D.CmdUnits.unit('quad', owner); D.CmdUnits.draw({ obj: o, info: o.userData, u: { id: 7 } }, 0.016); D.CmdUnits.end(0.016); return o.crowd.K; };
      const A = now('a');
      assert.ok(A.near);
      const B = D.CmdUnits.unit('quad', 'b').crowd.K;
      let steps = 0;
      while (!D.CmdUnits.nearAhead(B, 0.5)) steps++;
      assert.ok(steps > 5);
      for (const p of B.near.parts) assert.equal(p.batch.mesh.visible, false);
      const C = D.CmdUnits.unit('quad', 'c').crowd.K;
      while (!C.making) D.CmdUnits.nearAhead(C, 5);
      D.CmdUnits.nearAhead(C, 0);
      now('c');
      const E = D.CmdUnits.unit('quad', 'e').crowd.K;
      while (!E.making) D.CmdUnits.nearAhead(E, 5);
      D.CmdUnits.dropAhead();
      assert.equal(E.making, null);
      now('e');
      for (const K of [B, C, E]) {
        assert.deepEqual(K.near.parts.map((p) => print(p.geo)), A.near.parts.map((p) => print(p.geo)));
        assert.equal(K.near.marks, A.near.marks);
      }
      let n = 0;
      while (!A.marksAhead(0.5)) n++;
      assert.ok(n > 2 && A.marks().length > 0);
    } finally { D.Seats = seats; D.CmdUnits.setAir(null); delete D.AirMen; }
  });

  it('brings a building down the same whether readied ahead or not', () => {
    const scene = new THREE.Scene(), game = { fx: [], buildings: [] };
    const raze = (id, owner, spread) => {
      // Fresh caches each time.
      for (const f of ['ruins', 'airroofs', 'airwreck']) { delete require.cache[require.resolve(fp(f))]; require(fp(f)); }
      const fall = D.FPRuins.fall;
      const type = 'heavyFactory', { tileW, tileH } = D.DATA.buildings[type];
      const b = { id, type, owner, tileX: 0, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
      game.buildings = [b]; game.fx = [];
      D.AirWreck.enter(THREE, { game, scene, camera: camera(), ground: () => 0, fx: null });
      const obj = D.FPModels.building(type, owner, tileW, tileH);
      obj.position.set(tileW * 5, 0, tileH * 5); scene.add(obj);
      const v = { obj, id, info: obj.userData, shadow: true };
      const step = () => { D.FPScars.sync(game, b, v, 0.05); D.AirRoofs.sync(THREE, b, v, game); D.AirWreck.sync(THREE, b, v); };
      for (let i = 0; i < 100 && v.airRoof === undefined; i++) { step(); if (v.airRoof === undefined) { const t = performance.now(); while (performance.now() - t < 13); } }
      b.hp = 20; for (let i = 0; i < 6; i++) step();
      const worn = v.airRoof.list.map((e) => e.o.geometry);
      let slices = 0;
      if (spread) while (!D.AirWreck.prepare(v, 0.5)) slices++;
      assert.deepEqual(v.airRoof.list.map((e) => e.o.geometry), worn, 'the building keeps its look');
      game.buildings = []; game.fx.push({ kill: 'building', x: tileW / 2, y: tileH / 2 });
      D.FPRuins.fall = (...a) => fall(...a.slice(0, 6), spread && a[6]);
      try { assert.ok(D.AirWreck.fall(v)); } finally { D.FPRuins.fall = fall; }
      const r = D.FPRuins.stats().list[0];
      assert.equal(!!r.laying, spread);
      const parts = print(r.obj);
      for (let i = 0; i < 20; i++) { D.AirWreck.update(1 / 60); if (r.grp.visible) assert.ok(!r.laying); }
      assert.ok(r.grp.visible && r.grp.children.length);
      const out = { slices, parts, heap: print(r.grp) };
      D.AirWreck.leave(); D.AirRoofs.leave();
      return out;
    };
    const a = raze(40, 'player', false), b = raze(40, 'player', true);
    assert.ok(b.slices > 3);
    assert.equal(b.parts, a.parts);
    assert.equal(b.heap, a.heap);
  });
});

describe('work done ahead of takeoff', () => {
  it('prepares hulls and walls a little each frame, own base first, and rests in flight', () => {
    const keepF = D.AirForm, keepR = D.AirRoofs, seen = [];
    let left = 3;
    D.AirForm = { prepare(K) { seen.push('hull'); if (--left > 0) return false; K.airFormAhead = true; return true; } };
    D.AirRoofs = { prepare(t, b) { seen.push(b.id); return true; } };
    try {
      const game = { buildings: [{ id: 1, type: 'silo', owner: 'enemy', buildProgress: 1 }, { id: 2, type: 'silo', owner: 'player', buildProgress: 1 }, { id: 3, type: 'silo', owner: 'player', buildProgress: 0.5 }] };
      const ctx = { game, units: new Map([[1, { obj: { crowd: { K: {} } } }]]), buildings: new Map(game.buildings.map((b) => [b.id, { obj: {} }])) };
      for (let i = 0; i < 200; i++) D.AirAhead.prepareBefore(THREE, ctx);
      assert.deepEqual(seen, ['hull', 'hull', 'hull', 2, 1]);
      seen.length = 0;
      D.AirAhead.enter(THREE, { game, camera: camera(), units: new Map(), buildings: new Map() });
      D.AirAhead.prepareBefore(THREE, Object.assign({}, ctx, { game: { buildings: game.buildings } }));
      assert.equal(seen.length, 0);
    } finally { D.AirForm = keepF; D.AirRoofs = keepR; }
    assert.ok(read('js/fp/command.js').includes('D.Flyover.tend('));
  });

  const reload = (f) => { delete require.cache[require.resolve(fp(f))]; require(fp(f)); };
  it('lays out the same roofs in slices as at once, also when cut short', () => {
    const type = 'heavyFactory', { tileW, tileH } = D.DATA.buildings[type];
    const b = { id: 5, type, owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
    const lay = (most) => {
      reload('airroofs');
      const obj = D.FPModels.building(type, 'player', tileW, tileH);
      let n = 0;
      while (n < most && !D.AirRoofs.prepare(THREE, b, obj, 0)) n++;
      const early = D.AirRoofs.stats.built, V = D.AirRoofs.ahead(THREE, b, obj);
      assert.equal(D.AirRoofs.stats.built, 1);
      return { n, early, look: V.swap.concat(V.gear.map((g) => g.g)).map((g) => g && print(g)).join() };
    };
    const now = lay(0), ahead = lay(1e9), cut = lay(4);
    assert.ok(ahead.n > 8 && ahead.early === 1 && cut.early === 0);
    assert.equal(ahead.look, now.look);
    assert.equal(cut.look, now.look);
  });

  it('prepares what every flight needs first and links each shader once', async () => {
    const keepA = D.AirAhead, keepR = D.AirRoofs, keepP = D.FPPrelink, keepC = D.Command;
    reload('airahead');
    const A = D.AirAhead, seen = [], links = [];
    const geo = new THREE.BoxGeometry(), mat = new THREE.MeshStandardMaterial();
    let left = 2, target = null, cmd = true, drawn = 0;
    D.AirShade = { prepare: () => (seen.push('shade'), --left <= 0), probe: () => [[geo, mat]] };
    D.AirRoofs = { prepare: () => (seen.push('roof'), true) };
    D.Command = { active: () => cmd };
    const pic = () => { const t = new THREE.Texture({ width: 8, height: 8 }); t.needsUpdate = true; return t; };
    const p1 = pic(), p2 = pic(), props = new Map(), rows = [];
    let closed = 0;
    D.FPPrelink = { bitmapOf: () => Promise.resolve({ width: 8, height: 8, close: () => closed++ }), bands: () => [[0, 4], [4, 4]] };
    const gl = { isContextLost: () => false, pixelStorei() {}, generateMipmap() {}, texSubImage2D: (...a) => rows.push(a[3]) };
    const render = () => drawn++;
    const r = {
      render, properties: { get: (t) => props.get(t) || (props.set(t, {}), props.get(t)) }, initTexture: (t) => { r.properties.get(t).__webglTexture = {}; },
      getContext: () => gl, state: { activeTexture() {}, bindTexture() {}, unbindTexture() {} }, capabilities: { maxTextureSize: 4096 },
      getRenderTarget: () => target, setRenderTarget: (t) => { target = t; }, compileAsync: (g) => (links.push(g.children[0].material), Promise.resolve()),
    };
    const view = { renderer: r, composer: { readBuffer: {} }, scene: new THREE.Scene(), camera: camera(), backdrop: { sky: { material: { uniforms: { gPano: { value: p1 }, gPano2: { value: p2 } } } } } };
    const game = { buildings: [{ id: 1, type: 'silo', owner: 'player', buildProgress: 1 }] };
    const ctx = { game, units: new Map(), buildings: new Map([[1, { obj: {} }]]), world: {}, view };
    try {
      A.prepareBefore(THREE, ctx);
      assert.ok(A.sending());
      await Promise.resolve(); await Promise.resolve();
      A.prepareBefore(THREE, ctx);
      assert.deepEqual(rows, [0], 'one band a frame');
      r.render();
      assert.deepEqual(rows, [0]);
      // Another view taking over finds the picture whole.
      cmd = false; r.render();
      assert.deepEqual(rows, [0, 4]);
      assert.equal(r.render, render); assert.equal(drawn, 2);
      cmd = true;
      A.prepareBefore(THREE, ctx);
      assert.deepEqual(rows, [0, 4, 0]);
      A.settle();
      assert.deepEqual(rows, [0, 4, 0, 4]);
      assert.ok(!A.sending() && closed === 2 && A.before.maps === 2);
      for (let i = 0; i < 300; i++) A.prepareBefore(THREE, ctx);
      assert.deepEqual(seen.slice(0, 3), ['shade', 'shade', 'roof']);
      assert.equal(links.filter((m) => m === mat).length, 1);
      assert.equal(target, null);
      assert.ok(read('js/fp/flyover.js').includes('D.AirAhead.settle()'));
    } finally {
      Object.assign(D, { AirAhead: keepA, AirRoofs: keepR, FPPrelink: keepP, Command: keepC });
      delete D.AirShade;
    }
  });
});
