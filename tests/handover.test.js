'use strict';
// Wrecks, building fittings and squad shadows that used to appear in one frame in the tank view.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['armor', 'numbers', 'ww1', 'hulk', 'wounds', 'shadows', 'detail', 'sight', 'handover']) {
  const p = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(p)) require(p);
}
const D = globalThis.Dune2;
const H = D.FPHandover || { stats: {}, warm: () => [] };
let THREE, tpl, hulk;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture();
  D.FPAssets = Object.assign({}, D.FPAssets, { tex: { ww1: { diff: t, nor: t, arm: t }, ww1detail: { nor: t } } });
  D.FPWW1.init(THREE);
  if (D.FPNumbers.init) D.FPNumbers.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  tpl = D.FPWW1.build('combatTank', 'player');
  hulk = D.FPArmor.material({ char: true });
});
afterEach(() => {
  D.FPSight.end(); D.FPDetail.end();
  D.FPSight.off = true; D.FPSight.begin(); D.FPSight.off = false;
  H.off = true; if (H.begin) { H.begin(); H.end(); }
  H.off = H.failed = H.always = false; H.stats.errors = 0;
  D.FPDetail.always = false;
});

const compile = (m, kind = 'standard') => {
  const L = THREE.ShaderLib[kind], sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};
const renderer = () => { const props = new Map(); return { properties: { get(m) { if (!props.has(m)) props.set(m, {}); return props.get(m); } } }; };
const ground = { heightAt: () => 0 };

function field() {
  const camera = new THREE.PerspectiveCamera(70, 1.2, 0.15, 4000);
  camera.updateMatrixWorld();
  const units = new Map(), buildings = new Map(), remains = [], R = renderer(), scene = new THREE.Scene();
  const begin = (zoom = 1) => {
    D.FPSight.begin(THREE, camera, units, buildings, remains, ground, zoom, 1 / 60, null);
    D.FPDetail.begin(THREE, R, camera, units, zoom, 1 / 60);
    for (const r of remains) { const l = r.v.obj.children[0]; r.v.obj.updateMatrixWorld(true); if (l.isLOD && l.autoUpdate) l.update(camera); }
  };
  const end = () => { D.FPSight.end(); D.FPDetail.end(); };
  const run = (n, zoom = 1) => { for (let i = 0; i < n; i++) { begin(zoom); end(); } };
  const wreck = (d, x = 0) => {
    const obj = tpl.clone(true);
    obj.position.set(x, 0, -d);
    obj.traverse((o) => { if (o.isMesh) o.material = hulk; });
    obj.charred = hulk;
    remains.push({ v: { obj, parts: { mounts: [] } } });
    return obj;
  };
  const house = (d, shared = true) => {
    const obj = new THREE.Group(); obj.position.set(0, 0, -d); scene.add(obj);
    const near = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(90), 3));
    const far = new THREE.BufferGeometry();
    if (shared) { far.setAttribute('position', near.attributes.position); far.setDrawRange(0, 12); } else far.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(36), 3));
    near.userData.far = far;
    const mat = new THREE.MeshStandardMaterial();
    mat.userData.worn = true; mat.defines.WORN = 1; mat.customProgramCacheKey = () => 'worn';
    mat.onBeforeRender = function () { mat.seen = this; };
    const o = new THREE.Mesh(far, mat); o.castShadow = true; obj.add(o);
    const dress = { on: true, far: true, lod: 90, swap: [[o, far, near]], home: scene };
    const b = { obj, info: { height: 10 }, parts: {}, dress, o, near, far, mat, set(f) { dress.far = f; o.geometry = f ? far : near; } };
    buildings.set(buildings.size + 1, b);
    return b;
  };
  const blob = new THREE.MeshBasicMaterial({ transparent: true });
  const squad = (d, x = 0) => {
    const obj = new THREE.Group(); obj.position.set(x, 0, -d);
    const soldiers = [0, 1].map(() => { const holder = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry()), shade = new THREE.Mesh(new THREE.PlaneGeometry(), blob); shade.name = 'soldierShade'; shade.visible = false; holder.add(body, shade); obj.add(holder); return { holder, body, shade }; });
    soldiers[0].farLife = true; soldiers[0].at = { x, near: false };
    const v = { obj, shadow: false, info: { infantry: true }, parts: { soldiers }, set(on) { v.shadow = on; for (const s of soldiers) s.body.castShadow = s.shade.visible = on; } };
    units.set(units.size + 1, v);
    return v;
  };
  return { camera, units, buildings, remains, R, scene, begin, end, run, wreck, house, squad };
}
const lv = (o) => o.children[0].levels.map((l) => l.object);
/** Share of the near model drawn. */
const wreckShare = (o) => { const [n, f] = lv(o); return n.visible && f.visible ? 1 - n.hand.S.k : n.visible ? 1 : 0; };
const fitShare = (b) => { const s = b.obj.getObjectByName('handover'); return s ? 1 - s.hand.S.k : b.o.geometry === b.near ? 1 : 0; };
const menShare = (v) => { const b = v.parts.soldiers[0].body; return b.handShade ? b.handShade.k : b.castShadow ? 1 : 0; };
/** The largest change of that share from one frame to the next. */
function largest(f, share, n = 40, zoom = 1) {
  let last = null, most = 0;
  for (let i = 0; i < n; i++) { f.begin(zoom); const k = share(); f.end(); if (last !== null) most = Math.max(most, Math.abs(k - last)); last = k; }
  return { most, last };
}
const step = (f, share, change, zoom = 1) => {
  f.begin(zoom); const a = share(); f.end();
  change();
  f.begin(zoom); const b = share(); f.end();
  const r = largest(f, share, 40, zoom);
  return { most: Math.max(Math.abs(b - a), r.most, Math.abs(r.last - b) / 20), last: r.last };
};
const leaks = (root) => { let n = 0; root.traverse((o) => { if (o.name === 'handover' || o.hand || o.handShade || (o.material && o.material.handKey) || o.customDepthMaterial) n++; }); return n; };

