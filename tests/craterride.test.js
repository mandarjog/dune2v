'use strict';
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['craters', 'blastmark', 'burnground', 'craterride', 'effects']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const R = D.FPCraterRide, DEG = 180 / Math.PI, DT = 1 / 60;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const INFO = {
  combatTank: { len: 7.4, grip: [-1.95, 2.65], tread: 1.2 },
  siegeTank: { len: 8.6, grip: [-2.35, 2.75], tread: 1.25 },
  trike: { len: 4.2, grip: [-1.32, 1.86], tread: 0.85 },
};
const flat = () => 0, land = { heightAt: flat }, eye = { x: 0, y: 3, z: 0 };
let decalKey, decalCompile;
let THREE, C, group, shared, under = 'bedrock', seed = 5, calls = 0, game = {};

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPTerrain = { noise: () => 0.5, pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
  Math.random = () => { calls++; seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const u = (v) => ({ value: v });
  shared = { overhead: u(0), shade0: u(null), shade1: u(null), shadeM0: u(new THREE.Matrix4()), shadeM1: u(new THREE.Matrix4()), shadeK: u(new THREE.Vector4()), sunK: u(1), fogDen: u(0), sunDir: u(new THREE.Vector3(0, 1, 0)) };
});
const frame = (dt = DT, remains = []) => { C.update(dt, eye); R.frame(true, game, dt, land, eye, remains); };
function setup() {
  R.frame(false);
  R.off = R.broken = false;
  game = {}; under = 'bedrock'; seed = 5;
  group = new THREE.Group();
  C = D.FPCraters.create(THREE, group, shared, () => () => under);
  decalKey = C.live.mesh.material.customProgramCacheKey; decalCompile = C.live.mesh.material.onBeforeCompile;
  R.attach(C, group, THREE);
  for (let i = 0; i < 50; i++) frame();
}
function dig(x, z, r = 4.6, cell = 0, age = 3) {
  C.add(x, z, r, cell, flat, age);
  for (let i = 0; i < 30; i++) frame();
}
function veh(type = 'combatTank') {
  const obj = new THREE.Object3D();
  obj.rotation.order = 'YXZ';
  return { u: { type }, info: INFO[type], obj, hull: 0, tilt: 0, roll: 0, parts: {} };
}
function pose(v, x, z, h = 0, dt = DT) {
  v.hull = h; v.obj.rotation.y = D.FPFrame.yaw(h);
  v.obj.position.set(x, 0, z);
  D.FPRide.seatHull(v, dt, x, z, flat, 0);
  R.hull(v, dt, x, z);
  R.end([], dt);
  v.obj.updateMatrixWorld(true);
}
const world = (v, x, z) => v.obj.localToWorld(new THREE.Vector3(x, 0, z));
function cross(type, r, off, { fps = 60, back = false, speed = 6 } = {}) {
  setup(); dig(0, 0, r);
  const v = veh(type), rows = [], h = back ? Math.PI : 0, dt = 1 / fps;
  let x = -11;
  pose(v, x, -off, h, dt); pose(v, x, -off, h, dt);
  v.craterRide.vx = speed;
  for (let i = 0; i < Math.round((22 / speed) * fps); i++) {
    frame(dt); x += speed * dt; pose(v, x, -off, h, dt);
    const s = v.craterRide;
    rows.push({ x, y: s.y, p: s.pitch * DEG, r: s.roll * DEG });
  }
  return rows;
}
const lo = (rows, k) => Math.min(...rows.map((q) => q[k]));
const hi = (rows, k) => Math.max(...rows.map((q) => q[k]));
const where = (rows, k, val) => rows.find((q) => q[k] === val).x;
const stepOf = (rows, k) => Math.max(...rows.slice(1).map((q, i) => Math.abs(q[k] - rows[i][k])));

