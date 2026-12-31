'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['craters', 'blastmark', 'airfield', 'airblast']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE, scene, fx, game, tankShader;
const ground = (x, z) => 0.5 * Math.sin(x * 0.1) + 0.3 * Math.cos(z * 0.2);
const surfaceAt = (x) => (x < 320 ? 'bedrock' : x < 360 ? 'pebbles' : 'sand');
const u = (v) => ({ value: v });
const shared = () => ({ overhead: u(1), shade0: u(null), shade1: u(null), shadeM0: u(new THREE.Matrix4()), shadeM1: u(new THREE.Matrix4()), shadeK: u(new THREE.Vector4()), sunK: u(1), fogDen: u(0), sunDir: u(new THREE.Vector3(0, 1, 0)) });

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPArmor = { material: () => new THREE.MeshStandardMaterial() };
  const g = new THREE.Group();
  D.FPCraters.create(THREE, g, shared(), () => () => 'bedrock');
  tankShader = g.getObjectByName('craters').material.fragmentShader;
  takeoff();
  D.FPCraters.prepareSlice(1e6);
});
afterEach(() => D.AirField.leave());

function takeoff() {
  scene = new THREE.Scene();
  fx = { group: new THREE.Group(), impact() {}, explode() {}, churn() {} };
  const spiceAmount = new Float32Array(64 * 64);
  spiceAmount[40 * 64 + 34] = 500;
  game = { map: { width: 64, height: 64, spiceAmount }, buildings: [{ type: 'concrete', tileX: 30, tileY: 30, tileW: 1, tileH: 1, hp: 10 }, { type: 'concrete', tileX: 31, tileY: 30, tileW: 1, tileH: 1, hp: 10 }] };
  const camera = new THREE.PerspectiveCamera(); camera.position.set(330, 30, 300);
  D.AirField.enter(THREE, { game, scene, camera, terrain: { heightAt: ground, rideAt: ground, surfaceAt, churnAt: () => 0 }, fx, remains: [] });
}
const mesh = () => scene.getObjectByName('air-craters');
const mark = (n, m = mesh()) => {
  const A = m.geometry.attributes;
  return { kind: A.mark.array[n * 324 + 3], turn: [A.turn.array[n * 324], A.turn.array[n * 324 + 1]], size: A.form.array[n * 324 + 3], at: (i) => Array.from(A.position.array.slice((n * 81 + i) * 3, (n * 81 + i) * 3 + 3)) };
};
const bedOf = (n) => D.AirBlast.KINDS[D.AirBlast.kindOf(mark(n).kind)].bed;
const laid = () => mesh().material.uniforms.laid.value;
const hit = (x, z, kind = 'shell') => fx.impact({ x, y: 0.6, z }, kind, false, 'ground');

