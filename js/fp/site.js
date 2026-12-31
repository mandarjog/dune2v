/* global Dune2 */
/**
 * Buildings going up in the tank view. The foundation is laid first; the structure
 * then rises course by course inside scaffolding, behind formwork and starter bars,
 * and the scaffolding is struck before the lights come on. Presentation only.
 *
 * Each site cuts its own copy of the model's geometry and draws with the model's own
 * materials, so the shared model is untouched and no shader is new. On completion the
 * view is handed back exactly as it was made.
 *
 * The command view uses the same sites through `overhead`, with heavier timbers and
 * open floors inside the rising walls so that the work reads from far above.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const BASE = 0.8;     // top of the foundation slab
  const LIFT = 2.0;     // height of one lift of scaffolding
  const DUST_REACH = 170;

  let THREE = null;
  const plans = new Map();
  const sites = new Set();
  let spent = 0, cuts = 0;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  const TIMBER = [0.30, 0.165, 0.075], PLANK = [0.36, 0.22, 0.11], BOARD = [0.36, 0.23, 0.12];
  const POLE = [0.24, 0.19, 0.13], BAR = [0.11, 0.06, 0.035], BLOCK = [0.34, 0.31, 0.27], FRESH = [0.27, 0.26, 0.245];

  // ---------- reading the model ----------

  /** Split one mesh into the parts it was built from. */
  function partsOf(geo, mat, off) {
    const A = geo.attributes, p = A.position.array, nr = A.normal.array, n = A.position.count;
    const tag = A.bPart ? A.bPart.array : A.aux ? A.aux.array : null;
    const out = [];
    let i = 0;
    while (i < n) {
      const s = i;
      if (tag) {
        const a = tag[i * 4], b = tag[i * 4 + 1], c = tag[i * 4 + 2];
        i += 3;
        while (i < n && tag[i * 4 + 2] === c && (!A.bPart || (tag[i * 4] === a && tag[i * 4 + 1] === b))) i += 3;
      } else i = n;
      const q = { s, e: i, x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, z0: 1e9, z1: -1e9, tagged: !!tag, lag: 0 };
      for (let k = s; k < i; k++) {
        const x = p[k * 3], y = p[k * 3 + 1], z = p[k * 3 + 2];
        if (x < q.x0) q.x0 = x; if (x > q.x1) q.x1 = x; if (y < q.y0) q.y0 = y; if (y > q.y1) q.y1 = y; if (z < q.z0) q.z0 = z; if (z > q.z1) q.z1 = z;
      }
      q.cx = (q.x0 + q.x1) / 2; q.cz = (q.z0 + q.z1) / 2; q.w = q.x1 - q.x0; q.d = q.z1 - q.z0; q.h = q.y1 - q.y0;
      q.kind = mat.userData.bldg ? mat.userData.kind : 3;
      q.c = [A.color.array[s * 3], A.color.array[s * 3 + 1], A.color.array[s * 3 + 2]];
      q.p = p; q.off = off;
      // Open shells such as funnels have faces turned inward.
      let inward = 0, side = 0;
      for (let k = s; k < i; k += 3) {
        const nx = nr[k * 3], nz = nr[k * 3 + 2];
        if (Math.abs(nr[k * 3 + 1]) > 0.8) continue;
        side++;
        if (nx * (p[k * 3] - q.cx) + nz * (p[k * 3 + 2] - q.cz) < -0.05) inward++;
      }
      q.hollow = side > 0 && inward > side * 0.2;
      out.push(q);
    }
    return out;
  }

  function hull(pts) {
    pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (pts.length < 3) return pts;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], q) <= 1e-6) h.pop(); h.push(q); } h.pop(); return h; };
    return half(pts).concat(half(pts.reverse()));
  }

  /** Where a horizontal plane crosses a part: segments [x0, z0, x1, z1]. */
  function slice(q, y) {
    const p = q.p, out = [];
    for (let k = q.s; k < q.e; k += 3) {
      const seg = [];
      for (let e = 0; e < 3; e++) {
        const i = (k + e) * 3, j = (k + ((e + 1) % 3)) * 3, a = p[i + 1] - y, b = p[j + 1] - y;
        if ((a < 0) === (b < 0)) continue;
        const t = a / (a - b);
        seg.push(p[i] + (p[j] - p[i]) * t, p[i + 2] + (p[j + 2] - p[i + 2]) * t);
      }
      if (seg.length === 4) out.push(seg);
    }
    return out;
  }

  function outline(q, y) {
    const pts = [];
    for (const s of slice(q, y)) pts.push([s[0], s[1]], [s[2], s[3]]);
    return hull(pts);
  }

  /** Offset a convex outline outward and walk round it in bays. */
  function ring(H, off, bay) {
    const n = H.length;
    if (n < 3) return [];
    const O = H.map((c, i) => {
      const a = H[(i + n - 1) % n], b = H[(i + 1) % n];
      let ux = c[0] - a[0], uz = c[1] - a[1], vx = b[0] - c[0], vz = b[1] - c[1];
      const lu = Math.hypot(ux, uz) || 1, lv = Math.hypot(vx, vz) || 1;
      ux /= lu; uz /= lu; vx /= lv; vz /= lv;
      let mx = uz + vz, mz = -ux - vx; const lm = Math.hypot(mx, mz) || 1; mx /= lm; mz /= lm;
      const k = off / Math.max(0.6, mx * uz - mz * ux);
      return [c[0] + mx * k, c[1] + mz * k];
    });
    // Drop the small corners left by bevels.
    const C = [];
    for (let i = 0; i < n; i++) {
      const a = O[i], b = O[(i + 1) % n];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1.6) C.push([a, b]);
    }
    const out = [];
    if (C.length && C.length <= 6) {
      // Square masses: meet the long sides at sharp corners.
      const X = C.map((s, i) => {
        const r = C[(i + C.length - 1) % C.length];
        const dx = r[1][0] - r[0][0], dz = r[1][1] - r[0][1], ex = s[1][0] - s[0][0], ez = s[1][1] - s[0][1], den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-6) return s[0];
        const t = ((s[0][0] - r[0][0]) * ez - (s[0][1] - r[0][1]) * ex) / den;
        return [r[0][0] + dx * t, r[0][1] + dz * t];
      });
      X.forEach((a, i) => {
        const b = X[(i + 1) % X.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.round(L / bay));
        for (let j = 0; j < m; j++) out.push([a[0] + ((b[0] - a[0]) * j) / m, a[1] + ((b[1] - a[1]) * j) / m]);
      });
      return out;
    }
    let L = 0; const acc = [0];
    for (let i = 0; i < n; i++) { const a = O[i], b = O[(i + 1) % n]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); acc.push(L); }
    const m = Math.max(6, Math.round(L / bay));
    for (let j = 0, i = 0; j < m; j++) {
      const t = (j / m) * L;
      while (acc[i + 1] < t) i++;
      const a = O[i], b = O[(i + 1) % n], f = (t - acc[i]) / (acc[i + 1] - acc[i] || 1);
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    return out;
  }

  const inHull = (H, x, z) => {
    for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false; }
    return H.length > 2;
  };

  /** Everything about a model that every site of that kind shares. */
  const planning = new Map();
  function planOf(obj, type) {
    planAhead(obj, type, Infinity);
    const body = obj.children.find((c) => c.name === 'body');
    return body && body.children.length ? plans.get(body.children[0].geometry) : null;
  }
  function planAhead(obj, type, ms) {
    const body = obj.children.find((c) => c.name === 'body');
    if (!body || !body.children.length) return true;
    const key = body.children[0].geometry;
    if (plans.has(key)) return true;
    let job = planning.get(key);
    if (!job) planning.set(key, (job = planSteps(obj, type, body, key)));
    const end = performance.now() + ms;
    try {
      while (!job.next().done) if (performance.now() >= end) return false;
    } catch (e) { planning.delete(key); throw e; }
    planning.delete(key);
    return true;
  }
  function* planSteps(obj, type, body, key) {
    const flat = type === 'concrete';
    const meshes = [];
    const add = (o, off) => {
      if (!o.isMesh || o.geometry.index || o.material.isMeshBasicMaterial || !o.geometry.attributes.color) return;
      meshes.push({ geo: o.geometry, mat: o.material, off, parts: partsOf(o.geometry, o.material, off), fit: off !== 0 });
    };
    for (const o of body.children) { add(o, 0); yield; }
    const slabMesh = meshes.find((m) => m.mat.userData.bldg && m.mat.userData.kind === 0);
    if (!slabMesh) { plans.set(key, null); return null; }
    const slab = slabMesh.parts[0];
    const P = { flat, meshes, hx: slab.x1, hz: slab.z1, masses: [], members: [] };
    const wood = meshes.find((m) => m.mat.userData.bldg && m.mat.userData.kind === 0 && m !== slabMesh) || slabMesh;
    P.mat = wood.mat;

    if (flat) {
      P.lo = slab.x0; P.hi = slab.x1; P.end = 0.97;
      for (const m of meshes) lay(m, 0, () => 0);
      plans.set(key, P);
      return P;
    }

    // Machinery and turret heads are built up in turn, each along its own axis.
    for (const c of obj.children) {
      if (c.name !== 'mover' && c.name !== 'turret') continue;
      const list = [];
      c.traverse((o) => { if (o.isMesh) list.push(o); });
      for (const o of list) {
        let y = 0; for (let q = o; q !== obj; q = q.parent) y += q.position.y;
        add(o, y || 1e-3);
        yield;
      }
    }

    // The main masses.
    const all = [];
    for (const m of meshes) if (!m.fit) for (const q of m.parts) if (q !== slab) all.push(q);
    const cand = all.filter((q) => q.kind <= 1 && q.h >= 1.8 && Math.min(q.w, q.d) >= 2.4 && q.y1 > 2.4)
      .sort((a, b) => b.w * b.d * b.h - a.w * a.d * a.h);
    for (const q of cand) {
      if (P.masses.some((m) => q.cx > m.x0 && q.cx < m.x1 && q.cz > m.z0 && q.cz < m.z1 && q.y0 < m.y1 - 0.5 && q.y1 > m.y0 + 0.5)) continue;
      const H = outline(q, q.y0 + Math.min(q.h * 0.5, 1.5));
      if (H.length < 3) continue;
      q.H = H;
      // How far trim and pilasters stand proud of the face.
      let proud = 0.1;
      for (const o of all) {
        if (o === q || o.y1 < q.y0 + 0.5 || o.y0 > q.y1 - 0.3 || o.h < 0.9) continue;
        if (o.cx < q.x0 - 0.6 || o.cx > q.x1 + 0.6 || o.cz < q.z0 - 0.6 || o.cz > q.z1 + 0.6) continue;
        const e = Math.max(q.x0 - o.x0, o.x1 - q.x1, q.z0 - o.z0, o.z1 - q.z1);
        if (e > proud && e < 0.8) proud = e;
      }
      q.proud = proud;
      P.masses.push(q);
      yield;
    }
    // Open frames such as a gantry: scaffold each column.
    if (!P.masses.some((q) => q.h > 4)) for (const q of all) if (q.kind === 0 && q.h >= 4 && Math.min(q.w, q.d) >= 0.8 && !P.masses.includes(q)) { q.H = outline(q, q.y0 + 1); q.proud = 0.1; q.slim = true; P.masses.push(q); }

    // Neighbouring masses go up a little out of step.
    const ground = P.masses.filter((q) => q.y0 < 1.5);
    ground.forEach((q, i) => { q.lag = ground.length > 1 ? (i % 3) * 0.45 : 0; });
    const lagAt = (x, z) => {
      let best = 0, bd = 1e9;
      for (const m of ground) { const d = Math.hypot(Math.max(m.x0 - x, 0, x - m.x1), Math.max(m.z0 - z, 0, z - m.z1)); if (d < bd) (bd = d), (best = m.lag); }
      return best;
    };
    for (const m of meshes) for (const q of m.parts) if (q !== slab && !ground.includes(q)) q.lag = m.fit ? 0 : lagAt(q.cx, q.cz);
    if (meshes.some((m) => m.fit)) { for (const m of meshes) for (const q of m.parts) q.lag = 0; }

    // Share the time out over the height, hurrying past masts and aerials.
    const BIN = 0.25;
    let top = BASE + 1;
    for (const m of meshes) { lay(m, 1, (q) => (q === slab ? -100 : q.off + q.lag)); yield; }
    for (const m of meshes) top = Math.max(top, m.top);
    const nb = Math.ceil((top - BASE) / BIN) + 1, W = new Float32Array(nb);
    for (const m of meshes) {
      const p = m.geo.attributes.position.array;
      for (const q of m.parts) {
        if (q === slab) continue;
        for (let k = q.s; k < q.e; k += 3) {
          const i = k * 3, ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2], vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
          const area = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
          const a = Math.min(p[i + 1], p[i + 4], p[i + 7]) + q.off + q.lag, b = Math.max(p[i + 1], p[i + 4], p[i + 7]) + q.off + q.lag;
          const i0 = clamp(Math.floor((a - BASE) / BIN), 0, nb - 1), i1 = clamp(Math.floor((b - BASE) / BIN), 0, nb - 1);
          for (let j = i0; j <= i1; j++) W[j] += area / (i1 - i0 + 1);
        }
      }
      yield;
    }
    const sorted = Array.from(W).sort((a, b) => a - b), ref = Math.max(1e-3, sorted[Math.floor(nb * 0.6)]);
    const T = new Float32Array(nb + 1);
    for (let j = 0; j < nb; j++) T[j + 1] = T[j] + 0.4 + 0.6 * Math.min(1, W[j] / (ref * 0.2));
    for (let j = 0; j <= nb; j++) T[j] /= T[nb];
    Object.assign(P, { lo: BASE, hi: top, T, BIN, end: 0.87 });
    scaffold(P);
    plans.set(key, P);
    return P;
  }

  /** Height reached at progress p. */
  function levelAt(P, p) {
    const t = clamp(p / P.end, 0, 1);
    if (P.flat) return P.lo + (P.hi - P.lo) * (0.06 + 0.94 * t) + (t >= 1 ? 1 : 0);
    if (t >= 1) return P.hi + 1;
    const T = P.T; let j = 0;
    while (j < T.length - 2 && T[j + 1] < t) j++;
    return BASE + (j + (t - T[j]) / (T[j + 1] - T[j] || 1)) * P.BIN;
  }
  /** Progress at which height y is reached. */
  function whenAt(P, y) {
    const f = (y - BASE) / P.BIN, n = P.T.length - 1;
    if (f <= 0) return (f * P.BIN) / Math.max(4, P.hi) ;
    if (f >= n) return P.end;
    const j = Math.floor(f);
    return (P.T[j] + (P.T[j + 1] - P.T[j]) * (f - j)) * P.end;
  }

  /** Order a mesh's triangles by the level at which each is finished. */
  function lay(m, axis, shift) {
    const p = m.geo.attributes.position.array, n = p.length / 9;
    const lo = new Float32Array(n), hi = new Float32Array(n), sh = new Float32Array(n), owner = new Int32Array(n);
    m.top = -1e9;
    m.parts.forEach((q, qi) => {
      const s = shift(q);
      // Level pieces such as pipes and beams are set in whole once reached.
      q.whole = axis === 1 && q.h < 0.9 && q.y0 > BASE + 0.2 && Math.max(q.w, q.d) > 0.5;
      for (let k = q.s / 3; k < q.e / 3; k++) {
        const a = p[k * 9 + axis], b = p[k * 9 + 3 + axis], c = p[k * 9 + 6 + axis];
        sh[k] = s; owner[k] = qi;
        if (q.whole) lo[k] = hi[k] = q.y0 + q.h * 0.6 + s;
        else { lo[k] = Math.min(a, b, c) + s; hi[k] = Math.max(a, b, c) + s; }
        if (hi[k] > m.top) m.top = hi[k];
      }
    });
    const byHi = Array.from({ length: n }, (_, i) => i).sort((a, b) => hi[a] - hi[b]);
    const byLo = Array.from({ length: n }, (_, i) => i).sort((a, b) => lo[a] - lo[b]);
    // Most triangles ever cut at once.
    let live = 0, most = 0;
    for (let i = 0, j = 0; i < n; i++) { live++; while (hi[byHi[j]] <= lo[byLo[i]]) (j++, live--); if (live > most) most = live; }
    Object.assign(m, { axis, n, lo, hi, sh, owner, byHi, byLo, cap: n * 3 + most * 9 + 600 });
  }

  // ---------- scaffolding ----------

  function scaffold(P) {
    const M = P.members;
    const strike0 = P.end - 0.06, strike1 = 0.975;
    let tallest = 4;
    for (const q of P.masses) tallest = Math.max(tallest, q.y1);
    // A member goes in as the work nears `at` and comes out from the top down.
    const put = (a, b, r, h, col, at, seed) => {
      const on = Math.min(P.end - 0.12, whenAt(P, at) - 0.05) + hash(seed) * 0.012;
      const span = 0.035;
      const down = 1 - clamp(Math.max(a[1], b[1]) / tallest, 0, 1);
      const off = strike0 + down * (strike1 - strike0 - span) * (0.85 + 0.15 * hash(seed + 7));
      const k = 0.85 + hash(seed + 3) * 0.3;
      M.push({ a, b, r, h, col: [col[0] * k, col[1] * k, col[2] * k], on, off, span });
    };
    let seed = 1;
    const taken = [];
    P.masses.forEach((q) => {
      const raised = q.y0 > 1.5;
      // Stand on whatever carries a raised mass.
      let floor = raised ? q.y0 : BASE;
      const foot = raised ? outline(q, q.y0 + q.h * 0.3) : q.H;
      const wide = q.hollow ? outline(q, q.y0 + q.h * 0.75) : foot;
      const gap = q.slim ? 0.35 : q.proud + 0.25, deep = q.slim ? 0.8 : 1.0;
      const bay = q.slim ? 2.2 : 3.6;
      const I = ring(wide, gap, bay);
      if (I.length < 3) return;
      // Outer line: push each inner point away from the middle.
      const O = I.map((c, i) => {
        const a = I[(i + I.length - 1) % I.length], b = I[(i + 1) % I.length];
        let ux = c[0] - a[0], uz = c[1] - a[1], vx = b[0] - c[0], vz = b[1] - c[1];
        const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz); ux /= lu; uz /= lu; vx /= lv; vz /= lv;
        let mx = uz + vz, mz = -ux - vx; const lm = Math.hypot(mx, mz) || 1; mx /= lm; mz /= lm;
        const k = deep / Math.max(0.7, mx * uz - mz * ux);
        return [c[0] + mx * k, c[1] + mz * k];
      });
      const host = raised ? P.masses.find((m) => m !== q && m.y0 < 1.5 && inHull(m.H, q.cx, q.cz)) : null;
      if (host) floor = host.y1;
      const top = Math.min(q.y1, floor + 14);
      const reach = Math.max(1.2, top - floor - (q.kind === 0 ? 0.9 : 1.3));
      const lifts = Math.max(1, Math.round(reach / LIFT));
      const lh = Math.min(2.4, reach / lifts);
      const base = (c) => (Math.abs(c[0]) > P.hx || Math.abs(c[1]) > P.hz ? -1.5 : floor);
      const free = I.map((c, i) => {
        const d = I[(i + 1) % I.length], e = O[(i + 1) % I.length], f = O[i];
        const mx = (c[0] + d[0] + e[0] + f[0]) / 4, mz = (c[1] + d[1] + e[1] + f[1]) / 4;
        for (const m of P.masses) {
          if (m === q || m === host || m.y1 < floor + 1 || m.y0 > top - 1) continue;
          if (inHull(m.H, mx, mz) || inHull(m.H, e[0], e[1]) || inHull(m.H, f[0], f[1])) return false;
        }
        if (host && !(inHull(host.H, e[0], e[1]) && inHull(host.H, f[0], f[1]))) return false;
        if (raised && !host) return false;
        return !taken.some((t) => Math.abs(t[2] - floor) < 1 && Math.hypot(t[0] - mx, t[1] - mz) < 1.3);
      });
      // Gaps in long runs let the rising walls show through.
      const n = I.length;
      if (n >= 10) for (let i = 0; i < n; i++) if (i % 4 === 2 && free[(i + 1) % n] && free[(i + n - 1) % n]) free[i] = false;
      for (let i = 0; i < n; i++) {
        if (!free[i]) continue;
        const j = (i + 1) % n, a = I[i], b = I[j], c = O[i], d = O[j];
        taken.push([(a[0] + d[0]) / 2, (a[1] + d[1]) / 2, floor]);
        const V = (pt, y) => [pt[0], y, pt[1]];
        const ends = [[a, c]];
        if (!free[j]) ends.push([b, d]);
        for (let l = 0; l < lifts; l++) {
          const y0 = floor + l * lh, y1 = y0 + lh, at = y0 + q.lag - 0.6;
          for (const [u, w] of ends) {
            put(V(w, l ? y0 : base(w)), V(w, y1 + 1.0), 0.065, 0.065, POLE, at, seed++);
            put(V(u, l ? y0 : base(u)), V(u, y1 + 0.3), 0.06, 0.06, POLE, at + 0.1, seed++);
            put(V(u, y1 - 0.1), V(w, y1 - 0.1), 0.05, 0.06, POLE, at + 0.5, seed++);
          }
          put(V(c, y1 - 0.12), V(d, y1 - 0.12), 0.055, 0.06, POLE, at + 0.4, seed++);
          put(V(c, y1 + 0.95), V(d, y1 + 0.95), 0.045, 0.05, TIMBER, at + 1.0, seed++);
          // Boards.
          const mid = (s, t, f) => [s[0] + (t[0] - s[0]) * f, s[1] + (t[1] - s[1]) * f];
          put(V(mid(a, c, 0.5), y1), V(mid(b, d, 0.5), y1), deep * 0.44, 0.035, PLANK, at + 0.7, seed++);
          if ((i + l) % 3 === 0) put(V(c, y0 + 0.1), V(d, y1 - 0.15), 0.045, 0.045, POLE, at + 0.6, seed++);
        }
      }
    });

    // Stacks of material on open slab, used up as the work goes on.
    let stacks = 0;
    for (let t = 0; t < 40 && stacks < (P.hx > 6 ? 3 : 1); t++) {
      const x = (hash(t * 3.3 + P.hx) * 2 - 1) * (P.hx - 1.6), z = (hash(t * 7.1 + P.hz + 1) * 2 - 1) * (P.hz - 1.6);
      if (P.masses.some((m) => m.y0 < 1.5 && x > m.x0 - 2.6 && x < m.x1 + 2.6 && z > m.z0 - 2.6 && z < m.z1 + 2.6)) continue;
      if (taken.some((s) => Math.hypot(s[0] - x, s[1] - z) < 3)) continue;
      taken.push([x, z, BASE]);
      const alongX = hash(t) < 0.5, layers = 4;
      for (let l = 0; l < layers; l++) for (let k = -1; k <= 1; k += 2) {
        const o = k * 0.33, y = BASE + 0.16 + l * 0.32, wood = stacks % 2 === 1;
        const a = alongX ? [x - 1.1, y, z + o] : [x + o, y, z - 1.1], b = alongX ? [x + 1.1, y, z + o] : [x + o, y, z + 1.1];
        const s = 0.9 + hash(seed++) * 0.2, col = (wood ? PLANK : BLOCK).map((v) => v * s);
        M.push({ a, b, r: 0.3, h: 0.15, col, on: -1, off: 0.2 + (layers - 1 - l) * 0.17 + stacks * 0.03 + k * 0.02, span: 0.06 });
      }
      stacks++;
    }

    // Starter bars round each mass.
    for (const q of P.masses) {
      q.bars = q.slim ? [] : ring(q.H, -0.3, q.kind === 0 ? 1.7 : 2.0);
      q.rim = q.slim || q.kind !== 0 ? [] : ring(q.H, -0.75, 1.5);
    }
  }

  // ---------- cutting ----------

  /** Queue vertices a..b for upload, as one span however long the mesh stays unseen. */
  function send(attr, a, b) {
    if (b <= a) return;
    const w = attr.itemSize, R = attr.updateRanges;
    let s = a * w, e = b * w;
    if (R.length) { s = Math.min(s, R[0].start); e = Math.max(e, R[0].start + R[0].count); attr.clearUpdateRanges(); }
    attr.addUpdateRange(s, e - s);
    attr.needsUpdate = true;
  }

  function Cutter(o, m) {
    const A = m.geo.attributes;
    this.o = o; this.m = m; this.src = m.geo;
    this.g = new THREE.BufferGeometry();
    this.list = Object.keys(A).map((name) => {
      const w = A[name].itemSize, out = new THREE.BufferAttribute(new Float32Array(m.cap * w), w).setUsage(THREE.DynamicDrawUsage);
      this.g.setAttribute(name, out);
      return { name, w, s: A[name].array, d: out.array, out };
    });
    this.by = {};
    for (const l of this.list) this.by[l.name] = l;
    if (!m.geo.boundingSphere) m.geo.computeBoundingSphere();
    this.g.boundingSphere = m.geo.boundingSphere.clone();
    this.g.setDrawRange(0, 0);
    this.done = 0; this.next = 0; this.live = []; this.level = -1e9; this.n = 0;
    this.segs = new Map();
  }

  Cutter.prototype.copy = function (v) {
    const n = this.n++;
    for (const l of this.list) { const w = l.w; for (let e = 0; e < w; e++) l.d[n * w + e] = l.s[v * w + e]; }
  };
  Cutter.prototype.lerp = function (u, v, t) {
    const n = this.n++;
    for (const l of this.list) { const w = l.w; for (let e = 0; e < w; e++) { const a = l.s[u * w + e]; l.d[n * w + e] = a + (l.s[v * w + e] - a) * t; } }
  };

  Cutter.prototype.cut = function (level) {
    const m = this.m, ax = m.axis, P = this.by.position.s;
    if (level < this.level) { this.done = 0; this.next = 0; this.live = []; }
    this.level = level;
    const from = this.done * 3;
    this.n = from;
    while (this.done < m.n && m.hi[m.byHi[this.done]] <= level) { const k = m.byHi[this.done++] * 3; this.copy(k); this.copy(k + 1); this.copy(k + 2); }
    while (this.next < m.n && m.lo[m.byLo[this.next]] < level) this.live.push(m.byLo[this.next++]);
    this.live = this.live.filter((k) => m.hi[k] > level);
    this.segs.clear();
    const ua = ax === 1 ? 0 : 1, va = 2;
    for (const k of this.live) {
      if (this.n + 9 > m.cap) break;
      const c = level - m.sh[k], v0 = k * 3;
      const d0 = P[v0 * 3 + ax] - c, d1 = P[v0 * 3 + 3 + ax] - c, d2 = P[v0 * 3 + 6 + ax] - c;
      const d = [d0, d1, d2], inside = (d0 < 0) + (d1 < 0) + (d2 < 0);
      if (inside === 0 || inside === 3) continue;
      // Rotate so that `i` is the lone vertex.
      const lone = inside === 1;
      const i = (d0 < 0) === lone ? 0 : (d1 < 0) === lone ? 1 : 2, j = (i + 1) % 3, l = (i + 2) % 3;
      const tj = d[i] / (d[i] - d[j]), tl = d[i] / (d[i] - d[l]);
      if (lone) { this.copy(v0 + i); this.lerp(v0 + i, v0 + j, tj); this.lerp(v0 + i, v0 + l, tl); }
      else { this.lerp(v0 + i, v0 + j, tj); this.copy(v0 + j); this.copy(v0 + l); this.lerp(v0 + i, v0 + j, tj); this.copy(v0 + l); this.lerp(v0 + i, v0 + l, tl); }
      const q = m.parts[m.owner[k]];
      if (!q.tagged || q.hollow) continue;
      let S = this.segs.get(q);
      if (!S) this.segs.set(q, (S = { c, v: v0, s: [] }));
      const A = (v0 + i) * 3, B = (v0 + j) * 3, C = (v0 + l) * 3;
      S.s.push(P[A + ua] + (P[B + ua] - P[A + ua]) * tj, P[A + va] + (P[B + va] - P[A + va]) * tj, P[A + ua] + (P[C + ua] - P[A + ua]) * tl, P[A + va] + (P[C + va] - P[A + va]) * tl);
    }
    // Close the open tops.
    let nth = 0;
    for (const [q, S] of this.segs) {
      const s = S.s; let cu = 0, cv = 0;
      for (let i = 0; i < s.length; i += 2) (cu += s[i]), (cv += s[i + 1]);
      cu /= s.length / 2; cv /= s.length / 2;
      const c = S.c - 0.004 * (nth++ % 6) - (q.kind === 0 ? 0.03 : 0);
      const fresh = q.kind === 0 && ax === 1;
      for (let i = 0; i < s.length; i += 4) {
        if (this.n + 3 > m.cap) break;
        const cr = (s[i] - cu) * (s[i + 3] - cv) - (s[i + 1] - cv) * (s[i + 2] - cu);
        // (u, v) = (x, z) faces up when cr < 0; (u, v) = (y, z) faces +x when cr > 0.
        const flip = ax === 1 ? cr > 0 : cr < 0;
        this.cap(S.v, c, cu, cv, fresh);
        this.cap(S.v, c, flip ? s[i + 2] : s[i], flip ? s[i + 3] : s[i + 1], fresh);
        this.cap(S.v, c, flip ? s[i] : s[i + 2], flip ? s[i + 1] : s[i + 3], fresh);
      }
    }
    for (const l of this.list) send(l.out, from, this.n);
    this.g.setDrawRange(0, this.n);
  };

  Cutter.prototype.cap = function (v, c, u, w, fresh) {
    const n = this.n, ax = this.m.axis, B = this.by;
    this.copy(v);
    const p = B.position.d, nr = B.normal.d;
    if (ax === 1) { p[n * 3] = u; p[n * 3 + 1] = c; p[n * 3 + 2] = w; nr[n * 3] = 0; nr[n * 3 + 1] = 1; nr[n * 3 + 2] = 0; }
    else { p[n * 3] = c; p[n * 3 + 1] = u; p[n * 3 + 2] = w; nr[n * 3] = 1; nr[n * 3 + 1] = 0; nr[n * 3 + 2] = 0; }
    const sc = 1 / (this.m.mat.userData.uvScale || 4);
    if (B.uv) { B.uv.d[n * 2] = u * sc; B.uv.d[n * 2 + 1] = w * sc; }
    const col = B.color.d;
    if (fresh) {
      // Newly poured concrete, greyer than the weathered face.
      const g = (col[n * 3] + col[n * 3 + 1] + col[n * 3 + 2]) / 3;
      col[n * 3] = g * 0.95; col[n * 3 + 1] = g * 0.92; col[n * 3 + 2] = g * 0.88;
      B.bPart.d[n * 4 + 3] += 6;
    } else { col[n * 3] *= 0.7; col[n * 3 + 1] *= 0.7; col[n * 3 + 2] *= 0.7; }
    if (B.bBox) { B.bBox.d[n * 4] = 0; B.bBox.d[n * 4 + 1] = 0; B.bBox.d[n * 4 + 2] = 0; }
  };

  // ---------- site works ----------

  const ATTR = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['bPart', 4], ['bBox', 4], ['bPlan', 4]];
  function Works(mat, cap, radius) {
    this.g = new THREE.BufferGeometry(); this.cap = cap; this.n = 0; this.sc = 1 / (mat.userData.uvScale || 4);
    this.attrs = ATTR.map(([name, w]) => { const a = new THREE.BufferAttribute(new Float32Array(cap * w), w).setUsage(THREE.DynamicDrawUsage); this.g.setAttribute(name, a); return a; });
    [this.p, this.nr, this.uv, this.c, this.part] = this.attrs.map((a) => a.array);
    for (let i = 0; i < cap; i++) { this.part[i * 4] = -50; this.part[i * 4 + 1] = 100; this.part[i * 4 + 2] = 0.5; this.part[i * 4 + 3] = 8; }
    this.g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 4, 0), radius);
    this.mesh = new THREE.Mesh(this.g, mat);
    this.mesh.name = 'site';
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.seed = 0.5;
  }
  /** Quad a-b-c-d, counter-clockwise seen from outside. */
  Works.prototype.quad = function (a, b, c, d, col, k) {
    if (this.n + 6 > this.cap) return;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz); if (l < 1e-8) return;
    nx /= l; ny /= l; nz /= l;
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const Q = [a, b, c, a, c, d];
    for (let i = 0; i < 6; i++) {
      const q = Q[i], n = this.n++, j = n * 3;
      this.p[j] = q[0]; this.p[j + 1] = q[1]; this.p[j + 2] = q[2];
      this.nr[j] = nx; this.nr[j + 1] = ny; this.nr[j + 2] = nz;
      this.c[j] = col[0] * k; this.c[j + 1] = col[1] * k; this.c[j + 2] = col[2] * k;
      if (ay > ax && ay > az) { this.uv[n * 2] = q[0] * this.sc; this.uv[n * 2 + 1] = q[2] * this.sc; }
      else { this.uv[n * 2] = (ax > az ? q[2] : q[0]) * this.sc; this.uv[n * 2 + 1] = q[1] * this.sc; }
      this.part[n * 4 + 2] = this.seed;
    }
  };
  /** A squared timber from a to b: half width r across, half depth h. */
  Works.prototype.beam = function (a, b, r, h, col, f) {
    let dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const L = Math.hypot(dx, dy, dz); if (L < 1e-4) return;
    dx /= L; dy /= L; dz /= L;
    const e = f < 1 ? [a[0] + dx * L * f, a[1] + dy * L * f, a[2] + dz * L * f] : b;
    let sx = -dz, sz = dx; const sl = Math.hypot(sx, sz);
    if (sl < 1e-3) (sx = 1), (sz = 0); else (sx /= sl), (sz /= sl);
    // u = d x s
    const ux = dy * sz, uy = dz * sx - dx * sz, uz = -dy * sx;
    const C = (o, i, j) => [o[0] + sx * r * i + ux * h * j, o[1] + uy * h * j, o[2] + sz * r * i + uz * h * j];
    const A0 = C(a, 1, 1), A1 = C(a, -1, 1), A2 = C(a, -1, -1), A3 = C(a, 1, -1), B0 = C(e, 1, 1), B1 = C(e, -1, 1), B2 = C(e, -1, -1), B3 = C(e, 1, -1);
    // s x u = d, so going round 0->1->2 is counter-clockwise about d.
    this.quad(A0, A1, B1, B0, col, 1); this.quad(A1, A2, B2, B1, col, 0.95); this.quad(A2, A3, B3, B2, col, 0.8); this.quad(A3, A0, B0, B3, col, 0.95);
    if (r > 0.1) { this.quad(B0, B1, B2, B3, col, 0.9); this.quad(A3, A2, A1, A0, col, 0.9); }
  };
  Works.prototype.flush = function () {
    for (const a of this.attrs) send(a, 0, this.n);
    this.g.setDrawRange(0, this.n);
  };

  /** How far toward the middle of a mass a point must move to lie inside its section. */
  function inset(H, q, x, z) {
    const dx = x - q.cx, dz = z - q.cz;
    if (inHull(H, x + dx * 0.05, z + dz * 0.05)) return 1;
    let k = 1;
    for (let i = 0; i < H.length; i++) {
      const a = H[i], b = H[(i + 1) % H.length], ex = b[0] - a[0], ez = b[1] - a[1], den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - q.cx) * ez - (a[1] - q.cz) * ex) / den;
      if (t > 0 && t < k) k = t;
    }
    k -= 0.45 / (Math.hypot(dx, dz) || 1);
    return k > 0.25 ? k : 0;
  }

  /** Shuttering and starter bars at the working edge of each mass. */
  function edge(S, W) {
    S.spots.length = 0;
    for (const C of S.cutters) for (const [q, G] of C.segs) {
      if (!q.H) continue;
      const s = G.s, y = G.c;
      const room = Math.min(1, (q.y1 - y) / 0.8) * Math.min(1, (y - Math.max(q.y0, BASE)) / 0.6 + 0.3);
      if (q.kind === 0 && room > 0.02) {
        const out = 0.07, hiY = y + 0.1 * room, loY = Math.max(Math.max(q.y0, 0.2), y - 0.6 * room);
        for (let i = 0; i < s.length; i += 4) {
          let x0 = s[i], z0 = s[i + 1], x1 = s[i + 2], z1 = s[i + 3];
          let nx = z1 - z0, nz = x0 - x1; const L = Math.hypot(nx, nz); if (L < 1e-3) continue;
          nx /= L; nz /= L;
          if (nx * (x0 - q.cx) + nz * (z0 - q.cz) < 0) { [x0, z0, x1, z1] = [x1, z1, x0, z0]; nx = -nx; nz = -nz; }
          const ex = ((x1 - x0) / L) * out, ez = ((z1 - z0) / L) * out;
          const ox0 = x0 + nx * out - ex, oz0 = z0 + nz * out - ez, ox1 = x1 + nx * out + ex, oz1 = z1 + nz * out + ez;
          W.seed = 0.3;
          // With n = (dz, -dx), going 0 -> 1 is to the left seen from outside.
          W.quad([ox1, loY, oz1], [ox0, loY, oz0], [ox0, hiY, oz0], [ox1, hiY, oz1], BOARD, 1);
          W.quad([ox1, hiY, oz1], [ox0, hiY, oz0], [x0 - nx * 0.05, hiY, z0 - nz * 0.05], [x1 - nx * 0.05, hiY, z1 - nz * 0.05], BOARD, 0.8);
          // Walings.
          for (const f of [0.45]) {
            const wy = loY + (hiY - loY) * f, t = 0.06 * room, o2 = 0.08;
            const a0 = [ox0 + nx * o2, wy - t, oz0 + nz * o2], a1 = [ox1 + nx * o2, wy - t, oz1 + nz * o2], b0 = [a0[0], wy + t, a0[2]], b1 = [a1[0], wy + t, a1[2]];
            W.quad(a1, a0, b0, b1, TIMBER, 0.75);
            W.quad(b1, b0, [ox0, wy + t, oz0], [ox1, wy + t, oz1], TIMBER, 0.9);
          }
        }
      }
      if (s.length >= 4) for (let i = 0; i < 3; i++) { const k = Math.floor(hash(i + q.s) * (s.length / 4)) * 4; S.spots.push([s[k], y, s[k + 1]]); }
      let H = null;
      if (Math.abs(y - (q.y0 + Math.min(q.h * 0.5, 1.5))) > 0.4) { const pts = []; for (let i = 0; i < s.length; i += 4) pts.push([s[i], s[i + 1]]); H = hull(pts); }
      // The next course goes down block by block round the rim.
      if (q.rim && q.rim.length > 3 && q.y1 - y > 1.0) {
        const N = q.rim.length, C = 0.5, c = Math.floor((y - q.y0) / C), lid = q.y0 + (c + 1) * C, ph = 1 - (lid - y) / C;
        const rim = H ? q.rim.map((r) => { const k = inset(H, q, r[0], r[1]); return k && [q.cx + (r[0] - q.cx) * k, q.cz + (r[1] - q.cz) * k]; }) : q.rim;
        for (let i = 0; i < N; i++) {
          const a = rim[i], b = rim[(i + 1) % N], u = (((i / N) + hash(c + q.s)) % 1) * 0.7;
          const hh = (lid - y) * smooth(u, u + 0.12, ph) * Math.min(1, (q.y1 - y - 1) / 0.6);
          if (hh < 0.03 || !a || !b) continue;
          const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, g = 0.04 / L;
          W.seed = hash(i + 40);
          W.beam([a[0] + (b[0] - a[0]) * g, y + hh / 2 - 0.04, a[1] + (b[1] - a[1]) * g], [b[0] - (b[0] - a[0]) * g, y + hh / 2 - 0.04, b[1] - (b[1] - a[1]) * g], 0.25, hh / 2 + 0.02, FRESH, 1);
        }
      }
      if (!q.bars || !q.bars.length) continue;
      // Bars stand in fixed lengths; the next length is tied on as the pour nears its top.
      const len = 1.2, rel = y - q.y0;
      q.bars.forEach((b, i) => {
        let x = b[0], z = b[1];
        if (H) {
          // Follow tapering and curved shells inward.
          const k = inset(H, q, x, z);
          if (!k) return;
          x = q.cx + (x - q.cx) * k; z = q.cz + (z - q.cz) * k;
        }
        const ph = hash(i * 1.7 + q.s) * 0.5, r2 = rel + ph, c2 = Math.floor(r2 / len), f = r2 / len - c2;
        const grow = smooth(0.55, 0.9, f);
        const topY = Math.min(q.y1 - 0.05, q.y0 + (c2 + 1 + grow) * len - ph + 0.4);
        if (topY - y < 0.05) return;
        const r = q.kind === 0 ? 0.035 : 0.06;
        W.beam([x, y - 0.1, z], [x, topY, z], r, r, q.kind === 0 ? BAR : POLE, 1);
      });
    }
  }

  // ---------- a site ----------

  function open(b, v, over, dist) {
    const obj = v.obj, P = planOf(obj, b.type);
    if (!P) return null;
    const S = { P, v, obj, home: obj.parent, cutters: [], dark: [], spots: [], p: -1, level: 0, built: 0.1, wait: 0, emit: 0.2, lent: false };
    if (over) { S.over = true; S.b = b; S.P = above(P); S.members = S.P.members; }
    const byGeo = new Map(P.meshes.map((m) => [m.geo, m]));
    const later = !over && D.FPBuildSite && !D.FPBuildSite.off ? [] : null;
    obj.traverse((o) => {
      if (!o.isMesh) return;
      if (o.material.isMeshBasicMaterial) { if (o.visible) S.dark.push(o); return; }
      const m = byGeo.get(o.geometry);
      if (m) later ? later.push([o, m]) : S.cutters.push(new Cutter(o, m));
    });
    if (later) S.later = later;
    // Seen from the tank, js/fp/buildsite.js draws the site; this one stays for the tactical map.
    if (later) { S.ground = D.FPBuildSite.open(THREE, b, v, S, dist); if (!S.ground) ready(S); }
    if (S.ground) S.W = { mesh: { visible: false, get castShadow() { return v.shadow !== false; } }, g: { boundingSphere: { radius: Math.hypot(P.hx, P.hz, P.hi) + 4 }, dispose() {} } };
    else {
      S.W = new Works(P.mat, over ? S.members.length * 36 + (P.flat ? 1200 : 9000) : P.members.length * 24 + 12000, Math.hypot(P.hx, P.hz, P.hi) + 4);
      S.W.mesh.castShadow = v.shadow !== false;
      obj.add(S.W.mesh);
    }
    // The command map borrows the model for a moment and draws it its own way.
    S.onAdd = () => { if (S.aloft) undress(S); else if (S.ground && !S.plainly && !S.lent && obj.parent === S.home) S.ground.show(true); lend(S, obj.parent !== S.home); };
    obj.addEventListener('added', S.onAdd);
    v.site = S;
    sites.add(S);
    show(S, true);
    return S;
  }

  function ready(S) { if (S.later) { for (const [o, m] of S.later) S.cutters.push(new Cutter(o, m)); S.later = null; } }
  function show(S, on) {
    if (S.ground && !S.plainly) { if (on && !S.over) { S.ground.show(true); return; } S.ground.show(false); }
    for (const C of S.cutters) C.o.geometry = on ? C.g : C.src;
    for (const o of S.dark) o.visible = !on;
    S.W.mesh.visible = on;
  }
  function lend(S, on) { if (S.lent !== on) { S.lent = on; show(S, !on); } }

  function dispose(S) { if (S.pair) swap(S, false), S.pair[1].g.dispose(); if (S.ground) S.ground.free(); for (const C of S.cutters) C.g.dispose(); S.W.g.dispose(); if (S.aloft) S.aloft.g.dispose(); }
  function forget(S) { S.obj.removeEventListener('added', S.onAdd); sites.delete(S); S.v.site = null; }
  function close(S) {
    forget(S);
    show(S, false);
    if (!S.ground) S.obj.remove(S.W.mesh);
    if (S.aloft) S.obj.remove(S.aloft.mesh);
    dispose(S);
  }

  function build(S, p) {
    const P = S.P, W = S.W, level = levelAt(P, p), k2 = S.over ? 2.2 : 1;
    S.p = p; S.level = level;
    S.built = clamp(0.1 + 0.89 * (p / P.end), 0.1, 0.99);
    for (const C of S.cutters) if (C.level <= C.m.top || level < C.level) C.cut(level);
    W.n = 0;
    if (P.flat) {
      // Edge boards round the pour.
      const k = 1 - smooth(0.8, 1, p), e = 0.08;
      if (k > 0.02) {
        const x1 = Math.min(level, P.hi), y = 0.12;
        for (const s of [-1, 1]) W.beam([P.lo, y, s * (P.hz + e)], [x1, y, s * (P.hz + e)], 0.06 * k2, 0.16 * k, BOARD, 1);
        W.beam([x1 + e, y, -P.hz], [x1 + e, y, P.hz], 0.06 * k2, 0.16 * k, BOARD, 1);
      }
      // Reinforcement waiting for the pour.
      const x0 = Math.min(level, P.hi) - 0.1, yy = 0.16;
      if (P.hi - x0 > 0.4) {
        const st = S.over ? 1.5 : 0.9, br = S.over ? 0.09 : 0.035;
        for (let z = -P.hz + 0.6; z < P.hz - 0.3; z += st) W.beam([x0, yy, z], [P.hi - 0.3, yy, z], br, 0.03, BAR, 1);
        for (let x = P.lo + 0.6; x < P.hi - 0.3; x += st) if (x > x0) W.beam([x, yy + 0.03, -P.hz + 0.3], [x, yy + 0.03, P.hz - 0.3], br, 0.03, BAR, 1);
      }
      S.spots.length = 0; S.spots.push([Math.min(level, P.hi), 0.2, 0]);
    } else {
      (S.members || P.members).forEach((m, i) => {
        if (p <= m.on || p >= m.off + m.span) return;
        const f = smooth(m.on, m.on + m.span, p) * (1 - smooth(m.off, m.off + m.span, p));
        if (f < 0.02) return;
        W.seed = hash(i);
        W.beam(m.a, m.b, m.r, m.h, m.col, f);
      });
      if (level <= P.hi) (S.over ? floors : edge)(S, W); else S.spots.length = 0;
    }
    W.flush();
  }

  function sync(three, b, v, dt, dist, fx) {
    let S = v.site;
    if (b.buildProgress >= 1) { if (S) close(S); return false; }
    if (S === undefined || S === null) {
      THREE = three;
      try { S = open(b, v, false, dist); } catch (e) { console.warn('site skipped', e); S = null; }
      if (!S) { v.site = false; return false; }
    }
    if (!S) return false;
    const p = clamp(b.buildProgress, 0, 1);
    S.wait -= dt;
    if (S.ground && !S.plainly) {
      if (S.p < 0 || (p !== S.p && S.wait <= 0)) { S.p = p; S.built = clamp(0.1 + 0.89 * (p / S.P.end), 0.1, 0.99); S.wait = dist < 90 ? 0.05 : dist < 200 ? 0.15 : 0.5; }
      S.ground.step(p, dt, dist, fx);
      return true;
    }
    if (S.p < 0 || (p !== S.p && S.wait <= 0)) {
      const t0 = performance.now();
      build(S, p);
      spent += performance.now() - t0; cuts++;
      S.wait = dist < 90 ? 0.05 : dist < 200 ? 0.15 : 0.5;
    }
    if (fx && fx.work && dist < DUST_REACH && (S.emit -= dt) <= 0) {
      const P = S.P, o = S.obj.position, k = clamp((P.hx + P.hz) / 20, 0.6, 1.2);
      S.emit = (dist < 100 ? 0.45 : 0.9) * (0.6 + Math.random() * 0.8) / k;
      if (S.spots.length && Math.random() < 0.65) {
        const s = S.spots[Math.floor(Math.random() * S.spots.length)];
        fx.work(o.x + s[0], o.y + s[1] + 0.7, o.z + s[2], o.y + 0.5, k);
      } else if (p < 0.97) {
        const a = Math.random() * 6.283, c = Math.cos(a), s = Math.sin(a), m = Math.max(Math.abs(c), Math.abs(s));
        fx.work(o.x + (c / m) * P.hx * 0.95, o.y + 1.1, o.z + (s / m) * P.hz * 0.95, o.y + 0.2, k * 1.2);
      }
    }
    return true;
  }

  // ---------- seen from above ----------

  /** The same plan paced for the command camera: broad masses get most of the time, rooftop clutter and masts less. */
  function above(P) {
    if (P.above) return P.above;
    if (P.flat) return (P.above = Object.assign({}, P, { members: [] }));
    const nb = P.T.length - 1, T = new Float32Array(nb + 1), A = new Float32Array(nb);
    let most = 0;
    for (let j = 0; j < nb; j++) {
      const y = BASE + (j + 0.5) * P.BIN;
      for (const q of P.masses) if (y > q.y0 + q.lag && y < q.y1 + q.lag) A[j] += q.w * q.d;
      most = Math.max(most, A[j]);
    }
    for (let j = 0; j < nb; j++) T[j + 1] = T[j] + (P.T[j + 1] - P.T[j]) * (most ? 0.3 + 0.7 * Math.sqrt(A[j] / most) : 1);
    for (let j = 0; j <= nb; j++) T[j] /= T[nb];
    const Q = Object.assign({}, P, { T, end: 0.9, members: [] });
    scaffold(Q);
    Q.members = heavy(Q);
    return (P.above = Q);
  }

  /** The same scaffolding with heavier timbers and fewer of them, to hold up at a few pixels a metre. */
  function heavy(P) {
    const out = [];
    // Open frames such as a gantry keep their girders laid out on the slab until they are hoisted.
    if (P.masses.some((q) => q.slim)) for (let i = 0; i < 12; i++) {
      const row = i % 6, l = Math.floor(i / 6), z = (row < 3 ? -2.4 : 1.6) + (row % 3) * 0.75, y = BASE + 0.2 + l * 0.38, x = (hash(i) - 0.5) * 0.8;
      out.push({ a: [x - 4.5, y, z], b: [x + 4.5, y, z], r: 0.3, h: 0.18, col: row < 3 ? [0.2, 0.17, 0.15] : PLANK, on: -1, off: 0.2 + (1 - l) * 0.25 + row * 0.04, span: 0.08 });
    }
    for (const m of P.members) {
      if (m.on === -1) { out.push(Object.assign({}, m, { r: 0.31 })); continue; } // stacked material
      if (m.r > 0.2) { out.push(Object.assign({}, m, { r: m.r * 1.12, h: 0.09, col: m.col.map((c) => c * 1.15) })); continue; } // boards
      if (m.r === 0.05 || m.r === 0.055) continue; // transoms and ledgers hide under the boards
      const k = m.r === 0.045 ? 2.1 : 2.0;
      out.push(Object.assign({}, m, { r: m.r * k, h: m.h * k }));
    }
    return out;
  }

  /** The stretch [t0, t1] of the line through (x, z) along (dx, dz) inside a convex outline, drawn in by \`m\`. */
  function chord(H, x, z, dx, dz, m) {
    let t0 = -1e9, t1 = 1e9;
    for (let i = 0; i < H.length; i++) {
      const a = H[i], b = H[(i + 1) % H.length], ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez) || 1;
      const d = (ex * (z - a[1]) - ez * (x - a[0])) / L - m, v = (ex * dz - ez * dx) / L;
      if (Math.abs(v) < 1e-6) { if (d < 0) return null; continue; }
      const t = -d / v;
      if (v > 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    }
    return t1 - t0 > 0.3 ? [t0, t1] : null;
  }

  /** A level patch over a convex outline, facing up. */
  function patch(W, H, y, col, k) {
    for (let i = 1; i + 1 < H.length; i += 2) {
      const a = H[0], b = H[i], c = H[i + 1], d = H[i + 2] || c;
      // Outlines run counter-clockwise in (x, z), which faces down.
      if (d === c) W.quad([a[0], y, a[1]], [c[0], y, c[1]], [b[0], y, b[1]], [b[0] + (a[0] - b[0]) * 1e-3, y, b[1] + (a[1] - b[1]) * 1e-3], col, k);
      else W.quad([a[0], y, a[1]], [d[0], y, d[1]], [c[0], y, c[1]], [b[0], y, b[1]], col, k);
    }
  }

  /** The part of a convex outline where x * dx + z * dz <= lim. */
  function clip(H, dx, dz, lim) {
    const out = [];
    for (let i = 0; i < H.length; i++) {
      const a = H[i], b = H[(i + 1) % H.length], da = a[0] * dx + a[1] * dz - lim, db = b[0] * dx + b[1] * dz - lim;
      if (da <= 0) out.push(a);
      if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }

  /** What the command camera sees of the work: open floors inside the walls, closed over storey by storey. */
  function floors(S, W) {
    S.spots.length = 0;
    for (const C of S.cutters) for (const [q, G] of C.segs) {
      if (!q.H || q.slim) continue;
      const s = G.s, y = G.c;
      if (s.length < 12) continue;
      for (let i = 0; i < 3; i++) { const k = Math.floor(hash(i + q.s) * (s.length / 4)) * 4; S.spots.push([s[k], y, s[k + 1]]); }
      const pts = [];
      for (let i = 0; i < s.length; i += 4) pts.push([s[i], s[i + 1]]);
      const H = hull(pts);
      if (H.length < 3) continue;
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const [x, z] of H) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      const w = x1 - x0, d = z1 - z0, small = Math.min(w, d);
      if (small < 1.8) continue;
      const left = q.y1 - y, room = smooth(0.05, Math.min(1.0, q.h * 0.3), left);
      if (room < 0.03) continue;
      const stone = q.kind === 0, g = (q.c[0] + q.c[1] + q.c[2]) / 3;
      const wall = stone ? q.c.map((c) => (c * 0.55 + g * 0.45) * 1.15) : [0.2, 0.17, 0.15];
      const pit = [g * 0.3 + 0.02, g * 0.27 + 0.018, g * 0.24 + 0.016];
      const deck = stone ? [g * 0.95, g * 0.92, g * 0.88] : [0.3, 0.29, 0.28];
      const th = clamp(small * 0.07, 0.22, 0.42); // half thickness of the walls

      // Walls stand round an open floor while the mass rises; joists go across, then the deck is laid over them.
      const foot = Math.max(q.y0, BASE), ph = clamp((y - foot) / Math.max(0.5, q.y1 - foot), 0, 1);
      const laid = smooth(0.68, 0.96, ph);
      const deep = (0.5 + 0.8 * smooth(0, 0.4, ph)) * room;
      const top = y + deep;

      W.seed = 0.4;
      patch(W, H, y + 0.04, pit, 1);
      // Walls round the rim, their outer face flush with the wall below.
      for (let i = 0; i < H.length; i++) {
        const a = H[i], b = H[(i + 1) % H.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 0.05) continue;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, ix = -uz * th, iz = ux * th, e = Math.min(th * 0.5, L * 0.3);
        W.seed = hash(i + 9);
        W.beam([a[0] + ix - ux * e * 0.2, y + deep / 2, a[1] + iz - uz * e * 0.2], [b[0] + ix + ux * e * 0.2, y + deep / 2, b[1] + iz + uz * e * 0.2], th, deep / 2, wall, 1);
      }
      // Shuttering on the outside of a concrete pour.
      if (stone) {
        const lo = Math.max(q.y0, y - 0.7 * room), o = 0.06;
        W.seed = 0.3;
        for (let i = 0; i < H.length; i++) {
          const a = H[i], b = H[(i + 1) % H.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 0.05) continue;
          const nx = ((b[1] - a[1]) / L) * o, nz = (-(b[0] - a[0]) / L) * o;
          W.quad([b[0] + nx, lo, b[1] + nz], [a[0] + nx, lo, a[1] + nz], [a[0] + nx, top - 0.02, a[1] + nz], [b[0] + nx, top - 0.02, b[1] + nz], BOARD, 1);
        }
      }
      // Joists span the short way; the deck advances along the long way.
      const alongX = q.w >= q.d;
      const ax = alongX ? 1 : 0, az = alongX ? 0 : 1, a0 = alongX ? x0 : z0, a1 = alongX ? x1 : z1, mid = alongX ? (z0 + z1) / 2 : (x0 + x1) / 2;
      const at = (u, v) => (alongX ? [u, 0, v] : [v, 0, u]);
      const lim = a0 + (a1 - a0) * laid;
      const round = H.length > 10 && Math.abs(q.w - q.d) < 0.6;
      // A spine wall or girder down the middle of broad floors.
      if (small > 6 && !round) {
        const o = at((a0 + a1) / 2, mid), ch = chord(H, o[0], o[2], ax, az, th);
        const hh = deep * 0.7;
        if (ch && hh > 0.05) { W.seed = 0.6; W.beam([o[0] + ax * ch[0], y + hh / 2, o[2] + az * ch[0]], [o[0] + ax * ch[1], y + hh / 2, o[2] + az * ch[1]], th * 0.7, hh / 2, stone ? wall : TIMBER, 1); }
      }
      const gap = stone ? 2.6 : 1.8, m = Math.max(1, Math.round((a1 - a0) / gap) - 1);
      for (let i = 1; i <= m; i++) {
        const u = a0 + ((a1 - a0) * i) / (m + 1);
        if (laid > 0 && u < lim) continue;
        const o = at(u, mid), ch = chord(H, o[0], o[2], az, ax, th);
        if (!ch) continue;
        const part = stone && i % 2 === 1, g0 = 0.25 + (0.3 * i) / m, grow = part ? 1 : smooth(g0, g0 + 0.12, ph);
        if (grow < 0.05) continue;
        const hh = part ? deep * 0.65 : 0.12, yy = part ? y + hh / 2 : top - deep * 0.3;
        // Partitions stop short of one side here and there, leaving doorways.
        const door = part && ch[1] - ch[0] > 6 ? 1.8 : 0, flip = hash(i * 3.1 + q.s) < 0.5;
        const c0 = ch[0] + (flip ? door : 0), c1 = ch[1] - (flip ? 0 : door);
        const t1 = c0 + (c1 - c0) * grow;
        W.seed = hash(i + 5);
        W.beam([o[0] + az * c0, yy, o[2] + ax * c0], [o[0] + az * t1, yy, o[2] + ax * t1], part ? th * 0.65 : 0.2, part ? hh / 2 : hh, part ? wall : stone ? PLANK : [0.24, 0.2, 0.17], 1);
      }
      if (laid > 0.01) {
        const D2 = clip(H, ax, az, lim), dy = top - deep * 0.2;
        if (D2.length > 2) {
          W.seed = 0.5;
          patch(W, D2, dy, deck, 1);
          const o = at(lim, mid), ch = chord(H, o[0], o[2], az, ax, 0.05);
          if (ch) {
            const p0 = [o[0] + az * ch[0], o[2] + ax * ch[0]], p1 = [o[0] + az * ch[1], o[2] + ax * ch[1]];
            const A = alongX ? p1 : p0, B = alongX ? p0 : p1;
            W.quad([A[0], y, A[1]], [B[0], y, B[1]], [B[0], dy, B[1]], [A[0], dy, A[1]], deck, 0.6);
          }
          // Joints between the bays of the deck.
          for (let u = a0 + 2.4; u < lim - 0.3; u += 2.4) {
            const j = at(u, mid), cj = chord(H, j[0], j[2], az, ax, th * 1.5);
            if (!cj) continue;
            const P0 = (t, e) => [j[0] + az * t + ax * e, dy + 0.03, j[2] + ax * t + az * e];
            if (alongX) W.quad(P0(cj[0], -0.1), P0(cj[1], -0.1), P0(cj[1], 0.1), P0(cj[0], 0.1), deck, 0.7);
            else W.quad(P0(cj[0], 0.1), P0(cj[1], 0.1), P0(cj[1], -0.1), P0(cj[0], -0.1), deck, 0.7);
          }
        }
      }
      // Starter bars, stout enough to be seen.
      if (stone && q.bars && left > 0.8) {
        const up = 0.9 * room * (1 - laid);
        if (up > 0.1) for (let i = 0; i < q.bars.length; i += 2) {
          const b = q.bars[i], k = inset(H, q, b[0], b[1]);
          if (!k) continue;
          const x = q.cx + (b[0] - q.cx) * k, z = q.cz + (b[1] - q.cz) * k;
          W.beam([x, top - 0.1, z], [x, top + up * (0.7 + 0.5 * hash(i + q.s)), z], 0.09, 0.09, BAR, 1);
        }
      }
    }
  }

  /** The tactical map shows a borrowed tank-view site dressed for the view from above, until it goes home. */
  function aloft(v) {
    const S = v.site;
    if (!S) return;
    lend(S, false);
    ready(S);
    if (S.ground && !S.plainly) { S.ground.show(false); S.over = true; show(S, true); S.over = false; if (S.P.flat) for (const C of S.cutters) C.cut(levelAt(S.P, S.p)); }
    if (S.over || S.P.flat) return;
    if (!S.aloft) {
      S.aloftMembers = heavy(S.P);
      S.aloft = new Works(S.P.mat, S.aloftMembers.length * 36 + 9000, S.W.g.boundingSphere.radius);
      S.aloftAt = -1;
      S.obj.add(S.aloft.mesh);
    }
    if (S.aloftAt !== S.p) {
      const W = S.W, spots = S.spots;
      S.W = S.aloft; S.members = S.aloftMembers; S.over = true; S.spots = [];
      try { build(S, S.p); } finally { S.W = W; S.members = null; S.over = false; S.spots = spots; }
      S.aloftAt = S.p;
    }
    S.aloft.mesh.castShadow = S.W.mesh.castShadow;
    S.aloft.mesh.visible = true; S.W.mesh.visible = false;
  }
  function undress(S) { S.aloft.mesh.visible = false; S.W.mesh.visible = !S.lent; if (S.ground && !S.plainly && !S.lent) S.ground.show(true); }

  let allowance = 0;
  /** Once a frame, before buildings are synced: finished sites hand their models back. */
  function frame() {
    allowance = 1.2;
    if (!sites.size) return;
    for (const S of sites) if (S.over && S.b.buildProgress >= 1) close(S);
  }

  /** \`sync\` for the command view. \`zoom\` is the camera's; rebuilding shares a small budget a frame. */
  function overhead(three, b, v, dt, zoom, fx) {
    let S = v.site;
    if (b.buildProgress >= 1) { if (S) close(S); return false; }
    if (S === undefined || S === null) {
      THREE = three;
      try { S = open(b, v, true); } catch (e) { console.warn('site skipped', e); S = null; }
      if (!S) { v.site = false; return false; }
      S.wait = -1;
    }
    if (!S) return false;
    const p = clamp(b.buildProgress, 0, 1);
    S.wait -= dt;
    if (S.p < 0 || (p !== S.p && S.wait <= 0 && (allowance > 0 || S.wait < -1))) {
      const t0 = performance.now();
      build(S, p);
      const ms = performance.now() - t0;
      spent += ms; cuts++; allowance -= ms;
      S.wait = (zoom > 1.5 ? 0.08 : 0.16) * (1 + sites.size / 12);
    }
    if (fx && fx.work && dt > 0 && p < 0.9 && (S.emit -= dt) <= 0) {
      const P = S.P, o = S.obj.position, k = clamp((P.hx + P.hz) / 20, 0.6, 1.2);
      S.emit = (0.8 + Math.random() * 0.8) * (1 + sites.size / 6) / k;
      const s = S.spots.length ? S.spots[Math.floor(Math.random() * S.spots.length)] : null;
      if (s) fx.work(o.x + s[0], o.y + s[1] + 1.2, o.z + s[2], o.y + 0.5, k * 1.2);
    }
    return true;
  }

  /** For comparison: draw a tank-view site the plain way (true) or as js/fp/buildsite.js does. */
  function swap(S, plainly) {
    if (!S.ground || !!S.plainly === plainly) return;
    if (!S.pair) { const P = S.P; S.pair = [S.W, new Works(P.mat, P.members.length * 24 + 12000, S.W.g.boundingSphere.radius)]; S.pair[1].mesh.castShadow = S.v.shadow !== false; }
    S.ground.show(false); ready(S);
    S.plainly = plainly;
    if (plainly) { S.held = S.ground; S.ground = null; S.W = S.pair[1]; S.obj.add(S.W.mesh); show(S, true); build(S, S.p); S.ground = S.held; }
    else { S.obj.remove(S.W.mesh); S.W = S.pair[0]; show(S, false); S.ground.show(true); }
  }

  D.FPSite = {
    sync, levelAt, overhead, frame, aloft,
    /** Work out ahead, about `ms` at a time, how a site of this model goes up. True once ready. */
    prepare(three, obj, type, ms) { THREE = three; return planAhead(obj, type, ms); },
    /** How far up a building stands, as a share of its height. */
    share: (v) => (v.site && !v.site.lent ? v.site.built : v.obj.scale.y),
    clear() { for (const S of Array.from(sites)) close(S); if (D.FPBuildSite) D.FPBuildSite.clear(); },
    /** Show the whole model (true) or the site again (false). */
    lend(v, on) { if (v.site) lend(v.site, on); },
    /** Hand a half-built site over to fall as it stands. */
    release(v) {
      const S = v.site;
      if (!S) return null;
      lend(S, false); if (S.aloft) undress(S); forget(S); if (S.ground) S.ground.fall();
      return { dispose: () => { dispose(S); if (v.rubble) v.rubble.dispose(); } };
    },
    drop(v) { if (v.site) close(v.site); },
    stats: () => ({ count: sites.size, cutMs: cuts ? spent / cuts : 0, cuts }),
    /** What js/fp/airsite.js builds on. */
    kit: { swap, planOf: (three, obj, type) => ((THREE = three), planOf(obj, type)), partsOf, whenAt, send },
  };
})(typeof window !== 'undefined' ? window : globalThis);
