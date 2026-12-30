'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'footing', 'scatter', 'detour', 'yard']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const Y = D.FPYard;
let THREE;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
  D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
  D.FPRain = { wetU: {}, wetGLSL: '' };
});

/** Rock, with spice east of tile 24. */
function ground() {
  const T = D.config.terrain, w = 32, h = 32, tiles = [], spiceAmount = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    tiles.push(x < 24 ? T.ROCK : T.SPICE);
    spiceAmount.push(x < 24 ? 0 : 500);
  }
  return D.FPTerrain.build(THREE, D.Map.createFromDef({ width: w, height: h, tiles, spiceAmount }));
}

function place(views, id, type, tx, ty, tw, th, ways) {
  const b = { id, type, tileX: tx, tileY: ty, tileW: tw, tileH: th, buildProgress: 1 };
  const obj = new THREE.Group();
  obj.position.set((tx + tw / 2) * 10, 0.4, (ty + th / 2) * 10);
  obj.userData.ways = ways || [];
  views.set(id, { obj });
  return b;
}
const GATE = [[0, 0, 5.4, 1]];
const run = (game, t, views, sec) => { for (let i = 0; i < sec * 20; i++) Y.sync(THREE, game, t, views, 0.05, { x: 120, z: 140 }); };

describe('worked ground around buildings', () => {
  it('surrounds a building and gives way to open ground', () => {
    const t = ground(), views = new Map();
    const game = { buildings: [place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE)] };
    run(game, t, views, 0.1);
    assert.ok(Y.at(115, 126) > 0.9);
    assert.ok(Y.at(115, 140) > 0.5, 'reaches out before the gate');
    assert.equal(Y.at(20, 300), 0);
    assert.ok(Y.cleared(115, 126, 0.4));
    assert.ok(!Y.cleared(20, 300, 0.4));
    assert.equal(Y.under('bedrock', 115, 126), 'soil');
    assert.equal(Y.under('bedrock', 20, 300), 'bedrock');
    assert.ok(Y.U.uLaneK.value[0] >= 2);
    const S = Y.state, k = (52 * S.G.nx + 46) * 4;
    assert.ok(S.ids.array[k] >= 1, 'vertices name the lanes passing them');
    // Every cell is drawn exactly once.
    assert.equal(t.mesh.geometry.drawRange.count + S.mesh.geometry.drawRange.count, S.whole.count);
    assert.ok(S.split > 0);
  });

  it('leads lanes out of the gate and keeps them off other buildings', () => {
    const views = new Map();
    const a = Y.siteOf(place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE), views.get(1));
    const b = Y.siteOf(place(views, 2, 'windtrap', 10, 14, 2, 2), views.get(2));
    const open = Y.lanesOf(a, [a]);
    assert.ok(open.filter((L) => L.gate).length >= 2);
    for (const L of Y.lanesOf(a, [a, b])) for (let u = 5; u <= L.len; u += 1) {
      const [x, z] = Y.laneAt(L, u);
      for (const s of [a, b]) assert.ok(Math.abs(x - s.x) > s.hx || Math.abs(z - s.z) > s.hz);
    }
    assert.deepEqual(Y.lanesOf(a, [a]), open, 'the same layout every time');
  });

  it('joins neighboring buildings with a route and lays no lanes along a lone wall', () => {
    const views = new Map();
    const a = Y.siteOf(place(views, 1, 'windtrap', 6, 10, 2, 2), views.get(1));
    assert.equal(Y.lanesOf(a, [a]).length, 0);
    const b = Y.siteOf(place(views, 2, 'constructionYard', 6, 10, 2, 2), views.get(2));
    const c = Y.siteOf(place(views, 3, 'barracks', 11, 11, 2, 2), views.get(3));
    const L = Y.lanesOf(b, [b, c]);
    assert.equal(L.length, 1);
    const end = Y.laneAt(L[0], L[0].len);
    assert.ok(Math.hypot(end[0] - c.x, end[1] - c.z) < 20, 'ends by the neighbor');
  });

  it('keeps some small stones and tells walking soldiers which are gone', () => {
    const t = ground(), views = new Map();
    const game = { buildings: [place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE)] };
    run(game, t, views, 0.1);
    let kept = 0;
    for (let i = 0; i < 100; i++) if (!Y.cleared(97 - (i % 10) * 0.3, 105 + Math.floor(i / 10), 0.12)) kept++;
    assert.ok(kept > 50, 'small stones stay beside the wall');
    const F = D.FPDetour.read(t, 'ground', game), seen = F.near(115, 120, 40, []);
    const all = new Set();
    for (const l of F.cells.values()) for (const S of l) all.add(S);
    let gone = 0;
    for (const S of all) {
      if (!S.at) continue;
      const c = Y.cleared(S.at[0], S.at[1], S.at[2]);
      if (c) gone++;
      if (Math.abs(S.x - 115) < 30 && Math.abs(S.z - 120) < 30) assert.equal(seen.includes(S), !c);
    }
    assert.ok(gone > 0);
  });

  it('stays off spice', () => {
    const t = ground(), views = new Map();
    run({ buildings: [place(views, 1, 'constructionYard', 22, 10, 2, 2)] }, t, views, 0.1);
    assert.ok(Y.at(215, 110) > 0.8);
    assert.equal(Y.at(255, 110), 0);
  });

  it('grows with construction and fades away with its building', () => {
    const t = ground(), views = new Map(), game = { buildings: [] };
    run(game, t, views, 0.1);
    const b = place(views, 1, 'heavyFactory', 10, 10, 3, 2, GATE);
    b.buildProgress = 0.1;
    game.buildings.push(b);
    run(game, t, views, 0.5);
    assert.equal(Y.at(115, 126), 0);
    b.buildProgress = 1;
    D.FPFooting.sync(THREE, game, t, views);
    run(game, t, views, 2);
    assert.ok(Y.at(115, 126) > 0.9);
    const bank = t.group.getObjectByName('footing').geometry.attributes.yard;
    assert.ok(bank && bank.getX(6) > 0.8, 'carried onto the bank');
    game.buildings = [];
    D.FPFooting.sync(THREE, game, t, views);
    const left = D.FPFooting.take(t, 1);
    assert.ok(left.mesh.geometry.attributes.yard.getX(6) > 0.8);
    run(game, t, views, 1);
    const mid = Y.at(115, 126);
    assert.ok(mid > 0 && mid < 0.9, 'fades');
    run(game, t, views, 3);
    assert.ok(t.mesh.geometry.attributes.yard.array.every((v) => v === 0));
    assert.equal(Y.U.uLaneK.value[0], 0);
    assert.ok(t.mesh.geometry.attributes.lanes.array.every((v) => v === 0));
  });

  it('is shaded by a variant of the terrain material without another sampler', () => {
    const t = ground();
    const lib = THREE.ShaderLib.standard;
    const sh = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    const plain = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
    t.mesh.material.onBeforeCompile(plain);
    assert.ok(!plain.fragmentShader.includes('vYard'), 'open country keeps the plain shader');
    Y.material(t).onBeforeCompile(sh);
    assert.ok(sh.fragmentShader.includes('yardLanes(yp'));
    assert.ok(sh.vertexShader.includes('vYard = yard'));
    for (const [, b] of Y.ANCHORS) assert.ok(!/sampler/.test(b));
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'terrain.js'), 'utf8');
    for (const [a] of Y.ANCHORS) assert.ok(src.includes(a), a);
    const other = { uniforms: {}, vertexShader: '', fragmentShader: 'void main(){}' };
    assert.equal(Y.patch(other), false);
  });
});
