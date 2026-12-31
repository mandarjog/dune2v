const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
require(path.join(__dirname, '..', 'js', 'weather.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'gust.js'));
const { Weather: W, FPGust: Gust } = globalThis.Dune2;

test('blown sand rises and settles smoothly through a gust', () => {
  const game = { map: {} };
  const s = W.start(game, 'wind');
  s.peak = 1;
  let prev = Gust.level(s), top = 0;
  assert.strictEqual(prev, 0);
  for (let i = 0; i < 60 * 20 && s.kind === 'wind'; i++) {
    W.update(game, 1 / 60);
    const k = Gust.level(s);
    assert.ok(Math.abs(k - prev) < 0.03, `step of ${k - prev} at ${s.t}`);
    top = Math.max(top, k); prev = k;
  }
  assert.ok(top > 0.9);
  assert.strictEqual(s.kind, 'calm');
  assert.strictEqual(Gust.level(s), 0);
});

test('calm, rain and sandstorms, including the wind ahead of a storm, are left alone', () => {
  const game = { map: {} };
  assert.strictEqual(Gust.level(W.forGame(game)), 0);
  assert.strictEqual(Gust.level(null), 0);
  for (const kind of ['storm', 'rain']) {
    W.hold(game, 'wind');
    assert.ok(Gust.level(W.forGame(game)) > 0.5);
    const s = W.start(game, kind);
    let windy = 0;
    for (let i = 0; i < 4 * 70 && s.kind === kind; i++) {
      W.update(game, 0.25);
      windy = Math.max(windy, s.wind);
      assert.strictEqual(Gust.level(s), 0);
    }
    assert.ok(windy > 0.3);
  }
});

test('sand runs thickest over open sand and crests, thinner over rock and damp ground', () => {
  assert.strictEqual(Gust.supply('sand'), 1);
  assert.ok(Gust.supply('soil') < 1 && Gust.supply('pebbles') < Gust.supply('soil') && Gust.supply('bedrock') < Gust.supply('pebbles'));
  assert.ok(Gust.supply('bedrock') > 0);
  assert.strictEqual(Gust.crest(0), 1);
  assert.ok(Gust.crest(0.3) > 1.1 && Gust.crest(-0.3) < 0.9);
  assert.ok(Gust.crest(50) <= 1.5 && Gust.crest(-50) >= 0.5);
  const s = { kind: 'wind', wind: 0.9 };
  assert.ok(Gust.level({ ...s, wet: 1 }) < Gust.level(s) * 0.5);
});

test('lifted dust is sliced through the middle distance, back to front', () => {
  const A = Gust.ARCS;
  assert.ok(A.length >= 6 && A[0] <= 85 && A[A.length - 1] >= 15);
  for (let i = 1; i < A.length; i++) assert.ok(A[i] < A[i - 1] && A[i - 1] / A[i] < 1.3);
});

test('ordinary gusts keep the earlier, lighter look unless asked for', () => {
  const fs = require('fs'), vm = require('vm');
  const load = (search) => {
    const ctx = { URLSearchParams, location: { search } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'gust.js'), 'utf8'), ctx);
    return ctx.Dune2.FPGust;
  };
  assert.strictEqual(Gust.off, true);
  assert.strictEqual(load('').off, true);
  assert.strictEqual(load('?gust=0').off, true);
  assert.strictEqual(load('?gust=1').off, false);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'weather.js'), 'utf8'), /D\.FPGust && !D\.FPGust\.off \? D\.FPGust\.create\(/);
});
