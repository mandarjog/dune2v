/* global Dune2 */
/**
 * Solid hulls around the piloted vehicle.
 * Vehicles near the commander meet hull to hull: whoever drove into the other stops
 * there, and a hard hit damages both. Where the 3D view draws a hull, that drawn hull
 * is the body that collides; otherwise the simulated unit is. Positions are map tiles.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const M = 10; // meters per tile
  const RANGE = 14; // tiles around the commander in which hulls are solid
  const SOLID = 20; // tiles out to which drawn hulls are solid
  const CELL = 1.5;
  const GENTLE = 3; // m/s of closing speed below which a touch does no harm
  const AGAIN = 1.5; // seconds before the same two hulls can hurt each other again
  const PAUSE = 0.8; // seconds a driver sits still after a hit
  const LEASH = 0.4;
  const ROAM = 0.8; // how far a unit may get ahead of its held-up hull

  /** Half length and half width of each hull in meters, and its mass. */
  const HULL = {
    trike: [2.1, 1.05, 1],
    quad: [2.55, 1.15, 1.6],
    combatTank: [3.8, 1.9, 4],
    siegeTank: [4.4, 2.2, 6],
    harvester: [3.9, 1.75, 6],
    mcv: [3.9, 1.9, 5],
  };
  const OTHER = [3.4, 1.8, 2];

  const isVehicle = (u) => {
    const def = D.config.units[u.type];
    return !!def && def.kind === 'vehicle';
  };
  const size = (type) => HULL[type] || OTHER;
  const walkable = (map, x, y) => D.Map.isWalkable(map, Math.floor(x), Math.floor(y));

  const hit = { d: 0, nx: 0, ny: 0 };
  /**
   * How deep box A at (ax, ay) sinks into box B; <= 0 when apart. Boxes carry
   * c, s (heading), l, w. The normal left in `hit` points from A to B.
   */
  function sink(A, ax, ay, B, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const reach = A.r + B.r;
    if (dx * dx + dy * dy > reach * reach) return (hit.d = -1);
    const par = Math.abs(A.c * B.c + A.s * B.s), per = Math.abs(A.c * B.s - A.s * B.c);
    let best = Infinity, ux = 0, uy = 0;
    let t = dx * A.c + dy * A.s, o = A.l + B.l * par + B.w * per - Math.abs(t);
    if (o <= 0) return (hit.d = o);
    best = o; ux = t < 0 ? -A.c : A.c; uy = t < 0 ? -A.s : A.s;
    t = dy * A.c - dx * A.s; o = A.w + B.l * per + B.w * par - Math.abs(t);
    if (o <= 0) return (hit.d = o);
    if (o < best) { best = o; ux = t < 0 ? A.s : -A.s; uy = t < 0 ? -A.c : A.c; }
    t = dx * B.c + dy * B.s; o = B.l + A.l * par + A.w * per - Math.abs(t);
    if (o <= 0) return (hit.d = o);
    if (o < best) { best = o; ux = t < 0 ? -B.c : B.c; uy = t < 0 ? -B.s : B.s; }
    t = dy * B.c - dx * B.s; o = B.w + A.l * per + A.w * par - Math.abs(t);
    if (o <= 0) return (hit.d = o);
    if (o < best) { best = o; ux = t < 0 ? B.s : -B.s; uy = t < 0 ? -B.c : B.c; }
    hit.d = best; hit.nx = ux; hit.ny = uy;
    return best;
  }

  function box(type, k) {
    const [l, w, m] = size(type);
    return { l: l * k, w: w * k, r: Math.hypot(l, w) * k, m, c: 1, s: 0 };
  }
  function face(b, h) {
    b.h = h; b.c = Math.cos(h); b.s = Math.sin(h);
  }

  /** Damage each of two equal hulls takes when they meet at `v` m/s. */
  function harm(v) {
    if (v < GENTLE) return 0;
    const full = (D.config.pilot && D.config.pilot.crashDamage) != null ? D.config.pilot.crashDamage : 16;
    return Math.min(full * 4, full * Math.pow((v - 2) / 5.2, 1.5));
  }

  let live = null;

  class Field {
    constructor(game, me) {
      this.game = game;
      this.map = game.map;
      this.me = me;
      this.bodies = new Map(); // unit -> body
      this.drawn = new Map(); // unit -> drawn hull
      this.pairs = new Map();
      this.events = [];
      this.list = [];
      this.cells = new Map();
      this.time = 0;
      this.hulks = []; // drawn wrecks, as bodies other drawn hulls stop against
    }

    /** Keep one body for each wreck standing near the commander. */
    wrecks() {
      const W = this.game.wrecks && this.game.wrecks.list;
      if (!W || !W.length) { this.hulks.length = 0; return; }
      const old = this.hulks, out = [];
      for (const w of W) {
        const r = w.key, v = r && r.v;
        if (!v || !v.u || Math.abs(w.x - this.me.x) > SOLID + 3 || Math.abs(w.y - this.me.y) > SOLID + 3) continue;
        let h = old.find((q) => q.wreck === w);
        if (!h) {
          h = D.FPDrive.body(v.u.type);
          h.fixed = false; h.wreck = w;
          h.x = h.lx = w.x * M; h.z = h.lz = w.y * M;
          h.heading = v.hull != null ? v.hull : v.drive ? v.drive.heading : v.u.facing || 0;
          face(h.box, h.heading);
          h.c = h.box.c; h.n = h.box.s;
        }
        out.push(h);
      }
      this.hulks = out;
    }

    /**
     * A hull about to be drawn for the first time on ground another hull takes up
     * is set down on the nearest free spot instead.
     */
    settleIn(u, s) {
      const near = [];
      const me = this.me;
      const add = (type, x, z, h) => {
        if (Math.abs(x - s.x) > 22 || Math.abs(z - s.z) > 22) return;
        const b = box(type, 1); face(b, h);
        near.push({ b, x, z });
      };
      add(me.type, me.x * M, me.y * M, me.facing || 0);
      for (const h of this.hulks) add(h.type, h.x, h.z, h.heading);
      for (const o of this.game.units) {
        if (o === u || o === me || o.hp <= 0 || Math.abs(o.x - u.x) > 3 || Math.abs(o.y - u.y) > 3 || !isVehicle(o)) continue;
        const h = this.drawn.get(o);
        if (h) add(o.type, h.x, h.z, h.heading);
        else add(o.type, o.x * M, o.y * M, o.facing || 0);
      }
      if (!near.length) return;
      const A = box(u.type, 1); face(A, s.heading);
      const sunk = (x, z) => { let d = 0; for (const q of near) d = Math.max(d, sink(A, x, z, q.b, q.x, q.z)); return d; };
      const now = sunk(s.x, s.z);
      if (now <= 0.3) return;
      let best = null, least = now - 0.3;
      for (let ring = 1; ring <= 10; ring += 1) {
        for (let i = 0; i < 16; i++) {
          // Straight back or ahead first, then further round.
          const off = ((i + 1) >> 1) * (i % 2 ? 1 : -1) * (Math.PI / 8);
          const a = s.heading + Math.PI + off, x = s.x + Math.cos(a) * ring, z = s.z + Math.sin(a) * ring;
          const d = sunk(x, z);
          if (d >= least && d > 0) continue;
          if (!this.open(s.x / M, s.z / M, x / M, z / M) || !walkable(this.map, x / M, z / M)) continue;
          best = { x, z }; least = d;
          if (d <= 0) break;
        }
        if (best && least <= 0) break;
      }
      if (best) { s.x = s.lx = best.x; s.z = s.lz = best.z; }
    }

    body(u) {
      let b = this.bodies.get(u);
      if (!b) {
        b = Object.assign(box(u.type, 1 / M), { u, x: u.x, y: u.y, ox: u.x, oy: u.y, vx: 0, vy: 0, wait: 0, held: 0, side: 0, on: null, round: 0, calm: 0 });
        face(b, u.facing || 0);
        this.bodies.set(u, b);
      }
      return b;
    }

    /** Where the body stands. */
    pose(b) {
      const h = this.drawn.get(b.u);
      if (h && !b.u.pilot) {
        b.x = h.x / M; b.y = h.z / M;
        face(b, h.heading);
        b.vx = (b.c * h.speed) / M; b.vy = (b.s * h.speed) / M;
        b.shown = h;
      } else {
        b.x = b.u.x; b.y = b.u.y;
        b.shown = null;
      }
      return b;
    }

    begin() {
      const me = this.me;
      this.list.length = 0;
      this.cells.clear();
      for (const u of this.game.units) {
        if (u.hp <= 0 || ((Math.abs(u.x - me.x) > RANGE || Math.abs(u.y - me.y) > RANGE) && !this.drawn.has(u)) || !isVehicle(u)) continue;
        if (D.FPRollout && D.FPRollout.has(u)) continue; // still driving out of its factory
        const b = this.body(u);
        b.ox = u.x; b.oy = u.y; b.oh = b.h;
        this.list.push(b);
      }
      this.meBody = this.body(me);
      if (!this.list.includes(this.meBody)) {
        this.meBody.ox = me.x; this.meBody.oy = me.y; this.meBody.oh = this.meBody.h;
        this.list.push(this.meBody);
      }
    }

    index() {
      this.cells.clear();
      for (const b of this.list) {
        const k = Math.floor(b.x / CELL) * 4096 + Math.floor(b.y / CELL);
        const a = this.cells.get(k);
        if (a) a.push(b); else this.cells.set(k, [b]);
      }
    }

    around(x, y, out) {
      out.length = 0;
      const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
      for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
        const l = this.cells.get((i + a) * 4096 + j + c);
        if (l) for (const b of l) out.push(b);
      }
      return out;
    }

    /** The body that `b` would drive into going from (x0, y0) to (x1, y1). */
    blocker(b, x0, y0, x1, y1, near) {
      let worst = null, most = 0, nx = 0, ny = 0;
      for (const o of near) {
        if (o === b || o.u.hp <= 0) continue;
        const d = sink(b, x1, y1, o, o.x, o.y);
        if (d <= 0.002) continue;
        const hx = hit.nx, hy = hit.ny;
        const was = sink(b, x0, y0, o, o.x, o.y);
        if (was > 0.002 && d <= was + 1e-5) continue;
        if (d > most) (most = d), (worst = o), (nx = hx), (ny = hy);
      }
      hit.nx = nx; hit.ny = ny; hit.d = most;
      return worst;
    }

    canGo(u, x, y) {
      const W = this.game.wrecks;
      return (u.pilot ? D.Pilot.canStand(this.map, u, x, y) : walkable(this.map, x, y)) && (!W || W.free(u, x, y));
    }

    /** Hand out formation slots so that escorts cross one another's way as little as possible. */
    arrange() {
      const me = this.me, ids = me.pilot.escort;
      if (!ids || ids.length < 2 || ids.length > 40) return;
      const us = ids.map((id) => D.Entities.getById(this.game, id));
      if (us.some((u) => !u)) return;
      const slots = us.map((u) => D.Pilot.slotOf(this.game, u, me));
      const cost = (u, k) => (u.x - slots[k].x) ** 2 + (u.y - slots[k].y) ** 2;
      for (let pass = 0; pass < 3; pass++) {
        let swapped = false;
        for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) {
          const now = cost(us[i], i) + cost(us[j], j), then = cost(us[i], j) + cost(us[j], i);
          if (then < now - 0.5) {
            [us[i], us[j]] = [us[j], us[i]];
            ids[i] = us[i].id; ids[j] = us[j].id;
            swapped = true;
          }
        }
        if (!swapped) break;
      }
    }

    /** Whether the straight way between two points stays on open ground. */
    open(ax, ay, bx, by) {
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.4);
      for (let i = 1; i <= n; i++) if (!walkable(this.map, ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n)) return false;
      return true;
    }

    /** The end of `u`'s path moved over to (x, y), or null when that is not straightforward. */
    retarget(u, x, y) {
      const p = u.path.slice(0, -1);
      // Over open ground a plain move heads straight for its place instead of bunching on the shared route.
      const plain = u.order.type === 'move';
      if (Math.hypot(u.x - x, u.y - y) < (plain ? 16 : 8) && this.open(u.x, u.y, x, y)) return [{ x, y }];
      while (p.length && Math.hypot(p[p.length - 1].x - x, p[p.length - 1].y - y) < 1.25) p.pop();
      for (let q = 0; q < p.length; q++) {
        if (Math.hypot(p[q].x - x, p[q].y - y) < (plain ? 8 : 4) && this.open(p[q].x, p[q].y, x, y)) { p.length = q + 1; break; }
      }
      const l = p.length ? p[p.length - 1] : u;
      if (!this.open(l.x, l.y, x, y)) return null;
      p.push({ x, y });
      return p;
    }

    /**
     * Deal out the places of a group move so that few ways cross: the hulls in
     * front take the far side and those on the left stay on the left.
     */
    deal(again) {
      const groups = new Map();
      for (const b of this.list) {
        const u = b.u, o = u.order;
        if (!b.shown || !o || o.groupX == null || !u.path || !u.path.length) continue;
        if (o.type !== 'move' && !(o.type === 'attack-move' && u.owner === this.me.owner)) continue;
        if (u._altGoalTried || u._groupGoalTried || u.harvest || b.done === o || D.Combat.isImmobile(u)) continue;
        const k = u.owner + ':' + o.groupX + ',' + o.groupY;
        const g = groups.get(k);
        if (g) g.push(b); else groups.set(k, [b]);
      }
      for (const g of groups.values()) {
        if (g.length < 2 || g.length > 120) continue;
        const fresh = g.some((b) => b.dealt !== b.u.order);
        if (!fresh && !again) continue;
        const at = g.map((b) => ({ x: b.u.order.x, y: b.u.order.y }));
        const cost = (b, k) => (b.x - at[k].x) ** 2 + (b.y - at[k].y) ** 2;
        const worth = fresh ? 0.3 : 3;
        let any = false;
        for (let pass = 0; pass < 8; pass++) {
          let swapped = false;
          for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
            if (cost(g[i], j) + cost(g[j], i) < cost(g[i], i) + cost(g[j], j) - worth) {
              const t = at[i]; at[i] = at[j]; at[j] = t;
              swapped = any = true;
            }
          }
          if (!swapped) break;
        }
        for (const b of g) b.dealt = b.u.order;
        const plain = fresh && g[0].u.order.type === 'move';
        if (!any && !plain) continue;
        const ways = g.map((b, i) => {
          const u = b.u, same = at[i].x === u.order.x && at[i].y === u.order.y;
          if (same) return (plain && this.retarget(u, at[i].x, at[i].y)) || u.path;
          return this.retarget(u, at[i].x, at[i].y);
        });
        // All or nothing, so that no two hulls are sent to one place.
        if (ways.some((w) => !w)) continue;
        g.forEach((b, i) => { b.u.path = ways[i]; b.u.order.x = at[i].x; b.u.order.y = at[i].y; });
      }
    }

    /** Two hulls met at `v` m/s. */
    crash(a, b, v, x, y) {
      if (a.hp <= 0 || b.hp <= 0) return 0;
      const key = a.id < b.id ? a.id + ':' + b.id : b.id + ':' + a.id;
      const last = this.pairs.get(key);
      if (last != null && this.time - last < AGAIN) return 0;
      const base = harm(v);
      if (base <= 0) return 0;
      this.pairs.set(key, this.time);
      const ma = size(a.type)[2], mb = size(b.type)[2];
      const da = Math.max(1, Math.round((base * 2 * mb) / (ma + mb)));
      const db = Math.max(1, Math.round((base * 2 * ma) / (ma + mb)));
      if (this.events.length < 16) this.events.push({ a, b, v, x, y });
      for (const [t, o, d] of [[a, b, da], [b, a, db]]) {
        t.hp -= d;
        if (D.Combat.noteHurt) D.Combat.noteHurt(t);
        if (t.hp <= 0) {
          t.hp = 0;
          D.Combat.kill(this.game, t, o.owner !== t.owner ? o.owner : null);
        }
      }
      return da;
    }

    /** Stop the commander against whatever hull lies across this tick's move. */
    drive(b, near, dt) {
      const u = b.u, p = u.pilot;
      const x1 = u.x, y1 = u.y, h1 = u.facing;
      this.around(b.ox, b.oy, near);
      // Turning on the spot: ease off a neighbor rather than swing through it.
      face(b, h1);
      let x0 = b.ox, y0 = b.oy;
      if (Math.abs(h1 - b.oh) > 1e-6) {
        for (const o of near) {
          if (o === b || o.u.hp <= 0) continue;
          const d = sink(b, x0, y0, o, o.x, o.y);
          if (d <= 0.01) continue;
          const nx = hit.nx, ny = hit.ny;
          face(b, b.oh);
          const was = Math.max(0, sink(b, x0, y0, o, o.x, o.y));
          face(b, h1);
          if (d <= was + 1e-5) continue;
          const px = x0 - nx * (d - was), py = y0 - ny * (d - was);
          if (d - was < 0.05 && this.canGo(u, px, py) && !this.blocker(b, x0, y0, px, py, near)) (x0 = px), (y0 = py);
          else if (d > 0.04) { u.facing = b.oh; face(b, b.oh); p.turn = 0; break; }
        }
      }
      const mx = x1 - b.ox, my = y1 - b.oy, len = Math.hypot(mx, my);
      u.x = b.x = x0; u.y = b.y = y0;
      b.vx = b.vy = 0;
      if (len < 1e-7) return;
      const o = this.blocker(b, x0, y0, x0 + mx, y0 + my, near);
      if (!o) {
        if ((x0 === b.ox && y0 === b.oy) || this.canGo(u, x0 + mx, y0 + my)) (u.x = b.x = x0 + mx), (u.y = b.y = y0 + my);
        b.vx = mx / dt; b.vy = my / dt;
        return;
      }
      const nx = hit.nx, ny = hit.ny;
      // Close up to the point of contact.
      let lo = 0, hi = 1;
      for (let i = 0; i < 6; i++) {
        const t = (lo + hi) / 2;
        if (this.blocker(b, x0, y0, x0 + mx * t, y0 + my * t, near)) hi = t; else lo = t;
      }
      u.x = b.x = x0 + mx * lo; u.y = b.y = y0 + my * lo;
      const into = (mx * nx + my * ny) / len;
      const v = Math.max(0, ((mx / dt) - o.vx) * nx + ((my / dt) - o.vy) * ny) * M;
      const fresh = this.time - (b.touch == null ? -9 : b.touch) > 0.3;
      b.touch = this.time;
      if (fresh && v > 1) p.impact = Math.max(p.impact || 0, (v / M) * 0.9);
      const cx = (b.x + o.x) / 2, cy = (b.y + o.y) / 2;
      if (this.crash(u, o.u, v, cx, cy) && o.shown) o.shown.jolt = PAUSE;
      if (into < 0.45) {
        // A glancing scrape carries on along the other hull.
        const k = (mx * nx + my * ny) * (1 - lo) + 0.002;
        const sx = u.x + mx * (1 - lo) - nx * k, sy = u.y + my * (1 - lo) - ny * k;
        if (this.canGo(u, sx, sy) && !this.blocker(b, u.x, u.y, sx, sy, near)) {
          u.x = b.x = sx; u.y = b.y = sy;
          p.speed *= 1 - Math.min(0.5, 4 * into * dt);
          return;
        }
      }
      p.speed = 0;
      p.blocked = true;
    }

    /** A unit whose hull is drawn waits for that hull while it is held up. */
    tether(b, dt) {
      const u = b.u, h = b.shown;
      const dx = u.x - b.x, dy = u.y - b.y, now = Math.hypot(dx, dy);
      const moving = Math.abs(u.x - b.ox) + Math.abs(u.y - b.oy) > 1e-6 && u.path && (u.path.length || (u.order && u.order.escort));
      if (D.Combat.isImmobile(u)) {
        if (h.halted && now > 0.02 && now < 1) this.draw(b, 0, 1);
        return;
      }
      const idle = !(u.path && u.path.length) && !(u.order && (u.order.escort || u.order.type === 'move'));
      if (idle && now > 0.15 && (!h.mode || h.held > 1)) {
        // The hull has come to rest elsewhere; that is where the unit is.
        this.draw(b, 0, 1.5 * dt);
        return;
      }
      const end = u.path && u.path[u.path.length - 1];
      if (!h.held && end && Math.hypot(end.x - u.x, end.y - u.y) < 1.5) return;
      const leash = h.held ? LEASH : ROAM;
      if (now > leash) {
        if (h.held > 1 || moving || now > ROAM + 0.3) this.draw(b, leash, h.held > 1 ? 2 * dt : Infinity);
        if (h.held) u._noProgressSec = 0;
      }
      // A detour round a wreck is no reason to give up a distant goal.
      if (h.rounding && h.held >= 1.5 && u.order && u.order.x != null && (u.order.type === 'move' || u.order.type === 'attack-move')) {
        if (Math.hypot(u.order.x - u.x, u.order.y - u.y) < 1.8) b.done = u.order;
      } else if (h.held) this.settle(b, h.held);
      if (h.held > 1.2 && !b.done && this.time > (b.planAt || 0)) (b.planAt = this.time + 3), this.reroute(b);
    }

    draw(b, keep, most) {
      const u = b.u, dx = u.x - b.x, dy = u.y - b.y, d = Math.hypot(dx, dy);
      if (d <= keep) return;
      const go = Math.min(d - keep, most);
      const x = u.x - (dx / d) * go, y = u.y - (dy / d) * go;
      if (walkable(this.map, x, y)) (u.x = x), (u.y = y);
    }

    /** Give up on a goal that lies just past the hull in the way. */
    settle(b, held) {
      const u = b.u, o = u.order;
      if (held < 1.5 || !o || (o.type !== 'move' && o.type !== 'attack-move') || o.x == null) return;
      if (Math.hypot(o.x - u.x, o.y - u.y) < 1.5 + held * 0.6) b.done = o;
    }

    /** Bend the path of a held-up unit around the hulls standing in its way. */
    reroute(b) {
      const u = b.u, path = u.path;
      if (!D.FPWrecks || !path || !path.length || this.plans <= 0) return;
      this.plans--;
      const cs = [];
      for (const o of this.list) {
        if (o === b || Math.abs(o.x - b.x) > 6 || Math.abs(o.y - b.y) > 6) continue;
        if (Math.hypot(o.vx, o.vy) > 0.2 && !(o.shown && o.shown.held > 1)) continue;
        cs.push({ x: o.x, y: o.y, r: (o.l + o.w) * 0.5 + (b.l + b.w) * 0.45 });
      }
      if (b.shown) for (const h of this.hulks) {
        const x = h.x / M, y = h.z / M;
        if (Math.abs(x - b.x) > 6 || Math.abs(y - b.y) > 6) continue;
        cs.push({ x, y, r: (h.box.l + h.box.w) * 0.05 + (b.l + b.w) * 0.45 });
      }
      if (!cs.length) return;
      let j = 0;
      const covered = (p) => cs.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < c.r + 0.3);
      while (j < path.length - 1 && (Math.hypot(path[j].x - b.x, path[j].y - b.y) < 3 || covered(path[j]))) j++;
      const goal = path[j];
      if (covered(goal)) return;
      for (const room of [0.25, 0.1]) {
        const way = D.FPWrecks.around(this.map, cs, b.x, b.y, goal.x, goal.y, room);
        if (way && way.length) {
          u.path = way.concat(path.slice(j));
          if (walkable(this.map, b.x, b.y)) (u.x = b.x), (u.y = b.y);
          if (b.shown) {
            // Finish the swerve under way rather than swing straight back.
            b.shown.jam = 0;
            if (!b.shown.way) b.shown.by = null;
          } else (b.round = 0), (b.on = null);
          return;
        }
      }
    }

    /** A unit with no drawn hull. */
    follow(b, near, dt) {
      const u = b.u;
      let mx = u.x - b.ox, my = u.y - b.oy;
      let len = Math.hypot(mx, my);
      b.vx = b.vy = 0;
      b.x = b.ox; b.y = b.oy;
      if (b.wait > 0) {
        b.wait -= dt;
        u.x = b.ox; u.y = b.oy;
        u._noProgressSec = 0;
        return;
      }
      if (len < 1e-7) { b.held = Math.max(0, b.held - dt); return; }
      if (len > 1) { b.x = u.x; b.y = u.y; face(b, u.facing || 0); return; }
      // The hull comes round gradually.
      let turn = ((Math.atan2(my, mx) - b.h + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      if (Math.abs(turn) > Math.PI / 2 && len < 0.02) turn = 0;
      const was = b.h;
      this.around(b.ox, b.oy, near);
      face(b, was + Math.max(-2.5 * dt, Math.min(2.5 * dt, turn)));
      for (const o of near) {
        if (o === b) continue;
        const d = sink(b, b.x, b.y, o, o.x, o.y);
        if (d > 0.04) {
          const h = b.h;
          face(b, was);
          if (d > sink(b, b.x, b.y, o, o.x, o.y)) break;
          face(b, h);
        }
      }
      const dx = mx / len, dy = my / len;
      let o = this.blocker(b, b.x, b.y, b.x + mx, b.y + my, near);
      if (o || b.round > 0) {
        const q = o || b.on;
        const ox = q.x - b.x, oy = q.y - b.y;
        if (!o && (q.u.hp <= 0 || ox * dx + oy * dy < -0.1 || Math.hypot(ox, oy) > 2)) b.round = 0;
        else {
          b.round -= dt;
          const nx = o ? hit.nx : ox / Math.hypot(ox, oy), ny = o ? hit.ny : oy / Math.hypot(ox, oy);
          if (o && b.held === 0) {
            const v = Math.max(0, (mx / dt - o.vx) * nx + (my / dt - o.vy) * ny) * M;
            b.held = dt;
            if (this.crash(u, o.u, v, (b.x + o.x) / 2, (b.y + o.y) / 2)) {
              if (o.u.pilot) o.u.pilot.impact = Math.max(o.u.pilot.impact || 0, (v / M) * 0.9);
              b.wait = PAUSE;
              u.x = b.x; u.y = b.y;
              u._noProgressSec = 0;
              return;
            }
          }
          if (!b.side || (b.on !== q && b.round <= 0)) {
            const cross = dx * oy - dy * ox;
            b.side = Math.abs(cross) > 0.05 ? (cross > 0 ? -1 : 1) : 1;
          }
          b.on = q;
          if (o) b.round = 1;
          // Slide past along the face that was met.
          // Tangent that keeps the obstacle on the same hand all the way round.
          const od = Math.hypot(ox, oy) || 1;
          let tx = (-oy / od) * b.side, ty = (ox / od) * b.side;
          if (o) {
            const sx = -ny * b.side, sy = nx * b.side;
            tx = sx - nx * 0.3; ty = sy - ny * 0.3;
          } else { tx = tx * 0.5 + dx; ty = ty * 0.5 + dy; }
          const tl = Math.hypot(tx, ty) || 1;
          const rx = (tx / tl) * len, ry = (ty / tl) * len;
          b.calm = 0;
          b.held += dt;
          if (b.held > 1 && this.time > (b.planAt || 0)) {
            b.planAt = this.time + 3;
            const was = u.path;
            this.reroute(b);
            if (u.path !== was) return;
          }
          if (this.canGo(u, b.x + rx, b.y + ry) && !this.blocker(b, b.x, b.y, b.x + rx, b.y + ry, near)) {
            u.x = b.x = b.x + rx; u.y = b.y = b.y + ry;
            b.vx = rx / dt; b.vy = ry / dt;
            return;
          }
          if ((b.stuck = (b.stuck || 0) + dt) > 1) (b.side = -b.side), (b.stuck = 0);
          u.x = b.x; u.y = b.y;
          u._noProgressSec = 0;
          this.settle(b, b.held);
          return;
        }
      }
      u.x = b.x = b.x + mx; u.y = b.y = b.y + my;
      b.vx = mx / dt; b.vy = my / dt;
      if ((b.calm += dt) > 1) (b.held = b.stuck = b.side = 0), (b.on = null);
    }

    /** Ease apart hulls that were already inside one another. */
    part(b, near, dt) {
      if (b.shown || b.u.pilot || b.u.hp <= 0 || D.Combat.isImmobile(b.u)) return;
      for (const o of this.around(b.x, b.y, near)) {
        if (o === b || o.shown) continue;
        const d = sink(b, b.x, b.y, o, o.x, o.y);
        if (d <= 0.02) continue;
        const k = Math.min(d, 0.5 * dt);
        const x = b.x - hit.nx * k, y = b.y - hit.ny * k;
        if (this.canGo(b.u, x, y)) (b.u.x = b.x = x), (b.u.y = b.y = y);
        return;
      }
    }

    resolve(dt) {
      this.time += dt;
      this.plans = 2;
      // Hand out slots afresh the moment the formation swings round.
      const form = this.me.pilot.form;
      const swung = form != null && this.form != null && Math.abs(Math.atan2(Math.sin(form - this.form), Math.cos(form - this.form))) > 0.5;
      this.form = form;
      if ((this.sortIn = (this.sortIn || 0) - dt) <= 0 || swung) (this.sortIn = 1), this.arrange();
      const near = [];
      for (const b of this.list) {
        this.pose(b);
        if (!b.shown) (b.x = b.ox), (b.y = b.oy);
      }
      this.index();
      if ((this.dealIn = (this.dealIn || 0) - dt) <= 0) {
        this.dealIn = 0.25;
        const again = this.time >= (this.dealAt || 0);
        if (again) this.dealAt = this.time + 2;
        this.deal(again);
      }
      this.drive(this.meBody, near, dt);
      for (const b of this.list) {
        if (b === this.meBody || b.u.hp <= 0) continue;
        if (b.shown) this.tether(b, dt);
        else this.follow(b, near, dt);
      }
      for (const b of this.list) this.part(b, near, dt);
      if (this.bodies.size > this.list.length + 40) {
        const keep = new Set(this.list);
        for (const [u, b] of this.bodies) if (!keep.has(b)) this.bodies.delete(u);
      }
      if (this.pairs.size > 200) for (const [k, t] of this.pairs) if (this.time - t > AGAIN) this.pairs.delete(k);
    }
  }

  function fieldFor(game, me) {
    if (!live || live.game !== game || live.map !== game.map || live.me !== me) {
      const drawn = live && live.game === game && live.map === game.map ? live.drawn : null;
      live = new Field(game, me);
      if (drawn) live.drawn = drawn;
    }
    return live;
  }

  D.Crash = {
    RANGE, GENTLE, PAUSE, hit, sink, box, face, size, harm, isVehicle,

    /** Before units move this tick. */
    begin(game, me) {
      fieldFor(game, me).begin();
    },
    /** After units have moved. */
    resolve(game, me) {
      if (live && live.game === game && live.me === me) live.resolve(D.config.DT_SEC);
    },
    /** Whether hulls a and b are settled here rather than by plain circles. */
    covers(a, b) {
      return isVehicle(a) && isVehicle(b);
    },
    heading(u) {
      const b = live && live.bodies.get(u);
      return b && !u.pilot ? b.h : u.facing;
    },
    shown(u) {
      return !!(live && live.drawn.has(u)) || !!(D.FPRollout && D.FPRollout.has(u));
    },
    arrived(u) {
      const b = live && live.bodies.get(u);
      if (!b || !b.done) return false;
      const yes = b.done === u.order;
      b.done = null;
      return yes;
    },
    /** Two drawn hulls met. */
    crash(a, b, v, x, y) {
      return live ? live.crash(a, b, v, x, y) : 0;
    },
    /** Crashes since last asked. */
    take() {
      if (!live || !live.events.length) return null;
      const e = live.events;
      live.events = [];
      return e;
    },
    clear() {
      live = null;
    },

    /** A crowd of drawn hulls that collide, for D.FPDrive. */
    crowd() {
      return D.FPDrive.crowd({
        hit(a, b, v) {
          if (!a.unit || !b.unit) return 0;
          const r = D.Crash.crash(a.unit, b.unit, v, (a.x + b.x) / 2 / M, (a.z + b.z) / 2 / M);
          if (r && b.unit.pilot) b.unit.pilot.impact = Math.max(b.unit.pilot.impact || 0, (v / M) * 0.9);
          return r;
        },
      });
    },

    /** Once a frame before hulls move: the commander's pose in meters and the hulls drawn so far. */
    frame(game, me, crowd, x, z, heading, hulls) {
      const f = fieldFor(game, me);
      if (!f.own) (f.own = D.FPDrive.body(me.type)), (f.own.unit = me);
      const b = f.own;
      b.x = x; b.z = z; b.heading = heading; b.speed = me.pilot.speed * M;
      hulls.push(b);
      crowd.update(hulls);
      f.wrecks();
      crowd.hulks = f.hulks;
      for (const [u, h] of f.drawn) if (u.hp <= 0 || u.pilot || !h.seen) f.drawn.delete(u); else h.seen = false;
      return b;
    },

    /** Ready one drawn hull and its options for this frame. False when it is too far off to matter. */
    bind(game, me, u, s, o, crowd) {
      const f = fieldFor(game, me);
      if (Math.abs(u.x - me.x) > SOLID || Math.abs(u.y - me.y) > SOLID) return (o.yieldTo = null), (s.settled = true), false;
      if (!s.unit && !s.settled && !s.rank) (s.settled = true), f.settleIn(u, s);
      s.unit = u; s.type = u.type; s.seen = true;
      f.drawn.set(u, s);
      o.crowd = crowd;
      o.yieldTo = u.owner === me.owner ? f.own : null;
      // Work that has to be done on one exact spot is not given up for a jam.
      const kind = u.order && u.order.type;
      o.mustPass = !!u.harvest || kind === 'deploy';
      return true;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
