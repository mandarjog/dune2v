/* global Dune2 */
/**
 * Newly built vehicles driving out of their factory, seen from the ornithopter.
 *
 * The doorway and workshop of js/fp/rollout.js are cut again into private copies of the
 * flight bodies of js/fp/airroofs.js. The drawn hull leaves the workshop, drives round
 * walls and hulls to its simulated unit and is handed to js/fp/airtraffic.js. Builds in a
 * row wait their turn inside. A hull keeps to the size of the doorway until it is clear.
 *
 * The inset is shown where the hulls would have been. Everything is undone on landing.
 * The simulation is only read.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const PI = Math.PI, TAU = PI * 2, SOUTH = PI / 2, BASE = 0.8, DT0 = 0.05;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const approach = (v, to, s) => (v < to ? Math.min(to, v + s) : Math.max(to, v - s));
  const diff = (a, b) => { let d = (b - a) % TAU; if (d > PI) d -= TAU; if (d < -PI) d += TAU; return d; };
  const hash = (i) => Math.abs(Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1;
  const isFactory = (b) => b.type === 'lightFactory' || b.type === 'heavyFactory';
  const isVehicle = (u) => { const d = D.config.units[u.type]; return !!d && d.kind === 'vehicle'; };
  const LENS = 1 / Math.tan((35 * PI) / 180);
  const T = { open: 1.3, shut: 1.6, dwell: 0.5, far: 420, reach: 9, queue: 4, resume: 5, ramp: 4.5, grow: 0.9, longest: 25 };

  let THREE = null, C = null, seed = 221;
  const ownRandom = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  const stats = { builds: 0, started: 0, arrived: 0, caught: 0, queued: 0, resumed: 0, escaped: 0, wrecked: 0, dropped: 0, replans: 0, yielded: 0, skipped: {}, last: '',
    ahead: 0, onSpot: 0, worst: 0, ms: 0, peak: 0, draws: 0, tris: 0, puffs: 0, jumps: 0, slip: 0, clip: 0, overlap: 0, lag: 0 };
  const skip = (why) => { stats.skipped[why] = (stats.skipped[why] || 0) + 1; stats.last = why; return null; };

  const K = () => D.FPRollout.kit;
  const usable = () => !api.off && !api.broken && !!D.FPRollout && !!K() && !!D.AirRoofs && !!D.FPModels && !!D.FPDrive && !!D.Crash;
  function fail(e) {
    if (!api.broken) console.warn('air rollout skipped', e);
    api.broken = true;
    try { clear(); } catch (e2) { trips.clear(); gates.clear(); hulks.length = 0; }
  }

  const made = new WeakMap(), halls = new Map(), doors = new WeakMap(), trips = new Map(), gates = new Map(), hulks = [], growing = [], fallen = [];
  const pending = new Map(), born = new Map(), resume = new Map(), ghosts = new Map(), ghostWrecks = [], ghostsOf = new Map();
  let twin = null, spillMat = null, mark = 0, clock = 0, fresh = 0, remains = [], crowdIn = 0;

  // ---------- what has been built ----------
  const now = (g) => (g && g.tick != null ? g.tick * ((D.config && D.config.DT_SEC) || 0.05) : clock);
  function listen() {
    const E = D.Economy;
    if (!E || !E.spawnUnit || E.spawnUnit.airRollout) return;
    const was = E.spawnUnit;
    E.spawnUnit = function (game, b) {
      const u = was.apply(this, arguments);
      if (u && b && isFactory(b) && !api.off) {
        if (born.size > 40) for (const k of born.keys()) { born.delete(k); if (born.size < 20) break; }
        born.set(u, { b, t: now(game), game });
      }
      return u;
    };
    E.spawnUnit.airRollout = true;
  }
  listen();

  // ---------- preparing ----------
  function layoutOfView(v) {
    const body = v.obj.children.find((c) => c.name === 'body'), o = body && body.children[0];
    if (!o) return null;
    const L = D.FPModels.layout(v.obj);
    if (L) return L;
    const e = v.airRoof && v.airRoof.list.find((q) => q.o === o), d = v.dress && v.dress.swap.find((q) => q[0] === o);
    const g0 = e ? e.g0 : d ? d[1] : null;
    return g0 ? D.FPModels.layout({ children: [{ name: 'body', children: [{ geometry: g0 }] }] }) : null;
  }
  function plain(v, L) {
    if (D.FPModels.layout(v.obj) === L) return v.obj;
    const body = v.obj.children.find((c) => c.name === 'body'), o = body.children[0];
    const e = v.airRoof && v.airRoof.list.find((q) => q.o === o), d = v.dress && v.dress.swap.find((q) => q[0] === o);
    const g0 = e ? e.g0 : d[1];
    return { children: v.obj.children.map((c) => (c === body ? { name: 'body', children: body.children.map((k, i) => (i ? k : { geometry: g0, material: e ? e.m0 : o.material })) } : c)) };
  }
  const grey = (game) => {
    const m = D.FP && D.FP.command && D.FP.command.mood && D.FP.command.mood();
    if (m && m.k != null) return m.k > 0.5 ? 1 : 0;
    return D.FPMood && D.FPMood.blend && game && game.map ? (D.FPMood.blend(game) > 0.5 ? 1 : 0) : 0;
  };

  /** Quads with their light in their vertices, added to a workshop. */
  function painter(pos, nor, col) {
    const quad = (a, b, c, d, n, k) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const flip = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] < 0;
      for (const p of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); col.push(k[0], k[1], k[2]); }
    };
    const flat = (x0, x1, z0, z1, y, k) => quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, 1, 0], k);
    const front = (x0, x1, y0, y1, z, k) => quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [0, 0, 1], k);
    return { quad, flat, front };
  }
  function paint(pos, nor, col) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    g.computeBoundingSphere(); g.computeBoundingBox();
    g.userData.airRollout = true;
    return g;
  }

  /** The workshop with more light in it and broader marks, to be read from above. */
  function workshop(src, H, tone) {
    const key = (H.heavy ? 'h' : 'l') + tone;
    if (halls.has(key)) return halls.get(key);
    const P = src.attributes.position.array, N = src.attributes.normal.array, Q = src.attributes.color.array;
    const pos = Array.from(P), nor = Array.from(N), col = new Array(Q.length);
    for (let i = 0; i < Q.length; i += 3) {
      const up = N[i + 1] > 0.7 && P[i + 1] < BASE + 0.1, k = up ? 1.6 : 1.75, add = up ? 0.03 : 0.025;
      const warm = tone ? [0.95, 0.9, 0.8] : [1, 0.8, 0.55];
      for (let j = 0; j < 3; j++) col[i + j] = Math.min(up ? 0.7 : 2.5, Q[i + j] * k + add * warm[j]);
    }
    const p = painter(pos, nor, col), y = BASE + 0.055, lane = H.hw - 0.35, zb = H.back, zf = H.front;
    const ochre = [0.62, 0.38, 0.07], dark = [0.07, 0.06, 0.05], lamp = [2.6, 1.9, 1.0];
    for (const s of [-1, 1]) {
      p.flat(s * lane - 0.16, s * lane + 0.16, zb + 0.6, zf, y, ochre);
      // A row of lamps down each side of the lane, and on the columns.
      for (let z = zf - 0.6; z > zb + 1; z -= 2.6) {
        p.flat(s * (lane + 0.55) - 0.15, s * (lane + 0.55) + 0.15, z - 0.5, z + 0.5, BASE + H.h + 0.02, lamp);
        p.front(s * (lane + 0.6) - 0.22, s * (lane + 0.6) + 0.22, BASE + 1.6, BASE + 2.5, z, lamp);
      }
    }
    // Hazard sill and arrows pointing out.
    for (let x = -H.hw, i = 0; x < H.hw - 0.01; x += 0.7, i++) p.flat(x, Math.min(H.hw, x + 0.7), zf, H.z + 0.25, y + 0.01, i % 2 ? dark : ochre);
    // Worn track lanes and oil stains on the floor.
    for (const s of [-1, 1]) {
      p.flat(s * 1.9 - 0.4, s * 1.9 + 0.4, zb + 0.6, zf, y - 0.005, [0.1, 0.085, 0.07]);
      for (let z = zf - 0.5, i = 0; z > zb + 1; z -= 0.9, i++) p.flat(s * 1.9 - 0.35, s * 1.9 + 0.35, z - 0.12, z + 0.12, y - 0.002, [0.07, 0.06, 0.05]);
    }
    for (let z = zf - 2; z > zb + 2; z -= 3.4) for (const s of [-1, 1]) {
      p.quad([0, y, z + 0.9], [s * 1.1, y, z - 0.2], [s * 1.1, y, z + 0.25], [0, y, z + 1.35], [0, 1, 0], [0.45, 0.38, 0.26]);
    }
    // The way in from the shop behind, dark between lit posts.
    const w = H.hw - 0.6, h = H.clear - 0.2;
    p.front(-w, w, BASE, BASE + h, zb + 0.24, [0.035, 0.03, 0.028]);
    for (let k = 0; k < 4; k++) p.front(-w * (0.8 - k * 0.15), w * (0.8 - k * 0.15), BASE + h * (0.62 - k * 0.06), BASE + h * (0.66 - k * 0.06), zb + 0.26, [0.6 - k * 0.12, 0.4 - k * 0.08, 0.2 - k * 0.04]);
    for (const s of [-1, 1]) p.front(s * w - 0.18, s * w + 0.18, BASE, BASE + h, zb + 0.28, ochre);
    p.front(-w - 0.2, w + 0.2, BASE + h, BASE + h + 0.3, zb + 0.28, ochre);
    const g = paint(pos, nor, col);
    halls.set(key, g);
    return g;
  }

  function spill(H, fz) {
    const pos = [], nor = [], col = [], n = 6, len = fz - H.z + 3.5;
    const at = (i, j) => {
      const t = j / n, s = (i / n) * 2 - 1, w = H.hw * (1 + t * 0.45);
      return [s * w, BASE + 0.07, H.z + 0.4 + t * len];
    };
    const k = (i, j) => { const t = j / n, s = Math.abs((i / n) * 2 - 1); return (1 - t) * (1 - t) * (1 - s * s); };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (const [a, b] of [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]]) {
      const q = at(a, b), f = k(a, b);
      pos.push(q[0], q[1], q[2]); nor.push(0, 1, 0); col.push(f, f * 0.68, f * 0.32);
    }
    return paint(pos, nor, col);
  }

  function* building(M, L, V) {
    const H = (M.H = K().hallOf(L)), kids = L.body.children;
    for (let i = 0; i < kids.length; i++) {
      const o = kids[i], src = V.swap[i] || o.geometry;
      if (!o.isMesh || src.index) { M.out.push(null); continue; }
      let c;
      while ((c = K().cut(src, H, o.material === L.mats.bsteel, performance.now() + 1)) === undefined) yield;
      if (!c) { M.out.push(null); continue; }
      const g = new THREE.BufferGeometry();
      for (const k in c.g.attributes) g.setAttribute(k, c.g.attributes[k]);
      g.boundingSphere = c.g.boundingSphere; g.boundingBox = c.g.boundingBox;
      g.userData = Object.assign({}, src.userData, { airRollout: true });
      delete g.userData.far;
      if (src.userData.added > 0) g.userData.added = c.added || 0;
      M.out.push(g);
      if (c.door && M.steel < 0) {
        M.steel = i; M.door = c.door;
        M.skin = D.AirRoofs.skin(THREE, o.material);
        M.spares.push(doorOf(M));
      }
      yield;
    }
    for (const tone of [0, 1]) {
      let h;
      while ((h = K().hall(H, tone, performance.now() + 1)) === undefined) yield;
      M.hall[tone] = workshop(h, H, tone);
      yield;
    }
    M.glow = D.AirRoofs.skin(THREE, L.mats.glow);
    M.spill = spill(H, L.d / 2);
    if (!spillMat) spillMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    M.done = true;
    stats.tris = Math.round((M.hall[0].attributes.position.count + (M.door ? M.door.attributes.position.count : 0)) / 3);
  }
  function doorOf(M) {
    const g = M.door.clone();
    g.userData = { airRollout: true };
    g.attributes.position.setUsage(THREE.DynamicDrawUsage);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, BASE + M.H.h / 2, M.H.z), M.H.hw + M.H.h);
    return g;
  }

  function modelOf(b, v) {
    const L = layoutOfView(v);
    if (!L || !L.gate || !L.blocks[0]) return null;
    const V = D.AirRoofs.ahead(THREE, b, plain(v, L));
    if (!V) return null;
    let M = made.get(V);
    if (!M) { M = { L, V, out: [], hall: [], spares: [], steel: -1, done: false, ramps: new Map() }; M.job = building(M, L, V); made.set(V, M); }
    return M;
  }
  function prepare(b, v, ms) {
    K().init(THREE);
    const L = layoutOfView(v);
    if (!L || !L.gate || !L.blocks[0]) return true;
    const t0 = performance.now();
    if (!D.AirRoofs.prepare(THREE, b, plain(v, L), ms)) return false;
    const M = own(() => modelOf(b, v));
    if (!M || M.done) return true;
    halves.add(M);
    try {
      own(() => {
        let r;
        do r = M.job.next(); while (!r.done && performance.now() - t0 < ms);
      });
    } catch (e) { made.delete(M.V); halves.delete(M); throw e; }
    if (ms !== Infinity) stats.worst = Math.max(stats.worst, performance.now() - t0);
    if (!M.done) return false;
    halves.delete(M);
    if (ms === Infinity) stats.onSpot++; else stats.ahead++;
    return true;
  }
  const halves = new Set();
  function dropAhead() { for (const M of halves) if (!M.done) made.delete(M.V); halves.clear(); }
  function ready(b, v) {
    if (!THREE || !isFactory(b)) return false;
    const L = layoutOfView(v);
    if (!L || !L.gate) return false;
    if (!D.AirRoofs.prepare(THREE, b, plain(v, L), 0)) return false;
    const M = made.get(D.AirRoofs.ahead(THREE, b, plain(v, L)));
    return !!M && M.done;
  }
  function chores(three, game, buildings, cam, out, then) {
    if (!usable() || !game) return;
    THREE = three;
    listen();
    for (const b of game.buildings || []) {
      if (!isFactory(b) || b.hp <= 0 || b.buildProgress < 1) continue;
      const v = buildings.get(b.id);
      if (!v || !v.obj || v.site || v.airSite) continue;
      if (doors.get(v) === b.type) continue;
      const fn = (ms) => {
        if (!usable()) return true;
        try {
          if (!prepare(b, v, ms)) return false;
          doors.set(v, b.type);
          return true;
        } catch (e) { fail(e); return true; }
      };
      const list = () => {
        try {
          const M = usable() && modelOf(b, v);
          return M && M.done && M.door ? [[M.hall[0], M.glow, { receiveShadow: true }], [M.spares[0] || M.door, M.skin, { receiveShadow: true }], [M.spill, spillMat, { receiveShadow: false }]] : [];
        } catch (e) { fail(e); return []; }
      };
      if (!cam) out.push(then ? then(list, fn) : fn);
      else out.push({ rank: (b.buildQueue && b.buildQueue.length ? 5 : 35) + Math.hypot(v.obj.position.x - cam.x, v.obj.position.z - cam.z) * 0.2, fn: then ? then(list, fn) : fn });
    }
  }

  // ---------- the ground before a gate ----------
  const free = (x, z) => D.Map.isWalkable(C.game.map, Math.floor(x / 10), Math.floor(z / 10));
  function apron(b, v, H) {
    const p = v.obj.position, hx = b.tileW * 5 - 0.3, hz = b.tileH * 5 - 0.3, top = p.y + BASE, ground = C.ground;
    const A = { cx: p.x, cz: p.z, hx, hz, top, w: H.hw + 0.4, k: 1, len: T.ramp, ground };
    A.at = (x, z) => {
      const g = ground(x, z), lx = Math.abs(x - A.cx), lz = z - A.cz;
      if (lx > hx + 0.3 || lz < -hz - 0.3 || lz > hz + A.len) return g;
      if (lz <= hz) return Math.max(g, g + (top - g) * A.k);
      if (lx > A.w + 1) return g;
      const t = (lz - hz) / A.len, side = 1 - smooth(A.w, A.w + 1, lx);
      return Math.max(g, g + (top - g) * (1 - t) * side * A.k);
    };
    return A;
  }
  /** The workshop and the ramp down from its slab in one mesh. */
  function floored(M, A, tone, id) {
    const key = id + ':' + tone;
    let R = M.ramps.get(key);
    if (R && Math.abs(R.top - A.top) < 0.01) return R;
    const src = M.hall[tone], pos = Array.from(src.attributes.position.array), nor = Array.from(src.attributes.normal.array), col = Array.from(src.attributes.color.array);
    const from = pos.length, p = painter(pos, nor, col), n = 5, w = A.w, z0 = A.hz - 0.1, y0 = A.top - BASE;
    const at = (x, t) => { const z = z0 + t * (A.len + 0.1), g = A.ground(A.cx + x, A.cz + z) - y0; return [x, Math.max(g, g + (BASE - g) * (1 - t)) + 0.05, z]; };
    const base = tone ? [0.17, 0.16, 0.145] : [0.19, 0.13, 0.08], sc = (c, k) => c.map((q) => q * k);
    const cols = [-w, -w + 0.25, -w * 0.65, -w * 0.35, 0, w * 0.35, w * 0.65, w - 0.25, w];
    for (let j = 0; j < n; j++) {
      const t0 = j / n, t1 = (j + 1) / n;
      for (let i = 0; i < cols.length - 1; i++) {
        const edge = i === 0 || i === cols.length - 2;
        const c = edge ? (j % 2 ? [0.05, 0.045, 0.04] : [0.42, 0.27, 0.06]) : sc(base, (j % 2 ? 0.9 : 1.08) * (i === 2 || i === 5 ? 0.65 : 1) * (1 - j * 0.04));
        p.quad(at(cols[i], t0), at(cols[i + 1], t0), at(cols[i + 1], t1), at(cols[i], t1), [0, 1, 0.2], c);
      }
      for (const s of [-1, 1]) {
        const a = at(s * w, t0), b = at(s * w, t1), ga = A.ground(A.cx + s * (w + 1), A.cz + a[2]) - y0 - 0.05, gb = A.ground(A.cx + s * (w + 1), A.cz + b[2]) - y0 - 0.05;
        p.quad(a, b, [s * (w + 1), gb, b[2]], [s * (w + 1), ga, a[2]], [s, 1, 0], sc(base, 0.7));
      }
    }
    const g = paint(pos, nor, col), rest = Float32Array.from(g.attributes.position.array.subarray(from)), low = new Float32Array(rest.length / 3);
    for (let i = 0; i < low.length; i++) low[i] = Math.min(rest[i * 3 + 1], A.ground(A.cx + rest[i * 3], A.cz + rest[i * 3 + 2]) - y0 - 0.08);
    if (R) R.g.dispose();
    R = { g, from, rest, low, top: A.top, k: 1 };
    M.ramps.set(key, R);
    return R;
  }
  function liftRamp(R, k) {
    if (R.k === k) return;
    R.k = k;
    const A = R.g.attributes.position, a = A.array;
    for (let i = 0; i < R.low.length; i++) a[R.from + i * 3 + 1] = R.low[i] + (R.rest[i * 3 + 1] - R.low[i]) * k;
    A.needsUpdate = true;
  }

  // ---------- gates ----------
  function show(G) {
    const S = G.v.airRoof;
    G.grp.visible = !!S && S.on && G.v.obj.parent === S.home && !api.hush;
  }
  function openGate(b, v, M) {
    let G = gates.get(b.id);
    if (G && G.v === v) { G.want = 1; return G; }
    if (G) closeGate(G);
    const S = v.airRoof, body = v.obj.children.find((c) => c.name === 'body');
    G = { b, v, M, H: M.H, swaps: [], open: 0, want: 1, lift: 0, quick: 1, hold: 0, t: 0, list: [], grp: new THREE.Group(), ramp: 0, posed: -1, jam: null, last: null };
    gates.set(b.id, G);
    G.grp.name = 'air-rollout';
    S.open = true;
    let steel = null;
    if (v.airWreck) for (const e of S.list) if (e.o.geometry !== e.g1) e.o.geometry = e.g1;
    M.out.forEach((g, i) => {
      const o = body.children[i];
      if (!g || !o) return;
      let e = S.list.find((q) => q.o === o);
      if (!e) { e = { o, g0: o.geometry, g1: o.geometry, m0: o.material, m1: D.AirRoofs.skin(THREE, o.material), extra: true }; S.list.push(e); }
      G.swaps.push({ e, was: e.g1, now: g });
      e.g1 = g; e.o.geometry = g; e.o.material = e.m1;
      if (i === M.steel) steel = e;
    });
    if (!steel) throw new Error('no shutter');
    if (v.airWreck) D.AirWreck.refit(v);
    G.door = new THREE.Mesh(M.spares.pop() || doorOf(M), steel.m1);
    G.door.castShadow = steel.o.castShadow; G.door.receiveShadow = steel.o.receiveShadow;
    G.door.onBeforeRender = steel.o.onBeforeRender;
    G.door.worn = steel.o.worn;
    G.steel = steel.o;
    G.A = apron(b, v, M.H);
    G.tone = grey(C.game);
    G.R = floored(M, G.A, G.tone, b.id);
    liftRamp(G.R, 0);
    if (!M.spills) M.spills = [];
    G.inner = new THREE.Mesh(G.R.g, M.glow);
    G.inner.receiveShadow = true;
    G.spill = new THREE.Mesh(M.spill, M.spills.pop() || spillMat.clone());
    G.spill.renderOrder = 2;
    G.grp.add(G.door, G.inner, G.spill);
    G.hook = () => show(G);
    v.obj.addEventListener('added', G.hook);
    v.obj.add(G.grp);
    show(G);
    poseGate(G);
    return G;
  }
  function closeGate(G) {
    if (gates.get(G.b.id) === G) gates.delete(G.b.id);
    const v = G.v, S = v.airRoof;
    if (G.hook) v.obj.removeEventListener('added', G.hook);
    G.grp.removeFromParent();
    if (S) delete S.open;
    if (v.airWreck && S && S.on) for (const e of S.list) e.o.geometry = e.g1;
    for (const s of G.swaps) {
      if (s.e.o.geometry === s.now) s.e.o.geometry = s.was;
      if (s.e.g1 === s.now) s.e.g1 = s.was;
      if (s.e.g2 === s.now) s.e.g2 = s.was;
      if (s.e.extra && S) {
        if (s.e.o.material === s.e.m1) s.e.o.material = s.e.m0;
        const i = S.list.indexOf(s.e);
        if (i >= 0) S.list.splice(i, 1);
      }
    }
    if (v.airWreck && S && D.AirWreck && D.AirWreck.refit) D.AirWreck.refit(v);
    if (G.door) G.M.spares.push(G.door.geometry);
    if (D.AirGates) D.AirGates.lift(G, 0, true);
    if (G.spill) G.M.spills.push(G.spill.material);
    if (G.lit) G.lit.dispose();
    for (const R of G.list) if (R.gate === G) R.gate = null;
    G.list.length = 0;
    G.closed = true;
  }
  function poseGate(G) {
    const H = G.H, k = G.open, e = k * k * (3 - 2 * k), hurt = G.hurt || 0;
    G.lift = e * (H.h - 0.12);
    if (Math.abs(G.posed - e) > 1e-4) {
      G.posed = e;
      const A = G.door.geometry.attributes.position, p = A.array, r = G.M.door.attributes.position.array;
      const tilt = hurt * 0.5 * Math.sin(PI * e);
      for (let i = 0; i < p.length; i += 3) {
        const x = r[i] / H.hw;
        p[i + 1] = Math.min(H.top, r[i + 1] + Math.max(0, G.lift + tilt * x));
        p[i + 2] = r[i + 2] + (hurt ? hurt * Math.sin(PI * e) * 0.12 * Math.sin(x * 5 + r[i + 1]) : 0);
      }
      A.needsUpdate = true;
    }
    let flick = 1;
    if (hurt > 0.25) {
      const q = hash(Math.floor(G.t * 9) + G.b.id);
      flick = 1 - hurt * 0.35 - (q < 0.15 * hurt + 0.04 ? 0.3 : 0);
      if (!G.lit) { G.lit = own(() => G.M.glow.clone()); G.inner.material = G.lit; }
      G.lit.color.setScalar(flick);
    } else if (G.lit) G.lit.color.setScalar(1);
    G.spill.material.color.setScalar(e * flick * (G.tone ? 0.2 : 0.25));
    G.spill.visible = e > 0.02;
    G.inner.visible = e > 0 || G.ramp > 0;
    liftRamp(G.R, G.ramp);
    if (G.door.worn !== G.steel.worn) G.door.worn = G.steel.worn;
    if (D.AirGates) D.AirGates.lift(G, hurt * 0.5 * Math.sin(PI * e));
  }
  function stepGate(G, dt) {
    const b = G.b, H = G.H;
    G.t += dt;
    const tone = grey(C.game);
    if (tone !== G.tone) { G.tone = tone; G.R = floored(G.M, G.A, tone, b.id); G.inner.geometry = G.R.g; }
    G.hurt = clamp((0.7 - b.hp / (b.hpMax || 1)) / 0.5, 0, 1);
    let want = 0, floor = 0, ramp = false;
    for (const R of G.list) { want = 1; ramp = true; }
    for (const R of trips.values()) if (R.b === b && !R.gone && onApron(R)) ramp = true;
    for (const W of hulks) {
      if (W.b !== b || (W.r && W.r.sink >= 0.9)) continue;
      if (W.under || W.inside) floor = Math.max(floor, W.floor);
      if (W.apron) ramp = true;
    }
    if (G.want && !want) { G.want = 0; G.hold = T.dwell; }
    if (want) G.want = 1;
    const stutter = G.hurt > 0 ? (1 - G.hurt * 0.35) * (hash(Math.floor(G.t * 5) + b.id * 3) < 0.25 * G.hurt ? 0.3 : 1) : 1;
    if (G.want) G.open = Math.min(1, G.open + (dt * G.quick * stutter) / T.open);
    else if (G.open < floor) G.open = Math.min(floor, G.open + dt / T.open);
    else if ((G.hold -= dt) <= 0) G.open = Math.max(floor, G.open - (dt * stutter) / T.shut);
    if (G.want) ramp = true;
    G.ramp = approach(G.ramp, ramp ? 1 : 0, dt * (ramp ? 2.5 : 1.2));
    if (!ramp && G.ramp > 0) { /* the ramp settles before the gate is put away */ }
    poseGate(G);
    if (!G.want && G.open <= 0 && G.ramp <= 0) closeGate(G);
    return H;
  }
  const onApron = (R) => Math.abs(R.m.x - R.cx) < R.fx + 4 && R.m.z - R.cz < R.fz + T.ramp + R.size[2] + 1 && R.m.z - R.cz > -R.fz - 3;

  // ---------- the way out ----------
  const boxOf = (type, k = 1.1) => D.Crash.box(type, k);
  function around(R, x, z, r, out, goals) {
    out.length = 0;
    for (const v of C.units.values()) {
      const u = v.u, s = v.drive;
      if (!u || u === R.u || u.hp <= 0 || !s || !isVehicle(u) || v.aloft) continue;
      const t = trips.get(u);
      if (t && t.hidden) continue;
      let ox = s.x, oz = s.z, h = s.heading;
      if (t && goals) { ox = t.gx; oz = t.gz; h = t.end; }
      if (Math.abs(ox - x) > r || Math.abs(oz - z) > r) continue;
      const b = s.box || boxOf(u.type, 1.05);
      out.push({ b: { l: b.l, w: b.w, r: b.r, c: Math.cos(h), s: Math.sin(h) }, x: ox, z: oz, sp: t && goals ? 0 : s.speed, u, s, t, parked: !t && Math.abs(s.speed) < 0.5 && !s.mode });
    }
    for (const q of remains) {
      const v = q.v;
      if (q.man || q.sink > 0.35 || !v || !v.u || q.airClear) continue;
      const p = v.obj.position;
      if (Math.abs(p.x - x) > r || Math.abs(p.z - z) > r) continue;
      const b = boxOf(v.u.type, 1.05);
      D.Crash.face(b, v.hull || 0);
      out.push({ b, x: p.x, z: p.z, sp: 0, u: null, s: null, parked: false, wreck: q });
    }
    return out;
  }
  const sunk = (A, x, z, h, list) => {
    A.c = Math.cos(h); A.s = Math.sin(h);
    let d = 0;
    for (let i = 0; i < list.length; i++) { const o = list[i], k = D.Crash.sink(A, x, z, o.b, o.x, o.z); if (k > d) d = k; }
    return d;
  };

  /** Whether a hull at (x, z) keeps out of its factory and off closed ground. */
  function fits(R, x, z, h, slack = 0.9) {
    const c = Math.cos(h), n = Math.sin(h), S = R.size, k = R.k, lx = x - R.cx, lz = z - R.cz;
    for (let i = 0; i < 9; i++) {
      const a = (i < 6 ? (i < 2 ? 1 : i < 4 ? -1 : 0) : i === 6 ? 1 : i === 7 ? -1 : 0) * slack, f = a * (a > 0 ? S[1] : S[2]) * k;
      const w = i < 6 ? (i & 1 ? 1 : -1) * S[0] * k * 0.92 : 0;
      const px = lx + c * f - n * w, pz = lz + n * f + c * w;
      if (!R.fell && Math.abs(px) < R.fx && pz < R.fz && pz > -R.fz) {
        if (pz >= R.H.z + 1.5) continue;
        if (R.phase === 1 && pz >= R.H.z + 0.8 && Math.abs(px) > R.H.hw) continue;
        if (Math.abs(px) > R.H.hw - 0.05 || pz < R.H.back - 0.2) return false;
        continue;
      }
      if (R.fell && Math.abs(px) < R.fx && pz < R.fz && pz > -R.fz) continue;
      if (!free(px + R.cx, pz + R.cz)) return false;
    }
    return true;
  }

  // A grid of its own, so that the simulation's path finding is not touched.
  const CELL = 2, N = 61, MID = 30, NN = N * N;
  const cost = new Float32Array(NN), from = new Int32Array(NN), wall = new Uint8Array(NN), shut = new Uint8Array(NN), heap = new Int32Array(NN * 4), heapK = new Float32Array(NN * 4);
  const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
  function grid(R, ox, oz, list, pad, soft) {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ox + (i - MID) * CELL, z = oz + (j - MID) * CELL, lx = Math.abs(x - R.cx), lz = z - R.cz, q = j * N + i;
      let w = 0;
      if (lx < R.fx && lz < R.fz && lz > -R.fz) w = lz >= R.H.z + R.size[2] * (R.tight ? 0.6 : 0.8) + 1.2 || (lx < R.H.hw - R.size[0] && lz > R.H.z) ? 0 : 2;
      else if (!free(x, z)) w = 2;
      else if (!free(x + pad, z) || !free(x - pad, z) || !free(x, z + pad) || !free(x, z - pad)) w = 2;
      wall[q] = w;
    }
    for (const o of list) {
      const r = o.b.r + pad + 1, i0 = Math.max(0, Math.floor((o.x - r - ox) / CELL + MID)), i1 = Math.min(N - 1, Math.ceil((o.x + r - ox) / CELL + MID));
      const j0 = Math.max(0, Math.floor((o.z - r - oz) / CELL + MID)), j1 = Math.min(N - 1, Math.ceil((o.z + r - oz) / CELL + MID));
      const k = soft && o.parked && o.u.owner === R.u.owner ? 1 : 2;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = ox + (i - MID) * CELL - o.x, dz = oz + (j - MID) * CELL - o.z;
        if (Math.abs(dx * o.b.c + dz * o.b.s) < o.b.l + pad && Math.abs(dz * o.b.c - dx * o.b.s) < o.b.w + pad) {
          const q = j * N + i;
          if (wall[q] < k) wall[q] = k;
        }
      }
    }
  }
  function search(ox, oz, gx, gz) {
    cost.fill(1e9); shut.fill(0);
    const s = MID * N + MID, ti = Math.round((gx - ox) / CELL + MID), tj = Math.round((gz - oz) / CELL + MID);
    let n = 0, best = s, bd = 1e9;
    const push = (q, k) => {
      let i = n++;
      while (i > 0) { const p = (i - 1) >> 1; if (heapK[p] <= k) break; heap[i] = heap[p]; heapK[i] = heapK[p]; i = p; }
      heap[i] = q; heapK[i] = k;
    };
    const pop = () => {
      const q = heap[0], l = heap[--n], k = heapK[n];
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && heapK[c + 1] < heapK[c]) c++; if (heapK[c] >= k) break; heap[i] = heap[c]; heapK[i] = heapK[c]; i = c; }
      heap[i] = l; heapK[i] = k;
      return q;
    };
    cost[s] = 0; from[s] = -1; push(s, 0);
    while (n > 0) {
      const q = pop();
      if (shut[q]) continue;
      shut[q] = 1;
      const i = q % N, j = (q / N) | 0, d = Math.hypot(i - ti, j - tj) + (wall[q] ? 2 : 0);
      if (d < bd) { bd = d; best = q; }
      if (i === ti && j === tj) break;
      for (let k = 0; k < 8; k++) {
        const a = i + DI[k], b = j + DJ[k];
        if (a < 0 || b < 0 || a >= N || b >= N) continue;
        const r = b * N + a;
        if (wall[r] === 2 || shut[r]) continue;
        if (k > 3 && (wall[j * N + a] === 2 || wall[b * N + i] === 2)) continue;
        const c = cost[q] + (k > 3 ? 1.414 : 1) * (wall[r] ? 8 : 1);
        if (c >= cost[r]) continue;
        cost[r] = c; from[r] = q;
        if (n < heap.length - 1) push(r, c + Math.hypot(a - ti, b - tj));
      }
    }
    return { best, bd: bd * CELL };
  }
  function lineClear(ox, oz, ax, az, bx, bz) {
    const l = Math.hypot(bx - ax, bz - az), n = Math.ceil(l / 1);
    for (let k = 1; k <= n; k++) {
      const i = Math.round((ax + ((bx - ax) * k) / n - ox) / CELL + MID), j = Math.round((az + ((bz - az) * k) / n - oz) / CELL + MID);
      if (i < 0 || j < 0 || i >= N || j >= N || wall[j * N + i]) return false;
    }
    return true;
  }
  function route(R, x, z, gx, gz, list, soft) {
    const pad = R.size[0] * (R.tight ? 0.9 : 1.1) + (R.tight ? 0 : 0.4);
    grid(R, x, z, list, pad, soft);
    const s = MID * N + MID;
    wall[s] = 0;
    const r = search(x, z, gx, gz), pts = [];
    for (let q = r.best; q >= 0; q = from[q]) pts.push([x + ((q % N) - MID) * CELL, z + (((q / N) | 0) - MID) * CELL]);
    pts.reverse();
    const out = [];
    let at = 0;
    while (at < pts.length - 1) {
      let k = pts.length - 1;
      while (k > at + 1 && !lineClear(x, z, pts[at][0], pts[at][1], pts[k][0], pts[k][1])) k--;
      out.push(pts[k]);
      at = k;
    }
    if (r.bd < 1.5) { if (out.length) out[out.length - 1] = [gx, gz]; else out.push([gx, gz]); }
    return { pts: out, miss: r.bd };
  }

  function plan(R, x, z, gx, gz, first) {
    const list = around(R, x, z, 70, [], true);
    let r = route(R, x, z, gx, gz, list, false);
    if (r.miss > 6) {
      const q = route(R, x, z, gx, gz, list, true);
      if (q.miss < r.miss - 3) { r = q; R.soft = true; }
    }
    if (first && !r.pts.length) return false;
    R.pts = r.pts; R.at = 0;
    const e = r.pts[r.pts.length - 1] || [x, z], d = r.pts[r.pts.length - 2] || [x, z];
    R.gx = e[0]; R.gz = e[1]; R.end = Math.atan2(e[1] - d[1], e[0] - d[0]);
    R.px = gx; R.pz = gz;
    return true;
  }

  // ---------- starting ----------
  function makerOf(u) {
    const k = born.get(u);
    if (k && k.game === C.game) return k.b;
    if (D.Economy && D.Economy.spawnUnit && D.Economy.spawnUnit.airRollout) return null;
    let best = null, bd = T.reach;
    for (const b of C.game.buildings) {
      if (!isFactory(b) || b.owner !== u.owner || b.hp <= 0) continue;
      const def = D.config.buildings[b.type];
      if (!def || !def.produces || !def.produces.includes(u.type)) continue;
      const d = Math.hypot(Math.max(b.tileX - u.x, 0, u.x - b.tileX - b.tileW), Math.max(b.tileY - u.y, 0, u.y - b.tileY - b.tileH));
      if (d < bd) { bd = d; best = b; }
    }
    if (best && u.type === 'harvester') for (const b of C.game.buildings) {
      if (b.type !== 'refinery' || b.owner !== u.owner) continue;
      if (Math.hypot(Math.max(b.tileX - u.x, 0, u.x - b.tileX - b.tileW), Math.max(b.tileY - u.y, 0, u.y - b.tileY - b.tileH)) < bd) return null;
    }
    return best;
  }
  const lane0 = () => ({ ox: 0, oz: 0, lane: 0, keep: 0, scan: 0, px: 0, pz: 0, near: [], ahead: { x: 0, z: 0 } });

  /** Units move before buildings are dressed, so a factory is dressed here on the first frames of a flight. */
  function dress(b, bv) {
    if (bv.airRoof !== undefined && bv.airRoof && bv.airRoof.on) return;
    if (D.Renderer && D.Renderer.shouldDrawBuilding && !D.Renderer.shouldDrawBuilding(C.game, b)) return;
    if (fresh < 3 && C.sees && C.sees(bv.obj.position.x, bv.obj.position.z, 50)) bv.obj.visible = true;
    if (!bv.obj.visible) return;
    if (D.FPScars && !bv.worn) D.FPScars.sync(C.game, b, bv, DT0);
    if (bv.airRoof === undefined) {
      const L = layoutOfView(bv);
      if (L && D.AirRoofs.ahead) D.AirRoofs.ahead(THREE, b, plain(bv, L));
    }
    if (C.dress) C.dress(b, bv);
    else if (D.AirRoofs.sync) D.AirRoofs.sync(THREE, b, bv, C.game);
  }
  function start(u, v, s, x, z, o, again) {
    const S = D.FPRollout.SIZE[u.type], b = (again && again.b) || makerOf(u);
    if (!S) return skip('type');
    if (!b) return skip('notBuilt');
    stats.builds++;
    if (b.hp <= 0 || !C.game.buildings.includes(b)) return skip('factoryGone');
    const bv = C.buildings.get(b.id);
    if (!bv || b.buildProgress < 1) { stats.why = 'view'; return skip('unseen'); }
    const p = bv.obj.position, cam = C.camera.position, e = C.camera.projectionMatrix && C.camera.projectionMatrix.elements;
    const zoom = e ? Math.max(1, e[5] / LENS) : 1;
    if (Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) / zoom > T.far) return skip('far');
    dress(b, bv);
    if (!bv.obj.visible || bv.airSite || bv.obj.scale.y < 1) { stats.why = bv.obj.visible ? 'site' : 'hidden'; return skip('unseen'); }
    if (!bv.airRoof || !bv.airRoof.on) { stats.why = bv.airRoof === undefined ? 'roof' : 'off'; return skip('unseen'); }
    prepare(b, bv, Infinity);
    const M = modelOf(b, bv);
    if (!M || !M.done || M.steel < 0) return skip('noDoor');
    const H = M.H;
    if (S[3] > H.clear - 0.1 || S[0] > H.hw - 0.3) return skip('size');
    const had = gates.get(b.id);
    if (had && had.list.length >= T.queue) return skip('queueFull');
    const def = D.config.units[u.type], top = Math.max(3, o.top || (def.speed || 1) * 10);
    const kIn = Math.min(1.1, (H.clear - 0.15) / S[3], (H.hw - 0.35) / S[0]);
    const R = {
      u, v, s, b, bv, H, type: u.type, size: S, hand: D.FPDrive.handling(u.type), cx: p.x, cz: p.z, fx: b.tileW * 5, fz: b.tileH * 5,
      k: kIn, kIn, grow: 0, top, pace: clamp(top * 0.75, 6.5, 9), accel: H.heavy ? 6 : 8, t: 0, go: false, hidden: false, phase: 0, pts: [], at: 0,
      gx: x, gz: z, end: SOUTH, px: x, pz: z, tx: x, tz: z, vx: 0, vz: 0, held: 0, look: 0, list: [], trail: [[x, z]], puff: 0, burst: 1.2, rolled: 0,
      box: boxOf(u.type, 1.1), hp: u.hp, hurry: false, fell: false, gate: null, replan: 0, tries: 0, soft: false, bend: 0, wheeled: u.type === 'trike' || u.type === 'quad',
      m: { x: p.x, z: p.z + Math.max(H.back + 1 + S[2] * kIn, H.z - S[1] * kIn - 0.8), heading: SOUTH, speed: 0, yaw: 0 },
    };
    R.exit = Math.max(H.z + 1.3 + S[2] * kIn, R.fz + 0.5);
    // Wrecks left in the doorway are cleared for it.
    for (const W of hulks) if (W.b === b && W.r && W.apron) clearHulk(W);
    for (const q of remains) {
      if (q.man || !q.v || !q.v.u) continue;
      const w = q.v.obj.position;
      if (Math.abs(w.x - p.x) < H.hw + 3 && w.z - p.z > H.z - 2 && w.z - p.z < R.exit + S[1] + 2) clearHulk({ r: q, v: q.v, b });
    }
    const g = K().goalOf(u, x, z);
    R.chase = g.left > 12;
    let gx = g.x, gz = g.z;
    if (R.chase) { gx = x; gz = z; }
    // Hemmed in before the gate: turn as soon as the hull is clear of the shutter.
    if (!fits(R, p.x, p.z + R.exit, SOUTH, 0.7)) {
      let e = R.exit;
      while (e > H.z + S[2] * kIn + 0.8 && !fits(R, p.x, p.z + e, SOUTH, 0.7)) e -= 0.5;
      if (!fits(R, p.x, p.z + e, SOUTH, 0.7)) return skip('blocked');
      R.exit = e; R.tight = true;
    }
    if (gz - p.z < R.exit && Math.abs(gx - p.x) < R.fx && !R.chase) gz = p.z + R.exit + 1;
    let ok = plan(R, p.x, p.z + R.exit, gx, gz, true);
    const far = Math.hypot(gx - p.x, gz - p.z - R.exit);
    if (!R.tight && (!ok || Math.hypot(gx - R.gx, gz - R.gz) > 8) && far > 6) {
      R.tight = true;
      ok = plan(R, p.x, p.z + R.exit, gx, gz, true);
    }
    if (!ok && far > 3) return skip('blocked');
    if (Math.hypot(R.gx - p.x, R.gz - p.z - R.exit) < 2 && far > 6 && !fits(R, p.x, p.z + R.exit + 1, SOUTH)) return skip('blocked');
    ghosting(u, v, s, x, z);
    if (R.soft) for (const q of around(R, p.x, p.z + R.exit, 12, [], false)) if (q.parked && q.u.owner === u.owner && Math.abs(q.x - p.x) < H.hw + 3) askAside(R, q);
    const G = own(() => openGate(b, bv, M));
    if (R.chase || g.left > 6) { G.quick = 1.7; R.hurry = true; }
    if (G.list.length) {
      R.hidden = true; R.m.z = p.z + H.back + 0.4 + S[2] * kIn;
      stats.queued++;
    }
    G.list.push(R); R.gate = G;
    R.A = G.A;
    if (again) {
      if (again.m) Object.assign(R.m, again.m);
      G.open = Math.max(G.open, again.open || 0);
      G.ramp = Math.max(G.ramp, again.open || 0);
      R.go = !!again.go; R.phase = again.phase || 0;
      if (R.phase) { R.grow = again.grow || 0; plan(R, R.m.x, R.m.z, gx, gz, false); }
      if (R.phase && R.m.z - R.cz - S[2] > H.z + 1.3) { G.list.splice(G.list.indexOf(R), 1); R.gate = null; }
      R.hidden = !!again.hidden && !!again.m && R.hidden;
      poseGate(G);
      stats.resumed++;
    }
    s.transit = 'air'; s.fixed = true; s.mode = 2; s.settled = true; s.squeeze = 0;
    s.lane = lane0();
    v.apron = R.A.at;
    v.airRoll = R;
    v.indoors = true;
    v.hull = v.aim = R.m.heading;
    v.airRide = null;
    trips.set(u, R);
    stats.started++;
    stats.last = 'started';
    place(R);
    return R;
  }
  function clearHulk(W) {
    const r = W.r;
    if (r.airClear) return;
    const h = ghostsOf.get(W.v) || { x: W.v.obj.position.x, z: W.v.obj.position.z, hull: W.v.hull };
    ghostWrecks.push({ r: Object.assign({}, r, { airClear: false, airGhost: h }), src: r });
    r.airClear = true;
    if (!r.out || r.out > 0.7) r.out = 0.7;
  }

  // ---------- driving ----------
  function place(R) {
    const s = R.s, m = R.m, v = R.v;
    s.x = s.lx = m.x; s.z = s.lz = m.z; s.heading = m.heading; s.speed = m.speed; s.yaw = m.yaw;
    s.gx = s.tx = R.tx; s.gz = s.tz = R.tz; s.vx = R.vx; s.vz = R.vz;
    s.airFore = R.hidden ? 0 : R.phase === 0 ? Math.max(10, R.exit - (m.z - R.cz) + 8) : 8;
    s.airFore = Math.min(16, s.airFore);
    s.airHide = R.hidden;
    if (s.box) D.Crash.face(s.box, m.heading);
    v.indoors = !R.fell && Math.abs(m.x - R.cx) < R.fx && m.z - R.cz < R.fz + T.ramp * 0.6 && m.z - R.cz > -R.fz;
    R.stow = !R.fell && m.z - R.cz - R.size[2] * R.k < R.H.z + 1.5 && Math.abs(m.x - R.cx) < R.H.hw + 1;
  }
  function forget(R) {
    trips.delete(R.u);
    const s = R.s, v = R.v;
    s.transit = false; s.fixed = false; s.airFore = 0; s.airHide = false;
    v.indoors = false; v.apron = null;
    if (R.gate) { const i = R.gate.list.indexOf(R); if (i >= 0) R.gate.list.splice(i, 1); R.gate = null; }
    if (v.airRoll === R) v.airRoll = null;
  }
  function handBack(R, x, z, why) {
    const s = R.s, m = R.m, u = R.u, v = R.v;
    forget(R);
    const moving = !!(u.path && u.path.length) || !!(u.order && u.order.escort), gap = Math.hypot(x - m.x, z - m.z);
    D.FPDrive.reset(s, m.x, m.z, ((m.heading % TAU) + TAU) % TAU);
    s.gx = s.tx = s.lx = x; s.gz = s.tz = s.lz = z;
    s.speed = m.speed; s.yaw = m.yaw; s.vx = R.vx; s.vz = R.vz; s.squeeze = 0;
    s.lane = lane0();
    if (moving) { s.mode = 2; s.trip = 1; s.idle = 0; s.hold = 1; }
    else if (gap > 7) { s.mode = 1; s.hold = 0; }
    else s.since = 0;
    s.airJoin = 3;
    if (R.grow < 1) { v.airRoll = R; R.stow = false; R.hidden = false; growing.push(R); }
    if (why === 'caught') stats.caught++; else stats.arrived++;
    stats.last = why;
  }

  function giveWay(R, h, far) {
    const m = R.m, A = R.box;
    const c = Math.cos(h), n = Math.sin(h);
    for (let go = 0.5; go <= far; go += 0.8) if (sunk(A, m.x + c * go, m.z + n * go, h, R.list) > 0.08) return go;
    return Infinity;
  }
  /** A parked hull of its own side makes room. */
  function askAside(R, o) {
    const s = o.s, m = R.m, c = Math.cos(m.heading), n = Math.sin(m.heading);
    if (s.airAside > 0 || (s.airTried || 0) > clock) return;
    s.airTried = clock + 0.5;
    const side = (o.x - m.x) * -n + (o.z - m.z) * c >= 0 ? 1 : -1;
    for (const k of [side, -side]) for (const d of [6, 8, 10]) {
      const x = o.x - n * k * d, z = o.z + c * k * d;
      if (Math.abs(x - R.cx) < R.fx + 2 && z - R.cz < R.fz + 2 && z - R.cz > -R.fz - 2) continue;
      if (!free(x, z) || !free(x + 2, z) || !free(x - 2, z) || !free(x, z + 2) || !free(x, z - 2)) continue;
      const list = around({ u: o.u }, x, z, 15, [], false);
      if (sunk(boxOf(o.u.type, 1.1), x, z, s.heading, list) > 0.1) continue;
      if (list.some((q) => q.s && q.s.airAside > 0 && Math.hypot(q.s.airX - x, q.s.airZ - z) < 6)) continue;
      s.airGo = true; s.airAside = 5; s.airX = x; s.airZ = z; s.airFrom = o.u.x * 10; s.airFromZ = o.u.y * 10;
      stats.yielded++;
      return;
    }
  }

  function drive(R, x, z, dt, o) {
    const u = R.u, m = R.m, S = R.size, H = R.H;
    if (Math.hypot(x - R.tx, z - R.tz) > 25) { forget(R); D.FPDrive.reset(R.s, x, z, m.heading); R.s.lane = null; stats.dropped++; stats.last = 'moved'; return false; }
    if (!(dt > 0)) { place(R); return true; }
    const kv = 1 - Math.exp(-5 * dt);
    R.vx += ((x - R.tx) / dt - R.vx) * kv; R.vz += ((z - R.tz) / dt - R.vz) * kv;
    R.tx = x; R.tz = z; R.t += dt;
    R.top = Math.max(3, o.top || R.top);
    const last = R.trail[R.trail.length - 1];
    if (Math.hypot(x - last[0], z - last[1]) > 2.5) { R.trail.push([x, z]); if (R.trail.length > 80) R.trail.shift(); }
    const moving = !!o.travel && (o.left > 8 || Math.hypot(R.vx, R.vz) > 1);
    if (moving && o.left > 12) R.chase = true;
    if (!moving && R.chase && Math.hypot(R.vx, R.vz) < 0.5) { R.chase = false; R.replan = 0; R.px = 1e9; }
    if (R.chase || u.hp < R.hp || R.fell) { R.hurry = true; if (R.gate) R.gate.quick = Math.max(R.gate.quick, 1.7); }
    R.hp = u.hp;
    const gap = Math.hypot(x - m.x, z - m.z);
    stats.lag = Math.max(stats.lag, gap);
    if ((R.look -= dt) <= 0) { R.look = 0.1; around(R, m.x, m.z, 24, R.list, false); }
    else for (const q of R.list) if (q.s) { q.x = q.s.x; q.z = q.s.z; q.sp = q.s.speed; q.b.c = Math.cos(q.s.heading); q.b.s = Math.sin(q.s.heading); }

    const G = R.gate;
    if (R.hidden) {
      const i = G ? G.list.indexOf(R) : 0, lead = i > 0 ? G.list[i - 1] : null;
      if (!lead || (!lead.hidden && lead.m.z - lead.size[2] * lead.k > m.z + S[1] * R.k + 1.5)) {
        if (!hulks.some((W) => W.b === R.b && W.apron && W.r && W.r.sink < 0.6)) { R.hidden = false; R.emerge = 0; R.look = 0; }
      }
      if (R.hidden) { place(R); return true; }
    }
    if (R.emerge != null && R.emerge < 1) R.emerge = Math.min(1, R.emerge + dt * 3);
    if (!R.go) {
      if (!G || G.lift >= Math.min(H.h - 0.2, S[3] * R.k + 0.25)) R.go = true;
      else { fumes(R, dt); place(R); return true; }
    }
    R.rolled += dt;
    const lz = m.z - R.cz;
    if (G && (lz - S[2] * R.k > H.z + 1.3 || R.phase > 0)) { const i = G.list.indexOf(R); if (i >= 0) G.list.splice(i, 1); R.gate = null; }
    if (lz - S[2] * R.k > H.z + 1.4 || R.phase > 0) R.grow = Math.min(1, R.grow + dt / T.grow);

    let want = SOUTH, speed = R.pace, left = 0, done = false;
    const catchUp = Math.min(R.top * 1.7 + 4, R.top + 4 + gap * 0.35);
    if (R.phase === 0) {
      left = R.exit - lz;
      if (R.hurry) speed = Math.max(speed, Math.min(catchUp, R.wheeled ? 16 : 11));
      if (R.fell) speed = Math.max(speed, 14);
      if (left <= 0) { R.phase = 1; R.replan = 0; }
    }
    if (R.phase === 1) {
      R.replan -= dt;
      if (R.chase) {
        if (R.replan <= 0 && R.detour > 0) R.replan = 0.3;
        else if (R.replan <= 0) {
          R.replan = 0.6;
          let tx = x, tz = z, pick = -1;
          for (let i = R.trail.length - 1; i >= 0; i--) {
            const q = R.trail[i];
            if (clearLine(R, m.x, m.z, q[0], q[1])) { pick = i; break; }
          }
          if (pick === R.trail.length - 1) {
            const k = clamp(1 - gap / 25, 0.3, 1) * 0.4;
            tx = x + R.vx * k; tz = z + R.vz * k;
            if (!clearLine(R, m.x, m.z, tx, tz)) { tx = x; tz = z; }
            R.pts = [[tx, tz]]; R.at = 0; R.direct = true;
          } else {
            if (pick >= 0) { tx = R.trail[pick][0]; tz = R.trail[pick][1]; R.pts = R.trail.slice(pick); R.at = 0; }
            else { plan(R, m.x, m.z, x, z, false); stats.replans++; }
            R.direct = false;
          }
        } else if (R.direct) {
          const k = clamp(1 - gap / 25, 0.3, 1) * 0.4;
          R.pts[0][0] = x + R.vx * k; R.pts[0][1] = z + R.vz * k;
          if (!clearLine(R, m.x, m.z, R.pts[0][0], R.pts[0][1])) { R.pts[0][0] = x; R.pts[0][1] = z; R.replan = Math.min(R.replan, 0.15); }
        }
        if (R.detour > 0) R.detour -= dt;
        speed = catchUp;
        if (gap < 3.5 || (gap < 6 && Math.abs(diff(m.heading, Math.atan2(R.vz, R.vx))) < 0.35)) { handBack(R, x, z, 'caught'); return true; }
      } else {
        const g = K().goalOf(u, x, z);
        let gx = g.x, gz = g.z;
        if (!R.fell && gz - R.cz < R.exit && Math.abs(gx - R.cx) < R.fx && gz - R.cz > -R.fz) gz = R.cz + R.exit + 1;
        if (R.replan <= 0 && Math.hypot(gx - R.px, gz - R.pz) > 3) { R.replan = 0.6; plan(R, m.x, m.z, gx, gz, false); stats.replans++; }
        if (R.hurry) speed = Math.max(speed, Math.min(catchUp, 12));
      }
      while (R.at < R.pts.length - 1 && Math.hypot(R.pts[R.at][0] - m.x, R.pts[R.at][1] - m.z) < 3.5) R.at++;
      const p = R.pts[R.at];
      if (!p) done = true;
      else {
        const dx = p[0] - m.x, dz = p[1] - m.z, d = Math.hypot(dx, dz), err = diff(m.heading, Math.atan2(dz, dx)), off = Math.abs(err);
        const end = !R.chase && R.at === R.pts.length - 1;
        want = d > 0.3 ? m.heading + err : m.heading;
        left = d;
        for (let i = R.at; i < R.pts.length - 1; i++) left += Math.hypot(R.pts[i + 1][0] - R.pts[i][0], R.pts[i + 1][1] - R.pts[i][1]);
        if (end && (d < 0.5 || (d < 3 && off > 1.2) || (d < 1.2 && off > 0.8))) done = true;
        if (end && d < 4) want = m.heading + err * clamp((d - 0.8) / 3, 0, 1);
        // Feel along the corner of a wall rather than press against it.
        if (!fits(R, m.x + Math.cos(want) * 2, m.z + Math.sin(want) * 2, want, 0.9)) {
          for (const a of [0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.3, -1.3]) {
            const h = want + a;
            if (fits(R, m.x + Math.cos(h) * 2, m.z + Math.sin(h) * 2, h, 0.9)) { want = h; break; }
          }
        }
        speed *= clamp((1.35 - Math.abs(diff(m.heading, want))) / 0.9, 0, 1);
        if (off > 0.3) speed = Math.min(speed, Math.max(3.5, R.hand.turn * 5));
        if (!R.chase) speed = Math.min(speed, Math.sqrt(2 * 5 * left) + 0.3);
      }
    }
    if (done) {
      m.speed = approach(m.speed, 0, 14 * dt); m.yaw = approach(m.yaw, 0, 6 * dt);
      const nx = m.x + Math.cos(m.heading) * m.speed * dt, nz = m.z + Math.sin(m.heading) * m.speed * dt;
      if (fits(R, nx, nz, m.heading) && sunk(R.box, nx, nz, m.heading, R.list) < 0.1) { m.x = nx; m.z = nz; }
      if (m.speed < 0.1) { m.speed = 0; handBack(R, x, z, 'arrived'); return true; }
      place(R);
      return true;
    }

    // Keep off other hulls.
    let cap = Infinity;
    if (R.list.length) {
      const far = Math.min(left + 1, 5 + m.speed * 0.5), go = giveWay(R, m.heading, Math.max(2, far));
      if (go < Infinity) {
        cap = Math.max(0, (go - 1.2) * 1.8);
        if (R.phase === 1) {
          let best = 0, bk = go;
          for (const a of [0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
            const h = want + a, k = Math.min(far, giveWay(R, h, far)) - Math.abs(a) * 1.5;
            if (k > bk + 1 && fits(R, m.x + Math.cos(h) * 2.5, m.z + Math.sin(h) * 2.5, h)) { bk = k; best = a; }
          }
          if (best) { want += best; cap = Math.max(cap, Math.min(4, Math.max(0, (giveWay(R, m.heading, 4) - 1) * 2))); }
        }
        for (const q of R.list) if (q.parked && q.u.owner === u.owner && Math.hypot(q.x - m.x, q.z - m.z) < 14) askAside(R, q);
      }
    }
    if (hulks.length && R.phase === 0) for (const W of hulks) if (W.b === R.b && W.r && W.apron && W.r.sink < 0.6) cap = 0;
    if (R.phase === 0 && R.list.length && cap < 1 && lz + S[1] < H.z + 2) cap = 0;
    cap = Math.min(cap, menAhead(R, dt));
    R.held = cap < 0.8 ? R.held + dt : Math.max(0, R.held - dt);
    if (R.phase === 1 && R.held > 1) {
      if (!R.chase && Math.hypot(R.gx - m.x, R.gz - m.z) < 9) { m.speed = 0; handBack(R, x, z, 'arrived'); return true; }
      if (R.held > 1.2 && R.replan <= 0.3) {
        R.replan = 1.2; stats.replans++;
        const list = around(R, m.x, m.z, 70, [], false), r = route(R, m.x, m.z, x, z, list, R.tries++ > 1);
        R.pts = r.pts; R.at = 0; R.direct = false;
        if (r.pts.length) { const e = r.pts[r.pts.length - 1]; R.gx = e[0]; R.gz = e[1]; }
        else if (!R.chase) { m.speed = 0; handBack(R, x, z, 'arrived'); return true; }
      }
      if (R.held > 8) { m.speed = 0; handBack(R, x, z, 'arrived'); return true; }
    }
    if (R.phase === 0 && R.held > 10) { R.phase = 1; R.replan = 0; R.px = 1e9; }
    if (R.phase === 0 && R.held > 3) {
      for (const q of R.list) if (q.wreck && !q.wreck.airClear && Math.hypot(q.x - m.x, q.z - m.z) < 14) clearHulk({ r: q.wreck, v: q.wreck.v, b: R.b });
      if (lz - S[2] * R.k > H.z + 1.3) { R.phase = 1; R.replan = 0; R.px = 1e9; }
    }

    const turn = R.hand.turn * (R.hurry ? 1.1 : 0.85);
    const yaw = clamp(diff(m.heading, want) * 3, -turn, turn);
    m.yaw = approach(m.yaw, yaw, turn * 5 * dt);
    const h1 = m.heading + m.yaw * dt;
    const before = R.list.length ? sunk(R.box, m.x, m.z, m.heading, R.list) : 0, fitted = fits(R, m.x, m.z, m.heading);
    if (R.phase === 1) {
      if ((fitted && !fits(R, m.x, m.z, h1)) || (R.list.length && sunk(R.box, m.x, m.z, h1, R.list) > Math.max(0.2, before + 0.01))) m.yaw = 0;
      else m.heading = h1;
    } else m.yaw = 0;
    const target = Math.min(speed, cap);
    m.speed = approach(m.speed, target, (target > m.speed ? R.accel * (R.fell ? 3.5 : R.hurry ? 2.2 : 1) : cap < 2 ? 20 : 9) * dt);
    const nx = m.x + Math.cos(m.heading) * m.speed * dt, nz = m.z + Math.sin(m.heading) * m.speed * dt;
    const after = R.list.length ? sunk(R.box, nx, nz, m.heading, R.list) : 0;
    if (after > Math.max(0.25, before + 0.001) || (R.phase === 1 && fitted && !fits(R, nx, nz, m.heading))) {
      m.speed = 0;
      if (R.phase === 1 && after <= 0.25) {
        R.wall = (R.wall || 0) + dt;
        if (R.wall > 0.3) {
          R.wall = 0; R.replan = 0.6; R.direct = false; stats.replans++;
          if (R.chase) {
            const q = R.trail[Math.min(R.trail.length - 1, R.trail.findIndex((e) => Math.hypot(e[0] - m.x, e[1] - m.z) < 40) + 8)];
            const e = q && Math.hypot(x - m.x, z - m.z) > 45 ? q : [x, z];
            plan(R, m.x, m.z, e[0], e[1], false); R.detour = 1.5;
          } else plan(R, m.x, m.z, R.px === 1e9 ? x : R.px, R.px === 1e9 ? z : R.pz, false);
        }
      }
    } else { m.x = nx; m.z = nz; }
    if (after > stats.overlap) stats.overlap = after;
    if (R.phase === 1 && R.t > T.longest && (gap < 40 || R.t > T.longest + 10)) { handBack(R, x, z, 'caught'); return true; }
    fumes(R, dt);
    place(R);
    return true;
  }
  function clearLine(R, ax, az, bx, bz) {
    const l = Math.hypot(bx - ax, bz - az), n = Math.ceil(l / 2.5), h = Math.atan2(bz - az, bx - ax);
    for (let i = 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
      if (!fits(R, x, z, h, 0.95)) return false;
      if (R.list.length && i * 2.5 < 20 && sunk(R.box, x, z, h, R.list) > 0.2) return false;
    }
    return true;
  }
  /** Wait a moment for men still in the way. */
  function menAhead(R, dt) {
    const B = D.AirBerth;
    if (!B || !B.kit || !B.live() || R.men > 1.5) return Infinity;
    const m = R.m, c = Math.cos(m.heading), n = Math.sin(m.heading), nose = R.size[1] * R.k;
    const men = B.kit.folk(null, m.x + c * (nose + 1), m.z + n * (nose + 1), 4);
    let cap = Infinity;
    for (let i = 0; i < men.length; i++) {
      const q = men[i], dx = q.nx - m.x, dz = q.nz - m.z, f = dx * c + dz * n, w = Math.abs(dz * c - dx * n);
      if (f > 0 && f < nose + 2.5 && w < R.size[0] * R.k + 0.3) cap = Math.min(cap, Math.max(0.5, (f - nose) * 2));
    }
    if (cap < 2) R.men = (R.men || 0) + dt;
    return cap;
  }
  function fumes(R, dt) {
    const fx = C.fx, e = R.v.info && R.v.info.exhaust;
    if (!fx || !fx.exhaust || !e || api.hush) return;
    if (R.go) R.burst -= dt;
    if ((R.puff -= dt) > 0) return;
    const hard = R.go && R.burst > 0;
    R.puff = (hard ? 0.12 : R.go ? 0.28 : 0.4) + ownRandom() * 0.1;
    if (R.rolled > 6 && !R.chase) return;
    const m = R.m, c = Math.cos(m.heading), n = Math.sin(m.heading), k = R.v.obj.scale.x || 1;
    const x = m.x - n * e[0] * k - c * e[2] * k, z = m.z + c * e[0] * k - n * e[2] * k;
    if (!R.fell && z - R.cz < R.H.z + 0.3 && Math.abs(x - R.cx) < R.H.hw) {
      // From inside it drifts out under the shutter.
      if (R.gate && R.gate.lift < 1.5) return;
      own(() => puff(fx, x, R.A.at(x, z) + Math.min(e[1], R.H.clear - 1), R.cz + R.H.z + 0.8, 0, 3, 0.8));
    } else own(() => puff(fx, x, R.A.at(x, z) + e[1] * k, z, c * m.speed, n * m.speed, hard ? 1.4 : 0.9));
    stats.puffs++;
  }
  const puff = (fx, x, y, z, vx, vz, k) => (fx.airExhaust || fx.exhaust)(x, y, z, vx, vz, k);

  // ---------- what the inset sees ----------
  function ghosting(u, v, s, x, z) {
    if (!D.AirTraffic || !D.AirTraffic.twin) return;
    if (!twin) {
      twin = D.AirTraffic.twin();
      for (const w of C.units.values()) {
        if (!w.drive || !w.u || w === v || trips.has(w.u)) continue;
        const g = Object.assign({}, w.drive, { trail: (w.drive.trail || []).slice(), near: null, way: null, by: null });
        if (w.drive.box) g.box = Object.assign({}, w.drive.box);
        if (w.drive.lane) g.lane = Object.assign({}, w.drive.lane, { near: [], ahead: { x: 0, z: 0 } });
        delete g.airJoin; delete g.airAside; delete g.airGo;
        ghosts.set(w.u, { drive: g, hull: w.hull, aim: w.aim, v: w, u: w.u, aimIn: w.aimIn || 0, aimAt: w.aimAt, o: Object.assign({}, w.driveOpts), flag: w.flag, cramped: !!(w.driveOpts && w.driveOpts.cramped) });
      }
      crowdIn = 0;
      ghostFrame();
    }
    ghosts.set(u, { drive: D.FPDrive.create(x, z, v.hull), hull: v.hull, aim: v.aim, v, u, aimIn: v.aimIn || 0, aimAt: v.aimAt || null, o: Object.assign({}, v.driveOpts), flag: v.flag, cramped: false });
  }
  function ghostFrame() {
    for (const [u, g] of ghosts) {
      const v = C.units.get(u.id);
      if (v === g.v && v.drive) {
        if (trips.has(u) && C.sees && !C.sees(u.x * 10, u.y * 10, 40)) { g.away = true; D.FPDrive.reset(g.drive, u.x * 10, u.y * 10, g.hull); g.drive.lane = null; }
        else g.away = false;
        continue;
      }
      if (v === g.v || u.hp > 0) { ghosts.delete(u); continue; }
      ghostsOf.set(g.v, { x: g.drive.x, z: g.drive.z, hull: g.hull });
      ghosts.delete(u);
    }
    for (const v of C.units.values()) {
      if (!v.drive || !v.u || ghosts.has(v.u) || trips.has(v.u) || pending.has(v.u)) continue;
      const g = Object.assign({}, v.drive, { trail: (v.drive.trail || []).slice(), near: null, way: null, by: null });
      if (v.drive.box) g.box = Object.assign({}, v.drive.box);
      if (v.drive.lane) g.lane = Object.assign({}, v.drive.lane, { near: [], ahead: { x: 0, z: 0 } });
      ghosts.set(v.u, { drive: g, hull: v.hull, aim: v.aim, v, u: v.u, aimIn: v.aimIn || 0, aimAt: v.aimAt, o: Object.assign({}, v.driveOpts), flag: v.flag, cramped: !!(v.driveOpts && v.driveOpts.cramped) });
    }
    const list = [];
    for (const r of remains) if (!r.airClear) list.push(r);
    for (const w of ghostWrecks) list.push(w.r);
    twin.frame(C.game, ghosts, list);
    if ((crowdIn -= C.dt) > 0) return;
    crowdIn = 0.3;
    const parked = [];
    for (const g of ghosts.values()) { g.cramped = false; if (!g.drive.mode && !g.away) parked.push(g); }
    for (let i = 0; i < parked.length; i++) for (let j = i + 1; j < parked.length; j++) {
      const a = parked[i], b = parked[j];
      if (Math.hypot(a.drive.x - b.drive.x, a.drive.z - b.drive.z) < ((a.v.info.len || 6) + (b.v.info.len || 6)) / 2) a.cramped = b.cramped = true;
    }
  }
  function ghostStep(g, x, z, dt, o) {
    const u = g.u, v = g.v, s = g.drive, F = D.FPFrame, w = D.config.units[u.type].weapon, parts = v.parts || {};
    let aim = null;
    if (w) {
      if ((g.aimIn -= dt) <= 0) {
        g.aimIn = 0.2 + ownRandom() * 0.1; g.aimAt = null;
        if (u.order && u.order.type === 'attack-ground') { if (u.order.x != null) g.aimAt = { x: u.order.x, y: u.order.y }; }
        else if (D.Combat.resolveTarget) g.aimAt = D.Combat.resolveTarget(C.game, u) || null;
      }
      const e = g.aimAt;
      if (e && !(e.hp != null && e.hp <= 0)) {
        const c = e.tileW != null ? D.Entities.buildingCenter(e) : e;
        if (D.Combat.inWeaponRange(w, Math.hypot(c.x - u.x, c.y - u.y))) {
          const ev = e.id != null ? C.units.get(e.id) || C.buildings.get(e.id) : null;
          const tx = ev && ev.obj.visible ? ev.obj.position.x : c.x * 10, tz = ev && ev.obj.visible ? ev.obj.position.z : c.y * 10;
          aim = Math.atan2(tz - s.z, tx - s.x);
        }
      }
    }
    const stuck = D.Combat.isImmobile && D.Combat.isImmobile(u);
    if (stuck && D.FPDrive.halt(s, dt, x, z)) { if (parts.turret) g.aim = F.turnToward(g.aim, aim != null ? aim : g.hull, 4 * dt); return; }
    const q = g.o;
    q.top = o.top; q.free = o.free; q.avoid = null; q.wrecks = null; q.crowd = null; q.cramped = g.cramped;
    D.FPDrive.route(q, u, null);
    q.face = null;
    if (stuck) { q.travel = false; q.cramped = false; }
    else if (!parts.turret || parts.fixed) q.face = aim != null ? aim : u.order && u.order.type === 'follow' ? u.facing : null;
    own(() => twin.step(u, s, x, z, dt, q));
    g.hull = s.heading;
    g.aim = parts.turret ? F.turnToward(g.aim, aim != null ? aim : g.hull, 4 * dt) : g.hull;
    if (v.airRide && v.airRide.on && !trips.has(u)) g.aim = v.aim;
    const w2 = C.breeze;
    if (w2 && parts.mounts) {
      const c = Math.cos(g.hull), n = Math.sin(g.hull), k = Math.abs(s.speed) * 0.6 * (s.speed < 0 ? -1 : 1);
      const to = F.facingFromDir(w2.x - c * k, w2.z - n * k);
      g.flag = g.flag != null ? F.turnToward(g.flag, to, 5 * dt) : to;
    }
  }

  // ---------- each frame ----------
  function frame(game, units, left) {
    if (!C) return;
    if (api.off) { if (trips.size || gates.size || hulks.length || twin) clear(); mark = D.Entities.peekNextId(); return; }
    if (!usable()) return;
    try {
      listen();
      remains = left || [];
      const next = D.Entities.peekNextId(), dt = C.dt;
      if (next < mark) mark = next;
      if (next !== mark) {
        const L = game.units;
        for (let i = L.length - 1; i >= 0; i--) {
          const u = L[i];
          if (u.id < mark) continue;
          if (isVehicle(u) && !u.pilot && !pending.has(u)) pending.set(u, clock);
        }
        mark = next;
      }
      if (pending.size) for (const [u, t] of pending) {
        if (u.hp <= 0 || u.pilot) { const v = C.units.get(u.id); if (v && v.airRoll && v.airRoll === resume.get(u)) v.airRoll = null; pending.delete(u); resume.delete(u); continue; }
        if (clock - t > (resume.has(u) ? 1.5 : 0.5)) {
          const v = C.units.get(u.id);
          if (v && v.airRoll && v.airRoll === resume.get(u)) { v.airRoll = null; if (v.drive) { D.FPDrive.reset(v.drive, u.x * 10, u.y * 10, v.drive.heading); v.drive.lane = null; } }
          pending.delete(u); resume.delete(u);
          if (makerOf(u) && D.FPRollout.SIZE[u.type]) { stats.builds++; skip('outOfView'); }
        }
      }
      if (!trips.size && !gates.size && !hulks.length && !growing.length && !fallen.length && !twin && !ghostWrecks.length) { stats.ms = stats.draws = 0; return; }
      const t0 = performance.now();
      for (const R of trips.values()) {
        const u = R.u, v = R.v;
        if (u.hp <= 0 || C.units.get(u.id) !== v) { if (u.hp <= 0) { if (C.units.get(u.id) !== v || (R.dying = (R.dying || 0) + 1) > 3) gone(v); } else { forget(R); stats.dropped++; stats.last = 'removed'; } continue; }
        if (u.pilot || v.drive !== R.s || v.aloft) { forget(R); stats.dropped++; stats.last = v.drive ? 'lost' : 'outOfView'; }
      }
      for (let i = hulks.length - 1; i >= 0; i--) {
        const W = hulks[i];
        if (!W.r) W.r = remains.find((r) => r.v === W.v) || null;
        if (W.soon && W.r) { W.soon = false; clearHulk(W); }
        if (!W.r && (W.wait = (W.wait || 0) + 1) < 4) continue;
        if (!W.r || !remains.includes(W.r)) { W.v.airRoll = null; W.v.apron = null; hulks.splice(i, 1); continue; }
        if (W.A.k < 1 || W.fell) {
          W.A.k = approach(W.A.k, 0, dt); W.r.y = W.A.at(W.v.obj.position.x, W.v.obj.position.z) - W.v.info.height * 0.12;
          const H = W.v.obj.crowd && W.v.obj.crowd.airHulk;
          if (H) { H.y0 = W.r.y; H.y = W.r.y + W.v.info.height * 0.12; }
        }
      }
      for (let i = growing.length - 1; i >= 0; i--) {
        const R = growing[i];
        R.grow = Math.min(1, R.grow + dt / T.grow);
        if (R.grow >= 1 || R.v.drive !== R.s) { if (R.v.airRoll === R) R.v.airRoll = null; growing.splice(i, 1); }
      }
      for (const G of gates.values()) {
        if (G.b.hp <= 0 || C.buildings.get(G.b.id) !== G.v || !G.v.airRoof) { fall(G.v); continue; }
        stepGate(G, dt);
      }
      for (let i = fallen.length - 1; i >= 0; i--) {
        const G = fallen[i];
        G.t2 = (G.t2 || 0) + dt;
        if (G.t2 > 0.9) { fallen.splice(i, 1); shutFallen(G); }
      }
      for (const R of trips.values()) if (R.fell) R.A.k = approach(R.A.k, 0, dt * 1.5);
      stats.draws = 0;
      for (const G of gates.values()) if (G.grp.visible) stats.draws += 1 + (G.inner.visible ? 1 : 0) + (G.spill.visible ? 1 : 0);
      for (let i = ghostWrecks.length - 1; i >= 0; i--) {
        const r = ghostWrecks[i].r;
        r.age += dt; r.left -= dt;
        if (r.left < 2 && !r.out) r.out = 2;
        if (r.out) r.sink += dt / r.out;
        if (r.sink >= 1) ghostWrecks.splice(i, 1);
      }
      if (twin) {
        ghostFrame();
        if (!trips.size && !gates.size) {
          let same = true;
          for (const g of ghosts.values()) if (Math.hypot(g.drive.x - g.v.drive.x, g.drive.z - g.v.drive.z) > 0.6 || Math.abs(diff(g.hull, g.v.hull)) > 0.15) { same = false; break; }
          if (same) { twin = null; ghosts.clear(); }
        }
      }
      stats.ms = performance.now() - t0;
      stats.peak = Math.max(stats.peak, stats.ms);
    } catch (e) { fail(e); }
  }

  /** True when the hull was moved here. */
  function step(u, s, x, z, dt, o) {
    if (!C || api.off || api.broken) return false;
    if (!pending.size && !trips.size && !twin && !s.airAside && !s.airJoin) return false;
    try {
      let R = trips.get(u);
      if (!R && pending.has(u) && resume.has(u) && !C.buildings.has(resume.get(u).b.id) && clock - pending.get(u) < 0.4) {
        // The view of its factory is made after units have moved.
        const r = resume.get(u), v = C.units.get(u.id);
        if (v && r.m && !r.held) { s.x = s.lx = r.m.x; s.z = s.lz = r.m.z; s.heading = r.m.heading; v.hull = v.aim = r.m.heading; v.airRoll = r; return true; }
        if (v) { v.airRoll = r; r.hidden = true; return true; }
      }
      if (!R && pending.has(u)) {
        pending.delete(u);
        const v = C.units.get(u.id), again = resume.get(u);
        resume.delete(u);
        if (v && again && v.airRoll === again) {
          v.airRoll = null;
          if (s.transit !== 'air') { D.FPDrive.reset(s, x, z, s.heading); s.lane = null; }
        }
        if (v && v.drive === s && (!s.lane || again)) {
          const t0 = performance.now();
          R = start(u, v, s, x, z, o, again);
          stats.ms += performance.now() - t0;
          if (R && again && again.age) for (let i = 0; i < again.age * 20 && trips.has(u); i++) {
            if (R.gate) stepGate(R.gate, 0.05);
            drive(R, x, z, 0.05, o);
          }
          if (R && !trips.has(u)) R = null;
          if (R) { v.hull = v.aim = R.m.heading; if (twin) ghostStep(ghosts.get(u), x, z, dt, o); return true; }
        } else if (makerOf(u) && D.FPRollout.SIZE[u.type]) { stats.builds++; skip('late'); }
      }
      if (twin) { const g = ghosts.get(u); if (g && !g.away) ghostStep(g, x, z, dt, o); }
      if (!R) {
        if (s.airJoin > 0) s.airJoin -= dt;
        return false;
      }
      const t0 = performance.now();
      const x0 = R.m.x, z0 = R.m.z, h0 = R.m.heading, v0 = R.m.speed, hid = R.hidden, out = drive(R, x, z, dt, o);
      if (out && !hid && dt > 0) {
        const dx = R.s.x - x0, dz = R.s.z - z0, d = Math.hypot(dx, dz);
        if (d > Math.max(R.top * 1.7 + 6, v0) * dt + 0.05 || Math.abs(diff(h0, R.s.heading)) > 0.2) stats.jumps++;
        if (d > 1e-4) stats.slip = Math.max(stats.slip, Math.abs(dz * Math.cos(R.m.heading) - dx * Math.sin(R.m.heading)));
        if (R.phase === 1 && !fits(R, R.s.x, R.s.z, R.s.heading, 0.7)) stats.clip++;
      }
      stats.ms += performance.now() - t0;
      return out;
    } catch (e) { fail(e); return false; }
  }

  // ---------- losses ----------
  function gone(v) {
    try {
      const R = v.u && trips.get(v.u);
      if (R && v.u.hp > 0) { forget(R); stats.dropped++; stats.last = 'removed'; return; }
      if (twin && v.u) {
        const g = ghosts.get(v.u);
        if (g) { ghostsOf.set(v, { x: g.drive.x, z: g.drive.z, hull: g.hull }); ghosts.delete(v.u); }
      }
      if (!R || R.v !== v) return;
      const m = R.m, lz = m.z - R.cz, S = R.size;
      forget(R);
      stats.wrecked++;
      stats.last = 'wrecked';
      if (R.hidden) { R.dead = true; v.airRoll = R; hulks.push({ b: R.b, v, r: null, A: R.A, under: false, inside: false, apron: false, floor: 0, fell: false, R, soon: true }); return; }
      R.stow = false; R.dead = true;
      v.airRoll = R;
      v.apron = R.A.at;
      const under = !R.fell && lz - S[2] * R.k < R.H.z + 1.3 && lz + S[1] * R.k > R.H.z - 0.5 && Math.abs(m.x - R.cx) < R.H.hw;
      const inside = !R.fell && lz + S[1] * R.k < R.H.z + 1.3 && Math.abs(m.x - R.cx) < R.H.hw;
      const apron0 = !R.fell && onApron(R);
      const need = clamp((S[3] * R.k + 0.3) / (R.H.h - 0.12), 0, 1);
      let floor = 0;
      if (under || inside) { while (floor < 1 && floor * floor * (3 - 2 * floor) < need) floor += 0.02; floor = Math.min(1, floor); }
      const W = { b: R.b, v, r: null, A: R.A, under, inside, apron: apron0, floor, fell: R.fell, R };
      R.under = under || inside;
      hulks.push(W);
      if (apron0 && trips.size) for (const q of trips.values()) if (q.b === R.b && q.phase === 0) W.soon = true;
    } catch (e) { fail(e); }
  }
  function fall(v) {
    if (!C) return;
    try {
      for (const G of gates.values()) if (G.v === v) {
        if (G.list.length && G.open > 0.5 && v.airRoof && v.airRoof.on) {
          // The doorway stays open while hulls get out of the falling factory.
          closeGate(G);
          fallen.push(G);
        } else closeGate(G);
      }
      for (const R of trips.values()) {
        if (R.bv !== v || R.fell) continue;
        R.fell = true; R.go = true; R.hurry = true; R.replan = 0; R.px = 1e9;
        if (R.hidden) {
          // Those waiting behind come out after the one before them.
          R.hidden = false; R.emerge = 0;
          let k = 0;
          for (const q of trips.values()) if (q !== R && q.bv === v && !q.hidden && Math.hypot(q.m.x - R.m.x, q.m.z - R.m.z) < 6) k++;
          if (k) R.m.x = R.cx + (k % 2 ? 1 : -1) * (R.size[0] * 2 + 1);
        }
        stats.escaped++;
        place(R);
      }
      for (const W of hulks) if (W.R.bv === v) { W.fell = true; W.under = W.inside = W.apron = false; W.R.under = false; }
    } catch (e) { fail(e); }
  }

  /** After the factory began to fall: the doorway stays open a moment. */
  function fell(v, down) {
    for (let i = fallen.length - 1; i >= 0; i--) {
      const G = fallen[i];
      if (G.v !== v || G.shown) continue;
      if (!down) { fallen.splice(i, 1); continue; }
      G.shown = [];
      for (const s of G.swaps) if (s.e.o.geometry === s.was && !s.e.extra) { s.e.o.geometry = s.now; G.shown.push(s); }
    }
  }
  function shutFallen(G) {
    for (const s of G.shown || []) if (s.e.o.geometry === s.now) s.e.o.geometry = s.was;
  }

  function clear() {
    for (const R of [...trips.values()]) {
      const v = R.v, s = R.s, g = ghosts.get(R.u);
      forget(R);
      if (v.drive === s) {
        if (g) { D.FPDrive.reset(s, g.drive.x, g.drive.z, g.hull); v.hull = g.hull; v.aim = g.aim; }
        else v.drive = null;
        s.lane = null;
      }
    }
    for (const R of growing) if (R.v.airRoll === R) R.v.airRoll = null;
    if (C) for (const u of pending.keys()) { const v = C.units.get(u.id); if (v && v.airRoll && v.airRoll === resume.get(u)) v.airRoll = null; }
    growing.length = 0;
    for (const G of [...gates.values()]) closeGate(G);
    for (const G of fallen) shutFallen(G);
    fallen.length = 0;
    for (const W of hulks) {
      const g = ghostsOf.get(W.v);
      W.v.airRoll = null; W.v.apron = null;
      if (g && C) {
        W.v.obj.position.x = g.x; W.v.obj.position.z = g.z; W.v.obj.rotation.y = D.FPFrame.yaw(g.hull); W.v.hull = g.hull;
        if (W.r) W.r.y = C.ground(g.x, g.z) - W.v.info.height * 0.12;
        if (W.v.obj.crowd && W.v.obj.crowd.airHulk) W.v.obj.crowd.airHulk = null;
      }
    }
    hulks.length = 0;
    if (C) for (const v of C.units.values()) if (v.drive) { delete v.drive.airJoin; delete v.drive.airAside; delete v.drive.airGo; }
    for (const r of remains) delete r.airClear;
    pending.clear(); ghosts.clear(); ghostsOf.clear(); ghostWrecks.length = 0; twin = null;
    stats.draws = stats.ms = 0;
  }

  const api = (D.AirRollout = {
    off: false, hush: false, broken: false, T, chores, ready, frame, step, gone, fall, fell,
    prepare(three, b, v, ms) { THREE = three; return prepare(b, v, ms == null ? Infinity : ms); },
    /** ctx: { game, camera, units, buildings, ground, fx }. */
    enter(three, ctx) {
      THREE = three;
      clear();
      C = Object.assign({ dt: 0 }, ctx);
      api.broken = false;
      listen();
      if (D.FPRollout && K()) K().init(three);
      mark = D.Entities.peekNextId();
      const t = now(C.game);
      for (const u of C.game.units) {
        const r = resume.get(u);
        if (r) {
          if (r.game === C.game && t - r.at < 3) { pending.set(u, clock); continue; }
          resume.delete(u);
        }
        const k = born.get(u);
        if (k && k.game === C.game && t - k.t < T.resume * 0.6 && t >= k.t && u.hp > 0 && !k.done) {
          resume.set(u, { b: k.b, age: t - k.t, kIn: 1, grow: 0 });
          pending.set(u, clock);
        }
      }
      fresh = 0;
    },
    begin(dt) { if (!C) return; C.dt = clamp(dt || 0, 0, 0.1); clock += C.dt; fresh++; },
    /** Before the tank view lets go of its hulls. */
    note(game) {
      if (api.off || !K() || !K().trips) return;
      for (const r of K().trips()) {
        const H = K().hallOf(D.FPModels.layout(D.FPModels.building(r.b.type, r.b.owner, r.b.tileW, r.b.tileH)));
        const phase = r.m.free ? 1 : 0;
        resume.set(r.u, { b: r.b, m: { x: r.m.x, z: r.m.z, heading: r.m.heading, speed: r.m.speed, yaw: 0 }, go: r.go, open: Math.max(r.open, phase ? 0 : r.go ? 1 : 0), phase, grow: phase ? 0.5 : 0, at: now(game), game, H, kIn: 1 });
      }
    },
    dropAhead,
    leave() {
      dropAhead();
      if (!C) return;
      try {
        resume.clear();
        const t = now(C.game);
        for (const R of trips.values()) resume.set(R.u, { b: R.b, m: Object.assign({}, R.m), go: R.go, open: R.gate ? R.gate.open : 0, phase: R.phase, grow: R.grow, hidden: R.hidden, at: t, game: C.game, kIn: R.kIn });
        for (const k of born.values()) if (k.game === C.game) k.done = true;
        clear();
      } catch (e) { fail(e); }
      C = null; remains = [];
    },
    reset() {
      if (!C) return;
      clear(); resume.clear();
      mark = D.Entities.peekNextId();
    },
    /** For comparison: hides the open gates and leaves them where they are. */
    hide(on) {
      api.hush = !!on;
      for (const G of gates.values()) {
        for (const s of G.swaps) {
          if (on && !s.kept) { s.kept = s.e.o.geometry; s.e.o.geometry = s.was; }
          else if (!on && s.kept) { s.e.o.geometry = s.kept; s.kept = null; }
        }
        show(G);
      }
    },
    /** Whether a new unit is about to be drawn inside its factory. */
    coming: (u) => !!C && pending.size > 0 && pending.has(u) && usable() && !!D.FPRollout.SIZE[u.type] && !!makerOf(u),
    /** The size of a hull still near its doorway. */
    scale(R, k) {
      const e = smooth(0, 1, R.grow), a = Math.min(k, R.kIn);
      return (a + (k - a) * e) * (R.emerge != null && R.emerge < 1 ? 0.6 + 0.4 * smooth(0, 1, R.emerge) : 1);
    },
    /** Whether (x, z) is on the slab or ramp of a factory in use. */
    slab(x, z) {
      if (!C) return false;
      for (const G of gates.values()) { const A = G.A; if (Math.abs(x - A.cx) < A.hx && z - A.cz > -A.hz && z - A.cz < A.hz + A.len) return true; }
      for (const W of hulks) { const A = W.A; if (!W.fell && Math.abs(x - A.cx) < A.hx && z - A.cz > -A.hz && z - A.cz < A.hz + A.len) return true; }
      return false;
    },
    /** Keeps the bits of a hull destroyed in the doorway inside it. */
    hulk(R, W, rest) {
      if (!R.under) return;
      const w = Math.max(0.5, R.H.hw - 0.8 - Math.abs(R.m.x - R.cx));
      W.yaw *= 0.3; W.kick *= 0.5;
      for (const b of W.bits) { b.x = clamp(b.x, -w, w); b.up = Math.min(b.up, 1.5); b.g = rest(W, b.x, b.z); }
      if (W.tur) { W.tur.thrown = false; Object.assign(W.tur, { x: W.tur.p.x, z: W.tur.p.z, y: W.tur.p.y - 0.1, rx: -0.2, rz: 0.2, up: 0.5, dur: 0.7 }); }
      if (W.chunk) { W.chunk.x = clamp(W.chunk.x, -w, w); W.chunk.up = 1.5; W.chunk.g = rest(W, W.chunk.x, W.chunk.z); }
    },
    inset: (u) => (twin ? ghosts.get(u) || null : null),
    /** Whether the drawn hull of u is still on its way out and in view. */
    keeps: (u, x, z) => { if (!trips.size && !pending.size) return false; const m = api.drawn(u); return !!m && !!C && !!C.sees && C.sees(m.x, m.z, 40) && !C.sees(x, z, 40); },
    /** Where the drawn hull of u is, while it is on its way out. */
    drawn: (u) => { const R = trips.size ? trips.get(u) : null; if (R) return R.m; const r = pending.size && pending.has(u) ? resume.get(u) : null; return r && r.m ? r.m : null; },
    insetWreck: (r) => r.airGhost || ghostsOf.get(r.v) || null,
    insetLeft: (list) => (ghostWrecks.length ? list.filter((r) => !r.airClear).concat(ghostWrecks.map((w) => w.r)) : list),
    has: (u) => trips.has(u),
    trip: (u) => trips.get(u) || null,
    gate: (id) => gates.get(id) || null,
    stats: () => Object.assign({ trips: trips.size, gates: gates.size, hulks: hulks.length, ghosts: ghosts.size }, stats, { skipped: Object.assign({}, stats.skipped) }),
  });
})(typeof window !== 'undefined' ? window : globalThis);
