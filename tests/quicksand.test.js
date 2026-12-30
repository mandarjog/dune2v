'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['quicksand', 'worm', 'effects', 'cmdterrain', 'cmdworm']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2, Q = D.FPQuicksand;
const LOOK = { r: 20, depth: 10, rim: 1.5, wake: 1.5, bank: 0.5 };
const DT = 1 / 30;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: {} };
  D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7) };
});

const worm = (o) => Object.assign({ id: 1, x: 30, y: 30, phase: 'rumble', phaseT: 0, chew: {}, swallows: 0 }, o);
/** Run a worm through its visit, calling fn(w | null) each frame. */
function visit(w, fn, { rumble = 2, surface = 3, after = 14, speed = 0 } = {}) {
  const go = (phase, secs) => {
    w.phase = phase; w.phaseT = 0;
    for (let t = 0; t < secs; t += DT) { w.phaseT += DT; if (phase === 'surface') w.x += speed * DT; fn(w); }
  };
  go('rumble', rumble); go('surface', surface); go('dive', 0.8);
  for (let t = 0; t < after; t += DT) fn(null);
}

describe('quicksand lifecycle', () => {
  it('sags, opens, fills in and settles without jumps', () => {
    const w = worm(), v = Q.create(w, LOOK);
    let last = 0, jump = 0, deepest = 0, sag = 0, alive = true, lingered = 0, wake = 0;
    visit(w, (s) => {
      if (!alive) return;
      alive = Q.step(v, s, DT);
      jump = Math.max(jump, Math.abs(v.pit.depth - last));
      last = v.pit.depth;
      deepest = Math.max(deepest, last);
      wake = Math.max(wake, v.pit.wake);
      if (s && s.phase === 'rumble') sag = last;
      if (!s && alive) lingered++;
    }, { speed: 2.4 });
    assert.ok(sag > 0.5 && sag < LOOK.depth * 0.4, 'sag ' + sag);
    assert.ok(deepest > LOOK.depth * 0.9);
    assert.ok(wake > 0.5, 'leaves a wake');
    assert.ok(jump < 1.2, 'jump ' + jump);
    assert.ok(lingered * DT > 2, 'lingers after the worm is gone');
    assert.ok(!alive && last < 0.05);
  });
  it('covers the units it can swallow and stays on the true spot', () => {
    const w = worm({ phase: 'surface' }), v = Q.create(w, LOOK);
    for (let i = 0; i < 90; i++) (w.x += 2.4 * DT), Q.step(v, w, DT);
    assert.ok(Math.abs(v.pit.x - w.x * 10) < 3);
    assert.ok(Q.height(v.pit, 0, D.config.worms.swallowRadiusTiles * 10) < -0.5);
    assert.equal(Q.height(v.pit, Q.REACH * v.pit.r + 1, 0), 0);
  });
  it('never holds harvesters or saboteurs', () => {
    const w = worm({ phase: 'surface', chew: { 1: { n: 1 }, 2: { n: 1 }, 3: { n: 1 } } }), v = Q.create(w, LOOK);
    Q.step(v, w, DT);
    const u = (id, type) => ({ id, type, x: 30, y: 30, hp: 50 });
    assert.ok(Q.holds(v, u(1, 'combatTank')));
    assert.ok(!Q.holds(v, u(2, 'harvester')));
    assert.ok(!Q.holds(v, u(3, 'saboteur')));
  });
});

