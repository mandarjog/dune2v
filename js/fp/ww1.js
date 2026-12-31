/* global Dune2 */
/**
 * First World War armor for every vehicle. Each house fields one nation's tanks:
 * Atreides the United States, Harkonnen Germany and Ordos the United Kingdom.
 * Models face local -z and sit on y = 0, in meters.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let THREE = null;
  const HALF = Math.PI / 2;
  const TAU = Math.PI * 2;
  const nations = {};

  const NATION_OF = { atreides: 'usa', harkonnen: 'ger', ordos: 'uk' };

  // ---------- liveries ----------
  const LIVERY = {
    // Olive drab with a two-tone soft camouflage, as on the Tank Corps' 1918 machines.
    usa: {
      country: 'United States', base: '#5c5634', trim: '#4a452c', accent: '#8a2a20',
      scheme: { camo: ['#6c6040', '#46472e', 0.85, false] }, camo: 1,
    },
    // Field grey under hand-painted 1918 camouflage patches.
    ger: {
      country: 'Germany', base: '#5d5f55', trim: '#484a43', accent: '#151515',
      scheme: { camo: ['#6a5440', '#4c5444', 0.8, false] }, camo: 1,
    },
    // Khaki brown with the white-red-white recognition stripes.
    uk: {
      country: 'United Kingdom', base: '#6b5a3e', trim: '#54462f', accent: '#8c2a1e',
      scheme: { camo: ['#5a4c34', '#7a6a4a', 0.6, false] }, camo: 1,
    },
  };

  function livery(id) {
    if (D.FPArmor.shared) D.FPArmor.shared('n' + id, !nations[id]);
    if (nations[id]) return nations[id];
    const A = D.FPArmor;
    const L = LIVERY[id];
    const p = A.paint;
    const N = Object.assign({ id }, L, {
      mat: A.material(L.scheme),
      ground: A.material(Object.assign({}, L.scheme, { ground: true })),
      plate: p('plate', L.base, { camo: L.camo }),
      frame: p('plate', L.base, { camo: L.camo, framed: true }),
      plain: p('paint', L.base, { camo: L.camo }),
      trim: p('paint', L.trim),
      trimPlate: p('plate', L.trim, { scale: 2.4 }),
      strap: p('paint', L.trim, { wear: 0.8 }),
      steel: p('steel', '#5a5752'),
      gun: p('steel', '#3a3836'),
      // On tracks, `wear` tells the ground-view shader which part of the running gear this is.
      track: p('track', '#4c4640'),
      trackIn: p('track', '#2a2622', { wear: 0 }),
      link: p('track', '#4c4640', { wear: 0.5 }),
      grouser: p('track', '#4c4640', { wear: 1 }),
      pin: p('track', '#4c4640', { wear: 0.8 }),
      rust: p('track', '#5a3a26'),
      wood: p('wood', '#5e4c3a'),
      wood2: p('wood', '#4e3a28'),
      cloth: p('cloth', '#665c45'),
      rope: p('cloth', '#8a7a5a'),
      // Grimy frame members inside open tracks, and the worn sill of a mud chute.
      girder: p('paint', L.base, { wear: 0.35 }),
      sill: p('paint', '#5a4a38', { wear: 0.1 }),
      hole: p('void', '#050505'),
      white: p('mark', '#aaa28e'),
      black: p('mark', '#161514'),
      red: p('mark', '#8e261c'),
      yellow: p('mark', '#b48a2a'),
      blue: p('mark', '#2c4a7a'),
      brass: p('brass', '#a08048'),
      lamp: p('mark', '#8d8a80'),
    });
    nations[id] = N;
    return N;
  }

  // ---------- fittings seen up close ----------
  // These replace plainer parts on the near model only. The plain parts keep their
  // slots, emptied, and the new ones are added last, so every other part keeps its weathering.

  function refine(k, plain, fine) {
    if (k.low) return plain();
    const n = k.list.length;
    plain();
    for (let i = n; i < k.list.length; i++) {
      const e = k.list[i];
      if (e.make) k.list[i] = { make: () => e.make().map((q) => ((q.g = blank()), q)) };
      else e.g = blank();
    }
    (k.later = k.later || []).push(fine);
  }
  function blank() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    return g;
  }
  function soup(pos, nor) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return g;
  }

  /**
   * Smooth sheet through the grid at(i, j), i in 0..ni and j in 0..nj. With `ring` the
   * sheet closes around j. `inside(i, j)` is a point behind the sheet, which it faces away from.
   */
  function sheet(k, mat, ni, nj, at, inside, ring, shade) {
    const P = [];
    for (let i = 0; i <= ni; i++) {
      P.push([]);
      for (let j = 0; j <= nj; j++) P[i].push(new THREE.Vector3(...at(i, ring ? j % nj : j)));
    }
    const I = (i) => Math.max(0, Math.min(ni, i));
    const J = (j) => (ring ? (j + nj) % nj : Math.max(0, Math.min(nj, j)));
    const Nn = [], u = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Vector3();
    let facing = 0;
    for (let i = 0; i <= ni; i++) {
      Nn.push([]);
      for (let j = 0; j <= nj; j++) {
        u.subVectors(P[i][J(j + 1)], P[i][J(j - 1)]);
        v.subVectors(P[I(i + 1)][j], P[I(i - 1)][j]);
        const n = new THREE.Vector3().crossVectors(u, v);
        c.set(...inside(i, ring ? j % nj : j));
        const away = c.subVectors(P[i][j], c);
        if (n.lengthSq() < 1e-14) n.copy(away);
        n.normalize();
        facing += n.dot(away);
        Nn[i].push(n);
      }
    }
    const flip = facing < 0;
    const pos = [], nor = [], sh = [];
    const put = (i, j) => {
      const p = P[i][j], n = Nn[i][j], f = flip ? -1 : 1;
      pos.push(p.x, p.y, p.z);
      nor.push(n.x * f, n.y * f, n.z * f);
      if (shade) sh.push(shade(i, ring ? j % nj : j));
    };
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
      if (flip) put(i, j), put(i + 1, j + 1), put(i, j + 1), put(i, j), put(i + 1, j), put(i + 1, j + 1);
      else put(i, j), put(i, j + 1), put(i + 1, j + 1), put(i, j), put(i + 1, j + 1), put(i + 1, j);
    }
    k.add(mat, soup(pos, nor));
    if (shade) k.list[k.list.length - 1].shade = sh;
    return k;
  }

  /** Faceted solid from quads, each turned to face away from `mid` (or toward `dir`). */
  function facets() {
    const pos = [], nor = [];
    const quad = (A, B, C, E, dir) => {
      const a = new THREE.Vector3(...A), n = new THREE.Vector3().subVectors(new THREE.Vector3(...C), a).cross(new THREE.Vector3(...E).sub(new THREE.Vector3(...B)));
      if (n.lengthSq() < 1e-14) return;
      n.normalize();
      if (n.x * dir[0] + n.y * dir[1] + n.z * dir[2] < 0) ([B, E] = [E, B]), n.negate();
      for (const q of [A, B, C, A, C, E]) pos.push(...q), nor.push(n.x, n.y, n.z);
    };
    return { quad, done: (k, mat) => pos.length && k.add(mat, soup(pos, nor)) };
  }

  /** Polyline with its corners rounded off to about radius R. */
  function bent(pts, R, steps) {
    const V = pts.map((p) => new THREE.Vector3(...p));
    const out = [V[0]];
    for (let i = 1; i < V.length - 1; i++) {
      const a = V[i - 1].clone().sub(V[i]), b = V[i + 1].clone().sub(V[i]);
      const r = Math.min(R, a.length() * 0.48, b.length() * 0.48);
      const A = V[i].clone().addScaledVector(a.normalize(), r), B = V[i].clone().addScaledVector(b.normalize(), r);
      const n = steps || 5;
      for (let s = 0; s <= n; s++) {
        const t = s / n;
        out.push(A.clone().multiplyScalar((1 - t) * (1 - t)).addScaledVector(V[i], 2 * t * (1 - t)).addScaledVector(B, t * t));
      }
    }
    out.push(V[V.length - 1]);
    return out.map((p) => p.toArray());
  }

  /** Round pipe of radius r along a path of points. */
  function pipe(k, mat, r, path, seg) {
    const V = path.map((p) => new THREE.Vector3(...p));
    const n = V.length - 1;
    const T = V.map((p, i) => V[Math.min(n, i + 1)].clone().sub(V[Math.max(0, i - 1)]).normalize());
    let a = new THREE.Vector3(Math.abs(T[0].x) < 0.8 ? 1 : 0, Math.abs(T[0].x) < 0.8 ? 0 : 1, 0);
    const F = T.map((t) => {
      a = a.clone().addScaledVector(t, -a.dot(t)).normalize();
      return [a, new THREE.Vector3().crossVectors(t, a)];
    });
    seg = seg || 10;
    sheet(k, mat, n, seg, (i, j) => {
      const q = (j / seg) * TAU;
      return V[i].clone().addScaledVector(F[i][0], Math.cos(q) * r).addScaledVector(F[i][1], Math.sin(q) * r).toArray();
    }, (i) => V[i].toArray(), true);
  }

  /** Turned solid about the axis from `at` along `dir`; the profile's second value runs along dir. */
  function turnAlong(k, mat, pts, at, dir, seg) {
    const s = D.FPArmor.kit(k.mat, 0, false);
    s.spun(mat, pts, 0, 0, 0, seg || 12);
    const g = s.list[0].g;
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir).normalize()));
    k.add(mat, g, at[0], at[1], at[2]);
  }
  /** Turned solid running aft (+z). */
  const aft = (k, mat, pts, x, y, z, seg) => k.fore(mat, pts.map(([r, f]) => [r, -f]).reverse(), x, y, z, seg);

  /** Every mouth the exhaust leaves by, for js/fp/exhaust.js. */
  function mouthOf(k, at, dir, r) {
    const l = Math.hypot(dir[0], dir[1], dir[2]);
    if (l > 0 && isFinite(l + at[0] + at[1] + at[2] + r)) (k.pipes || (k.pipes = [])).push({ at: at.slice(), dir: dir.map((c) => c / l), r });
  }
  /** Open mouth of an exhaust pipe ending at `at`, facing `dir`. */
  function outlet(k, N, r, at, dir, seg) {
    mouthOf(k, at, dir, r);
    seg = seg || 12;
    turnAlong(k, N.gun, [[r * 0.98, -r * 1.6], [r * 1.12, -r * 1.4], [r * 1.12, -r * 0.15], [r * 1.02, 0], [r * 0.8, 0]], at, dir, seg);
    turnAlong(k, N.hole, [[r * 0.8, 0], [r * 0.8, -r * 1.5], [0, -r * 1.5]], at, dir, seg);
  }
  /** Flange where a pipe leaves the hull at `at`, facing out along `dir`. */
  function flange(k, N, r, at, dir) {
    turnAlong(k, N.gun, [[r * 1.7, -r], [r * 1.7, r * 0.3], [r * 1.5, r * 0.5], [r * 1.15, r * 0.5], [r * 1.1, r * 1.1], [r * 0.95, r * 1.2]], at, dir, 10);
  }
  /** Silencer along z with dished ends and two clamping bands. `foot(z)` is where its legs land. */
  function silencer(k, N, x, y, z, R, len, r, foot) {
    const h = len / 2, e = Math.min(R * 0.4, len * 0.1);
    aft(k, N.rust, [[r * 0.9, -h], [R * 0.8, -h + e * 0.3], [R, -h + e], [R, h - e], [R * 0.8, h - e * 0.3], [r * 0.9, h]], x, y, z, 14);
    for (const t of [-0.28, 0.28]) {
      const f = z + len * t;
      aft(k, N.gun, [[R - 0.004, -0.03], [R + 0.012, -0.018], [R + 0.012, 0.018], [R - 0.004, 0.03]], x, y, f, 14);
      if (foot) {
        const to = foot(f);
        k.rod(N.gun, 0.022, [x, y, f], to, 6);
      }
    }
  }
  /** Exhaust pipe through `pts` with rounded bends, ending in an open mouth. */
  function tailpipe(k, N, r, pts, R) {
    const path = bent(pts, R || r * 2.2);
    const n = path.length - 1;
    const a = new THREE.Vector3(...path[n - 1]), b = new THREE.Vector3(...path[n]);
    const d = b.clone().sub(a).normalize();
    path[n] = b.clone().addScaledVector(d, -r * 1.55).toArray();
    pipe(k, N.rust, r, path, 10);
    outlet(k, N, r, pts[pts.length - 1], d.toArray(), 10);
  }
  /** Upright stack from y0 to y1 with a base flange, a band and a rolled, open crown. */
  function stack(k, N, x, z, y0, y1, r0, r1, crown) {
    mouthOf(k, [x, y1, z], [0, 1, 0], r1);
    const C = crown || r1 * 1.15, lip = crown ? 0.1 : 0.06;
    k.spun(N.rust, [[r0, y0], [r1, y1 - lip]], x, 0, z, 16);
    k.spun(N.gun, [[r0 * 1.5, y0 - 0.02], [r0 * 1.5, y0 + 0.03], [r0 * 1.4, y0 + 0.05], [r0 * 1.08, y0 + 0.06], [r0, y0 + 0.14]], x, 0, z, 16);
    const m = y0 + (y1 - y0) * 0.5, rm = (r0 + r1) / 2;
    k.spun(N.gun, [[rm - 0.005, m - 0.03], [rm + 0.012, m - 0.02], [rm + 0.012, m + 0.02], [rm - 0.005, m + 0.03]], x, 0, z, 16);
    k.spun(N.gun, [[r1 - 0.005, y1 - lip - 0.02], [C * 0.95, y1 - lip], [C, y1 - 0.015], [C - 0.012, y1], [r1 * 0.82, y1]], x, 0, z, 16);
    k.spun(N.hole, [[r1 * 0.82, y1], [r1 * 0.82, y1 - 0.25], [0, y1 - 0.25]], x, 0, z, 16);
  }

  /**
   * Mud chute in a side plate at x: a tapered opening inside a raised rim. Its inner
   * walls and sloping sill fall away into the dark, as if cut through the plate.
   */
  function chute(k, N, x, y, z, len, h, deep) {
    const s = x < 0 ? -1 : 1, L = len / 2, H = h / 2, D = deep || 0.04, c = h * 0.2, t = Math.max(0.025, h * 0.13);
    // Outline (along, up), counter-clockwise; narrower at the sill.
    const O = [[-L * 0.78, -H], [L * 0.78, -H], [L, H * 0.15], [L, H - c], [L - c, H], [-L + c, H], [-L, H - c], [-L, H * 0.15]];
    const grow = (g) => O.map(([u, v]) => [u + Math.sign(u) * g, v + Math.sign(v) * g]);
    const lift = (v) => D * (0.8 + 0.4 * ((v + H) / h)); // deeper above
    const P = ([u, v], d) => [x + s * d, y + v, z + u];
    // The dark throat sits higher than the mouth, leaving a broad sill below.
    const throat = O.map(([u, v]) => [u * 0.84, v * 0.72 + H * 0.2]);
    const mid = grow(t * 0.6), out = grow(t);
    const rim = facets(), dark = facets();
    for (let i = 0; i < O.length; i++) {
      const j = (i + 1) % O.length;
      const mu = (O[i][0] + O[j][0]) / 2, mv = (O[i][1] + O[j][1]) / 2;
      const d0 = lift(O[i][1]), d1 = lift(O[j][1]);
      rim.quad(P(O[i], d0), P(O[j], d1), P(mid[j], d1), P(mid[i], d0), [s, 0, 0]);
      rim.quad(P(mid[i], d0), P(mid[j], d1), P(out[j], -0.005), P(out[i], -0.005), [s, mv * 4, mu]);
      dark.quad(P([0, H * 0.2], 0.006), P(throat[i], 0.006), P(throat[j], 0.006), P(throat[j], 0.006), [s, 0, 0]);
    }
    dark.done(k, N.hole);
    sheet(k, N.sill, 1, O.length, (i, j) => (i ? P(throat[j], 0.006) : P(O[j], lift(O[j][1]))), (i, j) => P([O[j][0] * 2, O[j][1] * 3], -0.5), true,
      (i, j) => (i ? 0.08 : O[j][1] < 0 ? 0.8 : 0.45));
    rim.done(k, N.strap);
  }

  /** Bottom and top of a closed (z, y) outline at z. */
  function span(pts, z) {
    let lo = Infinity, hi = -Infinity;
    pts.forEach((q, j) => {
      const r = pts[(j + 1) % pts.length];
      if ((q[0] - z) * (r[0] - z) <= 0 && q[0] !== r[0]) {
        const y = q[1] + ((r[1] - q[1]) * (z - q[0])) / (r[0] - q[0]);
        lo = Math.min(lo, y), hi = Math.max(hi, y);
      }
    });
    return [lo, hi];
  }

  /**
   * What fills an open track up close: a dark web set back toward the hull and a thin
   * lining under the links, leaving a recess for the wheels and the frame.
   */
  function recess(k, N, x, w, circles) {
    const A = D.FPArmor, s = x < 0 ? -1 : 1;
    const core = w * 0.4;
    k.side(N.trackIn, A.wrap(circles, -0.03), core, x - s * (w / 2 - 0.02 - core / 2), 0.01);
    const o = A.wrap(circles, -0.022);
    const i = o.map((q, n) => {
      const p0 = o[(n + o.length - 1) % o.length], p1 = o[(n + 1) % o.length];
      const dz = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dz, dy) || 1;
      return [q[0] - (dy / l) * 0.045, q[1] + (dz / l) * 0.045];
    });
    const x0 = x - s * (w / 2 - 0.03), x1 = x + s * (w / 2 - 0.03);
    const F = facets();
    const P = (X, q) => [X, q[1], q[0]];
    o.forEach((q, n) => {
      const m = (n + 1) % o.length, r = o[m], nz = r[1] - q[1], ny = q[0] - r[0];
      F.quad(P(x0, q), P(x1, q), P(x1, r), P(x0, r), [0, ny, nz]);
      F.quad(P(x0, i[n]), P(x1, i[n]), P(x1, i[m]), P(x0, i[m]), [0, -ny, -nz]);
      F.quad(P(x1, q), P(x1, r), P(x1, i[m]), P(x1, i[n]), [s, 0, 0]);
    });
    F.done(k, N.trackIn);
  }

  /** Flat bar in the (z, y) plane from a to b, `t` thick and `w` wide, centered at x. */
  function bar(k, mat, x, a, b, t, w, bevel) {
    const dz = b[0] - a[0], dy = b[1] - a[1];
    k.box(mat, w, t, Math.hypot(dz, dy), x, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2, Math.atan2(-dy, dz), 0, 0, bevel != null ? bevel : 0.012);
  }
  /** Coil spring between two points. */
  function coil(k, mat, a, b, R, turns) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), L = d.length();
    const pts = [[R * 0.5, 0]];
    for (let i = 0; i < turns; i++) {
      const f = (i / turns) * L, st = L / turns;
      pts.push([R, f + st * 0.45], [R * 0.62, f + st]);
    }
    turnAlong(k, mat, pts, a, d.toArray(), 6);
  }
  /** Roller carrying the top run of a track. */
  function roller(k, N, x, y, z, R, back) {
    const s = x < 0 ? -1 : 1, X = Math.abs(x);
    wheel(k, z, y, R, () => {
      k.disc(N.girder, [[R, X - back], [R, X], [R * 0.75, X], [R * 0.6, X - 0.015], [R * 0.25, X - 0.015]], 0, y, z, s, 12);
      k.disc(N.steel, [[R * 0.32, X - 0.015], [R * 0.26, X + 0.012], [0, X + 0.012]], 0, y, z, s, 6);
    });
  }

  /** Sprung bogies, a braced frame and return rollers inside an open track. */
  function girder(k, N, x, w, circles, road, plated) {
    const s = x < 0 ? -1 : 1, pts = D.FPArmor.wrap(circles, 0);
    const [z0, z1, n, r] = road;
    const ends = circles.slice().sort((a, b) => a[0] - b[0]);
    const A = ends[0], B = ends[ends.length - 1];
    const gx = x + s * (w / 2 - 0.09), gw = 0.08;
    const step = (z1 - z0) / Math.max(1, n - 1);
    const gy = r * 2 + 0.1; // top of the bogies
    const top = (z) => span(pts, z)[1] - 0.07;
    const za = z0 - step * 0.4, zb = z1 + step * 0.4;
    // Arms out to the end axles.
    bar(k, N.girder, gx - s * 0.03, [za + 0.1, gy], [A[0], A[1]], 0.11, 0.06, 0);
    bar(k, N.girder, gx - s * 0.03, [zb - 0.1, gy], [B[0], B[1]], 0.11, 0.06, 0);
    // Rail under the top run, carrying the return rollers.
    const R = Math.max(0.05, Math.min(0.085, (top(0) - gy) * 0.2));
    const rail = (z) => top(z) - R * 2 - 0.04;
    bar(k, N.girder, gx - s * 0.02, [za, rail(za)], [zb, rail(zb)], 0.08, gw, 0.01);
    bar(k, N.girder, gx - s * 0.03, [za + 0.03, rail(za)], [A[0], A[1]], 0.08, 0.06, 0);
    bar(k, N.girder, gx - s * 0.03, [zb - 0.03, rail(zb)], [B[0], B[1]], 0.08, 0.06, 0);
    const per = n >= 10 ? 3 : 2, bays = Math.floor(n / per);
    for (let b = 0; b < bays; b++) {
      const a = z0 + b * per * step, e = a + (per - 1) * step, c = (a + e) / 2;
      // Bogie frame over its wheels, with a pivot boss.
      if (!plated) {
        k.side(N.girder, [[a - r * 0.5, r + 0.04], [e + r * 0.5, r + 0.04], [e + r * 0.3, gy - 0.02], [c + step * 0.5, gy + 0.05], [c - step * 0.5, gy + 0.05], [a - r * 0.3, gy - 0.02]], gw, gx, 0.01);
        k.disc(N.steel, [[0.045, 0], [0.038, 0.025], [0, 0.025]], gx + s * gw * 0.5, gy - 0.01, c, s, 8);
      }
      const y0 = gy + 0.04, y1 = rail(c) - 0.03, room = y1 - y0;
      roller(k, N, gx + s * 0.03, top(c) - R, c, R, 0.18);
      if (room < 0.06) continue;
      // A pair of coil springs between guide posts.
      for (const o of [-1, 1]) {
        coil(k, N.steel, [gx, y0 - 0.02, c + o * 0.075], [gx, y1 + 0.01, c + o * 0.075], 0.05, Math.max(2, Math.min(5, Math.round(room / 0.06))));
        bar(k, N.girder, gx - s * 0.01, [c + o * 0.17, y0 - 0.04], [c + o * 0.17, y1 + 0.02], 0.06, 0.06, 0);
      }
      if (b < bays - 1) {
        const m = e + step / 2;
        bar(k, N.girder, gx - s * 0.06, [c + 0.17, y1], [m + 0.12, y0 - 0.06], 0.06, 0.04, 0);
        bar(k, N.girder, gx - s * 0.06, [m - 0.12, y0 - 0.06], [m + (e - a) / 2 + step / 2 - 0.17, y1], 0.06, 0.04, 0);
      }
    }
  }

  /** Rolled canvas, cinched by two straps, with the turns of the roll showing at each end. */
  function rolled(k, N, x, y, z, len, along) {
    const R = 0.15, h = len / 2;
    const W = (a, u, v) => (along ? [x + u, y + 0.135 + v, z + a] : [x + a, y + 0.135 + v, z + u]);
    const pinch = (a) => Math.min(Math.abs(a - len * 0.3), Math.abs(a + len * 0.3));
    const rad = (a, q) => {
      const d = pinch(a), e = Math.max(0, Math.min(1, (h - Math.abs(a)) / 0.07));
      const swell = 0.86 + 0.2 * (1 - Math.exp(-(d * d) / 0.012));
      return R * swell * (0.86 + 0.14 * Math.sqrt(e)) * (1 + 0.035 * Math.sin(q * 3 + a * 7));
    };
    // Slightly slumped onto the deck.
    const at = (a, q, f) => {
      const r = rad(a, q) * f;
      return W(a, Math.cos(q) * r * 1.06, Math.max(-0.14, Math.sin(q) * r * 0.94));
    };
    const st = [-h, -h + 0.025, -h + 0.07];
    for (const c of [-0.3, 0.3]) for (const o of [-0.12, -0.05, 0, 0.05, 0.12]) if (Math.abs(len * c + o) < h - 0.09) st.push(len * c + o);
    st.push(0, h - 0.07, h - 0.025, h);
    st.sort((p, q) => p - q);
    const seg = 12;
    sheet(k, N.cloth, st.length - 1, seg, (i, j) => at(st[i], (j / seg) * TAU, 1), (i) => W(st[i], 0, 0), true,
      (i) => 0.72 + 0.3 * (1 - Math.exp(-(pinch(st[i]) ** 2) / 0.006)));
    for (const e of [-1, 1]) {
      // Turns of the roll, each set a little deeper than the last.
      const rings = [[1, 0, 1], [0.84, 0.012, 0.95], [0.7, -0.004, 0.55], [0.52, 0.01, 0.95], [0.36, -0.006, 0.55], [0.16, -0.015, 0.6], [0.01, -0.025, 0.35]];
      sheet(k, N.cloth, rings.length - 1, seg, (i, j) => {
        const q = (j / seg) * TAU, f = rings[i][0] * (i && i < 6 ? 0.9 + 0.1 * (j / seg) : 1);
        return at(e * (h + rings[i][1]), q, f);
      }, () => W(0, 0, 0), true, (i) => rings[i][2]);
    }
    for (const c of [-0.3, 0.3]) {
      const a = len * c;
      sheet(k, N.wood2, 2, seg, (i, j) => at(a + (i - 1) * 0.024, (j / seg) * TAU, i === 1 ? 1.07 : 1.03), () => W(a, 0, 0), true);
    }
  }

  /**
   * Tarpaulin thrown over a stack of supplies and lashed down across z at `ropes`.
   * The cloth shows the lumps beneath, draws in under the ropes and hangs in folds.
   */
  function tarpaulin(k, N, x, y, z, w, h, d, ropes) {
    const hw = w / 2, hd = d / 2, r = 0.24;
    // Distance along the drape from the middle, mapped to (reach, drop, hang).
    const drape = (t, half) => {
      const flat = half - r, arc = r * HALF, side = h - r, s = Math.abs(t) * (flat + arc + side), g = Math.sign(t) || 1;
      if (s <= flat) return [g * s, 0, 0];
      if (s <= flat + arc) {
        const a = (s - flat) / r;
        return [g * (flat + r * Math.sin(a)), r * (1 - Math.cos(a)), 0.4 * (a / HALF)];
      }
      const f = (s - flat - arc) / side;
      return [g * (half + 0.05 * f), r + f * side, 0.4 + 0.6 * f];
    };
    const near = (zz) => Math.min(...ropes.map((q) => Math.abs(zz - q)));
    const surf = (u, v) => {
      let [px, dx, hx] = drape(u, hw), [pz, dz, hz] = drape(v, hd);
      const drop = Math.min(h, Math.max(dx, dz) + 0.25 * Math.min(dx, dz));
      const hang = Math.max(hx, hz);
      // Pull the corners in.
      const corner = Math.min(hx, hz);
      px *= 1 - corner * 0.06, pz *= 1 - corner * 0.06;
      const tie = Math.exp(-((near(z + pz) / 0.14) ** 2));
      // Crates of uneven height under the cloth.
      const lump = 0.1 * Math.tanh(2.5 * Math.sin((px / hw) * 2.2 + 0.9) * Math.cos((pz / hd) * 1.9 - 0.5)) - 0.03;
      const crown = 0.06 * (1 - (px / hw) ** 2) * (1 - (pz / hd) ** 2);
      // Folds run down the skirts and fan out from the ropes.
      const along = hx > hz ? pz : px;
      const fold = Math.sin(along * 11 + Math.sin(along * 3.7) * 2.2 + drop * 4) * 0.65 + Math.sin(along * 19 + 1 - drop * 5) * 0.35;
      const crease = Math.sin(px * 10 + near(z + pz) * 9) * 0.6 + Math.sin(px * 6 - pz * 9) * 0.4;
      const out = hang * (0.045 * fold) - tie * 0.06 * Math.min(1, hx * 2);
      px += Math.sign(px) * out * Math.min(1, hx * 2);
      pz += Math.sign(pz) * out * Math.min(1, hz * 2);
      const up = (1 - hang * 0.8) * (lump + crown - tie * 0.07 + crease * 0.02 - 0.06);
      const hem = hang > 0.9 ? 0.03 + 0.025 * Math.sin(along * 5) : 0;
      const sh = 1 + hang * fold * 0.3 + (1 - hang) * crease * 0.14 - tie * 0.28 - hang * 0.1;
      return [x + px, y + h + up - drop + hem * (hang - 0.9) * 10, z + pz, sh];
    };
    // Sample more densely over the shoulders and at the ropes.
    const axis = (half, n, marks) => {
      const flat = half - r, total = flat + r * HALF + h - r, L = [];
      for (let i = 0; i <= n; i++) L.push(-1 + (2 * i) / n);
      for (const m of marks) for (const o of [-0.1, 0, 0.1]) L.push((m - z + o) / total);
      return L.sort((a, b) => a - b).filter((q, i, A) => !i || q - A[i - 1] > 0.012);
    };
    const U = axis(hw, Math.round(w * 13), []), V = axis(hd, Math.round(d * 13), ropes);
    const G = U.map((u) => V.map((v) => surf(u, v)));
    sheet(k, N.cloth, U.length - 1, V.length - 1, (i, j) => G[i][j].slice(0, 3), (i, j) => [x + (G[i][j][0] - x) * 0.5, y + 0.1, z + (G[i][j][2] - z) * 0.5], false, (i, j) => G[i][j][3]);
    const total = hd - r + r * HALF + h - r;
    for (const q of ropes) {
      const path = [];
      for (let i = 0; i <= 28; i++) {
        const p = surf(-1 + i / 14, (q - z) / total);
        const o = new THREE.Vector3(p[0] - x, (p[1] - y) * 2.5, 0).normalize().multiplyScalar(0.014);
        path.push([p[0] + o.x, p[1] + o.y, p[2]]);
      }
      pipe(k, N.rope, 0.02, path, 6);
    }
  }

  /** Canvas awning over hoops, sagging between them. */
  function awning(k, N, half, z0, z1) {
    const prof = (zz) => 3.7 - 0.25 * Math.max(0, Math.abs(zz) - 0.4);
    const hoops = [z0, -0.4, 0.4, z1];
    const ni = 10, nj = 18;
    const at = (i, j) => {
      const xx = -half + (2 * half * i) / ni, zz = z0 + ((z1 - z0) * j) / nj;
      let b = 0;
      while (b < 2 && zz > hoops[b + 1]) b++;
      const t = (zz - hoops[b]) / (hoops[b + 1] - hoops[b]);
      const sag = Math.sin(t * Math.PI) * (0.035 + 0.025 * Math.cos((xx / half) * 1.5));
      const wr = 0.006 * Math.sin(xx * 7 + zz * 5) * Math.sin(t * Math.PI);
      return [xx, prof(zz) - sag + wr, zz];
    };
    sheet(k, N.cloth, ni, nj, at, (i, j) => { const p = at(i, j); return [p[0], p[1] - 1, p[2]]; }, false,
      (i, j) => 0.9 + 0.1 * Math.sin(i * 1.7 + j * 0.8));
    sheet(k, N.cloth, ni, nj, (i, j) => { const p = at(i, j); return [p[0], p[1] - 0.02, p[2]]; }, (i, j) => { const p = at(i, j); return [p[0], p[1] + 1, p[2]]; }, false, () => 0.75);
    for (const zz of hoops) k.rod(N.steel, 0.025, [-1.22, prof(zz) - 0.045, zz * 0.97], [1.22, prof(zz) - 0.045, zz * 0.97], 6);
    for (const s of [-1, 1]) pipe(k, N.steel, 0.025, hoops.map((zz) => [s * 1.2, prof(zz) - 0.05, zz * 0.97]), 6);
  }

  // ---------- common fittings ----------

  /** A running track around circles [[z, y, r]], centered at x. */
  function track(k, N, x, w, circles, o) {
    o = o || {};
    const A = D.FPArmor;
    if (x > 0 && laying && laying.k === k) laying.treads.push({ x, w, pts: A.wrap(circles, 0) });
    const slab = () => k.side(N.trackIn, A.wrap(circles, -0.03), w - 0.04, x, 0.01);
    if (o.open) refine(k, slab, () => recess(k, N, x, w, circles));
    else slab();
    if (k.low) {
      k.side(N.link, A.wrap(circles, 0.03), w, x, 0);
      return;
    }
    const outline = A.wrap(circles, 0);
    const path = A.walk(outline, o.pitch || 0.2);
    const L = A.loop(outline);
    if (laying && laying.k === k) laying.run = { row: L.row, total: L.total, pitch: path[0].len };
    const waves = Math.max(2, Math.round(L.total / 2.3));
    for (const q of path) {
      const along = q.s + q.len / 2;
      const [a, b, da, db] = L.sample(along);
      const s = { a, b, da, db, len: q.len };
      // Outward normal of a counter-clockwise walk in (z, y) is (db, -da).
      const rx = Math.atan2(-s.db, s.da);
      const nz = s.db, ny = -s.da;
      k.run = [a, b, along, 1];
      // Uneven wear along the run lets the eye follow it at speed.
      const f = (along / L.total) * TAU;
      k.tint = 1 + 0.45 * Math.sin(f * waves) + 0.25 * Math.sin(f * (waves * 2 + 1) + 1) + 0.2 * Math.sin(along * 91.7);
      k.bit(N.link, w, 0.05, s.len * 0.86, x, s.b + ny * 0.01, s.a + nz * 0.01, rx);
      k.bit(N.grouser, w * 0.96, 0.05, 0.035, x, s.b + ny * 0.055 + s.db * 0.03, s.a + nz * 0.055 + s.da * 0.03, rx);
      k.bit(N.pin, 0.03, 0.04, s.len * 0.5, x + w / 2, s.b - ny * 0.01, s.a - nz * 0.01, rx);
      k.bit(N.pin, 0.03, 0.04, s.len * 0.5, x - w / 2, s.b - ny * 0.01, s.a - nz * 0.01, rx);
    }
    k.run = k.tint = null;
  }

  /** Build a wheel that turns with the track as it runs. */
  function wheel(k, z, y, r, make) {
    if (!k.low) k.run = [z, y, r, 2];
    make();
    k.run = null;
  }

  /**
   * Cast wheel seen from outside (+1 or -1 along x). Its face lies `x` out from the
   * centre line; `back` is how far its rim runs inward. o: { n spokes, hub, reach, web, tyre }.
   */
  function castWheel(k, N, mat, x, y, z, R, back, o) {
    o = o || {};
    const s = x < 0 ? -1 : 1, X = Math.abs(x);
    const seg = R > 0.4 ? 24 : R > 0.25 ? 20 : 16;
    const n = o.n || 6, hub = o.hub || R * 0.26, reach = o.reach || R * 0.16, d = Math.min(0.035, R * 0.1);
    const rim = R * (o.rim || 0.8);
    const at = (m, pts, sg) => k.disc(m, pts.map(([r, h]) => [r, X + h]), 0, y, z, s, sg || seg);
    // Steel tyre, then the rim dropping to the web.
    at(N.gun, [[R, -back], [R, -d * 0.3], [R - d, 0]]);
    at(mat, [[R - d, 0], [rim + d * 0.3, 0], [rim, -d]]);
    at(o.web || N.hole, [[rim + 0.002, -d], [hub * 0.9, -d]]);
    const spoke = (m, which) => k.spokes(m, n, hub * 0.8, rim + d * 0.3, R * (o.w || 0.24), R * (o.w || 0.24) * 0.7, X - d * 0.25, X - d - 0.005, 0, y, z, s, which);
    spoke(o.spoke || mat, (i) => i > 0);
    spoke(N.steel, (i) => i === 0); // one bright spoke shows the wheel turning
    if (o.inner) {
      // Face toward the hull, where it can be seen past the nose.
      const I = X - o.inner;
      k.disc(mat, [[R, I - 0.06], [R, I], [rim, I], [hub, I - d * 0.5], [0, I - d * 0.5]], 0, y, z, -s, 20);
    }
    at(N.steel, [[hub * 1.25, -d], [hub * 1.2, 0], [hub, d * 0.2], [hub * 0.95, reach * 0.65], [hub * 0.6, reach], [0, reach]], 12);
  }

  /** Small dished road wheel, its face at `x`. */
  function roadWheel(k, N, mat, x, y, z, R, back, reach) {
    const s = x < 0 ? -1 : 1, X = Math.abs(x), d = R * 0.14;
    const at = (m, pts, sg) => k.disc(m, pts.map(([r, h]) => [r, X + h]), 0, y, z, s, sg);
    at(mat, [[R, -back], [R, 0], [R * 0.8, 0], [R * 0.7, -d], [R * 0.3, -d]], R > 0.2 ? 18 : 12);
    at(N.steel, [[R * 0.36, -d], [R * 0.3, reach], [0, reach]], 8);
    // Lightening holes, so the turning shows.
    k.studs(N.hole, [[R * 0.13, 0], [0, 0]], 3, R * 0.53, s * (X - d + 0.004), y, z, s, 6);
  }

  /** Open running gear: track, sprocket, idler and road wheels. */
  function runningGear(k, N, gap, w, circles, o) {
    o = o || {};
    for (const s of [-1, 1]) {
      const x = s * gap;
      track(k, N, x, w, circles, Object.assign({ open: true }, o));
      if (o.road) refine(k, () => {}, () => girder(k, N, x, w, circles, o.road, o.plated));
      const fx = x + (s * w) / 2;
      for (const [z, y, r] of circles) {
        if (r < 0.2) continue;
        wheel(k, z, y, r, () => {
          if (!k.low) return castWheel(k, N, o.wheel || N.trim, fx + s * 0.025, y, z, r * 0.82, w * 0.6, { hub: r * 0.19, reach: 0.03, rim: 0.72 });
          k.axle(o.wheel || N.trim, r * 0.8, 0.04, fx, y, z, 18);
          k.axle(N.hole, r * 0.55, 0.05, fx, y, z, 12);
          k.axle(N.steel, r * 0.22, 0.1, fx, y, z, 10);
          if (!k.low) for (let i = 0; i < 3; i++) k.bit(i ? N.trim : N.steel, 0.07 + i * 0.004, r * 0.16, r * 1.3, fx, y, z, (i / 3) * Math.PI);
        });
      }
      if (o.road) {
        const [z0, z1, n, r] = o.road;
        for (let i = 0; i < n; i++) {
          const z = z0 + ((z1 - z0) * i) / Math.max(1, n - 1);
          wheel(k, z, r + 0.06, r, () => {
            if (k.low) k.axle(o.wheel || N.trim, r, 0.05, fx, r + 0.06, z, 10);
            else roadWheel(k, N, o.wheel || N.trim, fx + s * 0.025, r + 0.06, z, r, w * 0.6, 0.022);
          });
        }
      }
    }
  }

  /** Armored frame plates covering the sides of an all-round track. */
  function frames(k, N, gap, w, circles, inset) {
    for (const s of [-1, 1]) {
      track(k, N, s * gap, w, circles);
      k.side(N.frame, D.FPArmor.wrap(circles, inset != null ? inset : -0.1), w + 0.07, s * gap, 0.015);
    }
  }

  /** Dark mouth of a bore `R` across, opening at distance `f` ahead of (x, y). */
  function bore(k, N, R, f, depth, x, y, seg) {
    k.fore(N.hole, [[R, f], [R, f - depth], [0, f - depth]], x, y, 0, seg);
  }

  /**
   * The cannon seen up close: one turned forging with a jacket, a stepped shoulder,
   * a tapered chase, a muzzle swell and an open bore, over a capped recoil cylinder.
   */
  function forgedGun(k, N, len, r, o) {
    const seg = r > 0.08 ? 20 : 16;
    const J = len * 0.4, M = len + r * 0.1, B = r * 0.62;
    const chase = (f) => r * (1.04 - (0.2 * (f - J)) / (M - J));
    const sw = Math.min(r * 3.2, (M - J) * 0.3); // length of the muzzle swell
    const c0 = J + r * 0.9, c1 = M - sw;
    k.fore(N.gun, [
      [r * 1.5, -0.02], [r * 1.5, r * 0.8], [r * 1.42, r * 1.0], [r * 1.36, J - r * 0.5],
      [r * 1.3, J + r * 0.3], [chase(c0), c0], [chase(c1), c1],
      [r * 1.1, M - sw * 0.4], [r * 1.12, M - r * 0.12], [r * 1.0, M], [B + r * 0.1, M], [B, M - r * 0.1],
    ], 0, 0, 0, seg);
    bore(k, N, B, M - r * 0.1, r * 3, 0, 0, seg);
    // Hoop shrunk over the end of the jacket, and a second ring nearer the breech.
    const hoop = (f, R, w) => k.fore(N.steel, [[R - r * 0.25, f - w], [R, f - w * 0.6], [R, f + w * 0.6], [R - r * 0.25, f + w]], 0, 0, 0, seg);
    hoop(J - r * 0.15, r * 1.55, Math.min(0.03, r * 0.4));
    hoop(J * 0.5, r * 1.5, r * 0.22);
    if (o.recoil !== false) {
      const y = -r * 1.9, R = r * 0.62, e = len * 0.465, s = 10;
      k.fore(N.gun, [[R, 0], [R, e - R * 0.9], [R * 1.12, e - R * 0.8], [R * 1.12, e - R * 0.3], [R * 0.8, e + R * 0.05], [0, e + R * 0.15]], 0, y, 0, s);
      // Yokes tying the cylinder to the barrel.
      for (const f of [J * 0.5, J - r * 0.15]) {
        k.bit(N.gun, r * 0.8, r * 1.4, Math.max(0.04, r * 0.6), 0, -r * 1.3, -f);
        k.fore(N.steel, [[R * 0.95, f - r * 0.35], [R * 1.18, f], [R * 0.95, f + r * 0.35]], 0, y, 0, s);
      }
    }
    return len;
  }

  /** Short cannon pointing -z from the origin. Returns its length. */
  function cannon(k, N, len, r, o) {
    o = o || {};
    if (!k.low) return forgedGun(k, N, len, r, o);
    k.tube(N.gun, r * 1.35, len * 0.4, 0, 0, -len * 0.2, 14, r * 1.45);
    k.tube(N.gun, r * 0.85, len, 0, 0, -len / 2, 14, r * 1.15);
    k.tube(N.steel, r * 1.6, 0.06, 0, 0, -len * 0.4, 14);
    k.tube(N.gun, r * 1.15, r * 2.2, 0, 0, -len + r, 14);
    if (!k.low) k.tube(N.hole, r * 0.65, 0.02, 0, 0, -len - r * 0.12, 10);
    if (o.recoil !== false) k.tube(N.gun, r * 0.6, len * 0.45, 0, -r * 1.9, -len * 0.24, 10);
    return len;
  }

  /** Water-cooled machine gun pointing -z. */
  function mg(k, N, len) {
    len = len || 0.75;
    if (k.low) {
      k.tube(N.gun, 0.045, len * 0.7, 0, 0, -len * 0.4, 10);
      return len;
    }
    // Corrugated water jacket between two end caps.
    const a = len * 0.08, b = len * 0.75, R = 0.046;
    const ribs = Math.max(4, Math.min(7, Math.round((b - a) / 0.1))), step = (b - a) / ribs;
    const jacket = [[R, a]];
    for (let i = 0; i < ribs; i++) jacket.push([R + 0.007, a + (i + 0.5) * step], [R, a + (i + 1) * step]);
    jacket.push([0.02, b + 0.01]);
    k.fore(N.gun, jacket, 0, 0, 0, 10);
    for (const f of [a + 0.01, b - 0.005]) k.fore(N.steel, [[R - 0.004, f - 0.018], [R + 0.011, f - 0.008], [R + 0.011, f + 0.008], [R - 0.004, f + 0.018]], 0, 0, 0, 10);
    // Barrel and the flared muzzle booster.
    const e = len * 1.01;
    k.fore(N.steel, [[0.02, b], [0.018, e - 0.09]], 0, 0, 0, 8);
    k.fore(N.gun, [[0.018, e - 0.1], [0.03, e - 0.065], [0.027, e], [0.012, e]], 0, 0, 0, 8);
    k.fore(N.hole, [[0.012, e], [0, e - 0.02]], 0, 0, 0, 8);
    k.ball(N.gun, 0.09, 0, 0, 0);
    return len;
  }

  /** Collar around the root of a gun, closing the port it fires through. */
  function collar(k, mat, R, r, back, f) {
    k.fore(mat, [[R, -back], [R, f * 0.3], [R * 0.93, f * 0.6], [R * 0.75, f * 0.85], [r, f]], 0, 0, 0, 14);
  }

  /** Rounded mantlet on a drum about the vertical axis, with bevelled rims. */
  function drum(k, mat, R, h, z, seg) {
    const b = Math.min(0.025, h * 0.1);
    k.spun(mat, [[0, -h / 2], [R - b, -h / 2], [R, -h / 2 + b], [R, h / 2 - b], [R - b, h / 2], [0, h / 2]], 0, 0, z, seg || 20);
  }

  // ---------- surface fittings ----------
  // A fitting is built facing -z in its own frame and then turned onto a face.
  // face: 'f' front (-z), 'b' back, 'l' left (-x), 'r' right.
  const FACE = { f: 0, b: Math.PI, l: HALF, r: -HALF };

  function fit(V, k, face, x, y, z, make) {
    const sub = (k.lazy ? D.FPArmor.lazyKit : D.FPArmor.kit)(V.N.mat, 0, k.low);
    make(sub);
    k.place(sub, x, y, z, typeof face === 'number' ? face : FACE[face]);
  }

  function fixedMg(V, k, face, x, y, z, len) {
    fit(V, k, face, x, y, z, (s) => mg(s, V.N, len));
  }
  function fixedGun(V, k, face, x, y, z, len, r) {
    fit(V, k, face, x, y, z, (s) => {
      if (k.low) s.cyl(V.N.plain, r * 3.2, r * 3.2, r * 6, 0, 0, 0.05, 0, 0, 0, 14);
      else {
        drum(s, V.N.plain, r * 3.2, r * 6, 0.05);
        collar(s, V.N.trim, r * 2.3, r * 1.4, 0.05, r * 3.2 + 0.04);
      }
      cannon(s, V.N, len, r);
    });
  }
  function slit(V, k, face, x, y, z, w) {
    if (k.low) return;
    w = w || 0.3;
    fit(V, k, face, x, y, z, (s) => {
      s.box(V.N.trim, w + 0.12, 0.2, 0.05, 0, 0, -0.01, 0, 0, 0, 0.01);
      s.bit(V.N.hole, w, 0.035, 0.02, 0, 0.01, -0.035);
      s.bit(V.N.strap, w + 0.14, 0.03, 0.08, 0, 0.08, -0.04);
    });
  }
  /** Remember an opening in the hull, where fire gets out of a wreck. */
  function vent(V, k, face, x, y, z, w, h) {
    if (k !== V.k) return;
    const a = typeof face === 'number' ? face : FACE[face];
    V.vents.push({ at: [x, y, z], n: [-Math.sin(a), -Math.cos(a)], w, h });
  }
  function hatch(V, k, face, x, y, z, w, h) {
    vent(V, k, face, x, y, z, w, h);
    fit(V, k, face, x, y, z, (s) => {
      s.box(V.N.plain, w, h, 0.05, 0, 0, -0.015, 0, 0, 0, 0.012);
      if (k.low) return;
      s.bit(V.N.hole, w + 0.03, h + 0.03, 0.012, 0, 0, -0.002);
      for (const t of [-0.3, 0.3]) s.cyl(V.N.steel, 0.022, 0.022, 0.13, -w / 2, h * t, -0.04, 0, 0, 0, 6);
      s.bit(V.N.steel, 0.03, 0.14, 0.05, w * 0.36, 0, -0.05);
      const e = 0.05;
      s.rivets(V.N.trim, [-w / 2 + e, h / 2 - e, -0.04], [w / 2 - e, h / 2 - e, -0.04], 0.12, 0.014);
      s.rivets(V.N.trim, [-w / 2 + e, -h / 2 + e, -0.04], [w / 2 - e, -h / 2 + e, -0.04], 0.12, 0.014);
    });
  }
  function louvre(V, k, face, x, y, z, w, h) {
    vent(V, k, face, x, y, z, w, h);
    fit(V, k, face, x, y, z, (s) => {
      s.box(V.N.hole, w, h, 0.03, 0, 0, -0.005, 0, 0, 0, 0);
      if (k.low) return;
      const n = Math.max(3, Math.round(h / 0.08));
      for (let i = 0; i < n; i++) s.bit(V.N.trim, w, 0.05, 0.02, 0, -h / 2 + ((i + 0.5) * h) / n, -0.03, -0.6);
      s.bit(V.N.strap, w + 0.08, 0.05, 0.05, 0, h / 2, -0.02);
      s.bit(V.N.strap, w + 0.08, 0.05, 0.05, 0, -h / 2, -0.02);
    });
  }

  /** National marking centered on a face. */
  function insignia(V, k, face, x, y, z, size) {
    const N = V.N;
    fit(V, k, face, x, y, z, (s) => {
      if (N.id === 'ger') {
        // Iron cross: flared arms with a pale border.
        const cross = (mat, e, d) => {
          for (let i = 0; i < 4; i++) {
            const a = i * HALF;
            const c = Math.cos(a), n = Math.sin(a);
            const L = size / 2 + e;
            const arm = [[size * 0.09 + e, 0], [size * 0.11 + e, L * 0.5], [size * 0.27 + e, L], [-size * 0.27 - e, L], [-size * 0.11 - e, L * 0.5], [-size * 0.09 - e, 0]];
            s.front(mat, arm.map(([px, py]) => [px * c - py * n, px * n + py * c]), 0.008, d, 0);
          }
          s.box(mat, size * 0.2 + e * 2, size * 0.2 + e * 2, 0.008, 0, 0, d, 0, 0, 0, 0);
        };
        cross(N.white, size * 0.045, -0.006);
        cross(N.black, 0, -0.014);
      } else if (N.id === 'usa') {
        // Tank Corps triangle, point down: red, blue and yellow.
        const R = size * 0.62;
        const tri = (i, q) => [Math.cos(HALF / 3 + (i * TAU) / 3) * q, Math.sin(HALF / 3 + (i * TAU) / 3) * q];
        s.front(N.black, [tri(0, R * 1.1), tri(1, R * 1.1), tri(2, R * 1.1)], 0.01, -0.005, 0);
        [N.red, N.yellow, N.blue].forEach((m, i) => s.front(m, [[0, 0], tri(i, R), tri(i + 1, R)], 0.01, -0.012, 0));
      } else {
        // White-red-white recognition band.
        const h = size * 1.6;
        [N.white, N.red, N.white].forEach((m, i) => s.box(m, size * 0.32, h, 0.012, (i - 1) * size * 0.32, 0, -0.006, 0, 0, 0, 0));
      }
    });
  }

  /** Seat-colored pennant on a short staff, so sides stay readable. */
  function pennant(V, k, x, y, z) {
    // The cloth itself is drawn for every tank at once by flags(), so it can stream in the wind.
    k.rod(V.N.gun, 0.012, [x, y, z], [x, y + 0.6, z], 5);
    V.staff = [x, y + 0.5, z];
  }

  function bedroll(V, k, x, y, z, len, along) {
    const N = V.N;
    refine(k, () => plainRoll(k, N, x, y, z, len, along), () => rolled(k, N, x, y, z, len, along));
  }
  function plainRoll(k, N, x, y, z, len, along) {
    if (along) {
      k.tube(N.cloth, 0.15, len, x, y + 0.14, z, 12);
      for (const t of [-0.3, 0.3]) if (!k.low) k.tube(N.wood2, 0.158, 0.04, x, y + 0.14, z + len * t, 12);
    } else {
      k.axle(N.cloth, 0.15, len, x, y + 0.14, z, 12);
      for (const t of [-0.3, 0.3]) if (!k.low) k.axle(N.wood2, 0.158, 0.04, x + len * t, y + 0.14, z, 12);
    }
  }
  function crate(V, k, x, y, z, w, h, d) {
    k.box(V.N.wood, w, h, d, x, y + h / 2, z, 0, (x * 7 + z) % 0.08, 0, 0.01);
    if (!k.low) for (const t of [-0.35, 0.35]) k.bit(V.N.wood2, 0.06, h + 0.015, d + 0.015, x + w * t, y + h / 2, z);
  }
  /** `mount(z)` gives the point on a side wall that holds the silencer; otherwise it stands on the deck `drop` below. */
  function exhaust(V, k, x, y, z, len, up, mount, drop) {
    const N = V.N;
    refine(k, () => {
      k.tube(N.rust, 0.11, len * 0.6, x, y, z, 12);
      k.tube(N.rust, 0.055, len, x, y, z, 8);
      k.rod(N.rust, 0.055, [x, y, z - len / 2], [x, y - 0.2, z - len / 2 - 0.1], 8);
      if (up) k.rod(N.rust, 0.055, [x, y, z + len / 2], [x, y + up, z + len / 2 + 0.1], 8);
    }, () => {
      const f = z - len / 2, b = z + len / 2, r = 0.052;
      silencer(k, N, x, y, z, 0.11, len * 0.64, r, mount || ((q) => [x, y - (drop || 0.2), q]));
      const root = mount ? mount(f - 0.06) : [x, y - (drop || 0.2), f - 0.06];
      const dir = mount ? [Math.sign(x - root[0]), 0, 0] : [0, 1, 0];
      const lead = [x, y, f - 0.06];
      pipe(k, N.rust, r, bent([[root[0] - dir[0] * 0.06, root[1] - dir[1] * 0.06, root[2]], lead, [x, y, z - len * 0.25]], Math.min(0.11, len * 0.1)), 10);
      flange(k, N, r, root, dir);
      if (up) tailpipe(k, N, r, [[x, y, z + len * 0.25], [x, y, b + 0.02], [x, y + up, b + 0.1]], 0.12);
      else tailpipe(k, N, r, [[x, y, z + len * 0.25], [x, y, b + 0.06]]);
    });
    V.exhaust = [x, y + (up || 0), z + len / 2 + 0.1];
  }
  function towHook(V, k, x, y, z) {
    if (k.low) return;
    k.bit(V.N.steel, 0.05, 0.14, 0.16, x - 0.05, y, z);
    k.bit(V.N.steel, 0.05, 0.14, 0.16, x + 0.05, y, z);
  }
  function shovel(V, k, x, y, z) {
    if (k.low) return;
    k.tube(V.N.wood, 0.022, 1.0, x, y + 0.03, z, 6);
    k.bit(V.N.steel, 0.2, 0.02, 0.28, x, y + 0.03, z - 0.6);
  }

  /** Riveted cupola. */
  function cupola(V, k, x, y, z, w, h, d) {
    const N = V.N;
    if (k === V.k) V.vents.push({ at: [x, y + h, z], n: [0, 0], w, h, top: true });
    k.top(N.plain, round8(x, z, w / 2, d / 2, 0.12), h, y, 0.02);
    k.box(N.trim, w + 0.06, 0.05, d + 0.02, x, y + h + 0.02, z, 0, 0, 0, 0.015);
    slit(V, k, 'f', x, y + h * 0.6, z - d / 2, w * 0.5);
    slit(V, k, 'l', x - w / 2, y + h * 0.6, z, d * 0.4);
    slit(V, k, 'r', x + w / 2, y + h * 0.6, z, d * 0.4);
  }
  function round8(x, z, w, d, c) {
    return [[x - w + c, z - d], [x + w - c, z - d], [x + w, z - d + c], [x + w, z + d - c], [x + w - c, z + d], [x - w + c, z + d], [x - w, z + d - c], [x - w, z - d + c]];
  }
  function strapRing(V, k, r, y, n) {
    if (k.low) return;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      k.add(V.N.strap, new THREE.OctahedronGeometry(0.018), Math.cos(a) * r, y, Math.sin(a) * r);
    }
  }
  const both = (f) => {
    f(-1, 'l');
    f(1, 'r');
  };

  // ---------- assembly ----------

  function Vehicle(N, low, lazy) {
    this.N = N;
    this.low = low;
    this.kit = lazy ? D.FPArmor.lazyKit : D.FPArmor.kit;
    this.k = this.kit(N.ground, 0, low);
    this.root = new THREE.Group();
    this.mounts = [];
    this.vents = [];
  }
  const sub = (V, lift) => V.kit(V.N.ground, lift, V.low);
  /** Put a kit's mesh under `host`, later on if the kit is a lazy one. */
  let standIns = 0;
  function attach(V, host, kit, name) {
    const mesh = kit.lazy ? new THREE.Object3D() : kit.build(name);
    if (kit.lazy) { V.owed.push({ host, kit, name, mesh }); standIns++; }
    host.add(mesh);
  }

  /**
   * A traversing weapon mount. body(kit) draws its turret; arm(kit) draws the barrel
   * along -z and returns its length. arc = [center, half width] limits yaw (left is positive).
   */
  Vehicle.prototype.mount = function (pos, body, gunAt, arm, arc) {
    const t = new THREE.Group();
    t.name = 'mount';
    t.position.set(...pos);
    if (body) {
      const tk = sub(this, pos[1]);
      body(tk);
      attach(this, t, tk, 'turretBody');
    }
    const g = new THREE.Group();
    g.name = 'gun';
    g.position.set(gunAt[0], gunAt[1], gunAt[2]);
    const gk = sub(this, pos[1] + gunAt[1]);
    const len = arm(gk);
    attach(this, g, gk, 'barrel');
    const m = new THREE.Object3D();
    m.name = 'muzzle';
    m.position.set(0, 0, -len - 0.1);
    g.add(m);
    t.add(g);
    if (arc) t.userData.arc = arc;
    this.root.add(t);
    this.mounts.push(t);
    return t;
  };
  /** Gun in a drum mantlet set into the hull. */
  Vehicle.prototype.casemate = function (x, y, z, len, r, arc, center) {
    const N = this.N;
    const R = 0.16 + r * 1.8;
    return this.mount([x, y, z], (t) => {
      if (t.low) {
        t.cyl(N.plain, R, R, R * 1.8, 0, 0, R * 0.4, 0, 0, 0, 18);
        t.box(N.trim, R * 1.2, R * 1.4, R * 0.6, 0, 0, -R * 0.55, 0, 0, 0, 0.02);
        return;
      }
      drum(t, N.plain, R, R * 1.8, R * 0.4);
      // Reinforcing bands at the rims and a cast boss where the gun comes out.
      for (const s of [-1, 1]) {
        const y0 = s * R * 0.72;
        t.spun(N.strap, [[R - 0.005, y0 - 0.03], [R + 0.012, y0 - 0.015], [R + 0.012, y0 + 0.015], [R - 0.005, y0 + 0.03]], 0, 0, R * 0.4, 20);
      }
      t.fore(N.trim, [[R * 0.62, R * 0.3], [R * 0.62, R * 0.62], [R * 0.58, R * 0.74], [R * 0.5, R * 0.84], [r * 1.2, R * 0.9]], 0, 0, 0, 16);
    }, [0, 0, -R * 0.8], (g) => {
      if (!g.low) collar(g, N.gun, r * 1.85, r * 1.4, 0.1, r * 1.6);
      return cannon(g, N, len, r);
    }, [center || 0, arc || 0.55]);
  };
  Vehicle.prototype.mgMount = function (x, y, z, arc, center, twin) {
    const N = this.N;
    return this.mount([x, y, z], (t) => {
      if (t.low || twin) return t.ball(N.plain, twin ? 0.24 : 0.16, 0, 0, 0.05, twin ? 1.4 : 1);
      // Ball mount seated in a bolted flange.
      t.fore(N.plain, [[0.16, -0.05], [0.155, -0.01], [0.139, 0.03], [0.113, 0.063], [0.08, 0.089], [0.04, 0.105]], 0, 0, 0, 14);
      t.fore(N.strap, [[0.19, -0.14], [0.19, -0.03], [0.178, -0.018], [0.15, -0.018]], 0, 0, 0, 14);
    }, [0, 0, -0.08], (g) => {
      twinMg(g, N, 0.8, twin);
      return 0.8;
    }, [center || 0, arc || 0.6]);
  };
  function twinMg(g, N, len, twin) {
    if (!twin) return mg(g, N, len);
    for (const x of [-0.14, 0.14]) {
      const s = D.FPArmor.kit(N.mat, 0, g.low);
      mg(s, N, len);
      g.place(s, x, 0, 0);
    }
  }
  /** Pair of side sponsons, each carrying a traversing cannon. */
  Vehicle.prototype.sponsons = function (half, y, z, o) {
    const { k, N } = this;
    const out = o.out || 0.75;
    const len = o.len || 2.4;
    const h = o.h || 1.3;
    both((s, f) => {
      const pts = [[s * (half - 0.05), z - len / 2], [s * (half + out), z - len / 2 + 0.65], [s * (half + out), z + len / 2 - 0.5], [s * (half - 0.05), z + len / 2]];
      k.top(N.plate, pts, h, y - h / 2, 0.025);
      k.top(N.trim, pts, 0.05, y + h / 2, 0.01);
      hatch(this, k, f, s * (half + out), y - 0.05, z + 0.2, 0.6, h * 0.75);
      slit(this, k, f, s * (half + out + 0.04), y + 0.22, z + 0.2, 0.22);
      // Each sponson covers from dead ahead to the beam.
      this.casemate(s * (half + out * 0.5), y + 0.08, z - len / 2 + 0.3, o.gun || 1.4, o.r || 0.065, 0.9, -s * 0.9);
    });
  };
  /** Round or faceted gun turret. */
  Vehicle.prototype.turret = function (y, z, body, gunAt, arm) {
    return this.mount([0, y, z], body, gunAt, (g) => {
      if (g.low) g.box(this.N.trim, 0.4, 0.36, 0.22, 0, 0, 0.02, 0, 0, 0, 0.03);
      else {
        // Cast mantlet: a drum across the trunnions with a boss for the barrel.
        const R = 0.17, w = 0.19;
        g.disc(this.N.trim, [[0, -w], [R - 0.03, -w], [R, -w + 0.03], [R, w - 0.03], [R - 0.03, w], [0, w]], 0, 0, 0.06, 1, 20);
        for (const s of [-1, 1]) g.disc(this.N.steel, [[0.06, w - 0.01], [0.06, w + 0.015], [0.045, w + 0.03], [0, w + 0.03]], 0, 0, 0.06, s, 10);
        collar(g, this.N.trim, 0.12, 0.05, 0.05, 0.17);
      }
      return arm(g);
    });
  };

  // ---------- United Kingdom ----------

  function rhomboid(V, o) {
    const { k, N } = V;
    const { L, H, gap, w } = o;
    const f = -L / 2, b = L / 2;
    const c = [[f + 0.45, H * 0.68, 0.45], [f + 1.4, H - 0.25, 0.25], [b - 1.5, H - 0.25, 0.25], [b - 0.42, H * 0.42, 0.42], [b - 2.0, 0.36, 0.3], [f + 2.4, 0.36, 0.3]];
    frames(k, N, gap, w, c, -0.09);
    const outer = gap + w / 2 + 0.035;
    both((s, face) => {
      const x = s * outer;
      // Stiffening straps, mud chutes and axle ends.
      for (let i = 0; i < 6; i++) {
        const z = f + 2.4 + (i * (L - 4.4)) / 5;
        k.bit(N.strap, 0.03, H - 1.0, 0.08, x, H / 2, z);
        k.rivets(N.trim, [x + s * 0.02, 0.6, z], [x + s * 0.02, H - 0.6, z], 0.25, 0.016);
      }
      for (let i = 0; i < 4; i++) {
        // Up close each chute sits in the middle of a bay, clear of the straps.
        const bay = (L - 4.4) / 5;
        refine(k, () => k.bit(N.hole, 0.03, 0.12, 0.34, x, 0.48, f + 2.8 + i * 0.75), () => chute(k, N, x, 0.5, f + 2.4 + (i + 0.5) * bay, 0.42, 0.17, 0.035));
      }
      for (const [z, y] of [c[0], c[3]]) {
        k.axle(N.trim, 0.17, 0.08, x, y, z, 14);
        k.axle(N.steel, 0.06, 0.16, x, y, z, 8);
      }
      if (!o.noMark) insignia(V, k, face, x + s * 0.01, H * 0.68, f + 1.3, 0.5);
    });
    const inner = (gap - w / 2) * 2;
    k.side(N.plate, [[f + 0.8, 1.3], [f + 2.0, 0.45], [b - 1.6, 0.45], [b - 0.7, 1.0], [b - 1.3, H - 0.3], [f + 1.4, H - 0.3]], inner + 0.02, 0, 0.02);
    return { f, b, L, H, deck: H - 0.3, outer, inner, gap };
  }
  function cab(V, R, w, h) {
    const { k, N } = V;
    const z = R.f + 1.25;
    h = h || 0.35;
    k.side(N.plate, [[z, 1.5], [z, R.H + h - 0.15], [z + 0.18, R.H + h], [z + 1.2, R.H + h], [z + 1.2, R.deck - 0.1]], w, 0, 0.02);
    slit(V, k, 'f', w * 0.24, R.H - 0.05, z, 0.3);
    slit(V, k, 'f', -w * 0.24, R.H - 0.05, z, 0.3);
    both((s, face) => slit(V, k, face, (s * w) / 2, R.H + 0.12, z + 0.7, 0.26));
    return z;
  }
  function unditching(V, R, z0, z1, up) {
    const { k, N } = V;
    const y = R.H + (up || 0.4);
    const x = R.inner / 2 - 0.12;
    for (const s of [-1, 1]) {
      k.box(N.steel, 0.05, 0.06, z1 - z0, s * x, y, (z0 + z1) / 2, 0, 0, 0, 0);
      for (const z of [z0 + 0.15, z1 - 0.15]) k.box(N.steel, 0.05, y - R.deck, 0.06, s * x, (y + R.deck) / 2, z, 0, 0, 0, 0);
    }
    const zb = z1 - 0.5;
    const W = R.outer * 2 + 0.3;
    k.box(N.wood, W, 0.24, 0.28, 0, y + 0.15, zb, 0, 0, 0, 0.03);
    for (const s of [-1, 1]) {
      k.bit(N.steel, 0.12, 0.28, 0.32, s * R.gap, y + 0.15, zb);
      if (!k.low) k.rod(N.track, 0.025, [s * R.gap, y + 0.1, zb], [s * R.gap, R.H + 0.08, zb - 1.0], 5);
    }
  }

  const BUILD = { uk: {}, usa: {}, ger: {} };

  BUILD.uk.combatTank = ['Mark V', (V) => {
    const { k } = V;
    const R = rhomboid(V, { L: 7.8, H: 2.35, gap: 1.15, w: 0.66 });
    const z = cab(V, R, 1.4);
    V.sponsons(R.outer, 1.3, -0.3, { out: 0.7 });
    cupola(V, k, 0, R.deck, 1.7, 1.0, 0.85, 0.9);
    fixedMg(V, k, 'f', 0, 1.85, z, 0.6);
    exhaust(V, k, 0.5, R.deck + 0.12, 0.1, 1.8);
    // The commander's roof gun needs the beam carried further aft and a little lower.
    if (V.piloted) unditching(V, R, -0.5, 1.35, 0.32);
    else unditching(V, R, -0.9, 0.9);
    bedroll(V, k, -0.45, R.deck, -0.2, 1.2, true);
    pennant(V, k, -0.4, R.deck + 0.85, 2.0);
    return { eye: [0, 4.0, -1.0], roof: [0, 2.7, z + 0.6], radius: 2.45, height: 3.0, len: 7.4 };
  }];

  BUILD.uk.siegeTank = ['Mark I', (V) => {
    const { k, N } = V;
    const R = rhomboid(V, { L: 8.0, H: 2.45, gap: 1.2, w: 0.6 });
    const z = cab(V, R, 1.5, 0.4);
    V.sponsons(R.outer, 1.35, -0.4, { out: 0.8, len: 2.7, gun: 2.1, r: 0.08 });
    // Wooden frame that carried the anti-grenade netting.
    // Under the commander's roof gun the frame is lowered so the barrel swings over it.
    const ridge = V.piloted ? 2.85 : R.H + 0.75, drop = (ridge - R.deck) / 1.05;
    for (const s of [-1, 1]) for (const zz of [-1.0, 0.8, 2.4]) k.rod(N.wood, 0.04, [s * R.inner / 2, R.deck, zz], [0, ridge, zz], 6);
    k.rod(N.wood, 0.05, [0, ridge, -1.2], [0, ridge, 2.6], 6);
    if (!k.low) for (const s of [-1, 1]) for (let i = 1; i < 4; i++) k.rod(N.steel, 0.01, [s * (i / 4) * 0.9, ridge - i * 0.26 * drop, -1], [s * (i / 4) * 0.9, ridge - i * 0.26 * drop, 2.4], 4);
    exhaust(V, k, 0.5, R.deck + 0.14, 0.0, 1.4, 0.5);
    // Tail steering wheels.
    for (const s of [-1, 1]) {
      k.rod(N.steel, 0.06, [s * 0.4, 1.3, R.b - 1.0], [s * 0.45, 0.6, R.b + 0.9], 8);
      wheel(k, R.b + 0.9, 0.6, 0.6, () => {
        if (!k.low) {
          // Open spoked wheel with a rolled tyre.
          const X = 0.55, Z = R.b + 0.9;
          k.disc(N.track, [[0.54, X - 0.04], [0.62, X - 0.04], [0.62, X + 0.04], [0.54, X + 0.04], [0.54, X - 0.04]], 0, 0.6, Z, s, 28);
          for (const f of [-1, 1]) {
            const o = f * s, c = f * X;
            k.spokes(N.steel, 10, 0.1, 0.56, 0.07, 0.05, c + 0.022, c - 0.002, 0, 0.6, Z, o);
            k.disc(N.trim, [[0.16, c - 0.002], [0.16, c + 0.04], [0.13, c + 0.06], [0, c + 0.06]], 0, 0.6, Z, o, 14);
          }
          return;
        }
        k.axle(N.trim, 0.6, 0.08, s * 0.55, 0.6, R.b + 0.9, 20);
        k.axle(N.track, 0.62, 0.06, s * 0.55, 0.6, R.b + 0.9, 20);
        for (let i = 0; i < 3; i++) k.bit(N.steel, 0.1, 0.07, 1.05, s * 0.55, 0.6, R.b + 0.9, (i / 3) * Math.PI);
      });
      k.axle(N.steel, 0.12, 1.3, 0, 0.6, R.b + 0.9, 8);
    }
    if (V.piloted) {
      // Plinth lifting the commander's gun clear of the frame.
      k.cyl(N.plain, 0.46, 0.5, 0.22, 0, 2.95, z + 0.6, 0, 0, 0, 20);
      pennant(V, k, -0.6, R.deck, 1.6);
    } else pennant(V, k, 0.55, R.H + 0.4, z + 1.0);
    return { eye: [0, 4.4, -1.2], roof: [0, 3.05, z + 0.6], radius: 2.75, height: 3.2, len: 8.6 };
  }];

  BUILD.uk.harvester = ['Mark IX', (V) => {
    const { k, N } = V;
    const R = rhomboid(V, { L: 9.0, H: 2.5, gap: 1.25, w: 0.62 });
    cab(V, R, 1.4, 0.4);
    both((s) => {
      // The oval side doors.
      for (const z of [-1.2, 1.0]) {
        k.ball(N.hole, 0.5, s * (R.outer + 0.01), 1.25, z, 0.08, 1.4, 1.02);
        k.ball(N.trim, 0.5, s * (R.outer + 0.02), 1.25, z, 0.12, 1.3, 0.92);
        k.bit(N.steel, 0.1, 0.16, 0.04, s * (R.outer + 0.06), 1.25, z + 0.3);
      }
    });
    for (let i = 0; i < 3; i++) crate(V, k, -0.4 + (i % 2) * 0.8, R.deck, -1.4 + i * 0.8, 0.7, 0.5, 0.65);
    refine(k, () => {
      k.box(N.cloth, 1.6, 0.6, 1.6, 0, R.deck + 0.3, 1.8, 0, 0, 0, 0.14);
      for (const z of [1.3, 2.3]) k.bit(N.rope, 1.64, 0.62, 0.04, 0, R.deck + 0.31, z);
    }, () => tarpaulin(k, N, -0.12, R.deck, 1.8, 1.3, 0.6, 1.6, [1.3, 2.3]));
    // The pipe runs beside the load, clear of the canvas.
    exhaust(V, k, k.low ? 0.7 : 0.76, R.deck + 0.7, 1.8, 1.2, 0, null, 0.7);
    V.exhaust[0] = 0.7;
    pennant(V, k, 0, R.H + 0.4, R.f + 2.3);
    return { eye: [0, 4.2, -2.6], radius: 3.0, height: 3.2, len: 9 };
  }];

  BUILD.uk.mcv = ['Gun Carrier Mark I', (V) => {
    const { k, N } = V;
    const f = -4.2, b = 4.2;
    frames(k, N, 1.3, 0.6, [[f + 0.4, 0.8, 0.38], [f + 1.2, 0.32, 0.26], [b - 1.0, 0.32, 0.26], [b - 0.4, 0.7, 0.38], [b - 1.0, 1.0, 0.25], [f + 1.0, 1.05, 0.25]], -0.08);
    // Two tall cabs over the front of the tracks and an engine box at the rear.
    both((s, face) => {
      k.box(N.plate, 0.85, 1.5, 1.2, s * 1.3, 2.05, f + 2.2, 0, 0, 0, 0.03);
      slit(V, k, 'f', s * 1.3, 2.4, f + 1.6, 0.4);
      slit(V, k, face, s * 1.725, 2.4, f + 2.2);
      insignia(V, k, face, s * 1.73, 1.8, f + 2.2, 0.4);
    });
    k.box(N.wood, 1.9, 0.1, 4.6, 0, 1.0, f + 3.1, 0, 0, 0, 0.01);
    k.box(N.plate, 1.9, 0.5, 5, 0, 0.7, f + 3.2);
    k.side(N.plate, [[1.2, 0.6], [1.2, 2.7], [3.6, 2.7], [3.9, 1.3], [3.6, 0.6]], 3.0, 0, 0.03);
    both((s, face) => louvre(V, k, face, s * 1.5, 2.0, 2.4, 1.4, 0.6));
    hatch(V, k, 'f', 0, 1.8, 1.2, 0.7, 1.2);
    for (let i = 0; i < 6; i++) k.box(N.wood2, 0.25, 0.25, 3.6, -0.6 + (i % 3) * 0.6, 1.2 + Math.floor(i / 3) * 0.26, -1.2 + (i % 2) * 0.1);
    // Derrick.
    both((s) => k.rod(N.wood, 0.08, [s * 0.8, 2.7, 1.4], [0, 3.9, -1.4], 8));
    k.rod(N.steel, 0.015, [0, 3.9, -1.4], [0, 1.9, -1.4], 4);
    k.box(N.steel, 0.14, 0.2, 0.14, 0, 1.9, -1.4);
    exhaust(V, k, 0.9, 2.8, 2.6, 1.4, 0.4);
    pennant(V, k, 1.3, 2.8, f + 2.6);
    return { eye: [0, 4.3, -2.4], radius: 3.0, height: 3.8, len: 8.4 };
  }];

  BUILD.uk.quad = ['Medium Mark A Whippet', (V) => {
    const { k, N } = V;
    const f = -2.9, b = 2.9, gap = 1.02;
    frames(k, N, gap, 0.52, [[f + 0.4, 0.98, 0.38], [f + 1.0, 1.15, 0.22], [b - 1.0, 1.05, 0.22], [b - 0.38, 0.65, 0.36], [b - 1.1, 0.32, 0.26], [f + 1.2, 0.32, 0.26]], -0.08);
    const x = gap + 0.295;
    both((s, face) => {
      for (let i = 0; i < 4; i++) refine(k, () => k.box(N.hole, 0.03, 0.2, 0.55, s * x, 0.72, f + 1.5 + i * 0.95, 0, 0, 0, 0), () => chute(k, N, s * x, 0.72, f + 1.5 + i * 0.95, 0.58, 0.25, 0.045));
      insignia(V, k, face, s * (x + 0.005), 0.92, f + 0.62, 0.34);
      refine(k, () => {
        k.rod(N.rust, 0.06, [s * 0.6, 1.2, f + 1.3], [s * 1.02, 1.55, f + 1.6], 8);
        k.tube(N.rust, 0.12, 1.3, s * 1.02, 1.56, f + 2.2, 12);
      }, () => {
        pipe(k, N.rust, 0.055, bent([[s * 0.66, 1.2, f + 1.36], [s * 1.02, 1.2, f + 1.36], [s * 1.02, 1.56, f + 1.36], [s * 1.02, 1.56, f + 1.8]], 0.13), 10);
        flange(k, N, 0.055, [s * 0.74, 1.2, f + 1.36], [s, 0, 0]);
        silencer(k, N, s * 1.02, 1.56, f + 2.2, 0.12, 1.2, 0.055, (q) => [s * 0.7, 1.2, q]);
        tailpipe(k, N, 0.055, [[s * 1.02, 1.56, f + 2.7], [s * 1.02, 1.56, f + 2.98]]);
      });
    });
    V.exhaust = [1.02, 1.56, f + 2.9];
    k.loft(N.plate, [[f + 0.6, 1.5], [0.6, 1.65]].map(([z, t]) => ({ z, pts: [[0.74, 0.45], [0.74, t - 0.25], [0.5, t], [-0.5, t], [-0.74, t - 0.25], [-0.74, 0.45]] })));
    k.axle(N.trim, 0.3, 1.45, 0, 0.95, f + 0.4, 16);
    louvre(V, k, 'f', 0, 1.1, f + 0.6, 0.8, 0.2);
    // Fixed fighting cab with a machine gun on each side.
    k.box(N.plate, 1.5, 0.9, 2.2, 0, 0.9, 1.5);
    k.top(N.plate, [[-0.95, 0.25], [0.0, 0.25], [1.0, 0.85], [1.05, 2.2], [0.6, 2.7], [-0.6, 2.7], [-1.05, 2.2]], 1.3, 1.4, 0.025);
    slit(V, k, 'f', 0.5, 2.4, 0.55, 0.25);
    hatch(V, k, 'b', 0, 2.0, 2.7, 0.6, 1.0);
    k.cyl(N.trim, 0.3, 0.3, 0.08, 0, 2.73, 1.6);
    V.mgMount(-0.45, 2.2, 0.25, 0.7);
    V.mgMount(1.04, 2.15, 1.6, 1.0, -HALF);
    V.mgMount(-1.02, 2.15, 1.4, 1.0, HALF);
    V.mgMount(0.82, 2.15, 2.45, 0.8, -2.4);
    if (V.piloted) {
      // Ring seating the commander's roof gun, and the staff moved out of its sweep.
      k.cyl(N.trim, 0.44, 0.46, 0.1, 0, 2.73, 1.2, 0, 0, 0, 20);
      pennant(V, k, -0.4, 1.55, -1.0);
    } else pennant(V, k, -0.5, 2.7, 2.4);
    return { eye: [0, 3.9, 1.6], roof: [0, 2.77, 1.2], radius: 2.0, height: 2.8, len: 5.2 };
  }];

  BUILD.uk.trike = ['Medium Mark D', (V) => {
    const { k, N } = V;
    const f = -2.3, b = 2.3;
    frames(k, N, 0.85, 0.42, [[f + 0.3, 1.15, 0.3], [f + 0.9, 1.4, 0.2], [b - 0.4, 0.95, 0.3], [b - 0.9, 0.3, 0.25], [f + 1.2, 0.3, 0.25]], -0.07);
    both((s, face) => {
      insignia(V, k, face, s * 1.1, 0.95, f + 1.0, 0.38);
      hatch(V, k, face, s * 1.095, 0.8, 0.3, 0.55, 0.6);
    });
    k.side(N.plate, [[f + 0.5, 0.9], [f + 1.0, 0.4], [b - 0.5, 0.4], [b - 0.3, 1.05], [0.6, 1.35], [f + 1.0, 1.4]], 1.3, 0, 0.02);
    // Circular fixed cupola at the front.
    k.cyl(N.plain, 0.62, 0.68, 0.75, 0, 1.72, f + 1.65, 0, 0, 0, 24);
    k.cyl(N.trim, 0.66, 0.66, 0.06, 0, 2.1, f + 1.65, 0, 0, 0, 24);
    strapRingAt(V, k, 0.66, 1.55, f + 1.65);
    strapRingAt(V, k, 0.63, 2.0, f + 1.65);
    V.mgMount(0, 1.8, f + 1.02, 0.8);
    V.mgMount(0.6, 1.8, f + 1.5, 0.9, -1.3);
    V.mgMount(-0.6, 1.8, f + 1.5, 0.9, 1.3);
    exhaust(V, k, 0.3, 1.42, 1.1, 1.0);
    bedroll(V, k, -0.3, 1.3, 1.1, 0.9, true);
    pennant(V, k, -0.5, 1.35, 0.5);
    return { eye: [0, 3.2, -0.4], roof: [0, 2.12, f + 1.5], radius: 1.6, height: 2.2, len: 4.2 };
  }];
  function strapRingAt(V, k, r, y, z) {
    if (k.low) return;
    const s = sub(V, 0);
    strapRing(V, s, r, y, 20);
    k.place(s, 0, 0, z);
  }

  // ---------- United States ----------

  BUILD.usa.trike = ['Ford 3-Ton M1918', (V) => {
    const { k, N } = V;
    runningGear(k, N, 0.85, 0.36, [[-1.75, 0.72, 0.4], [-1.2, 0.3, 0.25], [1.6, 0.36, 0.3]], { road: [-0.9, 1.1, 8, 0.1], pitch: 0.16, plated: true });
    both((s, face) => {
      k.side(N.trimPlate, [[-1.7, 0.75], [-1.2, 0.45], [1.5, 0.45], [1.5, 0.6]], 0.05, s * 1.06, 0.01);
      refine(k, () => k.tube(N.rust, 0.07, 1.2, s * 0.5, 1.3, 1.3, 10), () => {
        silencer(k, N, s * 0.5, 1.3, 1.25, 0.075, 1.0, 0.04, (q) => [s * 0.5, 1.25 - (q - 0.7) * 0.25 - 0.03, q]);
        tailpipe(k, N, 0.04, [[s * 0.5, 1.3, 1.7], [s * 0.5, 1.3, 1.95]]);
      });
      k.rod(N.trim, 0.04, [s * 0.4, 0.7, 1.7], [s * 0.25, 0.08, 2.6], 6, 0.03);
    });
    V.exhaust = [0.5, 1.3, 1.95];
    k.side(N.plate, [[-2.0, 0.7], [-1.5, 0.35], [1.8, 0.4], [1.9, 0.95], [0.7, 1.25], [0.5, 1.6], [-0.9, 1.85], [-1.3, 1.6]], 1.3, 0, 0.03);
    // Raised gunner's and driver's hoods.
    k.side(N.plain, [[-1.25, 1.6], [-1.2, 2.05], [-0.2, 1.95], [0.1, 1.7]], 0.62, -0.32, 0.03);
    slit(V, k, 'f', -0.32, 1.9, -1.23, 0.3);
    k.cyl(N.plain, 0.26, 0.32, 0.2, 0.35, 1.85, -0.5, 0, 0, 0, 14);
    both((s, face) => insignia(V, k, face, s * 0.65, 1.25, -0.3, 0.42));
    V.mgMount(0.33, 1.55, -1.36, 0.6);
    // Pedestal carrying the commander's roof gun down to the hull.
    if (V.piloted) k.cyl(N.plain, 0.42, 0.46, 0.45, 0, 1.84, -0.7, 0, 0, 0, 20);
    if (V.piloted) pennant(V, k, 0, 1.05, 1.4);
    else pennant(V, k, -0.5, 1.7, 0.2);
    return { eye: [0, 3.1, -0.2], roof: [0.0, 2.05, -0.7], radius: 1.6, height: 2.1, len: 4.2 };
  }];

  BUILD.usa.quad = ['M1917', (V) => {
    const { k, N } = V;
    both((s) => {
      const x = s * 0.85;
      const loop = [[-2.05, 0.95, 0.5], [-1.4, 0.2, 0.15], [1.2, 0.2, 0.15], [1.55, 0.5, 0.4]];
      track(k, N, x, 0.36, loop, { pitch: 0.2, open: true });
      // Spoked front idler and the beam above the road wheels.
      wheel(k, -2.05, 0.95, 0.5, () => {
        if (!k.low) return castWheel(k, N, N.trim, x + s * 0.205, 0.95, -2.05, 0.44, 0.4, { n: 8, hub: 0.1, reach: 0.05, rim: 0.8, w: 0.2, web: N.hole, inner: 0.4 });
        k.axle(N.trim, 0.44, 0.4, x, 0.95, -2.05, 20);
        k.axle(N.steel, 0.12, 0.5, x, 0.95, -2.05, 10);
        if (!k.low) for (let i = 0; i < 4; i++) k.bit(i ? N.strap : N.steel, 0.43 + i * 0.004, 0.07, 0.8, x, 0.95, -2.05, (i * Math.PI) / 4);
      });
      wheel(k, 1.55, 0.5, 0.4, () => {
        if (!k.low) return castWheel(k, N, N.trim, x + s * 0.205, 0.5, 1.55, 0.33, 0.3, { n: 6, hub: 0.08, reach: 0.035, rim: 0.76, web: N.hole });
        k.axle(N.trim, 0.33, 0.4, x, 0.5, 1.55, 16);
        for (let i = 0; i < 3; i++) k.bit(N.steel, 0.42 + i * 0.004, 0.06, 0.55, x, 0.5, 1.55, (i * Math.PI) / 3);
      });
      k.box(N.trimPlate, 0.42, 0.3, 2.9, x, 0.52, -0.1, -0.05, 0, 0, 0.02);
      refine(k, () => k.rod(N.steel, 0.07, [x, 0.7, 1.3], [x, 1.1, -0.8], 8), () => {
        // Renault suspension: a rail of rollers under the top run, sprung off the beam.
        const pts = D.FPArmor.wrap(loop, 0), gx = x + s * 0.08;
        const top = (z) => span(pts, z)[1] - 0.07;
        const rail = (z) => [z, top(z) - 0.2];
        bar(k, N.girder, gx, rail(-1.55), rail(1.15), 0.09, 0.1);
        bar(k, N.girder, gx - s * 0.03, rail(-1.5), [-2.05, 0.95], 0.12, 0.07);
        bar(k, N.girder, gx - s * 0.03, [-1.45, 0.62], [-2.05, 0.95], 0.1, 0.07);
        bar(k, N.girder, gx - s * 0.03, rail(1.1), [1.55, 0.5], 0.08, 0.07);
        for (const z of [-1.4, -0.8, -0.2, 0.4, 1.0]) roller(k, N, gx + s * 0.07, top(z) - 0.075, z, 0.075, 0.2);
        // Upright coil spring at the front and a long leaf spring behind it.
        coil(k, N.steel, [gx, 0.7, -1.25], [gx, rail(-1.25)[1] - 0.03, -1.25], 0.07, 6);
        coil(k, N.steel, [gx, 0.68, -0.55], [gx, rail(-0.55)[1] - 0.03, -0.55], 0.06, 5);
        for (let i = 0; i < 3; i++) {
          const e = 0.55 - i * 0.14, lift = 0.1 - i * 0.035;
          bar(k, N.gun, gx, [0.4 - e, 0.7 + lift], [0.4, 0.69 + 0.03 * (2 - i)], 0.03, 0.1, 0);
          bar(k, N.gun, gx, [0.4, 0.69 + 0.03 * (2 - i)], [0.4 + e, 0.7 + lift], 0.03, 0.1, 0);
        }
        bar(k, N.girder, gx - s * 0.06, [-1.1, 0.7], rail(-0.7), 0.06, 0.04, 0);
        bar(k, N.girder, gx - s * 0.06, [-0.4, 0.68], rail(-0.15), 0.06, 0.04, 0);
        for (const z of [-0.15, 0.95]) bar(k, N.girder, gx - s * 0.02, [z, 0.78], rail(z), 0.05, 0.05, 0);
        // Bogie hangers under the beam.
        for (let i = 0; i < 4; i++) {
          const z = -1.15 + i * 0.6 + (i > 1 ? 0.3 : 0);
          k.side(N.girder, [[z - 0.2, 0.2], [z + 0.2, 0.2], [z + 0.08, 0.42], [z - 0.08, 0.42]], 0.04, x + s * 0.14, 0);
        }
      });
      if (!k.low) for (let i = 0; i < 9; i++) roadWheel(k, N, N.trim, x + s * 0.2, 0.22, -1.3 + i * 0.3, 0.11, 0.3, 0.02);
    });
    k.loft(N.plate, [
      [-2.1, 0.75, 0.95, 0.3], [-1.5, 0.45, 1.35, 0.62], [-0.7, 0.45, 1.6, 0.62], [0.4, 0.45, 1.6, 0.62], [1.6, 0.5, 1.15, 0.6],
    ].map(([z, y0, y1, w]) => ({ z, pts: [[w, y0], [w, y1], [-w, y1], [-w, y0]] })));
    k.side(N.plain, [[-1.4, 1.35], [-1.0, 1.72], [-0.6, 1.72], [-0.6, 1.5]], 0.7, 0, 0.02);
    slit(V, k, 'f', 0, 1.5, -1.28, 0.26);
    // Trench-crossing tail.
    k.side(N.trim, [[1.4, 0.8], [2.6, 0.15], [2.75, 0.15], [1.5, 1.05]], 0.8, 0, 0.02);
    both((s, face) => insignia(V, k, face, s * 0.62, 1.22, -1.1, 0.36));
    exhaust(V, k, -0.72, 1.42, 1.0, 1.0, 0, (q) => [-0.61, 1.3, q]);
    shovel(V, k, 0.3, 1.42, 1.0);
    V.turret(1.6, -0.1, (t) => {
      t.cyl(N.plain, 0.56, 0.62, 0.62, 0, 0.31, 0, 0, 0, 0, 24);
      strapRing(V, t, 0.615, 0.08, 24);
      strapRing(V, t, 0.565, 0.55, 24);
      t.lathe(N.trim, [[0.32, 0.6], [0.28, 0.76], [0.18, 0.86], [0.01, 0.9]], 0, 0, 0.12);
      hatch(V, t, 'b', 0, 0.3, 0.58, 0.45, 0.45);
    }, [0, 0.33, -0.6], (g) => cannon(g, N, 1.1, 0.05));
    pennant(V, k, 0.55, 1.55, 0.6);
    return { eye: [0, 3.3, 0.2], seat: [0, 2.85, -0.2], radius: 2.0, height: 2.5, len: 5.2 };
  }];

  BUILD.usa.combatTank = ['Steam Tank', (V) => {
    const { k, N } = V;
    const L = 8.2, H = 2.6, gap = 1.2, w = 0.6;
    const f = -L / 2, b = L / 2;
    frames(k, N, gap, w, [[f + 0.35, 1.75, 0.35], [f + 1.1, H - 0.2, 0.2], [b - 1.0, H - 0.2, 0.2], [b - 0.4, 1.1, 0.4], [b - 1.6, 0.36, 0.3], [f + 2.3, 0.36, 0.3]], -0.08);
    const outer = gap + w / 2 + 0.035;
    both((s, face) => {
      // Spikes on the horns.
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        const z = f + 1.75 - t * 1.3, y = 0.5 + t * 0.9;
        k.rod(N.steel, 0.07, [s * gap, y, z - 0.1], [s * gap, y - 0.05, z - 0.75], 5, 0.005);
      }
      insignia(V, k, face, s * outer, 1.8, f + 1.9, 0.7);
      for (const z of [b - 2.6, b - 2.0]) k.bit(N.strap, 0.03, 1.6, 0.1, s * outer, 1.35, z);
      fixedMg(V, k, face, s * (outer + 0.55), 1.5, 0.9, 0.6);
    });
    V.sponsons(outer, 1.4, 0.2, { out: 0.55, len: 2.2, gun: 1.3, r: 0.06 });
    k.side(N.plate, [[f + 0.9, 1.4], [f + 2.0, 0.5], [b - 1.4, 0.5], [b - 0.6, 1.2], [b - 1.0, H + 0.1], [f + 1.5, H + 0.1], [f + 0.9, 1.9]], (gap - w / 2) * 2, 0, 0.02);
    cupola(V, k, 0, H + 0.1, f + 2.3, 1.2, 0.45, 1.0);
    // Boiler stacks.
    both((s) => {
      refine(k, () => {
        k.cyl(N.rust, 0.13, 0.15, 0.8, s * 0.5, H + 0.5, 1.8, 0, 0, 0, 12);
        k.cyl(N.gun, 0.18, 0.16, 0.1, s * 0.5, H + 0.9, 1.8, 0, 0, 0, 12);
      }, () => stack(k, N, s * 0.5, 1.8, H + 0.1, H + 0.95, 0.15, 0.13, 0.18));
    });
    V.exhaust = [0.5, H + 1.0, 1.8];
    fixedGun(V, k, 'f', 0, 1.75, f + 0.9, 0.9, 0.07);
    pennant(V, k, -0.7, H + 0.1, V.piloted ? 1.1 : 0.5);
    return { eye: [0, 4.3, -1.0], roof: [0, H + 0.55, f + 2.3], radius: 2.45, height: 3.2, len: 7.4 };
  }];

  BUILD.usa.siegeTank = ['Mark VIII Liberty', (V) => {
    const { k, N } = V;
    const R = rhomboid(V, { noMark: true, L: 9.2, H: 2.6, gap: 1.25, w: 0.66 });
    k.hull(N.plate, [[R.f + 2.2, R.deck - 0.1, R.deck + 0.1, 0.9], [R.f + 2.8, R.deck - 0.1, 3.15, 1.05, 0.95], [0.2, R.deck - 0.1, 3.15, 1.05, 0.95], [0.8, R.deck - 0.1, R.deck + 0.1, 0.9]]);
    k.cyl(N.trim, 0.4, 0.45, 0.35, 0, 3.3, -0.8, 0, 0, 0, 16);
    slit(V, k, 'f', 0, 2.85, R.f + 2.6, 0.4);
    V.sponsons(R.outer, 1.4, -0.9, { out: 0.7, len: 2.6, gun: 1.9, r: 0.08 });
    both((s, face) => {
      insignia(V, k, face, s * R.outer, 1.4, 2.0, 0.8);
      fixedMg(V, k, face, s * 0.98, 2.8, -1.0, 0.7);
      exhaust(V, k, s * 0.5, R.deck + 0.15, 2.0, 1.6);
    });
    if (V.piloted) pennant(V, k, 0, R.deck, 2.6);
    else pennant(V, k, 0.8, 3.15, 0.1);
    return { eye: [0, 4.6, -1.4], roof: [0, 3.47, -0.8], radius: 2.75, height: 3.4, len: 8.6 };
  }];

  BUILD.usa.harvester = ['Holt Gas-Electric', (V) => {
    const { k, N } = V;
    runningGear(k, N, 1.25, 0.6, [[-2.6, 0.42, 0.36], [2.6, 0.42, 0.36]], { road: [-2.1, 2.1, 10, 0.14], pitch: 0.25 });
    k.top(N.plate, [[-0.3, -3.4], [0.3, -3.4], [1.6, -2.2], [1.6, 3.0], [-1.6, 3.0], [-1.6, -2.2]], 2.0, 0.95, 0.03);
    both((s, face) => {
      louvre(V, k, face, s * 1.6, 2.3, 1.8, 1.4, 0.6);
      hatch(V, k, face, s * 1.6, 1.8, 0.2, 0.8, 1.3);
      insignia(V, k, face, s * 1.6, 2.0, -1.2, 0.8);
    });
    fixedGun(V, k, 'f', 0, 1.8, -3.4, 1.0, 0.08);
    cupola(V, k, 0, 2.95, -1.8, 1.1, 0.5, 0.9);
    // Supplies lashed to the roof.
    refine(k, () => {
      k.box(N.cloth, 2.4, 0.6, 2.4, 0, 3.25, 0.6, 0, 0, 0, 0.15);
      for (const z of [-0.2, 0.6, 1.4]) k.bit(N.rope, 2.44, 0.62, 0.05, 0, 3.26, z);
    }, () => tarpaulin(k, N, 0, 2.95, 0.6, 2.3, 0.6, 2.3, [-0.2, 0.6, 1.4]));
    bedroll(V, k, 0, 2.95, 2.4, 2.2);
    crate(V, k, 1.0, 2.95, -1.5, 0.6, 0.45, 0.8);
    exhaust(V, k, -1.75, 2.6, 2.2, 1.4, 0.5, (q) => [-1.6, 2.6, q]);
    pennant(V, k, -1.2, 2.95, -1.8);
    k.box(N.trimPlate, 2.0, 0.6, 5.0, 0, 0.7, 0); // chassis joining the hull to its tracks
    return { eye: [0, 4.5, -2.0], radius: 3.0, height: 3.6, len: 8 };
  }];

  BUILD.usa.mcv = ['Christie M1919', (V) => {
    const { k, N } = V;
    both((s, face) => {
      const x = s * 1.35;
      track(k, N, x, 0.5, [[-2.9, 0.68, 0.62], [2.9, 0.68, 0.62], [-1.6, 0.3, 0.25], [1.6, 0.3, 0.25]], { pitch: 0.24, open: true });
      refine(k, () => {}, () => {
        const gx = x + s * 0.12;
        for (const e of [-1, 1]) {
          bar(k, N.girder, gx, [e * 1.7, 0.75], [e * 2.9, 0.68], 0.16, 0.12);
          bar(k, N.girder, gx, [e * 1.5, 0.38], [e * 1.2, 0.7], 0.1, 0.1);
          bar(k, N.girder, gx, [e * 0.6, 0.38], [e * 0.9, 0.7], 0.1, 0.1);
        }
        for (const z of [-1.6, 0, 1.6]) {
          roller(k, N, gx + s * 0.08, 1.12, z, 0.1, 0.3);
          bar(k, N.girder, gx - s * 0.04, [z, 0.85], [z, 1.12], 0.1, 0.08);
        }
      });
      for (const z of [-2.9, 2.9]) {
        wheel(k, z, 0.68, 0.62, () => {
          if (!k.low) {
            // Dished disc wheel with a ring of bolts and lightening holes.
            const X = 1.35 + 0.28, at = (m, pts, sg) => k.disc(m, pts.map(([r, h]) => [r, X + h]), 0, 0.68, z, s, sg || 24);
            at(N.gun, [[0.56, -0.56], [0.56, -0.01], [0.545, 0.005], [0.5, 0.005]]);
            k.disc(N.trim, [[0.56, 1.07], [0.3, 1.07], [0, 1.1]], 0, 0.68, z, -s, 20);
            at(N.trim, [[0.5, 0.005], [0.47, -0.02], [0.42, -0.02]]);
            at(N.plain, [[0.43, -0.02], [0.4, 0.03], [0.2, 0.03], [0.16, 0.045]]);
            at(N.steel, [[0.17, 0.04], [0.14, 0.05], [0.13, 0.075], [0.1, 0.09], [0, 0.095]], 14);
            k.studs(N.hole, [[0.045, 0], [0, 0]], 5, 0.29, s * (X + 0.034), 0.68, z, s, 10);
            k.studs(N.steel, [[0.022, 0], [0.016, 0.018], [0, 0.02]], 5, 0.29, s * (X + 0.03), 0.68, z, s, 6, 0.5);
            return;
          }
          k.axle(N.trim, 0.56, 0.56, x, 0.68, z, 24);
          k.axle(N.plain, 0.4, 0.62, x, 0.68, z, 20);
          k.axle(N.steel, 0.13, 0.74, x, 0.68, z, 10);
          if (!k.low) for (let i = 0; i < 10; i++) k.bit(i % 5 ? N.strap : N.hole, 0.66, i % 5 ? 0.05 : 0.12, i % 5 ? 0.05 : 0.12, x, 0.68 + Math.sin(i * 0.628) * 0.27, z + Math.cos(i * 0.628) * 0.27);
        });
      }
      k.box(N.trimPlate, 0.5, 0.25, 3.6, x, 0.75, 0);
      for (const z of [-1.5, -0.6, 0.6, 1.5]) {
        wheel(k, z, 0.38, 0.34, () => {
          if (!k.low) return roadWheel(k, N, N.trim, x + s * 0.28, 0.38, z, 0.3, 0.4, 0.04);
          k.axle(N.trim, 0.3, 0.56, x, 0.38, z, 16);
          k.axle(N.steel, 0.08, 0.64, x, 0.38, z, 8);
          k.bit(N.hole, 0.58, 0.09, 0.09, x, 0.57, z);
        });
      }
      for (const z of [-0.9, 0.9]) k.cyl(N.steel, 0.11, 0.11, 0.5, x + s * 0.2, 0.95, z, 0, 0, 0, 10);
    });
    k.side(N.plate, [[-3.7, 0.95], [-3.2, 0.5], [3.3, 0.5], [3.6, 1.0], [3.5, 1.8], [-1.8, 1.8], [-2.6, 1.6]], 2.15, 0, 0.03);
    k.box(N.plate, 3.0, 0.4, 4.2, 0, 1.62, 0.9, 0, 0, 0, 0.03);
    k.cyl(N.plain, 0.95, 1.0, 0.9, 0, 2.25, -0.9, 0, 0, 0, 24);
    strapRingAt(V, k, 1.0, 1.9, -0.9);
    strapRingAt(V, k, 0.955, 2.6, -0.9);
    k.cyl(N.trim, 0.45, 0.48, 0.45, 0, 2.92, -0.7, 0, 0, 0, 16);
    both((s, face) => {
      // Behind the beam, leaving room ahead of it for the number.
      insignia(V, k, -s * 2.5, s * Math.sin(2.5) * 0.985, 2.25, -0.9 - Math.cos(2.5) * 0.985, 0.45);
      louvre(V, k, face, s * 1.5, 1.62, 2.0, 1.5, 0.25);
      k.box(N.wood, 0.25, 0.5, 2.2, s * 0.9 + s * 0.2, 2.07, 2.0, 0, 0, 0, 0.02);
    });
    fixedGun(V, k, 'f', 0, 2.25, -1.85, 1.3, 0.07);
    crate(V, k, 0, 1.82, 2.2, 1.4, 0.6, 1.4);
    bedroll(V, k, 0, 1.82, 0.9, 2.0);
    exhaust(V, k, 0, 2.0, 3.2, 0.6, 0.6);
    pennant(V, k, 1.3, 1.82, 0.4);
    return { eye: [0, 4.2, -1.2], radius: 3.0, height: 3.2, len: 8 };
  }];

  // ---------- Germany ----------

  function lkwagen(V, L, withTurret) {
    const { k, N } = V;
    const f = -L / 2, b = L / 2, gap = L > 4.6 ? 0.95 : 0.82, w = 0.38;
    frames(k, N, gap, w, [[f + 0.35, 0.75, 0.34], [f + 0.9, 0.86, 0.2], [b - 0.7, 0.86, 0.2], [b - 0.35, 0.6, 0.34], [b - 0.8, 0.28, 0.22], [f + 1.0, 0.28, 0.22]], -0.07);
    both((s) => {
      for (let i = 0; i < 4; i++) {
        const cx = s * (gap + w / 2 + 0.035), cz = f + 1.2 + (i * (L - 2.3)) / 3;
        refine(k, () => k.box(N.hole, 0.03, 0.18, 0.5, cx, 0.62, cz, 0, 0, 0, 0), () => chute(k, N, cx, 0.62, cz, 0.52, 0.22, 0.04));
      }
    });
    const hw = gap - w / 2;
    const mid = f + L * 0.52;
    // Engine bonnet in front, cab behind.
    k.loft(N.plate, [[f + 0.25, 1.35], [mid, 1.6]].map(([z, t]) => ({ z, pts: [[hw, 0.4], [hw, t - 0.15], [hw - 0.15, t], [-hw + 0.15, t], [-hw, t - 0.15], [-hw, 0.4]] })));
    louvre(V, k, 'f', 0, 0.95, f + 0.25, hw * 1.4, 0.45);
    both((s, face) => louvre(V, k, face, s * hw, 1.25, f + 1.5, 0.8, 0.22));
    const cw = gap + 0.12;
    const top = withTurret ? 1.95 : 2.35;
    k.loft(N.plate, [
      [mid, 1.1, top, cw - 0.1, cw - 0.2], [mid + 0.35, 1.15, top, cw, cw - 0.1], [b - 0.4, 1.15, top, cw, cw - 0.1], [b - 0.1, 1.2, top - 0.2, cw - 0.3, cw - 0.4],
    ].map(([z, y0, y1, w0, w1]) => ({ z, pts: [[w0, y0], [w1, y1], [-w1, y1], [-w0, y0]] })));
    k.box(N.plate, hw * 2, 0.9, b - 0.4 - mid, 0, 0.8, (mid + b - 0.4) / 2);
    both((s, face) => {
      insignia(V, k, face, s * (cw - 0.05), (1.15 + top) / 2, mid + (b - mid) * 0.5, withTurret ? 0.5 : 0.6);
      refine(k, () => {
        k.rod(N.rust, 0.05, [s * (hw - 0.15), 1.45, f + 1.0], [s * (hw + 0.15), 1.25, f + 1.1], 8);
        k.tube(N.rust, 0.09, 1.3, s * (hw + 0.18), 1.22, f + 1.75, 10);
      }, () => {
        const ex = s * (hw + 0.18);
        pipe(k, N.rust, 0.045, bent([[s * (hw - 0.12), 1.22, f + 0.98], [ex, 1.22, f + 0.98], [ex, 1.22, f + 1.3]], 0.1), 10);
        flange(k, N, 0.045, [s * hw, 1.22, f + 0.98], [s, 0, 0]);
        silencer(k, N, ex, 1.22, f + 1.72, 0.09, 1.2, 0.045, (q) => [s * (hw - 0.02), 1.22, q]);
        tailpipe(k, N, 0.045, [[ex, 1.22, f + 2.2], [ex, 1.22, f + 2.5]]);
      });
    });
    V.exhaust = [hw + 0.18, 1.22, f + 2.45];
    return { f, b, mid, top, cw };
  }

  BUILD.ger.trike = ['LK I', (V) => {
    const R = lkwagen(V, 4.4, true);
    V.turret(R.top, R.mid + 1.0, (t) => {
      t.cyl(V.N.plain, 0.55, 0.58, 0.55, 0, 0.27, 0, 0, 0, 0, 24);
      t.cyl(V.N.trim, 0.5, 0.57, 0.08, 0, 0.58, 0);
      strapRing(V, t, 0.58, 0.08, 22);
      strapRing(V, t, 0.555, 0.48, 22);
      slit(V, t, 'r', 0.56, 0.3, 0, 0.2);
      slit(V, t, 'l', -0.56, 0.3, 0, 0.2);
    }, [0, 0.3, -0.56], (g) => mg(g, V.N, 1.1));
    pennant(V, V.k, 0.6, R.top, R.b - 0.5);
    return { eye: [0, 3.3, R.mid + 1.0], seat: [0, 3.05, R.mid + 0.9], radius: 1.6, height: 2.6, len: 4.2 };
  }];

  BUILD.ger.quad = ['LK II', (V) => {
    const { k, N } = V;
    const R = lkwagen(V, 5.2, false);
    k.side(N.plain, [[R.mid - 0.5, 1.5], [R.mid - 0.3, 2.25], [R.mid + 0.2, R.top], [R.mid + 0.2, 1.5]], 0.9, 0, 0.03);
    V.casemate(0, 1.95, R.mid - 0.42, 1.5, 0.06, 0.6);
    const hw = V.piloted ? 1.0 : 0; // widened under the commander's roof gun
    k.box(N.trim, hw || 0.8, 0.2, hw || 0.7, 0, R.top + 0.1, R.mid + 1.1, 0, 0, 0, 0.03);
    both((s, face) => slit(V, k, face, s * (R.cw - 0.09), 2.2, R.mid + 0.6, 0.25));
    hatch(V, k, 'b', 0, 1.7, R.b - 0.1, 0.6, 0.8);
    if (V.piloted) pennant(V, k, -0.5, 1.45, -1.2); // out of the roof gun's sweep
    else pennant(V, k, -0.6, R.top, R.b - 0.5);
    return { eye: [0, 3.5, R.mid + 0.8], roof: [0, R.top + 0.2, R.mid + 1.1], radius: 2.0, height: 2.6, len: 5.2 };
  }];

  /** The A7V's boat-shaped armored box. */
  function a7vHull(k, N, L, W, y0, y1) {
    const f = -L / 2, b = L / 2;
    const sec = (z, w0, w1, t) => ({ z, pts: [[w0, y0], [w0, y1 - 0.7], [w1, t], [-w1, t], [-w0, y1 - 0.7], [-w0, y0]] });
    k.loft(N.plate, [sec(f, W * 0.55, W * 0.4, y1 - 0.55), sec(f + 0.9, W, W - 0.3, y1), sec(b - 0.9, W, W - 0.3, y1), sec(b, W * 0.55, W * 0.4, y1 - 0.55)]);
    for (const s of [-1, 1]) {
      k.bit(N.strap, 0.04, 0.08, L - 1.8, s * W, y1 - 0.7, 0);
      k.rivets(N.trim, [s * (W + 0.02), y1 - 0.7, f + 1], [s * (W + 0.02), y1 - 0.7, b - 1], 0.25, 0.018);
      for (let i = 0; i < 5; i++) k.bit(N.strap, 0.04, y1 - 0.7 - y0, 0.07, s * W, (y0 + y1 - 0.7) / 2, f + 1 + (i * (L - 2)) / 4);
    }
  }

  BUILD.ger.combatTank = ['A7V', (V) => {
    const { k, N } = V;
    const L = 7.3, W = 1.55, top = 2.75;
    runningGear(k, N, 1.15, 0.5, [[-2.8, 0.45, 0.4], [2.8, 0.45, 0.4]], { road: [-2.2, 2.2, 12, 0.11], pitch: 0.24 });
    a7vHull(k, N, L, W, 0.88, top);
    cupola(V, k, 0, top, 0, 1.6, 0.6, 1.5);
    V.casemate(0, 1.55, -L / 2, 1.5, 0.075, 0.6);
    fixedMg(V, k, 'b', 0.4, 1.6, L / 2, 0.6);
    fixedMg(V, k, 'b', -0.4, 1.6, L / 2, 0.6);
    both((s, face) => {
      fixedMg(V, k, s * -0.9, s * 1.2, 1.6, -L / 2 + 0.45, 0.6);
      fixedMg(V, k, face, s * W, 1.65, -0.7 * s, 0.6);
      fixedMg(V, k, face, s * W, 1.65, -2.2 * s, 0.6);
      insignia(V, k, face, s * (W + 0.01), 1.5, 1.6 * s, 0.75);
      hatch(V, k, face, s * W, 1.4, 0.5 * s, 0.6, 1.1);
      k.box(N.hole, 0.9, 0.04, 1.0, s * 0.6, top + 0.01, 1.7, 0, 0, 0, 0);
      for (let i = 0; i < 8; i++) k.bit(N.trim, 0.9, 0.05, 0.05, s * 0.6, top + 0.04, 1.25 + i * 0.13);
      mouthOf(k, [s * 0.6, top + 0.07, 1.7], [0, 1, 0], 0.14);
    });
    slit(V, k, 'f', 0, 2.08, -L / 2, 0.5);
    V.exhaust = [0, top + 0.1, 1.7];
    towHook(V, k, 0.5, 1.0, L / 2 + 0.05);
    pennant(V, k, 1.0, top, 2.5);
    return { eye: [0, 4.4, 0.4], roof: [0, top + 0.65, -0.2], radius: 2.45, height: 3.4, len: 7.4 };
  }];

  BUILD.ger.siegeTank = ['K-Wagen', (V) => {
    const { k, N } = V;
    const R = rhomboid(V, { L: 9.6, H: 2.9, gap: 1.4, w: 0.75, noMark: true });
    k.box(N.plate, 2.0, 0.5, 6.0, 0, 2.8, 0.1, 0, 0, 0, 0.03);
    k.cyl(N.plain, 0.6, 0.68, 0.6, 0, 3.35, -1.8, 0, 0, 0, 18);
    slit(V, k, 'f', 0, 3.4, -2.42, 0.3);
    // Long battery sponsons with two guns a side.
    V.sponsons(R.outer, 1.55, -0.6, { out: 0.8, len: 3.6, h: 1.5, gun: 2.1, r: 0.085 });
    both((s, face) => {
      insignia(V, k, face, s * (R.outer + 0.005), 1.9, R.f + 1.7, 0.7);
      insignia(V, k, face, s * (R.outer + 0.005), 1.6, 2.6, 0.8);
      refine(k, () => k.cyl(N.rust, 0.12, 0.14, 0.6, s * 0.5, 3.35, 2.2, 0, 0, 0, 12), () => stack(k, N, s * 0.5, 2.2, 3.05, 3.65, 0.14, 0.12));
      k.box(N.hole, 0.7, 0.04, 1.4, s * 0.5, 3.06, 0.8, 0, 0, 0, 0);
      for (let i = 0; i < 9; i++) k.bit(N.trim, 0.7, 0.05, 0.06, s * 0.5, 3.09, 0.2 + i * 0.15);
    });
    V.exhaust = [0.5, 3.7, 2.2];
    pennant(V, k, 0.8, 3.05, 2.9);
    return { eye: [0, 4.8, -0.6], roof: [0, 3.65, -1.8], radius: 2.75, height: 3.6, len: 8.6 };
  }];

  BUILD.ger.harvester = ['A7V Überlandwagen', (V) => {
    const { k, N } = V;
    runningGear(k, N, 1.3, 0.6, [[-3.4, 0.55, 0.48], [3.4, 0.55, 0.48], [-2.8, 0.36, 0.3], [2.8, 0.36, 0.3]], { road: [-2.6, 2.6, 12, 0.14], pitch: 0.28 });
    k.box(N.trimPlate, 2.0, 0.7, 7.4, 0, 0.85, 0);
    k.box(N.wood2, 3.4, 0.14, 7.8, 0, 1.27, 0);
    // Central engine house between two cargo beds.
    k.hull(N.plate, [[-1.1, 1.3, 2.7, 1.0, 0.9], [1.1, 1.3, 2.7, 1.0, 0.9]]);
    both((s, face) => {
      insignia(V, k, face, s * 0.96, 2.0, 0, 0.8);
      for (let i = 0; i < 3; i++) k.box(N.wood, 0.06, 0.2, 7.6, s * 1.67, 1.5 + i * 0.24, 0, 0, 0, 0, 0);
      for (let i = 0; i < 7; i++) k.bit(N.steel, 0.1, 0.95, 0.08, s * 1.68, 1.75, -3.7 + i * 1.233);
      k.box(N.trimPlate, 0.06, 0.7, 1.9, s * 1.75, 1.75, -1.6, 0, 0, 0, 0.01); // board for the number
      for (const z of [-0.9, 0.9]) k.rod(N.steel, 0.04, [s * 1.2, 2.0, z * 1.2], [s * 1.2, 3.5, z * 1.2], 6);
      for (const z of [-1.08, 1.08]) k.bit(N.steel, 0.5, 0.05, 0.06, s * 1.05, 2.0, z);
    });
    for (const z of [-3.85, 3.85]) for (let i = 0; i < 3; i++) k.box(N.wood, 3.3, 0.2, 0.06, 0, 1.5 + i * 0.24, z, 0, 0, 0, 0);
    refine(k, () => k.side(N.cloth, [[-1.4, 3.45], [-0.4, 3.7], [0.4, 3.7], [1.4, 3.45], [1.4, 3.4], [0.4, 3.64], [-0.4, 3.64], [-1.4, 3.4]], 2.7, 0, 0.01), () => awning(k, N, 1.35, -1.4, 1.4));
    k.box(N.wood2, 1.6, 0.1, 0.45, 0, 2.75, -0.5);
    for (let i = 0; i < 8; i++) crate(V, k, (i % 2 ? 0.75 : -0.75), 1.34 + (i > 5 ? 0.7 : 0), (i < 4 ? -3.2 + (i >> 1) * 1.2 : 2.2), 1.2, 0.7, 1.0);
    for (let i = 0; i < 4; i++) crate(V, k, -1.1 + i * 0.73, 1.34, 3.3, 0.65, 0.5 + (i % 2) * 0.2, 0.8);
    for (const x of [-0.8, 0.1, 0.9]) bedroll(V, k, x, 2.04, -3.2, 1.0, true);
    refine(k, () => k.rod(N.rust, 0.08, [0.8, 2.7, 0.8], [1.0, 4.0, 1.5], 8), () => {
      tailpipe(k, N, 0.075, [[0.7, 2.45, 1.0], [0.7, 2.45, 1.55], [1.0, 4.0, 1.55]], 0.16);
      flange(k, N, 0.075, [0.7, 2.45, 1.1], [0, 0, 1]);
    });
    V.exhaust = [1.0, 4.0, 1.5];
    pennant(V, k, -1.2, 3.5, 1.1);
    return { eye: [0, 4.7, -1.6], radius: 3.1, height: 3.8, len: 8.4 };
  }];

  BUILD.ger.mcv = ['A7V/U', (V) => {
    const { k, N } = V;
    const R = rhomboid(V, { L: 8.4, H: 2.6, gap: 1.3, w: 0.64, noMark: true });
    both((s, face) => {
      k.top(N.plate, [[s * (R.outer - 0.05), -1.6], [s * (R.outer + 0.7), -1.0], [s * (R.outer + 0.7), 1.0], [s * (R.outer - 0.05), 1.6]], 1.4, 0.75, 0.025);
      insignia(V, k, face, s * (R.outer + 0.7), 1.45, 0, 0.75);
      hatch(V, k, face, s * R.outer, 1.4, 2.3, 0.6, 0.9);
    });
    k.box(N.plate, 1.9, 0.4, 4.6, 0, R.deck + 0.2, 0);
    cupola(V, k, 0, R.deck + 0.4, -1.4, 1.3, 0.6, 1.1);
    for (let i = 0; i < 5; i++) k.tube(N.wood, 0.16, 2.4, -0.65 + i * 0.33, R.deck + 0.56, 1.1, 10);
    k.axle(N.wood2, 0.16, 1.4, 0, R.deck + 0.86, 1.2, 10);
    exhaust(V, k, 0.85, R.deck + 0.5, -0.6, 0.8, 0.4);
    pennant(V, k, 0.5, R.deck + 1.0, -1.0);
    return { eye: [0, 4.5, -1.6], radius: 3.0, height: 3.4, len: 8.4 };
  }];

  // ---------- the commander's own gun ----------
  // Only the tank being driven carries this roof gun, and its gunner looks at it from
  // arm's length, so it alone is built and finished at a finer level.

  /** Finishes of that gun. `camo` beyond ±2.5 marks painted parts for the finer finish. */
  const ownFinish = (N) => N.own || (N.own = {
    paint: Object.assign({}, N.plain, { camo: 3 }),
    trim: Object.assign({}, N.trim, { camo: -3 }),
    strap: Object.assign({}, N.strap, { camo: -3 }),
    gun: N.gun, steel: N.steel, hole: N.hole, brass: N.brass, wood2: N.wood2,
  });

  /** Collects triangles, one part per finish, each corner with its own wear. */
  function bench(k, N) {
    const bins = new Map();
    const own = ownFinish(N), nameOf = new Map(Object.keys(own).map((q) => [own[q], q]));
    let M = new THREE.Matrix4(), E = M.elements;
    const stack = [];
    const grow = (b, cap) => {
      for (const [key, w] of [['p', 3], ['n', 3], ['e', 4], ['uv', 2], ['w', 1]]) {
        const a = new Float32Array(cap * w);
        if (b[key]) a.set(b[key]);
        b[key] = a;
      }
      b.cap = cap;
    };
    let last = null, lastMat = null;
    const bin = (mat) => {
      if (mat === lastMat) return last;
      let b = bins.get(mat);
      if (!b) { bins.set(mat, (b = { c: 0, kind: mat.kind })); grow(b, 1024); }
      lastMat = mat;
      return (last = b);
    };
    // One corner in the current frame. For steel: polish, crevice, turned, heat. For paint: e0..e3 rim distances and wear.
    const emit = (b, x, y, z, nx, ny, nz, u, v, e0, e1, e2, e3, w) => {
      if (b.c === b.cap) grow(b, b.cap * 2);
      const i = b.c++, i3 = i * 3, i4 = i * 4, P = b.p, Q = b.n, R = b.e;
      P[i3] = E[0] * x + E[4] * y + E[8] * z + E[12];
      P[i3 + 1] = E[1] * x + E[5] * y + E[9] * z + E[13];
      P[i3 + 2] = E[2] * x + E[6] * y + E[10] * z + E[14];
      const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nx *= l; ny *= l; nz *= l;
      Q[i3] = E[0] * nx + E[4] * ny + E[8] * nz;
      Q[i3 + 1] = E[1] * nx + E[5] * ny + E[9] * nz;
      Q[i3 + 2] = E[2] * nx + E[6] * ny + E[10] * nz;
      b.uv[i * 2] = u; b.uv[i * 2 + 1] = v;
      R[i4] = e0; R[i4 + 1] = e1; R[i4 + 2] = e2; R[i4 + 3] = e3;
      b.w[i] = w;
    };
    // A corner: { p, n, uv, pol, cav, turn, heat, e4, edge, wear }.
    const put = (b, c) => {
      const p = c.p, n = c.n, u = c.uv[0], v = c.uv[1];
      if (b.kind === 2) emit(b, p[0], p[1], p[2], n[0], n[1], n[2], u, v, c.pol || 0, c.cav || 0, c.turn || 0, 40 + (c.heat || 0), 0.3);
      else if (b.kind > 2) emit(b, p[0], p[1], p[2], n[0], n[1], n[2], u, v, 9, 9, 9, 9, 0.3);
      else if (c.e4) emit(b, p[0], p[1], p[2], n[0], n[1], n[2], u, v, c.e4[0], c.e4[1], c.e4[2], c.e4[3], c.wear || 0);
      else emit(b, p[0], p[1], p[2], n[0], n[1], n[2], u, v, c.edge != null ? c.edge : 9, 9, 9, 9, c.wear || 0);
    };
    const tri = (mat, A, B, C) => {
      const b = bin(mat);
      const ux = B.p[0] - A.p[0], uy = B.p[1] - A.p[1], uz = B.p[2] - A.p[2], wx = C.p[0] - A.p[0], wy = C.p[1] - A.p[1], wz = C.p[2] - A.p[2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      if (nx * nx + ny * ny + nz * nz < 1e-16) return;
      const d = nx * (A.n[0] + B.n[0] + C.n[0]) + ny * (A.n[1] + B.n[1] + C.n[1]) + nz * (A.n[2] + B.n[2] + C.n[2]);
      put(b, A);
      if (d < 0) put(b, C), put(b, B);
      else put(b, B), put(b, C);
    };
    const quad = (mat, A, B, C, F) => (tri(mat, A, B, C), tri(mat, A, C, F));
    const set = (m) => ((M = m), (E = m.elements));
    const within = (m, make) => { stack.push(M); set(m.premultiply(M)); make(); set(stack.pop()); };
    const UP = new THREE.Vector3(0, 1, 0), dirV = new THREE.Vector3(), quat = new THREE.Quaternion(), eul = new THREE.Euler();
    const circles = {};

    const T = {
      own,
      /** Build `make` in a frame moved to `at` and turned by Euler angles (YXZ). */
      in(at, rot, make) {
        within(new THREE.Matrix4().makeRotationFromEuler(eul.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, 'YXZ')).setPosition(at[0], at[1], at[2]), make);
      },
      /** Build `make` with its +y axis pointing from `at` along `dir`. */
      along(at, dir, make) {
        quat.setFromUnitVectors(UP, dirV.set(dir[0], dir[1], dir[2]).normalize());
        within(new THREE.Matrix4().makeRotationFromQuaternion(quat).setPosition(at[0], at[1], at[2]), make);
      },
      /**
       * Solid turned about +y. Profile points are [r, y, polish, crevice], listed up the
       * outside. Convex corners are rubbed bright and concave ones gather grime.
       * o: { pol, heat(y), turn, flat, even, edge }.
       */
      lathe(mat, pts, seg, o) {
        o = o || {};
        const b = bin(mat), kind = b.kind;
        const n = pts.length - 1, D = [], L = [];
        for (let i = 0; i < n; i++) {
          const dr = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], l = Math.hypot(dr, dy) || 1e-6;
          D.push([dr / l, dy / l]); L.push(l);
        }
        const base = o.pol || 0.08, turn = o.turn != null ? o.turn : 1, mid = [base, 0];
        // Bend at each corner: positive turns outward over an edge.
        const fin = pts.map((p, i) => {
          const bend = i && i < n && p[0] > 1e-4 ? D[i - 1][1] * D[i][0] - D[i - 1][0] * D[i][1] : 0;
          return [p[2] != null ? p[2] : Math.min(1, base + Math.max(0, bend) * 0.9), p[3] != null ? p[3] : Math.min(0.85, Math.max(0, -bend) * 1.1)];
        });
        const nrm = (i, j) => {
          const a = D[i];
          if (j < 0 || j >= n || a[0] * D[j][0] + a[1] * D[j][1] < 0.8) return [a[1], -a[0]];
          const x = a[1] + D[j][1], y = -a[0] - D[j][0], l = Math.hypot(x, y);
          return [x / l, y / l];
        };
        let R = 0;
        for (const p of pts) R = Math.max(R, p[0]);
        let C = circles[seg];
        if (!C) { C = circles[seg] = []; for (let s = 0; s <= seg * 2; s++) C.push(Math.sin((s / seg) * Math.PI), Math.cos((s / seg) * Math.PI)); }
        const arc = (TAU * R) / seg;
        let run = 0, fs = 0, fc = 0;
        const V = (q, s) => {
          const cs = C[s * 4], cc = C[s * 4 + 1], gs = o.flat ? fs : cs, gc = o.flat ? fc : cc;
          if (kind === 2) emit(b, q.r * cs, q.y, q.r * cc, q.x * gs, q.z, q.x * gc, q.u, s * arc, q.f[0], q.f[1], turn, q.h, 0.3);
          else emit(b, q.r * cs, q.y, q.r * cc, q.x * gs, q.z, q.x * gc, q.u, s * arc, kind < 2 ? (o.edge != null ? o.edge : 0.3 - q.f[0] * 0.3) : 9, 9, 9, 9, kind < 2 ? 0 : 0.3);
        };
        for (let i = 0; i < n; i++) {
          const na = nrm(i, i - 1), nb = nrm(i, i + 1);
          // Split long runs so that wear and grime stay close to the corners.
          const w = 0.018, cuts = [0], fa = fin[i], fb = fin[i + 1];
          if (!o.even && L[i] > w * 3) {
            if (fa[0] > base + 0.05 || fa[1] > 0.05) cuts.push(w / L[i]);
            if (fb[0] > base + 0.05 || fb[1] > 0.05) cuts.push(1 - w / L[i]);
          }
          cuts.push(1);
          const ring = cuts.map((t, ci) => {
            const r = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
            const x = na[0] + (nb[0] - na[0]) * t, z = na[1] + (nb[1] - na[1]) * t, l = Math.hypot(x, z) || 1;
            return { r, y, x: x / l, z: z / l, f: ci === 0 ? fa : ci === cuts.length - 1 ? fb : mid, u: run + L[i] * t, h: 40 + (o.heat ? o.heat(y) : 0) };
          });
          run += L[i];
          for (let s = 0; s < seg; s++) {
            fs = C[s * 4 + 2]; fc = C[s * 4 + 3];
            for (let j = 0; j < ring.length - 1; j++) {
              const A = ring[j], B = ring[j + 1];
              if (A.r > 0) V(A, s), V(A, s + 1), V(B, s + 1);
              if (B.r > 0) V(A, s), V(B, s + 1), V(B, s);
            }
          }
        }
      },
      /** Turned solid running forward (-z) from (x, y, z). */
      fore(mat, pts, x, y, z, seg, o) { T.in([x, y, z], [-HALF, 0, 0], () => T.lathe(mat, pts, seg, o)); },
      /** Turned solid about x, running outward toward `s`. */
      disc(mat, pts, x, y, z, s, seg, o) { T.in([x, y, z], [0, 0, -s * HALF], () => T.lathe(mat, pts, seg, o)); },
      spun(mat, pts, x, y, z, seg, o) { T.in([x, y, z], [0, 0, 0], () => T.lathe(mat, pts, seg, o)); },
      /** Domed rivet head standing out along `dir`. */
      rivet(mat, r, at, dir) {
        T.along(at, dir, () => T.lathe(mat, [[r, -r * 0.1, 0.1, 0.6], [r * 0.75, r * 0.48, 0.35, 0], [0, r * 0.72, 0.7, 0]], 7, { turn: 0, edge: 0.2, even: true }));
      },
      /** Hex bolt head on a washer. */
      bolt(mat, r, at, dir, seg) {
        T.along(at, dir, () => {
          if (r > 0.0115) T.lathe(mat, [[r * 1.45, -r * 0.1, 0, 0.7], [r * 1.3, r * 0.2, 0.5, 0], [r * 0.8, r * 0.2, 0, 0.6]], 8, { turn: 0, even: true });
          T.lathe(mat, [[r, -r * 0.1, 0.1, 0.5], [r, r * 0.7, 0.6, 0], [r * 0.8, r * 0.9, 0.7, 0], [0, r * 0.9, 0.25, 0]], seg || 6, { flat: true, turn: 0, even: true });
        });
      },
      /** Round bar from a to b, both ends buried in what it joins. */
      bar(mat, r, a, b, seg, o) {
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d), e = Math.min(r * 0.4, l * 0.2);
        T.along(a, d, () => T.lathe(mat, [[r - e, 0], [r, e], [r, l - e], [r - e, l]], seg || 10, o));
      },
      /**
       * Plate cut to a convex outline [[x, y]] in the xy plane, `t` thick about z = 0,
       * with rounded corners and edges. o: { rc corner radius, b edge radius, steps, pol, wear, hide (the face, 1 or -1, left out) }.
       */
      slab(mat, pts, t, o) {
        o = o || {};
        const b = Math.min(o.b != null ? o.b : 0.006, t * 0.45);
        let P = pts.slice();
        let area = 0;
        P.forEach((p, i) => { const q = P[(i + 1) % P.length]; area += p[0] * q[1] - q[0] * p[1]; });
        if (area < 0) P.reverse();
        const rc = Math.max(o.rc != null ? o.rc : b * 1.5, b * 1.05);
        const steps = o.steps || (rc > 0.03 ? 6 : 3);
        // Outline as points with outward normals.
        const O = [];
        const n = P.length;
        for (let i = 0; i < n; i++) {
          const p = P[i], a = P[(i + n - 1) % n], c = P[(i + 1) % n];
          let ax = a[0] - p[0], ay = a[1] - p[1], cx = c[0] - p[0], cy = c[1] - p[1];
          const la = Math.hypot(ax, ay), lc = Math.hypot(cx, cy);
          ax /= la; ay /= la; cx /= lc; cy /= lc;
          const half = Math.acos(Math.max(-1, Math.min(1, ax * cx + ay * cy))) / 2;
          let r = rc, d = r / Math.tan(half);
          const lim = Math.min(la, lc) * 0.45;
          if (d > lim) (d = lim), (r = d * Math.tan(half));
          let bx = ax + cx, by = ay + cy; const lb = Math.hypot(bx, by); bx /= lb; by /= lb;
          const h = r / Math.sin(half), mx = p[0] + bx * h, my = p[1] + by * h;
          const a0 = Math.atan2(ax, -ay), a1 = Math.atan2(-cx, cy);
          let sweep = a1 - a0; while (sweep < 0) sweep += TAU; while (sweep > TAU) sweep -= TAU;
          for (let s = 0; s <= steps; s++) {
            const q = a0 + (sweep * s) / steps, nx = Math.cos(q), ny = Math.sin(q);
            O.push({ x: mx + nx * r, y: my + ny * r, nx, ny });
          }
        }
        let cx = 0, cy = 0;
        for (const q of O) (cx += q.x / O.length), (cy += q.y / O.length);
        const h = t / 2, pol = o.pol || 0.06;
        const corner = (q, inset, z, k, s, uv) => {
          // k: 0 on the face, 1 on the wall.
          const kn = Math.sin(k * HALF), kz = Math.cos(k * HALF);
          const lip = K.length === 2 ? k === 0 : k > 0 && k < 1;
          return { p: [q.x - q.nx * inset, q.y - q.ny * inset, z], n: [q.nx * kn, q.ny * kn, kz * s], uv, pol: lip ? 0.6 : pol, edge: inset, wear: lip ? (o.wear != null ? o.wear : 0.5) : 0 };
        };
        const K = b > 0.006 ? [0, 0.5, 1] : [0, 1];
        let arc = 0;
        const arcs = O.map((q, i) => { if (i) arc += Math.hypot(q.x - O[i - 1].x, q.y - O[i - 1].y); return arc; });
        const wall = (i, k, s) => {
          const q = O[i], inset = b * (1 - Math.sin(k * HALF)), z = s * (h - b * (1 - Math.cos(k * HALF)));
          return corner(q, inset, z, k, s, [arcs[i], z + (1 - k) * b * s]);
        };
        const face = (q, inset, s) => {
          const c = corner(q, inset, s * h, 0, s, [0, 0]);
          c.uv = [c.p[0] * s, c.p[1]];
          c.e4 = e4(c.p[0], c.p[1]);
          return c;
        };
        // Wear on a painted face is measured from its four sides.
        const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        const e4 = (x, y) => [x - x0, x1 - x, y - y0, y1 - y];
        const sides = [1, -1].map((s) => ({
          W: K.map((k) => O.map((q, i) => wall(i, k, s))),
          F: O.map((q) => face(q, b, s)),
          mid: { p: [cx, cy, s * h], n: [0, 0, s], uv: [cx * s, cy], pol, e4: e4(cx, cy) },
        }));
        const top = K.length - 1;
        for (let i = 0; i < O.length; i++) {
          const j = (i + 1) % O.length;
          quad(mat, sides[0].W[top][i], sides[0].W[top][j], sides[1].W[top][j], sides[1].W[top][i]);
          for (const { W, F, mid } of sides) {
            if (o.hide === (mid.n[2] > 0 ? 1 : -1)) continue;
            for (let k = 0; k < top; k++) quad(mat, W[k][i], W[k][j], W[k + 1][j], W[k + 1][i]);
            tri(mat, F[i], F[j], mid);
          }
        }
      },
      /** Rounded box w x h x d centered at (x, y, z). */
      box(mat, w, h, d, x, y, z, o) {
        o = o || {};
        const b = o.b != null ? o.b : Math.min(0.008, Math.min(w, h, d) * 0.25);
        T.in([x, y, z], o.rot || [0, 0, 0], () => T.slab(mat, [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], d, Object.assign({ b, rc: b * 1.6, steps: b > 0.006 || o.rc ? 2 : 1 }, o)));
      },
      /** Slab whose outline is given in (z, y), `t` thick about x. */
      side(mat, pts, t, x, o) {
        T.in([x, 0, 0], [0, -HALF, 0], () => T.slab(mat, pts, t, o));
      },
      /** Bent tube through points. */
      tube(mat, r, pts, R, seg, o) {
        o = o || {};
        const V = bent(pts, R || r * 2.5, 4).map((p) => new THREE.Vector3(...p));
        const n = V.length - 1;
        seg = seg || 12;
        const Tn = V.map((p, i) => V[Math.min(n, i + 1)].clone().sub(V[Math.max(0, i - 1)]).normalize());
        let a = new THREE.Vector3(Math.abs(Tn[0].x) < 0.8 ? 1 : 0, Math.abs(Tn[0].x) < 0.8 ? 0 : 1, 0), len = 0;
        const rings = V.map((p, i) => {
          const t = Tn[i];
          a = a.clone().addScaledVector(t, -a.dot(t)).normalize();
          const c = new THREE.Vector3().crossVectors(t, a);
          if (i) len += p.distanceTo(V[i - 1]);
          const out = [];
          for (let s = 0; s <= seg; s++) {
            const q = (s / seg) * TAU, nn = a.clone().multiplyScalar(Math.cos(q)).addScaledVector(c, Math.sin(q));
            out.push({ p: p.clone().addScaledVector(nn, r).toArray(), n: nn.toArray(), uv: [len, q * r], pol: o.pol || 0.15, cav: 0, turn: 0.5, edge: 0.2 });
          }
          return out;
        });
        for (let i = 0; i < n; i++) for (let s = 0; s < seg; s++) quad(mat, rings[i][s], rings[i][s + 1], rings[i + 1][s + 1], rings[i + 1][s]);
      },
      done() {
        for (const [mat, b] of bins) {
          const g = new THREE.BufferGeometry(), c = b.c;
          g.setAttribute('position', new THREE.BufferAttribute(b.p.slice(0, c * 3), 3));
          g.setAttribute('normal', new THREE.BufferAttribute(b.n.slice(0, c * 3), 3));
          k.list.push({ g, mat, wear: b.w.slice(0, c), rim: b.e.slice(0, c * 4), uv: b.uv.slice(0, c * 2), tint: 1, finish: nameOf.get(mat) });
        }
      },
    };
    return T;
  }

  /** The commander's cannon: a built-up barrel in a cradle, with flank recuperators and sights. */
  function ownCannon(k, N, len) {
    const T = bench(k, N), { gun, steel } = T.own;
    const r = 0.085, S = 24;
    const J = len * 0.4, M = len + r * 0.1, B = r * 0.62;
    const heat = (f) => Math.max(0, Math.min(1, (f - (M - 1.0)) / 1.0));
    const chase = (f) => r * (1.04 - (0.2 * (f - J)) / (M - J));
    const sw = Math.min(r * 3.2, (M - J) * 0.3), c1 = M - sw;
    const H2 = J + (c1 - J) * 0.45; // end of the second hoop
    const h2 = (f) => chase(f) + r * 0.2;

    // The barrel itself: jacket, a second shrunk-on hoop, tapered chase and muzzle swell.
    const P = [[r * 1.3, -0.05], [r * 1.36, J - 0.02], [r * 1.36, J], [r * 1.28, J + 0.012], [h2(J) + 0.004, J + 0.016, 0.1, 0.8]];
    // A groove turned into the hoop, then its shoulder.
    const g0 = J + (H2 - J) * 0.62;
    P.push([h2(g0), g0], [h2(g0) - 0.005, g0 + 0.004, 0, 0.9], [h2(g0) - 0.005, g0 + 0.012, 0, 0.9], [h2(g0 + 0.016), g0 + 0.016]);
    P.push([h2(H2), H2], [h2(H2) - 0.004, H2 + 0.006], [chase(H2) + 0.002, H2 + 0.03, 0.1, 0.8]);
    for (let i = 1; i <= 3; i++) { const f = H2 + 0.03 + ((c1 - H2 - 0.03) * i) / 3; P.push([chase(f), f, 0.08, 0]); }
    for (let i = 1; i <= 4; i++) {
      const t = i / 4, e = t * t * (3 - 2 * t);
      P.push([chase(c1) + (r * 1.12 - chase(c1)) * e, c1 + sw * 0.62 * t, 0.1, 0]);
    }
    P.push([r * 1.12, M - 0.012, 0.3, 0], [r * 1.07, M - 0.003, 0.8, 0], [r * 0.98, M, 0.6, 0], [B + 0.008, M, 0.3, 0], [B, M - 0.008, 0.1, 0.5]);
    T.fore(gun, P, 0, 0, 0, S, { heat, pol: 0.1 });
    T.fore(N.hole, [[B + 0.002, M - 0.008], [B, M - r * 3], [0, M - r * 3]], 0, 0, 0, 16);

    // Cradle sleeve over the rear of the jacket, closed by a bolted gland.
    const C0 = -0.06, C1 = J * 0.5, Rc = r * 1.62;
    T.fore(gun, [
      [r * 1.3, C0 - 0.01], [Rc - 0.008, C0 - 0.01], [Rc, C0], [Rc, C0 + 0.05], [Rc - 0.012, C0 + 0.065, 0.1, 0.6],
      [Rc - 0.012, C1 - 0.07, 0.1, 0.6], [Rc, C1 - 0.055], [Rc, C1 - 0.008], [Rc - 0.008, C1], [r * 1.42, C1, 0.1, 0.8],
    ], 0, 0, 0, S, { pol: 0.12 });
    for (let i = 0; i < 10; i++) {
      const a = ((i + 0.5) / 10) * TAU;
      T.bolt(steel, 0.0065, [Math.sin(a) * (Rc - 0.006), Math.cos(a) * (Rc - 0.006), -(C1 - 0.03)], [Math.sin(a), Math.cos(a), 0]);
    }
    // Where the barrel slides in its cradle the steel is rubbed bright.
    const rj = (f) => r * (1.3 + (0.06 * (f + 0.05)) / (J + 0.03)) + 0.0015;
    T.fore(gun, [[rj(C1) - 0.004, C1, 0.2, 0.8], [rj(C1 + 0.01), C1 + 0.012, 0.5, 0.1], [rj(C1 + 0.08), C1 + 0.08, 0.42, 0], [rj(C1 + 0.18), C1 + 0.18, 0.2, 0], [rj(C1 + 0.24) - 0.003, C1 + 0.24, 0.1, 0]], 0, 0, 0, S, { even: true });
    // Key rib along the top of the cradle, pinned down.
    T.box(gun, 0.034, 0.02, C1 - C0 - 0.16, 0, Rc - 0.008, -(C0 + C1) / 2, { b: 0.005 });
    for (const f of [0.2, 0.5, 0.8]) T.bolt(steel, 0.008, [0, Rc + 0.002, -(C0 + 0.08 + (C1 - C0 - 0.16) * f)], [0, 1, 0]);

    // Locking ring at the front of the jacket, split by a groove.
    const hoop = (f, R0, R1, w, mat, pol) => T.fore(mat, [[R0 - 0.006, f - w, 0, 0.8], [R1 - 0.004, f - w + 0.002], [R1, f - w + 0.007], [R1, f + w - 0.006, 0.8, 0], [R0 - 0.006, f + w, 0, 0.8]], 0, 0, 0, S, { pol, even: true });
    hoop(J - 0.045, r * 1.36, r * 1.55, 0.016, steel, 0.35);
    hoop(J - 0.012, r * 1.36, r * 1.5, 0.014, steel, 0.3);
    // Clamp band carrying the foresight.
    const fs = c1 - 0.06;
    hoop(fs, chase(fs), chase(fs) + 0.012, 0.022, gun, 0.2);
    T.side(gun, [[-fs + 0.02, chase(fs) + 0.005], [-fs - 0.02, chase(fs) + 0.005], [-fs - 0.006, chase(fs) + 0.045], [-fs + 0.004, chase(fs) + 0.045]], 0.01, 0, { b: 0.002, steps: 1 });
    hoop(H2 - 0.03, h2(H2), h2(H2) + 0.01, 0.02, steel, 0.3);

    // Twin recuperators along the upper flanks, tied to the barrel by yokes.
    const E = J + 0.14, Rr = 0.032;
    hoop(E - 0.1, h2(E - 0.1), h2(E - 0.1) + 0.012, 0.024, gun, 0.2);
    for (const s of [-1, 1]) {
      const x = s * 0.118, y = 0.078;
      T.fore(gun, [
        [0, -0.12], [Rr * 0.7, -0.12], [Rr, -0.1], [Rr, E - 0.05, 0.1, 0.5], [Rr + 0.006, E - 0.045], [Rr + 0.006, E - 0.012], [Rr, E - 0.006],
        [Rr * 0.8, E + 0.008], [Rr * 0.45, E + 0.014, 0.1, 0.5],
      ], x, y, 0, 16, { pol: 0.12 });
      T.bolt(steel, 0.012, [x, y, -(E + 0.012)], [0, 0, -1]);
      for (const f of [C1 - 0.03, J - 0.1, E - 0.1]) {
        T.fore(steel, [[Rr - 0.002, f - 0.02, 0, 0.8], [Rr + 0.007, f - 0.016], [Rr + 0.007, f + 0.016], [Rr - 0.002, f + 0.02, 0, 0.8]], x, y, 0, 16, { pol: 0.3 });
        const a = Math.atan2(y, x);
        T.box(gun, 0.08, 0.036, 0.034, x * 0.75, y * 0.75, -f, { rot: [0, 0, a], b: 0.005 });
      }
      // Filler plug.
      T.bolt(N.brass, 0.009, [x, y + Rr - 0.002, -(C1 + 0.12)], [0, 1, 0]);
    }

    // Recoil cylinder beneath, as before.
    const yb = -r * 1.9, Rb = r * 0.62, eb = len * 0.465;
    T.fore(gun, [[0, -0.3], [0.04, -0.3], [Rb, -0.27], [Rb, eb - Rb * 0.9], [Rb * 1.12, eb - Rb * 0.8], [Rb * 1.12, eb - Rb * 0.3], [Rb * 0.8, eb + Rb * 0.05], [0, eb + Rb * 0.15]], 0, yb, 0, 16);
    for (const f of [C1 - 0.03, J - 0.03]) {
      T.box(gun, r * 0.8, r * 1.3, 0.045, 0, -r * 1.35, -f);
      T.fore(steel, [[Rb - 0.002, f - 0.03], [Rb * 1.15, f - 0.02], [Rb * 1.15, f + 0.02], [Rb - 0.002, f + 0.03]], 0, yb, 0, 16);
    }

    // Rear sight on a post over the breech ring.
    T.box(gun, 0.05, 0.03, 0.05, 0, r * 1.66 + 0.008, 0.135, { b: 0.006 });
    for (const s of [-1, 1]) T.box(steel, 0.012, 0.05, 0.01, s * 0.016, r * 1.66 + 0.045, 0.135, { b: 0.003, pol: 0.3 });
    T.box(N.brass, 0.05, 0.012, 0.016, 0, r * 1.66 + 0.04, 0.135, { b: 0.003 });

    // Breech ring, sliding block and operating lever.
    T.fore(gun, [[0, -0.2], [r * 1.6, -0.2], [r * 1.66, -0.19], [r * 1.66, -0.08], [r * 1.58, -0.07]], 0, 0, 0, S);
    T.disc(steel, [[0.05, -0.2], [0.05, 0.2]], 0, 0, 0, 1, 16, { pol: 0.4 });
    const oct = [[-0.09, -0.17], [0.09, -0.17], [0.135, -0.125], [0.135, 0.09], [0.09, 0.135], [-0.09, 0.135], [-0.135, 0.09], [-0.135, -0.125]];
    T.in([0, 0, 0.31], [0, 0, 0], () => {
      T.slab(gun, oct, 0.24, { b: 0.014, rc: 0.02, steps: 2 });
      // The wedge of the breech block, showing on the rear face and on top.
      T.box(steel, 0.15, 0.15, 0.02, 0, 0, 0.122, { b: 0.005, pol: 0.1 });
      T.fore(gun, [[0.04, -0.15], [0.05, -0.145], [0.05, -0.13]], 0, 0, 0, 16);
      T.fore(steel, [[0, -0.165], [0.02, -0.165], [0.026, -0.158], [0.026, -0.145]], 0, 0, 0, 16, { pol: 0.4 });
      T.box(gun, 0.12, 0.016, 0.13, 0, 0.137, 0.01, { b: 0.005, pol: 0.3 });
      for (const [x, y] of [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.085], [0.1, 0.085]]) T.bolt(steel, 0.01, [x, y, 0.12], [0, 0, 1]);
      // Lever on the right.
      T.disc(steel, [[0.035, 0.13], [0.035, 0.16], [0.028, 0.168], [0, 0.168]], 0, -0.02, 0.02, 1, 16);
      T.tube(steel, 0.012, [[0.16, -0.02, 0.02], [0.17, 0.06, 0.08], [0.17, 0.09, 0.14]], 0.05, 10, { pol: 0.4 });
      T.along([0.17, 0.08, 0.12], [0, 0.45, 0.89], () => T.lathe(N.wood2, [[0.012, 0], [0.019, 0.01], [0.02, 0.07], [0.015, 0.09], [0, 0.095]], 10));
    });
    T.done();
  }

  /** Twin water-cooled machine guns for the commander. */
  function ownTwin(k, N, len) {
    const T = bench(k, N), { gun, steel } = T.own;
    const a = len * 0.08, b = len * 0.75, R = 0.046, e = len * 1.01;
    const heat = (f) => Math.max(0, Math.min(0.9, (f - (b - 0.3)) / (e - b + 0.3)));
    for (const s of [-1, 1]) {
      T.in([s * 0.14, 0, 0], [0, 0, 0], () => {
        const P = [[R, a]];
        const ribs = Math.round((b - a) / 0.06), st = (b - a) / ribs;
        for (let i = 0; i < ribs; i++) {
          const f = a + i * st;
          P.push([R + 0.004, f + st * 0.25, 0.25, 0], [R + 0.004, f + st * 0.7, 0.25, 0], [R, f + st, 0.05, 0.4]);
        }
        T.fore(gun, P, 0, 0, 0, 16, { heat, even: true });
        for (const f of [a + 0.01, b - 0.005]) T.fore(steel, [[R - 0.004, f - 0.02], [R + 0.008, f - 0.02], [R + 0.012, f - 0.015], [R + 0.012, f + 0.015], [R + 0.008, f + 0.02], [0.02, f + 0.022]], 0, 0, 0, 18, { pol: 0.25, heat });
        T.fore(steel, [[0.02, b], [0.018, e - 0.09]], 0, 0, 0, 16, { heat, pol: 0.3 });
        T.fore(gun, [[0.018, e - 0.1], [0.03, e - 0.065], [0.03, e - 0.05], [0.027, e - 0.004], [0.024, e], [0.012, e]], 0, 0, 0, 16, { heat });
        T.fore(N.hole, [[0.012, e], [0.012, e - 0.04], [0, e - 0.04]], 0, 0, 0, 16);
        T.spun(N.brass, [[0.014, 0], [0.014, 0.012], [0.018, 0.014], [0.018, 0.026], [0, 0.028]], 0, R - 0.004, -(a + 0.1), 12);
        T.side(gun, [[-b + 0.03, R], [-b - 0.005, R], [-b, R + 0.04], [-b + 0.01, R + 0.04]], 0.008, 0, { b: 0.002, steps: 1 });
        // Receiver, feed cover and spade grip.
        T.box(gun, 0.12, 0.15, 0.48, 0, 0, 0.1, { b: 0.012 });
        T.box(steel, 0.1, 0.03, 0.3, 0, 0.082, 0.14, { b: 0.008, pol: 0.1 });
        T.disc(steel, [[0, -0.055], [0.014, -0.055], [0.014, 0.055], [0, 0.055]], 0, 0.08, -0.02, 1, 12);
        T.box(gun, 0.13, 0.05, 0.09, 0, 0.03, -0.06, { b: 0.006 });
        T.box(N.hole, 0.004, 0.025, 0.06, s * 0.065, 0.03, -0.06, { b: 0.001 });
        for (const z of [0.02, 0.12, 0.22, 0.3]) T.rivet(steel, 0.008, [s * 0.06, -0.03, z], [s, 0, 0]);
        T.tube(gun, 0.011, [[0, 0.05, 0.33], [0, 0.05, 0.42], [0, -0.06, 0.42], [0, -0.06, 0.33]], 0.02, 10);
        T.spun(N.wood2, [[0.012, -0.05], [0.019, -0.04], [0.02, 0.03], [0.012, 0.04]], 0, 0, 0.42, 12);
        T.box(steel, 0.03, 0.02, 0.04, 0, 0.105, 0.26, { b: 0.004, pol: 0.3 });
      });
    }
    T.box(steel, 0.3, 0.06, 0.1, 0, -0.03, 0.08, { b: 0.01 });
    T.disc(steel, [[0.04, -0.25], [0.04, 0.25]], 0, 0, 0, 1, 20, { pol: 0.4 });
    T.done();
  }

  /** Turntable and cradle (`side` 0) or one braced shield wing of the commander's roof gun. */
  function ownMount(k, N, c, side) {
    const T = bench(k, N), { gun, steel, trim } = T.own;
    if (side) return ownWing(T, c, side), T.done();
    // Turntable with a bolted flange and a toothed race.
    T.spun(trim, [[0.48, 0, 0.2], [0.48, 0.035, 0.9], [0.47, 0.045, 0.9], [0.44, 0.045, 0], [0.435, 0.1, 0.3], [0.425, 0.115, 0.9], [0.41, 0.12, 0.9], [0.3, 0.12, 0], [0, 0.12, 0]], 0, 0, 0, 32);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      T.bolt(steel, 0.011, [Math.cos(a) * 0.455, 0.045, Math.sin(a) * 0.455], [0, 1, 0]);
      if (i % 2) T.bolt(steel, 0.012, [Math.cos(a) * 0.37, 0.12, Math.sin(a) * 0.37], [0, 1, 0]);
    }
    T.spun(gun, [[0.23, 0.115, 0, 0.8], [0.23, 0.14], [0.22, 0.15], [0.19, 0.15, 0, 0.6], [0.14, 0.2, 0.1, 0.3], [0.13, 0.26], [0, 0.26]], 0, 0, -0.05, 24);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; T.bolt(steel, 0.01, [Math.cos(a) * 0.205, 0.15, -0.05 + Math.sin(a) * 0.205], [0, 1, 0]); }
    T.box(gun, c * 2 + 0.02, 0.07, 0.44, 0, 0.2, -0.13, { b: 0.012 });

    // Cheeks carrying the trunnions, each with a bolted bearing cap.
    for (const s of [-1, 1]) {
      T.side(gun, [[0.13, 0.165], [-0.395, 0.17], [-0.395, 0.475], [-0.27, 0.475], [0.13, 0.25]], 0.045, s * c, { b: 0.008, rc: 0.09, steps: 5 });
      const x = c + 0.02;
      T.disc(gun, [[0.082, x - 0.005, 0, 0.8], [0.082, x + 0.012], [0.076, x + 0.018], [0.05, x + 0.018, 0.1, 0.6]], 0, 0.38, -0.3, s, 20);
      T.disc(steel, [[0.052, x + 0.015, 0, 0.6], [0.05, x + 0.035], [0.042, x + 0.045], [0.025, x + 0.05], [0, x + 0.052]], 0, 0.38, -0.3, s, 20, { pol: 0.3 });
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; T.bolt(steel, 0.007, [s * (x + 0.018), 0.38 + Math.sin(a) * 0.065, -0.3 + Math.cos(a) * 0.065], [s, 0, 0]); }
      T.bolt(gun, 0.014, [s * (x + 0.048), 0.38, -0.3], [s, 0, 0]);
      // Stiffening web down the cheek.
      T.side(gun, [[0.04, 0.2], [-0.3, 0.21], [-0.3, 0.29]], 0.014, s * (x + 0.004), { b: 0.004, rc: 0.01 });
    }
    // Elevating handwheel on the left cheek.
    const hx = -(c + 0.075), hy = 0.22, hz = 0.07;
    T.disc(steel, [[0.012, c], [0.012, c + 0.08], [0.022, c + 0.08], [0.022, c + 0.095], [0, c + 0.1]], 0, hy, hz, -1, 16);
    const ring = [];
    for (let i = 0; i <= 6; i++) { const a = (i / 6) * TAU; ring.push([0.085 + Math.cos(a) * 0.01, Math.sin(a) * 0.01, 0.4, 0]); }
    T.disc(steel, ring, hx, hy, hz, -1, 24);
    for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU + 0.4; T.bar(steel, 0.007, [hx, hy, hz], [hx, hy + Math.sin(a) * 0.085, hz + Math.cos(a) * 0.085], 8); }
    T.disc(N.wood2, [[0.008, 0], [0.013, 0.01], [0.013, 0.05], [0, 0.058]], hx, hy + 0.085, hz, -1, 12);
    T.done();
  }
  function ownWing(T, c, s) {
    const { gun, steel, paint, trim, strap } = T.own;
    const at = [s * 0.38, 0.36, -0.35], rot = [-0.2, -s * 0.35, 0];
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], 0, 'YXZ')).setPosition(...at);
    const W = (x, y, z) => new THREE.Vector3(x * s, y, z).applyMatrix4(m).toArray();
    T.in(at, rot, () => {
      const out = [[-0.25, -0.21], [0.17, -0.21], [0.25, -0.13], [0.25, 0.09], [0.13, 0.21], [-0.2, 0.21], [-0.25, 0.16]].map(([x, y]) => [x * s, y]);
      const t = 0.03, zf = t / 2;
      T.slab(paint, out, t, { b: 0.007, rc: 0.035, steps: 4, wear: 1 });
      // Rivets following the edge, on both faces.
      const inset = (d) => out.map((p, i) => {
        const n = out.length, a = out[(i + n - 1) % n], b = out[(i + 1) % n];
        const u = new THREE.Vector2(a[0] - p[0], a[1] - p[1]).normalize(), v = new THREE.Vector2(b[0] - p[0], b[1] - p[1]).normalize();
        const bis = u.clone().add(v).normalize(), half = Math.acos(Math.min(1, u.dot(v))) / 2;
        return [p[0] + (bis.x * d) / Math.sin(half), p[1] + (bis.y * d) / Math.sin(half)];
      });
      const I = inset(0.032);
      I.forEach((p, i) => {
        const q = I[(i + 1) % I.length], n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.085));
        for (let j = 0; j < n; j++) {
          const x = p[0] + ((q[0] - p[0]) * j) / n, y = p[1] + ((q[1] - p[1]) * j) / n;
          T.rivet(trim, 0.011, [x, y, zf], [0, 0, 1]);
          if (j % 2 === 0) T.rivet(trim, 0.011, [x, y, -zf], [0, 0, -1]);
        }
      });
      const X = (x) => x * s;
      // Stiffening angle across the lower back, riveted through.
      T.box(strap, 0.36, 0.05, 0.014, X(-0.02), -0.1, zf + 0.007, { b: 0.004, hide: -1 });
      T.box(strap, 0.36, 0.012, 0.035, X(-0.02), -0.12, zf + 0.025, { b: 0.004 });
      for (let i = 0; i < 6; i++) T.rivet(trim, 0.009, [X(-0.17 + i * 0.06), -0.095, zf + 0.014], [0, 0, 1]);
      // Upright stiffener near the inner edge.
      T.box(strap, 0.04, 0.22, 0.014, X(-0.16), 0.035, zf + 0.007, { b: 0.004, hide: -1 });
      for (let i = 0; i < 4; i++) T.rivet(trim, 0.009, [X(-0.16), -0.045 + i * 0.055, zf + 0.014], [0, 0, 1]);
      // Vision port with a hinged flap.
      const vx = X(0.03), vy = 0.075;
      for (const f of [1, -1]) {
        T.box(trim, 0.2, 0.085, 0.014, vx, vy, f * (zf + 0.007), { b: 0.004, rc: 0.015, hide: -f });
        T.box(T.own.hole, 0.14, 0.018, 0.006, vx, vy, f * (zf + 0.0125), { b: 0.001, rc: 0.008, hide: -f });
      }
      T.disc(steel, [[0, -0.07], [0.009, -0.07], [0.009, 0.07], [0, 0.07]], vx, vy + 0.047, zf + 0.012, 1, 12);
      T.box(steel, 0.05, 0.03, 0.008, vx, vy + 0.032, zf + 0.018, { b: 0.003, hide: -1 });
      for (const dx of [-0.085, 0.085]) for (const dy of [-0.028, 0.028]) T.rivet(steel, 0.006, [vx + dx, vy + dy, zf + 0.014], [0, 0, 1]);
      // Grab handle.
      const gx = X(0.06), gy = -0.025;
      T.tube(steel, 0.009, [[gx - 0.07, gy, zf], [gx - 0.07, gy, zf + 0.045], [gx + 0.07, gy, zf + 0.045], [gx + 0.07, gy, zf]], 0.02, 10, { pol: 0.45 });
      for (const d of [-0.07, 0.07]) T.along([gx + d, gy, zf], [0, 0, 1], () => T.lathe(gun, [[0.02, -0.002, 0, 0.7], [0.02, 0.006], [0.016, 0.01], [0.008, 0.01]], 10));
      // Lugs where the braces land.
      for (const [x, y] of [[0.08, -0.1], [-0.12, -0.1]]) T.box(gun, 0.05, 0.06, 0.03, X(x), y, zf + 0.03, { b: 0.006, hide: -1 });
    });
    // Braces back to the cradle, with turnbuckles.
    const brace = (a, b) => {
      T.bar(gun, 0.016, a, b, 10);
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d);
      T.along(a, d, () => {
        T.lathe(steel, [[0.015, l * 0.35], [0.024, l * 0.38], [0.024, l * 0.62], [0.015, l * 0.65]], 6, { flat: true, turn: 0, pol: 0.3 });
        if (l > 0.15) T.lathe(gun, [[0.015, 0.01], [0.026, 0.015], [0.026, 0.04], [0.015, 0.05]], 14);
      });
    };
    brace([s * c, 0.21, -0.14], W(0.08, -0.1, 0.05));
    brace([s * (c - 0.03), 0.2, -0.33], W(-0.12, -0.1, 0.05));
  }

  const ownMade = {};
  /** Put one of these into kit `k`. Every nation's is the same shape; a lazy kit leaves the work for later. */
  function ownPart(k, N, key, make) {
    const get = () => {
      if (!ownMade[key]) {
        const s = D.FPArmor.kit(k.mat, 0, false);
        make(s);
        ownMade[key] = s.list;
      }
      const F = ownFinish(N);
      return ownMade[key].map((e) => Object.assign({}, e, { mat: F[e.finish] }));
    };
    if (k.lazy) k.list.push({ make: get });
    else k.list.push(...get());
  }

  // ---------- public ----------

  const LOD_DIST = 75;

  function assemble(id, type, low, piloted) {
    return D.FPArmor.finish(assembling(id, type, low, piloted, false));
  }
  function* assembling(id, type, low, piloted, lazy) {
    const N = livery(id);
    const V = new Vehicle(N, low, lazy);
    V.treads = [];
    V.piloted = !!piloted;
    V.owed = [];
    laying = V;
    const info = BUILD[id][type][1](V);
    laying = null;
    if (lazy) yield;
    if (V.k.later) for (const make of V.k.later) { make(); if (lazy) yield; }
    const root = V.root;
    if (piloted && info.roof) {
      // Hull guns only cover fixed arcs, so the commander's tank carries a shielded gun
      // that traverses freely on the roof.
      for (const m of V.mounts) {
        if (Math.hypot(m.position.x - info.roof[0], m.position.z - info.roof[2]) < 0.8 && m.position.y < info.roof[1]) root.remove(m);
        else {
          m.name = 'stowed';
          // Guns that cannot bear ahead rest facing out of their own wall.
          const [c, w] = m.userData.arc || [0, 0];
          if (Math.abs(c) > w + 1e-6) m.rotation.y = c;
        }
      }
      V.mounts = [];
      const heavy = D.config.units[type].weapon.kind === 'shell';
      const len = heavy ? (type === 'siegeTank' ? 2.6 : 2.3) : 1.5;
      V.mount(info.roof, (t) => {
        if (!t.low) return [0, -1, 1].forEach((side) => ownPart(t, N, 'mount' + heavy + side, (s) => ownMount(s, N, heavy ? 0.19 : 0.25, side)));
        t.cyl(N.trim, 0.42, 0.48, 0.12, 0, 0.06, 0, 0, 0, 0, 18);
        t.box(N.gun, 0.3, 0.25, 0.5, 0, 0.22, 0);
        both((s) => t.box(N.plain, 0.5, 0.42, 0.04, s * 0.38, 0.36, -0.35, -0.2, -s * 0.35, 0, 0.01));
      }, [0, 0.38, -0.3], (g) => {
        if (heavy) {
          if (g.low) cannon(g, N, len, 0.085), g.box(N.gun, 0.28, 0.28, 0.5, 0, 0, 0.2);
          else ownPart(g, N, 'gun' + len, (s) => ownCannon(s, N, len));
        } else if (g.low) {
          twinMg(g, N, len, true);
          g.box(N.gun, 0.44, 0.18, 0.35, 0, 0, 0.15);
        } else ownPart(g, N, 'twin' + len, (s) => ownTwin(s, N, len));
        return len;
      });
      info.eye = [0, info.roof[1] + 1.55, info.roof[2] + 0.6];
    }
    if (piloted && info.seat) info.eye = info.seat;
    for (const o of V.owed) {
      const mesh = yield* o.kit.building(o.name);
      o.host.children[o.host.children.indexOf(o.mesh)] = mesh;
      mesh.parent = o.host;
      o.mesh.parent = null;
    }
    const hull = yield* V.k.building('hull');
    root.add(hull);
    if (V.mounts[0]) V.mounts[0].name = 'turret';
    return { root, info, vents: V.vents, treads: V.treads, run: V.run, staff: V.staff || null, exhaust: V.exhaust || [0, info.height * 0.7, info.len / 2], pipes: V.k.pipes || null };
  }

  function contactShadow(w, l) {
    if (!D.FPWW1.blob) {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const img = g.createImageData(64, 64);
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        const d = Math.max(Math.abs(x - 31.5), Math.abs(y - 31.5)) / 32 * 0.6 + Math.hypot(x - 31.5, y - 31.5) / 32 * 0.4;
        img.data[(y * 64 + x) * 4 + 3] = 150 * Math.max(0, Math.min(1, (1 - d) * 2.2));
      }
      g.putImageData(img, 0, 0);
      D.FPWW1.blob = {
        mat: new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
        geo: new THREE.PlaneGeometry(1, 1).rotateX(-HALF),
      };
    }
    const m = new THREE.Mesh(D.FPWW1.blob.geo, D.FPWW1.blob.mat);
    m.name = 'contact';
    m.scale.set(w, 1, l);
    m.position.y = 0.12;
    m.renderOrder = 1;
    return m;
  }

  /** All pennants in view, as one instanced strip of cloth streaming along local -z. */
  function flags(scene) {
    const MAX = 80;
    const geo = new THREE.PlaneGeometry(1, 1, 8, 1);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getX(i) + 0.5;
      p.setXYZ(i, 0, p.getY(i) * 0.2 * (1 - t * 0.95), -t * 0.45);
      geo.attributes.normal.setXYZ(i, 1, 0, 0);
    }
    const phase = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('ph0', phase);
    const U = { uTime: { value: 0 }, uWind: { value: 0.3 } };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind; attribute float ph0;')
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          float ft = -position.z / 0.45;
          float ph = uTime - ft * 6.0 + ph0;
          objectNormal = normalize(vec3(1.0, 0.0, cos(ph) * 0.7));`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.x += sin(ph) * 0.07 * ft;
          // Hang limp when the air is still.
          float limp = 1.0 - uWind;
          transformed.y -= limp * ft * 0.28;
          transformed.z *= 1.0 - limp * 0.45;`);
    };
    mat.customProgramCacheKey = () => 'ww1-flag';
    const mesh = new THREE.InstancedMesh(geo, mat, MAX);
    mesh.name = 'pennants';
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.count = 0;
    const col = new THREE.Color(), m = new THREE.Matrix4(), at = new THREE.Vector3();
    mesh.setColorAt(0, col.set(1, 1, 1));
    scene.add(mesh);
    let n = 0;
    return {
      begin(dt, wind) {
        n = 0;
        U.uTime.value = (U.uTime.value + dt * (4 + wind * 10)) % 6283.1853;
        U.uWind.value = wind;
      },
      add(obj, facing, seed) {
        const s = obj.userData.staff;
        if (!s || n >= MAX) return;
        obj.updateMatrixWorld();
        at.set(s[0], s[1], s[2]).applyMatrix4(obj.matrixWorld);
        m.makeRotationY(D.FPFrame.yaw(facing)).setPosition(at);
        mesh.setMatrixAt(n, m);
        mesh.setColorAt(n, col.fromArray(obj.userData.flag));
        phase.array[n] = seed;
        n++;
      },
      end() {
        mesh.count = n;
        mesh.visible = n > 0;
        if (n) phase.needsUpdate = mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
      },
    };
  }

  // ---------- hit zones ----------
  let laying = null; // vehicle being assembled, to record its tracks
  const zones = new Map();
  /** Mirrored box: half width, bottom, top, front z, rear z, optional centre offset. */
  const Z3 = (hw, y0, y1, z0, z1, cx) => ({ min: [(cx || 0) - hw, y0, z0], max: [(cx || 0) + hw, y1, z1] });
  const pairOf = (cx, hw, y0, y1, z0, z1) => [Z3(hw, y0, y1, z0, z1, cx), Z3(hw, y0, y1, z0, z1, -cx)];
  /**
   * Where the crew sit in each tank and the plain armor around them. Crew
   * compartments are a part of the hull, so a critical hit takes some aim.
   */
  const ZONES = {
    uk: {
      combatTank: { crew: [Z3(0.6, 1.0, 2.7, -3.0, -1.6), ...pairOf(1.8, 0.45, 0.8, 1.9, -1.1, 0.5)], body: [Z3(0.82, 0.45, 2.05, -3.0, 3.1), Z3(0.5, 2.0, 2.9, 1.25, 2.15)] },
      siegeTank: { crew: [Z3(0.65, 1.1, 2.85, -3.1, -1.7), ...pairOf(1.9, 0.5, 0.8, 1.95, -1.3, 0.5)], body: [Z3(0.9, 0.45, 2.15, -3.1, 3.2)] },
      harvester: { crew: [Z3(0.65, 1.2, 2.9, -3.6, -2.2), ...pairOf(1.45, 0.25, 0.8, 2.0, -1.85, -0.55), ...pairOf(1.45, 0.25, 0.8, 2.0, 0.35, 1.65)], body: [Z3(0.94, 0.45, 3.0, -3.6, 3.7)] },
      mcv: { crew: [...pairOf(1.3, 0.45, 1.3, 2.8, -2.6, -1.4)], body: [Z3(0.95, 0.45, 1.6, -3.5, 1.2), Z3(1.5, 0.6, 2.7, 1.2, 3.8)] },
      quad: { crew: [Z3(0.8, 1.45, 2.7, 0.3, 2.5)], body: [Z3(0.75, 0.45, 1.6, -2.5, 2.6)] },
      trike: { crew: [Z3(0.68, 0.8, 2.1, -1.35, 0.1)], body: [Z3(0.65, 0.4, 1.4, -1.8, 1.9)] },
    },
    usa: {
      trike: { crew: [Z3(0.66, 1.0, 2.05, -1.3, 0.1)], body: [Z3(0.65, 0.4, 1.25, -1.9, 1.85)] },
      quad: { crew: [Z3(0.6, 1.35, 2.4, -1.0, 0.5)], body: [Z3(0.62, 0.45, 1.55, -1.9, 1.6)] },
      combatTank: { crew: [Z3(0.65, 1.2, 3.15, -3.3, -1.4), ...pairOf(1.8, 0.35, 0.85, 2.0, -0.6, 1.0)], body: [Z3(0.9, 0.5, 2.7, -3.2, 3.4)] },
      siegeTank: { crew: [Z3(0.95, 2.2, 3.2, -2.4, 0.5), ...pairOf(1.95, 0.45, 0.85, 2.0, -1.8, 0.0), Z3(0.6, 1.0, 2.3, -3.8, -2.5)], body: [Z3(0.92, 0.45, 2.3, -3.7, 3.8)] },
      harvester: { crew: [Z3(1.62, 1.3, 2.3, -1.0, 0.8), Z3(0.5, 1.3, 2.2, -2.9, -1.0), Z3(0.55, 2.4, 3.45, -2.25, -1.35)], body: [Z3(1.6, 0.95, 2.95, -2.9, 3.0), Z3(1.2, 2.95, 3.55, -0.6, 1.8)] },
      mcv: { crew: [Z3(0.85, 1.6, 3.0, -1.8, 0.0)], body: [Z3(1.07, 0.5, 1.8, -3.5, 3.5), Z3(1.5, 1.42, 1.82, -1.2, 3.0)] },
    },
    ger: {
      trike: { crew: [Z3(0.9, 1.15, 2.0, 0.2, 1.9), Z3(0.58, 1.95, 2.6, 0.5, 1.65)], body: [Z3(0.63, 0.4, 1.5, -1.95, 1.9)] },
      quad: { crew: [Z3(1.0, 1.2, 2.4, -0.3, 2.3)], body: [Z3(0.76, 0.4, 1.5, -2.35, 2.3)] },
      combatTank: { crew: [Z3(0.8, 2.5, 3.4, -0.75, 0.75), Z3(1.57, 1.15, 2.05, -1.3, 1.1), Z3(0.55, 1.2, 2.05, -3.5, -1.3)], body: [Z3(1.55, 0.75, 2.7, -3.5, 3.5)] },
      siegeTank: { crew: [Z3(0.7, 1.2, 3.0, -3.9, -2.6), Z3(0.68, 2.9, 3.7, -2.5, -1.1), ...pairOf(2.2, 0.5, 0.9, 2.2, -1.8, 0.6)], body: [Z3(1.02, 0.45, 3.0, -3.9, 4.0)] },
      harvester: { crew: [Z3(1.0, 1.4, 3.5, -1.1, 1.1)], body: [Z3(1.7, 0.5, 2.3, -3.9, 3.9)] },
      mcv: { crew: [Z3(0.65, 1.2, 3.3, -3.3, -0.9), ...pairOf(1.95, 0.45, 1.05, 2.2, -1.3, 1.3)], body: [Z3(0.98, 0.45, 2.7, -3.2, 3.4), Z3(0.95, 2.7, 3.0, 0, 2.2)] },
    },
  };

  /** Collision boxes for a tank in its own frame. */
  function hitZones(id, type, treads) {
    const out = [];
    const add = (part, b) => out.push({ part, min: b.min, max: b.max });
    const S = ZONES[id][type];
    for (const t of treads) {
      const zs = t.pts.map((q) => q[0]), ys = t.pts.map((q) => q[1]);
      const z0 = Math.min(...zs), z1 = Math.max(...zs), top = Math.max(...ys);
      // Plating skirts hide some tracks: count the strip of hull just over them.
      const skirt = Math.max(0, ...S.body.filter((b) => b.min[1] < top + 0.4).map((b) => b.max[0]));
      const x0 = t.x - t.w / 2 - 0.05, x1 = Math.max(t.x + t.w / 2 + 0.08, skirt + 0.05);
      const n = 10, seg = (z1 - z0) / n, cx = (x0 + x1) / 2, hw = (x1 - x0) / 2;
      for (let i = 0; i < n; i++) {
        // Height of the track's outline in this slice.
        const zc = z0 + seg * (i + 0.5);
        const cut = [];
        t.pts.forEach((q, j) => {
          const r = t.pts[(j + 1) % t.pts.length];
          if ((q[0] - zc) * (r[0] - zc) <= 0 && q[0] !== r[0]) cut.push(q[1] + ((r[1] - q[1]) * (zc - q[0])) / (r[0] - q[0]));
        });
        const y0 = Math.max(0, Math.min(...cut) - 0.15), y1 = Math.max(...cut) + (top > 2 ? 0.06 : 0.25);
        // The running gear counts as track; plating above it in mid-hull is armor.
        const end = i < 2 || i >= n - 2;
        const lim = end ? (top > 2 ? (i < 2 ? y1 : Math.min(y1, top * 0.7)) : y1) : Math.min(y1, top > 2 ? 0.8 : 1.0);
        if (lim > y0) for (const b of pairOf(cx, hw, y0, lim, zc - seg / 2, zc + seg / 2)) add('track', b);
        if (lim < y1) for (const b of pairOf(cx, hw, Math.max(y0, lim), y1, zc - seg / 2, zc + seg / 2)) add('hull', b);
      }
    }
    for (const b of S.body) add('hull', b);
    for (const b of S.crew) {
      // Keep to the heart of each compartment.
      const cut = (i, k) => (b.max[i] - b.min[i]) * k;
      const dx = cut(0, 0.12), dy = cut(1, 0.08);
      add('crew', { min: [b.min[0] + dx, b.min[1] + dy, b.min[2]], max: [b.max[0] - dx, b.max[1] - dy, b.max[2]] });
    }
    return out;
  }

  function rayBox(o, d, b) {
    let t0 = 0, t1 = Infinity;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-9) {
        if (o[i] < b.min[i] || o[i] > b.max[i]) return -1;
        continue;
      }
      let a = (b.min[i] - o[i]) / d[i], c = (b.max[i] - o[i]) / d[i];
      if (a > c) { const s = a; a = c; c = s; }
      if (a > t0) t0 = a;
      if (c < t1) t1 = c;
      if (t0 > t1) return -1;
    }
    return t0;
  }

  /**
   * What a ray (origin o, unit direction d, both [x, y, z] in the tank's frame)
   * strikes: { part: 'track' | 'crew' | 'hull', t } or null.
   */
  function pick(list, o, d) {
    const best = { track: Infinity, crew: Infinity, hull: Infinity };
    for (const b of list) {
      const t = rayBox(o, d, b);
      if (t >= 0 && t < best[b.part]) best[b.part] = t;
    }
    const t = Math.min(best.track, best.crew, best.hull);
    if (t === Infinity) return null;
    // A shell goes some way into the plate it strikes.
    let part = 'hull';
    if (best.track <= t + 0.6 && best.track <= best.crew) part = 'track';
    else if (best.crew <= t + 1.6 && best.crew < best.track) part = 'crew';
    return { part, t };
  }

  let charred = null;
  const hulks = [];
  /** Turn a model into a burnt-out hulk. */
  function wreck(obj) {
    if (obj.wounds && D.FPWounds) D.FPWounds.strip(obj);
    release(obj);
    let mat;
    if (D.FPWreckFire) {
      // Each hulk has its own material; those of hulks gone from the scene are reused.
      let h = hulks.find((q) => !q.obj.parent);
      if (h) h.obj.charred = null;
      else hulks.push((h = { mat: D.FPArmor.material({ char: true }) }));
      h.obj = obj;
      mat = obj.charred = h.mat;
      mat.userData.char.vents.forEach((u) => u.set(0, -1e4, 0, 0));
      mat.userData.char.seed.set(Math.random(), Math.random(), Math.random(), 0);
    } else mat = charred = charred || D.FPArmor.material({ burnt: true });
    obj.traverse((o) => {
      if (o.isMesh && o.name !== 'contact') o.material = mat;
    });
    for (const m of D.FPWW1.mounts(obj)) {
      m.gun.rotation.x = -0.12 - Math.random() * 0.1;
      if (!m.arc) {
        // Turret knocked askew.
        m.t.rotation.z = (Math.random() - 0.5) * 0.4;
        m.t.rotation.x = (Math.random() - 0.5) * 0.3;
        m.t.position.x += (Math.random() - 0.5) * 0.4;
      }
    }
  }

  const built = new Map(); // per model: track loop and the geometry kept for finding number spots

  /** How fast the links are shown running. At full speed true motion would strobe. */
  const shown = (v) => v / Math.sqrt(1 + (v / 4.5) * (v / 4.5));

  /** Run both tracks of a model on by the travel (meters) and turn (radians, right positive) of its hull. */
  function run(obj, travel, turn, dt) {
    const B = built.get(obj.userData.key);
    if (!B || dt <= 0) return;
    const swing = turn * obj.userData.tread;
    if (!obj.running) {
      if (Math.abs(travel) + Math.abs(swing) < 1e-4) return;
      const hull = obj.children[0].levels[0].object;
      // One material per tank: each pair of tracks has run its own way.
      hull.material = D.FPArmor.material(Object.assign({}, LIVERY[obj.userData.nation].scheme, { run: B.run, ground: true }));
      obj.running = hull.material.userData.runBy.value;
    }
    obj.running.x += shown((travel + swing) / dt) * dt;
    obj.running.y += shown((travel - swing) / dt) * dt;
  }

  /** Give back the material a model's running tracks used. */
  function release(obj) {
    if (!obj.running) return;
    const hull = obj.children[0].levels[0].object;
    hull.material.dispose();
    hull.material = livery(obj.userData.nation).ground;
    obj.running = null;
  }

  /** Where a model's number goes. */
  function numberSpots(obj, shed) {
    const s = D.FPNumbers.tank(obj.userData.key, obj.userData, spotSource(obj));
    // Spots are kept for good once found, so the surfaces they were sought on can go.
    if (shed) built.get(obj.userData.key).parts = null;
    return s;
  }
  function spotSource(obj) {
    const B = built.get(obj.userData.key);
    return () => {
      const t = obj.getObjectByName('turret');
      return { parts: B.parts, at: t && t.position.toArray() };
    };
  }
  function surfaces(root) {
    root.updateMatrixWorld(true);
    const parts = [];
    const free = D.FPWW1.mounts(root).find((m) => !m.arc && m.t.name === 'turret');
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry.attributes.surf) return;
      const gun = o.name === 'barrel', mine = free && o.parent === free.t;
      parts.push({ geo: o.geometry, m: o.matrixWorld.clone(), host: mine ? 1 : 0, grade: gun || (!mine && o.name !== 'hull') ? () => 0 : D.FPNumbers.armorGrade });
    });
    return parts;
  }

  /** Tanks whose hulls hide their tracks from the driver's seat. */
  const HIDDEN = { usa: ['trike', 'harvester', 'mcv'], ger: ['trike', 'quad', 'combatTank', 'harvester'], uk: [] };

  /** Where to look at the right-hand track from, for a tank with hidden tracks. */
  function peekSpot(id, type, t) {
    if (!HIDDEN[id].includes(type)) return null;
    const zs = t.pts.map((q) => q[0]), z0 = Math.min(...zs), z1 = Math.max(...zs), top = Math.max(...t.pts.map((q) => q[1]));
    return { at: [t.x + t.w / 2 + 0.3, top * 0.6, z0 + (z1 - z0) * 0.45], dist: 2.8 + (z1 - z0) * 0.4 };
  }

  function nationOf(owner) {
    const house = D.Seats && D.Seats.houseId ? D.Seats.houseId(owner) : owner === 'enemy' ? 'harkonnen' : 'atreides';
    return NATION_OF[house] || 'usa';
  }

  const ahead = new Map(); // models being built a little at a time
  const apart = new Map(); // the same, for js/fp/newmodels.js
  const aheadKey = (type, owner, piloted) => nationOf(owner) + ':' + type + ':' + owner + (piloted ? ':p' : '');

  function* building(type, owner, piloted, lazy) {
    const id = nationOf(owner);
    const hex = D.Seats && D.Seats.color ? D.Seats.color(owner) : '#4a90d9';
    const flag = new THREE.Color(hex).lerp(new THREE.Color('#6a5e4c'), 0.35).multiplyScalar(0.8);
    const hi = yield* assembling(id, type, false, piloted, lazy);
    yield* D.FPArmor.baking(hi.root);
    yield;
    const key = id + ':' + type + (piloted ? ':p' : '');
    if (!built.has(key)) built.set(key, { run: hi.run, parts: surfaces(hi.root) });
    const root = new THREE.Group();
    const box = new THREE.Box3().setFromObject(hi.root.getObjectByName('hull'));
    const lods = [];
    // Re-parent so each moving mount holds its own near and far versions.
    const pair = (a, b) => {
      const lod = new THREE.LOD();
      lod.name = 'lod';
      lod.addLevel(a, 0);
      lod.addLevel(b, LOD_DIST, 0.1);
      lods.push(lod);
      return lod;
    };
    const hullHi = hi.root.getObjectByName('hull');
    const lo = yield* assembling(id, type, true, piloted, false);
    yield;
    if (piloted) built.get(key).peek = peekSpot(id, type, hi.treads[0]);
    const hullLo = lo.root.getObjectByName('hull');
    root.add(pair(hullHi, hullLo));
    hi.root.children.slice().forEach((m, i) => {
      const m2 = lo.root.children[i];
      for (const host of [[m, m2], [m.getObjectByName('gun'), m2.getObjectByName('gun')]]) {
        const [a, b] = host;
        const ma = a.children.find((c) => c.isMesh);
        const mb = b.children.find((c) => c.isMesh);
        if (ma && mb) a.add(pair(ma, mb));
      }
      root.add(m);
    });
    root.add(contactShadow(box.max.x - box.min.x + 1.6, box.max.z - box.min.z + 1.6));
    zones.set(id + type, hitZones(id, type, hi.treads));
    const low = Math.min(...hi.treads[0].pts.map((q) => q[1]));
    const grip = hi.treads[0].pts.filter((q) => q[1] < low + 0.2).map((q) => q[0]);
    root.userData = Object.assign({ key, peek: built.get(key).peek || null, grip: [Math.min(...grip), Math.max(...grip)], tread: hi.treads[0].x, treadW: hi.treads[0].w, model: BUILD[id][type][0], nation: id, vents: hi.vents, exhaust: hi.exhaust, pipes: hi.pipes, staff: hi.staff, flag: flag.toArray(), half: (box.max.x - box.min.x) / 2 }, hi.info);
    if (piloted && D.FPOwnHull) {
      // The tank being driven gets richer tracks and fittings, laid around its numbers.
      if (lazy && D.FPOwnHull.fits(id, type)) while (!D.FPNumbers.prepare(key, root.userData, spotSource(root), 3)) yield;
      yield* D.FPOwnHull.dressing(THREE, root, { id, type, N: livery(id), treads: hi.treads, spots: () => numberSpots(root) });
    }
    return root;
  }

  D.FPWW1 = {
    nationOf,
    flags,
    pick,
    hitZones,
    /** The part of a built model struck by a ray given in that model's own frame. */
    partAt(obj, type, o, d) {
      const list = zones.get(obj.userData.nation + type);
      return list ? pick(list, o, d) : null;
    },
    wreck,
    vary: (obj, id) => D.FPArmor.vary(obj, id),
    run,
    release,
    numberSpots,
    prepareNumbers: (obj, ms) => D.FPNumbers.prepare(obj.userData.key, obj.userData, spotSource(obj), ms),
    livery,
    init(three) {
      THREE = three;
      D.FPArmor.init(three);
    },
    has(type) {
      return !!BUILD.uk[type];
    },
    name(type, owner) {
      const e = BUILD[nationOf(owner)][type];
      return e ? e[0] : null;
    },

    build(type, owner, piloted) {
      const k = aheadKey(type, owner, piloted), A = ahead.get(k);
      if (!A) return D.FPArmor.finish(building(type, owner, piloted, false));
      ahead.delete(k);
      return A.model || D.FPArmor.finish(A.job);
    },
    /** Work on a model and its number spots for about `ms` milliseconds. True once build() has it ready. */
    prepare(type, owner, piloted, ms) {
      const k = aheadKey(type, owner, piloted);
      let A = ahead.get(k);
      if (!A) ahead.set(k, (A = { job: building(type, owner, piloted, true), model: null }));
      const end = performance.now() + ms;
      while (!A.model) {
        const s = A.job.next();
        if (s.done) A.model = s.value;
        if (performance.now() > end) return false;
      }
      return D.FPNumbers.prepare(A.model.userData.key, A.model.userData, spotSource(A.model), end - performance.now());
    },
    /** Stand-ins made so far by prepare(), and whether one is under way (js/fp/newmodels.js). */
    standIns: () => standIns,
    preparing: (type, owner, piloted) => ahead.has(aheadKey(type, owner, piloted)),
    /** prepare() in a slot of its own, which only js/fp/models.js takes from. */
    prepareOwn(type, owner, ms) {
      const k = aheadKey(type, owner, false);
      let A = apart.get(k);
      if (!A) apart.set(k, (A = { job: building(type, owner, false, true), model: null }));
      const end = performance.now() + ms;
      while (!A.model) {
        const s = A.job.next();
        if (s.done) A.model = s.value;
        if (performance.now() > end) return false;
      }
      return D.FPNumbers.prepare(A.model.userData.key, A.model.userData, spotSource(A.model), end - performance.now());
    },
    takeOwn(type, owner) {
      const k = aheadKey(type, owner, false), A = apart.get(k);
      if (!A) return null;
      apart.delete(k);
      try { return A.model || D.FPArmor.finish(A.job); } catch (e) { laying = null; if (D.FPNewModels) D.FPNewModels.waive(type, owner); return null; }
    },
    dropOwn(type, owner) { apart.delete(aheadKey(type, owner, false)); laying = null; },
    /** Distant version of a vehicle for the command view. */
    buildFar(type, owner) {
      const id = nationOf(owner);
      const lo = assemble(id, type, true, false);
      const box = new THREE.Box3().setFromObject(lo.root);
      lo.root.userData = Object.assign({ tread: lo.treads[0].x, treadW: lo.treads[0].w, model: BUILD[id][type][0], nation: id, vents: lo.vents, exhaust: lo.exhaust, staff: lo.staff, half: (box.max.x - box.min.x) / 2, scheme: LIVERY[id].scheme }, lo.info);
      return lo.root;
    },

    /** Weapon mounts of a built model. */
    mounts(obj) {
      return obj.children.filter((c) => c.name === 'turret' || c.name === 'mount').map((t) => {
        const gun = t.getObjectByName('gun');
        return { t, gun, muzzle: gun.getObjectByName('muzzle'), arc: t.userData.arc || null, z: gun.position.z, reach: Math.abs(gun.children[1].position.z) };
      });
    },

    /**
     * Point a vehicle's mounts at `yaw` relative to its hull. Returns the mount
     * best placed to fire, or null when none can bear.
     */
    aim(mounts, yaw, recoil, pitch) {
      let best = null;
      let bestOff = Infinity;
      for (const m of mounts) {
        let rel = yaw;
        let off = 0;
        if (m.arc) {
          const d = Math.atan2(Math.sin(yaw - m.arc[0]), Math.cos(yaw - m.arc[0]));
          const c = Math.max(-m.arc[1], Math.min(m.arc[1], d));
          off = Math.abs(d - c);
          rel = m.arc[0] + (off > 1.2 ? 0 : c);
        }
        m.t.rotation.y = rel;
        m.gun.position.z = m.z;
        m.gun.rotation.set(pitch != null ? pitch : 0.02, 0, 0, 'YXZ');
        if (off < bestOff) (best = m), (bestOff = off);
      }
      if (best) best.gun.position.z = best.z + recoil * Math.min(0.4, best.reach * 0.18);
      return bestOff < 0.15 ? best : null;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
