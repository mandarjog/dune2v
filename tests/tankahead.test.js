'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const D = globalThis.Dune2;
let THREE;
const file = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
function load(...names) {
  for (const f of names) { delete require.cache[require.resolve(file(f))]; require(file(f)); }
}

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPRain = { wetU: {}, wetGLSL: '' };
  load('terrain', 'prelink', 'foresee');
});

function makeMap(shift = 0) {
  const T = D.config.terrain, w = 20, h = 20, tiles = [], spiceAmount = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = x < 4 && y < 4 ? T.CLIFF : x < 10 + shift ? T.ROCK : x > 14 ? T.SPICE : y > 16 ? T.DUNE : T.SAND;
    tiles.push(t);
    spiceAmount.push(t === T.SPICE ? 400 : 0);
  }
  return D.Map.createFromDef({ width: w, height: h, tiles, spiceAmount });
}
const digest = (a) => crypto.createHash('sha1').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
const snapshot = (t) => t.group.children.map((c) => ({
  name: c.name, attrs: Object.fromEntries(Object.entries(c.geometry.attributes).map(([k, a]) => [k, digest(a.array)])),
  inst: c.instanceMatrix ? digest(c.instanceMatrix.array) : null,
}));

/** A renderer that chooses programs as three.js does: unlit materials keep the first one. */
function fake(near) {
  const props = new Map(), log = [], rt = new THREE.WebGLRenderTarget(4, 4);
  let target = null;
  const r = {
    log, rt, autoClear: true,
    extensions: { has: () => true },
    capabilities: { maxTextureSize: 8192 },
    info: { programs: [] },
    shadowMap: { autoUpdate: true, needsUpdate: false },
    properties: { get: (o) => { if (!props.has(o)) props.set(o, {}); return props.get(o); } },
    getRenderTarget: () => target,
    setRenderTarget(t) { target = t; },
    compile() {},
    initTexture(t) { r.properties.get(t).__webglTexture = {}; },
    renderBufferDirect(cam, scene, g, m) {
      const p = r.properties.get(m), key = near.visible ? 'tank' : 'cmd', lit = !!m.isMeshStandardMaterial;
      if (p.__version !== m.version || (lit && p.lightsStateVersion !== key)) {
        p.__version = m.version;
        p.programs = p.programs || new Map();
        if (!p.programs.get(key)) {
          let q = Map.prototype.get.call(p.programs, key);
          if (q) q.usedTimes++;
          else { q = { key, program: {}, usedTimes: 1, isReady: () => true, getUniforms: () => { if (r.asked) r.asked.push(q); return {}; } }; r.info.programs.push(q); log.push({ m, key, early: D.FPPrelink.walking }); }
          p.programs.set(key, q);
          p.uniforms = { key };
          m.onBeforeCompile({ uniforms: p.uniforms, key, vertexShader: '', fragmentShader: '' });
        }
        p.currentProgram = p.programs.get(key);
        p.lightsStateVersion = key;
      }
      p.currentProgram.getUniforms();
    },
    render(scene, cam) {
      scene.traverseVisible((o) => { if (o.isMesh) r.renderBufferDirect(cam, scene, o.geometry, scene.overrideMaterial || o.material, o, null); });
    },
  };
  return r;
}

