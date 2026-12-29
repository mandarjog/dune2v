'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'soldiers.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'idle.js'));

const D = globalThis.Dune2;
const PERIOD = 0.7917;

describe('soldier stride', () => {
  const { GAIT, pace, footAt } = D.FPSoldiers.gait;

  it('holds the planted foot still at every infantry speed', () => {
    for (const t of ['infantry', 'trooper', 'saboteur']) for (const k of [0.96, 1, 1.04]) {
      const v = D.config.units[t].speed * D.FPFrame.TILE, rate = pace('rifle-run', v, k, PERIOD);
      const dt = 0.02, a = footAt(0.02), b = footAt(0.02 + (dt * rate) / PERIOD);
      assert.ok(a.down && b.down);
      assert.ok(Math.abs(v * dt + (b.z - a.z) * k) < 1e-6, t);
    }
  });

  it('moves the foot smoothly through the whole cycle', () => {
    const n = 2000, step = GAIT.stride / n;
    let prev = footAt(0);
    for (let i = 1; i <= n; i++) {
      const f = footAt(i / n);
      assert.ok(Math.hypot(f.z - prev.z, f.lift - prev.lift) < step * 2.5);
      assert.ok(f.lift >= 0);
      prev = f;
    }
  });
});

describe('soldier turning and combat reactions', () => {
  let THREE;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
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

  function squad() {
    const root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    root.position.set(50, 0, 50);
    for (const s of ss) root.add(s.holder);
    const u = { x: 5, y: 5, hp: 10, owner: 'player', order: { type: 'move' } }, game = { units: [u] };
    const step = (speed = 0) => D.FPIdle.update(ss, 1 / 60, speed, false, u, game, root, { heightAt: () => 0 }, 10);
    const at = (s) => s.holder.getWorldPosition(new THREE.Vector3());
    return { root, ss, step, at, u, game };
  }

  it('turns each man where he stands', () => {
    const { root, ss, step, at } = squad();
    step();
    const start = ss.map(at);
    let last = 0;
    for (let i = 0; i < 120; i++) {
      root.rotation.y = Math.min(2.5, (i + 1) * (8 / 60));
      step();
      ss.forEach((s, j) => assert.ok(at(s).distanceTo(start[j]) < 1e-6));
      const yaw = root.rotation.y + ss[0].holder.rotation.y;
      assert.ok(Math.abs(yaw - last) < 0.2, 'no snapping');
      last = yaw;
    }
    for (const s of ss) assert.ok(Math.abs(s.holder.rotation.y) < 0.01);
  });

  it('faces the way he runs', () => {
    const { root, ss, step } = squad();
    step(7);
    for (let i = 0; i < 60; i++) { root.rotation.y = Math.max(-1.5, -(i + 1) * 0.13); root.position.x += 0.1; step(7); }
    for (const s of ss) assert.ok(Math.abs(s.holder.rotation.y) < 0.01);
  });

  const joint = (s, n) => s.model.worldToLocal(s.model.getObjectByName(n).getWorldPosition(new THREE.Vector3()));
  // Follow the head through a reaction; returns its path from where it began.
  function follow(ss, step, n = 150) {
    const s = ss[0], h0 = joint(s, 'Head'), f0 = joint(s, 'LeftFoot');
    let last = h0, peak = h0.clone(), jump = 0, slip = 0, low = 0;
    for (let i = 0; i < n; i++) {
      step();
      const h = joint(s, 'Head');
      jump = Math.max(jump, h.distanceTo(last));
      slip = Math.max(slip, joint(s, 'LeftFoot').distanceTo(f0));
      low = Math.max(low, h0.y - h.y);
      if (h.distanceTo(h0) > peak.distanceTo(h0)) peak = h;
      last = h;
    }
    return { moved: peak.clone().sub(h0), jump, slip, low, end: last.distanceTo(h0) };
  }
  const smooth = (r) => {
    assert.ok(r.jump < 0.05, 'no snapping: ' + r.jump);
    assert.ok(r.slip < 0.01, 'feet stay planted: ' + r.slip);
    assert.ok(r.end < 0.005, 'settles back: ' + r.end);
  };

  it('recoils when a shot is fired', () => {
    const { ss, step, u } = squad();
    u.weapon = { cooldownLeft: 0 };
    step();
    u.weapon.cooldownLeft = 2.4;
    const r = follow(ss, step);
    assert.ok(r.moved.z < -0.02, 'rocks back');
    smooth(r);
  });

  it('is knocked along the line of the shot that hit him', () => {
    const { ss, step, u, game } = squad();
    step();
    // The man faces world -z; a round travelling toward world -x pushes him to his left (+x in asset space).
    game.fx = [{ type: 'tracer', wk: 'bullet', x0: 8, y0: 5, x1: 5, y1: 5 }];
    u.hp -= 4;
    const r = follow(ss, step);
    assert.ok(r.moved.x > 0.05, 'leans away from the shooter: ' + r.moved.x);
    smooth(r);
  });

  it('ducks from a nearby blast and ignores a distant one', () => {
    const { ss, step, game } = squad();
    step();
    game.fx = [{ type: 'explode', impact: true, wk: 'shell', x: 9, y: 5 }];
    assert.ok(follow(ss, step, 30).moved.length() < 1e-9);
    game.fx = [{ type: 'explode', impact: true, wk: 'shell', x: 5, y: 4.4 }];
    const r = follow(ss, step, 200);
    assert.ok(r.low > 0.15, 'ducks');
    smooth(r);
  });
});
