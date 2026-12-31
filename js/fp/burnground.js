/* global Dune2 */
/**
 * The ground around burnt-out tanks in the tank view. The blast strips the wind
 * ripples and throws loose sand out from the hull; as the fire burns, oily soot
 * creeps out from under the hull and its openings and ash settles in patches.
 * Each mark is a patch draped over the terrain that scales the light of the ground
 * beneath, so sun, cast shadows and rain carry through. The terrain shader buries
 * its ripples inside the same outline. Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const sm = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };

  const MAX = 16, KEEP = 10, MASKS = 8, ROW = 14, SPILLS = 3, NEAR = 3, PITS = 3;
  const LIFE = 70, LINGER = 2, FADE = 10, BRIEF = 3;
  // The baked footprint, in meters: half across, half along, and the ground around it.
  const HX = 1.6, HY = 3.4, M = 5.0, EX = HX + M, EY = HY + M;
  const W = 256, H = 320, KINDS = 4, C = 256, GMAX = 2.0;
  const GX = 12, GY = 14, V = (GX + 1) * (GY + 1);
  // Quads in the corners, wholly outside the mark, are left out.
  const inMark = (i, j) => { const f = (a, g, h) => Math.max(0, Math.abs(((a + 0.5) / g) * 2 - 1) - 1 / g) * (h + M) - h; return Math.hypot(Math.max(0, f(i, GX, HX)), Math.max(0, f(j, GY, HY))) < M * 1.3; };
  let I = 0;
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) if (inMark(i, j)) I += 6;
  const T = { soot: 0.75, relief: 1.6, grit: 1.0, ash: 1.0 };
  const KIND = { sand: 0, spice: 1, pebbles: 2, soil: 2, bedrock: 3, paved: 3 };

  /** How far the burn has spread, 0..1; it follows the paint burning off the hull. */
  const spreadAt = (age) => 0.16 * sm(0.1, 1.6, age) + 0.84 * (1 - Math.pow(1 - clamp01((age - 1) / 20), 1.7));
  /** The thrown ground appears while the blast still hides it. */
  const showAt = (age) => sm(0.05, 0.7, age);

  // ---------- baking ----------
  function* bake() {
    let seed = 4243;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const L = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) L[i] = r();
    const N = (x, y, p = 64) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = ((ix % p) + p) % p, b = (a + 1) % p, c = (((iy % p) + p) % p) << 6, d = (((((iy % p) + p) % p) + 1) % p) << 6;
      const s = L[c + a] + (L[c + b] - L[c + a]) * u, t = L[d + a] + (L[d + b] - L[d + a]) * u;
      return s + (t - s) * v;
    };
    const NZ = new Float32Array(65536);
    for (let j = 0; j < 256; j++) { if (j % 64 === 63) yield; for (let i = 0; i < 256; i++) {
      const x = i / 8, y = j / 8;
      NZ[j * 256 + i] = (N(x, y, 32) * 0.5 + N(x * 2 + 17, y * 2 + 5, 64) * 0.28 + N(x * 4 + 3, y * 4 + 29) * 0.15 + N(x * 8 + 11, y * 8 + 7) * 0.07 - 0.5) * 2.8;
    } }
    yield;
    const F = (x, y) => {
      const u = x * 8 + 8192, v = y * 8 + 8192, i = u | 0, j = v | 0, fu = u - i, fv = v - j;
      const a = i & 255, b = (i + 1) & 255, c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
      const p = NZ[c + a] + (NZ[c + b] - NZ[c + a]) * fu, q = NZ[d + a] + (NZ[d + b] - NZ[d + a]) * fu;
      return p + (q - p) * fv;
    };
    const byte = (v) => Math.round(clamp01(v) * 255);
    const enc = (g) => Math.max(0, Math.min(255, Math.round(128 + (g / GMAX) * 127)));
    const blur = (A, w, h, B, wrap) => {
      const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * B + 1;
      const X = wrap ? (x) => ((x % w) + w) % w : (x) => (x < 0 ? 0 : x >= w ? w - 1 : x);
      const Y = wrap ? (y) => ((y % h) + h) % h : (y) => (y < 0 ? 0 : y >= h ? h - 1 : y);
      for (let y = 0; y < h; y++) { let s = 0; for (let x = -B; x <= B; x++) s += A[y * w + X(x)]; for (let x = 0; x < w; x++) { tmp[y * w + x] = s / n; s += A[y * w + X(x + B + 1)] - A[y * w + X(x - B)]; } }
      for (let x = 0; x < w; x++) { let s = 0; for (let y = -B; y <= B; y++) s += tmp[Y(y) * w + x]; for (let y = 0; y < h; y++) { out[y * w + x] = s / n; s += tmp[Y(y + B + 1) * w + x] - tmp[Y(y - B) * w + x]; } }
      return out;
    };

    const AW = W * KINDS, A = new Uint8Array(AW * H * 4), B = new Uint8Array(AW * H * 4);
    const cx = (2 * EX) / W, cy = (2 * EY) / H;
    const out = (x, y) => { const qx = Math.abs(x) - HX + 0.6, qy = Math.abs(y) - HY + 0.6; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.6; };
    // A point at distance d outside the footprint, with the way out.
    const around = (d) => {
      const per = 4 * (HX + HY); let t = r() * per, x, y, nx = 0, ny = 0;
      if (t < 2 * HY) { x = HX; y = t - HY; nx = 1; } else if ((t -= 2 * HY) < 2 * HY) { x = -HX; y = t - HY; nx = -1; }
      else if ((t -= 2 * HY) < 2 * HX) { x = t - HX; y = HY; ny = 1; } else { x = t - 2 * HX - HX; y = -HY; ny = -1; }
      const l = Math.hypot(x, y * 0.6); let ox = nx * 0.6 + (x / l) * 0.6, oy = ny * 0.6 + ((y * 0.6) / l) * 0.6; const o = Math.hypot(ox, oy);
      ox /= o; oy /= o;
      return [x + ox * d, y + oy * d, ox, oy];
    };
    const hgt = new Float32Array(W * H), cind = new Float32Array(W * H), rough = new Float32Array(W * H);
    const stamp = (arr, x, y, len, wid, ang, amp, mode, wob) => {
      const px = (x + EX) / cx, py = (y + EY) / cy, n = Math.ceil((Math.max(len, wid) * (mode === 3 ? 1.8 : 1.5)) / cx), ca = Math.cos(ang), sa = Math.sin(ang);
      for (let j = -n; j <= n; j++) {
        const Y = Math.round(py) + j; if (Y < 1 || Y >= H - 1) continue;
        for (let i = -n; i <= n; i++) {
          const X = Math.round(px) + i; if (X < 1 || X >= W - 1) continue;
          const dx = (X - px) * cx, dy = (Y - py) * cy, a = (dx * ca + dy * sa) / len, b = (dy * ca - dx * sa) / wid;
          let q = a * a + b * b;
          if (q > (mode === 3 ? 3.2 : 2.2)) continue;
          const at = Y * W + X;
          if (mode === 0) arr[at] += amp * Math.exp(-q * 2.2);
          else if (mode === 1) {
            // A scoop: hollow on the near side, the spoil heaped beyond it.
            arr[at] += amp * (Math.exp(-((a - 0.55) * (a - 0.55) * 5 + b * b * 2)) * 0.8 - Math.exp(-((a + 0.3) * (a + 0.3) * 4 + b * b * 2.6)));
          } else if (mode === 3) {
            // A broad scour: a flat-floored hollow with its spoil in a low bank curving round the far side.
            const w = 0.8 + 0.4 * N(X * 0.04 + wob, Y * 0.04 + wob);
            // A long sweep, bending a little, that deepens toward its far end.
            const bb = b + 0.35 * (a * a - 0.4) * (wob > 25 ? 1 : -1);
            const e = Math.sqrt(a * a + bb * bb) * w;
            const pit = sm(1.02, 0.55, e) * sm(-1.1, 0.4, a);
            // Spoil lies in a low drift past the far end, steeper on the inside.
            const lip = Math.exp(-(((e - 1.0) / (e < 1.0 ? 0.22 : 0.32)) ** 2)) * sm(0.0, 0.9, a / Math.max(Math.sqrt(a * a + bb * bb), 0.2)) * (0.6 + 0.8 * N(X * 0.06 + wob * 2, Y * 0.06));
            arr[at] += amp * (lip * 0.8 - pit) * sm(3.2, 2.4, q);
          } else {
            q *= 0.45 + 1.3 * N(X * 0.8 + wob, Y * 0.8 + wob);
            if (q < 1) arr[at] = Math.max(arr[at], amp * Math.min(1, (1 - q) * 2.5));
          }
        }
      }
    };

    for (let k = 0; k < KINDS; k++) {
      const o = k * 13.1 + 20, lean = r() * TAU, lx = Math.cos(lean), ly = Math.sin(lean);
      hgt.fill(0); cind.fill(0); rough.fill(0);
      // A few broad scours with low heaps beyond them; the ground between lies scoured flat.
      const spots = [];
      for (let i = 0, tries = 0; i < 5 && tries < 80; tries++) {
        const d = 0.2 + r() * 0.9, [x, y, ox, oy] = around(d);
        if (spots.some(([a, b]) => Math.hypot(a - x, b - y) < 3.2)) continue;
        if (ox * lx + oy * ly < -0.3 && r() < 0.6) continue;
        spots.push([x, y]); i++;
        const len = 1.9 + r() * 0.6, wid = 0.95 + r() * 0.35, ang = Math.atan2(oy, ox) + (r() < 0.5 ? -1 : 1) * (0.3 + r() * 0.7);
        stamp(hgt, x, y, len, wid, ang, 0.26 + r() * 0.1, 3, r() * 50);
        yield;
        stamp(rough, x + ox * 0.5, y + oy * 0.5, len * 1.3, wid * 1.3, ang, 1, 0);
        // Loose clods strewn over the heap.
        for (let c = 0; c < 10; c++) {
          const t = (r() - 0.5) * 2.4, rr = 0.6 + r() * 0.9, rad = 0.07 + r() * r() * 0.16;
          stamp(hgt, x + Math.cos(ang + t) * len * rr, y + Math.sin(ang + t) * wid * rr, rad * 1.2, rad, r() * TAU, rad * 0.3, 0);
        }
        yield;
      }
      for (let i = 0; i < 5; i++) {
        const [x, y, ox, oy] = around(0.5 + r() * 1.8), len = 0.9 + r() * 0.8;
        stamp(hgt, x, y, len * 1.2, len * 0.55, Math.atan2(oy, ox) + 1.57 + (r() - 0.5), 0.14 + r() * 0.08, 0);
        stamp(rough, x, y, len, len * 0.8, 0, 0.6, 0);
        yield;
      }
      yield;
      // Cinders, thickest near the hull.
      for (let i = 0; i < 260; i++) {
        const d = -1.0 + Math.pow(r(), 1.8) * 4, [x, y] = around(d);
        const big = r() * r() * r(), rad = 0.035 + big * 0.04;
        stamp(cind, x, y, rad * (1 + r() * 0.6), rad, r() * TAU, 0.5 + r() * 0.5, 2, r() * 60);
        if (i % 130 === 129) yield;
      }
      yield;
      // Where spilt fuel carries the burn further out.
      const spills = [];
      for (let i = 0; i < 4; i++) { const [x, y] = around(-0.3); spills.push([x, y, 1.6 + r() * 0.9, 0.5 + r() * 0.5]); }
      const A1 = 256, sway = new Float32Array(A1 + 1);
      for (let i = 0; i <= A1; i++) { const a = (i / A1) * TAU, c = Math.cos(a), sn = Math.sin(a); sway[i] = (N(c * 1.3 + o, sn * 1.3 + 20) - 0.5) * 2.0 + (N(c * 3.0 + o, sn * 3.0 + 40) - 0.5) * 0.9; }
      const lobes = [];
      for (let i = 0; i < 4; i++) { const [x, y] = around(0); lobes.push([x, y, 1.6 + r() * 1.4, (i < 3 ? 1 : -0.8) * (0.7 + r() * 0.6)]); }

      for (let j = 0; j < H; j++) {
        if (j % 16 === 15) yield;
        for (let i = 0; i < W; i++) {
          const x = (i + 0.5) * cx - EX, y = (j + 0.5) * cy - EY, at = j * W + i, q = (j * AW + k * W + i) * 4;
          const d = out(x, y);
          const edge = sm(M - 0.1, M - 0.9, d);
          if (edge <= 0) { hgt[at] = 0; A[q + 3] = 0; B[q] = 0; B[q + 2] = 0; B[q + 3] = 0; continue; }
          const l = Math.hypot(x, y * 0.55) || 1, ux = x / l, uy = (y * 0.55) / l;
          const n1 = N(x * 0.3 + o, y * 0.3 + o) - 0.5, n2 = F(x * 0.9 + o, y * 0.9 + 40);
          const side = ux * lx + uy * ly;
          let lobe = 0;
          for (const [sx, sy, s, w] of lobes) lobe += w * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (s * s));
          const reach = 2.7 + 0.6 * side + lobe + 1.0 * n1;
          const cover = sm(reach + 0.3, reach - 0.6, d + n2 * 0.35) * edge;
          // A low bank shoved out from the tracks, in a few stretches.
          const bank = Math.exp(-(((d - 0.6 - n1 * 0.5) / 0.6) ** 2)) * sm(0.5, 0.75, N(x * 0.35 + 50, y * 0.35 + o));
          const body = sm(M - 0.3, 3.0, d);
          const rg = clamp01(rough[at] + bank);
          hgt[at] = (hgt[at] + bank * 0.12 - 0.1 * sm(0.6, -1.2, d + n1) + n1 * 0.15 + n2 * 0.03 * (0.3 + rg)) * body * edge;

          // The burn falls away steadily from the hull; only broad swells bend its outline.
          let sp = 0;
          for (const [sx, sy, s, w] of spills) sp += w * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (s * s));
          const ai = ((Math.atan2(y * 0.55, x) + Math.PI) / TAU) * A1, a0 = Math.min(A1 - 1, ai | 0);
          const warp = sway[a0] + (sway[a0 + 1] - sway[a0]) * (ai - a0) + (N(x * 1.6 + 3, y * 1.6 + o) - 0.5) * 0.3 + (N(x * 4.5 + 9, y * 4.5 + o) - 0.5) * 0.2;
          const burn = 1 - (d + 0.4 + (warp - 0.4 * side - Math.min(sp, 1.2)) * sm(-1.2, 0.8, d)) / 4.2;
          A[q + 3] = byte(cover);
          B[q] = byte(burn * edge);
          B[q + 2] = byte(0.5 * rg + 0.5 * clamp01(0.5 + (N(x * 0.6 + 120, y * 0.6 + o) - 0.5) * 1.6));
          B[q + 3] = byte(cind[at] * edge);
        }
      }
      yield;
      const bl = blur(hgt, W, H, 8, false);
      yield;
      for (let j = 0; j < H; j++) { if (j % 80 === 79) yield; for (let i = 0; i < W; i++) {
        const at = j * W + i, q = (j * AW + k * W + i) * 4, inb = i > 0 && j > 0 && i < W - 1 && j < H - 1;
        A[q] = enc(inb ? (hgt[at + 1] - hgt[at - 1]) / (2 * cx) : 0);
        A[q + 1] = enc(inb ? (hgt[at + W] - hgt[at - W]) / (2 * cy) : 0);
        A[q + 2] = byte(0.5 + hgt[at] * 1.5);
        B[q + 1] = byte(0.5 + (hgt[at] - bl[at]) * 5);
      } }
      yield;
    }

    // Fine grain that repeats: slopes, an even spread of grit for breaking up edges, and crease.
    const G = new Float32Array(C * C), K = new Uint8Array(C * C * 4);
    for (let i = 0; i < 1800; i++) {
      const x0 = Math.floor(r() * C), y0 = Math.floor(r() * C), big = r() * r(), len = 1.6 + big * 4.5, wid = len * (0.75 + r() * 0.25), rot = r() * 3.14, cr = Math.cos(rot), sr = Math.sin(rot);
      const amp = (i % 4 ? 1 : -0.8) * (len / 4) * (0.6 + r() * 0.6), n = Math.ceil(len * 1.5);
      for (let j = -n; j <= n; j++) for (let m = -n; m <= n; m++) {
        const a = (m * cr + j * sr) / len, b = (j * cr - m * sr) / wid, q = a * a + b * b;
        if (q > 2.2) continue;
        G[((y0 + j + C) % C) * C + ((x0 + m + C) % C)] += amp * Math.exp(-q * 2);
      }
      if (i % 350 === 349) yield;
    }
    const Z = new Float32Array(C * C);
    for (let y = 0; y < C; y++) {
      if (y % 64 === 63) yield;
      for (let x = 0; x < C; x++) {
        const i = y * C + x;
        G[i] += (N(x / 8, y / 8, 32) - 0.5) * 0.5 + (N(x / 4, y / 4, 64) - 0.5) * 0.35;
        Z[i] = G[i] * 0.5 + (N(x / 16 + 5, y / 16, 16) - 0.5) * 0.45 + (N(x / 8 + 9, y / 8 + 3, 32) - 0.5) * 0.7 + (N(x / 4 + 3, y / 4 + 7, 64) - 0.5) * 0.9 + (N(x / 2 + 3, y / 2 + 17) - 0.5) * 0.7 + (r() - 0.5) * 0.3;
      }
    }
    yield;
    // Spread the grit evenly over 0..1, so that a share of it matches a share of cover.
    let lo = 1e9, hi = -1e9;
    for (let i = 0; i < Z.length; i++) { if (Z[i] < lo) lo = Z[i]; if (Z[i] > hi) hi = Z[i]; }
    const hist = new Float32Array(1024), bin = (v) => Math.min(1023, Math.floor(((v - lo) / (hi - lo)) * 1024));
    for (let i = 0; i < Z.length; i++) hist[bin(Z[i])]++;
    for (let i = 1; i < 1024; i++) hist[i] += hist[i - 1];
    yield;
    const gb = blur(G, C, C, 3, true);
    yield;
    for (let y = 0; y < C; y++) { if (y % 64 === 63) yield; for (let x = 0; x < C; x++) {
      const i = y * C + x, at = (a, b) => G[((y + b + C) % C) * C + ((x + a + C) % C)];
      K[i * 4] = enc((at(1, 0) - at(-1, 0)) * 1.6); K[i * 4 + 1] = enc((at(0, 1) - at(0, -1)) * 1.6);
      K[i * 4 + 2] = byte(hist[bin(Z[i])] / Z.length); K[i * 4 + 3] = byte(0.5 + (G[i] - gb[i]) * 0.6);
    } }
    return [A, B, K];
  }
  let baked = null, baking = null;

  // ---------- the outline shared with the terrain ----------
  const f = (v) => v.toFixed(3);
  const OUTLINE = `
    float bgHash(vec2 p){ uvec2 q = uvec2(ivec2(floor(p)) + 65536); uint h = q.x * 374761393u + q.y * 668265263u;
      h = (h ^ (h >> 13u)) * 1274126177u; return float(h ^ (h >> 16u)) / 4294967296.0; }
    float bgNoise(vec2 p){ vec2 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
      return mix(mix(bgHash(i), bgHash(i + vec2(1.0, 0.0)), u.x), mix(bgHash(i + vec2(0.0, 1.0)), bgHash(i + vec2(1.0, 1.0)), u.x), u.y); }
    float bgOut(vec2 l, vec2 h){ vec2 q = abs(l) - h + 0.6; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.6; }
    // How far the blast has buried the ripples, d meters outside the hull centered at c.
    float bgBare(vec2 p, vec2 c, float d, float reach){
      float u = reach / 2.7;
      if (d > reach * 1.8) return 0.0;
      if (d < 0.0) return 1.0;
      vec2 o = p - c; vec2 dir = o / max(length(o), 1e-3);
      float h1 = bgHash(c * 3.0) * 6.2832, h2 = bgHash(c * 3.0 + 17.0) * 6.2832, h3 = bgHash(c * 3.0 + 41.0) * 6.2832;
      // Thrown mostly one way, with a second tongue and a side left nearly bare.
      float a1 = dot(dir, vec2(cos(h1), sin(h1))), a2 = dot(dir, vec2(cos(h2), sin(h2))), a3 = dot(dir, vec2(cos(h3), sin(h3)));
      float R = reach * (1.0 + 0.45 * a1 + 0.7 * smoothstep(0.75, 0.98, a2) - 0.4 * smoothstep(0.6, 0.97, a3) + 0.3 * smoothstep(0.8, 1.0, -a2 * 0.6 + a3 * 0.8));
      R = min(R, reach * 1.45);
      R = max(R, 1.6 * u);
      if (d > R + 2.6 * u) return 0.0;
      if (d < R - 2.6 * u) return 1.0;
      vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * p;
      float n = ((bgNoise(p * 0.4) - 0.5) * 2.2 + (bgNoise(q * 1.4 + 31.0) - 0.5) * 1.0) * u;
      if (abs(d + n - R) < 1.0 * u) n += ((bgNoise(p * 3.3 + 77.0) - 0.5) * 0.6 + (bgNoise(q * 8.0 + 13.0) - 0.5) * 0.35) * u;
      return (1.0 - smoothstep(R - 0.45 * u, R + 0.2 * u, d + n)) * (1.0 - smoothstep(reach * 1.5, reach * 1.8, d));
    }`;
  const groundU = { uBurnA: { value: new Float32Array(MASKS * 4) }, uBurnB: { value: new Float32Array(MASKS * 4) }, uBurnBox: { value: new Float32Array([1, 1, 0, 0]) } };
  const GROUND = `${OUTLINE}
    uniform vec4 uBurnA[${MASKS}]; uniform vec4 uBurnB[${MASKS}]; uniform vec4 uBurnBox;
    float burnAt(vec2 p){
      float k = 0.0;
      if (p.x < uBurnBox.x || p.y < uBurnBox.y || p.x > uBurnBox.z || p.y > uBurnBox.w) return k;
      for (int i = 0; i < ${MASKS}; i++) {
        vec4 b = uBurnB[i];
        if (b.w <= 0.0) break;
        vec4 a = uBurnA[i]; vec2 o = p - a.xy;
        float d = bgOut(vec2(dot(o, a.zw), dot(o, vec2(-a.w, a.z))), b.xy);
        k = max(k, b.w * bgBare(p, a.xy, d, b.z));
      }
      return k;
    }
`;
  /** Have the terrain bury its ripples under the thrown ground. */
  function patch(sh) {
    const a = 'float pitAt(vec2 p) {', b = 'float pit = pitAt(vWPos.xz);';
    if (!sh.fragmentShader.includes(a) || !sh.fragmentShader.includes(b)) return false;
    sh.fragmentShader = sh.fragmentShader.replace(a, () => GROUND + a).replace(b, () => b + ' pit = max(pit, burnAt(vWPos.xz));');
    Object.assign(sh.uniforms, groundU);
    return true;
  }

  // ---------- shading ----------
  const VERT = `attribute vec3 bgAt; uniform sampler2D bgData; uniform float fogDen, overhead, bgOn; uniform vec3 sunDir;
    varying vec3 vL; varying vec3 vW; varying vec3 vSun; varying vec3 vEye; flat varying vec4 vA; flat varying vec4 vB; flat varying vec4 vC; varying vec2 vVis;
    vec4 row(int i){ return texelFetch(bgData, ivec2(i, int(bgAt.z + 0.5)), 0); }
    void main(){
      vec4 a = row(0), b = row(1), c = row(2), e = row(3);
      vec2 ax = a.zw, ay = vec2(-a.w, a.z);
      vec3 to = cameraPosition - position; float l = max(length(to), 1e-3);
      vSun = vec3(dot(sunDir.xz, ax), dot(sunDir.xz, ay), sunDir.y);
      vEye = vec3(dot(to.xz, ax), dot(to.xz, ay), to.y) / l;
      vL = bgAt; vW = position; vA = b; vB = c; vC = e;
      float vis = (overhead > 0.5 ? 0.0 : 1.0 - smoothstep(140.0, 240.0, l)) * exp(-fogDen * fogDen * l * l) * c.y * bgOn;
      float lens = projectionMatrix[1][1] * 0.7002;
      vVis = vec2(vis, l / mix(1.0, lens, smoothstep(1.25, 1.9, lens)));
      float pull = min(min(0.07 / max(to.y / l, 0.05), 1.2), l * 0.5);
      gl_Position = vis > 0.002 ? projectionMatrix * viewMatrix * vec4(position + to / l * pull, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
    }`;

  const FRAG = `#include <packing>
    uniform sampler2D bgData, bgRelief, bgInfo, bgCrumb, tSoil, nSoil, shade0, shade1; uniform mat4 shadeM0, shadeM1; uniform vec4 shadeK, bgWet, bgT;
    uniform float sunK; uniform vec3 sunDir;
    varying vec3 vL; varying vec3 vW; varying vec3 vSun; varying vec3 vEye; flat varying vec4 vA; flat varying vec4 vB; flat varying vec4 vC; varying vec2 vVis;
    ${OUTLINE}
    vec4 row(int i){ return texelFetch(bgData, ivec2(i, int(vL.z + 0.5)), 0); }
    float depthAt(sampler2D t, vec2 q, float z){ return step(z, unpackRGBAToDepth(textureLod(t, q, 0.0))); }
    float litIn(sampler2D t, vec4 c, float bias, float r){
      vec2 o = vec2(r, r * 0.4); float z = c.z + bias;
      return 0.5 * (depthAt(t, c.xy + o, z) + depthAt(t, c.xy - o, z)); }
    float sunlit(vec3 w){
      vec4 p = vec4(w + vec3(0.0, 0.35, 0.0) + sunDir * 1.2, 1.0);
      if (shadeK.y > 0.0) { vec4 c = shadeM1 * p; vec2 e = abs(c.xy - 0.5) * 2.0;
        if (max(e.x, e.y) < 0.85 && c.z > 0.0 && c.z < 1.0) return litIn(shade1, c, shadeK.w, 2.0 / 2048.0); }
      if (shadeK.x > 0.0) { vec4 c = shadeM0 * p;
        if (c.x > 0.0 && c.x < 1.0 && c.y > 0.0 && c.y < 1.0 && c.z < 1.0) return litIn(shade0, c, shadeK.z, 1.0 / 2048.0); }
      return 1.0; }
    const vec2 HB = vec2(${f(HX)}, ${f(HY)}), EB = vec2(${f(EX)}, ${f(EY)});
    const float GK = ${GMAX.toFixed(2)} * 255.0 / 127.0;

    void main(){
      vec2 l = vL.xy;
      vec2 gx = dFdx(l), gy = dFdy(l), wx = dFdx(vW.xz), wy = dFdy(vW.xz);
      float d = bgOut(l, vA.xy);
      float ks = vA.z;
      if (d > ${f(M)} * ks) discard;
      float left = vVis.x, dist = vVis.y;
      float kind = vB.z, spread = vC.x, shown = vC.y, gone = row(13).x;
      vec2 mir = vC.zw;
      bool rock = kind > 2.5, stony = kind > 1.5 && !rock, spice = kind > 0.5 && kind < 1.5, sandy = kind < 1.5;
      float clear = smoothstep(0.35, 1.0, sunK), wet = bgWet.x;

      // Newer marks and shell craters take over the ground they share.
      float keep = 1.0, dug = 0.0;
      if (vB.w > 0.5) {
        for (int i = 0; i < ${NEAR}; i++) {
          vec4 n = row(7 + i);
          if (n.w <= 0.0) break;
          keep *= 1.0 - n.w * (1.0 - smoothstep(0.7, 1.5, length(l - n.xy) / n.z));
        }
        for (int i = 0; i < ${PITS}; i++) {
          vec4 n = row(10 + i);
          if (n.w <= 0.0) break;
          dug = max(dug, n.w * (1.0 - smoothstep(0.7, 1.7, length(l - n.xy) / n.z)));
        }
        if (keep < 0.01) discard;
      }

      // Inside the footprint the baked ground stretches to fit; outside it keeps its scale.
      vec2 al = abs(l);
      vec2 sc = mix(vec2(1.0 / ks), HB / vA.xy, step(al, vA.xy));
      vec2 bq = sign(l) * (min(al, vA.xy) / vA.xy * HB + max(al - vA.xy, 0.0) / ks) * mir;
      vec2 us = 0.5 / EB * vec2(1.0 / ${KINDS}.0, 1.0);
      vec2 uv = (clamp(bq / EB, -0.985, 0.985) + 1.0) * EB * us + vec2(vA.w / ${KINDS}.0, 0.0);
      vec2 dx = gx * sc * mir * us, dy = gy * sc * mir * us;
      vec4 m = textureGrad(bgRelief, uv, dx, dy), n = textureGrad(bgInfo, uv, dx, dy);
      float burn = n.r;
      // Fuel runs out under each opening and carries the burn further there.
      float spill = 0.0;
      for (int i = 0; i < ${SPILLS}; i++) {
        vec4 s = row(4 + i);
        if (s.w <= 0.0) break;
        vec2 o = (l - s.xy) / (s.z * ks * 1.3);
        spill = max(spill, s.w * exp(-dot(o, o) * 1.3));
      }
      float edge = 1.0 - smoothstep(${f(M - 0.9)} * ks, ${f(M - 0.1)} * ks, d);
      burn = min(1.0, burn + (1.0 - burn) * spill * 0.38 * edge);
      float bare = sandy ? bgBare(vW.xz, row(0).xy, d, vB.x) : 0.0;
      float cover = (sandy ? bare : m.a) * edge;
      float cind = n.a;
      if (cover + cind < 0.01 && burn < 0.2) discard;

      // At a low angle, filter fine detail more evenly both ways so that it does not smear into streaks.
      float lx = length(gx), ly = length(gy), fmax = max(max(lx, ly), 1e-5), fmin = max(min(lx, ly), 1e-5);
      float graze = smoothstep(2.5, 8.0, fmax / fmin);
      float widen = max(1.0, fmax / fmin / 2.0);
      vec2 fx = lx < ly ? gx * widen : gx, fy = lx < ly ? gy : gy * widen;

      float nearK = 1.0 - smoothstep(30.0, 70.0, dist);
      vec2 off = vec2(vA.w * 0.37, vA.w * 0.61);
      const float CS = 1.0 / 2.8, CB = 1.0 / 6.3;
      vec4 cr = textureGrad(bgCrumb, l * CS + off, fx * CS, fy * CS);
      vec4 cb = textureGrad(bgCrumb, l.yx * CB + off.yx, fx.yx * CB, fy.yx * CB);
      // Grit spread evenly over -0.5..0.5; filtering narrows it, so stretch it back a little.
      float lost = clamp(fmax * CS * ${C}.0 / 5.0, 0.0, 1.0);
      float grit = mix((cr.b - 0.5) * 1.25 + (cb.b - 0.5) * 0.55, (cb.b - 0.5) * 1.4, lost);
      grit *= mix(1.0, 0.55, graze) * (1.0 - 0.5 * smoothstep(40.0, 100.0, dist));
      float rough = n.b;
      float calm = mix(1.0, 0.6, graze) * bgT.z;
      vec2 g = ((cr.xy - 128.0 / 255.0) * 0.8 * nearK + (cb.yx - 128.0 / 255.0) * 0.3 * (1.0 - 0.6 * smoothstep(30.0, 90.0, dist))) * GK * calm;
      float fine = (cr.a - 0.5) * 2.0 * nearK + (cb.a - 0.5) * 1.0;
      float grain = 0.0;
      if (nearK > 0.0) {
        const float SS = 1.0 / 3.2;
        grain = clamp((dot(textureGrad(tSoil, l * SS + off, fx * SS, fy * SS).rgb, vec3(0.333)) - 0.204) / 0.09, -2.5, 2.5) * nearK;
      }
      float crease = (n.g - 0.5) * 2.0;
      float hgt = (m.b - 0.5) / 1.5;

      // The burn creeps outward: whole against the hull, thinning into scattered grains at its edge.
      float th = mix(0.95, (sandy ? 0.49 : 0.45) - 0.05 * smoothstep(25.0, 70.0, dist), spread);
      float front = burn - th - crease * 0.015;
      float share = smoothstep(-0.12, 0.14, front);
      float aa = clamp(0.14 + lost * 0.2 + graze * 0.12, 0.14, 0.45);
      float soot = mix(share, smoothstep(-aa, aa, (share * 1.5 - 0.75) + grit * 1.1), 0.85 - 0.35 * graze) * smoothstep(0.0, 0.1, share);
      float deep = smoothstep(-0.02, 0.36, front);
      // A thinner scorch runs ahead of it, laid by the blast.
      float singe = smoothstep(-0.2, 0.05, front + grit * 0.1) * shown;
      float body = mix(0.64, 1.0, deep) * soot;
      body *= 1.0 - gone * (0.35 + 0.2 * (grit + 0.5));
      // Grains of sand show through even where it lies thickest.
      body *= 0.92 - grit * 0.12 - grain * 0.04 - fine * 0.04;

      float worn = clamp(left * 1.3 - (grit * 0.5 + 0.3) * 0.6 * (1.0 - left), 0.0, 1.0) * smoothstep(0.0, 0.3, left) * keep;
      if (worn < 0.004) discard;

      // Relief of the thrown ground.
      float rel = (rock ? 0.15 : stony ? 0.45 : 1.0) * bgT.y * shown * (1.0 - 0.8 * dug) * (1.0 - 0.35 * smoothstep(25.0, 80.0, dist));
      vec2 s = (m.xy - 128.0 / 255.0) * GK * mir * rel * mix(0.4, 1.0, cover) * mix(1.0, 0.8, graze) + g * cover * mix(0.7, 1.3, rough) * (rock ? 0.2 : stony ? 0.4 : 1.0) * shown * (1.0 - 0.6 * dug);
      float flatL = max(length(vSun.xy), 0.01);
      vec2 toSun = vSun.xy / flatL;
      vec3 L = normalize(vec3(toSun, clamp(vSun.z / flatL, 0.4, 0.8)));
      vec3 N = normalize(vec3(-s, 1.0)), E = normalize(vEye);
      float sun = max(dot(N, L), 0.0) / L.z;
      float lit = sunlit(vW);
      // Heaps throw a little shade behind them.
      if (sandy && nearK > 0.0 && cover > 0.05 && lit > 0.0) {
        vec2 st = toSun * mir * us;
        float h1 = (textureGrad(bgRelief, uv + st * 0.35, dx, dy).b - 0.5) / 1.5 - hgt;
        float h2 = (textureGrad(bgRelief, uv + st * 0.8, dx, dy).b - 0.5) / 1.5 - hgt;
        float occ = max(smoothstep(-0.02, 0.08, h1 - 0.35 * 0.22), smoothstep(-0.02, 0.12, h2 - 0.8 * 0.22));
        sun *= 1.0 - occ * mix(0.3, 0.45, clear) * nearK * min(rel, 1.0) * cover;
      }
      float mid = smoothstep(8.0, 30.0, dist);
      if (sun > 1.0) sun = 1.0 + (1.3 + 0.3 * mid) * mix(0.6, 1.0, clear) * ((sun - 1.0) / (sun + 0.3));
      float sky = mix(0.76, mix(0.5, 0.36, clear), lit);
      float cv = cover * rel;
      float ao = 1.0 + (crease * mix(0.4, 0.25, clear) * cover + fine * mix(0.3, 0.24, clear) * cover * mix(0.8, 1.2, rough) + grain * 0.07 * cover) * min(rel * 1.2, 1.0) + hgt * 0.4 * cv;
      float form = 1.0 + clamp(dot(N, E) - E.z, -0.3, 0.6) * mix(0.22, 0.1, clear);
      float k = max((sky * ao + (1.0 - sky) * sun) * form, 0.55);
      k = 1.0 + (k - 1.0) * (1.0 + 0.2 * body);

      // Albedo.
      float cov = cover * shown * (1.0 - 0.7 * dug);
      vec3 alb = vec3(1.0);
      if (sandy) {
        // Sand stripped of its ripples reads paler; turned sand from below is a shade deeper.
        alb *= 1.0 - bare * shown * mix(0.1, 0.04, clear) * (1.0 - 0.5 * wet);
        alb *= 1.0 + (grain * 0.08 + grit * 0.07) * cov;
        alb *= mix(vec3(1.0), vec3(0.96, 0.94, 0.93), cov * smoothstep(0.0, -0.15, hgt));
        alb *= 1.0 + 0.04 * cov * smoothstep(0.02, 0.12, hgt) * (1.0 - 0.6 * wet);
        if (spice) alb *= mix(vec3(1.0), vec3(0.92, 1.04, 1.12), cov * (0.5 + 0.5 * smoothstep(0.0, -0.1, hgt)));
      } else if (stony) {
        alb *= 1.0 + (0.08 + (rough - 0.5) * 0.12 + grain * 0.06) * cov;
        alb *= mix(vec3(1.0), vec3(1.0, 0.98, 0.95), cov);
      } else {
        // Dust blown off the stone leaves it a touch paler in streaks.
        alb *= 1.0 + (0.14 + grain * 0.06) * cov * smoothstep(0.3, 0.7, rough + grit * 0.4);
      }

      float dk = bgT.x * (1.0 - 0.15 * row(13).y) * (1.0 - 0.45 * dug) * (1.0 - 0.42 * wet) * mix(0.95, 1.0, clear);
      // Singed ground browns; soot greys it down toward charcoal.
      vec3 brown = spice ? vec3(0.78, 0.82, 0.88) : rock || stony ? vec3(0.8, 0.78, 0.76) : vec3(0.84, 0.81, 0.78);
      alb *= mix(vec3(1.0), brown, singe * (1.0 - 0.4 * dug) * (1.0 - 0.4 * wet));
      vec3 char_ = spice ? vec3(1.0 - dk * 1.08, 1.0 - dk * 0.84, 1.0 - dk * 0.55) : rock || stony ? vec3(1.0 - dk * 1.03, 1.0 - dk * 0.98, 1.0 - dk * 0.9) : vec3(1.0 - dk * 1.06, 1.0 - dk * 0.98, 1.0 - dk * 0.82);
      char_ = max(char_, vec3(0.18));
      // Oily fuel soaked in under the openings is darker and a little browner.
      float oil = smoothstep(0.45, 0.95, spill + grit * 0.3) * smoothstep(0.1, 0.6, spread);
      alb *= mix(vec3(1.0), char_ * mix(vec3(1.0), vec3(0.9, 0.89, 0.89), oil), clamp(body, 0.0, 1.0));
      // Ash settles in grey patches as the fire dies down.
      float ash = smoothstep(0.0, 0.6, (rough - 0.45) * 1.0 + grit * 0.9) * deep * smoothstep(0.45, 1.0, spread) * bgT.w * (1.0 - 0.6 * wet) * (1.0 - oil * 0.7);
      vec3 ashC = spice ? vec3(0.26, 0.45, 0.8) : rock || stony ? vec3(0.62, 0.64, 0.68) : vec3(0.42, 0.47, 0.58);
      alb = mix(alb, ashC * (1.0 + grain * 0.1), ash * 0.25);
      // Cinders.
      float cd = cind * shown * (1.0 - 0.6 * dug) * mix(0.75, 1.0, spread) * (1.0 - 0.5 * graze);
      alb = mix(alb, min(alb, char_ * 1.3), cd * 0.7);

      float sh = clamp(1.0 - sun, 0.0, 1.0) * clear * lit;
      vec3 c = k * alb * mix(vec3(1.0), vec3(0.94, 0.98, 1.08), sh);
      // A faint sheen on soaked fuel, seen against the light.
      float sheen = oil * pow(max(dot(reflect(-E, N), L), 0.0), 12.0) * lit * clear;
      c += sheen * 0.06;
      c = mix(vec3(1.0), c, worn * edge);
      gl_FragColor = vec4(clamp(c, 0.16, 1.9) * 0.5, 1.0);
    }`;

  function create(THREE, group, shared) {
    const A = D.FPAssets && D.FPAssets.tex;
    if (!A || !A.drock || !A.drock.diff || !A.drock.nor || !shared || !shared.shade0) return null;
    const pos = new Float32Array(MAX * V * 3), at = new Float32Array(MAX * V * 3), idx = new Uint16Array(MAX * I);
    for (let n = 0, q = 0; n < MAX; n++) for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      if (!inMark(i, j)) continue;
      const o = n * V + j * (GX + 1) + i;
      idx.set([o, o + 1, o + GX + 1, o + GX + 1, o + 1, o + GX + 2], q); q += 6;
    }
    const geo = new THREE.BufferGeometry();
    const attrs = [['position', pos], ['bgAt', at]].map(([k, a]) => { const b = new THREE.BufferAttribute(a, 3).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(k, b); return b; });
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    const data = new Float32Array(MAX * ROW * 4);
    const tex = new THREE.DataTexture(data, ROW, MAX, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    const wet = D.FPRain && D.FPRain.wetU && D.FPRain.wetU.uWet;
    const U = { bgData: { value: tex }, bgRelief: { value: null }, bgInfo: { value: null }, bgCrumb: { value: null }, tSoil: { value: A.drock.diff }, nSoil: { value: A.drock.nor },
      bgWet: wet || { value: new Float32Array(4) }, bgT: { value: new Float32Array(4) }, bgOn: { value: 1 } };
    for (const k of ['sunK', 'fogDen', 'sunDir', 'overhead', 'shade0', 'shade1', 'shadeM0', 'shadeM1', 'shadeK']) U[k] = shared[k];
    const tune = () => U.bgT.value.set([T.soot, T.relief, T.grit, T.ash]);
    tune();
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: U, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }));
    mesh.name = 'burnground';
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    mesh.visible = false;
    group.add(mesh);
    const ruts = group.children.find((o) => o.material && o.material.uniforms === shared);
    if (ruts) mesh.onBeforeRender = (r, scene, cam) => { if (!ruts.visible) ruts.onBeforeRender(r, scene, cam); };

    const run = (all) => {
      if (U.bgRelief.value) return;
      if (!baked) {
        if (D.FPTankEase && D.FPTankEase.waiting('burnground') && all !== true) return all ? undefined : setTimeout(run, 10);
        baking = baking || bake();
        let r;
        const t0 = Date.now();
        do { r = baking.next(); if (!r.done && !all && Date.now() - t0 >= 3) return setTimeout(run, 16); if (!r.done && all > 0 && all !== true && performance.now() >= all) return; } while (!r.done);
        baking = null;
        baked = r.value.map((m, i) => {
          const t = new THREE.DataTexture(m, i < 2 ? W * KINDS : C, i < 2 ? H : C);
          t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
          if (i === 2) t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = i < 2 ? 8 : 4; t.needsUpdate = true;
          return t;
        });
      }
      [U.bgRelief.value, U.bgInfo.value, U.bgCrumb.value] = baked;
    };

    let crowd = 0, seed = 613, clock = 0, begun = false, lastKind = -1, used = 0, masked = false;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const marks = new Array(MAX).fill(null), craters = [], waiting = [];
    const put = (c, i, a, b, d, e) => { const o = (c.slot * ROW + i) * 4; data[o] = a; data[o + 1] = b; data[o + 2] = d; data[o + 3] = e; };
    const local = (c, x, z) => { const dx = x - c.x, dz = z - c.z; return [dx * c.ax + dz * c.az, -dx * c.az + dz * c.ax]; };

    function write(c) {
      const age = clock - c.t;
      put(c, 2, c.reach, c.k * c.keep, c.kind, c.over.length || c.pits.length ? 1 : 0);
      put(c, 3, Math.min(c.most, spreadAt(age)), showAt(age), c.mx, c.my);
      put(c, 13, c.gone == null ? 0 : sm(0, 4, age - c.gone), crowd, 0, 0);
      for (let i = 0; i < NEAR; i++) {
        const o = c.over[i];
        if (o) { const by = o.by, w = marks[by.slot] === by ? by.k * by.keep * showAt(clock - by.t) : 0; put(c, 7 + i, o.x, o.y, o.r, Math.max(w, 0.001)); } else put(c, 7 + i, 0, 0, 1, 0);
      }
      for (let i = 0; i < PITS; i++) {
        const o = c.pits[i];
        if (o) put(c, 10 + i, o.x, o.y, o.r, Math.max(0.001, clamp01((clock - o.t) / 0.25) * (1 - sm(42, 120, clock - o.t)))); else put(c, 10 + i, 0, 0, 1, 0);
      }
    }
    function link(c, p) {
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > c.R + p.r * 1.7) return;
      const [x, y] = local(c, p.x, p.z);
      c.pits.push({ x, y, r: p.r, t: p.t, d });
      if (c.pits.length > PITS) { c.pits.sort((a, b) => a.d - b.d); c.pits.length = PITS; }
    }

    function mask(cam) {
      const MA = groundU.uBurnA.value, MB = groundU.uBurnB.value, BX = groundU.uBurnBox.value;
      const near = [];
      if (cam && !api.plain) for (const c of marks) {
        if (!c || c.kind > 1) continue;
        const d = Math.hypot(c.x - cam.x, c.z - cam.z);
        c.w = c.k * c.keep * showAt(clock - c.t) * clamp01((150 - d) / 40);
        if (c.w > 0.003) { c.d = d; near.push(c); }
      }
      if (!near.length) { if (masked) { MB.fill(0); BX.set([1, 1, 0, 0]); masked = false; } return; }
      if (near.length > MASKS) {
        near.sort((p, q) => p.d - q.d);
        const cut = near[MASKS].d;
        near.length = MASKS;
        for (const c of near) c.w *= clamp01((cut - c.d) / 10);
      }
      MB.fill(0); BX.set([1e9, 1e9, -1e9, -1e9]);
      near.forEach((c, i) => {
        MA.set([c.x, c.z, c.ax, c.az], i * 4);
        MB.set([c.hx, c.hy, c.reach, Math.max(c.w, 0.001)], i * 4);
        const r = c.R + 1;
        BX[0] = Math.min(BX[0], c.x - r); BX[1] = Math.min(BX[1], c.z - r); BX[2] = Math.max(BX[2], c.x + r); BX[3] = Math.max(BX[3], c.z + r);
      });
      masked = true;
    }

    /** Lay a mark for a hull at (x, z) whose right-hand side faces (ax, az). */
    function add(o, ground, surface) {
      run(true);
      let slot = marks.indexOf(null);
      if (slot < 0) {
        // All taken: reuse the faintest, oldest one.
        let best = 1e9;
        marks.forEach((c, i) => { const v = c.k * c.keep * 100 - (clock - c.t) * 0.1 - (c.r ? 0 : 50); if (v < best) { best = v; slot = i; } });
      }
      let kind = Math.floor(rnd() * KINDS);
      if (kind === lastKind) kind = (kind + 1) % KINDS;
      lastKind = kind;
      const ks = Math.max(0.6, Math.min(1.1, 0.4 + (o.hy + o.hx) * 0.12));
      const c = { slot, x: o.x, z: o.z, ax: o.ax, az: o.az, hx: o.hx, hy: o.hy, ks, t: clock, k: 1, keep: 1, goal: 1, r: o.r || null, end: LIFE - FADE, fade: FADE,
        most: 1, gone: null, kind: KIND[surface] || 0, mx: rnd() < 0.5 ? -1 : 1, my: rnd() < 0.5 ? -1 : 1, reach: 2.7 * ks, R: Math.hypot(o.hx, o.hy) + M * ks, over: [], pits: [], w: 0, d: 0 };
      const ex = o.hx + M * ks, ey = o.hy + M * ks;
      for (let j = 0, v = slot * V; j <= GY; j++) for (let i = 0; i <= GX; i++, v++) {
        const lx = ((i / GX) * 2 - 1) * ex, ly = ((j / GY) * 2 - 1) * ey;
        const px = c.x + lx * c.ax - ly * c.az, pz = c.z + lx * c.az + ly * c.ax;
        pos[v * 3] = px; pos[v * 3 + 1] = ground(px, pz) + 0.01; pos[v * 3 + 2] = pz;
        at[v * 3] = lx; at[v * 3 + 1] = ly; at[v * 3 + 2] = slot;
      }
      for (const a of attrs) { a.addUpdateRange(slot * V * 3, V * 3); a.needsUpdate = true; }
      put(c, 0, c.x, c.z, c.ax, c.az);
      put(c, 1, c.hx, c.hy, ks, kind);
      for (let i = 0; i < SPILLS; i++) { const s = (o.spills || [])[i]; put(c, 4 + i, s ? s[0] : 0, s ? s[1] : 0, s ? s[2] : 1, s ? s[3] : 0); }
      for (const old of marks) {
        if (!old || old.slot === slot) continue;
        const d = Math.hypot(old.x - c.x, old.z - c.z), reach = (c.hx + c.hy) / 2 + 2.4 * ks;
        if (d > reach * 1.5 + (old.hx + old.hy) / 2 + 3.5 * old.ks) continue;
        const [x, y] = local(old, c.x, c.z);
        old.over.push({ x, y, r: reach, by: c, d });
        old.over = old.over.filter((e) => marks[e.by.slot] === e.by || e.by === c);
        if (old.over.length > NEAR) { old.over.sort((a, b) => a.d - b.d); old.over.length = NEAR; }
        if (d < Math.min(c.hx, c.hy) + 1.5) old.goal = 0, old.slow = true;
      }
      for (const p of craters) if (clock - p.t < 120) link(c, p);
      marks[slot] = c;
      // The oldest give way before their places are needed, those without a hull first.
      const live = marks.filter((m) => m && m.end > clock - m.t).sort((a, b) => (a.r ? 1 : 0) - (b.r ? 1 : 0) || a.t - b.t);
      for (let i = 0; i < live.length - KEEP; i++) { live[i].end = clock - live[i].t; live[i].fade = BRIEF; }
      write(c);
      tex.needsUpdate = true;
      used = Math.max(used, slot + 1);
      geo.setDrawRange(0, used * I);
      mesh.visible = true;
      return c;
    }

    const sys = {
      mesh, marks, add, tune,
      get ready() { return !!U.bgRelief.value; },
      count() { let n = 0; for (const c of marks) if (c && c.k * c.keep > 0) n++; return n; },
      prepare() { if (!begun) { begun = true; setTimeout(run, 150); } },
      prepareSlice(ms, quiet) { if (!begun && !quiet) return true; run(performance.now() + ms); return !!U.bgRelief.value; },
      wait(r) { if (waiting.length < 32) waiting.push({ r, t: clock }); },
      /** A blast at (x, z) of size s. True if its mark on the ground is drawn here. */
      blast(x, z, s, ground, under) {
        if (api.off || !ground || !under) return false;
        let best = -1, bd = 6;
        waiting.forEach((w, i) => { const p = w.r.v.obj.position, d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = i; } });
        if (best >= 0) {
          const r = waiting.splice(best, 1)[0].r, o = fit(r);
          add(o, ground, under(o.x, o.z));
          return true;
        }
        // A vehicle destroyed that leaves no hull behind leaves no mark either.
        return s === 1.4;
      },
      crater(x, z, r, cell, age) {
        const p = { x, z, r: r * (cell === 3 ? 0.45 : 0.42), t: clock - (age || 0) };
        craters.push(p);
        if (craters.length > 48) craters.shift();
        for (const c of marks) if (c) link(c, p);
      },
      erase(x, z, r) {
        for (const c of marks) {
          if (!c) continue;
          const d = Math.hypot(c.x - x, c.z - z) - c.hx * 0.5;
          if (d > r) continue;
          c.goal = Math.min(c.goal, clamp01((d - r * 0.8) / (r * 0.2)));
          c.slow = false;
        }
        for (let i = craters.length - 1; i >= 0; i--) if (Math.hypot(craters[i].x - x, craters[i].z - z) < r * 0.75) craters.splice(i, 1);
      },
      update(dt, cam) {
        clock += dt;
        while (waiting.length && clock - waiting[0].t > 0.5) waiting.shift();
        if (!mesh.visible) return;
        U.bgOn.value = api.plain ? 0 : 1;
        let any = false, n = 0;
        for (const c of marks) if (c) n++;
        crowd += (clamp01((n - 4) / 6) - crowd) * Math.min(1, dt);
        for (let i = 0; i < MAX; i++) {
          const c = marks[i];
          if (!c) continue;
          const age = clock - c.t;
          // Once the hull has gone the wind takes the mark back; one cleared away early takes its mark along.
          if (c.r && (c.r.out || c.r.sink > 0)) {
            const early = c.r.left >= 3;
            if (c.end > age) { c.end = Math.min(c.end, age + (early ? 0 : LINGER)); if (early) c.fade = BRIEF; }
            c.r = null; c.gone = age;
          }
          c.k = 1 - sm(c.end, c.end + c.fade, age);
          if (c.keep > c.goal) c.keep = Math.max(c.goal, c.keep - dt / (c.slow ? 1.5 : 0.6));
          if (c.k <= 0 || c.keep <= 0) { marks[i] = null; put(c, 2, 0, 0, 0, 0); continue; }
          write(c);
          any = true;
        }
        tex.needsUpdate = true;
        if (!any) { mesh.visible = false; used = 0; geo.setDrawRange(0, 0); }
        mask(cam);
      },
      clear() {
        marks.fill(null); craters.length = 0; waiting.length = 0; data.fill(0); tex.needsUpdate = true;
        used = 0; crowd = 0; geo.setDrawRange(0, 0); mesh.visible = false;
        mask(null);
      },
    };
    return sys;
  }

  /** The footprint, heading and openings of a wreck left by view.js. */
  function fit(r) {
    const v = r.v, obj = v.obj, I0 = v.info || obj.userData || {}, sc = (obj.scale && obj.scale.x) || 1;
    const e = obj.matrixWorld && obj.matrixWorld.elements;
    let ax = e ? e[0] : 1, az = e ? e[2] : 0;
    const l = Math.hypot(ax, az) || 1; ax /= l; az /= l;
    const len = (I0.len || 6) * sc, half = (I0.half || 1.5) * sc;
    const tread = I0.tread ? (I0.tread + (I0.treadW || 0.5) * 0.6) * sc : half * 0.8;
    const hx = Math.max(0.8, Math.min(half, Math.max(tread, half * 0.68))), hy = Math.max(1.2, len * 0.46);
    const spills = [];
    // Carry each opening out to the edge of the footprint.
    const spill = (x, z, rad, w) => {
      x *= sc; z *= sc;
      const side = Math.abs(x) / hx >= Math.abs(z) / hy * 0.8 || Math.abs(x) > hx * 0.5;
      if (side && Math.abs(x) > 0.2) spills.push([Math.sign(x) * (hx + 0.2), Math.max(-hy, Math.min(hy, z)), rad, w]);
      else spills.push([x * 0.5, (z < 0 ? -1 : 1) * (hy + 0.1), rad, w]);
    };
    const B = obj.broken;
    if (B && B.at) for (const h of B.at.slice(0, 2)) spill(h[0], h[2], 1.9 + Math.min(0.8, (h[3] || 0.5) * sc), 1);
    let plan = null;
    try { plan = D.FPWreckFire && D.FPWW1 && D.FPWreckFire.plan(obj); } catch (err) { plan = null; }
    if (plan && plan.vents) {
      const main = plan.vents[0], sg = (B && B.sg) || 1;
      if (main) spills.push([sg * (hx + 0.1), Math.max(-hy, Math.min(hy, main.at[2] * sc)), 2.0, 0.95]);
      for (const s of plan.vents) if (s.side && spills.length < SPILLS) spill(s.at[0], s.at[2], 1.6, 0.9);
    }
    return { x: obj.position.x, z: obj.position.z, ax, az, hx, hy, spills: spills.slice(0, SPILLS), r };
  }

  /** Share the upkeep of the shell craters, so that effects.js need only hand over its blasts. */
  function host(THREE, group, shared, craters) {
    const sys = craters && create(THREE, group, shared);
    if (!sys) return craters;
    api.sys = sys;
    const { prepare, add, update, erase, clear } = craters;
    craters.prepare = function () { sys.prepare(); return prepare.apply(craters, arguments); };
    craters.add = function (x, z, r, cell, ground, age) { sys.crater(x, z, r, cell, age); return add.apply(craters, arguments); };
    craters.update = function (dt, cam) { const o = update.apply(craters, arguments); sys.update(dt, cam); return o; };
    craters.erase = function (x, z, r) { sys.erase(x, z, r); return erase.apply(craters, arguments); };
    craters.clear = function () { sys.clear(); return clear.apply(craters, arguments); };
    craters.burnt = (x, z, s, ground, under) => sys.blast(x, z, s, ground, under);
    return craters;
  }

  const api = (D.FPBurnGround = {
    MAX, KEEP, LIFE, T, U: groundU, off: false, plain: false, sys: null,
    host, create, bake, patch, fit, spreadAt, showAt,
    ready: () => !api.sys || api.sys.ready,
    prepareSlice: (ms, quiet) => !api.sys || api.sys.prepareSlice(ms, quiet),
    /** A vehicle has just been left as a wreck; its blast follows in the same frame. */
    wreck(r) { if (api.sys && !api.off) api.sys.wait(r); },
  });
})(typeof window !== 'undefined' ? window : globalThis);
