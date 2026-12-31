'use strict';
// One-off work kept out of the frames of the tank view, with the same result.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const src = {};
const read = (f) => src[f] || (src[f] = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', f + '.js'), 'utf8'));
// The real bakes are compared once. The fallbacks are checked on a cheap bake.
let cheap = false;
const bakeSrc = (f) => (cheap && BAKES.includes(f) ? read(f).replace(/function\* bake\(\) \{/, 'function* bake() { yield; yield; return Array.from({ length: ' + { craters: 4, blastmark: 2, burnground: 3, ruts: 4 }[f] + ' }, (x, i) => new Uint8Array(64).fill(i + 1)); }\nfunction* whole() {') : read(f));
const load = (f) => vm.runInThisContext(bakeSrc(f), { filename: f + '.js' });
const D = globalThis.Dune2;
let THREE, geo, mats, names, offsets, parents, plain, rifleGeo;
const UNIFORM = { usa: { helmet: '#4e4a38', kind: 'brodie', rifle: 1.1 }, ger: { helmet: '#4b4e48', kind: 'stahl', rifle: 1.25 }, uk: { helmet: '#55524a', kind: 'brodie', rifle: 1.13 } };
const NATION = { player: 'usa', enemy: 'ger', third: 'uk' };
const BAKES = ['craters', 'blastmark', 'burnground', 'ruts'];
const sha = (a) => crypto.createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
let draws = 0;
const st0 = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => { const t = st0(f, ms, ...a); t.unref(); return t; };
const counted = (fn) => { const r = Math.random; draws = 0; Math.random = () => { draws++; return r(); }; try { return fn(); } finally { Math.random = r; } };

// A worker in the same realm, run when the test says so.
let workers = [], blob = '';
function fakeWorkers(opt = {}) {
  workers = [];
  globalThis.Blob = class { constructor(p) { this.src = p.join(''); } };
  globalThis.URL.createObjectURL = (b) => { blob = b.src; return 'blob:1'; };
  globalThis.URL.revokeObjectURL = () => {};
  globalThis.document = { getElementsByTagName: () => BAKES.map((b) => ({ src: 'http://x/js/fp/' + b + '.js?v=1' })) };
  globalThis.Worker = class {
    constructor() { if (opt.throws) throw new Error('no workers'); this.jobs = []; workers.push(this); }
    postMessage(j) { this.jobs = j; }
    terminate() { this.gone = true; }
    run() {
      const ctx = { Uint8Array, Float32Array, Float64Array, Int32Array, Uint16Array, Uint32Array, Int16Array, Int8Array, ArrayBuffer, console, performance, URLSearchParams, setTimeout, clearTimeout };
      ctx.self = ctx; ctx.postMessage = (data) => { if (!this.gone) this.onmessage({ data }); };
      ctx.importScripts = (u) => { const n = u.split('?')[0].split('/').pop(); vm.runInContext((opt.edit || ((s) => s))(bakeSrc(n.replace('.js', ''))), ctx); };
      vm.createContext(ctx);
      vm.runInContext(blob, ctx);
      ctx.self.onmessage({ data: this.jobs });
    }
  };
}
const runAll = () => { for (const w of workers.slice()) w.run(); };
function ground() {
  for (const f of BAKES) load(f);
  load('tankease');
  load('effects');
  const fx = D.FPEffects.create(THREE, new THREE.Scene());
  fx.setView(new THREE.PerspectiveCamera(), () => 0, () => 'sand');
  return fx;
}
function maps(fx) {
  const out = {};
  fx.group.traverse((o) => { const U = o.material && o.material.uniforms; if (!U) return; for (const k of ['rA', 'rB', 'rM', 'rK', 'relief', 'info', 'hor0', 'hor1', 'bmA', 'bmB', 'bgRelief', 'bgInfo', 'bgCrumb']) if (U[k] && U[k].value && U[k].value.image) out[k] = sha(U[k].value.image.data); });
  return out;
}
function ask(fx) { const B = fx.kept.bakes; B.craters.prepare(); B.ruts.prepare(); }
function finish() { let n = 0; for (const m of [D.FPRuts, D.FPCraters, D.FPBurnGround]) while (!m.prepareSlice(5000) && n++ < 500); }
function clear() { delete globalThis.Worker; delete globalThis.document; delete globalThis.Blob; delete globalThis.location; }

function glb() {
  const b = fs.readFileSync(path.join(__dirname, '..', 'assets', 'fp', 'soldier_ww1.glb'));
  const jl = b.readUInt32LE(12), J = JSON.parse(b.slice(20, 20 + jl).toString()), bin = b.slice(28 + jl);
  const T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array, 5121: Uint8Array }, N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const acc = (i) => {
    const a = J.accessors[i], v = J.bufferViews[a.bufferView], C = T[a.componentType], n = N[a.type], st = v.byteStride || n * C.BYTES_PER_ELEMENT;
    const off = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0), o = new C(a.count * n);
    for (let k = 0; k < a.count; k++) o.set(new C(bin.buffer.slice(off + k * st, off + k * st + n * C.BYTES_PER_ELEMENT)), k * n);
    return o;
  };
  const p = J.meshes[0].primitives[0];
  return { J, pos: acc(p.attributes.POSITION), nor: acc(p.attributes.NORMAL), uv: acc(p.attributes.TEXCOORD_0), si: acc(p.attributes.JOINTS_0), sw: acc(p.attributes.WEIGHTS_0), idx: acc(p.indices) };
}

