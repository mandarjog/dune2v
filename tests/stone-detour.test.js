'use strict';
// Men on foot go round the stones drawn in every 3D view and do not stand in them.
const { describe, it, before, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
require('./setup.js');
for (const f of ['terrain', 'scatter', 'detour', 'drive', 'soldiers', 'idle', 'airmen', 'cmdunits']) {
  const file = path.join(__dirname, '..', 'js', 'fp', f + '.js');
  if (fs.existsSync(file)) require(file);
}

const D = globalThis.Dune2;
const DT = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
let THREE;
before(async () => { THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href); });
afterEach(() => { if (D.FPDetour) D.FPDetour.use(null); D.FPIdle.hulls = null; });

/** Lay round stones [x, z, r] for every view. Returns how deep (x, z) is inside one. */
function lay(list, extra) {
  assert.ok(D.FPDetour, 'stone avoidance exists');
  const F = {};
  for (const k of ['ground', 'air', 'command']) F[k] = Object.assign(D.FPDetour.field(k, list.map(([x, z, a]) => ({ x, z, a }))), extra);
  D.FPDetour.use(F);
  return (x, z) => Math.max(-9, ...list.map(([sx, sz, r]) => r - Math.hypot(x - sx, z - sz)));
}

describe('reading stones from the drawn terrain', () => {
  function terrain() {
    const set = { diff: new THREE.Texture(), nor: new THREE.Texture(), arm: new THREE.Texture() };
    D.FPAssets = { tex: { dsand: set, sand: set, gravel: set, drock: set, rock: set, cliffwall: set } };
    D.FPRain = { wetU: {}, wetGLSL: '' };
    const T = D.config.terrain, w = 32, tiles = [];
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) tiles.push(x < 3 && y < 3 ? T.CLIFF : x < 20 ? T.ROCK : T.SAND);
    return D.FPTerrain.build(THREE, D.Map.createFromDef({ width: w, height: w, tiles, spiceAmount: tiles.map(() => 0) }));
  }
  it('finds boulders, loose stones and scattered stones, skips pebbles and forgets cleared ones', () => {
    assert.ok(D.FPDetour);
    const t = terrain(), F = D.FPDetour.read(t, 'ground');
    const all = F.near(160, 160, 160, []).slice();
    assert.ok(all.some((S) => S.h > 1.5), 'cliff boulders');
    assert.ok(all.some((S) => S.k !== undefined), 'loose stones');
    assert.ok(all.some((S) => S.k === undefined && S.h < 1), 'scattered stones');
    assert.ok(all.every((S) => S.h >= D.FPDetour.KINDS.ground.low));
    const S = all.find((o) => o.k !== undefined);
    assert.ok(D.FPDetour.blocked(F.near(S.x, S.z, 2, []), S.x, S.z, 0));
    t.clearStones(S.x, S.z, 3, 3);
    assert.ok(F.check());
    assert.ok(!F.near(S.x, S.z, 2, []).includes(S));
  });

  it('reads the command terrain\'s stones and the tops of its plates', () => {
    assert.ok(D.FPDetour);
    const box = (x, z, r, h) => {
      const c = [[-r, -r], [r, -r], [r, r], [-r, r]], A = [];
      for (const y of [h]) A.push(x - r, y, z - r, x + r, y, z - r, x + r, y, z + r, x - r, y, z - r, x + r, y, z + r, x - r, y, z + r);
      for (const [a, b] of c) A.push(x + a, 0, z + b, x + a, h, z + b, x + a * 0.9, 0, z + b);
      return { arr: new Float32Array(A), start: 0, n: A.length / 3, x, z, y: h, sx: r, sy: h, sz: r, yaw: 0, kind: 0 };
    };
    const big = box(20, 20, 1.2, 1), small = box(40, 20, 0.3, 0.15);
    const plates = [0, 1, 2, 3, 4, 5].map((i) => box(80 + i * 4, 80, 3, 1.5)).concat([box(120, 120, 2, 1.2)]).map((P) => Object.assign(P, { kind: 1 }));
    const g = { props: [big, small, ...plates], heightAt: () => 0, rideAt: () => 0 };
    const F = D.FPDetour.read(g, 'air');
    const L = F.near(20, 20, 3, []);
    assert.equal(L.length, 1);
    assert.ok(Math.abs(L[0].x - 20) < 0.01 && Math.abs(L[0].a - 1.14) < 0.05);
    assert.equal(F.near(40, 20, 3, []).length, 0, 'pebbles are ignored');
    assert.equal(F.near(83, 80, 4, []).length, 0, 'a joined shelf is walked over');
    assert.ok(Math.abs(F.floor(81, 81) - 1.5) < 1e-6);
    assert.equal(F.near(120, 120, 3, []).length, 1, 'a lone plate is gone round');
    big.gone = true;
    assert.equal(F.near(20, 20, 3, []).length, 0);
  });
});

