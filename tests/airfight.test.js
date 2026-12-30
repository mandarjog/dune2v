'use strict';
// Infantry seen from the ornithopter fight in varied stances, take cover and fall with the blow.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['fall', 'airmen', 'airfight', 'cmdunits']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}
const D = globalThis.Dune2;
const DT = 1 / 30;
let nextId = 1, clock = 0;

function squad(n = 3, o = {}) {
  const L = D.AirFight.logic, id = nextId++;
  const spots = n === 2 ? [[-0.9, -0.3], [0.9, 0.45]] : [[-1.15, 0.4], [0.08, -0.85], [1.15, 0.6]];
  const Q = { x: 500, z: 500, vx: 0, vz: 0, run: false, men: spots.map(([ox, oz]) => ({ ox, oz, dx: 0, dz: 0, yaw: 0 })) };
  const u = { id, type: 'infantry', owner: 'player', hp: 40, x: 50, y: 50, weapon: { cooldownLeft: 0 } };
  const game = { units: [u], fx: [], projectiles: [] };
  L.listen(game, clock);
  const S = L.enlist({ s: 1.35, heavy: !!o.heavy }, Q, id);
  const T = { S, Q, u, game, run: false, aim: false };
  T.step = (fresh) => {
    clock += DT; u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - DT);
    Q.run = T.run; Q.vz = T.run ? -7 : 0; Q.z += Q.vz * DT;
    L.listen(game, clock);
    L.think(S, Q, u, DT, T.run, T.aim, !!fresh, false, 1);
    game.fx.length = 0;
  };
  T.go = (secs, each) => { for (let t = 0; t < secs; t += DT) { T.step(); if (each) each(t); } return T; };
  T.burst = (dx = 0.6) => game.fx.push({ type: 'explode', impact: true, wk: 'shell', x: u.x + dx, y: u.y });
  T.step(true);
  return T;
}
const stance = (M) => (M.u > 0.5 ? 'prone' : M.c.name.split(':')[0]);

