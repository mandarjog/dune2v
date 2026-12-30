'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'dress', 'works', 'machinery', 'turrets', 'ruins', 'site', 'buildsite']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, scene, game, time = 10;
const DT = 1 / 20;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
  game = { fx: [], buildings: [], units: [], projectiles: [], power: { player: { ratio: 1 } } };
});
afterEach(() => { D.FPSite.clear(); D.FPRuins.clear(); scene.clear(); game.buildings = []; game.units = []; game.fx = []; game.power.player.ratio = 1; D.FPMachinery.off = false; });

function make(type, id, p = 1) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id, type, owner: 'player', tileX: 0, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: p };
  game.buildings.push(b);
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  obj.position.set(tileW * 5, 0, tileH * 5);
  scene.add(obj);
  const v = { obj, id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  return { b, v, m: v.parts.movers[0], units: new Map() };
}
function frame(S, dt = DT) {
  const { b, v } = S;
  time += dt;
  if (v.site || b.buildProgress < 1) { D.FPBuildSite.begin(game, { time }, null); D.FPSite.sync(THREE, b, v, dt, 30, null); }
  assert.equal(D.FPMachinery.sync(game, b, v, dt, time, S.units), b.buildProgress >= 1);
  D.FPScars.sync(game, b, v, dt);
  D.FPDress.sync(THREE, b, v, 30, game);
}
function view(type, id) {
  const S = make(type, id);
  D.FPDress.ahead(THREE, S.b, 1e9);
  frame(S); frame(S);
  S.M = S.v.machine.list[0];
  return S;
}
const run = (S, sec, fn) => { for (let i = 0; i < sec / DT; i++) { frame(S); if (fn) fn(i); } };

/** Cells of 0.25 m that the standing building fills. */
function solid(v) {
  const C = 0.25, cells = new Set(), key = (x, y, z) => (Math.floor(x / C) + 200) * 1e6 + (Math.floor(y / C) + 200) * 1000 + Math.floor(z / C) + 200;
  for (const o of v.obj.children.find((c) => c.name === 'body').children) {
    const a = o.geometry.attributes.position.array;
    for (let k = 0; k < a.length; k += 9) {
      if (Math.max(a[k + 1], a[k + 4], a[k + 7]) < 0.85) continue;
      const L = Math.max(Math.hypot(a[k] - a[k + 3], a[k + 1] - a[k + 4], a[k + 2] - a[k + 5]), Math.hypot(a[k] - a[k + 6], a[k + 1] - a[k + 7], a[k + 2] - a[k + 8]), Math.hypot(a[k + 3] - a[k + 6], a[k + 4] - a[k + 7], a[k + 5] - a[k + 8]));
      const n = Math.min(100, Math.ceil(L / 0.2) + 1);
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const u = i / n, w = j / n, s = 1 - u - w; cells.add(key(a[k] * s + a[k + 3] * u + a[k + 6] * w, a[k + 1] * s + a[k + 4] * u + a[k + 7] * w, a[k + 2] * s + a[k + 5] * u + a[k + 8] * w)); }
    }
  }
  return (x, y, z) => cells.has(key(x, y, z));
}
/** The first point of the meshes under `root` for which `hit` holds, in the model's frame. */
function firstHit(v, root, hit, keep = () => true) {
  v.obj.updateMatrixWorld(true);
  const o0 = v.obj.position;
  let found = null;
  root.traverseVisible((o) => {
    if (found || !o.isMesh) return;
    const a = o.geometry.attributes.position.array, e = o.matrixWorld.elements;
    for (let i = 0; i < a.length; i += 9) {
      const x = a[i], y = a[i + 1], z = a[i + 2];
      if (!keep(x, y, z, o)) continue;
      const p = [e[0] * x + e[4] * y + e[8] * z + e[12] - o0.x, e[1] * x + e[5] * y + e[9] * z + e[13] - o0.y, e[2] * x + e[6] * y + e[10] * z + e[14] - o0.z];
      if (hit(...p)) { found = o.parent.name + ' at ' + p.map((q) => q.toFixed(2)); return; }
    }
  });
  return found;
}
function bounds(root) {
  root.updateMatrixWorld(true);
  const B = new THREE.Box3(), q = new THREE.Box3();
  root.traverseVisible((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); B.union(q.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)); } });
  return B;
}

