'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'gunfire.js'));
const GF = D.FPGunfire;

const hull = (id, x, z, r = 0) => ({
  u: { id, type: 'combatTank', x: x / 10, y: z / 10 }, drive: {},
  info: { len: 7, half: 2, height: 3 },
  obj: { position: { x, y: 0, z }, rotation: { y: r }, userData: {}, visible: true },
});

describe('gunfire in the tank view', () => {
  it('bursts on the side of the hull that faces the gun', () => {
    for (const r of [0, 0.7, 2, -1.3]) for (let a = 0; a < 6.28; a += 0.4) {
      const v = hull(1, 100, 100, r), fx = Math.cos(a), fz = Math.sin(a);
      const h = GF.strike(v, { x: 100 + fx * 40, y: 2, z: 100 + fz * 40 }, null, false);
      const ox = h.x - 100, oz = h.z - 100;
      assert.ok(ox * fx + oz * fz > 0.5, 'on the near side');
      assert.ok(h.nx * fx + h.nz * fz > 0, 'facing outward');
      assert.ok(Math.hypot(ox, oz) < 4.5 && h.y > 0.5 && h.y < 3);
    }
  });

  it('keeps the spot the player aimed at', () => {
    const h = GF.strike(hull(1, 50, 50), { x: 90, y: 2, z: 50 }, { x: 2, y: 1.5, z: 1 }, false);
    assert.deepEqual([h.x, h.y, h.z], [52, 1.5, 51]);
  });

  it('matches each burst to its own shell once', () => {
    const v = hull(7, 100, 100), units = new Map([[7, v]]);
    const starts = new Map([
      [1, { m: { x: 60, y: 2, z: 100 }, seen: { tx: 10, ty: 10, targetId: 7 } }],
      [2, { m: { x: 140, y: 2, z: 100 }, seen: { tx: 10, ty: 10, targetId: 7 } }],
      [3, { m: { x: 100, y: 2, z: 60 }, seen: { tx: 10, ty: 10, targetId: 7 } }],
    ]);
    const live = [{ id: 3 }], f = { x: 10, y: 10 };
    const a = GF.shellStrike(f, starts, new Map(), live, units, [], 7);
    const b = GF.shellStrike(f, starts, new Map(), live, units, [], 9);
    assert.ok(a.x < 100 && a.own);
    assert.ok(b.x > 100 && !b.own);
    assert.equal(GF.shellStrike(f, starts, new Map(), live, units, [], 9), null);
  });

  it('gives nothing for a gun on top of the hull or a bad position', () => {
    const v = hull(1, 0, 0);
    assert.equal(GF.strike(v, { x: 0, y: 0, z: 0 }), null);
    assert.equal(GF.strike(v, { x: NaN, y: 0, z: 0 }), null);
    assert.equal(GF.roundStrike(5, 5, { x: 0, y: 0, z: 0 }, new Map([[1, v]]), 0), null);
  });
});
