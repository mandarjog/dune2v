'use strict';
// The shade under soldiers seen from the ornithopter follows the pose they are drawn in.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const FILE = path.join(__dirname, '..', 'js', 'fp', 'airlain.js');
const D = globalThis.Dune2;
const STRIDE = 19 * 12, K = 1.35;
const REST = [[0, 0.88, 0], [0, 1, 0], [0, 1.15, 0], [0, 1.4, 0], [0, 1.5, 0], [0.2, 1.35, 0], [0.3, 1.1, 0], [0.35, 0.85, 0.05], [-0.2, 1.35, 0], [-0.3, 1.1, 0], [-0.35, 0.85, 0.05],
  [0.1, 0.84, 0], [0.12, 0.45, 0], [0.13, 0.08, 0], [-0.1, 0.84, 0], [-0.12, 0.45, 0], [-0.13, 0.08, 0]];
// A man on his back with his limbs spread and his rifle dropped beside him.
const LAIN = [[0, 0.15, 0], [0, 0.15, 0.12], [0, 0.15, 0.27], [0, 0.14, 0.5], [0, 0.14, 0.6], [0.2, 0.12, 0.45], [0.5, 0.08, 0.5], [0.75, 0.07, 0.6], [-0.2, 0.12, 0.45], [-0.5, 0.08, 0.5], [-0.75, 0.07, 0.6],
  [0.1, 0.12, -0.05], [0.3, 0.1, -0.4], [0.5, 0.08, -0.8], [-0.1, 0.12, -0.05], [-0.3, 0.1, -0.4], [-0.5, 0.08, -0.8]];
let T, lib, foot, group, cam, calls = 0;

function poses() {
  const rest = new Float32Array(17 * 12), data = new Float32Array(2 * STRIDE);
  const put = (a, o, p) => a.set([1, 0, 0, p[0], 0, 1, 0, p[1], 0, 0, 1, p[2]], o);
  REST.forEach((p, b) => put(rest, b * 12, p));
  [REST, LAIN].forEach((P, r) => {
    P.forEach((p, b) => put(data, r * STRIDE + b * 12, p.map((v, i) => v - REST[b][i])));
    put(data, r * STRIDE + 17 * 12, P[4]);
    put(data, r * STRIDE + 18 * 12, r ? [0.85, 0.04, -0.6] : [-0.2, 1.2, 0.2]);
  });
  return { rest, data, rows: 2 };
}
function batch() {
  const map = new T.DataTexture(new Uint8Array(16), 2, 2);
  const mesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map, color: 0, transparent: true, opacity: 0.65, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }), 400);
  const B = { n: 0, mesh, add: (m) => mesh.setMatrixAt(B.n++, m), end: () => { mesh.count = B.n; mesh.visible = B.n > 0; B.n = 0; } };
  return B;
}
const ground = (x, z) => 0.1 * x + 0.05 * Math.sin(z);
function man(x = 0, z = 0) { return { x, z, A: [1, 1, 0, 1], B: [0, 0, 0, 0], flat: 1, left: 1, dist: 30 }; }
function frame(men) {
  const A = D.AirLain;
  A.begin(T, group, cam, ground);
  const took = men.map((M) => {
    const W = new T.Matrix4().makeScale(K, K, K).setPosition(M.x, ground(M.x, M.z) - 0.03, M.z);
    const W2 = new T.Matrix4().makeScale((1.1 + 0.1 * M.flat) * K * M.left, 1, (1.1 + 1.3 * M.flat) * K * M.left).setPosition(M.x, ground(M.x, M.z) + 0.09, M.z);
    const ok = A.shade(M, W, W2, M.A, M.B, M.flat, M.left, M.dist, 0, 0, null);
    if (!ok) foot.add(W2);
    return ok;
  });
  foot.end();
  A.end(true, 1 / 60);
  return took;
}
const alpha = (u) => D.AirLain._.oval(2 * (u - 0.5)) * D.AirLain.probe().material.opacity;
/** The shade drawn nearest a point. */
function at(x, z, s = 0) {
  const g = D.AirLain.probe().geometry, V = (D.AirLain.N + 1) ** 2, p = g.attributes.position.array, uv = g.attributes.uv.array;
  let best = 1e9, a = 0;
  for (let i = s * V; i < (s + 1) * V; i++) { const d = (p[i * 3] - x) ** 2 + (p[i * 3 + 2] - z) ** 2; if (d < best) { best = d; a = alpha(uv[i * 2]); } }
  return best < 0.04 ? a : 0;
}
function total(s = 0) {
  const g = D.AirLain.probe().geometry, V = (D.AirLain.N + 1) ** 2, p = g.attributes.position.array, uv = g.attributes.uv.array, o = s * V;
  const cell = Math.hypot(p[o * 3 + 3] - p[o * 3], p[o * 3 + 5] - p[o * 3 + 2]) * Math.hypot(p[(o + D.AirLain.N + 1) * 3] - p[o * 3], p[(o + D.AirLain.N + 1) * 3 + 2] - p[o * 3 + 2]);
  let t = 0;
  for (let i = o; i < o + V; i++) t += alpha(uv[i * 2]);
  return t * cell;
}
const stockAt = (x, z) => D.AirLain._.oval(2 * Math.hypot(x / (1.2 * K), z / (2.4 * K))) * 0.65;

