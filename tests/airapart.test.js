'use strict';
// Soldiers seen from the ornithopter keep apart and go round men on the ground.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
for (const f of ['detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'airtrigger', 'airabout', 'airapart']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
const L = D.AirFight.logic;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let nextId = 1, hulls = [], remains = [], rocks = null;

function squad(x, z, o = {}) {
  const id = nextId++, spots = o.spots || [[0, 0]];
  const Q = { x, z, vx: 0, vz: 0, run: false, aim: 0, head: 0, want: 0, men: spots.map(([ox, oz], i) => ({ id: id * 3 + i, ox, oz, dx: 0, dz: 0, step: 0, yaw: 0 })) };
  const C = { s: 1.35, dead: -1, q: Q, owner: 'player', men: spots.map(() => ({ yaw: 0, k: 1 })) };
  const u = { id, type: 'infantry', owner: 'player', hp: 40, x: x / 10, y: z / 10, weapon: { cooldownLeft: 3 } };
  const S = C.fight = L.enlist(C, Q, id);
  S.Q = Q; S.F = null;
  L.think(S, Q, u, 0, false, false, true, false, 1);
  for (const M of S.men) { M.lie = M.keepLie = false; M.u = 0; M.turn = M.turnTo = 0; M.habitIn = 99; M.habit = 0; M.rester = false; M.rest = null; M.wait = 0; M.seat = 0; }
  const T = { S, Q, C, u, vx: 0, vz: 0, step: 0, far: 0, men: [] };
  T.frame = () => {
    Q.x += T.vx * DT; Q.z += T.vz * DT;
    Q.vx = T.vx; Q.vz = T.vz; Q.run = Math.hypot(T.vx, T.vz) > 1.2;
    D.AirBerth.squad(C, Q, DT, rocks);
    const was = T.men;
    T.men = Q.men.map((P, i) => ({ x: Q.x + P.ox + P.dx + S.men[i].ex, z: Q.z + P.oz + P.dz + S.men[i].ez, ox: P.dx, oz: P.dz, ax: P.ap ? P.ap.x : 0, az: P.ap ? P.ap.z : 0 }));
    T.men.forEach((m, i) => {
      T.far = Math.max(T.far, Math.hypot(m.ox, m.oz));
      if (was[i]) T.step = Math.max(T.step, Math.hypot(m.x - was[i].x, m.z - was[i].z));
    });
  };
  return T;
}
function run(list, secs, each) {
  for (let t = 0; t < secs - 1e-9; t += DT) {
    D.AirBerth.set(hulls, remains);
    for (const T of list) T.frame();
    if (each) each(t);
  }
}
const gap = (a, b) => Math.hypot(a.men[0].x - b.men[0].x, a.men[0].z - b.men[0].z);
function fallen(x, z) {
  const T = squad(x, z);
  L.fell(T.S, T.Q, { kind: 'shot', power: 0.25, dx: 0, dz: 1, x: 0, z: 0 });
  L.sink(T.S, 5);
  const M = T.S.men[0], f = M.fall, k = T.S.k, go = (f.c.go || 0) * k;
  const cx = x + (f.px || 0) + f.wx * go, cz = z + (f.pz || 0) + f.wz * go;
  remains.push({ man: true, sink: 0, v: { obj: { crowd: T.C, position: { x, z } } } });
  const a = [cx + f.wx * 0.8 * k, cz + f.wz * 0.8 * k], b = [cx - f.wx * 0.8 * k, cz - f.wz * 0.8 * k];
  return { x: cx, z: cz, d: (px, pz) => seg(px, pz, a, b) };
}
function seg(x, z, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - dx * k, z - a[1] - dz * k);
}
const lie = (T) => { const M = T.S.men[0]; M.lie = true; M.u = 1; M.yaw = 0; };

describe('soldiers keeping apart seen from the ornithopter', () => {
  beforeEach(() => { hulls = []; remains = []; rocks = null; D.AirBerth.leave(); L.reseed(7); if (D.AirApart) D.AirApart.off = false; });
  afterEach(() => { D.AirBerth.leave(); if (D.AirApart) D.AirApart.off = false; });

  it('loads after airabout.js and draws nothing', () => {
    assert.ok(D.AirApart, 'D.AirApart exists');
    assert.match(read('index.html'), /<script src="js\/fp\/airabout\.js"><\/script>\s*<script src="js\/fp\/airapart\.js"><\/script>/);
    assert.doesNotMatch(read('js/fp/airapart.js'), /Math\.random|D\.rng|Mesh\(|THREE/);
    assert.equal(D.AirApart.off, false);
  });

  it('keeps a facing when first seen running beside a hull', () => {
    hulls = [{ x: 305, z: 300, h: 0, sp: 0, type: 'combatTank' }];
    const a = squad(300, 300);
    a.vx = 6;
    run([a], 1, () => {
      const B = a.Q.men[0].b;
      assert.ok(B && Number.isFinite(B.turn) && (B.face === null || Number.isFinite(B.face)), 'facing ' + (B && B.face));
      assert.ok(Number.isFinite(B.x + B.z));
    });
  });

  it('bears aside early, keeps to one side and comes back', () => {
    const a = squad(300, 300), b = squad(320, 300);
    run([a, b], 0.1);
    a.vx = 6; b.vx = -6;
    let least = 9, early = 0, flips = 0, side = 0;
    run([a, b], 4.5, () => {
      least = Math.min(least, gap(a, b));
      if (b.Q.x - a.Q.x > 4) early = Math.max(early, Math.abs(a.men[0].oz - b.men[0].oz));
      const s = Math.abs(a.men[0].oz) > 0.15 ? Math.sign(a.men[0].oz) : 0;
      if (s && side && s !== side) flips++;
      if (s) side = s;
    });
    assert.ok(least > 0.8, 'closest ' + least);
    assert.ok(early > 0.25, 'early ' + early);
    assert.equal(flips, 0);
    assert.ok(side > 0, 'keeps right');
    assert.ok(a.far < 2.2 && b.far < 2.2, 'strays ' + a.far);
    assert.ok(a.step < 0.3 && b.step < 0.3, 'step ' + a.step);
    assert.ok(Math.hypot(a.men[0].ox, a.men[0].oz) < 0.1, 'back in place');
  });

  it('keeps men apart while they run round a hull', () => {
    hulls = [{ x: 315, z: 300, h: 0, sp: 0, type: 'combatTank' }];
    const a = squad(300, 300), b = squad(300.1, 300.3), c = squad(299.8, 299.8);
    run([a, b, c], 0.1);
    a.vx = b.vx = c.vx = 6;
    let least = 9;
    run([a, b, c], 5, (t) => {
      if (t > 1) least = Math.min(least, gap(a, b), gap(a, c), gap(b, c));
      for (const T of [a, b, c]) assert.ok(D.AirBerth.room(T.men[0].x, T.men[0].z) > 0, 'inside hull');
    });
    assert.ok(least > 0.6, 'closest ' + least);
    for (const T of [a, b, c]) assert.ok(T.step < 0.4, 'step ' + T.step);
  });

  it('lets mates who cross bear aside', () => {
    const a = squad(300, 300, { spots: [[0, 1.5], [0, -1.5]] });
    run([a], 0.1);
    a.vx = 6;
    run([a], 0.5);
    const d0 = Math.hypot(a.men[0].x - a.men[1].x, a.men[0].z - a.men[1].z);
    let least = 9;
    run([a], 2, (t) => {
      const k = Math.min(1, t / 0.8);
      a.Q.men[0].oz = 1.5 - 3 * k; a.Q.men[1].oz = -1.5 + 3 * k;
      least = Math.min(least, Math.hypot(a.men[0].x - a.men[1].x, a.men[0].z - a.men[1].z));
    });
    assert.ok(d0 > 1.5, 'apart at first');
    assert.ok(least > 0.6, 'closest ' + least);
  });

  it('stands apart', () => {
    const a = squad(300, 300), b = squad(300.1, 300.1), c = squad(300, 300.2);
    run([a, b, c], 2);
    assert.ok(Math.min(gap(a, b), gap(a, c), gap(b, c)) > 0.9, 'apart');
    for (const T of [a, b, c]) { assert.ok(T.step < 0.25, 'step ' + T.step); assert.ok(T.far < 3, 'strays ' + T.far); }
    assert.ok(a.far < 0.05, 'the first stays');
  });

  it('leaves a man lying down where he is and goes round him', () => {
    const a = squad(300, 300), b = squad(300.1, 300.1), c = squad(290, 300.5);
    lie(b);
    run([a, b, c], 1.5);
    assert.ok(b.far < 1e-6, 'lying man stays');
    assert.ok(gap(a, b) > 0.8, 'the other steps off');
    c.vx = 6;
    let least = 9;
    run([a, b, c], 3, () => { least = Math.min(least, seg(c.men[0].x, c.men[0].z, [300.1, 299], [300.1, 301.2])); });
    assert.ok(least > 0.5, 'round him ' + least);
    assert.ok(b.far < 1e-6, 'lying man stays');
  });

  it('does not move a man thrown by a blast', () => {
    const a = squad(300, 300), b = squad(300.1, 300.1);
    b.S.men[0].sh = { on: true, held: false, down: false, t: 0.2, kind: 'shield' };
    run([a, b], 1.5);
    assert.ok(b.far < 1e-6, 'stays');
    assert.ok(gap(a, b) > 0.8, 'the other steps off');
  });

  it('holds a man who lies down while stepping aside', () => {
    const a = squad(300, 300), b = squad(300.1, 300.1);
    run([a, b], 0.15);
    lie(b);
    run([a, b], 0.1);
    const x = b.men[0].x, z = b.men[0].z;
    run([a, b], 1.5);
    assert.ok(Math.hypot(b.men[0].x - x, b.men[0].z - z) < 0.05, 'stays');
    assert.ok(gap(a, b) > 0.8, 'the other steps off');
  });

  it('lets a runner who only shields his face bear aside', () => {
    const a = squad(300, 300), b = squad(320, 300);
    run([a, b], 0.1);
    a.vx = 6; b.vx = -6;
    a.S.men[0].sh = { on: true, held: false, down: false, t: 0.2, kind: 'shield' };
    b.S.men[0].sh = { on: true, held: false, down: false, t: 0.2, kind: 'shield' };
    let least = 9;
    run([a, b], 3, () => { least = Math.min(least, gap(a, b)); });
    assert.ok(least > 0.8, 'closest ' + least);
    assert.ok(a.step < 0.3 && b.step < 0.3);
  });

  it('goes round a fallen man and does not stop on him', () => {
    const f = fallen(310, 300), a = squad(300, f.z);
    run([a], 0.1);
    a.vx = 6;
    let least = 9;
    run([a], 3.5, () => { least = Math.min(least, f.d(a.men[0].x, a.men[0].z)); });
    assert.ok(least > 0.5, 'round him ' + least);
    assert.ok(a.step < 0.3, 'step ' + a.step);
    const b = squad(f.x, f.z);
    run([b], 2);
    assert.ok(f.d(b.men[0].x, b.men[0].z) > 0.6, 'off him');
    assert.ok(b.step < 0.25, 'step ' + b.step);
  });

  it('steps off a man who falls where he stands beside a hull', () => {
    hulls = [{ x: 300, z: 300, h: 0, sp: 0, type: 'combatTank' }];
    const a = squad(300, 300);
    run([a], 1);
    const f = fallen(a.men[0].x, a.men[0].z);
    run([a], 2.5);
    assert.ok(f.d(a.men[0].x, a.men[0].z) > 0.55, 'off him');
    assert.ok(D.AirBerth.room(a.men[0].x, a.men[0].z) > 0.2, 'clear of hull');
  });

  it('does not bear aside into a stone', () => {
    rocks = D.FPDetour.field('air', [{ x: 310, z: 302.2, a: 1.5 }]);
    const R = rocks.near(310, 302, 8, []);
    const a = squad(300, 300), b = squad(320, 300);
    run([a, b], 0.1);
    a.vx = 6; b.vx = -6;
    let least = 9;
    run([a, b], 3, () => {
      least = Math.min(least, gap(a, b));
      for (const T of [a, b]) assert.ok(D.FPDetour.room(R, T.men[0].x, T.men[0].z, 1) > 0.2, 'in stone');
    });
    assert.ok(least > 0.7, 'closest ' + least);
  });

  it('eases back when switched off', () => {
    assert.ok(D.AirApart);
    const a = squad(300, 300), b = squad(300.1, 300.3);
    run([a, b], 0.1);
    a.vx = b.vx = 6;
    run([a, b], 1.5);
    assert.ok(gap(a, b) > 0.8);
    assert.ok(gap(a, b) < 2, 'not too far ' + gap(a, b));
    D.AirApart.off = true;
    run([a, b], 2);
    assert.ok(Math.hypot(b.men[0].ox, b.men[0].oz) < 0.25 && Math.hypot(a.men[0].ox, a.men[0].oz) < 0.25);
    assert.ok(!a.Q.men[0].ap && !b.Q.men[0].ap);
    assert.ok(a.step < 0.3 && b.step < 0.3);
    assert.equal(D.AirApart.count(), 0);
  });

  it('forgets everything on landing and on a new game', () => {
    assert.ok(D.AirApart);
    const a = squad(300, 300), b = squad(300.1, 300.1);
    fallen(305, 300);
    run([a, b], 1);
    assert.ok(D.AirApart.count() > 0 && b.Q.men[0].ap);
    D.AirMen.leave();
    assert.equal(D.AirApart.count(), 0);
    assert.ok(!b.Q.men[0].ap && !a.Q.men[0].ap);
    const g = { units: [], map: {}, tick: 10 };
    D.AirBerth.frame(g, new Map(), []);
    a.frame(); b.frame();
    const was = b.Q.men[0].ap;
    assert.ok(was);
    D.AirBerth.frame({ units: [], map: {}, tick: 0 }, new Map(), []);
    assert.ok(!b.Q.men[0].ap && was.gone, 'new game');
    assert.equal(D.AirApart.count(), 0);
    D.AirBerth.frame(g, new Map(), []);
    a.frame();
    g.tick = 2;
    D.AirBerth.frame(g, new Map(), []);
    assert.ok(!a.Q.men[0].ap, 'same game started again');
    assert.equal(D.AirApart.count(), 0);
  });
});
