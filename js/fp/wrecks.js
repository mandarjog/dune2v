/* global Dune2 */
/**
 * Solid wrecks for the first-person tank view.
 * While the view shows burnt-out hulls, `game.wrecks` is a hook the simulation
 * consults: the piloted vehicle stops against them and other vehicles are routed
 * around them. With no wrecks registered the hook is absent and nothing changes.
 * Positions are map tiles.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const SOLID_UNTIL = 0.35; // share of the sinking after which a wreck no longer blocks
  const LOOK = 3; // how far along its path a vehicle looks for wrecks
  const HIT = 0.04; // routes closer than this to contact are replanned
  const ROOM = [0.3, 0.14]; // clearance kept by a detour, roomy then tight
  const CELL = 0.2;
  const PLANS_PER_TICK = 6;

  let live = null; // the one field in use

  const isVehicle = (u) => {
    const def = D.config.units[u.type];
    return !!def && def.kind === 'vehicle';
  };
  const radius = (u) => D.Pilot.bodyRadius(u);
  const walkable = (map, x, y) => D.Map.isWalkable(map, Math.floor(x), Math.floor(y));

  /** Distance from (cx, cy) to the segment a-b. */
  function segDist(ax, ay, bx, by, cx, cy) {
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / l2)) : 0;
    return Math.hypot(ax + dx * t - cx, ay + dy * t - cy);
  }

  /** Share of the segment a-b travelled before entering the circle, or -1. */
  function entry(ax, ay, bx, by, cx, cy, r) {
    const dx = bx - ax;
    const dy = by - ay;
    const fx = ax - cx;
    const fy = ay - cy;
    const a = dx * dx + dy * dy;
    if (a < 1e-12) return -1;
    const b = fx * dx + fy * dy;
    if (b >= 0) return -1; // heading away
    const c = fx * fx + fy * fy - r * r;
    if (c <= 0) return 0;
    const disc = b * b - a * c;
    if (disc <= 0) return -1;
    const t = (-b - Math.sqrt(disc)) / a;
    return t < 1 ? t : -1;
  }

  function groundClear(map, ax, ay, bx, by) {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.25);
    for (let i = 1; i <= n; i++) if (!walkable(map, ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n)) return false;
    return true;
  }

  class Field {
    constructor(game, owner) {
      this.game = game;
      this.map = game.map;
      this.owner = owner;
      this.list = [];
      this.plans = 0;
      this.planTick = -1;
      this.ends = new WeakMap(); // unit -> where it parks beside a blocked goal
    }

    /** False, and unhooked, once the view that owns these wrecks is over. */
    on() {
      const g = this.game;
      const o = this.owner;
      if (live === this && g.map === this.map && o.pilot && o.hp > 0 && D.Pilot.available(g)) return true;
      if (g.wrecks === this) g.wrecks = null;
      if (live === this) live = null;
      return false;
    }

    add(key, x, y, r) {
      const w = { key, x, y, r, pass: new Map() };
      for (const u of this.game.units) {
        if (u.hp > 0 && isVehicle(u) && Math.hypot(u.x - x, u.y - y) < r + radius(u) + HIT) w.pass.set(u, true);
      }
      this.list.push(w);
      this.bound();
      return w;
    }

    bound() {
      this.x0 = this.y0 = Infinity;
      this.x1 = this.y1 = -Infinity;
      for (const w of this.list) {
        this.x0 = Math.min(this.x0, w.x);
        this.y0 = Math.min(this.y0, w.y);
        this.x1 = Math.max(this.x1, w.x);
        this.y1 = Math.max(this.y1, w.y);
      }
    }

    near(u, reach) {
      return u.x > this.x0 - reach && u.x < this.x1 + reach && u.y > this.y0 - reach && u.y < this.y1 + reach;
    }

    /** Whether `u` may move through `w`: it was inside when the wreck appeared, or has no way round. */
    passes(w, u) {
      if (!w.pass.size) return false;
      const inside = w.pass.get(u);
      if (inside === undefined) return false;
      const gap = Math.hypot(u.x - w.x, u.y - w.y) - (w.r + radius(u));
      if (inside ? gap > HIT + 0.06 : gap > LOOK + 3) {
        w.pass.delete(u);
        return false;
      }
      if (!inside && gap < 0) w.pass.set(u, true);
      return true;
    }

    /** The wrecks that block `u`, as circles its center must stay out of. */
    around(u, reach) {
      const out = [];
      const r = radius(u);
      for (const w of this.list) {
        if (reach != null && (Math.abs(w.x - u.x) > reach || Math.abs(w.y - u.y) > reach)) continue;
        if (!this.passes(w, u)) out.push({ w, x: w.x, y: w.y, r: w.r + r });
      }
      return out;
    }

    /** Whether `u` may be moved to (x, y) without going into a wreck. */
    free(u, x, y) {
      if (!this.on() || !this.near(u, 2) || !isVehicle(u)) return true;
      const r = radius(u);
      for (const w of this.list) {
        const c = w.r + r;
        if (Math.abs(w.x - x) > c + 0.5 || Math.abs(w.y - y) > c + 0.5) continue;
        if (entry(u.x, u.y, x, y, w.x, w.y, c) >= 0 && !this.passes(w, u)) return false;
      }
      return true;
    }

    /** Stop the piloted vehicle where its step to (x, y) meets a wreck. True when it did. */
    stop(u, x, y) {
      if (!this.on()) return false;
      let t = 2;
      let hit = null;
      for (const c of this.around(u, 3)) {
        const k = entry(u.x, u.y, x, y, c.x, c.y, c.r);
        if (k >= 0 && k < t) (t = k), (hit = c);
      }
      if (!hit) return false;
      const dx = x - u.x;
      const dy = y - u.y;
      const len = Math.hypot(dx, dy);
      const go = Math.max(0, t - 1e-4 / len);
      u.x += dx * go;
      u.y += dy * go;
      const p = u.pilot;
      const head = ((hit.x - u.x) * dx + (hit.y - u.y) * dy) / (len * (Math.hypot(hit.x - u.x, hit.y - u.y) || 1));
      const fresh = this.game.tick - (this.heldAt == null ? -9 : this.heldAt) > 3;
      this.heldAt = this.game.tick;
      if (fresh && Math.abs(p.speed) > 0.1) p.impact = Math.max(p.impact || 0, Math.abs(p.speed) * 0.6 * Math.max(0.4, head));
      p.speed = 0;
      p.blocked = true;
      return true;
    }

    /** (x, y) moved out of any wreck that covers it for `u`. */
    outside(u, x, y) {
      if (!isVehicle(u) || !this.on()) return { x, y };
      const cs = this.around(u);
      const room = ROOM[0] + 0.1;
      return (covered(cs, x, y, room) && this.beside(cs, x, y, u.x, u.y, room)) || { x, y };
    }

    /** A free spot near the covered point (x, y), favoring the side toward (fx, fy). */
    beside(cs, x, y, fx, fy, room) {
      const base = Math.atan2(fy - y, fx - x);
      let best = null;
      let score = Infinity;
      for (let ring = 0.3; ring < 3.5; ring += 0.15) {
        if (best && ring > score) break;
        for (let i = 0; i < 24; i++) {
          const off = ((i + 1) >> 1) * (i % 2 ? 1 : -1) * ((Math.PI * 2) / 24);
          const px = x + Math.cos(base + off) * ring;
          const py = y + Math.sin(base + off) * ring;
          const s = ring + Math.abs(off) * 0.25;
          if (s >= score || !walkable(this.map, px, py) || covered(cs, px, py, room)) continue;
          best = { x: px, y: py };
          score = s;
        }
      }
      return best;
    }

    /** True when a move order's goal lies under a wreck and `u` has pulled up beside it. */
    arrived(u, x, y) {
      if (!this.on() || !this.near(u, 5) || !isVehicle(u)) return false;
      const d = Math.hypot(x - u.x, y - u.y);
      if (d > 4.5) return false;
      const cs = this.around(u);
      const c = covered(cs, x, y, HIT + 0.05);
      if (!c) return false;
      const e = this.ends.get(u);
      if (e && !e.escort && Math.hypot(e.gx - x, e.gy - y) < 0.6) return Math.hypot(e.x - u.x, e.y - u.y) < 0.15;
      return Math.hypot(u.x - c.x, u.y - c.y) < c.r + ROOM[0] + 0.15;
    }

    /** Give an escort whose straight way crosses a wreck a path around it. True when it should follow one. */
    escort(u, slot) {
      if (!this.on() || !this.near(u, 10) || !isVehicle(u)) return false;
      const cs = this.around(u);
      const e = this.ends.get(u);
      const detouring = e && e.escort && u.path.length && u.path[u.path.length - 1] === e.last && Math.hypot(e.gx - slot.x, e.gy - slot.y) < 1;
      if (detouring) return true;
      if (!cs.some((c) => crosses(c, u.x, u.y, slot.x, slot.y, HIT + 0.02))) return false;
      const last = { x: slot.x, y: slot.y };
      u.path = [last];
      this.ends.set(u, { escort: true, last, gx: slot.x, gy: slot.y, x: Infinity, y: Infinity });
      return true;
    }

    /** Turn a last-resort crawl that would run into a wreck into a path around it. */
    crawl(u, x, y) {
      if (!this.on() || !this.near(u, 4) || !isVehicle(u)) return false;
      const d = Math.hypot(x - u.x, y - u.y);
      const k = Math.min(1, 1.5 / d);
      const cs = this.around(u, 4);
      if (!cs.some((c) => crosses(c, u.x, u.y, u.x + (x - u.x) * k, u.y + (y - u.y) * k, HIT))) return false;
      const was = u.path;
      u.path = (D.Path && D.Path.find(this.map, u.x, u.y, x, y)) || [];
      if (!u.path.length) u.path = [{ x: u.x + (x - u.x) * k, y: u.y + (y - u.y) * k }];
      const straight = u.path;
      this.route(u);
      if (u.path !== straight) return true;
      if (!cs.some((c) => this.passes(c.w, u))) u.path = was || [];
      return false;
    }

    /** Bend the path `u` is about to follow around any wreck on it. */
    route(u) {
      if (!this.on() || !this.near(u, LOOK + 2) || !isVehicle(u)) return;
      const path = u.path;
      const cs = this.around(u);
      if (!cs.length) return;
      let ax = u.x;
      let ay = u.y;
      let gone = 0;
      let hit = null;
      let at = 0;
      for (let i = 0; i < path.length && gone < LOOK && !hit; i++) {
        const b = path[i];
        let first = 2;
        for (const c of cs) {
          if (!crosses(c, ax, ay, b.x, b.y, HIT)) continue;
          const k = entry(ax, ay, b.x, b.y, c.x, c.y, c.r + HIT);
          if (k < first) (first = k), (hit = c);
        }
        if (hit) {
          at = i;
          gone += Math.hypot(b.x - ax, b.y - ay) * first;
          if (gone > LOOK) return;
          break;
        }
        gone += Math.hypot(b.x - ax, b.y - ay);
        ax = b.x;
        ay = b.y;
      }
      if (!hit) return;

      if (this.planTick !== this.game.tick) (this.planTick = this.game.tick), (this.plans = 0);
      if (this.plans >= PLANS_PER_TICK && gone > 0.6) return; // next tick will do
      this.plans++;

      // Rejoin the path a little past the wrecks.
      const clear = ROOM[0] + 0.15;
      let j = at;
      let extra = Math.hypot(path[at].x - ax, path[at].y - ay);
      while (j < path.length - 1 && extra < 10 && (extra < 1.5 || covered(cs, path[j].x, path[j].y, clear))) {
        extra += Math.hypot(path[j + 1].x - path[j].x, path[j + 1].y - path[j].y);
        j++;
      }
      let goal = path[j];
      let tail = path.slice(j);
      const kind = u.order && u.order.type;
      const under = covered(cs, goal.x, goal.y, HIT + 0.05);
      if (under) {
        const parks = kind === 'move' || kind === 'attack-move' || kind === 'attack' || kind === 'follow' || kind === 'attack-ground';
        const spot = parks && j === path.length - 1 ? this.beside(cs, goal.x, goal.y, u.x, u.y, ROOM[0] + 0.1) : null;
        // Harvesters must reach the very spot; so must anyone already parked beside it and still sent on.
        if (!spot || (Math.hypot(spot.x - u.x, spot.y - u.y) < 0.3 && kind !== 'move' && kind !== 'attack-move')) {
          under.w.pass.set(u, false);
          return;
        }
        this.ends.set(u, { gx: goal.x, gy: goal.y, x: spot.x, y: spot.y });
        goal = spot;
        tail = [spot];
      }
      for (const room of ROOM) {
        const way = this.plan(cs, u.x, u.y, goal.x, goal.y, room);
        if (way) {
          u.path = way.concat(tail);
          return;
        }
      }
      // No way round: let this one through rather than leave it stuck.
      hit.w.pass.set(u, false);
    }

    /** Waypoints from a to b (b excluded) that keep `room` clear of the circles, or null. */
    plan(cs, ax, ay, bx, by, room) {
      const map = this.map;
      const pad = 3;
      const x0 = Math.min(ax, bx) - pad;
      const y0 = Math.min(ay, by) - pad;
      const W = Math.ceil((Math.abs(bx - ax) + pad * 2) / CELL) + 1;
      const H = Math.ceil((Math.abs(by - ay) + pad * 2) / CELL) + 1;
      if (W * H > 12000) return null;
      // Ends already inside the margin only have to stay as far out as they are.
      const obs = [];
      for (const c of cs) {
        if (c.x < x0 - 2 || c.y < y0 - 2 || c.x > x0 + W * CELL + 2 || c.y > y0 + H * CELL + 2) continue;
        const da = Math.hypot(ax - c.x, ay - c.y);
        const lim = Math.max(c.r + HIT + 0.02, Math.min(c.r + room, da - 0.01, Math.hypot(bx - c.x, by - c.y) - 0.01));
        obs.push({ x: c.x, y: c.y, r: lim, from: Math.min(lim, da - 0.01) });
      }
      const open = (px, py, qx, qy) => {
        const first = px === ax && py === ay;
        for (const o of obs) if (segDist(px, py, qx, qy, o.x, o.y) < (first ? o.from : o.r) - 1e-6) return false;
        return groundClear(map, px, py, qx, qy);
      };
      if (open(ax, ay, bx, by)) return [];

      const N = W * H;
      const blocked = new Uint8Array(N);
      for (let gy = 0; gy < H; gy++) {
        for (let gx = 0; gx < W; gx++) {
          const x = x0 + gx * CELL;
          const y = y0 + gy * CELL;
          let b = !walkable(map, x, y);
          for (let k = 0; !b && k < obs.length; k++) b = Math.hypot(x - obs[k].x, y - obs[k].y) < obs[k].r + CELL * 0.5;
          if (b) blocked[gy * W + gx] = 1;
        }
      }
      const cellOf = (x, y) => Math.round((y - y0) / CELL) * W + Math.round((x - x0) / CELL);
      const start = cellOf(ax, ay);
      const end = cellOf(bx, by);
      // Free the cells around both ends so they join the grid.
      for (const [e, ex, ey] of [[start, ax, ay], [end, bx, by]]) {
        blocked[e] = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const n = e + oy * W + ox;
            if (n >= 0 && n < N && blocked[n] && open(ex, ey, x0 + (n % W) * CELL, y0 + Math.floor(n / W) * CELL)) blocked[n] = 0;
          }
        }
      }
      const cost = new Float32Array(N).fill(Infinity);
      const from = new Int32Array(N).fill(-1);
      const heap = [];
      const ex = end % W;
      const ey = Math.floor(end / W);
      const push = (f, n) => {
        let i = heap.length;
        heap.push([f, n]);
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (heap[p][0] <= f) break;
          heap[i] = heap[p];
          i = p;
        }
        heap[i] = [f, n];
      };
      const pop = () => {
        const top = heap[0];
        const last = heap.pop();
        if (heap.length) {
          let i = 0;
          for (;;) {
            let c = i * 2 + 1;
            if (c >= heap.length) break;
            if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
            if (heap[c][0] >= last[0]) break;
            heap[i] = heap[c];
            i = c;
          }
          heap[i] = last;
        }
        return top[1];
      };
      const done = new Uint8Array(N);
      cost[start] = 0;
      push(0, start);
      while (heap.length) {
        const n = pop();
        if (n === end) break;
        if (done[n]) continue;
        done[n] = 1;
        const nx = n % W;
        const ny = (n - nx) / W;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (!ox && !oy) continue;
            const mx = nx + ox;
            const my = ny + oy;
            if (mx < 0 || my < 0 || mx >= W || my >= H) continue;
            const m = my * W + mx;
            if (blocked[m] || done[m]) continue;
            if (ox && oy && (blocked[ny * W + mx] || blocked[my * W + nx])) continue;
            const g = cost[n] + (ox && oy ? 1.4142 : 1);
            if (g < cost[m] - 1e-4) {
              cost[m] = g;
              from[m] = n;
              push(g + Math.hypot(mx - ex, my - ey), m);
            }
          }
        }
      }
      if (from[end] < 0) return null;
      const pts = [{ x: bx, y: by }];
      for (let n = from[end]; n !== start && n >= 0; n = from[n]) pts.push({ x: x0 + (n % W) * CELL, y: y0 + Math.floor(n / W) * CELL });
      pts.reverse();

      // Pull the staircase straight.
      const way = [];
      let cx = ax;
      let cy = ay;
      let i = -1;
      while (i < pts.length - 1) {
        let k = i + 1;
        for (let m = i + 2; m < pts.length && m < k + 12; m++) if (open(cx, cy, pts[m].x, pts[m].y)) k = m;
        if (!open(cx, cy, pts[k].x, pts[k].y)) {
          // A grid step that grazes: accept it only if it will not be replanned.
          for (const c of cs) if (crosses(c, cx, cy, pts[k].x, pts[k].y, HIT + 0.005)) return null;
          if (!groundClear(map, cx, cy, pts[k].x, pts[k].y)) return null;
        }
        if (k < pts.length - 1) way.push(pts[k]);
        cx = pts[k].x;
        cy = pts[k].y;
        i = k;
      }
      return way;
    }

    /** Wrecks near a drawn hull, in world meters, for D.FPDrive. */
    forHull(u, s) {
      const T = D.FPFrame.TILE;
      if (!this.on() || !this.near(u, 6)) return null;
      let out = null;
      const r = radius(u);
      for (const w of this.list) {
        const x = w.x * T;
        const z = w.y * T;
        if (Math.abs(x - s.x) > 45 || Math.abs(z - s.z) > 45) continue;
        if (w.pass.has(u)) continue;
        (out = out || []).push({ id: w, x, z, r: (w.r + r) * T });
      }
      return out;
    }
  }

  function covered(cs, x, y, room) {
    for (const c of cs) if (Math.hypot(x - c.x, y - c.y) < c.r + room) return c;
    return null;
  }

  /** Whether going from a to b comes within `room` of circle c. */
  function crosses(c, ax, ay, bx, by, room) {
    return entry(ax, ay, bx, by, c.x, c.y, c.r + room) >= 0;
  }

  function clear() {
    if (live && live.game.wrecks === live) live.game.wrecks = null;
    live = null;
  }

  function fieldFor(game, owner) {
    if (live && (live.game !== game || live.owner !== owner || !live.on())) clear();
    if (!live) {
      if (!owner || !owner.pilot || owner.hp <= 0 || !D.Pilot.available(game)) return null;
      live = new Field(game, owner);
      Object.defineProperty(game, 'wrecks', { value: live, writable: true, configurable: true, enumerable: false });
    }
    return live;
  }

  D.FPWrecks = {
    SOLID_UNTIL,
    clear,
    /** Waypoints around circles [{x, y, r}] on `map`, or null. */
    around(map, cs, ax, ay, bx, by, room) {
      return Field.prototype.plan.call({ map }, cs, ax, ay, bx, by, room);
    },
    segDist,

    /** Register one wreck for as long as `owner` is piloted. */
    add(game, owner, x, y, r, key) {
      const f = fieldFor(game, owner);
      return f ? f.add(key || {}, x, y, r) : null;
    },

    /**
     * Match the obstacles to the view's remains. `owner` is the piloted unit,
     * or null in any other view, which clears them.
     */
    sync(game, owner, remains) {
      if (!owner) return clear();
      const F = D.FPFrame;
      const solid = remains.filter((r) => !r.man && r.sink < SOLID_UNTIL);
      if (!solid.length) return clear();
      const f = fieldFor(game, owner);
      if (!f) return;
      if (f.list.some((w) => !solid.includes(w.key))) {
        f.list = f.list.filter((w) => solid.includes(w.key));
        f.bound();
      }
      for (const r of solid) {
        if (f.list.some((w) => w.key === r)) continue;
        const p = r.v.obj.position;
        f.add(r, F.toMapX(p.x), F.toMapY(p.z), radius(r.v.u));
      }
      // Let go of units that have driven clear.
      for (const w of f.list) for (const u of w.pass.keys()) if (u.hp <= 0) w.pass.delete(u); else f.passes(w, u);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
