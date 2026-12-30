'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['craters', 'blastmark', 'burnground', 'effects', 'aftermath']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2;
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')));
  D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
  D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
});

describe('blast marks on hard ground in the tank view', () => {
  const make = (under, off) => {
    D.FPBlastMark.off = !!off;
    const fx = D.FPEffects.create(THREE, new THREE.Scene()), cam = new THREE.PerspectiveCamera();
    D.FPBlastMark.off = false;
    cam.position.set(405, 3, 405);
    fx.setView(cam, () => 0, typeof under === 'function' ? under : () => under);
    const mesh = fx.group.getObjectByName('craters'), at = mesh.geometry.attributes;
    const mark = (n) => ({ kind: at.mark.array[n * 324 + 3], turn: at.turn.array[n * 324], size: at.form.array[n * 324 + 3], y: at.position.array[n * 243 + 1] });
    const hit = (x, z, kind = 'shell') => fx.impact({ x, y: 0.6, z }, kind, false, 'ground');
    return { fx, mesh, mark, hit, cam };
  };

  it('gives shells and rockets on bedrock varied fractured marks', () => {
    const { mark, hit, mesh } = make('bedrock');
    assert.ok(mesh.material.fragmentShader.includes('bmA'));
    const seen = new Set();
    for (let i = 0; i < 12; i++) { hit(420 + i * 12, 400, i % 2 ? 'rocket' : 'shell'); seen.add(mark(i).kind); }
    assert.deepEqual([...seen].sort(), [6, 7, 8]);
    assert.ok(mark(1).size < mark(0).size * 0.75, 'a rocket leaves a smaller mark');
  });

  it('lays marks on top of concrete slabs', () => {
    const { mark, hit } = make('paved');
    hit(425, 405);
    assert.equal(mark(0).kind, 9);
    assert.ok(Math.abs(mark(0).y - 0.11) < 1e-3);
  });

  it('leaves craters in sand and gravel as they were', () => {
    const run = (off) => {
      const { mark, hit } = make((x) => (x < 450 ? 'bedrock' : x < 500 ? 'sand' : 'pebbles'), off);
      const rnd = Math.random; let s = 3;
      Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      try { hit(420, 400); hit(460, 400); hit(520, 400); } finally { Math.random = rnd; }
      return [mark(1), mark(2)];
    };
    assert.deepEqual(run(false), run(true));
  });

  it('keeps the craters seen from the air unchanged', () => {
    const g = new THREE.Group(), u = (v) => ({ value: v });
    const shared = { overhead: u(1), shade0: u(null), shade1: u(null), shadeM0: u(new THREE.Matrix4()), shadeM1: u(new THREE.Matrix4()), shadeK: u(new THREE.Vector4()), sunK: u(1), fogDen: u(0), sunDir: u(new THREE.Vector3(0, 1, 0)) };
    const pits = D.FPCraters.create(THREE, g, shared), mesh = g.getObjectByName('craters');
    pits.add(10, 10, 4, 3, () => 0);
    assert.equal(mesh.geometry.attributes.mark.array[3], 5);
    assert.ok(!mesh.material.fragmentShader.includes('bmA'));
  });

  it('restores the same mark through aftermath', () => {
    const A = D.FPAftermath, fog = D.config.features.fog;
    const game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false; D.config.features.fog = false;
    game.units = []; game.buildings = []; game.fx = []; game.worms = [];
    game.map.tiles.fill(D.config.terrain.ROCK); D.Map.rebuildBlocked(game);
    const me = D.Entities.createUnit(game, 'combatTank', 'player', 40.5, 40.5); me.facing = 0;
    A.reset(); A.off = false; A.noAhead = true; A.watch(game);
    const { fx, mesh, mark, hit, cam } = make('bedrock');
    const H = { THREE, scene: new THREE.Scene(), camera: cam, fx, units: new Map(), remains: [], terrain: { heightAt: () => 0 } };
    try {
      D.Pilot.enter(game, me);
      A.enter(game, me, H); A.frame(game, me, 0.016);
      hit(440.3, 410.7);
      const was = mark(0);
      assert.ok(was.kind >= 6);
      fx.clear(); A.leave(game, H.remains);
      game.tick += 100;
      A.enter(game, me, H); A.frame(game, me, 0.016);
      assert.equal(mesh.material.uniforms.laid.value, 1);
      assert.deepEqual(mark(0), was);
    } finally { A.leave(game, H.remains); A.reset(); D.config.features.fog = fog; }
  });

  it('bakes marks that are not chalk white and fade out before the edge', () => {
    const g = D.FPBlastMark.bake(); let r;
    do r = g.next(); while (!r.done);
    const [a, b] = r.value, S = D.FPBlastMark.S, W = S * 2;
    for (let k = 0; k < 4; k++) {
      let sum = 0, n = 0, soot = 0;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const i = (((k >> 1) * S + y) * W + (k & 1) * S + x) * 4, d = Math.hypot(((x + 0.5) / S) * 2 - 1, ((y + 0.5) / S) * 2 - 1);
        if (d < 0.25) { sum += (b[i] / 255 + 0.5) * (1 - 0.75 * (a[i + 3] / 255)); n++; }
        if (d > 0.3 && d < 0.6 && a[i + 3] > 60) soot++;
        if (d > 0.96) assert.equal(a[i + 3], 0);
      }
      assert.ok(sum / n < 1.1 && sum / n > 0.5, 'centre albedo ' + sum / n);
      assert.ok(soot > 2000, 'soot reaches outward');
    }
  });

  it('loads right after craters.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /craters\.js"><\/script>\s*<script src="js\/fp\/blastmark\.js">/);
  });
});
