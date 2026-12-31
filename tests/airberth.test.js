'use strict';
// Men on foot seen from the ornithopter keep clear of the tanks and wrecks drawn there.
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['detour', 'airtraffic', 'fall', 'airmen', 'airberth', 'airfight', 'cmdunits']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let nextId = 1;

const tank = (x, z, o = {}) => Object.assign({ x, z, h: 0, sp: 0, type: 'combatTank', wreck: false }, o);
/** How deep (x, z) is inside hull H. */
function depth(H, x, z) {
  const s = D.Crash.size(H.type), c = Math.cos(H.h), n = Math.sin(H.h), dx = x - H.x, dz = z - H.z;
  return Math.min(s[0] * 1.1 - Math.abs(dx * c + dz * n), s[1] * 1.1 - Math.abs(dz * c - dx * n));
}
const inside = (L, x, z) => Math.max(-9, ...L.map((H) => depth(H, x, z)));

function squad(x, z, o = {}) {
  const id = nextId++, spots = [[-0.75, 0.25], [0.05, -0.55], [0.75, 0.4]];
  const C = { s: 1.32, dead: -1, men: spots.map(([mx, mz], i) => ({ x: mx, z: mz, yaw: 0, look: [1, 1, 1, ((id * 7 + i * 13) % 97) / 97] })) };
  const T = { C, x, z, aim: !!o.aim, men: [], step: 0, worst: -9, far: 0, starts: 0, faced: 0, moving: 0, u: { id, type: 'infantry', owner: 'player', hp: 40, x: x / 10, y: z / 10, weapon: { cooldownLeft: 0 } } };
  const face = D.FPFrame.yaw(0);
  D.CmdUnits.squad.march(C, DT, x, z, 0, 7, face, T.aim);
  T.Q = C.q;
  if (o.fight) { T.S = C.fight = D.AirFight.logic.enlist(C, T.Q, id); T.S.Q = T.Q; D.AirFight.logic.think(T.S, T.Q, T.u, 0, false, T.aim, true, false, 1); }
  T.frame = (hulls, vx = 0, vz = 0) => {
    T.x += vx * DT; T.z += vz * DT;
    D.CmdUnits.squad.march(C, DT, T.x, T.z, Math.hypot(vx, vz), 7, face, T.aim);
    const Q = T.Q;
    D.AirBerth.squad(C, Q, DT, o.rocks || null);
    if (T.S) D.AirFight.logic.think(T.S, Q, T.u, DT, Q.run, T.aim, false, false, 1);
    const was = T.men;
    T.men = Q.men.map((P, i) => {
      const M = T.S && T.S.men[i];
      return { x: Q.x + P.ox + P.dx + (M ? M.ex : 0), z: Q.z + P.oz + P.dz + (M ? M.ez : 0), yaw: M ? M.yaw : P.yaw + (P.b ? P.b.turn : 0), go: !!(P.b && P.b.go) };
    });
    T.men.forEach((m, i) => {
      T.worst = Math.max(T.worst, inside(hulls, m.x, m.z));
      T.far = Math.max(T.far, Math.hypot(Q.men[i].dx, Q.men[i].dz));
      if (!was[i]) return;
      const dx = m.x - was[i].x, dz = m.z - was[i].z, l = Math.hypot(dx, dz);
      T.step = Math.max(T.step, l);
      if (m.go && !was[i].go) T.starts++;
      if (l / DT > 2.5) { T.moving++; if ((-Math.sin(m.yaw) * dx - Math.cos(m.yaw) * dz) / l > 0.5) T.faced++; }
    });
  };
  return T;
}
function run(squads, hulls, secs, vx = 0, vz = 0, each) {
  for (let t = 0; t < secs - 1e-9; t += DT) {
    for (const H of hulls) { H.x += Math.cos(H.h) * H.sp * DT; H.z += Math.sin(H.h) * H.sp * DT; }
    D.AirBerth.set(hulls);
    for (const T of squads) T.frame(hulls, vx, vz);
    if (each) each();
  }
}
function apart(squads) {
  const L = squads.flatMap((T) => T.men);
  let least = 99;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) least = Math.min(least, Math.hypot(L[i].x - L[j].x, L[i].z - L[j].z));
  return least;
}

