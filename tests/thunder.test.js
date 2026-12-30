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

require(path.join(__dirname, '..', 'js', 'fp', 'airthunder.js'));
const A = globalThis.Dune2.FPAirThunder;

test('in flight, near strikes land in front of the ranges and far ones behind them', () => {
  for (const alt of [8, 40, 120, 260]) {
    for (let dist = 350; dist <= 1400; dist += 50) {
      const s = A.site({ dist }, alt, dist);
      assert.strictEqual(s.behind, dist > 980);
      if (!s.behind) {
        assert.ok(s.far > 500 && s.far < 2000);
        // The channel spans from the ground to above the eye.
        assert.ok(s.top * s.S > alt + 0.1 * s.S);
      }
      assert.ok(s.top > 0.1 && s.top <= 0.75);
    }
  }
  assert.ok(A.site({ dist: 500 }, 250, 1).far > A.site({ dist: 500 }, 10, 1).far);
});

test('a flight strike keeps fewer forks, none adrift, and lands on its spot', () => {
  const key = (q) => q[0] + ',' + q[1];
  for (let i = 1; i <= 40; i++) {
    const full = T.grow(i * 97, 0.35), g = A.channel(i * 97, 0.35, true);
    assert.ok(g.paths.length < full.paths.length && g.paths.length > 3);
    assert.strictEqual(g.trunk.find((q) => q[1] <= 0)[0], 0);
    const seen = new Set(g.trunk.map(key));
    for (const p of g.paths.slice(1)) {
      assert.ok(seen.has(key(p.pts[0])), 'fork starts on a kept channel');
      for (const q of p.pts) seen.add(key(q));
    }
  }
});
