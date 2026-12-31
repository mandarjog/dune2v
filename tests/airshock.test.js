'use strict';
// Soldiers seen from the ornithopter answer exploding tanks and heavy shells.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
for (const f of ['detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'cmdunits', 'airrounds']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const L = D.AirFight.logic;
let nextId = 1, clock = 0, game, hulls;

const tank = (x, z, o = {}) => Object.assign({ x, z, h: 0, sp: 0, type: 'combatTank', wreck: false }, o);
function gap(H, x, z) {
  const s = D.Crash.size(H.type), c = Math.cos(H.h), n = Math.sin(H.h), dx = x - H.x, dz = z - H.z;
  const a = Math.abs(dx * c + dz * n) - s[0] * 1.1, b = Math.abs(dz * c - dx * n) - s[1] * 1.1;
  return a > 0 && b > 0 ? Math.hypot(a, b) : Math.max(a, b);
}
function blast(kind, x, z) {
  const f = { type: 'explode', x: x / 10, y: z / 10 };
  if (kind === 'tank') f.kill = 'vehicle'; else { f.impact = true; f.wk = 'shell'; f.heavy = kind === 'heavy'; }
  game.fx.push(f);
}
function squad(x, z, o = {}) {
  const id = nextId++, spots = [[-1.15, 0.4], [0.08, -0.85], [1.15, 0.6]];
  const Q = { x, z, vx: 0, vz: 0, run: false, aim: 1, men: spots.map(([ox, oz], i) => ({ id: id * 3 + i, ox, oz, dx: 0, dz: 0, step: 0, yaw: -Math.PI / 2 })) };
  const C = { s: 1.35, dead: -1, q: Q, men: spots.map(() => ({ yaw: 0 })) };
  const u = { id, type: 'infantry', owner: 'player', hp: 40, x: x / 10, y: z / 10, weapon: { cooldownLeft: 2 } };
  const S = C.fight = L.enlist(C, Q, id);
  S.Q = Q; S.F = o.rocks || null;
  game.units.push(u);
  D.AirBerth.set(hulls);
  D.AirBerth.squad(C, Q, DT, S.F);
  L.think(S, Q, u, 0, false, true, true, false, 1);
  if (!o.prone) S.men.forEach((M, i) => { M.lie = M.keepLie = false; M.u = 0; M.want = null; M.stance = ['stand', 'crouch', 'stand'][i]; M.stay = 30; });
  const T = { S, Q, C, u, vx: o.vx || 0, step: 0, yaw: 0, kinds: [null, null, null], men: [], v: { obj: { crowd: C, position: { x, y: 0, z } }, u } };
  T.at = (i) => { const P = Q.men[i], M = S.men[i]; return { x: Q.x + P.ox + P.dx + M.ex, z: Q.z + P.oz + P.dz + M.ez, yaw: M.yaw }; };
  T.frame = () => {
    Q.x += T.vx * DT; Q.vx = T.vx; Q.run = T.vx > 0; u.x = Q.x / 10; T.v.obj.position.x = Q.x;
    D.AirBerth.squad(C, Q, DT, S.F);
    L.think(S, Q, u, DT, Q.run, !Q.run, false, false, 1);
    S.men.forEach((M, i) => {
      const m = T.at(i), w = T.men[i];
      if (w) { T.step = Math.max(T.step, Math.hypot(m.x - w.x, m.z - w.z)); T.yaw = Math.max(T.yaw, Math.abs(Math.atan2(Math.sin(m.yaw - w.yaw), Math.cos(m.yaw - w.yaw)))); }
      T.men[i] = m;
      if (M.sh && M.sh.on && M.sh.t >= 0 && !T.kinds[i]) T.kinds[i] = M.sh.kind;
    });
  };
  return T;
}
function run(list, secs, each) {
  for (let t = 0; t < secs - 1e-9; t += DT) {
    for (const H of hulls) { H.x += Math.cos(H.h) * H.sp * DT; H.z += Math.sin(H.h) * H.sp * DT; }
    D.AirBerth.set(hulls);
    D.AirShock.begin();
    L.listen(game, clock);
    for (const T of list) T.frame();
    D.AirShock.end(DT);
    clock += DT;
    game.fx.length = 0;
    if (each) each(t);
  }
}
const shift = (T, i) => Math.hypot(T.Q.men[i].dx, T.Q.men[i].dz);
const reacting = (M) => !!(M.sh && M.sh.on);
const RANK = { knock: 3, dive: 2, stagger: 1.5, shield: 1 };

describe('blast reactions of soldiers seen from the ornithopter', () => {
  beforeEach(() => {
    assert.ok(D.AirShock, 'D.AirShock exists');
    D.AirBerth.leave(); L.reseed(7); D.AirShock.force = null; D.AirShock.off = false;
    game = { units: [], fx: [], projectiles: [] }; hulls = [];
    L.listen(game, clock);
  });
  afterEach(() => { if (D.AirShock) { D.AirShock.force = null; D.AirShock.leave(); } D.AirBerth.leave(); });

  it('loads right after airfight.js and is prepared ahead', () => {
    const html = read('index.html');
    assert.match(html, /<script src="js\/fp\/airfight\.js"><\/script>\s*<script src="js\/fp\/airshock\.js"><\/script>/);
    assert.match(html, /<script src="js\/fp\/airmen\.js"><\/script>\s*<script src="js\/fp\/airberth\.js"><\/script>/);
    assert.match(read('js/fp/airahead.js'), /D\.AirShock\.prepare\(/);
    const was = D.AirFight.prepare; let asked = 0;
    D.AirFight.prepare = () => { asked++; return true; };
    try { assert.equal(D.AirShock.prepare({}, 'player', 1), true); } finally { D.AirFight.prepare = was; }
    assert.equal(asked, 1);
  });

  it('keeps the stances and falls there were and adds its own after them', () => {
    const all = Object.keys(L.nominal()), keep = D.AirShock;
    let old;
    D.AirShock = null;
    try { old = Object.keys(L.nominal()); } finally { D.AirShock = keep; }
    assert.deepEqual(all.slice(0, old.length), old);
    const T = L.nominal();
    for (const [n, kind] of D.AirShock.POSES) {
      const c = T[n];
      assert.equal(c.sh, kind);
      let last = L.flatOf(c, 0);
      for (let t = 0; t <= c.dur; t += 0.02) { const f = L.flatOf(c, t); assert.ok(Math.abs(f - last) < 0.15); last = f; }
      if (kind === 'knock' || kind === 'dive') { assert.ok(L.flatOf(c, c.fall + 0.2) > 0.99); assert.ok(L.flatOf(c, c.dur) < 0.01); }
    }
  });

  it('answers more weakly with distance, and mates answer differently', () => {
    const score = (d) => {
      let s = 0, differ = 0;
      for (let i = 0; i < 8; i++) {
        const T = squad(300, 300);
        run([T], 0.5);
        blast('heavy', 300 + d, 300);
        run([T], 0.8);
        for (const k of T.kinds) s += RANK[k] || 0;
        if (new Set(T.kinds).size > 1) differ++;
        run([T], 4);
      }
      return [s / 24, differ];
    };
    const [near, differ] = score(3), [mid] = score(6.5), [far] = score(11);
    assert.ok(near > mid && mid > far, [near, mid, far].join(' '));
    assert.ok(near > 1.6 && far > 0.6, [near, mid, far].join(' '));
    assert.ok(differ >= 6, 'mates differ ' + differ);
  });

  it('knocks a man away, gets him up and brings him back to the fight', () => {
    const T = squad(300, 300);
    run([T], 0.5);
    const x0 = T.men[0].x;
    D.AirShock.force = 'knock';
    blast('heavy', 303, 300);
    let flat = 0, away = 0, f0 = L.flatOf(T.S.men[0].c, T.S.men[0].t);
    run([T], 1, () => {
      const M = T.S.men[0], f = L.flatOf(M.c, M.t);
      assert.ok(Math.abs(f - f0) < 0.2, 'no popping');
      f0 = f; flat = Math.max(flat, f); away = Math.max(away, x0 - T.men[0].x);
      const s = D.AirBerth.shiftOf(T.v);
      if (shift(T, 0) > 0.1) {
        assert.ok(s && Math.hypot(T.Q.x + s.x - T.men[0].x, T.Q.z + s.z - T.men[0].z) < 1e-6, 'shots follow him');
        const joints = D.AirFight.joints;
        D.AirFight.joints = () => null;
        const ch = D.FPAirRounds.chestOf(T.v, T.S, 0, null);
        D.AirFight.joints = joints;
        assert.ok(Math.hypot(ch.x - T.men[0].x, ch.z - T.men[0].z) < 1.2);
      }
    });
    assert.ok(flat > 0.95 && away > 1.2, `flat ${flat} away ${away}`);
    assert.ok(T.S.men[0].sh.back, 'thrown onto his back');
    run([T], 4);
    T.S.men.forEach((M, i) => {
      assert.ok(!reacting(M) && !M.c.sh, 'up again');
      assert.ok(shift(T, i) < 1.6, 'back ' + shift(T, i));
      assert.ok(M.u > 0.5 || D.AirFight.STANCES.includes(M.c.name.split(':')[0]), M.c.name);
    });
    assert.ok(T.step < 0.4, 'largest step ' + T.step);
    assert.ok(T.yaw < 0.5, 'largest turn ' + T.yaw);
  });

  it('does not throw men into hulls or stones', () => {
    const rocks = D.FPDetour.field('air', [{ x: 296, z: 300, a: 1.5 }]), R = rocks.near(300, 300, 12, []);
    hulls = [tank(298, 295), tank(298, 305.5, { wreck: true })];
    const T = squad(300, 300, { rocks });
    run([T], 0.5);
    D.AirShock.force = 'knock';
    let down = 0;
    for (let b = 0; b < 6; b++) {
      const a = b * 1.05;
      for (const M of T.S.men) if (M.sh) { M.sh.cool = M.sh.downCool = M.sh.worn = 0; }
      blast('heavy', 300 + Math.cos(a) * 3, 300 + Math.sin(a) * 3);
      run([T], 3.5, () => T.S.men.forEach((M, i) => {
        if (!D.AirShock.held(M)) return;
        down++;
        const m = T.men[i], R2 = M.sh;
        for (const s of [-0.8, 0, 0.8]) {
          const x = m.x + R2.ux * s, z = m.z + R2.uz * s;
          for (const H of hulls) assert.ok(gap(H, x, z) > -0.05, 'in a hull');
          assert.ok(D.FPDetour.room(R, x, z, 1) > -0.05, 'in a stone');
        }
      }));
    }
    assert.ok(down > 30);
  });

  it('gets a thrown man out of the way of a tank bearing down', () => {
    const T = squad(300, 300);
    run([T], 0.5);
    D.AirShock.force = 'knock';
    blast('heavy', 303, 300);
    run([T], 0.6);
    hulls.push(tank(282, 300, { sp: 7 }));
    let worst = 9;
    run([T], 4, () => T.men.forEach((m) => { worst = Math.min(worst, gap(hulls[0], m.x, m.z)); }));
    assert.ok(worst > -0.1, 'inside ' + worst);
  });

  it('runs clear of a fresh wreck and comes back later', () => {
    hulls = [tank(300, 300)];
    const T = squad(300, 304);
    run([T], 1);
    hulls[0].wreck = true;
    blast('tank', 300, 300);
    run([T], 5);
    for (const m of T.men) assert.ok(gap(hulls[0], m.x, m.z) > 3, 'gap ' + gap(hulls[0], m.x, m.z));
    run([T], 8);
    T.S.men.forEach((M, i) => { assert.ok(!reacting(M) && !M.sh.fire); assert.ok(shift(T, i) < 2.5, 'back ' + shift(T, i)); });
  });

  it('lets runners react and catch up with their squad', () => {
    const T = squad(300, 300, { vx: 6 });
    run([T], 0.5);
    blast('heavy', T.Q.x + 2, 297);
    run([T], 0.8);
    assert.ok(T.kinds.every(Boolean), T.kinds.join());
    run([T], 5);
    T.S.men.forEach((M, i) => { assert.ok(!reacting(M)); assert.ok(shift(T, i) < 0.5, 'behind ' + shift(T, i)); });
    assert.ok(T.step < 0.4, 'largest step ' + T.step);
  });

  it('keeps a thrown runner within reach of a fast squad', () => {
    const T = squad(300, 300, { vx: 7 });
    run([T], 0.5);
    let worst = 0, downs = 0;
    for (let b = 0; b < 5; b++) {
      for (const M of T.S.men) if (M.sh) { M.sh.cool = M.sh.downCool = M.sh.worn = 0; }
      blast('heavy', T.Q.x + 3, 300 + (b % 2 ? 2 : -2));
      run([T], 2.2, () => T.S.men.forEach((M, i) => {
        if (!D.AirShock.held(M)) return;
        downs++; worst = Math.max(worst, shift(T, i));
      }));
    }
    assert.ok(downs > 20 && worst < 11, 'left behind ' + worst);
    run([T], 5);
    T.S.men.forEach((M, i) => assert.ok(shift(T, i) < 0.5, 'behind ' + shift(T, i)));
    assert.ok(T.step < 0.4, 'largest step ' + T.step);
  });

  it('leaves the tank view its own blasts while recording poses', () => {
    require('../js/fp/shock.js');
    const was = D.FPShock.swap({ seed: 99 });
    const mine = D.FPShock.swap(was);
    assert.equal(mine.seed, 99);
    const now = D.FPShock.swap(was);
    assert.equal(now.seed, was.seed);
    assert.equal(now.ear.log, was.ear.log);
  });

  it('does not pin men under a barrage', () => {
    const list = [squad(300, 300), squad(305, 304), squad(296, 304)];
    run(list, 0.5);
    let n = 0, busy = 0, all = 0, longest = 0, down = 0;
    const bout = new Map();
    run(list, 40, () => {
      if (n++ % 8 === 0) blast(n % 3 ? 'heavy' : 'shell', 300 + Math.sin(n) * 6, 302 + Math.cos(n * 1.7) * 6);
      for (const T of list) T.S.men.forEach((M, i) => {
        const b = reacting(M) ? (bout.get(M) || 0) + DT : 0;
        bout.set(M, b); longest = Math.max(longest, b);
        all++; if (b) busy++; if (M.sh && M.sh.down) down++;
        assert.ok(shift(T, i) < 7);
      });
    });
    assert.ok(busy > 0 && busy / all < 0.4, 'busy ' + busy / all);
    assert.ok(down / all < 0.25, 'down ' + down / all);
    assert.ok(longest < 3.5, 'bout ' + longest);
    run(list, 6);
    for (const T of list) T.S.men.forEach((M, i) => { assert.ok(!reacting(M)); assert.ok(shift(T, i) < 1.7); });
  });

  it('caps how many react at once in a large battle', () => {
    const list = [];
    for (let i = 0; i < 60; i++) list.push(squad(300 + (i % 10) * 4, 300 + Math.floor(i / 10) * 4));
    run(list, 0.2);
    for (let i = 0; i < 5; i++) blast('heavy', 300 + i * 8, 310);
    let most = 0;
    run(list, 1, () => { most = Math.max(most, D.AirShock.count()); });
    assert.ok(most > 5 && most <= D.AirShock.MOST + 14, 'most ' + most);
  });

  it('has a mate fire while the lead is down, and keeps the falls', () => {
    const T = squad(300, 300);
    run([T], 0.5);
    assert.equal(D.AirShock.shooter(T.S), 0);
    blast('heavy', 303, 300);
    run([T], 0.7);
    const i = D.AirShock.shooter(T.S);
    assert.ok(i > 0 && !T.S.men[i].c.sh || T.S.men.every(reacting));
    const M = T.S.men.find((m) => reacting(m) && m.sh.down);
    assert.ok(M);
    const back = M.sh.back;
    L.fell(T.S, T.Q, { kind: 'blast', x: 303, z: 300, dx: 0, dz: 0 }, () => 5);
    assert.equal(M.fall.kind, 'slump');
    if (back) assert.equal(M.fall.c.name, 'sh:slumpB');
    assert.equal(D.AirShock.count(), 0);
  });

  it('leaves the old ducking in place when switched off', () => {
    const T = squad(300, 300);
    run([T], 0.5);
    D.AirShock.off = true;
    blast('heavy', 303, 300);
    run([T], 0.3);
    D.AirShock.off = false;
    assert.ok(T.kinds.every((k) => !k));
    assert.ok(T.S.men.some((M) => M.duck > 0 || M.lie));
  });
});
