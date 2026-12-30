'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['scrub', 'airscrub']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2, A = D.AirScrub, N = A.STRIDE;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, saved, W, R;

/** 640 m square of sand with a rock shelf in the east, spice in one corner and a few boulders. */
function world() {
  const T = 64, per = 8, n = T * per, F = new Uint8Array(n * n * 4), G = new Uint8Array(n * n * 4), Rl = new Uint16Array(n * n * 4), M = new Uint8Array(T * T * 4);
  const enc = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * 1.25, o = (j * n + i) * 4;
    Rl[o + 1] = enc(Math.max(-2, Math.min(2, (x - 480) * 0.2)));
    F[o] = x > 480 ? 255 : 0;
    G[o + 1] = 100;
  }
  for (let j = 0; j < 12; j++) for (let i = 0; i < 12; i++) M[(j * T + i) * 4] = 255;
  const img = (data, w) => ({ value: { image: { data, width: w, height: w } } });
  const U = { tF: img(F, n), tG: img(G, n), tRel: img(Rl, n), tMap: img(M, T), uField: { value: new THREE.Vector4(n, n, 10, 0) }, uMap: { value: new THREE.Vector2(640, 640) }, uSun: { value: new THREE.Vector3(0.8, 0.4, 0.3).normalize() } };
  const props = [];
  for (let k = 0; k < 60; k++) props.push({ x: 150 + (k % 10) * 30, z: 150 + Math.floor(k / 10) * 60, sx: 6, sz: 6, kind: 0 });
  const ground = { U, props, heightAt: (x, z) => Math.sin(x * 0.07) * 0.8 + Math.cos(z * 0.09) * 0.6 };
  const land = (key, vh, vb, fh, fb) => {
    const m = new THREE.MeshStandardMaterial();
    m.onBeforeCompile = (sh) => { sh.vertexShader = vh + '#include <begin_vertex>'; sh.fragmentShader = fh + fb + '#include <lights_fragment_end>\n{\n      vec3 c = gl_FragColor.rgb;\n      gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);\n    }\n}'; };
    return m;
  };
  return { ground, U, map: null, mats: { land } };
}
const clumps = () => { const out = []; for (const c of R.chunks) for (let o = 0; o < c.length; o += N) out.push({ c, o, x: c[o], z: c[o + 2], h: c[o + 3], r: c[o + 5] }); return out; };
function fly(extra = {}) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
  camera.position.set(300, 25, 600); camera.lookAt(300, 0, 540); camera.updateMatrixWorld();
  const fx = { impact() { return 7; }, explode() {} };
  const ctx = Object.assign({ world: W, scene, camera, fx, game: { buildings: [] }, units: new Map(), remains: [] }, extra);
  A.enter(THREE, ctx);
  return ctx;
}

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  saved = [D.AirYard, D.Weather];
  D.AirYard = undefined; D.Weather = undefined;
  A.use({ diff: new THREE.Texture(), mask: new THREE.Texture() });
  W = world(); W.scrub = R = A.build(THREE, W);
  A.census(R);
});
after(() => { A.dispose(R); A.use(null); [D.AirYard, D.Weather] = saved; });

