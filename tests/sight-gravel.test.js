'use strict';
// Loose gravel carried out to the ground under the gun sight.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'rimpass', 'stones', 'scatter', 'sight', 'sightgravel']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}

const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const N = 50, W = N * 10;
let THREE, t, cam, scene, sun, sc, game;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
  const T = D.config.terrain, tiles = [], spiceAmount = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = x === 0 || y === 0 || x === N - 1 || y === N - 1 ? T.CLIFF : x < 20 ? T.ROCK : x > 30 ? T.SPICE : T.SAND;
    tiles.push(k); spiceAmount.push(k === T.SPICE ? 400 : 0);
  }
  t = D.FPTerrain.build(THREE, D.Map.createFromDef({ width: N, height: N, tiles, spiceAmount }));
  scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(70, 1.6, 0.15, 4000); sun = new THREE.DirectionalLight();
  sun.position.set(10, 5, 3);
  sc = D.FPScatter.probe(THREE, scene, cam, sun) && D.FPScatter.live;
  game = { buildings: [{ id: 1, type: 'concrete', tileX: 10, tileY: 30, tileW: 2, tileH: 2 }, { id: 2, type: 'refinery', tileX: 13, tileY: 32, tileW: 3, tileH: 2 }] };
  if (D.FPSightGravel) D.FPSightGravel.build = 1000;
});
afterEach(() => {
  if (D.FPSightGravel) D.FPSightGravel.off = false;
  delete D.FPYard;
  frame(1, 60);
});

