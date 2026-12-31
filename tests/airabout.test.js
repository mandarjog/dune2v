'use strict';
// Soldiers turn naturally and face the way they run, seen from the ornithopter.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
for (const f of ['detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'airtrigger', 'airabout']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const L = D.AirFight.logic;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
let nextId = 1, game, berth;

function squad(yaw = 0) {
  const id = nextId++;
  const spots = [[-1.15, 0.4], [0.08, -0.85], [1.15, 0.6]];
  const Q = { x: 300, z: 300, vx: 0, vz: 0, run: false, aim: 0, head: yaw, want: yaw, men: spots.map(([ox, oz], i) => ({ id: id * 3 + i, ox, oz, dx: 0, dz: 0, step: 0, yaw })) };
  const C = { s: 1.35, dead: -1, q: Q, men: spots.map(() => ({ yaw: 0, k: 1 })) };
  const u = { id, type: 'infantry', owner: 'player', hp: 40, x: 30, y: 30, weapon: { cooldownLeft: 3 } };
  const S = C.fight = L.enlist(C, Q, id);
  S.Q = Q; S.F = null;
  game.units.push(u);
  const T = { S, Q, C, u, M: S.men[1], P: Q.men[1] };
  T.frame = () => {
    Q.x += Q.vx * DT; Q.z += Q.vz * DT;
    D.AirFight.begin(null, null, null, () => 0);
    L.think(S, Q, u, DT, Q.run, false, false, false, 1);
  };
  D.AirFight.begin(null, null, null, () => 0);
  L.think(S, Q, u, 0, false, false, true, false, 1);
  for (const M of S.men) { M.lie = M.keepLie = false; M.u = 0; M.turn = M.turnTo = 0; M.habitIn = 99; M.habit = 0; M.rester = false; M.rest = null; M.wait = 0; }
  for (let i = 0; i < 10; i++) T.frame();
  T.face = (a) => { for (const P of Q.men) P.yaw = a; };
  T.track = (n, each) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      if (each) each(i);
      const was = T.M.yaw;
      T.frame();
      out.push({ yaw: T.M.yaw, d: wrap(T.M.yaw - was), c: T.M.c });
    }
    return out;
  };
  return T;
}
const widest = (t) => Math.max(...t.slice(5).map((_, i) => Math.abs(t.slice(i, i + 6).reduce((a, s) => a + s.d, 0))));
const reversals = (t) => { let dir = 0, n = 0, at = -99; t.forEach((s, i) => { if (Math.abs(s.d) < 0.04) return; const sg = Math.sign(s.d); if (dir && sg !== dir && i - at < 9) n++; dir = sg; at = i; }); return n; };
const dodge = (T, way, left = 4) => {
  const P = T.P, x = T.Q.x + P.ox, z = T.Q.z + P.oz;
  P.b = { on: true, go: true, x, z, ox: 0, oz: 0, tx: x - Math.sin(way) * left, tz: z - Math.cos(way) * left, vx: 0, vz: 0, wx: -Math.sin(way) * 4, wz: -Math.cos(way) * 4, sp: 0, face: way, hurry: false, home: false };
  return P.b;
};

