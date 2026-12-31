'use strict';
// In the tank view soldiers keep apart from each other and go round jammed hulls.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock', 'trigger', 'about', 'rounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
if (fs.existsSync(path.join(__dirname, '..', 'js', 'fp', 'apart.js'))) require(path.join(__dirname, '..', 'js', 'fp', 'apart.js'));

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers keeping apart', () => {
  let THREE, made = 0, made2 = 0, out;
  const alive = [];
  const clear = () => { for (const S of alive.splice(0)) { S.root.removeFromParent(); for (const s of S.ss) if (s.idle) { s.idle.gone = true; if (s.idle.folk) s.idle.folk.at = -1e6; } } };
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
  afterEach(() => { clear(); D.FPAbout.on = true; D.FPIdle.held = 0; D.FPCover.on = true; D.FPTrigger.clear(); D.FPTrigger.on = true; D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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
  function squad({ wrecks = [], stones = [], hulls = [], dist = 10, base = null, at = [0, 0] } = {}) {
    const X = base ? base.X + at[0] : 100 + (made++) * 60, Z = base ? base.Z + at[1] : 300;
    const crowd = base ? base.crowd : D.FPDrive.crowd();
    const live = base ? base.live : hulls.map(([dx, dz, heading = 0]) => Object.assign(D.FPDrive.body('combatTank'), { x: X + dx, z: Z + dz, heading, speed: 0 }));
    crowd.update(live);
    D.FPIdle.hulls = crowd;
    if (!base) D.FPDetour.use({ ground: D.FPDetour.field('ground', stones.map(([dx, dz, r, h]) => ({ x: X + dx, z: Z + dz, a: r, b: r, h }))) });
    const scene = base ? base.scene : new THREE.Group(), root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    scene.add(root);
    root.position.set(X, 0, Z);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const foe = { id: 900 + made, x: X / 10, y: (Z - 24) / 10, hp: 400, owner: 'enemy', type: 'infantry' };
    const u = { id: 100 + made + (base ? 50 + made2++ : 0), x: X / 10, y: Z / 10, hp: 400, owner: 'player', type: 'infantry', facing: -Math.PI / 2, order: { type: 'attack', targetId: foe.id }, weapon: { cooldownLeft: 0 } };
    const list = wrecks.map(([dx, dz, heading = 0]) => {
      const obj = new THREE.Group(); obj.position.set(X + dx, 0, Z + dz); scene.add(obj);
      return { key: { sink: 0, age: 20, out: 0, v: { obj, u: { type: 'combatTank', hp: 0 }, hull: heading, info: { height: 3 }, drive: D.FPDrive.body('combatTank') } } };
    });
    const game = base ? base.game : { units: [u, foe], buildings: [], speedMult: 1, fx: [], projectiles: [], wrecks: { list } };
    if (base) { game.units.push(u, foe); foe.id += 50 + made2; u.order.targetId = foe.id; }
    const S = { X, Z, root, scene, ss, u, foe, game, mz, crowd, live, list, dist, ter: { heightAt: () => 0 }, aim: true };
    S.step = (speed = 0, aiming = true) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      root.position.z += speed * DT; u.y = root.position.z / 10; u.x = root.position.x / 10;
      if (S.aim) { u.facing = Math.atan2(foe.y - u.y, foe.x - u.x); root.rotation.y = D.FPFrame.yaw(u.facing); }
      else if (speed) root.rotation.y = speed < 0 ? 0 : Math.PI;
      for (const w of list) w.key.age += DT;
      for (const h of live) { h.x += Math.cos(h.heading) * h.speed * DT; h.z += Math.sin(h.heading) * h.speed * DT; }
      if (live.length && !base) crowd.update(live);
      D.FPIdle.update(ss, DT, Math.abs(speed), aiming, u, game, root, S.ter, S.dist);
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
    alive.push(S);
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

  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const pos = (s) => world(s.holder);
  const gapOf = (h, p) => {
    const c = Math.cos(h.heading), n = Math.sin(h.heading), dx = p.x - h.x, dz = p.z - h.z;
    const a = Math.abs(dx * c + dz * n) - h.hl, b = Math.abs(dz * c - dx * n) - h.hw;
    return a > 0 || b > 0 ? Math.hypot(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
  };
  const deep = (h, p) => {
    const c = Math.cos(h.heading), n = Math.sin(h.heading), dx = p.x - h.x, dz = p.z - h.z;
    return Math.abs(dx * c + dz * n) < h.hl * 0.8 && Math.abs(dz * c - dx * n) < h.hw * 0.8;
  };
  const setOff = (S, i, dx, dz) => {
    const m = S.ss[i].idle, q = S.ss[0].squadIdle, p = pos(S.ss[i]);
    const g = (m.dodge = Object.assign(m.dodge || { vx: 0, vz: 0, sp: 0, go: false, hull: null, side: 0, turn: 0, turnHull: null, face: 0, faceHull: null, yaw: 0, fx: 0, fz: 0, wx: 0, wz: 0, tx: 0, tz: 0, lane0: 0.2 }, { on: true, far: 0, cut: false, rock: false, x: p.x + dx, z: p.z + dz, vx: 0, vz: 0 }));
    g.tx = g.x; g.tz = g.z; m.plant = null;
    const X = g.x - q.px, Z = g.z - q.pz;
    m.x = m.tx = X * q.c - Z * q.sn; m.z = m.tz = X * q.sn + Z * q.c;
    m.s.holder.position.x = m.x; m.s.holder.position.z = m.z;
    return g;
  };
  const up = (S) => { for (const s of S.ss) { const F = s.idle.fight; if (F && F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; } } };
  function watch(list) {
    const w = { least: 9, overlap: 0, inside: 0, step: 0, turn: 0, off: 0, cut: 0, rev: 0, nan: 0 }, was = new Map();
    w.tick = () => {
      const all = [];
      for (const S of list) for (const s of S.ss) {
        const p = pos(s), y = S.root.rotation.y + s.idle.yaw, o = was.get(s);
        if (!Number.isFinite(p.x + p.z + y)) w.nan++;
        if (o) {
          const dx = p.x - o.x, dz = p.z - o.z, l = Math.hypot(dx, dz), l0 = Math.hypot(o.dx, o.dz);
          w.step = Math.max(w.step, l); w.turn = Math.max(w.turn, Math.abs(wrap(y - o.y)));
          if (l > 0.02 && l0 > 0.02 && (dx * o.dx + dz * o.dz) / (l * l0) < -0.3) w.rev++;
          was.set(s, { x: p.x, z: p.z, y, dx, dz });
        } else was.set(s, { x: p.x, z: p.z, y, dx: 0, dz: 0 });
        if (list[0].live.some((h) => deep(h, p))) w.inside += DT;
        if (s.idle.dodge && s.idle.dodge.on && s.idle.dodge.cut) w.cut += DT;
        w.off = Math.max(w.off, off(s));
        all.push(p);
      }
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const d = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z);
        w.least = Math.min(w.least, d);
        if (d < 0.5) w.overlap += DT;
      }
    };
    return w;
  }
  const runAll = (list, secs, each, speeds = []) => {
    for (let t = 0; t < secs; t += DT) { list.forEach((S, i) => { S.step(speeds[i] || 0); up(S); }); if (each) each(); }
  };
  const open = (o) => { D.FPCover.on = false; return fighters(o); };

  it('loads right after about.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /about\.js"><\/script>\s*<script src="js\/fp\/apart\.js">/);
  });

  it('passes a man coming head on without touching or jumping', () => {
    const A = open({ hulls: [[9, 0]] }), B = fighters({ base: A, at: [0, -6] });
    B.ss[1].holder.visible = false; A.ss[1].holder.visible = false;
    setOff(A, 0, 0, -6); setOff(B, 0, 0, 6);
    const w = watch([A, B]);
    // Only the two runners count.
    const one = { least: 9 };
    runAll([A, B], 2.5, () => { w.tick(); one.least = Math.min(one.least, pos(A.ss[0]).distanceTo(pos(B.ss[0]))); });
    assert.ok(one.least > 0.6, 'least ' + one.least);
    assert.ok(w.step < 0.25, 'step ' + w.step);
    assert.ok(w.turn < 0.2, 'turn ' + w.turn);
    assert.ok(w.rev < 3, 'reversals ' + w.rev);
    assert.ok(off(A.ss[0]) < 0.5 && off(B.ss[0]) < 0.5, 'back in place');
    assert.equal(w.nan, 0);
  });

  it('goes round a man holding his ground', () => {
    const A = open({ hulls: [[9, 0]] }), B = fighters({ base: A, at: [0, -3] });
    A.ss[1].holder.visible = false; B.ss[1].holder.visible = false;
    const b = pos(B.ss[0]);
    setOff(A, 0, 0, -6);
    let least = 9;
    const w = watch([A]);
    runAll([A, B], 2.5, () => { w.tick(); least = Math.min(least, pos(A.ss[0]).distanceTo(pos(B.ss[0]))); });
    assert.ok(least > 0.6, 'least ' + least);
    assert.ok(pos(B.ss[0]).distanceTo(b) < 0.1, 'the standing man stays');
    assert.ok(off(A.ss[0]) < 0.5);
  });

  it('keeps mates and other squads from standing on one spot beside a hull', () => {
    const A = open({ hulls: [[0, 0]] }), B = fighters({ base: A, at: [0.2, 0.1] }), C = fighters({ base: A, at: [-0.2, 0] });
    const w = watch([A, B, C]);
    runAll([A, B, C], 2);
    runAll([A, B, C], 1, w.tick);
    assert.ok(w.least > 0.6, 'least ' + w.least);
    assert.equal(w.inside, 0);
    assert.ok(w.off < 6, 'off ' + w.off);
  });

  it('keeps running squads apart on open ground', () => {
    const A = open(), B = fighters({ base: A, at: [0.3, 8] });
    A.aim = B.aim = false;
    B.root.rotation.y = Math.PI; A.root.rotation.y = 0;
    for (const S of [A, B]) { S.u.order = { type: 'move' }; }
    B.root.position.z = A.Z - 8;
    runAll([A, B], 0.8);
    const w = watch([A, B]);
    runAll([A, B], 2.2, w.tick, [-6, 6]);
    assert.ok(w.least > 0.5, 'least ' + w.least);
    runAll([A, B], 1, null, [-6, 6]);
    for (const S of [A, B]) for (const s of S.ss) assert.ok(off(s) < 0.3, 'back in place ' + off(s));
  });

  it('keeps apart round stones and out of them', () => {
    const A = open({ stones: [[0, -6, 1.2, 1.5], [3, -9, 1, 1.5]] }), B = fighters({ base: A, at: [-0.8, 0.5] }), C = fighters({ base: A, at: [0.5, 1.5] });
    const list = [A, B, C];
    for (const S of list) S.u.order = { type: 'move' };
    runAll(list, 1.5);
    const w = watch(list);
    let stone = 0;
    runAll(list, 2.5, () => {
      w.tick();
      for (const S of list) for (const s of S.ss) if (Math.hypot(pos(s).x - A.X, pos(s).z - A.Z + 6) < 1) stone += DT;
    }, [-6, -6, -6]);
    assert.ok(w.least > 0.5, 'least ' + w.least);
    assert.ok(stone < 0.1, 'in stone ' + stone);
    assert.ok(w.step < 0.3, 'step ' + w.step);
  });

  it('crosses another man on the way to cover and still gets there', () => {
    const A = squad({ wrecks: [[0, -5]] });
    const w = watch([A]);
    let reached = 0, least = 9, swapped = false;
    A.run(5, () => {
      up(A);
      if (!swapped && A.ss.every((s) => s.idle.cover && s.idle.cover.on)) {
        swapped = true;
        const a = A.ss[0].idle, b = A.ss[1].idle;
        for (const [m, o] of [[a, b], [b, a]]) { m.dodge.x = A.X + (o.cover.x > A.X ? 2.5 : -2.5); m.dodge.z = A.Z + 1; }
        w.step = 0;
      }
      if (swapped) { w.tick(); least = Math.min(least, pos(A.ss[0]).distanceTo(pos(A.ss[1]))); }
      reached = Math.max(reached, A.ss.filter(held).length);
    });
    assert.ok(swapped);
    assert.equal(reached, 2);
    assert.ok(least > 0.55, 'least ' + least);
  });

  it('goes round a jam when left behind', () => {
    for (const hulls of [[[0, -6]], [[-4, -5], [4, -5.5]], [[-5, -4], [3.5, -4], [0, -9.5]]]) {
      const A = open({ hulls });
      setOff(A, 0, 0, -13); setOff(A, 1, 0, -14);
      const w = watch([A]);
      runAll([A], 4, w.tick);
      assert.equal(w.inside, 0);
      assert.equal(w.cut, 0);
      assert.ok(w.step < 0.3, 'step ' + w.step);
      for (const s of A.ss) assert.ok(off(s) < 1, 'rejoined ' + off(s));
      clear();
    }
  });

  it('ends a cut once past the hull, and drops it among stones', () => {
    const A = open({ hulls: [[0, -14]] });
    const g = setOff(A, 0, 0, -9);
    g.cut = true;
    runAll([A], 1.2);
    assert.equal(g.cut, false);
    const B = open({ stones: [[0, -3, 1.2, 1.5]] });
    B.u.order = { type: 'move' };
    const h = setOff(B, 0, 0, 0);
    h.rock = true; h.cut = true;
    runAll([B], 0.8, null, [-6]);
    assert.equal(h.cut, false);
  });

  it('still cuts through when there is no way round', () => {
    const ring = [];
    for (let i = -2; i <= 2; i++) ring.push([i * 7, -5]);
    const A = open({ hulls: ring.concat([[-16, -8], [16, -8], [0, -12], [-7, -12], [7, -12], [-14, -12], [14, -12], [-16, -10], [16, -10], [-14, -5], [14, -5]]) });
    setOff(A, 0, 0, -8.5);
    const g = A.ss[0].idle.dodge;
    g.far = 1.2; g.x = A.X; g.z = A.Z - 8.5;
    A.root.position.z += 4;
    runAll([A], 4);
    assert.ok(off(A.ss[0]) < 1.5, 'rejoined ' + off(A.ss[0]));
  });

  it('keeps the ready shooter firing and leaves a knocked down man alone', () => {
    const A = open({ hulls: [[9, 0]] }), B = fighters({ base: A, at: [0, -3] });
    shock(B, 0);
    const b = B.ss[0].idle, S = b.shock;
    setOff(A, 0, 0, -6);
    for (let i = 0; i < 40; i++) {
      runAll([A, B], DT);
      if (S.held && S.on && S.t > 0) {
        const g = b.dodge, ex = g.x - S.x0, ez = g.z - S.z0;
        assert.ok(Math.abs(ex * S.uz - ez * S.ux) < 1e-6, 'thrown along the blast');
      }
    }
    runAll([A, B], 2);
    A.fire();
    runAll([A, B], 1);
    assert.ok(out.shots.length >= 1);
    assert.equal(out.shots[0].why, '');
  });


  it('keeps dodging until he is within reach of the way round stones', () => {
    for (const [speed, stone] of [[0, -0.7], [0, -3.5], [-6, -3.5]]) {
      const A = open({ stones: [[stone, stone === -0.7 ? -0.4 : -2, 1.2, 1.5], [0, -6, 1.2, 1.5], [0.5, -12, 1.2, 1.5], [-1, -18, 1.2, 1.5], [0, -24, 1.2, 1.5]] });
      A.u.order = { type: 'move' };
      const s = A.ss[0], m = s.idle, limit = D.FPDetour.KINDS.ground.roam * 1.4;
      runAll([A], 0.3, null, [speed]);
      const g = setOff(A, 0, 0, 0), q = A.ss[0].squadIdle;
      g.x = q.px + m.homeX * q.c + m.homeZ * q.sn + 2; g.z = q.pz - m.homeX * q.sn + m.homeZ * q.c + 9;
      g.tx = g.x; g.tz = g.z;
      m.x = m.tx = m.homeX + 2 * q.c - 9 * q.sn; m.z = m.tz = m.homeZ + 2 * q.sn + 9 * q.c;
      s.holder.position.x = m.x; s.holder.position.z = m.z;
      const w = watch([A]);
      w.tick();
      let was = off(s), handed = false, back = 9, t = 0;
      runAll([A], 2, () => {
        t += DT; w.tick();
        assert.ok(w.step < 0.4, 'step ' + w.step);
        if (was > limit + 0.3) {
          assert.ok(g.on && !g.rock, 'still dodging at ' + was);
          const aim = Math.hypot(g.tx - q.px - m.homeX * q.c - m.homeZ * q.sn, g.tz - q.pz + m.homeX * q.sn - m.homeZ * q.c);
          assert.ok(aim < limit - 0.5, 'makes for his place, ' + aim + ' m off it');
        }
        if (g.on && g.rock) { handed = true; assert.ok(off(s) <= limit + 0.01); }
        if (off(s) <= limit && back === 9) back = t;
        was = off(s);
      }, [speed]);
      assert.ok(w.step < 0.4, 'step ' + w.step);
      assert.ok(back < 1.2, 'back within the limit after ' + back);
      assert.ok(handed, 'handed over');
      clear();
    }
  });

  it('does not jump to a shift left over from before he went to cover', () => {
    const A = open({ stones: [[3, -3, 1, 1.5]] });
    const s = A.ss[0], m = s.idle;
    m.rock = D.FPDetour.walker(1);
    m.rock.ox = 4; m.rock.oz = 1; m.rock.tx = 3;
    if (m.dodge) m.dodge.on = m.dodge.rock = false;
    m.x = m.tx = m.homeX; m.z = m.tz = m.homeZ;
    s.holder.position.x = m.x; s.holder.position.z = m.z;
    const w = watch([A]);
    w.tick();
    runAll([A], 0.5, w.tick);
    assert.ok(w.step < 0.4, 'step ' + w.step);
  });

  const fall = (s, x, z) => {
    const p = s.holder.parent.worldToLocal(new THREE.Vector3(x, 0, z));
    s.holder.position.set(p.x, 0, p.z);
    D.FPIdle.release(s);
    s.model.rotation.x = -Math.PI / 2;
    s.holder.updateMatrixWorld(true);
    return (o) => {
      const a = at(s, 'Head'), b = at(s, 'LeftFoot').add(at(s, 'RightFoot')).multiplyScalar(0.5);
      const ex = b.x - a.x, ez = b.z - a.z, l = ex * ex + ez * ez || 1, k = Math.max(0, Math.min(1, ((o.x - a.x) * ex + (o.z - a.z) * ez) / l));
      return Math.hypot(o.x - a.x - ex * k, o.z - a.z - ez * k);
    };
  };
  const fallen = (A) => { const B = squad({ base: A, at: [8, 8] }); B.u.hp = 0; return B; };

  it('keeps moved spots, refuges and released men off fallen men', () => {
    const A = open({ hulls: [[9, 0]] }), B = fallen(A), s = A.ss[0];
    const p = pos(s), d = fall(B.ss[0], p.x, p.z);
    const g = setOff(A, 0, 0, 5);
    runAll([A], 2);
    assert.ok(d(pos(s)) > 0.5, 'released man ' + d(pos(s)));
    assert.ok(d({ x: g.tx, z: g.tz }) > 0.5, 'moved spot');
    const R = D.FPApart.refuge(s.idle, g, p.x, p.z);
    assert.ok(d(R) > 0.5, 'refuge ' + d(R));
    assert.equal(D.FPApart.crowded(s.idle, p.x, p.z), true);
    g.x = p.x; g.z = p.z;
    for (let i = 0; i < 60; i++) D.FPApart.stand(s.idle, g, DT);
    assert.ok(d(g) > 0.5, 'stood off ' + d(g));
    // The spot is free again once he has sunk away.
    B.root.removeFromParent();
    runAll([A], 2);
    assert.ok(off(s) < 0.3, 'back in place ' + off(s));
  });

  it('does not take cover on a fallen man', () => {
    const A = squad({ wrecks: [[0, -5]] }), B = fallen(A);
    A.run(5, () => up(A));
    const s = A.ss[0], C = s.idle.cover;
    assert.ok(held(s));
    const d = fall(B.ss[0], C.x, C.z);
    A.run(5, () => up(A));
    assert.ok(d(pos(s)) > 0.4, 'cover ' + d(pos(s)));
    for (const o of A.ss) if (o.idle.cover && o.idle.cover.on) assert.ok(d(o.idle.cover) > 0.4);
  });

  it('forgets the men of an earlier game', () => {
    const A = open({ hulls: [[9, 0]] }), B = fighters({ base: A, at: [0.3, 0] });
    runAll([A, B], 0.5);
    const C = open({ hulls: [[9, 0]] });
    C.root.position.set(A.X, 0, A.Z); C.u.x = A.X / 10; C.u.y = A.Z / 10;
    runAll([C], 0.5);
    assert.ok(C.ss[0].idle.apart.id <= 2);
    assert.ok(off(C.ss[0]) < 0.3, 'off ' + off(C.ss[0]));
  });

  it('is never called in flight or while flight poses are baked', () => {
    const A = open({ stones: [[0, -3, 1, 1.5]], hulls: [[9, 0]] });
    const was = {}, n = { calls: 0 };
    for (const k of Object.keys(D.FPApart)) if (typeof D.FPApart[k] === 'function') { was[k] = D.FPApart[k]; D.FPApart[k] = (...a) => { n.calls++; return was[k](...a); }; }
    try {
      D.FPCover.on = true;
      D.FPIdle.held = 5;
      setOff(A, 0, 0, 3);
      runAll([A], 0.5);
      D.FPIdle.release(A.ss[1]);
      D.FPIdle.held = 0; D.FPIdle.hulls = null;
      runAll([A], 0.5);
      assert.equal(n.calls, 0);
    } finally { Object.assign(D.FPApart, was); }
  });

  it('does nothing outside the tank view or to the simulation', () => {
    const A = open({ hulls: [[9, 0]] }), B = fighters({ base: A, at: [0, -6] });
    setOff(A, 0, 0, -6); setOff(B, 0, 0, 6);
    const was = JSON.stringify(A.game);
    runAll([A, B], 0.5);
    const now = JSON.parse(JSON.stringify(A.game)), then = JSON.parse(was);
    assert.deepEqual(now.units.map((u) => [u.x, u.y, u.hp]), then.units.map((u) => [u.x, u.y, u.hp]));
    const n = JSON.stringify(D.FPApart.stats);
    D.FPIdle.held = 1;
    assert.equal(D.FPApart.live(), false);
    D.FPIdle.held = 0;
    D.FPIdle.hulls = null;
    assert.equal(D.FPApart.live(), false);
    runAll([A, B], 0.5);
    assert.equal(JSON.stringify(D.FPApart.stats), n);
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'apart.js'), 'utf8');
    assert.ok(!/Math\.random/.test(src));
  });
});
