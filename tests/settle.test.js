'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Dune2: D } = require('./setup.js');
require(path.join(__dirname, '..', 'js', 'fp', 'settle.js'));
const S = D.FPSettle;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const eye = { x: 0, y: 3, z: -40 };
const puff = (o) => Object.assign({ x: 0, y: 3, z: 0, g: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 8, drag: 2, rise: 0, blow: 0.45, wispy: true, seed: 0.37, drift: 1, lean: null, fin: 0.1, a: 0.6, grow: 3, s0: 1, s1: 4, o: null, heat: 0, burn: NaN, wide: 1, spin: 0.8, spray: 0, grav: 0, tall: 1, lobe: 0, hub: null, only: 0, lane: 0, earth: null, settle: null }, o);
// A cloud of dust: one puff over the source and a ring of them thrown outward and up.
const cloud = (x = 0, z = 0, o) => [puff(Object.assign({ x, z, y: 1.5 }, o))].concat(Array.from({ length: 8 }, (_, i) => {
  const a = i * 0.785, r = 1 + (i % 4);
  return puff(Object.assign({ x: x + Math.cos(a) * r, z: z + Math.sin(a) * r, y: 2 + (i % 4) * 1.5, seed: (i * 0.137 + 0.05) % 1 }, o));
}));
function run(sys, list, secs, wind = { x: 0, z: 0 }, each) {
  const dt = 1 / 60;
  for (let i = 0; i < Math.round(secs * 60); i++) {
    sys.update(dt, eye);
    for (const p of list) {
      p.age += dt;
      const up = Math.min(1, Math.max(0, (p.y - p.g) / 12)), blow = p.blow * (0.25 + 0.75 * Math.min(1, p.age / 1.2)) * (0.6 + up * 0.7);
      p.x += (p.vx + wind.x * blow) * dt; p.z += (p.vz + wind.z * blow) * dt; p.y += p.vy * dt;
      if (p.drift) { const e = p.drift * Math.min(1, p.age / 1.5), ph = p.seed * 40 + p.age * 0.7; p.x += Math.sin(ph) * e * dt; p.z += Math.cos(ph * 1.3) * e * dt; p.y += Math.sin(ph * 0.8 + 2) * e * 0.5 * dt; }
    }
    if (each) each();
  }
}
// The instance the pool would write for the plain puff, with the ageing laid over it.
function draw(sys, p, cam = eye) {
  const arr = { iPos: [p.x, p.y, p.z], iCol: [1, 1, 1, 0.5], iA: [5, 0, 0, 0.3], iB: [0, 0, 1, 1], iD: [1, 0, 1, 0] };
  sys.put(p.settle, 0, arr, cam);
  return arr;
}
const left = (C) => C.puffs.reduce((s, R) => s + R.a, 0) / C.puffs.length;

