'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'column.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'smokeshade.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'shadows.js'));
const D = globalThis.Dune2, S = D.FPSmokeShade;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const el = (15 * Math.PI) / 180;
const SUN = { x: Math.cos(el), y: Math.sin(el), z: 0 }; // shadows fall toward -x
const EYE = { x: -40, y: 4, z: 10 };
/** Where the shadow of a point falls on flat ground. */
const fall = (x, y, z) => [x - (SUN.x * y) / SUN.y, 0, z];

function world({ wind = { x: 0, z: 0 }, k = 0.95, at = [[0, 0]] } = {}) {
  D.FPColumn.reseed(7);
  const out = [], cols = D.FPColumn.create({ wind, budget: () => 1, out });
  const w = { cols, on: true, k, feed: true };
  S.off = false;
  S.lend({ columns: cols, on: () => w.on });
  const rs = at.map(([x, z]) => ({ out: 0, x, z, v: { obj: { position: { x, y: 0, z } } } }));
  let emit = 0;
  w.run = (secs, sky = 0, share = 1) => {
    for (let i = 0; i < Math.round(secs * 30); i++) {
      if (w.feed && (emit -= 1 / 30) <= 0) { emit = 0.16; for (const r of rs) cols.feed(r, r.x, 2, r.z, w.k, 0, 40, null); }
      out.length = 0; cols.update(1 / 30, EYE);
      S.update(1 / 30, SUN, EYE, sky, share, 1);
    }
  };
  w.mid = () => { const N = cols.cols.get(rs[0]).nodes; return N[N.length >> 1]; };
  return w;
}
/** Least light left across the shadow at ground x. */
const least = (x) => { let m = 1, at = 0; for (let z = -30; z <= 30; z += 0.5) { const l = S.litAt(x, 0, z); if (l < m) { m = l; at = z; } } return { m, at }; };

describe('shadows of smoke columns', () => {
  let THREE;
  before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

  it('loads right after column.js and lives only in the tank-view branch', () => {
    assert.match(read('index.html'), /<script src="js\/fp\/column\.js"><\/script>\s*<script src="js\/fp\/smokeshade\.js"><\/script>/);
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight();
    D.FPShadows.create(THREE, scene, new THREE.PerspectiveCamera(), sun);
    const L = THREE.ShaderChunk.lights_fragment_begin, at = L.indexOf('smokeLit(');
    const gate = L.indexOf('NUM_DIR_LIGHT_SHADOWS == 2');
    assert.ok(at > gate && at < L.indexOf('#else', gate));
    assert.ok(at > L.indexOf('sunShade = ( 1.0 - lit )'), 'leaves the sky-light loss of cast shadows alone');
    assert.doesNotMatch(THREE.ShaderChunk.shadowmap_pars_fragment.slice(THREE.ShaderChunk.shadowmap_pars_fragment.indexOf('smkK')), /sampler/);
    assert.equal(THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms).smkC.value, S.U.smkC.value);
  });

  it('lays a translucent shadow away from the sun', () => {
    const w = world(); w.run(10);
    assert.equal(S.stats.columns, 1);
    const q = w.mid(), [x] = fall(q.x, q.y, q.z);
    const { m } = least(x);
    assert.ok(m < 0.5 && m >= 1 - S.T.most - 1e-6, 'light left ' + m);
    assert.equal(S.litAt(30, 0, 0), 1, 'nothing on the sunny side');
    assert.equal(S.litAt(x, 0, 40), 1);
    assert.equal(S.litAt(q.x + SUN.x * 30, q.y + SUN.y * 30, q.z), 1, 'nothing between the smoke and the sun');
    assert.ok(S.litAt(q.x - SUN.x * 20, q.y - SUN.y * 20, q.z) < 0.7, 'falls on raised surfaces too');
  });

  it('follows drift and density', () => {
    const w = world({ wind: { x: 0, z: 6 } }); w.run(10);
    const [x] = fall(0, 22, 0), full = least(x);
    assert.ok(full.at > 3, 'drifted to ' + full.at);
    const faint = world({ k: 0.35 }); faint.run(10);
    const weak = least(fall(0, 8, 0)[0]).m;
    world().run(10);
    assert.ok(weak > least(fall(0, 8, 0)[0]).m, 'a dying fire casts less');
  });

  it('moves smoothly from frame to frame and leaves with the smoke', () => {
    const w = world({ wind: { x: 1, z: 3 } }); w.run(6);
    const pts = []; for (let x = -100; x < -10; x += 9) for (let z = -6; z <= 14; z += 2.5) pts.push([x, 0, z]);
    let prev = pts.map((p) => S.litAt(...p)), worst = 0;
    for (let i = 0; i < 150; i++) {
      w.run(1 / 30);
      const now = pts.map((p) => S.litAt(...p));
      now.forEach((v, j) => { worst = Math.max(worst, Math.abs(v - prev[j])); });
      prev = now;
    }
    assert.ok(worst < 0.06, 'jump ' + worst);
    w.feed = false; w.run(12);
    assert.equal(S.stats.columns, 0);
  });

  it('is off in overcast, storms and other views', () => {
    assert.equal(S.strength(0, 1), 1);
    assert.equal(S.strength(0, 0.9), 1, 'battle smog alone does not dim it');
    assert.equal(S.strength(1, 1), 0);
    assert.equal(S.strength(0, 0.22), 0);
    const w = world(); w.run(5, 1);
    assert.equal(S.U.smkK.value[0], 0);
    w.run(0.1); assert.equal(S.stats.columns, 1);
    w.on = false; w.run(0.1); assert.equal(S.U.smkK.value[0], 0);
  });

  it('shades at most a few columns and hands slots over gently', () => {
    const at = []; for (let i = 0; i < 12; i++) at.push([0, i * 14 - 70]);
    const w = world({ at }); w.run(4);
    assert.equal(S.stats.columns, S.MOST);
    const p = fall(0, 8, -70), eye = { x: -40, y: 4, z: 10 };
    let prev = S.litAt(...p), worst = 0;
    for (let i = 0; i < 90; i++) {
      eye.z = i < 45 ? 200 : -200;
      S.update(1 / 30, SUN, eye, 0, 1, 1);
      const v = S.litAt(...p); worst = Math.max(worst, Math.abs(v - prev)); prev = v;
      assert.ok(S.stats.columns <= S.MOST);
    }
    assert.ok(worst < 0.15, 'jump ' + worst);
  });

  it('takes the plain puffs of buildings and ruins', () => {
    world({ at: [] });
    const puffs = [];
    for (let i = 0; i < 300; i++) {
      if (i % 9 === 0) puffs.push(S.puff({ age: 0, x: 0, y: 6, z: 0, g: 0, life: 8, s0: 1.8, s1: 10, a: 0.58, fin: 0.35, c0: [0.04, 0.03, 0.03], c1: [0.17, 0.16, 0.16], lane: 2 }, 0, 6, 0));
      for (const p of puffs) { p.age += 1 / 30; p.y += 3 / 30; }
      S.update(1 / 30, SUN, EYE, 0, 1, 1);
    }
    assert.equal(S.stats.columns, 1);
    assert.ok(least(fall(0, 15, 0)[0]).m < 0.6);
    S.clear(); S.update(1 / 30, SUN, EYE, 0, 1, 1);
    assert.equal(S.stats.columns, 0);
  });
});
