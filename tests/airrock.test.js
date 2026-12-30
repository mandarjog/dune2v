'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['escarp', 'stones', 'cmdterrain', 'airland', 'airrock']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

/** A prism laid out as cmdterrain lays out its plates. */
function prism(poly, depth) {
  const ring = [];
  poly.forEach((A, i) => { const B = poly[(i + 1) % poly.length]; for (const t of [0.04, 0.35, 0.68]) ring.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); });
  const L = [[1.03, -depth, 0.15], [1, -depth * 0.45, 0.6], [0.97, -0.3, 0.85], [0.85, 0, 1]].map(([k, y, a]) => ring.map(([x, z]) => [x * k, y, z * k, a]));
  const m = ring.length, T = [];
  for (let l = 0; l < 3; l++) for (let i = 0; i < m; i++) { const j = (i + 1) % m; T.push(L[l][i], L[l + 1][i], L[l][j], L[l][j], L[l + 1][i], L[l + 1][j]); }
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m, a = [L[3][i][0] * 0.6, 0, L[3][i][2] * 0.6, 1], b = [L[3][j][0] * 0.6, 0, L[3][j][2] * 0.6, 1];
    T.push(L[3][i], a, L[3][j], L[3][j], a, b, a, [0, 0.1, 0, 1], b);
  }
  return T;
}

function world() {
  const r = D.CmdTerrain.util.rng(3), chunk = D.CmdTerrain.util.chunk(r, 6, 0.2, 0.3);
  const base = { sx: 1, sy: 1, sz: 1, yaw: 0, pitch: 0, roll: 0, dust: 0.2, tone: 0.5, cast: true, ext: 2 };
  const props = [
    { ...base, shape: prism([[5, 0], [-3, 4], [-3, -4]], 2.6), x: 50, y: 1, z: 50, kind: 1 },
    { ...base, shape: prism([[4, 0], [1, 3], [-4, 2], [-3, -2], [1, -3]], 2.6), x: 80, y: 1, z: 60, kind: 1 },
    { ...base, shape: chunk, x: 60, y: -0.3, z: 70, sx: 2.5, sy: 1, sz: 1.8, yaw: 1, kind: 0 },
    { ...base, shape: chunk, x: 65, y: -0.06, z: 72, sx: 0.6, sy: 0.3, sz: 0.5, kind: 0, cast: false },
    { ...base, shape: chunk, x: 5, y: 0, z: 5, sx: 4, sy: 3, sz: 4, kind: 2 },
    { ...base, shape: chunk, x: 90, y: 0, z: 90, sx: 2, sy: 1, sz: 2, kind: 0, gone: true },
  ];
  const stone = new THREE.MeshStandardMaterial(), group = new THREE.Group(), parts = [];
  for (const cast of [true, false]) {
    const L = props.filter((P) => P.cast === cast), n = L.reduce((s, P) => s + P.shape.length, 0);
    const P3 = new Float32Array(n * 3), N3 = new Float32Array(n * 3).fill(0.5), A4 = new Float32Array(n * 4);
    let o = 0;
    for (const P of L) {
      Object.assign(P, { arr: P3, start: o, n: P.shape.length });
      for (const v of P.shape) { P3.set([P.x + v[0] * P.sx, P.y + v[1] * P.sy, P.z + v[2] * P.sz], o * 3); A4.set([0.5, 1, 0.2, P.kind], o * 4); o++; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P3, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N3, 3)); g.setAttribute('st', new THREE.BufferAttribute(A4, 4));
    const m = new THREE.Mesh(g, stone); m.castShadow = cast; group.add(m);
    parts.push({ o: m, stone: true, cast, mat: stone });
  }
  const ground = { props, group, kit: { stone, mesh: 2.5, pad: 0 }, U: { uMap: { value: new THREE.Vector2(200, 200) } }, heightAt: () => 0, surfaceAt: () => 'sand' };
  return { ground, parts, U: { uSun: { value: new THREE.Vector3(1, 0.4, 0).normalize() } }, mats: { stone: new THREE.MeshStandardMaterial(), sunkStone: new THREE.MeshDepthMaterial() } };
}

const bounds = (rec) => {
  const a = (rec.attr || rec.S.attr).array, b = new THREE.Box3();
  for (let i = rec.v0; i < rec.v0 + rec.n; i++) b.expandByPoint(new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]));
  return b;
};

