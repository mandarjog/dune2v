/* global Dune2 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  function heuristic(ax, ay, bx, by) {
    // Octile
    const dx = Math.abs(ax - bx);
    const dy = Math.abs(ay - by);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  }

  function canStep(map, x, y, nx, ny) {
    if (!D.Map.isWalkable(map, nx, ny)) return false;
    const dx = nx - x;
    const dy = ny - y;
    if (dx !== 0 && dy !== 0) {
      // no corner cutting
      if (!D.Map.isWalkable(map, x + dx, y) || !D.Map.isWalkable(map, x, y + dy)) {
        return false;
      }
    }
    return true;
  }

  const NEIGHBORS = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];

  function nowMs() {
    if (typeof performance !== 'undefined' && performance.now) return performance.now();
    return Date.now();
  }

  const DX = Int8Array.from(NEIGHBORS, (nb) => nb[0]);
  const DY = Int8Array.from(NEIGHBORS, (nb) => nb[1]);
  const DIAG_EXTRA = Math.SQRT2 - 1;

  // Scratch buffers reused by every search; searches never nest.
  // A tile is part of the current A* search only while mark[i] >= gen
  // (gen: seen, gen + 1: closed), so the buffers are never cleared.
  let mark = new Uint32Array(0);
  let gScore = new Float64Array(0);
  let cameFrom = new Int32Array(0);
  let gen = 0;
  let openF = new Float64Array(1024);
  let openTile = new Int32Array(1024);

  function beginSearch(n) {
    if (mark.length < n) {
      mark = new Uint32Array(n);
      gScore = new Float64Array(n);
      cameFrom = new Int32Array(n);
      gen = 0;
    } else if (gen > 0xfffffff0) {
      mark.fill(0);
      gen = 0;
    }
    gen += 2;
    return gen;
  }

  function growOpen() {
    const f = new Float64Array(openF.length * 2);
    const t = new Int32Array(openF.length * 2);
    f.set(openF);
    t.set(openTile);
    openF = f;
    openTile = t;
  }

  /** Min-heap of (cost, tile) in openF/openTile, used by the flow field. */
  function heapPush(n, c, tile) {
    if (n === openF.length) growOpen();
    let i = n;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (openF[p] <= c) break;
      openF[i] = openF[p];
      openTile[i] = openTile[p];
      i = p;
    }
    openF[i] = c;
    openTile[i] = tile;
  }

  /** Drop the root of a heap of n entries. */
  function heapPop(n) {
    n--;
    const c = openF[n];
    const tile = openTile[n];
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let s = i;
      let sc = c;
      if (l < n && openF[l] < sc) {
        s = l;
        sc = openF[l];
      }
      if (r < n && openF[r] < sc) s = r;
      if (s === i) break;
      openF[i] = openF[s];
      openTile[i] = openTile[s];
      i = s;
    }
    openF[i] = c;
    openTile[i] = tile;
  }

  let lastExpanded = 0;

  /** A* between two distinct walkable tiles. Leaves its node count in lastExpanded. */
  function search(map, sx, sy, gx, gy) {
    const maxNodes = D.config.path.maxNodes;
    let expanded = 0;
    const w = map.width;
    const h = map.height;
    const tiles = map.tiles;
    const blocked = map.blocked;
    const cliff = D.config.terrain.CLIFF;
    const seen = beginSearch(w * h);
    const closed = seen + 1;
    const si = sy * w + sx;
    const gi = gy * w + gx;
    mark[si] = seen;
    gScore[si] = 0;
    openF[0] = heuristic(sx, sy, gx, gy);
    openTile[0] = si;
    let size = 1;

    while (size > 0 && expanded < maxNodes) {
      // Lowest f wins, the earliest slot on ties, and the last slot fills
      // the gap. Paths depend on this exact order, so keep it.
      let bi = 0;
      let bf = openF[0];
      for (let i = 1; i < size; i++) {
        if (openF[i] < bf) {
          bf = openF[i];
          bi = i;
        }
      }
      const ci = openTile[bi];
      size--;
      openF[bi] = openF[size];
      openTile[bi] = openTile[size];
      if (mark[ci] === closed) continue;
      mark[ci] = closed;
      expanded++;

      if (ci === gi) {
        // Reconstruct, leaving out the start tile. The open list is free now.
        let len = 0;
        for (let k = gi; k !== si; k = cameFrom[k]) openTile[len++] = k;
        const path = [];
        for (let j = len - 1; j >= 0; j--) {
          const k = openTile[j];
          const px = k % w;
          path.push({ x: px + 0.5, y: (k - px) / w + 0.5 });
        }
        lastExpanded = expanded;
        return path;
      }

      const cx = ci % w;
      const cy = (ci - cx) / w;
      const base = gScore[ci];
      // Same walkability test as D.Map.isWalkable and canStep.
      const east = cx + 1 < w && !blocked[ci + 1] && tiles[ci + 1] !== cliff;
      const west = cx > 0 && !blocked[ci - 1] && tiles[ci - 1] !== cliff;
      const south = cy + 1 < h && !blocked[ci + w] && tiles[ci + w] !== cliff;
      const north = cy > 0 && !blocked[ci - w] && tiles[ci - w] !== cliff;
      for (let d = 0; d < 8; d++) {
        const dx = DX[d];
        const dy = DY[d];
        if ((dx > 0 && !east) || (dx < 0 && !west)) continue;
        if ((dy > 0 && !south) || (dy < 0 && !north)) continue;
        const ni = ci + dy * w + dx;
        const mk = mark[ni];
        if (mk === closed) continue;
        const tentative = base + (d < 4 ? 1 : Math.SQRT2);
        if (mk === seen && !(tentative < gScore[ni])) continue;
        if (d >= 4 && (blocked[ni] || tiles[ni] === cliff)) continue;
        mark[ni] = seen;
        cameFrom[ni] = ci;
        gScore[ni] = tentative;
        const ax = Math.abs(cx + dx - gx);
        const ay = Math.abs(cy + dy - gy);
        if (size === openF.length) growOpen();
        openF[size] = tentative + (Math.max(ax, ay) + DIAG_EXTRA * Math.min(ax, ay));
        openTile[size] = ni;
        size++;
      }
    }
    lastExpanded = expanded;
    return null;
  }

  /**
   * Nearest walkable tile within maxR of (x,y). Used for goals and unstuck starts.
   * @returns {{gx:number,gy:number}|null}
   */
  function nearestWalkable(map, x, y, maxR) {
    let gx = Math.floor(x);
    let gy = Math.floor(y);
    if (D.Map.isWalkable(map, gx, gy)) return { gx, gy };
    const R = maxR != null ? maxR : 6;
    for (let r = 1; r <= R; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          if (D.Map.isWalkable(map, gx + dx, gy + dy)) {
            return { gx: gx + dx, gy: gy + dy };
          }
        }
      }
    }
    return null;
  }

  /**
   * Resolve goal to a walkable tile (same policy as A*).
   * @returns {{gx:number,gy:number}|null}
   */
  function resolveGoal(map, x1, y1) {
    return nearestWalkable(map, x1, y1, 6);
  }

  /**
   * A* + flow-field pathfinding.
   *
   * Metrics: every A* find is timed. Flow builds recorded separately.
   * Use beginBatch/endBatch around group orders or tick repaths.
   */
  D.Path = {
    metrics: {
      finds: 0,
      fails: 0,
      totalMs: 0,
      totalExpanded: 0,
      lastMs: 0,
      lastExpanded: 0,
      lastOk: false,
      maxMs: 0,
      batchActive: false,
      batchFinds: 0,
      batchMs: 0,
      batchOk: 0,
      batchFail: 0,
      batchExpanded: 0,
      // Flow field
      flowBuilds: 0,
      flowBuildMs: 0,
      flowExtracts: 0,
      flowExtractMs: 0,
      lastBackend: 'astar',
      lastFlowBuildMs: 0,
      lastFlowTiles: 0,
    },

    resetMetrics() {
      const m = D.Path.metrics;
      m.finds = 0;
      m.fails = 0;
      m.totalMs = 0;
      m.totalExpanded = 0;
      m.lastMs = 0;
      m.lastExpanded = 0;
      m.lastOk = false;
      m.maxMs = 0;
      m.batchActive = false;
      m.batchFinds = 0;
      m.batchMs = 0;
      m.batchOk = 0;
      m.batchFail = 0;
      m.batchExpanded = 0;
      m.flowBuilds = 0;
      m.flowBuildMs = 0;
      m.flowExtracts = 0;
      m.flowExtractMs = 0;
      m.lastBackend = 'astar';
      m.lastFlowBuildMs = 0;
      m.lastFlowTiles = 0;
    },

    beginBatch() {
      const m = D.Path.metrics;
      m.batchActive = true;
      m.batchFinds = 0;
      m.batchMs = 0;
      m.batchOk = 0;
      m.batchFail = 0;
      m.batchExpanded = 0;
    },

    endBatch() {
      const m = D.Path.metrics;
      m.batchActive = false;
      return {
        finds: m.batchFinds,
        ms: m.batchMs,
        ok: m.batchOk,
        fail: m.batchFail,
        expanded: m.batchExpanded,
        avgMs: m.batchFinds ? m.batchMs / m.batchFinds : 0,
        backend: m.lastBackend,
        flowBuildMs: m.lastFlowBuildMs,
      };
    },

    _record(ms, expanded, ok) {
      const m = D.Path.metrics;
      m.finds++;
      m.totalMs += ms;
      m.totalExpanded += expanded;
      m.lastMs = ms;
      m.lastExpanded = expanded;
      m.lastOk = ok;
      if (ms > m.maxMs) m.maxMs = ms;
      if (!ok) m.fails++;
      if (m.batchActive) {
        m.batchFinds++;
        m.batchMs += ms;
        m.batchExpanded += expanded;
        if (ok) m.batchOk++;
        else m.batchFail++;
      }
    },

    /**
     * Dijkstra integration field from goal + next-step toward goal.
     * @returns {{ w,h,gx,gy,cost:Float32Array,next:Int32Array,reached:number }|null}
     * next[i] = linear index of next tile toward goal, or -1 at goal / unreachable
     */
    buildFlowField(map, x1, y1, opts) {
      opts = opts || {};
      const t0 = nowMs();
      const goal = resolveGoal(map, x1, y1);
      if (!goal) {
        D.Path.metrics.lastFlowBuildMs = nowMs() - t0;
        D.Path.metrics.lastBackend = 'flow';
        return null;
      }
      const { gx, gy } = goal;
      const w = map.width;
      const h = map.height;
      const n = w * h;
      // Float64: Float32 + heap "stale" checks (c !== cost[i]) dropped most nodes
      const cost = new Float64Array(n).fill(Infinity);
      const next = new Int32Array(n).fill(-1);

      const gi = gy * w + gx;
      cost[gi] = 0;
      next[gi] = -1;

      // Early-exit: only need paths for unit tiles (not the whole 96×96 desert)
      let needLeft = 0;
      const needMark = opts.need && opts.need.length ? new Uint8Array(n) : null;
      if (needMark) {
        for (let k = 0; k < opts.need.length; k++) {
          const ti = opts.need[k] | 0;
          if (ti < 0 || ti >= n) continue;
          if (!needMark[ti]) {
            needMark[ti] = 1;
            needLeft++;
          }
        }
        if (needMark[gi]) {
          needMark[gi] = 0;
          needLeft = Math.max(0, needLeft - 1);
        }
      }
      const maxCost =
        opts.maxCost != null
          ? opts.maxCost
          : (D.config.path && D.config.path.flowMaxCost) != null
            ? D.config.path.flowMaxCost
            : 160;

      const tiles = map.tiles;
      const blocked = map.blocked;
      const cliff = D.config.terrain.CLIFF;
      heapPush(0, 0, gi);
      let size = 1;
      let reached = 1;

      while (size) {
        const cc = openF[0];
        const ci = openTile[0];
        heapPop(size--);
        // Stale heap entry (decrease-key via re-insert)
        if (cc > cost[ci]) continue;
        if (cc > maxCost) continue;

        if (needMark && needMark[ci]) {
          needMark[ci] = 0;
          needLeft--;
          // All unit starts reached → path to goal is fully defined for them
          if (needLeft <= 0) break;
        }

        const cx = ci % w;
        const cy = (ci / w) | 0;
        const base = cost[ci];

        for (let ni = 0; ni < 8; ni++) {
          const dx = DX[ni];
          const dy = DY[ni];
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nj = ny * w + nx;
          const tentative = base + (ni < 4 ? 1 : Math.SQRT2);
          // Same test as canStep, after the cheaper cost test.
          if (tentative < cost[nj] && tentative <= maxCost) {
            if (blocked[nj] || tiles[nj] === cliff) continue;
            if (ni >= 4) {
              const a = ci + dx;
              const b = ci + dy * w;
              if (blocked[a] || tiles[a] === cliff || blocked[b] || tiles[b] === cliff) continue;
            }
            // Expand *from goal outward*: neighbor is farther from goal.
            // Next step for neighbor toward goal is the current cell.
            if (cost[nj] === Infinity) reached++;
            cost[nj] = tentative;
            next[nj] = ci;
            heapPush(size++, tentative, nj);
          }
        }
      }

      const ms = nowMs() - t0;
      const m = D.Path.metrics;
      m.flowBuilds++;
      m.flowBuildMs += ms;
      m.lastFlowBuildMs = ms;
      m.lastFlowTiles = reached;
      m.lastBackend = 'flow';
      if (m.batchActive) m.batchMs += ms;

      return { w, h, gx, gy, cost, next, reached, buildMs: ms };
    },

    /**
     * Walk integration field into a waypoint list (tile centers).
     * @returns {Array<{x:number,y:number}>|null}
     */
    pathFromField(field, x0, y0) {
      if (!field) return null;
      const t0 = nowMs();
      const w = field.w;
      let x = Math.floor(x0);
      let y = Math.floor(y0);
      if (x < 0 || y < 0 || x >= w || y >= field.h) {
        D.Path.metrics.flowExtracts++;
        return null;
      }
      const startI = y * w + x;
      if (field.cost[startI] === Infinity) {
        D.Path.metrics.flowExtracts++;
        D.Path.metrics.flowExtractMs += nowMs() - t0;
        return null;
      }

      const maxSteps =
        (D.config.path && D.config.path.maxFlowPathSteps) || w * field.h;
      const path = [];
      let i = startI;
      let steps = 0;
      // If already on goal
      if (x === field.gx && y === field.gy) {
        path.push({ x: field.gx + 0.5, y: field.gy + 0.5 });
        D.Path.metrics.flowExtracts++;
        D.Path.metrics.flowExtractMs += nowMs() - t0;
        if (D.Path.metrics.batchActive) {
          D.Path.metrics.batchFinds++;
          D.Path.metrics.batchOk++;
        }
        return path;
      }

      while (steps < maxSteps) {
        const ni = field.next[i];
        if (ni < 0) break;
        const nx = ni % w;
        const ny = (ni / w) | 0;
        path.push({ x: nx + 0.5, y: ny + 0.5 });
        i = ni;
        x = nx;
        y = ny;
        steps++;
        if (x === field.gx && y === field.gy) break;
      }

      const ms = nowMs() - t0;
      const m = D.Path.metrics;
      m.flowExtracts++;
      m.flowExtractMs += ms;
      if (m.batchActive) {
        m.batchFinds++;
        m.batchMs += ms;
        if (path.length) m.batchOk++;
        else m.batchFail++;
      }

      return path.length ? path : null;
    },

    /**
     * Assign paths for many units to one goal using a single flow field.
     * @param {object} map
     * @param {Array<{x,y,path}>} units
     * @param {number} x1
     * @param {number} y1
     * @returns {{ ok:number, fail:number, field:object|null, buildMs:number }}
     */
    /** True if every unit start tile has a finite cost in the field. */
    fieldCoversUnits(field, units) {
      if (!field || !units || !units.length) return false;
      const w = field.w;
      const h = field.h;
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        const tx = Math.floor(u.x);
        const ty = Math.floor(u.y);
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
        if (field.cost[ty * w + tx] === Infinity) return false;
      }
      return true;
    },

    /**
     * Assign paths for many units to one goal using a single flow field.
     * @param {object} map
     * @param {Array<{x,y,path}>} units
     * @param {number} x1
     * @param {number} y1
     * @param {{ tightBounds?: boolean }} [opts]
     * @returns {{ ok:number, fail:number, field:object|null, buildMs:number }}
     */
    assignGroupFlow(map, units, x1, y1, opts) {
      opts = opts || {};
      const cfg = (D.config && D.config.path) || {};
      // Tight bounds only for server MP (set flowTightBounds) or explicit opt
      const tight = !!(
        opts.tightBounds ||
        cfg.flowTightBounds
      );
      // Reuse recent field when player spam-clicks near the same goal
      const now =
        typeof performance !== 'undefined' && performance.now
          ? performance.now()
          : Date.now();
      const goal = resolveGoal(map, x1, y1);
      let field = null;
      const cache = D.Path._flowCache;
      const cacheMs = cfg.flowCacheMs != null ? cfg.flowCacheMs : 3500;
      const snap = cfg.flowCacheSnap != null ? cfg.flowCacheSnap : 3;
      const cgx = goal ? Math.floor(goal.gx / snap) * snap : -1;
      const cgy = goal ? Math.floor(goal.gy / snap) * snap : -1;
      if (
        cache &&
        cache.map === map &&
        goal &&
        cache.cgx === cgx &&
        cache.cgy === cgy &&
        now - cache.t < cacheMs &&
        D.Path.fieldCoversUnits(cache.field, units)
      ) {
        field = cache.field;
        D.Path.metrics.lastFlowBuildMs = 0;
        D.Path.metrics.lastBackend = 'flow-cache';
      } else {
        // Only unit start tiles (not 3×3 padding — cliffs in pad blocked early-exit forever)
        const need = [];
        const w = map.width;
        const h = map.height;
        for (const u of units) {
          const tx = Math.floor(u.x);
          const ty = Math.floor(u.y);
          if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
          need.push(ty * w + tx);
        }
        let maxDist = 48;
        if (goal) {
          for (const u of units) {
            const d =
              Math.abs(u.x - (goal.gx + 0.5)) + Math.abs(u.y - (goal.gy + 0.5));
            if (d > maxDist) maxDist = d;
          }
        }
        let maxCost;
        if (tight) {
          const cfgCap = cfg.flowMaxCost != null ? cfg.flowMaxCost : 160;
          maxCost = Math.min(cfgCap, Math.max(40, Math.ceil(maxDist * 1.35) + 16));
        } else {
          // SP / large armies: roomy cost so cliff detours still connect
          const spCap = cfg.flowMaxCostSp != null ? cfg.flowMaxCostSp : 280;
          maxCost = Math.min(spCap, Math.max(80, Math.ceil(maxDist * 1.85) + 48));
        }
        field = D.Path.buildFlowField(map, x1, y1, {
          need: need.length ? need : null,
          maxCost,
        });
        if (field && goal) {
          D.Path._flowCache = {
            map,
            cgx,
            cgy,
            gx: goal.gx,
            gy: goal.gy,
            field,
            t: now,
          };
        }
      }
      let ok = 0;
      let fail = 0;
      if (!field) {
        for (const u of units) {
          u.path = [];
          fail++;
        }
        return { ok: 0, fail, field: null, buildMs: D.Path.metrics.lastFlowBuildMs };
      }
      for (const u of units) {
        const p = D.Path.pathFromField(field, u.x, u.y);
        if (p && p.length) {
          u.path = p;
          ok++;
        } else {
          // Fallback A* for units outside the reached component
          const ap = D.Path.find(map, u.x, u.y, x1, y1);
          if (ap && ap.length) {
            u.path = ap;
            ok++;
          } else {
            u.path = [];
            fail++;
          }
        }
      }
      if (D.Path.metrics.lastBackend !== 'flow-cache') {
        D.Path.metrics.lastBackend = 'flow';
      }
      return { ok, fail, field, buildMs: field.buildMs || 0 };
    },

    /**
     * Hybrid / configurable group point-move assignment.
     * @param {object} map
     * @param {Array} units unit objects with x,y,path
     * @param {number} x1
     * @param {number} y1
     * @returns {'flow'|'astar'}
     */
    assignGroupMove(map, units, x1, y1, opts) {
      const cfg = (D.config && D.config.path) || {};
      const backend = cfg.backend || 'hybrid';
      const minG = cfg.flowMinGroup != null ? cfg.flowMinGroup : 5;
      const n = units.length;
      const useFlow =
        backend === 'flow' || (backend === 'hybrid' && n >= minG);

      if (useFlow && n > 0) {
        D.Path.assignGroupFlow(map, units, x1, y1, opts);
        return 'flow';
      }
      // Per-unit A*
      D.Path.metrics.lastBackend = 'astar';
      D.Path.metrics.lastFlowBuildMs = 0;
      for (const u of units) {
        u.path = D.Path.find(map, u.x, u.y, x1, y1) || [];
      }
      return 'astar';
    },

    find(map, x0, y0, x1, y1) {
      const t0 = nowMs();

      // Units can drift onto blocked tiles (buildings/cliffs) after combat push;
      // snap start so we don't hard-fail pathing and flash "stuck".
      let sx = Math.floor(x0);
      let sy = Math.floor(y0);
      if (!D.Map.isWalkable(map, sx, sy)) {
        const start = nearestWalkable(map, x0, y0, 4);
        if (!start) {
          D.Path._record(nowMs() - t0, 0, false);
          return null;
        }
        sx = start.gx;
        sy = start.gy;
      }
      const goal = resolveGoal(map, x1, y1);

      if (!goal) {
        D.Path._record(nowMs() - t0, 0, false);
        return null;
      }
      const gx = goal.gx;
      const gy = goal.gy;

      if (sx === gx && sy === gy) {
        D.Path._record(nowMs() - t0, 0, true);
        return [{ x: gx + 0.5, y: gy + 0.5 }];
      }

      const path = search(map, sx, sy, gx, gy);
      D.Path._record(nowMs() - t0, lastExpanded, !!path);
      return path;
    },

    canStep,
    resolveGoal,
    nearestWalkable,
  };
})(typeof window !== 'undefined' ? window : globalThis);
