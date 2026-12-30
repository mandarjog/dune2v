'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

test('the click that enters a vehicle gives no order on the tactical map', () => {
  const g = D.FPControls.mapGate(), e = { detail: 1 };
  g.begin(e, false);
  g.opened(1000);
  assert.equal(g.allows(e, 1000), false);
  assert.equal(g.allows(e, 9000), false);
});

test('the second press of a double click that entered gives no order', () => {
  const g = D.FPControls.mapGate(), e = { detail: 2 };
  g.opened(1000);
  g.begin(e, true);
  assert.equal(g.allows(e, 1200), false);
});

test('a fresh click on the tactical map still gives an order', () => {
  const g = D.FPControls.mapGate(), a = { detail: 1 }, b = { detail: 2 };
  g.opened(1000);
  g.begin(a, true);
  assert.equal(g.allows(a, 1300), true);
  assert.equal(g.allows(a, 1300), false);
  g.begin(b, true);
  assert.equal(g.allows(b, 5000), true);
});
