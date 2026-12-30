'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['plume', 'airhurt']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE, scene, fx, host, K, N;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: { ww1strike: { arm: new THREE.Texture() } } };
  D.FPArmor = { material: () => new THREE.MeshStandardMaterial() };
  const tree = new THREE.Group(), t = new THREE.Group();
  t.position.set(0, 2.5, -1.5); tree.add(t);
  const part = (p, geo) => ({ path: p, geo, batch: { mesh: { material: new THREE.MeshStandardMaterial() } } });
  const box = () => new THREE.BoxGeometry(3.6, 2.5, 7).translate(0, 1.25, 0).toNonIndexed();
  const tur = () => new THREE.BoxGeometry(1.8, 1, 1.8).translate(0, 0.5, 0).toNonIndexed();
  K = { info: { len: 7, height: 3, half: 1.8 }, tree, parts: [part([], box()), part([0], tur())] };
  N = { parts: [part([], box()), part([0], tur())] };
});
afterEach(() => { D.AirHurt.toggle(true); D.AirHurt.leave(); });

function takeoff() {
  scene = new THREE.Scene(); host = null;
  fx = { airPlume(h) { if (h === undefined) return true; host = h; if (h) { h.wind = { x: 2, z: 0 }; h.budget = () => 1; } return true; } };
  const camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000); camera.position.set(300, 30, 270);
  D.AirHurt.enter(THREE, { scene, camera, fx });
}
function tank(id, x, z, health) {
  const obj = K.tree.clone();
  obj.scale.setScalar(1.1); obj.position.set(x, 0, z); obj.updateMatrixWorld(true);
  obj.crowd = { K, s: 1.1, wear: new THREE.Color(id / 100, 0.5, 0.5) };
  return { obj, u: { id, hp: health * 100, hpMax: 100 }, info: { len: 7.7, height: 3.3 } };
}
let cards = [];
function frame(list, near) {
  for (const v of list) {
    const B = D.AirHurt.take(v, v.obj, v.obj.crowd, near || null, 0.05);
    if (B) { B[0].add(v.obj.matrixWorld, v.obj.crowd.wear); B[1].add(v.obj.children[0].matrixWorld, v.obj.crowd.wear); }
  }
  D.AirHurt.update(0.05);
  cards = [];
  if (host) host.update(0.05, { x: 300, y: 30, z: 270 }, cards);
}
const run = (s, list, near) => { for (let t = 0; t < s; t += 0.05) frame(list, near); };
const hulls = () => scene.getObjectByName('air-hurt').children.filter((o) => o.visible && o.geometry.attributes.aHurt && o.geometry.attributes.position.count > 3);

describe('damaged tanks seen from the ornithopter', () => {
  it('is loaded before the flight view', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const at = html.indexOf('js/fp/airhurt.js');
    assert.ok(at > 0 && at < html.indexOf('js/fp/flyover.js'));
  });

  it('leaves sound tanks alone and keeps each tank its own damage across reordering and the model switch', () => {
    takeoff();
    const a = tank(1, 295, 300, 0.2), b = tank(2, 305, 300, 0.6), c = tank(3, 300, 310, 1);
    run(0.5, [a, b, c]);
    assert.equal(D.AirHurt.stats().hulls, 2);
    const read = () => {
      const m = hulls()[0], out = {};
      for (let i = 0; i < m.count; i++) out[m.instanceColor.array[i * 3].toFixed(2)] = Array.from(m.geometry.attributes.aHurt.array.slice(i * 4, i * 4 + 4));
      return out;
    };
    const one = read();
    frame([b, a]);
    assert.deepEqual(read(), one);
    frame([b, a], N);
    assert.deepEqual(read(), one);
    const B = D.AirHurt.tanks().get(1).B;
    assert.deepEqual(D.AirHurt.layout(B, 1), D.AirHurt.layout(B, 1));
    assert.notDeepEqual(D.AirHurt.layout(B, 1).hull, D.AirHurt.layout(B, 2).hull);
    assert.ok(D.AirHurt.layout(B, 1).hull.length >= 4);
  });

  it('fades damage away when a tank is repaired', () => {
    takeoff();
    const a = tank(4, 300, 300, 0.3);
    run(0.5, [a]);
    a.u.hp = 100;
    run(0.2, [a]);
    assert.equal(D.AirHurt.stats().hulls, 1, 'not in one frame');
    run(1.5, [a]);
    assert.equal(D.AirHurt.stats().hulls, 0);
    assert.equal(hulls().length, 0);
  });

  it('smokes more with damage and burns near destruction', () => {
    assert.equal(D.AirHurt.smokiness(0.1), 0);
    assert.ok(D.AirHurt.smokiness(0.5) < D.AirHurt.smokiness(0.8));
    takeoff();
    const a = tank(5, 300, 300, 0.55);
    run(3, [a]);
    assert.ok(cards.length > 3 && !cards.some((c) => c.fire));
    a.u.hp = 8;
    run(3, [a]);
    assert.ok(cards.some((c) => c.fire));
    assert.ok(cards.every((c) => c.aloft && Number.isFinite(c.a) && Number.isFinite(c.key)));
  });

  it('holds to its budgets', () => {
    takeoff();
    const L = [];
    for (let i = 0; i < 60; i++) L.push(tank(100 + i, 270 + (i % 10) * 6, 290 + Math.floor(i / 10) * 9, 0.2));
    run(2, L);
    const s = D.AirHurt.stats();
    assert.ok(s.hulls <= D.AirHurt.HULLS && s.hulls > 20);
    assert.equal(s.plumes, D.AirHurt.PLUMES);
  });

  it('cleans up on landing', () => {
    takeoff();
    const a = tank(6, 300, 300, 0.2);
    run(1, [a]);
    assert.equal(D.AirHurt.tag(), host);
    D.AirHurt.leave();
    assert.equal(host, null);
    assert.equal(scene.getObjectByName('air-hurt'), undefined);
    assert.equal(D.AirHurt.tag(), undefined);
    assert.equal(D.AirHurt.take(a, a.obj, a.obj.crowd, null, 0.05), null);
  });
});
