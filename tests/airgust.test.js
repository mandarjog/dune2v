const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
require(path.join(__dirname, '..', 'js', 'weather.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'airgust.js'));
const { Weather: W, AirGust: A } = globalThis.Dune2;

test('sand driven under the ornithopter rises and settles smoothly through a gust', () => {
  const game = { map: {} };
  const s = W.start(game, 'wind');
  s.peak = 1;
  let prev = A.level(s), top = 0;
  assert.strictEqual(prev, 0);
  for (let i = 0; i < 60 * 20 && s.kind === 'wind'; i++) {
    W.update(game, 1 / 60);
    const k = A.level(s);
    assert.ok(Math.abs(k - prev) < 0.03, `step of ${k - prev} at ${s.t}`);
    top = Math.max(top, k); prev = k;
  }
  assert.ok(top > 0.9);
  assert.strictEqual(A.level(s), 0);
  assert.ok(A.level({ kind: 'wind', wind: 0.9, wet: 1 }) < 0.5);
});

test('calm, rain and sandstorms keep their own look in flight', () => {
  const game = { map: {} };
  assert.strictEqual(A.level(W.forGame(game)), 0);
  assert.strictEqual(A.level(null), 0);
  for (const kind of ['storm', 'rain']) {
    const s = W.start(game, kind);
    for (let i = 0; i < 4 * 70 && s.kind === kind; i++) {
      W.update(game, 0.25);
      assert.strictEqual(A.level(s), 0);
    }
  }
});

test('outside a flight the shared gusts are left alone', () => {
  assert.strictEqual(A.update({ kind: 'wind', wind: 1 }, { x: 0, y: 40, z: 0 }, true, 0.016), 0);
  assert.strictEqual(A.update({ kind: 'wind', wind: 1 }, { x: 0, y: 3, z: 0 }, false, 0.016), 0);
  A.hide(); A.leave();
});

test('open sand and crests give up the most, rock little and cliffs none', () => {
  const sand = A.supply(-2, 0, 0, 0), crest = A.supply(-2, 0, 0, 1), scree = A.supply(-2, 1, 0, 0), rock = A.supply(1, 0, 0, 0);
  assert.ok(crest > sand && sand > scree && scree > rock && rock > 0);
  assert.strictEqual(A.supply(-2, 0, 1, 0), 0);
  let prev = A.supply(-2, 0, 0, 0);
  for (let g = -2; g <= 2; g += 0.05) { const v = A.supply(g, 0, 0, 0); assert.ok(Math.abs(v - prev) < 0.08); prev = v; }
});

test('the reach of blown sand grows smoothly with height and stays inside its carpet', () => {
  let prev = A.reach(0);
  for (let h = 1; h <= 300; h++) {
    const r = A.reach(h);
    assert.ok(r >= prev && r - prev < 3 && r < 360);
    assert.ok(A.ahead(h) < r);
    prev = r;
  }
  assert.ok(A.reach(20) > 150);
});

test('no sand blows through buildings', () => {
  const map = { width: 20, height: 20 };
  const m = A.clearings(map, [{ type: 'refinery', hp: 10, tileX: 5, tileY: 5, tileW: 3, tileH: 2 }, { type: 'silo', hp: 0, tileX: 15, tileY: 15, tileW: 1, tileH: 1 }]);
  const at = (x, y) => m[y * 40 + x];
  assert.strictEqual(at(12, 11), 0);
  assert.ok(at(16, 11) > 0 && at(16, 11) < at(17, 11) && at(17, 11) < 255);
  assert.strictEqual(at(25, 11), 255);
  assert.strictEqual(at(30, 30), 255);
});

test('the texture of blown sand is present and credited', () => {
  const dir = path.join(__dirname, '..', 'assets', 'fp');
  assert.ok(fs.statSync(path.join(dir, 'gust_air.jpg')).size < 1e6);
  assert.ok(fs.readFileSync(path.join(dir, 'CREDITS.md'), 'utf8').includes('gust_air.jpg'));
});
