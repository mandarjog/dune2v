'use strict';
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Dune2: D } = require('./setup.js');

// The original Map/Set based searches that the typed-array ones must match exactly.
const NB = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];
const key = (x, y) => y * 4096 + x;
function octile(ax, ay, bx, by) {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}
function done(expanded, path) {
  D.Path._record(0, expanded, !!path);
  return path;
}

function refFind(map, x0, y0, x1, y1) {
  const s = D.Path.nearestWalkable(map, x0, y0, 4);
  if (!s) return done(0, null);
  const g = D.Path.resolveGoal(map, x1, y1);
  if (!g) return done(0, null);
  if (s.gx === g.gx && s.gy === g.gy) return done(0, [{ x: g.gx + 0.5, y: g.gy + 0.5 }]);
  const came = new Map();
  const gScore = new Map([[key(s.gx, s.gy), 0]]);
  const closed = new Set();
  const open = [{ x: s.gx, y: s.gy, f: octile(s.gx, s.gy, g.gx, g.gy) }];
  let expanded = 0;
  while (open.length && expanded < D.config.path.maxNodes) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open[bi];
    open[bi] = open[open.length - 1];
    open.pop();
    const ck = key(cur.x, cur.y);
    if (closed.has(ck)) continue;
    closed.add(ck);
    expanded++;
    if (cur.x === g.gx && cur.y === g.gy) {
      const path = [];
      for (let c = cur; came.has(key(c.x, c.y)); c = came.get(key(c.x, c.y))) {
        path.push({ x: c.x + 0.5, y: c.y + 0.5 });
      }
      return done(expanded, path.reverse());
    }
    for (const [dx, dy, cost] of NB) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!D.Path.canStep(map, cur.x, cur.y, nx, ny)) continue;
      const nk = key(nx, ny);
      if (closed.has(nk)) continue;
      const t = (gScore.get(ck) || 0) + cost;
      if (t < (gScore.get(nk) ?? Infinity)) {
        came.set(nk, { x: cur.x, y: cur.y });
        gScore.set(nk, t);
        open.push({ x: nx, y: ny, f: t + octile(nx, ny, g.gx, g.gy) });
      }
    }
  }
  return done(expanded, null);
}

