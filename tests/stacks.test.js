'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'stacks.js'));
const D = globalThis.Dune2, A = D.FPStacks;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function world(wind = { x: 3, z: 0 }, sun) {
  A.reseed(7);
  const out = [], S = A.create({ wind, budget: () => 1, out, sun });
  const game = { buildings: [], units: [], power: { player: { ratio: 1 } } }, views = new Map();
  const eye = { x: 0, y: 3, z: -80 };
  let id = 1;
  const add = (type, x = 0, z = 0) => {
    const def = D.config.buildings[type];
    const b = { id: id++, type, owner: 'player', tileW: def.tileW, tileH: def.tileH, hp: 100, hpMax: 100, buildProgress: 1, buildQueue: [] };
    game.buildings.push(b);
    views.set(b.id, { obj: { visible: true, position: { x, y: 0, z } } });
    return b;
  };
  const run = (secs, fps = 30) => {
    for (let i = 0; i < Math.round(secs * fps); i++) { S.sync(game, views, 1 / fps, eye); out.length = 0; S.update(1 / fps, eye); }
  };
  const depth = () => out.reduce((s, c) => s + c.a, 0);
  return { S, out, game, views, eye, add, run, depth };
}

describe('smoke from working stacks', () => {
  it('loads before the effects and is fed only from the tank view', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/stacks.js');
    assert.ok(at > html.indexOf('js/fp/plume.js') && at < html.indexOf('js/fp/effects.js'));
    assert.match(read('js/fp/view.js'), /if \(!cmd && !st\.flight && fx\.stacks\) fx\.stacks\(/);
    assert.match(read('js/fp/effects.js'), /stacks\(game, views, dt\) \{ return !!stacks && !D\.FPStacks\.off && plumeOn\(\)/);
  });

  it('leaves from the mouths the models give their stacks', () => {
    const src = read('js/fp/models.js');
    assert.ok(src.includes('smoke.push([-hw * 0.6, base + 12.2, -hd * 0.5])'));
    assert.ok(src.includes('smoke.push([hw * 0.7, base + 10.2, -hd * 0.6])'));
    assert.ok(src.includes('{ x: hw * 0.45, z: -hd * 0.6, r0: 0.8, r1: 0.6, h: 8 }'));
    const [r] = A.mouths('refinery', 3, 2, 1);
    assert.deepEqual([r.at[0], r.at[2]], [-9, -5]);
    assert.ok(Math.abs(r.at[1] - 12.8) < 0.3);
    assert.equal(A.mouths('heavyFactory', 3, 2, 1).length, 2);
    assert.equal(A.mouths('windtrap', 2, 2, 1).length, 0);
  });

  it('is already aloft on arrival, bends downwind and stays connected', () => {
    const w = world();
    w.add('refinery');
    w.run(0.1);
    const S = [...w.S.stacks.values()][0], N = S.nodes;
    assert.ok(N.length > 20 && w.out.length > 12);
    assert.ok(N[0].x - S.x > 8 && N[0].y - S.y > 4 && N[0].y - S.y < 25);
    for (let i = 1; i < N.length; i++) assert.ok(Math.hypot(N[i].x - N[i - 1].x, N[i].y - N[i - 1].y, N[i].z - N[i - 1].z) < N[i].w * 2.5 + 1);
    for (const c of w.out) for (const k of ['x', 'y', 'z', 'a', 'L', 'W', 'ax', 'sx', 'key']) assert.ok(Number.isFinite(c[k]), k);
  });

  it('thickens gradually while a factory builds or a refinery unloads', () => {
    const w = world();
    const f = w.add('heavyFactory'), r = w.add('refinery', 60, 0);
    w.run(2);
    const idle = w.depth();
    f.buildQueue.push({ type: 'combatTank', progress: 0 });
    w.game.units.push({ harvest: { state: 'unload', refineryId: r.id } });
    w.run(1);
    const [S] = w.S.stacks.values();
    assert.ok(S.work > 0.05 && S.work < 0.6);
    w.run(15);
    assert.equal(S.work, 1);
    assert.ok(w.depth() > idle * 1.3);
    assert.equal(A.load(w.game, r, new Set([r.id])), 1);
    w.game.power.player.ratio = 0.3;
    assert.equal(A.load(w.game, f, new Set()), 0);
  });

  it('keeps venting for a while after a harvester has emptied', () => {
    const w = world();
    const r = w.add('refinery');
    w.run(2);
    const h = { state: 'unload', refineryId: r.id };
    w.game.units.push({ harvest: h });
    w.run(2);
    h.state = 'moveToSpice'; h.refineryId = null;
    w.run(2);
    const [S] = w.S.stacks.values();
    assert.equal(S.work, 1);
    w.run(12);
    assert.equal(S.work, 0.1);
  });

  it('draws through a branch of its own ahead of the other smoke', () => {
    const src = read('js/fp/effects.js');
    assert.ok(src.includes("${STACK ? STACK.VERT : ''}${TRAIL ? TRAIL.VERT"));
    assert.ok(src.includes("${STACK ? STACK.FRAG : ''}${TRAIL ? TRAIL.FRAG"));
    assert.ok(src.includes('if (p.stack) { STACK.put(p, m++, arr); continue; }'));
    assert.ok(!read('js/fp/plume.js').includes('stack'));
    const w = world();
    w.add('refinery');
    w.run(1);
    const arr = { iPos: [] };
    for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iCol']) arr[k] = [];
    for (const c of w.out) {
      A.put(c, 0, arr);
      assert.equal(arr.iD[0], -8);
      for (const k in arr) assert.ok(arr[k].every(Number.isFinite), k);
    }
  });

  it('holds pale vapour down under cloud', () => {
    const lit = (x) => { const w = world(undefined, { x }); w.add('refinery'); w.run(1); return w.out[w.out.length - 1].r; };
    assert.ok(lit(0.28) < lit(0.68) * 0.9);
  });

  it('stays lighter than wreck and damage smoke', () => {
    assert.ok(A.look('coal', 1, 1, 1).c0 > 0.15);
    assert.ok(A.look('coal', 1, 1, 1).tau > A.look('coal', 0, 1, 1).tau * 1.8);
    assert.ok(A.look('vapour', 0, 1, 1).c0 > A.look('coal', 0, 1, 1).c0);
  });

  it('dies away without popping when the building burns or falls', () => {
    const w = world();
    const b = w.add('refinery');
    w.run(2);
    const full = w.depth();
    b.hp = 30;
    w.run(0.6);
    assert.ok(w.depth() > full * 0.5);
    w.run(12);
    assert.equal(w.out.length, 0);
    assert.equal(w.S.busy, false);
    assert.equal(w.S.count, 0);
    assert.equal(A.load(w.game, Object.assign({}, b, { hp: 100, buildProgress: 0.5 }), new Set()), -1);
  });

  it('keeps to a budget in a large base and fades out with distance', () => {
    const w = world();
    for (let i = 0; i < 12; i++) w.add('heavyFactory', (i % 4) * 40 - 60, Math.floor(i / 4) * 40).buildQueue.push({});
    w.run(14, 15);
    assert.equal(w.S.live, A.STACKS);
    assert.ok(w.S.count <= A.MOST + 3);
    const v = world();
    v.add('refinery');
    v.run(1);
    const near = v.depth();
    v.eye.z = -A.T.far + 20;
    v.run(0.1);
    assert.ok(v.depth() < near * 0.5);
    v.S.clear();
    assert.equal(v.S.busy, false);
  });
});