describe('soldiers turning seen from the ornithopter', () => {
  beforeEach(() => {
    L.reseed(7);
    game = { units: [], fx: [], projectiles: [], speedMult: 1 };
    L.listen(game, 0);
    berth = D.AirBerth;
    if (D.AirAbout) { D.AirAbout.off = false; D.AirAbout.reset(); }
  });
  afterEach(() => {
    D.AirBerth = berth;
    D.AirFight.leave();
    if (D.AirAbout) D.AirAbout.off = false;
  });

  it('loads after airtrigger.js, keeps the script order and is prepared ahead', () => {
    assert.ok(D.AirAbout, 'D.AirAbout exists');
    assert.match(read('index.html'), /<script src="js\/fp\/airfight\.js"><\/script>\s*<script src="js\/fp\/airshock\.js"><\/script>\s*<script src="js\/fp\/airtrigger\.js"><\/script>\s*<script src="js\/fp\/airabout\.js"><\/script>/);
    assert.match(read('js/fp/airahead.js'), /D\.AirAbout\.prepare/);
    assert.doesNotMatch(read('js/fp/airabout.js'), /Math\.random|D\.rng|Mesh\(/);
    assert.equal(D.AirAbout.off, false);
  });

  it('eases into and out of a halted turn', () => {
    const T = squad(0);
    T.face(2.6);
    const t = T.track(40);
    const d = t.map((s) => Math.abs(s.d)), top = Math.max(...d), first = d.find((v) => v > 1e-3);
    assert.ok(first < top * 0.6, 'gathers speed: ' + first + ' of ' + top);
    assert.ok(widest(t) < 1.31, 'no abrupt turn: ' + widest(t));
    const last = d.slice().reverse().find((v) => v > 1e-3);
    assert.ok(last < top * 0.5, 'eases out: ' + last + ' of ' + top);
    assert.ok(Math.abs(wrap(T.M.yaw - 2.6)) < 0.15);
  });

  it('steps round when halted', () => {
    const T = squad(0);
    T.face(1.5);
    const t = T.track(40);
    assert.ok(t.some((s) => s.c.step === 1), 'steps to the left');
    assert.ok(!T.M.c.step, 'stands still again');
    const u = T.track(40, (i) => { if (!i) T.face(0); });
    assert.ok(u.some((s) => s.c.step === -1), 'steps to the right');
    const clips = L.nominal();
    for (const s of ['stand', 'crouch', 'kneel', 'heel']) {
      const c = clips[s + ':step+'];
      assert.ok(c && c.once && c.step, s);
      assert.deepEqual(c.tip, clips[s].tip, 'the rifle stays up');
    }
  });

  it('lets a brief change of direction pass', () => {
    const T = squad(0);
    const t = T.track(20, (i) => T.face(i < 3 ? 1.5 : 0));
    assert.ok(Math.max(...t.map((s) => Math.abs(s.yaw))) < 0.1);
  });

  it('does not swing back and forth', () => {
    const T = squad(0);
    const t = T.track(60, (i) => T.face(i % 6 < 3 ? 0.4 : -0.4));
    assert.ok(reversals(t) <= 4, 'reversals: ' + reversals(t));
  });

  it('faces the way he runs when his squad has not yet turned', () => {
    const T = squad(0);
    T.Q.run = true; T.Q.vx = 0; T.Q.vz = -5;
    T.track(10);
    T.Q.vx = -5; T.Q.vz = 0;
    T.track(15);
    assert.ok(Math.abs(wrap(T.M.yaw - Math.PI / 2)) < 0.25, 'facing ' + T.M.yaw);
  });

  it('faces the way he runs round a stone', () => {
    const T = squad(0);
    T.Q.run = true; T.Q.vx = 0; T.Q.vz = -5;
    T.P.w = { turn: 1.2, ox: 0, oz: 0 };
    T.track(20);
    assert.ok(Math.abs(wrap(T.M.yaw + T.P.w.turn)) < 0.25);
  });

  it('eases round before dodging a hull', () => {
    const T = squad(0);
    dodge(T, 2.5);
    const t = T.track(15);
    assert.ok(widest(t) < 1.31, 'no abrupt turn: ' + widest(t));
    assert.ok(Math.abs(wrap(T.M.yaw - 2.5)) < 0.3);
  });

  it('keeps escaping an oncoming hull quick', () => {
    const T = squad(0);
    const B = dodge(T, 2.5);
    B.hurry = true;
    const H = { x: B.x - 5, z: B.z, c: 1, s: 0, l: 3, w: 2, sp: 8, wreck: false };
    D.AirBerth = Object.assign({}, berth, { live: () => true, kit: { about: (x, z, r, out) => { out.length = 0; out.push(H); return out; } } });
    T.track(8);
    assert.ok(Math.abs(wrap(T.M.yaw - 2.5)) < 0.3, 'turned in a quarter of a second');
    assert.ok(D.AirAbout, 'D.AirAbout exists');
    const was = Math.max(0.25, Math.min(1, 0.2 + Math.cos(wrap(2.5 - D.AirAbout.paced(T.M)))));
    assert.ok(D.AirAbout.pace(T.M, 2.5, 1, true, 5, DT) >= was - 1e-9);
  });

  it('bakes its steps without stepping the tank view soldiers', () => {
    assert.ok(D.AirAbout, 'D.AirAbout exists');
    assert.equal(typeof D.AirAbout.note, 'function');
    const src = read('js/fp/airabout.js');
    assert.doesNotMatch(src, /K\.actor|I\.update|A\.step\(/);
    assert.match(read('js/fp/airfight.js'), /D\.AirAbout\.note\(/);
  });

  it('holds a stepping pose instead of flipping back to it', () => {
    const T = squad(0);
    const t = T.track(90, (i) => T.face(i % 12 < 6 ? 1.2 : 0));
    assert.ok(t.some((s) => s.c.step));
    let flips = 0, was = null, prev = null, n = 0;
    for (const s of t) {
      if (s.c !== was) { if (s.c === prev && n < 12 && (was.step || s.c.step)) flips++; prev = was; was = s.c; n = 0; }
      n++;
    }
    assert.equal(flips, 0);
  });

  it('can be switched off and is idle after landing', () => {
    assert.ok(D.AirAbout, 'D.AirAbout exists');
    const T = squad(0);
    D.AirAbout.off = true;
    T.face(2);
    const t = T.track(3);
    assert.ok(Math.abs(t[0].d - 14 * DT) < 1e-6);
    assert.ok(!t.some((s) => s.c.step));
    D.AirAbout.off = false;
    D.AirFight.leave();
    assert.equal(D.AirAbout.live(), false);
    assert.equal(D.AirAbout.paced(T.M), T.M.yaw);
  });
});
