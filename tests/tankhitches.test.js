'use strict';
// Work that recent tank-view features added to the first frames: counted, not timed.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const D = globalThis.Dune2;
const file = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
const load = (f) => { delete require.cache[require.resolve(file(f))]; require(file(f)); };
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

const digest = (a) => crypto.createHash('sha1').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
const paintHash = (P) => {
  const h = crypto.createHash('sha1').update(P.baked()).update(JSON.stringify(P.shares()));
  for (const k of ['usa', 'ger', 'uk']) for (let i = 0; i < 20; i++) h.update(Buffer.from(P.lookOf(k, i).v.buffer));
  return h.digest('hex').slice(0, 16);
};
const BAKE = 'f1f54c6786228756'; // the bake as it was first made

/** Loads fieldpaint.js with a worker that runs when told to. */
function paint(mode = 'ok') {
  const made = [], keep = { Worker: globalThis.Worker, document: globalThis.document };
  let src = '';
  const url = URL.createObjectURL, revoke = URL.revokeObjectURL;
  URL.createObjectURL = (b) => { src = b.src; return 'blob:1'; };
  URL.revokeObjectURL = () => {};
  const blob = globalThis.Blob;
  globalThis.Blob = class { constructor(p) { this.src = p.join(''); } };
  globalThis.document = {};
  globalThis.Worker = class {
    constructor() { if (mode === 'throw') throw new Error('no worker'); this.ended = false; made.push(this); }
    terminate() { this.ended = true; }
    run() {
      const box = { postMessage: (data) => this.onmessage({ data }) };
      vm.runInNewContext(src, box);
    }
  };
  try { load('fieldpaint'); } finally {
    URL.createObjectURL = url; URL.revokeObjectURL = revoke; globalThis.Blob = blob;
    for (const k in keep) if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k];
  }
  return { P: D.FPFieldPaint, made };
}
const counted = (fn) => {
  const r = Math.random; let n = 0;
  Math.random = () => { n++; return r(); };
  try { fn(); } finally { Math.random = r; }
  return n;
};

describe('field paint baked off the main thread', () => {
  it('bakes the same paint in a worker and none of it at entry', () => {
    const { P, made } = paint();
    assert.equal(made.length, 1);
    assert.equal(P.baking(), true);
    assert.equal(P.prepare(THREE, null, 2), false, 'waits for the worker');
    assert.equal(counted(() => made[0].run()), 0);
    assert.equal(P.stats.worker, 1);
    assert.ok(made[0].ended);
    assert.equal(counted(() => assert.ok(P.prepare(THREE, null, 2))), 0);
    assert.equal(P.stats.spot, 0);
    assert.equal(P.stats.bakes, 1);
    assert.equal(paintHash(P), BAKE);
  });

  it('bakes the same paint on the spot when it is needed before the worker answers', () => {
    const { P, made } = paint();
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    assert.equal(counted(() => P.wreck(sh, '', THREE)), 0);
    assert.equal(P.stats.spot, 1);
    assert.ok(made[0].ended);
    made[0].run();
    assert.equal(P.stats.bakes, 1);
    assert.equal(paintHash(P), BAKE);
  });

  it('bakes the paint at once for an early takeoff before the worker answers', () => {
    const { P, made } = paint();
    assert.ok(P.prepare(THREE, null, Infinity));
    assert.ok(made[0].ended);
    made[0].run();
    assert.equal(P.stats.bakes, 1);
    assert.equal(paintHash(P), BAKE);
  });

  it('keeps the sliced bake when no worker can be had or it fails', () => {
    for (const fail of [null, (w) => w.onerror({ preventDefault() {} }), (w) => w.onmessage({ data: null }), (w) => w.onmessage({ data: { data: [1], shares: [] } }), (w) => w.onmessageerror()]) {
      const { P, made } = paint(fail ? 'ok' : 'throw');
      if (fail) fail(made[0]);
      assert.equal(P.baking(), false);
      assert.equal(P.prepare(THREE, null, -1), false, 'in slices');
      let t, n = 0;
      while ((t = P.prepare(THREE, null, -1)) === false && n < 1000) n++;
      assert.ok(t && n > 5);
      assert.equal(P.broken, false);
      assert.equal(P.stats.worker, 0);
      assert.equal(paintHash(P), BAKE);
    }
  });

  it('stops the worker when the paint is dropped', () => {
    const { P, made } = paint();
    P.drop(new Error('test'));
    assert.ok(made[0].ended);
    made[0].run();
    assert.equal(P.baked(), null);
    assert.equal(P.prepare(THREE, null, 2), null);
  });
});


