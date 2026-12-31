/* global Dune2 */
/**
 * More work ahead of need in the tank view, handed to js/fp/prelink.js: the gear of
 * harvesters, the shading of hulls, the doorways of factories and the plans of building
 * sites. Each is the same work that would otherwise be done at first sight, cut into
 * short slices. If it is needed sooner, the rest is done on the spot.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const REACH = 320; // meters
  const VARIANTS = 3; // fittings of one model, as in js/fp/dress.js
  const FOE_SITES = 3; // types of building expected of an enemy yard
  const BATTLE = 30; // vehicles in sight, beyond which little is done on spec
  const SPEC = 700; // rank from which work is on spec
  const BAKE = 3; // ms a frame for ground bakes still under way
  const done = new Set();
  const stats = { chores: 0, sites: 0, gear: 0, gates: 0, hulls: 0, failed: 0 };
  const isVehicle = (t) => !!(D.FPWW1 && D.FPWW1.has && D.FPWW1.has(t));
  const nation = (o) => (D.FPWW1.nationOf ? D.FPWW1.nationOf(o) : o);

  /** Carry on with the bakes of ruts, craters and burns that the view has asked for. True once all are done. */
  function prepareBakes(ms = BAKE) {
    const end = performance.now() + ms;
    for (const m of [D.FPRuts, D.FPCraters, D.FPBurnGround]) {
      if (!m || !m.prepareSlice) continue;
      const left = end - performance.now();
      if (left <= 0) return false;
      if (!m.prepareSlice(left)) return false;
    }
    return true;
  }

  /** Gear and shading of one model of vehicle. */
  function vehicle(THREE, type, owner, piloted, ms) {
    const M = D.FPModels, key = nation(owner) + ':' + type + (piloted ? ':p' : '');
    if (!piloted && type === 'harvester' && D.FPNewModels) D.FPNewModels.waive(type, owner);
    if (!M.hasUnit(type, owner, piloted)) { M.prepareUnit(type, owner, piloted, ms); return false; }
    let obj = models.get(key);
    if (!obj) models.set(key, (obj = M.unit(type, owner, piloted)));
    if (D.FPHullForm && D.FPHullForm.prepare && !D.FPHullForm.prepare(obj, THREE, ms)) return false;
    if (!piloted && type === 'harvester' && D.FPGather && D.FPGather.prepare && !D.FPGather.prepare(THREE, obj, ms)) return false;
    if (D.FPLightKit && !D.FPLightKit.prepare(THREE, obj, ms)) return false;
    if (D.FPTankKit && !D.FPTankKit.prepare(THREE, obj, ms)) return false;
    models.delete(key);
    stats.hulls++;
    if (type === 'harvester') stats.gear++;
    return true;
  }
  const models = new Map();

  function site(THREE, type, owner, id, ms) {
    const M = D.FPModels, def = D.config.buildings[type], key = 'b:' + owner + ':' + type;
    let obj = models.get(key);
    if (!obj) {
      obj = M.building(type, owner, def.tileW, def.tileH);
      models.set(key, obj);
      return false; // the model is enough for one frame
    }
    if (!D.FPSite.prepare(THREE, obj, type, ms)) return false;
    const B = D.FPBuildSite;
    if (!B || !B.prepare || B.off) return true;
    if (id === null) return B.prepare(THREE, obj, type, null, ms);
    const Dr = D.FPDress;
    if (!Dr || !Dr.ahead || Dr.off) return true;
    const b = { id, type, owner, tileW: def.tileW, tileH: def.tileH };
    const V = Dr.ahead(THREE, b, ms);
    if (V === undefined) return false;
    return !V || B.prepare(THREE, obj, type, V, ms);
  }

  /** Add chores to the list of js/fp/prelink.js. `add(rank, fn)` takes a lower rank first. */
  function chores(THREE, S, cam, add) {
    const M = D.FPModels, game = S.game;
    if (!M || !M.unit || !M.building || !M.hasUnit || !M.prepareUnit || !D.FPWW1 || !D.FPWW1.has) return;
    const seen = new Set();
    const chore = (key, rank, fn) => {
      if (done.has(key) || seen.has(key)) return;
      seen.add(key);
      add(rank, (ms) => {
        let over = true;
        try { over = fn(ms); } catch (e) { over = true; stats.failed++; }
        if (over) { done.add(key); stats.chores++; }
        return over;
      }, true);
    };
    const want = (type, owner, rank) => {
      if (isVehicle(type)) chore('u:' + owner + ':' + type, rank, (ms) => vehicle(THREE, type, owner, false, ms));
    };
    const me = D.Game && D.Game.me ? D.Game.me(game) : null;
    const yards = new Map();
    const F = D.FPFrame, cx = F.toMapX(cam.x), cy = F.toMapY(cam.z);
    const R = D.FPRollout;
    if (D.FPUsed) try { D.FPUsed.know(game); } catch (e) { /* the old fittings stay */ }
    const used = (type, owner, id) => { try { return D.FPUsed ? D.FPUsed.key({ type, owner, id }, id % VARIANTS) : id % VARIANTS; } catch (e) { return id % VARIANTS; } };

    for (const b of game.buildings || []) {
      if (b.hp <= 0) continue;
      const d = Math.hypot(b.tileX - cx, b.tileY - cy) * F.TILE;
      if (b.type === 'constructionYard' && b.buildProgress >= 1 && (b.owner === me || d < REACH)) yards.set(b.owner, Math.min(d, yards.get(b.owner) || Infinity));
      for (const q of b.buildQueue || []) want(q.type, b.owner, 30 + d * 0.1);
      if (b.type === 'refinery' && b.buildProgress < 1) want('harvester', b.owner, 40);
      const v = S.buildings && S.buildings.get(b.id);
      if (b.type === 'refinery' && d < REACH && D.FPUnload) chore('unload:' + b.owner + ':' + ((b.id * 7 + 1) % VARIANTS), 35, (ms) => D.FPUnload.prepare(THREE, b, ms));
      if (!v || !v.obj || d > REACH) continue;
      if (R && R.due && R.due(b, v)) {
        add(b.buildQueue && b.buildQueue.length ? 20 : 300 + d, (ms) => {
          const over = R.prepare(b, v, ms);
          if (over) stats.gates++;
          return over;
        });
      }
      if (b.buildProgress < 1 && b.type !== 'concrete' && D.FPSite && D.FPSite.prepare) {
        chore('s:' + b.owner + ':' + b.type, 45, (ms) => (site(THREE, b.type, b.owner, null, ms) ? (stats.sites++, true) : false));
        chore('s:' + b.owner + ':' + b.type + ':' + used(b.type, b.owner, b.id), 46, (ms) => site(THREE, b.type, b.owner, b.id, ms));
      }
    }

    let crowd = 0;
    for (const u of game.units || []) {
      if (u.hp <= 0 || u.pilot || !isVehicle(u.type)) continue;
      const v = S.units && S.units.get(u.id);
      if (v && v.driven) continue;
      const seenNow = v && v.obj && v.obj.visible;
      if (seenNow) crowd++;
      if (seenNow && (u.type !== 'harvester' || v.gather !== undefined)) continue;
      const d = Math.hypot(u.x - cx, u.y - cy) * F.TILE;
      if (seenNow) want(u.type, u.owner, 25);
      else if (u.type === 'harvester') want(u.type, u.owner, 60 + d * 0.2);
      else if (M.hasUnit(u.type, u.owner, false) && !(D.FPNewModels && D.FPNewModels.owes(u.type, u.owner))) want(u.type, u.owner, 710 + d * 0.01);
    }
    for (const b of game.buildings || []) {
      const def = D.config.buildings && D.config.buildings[b.type];
      if (b.hp > 0 && def && def.produces && def.produces.includes('harvester')) want('harvester', b.owner, 705);
    }

    if (!D.FPSite || !D.FPSite.prepare || !D.Economy || !D.Economy.hasTech || !yards.size) return;
    const E = D.Economy, defs = D.config.buildings;
    const order = [...new Set(((D.config.ai && D.config.ai.buildOrder) || []).concat(Object.keys(defs)))];
    const next = D.Entities && D.Entities.peekNextId ? D.Entities.peekNextId() : 1;
    for (const [owner, d] of yards) {
      const base = owner === me ? 720 : 780 + d * 0.2; // after the wrecks and ruins of prelink.js
      const most = owner !== me || crowd > BATTLE ? FOE_SITES : Infinity;
      let asked = 0;
      order.forEach((type, i) => {
        const def = defs[type];
        if (!def || !def.buildable || type === 'concrete' || !E.hasTech(game, owner, def.requires)) return;
        if (D.Seats && D.Seats.allows && !D.Seats.allows(owner, def)) return;
        const cap = E.typeCap ? E.typeCap(def) : null;
        const placing = owner === me && game.placement && game.placement.type === type;
        if (cap != null && E.countBuildingsOfType(game, owner, type) >= cap) return;
        if (!placing && (asked >= most || (most < Infinity && E.countBuildingsOfType(game, owner, type) > 0))) return;
        asked++;
        const rank = base + i * 5 + (placing ? -base : 0);
        chore('s:' + owner + ':' + type, rank, (ms) => (site(THREE, type, owner, null, ms) ? (stats.sites++, true) : false));
        if (!placing && most < Infinity) return;
        for (let k = 0; k < VARIANTS; k++) {
          const id = next + k;
          chore('s:' + owner + ':' + type + ':' + used(type, owner, id), rank + (placing ? 1 + k : 300 + k * 60), (ms) => site(THREE, type, owner, id, ms));
        }
      });
    }
  }

  D.FPForesee = { stats, chores, prepareBakes, vehicle, site, SPEC, forget() { models.clear(); } };
})(typeof window !== 'undefined' ? window : globalThis);
