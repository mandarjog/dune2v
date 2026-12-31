'use strict';
// Each man seen from the ornithopter carries the kit he carries in the tank view.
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
let THREE, geo, mats, names, offsets, parents, K, F, A, draws = 0;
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
  delete D.AirKit;
  delete require.cache[require.resolve(file('airkit'))];
  globalThis.location = { search };
  try { load('airkit'); } finally { delete globalThis.location; }
  return D.AirKit;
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
const shader = (m) => {
  const L = m.isMeshDepthMaterial ? THREE.ShaderLib.depth : THREE.ShaderLib.standard;
  const sh = { vertexShader: L.vertexShader, fragmentShader: L.fragmentShader, uniforms: {} };
  m.onBeforeCompile(sh, null);
  return sh;
};

describe('a kit of his own seen from the ornithopter', () => {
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
    load('kitbag');
    K = D.FPKitBag; F = D.FPFarFolk;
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
  beforeEach(() => { K.off = false; A = fresh(); B = batches(); });
  const squad = (id, n = 3) => ({ id, men: Array.from({ length: n }, () => ({})) });
  const man = { look: [1, 0.9, 0.8, 0.6] };
  const draw = (S, Q) => {
    S.n = 0;
    const col = new THREE.Color(0.5, 0.1, 0.1);
    Q.men.forEach((_, i) => { B.W.makeTranslation(i, 0, 2); B.A4[0] = i; B.A4[1] = i + 1; B.put(S, man, col, 1, 0, 1); A.put(S, Q, i); });
  };
  const frame = (S, Q) => { A.begin(THREE); draw(S, Q); A.end(); };
  const full = (owner = 'player', heavy = false) => B.fullSet({ owner, heavy });

  it('gives each man the kit he wears in the tank view, for life', () => {
    for (const nat of Object.values(NATION)) {
      const seen = new Set();
      for (let id = 1; id < 60; id++) {
        const L = [0, 1, 2].map((i) => A.kitOf(nat, id, i));
        for (const i of [0, 1]) {
          const k = K.kitOf(nat, id, i);
          assert.equal(L[i].kit, k.kit); assert.equal(L[i].wear, k.wear); assert.equal(L[i].name, k.name);
        }
        assert.equal(new Set(L.map((k) => k.kit)).size, 3, 'mates carry different kits');
        assert.equal(new Set(L.map((k) => k.wear)).size, 3, 'mates wear differently');
        assert.deepEqual(A.kitOf(nat, id, 2), L[2]);
        for (const k of L) seen.add(k.kit);
      }
      assert.equal(seen.size, 6);
    }
    assert.equal(A.kitOf('none', 1, 0), null);
  });

  it('packs every kit into the look of a man and reads it back', () => {
    for (const nat of Object.values(NATION)) for (let kit = 0; kit < 6; kit++) for (let wear = 0; wear < 6; wear++) for (let tone = 0; tone < 4; tone++) {
      const c = A._.code({ nat, kit, wear, tone }), v = Math.fround(1 + c);
      assert.deepEqual(A._.decode(v), { kit, wear, tone, nat });
      assert.ok(Math.abs(v - c - 1) < 0.001);
    }
    assert.equal(A._.decode(1), null);
  });

  it('prepares ahead a little at a time with dice of its own', () => {
    let n = 0;
    counted(() => { while (!A.prepare(THREE, 0) && n < 500) n++; });
    assert.equal(draws, 0);
    assert.ok(n > 5);
    assert.equal(A.stats.prepared, 18);
    assert.ok(A.stats.lightTris < A.stats.fullTris);
    assert.ok(A.stats.lightTris < 700, 'light kits stay light');
  });

  it('keeps every kit inside the room behind the trunk and below the helmet', () => {
    A.prepare(THREE);
    for (const N of A._.table().kits) for (const k of [...N.full, ...N.light]) {
      assert.ok(k.idx.length > 0);
      for (const v of k.V) {
        assert.ok(Math.abs(v.p[0]) <= K.WIDE + 0.01);
        assert.ok(v.p[1] <= 1.41 && v.p[1] >= K.LOW - 0.02);
        assert.ok(v.p[2] < -0.02);
        assert.ok(v.b0 < 3 && v.b1 < 3, 'kits ride on the trunk');
      }
    }
  });

  it('keeps the outline of each kit in the light figure', () => {
    A.prepare(THREE);
    const box = (k) => { const lo = [9, 9, 9], hi = [-9, -9, -9]; for (const i of k.idx) for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], k.V[i].p[j]); hi[j] = Math.max(hi[j], k.V[i].p[j]); } return [...lo, ...hi]; };
    for (const N of A._.table().kits) N.full.forEach((k, i) => {
      const a = box(k), b = box(N.light[i]);
      for (let j = 0; j < 6; j++) assert.ok(Math.abs(a[j] - b[j]) < 0.06, 'kit ' + i + ' shrinks');
    });
  });

  it('folds the loaf and leaves helmets, rifles, arms and the stock figure alone', () => {
    A.prepare(THREE);
    const S = full(), E = A._.sets[0], o = E.geo, copy = o.attributes.position.array.slice();
    counted(() => frame(S, squad(7)));
    assert.equal(draws, 0);
    const g = S.mesh.geometry;
    assert.ok(g.userData.airkit);
    assert.ok(o.attributes.position.array.every((v, i) => v === copy[i]));
    const P = o.attributes.position.array, Q = g.attributes.position.array, R = o.attributes.region.array, Bn = o.attributes.bones.array;
    let folded = 0;
    for (let i = 0; i < P.length / 3; i++) {
      if (Bn[i * 2] >= 17 || R[i * 4 + 3] > 0.5) for (const a of Object.keys(o.attributes)) {
        if (o.attributes[a].isInstancedBufferAttribute) continue;
        const s = o.attributes[a].itemSize;
        for (let j = 0; j < s; j++) if (g.attributes[a].array[i * s + j] !== o.attributes[a].array[i * s + j]) assert.fail('moved ' + a);
      }
      if (Q[i * 3 + 2] > P[i * 3 + 2] + 0.02) folded++;
    }
    assert.ok(folded > 5);
    assert.ok(g.attributes.look === S.look);
    const sp = g.userData.split;
    assert.equal(sp[0] + sp[1], g.index.count);
    S.mesh.onBeforeShadow();
    assert.deepEqual([g.drawRange.start, g.drawRange.count], sp);
    S.mesh.onAfterShadow();
    assert.deepEqual([g.drawRange.start, g.drawRange.count], [0, sp[0]]);
  });

  it('leaves the house markings of the light figure alone', () => {
    const S = B.lightSet('enemy'), E = A._.sets[0];
    frame(S, squad(3));
    const g = S.mesh.geometry;
    const t0 = E.geo.attributes.team.array, t1 = g.attributes.team.array;
    assert.ok(t0.every((v, i) => (i % 2 ? v === t1[i] : t1[i] >= v && (i < E.info.role.length * 2 || t1[i] === v))), 'no house colour is taken away');
    E.info.role.forEach((r, i) => { if (t1[i * 2] > 0) assert.ok(g.attributes.hold.array[i] <= 1); });
    for (let i = E.info.role.length; i < E.geo.attributes.position.count; i++) for (let j = 0; j < 3; j++) {
      assert.equal(g.attributes.position.array[i * 3 + j], E.geo.attributes.position.array[i * 3 + j]);
      assert.equal(g.attributes.color.array[i * 3 + j], E.geo.attributes.color.array[i * 3 + j]);
    }
  });

  it('dresses full and light figures alike and moves no man', () => {
    const f = full('third', true), l = B.lightSet('third'), Q = squad(11, 2);
    A.begin(THREE); draw(f, Q); draw(l, Q); A.end();
    assert.equal(A.stats.men, 4);
    for (let i = 0; i < 2; i++) {
      assert.equal(f.look.array[i * 4 + 3], l.look.array[i * 4 + 3]);
      assert.equal(A._.decode(f.look.array[i * 4 + 3]).kit, K.kitOf('uk', 11, i).kit);
      assert.equal(A._.decode(f.look.array[i * 4 + 3]).nat, 'uk');
      assert.ok(Math.abs(f.look.array[i * 4 + 3] % 2 - 0.6) < 0.001);
      assert.equal(f.mesh.instanceMatrix.array[i * 16 + 12], i);
      assert.deepEqual([...f.mixA.array.slice(i * 4, i * 4 + 4)], [i, i + 1, 0, 1]);
    }
    assert.equal(A.of(Q, 1).kit, K.kitOf('uk', 11, 1).kit);
    assert.equal(B.group.children.length, 2, 'no draw is added');
  });

  it('follows a batch that grows', () => {
    const l = B.lightSet('player');
    frame(l, squad(1));
    const mesh = l.mesh;
    A.begin(THREE); draw(l, squad(1));
    l.make(l.cap * 2);
    B.put(l, man, new THREE.Color(1, 1, 1), 1, 0, 1); A.put(l, squad(1), 0);
    A.end();
    assert.ok(l.mesh !== mesh);
    assert.ok(l.mesh.geometry.userData.airkit);
    assert.ok(l.mesh.geometry.attributes.look === l.look);
    assert.ok(l.mesh.geometry.attributes.mixB === l.mixB);
  });

  it('patches the flight shaders and keeps their cache keys', () => {
    const f = full(), l = B.lightSet('player'), d = B.depthMaterial();
    assert.equal(f.mesh.material.customProgramCacheKey(), 'air-fight-soldier');
    assert.equal(l.mesh.material.customProgramCacheKey(), 'air-fight-light');
    assert.equal(d.customProgramCacheKey(), 'air-fight-depth');
    for (const m of [f.mesh.material, l.mesh.material, d]) {
      const sh = shader(m);
      assert.equal(m.userData.akOk, true, A.stats.error);
      assert.ok(/akFetch\(akKit, akNa, akSlot\)/.test(sh.vertexShader));
      assert.ok(sh.uniforms.akTex);
      assert.ok(!/attribute \w+ ak/.test(sh.vertexShader), 'no vertex attribute is added');
      assert.ok(!/vLod|tGrain|tFold|\$\{/.test(sh.vertexShader + sh.fragmentShader));
    }
    assert.ok(/1\.0 - step\(0\.01, band\)/.test(shader(f.mesh.material).fragmentShader));
    const added = (m) => (shader(m).vertexShader.match(/varying vec\d (ak\w+|vK\w+);/g) || []).length;
    assert.ok(added(f.mesh.material) <= 4, 'few varyings added to the full figure');
    assert.ok(added(l.mesh.material) <= 6, 'few varyings added to the light figure');
    assert.equal(A.failed, false);
  });

  it('restores the plain pack when switched off or on landing', () => {
    const f = full(), E = A._.sets[0], Q = squad(5), bs = f.mesh.onBeforeShadow;
    frame(f, Q);
    const k = A.of(Q, 0);
    A.off = true; frame(f, Q);
    assert.ok(f.mesh.geometry === E.geo);
    assert.ok(f.mesh.onBeforeShadow === bs);
    assert.ok(f.look.array[3] < 2);
    A.off = false; frame(f, Q);
    assert.ok(f.mesh.geometry.userData.airkit);
    A.leave();
    assert.ok(f.mesh.geometry === E.geo);
    assert.ok(f.look.array[3] < 2);
    assert.equal(A.stats.men, 0);
    frame(f, squad(5));
    assert.ok(f.mesh.geometry.userData.airkit);
    assert.equal(A._.decode(f.look.array[3]).kit, k.kit);
  });

  it('falls back to the plain pack on any error', () => {
    const warn = console.warn; console.warn = () => {};
    try {
      const f = full(), E = A._.sets[0];
      frame(f, squad(5));
      B.put(f, man, new THREE.Color(1, 1, 1), 1, 0, 1); A.put(f, { id: 9, men: null }, 0);
      assert.equal(A.failed, true);
      assert.ok(f.mesh.geometry === E.geo);
      assert.ok(f.look.array[3] < 2);
      frame(f, squad(5));
      assert.ok(f.mesh.geometry === E.geo);
      A = fresh(); B = batches();
      const l = B.lightSet('player');
      const m = l.mesh.material;
      m.onBeforeCompile({ vertexShader: '', fragmentShader: '', uniforms: {} });
      assert.equal(A.failed, true);
      frame(l, squad(5));
      assert.equal(l.mesh.geometry.userData.airkit, undefined);
    } finally { console.warn = warn; }
  });

  it('goes back to the plain shaders if one does not compile', () => {
    const warn = console.warn; console.warn = () => {};
    try {
      const f = full(), E = A._.sets[0], m = f.mesh.material, L = THREE.ShaderLib.standard;
      const renderer = { info: { programs: [{ cacheKey: 'x,air-fight-soldier', diagnostics: { runnable: false } }] } };
      m.onBeforeCompile({ vertexShader: L.vertexShader, fragmentShader: L.fragmentShader, uniforms: {} }, renderer);
      frame(f, squad(5));
      assert.equal(A.failed, true);
      assert.ok(f.mesh.geometry === E.geo);
      assert.ok(!/akSlot/.test(shader(m).vertexShader));
      assert.notEqual(m.customProgramCacheKey(), 'air-fight-soldier');
    } finally { console.warn = warn; }
  });

  it('stays out of the way with ?airkit=0 or without the tank kits', () => {
    A = fresh('?airkit=0'); B = batches();
    const f = full();
    frame(f, squad(5));
    assert.equal(A.off, true);
    assert.ok(!/akSlot/.test(shader(f.mesh.material).vertexShader));
    assert.equal(f.mesh.geometry.userData.airkit, undefined);
    K.off = true;
    A = fresh(); B = batches();
    const g = full();
    frame(g, squad(5));
    assert.equal(A.failed, false);
    assert.equal(g.mesh.geometry.userData.airkit, undefined);
  });

  it('loads after airlain.js and is hooked into flight alone', () => {
    const html = read('index.html');
    assert.match(html, /airlain\.js"><\/script>\s*<script src="js\/fp\/airkit\.js">/);
    assert.ok(html.indexOf('js/fp/airfight.js') < html.indexOf('js/fp/airclear.js'));
    assert.ok(/AirKit\.prepare\(B\.three, ms\)/.test(read('js/fp/airahead.js')));
    assert.match(read('js/fp/airfight.js'), /AirKit\.put\(FS, S, i\)/);
    assert.match(read('js/fp/airfight.js'), /AirKit\.put\(LS, S, i\)/);
    assert.match(read('js/fp/airmen.js'), /AirKit\.paint\(mat, THREE\)/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) if (/^(cmd|command|view|soldiers)/.test(f)) assert.ok(!/AirKit/.test(read('js/fp/' + f)));
  });
});