function body(owner) {
  const model = new THREE.Group(), bones = names.map((n, i) => { const b = new THREE.Bone(); b.name = n; b.position.set(...offsets[i]); return b; });
  bones.forEach((b, i) => (parents[i] < 0 ? model : bones[parents[i]]).add(b));
  model.updateMatrixWorld(true);
  const mesh = new THREE.SkinnedMesh(geo, mats[NATION[owner]]);
  mesh.name = 'soldierBody'; model.add(mesh); mesh.bind(new THREE.Skeleton(bones));
  const rifle = new THREE.Mesh(rifleGeo, plain); rifle.name = 'rifle'; bones[names.indexOf('RightHand')].add(rifle);
  const helm = new THREE.Mesh(rifleGeo, plain); helm.name = 'helmet'; bones[names.indexOf('Head')].add(helm);
  model.rotation.y = Math.PI;
  return { model, mesh, rifle, helm, bones };
}


before(async () => {
  for (const f of ['soldierkit', 'grip', 'soldiers', 'farfolk', 'lain']) load(f);
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    const g = glb(), joints = g.J.skins[0].joints;
    names = joints.map((i) => g.J.nodes[i].name);
    offsets = joints.map((i) => g.J.nodes[i].translation || [0, 0, 0]);
    parents = joints.map((i) => joints.findIndex((j) => (g.J.nodes[j].children || []).includes(i)));
    const n = g.pos.length / 3, idx = [];
    for (let t = 0; t < g.idx.length; t += 3) {
      const tri = [g.idx[t], g.idx[t + 1], g.idx[t + 2]];
      const old = (i) => { const x = Math.abs(g.pos[i * 3]), y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2] - 0.04; return y > 1.65 || (y > 1.555 && (x > 0.1 || z > 0.14)) || (y > 1.565 && z < -0.1) || (y > 1.61 && x > 0.097); };
      if (!tri.some(old)) idx.push(...tri);
    }
    idx.length = Math.min(idx.length, D.FPFarFolk.SOURCE);
    while (idx.length < D.FPFarFolk.SOURCE) idx.push(0, 1, 2);
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(Uint16Array.from(g.si), 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(g.sw, 4));
    const reg = new Float32Array(n * 4), kit = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      let arm = 0;
      for (let c = 0; c < 4; c++) if (/Arm|Hand/.test(names[g.si[i * 4 + c]])) arm += g.sw[i * 4 + c];
      reg.set([0, 1, g.pos[i * 3 + 2] < -0.12 ? 1 : 0, 0], i * 4);
      kit.set([arm, 1, 0, 0.3], i * 4);
    }
    geo.setAttribute('region', new THREE.BufferAttribute(reg, 4));
    geo.setAttribute('kit', new THREE.BufferAttribute(kit, 4));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const merge = (list) => {
      const o = new THREE.BufferGeometry();
      for (const k of Object.keys(list[0].attributes)) {
        const n = list.reduce((q, l) => q + l.attributes[k].array.length, 0), out = new Float32Array(n);
        let at = 0;
        for (const l of list) { out.set(l.attributes[k].array, at); at += l.attributes[k].array.length; }
        o.setAttribute(k, new THREE.BufferAttribute(out, list[0].attributes[k].itemSize));
      }
      return o;
    };
    D.FPAssets = { tex: { kitfold: { nor: {} }, kitcloth: { arm: {} }, kitwear: { arm: {} } }, mergeGeometries: merge };
    D.FPArmor = { send: (r, m, k, v) => { if (broken) throw new Error('forced'); sent[k] = v.toArray(); } };
    D.FPWW1 = { nationOf: (o) => NATION[o] };
    D.FPGrip.init(THREE);
    D.FPSoldiers.rig = (o) => ({ model: body(o).model, geo });
    D.FPSoldiers.create = (o) => {
      const b = body(o), holder = new THREE.Group(), shade = new THREE.Object3D();
      holder.add(b.model, shade);
      D.FPSoldierKit.dress(b.model, NATION[o], UNIFORM[NATION[o]], 'infantry', 0);
      const s = { holder, model: b.model, body: b.mesh, rifle: b.rifle, helm: b.helm, bones: b.bones, shade, cur: 'carry', still: 0, actions: {} };
      D.FPGrip.add(s, 1.1);
      return s;
    };

  load('kitbag'); load('headgear');
  D.FPSoldierKit.init(THREE, geo, names.map((name) => ({ name })));
    mats = {};
    for (const nat of Object.values(NATION)) {
      const m = new THREE.MeshStandardMaterial();
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 region; varying vec4 vR; varying vec3 vRest; varying vec3 vRN;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = region; vRest = position; vRN = normal;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(o, earth, dirt);');
      };
      mats[nat] = D.FPSoldierKit.body(m, nat, 0, [1, 1, 1, 1, 1, 1]);
    }
    const hm = new THREE.MeshStandardMaterial({ vertexColors: true });
    hm.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vK;');
    };
    plain = D.FPSoldierKit.kit(hm, true);
    D.FPSoldierKit.kit(new THREE.MeshStandardMaterial({ vertexColors: true }), false);
    rifleGeo = D.FPSoldierKit.tag(new THREE.BoxGeometry(0.05, 0.05, 1));

  D.FPGrip.off = true;
  D.FPAssets.tex.drock = D.FPAssets.tex.dsand = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
  load('aftermath');
});
after(clear);