describe('quicksand erases tracks', () => {
  const make = () => {
    const fx = D.FPEffects.create(THREE, new THREE.Scene()), cam = new THREE.PerspectiveCamera();
    fx.setView(cam, () => 0);
    fx.setOverhead(true);
    return fx;
  };
  const lay = (fx, x0, x1, z) => {
    const run = [null, null], d = { x: 1, z: 0 };
    for (let x = x0; x < x1; x += 2) fx.tracks({ x, z, d }, { x: x + 2, z, d }, 1.4, 0.6, run);
    fx.endTracks(run);
  };
  const count = (fx, x0, x1, z) => {
    const g = fx.group.children.find((o) => o.geometry.attributes.across).geometry, P = g.attributes.position.array, M = g.attributes.mark.array;
    let n = 0;
    for (let i = 0; i < g.drawRange.count / 6; i++) if (P[i * 12] >= x0 && P[i * 12] <= x1 && Math.abs(P[i * 12 + 2] - z) < 5 && M[i * 16 + 3] > 0.1) n++;
    return n;
  };
  const run = (fx, s) => { for (let t = 0; t < s; t += DT) fx.update(DT); };

  it('for good along its path, and leaves later tracks alone', () => {
    const fx = make();
    lay(fx, 200, 500, 300); lay(fx, 200, 500, 400);
    run(fx, 0.1);
    const on = count(fx, 310, 360, 300), off = count(fx, 310, 360, 400), beyond = count(fx, 440, 480, 300);
    assert.ok(on > 10);
    const w = worm(), v = Q.create(w, LOOK);
    let alive = true;
    visit(w, (s) => {
      if (alive) alive = Q.step(v, s, DT);
      fx.churn(alive && v.pit.erase > 0 ? [v.pit] : []);
      fx.update(DT);
    }, { speed: 2.4 });
    assert.equal(count(fx, 310, 360, 300), 0);
    assert.equal(count(fx, 310, 360, 400), off);
    assert.equal(count(fx, 440, 480, 300), beyond);
    lay(fx, 300, 370, 300);
    run(fx, 2);
    assert.ok(count(fx, 310, 360, 300) >= on * 0.9);
  });
  it('fades quickly with a soft edge', () => {
    const fx = make();
    lay(fx, 200, 400, 300);
    run(fx, 0.1);
    const n = count(fx, 295, 305, 300);
    fx.churn([{ x: 300, z: 300, erase: 25 }]);
    fx.update(DT);
    assert.equal(count(fx, 295, 305, 300), n, 'not cut off in one frame');
    run(fx, 1);
    assert.equal(count(fx, 295, 305, 300), 0);
    const g = fx.group.children.find((o) => o.geometry.attributes.across).geometry, P = g.attributes.position.array, M = g.attributes.mark.array;
    let soft = 0;
    for (let i = 0; i < g.drawRange.count / 6; i++) if (Math.abs(P[i * 12] - 300) < 30 && M[i * 16 + 3] > 0.1 && M[i * 16 + 3] < 0.9) soft++;
    assert.ok(soft > 0);
  });
  it('takes scorch marks too', () => {
    const fx = make();
    fx.explode(new THREE.Vector3(300, 0, 300), 1.8);
    run(fx, 1);
    const marks = () => fx.group.children.filter((o) => o.material.isMeshBasicMaterial && o.visible).length;
    assert.ok(marks() > 0);
    fx.churn([{ x: 300, z: 300, erase: 25 }]);
    run(fx, 1);
    assert.equal(marks(), 0);
  });
});

