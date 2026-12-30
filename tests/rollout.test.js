'use strict';
const { describe, it, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { Dune2: D } = require('./setup.js');
for (const f of ['numbers', 'scars', 'models', 'dress', 'works', 'machinery', 'rollout']) require(path.join(__dirname, '..', 'js', 'fp', f + '.js'));

const DT = 0.05;
let THREE, scene, game, me, units, buildings, env, crowd, puffs;

before(async () => {
  THREE = await import(pathToFileURL(path.join(__dirname, '..', 'js', 'vendor', 'three.module.min.js')).href);
  const t = new THREE.Texture(), set = { diff: t, nor: t, arm: t };
  D.FPAssets = { tex: new Proxy({}, { get: () => set }) };
  D.FPSoldiers = { init() {} }; D.FPWW1 = { init() {} };
  D.FPModels.init(THREE);
});

function factory(type, tx = 40, ty = 60) {
  const b = D.Entities.createBuilding(game, type, 'player', tx, ty, { complete: true });
  const obj = D.FPModels.building(type, 'player', b.tileW, b.tileH);
  obj.position.set((tx + b.tileW / 2) * 10, -0.3, (ty + b.tileH / 2) * 10);
  scene.add(obj);
  const v = { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj) };
  buildings.set(b.id, v);
  D.FPDress.ahead(THREE, b, 1e9);
  D.FPScars.sync(game, b, v, DT);
  D.FPDress.sync(THREE, b, v, 30, game);
  return b;
}
const viewOf = (u) => {
  let v = units.get(u.id);
  if (v && v.driven === !!u.pilot) return v;
  const obj = new THREE.Group();
  obj.position.set(u.x * 10, 0, u.y * 10);
  v = { u, obj, driven: !!u.pilot, hull: u.facing || 0, aim: 0, kick: 0, info: { exhaust: [0, 3, 2] }, parts: {} };
  units.set(u.id, v);
  return v;
};
const body = (b) => buildings.get(b.id).obj.children.find((c) => c.name === 'body');
const worn = (b) => body(b).children.map((o) => o.geometry);

function frame() {
  D.Game.tick(game, DT);
  env.me = me;
  D.FPRollout.frame(THREE, DT, env);
  const list = [];
  for (const v of units.values()) if (v.drive && v.drive.transit !== true) list.push(v.drive);
  D.Crash.frame(game, me, crowd, me.x * 10, me.y * 10, me.facing, list);
  for (const u of game.units) {
    const v = viewOf(u), def = D.config.units[u.type], x = u.x * 10, z = u.y * 10;
    if (u === me) { v.obj.position.set(x, 0, z); v.hull = u.facing; v.drive = null; continue; }
    let s = D.FPRollout.drive(u, v, def, x, z, DT);
    if (!s) {
      if (!v.drive) { v.drive = D.FPDrive.create(x, z, v.hull); v.driveOpts = { type: u.type, free: env.free }; }
      s = v.drive;
      v.driveOpts.top = D.Orders.speedOf(game, u) * 10;
      D.Crash.bind(game, me, u, s, v.driveOpts, crowd);
      D.FPDrive.route(v.driveOpts, u, null);
      D.FPDrive.step(s, x, z, DT, v.driveOpts);
      v.hull = s.heading;
    }
    v.obj.position.set(s.x, 0, s.z);
  }
}
const run = (sec, fn) => { for (let i = 0; i < sec / DT; i++) { frame(); if (fn) fn(i); } };

/** Whether a ray straight into the gate from outside meets anything of `meshes` before depth `to`. */
function meets(meshes, x, y, to) {
  const rc = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));
  for (const o of meshes) {
    o.updateMatrixWorld(true);
    const p = o.getWorldPosition(new THREE.Vector3());
    rc.set(new THREE.Vector3(p.x + x, p.y + y, p.z + 20), new THREE.Vector3(0, 0, -1));
    rc.far = 20 - to;
    if (rc.intersectObject(o, false).length) return true;
  }
  return false;
}

