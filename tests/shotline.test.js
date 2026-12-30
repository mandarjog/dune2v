'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'hulk', 'wounds', 'rounds', 'gunfire', 'smallarms', 'shotline']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const L = D.FPShotLine;
let THREE, tpl, marks;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const ground = () => 0;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  if (D.FPNumbers.init) D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('combatTank', 'player');
  marks = D.FPWW1.numberSpots(tpl);
  D.FPBlastFire = { tex: {} };
  Object.defineProperty(D.FPGunfire, 'tex', { value: {} });
});
beforeEach(() => { L.off = false; L.reseed(11); D.FPGunfire.reseed(5); D.FPSmallArms.reseed(5); });

function tank(id, x = 100, z = 100, r = 0.4, hp = 200) {
  const u = { id, type: 'combatTank', hp, hpMax: hp, x: x / 10, y: z / 10 };
  const obj = tpl.clone(true);
  obj.position.set(x, 0, z); obj.rotation.y = r;
  new THREE.Scene().add(obj);
  obj.updateMatrixWorld(true);
  const v = { u, obj, marks, info: obj.userData, drive: {}, parts: { mounts: D.FPWW1.mounts(obj), soldiers: [] } };
  const game = { units: [u], projectiles: [], fx: [] };
  const step = () => D.FPWounds.sync(game, u, v, 0.05, 20, false, { fume() {} });
  step();
  return { u, obj, v, game, step, units: new Map([[id, v]]) };
}

/** Fly one shell at T from angle `a` and burst it as view.js does. */
function shell(T, id, a, spot) {
  const m = { x: T.obj.position.x + Math.cos(a) * 35, y: 2, z: T.obj.position.z + Math.sin(a) * 35 };
  const s = { id, tx: T.u.x, ty: T.u.y, x: m.x / 10, y: m.z / 10, targetId: T.u.id, weapon: D.config.units.combatTank.weapon };
  T.game.projectiles.push(s);
  D.FPWounds.watch(T.game, 0.05);
  const start = { m, seen: s };
  const end = { x: T.obj.position.x, y: 1.2, z: T.obj.position.z };
  const was = L.shellEnd(T.game, s, start, T.v, spot, end, ground);
  start.flight = D.FPRounds.begin(m, end, false, ground);
  if (was) L.shadow(start, was, false, ground, 0.1, 0.3);
  D.FPRounds.advance(start.flight, 0.1, 0.3);
  const land = (dmg = 18) => {
    T.game.projectiles.splice(T.game.projectiles.indexOf(s), 1);
    T.u.hp -= dmg; T.step();
    return D.FPGunfire.shellStrike({ x: T.u.x, y: T.u.y }, new Map([[id, start]]), new Map(spot ? [[id, spot]] : []), T.game.projectiles, T.units, [], 0);
  };
  return { s, start, end, was, land };
}

function shared() {
  const U = (value) => ({ value });
  return { scale: U(600), fogDen: U(0), fogCol: U(new THREE.Color()), sunCol: U(new THREE.Vector3(1, 1, 1)), ambCol: U(new THREE.Vector3(1, 1, 1)), sunDir: U(new THREE.Vector3(0, 1, 0)), wisps: U(null), lift: U(0) };
}
function arms() {
  const host = { budget: () => 1, groundAt: () => 0, bed: () => 'sand', dust: () => ({ dust: [0.7, 0.5, 0.3], dust2: [0.6, 0.4, 0.3], grain: [0.6, 0.4, 0.3] }), cloud: (x, y, z, o) => o };
  return D.FPSmallArms.create(THREE, new THREE.Group(), shared(), host);
}
function first(S, a, b, on) {
  const end = { x: b.x + 0.5, y: b.y + 0.2, z: b.z - 0.4 };
  S.round(end, a, b, 0, on);
  return end;
}
function squad(id, x, z, heights = [1]) {
  const obj = new THREE.Group(); obj.position.set(x, 0, z);
  const soldiers = heights.map((h, i) => {
    const holder = new THREE.Group(), model = new THREE.Group(), chest = new THREE.Object3D();
    chest.name = 'Chest'; chest.position.y = h; holder.position.x = i ? 0.9 : -0.9;
    model.add(chest); holder.add(model); obj.add(holder);
    return { holder, model };
  });
  return { u: { id, type: 'infantry', x: x / 10, y: z / 10 }, obj, info: { infantry: true }, parts: { soldiers } };
}

