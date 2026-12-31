'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['wreckfire', 'blastfire', 'fuelfire', 'airfire', 'airguns', 'aircookoff']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const K = D.AirCookOff, eye = { x: 0, y: 20, z: 40 };
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js/vendor/three.module.min.js')).href);
  D.FPWW1 = { mounts: () => [] };
});

function system(n = 3) {
  K.failed = false; K.error = ''; K.off = false; K.reseed(5);
  const hull = (x) => {
    const obj = new THREE.Group();
    obj.position.set(x, 0, 0);
    obj.userData = { nation: 'a', model: 'tank', len: 7, height: 2.5, half: 1.6, vents: [{ at: [1.6, 1.4, 0], n: [1, 0], w: 0.5, h: 0.5 }, { at: [-1.6, 1.4, 0], n: [-1, 0], w: 0.5, h: 0.5 }] };
    obj.updateMatrixWorld(true);
    return { obj, drive: {} };
  };
  const remains = Array.from({ length: n }, (_, i) => ({ v: hull(i * 12), spots: [{ x: i * 12, y: 1.8, z: 1 }] }));
  const units = new Map([[1, hull(-20)]]);
  const smoke = { list: [], flames: [], extra: 0, spawn(o) { const p = Object.assign({ age: -(o.wait || 0), rot: 0, key: 0, lit: null }, o); this.list.push(p); return p; } };
  const guns = { list: [] }, sparks = [];
  const glow = { spawn(q) { q.age = 0; sparks.push(q); } };
  const steady = { flame: true, a: 1 };
  const fires = { glowAt: () => null, items: smoke.flames };
  const host = { smoke, glow, guns, fires, wind: { x: 1, z: 0 }, budget: () => 1, groundAt: () => 0, shown: () => true, world: () => ({ remains, units }), plains: 0,
    plain(x, y, z) {
      host.plains++;
      for (let i = 0; i < 4; i++) smoke.list.push({ x, y, z, lane: 0, age: 0, life: 3 });
      for (let i = 0; i < 14; i++) glow.spawn({ x, y, z, lane: 0, life: 1, a: 1 });
    } };
  const S = K.create(host);
  const run = (t, each) => {
    for (let i = 0; i < Math.round(t * 60); i++) {
      S.before(1 / 60, eye);
      guns.list = guns.list.filter((q) => (q.age += 1 / 60) < q.life);
      smoke.flames.length = 0; smoke.flames.push(steady);
      S.update(1 / 60, eye);
      for (const q of smoke.list) { q.age += 1 / 60; q.x += (q.vx || 0) / 60; q.y += (q.vy || 0) / 60; q.z += (q.vz || 0) / 60; }
      smoke.list = smoke.list.filter((q) => q.age < q.life);
      if (each) each();
    }
  };
  const cook = (i) => S.cook(remains[i].spots[0].x, remains[i].spots[0].y, remains[i].spots[0].z, eye);
  return { S, host, smoke, guns, sparks, remains, steady, run, cook };
}

