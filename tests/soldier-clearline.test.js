'use strict';
// In the tank view soldiers fire along a clear line.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock', 'trigger', 'about', 'apart', 'rounds', 'clearline']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (f !== 'clearline' || fs.existsSync(file)) require(file);
}

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('a clear line of fire', () => {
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
  afterEach(() => { D.FPTrigger.clear(); D.FPTrigger.on = true; D.FPIdle.hulls = null; D.FPIdle.held = 0; D.FPCover.on = true; if (D.FPClearLine) D.FPClearLine.on = true; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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
  function squad({ wrecks = [], stones = [], hulls = [], dist = 10, range = 24 } = {}) {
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
    const foe = { id: 900 + made, x: X / 10, y: (Z - range) / 10, hp: 400, owner: 'enemy', type: 'infantry' };
    const u = { id: 100 + made, x: X / 10, y: Z / 10, hp: 400, owner: 'player', type: 'infantry', facing: -Math.PI / 2, order: { type: 'attack', targetId: foe.id }, weapon: { cooldownLeft: 0 } };
    const list = wrecks.map(([dx, dz, heading = 0]) => {
      const obj = new THREE.Group(); obj.position.set(X + dx, 0, Z + dz); scene.add(obj);
      return { key: { sink: 0, age: 20, out: 0, v: { obj, u: { type: 'combatTank', hp: 0 }, hull: heading, info: { height: 3 }, drive: D.FPDrive.body('combatTank') } } };
    });
    const game = { units: [u, foe], buildings: [], speedMult: 1, fx: [], projectiles: [], wrecks: { list } };
    const S = { X, Z, root, scene, ss, u, foe, game, mz, crowd, live, list, dist, ter: { heightAt: () => 0 }, aim: true, others: [] };
    S.step = (speed = 0, aiming = true) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      root.position.z += speed * DT; u.y = root.position.z / 10;
      if (S.aim) { u.facing = Math.atan2(foe.y - u.y, foe.x - u.x); root.rotation.y = D.FPFrame.yaw(u.facing); }
      for (const w of list) w.key.age += DT;
      for (const h of live) { h.x += Math.cos(h.heading) * h.speed * DT; h.z += Math.sin(h.heading) * h.speed * DT; }
      if (live.length) crowd.update(live);
      for (const o of S.others) o();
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
        const on = { light: true, gun: null, spots: null, man: S.at ? S.at() : { x: b.x, y: b.y, z: b.z } };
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



  const L = () => { assert.ok(D.FPClearLine, 'clearline.js is loaded'); return D.FPClearLine; };
  const foeAt = (S) => ({ x: S.foe.x * 10, z: S.foe.y * 10 });
  const along = (S, i, k, side = 0) => {
    const a = tip(S.ss[i]), b = foeAt(S), l = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: a.x + (b.x - a.x) * k - ((b.z - a.z) / l) * side, z: a.z + (b.z - a.z) * k + ((b.x - a.x) / l) * side };
  };
  function tank(S, p, o = {}) {
    const h = Object.assign(D.FPDrive.body('combatTank'), { x: p.x, z: p.z, heading: Math.PI / 2, speed: 0, unit: Object.assign({ id: 5000 + S.live.length, owner: 'player', type: 'combatTank', hp: 200 }, o) });
    S.live.push(h); S.crowd.update(S.live);
    return h;
  }
  function wreck(S, p) {
    const obj = new THREE.Group(); obj.position.set(p.x, 0, p.z); S.scene.add(obj);
    const drive = D.FPDrive.body('combatTank');
    S.list.push({ key: { sink: 0, age: 20, out: 0, left: 60, v: { obj, u: { type: 'combatTank', hp: 0 }, hull: Math.PI / 2, info: { height: 3 }, drive } } });
    return { x: p.x, z: p.z, heading: Math.PI / 2, hl: drive.hl, hw: drive.hw };
  }
  function through(h, a, b) {
    const c = Math.cos(h.heading), n = Math.sin(h.heading);
    for (let t = 0; t <= 1; t += 0.005) {
      const x = a.x + (b.x - a.x) * t - h.x, z = a.z + (b.z - a.z) * t - h.z;
      if (Math.abs(x * c + z * n) < h.hl * 0.8 && Math.abs(z * c - x * n) < h.hw * 0.8) return true;
    }
    return false;
  }
  const offLine = (p, a, b) => {
    const x = b.x - a.x, z = b.z - a.z, l2 = x * x + z * z, t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / l2));
    return Math.hypot(p.x - a.x - x * t, p.z - a.z - z * t);
  };
  const upright = (T) => { for (const s of T.ss) { const F = s.idle.fight; if (!F) continue; if (F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; } F.want = 'stand'; F.stay = 99; } };
  // Another squad of the same game, its first man put at p.
  function other(S, p, o = {}) {
    const T = fighters();
    T.game = S.game; T.crowd = S.crowd; T.live = S.live;
    if (o.unit) { Object.assign(o.unit, { order: { type: 'attack', targetId: S.u.id }, facing: Math.PI / 2, weapon: { cooldownLeft: 0 } }); T.u = o.unit; }
    D.FPIdle.hulls = S.crowd;
    D.FPDetour.use({ ground: D.FPDetour.field('ground', []) });
    T.foe.x = S.foe.x; T.foe.y = S.foe.y; T.foe.id = S.foe.id;
    if (!o.unit) T.u.order = { type: 'attack', targetId: S.foe.id };
    if (o.unit) { T.foe.x = S.u.x; T.foe.y = S.u.y; }
    if (!o.both) T.ss[1].holder.visible = false;
    const b = world(T.ss[0].holder);
    T.root.position.x += p.x - b.x; T.root.position.z += p.z - b.z;
    T.u.x = T.root.position.x / 10; T.u.y = T.root.position.z / 10;
    for (const s of T.ss) { D.FPCover.reset(s.idle); if (s.idle.dodge) s.idle.dodge.on = false; if (s.idle.cover) s.idle.cover.cool = 99; }
    const step = () => {
      D.FPIdle.update(T.ss, DT, 0, true, T.u, S.game, T.root, T.ter, 10);
      if (!T.prone) upright(T);
      for (const s of T.ss) if (s.idle.cover) s.idle.cover.cool = 99;
    };
    T.step2 = step;
    S.others.push(step);
    step();
    return T;
  }
  // A hull that hides the first man's line and leaves his mate's open.
  function hideLead(S, make, k = 0.75) {
    for (let side = 0; side < 4; side += 0.03) for (const sg of [-1, 1]) {
      const p = along(S, 0, k, side * sg), b = D.FPDrive.body('combatTank');
      const h = { x: p.x, z: p.z, heading: Math.PI / 2, hl: b.hl, hw: b.hw };
      const wide = Object.assign({}, h, { hl: b.hl * 1.1, hw: b.hw * 1.15 }), narrow = Object.assign({}, h, { hl: b.hl * 0.95, hw: b.hw * 0.95 });
      if (through(narrow, tip(S.ss[0]), foeAt(S)) && !through(wide, tip(S.ss[1]), foeAt(S))) return make(p);
    }
    throw new Error('no such place');
  }
  const settle = (S) => { S.run(1.2, () => upright(S)); return S; };

  it('gives the round to his mate when a friendly tank stands far down the line', () => {
    const S = settle(fighters({ range: 40 }));
    const h = hideLead(S, (p) => tank(S, p), 0.55);
    S.fire();
    assert.equal(out.shots.length, 1);
    assert.equal(out.shots[0].i, 1);
    assert.ok(!through(h, out.shots[0].from, out.shots[0].e));
    assert.equal(out.shots[0].why, '');
  });

  it('gives the round to his mate when a wreck stands in the line', () => {
    const S = settle(fighters({ range: 40 }));
    const h = hideLead(S, (p) => wreck(S, p), 0.5);
    S.fire();
    assert.equal(out.shots.length, 1);
    assert.equal(out.shots[0].i, 1);
    assert.ok(!through(h, out.shots[0].from, out.shots[0].e));
  });

  it('keeps the round out of the tank the player drives', () => {
    const S = settle(fighters({ range: 40 }));
    S.u.owner = 'enemy'; S.foe.owner = 'player';
    const h = hideLead(S, (p) => tank(S, p, { pilot: {} }), 0.5);
    S.fire();
    assert.equal(out.shots.length, 1);
    assert.equal(out.shots[0].i, 1);
    assert.ok(!through(h, out.shots[0].from, out.shots[0].e));
  });

  it('lets a standing man fire over a prone friend', () => {
    const S = settle(fighters());
    const T = other(S, along(S, 0, 0.2));
    T.prone = true;
    D.FPIdle.drill(T.ss[0], 'prone');
    S.run(1.5, () => upright(S));
    const m = S.ss[0].idle, q = S.ss[0].squadIdle;
    assert.ok(at(T.ss[0], 'Head').y < 0.8);
    // Keep the prone man in the line of the first man.
    const p = along(S, 0, 0.2), b = world(T.ss[0].holder), o = T.ss[0].idle, r = T.ss[0].squadIdle, dx = p.x - b.x, dz = p.z - b.z;
    o.x += dx * r.c - dz * r.sn; o.z += dx * r.sn + dz * r.c;
    T.ss[0].holder.position.x = o.x; T.ss[0].holder.position.z = o.z;
    const shot = { e: { x: foeAt(S).x, y: 1.3, z: foeAt(S).z }, e0: { x: foeAt(S).x, y: 1.3, z: foeAt(S).z }, target: S.foe, split: true };
    assert.ok(L().choose(q.trig, shot, false, false) === m);
    assert.equal(L().shut, 0);
    // The drawn head decides: raised into the line, it blocks.
    const head = T.ss[0].model.getObjectByName('Head');
    T.ss[0].holder.position.y += 1.5;
    L().frame();
    assert.ok(L().choose(q.trig, shot, false, false) !== m, "raised head blocks");
  });

  it('steps a blocked man in the open aside without a jump', () => {
    const S = settle(fighters({ range: 30 }));
    S.ss[1].holder.visible = false;
    const m = S.ss[0].idle;
    assert.ok(m.plant);
    const h = wreck(S, along(S, 0, 0.5, -1.3));
    assert.ok(through(h, tip(S.ss[0]), foeAt(S)));
    let p = world(S.ss[0].holder), jump = 0, yaw = m.yaw, turn = 0, body = 0, slide = 0, lift = 0;
    const p0 = p.clone(), feet = () => [at(S.ss[0], 'LeftFoot'), at(S.ss[0], 'RightFoot')];
    let f = feet();
    const y0 = Math.max(f[0].y, f[1].y);
    S.run(3, () => {
      upright(S);
      const n = world(S.ss[0].holder), d = n.distanceTo(p), g = feet();
      jump = Math.max(jump, d);
      turn = Math.max(turn, Math.abs(Math.atan2(Math.sin(m.yaw - yaw), Math.cos(m.yaw - yaw))));
      if (d > 0.003) {
        body += d;
        slide += Math.min(Math.hypot(g[0].x - f[0].x, g[0].z - f[0].z), Math.hypot(g[1].x - f[1].x, g[1].z - f[1].z));
        lift = Math.max(lift, g[0].y - y0, g[1].y - y0);
      }
      p = n; yaw = m.yaw; f = g;
    });
    assert.ok(!through(h, tip(S.ss[0]), foeAt(S)));
    assert.ok(p.distanceTo(p0) > 0.3 && p.distanceTo(p0) <= 1.6, 'a short step ' + p.distanceTo(p0));
    assert.ok(jump < 0.05, 'jump ' + jump);
    assert.ok(turn < 0.15, 'turn ' + turn);
    assert.ok(slide < body * 0.35, 'the foot on the ground stays put ' + slide + ' of ' + body);
    assert.ok(lift > 0.05, 'the other foot lifts ' + lift);
    assert.ok(m.plant, 'he holds the new spot');
    S.fire();
    S.run(0.7);
    assert.equal(out.shots.length, 1);
    assert.ok(!through(h, out.shots[0].from, out.shots[0].e));
    // The wreck goes and comes back: he stays where he is.
    const was = world(S.ss[0].holder), w = S.list[0].key.v.obj.position, wx0 = w.x;
    w.x += 20;
    S.run(4, () => upright(S));
    w.x = wx0 + 2.6;
    S.run(4, () => upright(S));
    assert.ok(world(S.ss[0].holder).distanceTo(was) < 0.05, 'he does not go back and forth');
  });

  it('stays put when a short step cannot clear the line', () => {
    const S = settle(fighters({ range: 30 }));
    S.ss[1].holder.visible = false;
    const p0 = world(S.ss[0].holder);
    wreck(S, along(S, 0, 0.7, 0));
    S.run(3, () => upright(S));
    assert.ok(world(S.ss[0].holder).distanceTo(p0) < 0.05);
  });

  it('keeps to the room apart.js asks for when stepping aside', () => {
    const S = settle(fighters({ range: 30 }));
    S.ss[1].holder.visible = false;
    const p0 = world(S.ss[0].holder), was = D.FPApart.roomFor;
    let asked = 0;
    D.FPApart.roomFor = () => { asked++; return false; };
    try {
      wreck(S, along(S, 0, 0.5, -1.3));
      S.run(3, () => upright(S));
    } finally { D.FPApart.roomFor = was; }
    assert.ok(asked > 0);
    assert.ok(world(S.ss[0].holder).distanceTo(p0) < 0.05);
  });

  it('takes blocked cover and keeps it when there is no clear cover', () => {
    const S = squad({ stones: [[-1.2, -3, 1.2, 0.8]], range: 40 });
    S.ss[1].holder.visible = false;
    for (let x = -12; x <= 12; x += 3) wreck(S, { x: S.X + x, z: S.Z - 20 });
    S.run(5);
    const C = S.ss[0].idle.cover;
    assert.ok(C && C.on && C.there, 'he took cover');
    const x = C.x, z = C.z;
    S.run(6, () => assert.ok(C.on, 'he keeps it'));
    assert.ok(Math.hypot(C.x - x, C.z - z) < 0.05, 'he stays on the spot');
  });

  it('reuses hull lists and leaves distant squads alone', () => {
    const S = settle(fighters({ range: 30 }));
    const C = L(), shot = { e: { x: foeAt(S).x, y: 1.3, z: foeAt(S).z }, e0: { x: foeAt(S).x, y: 1.3, z: foeAt(S).z }, target: S.foe, split: true, t: 0 };
    const q = S.ss[0].squadIdle;
    C.frame();
    C.choose(q.trig, shot, false, true);
    const g0 = C.stats.gathers, r0 = C.stats.reused;
    C.choose(q.trig, Object.assign({}, shot), false, true);
    assert.equal(C.stats.gathers, g0);
    assert.ok(C.stats.reused > r0);
    const s0 = C.stats.surveys;
    C.squad(S.ss, q, S.u, S.game, S.root, [], [], new Set(), 1, false);
    q.clLook = 0;
    const s1 = C.stats.surveys;
    C.squad(S.ss, q, S.u, S.game, S.root, [], [], new Set(), 1, false, 100);
    assert.equal(C.stats.surveys, s1);
    assert.ok(s1 >= s0 && !C.reaches(q));
    C.squad(S.ss, q, S.u, S.game, S.root, [], [], new Set(), 1, false, 10);
    assert.ok(C.reaches(q));
  });

  it('steps aside from a friend in the line', () => {
    const S = settle(fighters({ range: 30 }));
    S.ss[1].holder.visible = false;
    const T = other(S, along(S, 0, 0.5));
    T.ss[0].idle.hold = true;
    S.run(2, () => upright(S));
    assert.ok(offLine(world(T.ss[0].holder), tip(S.ss[0]), foeAt(S)) > 0.4);
  });

  it('chooses cover with a clear line', () => {
    const S = squad({ stones: [[-1.2, -3, 1.2, 0.8], [2.5, -3, 1.2, 0.8]], range: 40 });
    S.ss[1].holder.visible = false;
    const h = wreck(S, { x: S.X - 1.6, z: S.Z - 20 });
    S.run(5);
    const C = S.ss[0].idle.cover;
    assert.ok(C && C.on, 'he took cover');
    assert.ok(!through(h, C, foeAt(S)));
  });

  it('draws the round even when no line opens', () => {
    const S = settle(fighters({ range: 30 }));
    for (let x = -12; x <= 12; x += 3) tank(S, { x: S.X + x, z: S.Z - 20 });
    for (let k = 0; k < 5; k++) { S.fire(); S.run(1.2); }
    assert.equal(out.shots.length, 5);
    assert.equal(out.dropped, 0);
    for (const s of out.shots) { assert.equal(s.why, ''); assert.ok(s.late <= 0.7); }
    assert.ok(L().stats.forced > 0);
  });

  it('lets a waiting round go when the next one comes', () => {
    const S = settle(fighters({ range: 30 }));
    S.ss[1].holder.visible = false;
    wreck(S, along(S, 0, 0.5, -1.3));
    S.fire();
    assert.equal(D.FPTrigger.held(), 1);
    S.fire();
    S.run(1);
    assert.equal(out.shots.length, 2);
    assert.equal(out.dropped, 0);
  });

  it('aims at the other man of the enemy squad and leaves the inset round alone', () => {
    const S = settle(fighters({ range: 40 }));
    const T = other(S, foeAt(S), { both: true, unit: S.foe });
    const o = T.ss[1].idle, r = T.ss[0].squadIdle;
    T.ss[0].idle.hold = T.ss[1].idle.hold = true;
    o.x = o.tx = 8; T.ss[1].holder.position.x = 8; o.plant = null; if (o.dodge) o.dodge.on = false;
    S.run(0.3);
    const chest = (s) => { const c = at(s, 'Chest'); return { x: c.x, y: c.y + 0.05, z: c.z }; };
    S.at = () => chest(T.ss[0]);
    const e = S.at(), a = tip(S.ss[0]);
    const h = wreck(S, { x: a.x + (e.x - a.x) * 0.75 - 0.8, z: a.z + (e.z - a.z) * 0.75 });
    assert.ok(through(h, tip(S.ss[1]), e));
    S.fire();
    assert.equal(out.shots.length, 1);
    assert.ok(!through(h, out.shots[0].from, out.shots[0].e));
    assert.ok(Math.hypot(out.shots[0].e.x - chest(T.ss[1]).x, out.shots[0].e.z - chest(T.ss[1]).z) < 0.2);
    assert.ok(Math.hypot(S.on.man.x - e.x, S.on.man.z - e.z) < 0.1, 'the inset keeps its man');
    assert.ok(r.on);
  });

  it('aims at another part of the same enemy hull', () => {
    const S = settle(fighters({ range: 40 }));
    S.foe.type = 'combatTank';
    const e = tank(S, foeAt(S), { owner: 'enemy' });
    e.unit = S.foe; e.heading = 0; S.crowd.update(S.live);
    const h = wreck(S, { x: e.x - 0.6, z: e.z + 8 });
    const shot = { on: { light: true, spots: null }, e: { x: e.x, y: 1.3, z: e.z }, e0: { x: e.x, y: 1.3, z: e.z }, ends: [{ x: e.x, y: 1.3, z: e.z }], target: S.foe, hit: 'armor', split: true, t: 0 };
    const q = S.ss[0].squadIdle;
    assert.ok(through(h, tip(S.ss[0]), shot.e) && through(h, tip(S.ss[1]), shot.e));
    const m = L().choose(q.trig, shot, false, false);
    assert.ok(m && !L().shut);
    assert.ok(!through(h, tip(m.s), shot.e));
    assert.ok(Math.abs(shot.e.x - e.x) <= e.hl && Math.abs(shot.e.z - e.z) <= e.hw, 'still on the hull');
    assert.ok(Math.hypot(shot.ends[0].x - shot.e.x, shot.ends[0].z - shot.e.z) < 0.01, 'the strike moves with it');
  });

  it('is not called outside the tank view and can be switched off', () => {
    const C = L(), kept = {};
    let calls = 0;
    for (const k of Object.keys(C)) if (typeof C[k] === 'function') { kept[k] = C[k]; C[k] = function (...a) { calls++; return kept[k].apply(this, a); }; }
    try {
      const S = settle(fighters({ range: 30, wrecks: [[0, -5]] }));
      assert.ok(calls > 0);
      calls = 0;
      D.FPIdle.held = 5;
      S.run(1); S.fire();
      D.FPIdle.held = 0; D.FPIdle.hulls = null;
      S.run(1); S.fire();
      assert.equal(calls, 0);
      D.FPIdle.hulls = S.crowd;
      C.on = false;
      S.run(1); S.fire();
      assert.equal(calls, 0);
    } finally { Object.assign(C, kept); }
  });

  it('leaves the simulation alone and keeps the order of the scripts', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /apart\.js"><\/script>\s*<script src="js\/fp\/farfolk\.js"><\/script>\s*<script src="js\/fp\/clearline\.js">/);
    assert.ok(!/Math\.random/.test(fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'clearline.js'), 'utf8')));
    const S = settle(fighters({ range: 30 }));
    wreck(S, along(S, 0, 0.6));
    const q = S.ss[0].squadIdle, was = JSON.stringify([S.game.units, S.game.fx, S.game.projectiles]);
    const shot = { e: { x: foeAt(S).x, y: 1.3, z: foeAt(S).z }, e0: { x: foeAt(S).x, y: 1.3, z: foeAt(S).z }, target: S.foe, split: true, t: 0 };
    L().squad(S.ss, q, S.u, S.game, S.root, [], [], new Set(), 1, false);
    shot.shooter = L().choose(q.trig, shot, false, false);
    L().holds(q.trig, shot);
    assert.equal(JSON.stringify([S.game.units, S.game.fx, S.game.projectiles]), was);
  });
});
