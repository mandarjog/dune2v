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

  describe('footing on uneven ground', () => {
    // A ridge through the lead man, falling away on every side.
    const ridge = { heightAt: (x, z) => -0.2 * Math.abs(x - 49.3) - 0.15 * Math.abs(z - 49.6) + 0.1 * (z - 50) };
    const world = (s, n) => s.model.getObjectByName(n).getWorldPosition(new THREE.Vector3());
    // How far each ankle is from where it would be over level ground.
    function off(s, ter, level) {
      const o = s.holder.getWorldPosition(new THREE.Vector3());
      return ['LeftFoot', 'RightFoot'].map((n, i) => { const p = world(s, n); return p.y - ter.heightAt(p.x, p.z) + ter.heightAt(o.x, o.z) - o.y - level[i]; });
    }
    function run(ter, what, dist = 10) {
      const q = squad();
      q.ss.forEach((s) => { s.model.getObjectByName('Hips').position.y = 0.86; s.model.getObjectByName('LeftUpperLeg').rotation.x = -0.3; s.model.getObjectByName('LeftLowerLeg').rotation.x = 0.5; s.model.getObjectByName('RightLowerLeg').rotation.x = 0.3; });
      if (what) q.u.order = null;
      const step = () => D.FPIdle.update(q.ss, 1 / 60, 0, false, q.u, q.game, q.root, ter, dist);
      for (let i = 0; i < 60; i++) step();
      if (what) {
        for (const s of q.ss) { D.FPIdle.force(s, what); Object.assign(s.idle, { yaw: 0, tyaw: 0, wide: 0, stag: 0.05, shift: 0, shiftTo: 0, shiftIn: 99 }); s.holder.rotation.y = 0; }
        for (let i = 0; i < 90; i++) step();
      }
      return q;
    }
    const level = { heightAt: () => 0 };
    for (const what of [null, 'low', 'sit', 'kneel']) {
      it('sets both feet on the ground: ' + (what || 'clip'), () => {
        const a = run(level, what), b = run(ridge, what);
        b.ss.forEach((s, i) => {
          const ref = off(a.ss[i], level, [0, 0]);
          for (const e of off(s, ridge, ref)) assert.ok(Math.abs(e) < 0.012, 'foot off by ' + e);
        });
      });
    }
    it('leaves distant men and level ground alone', () => {
      for (const q of [run(ridge, null, 50), run(level, null)]) for (const s of q.ss) assert.equal(s.idle.posed, false);
    });
  });

  describe('keeping clear of hulls', () => {
    const { afterEach } = require('node:test');
    afterEach(() => { D.FPIdle.hulls = null; });
    const tank = (x, z, heading, speed = 0) => Object.assign(D.FPDrive.body('combatTank'), { x, z, heading, speed });
    // Distance from a point to a hull's skin.
    const skin = (h, p) => {
      const c = Math.cos(h.heading), n = Math.sin(h.heading), dx = p.x - h.x, dz = p.z - h.z;
      const a = Math.abs(dx * c + dz * n) - h.hl, b = Math.abs(dz * c - dx * n) - h.hw;
      return a > 0 || b > 0 ? Math.hypot(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
    };
    function stage(list) {
      const t = squad(), crowd = D.FPDrive.crowd();
      D.FPIdle.hulls = crowd;
      t.root.rotation.y = D.FPFrame.yaw(0);
      const r = { least: 1e9, jump: 0, inside: 0 };
      let last = null;
      const run = (n, v, each) => {
        for (let i = 0; i < n; i++) {
          t.root.position.x += v / 60;
          for (const h of list) { h.x += (Math.cos(h.heading) * h.speed) / 60; h.z += (Math.sin(h.heading) * h.speed) / 60; }
          crowd.update(list);
          t.step(v);
          const now = t.ss.map(t.at);
          now.forEach((p, j) => {
            for (const h of list) { const d = skin(h, p); r.least = Math.min(r.least, d); if (d < 0) r.inside++; }
            if (last) r.jump = Math.max(r.jump, p.distanceTo(last[j]));
          });
          last = now;
          if (each) each(now);
        }
        return r;
      };
      return Object.assign(t, { run, r });
    }
    const home = (t) => t.ss.every((s) => Math.hypot(s.idle.x - s.idle.homeX, s.idle.z - s.idle.homeZ) < 1e-6);

    it('runs round a parked tank and falls back in', () => {
      for (const [dz, heading] of [[0, 0], [0.8, 0.4], [-1, 1.57], [0.3, 2.3]]) {
        const t = stage([tank(68, 50 + dz, heading)]);
        t.run(10, 0);
        const r = t.run(260, 7, () => { for (const s of t.ss) assert.equal(s.cur, 'run'); });
        assert.ok(r.least > 0.3, 'stays out of the hull: ' + r.least);
        assert.ok(r.jump < 0.25, 'no snapping: ' + r.jump);
        t.run(150, 7);
        assert.ok(home(t), 'back in place');
      }
    });

    it('stops beside a tank parked on his place', () => {
      const t = stage([tank(66, 50.5, 0.7)]);
      t.run(10, 0);
      t.run(137, 7);
      const r = t.run(240, 0);
      assert.ok(r.least > 0.3, 'stays out of the hull: ' + r.least);
      for (const s of t.ss) assert.equal(s.cur, 'stand');
    });

    it('gets out of the way of a tank driving at him', () => {
      const h = tank(80, 50.4, Math.PI, 8), t = stage([h]);
      let ran = false;
      const r = t.run(420, 0, () => { if (t.ss.some((s) => s.cur === 'run')) ran = true; });
      assert.ok(ran, 'runs clear');
      assert.ok(r.least > 0.2, 'stays out of the hull: ' + r.least);
      assert.ok(r.jump < 0.3, 'no snapping: ' + r.jump);
      t.run(120, 0);
      assert.ok(home(t), 'back in place');
    });

    // A burnt-out tank as the view registers it with the simulation.
    const wreck = (t, h) => {
      t.game.wrecks = { list: [{ key: { sink: 0, v: { obj: { position: { x: h.x, z: h.z } }, u: { type: 'combatTank', hp: 0 }, hull: h.heading, drive: h } } }] };
      return t.game.wrecks.list[0].key;
    };

    it('runs round a wreck and falls back in', () => {
      for (const [dz, heading] of [[0, 0], [0.8, 0.4], [-1, 1.57]]) {
        const h = tank(68, 50 + dz, heading), t = stage([]);
        wreck(t, h);
        t.run(10, 0);
        let least = 1e9;
        const r = t.run(260, 7, (now) => { for (const p of now) least = Math.min(least, skin(h, p)); });
        assert.ok(least > 0.3, 'stays out of the wreck: ' + least);
        assert.ok(r.jump < 0.25, 'no snapping: ' + r.jump);
        t.run(150, 7);
        assert.ok(home(t), 'back in place');
      }
    });

    it('goes back to his place once the wreck on it has sunk', () => {
      const h = tank(50, 151.6, 0), t = stage([]), w = wreck(t, h);
      t.root.position.z = 150;
      t.run(60, 0);
      for (const s of t.ss) assert.ok(skin(h, t.at(s)) > 0.3);
      w.sink = 0.5;
      t.run(240, 0);
      assert.ok(home(t), 'back in place');
    });

    it('sends shots after the man who stepped aside', () => {
      const t = stage([tank(50, 50.5, 0.7)]);
      t.run(30, 0);
      const near = (o) => Math.min(...t.ss.map((s) => Math.hypot(t.at(s).x - 50 - o.x, t.at(s).z - 50 - o.z)));
      const o = D.FPIdle.shotAt(50, 50);
      assert.ok(o && Math.hypot(o.x, o.z) > 1.5 && near(o) < 0.01, 'a round lands on a drawn man');
      assert.equal(D.FPIdle.shotAt(56, 50), null, 'a round elsewhere is left alone');
      const shell = { id: 77, tx: 5, ty: 5 };
      t.game.projectiles = [shell];
      const fly = Object.assign({}, D.FPIdle.shellAt(shell, t.u));
      assert.ok(near(fly) < 0.01);
      // The killing blow still lands where the shell was flying.
      t.u.hp = 0; t.game.projectiles = [];
      const end = D.FPIdle.shotAt(50, 50);
      assert.ok(Math.hypot(end.x - fly.x, end.z - fly.z) < 0.01);
    });

    it('forgets a living squad once the view drops its models', () => {
      const t = stage([tank(50, 50.5, 0.7)]), scene = new THREE.Scene();
      scene.add(t.root);
      t.run(30, 0);
      const shell = { id: 78, tx: 5, ty: 5 };
      t.game.projectiles = [shell];
      assert.ok(D.FPIdle.shellAt(shell, t.u));
      scene.remove(t.root);
      assert.equal(D.FPIdle.shellAt(shell, t.u), null);
      assert.equal(D.FPIdle.shellAt({ id: 79, tx: 5, ty: 5 }, t.u), null);
      assert.equal(D.FPIdle.shotAt(50, 50), null);
    });

    it('leaves shots at men in their places alone', () => {
      const t = stage([tank(60, 58, 0)]);
      t.u.x = 9; t.u.y = 9;
      t.run(10, 0);
      assert.equal(D.FPIdle.shotAt(90, 90), null);
    });

    it('leaves men alone when no hull is in the way', () => {
      const t = stage([tank(60, 58, 0)]);
      t.run(10, 0);
      t.run(200, 7, () => assert.ok(home(t)));
    });
  });

  describe('life in the stride and at rest', () => {
    const span = (a) => Math.max(...a) - Math.min(...a);
    const bone = (s, n) => s.model.getObjectByName(n);
    const turnOf = (s, o) => s.model.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(o.getWorldQuaternion(new THREE.Quaternion()));
    const barrel = (s) => new THREE.Vector3(0, 0, 1).applyQuaternion(turnOf(s, s.rifle));
    const pitch = (s) => Math.asin(barrel(s).y);
    // A squad whose clip holds the rifle rigidly ahead, as the baked clips do.
    function runners() {
      const q = squad();
      for (const s of q.ss) {
        const act = { time: 0, getClip: () => ({ duration: 0.8 }) };
        s.actions['rifle-run'] = s.actions['rifle-walk'] = act;
        bone(s, 'RightUpperArm').rotation.set(-1.2, 0, 0.5);
        bone(s, 'LeftUpperArm').rotation.set(-1.5, 0, -0.75);
        s.holder.updateMatrixWorld(true);
        // Square the rifle to point ahead from the right hand.
        s.rifle.quaternion.copy(turnOf(s, bone(s, 'RightHand')).invert());
      }
      q.go = (v = 7, aiming = false) => {
        const was = D.FPSoldiers.update;
        D.FPSoldiers.update = (s, dt, speed) => { s.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : 'stand'; s.mps = speed; const a = s.actions[s.cur]; a.time = (a.time + dt * 1.5) % 0.8; };
        D.FPIdle.update(q.ss, 1 / 60, v, aiming, q.u, q.game, q.root, { heightAt: () => 0 }, 10);
        D.FPSoldiers.update = was;
      };
      return q;
    }

    it('works the rifle with each stride and keeps both hands on it', () => {
      const q = runners(), s = q.ss[0];
      const legs = ['Hips', 'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg'].map((n) => bone(s, n).quaternion.clone());
      for (let i = 0; i < 60; i++) q.go();
      const p = [], hand = [];
      let gap = 0;
      for (let i = 0; i < 64; i++) {
        q.go();
        p.push(pitch(s)); hand.push(joint(s, 'RightHand').z);
        const d = barrel(s), v = joint(s, 'LeftHand').sub(s.model.worldToLocal(s.rifle.getWorldPosition(new THREE.Vector3())));
        gap = Math.max(gap, v.addScaledVector(d, -v.dot(d)).length());
      }
      assert.ok(span(p) > 0.05, 'muzzle rises and falls: ' + span(p));
      assert.ok(span(hand) > 0.02, 'arms pump: ' + span(hand));
      assert.ok(gap < 0.12, 'left hand stays on the rifle: ' + gap);
      ['Hips', 'LeftUpperLeg', 'LeftLowerLeg', 'LeftFoot', 'RightUpperLeg'].forEach((n, i) => assert.ok(bone(s, n).quaternion.equals(legs[i]), n + ' untouched'));
    });

    it('gives squadmates different ways of carrying the rifle', () => {
      for (let n = 0; n < 6; n++) {
        const q = runners();
        for (let i = 0; i < 60; i++) q.go();
        assert.notEqual(q.ss[0].idle.style.gait, q.ss[1].idle.style.gait);
        assert.notEqual(q.ss[0].idle.how, q.ss[1].idle.how);
        assert.ok(barrel(q.ss[0]).angleTo(barrel(q.ss[1])) > 0.25, 'carries differ: ' + barrel(q.ss[0]).angleTo(barrel(q.ss[1])));
      }
    });

    it('eases in and out of the stride and gives way to a shot', () => {
      const q = runners(), s = q.ss[0];
      q.u.weapon = { cooldownLeft: 0 };
      q.go(0);
      let last = joint(s, 'RightHand'), jump = 0;
      const follow2 = (n, v) => { for (let i = 0; i < n; i++) { q.go(v); const h = joint(s, 'RightHand'); jump = Math.max(jump, h.distanceTo(last)); last = h; } };
      follow2(60, 7);
      assert.ok(s.idle.posed);
      follow2(40, 0);
      assert.equal(s.idle.posed, false, 'hands the pose back to the clip');
      assert.ok(jump < 0.06, 'no snapping: ' + jump);
      follow2(60, 7);
      q.u.weapon.cooldownLeft = 2;
      for (let i = 0; i < 30; i++) q.go();
      assert.equal(s.idle.gait.w, 0, 'a man firing on the move keeps his aim');
      for (let i = 0; i < 240; i++) q.go(1.2, true);
      assert.equal(s.idle.gait.w, 0, 'walking with sights up is left alone');
    });

    it('rests his weight on one leg and breathes harder after a run', () => {
      const q = squad();
      q.u.order = null;
      for (let i = 0; i < 300; i++) q.step(7);
      const m = q.ss[0].idle;
      assert.ok(m.wind > 0.7, 'out of breath');
      for (let i = 0; i < 90; i++) q.step(0);
      for (const s of q.ss) Object.assign(s.idle, { hold: true, act: null, how: 'low', tx: s.idle.x, tz: s.idle.z, look: 0, lookTo: 0, lookIn: 99, shift: -1, shiftTo: -1, shiftIn: 99 });
      for (let i = 0; i < 120; i++) q.step(0);
      const x0 = joint(q.ss[0], 'Hips').x;
      m.shiftTo = 1;
      for (let i = 0; i < 120; i++) q.step(0);
      assert.ok(joint(q.ss[0], 'Hips').x - x0 > 0.12, 'hips cross over: ' + (joint(q.ss[0], 'Hips').x - x0));
      const ps = [];
      for (let i = 0; i < 600; i++) { q.step(0); ps.push(pitch(q.ss[0])); }
      assert.ok(span(ps) > 0.03, 'the rifle is not held rigid: ' + span(ps));
      assert.equal(m.wind, 0, 'breath recovered');
    });

    it('looks one way and holds the glance', () => {
      const q = squad();
      q.u.order = null;
      for (let i = 0; i < 90; i++) q.step(0);
      const s = q.ss[0];
      D.FPIdle.force(s, 'look');
      Object.assign(s.idle, { hold: false, t: 0, dur: 6, side: 1, look: 0, lookTo: 0, lookIn: 99, rester: false });
      const yaw = [];
      for (let i = 0; i < 150; i++) { q.step(0); const f = new THREE.Vector3(0, 0, 1).applyQuaternion(turnOf(s, bone(s, 'Head'))); yaw.push(Math.atan2(f.x, f.z)); }
      const held = yaw.slice(90, 150);
      assert.ok(held[0] > 0.8 && span(held) < 0.1, 'held glance: ' + held[0] + ' ' + span(held));
    });
  });
});
