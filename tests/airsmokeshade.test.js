'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['airfire', 'column', 'smokeshade', 'shadows', 'airsmokeshade']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const D = globalThis.Dune2, S = D.AirSmokeShade, F = D.FPAirFire;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const el = (18 * Math.PI) / 180;
const SUN = { x: Math.cos(el), y: Math.sin(el), z: 0 }; // shadows fall toward -x
let THREE, W, smoke, wind, scene, camera, sun, feed, spots;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  D.FPShadows.create(THREE, new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.DirectionalLight());
  const land = (key, vh, vb, fh, fb) => {
    const m = new THREE.MeshStandardMaterial();
    m.onBeforeCompile = (sh) => { sh.vertexShader = vh + '#include <begin_vertex>'; sh.fragmentShader = fh + fb + '#include <color_fragment>\n#include <lights_fragment_end>\n{\n      vec3 c = gl_FragColor.rgb;\n      gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);\n    }\n}'; };
    return m;
  };
  W = { ground: { heightAt: () => 0, kit: { mesh: 5, pad: 0 } }, U: { uMap: { value: new THREE.Vector2(600, 600) } }, mats: { land } };
  smoke = { list: [], flames: [], U: { blast: { value: {} }, wisps: { value: {} } } };
  wind = { x: 0, z: 0 };
  S.lend(smoke, wind, () => true);
});
after(() => S.leave());

function fly(at = [[300, 300]], wz = 0) {
  S.leave();
  smoke.list.length = 0; wind.z = wz; spots = at; feed = true; S.off = false;
  scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(70, 1.6, 1, 5000);
  camera.position.set(260, 50, 360); camera.lookAt(260, 0, 300); camera.updateMatrixWorld();
  sun = { intensity: 4.2 };
  S.setAir(true);
  S.enter(THREE, { world: W, scene, camera, dir: SUN, k: 0 });
  S.light(0, 0, sun);
}
let acc = 0, seq = 0;
function run(secs, each) {
  for (let i = 0; i < Math.round(secs * 30); i++) {
    if (feed && (acc -= 1 / 30) <= 0) {
      acc = 0.15;
      for (const [x, z] of spots) {
        const p = { x, y: 2, z, g: 0, age: 0, life: 8, fin: 0.4, a: 0.6, s0: 1.8, s1: 16, rot: (seq++ * 1.7) % 6, spin: 0.2, key: 100, c0: [0.05, 0.05, 0.05], c1: [0.1, 0.1, 0.1], grow: 0 };
        F.mark(p, 1, x, z);
        smoke.list.push(p);
      }
    }
    for (const p of smoke.list) { p.age += 1 / 30; p.y += 5 / 30; p.x += wind.x / 30; p.z += wind.z / 30; }
    for (let j = smoke.list.length - 1; j >= 0; j--) if (smoke.list[j].age >= smoke.list[j].life) smoke.list.splice(j, 1);
    S.light(S.debug().cur.k, S.debug().cur.dull, Object.assign(sun, { intensity: 4.2 }));
    S.update(1 / 30);
    if (each) each();
  }
}
const least = (x, z0 = 300) => { let m = 1, at = 0; for (let z = -40; z <= 40; z += 1) { const l = S.litAt(x, 0, z0 + z); if (l < m) { m = l; at = z; } } return { m, at }; };