describe('one line from barrel to impact', () => {
  it('loads before the effects that use it', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const at = html.indexOf('js/fp/shotline.js');
    assert.ok(at > 0 && at < html.indexOf('js/fp/effects.js'));
  });

  it('flies each shell to the spot it bursts on and leaves its scar there', () => {
    const T = tank(21);
    let scars = 0;
    for (let i = 0; i < 8; i++) {
      const had = T.obj.wounds ? T.obj.wounds.R.hull.length : 0;
      const f = shell(T, 100 + i, i * 0.9);
      assert.ok(f.was, 'planned');
      assert.ok(Math.hypot(f.end.x - 100, f.end.z - 100) > 0.3, 'on the plate, off the center');
      const h = f.land();
      assert.ok(gap(h, f.end) < 1e-6);
      const R = T.obj.wounds.R;
      if (R.hull.length > had) {
        scars++;
        const p = R.hull[had].p;
        assert.ok(gap(h, L.toWorld(T.obj, { x: p[0], y: Math.max(0.6, p[1]), z: p[2] }, {})) < 1e-6, 'burst on the scar');
      }
    }
    assert.ok(scars >= 4);
    D.FPWounds.strip(T.obj);
  });

  it('gives two shells in flight at one hull scars of their own', () => {
    const T = tank(22, 100, 100, 0, 120);
    const a = shell(T, 1, 0), b = shell(T, 2, 0);
    assert.ok(a.start.line.scar && b.start.line.scar);
    assert.notEqual(a.start.line.scar.spot, b.start.line.scar.spot);
    a.land(); b.land();
    const R = T.obj.wounds.R;
    assert.equal(R.hull[0].p, a.start.line.scar.spot.p);
    assert.ok(R.hull.some((w) => w.p === b.start.line.scar.spot.p));
    D.FPWounds.strip(T.obj);
  });

  it('follows a moving hull and keeps the aimed spot', () => {
    const T = tank(23);
    const at = new THREE.Vector3(1.2, 1.4, 0.5);
    const f = shell(T, 5, 1, at);
    T.obj.position.x += 3; T.obj.rotation.y += 0.3;
    const end = { x: 0, y: 0, z: 0 };
    L.shellEnd(T.game, f.s, f.start, T.v, at, end, ground);
    assert.ok(gap(end, L.toWorld(T.obj, at, {})) < 1e-6);
    assert.ok(gap(f.land(), end) < 1e-6);
    D.FPWounds.strip(T.obj);
  });

  it('brings shells at infantry down to the ground and leaves the old flight for the inset', () => {
    const v = squad(3, 50, 50), start = { m: { x: 20, y: 2, z: 50 } }, end = { x: 50, y: 1.2, z: 50 };
    const was = L.shellEnd({ projectiles: [] }, { id: 1 }, start, v, null, end, ground);
    assert.equal(end.y, 0.25);
    assert.equal(was.y, 1.2);
    start.flight = D.FPRounds.begin(start.m, end, false, ground);
    L.shadow(start, was, false, ground, 0.2, 0.2);
    D.FPRounds.advance(start.flight, 0.2, 0.2);
    const R = D.FPRounds.create(THREE, new THREE.Group(), shared(), { x: 0, z: 0 });
    R.shell(1, start.flight);
    R.tracer({ x: 0, y: 1, z: 0 }, { x: 10, y: 0, z: 5 }, 0.2, false, { x: 10, y: 1, z: 0 });
    R.update(0.1, 1);
    const out = [];
    R.legacy((x, y, z) => out.push({ x, y, z }));
    assert.ok(gap(out[0], { x: 5, y: 1, z: 0 }) < 1e-6);
    const old = D.FPRounds.begin(start.m, was, false, ground);
    assert.ok(gap(out[1], D.FPRounds.pointOn(old, 0.5, {})) < 1e-6);
  });

  it('ends tracers on the first strike of the burst', () => {
    const T = tank(24), S = arms(), a = { x: 70, y: 1.8, z: 95 }, b = { x: 98.6, y: 1.2, z: 100 };
    const on = D.FPSmallArms.aim({ src: 1, x1: 10, y1: 10 }, a, b, 'armor', null, null, T.units, [], 1 + 1);
    assert.ok(gap(L.tracerEnd(first(S, a, b, on), 'bullet', 'armor', ground), on.spots[0]) < 1e-9);
    const g = { x: 100, y: 0.2, z: 100 };
    const og = D.FPSmallArms.aim({ src: 1, x1: 10, y1: 10 }, a, g, 'ground', null, null, new Map(), [], 2);
    const end = first(S, a, g, og), to = L.tracerEnd(end, 'bullet', 'ground', ground);
    S.hit(end, 'ground', { x: 90, y: 3, z: 80 });
    assert.ok(Math.hypot(S.list[0].ox - to.x, S.list[0].oz - to.z) < 1e-9);
    const h = { x: 1, y: 2, z: 3 };
    assert.deepEqual(L.tracerEnd({ x: 0, y: 0, z: 0, on: h }, 'rocket', 'armor', ground), h);
    assert.equal(L.tracerEnd({ x: 0, y: 1.2, z: 0 }, 'rocket', 'soft', ground).y, 0.25);
  });

  it('sends rounds at infantry to the chest of a drawn man, however low he is', () => {
    const v = squad(4, 50, 50, [0.3, 0.8]), units = new Map([[4, v]]), S = arms();
    const a = { x: 30, y: 1.5, z: 50 }, b = { x: 50, y: 1.2, z: 50 }, seen = new Set();
    for (let i = 0; i < 2; i++) {
      const on = D.FPSmallArms.aim({ src: 1, x1: 5, y1: 5 }, a, b, 'soft', null, null, units, [], 9);
      const to = L.tracerEnd(first(S, a, b, on), 'bullet', 'soft', ground);
      assert.ok(to.y < 0.9 && Math.abs(Math.abs(to.x - 50) - 0.9) < 1e-6);
      seen.add(to.x);
    }
    assert.equal(seen.size, 2);
    v.parts.soldiers[1].holder.visible = false;
    assert.ok(L.manOf(v, b).y < 0.4);
  });

  it("lands the player's own rounds under the sight", () => {
    const T = tank(25, 100, 100, 0.3);
    const o = new THREE.Vector3(80, 3, 92);
    for (const [y, z] of [[1.2, -1], [1.5, 0.8], [1.0, 0]]) {
      const d = T.obj.localToWorld(new THREE.Vector3(0, y, z)).sub(o).normalize();
      const inv = T.obj.matrixWorld.clone().invert(), ro = o.clone().applyMatrix4(inv), rd = d.clone().transformDirection(inv);
      const h = D.FPWW1.partAt(T.obj, 'combatTank', ro.toArray(), rd.toArray());
      assert.ok(h);
      const at = ro.clone().addScaledVector(rd, h.t);
      L.fired({ id: 7 }, { targetId: 25, at }, { o, d }, false);
      const on = D.FPSmallArms.aim({ src: 7, x1: 10, y1: 10 }, o, T.obj.position, 'armor', null, null, T.units, [], 7);
      L.done();
      const off = (p) => { const q = new THREE.Vector3(p.x, p.y, p.z).sub(o); return q.addScaledVector(d, -q.dot(d)).length(); };
      assert.equal(on.spots.length, 3);
      assert.ok(off(on.spots[0]) < 0.1, 'first round under the sight');
      assert.ok(off(on.spots[2]) < 1.3, 'the burst stays near');
    }
    // Without an exact hit the nearest plate to the ray is taken.
    const d = new THREE.Vector3(100, 4.5, 100).sub(o).normalize();
    const near = L.sighted(T.v, { o, d }, null, 3);
    assert.ok(near && near[0].y > 1.5);
    // Another gun's rounds, and strays, are left alone.
    L.fired({ id: 7 }, { targetId: null }, { o, d }, true);
    assert.ok(!D.FPSmallArms.aim({ src: 7, x1: 3, y1: 3 }, o, o, 'ground', null, null, T.units, [], 7).true);
    L.fired({ id: 7 }, { targetId: null }, { o, d }, false);
    assert.ok(!D.FPSmallArms.aim({ src: 8, x1: 3, y1: 3 }, o, o, 'ground', null, null, T.units, [], 7).true);
    assert.ok(D.FPSmallArms.aim({ src: 7, x1: 3, y1: 3 }, o, o, 'ground', null, null, T.units, [], 7).true);
    L.done();
  });

  it('does nothing when switched off', () => {
    const T = tank(26);
    L.off = true;
    const f = shell(T, 9, 0);
    assert.equal(f.was, null);
    assert.equal(L.tracerEnd({ x: 0, y: 1, z: 0 }, 'rocket', 'ground', ground), null);
    L.off = false;
  });
});
