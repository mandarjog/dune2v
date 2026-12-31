'use strict';
const { test, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const fp = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['slabwear', 'numbers', 'scars', 'used', 'models', 'dress', 'works', 'turrets', 'ruins', 'site', 'airslabs', 'airused', 'airroofs', 'airfacade', 'airworks', 'airwreck', 'airsite']) if (fs.existsSync(fp(f))) require(fp(f));
const GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
const TRAPS = [2, 9, 11, 15, 17, 21], SILOS = [13, 20, 23, 24];
let THREE, scene, game, views;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});
afterEach(() => { if (D.FPUsed) D.FPUsed.off = false; D.AirUsed.leave(); scene.clear(); });

const compile = (m) => {
  const L = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: L.vertexShader, fragmentShader: L.fragmentShader };
  m.onBeforeCompile(sh);
  return sh;
};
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
    near += src.slice(a, mid); far += src.slice(mid, end); at = end;
  }
}
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };
const count = (s, c) => s.split(c).length - 1;
function add(id, type, owner = 'player') {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id, type, owner, tileX: 0, tileY: 0, tileW, tileH, hp: 100, hpMax: 100, buildProgress: 1 };
  game.buildings.push(b);
  return b;
}
function base() {
  game = { fx: [], buildings: [], units: [], projectiles: [], power: {} };
  TRAPS.forEach((id) => add(id, 'windtrap')); SILOS.forEach((id) => add(id, 'silo')); add(30, 'refinery');
  game.buildings.sort((a, b) => a.id - b.id);
  if (D.FPUsed) D.FPUsed.know(game);
}
function view(b) {
  const obj = D.FPModels.building(b.type, b.owner, b.tileW, b.tileH);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj), L: D.FPModels.layout(obj) };
  v.marks = D.FPModels.numbers(b.type, b.owner, b.tileW, b.tileH);
  D.FPScars.sync(game, b, v, 0.05);
  D.FPDress.ahead(THREE, b, Infinity);
  for (let i = 0; i < 5 && v.dress === undefined; i++) D.FPDress.sync(THREE, b, v, 20, game);
  assert.ok(v.dress, b.type);
  views.set(b.id, v);
  return v;
}
function enter() { views = new Map(); for (const b of game.buildings) view(b); }
const of = (type) => game.buildings.filter((b) => b.type === type);
const geos = (v) => v.dress.swap.map((s) => s[2]).concat(v.dress.extra.map((o) => o.geometry));
function print(v) {
  let h = 7;
  for (const g of geos(v)) for (const k of ['position', 'color', 'bPart']) {
    const a = g.attributes[k];
    if (a) for (let i = 0; i < a.array.length; i += 3) h = (h * 31 + Math.round(a.array[i] * 100)) % 1000000007;
  }
  return h;
}
const prints = (type) => of(type).map((b) => print(views.get(b.id)));
function code(g) {
  const a = g.attributes.bPart;
  if (!a) return 0;
  let k = 0;
  for (let i = 2; i < a.array.length; i += 4) if (a.array[i] > 1.5) k = Math.max(k, Math.floor(a.array[i] * 0.5 + 0.005));
  return k;
}
const look = (v) => Math.max(0, ...geos(v).map(code));
function added(v) {
  const out = [], take = (g, from) => { const a = g.attributes.position.array; for (let i = from * 3; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]]); };
  for (const [, , g] of v.dress.swap) take(g, g.userData.kept);
  for (const o of v.dress.extra) take(o.geometry, 0);
  return out;
}
const without = (m) => { const U = D.FPUsed; D.FPUsed = undefined; try { return compile(m); } finally { D.FPUsed = U; } };
function fresh() {
  const was = D.FPUsed;
  delete require.cache[require.resolve(fp('used'))]; require(fp('used'));
  Object.assign(D.FPUsed.sources, was.sources);
  return D.FPUsed;
}

