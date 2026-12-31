'use strict';
// Soldiers in the tank view keep their mates and their ways at any range; the sight changes only how they are drawn.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'drive', 'soldiers', 'fall', 'idle', 'farfolk']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers seen from afar', () => {
  let THREE, made = 0;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
  });
  afterEach(() => { D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPFarFolk.off = false; });

  function man(x, z) {
    const holder = new THREE.Group(), model = new THREE.Group();
    holder.position.set(x, 0, z); model.rotation.y = Math.PI; holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, 0.88, 0.04), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, -0.01);
    const head = bone('Head', bone('Neck', chest, 0, 0.26, -0.01), 0, 0.09, 0.02);
    const helm = new THREE.Object3D(); helm.name = 'helmet'; head.add(helm);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.205 * k, 0.205, -0.03), 0.08 * k, -0.245, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      const leg = bone(side + 'UpperLeg', hips, 0.095 * k, -0.04, 0), shin = bone(side + 'LowerLeg', leg, 0.025 * k, -0.4, -0.01);
      bone(side + 'Foot', shin, 0.015 * k, -0.38, -0.05);
      leg.rotation.x = -0.25; shin.rotation.x = 0.5;
    }
    const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
    return { holder, model, rifle, shade: new THREE.Object3D(), cur: 'stand', still: 0, actions: { 'rifle-run': act(), 'rifle-walk': act(), stand: act(), aim: act() } };
  }

  function squad(order = { type: 'attack', targetId: 9 }, hulls = [], dist = 100) {
    const X = 100 + (made++) * 40, Z = 100;
    const crowd = D.FPDrive.crowd();
    crowd.update(hulls.map(([dx, dz]) => Object.assign(D.FPDrive.body('combatTank'), { x: X + dx, z: Z + dz, heading: 0, speed: 0 })));
    D.FPIdle.hulls = crowd;
    const root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    root.position.set(X, 0, Z);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const u = { id: 1, x: X / 10, y: Z / 10, hp: 400, owner: 'player', order, weapon: { cooldownLeft: 0 } }, game = { units: [u], speedMult: 1, fx: [] };
    const S = { X, Z, root, ss, u, game, mz, crowd, dist, ter: { heightAt: () => 0 } };
    S.step = (aiming = true, speed = 0) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      root.position.z -= speed * DT; u.y = root.position.z / 10;
      D.FPIdle.update(ss, DT, speed, aiming, u, game, root, S.ter, S.dist);
    };
    S.run = (secs, aiming = true, speed = 0, each) => { for (let t = 0; t < secs; t += DT) { S.step(aiming, speed); if (each) each(); } return S; };
    S.fire = () => { u.weapon.cooldownLeft = 2.4; };
    S.shell = (dx = 0.5) => game.fx.push({ type: 'explode', impact: true, wk: 'shell', x: u.x + dx, y: u.y });
    D.FPFarFolk.whole(ss, dist);
    S.step(false);
    return S;
  }
  const world = (o) => o.getWorldPosition(new THREE.Vector3());
  const at = (s, n) => world(s.model.getObjectByName(n));
  const joint = (s, n) => s.model.worldToLocal(at(s, n));
  const barrel = (s) => new THREE.Vector3(0, 0, 1).applyQuaternion(s.model.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(s.rifle.getWorldQuaternion(new THREE.Quaternion())));
  const onRifle = (s, n) => s.rifle.worldToLocal(at(s, n));
  const tip = (s) => s.rifle.localToWorld(new THREE.Vector3(0, 0.07, 0.8));
  const JOINTS = ['Head', 'Chest', 'Hips', 'LeftHand', 'RightHand', 'LeftLowerArm', 'RightLowerArm', 'LeftFoot', 'RightFoot', 'LeftLowerLeg', 'RightLowerLeg'];
  const prone = (s) => joint(s, 'Hips').y < 0.25 && joint(s, 'Head').z - joint(s, 'LeftFoot').z > 0.9;
  function watch(s) {
    let last = JOINTS.map((n) => joint(s, n));
    const W = { jump: 0, low: 9, gun: 9, see: () => {
      const now = JOINTS.map((n) => joint(s, n));
      now.forEach((p, i) => { W.jump = Math.max(W.jump, p.distanceTo(last[i])); W.low = Math.min(W.low, p.y); });
      W.gun = Math.min(W.gun, tip(s).y, s.rifle.localToWorld(new THREE.Vector3(0, 0, -0.3)).y);
      last = now;
    } };
    return W;
  }
  const lie = (S, s = S.ss[0]) => { D.FPIdle.drill(S.ss[1], 'stand'); D.FPIdle.drill(s, 'stand'); S.run(1); D.FPIdle.drill(s, 'prone'); return S; };

  const F = () => D.FPFarFolk;
  const stance = (s) => !!(s.idle && s.idle.fight && s.idle.fight.w > 0.9 && s.idle.fight.k > 0.9);

  // A field of squads ahead of a camera at the origin looking down -z.
  function field(spots) {
    const cam = new THREE.PerspectiveCamera(70, 1.6, 0.1, 1000);
    const units = new Map();
    const list = spots.map(([x, z], i) => {
      const obj = new THREE.Group(); obj.position.set(x, 0, z);
      const ss = [man(-0.7, -0.4), man(0.8, 0.6)];
      for (const s of ss) obj.add(s.holder);
      const v = { obj, parts: { soldiers: ss }, animAcc: 0, n: 0 };
      units.set(i, v); return v;
    });
    const W = { cam, units, list, zoom: 1 };
    W.frame = () => {
      cam.fov = (Math.atan(Math.tan((70 * Math.PI) / 360) / W.zoom) * 360) / Math.PI; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      F().frame(THREE, cam, units, W.zoom, DT);
      for (const v of list) {
        const d = v.obj.position.length(), ss = v.parts.soldiers;
        ss[1].holder.visible = F().whole(ss, d) || d < 60;
        v.animAcc += DT;
        if (F().due(v, d)) { v.n++; v.animAcc = 0; }
      }
    };
    W.run = (n) => { for (const v of list) v.n = 0; for (let i = 0; i < n; i++) W.frame(); return list.map((v) => v.n); };
    return W;
  }
  const row = (n, r0, r1, wide) => Array.from({ length: n }, (_, i) => { const r = r0 + ((r1 - r0) * i) / Math.max(1, n - 1), a = (((i * 0.618) % 1) - 0.5) * wide; return [Math.sin(a) * r, -Math.cos(a) * r]; });

  it('shows both men of a squad at every range, with or without the sight', () => {
    const W = field(row(8, 45, 145, 0.3));
    W.run(5);
    for (const v of W.list) assert.ok(v.parts.soldiers[1].holder.visible);
    W.zoom = 3; W.run(5);
    for (const v of W.list) assert.ok(v.parts.soldiers[1].holder.visible);
  });

  it('budgets second men in a great crowd, nearest first and regardless of zoom', () => {
    const W = field(row(80, 62, 148, 0.4));
    W.run(10);
    const shown = () => W.list.map((v) => v.parts.soldiers[1].holder.visible);
    const a = shown(), n = a.filter(Boolean).length;
    assert.ok(n <= F().MATES + 4 && n >= F().MATES - 2, 'mates ' + n);
    assert.ok(a[0] && !a[79], 'nearest first');
    W.zoom = 3; W.run(10);
    assert.deepEqual(shown(), a);
    W.list[79].obj.position.set(0, 0, -50); W.run(2);
    assert.ok(shown()[79], 'close by every man is drawn');
  });

  it('moves squads in the sight every frame, within a budget', () => {
    const W = field(row(4, 70, 130, 0.2));
    W.run(60);
    for (const n of W.run(60)) assert.ok(n >= 8 && n <= 14, 'sparse from the driving camera: ' + n);
    W.zoom = 3; W.run(2);
    for (const n of W.run(60)) assert.equal(n, 60);
    const C = field(row(50, 60, 140, 0.4));
    C.zoom = 3; C.run(120);
    const N = C.run(60);
    assert.ok(N.filter((n) => n === 60).length <= F().SMOOTH, 'budget holds');
    assert.ok(N.reduce((a, b) => a + b, 0) / 60 < F().SMOOTH + F().BUDGET + 10, 'poses per frame');
    assert.ok(Math.min(...N) >= 4, 'nobody freezes: ' + Math.min(...N));
  });

  it('keeps fighting stances and the flash on the barrel far off', () => {
    for (const d of [58, 90, 140]) {
      const S = squad(undefined, [], d).run(4);
      for (const s of S.ss) assert.ok(stance(s), 'in stance at ' + d);
      assert.ok(world(S.mz).distanceTo(tip(S.ss[0])) < 0.03, 'flash on the barrel at ' + d);
    }
  });

  it('lets some men fight lying down far off and keeps them there on the way in', () => {
    let n = 0, S0 = null;
    for (let i = 0; i < 12; i++) { const S = squad(undefined, [], 110).run(5); const k = S.ss.filter(prone).length; n += k; if (k && !S0) S0 = S; }
    assert.ok(n >= 3 && n <= 18, 'men prone of 24: ' + n);
    const s = S0.ss.find(prone), W = watch(s);
    s.idle.fight.stay = 99;
    for (let d = 110; d > 20; d -= 12 * DT) { S0.dist = d; S0.step(); W.see(); }
    assert.ok(prone(s), 'still down');
    assert.ok(W.jump < 0.08, 'no jump: ' + W.jump);
  });

  it('runs low under fire far off', () => {
    const S = squad({ type: 'move' }, [], 100), s = S.ss[0];
    S.run(1, false, 7);
    const calm = joint(s, 'Head');
    S.game.units.push({ id: 2, x: S.u.x + 3, y: S.u.y, hp: 10, owner: 'enemy', weapon: { cooldownLeft: 1 } });
    S.run(1.5, false, 7);
    assert.ok(calm.y - joint(s, 'Head').y > 0.12, 'lower: ' + (calm.y - joint(s, 'Head').y));
  });

  it('turns men on their own spot between sparse poses', () => {
    const S = squad(undefined, [], 100);
    for (const s of S.ss) D.FPIdle.drill(s, 'stand');
    S.run(2);
    const at0 = S.ss.map((s) => world(s.holder));
    let acc = 0, last = S.ss[0].holder.rotation.y, worst = 0;
    for (let i = 0; i < 150; i++) {
      S.root.rotation.y = Math.min(2.2, (i + 1) * (8 / 60));
      D.FPIdle.steady(S.ss, S.root, DT);
      acc += DT;
      if (acc > 0.1) { D.FPIdle.update(S.ss, acc, 0, true, S.u, S.game, S.root, S.ter, 100); acc = 0; } else D.FPIdle.carryOn(S.ss, S.root, DT);
      const y = S.root.rotation.y + S.ss[0].holder.rotation.y;
      worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(y - last), Math.cos(y - last)))); last = y;
      S.ss.forEach((s, j) => assert.ok(world(s.holder).distanceTo(at0[j]) < 0.01, 'stays put'));
    }
    assert.ok(worst < 0.25, 'smooth turn: ' + worst);
    assert.ok(Math.abs(S.ss[0].holder.rotation.y) < 0.2, 'came round');
  });

  it('keeps clear of hulls far off', () => {
    const S = squad({ type: 'move' }, [[0, -12]], 100);
    let inside = 0;
    S.run(4, false, 7, () => { for (const s of S.ss) { const p = world(s.holder); if (Math.abs(p.x - S.X) < 3 && Math.abs(p.z - (S.Z - 12)) < 1.3) inside++; } });
    assert.equal(inside, 0);
  });

  it('draws small bodies with a lighter mesh over the same vertices', () => {
    const g = new THREE.BufferGeometry(), n = 14606;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(n * 4), 4));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(F().SOURCE), 1));
    const W = field([[0, -60], [0, -15]]);
    const B = W.list.map((v) => { const b = new THREE.Mesh(g); b.name = 'soldierBody'; b.boundingSphere = new THREE.Sphere(); v.parts.soldiers[0].model.add(b); return b; });
    W.run(3);
    assert.notEqual(B[0].geometry, g);
    assert.equal(B[1].geometry, g);
    assert.equal(B[0].geometry.attributes.position, g.attributes.position);
    const I = B[0].geometry.index.array;
    assert.ok(I.length % 3 === 0 && I.length < F().SOURCE / 4 && Math.max(...I) < n);
    W.zoom = 3; W.run(2);
    assert.equal(B[0].geometry, g, 'the sight brings the full mesh back');
    W.zoom = 1; W.run(2);
    F().off = true; F().whole(W.list[0].parts.soldiers, 60);
    assert.equal(B[0].geometry, g);
  });

  it('leaves squads out of the picture only while a frame is drawn', () => {
    const W = field([[0, -100], [0, 100], [0, -20]]);
    W.run(3);
    const calls = [];
    const pass = { overrideVisibility() { calls.push(W.list.map((v) => v.obj.visible)); }, restoreVisibility() {} };
    F().occlusion(pass);
    F().begin(W.cam);
    assert.deepEqual(W.list.map((v) => v.obj.visible), [true, false, true]);
    pass.overrideVisibility(); pass.restoreVisibility();
    assert.deepEqual(calls[0], [false, false, true]);
    F().end();
    assert.deepEqual(W.list.map((v) => v.obj.visible), [true, true, true]);
  });

  it('keeps what men do independent of the sight', () => {
    const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'js', 'fp', 'idle.js'), 'utf8');
    assert.doesNotMatch(src, /zoom|FPFarFolk\./i);
    // A squad that comes back into range after a long while takes up its stance at once.
    const S = squad(undefined, [], 120).run(3);
    D.FPIdle.renew(S.ss, S.root);
    S.step();
    for (const s of S.ss) assert.ok(stance(s));
  });

  it('is wired into the tank view alone', () => {
    const fs = require('node:fs'), src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    const uses = src.split('\n').filter((l) => /FPFarFolk\.(frame|whole)/.test(l));
    assert.equal(uses.length, 2);
    for (const l of uses) assert.match(l, /!cmd && !st\.flight/);
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /idle\.js"><\/script>\s*(<script src="js\/fp\/shock\.js"><\/script>\s*)?(<script src="js\/fp\/trigger\.js"><\/script>\s*)?(<script src="js\/fp\/about\.js"><\/script>\s*)?(<script src="js\/fp\/apart\.js"><\/script>\s*)?<script src="js\/fp\/farfolk\.js">/);
  });
});
