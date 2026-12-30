'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'airdust.js'));
const D = globalThis.Dune2;
const A = D.AirDust;

function rig(kind = () => 'sand', wind = { x: 0, z: 0 }) {
  A.reseed(5);
  const S = A.create({ wind, budget: () => 1, dust: [0.75, 0.52, 0.32], groundAt: () => 0, kindAt: kind });
  const out = [], eye = { x: 200, y: 40, z: 140 }, tanks = [];
  const add = (x = 150, z = 200, speed = 7) => { const t = { v: { info: { len: 8, half: 2.7, tread: 1.3 }, obj: { visible: true } }, x, z, speed }; tanks.push(t); return t; };
  const run = (sec) => {
    for (let i = 0; i < Math.round(sec * 30); i++) {
      for (const t of tanks) { t.x += t.speed / 30; if (!t.gone) S.feed(t.v, t.x, 0, t.z, 1, 0, t.speed, t.speed / 7); }
      out.length = 0; S.update(1 / 30, eye, out);
    }
  };
  const mass = () => out.reduce((s, c) => s + c.a * c.L * c.W, 0);
  return { S, out, add, run, mass, eye };
}

describe('dust trails seen from the ornithopter', () => {
  it('loads before the effects that draw it and is hooked into flight', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const at = html.indexOf('js/fp/airdust.js');
    assert.ok(at > html.indexOf('js/fp/plume.js') && at < html.indexOf('js/fp/effects.js'));
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'fp', 'dust_field.jpg')));
    const fly = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'flyover.js'), 'utf8');
    assert.ok(fly.includes('D.AirDust.enter(') && fly.includes('D.AirDust.leave()'));
  });

  it('lays one unbroken trail that widens, thins and settles', () => {
    const R = rig(); const t = R.add(); R.run(6);
    const N = R.S.trails.get(t.v).nodes;
    assert.ok(N.length > 8);
    for (let i = 1; i < N.length; i++) {
      const a = N[i - 1].c, b = N[i].c;
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < a.L + b.L, 'billows overlap');
    }
    const old = N[2], young = N[N.length - 2];
    assert.ok(old.w > young.w * 1.5);
    assert.ok(N[0].a < N[Math.floor(N.length / 2)].a);
    t.speed = 0; R.run(A.T.life * 1.3);
    assert.equal(R.out.length, 0);
  });

  it('drifts with the wind', () => {
    const R = rig(undefined, { x: 0, z: 4 }); const t = R.add(); R.run(4);
    const N = R.S.trails.get(t.v).nodes;
    assert.ok(N[0].z > 204);
  });

  it('takes its colour and amount from the ground, and none from concrete', () => {
    const of = (k) => { const R = rig(() => k); R.add(); R.run(4); return R; };
    const sand = of('sand'), spice = of('spice'), gravel = of('pebbles'), rock = of('bedrock');
    const red = (R) => R.out[0].r / R.out[0].g;
    assert.ok(red(spice) > red(sand) * 1.15);
    assert.ok(red(gravel) < red(sand));
    assert.ok(gravel.mass() < sand.mass() && rock.mass() < gravel.mass());
    assert.equal(of('paved').out.length, 0);
  });

  it('reads the ground from the map', () => {
    const T = D.config.terrain, map = { width: 4, height: 4, tiles: new Uint8Array(16).fill(T.SAND), spiceAmount: new Float32Array(16) };
    map.spiceAmount[1] = 400; map.tiles[2] = T.ROCK;
    const g = { map }, flat = { surfaceAt: () => 'sand' };
    assert.equal(A.groundOf(g, flat, 5, 5), 'sand');
    assert.equal(A.groundOf(g, flat, 15, 5), 'spice');
    assert.equal(A.groundOf(g, flat, 25, 5), 'pebbles');
    assert.equal(A.groundOf(g, { surfaceAt: () => 'bedrock' }, 25, 5), 'bedrock');
    assert.equal(A.groundOf(g, flat, 25, 5, new Set([2 * 4096])), 'paved');
  });

  it('raises nothing for tanks that are not drawn or stand still', () => {
    const R = rig(); const a = R.add(), b = R.add(150, 220, 0), c = R.add(150, 240);
    a.v.obj.visible = false; c.v.aloft = true; R.run(3);
    assert.equal(R.out.length, 0);
    assert.equal(b.speed, 0);
  });

  it('budgets trails and thins them in a crowd', () => {
    const one = rig(); one.add(); one.run(5);
    const R = rig(); for (let i = 0; i < 60; i++) R.add(100 + (i % 6) * 30, 150 + Math.floor(i / 6) * 12);
    R.run(5);
    assert.equal(R.S.live, A.TRAILS);
    assert.ok(R.S.share < 0.8);
    assert.ok(R.out.length <= A.MOST);
    assert.ok(R.mass() < one.mass() * A.TRAILS * 0.8);
    assert.equal(A.crowd(3), 1);
  });

  it('writes finite cards that face the eye, also seen end on', () => {
    const R = rig(); R.add(); R.eye.x = 100; R.eye.y = 3; R.eye.z = 200; R.run(4);
    const B = { iPos: new Float32Array(3) }; for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iCol']) B[k] = new Float32Array(4);
    assert.ok(R.out.length > 0);
    for (const c of R.out) {
      A.put(c, 0, B);
      for (const k in B) for (const x of B[k]) assert.ok(Number.isFinite(x));
      const n = [c.ay * c.sz - c.az * c.sy, c.az * c.sx - c.ax * c.sz, c.ax * c.sy - c.ay * c.sx];
      assert.ok(n[0] * (R.eye.x - c.x) + n[1] * (R.eye.y - c.y) + n[2] * (R.eye.z - c.z) > 0);
      assert.ok(c.key >= 0 && c.aloft && c.fuel);
    }
  });

  it('hands the effects back on landing', () => {
    let host;
    const fx = { dustColor: [1, 1, 1], airDust(h) { if (h === undefined) return true; host = h; if (h) { h.wind = { x: 0, z: 0 }; h.budget = () => 1; } return true; } };
    A.enter(null, { fx, terrain: { heightAt: () => 0, surfaceAt: () => 'sand' } });
    assert.ok(host);
    const v = { info: { len: 8 } };
    for (let i = 0; i < 60; i++) { A.feed(v, i * 0.3, 0, 0, 1, 0, 9, 1); host.update(1 / 30, { x: 0, y: 30, z: 30 }, []); }
    assert.ok(A.stats().cards > 0);
    const into = []; A.plain = true; host.update(1 / 30, { x: 0, y: 30, z: 30 }, into); A.plain = false;
    assert.equal(into.length, 0); assert.ok(host.old);
    A.leave();
    assert.equal(host, null);
    assert.equal(A.feed(v, 0, 0, 0, 1, 0, 9, 1), false);
  });
});
