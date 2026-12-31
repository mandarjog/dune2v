'use strict';
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
for (const f of ['airburst', 'airwallhit', 'airguns', 'breach']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const W = D.AirWallHit, B = D.FPAirBurst;
const eye = { x: 0, y: 20, z: 30 };
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js/vendor/three.module.min.js')).href); });

/** A box with a stone wall to the south, a steel wall to the east and a roof of `roof`. */
function building(roof, tone = [0.3, 0.22, 0.14]) {
  const quad = (a, b, c, d, n, kind) => [{ t: [...a, ...b, ...c], n, kind, area: 40 }, { t: [...a, ...c, ...d], n, kind, area: 40 }];
  const faces = [...quad([-5, 0, 5], [5, 0, 5], [5, 8, 5], [-5, 8, 5], [0, 0, 1], 0), ...quad([5, 0, 5], [5, 0, -5], [5, 8, -5], [5, 8, 5], [1, 0, 0], 1),
    ...quad([-5, 8, 5], [5, 8, 5], [5, 8, -5], [-5, 8, -5], [0, 1, 0], roof)];
  const children = [0, 1].map((kind) => {
    const pos = faces.filter((f) => f.kind === kind).flatMap((f) => f.t), col = [];
    for (let i = 0; i < pos.length; i += 3) col.push(...(kind ? [0.2, 0.2, 0.22] : tone));
    return { geometry: { attributes: { position: { array: new Float32Array(pos) }, color: { array: col, itemSize: 3 } } }, material: { userData: { kind } } };
  });
  return { obj: { position: { x: 0, y: 0, z: 0 }, children: [{ name: 'body', children }] }, worn: { shape: { faces, ext: 7 }, b: { hp: 100, tileW: 1, tileH: 1 } } };
}

function system(roof = 1, tone) {
  W.failed = false; W.error = ''; W.off = false; W.reseed(7);
  const v = building(roof, tone), smoke = { list: [], flames: [] }, guns = { list: [] }, bits = [];
  const debris = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 240);
  debris.setColorAt(0, new THREE.Color()); debris.count = 0;
  const sparks = [], glow = { spawn(q) { q.age = 0; sparks.push(q); } };
  const host = { smoke, glow, guns, debris, bits, bitMesh: { instanceMatrix: {} }, bitAt: (i, on) => { bits[i].shown = on; }, wind: { x: 1, z: -1 }, budget: () => 1,
    groundAt: () => 0, shown: () => true, buildings: () => new Map([[1, v]]),
    plain() { smoke.list.push({ lane: 0, age: 0, life: 3 }); glow.spawn({ lane: 0, life: 1 }); bits.push({ life: 3, shown: true }); } };
  const S = W.create(THREE, host);
  const run = (t) => {
    for (let i = 0; i < Math.round(t * 60); i++) {
      S.before();
      for (const q of guns.list) q.age += 1 / 60;
      guns.list = guns.list.filter((q) => q.age < q.life);
      smoke.flames.length = 0;
      S.update(1 / 60, eye);
    }
  };
  return { S, v, host, smoke, guns, debris, bits, sparks, run };
}
const south = [{ x: 0, y: 4, z: 5.6 }, { x: 0, y: 0, z: 1 }], east = [{ x: 5.6, y: 4, z: 0 }, { x: 1, y: 0, z: 0 }], top = [{ x: 0, y: 8.6, z: 0 }, { x: 0, y: 1, z: 0 }];
const mean = (L, f) => L.reduce((a, p) => a + f(p), 0) / L.length;
const count = (g, k) => g.list.filter((p) => p.kind === k).length;

