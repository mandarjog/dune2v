'use strict';
// Men of a squad turn where they stand, in every view that draws them.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['soldiers', 'idle', 'airmen', 'cmdunits']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
require(path.join(__dirname, '..', 'js', 'sprites.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const yawOf = (x, z) => Math.atan2(-x, -z);
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

describe('squads seen from the ornithopter and the command camera', () => {
  let drawn = [], full = false, nextId = 1;
  const U = () => D.CmdUnits;

  before(() => {
    // The least rig the crowd can be baked from.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.3, 0.5, 0, 0, 1.6, 0.2], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geo.setAttribute('region', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    geo.setIndex([0, 1, 2]);
    const clips = {};
    for (const n of ['carry', 'rifle-idle', 'rifle-run', 'rifle-fire', 'death-a', 'death-d']) clips[n] = new THREE.AnimationClip(n, 4, [new THREE.VectorKeyframeTrack('Hips.position', [0, 4], [0, 1, 0, 0, 1, 0])]);
    D.FPWW1 = { has: () => false, nationOf: () => 'usa' };
    D.FPNumbers = { batch: () => ({ end() {}, add() {} }), FAR: 50 };
    D.FPSoldiers.rig = () => {
      const model = new THREE.Group();
      for (const n of ['soldierBody', 'helmet', 'rifle', 'Hips']) {
        const o = new THREE.Object3D(); o.name = n; model.add(o);
        o.skeleton = { update() {} }; o.applyBoneTransform = () => {};
      }
      return { model, geo, clips, uniform: { cloth: '#665544', legs: [1, 1, 1], pack: '#554433', web: '#443322', helmet: '#444433', kind: 'brodie' } };
    };
    U().init(THREE, new THREE.Scene());
    const note = (m, how) => { const e = m.elements; drawn.push({ x: e[12], z: e[14], yaw: Math.atan2(-e[2], e[0]), how }); };
    D.AirMen = { wants: () => full, wantsTank: () => false, ground: (x, z, p) => p.y, add: (C, m, m4) => note(m4, 'full'), end() {} };
    const probe = U().unit('infantry', 'player').crowd.set;
    for (const n in probe) for (const b of probe[n]) b.add = (m) => note(m, n);
  });
  afterEach(() => { U().setAir(null); full = false; D.Loop = undefined; });

  const fly = () => U().setAir(new THREE.Vector3(0, 20, 20));
  function squad(type = 'infantry', id = nextId++) {
    const obj = U().unit(type, 'player');
    obj.rotation.order = 'YXZ';
    const u = { id, type, facing: -Math.PI / 2 };
    const v = { u, obj, info: obj.userData, parts: { muzzle: obj.getObjectByName('muzzle') } };
    const S = { v, u, C: obj.crowd, men: [], rel: 0, peak: 0 };
    S.draw = () => { drawn = []; U().draw(v, DT); return drawn; };
    S.frame = (vx = 0, vz = 0, aim = false, inset) => {
      obj.position.x += vx * DT; obj.position.z += vz * DT;
      if (vx || vz) u.facing = Math.atan2(vz, vx);
      // The root turns as view.js turns it.
      const to = D.FPFrame.yaw(u.facing);
      obj.rotation.y += Math.max(-8 * DT, Math.min(8 * DT, wrap(to - obj.rotation.y)));
      if (inset) U().asCommand(() => inset());
      U().animate(v, DT, Math.hypot(vx, vz), aim);
      const now = S.draw().map((m) => ({ x: m.x - obj.position.x, z: m.z - obj.position.z, yaw: m.yaw, how: m.how }));
      if (S.men.length) now.forEach((m, i) => { const d = Math.hypot(m.x - S.men[i].x, m.z - S.men[i].z); S.rel += d / now.length; S.peak = Math.max(S.peak, d / DT); });
      S.men = now;
      U().end(DT);
    };
    S.go = (secs, ...a) => { for (let t = 0; t < secs - 1e-9; t += DT) S.frame(...a); return S; };
    return S;
  }
  const faces = (S, yaw, tol = 0.35) => S.men.forEach((m) => assert.ok(Math.abs(wrap(m.yaw - yaw)) < tol, `faces ${m.yaw}, not ${yaw}`));

  for (const type of ['infantry', 'trooper']) for (const close of [false, true]) {
    it(`turns ${type} on the spot in flight (${close ? 'close-up' : 'distant'} figures)`, () => {
      fly(); full = close;
      const S = squad(type).go(0.5);
      assert.equal(S.men.length, type === 'trooper' ? 2 : 3);
      assert.equal(S.men[0].how === 'full', close);
      S.u.facing += 2.6;
      S.go(1.2, 0, 0, true);
      assert.ok(S.rel < 1e-6, 'men swept ' + S.rel);
      faces(S, D.FPFrame.yaw(S.u.facing));
      // The flash stays at the first man's rifle.
      const mz = S.v.parts.muzzle.getWorldPosition(new THREE.Vector3()), m = S.men[0];
      assert.ok(Math.hypot(mz.x - (m.x - Math.sin(m.yaw) * 1.35), mz.z - (m.z - Math.cos(m.yaw) * 1.35)) < 0.05);
    });
  }

  it('reverses and turns on the march in flight without wheeling about', () => {
    fly();
    const S = squad().go(1.5, 0, -7);
    assert.equal(S.C.anim, 'run');
    S.go(3, 0, 7);
    faces(S, yawOf(0, 1));
    assert.ok(S.rel < 1e-6, 'a reversal needs no change of places: ' + S.rel);
    S.go(3, 7, 0);
    faces(S, yawOf(1, 0));
    assert.ok(S.rel < 0.5 * S.C.s, 'only a short step aside: ' + S.rel);
    assert.ok(S.peak <= 7 * 0.16, 'eases across: ' + S.peak);
    for (const m of S.men) assert.ok(Math.hypot(m.x, m.z) < 1.15 * S.C.s);
  });

  it('runs in flight when the game is sped up', () => {
    fly();
    D.Loop = { game: { speedMult: 3 } };
    const S = squad();
    for (let i = 0; i < 60; i++) { S.v.obj.position.z -= 21 * DT; U().animate(S.v, DT, 7, false); U().end(DT); }
    assert.equal(S.C.anim, 'run');
  });

  it('keeps each man in place across detail levels, a glance away and death', () => {
    fly();
    const S = squad().go(0.3);
    S.u.facing += 2; S.go(1);
    const was = S.men;
    const same = (now) => now.forEach((m, i) => assert.ok(Math.hypot(m.x - was[i].x, m.z - was[i].z) < 1e-6));
    full = true; S.go(DT); same(S.men);
    for (let i = 0; i < 30; i++) U().end(DT);
    S.go(DT); same(S.men);
    U().wreck(S.v);
    same(S.draw());
  });

  it('keeps both squads steady while the tactical map draws between flight frames', () => {
    fly();
    const A = squad();
    const B = U().asCommand(() => squad('infantry', A.u.id));
    let n = 0;
    const inset = () => { if (n++ % 3) return; B.u.facing = A.u.facing; U().animate(B.v, 3 * DT, 0, false); U().end(3 * DT); };
    A.go(0.5, 0, 0, false, inset);
    A.u.facing += 2.5;
    A.go(1.5, 0, 0, false, inset);
    assert.ok(A.rel < 1e-6);
    const now = U().asCommand(() => B.draw());
    assert.ok(now.every((m) => Math.abs(wrap(m.yaw - D.FPFrame.yaw(A.u.facing))) < 0.35));
  });

  it('finds the men standing the same way after a change of view', () => {
    D.Loop = { game: { speedMult: 1 } };
    const A = squad('trooper').go(0.3);
    A.u.facing += 2; A.go(1);
    fly();
    const B = squad('trooper', A.u.id);
    B.u.facing = A.u.facing; B.v.obj.rotation.y = D.FPFrame.yaw(B.u.facing);
    B.go(DT);
    const k = B.C.s / A.C.s;
    B.men.forEach((m, i) => assert.ok(Math.hypot(m.x - A.men[i].x * k, m.z - A.men[i].z * k) < 1e-6));
  });

  it('does not snap men about when a sandworm takes hold', () => {
    const S = squad().go(0.3);
    S.u.facing += 2; S.go(1);
    S.v.held = {};
    S.go(0.5);
    S.v.held = null;
    S.go(0.5);
    assert.ok(S.rel < 1e-6, 'men jumped ' + S.rel);
  });

  for (const type of ['infantry', 'trooper']) {
    it(`keeps ${type} in their lanes on the march from the command camera`, () => {
      for (let deg = 45; deg <= 315; deg += 45) {
        const S = squad(type).go(1.2, 0, -7);
        const a = (deg * Math.PI) / 180, vx = Math.sin(a) * 7, vz = -Math.cos(a) * 7;
        S.go(5, vx, vz);
        assert.ok(S.rel < 0.45 * S.C.s, `${deg} degrees moved each man ${S.rel.toFixed(2)} m`);
        assert.ok(S.peak <= 7 * 0.16);
        // Nobody runs in another's tracks.
        const across = S.men.map((m) => (m.x * -vz + m.z * vx) / 7).sort((p, q) => p - q);
        for (let i = 1; i < across.length; i++) assert.ok(across[i] - across[i - 1] > 0.4 * S.C.s, `${deg}: single file`);
        for (const m of S.men) assert.ok(Math.hypot(m.x, m.z) < 1.15 * S.C.s);
      }
    });
  }
});

describe('squads seen from a tank at any distance', () => {
  before(() => {
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed) => { s.cur = speed > 0.2 ? 'run' : 'stand'; };
    D.FPSoldiers.plant = () => {};
  });
  function man(x, z) {
    const holder = new THREE.Group(), model = new THREE.Group();
    holder.position.set(x, 0, z); model.rotation.y = Math.PI; holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, 0.9, 0), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, 0);
    const head = bone('Head', bone('Neck', chest, 0, 0.26, 0), 0, 0.09, 0);
    const helm = new THREE.Object3D(); helm.name = 'helmet'; head.add(helm);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.2 * k, 0.21, 0), 0.08 * k, -0.25, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      bone(side + 'Foot', bone(side + 'LowerLeg', bone(side + 'UpperLeg', hips, 0.1 * k, -0.04, 0), 0.02 * k, -0.4, 0), 0.02 * k, -0.38, -0.05);
    }
    const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
    return { holder, model, rifle, shade: new THREE.Object3D(), cur: 'stand', actions: { run: act(), stand: act() } };
  }
  // Driven as view.js drives it: distant squads animate only every 0.08 s, and not at all past 110 m.
  function squad(dist) {
    const root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    root.position.set(50, 0, 50);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const u = { x: 5, y: 5, hp: 10, owner: 'player', order: { type: 'move' } }, game = { units: [u] };
    const at = (o) => o.getWorldPosition(new THREE.Vector3());
    const S = { root, ss, dist, to: 0, acc: 0, at, start: ss.map((s) => at(s.holder)) };
    S.go = (secs) => {
      for (let t = 0; t < secs; t += DT) {
        root.rotation.y += Math.max(-8 * DT, Math.min(8 * DT, wrap(S.to - root.rotation.y)));
        ss[1].holder.visible = S.dist < 60;
        if (D.FPIdle.steady) D.FPIdle.steady(ss, root, DT);
        if (S.dist < 110) {
          S.acc += DT;
          if (S.dist < 40 || S.acc > 0.08) { D.FPIdle.update(ss, S.acc, 0, false, u, game, root, { heightAt: () => 0 }, S.dist); S.acc = 0; }
        }
        ss.forEach((s, i) => assert.ok(at(s.holder).distanceTo(S.start[i]) < 1e-6, `man ${i} swept at ${S.dist} m`));
      }
      return S;
    };
    S.settled = () => { for (const s of ss) if (s.holder.visible) assert.ok(Math.abs(wrap(s.holder.rotation.y)) < 0.02, 'faces the new way'); };
    S.flash = () => { const p = at(ss[0].holder), c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y); assert.ok(at(mz).distanceTo(new THREE.Vector3(p.x + 0.2 * c - 0.6 * s, 1.4, p.z - 0.2 * s - 0.6 * c)) < 1e-6, 'flash at the first man'); };
    return S;
  }

  for (const dist of [20, 50, 90, 130]) {
    it(`turns each man where he stands at ${dist} m`, () => {
      const S = squad(dist).go(0.3);
      S.to = 2.5;
      S.go(1.5).settled();
      S.flash();
    });
  }

  for (const path of [[90, 50, 90, 130, 30], [30, 90, 50]]) {
    it(`moves no man as the distance changes ${path.join(' > ')} m`, () => {
      const S = squad(path[0]).go(0.3);
      path.forEach((d, i) => { S.dist = d; S.to = wrap(S.to + 1.9); S.go(i % 2 ? 0.15 : 1.2); });
      S.go(1.5).settled();
      S.flash();
    });
  }
});

describe('squads on the 2D map', () => {
  it('turns each man where he stands', () => {
    let got, flips;
    const ctx = () => {
      const st = {};
      return new Proxy(st, {
        get: (o, k) => (k in o ? o[k] : k === 'ellipse' ? (x, y) => { if (o.fillStyle === 'rgba(20,12,4,0.38)') got.push([x, y]); } : k === 'scale' ? (x) => flips.push(x) : () => ({ addColorStop() {} })),
        set: (o, k, v) => ((o[k] = v), true),
      });
    };
    globalThis.document = { createElement: () => ({ getContext: ctx }) };
    const draw = (type, facing) => { got = []; flips = []; D.Sprites.clearCache(); D.Sprites.drawUnit(ctx(), type, 0, 0, 40, 40, { facing }); return { got, flips }; };
    try {
      for (const [type, n] of [['infantry', 3], ['trooper', 2]]) {
        const r = draw(type, 0.2), l = draw(type, 3);
        assert.equal(r.got.length, n);
        assert.deepEqual(l.got, r.got);
        assert.ok(r.flips.every((f) => f === 1) && l.flips.every((f) => f === -1) && l.flips.length === n);
      }
    } finally { delete globalThis.document; }
  });
});