describe('cook-offs seen from the ornithopter', () => {
  it('is flight only, prepared ahead and draws with existing instances', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]), at = tags.indexOf('aircookoff');
    assert.ok(at > tags.indexOf('airguns') && at > tags.indexOf('wreckfire') && at > tags.indexOf('airfire') && at < tags.indexOf('effects'));
    const fx = read('js/fp/effects.js');
    assert.match(fx, /cookOff\(x, y, z\) \{\s*if \(airCook && !lane && K\.air && airCook\.cook\(x, y, z, cam\)\) return;/);
    assert.match(fx, /shown: \(\) => airGunOn\(\) && smoke\.U\.airOn\.value > 0, plain: \(x, y, z\) => api\.cookOff/);
    assert.match(fx, /if \(airCook && !on\) airCook\.restore\(\)/);
    assert.match(fx, /airCook\.inset\(true\)/);
    assert.match(fx, /airCook\.inset\(false\)/);
    assert.match(fx, /airCook\.clear\(\)/);
    assert.match(read('js/fp/airahead.js'), /D\.AirCookOff\.prepare\(/);
    const src = read('js/fp/aircookoff.js');
    assert.doesNotMatch(src, /Math\.random|ShaderMaterial|new THREE|\.mark\(/);
    for (const f of ['view', 'command', 'wreckfire', 'airfire', 'fuelfire', 'airguns']) assert.ok(!read(`js/fp/${f}.js`).includes('AirCookOff'));
    const cloud = { material: { uniforms: { wisps: {} } }, geometry: { attributes: { iE: {} } } }, guns = { name: 'airguns' };
    assert.deepEqual(K.prepare({ children: [cloud, guns] }), [guns, cloud]);
    assert.equal(K.error, '');
  });

  it('throws uneven jets, sparks and tracers from the openings of the hull', () => {
    const w = system();
    assert.ok(w.cook(0));
    const C = w.S.list[0];
    assert.ok(C.pops.length >= 4);
    assert.ok(new Set(C.pops.map((p) => p.v)).size >= 2);
    assert.ok(new Set(C.pops.map((p) => p.len.toFixed(2))).size >= 3);
    const gaps = C.pops.slice(1).map((p, i) => (p.t - C.pops[i].t).toFixed(3));
    assert.ok(new Set(gaps).size >= 2, 'ragged timing');
    for (const p of C.pops) assert.ok(C.vents.includes(p.v));
    const seen = new Set(), jets = new Map();
    w.run(1.2, () => {
      for (const q of w.guns.list) {
        seen.add(q);
        assert.equal(q.kind, 0, 'no straight streak of flame');
        assert.ok(Number.isFinite(q.x + q.y + q.z + q.gain + q.vx));
      }
      for (const f of w.smoke.flames) {
        if (!f.cook) continue;
        assert.equal(f.kind % 4, 2, 'rolling pockets');
        assert.ok(f.aloft);
        assert.ok(Math.max(f.w, f.h) / Math.min(f.w, f.h) < 1.8, 'full cards');
        if (!jets.has(f.J)) jets.set(f.J, new Set());
        jets.get(f.J).add(f);
        if (f.fuel) {
          const A = { iPos: new Float32Array(3), iA: new Float32Array(4), iB: new Float32Array(4), iC: new Float32Array(4), iCol: new Float32Array(4), iD: new Float32Array(4), iE: new Float32Array(4) };
          D.FPFuelFire.put(f, 0, A);
          for (const a of Object.values(A)) assert.ok(a.every(Number.isFinite));
        }
      }
    });
    assert.ok(jets.size >= 4);
    for (const [J, set] of jets) {
      const all = [...set], root = all.find((f) => f.role === 1), head = all.find((f) => f.role === 3);
      assert.ok(root.size * 2 < head.size, 'narrow root, widening body');
      assert.ok(head.u > root.u && J.curl > 0.2);
      assert.ok(all.some((f) => f.fuel && f.role === 5 && f.heat < 0.5) || all.every((f) => f.role !== 5), 'the head blackens');
    }
    assert.ok([...jets.values()].some((set) => [...set].some((f) => f.role === 5)));
    const all = [...seen];
    assert.ok(all.some((q) => q.plate) && all.some((q) => q.stray));
    assert.ok(new Set(all.map((q) => q.l0.toFixed(3))).size > 8);
    assert.ok(w.S.soot.length > 0);
    for (const { p } of w.S.soot) { assert.equal(p.lane, 2); assert.equal(p.air.kind, 1); assert.ok(p.life < 6); }
    w.run(4);
    assert.equal(w.S.busy, false);
  });

  it('vents outward from the flanks and carries on past 0.8 s', () => {
    const w = system();
    for (let i = 0; i < 12; i++) {
      w.S.clear(); w.cook(0);
      const C = w.S.list[0];
      assert.ok(C.pops.some((p) => p.t > 0.5 && p.t < 0.75 && p.t + p.life > 0.8 && p.len > K.T.jet * C.s * 0.75));
      for (const p of C.pops) {
        if (!p.v.side) continue;
        const o = p.d[0] * p.v.nx + p.d[2] * p.v.nz, s = Math.abs(p.d[0] * p.v.nz - p.d[2] * p.v.nx);
        assert.ok(o > 0.6 && s < 0.35 * o && p.d[1] > 0.2, 'outward and upward');
      }
      w.run(0.5, () => {
        for (const f of w.smoke.flames) if (f.cook && f.J.v.side) assert.ok((f.x - f.J.v.x) * f.J.v.nx + (f.z - f.J.v.z) * f.J.v.nz > 0.1);
      });
    }
  });

  it('varies the stray tracers and curves some of them', () => {
    const w = system(), seen = new Set();
    let bent = 0;
    for (let i = 0; i < 5; i++) {
      w.S.clear(); w.cook(0);
      const first = new Set();
      w.run(1, () => {
        for (const q of w.S.cards) {
          if (!q.stray) continue;
          if (!first.has(q)) { first.add(q); if (q.part === 0) seen.add(q); }
          if (q.part === 2 && q.gain > 0) {
            const head = w.S.cards.find((o) => o.fly === q.fly && o.part === 0);
            const c = (head.vx * q.vx + head.vy * q.vy + head.vz * q.vz) / (Math.hypot(head.vx, head.vy, head.vz) * Math.hypot(q.vx, q.vy, q.vz) || 1);
            if (c < 0.97) bent++;
          }
        }
      });
    }
    const all = [...seen], span = (fn) => { const v = all.map(fn); return Math.max(...v) / Math.min(...v); };
    assert.ok(span((q) => q.fly.seg) > 1.5);
    assert.ok(span((q) => q.g0) > 1.6);
    assert.ok(span((q) => q.life) > 1.5);
    assert.ok(bent > 0);
  });

  it('varies from one cook-off to the next', () => {
    const w = system(), courses = [], sigs = new Set();
    for (let i = 0; i < 20; i++) {
      w.S.clear(); w.cook(0);
      const C = w.S.list[0];
      courses.push(C.course);
      sigs.add(C.pops.map((p) => p.t.toFixed(2) + p.d[0].toFixed(2)).join());
    }
    for (let i = 1; i < 20; i++) assert.notEqual(courses[i], courses[i - 1]);
    assert.equal(new Set(courses).size, K.COURSES.length);
    assert.equal(sigs.size, 20);
  });

  it('handles a critical hit on a live tank and a call with no hull', () => {
    const w = system(), a = K.stats.critical, b = K.stats.loose;
    assert.ok(w.S.cook(-19, 2, 0, eye));
    assert.ok(w.S.list[0].pops.every((p) => p.t < 0.4));
    assert.equal(w.S.list[0].pops[0].v.x, -19);
    assert.ok(w.S.cook(-60, 2, 0, eye));
    assert.equal(K.stats.critical, a + 1); assert.equal(K.stats.loose, b + 1);
    w.S.list[0].obj.position.x += 1.5;
    w.run(0.05);
    assert.equal(w.S.list[0].pops[0].v.x, -17.5, 'follows a tank that drives on');
  });

  it('keeps the plain cook-off for the inset and leaves the steady fire alone', () => {
    const w = system();
    w.cook(0); w.run(0.15);
    assert.equal(w.host.plains, 1);
    assert.equal(w.smoke.list.filter((p) => p.lane === 1).length, 4);
    assert.ok(w.smoke.flames.some((f) => f.cook));
    const n = w.smoke.flames.length;
    w.S.inset(true);
    assert.deepEqual(w.smoke.flames, [w.steady]);
    w.S.inset(false);
    assert.equal(w.smoke.flames.length, n);
    assert.equal(w.smoke.flames[0], w.steady);
  });

  it('draws no Math.random of its own', () => {
    const w = system(), r = Math.random;
    let n = 0;
    Math.random = () => { n++; return r(); };
    try { w.cook(0); w.cook(1); w.run(1); K.prepare({ children: [] }); } finally { Math.random = r; }
    assert.equal(n, 0);
  });

  it('caps the cost of a mass battle', () => {
    const w = system(40);
    for (let i = 0; i < 80; i++) {
      assert.ok(w.cook(i % 40));
      w.run(0.02, () => {
        assert.ok(w.S.cards.length <= K.CAP.cards);
        assert.ok(w.S.soot.length <= K.CAP.soot);
        assert.ok(w.S.flames.length <= K.CAP.flames);
        assert.ok(w.S.list.filter((c) => c.age < c.end).length <= K.CAP.cooks + K.CAP.spare);
      });
    }
    assert.equal(w.host.plains, 80);
  });

  it('hands back the plain cook-off when off or failed', () => {
    const w = system();
    const plainOnly = () => {
      assert.equal(w.S.busy, false);
      assert.ok(w.smoke.list.every((p) => p.lane === 0));
      assert.ok(w.sparks.every((p) => p.lane === 0));
      assert.equal(w.guns.list.length, 0);
      assert.ok(!w.smoke.flames.some((f) => f.cook));
    };
    w.cook(0); w.run(0.2);
    K.off = true;
    plainOnly();
    assert.equal(w.cook(0), false);
    K.off = false;
    w.cook(0); w.run(0.2);
    w.S.list[0].x = NaN; w.run(0.05);
    assert.ok(K.failed);
    plainOnly();
    K.failed = false; K.error = '';
    w.host.groundAt = () => { throw new Error('forced'); };
    const n = w.host.plains;
    assert.equal(w.cook(0), false);
    assert.equal(w.host.plains, n);
    assert.ok(K.failed);
    K.failed = false; K.error = '';
    const box = { URLSearchParams, location: { search: '?aircookoff=0' } };
    vm.runInNewContext(read('js/fp/aircookoff.js'), box);
    assert.equal(box.Dune2.AirCookOff.on(), false);
  });
});
