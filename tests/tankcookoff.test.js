'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['wreckfire', 'blastfire', 'fuelfire', 'gunfire', 'aircookoff', 'tankcookoff']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const K = D.FPTankCookOff, eye = { x: 0, y: 3, z: 20 };
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js/vendor/three.module.min.js')).href);
  D.FPWW1 = { mounts: () => [] };
});

function system(n = 3) {
  K.failed = false; K.error = ''; K.off = false; K.reseed(5);
  const scene = new THREE.Group();
  const geo = new THREE.BoxGeometry(3.2, 2, 7).translate(0, 1, 0).toNonIndexed();
  geo.setAttribute('surf', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 4), 4));
  const hull = (x) => {
    const obj = new THREE.Group(), lod = new THREE.LOD();
    lod.addLevel(new THREE.Mesh(geo), 0);
    obj.add(lod);
    obj.position.set(x, 0, 0);
    obj.userData = { key: 'tank', nation: 'a', model: 'tank', len: 7, height: 2.5, half: 1.6, vents: [{ at: [0, 2, -2], top: true, w: 0.5 }, { at: [1.2, 1.2, 0], n: [1, 0], w: 0.5, h: 0.5 }, { at: [-1.2, 1.2, 0], n: [-1, 0], w: 0.5, h: 0.5 }] };
    scene.add(obj);
    obj.updateMatrixWorld(true);
    return { obj, drive: {} };
  };
  const remains = Array.from({ length: n }, (_, i) => ({ v: hull(i * 12), spots: [{ x: i * 12, y: 1.8, z: 1 }], age: 4 }));
  remains[0].v.obj.broken = { at: [[1.5, 1.1, -1.5, 0.4]] };
  const units = new Map([[1, hull(-20)]]);
  const wind = { x: 1, z: 0 }, budget = () => 1;
  const fuel = D.FPFuelFire.create({ wind, budget });
  fuel.on = () => true;
  const fires = D.FPWreckFire.create(THREE, { spark() {}, wind, K: {}, budget, fuel });
  const smoke = { list: [], flames: fires.items, extra: 0, spawn(o) { const p = Object.assign({ age: -(o.wait || 0), rot: 0, key: 0, lit: null }, o); this.list.push(p); return p; } };
  const guns = { list: [], update(dt) { let k = 0; for (const q of this.list) if ((q.age += dt) < q.life) this.list[k++] = q; this.list.length = k; } }, sparks = [];
  const glow = { spawn(q) { q.age = 0; sparks.push(q); } };
  const lights = Array.from({ length: 4 }, () => ({ l: new THREE.PointLight(0xffa050, 0, 45, 2), life: 0, max: 1, peak: 0, glow: 0, hold: false }));
  let S;
  const flash = (x, y, z, peak, life) => {
    S.liftAll();
    let s = lights[0];
    for (const o of lights) if (o.peak * (o.life / o.max) < s.peak * (s.life / s.max)) s = o;
    s.l.position.set(x, y, z); s.life = s.max = life; s.peak = peak; s.hold = false;
    S.lamp(s);
    return s;
  };
  const host = { smoke, glow, guns, fires, fuel, lights, wind, budget, groundAt: () => 0, shown: () => true, world: () => ({ remains, units }), plains: 0,
    plain(x, y, z) {
      host.plains++;
      for (let i = 0; i < 14; i++) glow.spawn({ x, y, z, lane: 0, life: 1, a: 1 });
      const rich = fires.flare(x, z);
      for (let i = 0; i < 4; i++) smoke.list.push({ x, y, z, lane: 0, age: 0, life: 3, only: rich ? 1 : 0 });
      flash(x, y + 1, z, 120, 0.4);
    } };
  S = K.create(host);
  const run = (t, each) => {
    for (let i = 0; i < Math.round(t * 60); i++) {
      S.liftAll();
      for (const r of remains) if (!r.restored) fires.feed(r, 0.9);
      S.before(1 / 60, eye);
      guns.update(1 / 60);
      fires.update(1 / 60, eye);
      S.update(1 / 60, eye);
      for (const q of smoke.list) q.age += 1 / 60;
      let k = 0; for (const q of smoke.list) if (q.age < q.life) smoke.list[k++] = q; smoke.list.length = k;
      for (const s of lights) { s.life = Math.max(0, s.life - 1 / 60); s.l.intensity = s.peak * (s.life / s.max); }
      S.after();
      if (each) each();
    }
  };
  run(0.5);
  const cook = (i) => S.cook(remains[i].spots[0].x, remains[i].spots[0].y, remains[i].spots[0].z, eye);
  const lamps = () => lights.map((s) => [...s.l.position.toArray(), s.l.intensity, s.l.decay, s.l.distance, ...s.l.color.toArray()]);
  return { S, host, smoke, guns, sparks, remains, units, lights, run, cook, flash, lamps };
}

