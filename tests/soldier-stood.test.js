'use strict';
// Men on their feet or knees have a shade fitted to their boots and legs, in the tank view's frame alone.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const load = (f) => require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
for (const f of ['soldiers', 'farfolk']) load(f);
const D = globalThis.Dune2;
let THREE, set, terrain, cam, scene, units, geo, mat;
D.FPSoldiers.die = (s) => D.FPSoldiers.fall.begin(s, THREE, set, terrain);
load('stood');
load('lain');
const L = D.FPLain, X = D.FPStood, F = D.FPFarFolk;

describe('shade under standing and kneeling men', () => {
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    const clip = (name, dir) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (dir * Math.PI) / 2);
      return new THREE.AnimationClip(name, 1.5, [
        new THREE.VectorKeyframeTrack('Hips.position', [0, 0.2, 1.1, 1.5], [0, 0.9, 0, 0, 0.88, 0, 0, 0.12, dir * 0.5, 0, 0.12, dir * 0.5]),
        new THREE.QuaternionKeyframeTrack('Hips.quaternion', [0, 0.2, 1.1, 1.5], [0, 0, 0, 1, 0, 0, 0, 1, ...q.toArray(), ...q.toArray()]),
      ]);
    };
    set = { fore: clip('fore', 1), back: clip('back', -1) };
    terrain = { heightAt: (x, z) => 0.12 * (x - 20) + 0.05 * Math.sin(z * 3) };
    scene = new THREE.Scene(); units = new Map();
    cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 500);
    cam.position.set(20, 3, 38); cam.lookAt(20, 0, 30); cam.updateMatrixWorld();
    geo = new THREE.PlaneGeometry(1.2, 1.45).rotateX(-Math.PI / 2);
    mat = new THREE.MeshBasicMaterial({ transparent: true });
    D.FPIdle = { hulls: {}, held: 0, release() {} };
  });
  afterEach(() => { L.off = X.off = false; L.failed = X.failed = false; F.end(); units.clear(); scene.clear(); frame(); });

  let id = 0;
  function man() {
    const root = new THREE.Group(), holder = new THREE.Group(), model = new THREE.Group();
    root.position.set(20, terrain.heightAt(20, 30), 30); root.rotation.y = 0.7;
    holder.position.set(0.8, 0, 0.5); model.rotation.y = Math.PI;
    scene.add(root); root.add(holder); holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, 0.9, 0), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, 0);
    bone('Head', bone('Neck', chest, 0, 0.26, 0), 0, 0.09, 0);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.2 * k, 0.21, 0), 0.08 * k, -0.25, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      bone(side + 'Foot', bone(side + 'LowerLeg', bone(side + 'UpperLeg', hips, 0.1 * k, -0.04, 0), 0.02 * k, -0.38, 0), 0.02 * k, -0.38, -0.05);
    }
    const shade = new THREE.Mesh(geo, mat);
    shade.name = 'soldierShade'; shade.position.set(0, 0.04, -0.06); shade.rotation.order = 'YXZ';
    holder.add(shade);
    const s = { holder, model, rifle, shade, mixer: new THREE.AnimationMixer(model), cur: 'carry', mps: 0 };
    D.FPSoldiers.plant([s], root, terrain, 10);
    root.updateMatrixWorld(true);
    units.set(++id, { obj: root, parts: { soldiers: [s] } });
    return { s, root };
  }
  function frame(each, dt = 1 / 60) {
    F.frame(THREE, cam, units, 1, dt);
    F.begin(cam);
    try { if (each) each(); } finally { F.end(); }
  }
  // The shade read back from the vertices: 0 to 1.
  function samples(s) {
    const g = s.shade.geometry, out = [], n = (X.N + 1) ** 2;
    const a = (i) => X._.oval(((g.attributes.uv.getX(i) - 0.5) * 64) / 31.5);
    for (let i = 0; i < n; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(g.attributes.position, i).applyMatrix4(s.shade.matrixWorld);
      out.push({ p, a: 1 - (1 - 0.65 * a(i)) * (1 - 0.65 * a(i + n)) });
    }
    return out;
  }
  const near = (S, x, z) => S.reduce((b, q) => (Math.hypot(q.p.x - x, q.p.z - z) < Math.hypot(b.p.x - x, b.p.z - z) ? q : b)).a;
  const total = (S) => S.reduce((t, q) => t + q.a, 0);
  const pose = (s) => { const o = []; s.holder.traverse((q) => { q.updateMatrix(); o.push(...q.matrix.elements); }); return o; };
  const bone = (s, n) => s.model.getObjectByName(n);
  const at = (s, n) => bone(s, n).getWorldPosition(new THREE.Vector3());
  const sole = (s, side) => bone(s, side + 'Foot').localToWorld(new THREE.Vector3(0, -0.1, 0.06));
  const isStood = (s) => X._.slots.some((q) => q.g === s.shade.geometry);
  const read = (s) => { let o; frame(() => { o = samples(s); }); return o; };
  function wide(s) {
    bone(s, 'LeftUpperLeg').position.z = 0.4; bone(s, 'RightUpperLeg').position.z = -0.4;
    for (const n of ['Left', 'Right']) {
      s.holder.updateMatrixWorld(true);
      const p = sole(s, n);
      bone(s, n + 'UpperLeg').position.y += terrain.heightAt(p.x, p.z) - p.y;
    }
    s.holder.updateMatrixWorld(true);
  }
  it('fits the shade to a wide stance and hands the oval back', () => {
    const { s } = man();
    wide(s);
    const was = pose(s), kids = s.holder.children.length;
    frame(() => {
      assert.ok(isStood(s));
      assert.equal(s.shade.material, mat, 'same material, so no new shader');
      assert.equal(s.holder.children.length, kids);
      assert.deepEqual(pose(s), was, 'no man moves');
      const S = samples(s), l = sole(s, 'Left'), r = sole(s, 'Right');
      assert.ok(near(S, l.x, l.z) > 0.75 && near(S, r.x, r.z) > 0.75, 'both boots are grounded');
      assert.ok(near(S, (l.x + r.x) / 2, (l.z + r.z) / 2) < 0.35, 'the sand between them is lighter');
      for (let i = 0; i <= X.N; i++) for (const k of [i, X.N * (X.N + 1) + i, i * (X.N + 1), i * (X.N + 1) + X.N]) assert.ok(S[k].a < 0.01, 'soft edge');
      const I = s.shade.geometry.index, a = S[I.getX(0)].p, b = S[I.getX(1)].p, c = S[I.getX(2)].p;
      assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).y > 0, 'faces up');
    });
    assert.equal(s.shade.geometry, geo);
    assert.equal(s.shade.visible, true);
    assert.equal(X.lent, 0);
  });

  it('fades steadily as a foot lifts', () => {
    const { s } = man();
    wide(s);
    let was = 2, first = 0;
    for (let i = 0; i <= 20; i++) {
      const p = sole(s, 'Left'), a = near(read(s), p.x, p.z);
      if (!i) first = a; else assert.ok(a <= was + 0.01 && was - a < 0.12, 'step ' + i + ' ' + was + ' ' + a);
      was = a;
      bone(s, 'LeftUpperLeg').position.y += 0.02;
      s.holder.updateMatrixWorld(true);
    }
    assert.ok(was < first * 0.5);
  });

  it('follows a kneeling knee and shin', () => {
    const { s } = man();
    bone(s, 'Hips').position.y = 0.52;
    const knee = bone(s, 'RightLowerLeg'), foot = bone(s, 'RightFoot');
    knee.rotation.x = Math.PI / 2; foot.rotation.x = -0.3;
    bone(s, 'LeftUpperLeg').rotation.x = -Math.PI / 2; bone(s, 'LeftLowerLeg').rotation.x = Math.PI / 2;
    s.holder.updateMatrixWorld(true);
    const k = at(s, 'RightLowerLeg');
    bone(s, 'RightUpperLeg').position.y += terrain.heightAt(k.x, k.z) + 0.09 - k.y;
    s.holder.updateMatrixWorld(true);
    const S = read(s), a = at(s, 'RightLowerLeg'), b = at(s, 'RightFoot');
    assert.ok(near(S, a.x, a.z) > 0.7, 'knee');
    assert.ok(near(S, (a.x + b.x) / 2, (a.z + b.z) / 2) > 0.6, 'shin');
  });

  it('stays above slopes and craters, also when a crater opens under a man at rest', () => {
    const { s, root } = man();
    const h = terrain.heightAt, c = at(s, 'Hips');
    const check = () => frame(() => {
      const S = samples(s), I = s.shade.geometry.index;
      for (const q of S) assert.ok(q.p.y - terrain.heightAt(q.p.x, q.p.z) > 0.015);
      for (let i = 0; i < I.count / 2; i += 3) {
        const p = S[I.getX(i)].p.clone().add(S[I.getX(i + 1)].p).add(S[I.getX(i + 2)].p).divideScalar(3);
        assert.ok(p.y - terrain.heightAt(p.x, p.z) > 0.005, 'no buried triangle');
      }
    });
    try {
      terrain.heightAt = (x, z) => 0.6 * (x - 20) - 0.3 * (z - 30);
      s.at.x = null; D.FPSoldiers.plant([s], root, terrain, 10); root.updateMatrixWorld(true);
      check();
      terrain.heightAt = (x, z) => { const r = Math.hypot(x - c.x - 0.3, z - c.z); return 0.6 * (x - 20) - 0.3 * (z - 30) - 0.5 * Math.exp(-r * r) + 0.2 * Math.exp(-((r - 1) ** 2) / 0.08); };
      for (let i = 0; i < 8; i++) frame();
      check();
    } finally { terrain.heightAt = h; }
  });

  it('does not refit a man at rest', () => {
    man();
    frame();
    const n = X.stats.fits;
    for (let i = 0; i < 10; i++) frame();
    assert.equal(X.stats.fits, n);
  });

  it('keeps the shade of lain.js for prone and fallen men and blends into it', () => {
    const { s } = man();
    wide(s);
    const area = () => { const S = read(s); const c = S[1].p.distanceTo(S[0].p) * S[X.N + 1].p.distanceTo(S[0].p); return total(S) * c; };
    let was = area();
    s.idle = { fight: { w: 1, gnd: { u: 0 } } };
    for (let i = 0; i <= 60; i++) {
      s.idle.fight.gnd.u = i / 60;
      const a = area();
      assert.ok(Math.abs(a - was) < 0.08, 'going prone ' + i + ' ' + was + ' ' + a);
      was = a;
    }
    const same = () => {
      const L0 = L._.men().get(s);
      frame(() => assert.equal(s.shade.geometry, L0.slot.g, 'lain.js draws him'));
    };
    same();
    for (let i = 60; i >= 0; i--) {
      s.idle.fight.gnd.u = i / 60;
      const a = area();
      assert.ok(Math.abs(a - was) < 0.08, 'getting up ' + i + ' ' + was + ' ' + a);
      was = a;
    }
    D.FPSoldiers.die(s);
    units.clear();
    for (let i = 0; i < 100; i++) {
      s.mixer.update(1 / 60);
      const a = area();
      if (!i) assert.ok(Math.abs(a - was) < 0.08, 'first frame of the fall');
      was = a;
    }
    same();
  });

  it('keeps the shade of a man waiting to fall', () => {
    const { s } = man();
    frame();
    units.clear();
    frame(() => assert.ok(isStood(s)));
  });

  it('returns to the oval with distance and bounds a crowd', () => {
    const { s } = man();
    const p = s.holder.getWorldPosition(new THREE.Vector3());
    try {
      cam.position.set(p.x, 3, p.z + X.FAR + 1); cam.lookAt(p.x, 0, p.z); cam.updateMatrixWorld();
      frame(() => assert.equal(s.shade.geometry, geo));
      cam.position.set(p.x, 3, p.z + (X.NEAR + X.FAR) / 2); cam.lookAt(p.x, 0, p.z); cam.updateMatrixWorld();
      frame(() => assert.ok(isStood(s)));
    } finally { cam.position.set(20, 3, 38); cam.lookAt(20, 0, 30); cam.updateMatrixWorld(); }
    const all = [s];
    for (let i = 0; i < X.MOST + 8; i++) {
      const m = man();
      m.root.position.z = 29 - i * 0.6; m.root.position.x = 20 + (i % 3);
      D.FPSoldiers.plant([m.s], m.root, terrain, 10); m.root.updateMatrixWorld(true);
      all.push(m.s);
    }
    for (let i = 0; i < 30; i++) { frame(); assert.ok(X.stats.men <= X.MOST); }
    frame(() => { assert.ok(isStood(all[0])); assert.equal(all[all.length - 1].shade.geometry, geo); });
  });

  it('prefers the men in the middle of the gun sight in a crowd', () => {
    const all = [];
    for (let i = 0; i < X.MOST + 8; i++) {
      const m = man();
      m.root.position.z = 29 - i * 0.3; m.root.position.x = 19.05 + (i % 2 ? 1 : -1) * (3 + (i * 0.3) * 0.3);
      D.FPSoldiers.plant([m.s], m.root, terrain, 10); m.root.updateMatrixWorld(true);
      all.push(m.s);
    }
    const t = man();
    t.root.position.z = 10; t.root.position.x = 20 - 0.95;
    D.FPSoldiers.plant([t.s], t.root, terrain, 10); t.root.updateMatrixWorld(true);
    const p = t.s.holder.getWorldPosition(new THREE.Vector3());
    try {
      cam.fov = 30; cam.updateProjectionMatrix(); cam.lookAt(p.x, p.y, p.z); cam.updateMatrixWorld();
      X.off = true; frame(); X.off = false;
      F.frame(THREE, cam, units, 3, 1 / 60); F.begin(cam);
      assert.ok(isStood(t.s));
      assert.ok(X.stats.men <= X.MOST);
      F.end();
    } finally { cam.fov = 70; cam.updateProjectionMatrix(); cam.lookAt(20, 0, 30); cam.updateMatrixWorld(); }
  });

  it('bounds the refits of a running crowd and keeps every man fitted', () => {
    const all = [];
    for (let i = 0; i < 20; i++) {
      const m = man();
      m.root.position.z = 29 - i * 0.7; m.root.position.x = 18 + (i % 4);
      m.s.mps = 5;
      D.FPSoldiers.plant([m.s], m.root, terrain, 10); m.root.updateMatrixWorld(true);
      all.push(m);
    }
    frame();
    const last = new Map(all.map((m) => [m, X._.men().get(m.s).fitted]));
    let sum = 0;
    for (let i = 0; i < 30; i++) {
      for (const m of all) { m.root.position.x += 0.05; D.FPSoldiers.plant([m.s], m.root, terrain, 10); m.root.updateMatrixWorld(true); }
      const n = X.stats.fits;
      frame(() => { for (const m of all) assert.ok(isStood(m.s)); });
      sum += X.stats.fits - n;
      for (const m of all) {
        const f = X._.men().get(m.s).fitted;
        if (f !== last.get(m)) last.set(m, f);
        assert.ok(X.stats.frames - f < 9, 'no runner is left behind');
      }
    }
    assert.ok(sum / 30 < 8, 'refits ' + sum / 30);
  });

  it('draws the shade out along a grazing view', () => {
    const { s } = man();
    wide(s);
    const p = s.holder.getWorldPosition(new THREE.Vector3());
    const depth = (h) => {
      cam.position.set(p.x, h, p.z + 20); cam.lookAt(p.x, p.y, p.z); cam.updateMatrixWorld(true);
      frame(); frame();
      const S = read(s), l = sole(s, 'Left'), r = sole(s, 'Right');
      return near(S, (l.z > r.z ? l : r).x, Math.max(l.z, r.z) + 0.3);
    };
    try { assert.ok(depth(p.y + 1.5) > depth(p.y + 8) + 0.05); } finally { cam.position.set(20, 3, 38); cam.lookAt(20, 0, 30); cam.updateMatrixWorld(true); }
  });

  it('stays out of frames the tank view did not ask for', () => {
    const { s } = man();
    F.begin(cam);
    assert.equal(s.shade.geometry, geo);
    F.end();
  });

  it('has an off switch and falls back to the oval on an error', () => {
    const { s } = man();
    X.off = true;
    frame(() => assert.equal(s.shade.geometry, geo));
    X.off = false;
    frame(() => assert.ok(isStood(s)));
    const h = terrain.heightAt;
    terrain.heightAt = () => { throw new Error('forced'); };
    try { bone(s, 'LeftFoot').position.x += 0.1; frame(); frame(() => assert.equal(s.shade.geometry, geo)); } finally { terrain.heightAt = h; }
    assert.equal(X.failed, true);
    assert.equal(L.failed, false, 'lain.js goes on');
    frame(() => assert.equal(s.shade.geometry, geo));
    X.failed = false;
    frame(() => assert.ok(isStood(s)));
    const odd = man();
    odd.s.shade.geometry = new THREE.BufferGeometry();
    frame(() => assert.ok(!isStood(odd.s)));
  });

  it('prepares ahead without drawing on Math.random', () => {
    const { s } = man();
    const r = Math.random;
    let n = 0;
    Math.random = () => { n++; return r(); };
    try { assert.equal(X.prepare(THREE), true); frame(); } finally { Math.random = r; }
    assert.equal(n, 0);
    assert.equal(X.stats.prepared, X.MOST);
    assert.equal(s.shade.geometry, geo);
  });

  it('loads right before lain.js, is prepared in tankahead.js and stays out of the other views', () => {
    const rd = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(rd('index.html'), /stood\.js"><\/script>\s*<script src="js\/fp\/lain\.js"><\/script>\s*<script src="js\/fp\/kitbag\.js">/);
    assert.match(rd('js/fp/tankahead.js'), /FPStood\.prepare\(THREE\)/);
    assert.doesNotMatch(rd('js/fp/stood.js'), /Material\(|FPKitBag|FPHeadgear/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) if (/^(air|cmd|fly|command)/.test(f)) assert.doesNotMatch(rd('js/fp/' + f), /FPStood/);
    for (const f of ['tests/setup.js', 'server/game-loader.js']) if (fs.existsSync(path.join(__dirname, '..', f))) assert.ok(!rd(f).includes('stood.js'));
  });
});
