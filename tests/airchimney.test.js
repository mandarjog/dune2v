'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('./setup.js');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
require(path.join(root, 'js/fp/stacks.js'));
const D = globalThis.Dune2, OLD = { VERT: D.FPStacks.VERT, FRAG: D.FPStacks.FRAG };
require(path.join(root, 'js/fp/airbase.js'));
require(path.join(root, 'js/fp/chimney.js'));
const BOTH = { VERT: D.FPStacks.VERT, FRAG: D.FPStacks.FRAG };
if (fs.existsSync(path.join(root, 'js/fp/airchimney.js'))) require(path.join(root, 'js/fp/airchimney.js'));
const A = D.AirBase, C = D.AirChimney;
function rig(more = {}) {
  A.reseed(7);
  const game = { units: [], buildings: [], power: { p: { ratio: 1 } }, spiceCap: { p: 1000 }, credits: { p: 100 } };
  const buildings = new Map(), units = new Map();
  const host = Object.assign({ game, buildings, units, wind: { x: 3, z: 0 }, budget: () => 1, sun: { x: 0.68 }, sunDir: { x: 0.8, y: 0.3, z: 0.5 },
    dust: [0.75, 0.52, 0.32], groundAt: () => 0 }, more);
  const S = A.create(host);
  const out = [], eye = { x: 200, y: 40, z: 130 };
  let id = 1;
  const build = (type, tx = 20, ty = 20, queue = 0) => {
    const b = { id: id++, type, owner: 'p', tileX: tx, tileY: ty, tileW: 3, tileH: 2, buildProgress: 1, hp: 100, hpMax: 100, buildQueue: new Array(queue).fill({}) };
    game.buildings.push(b);
    buildings.set(b.id, { obj: { visible: true, position: { x: tx * 10 + 15, y: 0, z: ty * 10 + 10 } } });
    return b;
  };
  const harv = (state = 'harvest', x = 20, y = 20, seen = true) => {
    const u = { id: id++, owner: 'p', x, y, hp: 100, facing: 0, harvest: { state, refineryId: 0 } };
    game.units.push(u);
    units.set(u.id, { u, hull: 0, obj: { visible: seen, position: { x: x * 10, y: 0, z: y * 10 }, scale: { x: 1.1 } } });
    return u;
  };
  const run = (sec) => { for (let i = 0; i < Math.round(sec * 30); i++) { out.length = 0; S.update(1 / 30, eye, out); } };
  const mass = (kind) => out.filter((c) => !kind || (kind === 'dust' ? c.dust : c.stack)).reduce((s, c) => s + c.a * c.L * c.W, 0);
  return { game, S, out, eye, build, harv, run, mass, buildings, units };
}


const arrays = () => ({ iPos: [], iA: [], iB: [], iC: [], iD: [], iE: [], iCol: [] });
const code = (c) => { const a = arrays(); D.FPStacks.put(c, 0, a); return a.iD[0]; };
const print = (out) => JSON.stringify(out.map((c) => { if (!c.stack) return [c.x, c.y, c.z, c.a]; const a = arrays(); D.FPStacks.put(c, 0, a); return a; }));
const mean = (l, f) => l.reduce((s, c) => s + f(c), 0) / Math.max(1, l.length);
function venting(more) {
  const R = rig(more), b = R.build('refinery'), u = R.harv('unload', 21, 23);
  u.harvest.refineryId = b.id;
  R.run(1);
  R.b = b; R.u = u; R.stack = [...R.S.stacks.values()][0];
  return R;
}
function flight(R, group) {
  let host = null;
  const into = [];
  const fx = { group, airBase(h) {
    if (h === undefined) return !!host;
    host = h;
    if (h) { h.wind = { x: 3, z: 0 }; h.budget = () => 1; h.redraw = (l) => { into.splice(0, into.length, ...into.filter((c) => !(c.stack && c.aloft && !c.airExhaust)), ...l); }; }
    return true;
  } };
  return { fx, into, enter: () => A.enter({}, { game: R.game, buildings: R.buildings, units: R.units, fx }),
    step: () => { into.length = 0; host.update(1 / 30, R.eye, into); } };
}
function withDust(f) {
  const had = D.AirDust, sky = D.Weather; D.AirDust = { tex: {}, load() {} }; D.Weather = null;
  try { f(); } finally { A.leave(); D.AirDust = had; D.Weather = sky; }
}

