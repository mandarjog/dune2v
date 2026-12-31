'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['rounds', 'gunfire', 'airguns', 'airrounds', 'airsparks']) {
  const p = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(p)) require(p);
}
const S = D.AirSparks;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
beforeEach(() => { if (S) { S.failed = false; S.error = ''; S.off = false; S.land(); S.reseed(5); } });

const hull = (id, x, z) => ({ u: { id, type: 'combatTank', x: x / 10, y: z / 10 }, drive: { x, z }, sx: x, sz: z, info: { len: 7, half: 2, height: 3 },
  obj: { position: { x, y: 0, z }, rotation: { y: 0 }, scale: { x: 1 }, userData: {}, visible: true } });
const NAMES = ['iA', 'iB', 'iC', 'iD', 'iE', 'iF'];

function system({ attach = true, dist = 40, scale = 1200, sorted = false } = {}) {
  const U = (value) => ({ value });
  const shared = { scale: U(scale), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
  const src = hull(1, -25, 0), tgt = hull(2, 0, 0);
  const world = { units: new Map([[1, src], [2, tgt]]), remains: [], breeze: { x: 0, z: 0 } };
  const game = { fx: [], projectiles: [], speedMult: 2 };
  const host = { puffs: [], budget: () => 1, groundAt: () => 0, dust: () => ({ dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3] }), world: () => world,
    cloud(x, y, z, o) { const p = Object.assign({ x, y, z }, o); host.puffs.push(p); return p; } };
  host.material = D.FPGunfire.create(THREE, new THREE.Group(), shared, host).mesh.material;
  const group = new THREE.Group();
  const gun = D.FPAirGuns.create(THREE, group, shared, host);
  if (sorted) gun.sorted = { take: () => true };
  const arms = D.FPAirRounds.create(THREE, group, shared, { budget: () => 1, groundAt: () => 0, dust: () => [0.75, 0.52, 0.32], guns: gun, wind: { x: 0, z: 0 }, world: () => world, game: () => game, alpha: () => 0, bed: () => 'sand' });
  const st = { shown: true };
  if (attach && S) assert.ok(S.attach(gun, arms, { shown: () => st.shown, budget: () => 1 }));
  D.FPAirGuns.reseed(5); D.FPAirRounds.reseed(5);
  if (S) S.reseed(5);
  const eye = { x: 0, y: dist * 0.5, z: -dist * Math.sqrt(0.75) };
  const armor = new Set();
  const hit = () => {
    const was = new Set(gun.list);
    gun.hit(D.FPAirGuns.strike(tgt, { x: -25, y: 1.5, z: 0 }, false), 1, eye);
    for (const p of gun.list) if (!was.has(p) && p.kind === 0) armor.add(Math.fround(p.seed));
    game.fx.push({ type: 'tracer', src: 1, wk: 'bullet', x1: tgt.u.x, y1: tgt.u.y });
    const a = { x: -25, y: 1.5, z: 0 }, b = { x: -1.4, y: 1.2, z: 0 };
    for (let i = 0; i < 3; i++) {
      const end = Object.assign({}, b);
      arms.round(end, a, b, 'bullet', 'armor', i, 0.1, true, eye);
      arms.hit(end, 'armor', eye);
    }
    gun.muzzle(a, { x: 1, y: 0, z: 0 }, eye);
  };
  const run = (n) => { for (let i = 0; i < n; i++) { gun.update(1 / 60, eye); arms.update(1 / 60, eye); } };
  const rows = () => [gun, arms].flatMap((s, k) => {
    const g = s.mesh.geometry, out = [];
    for (let i = 0; i < g.instanceCount; i++) {
      const r = NAMES.filter((n) => g.attributes[n]).flatMap((n) => Array.from(g.attributes[n].array.subarray(i * 4, i * 4 + 4)));
      const spark = k ? r[8] === 1 : r[8] === 0 && armor.has(r[10]);
      const px = Math.hypot(r[0] - eye.x, r[1] - eye.y, r[2] - eye.z) / scale, core = Math.max(r[3], (k ? 1 : 0.8) * px);
      const len = Math.hypot(r[4], r[5], r[6]) * r[7];
      out.push({ k, spark, r, px, core, len, ratio: len / (2 * core) });
    }
    return out;
  });
  return { gun, arms, group, st, hit, run, rows, eye };
}
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const light = (rs) => rs.reduce((s, q) => s + (q.len + 2 * q.core) * q.core * q.r[11] / (q.px * q.px), 0);
const pair = (o) => {
  const old = system({ ...o, attach: false }); old.hit(); old.run(6);
  const now = system(o); now.hit(); now.run(6);
  return { old, now };
};