function world() {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera();
  scene.fog = new THREE.FogExp2(0, 0);
  const sun = new THREE.DirectionalLight(), near = new THREE.DirectionalLight();
  near.visible = false;
  near.shadow.autoUpdate = false;
  const box = (m) => new THREE.Mesh(new THREE.BoxGeometry(), m);
  const wall = new THREE.MeshStandardMaterial(), glow = new THREE.MeshBasicMaterial(), skyM = new THREE.ShaderMaterial();
  const sky = box(skyM), horizon = box(new THREE.ShaderMaterial()), weather = new THREE.Group(), fx = new THREE.Group(), bld = new THREE.Group();
  sky.visible = horizon.visible = false;
  const rain = box(new THREE.ShaderMaterial());
  rain.visible = false;
  weather.add(rain);
  bld.add(box(wall), box(glow));
  scene.add(sun, near, sky, horizon, weather, fx, bld);
  const r = fake(near), begin = D.FPPrelink.install(THREE, r);
  begin();
  r.render(scene, cam);
  const S = {
    THREE, scene, camera: cam, renderer: r, sun, composer: { readBuffer: r.rt }, backdrop: { sky, horizon }, weather: { group: weather }, fx: { group: fx },
    ao: { normalMaterial: new THREE.MeshNormalMaterial(), gtaoMaterial: new THREE.ShaderMaterial(), fsQuad: { _mesh: box(new THREE.ShaderMaterial()) } },
    units: new Map(), buildings: new Map([[1, { obj: bld }]]),
  };
  const A = { link: begin.ahead, near, cabin: { mesh: box(new THREE.MeshBasicMaterial()), load: () => Promise.resolve(null) }, ring: box(new THREE.MeshBasicMaterial()), ringMat: new THREE.MeshBasicMaterial(), ringGeo: new THREE.PlaneGeometry() };
  D.FP = { command: { ahead: () => A } };
  const made = new Set(), left = new Map();
  D.FPWW1 = { has: (t) => t === 'combatTank' || t === 'quad', prepareNumbers: () => true };
  D.FPModels = {
    hasUnit: (t, o, p) => made.has(t + o + p),
    prepareUnit: (t, o, p) => { const k = t + o + p, n = (left.get(k) || 3) - 1; left.set(k, n); if (n > 0) return false; made.add(k); return true; },
    unit: () => { Math.random(); return box(new THREE.MeshStandardMaterial()); },
    prepareNumbers: () => true,
  };
  D.Pilot = { available: () => true, canPilot: (g, u) => u.owner === 'player' };
  const game = { map: makeMap(), units: [{ id: 2, type: 'combatTank', owner: 'player', hp: 5 }, { id: 3, type: 'quad', owner: 'enemy', hp: 5 }], buildings: [{ id: 1, type: 'windtrap', owner: 'player', hp: 5, buildProgress: 1, tileW: 2, tileH: 2 }] };
  const run = (n, from = 1) => { for (let i = 0; i < n; i++) D.FPTankAhead.tend(S, game, from + i); };
  return { S, A, r, scene, cam, game, run, wall, glow, skyM, rain, near, made, begin, bld };
}

beforeEach(() => {
  for (const k of ['CmdUnits', 'AirMen', 'AirRoofs', 'AirAhead', 'FPRuins', 'FPThunder', 'FPHaboob', 'FPSoldiers', 'FPSoldierKit', 'Worms', 'FPDrench', 'FPHulk', 'FPDress', 'FPBuildSite', 'FPDetail', 'FPAftermath', 'FPSite', 'FPHullForm', 'FPGather', 'FPScatter', 'FPFooting', 'FPBlastFire', 'FPGunfire', 'FPPlume', 'FPDustTrail']) delete D[k];
  load('prelink', 'tankahead', 'foresee');
});

