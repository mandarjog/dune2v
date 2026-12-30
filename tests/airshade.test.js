'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'airshade.js'));

const D = globalThis.Dune2, A = D.AirShade, U = A.util;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE, saved, W;

const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y + h / 2, z);
function model(type) {
  const root = new THREE.Group(), body = new THREE.Group();
  body.name = 'body'; root.add(body);
  body.add(new THREE.Mesh(box(19.4, 2.8, 19.4, 0, -2, 0)));
  body.add(new THREE.Mesh(box(16, type === 'low' ? 3 : 8, 16, 0, 0.8, 0)));
  return root;
}
const kind = () => ({ type: 'tank', info: { nation: 'x' }, shade: [10, 12, -0.5], tree: new THREE.Group(), parts: [{ path: [], geo: box(3.4, 2.6, 7.5, 0, 0.1, 0) }] });

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  saved = D.FPModels;
  D.FPModels = { building: model };
  const land = (key, vh, vb, fh, fb) => {
    const m = new THREE.MeshStandardMaterial();
    m.onBeforeCompile = (sh) => { sh.vertexShader = vh + '#include <begin_vertex>'; sh.fragmentShader = fh + fb + '#include <lights_fragment_end>\n{\n      vec3 c = gl_FragColor.rgb;\n      gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);\n    }\n}'; };
    return m;
  };
  W = { ground: { heightAt: () => 2, kit: { mesh: 5, pad: 0 } }, U: { uMap: { value: new THREE.Vector2(320, 320) } }, mats: { land } };
});
after(() => { A.leave(); D.FPModels = saved; });

function fly(buildings) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
  camera.position.set(100, 40, 160);
  const game = { buildings };
  A.enter(THREE, { game, world: W, scene, camera, budget: 1e9 });
  A.debug().cur.slice = 1e9; // finish each rebake at once, however busy the machine is
  A.update(0.016);
  return { scene, game, camera };
}
const bld = (id, tx, ty, more) => Object.assign({ id, type: 'tall', owner: 'p', tileX: tx, tileY: ty, tileW: 2, tileH: 2, buildProgress: 1 }, more);
/** Value of the field at a world point. */
function at(x, z, c = 0) {
  const { cur } = A.debug(), i = Math.floor(x / U.TILE), j = Math.floor(z / U.TILE);
  for (const t of cur.tiles.values()) if (t.i === i && t.j === j) {
    const a = Math.floor((x - i * U.TILE) / U.CELL) + 1, b = Math.floor((z - j * U.TILE) / U.CELL) + 1;
    return t.cur[(b * U.SLOT + a) * 3 + c];
  }
  return 0;
}

