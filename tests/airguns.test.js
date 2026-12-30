'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'gunfire.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'airguns.js'));
const A = D.FPAirGuns;

let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
const eye = { x: 0, y: 30, z: -50 };

const hull = (id, x, z, r = 0, s = 1) => ({ u: { id, type: 'combatTank', x: x / 10, y: z / 10 }, drive: {}, info: { len: 7, half: 2, height: 3 },
  obj: { position: { x, y: 0, z }, rotation: { y: r }, scale: { x: s }, userData: {}, visible: true } });

function system(list = [hull(1, 0, 0)]) {
  const U = (value) => ({ value });
  const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), wisps: U(null) };
  const world = { units: new Map(list.map((v) => [v.u.id, v])), remains: [], breeze: { x: 0, z: 0 } };
  const host = { puffs: [], budget: () => 1, groundAt: () => 0, dust: () => ({ dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3] }), world: () => world,
    cloud(x, y, z, o) { const p = Object.assign({ x, y, z }, o); host.puffs.push(p); return p; } };
  host.material = D.FPGunfire.create(THREE, new THREE.Group(), shared, host).mesh.material;
  const group = new THREE.Group();
  const S = A.create(THREE, group, shared, host);
  A.reseed(5);
  const run = (secs) => { for (let i = 0; i < Math.round(secs * 60); i++) S.update(1 / 60, eye); };
  const of = (k) => S.list.filter((p) => p.kind === k);
  const fly = (all) => { for (let i = 0; i < 6; i++) { const k = i / 6; all.forEach(([from, to], id) => S.shell(id, { x: from.x + (to.x - from.x) * k, y: 1.5, z: from.z + (to.z - from.z) * k })); S.endShells(); } };
  return { S, host, group, world, run, of, fly };
}

