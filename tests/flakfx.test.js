'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'flakfx.js'));
const X = D.FPFlakFx;

let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const shared = () => { const U = (value) => ({ value }); return { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U({}), noise: U({}) }; };

function rig() {
  const scene = new THREE.Scene(), group = new THREE.Group(), craft = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  for (const [i, s] of [[0, -1], [0, 1], [1, -1], [1, 1]]) { const w = new THREE.Group(); w.name = 'wing'; w.userData = { side: s, phase: i * Math.PI }; craft.add(w); }
  craft.wings = craft.children.slice();
  craft.userData = { eye: [0, 0.9, -2.8] };
  craft.position.set(0, 25, 0);
  camera.position.set(0, 31, 18);
  scene.add(group, craft);
  craft.updateMatrixWorld(true);
  const st = { cockpit: false, flight: { x: 0, y: 25, z: 0, roll: 0, heading: 0, speed: 30 } };
  return { scene, group, craft, camera, st };
}
function system() {
  const R = rig();
  X.reseed(7);
  const S = X.create(THREE, R.group, shared(), Object.assign({ ground: () => 0, wind: { x: 2, z: 0 } }, R));
  const run = (secs, each) => { for (let i = 0; i < Math.round(secs * 60); i++) { if (each) each(); R.craft.updateMatrixWorld(true); S.update(1 / 60, 1); } };
  let id = 0;
  const round = (kind, o) => Object.assign({ id: 'f' + ++id, kind, from: { x: 15, y: 2, z: -25 }, to: { x: 10, y: 25, z: -8 }, t: 0, dur: 0.4, hit: false, warn: false, heavy: false }, o);
  const fly = (r) => { assert.ok(S.fire(r)); run(r.dur, () => { r.t += 1 / 60; }); assert.ok(S.land(r)); };
  const finite = () => { for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iF', 'iG']) for (const v of S.mesh.geometry.attributes[k].array.subarray(0, S.count * 4)) assert.ok(Number.isFinite(v), k); };
  run(0.1);
  return Object.assign(R, { S, run, round, fly, finite });
}

describe('the look of fire at the ornithopter', () => {
  it('loads right after flak.js', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]);
    assert.equal(tags[tags.indexOf('flak') + 1], 'flakfx');
  });

  it('warms its shader, then draws nothing while no one fires', () => {
    const { S, camera, run } = system();
    assert.equal(S.count, 1);
    for (let i = 0; i < 3; i++) S.mesh.onBeforeRender(null, null, camera);
    run(0.1);
    assert.equal(S.count, 0);
    assert.equal(S.mesh.visible, false);
  });

  it('draws only for the flight camera', () => {
    const { S, camera, round, run } = system();
    S.fire(round('shell')); run(0.05);
    S.mesh.onBeforeRender(null, null, new THREE.PerspectiveCamera());
    assert.equal(S.mesh.geometry.instanceCount, 0);
    S.mesh.onBeforeRender(null, null, camera);
    assert.equal(S.mesh.geometry.instanceCount, S.count);
  });

  it('tells machine guns, shells and rockets apart and leaves the rounds alone', () => {
    const { S, round, run, finite } = system();
    const b = round('bullet'), was = JSON.stringify(b);
    S.fire(b);
    assert.equal(JSON.stringify(b), was);
    assert.ok(S.shots.length >= 4, 'a string of tracers');
    S.clear();
    S.fire(round('shell')); const shell = S.bands[0];
    S.fire(round('rocket')); const rocket = S.bands[1];
    assert.ok(rocket.gain > shell.gain && rocket.life > shell.life);
    run(0.2, () => S.shots.forEach((s) => { if (s.r) s.r.t += 1 / 60; }));
    finite();
    assert.notEqual(X.LOOK.bullet.tint, X.LOOK.shell.tint);
  });

  it('bursts with a brief flash and smoke that hangs and drifts', () => {
    const { S, round, fly, run, finite } = system();
    fly(round('shell'));
    const puffs = S.list.filter((p) => p.kind === X.PUFF);
    assert.ok(puffs.length >= 5);
    for (const p of S.list) if (p.kind === X.GLOW) assert.ok(p.life >= 0.1 && p.life < 0.3);
    for (const p of puffs) assert.ok(p.burn < 0.3);
    run(2.5); finite();
    const left = S.list.filter((p) => p.kind === X.PUFF);
    assert.ok(left.length >= 4);
    assert.ok(left.reduce((s, p) => s + p.x, 0) / left.length > 12);
    run(6);
    assert.equal(S.list.length, 0);
  });

  it('shows a near miss clear of the craft', () => {
    const eye = { x: 0, y: 30, z: 20 }, c = { x: 0, y: 30, z: 0 };
    const p = X.clearOf({ x: 0.5, y: 30, z: -10 }, eye, c, 6);
    assert.ok(p.x > 5);
    assert.deepEqual(X.clearOf({ x: 30, y: 30, z: -10 }, eye, c, 6), { x: 30, y: 30, z: -10 });
  });

  it('throws sparks and scraps off the struck flank', () => {
    const { S, round, fly, run, finite } = system();
    fly(round('shell', { hit: true }));
    assert.ok(S.list.filter((p) => p.kind === X.STREAK).length >= 10);
    assert.ok(S.list.filter((p) => p.kind === X.SHARD).length >= 5);
    assert.ok(S.list[0].x > 0.5, 'on the side the round came from');
    fly(round('bullet', { hit: true }));
    run(0.5); finite();
    assert.ok(S.stats.pings >= 2);
  });

  it('keeps smoke out of the cockpit', () => {
    const { S, st, round, fly, run } = system();
    st.cockpit = true; run(0.05);
    fly(round('shell', { hit: true }));
    run(0.5, () => S.feed(0.9));
    assert.equal(S.list.filter((p) => p.kind === X.PUFF).length, 0);
  });

  it('trails one unbroken stream of smoke', () => {
    const { S, craft, camera, run, finite } = system();
    run(1.5, () => { craft.position.z -= 0.6; camera.position.z -= 0.6; S.feed(0.9); });
    finite();
    assert.equal(S.bands.length, 1);
    assert.ok(S.bands[0].nodes.length > 20);
    assert.ok(S.bands[0].heat > 0.5);
  });

  it('loses a wing on the way down and leaves the flight path alone', () => {
    const { S, st, craft, scene, run, finite } = system();
    const f = st.flight, was = JSON.stringify(f);
    assert.ok(S.down(f));
    assert.equal(craft.children.length, 3);
    run(1, () => { S.pose(f, craft, 1 / 60); S.feed(1); });
    finite();
    assert.ok(S.crash(f));
    S.pose(f, craft, 1 / 60);
    assert.equal(JSON.stringify(f), was);
    run(0.5); finite();
    S.clear();
    assert.equal(scene.children.length, 2);
  });

  it('stays within its budget under heavy fire', () => {
    const { S, round, run, finite } = system();
    for (let i = 0; i < 80; i++) { const r = round(i % 3 ? 'shell' : 'bullet', { hit: i % 4 === 0 }); S.fire(r); S.land(r); run(0.05); }
    finite();
    assert.ok(S.count <= 1400);
  });

  it('hands back to the older effects without its textures', () => {
    const R = rig(), U = shared();
    const fx = { group: R.group, airGuns: { mesh: { material: { uniforms: U } } }, airRounds: { mesh: { material: { uniforms: U } } } };
    const keep = D.FPBlastFire;
    D.FPBlastFire = { tex: null };
    assert.ok(X.begin(Object.assign({ THREE, fx, ground: () => 0 }, R)));
    assert.equal(X.draws(), false);
    D.FPBlastFire = { tex: {} };
    assert.equal(X.draws(), true);
    X.end();
    assert.equal(X.draws(), false);
    assert.equal(R.group.children.length, 0);
    assert.equal(X.begin(null), false);
    D.FPBlastFire = keep;
  });
});