describe('preparing the first tank entry', () => {
  it('is loaded right after foresee.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const tags = [...html.matchAll(/js\/fp\/([\w-]+)\.js/g)].map((m) => m[1]);
    assert.equal(tags[tags.indexOf('foresee') + 1], 'tankahead');
  });

  it('leaves the first frames of the command view alone', () => {
    const w = world(), n = w.r.log.length;
    w.run(D.FPTankAhead.START - 1);
    assert.equal(w.r.log.length, n);
    assert.equal(D.FPTankAhead.stats.slices, 0);
  });

  it('links the ground view shaders without waiting for them', () => {
    const w = world(), n = w.r.log.length;
    w.run(400);
    const st = D.FPTankAhead.stats;
    assert.deepEqual(st.errors, []);
    assert.ok(st.done);
    const made = w.r.log.slice(n);
    assert.ok(made.length > 5);
    assert.ok(made.every((e) => e.early));
    for (const m of [w.wall, w.glow, w.skyM, w.rain.material]) assert.ok(made.some((e) => e.m === m && e.key === 'tank'));
    assert.equal(st.models, 3);
    assert.ok(st.terrain);
  });

  it('leaves the command view drawing as before', () => {
    const w = world(), props = (m) => w.r.properties.get(m);
    const was = [props(w.wall).currentProgram, props(w.glow).currentProgram], kids = w.scene.children.slice(), v = w.glow.version;
    w.run(400);
    assert.equal(props(w.wall).currentProgram, was[0]);
    assert.equal(props(w.glow).currentProgram, was[1]);
    assert.equal(w.glow.version, v);
    assert.equal(props(w.skyM).currentProgram, undefined);
    assert.equal(w.near.visible, false);
    assert.equal(w.S.backdrop.sky.visible, false);
    assert.equal(w.r.getRenderTarget(), null);
    assert.equal(w.r.autoClear, true);
    assert.equal(w.r.shadowMap.autoUpdate, true);
    assert.equal(w.scene.overrideMaterial, null);
    assert.deepEqual(w.scene.children, kids);
    // A flight that draws the sky first still gets its own program.
    w.S.backdrop.sky.visible = true;
    w.r.render(w.scene, w.cam);
    assert.equal(props(w.skyM).currentProgram.key, 'cmd');
    assert.equal(props(w.glow).currentProgram, was[1]);
  });

  it('sets up the uniforms of the tank view at its first draw', () => {
    const w = world(), p = w.r.properties.get(w.wall), was = p.uniforms, calls = [];
    w.wall.onBeforeCompile = (sh) => calls.push(sh.key);
    w.run(400);
    assert.equal(p.uniforms, was);
    const n = calls.length, links = w.r.log.length;
    w.near.visible = true;
    w.r.render(w.scene, w.cam);
    assert.equal(calls.length, n + 1);
    assert.equal(p.uniforms.key, 'tank');
    assert.equal(p.currentProgram.key, 'tank');
    assert.equal(p.currentProgram.usedTimes, 1);
    assert.equal(w.r.log.filter((e) => e.m === w.wall).length, 2);
    assert.ok(w.r.log.length >= links);
  });

  it('shows dust loaded ahead only once the game asks for it', async () => {
    const w = world(), tex = new THREE.Texture({ width: 4, height: 4 });
    tex.needsUpdate = true;
    let asked = false, got = null;
    D.FPDustTrail = { load() { asked = true; got = tex; }, get asked() { return asked; }, get tex() { return got; } };
    w.run(400);
    assert.ok(asked);
    assert.equal(D.FPDustTrail.tex, null);
    assert.ok(w.r.properties.get(tex).__webglTexture);
    D.FPTankAhead.enter(w.game);
    D.FPDustTrail.load(THREE);
    assert.equal(D.FPDustTrail.tex, null);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(D.FPDustTrail.tex, tex);
  });

  it('looks up uniforms only while no link of anyone is under way', () => {
    const w = world();
    let other = true, ours = true;
    const flight = { key: 'air', program: {}, usedTimes: 1, isReady: () => other, getUniforms: () => ({}) };
    w.r.info.programs.push(flight);
    const push = w.r.info.programs.push;
    w.r.info.programs.push = function (p) { p.isReady = () => ours; return push.call(this, p); };
    w.r.asked = [];
    ours = false;
    w.run(40);
    const n = D.FPTankAhead.stats.links;
    assert.ok(n > 0 && n <= 6);
    assert.equal(w.r.asked.length, 0);
    assert.ok(D.FPTankAhead.linking());
    ours = true;
    other = false;
    w.run(20, 41);
    assert.equal(w.r.asked.length, 0, 'waits for the links of the flight');
    assert.equal(D.FPTankAhead.stats.links, n, 'gives way to them');
    other = true;
    D.FPTankAhead.prepareLookups(w.S, w.game);
    assert.ok(w.r.asked.length > 0);
    w.run(400, 61);
    assert.ok(D.FPTankAhead.stats.done);
    assert.equal(D.FPTankAhead.linking(), false);
  });

  it('hands uniforms not looked up yet to the entry', () => {
    const w = world();
    let other = true, handed = null;
    w.r.info.programs.push({ key: 'air', program: {}, usedTimes: 1, isReady: () => other, getUniforms: () => ({}) });
    const hand = w.A.link.hand;
    w.A.link.hand = (list) => { handed = list; hand(list); };
    w.run(16);
    other = false;
    w.run(10, 17);
    const n = D.FPTankAhead.stats.links;
    assert.ok(n > 0);
    D.FPTankAhead.enter(w.game);
    assert.ok(handed.length > 0 && handed.length <= n);
    assert.equal(D.FPTankAhead.linking(), false);
  });

  it('leaves pictures not sent yet to the usual path at an early entry', () => {
    const w = world(), tex = new THREE.DataTexture(new Uint8Array(16), 2, 2);
    tex.needsUpdate = true;
    w.A.link.fetch(tex);
    assert.equal(w.A.link.sending(), true);
    w.A.link.hand([]);
    assert.equal(w.A.link.sending(), false);
    assert.equal(w.A.link.coming(), false);
    w.A.link.fetch(tex);
    assert.equal(w.A.link.sending(), true, 'free to be queued again');
    w.A.link.hand([]);
    w.A.link.send();
    assert.equal(w.r.properties.get(tex).__webglTexture, undefined);
  });

  it('gives way to a long frame of flight preparation', () => {
    const w = world();
    D.FPTankAhead.tend(w.S, w.game, D.FPTankAhead.START + 1, 20);
    assert.equal(D.FPTankAhead.stats.slices, 0);
  });

  it('draws nothing from the game random stream and changes no unit', () => {
    const w = world(), r0 = Math.random, before = JSON.stringify(w.game.units);
    let drawn = 0;
    Math.random = () => { drawn++; return 0.5; };
    try { w.run(300); } finally { Math.random = r0; }
    assert.equal(drawn, 0);
    assert.equal(JSON.stringify(w.game.units), before);
  });

  it('stops at entry and keeps what it has done', () => {
    const w = world();
    w.run(20);
    D.FPTankAhead.enter(w.game);
    const n = w.r.log.length;
    w.run(200);
    assert.equal(w.r.log.length, n);
    assert.equal(D.FPTankAhead.busy(), false);
    assert.deepEqual(snapshot(D.FPTerrain.reuse(THREE, w.game.map)), snapshot(D.FPTerrain.build(THREE, w.game.map)));
  });

  it('carries on after a flight', () => {
    const w = world();
    w.run(25);
    w.begin();
    w.run(400);
    assert.ok(D.FPTankAhead.stats.done);
  });

  it('stays out of multiplayer and can be switched off', () => {
    const w = world();
    w.game.multiplayer = true;
    w.run(50);
    assert.equal(D.FPTankAhead.stats.slices, 0);
    w.game.multiplayer = false;
    D.FPTankAhead.off = true;
    w.run(50);
    assert.equal(D.FPTankAhead.stats.slices, 0);
  });

  it('goes on when one chore fails', () => {
    const w = world();
    D.FPModels.prepareUnit = () => { throw new Error('no'); };
    w.run(400);
    assert.ok(D.FPTankAhead.stats.failed > 0);
    assert.ok(D.FPTankAhead.stats.terrain);
    assert.equal(w.near.visible, false);
  });
});

