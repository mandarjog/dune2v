'use strict';
// Clear lines for squads seen from the ornithopter.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['rounds', 'gunfire', 'airguns', 'airrounds', 'detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'airshock', 'airtrigger', 'airclear']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const L = D.AirFight.logic, A = D.FPAirRounds;
const eye = { x: 300, y: 20, z: 260 };
const EAST = -Math.PI / 2;
let hits = [], THREE, nextId = 1, clock = 0, fr = 0, game, hulls, R, world, list, bore0, joints0;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

function squad(x, z, owner = 'player', yaw = EAST, spots = [[-1.15, 0.4], [0.08, -0.85], [1.15, 0.6]]) {
  const id = nextId++;
  const Q = { x, z, vx: 0, vz: 0, run: false, aim: 1, head: yaw, want: yaw, men: spots.map(([ox, oz], i) => ({ id: id * 3 + i, ox, oz, dx: 0, dz: 0, step: 0, yaw })) };
  const C = { s: 1.35, dead: -1, q: Q, men: spots.map(() => ({ yaw: 0, k: 1 })) };
  const u = { id, type: 'infantry', owner, hp: 40, x: x / 10, y: z / 10, weapon: { cooldownLeft: 2, range: 4 }, hpMax: 40 };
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
    D.AirBerth.set(hulls);
    D.AirShock.begin();
    if (D.AirTrigger) D.AirTrigger.begin();
    L.listen(game, clock);
    for (const T of list) T.frame();
    D.AirShock.end(DT);
    if (D.AirTrigger) D.AirTrigger.end(DT);
    R.update(DT, eye);
    clock += DT; fr++;
    game.fx.length = 0;
    if (each) each(t);
  }
}
const tipOf = (v, i, o) => {
  const M = v.obj.crowd.fight.men[i], dx = -Math.sin(M.yaw), dz = -Math.cos(M.yaw);
  return Object.assign(o, { x: M.drawn[12] + dx, y: 1.3, z: M.drawn[14] + dz, dx, dy: 0, dz });
};



function fire(T, E, o = {}) {
  const kind = o.kind || 'bullet', hit = o.hit || 'soft';
  T.u.weapon.cooldownLeft = 3;
  if (!o.now) run(DT);
  if (o.kill) game.fx.push({ type: 'explode', x: E.u.x, y: E.u.y, kill: 'infantry' });
  game.fx.push({ type: 'tracer', src: T.u.id, wk: kind, x0: T.u.x, y0: T.u.y, x1: E.u.x, y1: E.u.y }, { type: 'muzzle', src: T.u.id, wk: kind });
  const a = { x: T.Q.x, y: 1.5, z: T.Q.z }, b = { x: E.v.obj.position.x, y: 1.2, z: E.v.obj.position.z }, ends = [];
  const n = R.shots.length;
  for (let i = 0; i < 3; i++) { const end = Object.assign({}, b); R.round(end, a, b, kind, hit, i, 0.1, true, eye); ends.push(end); }
  const B = R.last.B, to = R.last.to, tr = R.shots.length > n ? R.shots[R.shots.length - 1] : null;
  R.muzzle(a, { x: 1, y: 0, z: 0 }, kind, true, eye);
  return { B, to, tr, ends, who: B.trig };
}
const wreck = (x, z, h = Math.PI / 2) => ({ x, z, h, sp: 0, type: 'combatTank', wreck: true, owner: 'enemy' });
const tank = (x, z, h = Math.PI / 2) => ({ x, z, h, sp: 0, type: 'combatTank', wreck: false, owner: 'player' });
function through(T, s, H) {
  const M = T.S.men[s.who], x = M.drawn[12], z = M.drawn[14], l = Math.hypot(s.to.x - x, s.to.z - z), ux = (s.to.x - x) / l, uz = (s.to.z - z) / l;
  const c = Math.cos(H.h), sn = Math.sin(H.h);
  for (let t = 0; t < l - 2; t += 0.1) {
    const dx = x + ux * t - H.x, dz = z + uz * t - H.z;
    if (Math.abs(dx * c + dz * sn) < 2.8 && Math.abs(dz * c - dx * sn) < 1.5) return true;
  }
  return false;
}
function enemyTank(x, z) {
  const id = nextId++, u = { id, type: 'combatTank', owner: 'enemy', hp: 100, x: x / 10, y: z / 10 };
  const v = { obj: { position: { x, y: 0, z }, rotation: { y: 0 }, scale: { x: 1 }, visible: true, userData: { len: 7, half: 2, height: 2.6 } }, u, info: { len: 7, half: 2, height: 2.6 }, drive: {}, hull: 0 };
  game.units.push(u); world.units.set(id, v);
  return { u, v };
}
const duck = (T) => { for (const M of T.S.men) { M.duck = 0.3; M.duckIn = 0; } };