test('six windtraps and four silos each wear a look of their own from the tank', () => {
  base(); enter();
  assert.equal(new Set(prints('windtrap')).size, 6);
  assert.equal(new Set(prints('silo')).size, 4);
  for (const type of ['windtrap', 'silo']) {
    const codes = of(type).map((b) => look(views.get(b.id)));
    assert.equal(new Set(codes).size, codes.length);
    assert.ok(codes.every((c) => c > 0));
    const sizes = of(type).map((b) => added(views.get(b.id)).length);
    assert.equal(new Set(sizes).size, codes.length, 'different fittings');
  }
  assert.equal(look(views.get(30)), 0, 'other buildings are left alone');
  assert.equal(D.FPUsed.stats.failed, 0);
});

test('each building keeps the look it has in flight, across entries and losses', () => {
  base(); enter();
  const was = prints('windtrap'), silos = prints('silo');
  D.AirUsed.enter(game);
  for (const b of of('windtrap')) assert.equal(look(views.get(b.id)), D.AirUsed.look(b) + 1);
  for (const b of of('silo')) assert.equal(look(views.get(b.id)), D.AirUsed.look(b) + 9);
  D.AirUsed.leave();
  assert.equal(D.AirUsed.held(), 0, 'the tank view leaves nothing in the flight module');
  const air = read('js/fp/airused.js'), ground = read('js/fp/used.js');
  for (const re of [/deck: \[[^\]]+\], lay: \[[^\]]+\], side: \[[^\]]+\], drift: [\d.]+, fix: [\d.]+, tone: [\d.]+, fade: [\d.]+, panel: [\d.]+, band: \d/g, /tone: \[[^\]]+\], fade: \[[^\]]+\], swap: [\d.]+, dust: [\d.]+, coat: \d/g]) {
    assert.deepEqual(ground.match(re), air.match(re));
  }
  scene.clear();
  game.buildings = game.buildings.filter((b) => b.id !== TRAPS[0]);
  game.buildings.reverse();
  enter();
  game.buildings.reverse();
  assert.deepEqual(prints('windtrap'), was.slice(1));
  assert.deepEqual(prints('silo'), silos);
});

test('the off switch gives back the old looks and other views keep the shared model', () => {
  base(); enter();
  const on = prints('windtrap'), v = views.get(TRAPS[0]), sw = v.dress.swap;
  assert.ok(D.FPUsed);
  const shared = D.FPModels.building('windtrap', 'player', 2, 2).getObjectByName('body').children.map((o) => o.geometry);
  assert.ok(shared.every((g) => code(g) === 0));
  new THREE.Scene().add(v.obj);
  assert.ok(v.dress.swap.every(([o, a]) => o.geometry === a));
  D.FPUsed.off = true;
  assert.ok(v.dress.swap.every(([o, a]) => o.geometry === a), 'switching while borrowed keeps the shared model');
  D.FPUsed.off = false;
  assert.ok(v.dress.swap.every(([o, a]) => o.geometry === a));
  scene.add(v.obj);
  D.FPUsed.off = true;
  assert.ok(new Set(prints('windtrap')).size <= 3);
  assert.ok(new Set(prints('silo')).size <= 3);
  for (const b of of('windtrap').concat(of('silo'))) {
    const w = views.get(b.id);
    assert.equal(look(w), 0);
    const V = D.FPDress.ahead(THREE, b, Infinity);
    assert.equal(V.used, undefined);
    assert.deepEqual(w.dress.swap.map((s) => s[2]), V.swap.filter(Boolean));
    assert.ok(w.dress.swap.every(([o, , g]) => o.geometry === g));
  }
  D.FPUsed.off = false;
  assert.deepEqual(prints('windtrap'), on);
  assert.equal(v.dress.swap, sw, 'the list the sight reads is kept');
  const b = add(40, 'windtrap');
  D.FPUsed.off = true;
  const w = view(b);
  assert.equal(look(w), 0);
  D.FPUsed.off = false;
  assert.equal(look(w), D.FPUsed.look(b) + 1);
});

