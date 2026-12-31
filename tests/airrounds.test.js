'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['rounds', 'gunfire', 'airguns', 'airrounds']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const A = D.FPAirRounds;

let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
const eye = { x: 0, y: 20, z: -40 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const hull = (id, x, z, r = 0, s = 1) => ({ u: { id, type: 'combatTank', x: x / 10, y: z / 10 }, drive: { x, z }, sx: x, sz: z, info: { len: 7, half: 2, height: 3 },
  obj: { position: { x, y: 0, z }, rotation: { y: r }, scale: { x: s }, userData: {}, visible: true } });
function squad(id, x, z, lie = false) {
  const c = lie ? { name: 'way0', way: true, head: 0.38, hip: 0.16, tip: [0, 0.25, -1.3] } : { name: 'stand', head: 1.5, hip: 0.87, tip: [0, 1.38, -0.95] };
  const S = { mode: 'fight', dead: false, Q: { men: [-1.5, 0, 1.5].map((ox) => ({ ox, oz: 0, dx: 0, dz: 0 })) } };
  S.men = S.Q.men.map((_, i) => ({ i, S, c, u: lie ? 1 : 0, kick: 0, yaw: 0, ex: 0, ez: 0, sx: 0, sz: 0, gy: 0 }));
  return { u: { id, type: 'infantry', x: x / 10, y: z / 10 }, info: { infantry: true }, obj: { position: { x, y: 0, z }, rotation: { y: 0 }, crowd: { s: 1.35, men: [{ k: 1 }, { k: 1 }, { k: 1 }], fight: S } } };
}

function system(list) {
  const U = (value) => ({ value });
  const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
  const world = { units: new Map(list.map((v) => [v.u.id, v])), remains: [] };
  const game = { fx: [], projectiles: [], speedMult: 2 };
  const guns = { source: () => null };
  const group = new THREE.Group();
  const S = A.create(THREE, group, shared, { budget: () => 1, groundAt: () => 0, dust: () => [0.75, 0.52, 0.32], guns, wind: { x: 0, z: 0 }, world: () => world, game: () => game, alpha: () => 0, bed: () => 'sand' });
  A.reseed(5); D.FPAirGuns.reseed(5);
  D.AirFight = { on: true };
  const run = (secs) => { for (let i = 0; i < Math.round(secs * 60); i++) S.update(1 / 60, eye); };
  const of = (k) => S.list.filter((p) => p.kind === k);
  /** Fire as js/fp/view.js and js/fp/effects.js do. */
  const fire = (src, tgt, kind = 'bullet', hit = 'armor') => {
    game.fx.push({ type: 'tracer', src: src.u.id, wk: kind, x1: tgt.u.x, y1: tgt.u.y });
    const a = { x: src.obj.position.x, y: 1.5, z: src.obj.position.z }, b = { x: tgt.obj.position.x, y: 1.2, z: tgt.obj.position.z };
    if (hit === 'armor') { const l = Math.hypot(a.x - b.x, a.z - b.z); b.x += ((a.x - b.x) / l) * 1.4; b.z += ((a.z - b.z) / l) * 1.4; }
    const ends = [];
    for (let i = 0; i < (kind === 'rocket' ? 1 : 3); i++) {
      const end = Object.assign({}, b);
      if (kind === 'rocket' && hit === 'armor') end.airFrom = a;
      S.round(end, a, b, kind, hit, i, 0.1, true, eye);
      ends.push(end);
    }
    return { a, b, ends };
  };
  return { S, group, world, game, run, of, fire };
}

describe('rounds and small arms seen from the ornithopter', () => {
  it('loads right after airguns.js and keeps its mesh among the effects', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]);
    assert.equal(tags.filter((t) => t !== 'airgunsmoke')[tags.filter((t) => t !== 'airgunsmoke').indexOf('airguns') + 1], 'airrounds');
    assert.ok(tags.indexOf('airrounds') < tags.indexOf('effects'));
    const { S, group } = system([]);
    assert.equal(S.mesh.parent, group);
    assert.ok(S.mesh.visible, 'present from the start so its shader compiles early');
    const src = read('js/fp/effects.js');
    assert.match(src, /airRoundOn = \(\) => !!airRounds && !D\.FPAirRounds\.off && airGunOn\(\)/);
    assert.match(src, /airRounds\.mesh\.visible = false/);
    assert.match(src, /if \(airRounds && !on\) airRounds\.clear\(\)/);
  });

  it('ends a tracer in its sparks on the plate facing the gun, scaled as drawn', () => {
    for (const s of [1, 1.3]) {
      const g = hull(1, -25, 0), t = hull(2, 0, 0, 0, s);
      const { S, fire, of, run } = system([g, t]);
      const { ends } = fire(g, t);
      const to = S.shots[0].b;
      assert.ok(Math.abs(to.x - -1.88 * s) < 0.01, 'on the facing flank: ' + to.x);
      assert.ok(S.takes(ends[0]));
      run(0.05);
      S.hit(ends[0], 'armor', eye);
      assert.ok(gap(of(A.GLINT)[0], to) < 0.2);
      assert.ok(of(A.SPARK).length >= 4 && of(A.SPARK).every((p) => p.vx < 0.5));
    }
  });

  it('lays the streak behind the round and runs its tail into the target', () => {
    const g = hull(1, -25, 0), t = hull(2, 0, 0);
    const { S, fire, run } = system([g, t]);
    const { a } = fire(g, t), to = S.shots[0].b;
    S.update(1 / 60, eye);
    const G = S.mesh.geometry, iA = G.attributes.iA.array, iB = G.attributes.iB.array;
    assert.equal(G.instanceCount, 1);
    assert.ok(iA[0] - iB[0] >= a.x - 1e-3 && iB[0] > 0, 'the tail starts no earlier than the muzzle');
    run(0.09);
    assert.ok(Math.abs(iA[0] - to.x) < 1e-3, 'the head stops at the target');
    run(0.1);
    assert.equal(G.instanceCount, 0);
  });

  it('keeps sparks short', () => {
    const g = hull(1, -25, 0), t = hull(2, 0, 0);
    const { S, fire } = system([g, t]);
    for (const e of fire(g, t).ends) S.hit(e, 'armor', eye);
    S.update(0.05, eye);
    const G = S.mesh.geometry, B = G.attributes.iB.array, C = G.attributes.iC.array;
    for (let i = 0; i < G.instanceCount; i++) if (C[i * 4] === A.SPARK) assert.ok(Math.hypot(B[i * 4], B[i * 4 + 1], B[i * 4 + 2]) * B[i * 4 + 3] <= A.SPARK_LEN + 1e-4);
  });

  it('brings fire at prone men down to the dust it kicks up beside one of them', () => {
    const g = hull(1, -20, 0), t = squad(2, 0, 0, true);
    const { S, fire, of } = system([g, t]);
    const { ends } = fire(g, t, 'bullet', 'soft');
    const to = S.shots[0].b, man = S.last.B.man;
    assert.ok(to.y < 0.2 && Math.hypot(to.x - man.x, to.z - man.z) < 1.5);
    S.hit(ends[0], 'soft', eye);
    const root = of(A.DUST)[0];
    assert.ok(Math.hypot(root.x - to.x, root.z - to.z) < 1e-6);
    assert.ok(root.col[0] > root.col[2], 'tinted by the ground');
  });

  it('flashes once for each round of a burst and for each squadmate who fires', () => {
    const g = hull(1, -20, 0), t = hull(2, 0, 0), q = squad(3, -20, 10);
    const { S, fire, run } = system([g, t, q]);
    let f = fire(g, t);
    S.muzzle(f.a, { x: 1, y: 0, z: 0 }, 'bullet', false, eye);
    assert.equal(S.stats.flashes, 1);
    run(0.3);
    assert.equal(S.stats.flashes, 3);
    f = fire(q, t);
    S.muzzle(f.a, { x: 1, y: 0, z: 0 }, 'bullet', true, eye);
    run(0.3);
    assert.equal(S.stats.flashes, 4);
    q.obj.crowd.fight.men[1].kick = 0.95;
    run(0.05);
    assert.equal(S.stats.mates, 1);
  });

  it('seats rifle flashes on the drawn barrel and keeps them short', () => {
    const t = hull(2, 0, 0), q = squad(3, -20, 0);
    const { S, fire, of, run } = system([t, q]);
    let dz = 0;
    D.AirFight.bore = (v, i, out) => Object.assign(out, { x: -18, y: 1 + i, z: 0.5, dx: 1 - dz, dy: 0, dz });
    const f = fire(q, t);
    S.muzzle(f.a, { x: 1, y: 0, z: 0 }, 'bullet', true, eye);
    const fl = of(A.TONGUE)[0];
    assert.ok(gap(fl, { x: -18, y: 1, z: 0.5 }) < 0.1 && fl.ax === 1 && fl.l1 < 1.3);
    q.obj.crowd.fight.men[1].kick = 0.95;
    run(0.02);
    assert.equal(S.stats.mates, 1);
    assert.ok(of(A.TONGUE).some((p) => p.y === 2));
    dz = 1; q.obj.crowd.fight.men[2].kick = 0.95;
    run(0.02);
    assert.equal(S.stats.mates, 1, 'no flash from a rifle pointing away');
  });

  it('flies a shell to the spot where it bursts, following the hull', () => {
    const t = hull(2, 0, 0);
    const { S, game, run } = system([t]);
    const s = { id: 7, x: -4, y: 0, tx: 0, ty: 0, speed: 8, life: 3, targetId: 2 };
    game.projectiles.push(s);
    S.shell(7, { x: -40, y: 2, z: 0 }, false, eye); S.endShells();
    run(0.1);
    t.obj.position.z = t.drive.z = t.sz = 2; t.u.y = s.ty = 0.2;
    S.shell(7, { x: -20, y: 2, z: 1 }, false, eye); S.endShells();
    const F = S.flown.get(7);
    assert.ok(F.f.k > 0.2 && F.f.k < 0.8);
    assert.equal(S.strike({ x: 0, y: 0.6, z: 2 }, 'shell', false), null, 'still in the air');
    game.projectiles.length = 0;
    const h = S.strike({ x: 0, y: 0.6, z: 2 }, 'shell', false);
    assert.ok(h && gap(h, F.end) < 1e-9 && h.x < -1);
  });

  it('ends anti-tank rounds at their burst and leaves no motor behind them', () => {
    const q = squad(1, -25, 0), t = hull(2, 0, 0);
    const { S, fire, run } = system([q, t]);
    const { ends } = fire(q, t, 'rocket');
    const to = S.shots[0].b;
    run(0.08);
    assert.equal(S.list.length, 0);
    assert.ok(gap(S.strike(ends[0], 'rocket'), to) < 1e-9);
    fire(q, t, 'rocket', 'soft');
    assert.ok(S.last.to.y < 0.5);
  });

  it('leaves walls and unknown shells to the older placement', () => {
    const g = hull(1, -25, 0), wall = { u: { x: 0, y: 0 }, obj: { position: { x: 0, y: 0, z: 0 } } };
    const { S, fire, run } = system([g]);
    assert.ok(!S.takes(fire(g, wall).ends[0]));
    S.shell(99, { x: 0, y: 2, z: 0 }, false, eye); S.endShells(); run(0.02);
    S.shell(99, { x: 2, y: 2, z: 0 }, false, eye); S.endShells(); run(0.02);
    assert.equal(S.flown.get(99).x, 2);
  });

  it('thins out in a crowded fight and clears', () => {
    const g = hull(1, -25, 0), t = hull(2, 0, 0);
    const { S, fire, of, run } = system([g, t]);
    S.hit(fire(g, t).ends[0], 'armor', eye);
    const one = of(A.SPARK).length;
    for (let i = 0; i < 80; i++) for (const e of fire(g, t).ends) S.hit(e, 'armor', eye);
    assert.ok(S.stats.thinned > 10);
    S.list.length = 0;
    S.hit(fire(g, t).ends[0], 'armor', eye);
    assert.ok(of(A.SPARK).length < one);
    run(0.05);
    const G = S.mesh.geometry;
    for (const k of ['iA', 'iB', 'iC', 'iD', 'iE']) assert.ok(G.attributes[k].array.slice(0, G.instanceCount * 4).every(Number.isFinite));
    S.keep(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12);
    let got; S.legacy((...v) => { got = v; });
    assert.deepEqual(got, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    S.clear();
    assert.ok(!S.busy && G.instanceCount === 0);
  });
});
