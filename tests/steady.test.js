'use strict';
// Things that used to jump, crawl or flash while the tank view moves.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['armor', 'numbers', 'ww1', 'hulk', 'wounds', 'shadows', 'detail']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, tpl;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  if (D.FPNumbers.init) D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('combatTank', 'player');
});
afterEach(() => { D.FPDetail.end(); D.FPDetail.always = false; });

const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};

/** Uploads uniforms as three.js r170 does: only when the program or the material changes. */
function renderer() {
  const props = new Map(), programs = new Map();
  let bound = null;
  const R = {
    getContext: () => ({}),
    state: { useProgram(p) { if (bound === p) return false; bound = p; return true; }, reset() { bound = null; } },
    properties: { get(m) { if (!props.has(m)) props.set(m, {}); return props.get(m); } },
    frame(meshes) {
      bound = null;
      let last = -1;
      return meshes.map((o) => {
        const m = o.material;
        o.onBeforeRender(R, null, null, o.geometry, m, null);
        m.onBeforeRender(R, null, null, o.geometry, o, null);
        const P = R.properties.get(m);
        if (!P.currentProgram) {
          const sh = compile(m), key = m.customProgramCacheKey();
          if (!programs.has(key)) {
            const p = { program: {}, gpu: {} };
            p.uniforms = { setValue(gl, name, v) { assert.equal(bound, p.program); p.gpu[name] = v.toArray(); } };
            p.getUniforms = () => p.uniforms;
            programs.set(key, p);
          }
          P.currentProgram = programs.get(key); P.uniforms = sh.uniforms;
        }
        const p = P.currentProgram;
        let refresh = R.state.useProgram(p.program);
        if (m.id !== last) { last = m.id; refresh = true; }
        if (refresh) for (const k of ['vary', 'uLodFade']) if (P.uniforms[k]) p.uniforms.setValue(null, k, P.uniforms[k].value);
        return Object.assign({}, p.gpu);
      });
    },
  };
  return R;
}

function field() {
  const camera = new THREE.PerspectiveCamera(70, 1.2, 0.15, 4000);
  camera.updateMatrixWorld();
  const units = new Map(), R = renderer();
  const add = (id, d, x = 0) => {
    const obj = tpl.clone(true);
    D.FPWW1.vary(obj, id);
    obj.position.set(x, 0, -d);
    units.set(id, { obj, parts: { mounts: [] } });
    return obj;
  };
  const step = (zoom = 1, dt = 1 / 60) => D.FPDetail.begin(THREE, R, camera, units, zoom, dt);
  const run = (n, zoom = 1) => { for (let i = 0; i < n; i++) { step(zoom); D.FPDetail.end(); } };
  return { camera, units, R, add, step, run };
}
const lv = (o) => o.children[0].levels.map((l) => l.object);
const shown = (o) => lv(o).map((m) => (m.visible ? 1 : 0)).join('');