describe('weathered rock seen from the ornithopter', () => {
  it('is loaded before the flyover and hooked into the flight', () => {
    const html = read('index.html'), fly = read('js/fp/flyover.js');
    const at = html.indexOf('js/fp/airrock.js');
    assert.ok(at > html.indexOf('js/fp/airland.js') && at < html.indexOf('js/fp/flyover.js'));
    for (const k of ['build', 'enter', 'update', 'light', 'leave', 'probe', 'dispose']) assert.ok(fly.includes(`D.AirRock.${k}(`), k);
    assert.ok(read('js/fp/cmdterrain.js').includes('D.AirRock.clear('));
  });

  it('finds its anchors in the flight stone shader and keeps the rain', () => {
    const fly = read('js/fp/flyover.js');
    for (const a of ['vec3 q = vW;', "['gR = 0.82;', 'gR = 0.95;']", "'vSt = st;'"]) assert.ok(fly.includes(a), a);
    const sh = { vertexShader: 'varying vec4 vSt;\n#include <begin_vertex>\nvSt = st;', fragmentShader: 'varying vec4 vSt;\nvec3 q = vW;\ngR = 0.95; gE = vec3(0.0);\nWET\nreflectedLight.directDiffuse *= mix(0.25, 1.0, gSh);' };
    assert.ok(D.AirRock.util.splice(sh));
    assert.ok(sh.fragmentShader.includes('bool isCliff') && sh.fragmentShader.includes('vec3 n =') && sh.fragmentShader.includes('WET'));
    assert.ok(!D.AirRock.util.splice({ vertexShader: '', fragmentShader: '' }));
  });

  it('rebuilds each rock in place at about the same size and leaves the shared ground alone', () => {
    const W = world(), copy = W.parts.map((P) => P.o.geometry.attributes.position.array.slice());
    const R = D.AirRock.build(THREE, W);
    assert.deepEqual([R.stats.plates, R.stats.stones, R.stats.small, R.stats.kept], [2, 1, 1, 1]);
    W.parts.forEach((P, i) => assert.deepEqual(P.o.geometry.attributes.position.array, copy[i]));
    const [tri, , big, small, cliff, gone] = W.ground.props;
    assert.ok(!R.recs.has(gone));
    for (const P of [tri, big, small]) {
      const b = bounds(R.recs.get(P)), c = b.getCenter(new THREE.Vector3());
      assert.ok(Math.hypot(c.x - P.x, c.z - P.z) < 1.5, 'same place');
      assert.ok(b.min.y < 0, 'bedded below the ground');
      const top = P.kind === 1 ? 1.1 : P.y + P.sy;
      assert.ok(Math.abs(b.max.y - top) < 0.35 * Math.max(top, 0.5) + 0.1, `height ${b.max.y} vs ${top}`);
    }
    const s = bounds(R.recs.get(tri)).getSize(new THREE.Vector3());
    assert.ok(s.x > 5 && s.x < 10 && s.z > 5 && s.z < 10);
    const k = R.recs.get(cliff);
    assert.deepEqual(k.attr.array, cliff.arr.slice(cliff.start * 3, (cliff.start + cliff.n) * 3));
    D.AirRock.dispose(R);
  });

  it('wears sharp corners off and faces outward', () => {
    const U = D.AirRock.util, W = world(), P = W.ground.props[0];
    const Q = U.readPlate(P), O = U.wornOutline(Q, D.CmdTerrain.util.rng(1), D.CmdTerrain.util.gn, 0, 0);
    let sharp = 0;
    for (let k = 0; k < O.N; k++) {
      const a = (k + O.N - 1) % O.N, b = (k + 1) % O.N;
      const ux = O.X[k] - O.X[a], uz = O.Z[k] - O.Z[a], vx = O.X[b] - O.X[k], vz = O.Z[b] - O.Z[k];
      sharp = Math.max(sharp, Math.acos(Math.max(-1, Math.min(1, (ux * vx + uz * vz) / Math.hypot(ux, uz) / Math.hypot(vx, vz)))));
    }
    assert.ok(sharp < 1.6, 'turn ' + sharp);
    const S = U.store(64);
    U.plate(S, P, { gn: D.CmdTerrain.util.gn, gnd: () => 0, soft: () => 1 }, D.CmdTerrain.util.rng(2));
    let up = 0;
    for (let i = 0; i < S.n; i++) { assert.ok(Number.isFinite(S.p[i * 3 + 1])); up += S.nr[i * 4 + 1]; }
    assert.ok(up > 0);
    for (let k = 0; k < 8; k++) { const T = U.template(k, 6, k > 4); assert.ok(T.idx.length === 6 * 36 && T.pos.every(Number.isFinite)); }
  });

  it('shows only in flight, clears with the shared stones and gives them back', () => {
    const W = world(), R = D.AirRock.build(THREE, W), scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(70);
    cam.position.set(60, 30, 60);
    D.AirRock.enter(R, scene, cam);
    D.AirRock.light(0, 0);
    for (let i = 0; i < 6; i++) D.AirRock.update(0.3, 60, 60);
    assert.equal(R.group.parent, scene);
    assert.ok(W.parts.every((P) => !P.o.visible));
    assert.ok(R.parts.every((P) => P.o.visible && P.o.frustumCulled));
    assert.equal(D.AirRock.probe(R).length, 2);
    const P = W.ground.props[2], rec = R.recs.get(P);
    D.AirRock.clear(W.ground.kit, P);
    assert.ok(rec.S.attr.array.slice(rec.v0 * 3, (rec.v0 + rec.n) * 3).every((v) => v === 0));
    cam.position.set(1500, 30, 1500);
    D.AirRock.update(0.3, 1500, 1500);
    assert.ok(R.parts.filter((q) => q.reach).every((q) => !q.o.visible));
    D.AirRock.leave();
    assert.equal(R.group.parent, null);
    D.AirRock.dispose(R);
  });
});