describe('clear lines for squads seen from the ornithopter', () => {
  beforeEach(() => {
    D.AirBerth.leave(); L.reseed(7); A.reseed(5);
    bore0 = D.AirFight.bore; joints0 = D.AirFight.joints;
    D.AirFight.bore = tipOf; D.AirFight.joints = () => null;
    game = { units: [], fx: [], projectiles: [], speedMult: 1 }; hulls = []; list = [];
    world = { units: new Map(), remains: [] };
    const U = (value) => ({ value });
    const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
    R = A.create(THREE, new THREE.Group(), shared, { budget: () => 1, groundAt: () => 0, dust: () => [0.75, 0.52, 0.32], guns: { source: () => null, hit: (h) => hits.push(h) }, wind: { x: 0, y: 0, z: 0 }, world: () => world, game: () => game, alpha: () => 0, bed: () => 'sand', burst: () => true });
    D.AirTrigger.off = false; D.AirTrigger.leave(); D.AirTrigger.reseed(3); D.AirTrigger.seen = null;
    D.AirClear.off = false; D.AirClear.failed = false; D.AirClear.error = ''; D.AirClear.reseed();
    L.listen(game, clock);
    D.AirBerth.set(hulls);
    run(DT);
  });
  afterEach(() => {
    D.AirFight.bore = bore0; D.AirFight.joints = joints0;
    D.AirTrigger.off = false; D.AirTrigger.leave(); D.AirTrigger.seen = null;
    D.AirClear.off = false; D.AirClear.failed = false;
    D.AirShock.leave(); D.AirBerth.leave();
  });
  const setup = (H) => {
    const T = squad(300, 300), E = squad(325, 300, 'enemy', Math.PI / 2), F = squad(325, 311, 'enemy', Math.PI / 2);
    run(1);
    hulls = [H]; D.AirBerth.set(hulls);
    return [T, E, F];
  };

  it('loads after airway.js and keeps the script order', () => {
    const html = read('index.html'), tags = [...html.matchAll(/js\/fp\/(\w+)\.js/g)].map((m) => m[1]);
    assert.match(html, /<script src="js\/fp\/airfight\.js"><\/script>\s*<script src="js\/fp\/airshock\.js"><\/script>\s*<script src="js\/fp\/airtrigger\.js"><\/script>\s*<script src="js\/fp\/airabout\.js"><\/script>\s*<script src="js\/fp\/airapart\.js"><\/script>\s*<script src="js\/fp\/airway\.js"><\/script>\s*<script src="js\/fp\/airclear\.js"><\/script>/);
    assert.equal(tags.filter((t) => t !== 'airgunsmoke')[tags.filter((t) => t !== 'airgunsmoke').indexOf('airguns') + 1], 'airrounds');
    assert.doesNotMatch(read('js/fp/airclear.js'), /Math\.random|D\.rng|Mesh\(/);
  });

  for (const [name, make] of [['wreck', wreck], ['friendly tank', tank]]) {
    it('fires at another clear enemy past a ' + name + ' without moving or turning men', () => {
      const H = make(310, 300), [T, E, F] = setup(H);
      const at = T.S.men.map((M) => [M.drawn[12], M.drawn[14], M.yaw]);
      const s = fire(T, E, { now: true });
      assert.ok(s.who >= 0, 'leaves at once');
      assert.equal(through(T, s, H), false);
      assert.equal(s.B.trigW.tgt, F.v);
      assert.equal(T.S.trig.tgt, E.v, 'the squad keeps its own target');
      assert.ok(Math.abs(T.S.trig.tz - 300) < 3);
      assert.equal(D.AirTrigger.unable(T.S, s.who, s.to.x, s.to.z, true), '');
      const tip = tipOf(T.v, s.who, {});
      assert.ok(Math.hypot(s.tr.a.x - tip.x, s.tr.a.z - tip.z) < 1e-6);
      T.S.men.forEach((M, i) => assert.deepEqual([M.drawn[12], M.drawn[14], M.yaw], at[i]));
      const k0 = R.stats.kicks;
      for (const e of s.ends) R.hit(e, 'soft', eye);
      assert.ok(R.stats.kicks > k0);
    });
  }

  it('lets another man fire past a wreck', () => {
    const T = squad(300, 300, 'player', EAST, [[-2, 0], [0, 5], [0, -5]]), E = squad(325, 300, 'enemy', Math.PI / 2);
    run(1);
    const H = wreck(308, 300, 0); hulls = [H]; D.AirBerth.set(hulls);
    const s = fire(T, E, { now: true });
    assert.ok(s.who > 0);
    assert.equal(through(T, s, H), false);
    assert.equal(s.B.trigW.tgt, E.v);
  });

  it('moves the strike of a bullet from armor to a man', () => {
    const T = squad(300, 300), F = squad(325, 311, 'enemy', Math.PI / 2), E = enemyTank(325, 300);
    run(1);
    const H = wreck(310, 300); hulls = [H]; D.AirBerth.set(hulls);
    const s = fire(T, E, { now: true, hit: 'armor' });
    assert.ok(s.who >= 0);
    assert.equal(through(T, s, H), false);
    assert.equal(s.B.trigW.tgt, F.v);
    assert.equal(s.tr.held, null);
    assert.ok(s.B.kicks && s.B.sizes && s.B.man && !s.B.spots);
    const k0 = R.stats.kicks;
    for (const e of s.ends) R.hit(e, 'armor', eye);
    assert.ok(R.stats.kicks > k0);
  });

  it('moves the flight burst of a rocket and leaves the inset spot', () => {
    const H = wreck(310, 300), [T, E, F] = setup(H);
    const s = fire(T, E, { now: true, kind: 'rocket' });
    assert.equal(s.B.trigW.tgt, F.v);
    const end = s.ends[0], z0 = end.z;
    let at = null;
    assert.ok(R.defer(end, null, () => { at = [end.x, end.z]; return true; }));
    assert.deepEqual(at, [s.to.x, s.to.z]);
    assert.equal(end.z, z0);
  });

  it('lets a rocket aimed at men strike another enemy tank', () => {
    const T = squad(300, 300), E = squad(325, 300, 'enemy', Math.PI / 2), F = enemyTank(325, 311);
    run(1);
    const H = wreck(310, 300); hulls = [H]; D.AirBerth.set(hulls);
    const s = fire(T, E, { now: true, kind: 'rocket' });
    assert.equal(s.B.trigW.tgt, F.v);
    assert.equal(s.tr.held.v, F.v);
    let burst = 0;
    hits = [];
    assert.ok(R.defer(s.ends[0], null, () => { burst++; return true; }));
    assert.equal(burst, 0);
    assert.equal(hits.length, 1);
    assert.ok(Math.hypot(hits[0].x - s.to.x, hits[0].z - s.to.z) < 1e-6);
  });

  it('leaves the men of the squad moving as before', () => {
    const trace = (off) => {
      D.AirBerth.leave(); L.reseed(7); A.reseed(5);
      D.AirTrigger.leave(); D.AirTrigger.reseed(3);
      D.AirClear.off = off; D.AirClear.reseed();
      list = []; game.units.length = 0; world.units.clear(); hulls = []; nextId = 900; clock = 0;
      run(DT);
      const [T, E] = setup(tank(310, 300));
      const s = fire(T, E, { now: true }), out = [];
      const why = s.B.trigW.clWhy;
      run(1, () => { for (const M of T.S.men) out.push(M.yaw.toFixed(5), M.shotIn.toFixed(5), M.kick.toFixed(5), M.u.toFixed(5)); });
      return { out, why };
    };
    const a = trace(true), b = trace(false);
    assert.equal(b.why, 'other');
    assert.deepEqual(b.out, a.out);
  });

  it('leaves a clear round alone and does not stagger fire', () => {
    const row = [[0, 0], [0, 3], [0, -3]];
    const T = squad(300, 300, 'player', EAST, row), E = squad(325, 300, 'enemy', Math.PI / 2), T2 = squad(300, 320, 'player', EAST, row), E2 = squad(325, 320, 'enemy', Math.PI / 2);
    run(1);
    for (const s of [fire(T, E, { now: true }), fire(T2, E2, { now: true })]) { assert.ok(s.who >= 0); assert.equal(s.B.clMoved, false); }
    assert.equal(D.AirClear.stats.blocked, 0);
    assert.equal(D.AirTrigger.held(), 0);
  });

  it('lets a kill leave at once and keeps it on its target', () => {
    const H = wreck(310, 300), [T, E] = setup(H);
    const s = fire(T, E, { now: true, kill: true });
    assert.ok(s.who >= 0);
    assert.equal(s.B.trigW.tgt, E.v);
    assert.equal(D.AirClear.stats.missedKills, 1);
    run(1);
    duck(T);
    const s2 = fire(T, E, { now: true, kill: true });
    assert.ok(s2.who >= 0, 'a kill airtrigger.js had not seen leaves at once');
  });

  it('drops a held round and its strikes when its target is destroyed', () => {
    const T = squad(300, 300), E = squad(325, 300, 'enemy', Math.PI / 2);
    run(1);
    duck(T);
    const s = fire(T, E, { now: true });
    assert.equal(s.who, -1);
    for (const e of s.ends) R.hit(e, 'soft', eye);
    const k0 = R.stats.kicks;
    E.u.hp = 0;
    run(0.5);
    assert.equal(s.B.trigW.state, 'drop');
    assert.equal(R.stats.kicks, k0);
    assert.equal(D.AirClear.stats.gone, 1);
  });

  it('still draws a round that cannot be cleared', () => {
    const T = squad(300, 300), E = squad(325, 300, 'enemy', Math.PI / 2);
    run(1);
    hulls = [tank(310, 300), tank(310, 306), tank(310, 294)]; D.AirBerth.set(hulls);
    const s = fire(T, E, { now: true });
    run(1);
    assert.equal(s.B.trigW.state, 'go');
    assert.ok(s.B.trigW.t <= 0.65);
  });

  it('is as before when switched off or after an error', () => {
    const H = wreck(310, 300), [T, E] = setup(H);
    D.AirClear.off = true;
    const s = fire(T, E, { now: true });
    assert.equal(s.B.trigW.tgt, E.v);
    assert.equal(s.B.trigW.clOn, false);
    run(1);
    D.AirClear.off = false;
    const was = D.AirBerth.kit.about;
    let n = 0;
    D.AirBerth.kit.about = (...a) => { if (!n && /airclear\.js:/.test(new Error().stack)) { n++; throw new Error('test'); } return was(...a); };
    let s2;
    try { s2 = fire(T, E, { now: true }); } finally { D.AirBerth.kit.about = was; }
    assert.equal(D.AirClear.failed, true);
    assert.equal(D.AirClear.error, 'test');
    assert.ok(s2.who >= 0);
    assert.equal(s2.B.trigW.tgt, E.v);
    assert.ok(Number.isFinite(s2.to.x + s2.to.y + s2.to.z));
  });

  it('forgets the fight on leaving and keeps every number finite', () => {
    const [T, E] = setup(wreck(310, 300));
    const s = fire(T, E, { now: true });
    for (const [k, x] of Object.entries(s.B.trigW)) if (k.startsWith('cl')) assert.ok(x !== undefined && (typeof x !== 'number' || Number.isFinite(x)), k);
    D.AirTrigger.leave();
    assert.equal(D.AirClear.kept(), 0);
    run(0.5);
    assert.ok(fire(T, E, { now: true }).who >= 0);
    for (const x of Object.values(D.AirClear.stats)) assert.ok(Number.isFinite(x));
  });

  it('never calls Math.random', () => {
    const [T, E] = setup(wreck(310, 300));
    const was = Math.random, saved = {};
    let calls = 0;
    for (const k of ['note', 'solve', 'gone', 'blocked']) {
      const f = (saved[k] = D.AirClear[k]);
      D.AirClear[k] = (...a) => { Math.random = () => { calls++; return was(); }; try { return f(...a); } finally { Math.random = was; } };
    }
    try { fire(T, E, { now: true }); run(0.5); } finally { Object.assign(D.AirClear, saved); Math.random = was; }
    assert.equal(calls, 0);
    assert.ok(D.AirClear.stats.blocked > 0);
  });
});
