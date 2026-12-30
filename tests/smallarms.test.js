'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'smallarms.js'));
const A = D.FPSmallArms;

let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
const eye = { x: 0, y: 3, z: -25 };

function system(bed = 'sand') {
  const U = (value) => ({ value });
  const shared = { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), sunDir: U(new THREE.Vector3(0, 1, 0)), wisps: U(null) };
  const host = { puffs: [], budget: () => 1, groundAt: () => 0, bed: () => bed, dust: () => ({ dust: [0.75, 0.52, 0.32], dust2: [0.65, 0.47, 0.3], grain: [0.66, 0.44, 0.27] }),
    cloud(x, y, z, o) { const p = Object.assign({ x, y, z }, o); host.puffs.push(p); return p; } };
  const S = A.create(THREE, new THREE.Group(), shared, host);
  A.reseed(5);
  const run = (secs) => { for (let i = 0; i < Math.round(secs * 60); i++) S.update(1 / 60, eye); };
  const of = (k) => S.list.filter((p) => p.kind === k);
  /** Fire a burst as effects.js does and land its rounds. */
  const burst = (a, b, hit, on) => {
    const ends = [0, 1, 2].map((i) => { const e = { x: b.x, y: b.y, z: b.z }; S.round(e, a, b, i, on); return e; });
    for (const e of ends) S.hit(e, hit, eye);
  };
  return { S, host, run, of, burst };
}

const hull = (id, x, z, r = 0, obj) => ({ u: { id, type: 'combatTank', x: x / 10, y: z / 10 }, drive: {}, info: { len: 7, half: 2, height: 3 },
  obj: obj || { position: { x, y: 0, z }, rotation: { y: r }, userData: {}, visible: true } });

