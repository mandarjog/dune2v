'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'ownhull', 'hulk', 'lightkit', 'tankkit']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE;
const HOUSES = ['atreides', 'harkonnen', 'ordos'];
const hullOf = (o) => o.children[0].levels[0].object;
const models = [];

function build(house, type, piloted) {
  const was = D.Seats.houseId;
  D.Seats.houseId = () => house;
  try { return D.FPWW1.build(type, 'player', piloted); } finally { D.Seats.houseId = was; }
}
const meshes = (o) => { const l = []; o.traverse((m) => { if (m.isMesh) l.push(m); }); return l; };
const count = (g) => (g.index ? g.index.count : g.attributes.position.count);
const at = (g, i) => (g.index ? g.index.array[i] : i);
const added = (g) => {
  const from = g.userData.tankKit.from, P = g.attributes.position.array, out = new Float32Array((count(g) - from) * 3);
  for (let i = from; i < count(g); i++) for (let c = 0; c < 3; c++) out[(i - from) * 3 + c] = P[at(g, i) * 3 + c];
  return out;
};
const moving = (g) => {
  const A = g.attributes, out = [];
  for (let j = 0; j < count(g); j++) { const i = at(g, j); if (A.run.array[i * 4 + 3]) out.push(...A.position.array.subarray(i * 3, i * 3 + 3), ...A.run.array.subarray(i * 4, i * 4 + 4)); }
  return out;
};
function crosses(P, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  for (let i = 0; i < P.length; i += 9) {
    const ax = P[i], ay = P[i + 1], az = P[i + 2], bx = P[i + 3], by = P[i + 4], bz = P[i + 5], cx = P[i + 6], cy = P[i + 7], cz = P[i + 8];
    if ((ax < x0 && bx < x0 && cx < x0) || (ax > x1 && bx > x1 && cx > x1) || (ay < y0 && by < y0 && cy < y0) || (ay > y1 && by > y1 && cy > y1) || (az < z0 && bz < z0 && cz < z0) || (az > z1 && bz > z1 && cz > z1)) continue;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
    const det = ux * px + uy * py + uz * pz;
    if (Math.abs(det) < 1e-12) continue;
    const tx = a.x - ax, ty = a.y - ay, tz = a.z - az;
    const u = (tx * px + ty * py + tz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t >= 0 && t <= 1) return true;
  }
  return false;
}

const marks = (g) => {
  const A = g.attributes, out = [];
  for (let j = 0; j < count(g); j++) if (Math.round(A.surf.array[at(g, j) * 4]) === 7) { const i = at(g, j); out.push(...A.position.array.subarray(i * 3, i * 3 + 3)); }
  return out;
};
const sum = (g) => { let s = 0; const P = added(g); for (let i = 0; i < P.length; i++) s += P[i] * ((i % 7) + 1); return Math.round(s * 100); };

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  for (const h of HOUSES) for (const type of ['combatTank', 'siegeTank']) {
    const tpl = build(h, type, false);
    D.FPWW1.numberSpots(tpl);
    const obj = tpl.clone(true), src = meshes(obj).map((m) => [m.geometry, m.material]);
    const all = [obj, 1, 2, 3, 4].map((o) => (o === obj ? o : tpl.clone(true)));
    let calls = 0, slices = 0;
    const r = Math.random;
    Math.random = () => { calls++; return r(); };
    while (!D.FPTankKit.prepare(THREE, obj, 0.1) && slices < 500) slices++;
    const ok = D.FPTankKit.fit(THREE, obj, 0);
    for (let i = 1; i < 5; i++) D.FPTankKit.fit(THREE, all[i], i);
    Math.random = r;
    all.forEach((o) => o.updateMatrixWorld(true));
    models.push({ key: obj.userData.key, tpl, obj, all, src, ok, calls, slices });
  }
});