describe('tank detail hand-over', () => {
  it('takes the right model at first sight without dissolving', () => {
    D.FPDetail.always = true;
    const f = field(), a = f.add(1, 30), b = f.add(2, 120);
    f.run(1);
    assert.equal(shown(a), '10'); assert.equal(shown(b), '01');
  });

  it('dissolves one model into the other and gives every material back', () => {
    D.FPDetail.always = true;
    const f = field(), a = f.add(1, 100), b = f.add(2, 100, 8);
    const mats = lv(a).map((m) => m.material);
    f.run(2);
    a.position.z = b.position.z = -60;
    f.run(6);
    f.step();
    assert.equal(shown(a), '11');
    assert.equal(D.FPDetail.stats.fading, 2);
    const [n, far] = lv(a);
    assert.notEqual(n.material, mats[0]);
    assert.equal(n.material.userData.vary, mats[0].userData.vary, 'paint binding shared');
    assert.equal(n.material.userData.wounds, mats[0].userData.wounds, 'damage binding shared');
    assert.equal(n.castShadow !== far.castShadow, true, 'one model casts the shadow');
    assert.match(compile(n.material).fragmentShader, /discard/);
    assert.doesNotMatch(compile(mats[0]).fragmentShader, /uLodFade/);
    const got = f.R.frame([n, far, ...lv(b), n]);
    assert.ok(got[0].uLodFade[0] > 0 && got[0].uLodFade[0] < 1);
    assert.deepEqual(got.map((g) => g.uLodFade[1]), [0, 1, 0, 1, 0]);
    assert.notDeepEqual(got[0].vary, got[2].vary);
    assert.deepEqual(got[4].vary, got[0].vary);
    D.FPDetail.end();
    assert.deepEqual(lv(a).map((m) => m.material), mats);
    assert.ok(lv(a).every((m) => m.castShadow));
    assert.ok(a.children[0].autoUpdate);
    f.run(40);
    assert.equal(shown(a), '10');
    assert.equal(D.FPDetail.stats.fading, 0);
  });

  it('holds its model inside the margin', () => {
    const f = field(), a = f.add(1, 60);
    f.run(1); a.position.z = -76; f.run(1); assert.equal(shown(a), '10');
    a.position.z = -80; f.run(1); assert.equal(shown(a), '01');
    a.position.z = -72; f.run(1); assert.equal(shown(a), '01');
  });

  it('swaps at once until the dissolving shaders are ready', () => {
    const f = field(), a = f.add(1, 100);
    f.run(1); a.position.z = -50; f.run(1);
    assert.equal(shown(a), '10');
  });

  it('keeps the near model farther out through the sight, for a limited number in view', () => {
    const f = field(), a = f.add(1, 120), back = f.add(2, -120);
    f.run(1, 3);
    assert.equal(shown(a), '10'); assert.equal(shown(back), '01');
    f.run(1, 1);
    assert.equal(shown(a), '01');
    for (let i = 0; i < 30; i++) f.add(10 + i, 100 + i * 3, (i % 5) * 3);
    f.run(1, 3);
    assert.equal(D.FPDetail.stats.extra, D.FPDetail.EXTRA);
    assert.ok(D.FPDetail.stats.near <= D.FPDetail.EXTRA);
  });

  it('leaves wrecks alone', () => {
    const f = field(), a = f.add(1, 30);
    a.charred = {};
    f.step();
    assert.ok(a.children[0].autoUpdate);
  });
});

describe('wide shadow map', () => {
  it('moves in whole texels of its own grid and is put back after the frame', () => {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1.2, 0.15, 4000);
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = sc.bottom = -80; sc.right = sc.top = 80; sc.near = 10; sc.far = 500; sc.updateProjectionMatrix();
    scene.add(sun, sun.target);
    const near = D.FPShadows.create(THREE, scene, camera, sun);
    const dir = new THREE.Vector3(-0.79, 0.26, -0.55).normalize(), texel = 160 / 2048;
    let at;
    const composer = { renderer: { shadowMap: { render() {} } }, render: () => { sun.shadow.updateMatrices(sun); at = new THREE.Vector3(10, 0, 20).applyMatrix4(sun.shadow.matrix).multiplyScalar(2048); } };
    const fr = (v) => v - Math.floor(v);
    let first;
    for (let i = 0; i < 20; i++) {
      sun.target.position.set(Math.round((i * 0.37) / texel) * texel, 0, Math.round((i * 0.21) / texel) * texel);
      sun.position.copy(sun.target.position).addScaledVector(dir, 250);
      const was = sun.target.position.clone();
      near.render(composer, 0.016, { heightAt: () => 0 });
      assert.ok(sun.target.position.equals(was));
      if (!first) first = [fr(at.x), fr(at.y)];
      for (const [p, q] of [[fr(at.x), first[0]], [fr(at.y), first[1]]]) { const e = Math.abs(p - q); assert.ok(Math.min(e, 1 - e) < 1e-3, 'sub-texel slip ' + e); }
    }
  });
});

describe("commander's gun finish", () => {
  it('reads its per-vertex values only within range', () => {
    const s = compile(lv(tpl)[0].material).fragmentShader;
    const a = s.indexOf("The commander's own gun. vE"), b = s.indexOf('dusty = 0.3 * (1.0 - pol * 0.7);');
    assert.ok(a > 0 && b > a);
    const seg = s.slice(a, b);
    assert.match(seg, /vec3 gE = clamp\(vE\.xyz, 0\.0, 1\.0\);/);
    assert.doesNotMatch(seg.replace('clamp(vE.xyz, 0.0, 1.0)', ''), /vE\.[xyz]/);
  });
  it('is wired into the ground view only', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    assert.match(src, /D\.FPDetail\.begin\([^)]*\);\n\s*nearShadows\.render/);
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), /js\/fp\/detail\.js/);
  });
});
