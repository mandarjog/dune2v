'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = process.env.AIREXHAUST_ROOT || path.join(__dirname, '..');
require(path.join(root, 'tests', 'setup.js'));
for (const f of ['armor', 'numbers', 'ww1', 'stacks', 'exhaust', 'airexhaust']) if (fs.existsSync(path.join(root, 'js', 'fp', f + '.js'))) require(path.join(root, 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, E = D.AirExhaust;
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
    for (const k of TYPES) models.push({ near: D.FPWW1.build(k, 'player', false).userData, far: D.FPWW1.buildFar(k, 'player').userData });
  }
  D.Seats = seats;
});
beforeEach(() => { if (E) { E.leave(); E.failed = false; E.error = ''; E.off = false; E.reseed(5); } });

function world(grade = 0) {
  assert.ok(E, 'air exhaust module');
  const host = { wind: { x: 1.5, z: 0.5 }, budget: () => 1, out: [], puffs: [], shown: () => host.on, on: true, sun: { x: 1 }, redraws: 0, redraw() { host.redraws++; } };
  const fx = { airEngine(b) { if (b === undefined) return host; fx.b = b; return true; }, b: null };
  const camera = new THREE.PerspectiveCamera(70, 1.6, 1, 500);
  E.enter({ fx, camera, terrain: { heightAt: (x) => x * grade } });
  const W = { host, fx, camera, S: fx.b, grade, cam: camera.position, aim: new THREE.Vector3() };
  camAt(W, 20, 40);
  return W;
}
function camAt(W, up, back) { W.up = up; W.back = back; W.cam.set(W.aim.x, W.aim.y + up, W.aim.z + back); W.camera.lookAt(W.aim); W.camera.updateMatrixWorld(true); }
function tank(m, x = 0, z = 0) {
  const obj = new THREE.Object3D();
  obj.userData = m.far; obj.position.set(x, 0, z); obj.scale.setScalar(1.3); obj.updateMatrixWorld(true);
  new THREE.Group().add(obj);
  return { obj, info: m.far, hull: 0, u: {}, s: 0, yaw: 0, shift: [0.5, 0, 0.3] };
}
function run(W, list, secs, each) {
  const dt = 1 / 30;
  for (let i = 0; i < Math.round(secs * 30); i++) {
    for (const v of list) {
      if (each) each(v, dt);
      const mps = v.s * 10;
      v.hull += v.yaw * dt;
      v.obj.position.x += Math.cos(v.hull) * mps * dt; v.obj.position.z += Math.sin(v.hull) * mps * dt;
      v.obj.position.y = v.obj.position.x * W.grade;
      v.obj.rotation.y = -v.hull - Math.PI / 2;
      v.obj.updateMatrixWorld(true);
      E.feed(v, mps, 1, v.s);
    }
    if (list.length === 1) { W.aim.copy(list[0].obj.position); camAt(W, W.up, W.back); }
    W.host.out.length = 0;
    W.S.update(dt, W.cam);
  }
}
const mass = (W) => W.host.out.reduce((s, c) => s + c.a * c.L * c.W, 0);
const twin = () => models.find((m) => m.near.pipes && m.near.pipes.length > 1);
const covers = (c, x, y, z) => {
  const dx = x - c.x, dy = y - c.y, dz = z - c.z, a = dx * c.ax + dy * c.ay + dz * c.az;
  return Math.abs(a) <= c.L + 0.05 && Math.hypot(dx - a * c.ax, dy - a * c.ay, dz - a * c.az) <= c.W + 0.3;
};
const mouth = (v, p) => new THREE.Vector3(...p.at).applyMatrix4(v.obj.matrixWorld).add(new THREE.Vector3(...v.shift));
const puff = (W, v) => { const p = { age: 0, life: 2, lane: 0 }; W.host.puffs.push(p); E.feed(v, 1, 1, 0.1); W.S.keep(p); return p; };

