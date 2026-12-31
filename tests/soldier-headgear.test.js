'use strict';
// Each man has a helmet and a face of his own, in the tank view's frame alone.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const load = (f) => require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
for (const f of ['soldierkit', 'grip', 'soldiers', 'farfolk', 'lain']) load(f);
const D = globalThis.Dune2;
let THREE, geo, cam, scene, units, mats, names, offsets, parents, plain, rifleGeo, sent = {}, broken = false;
const UNIFORM = { usa: { helmet: '#4e4a38', kind: 'brodie', rifle: 1.1 }, ger: { helmet: '#4b4e48', kind: 'stahl', rifle: 1.25 }, uk: { helmet: '#55524a', kind: 'brodie', rifle: 1.13 } };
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
  const rifle = new THREE.Mesh(rifleGeo, plain); rifle.name = 'rifle'; bones[names.indexOf('RightHand')].add(rifle);
  const helm = new THREE.Mesh(rifleGeo, plain); helm.name = 'helmet'; bones[names.indexOf('Head')].add(helm);
  model.rotation.y = Math.PI;
  return { model, mesh, rifle, helm, bones };
}

describe('a helmet and a face of his own', () => {
  let H, F, draws = 0;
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
    delete D.FPKitBag; delete D.FPHeadgear;
    for (const f of ['kitbag', 'headgear']) delete require.cache[require.resolve(path.join(__dirname, '..', 'js', 'fp', f + '.js'))];
    load('kitbag'); load('headgear');
    D.FPSoldierKit.init(THREE, geo, names.map((name) => ({ name })));
    H = D.FPHeadgear; F = D.FPFarFolk;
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
    scene = new THREE.Scene(); units = new Map();
    cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 500);
    cam.position.set(0, 3, 0); cam.lookAt(0, 1, -10); cam.updateMatrixWorld();
    D.FPGrip.off = true;
    assert.equal(D.FPKitBag.prepare(THREE), true);
    assert.equal(counted(() => H.prepare(THREE)), true, H.stats.error);
    assert.equal(draws, 0, 'preparing draws on the shared random stream');
    for (const m of [plain, ...Object.values(mats).flatMap((q) => [q, D.FPSoldierKit.far(q)])]) compile(m);
  });
  afterEach(() => { H.off = false; H.failed = false; H.stats.error = ''; broken = false; F.end(); units.clear(); scene.clear(); frame(); });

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
  const wearing = (s) => !!s.helm.geometry.userData.headgear;
  const draw = (o, m = o.material, r = {}) => { sent = {}; m.onBeforeRender(r, scene, cam, o.geometry, o, null); return sent; };
  const compile = (m) => {
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(sh, {});
    return sh;
  };
  const kinds = (g) => { const k = new Set(), A = g.attributes.kitA; for (let i = 0; i < A.count; i++) k.add(A.getX(i)); return k; };

  it('gives each nation six helmets with covers, camouflage, netting, wear and goggles', () => {
    assert.equal(H.stats.prepared, 18);
    for (const nat of H.NATIONS) {
      const all = H._.HELMS[nat];
      assert.equal(new Set(all.map((k) => k.name)).size, 6);
      for (const w of ['camouflage', 'cover', 'netting', 'worn', 'earth']) assert.ok(all.some((k) => k.name.includes(w)), nat + ' ' + w);
      all.forEach((k, i) => {
        const g = H._.geos()[nat][i], ks = kinds(g);
        assert.ok(ks.has(10 + k.st));
        assert.ok(ks.has(6) || ks.has(7), 'chin strap');
        assert.equal(ks.has(8), !!k.gog);
        assert.equal(g.groups.length, 0, 'one draw');
        assert.deepEqual(Object.keys(g.attributes).sort(), ['color', 'kitA', 'normal', 'position']);
      });
    }
    assert.ok(H.stats.tris < 400 && H.stats.kb < 5000);
  });

  it('keeps the shell of each nation and clears the eyes', () => {
    for (const nat of H.NATIONS) {
      const stock = D.FPSoldierKit.shell(UNIFORM[nat]);
      const b0 = new THREE.Box3(), P0 = stock.attributes.position;
      for (let i = 0; i < P0.count; i++) if (stock.attributes.kitA.getX(i) < 0.5) b0.expandByPoint(new THREE.Vector3(P0.getX(i), P0.getY(i), P0.getZ(i)));
      for (const g of H._.geos()[nat]) {
        const P = g.attributes.position, K = g.attributes.kitA, box = new THREE.Box3();
        let brow = 1;
        for (let i = 0; i < P.count; i++) {
          const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = K.getX(i);
          assert.ok(Number.isFinite(x + y + z));
          if (k === 5 && y < 0.09) assert.ok(Math.hypot(x, z - 0.005) < H._.headR(Math.atan2(x, z - 0.005), y), 'liner inside the head');
          if (k < 10 || k > 15) continue;
          box.expandByPoint(new THREE.Vector3(x, y, z));
          if (Math.abs(x) < 0.05 && z > 0.1) brow = Math.min(brow, y);
        }
        const w0 = b0.max.x - b0.min.x, w1 = box.max.x - box.min.x;
        assert.ok(Math.abs(w1 / w0 - 1) < 0.08, 'same width');
        assert.ok(Math.abs((box.max.y - box.min.y) / (b0.max.y - b0.min.y) - 1) < 0.25, 'same height');
        if (nat === 'ger') assert.ok(box.max.y - box.min.y > 0.16, 'the skirt of the Stahlhelm');
        else assert.ok(w1 > 0.31, 'the brim of the Brodie');
        assert.ok(brow > 0.1, 'eyes are free of the brim');
      }
    }
  });

  it('keeps the same look for life and gives mates different ones', () => {
    for (const nat of H.NATIONS) {
      const helms = new Set(), faces = new Set(), tash = new Set();
      for (const id of [...Array(60).keys(), 'a', 'b7']) {
        const a = H.lookOf(nat, id, 0), b = H.lookOf(nat, id, 1);
        assert.notEqual(a.helm, b.helm); assert.notEqual(a.face, b.face);
        assert.deepEqual(a, H.lookOf(nat, id, 0));
        helms.add(a.helm); faces.add(a.face); tash.add(a.tash);
      }
      assert.equal(helms.size, 6); assert.ok(faces.size >= 7); assert.ok(tash.size >= 3);
    }
    assert.equal(H.lookOf('mars', 1, 0), null);
    const v = squad(7, 'enemy'); frame();
    const was = H.of(v.parts.soldiers[0]);
    assert.equal(was.nat, 'ger');
    units.clear(); scene.clear();
    const again = squad(7, 'enemy'); frame();
    assert.deepEqual(H.of(again.parts.soldiers[0]), was);
  });

  it('is worn only inside the tank frame and moves no man', () => {
    const v = squad(3), [a, b] = v.parts.soldiers, stock = a.helm.geometry, mat = a.helm.material;
    const was = a.bones.map((o) => o.matrixWorld.elements.slice());
    F.begin(cam);
    assert.equal(wearing(a), false);
    F.end();
    assert.equal(draw(a.body).uHF0[3], 0);
    frame(() => {
      assert.ok(wearing(a) && wearing(b));
      assert.equal(a.helm.material, mat);
      assert.deepEqual(a.bones.map((o) => o.matrixWorld.elements.slice()), was);
      const fa = draw(a.body), fb = draw(b.body), ff = draw(a.body, D.FPSoldierKit.far(a.body.material));
      assert.equal(fa.uHF0[3], 1);
      assert.notDeepEqual(fa, fb);
      assert.deepEqual(fa, ff, 'the same face near and far');
      assert.notDeepEqual(draw(a.helm).uHG, draw(b.helm).uHG);
    });
    assert.equal(a.helm.geometry, stock);
    assert.equal(draw(a.body).uHF0[3], 0);
    assert.equal(H._.wearing(a.body), false);
  });

  it('stays the same far away and after a fall', () => {
    const v = squad(4, 'third', -40), s = v.parts.soldiers[0];
    let g;
    frame(() => { g = s.helm.geometry; assert.ok(wearing(s)); assert.ok(H.stats.far > 0); });
    const look = H.of(s);
    v.obj.position.z = -5; v.obj.updateMatrixWorld(true);
    frame(() => assert.equal(s.helm.geometry, g));
    F.fallen(s); units.delete(4);
    frame(() => { assert.equal(s.helm.geometry, g); assert.equal(H.stats.fallen, 2); assert.equal(draw(s.body).uHF0[3], 2); });
    assert.deepEqual(H.of(s), look);
  });

  it('restores the plain look when off or after an error', () => {
    const v = squad(6), s = v.parts.soldiers[0], stock = s.helm.geometry;
    H.off = true;
    frame(() => { assert.equal(s.helm.geometry, stock); assert.equal(draw(s.body).uHF0[3], 0); });
    H.off = false;
    frame(() => {
      assert.ok(wearing(s));
      broken = true; draw(s.body); broken = false;
      assert.equal(H.failed, true);
      assert.equal(s.helm.geometry, stock);
    });
    frame(() => assert.equal(s.helm.geometry, stock));
    assert.equal(H.worn, 0);
  });

  it('keeps the shader keys and draws the same face near and far', () => {
    const near = compile(mats.usa), far = compile(D.FPSoldierKit.far(mats.usa)), helm = compile(plain);
    assert.equal(H.failed, false, H.stats.error);
    assert.equal(mats.usa.customProgramCacheKey(), 'ww1-soldier-kit');
    assert.equal(D.FPSoldierKit.far(mats.usa).customProgramCacheKey(), 'ww1-soldier-kit-far');
    assert.equal(plain.customProgramCacheKey(), 'ww1-helmet-kit');
    const cut = (f) => f.slice(f.indexOf('float hfS = uHF2.w;'), f.indexOf('hfBump.y += 0.1 * tash'));
    assert.ok(cut(near.fragmentShader).length > 1000);
    assert.equal(cut(near.fragmentShader), cut(far.fragmentShader));
    for (const sh of [near, far]) { assert.match(sh.fragmentShader, /hgSt/); assert.match(sh.vertexShader, /hfL \/ hfR/); }
    assert.match(helm.fragmentShader, /float flash/);
    assert.ok(near.uniforms.uHF0 && helm.uniforms.uHG);
    assert.equal(H._.shadeFace({ vertexShader: '', fragmentShader: '' }), false);
    assert.equal(H._.shadeHelm({ vertexShader: '', fragmentShader: '' }), false);
  });

  it('draws nothing from the shared random stream', () => {
    const v = squad(9);
    frame();
    squad(10);
    counted(() => { H._.frame(units); H.begin(); draw(v.parts.soldiers[0].body); H.end(); });
    assert.equal(draws, 0);
  });

  it('loads after kitbag.js, is prepared in tankahead.js and stays out of the other views', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(read('index.html'), /kitbag\.js"><\/script>\s*<script src="js\/fp\/headgear\.js">/);
    assert.match(read('js/fp/tankahead.js'), /FPHeadgear\.prepare\(THREE, nat\)/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) if (/^(air|cmd|fly|command)/.test(f) && f !== 'airhelm.js') assert.doesNotMatch(read('js/fp/' + f), /FPHeadgear/);
    for (const f of ['tests/setup.js', 'server/game-loader.js']) if (fs.existsSync(path.join(__dirname, '..', f))) assert.ok(!read(f).includes('headgear.js'));
  });

  it('goes back to the plain shader when its own fails', () => {
    const v = squad(11), s = v.parts.soldiers[0], stock = s.helm.geometry;
    frame(() => {
      draw(s.body, s.body.material, { properties: { get: () => ({ currentProgram: { diagnostics: { runnable: false } } }) } });
      assert.equal(H.failed, true);
      assert.equal(s.helm.geometry, stock);
    });
    assert.doesNotMatch(compile(mats.usa).fragmentShader, /uHF0/);
    assert.doesNotMatch(compile(plain).fragmentShader, /uHG/);
    assert.match(mats.usa.customProgramCacheKey(), /-plain$/);
  });
});