describe('one man\'s way round stones', () => {
  const run = (F, x, z, vx, vz, secs, each, W = D.FPDetour.walker(1)) => {
    const L = [];
    for (let i = 0; i < secs * 60; i++) { x += vx * DT; z += vz * DT; F.near(x, z, 14, L); D.FPDetour.step(F, W, L, x, z, vx, vz, DT, i === 0, [], 0); each(W, x, z, L); }
    return W;
  };
  for (const kind of ['ground', 'air', 'command']) {
    it(`curves round a stone and falls back in (${kind})`, () => {
      assert.ok(D.FPDetour);
      const K = D.FPDetour.KINDS[kind], r = K.roam * 0.25, F = D.FPDetour.field(kind, [{ x: 100, z: 100.1, a: r }]);
      let last = [0, 0], worst = 9, jump = 0, flips = 0, side = 0;
      const W = run(F, 70, 100, 7, 0, 8, (W, x, z, L) => {
        worst = Math.min(worst, D.FPDetour.room(L, x + W.ox, z + W.oz));
        jump = Math.max(jump, Math.hypot(W.ox - last[0], W.oz - last[1])); last = [W.ox, W.oz];
        if (Math.abs(W.oz) > 0.1) { if (side && side !== Math.sign(W.oz)) flips++; side = Math.sign(W.oz); }
      });
      assert.ok(worst > 0, 'kept clear: ' + worst);
      assert.ok(jump < 0.25, 'smooth: ' + jump);
      assert.equal(flips, 0);
      assert.equal(W.ox + W.oz, 0, 'back in place');
    });
  }
  it('threads a gap between two stones', () => {
    assert.ok(D.FPDetour);
    const F = D.FPDetour.field('ground', [{ x: 100, z: 99.6, a: 0.6 }, { x: 100, z: 102.2, a: 0.6 }, { x: 100, z: 98, a: 0.8 }]);
    let worst = 9, far = 0;
    run(F, 80, 100, 7, 0, 5, (W, x, z, L) => { worst = Math.min(worst, D.FPDetour.room(L, x + W.ox, z + W.oz)); far = Math.max(far, Math.abs(W.oz)); });
    assert.ok(worst > 0 && far < 1.6, `${worst} ${far}`);
  });
  it('stays with his squad where no way through exists', () => {
    assert.ok(D.FPDetour);
    const list = [];
    for (let x = 90; x < 120; x += 1.2) for (let z = 80; z < 120; z += 1.2) list.push({ x, z, a: 0.55 });
    const F = D.FPDetour.field('ground', list);
    let far = 0;
    const W = run(F, 75, 100, 7, 0, 10, (W) => { assert.ok(Number.isFinite(W.ox + W.oz)); far = Math.max(far, Math.hypot(W.ox, W.oz)); });
    assert.ok(far <= F.K.roam * 1.41);
    assert.equal(W.ox + W.oz, 0);
  });
  it('holds one resting spot while his place shuffles', () => {
    assert.ok(D.FPDetour);
    const F = D.FPDetour.field('ground', [{ x: 50, z: 50, a: 0.6 }]), L = F.near(50, 50, 10, []), W = D.FPDetour.walker();
    D.FPDetour.step(F, W, L, 50.1, 50, 0, 0, DT, true, [], 0);
    const at = [50.1 + W.ox, 50 + W.oz];
    assert.ok(D.FPDetour.room(L, ...at) > F.K.pad);
    for (let i = 0; i < 120; i++) D.FPDetour.step(F, W, L, 50 + Math.sin(i / 10) * 0.3, 50, 0, 0, DT, false, [], 0);
    assert.ok(Math.hypot(50 + Math.sin(11.9) * 0.3 + W.ox - at[0], 50 + W.oz - at[1]) < 0.05);
  });
});