describe('soldiers fighting seen from the air', () => {
  beforeEach(() => { assert.ok(D.AirFight, 'D.AirFight exists'); D.AirFight.logic.reseed(99); });

  it('takes varied stances, squadmates unlike each other', () => {
    const seen = {}; let same = 0, men = 0;
    for (let i = 0; i < 40; i++) {
      const T = squad(); T.aim = true; T.go(4);
      const st = T.S.men.map(stance);
      for (const s of st) { seen[s] = (seen[s] || 0) + 1; men++; }
      const up = st.filter((s) => s !== 'prone');
      if (new Set(up).size < up.length) same++;
    }
    for (const s of ['stand', 'crouch', 'kneel', 'prone']) assert.ok(seen[s] > 3, s + ' ' + JSON.stringify(seen));
    assert.ok(seen.prone / men > 0.12 && seen.prone / men < 0.55, 'some, not most, lie down: ' + seen.prone / men);
    assert.ok(same <= 2, 'mates differ: ' + same);
  });

  it('does not move squadmates in step', () => {
    let apart = 0;
    for (let i = 0; i < 10; i++) {
      const T = squad(); T.aim = true;
      const first = [null, null, null];
      T.go(4, (t) => T.S.men.forEach((M, j) => { if (first[j] === null && (M.u > 0 || (M.stance !== 'stand' && M.stance !== 'crouch') || (M.stance === 'crouch' && !M.lie))) first[j] = t; }));
      const f = first.filter((x) => x !== null);
      if (f.length > 1 && Math.max(...f) - Math.min(...f) > 0.1) apart++;
    }
    assert.ok(apart >= 6, 'staggered: ' + apart);
  });

  it('goes down and gets up without jumping, and stays near the squad', () => {
    let lay = 0;
    for (let i = 0; i < 12; i++) {
      const T = squad(); T.aim = true;
      const last = T.S.men.map(() => 0); let jump = 0;
      const watch = () => T.S.men.forEach((M, j) => {
        const fl = D.AirFight.logic.flatOf(M.c, M.t);
        if (M.f) assert.ok(M.k < 1);
        else jump = Math.max(jump, Math.abs(fl - last[j]));
        last[j] = fl;
        assert.ok(Math.hypot(M.ex, M.ez) < 1.2, 'stays by his squad');
      });
      T.go(5, watch);
      lay += T.S.men.filter((M) => M.u >= 1).length;
      T.run = true; T.go(1.5, watch);
      for (const M of T.S.men) { assert.equal(M.u, 0); assert.match(M.c.name, /^rush/, 'runs low under fire'); }
      assert.ok(jump < 0.25, 'no jump: ' + jump);
    }
    assert.ok(lay > 3);
  });

  it('handles the rifle between shots and is back on aim for the next', () => {
    let acts = 0;
    for (let i = 0; i < 8; i++) {
      const T = squad(); T.aim = true; T.go(4);
      for (let s = 0; s < 4; s++) {
        T.u.weapon.cooldownLeft = 2.4;
        let acted = false;
        T.go(2.35, () => { if (T.S.men.some((M) => M.acting)) acted = true; });
        if (acted) acts++;
        assert.equal(T.S.men[0].acting, false, 'the man who fires is on aim');
      }
    }
    assert.ok(acts > 16, 'acts: ' + acts);
  });

  it('keeps a stance between shots fired without an order', () => {
    const T = squad(); T.u.weapon.cooldownLeft = 2.4; T.go(2.3);
    assert.equal(T.S.mode, 'fight');
    T.go(4); assert.equal(T.S.mode, 'idle');
  });

  it('throws men down or makes them duck at a nearby burst, then lets them up', () => {
    let flat = 0, duck = 0, up = 0;
    for (let i = 0; i < 10; i++) {
      const T = squad(); T.go(0.5); T.burst();
      const ducked = new Set();
      T.go(1.8, () => T.S.men.forEach((M, j) => { if (M.c.name === 'duck') ducked.add(j); }));
      duck += ducked.size;
      const down = T.S.men.filter((M) => M.u >= 1); flat += down.length;
      T.go(8); up += down.filter((M) => M.u === 0).length;
    }
    assert.ok(flat >= 8, 'flat: ' + flat);
    assert.ok(duck >= 2, 'ducked: ' + duck);
    assert.equal(up, flat);
    const T = squad(); T.go(0.5); T.burst(5); T.go(2);
    assert.ok(T.S.men.every((M) => M.u === 0), 'a far burst is ignored');
  });

  it('does not lie down where there is no room', () => {
    for (let i = 0; i < 8; i++) {
      const T = squad(); T.S.room = () => false; T.aim = true; T.go(4); T.burst(); T.go(2);
      assert.ok(T.S.men.every((M) => M.u === 0));
    }
  });

  it('gives waiting men a little life of their own', () => {
    let moved = 0, sat = 0;
    for (let i = 0; i < 8; i++) {
      const T = squad(), seen = T.S.men.map(() => new Set());
      T.go(30, () => T.S.men.forEach((M, j) => seen[j].add(M.c.name + Math.round(M.t * 4) + Math.round(M.turn * 4))));
      moved += seen.filter((s) => s.size > 2).length;
      sat += T.S.men.filter((M) => M.seat > 0).length;
      assert.ok(T.S.men.filter((M) => M.rest).length <= 1);
    }
    assert.ok(moved >= 20, 'moved: ' + moved);
    assert.ok(sat >= 2, 'sat: ' + sat);
  });

  it('falls along the shot, is thrown by a shell and pitches forward when running', () => {
    const L = D.AirFight.logic, kinds = new Set();
    let along = 0, n = 0, shotGo = 0, blastGo = 0;
    for (let i = 0; i < 16; i++) {
      const a = i * 0.4, dx = Math.cos(a), dz = Math.sin(a);
      for (const kind of ['shot', 'blast']) {
        const T = squad(); T.go(0.2);
        L.fell(T.S, T.Q, { kind, power: 1, dx, dz, x: T.Q.x, z: T.Q.z });
        for (let t = 0; t < 3; t += DT) L.sink(T.S, DT);
        for (const M of T.S.men) {
          assert.equal(M.fall.kind, kind); assert.equal(M.t, M.c.dur); kinds.add(M.c.name);
          if (kind === 'shot') { n++; if (M.fall.wx * dx + M.fall.wz * dz > 0.5) along++; shotGo += M.c.go; } else blastGo += M.c.go;
        }
      }
    }
    assert.ok(along / n > 0.85, 'along: ' + along / n);
    assert.ok(blastGo > shotGo * 1.8);
    assert.ok(kinds.size >= 12, 'varied falls: ' + kinds.size);
    const T = squad(); T.run = true; T.go(1);
    L.fell(T.S, T.Q, { kind: 'shot', power: 0.25, dx: 0, dz: 1, x: 0, z: 0 });
    for (const M of T.S.men) { assert.equal(M.fall.kind, 'dive'); assert.ok(M.fall.wz < -0.7); }
  });

  it('lets a man killed prone slump where he lies', () => {
    for (let i = 0; i < 20; i++) {
      const T = squad(); T.aim = true; T.go(5);
      const M = T.S.men.find((m) => m.u >= 1);
      if (!M) continue;
      D.AirFight.logic.fell(T.S, T.Q, { kind: 'shot', power: 0.25, dx: 0, dz: 1, x: 0, z: 0 });
      assert.equal(M.fall.kind, 'slump');
      return;
    }
    assert.fail('nobody lay down');
  });

  it('eases from one pose to the next', () => {
    const L = D.AirFight.logic, C = L.nominal(), M = { c: null, k: 1 };
    L.go(M, C.stand, 0, 0.3); assert.equal(M.f, null);
    L.go(M, C.kneel, 0, 0.5); assert.equal(M.f, C.stand); assert.equal(M.k, 0);
    M.k = 0.2; L.go(M, C.stand, 0, 0.5); assert.equal(M.f, C.kneel); assert.ok(Math.abs(M.k - 0.8) < 1e-9, 'turning back keeps the mix');
    const o = []; L.sample({ at: 10, n: 5, dur: 2, once: true }, 1, o, 0); assert.deepEqual(o, [12, 13, 0]);
  });
});

