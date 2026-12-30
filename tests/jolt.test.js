'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');

const J = D.FPJolt, F = D.FPFrame, DEG = 180 / Math.PI;
const INFO = { len: 7.4, grip: [-1.95, 2.65], tread: 1.2 };
const make = (type = 'combatTank') => J.create(type, INFO);
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
const mount = (len = 2.3) => ({ t: { rotation: vec(), position: vec() }, gun: { rotation: vec(), position: vec(0, 0.38, -0.3) }, muzzle: { position: vec(0, 0, -len - 0.1) }, arc: null, z: -0.3, reach: 0 });
const peak = (rows, f) => rows.reduce((m, r) => (Math.abs(f(r)) > Math.abs(m) ? f(r) : m), 0);
const moved = (r) => Math.hypot(r.cam.x, r.cam.y, r.cam.z);
const turned = (r) => Math.hypot(r.cam.pitch, r.cam.roll, r.cam.yaw) * DEG;
const rocked = (r) => Math.hypot(r.hull.pitch, r.hull.roll) * DEG;

function run(s, secs = 2, o = {}) {
  const dt = o.dt || 1 / 60, rows = [];
  for (let i = 0; i < Math.round(secs / dt); i++) {
    if (o.each) o.each(i * dt, i);
    J.step(s, dt, o.hull || 0, o.look || 0);
    rows.push({ t: (i + 1) * dt, cam: Object.assign({}, s.cam), hull: Object.assign({}, s.hull), gun: s.gun.at });
  }
  return rows;
}
const once = (f, type, o) => { const s = make(type); f(s); return run(s, 2, o); };
const settled = (rows, f) => { const top = Math.abs(peak(rows, f)); let t = 0; for (const r of rows) if (Math.abs(f(r)) > top * 0.05) t = r.t; return t; };
const EVENTS = {
  fire: (s) => J.fire(s, 0.4),
  hit: (s) => J.hit(s, 29, 'shell', 0.6, -0.8),
  bullet: (s) => J.hit(s, 9, 'bullet', 1, 0),
  blast: (s) => J.blast(s, 1.8, 10, -1, 0.3),
  bump: (s) => J.bump(s, 1, 1, 0, true),
};