test('the wear is in the ground branch only, in the same programs and before the numbers', () => {
  base(); enter();
  const v = views.get(TRAPS[0]);
  let seen = 0;
  for (const [o] of v.dress.swap) {
    const m = o.material, key = m.customProgramCacheKey();
    if (!/^surf-(wall|clad|slab|bsteel)(-|$)/.test(key)) continue;
    seen++;
    const sh = compile(m), old = without(m), a = branches(sh.fragmentShader), b = branches(old.fragmentShader);
    assert.equal(a.far, b.far);
    assert.equal(sh.vertexShader, old.vertexShader);
    assert.equal(m.customProgramCacheKey(), key);
    assert.deepEqual(Object.keys(sh.uniforms).sort(), Object.keys(old.uniforms).sort());
    assert.equal(count(a.near, 'sampler2D'), count(b.near, 'sampler2D'));
    assert.equal(count(a.near, '{'), count(a.near, '}'));
    assert.equal(count(a.near, '('), count(a.near, ')'));
    assert.doesNotMatch(a.far, /guRead/);
    const at = a.near.indexOf('guRead(); vec3 bN');
    assert.ok(at > 0);
    assert.ok(at < a.near.indexOf('col = mix(col, sandC, bSand);'));
    if (/^surf-(wall|clad)/.test(key)) {
      const w = a.near.indexOf(/wall/.test(key) ? 'if (guOn > 0.5 && y > 0.75)' : 'bsR = mix(bsR, 0.45, guNew * 0.6);');
      assert.ok(w > 0 && w < a.near.indexOf(D.FPScars.PAINT), key);
    }
  }
  assert.equal(seen, 4);
});

test('fans, doorways, ways out and painted numbers stay clear', () => {
  base(); enter();
  for (const b of of('windtrap').concat(of('silo'))) {
    const v = views.get(b.id), L = v.L, pts = added(v), movers = v.obj.children.filter((o) => o.name === 'mover');
    assert.ok(look(v) > 0);
    const shared = D.FPModels.building(b.type, 'player', b.tileW, b.tileH).children.filter((o) => o.name === 'mover');
    assert.ok(movers.length > 0);
    movers.forEach((o, i) => assert.equal(o.children[0].geometry, shared[i].children[0].geometry));
    for (const g of geos(v)) for (const k in g.attributes) assert.equal(g.attributes[k].count, g.attributes.position.count);
    for (const [x, y, z] of pts) {
      assert.ok(Number.isFinite(x + y + z));
      assert.ok(Math.abs(x) <= L.w / 2 + 0.01 && Math.abs(z) <= L.d / 2 + 0.01, `${b.type} fitting outside at ${[x, y, z]}`);
      const fan = b.type === 'windtrap' ? L.funnels.some((F) => Math.hypot(x - F.x, z - F.z) < 2.5 && Math.abs(y - F.y - 6.1) < 0.35)
        : Math.hypot(x, z) < 1.45 && Math.abs(y - 9.52) < 0.35;
      assert.ok(!fan, `${b.type} fitting in a fan at ${[x, y, z]}`);
      if (b.type === 'silo') assert.ok(!(y < 3 && ((Math.abs(x) < 0.6 && z > 1.5) || (Math.abs(z) < 0.6 && x > 1.5))), `silo way out blocked at ${[x, y, z]}`);
    }
    assert.ok(v.marks.length > 0);
    for (const s of v.marks) {
      const e = s.m.elements;
      for (const p of pts) {
        const r = [p[0] - e[12], p[1] - e[13], p[2] - e[14]], d = (i) => r[0] * e[i] + r[1] * e[i + 1] + r[2] * e[i + 2];
        assert.ok(!(Math.abs(d(0)) < s.w / 2 && Math.abs(d(4)) < s.h / 2 && d(8) > -0.1 && d(8) < 2), `${b.type} covers its number at ${p}`);
      }
    }
    for (const B of L.blocks) for (const F of B.faces) if (F) for (const bay of F.bays) if (bay.door) {
      const sg = F.f & 1 ? -1 : 1;
      for (const p of pts) {
        const u = F.f < 2 ? p[0] - B.x : p[2] - B.z, o = F.f < 2 ? (p[2] - B.z) * sg - B.bd / 2 : (p[0] - B.x) * sg - B.bw / 2;
        assert.ok(!(Math.abs(u - bay.u) < bay.door.dw / 2 && o > 0 && o < 3 && p[1] < 0.8 + bay.door.dh), `${b.type} blocks a door`);
      }
    }
  }
});

