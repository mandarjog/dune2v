'use strict';
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require('../js/fp/airtraffic.js');
const file = (f) => path.join(__dirname, '..', f);
if (fs.existsSync(file('js/fp/airpivot.js'))) require(file('js/fp/airpivot.js'));

const F = D.FPFrame, DT = 1 / 30;
const SPONSONS = [[0.9, 0.9], [-0.9, 0.9]], BOW = [[0, 0.6]];
const P = () => D.AirPivot || { enter() {}, leave() {}, gone() {}, stats: () => ({}), frame() {}, step: (u, s, x, z, dt, o) => D.FPDrive.step(s, x, z, dt, o) };

describe('Halted tanks turning to aim, seen from the ornithopter', () => {
  let game, views, remains;

  function hull(arcs = SPONSONS, x = 45, y = 45, heading = 0, type = 'combatTank') {
    const u = D.Entities.createUnit(game, type, 'player', x, y);
    u.facing = heading;
    const mounts = arcs.map((arc) => ({ arc, t: {} }));
    const drive = D.FPDrive.create(x * 10, y * 10, heading);
    const v = { u, parts: { mounts, fixed: !!arcs[0], turret: mounts[0].t }, hull: heading, aim: heading, drive, info: { len: 7 },
      obj: { visible: true, position: { x: x * 10, z: y * 10 }, rotation: { y: 0 } }, airRide: { drive, on: null, held: false, hurry: 0 },
      driveOpts: { type, top: 12, travel: false, ahead: null, left: 0, face: null, crowd: null, free: () => true } };
    views.set(u.id, v);
    return v;
  }

  function aim(v, a, tiles = 3) {
    const u = v.u;
    if (a == null) { v.aimAt = v.airRide.on = v.driveOpts.face = null; return; }
    v.aimAt = v.airRide.on = { x: u.x + Math.cos(a) * tiles, y: u.y + Math.sin(a) * tiles, hp: 10 };
    v.driveOpts.face = a;
  }

  function hold(v, secs, a, o = {}) {
    const s = v.drive, r = { turned: 0, peak: 0, jerk: 0, backs: 0, moved: 0 };
    let dir = 0;
    for (let i = 0; i < Math.round(secs / DT); i++) {
      aim(v, typeof a === 'function' ? a(i * DT) : a);
      if (o.early) v.driveOpts.face = null;
      v.u.weapon.cooldownLeft = o.cool != null ? o.cool : 3;
      D.AirTraffic.frame(game, views, remains);
      const h = s.heading, y = s.yaw, x0 = s.x, z0 = s.z;
      if (o.each) o.each(i);
      for (const w of views.values()) {
        if (!w.drive) continue;
        D.AirTraffic.step(w.u, w.drive, w.u.x * 10, w.u.y * 10, DT, w.driveOpts);
        w.hull = w.drive.heading; w.obj.position.x = w.drive.x; w.obj.position.z = w.drive.z;
      }
      const d = F.angleDiff(h, s.heading);
      r.turned += Math.abs(d); r.peak = Math.max(r.peak, Math.abs(d) / DT); r.jerk = Math.max(r.jerk, Math.abs(s.yaw - y) / DT);
      r.moved += Math.hypot(s.x - x0, s.z - z0);
      if (o.after) o.after(i);
      if (Math.abs(d) / DT > 0.2) { if (dir && Math.sign(d) !== dir) r.backs++; dir = Math.sign(d); }
    }
    return r;
  }
  const off = (v, a) => Math.abs(F.angleDiff(v.drive.heading, a));
  const bears = (v, a) => D.FPSteady.outside(v.parts.mounts, F.angleDiff(v.drive.heading, a)) < 0.15;

  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    views = new Map(); remains = [];
    P().off = false;
    P().enter();
  });
  afterEach(() => { P().off = false; P().leave(); });

  it('lets sponson guns take a target off the bow without moving the hull', () => {
    const v = hull();
    assert.equal(hold(v, 4, 0.9).turned, 0);
    assert.equal(hold(v, 4, -1.0, { cool: 0.5 }).turned, 0);
    assert.equal(hold(v, 8, (t) => (Math.floor(t / 1.2) % 2 ? 0.8 : -0.7), { cool: 0.5 }).turned, 0);
  });

  it('lets a bow gun take up small offsets and ignores a brief flicker', () => {
    const v = hull(BOW);
    assert.equal(hold(v, 4, 0.35).turned, 0);
    assert.equal(hold(v, 6, (t) => (t % 1.5 < 0.25 ? 1.2 : 0.1)).turned, 0);
  });

  it('pivots unhurriedly to bring a target astern into reach', () => {
    const v = hull();
    const r = hold(v, 6, 2.4);
    assert.ok(r.peak <= 1.1, `peak ${r.peak}`);
    assert.ok(r.jerk < 6, `angular acceleration ${r.jerk}`);
    assert.ok(bears(v, 2.4) && off(v, 2.4) < 0.8, `left ${off(v, 2.4)}`);
    assert.equal(r.moved, 0);
    assert.equal(v.drive.yaw, 0);
  });

  it('comes round before an approaching enemy is in range', () => {
    const v = hull(BOW);
    hold(v, 0.1, null);
    v.airRide.on = { x: 45, y: 45 + D.config.units.combatTank.weapon.range + 1, hp: 10 };
    for (let i = 0; i < 60; i++) {
      v.u.weapon.cooldownLeft = 0;
      D.AirTraffic.frame(game, views, remains);
      D.AirTraffic.step(v.u, v.drive, 450, 450, DT, v.driveOpts);
    }
    assert.ok(bears(v, Math.PI / 2), `left ${off(v, Math.PI / 2)}`);
  });

  it('does not pivot its nose into a wall', () => {
    const v = hull(BOW);
    v.driveOpts.free = (x, z) => z < 452.5;
    hold(v, 5, 1.5, { cool: 0.2 });
    const s = v.drive;
    assert.ok(s.z + Math.sin(s.heading) * s.box.l * 0.8 < 452.5, `heading ${s.heading}`);
  });

  it('keeps its corners out of a neighbor and a wreck', () => {
    const v = hull(BOW);
    hold(v, 0.1, null);
    const b = hull(BOW, 45, 45 + (v.drive.box.w * 2 + 0.3) / 10);
    remains.push({ man: false, sink: 0, v: { u: { type: 'combatTank', hp: 0 }, hull: 0, obj: { position: { x: 450, z: 450 - v.drive.box.w * 2 - 0.3 }, rotation: { y: 0 } } } });
    const r = hold(v, 3, 1.5, { cool: 0.2 });
    assert.ok(r.jerk < 13, `angular acceleration ${r.jerk}`);
    assert.ok(D.Crash.sink(v.drive.box, v.drive.x, v.drive.z, b.drive.box, b.drive.x, b.drive.z) < 0.3);
  });

  it('leaves moving hulls to the traffic', () => {
    const run = (off) => {
      views = new Map();
      P().leave(); P().enter(); P().off = off;
      const v = hull(SPONSONS), out = [];
      Object.assign(v.driveOpts, { travel: true, ahead: { x: 520, z: 470 }, left: 70 });
      for (let i = 0; i < 15; i++) { v.u.x += 0.03; hold(v, DT, null); }
      assert.ok(v.drive.mode);
      for (let i = 0; i < 90; i++) {
        v.u.x += 0.03; v.u.y += 0.01;
        hold(v, DT, 1);
        if (v.drive.mode) out.push([v.drive.x, v.drive.z, v.drive.heading]);
      }
      return out;
    };
    const a = run(true), b = run(false);
    assert.ok(a.length > 50);
    assert.deepEqual(a, b);
    assert.ok(D.AirPivot);
  });

  /** A soldier drawn at (x, z), whose squad stands elsewhere and whose place is offset by airberth and airapart. */
  function soldier(x, z) {
    const u = D.Entities.createUnit(game, 'infantry', 'player', 46, 46);
    const man = { ox: 1, oz: 0.5, dx: 0, dz: 0 }, M = { ex: 0.4, ez: -0.3, sx: 0.1, sz: 0.2 };
    const q = { men: [man] };
    const v = { u, info: { infantry: true }, obj: { visible: true, position: { x: 460, z: 460 }, crowd: { q, men: [{}], fight: { Q: q, men: [M] } } } };
    views.set(u.id, v);
    const put = (X, Z) => { man.dx = X - 460 - man.ox - M.ex - M.sx; man.dz = Z - 460 - man.oz - M.ez - M.sz; };
    put(x, z);
    return { v, put, at: () => [460 + man.ox + man.dx + M.ex + M.sx, 460 + man.oz + man.dz + M.ez + M.sz] };
  }
  function under(v, m) {
    const s = v.drive, [x, z] = m.at(), [l, w] = D.Crash.size(v.u.type), c = Math.cos(s.heading), n = Math.sin(s.heading);
    return Math.abs((x - s.x) * c + (z - s.z) * n) < l * 1.1 && Math.abs((z - s.z) * c - (x - s.x) * n) < w * 1.1;
  }
  /** Just ahead of the corner of the hull, on the side it turns to. */
  const ahead = (v, k) => {
    const s = v.drive, [l, w] = D.Crash.size(v.u.type).map((q) => q * 1.1), h = s.heading + k;
    return [s.x + Math.cos(h) * l - Math.sin(h) * w * 0.9, s.z + Math.sin(h) * l + Math.cos(h) * w * 0.9];
  };

  it('stops a pivot for a soldier who walks into its way', () => {
    for (const k of [0.12, 0.3]) {
      views = new Map();
      const v = hull(BOW), m = soldier(470, 470);
      hold(v, 1.2, 2.2);
      assert.ok(v.drive.yaw > 0.3, 'pivoting');
      m.put(...ahead(v, k));
      assert.ok(!under(v, m));
      let hits = 0;
      hold(v, 2, 2.2, { cool: 0.1, after: () => { if (under(v, m)) hits++; } });
      assert.equal(hits, 0);
      assert.ok(v.airPivot.men.length >= 2);
      assert.ok(Math.hypot(v.airPivot.men[0] - m.at()[0], v.airPivot.men[1] - m.at()[1]) < 1e-6);
    }
  });

  it('does not sweep over a soldier to ease an overlap', () => {
    const [l, w] = D.Crash.size('combatTank').map((q) => q * 1.1);
    const run = (hem) => {
      views = new Map();
      const v = hull(BOW);
      hold(v, 0.1, null);
      // Two under one corner and one under the opposite one, so that one way round looks better.
      soldier(450 + l * 0.9, 450 + w * 0.9); soldier(450 + l * 0.8, 450 + w * 0.85);
      soldier(450 + l * 0.85, 450 - w * 0.9);
      const men = hem ? [soldier(450 + l * 0.9, 450 - w - 0.5), soldier(450 + l * 0.9, 450 + w + 0.5)] : [];
      const clear = men.filter((m) => !under(v, m));
      assert.equal(clear.length, men.length);
      let hits = 0;
      const r = hold(v, 3, null, { after: () => { for (const m of clear) if (under(v, m)) hits++; } });
      return { hits, turned: r.turned };
    };
    assert.ok(run(false).turned > 0.1);
    assert.equal(run(true).hits, 0);
  });

  it('eases off a soldier standing under it', () => {
    const v = hull(BOW), [l, w] = D.Crash.size('combatTank').map((q) => q * 1.1);
    const m = soldier(450 + l * 0.9, 450 + w * 0.9);
    hold(v, 3, null);
    assert.ok(!under(v, m));
  });

  it('turns a hull that has stalled while settling', () => {
    const v = hull(BOW);
    hold(v, 0.1, null);
    const step = D.FPDrive.step;
    v.drive.mode = 1;
    // As when the way to the spot is shut.
    D.FPDrive.step = function (s, x, z, dt, o) { if (s.mode === 1) { s.speed = s.yaw = 0; s.hold = (s.hold || 0) + dt; return s; } return step.apply(this, arguments); };
    try { hold(v, 1, 2, { cool: 0.2 }); } finally { D.FPDrive.step = step; }
    assert.ok(!v.drive.mode);
    hold(v, 1, 2, { cool: 0.2 });
    assert.ok(bears(v, 2), 'left ' + off(v, 2));
  });

  it('comes round in time for a shot and caps yaw left over from driving', () => {
    const v = hull(BOW);
    hold(v, 0.1, null);
    v.drive.yaw = 3.6;
    const r = hold(v, 1.5, 2.5, { cool: 0.1 });
    assert.ok(r.peak <= 1.9 + 1e-6, 'peak ' + r.peak);
    assert.ok(bears(v, 2.5), 'left ' + off(v, 2.5));
    const w = hull(BOW, 55, 55);
    hold(w, 1.4, 2.5, { cool: 0.3 });
    assert.ok(bears(w, 2.5), 'left ' + off(w, 2.5));
  });

  it('leaves hulls and wrecks where they are drawn on landing and clears its state', () => {
    const v = hull(BOW), w = hull(BOW, 55, 55);
    soldier(453, 458);
    hold(w, 2, 1.5);
    w.u.hp = 0; views.delete(w.u.id);
    P().gone(w);
    remains.push({ man: false, sink: 0, v: w });
    hold(v, 1.2, 2);
    const snap = () => JSON.stringify([v, w].map((q) => [q.drive.x, q.drive.z, q.drive.heading, q.hull, q.obj.position, q.obj.rotation]));
    const sim = () => JSON.stringify(game.units.map((u) => [u.x, u.y, u.facing, u.hp]));
    const drawn = snap(), s0 = sim();
    assert.ok(v.airPivot && v.airPivot.goal != null);
    P().leave();
    assert.equal(snap(), drawn);
    assert.equal(sim(), s0);
    assert.equal(v.airPivot, undefined);
    assert.equal(w.airPivot, undefined);
    assert.equal(v.driveOpts.pivot, null);
    assert.deepEqual(P().stats(), { on: false, broken: false, faults: 0, held: 0, squads: 0, refs: 0 });
    const h = v.drive.heading;
    hold(v, DT, 2);
    assert.ok(off(v, h) < 0.15);
    assert.equal(v.airPivot, undefined);
  });

  it('falls back to the follower and clears the pivot after an exception', () => {
    const v = hull(BOW);
    hold(v, 1.2, 2);
    const warn = console.warn, step = D.FPDrive.step, seen = [];
    console.warn = () => {};
    D.FPDrive.step = function (s, x, z, dt, o) { seen.push(o.pivot == null); return step.apply(this, arguments); };
    try {
      const outside = D.FPSteady.outside;
      D.FPSteady.outside = () => { throw new Error('boom'); };
      try { hold(v, DT, 2); } finally { D.FPSteady.outside = outside; }
      assert.equal(P().stats().broken, true);
      assert.equal(v.airPivot, undefined);
      assert.equal(v.driveOpts.pivot, null);
      assert.equal(v.driveOpts.face, 2);
      hold(v, 3, 2);
      assert.ok(seen.length > 80 && seen.every(Boolean));
      assert.ok(off(v, 2) < 0.1);
      P().leave(); P().enter();
      assert.equal(P().stats().broken, false);
      P().frame(game, { values() { throw new Error('boom'); } });
      assert.equal(P().stats().broken, true);
      P().leave(); P().enter();
      hold(v, 0.2, 0.5);
      D.FPDrive.step = () => { throw new Error('drive'); };
      assert.throws(() => P().step(v.u, v.drive, 450, 450, DT, v.driveOpts));
      assert.equal(v.driveOpts.pivot, null);
      assert.equal(v.driveOpts.face, 0.5);
    } finally { console.warn = warn; D.FPDrive.step = step; }
  });

  it('keeps out of factory rollouts', () => {
    const v = hull();
    v.airRoll = {};
    hold(v, 2, 0.9);
    assert.ok(D.AirPivot);
    assert.equal(v.airPivot, undefined);
    assert.ok(off(v, 0.9) < 0.05);
  });

  it('can be switched off and stays out of the traffic twin', () => {
    const v = hull();
    P().off = true;
    hold(v, 3, 0.9);
    assert.ok(off(v, 0.9) < 0.05);
    assert.ok(D.AirPivot);
    P().off = false;
    const twin = D.AirTraffic.twin(), w = hull(SPONSONS, 55, 55);
    aim(w, 0.9);
    for (let i = 0; i < 90; i++) { twin.frame(game, views, remains); twin.step(w.u, w.drive, 550, 550, DT, w.driveOpts); }
    assert.ok(off(w, 0.9) < 0.05);
  });

  it('is wired into the flight only and uses no crash physics', () => {
    const read = (f) => fs.readFileSync(file(f), 'utf8');
    assert.match(read('index.html'), /js\/fp\/steady\.js"><\/script>\s*<script src="js\/fp\/airpivot\.js">/);
    assert.match(read('js/fp/flyover.js'), /D\.AirPivot\.leave\(\)/);
    for (const f of ['command', 'airrollout', 'view', 'cmdunits', 'drive']) assert.doesNotMatch(read('js/fp/' + f + '.js'), /AirPivot/);
    assert.deepEqual(fs.readdirSync(file('js/fp')).filter((f) => f.endsWith('.js') && /AirPivot/.test(read('js/fp/' + f))).sort(), ['airpivot.js', 'airtraffic.js', 'flyover.js']);
    assert.equal(D.AirPivot.inset, undefined);
    assert.doesNotMatch(read('js/fp/airpivot.js'), /twin\(|Math\.random/);
    assert.doesNotMatch(read('js/fp/airpivot.js'), /Crash\.(frame|bind|crowd|take)|C\.(frame|bind|crowd|take)/);
  });
});
