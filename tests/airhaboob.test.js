const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
require(path.join(__dirname, '..', 'js', 'fp', 'haboob.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'airhaboob.js'));
const A = globalThis.Dune2.FPAirHaboob, H = globalThis.Dune2.FPHaboob;

test('dust around the ornithopter builds up with distance and leaves the craft clear', () => {
  assert.strictEqual(A.coverAt(25, 26, 0), 0);
  const near = (d, lo, hi) => assert.ok(A.coverAt(d, 26, 0) > lo && A.coverAt(d, 26, 0) < hi, d + ' m: ' + A.coverAt(d, 26, 0));
  near(60, 0.1, 0.3); near(100, 0.3, 0.5); near(150, 0.48, 0.68); near(320, 0.85, 0.99);
});

test('dust and grains thin as the craft climbs', () => {
  assert.ok(A.thick(200, 200) < A.thick(80, 80) && A.thick(80, 80) < A.thick(10, 10));
  assert.ok(A.coverAt(150, 200) < 0.6 * A.coverAt(150, 20));
  // The mean along a slanted ray lies between its ends and does not depend on direction.
  const m = A.thick(0, 150);
  assert.ok(m < A.thick(0, 0) && m > A.thick(150, 150));
  assert.ok(Math.abs(m - A.thick(150, 0)) < 1e-9);
  assert.strictEqual(A.grains(15), 1);
  assert.ok(A.grains(250) > 0.2 && A.grains(250) < 0.5);
});

test('near shells hand their dust outward gradually, innermost first', () => {
  let prev = A.fold(0);
  assert.deepStrictEqual(prev, [0, 0, 0]);
  for (let h = 1; h <= 400; h++) {
    const f = A.fold(h);
    assert.ok(f[0] <= f[1] && f[1] <= f[2]);
    f.forEach((v, i) => assert.ok(v >= prev[i] && v - prev[i] < 0.05));
    prev = f;
  }
  assert.deepStrictEqual(prev, [1, 1, 1]);
});

test('the flight dust leaves wind alone and stands aside without its textures', () => {
  assert.strictEqual(A.share(0), 0);
  assert.strictEqual(A.share(undefined), 0);
  assert.strictEqual(A.share(1), 1);
  assert.strictEqual(H.textures(), null);
});