describe('desert scrub seen from the air', () => {
  it('loads after airsink and before flyover, and credits its atlas', () => {
    const html = read('index.html'), i = html.indexOf('js/fp/airscrub.js');
    assert.ok(i > html.indexOf('js/fp/airsink.js') && i < html.indexOf('js/fp/flyover.js'));
    assert.match(read('assets/fp/CREDITS.md'), /airscrub_diff\.jpg/);
    let bytes = 0;
    for (const f of ['airscrub_diff.jpg', 'airscrub_mask.jpg']) bytes += fs.statSync(path.join(__dirname, '..', 'assets', 'fp', f)).size;
    assert.ok(bytes < 3e6);
  });

  it('stays sparse and low, off bedrock, spice and stones', () => {
    const s = A.census(R);
    assert.ok(s.clumps > 300, 'clumps ' + s.clumps);
    assert.ok(s.cover < 0.015 && s.discs < 0.03, JSON.stringify(s));
    for (const p of clumps()) {
      assert.ok(p.x < 480 && !(p.x < 110 && p.z < 110));
      assert.ok(p.h < 1.6);
      for (const P of W.ground.props) assert.ok(Math.hypot(p.x - P.x, p.z - P.z) > 6);
    }
  });

  it('keeps the places the tank view chooses', () => {
    const at = new Set(clumps().map((p) => p.x + ',' + p.z));
    let same = 0, all = 0;
    for (let i = 10; i < 25; i++) for (let j = 10; j < 35; j++) {
      const c = D.FPScrub.scrubCell(R.G, i, j, null, null);
      for (let o = 0; o < c.length; o += D.FPScrub.STRIDE) {
        if (R.stony(c[o], c[o + 2], Math.abs(c[o + 5]) * A.SCALE)) continue;
        all++; if (at.has(c[o] + ',' + c[o + 2])) same++;
      }
    }
    assert.ok(all > 50 && same === all, `${same} of ${all}`);
  });

  it('fades gradually with distance and altitude and reaches farther through zoom', () => {
    let prev = 1;
    for (let d = 0; d < 600; d += 5) { const k = A.shown(0.8, d, 30); assert.ok(k <= prev && prev - k < 0.06); prev = k; }
    assert.equal(prev, 0);
    assert.ok(A.shown(0.8, 400, 30, 3) > 0.9);
    assert.equal(A.shown(0.8, 100, 260), 0);
    assert.ok(A.shown(0.8, 100, 260, 3) > 0.5);
  });

  it('draws in two calls while flying and is gone on landing', () => {
    const ctx = fly(), impact = ctx.fx.impact;
    A.update(0.016);
    assert.ok(ctx.scene.getObjectByName('air-scrub'));
    assert.equal(R.group.children.length, 2);
    assert.ok(R.stats.drawn > 20);
    const d = (k) => Math.hypot(R.data[k * N] - 300, R.data[k * N + 1] - 25, R.data[k * N + 2] - 600);
    assert.ok(d(0) >= d(R.stats.drawn - 1), 'far clumps first');
    for (const [g, m] of A.probe(R)) {
      const sh = { uniforms: {} };
      m.onBeforeCompile(sh);
      assert.ok(g.attributes.iA && sh.uniforms.tScM && sh.vertexShader.includes('kShow()'));
    }
    const sh = { uniforms: {} };
    R.mats.shade.onBeforeCompile(sh);
    assert.ok(!sh.fragmentShader.includes('vec3 c = gl_FragColor.rgb'));
    A.leave();
    assert.equal(ctx.scene.children.length, 0);
    assert.notEqual(ctx.fx.impact, impact);
  });

  it('gives way to buildings, lanes, hulls and shells', () => {
    const L = clumps().filter((p) => p.z > 480 && p.z < 560 && Math.abs(p.x - 300) < 50);
    const [a, b, c, e] = [0, 1, 2, 3].map((k) => L[Math.floor((k * L.length) / 4)]);
    D.AirYard = { stats: { sites: 1, lanes: 1, baked: 1, uploads: 1 }, at: (x, z) => (Math.hypot(x - b.x, z - b.z) < 3 ? 1 : 0) };
    const obj = new THREE.Object3D(); obj.position.set(c.x, 0, c.z);
    const ctx = fly({ game: { buildings: [{ id: 1, tileX: a.x / 10 - 1, tileY: a.z / 10 - 1, tileW: 2, tileH: 2 }] }, units: new Map([[1, { obj, info: { len: 8, half: 2 } }]]) });
    for (let i = 0; i < 8; i++) A.update(0.016);
    assert.equal(a.c[a.o + 14], 0);
    assert.equal(b.c[b.o + 14], 0);
    assert.equal(c.c[c.o + 12], 1);
    assert.equal(ctx.fx.impact({ x: e.x, z: e.z }, 'bullet'), 7);
    A.update(0.1);
    assert.equal(e.c[e.o + 13], 0);
    ctx.fx.impact({ x: e.x, z: e.z }, 'shell', false, 'ground');
    A.update(0.1);
    assert.ok(e.c[e.o + 13] > 0 && e.c[e.o + 13] < 1, 'eases in');
    for (let i = 0; i < 10; i++) A.update(0.1);
    assert.equal(e.c[e.o + 13], 1);
    A.leave();
    D.AirYard = undefined;
  });
});
