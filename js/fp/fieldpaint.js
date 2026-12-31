/**
 * Hand-brushed camouflage of its own for every tank in the tank view. Each tank draws one of
 * six schemes of its house, fixed by its id: lobed, angular, banded or dappled patches in four
 * colours, brushed outlines, flaked top coats and the odd replaced plate. Every scheme keeps the
 * mean brightness of the old livery, and the paint stays light under the black numbers.
 *
 * It is a branch of the ground armor shader, so it adds no program. It is on only while a
 * tank-view frame is drawn. D.FPFieldPaint.off = true or ?fieldpaint=0 restores the old paint.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const N = 256, LAYERS = 4, RANGE = 0.06, TAU = Math.PI * 2;
  const STYLES = ['lobes', 'angles', 'bands', 'dapple'];
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lum = (c) => 0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2];
  const lin = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
  const rng = (seed) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
  const hash = (id, k) => {
    let h = Math.imul((id | 0) ^ Math.imul(k, 0x9e3779b1), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const ownRandom = rng(246);
  function own(fn) {
    const r = Math.random;
    Math.random = ownRandom;
    try { return fn(); } finally { Math.random = r; }
  }

  // ---------- schemes ----------
  // The old liveries, whose mean brightness every scheme keeps.
  const OLD = {
    usa: ['#5c5634', '#6c6040', '#46472e'],
    ger: ['#5d5f55', '#6a5440', '#4c5444'],
    uk: ['#6b5a3e', '#5a4c34', '#7a6a4a'],
  };
  // style, outline, share of replaced plates, base and three top coats, replacement paint
  const SCHEMES = {
    usa: [
      [0, 0.9, 0.08, '#5a5a37', '#8e7c50', '#36442c', '#6b5036', '#6e5c40'],
      [2, 0.8, 0.1, '#5b5a38', '#928258', '#38472e', '#644c32', '#5f6244'],
      [1, 0.7, 0.2, '#5a5b3a', '#36432f', '#8e8050', '#725a38', '#6d5040'],
      [3, 0.45, 0.2, '#5c5b38', '#8a7a4a', '#364530', '#6e5236', '#7a6a4a'],
      [0, 0.2, 0.2, '#5c5b3b', '#38452c', '#848258', '#86704a', '#6a5440'],
      [1, 0.9, 0.15, '#58583b', '#948254', '#344336', '#6e5638', '#5a6244'],
    ],
    ger: [
      [1, 1.0, 0.1, '#5f6560', '#8a5536', '#3f5638', '#9a8a60', '#7a4e3c'],
      [0, 0.9, 0.08, '#5e6560', '#3e543b', '#8a5838', '#97885e', '#6c6e66'],
      [2, 0.85, 0.1, '#5e6562', '#8c5738', '#40553a', '#9c8e62', '#7c4e3c'],
      [3, 0.5, 0.2, '#606761', '#8a573a', '#3e543a', '#948862', '#6f746c'],
      [0, 0.2, 0.2, '#5d655f', '#88583c', '#42543a', '#8c7c58', '#827a60'],
      [1, 0.6, 0.2, '#62685f', '#84553c', '#3e503a', '#948862', '#80583f'],
    ],
    uk: [
      [0, 0.9, 0.08, '#6d5d42', '#525c3c', '#9c8a60', '#4b3a2c', '#74604a'],
      [2, 0.8, 0.1, '#6e5e43', '#9e8e60', '#51593a', '#6a4a34', '#5e6246'],
      [1, 0.8, 0.2, '#6f6144', '#505e40', '#a09062', '#5c4232', '#6e5442'],
      [3, 0.45, 0.2, '#6d5d42', '#4b3c2e', '#96885e', '#566340', '#7c644a'],
      [0, 0.2, 0.2, '#6c5c42', '#948860', '#4e4236', '#5a6748', '#8c7a5c'],
      [2, 0.9, 0.15, '#6d5c40', '#504036', '#a29062', '#525c3e', '#686a4c'],
    ],
  };
  const oldMean = (n) => {
    const [b, a, c] = OLD[n].map(lin);
    return lum(b) + 1.2 * (0.49 * (lum(a) - lum(b)) + 0.17 * (lum(c) - lum(b)));
  };

  const oldHue = (n) => {
    const [b, a, c] = OLD[n].map(lin), m = oldMean(n);
    return b.map((v, i) => Math.max(0.002, v + 1.2 * (0.49 * (a[i] - v) + 0.17 * (c[i] - v))) / m);
  };

  // ---------- baking ----------
  /** Stands alone, so that a worker can run it. */
  function baker() {
    const N = 256, LAYERS = 4, RANGE = 0.06, TAU = Math.PI * 2;
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const rng = (seed) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); };
    function noise(seed, n) {
      const r = rng(seed), g = new Float32Array(n * n);
      for (let i = 0; i < g.length; i++) g[i] = r();
      // Every look-up is on the same grid of texels, so its weights are worked out once.
      const w = new Float64Array(N), c0 = new Int32Array(N), c1 = new Int32Array(N);
      for (let t = 0; t < N; t++) {
        const x = ((t + 0.5) / N) * n, i = Math.floor(x), a = x - i;
        w[t] = a * a * (3 - 2 * a);
        c0[t] = ((i % n) + n) % n; c1[t] = (c0[t] + 1) % n;
      }
      const row = new Float64Array(N);
      let at = -1;
      return (x, y) => {
        if (y !== at) {
          at = y;
          const b = w[y], r0 = c0[y] * n, r1 = c1[y] * n;
          for (let t = 0; t < N; t++) {
            const a = w[t], i0 = c0[t], i1 = c1[t];
            const p = g[r0 + i0] + (g[r0 + i1] - g[r0 + i0]) * a, q = g[r1 + i0] + (g[r1 + i1] - g[r1 + i0]) * a;
            row[t] = p + (q - p) * b - 0.5;
          }
        }
        return row[x];
      };
    }

    /** Signed distance of each coat from the nearest of the others. */
    function apart(dist, out) {
      const a = dist[0], b = dist[1], c = dist[2], d = dist[3];
      out[0] = (Math.min(b, c, d, 9) - a) * 0.5;
      out[1] = (Math.min(a, c, d, 9) - b) * 0.5;
      out[2] = (Math.min(a, b, d, 9) - c) * 0.5;
      out[3] = (Math.min(a, b, c, 9) - d) * 0.5;
    }

    function cells(seed, k, warp, stretch) {
      const r = rng(seed), P = [];
      const want = [0.4, 0.25, 0.22, 0.13];
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) P.push({ x: (i + 0.15 + 0.7 * r()) / k, y: (j + 0.15 + 0.7 * r()) / k, c: 0, w: (r() - 0.5) * 0.4 / k });
      const wrap = (d) => d - Math.round(d);
      const count = [0, 0, 0, 0];
      P.forEach((p, i) => {
        const near = new Set();
        for (let j = 0; j < i; j++) if (Math.hypot(wrap(P[j].x - p.x), wrap(P[j].y - p.y)) < 1.5 / k) near.add(P[j].c);
        let best = 0, bs = -1e9;
        for (let c = 0; c < 4; c++) {
          const s = want[c] * (i + 1) - count[c] - (near.has(c) ? 5 : 0) + r() * 0.8;
          if (s > bs) { bs = s; best = c; }
        }
        p.c = best; count[best]++; if (!best) p.w -= 0.08 / k;
      });
      const a = noise(seed + 1, 5), b = noise(seed + 2, 5), c = noise(seed + 3, 11), d = noise(seed + 4, 11);
      const dist = new Float32Array(4);
      // The 25 cells around each, the nearest first, so that the farther ones can be passed over.
      const ring = [];
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) ring.push([i, j]);
      ring.sort((p, q) => p[0] * p[0] + p[1] * p[1] - q[0] * q[0] - q[1] * q[1]);
      const around = new Int32Array(k * k * 25);
      for (let cj = 0; cj < k; cj++) for (let ci = 0; ci < k; ci++) for (let m = 0; m < 25; m++) {
        around[(cj * k + ci) * 25 + m] = ((((cj + ring[m][1]) % k) + k) % k) * k + ((((ci + ring[m][0]) % k) + k) % k);
      }
      const px = Float64Array.from(P, (p) => p.x), py = Float64Array.from(P, (p) => p.y), pw = Float64Array.from(P, (p) => p.w), pc = Uint8Array.from(P, (p) => p.c);
      const reach = new Float64Array(4), least = new Float64Array(k * k * 25);
      for (let cj = 0; cj < k; cj++) for (let ci = 0; ci < k; ci++) for (let m = 0; m < 25; m++) {
        const p = around[(cj * k + ci) * 25 + m];
        const ax = Math.max(0, Math.abs(wrap(px[p] - (ci + 0.5) / k)) - 0.5 / k), ay = Math.max(0, Math.abs(wrap(py[p] - (cj + 0.5) / k)) - 0.5 / k) * stretch;
        least[(cj * k + ci) * 25 + m] = Math.sqrt(ax * ax + ay * ay) + pw[p] - 1e-6;
      }
      return (x, y, out) => {
        const u = (x + 0.5) / N + warp * (a(x, y) + 0.45 * c(x, y)), v = (y + 0.5) / N + warp * (b(x, y) + 0.45 * d(x, y));
        dist[0] = dist[1] = dist[2] = dist[3] = 9;
        reach[0] = reach[1] = reach[2] = reach[3] = 9;
        const ci = Math.floor(u * k), cj = Math.floor(v * k);
        const o = ((((cj % k) + k) % k) * k + (((ci % k) + k) % k)) * 25;
        for (let m = o; m < o + 25; m++) {
          const p = around[m], coat = pc[p];
          if (least[m] > reach[coat]) continue;
          const dx = wrap(u - px[p]), dy = wrap(v - py[p]) * stretch, e = Math.sqrt(dx * dx + dy * dy) + pw[p];
          if (e < dist[coat]) { dist[coat] = e; reach[coat] = e; }
        }
        apart(dist, out);
      };
    }

    function bands(seed) {
      const seq = [0, 1, 2, 0, 3, 1, 0, 2, 3], wid = [0.12, 0.14, 0.12, 0.12, 0.09, 0.11, 0.1, 0.11, 0.09];
      const edges = [0];
      for (const w of wid) edges.push(edges[edges.length - 1] + w);
      const a = noise(seed + 1, 4), b = noise(seed + 2, 8), c = noise(seed + 3, 5), d = noise(seed + 4, 6);
      const dist = new Float32Array(4);
      const mids = seq.map((_, i) => (edges[i] + edges[i + 1]) / 2);
      return (x, y, out) => {
        const X = (x + 0.5) / N, Y = (y + 0.5) / N;
        const t = X + Y + 0.22 * a(x, y) + 0.08 * b(x, y) + 0.05 * Math.sin(TAU * (Y * 2 - X));
        const f = t - Math.floor(t);
        dist[0] = dist[1] = dist[2] = dist[3] = 9;
        for (let i = 0; i < seq.length; i++) {
          const q = f - mids[i];
          const e = (Math.abs(q - Math.round(q)) - wid[i] / 2) * 0.7;
          if (e < dist[seq[i]]) dist[seq[i]] = e;
        }
        // Breaks in the bands, where the base coat crosses them.
        const cut = (c(x, y) + 0.5 * d(x, y) - 0.34) * 0.35;
        dist[0] = Math.min(dist[0], -cut); for (let i = 1; i < 4; i++) dist[i] = Math.max(dist[i], cut);
        apart(dist, out);
      };
    }

    function* baking() {
      const out = new Uint8Array(N * N * 4 * LAYERS);
      const makers = [cells(11, 6, 0.16, 1.25), cells(21, 6, 0.03, 1.3), bands(31), cells(41, 8, 0.09, 1.1)];
      const r = rng(51), brush = new Float32Array(N * N);
      // Overlapping strokes of a broad brush, each with its own bristle lines.
      for (let s = 0; s < 700; s++) {
        const cx = r() * N, cy = r() * N, a = r() * Math.PI, ca = Math.cos(a), sa = Math.sin(a), L = 8 + r() * 12, W = 3 + r() * 3;
        const tone = (r() - 0.5) * 0.8, f = 1.5 + r() * 1.5, ph = r() * 6;
        const R = Math.ceil(L + W), fy = Math.floor(cy) + N, fx = Math.floor(cx) + N;
        const rx = Math.min(R, Math.ceil(L * Math.abs(ca) + W * Math.abs(sa)) + 1), ry = Math.min(R, Math.ceil(L * Math.abs(sa) + W * Math.abs(ca)) + 1);
        for (let j = -ry; j <= ry; j++) for (let i = -rx, o0 = ((fy + j) & (N - 1)) * N; i <= rx; i++) {
          const u = i * ca + j * sa, v = j * ca - i * sa;
          if (Math.abs(u) > L || Math.abs(v) > W) continue;
          const k = Math.min(1, (L - Math.abs(u)) / 3, (W - Math.abs(v)) / 1.2) * 0.6;
          const o = o0 + ((fx + i) & (N - 1));
          brush[o] += (tone + 0.35 * Math.sin(v * f + ph) - brush[o]) * k;
        }
        if (s % 50 === 49) yield;
      }
      let mean = 0, sq = 0;
      for (let i = 0; i < brush.length; i++) mean += brush[i];
      mean /= brush.length;
      for (let i = 0; i < brush.length; i++) sq += (brush[i] - mean) ** 2;
      const sd = Math.sqrt(sq / brush.length) || 1;
      const wob = noise(61, 32), wob2 = noise(62, 64), S = new Float32Array(4), sh = [];
      const edge = new Float64Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) edge[y * N + x] = 0.005 * wob(x, y) + 0.003 * wob2(x, y);
      yield;
      for (let l = 0; l < LAYERS; l++) {
        const cnt = [0, 0, 0, 0];
        let line = 0;
        for (let y = 0; y < N; y++) {
          for (let x = 0; x < N; x++) {
            makers[l](x, y, S);
            const w = edge[y * N + x];
            let top = 0;
            for (let c = 1; c < 4; c++) if (S[c] > S[top]) top = c;
            cnt[top]++;
            if (S[top] < 0.005) line++;
            const o = (l * N * N + y * N + x) * 4;
            for (let c = 1; c < 4; c++) out[o + c - 1] = Math.round(255 * clamp(0.5 + 0.5 * (S[c] + w) / RANGE, 0, 1));
            out[o + 3] = Math.round(255 * clamp(0.5 + 0.2 * (brush[((y + l * 61) & (N - 1)) * N + ((x + l * 97) & (N - 1))] - mean) / sd, 0, 1));
          }
          if (y % 8 === 7) yield;
        }
        sh.push({ c: cnt.map((c) => c / (N * N)), line: line / (N * N) });
      }
      return { data: out, shares: sh };
    }


    return baking();
  }

  let data = null, job = null, tex = null, shares = null, looks = null;
  let worker = null, workerUrl = null, workerAt = 0;

  function stopWorker() {
    try { if (worker) worker.terminate(); } catch (e) { /* gone already */ }
    try { if (workerUrl) global.URL.revokeObjectURL(workerUrl); } catch (e) { /* gone already */ }
    worker = workerUrl = null;
  }
  /** The same bake on another thread, while the page loads. Without one it runs here as before. */
  function startWorker() {
    try {
      if (typeof global.Worker !== 'function' || typeof global.Blob !== 'function' || !global.URL || !global.URL.createObjectURL || !global.document) return;
      const src = "'use strict'; try { const it = (" + baker.toString() + ")(); let r = it.next(); while (!r.done) r = it.next(); postMessage(r.value, [r.value.data.buffer]); } catch (e) { postMessage(null); }";
      workerUrl = global.URL.createObjectURL(new global.Blob([src], { type: 'text/javascript' }));
      worker = new global.Worker(workerUrl);
      workerAt = performance.now();
      worker.onmessage = (e) => {
        const r = e && e.data;
        stopWorker();
        if (data || broken || !r || !r.data || r.data.length !== N * N * 4 * LAYERS || !Array.isArray(r.shares) || r.shares.length !== LAYERS) return;
        try {
          const t0 = performance.now();
          data = r.data; shares = r.shares; job = null;
          build();
          stats.bakes++; stats.worker = 1;
          stats.ms += performance.now() - t0;
        } catch (err) { drop(err); }
      };
      worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); stopWorker(); };
      worker.onmessageerror = stopWorker;
    } catch (e) { stopWorker(); }
  }

  function build() {
    const L = {};
    for (const n of Object.keys(SCHEMES)) {
      const base = lin(OLD[n][0]), want = oldMean(n);
      L[n] = SCHEMES[n].map(([style, line, repair, ...hex]) => {
        const S = shares[style], C = hex.slice(0, 4).map(lin), rep = lin(hex[4]);
        let m = 0;
        C.forEach((c, i) => { m += lum(c) * S.c[i]; });
        m *= 1 - line * S.line * 0.7;
        const k = (want * 1.02) / m;
        for (const c of C) for (let i = 0; i < 3; i++) c[i] = Math.min(1, c[i] * k);
        // No coat is so dark that the plate under it is lost.
        let lift = 0, rest = 0;
        const low = want * 0.45, up = C.map((c) => lum(c) < low);
        C.forEach((c, i) => { const l = lum(c); if (up[i]) { for (let j = 0; j < 3; j++) c[j] *= low / l; lift += (low - l) * S.c[i]; } else rest += l * S.c[i]; });
        if (lift) C.forEach((c, i) => { if (!up[i]) for (let j = 0; j < 3; j++) c[j] *= 1 - lift / rest; });
        const rk = (want * 1.05) / lum(rep);
        for (let i = 0; i < 3; i++) rep[i] = Math.min(1, rep[i] * rk);
        const avg = () => [0, 1, 2].map((i) => C.reduce((s, c, j) => s + c[i] * S.c[j], 0) * (1 - line * S.line * 0.7));
        // Seen from afar, every scheme keeps the hue of its house.
        const was = avg(), hue = oldHue(n), shift = was.map((v, i) => 1 + 0.8 * ((hue[i] * lum(was)) / v - 1));
        for (const c of C) { const l = lum(c); for (let i = 0; i < 3; i++) c[i] *= shift[i]; const q = l / lum(c); for (let i = 0; i < 3; i++) c[i] = Math.min(1, c[i] * q); }
        const mean = avg();
        const light = C.reduce((a, c) => (lum(c) > lum(a) ? c : a));
        return { style, line, repair, C, rep, mean, base, light, want };
      });
    }
    looks = L;
  }

  // ---------- per tank ----------
  const SLOTS = 13;
  const U = { fpTex: { value: null }, fpOn: { value: 0 }, fpL: { value: new Float32Array(SLOTS * 4) } };
  const NONE = new Float32Array(SLOTS * 4);
  const stats = { bakes: 0, ms: 0, worst: 0, bound: 0, ahead: 0, spliced: 0, failed: 0, error: '', worker: 0, spot: 0 };
  const tanks = new WeakMap(), parts = new WeakMap(), byId = new Map();
  const kept = new WeakSet();
  let mats = [];
  let off = false, live = false, broken = false, seen = null, looks2 = 0, checked = false;

  /** The scheme a tank wears. Neighbours in id never share one. */
  const schemeOf = (id) => {
    const n = Math.abs(id | 0);
    return (n + Math.floor(n / 6) * 2 + (Math.floor(n / 6) % 3)) % 6;
  };
  function lookOf(nation, id) {
    if (!looks || !looks[nation]) return null;
    const key = nation + id;
    if (byId.has(key)) return byId.get(key);
    const s = schemeOf(id), L = looks[nation][s], h = (k) => hash(id, k);
    const a = (h(1) - 0.5) * 0.9 + (h(2) < 0.5 ? 0 : Math.PI), flip = h(3) < 0.5 ? -1 : 1;
    const v = new Float32Array(SLOTS * 4);
    v.set([h(4), h(5), L.style, 1 / (5.4 + 1.4 * h(6))], 0);
    v.set([Math.cos(a), Math.sin(a), flip, L.line * (0.9 + 0.1 * h(7))], 4);
    L.C.forEach((c, i) => v.set(c, 8 + i * 4));
    v[11] = L.repair * (0.8 + 0.5 * h(8));
    v[15] = h(9) * 40;
    v[19] = L.want;
    v[23] = 0.8 + 0.4 * h(10);
    v.set(L.rep, 24); v[27] = lum(L.base);
    v.set(L.mean, 28); v[31] = lum(L.light);
    const o = { s, v, name: STYLES[L.style] };
    byId.set(key, o);
    return o;
  }

  function finish() {
    if (!job && data) return true;
    stopWorker();
    if (!job) job = baker();
    let r = job.next();
    while (!r.done) r = job.next();
    baked(r.value);
    stats.spot++;
    return true;
  }
  function baked(r) {
    data = r.data; shares = r.shares;
    job = null;
    build();
    stats.bakes++;
  }
  function texture(THREE) {
    if (tex) return tex;
    if (!THREE || !THREE.DataArrayTexture) throw new Error('no array texture');
    tex = own(() => {
      const t = new THREE.DataArrayTexture(data, N, N, LAYERS);
      t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true; t.anisotropy = 4; t.unpackAlignment = 1;
      t.needsUpdate = true;
      return t;
    });
    U.fpTex.value = tex;
    return tex;
  }
  function ready(THREE) {
    if (broken) return false;
    try {
      const t0 = performance.now(), had = !!tex;
      finish();
      texture(THREE);
      if (!had) stats.ms += performance.now() - t0;
      return true;
    } catch (e) { drop(e); return false; }
  }

  /** Ahead of the first entry: one slice of the bake. Returns the texture once it is done. */
  function prepare(THREE, game, ms = 2) {
    if (broken) return null;
    try {
      if (!data && worker) {
        if (ms !== Infinity && performance.now() - workerAt < 3000) return false;
        stopWorker();
      }
      if (!data) {
        const t0 = performance.now();
        if (!job) job = baker();
        let r = job.next();
        while (!r.done) {
          if (performance.now() - t0 > ms) { const e = performance.now() - t0; stats.ms += e; stats.worst = Math.max(stats.worst, e); return false; }
          r = job.next();
        }
        baked(r.value);
        const e = performance.now() - t0;
        stats.ms += e; stats.worst = Math.max(stats.worst, e);
      }
      if (!ready(THREE)) return null;
      if (game && D.FPWW1 && D.FPWW1.nationOf) for (const u of game.units || []) {
        if (!D.FPWW1.has(u.type)) continue;
        if (lookOf(D.FPWW1.nationOf(u.owner), u.id)) stats.ahead++;
      }
      return tex;
    } catch (e) { drop(e); return null; }
  }

  const lodIn = (o) => o && o.children.find((c) => c.isLOD && c.levels && c.levels.length);
  function nearest(o, root) {
    for (let q = o.parent; q && q !== root; q = q.parent) {
      if (parts.has(q)) return parts.get(q);
      const L = q.isLOD ? q : lodIn(q);
      const v = L && parts.get(L.levels[0].object);
      if (v) return v;
    }
    return null;
  }
  function bind(root, id, THREE) {
    if (broken || !root || !root.userData || !root.userData.nation) return;
    try {
      const lod = root.children && root.children[0];
      if (!lod || !lod.isLOD || !ready(THREE)) return;
      const look = lookOf(root.userData.nation, id);
      if (!look) return;
      const spots = D.FPWW1 && D.FPWW1.numberSpots ? D.FPWW1.numberSpots(root) || [] : [];
      const turret = root.children.find((c) => c.name === 'turret');
      const put = (L, x, y, z, host) => {
        if (!L) return;
        const v = look.v.slice();
        v.set([x, y, z, 1], 32);
        let k = 0;
        for (const s of spots) {
          if (k >= 4 || !s.m || (s.host || 0) !== host) continue;
          const e = s.m.elements, ox = host && turret ? turret.position.x : 0, oy = host && turret ? turret.position.y : 0, oz = host && turret ? turret.position.z : 0;
          v.set([e[12] + ox, e[13] + oy, e[14] + oz, Math.max(0.3, (s.w || 0.5) * 0.6)], 36 + k * 4);
          k++;
        }
        for (const l of L.levels) if (l.object) parts.set(l.object, v);
      };
      put(lod, 0, 0, 0, 0);
      for (const c of root.children) {
        if (c.isLOD || !c.children.length) continue;
        const host = c === turret && spots.some((s) => s.host) ? 1 : 0;
        put(lodIn(c), c.position.x, c.position.y, c.position.z, host);
        const gun = c.children.find((q) => q.name === 'gun');
        if (gun) put(lodIn(gun), c.position.x + gun.position.x, c.position.y + gun.position.y, c.position.z + gun.position.z, -1);
      }
      const hull = parts.get(lod.levels[0].object);
      // Any other armor on this tank wears the paint of the part it sits on.
      root.traverse((o) => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.rim || parts.has(o)) return;
        parts.set(o, nearest(o, root) || hull);
      });
      tanks.set(root, { id, look, hull });
      stats.bound++;
    } catch (e) { drop(e); }
  }

  /** Before each draw: this part's own values. */
  function at(mesh, m, renderer, root) {
    let v = mesh && parts.get(mesh);
    if (!v && mesh && root && tanks.has(root)) {
      // A stand-in lent by a dissolve.
      v = nearest(mesh, root) || tanks.get(root).hull;
      parts.set(mesh, v);
    }
    v = v || NONE;
    U.fpL.value = v;
    if (renderer && !broken && m) {
      seen = renderer;
      if (!kept.has(m)) keep(m);
      const p = renderer.properties && renderer.properties.get(m).currentProgram;
      if (p && p.diagnostics && p.diagnostics.runnable === false) drop(new Error('armor shader failed'));
    }
    return v;
  }

  // ---------- shading ----------
  const GATE = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 2';
  const PARS = `
${GATE}
uniform mediump sampler2DArray fpTex; uniform float fpOn; uniform vec4 fpL[${SLOTS}];
float fpGloss = 0.0, fpRelief = 0.0; vec2 fpDx = vec2(0.0), fpDy = vec2(0.0);
// The plate of the armor texture under uv, numbered across the whole hull.
float fpPlate(vec2 uv) {
  vec2 t = vec2(uv.x, 1.0 - uv.y), f = fract(t), o = floor(t);
  float row = f.y < 0.059 || f.y > 0.733 ? 2.0 : f.y < 0.352 ? 0.0 : 1.0;
  vec2 e = row < 0.5 ? vec2(0.036, 0.446) : row < 1.5 ? vec2(0.212, 0.719) : vec2(0.124, 0.583);
  if (f.y < 0.059) o.y -= 1.0;
  float c = f.x > e.x && f.x < e.y ? 1.0 : 0.0;
  if (f.x < e.x) o.x -= 1.0;
  return kh(vec3(o * 3.0 + vec2(c, row), fpL[3].w + 0.37));
}
vec2 fpLay(vec3 q) {
  vec2 w = vec2(q.z + q.x * 0.85, q.y + q.x * 0.75);
  w = vec2(fpL[1].x * w.x - fpL[1].y * w.y, fpL[1].y * w.x + fpL[1].x * w.y);
  w.x *= fpL[1].z;
  return w * fpL[0].w;
}
vec3 fpPaint(vec3 col, vec3 p, vec2 uv, bool plate, float px, float age, float flake, float bristle) {
  vec3 q = p + fpL[8].xyz;
  vec2 t = fpLay(q) + fpL[0].xy;
  vec4 f = textureGrad(fpTex, vec3(t, fpL[0].z), fpDx, fpDy);
  vec3 s = (f.rgb * 2.0 - 1.0) * ${RANGE.toFixed(3)} / fpL[0].w;
  float br = textureGrad(fpTex, vec3(t * 2.0 + 0.31, fpL[0].z), fpDx * 2.0, fpDy * 2.0).a - 0.5;
  float br2 = f.a - 0.5;
  float calm = 1.0 - smoothstep(0.008, 0.035, px);
  s += (br * 0.035 + bristle * 0.05) * calm;
  float e = max(0.008, px * 0.9);
  float s0 = -max(s.x, max(s.y, s.z));
  vec4 k = smoothstep(-e, e, vec4(s0, s));
  k /= max(k.x + k.y + k.z + k.w, 1e-3);
  vec3 c0 = fpL[2].rgb;
  vec3 c = c0 * k.x + fpL[3].rgb * k.y + fpL[4].rgb * k.z + fpL[5].rgb * k.w;
  float top = 1.0 - k.x;
  float edge = max(s0, max(s.x, max(s.y, s.z)));
  // Each coat went on with its own brush and has faded in its own way.
  float tone = dot(k, vec4(0.0, 0.06, -0.04, 0.03));
  c *= 1.0 + (br * 0.32 * calm + br2 * 0.3) * fpL[5].w + tone * br2 * 2.0;
  // Top coats flake away and show the base coat.
  float fl = smoothstep(0.78 - px, 0.86 + px, flake + age * 0.08 + 0.12 * (1.0 - smoothstep(0.0, 0.08, edge)));
  fl *= top * (0.45 + 0.4 * age) * (1.0 - smoothstep(0.02, 0.08, px) * 0.6);
  c = mix(c, c0 * 1.04, fl);
  // Outlines brushed along the seams of the patches.
  float lw = 0.032 + br * 0.02, le = max(0.006, px * 0.8);
  float ln = (1.0 - smoothstep(lw - le, lw + le, edge)) * min(1.0, lw / le);
  ln *= fpL[1].w * (1.0 - fl * 0.6) * clamp(0.95 + br2 * 0.4, 0.0, 1.0);
  c *= 1.0 - ln * 0.78;
  // Far off, the patches settle toward their mean.
  c = mix(c, fpL[7].rgb, smoothstep(0.06, 0.2, px) * 0.7);
  float keep = 0.0;
  for (int i = 9; i < ${SLOTS}; i++) {
    vec4 n = fpL[i];
    if (n.w <= 0.0) continue;
    vec3 d = abs(q - n.xyz);
    float r = length(d * vec3(1.0, 1.5, 1.0)) + br2 * 0.12;
    keep = max(keep, 1.0 - smoothstep(n.w * 0.8, n.w + 0.2, r));
  }
  // A replaced plate, in plain paint of another batch.
  float h = fpPlate(uv);
  float rep = plate ? step(h, fpL[2].w) * (1.0 - keep) : 0.0;
  vec3 rc = (h < fpL[2].w * 0.6 ? fpL[6].rgb : c0 * 1.08) * (1.0 + br * 0.4 * calm + br2 * 0.3);
  c = mix(c, rc, rep * 0.92);
  c *= plate ? 0.95 + 0.1 * fract(h * 7.31) : 1.0;
  // Under the black numbers the paint stays light enough to read them.
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  float need = fpL[4].w * 1.05;
  c = mix(c, c * max(1.0, need / max(l, 1e-3)), keep);
  c = mix(c, fpL[7].rgb * 1.05, keep * 0.15);
  fpGloss = (br * 0.25 * calm + top * 0.04 - rep * 0.08 + fl * 0.05);
  fpRelief = (br * 0.5 * calm + ln * 0.2);
  c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 1.0);
  return c * clamp(dot(col, vec3(0.3, 0.6, 0.1)) / max(fpL[6].w, 1e-3), 0.75, 1.25);
}
#endif
`;
  const FROM = 'if (camoK > 0.0 && vS.w > 0.0) {';
  const TO = 'col *= 1.0 - ln * camoLine * 0.7;';
  const ROUGH = 'float paintR = 0.4 + (oc.g - 0.62) * 0.8 + sk.b * 0.45 + fade * 0.1 + g * 0.12 + runs * 0.25 + mid * 0.6;';
  const RELIEF = 'kB = mix(kB, md.rg * 0.6, wear * 0.7);';
  const BODY = `
${GATE}
if (fpOn > 0.5 && fpL[8].w > 0.5 && camoK > 0.0 && vS.w > 0.0) {
  col = fpPaint(col, vP, uv, plate && !own, px, age, wr.r, det.r);
} else
#endif
`;
  const LAY = `\n${GATE}\nfpDx = dFdx(fpLay(vP)); fpDy = dFdy(fpLay(vP));\n#endif\n`;
  const PX = 'float px = length(fwidth(vP));';
  const GLOSS = `\n${GATE}\npaintR += fpGloss;\n#endif\n`;
  const BUMP = `\n${GATE}\nkB += vec2(fpRelief, -fpRelief * 0.6) * 0.25;\n#endif\n`;

  function splice(body) {
    const a = body.indexOf(FROM), b = body.indexOf(TO, a);
    if (a < 0 || b < 0) return null;
    const end = body.indexOf('}', b);
    if (end < 0) return null;
    let s = body.slice(0, a) + BODY + '{' + body.slice(a, end + 1) + '}' + body.slice(end + 1);
    if (!s.includes(ROUGH) || !s.includes(RELIEF) || !s.includes(PX)) return null;
    return s.replace(PX, () => PX + LAY).replace(ROUGH, () => ROUGH + GLOSS).replace(RELIEF, () => RELIEF + BUMP);
  }

  function keep(m) {
    if (!m || kept.has(m)) return;
    kept.add(m);
    if (mats.length > 64) mats = mats.filter((w) => w.deref());
    if (typeof WeakRef === 'function') mats.push(new WeakRef(m));
    const key = m.customProgramCacheKey;
    m.customProgramCacheKey = () => key.call(m) + (broken ? '-fp0' : '');
  }
  function uniforms(u, m) {
    keep(m);
    Object.assign(u, U);
    return U;
  }

  /** The ground armor body with the new paint, or the body as it was. */
  function dress(sh, body, THREE) {
    if (broken || !ready(THREE)) return body;
    try {
      const s = splice(body);
      if (!s || !sh.fragmentShader.includes('#include <common>')) { drop(new Error('armor anchor missing')); return body; }
      stats.spliced++;
      return s;
    } catch (e) { drop(e); return body; }
  }

  // ---------- the wreck keeps its paint ----------
  const WFROM = 'if (camoK > 0.0 && vS.w > 0.0 && f < 0.4) {';
  const WTO = 'col = mix(mix(col, camoA, a1), camoB, smoothstep(0.56 - e, 0.56 + e, n2) * (1.0 - a1));';
  function wreck(sh, body, THREE) {
    if (broken || !ready(THREE)) return body;
    const a = body.indexOf(WFROM), b = body.indexOf(WTO, a);
    if (a < 0 || b < 0 || !body.includes(PX) || !sh.fragmentShader.includes('#include <common>')) return body;
    const end = b + WTO.length;
    const close = body.indexOf('}', end);
    return (body.slice(0, a) + `
${GATE}
if (fpOn > 0.5 && fpL[8].w > 0.5 && camoK > 0.0 && vS.w > 0.0) {
  if (f < 0.4) col = fpPaint(col, vP, uv, plate, px, 0.5, wr.r, det.r);
} else
#endif
{` + body.slice(a, close + 1) + '}' + body.slice(close + 1)).replace(PX, () => PX + LAY);
  }
  function wreckUniforms(u, m) {
    keep(m);
    u.fpTex = U.fpTex; u.fpOn = U.fpOn;
    u.fpL = { value: NONE };
  }
  function inherit(u, root) {
    if (!u || !u.fpL) return;
    const t = root && tanks.get(root);
    u.fpL.value = t && t.hull ? t.hull : NONE;
  }
  /** Before each draw of a wreck: the paint that part wore. */
  function burnt(mesh, m, renderer, root) {
    const u = m.userData.scorch;
    if (!u || !u.fpL) return;
    const t = tanks.get(root);
    const v = (t && (parts.get(mesh) || t.hull)) || NONE;
    u.fpL.value = v;
    if (!renderer || !renderer.state || (D.FPPrelink && D.FPPrelink.walking)) return;
    if (!broken) {
      if (!kept.has(m)) keep(m);
      const p = renderer.properties && renderer.properties.get(m).currentProgram;
      if (p && p.diagnostics && p.diagnostics.runnable === false) drop(new Error('wreck shader failed'));
    }
    if (D.FPArmor && D.FPArmor.send) { D.FPArmor.send(renderer, m, 'fpL', v); D.FPArmor.send(renderer, m, 'fpOn', U.fpOn.value); }
  }

  function drop(e) {
    if (!broken) { stats.failed++; stats.error = String((e && e.message) || e); }
    broken = true;
    stopWorker();
    U.fpOn.value = 0;
    if (stats.spliced) for (const w of mats) { const m = w.deref(); if (m) m.needsUpdate = true; }
  }
  const sync = () => { U.fpOn.value = live && !off && !broken ? 1 : 0; };
  try { if (global.location && /[?&]fieldpaint=0\b/.test(global.location.search || '')) off = true; } catch (e) { /* on */ }

  const api = {
    U, stats, pars: () => (broken ? '' : PARS), STYLES, SCHEMES, GATE, PARS, prepare, bind, at, dress, uniforms, splice, wreck, wreckUniforms, inherit, burnt, drop,
    schemeOf, lookOf, oldMean,
    of: (root) => tanks.get(root) || null,
    part: (mesh) => parts.get(mesh) || null,
    shares: () => shares,
    baked: () => data,
    baking: () => !!worker,
    begin() {
      if (!broken && !checked) for (const w of mats) {
        const m = w.deref(), r = seen, q = m && r && r.properties.get(m).currentProgram;
        if (q && q.diagnostics && q.diagnostics.runnable === false) { drop(new Error('armor shader failed')); break; }
      }
      if (seen && ++looks2 > 30) checked = true;
      live = true; sync();
    },
    end() { live = false; sync(); },
    get off() { return off; },
    set off(v) { off = !!v; sync(); },
    get broken() { return broken; },
  };
  D.FPFieldPaint = api;
  startWorker();
})(typeof window !== 'undefined' ? window : globalThis);