/** Just enough of a renderer: each material gets a program the first time it is drawn in a scene. */
function fake() {
  const props = new Map(), log = [], calls = [];
  const rt = new THREE.WebGLRenderTarget(4, 4);
  const gl = new Proxy({
    texSubImage2D: (...a) => calls.push(['sub', a[3], a[5]]),
    generateMipmap: () => calls.push(['mip']),
    pixelStorei: () => {},
  }, { get: (o, k) => (k in o ? o[k] : k) });
  const r = {
    log, calls, asked: [], slow: false,
    extensions: { has: () => true },
    capabilities: { maxTextureSize: 8192 },
    info: { programs: [] },
    shadowMap: { autoUpdate: true, needsUpdate: false },
    state: { activeTexture() {}, bindTexture() {}, unbindTexture() {} },
    properties: { get: (o) => { if (!props.has(o)) props.set(o, {}); return props.get(o); } },
    getContext: () => gl,
    getRenderTarget: () => rt,
    setRenderTarget() {},
    compile() {},
    initTexture(t) {
      const p = r.properties.get(t);
      if (p.__webglTexture) return;
      p.__webglTexture = {};
      calls.push([t.source.dataReady ? 'whole' : 'alloc', t.name]);
    },
    renderBufferDirect(cam, scene, g, m) {
      const p = r.properties.get(m);
      if (!p.currentProgram) {
        p.currentProgram = { program: {}, m, ready: !r.slow, isReady() { return this.ready; }, getUniforms: () => { r.asked.push(m); return {}; } };
        r.info.programs.push(p.currentProgram);
        log.push({ m, scene, early: D.FPPrelink.walking });
      }
      p.currentProgram.getUniforms();
    },
    render(scene, cam) {
      for (const c of scene.children) c.traverseVisible((o) => { if (o.isMesh) r.renderBufferDirect(cam, scene, o.geometry, o.material, o, null); });
    },
  };
  return r;
}

function world() {
  const r = fake(), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  scene.fog = new THREE.FogExp2(0, 0);
  const fx = { group: new THREE.Group() };
  scene.add(fx.group);
  const begin = D.FPPrelink.install(THREE, r);
  begin();
  const run = (n, s = scene) => { for (let i = 0; i < n; i++) r.render(s, cam); };
  return { r, scene, cam, fx, begin, run };
}
const mesh = (m) => new THREE.Mesh(new THREE.BoxGeometry(), m || new THREE.MeshStandardMaterial());
const warmed = (r, m) => r.log.find((e) => e.m === m);
const tank = () => {
  const v = new THREE.Group(), lod = new THREE.LOD(), hull = mesh();
  v.userData.nation = 'usa';
  lod.addLevel(hull, 0);
  v.add(lod);
  return { v, hull };
};

beforeEach(() => {
  for (const k of ['CmdUnits', 'AirMen', 'AirRoofs', 'FPRuins', 'FPThunder', 'FPHaboob', 'FPSoldiers', 'FPSoldierKit', 'FPModels', 'Worms', 'FPDrench', 'FPHulk', 'FPDress', 'FPBuildSite', 'FPDetail', 'FPHandover', 'FPScorch', 'FPWreckFire', 'FPForesee', 'FPTankAhead', 'AirAhead', 'FPAftermath']) delete D[k];
  D.FPWW1 = { has: () => true, run(v) { const h = v.children[0].levels[0].object; if (!v.running) { h.material = new THREE.MeshStandardMaterial(); h.material.name = 'run'; v.running = { x: 0 }; } v.running.x += 1; } };
  load('prelink');
});

