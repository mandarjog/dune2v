/* global Dune2 */
/**
 * Blast marks on bedrock, gravel and concrete paving seen from the ornithopter.
 * They ride in the crater mesh of js/fp/airfield.js, which keeps their lifetime,
 * overlap and erasure, and they only scale the light of the ground beneath, so
 * its cracks, the cast shadows and the shade of smoke carry through them.
 * Bedrock breaks into a jagged pit of tilted facets with cracks running out.
 * Gravel gives a deeper bowl with a heaped rim and strewn stones. Paving spalls
 * in flat slabs and shows its rebar. All three throw uneven rays of soot.
 * Craters in sand and spice are left as they were.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };
  const S = 384, NX = 4, NY = 2, W = S * NX, HT = S * NY, FIRST = 6;
  const LOW = -0.18, HIGH = 0.09;
  const SLAB = 0.2; // top of the concrete model above its seat

  // R: radius of the pit in half-widths. Sized up so that the plates and rubble read from the air.
  const KINDS = [
    { bed: 'bedrock', R: 0.38, deep: 0.15, long: 1.08, push: 0.5, rays: 13, cracks: 6, rubble: 110, soot: 0.95, plates: 0.8, size: 1.6, joint: 0.2 },
    { bed: 'bedrock', R: 0.33, deep: 0.14, long: 1.4, push: 0.9, rays: 11, cracks: 5, rubble: 115, soot: 1.0, plates: 0.6, size: 1.5, joint: 0.1 },
    { bed: 'bedrock', R: 0.39, deep: 0.15, long: 1.0, push: 0.3, rays: 15, cracks: 7, rubble: 120, soot: 0.9, plates: 1.0, size: 1.7, joint: 0 },
    { bed: 'bedrock', R: 0.35, deep: 0.15, long: 1.2, push: 0.6, rays: 12, cracks: 5, rubble: 100, soot: 0.95, plates: 0.9, size: 1.8, joint: 0.6 },
    { bed: 'pebbles', R: 0.42, deep: 0.17, long: 1.06, push: 0.5, rays: 12, cracks: 0, rubble: 180, soot: 1.0, plates: 0, size: 1.2 },
    { bed: 'pebbles', R: 0.4, deep: 0.16, long: 1.2, push: 0.85, rays: 10, cracks: 0, rubble: 180, soot: 1.02, plates: 0, size: 1.3 },
    { bed: 'paved', R: 0.36, deep: 0.15, long: 1.05, push: 0.45, rays: 16, cracks: 6, rubble: 100, soot: 1.05, plates: 0.8, size: 1.8 },
    { bed: 'paved', R: 0.33, deep: 0.15, long: 1.25, push: 0.8, rays: 14, cracks: 6, rubble: 105, soot: 1.05, plates: 0.6, size: 2.0 },
  ];
  const PICK = { bedrock: [0, 1, 2, 3], pebbles: [4, 5], paved: [6, 7] };

  function* bake() {
    let seed = 7207;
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
    for (let j = 0; j < 256; j++) { if (j % 32 === 31) yield; for (let i = 0; i < 256; i++) {
      const x = i / 8, y = j / 8;
      T[j * 256 + i] = (V(x, y) * 0.5 + V(x * 2 + 17, y * 2 + 5) * 0.28 + V(x * 4 + 3, y * 4 + 29) * 0.15 + V(x * 8 + 11, y * 8 + 7) * 0.07 - 0.5) * 2.8;
    } }
    const F = (x, y) => {
      const u = x * 8 + 4096, v = y * 8 + 4096, i = u | 0, j = v | 0, fu = u - i, fv = v - j;
      const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
      const p = T[c + a] + (T[c + b] - T[c + a]) * fu, q = T[d + a] + (T[d + b] - T[d + a]) * fu;
      return p + (q - p) * fv;
    };
    yield;
    const A = new Uint8Array(W * HT * 4), B = new Uint8Array(W * HT * 4);
    const byte = (v) => Math.round(clamp01(v) * 255);
    const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / 2.0) * 127)));
    const M = S * S;
    const H = new Float32Array(M), alb = new Float32Array(M), soot = new Float32Array(M), det = new Float32Array(M), occ = new Float32Array(M);
    const rubM = new Float32Array(M), crack = new Float32Array(M), rub = new Float32Array(M), rubA = new Float32Array(M), blur = new Float32Array(M), tmp = new Float32Array(M);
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
    function chunk(x, y, rad, tone, flat = 1, round = 0) {
      const n = 5 + Math.floor(r() * 3), el = 0.6 + r() * 0.7, rot = r() * TAU, cr = Math.cos(rot), sr = Math.sin(rot);
      const sides = [];
      for (let i = 0; i < n; i++) { const a = ((i + r() * 0.6) / n) * TAU; sides.push([Math.cos(a), Math.sin(a), 0.65 + r() * 0.35]); }
      const ht = rad * (0.35 + r() * 0.3) * flat, tx = (r() - 0.5) * 0.9 * flat, ty = (r() - 0.5) * 0.9 * flat, ra = r() * TAU, rc = Math.cos(ra), rs = Math.sin(ra);
      const cx = px(x), cy = px(y), R = (rad * S) / 2, m = Math.ceil(R * 1.5 * Math.max(1, el));
      for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
        const X = Math.floor(cx) + i, Y = Math.floor(cy) + j;
        if (X < 4 || Y < 4 || X >= S - 4 || Y >= S - 4) continue;
        const u = (i * cr + j * sr) / R / el, v = (j * cr - i * sr) / R;
        let d = -9;
        for (let s = 0; s < n; s++) { const q = sides[s][0] * u + sides[s][1] * v - sides[s][2]; if (q > d) d = q; }
        if (round > 0) d += (Math.sqrt(u * u + v * v) - 0.85 - d) * round;
        const cover = clamp01(0.5 - d * R * 0.7);
        if (cover <= 0) continue;
        const side = clamp01(-d / (0.3 + 0.4 * round) + 0.15);
        const ridge = Math.abs(u * rc + v * rs) * 0.35 * flat;
        const h = ht * (0.2 + 0.8 * side) * Math.max(0.3, 1 + tx * u + ty * v - ridge) * cover;
        const at = Y * S + X;
        if (h > rub[at]) { rub[at] = h; rubA[at] = tone; }
        if (cover > rubM[at]) rubM[at] = cover;
      }
    }

    for (let k = 0; k < KINDS.length; k++) {
      const K = KINDS[k], o = k * 13.3 + 20, cast = K.bed === 'paved', loose = K.bed === 'pebbles';
      crack.fill(0); rub.fill(0); rubA.fill(0); rubM.fill(0);
      const AN = 720, rim = new Float32Array(AN + 1), rays = new Float32Array(AN + 1), dustA = new Float32Array(AN + 1);
      const nv = cast ? 10 : 9, vs = [];
      for (let i = 0; i < nv; i++) { const a = ((i + 0.2 + r() * 0.6) / nv) * TAU - Math.PI, q = K.R * (0.76 + r() * 0.44); vs.push([Math.cos(a) * q, Math.sin(a) * q]); }
      const p1 = r() * TAU, p2 = r() * TAU;
      for (let i = 0; i <= AN; i++) {
        const a = (i / AN) * TAU - Math.PI, ca = Math.cos(a), sa = Math.sin(a);
        if (loose) { rim[i] = K.R * (1 + 0.07 * Math.sin(a * 2 + p1) + 0.06 * Math.sin(a * 3 + p2) + 0.08 * F(ca * 2 + o, sa * 2 + 9)); continue; }
        let best = K.R;
        for (let s = 0; s < nv; s++) {
          const p = vs[s], q = vs[(s + 1) % nv], ex = q[0] - p[0], ey = q[1] - p[1], den = ca * ey - sa * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = (p[0] * ey - p[1] * ex) / den, u = (p[0] * sa - p[1] * ca) / den;
          if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) { best = t; break; }
        }
        rim[i] = best * (1 + 0.07 * F(ca * 4 + o, sa * 4 + 9));
      }
      // Rays of soot, each its own width and length, gathered in a few fans.
      const fans = [0, 1, 2].map((i) => (i === 0 ? (r() - 0.5) * 0.6 : r() * TAU));
      const list = [];
      for (let i = 0; i < K.rays; i++) {
        let a = ((i + r() * 0.9) / K.rays) * TAU;
        if (r() < 0.5) a = fans[Math.floor(r() * 3)] + (r() - 0.5) * 1.3;
        if (r() < K.push * 0.5) a = (r() - 0.5) * 2.2;
        const side = 1 + K.push * 0.5 * Math.cos(a);
        list.push([a, 0.06 + r() * r() * 0.2, (0.35 + r() * 0.8) * side, 0.5 + r() * 0.5]);
      }
      for (let i = 0; i <= AN; i++) {
        const a = (i / AN) * TAU - Math.PI;
        let v = 0;
        for (const [b, w, len, st] of list) {
          const d = Math.atan2(Math.sin(a - b), Math.cos(a - b)) / w;
          if (d > -3 && d < 3) v = Math.max(v, len * (0.6 + 0.4 * st) * Math.exp(-d * d * d * d * 0.7 - d * d * 0.3));
        }
        rays[i] = v;
        dustA[i] = clamp01(0.35 + K.push * 0.8 * Math.cos(a) + F(Math.cos(a) * 2 + o, Math.sin(a) * 2 + 40) * 0.6);
      }
      yield;

      const seeds = [];
      const lim = K.R * 2.0, GB = 16, grid = Array.from({ length: GB * GB }, () => []);
      const gi = (v) => Math.max(0, Math.min(GB - 1, Math.floor(((v / lim) * 0.5 + 0.5) * GB)));
      const joint = K.joint || 0, ja = (r() - 0.5) * 0.5, jc = Math.cos(ja), js = Math.sin(ja);
      if (!loose) {
        for (let i = 0, tries = 0; seeds.length < 110 && tries < 2500; tries++) {
          if (tries % 200 === 199) yield;
          const a = r() * TAU, e = Math.sqrt(r()) * 2.2, q = e * K.R, x = Math.cos(a) * q, y = Math.sin(a) * q;
          const gapMin = K.R * K.size * (0.14 + 0.09 * e * e + 0.08 * e) * (0.7 + r() * 0.6);
          if (seeds.some((c) => (c.x - x) ** 2 + (c.y - y) ** 2 < gapMin * gapMin)) continue;
          const ai = (((Math.atan2(y, x) + Math.PI) / TAU) * AN) | 0;
          const c = { id: i++, x, y, e: q / rim[ai], tx: (r() - 0.5), ty: (r() - 0.5), off: r() - 0.5, tone: r(), lift: r(), gap: r(), ca: Math.cos(a), sa: Math.sin(a) };
          c.inn = c.e < 0.95 + (r() - 0.5) * 0.25;
          seeds.push(c);
        }
        for (let j = 0; j < GB; j++) for (let i = 0; i < GB; i++) {
          if (i === 0 && j % 2 === 1) yield;
          const cx = (((i + 0.5) / GB) * 2 - 1) * lim, cy = (((j + 0.5) / GB) * 2 - 1) * lim;
          const near = seeds.map((c) => [Math.hypot(c.x - cx, c.y - cy), c]).sort((p, q) => p[0] - q[0]);
          const cut = near[0][0] + (lim * 2) / GB * 1.5 + 0.15;
          grid[j * GB + i] = near.filter((p) => p[0] < cut).slice(0, 14).map((p) => p[1]);
        }
      }
      for (let i = 0; i < K.cracks; i++) {
        let a = ((i + r() * 0.8) / K.cracks) * TAU;
        const q = K.R * 0.8;
        if (joint > 0.5 && i % 2 === 0) a = ja + (i % 4 ? Math.PI : 0) + (r() - 0.5) * 0.3;
        const len = (0.18 + r() * r() * 0.3) * (1 + K.push * 0.3 * Math.cos(a)) * (cast ? 1.2 : 1);
        split(Math.cos(a) * q * K.long, Math.sin(a) * q, a + (r() - 0.5) * 0.4, len, 1.8 + r() * 1.0, 1);
      }
      // Paving breaks in rings as well.
      if (cast) for (let i = 0; i < 5; i++) {
        const a = r() * TAU, q = K.R * (1.25 + r() * 0.4);
        split(Math.cos(a) * q * K.long, Math.sin(a) * q, a + 1.75, 0.1 + r() * 0.1, 1.5 + r() * 0.6, 0);
      }
      yield;
      for (let i = 0; i < K.rubble; i++) {
        let a = r() * TAU;
        if (r() < K.push * 0.8) a = (r() - 0.5) * 2.4;
        else if (r() < 0.55) a = list[Math.floor(r() * list.length)][0] + (r() - 0.5) * 0.25;
        const inside = i % 6 === 0;
        const e = inside ? 0.1 + r() * 0.8 : 0.98 + Math.pow(r(), 2.0) * 1.4;
        const d = K.R * e, big = Math.pow(r(), 2.2);
        const rad = (0.018 + big * (inside ? 0.03 : 0.045)) * (inside ? 1 : 1.15 - 0.35 * sm(1, 2.4, e)) * (loose ? 0.8 : 1);
        const x = Math.cos(a) * d * K.long, y = Math.sin(a) * d;
        if (x * x + y * y > 0.68) continue;
        const tone = r() < 0.25 ? 0.8 + r() * 0.12 : 1.05 + r() * 0.25;
        chunk(x, y, rad, tone, cast ? 0.65 : 1, loose ? 0.6 : 0);
        if (i % 20 === 19) yield;
      }
      yield;
      const bar = 0.11, bx = r() * bar, by = r() * bar;

      for (let y = 0; y < S; y++) {
        if (y % 4 === 3) yield;
        for (let x = 0; x < S; x++) {
          const i = y * S + x, X = ((x + 0.5) / S) * 2 - 1, Y = ((y + 0.5) / S) * 2 - 1;
          const d0 = Math.sqrt(X * X + Y * Y);
          if (d0 > 0.95) { H[i] = 0; alb[i] = 1; soot[i] = 0; det[i] = 0; occ[i] = 1; continue; }
          const qx = X / K.long, d = Math.sqrt(qx * qx + Y * Y) + 1e-6, ca = qx / d, sa = Y / d;
          const ai = (((Math.atan2(Y, qx) + Math.PI) / TAU) * AN) | 0;
          const n1 = F(X * 3 + o, Y * 3 + o), n2 = F(X * 9 + o, Y * 9 + 20), n3 = F(X * 22 + 5, Y * 22 + o);
          const e = d / rim[ai];
          let h = 0, al = 1, dt = 0, pit = 0, gap = 0, ao = 1;
          const side = 1 + K.push * 0.4 * ca;
          const fine = F(ca * 7 + d * 1.6 + o, sa * 7 - d * 1.2 + 60);
          if (loose) {
            const ew = e + n2 * 0.08;
            const bowl = Math.pow(clamp01(1 - ew * ew), 0.85);
            const heap = (0.05 + 0.015 * n1 + 0.008 * n2) * side * (1 + rays[ai] * 0.3);
            const lip = Math.exp(-(((ew - 1.05) / (ew < 1.05 ? 0.25 : 0.4)) ** 2));
            const chute = (V(ca * 6 + ew * 3 + o, sa * 6 + 3) - 0.5) * 0.025 * sm(0.3, 0.8, ew) * sm(1.2, 0.9, ew);
            pit = sm(1.1, 0.85, ew);
            const thrown = sm(1.8, 1.0, ew + n1 * 0.3 - rays[ai] * 0.4);
            h = -K.deep * bowl + heap * lip + chute + (n2 * 0.008 + n3 * 0.004) * thrown;
            al = 1 + thrown * (0.1 + n2 * 0.06) - pit * 0.12;
            dt = thrown * 0.7;
            ao = 1 - 0.55 * bowl;
          } else if (d < lim) {
            const wx = qx + n2 * 0.02 + n3 * 0.008, wy = Y + F(X * 9 + 70, Y * 9 + o) * 0.02 + F(X * 22 + o, Y * 22 + 90) * 0.008;
            let f1 = 9, f2 = 9, c1 = seeds[0], c2 = seeds[0];
            const cellL = grid[gi(wy) * GB + gi(wx)];
            for (let s = 0; s < cellL.length; s++) {
              const c = cellL[s], dx = wx - c.x, dy = wy - c.y;
              const along = dx * jc + dy * js;
              const q = (dx * dx + dy * dy - joint * 0.5 * along * along) * (1 + joint * 0.4);
              if (q < f1) { f2 = f1; c2 = c1; f1 = q; c1 = c; } else if (q < f2) { f2 = q; c2 = c; }
            }
            const sx = c2.x - c1.x, sy = c2.y - c1.y, sl = Math.sqrt(sx * sx + sy * sy) + 1e-6;
            const border = (f2 - f1) / (2 * sl);
            const lx = wx - c1.x, ly = wy - c1.y;
            const in1 = c1.inn, in2 = c2.inn;
            const pair = L[(Math.min(c1.id, c2.id) * 31 + Math.max(c1.id, c2.id) * 17) & 4095];
            pit = in1 === in2 ? (in1 ? 1 : 0) : in1 ? 0.5 + 0.5 * sm(0, 0.014, border) : 0.5 - 0.5 * sm(0, 0.014, border);
            const bowl = Math.pow(clamp01(1 - e * e * 0.85), 0.7);
            const facet = (c1.tx * lx + c1.ty * ly) * (cast ? 0.6 : 1.0) + c1.off * (cast ? 0.014 : 0.022);
            const bevel = sm(0, 0.022, border);
            let inner = -K.deep * (0.25 + 0.75 * bowl) + facet * 0.8 * (0.4 + 0.6 * bevel) + n2 * 0.006 + n3 * 0.005;
            const zone = 1.05 + 0.5 * K.plates * c1.lift;
            const held = in1 ? 0 : sm(zone + 0.1, zone - 0.2, c1.e) * (c1.gap > 0.3 ? 1 : 0.3);
            const out = lx * c1.ca + ly * c1.sa;
            const outer = held * (0.008 + 0.012 * c1.lift - out * 0.24 + (c1.tx * lx + c1.ty * ly) * 0.25) * (0.6 + 0.4 * bevel);
            const gw = (in1 ? 0.005 : 0.004 + 0.005 * sm(1.7, 1.0, e)) * (0.5 + clamp01(0.5 + n2));
            const open = in1 !== in2 ? 0.8 : in1 ? (pair > 0.45 ? 0.7 : 0.15) : pair > 0.55 ? sm(1.6, 1.1, e) * Math.min(1, 0.3 + held) : 0;
            gap = sm(gw + 0.006, gw * 0.3, border) * open;
            // Fresh fracture is only a little paler than weathered stone.
            let fresh = (cast ? 1.0 + (c1.tone - 0.45) * 0.35 : 1.08 + (c1.tone - 0.45) * 0.4) * (1 + 0.12 * sm(0.5, 1, e));
            let rebar = 0;
            if (cast) {
              // Aggregate in the broken concrete and the rebar laid bare.
              const ag = V(X * 70 + o, Y * 70);
              fresh *= 0.94 + 0.12 * sm(0.35, 0.7, ag);
              inner += (ag - 0.5) * 0.005;
              const u = Math.abs((((X + bx + n2 * 0.02 + c1.tx * 0.02) / bar) % 1 + 1.5) % 1 - 0.5) * bar;
              const v = Math.abs((((Y + by + n1 * 0.02 + c1.ty * 0.02) / bar) % 1 + 1.5) % 1 - 0.5) * bar;
              rebar = sm(0.011, 0.005, Math.min(u, v)) * sm(0.95, 0.7, e) * sm(0.25, 0.45, e + n1 * 0.3) * sm(0.0, 0.4, n1 + n2 * 0.6);
              inner += rebar * 0.012;
              fresh *= 1 - rebar * 0.28;
            }
            h = outer + (inner - outer) * pit - gap * 0.01;
            const chipped = held * sm(0.035, 0.0, border) * (c1.tone > 0.5 ? 1 : 0.3);
            al = (1 + (c1.tone - 0.5) * 0.16 * held + chipped * 0.14) * (1 - pit) + fresh * pit;
            dt = Math.max(pit, held * 0.3, chipped);
            ao = 1 - pit * (0.15 + (cast ? 0.4 : 0.3) * clamp01(1 - e)) - gap * 0.35;
          }
          const cr = crack[i] * (1 - pit * 0.7);
          h -= cr * 0.01;
          ao -= cr * 0.38;
          const reach = (0.2 + 0.2 * clamp01(0.5 + n1) + (cast ? 0.08 : 0)) * side + rays[ai] * (loose ? 0.9 : cast ? 1.4 : 1.25) + fine * 0.2;
          const t = (e - 0.95) / Math.max(0.15, reach);
          let st = sm(1.05, 0.35, t + n2 * 0.12 + n3 * 0.05);
          st *= (cast ? 0.85 : 0.75) + 0.35 * clamp01(0.5 + fine + n2 * 0.3);
          const floor = sm(0.95, 0.25, e + n1 * 0.2 + n2 * 0.15) * (0.85 + 0.2 * n2);
          const within = clamp01(floor * (loose ? 0.95 : cast ? 0.85 : 0.75) + gap * 0.3 + (0.05 + (cast ? 0.12 : 0) + 0.15 * n1 + rays[ai] * 0.15) * sm(0.6, 1.05, e));
          let so = clamp01(K.soot * (st * (1 - pit) + within * pit));
          const dust = dustA[ai] * sm(2.8, 1.3, e + n1 * 0.6) * sm(1.0, 1.5, e) * clamp01(0.55 + n2 * 0.7 + fine * 0.5) * (1 - pit);
          al *= 1 + dust * (cast ? 0.08 : 0.2);
          so *= 1 - dust * 0.35;
          const rm = rubM[i];
          if (rm > 0) {
            h += rub[i];
            al += (rubA[i] - al) * rm;
            so *= 1 - 0.7 * rm;
            dt += (0.6 - dt) * rm;
            ao += (1 - pit * 0.15 - ao) * rm;
          }
          const fade = sm(0.94, 0.78, d0);
          H[i] = Math.max(LOW, Math.min(HIGH, h * fade));
          alb[i] = 1 + (al - 1) * fade;
          soot[i] = so * fade;
          det[i] = dt * fade;
          occ[i] = 1 - (1 - Math.max(0.25, ao)) * fade;
          rubM[i] = rm * fade;
        }
      }
      const R = 5;
      for (let y = 0; y < S; y++) { let s = 0; for (let x = -R; x <= R; x++) s += H[y * S + Math.max(0, x)]; for (let x = 0; x < S; x++) { tmp[y * S + x] = s / (2 * R + 1); s += H[y * S + Math.min(S - 1, x + R + 1)] - H[y * S + Math.max(0, x - R)]; } }
      yield;
      for (let x = 0; x < S; x++) { let s = 0; for (let y = -R; y < R + 1; y++) s += tmp[Math.max(0, y) * S + x]; for (let y = 0; y < S; y++) { blur[y * S + x] = s / (2 * R + 1); s += tmp[Math.min(S - 1, y + R + 1) * S + x] - tmp[Math.max(0, y - R) * S + x]; } }
      yield;
      const cx0 = (k % NX) * S, cy0 = Math.floor(k / NX) * S;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        if (x === 0 && y % 48 === 47) yield;
        const i = y * S + x, j = ((cy0 + y) * W + cx0 + x) * 4;
        const inb = x > 0 && y > 0 && x < S - 1 && y < S - 1;
        A[j] = enc(inb ? ((H[i + 1] - H[i - 1]) * S) / 4 : 0); A[j + 1] = enc(inb ? ((H[i + S] - H[i - S]) * S) / 4 : 0);
        A[j + 2] = byte((H[i] - LOW) / (HIGH - LOW));
        A[j + 3] = byte(soot[i]);
        const cav = Math.max(-0.35, Math.min(0.15, (H[i] - blur[i]) * 28));
        B[j] = byte(alb[i] - 0.5);
        B[j + 1] = byte(det[i]);
        B[j + 2] = byte(clamp01(occ[i] * (1 + cav)) * 0.85);
        B[j + 3] = byte(1 - rubM[i]);
      }
      yield;
    }
    return [A, B];
  }

  const PARS = `
    uniform sampler2D abA, abB;
    varying float vAb;
    const vec2 AB_CELL = vec2(${(1 / NX).toFixed(3)}, ${(1 / NY).toFixed(3)});
    vec2 abCell;
    vec2 abAt(vec2 q){ return (clamp(q, -0.97, 0.97) * 0.5 + 0.5 + abCell) * AB_CELL; }
    float abH(float b){ return b * ${(HIGH - LOW).toFixed(3)} + (${LOW.toFixed(3)}); }
  `;
  const FRAG = `
      if (kind > 5.5) {
        float abK = floor(vAb * 2.0 + 0.001), abSeed = clamp((vAb * 2.0 - abK - 0.04) / 0.9, 0.0, 1.0);
        abCell = vec2(mod(abK, ${NX}.0), floor(abK / ${NX}.0 + 0.01));
        bool abLoose = abK > 3.5 && abK < 5.5, abCast = abK > 5.5;
        vec3 abV = fract(abSeed * vec3(7.13, 13.71, 23.17) + 0.31);
        // Each strike bends the outline and the rays its own way.
        float abR = length(q0);
        vec2 abDir = q0 / max(abR, 1e-3);
        float abPh = abV.x * 6.2832, abTw = (abV.y - 0.5) * 0.35 * smoothstep(0.15, 0.8, abR);
        float abC = cos(abTw), abS = sin(abTw);
        mat2 abRot = mat2(abC, abS, -abS, abC);
        float abLobe = (abDir.x * abDir.x - abDir.y * abDir.y) * cos(abPh) + 2.0 * abDir.x * abDir.y * sin(abPh);
        float abLobe3 = (abDir.x * abDir.x * abDir.x - 3.0 * abDir.x * abDir.y * abDir.y) * sin(abPh * 1.7);
        float abSc = 1.0 + (0.08 * abLobe + 0.06 * abLobe3) * smoothstep(0.05, 0.3, abR) + (abV.z - 0.5) * 0.12 * (1.0 - abR);
        vec2 abQ = abRot * q0 * abSc + (abV.xy - 0.5) * 0.06 * (1.0 - abR);
        vec2 abX = abRot * gx * abSc * 0.5 * AB_CELL, abY = abRot * gy * abSc * 0.5 * AB_CELL;
        float abLx = length(abX), abLy = length(abY), abLm = max(abLx, abLy);
        abX *= max(1.0, 0.35 * abLm / max(abLx, 1e-7)); abY *= max(1.0, 0.35 * abLm / max(abLy, 1e-7));
        float abLod = clamp(log2(max(length(gx), length(gy)) * ${(S / 2).toFixed(1)}), 0.0, 5.0);
        float abFar = smoothstep(1.0, 3.5, abLod);
        vec3 abE = normalize(vEye);
        vec2 abEye = abRot * abE.xy;
        float abFill = mix(0.55, 1.0, left) * vF.w;
        vec2 abP = abQ;
        float abPar = 1.0 - smoothstep(25.0, 50.0, dist);
        if (abPar > 0.0 && abR < 0.55) {
          vec2 abRay = -abEye / max(abE.z, 0.45) * abPar * abFill * (1.0 - smoothstep(0.35, 0.55, abR));
          float h0 = min(abH(textureLod(abA, abAt(abQ), 2.0).b), 0.0);
          float h1 = min(abH(textureLod(abA, abAt(abQ - abRay * h0), 2.0).b), 0.0);
          abP = abQ - abRay * 0.5 * (h0 + h1);
        }
        vec4 abM = textureGrad(abA, abAt(abP), abX, abY), abN = textureGrad(abB, abAt(abP), abX, abY);
        float abAlb = abN.r + 0.5, abDet = abN.g, abAo = abN.b / 0.85, abRub = 1.0 - abN.a;
        vec2 abSl = (abM.xy - 128.0 / 255.0) * (2.0 * 255.0 / 127.0) * abFill;
        float abAny = abM.a + abDet + abs(abAlb - 1.0) + abs(1.0 - abAo) + dot(abSl, abSl);
        if (abAny < 0.01) discard;
        float abWorn = clamp(left * 1.25 - 0.1 * (1.0 - left), 0.0, 1.0) * smoothstep(0.0, 0.3, left) * keep;
        abWorn *= smoothstep(0.01, 0.04, abAny);
        float abGrain = 0.0;
        float abNear = 1.0 - smoothstep(18.0, 40.0, dist);
        if (abNear > 0.0 && abDet > 0.02) {
          float sc = vF.y / 3.2;
          vec2 u1 = abP * sc + abV.xy * 3.0;
          abSl -= (textureGrad(nSoil, u1, gx * sc, gy * sc).xy * 2.0 - 1.0) * 0.3 * abNear * abDet;
          abGrain = clamp((dot(textureGrad(tSoil, u1, gx * sc, gy * sc).rgb, vec3(0.333)) - 0.204) / 0.09, -2.0, 2.0) * abNear;
        }
        // From high up the mipmaps flatten the relief; give some of it back.
        abSl *= (abLoose ? 1.25 : 1.0) + 0.6 * abFar;
        float abFl = max(length(vSun.xy), 0.01);
        vec2 abTo = abRot * (vSun.xy / abFl);
        float abRise = clamp(vSun.z / abFl, 0.42, 0.65);
        vec3 abL = normalize(vec3(abTo, abRise)), abNor = normalize(vec3(-abSl, 1.0));
        float abSun = max(dot(abNor, abL), 0.0) / abL.z;
        if (abSun > 1.0) abSun = 1.0 + 1.1 * ((abSun - 1.0) / (abSun + 0.4));
        float abShK = 1.0 - smoothstep(50.0, 110.0, dist);
        if (abShK > 0.0 && abR < 0.8) {
          float h = abH(abM.b), sh = 0.0, ml = max(abLod, 1.0);
          for (int i = 1; i <= 3; i++) {
            float t = 0.015 + 0.012 * float(i * i);
            float o = abH(textureLod(abA, abAt(abP + abTo * t), ml).b) - h - t * abRise;
            sh = max(sh, smoothstep(0.0, 0.015 + 0.01 * abLod, o));
          }
          abSun *= 1.0 - sh * 0.7 * abShK * abFill;
        }
        float abLit = sunlit(vW);
        float abSky = mix(0.82, mix(0.5, 0.36, clear), abLit);
        float abOcc = mix(1.0, abAo, mix(1.2, 0.95, clear));
        float abFace = dot(abNor, normalize(vec3(abEye, abE.z))) - abE.z;
        float abForm = 1.0 + clamp(abFace, -0.4, 0.6) * mix(0.4, 0.12, clear);
        float abK2 = (abSky * abOcc + (1.0 - abSky) * abSun * mix(1.0, abOcc, 0.6)) * abForm;
        float abSoot = abM.a * (0.82 + 0.3 * abV.z) * (1.0 + 0.2 * abLobe3 * smoothstep(0.25, 0.45, abR));
        abSoot = clamp(abSoot * (1.0 - 0.4 * age) * (1.0 - 0.6 * buried) * (1.0 + abGrain * 0.12), 0.0, 1.0);
        vec3 abCol = vec3(abAlb * (1.0 + abGrain * 0.04 * abDet));
        if (abLoose) abCol *= mix(vec3(1.0), vec3(1.0, 0.96, 0.92), abDet);
        else abCol *= mix(vec3(1.0), vec3(0.98, 1.0, 1.03), abDet);
        vec3 abBurn = mix(vec3(0.38, 0.36, 0.35), vec3(0.4, 0.37, 0.36), clear);
        if (abLoose) abBurn += 0.02;
        if (abCast) abBurn -= 0.08;
        abCol *= mix(vec3(1.0), abBurn, abSoot);
        float abSh = clamp(1.0 - abSun, 0.0, 1.0) * clear * abLit;
        abCol *= abK2 * mix(vec3(1.0), vec3(0.94, 0.98, 1.08), abSh);
        abCol *= 1.0 + abRub * (0.04 + 0.08 * abFar);
        // Eased limits, so that the cracks of the rock beneath stay legible in the deepest soot.
        abCol = mix(abCol, 0.5 - 0.22 * (1.0 - exp(-(0.5 - abCol) / 0.22)), step(abCol, vec3(0.5)));
        abCol = mix(abCol, 1.3 + 0.25 * (1.0 - exp(-(abCol - 1.3) / 0.25)), step(vec3(1.3), abCol));
        abCol = mix(vec3(1.0), abCol, abWorn * (1.0 - smoothstep(0.82, 0.97, abR)));
        gl_FragColor = vec4(clamp(abCol, 0.25, 1.6) * 0.5, 1.0);
        return;
      }
  `;

  let baked = null, baking = null, sent = 0, sentTo = null;
  const stats = { marks: 0, bakeMs: 0, worst: 0, slices: 0, waited: 0 };
  let dice = 0x2b1a57;
  const own = (fn) => {
    const r = Math.random;
    Math.random = () => ((dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0) / 4294967296);
    try { return fn(); } finally { Math.random = r; }
  };

  /** Bake and send up for about `ms`. True once the marks can be drawn. */
  function prepare(THREE, ms, renderer) {
    if (api.off || api.broken) return true;
    try {
      const t0 = performance.now();
      if (!baked) {
        if (!baking) baking = bake();
        for (;;) {
          const t1 = performance.now(), r = baking.next();
          stats.worst = Math.max(stats.worst, performance.now() - t1);
          if (r.done) {
            baked = own(() => r.value.map((m) => {
              const t = new THREE.DataTexture(m, W, HT);
              t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
              t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
              return t;
            }));
            baking = null;
            break;
          }
          if (performance.now() - t0 >= ms) { stats.bakeMs += performance.now() - t0; stats.slices++; return false; }
        }
        stats.bakeMs += performance.now() - t0; stats.slices++;
        if (ms < Infinity) return false;
      }
      if (renderer && renderer.initTexture) {
        if (sentTo !== renderer) { sentTo = renderer; sent = 0; }
        if (sent < 2) { renderer.initTexture(baked[sent++]); return sent >= 2; }
      }
      return true;
    } catch (e) {
      baking = null;
      api.broken = true; console.warn('air blast marks skipped', e);
      return true;
    }
  }

  function splice(mat) {
    const a = 'void main(){', b = 'if (keep < 0.01) discard;';
    const vs = mat.vertexShader, fs = mat.fragmentShader, v = 'float cell = floor(mark.w + 0.01);';
    if (!fs.includes(a) || !fs.includes(b) || !fs.includes('float sunlit(') || !vs.includes(a) || !vs.includes(v)) return null;
    return {
      vs: vs.replace(a, 'varying float vAb;\n' + a).replace(v, v + ` vAb = max(mark.w - ${FIRST}.0, 0.0);`),
      fs: fs.replace(a, PARS + a).replace(b, b + FRAG),
    };
  }

  /** The top of the concrete slab as js/fp/command.js seats it. */
  function slabTop(b, ride) {
    const w = b.tileW || 1, h = b.tileH || 1, x = (b.tileX + w / 2) * 10, z = (b.tileY + h / 2) * 10;
    let top = -Infinity;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) top = Math.max(top, ride(x + (i / 2) * w * 4.75, z + (j / 2) * h * 4.75));
    return top - 0.3 + SLAB;
  }

  /** Make the flight craters. Sand and spice keep the craters of js/fp/craters.js. */
  function create(THREE, root, shared) {
    const B = D.FPBlastMark;
    if (!B || !B.attach || !B.rim || !B.KINDS || B.KINDS.length < 4) return D.FPCraters.create(THREE, root, shared);
    let sys = null;
    const attach = B.attach, rim = B.rim, wasOff = B.off;
    let pits = null, mat = null, hooked = false;
    const hook = {
      get ready() { return true; },
      prepare() {},
      prepareSlice() { return true; },
      lay(x, z, r, ground) {
        if (laying) return sys.lay(x, z, r, ground);
        return { kind: 5, a: Math.random() * TAU, r, st: 1, mir: 1, w1: 1, w2: 2, wa: 0.05, ground };
      },
    };
    B.attach = (T, m) => { mat = m; hooked = true; return hook; };
    B.off = false;
    try { pits = D.FPCraters.create(THREE, root, shared, () => null); } finally { B.attach = attach; B.off = wasOff; }
    if (!pits || !hooked) return pits;
    const mesh = mat, geo = root.getObjectByName('craters').geometry, U = mesh.uniforms;
    U.abA = { value: null }; U.abB = { value: null };
    const add = pits.add, update = pits.update, clear = pits.clear, erase = pits.erase;
    const max = geo.attributes.mark.count / 81;
    const kept = new Array(max).fill(null);
    let C = null, slabs = new Map(), slabAt = -1, bed = 'bedrock', laying = false, last = {}, wait = [], on = true, live = false, recent = [];

    function survey() {
      const list = (C && C.game && C.game.buildings) || [];
      if (slabAt === list.length && C.time - surveyed < 2) return;
      slabAt = list.length; surveyed = C.time;
      const ride = C.terrain && C.terrain.rideAt ? C.terrain.rideAt : C.ground;
      slabs = new Map();
      for (const b of list) {
        if (b.type !== 'concrete' || b.hp <= 0) continue;
        const top = slabTop(b, ride);
        for (let i = 0; i < (b.tileW || 1); i++) for (let j = 0; j < (b.tileH || 1); j++) slabs.set((b.tileX + i) * 4096 + b.tileY + j, top);
      }
    }
    let surveyed = -9;
    const slab = (x, z) => slabs.get(Math.floor(x / 10) * 4096 + Math.floor(z / 10));

    /** Spice buries gravel, and the craters there stay as they were. */
    function spiced(x, z) {
      const M = C.game && C.game.map, tx = Math.floor(x / 10), tz = Math.floor(z / 10);
      if (!M || !M.spiceAmount || tx < 0 || tz < 0 || tx >= M.width || tz >= M.height) return false;
      if (M.spiceAmount[tz * M.width + tx] > 0) return true;
      const t = C.terrain && C.terrain.U && C.terrain.U.tMap && C.terrain.U.tMap.value, im = t && t.image;
      return !!im && im.data && im.width === M.width && im.data[(tz * M.width + tx) * 4] > 60;
    }

    /** What a shell strikes at (x, z), or null where the craters of sand and spice stay. */
    function bedAt(x, z, under) {
      if (!C) return null;
      survey();
      if (slab(x, z) !== undefined) return 'paved';
      if (under === 'pebbles') return spiced(x, z) ? null : 'pebbles';
      if (under !== 'bedrock') return null;
      const Y = D.AirYard;
      return Y && Y.at && Y.at(x, z) > 0.7 ? 'pebbles' : 'bedrock';
    }

    function footing(x, z, r, ground) {
      let near = false;
      if (slabs.size) for (let i = Math.floor((x - r * 1.5) / 10); i <= Math.floor((x + r * 1.5) / 10) && !near; i++)
        for (let j = Math.floor((z - r * 1.5) / 10); j <= Math.floor((z + r * 1.5) / 10); j++) if (slabs.has(i * 4096 + j)) { near = true; break; }
      const e = r * 0.12;
      return (px, pz) => {
        const g = ground(px, pz);
        // The grid is coarser than the ground, so it is held above small humps.
        let h = Math.max(g, Math.min(g + 0.15, (ground(px + e, pz) + ground(px - e, pz) + ground(px, pz + e) + ground(px, pz - e)) * 0.25));
        if (near) {
          const s = slab(px, pz);
          if (s !== undefined) h = Math.max(h, s);
          else for (let i = 0; i < 4; i++) {
            const n = slab(px + (i < 2 ? (i ? e : -e) : 0), pz + (i < 2 ? 0 : (i === 2 ? e : -e)));
            if (n !== undefined) h = Math.max(h, n);
          }
        }
        return h;
      };
    }

    function pick(x, z, q) {
      const set = PICK[bed];
      let best = set[0], bs = -1;
      const start = Math.floor(q() * set.length);
      for (let i = 0; i < set.length; i++) {
        const k = set[(start + i) % set.length];
        let s = k === last[bed] ? -0.5 : 0;
        for (const c of recent) if (c.k === k) s -= 1 / (1 + Math.hypot(c.x - x, c.z - z) * 0.1);
        if (i === 0 || s > bs) { bs = s; best = k; }
      }
      last[bed] = best;
      recent.push({ x, z, k: best });
      if (recent.length > 16) recent.shift();
      return best;
    }

    sys = {
      lay(x, z, r, ground) {
        let s = ((Math.round(x * 4) * 73856093) ^ (Math.round(z * 4) * 19349663)) >>> 0;
        s = (s % 2147483646) + 1;
        const q = () => ((s = (s * 16807) % 2147483647) / 2147483647);
        q(); q();
        const k = pick(x, z, q), seed = q();
        let a = q() * TAU;
        // Rebar in paving runs along the slab.
        if (bed === 'paved') a = Math.round(a / (Math.PI / 2)) * (Math.PI / 2) + (q() - 0.5) * 0.08;
        const size = r * (bed === 'pebbles' ? 1.0 : 1.08) * (0.94 + q() * 0.16);
        return {
          kind: FIRST + k / 2 + 0.02 + seed * 0.45, a, r: size, st: 0.92 + q() * 0.2, mir: q() < 0.5 ? -1 : 1,
          w1: q() * TAU, w2: q() * TAU, wa: 0.05 + q() * 0.05, ground: footing(x, z, size, ground),
        };
      },
      /** After js/fp/airfield.js has retuned the shader. */
      dress() {
        const s = splice(mesh);
        if (!s) { live = false; return; }
        mesh.vertexShader = s.vs; mesh.fragmentShader = s.fs;
        mesh.needsUpdate = true;
        live = true;
        bind();
      },
      enter(ctx) { C = ctx; slabAt = -1; surveyed = -9; last = {}; recent = []; wait = []; },
      leave() { C = null; wait = []; slabs = new Map(); },
      /** Lay the mark. False where the old craters stay. */
      dig(x, z, r, under, ground) {
        if (!live || api.off || api.broken) return false;
        const b = bedAt(x, z, under);
        if (!b) return false;
        if (!ready()) { Math.random(); if (wait.length < 24) wait.push([x, z, r, b, ground, under]); stats.waited++; return true; }
        lay(x, z, r, b, ground, under);
        return true;
      },
      get waiting() { return wait.length; },
      get live() { return live; },
      bedAt,
      /** For comparison in the same frame. */
      toggle(v) {
        on = !!v;
        const A = geo.attributes;
        kept.forEach((c, n) => {
          if (!c || A.turn.array[n * 324 + 2] !== c.id) return;
          for (let i = 0; i < 81; i++) {
            const m = n * 81 + i;
            A.mark.array[m * 4 + 3] = on ? c.kind : c.old;
            A.position.array[m * 3 + 1] = on ? c.y[i] : c.y0[i];
          }
        });
        A.mark.clearUpdateRanges(); A.position.clearUpdateRanges();
        A.mark.needsUpdate = A.position.needsUpdate = true;
      },
    };

    function bind() { if (baked) { U.abA.value = baked[0]; U.abB.value = baked[1]; } }
    const renderer = () => (D.FP && D.FP.command && D.FP.command.handles ? (D.FP.command.handles() || {}).renderer : null) || null;
    const ready = () => !!baked && (!renderer() || !renderer().initTexture || (sentTo === renderer() && sent >= 2));

    function lay(x, z, r, b, ground, under) {
      bind();
      bed = b; laying = true;
      B.rim = (kind) => (kind >= FIRST ? rimOf(kind) : rim(kind));
      try { add.call(pits, x, z, r, 3, ground); } finally { B.rim = rim; laying = false; }
      const id = U.laid.value - 1, n = id % max, A = geo.attributes;
      const y = new Float32Array(81), y0 = new Float32Array(81);
      for (let i = 0; i < 81; i++) {
        const m = (n * 81 + i) * 3;
        y[i] = A.position.array[m + 1];
        y0[i] = ground(A.position.array[m], A.position.array[m + 2]) + 0.01;
      }
      kept[n] = { id, kind: A.mark.array[n * 324 + 3], old: under === 'bedrock' ? 5 : under === 'pebbles' ? 3 + (id & 1) : id % 3, y, y0 };
      stats.marks++;
    }

    pits.add = function (x, z, r, cell, ground, age) {
      add.call(this, x, z, r, cell, ground, age);
      const n = (U.laid.value - 1) % max, A = geo.attributes.mark;
      kept[n] = null;
      if (cell !== 3) return;
      if (A.array[n * 324 + 3] !== 5) { for (let i = 0; i < 81; i++) A.array[(n * 81 + i) * 4 + 3] = 5; A.needsUpdate = true; }
    };
    pits.update = function (dt, cam) {
      if (live && C && !api.off && !api.broken) {
        if (!ready()) { if (C.frame > 3) prepare(THREE, wait.length ? 3 : 1.5, renderer()); }
        if (api.broken && wait.length) { const w = wait; wait = []; for (const c of w) own(() => pits.add(c[0], c[1], c[2], c[5] === 'bedrock' ? 3 : c[5] === 'pebbles' ? 2 : 0, c[4])); }
        else {
          bind();
          if (wait.length) { const w = wait; wait = []; for (const c of w) own(() => lay(...c)); }
        }
      }
      return update.call(this, dt, cam);
    };
    pits.erase = function (x, z, r) {
      if (wait.length) wait = wait.filter((c) => Math.hypot(c[0] - x, c[1] - z) > r * 0.75);
      return erase.call(this, x, z, r);
    };
    pits.clear = function () { wait = []; kept.fill(null); recent = []; return clear.call(this); };
    pits.airBlast = sys;
    api.sys = sys;
    return pits;
  }

  const kindOf = (kind) => Math.floor((kind - FIRST) * 2 + 0.001);
  const rimOf = (kind) => { const K = KINDS[kindOf(kind)] || KINDS[0]; return K.R * (K.bed === 'pebbles' ? 1.1 : 1.35); };

  const api = (D.AirBlast = {
    off: false, broken: false, stats, KINDS, PICK, FIRST, S, NX, NY, sys: null,
    bake, prepare, create, splice, slabTop, kindOf, rimOf,
    get ready() { return !!baked; },
    toggle(on) { if (api.sys) api.sys.toggle(on); },
  });
})(typeof window !== 'undefined' ? window : globalThis);
