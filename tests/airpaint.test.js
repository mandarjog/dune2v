'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
for (const f of ['armor', 'numbers', 'ww1', 'scars', 'models', 'fieldpaint', 'gather', 'airbase', 'airgather', 'airride', 'airform', 'airpaint', 'airahead', 'plume', 'craters', 'airfield', 'airhurt', 'airsteady', 'cmdunits']) require(fp(f));
const D = globalThis.Dune2, A = D.AirPaint, F = D.FPFieldPaint;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOUSE = { usa: 'atreides', ger: 'harkonnen', uk: 'ordos' };
let THREE, scene, camera, remains, near = false, id = 6;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const { mergeGeometries } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'addons', 'utils', 'BufferGeometryUtils.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }), mergeGeometries };
  D.FPSoldiers = { init() {} };
  D.FPModels.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  D.FPNumbers.batch = () => ({ end() {}, add() {} });
  scene = new THREE.Scene();
  D.CmdUnits.init(THREE, scene);
  D.Seats = { houseId: (o) => HOUSE[o], color: () => '#4a90d9' };
  D.AirMen = { wantsTank: () => near, end() {} };
  D.FPDustTrail = { tex: t, load() {} };
  D.AirRide.install && D.AirRide.install();
  D.AirForm.install();
  A.install();
  camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000); camera.position.set(0, 30, 20);
  remains = [];
  const fx = { group: new THREE.Group(), impact() {}, explode() {}, churn() {} };
  D.AirField.enter(THREE, { scene, camera, terrain: { heightAt: () => 0, surfaceAt: () => 'sand', churnAt: () => 0 }, fx, remains });
  D.AirHurt.enter(THREE, { scene, camera, fx });
  D.AirSteady.enter(THREE, { scene, camera, units: D.CmdUnits.group() });
});
afterEach(() => { near = false; A.off = false; D.CmdUnits.setAir(null); });

const tank = (nat = 'usa', type = 'combatTank') => {
  const obj = D.CmdUnits.unit(type, nat);
  return { obj, info: obj.userData, u: { id: id++, type, owner: nat, x: 0, y: 0, hp: 100, hpMax: 100 } };
};
function frame(list, n = 1, dt = 0.05) {
  for (let i = 0; i < n; i++) {
    for (const v of list) D.CmdUnits.draw(v, dt);
    D.CmdUnits.end(dt);
    D.AirField.update(dt); D.AirHurt.update(dt); D.AirSteady.update(dt);
  }
}
const shader = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: THREE.UniformsUtils.clone(L.uniforms), vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh, {});
  return sh;
};
const rows = (m) => { const a = m.geometry.attributes.aPaint; return Array.from({ length: m.count }, (_, i) => a.getX(i)); };
const drawn = (name) => scene.getObjectByName(name).children.filter((o) => o.isInstancedMesh && o.visible && o.count && o.geometry.attributes.aPaint && o.geometry.attributes.position.count > 3);
const same = (r, nat, uid) => assert.deepEqual(Array.from(A.read(r).slice(0, 32)), Array.from(F.lookOf(nat, uid).v.slice(0, 32)));