describe('warming what an early entry needs at once', () => {
  it('links the running tracks with the first frame and leaves the tank as it was', () => {
    const { r, scene, fx, begin, run } = world();
    const { v, hull } = tank(), was = hull.material;
    scene.add(v);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, unit: v });
    assert.equal(counted(() => run(1)), 0);
    const l = r.log.find((e) => e.m.name === 'run');
    assert.ok(l && l.early);
    assert.equal(hull.material, was);
    assert.ok(!v.running);
    run(30);
    assert.equal(r.log.filter((e) => e.m.name === 'run').length, 1);
  });

  it('leaves the tracks to the later warm-up when the early one fails', () => {
    const { r, scene, fx, begin, run } = world();
    const { v } = tank(), go = D.FPWW1.run;
    let n = 0;
    D.FPWW1.run = (...a) => { if (!n++) throw new Error('test'); go(...a); };
    scene.add(v);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, unit: v });
    run(30);
    assert.ok(r.log.find((e) => e.m.name === 'run').early);
  });

  it('links inset wrecks with the first inset frame of the tank view', () => {
    const { r, scene, fx, begin, run } = world();
    const crowd = new THREE.Group(), wreck = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    wreck.visible = false; crowd.add(wreck);
    const fp = D.FPAftermath;
    D.FPAftermath = { count: () => ({ wrecks: 2 }) };
    D.CmdUnits = { group: () => crowd, wreckSample: () => [wreck] };
    const inset = new THREE.Scene(); inset.fog = new THREE.FogExp2(0, 0); inset.add(crowd);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    run(1); run(1, inset);
    D.FPAftermath = fp;
    const l = warmed(r, wreck.material);
    assert.ok(l && l.early);
    assert.equal(l.scene, inset);
    assert.equal(wreck.visible, false);
    run(1); run(1, inset);
    assert.ok(r.asked.includes(wreck.material));
  });

  it('links inset wrecks at once when they are laid out after the first frames', () => {
    const { r, scene, fx, begin, run } = world();
    const crowd = new THREE.Group(), wreck = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    wreck.visible = false;
    const fp = D.FP, remains = [];
    D.FP = { command: { handles: () => ({ remains }) } };
    D.CmdUnits = { group: () => crowd, wreckSample: () => [wreck] };
    const inset = new THREE.Scene(); inset.fog = new THREE.FogExp2(0, 0); inset.add(crowd);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    run(1); run(1, inset); run(10);
    assert.equal(warmed(r, wreck.material), undefined);
    remains.push({ v: {}, man: false });
    run(1, inset);
    D.FP = fp;
    const l = warmed(r, wreck.material);
    assert.ok(l && l.early);
  });

  it('leaves inset wrecks to the later warm-up when there are none yet', () => {
    const { r, scene, fx, begin, run } = world();
    const crowd = new THREE.Group(), wreck = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    wreck.visible = false;
    let asked = 0;
    D.CmdUnits = { group: () => crowd, wreckSample: () => (asked++, [wreck]) };
    const inset = new THREE.Scene(); inset.fog = new THREE.FogExp2(0, 0); inset.add(crowd);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    run(1); run(1, inset);
    assert.equal(asked, 0);
    run(10); run(10, inset);
    assert.equal(asked, 1);
    const l = warmed(r, wreck.material);
    assert.ok(l && l.early);
  });

  it('links the sets of stones that are empty at entry, and keeps them hidden', () => {
    const { r, scene, fx, begin, run } = world();
    const g = new THREE.Group(), near = mesh(), far = mesh();
    g.name = 'groundScatter';
    near.visible = false;
    g.add(near, far);
    scene.add(g);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    assert.equal(counted(() => run(1)), 0);
    const l = warmed(r, near.material);
    assert.ok(l && l.early);
    assert.equal(near.visible, false);
    assert.equal(far.visible, true);
    assert.deepEqual(g.children, [near, far]);
    run(20);
    near.visible = true;
    run(1);
    assert.equal(r.log.filter((e) => e.m === near.material).length, 1);
  });

  it('does not let those early links delay the first warm-up', () => {
    const { r, scene, fx, begin, run } = world();
    const g = new THREE.Group(), near = mesh(), hidden = mesh();
    g.name = 'groundScatter';
    near.visible = hidden.visible = false;
    near.material.map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    near.material.map.needsUpdate = true;
    g.add(near);
    fx.group.add(hidden);
    scene.add(g);
    const { v } = tank();
    scene.add(v);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map(), unit: v });
    run(11);
    const l = warmed(r, hidden.material);
    assert.ok(l && l.early);
    run(20);
    assert.ok(r.properties.get(near.material.map).__webglTexture);
  });

  it('builds the site stand-in in slices and does not hold up the rest', () => {
    const { r, scene, fx, begin, run } = world();
    const site = mesh(), weather = mesh();
    let left = 5, probes = 0;
    D.FPBuildSite = { prepareProbe: () => --left <= 0, probe: () => { probes++; assert.ok(left <= 0); return site; } };
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map(), weather });
    run(11);
    assert.ok(r.log.length > 0);
    assert.equal(warmed(r, site.material), undefined);
    run(20);
    assert.equal(probes, 1);
    assert.ok(warmed(r, site.material).early);
    assert.ok(warmed(r, weather.material).early);
  });

  it('falls back to the stand-in in one go when its slices fail', () => {
    const { r, scene, fx, begin, run } = world();
    const site = mesh();
    D.FPBuildSite = { prepareProbe: () => { throw new Error('test'); }, probe: () => site };
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    run(30);
    assert.ok(warmed(r, site.material).early);
  });

  it('waits a few frames for queued GPU work before asking for uniforms', () => {
    const { r, scene, fx, begin, run } = world();
    const gl = r.getContext(), live = new Set();
    let done = false, made = 0;
    Object.assign(gl, { SYNC_GPU_COMMANDS_COMPLETED: 1, SYNC_STATUS: 2, SIGNALED: 3, fenceSync() { const f = {}; live.add(f); made++; return f; }, deleteSync(f) { live.delete(f); }, getSyncParameter() { return done ? 3 : 4; } });
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    r.slow = true;
    run(11);
    const first = r.info.programs[0];
    first.ready = true;
    r.asked.length = 0;
    run(2);
    assert.ok(made > 0);
    assert.ok(!r.asked.includes(first.m));
    run(5);
    assert.ok(r.asked.includes(first.m));
    // A GPU that never catches up is waited for only so often.
    for (const p of r.info.programs) p.ready = true;
    run(60);
    const spent = made;
    run(30);
    assert.equal(made, spent);
    assert.ok(made <= 10, 'fences made: ' + made);
    for (const p of r.info.programs.slice(0, 5)) assert.ok(r.asked.includes(p.m));
    done = true;
    begin();
    assert.equal(live.size, 0);
  });

  it('waits for other links before asking for uniforms, and not for ever', () => {
    const { r, scene, fx, begin, run } = world();
    const hidden = mesh();
    hidden.visible = false;
    fx.group.add(hidden);
    begin.later(scene, { fx, game: { units: [], buildings: [] }, ground: true, buildings: new Map() });
    r.slow = true;
    run(11);
    const [first, ...rest] = r.info.programs;
    assert.ok(first && rest.length);
    first.ready = true;
    r.asked.length = 0;
    run(5);
    assert.ok(!r.asked.includes(first.m));
    run(300);
    assert.ok(r.asked.includes(first.m));
  });
});

