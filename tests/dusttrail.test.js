'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'dusttrail.js'));
const A = globalThis.Dune2.FPDustTrail;

const TINTS = { sand: [1, 1, 1], spice: [0.98, 0.56, 0.42], pebbles: [0.84, 0.8, 0.76], bedrock: [0.82, 0.88, 1.0] };
const tint = (k) => { const t = TINTS[k] || TINTS.sand, c = [0.75, 0.52, 0.32].map((v, i) => v * t[i]); return { dust: c, dust2: c }; };

function rig(kind = () => 'sand', wind = { x: 0, z: 0 }) {
  A.reseed(5);
  const out = [], eye = { x: 200, y: 4.5, z: 165 }, tanks = [];
  const S = A.create({ wind, budget: () => 1, out, tint, groundAt: () => 0, kindAt: kind });
  const add = (x = 180, z = 200, speed = 7, me = false) => { const t = { v: { info: { len: 7.4, half: 2.7, tread: 1.2, radius: 2.45 }, obj: { visible: true } }, x, z, speed, me }; tanks.push(t); return t; };
  const run = (sec) => {
    for (let i = 0; i < Math.round(sec * 30); i++) {
      for (const t of tanks) { t.x += t.speed / 30; if (t.me) { eye.x = t.x; eye.z = t.z; } if (!t.gone) S.feed(t.v, t.x, 0, t.z, 1, 0, t.speed, t.speed / 7, t.me); }
      out.length = 0; S.update(1 / 30, eye);
    }
  };
  const mass = () => out.reduce((s, c) => s + c.a * c.L * c.W, 0);
  return { S, out, add, run, mass, eye };
}

describe('dust trails seen from the tank', () => {
  it('loads before the effects that draw it and only in the tank view', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const html = read('index.html'), at = html.indexOf('js/fp/dusttrail.js');
    assert.ok(at > html.indexOf('js/fp/fuelfire.js') && at < html.indexOf('js/fp/effects.js'));
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'fp', 'dust_trail.jpg')));
    assert.ok(read('js/fp/view.js').includes('!cmd && !st.flight && fx.dustTrail'));
    assert.ok(A.VERT.includes('iD.x < -6.5') && A.FRAG.includes('vD.x < -6.5'));
  });

  it('lays one unbroken trail that widens, thins and settles', () => {
    const R = rig(); const t = R.add(); R.run(5);
    const N = R.S.trails.get(t.v).nodes;
    assert.ok(N.length > 8);
    for (let i = 1; i < N.length; i++) {
      const a = N[i - 1].c, b = N[i].c;
      assert.ok(Math.abs(a.x - b.x) < a.L + b.L, 'billows overlap');
    }
    assert.ok(N[2].w > N[N.length - 1].w * 1.5);
    assert.ok(N[0].a < N[Math.floor(N.length * 0.7)].a);
    t.speed = 0; R.run(A.T.life * 1.3);
    assert.equal(R.out.length, 0);
  });

  it('drifts with the wind', () => {
    const R = rig(undefined, { x: 0, z: 5 }); const t = R.add(); R.run(4);
    assert.ok(R.S.trails.get(t.v).nodes[0].z > 204);
  });

  it('keeps the ground tints and raises none on concrete', () => {
    const of = (k) => { const R = rig(() => k); R.add(); R.run(4); return R; };
    const sand = of('sand'), spice = of('spice'), gravel = of('pebbles'), rock = of('bedrock');
    const red = (R) => R.out[0].r / R.out[0].g;
    const want = tint('spice').dust;
    assert.ok(Math.abs(red(spice) - want[0] / want[1]) < 1e-6);
    assert.ok(gravel.mass() < sand.mass() && rock.mass() < gravel.mass());
    assert.equal(of('paved').out.length, 0);
  });

  it('raises nothing for hidden or standing tanks', () => {
    const R = rig(); const a = R.add(); R.add(180, 215, 0);
    a.v.obj.visible = false; R.run(3);
    assert.equal(R.out.length, 0);
  });

  it('fades near the eye and keeps the player\'s own dust away from it', () => {
    const R = rig(); R.add(180, 200, 7, true); R.run(5);
    for (const c of R.out) assert.ok(Math.hypot(c.x - R.eye.x, c.z - R.eye.z) > 11);
    const Q = rig(); Q.add(); Q.run(4);
    const far = Q.mass();
    Q.eye.x = 195; Q.eye.z = 200; Q.eye.y = 2; Q.run(1 / 30);
    for (const c of Q.out) assert.ok(Math.hypot(c.x - Q.eye.x, c.y - Q.eye.y, c.z - Q.eye.z) > 2);
    assert.ok(Q.mass() < far);
  });

  it('budgets trails in a crowd', () => {
    const R = rig();
    for (let i = 0; i < 80; i++) R.add(140 + (i % 10) * 10, 180 + Math.floor(i / 10) * 10);
    R.run(5);
    assert.equal(R.S.live, A.TRAILS);
    assert.ok(R.out.length <= A.MOST);
    assert.ok(R.S.share < 0.7);
  });

  it('writes finite values and clears', () => {
    const R = rig(); R.add(); R.add(170, 200); R.S.kick(190, 0, 200, -3, 0, 1, 'sand', true); R.run(0.5);
    const B = { iPos: new Float32Array(R.out.length * 3) };
    for (const k of ['iA', 'iB', 'iC', 'iD', 'iE', 'iCol']) B[k] = new Float32Array(R.out.length * 4);
    R.out.forEach((c, i) => { assert.ok(c.key >= 0); A.put(c, i, B); });
    for (const k in B) assert.ok(B[k].every(Number.isFinite));
    R.S.clear();
    assert.equal(R.S.busy, false);
  });
});