describe('vehicles riding shell craters', () => {
  beforeEach(setup);

  it('reads the height drawn at each vertex of the crater mesh', () => {
    for (let n = 0; n < 6; n++) {
      setup(); seed = 3 + n * 7; dig(5, 7, 4.6, n % 3);
      const { spots, mesh, U } = C.live, c = spots[0], A = mesh.geometry.attributes, data = U.relief.value.image.data;
      let err = 0, k = 0;
      for (let v = 0; v < 81; v++) {
        const u = A.mark.array[v * 4], w = A.mark.array[v * 4 + 1];
        if (u * u + w * w > 0.3) continue;
        let sum = 0, m = 0;
        const ci = Math.round(((u + 1) / 2) * 256), cj = Math.round(((w + 1) / 2) * 256);
        for (let j = -6; j < 6; j++) for (let i = -6; i < 6; i++) {
          sum += (data[((Math.floor(c.kind / 3) * 256 + cj + j) * 768 + (c.kind % 3) * 256 + ci + i) * 4 + 2] - 180) / 600;
          m++;
        }
        err += Math.abs((sum / m) * c.r - R.at(A.position.array[v * 3], A.position.array[v * 3 + 2]));
        k++;
      }
      assert.ok(err / k < 0.06, `off by ${err / k}`);
      assert.equal(R.at(5 + 8, 7), 0);
    }
  });

  it('climbs the near rim, dips into the bowl and climbs out', () => {
    const rows = cross('combatTank', 4.6, 0);
    assert.ok(hi(rows.filter((q) => q.x < -2), 'p') > 0.4);
    assert.ok(lo(rows, 'y') < -0.07);
    assert.ok(lo(rows, 'p') < -3 && hi(rows, 'p') > 3);
    assert.ok(where(rows, 'p', lo(rows, 'p')) < 0 && where(rows, 'p', hi(rows, 'p')) > 0);
    assert.ok(stepOf(rows, 'y') < 0.015 && stepOf(rows, 'p') < 0.6);
    assert.ok(Math.abs(rows[rows.length - 1].y) < 0.001);
  });

  it('pitches the nose down into the bowl and rolls toward it', () => {
    dig(0, 0, 6.9);
    for (const h of [0, Math.PI / 2, 2.5]) {
      const c = Math.cos(h), s = Math.sin(h);
      // Bowl ahead of the hull.
      let v = veh(); pose(v, -1.6 * c, -1.6 * s, h);
      assert.ok(v.craterRide.pitch < -0.05);
      assert.ok(world(v, 0, -2).y < world(v, 0, 2).y - 0.2, 'the nose is lower');
      // Bowl astern.
      v = veh(); pose(v, 2.2 * c, 2.2 * s, h);
      assert.ok(v.craterRide.pitch > 0.05);
      assert.ok(world(v, 0, -2).y > world(v, 0, 2).y + 0.2, 'the nose is higher');
      // Bowl on the right: right is (-sin, cos).
      v = veh(); pose(v, 1.4 * s, -1.4 * c, h);
      assert.ok(v.craterRide.roll < -0.08);
      assert.ok(world(v, 1.2, 0).y < world(v, -1.2, 0).y - 0.2, 'the right side is lower');
      assert.ok(Math.hypot(world(v, 1.2, 0).x, world(v, 1.2, 0).z) < 0.5);
      v = veh(); pose(v, -1.4 * s, 1.4 * c, h);
      assert.ok(v.craterRide.roll > 0.08);
      assert.ok(world(v, -1.2, 0).y < world(v, 1.2, 0).y - 0.2, 'the left side is lower');
    }
  });

  it('works in reverse', () => {
    const rows = cross('combatTank', 4.6, 0, { back: true, speed: 4 });
    assert.ok(lo(rows.filter((q) => q.x < -2), 'p') < -0.4, 'the tail climbs the near rim');
    assert.ok(hi(rows, 'p') > 3 && lo(rows, 'p') < -3);
    assert.ok(where(rows, 'p', hi(rows, 'p')) < 0 && where(rows, 'p', lo(rows, 'p')) > 0);
  });

  it('lets long tracks bridge a short crater and light hulls drop in', () => {
    const heavy = cross('siegeTank', 2.6, 1.1), light = cross('trike', 2.6, 0.6);
    assert.ok(lo(heavy, 'y') > -0.02 && hi(heavy, 'p') < 1);
    assert.ok(lo(light, 'y') < lo(heavy, 'y') - 0.01 && hi(light, 'p') > 0.8);
    const tank = cross('combatTank', 4.6, 0), trike = cross('trike', 4.6, 0);
    assert.ok(lo(trike, 'y') < 1.5 * lo(tank, 'y'));
    assert.ok(hi(trike, 'p') > 1.5 * hi(tank, 'p'));
  });

  it('moves alike at 30 and 120 frames a second', () => {
    const a = cross('combatTank', 4.6, 0, { fps: 120 }), b = cross('combatTank', 4.6, 0, { fps: 30 });
    b.forEach((q, i) => {
      assert.ok(Math.abs(q.y - a[i * 4 + 3].y) < 0.005);
      assert.ok(Math.abs(q.p - a[i * 4 + 3].p) < 0.1);
    });
  });

  it('settles a parked hull smoothly when a crater is dug or erased under it', () => {
    const v = veh();
    for (let i = 0; i < 30; i++) { frame(); pose(v, 0.3, -1.2); }
    C.add(0, 0, 6.9, 0, flat);
    const rows = [];
    for (let i = 0; i < 120; i++) { frame(); pose(v, 0.3, -1.2); rows.push({ r: v.craterRide.roll * DEG }); }
    const rest = rows[119].r;
    assert.ok(rest < -6);
    assert.ok(Math.abs(rows[0].r) < 1);
    assert.ok(stepOf(rows, 'r') < 1.2);
    assert.ok(lo(rows, 'r') - rest > -0.08 * Math.abs(rest));
    let turns = 0, was = 0;
    for (const q of rows) {
      if (Math.abs(q.r - rest) < 0.05) continue;
      const sg = Math.sign(q.r - rest);
      if (was && sg !== was) turns++;
      was = sg;
    }
    assert.ok(turns <= 1);
    assert.ok(Math.abs(rows[60].r - rest) < 0.1, 'settled within a second');
    for (let i = 0; i < 30; i++) { frame(); pose(v, 0.3, -1.2); }
    assert.ok(Math.abs(v.craterRide.roll * DEG - rest) < 0.05, 'stays tilted');
    C.erase(0, 0, 20);
    const gone = [{ r: v.craterRide.roll * DEG }];
    for (let i = 0; i < 240; i++) { frame(); pose(v, 0.3, -1.2); gone.push({ r: v.craterRide.roll * DEG }); }
    assert.ok(stepOf(gone, 'r') < 1.2);
    assert.equal(v.craterRide.on, false);
  });

  it('follows ageing, filling, eviction, clearing and restored craters', () => {
    C.add(0, 0, 4.6, 0, flat);
    frame();
    const early = R.at(0, 0);
    for (let i = 0; i < 20; i++) frame();
    const fresh = R.at(0, 0);
    assert.ok(early > fresh * 0.2 && fresh < -0.5);
    C.update(80, eye); frame();
    assert.ok(R.at(0, 0) > fresh * 0.8 && R.at(0, 0) < 0);
    C.clear(); frame();
    assert.equal(R.at(0, 0), 0);
    dig(0, 0);
    for (let i = 0; i < 48; i++) C.add(30 + i * 12, 0, 4.6, 0, flat, 3);
    frame();
    assert.equal(R.at(0, 0), 0);
    setup();
    const v = veh();
    pose(v, 0.3, 0); pose(v, 0.3, 0);
    C.add(0, 0, 6.9, 0, flat, 20);
    C.update(0.6, eye);
    R.end([], DT);
    frame(); pose(v, 0.3, 0);
    assert.ok(Math.abs(v.craterRide.y - R.pose(v, 0.3, 0, 0).y) < 1e-6, 'found in a restored crater');
  });

  it('does not stack overlaps and keeps hard ground shallow', () => {
    dig(0, 0);
    const one = R.at(0, 0);
    dig(0.3, 0); dig(0.6, 0.2); dig(0.1, 0.5);
    let deep = 0;
    for (let x = -3; x < 3; x += 0.2) for (let z = -3; z < 3; z += 0.2) deep = Math.min(deep, R.at(x, z));
    assert.ok(deep > one * 1.3);
    setup(); dig(0, 0, 4.6, 3);
    const rock = R.at(0, 0);
    setup(); under = 'paved'; dig(0, 0, 4.6, 3);
    const paved = R.at(0, 0);
    assert.ok(rock < 0 && rock > one * 0.5);
    assert.ok(paved <= 0 && paved > rock);
  });

  it('leaves undisturbed ground exactly as it was', () => {
    const v = veh(), w = veh(), hill = (x, z) => 0.4 * Math.sin(x * 0.2 + z * 0.1);
    dig(0, 0);
    const c0 = calls;
    for (let i = 0; i < 200; i++) {
      frame();
      for (const q of [v, w]) {
        q.hull = 0.2 * Math.sin(i * 0.05);
        q.obj.position.set(i * 0.1, 0, 30);
        D.FPRide.seatHull(q, DT, i * 0.1, 30, hill, 0);
      }
      R.hull(v, DT, i * 0.1, 30);
      assert.deepEqual(v.obj.position.toArray(), w.obj.position.toArray());
      assert.deepEqual(v.obj.rotation.toArray(), w.obj.rotation.toArray());
    }
    assert.equal(calls, c0);
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(1, 2, 3); cam.rotation.set(0.1, 0.2, 0);
    R.camera(v, cam, 'cabin', 1, 0);
    assert.deepEqual(cam.position.toArray(), [1, 2, 3]);
    assert.equal(cam.rotation.x, 0.1);
  });

  it('keeps x, z and heading and respects aprons and quicksand', () => {
    dig(0, 0, 6.9);
    const v = veh();
    pose(v, 0.3, 0, 0.4);
    assert.deepEqual([v.obj.position.x, v.obj.position.z, v.obj.rotation.y, v.hull], [0.3, 0, D.FPFrame.yaw(0.4), 0.4]);
    const a = veh(); a.apron = () => 0.5;
    pose(a, 0.3, 0);
    assert.equal(a.craterRide.on, false);
    v.sunk = { k: 0.2 };
    let was = v.craterRide.y;
    for (let i = 0; i < 120; i++) {
      frame(); pose(v, 0.3, 0, 0.4);
      assert.ok(Math.abs(v.craterRide.y - was) < 0.04);
      was = v.craterRide.y;
    }
    assert.equal(v.craterRide.on, false);
  });

  it('lets the driver feel it, calms it through zoom and stays above ground', () => {
    dig(0, 0, 6.9);
    const v = veh();
    pose(v, -1.6, 0);
    const look = (mode, zoom, at = 0) => {
      const cam = new THREE.PerspectiveCamera();
      cam.rotation.order = 'YXZ';
      cam.position.set(-1.6, 0.5, 0);
      cam.rotation.set(0, D.FPFrame.yaw(at), 0);
      R.camera(v, cam, mode, zoom, at);
      return { d: cam.getWorldDirection(new THREE.Vector3()), up: new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), y: cam.position.y };
    };
    const seat = look('seat', 1);
    assert.ok(seat.d.y < -0.06, 'the sight dips with the nose');
    assert.ok(look('cabin', 1).d.y < seat.d.y);
    assert.ok(look('chase', 1).d.y < -0.03);
    assert.ok(Math.abs(look('seat', 3).d.y) < 0.3 * Math.abs(seat.d.y));
    assert.ok(look('seat', 1, Math.PI).d.y > 0.06, 'looking astern the view rises');
    assert.ok(look('seat', 1, Math.PI / 2).up.y > 0.05, 'looking right the right side of the view is up');
    assert.ok(seat.y >= 0.8 && look('chase', 1).y >= 1.2);
    v.craterRide.cam[1] = v.craterRide.pitch = 0; v.craterRide.roll = -0.1;
    assert.ok(look('seat', 1).up.y < -0.05, 'the sight rolls with the hull');
  });

  it('keeps a wreck in the crater without a pop', () => {
    dig(0, 0, 6.9);
    const v = veh();
    pose(v, -1, -1);
    const y0 = v.obj.position.y, p0 = v.obj.rotation.x;
    const r = { v, y: y0, spots: [new THREE.Vector3()] };
    R.wreck(r);
    R.end([r], DT);
    assert.ok(Math.abs(r.y - y0) < 1e-6 && Math.abs(v.obj.rotation.x - p0) < 1e-6);
    for (let i = 0; i < 60; i++) { frame(DT, [r]); R.end([r], DT); }
    assert.ok(Math.abs(r.y - y0) < 0.01);
    const saved = R.forget(r, { y: r.y, rx: v.obj.rotation.x, rz: v.obj.rotation.z });
    assert.ok(Math.abs(saved.y) < 1e-9 && Math.abs(saved.rx) < 1e-9 && Math.abs(saved.rz) < 1e-9);
    R.frame(false);
    assert.ok(Math.abs(r.y) < 1e-9 && Math.abs(v.obj.rotation.x) < 1e-9);
  });

  it('opens the depth of occupied bowls only', () => {
    dig(0, 0); dig(30, 0);
    R.end([], DT);
    assert.equal(R.G.uCrN.value, 0);
    pose(veh(), 0, 0);
    assert.equal(R.G.uCrN.value, 1);
    assert.equal(R.G.uCrA.value[0], 0);
    shared.overhead.value = 1;
    assert.equal(R.G.uCrN.value, 0);
    shared.overhead.value = 0;
    assert.equal(R.patch, undefined);
    assert.ok(!read('js/fp/terrain.js').includes('FPCraterRide'));
    const mat = R.mesh.material;
    assert.ok(!/sampler/.test(mat.fragmentShader) && !mat.fragmentShader.includes('$' + '{'));
    assert.ok(mat.fragmentShader.includes('gl_FragDepth') && mat.depthWrite && !mat.colorWrite);
    const m = C.live.mesh.material, d = { uniforms: {}, vertexShader: m.vertexShader, fragmentShader: m.fragmentShader };
    m.onBeforeCompile(d, null);
    assert.ok(!d.fragmentShader.includes('gl_FragDepth'));
    assert.ok(m.fragmentShader.includes('if (keep < 0.01) discard;'));
    assert.equal(m.customProgramCacheKey, decalKey);
    assert.equal(m.onBeforeCompile, decalCompile);
    m.customProgramCacheKey = () => 'later';
    assert.equal(m.customProgramCacheKey(), 'later');
    m.customProgramCacheKey = decalKey;
  });

  const fakeRenderer = (program) => ({
    properties: { get: () => ({ currentProgram: program }) }, calls: [],
    renderBufferDirect(cam, scene, g, mat) { this.calls.push([mat, g.drawRange.count]); },
  });
  const draw = (r, cam, mat = R.mesh.material, scene = { overrideMaterial: null }) => {
    const m = R.mesh, g = m.geometry;
    m.onBeforeRender(r, scene, cam, g, mat);
    const n = g.drawRange.count;
    m.onAfterRender(r, scene, cam, g, mat);
    return n;
  };
  const look = (x, y, z) => { const c = new THREE.PerspectiveCamera(); c.position.set(x, y, z); c.updateMatrixWorld(true); return c; };
  const ground0 = (heightAt) => {
    const g = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BufferGeometry());
    mesh.name = 'terrain'; g.add(mesh);
    return { heightAt, group: g, mesh };
  };

  it('draws nothing with no bowl open and one small draw between ground and hulls', () => {
    R.frame(false);
    const t = ground0(flat), r = fakeRenderer({ diagnostics: { runnable: true } }), cam = look(-10, 4, 0);
    const f = () => { C.update(DT, eye); R.frame(true, game, DT, t, eye, []); };
    for (let i = 0; i < 5; i++) { f(); R.end([], DT); }
    assert.equal(R.mesh.visible, false);
    assert.equal(t.mesh.renderOrder, 0);
    C.add(0, 0, 4.6, 0, flat, 3);
    for (let i = 0; i < 20; i++) f();
    R.end([], DT);
    assert.equal(R.mesh.visible, false);
    pose(veh(), 0, 0);
    assert.equal(R.mesh.visible, true);
    assert.ok(t.mesh.renderOrder < R.mesh.renderOrder && R.mesh.renderOrder < 0);
    assert.equal(draw(r, cam), 600);
    // quicksand lowers the ground and puts it back
    const was = t.mesh.renderOrder;
    t.mesh.renderOrder = -4;
    assert.ok(t.mesh.renderOrder < R.mesh.renderOrder && R.mesh.renderOrder < -3);
    t.mesh.renderOrder = was;
    assert.ok(t.mesh.renderOrder < R.mesh.renderOrder && R.mesh.renderOrder < 0);
    R.frame(false);
    assert.equal(t.mesh.renderOrder, 0);
    assert.equal(R.mesh.visible, false);
  });

  it('opens the bowls in the occlusion pass and keeps them shut behind a dune', () => {
    R.frame(false);
    const t = ground0((x) => 5 * Math.exp(-((x + 15) ** 2) / 10)), r = fakeRenderer({ diagnostics: { runnable: true } });
    const ao = { normalMaterial: new THREE.MeshNormalMaterial(), overrideVisibility() { group.visible = false; }, restoreVisibility() { group.visible = true; } };
    const key = ao.normalMaterial.customProgramCacheKey;
    R.occlusion(ao);
    assert.equal(ao.normalMaterial.customProgramCacheKey, key);
    C.add(0, 0, 4.6, 0, flat, 3);
    for (let i = 0; i < 20; i++) { C.update(DT, eye); R.frame(true, game, DT, t, eye, []); }
    pose(veh(), 0, 0);
    ao.overrideVisibility();
    assert.equal(R.mesh.parent, t.group);
    assert.equal(draw(r, look(-8, 4, 0), ao.normalMaterial, { overrideMaterial: ao.normalMaterial }), 0);
    assert.deepEqual(r.calls, [[R.mesh.material, 600]]);
    ao.restoreVisibility();
    assert.equal(R.mesh.parent, group);
    const look1 = () => R.mesh.geometry.attributes.crSeen.array.slice(0, 242).filter((v, i) => i % 2 === 0);
    const seen = look1();
    assert.ok(seen.every((v) => v > 0.5));
    draw(r, look(-30, 1.5, 0));
    assert.ok(look1().every((v) => v < 0.5));
    R.frame(false);
  });

  it('ends the ride and leaves the ground alone when its shader fails', () => {
    R.frame(false);
    const t = ground0(flat), r = fakeRenderer({ diagnostics: { runnable: false } });
    C.add(0, 0, 4.6, 0, flat, 3);
    for (let i = 0; i < 20; i++) { C.update(DT, eye); R.frame(true, game, DT, t, eye, []); }
    pose(veh(), 0, 0);
    const warn = console.warn;
    console.warn = () => {};
    try { draw(r, look(-8, 4, 0)); } finally { console.warn = warn; }
    assert.ok(R.broken && !R.on && !R.mesh.visible);
    assert.equal(t.mesh.renderOrder, 0);
    assert.equal(t.mesh.visible, true);
    R.broken = false;
    draw(fakeRenderer({ diagnostics: { runnable: true } }), look(-8, 4, 0));
  });

  it('shrinks the baked maps in slices before the first crater', () => {
    dig(0, 0);
    C.clear();
    R.frame(false);
    const relief = C.live.U.relief, was = relief.value;
    relief.value = { image: { data: was.image.data.slice() } };
    const s0 = R.stats.slices, f0 = R.stats.forced;
    assert.equal(R.prepare(0), false);
    let n = 0;
    while (!R.prepare(0) && n < 200) n++;
    assert.ok(n > 10 && R.stats.slices > s0 + 10);
    frame();
    dig(0, 0);
    assert.equal(R.stats.forced, f0);
    assert.ok(R.at(0, 0) < -0.3);
    relief.value = was;
    R.prepare();
  });

  it('follows the drawn frame of a crater and refits when it changes', () => {
    dig(0, 0, 6.9);
    const c = C.live.spots[0], v = veh();
    const rest = () => { for (let i = 0; i < 120; i++) { frame(); pose(v, 0, 0); } };
    rest();
    const y0 = v.craterRide.y, h0 = R.at(0, 0);
    assert.ok(y0 < -0.1);
    c.drawn = { x: 12, z: 0, c: 0, s: 1, st: 1.5, r: 3 };
    rest();
    assert.equal(R.at(0, 0), 0);
    assert.ok(R.at(12, 0) < 0 && R.at(12, 0) > h0);
    assert.equal(v.craterRide.on, false);
    c.drawn.x = 0;
    rest();
    assert.ok(v.craterRide.on && v.craterRide.y > y0 + 0.05);
    assert.ok(Math.abs(v.craterRide.y - R.pose(v, 0, 0, 0).y) < 0.01);
    assert.deepEqual(Array.from(R.G.uCrA.value.slice(0, 3)).map((q) => +q.toFixed(3)), [0, 0, 0.333]);
    assert.deepEqual(Array.from(R.G.uCrB.value.slice(0, 3)).map((q) => +q.toFixed(3)), [0, 1, 0.667]);
    c.drawn = null;
    rest();
    assert.ok(Math.abs(v.craterRide.y - y0) < 0.01);
    assert.ok(Math.abs(R.at(0, 0) - h0) < 0.02);
  });

  it('yields to the hold js/fp/worm.js sets on a tank view hull', () => {
    assert.match(read('js/fp/view.js'), /D\.FPWorm\.carry\(v, dt\)/);
    assert.match(read('js/fp/worm.js'), /H = u\.sunk = \{ k: 0/);
    dig(0, 0, 6.9);
    const v = veh(), worm = D.FPWorm;
    pose(v, 0, 0);
    assert.equal(R.G.uCrN.value, 1);
    D.FPWorm = { busy: true, debug: () => ({ worms: [{ pit: { x: 0, z: 0, r: 5 }, group: { visible: true } }] }) };
    try { pose(v, 0, 0); assert.equal(R.G.uCrN.value, 0); } finally { D.FPWorm = worm; }
  });

  it('stays out of other views, multiplayer and replays, and can be turned off', () => {
    dig(0, 0, 6.9);
    for (const k of ['multiplayer', 'replay', 'spectator']) {
      R.frame(true, { [k]: true }, DT, land, eye, []);
      assert.equal(R.on, false);
      const v = veh(); pose(v, 0, 0);
      assert.equal(v.obj.position.y, 0);
    }
    R.frame(false, {}, DT, land, eye, []);
    assert.equal(R.on, false);
    R.off = true; frame();
    assert.equal(R.on, false);
    R.off = false; frame();
    assert.equal(R.on, true);
    const v = veh();
    v.apron = () => { throw new Error('forced'); };
    const warn = console.warn;
    console.warn = () => {};
    try { pose(v, 0, 0); } finally { console.warn = warn; }
    assert.ok(R.broken && !R.on);
    assert.equal(v.obj.position.y, 0);
    assert.equal(R.G.uCrN.value, 0);
  });

  it('is wired into the tank view alone and draws no dice', () => {
    assert.match(read('index.html'), /jolt\.js"><\/script>\s*<script src="js\/fp\/craterride\.js">/);
    const c0 = calls;
    R.frame(false);
    R.attach(C, group, THREE);
    dig(0, 0);
    const c1 = calls, v = veh();
    for (let i = 0; i < 20; i++) { C.update(DT, eye); const k = calls; R.frame(true, game, DT, land, eye, []); pose(v, 0, 0); assert.equal(calls, k); }
    assert.ok(c1 >= c0);
    assert.ok(!/Math\.random\(/.test(read('js/fp/craterride.js')));
    const view = read('js/fp/view.js');
    assert.match(view, /FPCraterRide\.frame\(!!me && !cmd && !st\.flight/);
    assert.ok(view.indexOf('FPCraterRide.hull(v') < view.indexOf('FPJolt.frame(game'));
    assert.ok(view.indexOf("FPCraterRide.camera(v, camera, 'chase'") < view.indexOf("FPJolt.camera(v, camera, 'chase'"));
    for (const f of ['drive', 'crash', 'command', 'flyover']) assert.ok(!read(`js/fp/${f}.js`).includes('FPCraterRide'));
  });

  it('rides the craters that shells dig through effects.js', () => {
    R.frame(false);
    const fx = D.FPEffects.create(THREE, new THREE.Scene()), cam = new THREE.PerspectiveCamera();
    cam.position.set(300, 3, 280);
    fx.setView(cam, () => 0, () => 'sand');
    fx.impact({ x: 300, y: 0.6, z: 300 }, 'shell', false, 'ground');
    for (let i = 0; i < 10; i++) fx.update(0.1);
    R.frame(true, {}, DT, land, eye, []);
    assert.equal(R.count, 1);
    assert.ok(R.at(300, 300) < -0.3);
    fx.churn([{ x: 300, z: 300, erase: 20 }]);
    for (let i = 0; i < 40; i++) fx.update(0.1);
    R.frame(true, {}, DT, land, eye, []);
    assert.equal(R.at(300, 300), 0);
    R.frame(false);
  });
});
