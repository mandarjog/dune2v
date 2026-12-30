'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'dress', 'ruins']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, scene;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
});

let nextId = 1;
function view(game, type, health, progress = 1) {
  const { tileW, tileH, hp } = D.DATA.buildings[type];
  const b = { id: nextId++, type, owner: 'player', tileW, tileH, hp: hp * health, hpMax: hp, buildProgress: progress };
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true };
  for (let i = 0; i < 8; i++) D.FPScars.sync(game, b, v, 0.05);
  return { b, v };
}

/** Draws as three.js r170 does: a standard material's uniforms go up only when the program or the material changes. */
function renderer() {
  const sh = { uniforms: {} };
  D.FPScars.uniforms(sh);
  const programs = new Map();
  let bound = null;
  const of = (m) => {
    let p = programs.get(m);
    if (!p) {
      p = { program: {}, gpu: {} };
      p.getUniforms = () => p;
      p.setValue = (gl, name, v) => { assert.equal(bound, p.program, 'uniform sent to an unbound program'); p.gpu[name] = Array.isArray(v) ? v[0].toArray() : v.toArray(); };
      programs.set(m, p);
    }
    return p;
  };
  const R = {
    getContext: () => ({}),
    state: { useProgram(q) { if (bound === q) return false; bound = q; return true; }, reset() { bound = null; } },
    properties: { get: (m) => ({ currentProgram: of(m) }) },
  };
  return (meshes) => {
    R.state.useProgram({});
    let last = null;
    const seen = new Map();
    for (const o of meshes) {
      const m = o.material, p = of(m);
      o.onBeforeRender(R, scene, null, o.geometry, m, null);
      m.onBeforeRender(R, scene, null, o.geometry, o, null);
      const fresh = R.state.useProgram(p.program) || last !== m;
      last = m;
      if (fresh) for (const k of ['wState', 'wNum', 'wMark', 'wScar']) p.setValue(null, k, sh.uniforms[k].value);
      seen.set(o, p.gpu.wState.slice(0, 3));
    }
    return seen;
  };
}

function wornMeshes(root) {
  const out = [];
  root.traverse((o) => { if (o.isMesh && o.material.userData.worn) out.push(o); });
  return out;
}
const byMaterial = (list) => list.slice().sort((a, b) => a.material.id - b.material.id);

describe('steady building damage', () => {
  it('holds on every part of every building whatever order they are drawn in', () => {
    const game = {};
    const all = [view(game, 'constructionYard', 0.2), view(game, 'radar', 0.4), view(game, 'refinery', 1), view(game, 'gunTurret', 0.3),
      view(game, 'windtrap', 0.25), view(game, 'concrete', 1), view(game, 'heavyFactory', 0.15, 0.5)];
    const yard = all[0];
    for (let i = 0; i < 200 && yard.v.dress === undefined; i++) {
      D.FPDress.sync(THREE, yard.b, yard.v, 20, game);
      if (yard.v.dress === undefined) { const t = performance.now(); while (performance.now() - t < 13); }
    }
    assert.ok(yard.v.dress && yard.v.dress.jib, 'the crane of the ground view is drawn too');
    const meshes = all.flatMap((q) => wornMeshes(q.v.obj));
    const draw = renderer();
    const first = draw(byMaterial(meshes));
    for (const order of [meshes.slice().reverse(), meshes.filter((_, i) => i % 2).concat(meshes.filter((_, i) => !(i % 2)))]) {
      const now = draw(byMaterial(order));
      for (const o of meshes) assert.deepEqual(now.get(o), first.get(o), `damage on ${o.parent.name || 'a part'} changed with draw order`);
    }
    for (const { b, v } of all) {
      const hurt = v.worn ? 1 - b.hp / b.hpMax : 0;
      for (const o of wornMeshes(v.obj)) {
        const [x, y, z] = first.get(o);
        assert.ok(Math.abs(x - hurt) < 1e-9, `${b.type} ${o.parent.name} wears ${x}, not its own ${hurt}`);
        if (o.parent.name !== 'body') assert.deepEqual([y, z], [0, 0], 'machinery wears no scars or numbers of the body');
      }
    }
  });

  it('does not carry damage over from another pass, such as the tactical inset', () => {
    const game = {}, burnt = view(game, 'refinery', 0.2), whole = view(game, 'windtrap', 1), site = view(game, 'heavyFactory', 0.15, 0.5);
    const draw = renderer(), first = wornMeshes(site.v.obj)[0];
    for (let f = 0; f < 6; f++) {
      if (f % 3 === 0) draw(wornMeshes(burnt.v.obj));
      const seen = draw([first].concat(wornMeshes(whole.v.obj)));
      assert.deepEqual(seen.get(first), [0, 0, 0], `frame ${f}`);
    }
  });

  it('keeps every scar while more fire comes in, and sheds them only on repair', () => {
    const game = {}, { b, v } = view(game, 'constructionYard', 1), R = v.worn;
    const random = Math.random;
    let seed = 3;
    Math.random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    try {
      const kept = new Set();
      for (let i = 0; i < 60; i++) {
        b.hp -= i % 4 ? 4 : 15;
        D.FPScars.sync(game, b, v, 1 / 60);
        D.FPScars.hit(v, D.FPScars.strike(v, { x: 60, y: 2, z: (i % 5) * 8 - 16 }), i % 4 ? 'rocket' : 'shell');
        for (let f = 0; f < 8; f++) {
          D.FPScars.sync(game, b, v, 1 / 60);
          for (const s of kept) assert.ok(R.scars.includes(s), `a scar vanished after hit ${i}`);
        }
        for (const s of R.scars) kept.add(s);
        const want = Math.min(13, Math.ceil((1 - b.hp / b.hpMax) * 15));
        assert.ok(R.scars.length <= want + 3, 'no more scars than the damage allows');
      }
      assert.ok(kept.size > 4);
    } finally { Math.random = random; }
    b.hp = b.hpMax;
    D.FPScars.sync(game, b, v, 1 / 60);
    assert.equal(R.scars.length, 0);
  });
});