describe('gunfire seen from the ornithopter', () => {
  it('loads before the effects that use it and keeps its mesh in their group', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const at = html.indexOf('js/fp/airguns.js');
    assert.ok(at > html.indexOf('js/fp/gunfire.js') && at < html.indexOf('js/fp/effects.js'));
    const { S, group } = system();
    assert.ok(S, 'every shader anchor is found');
    assert.equal(S.mesh.parent, group);
    assert.ok(S.mesh.visible, 'present from the start so its shader compiles early');
  });

  it('throws a brief jet down the bore and smoke that follows it', () => {
    const { S, run, of } = system();
    S.muzzle({ x: 0, y: 1.8, z: 0 }, { x: 1, y: 0, z: 0 }, eye);
    const j = of(A.JET)[0];
    assert.ok(j.ax > 0.99 && Math.abs(j.x) < 0.5 && j.l1 > 4);
    const smoke = of(A.SMOKE);
    assert.ok(smoke.length >= 5 && smoke.every((p) => p.vx > 0));
    assert.ok(smoke.some((p) => p.x < 1 && p.age > -0.01), 'smoke starts at the muzzle');
    run(0.05);
    assert.ok(S.mesh.geometry.instanceCount > 0);
    run(0.5);
    assert.equal(of(A.JET).length, 0);
    run(2.5);
    assert.equal(S.mesh.geometry.instanceCount, 0);
  });

  it('bursts on the side of the hull facing the gun, scaled as flight draws it', () => {
    for (const r of [0, 0.7, 2, -1.3]) for (let a = 0; a < 6.28; a += 0.4) {
      const fx = Math.cos(a), fz = Math.sin(a);
      const h = A.strike(hull(1, 100, 100, r), { x: 100 + fx * 40, y: 2, z: 100 + fz * 40 }, false);
      const ox = h.x - 100, oz = h.z - 100;
      assert.ok(ox * fx + oz * fz > 0.5 && h.nx * fx + h.nz * fz > 0);
      assert.ok(Math.hypot(ox, oz) < 4.5 && h.y > 0.5 && h.y < 3);
    }
    A.reseed(3); const a = A.strike(hull(1, 0, 0), { x: 40, y: 2, z: 0 });
    A.reseed(3); const b = A.strike(hull(1, 0, 0, 0, 1.2), { x: 40, y: 2, z: 0 });
    assert.ok(Math.abs(b.x - a.x * 1.2) < 1e-9 && Math.abs(b.y - a.y * 1.2) < 1e-9);
  });

  it('matches each burst to the shell that made it', () => {
    const { S, fly } = system();
    const p = { x: 0, y: 0.6, z: 0 };
    fly([[{ x: -60, z: 0 }, p], [{ x: 60, z: 0 }, p], [{ x: -60, z: 20 }, { x: 0, z: 20 }]]);
    assert.ok(S.aim(p, 'shell', false).x < 0);
    assert.ok(S.aim(p, 'shell', false).x > 0);
    assert.equal(S.aim(p, 'shell', false), null, 'no shell left: the older effect stays');
    // A shell that landed before it was drawn.
    S.muzzle({ x: 0, y: 1.8, z: 15 }, { x: 0, y: 0, z: -1 }, eye);
    assert.ok(S.aim(p, 'shell', false).z > 0);
  });

  it('finds the hull an anti-tank round struck and leaves buildings alone', () => {
    const { S } = system();
    const end = { x: -1.4, y: 1.2, z: 0 };
    S.round(end, { x: -50, y: 1.5, z: 0 });
    assert.ok(S.aim(end, 'rocket', false).x < -1);
    const wall = { x: 30, y: 3, z: 30 };
    S.round(wall, { x: -50, y: 1.5, z: 0 });
    assert.equal(S.aim(wall, 'rocket', false), null);
    assert.equal(S.aim({ x: NaN, y: 0, z: 0 }, 'shell', false), null);
  });

  it('avoids starburst flashes and thins out in a crowded fight', () => {
    const { S, of, run } = system();
    const h = A.strike(hull(1, 0, 0), { x: 40, y: 2, z: 0 });
    S.hit(h, 1, eye);
    const sparks = of(A.SPARK).length, puffs = of(A.SMOKE).length;
    assert.ok(sparks > 10 && of(A.LOBE).length > 0);
    assert.ok(of(A.STAR).every((p) => p.f0 < 6));
    for (let i = 0; i < 15; i++) S.hit(h, 1, eye);
    const s0 = of(A.SPARK).length, p0 = of(A.SMOKE).length;
    S.hit(h, 1, eye);
    assert.ok(of(A.SPARK).length - s0 < sparks * 0.6 && of(A.SMOKE).length - p0 < puffs);
    run(0.1);
    const g = S.mesh.geometry;
    for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iF']) assert.ok(g.attributes[k].array.slice(0, g.instanceCount * 4).every(Number.isFinite));
    S.clear();
    assert.equal(S.list.length + g.instanceCount + S.load, 0);
  });

  it('throws soot off the plate, darkest at the core, and lets the wind carry it', () => {
    const { S, of, run, world } = system();
    S.hit(A.strike(hull(1, 0, 0), { x: 40, y: 2, z: 0 }), 1, eye);
    assert.ok(of(A.LOBE).every((p) => p.f1 % 32 <= 20), 'fire dies before the simulation crumbles');
    const soot = of(A.SMOKE).filter((p) => p.loose < 1);
    assert.ok(soot.every((p) => p.vx > 0));
    const by = [...soot].sort((a, b) => b.gain - a.gain);
    assert.ok(by[0].c0[0] < by[by.length - 1].c0[0]);
    const mid = () => of(A.SMOKE).reduce((t, p, _, l) => t + p.z / l.length, 0);
    run(0.6); const z0 = mid(); world.breeze.z = 10; run(0.6);
    assert.ok(mid() > z0 + 2);
    const g = S.mesh.geometry;
    assert.ok(g.instanceCount > 0 && g.attributes.iA.array.slice(0, g.instanceCount * 4).every(Number.isFinite));
  });

  it('keeps the cloud of a heavy hit compact', () => {
    const size = (k) => { const { S, of } = system(); S.hit(A.strike(hull(1, 0, 0), { x: 40, y: 2, z: 0 }), k, eye); return of(A.SMOKE)[0].s1; };
    assert.ok(size(1.25) < size(1) * 1.1);
  });

  it('enlarges the sparks kept for the inset as the flight effects do', () => {
    let got; A.kept((...v) => { got = v; }, { x: 0, y: 0, z: 0 })(180, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 1);
    assert.ok(Math.abs(got[7] - 2.8) < 1e-9 && Math.abs(got[11] - 1.55) < 1e-9);
  });

  it('keeps cards steady in the world as the craft passes overhead', () => {
    let prev = null;
    for (let a = -1.5; a <= 1.5; a += 0.02) {
      const { ax, ay } = A.basis(Math.sin(a), Math.cos(a), 0.1, 0.7);
      assert.ok(Math.abs(Math.hypot(...ax) - 1) < 1e-6 && Math.abs(ax[0] * ay[0] + ax[1] * ay[1] + ax[2] * ay[2]) < 1e-6);
      if (prev) assert.ok(ax[0] * prev[0] + ax[1] * prev[1] + ax[2] * prev[2] > 0.99);
      prev = ax;
    }
  });
});