describe('sky held back around buildings and hulls in flight', () => {
  it('loads right after airsteady and is hooked into the flight only', () => {
    const html = read('index.html');
    assert.match(html, /js\/fp\/airsteady\.js"><\/script>\s*<script src="js\/fp\/airshade\.js">/);
    const fly = read('js/fp/flyover.js');
    for (const h of ['enter', 'begin', 'update', 'light', 'leave']) assert.ok(fly.includes(`D.AirShade.${h}(`), h);
    assert.match(read('js/fp/cmdunits.js'), /air && D\.AirShade && D\.AirShade\.hull/);
  });

  it('fits the shade under a hull to its tracks', () => {
    const F = U.hullField([{ P: box(3.4, 2.6, 7.5, 0, 0.1, 0).attributes.position.array, I: null, o: [0, 0, 0] }]);
    const v = (arr, x, z) => arr[Math.floor(((z - F.cz) / F.half * 0.5 + 0.5) * U.HC) * U.HC + Math.floor(((x - F.cx) / F.half * 0.5 + 0.5) * U.HC)];
    assert.ok(v(F.tight, 0, 0) > 0.9 && v(F.broad, 0, 0) > 0.6);
    // Long and narrow as the hull is: the same distance along its length is darker than across it.
    assert.ok(v(F.broad, 0, 4.2) > v(F.broad, 4.2, 0) + 0.1);
    assert.ok(v(F.broad, 2.2, 0) > v(F.broad, 3.5, 0) && v(F.broad, 3.5, 0) >= v(F.broad, 5, 0));
    for (let i = 0; i < U.HC; i++) assert.equal(F.broad[i] + F.tight[i], 0);
    // A belly held high leaves less than tracks on the ground.
    const G = U.hullField([{ P: box(3.4, 1, 7.5, 0, 1.6, 0).attributes.position.array, I: null, o: [0, 0, 0] }]);
    assert.ok(G.tight[(U.HC / 2) * U.HC + U.HC / 2] < 0.3);
  });

  it('darkens alleys between buildings more than open sides, and eases as they come and go', () => {
    const { game } = fly([bld(1, 10, 10), bld(2, 12, 10)]);
    // Walls stand at x = 102..118 and 122..138.
    const alley = at(120.2, 110), open = at(100, 110), far = at(92, 110);
    assert.ok(alley > open + 0.2, `${alley} ${open}`);
    assert.ok(open > far && far < 0.1, `${open} ${far}`);
    assert.ok(at(119, 110, 1) > at(120.2, 110, 1) * 0.9);
    assert.equal(at(250, 250), 0);
    game.buildings.pop();
    A.update(0.6); A.update(0.05);
    const mid = at(120.2, 110);
    assert.ok(mid < alley && mid > open, `eases: ${alley} -> ${mid}`);
    for (let i = 0; i < 60; i++) A.update(0.05);
    assert.ok(at(120.2, 110) < alley - 0.2);
    game.buildings.length = 0;
    for (let i = 0; i < 60; i++) A.update(0.05);
    assert.equal(A.stats.tiles, 0);
    A.leave();
  });

  it('keeps closed halls solid and leaves the air under a gantry open', () => {
    const root = model('tall');
    root.children[0].add(new THREE.Mesh(box(2, 1, 8, 0, 7, 12)));
    const M = U.modelField(root), h = (x, z) => M.H[Math.floor((z - M.o) / U.CELL) * M.n + Math.floor((x - M.o) / U.CELL)];
    assert.ok(h(0, 0) > 8);
    assert.ok(h(0, 12) < 1);
  });

  it('lays one patch per hull and hands back to the old decal when off', () => {
    fly([]);
    const K = kind(), m = new THREE.Matrix4().makeRotationY(0.7).setPosition(50, 2, 60);
    A.begin();
    assert.equal(A.hull(K, m), true);
    let fell = 0;
    const decal = new THREE.Matrix4().makeScale(10, 1, 12).setPosition(0, 0.25, -0.5).premultiply(m);
    A.wreck(K, () => fell++)(decal);
    A.update(0.016);
    const L = A.debug().kit.hulls, d = L.data;
    assert.equal(L.g.instanceCount, 2); assert.equal(fell, 0);
    for (const o of [0, U.STRIDE]) { assert.ok(Math.abs(d[o] - 50) < 0.01 && Math.abs(d[o + 2] - 60) < 0.01 && Math.abs(d[o + 1] - 2) < 0.01); }
    assert.ok(Math.abs(d[4] - Math.cos(0.7)) < 1e-4 && Math.abs(d[5] + Math.sin(0.7)) < 1e-4);
    // Lifted clear of the ground, a hull leaves no shade.
    A.begin(); A.hull(K, new THREE.Matrix4().setPosition(50, 8, 60));
    assert.equal(d[3], 0);
    A.off = true;
    assert.equal(A.hull(K, m), false);
    const fb = () => {};
    assert.equal(A.wreck(K, fb), fb);
    A.update(0.016);
    assert.equal(A.debug().U.uShG.value.y, 0);
    A.off = false;
    A.leave();
  });

  it('follows the sky smoothly and leaves nothing behind on landing', () => {
    let prev = U.weights(0, 0);
    for (let i = 1; i <= 50; i++) {
      const w = U.weights(i / 50, 0);
      for (const k in w) assert.ok(Math.abs(w[k] - prev[k]) < 0.021, k);
      prev = w;
    }
    assert.ok(U.weights(1, 0).sun > U.weights(0, 0).sun);
    assert.deepEqual(U.weights(0, 1), U.weights(1, 0));
    const { scene } = fly([bld(1, 10, 10)]);
    const u = A.debug().U;
    assert.ok(scene.getObjectByName('air-shade') && u.uShG.value.y > 0);
    A.leave();
    assert.equal(scene.children.length, 0);
    assert.deepEqual(u.uShG.value.toArray(), [0, 0, 0, 0]);
    assert.equal(A.hull(kind(), new THREE.Matrix4()), false);
    assert.equal(A.debug(), null);
  });

  it('splices into the flight shaders and leaves unknown ones alone', () => {
    fly([]);
    const sh = { uniforms: {} };
    A.debug().kit.mat.onBeforeCompile(sh);
    assert.ok(!A.broken && sh.fragmentShader.includes('shLoss') && !sh.fragmentShader.includes('airGlow(ray), fs'));
    assert.match(sh.fragmentShader, /clamp\(vShQ\.z, 0\.0, 1\.0\)/);
    const src = 'float bSand;\nfloat h = y - 0.8;\ndiffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);\nreflectedLight.indirectDiffuse *= bAO;';
    const b = { uniforms: {} }, out = A.building(src, b);
    assert.ok(out.includes('shField(wp.xz') && b.uniforms.tShF);
    assert.equal(A.building('void main(){}', b), 'void main(){}');
    A.leave();
  });

  it('bakes the same field ahead of a flight, in slices, and bakes anew what changed since', () => {
    const fresh = () => { const f = require.resolve(path.join(__dirname, '..', 'js', 'fp', 'airshade.js')); delete require.cache[f]; require(f); return D.AirShade; };
    const list = () => [bld(1, 10, 10), bld(2, 12, 10, { type: 'low' })];
    const take = (S, buildings) => {
      const camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000), K = kind();
      S.enter(THREE, { game: { buildings }, world: W, scene: new THREE.Scene(), camera, budget: 1e9 });
      S.begin(); S.hull(K, new THREE.Matrix4().setPosition(50, 2, 60));
      const { cur, U: u } = S.debug();
      const out = { tiles: [...cur.tiles.values()].map((t) => [t.key, Array.from(t.cur)]), hulls: Buffer.from(u.tShH.value.image.data).toString('base64') };
      S.leave();
      return out;
    };
    const units = new Map([[1, { obj: { crowd: { K: kind() } } }]]);
    try {
      const want = take(fresh(), list());
      assert.ok(want.tiles.length > 0);
      const S = fresh(), game = { buildings: list() };
      let slices = 0;
      while (!S.prepare(THREE, W, game, units, 0)) slices++;
      assert.ok(slices > 10 && S.stats.models === 1 && S.debug() === null);
      assert.equal(S.probe(W).length, 1);
      assert.deepEqual(take(S, list()), want);
      assert.deepEqual(take(S, list()), want, 'and again on the next flight');
      // Cut short, or overtaken by a new building.
      const T = fresh();
      for (let i = 0; i < 8; i++) T.prepare(THREE, W, game, units, 0);
      assert.deepEqual(take(T, list()), want);
      const more = () => list().concat(bld(3, 10, 12));
      assert.deepEqual(take(S, more()), take(fresh(), more()));
    } finally { D.AirShade = A; }
  });
});
