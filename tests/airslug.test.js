'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['gunfire', 'airguns', 'airburst', 'airslug']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const A = D.AirSlug, B = D.FPAirBurst, G = D.FPAirGuns;
const eye = { x: 0, y: 30, z: 50 };
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js/vendor/three.module.min.js')).href); });

function system(bed = 'sand', on = true) {
  A.failed = false; A.error = ''; A.off = false; A.reseed(7); B.reseed(5); G.reseed(5);
  const U = (value) => ({ value });
  const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
  const world = { units: new Map(), remains: [], breeze: { x: 0, z: 0 } };
  const gh = { puffs: [], budget: () => 1, groundAt: () => 0, dust: () => ({ dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3] }), world: () => world,
    cloud(x, y, z, o) { return Object.assign({ x, y, z }, o); } };
  gh.material = D.FPGunfire.create(THREE, new THREE.Group(), shared, gh).mesh.material;
  const group = new THREE.Group(), guns = G.create(THREE, group, shared, gh);
  const burst = B.create({ wind: { x: 1, z: 0 }, budget: () => 1, dust: [0.75, 0.52, 0.32], groundAt: () => 0, sunDir: { x: 0.8, y: 0.5, z: 0 }, guns, bed: () => bed });
  const rounds = { round() {} };
  const lights = [0, 1, 2, 3].map(() => ({ l: { position: { x: 0, y: 0, z: 0 }, intensity: 0 }, life: 0, max: 1, peak: 0, glow: 0, hold: false }));
  const host = { burst, guns, rounds, lights, bits: [], scorches: [], bitMesh: { instanceMatrix: {} }, bitAt(i, v) { host.bits[i].shown = v; }, wind: { x: 1, z: 0 },
    budget: () => 1, dust: [0.75, 0.52, 0.32], groundAt: () => 0, sunDir: { x: 0.8, y: 0.5, z: 0 }, shown: () => true };
  const S = on ? A.attach(host) : null;
  const fx = { impact(p, kind, heavy, hit) {
    const ok = burst.burst(p.x, 0, p.z, kind === 'rocket' ? 0.55 : 1, eye);
    for (let i = 0; i < 20; i++) Math.random();
    Object.assign(lights[0], { life: 0.25, max: 0.25, peak: 50 });
    Object.assign(lights[0].l.position, { x: p.x, z: p.z });
    host.bits.push({ life: 2, shown: true });
    host.scorches.push({ userData: { x: p.x, z: p.z, life: 40 }, material: { visible: true } });
    return ok;
  } };
  if (S) S.watch(fx);
  const out = [];
  const run = (t) => {
    for (let i = 0; i < Math.round(t * 60); i++) {
      guns.update(1 / 60, eye);
      out.length = 0;
      if (burst.busy) burst.update(1 / 60, eye, out);
      for (const l of lights) { l.life = Math.max(0, l.life - 1 / 60); l.l.intensity = l.peak * l.life / l.max; }
      if (S) S.tend();
    }
  };
  const strike = (x = 0, z = 0, dx = 1, dz = 0, hit = 'ground') => { const e = { x, y: 0.6, z }; rounds.round(e, { x: x - dx * 20, y: 1, z: z - dz * 20 }, e, 'rocket', hit); return fx.impact(e, 'rocket', false, hit); };
  return { S, burst, guns, host, fx, out, run, strike, rounds, group };
}
const plate = { x: 0, y: 1.5, z: 0, nx: -1, ny: 0.3, nz: 0, size: 1 };
const mean = (L, f) => L.reduce((a, p) => a + f(p), 0) / L.length;
const area = (L) => L.filter((p) => p.kind === B.EARTH).reduce((a, p) => a + p.W * p.L * p.a, 0);

