const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '..', 'js', 'fp', 'downpour.js'));
const P = globalThis.Dune2.FPDownpour;

test('rain layers nest from a far veil beyond 100 m to a few drops near the eye', () => {
  const L = P.LAYERS;
  assert.ok(L[0].box[0] * (0.5 + L[0].ahead) > 150);
  for (let i = 1; i < L.length; i++) {
    assert.ok(L[i].box[0] < L[i - 1].box[0]);
    // Each layer is fully in before the one inside it ends.
    assert.ok(L[i - 1].fade[1] <= L[i].box[0] * (0.5 + L[i].ahead) * 1.5 && L[i - 1].fade[0] < L[i].box[0] * (0.5 + L[i].ahead));
    assert.ok(L[i].fade[0] < L[i - 1].fade[0]);
  }
  // Far drops are fainter than those in the body of the shower.
  assert.ok(L[0].alpha < L[1].alpha && L[1].alpha < L[2].alpha);
});

test('every drop belongs to one layer and the drops are the same each time', () => {
  const s = P.seeds(), n = P.LAYERS.reduce((a, l) => a + l.n, 0);
  assert.strictEqual(s.length, n * 4);
  const count = P.LAYERS.map(() => 0);
  for (let i = 3; i < s.length; i += 4) count[Math.floor(s[i])]++;
  assert.deepStrictEqual(count, P.LAYERS.map((l) => l.n));
  assert.deepStrictEqual(P.seeds().slice(0, 64), s.slice(0, 64));
});

test('soaked ground is drawn only in the tank view frame', () => {
  assert.match(P.soakBody, /gSun\.w > 0\.0 && uSoak\.x > 0\.0/);
  assert.match(P.soakLight, /if \(soakOn > 0\.0\)/);
});
