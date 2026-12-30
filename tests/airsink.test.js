'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['quicksand', 'rain', 'airrain', 'cmdterrain', 'cmdworm', 'airsink']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2, A = D.AirSink, DT = 1 / 30;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
});

function rig() {
  let pits = [];
  const drawn = [], churned = [];
  D.CmdUnits = { draw: (v) => drawn.push(v.obj.position.clone()) };
  const U = { uPits: { value: 0 }, tRel0: { value: null }, tG: { value: null }, uField: { value: new THREE.Vector4(1, 1, 10, 10) }, uSand: { value: new THREE.Vector3(0.47, 0.335, 0.21) } };
  const ground = { U, heightAt: () => 0, roomAt: () => 80, setPits: (l) => { pits = l; U.uPits.value = l.length ? 1 : 0; },
    churnAt: (x, z) => pits.reduce((h, P) => h + D.CmdTerrain.churn(P, x - P.x, z - P.z), 0) };
  const scene = new THREE.Scene(), layer = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  camera.position.set(220, 50, 300);
  D.CmdWorms.init(THREE, layer);
  const w = { id: 1, x: 30, y: 30, phase: 'surface', phaseT: 0, chew: { 1: { n: 1 } }, swallows: 0 };
  const game = { worms: [w], units: [], buildings: [], fx: [] };
  const env = { game, ground, fx: { heave() {}, churn: (l) => churned.push(l.length) }, inView: () => true, seen: () => true };
  const units = new Map();
  const unit = (id, x, z, solid = true) => {
    const obj = new THREE.Group();
    obj.position.set(x, 0, z);
    obj.crowd = solid ? { K: {} } : { men: [] };
    return { u: { id, type: solid ? 'combatTank' : 'infantry', x: x / 10, y: z / 10, hp: 50, hpMax: 100 }, obj, info: { height: 3, len: 7 }, hull: 0 };
  };
  const ctx = { scene, camera, ground, U, sun: new THREE.DirectionalLight(0xffffff, 4), hemi: new THREE.HemisphereLight(), dir: new THREE.Vector3(0.8, 0.5, 0).normalize(), units, breeze: { x: 1, z: 0 } };
  const run = (n) => { for (let i = 0; i < n; i++) { w.phaseT += DT; D.CmdWorms.sync(env, DT); A.update(DT); } };
  const gulp = (v) => { v.u.hp = 0; game.fx.push({ type: 'explode', x: v.u.x, y: v.u.y, color: '#c2a05a' }); };
  return { ground, scene, layer, w, game, units, unit, ctx, run, gulp, drawn, churned };
}

describe('quicksand seen from the air', () => {
  it('shades the running sand inside the existing block, with no new sampler', () => {
    const S = D.CmdTerrain.shader;
    const m = S.patch({}, 'fly-ground', {}, '', '', 'float gFoot;' + S.groundHead, S.groundBody.replace('float rip = sin(ph * 6.2832);', 'float rip = rp.z * 8.0;'), '', '');
    const compile = () => {
      const sh = { uniforms: {}, vertexShader: '', fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}' };
      m.onBeforeCompile(sh);
      return sh;
    };
    const plain = compile().fragmentShader;
    A.dress(m);
    const sh = compile(), src = sh.fragmentShader;
    assert.ok(src.includes('aqFlow(on') && sh.uniforms.uAqK);
    assert.equal((src.match(/sampler/g) || []).length, (plain.match(/sampler/g) || []).length);
    assert.equal((src.match(/tMap/g) || []).length, (plain.match(/tMap/g) || []).length);
    assert.ok(src.indexOf('aqFlow(on') > src.indexOf('if (uPits > 0.5 && G.a > 0.004) {'));
    assert.ok(D.FPAirRain.splice(src, false), 'rain still fits');
    assert.equal(A.splice('void main() {}'), null);
    const fly = read('js/fp/flyover.js'), html = read('index.html');
    for (const k of ['dress', 'enter', 'update', 'leave', 'swallow']) assert.ok(fly.includes(`D.AirSink.${k}(`));
    assert.ok(fly.indexOf('D.AirSink.dress(') < fly.indexOf('D.FPAirRain.dress('));
    assert.ok(html.indexOf('js/fp/airsink.js') > 0 && html.indexOf('js/fp/airsink.js') < html.indexOf('js/fp/flyover.js'));
  });

  it('drags a hull round and under smoothly, keeping it in view for a while', () => {
    const f = { r0: 12, a0: 0.4, R: 21, under: 0.15, tilt: 0.5 }, g = {};
    let last = null;
    for (let t = 0; t <= A.SINK; t += DT) {
      A.drag(f, t, g);
      if (last) assert.ok(Math.hypot(g.x - last.x, g.z - last.z) < 1.2 && Math.abs(g.under - last.under) < 0.2);
      else assert.ok(Math.abs(Math.hypot(g.x, g.z) - 12) < 1e-6 && Math.abs(g.under - 0.15) < 1e-6);
      last = Object.assign({}, g);
    }
    assert.ok(A.drag(f, 1.0, {}).under < 0.8, 'still in view after a second');
    assert.ok(A.drag(f, A.SINK, {}).under > 1.5, 'fully under at the end');
  });

  it('raises dust with the funnel, swallows hulls and settles', () => {
    const R = rig();
    A.enter(THREE, R.ctx);
    R.run(45);
    assert.equal(A.stats().drawn, 1);
    assert.equal(R.churned[R.churned.length - 1], 1, 'tracks are still erased');
    const tank = R.unit(1, 302, 300), twin = R.unit(1, 302, 300);
    R.units.set(1, tank);
    for (let i = 0; i < 20; i++) (D.CmdWorms.carry(tank, DT), D.CmdWorms.carry(twin, DT));
    assert.ok(Math.hypot(2 + tank.shift[0], tank.shift[2]) > 8, 'held out on the wall');
    assert.ok(!twin.airHeld && twin.shift[0] < 0, "the inset's stand-in is left alone");
    const man = R.unit(2, 305, 300, false);
    R.gulp(man);
    assert.equal(A.swallow(R.game, man), false);
    const u = tank.u;
    R.gulp(tank);
    assert.equal(A.swallow(R.game, tank), true);
    assert.equal(u.hp, 0);
    R.run(110);
    assert.equal(A.stats().falling, 0);
    assert.ok(R.drawn[R.drawn.length - 1].y < R.drawn[0].y - 4);
    R.game.worms = [];
    R.run(120);
    assert.equal(A.stats().drawn, 0);
    R.run(300);
    assert.equal(A.stats().funnels, 0);
    A.leave();
    D.CmdWorms.clear(R.ground);
  });

  it('leaves nothing behind when landing mid-event', () => {
    const R = rig();
    A.enter(THREE, R.ctx);
    R.run(45);
    const veil = R.layer.children[0];
    assert.ok(veil && Object.prototype.hasOwnProperty.call(veil, 'onBeforeRender'));
    veil.onBeforeRender(null, new THREE.Scene());
    assert.equal(veil.geometry.drawRange.count, Infinity, 'the inset keeps the shared veil');
    const tank = R.unit(1, 308, 300);
    R.units.set(1, tank);
    D.CmdWorms.carry(tank, DT);
    R.gulp(tank);
    A.swallow(R.game, tank);
    R.run(5);
    D.CmdWorms.clear(R.ground);
    A.leave();
    assert.equal(R.scene.children.length, 0);
    assert.equal(D.CmdWorms.air, null);
    assert.equal(A.stats(), null);
    assert.ok(!Object.prototype.hasOwnProperty.call(veil, 'onBeforeRender'));
  });
});
