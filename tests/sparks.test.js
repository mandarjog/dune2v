'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['gunfire', 'smallarms', 'sparks']) {
  const p = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(p)) require(p);
}
D.FPBlastFire = D.FPBlastFire || { tex: null };
const S = D.FPSparks;

let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
beforeEach(() => { if (S) { S.failed = false; S.off = false; S.reseed(3); } });
const eye = { x: 0, y: 3, z: -20 };
const G = { dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3], grain: [0.66, 0.44, 0.27] };
const hull = { u: { id: 2, type: 'combatTank', x: 0, y: 0 }, drive: {}, info: { len: 7, half: 2, height: 3 }, obj: { position: { x: 0, y: 0, z: 0 }, rotation: { y: 0 }, userData: {}, visible: true } };

/** Both systems as effects.js builds them, attached to the fine sparks when `fine`. */
function system(fine, scale = 3000) {
  const U = (value) => ({ value });
  const shared = { scale: U(scale), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), sunDir: U(new THREE.Vector3(0, 1, 0)), wisps: U(null) };
  const host = { shown: true, puffs: 0, budget: () => 1, groundAt: () => 0, bed: () => 'sand', dust: () => G, cloud(x, y, z, o) { host.puffs++; return o; } };
  const group = new THREE.Group();
  const gun = D.FPGunfire.create(THREE, group, shared, host), arms = D.FPSmallArms.create(THREE, group, shared, host);
  const materials = [gun.mesh.material, arms.mesh.material];
  if (fine && S) assert.ok(S.attach(gun, arms, { shown: () => host.shown, budget: host.budget }));
  const fire = (own = false) => {
    D.FPGunfire.reseed(5); D.FPSmallArms.reseed(5);
    gun.hit(D.FPGunfire.strike(hull, eye, null, false), 1, eye);
    const spots = D.FPSmallArms.plate(hull, eye, 3), on = { light: false, gun: null, spots, own };
    const ends = [0, 1, 2].map((i) => { const e = { x: 0, y: 1.3, z: 0 }; arms.round(e, eye, e, i, on); return e; });
    for (const e of ends) arms.hit(e, 'armor', eye);
  };
  const run = (n) => { for (let i = 0; i < n; i++) { gun.update(1 / 60, eye); arms.update(1 / 60, eye); } };
  return { gun, arms, host, group, shared, materials, fire, run };
}
const dump = (sys) => {
  const g = sys.mesh.geometry;
  return [g.instanceCount, ...['iA', 'iB', 'iC', 'iD', 'iE'].filter((k) => g.attributes[k]).map((k) => Array.from(g.attributes[k].array.subarray(0, g.instanceCount * g.attributes[k].itemSize)))];
};
function sparks(sys) {
  const g = sys.mesh.geometry, A = g.attributes.iA.array, B = g.attributes.iB.array, C = g.attributes.iC.array, out = [];
  for (let i = 0; i < g.instanceCount; i++) {
    const j = i * 4;
    if (C[j] !== 0) continue;
    const al = Math.hypot(B[j], B[j + 1], B[j + 2]), len = al * (sys.mesh.name === 'smallarms' ? Math.min(B[j + 3], 0.75 / Math.max(al, 1)) : B[j + 3]);
    out.push({ i, w: A[j + 3], len, ratio: len / (2 * A[j + 3]), gain: C[j + 3] });
  }
  return out;
}
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const cv = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) / m; };

