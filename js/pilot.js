/* global Dune2 */
/**
 * Direct vehicle control for the first-person view.
 * Pure simulation. Damage and cruising speed stay the vehicle's own; D.config.pilot
 * sets what the commander gets on top of them, and any per-vehicle exceptions.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  D.config.pilot = Object.assign({ magazine: 8, regenSec: 8, cooldownScale: 0.4, shotInterval: 0.35, regenDelay: 1.2, hpScale: 3, rangeScale: 2, sightMargin: 3, farPrecision: 0.2, boostScale: 1.6, boostSec: 6, boostRecover: 8 }, D.config.pilot || {});

  const SQUAD_RADIUS = 10;
  const ESCORT_LEASH = 24; // escorts and units the commander sent off still answer this far out
  const SWITCH_RADIUS = 20; // how far off another vehicle can be taken over
  const STEER_IN = 0.12; // seconds to reach full steering lock
  const STEER_OUT = 0.08;
  const CORNER = 0.3; // tiles a hull eases sideways to clear a corner it clips
  const BODY_RADIUS = 0.28;
  const FORM_WAIT = 1; // seconds the formation waits after the commander turns on the spot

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
  const WIDEST = 0.8; // two of the widest bodies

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
    const h = u.pilot && u.pilot.form != null ? u.pilot.form : u.facing;
    const fx = Math.cos(h);
    const fy = Math.sin(h);
    // Right of facing in map space (y down) is (-fy, fx).
    return { x: u.x - fx * back - fy * lat, y: u.y - fy * back + fx * lat };
  }

  /** The commander's per-vehicle overrides, if any. */
  const tuned = (type) => (D.config.pilot.byType || {})[type] || {};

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

  function angleDiff(from, to) {
    let d = (to - from) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  const reach = new WeakMap(); // weapon def -> the same weapon in the commander's hands

  /** A walkable point at or near (x, y), or null. */
  function openGround(map, x, y) {
    x = Math.max(0.5, Math.min(map.width - 0.5, x));
    y = Math.max(0.5, Math.min(map.height - 0.5, y));
    if (walkable(map, x, y)) return { x, y };
    for (let r = 1; r <= 6; r++) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        if (px > 0 && py > 0 && px < map.width && py < map.height && walkable(map, px, py)) return { x: px, y: py };
      }
    }
    return null;
  }

  /** Friends clear the commander's lane, and walk around the commander when their way leads through. */
  function makeWay(game, u, near) {
    const dt = D.config.DT_SEC, sp = u.pilot.speed, moving = Math.abs(sp) > 0.05;
    const fx = Math.cos(u.facing) * (sp < 0 ? -1 : 1), fy = Math.sin(u.facing) * (sp < 0 ? -1 : 1);
    const W = game.wrecks;
    const shift = (o, dx, dy) => {
      const x = o.x + dx, y = o.y + dy;
      if (!walkable(game.map, x, y) || (W && !W.free(o, x, y))) return false;
      o.x = x;
      o.y = y;
      return true;
    };
    for (const o of near) {
      if (o === u || o.owner !== u.owner || o.pilot || D.Combat.isImmobile(o)) continue;
      const solid = D.Crash && D.Crash.covers(u, o);
      // A drawn hull finds its own way round.
      if (solid && D.Crash.shown(o)) continue;
      const gap = solid ? (D.Crash.size(u.type)[0] + D.Crash.size(o.type)[0]) / 10 : body(u).r + body(o).r, rx = o.x - u.x, ry = o.y - u.y, d = Math.hypot(rx, ry);
      if (d > gap + 1.2 || d < 1e-4) continue;
      const pace = Math.max(0.6, D.Orders.speedOf(game, o)) * dt;
      if (moving) {
        const ahead = rx * fx + ry * fy, lat = ry * fx - rx * fy;
        if (ahead > 0 && ahead < gap + 0.5 + Math.abs(sp) * 0.6 && Math.abs(lat) < gap + 0.1) {
          const s = lat < 0 ? -1 : 1, go = Math.min(gap + 0.1 - Math.abs(lat), pace * 1.3);
          if (shift(o, -fy * s * go, fx * s * go) || shift(o, fy * s * go, -fx * s * go)) continue;
        }
      }
      // Heading into the commander's hull: swing round it.
      if (!o.path || !o.path.length || d > gap + 0.35) continue;
      // Waypoints under the hull can never be reached.
      while (o.path.length > 1 && Math.hypot(o.path[0].x - u.x, o.path[0].y - u.y) < gap + 0.15) o.path.shift();
      const wp = o.path[0], end = o.path[o.path.length - 1];
      let gx = wp.x - o.x, gy = wp.y - o.y;
      const gl = Math.hypot(gx, gy);
      if (gl < 1e-3 || Math.hypot(end.x - u.x, end.y - u.y) < gap) continue;
      gx /= gl; gy /= gl;
      if (-(rx * gx + ry * gy) / d < 0.5) continue;
      const s = rx * gy - ry * gx < 0 ? -1 : 1; // keep to the side already taken
      const tx = (-ry / d) * s, ty = (rx / d) * s;
      if (!shift(o, tx * pace, ty * pace)) shift(o, -tx * pace, -ty * pace);
    }
  }

  // ---- Infantry on foot near the commander -------------------------------------
  // Soldiers here walk straight where the ground is open, go round whoever stands in
  // the way, and make room for one another at walking pace.

  const FOOT_ROOM = 0.65; // tiles between soldiers standing side by side
  const FOOT_LOOK = 0.9; // tiles ahead a walker looks for someone in the way
  const FOOT_HELD = 1.2; // seconds held up before a walker squeezes through
  let foot = null; // { game, me } while this tick's units move
  const CELL = 1.6, GRID = 32, cells = new Int32Array(GRID * GRID), nextIn = [];
  let crowd = [], gx0 = 0, gy0 = 0;
  const cellOf = (v, o) => Math.max(0, Math.min(GRID - 1, Math.floor((v - o) / CELL)));
  /** Sort the units near the commander into cells, so each soldier looks only at its neighbours. */
  function index(me, list) {
    crowd = list; gx0 = me.x - (GRID * CELL) / 2; gy0 = me.y - (GRID * CELL) / 2;
    cells.fill(-1);
    for (let i = 0; i < list.length; i++) {
      const c = cellOf(list[i].y, gy0) * GRID + cellOf(list[i].x, gx0);
      nextIn[i] = cells[c]; cells[c] = i;
    }
  }
  const about = [];
  function around(u) {
    about.length = 0;
    const cx = cellOf(u.x, gx0), cy = cellOf(u.y, gy0);
    for (let y = Math.max(0, cy - 1); y <= Math.min(GRID - 1, cy + 1); y++)
      for (let x = Math.max(0, cx - 1); x <= Math.min(GRID - 1, cx + 1); x++)
        for (let i = cells[y * GRID + x]; i >= 0; i = nextIn[i]) if (crowd[i] !== u) about.push(crowd[i]);
    return about;
  }
  const gaits = new WeakMap(); // unit -> how it is walking

  const onFoot = (u) => {
    const def = D.config.units[u.type];
    return !!def && def.kind === 'infantry';
  };
  function gait(u) {
    let g = gaits.get(u);
    if (!g) gaits.set(u, (g = { hx: 0, hy: 0, side: 0, sideT: 0, held: 0, ghost: 0, vx: 0, vy: 0, walked: -9, px: 0, py: 0, look: 0, eased: -9, left: 0 }));
    return g;
  }
  const walking = (game, u) => game.tick - gait(u).walked <= 1;

  /** Whether a soldier can walk the straight line between two points. */
  function openLine(map, x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0, n = Math.ceil(Math.hypot(dx, dy) / 0.4), m = 0.15;
    for (let k = 1; k <= n; k++) {
      const x = x0 + (dx * k) / n, y = y0 + (dy * k) / n;
      if (!walkable(map, x - m, y - m) || !walkable(map, x + m, y - m) || !walkable(map, x - m, y + m) || !walkable(map, x + m, y + m)) return false;
    }
    return true;
  }

  function footOf(game, u) {
    if (!foot || foot.game !== game || !onFoot(u)) return false;
    const dx = u.x - foot.me.x, dy = u.y - foot.me.y;
    return dx * dx + dy * dy < PHYSICS_RADIUS * PHYSICS_RADIUS;
  }

  /** One walking step along u.path. */
  function walk(game, u, dt) {
    const map = game.map, g = gait(u), path = u.path;
    // Leave out waypoints that only bend the way.
    if (path.length > 1 && (g.look -= dt) <= 0) {
      g.look = 0.5;
      let k = Math.min(path.length - 1, 16);
      while (k > 0 && !openLine(map, u.x, u.y, path[k].x, path[k].y)) k = k > 4 ? k >> 1 : k - 1;
      if (k > 0) path.splice(0, k);
    }
    while (path.length > 1) {
      const d = Math.hypot(path[0].x - u.x, path[0].y - u.y);
      if (d < 0.05 || (d < 0.7 && openLine(map, u.x, u.y, path[1].x, path[1].y))) path.shift();
      else break;
    }
    const wp = path[0];
    let dx = wp.x - u.x, dy = wp.y - u.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.05) { path.shift(); return; }
    dx /= dist; dy /= dist;
    const step = Math.min(dist, D.Orders.speedOf(game, u) * dt);
    const fresh = game.tick - g.walked > 2;
    if (fresh) { g.hx = dx; g.hy = dy; g.held = 0; g.ghost = 0; g.side = 0; }
    else if (g.ghost <= 0) {
      // Progress made since the last step, after everyone has had their push.
      const made = (u.x - g.px) * dx + (u.y - g.py) * dy;
      g.held = made < step * 0.35 ? g.held + dt : Math.max(0, g.held - dt * 0.5);
      if (g.held > FOOT_HELD) { g.held = 0; g.ghost = 2; }
    }
    g.walked = game.tick; g.px = u.x; g.py = u.y;
    g.ghost -= dt; g.sideT -= dt;

    let wx = dx, wy = dy;
    if (g.ghost <= 0) {
      const r = body(u).r;
      let hit = null, best = Infinity, hitLat = 0, hitGap = 0;
      for (const o of around(u)) {
        if (o.hp <= 0) continue;
        const rx = o.x - u.x, ry = o.y - u.y;
        if (rx > 1.6 || rx < -1.6 || ry > 1.6 || ry < -1.6) continue;
        const gap = r + body(o).r + 0.04;
        const ahead = rx * dx + ry * dy;
        if (ahead <= 0 || ahead > gap + FOOT_LOOK || ahead > dist + gap * 0.5 || ahead >= best) continue;
        const lat = ry * dx - rx * dy;
        if (Math.abs(lat) >= gap) continue;
        // Someone walking the same way is no obstacle.
        if (onFoot(o) && walking(game, o)) {
          const q = gait(o);
          if (q.hx * dx + q.hy * dy > 0.5) continue;
        }
        hit = o; best = ahead; hitLat = lat; hitGap = gap;
      }
      if (hit) {
        let side = g.sideT > 0 ? g.side : 0;
        if (!side) side = Math.abs(hitLat) > 0.03 ? (hitLat > 0 ? -1 : 1) : u.id % 2 ? 1 : -1;
        // Aim past the edge of the body in the way.
        const aim = (s) => {
          const off = hitLat + s * (hitGap + 0.05), a = Math.max(best, hitGap * 0.6), l = Math.hypot(a, off);
          return [(dx * a - dy * off) / l, (dy * a + dx * off) / l];
        };
        let v = aim(side);
        if (!walkable(map, u.x + v[0] * 0.3, u.y + v[1] * 0.3)) { side = -side; v = aim(side); }
        g.side = side; g.sideT = 0.8;
        wx = v[0]; wy = v[1];
      }
    }
    // Turn into the new heading over a few ticks.
    const k = Math.min(1, dt * 8);
    let hx = g.hx + (wx - g.hx) * k, hy = g.hy + (wy - g.hy) * k;
    const hl = Math.hypot(hx, hy);
    if (hl < 0.3 || dist < 0.3) { hx = wx; hy = wy; } else { hx /= hl; hy /= hl; }
    g.hx = hx; g.hy = hy;
    let nx = u.x + hx * step, ny = u.y + hy * step;
    if (!walkable(map, nx, ny)) {
      nx = u.x + dx * step; ny = u.y + dy * step;
      g.hx = hx = dx; g.hy = hy = dy;
    }
    u.x = nx; u.y = ny;
    if (step >= dist && hx === dx && hy === dy) { u.x = wp.x; u.y = wp.y; path.shift(); }
    u.facing = wrapAngle(Math.atan2(hy, hx));
  }

  /** The point a standing soldier holds fire on, and how far off it may stand. */
  function firingLine(game, u) {
    const o = u.order, w = D.config.units[u.type].weapon;
    if (!o || !w) return null;
    if (o.type === 'attack-ground') return { x: o.x, y: o.y, r: w.range };
    if (o.type !== 'attack') return null;
    const t = D.Entities.getById(game, o.targetId);
    if (!t || t.hp <= 0) return null;
    const c = center(t);
    return { x: c.x, y: c.y, r: w.range };
  }

  // ---- Infantry choosing and holding a fight near the commander -----------------
  // A soldier passed a far-off target by a friend looks for a nearer enemy of its
  // own, closes a little inside its reach, and then stands its ground.

  const FIGHT_LOOK = 4; // tiles beyond reach a soldier looks for an enemy of its own
  const FIGHT_IN = 0.4; // tiles inside reach a soldier closes to before halting
  const FIGHT_ROOM = 0.42; // tiles a fighting soldier keeps from the next
  const FIGHT_HULL = 0.3; // tiles a fighting soldier keeps off a hull
  const FIGHT_WAIT = 0.6; // seconds out of reach before following a target that edged away
  const own = new WeakSet(); // attack orders soldiers took up by themselves

  /** How many soldiers are on each target this tick. */
  function load() {
    if (foot.load) return foot.load;
    const m = (foot.load = new Map());
    for (const o of crowd) if (o.order && o.order.type === 'attack' && onFoot(o)) m.set(o.order.targetId, (m.get(o.order.targetId) || 0) + 1);
    return m;
  }

  /** The enemy soldier u would rather fight: near, and not already mobbed. */
  function pickFoe(game, u, reach, cur) {
    const L = load(), w = D.config.units[u.type].weapon;
    let best = null, bs = Infinity;
    for (const o of crowd) {
      if (o.owner === u.owner || o.hp <= 0) continue;
      const dx = o.x - u.x, dy = o.y - u.y;
      if (dx > reach || dx < -reach || dy > reach || dy < -reach) continue;
      const d = Math.hypot(dx, dy);
      if (d > reach) continue;
      const def = D.config.units[o.type];
      let s = d + Math.min(2.5, (L.get(o.id) || 0) * 0.35);
      if (d <= w.range) s -= 3;
      if (o === cur) s -= 0.8;
      if (!def.weapon) s += 2;
      else if (((def.kind === 'infantry' ? w.vsI : w.vsV) || 1) < 0.6) s += 0.8;
      if (s >= bs || !D.Combat.canSee(game, u.owner, o.x, o.y)) continue;
      bs = s; best = o;
    }
    return best;
  }

  function retarget(u, t) {
    const L = load(), o = u.order;
    L.set(o.targetId, Math.max(0, (L.get(o.targetId) || 1) - 1));
    L.set(t.id, (L.get(t.id) || 0) + 1);
    o.targetId = t.id;
    delete o.post;
    u.path = [];
    u._noProgressSec = 0;
  }

  /** A free place to fight from, inside reach of (tx, ty). */
  function firingSpot(game, u, tx, ty, range) {
    const r0 = range - FIGHT_IN - 0.1, a0 = Math.atan2(u.y - ty, u.x - tx), sg = u.id % 2 ? 1 : -1;
    const near = [];
    for (const o of crowd) {
      if (o === u || o.hp <= 0) continue;
      let x = o.x, y = o.y;
      const man = onFoot(o);
      if (man) {
        const q = gaits.get(o);
        if (q && q.spot && game.tick - q.spotAt < 10) { x = q.spot.x; y = q.spot.y; }
        else if (o.path && o.path.length) continue;
      }
      if (Math.abs(x - tx) > range + 1 || Math.abs(y - ty) > range + 1) continue;
      const gap = man ? FIGHT_ROOM + 0.08 : body(o).r + body(u).r + FIGHT_HULL;
      near.push(x, y, gap * gap);
    }
    const W = game.wrecks;
    let best = null, bc = Infinity;
    for (let ring = 0; ring < 3; ring++) {
      const r = r0 - ring * 0.45;
      if (r < 0.9) break;
      for (let k = 0; k <= 7; k++) {
        const cost = k * 0.45 + ring * 0.9;
        if (cost >= bc) break;
        for (let side = 0; side < (k ? 2 : 1); side++) {
          const a = a0 + ((side ? -sg : sg) * k * 0.45) / r;
          const x = tx + Math.cos(a) * r, y = ty + Math.sin(a) * r;
          let ok = true;
          for (let i = 0; i < near.length; i += 3) if ((near[i] - x) ** 2 + (near[i + 1] - y) ** 2 < near[i + 2]) { ok = false; break; }
          if (!ok || !walkable(game.map, x, y) || (W && !W.free(u, x, y)) || !openLine(game.map, u.x, u.y, x, y)) continue;
          best = { x, y }; bc = cost;
          break;
        }
      }
    }
    return best;
  }

  const COVER_SEEK = 1.6; // tiles a soldier will go out of its way for cover
  const SHELTERS = { combatTank: 1, siegeTank: 1, quad: 1, harvester: 1 };

  /** A place beside a wreck or a halted friendly hull, on the side away from (tx, ty). */
  function coverSpot(game, u, tx, ty, range, most) {
    const tick = game.tick | 0, cands = [];
    const W = game.wrecks && game.wrecks.list;
    if (W) for (const w of W) if (Math.abs(w.x - u.x) < most + 1 && Math.abs(w.y - u.y) < most + 1) cands.push({ x: w.x, y: w.y, r: w.r, of: w, cost: 0 });
    for (const o of crowd) {
      if (o.owner !== u.owner || o.pilot || o.hp <= 0 || !SHELTERS[o.type] || (o.path && o.path.length)) continue;
      if (Math.abs(o.x - u.x) < most + 1 && Math.abs(o.y - u.y) < most + 1) cands.push({ x: o.x, y: o.y, r: body(o).r, of: o, cost: 0.3 });
    }
    if (!cands.length) return null;
    let best = null, bc = Infinity;
    for (const c of cands) {
      let fx = tx - c.x, fy = ty - c.y;
      const d = Math.hypot(fx, fy);
      if (d < 1 || d > range + c.r) continue;
      fx /= d; fy /= d;
      for (const side of [1, -1]) {
        const back = c.r + 0.12, lat = (c.r + 0.05) * side;
        const x = c.x - fx * back - fy * lat, y = c.y - fy * back + fx * lat;
        const go = Math.hypot(x - u.x, y - u.y), cost = go + c.cost;
        if (go > most || cost >= bc || Math.hypot(tx - x, ty - y) > range - 0.25) continue;
        let ok = walkable(game.map, x, y);
        for (let i = 0; ok && i < crowd.length; i++) {
          const o = crowd[i];
          if (o === u || o === c.of || o.hp <= 0) continue;
          let ox = o.x, oy = o.y, gap = 0.5;
          if (onFoot(o)) {
            const q = gaits.get(o);
            if (q && q.spot && tick - q.spotAt < 10) { ox = q.spot.x; oy = q.spot.y; }
            else if (o.path && o.path.length) continue;
          } else gap = body(o).r + 0.3;
          if ((ox - x) ** 2 + (oy - y) ** 2 < gap * gap) ok = false;
        }
        if (ok && W) for (const w of W) if (w !== c.of && Math.hypot(w.x - x, w.y - y) < w.r + 0.2) ok = false;
        if (!ok || !openLine(game.map, u.x, u.y, x, y)) continue;
        best = { x, y, tx, ty, cover: c.of, cx: c.x, cy: c.y }; bc = cost;
      }
    }
    return best;
  }

  const shelters = (game, s) => {
    const c = s.cover;
    if (c.hp !== undefined) return c.hp > 0 && Math.hypot(c.x - s.cx, c.y - s.cy) < 0.3;
    return !!(game.wrecks && game.wrecks.list && game.wrecks.list.includes(c));
  };

  function stand(u, g, target) {
    g.cover = g.spot && g.spot.cover && Math.hypot(g.spot.x - u.x, g.spot.y - u.y) < 0.3 ? g.spot : null;
    g.stood = true; g.stoodFor = target; g.spot = null; g.push = 0; g.out = 0;
    u.path = [];
    u.stuck = false; u.stuckReason = null;
    return true;
  }

  /** Upkeep of soldier u's attack. Returns true when u is done for this tick. */
  function fight(game, u, target, tc, range, dist, dt) {
    if (!footOf(game, u)) return false;
    const o = u.order, g = gait(u), tick = game.tick | 0;
    if (g.order !== o) { g.order = o; g.spot = g.cover = null; g.seek = tick + 10; g.stood = false; g.out = g.push = g.look2 = 0; }
    if (dist > range && own.has(o) && tick >= g.look2) {
      g.look2 = tick + 6 + (u.id % 4);
      const c = pickFoe(game, u, range + FIGHT_LOOK, target);
      if (c && c !== target) {
        const cd = Math.hypot(c.x - u.x, c.y - u.y);
        if (cd <= range || cd < dist - 0.5 || (load().get(target.id) || 0) > 4) {
          retarget(u, c);
          g.spot = g.cover = null; g.stood = false; g.out = g.push = 0; g.spotNext = 0;
          target = tc = c; dist = cd;
        }
      }
    }
    const fresh = g.stoodFor !== target;
    if (dist <= range) {
      g.out = 0;
      if (g.stood && !fresh) {
        if (u.path.length) u.path = [];
        // Caught in the open, a soldier makes one dash for cover close by.
        if (own.has(o) && tick >= g.seek) {
          g.seek = tick + 100 + (u.id % 40);
          if (g.cover && !shelters(game, g.cover)) g.cover = null;
          const c = !g.cover && coverSpot(game, u, tc.x, tc.y, range, 0.7);
          if (c) {
            if (Math.hypot(c.x - u.x, c.y - u.y) < 0.25) g.cover = c;
            else { g.spot = c; g.stood = false; g.push = 0; g.held = 0; u.path = [c]; g.spotAt = tick; walk(game, u, dt); }
          }
        }
        return true;
      }
      // Just come into reach: go on to the chosen place, or a few steps further in.
      const s = g.spot, hid = !!(s && s.cover);
      const there = s ? Math.hypot(s.x - u.x, s.y - u.y) < 0.12 || (hid ? !shelters(game, s) : Math.hypot(tc.x - s.tx, tc.y - s.ty) > 0.8) : dist <= range - FIGHT_IN;
      if (there || !(s || walking(game, u)) || (walking(game, u) && g.held > 0.5) || (g.push += dt) > 2.5) { g.seek = tick + 40 + (u.id % 20); return stand(u, g, target); }
      if (s) { if (u.path[0] !== s) u.path = [s]; g.spotAt = tick; }
      else if (!D.Pilot.chase(game, u, tc.x, tc.y)) return stand(u, g, target);
      walk(game, u, dt);
      return true;
    }
    g.push = 0;
    if (g.stood && !fresh && dist < range + 0.5 && (g.out += dt) < FIGHT_WAIT) { if (u.path.length) u.path = []; return true; }
    g.stood = false;
    if (target.tileW != null || dist > range + 3) { g.spot = null; return false; }
    let s = g.spot;
    g.cover = null;
    if (s && ((s.cover ? !shelters(game, s) || Math.hypot(tc.x - s.x, tc.y - s.y) > range - 0.1 : Math.hypot(tc.x - s.tx, tc.y - s.ty) > 0.8) || (walking(game, u) && g.held > 0.8))) { s = g.spot = null; g.spotNext = tick + 20; }
    if (!s && tick >= (g.spotNext || 0)) {
      g.spotNext = tick + 20;
      s = g.spot = (own.has(o) && coverSpot(game, u, tc.x, tc.y, range, Math.min(3, dist - range + COVER_SEEK))) || firingSpot(game, u, tc.x, tc.y, range);
      if (s) { s.tx = tc.x; s.ty = tc.y; }
    }
    if (!s) return false;
    if (u.path[0] !== s) u.path = [s];
    g.spotAt = tick;
    walk(game, u, dt);
    u._noProgressSec = 0;
    return true;
  }

  /** Standing soldiers step apart, sliding along their firing line to stay in range. */
  function makeRoom(game, me, near, dt) {
    const still = [];
    for (const o of near) {
      if (o.hp <= 0) continue;
      if (o.path && o.path.length) continue;
      if (o.order && (o.order.type === 'move' || o.order.type === 'attack-move')) continue;
      still.push(o);
    }
    index(me, still);
    for (const u of still) {
      if (!onFoot(u) || (u.order && u.order.escort)) continue;
      const g = gait(u);
      // Settled soldiers look round less often.
      if (!g.vx && !g.vy && (game.tick + u.id) % 4) continue;
      let px = 0, py = 0, crowd = 0;
      const fights = !!u.order && (u.order.type === 'attack' || u.order.type === 'attack-ground');
      const hid = fights && g.stood && g.cover ? g.cover.cover : null;
      for (const o of around(u)) {
        if (o.owner !== u.owner || o === hid) continue;
        const rx = u.x - o.x, ry = u.y - o.y;
        // In a fight soldiers stand closer, and only make way for a hull that crowds them.
        const room = !fights ? FOOT_ROOM : onFoot(o) ? FIGHT_ROOM : body(o).r + body(u).r + FIGHT_HULL * 0.6;
        if (rx > room || rx < -room || ry > room || ry < -room) continue;
        const d = Math.hypot(rx, ry);
        if (d >= room) continue;
        const f = (room - d) / room;
        crowd = Math.max(crowd, f);
        if (d < 1e-4) { px += Math.cos(u.id) * f; py += Math.sin(u.id) * f; } else { px += (rx / d) * f; py += (ry / d) * f; }
      }
      let tx = 0, ty = 0;
      const line = crowd > 0.08 ? firingLine(game, u) : null;
      let lx = 0, ly = 0, ld = 0;
      if (line) {
        lx = line.x - u.x; ly = line.y - u.y; ld = Math.hypot(lx, ly) || 1e-3; lx /= ld; ly /= ld;
        const along = px * lx + py * ly;
        if (along < 0) {
          // Backing off would leave range: go sideways instead.
          let lat = py * lx - px * ly;
          const s = Math.abs(lat) > 0.02 ? Math.sign(lat) : g.side || (u.id % 2 ? 1 : -1);
          g.side = s;
          lat += s * -along;
          px = -ly * lat; py = lx * lat;
        }
      }
      const pl = Math.hypot(px, py);
      // Once settled in a fight, a soldier stays put until truly crowded.
      g.shift = fights ? crowd > (g.shift ? 0.06 : 0.2) : crowd > 0.08;
      if (g.shift && pl > 0.03) {
        const v = D.Orders.speedOf(game, u) * 0.7 * Math.min(1, 0.4 + pl * 2);
        tx = (px / pl) * v; ty = (py / pl) * v;
      }
      const k = Math.min(1, dt * 5);
      g.vx += (tx - g.vx) * k; g.vy += (ty - g.vy) * k;
      if (g.vx * g.vx + g.vy * g.vy < 0.004 && !tx && !ty) { g.vx = g.vy = 0; continue; }
      let nx = u.x + g.vx * dt, ny = u.y + g.vy * dt;
      const hold = line || firingLine(game, u);
      if (hold) {
        const ox = nx - hold.x, oy = ny - hold.y, od = Math.hypot(ox, oy);
        const lim = Math.max(hold.r - 0.01, Math.hypot(u.x - hold.x, u.y - hold.y));
        if (od > lim) { nx = hold.x + (ox / od) * lim; ny = hold.y + (oy / od) * lim; }
      }
      if (walkable(game.map, nx, ny)) { u.x = nx; u.y = ny; } else g.vx = g.vy = 0;
    }
  }

  /** Ease a soldier and whatever it touches apart. Returns false to leave the pair to hard contact. */
  function ease(game, a, b, nx, ny, pen, ka, kb, iter) {
    if (a.pilot || b.pilot) return false;
    const fa = onFoot(a), fb = onFoot(b);
    if (!fa && !fb) return false;
    if (iter > 0) return true;
    const ga = fa ? gait(a) : null, gb = fb ? gait(b) : null;
    const wa = fa && walking(game, a), wb = fb && walking(game, b);
    if ((wa && ga.ghost > 0) || (wb && gb.ghost > 0)) return true;
    const most = 0.4 * 0.7 * D.config.DT_SEC;
    const push = (u, g, w, sx, sy, len) => {
      if (w && g.hx * sx + g.hy * sy < 0) {
        // A walker is turned aside, never pushed back.
        let lat = sy * g.hx - sx * g.hy;
        if (Math.abs(lat) < 0.2) lat = (g.side || (u.id % 2 ? 1 : -1)) * 0.2;
        const s = Math.sign(lat);
        sx = -g.hy * s; sy = g.hx * s;
      }
      if (g.eased !== game.tick) { g.eased = game.tick; g.left = most; }
      len = Math.min(len, g.left);
      if (len <= 0) return;
      g.left -= len;
      const x = u.x + sx * len, y = u.y + sy * len;
      if (walkable(game.map, x, y)) { u.x = x; u.y = y; }
    };
    if (fa && fb) {
      const sa = wa === wb ? 0.5 : wa ? 1 : 0;
      if (sa) push(a, ga, wa, -nx, -ny, pen * sa);
      if (sa < 1) push(b, gb, wb, nx, ny, pen * (1 - sa));
      return true;
    }
    // Against a vehicle the soldier gives way.
    if (fa) push(a, ga, wa, -nx, -ny, pen * ka);
    else push(b, gb, wb, nx, ny, pen * kb);
    return true;
  }

  // ---- Escorts getting round corners ----------------------------
  const escorts = new WeakMap(); // unit -> how it is keeping up
  function keeping(o) {
    let e = escorts.get(o);
    if (!e) escorts.set(o, (e = { round: -1 }));
    return e;
  }
  function escort(o, leader) {
    o.order = { type: 'follow', targetId: leader.id, escort: true };
    o.orders = [o.order];
    o.path = [];
    o.stuck = false;
    o.stuckReason = null;
  }

  D.Pilot = {
    SQUAD_RADIUS,
    SWITCH_RADIUS,
    BODY_RADIUS,
    canStand,

    /** The weapon as the commander fires it: longer reach, and usually the same damage. */
    weaponOf(u) {
      const def = u && D.config.units[u.type];
      const w = def && def.weapon;
      if (!w) return null;
      let r = reach.get(w);
      if (!r || r.range !== w.range * D.config.pilot.rangeScale) {
        reach.set(w, (r = Object.assign({}, w, { range: w.range * D.config.pilot.rangeScale })));
        const own = tuned(u.type);
        if (own.damage != null) r.damage = own.damage;
      }
      return r;
    },

    /** Chance that a shot aimed at a weak spot `dist` tiles off finds it. */
    precision(u, dist) {
      const w = D.Pilot.weaponOf(u);
      if (!w) return 0;
      const sure = D.config.units[u.type].weapon.range;
      if (dist <= sure || w.range <= sure) return 1;
      const k = Math.min(1, (dist - sure) / (w.range - sure));
      return 1 + (D.config.pilot.farPrecision - 1) * k;
    },

    /** How far the driver sees from the vehicle, in tiles. */
    sightOf(u) {
      const def = D.config.units[u.type] || {};
      const w = D.Pilot.weaponOf(u);
      return Math.max((def.sight || 3) + D.config.pilot.sightMargin, w ? w.range + D.config.pilot.sightMargin : 8);
    },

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
        turn: 0, // eased steering, -1..1
        align: false, // bringing the hull round to the aim
        boost: false,
        charge: 1, // overdrive left, 0..1
        spent: false,
        speed: 0,
        aim: u.facing,
        blocked: false,
        escort: [],
        sent: [],
        hpScale: tuned(u.type).hpScale || D.config.pilot.hpScale,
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

    /** Move the commander into another vehicle, taking the squad along. */
    transfer(game, from, to) {
      if (!from || !from.pilot || from === to || !D.Pilot.canPilot(game, to)) return false;
      const escorts = from.pilot.escort.filter((id) => id !== to.id);
      const sent = (from.pilot.sent || []).filter((id) => id !== to.id);
      const charge = from.pilot.charge;
      if (!D.Pilot.enter(game, to)) return false;
      to.pilot.escort = escorts;
      to.pilot.sent = sent;
      to.pilot.charge = charge;
      for (const id of escorts) {
        const o = D.Entities.getById(game, id);
        if (o && o.order && o.order.type === 'follow' && o.order.targetId === from.id) escort(o, to);
      }
      return true;
    },

    /** The nearest other vehicle the commander could take over from (x, y), armed ones first. */
    nearestVehicle(game, x, y, radius) {
      let best = null, bd = Infinity;
      for (const o of game.units) {
        if (o.pilot || !D.Pilot.canPilot(game, o) || D.Combat.isImmobile(o)) continue;
        const d = Math.hypot(o.x - x, o.y - y);
        if (d > (radius || SWITCH_RADIUS)) continue;
        const score = d + (isArmed(o) ? 0 : 1000);
        if (score < bd) (bd = score), (best = o);
      }
      return best;
    },

    /** throttle: +1 forward, -1 reverse. steer: +1 right, -1 left. opts: { boost, align }. */
    setInput(u, throttle, steer, aim, opts) {
      if (!u || !u.pilot) return;
      if (opts) {
        u.pilot.boost = !!opts.boost;
        u.pilot.align = !!opts.align;
      }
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
      if (immobile) (p.throttle = p.steer = 0), (p.align = false);
      const C = D.config.pilot;
      // Overdrive runs on a charge. Run dry, it has to recover some before it answers again.
      if (p.charge == null) p.charge = 1;
      if (p.spent && p.charge >= 0.3) p.spent = false;
      p.boosting = !!p.boost && !p.spent && p.throttle > 0;
      p.charge = p.boosting ? Math.max(0, p.charge - dt / C.boostSec) : Math.min(1, p.charge + dt / C.boostRecover);
      if (p.boosting && p.charge <= 0) p.spent = true;
      const top = (def ? D.Orders.speedOf(game, u) : 1) * (p.boosting ? C.boostScale : 1);
      const target = p.throttle >= 0 ? p.throttle * top : p.throttle * top * 0.5;
      const braking = p.throttle === 0 || (p.speed !== 0 && Math.sign(target) !== Math.sign(p.speed));
      const rate = h.accel * (braking ? 1.8 : 1) * dt;
      if (p.speed < target) p.speed = Math.min(target, p.speed + rate);
      else if (p.speed > target) p.speed = Math.max(target, p.speed - rate);

      // Map y grows downward, so a larger facing turns clockwise (to the right).
      // Steering eases in and out, so a tap makes a small correction.
      const dir = p.speed < -0.05 ? -1 : 1;
      let want = p.steer * dir, cap = Infinity;
      if (!p.steer && p.align) {
        const off = angleDiff(u.facing, p.aim);
        cap = Math.abs(off);
        want = Math.max(-1, Math.min(1, off * 3));
      }
      const cur = p.turn || 0;
      const easing = Math.abs(want) > Math.abs(cur) && want * cur >= 0;
      const slew = dt / (easing ? STEER_IN : STEER_OUT);
      p.turn = immobile ? 0 : cur + Math.max(-slew, Math.min(slew, want - cur));
      if (p.turn) {
        let step = p.turn * h.turn * dt;
        if (cap < Infinity && step * want > 0 && Math.abs(step) > cap) step = Math.sign(step) * cap;
        u.facing = wrapAngle(u.facing + step);
      }

      // The formation waits while the commander turns on the spot, so that it
      // swings round once, after the turn, instead of sweeping through the lane.
      if (p.escort.length) {
        if (p.form == null) (p.form = u.facing), (p.formWait = 0);
        if (p.throttle) (p.form = u.facing), (p.formWait = 0);
        else if (p.steer || Math.abs(want) > 0.05) p.formWait = FORM_WAIT;
        else if ((p.formWait -= dt) <= 0) (p.form = u.facing), (p.formWait = 0);
      } else p.form = null;

      p.blocked = false;
      if (p.speed !== 0) {
        const len = Math.abs(p.speed) * dt;
        const hx = Math.cos(u.facing) * Math.sign(p.speed), hy = Math.sin(u.facing) * Math.sign(p.speed);
        const nx = u.x + hx * len;
        const ny = u.y + hy * len;
        const map = game.map;
        const open = (x, y) => canStand(map, u, x, y) && !(game.wrecks && !game.wrecks.free(u, x, y));
        if (game.wrecks && canStand(map, u, nx, ny) && game.wrecks.stop(u, nx, ny)) {
          // Held against a wreck.
        } else if (canStand(map, u, nx, ny)) {
          u.x = nx;
          u.y = ny;
        } else {
          p.blocked = true;
          // Glance along a wall, keeping most of the pace the angle allows.
          const alongX = Math.abs(hx) > 0.2 && open(nx, u.y);
          const alongY = Math.abs(hy) > 0.2 && open(u.x, ny);
          if (alongX || alongY) {
            const onX = alongX && (!alongY || Math.abs(hx) >= Math.abs(hy));
            const share = Math.abs(onX ? hx : hy);
            const go = Math.sign(onX ? hx : hy) * len * Math.min(1, share * 1.15);
            if (onX) u.x = open(u.x + go, u.y) ? u.x + go : nx;
            else u.y = open(u.x, u.y + go) ? u.y + go : ny;
            // Scrub off speed in proportion to how squarely the wall is met.
            const keep = top * Math.max(0.35, share);
            if (Math.abs(p.speed) > keep) p.speed *= Math.max(keep / Math.abs(p.speed), 1 - 3 * dt);
          } else {
            // Clipping a corner: ease sideways around it when a little room would clear it.
            let side = 0;
            for (let k = 0.05; k <= CORNER + 1e-9 && !side; k += 0.05) {
              for (const s of [1, -1]) {
                const ox = u.x - hy * k * s, oy = u.y + hx * k * s;
                if (open(ox, oy) && open(ox + hx * 0.25, oy + hy * 0.25)) { side = s; break; }
              }
            }
            const sx = u.x - hy * side * len * 0.8, sy = u.y + hx * side * len * 0.8;
            if (side && open(sx, sy)) {
              u.x = sx;
              u.y = sy;
            } else p.speed = 0;
          }
        }
      }
    },

    /** Before units move: soldiers near the commander walk their own way this tick. */
    beginFoot(game, u) {
      const near = [];
      for (const o of game.units) {
        if (o.hp <= 0) continue;
        const dx = o.x - u.x, dy = o.y - u.y;
        if (dx * dx + dy * dy < (PHYSICS_RADIUS + 2) * (PHYSICS_RADIUS + 2)) near.push(o);
      }
      index(u, near);
      foot = { game, me: u };
    },
    endFoot() {
      foot = null;
    },
    onFoot: footOf,
    fight,
    /** Mark an attack order as one the unit took up by itself. */
    chose(u, order) {
      if (onFoot(u)) own.add(order);
    },
    /** An enemy in reach that soldier u, advancing to attack, should stop and fight. */
    engage(game, u) {
      if (!footOf(game, u) || ((game.tick | 0) + u.id) % 4) return null;
      return pickFoe(game, u, D.config.units[u.type].weapon.range, null);
    },
    /** A soldier whose target has just fallen turns on another in reach where it stands. */
    rearm(game, u) {
      if (!footOf(game, u) || !u.order || !own.has(u.order)) return false;
      const c = pickFoe(game, u, D.config.units[u.type].weapon.range, null);
      if (!c) return false;
      retarget(u, c);
      const g = gait(u), kept = g.cover;
      g.order = u.order; g.look2 = 0; g.seek = (game.tick | 0) + 20; g.spot = null;
      stand(u, g, c);
      g.cover = kept;
      return true;
    },
    /** Walk a soldier one step along its path. False when the ordinary way applies. */
    walk(game, u, dt) {
      if (!footOf(game, u) || (u.order && u.order.escort)) return false;
      walk(game, u, dt);
      return true;
    },
    /** Send a soldier straight at a target it can walk to. */
    chase(game, u, x, y) {
      if (!footOf(game, u)) return false;
      const d = Math.hypot(x - u.x, y - u.y);
      if (d > 10) return false;
      const g = gait(u), end = u.path.length === 1 && u.path === g.line ? u.path[0] : null;
      if (!end || Math.hypot(end.x - x, end.y - y) > 0.3 || (game.tick + u.id) % 10 === 0) {
        if (!openLine(game.map, u.x, u.y, x, y)) return false;
      }
      if (end) { end.x = x; end.y = y; } else u.path = g.line = [{ x, y }];
      return true;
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
      const h = leader.pilot.form != null ? leader.pilot.form : leader.facing;
      const at = walkable(game.map, slot.x, slot.y) ? slot : { x: leader.x - Math.cos(h) * 1.2, y: leader.y - Math.sin(h) * 1.2 };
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
      const e = keeping(o);
      let clear = d < 8 && game.tick >= e.round;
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
      const keep = (D.Crash && D.Crash.covers(o, leader) ? (D.Crash.size(o.type)[0] + D.Crash.size(leader.type)[0]) / 10 : body(o).r + body(leader).r) + 0.5;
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
      } else {
        // The line clipped a corner between samples: go round it by the path for a while.
        e.round = game.tick + 30;
        D.Orders.ensurePath(game, o, slot.x, slot.y, allowRepath);
        D.Orders.followPath(game, o, dt);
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
      makeRoom(game, u, near, D.config.DT_SEC);
      makeWay(game, u, near);
      if (D.Crash) {
        D.Crash.resolve(game, u);
        if (u.hp <= 0) return;
      }
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 0; i < near.length; i++) {
          const a = near[i];
          const ba = body(a);
          for (let j = i + 1; j < near.length; j++) {
            const b = near[j];
            let dx = b.x - a.x;
            if (dx > WIDEST || dx < -WIDEST) continue;
            const bb = body(b);
            const min = ba.r + bb.r;
            if (dx > min || dx < -min) continue;
            if (D.Crash && Math.abs(dx) < min && D.Crash.covers(a, b)) continue;
            let dy = b.y - a.y;
            if (dy > min || dy < -min) continue;
            const d = Math.hypot(dx, dy);
            if (d >= min) continue;
            const nx = d > 1e-5 ? dx / d : Math.cos(a.id + b.id);
            const ny = d > 1e-5 ? dy / d : Math.sin(a.id + b.id);
            const pen = min - d;
            // Friends give way to their commander.
            const friendly = a.owner === b.owner && !!(a.pilot || b.pilot);
            const heft = friendly ? 4 : 1.5;
            const ma = ba.m * (a.pilot ? heft : 1);
            const mb = bb.m * (b.pilot ? heft : 1);
            const ka = mb / (ma + mb);
            const kb = ma / (ma + mb);
            if (ease(game, a, b, nx, ny, pen, ka, kb, iter)) continue;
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
                if (friendly && !D.Combat.isImmobile(other)) {
                  pl.pilot.impact = Math.max(pl.pilot.impact || 0, Math.abs(pl.pilot.speed) * ratio * head * 0.3);
                  pl.pilot.speed *= 1 - 0.12 * ratio * head;
                } else {
                  pl.pilot.impact = Math.max(pl.pilot.impact || 0, Math.abs(pl.pilot.speed) * ratio * head);
                  pl.pilot.speed *= 1 - 0.35 * ratio * head;
                }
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
      const w = D.Pilot.weaponOf(u);
      if (!w || !u.weapon) return { ok: false, reason: 'unarmed' };
      const t = hostileTarget(game, u, aim && aim.targetId);
      let x = aim && aim.x != null ? aim.x : u.x + Math.cos(u.pilot.aim) * w.range;
      let y = aim && aim.y != null ? aim.y : u.y + Math.sin(u.pilot.aim) * w.range;
      if (t) {
        const c = center(t);
        const dist = Math.hypot(c.x - u.x, c.y - u.y);
        if (D.Combat.inWeaponRange(w, dist)) {
          let part = aim.part;
          const chance = D.Pilot.precision(u, dist);
          // Past normal range the round may stray off the weak spot and strike plain armor.
          const strayed = (part === 'track' || part === 'crew') && chance < 1 && Math.random() >= chance;
          if (strayed) part = 'stray';
          const r = D.Combat.fireManual(game, u, t, c.x, c.y, part);
          if (strayed && r.ok) r.strayed = true;
          return r;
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
      const mine = new Set(u.pilot.escort.concat(u.pilot.sent || []));
      const out = [];
      for (const o of game.units) {
        if (o === u || o.owner !== u.owner || o.hp <= 0 || o.pilot || !isArmed(o) || D.Combat.isImmobile(o)) continue;
        const d = Math.hypot(o.x - u.x, o.y - u.y);
        if (d <= SQUAD_RADIUS || (mine.has(o.id) && d <= ESCORT_LEASH)) out.push(o);
      }
      return out;
    },

    /** kind: 'fire' | 'advance' | 'follow' | 'hold'. Returns { count, kind }. */
    command(game, u, kind, aim) {
      const squad = D.Pilot.squad(game, u);
      const ids = squad.map((o) => o.id);
      if (!ids.length) return { count: 0, kind };
      if (kind === 'follow') {
        // Nearest units take the front slots.
        squad.sort((a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y));
        u.pilot.escort = squad.map((o) => o.id);
        u.pilot.sent = [];
        for (const o of squad) escort(o, u);
        return { count: ids.length, kind };
      }
      if (kind === 'hold') {
        u.pilot.escort = [];
        u.pilot.sent = ids;
        D.Orders.stop(game, ids);
        return { count: ids.length, kind };
      }
      if (kind === 'advance') {
        const t = hostileTarget(game, u, aim && aim.targetId);
        if (t) return Object.assign(D.Pilot.command(game, u, 'fire', aim), { kind });
        const at = aim && aim.x != null && aim.y != null ? openGround(game.map, aim.x, aim.y) : null;
        if (!at) return { count: 0, kind, blocked: true };
        u.pilot.escort = [];
        u.pilot.sent = ids;
        D.Orders.issue(game, ids, { type: 'attack-move', x: at.x, y: at.y });
        return { count: ids.length, kind, x: at.x, y: at.y };
      }
      if (kind === 'fire') {
        const t = hostileTarget(game, u, aim && aim.targetId);
        if (t) {
          u.pilot.sent = ids;
          D.Orders.issue(game, ids, { type: 'attack', targetId: t.id });
          return { count: ids.length, kind, targetId: t.id };
        }
        if (!aim || aim.x == null || aim.y == null) return { count: 0, kind };
        u.pilot.escort = [];
        u.pilot.sent = ids;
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

    /**
     * Direct a strike group from the air: the armed friends nearest the mark, up to `max`.
     * Attacks aim.targetId when it is a visible hostile, otherwise advances on (aim.x, aim.y).
     */
    direct(game, owner, aim, max) {
      if (!D.Pilot.available(game) || !aim) return { count: 0 };
      const t = hostileTarget(game, { owner }, aim.targetId);
      const at = t ? center(t) : aim.x != null && aim.y != null ? openGround(game.map, aim.x, aim.y) : null;
      if (!at) return { count: 0, blocked: true };
      const group = game.units
        .filter((o) => o.owner === owner && o.hp > 0 && !o.pilot && isArmed(o) && o.type !== 'saboteur' && !D.Combat.isImmobile(o))
        .map((o) => ({ o, d: Math.hypot(o.x - at.x, o.y - at.y) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, max || 12);
      if (!group.length) return { count: 0 };
      const ids = group.map((g) => g.o.id);
      D.Orders.issue(game, ids, t ? { type: 'attack', targetId: t.id } : { type: 'attack-move', x: at.x, y: at.y });
      return { count: ids.length, ids, targetId: t ? t.id : null, x: at.x, y: at.y };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
