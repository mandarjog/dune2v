'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'cmdunits.js'));

const Q = globalThis.Dune2.CmdUnits.squad;
const DT = 1 / 60, TOP = 7;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const yawOf = (x, z) => Math.atan2(-x, -z);
function squad(seed = 0.3) {
  const spots = [[-0.75, 0.25], [0.05, -0.55], [0.75, 0.4]];
  return { s: 4.2, anim: 'carry', men: spots.map(([x, z], i) => ({ x, z, yaw: (i - 1) * 0.2, delay: i * 0.25, look: [1, 1, 1, seed + i * 0.1] })) };
}
/** Drive a squad for `secs` at velocity (vx, vz). */
function sim(C) {
  const S = { x: 0, z: 0, face: 0, flips: 0, rel: 0 };
  S.go = (secs, vx, vz, aim = false) => {
    for (let t = 0; t < secs - 1e-9; t += DT) {
      const was = C.anim, before = C.q && C.q.men.map((m) => [m.ox, m.oz]);
      S.x += vx * DT; S.z += vz * DT;
      Q.march(C, DT, S.x, S.z, Math.hypot(vx, vz), TOP, S.face, aim);
      if (C.anim !== was) S.flips++;
      if (before) C.q.men.forEach((m, i) => (S.rel += Math.hypot(m.ox - before[i][0], m.oz - before[i][1]) / 3));
    }
    return S;
  };
  return S;
}

describe('infantry squads in the command view', () => {
  it('turns each man where he stands', () => {
    const C = squad(), S = sim(C).go(0.5, 0, 0);
    S.face = 2.5;
    S.go(1.5, 0, 0);
    assert.equal(S.rel, 0);
    C.q.men.forEach((m, i) => assert.ok(Math.abs(wrap(m.yaw - 2.5 - C.men[i].yaw)) < 0.05));
  });

  it('runs along its course and faces back promptly after a reversal', () => {
    const C = squad(), S = sim(C).go(1, 7, 0);
    assert.equal(C.anim, 'run');
    assert.ok(Math.abs(wrap(C.q.head - yawOf(1, 0))) < 0.05);
    S.rel = 0;
    S.go(0.7, -7, 0);
    for (const m of C.q.men) assert.ok(Math.abs(wrap(m.yaw - yawOf(-1, 0))) < 0.3);
    assert.ok(S.rel < 1.5, 'men do not swing around the middle: ' + S.rel);
    S.go(1, 0, 0);
    assert.equal(C.anim, 'carry');
  });

  it('keeps aiming through brief shoves', () => {
    const C = squad(), S = sim(C).go(1, 0, 0, true);
    S.flips = 0;
    for (let i = 0; i < 10; i++) S.go(0.05, i % 2 ? 7 : -7, 0, true).go(0.3, 0, 0, true);
    assert.equal(S.flips, 0);
    assert.equal(C.anim, 'fire');
    assert.ok(Math.abs(wrap(C.q.head)) < 0.05);
  });

  it('holds its aim for a moment after the last shot', () => {
    const C = squad(), S = sim(C).go(0.5, 0, 0, true);
    S.go(1, 0, 0);
    assert.equal(C.anim, 'fire');
    S.go(1, 0, 0);
    assert.equal(C.anim, 'carry');
  });

  it('starts afresh after a jump across the map', () => {
    const C = squad(), S = sim(C).go(1, 7, 0);
    S.x += 200;
    S.go(DT, 0, 0);
    assert.equal(C.anim, 'carry');
  });

  it('steps out of a hull and keeps to one side', () => {
    const M = { dx: 0, dz: 0, hull: null, side: 0 }, out = [0, 0];
    Q.nearH[0] = { id: 1, x: 0, z: 0, c: 1, s: 0, w: 2, l: 5, r: 6 };
    Q.aside(M, 1.5, 0, 1, out);
    assert.ok(1.5 + out[0] > 2 && out[1] === 0);
    [M.dx, M.dz] = out;
    Q.aside(M, -0.3, 0, 1, out);
    assert.ok(out[0] > 0, 'stays on the side he chose');
    Q.aside(M, 10, 0, 1, out);
    assert.deepEqual(out, [0, 0]);
    assert.equal(M.hull, null);
  });

  it('varies falls and sends runners forward', () => {
    const kinds = new Set();
    let fwd = 0;
    for (let i = 0; i < 20; i++) {
      const C = squad(0.2 + i * 0.037);
      sim(C).go(0.2, 0, 0);
      Q.fell(C, C.q);
      for (const m of C.q.men) kinds.add(m.fall.clip);
      const R = squad(0.2 + i * 0.037);
      sim(R).go(1, 7, 0);
      Q.fell(R, R.q);
      for (const m of R.q.men) if (m.fall.clip === 'fore') { fwd++; assert.ok(m.fall.cx > 0); }
    }
    assert.equal(kinds.size, 2);
    assert.ok(fwd > 40);
  });
});
