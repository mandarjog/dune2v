'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'plume.js'));
const A = globalThis.Dune2.FPPlume;

const eye = { x: 0, y: 3, z: -30 };

function tank(x = 0, z = 0, hull = []) {
  const obj = { position: { x, y: 0, z }, rotation: { y: 0 }, userData: { len: 7, height: 3 } };
  const W = { obj, R: { gear: [], hull } };
  obj.wounds = W;
  return { W, obj, v: { obj, info: obj.userData }, k: 0.5, speed: 0 };
}

function system(wind = { x: 3, z: 0 }) {
  A.reseed(11);
  const out = [];
  const S = A.create({ wind, budget: () => 1, out });
  const tanks = [];
  const run = (secs) => {
    for (let i = 0; i < Math.round(secs * 30); i++) {
      for (const t of tanks) { t.obj.position.x += t.speed / 30; if (t.obj.wounds) S.feed(t.W, t.v, t.k); }
      out.length = 0;
      S.update(1 / 30, eye);
    }
  };
  const add = (k, t = tank()) => { t.k = k; tanks.push(t); return t; };
  return { S, out, run, add, smoke: () => out.filter((c) => !c.fire), fire: () => out.filter((c) => c.fire) };
}

describe('smoke and fire from damaged tanks', () => {
  it('loads before the effects that draw it', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const at = html.indexOf('js/fp/plume.js');
    assert.ok(at > html.indexOf('js/fp/fuelfire.js') && at < html.indexOf('js/fp/effects.js'));
    for (const m of ['smoke', 'fire']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'fp', `plume_${m}.jpg`)));
  });

  it('thickens and darkens with damage and burns only near destruction', () => {
    const [a, b, c] = [0.1, 0.5, 0.95].map((k) => A.look(k, 1));
    assert.ok(a.tau < b.tau && b.tau < c.tau);
    assert.ok(a.w1 < b.w1 && b.w1 < c.w1);
    assert.ok(a.c0 > b.c0 && b.c0 > c.c0);
    assert.ok(c.c0 < 0.05 && a.c0 > 0.3);
    assert.equal(b.fire, 0);
    assert.ok(c.fire > 0.9);
    const X = system(); X.add(0.5); X.run(2);
    assert.ok(X.smoke().length > 5);
    assert.equal(X.fire().length, 0);
  });

  it('is narrow at the source, widens and drifts downwind', () => {
    const X = system(); X.add(0.8); X.run(6);
    const N = X.S.plumes[0].nodes, old = N[0], young = N[N.length - 1];
    assert.ok(old.w > young.w * 3);
    assert.ok(old.x - young.x > 3);
    assert.ok(old.y > young.y + 5);
  });

  it('leaves an unbroken trail behind a fast tank', () => {
    const X = system(); const t = X.add(0.4); t.speed = 12; X.run(3);
    const N = X.S.plumes[0].nodes.filter((q) => q.age < q.life * 0.3);
    assert.ok(N.length > 5);
    for (let i = 1; i < N.length; i++) {
      const p = N[i - 1], q = N[i];
      const gap = Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
      // The visible body of a billow reaches about 0.55 of its card's half length.
      assert.ok(gap < (p.c.L + q.c.L) * 0.55, `gap ${gap}`);
    }
  });

  it('burns at the deck and the breach and lights the smoke above', () => {
    const X = system();
    X.add(0.95, tank(0, 0, [{ h: 0, s: 2, p: [0, 1.5, -3], deep: 1 }]));
    X.run(3);
    assert.equal(X.S.plumes.length, 2);
    assert.ok(X.fire().length >= 4);
    const lit = X.smoke().filter((c) => c.glow > 0.1);
    assert.ok(lit.length > 0 && lit.every((c) => c.y < 10));
    const arr = { iPos: new Float32Array(3) };
    for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iCol']) arr[k] = new Float32Array(4);
    for (const c of X.out) {
      A.put(c, 0, arr);
      for (const k in arr) assert.ok(arr[k].every(Number.isFinite), k);
      assert.ok(c.key >= 0 && arr.iD[0] < -3.5);
    }
  });

  it('shares its budget among many tanks', () => {
    const one = system(); one.add(0.9); one.run(6);
    const many = system();
    for (let i = 0; i < 60; i++) many.add(0.9, tank((i % 10) * 10 - 50, Math.floor(i / 10) * 10));
    many.run(6);
    assert.ok(many.S.count <= A.MOST + 10);
    assert.ok(many.S.count / 60 < one.S.count * 0.6);
  });

  it('dies away on repair and when the tank is gone', () => {
    const X = system(); const t = X.add(0.9); X.run(2);
    t.k = 0; X.run(8);
    assert.equal(X.out.length, 0);
    t.k = 0.9; X.run(1);
    assert.ok(X.out.length > 0, 'smokes again after new damage');
    t.obj.wounds = null; X.run(8);
    assert.equal(X.out.length, 0);
    assert.equal(X.S.busy, false);
  });
});