describe('ground bakes on another thread', () => {
  let want, wantDraws;
  it('does nothing without a worker', () => {
    clear();
    const fx = ground();
    assert.equal(D.FPTankEase.busy(), false);
    assert.deepEqual(D.FPTankEase.stats.bakes, {});
    ask(fx);
    counted(finish);
    wantDraws = draws;
    want = maps(fx);
    for (const k of ['relief', 'bgRelief', 'rA', 'bmA']) assert.ok(want[k], k);
  });
  it('hands over the same bytes and draws as many ids', () => {
    fakeWorkers();
    const fx = ground(), E = D.FPTankEase;
    assert.equal(E.busy(), true);
    assert.equal(workers.length, 2);
    const was = maps(fx);
    ask(fx);
    assert.equal(D.FPCraters.prepareSlice(5000), false);
    assert.equal(D.FPRuts.prepareSlice(5000), false);
    assert.equal(D.FPBurnGround.prepareSlice(5000, true), false);
    assert.deepEqual(maps(fx), was, 'nothing baked here while the worker is busy');
    counted(runAll);
    assert.equal(draws, 0);
    assert.equal(E.busy(), false);
    assert.ok(workers.every((w) => w.gone));
    counted(() => {
      let n = 0, last = 0;
      while (!E.handOne() && n++ < 20) { assert.ok(E.stats.delivered - last <= 2); last = E.stats.delivered; }
      finish();
    });
    assert.equal(draws, wantDraws);
    assert.equal(E.stats.delivered, 4);
    assert.deepEqual(E.stats.errors, []);
    assert.deepEqual(maps(fx), want);
  });
  it('sends one baked map a frame to the GPU', () => {
    cheap = true;
    clear();
    const f0 = ground();
    ask(f0);
    counted(finish);
    wantDraws = draws;
    want = maps(f0);
    fakeWorkers();
    const fx = ground(), E = D.FPTankEase, props = new Map();
    let sent = 0;
    const r = { properties: { get: (t) => props.get(t) || {} }, initTexture(t) { sent++; props.set(t, { __webglTexture: {} }); } };
    ask(fx);
    runAll();
    let n = 0;
    for (;;) {
      const was = sent, done = E.handOne(r, fx.group);
      assert.ok(sent - was <= 1);
      if (done || n++ > 40) break;
    }
    assert.equal(sent, 13);
    assert.deepEqual(maps(fx), want);
  });
  it('finishes a bake asked for ahead', () => {
    fakeWorkers();
    const fx = ground(), B = fx.kept.bakes;
    assert.equal(B.craters.prepareAhead(2), false);
    assert.equal(B.ruts.prepareAhead(2), false);
    runAll();
    D.FPBurnGround.prepareSlice(5000, true);
    finish();
    assert.deepEqual(maps(fx), want);
  });
  it('bakes here when a mark is needed before the worker is done', () => {
    fakeWorkers();
    const fx = ground(), E = D.FPTankEase, B = fx.kept.bakes;
    ask(fx);
    B.craters.add(300, 300, 3, 0, () => 0);
    assert.equal(E.stats.bakes.craters, 'local');
    runAll();
    finish();
    assert.deepEqual(maps(fx), want);
  });
  it('leaves the exported bake alone', () => {
    fakeWorkers();
    ground();
    runAll();
    assert.equal(D.FPCraters.bake().next().done, false);
    assert.equal(D.FPTankEase.stats.delivered, 0);
  });
  for (const [why, opt, act] of [
    ['a worker error', {}, () => workers.slice().forEach((w) => w.onerror({ preventDefault() {} }))],
    ['bad arrays', {}, () => BAKES.forEach((name) => D.FPTankEase._.receive({ name, out: [1, 2] }))],
    ['another bake', { edit: (s) => s.replace('function* bake() {', 'function* bake() { yield;') }, runAll],
    ['a bake that draws Math.random', { edit: (s) => s.replace('function* bake() {', 'function* bake() { Math.random();') }, runAll],
    ['no worker at all', { throws: true }, () => {}],
  ]) it('bakes here after ' + why, () => {
    fakeWorkers(opt);
    const fx = ground();
    ask(fx);
    act();
    assert.equal(D.FPTankEase.busy(), false);
    assert.equal(D.FPTankEase.bakesReady(), false);
    assert.ok(D.FPTankEase.stats.errors.length);
    counted(finish);
    assert.equal(draws, wantDraws);
    assert.deepEqual(maps(fx), want);
    assert.equal(D.FPTankEase.stats.delivered, 0);
  });
  it('is off with ?tankease=0 and respects the off switches of the bakes', () => {
    fakeWorkers();
    globalThis.location = { search: '?tankease=0' };
    const fx = ground();
    assert.equal(workers.length, 0);
    assert.equal(D.FPTankEase.on(), false);
    ask(fx);
    finish();
    assert.deepEqual(maps(fx), want);
    delete globalThis.location;
    for (const f of BAKES) load(f);
    D.FPBurnGround.off = D.FPBlastMark.off = true;
    load('tankease');
    assert.deepEqual(Object.keys(D.FPTankEase.stats.bakes).sort(), ['craters', 'ruts']);
    runAll();
    D.FPTankEase.off = true;
    assert.equal(D.FPTankEase.bakesReady(), false);
    clear();
  });
});