function refPush(h, node) {
  h.push(node);
  for (let i = h.length - 1; i > 0; ) {
    const p = (i - 1) >> 1;
    if (h[p].c <= h[i].c) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function refPop(h) {
  const n = h.length;
  const out = h[0];
  const last = h.pop();
  if (n === 1) return out;
  h[0] = last;
  for (let i = 0; ; ) {
    const l = i * 2 + 1;
    const r = l + 1;
    let s = i;
    if (l < h.length && h[l].c < h[s].c) s = l;
    if (r < h.length && h[r].c < h[s].c) s = r;
    if (s === i) break;
    [h[s], h[i]] = [h[i], h[s]];
    i = s;
  }
  return out;
}

function refFlow(map, x1, y1, opts = {}) {
  const m = D.Path.metrics;
  m.lastFlowBuildMs = 0;
  m.lastBackend = 'flow';
  const g = D.Path.resolveGoal(map, x1, y1);
  if (!g) return null;
  const w = map.width;
  const h = map.height;
  const n = w * h;
  const cost = new Float64Array(n).fill(Infinity);
  const next = new Int32Array(n).fill(-1);
  const gi = g.gy * w + g.gx;
  cost[gi] = 0;
  const need = new Set((opts.need || []).map((t) => t | 0).filter((t) => t >= 0 && t < n && t !== gi));
  const maxCost = opts.maxCost != null ? opts.maxCost : D.config.path.flowMaxCost;
  const heap = [{ i: gi, c: 0 }];
  let reached = 1;
  while (heap.length) {
    const cur = refPop(heap);
    if (cur.c > cost[cur.i] || cur.c > maxCost) continue;
    if (need.delete(cur.i) && need.size <= 0) break;
    const cx = cur.i % w;
    const cy = (cur.i / w) | 0;
    for (const [dx, dy, edge] of NB) {
      if (!D.Path.canStep(map, cx, cy, cx + dx, cy + dy)) continue;
      const nj = (cy + dy) * w + cx + dx;
      const t = cost[cur.i] + edge;
      if (t < cost[nj] && t <= maxCost) {
        if (cost[nj] === Infinity) reached++;
        cost[nj] = t;
        next[nj] = cur.i;
        refPush(heap, { i: nj, c: t });
      }
    }
  }
  m.flowBuilds++;
  m.lastFlowTiles = reached;
  return { w, h, gx: g.gx, gy: g.gy, cost, next, reached, buildMs: 0 };
}

function lcg(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Non-square map with scattered obstacles, some only in tiles and some only in blocked. */
function roughMap(w, h, density, seed) {
  const rnd = lcg(seed);
  const map = { width: w, height: h, tiles: new Uint8Array(w * h), blocked: new Uint8Array(w * h) };
  for (let i = 0; i < w * h; i++) {
    const r = rnd();
    if (r < density / 2) map.tiles[i] = D.config.terrain.CLIFF;
    else if (r < density) map.blocked[i] = 1;
  }
  return map;
}

function compareFinds(map, count, seed) {
  const rnd = lcg(seed);
  let found = 0;
  for (let i = 0; i < count; i++) {
    const q = [rnd() * (map.width + 4) - 2, rnd() * (map.height + 4) - 2, rnd() * map.width, rnd() * map.height];
    const want = refFind(map, ...q);
    const wantN = D.Path.metrics.lastExpanded;
    const got = D.Path.find(map, ...q);
    assert.deepEqual(got, want, 'path for ' + q);
    assert.equal(D.Path.metrics.lastExpanded, wantN, 'expanded for ' + q);
    assert.equal(D.Path.metrics.lastOk, !!want);
    if (got) found++;
  }
  return found;
}

function battle(useRef, opts) {
  const real = { find: D.Path.find, buildFlowField: D.Path.buildFlowField };
  if (useRef) Object.assign(D.Path, { find: refFind, buildFlowField: refFlow });
  try {
    D.Path.resetMetrics();
    D.Path._flowCache = null;
    D.config.path.flowCacheMs = 0;
    D.config.path.flowTightBounds = !!opts.server;
    D.config.seed = 4242;
    D.rng.seed(4242);
    const g = D.Game.create();
    D.Scenario.startMassArmies(g, { perSide: 40, ai: true, fog: true, sandworms: !!opts.worms });
    if (opts.server) g.multiplayer = g._serverSim = true;
    const a = g.map.spawns.player;
    const b = g.map.spawns.enemy;
    const mine = g.units.filter((u) => u.owner === 'player' && u.type !== 'harvester');
    for (const u of mine) {
      const t = D.Path.nearestWalkable(g.map, u.x + (b.x - a.x) * 0.6, u.y + (b.y - a.y) * 0.6, 8);
      if (t) {
        u.x = t.gx + 0.5;
        u.y = t.gy + 0.5;
      }
    }
    D.Orders.issue(g, mine.map((u) => u.id), { type: 'attack-move', x: b.x, y: b.y });
    for (let i = 0; i < 300; i++) D.Game.tick(g, 0.05);
    const m = D.Path.metrics;
    return {
      units: JSON.stringify(g.units),
      buildings: JSON.stringify(g.buildings),
      rng: D.rng.getState(),
      metrics: [m.finds, m.fails, m.totalExpanded, m.flowBuilds, m.flowExtracts],
    };
  } finally {
    Object.assign(D.Path, real);
  }
}

describe('pathfinding matches the original searches', () => {
  const saved = { ...D.config.path };
  afterEach(() => {
    Object.assign(D.config.path, saved);
    D.Path._flowCache = null;
    D.config.features.sandworms = false;
    if (D.config.worms) D.config.worms.enabled = false;
  });

  it('returns the same A* paths and node counts', () => {
    assert.ok(compareFinds(D.Map.createFromDef(D.MAPS.skirmish_large), 60, 11) > 30);
    assert.ok(compareFinds(roughMap(40, 28, 0, 1), 60, 12) > 50); // open ground: many ties
    assert.ok(compareFinds(roughMap(37, 51, 0.25, 2), 80, 13) > 40);
    assert.ok(compareFinds(roughMap(30, 30, 0.45, 3), 80, 14) < 80); // includes failures
    assert.ok(compareFinds(roughMap(1, 20, 0, 4), 10, 15) > 0);
  });

  it('honors the node limit and handles searches larger than the initial buffer', () => {
    const map = roughMap(120, 120, 0, 5);
    for (let y = 0; y < 110; y++) map.blocked[y * 120 + 60] = 1;
    for (const limit of [0, 1, 50, 2048, 20000]) {
      D.config.path.maxNodes = limit;
      const want = refFind(map, 50, 5, 70, 5);
      const wantN = D.Path.metrics.lastExpanded;
      assert.deepEqual(D.Path.find(map, 50, 5, 70, 5), want);
      assert.equal(D.Path.metrics.lastExpanded, wantN);
      if (limit === 20000) assert.ok(want && wantN > 2048);
    }
  });

  it('builds the same flow fields', () => {
    const maps = [D.Map.createFromDef(D.MAPS.skirmish_large), roughMap(45, 33, 0.2, 6), roughMap(30, 30, 0, 7)];
    const rnd = lcg(21);
    for (const map of maps) {
      for (let i = 0; i < 6; i++) {
        const x = rnd() * map.width;
        const y = rnd() * map.height;
        const need = [0, 1, 2].map(() => Math.floor(rnd() * map.width * map.height));
        const opts = i % 3 === 0 ? {} : i % 3 === 1 ? { need, maxCost: 200 } : { maxCost: 17.5 };
        const want = refFlow(map, x, y, opts);
        const got = D.Path.buildFlowField(map, x, y, opts);
        assert.deepEqual({ ...got, buildMs: 0 }, want);
      }
    }
  });

  for (const [name, opts] of [['with fog and worms', { worms: true }], ['in server mode', { server: true }]]) {
    it('plays out the same battle ' + name, () => {
      const want = battle(true, opts);
      const got = battle(false, opts);
      assert.ok(want.metrics[0] > 20 && want.metrics[3] > 0, 'battle used pathfinding: ' + want.metrics);
      assert.deepEqual(got.metrics, want.metrics);
      assert.equal(got.rng, want.rng);
      assert.ok(got.units === want.units, 'units differ');
      assert.ok(got.buildings === want.buildings, 'buildings differ');
    });
  }
});