describe('the hook in the crowd', () => {
  let THREE, calls = 0, drawn = 0;
  before(async () => {
    THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.3, 0.5, 0, 0, 1.6, 0.2], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geo.setAttribute('region', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    geo.setIndex([0, 1, 2]);
    const clips = {};
    for (const n of ['carry', 'rifle-idle', 'rifle-run', 'rifle-fire', 'death-a', 'death-d']) clips[n] = new THREE.AnimationClip(n, 4, [new THREE.VectorKeyframeTrack('Hips.position', [0, 4], [0, 1, 0, 0, 1, 0])]);
    D.FPWW1 = { has: () => false, nationOf: () => 'usa' };
    D.FPNumbers = { batch: () => ({ end() {}, add() {} }), FAR: 50 };
    D.FPSoldiers = { rig: () => {
      const model = new THREE.Group();
      for (const n of ['soldierBody', 'helmet', 'rifle', 'Hips']) { const o = new THREE.Object3D(); o.name = n; model.add(o); o.skeleton = { update() {} }; o.applyBoneTransform = () => {}; }
      return { model, geo, clips, uniform: { cloth: '#665544', legs: [1, 1, 1], pack: '#554433', web: '#443322', helmet: '#444433', kind: 'brodie' } };
    } };
    D.CmdUnits.init(THREE, new THREE.Scene());
    const set = D.CmdUnits.unit('infantry', 'player').crowd.set;
    for (const n in set) for (const b of set[n]) b.add = () => drawn++;
  });
  const view = () => { const obj = D.CmdUnits.unit('infantry', 'player'); return { u: { id: nextId++, type: 'infantry', facing: 0 }, obj, info: obj.userData, parts: {} }; };

  it('is used in flight only, never by the command view or the inset', () => {
    const real = D.AirFight;
    D.AirFight = { draw: () => (calls++, true), end() {}, begin() {}, leave() {} };
    try {
      const cmd = view(); D.CmdUnits.draw(cmd, DT);
      assert.equal(calls, 0); assert.equal(drawn, 3);
      D.CmdUnits.setAir(new THREE.Vector3(0, 20, 20));
      const air = view(); drawn = 0; D.CmdUnits.draw(air, DT);
      assert.equal(calls, 1); assert.equal(drawn, 0);
      D.CmdUnits.asCommand(() => D.CmdUnits.draw(cmd, DT));
      assert.equal(calls, 1); assert.equal(drawn, 3);
      air.held = true; D.CmdUnits.draw(air, DT);
      assert.equal(calls, 1, 'men taken by a worm keep the old path');
    } finally { D.AirFight = real; D.CmdUnits.setAir(null); }
  });

  it('draws nothing outside a flight', () => {
    assert.ok(D.AirFight);
    const v = view();
    assert.equal(D.AirFight.draw(v, v.obj, v.obj.crowd, {}, DT, 1, null, () => {}), false);
    assert.deepEqual(D.AirFight.standIns('player'), []);
  });
});