describe('small arms in the tank view', () => {
  it('loads before the effects that use it', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const at = html.indexOf('js/fp/smallarms.js');
    assert.ok(at > 0 && at < html.indexOf('js/fp/effects.js'));
  });

  it('roots a rifle flash at the muzzle, pointing down the line of fire, once', () => {
    const { S, of, run } = system();
    const p = { x: 0, y: 1.2, z: 0 };
    S.round({}, p, { x: 20, y: 0.2, z: 0 }, 0, null);
    S.muzzle(p, { x: 1, y: 0, z: 0 }, true, eye);
    const t = of(A.TONGUE)[0];
    assert.deepEqual([t.x, t.y, t.z], [0, 1.2, 0]);
    assert.ok(t.ax > 0.99 && t.ay < 0);
    run(0.1);
    assert.equal(of(A.TONGUE).length, 0);
  });

  it('flashes once for each round of a machine-gun burst, on the barrel as it moves', () => {
    const { S, of, run } = system();
    const gun = new THREE.Object3D();
    gun.position.set(0, 2, 0); gun.rotation.y = -Math.PI / 2; // -z of the node points along +x
    const p = { x: 0, y: 2, z: 0 };
    S.round({}, p, { x: 20, y: 2, z: 0 }, 0, { gun });
    S.muzzle(p, { x: 1, y: 0, z: 0 }, false, eye);
    assert.ok(Math.abs(of(A.TONGUE)[0].x + 0.1) < 1e-6);
    gun.position.z = 1;
    let seen = new Set();
    for (let i = 0; i < 20; i++) { run(1 / 60); for (const t of of(A.TONGUE)) { seen.add(t); assert.equal(t.z, 1); } }
    assert.equal(seen.size, 6); // two tongues for each of three rounds
  });

  it('strikes the side of the hull that faces the gun', () => {
    for (const r of [0, 0.7, 2, -1.3]) for (let a = 0; a < 6.28; a += 0.5) {
      const v = hull(1, 100, 100, r), fx = Math.cos(a), fz = Math.sin(a);
      for (const h of A.plate(v, { x: 100 + fx * 30, y: 2, z: 100 + fz * 30 }, 3)) {
        assert.ok(Math.abs(h.x - 100) < 4 && Math.abs(h.z - 100) < 4);
        assert.ok(Math.hypot(h.x - 100, h.z - 100) > 1.7, 'outside the old spot inside the hull');
        assert.ok(h.nx * fx + h.nz * fz > 0);
        assert.ok(h.y > 0.5 && h.y < 3);
      }
    }
  });

  it('finds the real plate of a modelled hull', () => {
    const obj = new THREE.Group(), lod = new THREE.LOD();
    lod.addLevel(new THREE.Mesh(new THREE.BoxGeometry(2.4, 2, 5).translate(0, 1.2, 0).toNonIndexed()), 0);
    obj.add(lod); obj.userData = { key: 'test', len: 7, half: 2, height: 3 };
    for (const h of A.plate(hull(1, 0, 0, 0, obj), { x: 30, y: 2, z: 0 }, 3)) assert.ok(Math.abs(h.x - 1.28) < 0.05 && Math.abs(h.z) < 2.5);
  });

  it('throws sparks off plate and chips and dust off concrete', () => {
    const spot = (stone) => ({ spots: [{ x: 0, y: 2, z: 0, nx: 0, ny: 0, nz: -1, stone }] });
    const a = system(), b = system(), from = { x: 5, y: 1.5, z: -20 }, to = { x: 0, y: 2, z: 0 };
    a.burst(from, to, 'armor', spot(false));
    b.burst(from, to, 'armor', spot(true));
    assert.ok(a.of(A.SPARK).length > 15);
    assert.ok(a.of(A.SPARK).every((s) => s.vz < 0), 'sparks leave the plate');
    assert.equal(b.of(A.SPARK).length, 0);
    assert.ok(b.of(A.CHIP).length >= 10 && b.of(A.SPURT).length >= 6 && b.host.puffs.length >= 3);
    assert.ok(b.of(A.SPURT).every((q) => q.sink > 0), 'masonry dust sinks');
  });

  it('kicks up sand without sparks, and sparks off rock', () => {
    const from = { x: -20, y: 1.5, z: 0 }, to = { x: 0, y: 0.2, z: 0 };
    const sand = system('sand'), rock = system('bedrock');
    sand.burst(from, to, 'ground'); rock.burst(from, to, 'ground');
    assert.equal(sand.of(A.SPARK).length, 0);
    assert.ok(rock.of(A.SPARK).length > 0);
    assert.ok(sand.of(A.SPURT).every((s) => s.ay > 0 && Math.abs(s.y) < 0.2), 'up from the ground');
    const [root, head] = sand.of(A.SPURT);
    assert.ok(head.ay > 0.5 && head.ax > 0, 'onward along the line of fire');
    assert.ok(root.cover < head.cover && root.heat > head.heat, 'root denser and darker');
    assert.ok(head.reach > rock.of(A.SPURT)[1].reach);
    const heads = sand.of(A.SPURT).filter((q, i) => i % 4 === 1);
    assert.equal(new Set(heads.map((q) => q.reach.toFixed(3))).size, 3, 'kicks differ in size');
    sand.run(0.3);
    const g = sand.S.mesh.geometry, n = g.instanceCount;
    for (let i = 0; i < n; i++) if (g.attributes.iC.array[i * 4] === A.SPURT) assert.ok(g.attributes.iB.array[i * 4 + 3] < 1.1, 'the kick has opened out');
  });

  it('keeps strikes clear of the men fired at', () => {
    const s = system();
    for (let i = 0; i < 10; i++) { s.S.clear(); s.burst({ x: -20, y: 1.5, z: 0 }, { x: 0, y: 1.2, z: 0 }, 'soft'); assert.ok(s.of(A.SPURT).length > 0); for (const q of s.of(A.SPURT)) assert.ok(Math.abs(q.z) >= 1 && q.reach < 0.9); }
  });

  it('keeps sparks short and limits their growth with distance', () => {
    const at = (d) => {
      const s = system(), spot = { x: 0, y: 2, z: 0, nx: 0, ny: 0, nz: -1 };
      const e = { x: 0, y: 2, z: 0 };
      s.S.round(e, { x: 5, y: 1.5, z: -20 }, e, 0, { spots: [spot] });
      s.S.hit(e, 'armor', { x: 0, y: 3, z: -d });
      return s;
    };
    const near = at(25), far = at(200);
    assert.ok(near.of(A.SPARK).every((q) => Math.hypot(q.vx, q.vy, q.vz) <= 30));
    assert.ok(far.of(A.BLOOM)[0].s0 <= near.of(A.BLOOM)[0].s0 * 1.26);
  });

  it('stays bounded in a heavy fight and clears away', () => {
    const s = system();
    for (let i = 0; i < 300; i++) {
      s.burst({ x: -20, y: 1.5, z: 0 }, { x: i % 10, y: 1, z: 0 }, i % 2 ? 'armor' : 'ground');
      s.S.muzzle({ x: -20, y: 1.5, z: 0 }, { x: 1, y: 0, z: 0 }, false, eye);
      s.run(1 / 60);
    }
    assert.ok(s.S.list.length < 1200);
    const g = s.S.mesh.geometry;
    for (const k of ['iA', 'iB', 'iC', 'iD']) assert.ok(g.attributes[k].array.slice(0, g.instanceCount * 4).every(Number.isFinite));
    s.run(1.5);
    assert.equal(s.S.busy, false);
    assert.equal(g.instanceCount, 0);
  });

  it('ignores bad input and leaves Math.random alone', () => {
    const s = system(), R = Math.random;
    let used = 0; Math.random = () => (used++, 0.5);
    try {
      s.S.muzzle({ x: NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, false, eye);
      s.S.muzzle({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, false, eye);
      s.S.hit({ x: NaN, y: 0, z: 0 }, 'ground', eye);
      assert.equal(s.S.list.length, 0);
      assert.equal(A.plate(hull(1, 0, 0), { x: 0, y: 0, z: 0 }, 3), null);
      const v = hull(2, 0, 0), on = A.aim({ src: 9, x1: 0, y1: 0 }, { x: 20, y: 2, z: 0 }, { x: 0, y: 1, z: 0 }, 'armor', null, null, new Map([[2, v]]), [], 2);
      assert.ok(on.own && on.spots.length === 3);
      s.burst({ x: 20, y: 2, z: 0 }, { x: 0, y: 1, z: 0 }, 'armor', on);
      s.S.muzzle({ x: 20, y: 2, z: 0 }, { x: -1, y: 0, z: 0 }, false, eye);
      s.run(0.3);
    } finally { Math.random = R; }
    assert.equal(used, 0);
  });
});