describe('stones seen from the ornithopter and the command camera', () => {
  let drawn = [], full = false, nextId = 1;
  const U = () => D.CmdUnits;

  before(() => {
    // The least rig the crowd can be baked from.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.3, 0.5, 0, 0, 1.6, 0.2], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geo.setAttribute('region', new THREE.Float32BufferAttribute(new Array(12).fill(0), 4));
    geo.setIndex([0, 1, 2]);
    const clips = {};
    for (const n of ['carry', 'rifle-idle', 'rifle-run', 'rifle-fire', 'death-a', 'death-d']) clips[n] = new THREE.AnimationClip(n, 4, [new THREE.VectorKeyframeTrack('Hips.position', [0, 4], [0, 1, 0, 0, 1, 0])]);
    D.FPWW1 = { has: () => false, nationOf: () => 'usa' };
    D.FPNumbers = { batch: () => ({ end() {}, add() {} }), FAR: 50 };
    D.FPSoldiers.rig = () => {
      const model = new THREE.Group();
      for (const n of ['soldierBody', 'helmet', 'rifle', 'Hips']) {
        const o = new THREE.Object3D(); o.name = n; model.add(o);
        o.skeleton = { update() {} }; o.applyBoneTransform = () => {};
      }
      return { model, geo, clips, uniform: { cloth: '#665544', legs: [1, 1, 1], pack: '#554433', web: '#443322', helmet: '#444433', kind: 'brodie' } };
    };
    U().init(THREE, new THREE.Scene());
    const note = (m, how) => { const e = m.elements; drawn.push({ x: e[12], y: e[13], z: e[14], yaw: Math.atan2(-e[2], e[0]), how }); };
    D.AirMen = { wants: () => full, wantsTank: () => false, ground: (x, z, p) => p.y, add: (C, m, m4) => note(m4, 'full'), end() {} };
    const probe = U().unit('infantry', 'player').crowd.set;
    for (const n in probe) for (const b of probe[n]) b.add = (m) => note(m, n);
  });
  afterEach(() => { U().setAir(null); U().end(DT); full = false; });

  function squad(x, z, type = 'infantry') {
    const obj = U().unit(type, 'player');
    obj.position.set(x, 0, z);
    const u = { id: nextId++, type, facing: 0 };
    obj.rotation.y = D.FPFrame.yaw(0);
    const v = { u, obj, info: obj.userData, parts: { muzzle: obj.getObjectByName('muzzle') } };
    const S = { v, u, C: obj.crowd, men: [], jump: 0, each: null };
    S.go = (secs, vx = 0, vz = 0, aim = false) => {
      for (let t = 0; t < secs - 1e-9; t += DT) {
        obj.position.x += vx * DT; obj.position.z += vz * DT;
        U().animate(v, DT, Math.hypot(vx, vz), aim);
        drawn = []; U().draw(v, DT); U().end(DT);
        const rel = drawn.map((m) => ({ x: m.x - obj.position.x, z: m.z - obj.position.z }));
        if (S.rel) rel.forEach((m, i) => (S.jump = Math.max(S.jump, Math.hypot(m.x - S.rel[i].x, m.z - S.rel[i].z))));
        S.rel = rel; S.men = drawn;
        if (S.each) S.each(drawn);
      }
      return S;
    };
    return S;
  }
  for (const [view, close] of [['command', false], ['air', false], ['air', true]]) {
    const open = () => { if (view === 'air') U().setAir(new THREE.Vector3(0, 20, 20)); full = close; U().end(DT); };
    const name = view + (close ? ', close up' : '');
    const R = view === 'air' ? 1 : 1.6;
    it(`runs round a stone (${name})`, () => {
      open();
      const probe = squad(200, 200).go(0.2), m = probe.rel[0];
      const deep = lay([[240 + m.x, 200 + m.z, R]]);
      U().end(DT);
      const S = squad(200, 200).go(0.2);
      let worst = -9;
      S.each = (men) => men.forEach((p) => (worst = Math.max(worst, deep(p.x, p.z))));
      S.go(10, 7, 0);
      assert.ok(worst < 0, 'ran into the stone by ' + worst);
      assert.ok(S.jump < 0.3, 'no popping: ' + S.jump);
      S.rel.forEach((p, i) => assert.ok(Math.hypot(p.x - probe.rel[i].x, p.z - probe.rel[i].z) < 1e-6, 'back in place'));
    });
    it(`stands beside a stone and turns on the spot (${name})`, () => {
      open();
      const m = squad(300, 300).go(0.2).men[1];
      const deep = lay([[m.x + 0.2, m.z, R]]);
      U().end(DT);
      const S = squad(300, 300).go(0.5);
      for (const p of S.men) assert.ok(deep(p.x, p.z) < 0, 'stands in the stone');
      assert.ok(Math.hypot(S.men[0].x - S.men[1].x, S.men[0].z - S.men[1].z) > 0.8, 'apart from his mate');
      const was = S.men;
      S.u.facing += 2.5; S.go(1.5, 0, 0, true);
      S.men.forEach((p, i) => assert.ok(Math.hypot(p.x - was[i].x, p.z - was[i].z) < 1e-6));
      U().wreck(S.v); drawn = []; U().draw(S.v, DT);
      assert.ok(Math.hypot(drawn[1].x - was[1].x, drawn[1].z - was[1].z) < 1e-6, 'falls where he stood');
    });
    it(`steps out when halted on a stone (${name})`, () => {
      open();
      const S = squad(400, 400).go(0.3), m = S.men[0];
      const deep = lay([[m.x, m.z + 0.1, R]]);
      S.go(3);
      for (const p of S.men) assert.ok(deep(p.x, p.z) < 0);
    });
    it(`stands on top of bedrock plates (${name})`, () => {
      open();
      lay([], { floor: (x) => (x > 520 ? 1.2 : -1e9) });
      U().end(DT);
      const S = squad(500, 500).go(0.3);
      assert.equal(S.men[0].y, 0);
      let last = 0, jump = 0;
      S.each = (men) => { jump = Math.max(jump, Math.abs(men[0].y - last)); last = men[0].y; };
      S.go(5, 7, 0);
      for (const p of S.men) assert.ok(Math.abs(p.y - 1.2) < 0.02);
      assert.ok(jump < 0.4, 'climbs: ' + jump);
    });
  }
});

