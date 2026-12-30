/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  let afoot = false; // soldiers near a commander walk by D.Pilot this tick
  let posts = false; // firing posts of the player's group attacks apply this tick

  function clearOrder(u) {
    u.order = null;
    u.orders = [];
    u.path = [];
    u.repathQueued = false;
  }

  function setOrder(u, order) {
    u.orders = [order];
    u.order = order;
    u.path = [];
    u.repathQueued = false;
    u.stuck = false;
    u.stuckReason = null;
    u._stuckSince = 0;
    if (u.harvest && order.type !== 'harvest') {
      u.harvest.state = 'idle';
      u.harvest.refineryId = null;
    }
  }

  function clearStuck(u) {
    u.stuck = false;
    u.stuckReason = null;
    u._stuckSince = 0;
  }

  /**
   * Idle / holding: lock the nearest visible hostile in sight and chase into
   * weapon range. Move-in-progress is left alone (weapon-range free-fire only).
   */
  function autoAcquire(game, u) {
    if (!u || u.hp <= 0) return false;
    if (u.type === 'harvester' || u.type === 'mcv') return false;
    const def = D.config.units[u.type];
    if (!def || !def.weapon) return false;
    if (!D.Combat || !D.Combat.findHostileInRadius) return false;
    const t = D.Combat.findHostileInRadius(game, u, null);
    if (!t) return false;
    chooseTarget(game, u, t);
    return true;
  }

  function radioRange() {
    const c = D.config.combat;
    return c && c.radioRange != null ? c.radioRange : 2;
  }

  function isCombatUnit(u) {
    if (!u || u.hp <= 0) return false;
    if (u.type === 'harvester' || u.type === 'mcv') return false;
    const def = D.config.units[u.type];
    return !!(def && def.weapon);
  }

  /** Idle / attack-move / existing attack can hear. Move / harvest / deploy cannot. */
  function canHearRadio(u) {
    if (!isCombatUnit(u) || u.pilot) return false;
    if (!u.order) return true;
    const t = u.order.type;
    if (t === 'attack' || t === 'attack-move') return true;
    return false;
  }

  function engagedTarget(game, u) {
    if (!u || !u.order) return null;
    if (u.order.type === 'attack' && u.order.targetId != null) {
      const t = D.Entities.getById(game, u.order.targetId);
      return t && t.hp > 0 ? t : null;
    }
    if (u.order.type === 'attack-move' && D.Combat && D.Combat.findHostileInRadius) {
      return D.Combat.findHostileInRadius(game, u, null);
    }
    return null;
  }

  function chebyshev(a, b) {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  }

  /**
   * Flood a live attack target through a connected blob (range hops, same tick).
   * Does not override a different attack, steal a move, or shoot through fog.
   */
  function radioSpread(game) {
    if (!game || !game.units || !D.Entities) return;
    const range = radioRange();
    // Only these units can ever take a target. Grouped by owner, in game.units order.
    const byOwner = new Map();
    let left = 0;
    for (const o of game.units) {
      if (o.order && o.order.type === 'attack') continue; // already locked
      if (!canHearRadio(o)) continue;
      let group = byOwner.get(o.owner);
      if (!group) byOwner.set(o.owner, (group = []));
      group.push(o);
      left++;
    }
    if (!left) return;
    const q = [];
    for (const u of game.units) {
      const t = engagedTarget(game, u);
      if (t) q.push({ u, target: t });
    }
    let seen = null;
    let qi = 0;
    while (qi < q.length && left > 0) {
      const { u, target } = q[qi++];
      const group = byOwner.get(u.owner);
      if (!group) continue;
      let took = false;
      for (let i = 0; i < group.length; i++) {
        const o = group[i];
        if (chebyshev(u, o) > range) continue;
        if (o.id === u.id) continue;
        if (!seen) {
          seen = new Set();
          for (const s of q) seen.add(s.u.id + ':' + s.target.id);
        }
        const key = o.id + ':' + target.id;
        if (seen.has(key)) continue;
        seen.add(key);
        chooseTarget(game, o, target);
        q.push({ u: o, target });
        group[i] = null;
        took = true;
        left--;
      }
      if (took) {
        // Single player: the unit that called its friends in joins the fight.
        // Left on attack-move it drives on through the enemy and drags the battle along.
        if (u.order && u.order.type === 'attack-move' && ownOrders(game)) {
          chooseTarget(game, u, target);
          const at = group.indexOf(u);
          if (at >= 0) {
            group[at] = null;
            left--;
          }
        }
        byOwner.set(u.owner, group.filter(Boolean));
      }
    }
  }

  /**
   * Unique walkable goal slots around a click (spiral).
   * Prevents whole selection pathing to the exact same tile.
   * @returns {Array<{x:number,y:number}>}
   */
  function formationSlots(map, gx, gy, n) {
    const slots = [];
    if (n <= 0) return slots;
    const spacing =
      (D.config.path && D.config.path.formationSpacing) != null
        ? D.config.path.formationSpacing
        : 0.85;
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const used = new Set();

    function openness(tx, ty) {
      // Prefer tiles not hugging buildings/cliffs (less wedge at base edges)
      let open = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (D.Map.isWalkable(map, tx + dx, ty + dy)) open++;
        }
      }
      return open;
    }

    function tryAdd(tx, ty) {
      if (!D.Map.isWalkable(map, tx, ty)) return false;
      // Skip tight pockets (need 4+ open neighbors once first slot taken)
      if (openness(tx, ty) < 4 && slots.length > 0) return false;
      const k = ty * 4096 + tx;
      if (used.has(k)) return false;
      used.add(k);
      const jx = ((tx * 17 + ty * 31) % 7) * 0.04 - 0.12;
      const jy = ((tx * 13 + ty * 23) % 7) * 0.04 - 0.12;
      slots.push({ x: tx + 0.5 + jx, y: ty + 0.5 + jy });
      return true;
    }

    // Prefer click tile first
    tryAdd(cx, cy);
    let ring = 1;
    while (slots.length < n && ring < 48) {
      for (let dx = -ring; dx <= ring && slots.length < n; dx++) {
        tryAdd(cx + dx, cy - ring);
        if (slots.length >= n) break;
        tryAdd(cx + dx, cy + ring);
      }
      for (let dy = -ring + 1; dy <= ring - 1 && slots.length < n; dy++) {
        tryAdd(cx - ring, cy + dy);
        if (slots.length >= n) break;
        tryAdd(cx + ring, cy + dy);
      }
      ring++;
    }
    // Fallback: duplicate last walkable with micro-offsets if map is tight
    while (slots.length < n) {
      const base = slots.length ? slots[slots.length - 1] : { x: gx, y: gy };
      const i = slots.length;
      slots.push({
        x: base.x + (i % 3) * 0.2,
        y: base.y + Math.floor(i / 3) * 0.2,
      });
    }
    return slots;
  }

  /** Drop path waypoints very near the end, then append the unit's formation slot. */
  function finishPathAtSlot(path, slot) {
    if (!slot) return path || [];
    const p = path ? path.slice() : [];
    while (p.length) {
      const last = p[p.length - 1];
      if (Math.hypot(last.x - slot.x, last.y - slot.y) < 1.25) p.pop();
      else break;
    }
    p.push({ x: slot.x, y: slot.y });
    return p;
  }

  /** Whether the straight line between two points crosses only walkable tiles, without cutting corners. */
  function clearLine(map, ax, ay, bx, by) {
    let x = Math.floor(ax), y = Math.floor(ay);
    const ex = Math.floor(bx), ey = Math.floor(by);
    if (!D.Map.isWalkable(map, x, y)) return false;
    const dx = bx - ax, dy = by - ay;
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    const stepX = dx ? Math.abs(1 / dx) : Infinity, stepY = dy ? Math.abs(1 / dy) : Infinity;
    let tx = dx ? (sx > 0 ? x + 1 - ax : ax - x) * stepX : Infinity;
    let ty = dy ? (sy > 0 ? y + 1 - ay : ay - y) * stepY : Infinity;
    while (x !== ex || y !== ey) {
      if (y === ey || (x !== ex && tx < ty)) {
        x += sx;
        tx += stepX;
      } else if (x === ex || ty < tx) {
        y += sy;
        ty += stepY;
      } else {
        if (!D.Map.isWalkable(map, x + sx, y) || !D.Map.isWalkable(map, x, y + sy)) return false;
        x += sx;
        y += sy;
        tx += stepX;
        ty += stepY;
      }
      if (!D.Map.isWalkable(map, x, y)) return false;
    }
    return true;
  }

  /**
   * The way from `u` along its shared route, leaving it for `slot` as soon as
   * the straight line is clear. Null when no such way is found.
   */
  function wayToSlot(map, u, route, slot) {
    const at = (i) => (i < 0 ? u : route[i]);
    const sees = (i) => clearLine(map, at(i).x, at(i).y, slot.x, slot.y);
    let k = -1;
    if (!sees(-1)) {
      // The last stretch of the route that can see the slot.
      k = route.length - 1;
      while (k >= 0 && k >= route.length - 3 && !sees(k)) k--;
      if (k < 0 || k < route.length - 3) return null;
      while (k >= 3 && sees(k - 4)) k -= 4;
      while (k >= 0 && sees(k - 1)) k--;
    }
    const way = route.slice(0, k + 1);
    const a = at(k);
    const steps = Math.max(1, Math.ceil(Math.hypot(slot.x - a.x, slot.y - a.y)));
    for (let i = 1; i < steps; i++) way.push({ x: a.x + ((slot.x - a.x) * i) / steps, y: a.y + ((slot.y - a.y) * i) / steps });
    way.push({ x: slot.x, y: slot.y });
    return way;
  }

  /** Steps from each tile near (gx, gy) back toward it, for slots hidden behind buildings. */
  function nearGoal(map, gx, gy, r) {
    const size = 2 * r + 1, prev = new Int32Array(size * size).fill(-1);
    const idx = (x, y) => (Math.abs(x - gx) > r || Math.abs(y - gy) > r ? -1 : (y - gy + r) * size + x - gx + r);
    const q = [idx(gx, gy)];
    prev[q[0]] = q[0];
    for (let h = 0; h < q.length; h++) {
      const x = (q[h] % size) + gx - r, y = Math.floor(q[h] / size) + gy - r;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = idx(x + dx, y + dy);
          if (j < 0 || prev[j] >= 0 || !D.Path.canStep(map, x, y, x + dx, y + dy)) continue;
          prev[j] = q[h];
          q.push(j);
        }
      }
    }
    return (p) => {
      let i = idx(Math.floor(p.x), Math.floor(p.y));
      if (i < 0 || prev[i] < 0) return null;
      const out = [];
      for (;;) {
        out.push({ x: (i % size) + gx - r + 0.5, y: Math.floor(i / size) + gy - r + 0.5 });
        if (prev[i] === i) return out;
        i = prev[i];
      }
    };
  }

  /**
   * Pair units with slots so that the total squared distance is small: halve
   * both sets along their longest spread until pairs remain, then swap pairs
   * that gain from it. Returns the slot index for each unit.
   */
  function matchSlots(from, to) {
    const n = from.length;
    const out = new Int32Array(n);
    const split = (A, B) => {
      const k = A.length;
      if (k === 1) {
        out[A[0]] = B[0];
        return;
      }
      let ax = 0, ay = 0, bx = 0, by = 0;
      for (let i = 0; i < k; i++) {
        ax += from[A[i]].x / k; ay += from[A[i]].y / k;
        bx += to[B[i]].x / k; by += to[B[i]].y / k;
      }
      let xx = 0, yy = 0, xy = 0;
      for (let i = 0; i < k; i++) {
        const p = from[A[i]], q = to[B[i]];
        xx += (p.x - ax) ** 2 + (q.x - bx) ** 2;
        yy += (p.y - ay) ** 2 + (q.y - by) ** 2;
        xy += (p.x - ax) * (p.y - ay) + (q.x - bx) * (q.y - by);
      }
      const ang = 0.5 * Math.atan2(2 * xy, xx - yy), c = Math.cos(ang), s = Math.sin(ang);
      A.sort((i, j) => (from[i].x - from[j].x) * c + (from[i].y - from[j].y) * s || i - j);
      B.sort((i, j) => (to[i].x - to[j].x) * c + (to[i].y - to[j].y) * s || i - j);
      const h = k >> 1;
      split(A.slice(0, h), B.slice(0, h));
      split(A.slice(h), B.slice(h));
    };
    const all = Array.from({ length: n }, (_, i) => i);
    split(all.slice(), all);
    // The squared-distance gain of a swap is twice the dot product of the two offsets.
    for (let pass = 0; pass < 6; pass++) {
      let swapped = false;
      for (let i = 0; i < n; i++) {
        const p = from[i];
        for (let j = i + 1; j < n; j++) {
          const q = from[j], s = to[out[i]], t = to[out[j]];
          if ((q.x - p.x) * (t.x - s.x) + (q.y - p.y) * (t.y - s.y) < -0.05) {
            const w = out[i];
            out[i] = out[j];
            out[j] = w;
            swapped = true;
          }
        }
      }
      if (!swapped) break;
    }
    return out;
  }

  /**
   * Single player: hand out the places of the player's group move so that the
   * front of the group takes the far side and left stays left, and let each
   * unit head for its own place instead of filing through the clicked point.
   */
  function untangleGroup(game, units, order) {
    if (game.multiplayer || game.replay || game._serverSim || game.spectator) return;
    if (units.length < 2 || units.length > 400 || (order.type !== 'move' && order.type !== 'attack-move')) return;
    if (!D.Path.resolveGoal || !D.Path.canStep) return;
    // While the player drives, solid-hull traffic (D.Crash) deals out places itself.
    if (game.units.some((u) => u.pilot && u.hp > 0)) return;
    const me = D.Game && D.Game.me ? D.Game.me(game) : game.localOwner || 'player';
    const map = game.map;
    const goal = D.Path.resolveGoal(map, order.x, order.y);
    if (!goal) return;
    const cx = goal.gx + 0.5, cy = goal.gy + 0.5;
    let back = null, radius = 0;
    const group = [];
    for (const u of units) {
      if (u.owner !== me || !u.order || !u.path || !u.path.length) continue;
      if (D.Combat && D.Combat.isImmobile && D.Combat.isImmobile(u)) continue;
      const end = u.path[u.path.length - 1];
      if (end.x !== u.order.x || end.y !== u.order.y) continue;
      radius = Math.max(radius, Math.abs(end.x - cx), Math.abs(end.y - cy));
      group.push({ u, route: u.path.slice(0, -1), slot: { x: end.x, y: end.y } });
    }
    const n = group.length;
    if (n < 2) return;
    const toGoal = (p) => (back || (back = nearGoal(map, goal.gx, goal.gy, Math.min(40, Math.ceil(radius) + 8))))(p);
    // Slots nobody can walk to keep their old owners and routes.
    const live = group.filter((g) => clearLine(map, cx, cy, g.slot.x, g.slot.y) || toGoal(g.slot));
    const m = live.length;
    if (m < 2) return;

    // Squared distance keeps the group's shape and the longest trip short.
    const pick = matchSlots(live.map((g) => g.u), live.map((g) => g.slot));
    const ways = live.map((g, i) => {
      const s = live[pick[i]].slot;
      const way = wayToSlot(map, g.u, g.route, s);
      if (way) return way;
      const tail = toGoal(s);
      const join = toGoal(g.route.length ? g.route[g.route.length - 1] : g.u);
      if (!tail || !join) return null;
      // Through the goal and out again, dropping the stretch walked twice.
      let cut = 0;
      while (cut < join.length - 1 && cut < tail.length - 1 && join[join.length - 2 - cut].x === tail[tail.length - 2 - cut].x && join[join.length - 2 - cut].y === tail[tail.length - 2 - cut].y) cut++;
      return wayToSlot(map, g.u, g.route.concat(join.slice(0, join.length - cut), tail.slice(0, tail.length - cut - 1).reverse()), s);
    });
    // All or nothing, so that no two units are sent to one place.
    if (ways.some((w) => !w)) return;
    live.forEach((g, i) => {
      const s = live[pick[i]].slot;
      g.u.path = ways[i];
      g.u.order.x = s.x;
      g.u.order.y = s.y;
    });
  }

  /** The same scope as untangleGroup: the local player's single-player game, nobody driving. */
  function ownOrders(game) {
    if (game.multiplayer || game.replay || game._serverSim || game.spectator) return false;
    return !game.units.some((u) => u.pilot && u.hp > 0);
  }

  /**
   * Single player: finishPathAtSlot joins the end of the shared route straight
   * to each place, which can run through a building, wall or cliff. Lead such
   * legs around it, leaving the route where the whole trip is shortest.
   */
  function roundCorners(game, units) {
    const map = game.map;
    if (!D.Path.canStep || !D.Map) return;
    let on = null, taken = null;
    const ways = new Map();
    for (const u of units) {
      const path = u.path, o = u.order;
      if (!o || !path || !path.length || leaving.has(u)) continue;
      let slot = path[path.length - 1];
      const n = path.length - 1;
      if (slot.x !== o.x || slot.y !== o.y) continue;
      const at = (i) => (i < 0 ? u : path[i]);
      const sees = (a, b) => clearLine(map, a.x, a.y, b.x, b.y);
      const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const end = at(n - 1);
      if (sees(end, slot)) continue;
      if (!D.Map.isWalkable(map, Math.floor(end.x), Math.floor(end.y))) continue;
      if (on === null) on = ownOrders(game);
      if (!on) return;
      const w = map.width, key = (p) => Math.floor(p.y) * w + Math.floor(p.x);
      const r = Math.min(24, Math.ceil(Math.max(Math.abs(end.x - slot.x), Math.abs(end.y - slot.y))) + 10);
      const around = (p) => {
        let f = ways.get(key(p));
        if (!f) ways.set(key(p), (f = nearGoal(map, Math.floor(p.x), Math.floor(p.y), r)));
        return f;
      };
      let toSlot = around(slot);
      if (!toSlot(end)) {
        // A place inside a sealed gap: take the nearest free tile that can be reached instead.
        if (groundAt(map, Math.floor(slot.x), Math.floor(slot.y)).size > 40) continue;
        if (!taken) taken = new Set(units.filter((v) => v.order).map((v) => key(v.order)));
        const reach = around(end);
        let pick = null, d = Infinity;
        for (let y = -5; y <= 5; y++) {
          for (let x = -5; x <= 5; x++) {
            const c = { x: Math.floor(slot.x) + x + 0.5, y: Math.floor(slot.y) + y + 0.5 };
            const e = gap(c, slot);
            if (e < d && !taken.has(key(c)) && reach(c)) { d = e; pick = c; }
          }
        }
        if (!pick) continue;
        taken.add(key(pick));
        slot = pick;
        o.x = pick.x;
        o.y = pick.y;
        toSlot = around(slot);
      }
      let best = null, least = Infinity, walked = 0;
      const from = Math.max(-1, n - 12);
      for (let i = from; i < n; i++) {
        const p = at(i);
        if (i > from) walked += gap(at(i - 1), p);
        if (walked + gap(p, slot) >= least) break;
        let tail;
        if (sees(p, slot)) tail = [slot];
        else {
          const steps = toSlot(p);
          if (!steps) continue;
          tail = steps.slice(i < 0 && steps.length > 1 && !sees(p, steps[1]) ? 0 : 1, -1);
          tail.push(slot);
        }
        let len = walked, q = p;
        for (const s of tail) { len += gap(q, s); q = s; }
        if (len < least) { least = len; best = { i, tail }; }
      }
      if (!best) continue;
      // Pull the way around taut, keeping a waypoint about every tile.
      const way = path.slice(0, best.i + 1), tail = best.tail;
      let a = at(best.i);
      for (let j = 0; j < tail.length; j++) {
        let k = j;
        while (k + 1 < tail.length && sees(a, tail[k + 1])) k++;
        const b = tail[k], m = Math.max(1, Math.ceil(gap(a, b)));
        for (let s = 1; s < m; s++) way.push({ x: a.x + ((b.x - a.x) * s) / m, y: a.y + ((b.y - a.y) * s) / m });
        way.push({ x: b.x, y: b.y });
        a = b;
        j = k;
      }
      u.path = way;
    }
  }

  /** The way to a firing post, around the target when the straight line would cross it. */
  function wayToPost(map, u, route, post, tc, keep, toGoal) {
    const dx = post.x - u.x, dy = post.y - u.y, l2 = dx * dx + dy * dy;
    const k = l2 ? Math.max(0, Math.min(1, ((tc.x - u.x) * dx + (tc.y - u.y) * dy) / l2)) : 0;
    const crosses = k > 0 && k < 1 && Math.hypot(u.x + dx * k - tc.x, u.y + dy * k - tc.y) < keep;
    if (!crosses) {
      const way = wayToSlot(map, u, route, post);
      if (way) return way;
    } else {
      const a = Math.atan2(u.y - tc.y, u.x - tc.x), b = Math.atan2(post.y - tc.y, post.x - tc.x);
      const turn = Math.atan2(Math.sin(b - a), Math.cos(b - a));
      const r = Math.max(keep + 0.6, Math.hypot(post.x - tc.x, post.y - tc.y));
      const mid = { x: tc.x + Math.cos(a + turn / 2) * r, y: tc.y + Math.sin(a + turn / 2) * r };
      if (clearLine(map, mid.x, mid.y, post.x, post.y)) {
        const way = wayToSlot(map, u, route, mid);
        if (way) return way.concat(wayToSlot(map, mid, [], post));
      }
    }
    if (!toGoal) return null;
    const from = route.length ? route[route.length - 1] : u;
    const tail = toGoal(post), join = toGoal(from);
    if (!tail || !join) return null;
    let cut = 0;
    while (cut < join.length - 1 && cut < tail.length - 1 && join[join.length - 2 - cut].x === tail[tail.length - 2 - cut].x && join[join.length - 2 - cut].y === tail[tail.length - 2 - cut].y) cut++;
    const full = route.concat(join.slice(0, join.length - cut), tail.slice(0, tail.length - cut - 1).reverse());
    // Leave the route at the earliest point that sees the post, so nobody walks in and back out.
    for (let i = Math.max(-1, full.length - 24); i < full.length; i++) {
      const p = i < 0 ? u : full[i];
      if (crosses && i < 0) continue;
      if (clearLine(map, p.x, p.y, post.x, post.y)) return full.slice(0, i + 1).concat(wayToSlot(map, p, [], post));
    }
    return full.concat([{ x: post.x, y: post.y }]);
  }

  /**
   * Single player: give each unit of the player's group attack its own firing
   * post on arcs around the target, a little inside weapon range. Short guns
   * take the inner arcs. Without this the whole group piles onto one point at
   * the edge of range and shoves itself in and out of it.
   */
  function spreadAttack(game, unitIds, order) {
    if (unitIds.length < 2 || unitIds.length > 400 || !game.map || !D.Path || !D.Path.canStep || !D.Combat || !D.Entities) return;
    if (!ownOrders(game)) return;
    const target = D.Entities.getById(game, order.targetId);
    if (!target || target.hp <= 0) return;
    const me = D.Game && D.Game.me ? D.Game.me(game) : game.localOwner || 'player';
    const map = game.map;
    const fixed = target.tileW != null;
    const tc = fixed ? D.Entities.buildingCenter(target) : { x: target.x, y: target.y };
    const ids = new Set(unitIds);
    const group = [];
    let ax = 0, ay = 0, far = 0, hub = null;
    for (const u of game.units) {
      if (!ids.has(u.id) || u.owner !== me || !isCombatUnit(u) || u.pilot || D.Combat.isImmobile(u)) continue;
      if (!u.order || u.order.type !== 'attack' || u.order.targetId !== target.id) continue;
      const w = D.config.units[u.type].weapon;
      if (w.minRange > 0) continue;
      const d = Math.hypot(u.x - tc.x, u.y - tc.y);
      if (d > w.range && !(u.path && u.path.length)) continue;
      group.push({ u, range: w.range, d });
      far = Math.max(far, w.range);
      // Face the arcs toward where the routes come in from.
      let p = u;
      if (u.path && u.path.length) {
        hub = hub || u.path[u.path.length - 1];
        for (let i = u.path.length - 1; i >= 0; i--) {
          p = u.path[i];
          if (Math.hypot(p.x - tc.x, p.y - tc.y) > w.range + 2) break;
          if (i === 0) p = u;
        }
      }
      const l = Math.hypot(p.x - tc.x, p.y - tc.y) || 1;
      ax += (p.x - tc.x) / l;
      ay += (p.y - tc.y) / l;
    }
    if (group.length < 2) return;
    const axis = Math.atan2(ay, ax);
    const toGoal = hub ? nearGoal(map, Math.floor(hub.x), Math.floor(hub.y), Math.ceil(far) + 4) : null;
    const keep = fixed ? Math.hypot(target.tileW, target.tileH) / 2 : 0.9;
    const margin = fixed ? 0.25 : 0.5;

    // Posts of earlier orders against the same target stay taken.
    const others = [];
    for (const u of game.units) {
      const s = u.order && u.order.post;
      if (s && !ids.has(u.id) && u.owner === me && u.order.targetId === target.id) others.push({ x: tc.x + s.ox, y: tc.y + s.oy });
    }
    const ranges = [...new Set(group.map((g) => g.range))].sort((a, b) => a - b);
    const reach = new Map();
    const usable = (x, y) => {
      const tx = Math.floor(x), ty = Math.floor(y);
      if (!D.Map.isWalkable(map, tx, ty)) return false;
      if (!toGoal) return true;
      const key = ty * 4096 + tx;
      if (!reach.has(key)) reach.set(key, !!toGoal({ x, y }));
      return reach.get(key);
    };

    const layout = () => {
      const taken = others.map((o) => ({ x: o.x, y: o.y, gap: 0.8 }));
      const free = (x, y, gap) => {
        for (const o of taken) {
          const g = Math.max(gap, Math.min(o.gap, gap * 1.2)) * 0.97;
          if ((o.x - x) ** 2 + (o.y - y) ** 2 < g * g) return false;
        }
        return true;
      };
      const plan = [], rest = [], spare = [];
      // Whoever is already in range with room to spare stays put.
      for (const g of group) {
        const gap = (D.config.units[g.u.type].kind === 'vehicle' ? 0.85 : 0.6);
        if (g.d <= g.range && free(g.u.x, g.u.y, gap)) {
          taken.push({ x: g.u.x, y: g.u.y, gap });
          plan.push({ g, post: { x: g.u.x, y: g.u.y } });
        } else rest.push(g);
      }
      for (const range of ranges) {
        const cls = rest.filter((g) => g.range === range).sort((p, q) => p.d - q.d);
        if (!cls.length) continue;
        const foot = D.config.units[cls[0].u.type].kind !== 'vehicle';
        const outer = range - margin, inner = fixed ? 0.5 : 1.0;
        const gaps = foot ? [0.7, 0.62, 0.56, 0.46] : [1.0, 0.88, 0.75, 0.62, 0.52];
        let posts = [];
        // The widest spacing that seats this whole class.
        for (const gap of gaps) {
          // Skip spacings that cannot seat this many even on open ground.
          if (gap !== gaps[gaps.length - 1] && (Math.PI * (outer * outer - inner * inner + outer * gap)) / (gap * gap * 0.8) < cls.length) continue;
          const cand = [];
          for (let r = outer, ring = 0; r >= inner - 1e-6; r -= gap * 0.9, ring++) {
            const n = Math.max(4, Math.floor((2 * Math.PI * r) / gap));
            for (let i = 0; i < n; i++) {
              let off = ((i + (ring % 2) * 0.5) / n) * 2 * Math.PI;
              if (off > Math.PI) off -= 2 * Math.PI;
              const rr = r - (((i * 7 + ring * 3) % 5) / 5) * 0.12;
              const x = tc.x + Math.cos(axis + off) * rr, y = tc.y + Math.sin(axis + off) * rr;
              // Build a crescent on the near side; go round the back only when that is full.
              let cost = Math.abs(off) * r + (outer - r) * 0.9 + Math.max(0, Math.abs(off) - 1.5) * 5;
              if (fixed && !foot && Math.abs(x - tc.x) < target.tileW / 2 + 0.4 && Math.abs(y - tc.y) < target.tileH / 2 + 0.4) cost += 4;
              cand.push({ x, y, gap, cost });
            }
          }
          cand.sort((p, q) => p.cost - q.cost);
          posts = [];
          const mark = taken.length;
          for (const c of cand) {
            if (posts.length === cls.length) break;
            if (usable(c.x, c.y) && free(c.x, c.y, gap)) {
              posts.push(c);
              taken.push(c);
            }
          }
          if (posts.length === cls.length || gap === gaps[gaps.length - 1]) break;
          taken.length = mark;
        }
        const some = cls.slice(0, posts.length);
        spare.push(...cls.slice(posts.length));
        if (!posts.length) continue;
        const pick = matchSlots(some.map((g) => g.u), posts);
        some.forEach((g, i) => plan.push({ g, post: posts[pick[i]] }));
      }
      return { plan, spare, taken };
    };
    const { plan, spare, taken } = layout();

    for (const { g, post } of plan) {
      const u = g.u;
      const here = post.x === u.x && post.y === u.y;
      const way = here ? [] : wayToPost(map, u, u.path || [], post, tc, keep, toGoal);
      if (!way) {
        spare.push(g);
        continue;
      }
      u.path = way;
      u.order.post = { ox: post.x - tc.x, oy: post.y - tc.y, tx: tc.x, ty: tc.y, held: here, at: game.tick | 0, idle: 0 };
    }
    // Ground in range is full: squeeze each of the rest into the emptiest spot in its reach.
    const spots = [];
    if (spare.length) {
      const step = spare.length > 40 ? 0.4 : 0.3, top = Math.max(...spare.map((g) => g.range));
      for (let r = fixed ? 0.6 : 1.0; r <= top - margin + 1e-6; r += step) {
        const n = Math.ceil((2 * Math.PI * r) / step);
        for (let i = 0; i < n; i++) {
          const x = tc.x + Math.cos((i / n) * 2 * Math.PI) * r, y = tc.y + Math.sin((i / n) * 2 * Math.PI) * r;
          if (!usable(x, y)) continue;
          let near = 4;
          for (const o of taken) near = Math.min(near, (o.x - x) ** 2 + (o.y - y) ** 2);
          spots.push({ x, y, r, near });
        }
      }
    }
    for (const g of spare) {
      const u = g.u;
      let spot = null;
      for (const c of spots) if (c.r <= g.range - margin + 1e-6 && c.near > 0 && (!spot || c.near > spot.near)) spot = c;
      if (spot) for (const c of spots) c.near = Math.min(c.near, (c.x - spot.x) ** 2 + (c.y - spot.y) ** 2);
      const way = spot && wayToPost(map, u, u.path || [], spot, tc, keep, toGoal);
      if (way) {
        u.path = way;
        u.order.post = { ox: spot.x - tc.x, oy: spot.y - tc.y, tx: tc.x, ty: tc.y, held: false, at: game.tick | 0, idle: 0 };
      } else {
        // No way found: come in the ordinary way and stand wherever that ends.
        u.order.post = { ox: 0, oy: 0, tx: tc.x, ty: tc.y, held: false, lost: true, spare: true, at: game.tick | 0, idle: 0 };
      }
    }
  }

  /**
   * Walk to and hold the firing post. Returns false when the ordinary chase
   * should take over for this tick.
   */
  function holdPost(game, u, order, tc, range, dist, dt, allowRepath) {
    const s = order.post, map = game.map;
    const drift = Math.hypot(tc.x - s.tx, tc.y - s.ty);
    if (s.held && dist <= range) {
      if (u.path.length) u.path = [];
      return true;
    }
    const tick = game.tick | 0;
    if (s.spare) {
      if (s.held) s.held = false, s.lost = true;
    } else if (s.held || (drift > (dist > range + 8 ? 2.5 : 1) && tick - s.at >= 10) || (drift > 0.15 && !s.lost && !u.path.length)) {
      // The target moved on: carry the post along with it.
      const r = Math.min(Math.hypot(s.ox, s.oy), range - 0.5);
      const a = Math.atan2(s.oy, s.ox);
      let way = null;
      for (const turn of [0, 0.6, -0.6, 1.2, -1.2]) {
        const post = { x: tc.x + Math.cos(a + turn) * r, y: tc.y + Math.sin(a + turn) * r };
        if (!D.Map.isWalkable(map, Math.floor(post.x), Math.floor(post.y))) continue;
        way = wayToPost(map, u, [], post, tc, 0.9, null);
        if (!way && turn === 0 && allowRepath()) {
          const route = D.Path.find(map, u.x, u.y, post.x, post.y);
          if (route && route.length) way = wayToSlot(map, u, route, post);
        }
        if (way) break;
      }
      s.tx = tc.x;
      s.ty = tc.y;
      s.at = tick;
      s.held = false;
      s.idle = 0;
      s.lost = !way;
      if (way) u.path = way;
    }
    if (s.lost) {
      if (dist > range) return false;
      s.lost = false;
      u.path = [];
    }
    if (u.path.length) {
      const px = u.x, py = u.y;
      D.Orders.followPath(game, u, dt);
      s.idle = Math.hypot(u.x - px, u.y - py) > 0.002 ? 0 : s.idle + dt;
      if (s.idle < 1) {
        if (u.stuck) clearStuck(u);
        return true;
      }
      u.path = [];
    }
    if (Math.hypot(u.x - tc.x, u.y - tc.y) <= range) {
      s.held = true;
      u._noProgressSec = 0;
      clearStuck(u);
      return true;
    }
    s.lost = true;
    return false;
  }

  // Self-chosen attack orders in single player -> the tick they may next look for a spot.
  const chosen = new WeakMap();

  function chooseTarget(game, u, target) {
    const order = { type: 'attack', targetId: target.id };
    setOrder(u, order);
    if (ownOrders(game)) chosen.set(order, -99);
    if (D.Pilot && D.Pilot.chose && !game.multiplayer && !game.replay && !game._serverSim) D.Pilot.chose(u, order);
  }

  /**
   * Single player: send a chaser to a free spot on the near side of its
   * target, clear of parked friends and a little further from enemies, so it
   * drives there once instead of parking inside a friend and shuffling out.
   */
  function takeSpot(game, u, order, target, tc, range) {
    const def = D.config.units[u.type];
    if (def.weapon.minRange > 0) return false;
    // Two units hunting each other would circle; let them meet head on.
    if (target.order && target.order.type === 'attack' && target.order.targetId === u.id) return false;
    const veh = def.kind === 'vehicle', gap = 0.95, lim = range + 3;
    const near = [];
    for (const o of game.units) {
      if (o === u || o.hp <= 0) continue;
      let x = o.x, y = o.y;
      const s = o.order && o.order.post;
      if (s && !s.held && !s.lost) {
        x = s.tx + s.ox;
        y = s.ty + s.oy;
      } else if (o.path && o.path.length) continue;
      if (Math.abs(x - tc.x) > lim || Math.abs(y - tc.y) > lim) continue;
      const ov = D.config.units[o.type].kind === 'vehicle';
      let g = veh && ov ? gap : veh || ov ? gap * 0.7 : gap * 0.6;
      if (o.owner !== u.owner) g = Math.max(g, veh && ov ? 1.6 : 1.0);
      near.push({ x, y, g2: g * g });
    }
    const free = (x, y) => {
      for (const n of near) if ((n.x - x) ** 2 + (n.y - y) ** 2 < n.g2) return false;
      return true;
    };
    const a0 = Math.atan2(u.y - tc.y, u.x - tc.x);
    const sg = u.id % 2 ? 1 : -1;
    let best = null, cost0 = Infinity;
    for (let ring = 0; ring < 2; ring++) {
      const r = range - 0.15 - ring * gap * 0.9;
      if (r < 1.2) break;
      const da = (gap * 0.5) / r;
      for (let k = 0; k * da <= 1.2; k++) {
        const cost = k * da * r + ring * 1.2;
        if (cost >= cost0) break;
        for (let side = 0; side < (k ? 2 : 1); side++) {
          const a = a0 + (side ? -sg : sg) * k * da;
          const x = tc.x + Math.cos(a) * r, y = tc.y + Math.sin(a) * r;
          if (free(x, y) && clearLine(game.map, u.x, u.y, x, y)) {
            best = { x, y };
            cost0 = cost;
            break;
          }
        }
      }
    }
    if (!best) return false;
    u.path = [best];
    order.post = { ox: best.x - tc.x, oy: best.y - tc.y, tx: tc.x, ty: tc.y, held: false, at: game.tick | 0, idle: 0, auto: true };
    return true;
  }

  /**
   * Single player upkeep of a self-chosen attack. Returns true when the unit
   * is done for this tick.
   */
  function tendFight(game, u, order, target, tc, range, dist) {
    const tick = game.tick | 0;
    // Leave the layout of an ordered group attack undisturbed.
    const held = target.order && target.order.post;
    if (held && !held.auto) {
      if (order.post) {
        delete order.post;
        u.path = [];
      }
      return false;
    }
    // Another enemy is already in reach: fight that one here rather than
    // driving on through the opposing line.
    if (dist > range && (tick + u.id) % 5 === 0) {
      const c = D.Combat.findHostileInRadius(game, u, 'weapon');
      if (c && c.tileW == null) {
        delete order.post;
        order.targetId = c.id;
        u.path = [];
        return true;
      }
    }
    const s = order.post;
    if (s) {
      // The spot is fixed ground. If the target leaves, chase the ordinary way.
      if (s.held ? dist > range : Math.hypot(tc.x - s.tx, tc.y - s.ty) > 0.6) {
        delete order.post;
        u.path = [];
        chosen.set(order, tick);
      }
      return false;
    }
    if (dist > range && dist < range + 2.5 && tick - chosen.get(order) > 30) {
      chosen.set(order, tick);
      return takeSpot(game, u, order, target, tc, range);
    }
    return false;
  }

  // Easing steps still owed from the last separation pass, per game.
  const easing = new WeakMap();

  /** One tick of easing apart. A fighter is never eased out of range of its target. */
  function easeStep(game, e) {
    const u = e.u;
    if (u.hp <= 0 || u.order !== e.order || (u.path && u.path.length)) return;
    let nx = u.x + e.dx, ny = u.y + e.dy;
    const t = e.t;
    if (t) {
      if (t.hp <= 0) return;
      const tc = t.tileW != null ? D.Entities.buildingCenter(t) : t;
      const dist = Math.hypot(u.x - tc.x, u.y - tc.y);
      if (dist > e.range) return;
      const lim = Math.max(dist, e.range - 0.05);
      const nd = Math.hypot(nx - tc.x, ny - tc.y);
      if (nd > lim) {
        nx = tc.x + ((nx - tc.x) / nd) * lim;
        ny = tc.y + ((ny - tc.y) / nd) * lim;
      }
    }
    if (game.wrecks && !game.wrecks.free(u, nx, ny)) return;
    if (D.Map.isWalkable(game.map, Math.floor(nx), Math.floor(ny))) {
      u.x = nx;
      u.y = ny;
    }
  }

  /**
   * Single player, every side alike: spread each separation push over the
   * three ticks until the next pass, at about driving pace, so nobody jumps.
   * At the edge of weapon range the outward part of a push turns sideways
   * along the firing line, which ends the shove-out-and-drive-back shuffle.
   */
  function easeApart(game, list, pushX, pushY, dt) {
    const owed = [];
    for (let i = 0; i < list.length; i++) {
      let px = pushX[i], py = pushY[i];
      if (px === 0 && py === 0) continue;
      const u = list[i];
      if (u.pilot || D.Combat.isImmobile(u)) continue;
      const order = u.order;
      if (order && order.post) continue;
      const len = Math.hypot(px, py);
      const cap = Math.min(1.4, Math.max(0.5, D.Orders.speedOf(game, u))) * dt;
      const step = Math.min(cap, len * 0.12);
      px *= step / len;
      py *= step / len;
      const e = { u, order, dx: px, dy: py, t: null, range: 0 };
      if (order && order.type === 'attack') {
        const t = D.Entities.getById(game, order.targetId);
        const def = D.config.units[u.type];
        if (t && t.hp > 0 && def && def.weapon) {
          const tc = t.tileW != null ? D.Entities.buildingCenter(t) : t;
          const range = def.weapon.range;
          const dist = Math.hypot(u.x - tc.x, u.y - tc.y);
          // Waiting for a path to chase: don't drift further out meanwhile.
          if (dist > range) continue;
          e.t = t;
          e.range = range;
          if (dist > 1e-6 && Math.hypot(u.x + px * 3 - tc.x, u.y + py * 3 - tc.y) > range - 0.05) {
            const rx = (u.x - tc.x) / dist, ry = (u.y - tc.y) / dist;
            const side = -px * ry + py * rx, out = px * rx + py * ry;
            const sg = Math.abs(side) > step * 0.05 ? Math.sign(side) : u.id % 2 ? 1 : -1;
            const s = sg * Math.min(step, Math.abs(side) + Math.max(0, out) * 0.7);
            e.dx = -ry * s;
            e.dy = rx * s;
          }
        }
      }
      easeStep(game, e);
      owed.push(e);
    }
    easing.set(game, owed);
  }

  /**
   * Soft separation for units that are not actively pathing.
   * - Never push units that still have a path (fights followPath / vibration).
   * - Idle units (no move order) get a stronger unstack so group-arrivals don't pile.
   *
   * Runs in the sim (SP + server MP). Pure client-side separation cannot work for
   * multiplayer: the next server snapshot overwrites positions.
   */
  function applySeparation(game, dt) {
    const units = game.units;
    if (!units || units.length < 2) return;
    if ((game.tick | 0) % 3 !== 0) {
      const owed = easing.get(game);
      if (owed && owed.length) {
        if (ownOrders(game)) for (const e of owed) easeStep(game, e);
        else easing.delete(game);
      }
      return;
    }
    const ease = !!(D.Combat && D.Entities) && ownOrders(game);
    if (ease) easing.delete(game);

    // Gentle easing settles closer than a hard shove, so it starts a little wider.
    const r =
      ((D.config.path && D.config.path.separationRadius) != null
        ? D.config.path.separationRadius
        : 0.65) * (ease ? 1.4 : 1);
    const strength =
      (D.config.path && D.config.path.separationStrength) != null
        ? D.config.path.separationStrength
        : 0.4;
    const r2 = r * r;
    const cell = 1;
    const buckets = new Map();

    const list = [];
    for (const u of units) {
      if (u.hp <= 0) continue;
      // Critical: no separation while following a path
      if (u.path && u.path.length > 0) continue;
      // Still on a point-move with empty path (crawling) — don't fight crawl
      if (u.order && (u.order.type === 'move' || u.order.type === 'attack-move')) {
        continue;
      }
      list.push(u);
    }
    const n = list.length;
    if (n < 2 || n > 160) return;

    for (let i = 0; i < n; i++) {
      const u = list[i];
      const bx = Math.floor(u.x / cell);
      const by = Math.floor(u.y / cell);
      const key = by * 4096 + bx;
      let arr = buckets.get(key);
      if (!arr) {
        arr = [];
        buckets.set(key, arr);
      }
      arr.push(i);
    }

    const pushX = new Float64Array(n);
    const pushY = new Float64Array(n);
    const fMul = strength * Math.min(1, dt * 12) * 4;

    for (let i = 0; i < n; i++) {
      const a = list[i];
      const bx = Math.floor(a.x / cell);
      const by = Math.floor(a.y / cell);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const neigh = buckets.get((by + oy) * 4096 + (bx + ox));
          if (!neigh) continue;
          for (let k = 0; k < neigh.length; k++) {
            const j = neigh[k];
            if (j <= i) continue;
            const b = list[j];
            if (a.owner !== b.owner) continue;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            // Two units on the very same spot would otherwise stay merged.
            if (ease && dx * dx + dy * dy < 1e-8) {
              dx = Math.cos(b.id * 2.4) * 0.01;
              dy = Math.sin(b.id * 2.4) * 0.01;
            }
            const d2 = dx * dx + dy * dy;
            if (d2 >= r2 || d2 < 1e-8) continue;
            const d = Math.sqrt(d2);
            const pen = (r - d) / r;
            const f = pen * fMul;
            const ux = dx / d;
            const uy = dy / d;
            pushX[i] -= ux * f;
            pushY[i] -= uy * f;
            pushX[j] += ux * f;
            pushY[j] += uy * f;
          }
        }
      }
    }
    if (ease) return easeApart(game, list, pushX, pushY, dt);
    for (let i = 0; i < n; i++) {
      if (pushX[i] === 0 && pushY[i] === 0) continue;
      const u = list[i];
      if (u.pilot || (D.Combat && D.Combat.isImmobile(u))) continue;
      if (posts && u.order && u.order.post) continue;
      if (afoot && D.Pilot.onFoot(game, u)) continue;
      const nx = u.x + pushX[i];
      const ny = u.y + pushY[i];
      if (game.wrecks && !game.wrecks.free(u, nx, ny)) continue;
      if (D.Map.isWalkable(game.map, Math.floor(nx), Math.floor(ny))) {
        u.x = nx;
        u.y = ny;
      }
    }
  }

  /** True if another living unit (any owner) is near world point. */
  function unitNear(game, x, y, radius, except) {
    const r2 = radius * radius;
    for (const o of game.units) {
      if (o === except || o.hp <= 0) continue;
      const dx = o.x - x;
      const dy = o.y - y;
      if (dx * dx + dy * dy < r2) return o;
    }
    return null;
  }

  /** Pick a walkable alternate goal near (gx,gy) when primary is jammed. */
  function alternateGoal(map, gx, gy, preferAwayFrom, maxR) {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const R = maxR != null ? maxR : 10;
    let best = null;
    let bestScore = -1e9;
    for (let r = 1; r <= R; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const tx = cx + dx;
          const ty = cy + dy;
          if (!D.Map.isWalkable(map, tx, ty)) continue;
          // Prefer open tiles so we don't re-wedge in 1-wide pockets
          let open = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              if (D.Map.isWalkable(map, tx + ox, ty + oy)) open++;
            }
          }
          let score = -r + open * 0.35;
          if (preferAwayFrom) {
            score += Math.hypot(tx + 0.5 - preferAwayFrom.x, ty + 0.5 - preferAwayFrom.y) * 0.12;
          }
          if (score > bestScore) {
            bestScore = score;
            best = { x: tx + 0.5, y: ty + 0.5 };
          }
        }
      }
      if (best && r >= 3 && bestScore > -2) break;
    }
    return best;
  }

  /** If unit is on a blocked tile, snap to nearest walkable (prevents permanent no-path). */
  function unstickStart(game, u) {
    if (!game.map || !D.Map) return false;
    const tx = Math.floor(u.x);
    const ty = Math.floor(u.y);
    if (D.Map.isWalkable(game.map, tx, ty)) return false;
    const n =
      D.Path && D.Path.nearestWalkable
        ? D.Path.nearestWalkable(game.map, u.x, u.y, 5)
        : null;
    if (!n) return false;
    if (stepsOff(game, u)) return false;
    u.x = n.gx + 0.5;
    u.y = n.gy + 0.5;
    return true;
  }

  function followStandoff() {
    return (D.config.path && D.config.path.followStandoff) != null
      ? D.config.path.followStandoff
      : 1.75;
  }

  function followRepathDist() {
    return (D.config.path && D.config.path.followRepathDist) != null
      ? D.config.path.followRepathDist
      : 1.25;
  }

  /**
   * Goal near a follow target: standoff ring, stable per-unit angle to reduce stacking.
   * @param {object} target unit
   * @param {object} follower unit
   * @param {number} [slotIndex] optional group index for ring spacing
   */
  function followGoal(target, follower, slotIndex) {
    const standoff = followStandoff();
    const idx = slotIndex != null ? slotIndex : follower.id || 0;
    const ang = ((idx * 2.399963) % (Math.PI * 2)) + (follower.id || 0) * 0.17;
    let gx = target.x + Math.cos(ang) * standoff;
    let gy = target.y + Math.sin(ang) * standoff;
    return { x: gx, y: gy };
  }

  /** True if follower's owner can see target (friendly always; enemy needs FOW). */
  function canFollowTarget(game, owner, target) {
    if (!target || target.hp <= 0) return false;
    // Buildings not supported in v1
    if (target.tileW != null) return false;
    if (target.owner === owner) return true;
    if (D.Combat && D.Combat.canSee) {
      return D.Combat.canSee(game, owner, target.x, target.y);
    }
    if (D.Map && D.Map.isVisible) {
      return D.Map.isVisible(game, owner, Math.floor(target.x), Math.floor(target.y));
    }
    return true;
  }

  const POCKET = 150; // fewer connected tiles than this may be a gap sealed in by buildings

  /** Tiles connected to (x, y), up to POCKET + 1 of them. */
  function groundAt(map, x, y) {
    const w = map.width, seen = new Set([y * w + x]), q = [y * w + x];
    for (let h = 0; h < q.length && q.length <= POCKET; h++) {
      const a = q[h] % w, b = (q[h] - a) / w;
      for (let d = 0; d < 4; d++) {
        const nx = a + (d === 0 ? 1 : d === 1 ? -1 : 0), ny = b + (d === 2 ? 1 : d === 3 ? -1 : 0), i = ny * w + nx;
        if (seen.has(i) || !D.Map.isWalkable(map, nx, ny)) continue;
        seen.add(i);
        q.push(i);
      }
    }
    return seen;
  }

  /**
   * Single player: tells whether a tile among `spots` ({tx, ty}) leads out into
   * the open. Units put down in a gap sealed between buildings can never leave.
   * Null outside single player.
   */
  function openGround(game, spots) {
    if (!game.map || !D.Map || !ownOrders(game)) return null;
    const map = game.map, w = map.width, known = new Map();
    const size = (x, y) => {
      let n = known.get(y * w + x);
      if (n == null) {
        const g = groundAt(map, x, y);
        n = g.size;
        for (const i of g) known.set(i, n);
      }
      return n;
    };
    let most = 0;
    return (x, y) => {
      const n = size(x, y);
      if (n > POCKET) return true;
      if (!most) for (const s of spots) if ((most = Math.max(most, size(s.tx, s.ty))) > POCKET) break;
      return n >= most;
    };
  }

  const leaving = new WeakMap(); // unit -> its way out of a sealed gap

  /**
   * Single player: a unit that new buildings have walled into a small gap walks
   * out by the shortest crossing instead of crawling against the walls forever.
   */
  function leavePocket(game, u, order, to = order) {
    const map = game.map, w = map.width;
    const x = Math.floor(u.x), y = Math.floor(u.y);
    if (!D.Map.isWalkable(map, x, y) || !D.Path.resolveGoal || !ownOrders(game)) return false;
    const here = groundAt(map, x, y);
    if (here.size > 40) return false;
    const goal = D.Path.resolveGoal(map, to.x, to.y);
    if (!goal || here.has(goal.gy * w + goal.gx)) return false;
    const there = groundAt(map, goal.gx, goal.gy);
    if (there.size <= POCKET) return false;
    // Only the unit's own buildings may be crossed: walls, enemy buildings and cliffs still hold.
    const crossable = new Set();
    for (const o of game.buildings || []) {
      if (o.owner !== u.owner || o.type === 'wall' || o.type === 'concrete') continue;
      if (o.tileX > x + 8 || o.tileY > y + 8 || o.tileX + o.tileW < x - 8 || o.tileY + o.tileH < y - 8) continue;
      for (let j = 0; j < o.tileH; j++) for (let i = 0; i < o.tileW; i++) crossable.add((o.tileY + j) * w + o.tileX + i);
    }
    if (!crossable.size) return false;
    // Breadth first, the sides facing the goal first.
    const sx = goal.gx < x ? -1 : 1, sy = goal.gy < y ? -1 : 1;
    const dirs = [[sx, 0], [0, sy], [-sx, 0], [0, -sy]];
    const start = y * w + x, from = new Map([[start, -1]]), q = [start];
    for (let h = 0; h < q.length; h++) {
      const a = q[h] % w, b = (q[h] - a) / w;
      for (const [dx, dy] of dirs) {
        const nx = a + dx, ny = b + dy, i = ny * w + nx;
        if (Math.abs(nx - x) + Math.abs(ny - y) > 8 || from.has(i) || nx < 0 || ny < 0 || nx >= w || ny >= map.height) continue;
        const open = D.Map.isWalkable(map, nx, ny);
        if (!open && !crossable.has(i)) continue;
        from.set(i, q[h]);
        if (!open || here.has(i)) { q.push(i); continue; }
        const way = D.Path.find(map, nx + 0.5, ny + 0.5, to.x, to.y);
        if (!way || !way.length) continue;
        const out = [];
        for (let k = i; k !== start; k = from.get(k)) out.unshift({ x: (k % w) + 0.5, y: Math.floor(k / w) + 0.5 });
        leaving.set(u, { order, out, way });
        u.path = out.concat(way);
        u._lastRepathTick = game.tick;
        return true;
      }
    }
    return false;
  }

  /** Walk on out of a sealed gap. False once outside or given another order. */
  function walkOut(game, u, dt) {
    const l = leaving.get(u);
    if (l.order !== u.order || !l.out.length) {
      leaving.delete(u);
      return false;
    }
    u.path = l.out;
    D.Orders.followPath(game, u, dt);
    u.path = l.out.concat(l.way);
    u._noProgressSec = 0;
    clearStuck(u);
    return true;
  }

  const stepping = new WeakMap(); // unit -> its way off a building put down on it, or { retry }
  const walkers = new WeakMap(); // game -> units walking off, so that the common case skips the lookup
  let steppers = null;

  /** Whether the ground under `u` is blocked; the cheap test made for every unit each tick. */
  function onBlocked(map, u) {
    const x = Math.floor(u.x), y = Math.floor(u.y);
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
    return map.blocked[y * map.width + x] !== 0;
  }

  /**
   * Single player: the way off a building that was put down on `u`. Only that
   * building and the unit's own non-wall buildings may be crossed. Null when
   * there is none.
   */
  function wayOff(game, u) {
    const map = game.map, w = map.width, x = Math.floor(u.x), y = Math.floor(u.y);
    const mine = (b) => b.owner === u.owner && b.type !== 'wall';
    const under = (b) => b.type !== 'concrete' && x >= b.tileX && y >= b.tileY && x < b.tileX + b.tileW && y < b.tileY + b.tileH;
    const b = (game.buildings || []).find(under);
    if (!b) return null;
    const pass = new Set();
    const open = (o) => { for (let j = 0; j < o.tileH; j++) for (let i = 0; i < o.tileW; i++) pass.add((o.tileY + j) * w + o.tileX + i); };
    open(b);
    const start = y * w + x;
    let from, exits;
    const search = () => {
      from = new Map([[start, -1]]);
      exits = [];
      const q = [start];
      for (let h = 0; h < q.length; h++) {
        const a = q[h] % w, c = (q[h] - a) / w;
        for (let d = 0; d < 4; d++) {
          const nx = a + (d === 0 ? 1 : d === 1 ? -1 : 0), ny = c + (d === 2 ? 1 : d === 3 ? -1 : 0), i = ny * w + nx;
          if (nx < 0 || ny < 0 || nx >= w || ny >= map.height || from.has(i) || Math.abs(nx - x) + Math.abs(ny - y) > 8) continue;
          const free = D.Map.isWalkable(map, nx, ny);
          if (!free && !pass.has(i)) continue;
          from.set(i, q[h]);
          if (free) exits.push({ tx: nx, ty: ny, i });
          else q.push(i);
        }
      }
    };
    search();
    if (!exits.length) {
      for (const o of game.buildings) if (o.type !== 'concrete' && mine(o) && Math.abs(o.tileX - x) < 12 && Math.abs(o.tileY - y) < 12) open(o);
      search();
      if (!exits.length) return null;
    }
    const at = (i) => ({ x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 });
    // Whether a straight walk stays on the tiles that may be crossed.
    const fits = (p, q) => {
      const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * 8), end = Math.floor(q.y) * w + Math.floor(q.x);
      for (let k = 1; k < n; k++) {
        const i = Math.floor(p.y + ((q.y - p.y) * k) / n) * w + Math.floor(p.x + ((q.x - p.x) * k) / n);
        if (i !== end && !pass.has(i)) return false;
      }
      return true;
    };
    // Off its own building a unit looks for open ground. Off a wall or an enemy
    // building it only steps to the nearest edge, wherever it was headed.
    const roomy = mine(b) && openGround(game, exits);
    let pick = null, least = Infinity;
    for (const e of exits) {
      const chain = [];
      for (let k = e.i; k !== start; k = from.get(k)) chain.unshift(at(k));
      const end = chain[chain.length - 1];
      const way = fits(u, end) ? [end] : [at(start)].concat(chain);
      let cost = 0, p = u;
      for (const q of way) { cost += Math.hypot(q.x - p.x, q.y - p.y); p = q; }
      if (roomy) {
        if (!roomy(e.tx, e.ty)) cost += 100;
        if (unitNear(game, end.x, end.y, 0.6, u)) cost += 0.75;
      }
      if (cost < least) { least = cost; pick = way; }
    }
    return pick;
  }

  /** Whether `u` is walking, or is about to walk, off a building put down on it. */
  function stepsOff(game, u) {
    if (!D.Map || !game.map || !ownOrders(game) || u.pilot) return false;
    if (D.Combat && D.Combat.isImmobile && D.Combat.isImmobile(u)) return false;
    if (leaving.has(u)) return false;
    const s = stepping.get(u);
    if (s && s.way) return true;
    return !D.Map.isWalkable(game.map, Math.floor(u.x), Math.floor(u.y)) && !!wayOff(game, u);
  }

  /**
   * Single player, every side alike: a unit caught under a new building walks
   * off it at once, at its own pace. True while it is busy doing so.
   */
  function stepOff(game, u, dt) {
    const map = game.map;
    let s = stepping.get(u);
    if (!s && D.Map.isWalkable(map, Math.floor(u.x), Math.floor(u.y))) return false;
    if (s && s.way) {
      const end = s.way[s.way.length - 1];
      if (!end || !D.Map.isWalkable(map, Math.floor(end.x), Math.floor(end.y))) {
        stepping.delete(u);
        steppers.delete(u);
        if (u.path === s.way) u.path = [];
        if (u.order && u.order.post) {
          if (u.order.post.auto) delete u.order.post;
          else u.order.post.lost = true;
        }
        u._lastRepathTick = -999;
        s = null;
      }
    }
    if (!s || !s.way) {
      if (D.Map.isWalkable(map, Math.floor(u.x), Math.floor(u.y))) return false;
      if (leaving.has(u)) {
        if (leaving.get(u).order === u.order) return false;
        leaving.delete(u);
      }
      const now = game.tick | 0;
      if (s && now < s.retry && now >= s.retry - 40) return false;
      const way = wayOff(game, u);
      if (!way) {
        stepping.set(u, { retry: now + 40 });
        return false;
      }
      stepping.set(u, (s = { way }));
      steppers.add(u);
    }
    u.path = s.way;
    D.Orders.followPath(game, u, dt);
    u._noProgressSec = 0;
    if (u.stuck) clearStuck(u);
    return true;
  }

  /** Whether the straight walk between two points runs well inside a blocked tile. */
  function runsThrough(map, a, b) {
    const x0 = Math.floor(a.x), y0 = Math.floor(a.y), x1 = Math.floor(b.x), y1 = Math.floor(b.y);
    if (x0 === x1 && y0 === y1) return false;
    if (Math.abs(x1 - x0) <= 1 && Math.abs(y1 - y0) <= 1 && D.Map.isWalkable(map, x1, y1) &&
        D.Map.isWalkable(map, x1, y0) && D.Map.isWalkable(map, x0, y1)) return false;
    if (!D.Map.isWalkable(map, x1, y1)) return true;
    if (clearLine(map, a.x, a.y, b.x, b.y)) return false;
    const dx = b.x - a.x, dy = b.y - a.y, n = Math.ceil(Math.hypot(dx, dy) * 10);
    for (let k = 1; k <= n; k++) {
      const x = a.x + (dx * k) / n, y = a.y + (dy * k) / n, tx = Math.floor(x), ty = Math.floor(y);
      if (D.Map.isWalkable(map, tx, ty)) continue;
      // Brushing past a corner is left alone.
      const fx = x - tx, fy = y - ty, m = 0.1;
      if ((fx < m && D.Map.isWalkable(map, tx - 1, ty)) || (fx > 1 - m && D.Map.isWalkable(map, tx + 1, ty)) ||
          (fy < m && D.Map.isWalkable(map, tx, ty - 1)) || (fy > 1 - m && D.Map.isWalkable(map, tx, ty + 1))) continue;
      return true;
    }
    return false;
  }

  /**
   * Single player, every side alike: a route laid before a building went up on
   * it is laid again around that building. With no way around, the route is
   * dropped and the ordinary recovery takes over.
   */
  const mended = new WeakMap(); // unit -> { wp, n }: the leg last checked and how many buildings stood then
  function mendRoute(game, u) {
    const map = game.map, path = u.path, wp = path[0];
    // Once per leg is enough, unless a building has come or gone since.
    const seen = mended.get(u), n = game.buildings ? game.buildings.length : 0;
    if (seen && seen.wp === wp && seen.n === n) return;
    if (seen) { seen.wp = wp; seen.n = n; } else mended.set(u, { wp, n });
    if (!runsThrough(map, u, wp) && !(path.length > 1 && runsThrough(map, wp, path[1]))) return;
    if (!D.Map || !D.Path) return;
    const x = Math.floor(u.x), y = Math.floor(u.y);
    if (!D.Map.isWalkable(map, x, y) || leaving.has(u) || (stepping.get(u) || {}).way || !ownOrders(game)) return;
    const o = u.order, end = path[path.length - 1];
    const free = D.Map.isWalkable(map, Math.floor(end.x), Math.floor(end.y));
    const moving = o && (o.type === 'move' || o.type === 'attack-move');
    if (o && o.post && !free) {
      if (o.post.auto) delete o.post;
      else o.post.lost = true;
      u.path = [];
      return;
    }
    let goal = end;
    if (moving && !free) {
      // The place itself was built over: stop at the nearest free tile beside it.
      const taken = new Set();
      for (const v of game.units) if (v !== u && v.hp > 0 && v.owner === u.owner) {
        const p = v.order && v.order.x != null ? v.order : v;
        taken.add(Math.floor(p.y) * map.width + Math.floor(p.x));
      }
      const spots = [];
      for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
        const tx = Math.floor(end.x) + i, ty = Math.floor(end.y) + j;
        if (D.Map.isWalkable(map, tx, ty)) spots.push({ tx, ty, c: Math.hypot(tx + 0.5 - end.x, ty + 0.5 - end.y) + 0.05 * Math.hypot(tx - u.x, ty - u.y) + (taken.has(ty * map.width + tx) ? 10 : 0) });
      }
      const roomy = spots.length && openGround(game, spots);
      let best = null;
      for (const c of spots) if (roomy(c.tx, c.ty) && (!best || c.c < best.c)) best = c;
      if (best) goal = { x: best.tx + 0.5, y: best.ty + 0.5 };
    }
    const way = D.Path.find(map, u.x, u.y, goal.x, goal.y);
    u._lastRepathTick = game.tick;
    if (!way || !way.length) {
      if (o && o.post) {
        if (o.post.auto) delete o.post;
        else o.post.lost = true;
      }
      u.path = [];
      return;
    }
    const last = way[way.length - 1], prev = way.length > 1 ? way[way.length - 2] : u;
    if (free && clearLine(map, prev.x, prev.y, end.x, end.y)) way[way.length - 1] = { x: end.x, y: end.y };
    else if (moving && Math.hypot(last.x - o.x, last.y - o.y) > 0.3) { o.x = last.x; o.y = last.y; }
    if (runsThrough(map, u, way[0])) way.unshift({ x: x + 0.5, y: y + 0.5 });
    u.path = way;
  }

  /**
   * Aggressive repath when empty-path / stuck: personal slot → group click → alts.
   * @returns {boolean} true if a non-empty path was assigned
   */
  function recoverPath(game, u, order, allowRepath) {
    if (!D.Path || !game.map) return false;
    unstickStart(game, u);
    if (allowRepath && !allowRepath()) return false;

    const candidates = [];
    if (order.x != null && order.y != null) candidates.push({ x: order.x, y: order.y });
    if (order.groupX != null && order.groupY != null) {
      candidates.push({ x: order.groupX, y: order.groupY });
    }
    const alt1 = alternateGoal(game.map, order.x, order.y, { x: u.x, y: u.y }, 10);
    if (alt1) candidates.push(alt1);
    if (order.groupX != null) {
      const altG = alternateGoal(
        game.map,
        order.groupX,
        order.groupY,
        { x: u.x, y: u.y },
        10
      );
      if (altG) candidates.push(altG);
    }
    // Escape near self toward goal
    const toward = alternateGoal(game.map, u.x, u.y, null, 4);
    if (toward) candidates.push(toward);

    for (const c of candidates) {
      const path = D.Path.find(game.map, u.x, u.y, c.x, c.y);
      if (path && path.length) {
        u.path = path;
        u._lastRepathTick = game.tick;
        // If we had to abandon personal slot, retarget order to reachable point
        if (Math.hypot(c.x - order.x, c.y - order.y) > 0.6) {
          u.order = Object.assign({}, order, { x: c.x, y: c.y });
          u.orders = [u.order];
        }
        return true;
      }
      if (c === candidates[0] && leavePocket(game, u, order)) return true;
    }
    u.path = [];
    u._lastRepathTick = game.tick;
    return false;
  }

  /**
   * Last-resort crawl: one walkable step toward (tx,ty) so armies never freeze solid
   * when A-star or flow fails (chokes, spam repath budget, bad formation slots).
   * @returns {boolean} true if the unit moved
   */
  function stepToward(game, u, tx, ty, dt) {
    if (!game.map || !D.Map) return false;
    unstickStart(game, u);
    const speed = D.Orders.speedOf(game, u);
    const step = Math.min(speed * (dt || 0.05), 0.95);
    const dx = tx - u.x;
    const dy = ty - u.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.08) return false;
    if (game.wrecks && game.wrecks.crawl(u, tx, ty)) return false;

    const ux = dx / dist;
    const uy = dy / dist;
    // Toward goal, then diagonals/sides, then any walkable neighbor
    const dirs = [
      [ux, uy],
      [ux - uy * 0.5, uy + ux * 0.5],
      [ux + uy * 0.5, uy - ux * 0.5],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];

    let best = null;
    let bestNd = dist + 1;
    let any = null;
    for (const [sx, sy] of dirs) {
      const len = Math.hypot(sx, sy) || 1;
      const nx = u.x + (sx / len) * step;
      const ny = u.y + (sy / len) * step;
      if (!D.Map.isWalkable(game.map, Math.floor(nx), Math.floor(ny))) continue;
      const nd = Math.hypot(tx - nx, ty - ny);
      if (!any) any = { nx, ny, sx: sx / len, sy: sy / len };
      if (nd < bestNd) {
        bestNd = nd;
        best = { nx, ny, sx: sx / len, sy: sy / len };
      }
    }
    // Prefer progress toward goal; if boxed in, take any walkable step (escape)
    if (!best || bestNd >= dist - 1e-4) best = any;
    if (!best) return false;
    u.x = best.nx;
    u.y = best.ny;
    u.facing = (Math.atan2(best.sy, best.sx) + Math.PI * 2) % (Math.PI * 2);
    // Micro-waypoint ahead so the next tick still has a path to follow
    const mx = u.x + best.sx * 0.9;
    const my = u.y + best.sy * 0.9;
    if (D.Map.isWalkable(game.map, Math.floor(mx), Math.floor(my))) {
      u.path = [{ x: mx, y: my }];
    }
    return true;
  }

  function stuckMessage(u) {
    const name = (D.config.units[u.type] && D.config.units[u.type].name) || u.type;
    const tips = {
      path: name + ' is stuck — no path (clear walls/units or re-order).',
      dock: name + ' waiting — refinery dock is busy.',
      silos: name + ' cannot unload — silos full (build silos or spend credits).',
      deploy:
        name +
        ' cannot deploy — need a clear 2×2 rock pad (move onto rock, then E).',
      blocked: name + ' is stuck.',
    };
    return tips[u.stuckReason] || tips.blocked;
  }

  /**
   * Path a list of units to (gx,gy). If any fail, retry only the failures in
   * smaller subsets down to size 1 (individual A*). Guarantees we always try
   * singles when the whole blob is frozen.
   * @returns {{ ok:number, fail:number }}
   */
  function cascadePathUnits(map, units, gx, gy) {
    if (!units || !units.length || !map || !D.Path) {
      return { ok: 0, fail: 0 };
    }
    const cascade =
      (D.config.path && D.config.path.pathCascade) || [16, 8, 4, 1];
    let pending = units.slice();
    let okTotal = 0;

    // First pass: natural chunk size (or all if small)
    const firstN = Math.min(
      pending.length,
      (D.config.path && D.config.path.massPathChunk) || 24
    );
    const sizes = [firstN].concat(cascade).filter((n, i, a) => n > 0 && a.indexOf(n) === i);
    // Ensure 1 is last
    if (sizes[sizes.length - 1] !== 1) sizes.push(1);

    for (let s = 0; s < sizes.length && pending.length; s++) {
      const size = sizes[s];
      const nextFail = [];
      for (let i = 0; i < pending.length; i += size) {
        const slice = pending.slice(i, i + size);
        if (size === 1) {
          for (const u of slice) {
            // Individual A* + recovery goals — last resort that usually works
            let path = D.Path.find(map, u.x, u.y, gx, gy);
            if (!path || !path.length) {
              const alt = alternateGoal(map, gx, gy, { x: u.x, y: u.y }, 14);
              if (alt) path = D.Path.find(map, u.x, u.y, alt.x, alt.y);
              if (path && path.length && u.order) {
                u.order = Object.assign({}, u.order, { x: alt.x, y: alt.y });
                u.orders = [u.order];
              }
            }
            if (path && path.length) {
              u.path = path;
              okTotal++;
            } else {
              u.path = [];
              nextFail.push(u);
            }
          }
        } else {
          if (D.Path.assignGroupMove) {
            D.Path.assignGroupMove(map, slice, gx, gy);
          } else {
            for (const u of slice) {
              u.path = D.Path.find(map, u.x, u.y, gx, gy) || [];
            }
          }
          for (const u of slice) {
            if (u.path && u.path.length) okTotal++;
            else {
              u.path = [];
              nextFail.push(u);
            }
          }
        }
      }
      pending = nextFail;
      // If this size got nobody, jump toward singles faster
      if (pending.length === units.length && size > 1) continue;
    }
    return { ok: okTotal, fail: pending.length };
  }

  /**
   * Units that should be moving but aren't: empty path or no progress, with a
   * move/attack-move order, not already at goal.
   */
  function collectFrozenMovers(game, owner) {
    const out = [];
    const arrive =
      (D.config.path && D.config.path.arrivalDist) != null
        ? D.config.path.arrivalDist + 0.5
        : 0.6;
    for (const u of game.units) {
      if (u.owner !== owner || u.hp <= 0) continue;
      const o = u.order;
      if (!o || (o.type !== 'move' && o.type !== 'attack-move')) continue;
      const d = Math.hypot(u.x - o.x, u.y - o.y);
      if (d < arrive) continue;
      const empty = !u.path || !u.path.length;
      const stalled = (u._noProgressSec || 0) > 0.55;
      const flagged = !!(u.stuck && u.stuckReason === 'path');
      if (empty || stalled || flagged) out.push(u);
    }
    return out;
  }

  /**
   * Detect "nobody can move" blobs and cascade re-path smaller subsets until
   * someone gets a path. SP + server MP only.
   */
  function helpStuckArmy(game, repathsRef, maxRepaths) {
    if (!game || !game.units || !D.Path || !game.map) return;
    if (game.multiplayer && !game._serverSim) return;
    if (game.replay && !game._serverSim) return;

    const warnN =
      (D.config.path && D.config.path.stuckArmyWarn) != null
        ? D.config.path.stuckArmyWarn
        : 6;
    const checkEvery =
      (D.config.path && D.config.path.stuckArmyCheckTicks) != null
        ? D.config.path.stuckArmyCheckTicks
        : 15;
    const maxPerPulse =
      (D.config.path && D.config.path.stuckArmyRepathChunk) != null
        ? D.config.path.stuckArmyRepathChunk
        : 32;

    // Don't thrash every tick
    if (game._stuckArmyRepathTick && game.tick - game._stuckArmyRepathTick < checkEvery) {
      return;
    }

    const owners =
      game.multiplayer && game._serverSim && D.Seats && D.Seats.active
        ? D.Seats.active(game)
        : [
            D.Game && D.Game.me
              ? D.Game.me(game)
              : game.localOwner || 'player',
          ];

    for (const owner of owners) {
      const frozen = collectFrozenMovers(game, owner);
      if (frozen.length < warnN) continue;

      game._stuckArmyRepathTick = game.tick;

      const local =
        D.Game && D.Game.me ? D.Game.me(game) : game.localOwner || 'player';
      if (
        owner === local &&
        D.Game &&
        D.Game.pushMessage &&
        (!game._stuckArmyMsgTick || game.tick - game._stuckArmyMsgTick > 100)
      ) {
        game._stuckArmyMsgTick = game.tick;
        D.Game.pushMessage(
          game,
          frozen.length +
            ' units frozen — cascading re-path (smaller groups → singles).'
        );
      }

      frozen.sort((a, b) => a.id - b.id);
      // Work a pulse of units; rotate offset so everyone eventually gets a turn
      const off = (game._stuckArmyOffset || 0) % Math.max(1, frozen.length);
      game._stuckArmyOffset = off + maxPerPulse;
      const slice = [];
      for (let i = 0; i < Math.min(maxPerPulse, frozen.length); i++) {
        slice.push(frozen[(off + i) % frozen.length]);
      }

      // Common goal = average of group clicks (or personal)
      let gx = 0;
      let gy = 0;
      let nGoal = 0;
      for (const u of slice) {
        clearStuck(u);
        u.path = [];
        u._noProgressSec = 0;
        u._altGoalTried = false;
        u._groupGoalTried = false;
        u._lastRepathTick = -999;
        const ox = u.order.groupX != null ? u.order.groupX : u.order.x;
        const oy = u.order.groupY != null ? u.order.groupY : u.order.y;
        if (ox != null && oy != null) {
          gx += ox;
          gy += oy;
          nGoal++;
        }
      }
      if (!nGoal) continue;
      gx /= nGoal;
      gy /= nGoal;

      // Point everyone at shared walkable goal first (slots often stack / block)
      for (const u of slice) {
        if (u.order) {
          u.order = Object.assign({}, u.order, {
            x: gx,
            y: gy,
            groupX: u.order.groupX != null ? u.order.groupX : gx,
            groupY: u.order.groupY != null ? u.order.groupY : gy,
          });
          u.orders = [u.order];
        }
      }

      const result = cascadePathUnits(game.map, slice, gx, gy);
      // Last-ditch crawl for anyone still empty
      for (const u of slice) {
        if (u.path && u.path.length) continue;
        recoverPath(game, u, u.order, () => {
          if (repathsRef.count >= maxRepaths) return false;
          repathsRef.count++;
          return true;
        });
        if ((!u.path || !u.path.length) && u.order) {
          // Micro-path one step toward goal so they at least leave the pile
          stepToward(game, u, u.order.x, u.order.y, D.config.DT_SEC || 0.05);
        }
      }
      if (game.stats) {
        game.stats.cascadeRepathOk = result.ok;
        game.stats.cascadeRepathFail = result.fail;
      }
    }
  }

  function dockCenter(ref) {
    return {
      x: (ref.dockTileX != null ? ref.dockTileX : ref.tileX) + 0.5,
      y:
        (ref.dockTileY != null ? ref.dockTileY : ref.tileY + (ref.tileH || 1)) +
        0.5,
    };
  }

  /** Who is currently unloading at this refinery (one pad). */
  function dockUnloader(game, refId, except) {
    for (const o of game.units) {
      if (o === except || o.type !== 'harvester' || !o.harvest) continue;
      if (o.harvest.state === 'unload' && o.harvest.refineryId === refId) return o;
    }
    return null;
  }

  /** Stable queue index among harvesters inbound to the same refinery. */
  function dockQueueIndex(game, u, refId) {
    let i = 0;
    for (const o of game.units) {
      if (o === u || o.type !== 'harvester' || !o.harvest) continue;
      if (o.harvest.refineryId !== refId) continue;
      const st = o.harvest.state;
      if (st !== 'moveToRefinery' && st !== 'seekRefinery') continue;
      if (o.id < u.id) i++;
    }
    return i;
  }

  /** Holding pad next to the dock so waiters don't stack on the unloader. */
  function dockHoldPoint(ref, queueIndex) {
    const c = dockCenter(ref);
    const n = queueIndex + 1;
    const side = n % 2 === 0 ? 1 : -1;
    const ring = Math.ceil(n / 2);
    const ang = Math.PI * 0.5 + side * ring * 0.65;
    const rad = 1.7 + Math.floor(queueIndex / 4) * 0.85;
    return { x: c.x + Math.cos(ang) * rad, y: c.y + Math.sin(ang) * rad };
  }

  /** Count harvesters already assigned to a refinery (for load balance). */
  function refineryLoad(game, refId) {
    let n = 0;
    for (const o of game.units) {
      if (o.type !== 'harvester' || !o.harvest) continue;
      if (o.harvest.refineryId === refId && o.harvest.state !== 'idle') n++;
    }
    return n;
  }

  const docks = new WeakMap(); // refinery -> { at, n, ground }: how much ground its dock opens onto

  /**
   * Single player, every side alike: a dock that a later building covers or
   * walls in moves to another free side of the same refinery. Returns the size
   * of the ground the dock opens onto (POCKET + 1 for open ground, 0 for none).
   */
  function tendDock(game, ref) {
    const map = game.map, now = game.tick | 0, n = game.buildings.length;
    const c = dockCenter(ref), cx = Math.floor(c.x), cy = Math.floor(c.y);
    const free = D.Map.isWalkable(map, cx, cy);
    const seen = docks.get(ref);
    if (seen && seen.n === n && now >= seen.at && now - seen.at < 100 && (free || !seen.ground)) return seen.ground;
    const known = new Map();
    const size = (x, y) => {
      if (!D.Map.isWalkable(map, x, y)) return 0;
      let k = known.get(y * map.width + x);
      if (k == null) {
        const g = groundAt(map, x, y);
        k = g.size;
        for (const i of g) known.set(i, k);
      }
      return k;
    };
    let ground = size(cx, cy);
    if (ground <= POCKET) {
      const x0 = ref.tileX, x1 = x0 + ref.tileW, y0 = ref.tileY, y1 = y0 + ref.tileH;
      const mid = x0 + Math.floor(ref.tileW / 2);
      // The order of D.Entities.assignDock first, then the rest of the rim.
      const spots = [[mid, y1], [mid - 1, y1], [mid + 1, y1], [x0 - 1, y0 + 1], [x1, y0 + 1], [x0 - 1, y0], [x1, y0],
        [mid, y0 - 1], [mid - 1, y0 - 1], [mid + 1, y0 - 1], [x0 - 1, y1], [x1, y1], [x0 - 1, y0 - 1], [x1, y0 - 1]];
      for (const [x, y] of spots) {
        const k = size(x, y);
        if (k <= ground) continue;
        ground = k;
        ref.dockTileX = x;
        ref.dockTileY = y;
        if (k > POCKET) break;
      }
    }
    docks.set(ref, { at: now, n, ground });
    return ground;
  }

  /** Cheap test that the dock was lately found on open ground and nothing has been built since. */
  function dockOpen(game, ref) {
    const seen = docks.get(ref), now = game.tick | 0;
    return !!seen && seen.ground > POCKET && seen.n === game.buildings.length && now >= seen.at && now - seen.at < 100 && D.Map.isWalkable(game.map, ref.dockTileX, ref.dockTileY);
  }

  /** Flag unit stuck + throttle a sidebar message (SP / local sim only). */
  function markStuck(game, u, reason, dt) {
    u._stuckSince = (u._stuckSince || 0) + (dt || 0);
    // Path stuck: wait longer — crawl recovery often unsticks within a few seconds
    const need = reason === 'path' ? 3.5 : 2.5;
    if (u._stuckSince < need) return;
    const was = u.stuck;
    const prevReason = u.stuckReason;
    u.stuck = true;
    u.stuckReason = reason || 'blocked';
    // MP server: only set flags (clients announce from snapshots)
    if (game.multiplayer && game._serverSim) return;
    const local = D.Game && D.Game.me ? D.Game.me(game) : 'player';
    if (u.owner !== local) return;
    // Throttle messages harder: ~8s between same-reason toasts
    if (was && prevReason === u.stuckReason && u._stuckMsgAt && game.tick - u._stuckMsgAt < 160) {
      return;
    }
    u._stuckMsgAt = game.tick;
    if (D.Game && D.Game.pushMessage) D.Game.pushMessage(game, stuckMessage(u));
  }

  function isIdleWorker(u) {
    if (!u || u.hp <= 0 || u.pilot) return false;
    if (u.type === 'harvester') {
      if (u.stuck) return true;
      const h = u.harvest;
      return !h || h.state === 'idle';
    }
    if (u.type === 'mcv') {
      const o = u.order;
      return !o || o.type === 'stop';
    }
    return false;
  }

  function isIdleArmy(u) {
    if (!u || u.hp <= 0 || u.pilot) return false;
    if (u.type === 'harvester' || u.type === 'mcv') return false;
    if (u.stuck) return true;
    const o = u.order;
    return !o || o.type === 'stop';
  }

  D.Orders = {
    stuckMessage,
    openGround,
    stepsOff,
    isIdleWorker,
    isIdleArmy,

    /** Client: toast when local units become / stay stuck (MP snapshots). */
    announceStuckFromNet(game, localOwner, prevById) {
      if (!game || !game.units || !D.Game.pushMessage) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      game._stuckNetMsgAt = game._stuckNetMsgAt || {};
      for (const u of game.units) {
        if (u.owner !== localOwner || !u.stuck) continue;
        const prev = prevById && prevById[u.id];
        const newly = !prev || !prev.stuck || prev.reason !== u.stuckReason;
        const last = game._stuckNetMsgAt[u.id] || 0;
        // New stuck → always; same stuck → remind every 10s
        if (!newly && now - last < 10000) continue;
        game._stuckNetMsgAt[u.id] = now;
        D.Game.pushMessage(game, stuckMessage(u));
      }
    },

    issue(game, unitIds, order) {
      const pathBatch = !!(D.Path && D.Path.beginBatch);
      if (pathBatch) D.Path.beginBatch();

      /** @type {object[]} units that need a shared point path (move / attack-move) */
      const pointMovers = [];

      for (const id of unitIds) {
        const u = game.units.find((x) => x.id === id);
        if (!u || u.owner !== (order._owner || u.owner)) continue;
        // only issue to living
        if (u.hp <= 0 || u.pilot) continue;

        if (order.type === 'deploy') {
          if (u.type !== 'mcv') continue;
          setOrder(u, { type: 'deploy' });
          continue;
        }

        if (order.type === 'detonate') {
          if (u.type !== 'saboteur') continue;
          setOrder(u, { type: 'detonate' });
          continue;
        }

        if (order.type === 'harvest') {
          if (u.type !== 'harvester') continue;
          setOrder(u, { type: 'harvest', tileX: order.tileX, tileY: order.tileY });
          u.harvest.state = 'moveToSpice';
          u.harvest.tileX = order.tileX;
          u.harvest.tileY = order.tileY;
          // Harvest targets differ per unit — always A*
          if (D.Path && game.map && order.tileX != null) {
            u.path = D.Path.find(game.map, u.x, u.y, order.tileX + 0.5, order.tileY + 0.5) || [];
          }
          continue;
        }

        if (order.type === 'stop') {
          clearOrder(u);
          if (u.harvest) u.harvest.state = 'idle';
          continue;
        }

        if (order.type === 'follow' && order.targetId != null && D.Entities) {
          // Never follow yourself
          if (u.id === order.targetId) continue;
          const t = D.Entities.getById(game, order.targetId);
          const owner = order._owner || u.owner;
          if (!canFollowTarget(game, owner, t)) continue;
          setOrder(u, { type: 'follow', targetId: order.targetId });
          const goal = followGoal(t, u);
          if (D.Path && game.map) {
            u.path = D.Path.find(game.map, u.x, u.y, goal.x, goal.y) || [];
          }
          u._followAimX = goal.x;
          u._followAimY = goal.y;
          continue;
        }

        // Point-moves: set provisional order; formation rewrites goals below
        if (
          D.Path &&
          game.map &&
          (order.type === 'move' ||
            order.type === 'attack-move' ||
            order.type === 'attack-ground') &&
          order.x != null &&
          order.y != null
        ) {
          setOrder(u, Object.assign({}, order));
          pointMovers.push(u);
        } else if (order.type === 'attack' && order.targetId != null && D.Entities) {
          setOrder(u, Object.assign({}, order));
          // Unique / moving targets — A*
          const t = D.Entities.getById(game, order.targetId);
          if (t && t.hp > 0) {
            const tc =
              t.tileW != null
                ? D.Entities.buildingCenter(t)
                : { x: t.x, y: t.y };
            u.path = D.Path.find(game.map, u.x, u.y, tc.x, tc.y) || [];
          }
        } else {
          setOrder(u, Object.assign({}, order));
        }
      }

      // Group point-move: unique formation slots + path (flow to click, fan out at end)
      if (pointMovers.length && D.Path && game.map) {
        // Stable order so re-issuing doesn't reshuffle slots randomly
        pointMovers.sort((a, b) => a.id - b.id);
        const slots = formationSlots(game.map, order.x, order.y, pointMovers.length);
        for (let i = 0; i < pointMovers.length; i++) {
          const u = pointMovers[i];
          const slot = slots[i] || { x: order.x, y: order.y };
          // Personal arrival goal (arrival check uses order.x/y)
          u.order = Object.assign({}, order, {
            x: slot.x,
            y: slot.y,
            groupX: order.x,
            groupY: order.y,
          });
          u.orders = [u.order];
          u._altGoalTried = false;
          u._groupGoalTried = false;
          u._noProgressSec = 0;
          u._lastRepathTick = -999;
        }

        // Path to shared click with cascade: big groups → smaller → singles if needed
        const chunkCfg =
          D.config.path && D.config.path.massPathChunk != null
            ? D.config.path.massPathChunk
            : 24;
        if (pointMovers.length > chunkCfg && !game.multiplayer) {
          if (
            D.Game &&
            D.Game.pushMessage &&
            (!game._massPathMsgTick || game.tick - game._massPathMsgTick > 120)
          ) {
            game._massPathMsgTick = game.tick;
            D.Game.pushMessage(
              game,
              'Large army (' +
                pointMovers.length +
                ') — pathing with auto-fallback to smaller groups.'
            );
          }
        }

        // Cascade assigns trunk paths toward the group click
        cascadePathUnits(game.map, pointMovers, order.x, order.y);

        // Pin ends to formation slots when trunk exists; recover empties
        let stillEmpty = 0;
        for (let i = 0; i < pointMovers.length; i++) {
          const u = pointMovers[i];
          const slot = slots[i] || { x: order.x, y: order.y };
          if (u.path && u.path.length) {
            u.path = finishPathAtSlot(u.path, slot);
          } else {
            stillEmpty++;
            // Prefer personal slot, then group, via recover
            recoverPath(game, u, u.order, null);
            if (!u.path.length) {
              // Direct A* to group click (skip bad formation slot)
              const p = D.Path.find(game.map, u.x, u.y, order.x, order.y);
              if (p && p.length) {
                u.path = p;
                u.order = Object.assign({}, u.order, {
                  x: order.x,
                  y: order.y,
                });
                u.orders = [u.order];
                stillEmpty--;
              }
            } else {
              stillEmpty--;
            }
          }
        }
        // If still a big freeze after cascade, one more singles pass on empties
        if (stillEmpty >= 4) {
          const empties = pointMovers.filter((u) => !u.path || !u.path.length);
          cascadePathUnits(game.map, empties, order.x, order.y);
        }
        untangleGroup(game, pointMovers, order);
        roundCorners(game, pointMovers);
      }

      if (order.type === 'attack' && order.targetId != null) spreadAttack(game, unitIds, order);

      if (pathBatch && game && game.stats) {
        const b = D.Path.endBatch();
        // For flow, batchMs includes field build + extracts; also surface backend
        const flowMs = D.Path.metrics ? D.Path.metrics.lastFlowBuildMs || 0 : 0;
        const wallish = Math.max(b.ms, flowMs);
        game.stats.pathLastIssueMs = wallish;
        game.stats.pathLastIssueCount =
          pointMovers.length || b.finds || 0;
        game.stats.pathLastIssueOk = b.ok || pointMovers.filter((u) => u.path && u.path.length).length;
        game.stats.pathLastBackend =
          (D.Path.metrics && D.Path.metrics.lastBackend) || b.backend || 'astar';
        game.stats.pathLastFlowBuildMs = flowMs;
        if (D.Telemetry && D.Telemetry.orderIssue && pointMovers.length) {
          D.Telemetry.orderIssue(
            game,
            pointMovers.length,
            order.type,
            game.stats.pathLastBackend,
            game.stats.pathLastIssueOk,
            wallish
          );
        }
      } else if (pathBatch) {
        D.Path.endBatch();
      }
    },

    stop(game, unitIds) {
      D.Orders.issue(game, unitIds, { type: 'stop' });
    },

    setRally(game, buildingId, x, y) {
      const b = game.buildings.find((x) => x.id === buildingId);
      if (!b) return;
      b.rallyX = x;
      b.rallyY = y;
    },

    /**
     * Find a valid 2×2 rock pad for MCV → Construction Yard.
     * MCV deploy is never proximity-locked (expansion / rebuild after elim).
     * Searches pads that cover the MCV tile first, then nearby rock.
     * @returns {{ tx:number, ty:number }|null}
     */
    findMcvDeployPad(game, u) {
      if (!u || u.type !== 'mcv' || !game.map) return null;
      const def = D.config.buildings.constructionYard;
      const w = def.tileW;
      const h = def.tileH;
      const mx = Math.floor(u.x);
      const my = Math.floor(u.y);
      const tryPad = (tx, ty) => {
        if (
          D.Map.canPlace(game, 'constructionYard', tx, ty, u.owner, {
            skipProximity: true,
          })
        ) {
          return { tx, ty };
        }
        return null;
      };
      // Prefer pads that include the MCV's tile (classic "deploy under feet")
      for (let oy = 0; oy < h; oy++) {
        for (let ox = 0; ox < w; ox++) {
          const hit = tryPad(mx - ox, my - oy);
          if (hit) return hit;
        }
      }
      // Center-style then spiral out a few tiles for almost-on-rock cases
      const centerTx = mx - Math.floor(w / 2);
      const centerTy = my - Math.floor(h / 2);
      let hit = tryPad(centerTx, centerTy);
      if (hit) return hit;
      for (let r = 1; r <= 3; r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            hit = tryPad(centerTx + dx, centerTy + dy);
            if (hit) return hit;
          }
        }
      }
      return null;
    },

    canDeploy(game, unitId) {
      const u = game.units.find((x) => x.id === unitId);
      if (!u || u.type !== 'mcv') return false;
      return !!D.Orders.findMcvDeployPad(game, u);
    },

    tryDeploy(game, u) {
      if (!u || u.type !== 'mcv') return false;
      const pad = D.Orders.findMcvDeployPad(game, u);
      if (!pad) return false;
      D.Entities.createBuilding(game, 'constructionYard', u.owner, pad.tx, pad.ty, {
        complete: true,
      });
      D.Entities.removeUnit(game, u);
      D.Economy.tickPower(game);
      // Message for local/SP; multiplayer server sends cmd_result instead
      if (D.Game && D.Game.pushMessage && !game.multiplayer) {
        D.Game.pushMessage(game, 'Construction Yard deployed.');
      }
      return true;
    },

    /**
     * Saboteur self-destruct: splash damage then remove unit.
     * @returns {boolean}
     */
    tryDetonate(game, u) {
      if (!u || u.type !== 'saboteur' || u.hp <= 0) return false;
      const def = D.config.units.saboteur;
      const det = def && def.detonate;
      if (!det) return false;
      const r = det.radius || 2;
      const baseDmg = det.damage || 50;
      const cx = u.x;
      const cy = u.y;
      const owner = u.owner;
      // Splash hits enemies (and neutrals) in radius; not friendly
      for (const t of [...game.units]) {
        if (t.hp <= 0 || t.id === u.id) continue;
        if (t.owner === owner) continue;
        const d = Math.hypot(t.x - cx, t.y - cy);
        if (d > r) continue;
        const falloff = 1 - (d / r) * 0.5;
        const kind = t.tileW != null ? 'building' : D.config.units[t.type]?.kind || 'vehicle';
        const mult =
          kind === 'infantry' ? det.vsI || 1 : kind === 'vehicle' ? det.vsV || 1 : det.vsB || 1;
        const armor = t.tileW != null ? 0 : D.config.units[t.type]?.armor || 0;
        const dmg = Math.max(1, Math.floor(baseDmg * mult * falloff) - armor);
        t.hp -= dmg;
        if (D.Combat && D.Combat.noteHurt) D.Combat.noteHurt(t);
        if (t.hp <= 0) {
          t.hp = 0;
          if (D.Combat && D.Combat.kill) D.Combat.kill(game, t, owner);
          else if (D.Entities.removeUnit) D.Entities.removeUnit(game, t);
        }
      }
      for (const b of [...game.buildings]) {
        if (b.hp <= 0 || b.owner === owner || b.type === 'concrete') continue;
        const bc = D.Entities.buildingCenter(b);
        const d = Math.hypot(bc.x - cx, bc.y - cy);
        if (d > r + 0.5) continue;
        const falloff = 1 - (d / (r + 0.5)) * 0.45;
        const dmg = Math.max(1, Math.floor(baseDmg * (det.vsB || 1.2) * falloff));
        b.hp -= dmg;
        if (b.hp <= 0) {
          b.hp = 0;
          if (D.Combat && D.Combat.kill) D.Combat.kill(game, b, owner);
          else if (D.Entities.removeBuilding) D.Entities.removeBuilding(game, b);
        }
      }
      game.fx = game.fx || [];
      game.fx.push({ type: 'explode', x: cx, y: cy, life: 0.45, r: r * 0.55 });
      game.fx.push({ type: 'explode', x: cx, y: cy, life: 0.25, r: r * 0.3 });
      if (D.Entities.removeUnit) D.Entities.removeUnit(game, u);
      if (D.Game && D.Game.pushMessage && !game.multiplayer) {
        D.Game.pushMessage(game, 'Saboteur detonated!');
      }
      return true;
    },

    /** Movement + order execution per tick */
    tick(game, dt) {
      let repaths = 0;
      // Scale budget with army size so FFA late-game doesn't stall pathing
      const nUnits = game.units ? game.units.length : 0;
      let maxRepaths;
      if (game.multiplayer || game._serverSim) {
        // Server MP: hard cap — Fly shared-1-CPU logs 60–160ms per path issue
        const mpBase = D.config.path.maxRepathsPerTickMp || 20;
        maxRepaths = Math.max(8, Math.min(mpBase, Math.ceil(nUnits * 0.25) || 8));
      } else {
        // SP / mass armies: scale hard with unit count so large groups unstick
        const base = D.config.path.maxRepathsPerTick || 64;
        maxRepaths = Math.max(base, Math.min(320, Math.ceil(nUnits * 0.5) || base));
      }
      if (D.Path && D.Path.beginBatch) D.Path.beginBatch();

      // 1) Idle acquire, then radio the blob, *then* walk — otherwise the
      //    front rank steps out of 2-tile hop range before friends hear.
      for (const u of game.units) {
        if (u.pilot && D.Pilot) D.Pilot.regroupEscorts(game, u);
      }
      const scanning = !!(D.Combat && D.Combat.beginScan);
      if (scanning) D.Combat.beginScan(game);
      try {
        for (const u of game.units) {
          if (u.hp <= 0 || u.pilot) continue;
          if (!u.order) autoAcquire(game, u);
        }
        radioSpread(game);
      } finally {
        if (scanning) D.Combat.endScan();
      }

      if (D.Crash && D.Pilot) for (const u of game.units) if (u.pilot && u.hp > 0) D.Crash.begin(game, u);
      afoot = false;
      if (D.Pilot && D.Pilot.beginFoot) for (const u of game.units) if (u.pilot && u.hp > 0) { D.Pilot.beginFoot(game, u); afoot = true; }
      posts = !!(D.Combat && D.Entities && game.map) && ownOrders(game);
      if (posts) {
        steppers = walkers.get(game);
        if (!steppers) walkers.set(game, (steppers = new Set()));
        for (const u of steppers) if (u.hp <= 0) steppers.delete(u);
      }

      for (const u of game.units) {
        if (u.hp <= 0) continue;
        if (u.pilot && D.Pilot) {
          D.Pilot.tick(game, u, dt);
          continue;
        }
        if (D.Combat && D.Combat.isImmobile(u)) {
          // Broken tracks: hold still and fire on whatever comes into range.
          const t = u.order && u.order.type === 'attack' ? D.Combat.resolveTarget(game, u) : null;
          const def = D.config.units[u.type];
          const c = t && t.tileW != null ? D.Entities.buildingCenter(t) : t;
          if (!c || !D.Combat.inWeaponRange(def.weapon, Math.hypot(c.x - u.x, c.y - u.y))) {
            u.order = null;
            u.orders = [];
            autoAcquire(game, u);
          }
          u.path = [];
          u.stuck = false;
          u.stuckReason = null;
          continue;
        }

        // Saboteur passive: regenerate HP once it has gone unhurt for a while
        if (u.regenWait > 0) {
          u.regenWait -= dt;
          if (u.regenWait < 1e-6) delete u.regenWait;
        } else if (u.type === 'saboteur' && u.hp < u.hpMax) {
          const regen =
            (D.config.units.saboteur && D.config.units.saboteur.hpRegenPerSec) || 0;
          if (regen > 0) u.hp = Math.min(u.hpMax, u.hp + regen * dt);
        }

        if (posts && ((steppers.size && steppers.has(u)) || onBlocked(game.map, u)) && stepOff(game, u, dt)) continue;

        // Harvester FSM takes over when harvest order active or internal state active
        if (u.type === 'harvester' && u.harvest && u.order && u.order.type === 'harvest') {
          D.Orders.tickHarvester(game, u, dt, () => {
            if (repaths < maxRepaths) {
              repaths++;
              return true;
            }
            return false;
          });
          continue;
        }
        if (
          u.type === 'harvester' &&
          u.harvest &&
          u.harvest.state !== 'idle' &&
          (!u.order || u.order.type === 'harvest')
        ) {
          D.Orders.tickHarvester(game, u, dt, () => {
            if (repaths < maxRepaths) {
              repaths++;
              return true;
            }
            return false;
          });
          continue;
        }

        const order = u.order;
        if (!order) continue;

        if (order.type === 'deploy') {
          if (u.type !== 'mcv') {
            clearOrder(u);
            continue;
          }
          if (D.Orders.tryDeploy(game, u)) {
            clearStuck(u);
          } else {
            // Stay on deploy order but surface why (was silent — looked "stuck")
            markStuck(game, u, 'deploy', dt);
          }
          continue;
        }

        if (order.type === 'detonate') {
          if (u.type !== 'saboteur') {
            clearOrder(u);
            continue;
          }
          D.Orders.tryDetonate(game, u);
          continue;
        }

        if (
          order.type === 'move' ||
          order.type === 'attack-move' ||
          order.type === 'attack-ground'
        ) {
          if (afoot && order.type === 'attack-move' && D.Pilot.engage) {
            const t = D.Pilot.engage(game, u);
            if (t) { chooseTarget(game, u, t); continue; }
          }
          const prevX = u.x;
          const prevY = u.y;
          const arrive =
            (D.config.path && D.config.path.arrivalDist) != null
              ? D.config.path.arrivalDist + 0.35
              : 0.5;
          const groupD =
            order.groupX != null
              ? Math.hypot(u.x - order.groupX, u.y - order.groupY)
              : Infinity;
          const d = Math.hypot(u.x - order.x, u.y - order.y);

          // Attack-ground: hold once weapon can fire at the aim point
          if (order.type === 'attack-ground') {
            const udef = D.config.units[u.type];
            const wpn = udef && udef.weapon;
            if (
              wpn &&
              D.Combat &&
              D.Combat.inWeaponRange &&
              D.Combat.inWeaponRange(wpn, d)
            ) {
              u.path = [];
              clearStuck(u);
              continue;
            }
          }

          // Arrive at *personal* formation slot only.
          // (Old "near group click" finish made whole armies stack on one tile.)
          // Only fall back to group click after recovery already abandoned the slot.
          const slotAbandoned = !!(u._groupGoalTried || u._altGoalTried);
          if (
            order.type !== 'attack-ground' &&
            (d < arrive || (slotAbandoned && groupD < arrive + 0.4) || (game.wrecks && game.wrecks.arrived(u, order.x, order.y)) || (D.Crash && D.Crash.arrived(u)))
          ) {
            u.path = [];
            clearStuck(u);
            if (order.type === 'move') clearOrder(u);
            // Arrived next to the enemy: pick something in LOS instead of standing.
            if (!u.order || u.order.type === 'attack-move') autoAcquire(game, u);
            continue;
          }

          if (posts && leaving.has(u) && walkOut(game, u, dt)) continue;

          // Empty path: recover immediately (don't wait — feels frozen in MP)
          const noProg = u._noProgressSec || 0;
          if (!u.path || !u.path.length) {
            recoverPath(game, u, order, () => repaths++ < maxRepaths);
            // Still empty → crawl one step so the army never hard-freezes
            if ((!u.path || !u.path.length) && d > arrive) {
              stepToward(game, u, order.x, order.y, dt);
            }
          } else {
            D.Orders.ensurePath(game, u, order.x, order.y, () => repaths++ < maxRepaths);
          }
          D.Orders.followPath(game, u, dt);

          const moved = Math.hypot(u.x - prevX, u.y - prevY);
          if (moved > 0.002) {
            u._noProgressSec = 0;
            clearStuck(u);
          } else {
            u._noProgressSec = (u._noProgressSec || 0) + dt;
            // No movement this tick with a path: try crawl (path may be wedged)
            if ((!u.path || !u.path.length || noProg > 0.4) && d > arrive) {
              if (stepToward(game, u, order.x, order.y, dt)) {
                u._noProgressSec = 0;
                clearStuck(u);
              }
            }
          }

          if (!u.path.length) {
            const giveUp =
              (D.config.path && D.config.path.stuckGiveUpSec) != null
                ? D.config.path.stuckGiveUpSec
                : 8;
            // Staged recovery: alt personal → group → keep crawling (don't hard-clear early)
            if ((u._noProgressSec || 0) > 1.0 && !(u._altGoalTried)) {
              const alt = alternateGoal(game.map, order.x, order.y, { x: u.x, y: u.y }, 10);
              if (alt) {
                u.order = Object.assign({}, order, { x: alt.x, y: alt.y });
                u.orders = [u.order];
                u._altGoalTried = true;
                u._lastRepathTick = -999;
                u.path = [];
                recoverPath(game, u, u.order, () => repaths++ < maxRepaths);
              } else {
                u._altGoalTried = true;
              }
            } else if (
              (u._noProgressSec || 0) > 2.5 &&
              !(u._groupGoalTried) &&
              order.groupX != null
            ) {
              // Fall back to shared click — better to cluster than freeze red
              u.order = Object.assign({}, order, {
                x: order.groupX,
                y: order.groupY,
              });
              u.orders = [u.order];
              u._groupGoalTried = true;
              u._lastRepathTick = -999;
              u.path = [];
              recoverPath(game, u, u.order, () => repaths++ < maxRepaths);
            } else if ((u._noProgressSec || 0) > giveUp) {
              // Give up formal path but keep attack-move / attack-ground; clear red stuck
              clearStuck(u);
              if (order.type === 'move') clearOrder(u);
              else {
                u.path = [];
              }
              u._noProgressSec = 0;
              u._altGoalTried = false;
              u._groupGoalTried = false;
            } else if (d > arrive && (u._noProgressSec || 0) > 3.5) {
              // Only flash stuck after crawl+recover had time (was too eager)
              markStuck(game, u, 'path', dt);
            }
          }
          continue;
        }

        if (order.type === 'follow') {
          const leader = order.escort && D.Pilot ? D.Pilot.escortLeader(game, u) : null;
          if (leader) {
            D.Pilot.tickEscort(game, u, leader, dt, () => repaths++ < maxRepaths);
            continue;
          }
          const target = D.Entities.getById(game, order.targetId);
          if (!target || target.hp <= 0 || target.tileW != null) {
            clearStuck(u);
            clearOrder(u);
            continue;
          }
          // Enemy must stay visible — no fog-chasing
          if (!canFollowTarget(game, u.owner, target)) {
            clearStuck(u);
            clearOrder(u);
            continue;
          }
          const standoff = followStandoff();
          const dist = Math.hypot(u.x - target.x, u.y - target.y);
          // Close enough to ring: hold, face target
          if (dist <= standoff + 0.35) {
            u.path = [];
            clearStuck(u);
            const dx = target.x - u.x;
            const dy = target.y - u.y;
            if (dx * dx + dy * dy > 1e-6) {
              u.facing = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
            }
            continue;
          }
          const goal = followGoal(target, u);
          const aimMoved =
            u._followAimX == null ||
            Math.hypot(goal.x - (u._followAimX || 0), goal.y - (u._followAimY || 0)) >
              followRepathDist();
          if (aimMoved || !u.path || !u.path.length) {
            u._followAimX = goal.x;
            u._followAimY = goal.y;
            // Force repath when leader moved
            if (aimMoved) u.path = [];
            D.Orders.ensurePath(game, u, goal.x, goal.y, () => repaths++ < maxRepaths);
          }
          D.Orders.followPath(game, u, dt);
          clearStuck(u);
          continue;
        }

        if (order.type === 'attack') {
          const target = D.Entities.getById(game, order.targetId);
          if (!target || target.hp <= 0) {
            if (afoot && D.Pilot.rearm && D.Pilot.rearm(game, u)) { clearStuck(u); continue; }
            clearStuck(u);
            clearOrder(u);
            continue;
          }
          const tc =
            target.tileW != null
              ? D.Entities.buildingCenter(target)
              : { x: target.x, y: target.y };
          const def = D.config.units[u.type];
          const range = def && def.weapon ? def.weapon.range : 1;
          const dist = Math.hypot(u.x - tc.x, u.y - tc.y);
          if (posts && (chosen.has(order) || (order.post && order.post.auto)) && tendFight(game, u, order, target, tc, range, dist)) continue;
          if (afoot && D.Pilot.fight && D.Pilot.fight(game, u, target, tc, range, dist, dt)) continue;
          if (order.post) {
            if (posts && holdPost(game, u, order, tc, range, dist, dt, () => repaths++ < maxRepaths)) continue;
            // Driving began: hand the chase back to the ordinary rules.
            if (!posts) { delete order.post; u.path = []; }
          }
          if (dist > range) {
            const prevX = u.x;
            const prevY = u.y;
            if (afoot && D.Pilot.chase(game, u, tc.x, tc.y)) {
              // Straight at the target.
            } else if ((!u.path || !u.path.length) && (u._noProgressSec || 0) > 0.35) {
              unstickStart(game, u);
              // Aim near target edge, not dead center (often inside building footprint)
              const alt = alternateGoal(game.map, tc.x, tc.y, { x: u.x, y: u.y }, 6);
              const gx = alt ? alt.x : tc.x;
              const gy = alt ? alt.y : tc.y;
              D.Orders.ensurePath(game, u, gx, gy, () => repaths++ < maxRepaths);
            } else {
              D.Orders.ensurePath(game, u, tc.x, tc.y, () => repaths++ < maxRepaths);
            }
            D.Orders.followPath(game, u, dt);
            const moved = Math.hypot(u.x - prevX, u.y - prevY);
            if (moved > 0.002) {
              u._noProgressSec = 0;
              clearStuck(u);
            } else {
              u._noProgressSec = (u._noProgressSec || 0) + dt;
            }
            if (
              (!u.path || !u.path.length) &&
              moved < 0.001 &&
              (u._noProgressSec || 0) > 2.0
            ) {
              markStuck(game, u, 'path', dt);
            }
          } else {
            u.path = [];
            clearStuck(u);
          }
          continue;
        }
      }
      // Front rank has a target: hop it through the blob (2 tiles, iterative).
      if (scanning) D.Combat.beginScan(game);
      try {
        radioSpread(game);
      } finally {
        if (scanning) D.Combat.endScan();
      }

      // Many path-stuck units → warn player + re-path a chunk (belt and suspenders)
      helpStuckArmy(game, { count: repaths }, maxRepaths);

      game._repathsThisTick = repaths;
      if (D.Path && D.Path.endBatch && game.stats) {
        const b = D.Path.endBatch();
        game.stats.pathTickMs = b.ms;
        game.stats.pathTickCount = b.finds;
      } else if (D.Path && D.Path.endBatch) {
        D.Path.endBatch();
      }

      // Keep same-owner units from occupying identical cells (visual + combat clarity)
      applySeparation(game, dt);
      if (afoot) { D.Pilot.endFoot(); afoot = false; }
      if (D.Pilot) {
        for (const u of game.units) if (u.pilot && u.hp > 0) D.Pilot.collide(game, u);
      }
    },

    ensurePath(game, u, tx, ty, allowRepath) {
      const slop =
        (D.config.path && D.config.path.pathGoalSlop) != null
          ? D.config.path.pathGoalSlop
          : 2.25;
      if (u.path && u.path.length) {
        const last = u.path[u.path.length - 1];
        if (Math.hypot(last.x - tx, last.y - ty) < slop) return;
      }
      // Cooldown stops rapid repath ↔ separation vibration around buildings.
      // Empty path / stuck units skip cooldown so they keep trying to unstick.
      const cool =
        (D.config.path && D.config.path.repathCooldownTicks) != null
          ? D.config.path.repathCooldownTicks
          : 16;
      const empty = !u.path || !u.path.length;
      const recovering = empty || u.stuck || (u._noProgressSec || 0) > 0.5;
      if (
        !recovering &&
        u._lastRepathTick != null &&
        game.tick - u._lastRepathTick < cool
      ) {
        return;
      }
      // Still rate-limit empty-path retries a bit (every ~0.4s) to save budget
      if (
        recovering &&
        empty &&
        u._lastRepathTick != null &&
        game.tick - u._lastRepathTick < 8
      ) {
        return;
      }
      if (allowRepath && !allowRepath()) return;
      unstickStart(game, u);
      const path = D.Path.find(game.map, u.x, u.y, tx, ty);
      // Critical: never wipe an existing path (incl. crawl micro-paths) when
      // A* fails — that caused permanent stuck (empty→crawl→ensurePath clears).
      if (path && path.length) {
        u.path = path;
        u._lastRepathTick = game.tick;
      } else if (empty) {
        u.path = [];
        u._lastRepathTick = game.tick;
      }
      // else keep previous path and do not bump cooldown hard-fail
    },

    /** How fast a unit travels over the ground it is on, in tiles per second. */
    speedOf(game, u) {
      const def = D.config.units[u.type];
      if (!def) return 1;
      if (def.kind !== 'vehicle') return def.speed;
      const T = D.config.terrain;
      const t = D.Map.tileAt(game.map, Math.floor(u.x), Math.floor(u.y));
      // Concrete is only ever laid on rock.
      return t === T.ROCK || t === T.CLIFF ? def.speed : def.speed * (D.config.sandSpeed || 1);
    },

    followPath(game, u, dt) {
      if (!u.path.length) return;
      if (afoot && D.Pilot.walk(game, u, dt)) return;
      if (game.wrecks) game.wrecks.route(u);
      if (posts && game.map && game.map.blocked) mendRoute(game, u);
      let remaining = D.Orders.speedOf(game, u) * dt;
      while (remaining > 0 && u.path.length) {
        const wp = u.path[0];
        const dx = wp.x - u.x;
        const dy = wp.y - u.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 0.05) {
          u.path.shift();
          continue;
        }
        // Do NOT hard-stop for friendly units. In a dense 50–100 unit move,
        // almost every unit has a teammate within 0.4 tiles → entire army freezes
        // (looked like "only 1 unit obeyed M/A"). Classic RTS lets friendlies overlap
        // on the march; formation slots + idle separation handle the end point.
        if (dist <= remaining) {
          u.x = wp.x;
          u.y = wp.y;
          remaining -= dist;
          u.path.shift();
        } else {
          u.x += (dx / dist) * remaining;
          u.y += (dy / dist) * remaining;
          remaining = 0;
        }
        if (dist > 0.001) {
          u.facing = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
        }
      }
    },

    tickHarvester(game, u, dt, allowRepath) {
      const h = u.harvest;
      const eco = D.config.economy;
      const mend = () => !!game.map && ownOrders(game);
      let lost = false; // no way found to where the harvester is going

      function pathTo(x, y) {
        if (leaving.has(u) && mend() && walkOut(game, u, dt)) return;
        // Recover from dead paths (stuck harvesters)
        const dist = Math.hypot(u.x - x, u.y - y);
        const prevX = u.x;
        const prevY = u.y;
        if ((!u.path || !u.path.length) && dist > 0.5) {
          h.stuckT = (h.stuckT || 0) + dt;
          // Force a repath every ~1.2s even if repath budget is exhausted
          if (h.stuckT >= 1.2) {
            h.stuckT = 0;
            const path = D.Path.find(game.map, u.x, u.y, x, y);
            u.path = path || [];
            if (!u.path.length && mend()) {
              lost = true;
              if (u.order && leavePocket(game, u, u.order, { x, y })) return;
            }
            if (!u.path.length) {
              // Nudge goal slightly and try again next cycle
              h.nudge = ((h.nudge || 0) + 1) % 4;
              const off = [
                [0.7, 0],
                [-0.7, 0],
                [0, 0.7],
                [0, -0.7],
              ][h.nudge];
              const path2 = D.Path.find(game.map, u.x, u.y, x + off[0], y + off[1]);
              u.path = path2 || [];
            }
          } else {
            D.Orders.ensurePath(game, u, x, y, allowRepath);
          }
        } else {
          h.stuckT = 0;
          D.Orders.ensurePath(game, u, x, y, allowRepath);
        }
        D.Orders.followPath(game, u, dt);
        const moved = Math.hypot(u.x - prevX, u.y - prevY);
        if (dist > 0.55 && moved < 0.001 && (!u.path || !u.path.length)) {
          markStuck(game, u, 'path', dt);
        } else if (moved > 0.001 || dist < 0.5) {
          clearStuck(u);
        }
      }

      if (h.state === 'idle') {
        // auto-seek spice if empty cargo and no order? only if harvest order
        if (u.order && u.order.type === 'harvest' && u.cargo >= u.cargoMax && mend()) {
          // Full with nowhere to unload: wait here instead of shuffling on the spot.
          if (!game.buildings.some((b) => b.owner === u.owner && b.type === 'refinery' && b.buildProgress >= 1 && b.hp > 0)) {
            u.path = [];
            return;
          }
          h.state = 'moveToRefinery';
          h.refineryId = null;
          h.stuckT = 0;
        } else if (u.order && u.order.type === 'harvest') {
          h.state = 'moveToSpice';
          h.stuckT = 0;
        } else if (u.cargo > 0.5) {
          // Full-ish cargo but idle — go unload
          h.state = 'moveToRefinery';
          h.refineryId = null;
          h.stuckT = 0;
        }
        return;
      }

      if (h.state === 'moveToSpice') {
        let tx = h.tileX;
        let ty = h.tileY;
        if (u.order && u.order.type === 'harvest' && u.order.tileX != null) {
          // Prefer ordered tile while it still has spice
          if (D.Map.spiceAt(game.map, u.order.tileX, u.order.tileY) > 0) {
            tx = u.order.tileX;
            ty = u.order.tileY;
            h.tileX = tx;
            h.tileY = ty;
          }
        }
        if (D.Map.spiceAt(game.map, tx, ty) <= 0) {
          const n = D.Map.findNearestSpice(game.map, u.x, u.y);
          if (!n) {
            if (u.cargo > 0.5) {
              h.state = 'moveToRefinery';
              h.refineryId = null;
            } else {
              h.state = 'idle';
              clearOrder(u);
            }
            return;
          }
          h.tileX = n.tx;
          h.tileY = n.ty;
          tx = n.tx;
          ty = n.ty;
          if (u.order && u.order.type === 'harvest') {
            u.order.tileX = tx;
            u.order.tileY = ty;
          }
        }
        const txc = tx + 0.5;
        const tyc = ty + 0.5;
        if (Math.hypot(u.x - txc, u.y - tyc) < 0.4) {
          h.state = 'harvest';
          h.stuckT = 0;
          u.path = [];
        } else {
          pathTo(txc, tyc);
        }
        return;
      }

      if (h.state === 'harvest') {
        clearStuck(u);
        const amt = D.Map.spiceAt(game.map, h.tileX, h.tileY);
        if (amt <= 0 || u.cargo >= u.cargoMax) {
          h.state = 'moveToRefinery';
          h.refineryId = null;
          h.stuckT = 0;
          return;
        }
        const take = Math.min(eco.harvestRate * dt, amt, u.cargoMax - u.cargo);
        u.cargo += take;
        D.Map.setSpice(game.map, h.tileX, h.tileY, amt - take);
        if (u.cargo >= u.cargoMax) {
          h.state = 'moveToRefinery';
          h.refineryId = null;
          h.stuckT = 0;
        }
        return;
      }

      if (h.state === 'moveToRefinery' || h.state === 'seekRefinery') {
        let ref = h.refineryId
          ? game.buildings.find((b) => b.id === h.refineryId)
          : null;
        if (!ref || ref.hp <= 0 || ref.buildProgress < 1 || ref.type !== 'refinery') {
          ref = D.Orders.findBestRefinery(game, u);
          h.refineryId = ref ? ref.id : null;
          h.wait = 0;
        } else if (!dockOpen(game, ref) && mend() && tendDock(game, ref) <= POCKET) {
          // Walled in on every side: take the load to another refinery.
          const alt = D.Orders.findBestRefinery(game, u, ref.id);
          if (alt && tendDock(game, alt) > tendDock(game, ref)) {
            ref = alt;
            h.refineryId = alt.id;
            h.wait = 0;
            u.path = [];
          }
        }
        if (!ref) {
          // No refinery — hold cargo and idle (player may build one)
          h.state = 'idle';
          h.stuckT = 0;
          return;
        }
        let unloader = dockUnloader(game, ref.id, u);
        let busy = !!unloader;

        // After a long queue wait, try another refinery if one exists
        if (busy) {
          h.wait = (h.wait || 0) + dt;
          if (h.wait > 4.5) {
            const alt = D.Orders.findBestRefinery(game, u, ref.id);
            if (alt && alt.id !== ref.id) {
              h.refineryId = alt.id;
              h.wait = 0;
              clearStuck(u);
              ref = alt;
              unloader = dockUnloader(game, ref.id, u);
              busy = !!unloader;
            } else {
              h.wait = 2; // retry again after a bit
            }
          }
        } else {
          h.wait = 0;
        }

        const dock = dockCenter(ref);
        const distDock = Math.hypot(u.x - dock.x, u.y - dock.y);

        if (!busy && distDock < 0.5) {
          // Claim pad (only one unloader — others still busy-check next tick)
          h.state = 'unload';
          h.wait = 0;
          h.stuckT = 0;
          clearStuck(u);
          u.path = [];
          return;
        }

        if (busy) {
          // Hold off the pad so we don't stack on the unloader / freeze path
          const qIdx = dockQueueIndex(game, u, ref.id);
          const hold = dockHoldPoint(ref, qIdx);
          const distHold = Math.hypot(u.x - hold.x, u.y - hold.y);
          if (distDock < 0.85 || distHold > 0.4) {
            pathTo(hold.x, hold.y);
          } else {
            u.path = [];
            // Normal queue — no stuck flash. Only alert if pad blocked a long time.
            if ((h.wait || 0) > 12) markStuck(game, u, 'dock', dt);
            else clearStuck(u);
          }
          return;
        }

        // Pad free — drive in
        clearStuck(u);
        pathTo(dock.x, dock.y);
        if (lost && !leaving.has(u)) {
          const alt = D.Orders.findBestRefinery(game, u, ref.id);
          const to = alt && dockCenter(alt);
          const way = to && D.Path.find(game.map, u.x, u.y, to.x, to.y);
          if (way && way.length) {
            h.refineryId = alt.id;
            u.path = way;
            clearStuck(u);
          }
        }
        return;
      }

      if (h.state === 'unload') {
        const ref = game.buildings.find((b) => b.id === h.refineryId);
        if (!ref || ref.hp <= 0) {
          h.state = 'seekRefinery';
          h.stuckT = 0;
          clearStuck(u);
          return;
        }
        // If somehow two entered unload, yield to lower id
        const other = dockUnloader(game, ref.id, u);
        if (other && other.id < u.id) {
          h.state = 'moveToRefinery';
          h.wait = 0;
          return;
        }
        const owner = u.owner;
        const cap = game.spiceCap[owner];
        const credits = game.credits[owner];
        if (credits >= cap) {
          markStuck(game, u, 'silos', dt);
          return;
        }
        clearStuck(u);
        const room = cap - credits;
        const give = Math.min(eco.unloadRate * dt, u.cargo, room / eco.spiceToCredit);
        u.cargo -= give;
        game.credits[owner] = Math.min(cap, credits + give * eco.spiceToCredit);
        if (u.cargo <= 0.01) {
          u.cargo = 0;
          h.refineryId = null;
          // resume spice
          const n = D.Map.findNearestSpice(game.map, u.x, u.y);
          if (n) {
            h.tileX = n.tx;
            h.tileY = n.ty;
            h.state = 'moveToSpice';
            h.stuckT = 0;
            if (!u.order || u.order.type !== 'harvest') {
              u.order = { type: 'harvest', tileX: n.tx, tileY: n.ty };
              u.orders = [u.order];
            } else {
              u.order.tileX = n.tx;
              u.order.tileY = n.ty;
            }
          } else {
            h.state = 'idle';
            clearOrder(u);
          }
        }
      }
    },

    /**
     * Pick a refinery: prefer free pad, lighter inbound load, closer dock.
     * @param {number|null} excludeId skip this building (re-pick while queued)
     */
    findBestRefinery(game, u, excludeId) {
      let best = null;
      let bestScore = Infinity;
      const mend = !!game.map && ownOrders(game);
      for (const b of game.buildings) {
        if (b.owner !== u.owner || b.type !== 'refinery' || b.buildProgress < 1 || b.hp <= 0)
          continue;
        if (excludeId != null && b.id === excludeId) continue;
        const ground = mend ? tendDock(game, b) : POCKET + 1;
        const c = dockCenter(b);
        const d = Math.hypot(u.x - c.x, u.y - c.y);
        const load = refineryLoad(game, b.id);
        const unloading = dockUnloader(game, b.id) ? 1 : 0;
        // Distance + congestion; mild bias toward primary
        let score = d + load * 5 + unloading * 3;
        // A refinery walled in on every side comes last.
        if (ground <= POCKET) score += (POCKET + 1 - ground) * 1000;
        if (b.primary) score -= 1.5;
        if (score < bestScore) {
          bestScore = score;
          best = b;
        }
      }
      return best;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
