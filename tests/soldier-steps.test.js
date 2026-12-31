'use strict';
// In the tank view soldiers step their feet in short moves and halted turns.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock', 'trigger', 'about', 'apart', 'rounds', 'clearline']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers stepping in short moves', () => {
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
  afterEach(() => { D.FPAbout.on = true; if ('feet' in D.FPAbout) D.FPAbout.feet = true; D.FPIdle.held = 0; D.FPCover.on = true; D.FPTrigger.clear(); D.FPTrigger.on = true; D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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
  // A fighting squad that stays off its belly.
  function fighters(o, stance = 'stand') {
    const S = squad(o);
    S.run(1.5, () => { for (const s of S.ss) { const F = s.idle.fight; if (!F) continue; if (F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; } if (stance && !held(s)) { F.want = stance; F.stay = 99; } } });
    S.run(1);
    return S;
  }



  const shock = (S, kind = 'knock') => {
    D.FPShock.force = kind;
    blast(S, 'tank', 3, 0);
    S.run(0.4);
    D.FPShock.force = null;
  };
  const turn = (S, i, a) => { const m = S.ss[i].idle; m.yaw = a; m.s.holder.rotation.y = a; m.spin = 0; };
  const feet = (s) => [at(s, 'LeftFoot'), at(s, 'RightFoot')];
  function watch(s, ter) {
    const w = { slide: 0, body: 0, lift: 0, jump: 0, low: 9, air: -9, both: 0, n: 0 };
    let f = feet(s), p = world(s.holder);
    w.tick = () => {
      const g = feet(s), q = world(s.holder), d = Math.hypot(q.x - p.x, q.z - p.z);
      const st = Math.min(Math.hypot(g[0].x - f[0].x, g[0].z - f[0].z), Math.hypot(g[1].x - f[1].x, g[1].z - f[1].z));
      const h = g.map((v) => v.y - (ter ? ter.heightAt(v.x, v.z) : 0));
      w.slide += st; w.body += d; w.n++;
      if (st / DT > 0.3) w.both++;
      w.lift = Math.max(w.lift, Math.abs(h[0] - h[1]));
      w.low = Math.min(w.low, h[0], h[1]); w.air = Math.max(w.air, Math.min(h[0], h[1]));
      for (let i = 0; i < 2; i++) w.jump = Math.max(w.jump, g[i].distanceTo(f[i]));
      f = g; p = q;
    };
    return w;
  }
  const keepUp = (S) => { for (const s of S.ss) { const F = s.idle.fight; if (F && F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; } } };
  function inCover() {
    const S = fighters({ wrecks: [[0, -5]] }, 'stand');
    S.run(4, () => keepUp(S));
    const s = S.ss.find(held);
    assert.ok(s, 'in cover');
    s.idle.cover.pin = 0;
    S.run(0.6, () => keepUp(S));
    return { S, s, m: s.idle, C: s.idle.cover };
  }
  function shift(C, m, d) {
    C.x = m.dodge.x + d; C.z = m.dodge.z; C.shift = true; C.out = 0; C.sv = 0;
  }

  it('steps through a usual cover shift with one foot planted', () => {
    const { S, s, m, C } = inCover();
    const w = watch(s);
    shift(C, m, 0.8);
    S.run(1.2, () => { keepUp(S); w.tick(); });
    assert.ok(w.body > 0.5, 'shifted ' + w.body);
    assert.ok(w.slide < w.body * 0.15, 'slide ' + w.slide + ' of ' + w.body);
    assert.ok(w.both < w.n * 0.1);
    assert.ok(w.lift > 0.05);
    assert.ok(w.jump < 0.15, 'foot jump ' + w.jump);
    assert.ok(w.low > 0.05 && w.air < 0.18, 'feet on the ground ' + w.low + ' ' + w.air);
    assert.ok(held(s));
  });

  it('keeps the planted foot still in a halted turn', () => {
    const S = fighters(), s = S.ss[0];
    S.u.weapon.cooldownLeft = 5;
    const w = watch(s);
    turn(S, 0, 2.2);
    D.FPAbout.reset(s.idle);
    S.step();
    const w2 = watch(s);
    S.run(1, () => { keepUp(S); w2.tick(); });
    assert.ok(w2.slide < 0.06, 'slide ' + w2.slide);
    assert.ok(w2.lift > 0.05);
    assert.ok(w2.jump < 0.15, 'foot jump ' + w2.jump);
    assert.equal(w.body, 0);
  });

  it('steps when a halted man is pushed aside', () => {
    const S = fighters(), s = S.ss[0], m = s.idle;
    assert.ok(m.plant, 'planted');
    const w = watch(s);
    S.run(0.8, () => {
      keepUp(S);
      m.dodge.x += 0.8 * DT; m.dodge.z += 0.3 * DT;
      m.plant.x = m.dodge.x; m.plant.z = m.dodge.z;
      w.tick();
    });
    assert.ok(w.body > 0.5);
    assert.ok(w.slide < w.body * 0.15, 'slide ' + w.slide + ' of ' + w.body);
    assert.ok(w.jump < 0.15, 'foot jump ' + w.jump);
  });

  it('steps through a slow walk across his facing', () => {
    const S = fighters(), s = S.ss[0], m = s.idle;
    D.FPCover.on = false;
    S.run(0.3, () => keepUp(S));
    const w = watch(s);
    S.run(1, () => {
      keepUp(S);
      S.root.position.x += 1.2 * DT; S.u.x = S.root.position.x / 10;
      w.tick();
    }, 0.8);
    assert.ok(w.body > 0.8, 'walked ' + w.body);
    assert.ok(w.slide < w.body * 0.2, 'slide ' + w.slide + ' of ' + w.body);
    assert.ok(w.lift > 0.05);
    assert.ok(w.jump < 0.15, 'foot jump ' + w.jump);
    assert.ok(w.low > 0.05 && w.air < 0.18, 'feet on the ground ' + w.low + ' ' + w.air);
    assert.ok(m.about);
  });

  it('keeps the feet on sloping ground', () => {
    const S = fighters(), s = S.ss[0], m = s.idle;
    S.ter = { heightAt: (x, z) => 0.12 * (x - S.X) };
    S.run(0.3, () => keepUp(S));
    let worst = 0;
    const w = watch(s, S.ter);
    S.run(0.8, () => {
      keepUp(S);
      m.dodge.x += 0.8 * DT; m.plant.x = m.dodge.x;
      w.tick();
      const f = feet(s), p = world(s.holder);
      worst = Math.max(worst, Math.min(...f.map((v) => v.y - S.ter.heightAt(v.x, v.z) + S.ter.heightAt(p.x, p.z))) - 0.1);
    });
    assert.ok(w.slide < w.body * 0.15, 'slide ' + w.slide + ' of ' + w.body);
    assert.ok(worst < 0.05, 'in the air ' + worst);
  });

  it('hands the feet back to a runner without a jump', () => {
    const S = fighters(), s = S.ss[0], m = s.idle;
    D.FPCover.on = false;
    S.run(0.5, () => keepUp(S), -1);
    assert.ok(m.about.lk && m.about.lk.on);
    const w = watch(s);
    let p = world(s.holder), f = feet(s), worst = 0;
    S.run(0.5, () => {
      keepUp(S);
      const q = world(s.holder), g = feet(s);
      for (let i = 0; i < 2; i++) worst = Math.max(worst, g[i].distanceTo(f[i]) - q.distanceTo(p));
      p = q; f = g; w.tick();
    }, -6);
    assert.ok(!m.about.lk.on);
    assert.ok(worst < 0.15, 'foot jump ' + worst);
  });

  it('plants a foot at once when a runner halts', () => {
    const S = fighters(), s = S.ss[0], m = s.idle;
    D.FPCover.on = false;
    S.run(0.6, () => keepUp(S), -6);
    const w = watch(s);
    S.run(0.6, () => { keepUp(S); w.tick(); });
    assert.ok(m.about.lk && m.about.lk.on);
    assert.ok(w.slide < 0.15, 'slide ' + w.slide);
    assert.ok(w.jump < 0.2, 'foot jump ' + w.jump);
    const f = feet(s);
    assert.ok(f[0].distanceTo(f[1]) < 1.1);
  });

  it('moves nobody and leaves prone men and blasts alone', () => {
    const where = (o) => [o.x, o.z, o.yaw, o.tyaw, o.s.holder.position.x, o.s.holder.position.y, o.s.holder.position.z, o.s.holder.rotation.y, o.cover && o.cover.x, o.cover && o.cover.z];
    const pose = D.FPAbout.pose, rnd = Math.random;
    let calls = 0, moved = 0, drawn = 0;
    D.FPAbout.pose = (o, ...a) => {
      const was = where(o);
      Math.random = () => { drawn++; return rnd(); };
      try { pose(o, ...a); } finally { Math.random = rnd; }
      calls++;
      if (where(o).some((v, i) => v !== was[i])) moved++;
    };
    let b;
    try {
      b = inCover();
      shift(b.C, b.m, 0.7);
      b.S.run(1, () => keepUp(b.S));
    } finally { D.FPAbout.pose = pose; }
    assert.ok(calls > 60);
    assert.equal(moved, 0);
    assert.equal(drawn, 0);
    assert.ok(b.S.ss.some((s) => s.idle.about.lk && s.idle.about.lk.on));
    const S = fighters(), s = S.ss[0];
    D.FPIdle.drill(s, 'prone');
    S.run(1.5);
    assert.ok(s.idle.fight.gnd.u > 0.5);
    assert.ok(!s.idle.about.lk.on && s.idle.about.lk.out <= 0);
    const S2 = fighters();
    shock(S2);
    const down = S2.ss.find((o) => o.idle.shock && o.idle.shock.held);
    assert.ok(down);
    assert.ok(!down.idle.about.lk.on && down.idle.about.lk.out <= 0);
  });

  it('falls back to the old stepping when switched off or broken', () => {
    const { S, s, m, C } = inCover();
    assert.equal(D.FPAbout.steps(m), true);
    D.FPAbout.feet = false;
    assert.equal(D.FPAbout.steps(m), false);
    let w = watch(s);
    shift(C, m, 0.7);
    S.run(1, () => { keepUp(S); w.tick(); });
    assert.ok(w.slide > w.body * 0.5, 'old stepping');
    D.FPAbout.feet = true;
    S.run(0.3, () => keepUp(S));
    const q = S.ss[0].squadIdle, failed = D.FPAbout.stats.failed;
    shift(C, m, -0.7);
    S.run(0.2, () => keepUp(S));
    for (let i = 0; i < 300 && !m.about.lk.on; i++) { keepUp(S); S.step(); }
    assert.ok(m.about.lk.on);
    const ter = q.ter;
    q.ter = { heightAt: () => { throw new Error('broken'); } };
    assert.doesNotThrow(() => D.FPAbout.pose(m, q, DT, false, 10));
    q.ter = ter;
    assert.equal(D.FPAbout.feet, false);
    assert.equal(D.FPAbout.stats.failed, failed + 1);
    for (const b of m.bones) assert.ok(Number.isFinite(b.quaternion.x + b.quaternion.w));
    S.run(0.3, () => keepUp(S));
    assert.ok(D.FPAbout.stepping(m));
    D.FPAbout.feet = true;
    const stand = { about: { on: true, last: 0, w: 0, sp: 0, feet: [0, 0], swing: -1, t: 0, from: 0, to: 0, len: 0.2, near: true }, bones: m.bones, saved: m.saved, savedHip: m.savedHip, posed: true, low: 0, w: 0, x: 0, z: 0, yaw: 0.3, tyaw: 1, fight: { w: 1, k: 1, knee: 0 }, shock: null, cover: null };
    assert.equal(D.FPAbout.steps(stand), false);
    D.FPAbout.pose(stand, { yaw: 0, px: 0, pz: 0, c: 1, s: 0 }, 0.02, false, 10);
    assert.ok(stand.about.swing >= 0 && !stand.about.lk, 'the flight recording keeps the old stepping');
    assert.equal(D.FPAbout.stats.failed, failed + 1);
    D.FPIdle.held = 1;
    assert.equal(D.FPAbout.steps(m), false);
    D.FPIdle.held = 0;
    D.FPIdle.hulls = null;
    assert.equal(D.FPAbout.steps(m), false);
  });
});