test('damage, construction and the detail swap follow the look', () => {
  base(); enter();
  const every = of('windtrap').concat(of('silo'));
  assert.equal(new Set(every.map((b) => look(views.get(b.id)))).size, 10);
  for (const b of every) {
    const v = views.get(b.id), was = look(v), sw = v.dress.swap.filter(([, , g]) => g.userData.far);
    assert.ok(was > 0 && sw.length > 0, 'every look drops its thin rods at a distance');
    assert.ok(sw.every(([, , g]) => g.userData.far.drawRange.count < g.attributes.position.count));
    D.FPDress.sync(THREE, b, v, 150, game);
    assert.ok(sw.every(([o, , g]) => o.geometry === g.userData.far));
    assert.equal(Math.max(...sw.map(([o]) => code(o.geometry))), was);
    D.FPDress.sync(THREE, b, v, 20, game);
    assert.ok(sw.every(([o, , g]) => o.geometry === g));
  }
  for (const b of [of('windtrap')[1], of('silo')[1]]) {
    const v = views.get(b.id), was = look(v);
    assert.ok(was > 0);
    const sw = v.dress.swap.filter(([, , g]) => g.userData.far);
    assert.ok(sw.length > 0);
    D.FPDress.sync(THREE, b, v, 150, game);
    assert.ok(sw.every(([o, , g]) => o.geometry === g.userData.far));
    assert.equal(Math.max(...sw.map(([o]) => code(o.geometry))), was);
    D.FPUsed.off = true;
    assert.ok(v.dress.swap.every(([o, , g]) => o.geometry === (g.userData.far || g)));
    D.FPUsed.off = false;
    assert.ok(sw.every(([o, , g]) => o.geometry === g.userData.far));
    D.FPDress.sync(THREE, b, v, 20, game);
    assert.ok(sw.every(([o, , g]) => o.geometry === g));
    b.hp = 15;
    for (let i = 0; i < 8; i++) D.FPScars.sync(game, b, v, 0.05);
    D.FPDress.sync(THREE, b, v, 20, game);
    assert.equal(look(v), was);
    for (const off of [true, false]) {
      D.FPUsed.off = off;
      assert.ok(v.dress.swap.every(([o, , g]) => o.geometry === g));
      assert.ok(v.dress.swap.some(([o]) => o.worn && o.worn.s.x > 0));
      assert.ok(v.dress.extra.every((o) => o.worn));
    }
    const s = add(b.id + 100, b.type);
    s.buildProgress = 0.5;
    const V = D.FPDress.ahead(THREE, s, Infinity);
    assert.equal(V.used, D.FPUsed.look(s));
    s.buildProgress = 1;
    const w = view(s);
    assert.deepEqual(w.dress.swap.map((q) => q[2]), V.swap.filter(Boolean));
  }
  const v = views.get(TRAPS[0]);
  v.obj.position.set(100, 0, 0);
  game.fx.push({ kill: 'building', x: 10, y: 0 });
  assert.ok(D.FPRuins.fall(THREE, game, v, { heightAt: () => 0.3 }, null, { x: 100, z: 30 }));
  for (let t = 0; t < 3; t += 0.1) D.FPRuins.update(0.1);
  D.FPRuins.clear();
});

