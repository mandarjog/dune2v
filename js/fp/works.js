/* global Dune2 */
/**
 * Ground-view dress for the structures js/fp/dress.js left bare: gun turrets,
 * long range towers, walls and repair yards. Built with the same kit and merged
 * the same way. Turret heads, cradles and barrels are rebuilt in place on the
 * meshes that already move, so traverse, elevation, recoil and muzzles stay as
 * they were. Concrete that carries a number keeps its original plane.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  let H, THREE, sub, add, cross, dot, unit;
  let coarse = false; // building the lighter copy drawn from afar
  const UP = [0, 1, 0], BASE = 0.8, TAU = Math.PI * 2;
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const mid = (pts) => pts.reduce((m, p) => add(m, p, 1 / pts.length), [0, 0, 0]);
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  // ---------- shapes ----------

  /** Run `fn` with extra traits on every part it begins. */
  function with_(K, traits, fn) {
    const was = K.traits;
    K.traits = Object.assign({}, was, traits);
    fn();
    K.traits = was;
  }
  function begin(K, mat, kind) {
    return K.begin(mat, kind || 'plain').cur;
  }
  /** A flat face turned away from `c`. */
  function flat(K, a, b, c2, d, c) {
    let n = cross(sub(b, a), sub(c2, a));
    if (dot(n, n) < 1e-12 && d) n = cross(sub(c2, a), sub(d, a));
    if (dot(n, n) < 1e-12) return;
    n = unit(n);
    if (dot(n, sub(mix(a, c2, 0.5), c)) < 0) n = mul(n, -1);
    if (d) K.quad(a, b, c2, d, n); else K.tri(a, b, c2, n, n, n);
  }
  /** Skin convex rings of equal length. caps: 1 first, 2 last. */
  function loft(K, mat, rings, caps = 3, kind, skip = -1) {
    begin(K, mat, kind);
    const N = rings[0].length, cs = rings.map(mid);
    for (let j = 0; j < rings.length - 1; j++) {
      const A = rings[j], B = rings[j + 1], c = mix(cs[j], cs[j + 1], 0.5);
      for (let i = 0; i < N; i++) { if (i === skip) continue; const k = (i + 1) % N; flat(K, A[i], A[k], B[k], B[i], c); }
    }
    const cap = (R, c, o) => {
      const n = unit(sub(c, o));
      for (let i = 1; i < N - 1; i++) K.tri(R[0], R[i], R[i + 1], n, n, n);
    };
    if (caps & 1) cap(rings[0], cs[0], cs[1]);
    if (caps & 2) cap(rings[rings.length - 1], cs[cs.length - 1], cs[cs.length - 2]);
    K.end();
  }
  /** A solid between two four-point faces. */
  const slab = (K, mat, A, B, kind, caps, skip) => loft(K, mat, [A, B], caps == null ? 3 : caps, kind, skip);

  /** Shrink a convex ring of points toward its middle by `d` metres. */
  function inset(R, d) {
    const N = R.length, c = mid(R);
    const nrm = unit(cross(sub(R[1], R[0]), sub(R[2], R[0])));
    return R.map((p, i) => {
      const a = unit(sub(p, R[(i + N - 1) % N])), b = unit(sub(R[(i + 1) % N], p));
      let m = unit(add(cross(nrm, a), cross(nrm, b)));
      if (dot(m, sub(c, p)) < 0) m = mul(m, -1);
      return add(p, m, d / Math.max(0.5, Math.abs(dot(m, cross(nrm, a)))));
    });
  }
  /** A plate of thickness `th` standing on the convex outline R, its rim chamfered. */
  function plate(K, mat, R, n, th, bev = 0.03) {
    bev = Math.min(bev, th * 0.8);
    if (th < 0.02 || (coarse && th < 0.1)) { begin(K, mat); K.quad(...R.map((p) => add(p, n, th)), n); K.end(); return; }
    if (th < 0.045 || coarse) { with_(K, { wear: (q, m) => (Math.abs(dot(m, n)) > 0.97 ? mat.wear || 0.05 : 0.6) }, () => loft(K, mat, [R, R.map((p) => add(p, n, th))], 2)); return; }
    const top = R.map((p) => add(p, n, th - bev)), cap = inset(R, bev).map((p) => add(p, n, th));
    with_(K, { wear: (q, m) => (Math.abs(dot(m, n)) > 0.97 ? mat.wear || 0.05 : Math.abs(dot(m, n)) < 0.2 ? 0.3 : 0.8) }, () => loft(K, mat, [R, top, cap], 2));
  }
  /** A box with chamfered upright edges and top, about centre c with half axes. */
  function cbox(K, mat, c, X, Y, Z, bev = 0.04, caps = 3) {
    const at = (sx, sy, sz) => add(add(add(c, X, sx), Y, sy), Z, sz);
    const R = [at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1)];
    const lx = Math.hypot(...X), ly = Math.hypot(...Y), lz = Math.hypot(...Z);
    bev = Math.min(bev, lx * 0.4, ly * 0.8, lz * 0.4);
    if (coarse && Math.max(lx, ly, lz) < 0.16) return;
    if (coarse || Math.min(lx, ly, lz) < 0.1) { K.hexa(mat, c, X, Y, Z, 'plain', caps & 1 ? 0 : 8); return; }
    const O = [];
    for (let i = 0; i < 4; i++) {
      const p = R[i], a = R[(i + 3) % 4], b = R[(i + 1) % 4];
      O.push(add(p, unit(sub(a, p)), bev), add(p, unit(sub(b, p)), bev));
    }
    const y = unit(Y), x = unit(X), z = unit(Z);
    const up = (Q, h) => Q.map((p) => add(p, y, h));
    const wear = (q, m) => (Math.max(Math.abs(dot(m, x)), Math.abs(dot(m, y)), Math.abs(dot(m, z))) > 0.97 ? 0.08 : 0.8);
    with_(K, { wear }, () => loft(K, mat, [O, up(O, 2 * ly - bev), up(inset(O, bev), 2 * ly)], caps));
  }
  const abox = (K, mat, w, h, d, x, y, z, bev, caps) => cbox(K, mat, [x, y, z], [w / 2, 0, 0], [0, h / 2, 0], [0, 0, d / 2], bev, caps);

  /** Turned about any axis. pts [r, d] run along `dir` on the outside. */
  function turn(K, mat, o, dir, pts, seg = 16, a0 = 0, a1 = TAU) {
    seg = Math.max(6, Math.round(seg * (coarse ? 0.45 : 0.7)));
    if (coarse) {
      let rmax = 0; for (const p of pts) rmax = Math.max(rmax, p[0]);
      if (rmax < 0.1) return;
      // Drop the small steps of a profile.
      const keep = [pts[0]];
      for (let i = 1; i < pts.length - 1; i++) { const q = keep[keep.length - 1]; if (Math.hypot(pts[i][0] - q[0], pts[i][1] - q[1]) > Math.max(0.06, rmax * 0.25)) keep.push(pts[i]); }
      keep.push(pts[pts.length - 1]);
      if (keep.length === 2 && pts.length > 3) keep.splice(1, 0, [rmax, (pts[0][1] + pts[pts.length - 1][1]) / 2]);
      pts = keep;
    }
    const ax = unit(dir);
    const s = unit(cross(ax, Math.abs(ax[1]) > 0.9 ? [1, 0, 0] : UP)), q = cross(ax, s);
    begin(K, mat, Math.abs(ax[1]) > 0.999 && a1 - a0 > 6 ? 'drum' : 'plain');
    const rad = (i) => { const t = a0 + ((a1 - a0) * i) / seg; return add(mul(s, Math.cos(t)), q, Math.sin(t)); };
    for (let j = 0; j < pts.length - 1; j++) {
      const [r0, d0] = pts[j], [r1, d1] = pts[j + 1], l = Math.hypot(r1 - r0, d1 - d0);
      if (l < 1e-6) continue;
      const nr = (d1 - d0) / l, nd = -(r1 - r0) / l;
      for (let i = 0; i < seg; i++) {
        const u = rad(i), v = rad(i + 1), nu = add(mul(u, nr), ax, nd), nv = add(mul(v, nr), ax, nd);
        const A = add(add(o, ax, d0), u, r0), B = add(add(o, ax, d0), v, r0), C = add(add(o, ax, d1), v, r1), E = add(add(o, ax, d1), u, r1);
        if (r1 === 0) K.tri(A, B, C, nu, nv, nv); else if (r0 === 0) K.tri(A, C, E, nu, nv, nu); else K.quad(A, B, C, E, nu, nv, nv, nu);
      }
    }
    K.end();
  }
  /** A rivet or bolt head. */
  function stud(K, mat, p, n, r = 0.035) {
    const s = unit(cross(n, Math.abs(n[1]) > 0.9 ? [1, 0, 0] : UP)), q = cross(n, s);
    const tip = add(p, n, r * 0.7), ring = [add(p, q, r * 1.2), add(add(p, s, r), q, -r * 0.6), add(add(p, s, -r), q, -r * 0.6)];
    for (let i = 0; i < 3; i++) {
      const a = ring[i], b = ring[(i + 1) % 3];
      K.tri(a, b, tip, unit(add(sub(a, p), n, r)), unit(add(sub(b, p), n, r)), n);
    }
  }
  function studs(K, mat, pts, n, r) {
    if (coarse) return;
    K.thin(true, () => { begin(K, mat); for (const p of pts) stud(K, mat, p, n, r); K.end(); });
  }
  function row(a, b, gap) {
    const n = Math.max(1, Math.round(Math.hypot(...sub(b, a)) / gap)), out = [];
    for (let i = 0; i <= n; i++) out.push(mix(a, b, i / n));
    return out;
  }
  /** A filled sack lying along `t`. */
  function sack(K, mat, c, t, len, h, dep, R) {
    const o = [-t[2], 0, t[0]], sag = (R() - 0.5) * 0.04;
    begin(K, mat);
    const N = 4, M = 6;
    const P = (i, j) => {
      const u = [-1, -0.82, 0, 0.82, 1][i], a = ((j + 0.5) / M) * TAU, k = [0.45, 0.9, 1, 0.9, 0.45][i];
      const cy = Math.sin(a), co = Math.cos(a);
      const yy = Math.sign(cy) * Math.pow(Math.abs(cy), 0.6) * h / 2 * k, oo = Math.sign(co) * Math.pow(Math.abs(co), 0.7) * dep / 2 * (0.6 + 0.4 * k);
      const p = add(add(add(c, t, u * len / 2), o, oo), UP, yy + sag * u);
      return [p, unit(add(add(mul(t, u * u * u * 0.9), o, co), UP, cy * 1.2))];
    };
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const A = P(i, j), B = P(i + 1, j), C = P(i + 1, j + 1), E = P(i, j + 1);
      K.quad(A[0], B[0], C[0], E[0], A[1], B[1], C[1], E[1]);
    }
    for (const i of [0, N]) {
      const c0 = add(c, t, (i / N * 2 - 1) * len / 2), n = mul(t, i ? 1 : -1);
      for (let j = 0; j < M; j++) K.tri(c0, P(i, j)[0], P(i, j + 1)[0], n, n, n);
    }
    K.end();
  }

  // ---------- paints ----------

  function paints(L, C) {
    const P = L.P, M = L.mats, arm = M.barmor || M.armor;
    const col = (c) => new THREE.Color(c);
    const of = (m, c, k = 1, camo = 0, wear) => ({ m, c: col(c).multiplyScalar(k), camo, wear });
    // The house colour, taken back out of the stripe paint.
    const house = P.stripe.c.clone().multiplyScalar(1 / 0.8);
    const sand = col('#8a7a5e');
    const hull = house.clone().lerp(sand, 0.18);
    return Object.assign({}, C, {
      arm,
      hull: of(arm, hull, 0.62, 0.5, 0.05), hull2: of(arm, hull.clone().lerp(col('#3e3a32'), 0.35), 0.55, 0.3, 0.05),
      hull3: of(arm, hull.clone().lerp(col('#a89878'), 0.2), 0.68, 0.3, 0.05),
      band: of(arm, house.clone().lerp(col('#d8ccb0'), 0.1), 0.8, 0, 0),
      olive2: of(arm, '#5e6044', 0.8, 0, 0.15), olive3: of(arm, '#6a6448', 0.8, 0, 0.15),
      trim: { m: arm, c: P.trim.c.clone().multiplyScalar(0.85), camo: 0, wear: 0 },
      chalk: of(arm, '#b8ae96', 0.8),
      gunm: of(arm, '#3a3834', 1, 0, 0.3), black: of(arm, '#0d0c0b', 1, 0, 0), rivet: of(arm, hull, 0.68, 0.4, 0.5),
      canvas: of(arm, '#6e6248', 0.75, 0, 0), lens: of(arm, '#10161a', 1, 0, 0),
      gun: of(M.bsteel, '#3f3d39'), gun2: of(M.bsteel, '#2e2c29'), bore: of(M.bsteel, '#050505'),
      leaf: of(M.bsteel, '#4e4c45'),
      sack: of(M.wall, '#7d6c50'), sack2: of(M.wall, '#71624a'), sack3: of(M.wall, '#86755a'),
      cap: of(M.wall, '#a08e74'),
      yellow: of(M.clad, '#b08a3c', 0.85), red: of(M.clad, '#8a3a2c', 0.85),
      tyre: of(M.bsteel, '#1c1b1a'),
    });
  }

  // ---------- faces ----------

  /**
   * The frame of an upright or leaning face. `o` is a point on the ground plan,
   * `n` looks out, `surf(y)` is how far out of `o` the surface lies at height y.
   */
  function face(K, o, n, surf) {
    surf = surf || (() => 0);
    const t = [n[2], 0, -n[0]];
    const at = (u, y, off = 0) => { const d = surf(y) + off; return [o[0] + t[0] * u + n[0] * d, y, o[2] + t[2] * u + n[2] * d]; };
    const F = {
      o, n, t, at, surf,
      /** Follows the lean of the face. */
      lean(mat, u0, u1, y0, y1, a, b, kind) {
        slab(K, mat, [at(u0, y0, a), at(u1, y0, a), at(u1, y0, b), at(u0, y0, b)], [at(u0, y1, a), at(u1, y1, a), at(u1, y1, b), at(u0, y1, b)], kind, 3, 0);
      },
      /** Upright, measured from `o`. */
      pt: (u, y, d) => [o[0] + t[0] * u + n[0] * d, y, o[2] + t[2] * u + n[2] * d],
      box(mat, u0, u1, y0, y1, a, b, kind) {
        const p = F.pt;
        slab(K, mat, [p(u0, y0, a), p(u1, y0, a), p(u1, y0, b), p(u0, y0, b)], [p(u0, y1, a), p(u1, y1, a), p(u1, y1, b), p(u0, y1, b)], kind, y0 <= BASE + 0.01 ? 2 : 3, 0);
      },
      /** A section in [d, y] run along the face. */
      run(mat, u0, u1, sec) { K.prism(mat, sec.map(([d, y]) => F.pt(u0, y, d)), mul(t, u1 - u0)); },
      /** Outward normal of the leaning surface. */
      sn(y) { const k = (surf(y - 0.1) - surf(y + 0.1)) / 0.2; return unit([n[0], k, n[2]]); },
    };
    return F;
  }

  /** Ring of an octagon with faces square to the axes; `a` is the distance to a face. */
  const oct = (a, y) => {
    const r = a / Math.cos(Math.PI / 8), out = [];
    for (let i = 0; i < 8; i++) { const t = Math.PI / 8 + (i * Math.PI) / 4; out.push([Math.cos(t) * r, y, Math.sin(t) * r]); }
    return out;
  };
  /** An octagonal moulding. sec [a, y] runs up the outside. */
  function moulding(K, mat, sec) {
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4, n = [Math.cos(ang), 0, Math.sin(ang)], t = [n[2], 0, -n[0]], k = Math.tan(Math.PI / 8);
      const cur = begin(K, mat);
      cur.frame = { o: [0, 0, 0], t, n, off: i * 2.7 };
      const p = ([a, y], s) => [n[0] * a + t[0] * a * k * s, y, n[2] * a + t[2] * a * k * s];
      for (let j = 0; j < sec.length - 1; j++) {
        const [a0, y0] = sec[j], [a1, y1] = sec[j + 1], l = Math.hypot(a1 - a0, y1 - y0);
        const nn = add(mul(n, (y1 - y0) / l), UP, -(a1 - a0) / l);
        K.quad(p(sec[j], -1), p(sec[j], 1), p(sec[j + 1], 1), p(sec[j + 1], -1), nn);
      }
      K.end();
    }
  }

  // ---------- turret bases ----------

  const TAN8 = Math.tan(Math.PI / 8), COS8 = Math.cos(Math.PI / 8);

  /** Whether a number lies on this face. */
  const marked = (marks, F) => marks.find((m) => dot(unit(m.n), F.n) > 0.9);

  function emplacementBase(K, L, C, R, variant, marks, lrt) {
    const th = lrt ? 7 : 2.5, top = BASE + th;
    K.noPlan = true; // the plan was baked for a square, and would blacken whatever stands in its corners
    const A = (y) => (4 - (y - BASE) / th) * COS8;
    const num = marks[0], numLo = num ? num.p[1] - 0.5 : 99, numHi = num ? num.p[1] + 0.5 : -99;

    // The eight cast faces, each flat and laid out along its own run.
    const faces = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4, n = [Math.cos(ang), 0, Math.sin(ang)];
      const F = face(K, [0, 0, 0], n, A);
      F.i = i; F.ang = ang; F.num = marked(marks, F);
      faces.push(F);
      const sn = F.sn(BASE + th / 2), up = unit(cross(sn, F.t));
      const cur = begin(K, C.wall);
      cur.frame = { o: [0, 0, 0], t: F.t, n, up: up[1] < 0 ? mul(up, -1) : up, hw: 1.5, hd: 3.5, off: 1.2 };
      cur.shade = (q) => 0.82 + 0.18 * clamp01((q[1] - BASE) / 1.2) - 0.12 * clamp01((q[1] - (top - 0.9)) / 0.6);
      const rows = lrt ? 4 : 3;
      for (let j = 0; j < rows; j++) {
        const y0 = BASE + (th * j) / rows, y1 = BASE + (th * (j + 1)) / rows, w0 = A(y0) * TAN8, w1 = A(y1) * TAN8;
        K.quad(F.at(-w0, y0), F.at(w0, y0), F.at(w1, y1), F.at(-w1, y1), sn);
      }
      K.end();
    }
    // Deck.
    {
      const ring = oct(A(top), top);
      begin(K, C.wall2);
      for (let i = 1; i < 7; i++) K.tri(ring[0], ring[i], ring[i + 1], UP, UP, UP);
      K.end();
    }
    // Steel bed plate the head turns on.
    turn(K, C.iron, [0, top, 0], UP, [[2.2, 0], [2.2, 0.04], [2.16, 0.06], [1.6, 0.06]], 32);
    {
      const pts = [];
      for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; pts.push([Math.cos(a) * 2.08, top + 0.06, Math.sin(a) * 2.08]); }
      studs(K, C.galv, pts, UP, 0.045);
    }

    // Plinth.
    const ph = lrt ? 1.0 : 0.5, pa = A(BASE) + 0.3;
    moulding(K, C.stone, [[pa, BASE], [pa, BASE + ph - 0.25], [pa - 0.05, BASE + ph - 0.18], [A(BASE + ph) - 0.02, BASE + ph]]);

    // Cornice: a coping thrown out over the faces.
    const cy = lrt ? top - 0.62 : top - 0.2, ca = A(top) + (lrt ? 0.62 : 0.3);
    if (lrt) {
      moulding(K, C.cap, [[A(cy) - 0.05, cy], [ca - 0.08, cy + 0.12], [ca, cy + 0.2], [ca, top - 0.1], [ca - 0.1, top], [A(top) - 0.05, top]]);
      // Corbels under the gallery.
      for (const F of faces) for (const u of [-0.5, 0.5]) {
        const d = A(cy);
        F.run(C.wall2, u - 0.17, u + 0.17, [[d - 0.2, cy + 0.05], [ca - 0.12, cy + 0.12], [ca - 0.16, cy - 0.05], [A(cy - 0.75), cy - 0.8], [d - 0.2, cy - 0.8]]);
      }
      // House colours under the corbels.
      const by = cy - 1.25;
      moulding(K, C.trim, [[A(by) - 0.02, by], [A(by) + 0.05, by + 0.03], [A(by + 0.34) + 0.05, by + 0.31], [A(by + 0.34) - 0.02, by + 0.34]]);
      // String course over the ground storey.
      const sy = Math.min(BASE + 2.5, numLo - 0.15);
      moulding(K, C.stone, [[A(sy - 0.2) - 0.03, sy - 0.2], [A(sy) + 0.14, sy - 0.14], [A(sy) + 0.14, sy], [A(sy + 0.1) - 0.03, sy + 0.1]]);
    } else {
      moulding(K, C.cap, [[A(cy) - 0.05, cy - 0.02], [ca - 0.05, cy], [ca, cy + 0.05], [ca, top - 0.05], [ca - 0.06, top + 0.01], [A(top) - 0.05, top + 0.01]]);
    }

    // Buttresses on the arrises.
    for (let i = 0; i < 8; i++) {
      const ang = Math.PI / 8 + (i * Math.PI) / 4, n = [Math.cos(ang), 0, Math.sin(ang)];
      const V = (y) => A(y) / COS8;
      const F = face(K, [0, 0, 0], n, V);
      const ring = (y, w, out) => coarse ? [F.at(-w, y, -0.45), F.at(w, y, -0.45), F.at(w * 0.75, y, out), F.at(-w * 0.75, y, out)] : [F.at(-w, y, -0.45), F.at(w, y, -0.45), F.at(w * 0.8, y, out - 0.06), F.at(w * 0.8 - 0.06, y, out), F.at(-w * 0.8 + 0.06, y, out), F.at(-w * 0.8, y, out - 0.06)];
      with_(K, { frame: { o: [0, 0, 0], t: F.t, n, off: i * 1.9 } }, () => {
        if (lrt) loft(K, C.wall2, [ring(BASE, 0.42, 0.55), ring(BASE + 1.3, 0.4, 0.5), ring(BASE + 1.6, 0.32, 0.3), ring(cy - 0.9, 0.26, 0.2), ring(cy + 0.1, 0.26, 0.42)], 0, null, 0);
        else loft(K, C.wall2, [ring(BASE, 0.36, 0.5), ring(BASE + 0.75, 0.34, 0.46), ring(BASE + 1.0, 0.27, 0.26), ring(cy - 0.1, 0.22, 0.14), ring(cy + 0.02, 0.22, 0.2)], 0, null, 0);
      });
    }

    // What each free face carries.
    const free = faces.filter((F) => !F.num);
    const kinds = [0, 1, 2, 3];
    const shift = variant + (variant > 1 ? 1 : 0);
    free.forEach((F, k) => {
      const kind = kinds[(k + shift) % 4];
      if (lrt) towerFace(K, C, F, kind, A, cy, R);
      else bunkerFace(K, C, F, kind, A, cy, R);
    });
    // Under the numbers: a low vent, and over them on the tower a slit.
    for (const F of faces) {
      if (!F.num) continue;
      if (lrt) {
        if (numHi < cy - 2.6) slit(K, C, F, 0, numHi + 0.55, 1.1, A);
        if (numLo > BASE + 2.0) hatch(K, C, F, 0, BASE + 1.55, 0.8, 0.6, A);
      } else if (numLo > BASE + 1.2) {
        // A low air intake under the number.
        const y = BASE + 0.85;
        F.lean(C.stone, -0.62, 0.62, y - 0.2, y + 0.2, -0.05, 0.06);
        F.lean(C.dark, -0.5, 0.5, y - 0.11, y + 0.11, 0, 0.075);
        if (!coarse) for (const k of [-0.06, 0.02, 0.1]) F.lean(C.steel, -0.5, 0.5, y + k - 0.04, y + k, 0.05, 0.12);
      }
    }
  }

  /** Observation slit under a concrete brow. */
  function slit(K, C, F, u, y, w, A) {
    const d = A(y), hw = w / 2;
    F.run(C.dark, u - hw, u + hw, [[d - 0.2, y - 0.12], [A(y - 0.12) + 0.04, y - 0.12], [A(y + 0.12) + 0.04, y + 0.12], [d - 0.2, y + 0.12]]);
    // Splayed cheeks.
    for (const s of [-1, 1]) {
      const a = u + s * hw, b = u + s * (hw + 0.28);
      slab(K, C.stone, [F.pt(a, y - 0.2, d - 0.3), F.pt(b, y - 0.2, d - 0.3), F.pt(b, y - 0.2, A(y - 0.2) + 0.3), F.pt(a + s * 0.16, y - 0.2, A(y - 0.2) + 0.3)],
        [F.pt(a, y + 0.2, d - 0.3), F.pt(b, y + 0.2, d - 0.3), F.pt(b, y + 0.2, A(y + 0.2) + 0.3), F.pt(a + s * 0.16, y + 0.2, A(y + 0.2) + 0.3)]);
    }
    F.run(C.cap, u - hw - 0.36, u + hw + 0.36, [[d - 0.3, y + 0.14], [d + 0.4, y + 0.2], [d + 0.4, y + 0.34], [d - 0.3, y + 0.46]]);
    F.run(C.stone, u - hw - 0.3, u + hw + 0.3, [[d - 0.3, y - 0.14], [d + 0.36, y - 0.26], [d + 0.36, y - 0.36], [d - 0.3, y - 0.36]]);
    for (const s of [-0.5, 0.5]) F.box(C.iron, u + s * hw - 0.03, u + s * hw + 0.03, y - 0.14, y + 0.16, d - 0.1, d + 0.1);
  }

  /** A steel hatch let into the face. */
  function hatch(K, C, F, u, y, w, h, A) {
    const hw = w / 2, hh = h / 2;
    F.lean(C.iron, u - hw - 0.08, u + hw + 0.08, y - hh - 0.08, y + hh + 0.08, -0.05, 0.05);
    F.lean(C.leaf, u - hw, u + hw, y - hh, y + hh, 0, 0.1);
    if (!coarse) for (const s of [-0.6, 0.6]) F.lean(C.iron, u - hw - 0.06, u - hw + 0.2, y + s * hh - 0.04, y + s * hh + 0.04, 0.05, 0.14);
    F.lean(C.galv, u + hw - 0.18, u + hw - 0.12, y - 0.12, y + 0.12, 0.1, 0.17);
  }

  /** Louvred vent standing upright out of the leaning face. */
  function vent(K, C, F, u, y, w, h, A) {
    const hw = w / 2, d = A(y - h / 2) + 0.12, back = A(y + h / 2) - 0.2;
    F.box(C.stone, u - hw - 0.16, u + hw + 0.16, y - h / 2 - 0.14, y + h / 2 + 0.14, back, d);
        F.box(C.black, u - hw, u + hw, y - h / 2, y + h / 2, d, d + 0.015);
    const n = coarse ? 0 : Math.max(3, Math.round(h / 0.15)), st = h / n;
    for (let i = 0; i < n; i++) {
      const yy = y - h / 2 + i * st;
      begin(K, C.steel);
      K.quad(F.pt(u - hw, yy + 0.02, d + 0.12), F.pt(u + hw, yy + 0.02, d + 0.12), F.pt(u + hw, yy + st, d + 0.02), F.pt(u - hw, yy + st, d + 0.02), unit(add(F.n, UP, 0.8)));
      K.quad(F.pt(u - hw, yy - 0.01, d + 0.12), F.pt(u + hw, yy - 0.01, d + 0.12), F.pt(u + hw, yy + 0.02, d + 0.12), F.pt(u - hw, yy + 0.02, d + 0.12), F.n);
      K.end();
    }
    for (const s of [-1, 1]) F.box(C.iron, u + s * hw - 0.04, u + s * hw + 0.04, y - h / 2 - 0.04, y + h / 2 + 0.04, d, d + 0.12);
    F.run(C.cap, u - hw - 0.24, u + hw + 0.24, [[back, y + h / 2 + 0.14], [d + 0.16, y + h / 2 + 0.14], [d + 0.16, y + h / 2 + 0.24], [back, y + h / 2 + 0.36]]);
  }

  /** Armoured door in a concrete porch. */
  function blastDoor(K, C, F, u, A, dh, out, rise = 0.1) {
    const dw = 0.5, y0 = BASE, y1 = BASE + dh, d = A(y0) + out, back = A(y1 + 0.4) - 0.3;
    for (const s of [-1, 1]) {
      const a = u + s * dw, b = u + s * (dw + 0.3);
      F.box(C.wall2, Math.min(a, b), Math.max(a, b), y0, y1, back, d);
    }
    F.run(C.cap, u - dw - 0.4, u + dw + 0.4, [[back, y1], [d + 0.12, y1], [d + 0.12, y1 + 0.22], [d + 0.04, y1 + 0.3], [back, y1 + 0.3 + rise]]);
    const leaf = d - 0.3;
    F.box(C.dark, u - dw, u + dw, y0, y1, back, leaf - 0.04);
    F.box(C.leaf, u - dw + 0.05, u + dw - 0.05, y0 + 0.08, y1 - 0.05, leaf - 0.05, leaf);
    if (!coarse) {
      for (const k of [0.25, 0.72]) F.box(C.iron, u - dw + 0.05, u + dw - 0.25, y0 + dh * k - 0.05, y0 + dh * k + 0.05, leaf, leaf + 0.04);
      for (const k of [0.25, 0.72]) K.cyl(C.iron, F.pt(u - dw + 0.06, y0 + dh * k - 0.12, leaf + 0.04), F.pt(u - dw + 0.06, y0 + dh * k + 0.12, leaf + 0.04), 0.05, 0.05, 6);
      F.box(C.black, u - 0.16, u + 0.16, y0 + dh * 0.84 - 0.04, y0 + dh * 0.84 + 0.04, leaf, leaf + 0.015);
      // Locking wheel.
      const c = F.pt(u + 0.18, y0 + dh * 0.48, leaf + 0.1);
      K.cyl(C.iron, F.pt(u + 0.18, y0 + dh * 0.48, leaf), c, 0.03, 0.03, 6, 0);
      const wp = (i) => add(add(c, F.t, Math.cos((i / 8) * TAU) * 0.14), UP, Math.sin((i / 8) * TAU) * 0.14);
      for (let i = 0; i < 8; i++) K.rod(C.gunm, wp(i), wp(i + 1), 0.035);
      K.rod(C.gunm, wp(0), wp(4), 0.03); K.rod(C.gunm, wp(2), wp(6), 0.03);
    }
    F.box(C.stone, u - dw - 0.2, u + dw + 0.2, y0, y0 + 0.08, leaf, d + 0.35);
  }

  /** Switch box on the face with armoured cable running up into the head. */
  function feeder(K, C, F, u, y, A, yTop) {
    const d = A(y - 0.4) + 0.3, back = A(y + 0.4) - 0.2;
    F.box(C.olive2, u - 0.4, u + 0.4, y - 0.4, y + 0.4, back, d);
    if (!coarse) F.box(C.black, u - 0.34, u + 0.34, y - 0.34, y + 0.34, d, d + 0.005);
    if (!coarse) for (const s of [-1, 1]) {
      F.box(C.olive3, u + s * 0.17 - 0.155, u + s * 0.17 + 0.155, y - 0.32, y + 0.32, d, d + 0.025);
      F.box(C.galv, u + s * 0.07 - 0.015, u + s * 0.07 + 0.015, y - 0.08, y + 0.08, d + 0.02, d + 0.07);
    }
    F.box(C.chalk, u - 0.24, u - 0.1, y + 0.12, y + 0.22, d + 0.02, d + 0.03);
    F.run(C.olive2, u - 0.46, u + 0.46, [[back, y + 0.4], [d + 0.1, y + 0.4], [d + 0.1, y + 0.44], [back, y + 0.56]]);
    for (const k of coarse ? [0] : [-0.22, 0, 0.22]) {
      const r = k ? 0.045 : 0.06;
      K.cyl(C.iron, F.pt(u + k, y + 0.4, d - 0.15), F.at(u + k, y + 0.75, 0.1), r, r, 6, 0);
      K.cyl(C.iron, F.at(u + k, y + 0.72, 0.1), F.at(u + k, yTop, 0.1), r, r, 6, 0);
      K.cyl(C.iron, F.pt(u + k, y - 0.4, d - 0.15), F.pt(u + k, BASE, d - 0.15), r, r, 6, 0);
    }
    for (let yy = y + 1.0; yy < yTop - 0.1; yy += 0.9) F.lean(C.galv, u - 0.32, u + 0.32, yy, yy + 0.06, 0, 0.18);
  }

  function rungs(K, C, F, u, y0, y1, A, cage) {
    const off = 0.28;
    for (const s of [-0.24, 0.24]) {
      K.bar(C.iron, F.at(u + s, y0, off), F.at(u + s, y1, off), 0.06);
      for (let y = y0 + 0.3; y < y1; y += 1.3) K.bar(C.iron, F.at(u + s, y, -0.05), F.at(u + s, y, off), 0.05);
    }
    for (let y = y0 + 0.25; y < y1 - 0.05; y += 0.3) K.rod(C.steel, F.at(u - 0.24, y, off), F.at(u + 0.24, y, off), 0.04);
    if (!cage) return;
    const c0 = y0 + 2.2, n = Math.round((y1 - c0) / 0.8);
    const hoopAt = (y, k) => { const a = k * 1.9; return F.at(u + Math.sin(a) * 0.38, y, off + 0.28 + Math.cos(a) * 0.38); };
    for (let i = 0; i <= n; i++) {
      const y = c0 + ((y1 - c0) * i) / n;
      for (let j = 0; j < 6; j++) K.rod(C.iron, hoopAt(y, -1 + j / 3), hoopAt(y, -1 + (j + 1) / 3), 0.045);
    }
    for (const k of [-0.66, -0.33, 0, 0.33, 0.66]) K.rod(C.iron, hoopAt(c0, k), hoopAt(y1, k), 0.045);
  }

  /** A breastwork of sandbags across the corner of the slab. */
  function breastwork(K, C, F, d, half, rows, R) {
    const cols = [C.sack, C.sack2, C.sack3];
    if (coarse) {
      const h = rows * 0.165 + 0.04, at = (u, y, o) => F.pt(u, BASE + y, d - 0.4 * (u / half) ** 2 + o);
      for (let i = 0; i < 4; i++) {
        const a = -half + (i * half) / 2, b = a + half / 2;
        slab(K, C.sack, [at(a, 0, -0.22), at(b, 0, -0.22), at(b, 0, 0.22), at(a, 0, 0.22)], [at(a, h, -0.15), at(b, h, -0.15), at(b, h, 0.15), at(a, h, 0.15)], null, 2);
      }
      return;
    }
    const full = Math.max(3, Math.round((half * 2) / 0.72)), len = (half * 2) / full;
    for (let r = 0; r < rows; r++) {
      const n = full - (r % 2), span = (n * len) / 2;
      for (let i = 0; i < n; i++) {
        const u = -span + (i + 0.5) * len, bow = -0.4 * (u / half) ** 2;
        const t = unit(add(F.t, F.n, (-0.8 * u) / (half * half) + (R() - 0.5) * 0.1));
        sack(K, cols[Math.floor(R() * 3)], F.pt(u + (R() - 0.5) * 0.05, BASE + 0.09 + r * 0.165, d + bow - r * 0.02 + (R() - 0.5) * 0.04), t, len + 0.1, 0.21, 0.46, R);
      }
    }
  }

  function ammo(K, C, F, u, d, y, turnBy, R) {
    const t = unit(add(F.t, F.n, turnBy)), o = [-t[2], 0, t[0]], c = F.pt(u, y + 0.17, d);
    cbox(K, R() < 0.5 ? C.olive2 : C.olive3, c, mul(t, 0.42), [0, 0.17, 0], mul(o, 0.22), 0.02, 2);
    if (coarse) return;
    for (const s of [-0.25, 0.25]) K.hexa(C.gunm, add(c, t, s), mul(t, 0.025), [0, 0.178, 0], mul(o, 0.228));
    K.hexa(C.chalk, add(c, o, 0.222), mul(t, 0.12), [0, 0.04, 0], mul(o, 0.004));
  }
  function ammoStack(K, C, F, u, d, R) {
    ammo(K, C, F, u - 0.45, d, BASE, 0.05, R);
    ammo(K, C, F, u + 0.45, d + 0.05, BASE, -0.08, R);
    ammo(K, C, F, u - 0.4, d, BASE + 0.35, -0.1, R);
    ammo(K, C, F, u + (R() < 0.5 ? 0.4 : 0.5), d + 0.55, BASE, 0.3, R);
  }

  function bunkerFace(K, C, F, kind, A, cy, R) {
    // House colours across the free faces, under the coping.
    if (kind === 1 || kind === 2) F.lean(C.trim, -1.0, 1.0, cy - 0.34, cy - 0.1, -0.03, 0.04);
    if (kind === 0) {
      blastDoor(K, C, F, 0, A, 1.75, 0.3, 0.3);
      F.box(C.trim, -0.7, 0.7, BASE + 1.8, BASE + 1.92, A(BASE) + 0.41, A(BASE) + 0.44);
      ammo(K, C, F, 1.0, 4.75, BASE, 1.2, R);
    } else if (kind === 1) {
      slit(K, C, F, 0, BASE + 1.3, 1.2, A);
      breastwork(K, C, F, 5.0, 1.8, 3, R);
    } else if (kind === 2) {
      vent(K, C, F, 0, BASE + 1.2, 1.1, 0.6, A);
      ammoStack(K, C, F, 0, 4.75, R);
    } else {
      feeder(K, C, F, -0.4, BASE + 0.95, A, cy);
      rungs(K, C, F, 0.65, BASE + 0.5, cy - 0.05, A, false);
      breastwork(K, C, F, 5.0, 1.6, 3, R);
    }
  }

  function towerFace(K, C, F, kind, A, cy, R) {
    if (kind === 0) {
      blastDoor(K, C, F, 0, A, 1.9, 0.55);
      slit(K, C, F, 0, BASE + 3.6, 1.1, A);
      vent(K, C, F, 0, cy - 1.95, 0.8, 0.5, A);
    } else if (kind === 1) {
      rungs(K, C, F, 0, BASE + 1.0, cy - 0.05, A, true);
      hatch(K, C, F, 0, BASE + 0.55, 0.7, 0.5, (y) => A(BASE) + 0.3);
    } else if (kind === 2) {
      feeder(K, C, F, 0, BASE + 1.6, A, cy);
      ammoStack(K, C, F, 0, 4.9, R);
    } else {
      vent(K, C, F, 0, BASE + 1.65, 1.0, 0.6, A);
      slit(K, C, F, 0, BASE + 3.3, 1.1, A);
      slit(K, C, F, 0, cy - 2.0, 0.9, A);
      breastwork(K, C, F, 5.0, 1.6, 3, R);
    }
  }

  // ---------- turret heads ----------

  /** Dimensions shared with emplacement() in js/fp/models.js. */
  const gunOf = (lrt) => ({ gy: 0.82, gz: -1.5, len: lrt ? 6.1 : 3.7, xs: lrt ? [0] : [-0.46, 0.46], r: lrt ? 0.28 : 0.135, mw: lrt ? 1.25 : 1.75, mr: lrt ? 0.5 : 0.4, cl: lrt ? 2.5 : 1.55 });

  function head(K, C, lrt, variant) {
    const G = gunOf(lrt), R = H.rng(41 + variant * 7 + (lrt ? 3 : 0));
    // Race ring.
    turn(K, C.gunm, [0, 0, 0], UP, [[1.95, 0.05], [1.95, 0.16], [1.85, 0.2], [1.85, 0.3]], 28);
    
    // The gun house: riveted plates, upright below and raked above.
    const fw = G.mw / 2 + 0.12, fz = -1.32; // front plate, behind the trunnion
    const sx = lrt ? 1.8 : 1.72, rz = lrt ? 2.05 : 1.9;
    const plan = [[-fw, fz], [fw, fz], [sx, -0.62], [sx, 1.2], [sx - 0.55, rz], [-sx + 0.55, rz], [-sx, 1.2], [-sx, -0.62]];
    const y0 = 0.26, y1 = 1.02, y2 = lrt ? 1.62 : 1.5;
    const ring = (y, kx, kf, kr) => plan.map(([x, z]) => [x * kx, y, z < 0 ? z * kf : z * kr]);
    const lo = ring(y0, 0.97, 1, 0.98), md = ring(y1, 1, 1, 1), hi = ring(y2, 0.84, 0.86, 0.88);
    with_(K, { wear: () => 0.04, shade: (q) => 0.88 + 0.12 * clamp01((q[1] - y0) / 0.5) }, () => loft(K, C.hull, [lo, md, hi], 1));
    // Roof plate with a worn lip.
    const lip = inset(hi, -0.05);
    with_(K, { wear: (q, n) => (n[1] > 0.97 ? 0.1 : 0.8) }, () => loft(K, C.hull2, [lip.map((p) => add(p, UP, -0.03)), lip.map((p) => add(p, UP, 0.04)), inset(lip, 0.04).map((p) => add(p, UP, 0.08))], 3));
    const roof = y2 + 0.08;

    // Each side of the house.
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      const quadOf = (A, B) => [A[i], A[j], B[j], B[i]];
      const Q = quadOf(lo, md), S = quadOf(md, hi);
      const nOf = (q) => { let n = unit(cross(sub(q[1], q[0]), sub(q[3], q[0]))); const c = mid(q); if (dot(n, [c[0], 0, c[2] - 0.2]) < 0) n = mul(n, -1); return n; };
      const on = (q, u, v, off = 0) => add(mix(mix(q[0], q[1], u), mix(q[3], q[2], u), v), nOf(q), off);
      const patch = (q, u0, u1, v0, v1, off = 0) => [on(q, u0, v0, off), on(q, u1, v0, off), on(q, u1, v1, off), on(q, u0, v1, off)];
      const len = Math.hypot(...sub(Q[1], Q[0])), nq = nOf(Q), ns = nOf(S);
      // Angle iron over the arris and a strap along the knuckle.
      const e0 = lo[i], e1 = md[i], e2 = hi[i];
      const out = unit([e1[0], 0, e1[2] - 0.2]);
      if (!coarse) {
        K.bar(C.hull2, add(e0, out, 0.01), add(e1, out, 0.01), 0.09, 0.09);
        K.bar(C.hull2, add(e1, out, 0.01), add(e2, out, 0.01), 0.08, 0.08);
      }
      if (i === 0) continue; // hidden behind the mantlet
      if (!coarse) plate(K, C.hull2, patch(Q, 0.02, 0.98, 0.9, 1.0), nq, 0.03, 0.012);
      const m = 0.1 / len;
      studs(K, C.rivet, row(on(Q, m, 0.1), on(Q, 1 - m, 0.1), 0.3), nq);
      studs(K, C.rivet, row(on(S, m, 0.14), on(S, 1 - m, 0.14), 0.3), ns);
      const side = i === 2 || i === 6, cheek = i === 1 || i === 7, rear = i === 4;
      if (side) {
        // Bolted appliqué plate carrying the house band.
        const P = patch(Q, 0.08, 0.92, 0.18, 0.72);
        plate(K, C.hull3, P, nq, 0.06, 0.02);
        plate(K, C.band, patch(S, 0.06, 0.94, 0.3, 0.7), ns, 0.025, 0.01);
        studs(K, C.rivet, row(on(Q, 0.12, 0.26, 0.06), on(Q, 0.88, 0.26, 0.06), 0.3).concat(row(on(Q, 0.12, 0.64, 0.06), on(Q, 0.88, 0.64, 0.06), 0.3)), nq, 0.04);
        if (coarse) continue;
        // Vision port.
        const pu = i === 2 ? 0.3 : 0.7;
        plate(K, C.hull2, patch(Q, pu - 0.1, pu + 0.1, 0.34, 0.58, 0.06), nq, 0.05, 0.015);
        plate(K, C.black, patch(Q, pu - 0.07, pu + 0.07, 0.44, 0.5, 0.11), nq, 0.005, 0.002);
        // Stowage: spare track links or a tool rail.
        const su = i === 2 ? 0.68 : 0.32;
        if (variant !== 1) for (let k = 0; k < 4; k++) {
          const a = su - 0.17 + k * 0.085;
          plate(K, C.gunm, patch(Q, a, a + 0.07, 0.3, 0.62, 0.06), nq, 0.05, 0.015);
        } else {
          plate(K, C.hull2, patch(Q, su - 0.16, su + 0.16, 0.3, 0.62, 0.06), nq, 0.14, 0.03);
        }
        // Grab rail.
        const g0 = on(S, 0.2, 0.92, 0.0), g1 = on(S, 0.8, 0.92, 0.0);
        K.rod(C.gunm, add(g0, ns, 0.1), add(g1, ns, 0.1), 0.04);
        for (const g of [g0, g1]) K.rod(C.gunm, g, add(g, ns, 0.1), 0.04);
      } else if (cheek) {
        plate(K, C.hull3, patch(Q, 0.12, 0.88, 0.18, 0.74), nq, 0.07, 0.025);
        plate(K, C.hull3, patch(S, 0.15, 0.85, 0.25, 0.75), ns, 0.05, 0.02);
        studs(K, C.rivet, [on(Q, 0.2, 0.28, 0.07), on(Q, 0.8, 0.28, 0.07), on(Q, 0.2, 0.64, 0.07), on(Q, 0.8, 0.64, 0.07)], nq, 0.045);
      } else if (rear && !coarse) {
        // Access door.
        plate(K, C.hull3, patch(Q, 0.3, 0.7, 0.15, 0.85), nq, 0.05, 0.02);
        for (const v of [0.3, 0.7]) plate(K, C.gunm, patch(Q, 0.27, 0.42, v - 0.05, v + 0.05, 0.04), nq, 0.05, 0.01);
        K.rod(C.gunm, on(Q, 0.62, 0.4, 0.12), on(Q, 0.62, 0.62, 0.12), 0.04);
        plate(K, C.band, patch(S, 0.08, 0.92, 0.3, 0.7), ns, 0.025, 0.01);
      }
    }

    // Cheeks that carry the trunnions, outside the mantlet's ends.
    for (const s of [-1, 1]) {
      const x0 = s * (G.mw / 2 + 0.03), x1 = s * (G.mw / 2 + 0.2), r = G.mr * 0.78;
      const prof = [];
      for (let k = 0; k <= 6; k++) { const a = -Math.PI / 2 - (k / 6) * Math.PI; prof.push([G.gz + Math.cos(a) * r, G.gy + Math.sin(a) * r]); }
      prof.push([fz + 0.25, G.gy + r], [fz + 0.25, G.gy - r]);
      const A = prof.map(([z, y]) => [x0, y, z]), B = prof.map(([z, y]) => [x1, y, z]);
      with_(K, { wear: (q, n) => (Math.abs(n[0]) > 0.97 ? 0.1 : 0.6) }, () => loft(K, C.hull2, [A, B], 3));
      turn(K, C.hull3, [x1, G.gy, G.gz], [s, 0, 0], [[r * 0.62, 0], [r * 0.62, 0.04], [r * 0.5, 0.08], [0, 0.08]], 14);
      turn(K, C.gunm, [x1 + s * 0.08, G.gy, G.gz], [s, 0, 0], [[r * 0.2, 0], [r * 0.2, 0.04], [0, 0.05]], 8);
      const pts = [];
      for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; pts.push([x1 + s * 0.08, G.gy + Math.sin(a) * r * 0.38, G.gz + Math.cos(a) * r * 0.38]); }
      studs(K, C.rivet, pts, [s, 0, 0], 0.03);
    }
    // Brow over the mantlet and a sill under it, clear of the drum.
    const brow = G.gy + G.mr + 0.04;
    if (brow < y2 - 0.05) abox(K, C.hull2, G.mw + 0.3, 0.1, 0.42, 0, brow + 0.07, fz + 0.1, 0.025);
    if (G.gy - G.mr - 0.13 > y0) abox(K, C.hull2, G.mw + 0.3, 0.1, 0.4, 0, G.gy - G.mr - 0.08, fz + 0.1, 0.02);

    // Bustle: stowage bin or rolled canvas.
    if (variant === 2 || lrt) {
      abox(K, C.hull2, 1.7, 0.5, 0.42, 0, 0.68, rz + 0.2, 0.04);
      abox(K, C.hull3, 1.76, 0.06, 0.46, 0, 0.95, rz + 0.2, 0.02);
      for (const s of [-0.5, 0.5]) K.box(C.gunm, 0.08, 0.14, 0.04, s, 0.86, rz + 0.42, 'plain');
    } else {
      turn(K, C.canvas, [-0.95, 0.62, rz + 0.2], [1, 0, 0], [[0, 0], [0.14, 0.01], [0.19, 0.08], [0.2, 0.95], [0.19, 1.82], [0.14, 1.89], [0, 1.9]], 12);
      for (const s of [-0.55, 0, 0.55]) turn(K, C.black, [s - 0.03, 0.62, rz + 0.2], [1, 0, 0], [[0.21, 0], [0.21, 0.06]], 12);
      K.box(C.gunm, 2.0, 0.05, 0.4, 0, 0.4, rz + 0.18, 'plain');
    }

    // Commander's cupola with vision blocks.
    const cx = 0.55, cz = lrt ? 0.72 : 0.6;
    turn(K, C.hull2, [cx, roof, cz], UP, [[0.56, -0.02], [0.56, 0.06], [0.5, 0.1], [0.48, 0.36], [0.44, 0.4]], 20);
    if (!coarse) for (let k = 0; k < 7; k++) {
      const a = (k / 7) * TAU + 0.3, n = [Math.cos(a), 0, Math.sin(a)], t = [-n[2], 0, n[0]], c = add([cx, roof + 0.24, cz], n, 0.47);
      cbox(K, C.hull3, c, mul(t, 0.13), [0, 0.08, 0], mul(n, 0.05), 0.02);
      K.hexa(C.lens, add(c, n, 0.05), mul(t, 0.09), [0, 0.03, 0], mul(n, 0.008));
    }
    turn(K, C.hull3, [cx, roof + 0.4, cz], UP, [[0.46, 0], [0.47, 0.04], [0.4, 0.1], [0.2, 0.14], [0, 0.15]], 20);
    abox(K, C.gunm, 0.3, 0.08, 0.12, cx, roof + 0.46, cz + 0.46, 0.02);
    // Loader's hatch.
    turn(K, C.hull2, [-0.62, roof, 0.55], UP, [[0.44, -0.02], [0.44, 0.05], [0.4, 0.07]], 18);
    turn(K, C.hull3, [-0.62, roof + 0.07, 0.55], UP, [[0.4, 0], [0.4, 0.03], [0.34, 0.07], [0, 0.09]], 18);
    abox(K, C.gunm, 0.1, 0.08, 0.36, -1.02, roof + 0.1, 0.55, 0.02);
    K.rod(C.gunm, [-0.4, roof + 0.2, 0.45], [-0.4, roof + 0.2, 0.65], 0.035);
    // Ventilator dome.
    turn(K, C.hull2, [-0.05, roof, 1.25], UP, [[0.2, -0.02], [0.2, 0.08], [0.27, 0.1], [0.26, 0.15], [0.15, 0.22], [0, 0.24]], 14);
    // Gunner's periscope.
    const pz = lrt ? -0.68 : -0.45;
    abox(K, C.hull2, 0.36, 0.24, 0.34, -0.62, roof + 0.11, pz, 0.04);
    abox(K, C.hull3, 0.44, 0.05, 0.46, -0.62, roof + 0.25, pz - 0.05, 0.015);
    K.box(C.lens, 0.24, 0.08, 0.02, -0.62, roof + 0.15, pz - 0.175, 'plain');
    if (lrt) {
      // Rangefinder across the roof.
      const z = -0.2, y = roof + 0.3;
      abox(K, C.hull2, 0.5, 0.3, 0.4, -0.05, roof + 0.14, z, 0.04);
      turn(K, C.hull, [-1.75, y, z], [1, 0, 0], [[0.13, 0], [0.13, 1.2], [0.17, 1.3], [0.17, 2.2], [0.13, 2.3], [0.13, 3.5]], 12);
      for (const s of [-1, 1]) {
        abox(K, C.hull2, 0.36, 0.36, 0.46, s * 1.85, y, z, 0.05);
        K.box(C.lens, 0.2, 0.16, 0.02, s * 1.85, y, z - 0.235, 'plain');
        abox(K, C.hull3, 0.4, 0.04, 0.2, s * 1.85, y + 0.17, z - 0.3, 0.01);
      }
    } else {
      // Lifting eyes.
      for (const [x, z] of [[1.15, -0.3], [-1.15, -0.3], [1.0, 1.3], [-1.0, 1.3]]) abox(K, C.gunm, 0.06, 0.14, 0.18, x, roof + 0.06, z, 0.015);
      // Searchlight or a second periscope.
      if (variant === 1) {
        K.bar(C.gunm, [0.95, roof, -0.35], [0.95, roof + 0.25, -0.35], 0.07);
        turn(K, C.hull2, [0.95, roof + 0.4, -0.15], [0, 0, -1], [[0, 0], [0.14, 0.03], [0.2, 0.15], [0.21, 0.4], [0.18, 0.4]], 14);
        turn(K, C.chalk, [0.95, roof + 0.4, -0.15], [0, 0, -1], [[0.18, 0.38], [0, 0.38]], 14);
      } else {
        abox(K, C.hull2, 0.3, 0.18, 0.28, 0.75, roof + 0.08, -0.5, 0.03);
        K.box(C.lens, 0.2, 0.06, 0.02, 0.75, roof + 0.1, -0.645, 'plain');
      }
    }
    // Aerial on a sprung base.
    const ax = -1.05 + R() * 0.05, az = 1.25;
    turn(K, C.gunm, [ax, roof, az], UP, [[0.09, -0.02], [0.08, 0.1], [0.04, 0.3], [0.03, 0.45]], 8);
    K.cyl(C.gunm, [ax, roof + 0.45, az], [ax - 0.05, roof + (lrt ? 2.0 : 1.7), az + 0.12], 0.022, 0.01, 4, 0);
  }

  function cradle(K, C, lrt) {
    const G = gunOf(lrt), hw = G.mw / 2, FWD = [0, 0, -1];
    // Drum mantlet.
    turn(K, C.hull2, [-hw, 0, 0], [1, 0, 0], [[0, 0], [G.mr - 0.03, 0], [G.mr, 0.03], [G.mr, G.mw - 0.03], [G.mr - 0.03, G.mw], [0, G.mw]], 24);
    // Curved shield bolted over its face.
    if (!coarse) for (const s of [-1, 1]) turn(K, C.hull3, [s * (hw - 0.1) - 0.05, 0, 0], [1, 0, 0], [[G.mr, 0], [G.mr + 0.025, 0.015], [G.mr + 0.025, 0.085], [G.mr, 0.1]], 18);
    for (const x of G.xs) {
      const r = G.r, c = r * 1.55, cl = G.cl, o = [x, 0, 0];
      // Collar where the gun leaves the mantlet.
      turn(K, C.hull3, o, FWD, [[c * 1.45, G.mr * 0.5], [c * 1.4, G.mr + 0.02], [c * 1.15, G.mr + 0.14], [c, G.mr + 0.16]], lrt ? 16 : 12);
      const pts = [];
      for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; pts.push([x + Math.cos(a) * c * 1.27, Math.sin(a) * c * 1.27, -(G.mr + 0.085)]); }
      studs(K, C.rivet, pts, FWD, lrt ? 0.04 : 0.025);
      // Jacket with hoops.
      const j0 = G.mr + 0.1, jm = cl * 0.62;
      turn(K, C.hull, o, FWD, [[c, j0], [c, jm], [c * 0.9, jm + 0.06], [c * 0.88, cl - 0.1], [c * 0.95, cl - 0.08], [c * 0.95, cl], [r * 1.1, cl + 0.02]], lrt ? 16 : 12);
      if (!coarse) for (const d of [j0 + 0.12, jm - 0.08]) turn(K, C.hull2, o, FWD, [[c, d], [c * 1.1, d + 0.02], [c * 1.1, d + 0.08], [c, d + 0.1]], 12);
      turn(K, C.band, o, FWD, [[c * 0.89, cl * 0.72], [c * 0.93, cl * 0.73], [c * 0.93, cl * 0.84], [c * 0.88, cl * 0.85]], lrt ? 16 : 12);
      // Recuperators over the bore.
      const rr = lrt ? r * 0.42 : r * 0.5, ry = c + rr * 0.75;
      for (const dx of lrt ? [-0.2, 0.2] : [0]) {
        const q = [x + dx, ry, 0];
        turn(K, C.hull3, q, FWD, [[rr, 0.2], [rr, cl * 0.88], [rr * 1.12, cl * 0.89], [rr * 1.12, cl * 0.93], [rr * 0.6, cl * 0.96], [0, cl * 0.97]], 10);
        if (!coarse) turn(K, C.gunm, q, FWD, [[rr, cl * 0.5], [rr * 1.15, cl * 0.51], [rr * 1.15, cl * 0.55], [rr, cl * 0.56]], 10);
      }
      const bw = lrt ? 0.62 : r * 1.2;
      abox(K, C.hull2, bw, c * 0.9, 0.12, x, c * 0.95, -cl * 0.8, 0.02);
      if (lrt) {
        // Slide rails under the barrel.
        for (const s of [-1, 1]) abox(K, C.hull2, 0.1, 0.16, cl * 0.8, s * c * 0.85, -c * 0.55, -cl * 0.5, 0.02);
      }
    }
  }

  function barrel(K, C, lrt, x) {
    const G = gunOf(lrt), r = G.r, len = G.len, cl = G.cl, FWD = [0, 0, -1], o = [x, 0, 0];
    const mb = lrt ? 0.75 : 0.46, e = len - mb, k = r * 1.5, seg = lrt ? 20 : 14;
    const soot = (q) => 1 - 0.4 * clamp01((-q[2] - (e - 0.8)) / 1.2);
    const f0 = e, f1 = e + mb * 0.3, f2 = e + mb * 0.72;
    if (coarse) {
      coarse = false;
      turn(K, C.gun, o, FWD, [[r * 1.15, -0.6], [r * 1.15, cl + 0.5], [r * 0.92, e], [k, e + 0.05], [k, len], [r * 0.62, len]], 12);
      coarse = true;
      turn(K, C.bore, o, FWD, [[r * 0.62, len], [0, len - 0.1]], 14);
      return;
    }
    with_(K, { shade: soot }, () => {
      const a = cl + 0.5, b = cl + (e - cl) * 0.5;
      turn(K, C.gun, o, FWD, [[r * 1.15, -0.6], [r * 1.15, a], [r * 1.04, a + 0.08], [r * 1.0, b], [r * 0.92, e - 0.12], [r * 1.02, e + 0.02]], seg);
      // Chase hoops.
      if (!coarse) for (const d of lrt ? [a + 0.3, b, b + 0.9] : [b]) turn(K, C.gun2, o, FWD, [[r * 0.95, d], [r * 1.12, d + 0.03], [r * 1.12, d + r * 0.8], [r * 0.93, d + r * 0.8 + 0.03]], seg);
      // Double-baffle brake: two collars joined above and below, open at the sides.
      turn(K, C.gun2, o, FWD, [[r, f0], [k, f0 + 0.07], [k, f1], [r * 0.7, f1]], seg);
      turn(K, C.gun2, o, FWD, [[r * 0.7, f2], [k, f2], [k, len - 0.05], [k * 0.9, len], [r * 0.62, len]], seg);
      const fm = (f1 + f2) / 2, ft = mb * 0.06;
      turn(K, C.gun2, o, FWD, [[r * 0.7, fm - ft], [k, fm - ft], [k, fm + ft], [r * 0.7, fm + ft]], seg);
      for (const s of [-1, 1]) K.box(C.gun2, k * 1.3, k * 0.5, f2 - f1 + 0.04, x, s * k * 0.62, -(f1 + f2) / 2, 'plain');
    });
    turn(K, C.bore, o, FWD, [[r * 0.75, f1], [r * 0.75, f2]], 10);
    turn(K, C.bore, o, FWD, [[r * 0.62, len], [r * 0.6, len - 0.12], [0, len - 0.12]], seg);
  }

  /** Index path from the model's root to a descendant. */
  function pathTo(o) { const p = []; for (; o.parent; o = o.parent) p.unshift(o.parent.children.indexOf(o)); return p; }

  function emplacement(K, L, C, R, variant, marks, far) {
    coarse = !!far;
    const lrt = L.type === 'longRangeTower', root = L.body.parent;
    emplacementBase(K, L, C, R, variant, marks, lrt);
    const t = root.children.find((c) => c.name === 'turret'), gun = t && t.children.find((c) => c.name === 'gun');
    const gear = [];
    // The head keeps the armour it always wore, which is cheaper than the trim copy.
    const A = Object.assign({}, C);
    for (const k in C) if (C[k] && C[k].m === C.arm) A[k] = Object.assign({}, C[k], { m: L.mats.armor });
    if (gun && gun.userData.lay) {
      const y = t.position.y, G = gunOf(lrt), lift = y + gun.position.y;
      const one = (grp, m, lf, make) => { if (grp && grp.children[0]) gear.push({ path: pathTo(grp.children[0]), m, lift: lf, make: (J) => { coarse = !!far; try { make(J); } finally { coarse = false; } } }); };
      one(t.children.find((c) => c.name === 'turretBody'), L.mats.armor, y, (J) => head(J, A, lrt, variant));
      one(gun.children.find((c) => c.name === 'cradle'), L.mats.armor, lift, (J) => cradle(J, A, lrt));
      gun.children.filter((c) => c.name === 'barrel').forEach((b, i) => one(b, L.mats.bsteel, lift, (J) => barrel(J, C, lrt, G.xs[i])));
    }
    const M = L.mats;
    coarse = false;
    return { gear, lod: 70, cut: (o) => (o.material === M.wall || o.material === C.arm ? [[0, o.geometry.attributes.position.count]] : null) };
  }

  // ---------- walls ----------

  /** Ranges of vertices of the parts of a geometry that `pick` chooses. */
  function partsOf(g, pick) {
    const A = g.attributes, tag = (A.bPart || A.aux).array, p = A.position.array, n = A.position.count, out = [];
    for (let i = 0; i < n; ) {
      const s = i, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      while (i < n && tag[i * 4 + 2] === tag[s * 4 + 2]) {
        for (let k = 0; k < 3; k++) { const v = p[i * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
        i++;
      }
      if (pick(lo, hi)) { const last = out[out.length - 1]; if (last && last[0] + last[1] === s) last[1] += i - s; else out.push([s, i - s]); }
    }
    return out.length ? out : null;
  }

  function rampart(K, L, C, R, variant, marks) {
    const hw = L.w / 2, hd = L.d / 2, M = L.mats;
    K.noPlan = true;
    const face0 = 0.2, back = 0.62; // insets of the old face and of the new recessed bays
    // Core.
    K.box(C.wall, L.w - 2 * back, 4, L.d - 2 * back, 0, 2, 0);
    // Battered plinth, its outer face where the footing expects it.
    const sides = [0, 1, 2, 3].map((f) => {
      const s = f & 1 ? -1 : 1, n = f < 2 ? [0, 0, s] : [s, 0, 0], e = f < 2 ? hd : hw, half = f < 2 ? hw : hd;
      const F = face(K, [0, 0, 0], n, () => e - face0);
      F.e = e; F.half = half; F.num = marked(marks, F); F.f = f;
      return F;
    });
    const rect = (ins, y, ch = 0.12) => {
      const x = hw - ins, z = hd - ins;
      return [[x - ch, y, z], [x, y, z - ch], [x, y, -z + ch], [x - ch, y, -z], [-x + ch, y, -z], [-x, y, -z + ch], [-x, y, z - ch], [-x + ch, y, z]];
    };
    loft(K, C.wall2, [rect(0.05, 0), rect(0.05, 0.95), rect(0.12, 1.05), rect(back - 0.02, 1.3)], 0, 'box');
    // Coping.
    loft(K, C.cap, [rect(back, 3.62), rect(0.08, 3.7), rect(0.03, 3.76), rect(0.03, 3.98), rect(0.12, 4.08)], 2, 'box');
    // Corner piers.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const c = (ins, y, w) => {
        const x1 = sx * (hw - ins), z1 = sz * (hd - ins), x0 = sx * (hw - ins - w), z0 = sz * (hd - ins - w), k = 0.1;
        return [[x0, y, z0], [x1, y, z0], [x1, y, z1 - sz * k], [x1 - sx * k, y, z1], [x0, y, z1]];
      };
      loft(K, C.wall2, [c(0.06, 1.0, 1.0), c(0.08, 1.5, 0.95), c(0.12, 1.8, 0.9), c(0.12, 3.7, 0.85)], 0);
    }
    for (const F of sides) {
      const e = F.e, d0 = e - face0, d1 = e - back, inner = F.half - 1.0;
      // The middle panel keeps the old plane for the number.
      const pw = 1.15;
      F.box(C.wall, -pw, pw, 1.0, 3.7, d1 - 0.1, d0, 'box');
      for (const s of [-1, 1]) {
        // Pilasters either side of it.
        const a = s * pw, b = s * (pw + 0.4), lo = Math.min(a, b), hi = Math.max(a, b);
        F.run(C.wall2, lo, hi, [[d1 - 0.1, 1.0], [e - 0.08, 1.0], [e - 0.08, 1.5], [e - 0.14, 1.8], [e - 0.14, 3.7], [d1 - 0.1, 3.7]]);
        const u0 = pw + 0.4, u1 = inner, um = s * (u0 + u1) / 2, bw = u1 - u0;
        const span = (w, c = um) => [c - w / 2, c + w / 2];
        // House colours along the head of each bay.
        F.box(C.trim, ...span(bw), 3.3, 3.56, d1, d1 + 0.05);
        F.run(C.stone, ...span(bw), [[d1, 3.12], [d1 + 0.14, 3.14], [d1 + 0.14, 3.24], [d1, 3.3]]);
        const what = (variant + (s > 0 ? 1 : 0) + (F.f >> 1)) % 3;
        if (what === 0) {
          // Embrasure.
          const y = 2.35;
          F.box(C.dark, ...span(1.3), y - 0.13, y + 0.13, d1, d1 + 0.02);
          F.run(C.cap, ...span(1.9), [[d1, y + 0.13], [d1 + 0.3, y + 0.24], [d1 + 0.3, y + 0.42], [d1, y + 0.5]]);
          F.run(C.stone, ...span(1.9), [[d1, y - 0.13], [d1 + 0.3, y - 0.28], [d1 + 0.3, y - 0.42], [d1, y - 0.42]]);
          for (const k of [-1, 1]) {
            const i0 = um + k * 0.65, i1 = um + k * 0.95, i2 = um + k * 0.82;
            slab(K, C.stone, [F.pt(i0, y - 0.3, d1), F.pt(i1, y - 0.3, d1), F.pt(i1, y - 0.3, d1 + 0.3), F.pt(i2, y - 0.3, d1 + 0.3)],
              [F.pt(i0, y + 0.3, d1), F.pt(i1, y + 0.3, d1), F.pt(i1, y + 0.3, d1 + 0.3), F.pt(i2, y + 0.3, d1 + 0.3)]);
          }
          F.box(C.iron, ...span(0.06), y - 0.15, y + 0.15, d1, d1 + 0.08);
        } else if (what === 1) {
          // Bolted steel facing.
          for (const k of [-1, 1]) {
            const c = um + k * bw * 0.24, w = bw * 0.44;
            F.box(C.leaf, ...span(w, c), 1.5, 2.95, d1, d1 + 0.08);
            F.box(C.iron, ...span(w, c), 2.18, 2.28, d1 + 0.08, d1 + 0.13);
            const pts = [];
            for (const yy of [1.62, 2.83]) for (const q of [-0.38, 0, 0.38]) pts.push(F.pt(c + q * w, yy, d1 + 0.08));
            studs(K, C.galv, pts, F.n, 0.05);
          }
        } else {
          // A raking counterfort between two weep holes.
          F.run(C.stone, ...span(0.5), [[d1, 1.0], [e - 0.1, 1.0], [e - 0.1, 1.5], [d1 + 0.12, 2.9], [d1, 3.0]]);
          for (const k of [-1, 1]) {
            const c = um + k * bw * 0.28;
            F.box(C.stone, ...span(0.5, c), 1.55, 1.95, d1, d1 + 0.06);
            F.box(C.dark, ...span(0.3, c), 1.65, 1.85, d1, d1 + 0.08);
          }
        }
      }
      // Parapet blocks with firing gaps, set back from the coping.
      const pd = e - 0.75;
      // A continuous sill course, then merlons with sloped tops.
      F.box(C.wall2, -inner + 0.2, inner - 0.2, 4.05, 4.35, pd - 0.3, pd + 0.3, 'box');
      for (const [a, b] of [[-inner + 0.2, -2.3], [-1.7, 1.7], [2.3, inner - 0.2]]) {
        F.run(C.wall, a, b, [[pd - 0.28, 4.35], [pd + 0.28, 4.35], [pd + 0.28, 4.62], [pd + 0.05, 4.85], [pd - 0.28, 4.85]]);
      }
    }
    // Corner posts of the parapet.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (hw - 0.8), z = sz * (hd - 0.8);
      const sq = (h, y) => [[x - h, y, z - h], [x + h, y, z - h], [x + h, y, z + h], [x - h, y, z + h]];
      loft(K, C.wall2, [sq(0.5, 4.05), sq(0.5, 4.85), sq(0.38, 4.98)], 2, 'box');
    }
    // Roof hatch and a vent on the deck.
    const hx = variant === 1 ? 1.6 : -1.6;
    K.box(C.wall2, 1.6, 0.3, 1.6, hx, 4.2, 1.2);
    K.box(C.leaf, 1.3, 0.08, 1.3, hx, 4.39, 1.2);
    turn(K, C.galv, [-hx, 4.08, -1.4], UP, [[0.3, 0], [0.3, 0.5], [0.45, 0.55], [0.45, 0.62], [0.1, 0.85], [0, 0.86]], 12);
    return { cut: (o) => (o.material === M.wall || o.material === C.arm ? [[0, o.geometry.attributes.position.count]] : null) };
  }

  // ---------- repair yard ----------

  /** An I-section girder along x or z. */
  function girder(K, mat, alongX, len, h, w, x, y, z, fl = 0.08, web = 0.08) {
    const B = (l, hh, ww, yy) => (alongX ? K.box(mat, l, hh, ww, x, yy, z, 'plain') : K.box(mat, ww, hh, l, x, yy, z, 'plain'));
    B(len, fl, w, y + h / 2 - fl / 2); B(len, fl, w, y - h / 2 + fl / 2); B(len, h - 2 * fl, web, y);
  }
  function drum(K, col, x, y, z) {
    K.lathe(col, x, y, z, [[0.29, 0], [0.29, 0.27], [0.31, 0.3], [0.29, 0.33], [0.29, 0.57], [0.31, 0.6], [0.29, 0.63], [0.29, 0.9], [0, 0.88]], 10);
  }
  function crate(K, C, x, y, z, w, h, d, col) {
    K.box(col || C.wood, w, h, d, x, y + h / 2, z, 'plain');
    for (const s of [-1, 1]) for (const t of [-1, 1]) K.box(C.iron, 0.06, h + 0.02, 0.06, x + s * (w / 2 - 0.02), y + h / 2, z + t * (d / 2 - 0.02), 'plain');
    K.box(C.iron, w + 0.03, 0.06, d + 0.03, x, y + h * 0.5, z, 'plain');
  }
  function rail(K, C, a, b, h = 1.05) {
    const n = Math.max(1, Math.round(Math.hypot(...sub(b, a)) / 1.8));
    for (let i = 0; i <= n; i++) { const p = mix(a, b, i / n); K.bar(C.yellow, p, add(p, UP, h), 0.06); }
    K.bar(C.yellow, add(a, UP, h), add(b, UP, h), 0.06);
    K.bar(C.yellow, add(a, UP, h / 2), add(b, UP, h / 2), 0.045);
  }

  function repairYard(K, L, C, R, variant, marks) {
    const { w, d } = L, hw = w / 2, hd = d / 2, M = L.mats;
    const cx = hw * 0.8, cz = hd * 0.7, gy = BASE + 7, glen = d * 0.75, floor = BASE + 0.2;
    const hut = { x: -hw * 0.5, z: -hd * 0.6 };

    // Deck: cast concrete with steel running strips either side of a grated pit.
    const dw = w * 0.8, dd = d * 0.8;
    K.box(C.pale, dw, 0.2, dd, 0, BASE + 0.1, 0);
    for (const s of [-1, 1]) for (let k = 0; k < 6; k++) K.hexa(C.iron, [s * 2.1, floor + 0.015, -5 + k * 2], [0.75, 0, 0], [0, 0.015, 0], [0, 0, 0.97], 'box', 8);
    // Hazard edging at both mouths.
    for (const s of [-1, 1]) for (let i = 0; i < 12; i++) K.box(i % 2 ? C.tyre : C.yellow, 1.0, 0.03, 0.35, -5.5 + i, floor + 0.01, s * (dd / 2 - 0.3), 'plain');
    // Inspection pit between wheel guides.
    K.box(C.dark, 1.6, 0.03, 9, 0, floor + 0.005, 0, 'plain');
    for (let z = -4.3; z <= 4.3; z += 0.45) K.box(C.galv, 1.6, 0.03, 0.08, 0, floor + 0.025, z, 'plain');
    for (const s of [-1, 1]) {
      K.box(C.yellow, 0.18, 0.14, 10, s * 1.0, floor + 0.07, 0, 'plain');
      K.prism(C.yellow, [[s * 2.1 - 0.5, floor + 0.03, -3.4], [s * 2.1 - 0.5, floor + 0.03, -2.9], [s * 2.1 - 0.5, floor + 0.3, -3.4]], [1.0, 0, 0]);
    }

    // Columns: plinths, capitals and knee braces.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * cx, z = sz * cz;
      const sq = (h, y) => [[x - h, y, z - h], [x + h, y, z - h], [x + h, y, z + h], [x - h, y, z + h]];
      loft(K, C.wall2, [sq(0.85, BASE), sq(0.85, BASE + 0.7), sq(0.55, BASE + 1.0)], 0, 'box');
      loft(K, C.stone, [sq(0.5, gy - 1.2), [[x - 0.7, gy - 0.8, z - 1.0], [x + 0.7, gy - 0.8, z - 1.0], [x + 0.7, gy - 0.8, z + 1.0], [x - 0.7, gy - 0.8, z + 1.0] ],
        [[x - 0.7, gy - 0.55, z - 1.0], [x + 0.7, gy - 0.55, z - 1.0], [x + 0.7, gy - 0.55, z + 1.0], [x - 0.7, gy - 0.55, z + 1.0]]], 2);
      K.box(C.iron, 1.3, 0.06, 1.8, x, gy - 0.53, z, 'plain');
      K.bar(C.clad, [x, gy - 2.1, z - sz * 0.5], [x, gy - 0.55, z - sz * 2.3], 0.3, 0.3, [1, 0, 0]);
      K.box(C.iron, 0.5, 0.5, 0.1, x, gy - 2.1, z - sz * 0.54, 'plain');
      // Bumper guard on the inner corner.
      K.box(C.yellow, 0.12, 1.2, 1.1, x - sx * 0.56, BASE + 1.6, z, 'plain');
    }
    // Runway girders.
    for (const sx of [-1, 1]) {
      const x = sx * cx;
      girder(K, C.clad, false, glen, 1.1, 0.9, x, gy, 0, 0.1, 0.12);
      for (let z = -glen / 2 + 0.05; z <= glen / 2; z += glen / 12) K.box(C.clad, 0.8, 0.92, 0.06, x, gy, Math.min(z, glen / 2 - 0.05), 'plain');
      K.box(C.galv, 0.14, 0.12, glen, x, gy + 0.61, 0, 'plain');
      for (const s of [-1, 1]) K.box(C.red, 0.5, 0.45, 0.3, x, gy + 0.78, s * (glen / 2 - 0.4), 'plain');
      // Walkway outside the girder.
      const wx = x + sx * 1.05, wy = gy - 0.45;
      K.box(C.iron, 1.1, 0.08, glen, wx, wy, 0, 'plain');
      for (let z = -glen / 2 + 0.5; z < glen / 2; z += 2.8) K.bar(C.iron, [x + sx * 0.1, gy - 0.5, z], [wx + sx * 0.5, wy - 0.05, z], 0.1);
      rail(K, C, [wx + sx * 0.52, wy, -glen / 2], [wx + sx * 0.52, wy, glen / 2]);
      // A middle stanchion and cross bracing carry the span.
      K.box(C.wall2, 1.1, 0.6, 1.1, x, BASE + 0.3, 0);
      const sh = gy - 0.55 - (BASE + 0.6), sm = BASE + 0.6 + sh / 2;
      for (const k of [-0.26, 0.26]) K.box(C.clad, 0.6, sh, 0.08, x, sm, k, 'plain');
      K.box(C.clad, 0.1, sh, 0.5, x, sm, 0, 'plain');
      for (const k of [-1, 1]) K.bar(C.clad, [x, gy - 2.1, k * 0.3], [x, gy - 0.55, k * 2.0], 0.26, 0.26, [1, 0, 0]);
    }
    // Access ladder up the outside of one column.
    {
      const sx = marks.some((m) => m.n[0] > 0.7 && m.p[2] < 0) ? 1 : -1;
      const W = H.wallFrame(K, cx, sx * cz, 0.5, 0.5, 2);
      H.ladder(K, W, C, 0, BASE + 1.0, gy + 0.6, 1.15);
    }
    // Floodlights on short masts over the outer corners, clear of the crane.
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * (cx + 1.3), z = sz * (glen / 2 - 0.8), y = gy + 2.2;
      K.bar(C.iron, [x, gy - 0.45, z], [x, y, z], 0.14);
      K.box(C.iron, 0.12, 0.12, 1.3, x, y, z, 'plain');
      for (const k of [-0.4, 0.4]) {
        K.box(C.iron, 0.3, 0.4, 0.55, x - sx * 0.15, y + 0.1, z + k, 'plain');
        K.box(C.cream, 0.03, 0.3, 0.45, x - sx * 0.31, y + 0.1, z + k, 'plain');
      }
    }

    // Workshop hut.
    {
      const { x, z } = hut, h = 1.5, top = BASE + 2.5;
      K.box(C.wall2, 3.3, 0.5, 3.3, x, BASE + 0.25, z);
      K.prism(C.clad2, [[x - 1.9, top + 0.05, z - 1.9], [x - 1.9, top + 0.05, z + 1.9], [x - 1.9, top + 0.17, z + 1.9], [x - 1.9, top + 0.6, z - 1.9]], [3.8, 0, 0]);
      K.prism(C.clad, [[x - 1.5, top - 0.05, z - 1.5], [x - 1.5, top - 0.05, z + 1.5], [x - 1.5, top + 0.12, z + 1.5], [x - 1.5, top + 0.5, z - 1.5]], [3, 0, 0]);
      for (const a of [-1, 1]) for (const b of [-1, 1]) K.box(C.iron, 0.14, 2.5, 0.14, x + a * h, BASE + 1.25, z + b * h, 'plain');
      const fr = (f) => H.wallFrame(K, x, z, h, h, f);
      const W0 = fr(0);
      W0.box(C.dark, -0.6, BASE + 1.2, 1.1, 2.0, 0, 0.04);
      W0.box(C.leaf, -0.6, BASE + 1.18, 0.95, 1.9, 0.04, 0.08);
      W0.box(C.galv, -0.25, BASE + 1.2, 0.05, 0.2, 0.08, 0.14);
      W0.box(C.dark, 0.75, BASE + 1.65, 1.0, 0.8, 0, 0.04);
      K.pane(C.glass, W0.at(0.75, BASE + 1.65, 0.06), W0.n, 0.9, 0.7);
      W0.box(C.galv, 0.75, BASE + 1.22, 1.1, 0.06, 0, 0.16);
      for (const f of [1, 2]) {
        const W = fr(f);
        W.box(C.dark, 0, BASE + 1.65, 1.8, 0.8, 0, 0.04);
        K.pane(C.glass, W.at(0, BASE + 1.65, 0.06), W.n, 1.7, 0.7);
        W.solid(C.iron, 0, BASE + 1.65, 0.05, 0.7, 0.05, 0.1);
        W.run(C.clad2, -1.1, 1.1, [[0, BASE + 2.3], [0.6, BASE + 2.1], [0.6, BASE + 2.05], [0, BASE + 2.25]]);
      }
      const W3 = fr(3);
      H.louvre(W3, C, -0.6, BASE + 1.7, 1.0, 0.7, 0.04);
      H.cabinet(W3, C, 0.75, BASE + 1.4, 0.7, 0.9, C.olive, 0);
      turn(K, C.iron, [x + 0.9, top + 0.3, z - 0.8], UP, [[0.14, 0], [0.14, 1.3], [0.3, 1.4], [0.3, 1.45], [0, 1.65]], 10);
    }

    // Lean-to stores under the left runway: racks of spares.
    const lx = -cx + 2.2;
    {
      const z0 = -3.6, z1 = 4.6;
      for (let z = z0; z <= z1 + 0.01; z += (z1 - z0) / 4) for (const x of [lx - 0.6, lx + 0.6]) K.box(C.blue, 0.1, 2.8, 0.1, x, floor + 1.4, z, 'plain');
      for (const y of [0.15, 1.15, 2.15]) for (const x of [lx - 0.6, lx + 0.6]) K.box(C.yellow, 0.08, 0.14, z1 - z0, x, floor + y, (z0 + z1) / 2, 'plain');
      for (const y of [0.15, 1.15, 2.15]) K.box(C.wood, 1.2, 0.04, z1 - z0, lx, floor + y + 0.08, (z0 + z1) / 2, 'plain');
      for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) {
        const z = z0 + (i + 0.5) * ((z1 - z0) / 4), y = floor + 0.25 + k;
        const r = R();
        if (r < 0.4) { crate(K, C, lx, y, z - 0.45, 0.9, 0.7, 0.8); crate(K, C, lx, y, z + 0.45, 0.8, 0.55, 0.7, C.olive); }
        else if (r < 0.7) for (let j = 0; j < 3; j++) turn(K, C.tyre, [lx, y + j * 0.24, z], UP, [[0.25, 0], [0.42, 0], [0.45, 0.05], [0.45, 0.19], [0.42, 0.24], [0.25, 0.24]], 12);
        else for (let j = 0; j < 4; j++) K.box(j % 2 ? C.rust : C.steel, 1.0, 0.1, 1.6, lx, y + 0.06 + j * 0.12, z, 'plain');
      }
    }
    {
      // Lean-to roof over the racks, hung off the runway columns.
      const z0 = -4.2, z1 = 6.3, xa = -cx - 0.3, xb = -cx + 4.2, ya = BASE + 4.4, yb = BASE + 3.7;
      K.prism(C.clad2, [[xa, ya, z0], [xb, yb, z0], [xb, yb + 0.1, z0], [xa, ya + 0.1, z0]], [0, 0, z1 - z0]);
      for (let z = z0 + 0.2; z <= z1; z += (z1 - z0 - 0.4) / 5) {
        K.bar(C.iron, [xa, ya - 0.08, z], [xb, yb - 0.08, z], 0.1, 0.16, [0, 0, 1]);
        K.box(C.clad, 0.16, yb - floor, 0.16, xb - 0.2, (yb + floor) / 2 - 0.05, z, 'plain');
      }
      K.box(C.clad, 0.08, 0.35, z1 - z0, xb, yb - 0.05, (z0 + z1) / 2, 'plain');
      K.box(C.clad, 0.2, 0.25, z1 - z0, xa + 0.1, ya - 0.2, (z0 + z1) / 2, 'plain');
      // Back sheeting.
      K.box(C.clad, 0.08, 3.7, z1 - z0 - 0.6, -cx + 0.4, BASE + 0.6 + 1.85, (z0 + z1) / 2);
      K.box(C.wall2, 0.3, 0.6, z1 - z0 - 0.6, -cx + 0.4, BASE + 0.3, (z0 + z1) / 2);
    }
    // Right side: fuel tank on saddles, compressor, workbench.
    const rx = cx - 2.4;
    {
      const tz = variant === 1 ? -2.5 : 2.5, tr = 1.1, ty = floor + 0.7 + tr;
      turn(K, C.cream, [rx, ty, tz - 2.6], [0, 0, 1], [[0, -0.4], [0.7, -0.25], [tr, 0], [tr, 5.2], [0.7, 5.45], [0, 5.6]], 20);
      for (const k of [-1.6, 1.6]) {
        K.box(C.wall2, 2.0, 0.9, 0.4, rx, floor + 0.45, tz + k);
        turn(K, C.iron, [rx, ty, tz + k - 0.06], [0, 0, 1], [[tr + 0.03, 0], [tr + 0.03, 0.12]], 20);
      }
      turn(K, C.red, [rx, ty, tz - 0.4], [0, 0, 1], [[tr + 0.015, 0], [tr + 0.015, 0.8]], 20);
      turn(K, C.iron, [rx, ty + tr - 0.05, tz + 1.2], UP, [[0.3, 0], [0.3, 0.2], [0.36, 0.2], [0.36, 0.26], [0, 0.28]], 12);
      K.pipe(C.galv, [[rx - 0.9, ty - 0.6, tz], [rx - 1.6, ty - 0.6, tz], [rx - 1.6, floor + 1.0, tz]], 0.07);
      K.box(C.red, 0.6, 1.5, 0.8, rx - 1.7, floor + 0.75, tz, 'plain');
      K.box(C.dark, 0.04, 0.35, 0.5, rx - 2.01, floor + 1.15, tz, 'plain');
      K.box(C.cream, 0.04, 0.2, 0.3, rx - 2.03, floor + 1.17, tz, 'plain');

      const bz = -tz * 1.36;
      // Workbench with a vice and a tool board.
      K.box(C.wood, 1.0, 0.1, 3.2, rx + 0.6, floor + 0.95, bz, 'plain');
      for (const a of [-0.4, 0.4]) for (const b of [-1.5, 1.5]) K.box(C.iron, 0.08, 0.95, 0.08, rx + 0.6 + a, floor + 0.47, bz + b, 'plain');
      K.box(C.red, 0.8, 0.7, 1.0, rx + 0.6, floor + 0.5, bz - 0.9, 'plain');
      K.box(C.grey, 0.06, 1.2, 3.2, rx + 1.1, floor + 1.6, bz, 'plain');
      for (let i = 0; i < 8; i++) K.box(i % 3 ? C.iron : C.red, 0.05, 0.3 + (i % 3) * 0.15, 0.08, rx + 1.05, floor + 1.7, bz - 1.3 + i * 0.37, 'plain');
      K.box(C.blue, 0.25, 0.25, 0.35, rx + 0.3, floor + 1.12, bz + 1.0, 'plain');
    }
    {
      // Compressor.
      const z = variant === 1 ? 5.9 : -5.9;
      turn(K, C.green, [rx - 0.9, floor + 0.6, z], [1, 0, 0], [[0, -0.15], [0.3, -0.08], [0.4, 0.05], [0.4, 1.75], [0.3, 1.88], [0, 1.95]], 14);
      for (const a of [-0.5, 0.5]) K.box(C.iron, 0.1, 0.3, 0.6, rx + a, floor + 0.15, z, 'plain');
      K.box(C.iron, 0.5, 0.45, 0.45, rx - 0.3, floor + 1.2, z, 'plain');
      K.cyl(C.grey, [rx + 0.1, floor + 1.2, z], [rx + 0.6, floor + 1.2, z], 0.2, 0.2, 10);
    }
    // Drums, gas bottles and a spare engine on a pallet.
    {
      const cols = [C.rust, C.green, C.blue, C.grey];
      for (let i = 0; i < 5; i++) drum(K, cols[Math.floor(R() * 4)], lx - 0.5 + (i % 3) * 0.66, floor, 5.6 + Math.floor(i / 3) * 0.66);
      // Gas bottles in a rack.
      const gz = variant === 1 ? 1.05 : -1.05;
      for (let i = 0; i < 4; i++) {
        const z = gz, x = rx - 0.6 + i * 0.38;
        K.lathe(i % 2 ? C.green : C.rust, x, floor, z, [[0.15, 0], [0.15, 1.3], [0.11, 1.41], [0.05, 1.47]], 8);
        K.cyl(C.galv, [x, floor + 1.45, z], [x, floor + 1.6, z], 0.045, 0.045, 6, 2);
      }
      K.box(C.iron, 1.6, 0.06, 0.06, rx, floor + 1.0, gz + 0.2, 'plain');
      for (const a of [-0.8, 0.8]) K.box(C.iron, 0.06, 1.2, 0.06, rx + a, floor + 0.6, gz + 0.2, 'plain');
    }
    // Engine block waiting on a pallet, and stacked track.
    {
      const ex = variant === 2 ? 5.6 : -6.2, ez = variant === 2 ? -4.8 : 4.2;
      K.box(C.wood, 2.2, 0.16, 1.6, ex, floor + 0.08, ez, 'plain');
      K.box(C.olive, 1.7, 0.7, 0.9, ex, floor + 0.55, ez, 'plain');
      for (const s of [-1, 1]) {
        cbox(K, C.grey, [ex, floor + 1.05, ez + s * 0.32], [0.8, 0, 0], [0, 0.2, s * 0.12], [0, -s * 0.12, 0.2], 0.04);
        K.cyl(C.rust, [ex - 0.8, floor + 0.95, ez + s * 0.62], [ex + 0.8, floor + 0.95, ez + s * 0.62], 0.08, 0.08, 8);
      }
      K.cyl(C.iron, [ex + 0.85, floor + 0.6, ez], [ex + 1.0, floor + 0.6, ez], 0.4, 0.4, 14);
      const tx = variant === 2 ? -6.2 : 5.8, tz = variant === 2 ? 4.4 : 4.6;
      for (let i = 0; i < 7; i++) K.box(i % 2 ? C.iron : C.gun, 0.9, 0.1, 1.8, tx + (i % 2) * 0.05, floor + 0.06 + i * 0.12, tz, 'plain');
      crate(K, C, tx, floor, variant === 2 ? 1.2 : -4.6, 1.2, 1.0, 1.2, C.olive);
      crate(K, C, tx + 0.1, floor + 1.0, variant === 2 ? 1.2 : -4.6, 0.9, 0.7, 0.9);
    }
    // Bollards at the mouths.
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const x = s * (w * 0.2 + 0.6), z = t * (hd - 1.0);
      K.cyl(C.yellow, [x, BASE, z], [x, BASE + 1.1, z], 0.16, 0.16, 10, 0);
      K.cyl(C.iron, [x, BASE + 0.7, z], [x, BASE + 0.85, z], 0.165, 0.165, 10, 0);
      K.lathe(C.yellow, x, BASE + 1.1, z, [[0.16, 0], [0.12, 0.08], [0, 0.11]], 10);
    }
    return {
      cut: (o) => (o.material === M.clad ? partsOf(o.geometry, (lo, hi) => lo[1] > BASE + 5 || hi[1] < BASE + 0.5) : null),
      jib: { lift: BASE + 7.4, make: (J) => bridge(J, C, L), part: (J, part) => bridge(J, C, L, part) },
    };
  }

  /** Overhead travelling crane. Its pivot is 0.4 m above the runway girders' middle. */
  /** `part` draws only the 'bridge', the 'trolley' about x = 0 or the 'hook' about y = 0, for js/fp/machinery.js. */
  function bridge(K, C, L, part) {
    const cx = (L.w / 2) * 0.8, railY = 0.55 + 0.12 - 0.4; // top of the rail
    const top = railY + 0.8, bot = railY + 0.0;
    if (part === 'trolley' || part === 'hook') return hoist(K, C, 0, top, part === 'hook' ? 0 : -3.6, part);
    for (const s of [-1, 1]) {
      const x = s * cx;
      abox(K, C.yellow, 0.6, 0.5, 2.8, x, railY + 0.4, 0, 0.05);
      for (const k of [-1, 1]) {
        K.cyl(C.iron, [x - 0.12, railY + 0.2, k * 1.0], [x + 0.12, railY + 0.2, k * 1.0], 0.22, 0.22, 12);
        K.cyl(C.tyre, [x, railY + 0.4, k * 1.4], [x, railY + 0.4, k * 1.6], 0.12, 0.12, 8);
      }
      K.cyl(C.grey, [x - s * 0.3, railY + 0.4, 1.0], [x - s * 0.8, railY + 0.4, 1.0], 0.16, 0.16, 10);
    }
    // Twin box girders, tapered at the ends.
    for (const z of [-0.75, 0.75]) {
      const sec = (x, b) => [[x, b, z - 0.3], [x, b, z + 0.3], [x, top, z + 0.3], [x, top, z - 0.3]];
      loft(K, C.yellow, [sec(-cx, railY + 0.5), sec(-cx + 2.5, bot - 0.2), sec(cx - 2.5, bot - 0.2), sec(cx, railY + 0.5)], 3);
      K.box(C.galv, 2 * cx - 1, 0.08, 0.12, 0, top + 0.04, z, 'plain');
      for (let x = -cx + 3; x <= cx - 3; x += 2) K.box(C.yellow, 0.06, top - bot + 0.1, 0.68, x, (top + bot) / 2 - 0.1, z, 'plain');
    }
    // Hazard chevrons mid-span.
    for (let i = 0; i < 8; i++) for (const s of [-1, 1]) {
      const x = -6 + i * 0.4, z = s * 1.06;
      K.strip(C.tyre, [x, bot - 0.1, z], [x + 0.2, bot - 0.1, z], [x + 0.5, bot + 0.5, z], [x + 0.3, bot + 0.5, z], [0, 0, s]);
    }
    // Walkway and rail.
    K.box(C.iron, 2 * cx - 2, 0.06, 0.7, 0, bot + 0.1, 1.45, 'plain');
    rail(K, C, [-cx + 1.2, bot + 0.1, 1.78], [cx - 1.2, bot + 0.1, 1.78], 0.9);
    if (!part) hoist(K, C, L.w * 0.1, top, -3.6);
    // Driver's cab slung near one end.
    const kx = -cx + 3.2, ky = bot - 1.3;
    for (const a of [-0.7, 0.7]) K.bar(C.iron, [kx + a, bot - 0.2, 0.75], [kx + a, ky + 0.9, 0.75], 0.1);
    abox(K, C.cream, 1.8, 0.9, 1.7, kx, ky - 0.5, 0.4, 0.05);
    K.box(C.dark, 1.7, 0.85, 1.6, kx, ky + 0.37, 0.4, 'plain');
    abox(K, C.cream, 1.95, 0.14, 1.85, kx, ky + 0.86, 0.4, 0.04);
    for (const a of [-0.85, 0, 0.85]) for (const b of [-0.8, 0.8]) K.box(C.cream, 0.08, 0.9, 0.08, kx + a, ky + 0.37, 0.4 + b, 'plain');
  }

  function hoist(K, C, tx, top, by, part) {
    // Trolley with hoist drum.
    if (part !== 'hook') {
    abox(K, C.iron, 2.2, 0.25, 2.0, tx, top + 0.2, 0, 0.04);
    turn(K, C.galv, [tx - 0.7, top + 0.6, 0], [1, 0, 0], [[0, 0], [0.4, 0], [0.4, 0.05], [0.32, 0.05], [0.32, 1.35], [0.4, 1.35], [0.4, 1.4], [0, 1.4]], 14);
    abox(K, C.red, 0.6, 0.6, 0.7, tx + 1.0, top + 0.6, 0.3, 0.05);
    K.cyl(C.grey, [tx + 1.0, top + 0.6, -0.1], [tx + 1.0, top + 0.6, -0.8], 0.22, 0.22, 10);
    }
    // Falls, block and hook.
    if (!part) for (const a of [-0.3, 0.3]) for (const b of [-0.12, 0.12]) K.bar(C.iron, [tx + a, top + 0.4, b], [tx + a * 0.6, by + 0.2, b], 0.04);
    if (part === 'trolley') return;
    abox(K, C.yellow, 0.8, 0.7, 0.4, tx, by, 0, 0.08);
    for (const s of [-1, 1]) K.strip(C.tyre, [tx - 0.3, by - 0.2, s * 0.205], [tx - 0.1, by - 0.2, s * 0.205], [tx + 0.3, by + 0.2, s * 0.205], [tx + 0.1, by + 0.2, s * 0.205], [0, 0, s]);
    K.cyl(C.iron, [tx, by - 0.35, 0], [tx, by - 0.6, 0], 0.08, 0.08, 8);
    let prev = [tx, by - 0.6, 0];
    for (let i = 1; i <= 7; i++) {
      const a = Math.PI * 0.5 + (i / 7) * Math.PI * 1.5, p = [tx + 0.2 + Math.cos(a) * 0.2, by - 0.8 + Math.sin(a) * 0.2, 0];
      K.cyl(C.iron, prev, p, 0.07, 0.07 - i * 0.004, 6, 0); prev = p;
    }
  }

  const KINDS = { gunTurret: emplacement, longRangeTower: emplacement, wall: rampart, repairYard };

  D.FPWorks = {
    has: (type) => !!KINDS[type],
    dress(kit, K, L, C, R, variant, marks, far) {
      H = kit; ({ THREE, sub, add, cross, dot, unit } = kit);
      coarse = false;
      try { return KINDS[L.type](K, L, paints(L, C), R, variant, marks, far); } finally { coarse = false; }
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
