'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['cmdterrain', 'airland', 'airrim']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const D = globalThis.Dune2;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });

/** A square map walled in by a straight rim 10 m tall, laid out as cmdterrain lays out its fields. */
function walled(n = 48) {
  const T = D.config.terrain, S = n * 10, fw = (n + 20) * 8, N = fw * fw;
  const tiles = new Uint8Array(n * n).fill(T.SAND || 0);
  for (let i = 0; i < n; i++) tiles[i] = tiles[(n - 1) * n + i] = tiles[i * n] = tiles[i * n + n - 1] = T.CLIFF;
  const cliffDist = (x, z) => Math.max(-x, x - S, -z, z - S) + 10;
  const h = (x, z) => 10 * Math.max(0, Math.min(1, (cliffDist(x, z) + 3) / 8));
  const rel = new Uint16Array(N * 4), F = new Uint8Array(N * 4), G = new Uint8Array(N * 4);
  const enc = THREE.DataUtils.toHalfFloat, gap = enc(-2);
  for (let j = 0; j < fw; j++) for (let i = 0; i < fw; i++) {
    const x = (i + 0.5) * 1.25 - 100, z = (j + 0.5) * 1.25 - 100, k = (j * fw + i) * 4, y = h(x, z), dc = cliffDist(x, z);
    rel[k] = enc(y); rel[k + 1] = gap;
    F[k + 1] = Math.max(0, Math.min(1, (dc + 14) / 14)) * 240; F[k + 3] = 220;
    G[k] = y > 0.05 ? 255 : 0;
  }
  const props = [];
  for (let s = 20; s < S - 20; s += 12) props.push({ kind: 2, x: s, y: 4, z: 8, sx: 3, sy: 2, sz: 3, arr: new Float32Array(9), start: 0, n: 3 });
  const img = (data) => ({ value: { image: { data, width: fw, height: fw } } });
  const ground = { props, kit: { cliffDist }, heightAt: h, rideAt: h,
    U: { tRel: img(rel), tF: img(F), tG: img(G), uField: { value: new THREE.Vector4(fw, fw, 10, 10) }, uMap: { value: new THREE.Vector2(S, S) } } };
  return { ground, map: { width: n, height: n, tiles }, S, rel, F, G, fw };
}

