'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'column.js'));
const D = globalThis.Dune2, A = D.FPColumn;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function world(dist, budget = 1, k = 0.9) {
  A.reseed(7);
  const out = [], wind = { x: 3, z: 0 };
  const S = A.create({ wind, budget: () => budget, out });
  const eye = { x: 0, y: 3, z: -dist };
  const r = { out: 0, v: { obj: { position: { x: 0, y: 0, z: 0 } } }, spots: [{ x: 0, y: 2, z: 1 }, { x: 0.5, y: 1.8, z: -1 }] };
  let emit = 0, on = true;
  const w = { S, out, eye, r, k, stop() { on = false; } };
  w.run = (secs, fps = 30) => {
    for (let i = 0; i < Math.round(secs * fps); i++) {
      const far = Math.hypot(eye.x, eye.z);
      // Fed as js/fp/view.js feeds fx.burn.
      if (on && (emit -= 1 / fps) <= 0) { emit = far < 120 ? 0.16 + (1 - w.k) * 0.2 : 0.4; S.feed(r, 0, 2, 1, w.k, 0, far, null); }
      out.length = 0; S.update(1 / fps, eye);
    }
  };
  w.col = () => S.cols.get(r);
  w.depth = () => out.reduce((s, c) => s - Math.log(1 - Math.min(0.99, c.a)) * c.size * c.size * c.len, 0);
  return w;
}

describe('unbroken wreck smoke columns', () => {
  it('loads before the effects, draws first and only in the tank view', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/column.js');
    assert.ok(at > 0 && at < html.indexOf('js/fp/effects.js'));
    const src = read('js/fp/effects.js');
    assert.ok(src.includes("void main() {${COLUMN ? COLUMN.VERT : ''}"));
    assert.ok(src.includes("void main() {${COLUMN ? COLUMN.FRAG : ''}"));
    assert.match(src, /columnOn = \(\) => !!columns && !COLUMN\.off && closeUp\(\)/);
    assert.match(src, /if \(joined\) col\.only = 2;/);
    assert.match(src, /if \(p\.only && rich/);
  });

  for (const [dist, budget, k] of [[30, 1, 0.9], [80, 0.2, 0.9], [150, 0.2, 0.9], [250, 0.2, 0.6], [100, 0.5, 0.3]]) {
    it(`stays one connected plume at ${dist} m, budget ${budget}, heat ${k}`, () => {
      const w = world(dist, budget, k);
      w.run(12);
      const N = w.col().nodes;
      assert.ok(N.length > 12, 'parcels ' + N.length);
      const shown = w.out.filter((c) => c.a > 0.05);
      for (let i = 1; i < shown.length; i++) {
        const a = shown[i - 1], b = shown[i];
        const gap = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        assert.ok(gap < 0.4 * (a.size * a.len + b.size * b.len), `gap ${gap} at ${a.y}`);
      }
      const top = N[0], foot = N[N.length - 1];
      assert.ok(top.x > foot.x + 1, 'leans downwind');
      assert.ok(top.s1 > foot.s0 * 3);
      for (const c of w.out) for (const f of ['x', 'y', 'z', 'a', 'size', 'len', 'ax', 'ay', 'az', 'key', 'hot', 'r']) assert.ok(Number.isFinite(c[f]), f);
    });
  }

  it('widens with height and frays away at the top', () => {
    const w = world(200, 0.3);
    w.run(12);
    const old = w.out[0], mid = w.out[w.out.length >> 1], young = w.out[w.out.length - 1];
    assert.ok(mid.size > young.size * 1.5 && old.size > mid.size);
    assert.ok(old.fray > 0.7 && mid.fray < 0.5 && young.fray === 0);
    assert.ok(old.a < mid.a);
    assert.ok(old.y > 30 && old.y < 60, 'height ' + old.y);
  });

  it('keeps the plain shape up close and carries less smoke in a crowd', () => {
    const near = world(25, 1), busy = world(25, 0.2);
    near.run(12); busy.run(12);
    assert.ok(near.out.every((c) => c.join === 0));
    assert.ok(busy.out.every((c) => c.join === 1));
    assert.ok(busy.depth() < near.depth() * 0.9);
    assert.ok(A.plainRate(1, 200, 3, 0.2) < 1 && A.plainRate(1, 30, 3, 1) > 5);
  });

  it('changes smoothly as the eye moves from far to near', () => {
    const w = world(160, 0.6);
    w.run(10);
    const seen = new Map();
    for (let i = 0; i < 300; i++) {
      w.eye.z += 0.45;
      w.run(1 / 30);
      for (const c of w.out) {
        const p = seen.get(c.id);
        if (p) assert.ok(Math.abs(c.a - p.a) < 0.08 && Math.abs(c.len - p.len) < 0.15, `jump ${p.a}->${c.a} ${p.len}->${c.len}`);
        seen.set(c.id, { a: c.a, len: c.len });
      }
    }
  });

  it('drifts away once the wreck is gone and holds to its budget', () => {
    const w = world(100);
    w.run(3);
    w.r.out = 1; w.stop();
    w.run(1);
    assert.ok(w.out.length > 0);
    w.run(12);
    assert.equal(w.S.busy, false); assert.equal(w.S.count, 0);
    const many = Array.from({ length: 40 }, (_, i) => ({ out: 0, spots: [{ x: i * 10, y: 2, z: 0 }, { x: i * 10, y: 2, z: 1 }] }));
    for (let i = 0; i < 300; i++) { for (const r of many) w.S.feed(r, r.spots[0].x, 2, 0, 1, 0, 50, null); w.out.length = 0; w.S.update(1 / 30, w.eye); }
    assert.ok(w.S.count <= A.MOST + 3);
    w.S.clear();
    assert.equal(w.S.count, 0);
  });
});
