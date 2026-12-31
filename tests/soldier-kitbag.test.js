'use strict';
// Each man carries a kit of his own, in the tank view's frame alone.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const load = (f) => require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
for (const f of ['soldierkit', 'grip', 'soldiers', 'farfolk', 'lain']) load(f);
const D = globalThis.Dune2;
let THREE, geo, cam, scene, units, mats, names, offsets, parents;
const NATION = { player: 'usa', enemy: 'ger', third: 'uk' };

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
  const rifle = new THREE.Object3D(); rifle.name = 'rifle'; bones[names.indexOf('RightHand')].add(rifle);
  model.rotation.y = Math.PI;
  return { model, mesh, rifle, bones };
}

describe('a kit of his own', () => {
  let K, F, draws = 0;
  const counted = (fn) => { const r = Math.random; draws = 0; Math.random = () => { draws++; return r(); }; try { return fn(); } finally { Math.random = r; } };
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
      reg.set([0, 1, g.pos[i * 3 + 2] < -0.12 ? 1 : 0, 0], i * 4);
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
    D.FPSoldiers.rig = (o) => ({ model: body(o).model, geo });
    D.FPSoldiers.create = (o) => {
      const b = body(o), holder = new THREE.Group(), shade = new THREE.Object3D();
      holder.add(b.model, shade);
      const s = { holder, model: b.model, body: b.mesh, rifle: b.rifle, bones: b.bones, shade, cur: 'carry', still: 0, actions: {} };
      D.FPGrip.add(s, 1.1);
      return s;
    };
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
    scene = new THREE.Scene(); units = new Map();
    cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 500);
    cam.position.set(0, 3, 0); cam.lookAt(0, 1, -10); cam.updateMatrixWorld();
    D.FPGrip.off = true;
    assert.equal(counted(() => K.prepare(THREE)), true, K.stats.error);
    assert.equal(draws, 0, 'preparing draws on the shared random stream');
  });
  afterEach(() => { K.off = false; K.failed = false; F.end(); units.clear(); scene.clear(); frame(); });

  function squad(id, owner = 'player', z = -10) {
    const obj = new THREE.Group(), ss = [D.FPSoldiers.create(owner), D.FPSoldiers.create(owner)];
    obj.position.set(0, 0, z); scene.add(obj);
    ss.forEach((s, i) => { s.mates = ss; s.holder.position.x = i; obj.add(s.holder); });
    obj.updateMatrixWorld(true);
    const v = { obj, parts: { soldiers: ss } };
    units.set(id, v);
    return v;
  }
  function frame(each) {
    F.frame(THREE, cam, units, 1, 1 / 60);
    F.begin(cam);
    try { if (each) each(); } finally { F.end(); }
  }
  const wearing = (s) => !!s.body.geometry.userData.kitbag;

  it('gives each nation six kits with rolls, tools, tins, canteens and gas masks', () => {
    assert.equal(K.stats.prepared, 18);
    for (const nat of K.NATIONS) {
      const all = K._.KITS[nat], parts = new Set(all.flatMap((k) => k.parts));
      assert.equal(new Set(all.map((k) => k.name)).size, 6);
      for (const p of ['pack', 'bedroll', 'tool', 'mess', 'canteen', 'haversack', 'gas']) assert.ok(parts.has(p), nat + ' ' + p);
      for (const k of all) assert.ok(k.parts.length >= 3);
    }
    assert.ok(K.stats.nearTris < 2500 && K.stats.farTris < 800);
  });

  it('keeps the same kit for life and gives mates different ones', () => {
    const kits = new Set(), wears = new Set();
    for (let id = 1; id < 60; id++) {
      const a = K.kitOf('usa', id, 0), b = K.kitOf('usa', id, 1);
      assert.notEqual(a.kit, b.kit); assert.notEqual(a.wear, b.wear);
      assert.deepEqual(a, K.kitOf('usa', id, 0));
      kits.add(a.kit); wears.add(a.wear);
    }
    assert.equal(kits.size, 6); assert.equal(wears.size, 6);
    const v = squad(7, 'enemy'); frame();
    const was = K.of(v.parts.soldiers[0]);
    assert.equal(was.nat, 'ger');
    units.clear(); scene.clear();
    const again = squad(7, 'enemy'); frame();
    assert.deepEqual(K.of(again.parts.soldiers[0]), was);
  });

  it('keeps every kit behind the trunk, clear of arms and armband, on trunk bones alone', () => {
    const { kitData: k, bones } = K._.kits();
    for (let i = 0; i < k.p.length / 3; i++) {
      const x = k.p[i * 3], y = k.p[i * 3 + 1], z = k.p[i * 3 + 2];
      assert.ok(Math.abs(x) <= K.WIDE + 1e-6 && y <= K.HIGH + 1e-6 && y >= K.LOW - 1e-6);
      assert.ok(z <= -0.04 + 1e-6 && z > -0.32);
      assert.ok(z < K._.back(x, y) + 0.04);
      if (k.kit[i * 4] === 2) assert.ok(y < 1.42, 'rolls stay below the shoulders');
      for (let c = 0; c < 4; c++) if (k.sw[i * 4 + c] > 0) assert.ok(bones.includes(k.si[i * 4 + c]));
      assert.ok(Math.abs(k.sw[i * 4] + k.sw[i * 4 + 1] + k.sw[i * 4 + 2] - 1) < 1e-5);
      assert.ok(Math.hypot(k.n[i * 3], k.n[i * 3 + 1], k.n[i * 3 + 2]) > 0.9);
    }
  });

  it('is worn only inside the tank frame and moves no man', () => {
    const v = squad(3), [a, b] = v.parts.soldiers, stock = geo.attributes.position.array.slice();
    const was = a.bones.map((o) => o.matrixWorld.elements.slice());
    F.begin(cam);
    assert.equal(wearing(a), false, 'no kit without a tank frame');
    F.end();
    frame(() => {
      assert.ok(wearing(a) && wearing(b));
      assert.equal(a.body.material, mats.usa);
      assert.equal(a.body.geometry.groups.length, 0, 'one draw');
      assert.deepEqual(a.bones.map((o) => o.matrixWorld.elements.slice()), was);
      const A = a.body.geometry.attributes, n = geo.attributes.position.count;
      for (let i = 0; i < n; i++) {
        assert.ok(A.region.getZ(i) < 0);
        if (geo.attributes.kit.getX(i) > 0.5) for (let c = 0; c < 3; c++) assert.equal(A.position.array[i * 3 + c], stock[i * 3 + c]);
      }
    });
    assert.equal(a.body.geometry, geo);
    assert.deepEqual(geo.attributes.position.array, stock);
  });

  it('follows the far mesh and stays with fallen men', () => {
    const v = squad(4, 'third', -40), s = v.parts.soldiers[0], light = F.decode().length, was = s.body.geometry;
    assert.ok(was);
    frame(() => {
      assert.ok(wearing(s));
      assert.ok(s.body.geometry.index.count > light && s.body.geometry.index.count < light + 4000);
      assert.ok(K.stats.far > 0);
    });
    const kit = K.of(s);
    F.fallen(s); units.delete(4);
    frame(() => { assert.ok(wearing(s)); assert.ok(s.body.geometry.index.count > F.SOURCE); assert.equal(K.stats.fallen, 2); });
    assert.deepEqual(K.of(s), kit);
    assert.equal(s.body.geometry, geo);
  });

  it('rides over the jointed hands of grip.js', () => {
    const v = squad(5, 'player', -4), s = v.parts.soldiers[0];
    const g = geo.clone(), was = D.FPGrip._.rig;
    D.FPGrip._.rig = () => ({ src: geo, geo: g });
    const b = F.begin;
    const inner = s.body;
    // Stand in for grip.js, which lends its body inside the frame.
    try {
      K.prepare(THREE);
      inner.geometry = g;
      K._.frame(units); K.begin();
      assert.ok(wearing(s));
      assert.ok(inner.geometry.index.count > g.index.count);
      K.end();
      assert.equal(inner.geometry, g);
    } finally { D.FPGrip._.rig = was; inner.geometry = geo; F.begin = b; }
  });

  it('restores the plain pack when off or after an error', () => {
    const v = squad(6), s = v.parts.soldiers[0];
    K.off = true;
    frame(() => assert.equal(s.body.geometry, geo));
    K.off = false;
    frame(() => assert.ok(wearing(s)));
    const t = squad(8), o = t.parts.soldiers[0];
    o.body.boundingSphere = null;
    o.body.computeBoundingSphere = () => { throw new Error('forced'); };
    F.frame(THREE, cam, units, 1, 1 / 60);
    o.body.boundingSphere = null;
    F.begin(cam);
    assert.equal(K.failed, true);
    assert.equal(s.body.geometry, geo);
    F.end();
    frame(() => assert.equal(s.body.geometry, geo));
    assert.equal(K.worn, 0);
  });

  it('keeps the shader keys and finds its anchors near and far', () => {
    for (const [m, key] of [[mats.usa, 'ww1-soldier-kit'], [D.FPSoldierKit.far(mats.usa), 'ww1-soldier-kit-far']]) {
      assert.equal(m.customProgramCacheKey(), key);
      const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      m.onBeforeCompile(sh, {});
      assert.equal(K.failed, false);
      assert.match(sh.fragmentShader, /vKB\.x > 0\.5/);
      assert.match(sh.vertexShader, /region\.z > 1\.5/);
    }
    assert.equal(K._.shade({ vertexShader: '', fragmentShader: '' }), false);
  });

  it('draws nothing from the shared random stream', () => {
    squad(9);
    frame();
    counted(() => { K._.frame(units); K.begin(); K.end(); });
    assert.equal(draws, 0);
    squad(10);
    F.frame(THREE, cam, units, 1, 1 / 60);
    for (const v of units.values()) for (const s of v.parts.soldiers) s.body.boundingSphere = new THREE.Sphere();
    counted(() => { K._.frame(units); K.begin(); K.end(); });
    assert.equal(draws, 0);
  });

  it('loads after lain.js, is prepared in tankahead.js and stays out of the other views', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(read('index.html'), /lain\.js"><\/script>\s*<script src="js\/fp\/kitbag\.js">/);
    assert.match(read('js/fp/tankahead.js'), /FPKitBag\.prepare\(THREE\)/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) if (/^(air|cmd|fly|command)/.test(f) && f !== 'airkit.js') assert.doesNotMatch(read('js/fp/' + f), /FPKitBag/);
    for (const f of ['tests/setup.js', 'server/game-loader.js']) if (fs.existsSync(path.join(__dirname, '..', f))) assert.ok(!read(f).includes('kitbag.js'));
  });
});