describe('recoil and blows on the driven vehicle', () => {
  it('every response is brief and ends exactly at rest', () => {
    for (const [name, f] of Object.entries(EVENTS)) {
      const s = make(); f(s);
      const rows = run(s, 2);
      assert.ok(peak(rows, moved) > 0, name);
      assert.ok(settled(rows, moved) < 0.7 && settled(rows, turned) < 0.7, name + ' camera settles');
      assert.ok(settled(rows, rocked) < 1.1, name + ' hull settles');
      for (const o of [s.cam, s.hull, s.eye]) for (const k in o) assert.ok(o[k] === 0, `${name}: ${k} = ${o[k]}`);
      assert.equal(s.gun.at, 0);
      assert.equal(s.pulses.length, 0);
    }
  });

  it('moves smoothly: eases off from rest and rebounds at most once', () => {
    for (const [name, S] of Object.entries(J.SHAPES)) {
      assert.ok(S.f(0.05) < 0.01, name + ' starts gently');
      let turns = 0, sign = 0, prev = 0, low = 0;
      for (let u = 0.01; u < 6; u += 0.01) {
        const v = S.f(u), d = v - prev;
        if (Math.abs(d) > 1e-6) { if (sign && Math.sign(d) !== sign) turns++; sign = Math.sign(d); }
        low = Math.min(low, v); prev = v;
      }
      assert.ok(turns <= 2, `${name} turns ${turns} times`);
      assert.ok(low > -0.35, name + ' is well damped');
    }
  });

  it('looks the same at any frame rate', () => {
    const at = (fps) => once(EVENTS.hit, 'combatTank', { dt: 1 / fps })[Math.round(0.1 * fps) - 1];
    const a = at(30), b = at(60), c = at(240);
    for (const k of ['x', 'y', 'z', 'pitch', 'roll', 'yaw']) {
      assert.ok(Math.abs(a.cam[k] - c.cam[k]) < 1e-9 && Math.abs(b.cam[k] - c.cam[k]) < 1e-9, k);
    }
    assert.ok(Math.abs(a.hull.pitch - c.hull.pitch) < 1e-9);
    assert.ok(Math.abs(a.gun - c.gun) < 1e-9);
  });

  it('firing throws the eye back, lifts the nose and runs the barrel back', () => {
    const rows = once((s) => J.fire(s, 0));
    assert.ok(peak(rows, (r) => r.cam.x) < -0.05);
    assert.ok(peak(rows, (r) => r.cam.pitch) * DEG > 0.8 && peak(rows, turned) < 2);
    assert.ok(peak(rows, (r) => r.hull.pitch) * DEG > 2 && peak(rows, rocked) < 4.5);
    assert.ok(Math.abs(peak(rows, (r) => r.hull.roll)) < 1e-9);
    assert.ok(peak(rows, (r) => r.gun) > 0.95);
    // Over the right side, that side lifts.
    const side = once((s) => J.fire(s, Math.PI / 2), 'combatTank', { look: Math.PI / 2 });
    assert.ok(peak(side, (r) => r.hull.roll) > 0.02);
    assert.ok(peak(side, (r) => r.cam.pitch) > 0.01);
  });

  it('scales with the weapon', () => {
    const k = (t) => peak(once((s) => J.fire(s, 0), t), turned);
    assert.ok(k('trike') < k('quad') && k('quad') < 0.3 * k('combatTank') && k('combatTank') < k('siegeTank'));
    assert.ok(J.strokeOf('combatTank', mount(2.3)) > 0.2 && J.strokeOf('siegeTank', mount(2.6)) > J.strokeOf('combatTank', mount(2.3)));
    assert.ok(J.strokeOf('quad', mount(1.5)) < 0.1);
    assert.equal(J.strokeOf('harvester', mount()), 0);
    assert.equal(peak(once((s) => J.fire(s, 0), 'harvester'), moved), 0);
  });

  it('a burst of fire stays bounded', () => {
    const s = make();
    const rows = run(s, 5, { each: (t, i) => { if (i % 21 === 0 && i < 168) J.fire(s, 0); } });
    assert.ok(peak(rows, moved) <= 0.16 && peak(rows, turned) < 2.2 && peak(rows, rocked) < 4.5);
    assert.ok(peak(rows, (r) => r.gun) <= 1);
    assert.equal(moved(rows[rows.length - 1]), 0);
  });

  it('a hit jolts away from the side it came from, harder for more damage', () => {
    const right = once((s) => J.hit(s, 18, 'shell', 0, -1)); // from the right, travelling left
    assert.ok(peak(right, (r) => r.cam.z) < -0.05);
    assert.ok(peak(right, (r) => r.cam.roll) > 0.01 && peak(right, (r) => r.hull.roll) > 0.02);
    assert.ok(peak(right, (r) => r.cam.yaw) < 0);
    const front = once((s) => J.hit(s, 18, 'shell', -1, 0));
    assert.ok(peak(front, (r) => r.cam.pitch) > 0.01 && peak(front, (r) => r.hull.pitch) > 0.02);
    const k = (d, kind = 'shell') => peak(once((s) => J.hit(s, d, kind, -1, 0)), turned);
    assert.ok(k(9, 'bullet') < 0.2 * k(18));
    assert.ok(k(10, 'rocket') < k(14) && k(14) < k(18) && k(18) < k(29) && k(29) < k(40));
    assert.ok(J.flashOf(9, 'bullet') < J.flashOf(14, 'shell') && J.flashOf(14, 'shell') < J.flashOf(29, 'shell'));
  });

  it('steady machine-gun fire does not keep the view shaking', () => {
    const s = make();
    const rows = run(s, 6, { each: (t, i) => { if (i % 12 === 0) J.hit(s, 9, 'bullet', 0, -1); } });
    assert.ok(peak(rows, moved) < 0.015 && peak(rows, turned) < 0.25);
    assert.equal(peak(rows.filter((r) => r.t > 1), moved), 0);
    // After a lull the next round is felt again.
    run(s, 4);
    J.hit(s, 9, 'bullet', 0, -1);
    assert.ok(peak(run(s, 0.3), moved) > 0);
  });

  it('blasts push away and fade with distance', () => {
    const near = once((s) => J.blast(s, 1.8, 10, 1, 0)), far = once((s) => J.blast(s, 1.8, 25, 1, 0));
    assert.ok(peak(near, (r) => r.cam.x) > 0.03);
    assert.ok(peak(far, moved) < 0.5 * peak(near, moved));
    assert.equal(peak(once((s) => J.blast(s, 1.8, 80, 1, 0)), moved), 0);
  });

  it('driving into something dips the nose; being rammed throws the hull away', () => {
    const into = once((s) => J.bump(s, 1, 1, 0, true));
    assert.ok(peak(into, (r) => r.hull.pitch) < -0.02 && peak(into, (r) => r.cam.x) > 0.03);
    const rammed = once((s) => J.bump(s, 1, 1, 0, false));
    assert.ok(peak(rammed, (r) => r.hull.pitch) > 0.02 && peak(rammed, (r) => r.cam.x) < -0.03);
  });

  it('keeps motion small through the zoomed sight', () => {
    for (const z of [2, 3, 4.5]) {
      const g = J.gain('seat', z);
      assert.ok(g.turn * z < 0.7 && g.move * z < 0.7, 'smaller on screen than unzoomed');
    }
  });
});

