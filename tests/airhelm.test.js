'use strict';
// Each man seen from the ornithopter wears the helmet he wears in the tank view.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const file = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const load = (f) => require(file(f));
for (const f of ['soldierkit', 'grip', 'soldiers', 'farfolk', 'lain']) load(f);
const D = globalThis.Dune2;
let THREE, geo, mats, names, offsets, parents, K, H, A, draws = 0;
const NATION = { player: 'usa', enemy: 'ger', third: 'uk' };
const UNIFORM = {
  usa: { cloth: '#6a6046', helmet: '#4e4a38', pack: '#645e48', web: '#7d7458', legs: [0.95, 0.88, 0.82], boots: 0, kind: 'brodie', rifle: 1.1 },
  ger: { cloth: '#5c6058', helmet: '#4b4e48', pack: '#5a4632', web: '#3e2e22', legs: [0.86, 0.85, 0.9], boots: 1, kind: 'stahl', rifle: 1.25 },
  uk: { cloth: '#72624a', helmet: '#55524a', pack: '#726850', web: '#8c8468', legs: [0.92, 0.88, 0.86], boots: 0, kind: 'brodie', rifle: 1.13 },
};
const counted = (fn) => { const r = Math.random; draws = 0; Math.random = () => { draws++; return r(); }; try { return fn(); } finally { Math.random = r; } };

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

function piece() { const g = new THREE.BoxGeometry(0.2, 0.1, 0.2); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(0.3), 3)); return g; }

function body(owner) {
  const model = new THREE.Group(), bones = names.map((n, i) => { const b = new THREE.Bone(); b.name = n; b.position.set(...offsets[i]); return b; });
  bones.forEach((b, i) => (parents[i] < 0 ? model : bones[parents[i]]).add(b));
  model.updateMatrixWorld(true);
  const mesh = new THREE.SkinnedMesh(geo, mats[NATION[owner]]);
  mesh.name = 'soldierBody'; model.add(mesh); mesh.bind(new THREE.Skeleton(bones));
  const rifle = new THREE.Mesh(piece()); rifle.name = 'rifle'; bones[names.indexOf('RightHand')].add(rifle);
  const helm = new THREE.Mesh(piece()); helm.name = 'helmet'; bones[names.indexOf('Head')].add(helm);
  model.rotation.y = Math.PI;
  return { model, mesh, rifle, bones };
}


function fresh(search = '') {
  delete D.AirKit; delete D.AirHelm;
  for (const f of ['airkit', 'airhelm']) delete require.cache[require.resolve(file(f))];
  globalThis.location = { search };
  try { load('airkit'); load('airhelm'); } finally { delete globalThis.location; }
  return D.AirHelm;
}
// The batches and shaders of airfight.js, without its poses.
function batches() {
  const s = read('js/fp/airfight.js'), from = s.indexOf('  const SKIN = `'), to = s.indexOf('  const canBake');
  const p0 = s.indexOf('  const A4 = [0, 0, 0, 1]'), p1 = s.indexOf('  const BD =');
  const group = new THREE.Group();
  const fn = new Function('D', 'THREE', 'group', 'lib', 'clamp', 'NB', s.slice(from, to).replace('let group = null, eye = null, groundAt = null, frame = 0, clock = 0, open = false;', '') + s.slice(p0, p1) +
    'const W = new THREE.Matrix4(); return { sets, fullSet, lightSet, put, depthMaterial, A4, B4, W };');
  return Object.assign(fn(D, THREE, group, { tex: null }, (v) => (v < 0 ? 0 : v > 1 ? 1 : v), 17), { group });
}
const shader = (m, r = null) => {
  const L = m.isMeshDepthMaterial ? THREE.ShaderLib.depth : THREE.ShaderLib.standard;
  const sh = { vertexShader: L.vertexShader, fragmentShader: L.fragmentShader, uniforms: {} };
  m.onBeforeCompile(sh, r);
  return sh;
};