describe('blast marks on hard ground seen from the ornithopter', () => {
  it('loads right after airfield.js and bakes ahead of takeoff', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /airfield\.js"><\/script>\s*<script src="js\/fp\/airblast\.js">/);
    assert.ok(fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'airahead.js'), 'utf8').includes('D.AirBlast.prepare'));
  });

  it('never bakes in one go at takeoff, and holds strikes until it is ready', () => {
    takeoff();
    assert.equal(D.AirBlast.ready, false);
    assert.ok(mesh().material.fragmentShader.includes('abA'), 'the shader is in place for the warm-up');
    assert.ok(mesh().material.vertexShader.includes('vAb = max(mark.w - 6.0, 0.0);'));
    assert.ok(!(mesh().material.vertexShader + mesh().material.fragmentShader).includes('${'));
    const probes = scene.getObjectByName('air-field').children.filter((o) => o !== mesh() && o.material === mesh().material && o.visible);
    assert.equal(probes.length, 1);
    hit(290, 280);
    assert.equal(laid(), 0);
    assert.equal(D.AirBlast.ready, false);
    assert.equal(D.AirBlast.prepare(THREE, 0), false, 'a slice ends before the bake does');
    const sent = [], r = { initTexture: (t) => sent.push(t) };
    while (!D.AirBlast.prepare(THREE, 1e6, r));
    assert.equal(sent.length, 2);
    D.AirField.update(0.05);
    assert.equal(laid(), 1);
    assert.equal(bedOf(0), 'bedrock');
  });

  it('gives bedrock varied marks that follow the ground', () => {
    takeoff();
    const seen = new Set(), stamps = new Set();
    let prev = -1;
    for (let i = 0; i < 12; i++) {
      hit(250 + (i % 4) * 10, 260 + Math.floor(i / 4) * 12, i % 2 ? 'rocket' : 'shell');
      const m = mark(i), k = D.AirBlast.kindOf(m.kind);
      assert.equal(bedOf(i), 'bedrock');
      assert.notEqual(k, prev, 'no two strikes in a row share a shape');
      prev = k; seen.add(k); stamps.add(m.kind.toFixed(3) + m.turn[0].toFixed(3));
      for (let v = 0; v < 81; v++) {
        const [x, y, z] = m.at(v);
        assert.ok(y >= ground(x, z) && y < ground(x, z) + 0.2, 'draped on the ground');
      }
    }
    assert.equal(seen.size, 4);
    assert.equal(stamps.size, 12);
    assert.ok(mark(1).size < mark(0).size * 0.8, 'a rocket leaves a smaller mark');
  });

  it('suits gravel and paving and lies on top of the slab', () => {
    takeoff();
    hit(340, 280); hit(350, 300); hit(305, 305); hit(315, 305);
    assert.deepEqual([0, 1, 2, 3].map(bedOf), ['pebbles', 'pebbles', 'paved', 'paved']);
    assert.notEqual(D.AirBlast.kindOf(mark(0).kind), D.AirBlast.kindOf(mark(1).kind));
    const top = D.AirBlast.slabTop(game.buildings[0], ground);
    for (let v = 0; v < 81; v++) {
      const [x, y, z] = mark(2).at(v);
      if (x >= 300 && x < 310 && z >= 300 && z < 310) assert.ok(y >= top - 1e-4);
      assert.ok(y >= ground(x, z));
    }
  });

  it('leaves craters in sand and spice as they were', () => {
    takeoff();
    hit(380, 280); hit(345, 405);
    assert.ok(mark(0).kind < 3);
    assert.ok(mark(1).kind === 3 || mark(1).kind === 4, 'spice over gravel keeps its crater');
    const run = (make) => {
      const g = new THREE.Group(), p = make(g), m = g.getObjectByName('craters');
      if (p.airBlast) { p.airBlast.dress(); p.airBlast.enter({ game, ground, terrain: {}, time: 0, frame: 10 }); }
      const rnd = Math.random; let s = 3;
      Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      try {
        if (!p.airBlast || !p.airBlast.dig(280, 280, 4.6, 'bedrock', ground)) p.add(280, 280, 4.6, 3, ground);
        for (const x of [380, 400]) if (!p.airBlast || !p.airBlast.dig(x, 280, 4.6, 'sand', ground)) p.add(x, 280, 4.6, 0, ground);
      } finally { Math.random = rnd; }
      return [1, 2].map((n) => ['position', 'mark', 'turn', 'form'].map((a) => Array.from(m.geometry.attributes[a].array.slice(n * 81 * m.geometry.attributes[a].itemSize, (n + 1) * 81 * m.geometry.attributes[a].itemSize))));
    };
    assert.deepEqual(run((g) => D.AirBlast.create(THREE, g, shared())), run((g) => D.FPCraters.create(THREE, g, shared())));
  });

  it('keeps the tank view craters, overlap, erasure and landing intact', () => {
    const g = new THREE.Group();
    const p = D.FPCraters.create(THREE, g, shared(), () => () => 'bedrock');
    const m = g.getObjectByName('craters');
    assert.equal(m.material.fragmentShader, tankShader);
    assert.ok(!tankShader.includes('abA'));
    p.add(20, 20, 4.6, 3, () => 0);
    assert.ok(Number.isInteger(mark(0, m).kind), 'the tank view keeps its own kinds');
    takeoff();
    const mat = mesh().material;
    assert.equal(mat.blendSrc, THREE.DstColorFactor);
    assert.equal(mat.blendDst, THREE.SrcColorFactor);
    assert.ok(mesh().renderOrder < 1.02, 'under the smoke shadows');
    hit(280, 280); hit(283, 281);
    assert.ok(mat.uniforms.cuts.value.image.data[2] > 0, 'a newer mark cuts into the older one');
    fx.churn([{ x: 280, z: 280, erase: 20 }]);
    for (let i = 0; i < 10; i++) D.AirField.update(0.1);
    assert.equal(mesh().geometry.attributes.turn.array[3], 0);
    D.AirField.leave();
    assert.equal(scene.children.length, 0);
  });

  it('bakes fractured, unchalked centres and soot rays that fade before the edge', () => {
    takeoff();
    const U = mesh().material.uniforms, { S, NX } = D.AirBlast, W = S * NX;
    hit(280, 280);
    const a = U.abA.value.image.data, b = U.abB.value.image.data;
    D.AirBlast.KINDS.forEach((K, k) => {
      const at = (x, y) => ((Math.floor(k / NX) * S + y) * W + (k % NX) * S + x) * 4;
      let sum = 0, n = 0, relief = 0, rubble = 0;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = at(x, y), d = Math.hypot(((x + 0.5) / S) * 2 - 1, ((y + 0.5) / S) * 2 - 1);
        if (d < 0.25) { sum += (b[i] / 255 + 0.5) * (1 - 0.65 * (a[i + 3] / 255)); n++; relief += Math.hypot(a[i] - 128, a[i + 1] - 128) / 63.5; }
        if (d > 0.35 && b[i + 3] < 128) rubble++;
        if (d > 0.96) { assert.equal(a[i + 3], 0); assert.ok(Math.abs(b[i] - 128) <= 1); }
      }
      assert.ok(sum / n < 1.1 && sum / n > 0.5, 'centre albedo ' + sum / n);
      assert.ok(relief / n > 0.15, 'relief ' + relief / n);
      assert.ok(rubble > 500, 'scattered rubble');
      const rays = [];
      for (let j = 0; j < 90; j++) {
        const t = (j / 90) * Math.PI * 2, d = K.R * 1.5;
        rays.push(a[at(Math.floor((Math.cos(t) * d * 0.5 + 0.5) * S), Math.floor((Math.sin(t) * d * 0.5 + 0.5) * S)) + 3]);
      }
      assert.ok(Math.max(...rays) - Math.min(...rays) > 120, 'soot in rays');
    });
  });
});
