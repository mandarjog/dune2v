'use strict';
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
const D = globalThis.Dune2;
const file = (f) => path.join(__dirname, '..', 'js', 'fp', f + '.js');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const LIST = [['siegeTank', 'enemy'], ['quad', 'enemy'], ['combatTank', 'enemy']];
let THREE, calls = 0, realRandom, any;

function load() {
  for (const f of ['armor', 'hullform', 'numbers', 'ww1', 'ownhull', 'scars', 'models', 'wounds', 'lightkit', 'tankkit', 'gather', 'cmdunits', 'newmodels']) {
    delete require.cache[require.resolve(file(f))];
    require(file(f));
  }
  D.FPModels.init(THREE);
  D.FPGather.init(THREE);
  D.FPWW1.blob = { mat: new THREE.MeshBasicMaterial(), geo: new THREE.PlaneGeometry(1, 1) };
  const batch = D.FPNumbers.batch;
  D.FPNumbers.batch = () => ({ end() {}, add() {} });
  D.CmdUnits.init(THREE, new THREE.Scene());
  D.FPNumbers.batch = batch;
  D.FPModels.unit('combatTank', 'player', false);
  D.CmdUnits.unit('combatTank', 'player');
  any = D.FPWW1.has;
  const has = any;
  D.FPWW1.has = (t) => has(t) && LIST.some(([k]) => k === t);
  let s = 5;
  calls = 0;
  Math.random = () => { calls++; s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const S = () => ({ game: { units: [], buildings: [{ owner: 'enemy', type: 'heavyFactory', hp: 10, buildQueue: [] }] }, units: new Map() });
const tend = (s, n = 2000) => { let i = 0; while (i++ < n) { D.FPNewModels.tend(THREE, s, { x: 0, z: 0 }); if (D.FPNewModels.stats.done) break; } return i; };
function print(g, h) {
  for (const k of Object.keys(g.attributes)) { const a = g.attributes[k].array; h.update(k); h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)); }
}
function sight() {
  return LIST.map(([t, o]) => {
    const h = crypto.createHash('sha1');
    const m = D.FPModels.unit(t, o, false), marks = D.FPWW1.numberSpots(m);
    D.FPLightKit.fit(THREE, m);
    D.FPWW1.vary(m, 3);
    const W = D.FPWounds.survey(m, marks);
    m.traverse((x) => { if (x.isMesh) print(x.geometry, h); });
    const K = D.CmdUnits.unit(t, o).crowd.K;
    for (const p of K.parts) print(p.geo, h);
    h.update(JSON.stringify([marks, W.spots, W.keep, W.track, W.at]));
    return { sum: h.digest('hex'), calls };
  });
}

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const { mergeGeometries } = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'addons', 'utils', 'BufferGeometryUtils.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }), mergeGeometries };
  D.FPSoldiers = { init() {} };
});
beforeEach(() => { realRandom = Math.random; load(); });
afterEach(() => { Math.random = realRandom; });
let stock = null;
function base() {
  if (stock) return stock;
  D.FPNewModels.off = true;
  stock = sight();
  load();
  return stock;
}