describe('soldiers among hulls seen from the ornithopter', () => {
  beforeEach(() => { assert.ok(D.AirBerth, 'D.AirBerth exists'); D.AirBerth.leave(); D.AirFight.logic.reseed(7); });
  afterEach(() => { if (D.AirBerth) D.AirBerth.leave(); });

  it('loads right after airmen.js', () => {
    const html = read('index.html');
    assert.match(html, /<script src="js\/fp\/airmen\.js"><\/script>\s*<script src="js\/fp\/airberth\.js"><\/script>/);
    assert.ok(html.indexOf('js/fp/airtraffic.js') < html.indexOf('js/fp/airberth.js'));
  });

  for (const wreck of [false, true]) it(`runs round a ${wreck ? 'wreck' : 'parked tank'} and back into place`, () => {
    const hulls = [tank(320, 300, { wreck })], T = squad(300, 300, { fight: true });
    run([T], hulls, 0.3);
    run([T], hulls, 7, 7, 0);
    assert.ok(T.worst < 0, 'inside by ' + T.worst);
    assert.ok(T.far > 1.5 && T.far < 7.5, 'strays ' + T.far);
    assert.ok(T.step < 0.36, 'largest step ' + T.step);
    assert.ok(T.faced / T.moving > 0.9, 'faces the way he runs');
    for (const P of T.Q.men) assert.ok(Math.hypot(P.dx, P.dz) < 0.3, 'back in place');
  });

  it('steps out of the way of a tank bearing down on him', () => {
    const hulls = [tank(275, 300, { sp: 7 })], T = squad(300, 300, { fight: true, aim: true });
    let ran = false;
    run([T], hulls, 5, 0, 0, () => { if (T.S.men.some((M, i) => T.men[i].go && /^(run|rush)/.test(M.c.name))) ran = true; });
    assert.ok(ran, 'runs aside');
    assert.ok(T.worst < 0, 'inside by ' + T.worst);
    assert.ok(T.step < 0.3, 'largest step ' + T.step);
    assert.ok(T.faced / T.moving > 0.75, 'faces the way he steps');
    assert.ok(T.starts <= 6, 'does not dither: ' + T.starts);
    run([T], hulls, 6);
    for (const P of T.Q.men) assert.ok(Math.hypot(P.dx, P.dz) < 0.3, 'back in place');
    for (const M of T.S.men) assert.ok(M.u > 0.5 || /kneel|crouch|heel|stand/.test(M.c.name), 'fights again: ' + M.c.name);
  });

  it('appears clear of hulls and wrecks when first seen, and apart', () => {
    const hulls = [tank(300, 300), tank(300, 307, { wreck: true, h: 0.5 })];
    const L = [squad(300, 300, { fight: true }), squad(301, 300.5, { fight: true }), squad(300, 307, { fight: true }), squad(299, 299.5, { fight: true })];
    run(L, hulls, DT);
    const first = L.map((T) => T.men.slice());
    for (const T of L) { assert.ok(T.worst < 0, 'inside by ' + T.worst); assert.ok(T.far < 8); }
    assert.ok(apart(L) > 0.7, 'apart by ' + apart(L));
    run(L, hulls, 3);
    L.forEach((T, k) => T.men.forEach((m, i) => assert.ok(Math.hypot(m.x - first[k][i].x, m.z - first[k][i].z) < 0.3, 'holds still')));
  });

  it('pulls up beside a wreck and fights there', () => {
    const hulls = [tank(320, 300, { wreck: true, type: 'siegeTank' })], T = squad(300, 300, { fight: true, aim: true });
    run([T], hulls, 0.3);
    run([T], hulls, 20 / 7, 7, 0);
    run([T], hulls, 2);
    const at = T.men.slice(), starts = T.starts;
    run([T], hulls, 5);
    assert.ok(T.worst < 0, 'inside by ' + T.worst);
    assert.equal(T.starts, starts);
    T.men.forEach((m, i) => assert.ok(Math.hypot(m.x - at[i].x, m.z - at[i].z) < 0.2, 'holds his ground'));
    for (const M of T.S.men) assert.ok(M.u > 0.5 || /kneel|crouch|heel|stand/.test(M.c.name), M.c.name);
  });

  it('falls along the way he was stepping aside', () => {
    const hulls = [tank(285, 300, { sp: 7 })], T = squad(300, 300, { fight: true, aim: true });
    let i = -1;
    for (let k = 0; k < 90 && i < 0; k++) { run([T], hulls, DT); i = T.Q.men.findIndex((P, j) => P.b.go && P.b.sp > 3.5 && T.S.men[j].u < 0.3); }
    assert.ok(i >= 0);
    const B = T.Q.men[i].b;
    D.AirFight.logic.fell(T.S, T.Q, { kind: 'shot', power: 0.25, dx: 0, dz: 1, x: 0, z: 0 }, D.AirBerth.room);
    assert.equal(T.S.men[i].fall.kind, 'dive');
    assert.ok((T.S.men[i].fall.wx * B.vx + T.S.men[i].fall.wz * B.vz) / B.sp > 0.5);
  });

  it('does not choose to stand in a stone beside a tank', () => {
    const rocks = D.FPDetour.field('air', [{ x: 300, z: 296.5, a: 1.5 }, { x: 300, z: 303.5, a: 1.5 }]);
    const T = squad(300, 300, { rocks }), hulls = [tank(300, 300)];
    run([T], hulls, 1);
    const L = rocks.near(300, 300, 12, []);
    for (const m of T.men) { assert.ok(inside(hulls, m.x, m.z) < 0); assert.ok(D.FPDetour.room(L, m.x, m.z) > 0); }
  });

  it('leaves men alone on open ground', () => {
    const T = squad(300, 300), hulls = [tank(300, 340)];
    run([T], hulls, 3, 7, 0);
    for (const P of T.Q.men) assert.equal(Math.abs(P.dx) + Math.abs(P.dz), 0);
    assert.equal(T.far, 0);
  });
});

