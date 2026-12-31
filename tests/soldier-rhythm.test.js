'use strict';
// In the tank view squads that fire together in the game are drawn firing in their own rhythm.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock', 'trigger', 'about', 'apart', 'rounds', 'clearline', 'rhythm']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const DT = 1 / 30;

describe('squads in their own rhythm', () => {
  let THREE, made = 0, out, frameN = 0;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
    D.FPTrigger.bind({ tracer: (a, b) => out.tracers.push({ a: { ...a }, b: { ...b } }), flash: (a) => out.flashes.push({ ...a }), strike: () => out.strikes++ });
    D.FPTrigger.seen = (id, i, from, e, S) => {
      if (i < 0) { out.dropped++; return; }
      const m = S.R.ss[i].idle;
      out.shots.push({ id, f: frameN, rh: S.rh, kill: S.rhKill, dead: S.R.u.hp <= 0, atDead: !!S.target && S.target.hp <= 0, i, from: { ...from }, e: { ...e }, late: S.t, why: D.FPTrigger.unable(m, S.R.q, e.x, e.z, true), tip: tip(m.s), shock: !!(m.shock && m.shock.on) });
    };
  });
  beforeEach(() => { out = { tracers: [], flashes: [], strikes: 0, shots: [], dropped: 0 }; D.FPTrigger.clear(); D.FPRhythm.on = true; D.FPRhythm.error = ''; });
  afterEach(() => { D.FPTrigger.clear(); D.FPRhythm.on = true; D.FPTrigger.on = true; D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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
  let lineAt = null;
  function squad({ wrecks = [], stones = [], hulls = [], dist = 10 } = {}) {
    const X = lineAt ? lineAt.x : 100 + (made++) * 60, Z = 300;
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
    let game = { units: [u, foe], buildings: [], speedMult: 1, fx: [], projectiles: [], wrecks: { list } };
    if (lineAt) { if (lineAt.game) { game = lineAt.game; game.units.push(u, foe); } else lineAt.game = game; u.id = 200 + lineAt.i * 2; foe.id = 201 + lineAt.i * 2; u.order.targetId = foe.id; }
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


  // A line of squads, each with its own enemy.
  function line(n) {
    const list = [], x0 = 100 + (made++) * 60;
    lineAt = { x: x0, game: null, i: 0 };
    for (let i = 0; i < n; i++) { lineAt.x = x0 + i * 5; lineAt.i = i; list.push(fighters()); }
    const game = lineAt.game;
    lineAt = null;
    D.FPTrigger.clear();
    const L = { list, game, draw: [], sounds: [] };
    L.step = () => {
      for (const s of list) {
        s.u.weapon.cooldownLeft = Math.max(0, s.u.weapon.cooldownLeft - DT);
        if (s.u.hp <= 0) continue;
        s.u.facing = Math.atan2(s.foe.y - s.u.y, s.foe.x - s.u.x); s.root.rotation.y = D.FPFrame.yaw(s.u.facing);
        D.FPIdle.update(s.ss, DT, 0, true, s.u, game, s.root, s.ter, s.dist);
      }
      for (const f of L.draw.splice(0)) f();
      D.FPTrigger.update(DT, true);
      frameN++;
    };
    L.run = (secs) => { for (let t = 0; t < secs; t += DT) L.step(); };
    L.volley = (o = {}) => {
      for (const [i, s] of list.entries()) {
        if (o.only !== undefined && o.only !== i) continue;
        s.u.weapon.cooldownLeft = 2.4;
        const kill = o.kill === i;
        if (kill) { s.foe.hp = 0; game.fx.push({ type: 'explode', kill: 'infantry', x: s.foe.x, y: s.foe.y }); }
        else if (o.hurt) s.foe.hp -= 5;
        game.fx.push({ type: 'tracer', src: s.u.id, wk: 'bullet', x0: s.u.x, y0: s.u.y, x1: s.foe.x, y1: s.foe.y, owner: s.u.owner });
        game.fx.push({ type: 'muzzle', src: s.u.id, wk: 'bullet', x: s.u.x, y: s.u.y });
        L.draw.push(() => {
          const a = s.mz.getWorldPosition(new THREE.Vector3()), b = new THREE.Vector3(s.foe.x * 10, 1.2, s.foe.y * 10);
          const on = { light: true, gun: null, spots: null, man: { x: b.x, y: b.y, z: b.z }, own: !!o.own };
          const t = D.FPTrigger.take(a, b, 'bullet', 'soft', on);
          s.shot = t;
          if (!t) return;
          const ends = [0, 1, 2].map(() => ({ x: b.x, y: b.y, z: b.z, on: t.on }));
          D.FPTrigger.drew(t, ends, true, on.man, 0.07);
          assert.equal(D.FPTrigger.flash(a, { x: 0, y: 0, z: -1 }, 'bullet'), true);
          L.sounds.push({ id: s.u.id, t: D.FPRhythm.sound(s.u.id), f: frameN });
        });
      }
      L.step();
    };
    L.run(1.5);
    for (const s of list) for (const o of s.ss) { const F = o.idle.fight; if (F && F.gnd) { F.gnd.want = F.gnd.keep = false; F.gnd.cool = 99; F.gnd.u = 0; } }
    L.run(0.5);
    out.shots.length = 0; out.tracers.length = 0; out.flashes.length = 0; out.strikes = 0; out.dropped = 0;
    return L;
  }
  const unison = (shots) => { const c = {}; for (const s of shots) c[s.f] = (c[s.f] || 0) + 1; return Object.values(c).filter((v) => v >= 3).reduce((a, b) => a + b, 0); };
  const heldOnes = (L) => L.list.filter((s) => s.shot && s.shot.state === 'wait' && s.shot.rhMax > 0);
  const heldLate = (L) => heldOnes(L).sort((a, b) => b.shot.rhAt - a.shot.rhAt)[0];

  it('spreads a volley over its own beats and keeps every shot', () => {
    const L = line(8);
    D.FPRhythm.on = false;
    L.volley(); L.run(2);
    assert.equal(unison(out.shots), 8);
    assert.equal(out.shots.length, 8);
    out.shots.length = 0; out.tracers.length = 0; out.flashes.length = 0; out.strikes = 0;
    D.FPRhythm.on = true;
    const f0 = frameN;
    L.volley();
    assert.ok(out.shots.length >= 1, 'one of them fires at once');
    const w = heldLate(L);
    assert.ok(w, 'others wait');
    assert.equal(w.shot.R.beat, w.shot);
    L.run(0.6);
    assert.equal(out.shots.length, 8);
    assert.equal(unison(out.shots), 0);
    assert.equal(out.tracers.length, 8);
    assert.equal(out.flashes.length, 8);
    assert.equal(out.strikes, 24);
    for (const s of out.shots) {
      assert.ok((s.f - f0) * DT <= D.FPRhythm.MAX + 1e-6);
      assert.equal(s.why, '');
      assert.ok(s.tip.distanceTo(new THREE.Vector3(s.from.x, s.from.y, s.from.z)) < 0.35);
      const snd = L.sounds.slice(8).find((k) => k.id === s.id);
      assert.ok(Math.abs(snd.t - s.rh) < 0.08, 'the sound goes with the shot');
    }
    assert.ok(kicked(w.ss[w.shot.shooter.i]));
  });

  it('gives each squad a rhythm of its own', () => {
    const L = line(5), by = {};
    for (let k = 0; k < 5; k++) {
      const n = out.shots.length;
      L.volley(); L.run(2);
      for (const s of out.shots.slice(n)) (by[s.id] = by[s.id] || []).push(s.rh);
    }
    assert.equal(out.shots.length, 25);
    assert.equal(unison(out.shots), 0);
    assert.ok(Object.values(by).filter((l) => Math.max(...l) - Math.min(...l) > 0.06).length >= 3);
  });

  it('lets a lone shot and a killing shot go at once', () => {
    const L = line(6);
    L.volley({ only: 0 });
    assert.equal(out.shots.length, 1);
    L.run(2);
    out.shots.length = 0;
    L.volley({ kill: 3 });
    const k = out.shots.find((s) => s.id === L.list[3].u.id);
    assert.ok(k && k.kill && k.rh === 0);
    L.run(0.6);
    assert.equal(unison(out.shots), 0);
  });

  it('keeps shots at the driven tank shorter', () => {
    const L = line(8);
    L.volley({ own: true }); L.run(0.6);
    assert.equal(out.shots.length, 8);
    for (const s of out.shots) assert.ok(s.rh <= D.FPRhythm.OWN + 1e-6);
    L.run(2);
    out.shots.length = 0;
    for (const s of L.list) s.foe.pilot = {};
    L.volley(); L.run(0.6);
    assert.equal(out.shots.length, 8);
    for (const s of out.shots) assert.ok(s.rh <= D.FPRhythm.OWN + 1e-6, 'also when the hull is hidden');
  });

  it('never fires a waiting shot from a dead squad or at a destroyed target', () => {
    const L = line(8);
    L.volley();
    const [a, b] = heldOnes(L).sort((x, y) => y.shot.rhAt - x.shot.rhAt);
    a.u.hp = 0; b.foe.hp = 0;
    L.run(0.6);
    assert.ok(!out.shots.some((s) => s.id === a.u.id || s.id === b.u.id));
    assert.ok(!out.shots.some((s) => s.dead || s.atDead));
    assert.equal(D.FPTrigger.beats(), 0);
  });

  it('never fires a waiting shot from a knocked-down man', () => {
    const L = line(8);
    L.volley();
    const a = heldLate(L);
    for (const s of a.ss) { s.idle.shock = Object.assign(s.idle.shock || {}, { on: true, kind: 'knock', t: 0 }); }
    D.FPTrigger.update(DT, true);
    assert.ok(!out.shots.some((s) => s.id === a.u.id));
    assert.equal(a.shot.R.beat, null);
    for (const s of a.ss) D.FPShock.reset(s.idle);
    L.run(1);
    assert.ok(!out.shots.some((s) => s.shock));
  });

  it('holds the flinch of a man hit until the shot leaves', () => {
    const L = line(4);
    let n = 0;
    L.volley(); L.run(2);
    const s = L.list[0];
    L.game.fx.push({ type: 'tracer', src: s.u.id, wk: 'bullet', x0: s.u.x, y0: s.u.y, x1: s.foe.x, y1: s.foe.y, owner: s.u.owner });
    assert.equal(D.FPRhythm.flinch(s.foe, L.game, () => n++), true);
    assert.equal(n, 0);
    L.step();
    assert.equal(n, 1, 'a flinch with no shot drawn is let go');
    L.game.fx.push({ type: 'tracer', src: s.u.id, wk: 'bullet', x0: s.u.x, y0: s.u.y, x1: s.foe.x, y1: s.foe.y, owner: s.u.owner });
    assert.equal(D.FPRhythm.flinch(s.foe, L.game, () => n++), true);
    const t = { target: s.foe, rh: 0 };
    D.FPRhythm.went(s.ss[0].squadIdle.trig, t);
    assert.equal(n, 2);
  });

  it('stays out of the other views and leaves the player and vehicles alone', () => {
    const L = line(4);
    L.list[0].u.pilot = {};
    L.volley();
    assert.equal(L.list[0].shot, null);
    L.list[0].u.pilot = null;
    L.run(1);
    const a = new THREE.Vector3(1, 1, 1), b = new THREE.Vector3(1, 1, 20);
    assert.equal(D.FPTrigger.take(a, b, 'bullet', 'soft', { light: false }), null);
    assert.equal(D.FPTrigger.take(a, b, 'shell', 'soft', null), null);
    const hulls = D.FPIdle.hulls;
    D.FPIdle.hulls = null;
    assert.equal(D.FPRhythm.live(), false);
    D.FPIdle.hulls = hulls; D.FPIdle.held = 5;
    assert.equal(D.FPRhythm.live(), false);
    assert.equal(D.FPRhythm.flinch(L.list[0].foe, L.game, () => {}), false);
    D.FPIdle.held = 0;
    assert.equal(D.FPRhythm.sound(L.list[0].u.id), 0);
  });

  it('falls back to the old timing when switched off, missing or broken', () => {
    const L = line(6);
    L.volley();
    assert.ok(heldOnes(L).length > 0);
    D.FPRhythm.on = false;
    L.step();
    assert.equal(D.FPTrigger.beats(), 0);
    assert.equal(out.shots.length, 6);
    L.run(2);
    D.FPRhythm.on = true;
    let felt = 0;
    L.game.fx.push({ type: 'tracer', src: L.list[0].u.id, wk: 'bullet', x1: L.list[0].foe.x, y1: L.list[0].foe.y });
    assert.equal(D.FPRhythm.flinch(L.list[0].foe, L.game, () => felt++), true);
    D.FPRhythm.on = false;
    L.step();
    assert.equal(felt, 1, 'switching off lets a waiting flinch go');
    L.game.fx.pop();
    D.FPRhythm.on = true;
    const unable = D.FPTrigger.unable;
    D.FPTrigger.unable = () => { throw new Error('broken'); };
    const s = L.list[0], r = s.ss[0].squadIdle.trig;
    const before = D.FPRhythm.stats.failed;
    assert.equal(D.FPRhythm.hold(r, { rhFx: 0, split: true, shooter: s.ss[0].idle, target: s.foe, e: { x: 0, y: 0, z: 0 }, t: 0 }, new Map()), 0);
    D.FPTrigger.unable = unable;
    assert.equal(D.FPRhythm.on, false);
    assert.equal(D.FPRhythm.stats.failed, before + 1);
    out.shots.length = 0;
    L.volley();
    assert.equal(unison(out.shots), 6);
    L.run(2);
    const keep = D.FPRhythm;
    D.FPRhythm = null;
    const k2 = L.list[1];
    k2.u.weapon.cooldownLeft = 2.4;
    const t = D.FPTrigger.take(k2.mz.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(k2.foe.x * 10, 1.2, k2.foe.y * 10), 'bullet', 'soft', { light: true });
    assert.ok(t);
    D.FPTrigger.drew(t, [{ x: 0, y: 0, z: 0, on: t.on }], true, null, 0.07);
    assert.equal(t.state, 'go');
    D.FPRhythm = keep;
  });

  it('keeps its numbers finite and does not move men', () => {
    const L = line(6);
    for (const s of L.list) s.ss[0].squadIdle.due = NaN;
    const was = L.list.map((s) => [s.ss[0].idle.x, s.ss[0].idle.z]);
    L.volley();
    L.list.forEach((s, i) => {
      assert.ok(Math.hypot(s.ss[0].idle.x - was[i][0], s.ss[0].idle.z - was[i][1]) < 0.2);
      for (const k of ['rh', 'rhAt', 'rhMax', 'rhFx', 'rhFrame', 'rhLook', 'rhWait']) assert.ok(Number.isFinite(s.shot[k]), k);
    });
    D.FPRhythm.frame(NaN);
    L.run(1);
    for (const s of L.list) for (const k in s.ss[0].squadIdle.trig.rhythm) assert.ok(Number.isFinite(s.ss[0].squadIdle.trig.rhythm[k]), k);
    for (const k in D.FPRhythm.stats) assert.ok(Number.isFinite(D.FPRhythm.stats[k]), k);
    assert.equal(out.shots.length, 6);
  });

  it('leaves Math.random alone, loads after clearline.js and keeps the script order', () => {
    const L = line(6), r0 = Math.random;
    let n = 0;
    Math.random = () => { n++; return r0(); };
    try { L.volley(); L.run(0.6); } finally { Math.random = r0; }
    assert.equal(n, 0);
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.doesNotMatch(read('js/fp/rhythm.js'), /Math\.random|D\.rng/);
    const html = read('index.html');
    assert.match(html, /farfolk\.js"><\/script>\s*<script src="js\/fp\/clearline\.js"><\/script>\s*<script src="js\/fp\/rhythm\.js">/);
    assert.match(read('js/fp/view.js'), /D\.FPRhythm && !cmd && !st\.flight/);
    for (const f of ['tests/setup.js', 'server/game-loader.js']) if (fs.existsSync(path.join(__dirname, '..', f))) assert.ok(!read(f).includes('rhythm.js'));
  });
});
