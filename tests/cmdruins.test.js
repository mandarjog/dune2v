'use strict';
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'ruins.js'));
require(path.join(__dirname, '..', 'js', 'fp', 'cmdruins.js'));

const D = globalThis.Dune2;
let THREE, tpl;
before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  tpl = { one: model([[14, 7, 14, 0, 0]]), two: model([[7, 7, 12, -5, 0], [7, 5, 12, 5, 0]]) };
});
afterEach(() => D.CmdRuins.clear());

function mesh(boxes, uvScale) {
  const geos = boxes.map(([w, h, d, x, z, y]) => new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y == null ? 0.8 + h / 2 : y, z));
  const n = geos.reduce((a, g) => a + g.attributes.position.count, 0);
  const A = { position: [new Float32Array(n * 3), 3], normal: [new Float32Array(n * 3), 3], uv: [new Float32Array(n * 2), 2], color: [new Float32Array(n * 3).fill(0.3), 3], bPart: [new Float32Array(n * 4), 4], bBox: [new Float32Array(n * 4), 4], bPlan: [new Float32Array(n * 4), 4] };
  let o = 0;
  geos.forEach((g, i) => {
    g.computeBoundingBox();
    const c = g.attributes.position.count, bb = g.boundingBox;
    A.position[0].set(g.attributes.position.array, o * 3);
    A.normal[0].set(g.attributes.normal.array, o * 3);
    for (let k = o; k < o + c; k++) { A.bPart[0].set([bb.min.y, bb.max.y, 0.1 + i * 0.2, 0], k * 4); A.bBox[0].set([0, 0, boxes[i][0] / 2, boxes[i][2] / 2], k * 4); }
    o += c;
  });
  const geo = new THREE.BufferGeometry();
  for (const k in A) geo.setAttribute(k, new THREE.BufferAttribute(...A[k]));
  const mat = new THREE.MeshStandardMaterial();
  mat.userData = { bldg: true, kind: 0, uvScale };
  return new THREE.Mesh(geo, mat);
}
function model(boxes) {
  const root = new THREE.Group(), body = new THREE.Group();
  body.name = 'body';
  body.add(mesh([[19.4, 2.8, 19.4, 0, 0, -0.6]], 5.5), mesh(boxes, 4.5));
  root.add(body);
  root.userData = { height: 8 };
  return root;
}
function world() {
  const scene = new THREE.Scene(), parent = new THREE.Group(), log = { blasts: 0, smoke: 0 };
  const fx = { caveIn() { log.blasts++; }, burn() { log.smoke++; } };
  return { scene, log, ctx: { game: { fx: [], buildings: [], units: [], tick: 0 }, parent, ground: () => 0.3, fx } };
}
function destroy(W, id, tx, kind = 'one', killed = true) {
  const obj = tpl[kind].clone(true);
  obj.position.set(tx * 10 + 10, 0, 10);
  W.scene.add(obj);
  const ev = { kill: 'building', x: tx + 1, y: 1 };
  if (killed) W.ctx.game.fx.push(ev);
  const ok = D.CmdRuins.fall(THREE, W.ctx, { obj, info: obj.userData, id });
  if (ok) assert.ok(D.CmdRuins.blast(ev));
  return ok;
}
const run = (s) => { for (let t = 0; t < s; t += 0.05) D.CmdRuins.update(0.05); };
const list = () => D.CmdRuins.stats().list;

describe('command view ruins', () => {
  it('breaks a building apart and leaves low rubble without touching the shared model', () => {
    for (const kind of ['one', 'two']) {
      const W = world(), shared = tpl[kind].children[0].children[1].geometry, was = shared.attributes.position.array.slice();
      assert.ok(destroy(W, 1, 0, kind));
      run(0.8);
      const r = list()[0];
      assert.ok(r.obj && r.parts.length > 2, 'falling in pieces');
      run(4);
      assert.equal(r.obj, null);
      assert.equal(r.grp.position.y, 0);
      assert.ok(W.log.smoke > 0);
      const p = r.grp.children[0].geometry.attributes.position;
      assert.ok(p.count > 300);
      let high = 0;
      for (let i = 0; i < p.count; i++) high = Math.max(high, p.getY(i) - 0.3);
      assert.ok(high < 3, 'rubble stays low: ' + high);
      assert.deepEqual(shared.attributes.position.array, was);
      D.CmdRuins.clear();
      assert.equal(W.scene.children.length + W.ctx.parent.children.length, 0);
    }
  });

  it('ignores buildings removed without being destroyed, or destroyed out of sight', () => {
    assert.equal(destroy(world(), 1, 0, 'one', false), false);
    const W = world();
    W.ctx.seen = () => false;
    assert.equal(destroy(W, 1, 0), false);
    assert.equal(D.CmdRuins.blast(W.ctx.game.fx[0]), false);
  });

  it('spreads the cost when many fall at once, and stays bounded', () => {
    const W = world();
    for (let i = 0; i < 6; i++) assert.ok(destroy(W, i + 1, i * 3));
    assert.equal(list().filter((r) => r.full).length, 3);
    run(0.05);
    assert.equal(list().filter((r) => r.grp).length, 1);
    run(1);
    assert.equal(list().filter((r) => r.grp).length, 6);
    for (let i = 6; i < 20; i++) destroy(W, i + 1, i * 3);
    assert.ok(list().length <= 12);
    run(5);
    assert.equal(list().length, D.CmdRuins.KEEP);
    run(130);
    assert.equal(list().length, 0);
  });

  it('clears the site when a new building goes up there, but not for a neighbour', () => {
    const W = world(), B = W.ctx.game.buildings;
    B.push({ id: 50, type: 'concrete', tileX: 0, tileY: 0, tileW: 1, tileH: 1 });
    destroy(W, 1, 0);
    run(4);
    B.push({ id: 51, type: 'windtrap', tileX: 2, tileY: 0, tileW: 2, tileH: 2 });
    run(1);
    assert.equal(list().length, 1);
    B.push({ id: 52, type: 'windtrap', tileX: 1, tileY: 1, tileW: 2, tileH: 2 });
    run(1);
    assert.equal(list().length, 0);
  });

  it('keeps settled rubble while another view has the screen', () => {
    const W = world();
    destroy(W, 1, 0); destroy(W, 2, 5);
    run(0.5);
    D.CmdRuins.park();
    assert.equal(W.scene.children.length, 0);
    assert.ok(list().every((r) => r.grp && r.grp.visible && r.grp.position.y === 0));
    W.ctx.game.buildings.push({ id: 60, type: 'windtrap', tileX: 5, tileY: 0, tileW: 2, tileH: 2 });
    D.CmdRuins.tend(W.ctx.game);
    assert.equal(list().length, 1);
    W.ctx.game.tick = 200;
    const age = list()[0].age;
    D.CmdRuins.resume(W.ctx);
    assert.ok(list()[0].age > age + 9);
    D.CmdRuins.park();
    D.CmdRuins.resume(world().ctx);
    assert.equal(list().length, 0);
  });
});
