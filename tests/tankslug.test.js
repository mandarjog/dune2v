'use strict';
const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const root = path.join(__dirname, '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const hash = (a, h = 7) => { for (let i = 0; i < a.length; i++) h = (h * 31 + Math.round(a[i] * 1000)) % 1000000007; return h; };
const random = Math.random;
let THREE, fx, cam, S, lamps, cloud, parts, seed, bed, s = 1, calls = 0;
const trig = {
  next: null, host: null,
  bind(h) { this.host = h; },
  take(a, b, kind, hit, on) {
    const q = this.next;
    this.next = null;
    if (!q) return null;
    const e = on || b;
    return Object.assign({ kind, hit, on: on ? Object.assign({}, on) : null, a: { x: a.x, y: a.y, z: a.z }, e: { x: e.x, y: e.y, z: e.z }, split: hit === 'armor' && !!on, state: 'go', from: null }, q);
  },
  drew(q, ends, lit, to, dur) { q.ends = ends; q.dur = dur; this.last = q; if (q.split && q.state === 'go') this.host.strike(ends[0], q.kind, q.hit, dur); },
  flash() { return false; }, update() {}, clear() {},
};
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const plate = (o) => Object.assign({ x: 400, y: 1.5, z: 400, nx: 0, ny: 0.15, nz: 1, size: 1 }, o);
const run = (n) => { for (let i = 0; i < n; i++) fx.update(1 / 30); };
const dig = (x = 400, z = 400, dx = -15, dz = 0) => { fx.tracer(V(x + dx, 1.4, z + dz), V(x, 0.2, z), 'rocket', 'ground', null); run(4); };
const hit = (h = plate(), dx = -15, dz = 8) => { fx.tracer(V(h.x + dx, 1.4, h.z + dz), V(h.x, h.y, h.z), 'rocket', 'armor', h); run(4); };
const reset = () => { fx.clear(); fx.update(0.001); seed(5); calls = 0; };
const sys = () => S.sys();
const ours = () => sys().puffs.length + sys().jets + sys().sparks;
const mark = () => { const m = fx.group.children.find((o) => o.name === 'craters'), F = m.geometry.attributes.form, k = m.material.uniforms.laid.value - 1, v = (k % 48) * (F.count / 48) * 4; return { st: F.array[v], r: F.array[v + 3], c: m.geometry.attributes.turn.array[v] }; };
const inset = () => { const l = fx.overheadLook(cam, 0.001, 0, true, 300, 50); l.ready(); const r = parts('inset'); l.done(); return r; };
const lit = () => lamps.reduce((t, l) => t + l.intensity, 0);

before(async () => {
  Math.random = () => { calls++; s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  THREE = await import(pathToFileURL(path.join(root, 'js/vendor/three.module.min.js')).href);
  const tex = new THREE.Texture();
  THREE.TextureLoader.prototype.load = (u, ok) => { setTimeout(() => ok && ok(tex), 0); return tex; };
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const list = [...html.matchAll(/src="(js\/[^"]+)"/g)].map((m) => m[1]);
  const end = list.indexOf('js/fp/effects.js');
  for (const f of list.slice(0, end)) if (f.startsWith('js/fp/')) try { require(path.join(root, f)); } catch (e) {  }
  D.FPAssets = { tex: { drock: { diff: tex, nor: tex }, smoke_wisps: tex, fire_flames: tex } };
  D.FPTerrain = Object.assign({ noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } }, D.FPTerrain || {});
  for (const k of Object.keys(D)) { const m = D[k]; if (m && k !== 'FPAssets' && 'tex' in m) try { Object.defineProperty(m, 'tex', { get: () => tex, set() {}, configurable: true }); } catch (e) { /* kept */ } }
  D.FPTrigger = trig; D.FPAftermath = null; require(path.join(root, 'js/fp/effects.js'));
  const scene = new THREE.Scene(); fx = D.FPEffects.create(THREE, scene); cam = new THREE.PerspectiveCamera();
  cam.position.set(400, 3, 420); cam.lookAt(400, 2, 400); cam.updateMatrixWorld();
    bed = 'sand'; fx.setView(cam, () => 0, () => bed);
  await new Promise((r) => setTimeout(r, 20));
  fx.update(0.01);
  cloud = fx.group.children.find((m) => m.material && m.material.uniforms && m.material.uniforms.wisps && m.geometry.attributes.iPos);
  S = D.FPTankSlug || null; lamps = scene.children.filter((o) => o.isPointLight);
    parts = (clean) => {
    const q = cloud.geometry, o = {};
    const A = {}; for (const k of Object.keys(q.attributes)) { const a = q.attributes[k]; if (a.isInstancedBufferAttribute) A[k] = a.array.slice(0, q.instanceCount * a.itemSize); }
    if (clean) for (let i = 0; i < q.instanceCount; i++) {
      const j = i * 4, k = A.iD[j];
      if (A.iE[j + 3] === 0 && ((A.iB[j + 2] >= 0 && k >= 0) || k === -1 || k === -2)) A.iE[j] = A.iE[j + 1] = A.iE[j + 2] = 0;
      if (k === -1 || k === 0) A.iD[j + 1] = A.iD[j + 2] = A.iD[j + 3] = 0;
      if (k >= 0 && A.iC[j + 3] === 0 && A.iE[j + 3] === 0 && A.iB[j + 2] >= 0) A.iC[j] = A.iC[j + 1] = A.iC[j + 2] = 0;
      if (k === -1) A.iC[j + 2] = 0;
    }
    for (const k of Object.keys(A)) o[k] = hash(A[k]);
    o.n = q.instanceCount;
    fx.group.traverse((m) => {
      if (m === cloud || !m.isMesh || !m.geometry) return;
      for (let p = m; p; p = p.parent) if (!p.visible) return;
      const g = m.geometry, n = Number.isFinite(g.instanceCount) ? g.instanceCount : 0;
      if (m.name === 'ejecta' && clean === 'inset') return;
      if (m.name === 'craters') { const V = g.attributes.position.count / 48, k = Math.min(48, m.material.uniforms.laid.value) * V, r2 = (a) => Array.from(a, (v) => Math.round(v * 20) / 20); o.craters = 0 && hash(r2(g.attributes.position.array.subarray(0, k * 3)), hash(r2(g.attributes.turn.array.subarray(0, k * 4)), hash(r2(g.attributes.form.array.subarray(0, k * 4))))); return; }
      if (m.isInstancedMesh) { o.bits = hash(m.instanceMatrix.array.subarray(0, m.count * 16)); return; }
      if (!n) return;
      let h = n;
      for (const k of Object.keys(g.attributes).sort()) { const a = g.attributes[k]; if (a.isInstancedBufferAttribute) h = hash(a.array.subarray(0, n * a.itemSize), h); }
      o[m.name || 'mesh' + Object.keys(o).length] = h;
    });
    o.lamps = hash(lamps.flatMap((l) => [l.position.x, l.position.y, l.position.z, l.intensity]));
    return o;
  };
    
  seed = (n) => { s = n; for (const k of Object.keys(D)) { const m = D[k]; if (m && typeof m.reseed === 'function') m.reseed(n); } };
});
after(() => { Math.random = random; });
beforeEach(() => {
  assert.ok(S && sys(), 'tank slug strikes are there');
  S.failed = false; S.error = ''; S.off = false; D.FPArmorBurst.off = false; bed = 'sand'; trig.next = null;
  fx.setOverhead(false); fx.setAir(false);
  reset();
});

describe('anti-tank rifle slugs seen from the tank', () => {
  it('is a module of its own, prepared ahead, with no shader or random call', () => {
    const tags = [...read('index.html').matchAll(/src="js\/fp\/(\w+)\.js"/g)].map((m) => m[1]), at = tags.indexOf('tankslug');
    assert.ok(at > tags.indexOf('armorburst') && at < tags.indexOf('effects'));
    assert.doesNotMatch(read('js/fp/tankslug.js'), /Math\.random|ShaderMaterial|new THREE|PointLight/);
    assert.match(read('js/fp/tankahead.js'), /FPTankSlug\.prepare/);
    for (const f of ['craters', 'aftermath', 'terrain', 'view', 'command', 'airslug']) assert.ok(!read(`js/fp/${f}.js`).includes('FPTankSlug'));
    const n = fx.group.children.length, meshes = S.prepare(fx.group);
    assert.equal(meshes.length, 3);
    assert.ok(meshes.every((m) => fx.group.children.includes(m)));
    dig(); hit();
    assert.equal(fx.group.children.length, n);
    const box = { URLSearchParams, location: { search: '?tankslug=0' } };
    vm.runInNewContext(read('js/fp/tankslug.js'), box);
    assert.equal(box.Dune2.FPTankSlug.on(), false);
  });

  it('throws a narrow spout along the shot, with no fire or lamp', () => {
    dig();
    const q = sys();
    assert.ok(q.puffs.length > 5 && q.jets > 3);
    assert.ok(q.puffs.every((p) => !p.heat && p.lane === 2 && (!p.earth || p.earth[2] === 0)));
    assert.ok(q.host.ejecta.list.filter((p) => p.tslug).every((p) => !p.hot));
    assert.ok(q.host.ejecta.list.filter((p) => !p.tslug).every((p) => p.a === 0));
    assert.ok(q.host.smoke.list.filter((p) => !p.tslug).every((p) => p.tslugOld));
    assert.equal(lit(), 0);
    run(6);
    const top = Math.max(...q.puffs.map((p) => p.y)), wide = Math.max(...q.puffs.map((p) => Math.abs(p.z - 400)));
    assert.ok(top > 2 && top > wide, 'upright');
    assert.ok(q.puffs.reduce((t, p) => t + p.x - 400, 0) > 0, 'leans along the shot');
    assert.ok(q.puffs.some((p) => p.spray && p.grav > 5), 'grit arcs down');
    run(50);
    assert.equal(ours(), 0);
  });

  it('varies its course and answers each ground', () => {
    const seen = new Set();
    let was = '';
    for (let i = 0; i < 8; i++) { fx.clear(); dig(); assert.notEqual(sys().last.course, was); was = sys().last.course; seen.add(was); }
    assert.equal(seen.size, 4);
    const of = (k) => { reset(); bed = k; dig(); return { clods: sys().host.ejecta.list.filter((p) => p.tslug && p.kind === 1).length, sparks: sys().sparks, c: sys().puffs[0].c0.join() }; };
    const sand = of('sand'), spice = of('spice'), soil = of('soil'), gravel = of('pebbles'), rock = of('bedrock');
    assert.equal(sand.clods + spice.clods + sand.sparks + spice.sparks, 0);
    assert.notEqual(sand.c, spice.c);
    assert.ok(soil.clods > 0 && soil.sparks === 0);
    assert.ok(gravel.clods > 0 && gravel.sparks > 0);
    assert.ok(rock.sparks > gravel.sparks);
  });

  it('leaves a small gouge and keeps the shell crater', () => {
    dig();
    const m = mark();
    assert.ok(m.r < 1.3 && m.st > 1.6 && m.c > 0.99);
    fx.impact(V(420, 0, 400), 'shell', false, 'ground');
    assert.ok(mark().r > 3.5 && mark().st < 1.3);
    reset(); S.off = true; dig();
    assert.ok(mark().r > 1.9);
    const pits = () => {
      const m = fx.group.children.find((o) => o.name === 'craters'), g = m.geometry.attributes, n = m.material.uniforms.laid.value * (g.form.count / 48);
      return ['position', 'turn', 'form'].map((k) => Array.from(g[k].array.subarray(0, n * g[k].itemSize))).concat([Array.from(m.material.uniforms.cuts.value.image.data)]);
    };
    const over = (off) => {
      S.off = off; reset();
      dig(); dig(401, 400); fx.impact(V(401, 0, 401), 'shell', false, 'ground'); dig(402, 401); run(5);
      const tank = pits(), l = fx.overheadLook(cam, 0.001, 0, true, 300, 50);
      l.ready();
      const above = pits();
      l.done();
      assert.deepEqual(pits(), tank);
      return { tank, above };
    };
    const { tank, above } = over(false);
    assert.notDeepEqual(tank[3], above[3]);
    const c = sys().host.craters, n = c && sys().marks[0];
    assert.ok(n.big[4] > 1.9);
    assert.deepEqual(above[0].slice(0, n.V * 3), Array.from(n.big[0]), 'the inset keeps the older crater');
    S.off = true;
    assert.deepEqual(pits(), above);
    S.off = false; run(1);
    assert.deepEqual(pits()[0], tank[0]);
  });

  it('sparks on armour without fire and stays small on the own hull', () => {
    const ab = D.FPArmorBurst.sys();
    let skips = S.stats.skips;
    for (let i = 0; i < 3; i++) hit();
    const g = sys().host.guns.list;
    assert.ok(g.some((p) => p.tslug && p.kind === 0));
    assert.ok(g.every((p) => (p.tslug ? p.kind !== 3 : p.gain === 0)));
    assert.equal(ab.flames.length, 0);
    assert.ok(S.stats.skips > skips);
    assert.ok(sys().puffs.length > 5 && sys().puffs.every((p) => !p.heat));
    reset(); hit();
    const n = sys().sparks, w = Math.max(...sys().puffs.map((p) => p.s1));
    reset(); hit(plate({ own: true }));
    assert.ok(sys().last.own && sys().sparks < n * 0.6 && Math.max(...sys().puffs.map((p) => p.s1)) < w * 0.6);
    reset(); fx.tracer(V(385, 1.4, 400), V(400, 1.5, 400), 'rocket', 'armor', null); run(4);
    assert.equal(sys().last.kind, 'armor');
    assert.ok(sys().hidPuffs.length && sys().sparks > 0);
  });

  it('coexists with armorburst and leaves shell bursts alone', () => {
    const ab = D.FPArmorBurst.sys();
    const shells = (off) => {
      S.off = off; reset();
      dig();
      for (let i = 0; i < 8; i++) fx.impact(V(400, 1.5, 400), 'rocket', false, 'armor', plate());
      const n0 = ab.flames.length;
      fx.impact(V(400, 1.5, 400), 'shell', false, 'armor', plate());
      const f0 = ab.flames.length - n0;
      const e = sys().host.ejecta, j0 = new Set(e.list), g0 = ab.flames.length;
      fx.impact(V(410, 0, 400), 'shell', false, 'ground');
      return { f0, jets: e.list.filter((p) => !j0.has(p)).map((p) => [p.seed, p.vx, p.vy]), flames: ab.flames.slice(n0, g0).map((p) => p.seed) };
    };
    const a = shells(true), b = shells(false);
    assert.ok(b.f0 > 0 && ab.flames.length === b.f0);
    assert.deepEqual(a, b);
    D.FPArmorBurst.off = true;
    run(1);
    assert.ok(sys().hidGuns.length && sys().hidGuns.every((p, i) => i % 2 || p.gain === 0));
    hit();
    assert.ok(sys().sparks > 0 && S.on());
  });

  it('comes from the drawn shooter and is not steered by rounds that never landed', () => {
    trig.next = { from: { x: 400, y: 1, z: 380 } };
    dig();
    assert.ok(Math.abs(sys().last.fz - 1) < 1e-6);
    trig.next = { from: { x: 400, y: 1, z: 380 }, state: 'drop' };
    dig();
    assert.ok(Math.abs(sys().last.fx - 1) < 1e-6);
    trig.next = { state: 'wait' };
    hit();
    const held = trig.last;
    Object.assign(held, { state: 'go', from: { x: 420, y: 1, z: 400 } });
    trig.host.strike(held.ends[0], 'rocket', 'armor', 0.05);
    run(4);
    assert.ok(Math.abs(sys().last.fx + 1) < 1e-6);
    trig.next = { state: 'wait' };
    hit(plate(), 0, 20);
    hit(plate(), -20, 0);
    assert.ok(Math.abs(sys().last.fx - 1) < 1e-6);
    fx.tracer(V(400, 1.4, 300), V(400, 0.2, 400), 'rocket', 'ground', null);
    dig(400, 400, 15, 0);
    assert.ok(Math.abs(sys().last.fx + 1) < 1e-6);
    fx.impact(V(400, 1.5, 400), 'rocket', false, 'armor', plate());
    assert.ok(Math.abs(sys().last.fz + 1) < 1e-6);
    const h = plate(), end = { x: 400, y: 1.5, z: 400, on: h };
    sys().note(end, V(385, 1.4, 400), 'rocket', 'armor');
    sys().from(h, 400, 400, h);
    assert.ok(Math.abs(sys().from(end, 400, 400, h).fz + 1) < 1e-6, 'used once');
    assert.ok(S.on());
  });

  it('bounds its particles', () => {
    bed = 'pebbles';
    for (let i = 0; i < 60; i++) { fx.impact(V(390 + i * 0.3, 0, 400), 'rocket', false, 'ground'); fx.impact(V(400, 1.5, 400), 'rocket', false, 'armor', plate()); }
    assert.ok(sys().puffs.length <= S.CAP.puffs && sys().jets <= S.CAP.jets && sys().sparks <= S.CAP.sparks);
    assert.ok(S.stats.refused > 0);
    run(60);
    assert.equal(ours(), 0);
  });

  it('keeps the dice, the inset, the command view and flight', () => {
    const go = (off) => {
      S.off = off; reset();
      const out = [];
      for (const k of ['sand', 'soil', 'bedrock']) { bed = k; dig(); hit(); out.push([parts(true), inset()]); }
      return { out, calls };
    };
    go(true); const a = go(true), b = go(false);
    assert.equal(a.calls, b.calls);
    assert.deepEqual(a.out.map((o) => o[1]), b.out.map((o) => o[1]));
    assert.notDeepEqual(a.out[0][0], b.out[0][0]);
    for (const k of ['setOverhead', 'setAir']) {
      fx[k](true);
      assert.equal(ours(), 0);
      go(true); const n = S.stats.ground + S.stats.armor, c = go(true), e = go(false);
      assert.equal(S.stats.ground + S.stats.armor, n);
      assert.equal(c.calls, e.calls);
      assert.deepEqual(c.out, e.out);
      fx[k](false);
    }
  });

  it('gives the older bursts back when switched off or on an error', () => {
    const mid = (off) => {
      S.off = off; reset();
      fx.impact(V(400, 1.5, 400), 'rocket', false, 'armor', plate());
      fx.impact(V(405, 0, 400), 'rocket', false, 'ground');
      run(3);
      if (!off) assert.ok(!sys().host.smoke.flames.some((f) => f.aburst));
      S.off = true;
      const o = parts(true);
      delete o.craters; delete o.rounds; delete o.ejecta;
      return o;
    };
    mid(true);
    const was = mid(true);
    assert.deepEqual(mid(false), was, 'the older bursts come back whole');
    S.off = false; reset();
    dig(); hit();
    S.off = true;
    assert.equal(ours(), 0);
    assert.ok(sys().host.smoke.list.every((p) => !p.tslugOld));
    assert.ok(sys().host.guns.list.some((p) => p.gain > 0));
    assert.ok(D.FPArmorBurst.sys().flames.length > 0);
    assert.ok(lit() > 0 && mark().r > 1.9);
    S.off = false; reset(); dig(); hit();
    sys().puffs[0].x = NaN;
    run(1);
    assert.ok(S.failed && ours() === 0 && lit() > 0);
    const n = S.stats.ground;
    dig();
    assert.equal(S.stats.ground, n);
  });
});