describe('packs and helmets in slices', () => {
  const kits = () => {
    const k = D.FPKitBag._.kits(), h = crypto.createHash('sha1');
    for (const key of Object.keys(k.kitData)) h.update(key + JSON.stringify(Array.from(k.kitData[key])));
    h.update(JSON.stringify([k.ranges, k.farRanges, k.kitIdx, k.farIdx, D.FPKitBag.stats.nearTris, D.FPKitBag.stats.farTris, D.FPKitBag.stats.prepared]));
    return h.digest('hex');
  };
  const helms = () => {
    const g = D.FPHeadgear._.geos(), h = crypto.createHash('sha1');
    for (const nat of D.FPHeadgear.NATIONS) for (const q of g[nat]) for (const key of Object.keys(q.attributes)) h.update(sha(q.attributes[key].array));
    h.update([D.FPHeadgear.stats.tris, D.FPHeadgear.stats.kb, D.FPHeadgear.stats.prepared].join());
    return h.digest('hex');
  };
  let wantKits, wantHelms;
  const fresh = (off) => {
    clear();
    load('tankease');
    D.FPTankEase.off = off;
    load('kitbag'); load('headgear');
    for (const nat of Object.values(NATION)) {
      const m = new THREE.MeshStandardMaterial();
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 region; varying vec4 vR; varying vec3 vRest; varying vec3 vRN;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = region; vRest = position; vRN = normal;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = mix(o, earth, dirt);');
      };
      mats[nat] = D.FPSoldierKit.body(m, nat, 0, [1, 1, 1, 1, 1, 1]);
    }
    const hm = new THREE.MeshStandardMaterial({ vertexColors: true });
    hm.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vK;');
    };
    plain = D.FPSoldierKit.kit(hm, true);
  };
  it('makes the same kits and helmets', () => {
    fresh(true);
    assert.equal(D.FPKitBag.prepareSlice(THREE, 0), true);
    assert.equal(D.FPHeadgear.prepareSlice(THREE, 0), true);
    assert.ok(D.FPKitBag.stats.prepared > 0 && D.FPHeadgear.stats.prepared > 0, D.FPKitBag.stats.error + D.FPHeadgear.stats.error);
    wantKits = kits(); wantHelms = helms();
    fresh(false);
    let a = 1, b = 1;
    counted(() => {
      while (!D.FPKitBag.prepareSlice(THREE, 0) && a < 500) { a++; assert.equal(D.FPKitBag.stats.prepared, 0); }
      while (!D.FPHeadgear.prepareSlice(THREE, 0) && b < 500) b++;
    });
    assert.equal(draws, 0);
    assert.ok(a > 5 && b > 5 && b < 100, a + ' ' + b);
    assert.equal(kits(), wantKits);
    assert.equal(helms(), wantHelms);
  });
  it('finishes at once when asked halfway', () => {
    fresh(false);
    for (let i = 0; i < 4; i++) { D.FPKitBag.prepareSlice(THREE, 0); D.FPHeadgear.prepareSlice(THREE, 0, 'usa'); }
    assert.equal(kits(), wantKits);
    assert.equal(D.FPHeadgear.prepare(THREE), true);
    assert.equal(helms(), wantHelms);
    assert.equal(D.FPKitBag.prepareSlice(THREE, 0), true);
  });
  it('keeps the off switches', () => {
    fresh(false);
    D.FPKitBag.off = D.FPHeadgear.off = true;
    assert.equal(D.FPKitBag.prepareSlice(THREE, 1), true);
    assert.equal(D.FPHeadgear.prepareSlice(THREE, 1), true);
    assert.equal(D.FPKitBag.stats.prepared + D.FPHeadgear.stats.prepared, 0);
  });
  it('falls back to the whole chore', () => {
    load('tankease');
    let whole = 0;
    const c = D.FPTankEase.chore({ prepareSlice() { throw new Error('x'); } }, THREE, undefined, () => whole++);
    assert.equal(c(1), true);
    assert.equal(whole, 1);
    assert.equal(D.FPTankEase.chore({}, THREE, undefined, () => whole++)(1), true);
    assert.equal(whole, 2);
    D.FPTankEase.off = true;
    assert.equal(D.FPTankEase.chore({ prepareSlice: () => false }, THREE, undefined, () => whole++)(1), true);
    assert.equal(whole, 3);
  });
  it('keeps the slices out of the way of the shader links', () => {
    load('tankease');
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'tankahead.js'), 'utf8');
    const line = src.split('\n').find((l) => l.includes('const sliced ='));
    const J = { gpu: [], cpu: [] }, calls = [];
    const add = (name, fn) => J.gpu.push(() => { fn(); return true; });
    const sliced = new Function('D', 'J', 'THREE', 'add', 'chore', line + ' return sliced;')(D, J, THREE, add, (name, fn) => Object.assign(fn, { chore: name }));
    const m = { prepareSlice: (t, ms, arg) => { calls.push(arg); return true; } };
    sliced('kitbag', m, 'a', () => {});
    sliced('headgear', m, 'b', () => {});
    assert.equal(J.gpu.length, 0);
    assert.deepEqual(calls, []);
    assert.deepEqual(J.cpu.map((c) => c.chore), ['kitbag', 'headgear']);
    J.cpu[0](1); J.cpu[1](1);
    assert.deepEqual(calls, ['a', 'b']);
  });
});

