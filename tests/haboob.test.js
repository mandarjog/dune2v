const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '..', 'js', 'fp', 'haboob.js'));
const H = globalThis.Dune2.FPHaboob;

test('the storm is told apart arriving, holding and leaving', () => {
  const s = { t: 7, dur: 50, rise: 10, fall: 10, front: 0.7, hold: null };
  assert.strictEqual(H.phase(s), -1);
  assert.strictEqual(H.phase({ ...s, t: 20, front: 1 }), 0);
  assert.strictEqual(H.phase({ ...s, t: 45, front: 1 }), 1);
  assert.strictEqual(H.phase({ ...s, t: 10, front: 1, hold: 'storm' }), 0);
});

test('the new dust takes over gradually and leaves wind alone', () => {
  assert.strictEqual(H.share(0), 0);
  assert.strictEqual(H.share(undefined), 0);
  assert.strictEqual(H.share(1), 1);
  let prev = 0;
  for (let i = 1; i <= 100; i++) {
    const k = H.share(i / 100);
    assert.ok(k >= prev && k - prev < 0.08);
    prev = k;
  }
});

test('dust builds up gradually with distance', () => {
  const near = (d, lo, hi) => assert.ok(H.coverAt(d) > lo && H.coverAt(d) < hi, d + ' m: ' + H.coverAt(d));
  assert.strictEqual(H.coverAt(5), 0);
  near(30, 0.08, 0.22); near(55, 0.25, 0.45); near(95, 0.5, 0.75); near(140, 0.8, 0.97);
});