describe('stones seen from a tank', () => {
  before(() => {
    D.FPIdle.init(THREE);
    D.FPSoldiers.update = (s, dt, speed) => { s.cur = speed > 0.2 ? 'run' : 'stand'; };
    D.FPSoldiers.plant = () => {};
  });
  function man(x, z) {
    const holder = new THREE.Group(), model = new THREE.Group();
    holder.position.set(x, 0, z); model.rotation.y = Math.PI; holder.add(model);
    const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
    const hips = bone('Hips', model, 0, 0.9, 0), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, 0);
    const head = bone('Head', bone('Neck', chest, 0, 0.26, 0), 0, 0.09, 0);
    const helm = new THREE.Object3D(); helm.name = 'helmet'; head.add(helm);
    let rifle;
    for (const [side, k] of [['Left', 1], ['Right', -1]]) {
      const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.2 * k, 0.21, 0), 0.08 * k, -0.25, 0), 0.08 * k, -0.23, 0.07);
      if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
      bone(side + 'Foot', bone(side + 'LowerLeg', bone(side + 'UpperLeg', hips, 0.1 * k, -0.04, 0), 0.02 * k, -0.4, 0), 0.02 * k, -0.38, -0.05);
    }
    const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
    return { holder, model, rifle, shade: new THREE.Object3D(), cur: 'stand', actions: { run: act(), stand: act() } };
  }
  function squad(dist = 20) {
    const root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
    root.position.set(50, 0, 50);
    for (const s of ss) root.add(s.holder);
    const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
    const u = { id: 1, x: 5, y: 5, hp: 10, owner: 'player', order: { type: 'move' } }, game = { units: [u] };
    const at = (o) => o.getWorldPosition(new THREE.Vector3());
    const S = { root, ss, u, dist, acc: 0, at, each: null, terrain: { heightAt: () => 0 } };
    S.men = () => ss.filter((s) => s.holder.visible).map((s) => at(s.holder));
    S.go = (secs, vx = 0, vz = 0, aim = false) => {
      for (let t = 0; t < secs - 1e-9; t += DT) {
        root.position.x += vx * DT; root.position.z += vz * DT;
        u.x = root.position.x / 10; u.y = root.position.z / 10;
        ss[1].holder.visible = S.dist < 60;
        D.FPIdle.steady(ss, root, DT);
        S.acc += DT;
        if (S.dist < 40 || S.acc > 0.08) { D.FPIdle.update(ss, S.acc, Math.hypot(vx, vz), aim, u, game, root, S.terrain, S.dist); S.acc = 0; }
        if (S.each) S.each(S.men());
      }
      return S;
    };
    return S;
  }
  for (const dist of [20, 50, 90]) {
    it(`runs round a stone at ${dist} m`, () => {
      const deep = lay([[49.3, 30, 0.6]]);
      const S = squad(dist).go(0.3);
      let worst = -9, last = null, jump = 0;
      S.each = (men) => {
        men.forEach((p) => (worst = Math.max(worst, deep(p.x, p.z))));
        const rel = men[0].x - S.root.position.x;
        if (last !== null) jump = Math.max(jump, Math.abs(rel - last));
        last = rel;
      };
      S.go(6, 0, -7);
      assert.ok(worst < 0, 'ran into the stone by ' + worst);
      assert.ok(jump < (dist < 40 ? 0.25 : 0.9), 'smooth: ' + jump);
      assert.ok(Math.abs(S.ss[0].holder.position.x + 0.7) < 1e-6, 'back in place');
    });
    it(`does not stand in a stone at ${dist} m`, () => {
      const deep = lay([[49.4, 49.6, 0.6], [50.8, 50.7, 0.5]]);
      const S = squad(dist).go(0.2);
      for (const p of S.men()) assert.ok(deep(p.x, p.z) < -0.2);
      const was = S.men();
      S.root.rotation.y = 2; S.go(1);
      S.men().forEach((p, i) => assert.ok(p.distanceTo(was[i]) < 1e-6, 'turns where he stands'));
      S.dist = dist > 60 ? 30 : 90; S.go(1);
      assert.ok(S.men()[0].distanceTo(was[0]) < 0.05, 'stays put across the change of detail');
    });
  }
  it('halts clear of a stone and takes his fighting stance there', () => {
    const deep = lay([[49.3, 36, 0.6]]);
    const S = squad().go(0.3).go(2, 0, -7);
    S.u.order = { type: 'attack' };
    S.go(3, 0, 0, true);
    for (const p of S.men()) assert.ok(deep(p.x, p.z) < -0.2);
    for (const s of S.ss) { assert.equal(s.cur, 'stand'); assert.ok(s.idle.fight && s.idle.fight.on && s.idle.fight.w > 0.9); }
  });
  it('keeps strolls and rests out of stones', () => {
    const list = [];
    for (let i = 0; i < 8; i++) list.push([50 + Math.cos(i * 0.785) * 2.3, 50 + Math.sin(i * 0.785) * 2.3, 0.4]);
    const deep = lay(list);
    const S = squad();
    S.u.order = null;
    let worst = -9;
    S.each = (men) => men.forEach((p) => (worst = Math.max(worst, deep(p.x, p.z))));
    S.go(40);
    assert.ok(worst < -0.2, 'strolled to ' + worst);
  });
  it('goes round a hull and a stone together', () => {
    const deep = lay([[49.3, 24, 0.6]]);
    const crowd = D.FPDrive.crowd();
    D.FPIdle.hulls = crowd;
    const hull = Object.assign(D.FPDrive.body('combatTank'), { x: 50, z: 35, heading: Math.PI / 2, speed: 0 });
    assert.ok(hull.hl > 1);
    crowd.update([hull]);
    const S = squad().go(0.3);
    let worst = -9, inHull = 0;
    S.each = (men) => men.forEach((p) => { worst = Math.max(worst, deep(p.x, p.z)); if (Math.abs(p.x - 50) < hull.hw && Math.abs(p.z - 35) < hull.hl) inHull++; });
    S.go(7, 0, -7);
    assert.equal(inHull, 0);
    assert.ok(worst < 0.05, 'in stone ' + worst);
  });
});