describe('worn painted steel helmets seen from the ornithopter', () => {
  let B;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    const g = glb(), joints = g.J.skins[0].joints;
    names = joints.map((i) => g.J.nodes[i].name);
    offsets = joints.map((i) => g.J.nodes[i].translation || [0, 0, 0]);
    parents = joints.map((i) => joints.findIndex((j) => (g.J.nodes[j].children || []).includes(i)));
    const n = g.pos.length / 3, idx = [];
    for (let t = 0; t < g.idx.length; t += 3) {
      const tri = [g.idx[t], g.idx[t + 1], g.idx[t + 2]];
      if (!tri.some((i) => g.pos[i * 3 + 1] > 1.6)) idx.push(...tri);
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
      reg.set([0, 1, g.pos[i * 3 + 2] < -0.12 && g.pos[i * 3 + 1] > 0.95 && g.pos[i * 3 + 1] < 1.3 && arm < 0.5 ? 1 : 0, arm > 0.5 ? 1 : 0], i * 4);
      kit.set([arm, 1, 0, 0.3], i * 4);
    }
    geo.setAttribute('region', new THREE.BufferAttribute(reg, 4));
    geo.setAttribute('kit', new THREE.BufferAttribute(kit, 4));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    D.FPAssets = { tex: { kitfold: { nor: {} }, kitcloth: { arm: {} }, kitwear: { arm: {} } } };
    D.FPSoldierKit.init(THREE, geo, names.map((name) => ({ name })));
    D.FPWW1 = { nationOf: (o) => NATION[o] };
    D.FPGrip.init(THREE);
    D.FPSoldiers.rig = (o) => ({ model: body(o).model, geo, map: null, uniform: UNIFORM[NATION[o]] });
    delete D.FPKitBag;
    delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'fp', 'kitbag.js'))];
    load('kitbag'); load('headgear');
    K = D.FPKitBag; H = D.FPHeadgear;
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
    D.FPGrip.off = true;
    assert.equal(K.prepare(THREE), true, K.stats.error);
    load('airmen');
    assert.equal(D.AirMen.prepare(THREE, 'player', Infinity), true);
  });

  beforeEach(() => { H.off = false; H.failed = false; A = fresh(); B = batches(); });
  const squad = (id, n = 3) => ({ id, men: Array.from({ length: n }, () => ({})) });
  const man = { look: [1, 0.9, 0.8, 0.6] };
  const draw = (S, Q) => {
    S.n = 0;
    const col = new THREE.Color(0.5, 0.1, 0.1);
    Q.men.forEach((_, i) => { B.W.makeTranslation(i, 0, 2); B.A4[0] = i; B.A4[1] = i + 1; B.put(S, man, col, 1, 0, 1); assert.equal(A.put(S, Q, i), true); D.AirKit.put(S, Q, i); });
  };
  const frame = (S, Q) => { D.AirKit.begin(THREE); A.begin(THREE); draw(S, Q); D.AirKit.end(); A.end(); };
  const full = (owner = 'player', heavy = false) => B.fullSet({ owner, heavy });
  const quiet = (fn) => { const warn = console.warn; console.warn = () => {}; try { fn(); } finally { console.warn = warn; } };
  const count = (s, r) => (s.match(r) || []).length;
  const plain = (m) => { A.undress(m); const sh = shader(m); A.redress(m); return sh; };

  it('gives each man the helmet he wears in the tank view', () => {
    for (const nat of Object.values(NATION)) {
      const seen = new Set();
      let same = 0;
      for (let id = 1; id < 60; id++) {
        const L = [0, 1, 2].map((i) => A.helmOf(nat, id, i));
        for (const i of [0, 1]) {
          const k = H.lookOf(nat, id, i);
          assert.equal(L[i].helm, k.helm); assert.equal(L[i].name, k.name); assert.equal(L[i].goggles, k.goggles);
        }
        if (L[2].helm === H.lookOf(nat, id, 2).helm) same++;
        assert.equal(new Set(L.map((k) => k.helm)).size, 3, 'mates wear different helmets');
        assert.deepEqual(A.helmOf(nat, id, 2), L[2]);
        for (const k of L) seen.add(k.helm);
      }
      assert.equal(seen.size, 6);
      assert.ok(same > 25);
    }
    assert.equal(A.helmOf('none', 1, 0), null);
  });

  it('packs every helmet into the look of a man and reads it back', () => {
    for (const nat of Object.values(NATION)) for (let helm = 0; helm < 6; helm++) for (let s = 0; s < 32; s++) for (const wear of [0.3, 0.5, 0.7, 1]) {
      const c = A._.code({ nat, helm, seed: (s + 0.5) / 32, wear }), v = Math.fround(1.3 + c);
      const d = A._.decode(v);
      assert.equal(d.helm, helm); assert.equal(d.nat, nat); assert.equal(d.seed, s);
      assert.ok(Math.abs(v - c - 1.3) < 0.002);
      assert.ok(c / 4 < 4000);
    }
    assert.equal(A._.decode(1.3), null);
  });

  it('prepares ahead with dice of its own and reuses the tank view paint', () => {
    const m = new THREE.MeshStandardMaterial(); counted(() => { assert.equal(A.prepare(), true); A.helmOf('ger', 4, 2); A.paint(m, THREE); }); assert.equal(draws, 0); const f = full(); counted(() => frame(f, squad(7)));
    assert.equal(draws, 0);
    assert.equal(A.stats.prepared, 18);
    const t = A._.extract();
    assert.match(t.body, /ahHouse\(hc/);
    assert.match(t.body, /ahNet\(/);
    assert.match(t.body, /1918 angular patches/);
    assert.doesNotMatch(t.pars + t.body, /diffuseColor|\buHG|\btWear|\btexture2D|\bvKA?\b/);
    for (const g of t.body.match(/textureGrad\([^;]*?\)\.rgb/g) || []) assert.match(g, /ahDx/);
  });

  it('dresses full and light figures alike, keeps the kits and moves nothing', () => {
    D.AirKit.prepare(THREE, Infinity);
    const f = full('third', true), l = B.lightSet('third'), Q = squad(11, 3);
    frame(f, Q); frame(l, Q);
    const g0 = f.mesh.geometry, p0 = g0.attributes.position.array.slice(), k0 = f.look.array[3], keys = Object.keys(g0.attributes).sort();
    D.AirKit.begin(THREE); A.begin(THREE); draw(f, Q); draw(l, Q); D.AirKit.end(); A.end();
    assert.equal(A.stats.men, 6);
    assert.equal(D.AirKit.stats.men, 6);
    for (let i = 0; i < 3; i++) {
      assert.equal(f.look.array[i * 4], l.look.array[i * 4]);
      assert.equal(A._.decode(f.look.array[i * 4]).helm, A.helmOf('uk', 11, i).helm);
      assert.equal(A._.decode(f.look.array[i * 4]).nat, 'uk');
      assert.equal(D.AirKit._.decode(f.look.array[i * 4 + 3]).kit, D.AirKit.kitOf('uk', 11, i).kit);
      assert.equal(f.mesh.instanceMatrix.array[i * 16 + 12], i);
      assert.deepEqual([...f.mixA.array.slice(i * 4, i * 4 + 4)], [i, i + 1, 0, 1]);
    }
    assert.equal(A.of(Q, 1).helm, H.lookOf('uk', 11, 1).helm);
    B.put(l, man, new THREE.Color(1, 1, 1), 1, 0, 1); A.put(l, Q, 0, 1);
    assert.ok(l.look.array[13] > 4, 'fallen men are dulled');
    assert.equal(A._.decode(l.look.array[12]).helm, A.helmOf('uk', 11, 0).helm);
    A.leave();
    assert.ok(Math.abs(l.look.array[13] - 0.9) < 0.001);
    assert.ok(f.mesh.geometry === g0);
    assert.ok(g0.attributes.position.array.every((v, i) => v === p0[i]));
    assert.deepEqual(Object.keys(g0.attributes).sort(), keys);
    assert.equal(f.look.array[3], k0);
    assert.equal(B.group.children.length, 2);
    assert.equal(A.stats.tris, 0);
  });

  it('adds no varying, attribute or program and leaves the vertex positions alone', () => {
    const f = full(), l = B.lightSet('player');
    for (const [S, key] of [[f, 'air-fight-soldier'], [l, 'air-fight-light']]) {
      const m = S.mesh.material, was = plain(m), sh = shader(m);
      assert.equal(m.customProgramCacheKey(), key);
      assert.equal(m.userData.ahOk, true, A.stats.error);
      assert.equal(m.userData.akOk, true);
      for (const r of [/\bvarying\b/g, /\battribute\b/g, /transformed/g, /gl_Position/g]) assert.equal(count(sh.vertexShader, r), count(was.vertexShader, r));
      assert.equal(count(sh.fragmentShader, /\bvarying\b/g), count(was.fragmentShader, /\bvarying\b/g));
      assert.match(sh.fragmentShader, /ahShell\(/);
      assert.doesNotMatch(sh.vertexShader + sh.fragmentShader, /\$\{/);
      assert.equal(count(sh.fragmentShader, /\{/g), count(sh.fragmentShader, /\}/g));
      assert.ok(sh.uniforms.ahTable.value && sh.uniforms.akTex);
    }
    assert.doesNotMatch(shader(f.mesh.customDepthMaterial).vertexShader, /ahCd/);
    assert.equal(A.failed, false);
  });

  it('works without the kits', () => {
    A = fresh('?airkit=0'); B = batches();
    const f = full(), l = B.lightSet('enemy');
    for (const S of [f, l]) {
      const m = S.mesh.material, was = plain(m), sh = shader(m);
      assert.equal(m.userData.ahOk, true, A.stats.error);
      if (S === f) assert.equal(count(sh.vertexShader, /\bvarying\b/g), count(was.vertexShader, /\bvarying\b/g));
      frame(S, squad(3));
      assert.equal(A.stats.men, 3);
    }
  });

  it('spreads the house paint before the chase camera is at 40 m', () => {
    assert.ok(A._.FAR0 < A._.FAR1);
    assert.ok(A._.FAR1 < 60);
  });

  it('unrolls the paint so that it does not streak on the brim or the skirt', () => {
    const t = A._.extract();
    assert.match(t.body, /vec2 hq = ahQ0 \+/);
    assert.doesNotMatch(t.body, /hp\.x \+ hp\.y \* 0\.55|sin\(\(hq\.x \* 0\.8 \+ hq\.y\) \* 260\.0\)|sin\(ang \* 3\.0/);
    const f = full('enemy'), l = B.lightSet('enemy');
    A.add(f, 'ger', f.mesh.geometry, f.mesh.material, THREE);
    assert.match(shader(f.mesh.material).fragmentShader, /ahStahl = ahShellK < 0\.0/);
    const light = shader(l.mesh.material);
    assert.match(light.vertexShader, /bool ahDome = team\.x > 0\.35/);
    assert.match(light.vertexShader, /\(0\.035 - position\.y\) \/ 0\.03/, 'the upright ring is laid out along the skirt');
    assert.match(light.fragmentShader, /ahU = normalize/);
    for (const S of [f, l]) assert.match(shader(S.mesh.material).fragmentShader, /ahQ0 = ahUnroll\(ahP, ahStahl\)/);
  });

  it('paints one broad house mark without an outline and lets the wear show on it', () => {
    const t = A._.extract(), sh = shader(full().mesh.material).fragmentShader;
    const mark = sh.slice(sh.indexOf('vec3 ahHouse('), sh.indexOf('vec3 ahShell('));
    assert.match(mark, /ahCrown\(/);
    assert.match(mark, /ahNet\(/);
    assert.match(mark, /ahSeam/);
    assert.doesNotMatch(mark, /float band|float edge|1\.0 - 0\.5 \* edge/);
    assert.ok(t.body.indexOf('ahHouse(hc') < t.body.indexOf('float chip'), 'wear comes after the mark');
    const [usa, ger, uk] = shader(full().mesh.material).uniforms.ahSteel.value;
    assert.ok(usa.g > usa.b * 1.5, 'olive drab');
    assert.ok(ger.g >= ger.r && ger.g >= ger.b, 'field grey');
    assert.ok(uk.r > uk.g && uk.g > uk.b * 1.5, 'khaki');
    for (const c of [usa, ger, uk]) assert.ok(c.r + c.g + c.b < 0.4, 'no pale shells');
  });

  it('dulls the helmets of fallen men at every distance', () => {
    const sh = shader(full().mesh.material).fragmentShader;
    const far = sh.indexOf('o = mix(o, far, away)'), dead = sh.indexOf('o = mix(o, dead, gone)');
    assert.ok(far > 0 && dead > far);
    const k = sh.match(/vec3 dead = mix\(vec3\(ahLum\(o\)\), o, ([\d.]+)\)/);
    assert.ok(k && +k[1] < 0.5);
    const f = full(), Q = squad(4, 3);
    D.AirKit.begin(THREE); A.begin(THREE);
    B.put(f, man, new THREE.Color(1, 1, 1), 1, 0, 1); A.put(f, Q, 0, 0);
    B.put(f, man, new THREE.Color(1, 1, 1), 1, 0, 1); A.put(f, Q, 1, 1);
    assert.ok(f.look.array[1] < 4);
    assert.equal(Math.floor(f.look.array[5] / 4), 15);
    D.AirKit.end(); A.end();
  });

  it('restores the plain helmet when switched off or on landing', () => {
    const f = full(), Q = squad(5);
    frame(f, Q);
    const k = A.of(Q, 0);
    A.off = true;
    assert.ok(f.look.array[0] < 4);
    frame(f, Q);
    assert.ok(f.look.array[0] < 4);
    assert.equal(D.AirKit.stats.men, 3);
    A.off = false; frame(f, Q);
    assert.ok(f.look.array[0] >= 4);
    A.leave();
    assert.ok(f.look.array[0] < 4);
    assert.equal(A.stats.men, 0);
    frame(f, squad(5));
    assert.equal(A._.decode(f.look.array[0]).helm, k.helm);
  });

  it('falls back to the plain helmet on any error', () => quiet(() => {
    const f = full();
    frame(f, squad(5));
    B.put(f, man, new THREE.Color(1, 1, 1), 1, 0, 1);
    assert.equal(A.put(f, { id: 9, men: null }, 0), true);
    assert.equal(A.failed, true);
    assert.ok(f.look.array[0] < 4);
    frame(f, squad(5));
    assert.ok(f.look.array[0] < 4);
    assert.equal(D.AirKit.stats.men, 3);
    A = fresh(); B = batches();
    const was = H._.shadeHelm;
    H._.shadeHelm = () => false;
    try { A.prepare(); } finally { H._.shadeHelm = was; }
    assert.equal(A.failed, true);
    const g = full();
    frame(g, squad(5));
    assert.ok(g.look.array[0] < 4);
  }));

  it('keeps the kits if its shader does not compile', () => quiet(() => {
    const f = full(), m = f.mesh.material;
    const renderer = { info: { programs: [{ cacheKey: 'x,air-fight-soldier', diagnostics: { runnable: false } }] } };
    shader(m, renderer);
    frame(f, squad(5));
    assert.equal(A.failed, true);
    assert.equal(D.AirKit.failed, false);
    assert.ok(f.mesh.geometry.userData.airkit);
    assert.ok(f.look.array[0] < 4);
    const sh = shader(m);
    assert.match(sh.vertexShader, /akSlot/);
    assert.doesNotMatch(sh.vertexShader, /ahCd/);
    assert.notEqual(m.customProgramCacheKey(), 'air-fight-soldier');
  }));

  it('keeps the helmets if the kit shader does not compile', () => quiet(() => {
    const f = full(), m = f.mesh.material;
    shader(m, { info: { programs: [{ cacheKey: 'x,air-fight-depth', diagnostics: { runnable: false } }] } });
    frame(f, squad(5));
    assert.equal(D.AirKit.failed, true);
    assert.equal(A.failed, false);
    const sh = shader(m);
    assert.doesNotMatch(sh.vertexShader, /akSlot/);
    assert.match(sh.vertexShader, /ahCd/);
    frame(f, squad(5));
    assert.ok(f.look.array[0] >= 4);
  }));

  it('stays out of the way with ?airhelm=0 or without the tank helmets', () => {
    A = fresh('?airhelm=0'); B = batches();
    const f = full();
    frame(f, squad(5));
    assert.equal(A.off, true);
    assert.doesNotMatch(shader(f.mesh.material).vertexShader, /ahCd/);
    assert.ok(f.look.array[0] < 4);
    assert.equal(D.AirKit.stats.men, 3);
    H.off = true;
    A = fresh(); B = batches();
    const g = full();
    frame(g, squad(5));
    assert.equal(A.failed, false);
    assert.ok(g.look.array[0] < 4);
  });

  it('loads right after airkit.js and is hooked into flight alone', () => {
    const html = read('index.html');
    assert.match(html, /airkit\.js"><\/script>\s*<script src="js\/fp\/airhelm\.js">/);
    assert.match(read('js/fp/airahead.js'), /AirHelm\.prepare\(\)/);
    assert.match(read('js/fp/airfight.js'), /AirHelm\.put\(FS, S, i, gone\)/);
    assert.match(read('js/fp/airfight.js'), /AirHelm\.put\(LS, S, i, gone\)/);
    assert.match(read('js/fp/airmen.js'), /AirHelm\.paint\(/);
    assert.match(read('js/fp/airkit.js'), /AirHelm\.check\(\)/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) if (!['airhelm.js', 'airfight.js', 'airmen.js', 'airkit.js', 'airahead.js'].includes(f)) assert.doesNotMatch(read('js/fp/' + f), /AirHelm/);
    assert.doesNotMatch(read('js/fp/airhelm.js'), /FPHeadgear\.\w+\s*=[^=]/);
  });
});
