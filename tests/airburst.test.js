'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'airburst.js'));
const B = D.FPAirBurst;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const eye = { x: 0, y: 25, z: -60 };

function system(bed = 'sand', o = {}) {
  const host = Object.assign({ wind: { x: 2, z: 0 }, budget: () => 1, dust: [0.75, 0.52, 0.32], groundAt: () => 0, sunDir: { x: 0.8, y: 0.5, z: 0.3 }, sun: { x: 0.68 }, bed: () => bed }, o);
  const S = B.create(host), out = [];
  B.reseed(11);
  const run = (secs) => { for (let i = 0; i < Math.round(secs * 30); i++) { out.length = 0; S.update(1 / 30, eye, out); } return out; };
  const of = (k) => S.list.filter((p) => p.kind === k);
  return { S, run, of, out };
}
const mean = (L, f) => L.reduce((a, p) => a + f(p), 0) / L.length;

describe('shells bursting in the ground seen from the ornithopter', () => {
  it('loads before the effects and is used only in flight', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/airburst.js');
    assert.ok(at > html.indexOf('js/fp/airdust.js') && at < html.indexOf('js/fp/effects.js'));
    const src = read('js/fp/effects.js');
    assert.ok(src.indexOf('BURST.VERT') < src.indexOf('SPICE.VERT') && src.indexOf('BURST.FRAG') < src.indexOf('SPICE.FRAG'));
    assert.ok(B.VERT.includes('iD.x < -10.5') && B.FRAG.includes('vD.x < -10.5'));
    assert.match(src, /airBurst && !lane && kind !== 'bullet' && hit !== 'armor' && !BURST\.off && airGunOn\(\)/);
    assert.match(src, /airBurst\.busy && smoke\.gun && K\.air && !K\.on/);
    assert.match(src, /else airBurst\.clear\(\);/);
    assert.match(src, /if \(airBurst\) airBurst\.clear\(\);/);
    for (const f of ['js/fp/view.js', 'js/fp/command.js']) assert.ok(!read(f).includes('FPAirBurst'));
  });

  it('burns briefly, throws earth up and settles near the crater', () => {
    const { S, run, of } = system();
    assert.ok(S.burst(0, 0, 0, 1, eye));
    run(0.1);
    assert.ok(of(B.FIRE).some((p) => p.heat > 0.5), 'a flash');
    run(0.7);
    assert.ok(of(B.FIRE).every((p) => p.heat === 0), 'the flash is over within a second');
    const E = of(B.EARTH), top = Math.max(...E.map((p) => p.y)), h1 = mean(E, (p) => p.y);
    assert.ok(top > 4 && top < 14, 'thrown up ' + top);
    assert.ok(Math.min(...E.map((p) => p.y)) < 2, 'still joined to the ground');
    run(1.7);
    const L = of(B.EARTH);
    assert.ok(L.length > 3);
    assert.ok(mean(L, (p) => p.y) < h1 + 0.8, 'dust does not climb away');
    assert.ok(Math.min(...L.map((p) => p.y - p.W)) < 0.5, 'dust still touches the ground');
    assert.ok(mean(L, (p) => p.x) > 0.5, 'drifts downwind');
    run(6);
    assert.equal(S.busy, false);
  });

  it('answers each ground in its own way', () => {
    const look = (bed) => { const w = system(bed); w.S.burst(0, 0, 0, 1, eye); const E = w.of(B.EARTH); return { c: E[0].c1, clods: w.of(B.CLOD).length, up: Math.max(...E.map((p) => p.vy / p.k)), burn: E[0].H.burn }; };
    const sand = look('sand'), spice = look('spice'), rock = look('bedrock'), gravel = look('pebbles');
    assert.ok(spice.c[0] / spice.c[1] > sand.c[0] / sand.c[1] * 1.2, 'spice reddens the dust');
    assert.equal(sand.clods, 0);
    assert.ok(gravel.clods > 0 && rock.clods > 0);
    assert.ok(rock.up < sand.up * 0.9 && rock.burn > sand.burn);
    assert.ok(rock.c[0] / rock.c[2] < sand.c[0] / sand.c[2], 'rock dust is greyer');
  });

  it('scales with the shell', () => {
    const size = (s) => { const w = system(); w.S.burst(0, 0, 0, s, eye); return Math.max(...w.of(B.EARTH).map((p) => p.vy / p.k)); };
    assert.ok(size(0.55) < size(1) && size(1) < size(1.5));
  });

  it('thins in a barrage and never passes its cap', () => {
    const { S, run } = system('pebbles');
    S.burst(0, 0, 0, 1.5, eye);
    const one = S.list.length;
    for (let i = 0; i < 12; i++) S.burst(i * 5, 0, 0, 1.5, eye);
    const n = S.list.length; S.burst(0, 0, 9, 1.5, eye);
    assert.ok(S.list.length - n < one);
    for (let i = 0; i < 100; i++) S.burst(i, 0, 0, 1.5, eye);
    assert.ok(S.list.length <= B.MAX);
    assert.ok(S.stats.refused > 0, 'past the cap the plain burst stands');
    run(0.5); S.clear();
    assert.equal(S.list.length, 0);
    assert.equal(S.burst(NaN, 0, 0, 1, eye), false);
  });

  it('keeps a barrage on one spot open', () => {
    const { S, run, of } = system();
    S.burst(0, 0, 0, 1, eye);
    assert.equal(of(B.EARTH)[0].H.room, 1, 'a lone burst is whole');
    for (let i = 0; i < 8; i++) { run(0.2); S.burst(i, 0, 0, 1, eye); }
    const last = S.list[S.list.length - 1].H.room;
    assert.ok(last < 0.6 && last > 0.15, 'crowded ' + last);
    S.burst(120, 0, 0, 1, eye);
    assert.ok(S.list[S.list.length - 1].H.room > 0.85, 'one far off is nearly whole');
    run(5); S.burst(0, 0, 0, 1, eye);
    assert.equal(S.list[S.list.length - 1].H.room, 1, 'and again once the spot has cleared');
  });

  it('draws no shared dice and writes finite instances that fade in and out', () => {
    const { S, out } = system('bedrock');
    const was = Math.random; let used = 0;
    Math.random = () => { used++; return was(); };
    try { S.burst(0, 0, 0, 1, eye); } finally { Math.random = was; }
    assert.equal(used, 0);
    const A = {}; for (const k of ['iPos', 'iCol', 'iA', 'iB', 'iC', 'iD', 'iE']) A[k] = new Float32Array(4).fill(NaN);
    const seen = new Map();
    for (let i = 0; i < 240; i++) {
      out.length = 0; S.update(1 / 30, eye, out);
      for (const p of out) {
        assert.ok(p.fuel && p.aloft && p.airBurst && p.key >= 0);
        B.put(p, 0, A);
        for (const k in A) for (let j = 0; j < (k === 'iPos' ? 3 : 4); j++) assert.ok(Number.isFinite(A[k][j]), k);
        if (p.kind === B.EARTH) {
          const prev = seen.has(p) ? seen.get(p) : 0;
          assert.ok(p.a - prev < 0.8 && prev - p.a < 0.3, 'no popping');
          seen.set(p, p.a);
        }
      }
    }
  });
});
