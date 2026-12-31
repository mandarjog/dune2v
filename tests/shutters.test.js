'use strict';
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['slabwear', 'shutters', 'numbers', 'scars', 'used', 'models', 'drench']) if (fs.existsSync(path.join(__dirname, '..', 'js/fp', f + '.js'))) require(path.join(__dirname, '..', 'js/fp', f + '.js'));
const S = D.FPShutters, GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
let THREE;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
});
const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};
const model = (type, w = 3, d = 2) => { const o = D.FPModels.building(type, 'player', w, d); return { o, L: D.FPModels.layout(o) }; };
function branches(src) {
  let near = '', far = '', at = 0;
  for (;;) {
    const a = src.indexOf(GATE, at);
    if (a < 0) return { near, far: far + src.slice(at) };
    far += src.slice(at, a);
    const re = /^[ \t]*#(if|ifdef|ifndef|else|endif)\b.*$/gm;
    re.lastIndex = a + GATE.length;
    let depth = 0, mid = -1, end = -1, m;
    while ((m = re.exec(src))) {
      if (m[1].startsWith('if')) depth++;
      else if (m[1] === 'else') { if (!depth) mid = m.index; } else if (depth) depth--;
      else { end = m.index; break; }
    }
    near += src.slice(a, mid); far += src.slice(mid, end);
    at = end;
  }
}
const game = () => {
  const g = D.Game.create(); D.Scenario.startMassArmies(g, { perSide: 10, ai: false, sandworms: false });
  const me = D.Game.me(g);
  const list = ['heavyFactory', 'heavyFactory', 'heavyFactory', 'lightFactory', 'lightFactory'].map((t, i) => D.Entities.createBuilding(g, t, me, 10 + i * 4, 70, { complete: true }));
  return { g, me, list };
};
const viewOf = (b) => { const obj = D.FPModels.building(b.type, b.owner, b.tileW, b.tileH); return { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) }; };

test('factory gates are painted in the ground view only, in the same program, before damage and rain', () => {
  const { L } = model('heavyFactory');
  const sh = compile(L.mats.bsteel), { near, far } = branches(sh.fragmentShader);
  assert.match(near, /shOn = 1\.0/);
  assert.doesNotMatch(far, /uShOn|uShA|shOn/);
  assert.doesNotMatch(sh.vertexShader, /uShOn|uShA|shOn/);
  assert.equal(L.mats.bsteel.customProgramCacheKey(), 'surf-bsteel');
  assert.ok(sh.fragmentShader.includes('#include <dithering_fragment>'), 'handover keeps its anchor');
  const at = near.indexOf('shOn = 1.0'), mix = near.indexOf('col = mix(col, sandC, bSand);');
  assert.ok(at > 0 && at < mix && mix < near.indexOf('wState.x > 0.0'));
  assert.ok(mix < near.indexOf('uDr.x'));
  assert.match(near, /vObj\.y - 0\.8 - shA\.y/, 'the pattern rides up with the gate');
  assert.doesNotMatch(near.slice(near.indexOf('float shOn'), at + 2000), /texture2D|dFdx|fwidth/);
  for (const n of ['wall', 'clad', 'slab']) assert.doesNotMatch(compile(L.mats[n]).fragmentShader, /uShOn/);
  assert.equal(sh.uniforms.uShOn, S.U.uShOn);
});

test('the shader finds the gate and its eight bars, and nothing else', () => {
  for (const [t, w, d] of [['heavyFactory', 3, 2], ['lightFactory', 2, 2]]) {
    const { L } = model(t, w, d), o = L.body.children.find((c) => c.material === L.mats.bsteel);
    const P = o.geometry.attributes.position.array, B = o.geometry.attributes.bBox.array, A = o.geometry.attributes.bPart.array, bars = new Set();
    let leaf = 0;
    for (let i = 0; i < P.length / 3; i++) {
      const tall = A[i * 4 + 1] - A[i * 4], hw = B[i * 4 + 2], hd = B[i * 4 + 3];
      const bar = Math.abs(tall - 0.08) < 0.006 && Math.abs(hd - 0.25) < 0.006, isLeaf = Math.abs(tall - L.gate.h) < 0.02 && Math.abs(hd - 0.2) < 0.006 && Math.abs(A[i * 4] - 0.8) < 0.02;
      if (!(bar || isLeaf) || Math.abs(hw - L.gate.hw) > 0.02 || Math.abs(P[i * 3 + 2] - B[i * 4 + 1] - 8 - hd) > 0.03 || Math.abs(P[i * 3] - B[i * 4]) > 0.05) continue;
      if (bar) bars.add(A[i * 4].toFixed(2)); else leaf++;
    }
    assert.equal(bars.size, 8); assert.ok(leaf > 0);
    const { g } = game(), b = D.Entities.createBuilding(g, t, D.Game.me(g), 40, 70, { complete: true }), W = {};
    S.tend(g, b, W);
    const L2 = model(t, b.tileW, b.tileH).L;
    assert.ok(Math.abs(W.shutter.a.z - L2.gate.hw) < 1e-6 && Math.abs(W.shutter.a.w - L2.gate.h) < 1e-6);
    assert.ok(Math.abs(L2.gate.z - 8) < 1e-6);
  }
});

