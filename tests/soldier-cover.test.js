'use strict';
// Soldiers in the tank view fight from behind nearby wrecks, halted tanks and boulders.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'cover', 'drive', 'soldiers', 'fall', 'idle']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}

const D = globalThis.Dune2;
const DT = 1 / 60;

describe('soldiers taking cover', () => {
  let THREE, made = 0;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed, aiming) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; s.mps = speed; s.still += dt; };
    D.FPSoldiers.plant = () => {};
  });
  afterEach(() => { D.FPIdle.hulls = null; D.FPDetour.use(null); if (D.FPCover) D.FPCover.on = true; });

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
      return { key: { sink: 0, age: 5, out: 0, v: { obj, u: { type: 'combatTank', hp: 0 }, hull: heading, info: { height: 3 }, drive: D.FPDrive.body('combatTank') } } };
    });
    const game = { units: [u, foe], buildings: [], speedMult: 1, fx: [], projectiles: [], wrecks: { list } };
    const S = { X, Z, root, scene, ss, u, foe, game, mz, crowd, live, list, dist, ter: { heightAt: () => 0 }, aim: true };
    S.step = (speed = 0, aiming = true) => {
      u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
      root.position.z += speed * DT; u.y = root.position.z / 10;
      if (S.aim) { u.facing = Math.atan2(foe.y - u.y, foe.x - u.x); root.rotation.y = D.FPFrame.yaw(u.facing); }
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
  const BEHIND = { wrecks: [[0.2, -5.5, 1.3]] };

  it('moves from behind a wreck to its edge, where he can fire past it', () => {
    const S = squad(BEHIND);
    assert.ok(S.ss.every((s) => S.line(world(s.holder)) < 0), 'starts with the wreck in his line of fire');
    let least = 9, jump = 0, last = S.ss.map((s) => world(s.holder));
    const went = [0, 0]; let t = 0;
    S.run(5, () => {
      t += DT;
      S.ss.forEach((s, i) => {
        const p = world(s.holder);
        least = Math.min(least, S.skin(p)); jump = Math.max(jump, p.distanceTo(last[i])); last[i] = p;
        if (!went[i] && s.mps > 0.2) went[i] = t;
      });
    });
    for (const s of S.ss) {
      assert.ok(held(s), 'took cover');
      assert.ok(off(s) > 0.5 && off(s) <= 6, 'a modest way off: ' + off(s));
      const g = S.line(world(s.holder));
      assert.ok(g > 0 && g < 1.5, 'beside the edge: ' + g);
      assert.ok(S.line(tip(s)) > -0.05, 'the barrel clears the wreck: ' + S.line(tip(s)));
    }
    assert.ok(least > 0.4, 'kept out of the wreck: ' + least);
    assert.ok(jump < 0.12, 'no snapping: ' + jump);
    assert.ok(Math.abs(went[0] - went[1]) > 0.2, 'not in lockstep: ' + went);
    assert.ok(world(S.ss[0].holder).distanceTo(world(S.ss[1].holder)) > 1.3, 'separate spots');
  });

  it('finds cover round wrecks lying at any angle', () => {
    let n = 0;
    for (const [dx, dz, a] of [[0, -5, 0.5], [-3, -4, 1.2], [4.5, -1, 1.57], [-5, -2, 0.3], [2, -5, 2.4], [0, -6, 1.57]]) {
      const S = squad({ wrecks: [[dx, dz, a]] });
      let least = 9;
      S.run(6, () => { for (const s of S.ss) least = Math.min(least, S.skin(world(s.holder))); });
      assert.ok(least > 0.35, 'kept out: ' + least);
      for (const s of S.ss) if (held(s)) { n++; assert.ok(S.line(world(s.holder)) > 0, 'clear line'); assert.ok(off(s) <= D.FPCover.REACH); }
    }
    assert.ok(n >= 6, 'men in cover of 12: ' + n);
  });

  it('stays put when there is no cover near, or the wreck is too far', () => {
    for (const o of [{}, { wrecks: [[0, -16, 0]] }]) {
      const S = squad(o).run(4);
      for (const s of S.ss) assert.ok(!held(s) && off(s) < 0.01);
    }
  });

  it('ducks back behind the edge to reload and comes out again for the next shot', () => {
    const S = squad(BEHIND).run(5), s = S.ss[0];
    assert.ok(held(s));
    D.FPCover.pin(s, 0); S.run(1);
    const out = joint(s, 'Head'), side = s.idle.cover.side;
    D.FPCover.pin(s, undefined);
    s.idle.fight.rounds = 1; s.idle.cover.rounds = 9;
    S.fire(); S.step();
    let low = out.y, inward = 0, jump = 0, last = joint(s, 'Head');
    S.run(2.38, () => {
      const h = joint(s, 'Head');
      low = Math.min(low, h.y); inward = Math.max(inward, (out.x - h.x) * side);
      jump = Math.max(jump, h.distanceTo(last)); last = h;
    });
    assert.ok(low < out.y - 0.12, 'lower: ' + (out.y - low));
    assert.ok(inward > 0.3, 'drawn back: ' + inward);
    assert.ok(jump < 0.12, 'smooth: ' + jump);
    assert.ok(joint(s, 'Head').distanceTo(out) < 0.15, 'back out: ' + joint(s, 'Head').distanceTo(out));
    assert.ok(world(S.mz).distanceTo(tip(s)) < 0.03, 'flash on the barrel');
  });

  it('ducks from a nearby burst instead of throwing himself flat', () => {
    let ducked = 0;
    for (let i = 0; i < 4; i++) {
      const S = squad(BEHIND).run(5);
      S.shell(0.3);
      const seen = new Set();
      S.run(1.2, () => { for (const s of S.ss) { if (s.idle.cover && s.idle.cover.duck > 0.8) seen.add(s); assert.ok(!(held(s) && s.idle.fight.gnd && s.idle.fight.gnd.u > 0)); } });
      ducked += seen.size;
      S.run(3);
      for (const s of S.ss) if (held(s)) assert.ok(s.idle.cover.duck < 0.1, 'comes back out');
    }
    assert.ok(ducked >= 3, 'ducked: ' + ducked);
  });

  it('holds his spot through small shifts and moves when the threat swings round', () => {
    const S = squad(BEHIND).run(5), s = S.ss[0];
    assert.ok(held(s));
    const p0 = world(s.holder), picks = s.idle.cover.picks;
    let t = 0;
    S.run(8, () => { t += DT; S.foe.x = (S.X + Math.sin(t * 2) * 1.5) / 10; });
    assert.equal(s.idle.cover.picks, picks, 'no dithering');
    assert.ok(world(s.holder).distanceTo(p0) < 0.01);
    // The enemy is now behind him.
    S.foe.x = (S.X + 6) / 10; S.foe.y = (S.Z + 24) / 10;
    S.run(6);
    assert.ok(!held(s) || S.line(world(s.holder)) > 0);
    assert.ok(world(s.holder).distanceTo(p0) > 0.4 || !held(s) || S.line(world(s.holder)) < 1.5);
    assert.ok(s.idle.cover.picks > picks || !s.idle.cover.on, 'gave the old spot up');
  });

  it('falls back in when ordered on, and walks back when the fight ends or the wreck sinks', () => {
    let S = squad(BEHIND).run(5);
    assert.ok(held(S.ss[0]));
    let last = world(S.ss[0].holder), jump = 0;
    S.aim = false; S.root.rotation.y = D.FPFrame.yaw(Math.PI / 2); S.u.order = { type: 'move', x: S.u.x, y: S.u.y + 5 };
    S.run(4, () => { const p = world(S.ss[0].holder); jump = Math.max(jump, p.distanceTo(last)); last = p; }, 7, false);
    assert.ok(S.ss.every((s) => off(s) < 0.05 && !s.idle.cover.on), 'back in place');
    assert.ok(jump < 0.25, 'smooth: ' + jump);

    S = squad(BEHIND).run(5);
    S.u.order = null;
    S.run(10, null, 0, false);
    assert.ok(S.ss.every((s) => off(s) < 0.05 && !s.idle.cover.on), 'home after the fight');

    S = squad(BEHIND).run(5);
    S.list[0].key.sink = 0.5;
    S.run(6);
    assert.ok(S.ss.every((s) => off(s) < 0.05), 'home once the wreck has sunk');
  });

  it('gives way to a hull driving at him', () => {
    const S = squad(Object.assign({ hulls: [[-14, 0]] }, BEHIND)).run(5);
    const s = S.ss.find(held);
    assert.ok(s);
    const h = S.live[0], p = world(s.holder);
    h.z = p.z; h.x = p.x - 12; h.speed = 7;
    let least = 9;
    S.run(3, () => { for (const m of S.ss) { const q = world(m.holder), a = Math.abs(q.x - h.x) - h.hl, b = Math.abs(q.z - h.z) - h.hw; least = Math.min(least, Math.max(a, b)); } });
    assert.ok(!held(s) || world(s.holder).distanceTo(p) > 1);
    assert.ok(least > -0.3, 'out of the hull: ' + least);
  });

  it('draws shots and aim onto the man in cover, and forgets him with his squad', () => {
    const S = squad(BEHIND).run(5);
    const near = (o) => Math.min(...S.ss.map((s) => Math.hypot(world(s.holder).x - S.X - o.x, world(s.holder).z - S.Z - o.z)));
    for (const s of S.ss) if (off(s) > 0.5) assert.ok(s.idle.dodge && s.idle.dodge.on, 'computeAim tests him');
    const o = D.FPIdle.shotAt(S.X, S.Z);
    assert.ok(o && near(o) < 0.02);
    const shell = { id: 501, tx: S.u.x, ty: S.u.y }; S.game.projectiles = [shell];
    assert.ok(near(D.FPIdle.shellAt(shell, S.u)) < 0.02);
    const n = D.FPCover.count();
    S.scene.remove(S.root);
    assert.ok(D.FPCover.count() < n);
    assert.equal(D.FPIdle.shotAt(S.X, S.Z), null);
  });

  it('picks a stance to suit the height of low cover', () => {
    const head = (h) => {
      const S = squad({ stones: [[0.5, -3, 1.2, h]] }).run(5), s = S.ss.find(held);
      assert.ok(s, 'took cover behind a stone ' + h);
      const p = world(s.holder);
      assert.ok(p.z > S.Z - 3 + 1.2, 'on the sheltered side');
      assert.ok(tip(s).y > h, 'fires over it: ' + tip(s).y);
      return at(s, 'Head').y;
    };
    const a = head(0.7), b = head(0.95), c = head(1.2);
    assert.ok(a < b - 0.08 && b < c - 0.08, [a, b, c].join());
  });

  it('shelters behind a halted tank of his own side and leaves when it drives off', () => {
    const S = squad({ hulls: [[0.2, -5.5]] }), h = S.live[0];
    h.heading = 1.3; h.unit = { owner: 'enemy', type: 'combatTank', hp: 200 };
    S.run(4);
    assert.ok(!S.ss.some(held), 'no shelter behind an enemy');
    h.unit.owner = 'player';
    S.run(6);
    const s = S.ss.find(held);
    assert.ok(s, 'took cover');
    assert.equal(s.idle.cover.o.kind, 'hull');
    h.speed = 5;
    S.run(1.5);
    assert.ok(!S.ss.some(held), 'let go');
  });

  // Plates of a drawn tank, narrower than the box hull avoidance keeps: 1.5 m half width, 3.6 m half length.
  function plated(fn) {
    const was = D.FPWW1, lo = [-1.5, 0, -3.6], hi = [1.5, 2.6, 3.6];
    D.FPWW1 = {
      nationOf: () => 'test',
      partAt(obj, type, o, d) {
        let t0 = 0, t1 = Infinity;
        for (let i = 0; i < 3; i++) {
          if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) return null; continue; }
          let a = (lo[i] - o[i]) / d[i], b = (hi[i] - o[i]) / d[i];
          if (a > b) [a, b] = [b, a];
          t0 = Math.max(t0, a); t1 = Math.min(t1, b);
          if (t0 > t1) return null;
        }
        return { part: 'hull', t: t0 };
      },
    };
    try { fn(); } finally { D.FPWW1 = was; }
  }
  // A tank end on to the enemy, its nose pointing north.
  function endOn() {
    const S = squad({ hulls: [[0.3, -6.5]] }), h = S.live[0];
    h.heading = -Math.PI / 2; h.unit = { owner: 'player', type: 'combatTank', hp: 200 };
    S.plate = (p) => {
      const a = Math.abs(p.x - h.x) - 1.5, b = Math.abs(p.z - h.z) - 3.6;
      return a > 0 || b > 0 ? Math.hypot(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
    };
    S.sight = (p) => { let g = 1e9; for (let t = 0; t <= 1; t += 0.005) g = Math.min(g, S.plate({ x: p.x + (S.foe.x * 10 - p.x) * t, z: p.z + (S.foe.y * 10 - p.z) * t })); return g; };
    return S;
  }

  it('keeps close to the plates of a drawn tank, half hidden while firing and wholly hidden when ducked', () => plated(() => {
    const S = endOn().run(6);
    const men = S.ss.filter(held);
    assert.ok(men.length, 'took cover');
    for (const s of men) {
      const p = world(s.holder);
      assert.ok(S.plate(p) > 0.35 && S.plate(p) < 1.1, 'close to the plates: ' + S.plate(p));
      D.FPCover.pin(s, 0);
    }
    S.run(1.5);
    for (const s of men) {
      assert.ok(S.sight(tip(s)) > -0.05, 'the barrel clears the hull: ' + S.sight(tip(s)));
      assert.ok(S.sight(world(s.holder)) < 0.1, 'at the very edge: ' + S.sight(world(s.holder)));
      D.FPCover.pin(s, 1);
    }
    S.run(1);
    for (const s of men) {
      assert.ok(S.sight(at(s, 'Head')) < -0.1, 'head hidden: ' + S.sight(at(s, 'Head')));
      assert.ok(S.sight(at(s, 'Chest')) < -0.1, 'chest hidden: ' + S.sight(at(s, 'Chest')));
      assert.ok(S.plate(at(s, 'Hips')) > 0.1, 'outside the hull');
    }
  }));

  it('sidesteps to stay at the edge when the target moves across', () => plated(() => {
    const S = endOn().run(6), s = S.ss.find(held);
    assert.ok(s, 'took cover');
    const C = s.idle.cover, picks = C.picks, p0 = world(s.holder);
    // Moving the enemy toward his side opens the edge up.
    S.foe.x += (p0.x > S.live[0].x ? 1 : -1) * 0.5;
    let last = p0, jump = 0;
    S.run(4, () => { const p = world(s.holder); jump = Math.max(jump, p.distanceTo(last)); last = p; });
    assert.ok(held(s) && C.picks === picks, 'kept his cover');
    assert.ok(world(s.holder).distanceTo(p0) > 0.2, 'stepped across: ' + world(s.holder).distanceTo(p0));
    assert.ok(S.sight(world(s.holder)) < 0.25, 'back at the edge: ' + S.sight(world(s.holder)));
    assert.ok(jump < 0.05, 'no snapping: ' + jump);
  }));

  it('sends a round that would graze the plates past them', () => plated(() => {
    const S = endOn().run(6), s = S.ss[0];
    assert.ok(held(s), 'took cover');
    D.FPCover.pin(s, 0); S.run(1);
    const m = s.idle, q = s.squadIdle, C = m.cover;
    assert.ok(S.sight(world(S.mz)) > 0, 'the round clears: ' + S.sight(world(S.mz)));
    // A barrel a little inside the edge.
    const x = m.x + C.side * 0.12; // root +x is to his right
    const e = D.FPCover.muzzle(m, q, x, m.z);
    assert.ok(e, 'eased out');
    assert.ok(Math.hypot(e.x - x, e.z - m.z) < 0.45, 'only a little');
    assert.ok(S.sight(S.root.localToWorld(new THREE.Vector3(e.x, 1, e.z))) > 0, 'clear of the plates');
  }));

  it('stays with a tank that lurches where it stands, and eases away when it leaves', () => plated(() => {
    const S = endOn().run(6), s = S.ss.find(held), h = S.live[0];
    assert.ok(s, 'took cover');
    h.speed = 2.6; S.run(0.1); h.speed = -2.6; S.run(0.1); h.speed = 0; S.run(1);
    assert.ok(held(s), 'still in cover');
    let last = world(s.holder), jump = 0;
    h.speed = 1.5;
    S.run(3, () => { const p = world(s.holder); jump = Math.max(jump, p.distanceTo(last)); last = p; });
    assert.ok(jump < 0.2, 'no snapping: ' + jump);
  }));

  it('keeps his ground in the open while jostled, and follows a real move', () => {
    const S = squad().run(3), s = S.ss[0];
    const p0 = world(s.holder);
    let moved = 0;
    S.run(0.5, () => { if (s.mps > 0.2) moved++; }, 2);
    S.run(1);
    assert.ok(world(s.holder).distanceTo(p0) < 0.05, 'stayed');
    assert.equal(moved, 0);
    S.run(1.5, null, 6);
    S.run(2);
    assert.ok(off(s) < 0.1, 'caught up: ' + off(s));
  });

  it('behaves the same far off, and not at all outside the tank view', () => {
    const S = squad(Object.assign({ dist: 120 }, BEHIND));
    S.ss[0].farLife = true;
    S.run(5);
    assert.ok(S.ss.some(held));
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'cover.js'), 'utf8');
    assert.doesNotMatch(src, /zoom|camera|FPFarFolk/i);
    const O = squad(BEHIND);
    D.FPIdle.hulls = null;
    O.run(4);
    assert.ok(O.ss.every((s) => off(s) < 0.01));
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /detour\.js"><\/script>\s*<script src="js\/fp\/cover\.js">/);
  });
});
