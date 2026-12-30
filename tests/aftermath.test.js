'use strict';
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['detour', 'cover', 'soldiers', 'fall', 'idle', 'craters', 'burnground', 'effects', 'aftermath']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));
const A = D.FPAftermath;
const count = () => ({ wrecks: A.count().wrecks, pits: A.count().pits });

describe('battlefield kept across changes of view', () => {
  let game, me, fog;
  const add = (type, owner, x, y, f = 0) => { const u = D.Entities.createUnit(game, type, owner, x, y); u.facing = f; return u; };
  const pass = (s) => { game.tick += Math.round(s / D.config.DT_SEC); game.fx.length = 0; A.watch(game); };
  const kill = (type, owner, x, y, f = 0) => {
    const u = add(type, owner, x, y, f);
    pass(0.5);
    D.Combat.kill(game, u, owner === 'player' ? 'enemy' : 'player');
    A.watch(game);
    return u;
  };
  const shell = (x, y, heavy) => { game.fx.push({ type: 'explode', x, y, life: 0.15, r: 0.25, wk: 'shell', impact: true, heavy: !!heavy }); A.watch(game); };
  const sunk = (a, ta, b, tb) => {
    const P = D.Crash.box(ta, 1), Q = D.Crash.box(tb, 1);
    D.Crash.face(P, a.h); D.Crash.face(Q, b.h);
    return D.Crash.sink(P, a.x, a.z, Q, b.x, b.z);
  };
  // Room between (x, z) and the box js/fp/idle.js keeps soldiers out of.
  const skin = (x, z, type, wx, wz, h) => {
    const [l, w0] = D.Crash.size(type), w = w0 + (type === 'combatTank' || type === 'siegeTank' ? 0.3 : 0);
    const c = Math.cos(h), n = Math.sin(h), dx = x - wx, dz = z - wz;
    const a = Math.abs(dx * c + dz * n) - l, b = Math.abs(dz * c - dx * n) - w;
    return a > 0 || b > 0 ? Math.hypot(Math.max(a, 0), Math.max(b, 0)) : Math.max(a, b);
  };

  beforeEach(() => {
    fog = D.config.features.fog;
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    D.config.features.sandworms = false;
    D.config.features.fog = false;
    game.units = []; game.buildings = []; game.fx = []; game.worms = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    me = add('combatTank', 'player', 40.5, 40.5);
    A.reset(); A.off = false; A.noAhead = true;
    A.watch(game);
  });
  afterEach(() => { A.reset(); D.config.features.fog = fog; D.Crash.clear(); D.FPWrecks.clear(); });

  it('brings wrecks back as old as they are, with the life they had left', () => {
    const u = kill('combatTank', 'enemy', 45, 42, 1);
    pass(30);
    const [c] = A.choose(game, me);
    assert.equal(c.w.id, u.id);
    assert.ok(Math.abs(c.age - 30) < 0.01 && Math.abs(c.left - 20) < 0.01);
    assert.equal(c.x, 450); assert.equal(c.z, 420);
    pass(16);
    assert.equal(A.choose(game, me).length, 0, 'one about to sink is left out');
    pass(10);
    assert.equal(A.count().wrecks, 0);
  });

  it('ages by real time when frames drive it', () => {
    A.watch(game, 0.05);
    kill('combatTank', 'enemy', 45, 42);
    for (let i = 0; i < 100; i++) { game.tick += 4; A.watch(game, 0.1); }
    assert.ok(Math.abs(A.choose(game, me)[0].age - 10) < 0.01);
  });

  it('keeps to the cap and favours what is near', () => {
    for (let i = 0; i < 12; i++) kill('combatTank', 'enemy', 44 + i * 2, 44 + (i % 2) * 3);
    const got = A.choose(game, me);
    assert.equal(got.length, 7);
    assert.ok(got.every((c) => c.x < 620));
    for (let i = 1; i < got.length; i++) assert.ok(got[i - 1].age >= got[i].age, 'oldest first');
  });

  it('records craters only where shells struck the ground', () => {
    const o = add('combatTank', 'enemy', 50, 50);
    shell(o.x, o.y);
    shell(46, 41, true);
    pass(20);
    const got = A.choosePits(game, me);
    assert.equal(got.length, 1);
    assert.equal(got[0].p.s, 1.5);
    assert.ok(Math.abs(got[0].age - 20) < 0.01);
    for (let i = 0; i < 400; i++) shell(30 + (i % 20), 30 + Math.floor(i / 20));
    assert.ok(A.count().pits <= A.LOG_PITS);
    assert.equal(A.choosePits(game, me).length, A.PITS);
    pass(125);
    assert.equal(A.choosePits(game, me).length, 0);
  });

  it('never sets a wreck down on a hull or boxes the player in', () => {
    let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    let laid = 0;
    for (let k = 0; k < 60; k++) {
      A.reset(); game.units = [me]; me.facing = r() * 6.28; A.watch(game);
      const dead = [];
      for (let i = 0; i < 14; i++) dead.push(add(['combatTank', 'siegeTank', 'quad'][i % 3], 'enemy', 36 + r() * 9, 36 + r() * 9, r() * 6.28));
      dead.push(add('combatTank', 'enemy', me.x + 0.1, me.y));
      pass(0.5);
      for (const u of dead) D.Combat.kill(game, u, 'player');
      A.watch(game);
      for (let i = 0; i < 10; i++) add('combatTank', i % 2 ? 'enemy' : 'player', 36 + r() * 9, 36 + r() * 9, r() * 6.28);
      const got = A.choose(game, me);
      laid += got.length;
      for (const c of got) for (const u of game.units) {
        const o = { x: u.x * 10, z: u.y * 10, h: u.facing }, w = { x: c.x, z: c.z, h: c.w.h };
        assert.ok(sunk(o, u.type, w, c.w.type) <= 0, 'hull inside a wreck');
        assert.ok(Math.hypot(o.x - w.x, o.z - w.z) > (D.Pilot.bodyRadius(u) + D.Pilot.bodyRadius(c.w)) * 10);
      }
    }
    assert.ok(laid > 60, 'some wrecks are still laid: ' + laid);
    // A ring of wrecks close round the player.
    A.reset(); game.units = [me]; me.facing = 0; A.watch(game);
    const ring = [];
    for (let i = 0; i < 16; i++) ring.push(add('combatTank', 'enemy', me.x + Math.cos(i * 0.3927) * 1.5, me.y + Math.sin(i * 0.3927) * 1.5));
    pass(0.5);
    for (const u of ring) D.Combat.kill(game, u, 'player');
    A.watch(game);
    const got = A.choose(game, me);
    let open = 0;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      if (!got.some((c) => D.FPWrecks.segDist(me.x * 10, me.y * 10, me.x * 10 + Math.cos(a) * 24, me.y * 10 + Math.sin(a) * 24, c.x, c.z) < 6.4)) open++;
    }
    assert.ok(open >= 9, 'ways out: ' + open);
  });

  it('never sets a wreck down on soldiers, and leaves it near enough to shelter them', () => {
    kill('combatTank', 'enemy', 45, 42, 0.4);
    pass(10);
    const man = add('infantry', 'player', 45.05, 42);
    let [c] = A.choose(game, me);
    assert.ok(c, 'shifted aside');
    let g = skin(man.x * 10, man.y * 10, c.w.type, c.x, c.z, c.w.h);
    assert.ok(g > 1.5 && g < D.FPCover.REACH, 'beside the squad: ' + g);
    // A man drawn off his squad's middle is kept clear too.
    man.x = 45; man.y = 42.6;
    const obj = { visible: true, position: { x: 450, z: 426 }, rotation: { y: 0 } };
    const units = new Map([[man.id, { obj, parts: { soldiers: [{ holder: { position: { x: 0, z: -4 } } }] } }]]);
    [c] = A.choose(game, me, units);
    assert.ok(c && skin(450, 422, c.w.type, c.x, c.z, c.w.h) > 0.5);

    let s = 11; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    let laid = 0;
    for (let k = 0; k < 30; k++) {
      A.reset(); game.units = [me]; A.watch(game);
      const dead = [];
      for (let i = 0; i < 10; i++) dead.push(add(['combatTank', 'siegeTank', 'quad'][i % 3], 'enemy', 43 + r() * 8, 36 + r() * 9, r() * 6.28));
      pass(0.5);
      for (const u of dead) D.Combat.kill(game, u, 'player');
      A.watch(game);
      const men = dead.map((u, i) => add(i % 2 ? 'trooper' : 'infantry', 'player', u.x + (r() - 0.5) * 0.8, u.y + (r() - 0.5) * 0.8));
      for (const q of A.choose(game, me)) {
        laid++;
        for (const u of men) assert.ok(skin(u.x * 10, u.y * 10, q.w.type, q.x, q.z, q.w.h) > 1.5, 'soldier inside a wreck');
      }
    }
    assert.ok(laid > 100, 'most wrecks are still laid: ' + laid);
  });

  it('respects fog of war', () => {
    D.config.features.fog = true;
    D.Map.initFog(game); D.Map.recomputeFog(game, 'player');
    kill('combatTank', 'enemy', 80, 80);
    shell(80, 82);
    assert.deepEqual(count(), { wrecks: 0, pits: 0 });
    kill('combatTank', 'enemy', 43, 42);
    shell(43, 39);
    assert.deepEqual(count(), { wrecks: 1, pits: 1 });
  });

  it('brings back nothing quicksand swallowed or erased', () => {
    const u = add('combatTank', 'enemy', 46, 40);
    pass(0.5);
    u.hp = 0; D.Entities.removeUnit(game, u);
    game.fx.push({ type: 'explode', x: u.x, y: u.y, r: 0.9, life: 0.45, color: '#c2a05a' });
    A.watch(game);
    assert.equal(A.count().wrecks, 0);
    kill('combatTank', 'enemy', 50, 50); shell(50.5, 50); shell(44, 40);
    game.worms.push({ id: 1, x: 50, y: 50, phase: 'surface', phaseT: 1 });
    pass(1);
    game.worms.length = 0;
    pass(1);
    assert.deepEqual(count(), { wrecks: 0, pits: 1 });
  });

  it('remembers paths driven over sand and loses those under quicksand', () => {
    const u = add('combatTank', 'player', 42, 44);
    pass(0.5);
    for (let i = 0; i < 20; i++) { u.x += 0.4; pass(0.5); }
    let got = A.chooseTrails(game, me);
    assert.equal(got.length, 1);
    assert.equal(got[0].id, u.id);
    assert.ok(got[0].pts[0][2] > 9 && got[0].pts[got[0].pts.length - 1][2] < 0.1);
    assert.equal(A.chooseTrails(game, me, 20).length, 1);
    A.erase(46, 44, 1);
    got = A.chooseTrails(game, me);
    assert.equal(got.length, 2);
    pass(210);
    assert.equal(A.chooseTrails(game, me).length, 0);
  });

  it('stays off in multiplayer and replays, and forgets a finished game', () => {
    kill('combatTank', 'enemy', 45, 42);
    for (const k of ['multiplayer', 'replay']) {
      game[k] = true; A.watch(game);
      assert.equal(A.log(), null);
      kill('combatTank', 'enemy', 45, 44);
      assert.equal(A.count().wrecks, 0);
      game[k] = false; A.watch(game);
    }
    kill('combatTank', 'enemy', 45, 42);
    game.map = Object.assign({}, game.map); A.watch(game);
    assert.equal(A.count().wrecks, 0);
  });

  it('leaves the simulation and its random numbers alone', () => {
    const play = (on) => {
      D.rng.seed(5);
      const g = D.Game.create();
      D.Scenario.startMassArmies(g, { perSide: 12, ai: true, sandworms: false, seed: 5 });
      A.reset(); A.off = !on;
      const next = D.rng.next; let n = 0;
      D.rng.next = function () { n++; return next.apply(this, arguments); };
      try { for (let i = 0; i < 200; i++) { A.watch(g); D.Game.tick(g, 0.05); A.watch(g, 0.05); } } finally { D.rng.next = next; }
      return JSON.stringify([n, g.units.map((u) => [u.x, u.y, u.hp])]);
    };
    assert.equal(play(true), play(false));
  });

  describe('in the effects', () => {
    let THREE, fx, cam;
    before(async () => {
      THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')));
      D.FPAssets = { tex: { drock: { diff: new THREE.Texture(), nor: new THREE.Texture() } } };
      D.FPTerrain = { noise: (x, y) => 0.5 + 0.5 * Math.sin(x * 1.3 + y * 0.7), pits: { uPits: { value: new Float32Array(64) }, uPitBox: { value: new Float32Array(4) } } };
      fx = D.FPEffects.create(THREE, new THREE.Scene()); cam = new THREE.PerspectiveCamera();
      cam.position.set(405, 3, 405);
      fx.setView(cam, () => 0, () => 'sand');
      fx.impact({ x: 100, y: 0.6, z: 100 }, 'shell', false, 'ground');
      fx.explode({ x: 100, y: 0.6, z: 100 }, 1);
    });
    const host = () => ({ THREE, scene: new THREE.Scene(), camera: cam, fx, units: new Map(), remains: [], terrain: { heightAt: () => 0 } });

    it('lays craters down again at their age and remembers those dug in the tank', () => {
      fx.clear();
      shell(44, 41); pass(40);
      D.Pilot.enter(game, me);
      const H = host(), rnd = Math.random; let used = 0;
      A.enter(game, me, H);
      Math.random = () => { used++; return rnd(); };
      try { A.frame(game, me, 0.016); } finally { Math.random = rnd; }
      assert.equal(used, 0);
      const mesh = fx.group.getObjectByName('craters'), U = mesh.material.uniforms;
      assert.equal(U.laid.value, 1);
      assert.ok(Math.abs(U.time.value - mesh.geometry.attributes.mark.array[2] - 40) < 1.5);
      fx.impact({ x: 450, y: 0.6, z: 380 }, 'shell', false, 'ground');
      assert.equal(A.count().pits, 2);
      fx.churn([{ x: 450, z: 380, erase: 10 }]);
      assert.equal(A.count().pits, 1);
      fx.clear(); A.leave(game, H.remains);
      pass(5);
      A.enter(game, me, H); A.frame(game, me, 0.016);
      assert.ok(Math.abs(U.time.value - mesh.geometry.attributes.mark.array[2] - 45) < 2);
      A.leave(game, H.remains);
    });

    it('raises smoke and burnt ground for a wreck already burning', () => {
      fx.clear();
      const obj = new THREE.Object3D(); obj.position.set(440, 0, 405); obj.updateMatrixWorld(true);
      const r = { v: { obj, info: { len: 7.4, half: 2.2 } }, age: 25, left: 25, out: 0, sink: 0, spots: [new THREE.Vector3(440, 2, 405), new THREE.Vector3(442, 2, 405)] };
      assert.ok(fx.kept.burn(r));
      fx.kept.settle();
      const c = D.FPBurnGround.sys.marks.find(Boolean);
      assert.ok(c && c.r === r);
      let n = 0; const burn = fx.burn;
      fx.burn = (...a) => { n++; return burn.apply(fx, a); };
      try { fx.kept.smoke([r]); } finally { fx.burn = burn; }
      assert.ok(n > 20, 'smoke given off ahead: ' + n);
      fx.clear();
    });

    describe('among soldiers', () => {
      function man(x, z) {
        const holder = new THREE.Group(), model = new THREE.Group();
        holder.position.set(x, 0, z); model.rotation.y = Math.PI; holder.add(model);
        const bone = (name, parent, a, b, c) => { const o = new THREE.Bone(); o.name = name; o.position.set(a, b, c); parent.add(o); return o; };
        const hips = bone('Hips', model, 0, 0.88, 0.04), chest = bone('Chest', bone('Spine', hips, 0, 0.11, 0), 0, 0.15, -0.01);
        const head = bone('Head', bone('Neck', chest, 0, 0.26, -0.01), 0, 0.09, 0.02);
        const helm = new THREE.Object3D(); helm.name = 'helmet'; head.add(helm);
        let rifle;
        for (const [side, k] of [['Left', 1], ['Right', -1]]) {
          const hand = bone(side + 'Hand', bone(side + 'LowerArm', bone(side + 'UpperArm', chest, 0.205 * k, 0.205, -0.03), 0.08 * k, -0.245, 0), 0.08 * k, -0.23, 0.07);
          if (k < 0) { rifle = new THREE.Object3D(); hand.add(rifle); }
          const leg = bone(side + 'UpperLeg', hips, 0.095 * k, -0.04, 0), shin = bone(side + 'LowerLeg', leg, 0.025 * k, -0.4, -0.01);
          bone(side + 'Foot', shin, 0.015 * k, -0.38, -0.05);
          leg.rotation.x = -0.25; shin.rotation.x = 0.5;
        }
        const act = () => ({ time: 0, getClip: () => ({ duration: 1 }) });
        return { holder, model, rifle, shade: new THREE.Object3D(), cur: 'stand', still: 0, actions: { 'rifle-run': act(), 'rifle-walk': act(), stand: act(), aim: act() } };
      }
      const saved = {};
      before(() => {
        D.FPIdle.init(THREE);
        for (const k of ['FPModels', 'FPWW1', 'FPHulk', 'FPScorch']) saved[k] = D[k];
        D.FPSoldiers.update = (m, dt, speed, aiming) => { m.cur = speed > 2.6 ? 'rifle-run' : speed > 0.2 ? 'rifle-walk' : aiming ? 'aim' : 'stand'; m.mps = speed; m.still += dt; };
        D.FPSoldiers.plant = () => {};
      });
      beforeEach(() => {
        D.FPModels = { unit: () => { const o = new THREE.Group(); o.userData = { len: 7.6, half: 2, height: 3 }; return o; }, parts: () => ({ mounts: [], soldiers: [] }) };
        D.FPWW1 = { has: () => true, vary() {}, aim() {}, wreck() {} };
        D.FPHulk = D.FPScorch = null;
        A.noRuts = true;
      });
      afterEach(() => { Object.assign(D, saved); A.noRuts = false; D.FPIdle.hulls = null; D.FPDetour.use(null); fx.clear(); });

      it('gives soldiers cover behind a restored wreck, and none once it sinks', () => {
        fx.clear();
        // The squad faces north at an enemy 24 m off, with the wreck between them.
        const X = 450, Z = 430;
        kill('combatTank', 'enemy', (X + 0.2) / 10, (Z - 5.5) / 10, 1.3);
        pass(12);
        const foe = add('infantry', 'enemy', X / 10, (Z - 24) / 10);
        const u = add('infantry', 'player', X / 10, Z / 10, -Math.PI / 2);
        u.order = { type: 'attack', targetId: foe.id };
        const H = host(), root = new THREE.Group(), ss = [man(-0.7, -0.4), man(0.8, 0.6)];
        H.scene.add(root);
        root.position.set(X, 0, Z); root.rotation.y = D.FPFrame.yaw(u.facing);
        for (const m of ss) root.add(m.holder);
        const mz = new THREE.Object3D(); mz.name = 'muzzle'; mz.position.set(-0.5, 1.4, -1); root.add(mz);
        H.units.set(u.id, { u, obj: root, parts: { soldiers: ss } });
        const crowd = D.FPDrive.crowd(); crowd.update([]);
        D.FPIdle.hulls = crowd;
        D.FPDetour.use({ ground: D.FPDetour.field('ground', []) });
        D.Pilot.enter(game, me);
        A.enter(game, me, H);
        const step = (aiming = true) => { D.FPIdle.update(ss, 1 / 60, 0, aiming, u, game, root, H.terrain, 30); A.frame(game, me, 1 / 60); };
        step(false);
        const [r] = H.remains;
        assert.ok(r && r.restored);
        assert.equal(game.wrecks.list[0].key, r);
        assert.ok(Math.abs(r.v.obj.position.z - (Z - 5.5)) < 0.01, 'left where it fell');
        const held = (m) => !!(m.idle.cover && m.idle.cover.on && m.idle.cover.there);
        const at = (m) => m.holder.getWorldPosition(new THREE.Vector3());
        let least = 9;
        for (let i = 0; i < 360; i++) {
          step();
          for (const m of ss) { const p = at(m); least = Math.min(least, skin(p.x, p.z, 'combatTank', r.v.obj.position.x, r.v.obj.position.z, r.v.hull)); }
        }
        assert.ok(ss.some(held), 'took cover');
        for (const m of ss.filter(held)) { assert.equal(m.idle.cover.o.kind, 'wreck'); assert.equal(m.idle.cover.o.src, r); }
        assert.ok(least > 0, 'kept out of the wreck: ' + least);
        r.out = 2; r.sink = 0.5;
        for (let i = 0; i < 60; i++) step();
        assert.ok(!ss.some(held), 'let go as it sinks');
        H.scene.remove(root);
        A.leave(game, H.remains);
      });
    });

    it('does not bring back a wreck cleared away early', () => {
      const u = kill('combatTank', 'enemy', 45, 42);
      D.Pilot.enter(game, me);
      const H = host();
      A.enter(game, me, H);
      const keep = A.log().wrecks; A.log().wrecks = [];
      A.frame(game, me, 0.016);
      A.log().wrecks = keep;
      const r = { v: { u, hull: 0, aim: 0, parts: { mounts: [] }, obj: new THREE.Object3D() }, man: false, age: 3, left: 47, y: 0, out: 0, sink: 0 };
      r.v.obj.position.set(452, 0, 421);
      H.remains.push(r);
      A.frame(game, me, 1);
      assert.equal(keep[0].x, 45.2);
      r.out = 1.5;
      A.leave(game, H.remains);
      assert.equal(A.choose(game, me).length, 0);
    });
  });

  it('shares a smoke budget among many close fires and leaves a few alone', () => {
    require(path.join(__dirname, '..', 'js', 'fp', 'column.js'));
    const cam = { x: 0, y: 3, z: 0 };
    const at = (d, age = 5) => ({ age, out: 0, v: { obj: { position: { x: d, y: 0, z: 0 } } }, spots: [{ x: d, y: 2, z: 1 }, { x: d, y: 1.8, z: -1 }] });
    const few = [at(30), at(40)];
    A.share(few, cam);
    assert.ok(few.every((r) => r.ease === 0));
    const many = [20, 25, 30, 32, 35, 40, 45].map((d) => at(d));
    A.share(many, cam);
    assert.ok(many.every((r) => r.ease >= 0.5) && many[0].ease < many[1].ease);
    A.share(many, cam, 0.3);
    const was = many[1].ease;
    A.share([many[1]], cam, 0.3);
    assert.ok(many[1].ease < was && many[1].ease > 0, 'eases back');
    const plume = (ease) => {
      D.FPColumn.reseed(7);
      const out = [], S = D.FPColumn.create({ wind: { x: 3, z: 0 }, budget: () => 1, out }), r = Object.assign(at(30), { ease });
      for (let i = 0; i < 360; i++) { if (i % 5 === 0) S.feed(r, 30, 2, 1, 0.9, 0, 30, null); out.length = 0; S.update(1 / 30, cam); }
      return out;
    };
    const full = plume(0), lean = plume(1);
    const depth = (L) => L.reduce((s, c) => s - Math.log(1 - Math.min(0.99, c.a)) * c.size * c.size * c.len, 0);
    assert.ok(lean.length < full.length * 0.75, `${lean.length} of ${full.length}`);
    assert.equal(lean.filter((c) => c.age < 1).length, full.filter((c) => c.age < 1).length);
    assert.ok(depth(lean) > depth(full) * 0.8 && depth(lean) < depth(full) * 1.25, `${depth(lean)} vs ${depth(full)}`);
    const shown = lean.filter((c) => c.a > 0.05);
    for (let i = 1; i < shown.length; i++) {
      const a = shown[i - 1], b = shown[i];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.4 * (a.size * a.len + b.size * b.len));
    }
  });

  it('loads right after wrecks.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /js\/fp\/wrecks\.js"><\/script>\s*<script src="js\/fp\/aftermath\.js">/);
  });
});
