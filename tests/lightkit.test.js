'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'ownhull', 'hulk', 'lightkit']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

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
const added = (g) => g.attributes.position.array.subarray(g.userData.lightKit.from * 3);
const moving = (g) => {
  const A = g.attributes, out = [];
  for (let i = 0; i < A.position.count; i++) if (A.run.array[i * 4 + 3]) out.push(...A.position.array.subarray(i * 3, i * 3 + 3), ...A.run.array.subarray(i * 4, i * 4 + 4));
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

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  for (const h of HOUSES) for (const type of ['trike', 'quad']) for (const p of [false, true]) {
    const tpl = build(h, type, p);
    D.FPWW1.numberSpots(tpl);
    const obj = tpl.clone(true), src = meshes(obj).map((m) => [m.geometry, m.material]);
    let calls = 0;
    const r = Math.random;
    Math.random = () => { calls++; return r(); };
    let slices = 0;
    while (!D.FPLightKit.prepare(THREE, obj, 0.1) && slices < 500) slices++;
    const ok = D.FPLightKit.fit(THREE, obj);
    Math.random = r;
    obj.updateMatrixWorld(true);
    models.push({ key: obj.userData.key, tpl, obj, src, ok, calls, slices, p });
  }
});

describe('light vehicle parts', () => {
  it('rebuilds all six light vehicles, piloted or not, inside the meshes they had', () => {
    assert.equal(models.length, 12);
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
      assert.ok(g.attributes.position.count > m.src[0][0].attributes.position.count + 3000, m.key);
      const built = D.FPLightKit.stats.models[m.key];
      assert.ok(built.after - built.before < 5500, m.key + ' stays within budget');
      assert.equal(D.FPLightKit.plain(g), m.src[0][0]);
      for (const k of Object.keys(g.attributes)) assert.ok(g.attributes[k].array.every(Number.isFinite), m.key + ' ' + k);
    }
    assert.equal(D.FPLightKit.stats.failed, 0);
  });

  it('keeps the running tracks, guns, exhausts and silhouette', () => {
    for (const m of models) {
      const g = hullOf(m.obj).geometry, s = m.src[0][0];
      const u = moving(g), w = moving(s);
      assert.ok(u.length === w.length && u.every((v, i) => v === w[i]), m.key + ' tracks');
      assert.equal(JSON.stringify(m.obj.userData), JSON.stringify(m.tpl.userData));
      const a = D.FPWW1.mounts(m.obj), b = D.FPWW1.mounts(m.tpl);
      a.forEach((q, i) => {
        assert.deepEqual(q.t.position.toArray(), b[i].t.position.toArray());
        assert.deepEqual(q.muzzle.position.toArray(), b[i].muzzle.position.toArray());
        assert.deepEqual(q.arc, b[i].arc);
      });
      s.computeBoundingBox();
      const grow = s.boundingBox.clone().expandByScalar(0.25);
      assert.ok(grow.containsBox(g.boundingBox), m.key + ' silhouette ' + g.boundingBox.min.toArray() + ' ' + g.boundingBox.max.toArray() + ' was ' + s.boundingBox.min.toArray() + ' ' + s.boundingBox.max.toArray());
      // No new part inside the run of the tracks.
      const A = s.attributes, links = new Map();
      for (let i = 0; i < A.run.count; i++) if (A.run.array[i * 4 + 3] === 1) {
        const k = A.run.array[i * 4] + ',' + A.run.array[i * 4 + 1] + ',' + Math.sign(A.position.array[i * 3]);
        const l = links.get(k) || { z: A.run.array[i * 4], y: A.run.array[i * 4 + 1], x0: 9, x1: -9 };
        l.x0 = Math.min(l.x0, A.position.array[i * 3]); l.x1 = Math.max(l.x1, A.position.array[i * 3]);
        links.set(k, l);
      }
      const P = added(g), L = [...links.values()];
      for (let i = 0; i < P.length; i += 3) for (const l of L) {
        // The Medium D cupola already stood inside its tracks; a band on it may follow.
        if (m.key.startsWith('uk:trike') && P[i + 1] > 1.5 && Math.hypot(P[i], P[i + 2] + 0.65) < 0.7) continue;
        if (P[i] > l.x0 + 0.03 && P[i] < l.x1 - 0.03 && Math.hypot(P[i + 1] - l.y, P[i + 2] - l.z) < 0.06) assert.fail(m.key + ' part in the track at ' + Array.from(P.subarray(i, i + 3)).map((v) => v.toFixed(2)));
      }
      const e = m.obj.userData.exhaust;
      for (let i = 0; i < P.length; i += 3) if (Math.hypot(P[i] - e[0], P[i + 1] - e[1], P[i + 2] - e[2]) < 0.08) assert.fail(m.key + ' part over the exhaust');
    }
  });

  it('leaves the painted numbers uncovered', () => {
    for (const m of models) for (const s of D.FPWW1.numberSpots(m.obj)) {
      const t = m.obj.children.find((c) => c.name === 'turret');
      const g = s.host ? t.children.find((c) => c.isLOD).levels[0].object.geometry : hullOf(m.obj).geometry;
      if (!g.userData.lightKit) continue;
      const P = added(g), inv = s.m.clone().invert(), v = new THREE.Vector3();
      for (let i = 0; i < P.length; i += 3) {
        v.fromArray(P, i).applyMatrix4(inv);
        const z = v.z + s.bx * v.x * v.x + s.by * v.y * v.y;
        if (Math.abs(v.x) < s.w * 0.45 && Math.abs(v.y) < s.h * 0.45 && z > 0.008 && z < 0.25) assert.fail(m.key + ' covers the ' + s.side + ' number at ' + Array.from(P.subarray(i, i + 3)).map((q) => q.toFixed(2)));
      }
    }
  });

  it('keeps clear of the guns through their sweep', () => {
    for (const m of models) {
      const P = added(hullOf(m.obj).geometry), Q = m.src[0][0].attributes.position.array;
      const list = D.FPWW1.mounts(m.obj);
      for (const q of list) {
        const len = -q.muzzle.position.z - 0.1, c = q.t.position, near = [], was = [];
        for (const [S, out] of [[P, near], [Q, was]]) for (let i = 0; i < S.length; i += 9) {
          if (Math.hypot(S[i] - c.x, S[i + 2] - c.z) < len + 1.2 && Math.abs(S[i + 1] - c.y) < 1.2) for (let k = 0; k < 9; k++) out.push(S[i + k]);
        }
        const n = q.arc ? 10 : 36;
        for (let i = 0; i <= n; i++) for (const pitch of [-0.12, 0, 0.3]) {
          const yaw = q.arc ? q.arc[0] + (2 * i / n - 1) * q.arc[1] : (i / n) * Math.PI * 2;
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

  it('comes off outside the tank view, when switched off and when removed', () => {
    const K = D.FPLightKit, m = models[0], o = m.tpl.clone(true), scene = new THREE.Scene();
    scene.add(o);
    const views = new Map([[1, { obj: o }]]), src = hullOf(o).geometry;
    const plain = () => meshes(o).every((q, i) => q.geometry === m.src[i][0]);
    K.sync(THREE, views, false);
    assert.ok(plain());
    K.sync(THREE, views, true);
    assert.notEqual(hullOf(o).geometry, src);
    K.sync(THREE, views, false);
    assert.ok(plain());
    K.sync(THREE, views, true);
    K.off = true;
    K.sync(THREE, views, true);
    assert.ok(plain());
    assert.equal(K.fit(THREE, o), false);
    K.off = false;
    K.sync(THREE, views, true);
    assert.ok(K.wears(o));
    scene.remove(o);
    assert.ok(plain());
    const heavy = build('atreides', 'combatTank', false);
    assert.equal(K.fit(THREE, heavy), false);
  });

  it('casts shadows from the larger parts only and thins fittings out with distance', () => {
    const K = D.FPLightKit, o = models[2].tpl.clone(true);
    K.fit(THREE, o);
    D.FPWW1.vary(o, 3);
    const m = hullOf(o), g = m.geometry, k = g.userData.lightKit, n = g.attributes.position.count;
    let painted = 0;
    m.onBeforeRender = () => painted++;
    K.sync(THREE, new Map([[1, { obj: o }]]), true);
    assert.ok(k.cast > k.from && k.cast < k.core && k.core < k.mid && k.mid < k.flat && k.flat < n);
    assert.equal((n - k.flat) % 12, 0);
    m.onBeforeShadow(null, m, null, null, g);
    assert.equal(g.drawRange.count, k.cast);
    m.onAfterShadow(null, m, null, null, g);
    assert.equal(g.drawRange.count, Infinity);
    const cuts = new Set(k.cuts.flat());
    for (const q of models) {
      const c = q.tpl.clone(true);
      K.fit(THREE, c);
      const h = hullOf(c).geometry, j = h.userData.lightKit, all = h.attributes.position.count, ends = new Set(j.cuts.flat());
      assert.equal(K.shown(h, 10), all);
      assert.equal(K.shown(h, 60), j.core);
      for (let e = 10; e < 50; e += 0.25) {
        const step = K.shown(h, e) - K.shown(h, e + 0.25);
        assert.ok(step >= 0 && step <= (all - j.from) * 0.05, q.key + ' thins out gradually');
        assert.ok(ends.has(K.shown(h, e)), 'whole fittings only');
      }
      assert.ok(K.shown(h, 40) - j.from < (all - j.from) * 0.65, q.key + ' is lighter from afar');
      K.strip(c);
    }
    assert.ok(cuts.has(n));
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
    assert.equal(g.drawRange.count, k.mid);
    m.onAfterRender(null, {}, cam, g);
    K.strip(o);
    m.onBeforeRender(null, {}, cam, m.geometry);
    assert.equal(m.geometry.drawRange.count, Infinity);
    K.sync(THREE, new Map(), false);
  });

  it('keeps the whole kit for the nearest vehicles and hands it over gradually', () => {
    const K = D.FPLightKit, scene = new THREE.Scene(), views = new Map();
    const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 100);
    cam.updateMatrixWorld();
    const list = [0, 1, 2, 3, 4, 5].map((i) => {
      const o = models[2].tpl.clone(true);
      o.position.set(0, 0, -6 - i);
      scene.add(o); views.set(i, { obj: o });
      return o;
    });
    scene.updateMatrixWorld(true);
    const draw = () => {
      K.sync(THREE, views, true);
      return list.map((o) => {
        const m = hullOf(o);
        m.onBeforeRender(null, {}, cam, m.geometry);
        const c = m.geometry.drawRange.count;
        m.onAfterRender(null, {}, cam, m.geometry);
        return c;
      });
    };
    const first = draw(), g = hullOf(list[0]).geometry, k = g.userData.lightKit, n = g.attributes.position.count;
    assert.deepEqual(first.slice(0, 4), [n, n, n, n]);
    assert.ok(first[4] < n && first[4] >= k.mid && first[5] === first[4]);
    list[5].position.z = -8.5; list[5].updateMatrixWorld(true);
    draw();
    assert.equal(draw()[5], first[5], 'a small lead does not take the kit over');
    list[5].position.z = -3; list[5].updateMatrixWorld(true);
    let was = draw();
    for (let i = 0; i < 45; i++) {
      const now = draw();
      now.forEach((c, j) => assert.ok(Math.abs(c - was[j]) <= (n - k.from) * 0.06, 'handed over gradually'));
      was = now;
    }
    assert.equal(was[5], n);
    assert.equal(was[3], first[5]);
    K.sync(THREE, views, false);
  });

  it('burns with the wreck', () => {
    const m = models[2], o = m.tpl.clone(true);
    D.FPLightKit.fit(THREE, o);
    const n = hullOf(o).geometry.attributes.position.count;
    D.FPWW1.wreck(o);
    assert.equal(hullOf(o).geometry.attributes.position.count, n);
    assert.ok(D.FPLightKit.wears(o));
    assert.ok(D.FPHulk.make(THREE, o, () => 0, 7));
    assert.ok(o.broken.pieces.length > 0);
  });

  it('keeps the plain parts when the rebuild fails', () => {
    const K = D.FPLightKit, o = build('ordos', 'trike', false), src = meshes(o).map((q) => q.geometry);
    const kit = D.FPOwnHull.kit, join = kit.join, warn = console.warn;
    kit.join = function* () { yield; throw new Error('test'); };
    console.warn = () => {};
    try { assert.equal(K.fit(THREE, o), false); } finally { kit.join = join; console.warn = warn; }
    meshes(o).forEach((q, i) => assert.equal(q.geometry, src[i]));
    assert.equal(K.prepare(THREE, o, 5), true);
    assert.equal(K.stats.failed, 1);
  });

  it('is used by the tank view only and prepared ahead', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.match(read('index.html'), /js\/fp\/lightkit\.js/);
    assert.match(read('js/fp/tankahead.js'), /FPLightKit\.prepare/);
    assert.match(read('js/fp/view.js'), /FPLightKit\.sync\(THREE, units, !cmd && !st\.flight\)/);
    assert.match(read('js/fp/lightkit.js'), /lightkit=0/);
    assert.doesNotMatch(read('js/fp/lightkit.js'), /new THREE\.(Mesh|Material)|Material\(/);
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) {
      if (/^(air|cmd|flight)/.test(f) || f === 'ww1.js' || f === 'models.js') assert.doesNotMatch(read('js/fp/' + f), /FPLightKit/, f);
    }
  });
});