describe('links at entry', () => {
  it('never makes a twin of a lent twin', () => {
    load('tankease'); load('handover');
    const H = D.FPHandover, mat = new THREE.MeshStandardMaterial();
    mat.userData.worn = true; mat.customProgramCacheKey = () => 'worn';
    const o = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    const a = H.warmFit(THREE, o, new Set());
    assert.ok(a);
    o.material = a.material;
    const b = H.warmFit(THREE, o, new Set());
    assert.equal(b.material.customProgramCacheKey(), a.material.customProgramCacheKey());
    assert.doesNotMatch(b.material.customProgramCacheKey(), /-hand-hand/);
    assert.equal(H.sourceOf(a.material), mat);
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    b.material.onBeforeCompile(sh);
    assert.equal(sh.fragmentShader.split('uniform vec2 uHand').length === 2, true);
    const copy = new THREE.MeshStandardMaterial();
    copy.userData.worn = true; copy.customProgramCacheKey = () => 'worn-hand';
    assert.equal(H.warmFit(THREE, new THREE.Mesh(o.geometry, copy), new Set()), null);
    D.FPTankEase.off = true;
    assert.equal(H.sourceOf(a.material), a.material);
    D.FPTankEase.off = false;
  });
  it('queues the occlusion passes once', () => {
    load('tankease');
    const was = D.FP, props = new Map(), rt = {};
    const ao = { fsQuad: { _mesh: new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial()) }, gtaoMaterial: new THREE.ShaderMaterial(), pdMaterial: new THREE.ShaderMaterial(), copyMaterial: new THREE.ShaderMaterial(), blendMaterial: new THREE.ShaderMaterial() };
    D.FP = { debug: () => ({ ao }) };
    const r = { getRenderTarget: () => rt, properties: { get: (m) => props.get(m) || {} } };
    const pass = (q, e, t) => { assert.equal(t, rt); props.set(q.material, { currentProgram: {} }); return [1]; };
    delete D.FPAftermath;
    assert.equal(counted(() => D.FPTankEase.passes(THREE, r, pass)), 4);
    assert.equal(draws, 0);
    assert.equal(D.FPTankEase.passes(THREE, r, pass), 0);
    props.clear();
    assert.equal(D.FPTankEase.passes(THREE, r, () => { throw new Error('x'); }), 0);
    D.FPTankEase.off = true;
    assert.equal(D.FPTankEase.passes(THREE, r, pass), 0);
    D.FP = was;
  });
  it('loads after the bakes and before the effects', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), at = (f) => html.indexOf('js/fp/' + f + '.js');
    for (const f of BAKES) assert.ok(at(f) > 0 && at(f) < at('tankease'), f);
    assert.ok(at('tankease') < at('effects'));
  });
});