describe('fine sparks off armor seen from the ornithopter', () => {
  it('draws sparks out into fine streaks at 20, 40 and 80 m', () => {
    for (const dist of [20, 40, 80]) {
      const { old, now } = pair({ dist });
      for (const k of [0, 1]) {
        const a = old.rows().filter((q) => q.spark && q.k === k), b = now.rows().filter((q) => q.spark && q.k === k);
        assert.ok(a.length > 5 && b.length >= a.length);
        const ra = med(a.map((q) => q.ratio)), rb = med(b.map((q) => q.ratio));
        assert.ok(rb > ra * 1.5, `length over width ${ra.toFixed(1)} -> ${rb.toFixed(1)} at ${dist} m`);
        assert.ok(med(b.map((q) => q.core)) <= med(a.map((q) => q.core)) * 1.01, 'never wider');
      }
    }
  });

  it('narrows sparks seen through the zoom', () => {
    const { old, now } = pair({ dist: 60, scale: 5400 });
    const a = old.rows().filter((q) => q.spark && q.k === 0), b = now.rows().filter((q) => q.spark && q.k === 0);
    assert.ok(med(b.map((q) => q.core)) < 0.7 * med(a.map((q) => q.core)));
  });

  it('keeps hits readable from afar without glaring', () => {
    for (const dist of [20, 40, 80]) {
      const { old, now } = pair({ dist });
      const a = old.rows().filter((q) => q.spark), b = now.rows().filter((q) => q.spark);
      const k = light(b) / light(a);
      assert.ok(k > 0.9 && k < 3.5, 'light ' + k.toFixed(2));
      assert.ok(Math.max(...b.map((q) => q.r[11])) <= 1.16 * Math.max(...a.map((q) => q.r[11])));
      for (const q of a) {
        const same = b.find((p) => p.k === q.k && p.r[10] === q.r[10]);
        assert.ok(same && same.core <= q.core + 1e-6 && same.core >= Math.min(q.core, 0.8 * q.px) - 1e-6);
      }
    }
  });

  it('leaves flashes, glints, fire, smoke, tracers and muzzle sparks alone', () => {
    for (const sorted of [false, true]) {
      const { old, now } = pair({ dist: 30, sorted });
      const rest = (s) => s.rows().filter((q) => !q.spark).map((q) => q.r);
      assert.deepEqual(rest(now), rest(old));
      const last = (s) => s.rows().filter((q) => q.k === 1).pop();
      assert.deepEqual(last(now).r, last(old).r, 'tracers stay on top');
      assert.equal(now.gun.list.length, old.gun.list.length);
      assert.equal(now.group.children.length, old.group.children.length, 'no new mesh');
    }
  });

  it('holds steady from frame to frame', () => {
    const s = system({ dist: 40 });
    s.hit(); s.run(2);
    const seen = new Map();
    for (let i = 0; i < 10; i++) {
      s.run(1);
      const first = new Set();
      for (const q of s.rows()) {
        if (!q.spark) continue;
        const id = q.k + ':' + q.r[10];
        if (first.has(id)) continue;
        first.add(id);
        const was = seen.get(id);
        if (was) assert.ok(Math.abs(q.r[3] - was.r[3]) < 0.2 * was.r[3], 'width moves smoothly');
        seen.set(id, q);
      }
    }
    assert.ok(seen.size > 10);
  });

  it('restores the old look at once when switched off, and obeys ?airsparks=0', () => {
    const { old, now } = pair({ dist: 30 });
    const on = now.rows().map((q) => q.r), off = old.rows().map((q) => q.r);
    assert.notDeepEqual(on, off);
    S.off = true;
    assert.deepEqual(now.rows().map((q) => q.r), off);
    assert.equal(S.held(), 0);
    S.off = false;
    assert.deepEqual(now.rows().map((q) => q.r), on);
    S.off = true;
    now.run(3); old.run(3);
    assert.deepEqual(now.rows().map((q) => q.r), old.rows().map((q) => q.r));
    const box = { URLSearchParams, location: { search: '?airsparks=0' } };
    vm.runInNewContext(read('js/fp/airsparks.js'), box);
    assert.equal(box.Dune2.AirSparks.on(), false);
  });

  it('falls back to the old look on a failure', () => {
    const { old, now } = pair({ dist: 30 });
    const off = old.rows().map((q) => q.r);
    const b = S.bound().find((q) => q.sys === now.arms), f = b.apply;
    b.apply = (e) => { f(e); throw new Error('forced'); };
    S.off = true; S.off = false;
    assert.ok(S.failed && !S.on());
    assert.deepEqual(now.rows().map((q) => q.r), off);
    now.run(3); old.run(3);
    assert.deepEqual(now.rows().map((q) => q.r), old.rows().map((q) => q.r));
    S.failed = false;
    const bad = system({ attach: false }), u = bad.gun.update;
    assert.equal(S.attach(bad.gun, { mesh: { geometry: { attributes: {} } } }, {}), false);
    assert.equal(bad.gun.update, u, 'a failed attach leaves the guns as they were');
  });

  it('clears on landing and stays out of the way on the ground', () => {
    const { now } = pair({ dist: 30 });
    assert.ok(S.held() > 0);
    S.land(now.gun.mesh);
    assert.equal(S.held(), 0);
    now.gun.clear(); now.arms.clear();
    now.hit(); now.run(4);
    assert.ok(S.held() > 0);
    now.st.shown = false;
    now.run(1);
    assert.equal(S.held(), 0);
    const src = read('js/fp/effects.js');
    assert.match(src, /D\.AirSparks\.attach\(airGuns, airRounds, \{ shown: airGunOn/);
    assert.match(src, /!on && airGuns && D\.AirSparks\) try \{ D\.AirSparks\.land\(/);
  });

  it('prepares ahead without a new shader or Math.random', () => {
    const s = system();
    const r = Math.random;
    let calls = 0;
    Math.random = () => { calls++; return r(); };
    try {
      assert.deepEqual(S.prepare(s.group), [s.gun.mesh, s.arms.mesh]);
      assert.equal(S.held(), 0);
      s.hit();
      const c = calls;
      s.run(6);
      assert.equal(calls, c);
    } finally { Math.random = r; }
    const src = read('js/fp/airsparks.js');
    assert.doesNotMatch(src, /Math\.random\(|ShaderMaterial|new THREE/);
    assert.match(read('js/fp/airahead.js'), /D\.AirSparks\.prepare\(/);
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]);
    const at = tags.indexOf('airsparks');
    assert.ok(at > tags.indexOf('airrounds') && at < tags.indexOf('effects'));
  });

  it('caps the extra sparks in a crowd', () => {
    const s = system({ dist: 20 });
    for (let i = 0; i < 40; i++) { s.hit(); s.run(1); }
    for (const b of S.bound().filter((q) => q.sys === s.gun || q.sys === s.arms)) assert.ok(b.extra <= S.T[b.kind].extra * 1.2);
    assert.equal(S.error, '');
  });
});