describe('quicksand in the views', () => {
  const unit = (id, type, x, z) => {
    const obj = new THREE.Group();
    obj.rotation.order = 'YXZ';
    obj.position.set(x, 0, z);
    return { u: { id, type, x: x / 10, y: z / 10, hp: 50 }, obj, info: { height: 3, len: 7 }, parts: { contact: { visible: true }, soldiers: [] }, ring: { visible: true }, hull: 0, tilt: 0, roll: 0 };
  };
  const gulp = (game, v) => { v.u.hp = 0; game.fx.push({ type: 'explode', x: v.u.x, y: v.u.y, color: '#c2a05a' }); };

  it('command view: sinks, swallows, lingers and clears', () => {
    let pits = [];
    const drawn = [], churned = [];
    D.CmdUnits = { draw: (v) => drawn.push(v.obj.position.y) };
    const ground = { U: {}, heightAt: () => 0, roomAt: () => 80, setPits: (l) => (pits = l), churnAt: (x, z) => pits.reduce((h, P) => h + D.CmdTerrain.churn(P, x - P.x, z - P.z), 0) };
    const layer = new THREE.Group();
    D.CmdWorms.init(THREE, layer);
    const w = worm({ phase: 'surface', chew: { 1: { n: 1 }, 2: { n: 1 } } });
    const game = { worms: [w], units: [], buildings: [], fx: [] };
    const env = { game, ground, fx: { heave() {}, churn() {}, dustColor: null }, inView: () => true, seen: () => true };
    for (let i = 0; i < 45; i++) D.CmdWorms.sync(env, DT);
    env.fx = { heave() {}, churn: (l) => churned.push(l.length) };
    D.CmdWorms.sync(env, DT);
    assert.equal(churned[0], 1);
    assert.equal(pits.length, 1);
    const tank = unit(1, 'combatTank', 308, 300), harv = unit(2, 'harvester', 308, 300);
    tank.obj.crowd = harv.obj.crowd = { K: {} };
    for (let i = 0; i < 20; i++) (D.CmdWorms.carry(tank, DT), D.CmdWorms.carry(harv, DT));
    assert.ok(tank.held && tank.shift[1] < ground.churnAt(308 + tank.shift[0], 300) - 0.3);
    assert.ok(!harv.held && Math.abs(harv.shift[1] - ground.churnAt(308, 300)) < 1e-6);
    gulp(game, tank);
    D.CmdWorms.swallow(game, tank);
    assert.equal(D.CmdWorms.falling(), 1);
    for (let i = 0; i < 70; i++) D.CmdWorms.sync(env, DT);
    assert.equal(D.CmdWorms.falling(), 0);
    assert.ok(drawn[drawn.length - 1] < drawn[0] - 3);
    game.worms = [];
    for (let i = 0; i < 30; i++) D.CmdWorms.sync(env, DT);
    assert.equal(pits.length, 1);
    for (let i = 0; i < 400; i++) D.CmdWorms.sync(env, DT);
    assert.equal(pits.length, 0);
    assert.equal(layer.children.length, 0);
    D.CmdWorms.clear(ground);
  });

  it('tank view: sinks swallowed units and cleans up', () => {
    const scene = new THREE.Scene(), terrain = { group: new THREE.Group(), heightAt: () => 0 };
    const mesh = new THREE.Mesh(); mesh.name = 'terrain'; terrain.group.add(mesh);
    const fx = { churn() {}, swirl() {}, sift() {} };
    const w = worm({ phase: 'surface', chew: { 1: { n: 1 }, 2: { n: 1 }, 3: { n: 1 } } });
    const game = { fx: [] };
    const v = D.FPWorm.create(THREE, scene);
    const tank = unit(1, 'combatTank', 308, 300), harv = unit(2, 'harvester', 300, 308), me = unit(3, 'combatTank', 292, 300);
    me.driven = true;
    const all = [tank, harv, me];
    for (const u of all) scene.add(u.obj);
    const frame = () => {
      for (const u of all) { u.obj.position.set(u.u.x * 10, 0, u.u.y * 10); u.obj.rotation.set(0, 0, 0); D.FPWorm.carry(u, DT); }
      D.FPWorm.update(THREE, v, w, DT, terrain, fx);
      D.FPWorm.tend(DT);
    };
    for (let i = 0; i < 60; i++) frame();
    assert.ok(mesh.renderOrder < 0);
    assert.ok(tank.obj.position.y < -1);
    assert.equal(harv.obj.position.y, 0);
    assert.equal(me.obj.position.y, 0);
    gulp(game, tank); gulp(game, harv);
    assert.equal(D.FPWorm.swallow(game, harv), false);
    all.length = 1;
    assert.equal(D.FPWorm.swallow(game, tank), true);
    all.shift();
    const y0 = tank.obj.position.y;
    for (let i = 0; i < 40; i++) frame();
    assert.ok(tank.obj.position.y < y0 - 1);
    D.FPWorm.clear();
    assert.equal(tank.obj.parent, null, 'leaving the view drops sinking units');
    let n = 0;
    while (D.FPWorm.linger(THREE, v, DT, terrain, fx) && n < 1000) n++;
    assert.ok(n * DT > 2 && n < 1000);
    scene.remove(v.group);
    D.FPWorm.dispose(v);
    assert.equal(mesh.renderOrder, 0);
    assert.equal(D.FPWorm.busy, false);
  });
});
