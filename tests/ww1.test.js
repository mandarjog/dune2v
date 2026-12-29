'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'ww1.js'));

const D = globalThis.Dune2;
const W = D.FPWW1;

describe('First World War tanks', () => {
  const seat = { atreides: 'player', harkonnen: 'enemy', ordos: 'p2' };

  it('gives each house its country', () => {
    const want = { atreides: 'usa', harkonnen: 'ger', ordos: 'uk' };
    for (const h in want) {
      assert.equal(D.Seats.houseId(seat[h]), h);
      assert.equal(W.nationOf(seat[h]), want[h]);
    }
  });

  it('has a distinct tank for every vehicle of every house', () => {
    const seen = new Set();
    const vehicles = Object.keys(D.config.units).filter((t) => D.config.units[t].kind === 'vehicle');
    assert.ok(vehicles.length > 0);
    for (const s of Object.values(seat)) {
      for (const t of vehicles) {
        assert.ok(W.has(t), t);
        const n = W.name(t, s);
        assert.ok(n && !seen.has(n), t + ' ' + s);
        seen.add(n);
      }
    }
    assert.equal(W.has('infantry'), false);
  });

  it('picks the mount that can bear on the target', () => {
    const mount = (arc) => ({ arc, z: 0, reach: 1.5, t: { rotation: {} }, gun: { position: {}, rotation: { set() {} } } });
    const left = mount([0.9, 0.9]), right = mount([-0.9, 0.9]);
    assert.equal(W.aim([left, right], 1.2, 1, null), left);
    assert.ok(left.gun.position.z > 0);
    assert.equal(W.aim([left, right], -1.2, 0, null), right);
    assert.equal(W.aim([left, right], Math.PI, 0, null), null);
    const free = mount(null);
    assert.equal(W.aim([free], 3, 0, null), free);
  });
});

describe('Tank hit zones', () => {
  it('tells tracks, crew and armor apart on an A7V', () => {
    const zones = W.hitZones('ger', 'combatTank', [{ x: 1.05, w: 0.5, pts: [[-3, 0.05], [3, 0.05], [3, 0.85], [-3, 0.85]] }]);
    const side = (y, z) => (W.pick(zones, [30, y, z], [-1, 0, 0]) || {}).part;
    assert.equal(side(0.5, 0), 'track');
    assert.equal(side(1.6, 0), 'crew');
    assert.equal(side(3.0, 0), 'crew');
    assert.equal(side(1.8, 2.6), 'hull');
    assert.equal(side(6, 0), undefined);
  });
});
