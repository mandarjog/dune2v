'use strict';
// The squad's round leaves from a man who is ready to fire it, seen from the ornithopter.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['rounds', 'gunfire', 'airguns', 'airrounds', 'detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'airtrigger']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const L = D.AirFight.logic, A = D.FPAirRounds;
const eye = { x: 300, y: 20, z: 260 };
const EAST = -Math.PI / 2;
let THREE, nextId = 1, clock = 0, game, hulls, R, world, list, bore0, joints0;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function squad(x, z, owner = 'player', yaw = EAST, spots = [[-1.15, 0.4], [0.08, -0.85], [1.15, 0.6]]) {
  const id = nextId++;
  const Q = { x, z, vx: 0, vz: 0, run: false, aim: 1, head: yaw, want: yaw, men: spots.map(([ox, oz], i) => ({ id: id * 3 + i, ox, oz, dx: 0, dz: 0, step: 0, yaw })) };
  const C = { s: 1.35, dead: -1, q: Q, men: spots.map(() => ({ yaw: 0, k: 1 })) };
  const u = { id, type: 'infantry', owner, hp: 40, x: x / 10, y: z / 10, weapon: { cooldownLeft: 2 } };
  const S = C.fight = L.enlist(C, Q, id);
  S.Q = Q; S.F = null;
  game.units.push(u);
  const v = { obj: { crowd: C, position: { x, y: 0, z }, rotation: { y: 0 }, visible: true }, u, info: { infantry: true } };
  world.units.set(id, v);
  const T = { S, Q, C, u, v };
  T.pose = () => S.men.forEach((M, i) => {
    const P = Q.men[i];
    M.drawn = M.drawn || new Float32Array(16);
    M.drawn[12] = Q.x + P.ox + P.dx + M.ex + M.sx; M.drawn[14] = Q.z + P.oz + P.dz + M.ez + M.sz;
  });
  T.frame = () => {
    u.weapon.cooldownLeft = Math.max(0.01, u.weapon.cooldownLeft - DT * 0.1);
    L.think(S, Q, u, DT, Q.run, !Q.run, false, false, 1);
    if (D.AirTrigger) D.AirTrigger.drawn(S, v);
    T.pose();
  };
  D.AirBerth.set(hulls);
  L.think(S, Q, u, 0, false, true, true, false, 1);
  S.men.forEach((M, i) => { M.lie = M.keepLie = false; M.u = 0; M.want = null; M.stance = ['stand', 'crouch', 'stand'][i]; M.stay = 30; M.cool = 30; });
  T.pose();
  list.push(T);
  return T;
}
function run(secs, each) {
  for (let t = 0; t < secs - 1e-9; t += DT) {
    D.AirShock.begin();
    if (D.AirTrigger) D.AirTrigger.begin();
    L.listen(game, clock);
    for (const T of list) T.frame();
    D.AirShock.end(DT);
    if (D.AirTrigger) D.AirTrigger.end(DT);
    R.update(DT, eye);
    clock += DT;
    game.fx.length = 0;
    if (each) each(t);
  }
}
function fire(T, E) {
  const u = T.u;
  u.weapon.cooldownLeft = 3;
  run(DT);
  game.fx.push({ type: 'tracer', src: u.id, wk: 'bullet', x0: u.x, y0: u.y, x1: E.u.x, y1: E.u.y });
  const a = { x: T.Q.x, y: 1.5, z: T.Q.z }, b = { x: E.Q.x, y: 1.2, z: E.Q.z }, ends = [];
  const n = R.shots.length;
  for (let i = 0; i < 3; i++) { const end = Object.assign({}, b); R.round(end, a, b, 'bullet', 'soft', i, 0.1, true, eye); ends.push(end); }
  const B = R.last.B, tr = R.shots.length > n ? R.shots[R.shots.length - 1] : null;
  const who = B.trig != null ? B.trig : D.AirShock.shooter(T.S);
  R.muzzle(a, { x: 1, y: 0, z: 0 }, 'bullet', true, eye);
  return { B, tr, who, ends };
}
const tipOf = (v, i, o) => {
  const M = v.obj.crowd.fight.men[i], dx = -Math.sin(M.yaw), dz = -Math.cos(M.yaw);
  return Object.assign(o, { x: M.drawn[12] + dx, y: 1.3, z: M.drawn[14] + dz, dx, dy: 0, dz });
};

