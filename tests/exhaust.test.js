'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = process.env.EXHAUST_ROOT || path.join(__dirname, '..');
require(path.join(root, 'tests', 'setup.js'));
for (const f of ['armor', 'numbers', 'ww1', 'stacks', 'exhaust']) if (fs.existsSync(path.join(root, 'js', 'fp', f + '.js'))) require(path.join(root, 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, E = D.FPExhaust;
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const TYPES = ['combatTank', 'siegeTank', 'harvester', 'mcv', 'quad', 'trike'];
let THREE, models = [];

before(async () => {
  THREE = await import(pathToFileURL(path.join(root, 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE); D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  const seats = D.Seats;
  for (const h of ['atreides', 'harkonnen', 'ordos']) {
    D.Seats = { houseId: () => h };
    for (const k of TYPES) models.push(D.FPWW1.build(k, 'player', false).userData);
  }
  D.Seats = seats;
});
beforeEach(() => { if (E) { E.failed = false; E.error = ''; E.off = false; E.reseed(5); } });

function world(grade = 0) {
  const host = { wind: { x: 1.5, z: 0.5 }, budget: () => 1, out: [], puffs: [], shown: () => host.on, on: true, groundAt: (x) => x * grade,
    look: () => host.eye, eye: null, sun: { x: 1 }, redraws: 0, redraw() { host.redraws++; } };
  const S = E.create(host);
  return { host, S, cam: { x: 0, y: 5, z: 20 } };
}
function tank(info, x = 0, z = 0) {
  const obj = new THREE.Object3D();
  obj.userData = info; obj.position.set(x, 0, z); obj.updateMatrixWorld(true);
  new THREE.Group().add(obj);
  return { obj, info, hull: 0, u: { pilot: { throttle: 0 } }, s: 0, yaw: 0, me: false };
}
function run(W, list, secs, each) {
  const dt = 1 / 30;
  for (let i = 0; i < Math.round(secs * 30); i++) {
    for (const v of list) {
      if (each) each(v, dt);
      const mps = v.s * 10;
      v.hull += v.yaw * dt;
      v.obj.position.x += Math.cos(v.hull) * mps * dt; v.obj.position.z += Math.sin(v.hull) * mps * dt;
      v.obj.position.y = W.host.groundAt(v.obj.position.x);
      v.obj.rotation.y = -v.hull - Math.PI / 2;
      v.obj.updateMatrixWorld(true);
      W.S.feed(v, mps, 1, v.s, v.me, dt, !!v.chase, v.zoom || 1);
    }
    if (list.length === 1) { W.cam.x = list[0].obj.position.x; W.cam.z = list[0].obj.position.z + 20; W.cam.y = list[0].obj.position.y + 5; }
    W.host.out.length = 0;
    W.S.update(dt, W.cam);
  }
}
const mass = (W) => W.host.out.reduce((s, c) => s + c.a * c.L * c.W, 0);
const twin = () => models.find((m) => m.pipes && m.pipes.length > 1);
// Whether the point lies on one of the cards.
const covers = (c, x, y, z) => {
  const dx = x - c.x, dy = y - c.y, dz = z - c.z, a = dx * c.ax + dy * c.ay + dz * c.az;
  return Math.abs(a) <= c.L + 0.05 && Math.hypot(dx - a * c.ax, dy - a * c.ay, dz - a * c.az) <= c.W + 0.3;
};

describe('tank exhaust', () => {
  it('knows every pipe of every model', () => {
    assert.equal(models.length, 18);
    for (const m of models) assert.ok(m.pipes && m.pipes.length >= 1, m.model);
    assert.ok(models.filter((m) => m.pipes.length === 2).length >= 8);
    assert.ok(E, 'exhaust module');
  });

  it('leaves every pipe and stays joined to it while moving', () => {
    for (const m of models) {
      const W = world(), v = tank(m);
      v.s = 0.9;
      run(W, [v], 1.5);
      const K = W.S.tanks.get(v);
      assert.equal(K.pipes.length, m.pipes.length);
      for (let i = 0; i < 20; i++) {
        run(W, [v], 1 / 30);
        for (const P of K.pipes) {
          const at = new THREE.Vector3(...P.at).applyMatrix4(v.obj.matrixWorld);
          assert.ok(W.host.out.some((c) => covers(c, at.x, at.y, at.z)), m.model + ' mouth');
          assert.ok(P.nodes.length > 5);
          const shown = W.host.out.filter((c) => c === P.root.c || P.nodes.some((q) => q.c === c));
          for (let j = Math.floor(P.nodes.length / 2); j < P.nodes.length - 1; j++) {
            const a = P.nodes[j], b = P.nodes[j + 1];
            assert.ok(shown.some((c) => covers(c, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)), m.model + ' stream');
          }
        }
      }
      const long = W.host.out.filter((c) => c.L / c.W >= 1.3).length;
      assert.ok(long >= W.host.out.length * 0.7, 'stretched along the flow');
    }
  });

  it('follows engine load', () => {
    const of = (setup, grade = 0) => {
      E.reseed(5);
      const W = world(grade), v = tank(twin());
      setup(W, v);
      return { load: W.S.tanks.get(v).load, mass: mass(W), dark: Math.min(...W.host.out.map((c) => c.g)) };
    };
    const idle = of((W, v) => run(W, [v], 2));
    const pull = of((W, v) => { run(W, [v], 1); run(W, [v], 0.7, (t) => { t.s = Math.min(0.5, t.s + 0.04); }); });
    const cruise = of((W, v) => { v.s = 0.5; run(W, [v], 3); });
    const turn = of((W, v) => { v.s = 0.5; v.yaw = 0.9; run(W, [v], 3); });
    const climb = of((W, v) => { v.s = 0.5; run(W, [v], 3); }, 0.12);
    const settled = of((W, v) => { run(W, [v], 1); run(W, [v], 6, (t) => { t.s = Math.min(0.5, t.s + 0.04); }); });
    assert.ok(idle.load < 0.05 && idle.mass > 0);
    assert.ok(cruise.load > idle.load && cruise.mass > idle.mass);
    for (const r of [pull, turn, climb]) {
      assert.ok(r.load > cruise.load + 0.2, JSON.stringify([r, cruise]));
      assert.ok(r.mass > cruise.mass * 1.2, JSON.stringify([r, cruise]));
      assert.ok(r.dark < cruise.dark);
    }
    assert.ok(settled.load < cruise.load + 0.1);
  });

  it('is lighter than wreck soot and stays restrained', () => {
    const W = world(), v = tank(twin());
    run(W, [v], 1);
    run(W, [v], 0.6, (t) => { t.s = Math.min(1, t.s + 0.1); });
    for (const c of W.host.out) {
      assert.ok(c.g > 0.035 * 3, 'lighter than soot');
      assert.ok(c.a <= 1.5);
      assert.ok(c.stack && c.fuel && c.exhaust, 'drawn by the existing branch');
    }
  });

  it('thins in front of another vehicle', () => {
    const of = (behind) => {
      E.reseed(5);
      const W = world(), v = tank(twin()), o = tank(twin(), 0, -15);
      run(W, behind ? [v, o] : [v], 1);
      let m = 0;
      for (const P of W.S.tanks.get(v).pipes) for (const c of [P.root.c, ...P.nodes.map((q) => q.c)]) if (W.host.out.includes(c)) m += c.a;
      return m;
    };
    const a = of(false), b = of(true);
    assert.ok(b < a * 0.95 && b > a * 0.3, a + ' ' + b);
  });

  it('includes the player and keeps the sight clear', () => {
    const W = world(), v = tank(twin());
    v.me = true; v.chase = true;
    run(W, [v], 1);
    const idle = W.S.tanks.get(v).load;
    assert.ok(W.host.out.length > 5);
    v.u.pilot.throttle = 1;
    run(W, [v], 0.4);
    assert.ok(W.S.tanks.get(v).load > idle + 0.3);
    v.chase = false; v.zoom = 3;
    run(W, [v], 1.5);
    assert.equal(W.host.out.length, 0);
  });

  it('fades in and out without popping', () => {
    const W = world(), v = tank(twin());
    v.s = 0.6;
    run(W, [v], 1);
    let was = mass(W), worst = 0;
    const top = was;
    for (let i = 0; i < 60; i++) {
      run(W, [v], 1 / 30, (t) => { t.yaw = i < 30 ? 0.6 : 0; });
      const m = mass(W);
      worst = Math.max(worst, Math.abs(m - was));
      was = m;
    }
    assert.ok(worst < top * 0.25, String(worst / top));
    v.obj.visible = false;
    const full = mass(W);
    W.host.out.length = 0;
    for (let i = 0; i < 5; i++) { W.host.out.length = 0; W.S.update(1 / 30, W.cam); }
    assert.ok(mass(W) > full * 0.5, 'a lost tank leaves its exhaust to fade');
    for (let i = 0; i < 60; i++) { W.host.out.length = 0; W.S.update(1 / 30, W.cam); }
    assert.equal(W.host.out.length, 0);
    assert.equal(W.S.count, 0);
  });

  it('keeps to its budget in a crowd and uses no Math.random', () => {
    const W = world(), list = [];
    for (let i = 0; i < 30; i++) { const v = tank(twin(), (i % 6) * 5 - 12, -Math.floor(i / 6) * 6); v.s = 0.5; list.push(v); }
    const r = Math.random;
    let calls = 0;
    Math.random = () => { calls++; return r(); };
    try {
      run(W, list, 2);
      E.prepare({ children: [] });
    } finally { Math.random = r; }
    assert.equal(calls, 0);
    assert.ok(W.S.live <= E.TANKS);
    assert.ok(W.S.count <= E.MOST);
    assert.doesNotMatch(read('js/fp/exhaust.js'), /Math\.random/);
  });

  it('restores the old puffs when switched off or failing', () => {
    const W = world(), v = tank(twin());
    const p = { age: 0, life: 2, lane: 0 }, other = { fuel: true };
    W.host.puffs.push(p);
    assert.ok(W.S.keep(p));
    assert.equal(p.lane, 1);
    run(W, [v], 1);
    W.host.out.push(other);
    E.off = true;
    assert.equal(p.lane, 0);
    assert.deepEqual(W.host.out, [other]);
    assert.equal(W.S.feed(v, 1, 1, 0.1, false, 0.03, false, 1), false);
    E.off = false;
    assert.equal(p.lane, 1);
    for (const k of ['update', 'feed']) {
      E.failed = false;
      run(W, [v], 1);
      assert.equal(p.lane, 1);
      const keep = W.S.sys[k];
      W.S.sys[k] = (...a) => { keep(...a); throw new Error('forced'); };
      run(W, [v], 1 / 30);
      assert.ok(E.failed);
      assert.equal(p.lane, 0);
      assert.ok(!W.host.out.some((c) => c.exhaust));
      W.S.sys[k] = keep;
    }
    E.failed = false;
    assert.equal(E.create({}), null);
    assert.ok(E.failed);
  });

  it('leaves the command view and flight alone and is prepared ahead', () => {
    const W = world(), v = tank(twin());
    W.host.on = false;
    run(W, [v], 1);
    assert.equal(W.host.out.length, 0);
    assert.equal(W.S.keep({ age: 0, life: 2, lane: 0 }), false);
    assert.match(read('js/fp/view.js'), /if \(!cmd && !st\.flight && fx\.engine\) fx\.engine\(/);
    assert.match(read('js/fp/effects.js'), /shown: \(\) => breachOn\(\)/);
    assert.match(read('js/fp/effects.js'), /engine && !lane && closeUp\(\)\) engine\.keep\(p\)/);
    assert.match(read('js/fp/tankahead.js'), /try \{ for \(const o of D\.FPExhaust\.prepare\(/);
    assert.match(read('index.html'), /js\/fp\/exhaust\.js/);
    const mesh = { material: { uniforms: { wisps: {} } }, geometry: { attributes: { iE: {} } } };
    assert.deepEqual(E.prepare({ children: [mesh, {}] }), [mesh]);
  });
});
