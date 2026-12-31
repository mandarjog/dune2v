'use strict';
// In the tank view soldiers ease round, step round when halted and face the way they run.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock', 'trigger', 'about', 'rounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('the way soldiers turn', () => {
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
  afterEach(() => { D.FPAbout.on = true; D.FPIdle.held = 0; D.FPCover.on = true; D.FPTrigger.clear(); D.FPTrigger.on = true; D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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


  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const yawOf = (S, s) => S.root.rotation.y + s.idle.yaw;
  // What a man does over a stretch: widest turn in 0.2 s, time running sideways.
  function watch(S, i) {
    const s = S.ss[i], w = { worst: 0, step: 0, side: 0, run: 0, total: 0, max: 0, steps: [] };
    let y = yawOf(S, s), p = world(s.holder), vx = 0, vz = 0;
    const h = [];
    w.tick = () => {
      const a = yawOf(S, s), q = world(s.holder), d = wrap(a - y);
      y = a; w.total += d; w.step = Math.max(w.step, Math.abs(d)); w.steps.push(d);
      h.push(Math.abs(d)); if (h.length > 12) h.shift();
      w.worst = Math.max(w.worst, h.reduce((x, z) => x + z, 0));
      vx += ((q.x - p.x) / DT - vx) * 0.15; vz += ((q.z - p.z) / DT - vz) * 0.15; p = q;
      const sp = Math.hypot(vx, vz);
      if (sp > 1.2) { w.run += DT; if ((-Math.sin(a) * vx - Math.cos(a) * vz) / sp < 0.5) w.side += DT; }
    };
    return w;
  }
  const both = (f) => { D.FPAbout.on = false; const a = f(); D.FPAbout.on = true; return [a, f()]; };
  const bare = (S, i = 0) => {
    const m = S.ss[i].idle, q = S.ss[0].squadIdle;
    D.FPAbout.reset(m);
    m.yaw = m.tyaw = m.spin = 0; m.readyUp = false; m.plant = null; q.due = 5; q.trig = null;
    return { m, q };
  };

  it('loads right after trigger.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /trigger\.js"><\/script>\s*<script src="js\/fp\/about\.js">/);
  });

  it('eases into a turn and out of it without overshooting', () => {
    const S = fighters();
    for (const dt of [1 / 60, 1 / 30, 0.1]) for (const moving of [false, true]) {
      const { m } = bare(S), sp = [];
      let y = 0, done = 0;
      for (let t = 0; t < 1.2; t += dt) {
        assert.equal(D.FPAbout.turn(m, 2.5, null, moving, dt), true);
        const d = wrap(m.yaw - y); y = m.yaw; done += d; sp.push(d / dt);
        assert.ok(d >= -1e-6 && done <= 2.5 + 1e-6, 'goes one way and stops');
      }
      const top = Math.max(...sp);
      assert.ok(top <= 6.41, 'top speed ' + top);
      assert.ok(sp[0] < top * 0.95, 'eases in');
      assert.ok(Math.abs(wrap(m.yaw - 2.5)) < 0.01, 'arrives');
      assert.ok(sp[sp.length - 1] < 0.2);
    }
  });

  it('keeps to one side when the way is straight behind', () => {
    const { m } = bare(fighters());
    let total = 0, y = 0;
    for (let i = 0; i < 60; i++) {
      D.FPAbout.turn(m, i % 2 ? -3.1 : 3.1, null, true, DT);
      total += wrap(m.yaw - y); y = m.yaw;
    }
    assert.ok(Math.abs(wrap(m.yaw - Math.PI)) < 0.1);
    assert.ok(Math.abs(total) < 3.3);
  });

  it('lets a brief flicker of direction pass and follows a lasting change', () => {
    const { m, q } = bare(fighters());
    D.FPAbout.face(m, q, null, false, 0, DT);
    const n = D.FPAbout.stats.ignored;
    for (let i = 0; i < 5; i++) assert.equal(D.FPAbout.face(m, q, null, false, 1.8, DT), 0);
    assert.equal(D.FPAbout.face(m, q, null, false, 0, DT), 0);
    assert.equal(D.FPAbout.stats.ignored, n + 1);
    let f = 0;
    for (let i = 0; i < 15; i++) f = D.FPAbout.face(m, q, null, false, 1.8, DT);
    assert.ok(Math.abs(f - 1.8) < 1e-6);
    assert.ok(Math.abs(D.FPAbout.face(m, q, null, false, 2, DT) - 2) < 1e-6, 'small changes at once');
  });

  it('steps round on the spot when halted', () => {
    const [a, b] = both(() => {
      const S = fighters(), s = S.ss[0];
      S.u.weapon.cooldownLeft = 5;
      turn(S, 0, 2.2); D.FPAbout.reset(s.idle);
      const w = watch(S, 0), n = D.FPAbout.stats.steps, p0 = world(s.holder);
      let skate = 0, lift = 0, last = null, jump = 0;
      S.run(1, () => {
        w.tick();
        const f = [at(s, 'LeftFoot'), at(s, 'RightFoot')], k = f[0].y < f[1].y ? 0 : 1;
        lift = Math.max(lift, Math.abs(f[0].y - f[1].y));
        if (last) {
          if (last.k === k) skate += Math.hypot(f[k].x - last.f[k].x, f[k].z - last.f[k].z);
          for (let j = 0; j < 2; j++) jump = Math.max(jump, f[j].distanceTo(last.f[j]));
        }
        last = { f, k };
      });
      assert.ok(Math.abs(wrap(s.idle.yaw - s.idle.tyaw)) < 0.1);
      assert.ok(world(s.holder).distanceTo(p0) < 0.2);
      return { skate, lift, jump, steps: D.FPAbout.stats.steps - n, worst: w.worst };
    });
    assert.ok(b.steps >= 3, 'steps ' + b.steps);
    assert.ok(b.lift > 0.05);
    assert.ok(b.skate < a.skate * 0.8, b.skate + ' ' + a.skate);
    assert.ok(b.jump < 0.2, 'foot jump ' + b.jump);
    assert.ok(b.worst <= 1.3);
  });

  it('runs to cover facing the way and gets there in time', () => {
    const [a, b] = both(() => {
      made = 40;
      const S = squad({ wrecks: [[0, -5]] });
      turn(S, 0, 2.8); turn(S, 1, -2.8);
      const w = [watch(S, 0), watch(S, 1)], t = [0, 0];
      let now = 0;
      S.run(5, () => {
        now += DT;
        for (let i = 0; i < 2; i++) {
          const F = S.ss[i].idle.fight;
          if (F && F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; }
          if (!t[i]) { w[i].tick(); if (held(S.ss[i])) t[i] = now; }
          assert.ok(S.skin(world(S.ss[i].holder)) > -0.2, 'stays out of the wreck');
        }
      });
      assert.ok(t[0] > 0, 'reaches cover ' + t);
      return { t: t[0], worst: Math.max(w[0].worst, w[1].worst), side: w[0].side + w[1].side };
    });
    assert.ok(b.worst <= 1.3, 'turn ' + b.worst);
    assert.ok(b.worst < a.worst);
    assert.ok(b.side <= a.side + 0.05 && b.side < 0.3, b.side + ' ' + a.side);
    assert.ok(b.t < a.t + 0.8, b.t + ' ' + a.t);
  });

  it('gets out of the way of an oncoming hull quickly', () => {
    const [a, b] = both(() => {
      const S = fighters({ hulls: [[-14, 0]] }), h = S.live[0], n = D.FPAbout.stats.escapes;
      h.speed = 8;
      let inside = 0;
      S.run(3, () => {
        for (const s of S.ss) {
          const p = world(s.holder);
          if (Math.abs(p.x - h.x) < 3 && Math.abs(p.z - h.z) < 1.5) inside += DT;
        }
      });
      return { inside, escapes: D.FPAbout.stats.escapes - n };
    });
    assert.ok(b.escapes > 0);
    assert.ok(b.inside <= a.inside + 0.05, b.inside + ' ' + a.inside);
    const { m, q } = bare(fighters());
    const g = { x: 0, z: 0, tx: 3, tz: 0, sp: 0, lane: {}, wx: -Math.sin(2 + q.yaw) * 3, wz: -Math.cos(2 + q.yaw) * 3, fx: 0, fz: 0 };
    D.FPAbout.squad([], null);
    D.FPAbout.face(m, q, g, true, 0, DT);
    assert.ok(Math.abs(D.FPAbout.face(m, q, g, true, 2, DT) - 2) < 1e-6, 'no waiting');
    assert.equal(D.FPAbout.dodgePace(m, g, 5, 8, 3, 2, 2, DT), 3, 'no holding back');
    let y = 0;
    for (let i = 0; i < 12; i++) D.FPAbout.turn(m, 2.5, g, true, DT);
    y = m.yaw;
    assert.ok(y > 1.5, 'turned ' + y);
  });

  it('goes round a standing hull and a stone', () => {
    for (const o of [{ hulls: [[0, -7]] }, { stones: [[0, -7, 2, 2]] }]) {
      const [a, b] = both(() => {
        made = 50;
        D.FPCover.on = false;
        const S = fighters(o), w = watch(S, 0);
        let inside = 0;
        S.run(3, () => {
          w.tick();
          for (const s of S.ss) {
            const p = world(s.holder), x = p.x - S.X, z = p.z - S.Z + 7;
            if (o.hulls ? Math.abs(x) < 3 && Math.abs(z) < 1.5 : Math.hypot(x, z) < 1.5) inside += DT;
          }
        }, -6);
        D.FPCover.on = true;
        return { inside, worst: w.worst, off: off(S.ss[0]), side: w.side };
      });
      assert.ok(b.worst <= 1.3, 'turn ' + b.worst);
      assert.ok(b.inside <= a.inside + 0.05, b.inside + ' ' + a.inside);
      assert.ok(b.off <= a.off + 0.5, b.off + ' ' + a.off);
    }
  });

  it('keeps the ready shooter firing', () => {
    const S = fighters();
    turn(S, 0, 2.8); turn(S, 1, 2.8);
    S.fire();
    S.run(0.8);
    assert.equal(out.shots.length, 1);
    assert.ok(out.shots[0].late > 0 && out.shots[0].late <= D.FPTrigger.HOLD);
    assert.equal(out.shots[0].why, '');
    turn(S, 0, 2.6);
    S.fire();
    assert.equal(out.shots[1].i, 1);
    S.run(1);
    shock(S, 0);
    S.fire();
    S.run(0.5);
    assert.equal(out.shots[2].i, 1);
    assert.ok(S.ss[0].idle.shock.on, 'the blast reaction goes on');
    assert.equal(out.dropped, 0);
  });

  it('leaves a knocked down man to the blast and turns on afterwards', () => {
    const S = fighters(), s = S.ss[0];
    shock(S, 0);
    assert.equal(kindOf(s), 'knock');
    let y = yawOf(S, s), worst = 0;
    S.run(5, () => {
      const a = yawOf(S, s);
      if (!(s.idle.shock && s.idle.shock.on)) worst = Math.max(worst, Math.abs(wrap(a - y)));
      y = a;
      assert.ok(Number.isFinite(a + at(s, 'LeftFoot').y));
    });
    assert.ok(!kindOf(s) || kindOf(s) !== 'knock');
    assert.ok(worst < 0.2, 'step ' + worst);
  });

  it('does nothing outside the tank view or to the simulation', () => {
    const S0 = fighters();
    D.FPIdle.hulls = null;
    const face0 = D.FPAbout.face, turn0 = D.FPAbout.turn;
    let used = 0;
    D.FPAbout.face = (...a) => { const r = face0(...a); if (r !== a[4]) used++; return r; };
    D.FPAbout.turn = (...a) => { const r = turn0(...a); if (r) used++; return r; };
    try {
      turn(S0, 0, 2);
      S0.run(0.5);
    } finally { D.FPAbout.face = face0; D.FPAbout.turn = turn0; }
    assert.equal(used, 0);
    assert.ok(Math.abs(S0.ss[0].idle.yaw) < 0.5, 'the old way turns him');
    assert.equal(D.FPAbout.stepping(S0.ss[0].idle), false);
    D.FPAbout.squad([], null);
    D.FPIdle.hulls = S0.crowd;
    D.FPAbout.face(S0.ss[0].idle, S0.ss[0].squadIdle, null, false, 0, DT);
    D.FPIdle.hulls = null;
    D.FPAbout.pose(S0.ss[0].idle, S0.ss[0].squadIdle, DT, false, 10);
    assert.equal(S0.ss[0].idle.about.on, false);
    const S = fighters(), { m, q } = bare(S);
    const was = JSON.stringify(S.game);
    D.FPAbout.face(m, q, null, false, 1, DT);
    D.FPAbout.turn(m, 1, null, false, DT);
    assert.equal(JSON.stringify(S.game), was);
    D.FPIdle.held = 1;
    assert.equal(D.FPAbout.turn(m, 1, null, false, DT), false);
    assert.equal(D.FPAbout.face(m, q, null, false, 1.5, DT), 1.5);
    D.FPIdle.held = 0;
    assert.ok(!/Math\.random/.test(fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'about.js'), 'utf8')));
  });
});