describe('who fires the squad round seen from the ornithopter', () => {
  beforeEach(() => {
    D.AirBerth.leave(); L.reseed(7); A.reseed(5);
    bore0 = D.AirFight.bore; joints0 = D.AirFight.joints;
    D.AirFight.bore = tipOf; D.AirFight.joints = () => null;
    game = { units: [], fx: [], projectiles: [], speedMult: 1 }; hulls = []; list = [];
    world = { units: new Map(), remains: [] };
    const U = (value) => ({ value });
    const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
    R = A.create(THREE, new THREE.Group(), shared, { budget: () => 1, groundAt: () => 0, dust: () => [0.75, 0.52, 0.32], guns: { source: () => null }, wind: { x: 0, y: 0, z: 0 }, world: () => world, game: () => game, alpha: () => 0, bed: () => 'sand', burst: () => true });
    if (D.AirTrigger) { D.AirTrigger.off = false; D.AirTrigger.leave(); D.AirTrigger.reseed(3); D.AirTrigger.seen = null; }
    L.listen(game, clock);
    D.AirBerth.set(hulls);
    run(DT);
  });
  afterEach(() => {
    D.AirFight.bore = bore0; D.AirFight.joints = joints0;
    if (D.AirTrigger) { D.AirTrigger.off = false; D.AirTrigger.leave(); D.AirTrigger.seen = null; }
    D.AirShock.leave(); D.AirBerth.leave();
  });
  const pair = () => { const T = squad(300, 300), E = squad(320, 300, 'enemy', Math.PI / 2); run(1); return [T, E]; };

  it('loads after airshock.js and keeps the script order', () => {
    const html = read('index.html');
    assert.ok(D.AirTrigger, 'D.AirTrigger exists');
    assert.match(html, /<script src="js\/fp\/airmen\.js"><\/script>\s*<script src="js\/fp\/airberth\.js"><\/script>/);
    assert.match(html, /<script src="js\/fp\/airfight\.js"><\/script>\s*<script src="js\/fp\/airshock\.js"><\/script>\s*<script src="js\/fp\/airtrigger\.js"><\/script>/);
    assert.equal(D.AirTrigger.off, false);
    assert.doesNotMatch(read('js/fp/airtrigger.js'), /Math\.random|D\.rng|Mesh\(/);
  });

  it('lets a mate fire while the first man is halfway to the ground', () => {
    const [T, E] = pair(), M = T.S.men[0];
    M.lie = M.keepLie = true; M.u = 0.5; M.stay = 20;
    const s = fire(T, E);
    assert.ok(s.who > 0, 'a mate fired: ' + s.who);
    const tip = tipOf(T.v, s.who, {});
    assert.ok(Math.hypot(s.tr.a.x - tip.x, s.tr.a.z - tip.z) < 1e-6, 'the tracer leaves his barrel');
    assert.equal(T.S.men[s.who].shotIn, 0);
    assert.ok(M.shotIn > 0, 'the first man kicks later');
  });

  it('lets a mate fire while the first man faces away or ducks', () => {
    const [T, E] = pair(), M = T.S.men[0];
    M.duck = 1; M.duckIn = 0;
    assert.ok(fire(T, E).who > 0);
    run(2);
    M.yaw = Math.PI / 2; T.Q.men[0].yaw = Math.PI / 2;
    assert.ok(fire(T, E).who > 0);
  });

  it('chooses a man with no friend in his line', () => {
    const T = squad(300, 300, 'player', EAST, [[-2, 0], [0, 3], [0, -3]]), E = squad(320, 300, 'enemy', Math.PI / 2);
    squad(304, 300, 'player', EAST, [[0, 0], [0, 0.3], [0, -0.3]]);
    run(1);
    const s = fire(T, E);
    assert.ok(s.who > 0, 'a mate with a clear line fired: ' + s.who);
  });

  it('chooses a man whose line clears a friendly tank', () => {
    const T = squad(300, 300, 'player', EAST, [[-2, 0], [0, 5], [0, -5]]), E = squad(325, 300, 'enemy', Math.PI / 2);
    run(1);
    hulls = [{ x: 308, z: 300, h: 0, sp: 0, type: 'combatTank', wreck: false, owner: 'player' }];
    D.AirBerth.set(hulls);
    assert.ok(fire(T, E).who > 0);
  });

  it('holds the round until a man is ready and follows the drawn target', () => {
    const [T, E] = pair();
    for (const M of T.S.men) { M.duck = 0.3; M.duckIn = 0; }
    let got = null;
    if (D.AirTrigger) D.AirTrigger.seen = (v, S, i, tx, tz, B, tr) => { got = { i, tr, err: Math.abs(wrap(S.men[i].yaw - Math.atan2(-(tx - S.men[i].drawn[12]), -(tz - S.men[i].drawn[14])))) }; };
    const f0 = R.stats.flashes, k0 = R.stats.kicks;
    const s = fire(T, E);
    assert.equal(s.who, -1);
    assert.equal(R.stats.flashes, f0);
    for (const e of s.ends) R.hit(e, 'soft', eye);
    assert.equal(R.stats.kicks, k0);
    E.Q.z += 1;
    run(1.2);
    assert.ok(got && got.i >= 0);
    assert.ok(got.err < 0.7);
    assert.ok(R.stats.flashes > f0);
    assert.ok(R.stats.kicks > k0);
    const c = A.chestOf(E.v, E.S, s.B.trigMan, eye);
    assert.ok(Math.hypot(c.x - s.B.man.x, c.z - s.B.man.z) < 0.3);
  });

  it('still draws every round of a living squad', () => {
    const [T, E] = pair();
    let n = 0;
    if (D.AirTrigger) D.AirTrigger.seen = (v, S, i) => { if (i >= 0) n++; };
    for (let k = 0; k < 4; k++) {
      for (const M of T.S.men) { M.duck = 3; M.duckIn = 0; }
      const s = fire(T, E);
      if (s.who >= 0) n++;
      run(1);
    }
    assert.ok(D.AirTrigger && D.AirTrigger.stats.held === 4);
    assert.equal(n, 4);
    assert.equal(D.AirTrigger.stats.dropped, 0);
  });

  it('eases halted men round to their target without moving them', () => {
    const [T, E] = pair();
    const at = T.S.men.map((M) => [M.drawn[12], M.drawn[14]]), yaws = T.Q.men.map((P) => P.yaw);
    fire(T, E);
    const F = squad(300, 320, 'enemy', 0);
    let most = 0;
    const was = T.S.men.map((M) => M.yaw);
    fire(T, F);
    run(1, () => T.S.men.forEach((M, i) => { most = Math.max(most, Math.abs(wrap(M.yaw - was[i]))); was[i] = M.yaw; }));
    T.S.men.forEach((M, i) => {
      assert.ok(Math.abs(wrap(M.yaw - Math.atan2(-(300 - M.drawn[12]), -(320 - M.drawn[14])))) < 0.6, 'faces the target');
      assert.ok(Math.hypot(M.drawn[12] - at[i][0], M.drawn[14] - at[i][1]) < 0.01);
      assert.equal(T.Q.men[i].yaw, yaws[i]);
    });
    assert.ok(most < 0.25, 'eased: ' + most);
  });

  it('keeps a mate ready while the first man is down', () => {
    const [T, E] = pair(), M = T.S.men[0];
    fire(T, E);
    run(1.5);
    M.duck = 2; M.duckIn = 0; T.u.weapon.cooldownLeft = 0.2;
    run(0.1);
    assert.ok(D.AirTrigger);
    const k = T.S.trig.spare;
    assert.ok(k > 0);
    assert.ok(D.AirTrigger.due(T.S, T.S.men[k], 0.2, 9) <= 0.2);
  });

  it('staggers squads that fire in the same frame', () => {
    const S = [0, 1, 2, 3].map((k) => squad(300, 290 + k * 8)), E = [0, 1, 2, 3].map((k) => squad(320, 290 + k * 8, 'enemy', Math.PI / 2));
    run(1);
    let now = 0;
    S.forEach((T, k) => {
      game.fx.push({ type: 'tracer', src: T.u.id, wk: 'bullet', x0: T.u.x, y0: T.u.y, x1: E[k].u.x, y1: E[k].u.y });
      const a = { x: T.Q.x, y: 1.5, z: T.Q.z }, b = { x: E[k].Q.x, y: 1.2, z: E[k].Q.z };
      R.round(Object.assign({}, b), a, b, 'bullet', 'soft', 0, 0.1, true, eye);
      if (!(R.last.B.trig < 0)) now++;
    });
    assert.equal(now, 2);
    run(0.5);
    assert.equal(D.AirTrigger.held(), 0);
  });

  it('leaves a mate hugging the ground after a blast', () => {
    const [T, E] = pair(), M = T.S.men[2];
    fire(T, E);
    run(1);
    M.lie = M.keepLie = true; M.u = 1; M.hug = 1.5; M.stay = 20;
    for (const O of T.S.men.slice(0, 2)) { O.duck = 0.3; O.duckIn = 0; }
    assert.equal(fire(T, E).who, -1);
    run(0.2);
    assert.ok(M.hug > 0);
  });

  it('holds a rocket at the ground and its burst until a man is ready', () => {
    const [T, E] = pair();
    for (const M of T.S.men) { M.duck = 0.3; M.duckIn = 0; }
    T.u.weapon.cooldownLeft = 3;
    run(DT);
    game.fx.push({ type: 'tracer', src: T.u.id, wk: 'rocket', x0: T.u.x, y0: T.u.y, x1: E.u.x, y1: E.u.y });
    const a = { x: T.Q.x, y: 1.5, z: T.Q.z }, b = { x: E.Q.x, y: 1.2, z: E.Q.z }, end = Object.assign({}, b);
    R.round(end, a, b, 'rocket', 'soft', 0, 0.1, true, eye);
    const B = R.last.B;
    assert.equal(B.trig, -1);
    let bursts = 0;
    assert.ok(R.defer(end, null, () => { bursts++; return true; }));
    run(0.1);
    assert.equal(bursts, 0);
    run(1);
    assert.ok(B.trig >= 0);
    assert.equal(bursts, 1);
  });

  it('is off when switched off and after leaving the flight', () => {
    assert.ok(D.AirTrigger);
    const [T, E] = pair(), M = T.S.men[0];
    D.AirTrigger.off = true;
    M.lie = M.keepLie = true; M.u = 0.5; M.stay = 20;
    const s = fire(T, E);
    assert.equal(s.B.trig, undefined);
    assert.equal(s.who, 0);
    assert.equal(D.AirTrigger.face(T.S, M, T.Q.men[0], 1.2, DT, false), 1.2);
    D.AirTrigger.off = false;
    D.AirTrigger.leave();
    assert.equal(D.AirTrigger.fired(T.S, T.u), false);
    assert.equal(D.AirTrigger.due(T.S, T.S.men[1], 0.2, 9), 9);
  });
});
