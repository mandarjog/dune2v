const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '..', 'js', 'fp', 'thunder.js'));
const T = globalThis.Dune2.FPThunder;

test('a strike grows one channel from the cloud to below the horizon, with forks', () => {
  for (let i = 1; i <= 60; i++) {
    const g = T.grow(i * 97, 0.45);
    assert.strictEqual(g.paths.filter((p) => p.kind === 0).length, 1);
    assert.ok(g.trunk[0][1] >= 0.45 && g.trunk[g.trunk.length - 1][1] < 0);
    assert.ok(g.paths.length > 10);
    const n = g.paths.reduce((a, p) => a + p.pts.length - 1, 0);
    assert.ok(n < 4000, 'fits the segment buffer: ' + n);
    for (const p of g.paths) for (const [x, y] of p.pts) assert.ok(Number.isFinite(x) && Number.isFinite(y));
  }
});

test('the same strike grows the same way', () => {
  assert.deepStrictEqual(T.grow(5, 0.4).trunk, T.grow(5, 0.4).trunk);
  assert.notDeepStrictEqual(T.grow(5, 0.4).trunk, T.grow(6, 0.4).trunk);
});
