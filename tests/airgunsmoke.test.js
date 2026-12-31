'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['gunfire', 'airguns', 'airgunsmoke']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const A = D.FPAirGuns, M = D.FPAirGunSmoke;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const eye = { x: 0, y: 30, z: -50 };
const strike = { x: 0, y: 1.5, z: 0, nx: 0, ny: 0.4, nz: -1, size: 1 };
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

function system() {
  const U = (value) => ({ value });
  const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
  const world = { units: new Map(), remains: [], breeze: { x: 2, z: 0 } };
  const host = { budget: () => 1, groundAt: () => 0, dust: () => ({ dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3] }), world: () => world, cloud: (x, y, z, o) => o };
  host.material = D.FPGunfire.create(THREE, new THREE.Group(), shared, host).mesh.material;
  const guns = A.create(THREE, new THREE.Group(), shared, host);
  const smoke = { list: [], flames: [] };
  const S = M.create({ smoke, wind: world.breeze, groundAt: () => 0, sun: { x: 0.8 } });
  guns.sorted = S;
  A.reseed(5);
  const st = { live: true };
  const run = (secs) => {
    for (let i = 0; i < Math.max(1, Math.round(secs * 60)); i++) {
      S.begin(st.live); guns.update(secs / Math.max(1, Math.round(secs * 60)), eye);
      smoke.flames.length = 0;
      S.update(secs / Math.max(1, Math.round(secs * 60)), eye, smoke.flames);
    }
  };
  const inMesh = () => {
    const g = guns.mesh.geometry, a = g.attributes, out = { smoke: 0, flash: [] };
    for (let i = 0; i < g.instanceCount; i++) {
      if (a.iC.array[i * 4] === A.SMOKE) out.smoke++;
      else out.flash.push(...a.iA.array.slice(i * 4, i * 4 + 4), ...a.iC.array.slice(i * 4, i * 4 + 4));
    }
    return out;
  };
  const cards = () => smoke.flames.filter((c) => c.gunSmoke && c.a > 0);
  return { guns, smoke, S, st, run, inMesh, cards };
}
const wreckPuff = (x, y, z) => ({ x, y, z, age: 2, life: 8, s0: 2, s1: 12, a: 0.6, lane: 0, air: { kind: 1 }, c0: [0.04, 0.04, 0.04], c1: [0.08, 0.08, 0.08],
  key: (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2 });
const mean = (L, f) => L.reduce((a, p) => a + f(p), 0) / L.length;

describe('gun smoke among the other smoke seen from the ornithopter', () => {
  it('loads right after airguns.js and is spliced ahead of the other smoke branches', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]);
    assert.equal(tags[tags.indexOf('airguns') + 1], 'airgunsmoke');
    assert.ok(tags.indexOf('airgunsmoke') < tags.indexOf('effects'));
    const src = read('js/fp/effects.js');
    assert.ok(src.indexOf('GUNSMOKE.VERT') < src.indexOf('BURST.VERT') && src.indexOf('GUNSMOKE.FRAG') < src.indexOf('BURST.FRAG'));
    assert.ok(M.VERT.includes('iD.x < -11.5') && M.FRAG.includes('vD.x < -11.5'));
    assert.match(src, /gunSmoke\.begin\(smoke\.gun && !K\.on && !GUNSMOKE\.off && !!WAKE\.tex/);
    assert.match(src, /else gunSmoke\.clear\(\);/);
    assert.match(src, /if \(gunSmoke\) gunSmoke\.clear\(\);/);
    assert.match(src, /if \(p\.gunSmoke\) \{ GUNSMOKE\.put/);
    for (const f of ['view', 'command', 'drive', 'prelink', 'airfire', 'airsmokeshade']) assert.ok(!read(`js/fp/${f}.js`).includes('FPAirGunSmoke'));
  });

  it('clamps its varyings and keeps the shader branch short', () => {
    for (const v of ['vQ', 'vR', 'vD.y', 'vD.z', 'vD.w', 'vE.x', 'vE.y', 'vC.w', 'vC.z', 'vT.z', 'vT.w', 'vCol.a', 'vK.w', 'vAhead', 'vH', 'vSun'])
      assert.ok(new RegExp(`clamp\\((floor\\()?${v.replace('.', '\\.')}`).test(M.FRAG), v);
    assert.ok(M.FRAG.split('\n').length < 60);
    assert.ok(!/ShaderMaterial|Mesh\(/.test(read('js/fp/airgunsmoke.js')), 'no program of its own');
  });

  it('moves the smoke out of the gunfire mesh and leaves flashes and sparks identical', () => {
    const fire = (live) => {
      const s = system(); s.st.live = live;
      s.guns.muzzle({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, eye);
      s.guns.hit(strike, 1, eye);
      const out = [];
      for (let i = 0; i < 6; i++) { s.run(0.03); out.push(s.inMesh().flash); }
      return { s, out };
    };
    const a = fire(false), b = fire(true);
    assert.deepEqual(a.out, b.out);
    assert.ok(a.out[0].length > 50);
    assert.ok(a.s.inMesh().smoke > 5);
    assert.equal(b.s.inMesh().smoke, 0);
    assert.ok(b.s.cards().length > 5);
    assert.equal(b.s.guns.mesh.geometry.instanceCount * 8, b.out[5].length, 'no stale smoke instances');
    for (const c of b.s.cards()) assert.ok(c.fuel && c.aloft && !c.plume && !c.air);
  });

  it('sorts behind nearer smoke and in front of farther smoke', () => {
    const s = system();
    s.guns.hit(strike, 1, eye);
    s.run(0.5);
    const near = wreckPuff(0, 5, -10).key, far = wreckPuff(0, 5, 10).key;
    for (const c of s.cards()) {
      assert.ok(c.key >= 0 && c.key > near && c.key < far);
      assert.ok(Math.abs(Math.sqrt(c.key) - Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z)) < 1.5);
    }
    const A2 = { iPos: new Float32Array(3) };
    for (const k of ['iCol', 'iA', 'iB', 'iC', 'iD', 'iE']) A2[k] = new Float32Array(4);
    M.put(s.cards()[0], 0, A2);
    assert.equal(A2.iD[0], M.MARK);
    for (const k in A2) assert.ok(A2[k].every(Number.isFinite));
  });

  it('holds its side of a neighbour until that neighbour has clearly passed', () => {
    assert.ok(M.hold(10.3, 10, -1) < 10);
    assert.ok(M.hold(9.7, 10, 1) > 10);
    assert.equal(M.hold(10 + M.HOLD + 0.1, 10, -1), 10 + M.HOLD + 0.1);
    assert.equal(M.hold(10.3, 10, 0), 10.3);
  });

  it('merges into wreck smoke and stays substantial in the open', () => {
    const open = system(), mixed = system();
    for (let i = 0; i < 8; i++) mixed.smoke.list.push(wreckPuff(4 + i * 0.3, 3, 0));
    for (const s of [open, mixed]) { s.guns.muzzle({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, eye); s.run(0.6); }
    assert.ok(open.cards().length >= 5 && mean(open.cards(), (c) => c.a) > 0.2);
    assert.equal(mean(open.cards(), (c) => c.mixed), 0);
    assert.ok(mean(mixed.cards(), (c) => c.mixed) > 0.4);
    assert.ok(mean(mixed.cards(), (c) => c.r) < mean(open.cards(), (c) => c.r) * 0.85);
    assert.ok(mean(mixed.cards(), (c) => c.a) < mean(open.cards(), (c) => c.a));
  });

  it('fades in and out without jumps and stretches along the wind', () => {
    const s = system();
    s.guns.hit(strike, 1, eye);
    const was = new Map();
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      s.run(1 / 60);
      if (i === 30) s.smoke.list.push(wreckPuff(0, 3, -2), wreckPuff(1, 3, -3));
      const now = new Set(s.cards());
      for (const c of now) worst = Math.max(worst, Math.abs(c.a - (was.get(c) || 0)));
      for (const [c, a] of was) if (!now.has(c)) worst = Math.max(worst, a);
      was.clear();
      for (const c of now) was.set(c, c.a);
    }
    assert.ok(worst < 0.5, `largest step ${worst}`);
    assert.equal(s.S.list.length, 0);
    s.guns.hit(strike, 1, eye);
    s.run(0.1);
    const a0 = mean(s.cards(), (c) => Math.abs(c.ax));
    s.run(1.8);
    assert.ok(mean(s.cards(), (c) => Math.abs(c.ax)) > a0);
  });

  it('takes small-arms smoke and leaves the old cards when there is no room', () => {
    const s = system();
    s.run(0.1);
    const p = { x: 0, y: 2, z: 0, ax: 1, ay: 0, az: 0, s0: 0.3, s1: 1, l0: 1.5, l1: 1.1, age: 0.1, life: 1, gain: 0.3, seed: 0.4, hold: 0.25, rate: 8, col: [0.5, 0.4, 0.3], c1: null };
    assert.ok(s.S.take(p, true));
    s.S.update(0.02, eye, s.smoke.flames);
    assert.equal(s.cards().length, 1);
    s.smoke.list.length = 0;
    for (let i = 0; i < 2600; i++) s.smoke.list.push(wreckPuff(0, 3, 0));
    s.guns.hit(strike, 1, eye);
    s.run(0.3);
    assert.ok(s.S.stats.left > 0 && s.inMesh().smoke > 0);
  });

  it('warms up before the first shot and hands back the old smoke when off', () => {
    const s = system();
    s.run(0.02);
    assert.ok(s.smoke.flames.some((c) => c.gunSmoke && c.a === 0));
    s.run(0.2);
    assert.equal(s.smoke.flames.length, 0);
    s.guns.hit(strike, 1, eye);
    s.run(0.5);
    const n = s.cards().length;
    assert.ok(n > 5);
    s.st.live = false;
    s.run(0);
    assert.equal(s.cards().length, 0);
    assert.ok(s.inMesh().smoke >= n);
    s.st.live = true;
    s.run(0);
    assert.equal(s.inMesh().smoke, 0);
    s.S.clear();
    assert.equal(s.S.list.length, 0);
  });
});
