/* global Dune2 */
/**
 * Blast marks on bedrock and concrete paving in the tank view. They ride in the
 * mesh of js/fp/craters.js, which keeps their lifetime, overlap and erasure and
 * lends them its lighting; js/fp/airfield.js never asks for them.
 * A shell on hard ground knocks out a shallow, jagged pit of broken facets, splits
 * the stone around it into tilted plates with cracks running outward, throws soot
 * in uneven streaks, mostly to one side, and strews angular rubble and a little dust.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const S = 512, N = 2, W = S * N, FIRST = 6;
  const LOW = -0.16, HIGH = 0.08;

  // Three scars in bedrock, one in cast concrete. R: radius of the pit in half-widths.
  const KINDS = [
    { R: 0.3, deep: 0.1, long: 1.1, push: 0.5, rays: 20, cracks: 7, rubble: 230, soot: 1.05, plates: 1.0 },
    { R: 0.27, deep: 0.09, long: 1.35, push: 0.9, rays: 16, cracks: 5, rubble: 240, soot: 1.05, plates: 0.6 },
    { R: 0.32, deep: 0.11, long: 1.0, push: 0.3, rays: 24, cracks: 9, rubble: 260, soot: 0.95, plates: 1.3 },
    { R: 0.28, deep: 0.09, long: 1.05, push: 0.45, rays: 22, cracks: 8, rubble: 200, soot: 1.1, plates: 0.6, cast: true },
  ];

  function* bake() {
    let seed = 4093;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const L = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) L[i] = r();
    const V = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = ix & 63, b = (ix + 1) & 63, c = (iy & 63) << 6, d = ((iy + 1) & 63) << 6;
      const p = L[c + a] + (L[c + b] - L[c + a]) * u, q = L[d + a] + (L[d + b] - L[d + a]) * u;
      return p + (q - p) * v;
    };
    const T = new Float32Array(65536);
    for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
      const x = i / 8, y = j / 8;
      T[j * 256 + i] = (V(x, y) * 0.5 + V(x * 2 + 17, y * 2 + 5) * 0.28 + V(x * 4 + 3, y * 4 + 29) * 0.15 + V(x * 8 + 11, y * 8 + 7) * 0.07 - 0.5) * 2.8;
    }
    const F = (x, y) => {
      const u = x * 8 + 4096, v = y * 8 + 4096, i = u | 0, j = v | 0, fu = u - i, fv = v - j;
      const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
      const p = T[c + a] + (T[c + b] - T[c + a]) * fu, q = T[d + a] + (T[d + b] - T[d + a]) * fu;
      return p + (q - p) * fv;
    };
    const A = new Uint8Array(W * W * 4), B = new Uint8Array(W * W * 4);
    const byte = (v) => Math.round(clamp01(v) * 255);
    const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / 2.0) * 127)));
    const M = S * S;
    const H = new Float32Array(M), alb = new Float32Array(M), soot = new Float32Array(M), det = new Float32Array(M), occ = new Float32Array(M);
    const crack = new Float32Array(M), rub = new Float32Array(M), rubA = new Float32Array(M), blur = new Float32Array(M), tmp = new Float32Array(M);
    const px = (v) => (v * 0.5 + 0.5) * S;

    // A crack: a wandering line that thins toward its end and may fork.
    function split(x, y, a, len, w, fork) {
      const step = 2 / S;
      let turn = 0; const a0 = a;
      for (let t = 0; t < len; t += step) {
        turn = turn * 0.85 + (r() - 0.5) * 0.03;
        if (r() < 0.05) a = a0 + (r() - 0.5) * 0.55;
        a += turn;
        x += Math.cos(a) * step; y += Math.sin(a) * step;
        if (x * x + y * y > 0.8) break;
        const k = 1 - t / len, wd = Math.max(0.7, w * (0.25 + 0.75 * k) * (0.75 + 0.5 * V(t * 30, fork * 7 + x * 3)));
        const cx = px(x), cy = px(y), n = Math.ceil(wd + 1);
        for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
          const X = Math.floor(cx) + i, Y = Math.floor(cy) + j;
          const d = Math.hypot(X + 0.5 - cx, Y + 0.5 - cy), v = clamp01((wd - d) / 1.2 + 0.5) * (0.45 + 0.55 * Math.min(1, k * 1.6));
          const at = Y * S + X;
          if (v > crack[at]) crack[at] = v;
        }
        if (fork > 0 && t > len * 0.3 && r() < 0.02) { fork--; split(x, y, a + (r() < 0.5 ? -1 : 1) * (0.35 + r() * 0.4), len * (0.3 + r() * 0.3) * (0.5 + k), w * 0.6, 0); }
      }
    }
    // A broken chunk: an irregular polygon with a flat, tilted top and steep sides.
    function chunk(x, y, rad, tone) {
      const n = 5 + Math.floor(r() * 3), el = 0.6 + r() * 0.7, rot = r() * TAU, cr = Math.cos(rot), sr = Math.sin(rot);
      const sides = [];
      for (let i = 0; i < n; i++) { const a = ((i + r() * 0.6) / n) * TAU; sides.push([Math.cos(a), Math.sin(a), 0.65 + r() * 0.35]); }
      const ht = rad * (0.35 + r() * 0.3), tx = (r() - 0.5) * 0.9, ty = (r() - 0.5) * 0.9, ra = r() * TAU, rc = Math.cos(ra), rs = Math.sin(ra);
      const cx = px(x), cy = px(y), R = (rad * S) / 2, m = Math.ceil(R * 1.5 * Math.max(1, el));
      for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
        const X = Math.floor(cx) + i, Y = Math.floor(cy) + j;
        if (X < 4 || Y < 4 || X >= S - 4 || Y >= S - 4) continue;
        const u = (i * cr + j * sr) / R / el, v = (j * cr - i * sr) / R;
        let d = -9;
        for (let s = 0; s < n; s++) { const q = sides[s][0] * u + sides[s][1] * v - sides[s][2]; if (q > d) d = q; }
        if (d > 0) continue;
        const side = clamp01(-d / 0.4);
        const ridge = Math.abs(u * rc + v * rs) * 0.35;
        const h = ht * (0.25 + 0.75 * side) * Math.max(0.3, 1 + tx * u + ty * v - ridge);
        const at = Y * S + X;
        if (h > rub[at]) { rub[at] = h; rubA[at] = tone; }
      }
    }

    for (let k = 0; k < KINDS.length; k++) {
      const K = KINDS[k], o = k * 13.3 + 20, cast = !!K.cast;
      crack.fill(0); rub.fill(0); rubA.fill(0);
      // Outline of the pit: an uneven polygon, so its edge breaks in straight runs.
      const AN = 720, rim = new Float32Array(AN + 1), rays = new Float32Array(AN + 1), dustA = new Float32Array(AN + 1);
      const nv = cast ? 13 : 11, vs = [];
      for (let i = 0; i < nv; i++) { const a = ((i + 0.2 + r() * 0.6) / nv) * TAU - Math.PI, q = K.R * (0.78 + r() * 0.42); vs.push([a, Math.cos(a) * q, Math.sin(a) * q]); }
      for (let i = 0; i <= AN; i++) {
        const a = (i / AN) * TAU - Math.PI, ca = Math.cos(a), sa = Math.sin(a);
        let best = K.R;
        for (let s = 0; s < nv; s++) {
          const p = vs[s], q = vs[(s + 1) % nv], ex = q[1] - p[1], ey = q[2] - p[2], den = ca * ey - sa * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = (p[1] * ey - p[2] * ex) / den, u = (p[1] * sa - p[2] * ca) / den;
          if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) { best = t; break; }
        }
        rim[i] = best * (1 + 0.07 * F(ca * 4 + o, sa * 4 + 9));
      }
      // Streaks of soot, each its own width and length, gathered in a few fans.
      const fans = [0, 1, 2].map((i) => (i === 0 ? (r() - 0.5) * 0.6 : r() * TAU));
      const list = [];
      for (let i = 0; i < K.rays; i++) {
        let a = r() * TAU;
        if (r() < 0.55) a = fans[Math.floor(r() * 3)] + (r() - 0.5) * 1.3;
        if (r() < K.push * 0.6) a = (r() - 0.5) * 2.2;
        const side = 1 + K.push * 0.55 * Math.cos(a);
        list.push([a, 0.06 + r() * r() * 0.2, (0.35 + r() * 0.75) * side, 0.5 + r() * 0.5]);
      }
      for (let i = 0; i <= AN; i++) {
        const a = (i / AN) * TAU - Math.PI;
        let v = 0;
        for (const [b, w, len, st] of list) {
          const d = Math.atan2(Math.sin(a - b), Math.cos(a - b)) / w;
          if (d > -3 && d < 3) v = Math.max(v, len * (0.6 + 0.4 * st) * Math.exp(-d * d));
        }
        rays[i] = v;
        dustA[i] = clamp01(0.35 + K.push * 0.8 * Math.cos(a) + F(Math.cos(a) * 2 + o, Math.sin(a) * 2 + 40) * 0.6);
      }
      yield;

      // Fractured plates: seeds in rings, closer together toward the middle.
      const seeds = [];
      const lim = K.R * 2.0, GB = 16, grid = Array.from({ length: GB * GB }, () => []);
      const gi = (v) => Math.max(0, Math.min(GB - 1, Math.floor(((v / lim) * 0.5 + 0.5) * GB)));
      for (let i = 0, tries = 0; seeds.length < 150 && tries < 3000; tries++) {
        if (tries % 500 === 499) yield;
        const a = r() * TAU, e = Math.sqrt(r()) * 2.2, q = e * K.R, x = Math.cos(a) * q, y = Math.sin(a) * q;
        const gapMin = K.R * (0.13 + 0.1 * e * e + 0.08 * e) * (0.7 + r() * 0.6);
        if (seeds.some((c) => (c.x - x) ** 2 + (c.y - y) ** 2 < gapMin * gapMin)) continue;
        const ai = (((Math.atan2(y, x) + Math.PI) / TAU) * AN) | 0;
        const c = { id: i++, x, y, e: q / rim[ai], tx: (r() - 0.5), ty: (r() - 0.5), off: r() - 0.5, tone: r(), lift: r(), gap: r(), ca: Math.cos(a), sa: Math.sin(a) };
        c.inn = c.e < 0.95 + (r() - 0.5) * 0.25;
        seeds.push(c);
      }
      for (let j = 0; j < GB; j++) for (let i = 0; i < GB; i++) {
        if (i === 0 && j % 4 === 3) yield;
        const cx = (((i + 0.5) / GB) * 2 - 1) * lim, cy = (((j + 0.5) / GB) * 2 - 1) * lim;
        const near = seeds.map((c) => [Math.hypot(c.x - cx, c.y - cy), c]).sort((p, q) => p[0] - q[0]);
        const cut = near[0][0] + (lim * 2) / GB * 1.5 + 0.12;
        grid[j * GB + i] = near.filter((p) => p[0] < cut).slice(0, 14).map((p) => p[1]);
      }
      // Cracks running out from the pit.
      for (let i = 0; i < K.cracks; i++) {
        const a = ((i + r() * 0.8) / K.cracks) * TAU, q = K.R * 0.7;
        const len = (0.16 + r() * r() * 0.3) * (1 + K.push * 0.3 * Math.cos(a));
        split(Math.cos(a) * q * K.long, Math.sin(a) * q, a + (r() - 0.5) * 0.4, len, (cast ? 1.7 : 2.2) + r() * 1.2, 1);
      }
      yield;
      // Rubble: heaped in the pit, thick at the rim, strewn along the throw.
      for (let i = 0; i < K.rubble; i++) {
        let a = r() * TAU;
        if (r() < K.push * 0.8) a = (r() - 0.5) * 2.4;
        else if (r() < 0.4) a = list[Math.floor(r() * list.length)][0] + (r() - 0.5) * 0.3;
        const inside = i % 4 === 0;
        const e = inside ? 0.1 + r() * 0.85 : 0.95 + Math.pow(r(), 2.2) * 2.0;
        const d = K.R * e;
        const big = Math.pow(r(), 4);
        const rad = (0.008 + big * (inside ? 0.026 : 0.034)) * (inside ? 1 : 1.15 - 0.4 * sm(1, 3, e)) * (cast ? 0.8 : 1);
        const x = Math.cos(a) * d * K.long, y = Math.sin(a) * d;
        if (x * x + y * y > 0.72) continue;
        const tone = r() < 0.3 ? 0.72 + r() * 0.15 : 0.95 + r() * (cast ? 0.3 : 0.32);
        chunk(x, y, rad, tone);
        if (i % 80 === 79) yield;
      }
      yield;

      for (let y = 0; y < S; y++) {
        if (y % 6 === 5) yield;
        for (let x = 0; x < S; x++) {
          const i = y * S + x, X = ((x + 0.5) / S) * 2 - 1, Y = ((y + 0.5) / S) * 2 - 1;
          const d0 = Math.sqrt(X * X + Y * Y);
          if (d0 > 0.95) { H[i] = 0; alb[i] = 1; soot[i] = 0; det[i] = 0; occ[i] = 1; continue; }
          const qx = X / K.long, d = Math.sqrt(qx * qx + Y * Y) + 1e-6, ca = qx / d, sa = Y / d;
          const ai = (((Math.atan2(Y, qx) + Math.PI) / TAU) * AN) | 0;
          const n1 = F(X * 3 + o, Y * 3 + o), n2 = F(X * 9 + o, Y * 9 + 20), n3 = F(X * 22 + 5, Y * 22 + o);
          const e = d / rim[ai];
          let h = 0, al = 1, dt = 0, pit = 0, gap = 0;
          if (d < lim) {
            // Nearest two seeds, in a frame warped a little so borders are not ruler-straight.
            const wx = qx + n2 * 0.02 + n3 * 0.008, wy = Y + F(X * 9 + 70, Y * 9 + o) * 0.02 + F(X * 22 + o, Y * 22 + 90) * 0.008;
            let f1 = 9, f2 = 9, c1 = seeds[0], c2 = seeds[0];
            const cellL = grid[gi(wy) * GB + gi(wx)];
            for (let s = 0; s < cellL.length; s++) {
              const c = cellL[s], dx = wx - c.x, dy = wy - c.y, q = dx * dx + dy * dy;
              if (q < f1) { f2 = f1; c2 = c1; f1 = q; c1 = c; } else if (q < f2) { f2 = q; c2 = c; }
            }
            const sx = c2.x - c1.x, sy = c2.y - c1.y, sl = Math.sqrt(sx * sx + sy * sy) + 1e-6;
            const border = (f2 - f1) / (2 * sl); // distance to the border between the two
            const lx = wx - c1.x, ly = wy - c1.y;
            const in1 = c1.inn, in2 = c2.inn;
            const pair = L[(Math.min(c1.id, c2.id) * 31 + Math.max(c1.id, c2.id) * 17) & 4095];
            // The pit's edge follows the borders of the plates, eased over a texel or two.
            const edge = in1 === in2 ? (in1 ? 1 : 0) : in1 ? 0.5 + 0.5 * sm(0, 0.012, border) : 0.5 - 0.5 * sm(0, 0.012, border);
            pit = edge;
            const bowl = Math.pow(clamp01(1 - e * e * 0.85), 0.8);
            const facet = (c1.tx * lx + c1.ty * ly) * (cast ? 0.6 : 1.5) + c1.off * (cast ? 0.01 : 0.018);
            const bevel = sm(0, 0.02, border);
            const inner = -K.deep * (0.25 + 0.75 * bowl) + facet * 0.8 * (0.4 + 0.6 * bevel) + n2 * 0.006 + n3 * 0.004;
            // Plates around the pit, heaved up at their inner edge.
            const zone = 1.05 + 0.5 * K.plates * c1.lift;
            const held = in1 ? 0 : sm(zone + 0.1, zone - 0.2, c1.e) * (c1.gap > 0.3 ? 1 : 0.3);
            const out = (lx * c1.ca + ly * c1.sa);
            const outer = held * (0.006 + 0.01 * c1.lift - out * 0.2 + (c1.tx * lx + c1.ty * ly) * 0.2) * (0.6 + 0.4 * bevel);
            h = outer + (inner - outer) * pit;
            const gw = (in1 ? 0.004 : 0.003 + 0.005 * sm(1.7, 1.0, e)) * (0.4 + 1.2 * clamp01(0.5 + n2));
            const open = in1 !== in2 ? 0.8 : in1 ? (pair > (cast ? 0.7 : 0.45) ? 0.7 : 0.1) : pair > 0.55 ? sm(1.75, 1.15, e) * Math.min(1, 0.4 + held) : 0;
            gap = sm(gw + 0.004, gw * 0.3, border) * open;
            h -= gap * 0.012;
            // Fresh fracture is only a little paler than weathered stone; some faces are darker.
            const fresh = (cast ? 1.06 + (c1.tone - 0.4) * 0.25 : 1.08 + (c1.tone - 0.45) * 0.4) * (1 + 0.12 * sm(0.5, 1, e));
            const chipped = held * sm(0.03, 0.0, border) * (c1.tone > 0.5 ? 1 : 0.3);
            al = (1 + (c1.tone - 0.5) * 0.14 * held + chipped * 0.12) * (1 - pit) + fresh * pit;
            dt = Math.max(pit, held * 0.35, chipped);
          }
          const cr = crack[i] * (1 - pit * 0.7);
          h -= cr * 0.014;
          // Soot: a burnt floor, a broken collar and streaks that fray as they run out.
          const side = 1 + K.push * 0.45 * ca;
          const fine = F(ca * 7 + d * 1.6 + o, sa * 7 - d * 1.2 + 60);
          const reach = (0.4 + 0.4 * clamp01(0.5 + n1)) * side + rays[ai] * 1.5 + fine * 0.4;
          const t = (e - 0.9) / Math.max(0.2, reach);
          let st = sm(1.05, 0.25, t + n2 * 0.15 + n3 * 0.08);
          st *= 0.8 + 0.35 * clamp01(0.5 + fine + n2 * 0.4);
          const floor = sm(0.95, 0.15, e + n1 * 0.3 + n2 * 0.2) * (0.75 + 0.35 * n2);
          const within = clamp01(floor * 0.9 + gap * 0.4 + (0.2 + 0.35 * n1) * sm(0.6, 1.1, e));
          let so = clamp01(K.soot * (st * (1 - pit) + within * pit));
          // Dust settles in a thin veil beyond the soot, mostly down the throw.
          const dust = dustA[ai] * sm(3.0, 1.3, e + n1 * 0.6) * sm(0.9, 1.5, e) * clamp01(0.55 + n2 * 0.7 + fine * 0.5) * (1 - pit);
          al *= 1 + dust * 0.22;
          so *= 1 - dust * 0.35;
          let ao = 1 - pit * (0.12 + 0.3 * clamp01(1 - e)) - gap * 0.4 - cr * 0.5;
          const rb = rub[i];
          if (rb > 0) {
            h += rb;
            al = rubA[i];
            so *= 0.55;
            dt = 0.6;
            ao = 1 - pit * 0.15;
          }
          const fade = sm(0.95, 0.8, d0);
          H[i] = Math.max(LOW, Math.min(HIGH, h * fade));
          alb[i] = 1 + (al - 1) * fade;
          soot[i] = so * fade;
          det[i] = dt * fade;
          occ[i] = 1 - (1 - Math.max(0.2, ao)) * fade;
        }
      }
      // Contact shade where the surface lies below its surroundings.
      const R = 5;
      for (let y = 0; y < S; y++) { if (!(y & 31)) yield; let s = 0; for (let x = -R; x <= R; x++) s += H[y * S + Math.max(0, x)]; for (let x = 0; x < S; x++) { tmp[y * S + x] = s / (2 * R + 1); s += H[y * S + Math.min(S - 1, x + R + 1)] - H[y * S + Math.max(0, x - R)]; } }
      yield;
      for (let x = 0; x < S; x++) { if (!(x & 31)) yield; let s = 0; for (let y = -R; y <= R; y++) s += tmp[Math.max(0, y) * S + x]; for (let y = 0; y < S; y++) { blur[y * S + x] = s / (2 * R + 1); s += tmp[Math.min(S - 1, y + R + 1) * S + x] - tmp[Math.max(0, y - R) * S + x]; } }
      yield;
      const cx0 = (k % N) * S, cy0 = Math.floor(k / N) * S;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        if (x === 0 && y % 32 === 31) yield;
        const i = y * S + x, j = ((cy0 + y) * W + cx0 + x) * 4;
        const inb = x > 0 && y > 0 && x < S - 1 && y < S - 1;
        A[j] = enc(inb ? ((H[i + 1] - H[i - 1]) * S) / 4 : 0); A[j + 1] = enc(inb ? ((H[i + S] - H[i - S]) * S) / 4 : 0);
        A[j + 2] = byte((H[i] - LOW) / (HIGH - LOW));
        A[j + 3] = byte(soot[i]);
        const cav = Math.max(-0.5, Math.min(0.15, (H[i] - blur[i]) * 45));
        B[j] = byte((alb[i] - 0.5) / 1.0);
        B[j + 1] = byte(det[i]);
        B[j + 2] = byte(clamp01(occ[i] * (1 + cav)) * 0.85);
        B[j + 3] = 255;
      }
      yield;
    }
    return [A, B];
  }

  const PARS = `
    uniform sampler2D bmA, bmB;
    vec2 bmCell;
    vec2 bmAt(vec2 q){ return (clamp(q, -0.98, 0.98) * 0.5 + 0.5 + bmCell) * ${(1 / N).toFixed(3)}; }
    float bmH(float b){ return b * ${(HIGH - LOW).toFixed(3)} + (${LOW.toFixed(3)}); }
  `;
  const FRAG = `
      if (kind > 5.5) {
        float bk = kind - ${FIRST}.0;
        bmCell = vec2(mod(bk, ${N}.0), floor(bk / ${N}.0 + 0.01));
        vec2 bx = gx * ${(0.5 / N).toFixed(3)}, by = gy * ${(0.5 / N).toFixed(3)};
        // Keep the footprint from stretching too far at grazing angles.
        float lx = length(bx), ly = length(by), lm = max(lx, ly);
        bx *= max(1.0, 0.3 * lm / max(lx, 1e-7)); by *= max(1.0, 0.3 * lm / max(ly, 1e-7));
        vec3 bE = normalize(vEye);
        float bfill = mix(0.5, 1.0, left) * vF.w;
        vec2 bq = q0;
        float bpar = 1.0 - smoothstep(20.0, 45.0, dist);
        if (bpar > 0.0 && dot(q0, q0) < 0.36) {
          vec2 ray = -bE.xy / max(bE.z, 0.35) * bpar * bfill;
          float h0 = min(bmH(textureLod(bmA, bmAt(q0), 2.0).b), 0.0);
          float h1 = min(bmH(textureLod(bmA, bmAt(q0 - ray * h0), 2.0).b), 0.0);
          bq = q0 - ray * 0.5 * (h0 + h1);
        }
        vec4 ba = textureGrad(bmA, bmAt(bq), bx, by), bb = textureGrad(bmB, bmAt(bq), bx, by);
        float balb = bb.r + 0.5, bdet = bb.g, bao = bb.b / 0.85;
        vec2 bs = (ba.xy - 128.0 / 255.0) * (2.0 * 255.0 / 127.0) * bfill;
        float any = ba.a + bdet + abs(balb - 1.0) + abs(1.0 - bao) + dot(bs, bs);
        if (any < 0.012) discard;
        float bworn = clamp(left * 1.25 - 0.1 * (1.0 - left), 0.0, 1.0) * smoothstep(0.0, 0.3, left) * keep;
        float bgrain = 0.0;
        float bnear = 1.0 - smoothstep(20.0, 45.0, dist);
        if (bnear > 0.0 && bdet + ba.a > 0.02) {
          float sc = vF.y / 2.6;
          vec2 u1 = bq * sc + vec2(mod(slot, 64.0) * 0.37, mod(slot, 64.0) * 0.61);
          bs -= (textureGrad(nSoil, u1, gx * sc, gy * sc).xy * 2.0 - 1.0) * 0.9 * bnear * bdet;
          bgrain = clamp((dot(textureGrad(tSoil, u1, gx * sc, gy * sc).rgb, vec3(0.333)) - 0.204) / 0.09, -2.5, 2.5) * bnear;
        }
        float bfl = max(length(vSun.xy), 0.01);
        vec2 bto = vSun.xy / bfl;
        float brise = clamp(vSun.z / bfl, 0.42, 0.7);
        vec3 bL = normalize(vec3(bto, brise));
        vec3 bN = normalize(vec3(-bs, 1.0));
        float bsun = max(dot(bN, bL), 0.0) / bL.z;
        if (bsun > 1.0) bsun = 1.0 + 0.9 * ((bsun - 1.0) / (bsun + 0.4));
        // The lip of the pit and the rubble throw short shadows.
        if (bnear > 0.0 && dot(bq, bq) < 0.6) {
          float h = bmH(ba.b), sh = 0.0;
          for (int i = 1; i <= 4; i++) {
            float t = 0.012 * float(i * i) * 0.6 + 0.006;
            float o = bmH(textureLod(bmA, bmAt(bq + bto * t), 1.0).b) - h - t * brise;
            sh = max(sh, smoothstep(0.0, 0.012, o));
          }
          bsun *= 1.0 - sh * 0.75 * bnear * bfill;
        }
        float blit = sunlit(vW);
        float bsky = mix(0.82, mix(0.55, 0.4, clear), blit);
        float bocc = mix(1.0, bao, mix(1.15, 0.9, clear));
        float bface = dot(bN, bE) - bE.z;
        float bform = 1.0 + clamp(bface, -0.4, 0.6) * mix(0.35, 0.12, clear);
        float bk2 = (bsky * bocc + (1.0 - bsky) * bsun * mix(1.0, bocc, 0.6)) * bform;
        float bsoot = clamp(ba.a * (1.0 - 0.4 * age) * (1.0 - 0.6 * buried) * (1.0 + bgrain * 0.2), 0.0, 1.0);
        vec3 bc = vec3(balb * (1.0 + bgrain * 0.07 * bdet));
        bc *= mix(vec3(1.0), vec3(0.98, 1.0, 1.03), bdet);
        bc *= mix(vec3(1.0), mix(vec3(0.27, 0.25, 0.25), vec3(0.32, 0.29, 0.28), clear), bsoot);
        float bsh = clamp(1.0 - bsun, 0.0, 1.0) * clear * blit;
        bc *= bk2 * mix(vec3(1.0), vec3(0.94, 0.98, 1.08), bsh);
        bc = mix(vec3(1.0), bc, bworn * (1.0 - smoothstep(0.88, 0.98, length(q0))));
        gl_FragColor = vec4(clamp(bc, 0.2, 1.6) * 0.5, 1.0);
        return;
      }
  `;

  let baked = null, baking = null, begun = false;
  const waiting = [];
  function run(THREE, all) {
    if (!baked) {
      if (D.FPTankEase && D.FPTankEase.waiting('blastmark') && all !== true) return false;
      if (!baking) baking = bake();
      const t0 = Date.now();
      for (;;) {
        const r = baking.next();
        if (r.done) {
          baked = r.value.map((m) => {
            const t = new THREE.DataTexture(m, W, W);
            t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
            t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
            return t;
          });
          break;
        }
        if (all !== true && (all ? performance.now() >= all : Date.now() - t0 > 3)) return false;
      }
    }
    while (waiting.length) { const U = waiting.pop(); U.bmA.value = baked[0]; U.bmB.value = baked[1]; }
    return true;
  }

  /** The top of the concrete slab on the tile under (x, z), laid as js/fp/view.js lays it. */
  function slabTop(tx, tz, ground) {
    const T = 10, x = (tx + 0.5) * T, z = (tz + 0.5) * T, h = T / 2;
    let top = -Infinity;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) top = Math.max(top, ground(x + (i / 2) * h * 0.95, z + (j / 2) * h * 0.95));
    return top + 0.1;
  }

  /** Lend the marks to one crater system. `surface` gives what lies underfoot, or null. */
  function attach(THREE, mat, surface) {
    if (api.off) return null;
    const src = mat.fragmentShader, a = 'void main(){', b = 'if (keep < 0.01) discard;';
    if (!src.includes(a) || !src.includes(b)) return null;
    mat.fragmentShader = src.replace(a, PARS + a).replace(b, b + FRAG);
    const U = mat.uniforms;
    U.bmA = { value: null }; U.bmB = { value: null };
    waiting.push(U);
    if (baked) run(THREE, true);
    const step = () => { if (!run(THREE, false)) setTimeout(step, 8); };
    return {
      get ready() { return !!U.bmA.value; },
      prepare() { if (baked) run(THREE, true); else if (!begun) { begun = true; setTimeout(step, 100); } },
      prepareSlice(ms, quiet) { return (!begun && !quiet) || run(THREE, performance.now() + ms); },
      /** Shape, turn and footing of a mark at (x, z), the same each time it is laid there. */
      lay(x, z, r, ground) {
        run(THREE, true);
        let s = ((Math.round(x * 4) * 73856093) ^ (Math.round(z * 4) * 19349663)) >>> 0;
        s = (s % 2147483646) + 1;
        const q = () => ((s = (s * 16807) % 2147483647) / 2147483647);
        q(); q();
        const under = surface && surface();
        const cast = !!under && under(x, z) === 'paved';
        const k = cast ? 3 : Math.floor(q() * 3);
        let g = ground;
        if (cast) {
          const tops = new Map(), home = slabTop(Math.floor(x / 10), Math.floor(z / 10), ground);
          g = (px, pz) => {
            const tx = Math.floor(px / 10), tz = Math.floor(pz / 10), key = tx * 4096 + tz;
            let t = tops.get(key);
            if (t === undefined) { t = under((tx + 0.5) * 10, (tz + 0.5) * 10) === 'paved' ? slabTop(tx, tz, ground) : home; tops.set(key, t); }
            return t;
          };
        }
        return { kind: FIRST + k, a: q() * TAU, r: r * (0.95 + q() * 0.2), st: 0.92 + q() * 0.2, mir: q() < 0.5 ? -1 : 1, w1: q() * TAU, w2: q() * TAU, wa: 0.04 + q() * 0.05, ground: g };
      },
    };
  }

  const api = (D.FPBlastMark = { off: false, KINDS, FIRST, S, attach, bake, slabTop, rim: (kind) => KINDS[kind - FIRST].R * 1.5 });
})(typeof window !== 'undefined' ? window : globalThis);
