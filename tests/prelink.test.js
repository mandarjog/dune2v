'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'prelink.js'));
const D = globalThis.Dune2;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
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
    log, calls,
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
        p.currentProgram = { program: {}, isReady: () => true, getUniforms: () => ({}) };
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

beforeEach(() => {
  for (const k of ['CmdUnits', 'AirMen', 'AirRoofs', 'FPRuins', 'FPThunder', 'FPHaboob', 'FPSoldiers', 'FPSoldierKit', 'FPModels', 'Worms', 'FPDrench', 'FPHulk', 'FPDress']) delete D[k];
});

describe('preparing what turns up during play', () => {
  it('splits a large picture into bands that cover every row once', () => {
    const b = D.FPPrelink.bands(4096, 1000);
    let y = 0;
    for (const [from, n] of b) { assert.equal(from, y); assert.ok(n * 4096 <= 1 << 19); y += n; }
    assert.equal(y, 1000);
    assert.ok(b.length > 4);
  });

  it('compiles the materials of hidden buildings, one stand-in each, and leaves them hidden', () => {
    const { r, scene, fx, begin, run } = world();
    const wall = new THREE.MeshStandardMaterial(), roof = new THREE.MeshStandardMaterial();
    const buildings = new Map(), game = { units: [], buildings: [] };
    for (let i = 0; i < 3; i++) {
      const obj = new THREE.Group(); obj.add(mesh(wall), mesh(roof)); obj.visible = false; scene.add(obj);
      buildings.set(i, { obj }); game.buildings.push({ id: i, type: 'refinery', owner: 'o' + i });
    }
    const bed = new THREE.MeshStandardMaterial();
    D.FPRuins = { bed: () => bed };
    begin.later(scene, { fx, game, ground: true, buildings });
    run(40);
    for (const m of [wall, roof, bed]) assert.equal(warmed(r, m).early, true);
    assert.equal(scene.children.length, 4);
    for (const v of buildings.values()) assert.equal(v.obj.visible, false);
  });

  it('asks for a fresh program for the unlit scorch stand-in in each view', () => {
    const { r, scene, fx, begin, run } = world();
    begin.later(scene, { fx, game: { units: [] }, over: {} });
    run(20);
    const m = r.log[0].m, was = m.version;
    begin();
    begin.later(scene, { fx, game: { units: [] }, ground: true });
    run(20);
    assert.ok(m.version > was);
  });

  it('prepares close-up soldiers in flight and wrecks under the inset scene', () => {
    const { r, scene, fx, begin, run } = world();
    const men = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    men.visible = false;
    const crowd = new THREE.Group(), wreck = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    wreck.visible = false; crowd.add(wreck);
    D.AirMen = { standIn: () => men };
    D.CmdUnits = { group: () => crowd, wreckSample: () => [wreck] };
    begin.later(scene, { fx, game: { units: [{ type: 'infantry', owner: 'player' }], buildings: [] }, air: true, buildings: new Map() });
    run(50);
    assert.equal(warmed(r, men.material).early, true);
    assert.equal(warmed(r, wreck.material), undefined);
    const inset = new THREE.Scene(); inset.fog = new THREE.FogExp2(0, 0); inset.add(crowd);
    run(20, inset);
    assert.equal(warmed(r, wreck.material).scene, inset);
    assert.equal(men.visible, false);
    assert.equal(wreck.visible, false);
  });

  it('leaves the command view alone', () => {
    const { r, scene, fx, begin, run } = world();
    let asked = 0;
    const crowd = new THREE.Group();
    D.CmdUnits = { group: () => crowd, wreckSample: () => { asked++; return null; } };
    D.FPHaboob = { textures: () => { asked++; return null; } };
    begin.later(scene, { fx, game: { units: [] }, over: {} });
    const other = new THREE.Scene(); other.add(crowd);
    run(30); run(10, other);
    assert.equal(asked, 0);
  });

  it('sends a storm picture up in bands and finishes it at once if it is drawn early', async () => {
    const { r, scene, fx, begin, run } = world();
    const keep = [globalThis.fetch, globalThis.createImageBitmap];
    let closed = 0, asked = null;
    globalThis.fetch = async () => ({ ok: true, blob: async () => ({}) });
    globalThis.createImageBitmap = async (b, o) => ((asked = o), { width: 4096, height: 1024, close: () => closed++ });
    try {
      const t = new THREE.Texture({ src: 'http://x/assets/fp/pano_storm.jpg', naturalWidth: 4096, naturalHeight: 1024, width: 4096, height: 1024 });
      t.name = 'deck'; t.needsUpdate = true;
      D.FPThunder = { deck: () => t };
      begin.later(scene, { fx, game: { units: [], buildings: [] }, air: true, buildings: new Map() });
      for (let i = 0; i < 90 && !r.calls.some((c) => c[0] === 'sub'); i++) { run(1); await new Promise((q) => setImmediate(q)); }
      assert.equal(asked.imageOrientation, 'flipY');
      assert.deepEqual(r.calls[0], ['alloc', 'deck']);
      assert.equal(r.calls.filter((c) => c[0] === 'sub').length, 1);
      assert.equal(t.source.dataReady, true);
      assert.equal(t.flipY, true);
      scene.add(mesh(new THREE.ShaderMaterial({ uniforms: { deck: { value: t } } })));
      run(1);
      assert.equal(r.calls.filter((c) => c[0] === 'sub').reduce((a, c) => a + c[2], 0), 1024);
      assert.deepEqual(r.calls[r.calls.length - 1], ['mip']);
      assert.equal(closed, 1);
    } finally { [globalThis.fetch, globalThis.createImageBitmap] = keep; }
  });

  it('waits for programs linked while another was freed', () => {
    const { scene, fx } = world();
    const old = { program: {}, isReady: () => true, getUniforms: () => ({}) };
    let early = 0;
    const men = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    men.visible = false;
    D.AirMen = { standIn: () => men };
    const r2 = fake();
    const inner = r2.renderBufferDirect;
    r2.info.programs.push(old);
    r2.renderBufferDirect = (cam, sc, g, m, o, gr) => {
      const all = r2.info.programs;
      if (m === men.material && all[0] === old) { all.pop(); try { inner(cam, sc, g, m, o, gr); } finally { all[0].isReady = () => false; } return; }
      if (m === men.material && !D.FPPrelink.walking) early++;
      return inner(cam, sc, g, m, o, gr);
    };
    const b2 = D.FPPrelink.install(THREE, r2);
    b2();
    b2.later(scene, { fx, game: { units: [{ type: 'infantry', owner: 'player' }], buildings: [] }, air: true, buildings: new Map() });
    const cam = new THREE.PerspectiveCamera();
    for (let i = 0; i < 60; i++) r2.render(scene, cam);
    assert.equal(r2.log.length, 1);
    assert.equal(early, 0);
  });

  it('builds every vehicle on order ahead, even past the limit for guesses', () => {
    const W = D.FPWW1, P = D.Pilot, have = new Set();
    D.FPWW1 = { has: () => true };
    D.Pilot = { canPilot: () => true };
    D.FPModels = { hasUnit: (t, o, p) => have.has(t + p) || (t[0] === 'g' && !p), prepareUnit: (t, o, p) => (have.add(t + p), true) };
    try {
      const { fx, scene, begin, run } = world();
      const game = { units: Array.from({ length: 9 }, (_, i) => ({ type: 'g' + i, owner: 'player', x: i, y: 0 })), buildings: [] };
      begin.later(scene, { fx, game, ground: true });
      run(500);
      assert.equal(have.size, 6);
      game.buildings.push({ type: 'heavyFactory', owner: 'enemy', hp: 10, buildProgress: 1, buildQueue: [{ type: 'combatTank' }, { type: 'mcv' }] });
      run(200);
      assert.ok(have.has('combatTankfalse') && have.has('mcvfalse'));
      assert.equal(have.size, 8);
    } finally { D.FPWW1 = W; D.Pilot = P; }
  });

  it('gets soldiers ready once a barracks goes up in a game begun without them', () => {
    const { r, fx, scene, begin, run } = world();
    const man = mesh();
    D.FPWW1 = D.FPWW1 || { has: () => false };
    D.FPModels = { hasUnit: () => true, prepareUnit: () => true };
    D.FPSoldiers = { rig: () => ({ model: man }) };
    const game = { units: [], buildings: [] };
    begin.later(scene, { fx, game, ground: true });
    run(60);
    assert.equal(warmed(r, man.material), undefined);
    game.buildings.push({ type: 'barracks', owner: 'player', hp: 10, buildProgress: 0.1, buildQueue: [] });
    run(80);
    assert.equal(warmed(r, man.material).early, true);
  });

  it('works ahead on wrecks, ruins and fittings in the ground view only', () => {
    const asked = [];
    let forgot = 0;
    D.FPHulk = { ready: (o, id) => asked.includes('hulk' + id), prepare: (T, o, id) => (asked.push('hulk' + id), true), forget: () => forgot++ };
    D.FPRuins = { prepare: (T, v) => (asked.includes('ruin' + v.id) || asked.push('ruin' + v.id), true) };
    D.FPDress = { prepare: (T, b) => (asked.push('dress' + b.id), true), forget: () => forgot++ };
    const { fx, scene, begin, run } = world();
    const units = new Map(), buildings = new Map(), game = { units: [], buildings: [] };
    const tank = (id, x, hp, driven) => { const obj = new THREE.Group(); obj.userData.nation = 'usa'; obj.position.x = x; scene.add(obj); units.set(id, { u: { id, hp, hpMax: 100 }, obj, driven }); };
    const house = (id, hp, buildProgress) => { const obj = new THREE.Group(); obj.position.x = 40; scene.add(obj); buildings.set(id, { id, obj, dress: null }); game.buildings.push({ id, type: 'refinery', hp, hpMax: 100, buildProgress }); };
    tank(1, 20, 100); tank(2, 100, 20); tank(3, 900, 20); tank(4, 0, 20, true);
    house(5, 100, 1); house(6, 30, 1); house(7, 50, 0.5);
    begin.later(scene, { fx, game, air: true, buildings, units });
    run(80);
    assert.deepEqual(asked, []);
    begin();
    begin.later(scene, { fx, game, ground: true, buildings, units });
    run(120);
    assert.deepEqual([...asked].sort(), ['dress7', 'hulk1', 'hulk2', 'ruin6']);
    assert.ok(asked.indexOf('hulk2') < asked.indexOf('hulk1'), 'the most damaged first');
    begin();
    assert.equal(forgot, 2);
  });

  it('compiles the painted numbers of tanks ahead in flight', () => {
    const { r, scene, fx, begin, run } = world();
    const crowd = new THREE.Group(), nums = new THREE.InstancedMesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial(), 8);
    nums.name = 'numbers'; nums.visible = false; crowd.add(nums); scene.add(crowd);
    D.CmdUnits = { group: () => crowd };
    begin.later(scene, { fx, game: { units: [], buildings: [] }, air: true, buildings: new Map() });
    run(50);
    assert.equal(warmed(r, nums.material).early, true);
    assert.equal(nums.visible, false);
  });
});