const units = new Map();
function pose(x, z, yaw = Math.PI / 2) {
  const y = t.heightAt(x, z) + 4;
  cam.position.set(x, y, z);
  cam.lookAt(x + Math.cos(yaw) * 100, y - 4, z + Math.sin(yaw) * 100);
  cam.updateMatrixWorld();
}
function frame(zoom, n = 1, each) {
  cam.fov = (Math.atan(Math.tan((35 * Math.PI) / 180) / zoom) * 360) / Math.PI; cam.updateProjectionMatrix();
  for (let i = 0; i < n; i++) {
    D.FPScatter.show(THREE, scene, cam, sun, t, game);
    D.FPSight.begin(THREE, cam, units, new Map(), [], t, zoom, 1 / 60, null);
    if (each) each(i);
    D.FPSight.end();
    D.FPScatter.hide();
  }
}
const smooth = (a, b, v) => { const k = Math.max(0, Math.min(1, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
const outside = (a) => a[0] < 1 || a[2] < 1 || a[0] > W - 1 || a[2] > W - 1;
function drawn() {
  const out = new Map(), S = D.FPScatter.STRIDE, Z = D.FPSightGravel, v = new THREE.Vector3(), c = cam.position;
  for (const o of [sc.scan.far, sc.scan.near]) for (let i = 0; i < o.n; i++) {
    const a = Array.from(o.data.subarray(i * S, i * S + S));
    if (a[7] > 1.5) continue;
    const d = Math.hypot(a[0] - c.x, a[1] - c.y, a[2] - c.z), R = D.FPScatter.reachOf(a[3]);
    const show = Z ? Z.show(a[3], d, a[8], a[12], o.born ? o.born.array[i] : 0, a[7], outside(a)) : 1 - smooth(R * 0.6, R, d);
    v.set(a[0], a[1], a[2]).project(cam);
    out.set(a[0] + ',' + a[2], { a, d, show, seen: Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.95 && v.z < 1 });
  }
  return out;
}
const far = (m, d = 70) => [...m.values()].filter((e) => e.seen && e.show > 0.3 && e.d > d);
function raw() {
  const S = D.FPScatter.STRIDE;
  return [sc.scan.far, sc.scan.near].map((o) => Array.from(o.data.subarray(0, o.n * S)).join()).join('|');
}

describe('loose gravel through the gun sight', () => {
  it('shows gravel and spice crust beyond 64 m through the 3x and 4.5x sight', () => {
    for (const zoom of [3, 4.5]) {
      pose(100, 200); frame(zoom, 60);
      assert.ok(far(drawn(), 90).length > 100, 'gravel ' + far(drawn(), 90).length);
      pose(400, 200); frame(zoom, 60);
      assert.ok(far(drawn(), 80).filter((e) => e.a[12] > 0.35).length > 30, 'spice crust');
      frame(1, 60);
    }
  });

  it('draws the stones the tank finds when it drives there, seated on the ground with their shade', () => {
    pose(100, 200); frame(3, 60);
    const seen = far(drawn(), 80).filter((e) => Math.hypot(e.a[0] - 100, e.a[2] - 290) < 10);
    assert.ok(seen.length > 10, 'stones ' + seen.length);
    const G = D.FPScatter.reader(t);
    for (const e of seen) assert.ok(Math.abs(e.a[1] - G.at(e.a[0], e.a[2]).y) < 1e-3);
    for (const o of [sc.scan.far, sc.scan.near]) {
      assert.equal(o.qg.instanceCount, o.sg.instanceCount);
      assert.equal(o.qg.attributes.iPos, o.sg.attributes.iPos);
    }
    frame(1, 60);
    pose(100, 278); frame(1, 5);
    const near = drawn();
    for (const e of seen) {
      const n = near.get(e.a[0] + ',' + e.a[2]);
      if (e.d > 0 && Math.hypot(e.a[0] - 100, e.a[2] - 278) < D.FPScatter.reachOf(e.a[3])) {
        assert.ok(n, 'missing stone');
        assert.deepEqual(n.a, e.a);
      }
    }
  });

  it('keeps out of buildings, concrete and yard lanes', () => {
    D.FPYard = { state: {}, stones: 7, cleared: (x, z) => Math.abs(x - 90) < 4 && z > 250 };
    pose(100, 200); frame(3, 60);
    const seen = far(drawn());
    assert.ok(seen.length > 50);
    for (const { a } of seen) {
      assert.ok(!D.FPYard.cleared(a[0], a[2], a[3]));
      for (const b of game.buildings) assert.ok(!(Math.abs(a[0] - (b.tileX + b.tileW / 2) * 10) < b.tileW * 5 + a[3] && Math.abs(a[2] - (b.tileY + b.tileH / 2) * 10) < b.tileH * 5 + a[3]));
    }
    game.buildings.push({ id: 3, type: 'concrete', tileX: 10, tileY: 28, tileW: 2, tileH: 2 });
    frame(3, 40);
    assert.ok(![...drawn().values()].some(({ a }) => a[0] > 100 && a[0] < 120 && a[2] > 280 && a[2] < 300));
    game.buildings.pop();
    frame(3, 40);
  });

  it('fades in and out without popping while zooming, panning and driving', () => {
    pose(100, 200); frame(1, 3);
    let prev = drawn(), worst = 0, most = 0;
    const check = () => {
      const now = drawn();
      for (const [k, e] of now) if (e.seen && prev.has(k)) worst = Math.max(worst, Math.abs(e.show - prev.get(k).show));
      for (const [k, e] of now) if (e.seen && !prev.has(k) && prev.had && prev.had(e)) worst = Math.max(worst, e.show);
      for (const [k, e] of prev) if (!now.has(k) && e.seen) {
        const v = new THREE.Vector3(e.a[0], e.a[1], e.a[2]).project(cam);
        if (Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.95 && v.z < 1) worst = Math.max(worst, e.show);
      }
      const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      now.had = (e) => { const v = new THREE.Vector3(e.a[0], e.a[1], e.a[2]).applyMatrix4(m); return Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.95 && v.z < 1; };
      most = Math.max(most, far(now).length);
      prev = now;
    };
    let z = 1;
    for (let i = 0; i < 50; i++) { z += (3 - z) * 0.2; frame(z, 1, check); }
    for (let i = 0; i < 50; i++) { pose(100, 200 + i * 0.2, Math.PI / 2 + i * 0.005); frame(3, 1, check); }
    for (let i = 0; i < 20; i++) { pose(100, 210, Math.PI / 2 + 0.25 + i * 0.02); frame(4.5, 1, check); }
    z = 4.5;
    for (let i = 0; i < 50; i++) { z += (1 - z) * 0.2; frame(i > 25 ? 1 : z, 1, check); }
    assert.ok(most > 100, 'stones ' + most);
    assert.ok(worst < 0.25, 'largest one-frame step ' + worst);
    frame(3, 40);
    frame(1, 1);
    assert.equal(D.FPSightGravel.on, false, 'a sight shut by leaving the tank');
  });

  it('lays out new ground over several frames', () => {
    const Z = D.FPSightGravel;
    assert.ok(Z);
    sc.renew(); Z.build = 0;
    pose(100, 200);
    const b = Z.stats.built;
    frame(3, 1);
    assert.equal(Z.stats.built - b, 1);
    Z.build = 1000;
    frame(3, 60);
    assert.ok(Z.stats.built - b > 20);
    assert.ok(Z.stats.stones <= Z.BUDGET + 100);
  });

  it('runs on through the sand passes beyond the map', () => {
    pose(120, 100, -Math.PI / 2); frame(3, 60);
    const out = far(drawn(), 20).filter((e) => e.a[2] < 0);
    assert.ok(out.length > 5, 'outside ' + out.length);
    const R = t.rim.reader(D.FPScatter.reader(t));
    for (const { a } of out) assert.ok(Math.abs(a[1] - (R.at(a[0], a[2]).y + 0.04)) < 1e-3);
    frame(1, 60);
    assert.ok(![...drawn().values()].some((e) => outside(e.a)));
  });

  it('leaves the unzoomed view, the detour stones and the draw calls alone', () => {
    const Z = D.FPSightGravel;
    assert.ok(Z);
    const meshes = sc.group.children.length;
    pose(100, 200);
    Z.off = true; frame(1, 3); sc.renew(); frame(1, 3);
    const was = raw(), detour = JSON.stringify(D.FPScatter.stonesNear(100, 300, 20, 0.1));
    frame(3, 40);
    assert.equal(far(drawn()).length, 0);
    Z.off = false; frame(1, 3); sc.renew(); frame(1, 3);
    assert.equal(raw(), was);
    frame(3, 40);
    assert.equal(sc.group.children.length, meshes);
    assert.equal(Z.U.uGrit.value.x, 1, 'handed back after the frame');
    assert.equal(sc.group.visible, false);
    assert.equal(JSON.stringify(D.FPScatter.stonesNear(100, 300, 20, 0.1)), detour);
    sc.renew(); pose(100, 200); frame(3, 40);
    frame(1.4, 30); frame(1, 60); sc.renew(); frame(1, 3);
    assert.equal(raw(), was);
    assert.equal(Z.on, false);
  });

  it('is prepared with the scatter shaders ahead of tank entry', () => {
    const Z = D.FPSightGravel;
    assert.ok(Z);
    const g = D.FPScatter.probe(THREE, scene, cam, sun);
    const m = g.getObjectByName('scatter').material;
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(sh);
    assert.equal(sh.uniforms.uGrit, Z.U.uGrit);
    assert.match(sh.vertexShader, /float sLoose\(\)/);
    assert.match(sh.vertexShader, /float lent = sLent\(\)/);
    assert.match(sh.vertexShader, /!sOut\(\) \? gndAt/);
    assert.match(sh.vertexShader, /lent \* \(crust/);
    assert.equal(sh.vertexShader.split('uniform vec3 uGnd;').length, 2);
    const q = sc.scan.far.shade.material;
    assert.equal(q.uniforms.uGrit, Z.U.uGrit);
    assert.equal(q.vertexShader.split('uniform vec3 uGnd;').length, 2);
    assert.match(q.vertexShader, /sOut\(\) \? iPos\.y/);
    assert.match(q.vertexShader, /vK \*= 1\.0 \+ sLent/);
    assert.match(read('js/fp/tankahead.js'), /D\.FPScatter\.probe\(/);
    assert.match(read('index.html'), /sight\.js"><\/script>\s*<script src="js\/fp\/sightgravel\.js"><\/script>\s*<script src="js\/fp\/prelink\.js"/);
  });
});