describe('shell hits on buildings seen from the ornithopter', () => {
  it('loads before the effects, is prepared ahead and is used only in flight', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/airwallhit.js');
    assert.ok(at > html.indexOf('js/fp/airburst.js') && at < html.indexOf('js/fp/effects.js'));
    const src = read('js/fp/effects.js');
    assert.match(src, /airWall && !lane && K\.air && airWall\.hit/);
    assert.match(src, /if \(airWall && !on\) airWall\.restore\(\)/);
    assert.match(src, /airWall\.inset\(true\)/);
    assert.match(src, /airWall\.inset\(false\)/);
    assert.match(src, /if \(airWall\) airWall\.clear\(\)/);
    assert.match(read('js/fp/airahead.js'), /D\.AirWallHit\.prepare/);
    assert.ok(!read('js/fp/airwallhit.js').includes('Math.random'));
    assert.ok(!/new THREE\.(Mesh|InstancedMesh|ShaderMaterial)/.test(read('js/fp/airwallhit.js')));
    for (const f of ['js/fp/view.js', 'js/fp/command.js', 'js/fp/breach.js', 'js/fp/airburst.js', 'js/fp/airsparks.js', 'js/fp/airgunsmoke.js']) assert.ok(!read(f).includes('AirWallHit'));
  });

  it('throws diffuse dust and falling blocks outward from masonry', () => {
    const w = system();
    assert.ok(w.S.hit(...south, false, false, eye), W.error);
    assert.ok(count(w.guns, 0) < 8, 'few sparks');
    w.run(0.4);
    const E = w.smoke.flames.filter((p) => p.kind === B.EARTH);
    assert.ok(E.length > 10);
    assert.ok(E.every((p) => p.airBurst && p.aloft && p.z > 5), 'outside the wall');
    assert.ok(mean(E, (p) => p.z) > 6.5, 'thrown outward');
    assert.ok(mean(E, (p) => p.r) > mean(E, (p) => p.b) * 1.2 && mean(E, (p) => p.r) < 0.5, 'wall coloured, not chalk');
    assert.equal(count(w.guns, 2) + count(w.guns, 3), 0, 'the flash is over');
    assert.ok(w.S.chunks.length > 20 && w.debris.count > 15);
    const y0 = mean(w.S.chunks, (c) => c.y);
    w.run(1.5);
    assert.ok(mean(w.S.chunks, (c) => c.y) < y0 - 1.5, 'blocks fall');
    w.run(4);
    assert.equal(w.S.busy, false);
    assert.equal(w.debris.count, 0);
  });

  it('throws fine sparks, a brief flash and soot from steel', () => {
    const w = system();
    assert.ok(w.S.hit(...east, false, true, eye));
    const sp = w.guns.list.filter((p) => p.kind === 0);
    assert.ok(sp.length > 20 && sp.every((p) => p.plate && p.vx > 0));
    assert.ok(new Set(sp.map((p) => p.l0.toFixed(3))).size > 5, 'sparks differ');
    assert.equal(count(w.guns, 2), 1);
    assert.ok(w.S.soot.length > 5 && w.S.soot.every((p) => p.c0[0] < 0.18));
    assert.equal(w.S.list.length, 0, 'no masonry dust');
    assert.ok(w.S.chunks.length < 10);
    w.run(0.4);
    assert.equal(count(w.guns, 2) + count(w.guns, 3), 0);
  });

  it('follows the roof material', () => {
    const a = system(1), b = system(0);
    a.S.hit(...top, false, true, eye);
    assert.ok(a.S.soot.length > 5 && a.S.list.length === 0);
    b.S.hit(...top, false, false, eye);
    assert.ok(b.S.list.length > 10 && b.S.soot.length === 0);
    b.run(1.2);
    assert.ok(b.smoke.flames.every((p) => p.y >= 8));
    assert.ok(b.S.chunks.some((c) => c.rest && Math.abs(c.y - 8) < 0.5), 'blocks rest on the roof');
    const rested = b.S.chunks.filter((c) => c.rest);
    b.v.worn.b.hp = 0;
    b.run(1.35);
    assert.ok(rested.every((c) => c.floor === 0 && c.y < 6) && b.S.chunks.every((c) => c.floor === 0), 'blocks fall with the building');
  });

  it('takes the colour of the wall', () => {
    const a = W.dustOf([0.4, 0.2, 0.1], [0.75, 0.52, 0.32], 0), b = W.dustOf([0.25, 0.25, 0.25], [0.75, 0.52, 0.32], 0), c = W.dustOf([0.9, 0.9, 0.9], [0.75, 0.52, 0.32], 0);
    assert.ok(a[0] / a[2] > (b[0] / b[2]) * 1.4);
    assert.ok(Math.max(...c) < 0.5);
  });

  it('keeps the plain hit for the inset and hands it back when off', () => {
    const w = system();
    w.S.hit(...south, false, true, eye);
    w.run(0.2);
    assert.equal(w.smoke.list[0].lane, 1);
    assert.equal(w.sparks[0].lane, 1);
    assert.ok(w.bits[0].airWall);
    w.S.inset(true);
    assert.ok(!w.debris.visible && w.bits[0].shown);
    w.S.inset(false);
    assert.ok(w.debris.visible && !w.bits[0].shown);
    W.off = true;
    assert.equal(w.smoke.list[0].lane, 0);
    assert.equal(w.sparks[0].lane, 0);
    assert.ok(!w.bits[0].airWall && w.bits[0].shown);
    assert.ok(!w.S.busy && w.debris.count === 0 && !w.guns.list.length && !w.smoke.flames.length);
    assert.equal(w.S.hit(...south, false, true, eye), false);
    W.off = false;
    assert.ok(w.S.hit(...south, false, true, eye));
    w.S.restore();
    assert.ok(!w.S.busy && w.smoke.list[1].lane === 0);
  });

  it('keeps the plain sparks in place for the inset', () => {
    const w = system(), group = new THREE.Group(), geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('iCol', new THREE.InstancedBufferAttribute(new Float32Array(40), 4));
    geo.setAttribute('iStretch', new THREE.InstancedBufferAttribute(new Float32Array(10), 1));
    const m = new THREE.Mesh(geo);
    w.guns.mesh = new THREE.Object3D();
    group.add(m, w.guns.mesh);
    w.host.glow.update = (dt) => {
      w.sparks.forEach((q, i) => { q.age += dt; geo.attributes.iCol.array[i * 4 + 3] = q.a * (1 - q.age / q.life); });
      geo.instanceCount = w.sparks.length;
    };
    w.host.plain = () => { w.host.smoke.list.push({ lane: 0, age: 0, life: 3 }); w.host.glow.spawn({ lane: 0, life: 1, a: 1 }); };
    w.S.hit(...south, false, true, eye);
    w.host.glow.update(0.25);
    const a = geo.attributes.iCol.array;
    assert.equal(w.sparks[0].lane, 0);
    assert.equal(w.sparks[0].a, 1);
    assert.equal(a[3], 0);
    w.S.inset(true);
    assert.equal(a[3], 0.75);
    w.S.inset(false);
    assert.equal(a[3], 0);
    W.off = true;
    assert.equal(a[3], 0.75);
    assert.equal(w.S.keptSparks.length, 0);
    W.off = false;
  });

  it('falls back to the plain hit after an error', () => {
    const w = system();
    w.S.hit(...south, false, true, eye);
    w.run(0.1);
    w.S.list[0].vx = NaN;
    w.run(0.1);
    assert.ok(W.failed && W.error);
    assert.ok(!w.S.busy && w.smoke.list[0].lane === 0 && !w.bits[0].airWall);
    assert.equal(w.S.hit(...east, false, false, eye), false);
    const v = system();
    v.host.groundAt = () => { throw new Error('forced'); };
    assert.equal(v.S.hit(...east, false, false, eye), false);
    assert.ok(W.failed && v.smoke.list.length === 0);
    W.failed = false; W.error = '';
  });

  it('leaves Math.random alone and rehearses ahead', () => {
    const w = system(), r = Math.random, grp = new THREE.Group();
    let n = 0;
    Math.random = () => { n++; return r(); };
    try {
      W.prepare(grp, THREE);
      w.S.hit(...south, true, true, eye); w.S.hit(...east, true, false, eye); w.S.hit(...top, false, false, eye);
      w.run(2);
    } finally { Math.random = r; }
    assert.equal(n, 0);
    assert.ok(W.stats.prepared > 0 && !W.failed);
  });
});
