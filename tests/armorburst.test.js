'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['wreckfire', 'blastfire', 'fuelfire', 'gunfire', 'sparks', 'armorburst']) {
  const p = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(p)) require(p);
}
const K = D.FPArmorBurst;
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
beforeEach(() => { if (K) { K.failed = false; K.error = ''; K.off = false; K.leave(); K.reseed(5); } D.FPGunfire.reseed(5); D.FPSparks.reseed(3); });
const eye = { x: 0, y: 3, z: -20 };
const G = { dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3] };
const H = { x: 0, y: 1.5, z: -3, nx: 0, ny: 0.15, nz: -1, size: 1 };

function system(on = true) {
  const U = (value) => ({ value });
  const shared = { scale: U(3000), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), sunDir: U(new THREE.Vector3(0, 1, 0)), wisps: U(null) };
  const puffs = [], group = new THREE.Group(), wind = { x: 1, z: 0 }, budget = () => 1;
  const guns = D.FPGunfire.create(THREE, group, shared, { budget, groundAt: () => 0, dust: () => G, cloud(x, y, z, o) { puffs.push([x, y, z, o]); return o; } });
  D.FPSparks.attach(guns, null, { shown: () => true, budget });
  const fuel = D.FPFuelFire.create({ wind, budget });
  fuel.on = () => true;
  const fires = D.FPWreckFire.create(THREE, { spark() {}, wind, K: {}, budget, fuel });
  const smoke = { list: [], flames: fires.items, update() {} };
  const obj = { position: { x: 0, y: 0, z: 0 }, visible: true };
  const host = { smoke, guns, fires, wind, budget, groundAt: () => 0, on: true, shown: () => host.on, world: () => ({ units: new Map([[1, { obj, drive: {} }]]) }) };
  const S = on ? K.create(host) : null;
  D.FPGunfire.reseed(5);
  const run = (n, each) => { for (let i = 0; i < n; i++) { guns.update(1 / 60, eye); fires.update(1 / 60, eye); if (each) each(); } };
  const hit = (s = 1, o) => guns.hit({ ...H, ...o }, s, eye);
  const dump = () => {
    const g = guns.mesh.geometry;
    return JSON.stringify([g.instanceCount, ...['iA', 'iB', 'iC', 'iD'].map((k) => Array.from(g.attributes[k].array.subarray(0, g.instanceCount * 4))), puffs]);
  };
  const flames = () => smoke.flames.filter((f) => f.aburst);
  const held = () => S.flames.length + S.bursts.length + S.kept.length + flames().length;
  return { S, guns, fires, smoke, host, obj, group, run, hit, dump, flames, held, puffs };
}