describe('exhaust seen from the ornithopter', () => {
  it('knows every pipe of the light models', () => {
    assert.ok(E, 'air exhaust module');
    assert.equal(models.length, 18);
    for (const m of models) {
      const l = E.pipesOf({ obj: { userData: m.far } });
      assert.equal(l.length, m.near.pipes.length, m.near.model);
      l.forEach((p, i) => {
        const q = m.near.pipes[i];
        for (let k = 0; k < 3; k++) assert.ok(Math.abs(p.at[k] - q.at[k]) < 0.01 && Math.abs(p.dir[k] - q.dir[k]) < 0.01, m.near.model);
      });
    }
  });

  it('stays joined to every pipe, moving or idling', () => {
    for (const m of models) {
      for (const s of [0, 0.9]) {
        const W = world(), v = tank(m);
        v.s = s;
        run(W, [v], 1.5);
        const K = W.S.tanks.get(v);
        for (let i = 0; i < 10; i++) {
          run(W, [v], 1 / 30);
          m.near.pipes.forEach((p, k) => {
            const at = mouth(v, p), P = K.pipes[k];
            assert.ok(W.host.out.some((c) => covers(c, at.x, at.y, at.z)), m.near.model + ' mouth');
            assert.ok(P.nodes.length > 5);
            const shown = W.host.out.filter((c) => c === P.root.c || P.nodes.some((q) => q.c === c));
            for (let j = Math.floor(P.nodes.length / 2); j < P.nodes.length - 1; j++) {
              const a = P.nodes[j], b = P.nodes[j + 1];
              assert.ok(shown.some((c) => covers(c, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)), m.near.model + ' stream');
            }
          });
        }
        assert.ok(W.host.out.filter((c) => c.L / c.W >= 1.3).length >= W.host.out.length * 0.7, 'stretched along the flow');
      }
    }
  });

  it('follows engine load and stays lighter than wreck soot', () => {
    const of = (setup, grade = 0) => {
      const W = world(grade), v = tank(twin()); camAt(W, 15, 25);
      setup(W, v);
      for (const c of W.host.out) assert.ok(c.g > 0.035 * 3 && c.a <= 1.5 && c.stack && c.fuel && c.aloft && !c.exhaust);
      return { load: W.S.tanks.get(v).load, mass: mass(W), dark: Math.min(...W.host.out.map((c) => c.g)) };
    };
    const idle = of((W, v) => run(W, [v], 2));
    const pull = of((W, v) => { run(W, [v], 1); run(W, [v], 1.1, (t) => { t.s = Math.min(0.5, t.s + 0.04); }); });
    const cruise = of((W, v) => { v.s = 0.5; run(W, [v], 3); });
    const turn = of((W, v) => { v.s = 0.5; v.yaw = 0.9; run(W, [v], 3); });
    const climb = of((W, v) => { v.s = 0.5; run(W, [v], 3); }, 0.12);
    assert.ok(idle.load < 0.05 && idle.mass > 0);
    assert.ok(cruise.load > idle.load && cruise.mass > idle.mass);
    for (const r of [pull, turn, climb]) {
      assert.ok(r.load > cruise.load + 0.2, JSON.stringify([r, cruise]));
      assert.ok(r.mass > cruise.mass * 1.2, JSON.stringify([r, cruise]));
      assert.ok(r.dark < cruise.dark);
    }
  });

  it('reads from high up and thins in front of another vehicle', () => {
    const W = world(), v = tank(twin());
    camAt(W, 80, 140);
    run(W, [v], 1.5);
    assert.ok(W.host.out.length > 5);
    for (const c of W.host.out) assert.ok(c.W >= E.T.floor * Math.sqrt(c.key) * 0.99);
    const of = (behind) => {
      const X = world(), a = tank(twin()), o = tank(twin(), 0, -8);
      run(X, behind ? [a, o] : [a], 1.5);
      let m = 0;
      for (const P of X.S.tanks.get(a).pipes) for (const c of [P.root.c, ...P.nodes.map((q) => q.c)]) if (X.host.out.includes(c)) m += c.a;
      return m;
    };
    const a = of(false), b = of(true);
    assert.ok(b < a * 0.95 && b > a * 0.15, a + ' ' + b);
  });

  it('is there on takeoff and changes without popping', () => {
    const W = world(), v = tank(twin());
    v.s = 0.6;
    run(W, [v], 1 / 30);
    assert.ok(W.host.out.length > 5, 'warmed up');
    run(W, [v], 1.5);
    let was = mass(W), worst = 0;
    const top = was;
    for (let i = 0; i < 60; i++) {
      run(W, [v], 1 / 30, (t) => { t.yaw = i < 30 ? 0.6 : 0; });
      const m = mass(W);
      worst = Math.max(worst, Math.abs(m - was));
      was = m;
    }
    assert.ok(worst < top * 0.25, String(worst / top));
    let cards = new Map(), step = 0;
    for (let i = 0; i < 60; i++) {
      v.obj.position.x += (v.s * 10) / 60;
      v.obj.updateMatrixWorld(true);
      E.feed(v, v.s * 10, 1, v.s);
      W.host.out.length = 0;
      W.S.update(1 / 60, W.cam);
      const now = new Map(), on = new Set(W.host.out);
      for (const P of W.S.tanks.get(v).pipes) for (const q of P.nodes) if (on.has(q.c)) now.set(P.ph + ':' + q.id, q.c.a);
      if (i) for (const [id, a] of now) step = Math.max(step, Math.abs(a - (cards.get(id) || 0)));
      cards = now;
    }
    assert.ok(step < 0.3, 'each parcel fades in over several frames ' + step);
    run(W, [], 1 / 30);
    assert.ok(E.on(), E.error);
    assert.ok(mass(W) > was * 0.7, 'one missed frame');
    v.obj.visible = false;
    const full = mass(W);
    run(W, [], 5 / 30);
    assert.ok(mass(W) > full * 0.5, 'a lost tank leaves its exhaust to fade');
    run(W, [], 2);
    assert.equal(W.host.out.length, 0);
    assert.equal(W.S.count, 0);
    assert.ok(E.on(), E.error);
  });

  it('keeps to its budget, yields to battle smoke and uses no Math.random', () => {
    const W = world(), list = [];
    for (let i = 0; i < 40; i++) { const v = tank(twin(), (i % 8) * 5 - 18, -Math.floor(i / 8) * 6); v.s = 0.5; list.push(v); }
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
    W.host.puffs.length = 2450;
    run(W, list, 2.5);
    assert.equal(W.S.count, 0);
    const fx = read('js/fp/effects.js'), at = fx.indexOf('airEngine.update(dt, cam)');
    for (const other of ['fires.update(dt, cam)', 'airPlume.update(dt, cam', 'airBase.update(dt, cam', 'airDust.update(dt, cam', 'airBurst.update(dt, cam', 'gunSmoke.update(dt, cam'])
      assert.ok(fx.includes(other) && fx.indexOf(other) < at, other + ' takes its room first');
    assert.ok(at < fx.indexOf('smoke.update(dt, cam)', at));
    assert.doesNotMatch(read('js/fp/airexhaust.js'), /Math\.random/);
  });

  it('restores the old puffs when switched off or failing', () => {
    const W = world(), v = tank(twin());
    const p = puff(W, v), other = { fuel: true };
    assert.equal(p.lane, 1);
    run(W, [v], 1);
    W.host.out.push(other);
    E.off = true;
    assert.equal(p.lane, 0);
    assert.deepEqual(W.host.out, [other]);
    assert.equal(E.feed(v, 1, 1, 0.1), false);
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
      assert.ok(!W.host.out.some((c) => c.airExhaust));
      W.S.sys[k] = keep;
    }
    E.failed = false;
    assert.equal(E.create({}), null);
    assert.ok(E.failed);
    assert.match(read('js/fp/airexhaust.js'), /get\('airexhaust'\) === '0'/);
  });

  it('clears on landing and leaves the other views alone', () => {
    const W = world(), v = tank(twin());
    const p = puff(W, v);
    run(W, [v], 1);
    E.leave();
    assert.equal(p.lane, 0);
    assert.equal(W.S.count + W.S.tanks.size + W.S.drawn, 0);
    assert.equal(W.host.out.length, 0);
    assert.equal(W.fx.b, null);
    assert.equal(E.sys(), null);
    assert.equal(E.feed(v, 1, 1, 0.1), false);
    const X = world();
    X.host.on = false;
    run(X, [v], 1);
    assert.equal(X.host.out.length, 0);
    assert.equal(puff(X, v).lane, 0);
    const view = read('js/fp/view.js'), fx = read('js/fp/effects.js');
    assert.match(view, /if \(cmd && cmd\.air && D\.AirExhaust\) D\.AirExhaust\.feed\(/);
    assert.equal(view.match(/AirExhaust\.feed/g).length, 1);
    assert.match(view, /Math\.random\(\) < dt \* \(cmd \? speed01 \* 1\.5 : 1\.5 \+ speed01 \* 6\)/);
    assert.match(fx, /shown: \(\) => airGunOn\(\)/);
    assert.match(fx, /flames\[i\]\.aloft && this\.gun && K\.air && !K\.on/);
    assert.match(fx, /if \(!on && airEngine\) \{ try \{ airEngine\.restore\(\);/);
    assert.match(read('js/fp/flyover.js'), /D\.AirExhaust\.leave\(\)/);
    assert.match(read('js/fp/flyover.js'), /D\.AirExhaust\.enter\(/);
    assert.match(read('index.html'), /js\/fp\/airexhaust\.js/);
  });

  it('is prepared ahead and adds no shader', () => {
    assert.ok(E, 'air exhaust module');
    assert.match(read('js/fp/airahead.js'), /try \{ return D\.AirExhaust\.prepare\(/);
    const mesh = { material: { uniforms: { wisps: {} }, fragmentShader: D.FPStacks.FRAG }, geometry: { attributes: { iE: {} } } };
    const frames = E.stats.frames;
    assert.deepEqual(E.prepare({ children: [{}, mesh] }), [mesh]);
    assert.equal(E.stats.frames, frames);
    assert.doesNotMatch(read('js/fp/airexhaust.js'), /ShaderMaterial|fragmentShader\s*=|new THREE/);
  });
});