describe('ageing dust of a fight in the tank view', () => {
  it('loads after ejecta and before the effects, and is drawn for the tank view alone', () => {
    const html = read('index.html'), at = html.indexOf('js/fp/settle.js');
    assert.ok(at > html.indexOf('js/fp/ejecta.js') && at < html.indexOf('js/fp/effects.js'));
    assert.match(html, /js\/fp\/ejecta\.js"><\/script>\s*<script src="js\/fp\/settle\.js">/);
    const src = read('js/fp/effects.js');
    assert.match(src, /const settle = front && this\.settle/);
    assert.match(src, /const front = this\.near && !K\.on && !K\.air/);
    assert.match(src, /const settleOn = \(\) => !!settle && !D\.FPSettle\.off && !lane && closeUp\(\)/);
    assert.match(src, /if \(settle\) settle\.clear\(\);/);
    assert.doesNotMatch(read('js/fp/settle.js'), /Math\.random|ShaderMaterial|gl_FragColor/);
  });

  it('leaves fresh dust and burning fire exactly as they were', () => {
    const sys = S.create({ wind: { x: 3, z: 0 } });
    const list = cloud().concat([puff({ heat: 1.5, burn: 2, o: [0, 1, 0] })]);
    const C = sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    run(sys, list, 0.95);
    for (const p of list) {
      assert.equal(p.settle.on, false);
      const a = draw(sys, p);
      assert.deepEqual([a.iPos, a.iCol[3], a.iA, a.iD[2]], [[p.x, p.y, p.z], 0.5, [5, 0, 0, 0.3], 1]);
    }
    run(sys, list, 1);
    assert.ok(C.puffs[0].on);
    assert.equal(list[list.length - 1].settle.on, false, 'still burning');
  });

  it('passes over inset puffs, hidden puffs, thrown grit and brief flashes', () => {
    const sys = S.create({});
    const list = [puff({ lane: 1 }), puff({ only: 3 }), puff({ spray: 1 }), puff({ grav: 5 }), puff({ wispy: false }), puff({ life: 0.6 })];
    assert.equal(sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1), null);
    assert.ok(list.every((p) => !p.settle));
    assert.equal(sys.busy, false);
  });

  it('thins smoothly to nothing, fringe first', () => {
    for (const k in S.KINDS) {
      const f = S.KINDS[k].fall;
      assert.equal(S.fade(0, f), 1); assert.equal(S.fade(1, f), 0);
      let was = 1;
      for (let i = 1; i <= 100; i++) { const v = S.fade(i / 100, f); assert.ok(v <= was && was - v < 0.04); was = v; }
      assert.ok(S.fade(0.02, f) > 0.99 && S.fade(0.98, f) < 0.01, 'eases in and out');
    }
    const sys = S.create({}), list = cloud(0, 0, { life: 12 }), C = sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    const core = C.puffs[0], rim = C.puffs.reduce((a, b) => (b.edge > a.edge ? b : a));
    assert.ok(core.edge < rim.edge && core.span > rim.span);
    const was = C.puffs.map(() => 0.5);
    let worst = 0;
    run(sys, list, 11, undefined, () => C.puffs.forEach((R, i) => {
      const a = sys.key(R, eye) < 0 ? 0 : draw(sys, R.p).iCol[3];
      worst = Math.max(worst, Math.abs(a - was[i])); was[i] = a;
    }));
    assert.ok(worst < 0.03, `largest step in one frame ${worst}`);
    assert.ok(was.every((a) => a === 0));
    assert.equal(sys.busy, false);
  });

  it('holds together over its source, sinks, and goes with the wind', () => {
    const wind = { x: 4, z: 0 }, sys = S.create({ wind });
    const list = cloud(0, 0, { vy: 0.8, drift: 2 }), C = sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    const x0 = list.map((p) => p.x);
    run(sys, list, 2.4, wind);
    const mean = (f) => C.puffs.reduce((s, R, i) => s + f(R, i), 0) / C.puffs.length;
    assert.ok(mean((R) => R.dy) < -1, 'dust settles');
    assert.ok(mean((R, i) => R.p.x + R.dx - x0[i]) > 1, 'carried downwind');
    const spread = (off) => { const cz = mean((R) => R.p.z + (off ? R.dz : 0)); return mean((R) => Math.abs(R.p.z + (off ? R.dz : 0) - cz)); };
    assert.ok(spread(true) < spread(false), 'gathers');
    const hi = C.puffs.reduce((a, b) => (b.ry > a.ry ? b : a)), lo = C.puffs[0];
    assert.ok(hi.p.x + hi.dx - x0[C.puffs.indexOf(hi)] > lo.p.x + lo.dx - x0[0], 'faster higher up');
  });

  it('never moves the puffs themselves', () => {
    const sys = S.create({ wind: { x: 3, z: 1 } }), list = cloud();
    sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    for (const p of list) p.age = 2;
    const before = JSON.stringify(list.map((p) => Object.assign({}, p, { settle: null })));
    for (let i = 0; i < 30; i++) sys.update(1 / 60, eye);
    for (const p of list) draw(sys, p);
    assert.equal(JSON.stringify(list.map((p) => Object.assign({}, p, { settle: null }))), before);
    sys.clear();
    assert.ok(list.every((p) => !p.settle) && !sys.busy);
  });

  it('clears sooner in a thick fight than alone', () => {
    const after = (n) => {
      const sys = S.create({}), all = [];
      let C;
      for (let i = 0; i < n; i++) { const l = cloud(i * 14 - 40, 0); all.push(...l); const c = sys.take(l, 0, l.length, 'burst', i * 14 - 40, 0, 0, 1); C = C || c; }
      run(sys, all, 1.2);
      const crowd = sys.crowd;
      run(sys, all, 1.3);
      return { left: left(C), crowd };
    };
    const lone = after(1), thick = after(8);
    assert.ok(lone.crowd < 0.05 && thick.crowd > 0.8);
    assert.ok(lone.left > 0.4, `a lone burst still stands at 2.5 s (${lone.left})`);
    assert.ok(thick.left < lone.left * 0.85);
  });

  it('keeps the root of a burst over its crater and leans the top downwind', () => {
    const wind = { x: 3, z: 0 }, sys = S.create({ wind });
    const list = cloud(0, 0, { vx: 1.5, vz: 0.5, drift: 1.5 });
    list[0].y = 1.2; list[0].vx = list[0].vz = 0;
    const C = sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    run(sys, list, 1, wind);
    const r0 = list[0].x, h0 = list.map((p) => p.x);
    run(sys, list, 1.2, wind);
    const root = C.puffs[0], hi = C.puffs.reduce((a, b) => (b.ry > a.ry ? b : a));
    assert.ok(root.wx < hi.wx, 'slower at the root');
    const moved = root.p.x + root.dx - r0;
    assert.ok(moved >= 0 && moved < 1, 'root stays near where it began to age');
    assert.ok(hi.p.x + hi.dx - h0[C.puffs.indexOf(hi)] > moved * 2, 'the top leans downwind');
    const a = draw(sys, root.p);
    assert.ok(a.iD[2] > 1, 'spreads along the wind');
    assert.ok(a.iA[1] < 0, 'spins less');
    const area = (w, t) => w * (1 - (w - 1) * 0.6) * t;
    assert.ok(area(a.iD[2], a.iB[3]) <= area(1, 1) + 1e-9, 'covers no more');
  });

  it('follows the ground it drifts over', () => {
    const wind = { x: 3, z: 0 }, sys = S.create({ wind, ground: (x) => x * 0.2 });
    const list = cloud(0, 0, { wide: 1.5, y: 1, drift: 0 });
    sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    run(sys, list, 2.2, wind);
    assert.ok(draw(sys, list[0]).iB[0] > 0.05);
  });

  it('clears an older cloud sooner under a newer one', () => {
    const after = (x) => {
      const sys = S.create({}), a = cloud(), b = cloud(x, 0);
      const C = sys.take(a, 0, a.length, 'burst', 0, 0, 0, 1);
      sys.take(b, 0, b.length, 'burst', x, 0, 0, 1);
      run(sys, a.concat(b), 2.2);
      return left(C);
    };
    assert.ok(after(2) < after(60) * 0.9);
  });

  it('lets go of cleared puffs and of the crowd once the fight is over', () => {
    const sys = S.create({}), all = [];
    for (let i = 0; i < 8; i++) { const l = cloud(i * 3, 0, { life: 15 }); all.push(...l); sys.take(l, 0, l.length, 'burst', i * 3, 0, 0, 1); }
    run(sys, all, 1);
    assert.ok(sys.crowd > 0.5);
    run(sys, all, 10);
    assert.equal(sys.busy, false);
    assert.equal(sys.crowd, 0);
    sys.clear();
    assert.ok(all.every((p) => !p.settle));
  });

  it('shows no more dust from a whole cloud than the plain puffs would', () => {
    const sys = S.create({}), list = cloud(0, 0, { life: 3.5 }), C = sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    run(sys, list, 3.4, undefined, () => {
      let was = 0, now = 0;
      for (const R of C.puffs) {
        const t = R.p.age / R.p.life, z = (R.p.s0 + (R.p.s1 - R.p.s0) * (0.55 * (1 - Math.exp(-R.p.age * R.p.grow)) + 0.45 * Math.pow(t, 0.7))) * 1.15;
        const m = (1 - t * t * 0.6) * Math.min(1, (1 - t) * 2.5) * z * z;
        was += m;
        if (sys.key(R, eye) < 0) continue;
        const k = R.on ? R.size / z : 1;
        now += m * k * k * (draw(sys, R.p).iCol[3] / 0.5);
      }
      assert.ok(now <= was * 1.02 + 1e-6, `${now} > ${was}`);
    });
  });

  it('thins old dust further close to the eye', () => {
    const sys = S.create({}), list = cloud();
    sys.take(list, 0, list.length, 'burst', 0, 0, 0, 1);
    run(sys, list, 2);
    assert.ok(draw(sys, list[0], { x: 0, y: 2, z: -4 }).iCol[3] < draw(sys, list[0]).iCol[3]);
  });
});
