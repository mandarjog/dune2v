'use strict';
// Fallen men keep a shade fitted to their bodies, in the tank view's frame alone.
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
load('lain');
const L = D.FPLain, F = D.FPFarFolk;

describe('shade under fallen men', () => {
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
  afterEach(() => { L.off = false; L.failed = false; F.end(); units.clear(); scene.clear(); frame(); });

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
      bone(side + 'Foot', bone(side + 'LowerLeg', bone(side + 'UpperLeg', hips, 0.1 * k, -0.04, 0), 0.02 * k, -0.4, 0), 0.02 * k, -0.38, -0.05);
    }
    const shade = new THREE.Mesh(geo, mat);
    shade.name = 'soldierShade'; shade.position.set(0, 0.04, -0.06); shade.rotation.order = 'YXZ';
    holder.add(shade);
    const s = { holder, model, rifle, shade, mixer: new THREE.AnimationMixer(model), cur: 'carry', mps: 0 };
    D.FPSoldiers.plant([s], root, terrain, 10);
    root.updateMatrixWorld(true);
    return { s, root };
  }
  function down() {
    const m = man(), len = D.FPSoldiers.die(m.s);
    for (let t = 0; t < len; t += 1 / 60) m.s.mixer.update(1 / 60);
    for (let i = 0; i < 10; i++) frame(null, 0.1);
    return m;
  }
  function frame(each, dt = 1 / 60) {
    F.frame(THREE, cam, units, 1, dt);
    F.begin(cam);
    try { if (each) each(); } finally { F.end(); }
  }
  // The shade read back from the vertices: 0 to 1.
  function samples(s) {
    const g = s.shade.geometry, out = [], n = (L.N + 1) ** 2;
    for (let i = 0; i < n; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(g.attributes.position, i).applyMatrix4(s.shade.matrixWorld);
      out.push({ p, a: L._.oval(((g.attributes.uv.getX(i) - 0.5) * 64) / 31.5) });
    }
    return out;
  }
  const near = (S, x, z) => S.reduce((b, q) => (Math.hypot(q.p.x - x, q.p.z - z) < Math.hypot(b.p.x - x, b.p.z - z) ? q : b)).a;
  const total = (S) => S.reduce((t, q) => t + q.a, 0);
  const pose = (s) => { const o = []; s.holder.traverse((q) => { q.updateMatrix(); o.push(...q.matrix.elements); }); return o; };

  it('lays shade under every limb and the rifle, on the ground, and hands it back', () => {
    const { s } = down();
    assert.equal(s.shade.visible, false);
    const was = pose(s), kids = s.holder.children.length;
    frame(() => {
      assert.equal(s.shade.visible, true);
      assert.notEqual(s.shade.geometry, geo);
      assert.equal(s.shade.material, mat, 'same material, so no new shader');
      assert.equal(s.holder.children.length, kids);
      assert.deepEqual(pose(s), was, 'no man moves');
      const S = samples(s);
      for (const n of ['Hips', 'Chest', 'Head', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']) {
        const p = s.model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
        assert.ok(near(S, p.x, p.z) > 0.5, n + ' is grounded');
      }
      const r = s.rifle.localToWorld(new THREE.Vector3(0, 0.04, 0.3));
      assert.ok(near(S, r.x, r.z) > 0.4, 'the rifle is grounded');
      for (const q of S) assert.ok(Math.abs(q.p.y - terrain.heightAt(q.p.x, q.p.z) - 0.03) < 0.02);
      for (let i = 0; i <= L.N; i++) for (const k of [i, L.N * (L.N + 1) + i, i * (L.N + 1), i * (L.N + 1) + L.N]) assert.ok(S[k].a < 0.01, 'soft edge');
      const I = s.shade.geometry.index, a = S[I.getX(0)].p, b = S[I.getX(1)].p, c = S[I.getX(2)].p;
      assert.ok(b.clone().sub(a).cross(c.clone().sub(a)).y > 0, 'faces up');
    });
    assert.equal(s.shade.visible, false);
    assert.equal(s.shade.geometry, geo);
    assert.equal(L.lent, 0);
    assert.deepEqual(pose(s), was);
  });

  it('keeps the standing shade on the first frame of a fall and fades out as he sinks', () => {
    const { s, root } = man();
    D.FPSoldiers.die(s);
    const c = s.shade.getWorldPosition(new THREE.Vector3());
    frame(() => { assert.equal(s.shade.visible, true); assert.ok(near(samples(s), c.x, c.z) > 0.8); }, 0);
    for (let i = 0; i < 120; i++) { s.mixer.update(1 / 60); frame(); }
    let full = 0, half = 0;
    frame(() => { full = total(samples(s)); });
    root.position.y -= 0.25; root.updateMatrixWorld(true);
    frame(() => { half = total(samples(s)); });
    assert.ok(half < full * 0.7 && half > full * 0.3);
    root.position.y -= 0.35; root.updateMatrixWorld(true);
    frame(() => assert.equal(s.shade.visible, false));
  });

  it('fades out with distance and leaves no old oval behind', () => {
    const { s } = down();
    const x = s.holder.matrixWorld.elements[12], z = s.holder.matrixWorld.elements[14];
    const at = (d) => {
      cam.position.set(x, 3, z + d); cam.lookAt(x, 0, z); cam.updateMatrixWorld();
      let t = 0;
      frame(() => { if (s.shade.visible) t = total(samples(s)); });
      return t;
    };
    try {
      const full = at(40), half = at(61), last = at(69.5);
      assert.ok(half < full * 0.65 && half > full * 0.35, 'half way: ' + half / full);
      assert.ok(last < full * 0.03, 'nearly gone at the end: ' + last / full);
      assert.equal(at(71), 0);
      frame(() => {
        assert.equal(s.shade.visible, false);
        assert.notEqual(s.shade.geometry, geo, 'a dissolve has no oval to show');
        const uv = s.shade.geometry.attributes.uv;
        for (let i = 0; i < uv.count; i++) assert.equal(uv.getX(i), Math.fround(L._.LUT[0]));
      });
      assert.equal(s.shade.geometry, geo);
      assert.ok(at(40) > full * 0.95);
    } finally { cam.position.set(20, 3, 38); cam.lookAt(20, 0, 30); cam.updateMatrixWorld(); }
  });

  it('fades the farthest out in a crowd and never lends more than it prepared', () => {
    const all = [];
    for (let i = 0; i < L.MOST + 6; i++) {
      const { s, root } = man();
      root.position.z = 30 - i * 0.8; root.position.x = 20 + (i % 3);
      D.FPSoldiers.plant([s], root, terrain, 10);
      root.updateMatrixWorld(true);
      D.FPSoldiers.die(s);
      all.push(s);
    }
    for (let i = 0; i < 60; i++) { for (const s of all) s.mixer.update(1 / 60); frame(); }
    const read = () => { const o = []; frame(() => { for (const s of all) o.push(s.shade.visible ? total(samples(s)) : 0); }); return o; };
    let was = read();
    assert.ok(L.stats.men <= L.MOST);
    const full = was[0];
    assert.ok(full > 10);
    assert.equal(was[all.length - 1], 0);
    for (let k = 0; k < 40; k++) {
      if (k === 10) for (let i = 0; i < 3; i++) scene.remove(all[i].holder.parent);
      const now = read();
      assert.ok(L.stats.men <= L.MOST);
      for (let i = 3; i < all.length; i++) assert.ok(Math.abs(now[i] - was[i]) < full * 0.15, 'no pop');
      was = now;
    }
  });

  it('follows the sand when a shell digs a crater under a man at rest', () => {
    const { s } = down();
    const h = terrain.heightAt;
    terrain.heightAt = (x, z) => h(x, z) - 0.3;
    try {
      for (let i = 0; i < 10; i++) frame();
      frame(() => { for (const q of samples(s)) assert.ok(Math.abs(q.p.y - terrain.heightAt(q.p.x, q.p.z) - 0.03) < 0.02); });
    } finally { terrain.heightAt = h; }
  });

  it('does not refit a man at rest', () => {
    down();
    const n = L.stats.fits;
    for (let i = 0; i < 10; i++) frame();
    assert.equal(L.stats.fits, n);
  });

  it('fits a living man on his belly and leaves a standing man alone', () => {
    const { s, root } = man();
    units.set(1, { obj: root, parts: { soldiers: [s] } });
    frame(() => assert.equal(s.shade.geometry, geo));
    s.idle = { fight: { w: 1, gnd: { u: 1 } } };
    frame(() => assert.notEqual(s.shade.geometry, geo));
    assert.equal(s.shade.geometry, geo);
    assert.equal(s.shade.visible, true);
    units.clear();
    frame(() => assert.notEqual(s.shade.geometry, geo, 'kept while he waits to fall'));
    units.set(1, { obj: root, parts: { soldiers: [s] } });
    s.idle.fight.gnd.u = 0;
    frame(() => assert.equal(s.shade.geometry, geo));
  });

  it('stays out of frames the tank view did not ask for', () => {
    const { s } = down();
    F.begin(cam);
    assert.equal(s.shade.geometry, geo);
    F.end();
    assert.equal(s.shade.visible, false);
  });

  it('has an off switch and falls back to the old shade on an error', () => {
    const { s } = down();
    L.off = true;
    frame(() => { assert.equal(s.shade.visible, false); assert.equal(s.shade.geometry, geo); });
    L.off = false;
    const h = terrain.heightAt;
    terrain.heightAt = () => { throw new Error('forced'); };
    try { frame(() => { assert.equal(s.shade.visible, false); assert.equal(s.shade.geometry, geo); }); } finally { terrain.heightAt = h; }
    assert.equal(L.failed, true);
    frame(() => assert.equal(s.shade.geometry, geo));
    L.failed = false;
    frame(() => assert.equal(s.shade.visible, true));
  });

  it('prepares ahead without drawing on Math.random', () => {
    const { s } = down();
    const r = Math.random;
    let n = 0;
    Math.random = () => { n++; return r(); };
    try { assert.equal(L.prepare(THREE), true); frame(); } finally { Math.random = r; }
    assert.equal(n, 0);
    assert.equal(L.stats.prepared, L.MOST);
    assert.equal(s.shade.geometry, geo);
  });

  it('loads after rhythm.js, is prepared in tankahead.js and stays out of the other views', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(read('index.html'), /rhythm\.js"><\/script>\s*(<script src="js\/fp\/stood\.js"><\/script>\s*)?<script src="js\/fp\/lain\.js">/);
    assert.match(read('js/fp/tankahead.js'), /FPLain\.prepare\(THREE\)/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) if (/^(air|cmd|fly|command)/.test(f)) assert.doesNotMatch(read('js/fp/' + f), /FPLain/);
    for (const f of ['tests/setup.js', 'server/game-loader.js']) if (fs.existsSync(path.join(__dirname, '..', f))) assert.ok(!read(f).includes('lain.js'));
  });
});
