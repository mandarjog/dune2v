'use strict';
// Soldiers seen from the ornithopter go round halted tanks and wrecks.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
for (const f of ['detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'airtrigger', 'airabout', 'airapart', 'airway']) {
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

const tank = (x, z, h = 0, wreck = false) => ({ x, z, h, sp: 0, type: 'combatTank', wreck });
const THREE = [[-0.75, 0.25], [0.05, -0.55], [0.75, 0.4]];
function reset() { hulls = []; remains = []; rocks = null; nextId = 1; D.AirBerth.leave(); L.reseed(7); }
function jam(wreck = false, k = 0) {
  return [tank(310, 300, 0, wreck), tank(310, 305.5, 0.2, wreck), tank(311, 294.5, -0.2, wreck), tank(320, 302.5, 0.3, wreck), tank(320, 297, -0.3, wreck), tank(321, 308, 0, wreck), tank(321, 291.5, 0.4, wreck), tank(330, 300, 0.5, wreck), tank(330, 306, 0.1, wreck), tank(331, 294, 0, wreck)]
    .map((h) => Object.assign(h, { z: 300 + (h.z - 300) * (1.1 + k * 0.05), h: h.h + (k % 3) * 0.3 }));
}
function march(list, secs = 8) {
  const o = { inside: 0, soft: 0, step: 0, far: 0, trail: [], routed: 0 };
  run(list, secs, () => {
    for (const t of list) t.men.forEach((m, i) => {
      const B = t.Q.men[i].b;
      if (D.AirBerth.room(m.x, m.z) < 0) o.inside += DT;
      if (B && B.soft > 0) o.soft += DT;
      if (B && B.wy && B.wy.on) o.routed++;
      o.trail.push(m.x.toFixed(6) + ',' + m.z.toFixed(6));
    });
  });
  for (const t of list) { o.step = Math.max(o.step, t.step); o.far = Math.max(o.far, t.far); }
  return o;
}
function crowd() {
  const list = [];
  for (let i = 0; i < 6; i++) { const t = squad(296 - (i % 2) * 3, 296 + Math.floor(i / 2) * 4, { spots: THREE }); t.vx = 5; list.push(t); }
  return list;
}
const need = () => assert.ok(D.AirWay, 'D.AirWay exists');

describe('soldiers going round halted tanks and wrecks seen from the ornithopter', () => {
  beforeEach(() => { reset(); if (D.AirWay) { D.AirWay.off = false; D.AirWay.quiet = false; } });
  afterEach(() => { reset(); if (D.AirWay) { D.AirWay.off = false; D.AirWay.quiet = false; } });

  it('loads after airapart.js, draws nothing and leaves Math.random alone', () => {
    need();
    assert.match(read('index.html'), /<script src="js\/fp\/airapart\.js"><\/script>\s*<script src="js\/fp\/airway\.js"><\/script>/);
    assert.doesNotMatch(read('js/fp/airway.js'), /Math\.random|D\.rng|Mesh\(|THREE/);
    assert.equal(D.AirWay.off, false);
  });

  for (const wreck of [false, true]) it('runs round a crowd of ' + (wreck ? 'wrecks' : 'halted tanks'), () => {
    let now = 0;
    for (let k = 0; k < 4; k++) {
      reset(); hulls = jam(wreck, k);
      const list = crowd(), o = march(list, 12);
      now += o.inside;
      assert.ok(o.step < 0.6, 'largest step ' + o.step);
      assert.ok(o.far < 13, 'furthest ' + o.far);
      for (const t of list) for (const m of t.men) assert.ok(Math.hypot(m.ox, m.oz) < 6, 'caught up');
    }
    assert.ok(now < 30, 'seconds inside hulls, 45 before: ' + now);
  });

  it('goes round a tank across the way to a halted place', () => {
    need();
    hulls = [tank(310, 300, Math.PI / 2), tank(310, 308.5, Math.PI / 2), tank(313, 292, Math.PI / 2)];
    const t = squad(306, 300);
    run([t], 0.3);
    const B = t.Q.men[0].b;
    B.home = false; B.held = true; B.tx = 314; B.tz = 300; B.wait = 5; B.rest = false; B.calm = -5;
    t.Q.x = 312; B.ox = B.x - 312; B.tx = 314;
    const o = march([t], 4);
    assert.equal(o.inside, 0);
    assert.ok(D.AirBerth.room(t.men[0].x, t.men[0].z) > 0.3);
    assert.ok(o.step < 0.6);
  });

  it('slides along a hull rather than stride into it', () => {
    need();
    hulls = [tank(310, 300)];
    D.AirBerth.set(hulls, remains);
    const near = D.AirBerth.kit.about(310, 300, 10, []).slice(), H = near[0];
    const B = { x: 310.2, z: 300 + H.w - 0.1, vx: 3, vz: -6, soft: 0 };
    D.AirWay.slide(B, near, 310, 300 + H.w + 0.2);
    assert.ok(D.AirBerth.room(B.x, B.z) > 0.15);
    assert.ok(Math.abs(B.x - 310.2) < 1e-6, 'keeps the stride along the hull');
    assert.ok(B.vz >= -1e-6);
    const C = { x: 310.2, z: 300 + H.w - 0.1, vx: 3, vz: -6, soft: 0.5 };
    D.AirWay.slide(C, near, 310, 300 + H.w + 0.2);
    assert.equal(C.z, 300 + H.w - 0.1, 'a man let through is left alone');
  });

  it('lets a man through only when there is no way round', () => {
    need();
    hulls = jam();
    const t = squad(300, 300); t.vx = 5;
    let B = null;
    for (let i = 0; i < 90 && !B; i++) { run([t], DT); const b = t.Q.men[0].b; if (b && D.AirWay.on(b)) B = b; }
    assert.ok(B);
    assert.equal(D.AirWay.hold(B, 9.8), true);
    assert.equal(D.AirWay.hold(B, 14), false);
    assert.equal(D.AirWay.on(B), false);
    assert.equal(D.AirWay.hold(B, 10), false);
  });

  it('keeps his way round while an oncoming hull is still far off', () => {
    need();
    hulls = jam();
    const t = squad(300, 300); t.vx = 5;
    let B = null;
    for (let i = 0; i < 90 && !B; i++) { run([t], DT); const b = t.Q.men[0].b; if (b && D.AirWay.on(b)) B = b; }
    assert.ok(B);
    hulls.push(Object.assign(tank(B.x + 10, B.z, Math.PI), { sp: 5 }));
    D.AirBerth.set(hulls, remains);
    const K = D.AirBerth.kit, near = K.about(B.x, B.z, 14, []).slice(), H = near.find((h) => h.sp === 5);
    assert.ok(K.gap(H, B.x, B.z, true) < 0.5);
    B.vx = 0; B.vz = 0;
    D.AirWay.steer(B, near, t.Q.x, t.Q.z, 5, 0, 5, true, t.Q.x, t.Q.z, K.room(near, B.x, B.z, false, 1), DT, null, t.Q, t.S.men[0]);
    assert.equal(B.wy.flee, false);
    H.x = B.x + H.bx + 1;
    D.AirWay.steer(B, near, t.Q.x, t.Q.z, 5, 0, 5, true, t.Q.x, t.Q.z, 0.5, DT, null, t.Q, t.S.men[0]);
    assert.equal(B.wy.flee, true, 'gives way to a hull close by');
  });

  it('keeps men apart beside a hull without pushing them into it', () => {
    need();
    hulls = [tank(310, 300)];
    const a = squad(310, 303), b = squad(310.3, 303.1);
    run([a, b], 0.2);
    const near = D.AirBerth.kit.about(310, 300, 10, []).slice(), H = near[0], B = a.Q.men[0].b, C = b.Q.men[0].b;
    B.x = 310; B.z = 300 + H.w + 0.45; C.ap.px = 310; C.ap.pz = 300 + H.w + 0.8;
    for (let i = 0; i < 4; i++) {
      const x = B.x, z = B.z;
      D.AirWay.part(B, near, DT, a.S.men[0], true, null, a.Q);
      assert.ok(Math.hypot(B.x - x, B.z - z) < 0.1);
    }
    assert.ok(Math.hypot(B.x - C.ap.px, B.z - C.ap.pz) > 0.36);
    assert.ok(D.AirBerth.room(B.x, B.z) > 0.4);
  });

  it('switched off, behaves as if it were not there', () => {
    need();
    D.AirWay.off = true; hulls = jam();
    const off = march(crowd(), 5);
    reset(); D.AirWay.off = false; hulls = jam();
    const keep = D.AirWay; D.AirWay = null;
    let gone;
    try { gone = march(crowd(), 5); } finally { D.AirWay = keep; }
    assert.deepEqual(off.trail, gone.trail);
    assert.equal(off.routed, 0);
  });

  it('clears its state on landing', () => {
    need();
    hulls = jam();
    const list = crowd();
    march(list, 3);
    assert.ok(D.AirWay.stats().held2 > 0);
    D.AirMen.leave();
    const s = D.AirWay.stats();
    assert.equal(s.held2 + s.refs, 0);
    assert.equal(D.AirWay.live(), false);
    for (const t of list) for (const P of t.Q.men) assert.ok(!P.b || !P.b.wy);
  });

  it('falls back to the old rule after a fault', () => {
    need();
    D.AirWay.off = true; hulls = jam();
    const off = march(crowd(), 5);
    reset(); D.AirWay.off = false; D.AirWay.quiet = true; hulls = jam();
    const kit = D.AirBerth.kit, enters = kit.enters, faults = D.AirWay.stats().faults;
    kit.enters = () => { throw new Error('fault'); };
    let now;
    try { now = march(crowd(), 5); } finally { kit.enters = enters; }
    assert.equal(D.AirWay.stats().faults, faults + 1);
    assert.equal(D.AirWay.stats().broken, true);
    assert.equal(D.AirWay.stats().held2, 0);
    assert.ok(now.step < 0.6);
    assert.ok(Math.abs(now.inside - off.inside) < 1);
    D.AirBerth.leave();
    assert.equal(D.AirWay.stats().broken, false);
  });

  it('repeats itself', () => {
    need();
    hulls = jam();
    const a = march(crowd(), 4);
    reset(); hulls = jam();
    const b = march(crowd(), 4);
    assert.deepEqual(a.trail, b.trail);
  });
});
