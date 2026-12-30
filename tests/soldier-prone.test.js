'use strict';
// Soldiers in the tank view go to ground and run low under fire.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'drive', 'soldiers', 'fall', 'idle']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers going to ground', () => {
  let THREE, made = 0;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
  });
  afterEach(() => { D.FPIdle.hulls = null; D.FPDetour.use(null); });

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

  function squad(order = { type: 'attack', targetId: 9 }, hulls = []) {
    const X = 100 + (made++) * 40, Z = 100;
    const crowd = D.FPDrive.crowd();
    crowd.update(hulls.map(([dx, dz]) => Object.assign(D.FPDrive.body('combatTank'), { x: X + dx, z: Z + dz, heading: 0, speed: 0 })));
    D.FPIdle.hulls = crowd;
    const root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    root.position.set(X, 0, Z);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const u = { id: 1, x: X / 10, y: Z / 10, hp: 400, owner: 'player', order, weapon: { cooldownLeft: 0 } }, game = { units: [u], speedMult: 1, fx: [] };
    const S = { X, Z, root, ss, u, game, mz, crowd, dist: 10, ter: { heightAt: () => 0 } };
    S.step = (aiming = true, speed = 0) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      root.position.z -= speed * DT; u.y = root.position.z / 10;
      D.FPIdle.update(ss, DT, speed, aiming, u, game, root, S.ter, S.dist);
    };
    S.run = (secs, aiming = true, speed = 0, each) => { for (let t = 0; t < secs; t += DT) { S.step(aiming, speed); if (each) each(); } return S; };
    S.fire = () => { u.weapon.cooldownLeft = 2.4; };
    S.shell = (dx = 0.5) => game.fx.push({ type: 'explode', impact: true, wk: 'shell', x: u.x + dx, y: u.y });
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

  it('sends some men, not all, to fight lying down', () => {
    let n = 0, both = 0;
    const times = [];
    for (let i = 0; i < 16; i++) {
      const S = squad();
      let t = 0, first = 0;
      S.run(5, true, 0, () => { t += DT; if (!first && S.ss.some(prone)) first = t; });
      const k = S.ss.filter(prone).length;
      n += k; if (k === 2) both++;
      if (first) times.push(first);
    }
    assert.ok(n >= 5 && n <= 22, 'men prone of 32: ' + n);
    assert.ok(both <= 5, 'mates mostly differ: ' + both);
    assert.ok(Math.max(...times) - Math.min(...times) > 0.4, 'staggered: ' + times);
  });

  it('lies on the ground with elbows planted, head up and the flash on the barrel', () => {
    const S = lie(squad()).run(3), s = S.ss[0];
    assert.ok(prone(s), 'lies down');
    for (const n of ['LeftLowerArm', 'RightLowerArm']) assert.ok(joint(s, n).y > 0.03 && joint(s, n).y < 0.13, n + ' planted: ' + joint(s, n).y);
    for (const n of ['LeftLowerLeg', 'RightLowerLeg']) assert.ok(joint(s, n).y > 0.04 && joint(s, n).y < 0.15, n + ' on the ground');
    assert.ok(joint(s, 'Head').y > joint(s, 'Chest').y + 0.08, 'head up');
    assert.ok(barrel(s).z > 0.98, 'aims ahead');
    assert.ok(world(S.mz).distanceTo(tip(s)) < 0.02, 'flash on the barrel');
    const l = onRifle(s, 'LeftHand');
    assert.ok(Math.hypot(l.x, l.y) < 0.06 && l.z > 0.1, 'left hand on the fore-end');
    assert.ok(onRifle(s, 'RightHand').length() < 0.02);
    // Still inside the sphere the player's aim tests.
    const c = S.root.position.clone(); c.y += 0.95;
    assert.ok(at(s, 'Chest').distanceTo(c) < 1.3 && at(s, 'Hips').distanceTo(c) < 1.3, 'can be hit');
  });

  it('goes down by knee, hand and chest and comes back up smoothly', () => {
    const S = lie(squad()), s = S.ss[0], W = watch(s);
    let t = 0; const when = {};
    S.run(2.5, true, 0, () => {
      t += DT; W.see();
      if (!when.knee && joint(s, 'RightLowerLeg').y < 0.16) when.knee = t;
      if (!when.hand && joint(s, 'LeftHand').y < 0.16) when.hand = t;
      if (!when.chest && joint(s, 'Chest').y < 0.26) when.chest = t;
    });
    assert.ok(when.knee < when.hand && when.hand < when.chest, JSON.stringify(when));
    assert.ok(W.jump < 0.14, 'going down: ' + W.jump);
    assert.ok(W.low > 0.02 && W.gun > 0.04, 'clear of the ground: ' + W.low + ' ' + W.gun);
    D.FPIdle.drill(s, 'stand');
    const U = watch(s);
    S.run(2.5, true, 0, U.see);
    assert.ok(joint(s, 'Hips').y > 0.8, 'up again');
    assert.ok(U.jump < 0.14, 'getting up: ' + U.jump);
  });

  it('works the bolt and reloads lying down and is back on aim for the next shot', () => {
    const S = lie(squad()).run(3), s = S.ss[0], seen = new Set();
    for (let n = 0; n < 10; n++) {
      S.fire(); S.step();
      assert.ok(barrel(s).z > 0.97, 'on aim: ' + barrel(s).z);
      assert.ok(onRifle(s, 'RightHand').length() < 0.03);
      S.run(0.4);
      const W = watch(s);
      S.run(1.95, true, 0, () => { W.see(); if (s.idle.fight.act) seen.add(s.idle.fight.act); });
      assert.ok(W.jump < 0.12 && W.low > 0.02 && W.gun > 0.04, JSON.stringify(W));
    }
    assert.ok(seen.has('bolt') && seen.has('reload'), [...seen].join());
  });

  it('follows the slope of the ground', () => {
    const S = squad(), s = S.ss[0];
    S.ter = { heightAt: (x, z) => 0.12 * (x - S.X) - 0.15 * (z - S.Z) };
    lie(S).run(3);
    assert.ok(prone(s));
    for (const n of ['Hips', 'LeftLowerLeg', 'RightLowerLeg', 'LeftLowerArm']) {
      const p = at(s, n), h = p.y - S.ter.heightAt(p.x, p.z);
      assert.ok(h > 0.02 && h < 0.24, n + ' ' + h);
    }
  });

  it('throws men down at a nearby burst and lets them up again', () => {
    let down = 0, up = 0;
    for (let i = 0; i < 6; i++) {
      const S = squad({ type: 'move' }).run(1, false);
      S.shell();
      const was = [false, false];
      S.run(2, false, 0, () => S.ss.forEach((s, j) => (was[j] = was[j] || prone(s))));
      S.run(9, false);
      S.ss.forEach((s, j) => { if (was[j]) { down++; if (joint(s, 'Hips').y > 0.8) up++; } });
    }
    assert.ok(down >= 4, 'men thrown down of 12: ' + down);
    assert.equal(up, down);
  });

  it('does not lie in a hull or a stone', () => {
    let free = 0, cramped = 0;
    for (let i = 0; i < 8; i++) {
      const S = squad();
      S.shell(0.4); S.run(5);
      free += S.ss.filter(prone).length;
    }
    for (let i = 0; i < 8; i++) {
      // Between two parked tanks.
      const S = squad(undefined, [[0, 3.6], [0, -3.6]]);
      S.shell(0.4);
      S.run(5, true, 0, () => { for (const s of S.ss) if (prone(s)) for (const n of JOINTS) assert.ok(Math.abs(at(s, n).z - S.Z) < 3.6 - 1.9 || Math.abs(at(s, n).x - S.X) > 3.8, n + ' in the hull'); });
      cramped += S.ss.filter(prone).length;
    }
    assert.ok(free >= 4 && cramped <= free / 2, free + ' in the open, ' + cramped + ' beside a hull');
    for (let i = 0; i < 6; i++) {
      const S = squad();
      const F = {}, stones = [{ x: S.X - 0.6, z: S.Z + 0.75, a: 0.4 }, { x: S.X + 0.9, z: S.Z + 1.75, a: 0.4 }];
      for (const k of ['ground', 'air', 'command']) F[k] = D.FPDetour.field(k, stones);
      D.FPDetour.use(F);
      S.shell(0.4); S.run(5);
      for (const s of S.ss) if (prone(s)) for (const n of JOINTS) for (const o of stones) assert.ok(Math.hypot(at(s, n).x - o.x, at(s, n).z - o.z) > 0.4, n + ' in a stone');
      D.FPDetour.use(null);
    }
  });

  it('gets up to move off without being left far behind', () => {
    const S = lie(squad()).run(3), s = S.ss[0];
    assert.ok(prone(s));
    S.u.order = { type: 'move' };
    let lag = 0;
    S.run(1.5, false, 7, () => (lag = Math.max(lag, Math.hypot(s.idle.x - s.idle.homeX, s.idle.z - s.idle.homeZ))));
    assert.ok(lag < 1.5, 'lag ' + lag);
    assert.ok(joint(s, 'Hips').y > 0.65);
    assert.equal(s.idle.fight.w, 0);
  });

  it('comes up to turn round rather than spin on his belly', () => {
    const S = lie(squad()).run(3), s = S.ss[0];
    let yaw = s.holder.rotation.y + S.root.rotation.y, spun = 0;
    for (let i = 0; i < 400; i++) {
      S.root.rotation.y = Math.min(2, (i + 1) * (8 / 60));
      S.step();
      const now = s.holder.rotation.y + S.root.rotation.y;
      if (joint(s, 'Hips').y < 0.4) spun += Math.abs(Math.atan2(Math.sin(now - yaw), Math.cos(now - yaw)));
      yaw = now;
    }
    assert.ok(spun < 0.1, 'spun ' + spun);
    assert.ok(prone(s) && Math.abs(s.holder.rotation.y) < 0.05, 'down again facing the new way');
  });

  it('is on his feet again before the distance where stances fade', () => {
    let S = null;
    for (let i = 0; i < 12 && !S; i++) { const T = squad().run(5); if (T.ss.some(prone)) S = T; }
    assert.ok(S);
    for (let d = 40; d < 56; d += 8 * DT) { S.dist = d; S.step(); }
    for (const s of S.ss) assert.ok(joint(s, 'Hips').y > 0.4);
  });

  it('dies where he lies, from the pose on screen', () => {
    const S = lie(squad()).run(3), s = S.ss[0];
    assert.ok(prone(s));
    s.mixer = new THREE.AnimationMixer(s.model);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const clip = new THREE.AnimationClip('fore', 1.5, [new THREE.QuaternionKeyframeTrack('Hips.quaternion', [0, 1.5], [0, 0, 0, 1, ...q.toArray()])]);
    s.blow = { kind: 'shot', power: 0.25, dx: 0, dz: 1, x: S.X, z: S.Z };
    const pts = () => [...JOINTS.map((n) => at(s, n)), world(s.rifle)];
    const was = pts();
    const len = D.FPSoldiers.fall.begin(s, THREE, { fore: clip }, S.ter, true);
    pts().forEach((p, i) => assert.ok(p.distanceTo(was[i]) < 1e-3));
    let last = was, jump = 0;
    for (let t = 0; t < len; t += DT) {
      s.mixer.update(DT);
      const now = pts();
      JOINTS.forEach((n, i) => { jump = Math.max(jump, now[i].distanceTo(last[i])); assert.ok(now[i].y < 0.55, n + ' stays down'); });
      last = now;
    }
    assert.ok(jump < 0.12, 'smooth: ' + jump);
    assert.ok(at(s, 'Head').y < was[0].y, 'head drops');
  });

  it('runs low under fire with his feet where the stride put them', () => {
    const S = squad({ type: 'move' }), s = S.ss[0];
    S.run(1, false, 7);
    const calm = joint(s, 'Head'), foot = joint(s, 'LeftFoot');
    S.game.units.push({ id: 2, x: S.u.x + 3, y: S.u.y, hp: 10, owner: 'enemy', weapon: { cooldownLeft: 1 } });
    S.run(1.5, false, 7);
    assert.ok(calm.y - joint(s, 'Head').y > 0.12, 'lower: ' + (calm.y - joint(s, 'Head').y));
    assert.ok(joint(s, 'LeftFoot').distanceTo(foot) < 0.01, 'feet planted');
    S.run(1, false, 0);
    assert.equal(s.idle.posed, false, 'hands the pose back');
  });
});