describe('smoke shadows seen from the ornithopter', () => {
  it('loads right after airshade and is hooked into the flight only', () => {
    assert.match(read('index.html'), /airshade\.js"><\/script>\s*<script src="js\/fp\/airsmokeshade\.js">/);
    for (const h of ['enter', 'light', 'leave', 'undress']) assert.ok(read('js/fp/flyover.js').includes(`D.AirSmokeShade.${h}(`), h);
    for (const f of ['command', 'view', 'shadows', 'smokeshade']) assert.ok(!read(`js/fp/${f}.js`).includes('AirSmokeShade'), f);
  });

  it('takes direct sunlight in the single-shadow branch and leaves the ground shader alone', () => {
    const L = THREE.ShaderChunk.lights_fragment_begin, at = L.indexOf('directLight.color *= asmkKeep');
    assert.ok(at > L.indexOf('#else') && at > L.indexOf('getShadow( directionalShadowMap[ i ]'));
    assert.ok(L.includes('NUM_DIR_LIGHT_SHADOWS == 1 && !defined( ASMK_OFF )'));
    assert.equal(THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms).asmkMap.value, S.U.asmkMap.value);
    assert.equal(THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms).asmkK.value, S.U.asmkK.value);
    assert.ok(read('js/fp/cmdterrain.js').includes('#define ASMK_OFF'));
    assert.ok(S.land('fly-ground', S.util.OFF).includes('ASMK_OFF'));
    assert.ok(!S.land('fly-airrock', S.util.OFF).includes('ASMK_OFF'));
  });

  it('drapes the ground without darkening existing shadows', () => {
    fly();
    const sh = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    S.debug().kit.mat.onBeforeCompile(sh);
    assert.ok(sh.fragmentShader.includes('dl *= lit * asSelf'));
    assert.ok(sh.fragmentShader.includes('texture2DCompare(directionalShadowMap[0]'));
    assert.ok(!sh.fragmentShader.includes('#include <lights_fragment_end>'));
    assert.ok(sh.vertexShader.includes('asAt(asP)'));
    assert.ok(S.debug().kit.mesh.renderOrder < 2, 'under the smoke');
  });

  it('points away from the sun and stays attached to the foot', () => {
    fly(); run(6);
    assert.equal(S.stats.columns, 1);
    assert.ok(S.litAt(296, 0, 300) < 0.95, 'shade at the foot');
    for (const d of [10, 25, 40, 60]) assert.ok(least(300 - d).m < 0.85, `shade ${d} m down-sun`);
    assert.ok(S.litAt(320, 0, 300) > 0.99, 'none up-sun');
    assert.ok(least(260).m >= 1 - S.T.ground - 1e-6);
    assert.ok(S.litAt(280, 40, 300) > S.litAt(280, 0, 300), 'less above the smoke');
  });

  it('follows the wind and keeps the billow frames of the drawn smoke', () => {
    fly([[300, 300]], 3); run(6);
    assert.ok(least(240).at > 4);
    const { data, n } = S.debug(), frames = new Set();
    for (let i = 0; i < n; i++) frames.add(data[i * 16 + 6]);
    assert.ok(frames.size > 5);
    assert.ok(data[4] > data[10 * 16 + 4], 'wider farther out');
  });

  it('shades more than eight columns in a large battle', () => {
    const at = [];
    for (let i = 0; i < 20; i++) at.push([250 + (i % 5) * 20, 250 + Math.floor(i / 5) * 25]);
    fly(at); run(4);
    assert.equal(S.stats.columns, 20);
    for (const [x, z] of at) assert.ok(S.litAt(x - 15, 0, z) < 0.95);
    assert.ok(sun.intensity <= 4.2 * (1 + S.T.lift) + 1e-6);
  });

  it('rests for a frame in a large battle unless the camera turns', () => {
    const at = [];
    for (let i = 0; i < 20; i++) at.push([250 + (i % 5) * 20, 250 + Math.floor(i / 5) * 25]);
    fly(at); run(4);
    assert.ok(S.stats.puffs > 250);
    const { cur } = S.debug();
    S.update(1 / 60);
    assert.ok(cur.rest > 0);
    S.update(1 / 60);
    assert.equal(cur.rest, 0);
    camera.rotateY(0.2); camera.updateMatrixWorld();
    S.update(1 / 60);
    assert.equal(cur.rest, 0);
    assert.equal(S.debug().rt.texture.generateMipmaps, false);
  });

  it('keeps the weather it was given before takeoff', () => {
    fly(); S.leave();
    S.light(0, 1, sun);
    S.enter(THREE, { world: W, scene, camera, dir: SUN, k: 0 });
    assert.equal(S.debug().cur.dull, 1);
    assert.equal(S.debug().cur.base, 4.2);
  });

  it('eases in and out', () => {
    fly();
    let was = 1, worst = 0;
    const watch = () => { const l = S.litAt(280, 0, 300); worst = Math.max(worst, Math.abs(l - was)); was = l; };
    run(5, watch);
    feed = false; run(11, watch);
    assert.ok(worst < 0.12, `largest step ${worst}`);
    assert.equal(S.U.asmkK.value[0], 0);
    assert.equal(sun.intensity, 4.2);
  });

  it('fades out a billow that is taken away early', () => {
    fly(); run(5);
    const was = S.litAt(270, 0, 300);
    feed = false; smoke.list.length = 0; run(1 / 30);
    assert.ok(S.litAt(270, 0, 300) - was < 0.15);
    run(2);
    assert.equal(S.litAt(270, 0, 300), 1);
  });

  it('keeps each pair of billows joined when one between them is lost', () => {
    fly(); run(5);
    const drawn = smoke.list.filter((p) => p.air.drawn);
    const k = drawn.findIndex((p, i) => i > 3 && drawn[i + 1] && drawn[i + 1].air.up === p.air);
    const after = drawn[k + 1].air, joint = after.up;
    smoke.list.splice(smoke.list.indexOf(drawn[k]), 1);
    run(1 / 30);
    assert.equal(after.up, joint);
    assert.ok(after.bw > 0.8 && after.bw < 1);
    run(1);
    assert.notEqual(after.up, joint);
  });

  it('holds the tone of the view with a bounded lift of the open sunlight', () => {
    fly(); run(5);
    assert.ok(S.stats.view > 0 && S.stats.lift > 0 && S.stats.lift <= S.T.lift);
    const at = [];
    for (let i = 0; i < 30; i++) at.push([250 + (i % 5) * 15, 250 + Math.floor(i / 5) * 15]);
    fly(at); run(6);
    assert.ok(S.stats.view <= S.T.lift / (S.T.hold + S.T.lift) + 1e-9);
    assert.ok(sun.intensity <= 4.2 * (1 + S.T.lift) + 1e-6);
  });

  it('draws no random numbers from the game', () => {
    fly();
    const r = Math.random;
    let calls = 0;
    Math.random = () => { calls++; return r(); };
    try { S.enter(THREE, { world: { ...W }, scene, camera, dir: SUN, k: 0 }); S.light(0, 0, sun); run(2); } finally { Math.random = r; }
    assert.equal(calls, 0);
  });

  it('is faint in overcast and absent in a storm', () => {
    assert.equal(S.strength(0, 0), 1);
    assert.ok(S.strength(1, 0) < 0.2);
    assert.equal(S.strength(0, 1), 0);
  });

  it('is off for the inset, the command view and after landing', () => {
    fly(); run(3);
    assert.equal(S.U.asmkK.value[0], 1);
    S.undress(true);
    assert.equal(S.U.asmkK.value[0], 0);
    assert.equal(sun.intensity, 4.2);
    assert.equal(S.debug().kit.group.visible, false);
    S.undress(false);
    S.setAir(false);
    assert.equal(S.U.asmkK.value[0], 0);
    S.setAir(true);
    assert.equal(S.U.asmkK.value[0], 1);
    S.leave();
    assert.equal(S.U.asmkK.value[0], 0);
    assert.equal(sun.intensity, 4.2);
    assert.equal(scene.getObjectByName('air-smoke-shade'), undefined);
  });
});