describe('the hook in the flight view', () => {
  let THREE, drawn = [], fight, men, leave;
  const U = () => D.CmdUnits;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    // The least rig the crowd can be baked from.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.3, 0.5, 0, 0, 1.6, 0.2], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geo.setAttribute('region', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    geo.setIndex([0, 1, 2]);
    const clips = {};
    for (const n of ['carry', 'rifle-idle', 'rifle-run', 'rifle-fire', 'death-a', 'death-d']) clips[n] = new THREE.AnimationClip(n, 4, [new THREE.VectorKeyframeTrack('Hips.position', [0, 4], [0, 1, 0, 0, 1, 0])]);
    D.FPWW1 = { has: () => false, nationOf: () => 'usa' };
    D.FPNumbers = { batch: () => ({ end() {}, add() {} }), FAR: 50 };
    D.FPSoldiers = D.FPSoldiers || {}; D.FPSoldiers.rig = () => {
      const model = new THREE.Group();
      for (const n of ['soldierBody', 'helmet', 'rifle', 'Hips']) {
        const o = new THREE.Object3D(); o.name = n; model.add(o);
        o.skeleton = { update() {} }; o.applyBoneTransform = () => {};
      }
      return { model, geo, clips, uniform: { cloth: '#665544', legs: [1, 1, 1], pack: '#554433', web: '#443322', helmet: '#444433', kind: 'brodie' } };
    };
    U().init(THREE, new THREE.Scene());
    const note = (m, how) => { const e = m.elements; drawn.push({ x: e[12], z: e[14], how }); };
    fight = D.AirFight; men = D.AirMen; leave = men.leave;
    const probe = U().unit('infantry', 'player').crowd.set;
    for (const n in probe) for (const b of probe[n]) b.add = (m) => note(m, n);
  });
  beforeEach(() => {
    assert.ok(D.AirBerth);
    D.AirFight = { draw: () => false, end() {}, begin() {}, leave() {} };
    D.AirMen = { wants: () => false, wantsTank: () => false, ground: (x, z, p) => p.y, add() {}, end() {}, leave: () => D.AirBerth.leave() };
    U().setAir(new THREE.Vector3(300, 20, 300));
  });
  afterEach(() => { D.AirFight = fight; D.AirMen = men; D.AirBerth.leave(); D.FPDetour.use(null); U().setAir(null); U().end(DT); });

  function view(x, z, id = nextId++) {
    const obj = U().unit('infantry', 'player');
    obj.position.set(x, 0, z);
    const u = { id, type: 'infantry', facing: 0, x: x / 10, y: z / 10, hp: 40 };
    obj.rotation.y = D.FPFrame.yaw(0);
    return { u, obj, info: obj.userData, parts: { muzzle: obj.getObjectByName('muzzle') } };
  }
  const frame = (v, hulls, vx = 0) => {
    D.AirBerth.set(hulls);
    v.obj.position.x += vx * DT;
    U().animate(v, DT, vx, false);
    drawn = []; U().draw(v, DT); U().end(DT);
    return drawn;
  };

  it('is used in flight only, never by the command view or the inset', () => {
    const hulls = [tank(300, 300)];
    const air = view(300, 300);
    for (const m of frame(air, hulls)) assert.ok(inside(hulls, m.x, m.z) < 0);
    const cmd = view(300, 300);
    U().asCommand(() => { for (let i = 0; i < 5; i++) frame(cmd, hulls); });
    assert.ok(cmd.obj.crowd.q.men.every((P) => !P.b && !P.dx && !P.dz), 'inset untouched');
    U().setAir(null);
    const land = view(300, 300);
    for (let i = 0; i < 5; i++) frame(land, hulls);
    assert.ok(land.obj.crowd.q.men.every((P) => !P.b && !P.dx && !P.dz), 'command view untouched');
    frame(air, hulls);
    assert.ok(air.obj.crowd.q.men.every((P) => !P.b && !P.dx && !P.dz), 'let go after landing');
    D.AirMen.leave();
    assert.equal(D.AirBerth.live(), false);
  });

  it('lets go when the flight ends', () => {
    D.AirBerth.set([tank(300, 300)]);
    const was = D.AirFight; D.AirFight = null;
    try { leave.call(men); } finally { D.AirFight = was; }
    assert.equal(D.AirBerth.live(), false);
  });

  it('runs aside with his legs and keeps clear of stones', () => {
    const F = {};
    for (const k of ['ground', 'air', 'command']) F[k] = D.FPDetour.field(k, [{ x: 315, z: 300, a: 1 }, { x: 330, z: 304, a: 1 }]);
    D.FPDetour.use(F); U().end(DT);
    const L = F.air.near(320, 300, 30, []), hulls = [tank(330, 300)], v = view(300, 300);
    for (let i = 0; i < 180; i++) for (const m of frame(v, hulls, 7)) {
      assert.ok(D.FPDetour.room(L, m.x, m.z) > -0.05, 'in a stone');
      assert.ok(inside(hulls, m.x, m.z) < 0.1, 'in the tank');
    }
    const G = {};
    for (const k of ['ground', 'air', 'command']) G[k] = D.FPDetour.field(k, [{ x: 300, z: 400, a: 1.2 }]);
    D.FPDetour.use(G); U().end(DT);
    const beside = [tank(300, 403.5)], o = view(300, 400);
    for (const m of frame(o, beside)) { assert.ok(inside(beside, m.x, m.z) < 0); assert.ok(Math.hypot(m.x - 300, m.z - 400) > 1.2); }
    const w = view(400, 300), H = tank(385, 300, { sp: 7 });
    let ran = false;
    for (let i = 0; i < 90; i++) { H.x += 7 * DT; if (frame(w, [H]).some((m) => m.how === 'run')) ran = true; }
    assert.ok(ran);
  });

  it('stays where he was put on the second frame', () => {
    const hulls = [tank(300, 300)], v = view(300, 300);
    const a = frame(v, hulls).map((m) => ({ x: m.x, z: m.z }));
    const b = frame(v, hulls);
    assert.ok(a.length > 1 && a.length === b.length);
    b.forEach((m, i) => assert.ok(Math.hypot(m.x - a[i].x, m.z - a[i].z) < 0.1, 'jumped'));
  });

  it('waits for hulls set down later in the first frame', () => {
    const v = view(300, 300), t = { id: 900, type: 'combatTank', x: 30, y: 30, facing: 0, hp: 100 };
    const views = new Map([[v.u.id, v]]);
    D.AirTraffic.frame({ units: [v.u, t] }, views, []);
    U().animate(v, DT, 0, false);
    drawn = []; U().draw(v, DT);
    assert.equal(drawn.length, 0);
    const s = D.FPDrive.create(300, 300, 0);
    views.set(900, { u: t, drive: s, obj: { visible: true, position: { x: 300, z: 300 }, scale: { x: 1.1 } }, hull: 0 });
    D.AirTraffic.step(t, s, 300, 300, DT, { type: 'combatTank', top: 8, free: () => true, avoid: null, face: null });
    s.x += 3; s.z += 1;
    U().end(DT);
    assert.equal(drawn.length, 3);
    const H = tank(s.x, s.z, { h: s.heading });
    for (const m of drawn) assert.ok(depth(H, m.x, m.z) < 0);
    const first = drawn.slice();
    D.AirTraffic.frame({ units: [v.u, t] }, views, []);
    drawn = []; U().animate(v, DT, 0, false); U().draw(v, DT); U().end(DT);
    drawn.forEach((m, i) => assert.ok(Math.hypot(m.x - first[i].x, m.z - first[i].z) < 0.3, 'no jump on the next frame'));
  });

  it('brings shots to the man drawn', () => {
    const v = view(300, 300), t = { id: 901, type: 'combatTank', x: 30.1, y: 30, facing: 0, hp: 100 };
    const s = D.FPDrive.create(301, 300, 0);
    const views = new Map([[v.u.id, v], [901, { u: t, drive: s, obj: { visible: true, position: { x: 301, z: 300 }, scale: { x: 1.1 } }, hull: 0, info: {} }]]);
    const game = { units: [v.u, t] };
    for (let i = 0; i < 3; i++) { D.AirTraffic.frame(game, views, []); drawn = []; U().animate(v, DT, 0, false); U().draw(v, DT); U().end(DT); }
    const at = D.AirBerth.shotAt(30, 30);
    assert.ok(at);
    assert.ok(Math.hypot(300 + at.x - drawn[0].x, 300 + at.z - drawn[0].z) < 0.01);
    assert.equal(D.AirBerth.shotAt(30.1, 30), null, 'a shot at the tank stays on the tank');
    const mz = v.obj.localToWorld(v.parts.muzzle.position.clone());
    assert.ok(Math.hypot(mz.x - drawn[0].x, mz.z - drawn[0].z) < 2.5, 'his own shots leave from him');
    assert.match(read('js/fp/view.js'), /cmd\.air && D\.AirBerth && D\.AirBerth\.shotAt/);
    assert.match(read('js/fp/view.js'), /cmd\.air && D\.AirBerth\) \{\s*const man = D\.AirBerth\.shiftOf/);
    assert.match(read('js/fp/airrounds.js'), /D\.AirBerth\.shiftOf/);
  });
});
