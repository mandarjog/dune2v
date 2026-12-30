'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'airbase.js'));
const D = globalThis.Dune2;
const A = D.AirBase;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

function rig(more = {}) {
  A.reseed(7);
  const game = { units: [], buildings: [], power: { p: { ratio: 1 } }, spiceCap: { p: 1000 }, credits: { p: 100 } };
  const buildings = new Map(), units = new Map();
  const host = Object.assign({ game, buildings, units, wind: { x: 3, z: 0 }, budget: () => 1, sun: { x: 0.68 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 },
    dust: [0.75, 0.52, 0.32], groundAt: () => 0 }, more);
  const S = A.create(host);
  const out = [], eye = { x: 200, y: 40, z: 130 };
  let id = 1;
  const build = (type, tx = 20, ty = 20, queue = 0) => {
    const b = { id: id++, type, owner: 'p', tileX: tx, tileY: ty, tileW: 3, tileH: 2, buildProgress: 1, hp: 100, hpMax: 100, buildQueue: new Array(queue).fill({}) };
    game.buildings.push(b);
    buildings.set(b.id, { obj: { visible: true, position: { x: tx * 10 + 15, y: 0, z: ty * 10 + 10 } } });
    return b;
  };
  const harv = (state = 'harvest', x = 20, y = 20, seen = true) => {
    const u = { id: id++, owner: 'p', x, y, hp: 100, facing: 0, harvest: { state, refineryId: 0 } };
    game.units.push(u);
    units.set(u.id, { u, hull: 0, obj: { visible: seen, position: { x: x * 10, y: 0, z: y * 10 }, scale: { x: 1.1 } } });
    return u;
  };
  const run = (sec) => { for (let i = 0; i < Math.round(sec * 30); i++) { out.length = 0; S.update(1 / 30, eye, out); } };
  const mass = (kind) => out.filter((c) => !kind || (kind === 'dust' ? c.dust : c.stack)).reduce((s, c) => s + c.a * c.L * c.W, 0);
  return { game, S, out, eye, build, harv, run, mass, buildings, units };
}