describe('wind-bent chimney plumes seen from the ornithopter', () => {
  beforeEach(() => {
    assert.ok(C, 'js/fp/airchimney.js is missing');
    C.detach(); C.failed = false; C.error = ''; C.off = false;
    D.FPChimney.failed = false; D.FPChimney.off = false;
  });

  it('reuses the chimney branch, adds no shader and is prepared ahead of takeoff', () => {
    const html = read('index.html');
    assert.match(html, /js\/fp\/stacks\.js"><\/script>\s*<script src="js\/fp\/airbase\.js"><\/script>\s*<script src="js\/fp\/airgather\.js">/);
    assert.match(html, /js\/fp\/chimney\.js"><\/script>\s*<script src="js\/fp\/airchimney\.js">/);
    assert.ok(html.indexOf('js/fp/airchimney.js') < html.indexOf('js/fp/effects.js'));
    assert.deepEqual({ VERT: D.FPStacks.VERT, FRAG: D.FPStacks.FRAG }, BOTH);
    assert.ok(D.FPStacks.VERT.endsWith(OLD.VERT) && D.FPStacks.FRAG.endsWith(OLD.FRAG));
    assert.doesNotMatch(read('js/fp/airchimney.js'), /Math\.random|new THREE|gl_FragColor/);
    assert.match(read('js/fp/airahead.js'), /D\.AirChimney\.prepare\(/);
    assert.match(read('js/fp/effects.js'), /host\.sun = smoke\.U\.sunCol\.value; \}\s*else \{ let n = 0;/, 'landing still clears the cards');
    for (const f of ['js/fp/exhaust.js', 'js/fp/airexhaust.js', 'js/fp/chimney.js', 'js/fp/command.js']) assert.ok(!read(f).includes('AirChimney'), f);
    const mesh = { material: { uniforms: { wisps: {} }, fragmentShader: D.FPStacks.FRAG }, geometry: { attributes: { iE: {} } } };
    assert.deepEqual(C.prepare({ children: [mesh] }), [mesh]);
    assert.ok(C.stats.prepared > 0);
    const R = venting();
    for (const c of R.out.filter((q) => q.stack)) { assert.ok(c.aloft && c.airChimney); assert.equal(code(c), D.FPChimney.CODE); }
    assert.equal(code(Object.assign({}, R.out[0], { chimney: false, airExhaust: true })), -8);
  });

  it('stays joined to the mouth, bends with the wind and thins along its tail', () => {
    const R = venting(), S = R.stack, N = S.nodes, root = S.acRoot.c;
    assert.ok(R.out.includes(root));
    assert.ok(Math.hypot(root.x - S.x, root.y - S.y, root.z - S.z) < root.L * 0.5 && root.a > 0.8);
    for (let i = 0; i < N.length; i++) {
      const o = N[i].ac;
      assert.ok(R.out.includes(o.c) || N[i].age < 0.1 || N[i].age / N[i].life > 0.8, 'every parcel is drawn');
      if (i && N[i].age / N[i].life < 0.6) assert.ok(Math.hypot(o.c.x - N[i - 1].ac.c.x, o.c.y - N[i - 1].ac.c.y, o.c.z - N[i - 1].ac.c.z) < o.c.L + N[i - 1].ac.c.L, 'no gap');
    }
    const end = N[0].ac;
    assert.ok(end.x - S.x > 20 && end.x - S.x > 2 * (end.y - S.y));
    const body = N.map((q) => q.ac.c), mass = (l) => mean(l, (c) => c.a * c.L * c.W);
    const head = body.filter((c) => c.age > 0.1 && c.age < 0.3), tail = body.filter((c) => c.age > 0.7);
    assert.ok(mass(tail) < mass(head) * 0.8);
    assert.ok(mean(tail, (c) => c.tear) > mean(head, (c) => c.tear));
    assert.ok(mean(body, (c) => c.L / c.W) < 1.5, 'not combed');
    assert.ok(Math.max(...body.map((c) => c.turn)) - Math.min(...body.map((c) => c.turn)) > 3, 'textures turn unevenly');
    for (const c of body.filter((q) => q.age > 0.15)) assert.ok(c.floor < c.y - Math.abs(c.ay) * c.L - Math.abs(c.sy) * c.W, 'no hard cut');
  });

  it('keeps its body from above and end on, and scales with zoom', () => {
    const R = venting(), S = R.stack;
    const look = (x, y, z) => {
      Object.assign(R.eye, { x: S.x + x, y: S.y + y, z: S.z + z });
      R.out.length = 0; R.S.update(0, R.eye, R.out);
      const mid = S.nodes.filter((q) => q.age / q.life > 0.3 && q.age / q.life < 0.6);
      return mean(mid, (q) => q.ac.c.W);
    };
    const side = look(10, 5, 60), above = look(10, 60, 5);
    assert.ok(above > side * 1.1);
    const root = S.acRoot.c;
    assert.ok(root.floor < root.y - Math.abs(root.ay) * root.L - Math.abs(root.sy) * root.W, 'the jet covers the mouth from above');
    assert.ok(look(-50, 8, 0) > side * 1.15);
    const far = look(10, 100, 200);
    let z = 3;
    const Z = venting({ zoom: () => z });
    Object.assign(Z.eye, { x: Z.stack.x + 10, y: Z.stack.y + 100, z: Z.stack.z + 200 });
    Z.out.length = 0; Z.S.update(0, Z.eye, Z.out);
    assert.ok(mean(Z.stack.nodes.filter((q) => q.age / q.life > 0.3 && q.age / q.life < 0.6), (q) => q.ac.c.W) < far);
  });

  it('does not jump while the craft circles', () => {
    const R = venting(), S = R.stack;
    let last = null, worst = 0;
    for (let i = 0; i < 360; i++) {
      const a = (i / 360) * Math.PI * 2;
      Object.assign(R.eye, { x: S.x + 10 + Math.cos(a) * 40, y: S.y + 25, z: S.z + Math.sin(a) * 40 });
      R.out.length = 0; R.S.update(1 / 60, R.eye, R.out);
      const now = R.mass('stack');
      if (last) worst = Math.max(worst, Math.abs(now / last - 1));
      last = now;
    }
    assert.ok(worst < 0.08, 'step ' + worst);
    for (const h of [10, 50]) {
      let was = new Map();
      for (let i = 0; i < 720; i++) {
        const a = (i / 720) * Math.PI * 2;
        Object.assign(R.eye, { x: S.x + 10 + Math.cos(a) * 40, y: S.y + h, z: S.z + Math.sin(a) * 40 });
        R.out.length = 0; R.S.update(1 / 60, R.eye, R.out);
        const now = new Map();
        for (const c of R.out) {
          if (!c.stack) continue;
          const l = was.get(c);
          if (l) assert.ok(c.sx * l[0] + c.sy * l[1] + c.sz * l[2] > 0.9, 'a card flipped');
          now.set(c, [c.sx, c.sy, c.sz]);
        }
        was = now;
      }
    }
  });

  it('is grey and dimmer under cloud, and coal stays lighter than wreck smoke', () => {
    const clear = venting(), grey = venting({ sun: { x: 0.41 } });
    const c0 = clear.stack.acRoot.c, c1 = grey.stack.acRoot.c;
    assert.ok(c1.r < c0.r * 0.7);
    assert.ok(Math.max(c1.r, c1.g, c1.b) / Math.min(c1.r, c1.g, c1.b) < 1.1);
    assert.ok(Math.min(...C.KINDS.coal.c0) >= 0.12 && C.KINDS.coal.c0[1] < C.KINDS.vapour.c0[1] * 0.5);
  });

  it('follows the work of its building and keeps an idle plume', () => {
    const of = (q) => { const R = rig(); const b = R.build('heavyFactory', 20, 20, q); R.run(2); R.b = b; return R; };
    const idle = of(0), busy = of(1);
    assert.ok(idle.mass('stack') > 0 && idle.out.every((c) => c.airChimney));
    assert.ok(busy.mass('stack') > idle.mass('stack') * 1.5);
    const S = [...busy.S.stacks.values()][0];
    busy.b.hp = 30; busy.run(1.5);
    assert.ok(!S.on && !busy.out.includes(S.acRoot.c));
    busy.run(15);
    assert.equal(busy.out.length, 0);
  });

  it('leaves the old parcels and Math.random alone, and off restores the old plumes', () => {
    const rnd = Math.random;
    let calls = 0;
    Math.random = () => { calls++; return rnd(); };
    let on;
    try { on = venting(); on.build('heavyFactory', 15, 20, 1); on.run(3); } finally { Math.random = rnd; }
    assert.equal(calls, 0);
    C.off = true;
    const off = venting(); off.build('heavyFactory', 15, 20, 1); off.run(3);
    D.AirChimney = undefined;
    let none;
    try { none = venting(); none.build('heavyFactory', 15, 20, 1); none.run(3); } finally { D.AirChimney = C; }
    assert.equal(print(off.out), print(none.out));
    on.out.length = 0; on.S.update(0, on.eye, on.out);
    assert.equal(print(on.out), print(none.out));
  });

  it('switches at once in flight and falls back whole on a failure', () => withDust(() => {
    const R = rig(); R.build('refinery'); R.build('heavyFactory', 15, 20, 1);
    const F = flight(R);
    F.enter(); F.step();
    const isNew = () => F.into.length > 0 && F.into.every((c) => c.airChimney), isOld = () => F.into.length > 0 && F.into.every((c) => !c.airChimney);
    assert.ok(isNew());
    const ex = { stack: true, aloft: true, airExhaust: true };
    F.into.push(ex);
    C.off = true; assert.ok(F.into.includes(ex) && !F.into.some((c) => c.airChimney));
    C.off = false; assert.ok(F.into.includes(ex) && F.into.some((c) => c.airChimney));
    D.FPChimney.off = true; F.step(); assert.ok(isNew(), 'apart from the tank view switch');
    D.FPChimney.off = false;
    for (const k of ['draw', 'follow', 'frame']) {
      const f = C[k]; let n = 0;
      C[k] = (...a) => { const r = f(...a); if (++n === (k === 'frame' ? 1 : 2)) throw new Error('forced'); return r; };
      F.step();
      assert.ok(C.failed && isOld(), k);
      C[k] = f; C.failed = false; C.error = ''; C.off = false;
      assert.ok(isNew());
    }
    D.FPChimney.failed = true; F.step(); assert.ok(isOld());
    D.FPChimney.failed = false; F.step(); assert.ok(isNew());
    A.leave();
    const left = F.into.length;
    C.off = true; C.off = false;
    assert.equal(F.into.length, left);
    assert.deepEqual(A.stats(), {});
    F.enter(); F.step(); assert.ok(isNew());
    A.leave();
    const bad = { children: [{ material: { uniforms: { wisps: {} }, fragmentShader: OLD.FRAG }, geometry: { attributes: { iE: {} } } }] };
    assert.deepEqual(C.prepare(bad), []);
    assert.ok(C.failed);
    C.failed = false;
    const G = flight(R, bad); G.enter(); G.step();
    assert.ok(C.failed && G.into.length > 0 && G.into.every((c) => !c.airChimney));
  }));

  it('survives a redraw of the tank view plumes', () => {
    const R = rig(), out = [], eye = { x: 215, y: 3, z: 130 };
    R.build('refinery');
    const S = D.FPStacks.create({ wind: { x: 2, z: 0 }, budget: () => 1, out, sun: { x: 0.6 }, shown: () => false, redraw() {} });
    S.sync(R.game, R.buildings, 0.1, eye); S.update(0.1, eye);
    assert.ok(S.busy);
    out.push({ stack: true, chimney: true, aloft: true, airChimney: true }, { stack: true, chimney: true });
    D.FPChimney.off = true; D.FPChimney.off = false;
    assert.ok(out.some((c) => c.airChimney));
    assert.ok(!out.some((c) => c.chimney && !c.aloft));
  });
});
