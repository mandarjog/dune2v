'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'dress', 'works', 'turrets', 'ruins', 'site', 'buildsite']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
let THREE, scene, game, id = 200;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
  scene = new THREE.Scene();
  game = { fx: [], buildings: [], units: [], projectiles: [], power: {} };
  D.FPBuildSite.wait = 1e9;
});
afterEach(() => { D.FPSite.clear(); D.FPRuins.clear(); scene.clear(); game.buildings = []; game.fx = []; D.FPBuildSite.wait = 1e9; D.FPBuildSite.off = false; });

const look = (o) => { const out = []; o.traverse((q) => { if (q.isMesh) out.push([q.geometry, q.material, q.visible]); }); return out; };
function make(type, p, tx = 0) {
  const { tileW, tileH } = D.DATA.buildings[type];
  const b = { id: id++, type, owner: 'player', tileX: tx, tileY: 0, tileW, tileH, hp: 50, hpMax: 100, buildProgress: p };
  game.buildings.push(b);
  const obj = D.FPModels.building(type, 'player', tileW, tileH);
  obj.position.set((tx + tileW / 2) * 10, 0, (tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  return { b, v, was: look(obj) };
}
function step({ b, v }, p) {
  if (p != null) b.buildProgress = p;
  D.FPBuildSite.begin(game, { time: 10 }, null);
  v.obj.scale.y = D.FPSite.sync(THREE, b, v, 1, 30, null) ? 1 : Math.max(0.08, b.buildProgress);
  D.FPScars.sync(game, b, v, 0.05);
  D.FPDress.sync(THREE, b, v, 30, game);
}
const G = (S) => S.v.site && S.v.site.ground;
function areaOf(A) {
  let a = 0;
  for (const c of A.cutters) {
    const P = c.g.attributes.position.array;
    for (let i = 0; i < c.g.drawRange.count * 3; i += 9) {
      const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
      a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
  }
  return a;
}
const types = () => Object.keys(D.DATA.buildings).filter((t) => D.DATA.buildings[t].buildTime);

describe('buildings going up seen from the tank', () => {
  it('builds every constructible type from its finished model and hands over without a change', () => {
    assert.ok(types().length >= 12);
    for (const type of types()) {
      const S = make(type, 0.02);
      step(S);
      const A = G(S);
      assert.ok(A, type + ' has a site');
      assert.equal(S.v.obj.scale.y, 1);
      const W = A.S.works;
      assert.ok(W.n > 30, type);
      for (const arr of W.A) assert.ok(arr.every(Number.isFinite), type + ' geometry is finite');
      for (const P of W.list) assert.ok(P.T[2] + P.T[3] < 1, type + ' works remain at the end');
      // Scaffolding and stores keep near the footprint.
      let out = 0;
      for (let i = 0; i < W.n; i++) out = Math.max(out, Math.abs(W.A[0][i * 3]) - A.S.hx, Math.abs(W.A[0][i * 3 + 2]) - A.S.hz);
      assert.ok(out < 1.6, `${type} reaches ${out.toFixed(2)} m past its slab`);
      assert.ok(A.cutters.every((c) => c.o.geometry === c.g) && (!A.skin || A.skin.o.geometry === A.skin.g), type + ' draws what is built');
      const early = areaOf(A);
      step(S, 0.5);
      assert.ok(A.moving.live > 0, type + ' has works under way');
      const mid = areaOf(A);
      step(S, 0.935);
      const full = A.cutters.reduce((n, c) => n + c.m.g.attributes.position.count, 0);
      assert.equal(A.cutters.reduce((n, c) => n + c.g.drawRange.count, 0), full, type + ' is whole before completion');
      assert.ok(early < mid && mid < areaOf(A), `${type} grows: ${early} ${mid} ${areaOf(A)}`);
      step(S, 0.995);
      assert.equal(A.moving.live, 0, type + ' works are cleared');
      const seen = () => { const L = []; S.v.obj.traverseVisible((o) => { if (o.isMesh) L.push(o.geometry.uuid + o.material.uuid); }); return L.sort(); };
      const before = seen();
      S.b.hp = 100; step(S, 1);
      assert.ok(!S.v.site);
      assert.ok(!S.v.obj.getObjectByName('ground-site'));
      if (type !== 'concrete') assert.ok(S.v.dress, type + ' is dressed');
      assert.deepEqual(seen(), before, type + ' looks the same once finished');
      assert.equal(D.FPBuildSite.count(), 0);
      scene.clear();
    }
  });

  it('advances without large jumps', () => {
    for (const type of ['refinery', 'heavyFactory', 'barracks', 'gunTurret']) {
      const S = make(type, 0);
      step(S);
      const A = G(S);
      let prev = areaOf(A), worst = 0;
      for (let i = 1; i < 187; i++) { step(S, i / 200); const a = areaOf(A); worst = Math.max(worst, Math.abs(a - prev)); prev = a; }
      assert.ok(worst / prev < 0.08, `${type} jumps ${(worst / prev).toFixed(3)}`);
    }
  });

  it('opens at once and takes up its fittings when they are laid out', () => {
    D.FPBuildSite.wait = 0;
    const S = make('radar', 0.02); S.b.id = 301; S.b.owner = 'enemy';
    step(S);
    const A = G(S);
    assert.ok(A);
    for (let i = 0; i < 2000 && A.pending; i++) step(S, 0.05);
    assert.ok(!A.pending && A.S.V);
    assert.ok(S.v.obj.getObjectByName('ground-site'));
  });

  it('leaves the tactical map the site it always drew', () => {
    const S = make('windtrap', 0.4), other = new THREE.Scene();
    step(S);
    const cut = S.v.obj.getObjectByName('body').children[1].geometry;
    other.add(S.v.obj);
    assert.deepEqual(look(S.v.obj), S.was);
    D.FPSite.aloft(S.v);
    assert.ok(!S.v.obj.getObjectByName('ground-site'));
    assert.ok(S.v.site.aloft.mesh.visible && S.v.site.aloft.n > 100);
    assert.ok(S.v.site.cutters.every((c) => c.o.geometry === c.g));
    scene.add(S.v.obj);
    assert.equal(S.v.obj.getObjectByName('body').children[1].geometry, cut);
    assert.ok(!S.v.site.aloft.mesh.visible);
    D.FPSite.clear();
    assert.deepEqual(look(S.v.obj), S.was);
    assert.equal(D.FPBuildSite.count(), 0);
  });

  it('lends concrete paving to the tactical map too', () => {
    const S = make('concrete', 0.5), other = new THREE.Scene();
    step(S);
    other.add(S.v.obj); D.FPSite.aloft(S.v);
    assert.ok(!S.v.obj.getObjectByName('ground-site'));
    assert.ok(S.v.site.cutters.length && S.v.site.cutters.every((c) => c.o.geometry === c.g && c.g.drawRange.count > 0));
    scene.add(S.v.obj);
    assert.ok(S.v.obj.getObjectByName('ground-site'));
  });

  it('stencils the number on before the end, without damage and only at home', () => {
    const S = make('radar', 0.5), other = new THREE.Scene();
    step(S);
    const marked = () => G(S).cutters.filter((c) => c.o.worn);
    assert.equal(marked().length, 0);
    for (let i = 0; i < 200; i++) step(S, 0.9);
    const L = marked();
    assert.ok(L.length && L.every((c) => c.o.worn.s.x === 0 && c.o.worn.s.y === 0 && c.o.worn.s.z > 0));
    other.add(S.v.obj);
    assert.equal(marked().length, 0);
    scene.add(S.v.obj);
    assert.equal(marked().length, L.length);
    S.b.hp = 100; step(S, 1);
    assert.ok(L.every((c) => c.own || c.o.worn === S.v.worn.W));
  });

  it('keeps out of the command view', () => {
    const S = make('refinery', 0.4);
    D.FPSite.overhead(THREE, S.b, S.v, 1, 1, null);
    assert.ok(S.v.site && !S.v.site.ground);
  });

  it('brings a half-built site down as it stands and frees it', () => {
    const S = make('lightFactory', 0.5);
    step(S);
    const A = G(S);
    let freed = 0;
    for (const c of A.cutters) c.g.addEventListener('dispose', () => freed++);
    game.buildings = [];
    game.fx.push({ kill: 'building', x: S.b.tileX + S.b.tileW / 2, y: S.b.tileY + S.b.tileH / 2 });
    assert.ok(D.FPRuins.fall(THREE, game, S.v, { heightAt: () => 0.3 }, null, { x: 10, z: 40 }));
    const r = D.FPRuins.stats().list[0];
    assert.ok(S.v.obj.getObjectByName('ground-site'));
    assert.ok(A.cutters.every((c) => c.o.geometry === c.g));
    assert.ok(r.top < 6);
    assert.equal(D.FPBuildSite.count(), 0);
    D.FPRuins.clear();
    assert.equal(freed, A.cutters.length);
  });
});