describe('fine sparks off armor in the tank view', () => {
  it('draws sparks as thin streaks of varied width', () => {
    const s = system(true);
    s.fire(); s.run(5);
    const g = sparks(s.gun), a = sparks(s.arms);
    assert.ok(med(g.map((q) => q.w)) < 0.018, 'shell spark half width ' + med(g.map((q) => q.w)));
    assert.ok(med(a.map((q) => q.w)) < 0.01, 'bullet spark half width ' + med(a.map((q) => q.w)));
    assert.ok(med(g.map((q) => q.ratio)) > 30, 'shell spark length to width');
    assert.ok(med(a.map((q) => q.ratio)) > 25, 'bullet spark length to width');
    assert.ok(cv(g.map((q) => q.w)) > 0.2 && cv(a.map((q) => q.w)) > 0.15, 'varied widths');
  });

  it('keeps the flight of every spark, the flashes and the smoke', () => {
    const a = system(false), b = system(true);
    let calls = 0;
    const real = Math.random;
    Math.random = () => { calls++; return 0.5; };
    try { a.fire(); b.fire(); a.run(6); b.run(6); } finally { Math.random = real; }
    assert.equal(calls, 0);
    assert.equal(a.host.puffs, b.host.puffs);
    for (const k of ['gun', 'arms']) {
      assert.equal(JSON.stringify(b[k].list), JSON.stringify(a[k].list));
      const A0 = a[k].mesh.geometry.attributes, A1 = b[k].mesh.geometry.attributes;
      a[k].list.forEach((p, i) => {
        for (let c = 0; c < 3; c++) assert.equal(A1.iA.array[i * 4 + c], A0.iA.array[i * 4 + c]);
        assert.ok(A1.iA.array[i * 4 + 3] <= A0.iA.array[i * 4 + 3], 'never wider');
        if (p.kind !== 0 && !(k === 'arms' && p.kind === 2)) for (const n of ['iA', 'iB', 'iC', 'iD']) for (let c = 0; c < 4; c++) assert.equal(A1[n].array[i * 4 + c], A0[n].array[i * 4 + c]);
      });
      assert.ok(b[k].mesh.geometry.instanceCount > a[k].mesh.geometry.instanceCount, 'finer sparks beside them');
    }
    assert.equal(b.group.children.length, 2);
    assert.deepEqual([b.gun.mesh.material, b.arms.mesh.material], b.materials);
  });

  it('leaves distant sparks readable and those on the own hull short', () => {
    const a = system(false, 60), b = system(true, 60);
    a.fire(); b.fire(); a.run(5); b.run(5);
    for (const k of ['gun', 'arms']) a[k].list.forEach((p, i) => {
      if (p.kind === 0) assert.equal(b[k].mesh.geometry.attributes.iA.array[i * 4 + 3], a[k].mesh.geometry.attributes.iA.array[i * 4 + 3]);
    });
    const c = system(false), d = system(true);
    c.fire(true); d.fire(true); c.run(4); d.run(4);
    assert.equal(d.arms.mesh.geometry.instanceCount, c.arms.mesh.geometry.instanceCount);
    sparks(d.arms).forEach((q, i) => assert.ok(Math.abs(q.len - sparks(c.arms)[i].len) < 0.02));
  });

  it('moves smoothly from frame to frame', () => {
    const s = system(true);
    s.fire(); s.run(2);
    let prev = new Map(), worst = 0;
    for (let f = 0; f < 20; f++) {
      const now = new Map();
      for (const q of sparks(s.gun)) if (q.i < s.gun.list.length) now.set(s.gun.list[q.i], q);
      for (const [p, q] of now) {
        const o = prev.get(p);
        if (!o) continue;
        worst = Math.max(worst, Math.abs(q.w / o.w - 1));
        assert.ok(Math.abs(q.gain - o.gain) < 0.35 * p.gain, 'gain step ' + Math.abs(q.gain - o.gain) / p.gain);
      }
      prev = now;
      s.run(1);
    }
    assert.ok(worst < 0.08, 'width step ' + worst);
  });

  it('gives back the old look when off, outside the tank view and after a failure', () => {
    const a = system(false), b = system(true);
    a.fire(); b.fire(); a.run(5); b.run(5);
    const on = [dump(b.gun), dump(b.arms)], old = [dump(a.gun), dump(a.arms)];
    assert.notDeepEqual(on, old);
    S.off = true;
    assert.deepEqual([dump(b.gun), dump(b.arms)], old);
    S.off = false;
    assert.deepEqual([dump(b.gun), dump(b.arms)], on);
    b.host.shown = false; S.off = true; S.off = false; b.host.shown = true; // toggled while the inset draws
    assert.deepEqual([dump(b.gun), dump(b.arms)], on);
    b.host.shown = false; a.run(1); b.run(1);
    assert.deepEqual([dump(b.gun), dump(b.arms)], [dump(a.gun), dump(a.arms)]);
    b.host.shown = true; a.run(1); b.run(1);
    const self = S.bound().find((q) => q.mesh === b.gun.mesh), apply = self.apply;
    self.apply = (e) => { apply(e); throw new Error('broken'); };
    a.run(1); b.run(1);
    self.apply = apply;
    assert.ok(S.failed);
    assert.deepEqual([dump(b.gun), dump(b.arms)], [dump(a.gun), dump(a.arms)]);
    a.run(2); b.run(2);
    assert.deepEqual([dump(b.gun), dump(b.arms)], [dump(a.gun), dump(a.arms)]);
  });

  it('falls back when preparation fails', () => {
    const a = system(false), update = a.gun.update;
    assert.equal(S.attach(a.gun, { mesh: null }, {}), false);
    assert.equal(a.gun.update, update);
    assert.equal(S.on(), false);
  });

  it('stays within its instances in a heavy fight', () => {
    const s = system(true);
    for (let i = 0; i < 40; i++) { s.fire(); s.run(1); }
    for (const k of ['gun', 'arms']) {
      const g = s[k].mesh.geometry;
      assert.ok(g.instanceCount <= g.attributes.iA.count);
      for (const q of sparks(s[k])) assert.ok(Number.isFinite(q.w + q.len + q.gain));
    }
    assert.equal(S.failed, false);
    s.gun.clear(); s.arms.clear();
    assert.equal(s.gun.mesh.geometry.instanceCount, 0);
  });

  it('is loaded before the effects, used only in the tank view and prepared ahead', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/sparks.js');
    assert.ok(at > 0 && at < html.indexOf('js/fp/effects.js'));
    assert.match(read('js/fp/effects.js'), /D\.FPSparks\.attach\(gunfire, arms, \{ shown: closeUp/);
    assert.doesNotMatch(read('js/fp/sparks.js'), /Math\.random|ShaderMaterial|gl_FragColor/);
    const line = read('js/fp/tankahead.js').split('\n').find((l) => l.includes("add('sparks'"));
    const s = system(false), queued = [], failed = [];
    const run = (mod) => new Function('D', 'add', 'queue', 'fail', 'S', line)({ FPSparks: mod }, (n, f) => f(), (o) => queued.push(o.name), (e, c) => failed.push(c.chore), { fx: { group: s.group } });
    run(S);
    assert.deepEqual(queued, ['gunfire', 'smallarms']);
    run({ prepare() { throw new Error('x'); }, drop: S.drop });
    assert.deepEqual(failed, ['sparks']);
    assert.equal(S.on(), false);
  });
});
