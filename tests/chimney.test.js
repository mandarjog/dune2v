'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
require(path.join(root, 'js/fp/stacks.js'));
const D = globalThis.Dune2, A = D.FPStacks;
const OLD = { VERT: A.VERT, FRAG: A.FRAG };
if (fs.existsSync(path.join(root, 'js/fp/chimney.js'))) require(path.join(root, 'js/fp/chimney.js'));
const C = D.FPChimney;

function world(wind = { x: 2.6, z: 0 }, sun = { x: 0.68 }, shown = () => true) {
  A.reseed(7);
  let redraws = 0;
  const out = [], S = A.create({ wind, budget: () => 1, out, sun, shown, redraw: () => redraws++ });
  const game = { buildings: [], units: [], power: { player: { ratio: 1 } } }, views = new Map();
  const eye = { x: 0, y: 3, z: -80 };
  let id = 1;
  const add = (type, x = 0, z = 0) => {
    const def = D.config.buildings[type];
    const b = { id: id++, type, owner: 'player', tileW: def.tileW, tileH: def.tileH, hp: 100, hpMax: 100, buildProgress: 1, buildQueue: [] };
    game.buildings.push(b);
    views.set(b.id, { obj: { visible: true, position: { x, y: 0, z } } });
    return b;
  };
  const run = (secs, fps = 30) => {
    for (let i = 0; i < Math.round(secs * fps); i++) { S.sync(game, views, 1 / fps, eye); out.length = 0; S.update(1 / fps, eye); }
  };
  return { S, out, game, views, eye, add, run, redraws: () => redraws };
}
function venting(wind, sun, shown) {
  const w = world(wind, sun, shown), r = w.add('refinery');
  w.game.units.push({ harvest: { state: 'unload', refineryId: r.id } });
  w.run(1);
  w.stack = [...w.S.stacks.values()][0];
  return w;
}
const arrays = () => ({ iPos: [], iA: [], iB: [], iC: [], iD: [], iE: [], iCol: [] });
const code = (c) => { const a = arrays(); A.put(c, 0, a); return a.iD[0]; };
const print = (out) => out.map((c) => { const a = arrays(); A.put(c, 0, a); return Object.values(a).flat().join(','); }).sort().join(';');
const mean = (l, f) => l.reduce((s, c) => s + f(c), 0) / Math.max(1, l.length);
const bend = (w) => { const l = w.out.filter((c) => c.age > 0.5 && c.age < 0.8); return mean(l, (c) => Math.hypot(c.x - w.stack.x, c.z - w.stack.z)) / mean(l, (c) => c.y - w.stack.y); };
const mass = (l) => mean(l, (c) => c.a * c.L * c.W);
const tail = (w) => mass(w.out.filter((c) => c.age > 0.6 && c.age < 0.85)) / mass(w.out.filter((c) => c.age > 0.1 && c.age < 0.3));