describe('the rim of the map seen from the ornithopter', () => {
    it('is loaded before the flyover and hooked into the flight only', () => {
    const html = read('index.html'), fly = read('js/fp/flyover.js');
    const at = html.indexOf('js/fp/airrim.js');
    assert.ok(at > html.indexOf('js/fp/airland.js') && at < html.indexOf('js/fp/flyover.js'));
    for (const k of ['D.AirRim.wear(', 'D.AirRim.TAME_V', 'D.AirRim.STONE_V', 'tamed.seat(']) assert.ok(fly.includes(k), k);
    for (const f of ['command', 'cmdterrain', 'view']) assert.ok(!read(`js/fp/${f}.js`).includes('AirRim'), f);
    });

    it('lays out separate outcrops on every side and leaves the corners open', () => {
    const L = D.AirRim.layout(960, 960, D.CmdTerrain.util);
    for (let s = 0; s < 4; s++) assert.ok(L.crops.filter((c) => c.side === s).length >= 2);
    for (const c of L.crops) assert.ok(c.s0 > 40 && c.s1 < 920 && c.tall <= 1);
    assert.deepEqual(D.AirRim.layout(960, 960, D.CmdTerrain.util).crops, L.crops);
    assert.equal(D.AirRim.layout(960, 960, D.CmdTerrain.util, () => false).crops.length, 0);
    });

    it('wears passes through the wall, raises no rock and leaves the shared ground alone', () => {
    const { ground, map, S, rel, F, G, fw } = walled();
    const keep = [rel.slice(), F.slice(), G.slice()];
    const t = D.AirRim.wear(THREE, ground, map, D.CmdTerrain.util, null);
    assert.ok(t && t.stats.crops > 0);
    assert.deepEqual([rel, F, G], keep);
    const dec = THREE.DataUtils.fromHalfFloat, R1 = t.rel.image.data, G1 = t.g.image.data;
    let was = 0, now = 0;
    for (let k = 0; k < fw * fw * 4; k += 4) {
      if (G[k]) was++;
      if (G1[k] > 90) { now++; assert.ok(dec(R1[k]) <= dec(rel[k]) + 0.01); }
    }
    assert.ok(now > was * 0.1 && now < was * 0.8, `${now} of ${was}`);
    let open = 0, shut = 0;
    for (let s = 0; s < S; s += 10) {
      let top = 0;
      for (let o = -10; o < 60; o += 5) top = Math.max(top, G1[(Math.floor((100 - o) / 1.25) * fw + Math.floor((s + 100) / 1.25)) * 4]);
      if (top > 90) shut++; else open++;
    }
    assert.ok(open > 5 && shut > 5, `${open} open, ${shut} shut`);
    assert.equal(t.deltaAt(S / 2, S / 2), 0);
    assert.equal(t.deltaAt(S / 2, 60), 0);
    assert.ok(Math.abs(t.rideAt(S / 2, -20) - t.heightAt(S / 2, -20)) < 1e-6);
    assert.equal(t.outer(S / 2, -900, 900, 0.3), 0.3);
    });

    it('reseats the boulders in private copies', () => {
    const { ground, map } = walled();
    const t = D.AirRim.wear(THREE, ground, map, D.CmdTerrain.util, null);
    assert.equal(t.mode.value, 2);
    assert.ok(t.stats.buried > 0);
    const a = Float32Array.from({ length: ground.props.length * 9 }, (_, i) => 5 + i), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(a, 3));
    const recs = new Map(ground.props.map((P, i) => [P, { attr: g.attributes.position, v0: i * 3, n: 3 }]));
    t.seat({ recs, parts: [{ o: new THREE.Mesh(g) }] });
    assert.equal(t.mode.value, 3);
    let gone = 0;
    ground.props.forEach((P, i) => { if (a[i * 9] === a[i * 9 + 3]) { gone++; assert.equal(t.dropAt(P.x, P.z), 1); } });
    assert.equal(gone, t.stats.buried);
    assert.equal(g.index.count, (ground.props.length - gone) * 3);
    });

    it('leaves maps without a rim, or with cliffs inside, as they were', () => {
    const { ground, map } = walled(24), held = { held: true };
    map.tiles[12 * 24 + 12] = D.config.terrain.CLIFF;
    assert.equal(D.AirRim.wear(THREE, ground, map, D.CmdTerrain.util, held), held);
    map.tiles.fill(D.config.terrain.SAND || 0);
    assert.equal(D.AirRim.wear(THREE, ground, map, D.CmdTerrain.util, null), null);
    });

    it('keeps the old hold on runaway cliffs and clamps its offset', () => {
    assert.ok(D.AirRim.TAME_V.includes('mix(y, min(y, q.x), q.y)'));
    assert.ok(D.AirRim.TAME_V.includes('clamp(q.x'));
    });
});

describe('wearing the rim a little at a time', () => {
  it('gives the same fields as wearing it at once', () => {
    const { ground, map } = walled();
    const U = D.CmdTerrain.util, whole = D.AirRim.wear(THREE, ground, map, U, null);
    let n = 0;
    while (!D.AirRim.prepare(THREE, ground, map, U, null, -1)) n++;
    assert.ok(n > 20, `${n} slices`);
    const part = D.AirRim.wear(THREE, ground, map, U, null);
    assert.notEqual(part, whole);
    for (const k of ['rel', 'f', 'g', 'drop']) assert.deepEqual(part[k].image.data, whole[k].image.data, k);
    // Wanted early, it is finished on the spot.
    assert.equal(D.AirRim.prepare(THREE, ground, map, U, null, -1), false);
    assert.deepEqual(D.AirRim.wear(THREE, ground, map, U, null).rel.image.data, whole.rel.image.data);
  });
});