describe('anti-tank rifle strikes seen from the ornithopter', () => {
  it('loads beside the flight burst, is prepared ahead and is used only in flight', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/airslug.js');
    assert.ok(at > html.indexOf('js/fp/airburst.js') && at < html.indexOf('js/fp/effects.js'));
    assert.ok(read('js/fp/airahead.js').includes('D.AirSlug.prepare('));
    assert.match(read('js/fp/effects.js'), /D\.AirSlug\.attach\(\{.*shown: \(\) => airGunOn\(\)/);
    for (const f of ['view', 'command', 'airburst', 'airguns']) assert.ok(!read(`js/fp/${f}.js`).includes('AirSlug'));
    assert.ok(!/Math\.random|new THREE|ShaderMaterial/.test(read('js/fp/airslug.js')));
  });

  it('kicks earth forward from the ground without fire or soot', () => {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1]]) {
      const s = system();
      assert.equal(s.strike(0, 0, dx, dz), true);
      s.run(0.3);
      assert.ok(s.out.length > 8);
      assert.ok(s.out.every((p) => p.airSlug && p.kind !== B.FIRE && p.glow === 0));
      assert.ok(!s.out.some((p) => p.kind === B.CLOD), 'no clods in sand');
      const E = s.out.filter((p) => p.kind === B.EARTH);
      assert.ok(mean(E, (p) => p.x * dx + p.z * dz) > 0.8);
      assert.ok(Math.max(...E.map((p) => p.y)) > 2.5);
      assert.equal(s.guns.list.length, 0);
      s.run(2.2);
      assert.equal(s.S.list.length, 0);
    }
  });

  it('covers less and settles sooner than the old burst', () => {
    const a = system('sand', false), b = system();
    a.strike(); b.strike();
    a.run(0.5); b.run(0.5);
    assert.ok(area(b.out) < area(a.out) * 0.7);
    a.run(1.7); b.run(1.7);
    assert.ok(a.out.length > 5 && b.out.length < 3);
  });

  it('varies its course and answers to the ground', () => {
    const s = system();
    A.stats.courses = {};
    for (let i = 0; i < 20; i++) { s.burst.clear(); s.strike(); }
    for (const c of A.COURSES) assert.ok(A.stats.courses[c] > 0, c);
    const r = system('bedrock');
    r.strike(); r.run(0.1);
    assert.ok(r.out.some((p) => p.kind === B.CLOD));
    assert.ok(r.guns.list.some((p) => p.kind === G.SPARK && p.airSlug));
    const sp = system('spice'), sa = system('sand');
    sp.strike(); sa.strike(); sp.run(0.3); sa.run(0.3);
    const red = (q) => mean(q.out.filter((p) => p.kind === B.EARTH), (p) => p.r / p.g);
    assert.ok(red(sp) > red(sa));
  });

  it('deals every ground course once in four strikes and never twice running', () => {
    const s = system();
    let was = '';
    for (let k = 0; k < 6; k++) {
      const seen = new Set();
      for (let i = 0; i < 4; i++) {
        const before = { ...A.stats.courses };
        s.burst.clear(); s.strike();
        const c = A.COURSES.find((q) => (A.stats.courses[q] || 0) !== (before[q] || 0));
        assert.notEqual(c, was);
        seen.add(c); was = c;
      }
      assert.equal(seen.size, 4);
    }
  });

  it('sparks off armour and knocks dust loose without fire lobes', () => {
    const s = system();
    A.stats.courses = {};
    for (let i = 0; i < 6; i++) {
      s.burst.clear(); s.guns.clear();
      s.rounds.round({ x: 0, y: 1, z: 0 }, { x: -20, y: 1, z: 0 }, null, 'rocket', 'armor');
      s.guns.hit(plate, 0.55, eye);
      assert.ok(s.guns.list.filter((p) => p.kind === G.SPARK).length >= 8);
      assert.ok(s.guns.list.every((p) => p.kind !== G.LOBE && p.kind !== G.SMOKE));
      assert.ok(s.guns.list.filter((p) => p.kind === G.STAR).every((p) => p.s1 < 2.5 && p.gain < 0.8));
      s.run(0.1);
      assert.ok(s.out.length >= 3);
    }
    for (const c of A.PLATES) assert.ok(A.stats.courses[c] > 0, c);
  });

  it('fades in and out smoothly', () => {
    const s = system();
    s.strike();
    const seen = new Map();
    for (let i = 0; i < 150; i++) {
      s.run(1 / 60);
      const now = new Map();
      for (const p of s.out) if (p.kind === B.EARTH) {
        if (!seen.has(p)) assert.ok(p.a < 1.6);
        else assert.ok(seen.get(p) - p.a < 0.3);
        now.set(p, p.a);
      }
      for (const [p, a] of seen) if (!now.has(p)) assert.ok(a < 0.1);
      seen.clear(); for (const [p, a] of now) seen.set(p, a);
    }
  });

  it('bounds its particles', () => {
    const s = system('bedrock');
    for (let i = 0; i < 60; i++) { s.strike(i, 0); s.guns.hit(plate, 0.55, eye); }
    assert.ok(s.S.list.length <= A.MAX);
    assert.ok(s.guns.list.filter((p) => p.airSlug).length <= A.GUNS);
  });

  it('leaves shells and the dice of other effects alone', () => {
    const play = (on) => {
      const s = system('bedrock', on), R = Math.random;
      let n = 0; Math.random = () => { n++; return 0.5; };
      try {
        s.strike(); s.guns.hit(plate, 0.55, eye); s.fx.impact({ x: 30, y: 0, z: 0 }, 'shell', false, 'ground'); s.guns.hit(plate, 1, eye);
        s.run(0.2);
        return [n, s.burst.list.map((p) => p.seed).join(), s.out.filter((p) => p.H.s === 1).map((p) => p.x).join(), s.guns.list.filter((p) => !p.airSlug && p.kind === G.LOBE).map((p) => p.seed).slice(-2).join()];
      } finally { Math.random = R; }
    };
    assert.deepEqual(play(true), play(false));
  });

  it('takes its direction from the newest strike and forgets strikes that never landed', () => {
    const s = system();
    s.rounds.round({ x: 0, y: 0.6, z: 0 }, { x: 20, y: 1, z: 0 }, null, 'rocket', 'ground');
    s.strike(); s.run(0.3);
    const E = s.out.filter((p) => p.kind === B.EARTH);
    assert.ok(mean(E, (p) => p.x) > 0.8);
    s.run(4);
    s.rounds.round({ x: 0, y: 0.6, z: 0 }, { x: 0, y: 1, z: -20 }, null, 'rocket', 'ground');
    s.rounds.round({ x: 0, y: 0.6, z: 0, air: { B: { trigW: { clGone: true } } } }, { x: 0, y: 1, z: 20 }, null, 'rocket', 'ground');
    s.fx.impact({ x: 0, y: 0.6, z: 0 }, 'rocket', false, 'ground'); s.run(0.3);
    const F = s.out.filter((p) => p.kind === B.EARTH);
    assert.ok(mean(F, (p) => p.z) > 0.8);
  });

  it('keeps the plain lamp, scorch and clods for the inset', () => {
    const s = system();
    s.strike(); s.run(0.05);
    const l = s.host.lights[0].l, m = s.host.scorches[0];
    assert.equal(l.intensity, 0);
    assert.equal(m.material.visible, false);
    assert.ok(s.host.bits[0].airSlug);
    s.S.inset(true);
    assert.ok(l.intensity > 0 && m.material.visible && s.host.bits[0].shown);
    s.S.inset(false);
    assert.equal(l.intensity, 0);
    assert.equal(m.material.visible, false);
    s.burst.clear();
    assert.ok(l.intensity > 0 && m.material.visible && !s.host.bits[0].airSlug);
    assert.equal(s.S.list.length, 0);
  });

  it('hands back the old burst when switched off or when it fails', () => {
    const s = system();
    s.strike(); s.guns.hit(plate, 0.55, eye); s.run(0.05);
    A.off = true;
    s.run(0.05);
    assert.ok(s.out.length > 5 && s.out.every((p) => !p.airSlug));
    assert.ok(s.guns.list.some((p) => p.kind === G.LOBE) && !s.guns.list.some((p) => p.airSlug));
    s.strike(10, 0); s.run(0.05);
    assert.ok(s.out.every((p) => !p.airSlug));
    const f = system();
    f.host.groundAt = () => { throw new Error('boom'); };
    assert.equal(f.strike(), true);
    assert.ok(A.failed && A.error === 'boom');
    f.run(0.05);
    assert.ok(f.out.length > 5 && f.out.every((p) => !p.airSlug));
    A.failed = false; A.error = '';
  });

  it('rehearses ahead without changing later strikes', () => {
    const a = system();
    const meshes = A.prepare(a.group);
    assert.ok(meshes.includes(a.guns.mesh));
    a.strike();
    const b = system();
    b.strike();
    assert.deepEqual(a.S.list.map((p) => p.seed), b.S.list.map((p) => p.seed));
  });
});