describe('soft hand-overs in the tank view', () => {
  it('dissolves a wreck into its damaged model', () => {
    H.always = true;
    const f = field(), w = f.wreck(100);
    f.run(3);
    const r = step(f, () => wreckShare(w), () => { w.position.z = -60; });
    assert.ok(r.most < 0.1, 'largest step ' + r.most);
    assert.equal(r.last, 1);
    assert.ok(lv(w).every((m) => m.material === hulk));
    assert.equal(leaks(w), 0);
    assert.ok(w.children[0].autoUpdate);
  });

  it('keeps the damaged model of a few wrecks through the gun sight', () => {
    H.always = true;
    const f = field(), ws = [];
    for (let i = 0; i < 8; i++) ws.push(f.wreck(100 + i * 4, i));
    f.run(3, 3);
    f.begin(3);
    assert.equal(wreckShare(ws[0]), 1);
    assert.equal(ws.filter((w) => wreckShare(w) === 1).length, H.EXTRA);
    f.end();
  });

  it('starts a new wreck from the model the living tank had', () => {
    H.always = D.FPDetail.always = true;
    const f = field(), ws = [0, 1, 2, 3].map((i) => f.wreck(90 + i, i));
    const obj = f.wreck(100), r = f.remains.pop();
    delete obj.charred;
    f.units.set(1, { obj, parts: { mounts: [] }, u: { id: 1 } });
    f.run(40, 3);
    assert.equal(wreckShare(obj), 1);
    f.units.delete(1);
    obj.charred = hulk;
    f.remains.push(r);
    f.begin(3);
    const k = wreckShare(obj);
    f.end();
    assert.ok(k > 0.9, 'lost its detail at once: ' + k);
    assert.equal(ws.filter((w) => wreckShare(w) === 1).length, 3);
    assert.ok(largest(f, () => wreckShare(obj), 40, 3).most < 0.1);
  });

  it('limits how many wrecks dissolve at once and lets the others wait', () => {
    H.always = true;
    const f = field(), ws = [];
    for (let i = 0; i < 7; i++) ws.push(f.wreck(100, i));
    f.run(3);
    for (const w of ws) w.position.z = -60;
    let last = ws.map(() => 0);
    for (let i = 0; i < 90; i++) {
      f.begin();
      const now = ws.map(wreckShare);
      assert.ok(now.filter((k) => k > 0 && k < 1).length <= 3);
      now.forEach((k, j) => assert.ok(Math.abs(k - last[j]) < 0.1, 'no outright swap'));
      last = now;
      f.end();
    }
    assert.ok(last.every((k) => k === 1));
  });

  for (const shared of [true, false]) it(`dissolves building fittings in (${shared ? 'shared' : 'separate'} far model)`, () => {
    H.always = true;
    const f = field(), b = f.house(80, shared);
    f.run(3);
    const r = step(f, () => fitShare(b), () => b.set(false));
    assert.ok(r.most < 0.1, 'largest step ' + r.most);
    assert.equal(r.last, 1);
    b.set(true);
    f.run(5);
    f.begin();
    const s = b.obj.getObjectByName('handover'), t = s.material;
    assert.equal(t.defines.WORN, 1);
    assert.equal(t.userData, b.mat.userData);
    t.onBeforeRender(f.R, null, null, null, s);
    assert.equal(b.mat.seen, t, 'scars are bound to the twin');
    assert.match(compile(t).fragmentShader, /handCell/);
    assert.doesNotMatch(compile(b.mat).fragmentShader, /handCell/);
    if (shared) { assert.equal(b.o.geometry, b.far); assert.equal(s.geometry.drawRange.start, 12); assert.equal(s.geometry.drawRange.count, 18); }
    assert.ok(s.castShadow && s.customDepthMaterial);
    if (!shared) {
      assert.ok(b.o.castShadow && b.o.customDepthMaterial);
      const sh = compile(s.customDepthMaterial, 'depth');
      s.onBeforeShadow(f.R, s, null, null, s.geometry, s.customDepthMaterial, null);
      const far = sh.uniforms.uHand.value.toArray();
      b.o.onBeforeShadow(f.R, b.o, null, null, b.o.geometry, b.o.customDepthMaterial, null);
      const near = sh.uniforms.uHand.value.toArray();
      assert.equal(far[0], near[0]);
      assert.notEqual(far[1], near[1], 'shadows of the two models share out the texels');
    }
    f.end();
    assert.equal(b.o.geometry, b.far);
    assert.equal(b.o.material, b.mat);
    assert.equal(leaks(b.obj), 0);
  });

  it('dissolves the fittings the gun sight lends', () => {
    H.always = true;
    const f = field(), b = f.house(150);
    f.run(3);
    f.begin(1); const a = fitShare(b); f.end();
    f.begin(3); const c = fitShare(b); f.end();
    assert.ok(Math.abs(c - a) < 0.1, 'first step ' + (c - a));
    const r = largest(f, () => fitShare(b), 40, 3);
    assert.ok(r.most < 0.1);
    assert.equal(r.last, 1);
    assert.equal(b.o.geometry, b.far);
  });

  it('fades squad shadows in and out', () => {
    H.always = true;
    const f = field(), v = f.squad(60), w = f.squad(60, 3);
    f.run(3);
    const r = step(f, () => menShare(v), () => v.set(true));
    assert.ok(r.most < 0.1, 'largest step ' + r.most);
    assert.equal(r.last, 1);
    v.set(false); w.set(true);
    f.run(5);
    f.begin();
    const a = v.parts.soldiers[0], b = w.parts.soldiers[0];
    const sh = compile(a.body.customDepthMaterial, 'depth');
    assert.match(sh.fragmentShader, /handCell/);
    a.body.onBeforeShadow(f.R, a.body, null, null, a.body.geometry, a.body.customDepthMaterial, null);
    const ka = sh.uniforms.uHand.value.x;
    b.body.onBeforeShadow(f.R, b.body, null, null, b.body.geometry, b.body.customDepthMaterial, null);
    assert.ok(ka > 0 && ka < 1);
    assert.notEqual(sh.uniforms.uHand.value.x, ka, 'each squad sends its own share');
    a.shade.material.onBeforeRender(f.R, null, null, null, a.shade);
    assert.ok(a.shade.material.opacity > 0 && a.shade.material.opacity < 1);
    f.end();
    assert.equal(a.body.castShadow, false);
    assert.equal(a.shade.visible, false);
    assert.equal(a.shade.material.opacity, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(a.body, 'onBeforeShadow'), false);
    assert.equal(leaks(v.obj) + leaks(w.obj), 0);
  });

  it('fades the squad shadows the gun sight lends', () => {
    H.always = true;
    const f = field(), v = f.squad(90);
    f.run(3);
    f.begin(1); const a = menShare(v); f.end();
    f.begin(3); const c = menShare(v); f.end();
    assert.ok(Math.abs(c - a) < 0.1, 'first step ' + (c - a));
    const r = largest(f, () => menShare(v), 40, 3);
    assert.ok(r.most < 0.1);
    assert.equal(r.last, 1);
    assert.equal(v.parts.soldiers[0].body.castShadow, false);
  });

  it('keeps the off switch, and waits for shaders linked ahead', () => {
    const f = field(), w = f.wreck(100), b = f.house(80), v = f.squad(60);
    const jump = () => {
      w.position.z = -100; b.set(true); v.set(false); f.run(3);
      w.position.z = -60; b.set(false); v.set(true);
      f.begin();
      const k = [wreckShare(w), fitShare(b), menShare(v)];
      f.end();
      return k;
    };
    assert.deepEqual(jump(), [1, 1, 1], 'old swaps before the shaders are ready');
    const stand = H.warm(THREE, tpl, hulk);
    assert.ok(stand.length >= 2);
    const done = new Set();
    stand.push(H.warmFit(THREE, b.o, done));
    assert.equal(H.warmFit(THREE, b.o, done), null);
    assert.ok(H.warmFit(THREE, b.o, new Set()), 'warmed again on a later entry');
    const rig = new THREE.Group(); rig.add(new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
    stand.push(H.warmMen(THREE, rig));
    for (const s of stand) { assert.ok(s.handWarm); f.R.properties.get(s.material).currentProgram = { program: {} }; }
    assert.ok(jump().every((k) => k < 0.1));
    H.off = true;
    assert.deepEqual(jump(), [1, 1, 1]);
    assert.deepEqual(H.warm(THREE, tpl, hulk), []);
    assert.match(read('js/fp/handover.js'), /get\('handover'\) === '0'/);
  });

  it('restores the old behavior when something fails', () => {
    H.always = true;
    const f = field(), w = f.wreck(100), b = f.house(80), v = f.squad(60);
    f.run(3);
    w.position.z = -60; b.set(false); v.set(true);
    f.run(3);
    const get = f.R.properties.get;
    H.always = false;
    f.R.properties.get = () => { throw new Error('boom'); };
    f.begin();
    assert.equal(H.failed, true);
    assert.equal(H.lent, 0);
    assert.deepEqual([wreckShare(w), fitShare(b), menShare(v)], [1, 1, 1]);
    f.end();
    f.R.properties.get = get;
    assert.equal(leaks(w) + leaks(b.obj) + leaks(v.obj), 0);
    assert.ok(w.children[0].autoUpdate);
    // Failing in the middle of a frame.
    H.failed = false; H.always = true;
    w.position.z = -100; b.set(true); v.set(false); f.run(3);
    w.position.z = -60; b.set(false); v.set(true); f.run(3);
    f.begin();
    assert.ok(H.lent > 0);
    const s = b.obj.getObjectByName('handover'), send = D.FPArmor.send;
    D.FPArmor.send = () => { throw new Error('mid'); };
    s.material.onBeforeRender(f.R, null, null, null, s);
    D.FPArmor.send = send;
    assert.equal(H.failed, true);
    assert.equal(H.lent, 0);
    assert.equal(leaks(w) + leaks(b.obj) + leaks(v.obj), 0);
    assert.ok(lv(w).every((m) => m.material === hulk));
    f.end();
  });

  it('draws nothing from Math.random', () => {
    H.always = true;
    const f = field(), w = f.wreck(100), b = f.house(80), v = f.squad(60);
    f.run(3);
    const r = Math.random;
    let n = 0;
    Math.random = () => { n++; return r(); };
    try {
      H.warm(THREE, tpl, hulk); H.warmFit(THREE, b.o, new Set());
      w.position.z = -60; b.set(false); v.set(true);
      f.run(40);
    } finally { Math.random = r; }
    assert.ok(H.stats.frames > 0);
    assert.equal(n, 0);
  });

  it('hides the lesser model and foot shade from occlusion', () => {
    H.always = true;
    const ao = { overrideVisibility() {}, restoreVisibility() {} };
    D.FPDetail.occlusion(ao);
    const f = field(), w = f.wreck(100), v = f.squad(60);
    f.run(3);
    w.position.z = -60; v.set(true);
    f.run(3);
    f.begin();
    const shade = v.parts.soldiers[0].shade;
    ao.overrideVisibility();
    assert.equal(lv(w).filter((m) => m.visible).length, 1);
    assert.equal(shade.visible, false);
    ao.restoreVisibility();
    assert.equal(lv(w).filter((m) => m.visible).length, 2);
    assert.equal(shade.visible, true);
    f.end();
  });

  it('dissolves the occlusion of both models and gives the pass back', () => {
    H.always = true;
    const drawn = [], over = new THREE.MeshNormalMaterial(), r = { renderBufferDirect(c, sc, g, m, o) { drawn.push([o, m]); } };
    const stock = r.renderBufferDirect;
    const f = field(), w = f.wreck(100), other = new THREE.Mesh();
    const ao = { overrideVisibility() {}, restoreVisibility() {}, renderOverride(q, m) { for (const o of [...lv(w), other]) q.renderBufferDirect(null, null, null, m, o, null); } };
    D.FPDetail.occlusion(ao);
    f.run(3);
    w.position.z = -60;
    f.run(3);
    f.begin();
    ao.overrideVisibility();
    assert.equal(lv(w).filter((m) => m.visible).length, 2);
    ao.renderOverride(r, over);
    ao.restoreVisibility();
    assert.equal(drawn[2][1], over);
    assert.match(compile(drawn[0][1], 'normal').fragmentShader, /handCell/);
    assert.equal(r.renderBufferDirect, stock);
    f.end();
    drawn.length = 0;
    ao.renderOverride(r, over);
    assert.ok(drawn.every((d) => d[1] === over));
  });

  it('fades the shadows of wrecks and fittings the same way as their models', () => {
    H.always = true;
    const kept = (m, kind, side) => {
      const sh = compile(m, kind), q = /\{ if \((.*handCell.*)\) discard; \}/.exec(sh.fragmentShader);
      assert.ok(q, 'discard test');
      const drops = new Function('handCell', 'gl_FragCoord', 'uHand', `return ${q[1]};`);
      let n = 0;
      for (let i = 0; i < 100; i++) if (!drops(() => (i + 0.5) / 100, { xy: 0 }, side)) n++;
      return n / 100;
    };
    const agree = (f, o, share) => {
      const sh = compile(o.customDepthMaterial, 'depth');
      o.onBeforeShadow(f.R, o, null, null, o.geometry, o.customDepthMaterial, null);
      const u = sh.uniforms.uHand.value, shadow = kept(o.customDepthMaterial, 'depth', { x: u.x, y: u.y });
      const color = kept(o.material, 'standard', { x: o.hand.S.k, y: o.hand.far });
      assert.equal(shadow, color);
      assert.ok(Math.abs(shadow - share) < 0.02, shadow + ' of the shadow for ' + share + ' of the model');
    };
    for (const shared of [true, false]) {
      const f = field(), w = f.wreck(100), b = f.house(80, shared);
      f.run(3);
      w.position.z = -60; b.set(false);
      f.run(5);
      f.begin();
      const k = wreckShare(w), j = fitShare(b);
      assert.ok(k > 0.1 && k < 0.4 && j > 0.1 && j < 0.4);
      agree(f, lv(w)[0], k);
      agree(f, lv(w)[1], 1 - k);
      if (shared) agree(f, b.obj.getObjectByName('handover'), j);
      else { agree(f, b.o, j); agree(f, b.obj.getObjectByName('handover'), 1 - j); }
      f.end();
    }
  });

  it('is wired into the ground view only', () => {
    const html = read('index.html');
    assert.ok(html.indexOf('js/fp/handover.js') > html.indexOf('js/fp/sight.js'));
    assert.ok(html.indexOf('js/fp/handover.js') < html.indexOf('js/fp/view.js'));
    assert.match(read('js/fp/prelink.js'), /S\.ground && D\.FPHandover/);
    assert.match(read('js/fp/tankahead.js'), /'handover'.*D\.FPHandover\.drop/);
    for (const n of fs.readdirSync(path.join(__dirname, '..', 'js', 'fp'))) {
      if (/^(air|cmd|command|flyover|flight)/.test(n)) assert.doesNotMatch(read('js/fp/' + n), /FPHandover/, n);
    }
  });
});