describe('shade fitted to soldiers seen from the air', () => {
  before(async () => {
    T = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
    assert.ok(fs.existsSync(FILE), 'js/fp/airlain.js exists');
    require(FILE);
    lib = poses();
    foot = batch();
    D.AirFight = { poses: () => lib };
    D.CmdUnits = { kit: { foot: () => foot, three: () => T } };
    group = new T.Group();
    cam = new T.PerspectiveCamera(70, 1.6, 0.5, 500);
    cam.position.set(0, 40, 30); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
    const r = Math.random;
    Math.random = () => { calls++; return r(); };
    try { assert.equal(D.AirLain.prepare(T, 0), true); } finally { Math.random = r; }
  });
  beforeEach(() => { D.AirLain.leave(); D.AirLain.off = false; D.AirLain.failed = false; foot.end(); });

  it('is prepared ahead without drawing on Math.random', () => {
    assert.equal(calls, 0);
    assert.equal(D.AirLain.stats.prepared, 2);
    const t = D.AirLain._.table(), J = D.AirLain._.J;
    for (let b = 0; b < 17; b++) for (let c = 0; c < 3; c++) assert.ok(Math.abs(t[J + b * 3 + c] - LAIN[b][c]) < 1e-5);
    assert.match(read('js/fp/airahead.js'), /D\.AirLain\.prepare\(/);
  });

  it('reaches the spread limbs and the dropped rifle of a fallen man', () => {
    assert.deepEqual(frame([man()]), [true]);
    assert.equal(foot.mesh.count, 0);
    for (const [x, z] of [[0.5, -0.8], [-0.5, -0.8], [0.75, 0.6], [-0.75, 0.6], [0.85, -0.3]]) {
      assert.ok(stockAt(x * K, z * K) < 0.25);
      assert.ok(at(x * K, z * K) > 0.3, 'shade at ' + x + ', ' + z + ': ' + at(x * K, z * K));
    }
    assert.ok(at(0, -0.8 * K) < 0.25, 'the sand between his legs stays light');
  });

  it('lies on the ground and fades out at its edges', () => {
    frame([man()]);
    const g = D.AirLain.probe().geometry, N = D.AirLain.N, p = g.attributes.position.array, uv = g.attributes.uv.array;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const v = j * (N + 1) + i, lift = p[v * 3 + 1] - ground(p[v * 3], p[v * 3 + 2]);
      assert.ok(lift > 0.01 && lift < 0.1, 'lift ' + lift);
      if (!i || !j || i === N || j === N) assert.ok(alpha(uv[v * 2]) < 0.01);
    }
    const I = g.index.array, a = new T.Vector3().fromArray(p, I[0] * 3), b = new T.Vector3().fromArray(p, I[1] * 3), c = new T.Vector3().fromArray(p, I[2] * 3);
    assert.ok(b.sub(a).cross(c.sub(a)).y > 0, 'faces up');
  });

  it('follows a fall and a crossfade without a jump', () => {
    const M = man(), seen = [];
    for (let i = 0; i <= 40; i++) { M.A = [1, 1, 0, i / 40]; M.B = [0, 0, 0, 0]; M.flat = i / 40; frame([M]); seen.push(total()); }
    for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1]) < 0.2, 'step ' + i + ': ' + seen);
    assert.ok(seen[40] > seen[0] * 1.3);
    for (let i = 0; i < 4; i++) frame([M]);
    const fits = D.AirLain.stats.fits;
    for (let i = 0; i < 10; i++) frame([M]);
    assert.equal(D.AirLain.stats.fits, fits, 'a man at rest is not fitted again');
  });

  it('fades as he sinks and as he goes far off', () => {
    const M = man();
    frame([M]);
    const a = at(0.5 * K, -0.8 * K);
    M.left = 0.5; frame([M]);
    assert.ok(at(0.5 * K, -0.8 * K) < a * 0.7);
    M.left = 1; M.dist = D.AirLain.FAR - 0.5; frame([M]);
    assert.ok(Math.abs(at(0.5 * K, -0.8 * K) - stockAt(0.5 * K, -0.8 * K)) < 0.05);
    M.dist = D.AirLain.FAR + 1;
    assert.deepEqual(frame([M]), [false]);
    assert.equal(foot.mesh.count, 1);
  });

  it('keeps one draw in a crowd and hands the rest back to the oval', () => {
    const men = [];
    for (let i = 0; i < 120; i++) { const M = man((i % 12) * 2 - 12, Math.floor(i / 12) * 2 - 10); M.dist = 20 + i * 0.3; men.push(M); }
    frame(men);
    assert.ok(D.AirLain.stats.men <= D.AirLain.MOST);
    assert.equal(D.AirLain.stats.men + foot.mesh.count, 120);
    assert.equal(group.children.length, 1);
    assert.ok(D.AirLain.probe().isInstancedMesh);
    assert.equal(D.AirLain.probe().material.map, foot.mesh.material.map);
    assert.equal(D.AirLain.probe().material.onBeforeCompile, foot.mesh.material.onBeforeCompile);
    assert.equal(D.AirLain.probe().material.type, foot.mesh.material.type);
  });

  it('lets the oval batch grow when it would have', () => {
    const asked = [];
    foot.room = (k) => asked.push(k);
    try { frame([man(), man(3), man(6)]); } finally { delete foot.room; }
    assert.deepEqual(asked, [1, 2, 3]);
    assert.match(read('js/fp/cmdunits.js'), /B\.room = \(k\) => \{ B\.held = k; while \(B\.n \+ k > B\.cap\) make\(B\.cap \* 2\); \};/);
  });

  it('is hidden from the inset and after landing', () => {
    const M = man();
    frame([M]);
    assert.ok(D.AirLain.probe().visible);
    D.AirLain.end(false, 0);
    assert.ok(!D.AirLain.probe().visible);
    frame([M]);
    assert.ok(D.AirLain.probe().visible);
    D.AirLain.leave();
    assert.ok(!D.AirLain.probe().visible);
    assert.deepEqual([D.AirLain.shade(M, new T.Matrix4(), new T.Matrix4(), M.A, M.B, 1, 1, 20, 0, 0, null)], [false]);
    frame([M]);
    assert.ok(D.AirLain.probe().visible);
  });

  it('can be switched off and falls back on an error', () => {
    D.AirLain.off = true;
    assert.deepEqual(frame([man()]), [false]);
    assert.equal(foot.mesh.count, 1);
    assert.ok(!D.AirLain.probe().visible);
    D.AirLain.off = false;
    D.AirLain.begin(T, group, cam, () => NaN);
    const M = man(), W = new T.Matrix4();
    assert.ok(D.AirLain.shade(M, W, W, M.A, M.B, 1, 1, 20, 0, 0, null));
    foot.end();
    D.AirLain.end(true, 1 / 60);
    assert.ok(D.AirLain.failed);
    assert.equal(foot.mesh.count, 1);
    assert.ok(!D.AirLain.probe().visible);
    assert.deepEqual(frame([man()]), [false]);
  });

  it('is loaded after the flight soldiers and keeps their order', () => {
    const html = read('index.html');
    assert.ok(html.indexOf('js/fp/airlain.js') > html.indexOf('js/fp/airfight.js'));
    assert.match(html, /<script src="js\/fp\/airfight\.js"><\/script>\s*<script src="js\/fp\/airshock\.js"><\/script>\s*<script src="js\/fp\/airtrigger\.js"><\/script>/);
    assert.match(read('js/fp/airfight.js'), /D\.AirLain\.end\(open, dt\)/);
  });
});
