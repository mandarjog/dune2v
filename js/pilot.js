/* global Dune2 */
/**
 * Direct vehicle control for the first-person view.
 * Pure simulation: the piloted unit keeps its normal speed, weapon and damage.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  D.config.pilot = Object.assign({ magazine: 8, regenSec: 8, cooldownScale: 0.4, shotInterval: 0.35, regenDelay: 1.2, hpScale: 3 }, D.config.pilot || {});

  const SQUAD_RADIUS = 6;
  const ESCORT_LEASH = 12;
  const BODY_RADIUS = 0.28;

  /** Turn rate (rad/s) and acceleration (tiles/s²) per vehicle class. */
  const HANDLING = {
    trike: { turn: 3.0, accel: 3.2 },
    quad: { turn: 2.6, accel: 2.6 },
    combatTank: { turn: 1.7, accel: 1.6 },
    siegeTank: { turn: 1.1, accel: 0.7 },
    harvester: { turn: 1.4, accel: 1.2 },
    mcv: { turn: 1.3, accel: 1.0 },
  };

  /** Collision radius in tiles (10 m per tile) and relative mass. */
  const BODY = {
    infantry: { r: 0.13, m: 0.2 },
    trooper: { r: 0.13, m: 0.2 },
    saboteur: { r: 0.08, m: 0.1 },
    trike: { r: 0.2, m: 1 },
    quad: { r: 0.25, m: 1.6 },
    combatTank: { r: 0.32, m: 4 },
    siegeTank: { r: 0.38, m: 6 },
    harvester: { r: 0.4, m: 6 },
    mcv: { r: 0.38, m: 5 },
  };
  const PHYSICS_RADIUS = 14;

  function body(u) {
    return BODY[u.type] || { r: 0.25, m: 2 };
  }

  function walkable(map, x, y) {
    return D.Map.isWalkable(map, Math.floor(x), Math.floor(y));
  }

  /** Formation slot behind and beside the pilot, in the pilot's frame. */
  function escortSlot(u, i) {
    const row = Math.floor(i / 4);
    const col = i % 4;
    const side = col % 2 ? 1 : -1;
    const lane = 1 + Math.floor(col / 2);
    const back = 1.3 + row * 1.1 + (lane - 1) * 0.5;
    const lat = side * (0.9 + lane * 0.75);
    const fx = Math.cos(u.facing);
    const fy = Math.sin(u.facing);
    // Right of facing in map space (y down) is (-fy, fx).
    return { x: u.x - fx * back - fy * lat, y: u.y - fy * back + fx * lat };
  }

  function handling(type) {
    return HANDLING[type] || { turn: 1.8, accel: 1.6 };
  }

  function wrapAngle(a) {
    return ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  }

  function center(e) {
    return e.tileW != null ? D.Entities.buildingCenter(e) : { x: e.x, y: e.y };
  }

  function isArmed(u) {
    const def = D.config.units[u.type];
    return !!(def && def.weapon);
  }

  function bodyFits(map, x, y) {
    const r = BODY_RADIUS;
    return (
      D.Map.isWalkable(map, Math.floor(x), Math.floor(y)) &&
      D.Map.isWalkable(map, Math.floor(x - r), Math.floor(y - r)) &&
      D.Map.isWalkable(map, Math.floor(x + r), Math.floor(y - r)) &&
      D.Map.isWalkable(map, Math.floor(x - r), Math.floor(y + r)) &&
      D.Map.isWalkable(map, Math.floor(x + r), Math.floor(y + r))
    );
  }

  function canStand(map, u, x, y) {
    if (bodyFits(map, x, y)) return true;
    // Already overlapping an edge (spawned or pushed there): allow the center to escape.
    return !bodyFits(map, u.x, u.y) && D.Map.isWalkable(map, Math.floor(x), Math.floor(y));
  }

  function hostileTarget(game, u, id) {
    if (id == null) return null;
    const t = D.Entities.getById(game, id);
    if (!t || t.hp <= 0 || t.owner === u.owner || t.type === 'concrete') return null;
    const c = center(t);
    if (!D.Combat.canSee(game, u.owner, c.x, c.y)) return null;
    return t;
  }

  D.Pilot = {
    SQUAD_RADIUS,
    BODY_RADIUS,

    available(game) {
      return !!(
        game &&
        game.map &&
        !game.multiplayer &&
        !game.replay &&
        !game.spectator &&
        !game._serverSim
      );
    },

    canPilot(game, u) {
      if (!D.Pilot.available(game) || !u || u.hp <= 0 || u.tileW != null) return false;
      if (u.owner !== D.Game.me(game)) return false;
      const def = D.config.units[u.type];
      return !!(def && def.kind === 'vehicle');
    },

    isPiloted(u) {
      return !!(u && u.pilot);
    },

    enter(game, u) {
      if (!D.Pilot.canPilot(game, u)) return false;
      for (const o of game.units) if (o.pilot) D.Pilot.exit(game, o);
      D.Orders.stop(game, [u.id]);
      u.stuck = false;
      u.stuckReason = null;
      u.facing = wrapAngle(u.facing || 0);
      u.pilot = {
        throttle: 0,
        steer: 0,
        speed: 0,
        aim: u.facing,
        blocked: false,
        escort: [],
        hpScale: D.config.pilot.hpScale,
      };
      // Scale current and max HP together so the health fraction is unchanged.
      u.hpMax *= u.pilot.hpScale;
      u.hp *= u.pilot.hpScale;
      const wdef = D.config.units[u.type].weapon;
      if (u.weapon && wdef && wdef.recharge) {
        const base = wdef.magazine != null ? wdef.magazine : D.config.recharge.magazine;
        const boost = D.config.pilot.magazine;
        // Top up to the commander's magazine, keeping any shells already spent.
        const spent = Math.max(0, base - (u.weapon.ammo != null ? u.weapon.ammo : base));
        u.pilot.baseMagazine = base;
        u.weapon.ammoMax = boost;
        u.weapon.ammo = Math.max(0, boost - spent);
        u.weapon.cooldownLeft = Math.min(u.weapon.cooldownLeft || 0, D.config.pilot.shotInterval);
        u.pilot.regenWait = 0;
      }
      return true;
    },

    /** Weapon state without the commander's boost. */
    baseWeapon(u) {
      if (!u.pilot || !u.pilot.baseMagazine || !u.weapon) return u.weapon;
      const base = u.pilot.baseMagazine;
      return Object.assign({}, u.weapon, { ammoMax: base, ammo: Math.min(base, u.weapon.ammo || 0), volleyLeft: 0 });
    },

    /** HP without the commander's boost. */
    baseHp(u) {
      if (!u.pilot) return { hp: u.hp, hpMax: u.hpMax };
      const s = u.pilot.hpScale || 1;
      return { hp: u.hp > 0 ? Math.max(1, u.hp / s) : 0, hpMax: u.hpMax / s };
    },

    exit(game, u) {
      if (!u || !u.pilot) return;
      Object.assign(u, D.Pilot.baseHp(u));
      if (u.pilot.baseMagazine && u.weapon) Object.assign(u.weapon, D.Pilot.baseWeapon(u));
      u.pilot = null;
      u.order = null;
      u.orders = [];
      u.path = [];
    },

    /** throttle: +1 forward, -1 reverse. steer: +1 right, -1 left. */
    setInput(u, throttle, steer, aim) {
      if (!u || !u.pilot) return;
      u.pilot.throttle = Math.max(-1, Math.min(1, throttle || 0));
      u.pilot.steer = Math.max(-1, Math.min(1, steer || 0));
      if (aim != null && isFinite(aim)) u.pilot.aim = wrapAngle(aim);
    },

    tick(game, u, dt) {
      const p = u.pilot;
      if (!p) return;
      const def = D.config.units[u.type];
      const h = handling(u.type);
      const immobile = D.Combat.isImmobile(u);
      if (immobile) p.throttle = p.steer = 0;
      const top = def ? D.Orders.speedOf(game, u) : 1;
      const target = p.throttle >= 0 ? p.throttle * top : p.throttle * top * 0.5;
      const braking = p.throttle === 0 || (p.speed !== 0 && Math.sign(target) !== Math.sign(p.speed));
      const rate = h.accel * (braking ? 1.8 : 1) * dt;
      if (p.speed < target) p.speed = Math.min(target, p.speed + rate);
      else if (p.speed > target) p.speed = Math.max(target, p.speed - rate);

      // Map y grows downward, so a larger facing turns clockwise (to the right).
      if (p.steer) {
        const dir = p.speed < -0.05 ? -1 : 1;
        u.facing = wrapAngle(u.facing + p.steer * dir * h.turn * dt);
      }

      p.blocked = false;
      if (p.speed !== 0) {
        const nx = u.x + Math.cos(u.facing) * p.speed * dt;
        const ny = u.y + Math.sin(u.facing) * p.speed * dt;
        const map = game.map;
        if (game.wrecks && canStand(map, u, nx, ny) && game.wrecks.stop(u, nx, ny)) {
          // Held against a wreck.
        } else if (canStand(map, u, nx, ny)) {
          u.x = nx;
          u.y = ny;
        } else if (canStand(map, u, nx, u.y) && Math.abs(nx - u.x) > 1e-5 && !(game.wrecks && !game.wrecks.free(u, nx, u.y))) {
          u.x = nx;
          p.speed *= 0.9;
          p.blocked = true;
        } else if (canStand(map, u, u.x, ny) && Math.abs(ny - u.y) > 1e-5 && !(game.wrecks && !game.wrecks.free(u, u.x, ny))) {
          u.y = ny;
          p.speed *= 0.9;
          p.blocked = true;
        } else {
          p.speed = 0;
          p.blocked = true;
        }
      }
    },

    bodyRadius(u) {
      return body(u).r;
    },

    /** True when o is escorting a piloted unit. */
    escortLeader(game, o) {
      if (!o.order || o.order.type !== 'follow' || !o.order.escort) return null;
      const l = D.Entities.getById(game, o.order.targetId);
      return l && l.hp > 0 && l.pilot ? l : null;
    },

    /** Where an escort tries to be, in map tiles. */
    slotOf(game, o, leader) {
      const slot = escortSlot(leader, Math.max(0, leader.pilot.escort.indexOf(o.id)));
      const at = walkable(game.map, slot.x, slot.y) ? slot : { x: leader.x - Math.cos(leader.facing) * 1.2, y: leader.y - Math.sin(leader.facing) * 1.2 };
      return game.wrecks ? game.wrecks.outside(o, at.x, at.y) : at;
    },

    /** Drive an escort toward its formation slot behind the pilot. */
    tickEscort(game, o, leader, dt, allowRepath) {
      const slot = D.Pilot.slotOf(game, o, leader);
      const dx = slot.x - o.x;
      const dy = slot.y - o.y;
      const d = Math.hypot(dx, dy);
      o.stuck = false;
      if (d < 0.25) {
        o.path = [];
        o.facing = leader.facing;
        return;
      }
      const speed = D.Orders.speedOf(game, o) * (d > 3 ? 1.15 : 1);
      // Steer directly when the way is clear; path around obstacles otherwise.
      let clear = d < 8;
      if (clear) {
        const steps = Math.ceil(d / 0.5);
        for (let k = 1; k < steps; k++) {
          if (!walkable(game.map, o.x + (dx * k) / steps, o.y + (dy * k) / steps)) {
            clear = false;
            break;
          }
        }
      }
      if (clear && game.wrecks && game.wrecks.escort(o, slot)) {
        D.Orders.followPath(game, o, dt);
        return;
      }
      if (!clear) {
        if (!o.path.length || game.tick % 20 === o.id % 20) {
          o.path = [];
          D.Orders.ensurePath(game, o, slot.x, slot.y, allowRepath);
        }
        D.Orders.followPath(game, o, dt);
        return;
      }
      o.path = [];
      let mx = dx / d;
      let my = dy / d;
      // Swing around the leader instead of cutting through it.
      const lx = o.x - leader.x;
      const ly = o.y - leader.y;
      const ld = Math.hypot(lx, ly) || 1e-3;
      const keep = body(o).r + body(leader).r + 0.5;
      if (ld < keep) {
        const push = (keep - ld) / keep;
        mx += (lx / ld) * push * 2;
        my += (ly / ld) * push * 2;
        const ml = Math.hypot(mx, my) || 1;
        mx /= ml;
        my /= ml;
      }
      const step = Math.min(d, speed * dt * Math.min(1, 0.35 + d));
      const nx = o.x + mx * step;
      const ny = o.y + my * step;
      if (walkable(game.map, nx, ny)) {
        o.x = nx;
        o.y = ny;
        o.facing = wrapAngle(Math.atan2(my, mx));
      }
    },

    /** Planar collisions between units near the piloted vehicle. */
    collide(game, u) {
      const near = [];
      const R2 = PHYSICS_RADIUS * PHYSICS_RADIUS;
      for (const o of game.units) {
        if (o.hp <= 0) continue;
        const dx = o.x - u.x;
        const dy = o.y - u.y;
        if (dx * dx + dy * dy < R2) near.push(o);
      }
      const map = game.map;
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < near.length; i++) {
          const a = near[i];
          const ba = body(a);
          for (let j = i + 1; j < near.length; j++) {
            const b = near[j];
            const bb = body(b);
            const min = ba.r + bb.r;
            let dx = b.x - a.x;
            if (dx > min || dx < -min) continue;
            let dy = b.y - a.y;
            if (dy > min || dy < -min) continue;
            const d = Math.hypot(dx, dy);
            if (d >= min) continue;
            const nx = d > 1e-5 ? dx / d : Math.cos(a.id + b.id);
            const ny = d > 1e-5 ? dy / d : Math.sin(a.id + b.id);
            const pen = min - d;
            const ma = ba.m * (a.pilot ? 1.5 : 1);
            const mb = bb.m * (b.pilot ? 1.5 : 1);
            const ka = mb / (ma + mb);
            const kb = ma / (ma + mb);
            const ax = a.x - nx * pen * ka;
            const ay = a.y - ny * pen * ka;
            const bx = b.x + nx * pen * kb;
            const by = b.y + ny * pen * kb;
            const W = game.wrecks;
            const okA = (a.pilot ? canStand(map, a, ax, ay) : walkable(map, ax, ay)) && (!W || W.free(a, ax, ay));
            const okB = (b.pilot ? canStand(map, b, bx, by) : walkable(map, bx, by)) && (!W || W.free(b, bx, by));
            if (okA && okB) {
              a.x = ax; a.y = ay; b.x = bx; b.y = by;
            } else if (okA) {
              const x = a.x - nx * pen, y = a.y - ny * pen;
              if ((a.pilot ? canStand(map, a, x, y) : walkable(map, x, y)) && (!W || W.free(a, x, y))) { a.x = x; a.y = y; }
            } else if (okB) {
              const x = b.x + nx * pen, y = b.y + ny * pen;
              if ((b.pilot ? canStand(map, b, x, y) : walkable(map, x, y)) && (!W || W.free(b, x, y))) { b.x = x; b.y = y; }
            }
            if (iter === 0 && (a.pilot || b.pilot)) {
              const pl = a.pilot ? a : b;
              const other = pl === a ? b : a;
              const sgn = pl === a ? 1 : -1;
              const fx = Math.cos(pl.facing) * Math.sign(pl.pilot.speed || 1);
              const fy = Math.sin(pl.facing) * Math.sign(pl.pilot.speed || 1);
              const head = (nx * fx + ny * fy) * sgn;
              if (head > 0.3 && Math.abs(pl.pilot.speed) > 0.05) {
                const ratio = body(other).m / (body(other).m + body(pl).m);
                pl.pilot.impact = Math.max(pl.pilot.impact || 0, Math.abs(pl.pilot.speed) * ratio * head);
                pl.pilot.speed *= 1 - 0.35 * ratio * head;
              }
            }
          }
        }
      }
    },

    /** Escorts that finished an attack fall back in behind the pilot. */
    regroupEscorts(game, u) {
      const p = u.pilot;
      if (p && p.escort.length) {
        p.escort = p.escort.filter((id) => {
          const o = D.Entities.getById(game, id);
          if (!o || o.hp <= 0 || o.owner !== u.owner) return false;
          if (!o.order) {
            // Set directly: Orders.issue would reset the tick's path batch.
            o.order = { type: 'follow', targetId: u.id, escort: true };
            o.orders = [o.order];
            o.path = [];
            return true;
          }
          return o.order.type === 'attack' || (o.order.type === 'follow' && o.order.targetId === u.id);
        });
      }
    },

    /**
     * Fire the piloted vehicle's weapon.
     * aim: { targetId?, part?, x, y } in map tiles. part aims at 'track' or 'crew'.
     */
    fire(game, u, aim) {
      if (!u || !u.pilot || u.hp <= 0) return { ok: false, reason: 'pilot' };
      const def = D.config.units[u.type];
      const w = def && def.weapon;
      if (!w || !u.weapon) return { ok: false, reason: 'unarmed' };
      const t = hostileTarget(game, u, aim && aim.targetId);
      let x = aim && aim.x != null ? aim.x : u.x + Math.cos(u.pilot.aim) * w.range;
      let y = aim && aim.y != null ? aim.y : u.y + Math.sin(u.pilot.aim) * w.range;
      if (t) {
        const c = center(t);
        if (D.Combat.inWeaponRange(w, Math.hypot(c.x - u.x, c.y - u.y))) {
          return D.Combat.fireManual(game, u, t, c.x, c.y, aim.part);
        }
        x = c.x;
        y = c.y;
      }
      let dx = x - u.x;
      let dy = y - u.y;
      let d = Math.hypot(dx, dy);
      if (d < 1e-3) {
        dx = Math.cos(u.pilot.aim);
        dy = Math.sin(u.pilot.aim);
        d = 1;
        x = u.x + dx;
        y = u.y + dy;
      }
      const minR = Math.max(0.6, w.minRange || 0);
      const clamped = Math.max(minR, Math.min(w.range, d));
      if (clamped !== d) {
        x = u.x + (dx / d) * clamped;
        y = u.y + (dy / d) * clamped;
      }
      return D.Combat.fireManual(game, u, null, x, y);
    },

    /** Friendly armed units that hear the pilot's orders. */
    squad(game, u) {
      if (!u || !u.pilot) return [];
      const escort = new Set(u.pilot.escort);
      const out = [];
      for (const o of game.units) {
        if (o === u || o.owner !== u.owner || o.hp <= 0 || o.pilot || !isArmed(o) || D.Combat.isImmobile(o)) continue;
        const d = Math.hypot(o.x - u.x, o.y - u.y);
        if (d <= SQUAD_RADIUS || (escort.has(o.id) && d <= ESCORT_LEASH)) out.push(o);
      }
      return out;
    },

    /** kind: 'fire' | 'follow' | 'hold'. Returns { count, kind }. */
    command(game, u, kind, aim) {
      const squad = D.Pilot.squad(game, u);
      const ids = squad.map((o) => o.id);
      if (!ids.length) return { count: 0, kind };
      if (kind === 'follow') {
        // Nearest units take the front slots.
        squad.sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y));
        u.pilot.escort = squad.map((o) => o.id);
        for (const o of squad) {
          o.order = { type: 'follow', targetId: u.id, escort: true };
          o.orders = [o.order];
          o.path = [];
          o.stuck = false;
          o.stuckReason = null;
        }
        return { count: ids.length, kind };
      }
      if (kind === 'hold') {
        u.pilot.escort = [];
        D.Orders.stop(game, ids);
        return { count: ids.length, kind };
      }
      if (kind === 'fire') {
        const t = hostileTarget(game, u, aim && aim.targetId);
        if (t) {
          D.Orders.issue(game, ids, { type: 'attack', targetId: t.id });
          return { count: ids.length, kind, targetId: t.id };
        }
        if (!aim || aim.x == null || aim.y == null) return { count: 0, kind };
        u.pilot.escort = [];
        D.Orders.issue(game, ids, { type: 'attack-ground', x: aim.x, y: aim.y });
        // Group moves fan out into formation slots; keep every gun on the same point.
        for (const o of squad) {
          if (o.order && o.order.type === 'attack-ground') {
            o.order.x = aim.x;
            o.order.y = aim.y;
          }
        }
        return { count: ids.length, kind };
      }
      return { count: 0, kind };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