describe('fittings and loads of tanks the player does not drive', () => {
  it('rebuilds all six tanks inside the meshes they had', () => {
    assert.equal(models.length, 6);
    for (const m of models) {
      assert.ok(m.ok, m.key);
      assert.ok(m.slices > 3, m.key + ' is built in slices');
      assert.equal(m.calls, 0, 'Math.random is left alone');
      const now = meshes(m.obj), plain = meshes(m.tpl);
      assert.equal(now.length, m.src.length, m.key + ' adds no mesh');
      now.forEach((o, i) => {
        assert.equal(plain[i].geometry, m.src[i][0], 'the shared model is untouched');
        assert.equal(o.material, m.src[i][1]);
        assert.deepEqual(Object.keys(o.geometry.attributes).sort(), Object.keys(m.src[i][0].attributes).sort());
        if (o.name === 'barrel') assert.equal(o.geometry, m.src[i][0]);
      });
      const g = hullOf(m.obj).geometry;
      assert.equal(D.FPTankKit.plain(g), m.src[0][0]);
      const built = D.FPTankKit.stats.models[m.key];
      assert.ok(built.after[0] - built.before[0] < 4500, m.key + ' stays within budget');
      for (const o of m.all) for (const l of o.children[0].levels) for (const k of Object.keys(l.object.geometry.attributes)) assert.ok(l.object.geometry.attributes[k].array.every(Number.isFinite));
    }
    assert.equal(D.FPTankKit.stats.failed, 0);
  });

  it('gives each tank a load of its own and keeps it', () => {
    const K = D.FPTankKit;
    for (let i = 0; i < 50; i += 5) assert.equal(new Set([0, 1, 2, 3, 4].map((j) => K.loadOf(i + j))).size, 5);
    for (const m of models) {
      assert.equal(new Set(m.all.map((o) => sum(hullOf(o).geometry))).size, 5, m.key);
      for (const o of m.all) {
        const [a, b] = o.children[0].levels.map((l) => l.object.geometry.userData.tankKit);
        assert.equal(a.load, b.load, 'the far model carries the same load');
        assert.deepEqual(a.list, b.list);
        assert.ok(a.list.filter(Boolean).length >= 4, m.key);
      }
      const g = hullOf(m.all[3]).geometry, o = m.tpl.clone(true);
      K.fit(THREE, o, 3);
      assert.equal(hullOf(o).geometry, g);
      K.strip(o);
      K.fit(THREE, o, 3);
      assert.equal(hullOf(o).geometry, g);
      K.strip(o);
    }
  });

  it('keeps tracks, guns, exhausts, insignia and silhouette', () => {
    for (const m of models) {
      const s = m.src[0][0], w = moving(s), q0 = marks(s);
      assert.equal(JSON.stringify(m.obj.userData), JSON.stringify(m.tpl.userData));
      const a = D.FPWW1.mounts(m.obj), b = D.FPWW1.mounts(m.tpl);
      a.forEach((q, i) => {
        assert.deepEqual(q.t.position.toArray(), b[i].t.position.toArray());
        assert.deepEqual(q.muzzle.position.toArray(), b[i].muzzle.position.toArray());
        assert.deepEqual(q.arc, b[i].arc);
      });
      s.computeBoundingBox();
      const grow = s.boundingBox.clone().expandByScalar(0.35);
      const A = s.attributes, links = new Map();
      for (let i = 0; i < A.run.count; i++) if (A.run.array[i * 4 + 3] === 1) {
        const k = A.run.array[i * 4] + ',' + A.run.array[i * 4 + 1] + ',' + Math.sign(A.position.array[i * 3]);
        const l = links.get(k) || { z: A.run.array[i * 4], y: A.run.array[i * 4 + 1], x0: 9, x1: -9 };
        l.x0 = Math.min(l.x0, A.position.array[i * 3]); l.x1 = Math.max(l.x1, A.position.array[i * 3]);
        links.set(k, l);
      }
      const L = [...links.values()];
      for (const o of m.all) {
        const g = hullOf(o).geometry, u = moving(g), q = marks(g), P = added(g);
        assert.ok(u.length === w.length && u.every((v, i) => v === w[i]), m.key + ' tracks');
        assert.ok(q.length === q0.length && q.every((v, i) => v === q0[i]), m.key + ' insignia');
        assert.ok(grow.containsBox(g.boundingBox), m.key + ' silhouette ' + g.boundingBox.min.toArray() + ' ' + g.boundingBox.max.toArray() + ' was ' + s.boundingBox.min.toArray() + ' ' + s.boundingBox.max.toArray());
        for (let i = 0; i < P.length; i += 3) for (const l of L) {
          if (P[i] > l.x0 + 0.03 && P[i] < l.x1 - 0.03 && Math.hypot(P[i + 1] - l.y, P[i + 2] - l.z) < 0.06) assert.fail(m.key + ' part in the track at ' + Array.from(P.subarray(i, i + 3)).map((v) => v.toFixed(2)));
        }
        for (const p of m.obj.userData.pipes) for (let i = 0; i < P.length; i += 3) {
          if (Math.hypot(P[i] - p.at[0] - p.dir[0] * 0.15, P[i + 1] - p.at[1] - p.dir[1] * 0.15, P[i + 2] - p.at[2] - p.dir[2] * 0.15) < 0.08) assert.fail(m.key + ' part over the exhaust');
        }
      }
    }
  });

  it('leaves numbers and insignia uncovered', () => {
    for (const m of models) for (const o of m.all) {
      const g = hullOf(o).geometry, P = added(g);
      for (const s of D.FPWW1.numberSpots(o)) {
        if (s.host) continue;
        const inv = s.m.clone().invert(), v = new THREE.Vector3();
        for (let i = 0; i < P.length; i += 3) {
          v.fromArray(P, i).applyMatrix4(inv);
          const z = v.z + s.bx * v.x * v.x + s.by * v.y * v.y;
          if (Math.abs(v.x) < s.w * 0.45 && Math.abs(v.y) < s.h * 0.45 && z > 0.008 && z < 0.25) assert.fail(m.key + ' covers the ' + s.side + ' number at ' + Array.from(P.subarray(i, i + 3)).map((q) => q.toFixed(2)));
        }
      }
      const list = D.FPTankKit.clearance(g).marks;
      assert.ok(list.length >= 2);
      for (const b of list) {
        const side = Math.sign(b[0]), x = side > 0 ? b[3] : b[0];
        for (let i = 0; i < P.length; i += 3) {
          const out = (P[i] - x) * side;
          if (out > 0 && out < 0.3 && P[i + 1] > b[1] && P[i + 1] < b[4] && P[i + 2] > b[2] && P[i + 2] < b[5]) assert.fail(m.key + ' covers an insignia');
        }
      }
    }
  });

  it('keeps clear of the guns through their sweep', () => {
    for (const m of models) for (const o of m.all) {
      const P = added(hullOf(o).geometry), Q = m.src[0][0].attributes.position.array;
      for (const q of D.FPWW1.mounts(o)) {
        const len = -q.muzzle.position.z - 0.1, c = q.t.position, near = [], was = [];
        for (const [S, out] of [[P, near], [Q, was]]) for (let i = 0; i < S.length; i += 9) {
          if (Math.hypot(S[i] - c.x, S[i + 2] - c.z) < len + 1.2 && Math.abs(S[i + 1] - c.y) < 1.2) for (let k = 0; k < 9; k++) out.push(S[i + k]);
        }
        for (let i = 0; i <= 10; i++) for (const pitch of [-0.08, 0, 0.05]) {
          const yaw = q.arc[0] + ((2 * i) / 10 - 1) * q.arc[1];
          D.FPWW1.aim([q], yaw, 0, pitch);
          q.t.updateMatrixWorld(true);
          for (const [x, y] of [[0, 0], [0.05, 0], [-0.05, 0], [0, -0.05], [0, 0.05]]) {
            const a = new THREE.Vector3(x, y, -0.2).applyMatrix4(q.gun.matrixWorld), b = new THREE.Vector3(x, y, -len).applyMatrix4(q.gun.matrixWorld);
            if (crosses(near, a, b) && !crosses(was, a, b)) assert.fail(`${m.key} gun hits a new part at yaw ${yaw.toFixed(2)}, pitch ${pitch}`);
          }
        }
        q.t.rotation.y = 0;
      }
    }
  });

  it('leaves piloted tanks and light vehicles alone', () => {
    const K = D.FPTankKit;
    for (const [type, p] of [['combatTank', true], ['siegeTank', true], ['quad', false], ['trike', false]]) {
      const o = build('ordos', type, p).clone(true), src = meshes(o).map((q) => q.geometry);
      assert.equal(K.fit(THREE, o, 4), false);
      K.sync(THREE, new Map([[4, { obj: o, u: { id: 4 }, driven: p }]]), true);
      meshes(o).forEach((q, i) => assert.equal(q.geometry, src[i]));
    }
    const o = models[0].tpl.clone(true);
    K.sync(THREE, new Map([[4, { obj: o, u: { id: 4 }, driven: true }]]), true);
    assert.equal(K.wears(o), false);
  });

  it('comes off outside the tank view, when switched off and when removed', () => {
    const K = D.FPTankKit, m = models[0], o = m.tpl.clone(true), scene = new THREE.Scene();
    scene.add(o);
    const views = new Map([[7, { obj: o, u: { id: 7 } }]]);
    const plain = () => meshes(o).every((q, i) => q.geometry === m.src[i][0]);
    K.sync(THREE, views, false);
    assert.ok(plain());
    K.sync(THREE, views, true);
    assert.equal(hullOf(o).geometry.userData.tankKit.load, K.loadOf(7));
    K.sync(THREE, views, false);
    assert.ok(plain());
    K.sync(THREE, views, true);
    K.off = true;
    K.sync(THREE, views, true);
    assert.ok(plain());
    assert.equal(K.fit(THREE, o, 7), false);
    K.off = false;
    K.sync(THREE, views, true);
    assert.ok(K.wears(o));
    scene.remove(o);
    assert.ok(plain());
  });

  it('limits casters, stays out of the occlusion pass and thins out with distance', () => {
    const K = D.FPTankKit, o = models[2].tpl.clone(true);
    K.fit(THREE, o, 3);
    const m = hullOf(o), g = m.geometry, k = g.userData.tankKit, n = count(g);
    let painted = 0;
    m.onBeforeRender = () => painted++;
    K.sync(THREE, new Map([[3, { obj: o, u: { id: 3 } }]]), true);
    assert.ok(k.cast > k.from && k.cast < k.core && k.core < k.mid && k.mid < k.flat && k.flat < n);
    m.onBeforeShadow(null, m, null, null, g);
    assert.equal(g.drawRange.count, k.cast);
    m.onAfterShadow(null, m, null, null, g);
    assert.equal(g.drawRange.count, Infinity);
    for (const q of models) {
      K.fit(THREE, q.obj, 0);
      const h = hullOf(q.obj).geometry, j = h.userData.tankKit, all = count(h), ends = new Set(j.cuts.flat());
      assert.equal(K.shown(h, 10), all);
      assert.equal(K.shown(h, 60), j.core);
      for (let e = 10; e < 50; e += 0.25) {
        const step = K.shown(h, e) - K.shown(h, e + 0.25);
        assert.ok(step >= 0 && step <= (all - j.from) * 0.08, q.key + ' thins out gradually');
        assert.ok(ends.has(K.shown(h, e)), 'whole fittings only');
      }
      assert.ok(K.shown(h, 40) - j.from < (all - j.from) * 0.85, q.key + ' is lighter from afar');
      assert.ok(j.ao - j.from < 600, q.key + ' keeps fittings out of the occlusion pass');
    }
    const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 100);
    cam.position.set(0, 0, 50); cam.updateMatrixWorld();
    m.onBeforeRender(null, {}, cam, g);
    assert.equal(g.drawRange.count, k.core);
    assert.equal(painted, 1, 'the paint hook still runs');
    m.onAfterRender(null, {}, cam, g);
    assert.equal(g.drawRange.count, Infinity);
    cam.fov = 15; cam.updateProjectionMatrix();
    m.onBeforeRender(null, {}, cam, g);
    assert.equal(g.drawRange.count, n, 'the sight brings the whole kit back');
    m.onBeforeRender(null, { overrideMaterial: {} }, cam, g);
    assert.equal(g.drawRange.count, k.ao);
    m.onAfterRender(null, {}, cam, g);
    K.strip(o);
    m.onBeforeRender(null, {}, cam, m.geometry);
    assert.equal(m.geometry.drawRange.count, Infinity);
    K.sync(THREE, new Map(), false);
  });

  it('burns with the wreck', () => {
    const m = models[5], o = m.tpl.clone(true), K = D.FPTankKit;
    K.fit(THREE, o, 2);
    const g = hullOf(o).geometry;
    D.FPWW1.wreck(o);
    assert.equal(hullOf(o).geometry, g);
    assert.ok(K.wears(o));
    assert.ok(D.FPHulk.make(THREE, o, () => 0, 7));
    assert.ok(o.broken.pieces.length > 0);
  });

  it('shares the hull and the fixed fittings between the five loads', () => {
    const K = D.FPTankKit, seen = new Set();
    let bytes = 0;
    for (const m of models) {
      for (const o of m.all) K.fit(THREE, o, m.all.indexOf(o));
      for (const l of [0, 1]) {
        const gs = m.all.map((o) => o.children[0].levels[l].object.geometry);
        const fixed = K.share(gs[0]).core.attributes.position.count;
        for (const g of gs) {
          assert.equal(K.share(g).core, K.share(gs[0]).core);
          for (const k of Object.keys(g.attributes)) {
            assert.equal(g.attributes[k], gs[0].attributes[k]);
            const b = g.attributes[k].array.buffer;
            if (!seen.has(b)) { seen.add(b); bytes += b.byteLength; }
          }
          bytes += g.index.array.byteLength;
          const held = K.share(g).held;
          const p0 = new THREE.Vector3();
          for (let i = 0; i < count(g); i++) {
            const v = at(g, i);
            if (p0.fromArray(g.attributes.position.array, v * 3).distanceTo(g.boundingSphere.center) > g.boundingSphere.radius + 1e-4) assert.fail('outside its sphere');
            if (v >= fixed && !held.some((h) => v >= h.a && v < h.b)) assert.fail('draws another load');
            const p = g.attributes.position.array;
            for (let c = 0; c < 3; c++) if (p[v * 3 + c] < g.boundingBox.min.getComponent(c) - 1e-4 || p[v * 3 + c] > g.boundingBox.max.getComponent(c) + 1e-4) assert.fail('outside its bounds');
          }
        }
      }
    }
    assert.ok(bytes < 50e6, bytes + ' bytes');
    assert.equal(bytes, K.stats.bytes);
  });

  it('shades equal corners once and keeps every corner of the hull', () => {
    const K = D.FPTankKit;
    let corners = 0, shaded = 0;
    for (const m of models) for (const l of [0, 1]) {
      const g = m.all[0].children[0].levels[l].object.geometry, from = g.userData.tankKit.from, I = g.index.array;
      const bits = Object.values(g.attributes).map((a) => [new Uint32Array(a.array.buffer, a.array.byteOffset, a.array.length), a.itemSize]);
      for (let i = 0; i < from; i++) {
        if (I[i] > i) assert.fail('corner ' + i + ' points ahead');
        if (I[i] === i) continue;
        for (const [b, k] of bits) for (let c = 0; c < k; c++) if (b[I[i] * k + c] !== b[i * k + c]) assert.fail('corner ' + i + ' changed');
      }
      for (let i = from; i < I.length; i++) if (I[i] < from) assert.fail('a fitting points into the hull');
      corners += I.length; shaded += new Set(I).size;
    }
    assert.ok(shaded < corners * 0.75, shaded + ' of ' + corners);
  });

  it('keeps two wreck variants for all loads of a model', () => {
    const K = D.FPTankKit, H = D.FPHulk, m = models[3], v0 = H.stats.variants, l0 = H.stats.loads, sizes = new Set();
    for (let i = 0; i < 40; i++) {
      const o = m.tpl.clone(true);
      K.fit(THREE, o, i);
      const share = K.share(hullOf(o).geometry);
      D.FPWW1.wreck(o);
      assert.ok(H.make(THREE, o, () => 0, i));
      const g = hullOf(o).geometry;
      assert.equal(g.index, null);
      for (const p of o.broken.pieces) assert.ok(p.a >= o.broken.from && p.b <= g.attributes.position.count);
      assert.ok(share.held.length > 0);
      sizes.add(o.broken.from);
    }
    assert.equal(H.stats.variants - v0, 2);
    assert.ok(H.stats.loads - l0 > 80);
    assert.ok(sizes.size >= 5, 'each wreck keeps its own load');
  });

  it('builds a late kit in slices and eases it in', () => {
    const K = D.FPTankKit, m = models[1], o = m.tpl.clone(true), scene = new THREE.Scene();
    hullOf(o).geometry = hullOf(o).geometry.clone();
    const src = hullOf(o).geometry, b0 = K.stats.built;
    scene.add(o);
    assert.equal(K.fit(THREE, o, 3, true), false);
    assert.equal(K.stats.built, b0);
    assert.equal(hullOf(o).geometry, src);
    assert.ok(K.waiting(o));
    assert.equal(D.FPHulk.ready(o, 3), false);
    const was = D.FPDetail;
    D.FPDetail = { eases: true, off: false };
    const views = new Map([[3, { obj: o, u: { id: 3 } }]]);
    let frames = 0;
    try { while (!K.wears(o) && frames < 200) { K.sync(THREE, views, true); frames++; } } finally { D.FPDetail = was; }
    assert.ok(K.wears(o) && frames > 1);
    assert.ok(K.easing.has(o));
    assert.equal(hullOf(o).geometry.userData.tankKit.load, K.loadOf(3));
    const kit = hullOf(o).geometry, H = D.FPHulk, v0 = H.stats.variants, f0 = H.stats.fitted;
    hullOf(o).geometry = src; // as js/fp/detail.js draws it while it waits to ease in
    for (let i = 0; i < 200 && !H.prepare(THREE, o, 3, 5); i++);
    assert.equal(H.stats.variants - v0, 1);
    assert.equal(H.stats.fitted - f0, 1);
    hullOf(o).geometry = kit;
    assert.ok(H.ready(o, 3));
    K.strip(o);
    assert.equal(K.easing.has(o), false);
    assert.equal(hullOf(o).geometry, src);
  });

  it('keeps the plain hull when the rebuild fails', () => {
    const K = D.FPTankKit, o = models[4].tpl.clone(true), kit = D.FPOwnHull.kit, join = kit.join, warn = console.warn;
    hullOf(o).geometry = hullOf(o).geometry.clone();
    const src = meshes(o).map((q) => q.geometry), f = K.stats.failed;
    kit.join = function* () { yield; throw new Error('test'); };
    console.warn = () => {};
    try { assert.equal(K.fit(THREE, o, 1), false); } finally { kit.join = join; console.warn = warn; }
    meshes(o).forEach((q, i) => assert.equal(q.geometry, src[i]));
    assert.equal(K.prepare(THREE, o, 5), true);
    assert.equal(K.stats.failed, f + 1);
  });

  it('is used by the tank view only and prepared ahead', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(read('index.html'), /js\/fp\/tankkit\.js/);
    assert.match(read('js/fp/tankahead.js'), /FPTankKit\.prepare/);
    assert.match(read('js/fp/view.js'), /FPTankKit\.sync\(THREE, units, !cmd && !st\.flight\)/);
    assert.match(read('js/fp/tankkit.js'), /tankkit=0/);
    assert.match(read('js/fp/wreckfire.js'), /FPTankKit\.plain\(geo\)/);
    assert.match(read('js/fp/prelink.js'), /FPTankKit\.waiting\(o\)/);
    assert.doesNotMatch(read('js/fp/tankkit.js'), /new THREE\.(Mesh|Material)|Material\(/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) {
      if (f === 'airtanks.js') { assert.doesNotMatch(read('js/fp/' + f), /FPTankKit\.(fit|sync|strip|prepare)\b/); continue; }
      if (/^(air|cmd|flight)/.test(f) || f === 'ww1.js' || f === 'models.js') assert.doesNotMatch(read('js/fp/' + f), /FPTankKit/, f);
    }
  });
});