describe('reading blows from the battle', () => {
  function arena() {
    const game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    game.units = []; game.buildings = []; game.fx = []; game.projectiles = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    const me = D.Entities.createUnit(game, 'combatTank', 'player', 48.5, 48.5);
    me.facing = 0;
    D.Pilot.enter(game, me);
    const m = mount();
    const v = { u: me, info: INFO, hull: 0, aim: 0, obj: { position: vec(485, 0, 485), rotation: vec(), updateMatrixWorld() {} }, parts: { mounts: [m], muzzle: m.muzzle, contact: { position: vec(0, 0.12, 0), rotation: vec() } } };
    const rows = [];
    const frame = (n = 1, tick = true) => {
      for (let i = 0; i < n; i++) {
        if (tick && i % 3 === 0) D.Combat.tick(game, 0.05);
        v.obj.position.y = 0; v.obj.rotation.x = v.obj.rotation.z = 0;
        const s = J.frame(game, v, me, 1 / 60, 0);
        m.gun.position.z = m.z;
        J.barrel(v, m);
        me.pilot.impact = 0;
        rows.push({ cam: Object.assign({}, s.cam), hull: Object.assign({}, s.hull), flash: s.flash, back: m.gun.position.z - m.z });
      }
      return rows;
    };
    frame();
    const foe = (type, dx, dy) => { const e = D.Entities.createUnit(game, type, 'enemy', me.x + dx, me.y + dy); e.weapon.cooldownLeft = 0; return e; };
    const shoot = (e) => { e.weapon.cooldownLeft = 0; assert.ok(D.Combat.fireManual(game, e, me, me.x, me.y).ok); e.weapon.cooldownLeft = 99; };
    return { game, me, v, m, rows, frame, foe, shoot };
  }

  it('finds the side a shell came from', () => {
    const a = arena();
    a.shoot(a.foe('siegeTank', 0, -4)); // from the left
    a.frame(150);
    assert.ok(a.me.hp < a.me.hpMax);
    assert.ok(peak(a.rows, (r) => r.cam.z) > 0.05);
    assert.ok(peak(a.rows, (r) => r.flash) > 0.9);
    assert.equal(a.v.obj.rotation.z, 0);
    assert.equal(a.v.parts.contact.position.y, 0.12);
  });

  it('treats machine-gun rounds lightly', () => {
    const a = arena();
    a.shoot(a.foe('quad', 2, 0));
    a.frame(60);
    assert.ok(peak(a.rows, (r) => r.cam.x) < 0 && peak(a.rows, moved) < 0.015);
    assert.ok(peak(a.rows, (r) => r.flash) < 0.3);
  });

  it('fires its own gun and brings the barrel home', () => {
    const a = arena();
    a.m.gun.rotation.x = 0.1;
    assert.ok(D.Pilot.fire(a.game, a.me, { x: a.me.x + 7, y: a.me.y }).ok);
    a.frame(6);
    assert.ok(a.m.gun.position.z - a.m.z > 0.2 && a.m.gun.position.y < 0.38);
    assert.ok(a.v.obj.rotation.x > 0);
    a.frame(120);
    assert.equal(a.m.gun.position.z, a.m.z);
    assert.equal(a.m.gun.position.y, 0.38);
  });

  it('feels a nearby blast and a collision, and leaves worm bites alone', () => {
    const a = arena();
    a.game.fx.push({ type: 'explode', x: a.me.x + 1, y: a.me.y, life: 0.25, r: 0.4, kill: 'vehicle' });
    a.frame(90);
    assert.ok(peak(a.rows, (r) => r.cam.x) < -0.02);
    a.rows.length = 0;
    const o = a.foe('combatTank', 0, 1); o.weapon.cooldownLeft = 99;
    J.crashed(a.v.jolt, { a: o, b: a.me, v: 10, x: a.me.x, y: a.me.y + 0.5 }, a.me);
    a.me.hp -= 12; a.me.pilot.impact = 0.9;
    a.frame(90);
    assert.ok(peak(a.rows, (r) => r.cam.z) < -0.04 && peak(a.rows, (r) => r.flash) > 0.3);
    a.rows.length = 0;
    a.me.hp -= 70;
    a.game.fx.push({ type: 'explode', x: a.me.x, y: a.me.y, r: 0.55, life: 0.28, color: '#c2a05a' });
    a.frame(1, false);
    assert.ok(a.v.jolt.bitten);
    assert.equal(peak(a.frame(30), moved), 0);
  });

  it('aims from where the eye would be without the shove', () => {
    const a = arena();
    const cam = { position: vec(1, 2, 3), rotation: vec(-0.1, F.yaw(0.3), 0.02), updateMatrixWorld() {} };
    const o = vec(), d = vec();
    J.camera(a.v, cam, 'seat', 1, 0.3);
    assert.equal(J.sight(a.v, cam, o, d), false);
    J.hit(a.v.jolt, 29, 'shell', 0.5, 1);
    a.frame(5, false);
    const tilted = a.v.obj.rotation.z;
    assert.ok(tilted !== 0);
    J.hold(a.v, true);
    assert.equal(a.v.obj.rotation.z, 0);
    J.camera(a.v, cam, 'seat', 1, 0.3);
    assert.equal(a.v.obj.rotation.z, tilted);
    assert.notEqual(cam.position.z, 3);
    assert.ok(J.sight(a.v, cam, o, d));
    assert.deepEqual([o.x, o.y, o.z], [1, 2, 3]);
    assert.ok(Math.abs(Math.atan2(d.z, d.x) - 0.3) < 1e-9 && Math.abs(Math.asin(d.y) + 0.1) < 1e-9);
    // A camera someone else has moved is taken as it is.
    cam.position.x += 5;
    assert.equal(J.sight(a.v, cam, o, d), false);
  });

  it('is wired into the driving view only', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    assert.match(src, /D\.FPJolt && !st\.flight\) D\.FPJolt\.sight/);
    assert.match(src, /if \(dist < 80\) st\.shake = Math\.max/, 'the quicksand still rumbles');
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), /js\/fp\/jolt\.js/);
  });
});