describe('believable chimney vapour and smoke', () => {
  beforeEach(() => { if (C) { C.failed = false; C.error = ''; C.off = false; } });

  it('draws tank-view chimneys through a branch of its own and keeps the shared one whole', () => {
    assert.ok(C, 'js/fp/chimney.js is missing');
    const html = read('index.html'), at = html.indexOf('js/fp/chimney.js');
    assert.ok(at > html.indexOf('js/fp/stacks.js') && at < html.indexOf('js/fp/effects.js'));
    assert.ok(A.VERT.endsWith(OLD.VERT) && A.FRAG.endsWith(OLD.FRAG));
    assert.ok(A.VERT.startsWith(C.VERT) && A.FRAG.startsWith(C.FRAG));
    assert.ok(C.CODE < -8.1 && C.CODE > -8.5);
    const w = venting();
    assert.ok(w.out.length > 12);
    for (const c of w.out) {
      assert.equal(code(c), C.CODE);
      assert.ok(c.fuel && c.stack && !c.aloft);
      const a = arrays(); A.put(c, 0, a);
      for (const k in a) assert.ok(a[k].every(Number.isFinite), k);
    }
    for (const other of [{ exhaust: true }, { aloft: true }, { aloft: true, airExhaust: true }]) assert.equal(code(Object.assign({}, w.out[0], { chimney: false }, other)), -8);
    assert.ok(!read('js/fp/chimney.js').includes('Math.random'));
  });

  it('stays joined to the mouth and bends over with the wind', () => {
    const w = venting(), S = w.stack;
    const joined = () => w.out.some((c) => Math.hypot(c.x - S.x, c.y - S.y, c.z - S.z) < 0.5 && c.W * 0.6 < 0.9 && c.a > 1);
    for (let i = 0; i < 20; i++) { w.run(1 / 30); assert.ok(joined(), 'no jet at the mouth'); }
    const now = bend(w);
    C.off = true;
    const was = bend(w);
    assert.ok(now > was * 1.5, now + ' vs ' + was);
    C.off = false;
    const gale = venting({ x: 6, z: 0 }), calm = venting({ x: 1.5, z: 0 });
    assert.ok(bend(gale) > bend(calm) * 2);
    assert.ok(mean(w.out.filter((c) => c.age > 0.2), (c) => c.L / c.W) > 1.5);
  });

  it('frays and thins out, with a lit and a shaded side', () => {
    const w = venting(), now = tail(w);
    assert.ok(mean(w.out.filter((c) => c.age > 0.7), (c) => c.tear) > 0.8);
    assert.ok(w.out.some((c) => Math.abs(c.ox) > 0.5), 'no peeling strands');
    C.off = true;
    const was = tail(w);
    assert.ok(now < was * 0.85, now + ' vs ' + was);
    assert.match(C.FRAG, /side \* vSun\.x/);
    assert.match(C.FRAG, /vE\.x/);
  });

  it('holds vapour down under cloud and keeps coal smoke lighter than wreck smoke', () => {
    const lit = (x) => venting(undefined, { x }).out[0].r;
    const now = lit(0.28);
    assert.ok(now < lit(0.68) * 0.7);
    C.off = true;
    assert.ok(now < lit(0.28) * 0.9);
    assert.ok(C.KINDS.coal.c0[1] > 0.15);
  });

  it('moves without jumps', () => {
    const w = venting();
    let prev = new Map(w.out.map((c) => [c, { x: c.x, y: c.y, z: c.z, a: c.a }]));
    for (let i = 0; i < 90; i++) {
      w.run(1 / 30);
      const next = new Map();
      for (const c of w.out) {
        const p = prev.get(c);
        if (p) { assert.ok(Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z) < 0.4); assert.ok(Math.abs(c.a - p.a) < 0.25, JSON.stringify([c.age, c.a, p.a, c.L, c.W])); } else assert.ok(c.a < 0.1);
        next.set(c, { x: c.x, y: c.y, z: c.z, a: c.a });
      }
      for (const [c, p] of prev) if (!next.has(c)) assert.ok(p.a < 0.1);
      prev = next;
    }
  });

  it('shows the old plumes at once when switched off or outside the tank view', () => {
    const w = venting();
    C.off = true;
    assert.ok(w.redraws() > 0);
    assert.ok(w.out.length && w.out.every((c) => code(c) === -8));
    const off = print(w.out);
    C.off = false;
    assert.ok(w.out.every((c) => code(c) === C.CODE));
    assert.equal(print(venting(undefined, undefined, () => false).out), off);
    const others = [{ fuel: true, trail: true, own: 0.5 }, { fuel: true, stack: true, exhaust: true }, { fuel: true, stack: true, aloft: true }, { fuel: true, dust: true, own: -1 }, { column: true }];
    w.out.push(...others);
    C.off = true; C.off = false; C.off = true;
    for (const o of others) assert.ok(w.out.includes(o), 'another card was dropped');
    assert.equal(print(w.out.filter((c) => !others.includes(c))), off);
    w.S.clear(); w.out.length = 0; w.out.push(...others);
    C.off = false; C.off = true;
    assert.deepEqual(w.out, others);
    assert.match(read('js/fp/effects.js'), /D\.FPStacks\.create\(\{[^\n]*shown: \(\) => closeUp\(\)/);
  });

  it('restores the old plumes when a frame fails', () => {
    const w = world();
    w.add('refinery'); w.add('heavyFactory', 40, 0);
    w.run(1);
    C.off = true;
    const old = print(w.out);
    C.off = false;
    const draw = C.draw;
    let k = 0;
    C.draw = (...a) => { const n = draw(...a); if (++k === 2) throw new Error('forced'); return n; };
    try { w.out.length = 0; w.S.update(0, w.eye); } finally { C.draw = draw; }
    assert.ok(C.failed);
    assert.equal(C.error, 'forced');
    assert.equal(print(w.out), old);
    w.run(0.2);
    assert.ok(w.out.every((c) => code(c) === -8));
  });

  it('links ahead and falls back when preparation fails', () => {
    assert.match(read('js/fp/tankahead.js'), /D\.FPChimney\.prepare\(S\.fx && S\.fx\.group\)\) queue\(o, \{ bare: true \}\); \} catch \(e\) \{[^\n]*D\.FPChimney\.drop\(e\)/);
    const mesh = { material: { uniforms: { wisps: {} }, fragmentShader: A.FRAG }, geometry: { attributes: { iE: {} } } };
    assert.deepEqual(C.prepare({ children: [mesh] }), [mesh]);
    const bare = { material: { uniforms: { wisps: {} }, fragmentShader: OLD.FRAG }, geometry: { attributes: { iE: {} } } };
    assert.throws(() => C.prepare({ children: [bare] }));
    C.watch(bare);
    assert.ok(C.failed);
    assert.ok(venting().out.every((c) => code(c) === -8));
    C.failed = false;
    assert.equal(C.attach(null), false);
    assert.ok(C.failed);
  });

  it('takes its branch out again if the shader does not link', () => {
    const mesh = { onBeforeRender() {}, material: { vertexShader: A.VERT, fragmentShader: A.FRAG } };
    C.watch(mesh);
    const gl = { LINK_STATUS: 1, getProgramParameter: () => false, isContextLost: () => false };
    mesh.onBeforeRender({ properties: { get: () => ({ currentProgram: { program: {} } }) }, getContext: () => gl });
    assert.ok(C.failed && mesh.material.needsUpdate);
    assert.equal(mesh.material.fragmentShader, OLD.FRAG);
    assert.equal(mesh.material.vertexShader, OLD.VERT);
    assert.equal(A.FRAG, OLD.FRAG);
  });
});
