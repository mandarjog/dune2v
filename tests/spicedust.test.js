'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'spicedust.js'));
const A = globalThis.Dune2.FPSpiceDust;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const TINTS = { sand: [[1, 1, 1], [0.88, 0.85, 0.83]], spice: [[0.98, 0.56, 0.42], [0.95, 0.4, 0.26]] };
const tint = (k) => { const t = (TINTS[k] || TINTS.sand).map((c) => c.map((v, i) => v * [0.75, 0.52, 0.32][i])); return { dust: t[0], dust2: t[0], grain: t[1] }; };

function rig(wind = { x: 0, z: 3 }, kind = 'spice') {
  A.reseed(5);
  const out = [], eye = { x: 200, y: 4.5, z: 170 }, views = new Map();
  const game = { units: [], buildings: [{ id: 9, tileX: 21, tileY: 19, tileW: 3, tileH: 2 }], spiceCap: { player: 1000 }, credits: { player: 0 } };
  const S = A.create({ wind, budget: () => 1, out, tint, groundAt: () => 0, kindAt: () => kind, sun: { x: 0.68 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 } });
  const R = { S, out, eye, game, views, me: null };
  R.add = (x = 200, z = 200, state = 'idle', nation = 'usa') => {
    const u = { id: game.units.length + 1, type: 'harvester', owner: 'player', hp: 100, cargo: 100, cargoMax: 700, harvest: { state, refineryId: 9 } };
    game.units.push(u);
    views.set(u.id, { hull: 0, info: { len: 8, tread: 1.25 }, obj: { visible: true, position: { x, y: 0, z }, userData: { nation } } });
    return u;
  };
  R.run = (sec) => { for (let i = 0; i < Math.round(sec * 30); i++) { S.sync(game, views, 1 / 30, eye, R.me); out.length = 0; if (S.busy) S.update(1 / 30, eye); } };
  R.mass = () => out.reduce((s, c) => s + c.a * c.L * c.W, 0);
  return R;
}

describe('spice dust around working harvesters', () => {
  it('loads after the dust trails and draws only in the tank view', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/spicedust.js');
    assert.ok(at > html.indexOf('js/fp/dusttrail.js') && at < html.indexOf('js/fp/effects.js'));
    assert.ok(read('js/fp/view.js').includes('!cmd && !st.flight && fx.spiceDust'));
    const src = read('js/fp/effects.js');
    assert.ok(src.indexOf('SPICE.VERT') < src.indexOf('COLUMN.VERT') && src.indexOf('SPICE.FRAG') < src.indexOf('COLUMN.FRAG'));
    assert.ok(src.includes('!SPICE.off && trailOn()'));
    assert.ok(A.VERT.includes('iD.x < -9.5') && A.FRAG.includes('vD.x < -9.5'));
  });

  it('eases in when work starts and settles away when it stops', () => {
    const R = rig(), u = R.add();
    R.run(2);
    assert.equal(R.out.length, 0);
    u.harvest.state = 'harvest';
    R.run(0.6); const early = R.mass();
    R.run(6); const full = R.mass();
    assert.ok(early > 0 && early < full * 0.5, `${early} ${full}`);
    assert.ok(R.out.every((c) => c.fuel && c.spice), 'kept out of the inset');
    u.harvest.state = 'moveToRefinery';
    R.run(0.3); assert.ok(R.mass() > full * 0.3, 'does not vanish at once');
    R.run(A.T.life * 1.3);
    assert.equal(R.out.length, 0);
    assert.equal(R.S.busy, false);
  });

  it('shows work already under way at once on entering', () => {
    const R = rig(); R.add(200, 200, 'harvest');
    R.run(0.1);
    assert.ok([...R.S.mills.values()][0].nodes.length > 5);
  });

  it('stays low, draws grit toward the intake and drifts downwind', () => {
    const R = rig(), u = R.add(200, 200, 'harvest');
    R.run(3);
    const M = R.S.mills.get(u.id);
    for (const c of R.out) assert.ok(c.y - c.ground < 3.5, 'low');
    const s = M.streams.find((q) => q.t > 0.35 && q.t < 0.5) || (R.run(0.2), M.streams.find((q) => q.t > 0.3 && q.t < 0.55));
    const gap = () => Math.hypot(s.c.x - (200 + M.bow - 0.6), s.c.z - 200);
    const g0 = gap(); R.run(0.3);
    assert.ok(gap() < g0, 'drawn inward');
    assert.ok(R.out.some((c) => c.grit > 0));
    assert.ok(M.nodes[0].z > 204, 'downwind');
    assert.ok(M.nodes[0].w > M.nodes[M.nodes.length - 1].w);
  });

  it('takes the colour of the spice around it', () => {
    const red = (kind) => { const R = rig(undefined, kind); R.add(200, 200, 'harvest'); R.run(2); return R.out[0].r / R.out[0].g; };
    assert.ok(red('spice') > red('sand') && red('sand') > 0.75 / 0.52);
  });

  it('spills briefly while unloading, unless the silos are full', () => {
    const R = rig(), u = R.add();
    R.run(2);
    R.game.credits.player = 1000; u.harvest.state = 'unload';
    R.run(1); assert.equal(R.out.length, 0);
    R.game.credits.player = 0;
    R.run(1.5); assert.ok(R.out.length > 3);
    assert.ok(R.out.every((c) => c.x > 200), 'on the side facing the refinery');
    u.harvest.state = 'moveToSpice';
    R.run(5); assert.equal(R.out.length, 0);
  });

  it('keeps the piloted harvester clear', () => {
    const R = rig(), u = R.add(200, 200, 'harvest');
    R.me = u; R.run(2); assert.equal(R.out.length, 0);
    R.me = null; R.run(3); assert.ok(R.out.length > 0);
    R.me = u; u.pilot = {}; R.run(1); assert.equal(R.out.length, 0);
  });

  it('holds to its budget and writes finite values for every nation', () => {
    const R = rig();
    for (let i = 0; i < 12; i++) R.add(170 + (i % 6) * 12, 195 + Math.floor(i / 6) * 14, 'harvest', ['usa', 'ger', 'uk', 'other'][i % 4]);
    R.run(4);
    assert.equal(R.S.live, A.MANY);
    assert.ok(R.out.length <= A.MOST);
    const B = {}; for (const k of ['iPos', 'iCol', 'iA', 'iB', 'iC', 'iD', 'iE']) B[k] = new Float32Array(R.out.length * 4);
    R.out.forEach((c, i) => A.put(c, i, B));
    for (const k in B) assert.ok(B[k].every(Number.isFinite), k);
    R.S.clear(); assert.equal(R.S.busy, false);
  });

  it('leaves the simulation untouched', () => {
    const R = rig(); R.add(200, 200, 'harvest');
    const was = JSON.stringify(R.game); R.run(3);
    assert.equal(JSON.stringify(R.game), was);
  });
});
