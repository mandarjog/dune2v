/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  function multFor(weapon, kind) {
    if (kind === 'infantry') return weapon.vsI;
    if (kind === 'vehicle') return weapon.vsV;
    return weapon.vsB;
  }

  function rechargeEnabled() {
    return !!(D.config.features && D.config.features.recharge);
  }

  /** Ensure ammo fields exist when feature is on and weapon uses recharge. */
  function ensureMagazine(entity, wdef) {
    if (!entity || !entity.weapon || !wdef || !wdef.recharge) return false;
    // The commander's magazine is always in use.
    if (!rechargeEnabled() && !entity.pilot) return false;
    if (entity.weapon.ammoMax == null || entity.weapon.ammoMax <= 0) {
      const max =
        wdef.magazine != null
          ? wdef.magazine
          : (D.config.recharge && D.config.recharge.magazine) || 5;
      entity.weapon.ammoMax = max;
      if (entity.weapon.ammo == null) entity.weapon.ammo = max;
    }
    if (wdef.volley && entity.weapon.volleyLeft == null) {
      entity.weapon.volleyLeft = 0;
    }
    return true;
  }

  function volleySize(wdef) {
    if (!wdef || wdef.volley == null) return 0;
    return Math.max(1, wdef.volley | 0);
  }

  /** Passive magazine regen (full empty→full in regenSec). */
  function tickMagazine(entity, wdef, dt) {
    if (!ensureMagazine(entity, wdef)) return;
    const max = entity.weapon.ammoMax;
    if (entity.weapon.ammo >= max) {
      entity.weapon.ammo = max;
      return;
    }
    const fullSec = entity.pilot
      ? D.config.pilot.regenSec
      : (D.config.recharge && D.config.recharge.regenSec) != null
        ? D.config.recharge.regenSec
        : 20;
    const rate = max / Math.max(0.5, fullSec);
    entity.weapon.ammo = Math.min(max, (entity.weapon.ammo || 0) + rate * dt);
  }

  /**
   * Whole shots ready (matches UI floor display).
   * Volley weapons (tanks): start a pair only at `volley` ammo; finish the
   * second shot at 1. Turrets (no volley) still fire whenever floor >= 1.
   */
  function canExpendShot(entity, wdef) {
    if (!ensureMagazine(entity, wdef)) return true; // no magazine / feature off
    const n = Math.floor(entity.weapon.ammo || 0);
    const v = volleySize(wdef);
    if (!v || entity.pilot) return n >= 1;
    if ((entity.weapon.volleyLeft | 0) > 0) return n >= 1;
    return n >= v;
  }

  function expendShot(entity, wdef) {
    if (!ensureMagazine(entity, wdef)) return;
    // Spend one whole shot; keep fractional progress toward the next
    entity.weapon.ammo = Math.max(0, (entity.weapon.ammo || 0) - 1);
    const v = volleySize(wdef);
    if (!v) return;
    let left = entity.weapon.volleyLeft | 0;
    if (left <= 0) left = v;
    entity.weapon.volleyLeft = Math.max(0, left - 1);
  }

  /** Throttled "we are under attack" for the defender (SP + MP snapshots). */
  function noteUnderAttack(game, owner, target) {
    if (!game || !owner || !target) return;
    if (game.eliminated && game.eliminated[owner] != null) return;
    game._underAttackAt = game._underAttackAt || {};
    const last = game._underAttackAt[owner] || 0;
    // ~3s at 20 Hz — avoid spamming chat/flash every shell
    if (game.tick - last < 60) return;
    game._underAttackAt[owner] = game.tick;
    const x =
      target.tileW != null
        ? target.tileX + (target.tileW || 1) / 2
        : target.x;
    const y =
      target.tileW != null
        ? target.tileY + (target.tileH || 1) / 2
        : target.y;
    if (D.Game && D.Game.pushAlert) {
      D.Game.pushAlert(game, {
        seat: owner,
        kind: 'under_attack',
        text: 'We are under attack!',
        x,
        y,
      });
    }
    // SP: flash + sidebar; MP clients read alerts from net snapshots
    if (
      !game.multiplayer &&
      !game._serverSim &&
      D.Game.me(game) === owner &&
      typeof document !== 'undefined'
    ) {
      if (D.UI && D.UI.flashUnderAttack) D.UI.flashUnderAttack();
      if (D.UI && D.UI.appendSystemChat) {
        // Show on map chat HUD if present (may be hidden in SP)
        D.UI.setChatVisible && D.UI.setChatVisible(true);
        D.UI.appendSystemChat('We are under attack!', 'under_attack');
      }
      if (D.Game && D.Game.pushMessage) D.Game.pushMessage(game, 'We are under attack!');
    }
  }

  /** Hold off a unit's HP regeneration after it is hurt. */
  function noteHurt(target) {
    if (target.tileW != null) return;
    const def = D.config.units[target.type];
    if (def && def.regenDelaySec > 0) target.regenWait = def.regenDelaySec;
  }

  function applyDamage(game, target, weapon, attackerOwner) {
    const kind = D.Entities.targetKind(target);
    const armor = target.tileW != null ? 0 : (D.config.units[target.type]?.armor || 0);
    const mult = multFor(weapon, kind);
    const dmg = Math.max(1, Math.floor(weapon.damage * mult) - armor);
    target.hp -= dmg;
    noteHurt(target);
    if (
      attackerOwner &&
      target.owner &&
      attackerOwner !== target.owner &&
      target.hp > 0
    ) {
      noteUnderAttack(game, target.owner, target);
    } else if (
      attackerOwner &&
      target.owner &&
      attackerOwner !== target.owner &&
      target.hp <= 0
    ) {
      // Still ping once when something dies under fire
      noteUnderAttack(game, target.owner, target);
    }
    if (target.hp <= 0) {
      target.hp = 0;
      D.Combat.kill(game, target, attackerOwner);
    }
    if (D.AI && D.AI.noteHit && target.tileW != null && attackerOwner && attackerOwner !== target.owner) D.AI.noteHit(game, target);
    // AI memory: building damaged
    if (target.tileW != null && target.owner === 'enemy' && attackerOwner === 'player') {
      game.ai.memory.lastAttackedBuilding = {
        x: target.tileX + target.tileW / 2,
        y: target.tileY + target.tileH / 2,
        t: game.tick,
      };
    }
    if (target.tileW != null && target.owner === 'player' && attackerOwner === 'enemy') {
      game.ai.memory.playerAttackedAt = {
        x: target.tileX + target.tileW / 2,
        y: target.tileY + target.tileH / 2,
        t: game.tick,
      };
    }
  }

  function tracerColor(owner) {
    return D.Seats && D.Seats.tracer
      ? D.Seats.tracer(owner)
      : owner === 'player'
        ? '#9cf'
        : '#f96';
  }

  /**
   * An aimed hit on one part of a vehicle. Two on the tracks cripple them and
   * two in the crew compartment destroy it. Returns what happened, if notable.
   */
  function applyPartHit(game, target, weapon, owner, part) {
    const def = target.tileW == null && D.config.units[target.type];
    if (!part || !def || def.kind !== 'vehicle' || (part !== 'track' && part !== 'crew')) {
      applyDamage(game, target, weapon, owner);
      return part === 'stray' && target.hp > 0 ? 'stray' : null;
    }
    const key = part === 'track' ? 'trackHits' : 'critHits';
    const n = (target[key] = (target[key] || 0) + 1);
    if (part === 'crew' && n >= 2) {
      target.hp = 0;
      D.Combat.kill(game, target, owner);
      return 'wrecked';
    }
    if (part === 'track' && n === 2) target.path = [];
    applyDamage(game, target, weapon, owner);
    if (target.hp <= 0) return null;
    if (part === 'crew') return 'critical';
    return n === 1 ? 'track' : n === 2 ? 'disabled' : null;
  }

  function fireHitscan(game, attacker, target, weapon, part) {
    const hit = applyPartHit(game, target, weapon, attacker.owner, part);
    game.fx = game.fx || [];
    const tc =
      target.tileW != null
        ? D.Entities.buildingCenter(target)
        : { x: target.x, y: target.y };
    const from =
      attacker.tileW != null
        ? D.Entities.buildingCenter(attacker)
        : { x: attacker.x, y: attacker.y };
    const special = !!(attacker.type && D.config.units[attacker.type]?.special);
    game.fx.push({
      type: 'tracer',
      src: attacker.id,
      wk: weapon.kind,
      x0: from.x,
      y0: from.y,
      x1: tc.x,
      y1: tc.y,
      partHit: hit || undefined,
      // Saboteurs / specials: longer brighter beam so fire is obvious
      life: special ? 0.22 : 0.14,
      wide: special,
      color: tracerColor(attacker.owner),
      owner: attacker.owner,
    });
    game.fx.push({
      type: 'muzzle',
      src: attacker.id,
      wk: weapon.kind,
      x: from.x,
      y: from.y,
      life: special ? 0.16 : 0.1,
      r: special ? 0.28 : 0.18,
      owner: attacker.owner,
      color: tracerColor(attacker.owner),
    });
  }

  function fireHitscanGround(game, attacker, wx, wy, weapon) {
    game.fx = game.fx || [];
    const from =
      attacker.tileW != null
        ? D.Entities.buildingCenter(attacker)
        : { x: attacker.x, y: attacker.y };
    game.fx.push({
      type: 'tracer',
      src: attacker.id,
      wk: weapon.kind,
      x0: from.x,
      y0: from.y,
      x1: wx,
      y1: wy,
      life: 0.14,
      color: tracerColor(attacker.owner),
      owner: attacker.owner,
    });
    game.fx.push({
      type: 'muzzle',
      src: attacker.id,
      wk: weapon.kind,
      x: from.x,
      y: from.y,
      life: 0.1,
      r: 0.18,
      owner: attacker.owner,
      color: tracerColor(attacker.owner),
    });
    game.fx.push({ type: 'explode', x: wx, y: wy, life: 0.18, r: 0.3, wk: weapon.kind, impact: true });
    // Tiny splash so ground fire can still tag units at the aim point
    splashAt(game, wx, wy, weapon, attacker.owner, 0.85);
  }

  function splashAt(game, x, y, weapon, owner, radius) {
    if (!weapon) return;
    radius = radius != null ? radius : 0.75;
    for (const o of game.units) {
      if (o.owner === owner || o.hp <= 0) continue;
      if (Math.hypot(o.x - x, o.y - y) <= radius) {
        applyDamage(game, o, weapon, owner);
      }
    }
    for (const b of game.buildings) {
      if (b.owner === owner || b.hp <= 0 || b.type === 'concrete') continue;
      const c = D.Entities.buildingCenter(b);
      if (Math.hypot(c.x - x, c.y - y) <= radius + 0.4) {
        applyDamage(game, b, weapon, owner);
      }
    }
  }

  function fireProjectile(game, attacker, target, weapon, ground) {
    const from =
      attacker.tileW != null
        ? D.Entities.buildingCenter(attacker)
        : { x: attacker.x, y: attacker.y };
    let tc;
    if (ground && ground.x != null) {
      tc = { x: ground.x, y: ground.y };
    } else if (target) {
      tc =
        target.tileW != null
          ? D.Entities.buildingCenter(target)
          : { x: target.x, y: target.y };
    } else {
      return;
    }
    // Structure guns (gun turret + long range tower) and siege shells need long on-screen travel
    const isStructureGun = attacker.tileW != null && !!(weapon && weapon.projectile);
    const isSiege = attacker.type === 'siegeTank';
    const isLrt = attacker.type === 'longRangeTower';
    const base = D.config.projectileSpeed || 8;
    let speed = base;
    if (isLrt) speed = base * 0.45; // long arc — must be readable across 10 tiles
    else if (isStructureGun) speed = base * 0.7;
    else if (isSiege) speed = base * 0.55;
    game.projectiles.push({
      id: D.Entities.nextFxId ? D.Entities.nextFxId() : D.Entities.nextId(),
      src: attacker.id,
      x: from.x,
      y: from.y,
      tx: tc.x,
      ty: tc.y,
      targetId: target && target.id != null ? target.id : null,
      ground: !!(ground && ground.x != null),
      speed,
      weapon,
      owner: attacker.owner,
      life: isLrt || isSiege ? 4.5 : 3,
      kind: 'shell',
      fromTurret: isStructureGun,
      heavy: isLrt || isSiege,
    });
    // Muzzle flash so fire is obvious even between net snapshots
    game.fx = game.fx || [];
    game.fx.push({
      type: 'muzzle',
      src: attacker.id,
      wk: weapon.kind,
      x: from.x,
      y: from.y,
      life: isLrt || isSiege ? 0.2 : 0.12,
      r: isLrt ? 0.45 : isSiege ? 0.4 : isStructureGun ? 0.35 : 0.22,
      owner: attacker.owner,
      color: tracerColor(attacker.owner),
    });
  }

  /**
   * Uniform grid over game.units for nearest-hostile queries. It is only live
   * inside beginScan/endScan, phases in which no unit moves or spawns. Units
   * may die meanwhile: hp is read live. Ties go to the lowest array index, so
   * the result equals a linear scan.
   */
  const CELL = 4;
  const scan = {
    game: null, built: false, list: [], n: 0, w: 0, h: 0,
    xs: new Float64Array(0), ys: new Float64Array(0), next: new Int32Array(0),
    head: new Int32Array(0), sole: [],
    blds: [], bxs: [], bys: [], boxes: new Map(),
  };

  /** Bounds of the centers of every building hostile to owner. */
  function hostileBox(owner) {
    let box = scan.boxes.get(owner);
    if (box) return box;
    box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (let i = 0; i < scan.blds.length; i++) {
      if (scan.blds[i].owner === owner) continue;
      const x = scan.bxs[i];
      const y = scan.bys[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        box = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
        break;
      }
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
    }
    scan.boxes.set(owner, box);
    return box;
  }

  function cellOf(v, size) {
    const k = Math.floor(v / CELL);
    return k < 0 ? 0 : k >= size ? size - 1 : k;
  }

  function buildScan(game) {
    const units = game.units;
    const n = units.length;
    const w = Math.max(1, Math.ceil((game.map.width || 96) / CELL));
    const h = Math.max(1, Math.ceil((game.map.height || 96) / CELL));
    if (scan.xs.length < n) {
      scan.xs = new Float64Array(n * 2);
      scan.ys = new Float64Array(n * 2);
      scan.next = new Int32Array(n * 2);
    }
    if (scan.head.length < w * h) scan.head = new Int32Array(w * h);
    scan.head.fill(-1, 0, w * h);
    scan.sole.length = 0;
    scan.w = w;
    scan.h = h;
    scan.n = n;
    scan.list.length = n;
    for (let i = 0; i < n; i++) {
      const o = units[i];
      if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) {
        scan.game = null;
        return false;
      }
      scan.list[i] = o;
      scan.xs[i] = o.x;
      scan.ys[i] = o.y;
      const k = cellOf(o.y, h) * w + cellOf(o.x, w);
      if (scan.head[k] < 0) scan.sole[k] = o.owner;
      else if (scan.sole[k] !== o.owner) scan.sole[k] = null;
      scan.next[i] = scan.head[k];
      scan.head[k] = i;
    }
    scan.blds.length = scan.bxs.length = scan.bys.length = 0;
    scan.boxes.clear();
    for (const b of game.buildings) {
      if (b.type === 'concrete') continue;
      scan.blds.push(b);
      scan.bxs.push(b.tileX + b.tileW / 2);
      scan.bys.push(b.tileY + b.tileH / 2);
    }
    scan.built = true;
    return true;
  }

  /** Nearest visible hostile unit in the grid, or undefined when no grid applies. */
  let scanD = 0;
  function scanNearest(game, owner, x, y, minR, bestD) {
    if (scan.game !== game || owner == null) return undefined;
    if (!(bestD >= 0 && bestD < 64) || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    if (!scan.built && !buildScan(game)) return undefined;
    const { w, h, xs, ys, next, head, sole, list } = scan;
    const r = bestD + 0.01;
    const x0 = cellOf(x - r, w);
    const x1 = cellOf(x + r, w);
    const y0 = cellOf(y - r, h);
    const y1 = cellOf(y + r, h);
    let best = -1;
    let reach = r;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const k = cy * w + cx;
        let i = head[k];
        if (i < 0 || sole[k] === owner) continue;
        for (; i >= 0; i = next[i]) {
          const dx = x - xs[i];
          if (dx > reach || dx < -reach) continue;
          const dy = y - ys[i];
          if (dy > reach || dy < -reach) continue;
          const d = Math.hypot(dx, dy);
          if (d < minR || d > bestD) continue;
          if (d === bestD && (best < 0 || i > best)) continue;
          const o = list[i];
          if (o.owner === owner || o.hp <= 0) continue;
          if (!D.Combat.canSee(game, owner, o.x, o.y)) continue;
          bestD = d;
          reach = d + 0.01;
          best = i;
        }
      }
    }
    scanD = bestD;
    return best < 0 ? null : list[best];
  }

  D.Combat = {
    noteHurt,

    /** Open a phase of many target queries in which units stay put. */
    beginScan(game) {
      scan.game = game.map && game.units && game.units.length >= 48 ? game : null;
      scan.built = false;
    },

    endScan() {
      scan.game = null;
    },

    /** True if distance is within weapon band (respects minRange for artillery). */
    inWeaponRange(weapon, dist) {
      if (!weapon) return false;
      if (dist > weapon.range) return false;
      const minR = weapon.minRange != null ? weapon.minRange : 0;
      if (minR > 0 && dist < minR) return false;
      return true;
    },

    /** Whether this unit could fire right now. */
    weaponReady(u) {
      const def = u && D.config.units[u.type];
      if (!def || !def.weapon || !u.weapon) return false;
      return u.weapon.cooldownLeft <= 0 && canExpendShot(u, def.weapon);
    },

    manualCooldown(w) {
      const c = w.cooldown * D.config.pilot.cooldownScale;
      // Magazine weapons can empty their shells in one quick burst.
      return w.recharge ? Math.min(c, D.config.pilot.shotInterval) : c;
    },

    /** True once a vehicle's tracks have been shot away. */
    isImmobile(u) {
      return u.trackHits >= 2;
    },

    /**
     * One player-triggered shot with the commander's faster weapon.
     * part ('track' or 'crew') is where the shot was aimed on a vehicle.
     */
    fireManual(game, u, target, x, y, part) {
      const def = D.config.units[u.type];
      let w = def && def.weapon;
      if (!w || !u.weapon) return { ok: false, reason: 'unarmed' };
      const own = D.config.pilot.byType && D.config.pilot.byType[u.type];
      if (own && own.damage != null) w = Object.assign({}, w, { damage: own.damage });
      if (u.weapon.cooldownLeft > 0) return { ok: false, reason: 'cooldown' };
      if (!canExpendShot(u, w)) return { ok: false, reason: 'ammo' };
      if (w.projectile) {
        if (target) {
          fireProjectile(game, u, target, w);
          if (part) {
            const p = game.projectiles[game.projectiles.length - 1];
            if (p && p.src === u.id) p.part = part;
          }
        } else fireProjectile(game, u, null, w, { x, y });
      } else if (target) fireHitscan(game, u, target, w, part);
      else fireHitscanGround(game, u, x, y, w);
      u.weapon.cooldownLeft = D.Combat.manualCooldown(w);
      expendShot(u, w);
      if (u.pilot) u.pilot.regenWait = D.config.pilot.regenDelay;
      return { ok: true, targetId: target ? target.id : null, x, y };
    },

    resolveTarget(game, u) {
      // Explicit attack target
      if (u.order && u.order.type === 'attack') {
        const t = D.Entities.getById(game, u.order.targetId);
        if (t && t.hp > 0) return t;
      }
      // Attack-ground: do not auto-acquire — combat tick fires at order.x/y
      if (u.order && u.order.type === 'attack-ground') {
        return null;
      }
      // Attack-move: acquire in *sight* (may be beyond weapon range → path closer)
      if (u.order && u.order.type === 'attack-move') {
        return D.Combat.findHostileInRadius(game, u, null);
      }
      // Non-combat orders: never free-fire
      if (u.order) {
        const t = u.order.type;
        if (t === 'harvest' || t === 'deploy') return null;
        // follow: same as plain move — weapon-range auto-fire only (no chase)
      }
      // Idle / stop / plain move / follow: auto-fire only at hostiles already in
      // *weapon range* (orders.autoAcquire turns idle LOS contacts into attack).
      return D.Combat.findHostileInRadius(game, u, 'weapon');
    },

    /**
     * Nearest hostile in radius.
     * @param {'weapon'|null} mode  'weapon' = use weapon.range (+ minRange); null = use sight
     */
    findHostileInRadius(game, u, mode) {
      const def = D.config.units[u.type];
      if (!def) return null;
      let radius;
      let minR = 0;
      if (mode === 'weapon') {
        if (!def.weapon) return null;
        radius = def.weapon.range;
        minR = def.weapon.minRange != null ? def.weapon.minRange : 0;
      } else {
        radius = def.sight != null ? def.sight : 3;
      }
      let best = null;
      let bestD = radius + 0.01;
      // Reject far candidates on one axis before the costlier hypot and sight checks.
      const units = game.units;
      const owner = u.owner;
      const ux = u.x;
      const uy = u.y;
      let reach = bestD + 0.01;
      const n = units.length;
      if (scan.game === game) {
        const near = scanNearest(game, owner, ux, uy, minR, bestD);
        if (near !== undefined) {
          best = near;
          bestD = scanD;
          reach = bestD + 0.01;
          const box = hostileBox(owner);
          if (ux < box.x0 - reach || ux > box.x1 + reach || uy < box.y0 - reach || uy > box.y1 + reach) {
            return best;
          }
          for (let i = 0; i < scan.blds.length; i++) {
            const dx = ux - scan.bxs[i];
            if (dx > reach || dx < -reach) continue;
            const dy = uy - scan.bys[i];
            if (dy > reach || dy < -reach) continue;
            const b = scan.blds[i];
            if (b.owner === owner || b.hp <= 0) continue;
            const d = Math.hypot(dx, dy);
            if (d < minR || d >= bestD) continue;
            if (!D.Combat.canSee(game, owner, scan.bxs[i], scan.bys[i])) continue;
            bestD = d;
            reach = d + 0.01;
            best = b;
          }
          return best;
        }
      }
      for (let i = 0; i < n; i++) {
        const o = units[i];
        const dx = ux - o.x;
        if (dx > reach || dx < -reach) continue;
        const dy = uy - o.y;
        if (dy > reach || dy < -reach) continue;
        if (o.owner === owner || o.hp <= 0) continue;
        const d = Math.hypot(dx, dy);
        if (d < minR || d >= bestD) continue;
        if (!D.Combat.canSee(game, owner, o.x, o.y)) continue;
        bestD = d;
        reach = d + 0.01;
        best = o;
      }
      const buildings = game.buildings;
      for (let i = 0, n = buildings.length; i < n; i++) {
        const b = buildings[i];
        const cx = b.tileX + b.tileW / 2;
        const dx = ux - cx;
        if (dx > reach || dx < -reach) continue;
        const cy = b.tileY + b.tileH / 2;
        const dy = uy - cy;
        if (dy > reach || dy < -reach) continue;
        if (b.owner === owner || b.hp <= 0 || b.type === 'concrete') continue;
        const d = Math.hypot(dx, dy);
        if (d < minR || d >= bestD) continue;
        if (!D.Combat.canSee(game, owner, cx, cy)) continue;
        bestD = d;
        reach = d + 0.01;
        best = b;
      }
      return best;
    },

    /** @deprecated use findHostileInRadius */
    findHostileInSight(game, u) {
      return D.Combat.findHostileInRadius(game, u, null);
    },

    canSee(game, owner, x, y) {
      if (!D.config.features.fog) return true;
      return D.Map.isVisible(game, owner, Math.floor(x), Math.floor(y));
    },

    kill(game, target, killerOwner) {
      if (target.tileW != null) {
        const name = D.config.buildings[target.type]?.name || target.type;
        if (target.owner === 'player' || killerOwner === 'player') {
          D.Game.pushMessage(game, name + ' destroyed.');
        }
        // explosion fx
        const c = D.Entities.buildingCenter(target);
        game.fx = game.fx || [];
        game.fx.push({ type: 'explode', x: c.x, y: c.y, life: 0.4, r: 0.8, kill: 'building', owner: target.owner });
        D.Entities.removeBuilding(game, target);
        D.Economy.tickPower(game);
        D.Economy.recalcSpiceCap(game);
      } else {
        game.fx = game.fx || [];
        game.fx.push({
          type: 'explode',
          x: target.x,
          y: target.y,
          life: 0.25,
          r: 0.4,
          kill: D.Entities.targetKind(target),
          owner: target.owner,
        });
        D.Entities.removeUnit(game, target);
      }
    },

    tick(game, dt) {
      D.Combat.beginScan(game);
      try {
        D.Combat.tickAll(game, dt);
      } finally {
        D.Combat.endScan();
      }
    },

    tickAll(game, dt) {
      // units fire
      // Note: regenerate magazine *after* fire attempt so a 0.99→1.0 regen on the
      // same tick cannot fire while the UI still shows 0/5 (floor of 0.99).
      for (const u of game.units) {
        if (u.hp <= 0 || !u.weapon) continue;
        const def = D.config.units[u.type];
        if (!def || !def.weapon) continue;
        u.weapon.cooldownLeft = Math.max(0, u.weapon.cooldownLeft - dt);

        // Piloted vehicles fire only through fireManual.
        if (u.pilot) {
          if (u.pilot.regenWait > 0) u.pilot.regenWait = Math.max(0, u.pilot.regenWait - dt);
          else tickMagazine(u, def.weapon, dt);
          continue;
        }

        // Attack-ground: fire at a fixed map point (even if empty)
        if (u.order && u.order.type === 'attack-ground') {
          const gx = u.order.x;
          const gy = u.order.y;
          if (gx == null || gy == null) {
            tickMagazine(u, def.weapon, dt);
            continue;
          }
          const dist = Math.hypot(u.x - gx, u.y - gy);
          if (D.Combat.inWeaponRange(def.weapon, dist)) {
            u.facing = Math.atan2(gy - u.y, gx - u.x);
            u.path = [];
            if (u.weapon.cooldownLeft === 0 && canExpendShot(u, def.weapon)) {
              if (def.weapon.projectile) {
                fireProjectile(game, u, null, def.weapon, { x: gx, y: gy });
              } else {
                fireHitscanGround(game, u, gx, gy, def.weapon);
              }
              u.weapon.cooldownLeft = def.weapon.cooldown;
              expendShot(u, def.weapon);
            }
          }
          tickMagazine(u, def.weapon, dt);
          continue;
        }

        const target = D.Combat.resolveTarget(game, u);
        if (!target) {
          tickMagazine(u, def.weapon, dt);
          continue;
        }
        const tc =
          target.tileW != null
            ? D.Entities.buildingCenter(target)
            : { x: target.x, y: target.y };
        // FOW fire gate: must currently see target tile
        if (!D.Combat.canSee(game, u.owner, tc.x, tc.y)) {
          tickMagazine(u, def.weapon, dt);
          continue;
        }
        const dist = Math.hypot(u.x - tc.x, u.y - tc.y);
        if (D.Combat.inWeaponRange(def.weapon, dist)) {
          // Face the target so barrels / infantry aim match the shot
          u.facing = Math.atan2(tc.y - u.y, tc.x - u.x);
          // Only explicit "attack this id" holds position. Move / attack-move must
          // keep their path — clearing it every tick trapped armies in melees so
          // only units outside gun range obeyed a new group order (~1/3 moved).
          if (u.order && u.order.type === 'attack' && !u.order.post) {
            u.path = [];
          }
          if (u.weapon.cooldownLeft === 0 && canExpendShot(u, def.weapon)) {
            if (def.weapon.projectile) fireProjectile(game, u, target, def.weapon);
            else fireHitscan(game, u, target, def.weapon);
            u.weapon.cooldownLeft = def.weapon.cooldown;
            expendShot(u, def.weapon);
          }
        }
        tickMagazine(u, def.weapon, dt);
      }

      // turrets
      for (const b of game.buildings) {
        if (b.buildProgress < 1 || !b.weapon || b.hp <= 0) continue;
        const def = D.config.buildings[b.type];
        if (!def || !def.weapon) continue;
        const power = game.power[b.owner];
        if (power.ratio < 0.5) continue; // offline
        b.weapon.cooldownLeft = Math.max(0, b.weapon.cooldownLeft - dt);
        const c = D.Entities.buildingCenter(b);
        const minR = def.weapon.minRange != null ? def.weapon.minRange : 0;
        // find target in [minRange, range] — LRT ignores melee under the barrel
        let best = null;
        let bestD = def.weapon.range + 0.01;
        const near = scanNearest(game, b.owner, c.x, c.y, minR, bestD);
        if (near !== undefined) best = near;
        if (near === undefined) for (const o of game.units) {
          const dx = c.x - o.x;
          const dy = c.y - o.y;
          if (Math.abs(dx) > bestD + 0.01 || Math.abs(dy) > bestD + 0.01) continue;
          if (o.owner === b.owner || o.hp <= 0) continue;
          const d = Math.hypot(dx, dy);
          if (d < minR || d >= bestD) continue;
          if (!D.Combat.canSee(game, b.owner, o.x, o.y)) continue;
          bestD = d;
          best = o;
        }
        if (best) {
          const tc = { x: best.x, y: best.y };
          b._aimFacing = Math.atan2(tc.y - c.y, tc.x - c.x);
          if (b.weapon.cooldownLeft === 0 && canExpendShot(b, def.weapon)) {
            if (def.weapon.projectile) fireProjectile(game, b, best, def.weapon);
            else fireHitscan(game, b, best, def.weapon);
            b.weapon.cooldownLeft = def.weapon.cooldown;
            expendShot(b, def.weapon);
          }
        }
        tickMagazine(b, def.weapon, dt);
      }

      // projectiles
      for (let i = game.projectiles.length - 1; i >= 0; i--) {
        const p = game.projectiles[i];
        p.life -= dt;
        const target =
          p.targetId != null ? D.Entities.getById(game, p.targetId) : null;
        if (target && target.hp > 0 && !p.ground) {
          const tc =
            target.tileW != null
              ? D.Entities.buildingCenter(target)
              : { x: target.x, y: target.y };
          p.tx = tc.x;
          p.ty = tc.y;
        }
        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        const dist = Math.hypot(dx, dy);
        const step = p.speed * dt;
        if (dist <= step || p.life <= 0) {
          let hit = null;
          if (target && target.hp > 0 && !p.ground) {
            hit = applyPartHit(game, target, p.weapon, p.owner, p.part);
          } else if (p.ground) {
            splashAt(game, p.tx, p.ty, p.weapon, p.owner, p.heavy ? 1.1 : 0.8);
          }
          game.fx = game.fx || [];
          game.fx.push({
            type: 'explode',
            x: p.tx,
            y: p.ty,
            life: 0.15,
            r: 0.25,
            wk: 'shell',
            impact: true,
            heavy: !!p.heavy,
          });
          if (hit) game.fx[game.fx.length - 1].partHit = hit;
          game.projectiles.splice(i, 1);
        } else {
          p.x += (dx / dist) * step;
          p.y += (dy / dist) * step;
        }
      }

      // fx
      if (game.fx) {
        for (let i = game.fx.length - 1; i >= 0; i--) {
          game.fx[i].life -= dt;
          if (game.fx[i].life <= 0) game.fx.splice(i, 1);
        }
      }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