describe('working machinery seen from the tank', () => {
  it('is loaded after works.js and driven only in the tank view', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /js\/fp\/works\.js"><\/script>\s*<script src="js\/fp\/machinery\.js">/);
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    assert.match(src, /!cmd && !st\.flight && D\.FPMachinery/);
  });

  it('eases into and out of every move', () => {
    const g = D.FPMachinery.glide;
    assert.equal(g(0, 0.3), 0); assert.equal(g(1, 0.3), 1);
    assert.ok(g(0.02, 0.3) < 0.002 && 1 - g(0.98, 0.3) < 0.002);
    let last = 0;
    for (let i = 1; i <= 100; i++) { const s = g(i / 100, 0.3); assert.ok(s >= last); last = s; }
  });

  it('lifts loads between yard and roof without touching the building', () => {
    for (const id of [3, 4, 5]) {
      const S = view('constructionYard', id), M = S.M, R = S.v.dress.rig, hit = solid(S.v);
      let lo = 99, hi = -99, r0 = 99, r1 = 0, still = 0, va = 0, a = M.a, worst = 0, sway = 0;
      const rested = M.loads.map((s, i) => ({ s, p: null, i }));
      run(S, 130, (i) => {
        lo = Math.min(lo, M.h); hi = Math.max(hi, M.h); r0 = Math.min(r0, M.r); r1 = Math.max(r1, M.r);
        if (!M.cur) still++;
        const sp = (M.a - a) / DT; a = M.a; worst = Math.max(worst, Math.abs(sp - va)); va = sp;
        sway = Math.max(sway, Math.hypot(M.sw.x, M.sw.z));
        if (i % 8) return;
        assert.equal(firstHit(S.v, R.hook, hit, (x, y, z, o) => o.parent.name !== 'load' || y > 0.3), null);
        assert.equal(firstHit(S.v, S.v.dress.jib, hit, (x, y, z, o) => o.parent === S.v.dress.jib && x < -3), null);
        for (const q of rested) {
          const g = R.loads[q.i];
          if (M.loads[q.i] < 0) { q.p = null; continue; }
          const p = g.getWorldPosition(new THREE.Vector3());
          if (q.p && q.s === M.loads[q.i]) assert.ok(p.distanceTo(q.p) < 1e-6, 'a load set down stays put');
          q.p = p; q.s = M.loads[q.i];
        }
      });
      assert.ok(M.lifts >= 3, 'lifts ' + M.lifts);
      assert.ok(hi - lo > 6 && r1 - r0 > 3, 'hoist and trolley run');
      assert.ok(still > 100, 'pauses between moves');
      assert.ok(worst < 0.05, 'slew changes gently ' + worst);
      assert.ok(sway > 0.03 && sway <= 0.31, 'sway ' + sway);
      scene.clear();
    }
  });

  it('rests the gantry until a vehicle is repaired, then works near it', () => {
    const S = view('repairYard', 7), M = S.M, R = S.v.dress.rig, hit = solid(S.v);
    const at = () => [M.x.x, M.z.x, M.h.x];
    const p0 = at();
    run(S, 10);
    assert.deepEqual(at(), p0);
    const u = { id: 90, type: 'combatTank', owner: 'player', x: 2.2, y: 2.5, facing: 0, hp: 50, hpMax: 100, _repairing: true };
    game.units = [u];
    let moved = 0, last = at();
    run(S, 30, (i) => {
      const p = at(); moved += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]); last = p;
      if (i % 8 === 0) assert.equal(firstHit(S.v, R.hook, hit), null);
    });
    assert.ok(moved > 10, 'works ' + moved);
    assert.ok(M.z.x > 0, 'on the side of the vehicle');
    // A vehicle on the pad itself is kept clear of.
    Object.assign(u, { x: 1.6, y: 1.0, facing: Math.PI / 2 });
    S.units.set(90, { hull: u.facing, obj: { position: new THREE.Vector3(16, 0.3, 10) }, info: { height: 3.6, len: 8, half: 2 } });
    run(S, 6);
    run(S, 20, (i) => { if (i % 5 === 0) assert.equal(firstHit(S.v, R.hook, (x, y, z) => Math.abs(x - 1) < 2 && Math.abs(z) < 4 && y < 3.9), null); });
    u._repairing = false;
    run(S, 30);
    assert.equal(M.phase, 'rest');
    assert.equal(M.z.x, D.FPMachinery.GANTRY.park.z);
  });

  it('runs down and spins up with power, and labours when hurt', () => {
    for (const type of ['radar', 'windtrap', 'refinery']) {
      const S = view(type, 11), M = S.M, full = M.w;
      assert.ok(full > 0);
      game.power.player.ratio = 0.2;
      let w = M.w, t = 0;
      while (M.w > 0 && t < 20) { frame(S); assert.ok(w - M.w < full * 0.05); w = M.w; t += DT; }
      assert.ok(t > 2 && t < 15, type + ' coasts ' + t);
      const a = S.m.rotation.y;
      run(S, 2);
      assert.equal(S.m.rotation.y, a);
      game.power.player.ratio = 1;
      frame(S);
      assert.ok(M.w > 0 && M.w < full * 0.05);
      run(S, 10);
      assert.ok(Math.abs(M.w - full) < 1e-9);
      S.b.hp = 20;
      run(S, 10);
      assert.ok(M.w < full * 0.8 && M.w > 0.1 * full);
      scene.clear();
    }
  });

  it('brakes the crane gently when power fails', () => {
    const S = view('constructionYard', 3), M = S.M;
    let va = 0, a = M.a;
    for (let i = 0; i < 600 && Math.abs(va) < 0.15; i++) { frame(S); va = (M.a - a) / DT; a = M.a; }
    assert.ok(Math.abs(va) >= 0.15);
    game.power.player.ratio = 0;
    frame(S);
    assert.ok(Math.abs((M.a - a) / DT) > Math.abs(va) * 0.8);
    run(S, 2);
    const h = [M.a, M.r, M.h];
    run(S, 3);
    assert.deepEqual([M.a, M.r, M.h], h);
  });

  it('shows the old motion and shapes to a view that borrows the model', () => {
    for (const type of ['constructionYard', 'repairYard', 'radar', 'silo']) {
      const S = view(type, 13);
      run(S, 3);
      const mine = [S.m.rotation.y, S.m.position.z];
      const ref = D.FPModels.parts(D.FPModels.building(type, 'player', S.b.tileW, S.b.tileH));
      D.FPModels.animate(ref, time + 13 * 1.7);
      new THREE.Scene().add(S.v.obj);
      assert.equal(S.m.rotation.y, ref.movers[0].rotation.y);
      assert.equal(S.m.position.z, ref.movers[0].position.z);
      assert.ok(S.m.children[0].visible);
      if (S.v.dress.jib) assert.ok(!S.v.dress.jib.visible);
      scene.add(S.v.obj);
      assert.deepEqual([S.m.rotation.y, S.m.position.z], mine);
    }
  });

  it('gives every new mesh its building damage and falls with it', () => {
    for (const type of ['constructionYard', 'repairYard', 'radar']) {
      const S = view(type, 17);
      let n = 0;
      S.v.dress.jib.traverse((o) => {
        if (!o.isMesh) return;
        n++;
        assert.ok(o.material.userData.worn, type);
        let q = o.parent; while (q && !q.gear) q = q.parent;
        assert.equal(q, S.m);
        assert.ok(o.geometry.attributes.position.array.every(Number.isFinite));
      });
      assert.ok(n > 1);
      game.fx.push({ kill: 'building', x: S.b.tileW / 2, y: S.b.tileH / 2 });
      assert.ok(D.FPRuins.fall(THREE, game, S.v, { heightAt: () => 0.3 }, null, { x: 10, z: 40 }), type);
      for (let t = 0; t < 3; t += 0.1) D.FPRuins.update(0.1);
      D.FPRuins.clear(); game.fx = [];
    }
  });

  it('takes over from a construction site without a jump', () => {
    D.FPBuildSite.wait = 1e9;
    for (const type of ['repairYard', 'radar']) {
      const S = make(type, 21, 0.9);
      frame(S, 1); S.b.buildProgress = 0.995; frame(S, 1);
      const A = bounds(S.m);
      S.b.buildProgress = 1;
      frame(S, 0);
      assert.ok(!S.v.site && S.v.dress && S.v.dress.rig);
      const B = bounds(S.m);
      assert.ok(A.min.distanceTo(B.min) < 0.3 && A.max.distanceTo(B.max) < 0.3, `${type}: ${A.min.toArray()} ${B.min.toArray()}`);
      scene.clear();
    }
  });
});