describe('shells bursting on armor seen from the tank', () => {
  it('is loaded beside gunfire, prepared ahead and adds no shader or random call', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]), at = tags.indexOf('armorburst');
    assert.equal(at, tags.indexOf('gunfire') + 1);
    assert.ok(at < tags.indexOf('effects'));
    assert.doesNotMatch(read('js/fp/armorburst.js'), /Math\.random|ShaderMaterial|new THREE|PointLight/);
    assert.equal(read('js/fp/effects.js').split('\n').filter((l) => l.includes('FPArmorBurst')).length <= 3, true);
    assert.equal(read('js/fp/tankahead.js').split('\n').filter((l) => l.includes('FPArmorBurst')).length, 1);
    const s = system();
    assert.deepEqual(K.prepare(s.group), [s.guns.mesh]);
    assert.equal(K.failed, false);
  });

  it('replaces the speckled cards with rolling lobes and a smaller flash', () => {
    const a = system(false), b = system(true);
    a.hit(); a.run(3);
    D.FPGunfire.reseed(5);
    b.hit(); b.run(3);
    const lobes = (s) => s.guns.list.filter((p) => p.kind === 3 && p.gain > 0).length;
    assert.equal(lobes(a), 4);
    assert.equal(lobes(b), 0);
    assert.ok(b.flames().length >= 5);
    for (const f of b.flames()) assert.ok(f.fuel && f.mode >= 2 && f.heat > 0.95 && f.end <= 15, 'stays on the connected frames of the atlas');
    const star = (s) => s.guns.list.find((p) => p.kind === 2);
    assert.ok(star(b).s1 < star(a).s1 * 0.8 && star(b).gain < star(a).gain * 0.8 && star(b).heat < star(a).heat);
    assert.equal(b.group.children.length, a.group.children.length);
  });

  it('keeps the sparks, soot and dust and uses its own dice', () => {
    const a = system(false), b = system(true);
    a.hit(); a.run(4);
    const da = D.FPGunfire.rand();
    D.FPGunfire.reseed(5);
    let calls = 0;
    const real = Math.random;
    Math.random = () => { calls++; return 0.5; };
    try { b.hit(); b.run(4); } finally { Math.random = real; }
    assert.equal(calls, 0);
    assert.equal(D.FPGunfire.rand(), da);
    const sparks = (s) => JSON.stringify(s.guns.list.filter((p) => p.kind === 0));
    assert.equal(sparks(a), sparks(b));
    assert.deepEqual(a.puffs, b.puffs);
    assert.equal(D.FPSparks.failed, false);
  });

  it('fades in and out without popping or flicker', () => {
    const s = system();
    for (let k = 0; k < 5; k++) {
      s.hit();
      const last = new Map(), dir = new Map();
      s.run(60, () => {
        for (const f of s.S.flames) {
          const was = last.get(f) || 0, d = f.a - was;
          assert.ok(Math.abs(d) < 0.65, 'step ' + d);
          if (d < -1e-6) dir.set(f, -1);
          if (dir.get(f) === -1) assert.ok(d <= 1e-6, 'flicker');
          last.set(f, f.a);
        }
      });
      for (const v of last.values()) assert.ok(v < 0.03);
      assert.equal(s.flames().length, 0);
    }
  });

  it('takes five courses, never the same twice running, and stays outside the plate', () => {
    const s = system(), seen = [];
    for (let k = 0; k < 10; k++) {
      s.hit();
      seen.push(s.S.bursts[s.S.bursts.length - 1].course);
      s.run(50, () => { for (const f of s.flames()) assert.ok(f.z < H.z && f.y > 0); });
    }
    assert.equal(new Set(seen.slice(0, 5)).size, 5);
    for (let k = 1; k < 10; k++) assert.notEqual(seen[k], seen[k - 1]);
  });

  it('follows a moving tank and is smaller on the own hull', () => {
    const s = system();
    s.hit(); s.run(3);
    const core = s.S.flames[0], x0 = core.x;
    s.obj.position.x += 2;
    s.run(1);
    assert.ok(Math.abs(core.x - x0 - 2) < 0.3);
    const big = core.size;
    s.guns.clear();
    s.hit(1, { own: true });
    assert.ok(s.S.flames[0].size < big * 0.7);
  });

  it('bounds its particles and leaves the plain burst when full', () => {
    const s = system();
    for (let k = 0; k < 40; k++) {
      s.hit(1.35);
      assert.ok(s.S.flames.length <= K.CAP.flames && s.S.bursts.length <= K.CAP.bursts);
    }
    assert.ok(s.guns.list.some((p) => p.kind === 3 && p.gain > 0));
    s.run(80);
    assert.equal(s.held(), 0);
  });

  it('restores the plain burst exactly when switched off', () => {
    const a = system(false), b = system(true);
    a.hit(); a.run(4);
    D.FPGunfire.reseed(5);
    b.hit(); b.run(4);
    assert.notEqual(a.dump(), b.dump());
    K.off = true;
    assert.equal(a.dump(), b.dump());
    assert.equal(b.held(), 0);
    b.hit(); b.run(2);
    assert.equal(b.held(), 0);
    const box = { URLSearchParams, location: { search: '?armorburst=0' } };
    vm.runInNewContext(read('js/fp/armorburst.js'), box);
    assert.equal(box.Dune2.FPArmorBurst.on(), false);
  });

  it('falls back to the plain burst on an error', () => {
    const a = system(false), b = system(true);
    a.hit(); a.run(5);
    D.FPGunfire.reseed(5);
    b.hit(); b.run(4);
    b.S.flames[0].size = NaN;
    b.run(1);
    assert.equal(K.failed, true);
    assert.equal(b.held(), 0);
    assert.equal(a.dump(), b.dump());
    K.failed = false;
    b.host.groundAt = () => { throw new Error('forced'); };
    b.hit(); b.run(2);
    assert.equal(K.failed, true);
    assert.equal(b.held(), 0);
    assert.ok(b.guns.list.some((p) => p.kind === 3 && p.gain > 0));
  });

  it('takes nothing outside the tank view and clears on leaving', () => {
    const s = system();
    s.host.on = false;
    s.hit(); s.run(2);
    assert.equal(s.held(), 0);
    s.guns.clear();
    s.host.on = true;
    s.hit(); s.run(3);
    assert.ok(s.held() > 0);
    K.leave();
    assert.equal(s.held(), 0);
    assert.ok(s.guns.list.some((p) => p.kind === 3 && p.gain > 0));
    s.hit(); s.run(3);
    s.guns.clear(); s.fires.clear();
    assert.equal(s.held(), 0);
    s.hit(); s.run(3);
    assert.ok(s.flames().length > 0);
    const t = s.S.flames[0].t;
    s.fires.update(0.1, eye);
    assert.equal(s.S.flames[0].t, t);
  });
});
