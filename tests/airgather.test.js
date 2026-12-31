'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'scars', 'models', 'gather', 'airbase', 'airgather', 'airform', 'airahead', 'plume', 'airhurt', 'cmdunits']) require(fp(f));
const D = globalThis.Dune2, A = D.AirGather;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOUSE = { usa: 'atreides', ger: 'harkonnen', uk: 'ordos' };
let THREE, scene, near = false, id = 1, marks = 0, smoked = 0;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const { mergeGeometries } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'addons', 'utils', 'BufferGeometryUtils.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }), mergeGeometries };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  D.FPNumbers.batch = () => ({ end() {}, add() { marks++; } });
  scene = new THREE.Scene();
  D.CmdUnits.init(THREE, scene);
  D.Seats = { houseId: (o) => HOUSE[o], color: () => '#4a90d9' };
  D.AirMen = { wantsTank: () => near, end() {} };
  D.AirSmokeShade = { setAir() {}, unit(sh) { smoked++; sh.uniforms.smokeShadeTest = { value: 1 }; }, litAt: () => 0.5 };
  D.FPDustTrail = { tex: t, load() {} };
  D.AirForm.install();
  A.enter(THREE, { scene });
});
afterEach(() => { near = false; A.toggle(true); D.CmdUnits.setAir(null); D.AirHurt.leave(); D.AirAhead.leave(); });

const eye = () => new THREE.Vector3(0, 20, 20);
function harv(nat, load = 0.5, state = 'harvest') {
  const obj = D.CmdUnits.unit('harvester', nat);
  return { obj, info: obj.userData, u: { id: id++, type: 'harvester', x: 0, y: 0, hp: 100, hpMax: 100, cargo: load * 700, cargoMax: 700, harvest: { state, tileX: 0, tileY: 0 } } };
}
function frame(list, n = 1, dt = 0.05) {
  for (let i = 0; i < n; i++) {
    for (const v of list) D.CmdUnits.draw(v, dt);
    D.CmdUnits.end(dt);
    D.AirHurt.update(dt);
  }
}
const codes = (g, n = g.attributes.position.count) => {
  const r = g.attributes.run.array, c = {};
  for (let i = 0; i < n; i++) c[r[i * 4 + 3]] = (c[r[i * 4 + 3]] || 0) + 1;
  return c;
};
const look = (K, i = 0) => Array.from(K.parts[0].batch.mesh.geometry.attributes.look.array.slice(i * 4, i * 4 + 4));
const shader = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: THREE.UniformsUtils.clone(L.uniforms), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh, {});
  return sh;
};
const geared = () => D.CmdUnits.group().children.filter((o) => o.visible && o.count && o.material.userData && o.material.userData.airGather).reduce((s, o) => s + o.count, 0);
const streams = (cam, zoom = 1) => {
  const out = [], deep = [0.5, 0.3, 0.2], pale = [0.6, 0.4, 0.28];
  A.streams(0.5, cam, out, { groundAt: () => 0, wind: { x: 2, z: 0 }, sun: { x: 0.7 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 } }, zoom, new Map(), () => {}, deep, pale, null, 1);
  return out;
};

