/* global Dune2 */
/**
 * Engineered parts on the light vehicles of the tank view: trussed trench tails, framed
 * and riveted cabs, vision slits, hatches, grilles, exhaust leads and stowage. The near
 * meshes of a model are given richer copies of their geometry, so no mesh, material or
 * shader is added. Only the copy of the model shown in the tank view wears them; the
 * shared model that flight, the command view and the inset draw stays as it was.
 * D.FPLightKit.off = true or ?lightkit=0 restores the plain parts. A model that cannot
 * be rebuilt keeps them too.
 * Rivets and small fittings thin out with distance, and only the nearest vehicles wear all of them.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2, UP = [0, 1, 0];
  const stats = { built: 0, failed: 0, ahead: 0, late: 0, ms: 0, longest: 0, worn: 0, full: 0, models: {} };
  let off = false;
  try { if (global.location && /[?&]lightkit=0\b/.test(global.location.search || '')) off = true; } catch (e) { /* on */ }

  let dice = 252;
  const rnd = () => ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0) / 4294967296);
  /** Run with dice of our own, leaving Math.random as it was. */
  function own(fn) {
    const r = Math.random;
    Math.random = rnd;
    try { return fn(); } finally { Math.random = r; }
  }
  const now = () => (global.performance ? performance.now() : Date.now());
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  let K = null;
  const kit = () => (K = D.FPOwnHull && D.FPOwnHull.kit) || null;

  // ---------- parts ----------
  const SQUARE = [[0.71, 0.71], [-0.71, 0.71], [-0.71, -0.71], [0.71, -0.71]];
  const RIVET = 4; // triangles of one rivet
  /** The same shapes in fewer triangles: many light vehicles stand in one view. */
  function lean(S) {
    const P = K.Sink.prototype;
    S.plate = function (cx, cy, w, h, z0, z1, o) {
      o = o || {};
      const hw = w / 2, hh = h / 2, narrow = Math.min(w, h) < 0.14;
      const b = Math.min(o.b != null ? o.b : 0.012, (z1 - z0) * 0.8, hw * 0.5, hh * 0.5);
      const r = Math.max(o.r != null ? o.r : b * 1.5, b * 1.1), O = [];
      const square = r < 0.045 || narrow;
      for (let k = 0; k < 4; k++) {
        const sx = k === 0 || k === 3 ? 1 : -1, sy = k < 2 ? 1 : -1;
        if (square) { O.push([cx + sx * hw, cy + sy * hh, sx * 0.707, sy * 0.707, sx, sy]); continue; }
        for (let s = 0; s < 2; s++) {
          const a = ((k + s) / 2) * Math.PI, nx = Math.cos(a), ny = Math.sin(a);
          O.push([cx + sx * (hw - r) + nx * r, cy + sy * (hh - r) + ny * r, nx, ny, nx, ny]);
        }
      }
      const foot = Math.max(0.72, o.foot != null ? o.foot : 0.72), top = o.s || 1, n = O.length;
      const zb = Math.max(z0, -0.012), high = z1 - zb;
      // A thin plate has one sloped edge. A flush one has none.
      const flush = o.plain && high < 0.02, one = !flush && (high < 0.055 || o.one);
      const in1 = flush ? 0 : one ? Math.min(Math.max(b, high * 0.6), hw * 0.4, hh * 0.4) : b;
      const cap = O.map((q) => {
        const x = q[0] - q[4] * in1 - cx, y = q[1] - q[5] * in1 - cy;
        return { p: [cx + x, cy + y, z1], n: [0, 0, 1], s: top, e: o.plain || narrow ? null : [x + hw + 0.01, hw - x + 0.01, y + hh + 0.01, hh - y + 0.01] };
      });
      for (let i = 0; i < n && !flush; i++) {
        const j = (i + 1) % n, A = O[i], B = O[j];
        const nx = B[1] - A[1], ny = A[0] - B[0], l = Math.hypot(nx, ny) || 1, ex = nx / l, ey = ny / l;
        const sa = square ? [ex, ey] : [A[2], A[3]], sb = square ? [ex, ey] : [B[2], B[3]];
        const c = (q, s, z, sh) => ({ p: [q[0], q[1], z], n: [s[0], s[1], 0], s: sh });
        const e = (s) => [s[0] * 0.65, s[1] * 0.65, 0.76];
        const zm = one ? zb : z1 - in1;
        if (!one) this.quad(c(A, sa, zb, foot), c(B, sb, zb, foot), c(B, sb, zm, top), c(A, sa, zm, top));
        this.quad({ p: [A[0], A[1], zm], n: e(sa), s: one ? foot : top }, { p: [B[0], B[1], zm], n: e(sb), s: one ? foot : top },
          { p: cap[j].p, n: e(sb), s: top }, { p: cap[i].p, n: e(sa), s: top });
      }
      for (let i = 1; i < n - 1; i++) this.tri(cap[0], cap[i], cap[i + 1]);
      if (o.under) for (let i = 1; i < n - 1; i++) {
        const c = (q) => ({ p: [q[0], q[1], zb], n: [0, 0, -1], s: foot });
        this.tri(c(O[0]), c(O[i]), c(O[i + 1]));
      }
      return this;
    };
    /** Prism with soft edges, without the face that lies on the plate or the ends that are buried. */
    S.sweep = function (prof, x0, x1, o) {
      o = o || {};
      let cy = 0, cz = 0;
      for (const q of prof) (cy += q[0] / prof.length), (cz += q[1] / prof.length);
      const n = prof.length, N = [];
      for (let i = 0; i < n; i++) {
        const a = prof[i], b = prof[(i + 1) % n];
        let nn = K.norm([0, b[1] - a[1], a[0] - b[0]]);
        if (nn[1] * ((a[0] + b[0]) / 2 - cy) + nn[2] * ((a[1] + b[1]) / 2 - cz) < 0) nn = [0, -nn[1], -nn[2]];
        N.push(nn);
      }
      const soft = (a, b) => K.norm([0, a[1] * 0.65 + b[1] * 0.35, a[2] * 0.65 + b[2] * 0.35]);
      const last = o.closed ? n : n - 1;
      for (let i = 0; i < last; i++) {
        const j = (i + 1) % n, a = prof[i], b = prof[j], na = soft(N[i], N[(i + n - 1) % n]), nb = soft(N[i], N[j]);
        const c = (q, x, nn) => ({ p: [x, q[0], q[1]], n: nn, s: 1 - (1 - (q[2] == null ? 1 : q[2])) * 0.6 });
        this.quad(c(a, x0, na), c(a, x1, na), c(b, x1, nb), c(b, x0, nb));
      }
      if (o.caps !== false) for (const [x, s] of [[x0, -1], [x1, 1]]) {
        if (o.caps === 1 && s < 0) continue;
        const c = (q) => ({ p: [x, q[0], q[1]], n: [s, 0, 0], s: 0.88 });
        for (let i = 1; i < n - 1; i++) this.tri(c(prof[0]), c(prof[i]), c(prof[i + 1]));
      }
      return this;
    };
    S.turn = function (at, dir, pts, seg, o) {
      let R = 0;
      for (const q of pts) R = Math.max(R, q[0]);
      const most = R < 0.05 ? 4 : R < 0.12 ? 6 : R < 0.2 ? 8 : R < 0.45 ? 12 : 16;
      let Q = pts;
      if (R < 0.05 && pts.length > 4) Q = [pts[0], pts[1], pts[pts.length - 2], pts[pts.length - 1]];
      else if (pts.length > 4) {
        Q = [pts[0]];
        for (let i = 1; i < pts.length - 1; i++) {
          const a = Q[Q.length - 1], b = pts[i], c = pts[i + 1];
          const near = Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.025 || Math.hypot(c[0] - b[0], c[1] - b[1]) < 0.025;
          const col = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 0.003;
          if (near && col && b[0] > 0) continue;
          Q.push(b);
        }
        Q.push(pts[pts.length - 1]);
      }
      // The underside of a drum on a plate is hidden.
      if (dir[2] === 1 && Q[0][0] === 0 && Q.length > 2) Q = Q.slice(1);
      Q = Q.map((q) => [q[0], q[1], 1 - (1 - (q[2] == null ? 1 : q[2])) * 0.7]);
      return P.turn.call(this, at, dir, Q, Math.min(seg, most), Object.assign({ soft: 0.4 }, o));
    };
    S.tube = function (pts, r, R, seg, o) {
      let Q = pts;
      if (R > 0 && pts.length > 2) {
        Q = [pts[0]];
        for (let i = 1; i < pts.length - 1; i++) {
          const a = K.sub(pts[i - 1], pts[i]), b = K.sub(pts[i + 1], pts[i]);
          const la = Math.hypot(...a) || 1, lb = Math.hypot(...b) || 1, k = Math.min(R, la * 0.48, lb * 0.48) * 0.6;
          if (r < 0.03) Q.push(K.add(pts[i], K.add(a, b, la / lb), (k * 0.4) / la));
          else Q.push(K.add(pts[i], a, k / la), K.add(pts[i], b, k / lb));
        }
        Q.push(pts[pts.length - 1]);
      }
      return P.tube.call(this, Q, Math.max(r, 0.024), 0, Math.min(seg || 8, r < 0.035 ? 4 : 5), o);
    };
    S.rivet = function (x, y, z, r) {
      r = Math.max(0.024, (r || 0.02) * 1.25);
      const w = this.world([x, y, z]);
      for (const q of this.heads) if (Math.abs(q[0] - w[0]) < 0.09 && Math.abs(q[1] - w[1]) < 0.09 && Math.abs(q[2] - w[2]) < 0.09) return this;
      this.heads.push(w);
      const top = { p: [x, y, z + r * 0.45], n: [0, 0, 1], s: 1.03 }, n0 = this.n;
      for (let i = 0; i < RIVET; i++) {
        const a = SQUARE[i], b = SQUARE[(i + 1) % RIVET];
        this.tri({ p: [x + a[0] * r * 1.1, y + a[1] * r * 1.1, z - r * 0.05], n: [a[0] * 0.45, a[1] * 0.45, 0.89], s: 0.93 }, { p: [x + b[0] * r * 1.1, y + b[1] * r * 1.1, z - r * 0.05], n: [b[0] * 0.45, b[1] * 0.45, 0.89], s: 0.93 }, top);
      }
      for (let i = n0 / 3; i < this.n / 3; i++) this.kind[i] = 2;
      this.kind[n0 / 3] = 3;
      return this;
    };
    S.bolt = function (x, y, z, r) { return this.rivet(x, y, z, r * 1.1); };
    S.sheet = function (ni, nj, at, inside, ring) {
      const a = Math.min(ni, ni < 4 ? 2 : ni < 8 ? 3 : 5), b = Math.min(nj, 6), I = (i) => Math.round((i * ni) / a);
      return P.sheet.call(this, a, b, (i, j) => at(I(i), (j * nj) / b), (i) => inside(I(i)), ring);
    };
    S.kind = []; S.tier = []; S.piece = []; S.heads = [];
    return S;
  }

  // ---------- what is drawn from how far ----------
  // 0 casts a shadow, 1 is always drawn, 2 is drawn up to the middle distance, 3 up close.
  const TIER = {
    tail: 0, roll: 0, bin: 0, lead: 0, lid: 0, guard: 0,
    slit: 1, chute: 1, vent: 1, grille: 1, band: 1, hatch: 1, door: 1, frame: 1, beam: 1, joint: 1,
    strap: 2, seams: 2, spares: 2, cover: 2, boss: 2, socket: 2, shovel: 2,
    pistol: 3, hinge: 3, handle: 3, shackle: 3, eye: 3, gusset: 3, rung: 3, flange: 3,
  };
  /** Mark the triangles made since n0, unless a part inside marked them already. */
  function mark(S, n0, tier) {
    const id = ++S.pieces;
    for (let t = n0; t < S.n / 3; t++) if (S.tier[t] === undefined) { S.tier[t] = tier; S.piece[t] = id; }
  }
  const scatter = (list) => list.map((q, i) => [((i + 1) * 0.618034) % 1, q]).sort((a, b) => a[0] - b[0]).map((q) => q[1]);
  /** Casters, then the core, then whole fittings and rivets in a scattered order. Returns where each ends. */
  function sort(S) {
    const n = S.n / 3, st = K.STRIDE * 3, out = new Float32Array(n * st), tiers = [[], [], [], []], heads = [];
    let o = 0;
    const put = (t) => { out.set(S.d.subarray(t * st, (t + 1) * st), o * st); o++; };
    const seen = new Map();
    for (let t = 0; t < n; t++) {
      if (S.kind[t] === 3) heads.push([t]);
      else if (S.kind[t] === 2) heads[heads.length - 1].push(t);
      else {
        const tier = S.tier[t] === undefined ? 1 : S.tier[t], id = tier < 2 ? -1 - tier : S.piece[t];
        if (!seen.has(id)) { const l = []; seen.set(id, l); tiers[tier].push(l); }
        seen.get(id).push(t);
      }
    }
    const ends = [], cuts = [];
    for (let i = 0; i < 4; i++) {
      const c = [o * 3];
      for (const l of i < 2 ? tiers[i] : scatter(tiers[i])) {
        const split = i > 1 && l.length > 60;
        l.forEach((t, j) => { put(t); if (split && j % 40 === 39 && j < l.length - 1) c.push(o * 3); });
        c.push(o * 3);
      }
      ends.push(o * 3);
      if (i > 1) cuts.push(c);
    }
    const c = [o * 3];
    for (const l of scatter(heads)) { for (const t of l) put(t); c.push(o * 3); }
    cuts.push(c);
    S.d = out;
    return { cast: ends[0], core: ends[1], mid: ends[2], flat: ends[3], cuts };
  }
  const casters = (S, F) => {
    S.pieces = 0;
    for (const k in TIER) {
      const f = F[k];
      if (!f) continue;
      F[k] = function () {
        const n0 = S.n / 3, r = f.apply(this, arguments);
        if (k === 'tail') for (let t = n0; t < S.n / 3; t++) {
          if (S.tier[t] !== 3) S.tier[t] = 0;
        }
        else if (k === 'frame') for (let t = n0; t < S.n / 3; t++) S.tier[t] = 2;
        mark(S, n0, TIER[k]);
        return r;
      };
    }
    return F;
  };

  function parts(S, F, low) {
    const { sub, add, cross, norm } = K;
    // Openings a little lighter than black, so that they do not sparkle in motion.
    const M = F.M, mix = (a, b, k) => a.clone().lerp(b, k);
    M.hole = Object.assign({}, M.hole, { c: mix(M.hole.c, M.trim.c, 0.16) });
    M.well = Object.assign({}, M.gap, { c: mix(M.gap.c, M.trim.c, 0.35) });
    M.gap = Object.assign({}, M.gap, { c: mix(M.gap.c, M.trim.c, 0.3) });
    const use = F.use;
    F.low = low;
    const row = F.row, strap = F.strap;
    F.row = (x0, y0, x1, y1, z, gap, r) => row(x0, y0, x1, y1, z, (gap || 0.16) * 1.7, r);
    F.strap = (x0, y0, x1, y1, w, o) => {
      const n0 = S.n / 3;
      strap(x0, y0, x1, y1, Math.max(0.09, (w || 0.1) * 1.1), Object.assign({}, o, { gap: ((o && o.gap) || 0.17) * 1.7 }));
      mark(S, n0, 2);
    };
    F.spares = (x, y, w, n) => {
      if (!F.clear(x, y, w, n * 0.2)) return;
      for (let i = 0; i < n; i++) {
        const v = y + (i - (n - 1) / 2) * 0.2, n0 = S.n / 3;
        use('gun', 1.3).plate(x, v, w, 0.17, 0, 0.06, { r: 0.02, b: 0.012, one: true });
        use('steel', 0.7).plate(x, v + 0.02, w * 0.9, 0.06, 0.055, 0.09, { r: 0.01, b: 0.01, one: true });
        mark(S, n0, 2);
      }
      use('gun', 1.1);
      for (const s of [-1, 1]) S.plate(x + s * w * 0.28, y, 0.05, n * 0.2 + 0.04, 0, 0.11, { r: 0.01, b: 0.01, one: true });
    };
    F.shackle = (x, y) => {
      if (!F.clear(x, y, 0.26, 0.24, 0)) return;
      use('trim').plate(x, y, 0.26, 0.22, -0.01, 0.025, { r: 0.03, b: 0.01 });
      use('gun', 1.2);
      for (const s of [-1, 1]) S.plate(x + s * 0.05, y, 0.05, 0.13, 0.02, 0.13, { r: 0.012, b: 0.012, one: true });
      use('steel', 1).turn([x, y, 0.1], [1, 0, 0], [[0, -0.1], [0.03, -0.1], [0.03, 0.1], [0, 0.1]], 4);
      use('gun', 1.3).tube([[x, y, 0.1], [x, y - 0.03, 0.19], [x, y - 0.12, 0.2], [x, y - 0.15, 0.13], [x, y - 0.05, 0.09]], 0.026, 0, 4);
    };
    F.boss = (x, y, r) => {
      use('trim', 1.05).turn([x, y, 0], [0, 0, 1], [[r + 0.05, -0.01, 0.7], [r + 0.04, 0.03, 1], [r, 0.035, 0.85], [r - 0.03, 0.08, 1.03], [r * 0.45, 0.09, 1]], 12);
      use('steel').turn([x, y, 0.08], [0, 0, 1], [[r * 0.48, 0], [r * 0.35, 0.05, 1.1], [0, 0.055, 1.1]], 8);
      for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU; S.bolt(x + Math.cos(a) * r * 0.72, y + Math.sin(a) * r * 0.72, 0.085, 0.016); }
    };
    F.hinge = (x, y, z, len) => {
      const s = Math.sign(len), l = Math.abs(len);
      use('gun', 1.2).plate(x + (s * l) / 2, y, l, 0.08, z - 0.005, 0.014 + z, { r: 0.02, b: 0.006 });
      use('steel', 0.7).turn([x, y, z + 0.012], [0, 1, 0], [[0, -0.075], [0.03, -0.075, 0.9], [0.03, 0.075, 0.9], [0, 0.075]], 4);
      S.rivet(x + s * l * 0.7, y, z + 0.014, 0.016);
    };
    F.joint = (cx, cy, w, h) => use('gap').plate(cx, cy, w + 0.03, h + 0.03, 0.004, 0.006, { r: 0.05, b: 0.002, plain: true });
    F.handle = (cx, cy, z, len, upright) => {
      use('steel', 0.7);
      const a = upright ? [0, len / 2] : [len / 2, 0];
      S.tube([[cx - a[0], cy - a[1], z - 0.005], [cx - a[0] * 0.8, cy - a[1] * 0.8, z + 0.05], [cx + a[0] * 0.8, cy + a[1] * 0.8, z + 0.05], [cx + a[0], cy + a[1], z - 0.005]], 0.024, 0, 4);
    };
    /** Hinged hatch: a coaming, a thick lid with a pressed panel, hinges and a handle. */
    F.hatch = (cx, cy, w, h, o) => {
      o = o || {};
      if (!F.clear(cx, cy, w, h)) return false;
      const side = o.side || -1;
      use('trim', 0.92).plate(cx, cy, w + 0.08, h + 0.08, -0.01, 0.024, { r: 0.07, b: 0.014, foot: 0.72 });
      use('paint', 1.04).plate(cx, cy, w, h, 0.02, 0.062, { r: 0.055, b: 0.018, foot: 0.72 });
      S.plate(cx - side * 0.01, cy, w * 0.56, h * 0.62, 0.058, 0.076, { r: 0.05, b: 0.014, foot: 0.8 });
      use('trim');
      for (const a of [-1, 1]) for (const b of [-1, 1]) S.rivet(cx + a * (w / 2 - 0.06), cy + b * (h / 2 - 0.05), 0.062, 0.018);
      for (const t of [-0.27, 0.27]) F.hinge(cx + (side * w) / 2, cy + h * t, 0.062, -side * Math.min(0.2, w * 0.32));
      F.handle(cx - side * (w / 2 - 0.08), cy, 0.062, Math.min(0.18, h * 0.35), true);
      return true;
    };
    F.cover = (cx, cy, r) => {
      if (!F.clear(cx, cy, r * 2, r * 2)) return;
      use('paint', 1.03).turn([cx, cy, 0], [0, 0, 1], [[r + 0.015, -0.005, 0.6], [r, 0.028, 1.05], [0, 0.055, 1.05]], 8);
      use('trim', 1.05);
      for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; S.bolt(cx + Math.cos(a) * r * 0.7, cy + Math.sin(a) * r * 0.7, 0.032, 0.016); }
    };

    /** Girder from a to b, w across `side` and h across the other way. Its ends are buried unless `caps`. */
    F.beam = (a, b, w, h, side, m, tone, caps) => {
      const d = sub(b, a), L = Math.hypot(d[0], d[1], d[2]);
      if (L < 0.01) return;
      const X = norm(d);
      let Z = side || [1, 0, 0];
      Z = norm(add(Z, X, -K.dot(Z, X)));
      const Y = cross(Z, X), keep = S.F;
      S.F = { o: a, x: X, y: Y, z: Z };
      const y = h / 2, z = w / 2;
      use(m || 'paint', tone || 1);
      S.sweep([[y, z, 1.04], [-y, z, 0.92], [-y, -z, 0.92], [y, -z, 1.04]], 0, L, { closed: true, caps: caps || false });
      S.F = keep;
    };
    /** Vertical face from a to b in plan, outward normal on the right of a -> b. Local x 0 .. len, y up. */
    F.wall = (a, b, inside) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      let n = [-dz / L, 0, dx / L];
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      if ((mx - inside[0]) * n[0] + (mz - inside[1]) * n[2] < 0) n = [-n[0], 0, -n[2]];
      S.on([mx, 0, mz], n, UP);
      return L / 2;
    };
    /** Riveted frame around a cab wall. */
    F.frame = (hw, y0, y1, w) => {
      w = w || 0.1;
      const e = w / 2 + 0.012, o = { tone: 0.92, gap: 0.15, t: 0.03, r: 0.022 };
      F.strap(-hw + 0.02, y1 - e, hw - 0.02, y1 - e, w, o);
      F.strap(-hw + 0.02, y0 + e, hw - 0.02, y0 + e, w, o);
      for (const s of [-1, 1]) F.strap(s * (hw - e), y0 + w + 0.02, s * (hw - e), y1 - w - 0.02, w, o);
    };
    /** Vision slit in a bolted plate, with a hinged shutter propped over it. */
    F.slit = (x, y, w, deep) => {
      w = w || 0.3;
      if (!F.clear(x, y + 0.02, w + 0.12, 0.22, 0.01)) return false;
      const z0 = -(deep || 0.02);
      use('paint', 0.96).plate(x, y, w + 0.14, 0.18, z0, 0.04, { r: 0.035, b: 0.014 });
      use('hole').plate(x, y - 0.01, w, 0.07, 0.038, 0.045, { r: 0.015, b: 0.003, plain: true });
      use('paint', 1.04);
      S.sweep([[y + 0.035, 0.035, 0.75], [y + 0.055, 0.1, 1.03], [y + 0.1, 0.035, 1.04]], x - w / 2 - 0.04, x + w / 2 + 0.04);
      use('trim', 1.05);
      for (const s of [-1, 1]) S.rivet(x + s * (w / 2 + 0.04), y - 0.01, 0.04, 0.018);
      return true;
    };
    /** Pistol port: a round bolted ring with a teardrop cover. */
    F.pistol = (x, y, r) => {
      r = r || 0.09;
      if (!F.clear(x, y, r * 2, r * 2, 0.02)) return false;
      use('paint', 0.95).turn([x, y, 0], [0, 0, 1], [[r + 0.03, -0.01, 0.75], [r + 0.02, 0.032, 1.04], [r * 0.45, 0.032, 0.8]], 8);
      use('well').turn([x, y, 0.02], [0, 0, 1], [[r * 0.6, 0], [0, 0]], 8);
      use('trim', 1.1).turn([x + r * 0.12, y + r * 0.05, 0.03], [0, 0, 1], [[r * 0.65, 0, 0.75], [r * 0.5, 0.03, 1.04], [0, 0.03, 1.04]], 6);
      use('trim', 1.05);
      for (const s of [-1, 1]) S.rivet(x + s * r, y - r * 0.3, 0.032, 0.016);
      return true;
    };
    /** Hinged hatch, or the trimmings of one around a number painted on the old lid. */
    F.door = (x, y, w, h, o) => {
      o = o || {};
      if (F.hatch(x, y, w, h, o)) {
        if (o.slit && w >= 0.28) {
          const keep = S.F;
          S.F = { o: S.world([0, 0, 0.072]), x: keep.x, y: keep.y, z: keep.z };
          F.slit(x, y + h * 0.2, Math.min(w * 0.45, w - 0.2));
          S.F = keep;
        }
        return true;
      }
      const side = o.side || -1, z = 0.04, n0 = S.n / 3;
      for (const s of [-1, 1]) {
        F.strap(x + s * (w / 2 + 0.04), y - h / 2 - 0.04, x + s * (w / 2 + 0.04), y + h / 2 + 0.04, 0.08, { t: 0.05, tone: 0.95 });
        F.strap(x - w / 2, y + s * (h / 2 + 0.04), x + w / 2, y + s * (h / 2 + 0.04), 0.08, { t: 0.045, tone: 0.95 });
      }
      for (let t = n0; t < S.n / 3; t++) { S.tier[t] = 1; }
      for (const t of [-0.35, 0.35]) if (F.clear(x + side * (w / 2 - 0.08), y + h * t, 0.2, 0.14, 0.01)) F.hinge(x + (side * w) / 2, y + h * t, z, -side * 0.2);
      for (const t of [0, 0.25, -0.25, 0.35]) if (F.clear(x - side * (w / 2 - 0.08), y + h * t, 0.08, 0.2, 0.01)) { F.handle(x - side * (w / 2 - 0.08), y + h * t, z, 0.16, true); break; }
      if (o.slit) {
        const keep = S.F;
        S.F = { o: S.world([0, 0, 0.04]), x: keep.x, y: keep.y, z: keep.z };
        F.slit(x, y + h * 0.3, w * 0.5);
        S.F = keep;
      }
      return false;
    };
    /** Round roof hatch with a bolted coaming, a domed lid and a hinge. */
    F.lid = (x, y, r) => {
      if (!F.clear(x, y, r * 2, r * 2, 0)) return false;
      use('paint', 0.92).turn([x, y, 0], [0, 0, 1], [[r + 0.06, -0.01, 0.75], [r + 0.05, 0.04, 1.04], [r - 0.01, 0.04, 0.6]], 16);
      use('paint', 1.05).turn([x, y, 0], [0, 0, 1], [[r, 0.035, 0.7], [r - 0.02, 0.085, 1.04], [0, 0.11, 1.05]], 16);
      use('trim', 1.05);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; S.rivet(x + Math.cos(a) * (r + 0.032), y + Math.sin(a) * (r + 0.032), 0.04, 0.017); }
      const n0 = S.n / 3;
      use('gun', 1.3);
      for (const s of [-1, 1]) S.plate(x + s * r * 0.45, y - r * 0.72, 0.08, r * 0.6, 0.07, 0.105, { r: 0.02, b: 0.008 });
      S.turn([x, y - r - 0.01, 0.08], [1, 0, 0], [[0, -r * 0.6], [0.035, -r * 0.6], [0.035, r * 0.6], [0, r * 0.6]], 6);
      mark(S, n0, 3);
      F.handle(x, y + r * 0.5, 0.095, r * 0.6, false);
      return true;
    };
    /** Grille whose broad slats keep the camouflage. A low one has upright slats. */
    F.vent = (x, y, w, h, o) => {
      o = o || {};
      if (!F.clear(x, y, w, h, 0)) return false;
      const f = Math.max(0.04, o.f || 0.055), H = o.H || 0.06, iw = w - 2 * f, ih = h - 2 * f;
      const pitch = Math.max(0.14, o.pitch || 0.14), upright = ih < 0.25;
      use('well').face([x - iw / 2, y - ih / 2, 0.012], [x + iw / 2, y - ih / 2, 0.012], [x + iw / 2, y + ih / 2, 0.012], [x - iw / 2, y + ih / 2, 0.012], [0, 0, 1]);
      use('paint', 0.95);
      for (const s of [-1, 1]) {
        S.plate(x, y + s * (h / 2 - f / 2), w, f, -0.01, H, { r: 0.015, b: 0.012, one: true });
        S.plate(x + s * (w / 2 - f / 2), y, f, ih + 0.02, -0.01, H - 0.004, { r: 0.01, b: 0.01, one: true });
      }
      const span = upright ? iw : ih, n = Math.max(2, Math.round(span / pitch)), st = span / n, a = st * 0.36, t = Math.max(0.02, H - 0.01);
      use('paint', 1);
      const keep = S.F;
      if (upright) S.F = { o: S.world([x, y, 0]), x: keep.y, y: K.add([0, 0, 0], keep.x, -1), z: keep.z };
      const c0 = upright ? 0 : y, x0 = upright ? -ih / 2 : x - iw / 2, x1 = upright ? ih / 2 : x + iw / 2;
      for (let i = 0; i < n; i++) {
        const v = c0 - span / 2 + (i + 0.5) * st;
        S.sweep([[v - a, 0.012, 0.65], [v - a * 0.75, t, 0.98], [v + a * 0.7, t * 0.85, 1], [v + a, 0.012, 0.7]], x0 - 0.005, x1 + 0.005, { caps: false });
      }
      S.F = keep;
      if (iw > 0.5 && !upright) use('paint', 0.85).plate(x, y, 0.06, ih, 0.01, H - 0.004, { r: 0.008, b: 0.008, one: true });
      use('trim', 1.05);
      for (const s of [-1, 1]) for (const q of [-1, 1]) S.bolt(x + q * (w / 2 - f / 2), y + s * (h / 2 - f / 2), H - 0.002, 0.016);
      return true;
    };
    /** Riveted band around a drum. */
    F.band = (cx, cz, y, r0, r1, h, n, skip) => {
      const t = 0.022;
      h = Math.max(h, 0.08);
      S.free();
      use('paint', 0.94).turn([cx, y, cz], UP, [[r0 - 0.01, -h / 2, 0.75], [(r0 + r1) / 2 + t, 0, 1.02], [r1 - 0.01, h / 2, 0.9]], 20);
      n = Math.ceil(n * 0.5);
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * TAU, r = (r0 + r1) / 2 + t;
        if (skip && skip(a)) continue;
        const p = [cx + Math.sin(a) * r, y, cz - Math.cos(a) * r];
        if (F.over(p, 0.03)) continue;
        S.on(p, [Math.sin(a), 0, -Math.cos(a)], UP);
        use('trim', 1.05).rivet(0, 0, 0, 0.02);
      }
      S.free();
    };
    /** Work on a drum at angle a (0 ahead, clockwise seen from above). */
    F.round = (cx, cz, a, r, y0, y1, r1) => {
      const k = (r - r1) / (y1 - y0), s = Math.sin(a), c = -Math.cos(a);
      S.on([cx + s * (r + k * y0), 0, cz + c * (r + k * y0)], [s, k, c], UP);
    };
    /** Seams of a riveted drum. */
    F.seams = (cx, cz, y0, y1, r0, r1, list) => {
      for (const a of list) {
        F.round(cx, cz, a, r0, y0, y1, r1);
        F.strap(0, y0, 0, y1, 0.1, { tone: 0.94, t: 0.02, gap: 0.12 });
      }
      S.free();
    };
    /** Exhaust lead with a bolted flange at its root. */
    F.lead = (pts, r) => {
      const was = S.F;
      S.free();
      use('rust', 1.1).tube(pts, r, 0.08, 8);
      const d = norm(sub(pts[1], pts[0]));
      use('gun', 1.3).turn(add(pts[0], d, 0.02), d, [[r * 1.9, -0.03, 0.75], [r * 1.9, 0.02, 1], [r, 0.035, 0.9]], 6);
      const n = pts.length, e = norm(sub(pts[n - 1], pts[n - 2]));
      S.turn(pts[n - 1], e, [[r * 1.5, -0.04, 0.8], [r * 1.5, 0.01, 1], [r, 0.02, 0.9]], 6);
      S.F = was;
    };
    /** Arched heat guard over a silencer lying along z. */
    F.guard = (x, y, z, r, len) => {
      const was = S.F;
      S.free();
      const R = r + 0.04;
      use('paint', 0.95);
      for (const s of [-1, 1]) for (const t of [-0.4, 0.4]) {
        const pts = [];
        for (let i = 0; i <= 2; i++) { const a = (i / 2) * 1.6; pts.push([x + s * Math.cos(a) * R, y + Math.sin(a) * R, z + t * len]); }
        S.tube(pts, 0.024, 0, 4);
      }
      for (const a of [0.45, 1.57, 2.7]) {
        const keep = S.F, c = Math.cos(a), s = Math.sin(a);
        S.on([x + c * R, y + s * R, z], [c, s, 0], [0, 0, 1]);
        S.plate(0, 0, R * 0.85, len, -0.008, 0.012, { r: 0.01, b: 0.007, under: true });
        S.F = keep;
      }
      S.F = was;
    };
    /** Riveted steel stowage bin. */
    F.bin = (x, y, w, h, d) => {
      if (!F.clear(x, y, w, h, 0.02)) return false;
      use('paint', 0.97).plate(x, y, w, h, -0.01, d, { r: 0.02, b: 0.015 });
      use('paint', 1.06).plate(x, y + h * 0.32, w + 0.025, h * 0.36, -0.01, d + 0.015, { r: 0.02, b: 0.012 });
      const n0 = S.n / 3;
      use('gun', 1.3);
      for (const s of [-1, 1]) S.plate(x + s * w * 0.25, y + h * 0.08, 0.07, h * 0.35, d - 0.005, d + 0.03, { r: 0.01, b: 0.006 });
      mark(S, n0, 3);
      use('trim', 1.05);
      F.row(x - w / 2 + 0.05, y - h / 2 + 0.045, x + w / 2 - 0.05, y - h / 2 + 0.045, d, 0.14);
      return true;
    };
    /** Shovel clamped along y. */
    F.shovel = (x, y, len) => {
      if (!F.clear(x, y, 0.2, len, 0)) return false;
      use('wood', 1.1).tube([[x, y - len / 2, 0.035], [x, y + len / 2 - 0.2, 0.035]], 0.03, 0, 4);
      use('gun', 1.5).plate(x, y + len / 2 - 0.13, 0.2, 0.26, 0.01, 0.04, { r: 0.07, b: 0.01 });
      use('gun', 1.2);
      for (const t of [-0.35, 0.05]) S.plate(x, y + len * t, 0.12, 0.06, -0.01, 0.075, { r: 0.01, b: 0.008, one: true });
      return true;
    };
    /** Socket at the foot of the pennant staff. */
    F.socket = (p) => {
      if (!p) return;
      S.free();
      use('gun', 1.3).turn(p, UP, [[0.06, -0.06, 0.75], [0.06, 0.02, 1], [0.03, 0.05, 1], [0.025, 0.14, 1]], 6);
    };
    /** Riveted gusset plate. */
    F.gusset = (p, n, w, h) => {
      S.on(p, n, Math.abs(n[1]) > 0.9 ? [0, 0, -1] : UP);
      use('paint', 0.92).plate(0, 0, w, h, -0.01, 0.018, { r: 0.04, b: 0.008 });
      if (!low) {
        use('trim', 1.05);
        for (const a of [-1, 1]) S.rivet(a * w * 0.25, a * h * 0.25, 0.018, 0.02);
      }
      S.free();
    };
    /** Mud chute in a track frame. */
    F.chute = (x, y, w, h) => {
      if (!F.clear(x, y, w + 0.1, h + 0.1, 0.01)) return false;
      use('hole').plate(x, y, w, h, -0.01, 0.008, { r: 0.04, b: 0.003, plain: true });
      use('paint', 1.02);
      S.plate(x, y + h / 2 + 0.03, w + 0.12, 0.08, -0.01, 0.05, { r: 0.015, b: 0.01, one: true });
      for (const s of [-1, 1]) S.plate(x + s * (w / 2 + 0.03), y, 0.08, h + 0.04, -0.01, 0.045, { r: 0.015, b: 0.01, one: true });
      use('trim', 1.1);
      S.sweep([[y - h / 2 - 0.06, 0, 0.8], [y - h / 2 - 0.06, 0.07, 0.9], [y - h / 2 - 0.02, 0.07, 1], [y - h / 2 + 0.04, 0, 0.7]], x - w / 2 - 0.06, x + w / 2 + 0.06);
      use('trim', 1.05);
      F.row(x - w / 2, y + h / 2 + 0.03, x + w / 2, y + h / 2 + 0.03, 0.05, 0.14);
      return true;
    };
    /** First of the places that is clear. */
    F.first = (list, fn) => list.some((p) => fn(p));

    /**
     * Trench-crossing tail: two Warren trusses, braced across, bolted to the hull and
     * ending in an upturned skid. top and low are [z, y] at the root and the tip.
     */
    F.tail = (t) => {
      S.free();
      const at = (s, k, up) => {
        const e = up ? t.top : t.low, w = t.w0 + (t.w1 - t.w0) * k;
        return [s * w, e[0][1] + (e[1][1] - e[0][1]) * k, e[0][0] + (e[1][0] - e[0][0]) * k];
      };
      const g = (t.g || 0.085) * (low ? 1.3 : 1.08), N = 2;
      for (const s of [-1, 1]) {
        F.beam(at(s, -0.06, 1), at(s, 1, 1), g, g, [1, 0, 0], 'paint', 1.05, 1);
        F.beam(at(s, -0.06, 0), at(s, 1, 0), g, g, [1, 0, 0], 'paint', 1, 1);
        F.beam(at(s, 0.04, 0), at(s, 0.04, 1), g * 0.9, g * 0.9, [1, 0, 0], 'paint', 0.98);
        for (let i = 0; i < N; i++) {
          const a = 0.04 + (0.96 * i) / N, b = 0.04 + (0.96 * (i + 1)) / N;
          F.beam(at(s, a, i % 2), at(s, b, (i + 1) % 2), g * 0.88, g * 0.9, [1, 0, 0], 'paint', 0.98);
          if (i && !low) F.gusset(add(at(s, a, i % 2), [s, 0, 0], g / 2), [s, 0, 0], 0.16, 0.13);
        }
        if (!low) {
          // Bolted root plate.
          const r = lerp(at(s, 0.04, 0), at(s, 0.04, 1), 0.5);
          F.gusset(add(r, [s, 0, 0], g / 2), [s, 0, 0], 0.22, Math.abs(at(s, 0.04, 1)[1] - at(s, 0.04, 0)[1]) + 0.1);
        }
      }
      for (const k of [0.12, 0.55, 0.96]) F.beam(at(-1, k, 1), at(1, k, 1), g * 0.9, g * 0.9, UP, 'paint', 1.04);
      F.beam(at(-1, 0.12, 0), at(1, 0.12, 0), g * 0.9, g * 0.9, UP, 'paint', 0.95);
      F.beam(at(-1, 0.12, 1), at(1, 0.55, 1), g * 0.85, g * 0.85, UP, 'paint', 0.98);
      F.beam(at(1, 0.55, 1), at(-1, 0.96, 1), g * 0.85, g * 0.85, UP, 'paint', 0.98);
      // Upturned skid.
      const [z, y] = t.low[1], w = t.w1 + 0.07;
      const sk = [[z - 0.22, y + 0.06], [z - 0.05, y - 0.04], [z + 0.1, y - 0.04], [z + 0.2, y + 0.06], [z + 0.22, y + 0.17]];
      for (let i = 0; i < sk.length - 1; i++) {
        const p = [0, sk[i][1], sk[i][0]], q = [0, sk[i + 1][1], sk[i + 1][0]], d = norm(sub(q, p));
        F.beam(add(p, d, i ? -0.012 : 0), add(q, d, i < sk.length - 2 ? 0.012 : 0), w * 2, 0.065, [1, 0, 0], 'gun', 1.6, true);
      }
      for (const s of [-1, 1]) F.beam(at(s, 1, 1), [s * t.w1, y - 0.02, z + 0.05], g * 0.95, g * 0.95, [1, 0, 0], 'paint', 1);
      if (!low) {
        const n0 = S.n / 3;
        S.on([0, y + 0.12, z + 0.21], [0, 0, 1], UP);
        use('gun', 1.5).tube([[-0.07, 0, -0.02], [-0.07, 0, 0.07], [0.07, 0, 0.07], [0.07, 0, -0.02]], 0.03, 0.04, 4);
        mark(S, n0, 3);
      }
      S.free();
    };
    return F;
  }

  // ---------- each vehicle ----------
  const both = (fn) => { fn(-1); fn(1); };
  /** Front slope from (z0, y0) at the top to (z1, y1) below. Local y = 0 at the top. */
  const nose = (S, z0, y0, z1, y1) => S.on([0, y0, z0], [0, z0 - z1, y1 - y0], [0, y0 - y1, z0 - z1]);
  const front = (S, z) => S.on([0, 0, z], [0, 0, -1], UP);
  const len = (z0, y0, z1, y1) => Math.hypot(z1 - z0, y1 - y0);
  const box = (x0, x1, y0, y1, z0, z1) => (x, y, z) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
  const flanks = (x0, x1, y0, y1, z0, z1) => (x, y, z) => Math.abs(x) >= x0 && Math.abs(x) <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1;
  const lid = (fn) => Object.assign(fn, { lid: true });
  const insignia = (x, y, z, w, h) => [-1, 1].map((s) => ({ m: { elements: [0, 0, -s, 0, 0, 1, 0, 0, s, 0, 0, 0, s * x, y, z, 1] }, w, h, host: 0 }));
  const ball = (x, y, z, nx, nz) => ({ m: { elements: [nz, 0, -nx, 0, 0, 1, 0, 0, nx, 0, nz, 0, x, y, z, 1] }, w: 0.4, h: 0.4, host: 0 });

  const M1917_TAIL = { top: [[1.55, 1.02], [2.66, 0.24]], low: [[1.5, 0.6], [2.56, 0.14]], w0: 0.36, w1: 0.3, g: 0.11, n: 2 };
  const FORD_TAIL = { top: [[1.82, 0.76], [2.55, 0.2]], low: [[1.75, 0.46], [2.48, 0.1]], w0: 0.4, w1: 0.25, g: 0.09, n: 2 };

  function lk(L, turreted) {
    const f = -L / 2, b = L / 2, gap = L > 4.6 ? 0.95 : 0.82, hw = gap - 0.19, mid = f + L * 0.52, cw = gap + 0.12, top = turreted ? 1.95 : 2.35;
    const cz = mid + (b - mid) * 0.5, cross = turreted ? 0.5 : 0.6, z0 = mid + 0.35, z1 = b - 0.4, H = Math.hypot(top - 1.15, 0.1);
    const side = (S, s) => S.on([s * cw, 1.15, 0], [s * (top - 1.15), 0.1, 0], [-s * 0.1, top - 1.15, 0]);
    return {
      keep: insignia(cw - 0.05, (1.15 + top) / 2, cz, cross * 1.1, cross * 1.1),
      drop: [
        box(-hw * 0.75, hw * 0.75, 0.68, 1.22, f + 0.15, f + 0.265),
        flanks(hw - 0.015, hw + 0.08, 1.1, 1.4, f + 1.05, f + 1.95),
        ...(turreted ? [] : [
          lid(box(-0.34, 0.34, 1.26, 2.14, b - 0.115, b - 0.0)),
          flanks(cw - 0.16, cw - 0.02, 2.08, 2.32, mid + 0.38, mid + 0.82),
        ]),
      ],
      *make(S, F, p) {
        const { deck, rear, flank, fx } = K;
        // Radiator grille and the driver's visor.
        front(S, f + 0.25);
        F.vent(0, 0.95, hw * 1.5, 0.52, { pitch: 0.1 });
        F.strap(-hw + 0.17, 1.28, hw - 0.17, 1.28, 0.08, { tone: 0.95 });
        both((s) => {
          flank(S, s, hw);
          F.vent(fx(s, f + 1.5), 1.28, 0.7, 0.16, { f: 0.04, H: 0.03 });
          F.strap(fx(s, f + 0.4), 1.2, fx(s, f + 0.85), 1.22, 0.07, { tone: 0.95 });
          F.guard(s * (hw + 0.18), 1.22, f + 1.72, 0.09, 0.62);
        });
        yield;
        // Bonnet: center hinge, two louvred panels and a filler cap.
        const bl = len(f + 0.25, 1.35, mid, 1.6), bw = hw - 0.15;
        nose(S, mid, 1.6, f + 0.25, 1.35);
        const from = turreted ? 0.08 : 0.62;
        both((s) => {
          F.vent(s * (bw / 2 + 0.02), -(from + 0.42), bw - 0.1, 0.8, { H: 0.05 });
          F.strap(s * (bw - 0.04), -(from + 0.88), s * (bw - 0.04), -bl + 0.05, 0.07, { tone: 0.95 });
          F.hinge(s * 0.03, -(from + 1.05), 0.01, s * 0.2);
          F.hinge(s * 0.03, -bl + 0.35, 0.01, s * 0.2);
        });
        F.strap(0, -from, 0, -bl + 0.05, 0.07, { tone: 0.95 });
        F.strap(-bw + 0.08, -bl + 0.07, bw - 0.08, -bl + 0.07, 0.08, { tone: 0.95 });
        F.cover(0.24, -bl + 0.2, 0.09);
        yield;
        // Framed cab.
        both((s) => {
          side(S, s);
          const a = fx(s, z0), e = fx(s, z1), o = { tone: 0.94, gap: 0.15, t: 0.024 };
          F.strap(a, H - 0.06, e, H - 0.06, 0.09, o);
          F.strap(a, 0.06, e, 0.06, 0.09, o);
          for (const z of [z0 + 0.05, cz - cross * 0.5 - 0.1, cz + cross * 0.5 + 0.1, z1 - 0.05]) F.strap(fx(s, z), 0.11, fx(s, z), H - 0.11, 0.09, o);
          const aft = (cz + cross * 0.5 + 0.1 + z1 - 0.05) / 2, fore = (z0 + 0.05 + cz - cross * 0.5 - 0.1) / 2;
          if (turreted) {
            F.slit(fx(s, aft), H * 0.66, 0.16);
            F.pistol(fx(s, aft), H * 0.36, 0.07);
            F.first([H * 0.3, H * 0.62], (y) => F.pistol(fx(s, fore), y, 0.07));
          } else {
            F.door(fx(s, aft), H * 0.47, 0.3, 0.72, { side: -s, slit: true });
            F.slit(fx(s, fore), H - 0.22, 0.24);
            F.first([0.55, 0.6, 0.25], (y) => F.pistol(fx(s, fore), y, 0.08));
          }
        });
        yield;
        // Front of the cab.
        front(S, mid);
        const fw = cw - 0.2;
        F.strap(-fw + 0.02, top - 0.06, fw - 0.02, top - 0.06, 0.09, { tone: 0.94, t: 0.024 });
        both((s) => {
          F.strap(s * (fw - 0.05), 1.25, s * (fw - 0.05), top - 0.11, 0.08, { tone: 0.94, t: 0.024 });
          F.slit(s * (turreted ? 0.4 : 0.68), top - 0.22, turreted ? 0.3 : 0.16);
        });
        // Rear of the cab.
        rear(S, b - 0.1);
        const rw = cw - 0.4;
        F.frame(rw, 1.2, top - 0.2, 0.08);
        if (turreted) {
          both((s) => {
            F.pistol(s * 0.37, 1.47, 0.065);
            F.strap(s * 0.27, 1.3, s * 0.27, 1.65, 0.06, { tone: 0.92 });
          });
        } else F.door(0, 1.7, 0.6, 0.8, { slit: true });
        rear(S, b - 0.4);
        both((s) => F.shackle(s * 0.4, 0.75));
        F.strap(-hw + 0.05, 1.0, hw - 0.05, 1.0, 0.08, { tone: 0.94 });
        F.cover(0, 0.75, 0.14);
        yield;
        // Roof.
        deck(S, top);
        const r0 = cw - 0.1;
        both((s) => F.strap(s * (r0 - 0.06), -z0, s * (r0 - 0.06), -z1, 0.09, { tone: 0.94 }));
        F.strap(-r0 + 0.12, -mid - 0.06, r0 - 0.12, -mid - 0.06, 0.08, { tone: 0.94 });
        F.strap(-r0 + 0.12, -z1 + 0.04, r0 - 0.12, -z1 + 0.04, 0.08, { tone: 0.94 });
        if (turreted) {
          S.free();
          F.use('paint', 0.95).turn([0, top, mid + 1], UP, [[0.68, -0.01, 0.7], [0.68, 0.02, 1, 0.5], [0.66, 0.035, 1.05, 0.5], [0.58, 0.035, 0.8]], 28);
          deck(S, top);
          F.use('trim', 1.05);
          for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; S.rivet(Math.cos(a) * 0.63, -mid - 1 + Math.sin(a) * 0.63, 0.035, 0.018); }
          F.first([[-0.45, -mid - 0.25], [0.45, -mid - 0.25], [-0.4, -mid - 0.3]], (q) => F.hatch(q[0], q[1], 0.36, 0.26, { side: -1 }));
          F.cover(-0.62, -z1 + 0.18, 0.1);
        } else {
          // Commander's cupola.
          const hw2 = p ? 0.5 : 0.4, hd = p ? 0.5 : 0.35, zc = mid + 1.1, yc = top + 0.1;
          const sides = [[[-hw2, zc - hd], [hw2, zc - hd]], [[hw2, zc - hd], [hw2, zc + hd]], [[hw2, zc + hd], [-hw2, zc + hd]], [[-hw2, zc + hd], [-hw2, zc - hd]]];
          for (const [a, e] of sides) {
            const w = F.wall(a, e, [0, zc]);
            F.use('paint', 1.02).plate(0, yc, w * 2 - 0.04, 0.15, -0.01, 0.015, { r: 0.02, b: 0.008, steps: 1 });
            F.use('hole').plate(0, yc - 0.01, w * 1.3, 0.065, 0.01, 0.022, { r: 0.015, b: 0.003, steps: 1, plain: true, wear: 0 });
            F.use('paint', 1.06).plate(0, yc + 0.06, w * 1.5, 0.05, 0, 0.06, { r: 0.01, b: 0.008, under: true });
            F.use('trim', 1.05);
            both((s) => S.rivet(s * (w - 0.07), yc, 0.015, 0.02));
          }
          if (!p) { deck(S, top + 0.2); F.lid(0, -zc, 0.24); }
          deck(S, top);
          F.roll(0.1, -z1 + 0.22, 0.9, 0.11);
          both((s) => F.eye(s * 0.75, -mid - 0.5));
          // Casemate.
          both((s) => {
            flank(S, s, 0.45);
            F.strap(fx(s, mid - 0.44), 1.62, fx(s, mid - 0.28), 2.18, 0.08, { tone: 0.94 });
            F.strap(fx(s, mid - 0.28), 2.19, fx(s, mid - 0.02), 2.25, 0.08, { tone: 0.94 });
            F.pistol(fx(s, mid - 0.12), 1.85, 0.07);
          });
          nose(S, mid + 0.2, top, mid - 0.3, 2.25);
          F.strap(-0.4, -0.06, 0.4, -0.06, 0.08, { tone: 0.94 });
          F.strap(-0.4, -0.42, 0.4, -0.42, 0.08, { tone: 0.94 });
        }
        yield;
        // Track frames.
        const outer = gap + 0.19 + 0.035;
        both((s) => {
          flank(S, s, outer);
          F.boss(fx(s, b - 0.35), 0.6, 0.14);
          F.use('trim', 1.05);
          F.row(fx(s, f + 0.9), 0.92, fx(s, b - 0.7), 0.92, 0, 0.2, 0.02);
          F.row(fx(s, f + 1), 0.22, fx(s, b - 0.8), 0.22, 0, 0.2, 0.02);
        });
      },
    };
  }

  const WHIPPET = [[-0.95, 0.25], [0.0, 0.25], [1.0, 0.85], [1.05, 2.2], [0.6, 2.7], [-0.6, 2.7], [-1.05, 2.2]];

  const PLANS = {
    'usa:trike': {
      keep: insignia(0.65, 1.25, -0.3, 0.52, 0.5),
      guns: [ball(0.33, 1.55, -1.36, 0, -1)],
      drop: [
        (x, y, z, k) => k === 1 && Math.abs(x) > 0.2 && Math.abs(x) < 0.46 && y < 0.76 && z > 1.66 && z < 2.65 && Math.abs(y - (0.7 - ((z - 1.7) * 0.62) / 0.9)) < 0.06,
        box(-0.56, -0.08, 1.78, 2.02, -1.34, -1.19),
      ],
      tail: FORD_TAIL,
      *make(S, F, p) {
        const { deck, slope, rear, flank, fx } = K;
        F.tail(FORD_TAIL);
        yield;
        // Engine deck between the silencers.
        const dl = len(0.7, 1.25, 1.9, 0.95);
        slope(S, 0.7, 1.25, 1.9, 0.95);
        both((s) => F.strap(s * 0.37, -0.04, s * 0.37, -dl + 0.04, 0.08, { tone: 0.94 }));
        F.strap(-0.33, -dl + 0.06, 0.33, -dl + 0.06, 0.08, { tone: 0.94 });
        F.vent(0, -0.34, 0.62, 0.52, { H: 0.07 });
        if (p) {
          both((s) => F.cover(s * 0.2, -0.78, 0.1));
          F.roll(0, -1.0, 0.64, 0.09);
        } else {
          F.hatch(0, -0.78, 0.5, 0.26, { side: 1 });
          F.roll(0, -1.04, 0.66, 0.09);
        }
        both((s) => {
          F.lead([[s * 0.5, 1.18, 0.72], [s * 0.5, 1.3, 0.62], [s * 0.5, 1.3, 0.8]], 0.04);
          F.guard(s * 0.5, 1.3, 1.25, 0.075, 0.55);
        });
        yield;
        // Back of the cab.
        const bl = len(0.5, 1.6, 0.7, 1.25);
        slope(S, 0.5, 1.6, 0.7, 1.25);
        both((s) => F.strap(s * 0.56, -0.03, s * 0.56, -bl + 0.03, 0.09, { tone: 0.94 }));
        F.strap(-0.5, -0.05, 0.5, -0.05, 0.08, { tone: 0.94 });
        F.first([[0.3, -0.22], [-0.3, -0.22], [0.25, -0.22]], (q) => F.slit(q[0], q[1], 0.24));
        F.first([[-0.3, -0.22], [0.0, -0.22], [0.05, -0.22]], (q) => F.pistol(q[0], q[1], 0.07));
        S.on([0, 0.4, 1.8], [0, -0.1, 0.55], [0, 0.55, 0.1]);
        both((s) => F.strap(s * 0.56, 0.05, s * 0.56, 0.5, 0.09, { tone: 0.94 }));
        F.cover(0, 0.3, 0.12);
        // Roof.
        slope(S, -0.9, 1.85, 0.5, 1.6);
        both((s) => F.strap(s * 0.57, -0.05, s * 0.57, -1.38, 0.08, { tone: 0.94 }));
        F.strap(-0.52, -1.36, 0.52, -1.36, 0.08, { tone: 0.94 });
        F.first([[0.28, -1.12], [-0.15, -1.12], [0.3, -1.1]], (q) => F.hatch(q[0], q[1], 0.38, 0.3, { side: 1 }));
        if (p) {
          F.band(0, -0.7, 2.0, 0.43, 0.42, 0.09, 16);
          F.seams(0, -0.7, 1.8, 1.95, 0.445, 0.435, [0.4, 1.4, 2.4, 3.4, 4.4, 5.4]);
        } else {
          F.band(0.35, -0.5, 1.8, 0.315, 0.3, 0.06, 12);
          for (const a of [0, 0.9, -0.9]) { F.round(0.35, -0.5, a, 0.32, 1.75, 1.95, 0.26); F.slit(0, 1.89, 0.12, 0.04); }
          deck(S, 1.95);
          F.lid(0.35, 0.5, 0.17);
          slope(S, -1.2, 2.05, -0.2, 1.95);
          F.strap(-0.57, -0.05, -0.07, -0.05, 0.07, { tone: 0.94 });
          F.strap(-0.57, -0.06, -0.57, -0.4, 0.06, { tone: 0.94 });
          F.strap(-0.07, -0.06, -0.07, -0.4, 0.06, { tone: 0.94 });
          F.hatch(-0.32, -0.27, 0.34, 0.3, { side: -1 });
          flank(S, -1, 0.63);
          F.slit(fx(-1, -0.95), 1.9, 0.24);
          F.slit(fx(-1, -0.45), 1.87, 0.2);
          flank(S, 1, -0.01);
          F.strap(fx(1, -1.15), 1.98, fx(1, -0.25), 1.9, 0.07, { tone: 0.94 });
        }
        yield;
        // Front of the hood and the glacis.
        nose(S, -1.2, 2.05, -1.25, 1.6);
        F.slit(0.32, -0.16, 0.32);
        F.strap(0.06, -0.04, 0.58, -0.04, 0.06, { tone: 0.94 });
        const gl = len(-1.3, 1.6, -2.0, 0.7);
        nose(S, -1.3, 1.6, -2.0, 0.7);
        both((s) => F.strap(s * 0.56, -0.05, s * 0.56, -gl + 0.05, 0.09, { tone: 0.94 }));
        F.strap(-0.5, -gl + 0.07, 0.5, -gl + 0.07, 0.09, { tone: 0.94 });
        F.strap(-0.5, -0.36, 0.5, -0.36, 0.08, { tone: 0.94 });
        F.slit(0.3, -0.17, 0.26);
        F.hatch(0.22, -0.68, 0.4, 0.44, { side: 1 });
        F.spares(-0.27, -0.68, 0.32, 2);
        yield;
        // Flanks.
        both((s) => {
          flank(S, s, 0.65);
          const o = { tone: 0.94, gap: 0.15, t: 0.022 };
          F.strap(fx(s, -0.88), 1.77, fx(s, 0.45), 1.54, 0.08, o);
          F.strap(fx(s, 0.45), 1.54, fx(s, 0.62), 1.22, 0.08, o);
          F.strap(fx(s, -1.28), 1.5, fx(s, -1.5), 1.24, 0.08, o);
          F.strap(fx(s, 0.05), 1.05, fx(s, 0.05), 1.58, 0.08, o);
          F.strap(fx(s, -0.65), 1.12, fx(s, -0.65), 1.68, 0.08, o);
          F.first([[0.25, 1.42], [0.25, 1.3], [-0.95, 1.5], [-0.95, 1.55]], (q) => F.slit(fx(s, q[0]), q[1], 0.2));
          F.first([[0.25, 1.15], [0.35, 1.12], [-1.0, 1.3]], (q) => F.pistol(fx(s, q[0]), q[1], 0.07));
          F.first([[1.1, 1.0], [1.2, 0.97], [1.15, 0.98]], (q) => F.vent(fx(s, q[0]), q[1], 0.4, 0.16, { f: 0.035, H: 0.02, pitch: 0.05 }));
        });
      },
    },
    'usa:quad': {
      keep: insignia(0.62, 1.22, -1.1, 0.46, 0.44),
      drop: [
        (x, y, z, k, c) => k === 1 && !c && Math.abs(x) < 0.41 && z > 1.39 && z < 2.77 && y < 1.07 && y > 0.12,
        (x, y, z, k) => (k === 4 || k === 2) && Math.abs(x - 0.3) < 0.12 && Math.abs(y - 1.45) < 0.05 && z > 0.2 && z < 1.55,
        box(-0.22, 0.22, 1.38, 1.62, -1.4, -1.23),
      ],
      tail: M1917_TAIL,
      *make(S, F) {
        const { slope, rear, flank, fx } = K;
        F.tail(M1917_TAIL);
        yield;
        // Engine deck.
        const dl = len(0.4, 1.6, 1.6, 1.15);
        slope(S, 0.4, 1.6, 1.6, 1.15);
        both((s) => F.strap(s * 0.52, -0.04, s * 0.52, -dl + 0.04, 0.09, { tone: 0.94 }));
        F.strap(-0.46, -dl + 0.06, 0.46, -dl + 0.06, 0.08, { tone: 0.94 });
        F.vent(-0.12, -0.55, 0.62, 0.62, { H: 0.06 });
        F.shovel(0.34, -0.62, 0.85);
        F.roll(-0.12, -1.03, 0.62, 0.09);
        F.guard(-0.72, 1.42, 1.0, 0.11, 0.5);
        rear(S, 1.6);
        both((s) => F.strap(s * 0.53, 0.56, s * 0.53, 1.08, 0.08, { tone: 0.94 }));
        F.strap(-0.48, 1.1, 0.48, 1.1, 0.07, { tone: 0.94 });
        F.cover(0, 0.8, 0.13);
        yield;
        // Driver's hood and the front doors.
        const hl = len(-1.0, 1.72, -1.4, 1.35);
        nose(S, -1.0, 1.72, -1.4, 1.35);
        F.use('paint', 1.03).plate(0, -hl / 2, 0.56, hl - 0.1, -0.01, 0.03, { r: 0.04, b: 0.012 });
        F.slit(0, -0.24, 0.3);
        both((s) => {
          F.use('gun', 1.3).turn([s * 0.18, -0.08, 0.04], [1, 0, 0], [[0, -0.06], [0.025, -0.06], [0.025, 0.06], [0, 0.06]], 6);
          F.use('trim', 1.05);
          F.row(s * 0.24, -0.15, s * 0.24, -hl + 0.1, 0.03, 0.12);
        });
        both((s) => { flank(S, s, 0.35); F.slit(fx(s, -0.88), 1.6, 0.14); });
        nose(S, -1.5, 1.35, -2.1, 0.95);
        const gl = len(-1.5, 1.35, -2.1, 0.95);
        both((s) => {
          F.hatch(s * 0.17, -0.3, 0.28, 0.42, { side: s });
          F.strap(s * 0.5, -0.05, s * 0.36, -0.4, 0.07, { tone: 0.94 });
        });
        F.strap(-0.22, -gl + 0.07, 0.22, -gl + 0.07, 0.07, { tone: 0.94 });
        front(S, -2.1);
        F.shackle(0, 0.85);
        yield;
        // Flanks and side beams.
        both((s) => {
          flank(S, s, 0.61);
          const o = { tone: 0.94, gap: 0.15, t: 0.022 };
          F.strap(fx(s, -0.7), 1.55, fx(s, 0.4), 1.55, 0.08, o);
          F.strap(fx(s, 0.42), 1.53, fx(s, 1.5), 1.12, 0.08, o);
          F.strap(fx(s, 0.4), 1.1, fx(s, 0.4), 1.5, 0.08, o);
          F.strap(fx(s, -0.75), 1.15, fx(s, -0.75), 1.52, 0.08, o);
          if (s > 0) F.vent(fx(s, 0.75), 1.22, 0.45, 0.2, { f: 0.04, H: 0.03, pitch: 0.06 });
          F.first([[0.05, 1.35], [-0.45, 1.4], [0.1, 1.4]], (q) => F.pistol(fx(s, q[0]), q[1], 0.07));
          S.on([s * 1.06, 0.52, -0.1], [s, 0, 0], UP);
          const dy = (x) => -s * x * 0.05;
          F.strap(-1.38, dy(-1.38) + 0.09, 1.38, dy(1.38) + 0.09, 0.07, o);
          F.strap(-1.38, dy(-1.38) - 0.09, 1.38, dy(1.38) - 0.09, 0.07, o);
          for (const x of [-1.3, -0.6, 0.1, 0.8, 1.3]) F.strap(x, dy(x) - 0.1, x, dy(x) + 0.1, 0.07, o);
        });
      },
      turret: {
        drop: [
          (x, y, z, k, c) => k === 1 && !c && (Math.abs(y - 0.08) < 0.02 || Math.abs(y - 0.55) < 0.02) && Math.hypot(x, z) > 0.54 && Math.hypot(x, z) < 0.64,
          lid(box(-0.27, 0.27, 0.04, 0.56, 0.565, 0.68)),
        ],
        *make(S, F) {
          const r = (y) => 0.62 - (0.06 * y) / 0.62;
          F.band(0, 0, 0.06, r(0.02), r(0.1), 0.08, 24);
          F.band(0, 0, 0.57, r(0.53), r(0.61), 0.08, 24);
          yield;
          // Seams of the riveted turret.
          F.seams(0, 0, 0.1, 0.53, r(0.1), r(0.53), [0.6, 1.25, 1.95, 2.6, 3.68, 4.33, 5.03, 5.68]);
          for (const a of [0.92, 5.35, 2.28, 4.0]) { F.round(0, 0, a, r(0.1), 0.1, 0.53, r(0.53)); F.slit(0, 0.42, 0.18, 0.05); }
          for (const a of [0.92, 5.35, 4.68]) { F.round(0, 0, a, r(0.1), 0.1, 0.53, r(0.53)); F.pistol(0, 0.21, 0.065); }
          K.rear(S, 0.58);
          F.door(0, 0.3, 0.45, 0.45, { side: -1 });
          yield;
          // Commander's dome.
          F.band(0, 0.12, 0.66, 0.31, 0.295, 0.06, 12);
          for (const a of [0, 1.25, 2.5, 3.78, 5.03]) {
            F.round(0, 0.12, a, 0.305, 0.66, 0.76, 0.28);
            F.use('hole').plate(0, 0.72, 0.14, 0.06, -0.02, 0.02, { r: 0.015, b: 0.003, plain: true });
            F.use('paint', 1.05).plate(0, 0.77, 0.18, 0.045, -0.02, 0.05, { r: 0.01, b: 0.008, under: true });
          }
          K.deck(S, 0.87);
          F.use('trim', 1.1).turn([0, -0.12, 0], [0, 0, 1], [[0.13, -0.02, 0.8], [0.12, 0.02, 1, 0.5], [0.05, 0.05, 1.05], [0, 0.05, 1]], 12);
          K.deck(S, 0.62);
          both((s) => F.eye(s * 0.43, -0.15));
        },
      },
    },
    'uk:quad': {
      keep: insignia(1.32, 0.92, -2.28, 0.4, 0.6).concat([ball(-0.45, 2.2, 0.25, 0, -1), ball(1.04, 2.15, 1.6, 1, 0), ball(-1.02, 2.15, 1.4, -1, 0), ball(0.82, 2.15, 2.45, 0.7, 0.7)]),
      drop: [
        box(0.28, 0.72, 2.28, 2.52, 0.44, 0.6),
        lid(box(-0.34, 0.34, 1.46, 2.54, 2.685, 2.8)),
        (x, y, z, k, c) => k === 1 && !c && y > 2.685 && Math.hypot(x, z - 1.6) < 0.31,
      ],
      *make(S, F, p) {
        const { deck, rear, flank, fx } = K;
        const y0 = 1.4, y1 = 2.7, C = [0, 1.5];
        for (let i = 0; i < WHIPPET.length; i++) {
          const a = WHIPPET[i], b = WHIPPET[(i + 1) % WHIPPET.length], hw = F.wall(a, b, C);
          const low = i === 0 ? 1.66 : i === 1 ? 1.5 : y0;
          F.frame(hw, low, y1, 0.12);
          // Angle iron over the corner.
          const o = [a[0] - C[0], a[1] - C[1]], l = Math.hypot(o[0], o[1]);
          S.free();
          F.beam([a[0] - (o[0] / l) * 0.01, i < 2 ? 1.6 : y0, a[1] - (o[1] / l) * 0.01], [a[0] - (o[0] / l) * 0.01, y1, a[1] - (o[1] / l) * 0.01], 0.09, 0.09, [o[0] / l, 0, o[1] / l], 'paint', 0.92, 1);
          F.wall(a, b, C);
          if (i === 0) {
            F.slit(0, 2.5, 0.4);
            F.strap(-hw + 0.14, 1.9, hw - 0.14, 1.9, 0.09, { tone: 0.94 });
          } else if (i === 1) {
            // Driver's visor.
            F.door(0.05, 2.3, 0.6, 0.42, { side: 1, slit: true });
            F.strap(-hw + 0.14, 1.95, hw - 0.14, 1.95, 0.09, { tone: 0.94 });
            F.pistol(0.2, 1.75, 0.08);
            F.pistol(-0.25, 1.75, 0.08);
          } else if (i === 2) {
            F.slit(0.05, 2.48, 0.5);
            F.strap(-hw + 0.14, 1.88, hw - 0.14, 1.88, 0.09, { tone: 0.94 });
            F.bin(0, 1.68, 0.95, 0.24, 0.14);
            F.pistol(0.4, 2.15, 0.07);
            F.pistol(-0.4, 2.15, 0.07);
          } else if (i === 3) {
            F.slit(0, 2.48, 0.2);
            F.strap(-hw + 0.14, 1.88, hw - 0.14, 1.88, 0.09, { tone: 0.94 });
            F.pistol(0, 1.68, 0.07);
          } else if (i === 4) {
            F.door(0, 2.0, 0.6, 1.0, { side: -1, slit: true });
            both((s) => F.pistol(s * 0.43, 2.3, 0.05));
          } else if (i === 5) {
            F.slit(0, 2.35, 0.22);
            F.strap(-hw + 0.14, 2.05, hw - 0.14, 2.05, 0.09, { tone: 0.94 });
            F.spares(0, 1.78, 0.32, 2);
          } else {
            // Side door and stowage bin.
            F.door(-0.52, 2.03, 0.46, 0.88, { side: -1, slit: true });
            F.strap(-0.15, 1.53, -0.15, 2.57, 0.09, { tone: 0.94 });
            F.slit(0.2, 2.48, 0.5);
            F.strap(-0.1, 1.88, hw - 0.14, 1.88, 0.09, { tone: 0.94 });
            F.bin(0.37, 1.68, 0.8, 0.24, 0.14);
            F.pistol(0.65, 2.15, 0.07);
          }
          if (i % 2) yield;
        }
        yield;
        // Roof.
        deck(S, y1);
        for (let i = 0; i < WHIPPET.length; i++) {
          const a = WHIPPET[i], b = WHIPPET[(i + 1) % WHIPPET.length];
          const ia = [a[0] * 0.92, 1.5 + (a[1] - 1.5) * 0.93], ib = [b[0] * 0.92, 1.5 + (b[1] - 1.5) * 0.93];
          F.strap(ia[0], -ia[1], ib[0], -ib[1], 0.09, { tone: 0.94 });
        }
        if (p) {
          F.band(0, 1.2, 2.74, 0.46, 0.45, 0.07, 16);
          deck(S, y1);
          F.lid(0, -2.1, 0.26);
        } else {
          F.lid(0, -1.6, 0.28);
          F.strap(-0.85, -1.1, 0.85, -1.1, 0.09, { tone: 0.94 });
          F.strap(-0.85, -2.1, 0.85, -2.1, 0.09, { tone: 0.94 });
          F.cover(0.55, -1.6, 0.13);
          F.cover(-0.55, -1.6, 0.13);
          F.roll(0.15, -2.35, 0.8, 0.1);
          F.hatch(-0.5, -0.82, 0.4, 0.28, { side: -1 });
        }
        yield;
        // Bonnet of the twin engines.
        const bl = len(-2.3, 1.5, 0.6, 1.65);
        nose(S, 0.6, 1.65, -2.3, 1.5);
        F.strap(0, -0.4, 0, -bl + 0.05, 0.08, { tone: 0.94 });
        both((s) => {
          nose(S, 0.6, 1.65, -2.3, 1.5);
          F.vent(s * 0.25, -1.1, 0.4, 0.95, { H: 0.05 });
          F.strap(s * 0.45, -1.65, s * 0.45, -bl + 0.05, 0.07, { tone: 0.94 });
          for (const y of [-1.8, -2.4]) F.hinge(s * 0.04, y, 0.01, s * 0.22);
          F.cover(s * 0.25, -bl + 0.25, 0.1);
          flank(S, s, 0.74);
          F.vent(fx(s, -1.95), 1.2, 0.4, 0.16, { f: 0.035, H: 0.03, pitch: 0.05 });
          F.guard(s * 1.02, 1.56, -0.7, 0.12, 0.7);
        });
        nose(S, 0.6, 1.65, -2.3, 1.5);
        F.strap(-0.4, -1.65, 0.4, -1.65, 0.08, { tone: 0.94 });
        F.strap(-0.4, -bl + 0.07, 0.4, -bl + 0.07, 0.08, { tone: 0.94 });
        // Fuel drum.
        S.free();
        for (const x of [-0.5, 0, 0.5]) F.use('paint', 1).turn([x, 0.95, -2.5], [1, 0, 0], [[0.295, -0.05, 0.75], [0.325, 0, 1.02], [0.295, 0.05, 0.75]], 20);
        both((s) => {
          F.use('paint', 1.02).turn([s * 0.7, 0.95, -2.5], [s, 0, 0], [[0.3, -0.03, 0.8], [0.32, 0, 1], [0.3, 0.04, 1], [0, 0.06, 1.05]], 20);
          deck(S, 1.25);
          F.cover(s * 0.25, 2.5, 0.07);
          S.free();
        });
        S.on([0, 0.95, -2.8], [0, 0, -1], UP);
        F.use('trim', 1.05);
        for (const x of [-0.5, 0, 0.5]) for (const y of [-0.1, 0.1]) S.rivet(x, y, 0.025 - y * y * 1.6, 0.02);
        yield;
        rear(S, 2.6);
        both((s) => F.shackle(s * 0.45, 0.9));
        F.strap(-0.7, 1.2, 0.7, 1.2, 0.09, { tone: 0.94 });
        both((s) => {
          flank(S, s, 1.315);
          F.boss(fx(s, 2.52), 0.65, 0.15);
          F.use('trim', 1.05);
          F.row(fx(s, -1.9), 1.22, fx(s, 1.9), 1.12, 0, 0.2, 0.02);
          F.row(fx(s, -1.7), 0.24, fx(s, 1.8), 0.24, 0, 0.2, 0.02);
        });
      },
    },
    'uk:trike': {
      keep: insignia(1.1, 0.95, -1.3, 0.42, 0.65),
      guns: [ball(0, 1.8, -1.28, 0, -1), ball(0.6, 1.8, -0.8, 0.96, -0.27), ball(-0.6, 1.8, -0.8, -0.96, -0.27)],
      drop: [
        (x, y, z, k, c) => k === 1 && !c && (Math.abs(y - 1.55) < 0.02 || Math.abs(y - 2.0) < 0.02) && Math.hypot(x, z + 0.65) > 0.6 && Math.hypot(x, z + 0.65) < 0.69,
        lid(flanks(1.085, 1.2, 0.47, 1.13, 0.0, 0.6)),
      ],
      *make(S, F, p) {
        const { deck, slope, flank, fx } = K;
        const cz = -0.65, r = (y) => 0.68 - (0.06 * (y - 1.345)) / 0.75;
        F.band(0, cz, 1.57, r(1.54) - 0.008, r(1.6) - 0.008, 0.06, 24);
        F.band(0, cz, 2.02, r(1.98), r(2.06), 0.08, 24);
        yield;
        F.seams(0, cz, 1.6, 1.98, r(1.6), r(1.98), [0.65, 1.95, 2.55, 3.73, 4.33, 5.63]);
        for (const a of [2.25, 4.03]) { F.round(0, cz, a, r(1.55), 1.55, 1.98, r(1.98)); F.slit(0, 1.87, 0.2, 0.05); F.pistol(0, 1.68, 0.05); }
        if (p) {
          for (const a of [0, 1.3, 4.98]) { F.round(0, cz, a, r(1.55), 1.55, 1.98, r(1.98)); F.slit(0, 1.87, 0.3, 0.05); F.pistol(0, 1.68, 0.05); }
        }
        F.round(0, cz, Math.PI, r(1.55), 1.55, 1.98, r(1.98));
        F.slit(0, 1.86, 0.3, 0.05);
        both((s) => F.pistol(s * 0.14, 1.69, 0.05));
        S.free();
        F.use('paint', 1).turn([0, 2.1, cz], UP, [[0.665, -0.03, 0.8], [0.68, 0.01, 1], [0.65, 0.04, 1.04], [0, 0.04, 1.02]], 20);
        deck(S, 2.14);
        if (!p) {
          F.lid(0, -cz - 0.05, 0.3);
          F.use('trim', 1.05);
          for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; S.rivet(Math.cos(a) * 0.58, -cz + Math.sin(a) * 0.58, 0, 0.02); }
          F.cover(0, -cz + 0.45, 0.08);
        }
        yield;
        // Engine deck.
        slope(S, -1.3, 1.4, 0.6, 1.35);
        both((s) => F.strap(s * 0.56, -1.4, s * 0.56, -1.85, 0.08, { tone: 0.94 }));
        F.strap(-0.5, -1.82, 0.5, -1.82, 0.08, { tone: 0.94 });
        both((s) => F.cover(s * 0.38, -1.55, 0.1));
        const dl = len(0.6, 1.35, 2.0, 1.05);
        slope(S, 0.6, 1.35, 2.0, 1.05);
        both((s) => F.strap(s * 0.56, -0.04, s * 0.56, -dl + 0.04, 0.08, { tone: 0.94 }));
        F.vent(0, -1.15, 0.9, 0.3, { f: 0.04, H: 0.05, pitch: 0.07 });
        F.guard(0.3, 1.42, 1.1, 0.11, 0.5);
        nose(S, -1.3, 1.4, -1.8, 0.9);
        both((s) => F.strap(s * 0.56, -0.04, s * 0.56, -0.66, 0.08, { tone: 0.94 }));
        F.hatch(0, -0.36, 0.6, 0.4, { side: 1 });
        slope(S, 2.0, 1.05, 1.8, 0.4);
        both((s) => F.shackle(s * 0.42, -0.25));
        yield;
        // Track frames.
        both((s) => {
          flank(S, s, 1.095);
          const o = { tone: 0.94, gap: 0.15, t: 0.022 };
          F.strap(fx(s, -1.35), 1.45, fx(s, 1.7), 1.14, 0.08, o);
          F.strap(fx(s, -1.1), 0.22, fx(s, 1.4), 0.22, 0.08, o);
          for (const z of [-0.95, -0.12, 0.72, 1.45]) F.strap(fx(s, z), 0.27, fx(s, z), 1.4 - (z + 1.35) * 0.1 - 0.05, 0.08, o);
          F.door(fx(s, 0.3), 0.8, 0.55, 0.6, { side: -s });
          F.chute(fx(s, -0.53), 0.65, 0.5, 0.24);
          F.chute(fx(s, 1.08), 0.65, 0.42, 0.24);
          F.strap(fx(s, -0.9), 0.9, fx(s, -0.2), 0.95, 0.07, o);
          F.boss(fx(s, 1.9), 0.95, 0.13);
          F.boss(fx(s, -2.0), 1.15, 0.12);
          F.strap(fx(s, -0.9), 0.3, fx(s, -0.18), 0.42, 0.06, o);
        });
      },
    },
    'ger:trike': lk(4.4, true),
    'ger:quad': lk(5.2, false),
  };
  PLANS['ger:trike'].turret = {
    drop: [
      (x, y, z, k, c) => k === 1 && !c && (Math.abs(y - 0.08) < 0.02 || Math.abs(y - 0.48) < 0.02) && Math.hypot(x, z) > 0.53 && Math.hypot(x, z) < 0.61,
      flanks(0.52, 0.68, 0.18, 0.42, -0.2, 0.2),
    ],
    *make(S, F) {
      const r = (y) => 0.58 - (0.03 * y) / 0.55;
      F.band(0, 0, 0.06, r(0.02), r(0.1), 0.08, 24);
      F.band(0, 0, 0.49, r(0.45), r(0.53), 0.08, 24);
      yield;
      F.seams(0, 0, 0.1, 0.45, r(0.1), r(0.45), [0.6, 1.15, 2.0, 2.6, 3.68, 4.28, 5.13, 5.68]);
      for (const a of [1.57, 4.71, 0.87, 5.41]) { F.round(0, 0, a, r(0.1), 0.1, 0.45, r(0.45)); F.slit(0, 0.3, a > 1.5 && a < 4.8 ? 0.24 : 0.12, 0.05); }
      for (const a of [2.3, 3.98]) { F.round(0, 0, a, r(0.1), 0.1, 0.45, r(0.45)); F.pistol(0, 0.27, 0.07); }
      F.round(0, 0, Math.PI, r(0.1), 0.1, 0.45, r(0.45));
      const keep = S.F;
      F.use('paint', 0.95).plate(0, 0.27, 0.44, 0.38, -0.07, 0.01, { r: 0.05, b: 0.01 });
      S.F = { o: S.world([0, 0, 0.005]), x: keep.x, y: keep.y, z: keep.z };
      F.door(0, 0.27, 0.36, 0.3, { side: 1 });
      S.free();
      F.use('paint', 1).turn([0, 0.58, 0], UP, [[0.58, -0.04, 0.8], [0.59, -0.02, 1], [0.53, 0.045, 1.04], [0, 0.05, 1.02]], 20);
      K.deck(S, 0.63);
      F.lid(0, -0.05, 0.26);
      F.use('trim', 1.05);
      for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; S.rivet(Math.cos(a) * 0.46, Math.sin(a) * 0.46, 0, 0.02); }
    },
  };

  // ---------- building ----------
  const made = new WeakMap(), worn = new Map(), wrecks = new Set(), source = new WeakMap();
  let THREE = null;
  const planOf = (obj) => {
    const key = obj && obj.userData && obj.userData.key;
    if (!key) return null;
    const k = key.split(':');
    return PLANS[k[0] + ':' + k[1]] || null;
  };
  const usable = (m) => !!(m && m.isMesh && m.geometry && !m.geometry.index && K.ATTR.every(([n, s]) => (m.geometry.attributes[n] ? m.geometry.attributes[n].itemSize === s : n === 'run')) && Object.keys(m.geometry.attributes).every((n) => K.ATTR.some((a) => a[0] === n)));

  /** The meshes of a model that are rebuilt. */
  function hosts(obj, plan) {
    const lod = obj.children[0];
    if (!lod || !lod.isLOD || lod.levels.length < 2 || !usable(lod.levels[0].object)) return null;
    const out = [{ mesh: lod.levels[0].object, plan, host: 0, lift: 0 }];
    if (plan.tail && usable(lod.levels[1].object)) out.push({ mesh: lod.levels[1].object, plan, host: 0, lift: 0, far: true });
    if (plan.turret) {
      const t = obj.children.find((c) => c.name === 'turret'), l = t && t.children.find((c) => c.isLOD);
      if (l && usable(l.levels[0].object) && l.levels[0].object.name === 'turretBody') out.push({ mesh: l.levels[0].object, plan: plan.turret, host: 1, lift: t.position.y });
    }
    return out;
  }

  function* rebuild(geo, H, N, spots, piloted, staff) {
    const A = geo.attributes, P = A.position.array, Sf = A.surf.array, R = A.run ? A.run.array : null;
    const mine = spots.filter((s) => (s.host || 0) === H.host).map((s) => Object.assign({}, s, { host: 0 }));
    const S = lean(new K.Sink(H.far ? 2000 : 16000));
    yield;
    const F = casters(S, parts(S, K.fittings(S, N, mine), !!H.far));
    const drop = new Uint8Array(P.length / 9);
    const rules = H.far ? [H.plan.drop[0]] : H.plan.drop;
    const kept = rules.map(() => false);
    const inside = (fn, i, k, c) => fn(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], k, c) && fn(P[i * 3 + 3], P[i * 3 + 4], P[i * 3 + 5], k, c) && fn(P[i * 3 + 6], P[i * 3 + 7], P[i * 3 + 8], k, c);
    for (let t = 0; t < drop.length; t++) {
      const i = t * 3, k = Math.round(Sf[i * 4]), c = Sf[i * 4 + 3];
      if ((R && R[i * 4 + 3]) || k === 3 || k === 7 || k === 0) continue;
      for (let r = 0; r < rules.length; r++) {
        if (!inside(rules[r], i, k, c)) continue;
        // A lid that carries a number stays.
        if (rules[r].lid && F.over([(P[i * 3] + P[i * 3 + 3] + P[i * 3 + 6]) / 3, (P[i * 3 + 1] + P[i * 3 + 4] + P[i * 3 + 7]) / 3, (P[i * 3 + 2] + P[i * 3 + 5] + P[i * 3 + 8]) / 3], 0.05)) kept[r] = true;
        drop[t] = r + 1;
        break;
      }
    }
    let dropped = 0;
    for (let t = 0; t < drop.length; t++) { drop[t] = drop[t] && !kept[drop[t] - 1] ? 1 : 0; dropped += drop[t]; }
    yield;
    if (H.far) F.tail(H.plan.tail);
    else {
      yield* H.plan.make(S, F, piloted);
      if (!H.host && staff) F.socket([staff[0], staff[1] - 0.5, staff[2]]);
    }
    for (let i = 0; i < S.n; i++) {
      S.d[i * K.STRIDE + 13] += H.lift;
      if (S.d[i * K.STRIDE + 11] < 2) S.d[i * K.STRIDE + 12] = 0; // no bright flakes on small edges
      if (!Number.isFinite(S.d[i * K.STRIDE] + S.d[i * K.STRIDE + 1] + S.d[i * K.STRIDE + 2])) throw new Error('bad vertex');
    }
    const end = sort(S), from = P.length / 3 - dropped * 3;
    yield;
    const g = yield* K.join(THREE, geo, drop, S);
    g.computeBoundingBox();
    g.userData = Object.assign({}, geo.userData, { lightKit: { from, dropped, cast: from + end.cast, core: from + end.core, mid: from + end.mid, flat: from + end.flat, cuts: end.cuts.map((c) => c.map((v) => v + from)) } });
    source.set(g, geo);
    return g;
  }

  function* job(obj, plan, key) {
    const list = hosts(obj, plan);
    if (!list) throw new Error('unexpected model');
    const N = D.FPWW1.livery(obj.userData.nation), piloted = /:p$/.test(key);
    const spots = D.FPWW1.numberSpots(obj).concat(plan.keep || [], piloted ? [] : plan.guns || []);
    const out = [];
    for (const H of list) out.push(yield* rebuild(H.mesh.geometry, H, N, spots, piloted, obj.userData.staff));
    return out;
  }

  /** Work on the parts of this model for about `ms`. */
  function advance(obj, ms) {
    const plan = planOf(obj), src = obj.children[0].levels[0].object.geometry;
    let B = made.get(src);
    if (!B) made.set(src, (B = { job: job(obj, plan, obj.userData.key), out: null, bad: false, ms: 0, longest: 0, src: hosts(obj, plan) ? hosts(obj, plan).map((h) => h.mesh.geometry) : [] }));
    if (B.out || B.bad) return B;
    const end = now() + ms;
    own(() => {
      try {
        for (;;) {
          const t0 = now(), s = B.job.next(), dt = now() - t0;
          B.ms += dt; B.longest = Math.max(B.longest, dt);
          stats.ms += dt; stats.longest = Math.max(stats.longest, dt);
          if (s.done) {
            B.out = s.value; B.job = null; stats.built++;
            const n = (l) => l.reduce((a, g) => a + g.attributes.position.count / 3, 0);
            stats.models[obj.userData.key] = { ms: +B.ms.toFixed(2), longest: +B.longest.toFixed(2), before: n(B.src), after: n(B.out) };
            break;
          }
          if (now() >= end) break;
        }
      } catch (e) {
        B.bad = true; B.job = null; B.out = null; stats.failed++;
        if (global.console) console.warn('light vehicle parts skipped', e);
      }
    });
    return B;
  }

  const ready = () => !api.off && !!kit() && !!D.FPWW1 && !!D.FPWW1.livery && !!D.FPArmor;
  const fits = (obj) => !!(planOf(obj) && obj.children[0] && obj.children[0].isLOD);

  /** Build ahead of need, about `ms` at a time. True once done. */
  function prepare(three, obj, ms) {
    THREE = three;
    try {
      if (!ready() || !fits(obj) || worn.has(obj) || wrecks.has(obj)) return true;
      if (D.FPWW1.prepareNumbers && !D.FPWW1.prepareNumbers(obj, ms)) return false;
      const had = made.get(obj.children[0].levels[0].object.geometry), done = had && had.out;
      const B = advance(obj, ms);
      if (B.out && !done) stats.ahead++;
      return !!(B.out || B.bad);
    } catch (e) { stats.failed++; return true; }
  }

  function fit(three, obj) {
    THREE = three;
    if (!ready() || !fits(obj)) return false;
    if (worn.has(obj) || wrecks.has(obj)) return true;
    if (obj.broken) return false;
    try {
      const had = made.get(obj.children[0].levels[0].object.geometry);
      if (!had || !had.out) stats.late++;
      const B = advance(obj, Infinity);
      if (!B.out) return false;
      const list = hosts(obj, planOf(obj));
      if (!list || list.length !== B.out.length || list.some((h, i) => h.mesh.geometry !== B.src[i])) return false;
      const W = { list: list.map((h, i) => [h.mesh, B.src[i], B.out[i]]), gone: () => strip(obj), obj, e: 0, seen: -9, full: false, k: -1 };
      for (const [m, , g] of W.list) { m.geometry = g; ranges(m); owner.set(m, W); }
      if (!worn.size) fresh = true;
      worn.set(obj, W);
      obj.addEventListener('removed', W.gone);
      hook();
      stats.worn = worn.size;
      return true;
    } catch (e) { stats.failed++; strip(obj); return false; }
  }

  // ---------- what each pass draws ----------
  // Meters, as seen without zoom, over which the flat fittings, the small ones and the rivets thin out.
  const THIN = [[24, 34], [18, 24], [14, 18]];
  const FULL = 4; // vehicles that wear the whole kit at once
  const LESS = THIN[1][1]; // the others are drawn as if this far away
  const ranged = new WeakSet(), owner = new WeakMap();
  const cast = (r, o, c, sc, g) => { if (g && source.has(g)) g.setDrawRange(0, g.userData.lightKit.cast); };
  const castDone = (r, o, c, sc, g) => { if (g && source.has(g)) g.setDrawRange(0, Infinity); };
  /** Vertices drawn of a geometry seen from e meters. Whole fittings go one at a time. */
  function shown(g, e) {
    const k = g.userData.lightKit;
    for (let i = 2; i >= 0; i--) {
      const c = k.cuts[i], [a, b] = THIN[i];
      if (e <= a) return c[c.length - 1];
      if (e < b) return c[Math.round(((c.length - 1) * (b - e)) / (b - a))];
    }
    return k.core;
  }
  function ranges(m) {
    if (ranged.has(m)) return;
    ranged.add(m);
    m.onBeforeShadow = cast;
    m.onAfterShadow = castDone;
  }
  const drawn = (r, s, c, g) => { if (g && source.has(g)) g.setDrawRange(0, Infinity); };
  let frame = 0, eye = null;
  const far = (m, c) => {
    const e = m.matrixWorld.elements, p = c.matrixWorld.elements;
    return (Math.hypot(e[12] - p[12], e[13] - p[13], e[14] - p[14]) * 1.73) / c.projectionMatrix.elements[5];
  };
  const crowd = [];
  const rank = (W) => W.e * (W.full ? 0.85 : 1);
  /** Choose the nearest vehicles for the whole kit. The others lose their small fittings over a moment. */
  function choose(snap) {
    crowd.length = 0;
    for (const W of worn.values()) {
      if (snap) {
        const m = W.list[0][0], a = m.matrixWorld.elements, c = eye.matrixWorld.elements;
        const dx = a[12] - c[12], dy = a[13] - c[13], dz = a[14] - c[14], ahead = -(dx * c[8] + dy * c[9] + dz * c[10]);
        const side = Math.abs(dx * c[0] + dy * c[1] + dz * c[2]) - 3;
        if (!W.obj.visible || !W.obj.parent || ahead < -2 || side * eye.projectionMatrix.elements[0] > ahead + 3) { W.k = -1; W.full = false; continue; }
        W.e = far(m, eye); W.seen = frame;
      } else if (W.seen < frame - 2) { W.k = -1; W.full = false; continue; }
      crowd.push(W);
    }
    crowd.sort((a, b) => rank(a) - rank(b));
    for (let i = 0; i < crowd.length; i++) {
      const W = crowd[i];
      W.full = i < FULL;
      const to = W.full ? 0 : 1;
      W.k = W.k < 0 || snap ? to : W.k < to ? Math.min(to, W.k + 0.025) : Math.max(to, W.k - 0.025);
    }
    stats.full = Math.min(FULL, crowd.length);
  }
  let fresh = true, drew = false;
  /** vary() of js/fp/armor.js sets its own hook after fit(), so this one is laid over it. */
  function thin(m) {
    if (m.onBeforeRender === m.lightKitHook) return;
    const was = m.onBeforeRender;
    m.lightKitHook = m.onBeforeRender = function (r, s, c, g) {
      if (g && source.has(g) && c && c.projectionMatrix) {
        const W = owner.get(m);
        let e = far(m, c);
        if (W && c.isPerspectiveCamera && worn.get(W.obj) === W && !(D.FPPrelink && D.FPPrelink.walking)) {
          eye = c; drew = true;
          if (fresh) { fresh = false; choose(true); }
          if (W.list[0][0] === m || W.seen < frame) W.e = e;
          W.seen = frame;
          if (W.k < 0) {
            W.full = crowd.length < FULL;
            W.k = W.full ? 0 : 1;
            crowd.push(W);
          }
          if (W.k > 0 && e < LESS) e += (LESS - e) * W.k;
        }
        g.setDrawRange(0, s && s.overrideMaterial ? Math.min(g.userData.lightKit.mid, shown(g, e)) : shown(g, e));
      }
      return was.apply(this, arguments);
    };
    m.onAfterRender = drawn;
  }

  function strip(obj) {
    const W = worn.get(obj);
    if (!W) return;
    for (const [m, src, g] of W.list) if (m.geometry === g) m.geometry = src;
    obj.removeEventListener('removed', W.gone);
    worn.delete(obj);
    stats.worn = worn.size;
    if (!worn.size) { fresh = true; crowd.length = 0; }
  }

  let hooked = false;
  function hook() {
    if (hooked) return;
    hooked = true;
    const was = D.FPWW1.wreck;
    D.FPWW1.wreck = function (obj) {
      const W = worn.get(obj);
      if (W) {
        // The parts burn with the hull.
        obj.removeEventListener('removed', W.gone);
        worn.delete(obj);
        wrecks.add(obj);
        W.k = -1;
        for (const [m] of W.list) thin(m);
        const gone = () => { obj.removeEventListener('removed', gone); wrecks.delete(obj); for (const [m, src, g] of W.list) if (m.geometry === g) m.geometry = src; };
        obj.addEventListener('removed', gone);
        W.gone = gone;
        wreckKits.set(obj, W);
        stats.worn = worn.size;
      }
      return was.apply(this, arguments);
    };
  }
  const wreckKits = new WeakMap();

  /** Once a frame in the tank view. `on` is false elsewhere. */
  function sync(three, views, on) {
    if (!on || api.off) {
      if (worn.size) for (const obj of [...worn.keys()]) strip(obj);
      fresh = true; drew = false; crowd.length = 0; eye = null;
      if (wrecks.size) for (const obj of [...wrecks]) {
        const W = wreckKits.get(obj);
        if (W && !obj.broken) W.gone();
      }
      return;
    }
    for (const v of views.values()) {
      if (!v || !v.obj || v.lightKit === false) continue;
      let W = worn.get(v.obj);
      if (!W) {
        if (!fits(v.obj)) { v.lightKit = false; continue; }
        if (!fit(three, v.obj)) { if (ready()) v.lightKit = false; continue; }
        W = worn.get(v.obj);
      }
      for (let i = 0; i < W.list.length; i++) thin(W.list[i][0]);
    }
    if (drew) { frame++; drew = false; }
    if (!fresh && eye) choose(false);
  }

  const api = (D.FPLightKit = {
    off, stats, prepare, fit, strip, sync, fits,
    /** Whether this copy of a model wears the rebuilt parts. */
    wears: (obj) => worn.has(obj) || wrecks.has(obj),
    /** The plain geometry a rebuilt part was made from. */
    plain: (geo) => source.get(geo) || null,
    shown,
    keys: Object.keys(PLANS),
    /** The lean parts and their thinning, for js/fp/tankkit.js. */
    kit: (S, N, spots, low) => {
      if (!kit()) return null;
      lean(S);
      return casters(S, parts(S, K.fittings(S, N, spots), !!low));
    },
    mark, sort,
  });
})(typeof window !== 'undefined' ? window : globalThis);