describe('gravel through the sight', () => {
  let t, cam, scene, sun, sc, game, map;
  before(() => {
    const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
    D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
    D.FPRain = { wetU: {}, wetGLSL: '' };
    for (const f of ['terrain', 'rimpass', 'stones', 'scatter', 'sight', 'sightgravel']) load(f);
    const T = D.config.terrain, N = 50, tiles = [], spiceAmount = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const k = x < 15 ? T.ROCK : x > 20 ? T.SPICE : T.SAND;
      tiles.push(k); spiceAmount.push(k === T.SPICE ? 400 : 0);
    }
    map = D.Map.createFromDef({ width: N, height: N, tiles, spiceAmount });
    t = D.FPTerrain.build(THREE, map);
    scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(70, 1.6, 0.15, 4000); sun = new THREE.DirectionalLight();
    sc = D.FPScatter.probe(THREE, scene, cam, sun) && D.FPScatter.live;
    game = { buildings: [{ id: 1, type: 'concrete', tileX: 30, tileY: 30, tileW: 2, tileH: 2 }] };
  });
  const frame = (zoom, n, yaw = 0) => {
    cam.position.set(250, t.heightAt(250, 250) + 4, 250);
    cam.lookAt(250 + Math.cos(yaw) * 100, cam.position.y - 4, 250 + Math.sin(yaw) * 100);
    cam.updateMatrixWorld();
    cam.fov = (Math.atan(Math.tan((35 * Math.PI) / 180) / zoom) * 360) / Math.PI;
    cam.updateProjectionMatrix();
    let h = '';
    for (let i = 0; i < n; i++) {
      D.FPScatter.show(THREE, scene, cam, sun, t, game);
      D.FPSight.begin(THREE, cam, new Map(), new Map(), [], t, zoom, 1 / 60, null);
      h = [sc.scan.far, sc.scan.near].map((o) => digest(o.data.subarray(0, o.n * D.FPScatter.STRIDE))).join();
      D.FPSight.end();
      D.FPScatter.hide();
    }
    return h;
  };

  it('lays out changed ground out of sight later, with the same result', () => {
    const Z = D.FPSightGravel, S = D.FPScatter, L = () => sc.lend;
    Z.build = 1e6;
    frame(3, 40, 0); frame(3, 40, Math.PI);
    Z.build = 0;
    const layers = t.mesh.geometry.attributes.layers, a = layers.array;
    for (let i = 2; i < a.length; i += 4) a[i] *= 0.5;
    layers.needsUpdate = true;
    const then = S.reader(t).copy();
    const was = new Map([...Z.cells].map(([k, e]) => [k, e.spice]));
    const r0 = Z.stats.relaid;
    let n = 0;
    while (Z.stats.relaid === r0 && n++ < 40) frame(3, 1, Math.PI);
    assert.ok(Z.owed > 0, 'some cells wait');
    const owed = [...Z.cells].filter(([, e]) => e.owed);
    for (const [, e] of owed) assert.ok(Math.abs(e.spice - was.get(e.cx * 4096 + e.cz + 2048)) > 0.2);
    const want = owed.map(([, e]) => digest(S.scatterCell(then, e.cx, e.cz, L().blocked())));
    for (let i = 2; i < a.length; i += 4) a[i] *= 0.99;
    layers.needsUpdate = true;
    frame(3, 35, Math.PI);
    assert.equal(counted(() => frame(3, 1, 0)), 0);
    owed.forEach(([k], i) => {
      const e = Z.cells.get(k);
      if (e.owed) return;
      assert.equal(digest(e.c), want[i]);
    });
    Z.build = 1e6;
    frame(3, 5, 0.01);
    assert.equal(Z.owed, 0);
    frame(1, 5);
  });

  it('answers for one cell as it does for all buildings', () => {
    const L = sc.lend, C = D.FPScatter.CELL;
    for (let cz = 30; cz < 45; cz++) for (let cx = 30; cx < 45; cx++) {
      assert.equal(digest(D.FPScatter.scatterCell(L.G, cx, cz, L.blockedIn(cx, cz))), digest(D.FPScatter.scatterCell(L.G, cx, cz, L.blocked())));
      assert.equal(L.G.spiceAt(cx * C + 1.3, cz * C + 2.1), L.G.at(cx * C + 1.3, cz * C + 2.1).spice);
    }
  });
});