describe('hand-brushed camouflage seen from the ornithopter', () => {
  it('is loaded after the form shading and prepared ahead of takeoff', () => {
    assert.match(read('index.html'), /airform\.js"><\/script>\s*<script src="js\/fp\/airpaint\.js"/);
    assert.ok(read('js/fp/airahead.js').includes('D.AirPaint.prepare('));
    assert.ok(read('js/fp/flyover.js').includes('D.AirPaint.leave('));
    for (const f of ['view', 'command', 'fieldpaint']) assert.ok(!read(`js/fp/${f}.js`).includes('AirPaint'), f);
    const r = Math.random; let calls = 0;
    Math.random = () => { calls++; return r(); };
    try { let n = 0; while (!A.prepare(THREE, null, 2) && n < 500) n++; } finally { Math.random = r; }
    assert.equal(calls, 0);
    assert.ok(A.ready && !A.broken);
    assert.equal(A.U.apTex.value, F.U.fpTex.value, 'reuses the baked texture');
  });

  it('gives each tank the paint of the tank view on light and detailed hulls', () => {
    D.CmdUnits.setAir(camera.position);
    for (const nat of ['usa', 'ger', 'uk']) {
      id = Math.ceil(id / 6) * 6;
      const L = Array.from({ length: 6 }, () => tank(nat)), K = L[0].obj.crowd.K;
      frame(L);
      const light = K.parts.map((p) => rows(p.batch.mesh));
      light.forEach((R) => R.forEach((r, i) => same(r, nat, L[i].u.id)));
      assert.equal(new Set(L.map((v) => v.obj.crowd.ap.look.s)).size, 6);
      near = true; frame(L, 15);
      assert.deepEqual(K.near.parts.map((p) => rows(p.batch.mesh)), light);
      near = false; frame(L, 15);
      const o = D.FPWW1.build('combatTank', nat);
      D.FPWW1.vary(o, L[0].u.id);
      const hull = F.of(o).hull;
      assert.deepEqual(Array.from(A.read(light[0][0]).slice(0, 36)), Array.from(hull.slice(0, 36)));
    }
  });

  it('holds across the dissolve, on damaged hulls and on wrecks', () => {
    D.CmdUnits.setAir(camera.position);
    const v = tank('ger', 'siegeTank'), K = v.obj.crowd.K;
    frame([v], 3);
    D.AirSteady.prepare(K.parts[0].batch.mesh);
    const want = v.obj.crowd.ap.rows.slice().sort((a, b) => a - b);
    near = true; frame([v]);
    const mid = drawn('air-steady');
    assert.equal(mid.length, K.parts.length * 2);
    assert.deepEqual(mid.map((m) => rows(m)[0]).sort((a, b) => a - b), want.concat(want).sort((a, b) => a - b));
    for (const m of mid) assert.equal(shader(m.material).uniforms.apOn, A.U.apOn);
    frame([v], 15);
    v.u.hp = 30; frame([v], 10);
    const hurt = drawn('air-hurt');
    assert.ok(hurt.length);
    assert.deepEqual(hurt.map((m) => rows(m)[0]).sort((a, b) => a - b), want);
    assert.notEqual(hurt[0].geometry.attributes.aPaint, K.near.parts[0].geo.attributes.aPaint);
    assert.equal(shader(hurt[0].material).uniforms.apOn, A.U.apOn);
    assert.equal(hurt[0].material.customProgramCacheKey(), 'air-hurt');
    near = false; frame([v]);
    assert.deepEqual(drawn('air-steady').map((m) => rows(m)[0]).sort((a, b) => a - b), want.concat(want).sort((a, b) => a - b));
    frame([v], 15);
    const uid = v.u.id;
    remains.push({ v, age: 0, y: 0, sink: 0 });
    D.CmdUnits.wreck(v);
    v.u = null;
    frame([v], 5);
    const dead = drawn('air-field');
    assert.ok(dead.length);
    for (const m of dead) same(rows(m)[0], 'ger', uid);
    const sh = shader(dead[0].material);
    assert.equal(sh.uniforms.apOn, A.U.apOn);
    assert.ok(sh.vertexShader.includes('vPaint = aPaint;') && sh.fragmentShader.includes('afField'));
    assert.equal(dead[0].material.customProgramCacheKey(), 'air-hulk');
  });

  it('is a branch of the existing shader and keeps the flank shading', () => {
    const K = tank('usa').obj.crowd.K, m = K.parts[0].batch.mesh.material, sh = shader(m);
    assert.ok(!m.customProgramCacheKey().includes('ap0'));
    assert.ok(sh.fragmentShader.includes('if (apOn > 0.5 && vPaint > 0.5'));
    assert.ok(sh.fragmentShader.includes('col = mix(col, camoA, a1);'), 'the old paint is still there');
    assert.ok(sh.fragmentShader.includes('afField') && sh.fragmentShader.includes('sideBand.w'));
    assert.ok(sh.fragmentShader.includes('textureGrad(apTex') && sh.fragmentShader.includes('c = mix(c, l7.rgb, far);'));
    assert.ok(A.U.apK.value[0] < 1, 'quieter outlines');
    assert.ok(Object.keys(K.parts[0].geo.attributes).length + 7 <= 16);
    assert.equal(A.splice({ vertexShader: '', fragmentShader: '' }), null);
    const ground = shader(D.FPWW1.livery('usa').ground);
    assert.ok(!ground.fragmentShader.includes('apPaint'), 'tank view untouched');
  });

  it('is off in the command view and the inset, and survives landing', () => {
    const v = tank('uk'), K = v.obj.crowd.K;
    frame([v]);
    assert.equal(A.U.apOn.value, 0);
    D.CmdUnits.setAir(camera.position); frame([v]);
    assert.equal(A.U.apOn.value, 1);
    assert.equal(D.CmdUnits.asCommand(() => A.U.apOn.value), 0);
    assert.equal(A.U.apOn.value, 1);
    const was = Array.from(A.read(rows(K.parts[0].batch.mesh)[0]).slice(0, 32));
    D.CmdUnits.setAir(null); A.leave(); frame([v]);
    assert.equal(A.U.apOn.value, 0);
    D.CmdUnits.setAir(camera.position); frame([v]);
    assert.deepEqual(Array.from(A.read(rows(K.parts[0].batch.mesh)[0]).slice(0, 32)), was);
  });

  it('keeps rows when a batch grows', () => {
    D.CmdUnits.setAir(camera.position);
    const L = Array.from({ length: 300 }, () => tank('usa', 'trike')), K = L[0].obj.crowd.K;
    frame(L);
    rows(K.parts[0].batch.mesh).forEach((r, i) => same(r, 'usa', L[i].u.id));
  });

  it('has an off switch and falls back to the old paint', () => {
    assert.ok(read('js/fp/airpaint.js').includes('airpaint=0'));
    const v = tank('usa'), m = v.obj.crowd.K.parts[0].batch.mesh.material;
    D.CmdUnits.setAir(camera.position);
    A.off = true;
    assert.equal(A.U.apOn.value, 0);
    A.off = false;
    assert.equal(A.U.apOn.value, 1);
    shader(m);
    A.drop(new Error('test'));
    assert.equal(A.U.apOn.value, 0);
    assert.ok(m.customProgramCacheKey().includes('-ap0'));
    const sh = shader(m);
    assert.ok(!sh.fragmentShader.includes('apPaint') && sh.fragmentShader.includes('afField'));
    frame([v]);
  });
  it('reads the heap of a harvester without the packed paint row', () => {
    const src = read('js/fp/airgather.js');
    const raw = src.split('\n').filter((l) => /\blook\.[wa]\b/.test(l) && !l.includes('vec4 agLook()'));
    assert.deepEqual(raw, []);
    assert.ok(src.includes('agG = agLook().w *'));
  });
});
