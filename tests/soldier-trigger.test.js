'use strict';
// In the tank view a squad's round leaves from a man who can be firing it.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock', 'trigger', 'rounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('the man who fires', () => {
  let THREE, made = 0, out;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
    D.FPTrigger.bind({ tracer: (a, b) => out.tracers.push({ a: { ...a }, b: { ...b } }), flash: (a) => out.flashes.push({ ...a }), strike: () => out.strikes++ });
    D.FPTrigger.seen = (id, i, from, e, S) => {
      if (i < 0) { out.dropped++; return; }
      const m = S.R.ss[i].idle;
      out.shots.push({ i, from: { ...from }, e: { ...e }, late: S.t, why: D.FPTrigger.unable(m, S.R.q, e.x, e.z, true), tip: tip(m.s), shock: !!(m.shock && m.shock.on) });
    };
  });
  beforeEach(() => { out = { tracers: [], flashes: [], strikes: 0, shots: [], dropped: 0 }; D.FPTrigger.clear(); });
  afterEach(() => { D.FPTrigger.clear(); D.FPTrigger.on = true; D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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

  // A squad facing north (-z) at an enemy 24 m off. Wrecks and stones are given relative to it.
  function squad({ wrecks = [], stones = [], hulls = [], dist = 10 } = {}) {
    const X = 100 + (made++) * 60, Z = 300;
    const crowd = D.FPDrive.crowd();
    const live = hulls.map(([dx, dz]) => Object.assign(D.FPDrive.body('combatTank'), { x: X + dx, z: Z + dz, heading: 0, speed: 0 }));
    crowd.update(live);
    D.FPIdle.hulls = crowd;
    D.FPDetour.use({ ground: D.FPDetour.field('ground', stones.map(([dx, dz, r, h]) => ({ x: X + dx, z: Z + dz, a: r, b: r, h }))) });
    const scene = new THREE.Group(), root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    scene.add(root);
    root.position.set(X, 0, Z);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const foe = { id: 900 + made, x: X / 10, y: (Z - 24) / 10, hp: 400, owner: 'enemy', type: 'infantry' };
    const u = { id: 100 + made, x: X / 10, y: Z / 10, hp: 400, owner: 'player', type: 'infantry', facing: -Math.PI / 2, order: { type: 'attack', targetId: foe.id }, weapon: { cooldownLeft: 0 } };
    const list = wrecks.map(([dx, dz, heading = 0]) => {
      const obj = new THREE.Group(); obj.position.set(X + dx, 0, Z + dz); scene.add(obj);
      return { key: { sink: 0, age: 20, out: 0, v: { obj, u: { type: 'combatTank', hp: 0 }, hull: heading, info: { height: 3 }, drive: D.FPDrive.body('combatTank') } } };
    });
    const game = { units: [u, foe], buildings: [], speedMult: 1, fx: [], projectiles: [], wrecks: { list } };
    const S = { X, Z, root, scene, ss, u, foe, game, mz, crowd, live, list, dist, ter: { heightAt: () => 0 }, aim: true };
    S.step = (speed = 0, aiming = true) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      root.position.z += speed * DT; u.y = root.position.z / 10;
      if (S.aim) { u.facing = Math.atan2(foe.y - u.y, foe.x - u.x); root.rotation.y = D.FPFrame.yaw(u.facing); }
      for (const w of list) w.key.age += DT;
      for (const h of live) { h.x += Math.cos(h.heading) * h.speed * DT; h.z += Math.sin(h.heading) * h.speed * DT; }
      if (live.length) crowd.update(live);
      D.FPIdle.update(ss, DT, speed, aiming, u, game, root, S.ter, S.dist);
      if (S.draw) S.draw();
      D.FPTrigger.update(DT, true);
    };
    S.run = (secs, each, speed = 0, aiming = true) => { for (let t = 0; t < secs; t += DT) { S.step(speed, aiming); if (each) each(); } return S; };
    S.fire = (kill, hit = 'soft') => {
      u.weapon.cooldownLeft = 2.4;
      const f = { type: 'tracer', src: u.id, wk: 'bullet', x0: u.x, y0: u.y, x1: foe.x, y1: foe.y, owner: u.owner };
      game.fx.push(f);
      if (kill) game.fx.push({ type: 'explode', kill: 'infantry', x: foe.x, y: foe.y });
      S.draw = () => {
        S.draw = null;
        const a = mz.getWorldPosition(new THREE.Vector3()), b = new THREE.Vector3(foe.x * 10, 1.2, foe.y * 10);
        const on = { light: true, gun: null, spots: null, man: { x: b.x, y: b.y, z: b.z } };
        const T = D.FPTrigger.take(a, b, 'bullet', hit, on);
        S.shot = T; S.on = on; S.a = a;
        if (!T) return;
        const ends = [0, 1, 2].map(() => ({ x: b.x, y: b.y, z: b.z, on: T.on }));
        D.FPTrigger.drew(T, ends, true, on.man, 0.07);
        assert.equal(D.FPTrigger.flash(a, { x: 0, y: 0, z: -1 }, 'bullet'), true);
      };
      S.step();
      return S.shot;
    };
    S.shell = (dx = 0.4) => game.fx.push({ type: 'explode', impact: true, wk: 'shell', x: u.x + dx, y: u.y });
    S.skin = (p, i = 0) => {
      const v = list[i].key.v, c = Math.cos(v.hull), n = Math.sin(v.hull), dx = p.x - v.obj.position.x, dz = p.z - v.obj.position.z;
      const a = Math.abs(dx * c + dz * n) - 3.8, b = Math.abs(dz * c - dx * n) - 1.9;
      return a > 0 || b > 0 ? Math.hypot(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
    };
    // Least room between the wreck and the line from p to the enemy.
    S.line = (p) => { let g = 1e9; for (let t = 0; t <= 1; t += 0.01) g = Math.min(g, S.skin({ x: p.x + (foe.x * 10 - p.x) * t, z: p.z + (foe.y * 10 - p.z) * t })); return g; };
    S.step(0, false);
    return S;
  }
  const world = (o) => o.getWorldPosition(new THREE.Vector3());
  const at = (s, n) => world(s.model.getObjectByName(n));
  const joint = (s, n) => s.model.worldToLocal(at(s, n));
  const tip = (s) => s.rifle.localToWorld(new THREE.Vector3(0, 0.07, 0.8));
  const off = (s) => Math.hypot(s.idle.x - s.idle.homeX, s.idle.z - s.idle.homeZ);
  const held = (s) => !!(s.idle.cover && s.idle.cover.on && s.idle.cover.there);
  const blast = (S, kind, dx, dz) => D.FPShock.blast(S.game, kind, S.X + dx, S.Z + dz);
  const kindOf = (s) => (s.idle.shock && s.idle.shock.on ? s.idle.shock.kind : null);
  const RANK = { knock: 4, dive: 3, stagger: 2, shield: 1 };
  // A fighting squad that stays off its belly.
  function fighters(o, stance = 'stand') {
    const S = squad(o);
    S.run(1.5, () => { for (const s of S.ss) { const F = s.idle.fight; if (!F) continue; if (F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; } if (stance && !held(s)) { F.want = stance; F.stay = 99; } } });
    S.run(1);
    return S;
  }


  const shock = (S, i, kind = 'knock') => {
    D.FPShock.force = kind;
    blast(S, 'tank', 3, 0);
    S.run(0.4);
    D.FPShock.force = null;
    for (let k = 0; k < S.ss.length; k++) if (i >= 0 && k !== i) D.FPShock.reset(S.ss[k].idle);
    S.run(0.05);
    assert.ok(S.ss[Math.max(0, i)].idle.shock.on);
  };
  const turn = (S, i, a) => { const m = S.ss[i].idle; m.yaw = a; m.s.holder.rotation.y = a; m.spin = 0; };
  const kicked = (s) => !!s.idle.react && s.idle.react.on;

  it('lets the first man fire from his barrel when he is ready', () => {
    const S = fighters(), was = world(S.mz);
    S.fire();
    assert.equal(out.shots.length, 1);
    const s = out.shots[0];
    assert.equal(s.i, 0);
    assert.equal(s.late, 0);
    assert.ok(s.tip.distanceTo(new THREE.Vector3(s.from.x, s.from.y, s.from.z)) < 0.35);
    assert.equal(out.tracers.length, 1);
    assert.equal(out.flashes.length, 1);
    assert.equal(out.strikes, 3);
    assert.ok(world(S.mz).distanceTo(was) < 0.5);
    assert.ok(kicked(S.ss[0]));
  });

  it('gives the round to his mate when the first man is knocked down', () => {
    const S = fighters();
    shock(S, 0);
    S.run(0.3);
    const p = S.ss.map((s) => world(s.holder));
    S.fire();
    assert.equal(out.shots.length, 1);
    assert.equal(out.shots[0].i, 1);
    assert.equal(out.shots[0].why, '');
    assert.ok(S.ss[0].idle.shock.on, 'the blast reaction goes on');
    assert.ok(world(S.ss[1].holder).distanceTo(p[1]) < 0.1);
    assert.ok(world(S.mz).distanceTo(world(S.ss[0].holder)) < 2.5, 'the squad muzzle stays with the first man');
  });

  it('gives the round to his mate when the first man faces away or is halfway down', () => {
    const S = fighters();
    turn(S, 0, 2.6);
    S.fire();
    assert.equal(out.shots[0].i, 1);
    const T = fighters();
    D.FPIdle.drill(T.ss[0], 'prone');
    for (let i = 0; i < 120 && !(T.ss[0].idle.fight.gnd.u > 0.3); i++) T.step();
    assert.equal(D.FPTrigger.unable(T.ss[0].idle, T.ss[0].squadIdle, T.foe.x * 10, T.foe.y * 10), 'dive');
    T.fire();
    assert.equal(out.shots[1].i, 1);
  });

  it('gives the round to his mate when a friend stands in front of the first man', () => {
    const S = fighters(), T = fighters();
    T.game = S.game; T.ss[1].holder.visible = false;
    const a = world(S.ss[0].holder), k = 0.4;
    const step = () => D.FPIdle.update(T.ss, DT, 0, true, T.u, S.game, T.root, T.ter, 10);
    T.root.position.set(a.x + (S.foe.x * 10 - a.x) * k, 0, a.z + (S.foe.y * 10 - a.z) * k);
    step();
    const b = world(T.ss[0].holder);
    const q = T.ss[0].squadIdle, m = T.ss[0].idle;
    const dx = a.x + (S.foe.x * 10 - a.x) * k - b.x, dz = a.z + (S.foe.y * 10 - a.z) * k - b.z;
    m.x += dx * q.c - dz * q.sn; m.z += dx * q.sn + dz * q.c;
    S.fire();
    assert.equal(out.shots.length, 1);
    assert.equal(out.shots[0].i, 1);
    assert.equal(out.shots[0].why, '');
  });

  it('waits for a man to come round and keeps the round on the target', () => {
    const S = fighters();
    turn(S, 0, 2.8); turn(S, 1, 2.8);
    S.fire();
    assert.equal(out.shots.length, 0);
    assert.equal(D.FPTrigger.held(), 1);
    assert.equal(out.flashes.length, 0);
    S.foe.x += 0.3; S.foe.y += 0.2;
    S.run(0.8);
    assert.equal(out.shots.length, 1);
    const s = out.shots[0];
    assert.ok(s.late > 0 && s.late <= D.FPTrigger.HOLD);
    assert.equal(s.why, '');
    assert.equal(out.flashes.length, 1);
    assert.equal(out.strikes, 3);
    assert.ok(Math.abs(s.e.x - S.foe.x * 10) < 1e-6 && Math.abs(s.e.z - S.foe.y * 10) < 1e-6);
    assert.ok(Number.isFinite(s.e.x + s.e.y + s.e.z));
  });

  it('follows the drawn man while the round waits', () => {
    const S = fighters(), T = fighters();
    T.game = S.game; T.u.id = S.foe.id; T.u.x = S.foe.x; T.u.y = S.foe.y;
    T.root.position.set(S.foe.x * 10, 0, S.foe.y * 10);
    const step = () => D.FPIdle.update(T.ss, DT, 0, true, T.u, S.game, T.root, T.ter, 10);
    step();
    const c = at(T.ss[1], 'Chest');
    const take = D.FPTrigger.take;
    D.FPTrigger.take = (a, b, k, h, on) => { on.man = { x: c.x, y: c.y + 0.05, z: c.z }; return take(a, b, k, h, on); };
    turn(S, 0, 2.8); turn(S, 1, 2.8);
    try { S.fire(); } finally { D.FPTrigger.take = take; }
    T.ss[1].holder.position.x += 1.5;
    const want = at(T.ss[1], 'Chest');
    S.run(0.8);
    assert.equal(out.shots.length, 1);
    assert.ok(Math.abs(out.shots[0].e.x - want.x) < 1e-6 && Math.abs(out.shots[0].e.z - want.z) < 1e-6);
  });

  it('leaves the round out and keeps the strike when nobody can fire', () => {
    const S = fighters();
    shock(S, -1);
    S.fire();
    S.run(D.FPTrigger.HOLD + 0.1);
    assert.equal(out.shots.length, 0);
    assert.equal(out.dropped, 1);
    assert.equal(out.tracers.length + out.flashes.length, 0);
    assert.equal(out.strikes, 3);
    assert.equal(D.FPTrigger.held(), 0);
  });

  it('does not hold back a killing round', () => {
    const S = fighters();
    turn(S, 0, 2.8); turn(S, 1, 2.8);
    S.fire(true);
    assert.equal(D.FPTrigger.held(), 0);
    assert.equal(out.strikes, 3);
  });

  it('keeps every round of a long fight on a man who can fire', () => {
    const S = fighters({}, null);
    for (let i = 0; i < 12; i++) {
      if (i % 3 === 1) { D.FPShock.force = i % 2 ? 'shield' : 'dive'; blast(S, 'tank', 4, 1); S.run(0.2); D.FPShock.force = null; }
      if (i % 4 === 2) turn(S, 0, 2);
      S.fire();
      let y = S.ss.map((s) => s.idle.yaw);
      S.run(1.5, () => S.ss.forEach((s, k) => {
        const d = Math.abs(Math.atan2(Math.sin(s.idle.yaw - y[k]), Math.cos(s.idle.yaw - y[k])));
        assert.ok(d < 0.4, 'no snapping turn');
        y[k] = s.idle.yaw;
      }));
    }
    assert.ok(out.shots.length >= 8);
    for (const s of out.shots) { assert.equal(s.why, ''); assert.ok(!s.shock); }
    assert.equal(out.strikes, 36);
  });

  it('leaves the other views and vehicles alone', () => {
    const S = fighters();
    const a = world(S.mz), b = new THREE.Vector3(a.x, 1, a.z - 20);
    assert.equal(D.FPTrigger.take(a, b, 'bullet', 'soft', { light: false, spots: null }), null);
    assert.equal(D.FPTrigger.take(a.clone().addScalar(3), b, 'bullet', 'soft', { light: true, spots: null }), null);
    D.FPIdle.hulls = null;
    S.fire();
    assert.equal(S.shot, null);
    assert.equal(out.shots.length, 0);
    assert.ok(kicked(S.ss[0]));
    assert.ok(!S.ss[0].idle.readyUp && !S.ss[1].idle.readyUp);
  });

  it('keeps the inset round apart from the one seen from the tank', () => {
    const r = D.FPRounds.create(THREE, new THREE.Group(), {}, { x: 0, z: 0 });
    const legacy = () => { const l = []; r.legacy((x, y, z) => l.push(x)); return l; };
    r.tracer({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 30 }, 0.1, false, null, 1);
    r.tracer({ x: 5, y: 1, z: 0 }, { x: 5, y: 1, z: 30 }, 0.1, false, null, 2);
    r.update(0.02, 1);
    assert.deepEqual(legacy(), [0]);
    const n = r.mesh.geometry.instanceCount;
    r.clear();
    r.tracer({ x: 5, y: 1, z: 0 }, { x: 5, y: 1, z: 30 }, 0.1, false);
    r.update(0.02, 1);
    assert.equal(r.mesh.geometry.instanceCount, n);
    assert.deepEqual(legacy(), [5]);
  });

  it('loads right after shock.js and leaves the simulation alone', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /shock\.js"><\/script>\s*<script src="js\/fp\/trigger\.js">/);
    const S = fighters();
    turn(S, 0, 2.6);
    S.fire();
    const was = JSON.stringify(S.game);
    const T = D.FPTrigger.take(world(S.mz), new THREE.Vector3(S.foe.x * 10, 1, S.foe.y * 10), 'bullet', 'soft', { light: true, spots: null });
    D.FPTrigger.drew(T, [{ x: S.foe.x * 10, y: 1, z: S.foe.y * 10 }], true, null, 0.07);
    assert.equal(JSON.stringify(S.game), was);
  });
});
