/* global Dune2 */
/**
 * Newly built vehicles driving out of their factory, seen from the tank.
 *
 * The simulation sets a finished vehicle down on open ground near its factory. Here the
 * factory's shutter rolls up onto a dim workshop and the drawn hull drives out of it, down
 * the ramp and over to where the simulated unit is. Until it gets there the hull is no
 * obstacle to anyone and leaves the simulation alone. Wherever that would not look right
 * (a blocked gate, a spawn on another side, a battered factory, a gate already in use, a
 * fight close by) the vehicle appears as it always did. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const BASE = 0.8; // floor of a building model
  const REACH = 160; // meters from the eye within which gates are worked
  const SOUTH = Math.PI / 2;
  const OPEN = 1.5, SHUT = 1.9, DWELL = 0.5; // seconds
  const LONGEST = 16; // seconds a hull may be on its way
  const TRIP = 22; // a route longer than this is handed over under way
  const STEP = 1 / 30;

  // [half width, nose, tail, roof] that every model of a type keeps within.
  const SIZE = {
    trike: [1.2, 2.4, 2.65, 2.6], quad: [1.4, 3.0, 3.0, 3.3], combatTank: [2.7, 5.4, 4.3, 3.55],
    siegeTank: [2.75, 4.9, 5.55, 3.75], harvester: [1.9, 4.6, 4.6, 4.1], mcv: [2.4, 4.3, 4.3, 4.0],
  };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const approach = (v, to, s) => (v < to ? Math.min(to, v + s) : Math.max(to, v - s));
  const diff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
  const isFactory = (b) => b.type === 'lightFactory' || b.type === 'heavyFactory';
  const isVehicle = (u) => { const d = D.config.units[u.type]; return !!d && d.kind === 'vehicle'; };

  let THREE = null;
  let W = null; // the view being watched: { game, units, buildings, terrain, fx, eye, me, free, mark }
  const trips = new Map(); // unit -> trip
  const gates = new Map(); // building id -> gate
  const stats = { started: 0, arrived: 0, released: 0, dropped: 0, skipped: {}, ms: 0, worst: 0, aheadWorst: 0, built: 0 };
  const skip = (why) => { stats.skipped[why] = (stats.skipped[why] || 0) + 1; stats.last = why; return null; };

  // ---------- cutting the doorway ----------

  function hallOf(L) {
    const G = L.gate, B = L.blocks[0], heavy = L.type === 'heavyFactory';
    return {
      hw: G.hw, h: G.h, z: G.z, top: BASE + G.h, heavy,
      clear: G.h - 0.26, // under the roller housing
      iw: Math.min(B.bw / 2 - 1.2, G.hw + (heavy ? 3.4 : 2.6)), // half width of the hall
      ih: G.h + (heavy ? 1.3 : 1.1), // its height
      back: -B.bd / 2 + 0.8, front: G.z - 0.5,
    };
  }

  /** Split a polygon by the plane axis = at. Returns [below, above]. */
  function split(poly, axis, at) {
    const lo = [], hi = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], da = a[axis] - at, db = b[axis] - at;
      if (da <= 0) lo.push(a);
      if (da >= 0) hi.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db), m = new Float32Array(a.length);
        for (let k = 0; k < a.length; k++) m[k] = a[k] + (b[k] - a[k]) * t;
        m[axis] = at;
        lo.push(m); hi.push(m);
      }
    }
    return [lo.length > 2 ? lo : null, hi.length > 2 ? hi : null];
  }

  /** What of a polygon lies outside box B, added to `out`. */
  function outside(poly, B, out) {
    for (let k = 0; k < 3; k++) {
      let lo = Infinity, hi = -Infinity;
      for (const p of poly) { if (p[k] < lo) lo = p[k]; if (p[k] > hi) hi = p[k]; }
      if (hi <= B[k] || lo >= B[k + 3]) { out.push(poly); return; }
    }
    for (let k = 0; k < 3 && poly; k++) {
      let [a, b] = split(poly, k, B[k]);
      if (a && a.some((p) => p[k] < B[k])) out.push(a);
      poly = b;
      if (!poly) return;
      [a, b] = split(poly, k, B[k + 3]);
      if (b && b.some((p) => p[k] > B[k + 3])) out.push(b);
      poly = a;
    }
  }

  const cuts = new WeakMap(); // geometry -> { g, door }

  /** A copy of geometry `src` with the hall and doorway cut out, and the shutter taken from it. */
  const cutting = new Map(); // geometry or hall -> the work under way
  function slice(key, start, end) {
    let job = cutting.get(key);
    if (!job) cutting.set(key, (job = start()));
    for (;;) {
      let r;
      try { r = job.next(); } catch (e) { cutting.delete(key); throw e; }
      if (r.done) { cutting.delete(key); return r; }
      if (performance.now() >= end) return r;
    }
  }
  function cut(src, H, steel) {
    if (cuts.has(src)) return cuts.get(src);
    return slice(src, () => cutSteps(src, H, steel), Infinity).value;
  }
  function* cutSteps(src, H, steel) {
    let C;
    const names = Object.keys(src.attributes), A = names.map((n) => src.attributes[n]);
    const P = src.attributes.position.array, n = src.attributes.position.count;
    const BB = src.attributes.bBox && src.attributes.bBox.array, BP = src.attributes.bPart && src.attributes.bPart.array;
    const boxes = [
      [-H.iw - 0.05, BASE + 0.004, H.back - 0.05, H.iw + 0.05, BASE + H.ih + 0.05, H.front + 0.05],
      [-H.hw, BASE + 0.004, H.front - 0.1, H.hw, H.top, H.z + 0.44],
      [-H.hw, BASE + 0.004, H.z + 0.4, H.hw, H.top - 0.27, H.z + 0.7],
    ];
    const X0 = -H.iw - 0.05, X1 = H.iw + 0.05, Y0 = BASE + 0.004, Y1 = BASE + H.ih + 0.05, Z0 = H.back - 0.05, Z1 = H.z + 0.7;
    const keep = [], door = [];
    let run = 0, touched = false, stride = 0;
    const off = A.map((a) => { const o = stride; stride += a.itemSize; return o; });
    const vert = (i) => { const v = new Float32Array(stride); A.forEach((a, j) => { for (let k = 0; k < a.itemSize; k++) v[off[j] + k] = a.array[i * a.itemSize + k]; }); return v; };
    const far = src.userData.far && src.userData.far.attributes.position === src.attributes.position ? src.userData.far.drawRange.count : Infinity;
    let farAt = -1, count = 0, addedAt = -1;
    const addedFrom = src.userData.added > 0 ? n - src.userData.added * 3 : -1;
    const flush = (end) => { if (end > run) { keep.push([run, end]); count += end - run; } run = end; };
    for (let i = 0; i < n; i += 3) {
      if (i % 1500 === 0) yield;
      if (i === far) { flush(i); farAt = count; }
      if (i === addedFrom) { flush(i); addedAt = count; }
      const q = i * 3;
      const x0 = Math.min(P[q], P[q + 3], P[q + 6]), x1 = Math.max(P[q], P[q + 3], P[q + 6]);
      if (x1 <= X0 || x0 >= X1) continue;
      const z0 = Math.min(P[q + 2], P[q + 5], P[q + 8]), z1 = Math.max(P[q + 2], P[q + 5], P[q + 8]);
      if (z1 <= Z0 || z0 >= Z1) continue;
      const y0 = Math.min(P[q + 1], P[q + 4], P[q + 7]), y1 = Math.max(P[q + 1], P[q + 4], P[q + 7]);
      if (y1 <= Y0 || y0 >= Y1) continue;
      // The shutter, and the iron rail along its foot that goes up with it.
      const rail = steel && x0 > -H.hw - 0.01 && x1 < H.hw + 0.01 && y0 > BASE + 0.01 && y1 < BASE + 0.23 && z0 > H.z + 0.39 && z1 < H.z + 0.57;
      if (rail || (steel && BB && Math.abs(BB[i * 4 + 2] - H.hw) < 0.01 && z0 > H.z - 0.01 && z1 < H.z + 0.51 && BP[i * 4] > BASE - 0.01 && BP[i * 4 + 1] < H.top + 0.01)) {
        flush(i); run = i + 3; door.push(i); touched = true;
        continue;
      }
      if (!boxes.some((B) => x1 > B[0] && x0 < B[3] && y1 > B[1] && y0 < B[4] && z1 > B[2] && z0 < B[5])) continue;
      let polys = [[vert(i), vert(i + 1), vert(i + 2)]];
      for (const B of boxes) { const next = []; for (const p of polys) outside(p, B, next); polys = next; }
      flush(i); run = i + 3; touched = true;
      let m = 0;
      for (const p of polys) m += (p.length - 2) * 3;
      if (m) { keep.push(polys); count += m; }
    }
    flush(n);
    if (!touched) { cuts.set(src, null); return null; }
    const make = function* (total, fill) {
      const g = new THREE.BufferGeometry();
      for (let j = 0; j < A.length; j++) { const a = A[j], w = a.itemSize, o = new Float32Array(total * w); fill(o, a.array, w, off[j]); g.setAttribute(names[j], new THREE.BufferAttribute(o, w)); yield; }
      g.computeBoundingSphere(); g.computeBoundingBox();
      return g;
    };
    const g = yield* make(count, (o, arr, w, of) => {
      let at = 0;
      for (const r of keep) {
        if (typeof r[0] === 'number') { o.set(arr.subarray(r[0] * w, r[1] * w), at); at += (r[1] - r[0]) * w; continue; }
        for (const p of r) for (let t = 1; t < p.length - 1; t++) for (const v of [p[0], p[t], p[t + 1]]) for (let k = 0; k < w; k++) o[at++] = v[of + k];
      }
    });
    C = { g, door: null };
    if (addedAt >= 0) C.added = (count - addedAt) / 3;
    if (door.length) C.door = yield* make(door.length * 3, (o, arr, w) => { door.forEach((i, j) => o.set(arr.subarray(i * w, (i + 3) * w), j * 3 * w)); });
    cuts.set(src, C);
    if (farAt >= 0) {
      cutting.delete(src.userData.far);
      const f = new THREE.BufferGeometry();
      for (const name in g.attributes) f.setAttribute(name, g.attributes[name]);
      f.boundingSphere = g.boundingSphere; f.boundingBox = g.boundingBox;
      f.setDrawRange(0, farAt);
      g.userData.far = f;
      cuts.set(src.userData.far, { g: f, door: C.door });
    }
    return C;
  }

  // ---------- the workshop inside ----------

  const halls = new Map();

  /** The hall behind a gate, its light baked into its vertices. */
  function hall(H, grey) {
    const key = (H.heavy ? 'h' : 'l') + grey;
    if (halls.has(key)) return halls.get(key);
    return slice(key, () => hallSteps(H, grey, key), Infinity).value;
  }
  function* hallSteps(H, grey, key) {
    const pos = [], nor = [], col = [];
    const y0 = BASE + 0.03, y1 = BASE + H.ih, zf = H.front, zb = H.back, iw = H.iw, depth = zf - zb;
    const day = grey ? [0.5, 0.52, 0.56] : [0.62, 0.47, 0.34];
    const lampC = [1.0, 0.62, 0.3];
    const lane = H.hw - 0.1; // nothing stands inside this
    const bays = 4, bay = depth / bays;
    const lamps = [];
    for (let i = 0; i < bays; i++) for (const s of [-1, 1]) lamps.push([s * (H.hw * 0.62), y1 - 1.0, zf - (i + 0.5) * bay]);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

    const light = (p, n, c, k) => {
      const d = Math.max(0, H.z - p[2]);
      // Daylight through the doorway, falling off inward and to the sides.
      const side = Math.max(0, Math.abs(p[0]) - H.hw);
      const face = 0.35 + 0.65 * Math.max(0, n[2]) + 0.45 * Math.max(0, n[1]) + 0.3 * Math.abs(n[0]);
      const sky = (Math.exp(-d / 3.0) * 0.95 + 0.02) * face * Math.exp(-side / 2.2);
      let warm = 0;
      for (const L of lamps) {
        const dx = L[0] - p[0], dy = L[1] - p[1], dz = L[2] - p[2], r2 = dx * dx + dy * dy + dz * dz + 0.6, r = Math.sqrt(r2);
        const nd = Math.max(0, (dx * n[0] + dy * n[1] + dz * n[2]) / r);
        const cone = 0.25 + 0.75 * smooth(-0.1, 0.6, dy / r);
        warm += ((0.25 + 0.75 * nd) * cone * 7) / (r2 + 4);
      }
      // Corners and the foot of walls hold less light.
      const ex = iw - Math.abs(p[0]), ez = Math.min(p[2] - zb, Math.abs(p[0]) > H.hw ? zf - p[2] : 9), ey = Math.min(p[1] - y0, y1 - p[1]);
      const edge = Math.abs(n[1]) > 0.7 ? Math.min(ex, ez) : Math.abs(n[0]) > 0.7 ? Math.min(ey, ez) : Math.min(ex, ey);
      const ao = (0.4 + 0.6 * smooth(0, 2.0, edge)) * k;
      const amb = 0.022;
      for (let i = 0; i < 3; i++) col.push(c[i] * ao * (amb * (i === 2 ? 1.1 : 1) + day[i] * sky + lampC[i] * warm * 0.42));
    };
    const put = (p, n, c, k, glow) => { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); if (glow) col.push(c[0] * k, c[1] * k, c[2] * k); else light(p, n, c, k); };
    /** A quad from o along u and v, facing n, cut into cells of about `cell`. */
    const quad = (o, u, v, n, c, cell = 1.2, k = 1, glow = false) => {
      const lu = Math.hypot(...u), lv = Math.hypot(...v);
      const nu = glow ? 1 : Math.max(1, Math.ceil(lu / cell)), nv = glow ? 1 : Math.max(1, Math.ceil(lv / cell));
      const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const flip = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0;
      const at = (i, j) => [o[0] + (u[0] * i) / nu + (v[0] * j) / nv, o[1] + (u[1] * i) / nu + (v[1] * j) / nv, o[2] + (u[2] * i) / nu + (v[2] * j) / nv];
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const a = at(i, j), b = at(i + 1, j), e = at(i + 1, j + 1), f = at(i, j + 1);
        const kk = typeof k === 'function' ? k : () => k;
        for (const p of flip ? [a, e, b, a, f, e] : [a, b, e, a, e, f]) put(p, n, c, kk(p), glow);
      }
    };
    const box = (x, y, z, w, h, d, c, k = 1, glow = false, cell = 1.5) => {
      const a = x - w / 2, b = y, e = z - d / 2;
      quad([a, b + h, e], [w, 0, 0], [0, 0, d], [0, 1, 0], c, cell, k, glow);
      quad([a, b, e], [w, 0, 0], [0, 0, d], [0, -1, 0], c, cell, k, glow);
      quad([a, b, e + d], [w, 0, 0], [0, h, 0], [0, 0, 1], c, cell, k, glow);
      quad([a, b, e], [w, 0, 0], [0, h, 0], [0, 0, -1], c, cell, k, glow);
      quad([a + w, b, e], [0, 0, d], [0, h, 0], [1, 0, 0], c, cell, k, glow);
      quad([a, b, e], [0, 0, d], [0, h, 0], [-1, 0, 0], c, cell, k, glow);
    };
    const drum = (x, y, z, r, h, c) => {
      const N = 10;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2, b = ((i + 1) / N) * Math.PI * 2, m = (a + b) / 2;
        const p = [x + Math.cos(a) * r, y, z + Math.sin(a) * r], q = [x + Math.cos(b) * r, y, z + Math.sin(b) * r];
        quad(p, [q[0] - p[0], 0, q[2] - p[2]], [0, h, 0], [Math.cos(m), 0, Math.sin(m)], c, 2);
        for (const t of [[x, y + h, z], [q[0], y + h, q[2]], [p[0], y + h, p[2]]]) put(t, [0, 1, 0], c, 1, false);
      }
    };

    const concrete = [0.27, 0.25, 0.22], brick = [0.3, 0.25, 0.21], paint = [0.17, 0.2, 0.18], iron = [0.16, 0.16, 0.16];
    const ochre = [0.5, 0.34, 0.1], wood = [0.36, 0.25, 0.15], rust = [0.36, 0.16, 0.1], olive = [0.22, 0.24, 0.14];
    const grain = (p) => 0.72 + 0.5 * (Math.sin(p[0] * 1.7 + p[2] * 0.9) * Math.sin(p[2] * 1.3 - p[1] * 2.1 + p[0] * 0.4) * 0.5 + 0.5);

    // Floor, worn darker where tracks run.
    const gauge = H.heavy ? 1.5 : 0.9;
    const worn = (p) => grain(p) * (1 - 0.35 * Math.exp(-((Math.abs(p[0]) - gauge) ** 2) / 0.25)) * (1 - 0.25 * Math.exp(-(p[0] ** 2) / 0.5));
    quad([-iw, y0, zb], [iw * 2, 0, 0], [0, 0, depth], [0, 1, 0], concrete, 0.6, worn);
    quad([-H.hw, y0, zf], [H.hw * 2, 0, 0], [0, 0, H.z - zf], [0, 1, 0], concrete, 0.6, worn);
    // Sill plate sloping down onto the slab outside.
    quad([-H.hw, y0, H.z], [H.hw * 2, 0, 0], [0, -0.025, 0.7], [0, 1, 0], [0.2, 0.19, 0.18], 0.6, grain);
    for (const s of [-1, 1]) quad([s * (lane - 0.25) - 0.07, y0 + 0.012, zb + 1.5], [0.14, 0, 0], [0, 0, depth - 1.7], [0, 1, 0], ochre, 1.0);
    for (let z = zb + 3; z < zf - 1; z += 3) quad([-iw, y0 + 0.008, z], [iw * 2, 0, 0], [0, 0, 0.05], [0, 1, 0], iron, 2, 0.8);
    yield;
    // Shell: painted dado below, masonry above.
    const dado = 1.5, up = H.ih - dado - 0.03;
    for (const s of [-1, 1]) {
      const n = [-s, 0, 0];
      quad([s * iw, y0, zb], [0, 0, depth], [0, dado, 0], n, paint, 1, grain);
      quad([s * iw, y0 + dado, zb], [0, 0, depth], [0, up, 0], n, brick, 1, grain);
      quad([s > 0 ? H.hw : -iw, y0, zf], [iw - H.hw, 0, 0], [0, H.ih, 0], [0, 0, -1], brick, 1.2, grain);
      // Reveal of the doorway.
      quad([s * H.hw, y0, zf], [0, 0, H.z - zf + 0.3], [0, H.h, 0], n, concrete, 0.5);
      yield;
    }
    quad([-H.hw, H.top, zf], [H.hw * 2, 0, 0], [0, y1 - H.top + 0.03, 0], [0, 0, -1], brick, 1.5, grain);
    quad([-H.hw, H.top, zf], [H.hw * 2, 0, 0], [0, 0, H.z - zf + 0.3], [0, -1, 0], concrete, 1);
    quad([-iw, y0, zb], [iw * 2, 0, 0], [0, dado, 0], [0, 0, 1], paint, 1, grain);
    quad([-iw, y0 + dado, zb], [iw * 2, 0, 0], [0, up, 0], [0, 0, 1], brick, 1, grain);
    quad([-iw, y1, zb], [iw * 2, 0, 0], [0, 0, depth], [0, -1, 0], concrete, 1.5, 0.7);

    for (let x = -iw + 0.3; x < iw - 0.2; x += 0.45) quad([x, y0 + dado, zb + 0.015], [0.12, 0, 0], [0, up, 0], [0, 0, 1], brick, 2, 0.7);
    for (const s of [-1, 1]) for (let z = zb + 0.3; z < zf - 0.2; z += 0.45) quad([s * (iw - 0.015), y0 + dado, z], [0, 0, 0.12], [0, up, 0], [-s, 0, 0], brick, 2, 0.7);
    yield;
    // Frame: columns along the lane, trusses across, a crane rail.
    const chord = BASE + H.h + 0.05;
    for (let i = 0; i <= bays; i++) {
      const z = Math.min(zf - 0.25, Math.max(zb + 0.2, zf - i * bay));
      box(0, chord, z, iw * 2, 0.16, 0.18, iron, 1, false, 2.5);
      box(0, y1 - 0.18, z, iw * 2, 0.16, 0.18, iron, 1, false, 2.5);
      for (let x = -iw + 0.6; x < iw - 0.3; x += 1.3) box(x, chord, z, 0.08, y1 - chord, 0.08, iron, 1, false, 3);
      for (const s of [-1, 1]) {
        box(s * (lane + 0.35), y0, z, 0.32, H.ih, 0.32, iron, 1, false, 1.2);
        box(s * (lane + 0.35), y0, z, 0.36, 1.0, 0.36, ochre, 0.9, false, 1.2);
      }
      yield;
    }
    for (const s of [-1, 1]) box(s * (lane + 0.1), chord - 0.02, (zf + zb) / 2, 0.2, 0.3, depth, iron, 1, false, 2.5);
    // Overhead crane with its hook drawn up clear of the lane.
    const cz = zb + bay * 1.5;
    box(0, chord + 0.02, cz, lane * 2, 0.4, 0.5, ochre, 1, false, 2);
    box(lane * 0.3, chord + 0.1, cz + 0.4, 0.9, 0.5, 0.5, iron, 1, false, 2);
    // Lamps.
    for (const L of lamps) {
      box(L[0], L[1] + 0.12, L[2], 0.04, y1 - L[1] - 0.12, 0.04, iron, 1, false, 3);
      box(L[0], L[1], L[2], 0.7, 0.14, 0.7, iron, 1, false, 3);
      box(L[0], L[1] - 0.07, L[2], 0.5, 0.08, 0.5, [1.0, 0.66, 0.34], 3.2, true);
    }
    // High windows along the back wall, letting in a little of the sky.
    const wy = y0 + Math.min(3.0, H.h - 1.3);
    for (let x = -iw + 1.2; x < iw - 2; x += 2.6) {
      quad([x, wy, zb + 0.03], [1.8, 0, 0], [0, 0.8, 0], [0, 0, 1], day, 1, 0.38, true);
      for (let k = 1; k < 3; k++) box(x + k * 0.6, wy, zb + 0.06, 0.06, 0.8, 0.04, iron, 1, false, 3);
      box(x + 0.9, wy + 0.38, zb + 0.06, 1.8, 0.05, 0.04, iron, 1, false, 3);
    }
    yield;
    // Back wall: a sliding door to the next shop, racks and a bench.
    box(0, y0, zb + 0.08, H.hw * 1.1, 2.7, 0.12, [0.24, 0.25, 0.25], 1, false, 1);
    for (let k = -2; k <= 2; k++) box(k * H.hw * 0.22, y0, zb + 0.16, 0.08, 2.7, 0.05, iron, 1, false, 3);
    box(0, y0 + 2.75, zb + 0.12, H.hw * 1.5, 0.12, 0.2, iron, 1, false, 3);
    for (const s of [-1, 1]) {
      const rx = s * (H.hw * 0.62 + (iw - H.hw * 0.62) / 2), rw = Math.min(3, iw - H.hw * 0.62 - 0.6);
      for (let l = 0; l < 3; l++) {
        box(rx, y0 + 0.3 + l * 0.8, zb + 0.5, rw, 0.06, 0.8, wood);
        for (let x = -rw / 2 + 0.4; x < rw / 2 - 0.3; x += 0.75) if (rnd() < 0.8) box(rx + x, y0 + 0.36 + l * 0.8, zb + 0.5, 0.5, 0.3 + rnd() * 0.3, 0.55, [olive, wood, rust, iron][(rnd() * 4) | 0]);
      }
      for (const e of [-1, 1]) box(rx + e * rw / 2, y0, zb + 0.85, 0.07, 2.5, 0.07, iron, 1, false, 3);
      yield;
    }
    // Side aisles: benches, machines, drums and stacked plate.
    for (const s of [-1, 1]) {
      const ax = s * (iw - 0.6), mid = s * ((lane + 0.6 + iw) / 2), room = iw - lane - 0.7;
      for (let i = 0; i < bays; i++) {
        const z = zf - (i + 0.5) * bay, kind = (i + (s > 0 ? 1 : 0)) % 4;
        if (kind === 0) {
          box(ax, y0 + 0.85, z, 0.9, 0.1, bay - 1, wood);
          for (const e of [-1, 1]) box(ax, y0, z + e * (bay / 2 - 0.7), 0.8, 0.85, 0.1, iron);
          box(s * (iw - 0.05), y0 + 1.3, z, 0.06, 0.9, bay - 1.4, [0.3, 0.26, 0.2]);
          for (let k = 0; k < 6; k++) box(s * (iw - 0.1), y0 + 1.5 + (k % 2) * 0.1, z - 0.9 + k * 0.36, 0.05, 0.4, 0.06, iron, 1, false, 3);
          box(ax, y0 + 0.95, z + 0.5, 0.4, 0.3, 0.5, rust);
        } else if (kind === 1) {
          box(mid, y0, z, Math.min(1.1, room - 0.3), 0.9, 2.2, paint);
          box(mid, y0 + 0.9, z - 0.7, Math.min(0.9, room - 0.4), 0.7, 0.8, paint);
          box(mid, y0 + 0.9, z + 0.4, 0.5, 0.25, 1.2, iron);
        } else if (kind === 2) {
          for (let k = 0; k < 5; k++) drum(ax - s * (k % 2) * 0.7, y0, z - 1 + Math.floor(k / 2) * 0.75 + (k % 2) * 0.3, 0.3, 0.9, [rust, olive, [0.18, 0.22, 0.28]][k % 3]);
        } else {
          for (let k = 0; k < 6; k++) box(mid + (rnd() - 0.5) * 0.1, y0 + 0.1 + k * 0.09, z + (rnd() - 0.5) * 0.1, Math.min(1.3, room - 0.3), 0.07, 2.4, [0.25, 0.23, 0.21], 0.8 + rnd() * 0.4);
          box(ax, y0 + 0.7, z, 0.8, 0.8, 1.0, wood);
        }
        yield;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    g.computeBoundingSphere(); g.computeBoundingBox();
    halls.set(key, g);
    return g;
  }

  // ---------- gates ----------

  function layoutOf(b) {
    if (!D.FPModels || !D.FPModels.layout) return null;
    const L = D.FPModels.layout(D.FPModels.building(b.type, b.owner, b.tileW, b.tileH));
    return L && L.gate && L.blocks[0] ? L : null;
  }

  const grey = () => (D.FPMood && D.FPMood.blend && W && W.game.map ? (D.FPMood.blend(W.game) > 0.5 ? 1 : 0) : 0);

  /** The geometry a body mesh wears with the gate shut. */
  function shutOf(v, o) {
    const S = v.dress;
    if (S) for (const [m, a, b] of S.swap) if (m === o) return S.on ? (S.far && b.userData.far) || b : a;
    return o.geometry;
  }

  /** Cut what an opening needs, one mesh at a time unless `all`. True when ready. */
  function ready(b, v, all) {
    const L = layoutOf(b), body = v.obj.children.find((c) => c.name === 'body');
    if (!L || !body) return true;
    const H = hallOf(L), t0 = performance.now();
    let did = false;
    for (const o of body.children) {
      if (!o.isMesh || o.geometry.index) continue;
      const g = shutOf(v, o);
      if (cuts.has(g)) continue;
      if (did && !all) break;
      cut(g, H, o.material === L.mats.bsteel);
      did = true;
    }
    if (!did || all) {
      if (!halls.has((H.heavy ? 'h' : 'l') + grey())) { hall(H, grey()); did = true; }
    }
    if (did) { const ms = performance.now() - t0; stats.ms += ms; stats.worst = Math.max(stats.worst, ms); stats.built++; }
    return !did;
  }

  /** Whether a factory is waiting to have its doorway made ready. */
  function due(b, v) {
    return !api.off && !!W && isFactory(b) && b.buildProgress >= 1 && !v.site && !!v.obj.visible && (!D.FPDress || v.dress !== undefined) &&
      v.gateReady !== (v.dress && v.dress.far ? 2 : 1) && !gates.has(b.id) && Math.hypot(v.obj.position.x - W.eye.x, v.obj.position.z - W.eye.z) <= REACH + 20;
  }
  /** Make a doorway ready ahead of need, about `ms` at a time. True once ready. */
  function prepare(b, v, ms) {
    if (!due(b, v)) return true;
    const L = layoutOf(b), body = v.obj.children.find((c) => c.name === 'body');
    if (!L || !body) return true;
    const H = hallOf(L), t0 = performance.now(), end = t0 + ms;
    const spent = (done) => { const d = performance.now() - t0; stats.ms += d; stats.aheadWorst = Math.max(stats.aheadWorst, d); return done; };
    for (const o of body.children) {
      if (!o.isMesh || o.geometry.index) continue;
      const g = shutOf(v, o);
      if (cuts.has(g)) continue;
      if (!slice(g, () => cutSteps(g, H, o.material === L.mats.bsteel), end).done) return spent(false);
      stats.built++;
      if (performance.now() >= end) return spent(false);
    }
    const tone = grey(), key = (H.heavy ? 'h' : 'l') + tone;
    if (!halls.has(key)) {
      if (!slice(key, () => hallSteps(H, tone, key), end).done) return spent(false);
      stats.built++;
    }
    v.gateReady = v.dress && v.dress.far ? 2 : 1;
    return spent(true);
  }

  const swapped = (v, o) => !!v.dress && v.dress.swap.some((s) => s[0] === o);

  function wear(G) {
    const v = G.v;
    for (const e of G.parts) {
      const src = e.sw ? shutOf(v, e.o) : e.was;
      if (src === e.src && e.o.geometry === e.now) continue;
      e.src = src;
      const C = cut(src, G.H, e.o.material === G.L.mats.bsteel);
      e.o.geometry = e.now = C ? C.g : src;
    }
  }
  function bare(G) {
    for (const e of G.parts) { e.o.geometry = e.sw ? shutOf(G.v, e.o) : e.was; e.src = null; }
  }

  function openGate(b, v, L) {
    ready(b, v, true);
    const H = hallOf(L), body = v.obj.children.find((c) => c.name === 'body');
    const G = { b, v, L, H, body, parts: [], open: 0, want: 1, quick: 1, hold: 0, trip: null, home: v.obj.parent, grp: new THREE.Group(), door: null };
    G.grp.name = 'rollout';
    for (const o of body.children) {
      if (!o.isMesh || !o.visible || o.geometry.index) continue;
      const src = shutOf(v, o), C = cut(src, H, o.material === L.mats.bsteel);
      G.parts.push({ o, src: null, was: src, sw: swapped(v, o) });
      if (C && C.door && !G.door) {
        const g = C.door.clone();
        G.rest = Float32Array.from(g.attributes.position.array);
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, BASE + H.h / 2, H.z), H.hw + H.h);
        G.door = new THREE.Mesh(g, o.material);
        G.door.castShadow = o.castShadow; G.door.receiveShadow = o.receiveShadow;
        if (o.worn) { G.door.worn = o.worn; G.door.onBeforeRender = o.onBeforeRender; }
        G.grp.add(G.door);
      }
    }
    if (!G.door) return null;
    const inner = (G.inner = new THREE.Mesh(hall(H, grey()), L.mats.glow));
    inner.castShadow = v.shadow !== false; inner.receiveShadow = true;
    G.grp.add(inner);
    wear(G);
    v.obj.add(G.grp);
    // Whoever borrows the model for another view gets it shut.
    G.lent = () => { G.grp.visible = v.obj.parent === G.home; if (G.grp.visible) wear(G); else bare(G); if (D.FPShutters) D.FPShutters.lift(G.door.worn, G.grp.visible ? G.lift : 0); };
    v.obj.addEventListener('added', G.lent);
    gates.set(b.id, G);
    return G;
  }

  function closeGate(G) {
    if (!gates.has(G.b.id) || gates.get(G.b.id) !== G) return;
    gates.delete(G.b.id);
    if (D.FPShutters) D.FPShutters.lift(G.door.worn, 0);
    G.v.obj.removeEventListener('added', G.lent);
    bare(G);
    G.grp.removeFromParent();
    G.door.geometry.dispose();
    if (G.trip) G.trip.gate = null;
  }

  function poseGate(G) {
    const H = G.H, k = G.open, e = k * k * (3 - 2 * k);
    G.lift = e * (H.h - 0.12);
    const A = G.door.geometry.attributes.position, p = A.array, r = G.rest, top = H.top;
    for (let i = 1; i < p.length; i += 3) p[i] = Math.min(top, r[i] + G.lift);
    A.needsUpdate = true;
    if (D.FPShutters) D.FPShutters.lift(G.door.worn, G.grp.visible ? G.lift : 0);
  }

  function stepGate(G, dt) {
    const b = G.b;
    if (b.hp <= 0 || W.buildings.get(b.id) !== G.v || !W.game.buildings.includes(b)) { closeGate(G); return; }
    if (G.grp.visible) wear(G);
    if (G.want) G.open = Math.min(1, G.open + (dt * G.quick) / OPEN);
    else if ((G.hold -= dt) <= 0) G.open = Math.max(0, G.open - dt / SHUT);
    poseGate(G);
    if (!G.want && G.open <= 0) closeGate(G);
  }

  function release(G) {
    if (G && G.want) { G.want = 0; G.hold = DWELL; G.trip = null; }
  }

  // ---------- the ground before a gate ----------

  /** Height of slab, ramp and ground about one factory. */
  function apron(b, v, H) {
    const p = v.obj.position, T = D.FPFrame.TILE, ground = W.terrain.heightAt;
    const hx = (b.tileW * T) / 2 - 0.3, hz = (b.tileH * T) / 2 - 0.3, top = p.y + BASE;
    const face = Math.max(0, top - ground(p.x, p.z + hz));
    const up = Math.min(Math.max(0, face - 0.1), 1.4), reach = Math.max(2.5, Math.min(5, 2 + up * 3.2));
    const tall = Math.max(0, face - 0.06);
    return (x, z) => {
      const g = ground(x, z), lx = Math.abs(x - p.x), lz = z - p.z;
      if (lz < -hz || lz > hz + reach || lx > hx + 2) return g;
      if (lz <= hz && lx <= hx) return Math.max(g, top);
      const t = clamp(Math.max(lz - hz, lx - hx) / reach, 0, 1);
      const grade = Math.pow(1 - t, 1.3) * 0.6 + (1 - t * t * (3 - 2 * t)) * 0.4;
      const wide = 1 - smooth(H.hw, H.hw + 4, lx);
      return Math.max(g, Math.min(top, g + tall * grade * (0.5 + 0.5 * wide)));
    };
  }

  // ---------- driving out ----------

  function boxOf(type, pad) {
    const [l, w] = D.Crash.size(type);
    return { l: l + pad, w: w + pad, r: Math.hypot(l + pad, w + pad), c: 1, s: 0 };
  }

  /** Hulls and wrecks standing about (x, z). */
  function around(u, x, z, R, out) {
    out.length = 0;
    const T = D.FPFrame.TILE;
    for (const o of W.game.units) {
      if (o === u || o.hp <= 0 || !isVehicle(o)) continue;
      const t = trips.get(o), v = W.units.get(o.id), s = v && v.drive;
      let ox, oz, h, sp = 0;
      if (t) { ox = t.gx; oz = t.gz; h = t.end; }
      else if (s) { ox = s.x; oz = s.z; h = s.heading; sp = s.speed; }
      else if (o === W.me && v) { ox = v.obj.position.x; oz = v.obj.position.z; h = v.hull; sp = o.pilot ? o.pilot.speed * T : 0; }
      else { ox = o.x * T; oz = o.y * T; h = o.facing || 0; }
      if (Math.abs(ox - x) > R || Math.abs(oz - z) > R) continue;
      const b = boxOf(o.type, 0); D.Crash.face(b, h);
      out.push({ b, x: ox, z: oz, sp, u: o });
    }
    const L = W.game.wrecks && W.game.wrecks.list;
    if (L) for (const w of L) {
      const r = w.key, v = r && r.v;
      if (!v || !v.u || Math.abs(w.x * T - x) > R || Math.abs(w.y * T - z) > R) continue;
      const b = boxOf(v.u.type, 0); D.Crash.face(b, v.hull != null ? v.hull : 0);
      out.push({ b, x: w.x * T, z: w.y * T, sp: 0, u: null });
    }
    return out;
  }

  function sunk(A, x, z, h, list) {
    A.c = Math.cos(h); A.s = Math.sin(h);
    let d = 0;
    for (const o of list) { const k = D.Crash.sink(A, x, z, o.b, o.x, o.z); if (k > d) d = k; }
    return d;
  }

  const ALONG = [0.85, 0.85, -0.85, -0.85, 0, 0, 0.9, -0.9, 0];
  /** Whether a hull at (x, z) heading h keeps out of walls and off closed ground. */
  function fits(R, x, z, h) {
    const c = Math.cos(h), n = Math.sin(h), S = R.size;
    const lx = x - R.cx, lz = z - R.cz;
    for (let i = 0; i < 9; i++) {
      const a = ALONG[i] * (ALONG[i] > 0 ? S[1] : S[2]);
      const w = i < 6 ? (i & 1 ? 1 : -1) * S[0] : 0;
      const px = lx + c * a - n * w, pz = lz + n * a + c * w;
      if (pz < R.H.z + 1.5 && Math.abs(px) < R.wall + 0.4) {
        // Within the doorway, or against the front of the factory.
        if (Math.abs(px) > R.H.hw - 0.05 || pz < R.H.back) return false;
        continue;
      }
      if (Math.abs(px) < R.fx && pz < R.fz && pz > -R.fz) continue; // on its own apron
      if (!W.free(px + R.cx, pz + R.cz)) return false;
    }
    return true;
  }

  /** One step of a hull on its way. True once it has arrived. */
  function steer(R, s, dt, cap) {
    const H = R.hand;
    let want = SOUTH, speed = R.pace;
    const lz = s.z - R.cz;
    const dx = R.gx - s.x, dz = R.gz - s.z, gap = Math.hypot(dx, dz);
    let off = 0, along = gap;
    if (lz >= R.turnAt || s.free) {
      s.free = true;
      const err = gap > 0.3 ? diff(s.heading, Math.atan2(dz, dx)) : 0;
      off = Math.abs(err);
      along = dx * Math.cos(s.heading) + dz * Math.sin(s.heading);
      want = s.heading + err * (R.through ? 1 : clamp((gap - 1.0) / 3.5, 0, 1));
      if (R.through) { if (gap < 3.5 || (along < 0 && s.went > 2)) return true; }
      else {
        if (gap < 0.35 || (along < 0.25 && (off < 1.2 ? true : s.passed))) { s.speed = approach(s.speed, 0, 14 * dt); s.yaw = 0; if (s.speed > 0.05) { s.x += Math.cos(s.heading) * s.speed * dt; s.z += Math.sin(s.heading) * s.speed * dt; return false; } s.speed = 0; return true; }
        if (off < 0.8) s.passed = true;
      }
      speed *= clamp((1.5 - off) / 1.0, 0.12, 1);
      if (off > 0.25) speed = Math.min(speed, Math.max(2.5, R.pace * 0.6));
    } else along = R.turnAt - lz + gap;
    if (!R.through) speed = Math.min(speed, Math.sqrt(2 * 3.2 * Math.max(0, along)) + 0.4);
    if (cap < speed) speed = cap;
    const turn = Math.min(H.turn, 1.3) * (s.speed < 1 ? 0.9 : 0.75);
    const yaw = clamp(diff(s.heading, want) * 2.6, -turn, turn);
    s.yaw = approach(s.yaw, yaw, 3 * dt);
    s.heading += s.yaw * dt;
    s.speed = approach(s.speed, speed, (speed > s.speed ? R.accel : cap < 1 ? 10 : 6) * dt);
    const go = s.speed * dt;
    s.x += Math.cos(s.heading) * go; s.z += Math.sin(s.heading) * go;
    if (s.free) s.went += go;
    return false;
  }

  const fresh = (R) => ({ x: R.cx + R.lane, z: R.cz + R.z0, heading: SOUTH, speed: 0, yaw: 0, free: false, passed: false, went: 0 });

  /** Drive the route through ahead of time. The pose it ends in, or null. */
  function trial(R, list) {
    const s = fresh(R), A = boxOf(R.type, 0.25);
    for (let i = 0; i < 12 / 0.1; i++) {
      let done = false;
      for (let k = 0; k < 3 && !done; k++) done = steer(R, s, 0.1 / 3, Infinity);
      if (s.z - R.cz + R.size[1] > R.H.z) {
        if (!fits(R, s.x, s.z, s.heading)) return null;
        if (list.length && sunk(A, s.x, s.z, s.heading, list) > 0.05) return null;
      }
      if (done) return s;
    }
    return null;
  }

  /** Where the simulated unit is headed, in meters. */
  function goalOf(u, x, z) {
    const T = D.FPFrame.TILE, path = u.path || [];
    if (!path.length) return { x, z, left: 0 };
    let px = x, pz = z, len = 0;
    for (const p of path) { len += Math.hypot(p.x * T - px, p.y * T - pz); px = p.x * T; pz = p.y * T; }
    return { x: px, z: pz, left: len };
  }

  function plan(R, u, x, z) {
    const H = R.H, S = R.size, g = goalOf(u, x, z), list = around(u, R.cx, R.cz + 20, 45, []);
    const T = D.FPFrame.TILE;
    const room = Math.max(0, H.hw - S[0] - 0.6);
    const least = R.fz + Math.min(S[2], 4) * 0.5 + 1.5; // nearest to the wall a hull comes to rest
    const tries = [];
    const add = (gx, gz, cost) => {
      const lx = gx - R.cx, lz = gz - R.cz;
      if (lz < least - 0.01 || Math.abs(lx) > 32 || lz > R.fz + 40) return;
      tries.push({ gx, gz, cost });
    };
    if (g.left > TRIP) {
      // Off on a long drive: out of the gate and a little way after it.
      R.through = true;
      let px = x, pz = z, acc = 0, ax = x, az = z;
      for (const p of u.path) {
        const qx = p.x * T, qz = p.y * T, l = Math.hypot(qx - px, qz - pz);
        if (acc + l >= 14) { const k = (14 - acc) / (l || 1); ax = px + (qx - px) * k; az = pz + (qz - pz) * k; break; }
        acc += l; px = ax = qx; pz = az = qz;
      }
      const out = R.cz + H.z + S[2] + 4.5;
      const lean = clamp(ax - R.cx, -10, 10);
      R.pace = Math.max(R.pace, Math.min(R.top * 1.1, 16)); R.accel = Math.max(R.accel * 2, R.pace / 1.4);
      add(R.cx + lean * 0.3, out, 0);
      add(R.cx, out, 2);
      add(R.cx + lean, out + 4, 3);
    } else {
      let gx = g.x, gz = g.z;
      if (g.left > 0) { const k = Math.min(g.left, 3) / g.left; gx -= (gx - x) * k; gz -= (gz - z) * k; }
      const near = Math.max(gz, R.cz + least);
      add(gx, near, (near - gz) * 0.5);
      for (const r of [3, 5, 7, 9, 11]) for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        add(gx + Math.cos(a) * r, gz + Math.sin(a) * r, r);
      }
      // Straight out and a little to either hand.
      for (const o of [-room, room]) add(R.cx + o, R.cz + Math.max(least, Math.min(gz - R.cz, least + 4)), 4 + Math.hypot(R.cx + o - gx, 0) * 0.6);
      for (const o of [0, -6, 6, -10, 10]) add(R.cx + o, R.cz + Math.max(least, H.z + S[2] + 4), 6 + Math.hypot(R.cx + o - gx, R.cz + least - gz) * 0.6);
    }
    tries.sort((a, b) => a.cost - b.cost);
    const A = boxOf(u.type, 0.3);
    const edge = (g.x < R.cx ? -1 : 1) * room;
    // The easy way first; hemmed in, keep to one side of the doorway and turn sooner.
    for (let pass = 0; pass < 2; pass++) {
      let n = 0;
      for (const t of tries) {
        if (t.cost > 14 || n > (pass ? 8 : 12)) break;
        const lx = t.gx - R.cx, lz = t.gz - R.cz;
        R.gx = t.gx; R.gz = t.gz;
        R.lane = pass ? edge : clamp(lx * 0.35, -room, room);
        const h = Math.atan2(lz - (H.z + S[2]), lx - R.lane);
        if (!R.through && list.length && sunk(A, t.gx, t.gz, h, list) > 0) continue;
        if (!W.free(t.gx, t.gz)) continue;
        n++;
        for (const k of pass ? [0.5, 0.1] : [1, 0.55]) {
          R.turnAt = H.z + 0.8 + S[2] * k;
          const straight = Math.abs(lx - R.lane) < 0.5;
          if (straight) R.turnAt = Math.min(R.turnAt, lz);
          const s = trial(R, list);
          if (s && (R.through || Math.hypot(s.x - t.gx, s.z - t.gz) < 3)) { R.end = s.heading; return true; }
          if (straight) break;
        }
      }
    }
    return false;
  }

  function makerOf(u) {
    let best = null, bd = 7;
    for (const b of W.game.buildings) {
      if (!isFactory(b) || b.owner !== u.owner || b.hp <= 0) continue;
      const def = D.config.buildings[b.type];
      if (!def || !def.produces || !def.produces.includes(u.type)) continue;
      const dx = Math.max(b.tileX - u.x, 0, u.x - b.tileX - b.tileW), dz = Math.max(b.tileY - u.y, 0, u.y - b.tileY - b.tileH);
      let d = Math.hypot(dx, dz);
      if (b.rallyX != null && Math.hypot(b.rallyX - u.x, b.rallyY - u.y) < 4.5) d = Math.min(d, 3) - 0.5;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  function battered(b, v, H) {
    if (b.hp < b.hpMax * 0.5) return true;
    const S = v.worn && v.worn.scars;
    if (S) for (const s of S) if (s.type > 0 && s.p[2] > H.z - 1.5 && Math.abs(s.p[0]) < H.hw + s.r * 0.6 && s.p[1] < H.top + s.r * 0.6) return true;
    return false;
  }

  function fighting(u) {
    const game = W.game, C = D.Combat;
    if (u.order && (u.order.type === 'attack' || u.order.type === 'attack-ground')) return true;
    for (const o of game.units) {
      if (o.owner === u.owner || o.hp <= 0 || Math.abs(o.x - u.x) > 12 || Math.abs(o.y - u.y) > 12) continue;
      const w = D.config.units[o.type] && D.config.units[o.type].weapon, mine = D.config.units[u.type].weapon;
      const r = Math.max(w ? w.range || 0 : 0, mine ? mine.range || 0 : 0);
      if (r > 0 && Math.hypot(o.x - u.x, o.y - u.y) < r + 1.5) return true;
    }
    return !!(C && C.resolveTarget && D.config.units[u.type].weapon && C.resolveTarget(game, u));
  }

  function start(u, v, def, x, z) {
    const S = SIZE[u.type];
    if (!S || u.hp < u.hpMax || (u.order && u.order.escort)) return null;
    const b = makerOf(u);
    if (!b) return null;
    const bv = W.buildings.get(b.id);
    if (!bv || !bv.obj.visible || b.buildProgress < 1 || bv.site || bv.obj.scale.y < 1) return skip('unseen');
    const p = bv.obj.position, T = D.FPFrame.TILE;
    if (Math.hypot(p.x - W.eye.x, p.z - W.eye.z) > REACH) return skip('far');
    if (gates.has(b.id)) return skip('busy');
    if (D.FPDress && !D.FPDress.off && bv.dress === undefined) return skip('unseen');
    const L = layoutOf(b);
    if (!L) return skip('unseen');
    const H = hallOf(L);
    if (S[3] > H.clear - 0.15 || S[0] > H.hw - 0.4) return skip('size');
    if (battered(b, bv, H)) return skip('damaged');
    const fx = (b.tileW * T) / 2, fz = (b.tileH * T) / 2, lx = x - p.x, lz = z - p.z;
    if (lz < fz - 0.5 || lz > fz + 35 || Math.abs(lx) > fx + 12) return skip('side');
    if (fighting(u)) return skip('fight');
    const top = Math.max(3, (def.speed || 1) * T);
    const real = D.Orders && D.Orders.speedOf ? Math.max(3, D.Orders.speedOf(W.game, u) * T) : top;
    const R = {
      u, v, b, bv, H, type: u.type, size: S, hand: D.FPDrive.handling(u.type), cx: p.x, cz: p.z, fx, fz, wall: L.blocks[0].bw / 2,
      z0: Math.max(H.back + 1.2 + S[2], H.z - S[1] - 1.6), pace: clamp(top * 0.6, 5, 8), accel: H.heavy ? 3.2 : 4.5,
      top, through: false, lane: 0, turnAt: 0, gx: x, gz: z, end: SOUTH, t: 0, go: false, hp: u.hp, hurt: false, held: 0, puff: 0, list: [], look: 0, tx: x, tz: z, vx: 0, vz: 0, rolled: 0,
    };
    // Sent far off at once: leave in more haste, before the unit gets too far ahead.
    const g = goalOf(u, x, z), haste = g.left > TRIP;
    if (haste) {
      if (Math.min(g.left, real * 2.5) + 14 > 48) return skip('fast');
      R.z0 = Math.max(R.z0, H.z - S[1] - 0.8);
    }
    if (!plan(R, u, x, z)) return skip('blocked');
    const G = openGate(b, bv, L);
    if (!G) return skip('unseen');
    G.trip = R; G.lift = 0; R.gate = G; if (haste) G.quick = 1.6;
    R.m = fresh(R);
    R.ground = apron(b, bv, H);
    const s = (R.s = D.FPDrive.create(R.m.x, R.m.z, SOUTH));
    s.transit = true; s.settled = true; s.mode = 2;
    v.drive = s;
    v.driveOpts = { type: u.type, top: (D.Orders && D.Orders.speedOf ? D.Orders.speedOf(W.game, u) : def.speed || 1) * T, free: W.free, avoid: null, face: null };
    v.aimIn = 0; v.aimAt = null;
    v.apron = R.ground;
    v.hull = v.aim = SOUTH;
    v.indoors = true;
    trips.set(u, R);
    stats.started++;
    return R;
  }

  function forget(R) {
    trips.delete(R.u);
    R.s.transit = false;
    R.v.indoors = false;
    release(R.gate);
    R.gate = null;
  }

  /** Hand the hull to D.FPDrive as it stands. */
  function handBack(R, x, z, why) {
    const s = R.s, m = R.m, u = R.u;
    forget(R);
    const moving = !!(u.path && u.path.length) || !!(u.order && u.order.escort);
    const gap = Math.hypot(x - m.x, z - m.z);
    D.FPDrive.reset(s, m.x, m.z, ((m.heading % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2));
    s.gx = s.tx = s.lx = x; s.gz = s.tz = s.lz = z;
    s.speed = m.speed; s.yaw = m.yaw; s.vx = R.vx; s.vz = R.vz;
    s.settled = true;
    if (moving) { s.mode = 2; s.trip = 1; s.idle = 0; s.hold = 1; }
    else if (why !== 'arrived' && gap > 3) { s.mode = 1; s.hold = 0; s.passed = false; }
    else s.since = 0;
    s.transit = gap > 8 ? 'back' : false; s.back = 6;
    if (why === 'arrived') stats.arrived++; else stats.released++;
    stats.last = why;
  }

  /** The most speed that keeps the hull off whatever stands before it. */
  function giveWay(R) {
    const m = R.m;
    if (!R.list.length) return Infinity;
    const A = R.box || (R.box = boxOf(R.type, 0.15));
    const c = Math.cos(m.heading), n = Math.sin(m.heading);
    for (let go = 0.6; go <= 6; go += 1.2) {
      if (!R.through && go > Math.hypot(R.gx - m.x, R.gz - m.z) + 0.6) break;
      if (sunk(A, m.x + c * go, m.z + n * go, m.heading, R.list) > 0.1) return Math.max(0, (go - 1.2) * 1.6);
    }
    return Infinity;
  }

  function drive(R, x, z, dt) {
    const u = R.u, v = R.v, m = R.m, S = R.size, H = R.H;
    if (Math.hypot(x - R.tx, z - R.tz) > 25) { forget(R); v.drive = null; v.apron = null; stats.dropped++; return null; }
    if (dt > 0) {
      const k = 1 - Math.exp(-5 * dt);
      R.vx += ((x - R.tx) / dt - R.vx) * k; R.vz += ((z - R.tz) / dt - R.vz) * k;
      R.tx = x; R.tz = z;
      R.t += dt;
      if (u.hp < R.hp || v.kick > 0 || (D.Combat.isImmobile && D.Combat.isImmobile(u)) || (u.order && (u.order.type === 'attack' || u.order.escort))) R.hurt = true;
      R.hp = u.hp;
      const clear = m.z - R.cz - S[2] > H.z + 0.8;
      const out = clear && (m.z - R.cz > R.fz + 1.5 || Math.abs(m.x - R.cx) > R.fx);
      if (!R.go) {
        if (!R.gate || R.gate.lift >= Math.min(H.h - 0.2, S[3] + 0.25)) { R.go = true; R.burst = 1.4; }
      }
      if (R.hurt && !R.hurry) { R.hurry = true; R.pace *= 1.4; R.accel *= 2; }
      if (clear && R.gate) { release(R.gate); R.gate = null; }
      if (R.go) {
        if ((R.look -= dt) <= 0) { R.look = 0.15; around(u, m.x, m.z, 18, R.list); }
        const cap = giveWay(R);
        R.held = cap < 0.5 ? R.held + dt : Math.max(0, R.held - dt);
        // The unit has been sent elsewhere meanwhile: follow once outside.
        if (!R.through && out) {
          const g = goalOf(u, x, z);
          if (g.left > TRIP) { R.through = true; R.gx = m.x + Math.cos(m.heading) * 4; R.gz = m.z + Math.sin(m.heading) * 4; }
        }
        let done = false;
        const n = Math.max(1, Math.ceil(dt / STEP - 1e-6));
        for (let i = 0; i < n && !done; i++) done = steer(R, m, dt / n, cap);
        R.rolled += dt;
        if (done) return handBack(R, x, z, R.through ? 'underway' : 'arrived'), null;
        if (out && (R.hurt || R.held > 2.5 || R.t > LONGEST || Math.hypot(x - m.x, z - m.z) > 30)) return handBack(R, x, z, R.hurt ? 'hit' : 'held'), null;
        if (!out && R.held > 6) R.list.length = 0, (R.look = 3); // hemmed in at the door: ease through
      }
      fumes(R, dt);
    }
    const s = R.s;
    s.x = m.x; s.z = m.z; s.heading = m.heading; s.speed = m.speed; s.yaw = m.yaw;
    v.sx = D.FPFrame.toWorldX(u.x); v.sz = D.FPFrame.toWorldZ(u.y);
    v.hull = v.aim = m.heading;
    v.indoors = m.z - R.cz < R.fz + 2.5;
    return s;
  }

  function fumes(R, dt) {
    const fx = W.fx, e = R.v.info && R.v.info.exhaust;
    if (!fx || !fx.exhaust || !e || !R.go || R.rolled > 4.5) return;
    if (R.burst > 0) R.burst -= dt;
    if ((R.puff -= dt) > 0) return;
    const hard = R.burst > 0;
    R.puff = hard ? 0.2 + Math.random() * 0.12 : 0.4 + Math.random() * 0.25;
    const m = R.m, c = Math.cos(m.heading), n = Math.sin(m.heading);
    const x = m.x - n * e[0] - c * e[2], z = m.z + c * e[0] - n * e[2];
    fx.exhaust(x, R.ground(x, z) + e[1], z, c * m.speed, n * m.speed, hard ? 0.9 : 0.5);
  }

  const kit = {
    /** Borrowed by js/fp/airrollout.js, which may need it before the tank view has run. */
    init(three) { if (!THREE) THREE = three; return THREE; },
    hallOf, goalOf, steer, fresh,
    cut(src, H, steel, end = Infinity) { return cuts.has(src) ? cuts.get(src) : slice(src, () => cutSteps(src, H, steel), end).done ? cuts.get(src) : undefined; },
    hall(H, grey, end = Infinity) {
      const key = (H.heavy ? 'h' : 'l') + grey;
      return halls.has(key) ? halls.get(key) : slice(key, () => hallSteps(H, grey, key), end).done ? halls.get(key) : undefined;
    },
    /** Hulls on their way out, as they are drawn now. */
    trips() { return [...trips.values()].map((R) => ({ u: R.u, b: R.b, m: Object.assign({}, R.m), go: R.go, open: R.gate ? R.gate.open : 0, t: R.t })); },
    seen: () => (W ? W.seen : -1),
  };

  const api = {
    stats, off: false, SIZE, hallOf, cut, due, prepare, kit,

    /**
     * Once a frame before hulls move. `env` carries { game, units, buildings, terrain, fx, eye, me, free }.
     */
    frame(three, dt, env) {
      THREE = three;
      const game = env.game;
      if (api.off || game.multiplayer || !D.Crash) { if (W) api.clear(); return; }
      const next = D.Entities.peekNextId();
      if (!W || W.game !== game) { api.clear(); W = Object.assign({ mark: next, seen: next, scan: 0 }, env); }
      else { Object.assign(W, env); W.mark = W.seen; W.seen = next; }
      if (W.seen < W.mark) W.mark = W.seen;
      if (trips.size) for (const R of trips.values()) {
        const u = R.u;
        if (u.pilot || W.units.get(u.id) !== R.v || R.v.drive !== R.s) { forget(R); R.v.apron = null; stats.dropped++; stats.last = 'taken'; }
      }
      if (gates.size) for (const G of gates.values()) stepGate(G, dt);
      // Make the doorway ready while a factory near by is at work.
      if ((W.scan -= dt) <= 0) {
        W.scan = 0.5;
        for (const b of game.buildings) {
          if (!b.buildQueue || !b.buildQueue.length || !isFactory(b)) continue;
          const v = W.buildings.get(b.id);
          if (!v || v.gateReady === (v.dress && v.dress.far ? 2 : 1) || !v.obj.visible || (D.FPDress && v.dress === undefined)) continue;
          if (Math.hypot(v.obj.position.x - W.eye.x, v.obj.position.z - W.eye.z) > REACH + 20) continue;
          if (D.FPForesee && due(b, v)) { if (!prepare(b, v, 1.5)) { W.scan = 0; break; } continue; }
          if (ready(b, v, false)) v.gateReady = v.dress && v.dress.far ? 2 : 1;
          else { W.scan = 0; break; }
        }
      }
    },

    /** The hull of a vehicle on its way out of a factory, or null to drive it as usual. */
    drive(u, v, def, x, z, dt) {
      if (!W) return null;
      if (v.drive) {
        if (!v.drive.transit) return null;
        if (v.drive.transit === 'back') {
          // A unit drawn back to the hull just handed over has not teleported.
          const s = v.drive;
          if (Math.hypot(x - s.tx, z - s.tz) > 5 && Math.hypot(x - s.x, z - s.z) < 20) { s.gx = s.tx = s.lx = x; s.gz = s.tz = s.lz = z; }
          if ((s.back -= dt) <= 0 || (s.back < 5 && Math.hypot(x - s.x, z - s.z) < 6)) s.transit = false;
          return null;
        }
        const R = trips.get(u);
        return R ? drive(R, x, z, dt) : null;
      }
      if (u.id < W.mark) return null;
      const R = start(u, v, def, x, z);
      return R ? drive(R, x, z, 0) : null;
    },

    /** Whether unit `u` is being drawn on its way out. */
    has(u) { return trips.size > 0 && trips.has(u) && !u.pilot; },
    busy() { return trips.size + gates.size; },
    gate(id) { return gates.get(id) || null; },
    trip(u) { return trips.get(u) || null; },

    /** A vehicle lost on its way out leaves its wreck where the simulation had it, unless it was well clear. */
    gone(v) {
      const R = v.u && trips.get(v.u);
      if (!R) return;
      const m = R.m;
      forget(R);
      v.apron = null;
      stats.dropped++;
      if (m.z - R.cz - R.size[2] < R.H.z + 2 && Math.abs(m.x - R.cx) < R.wall) {
        const x = D.FPFrame.toWorldX(v.u.x), z = D.FPFrame.toWorldZ(v.u.y);
        R.s.x = x; R.s.z = z;
        v.obj.position.set(x, W.terrain.heightAt(x, z), z);
        v.obj.rotation.x = v.obj.rotation.z = 0;
        v.obj.visible = true;
      }
    },

    /** Turn the tracks of a hull still on the factory floor, raising no dust. */
    roll(v, x, z, dt) {
      const was = v.rolled || (v.rolled = { x, z, hull: v.hull, run: [0, 0], under: ['sand', 'sand'] });
      const travel = (x - was.x) * Math.cos(v.hull) + (z - was.z) * Math.sin(v.hull), turn = diff(was.hull, v.hull);
      was.x = x; was.z = z; was.hull = v.hull;
      if (dt > 0 && D.FPWW1 && D.FPWW1.run) D.FPWW1.run(v.obj, travel, turn, dt);
    },

    /** Shut a gate at once, before its building falls. */
    shut(id) { const G = gates.get(id); if (G) closeGate(G); },

    clear() {
      if (D.AirRollout && D.AirRollout.note && W) D.AirRollout.note(W.game);
      for (const R of [...trips.values()]) { forget(R); R.v.apron = null; R.v.drive = null; }
      for (const G of [...gates.values()]) closeGate(G);
      if (W) for (const v of W.units.values()) if (v.apron) v.apron = null;
      W = null;
    },
  };
  D.FPRollout = api;
})(typeof window !== 'undefined' ? window : globalThis);