test('a failure falls back to the old look', () => {
  assert.ok(D.FPUsed);
  const keep = D.FPUsed, fp0 = D.FP, kit = D.AirUsed.kit;
  try {
    base(); enter();
    D.FPUsed.off = true;
    const old = prints('windtrap');
    D.FPUsed.off = false;
    const m = views.get(TRAPS[0]).dress.swap.find(([o]) => /^surf-clad/.test(o.material.customProgramCacheKey()))[0].material;
    compile(m);
    const odd = { frag: { common: '', color_fragment: 'odd' } };
    assert.equal(quiet(() => D.FPUsed.surface(odd, 'clad')), odd);
    assert.deepEqual(prints('windtrap'), old);
    assert.ok(D.FPUsed.broken());
    assert.doesNotMatch(compile(m).fragmentShader, /guTrap/);
    assert.match(compile(m).fragmentShader, /guRead\(\); vec3 bN/, 'tagged sites still decode');

    let U = fresh();
    base(); enter();
    compile(m);
    D.FP = { debug: () => ({ scene, renderer: { info: { programs: [{ diagnostics: { runnable: false }, cacheKey: 'surf-clad-worn' }] } } }) };
    quiet(() => { for (let i = 0; i < 40; i++) U.tend(game); });
    D.FP = fp0;
    assert.equal(U.stats.refused, 1);
    assert.ok(m.defines.GU_PLAIN);
    delete m.defines.GU_PLAIN;
    assert.deepEqual(prints('windtrap'), old);

    U = fresh();
    base();
    const b = add(60, 'windtrap', 'enemy');
    D.AirUsed.kit = () => { throw new Error('no'); };
    const v = quiet(() => view(b));
    assert.ok(U.broken());
    assert.equal(look(v), 0);
    assert.ok(added(v).length > 1000);
  } finally { D.FP = fp0; D.AirUsed.kit = kit; D.FPUsed = keep; }
});

test('text and kits are prepared ahead and draw nothing from Math.random', () => {
  assert.ok(D.FPUsed);
  const keep = D.FPUsed, U = fresh(), rnd = Math.random;
  let calls = 0;
  try {
    base();
    const b = add(70, 'silo', 'enemy');
    U.know(game);
    U.off = true;
    D.FPDress.ahead(THREE, b, Infinity);
    U.off = false;
    Math.random = () => { calls++; return 0.5; };
    assert.equal(U.prepare(game), true);
    assert.equal(U.ready(), 4);
    let slices = 1;
    while (!D.FPDress.prepare(THREE, b, 0, 0) && slices < 500) slices++;
    U.tend(game); U.variant(b, 0);
    Math.random = rnd;
    const V = D.FPDress.ahead(THREE, b, Infinity);
    assert.equal(calls, 0);
    assert.ok(slices > 3);
    assert.equal(V.used, U.look(b));
    assert.equal(U.stats.late, 0);
    const n = U.stats.kits;
    views = new Map();
    view(b);
    assert.equal(U.stats.kits, n, 'nothing is left to build at entry');
    const guess = { id: 90, type: 'silo', owner: 'enemy' };
    assert.equal(U.look(guess), 1);
    assert.equal(U.look({ id: 91, type: 'silo', owner: 'enemy' }), 1, 'a guess is not written down');
  } finally { Math.random = rnd; D.FPUsed = keep; }
  const src = read('js/fp/tankahead.js'), line = src.split('\n').find((l) => l.includes("add('used looks'"));
  assert.ok(line);
  assert.ok(src.indexOf(line) < src.indexOf("add('walls'"), 'the text is ready before the walls link');
  let dropped = 0; const failed = [];
  new Function('D', 'add', 'fail', 'J', line)({ FPUsed: { prepare() { throw new Error('bad'); }, drop() { dropped++; } } }, (n, f) => f(), (e, o) => failed.push(o.chore), { game: {} });
  assert.deepEqual(failed, ['used looks']);
  assert.equal(dropped, 1);
  assert.match(src, /FPUsed\.key\(b, was\)/);
  const html = read('index.html');
  assert.ok(html.indexOf('js/fp/used.js') > 0 && html.indexOf('js/fp/used.js') < html.indexOf('js/fp/models.js'));
});