describe('working bases seen from the ornithopter', () => {
  it('loads right after the tank-view stacks and is hooked into flight only', () => {
    const html = read('index.html');
    assert.match(html, /js\/fp\/stacks\.js"><\/script>\s*<script src="js\/fp\/airbase\.js">/);
    assert.ok(html.indexOf('js/fp/airbase.js') < html.indexOf('js/fp/effects.js'));
    const fly = read('js/fp/flyover.js');
    assert.ok(fly.includes('D.AirBase.enter(') && fly.includes('D.AirBase.leave()'));
    for (const f of ['js/fp/view.js', 'js/fp/command.js']) assert.ok(!read(f).includes('AirBase'));
    assert.match(read('js/fp/effects.js'), /if \(airBase && K\.air && !K\.on && api\.airBase\(\)\)/);
  });

  it('smokes from the first frame and carries the plume downwind', () => {
    const R = rig(); R.build('heavyFactory', 20, 20, 1); R.run(0.1);
    assert.equal(R.S.live, 2);
    assert.ok(R.out.length > 10);
    const S = [...R.S.stacks.values()][0];
    assert.ok(S.nodes[0].x > S.x + 20, 'carried well downwind');
    assert.ok(S.nodes[0].y > S.y);
    for (const c of R.out) assert.ok(c.fuel && c.aloft && c.stack);
  });

  it('follows what the building is doing', () => {
    const of = (q) => { const R = rig(); R.build('heavyFactory', 20, 20, q); R.run(2); return R; };
    const idle = of(0), busy = of(1);
    assert.ok(busy.mass() > idle.mass() * 1.5);
    const g = { power: { p: { ratio: 1 } } }, b = { id: 1, type: 'refinery', owner: 'p', buildProgress: 1, hp: 100, hpMax: 100 };
    assert.equal(A.load(g, b, new Set([1])), 1);
    assert.ok(A.load(g, b, new Set()) < 0.5);
    assert.equal(A.load({ power: { p: { ratio: 0.3 } } }, b, new Set([1])), 0);
    assert.equal(A.load(g, Object.assign({}, b, { hp: 40 }), null), -1);
    assert.equal(A.load(g, Object.assign({}, b, { buildProgress: 0.5 }), null), -1);
    // Coal smoke stays well clear of the black of damage smoke.
    assert.ok(A.look('coal', 1, 1, 1).c0 >= 0.15);
  });

  it('keeps a refinery venting a while after unloading', () => {
    const R = rig(); const b = R.build('refinery'); const u = R.harv('unload', 21, 23); u.harvest.refineryId = b.id;
    R.run(1);
    assert.ok(R.mass('dust') > 0, 'spill at the dock');
    u.harvest.state = 'idle'; R.run(3);
    assert.ok([...R.S.stacks.values()][0].work > 0.8);
    R.run(A.T.hold + 6);
    assert.ok([...R.S.stacks.values()][0].work < 0.3);
  });

  it('raises dust only around a gathering harvester', () => {
    const R = rig(); const u = R.harv('moveToSpice'); R.run(3);
    assert.equal(R.out.length, 0);
    u.harvest.state = 'harvest'; R.run(0.5);
    const early = R.mass('dust'); R.run(8);
    assert.ok(early > 0 && R.mass('dust') > early * 1.5, 'builds up');
    const M = R.S.mills.get(u.id);
    assert.ok(M.nodes[0].x > M.x + 8);
    const c = R.out.find((q) => q.own > 0);
    assert.ok(c.r / c.g > 0.75 / 0.52, 'tinted by spice');
    u.harvest.state = 'moveToRefinery'; R.run(A.T.life * 1.3 + 1);
    assert.equal(R.out.length, 0);
    assert.equal(R.S.mills.size, 0);
    assert.equal(A.phase(R.game, { hp: 1, pilot: {}, harvest: { state: 'harvest' } }), '');
    assert.equal(A.phase({ spiceCap: { p: 10 }, credits: { p: 10 } }, { owner: 'p', hp: 1, harvest: { state: 'unload' } }), '');
  });

  it('has plumes aloft before their source comes into view', () => {
    const R = rig(); const b = R.build('refinery'); R.buildings.get(b.id).obj.visible = false;
    const u = R.harv('idle', 25, 20, false); R.run(3);
    u.harvest.state = 'harvest'; R.run(1);
    assert.equal(R.S.mills.get(u.id).work, 1);
    assert.ok(R.mass('stack') > 0 && R.mass('dust') > 0);
  });

  it('shows nothing for what the player cannot see', () => {
    const R = rig({ seesB: () => false, seesU: () => false }); R.build('refinery'); R.harv(); R.run(2);
    assert.equal(R.out.length, 0);
  });

  it('stays within its budget over a crowded base', () => {
    const R = rig();
    for (let i = 0; i < 12; i++) R.build(i % 2 ? 'refinery' : 'heavyFactory', 10 + (i % 6) * 4, 18 + Math.floor(i / 6) * 4, 1);
    for (let i = 0; i < 10; i++) R.harv('harvest', 12 + i * 2, 28);
    R.run(15);
    assert.equal(R.S.live, A.STACKS);
    assert.equal(R.S.working, A.MILLS);
    assert.ok(R.S.parcels <= A.PARCELS && R.S.cards <= A.CARDS);
    for (const c of R.out) {
      for (const k of ['x', 'y', 'z', 'ax', 'ay', 'az', 'sx', 'sy', 'sz', 'L', 'W', 'a', 'r', 'g', 'b', 'age', 'key', 'pull']) assert.ok(Number.isFinite(c[k]), k);
      assert.ok(c.age >= 0 && c.age <= 1);
      assert.ok(c.stack ? c.a <= A.T.most && c.tear >= 0 && c.tear <= 1 : c.loose >= 0 && c.loose <= 1);
    }
  });

  it('turns every card toward the eye', () => {
    const R = rig(); R.build('heavyFactory', 20, 20, 1); R.harv('harvest', 25, 20);
    for (const e of [[200, 40, 130], [215, 120, 210], [400, 25, 205]]) {
      Object.assign(R.eye, { x: e[0], y: e[1], z: e[2] }); R.run(0.5);
      for (const c of R.out) {
        // Front face: x axis cross y axis.
        const [X, Y] = c.stack ? [[c.sx, c.sy, c.sz], [c.ax, c.ay, c.az]] : [[c.ax, c.ay, c.az], [c.sx, c.sy, c.sz]];
        const n = [X[1] * Y[2] - X[2] * Y[1], X[2] * Y[0] - X[0] * Y[2], X[0] * Y[1] - X[1] * Y[0]];
        assert.ok(n[0] * (e[0] - c.x) + n[1] * (e[1] - c.y) + n[2] * (e[2] - c.z) > 0);
      }
    }
  });

  it('leaves nothing behind after landing', () => {
    const R = rig(); R.build('refinery'); R.harv();
    const had = D.AirDust, sky = D.Weather; D.AirDust = { tex: {}, load() {} }; D.Weather = null;
    let host = null;
    const fx = { airBase(h) { if (h === undefined) return !!host; host = h; if (h) { h.wind = { x: 2, z: 0 }; h.budget = () => 1; } return true; } };
    try {
      A.enter({}, { game: R.game, buildings: R.buildings, units: R.units, fx });
      const into = []; host.update(0.05, R.eye, into);
      assert.ok(into.length > 0 && A.stats().on);
      const H = host; A.leave();
      assert.equal(host, null);
      assert.deepEqual(A.stats(), {});
      into.length = 0; H.update(0.05, R.eye, into);
      assert.equal(into.length, 0);
    } finally { D.AirDust = had; D.Weather = sky; }
  });
});
