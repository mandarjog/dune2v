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

});
afterEach(() => { D.CmdUnits.setAir(null); D.AirHurt.leave(); D.AirAhead.leave(); });

const harv = (nat) => {
  const obj = D.CmdUnits.unit('harvester', nat);
  return { obj, info: obj.userData, u: { id: id++, type: 'harvester', x: 0, y: 0, hp: 100, hpMax: 100, cargo: 350, cargoMax: 700, harvest: { state: 'harvest', tileX: 0, tileY: 0 } } };
};
const frame = (v) => {
  D.CmdUnits.setAir(new THREE.Vector3(0, 20, 20));
  for (let i = 0; i < 3; i++) { D.CmdUnits.draw(v, 0.05); D.CmdUnits.end(0.05); }
};
const ahead = (v) => {
  const out = [];
  A.chores(new Map([[1, v]]), null, out);
  assert.equal(out.length, 1);
  let n = 0;
  while (!out[0](1)) assert.ok(++n < 5000);
};

describe('harvester gear prepared before the tank view', () => {
  it('is built ahead and lets the pilot land', () => {
    const v = harv('usa'), K = v.obj.crowd.K;
    ahead(v);
    assert.equal(A.broken, false);
    assert.ok(A.twin(K));
    A.enter(THREE, { scene });
    frame(v);
    assert.equal(A.broken, false);
    assert.ok(A.twin(K));
    assert.doesNotThrow(() => A.leave());
  });

  it('builds again on takeoff after a failed attempt', () => {
    const v = harv('ger'), K = v.obj.crowd.K, plan = D.FPGather.PLANS.ger, make = plan.make;
    plan.make = () => { throw new Error('forced'); };
    const warn = console.warn;
    console.warn = () => {};
    try { ahead(v); } finally { plan.make = make; console.warn = warn; }
    assert.equal(A.broken, true);
    A.enter(THREE, { scene });
    frame(v);
    assert.equal(A.broken, false);
    assert.ok(A.twin(K));
    assert.doesNotThrow(() => A.leave());
  });
});