describe('new vehicle models built ahead', () => {
  it('is loaded after tankahead and before the view, and hooked into prelink and tankahead', () => {
    const html = read('index.html'), at = (f) => html.indexOf(`js/fp/${f}.js`);
    assert.ok(at('tankahead') < at('newmodels') && at('newmodels') < at('view'));
    assert.match(read('js/fp/prelink.js'), /D\.FPNewModels\.tend\(/);
    assert.match(read('js/fp/tankahead.js'), /D\.FPNewModels\.idle\(/);
    assert.match(read('js/fp/newmodels.js'), /newmodels=0/);
  });

  it('shows the same models, numbers, wounds and inset at first sight, with the same draws', () => {
    const was = base(), s = S();
    const kinds = D.CmdUnits.kit.kinds().size, drawn = D.CmdUnits.group().children.length;
    const n = tend(s);
    assert.ok(n > 20, 'cut into slices');
    assert.equal(calls, 0, 'no draws from Math.random ahead');
    assert.equal(D.FPNewModels.stats.errors, 0, D.FPNewModels.stats.error);
    for (const [t, o] of LIST) assert.ok(D.FPModels.hasUnit(t, o, false), t);
    assert.equal(D.CmdUnits.kit.kinds().size, kinds, 'inset kinds are held aside');
    assert.equal(D.CmdUnits.group().children.length, drawn);
    assert.deepEqual(sight(), was);
    assert.equal(D.FPWounds.aheadStats.used, LIST.length);
    assert.equal(D.FPWounds.aheadStats.missed, 0);
  });

  it('leaves the entry frames alone', () => {
    const s = S();
    for (let i = 0; i < 10; i++) D.FPNewModels.tend(THREE, s, { x: 0, z: 0 });
    assert.equal(D.FPNewModels.stats.slices, 0);
  });

  it('finishes a model on the spot when it is seen early', () => {
    const was = base(), s = S();
    for (let i = 0; i < 400 && !D.FPNewModels.holds('combatTank', 'enemy'); i++) D.FPNewModels.tend(THREE, s, { x: 0, z: 0 });
    assert.ok(D.FPNewModels.holds('combatTank', 'enemy'));
    assert.deepEqual(sight(), was);
    assert.equal(D.FPNewModels.stats.early, 1);
    tend(s);
    assert.equal(D.FPNewModels.stats.errors, 0, D.FPNewModels.stats.error);
  });

  it('does nothing when switched off', () => {
    D.FPNewModels.off = true;
    const s = S();
    for (let i = 0; i < 40; i++) { D.FPNewModels.tend(THREE, s, { x: 0, z: 0 }); D.FPNewModels.idle(THREE, s.game); }
    assert.equal(D.FPNewModels.stats.slices, 0);
    for (const [t, o] of LIST) assert.ok(!D.FPModels.hasUnit(t, o, false));
  });

  it('keeps the off switch of the light fittings', () => {
    D.FPLightKit.off = true;
    D.FPNewModels.off = true;
    const was = sight();
    load();
    D.FPLightKit.off = true;
    tend(S());
    assert.deepEqual(sight(), was);
    assert.equal(D.FPWounds.aheadStats.missed, 0);
  });

  it('falls back to the usual build after an error', () => {
    const was = base(), s = S(), prepare = D.FPWW1.prepareOwn;
    let k = 0;
    D.FPWW1.prepareOwn = (...a) => { if (++k > 2) throw new Error('broken'); return prepare(...a); };
    tend(s);
    assert.equal(D.FPNewModels.broken, true);
    assert.equal(D.FPNewModels.stats.errors, 1);
    D.FPWW1.prepareOwn = prepare;
    assert.deepEqual(sight(), was);
  });

  it('falls back to the usual build when finishing an early model fails', () => {
    const was = base(), s = S(), take = D.FPWW1.takeOwn;
    for (let i = 0; i < 400 && !D.FPNewModels.holds('combatTank', 'enemy'); i++) D.FPNewModels.tend(THREE, s, { x: 0, z: 0 });
    D.FPWW1.takeOwn = (t, o) => {
      if (t !== 'combatTank') return take(t, o);
      D.FPWW1.takeOwn = take;
      throw new Error('broken');
    };
    assert.deepEqual(sight(), was);
    assert.equal(D.FPNewModels.broken, true);
    assert.equal(D.FPNewModels.stats.errors, 1);
  });

  it('surveys a harvester with its gear on', () => {
    const run = () => {
      const has = D.FPWW1.has;
      D.FPWW1.has = (t) => any(t) && t === 'harvester';
      return has;
    };
    const look = () => {
      const m = D.FPModels.unit('harvester', 'enemy', false), marks = D.FPWW1.numberSpots(m);
      D.FPGather.fit({ obj: m, u: { id: 4, type: 'harvester', owner: 'enemy', harvest: {}, cargo: 0 } });
      const W = D.FPWounds.survey(m, marks);
      return { sum: JSON.stringify([marks, W.spots, W.keep, W.track]), calls };
    };
    run();
    D.FPNewModels.off = true;
    const was = look();
    load();
    run();
    tend(S());
    assert.equal(calls, 0);
    assert.deepEqual(look(), was);
    assert.equal(D.FPWounds.aheadStats.used, 1);
    assert.equal(D.FPWounds.aheadStats.missed, 0);
  });

  it('surveys every model ahead as it does in one go', () => {
    const look = (ahead) => {
      D.FPWW1.has = any;
      return ['trike', 'quad', 'combatTank', 'siegeTank', 'harvester', 'mcv'].flatMap((t) => ['player', 'enemy'].map((o) => {
        const m = D.FPModels.unit(t, o, false), marks = D.FPWW1.numberSpots(m);
        D.FPLightKit.fit(THREE, m);
        if (ahead) while (!D.FPWounds.prepare(m, marks, 5));
        const W = D.FPWounds.survey(m, marks), surf = [];
        for (let s = 0; s < 4; s++) for (let u = -4; u <= 4; u += 0.5) for (let v = 0; v < 4; v += 0.5) surf.push(W.surface(s, u, v));
        return JSON.stringify([W.spots, W.keep, W.track, W.at, surf]);
      }));
    };
    const was = look(false);
    load();
    assert.deepEqual(look(true), was);
    assert.equal(D.FPWounds.aheadStats.used, 12);
    assert.equal(D.FPWounds.aheadStats.missed, 0);
  });

  it('surveys again when the hull is not the one surveyed ahead', () => {
    const m = D.FPModels.unit('quad', 'enemy', false), marks = D.FPWW1.numberSpots(m);
    while (!D.FPWounds.prepare(m, marks, 5));
    D.FPWW1.mounts(m)[0].t.position.y += 0.3;
    const got = D.FPWounds.survey(m, marks);
    assert.equal(D.FPWounds.aheadStats.missed, 1);
    assert.equal(D.FPWounds.aheadStats.used, 0);
    delete require.cache[require.resolve(file('wounds'))];
    require(file('wounds'));
    const fresh = D.FPWounds.survey(m, marks);
    assert.deepEqual([got.spots, got.keep, got.track, got.at], [fresh.spots, fresh.keep, fresh.track, fresh.at]);
  });
});
