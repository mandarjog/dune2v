'use strict';
// Soldiers in the tank view are thrown, stagger, shield themselves and flee burning wrecks.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle', 'shock']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers caught by a big blast', () => {
  let THREE, made = 0;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
  });
  afterEach(() => { D.FPIdle.hulls = null; D.FPDetour.use(null); D.FPShock.force = null; D.FPShock.on = true; });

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
    const foe = { id: 9, x: X / 10, y: (Z - 24) / 10, hp: 400, owner: 'enemy', type: 'infantry' };
    const u = { id: 1, x: X / 10, y: Z / 10, hp: 400, owner: 'player', type: 'infantry', facing: -Math.PI / 2, order: { type: 'attack', targetId: 9 }, weapon: { cooldownLeft: 0 } };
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
    };
    S.run = (secs, each, speed = 0, aiming = true) => { for (let t = 0; t < secs; t += DT) { S.step(speed, aiming); if (each) each(); } return S; };
    S.fire = () => { u.weapon.cooldownLeft = 2.4; };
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

  it('knocks a man close to an exploding tank off his feet, away from it', () => {
    const S = fighters();
    const s = S.ss[0], p0 = world(s.holder);
    blast(S, 'tank', 5, 0);
    let low = 9;
    S.run(1.2, () => { low = Math.min(low, at(s, 'Hips').y); });
    assert.equal(kindOf(s), 'knock');
    assert.ok(low < 0.3, 'on the ground: ' + low);
    assert.ok(world(s.holder).x < p0.x - 0.7, 'thrown away');
    assert.ok(D.FPShock.belly(s) > 0.5);
    S.run(3);
    assert.equal(kindOf(s), null);
    assert.ok(at(s, 'Hips').y > 0.4, 'up again');
  });

  it('goes over backward from a blast ahead and forward from one behind', () => {
    const A = fighters(); blast(A, 'tank', 0, -5); A.run(1);
    assert.ok(A.ss[0].idle.shock.back && D.FPShock.supine(A.ss[0]));
    const B = fighters(); blast(B, 'tank', 0, 5); B.run(1);
    assert.ok(!B.ss[0].idle.shock.back && !D.FPShock.supine(B.ss[0]));
  });

  it('answers less strongly further off', () => {
    const mean = (d) => { let sum = 0; for (let i = 0; i < 4; i++) { const S = fighters(); blast(S, 'tank', d, 0); S.step(); for (const s of S.ss) { sum += RANK[kindOf(s)] || 0; D.FPShock.reset(s.idle); } } return sum / 8; };
    const near = mean(5), mid = mean(11), far = mean(16), none = mean(30);
    assert.ok(near > mid && mid > far, [near, mid, far].join(' '));
    assert.ok(far > 0.5);
    assert.equal(none, 0);
  });

  it('answers heavy shells and collapsing buildings', () => {
    for (const [kind, d] of [['heavy', 2.5], ['building', 14], ['boom', 3]]) {
      const S = fighters(); blast(S, kind, d, 0); S.step();
      assert.ok(S.ss.some((s) => RANK[kindOf(s)] >= 2), kind);
    }
  });

  it('varies the moment each man answers', () => {
    const waits = new Set();
    for (let i = 0; i < 4; i++) { const S = fighters(); blast(S, 'tank', 15, 0); S.step(); for (const s of S.ss) if (kindOf(s)) waits.add(s.idle.shock.wait.toFixed(3)); }
    assert.ok(waits.size >= 5);
  });

  it('raises the left arm across the face to shield himself', () => {
    const S = fighters(), s = S.ss[0];
    const d0 = at(s, 'LeftHand').distanceTo(at(s, 'Head'));
    D.FPShock.force = 'shield'; blast(S, 'tank', 8, -4);
    S.run(0.6);
    assert.equal(kindOf(s), 'shield');
    const d1 = at(s, 'LeftHand').distanceTo(at(s, 'Head'));
    assert.ok(d1 < 0.4 && d1 < d0, d0 + ' -> ' + d1);
  });

  it('moves smoothly through every reaction', () => {
    for (const [kind, dx, dz] of [['knock', 0, -5], ['knock', 0, 5], ['dive', 0, 6], ['stagger', 5, 0], ['shield', 5, 0]]) {
      const S = fighters(), s = S.ss[0], J = ['Head', 'Hips', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'];
      D.FPShock.force = kind; blast(S, 'tank', dx, dz);
      let last = J.map((j) => at(s, j)), jump = 0;
      S.run(4, () => { const now = J.map((j) => at(s, j)); now.forEach((p, i) => { assert.ok(Number.isFinite(p.x + p.y + p.z)); jump = Math.max(jump, p.distanceTo(last[i])); }); last = now; });
      assert.ok(jump < 0.45, kind + ' jump ' + jump);
    }
  });

  it('throws down a running man too, who then catches up', () => {
    const S = squad(); S.aim = false; S.u.order = { type: 'move' };
    S.run(1, null, 5, false);
    D.FPShock.blast(S.game, 'tank', S.X + 5, S.root.position.z);
    S.run(0.3, null, 5, false);
    assert.ok(S.ss.some((s) => RANK[kindOf(s)] >= 3));
    S.run(6, null, 5, false);
    for (const s of S.ss) assert.ok(off(s) < 1, 'back in place: ' + off(s));
  });

  it('gets clear of a burning wreck and does not shelter behind it yet', () => {
    const S = fighters({ wrecks: [[0.2, -5.5, 1.3]] }, null);
    S.list[0].key.age = 0;
    D.FPShock.blast(S.game, 'tank', S.X + 0.2, S.Z - 5.5);
    S.run(5.5);
    for (const s of S.ss) { assert.ok(S.skin(world(s.holder)) > 2.8, 'clear: ' + S.skin(world(s.holder))); assert.ok(!held(s)); }
    S.run(10);
    assert.ok(S.ss.every((s) => !s.idle.shock.held));
    assert.ok(S.ss.some(held), 'takes cover there once the fire has died down');
  });

  it('ducks behind cover that shields him', () => {
    const S = fighters({ wrecks: [[0.2, -5.5, 1.3]] }, null); S.run(4);
    const inC = S.ss.filter(held);
    assert.ok(inC.length);
    const n = D.FPShock.stats.cover;
    blast(S, 'heavy', 0, -11); S.step();
    assert.ok(D.FPShock.stats.cover > n);
    assert.ok(inC.every(held));
    assert.ok(inC.some((s) => s.idle.cover.duckFor > 0));
  });

  it('is never thrown into a hull', () => {
    const S = fighters({ hulls: [[-4, 0]] });
    D.FPShock.force = 'knock'; blast(S, 'tank', 5, 0);
    const h = S.live[0];
    let least = 9;
    S.run(4, () => { for (const s of S.ss) { const p = world(s.holder); least = Math.min(least, Math.max(Math.abs(p.x - h.x) - h.hl, Math.abs(p.z - h.z) - h.hw)); } });
    assert.ok(least > 0, 'clear of the hull: ' + least);
  });

  it('is not pinned by a long barrage', () => {
    const S = fighters();
    let t = 0, on = 0, all = 0, bout = 0, most = 0;
    S.run(30, () => {
      t += DT;
      if (Math.floor(t / 0.4) !== Math.floor((t - DT) / 0.4)) { const a = t * 7; blast(S, Math.floor(t) % 2 ? 'heavy' : 'shell', Math.cos(a) * 5, Math.sin(a) * 5); }
      for (const s of S.ss) { all++; if (kindOf(s)) on++; }
      bout = kindOf(S.ss[0]) ? bout + DT : 0; most = Math.max(most, bout);
    });
    assert.ok(on / all < 0.4, 'reacting ' + on / all);
    assert.ok(most < 5, 'longest ' + most);
  });

  it('does nothing outside the tank view, and lets go of a dead man', () => {
    const S = fighters();
    D.FPIdle.hulls = null; S.step();
    blast(S, 'tank', 5, 0); S.run(0.5);
    assert.ok(S.ss.every((s) => !kindOf(s)));
    const B = fighters(); blast(B, 'tank', 5, 0); B.run(0.5);
    const n = D.FPShock.count();
    D.FPIdle.release(B.ss[0]);
    assert.equal(D.FPShock.count(), n - 1);
  });

  it('loads right after idle.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /idle\.js"><\/script>\s*<script src="js\/fp\/shock\.js">/);
  });
});