describe('cook-offs seen from the tank', () => {
  it('is tank only, prepared ahead and draws with existing instances', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]), at = tags.indexOf('tankcookoff');
    assert.equal(Math.abs(at - tags.indexOf('wreckfire')), 1);
    assert.ok(at < tags.indexOf('effects'));
    const fx = read('js/fp/effects.js');
    assert.match(fx, /if \(tankCook && !lane && !K\.air && !K\.on && tankCook\.cook\(x, y, z, cam\)\) return;/);
    for (const h of ['before', 'update', 'after', 'clear', 'restore', 'lamp', 'liftAll']) assert.ok(fx.includes(`tankCook.${h}(`), h);
    assert.match(fx, /tankCook\.inset\(true\)/);
    assert.match(fx, /s\.l\.color\.copy\(LAMP_HOT\);\s*if \(tankCook\) tankCook\.lamp\(s\);/);
    assert.match(fx, /if \(distTo\(x, z\) > 120\) return;\s*if \(tankCook\) tankCook\.liftAll\(\);/);
    assert.match(fx, /tankCook\.inset\(false\)/);
    assert.match(read('js/fp/tankahead.js'), /D\.FPTankCookOff\.prepare\(/);
    assert.match(read('js/fp/view.js'), /D\.FPTankCookOff\.critical\(\); fx\.cookOff/);
    assert.doesNotMatch(read('js/fp/tankcookoff.js'), /Math\.random|ShaderMaterial|new THREE|PointLight/);
    const cloud = { material: { uniforms: { wisps: {} } }, geometry: { attributes: { iE: {} } } }, guns = { name: 'gunfire' };
    assert.deepEqual(K.prepare({ children: [cloud, guns] }), [guns, cloud]);
    assert.equal(K.error, '');
  });

  it('reads the roof of a fitted hull from its plain model', () => {
    const w = system(), obj = w.remains[0].v.obj, m = obj.children[0].levels[0].object, plain = m.geometry;
    obj.userData.key = 'plain-roof';
    const want = K.openings(obj).R.G.slice();
    assert.ok(want.some((y) => y > 1.9));
    const fitted = plain.clone();
    fitted.setIndex(Array.from({ length: plain.attributes.position.count }, (_, i) => i));
    m.geometry = fitted; obj.userData.key = 'fitted-roof';
    const was = D.FPTankKit;
    D.FPTankKit = { plain: (g) => (g === fitted ? plain : null) };
    try { assert.deepEqual(K.openings(obj).R.G, want); } finally { D.FPTankKit = was; }
  });

  it('billows out of real openings and stays outside the hull', () => {
    const w = system();
    for (let i = 0; i < 8; i++) {
      w.S.clear(); w.cook(0);
      const C = w.S.list[0];
      assert.ok(C.vents.some((v) => v.kind === 'breach') && C.vents.some((v) => v.kind === 'hatch'));
      assert.ok(new Set(C.pops.map((p) => p.v)).size >= 2);
      for (const p of C.pops) {
        assert.ok(C.vents.includes(p.v));
        if (!p.v.side) continue;
        const o = p.d[0] * p.v.nx + p.d[2] * p.v.nz;
        assert.ok(o > 0.6 && Math.abs(p.d[0] * p.v.nz - p.d[2] * p.v.nx) < 0.35 * o && p.d[1] > 0.2, 'outward and upward');
      }
      const last = new Map();
      w.run(1, () => {
        for (const f of w.S.flames) {
          if (f.t <= 0) continue;
          assert.ok(f.fuel && f.mode >= 2);
          assert.ok(Math.max(f.w, f.h) / Math.min(f.w, f.h) < 1.8, 'full lobes');
          assert.ok(Math.abs(f.x) >= 1.5 || f.y >= 2 || Math.abs(f.z) >= 3.5, 'outside the hull');
          const was = last.get(f) || 0;
          assert.ok(Math.abs(f.a - was) < 0.45, 'no popping');
          last.set(f, f.a);
          assert.ok(f.heat <= 1.3);
        }
      });
    }
    assert.equal(K.error, '');
  });

  it('lingers in a tail and varies from one cook-off to the next', () => {
    const w = system(), courses = [], seen = new Set();
    for (let i = 0; i < 20; i++) {
      w.S.clear(); w.cook(0);
      const C = w.S.list[0];
      courses.push(C.course);
      assert.ok(C.pops.some((p) => p.surge && p.t > 0.5 && p.t + p.life > 1));
      assert.ok(C.pops.some((p) => p.t > 1));
      if (i < 3) {
        w.run(1.2, () => { for (const q of w.S.sparks) seen.add(q); });
        assert.ok(w.S.flames.some((f) => f.a > 0.3), 'still burning at 1.2 s');
      }
    }
    for (let i = 1; i < 20; i++) assert.notEqual(courses[i], courses[i - 1]);
    assert.equal(new Set(courses).size, 5);
    assert.ok([...seen].some((q) => q.fly) && [...seen].some((q) => q.ember) && [...seen].some((q) => !q.fly && !q.ember));
    w.run(5);
    assert.equal(w.S.busy, false);
  });

  it('lights smoothly and leaves the plain lamp for the inset', () => {
    const w = system();
    w.cook(0);
    let prev = 0, peak = 0, turns = 0, dir = 0;
    w.run(3, () => {
      const v = w.lights.reduce((a, s) => a + s.l.intensity, 0), dv = v - prev;
      assert.ok(Math.abs(dv) < K.T.lamp * 0.15);
      if (Math.abs(dv) > 0.3) { const s = Math.sign(dv); if (dir && s !== dir) turns++; dir = s; }
      prev = v; peak = Math.max(peak, v);
    });
    assert.ok(peak > K.T.lamp * 0.4 && turns <= 6);
    w.S.clear(); w.cook(0); w.run(0.2);
    const on = w.lamps();
    w.S.inset(true);
    const s = w.lights[0];
    assert.equal(s.l.intensity, s.peak * (s.life / s.max));
    assert.deepEqual(s.l.position.toArray(), [0, 2.8, 1]);
    assert.equal(s.l.decay, 2);
    w.S.inset(false);
    assert.deepEqual(w.lamps(), on);
    const o = w.flash(50, 3, 50, 200, 0.3);
    w.S.liftAll();
    assert.equal(o.l.decay, 2);
    assert.deepEqual(o.l.position.toArray(), [50, 3, 50]);
    const was = w.S.list[0].light;
    w.flash(60, 3, 60, 200, 0.3);
    w.run(0.02);
    assert.ok(w.S.list[0].lamp && w.S.list[0].light > was * 0.8, 'moves to another lamp without a drop');
  });

  it('keeps its light when a shot is fired between two frames', () => {
    const w = system();
    w.cook(0); w.cook(1); w.run(0.6);
    const C = w.S.list[0], was = C.light;
    w.flash(50, 3, 50, 200, 0.3);
    for (const c of w.S.list) assert.ok(c.lamp && c.lamp.on, 'lit again at once');
    assert.equal(C.light, was);
    const s = w.S.lamps.map((L) => L.s);
    assert.equal(new Set(s).size, s.length);
    w.S.inset(true);
    assert.ok(w.lights.every((l) => l.l.decay === 2));
    w.S.inset(false);
  });

  it('keeps a critical hit smaller than a wreck cook-off', () => {
    const w = system();
    w.cook(0);
    K.critical();
    w.cook(1);
    const c0 = w.S.list[0];
    K.critical();
    w.S.cook(-20, 2, 0, eye);
    const c1 = w.S.list[2];
    assert.equal(c1.kind, 'critical');
    assert.ok(c1.s < c0.s);
    w.run(1.5, () => { for (const f of w.S.flames) if (f.J.C === c1) assert.ok(f.a <= 0.86); });
    assert.ok(!w.S.sparks.some((q) => q.ember && q.x < -10));
  });

  it('follows a moving tank after a critical hit', () => {
    const w = system(), obj = w.units.get(1).obj;
    K.critical();
    assert.ok(w.S.cook(-20, 2, 0, eye));
    const C = w.S.list[0];
    assert.equal(C.kind, 'critical');
    assert.equal(C.obj, obj);
    w.run(0.8, () => {
      obj.position.x += 0.1; obj.rotation.y += 0.01;
      for (const f of w.S.flames) if (f.role === 1 && f.t > 0) assert.ok(Math.hypot(f.x - obj.position.x, f.z - obj.position.z) < 5.5);
      for (const p of C.pops) if (p.v.side) assert.ok(p.d[0] * p.v.nx + p.d[2] * p.v.nz > 0.55, 'turns with the hull');
    });
    assert.ok(w.S.cook(0, 1.8, 1, eye));
    assert.equal(w.S.list[1].kind, 'wrecks');
    assert.ok(w.S.cook(-80, 2, 0, eye));
    assert.equal(w.S.list[2].kind, 'loose');
  });

  it('handles a restored wreck and a retiring one', () => {
    const w = system();
    w.S.clear();
    const r = w.remains[1];
    r.restored = true; r.age = 30;
    assert.ok(w.cook(1));
    assert.equal(w.S.list[0].r, r);
    w.run(0.3);
    r.out = 0.01;
    w.run(0.6);
    assert.ok(w.S.flames.every((f) => f.a === 0));
    assert.equal(K.error, '');
  });

  it('keeps the plain cook-off for the inset and the steady fire burning', () => {
    const w = system();
    w.cook(0); w.run(0.2);
    assert.equal(w.host.plains, 1);
    assert.equal(w.sparks.filter((q) => q.lane === 1).length, 14);
    assert.equal(w.smoke.list.filter((p) => p.only === 1).length, 4);
    assert.ok(w.smoke.flames.some((f) => f.fuel && !f.tcook && !f.quick));
    assert.ok(w.smoke.flames.some((f) => !f.fuel), 'plain flames for the inset');
    assert.ok(!w.smoke.flames.some((f) => f.quick && f.fuel));
    assert.equal(w.S.hidden.length, 4);
    for (const { p } of w.S.soot) assert.equal(p.lane, 2);
  });

  it('keeps the plain sparks and puffs in their places for the inset', () => {
    const w = system(), group = new THREE.Group(), geo = new THREE.InstancedBufferGeometry();
    for (const [k, n] of [['iPos', 3], ['iCol', 4], ['iA', 4], ['iStretch', 1]]) geo.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(40 * n), n));
    w.guns.mesh = new THREE.Mesh();
    group.add(w.guns.mesh, new THREE.Mesh(geo));
    const A = geo.attributes;
    w.host.glow.update = (dt) => {
      w.sparks.forEach((q, i) => {
        q.age += dt;
        A.iPos.setXYZ(i, q.x, q.y, q.z); A.iA.setXYZW(i, 0.1, q.vx, q.vy, q.vz); A.iCol.setXYZW(i, 1, 0.5, 0.2, 0.7);
      });
      geo.instanceCount = w.sparks.length;
    };
    const plain = w.host.plain;
    w.host.plain = (x, y, z) => {
      plain(x, y, z);
      for (const q of w.sparks) Object.assign(q, { vx: 1, vy: 2, vz: 3 });
      for (const p of w.smoke.list) p.only = 0;
    };
    let drawn = [];
    w.smoke.update = () => { drawn = w.smoke.list.filter((p) => p.tcookOld).map((p) => p.only); };
    w.host.glow.spawn({ x: 9, y: 9, z: 9, vx: 1, vy: 2, vz: 3, lane: 0, life: 1, a: 1 });
    w.cook(0);
    w.host.glow.update(0.01);
    w.smoke.update(0, eye);
    const alphas = () => w.sparks.map((_, i) => A.iCol.getW(i));
    const all = w.sparks.map(() => Math.fround(0.7)), tank = w.sparks.map((_, i) => (i ? 0 : Math.fround(0.7)));
    assert.ok(w.sparks.every((q) => q.lane === 0));
    assert.deepEqual(alphas(), tank);
    assert.deepEqual(drawn, [1, 1, 1, 1]);
    assert.ok(w.smoke.list.filter((p) => p.tcookOld).every((p) => p.only === 0));
    w.S.inset(true);
    assert.deepEqual(alphas(), all);
    w.S.inset(false);
    assert.deepEqual(alphas(), tank);
    K.off = true;
    assert.deepEqual(alphas(), all);
    K.off = false;
  });

  it('draws no Math.random of its own', () => {
    const w = system(), r = Math.random;
    let n = 0;
    const count = (fn) => { Math.random = () => { n++; return r(); }; try { fn(); } finally { Math.random = r; } };
    const plain = w.host.plain;
    w.host.plain = (...a) => { const q = Math.random; Math.random = r; try { plain(...a); } finally { Math.random = q; } };
    count(() => { w.cook(0); w.cook(1); K.prepare({ children: [] }); });
    for (let i = 0; i < 60; i++) count(() => { w.S.before(1 / 60, eye); w.S.update(1 / 60, eye); w.S.after(); });
    assert.equal(n, 0);
  });

  it('caps the cost of a mass battle', () => {
    const w = system(30);
    for (let i = 0; i < 60; i++) {
      assert.ok(w.cook(i % 30));
      w.run(0.03, () => {
        assert.ok(w.S.flames.length <= K.CAP.flames && w.S.sparks.length <= K.CAP.sparks && w.S.soot.length <= K.CAP.soot);
        assert.ok(w.S.list.filter((c) => c.age < c.end).length <= K.CAP.cooks + K.CAP.spare);
        assert.ok(w.S.lamps.length <= 4);
      });
    }
    assert.equal(w.host.plains, 60);
  });

  it('hands back the plain cook-off when off or failed', () => {
    const w = system();
    const plainOnly = () => {
      assert.equal(w.S.busy, false);
      assert.ok(w.smoke.list.every((p) => !p.tcook && !p.tcookOld));
      assert.ok(w.sparks.every((p) => p.lane === 0));
      assert.equal(w.guns.list.length, 0);
      assert.ok(!w.smoke.flames.some((f) => f.tcook));
      assert.ok(w.smoke.flames.some((f) => f.quick));
      assert.ok(w.lights.every((s) => s.l.decay === 2));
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
    const box = { URLSearchParams, location: { search: '?tankcookoff=0' } };
    vm.runInNewContext(read('js/fp/tankcookoff.js'), box);
    assert.equal(box.Dune2.FPTankCookOff.on(), false);
    assert.equal(K.create({}), null);
  });
});