describe('vehicles driving out of factory gates', () => {
  beforeEach(() => {
    game = D.Game.create();
    D.Scenario.startMassArmies(game, { perSide: 10, ai: false, sandworms: false });
    game.units = [];
    game.map.tiles.fill(D.config.terrain.SAND);
    D.Map.rebuildBlocked(game);
    scene = new THREE.Scene(); units = new Map(); buildings = new Map(); crowd = D.Crash.crowd(); puffs = 0;
    me = D.Entities.createUnit(game, 'combatTank', 'player', 46, 68);
    D.Pilot.enter(game, me);
    env = { game, units, buildings, terrain: { heightAt: () => 0 }, fx: { exhaust() { puffs++; } }, eye: { x: 460, z: 680 }, me, free: (x, z) => D.Map.isWalkable(game.map, Math.floor(x / 10), Math.floor(z / 10)) };
    D.FPRollout.stats.last = null;
  });
  afterEach(() => { D.FPRollout.clear(); D.Crash.clear(); });

  it('is loaded right after machinery.js and driven only in the tank view', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /js\/fp\/machinery\.js"><\/script>\s*<script src="js\/fp\/rollout\.js">/);
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'fp', 'view.js'), 'utf8');
    assert.match(src, /D\.FPRollout && me && !cmd && !st\.flight\) D\.FPRollout\.frame/);
    assert.match(src, /v\.drive && v\.drive\.transit !== true\) list\.push/);
  });

  for (const type of ['lightFactory', 'heavyFactory']) {
    it(`opens the ${type} gate wide enough for all it builds and shuts it as it was`, () => {
      const b = factory(type);
      frame();
      const shut = worn(b);
      for (const kind of D.config.buildings[type].produces) {
        const u = D.Economy.spawnUnit(game, b, kind);
        frame();
        const R = D.FPRollout.trip(u), G = D.FPRollout.gate(b.id);
        assert.ok(R && G, kind + ': ' + D.FPRollout.stats.last);
        const S = D.FPRollout.SIZE[kind];
        assert.ok(meets(body(b).children.map((o, i) => new THREE.Mesh(shut[i], o.material)).map((m) => (m.position.copy(G.v.obj.position), m)), 0.3, 2, G.H.z - 2));
        for (const x of [-S[0], 0.3, S[0]]) for (const y of [1.0, 2.2, 0.8 + S[3]]) assert.ok(!meets(body(b).children, x, y, G.H.back + 0.5), `${kind} way blocked at ${x},${y}`);
        const mats = new Set(body(b).children.map((o) => o.material));
        for (const o of G.grp.children) assert.ok(mats.has(o.material), 'no new material');
        let px = R.m.x, pz = R.m.z, ph = R.m.heading, most = 0;
        assert.ok(pz - R.cz < G.H.z, 'starts inside');
        run(14, () => {
          const s = units.get(u.id).drive;
          const d = Math.hypot(s.x - px, s.z - pz);
          assert.ok(d < 1.2, 'no snapping');
          if (d > 0.02 && D.FPRollout.has(u)) {
            const side = Math.abs(-(s.x - px) * Math.sin(s.heading) + (s.z - pz) * Math.cos(s.heading));
            assert.ok(side < 0.02 + d * 0.05, 'no sliding');
          }
          if (s.z - R.cz - S[2] < G.H.z && s.z - R.cz + S[1] > G.H.z - 0.3) assert.ok(G.lift > S[3], 'shutter clear of the roof');
          assert.ok(Math.abs(D.FPFrame.angleDiff(ph, s.heading)) < 0.2);
          most = Math.max(most, G.open);
          px = s.x; pz = s.z; ph = s.heading;
        });
        assert.equal(most, 1);
        assert.ok(!D.FPRollout.has(u) && !D.FPRollout.gate(b.id));
        assert.ok(Math.hypot(px - u.x * 10, pz - u.y * 10) < 4, 'rejoined');
        assert.deepEqual(worn(b).map((g) => g.uuid), shut.map((g) => g.uuid));
        assert.ok(!G.v.obj.children.some((c) => c.name === 'rollout'));
        assert.ok(puffs > 3);
        game.units = game.units.filter((o) => o !== u); units.delete(u.id);
        frame();
      }
    });
  }

  it('leaves vehicles that were there on entering alone', () => {
    const b = factory('heavyFactory');
    const u = D.Economy.spawnUnit(game, b, 'combatTank');
    frame();
    assert.ok(!D.FPRollout.has(u));
    assert.ok(Math.hypot(units.get(u.id).drive.x - u.x * 10, units.get(u.id).drive.z - u.y * 10) < 1);
  });

  it('neither blocks nor moves anything while on its way', () => {
    const b = factory('heavyFactory');
    frame();
    const u = D.Economy.spawnUnit(game, b, 'combatTank');
    const x = u.x, y = u.y, hp = me.hp;
    run(1);
    assert.ok(D.FPRollout.has(u) && D.Crash.shown(u));
    me.x = x + 0.2; me.y = y; // the commander sits on the spawn point
    run(0.5);
    assert.equal(u.hp, u.hpMax); assert.equal(me.hp, hp);
    assert.ok(!D.Crash.take());
    assert.ok(Math.hypot(me.x - x - 0.2, me.y - y) < 0.01);
    run(14);
    assert.ok(!D.FPRollout.has(u));
    const s = units.get(u.id).drive;
    assert.ok(Math.hypot(s.x - me.x * 10, s.z - me.y * 10) > 3.5, 'parks clear of the commander');
  });

  it('parks beside vehicles already standing before the gate', () => {
    const b = factory('heavyFactory');
    frame();
    let out = 0;
    for (let i = 0; i < 3; i++) {
      const u = D.Economy.spawnUnit(game, b, 'combatTank');
      frame();
      if (D.FPRollout.has(u)) out++;
      run(14);
      assert.equal(D.FPRollout.busy(), 0);
    }
    assert.ok(out >= 2, 'drove out: ' + out + ' ' + JSON.stringify(D.FPRollout.stats.skipped));
  });

  it('hands over under way on a long drive', () => {
    const b = factory('heavyFactory');
    frame();
    const u = D.Economy.spawnUnit(game, b, 'combatTank');
    D.Orders.issue(game, [u.id], { type: 'move', x: 45, y: 75 });
    frame();
    assert.ok(D.FPRollout.has(u));
    let last = null;
    run(12, () => {
      const s = units.get(u.id).drive;
      if (last) assert.ok(Math.hypot(s.x - last[0], s.z - last[1]) < 1.5);
      last = [s.x, s.z];
    });
    assert.ok(!D.FPRollout.has(u));
    assert.ok(Math.hypot(last[0] - u.x * 10, last[1] - u.y * 10) < 8);
  });

  it('keeps its hull in place when a unit far ahead is drawn back to it', () => {
    game.map.tiles.fill(D.config.terrain.ROCK);
    const b = factory('heavyFactory', 40, 45);
    me.x = 46; me.y = 51; env.eye = { x: 460, z: 510 };
    frame();
    const u = D.Economy.spawnUnit(game, b, 'combatTank');
    D.Orders.issue(game, [u.id], { type: 'move', x: 41, y: 80 });
    frame();
    assert.ok(D.FPRollout.has(u), String(D.FPRollout.stats.last));
    let last = null, gap = 0;
    run(10, () => {
      const s = units.get(u.id).drive;
      if (last) assert.ok(Math.hypot(s.x - last[0], s.z - last[1]) < 1.6, 'no snapping');
      gap = Math.max(gap, Math.hypot(s.x - u.x * 10, s.z - u.y * 10));
      last = [s.x, s.z];
    });
    assert.ok(gap > 20);
    assert.ok(!units.get(u.id).drive.transit);
    assert.ok(Math.hypot(last[0] - u.x * 10, last[1] - u.y * 10) < 8);
  });

  it('lifts the rail at the foot of the shutter with it', () => {
    const b = factory('lightFactory');
    frame();
    D.Economy.spawnUnit(game, b, 'trike');
    run(1.6);
    const G = D.FPRollout.gate(b.id);
    assert.ok(G && G.open === 1);
    assert.ok(!meets(body(b).children, 0.3, 0.92, G.H.z - 0.2), 'nothing left across the sill');
    let low = Infinity;
    for (let i = 1; i < G.rest.length; i += 3) if (G.rest[i + 1] > G.H.z + 0.52) low = Math.min(low, G.rest[i]);
    assert.ok(low < 0.9);
  });

  it('lets go when hit or taken over', () => {
    const b = factory('heavyFactory');
    frame();
    const u = D.Economy.spawnUnit(game, b, 'combatTank');
    run(1.5);
    u.hp -= 10;
    run(5);
    assert.ok(!D.FPRollout.has(u));
    assert.equal(D.FPRollout.stats.last, 'hit');
    run(4);
    const w = D.Economy.spawnUnit(game, b, 'combatTank');
    run(1);
    assert.ok(D.FPRollout.has(w), String(D.FPRollout.stats.last));
    assert.ok(D.Pilot.transfer(game, me, w));
    me = w;
    assert.ok(!D.FPRollout.has(w));
    frame();
    assert.equal(D.FPRollout.stats.last, 'taken');
    run(4);
    assert.equal(D.FPRollout.busy(), 0);
  });

  it('squeezes out of the hemmed-in light factory of the mass armies base', () => {
    const b = game.buildings.find((o) => o.type === 'lightFactory' && o.owner === 'player');
    const obj = D.FPModels.building(b.type, 'player', b.tileW, b.tileH);
    obj.position.set((b.tileX + b.tileW / 2) * 10, -0.3, (b.tileY + b.tileH / 2) * 10);
    scene.add(obj);
    buildings.set(b.id, { obj, id: b.id, info: obj.userData, shadow: true, parts: D.FPModels.parts(obj), dress: null });
    me.x = b.tileX + 3; me.y = b.tileY + 7;
    env.eye = { x: me.x * 10, z: me.y * 10 };
    frame();
    const u = D.Economy.spawnUnit(game, b, 'quad');
    frame();
    assert.ok(D.FPRollout.has(u), String(D.FPRollout.stats.last));
    run(12);
    assert.equal(D.FPRollout.stats.last, 'arrived');
  });

  it('falls back when the way is shut, the spawn is elsewhere, the factory is hurt or the gate is busy', () => {
    const b = factory('heavyFactory');
    frame();
    const a = D.Economy.spawnUnit(game, b, 'combatTank'), c = D.Economy.spawnUnit(game, b, 'combatTank');
    frame();
    assert.ok(D.FPRollout.has(a) && !D.FPRollout.has(c));
    assert.equal(D.FPRollout.stats.last, 'busy');
    D.FPRollout.gone(units.get(a.id)); game.units = [me]; units.delete(a.id); units.delete(c.id); run(4);
    const behind = D.Entities.createUnit(game, 'combatTank', 'player', 41.5, 59.5);
    frame();
    assert.ok(!D.FPRollout.has(behind)); assert.equal(D.FPRollout.stats.last, 'side');
    game.units = [me];
    b.hp = b.hpMax * 0.4;
    const hurt = D.Economy.spawnUnit(game, b, 'combatTank');
    frame();
    assert.ok(!D.FPRollout.has(hurt)); assert.equal(D.FPRollout.stats.last, 'damaged');
    b.hp = b.hpMax; game.units = [me];
    D.Entities.createBuilding(game, 'refinery', 'player', 40, 62, { complete: true });
    const shut = D.Entities.createUnit(game, 'combatTank', 'player', 43.6, 62.5);
    frame();
    assert.ok(!D.FPRollout.has(shut)); assert.equal(D.FPRollout.stats.last, 'blocked');
  });

  it('shuts the gate when the building is borrowed or falls, and stays out of multiplayer', () => {
    const b = factory('lightFactory');
    frame();
    const shut = worn(b).map((g) => g.uuid);
    const u = D.Economy.spawnUnit(game, b, 'trike');
    run(0.5);
    const obj = buildings.get(b.id).obj;
    new THREE.Group().add(obj);
    const G = D.FPRollout.gate(b.id);
    assert.ok(!G.grp.visible);
    for (const [o, orig] of G.v.dress.swap) assert.equal(o.geometry, orig);
    scene.add(obj);
    assert.ok(G.grp.visible);
    run(10);
    assert.deepEqual(worn(b).map((g) => g.uuid), shut);
    assert.ok(!D.FPRollout.has(u));
    const w = D.Economy.spawnUnit(game, b, 'quad');
    run(0.5);
    assert.ok(D.FPRollout.gate(b.id));
    game.buildings = game.buildings.filter((o) => o !== b);
    frame();
    assert.ok(!D.FPRollout.gate(b.id));
    D.FPRollout.gone(units.get(w.id));
    assert.ok(Math.hypot(units.get(w.id).obj.position.x - w.x * 10, units.get(w.id).obj.position.z - w.y * 10) < 0.01);
    const c = factory('lightFactory', 30, 60);
    game.multiplayer = true;
    const m = D.Economy.spawnUnit(game, c, 'trike');
    frame();
    assert.ok(!D.FPRollout.has(m));
  });
});