describe('terrain built in slices', () => {
  it('matches a build in one go', () => {
    const map = makeMap();
    let n = 0, t = null;
    while (!(t = D.FPTerrain.prepare(THREE, map, 0))) n++;
    assert.ok(n > 10);
    assert.equal(D.FPTerrain.reuse(THREE, map), t);
    assert.deepEqual(snapshot(t), snapshot(D.FPTerrain.build(THREE, map)));
  });

  it('finishes on the spot when needed early and takes in harvested spice', () => {
    const map = makeMap();
    for (let i = 0; i < 8; i++) D.FPTerrain.prepare(THREE, map, 0);
    for (let i = 0; i < map.tiles.length; i++) if (map.tiles[i] === D.config.terrain.SPICE) { map.tiles[i] = D.config.terrain.SAND; map.spiceAmount[i] = 0; }
    assert.deepEqual(snapshot(D.FPTerrain.reuse(THREE, map)), snapshot(D.FPTerrain.build(THREE, map)));
  });

  it('drops work for another map', () => {
    const a = makeMap(), b = makeMap(3);
    for (let i = 0; i < 5; i++) D.FPTerrain.prepare(THREE, a, 0);
    assert.deepEqual(snapshot(D.FPTerrain.reuse(THREE, b)), snapshot(D.FPTerrain.build(THREE, b)));
  });
});

describe('ground bakes without timers', () => {
  it('bake craters in slices and start no timer', () => {
    load('craters');
    const shared = {};
    for (const k of ['sunK', 'fogDen', 'sunDir', 'overhead', 'shade0', 'shade1', 'shadeM0', 'shadeM1', 'shadeK']) shared[k] = { value: 0 };
    const g = new THREE.Group(), C = D.FPCraters.create(THREE, g, shared, null);
    const st = global.setTimeout;
    let timers = 0, n = 0;
    global.setTimeout = (...a) => { timers++; return st(...a); };
    try { while (!C.prepareAhead(0)) n++; } finally { global.setTimeout = st; }
    assert.equal(timers, 0);
    assert.ok(n > 5);
    assert.ok(C.ready);
    assert.equal(D.FPCraters.prepareSlice(1), true);
    const U = g.getObjectByName('craters').material.uniforms;
    const job = D.FPCraters.bake();
    let s;
    do s = job.next(); while (!s.done);
    assert.equal(digest(U.relief.value.image.data), digest(s.value[0]));
  });
});
