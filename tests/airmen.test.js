'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'airmen.js'));

const A = globalThis.Dune2.AirMen;
const base = 1 / Math.tan((35 * Math.PI) / 180);
const cam = (zoom) => ({ position: { x: 0, y: 0, z: 0 }, projectionMatrix: { elements: { 5: base * zoom } } });
const squad = () => ({ owner: 'player', men: [{}, {}, {}] });

describe('close-up units in flight', () => {
  it('treats zoomed units as nearer', () => {
    assert.ok(Math.abs(A.apparent(90, base * 3) - 30) < 1e-9);
    assert.equal(A.apparent(50, base * 0.9), 50);
  });

  it('blends between baked frames and holds the end of a fall', () => {
    const o = [];
    A.sample({ at: 10, n: 4, dur: 1 }, 0.875, o);
    assert.deepEqual(o, [13, 10, 0.5]);
    A.sample({ at: 0, n: 5, dur: 2, once: true }, 9, o);
    assert.deepEqual(o, [3, 4, 1]);
    A.sample({ at: 0, n: 5, dur: 2, once: true }, -1, o);
    assert.deepEqual(o, [0, 1, 0]);
  });

  it('eases from one action into the next', () => {
    const s = A.follow({}, 'carry', 1, 0.016, true);
    assert.equal(s.from, null);
    A.follow(s, 'run', 1, 0.1, false);
    assert.equal(s.from, 'carry');
    assert.ok(s.k > 0 && s.k < 1);
    A.follow(s, 'run', 1.3, 0.3, false);
    assert.equal(s.from, null);
    assert.equal(s.k, 1);
  });

  it('keeps to its budget and prefers the nearest squads', () => {
    const L = Array.from({ length: 30 }, (_, i) => ({ C: squad(), p: { x: 40 - i, y: 0, z: 0 } }));
    let got;
    for (let f = 0; f < 3; f++) {
      A.begin(null, null, cam(1), () => 0);
      got = L.filter((e) => A.wants(e.C, e.p));
      assert.ok(got.length * 3 <= A.MOST);
    }
    assert.equal(got.length * 3, A.MOST);
    assert.ok(got.every((e) => e.p.x < 11 + got.length));
    A.leave();
    assert.equal(A.wants(squad(), { x: 1, y: 0, z: 0 }), false);
  });

  it('spends the vehicle budget on hulls in view first', () => {
    // A stand-in frustum: everything with x > 0 is in view.
    class Frustum { constructor() { this.planes = Array.from({ length: 6 }, () => ({ distanceToPoint: (p) => p.x })); } setFromProjectionMatrix() { return this; } }
    class Matrix4 { multiplyMatrices() { return this; } }
    const c = Object.assign(cam(1), { matrixWorldInverse: {} });
    const L = [];
    for (let i = 0; i < 10; i++) L.push({ C: {}, p: { x: -20 - i, y: 0, z: 0 } });
    for (let i = 0; i < 6; i++) L.push({ C: {}, p: { x: 40 + i, y: 0, z: 0 } });
    let got;
    for (let f = 0; f < 3; f++) {
      A.begin({ Frustum, Matrix4 }, null, c, () => 0);
      got = L.filter((e) => A.wantsTank(e.C, e.p, true));
    }
    assert.equal(got.length, 8);
    assert.equal(got.filter((e) => e.p.x > 0).length, 6);
    // What is left over still goes to the nearest hulls out of view.
    assert.deepEqual(got.filter((e) => e.p.x < 0).map((e) => e.p.x), [-20, -21]);
    A.leave();
  });

  it('stands each man on his own ground', () => {
    A.begin(null, null, cam(1), (x) => x * 0.2);
    assert.ok(Math.abs(A.ground(2, 0, { x: 0, y: 0, z: 0 }) - 0.4) < 0.05);
    // Sinking remains keep sinking.
    assert.ok(A.ground(2, 0, { x: 0, y: -2, z: 0 }, true) < -1.5);
    A.leave();
  });
});