describe('harvesters gathering seen from the ornithopter', () => {
  it('loads right after airbase and is hooked into flight only', () => {
    const html = read('index.html');
    assert.match(html, /js\/fp\/airbase\.js"><\/script>\s*<script src="js\/fp\/airgather\.js">/);
    assert.ok(html.indexOf('js/fp/gather.js') < html.indexOf('js/fp/airgather.js'));
    assert.ok(html.indexOf('js/fp/airgather.js') < html.indexOf('js/fp/effects.js'));
    const fly = read('js/fp/flyover.js');
    assert.ok(fly.includes('D.AirGather.enter(') && fly.includes('D.AirGather.leave()'));
    for (const f of ['js/fp/view.js', 'js/fp/command.js']) assert.ok(!read(f).includes('AirGather'));
    assert.equal(read('js/fp/airahead.js').split('D.AirGather.chores(').length, 3);
    assert.ok(!/Math\.random\(\)|D\.rng/.test(read('js/fp/airgather.js').replace(/Math\.random = /g, '')));
  });

  it('is prepared ahead in slices and hands over its shader', () => {
    const v = harv('usa'), K = v.obj.crowd.K, out = [], units = new Map([[1, v]]);
    let list = null;
    A.chores(units, null, out, (l, fn) => { list = l; return fn; });
    assert.equal(out.length, 1);
    let n = 0;
    while (!out[0](0.01)) assert.ok(++n < 5000);
    assert.ok(n > 2, 'built over several slices');
    assert.ok(list()[0][1].customProgramCacheKey().endsWith('-airgather'));
    D.CmdUnits.setAir(eye());
    D.CmdUnits.end(0.05);
    assert.equal(geared(), 1, 'links its shadow on the first frame');
    frame([], 3);
    assert.equal(geared(), 0);
    frame([v]);
    assert.equal(A.stats().onSpot, 0);
    assert.ok(A.twin(K).live.parts[0].batch.mesh.customDepthMaterial);
  });

  it('is drawn in flight only and leaves the plain hull alone', () => {
    const v = harv('usa'), K = v.obj.crowd.K, g = K.parts[0].geo, count = g.attributes.position.count;
    frame([v]);
    assert.equal(geared(), 0);
    D.CmdUnits.setAir(eye());
    frame([v]);
    assert.equal(geared(), 1);
    assert.equal(K.parts[0].batch.mesh.count, 0);
    assert.equal(v.obj.crowd.K, K);
    D.CmdUnits.asCommand(() => { frame([v]); assert.equal(geared(), 0); assert.equal(K.parts[0].batch.mesh.count, 1); });
    frame([v]);
    assert.equal(geared(), 1);
    assert.equal(g.attributes.position.count, count);
    assert.ok(!g.attributes.run);
    assert.ok(!K.parts[0].batch.mesh.material.customProgramCacheKey().includes('airgather'));
    const tank = D.CmdUnits.unit('combatTank', 'usa');
    assert.equal(A.swap({ obj: tank, u: v.u }, tank, tank.crowd, 0.05), false);
  });

  for (const nat of Object.keys(HOUSE)) {
    it(`keeps the gear of the ${nat} harvester across the light and detailed hulls`, () => {
      D.CmdUnits.setAir(eye());
      const v = harv(nat), K = v.obj.crowd.K;
      marks = 0;
      frame([v], 3);
      const W = A.twin(K), a = look(W.live);
      assert.ok(marks > 0, 'painted numbers');
      near = true;
      frame([v]);
      const N = W.live.near, b = look(N);
      assert.equal(N.parts[0].batch.mesh.count, 1);
      assert.ok(Math.abs(a[0] - b[0]) < 0.3 && Math.abs(a[1] - b[1]) < 0.01);
      assert.deepEqual(a.slice(2), b.slice(2));
      const ng = N.parts[0].geo, split = ng.userData.split[0];
      const far = codes(W.geo), full = codes(ng, split);
      for (const c of [far, full]) {
        assert.ok(c[3] > 0 && c[4] > 100, 'head and turning drum');
        if (nat === 'ger') assert.ok(c[5] > 100, 'elevator');
      }
      assert.equal(far[6], full[6], 'the same heap');
      assert.equal(ng.userData.split[1], W.geo.attributes.position.count);
      assert.ok(N.marks.length > 0);
      assert.ok(Object.keys(W.geo.attributes).length + 6 <= 16);
      for (const k of ['position', 'normal', 'run']) assert.ok(ng.attributes[k].array.every(Number.isFinite));
    });
  }

  it('keeps form shading, smoke shadows and a matte heap', () => {
    D.CmdUnits.setAir(eye());
    const v = harv('uk'), K = v.obj.crowd.K;
    frame([v]);
    const W = A.twin(K), s0 = smoked, sh = shader(W.mat);
    const n = smoked - s0;
    shader(K.parts[0].batch.mesh.material);
    assert.ok(n > 0 && n === smoked - s0 - n, 'as much smoke shadow as the plain hull');
    assert.ok(!A.broken);
    assert.equal(sh.uniforms.afLo, W.mat.userData.airForm.lo);
    assert.notEqual(W.mat.userData.airForm, K.parts[0].batch.mesh.material.userData.airForm);
    assert.ok(W.mat.userData.airForm.hi.value[3] > 0);
    assert.ok(sh.vertexShader.includes('attribute vec4 look') && sh.vertexShader.includes('run.w > 5.5'));
    assert.ok(sh.fragmentShader.includes('agMatte = 1.0'));
    assert.equal(sh.uniforms.agFloor, W.Q.U.agFloor);
    const depth = { uniforms: {}, vertexShader: THREE.ShaderLib.depth.vertexShader, fragmentShader: '' };
    W.Q.depth.onBeforeCompile(depth);
    assert.ok(depth.vertexShader.includes('transformed.y = runTo.y'));
  });

  it('tells empty, half and full apart from above', () => {
    const share = (f) => { const p = A.loadPose(f, []); let s = 0; for (let i = 0; i < 100; i++) s += A.cover(p[0], (i + 0.5) / 100) > 0.15 ? 1 : 0; return s / 100; };
    assert.equal(share(0), 0);
    assert.ok(share(0.5) > 0.35 && share(0.5) < 0.65, String(share(0.5)));
    assert.equal(share(1), 1);
    let was = 0;
    for (let i = 0; i <= 100; i++) {
      const r = A.loadPose(i / 100, [])[0];
      assert.ok(r >= was && r - was < 0.05, 'grows without a jump');
      was = r;
    }
    D.CmdUnits.setAir(eye());
    const list = [0, 0.5, 1].map((f) => harv('usa', f));
    frame(list);
    const W = A.twin(list[0].obj.crowd.K);
    assert.ok(look(W.live, 0)[2] < look(W.live, 1)[2] && look(W.live, 1)[2] < look(W.live, 2)[2]);
  });

  it('works, stops, stows and follows the hull without touching the simulation', () => {
    D.CmdUnits.setAir(eye());
    const v = harv('ger', 0.3, 'idle'), u0 = JSON.stringify(v.u);
    frame([v], 5);
    assert.equal(JSON.stringify(v.u), u0);
    const W = A.twin(v.obj.crowd.K), idle = look(W.live);
    assert.ok(idle[1] > 0.1);
    v.u.harvest.state = 'harvest';
    frame([v], 80);
    const a = look(W.live);
    frame([v], 5);
    const b = look(W.live);
    assert.ok(b[1] < 0.05 && a[0] !== b[0], 'lowered and turning');
    v.obj.position.set(30, 1, 10); v.obj.rotation.y = 1;
    frame([v]);
    const m = new THREE.Matrix4();
    W.live.parts[0].batch.mesh.getMatrixAt(0, m);
    m.elements.forEach((e, i) => assert.ok(Math.abs(e - v.obj.matrixWorld.elements[i]) < 1e-4));
    assert.deepEqual(A.rig(v.u.id).obj.matrixWorld.elements, v.obj.matrixWorld.elements);
    v.aloft = true;
    frame([v], 100);
    assert.equal(A.rig(v.u.id).S.down, 0);
    assert.equal(A.rig(v.u.id).S.spin, 0);
    v.aloft = false;
    frame([v], 80);
    v.u.harvest.state = 'moveToRefinery';
    frame([v], 100);
    assert.equal(A.rig(v.u.id).S.down, 0);
  });

  it('draws spice in through zoom and ahead of the drum', () => {
    D.CmdUnits.setAir(eye());
    const v = harv('usa');
    frame([v], 40);
    streams(eye());
    const out = streams(eye());
    assert.ok(out.length > 20);
    D.CmdUnits.end(0);
    assert.equal(streams(eye()).length, out.length, 'clearing up after the inset keeps them');
    const low = out.filter((p) => p.y < 1.5);
    assert.ok(low.filter((p) => p.z < -3).length > low.length * 0.8);
    for (const p of out) {
      assert.ok(p.aloft && p.airGather);
      for (const k of ['x', 'y', 'z', 'L', 'W', 'a', 'r', 'g', 'b']) assert.ok(Number.isFinite(p[k]));
      assert.ok(p.r <= 0.6 && p.g <= 0.45 && p.sun <= 0.5);
    }
    const arr = {};
    for (const k of ['iPos', 'iCol', 'iA', 'iB', 'iC', 'iD', 'iE']) arr[k] = new Float32Array(4);
    A.put(out[0], 0, arr);
    assert.equal(arr.iD[0], A.CODE);
    assert.ok(A.VERT.includes('iD.x < -12.5') && A.FRAG.includes('vD.x < -12.5') && A.VERT.includes('iB.y'));
    const fx = read('js/fp/effects.js');
    assert.ok(fx.includes('D.AirGather.VERT : \'\'}${GUNSMOKE') && fx.includes('D.AirGather.FRAG : \'\'}${GUNSMOKE'));
    const far = new THREE.Vector3(0, 100, 200);
    assert.equal(streams(far).length, 0);
    assert.ok(streams(far, 4).length > 20);
    assert.ok(A.calm(v.u.id, 20) > 0.5 && A.calm(v.u.id, 400) === 0);
    v.u.harvest.state = 'moveToRefinery';
    frame([v], 60);
    assert.equal(streams(eye()).length, 0);
  });

  it('keeps working when damaged and is charred on wrecks', () => {
    const camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
    camera.position.copy(eye());
    D.AirHurt.enter(THREE, { scene, camera, fx: { airPlume(h) { if (h) { h.wind = { x: 2, z: 0 }; h.budget = () => 1; } return true; } } });
    D.CmdUnits.setAir(eye());
    const v = harv('uk', 0.7);
    v.u.hp = 30;
    frame([v], 20);
    const W = A.twin(v.obj.crowd.K);
    const hurt = scene.getObjectByName('air-hurt').children.find((o) => o.visible && o.count && o.geometry.attributes.aHurt && o.geometry.attributes.run);
    assert.ok(hurt);
    assert.equal(hurt.material.customProgramCacheKey(), 'air-hurt-gather');
    assert.ok(hurt.geometry.attributes.look.array[2] > 0.5);
    assert.ok(shader(hurt.material).vertexShader.includes('attribute vec4 look'));
    const K = v.obj.crowd.K;
    D.CmdUnits.wreck(v);
    const plain = v.obj.crowd.burnt;
    frame([v]);
    assert.equal(W.burnt.fallback[0].mesh.count, 1);
    assert.equal(W.burnt.fallback[0].mesh.material, D.CmdUnits.kit.burnt());
    assert.equal(v.obj.crowd.K, K);
    assert.equal(v.obj.crowd.burnt, plain);
    assert.ok(!W.dead.attributes.run);
    assert.equal(W.dead.attributes.position.count, W.geo.attributes.position.count - codes(W.geo)[6]);
    const s = W.dead.attributes.surf.array;
    for (let i = W.dead.userData.kept; i < s.length / 4; i++) assert.ok(!(Math.round(s[i * 4]) === 5 && s[i * 4 + 3] > 1.5));
    near = true;
    frame([v]);
    assert.equal(W.burnt.fallbackNear[0].mesh.count, 1);
    D.CmdUnits.asCommand(() => { frame([v]); assert.equal(W.burnt.fallbackNear[0].mesh.count, 0); });
  });
});