test('neighbouring factories wear different gates and keep them', () => {
  const { g, me, list } = game();
  S.know(g);
  const looks = list.map(S.look);
  assert.ok(new Set(looks).size >= 4);
  for (let i = 1; i < looks.length; i++) assert.notEqual(looks[i], looks[i - 1]);
  const views = list.map(viewOf);
  list.forEach((b, i) => D.FPScars.sync(g, b, views[i], 0.05));
  const W = views[1].worn.W;
  assert.equal(W.shutter.a.x, looks[1] + 1);
  S.lift(W, 2);
  S.send(W);
  assert.equal(S.U.uShA.value.y, 2);
  S.send({});
  assert.equal(S.U.uShA.value.x, 0);
  S.lift(W, 0);
  const site = D.Entities.createBuilding(g, 'heavyFactory', me, 10, 60, { complete: true });
  site.buildProgress = 0.5;
  S.site(g);
  assert.ok(S.U.uShN.value >= 1);
  const k = S.look(site);
  site.buildProgress = 1;
  const v = viewOf(site);
  D.FPScars.sync(g, site, v, 0.05);
  assert.equal(v.worn.W.shutter.a.x, k + 1);
  assert.deepEqual(list.map(S.look), looks);
  const foe = D.Entities.createBuilding(g, 'heavyFactory', D.Game.foe(g), 30, 60, { complete: true }), F = {};
  S.tend(g, foe, F);
  assert.notDeepEqual(F.shutter.b.x, W.shutter.b.x);
  const other = {};
  S.tend(g, { id: 999, type: 'refinery' }, other);
  assert.equal(other.shutter, undefined);
});

test('the off switch needs no recompile and the module draws nothing from Math.random', () => {
  const { L } = model('heavyFactory'), v = L.mats.bsteel.version, r = Math.random, { g, list } = game();
  let n = 0;
  Math.random = () => { n++; return 0.5; };
  try {
    S.prepare(g); S.tend(g, list[0], {}); S.surface(S.sources.bsteel(), 'bsteel');
    S.off = true;
    assert.equal(S.U.uShOn.value, 0);
    S.off = false;
    assert.equal(S.U.uShOn.value, 1);
  } finally { Math.random = r; }
  assert.equal(n, 0);
  assert.equal(L.mats.bsteel.version, v);
  assert.doesNotMatch(read('js/fp/shutters.js'), /Math\.random/);
});

test('the text is ready ahead of entry and the script loads before the models', () => {
  const src = read('js/fp/tankahead.js'), at = src.indexOf("add('shutters'");
  assert.ok(at > src.indexOf("add('used looks'") && at < src.indexOf("add('walls'"));
  const html = read('index.html'), i = (f) => html.indexOf(`js/fp/${f}.js`);
  assert.ok(i('shutters') > i('slabwear') && i('shutters') < i('models'));
  const roll = read('js/fp/rollout.js');
  assert.match(roll, /FPShutters\.lift\(G\.door\.worn, G\.grp\.visible \? G\.lift : 0\)/);
  assert.match(roll, /FPShutters\.lift\(G\.door\.worn, 0\)/);
  for (const f of ['tests/setup.js', 'server/game-loader.js']) if (fs.existsSync(path.join(__dirname, '..', f))) assert.doesNotMatch(read(f), /shutters/);
});

test('a missing anchor or a refused program leaves the old gate', () => {
  const load = () => { const k = require.resolve('../js/fp/shutters.js'); delete require.cache[k]; require(k); return D.FPShutters; };
  const warn = console.warn, fp = D.FP;
  console.warn = () => {};
  try {
    const a = load(), G = S.sources.bsteel();
    const odd = Object.assign({}, G, { frag: Object.assign({}, G.frag, { color_fragment: G.frag.color_fragment.replace('col = mix(col, sandC, bSand);', '') }) });
    assert.equal(a.surface(odd, 'bsteel'), odd);
    assert.ok(a.broken());
    const b = load(), m = { defines: {}, needsUpdate: false };
    assert.notEqual(b.surface(G, 'bsteel', m), G);
    D.FP = { debug: () => ({ renderer: { info: { programs: [{ cacheKey: 'surf-bsteel', diagnostics: { runnable: false } }] } } }) };
    b.tend(game().g, { id: 1, type: 'refinery' }, {});
    assert.ok(b.broken() && m.needsUpdate && m.defines.SH_PLAIN);
    assert.equal(b.surface(G, 'bsteel', m), G);
    b.off = false;
    assert.equal(b.U.uShOn.value, 0);
  } finally { console.warn = warn; D.FP = fp; D.FPShutters = S; }
});
