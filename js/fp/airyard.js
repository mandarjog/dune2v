/* global Dune2 */
/**
 * Worked ground around bases seen from the ornithopter.
 *
 * The layout is the tank view's (js/fp/yard.js): the same margin at the walls, the same
 * aprons before gates and docks and the same few worn lanes, broadened for aerial
 * distances. Fill, lanes and ruts are baked into one field over the whole map, and the
 * shader cuts their edges with the grain of the ground. Only terrain chunks that touch
 * worked ground wear a twin of the flight's ground material, so shadows,
 * live ruts, craters, rain and the veil of unscouted country lie over it. The field shares
 * the sampler of that veil (tVeil), whose values are copied into a strip below it.
 * Presentation only.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const TILE = 10, SUB = 4, CELL = TILE / SUB; // the tank view's grid
  const TEXEL = 0.75, MAXN = 1536, GUT = 32; // meters per texel of the field
  const FADE = 3; // seconds the ground of a fallen building takes to go
  const GROW = 1.5;
  const STEP = 0.1; // seconds between updates of fading ground

  const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const sm = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  function hash(x, y, s) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vn(x, y, s) {
    const i = Math.floor(x), j = Math.floor(y);
    let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const a = hash(i, j, s), b = hash(i + 1, j, s), c = hash(i, j + 1, s), d = hash(i + 1, j + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  // ---------- the ground as the tank view knows it ----------
  function blur(src, w, h) {
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; for (let k = -1; k <= 1; k++) s += src[y * w + Math.max(0, Math.min(w - 1, x + k))];
      tmp[y * w + x] = s / 3;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0; for (let k = -1; k <= 1; k++) s += tmp[Math.max(0, Math.min(h - 1, y + k)) * w + x];
      out[y * w + x] = s / 3;
    }
    return out;
  }
  function sample(m, w, h, x, y) {
    const fx = Math.max(0, Math.min(w - 1.001, x - 0.5)), fy = Math.max(0, Math.min(h - 1.001, y - 0.5));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, o = j * w + i;
    const a = m[o] + (m[o + 1] - m[o]) * u, b = m[o + w] + (m[o + w + 1] - m[o + w]) * u;
    return a + (b - a) * v;
  }
  /** Rock, cliff and spice on the tank view's grid, so lanes are cut short in the same places. */
  function grid(map) {
    const w = map.width, h = map.height, T = D.config.terrain, n = w * h;
    const rock = new Float32Array(n), cliff = new Float32Array(n), spice = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      rock[i] = map.tiles[i] === T.ROCK ? 1 : 0; cliff[i] = map.tiles[i] === T.CLIFF ? 1 : 0;
      spice[i] = Math.min(1, ((map.spiceAmount && map.spiceAmount[i]) || 0) / 500);
    }
    const R = blur(rock, w, h), C = blur(cliff, w, h), S = blur(spice, w, h);
    const nx = w * SUB + 1, ny = h * SUB + 1, L = new Float32Array(nx * ny * 4);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 4, x = i / SUB, y = j / SUB;
      L[k] = sm(0.25, 0.75, sample(R, w, h, x, y));
      L[k + 1] = sm(0.05, 0.4, sm(0.3, 0.85, sample(C, w, h, x, y)));
      L[k + 2] = sample(S, w, h, x, y);
    }
    const ok = (x, z) => {
      const i = Math.round(x / CELL), j = Math.round(z / CELL);
      if (i < 2 || j < 2 || i > nx - 3 || j > ny - 3) return false;
      const k = (j * nx + i) * 4;
      return L[k + 1] < 0.1 && L[k + 2] < 0.15;
    };
    return { cell: CELL, nx, ny, L, Q: null, ok };
  }

  // ---------- layout ----------
  const gapTo = (s, x, z) => Math.hypot(Math.max(Math.abs(x - s.x) - s.hx, 0), Math.max(Math.abs(z - s.z) - s.hz, 0));
  const near2 = (s, o) => o.type !== 'concrete' && Math.abs(o.x - s.x) < s.hx + o.hx + 45 && Math.abs(o.z - s.z) < s.hz + o.hz + 45;
  const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]];

  /** A main lane out of a gate that ran its full length carries on further along the same curve. */
  function carry(L, all, ok, open) {
    const M = Object.assign({}, L, { len0: L.len });
    const free = (x, z) => ok(x, z) && (!open || open(x, z)) && !all.some((o) => o.type !== 'concrete' && gapTo(o, x, z) < 5);
    if (!L.gate || L.k < 1 || L.len < 37) return M;
    const want = L.len + 30 + 25 * L.seed;
    let u = L.len;
    for (; u < want; u += 2) if (!free(...D.FPYard.laneAt(L, u))) break;
    M.len = Math.max(L.len, u);
    return M;
  }

  /** Whether the flight's own ground is open enough for a lane to go on. */
  function openness(T) {
    if (!T || !T.heightAt) return null;
    const rocks = new Map();
    for (const P of T.props || []) {
      if (P.gone || !P.cast) continue;
      const r = (P.ext || 1) + 2;
      for (let i = Math.floor((P.x - r) / 8); i <= Math.floor((P.x + r) / 8); i++) for (let j = Math.floor((P.z - r) / 8); j <= Math.floor((P.z + r) / 8); j++) {
        const k = i * 4096 + j; let l = rocks.get(k); if (!l) rocks.set(k, (l = [])); l.push([P.x, P.z, r]);
      }
    }
    return (x, z) => {
      const h = T.heightAt(x, z);
      if (Math.abs(T.heightAt(x + 3, z) - h) > 1.2 || Math.abs(T.heightAt(x, z + 3) - h) > 1.2) return false;
      const l = rocks.get(Math.floor(x / 8) * 4096 + Math.floor(z / 8));
      return !l || !l.some((q) => Math.hypot(q[0] - x, q[1] - z) < q[2]);
    };
  }

  /** One site's share of the field: cover, traffic, ruts, scuffs. */
  function bake(F, s, lanes, long, all) {
    const Y = D.FPYard, G = F.G, tx = F.tx;
    const st = Y.stamp(F.H, s, lanes, all);
    const sx0 = st.i0 * CELL, sz0 = st.j0 * CELL, sx1 = (st.i0 + st.w - 1) * CELL, sz1 = (st.j0 + st.h - 1) * CELL;
    let x0 = sx0, z0 = sz0, x1 = sx1, z1 = sz1;
    for (const L of long) for (let u = 0; u <= L.len + 3; u += 3) {
      const [x, z] = Y.laneAt(L, Math.min(u, L.len));
      x0 = Math.min(x0, x - 11); x1 = Math.max(x1, x + 11); z0 = Math.min(z0, z - 11); z1 = Math.max(z1, z + 11);
    }
    const i0 = Math.max(0, Math.floor(x0 / tx)), j0 = Math.max(0, Math.floor(z0 / tx));
    const i1 = Math.min(F.w - 1, Math.ceil(x1 / tx)), j1 = Math.min(F.h - 1, Math.ceil(z1 / tx));
    const w = Math.max(0, i1 - i0 + 1), h = Math.max(0, j1 - j0 + 1);
    const A = new Float32Array(w * h * 4);
    const small = s.busy ? 1 : 0.75;
    const each = (ax, az, bx, bz, fn) => {
      const a = Math.max(0, Math.floor(ax / tx) - i0), b = Math.min(w - 1, Math.ceil(bx / tx) - i0);
      const c = Math.max(0, Math.floor(az / tx) - j0), d = Math.min(h - 1, Math.ceil(bz / tx) - j0);
      for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) fn((i0 + i + 0.5) * tx, (j0 + j + 0.5) * tx, (j * w + i) * 4);
    };
    // Solid only in the few meters at the walls; beyond, a thin share that settles in patches.
    const S = st.A, sw = st.w;
    for (let j = 0; j < st.h; j++) for (let i = 0; i < sw; i++) {
      const o = (j * sw + i) * 4, c = S[o];
      if (c <= 0) continue;
      const x = sx0 + i * CELL, z = sz0 + j * CELL, d = gapTo(s, x, z);
      const margin = d > s.core + 6 ? 0 : (1 - sm(s.core * 0.8, s.core + 4, d + (vn(x / 7, z / 7, 5) - 0.5) * 4)) * 0.92 * small;
      S[o] = Math.max(margin, Math.min(c, 0.75) * 0.5);
      S[o + 1] *= 0.5;
    }
    each(sx0, sz0, sx1, sz1, (x, z, o) => {
      const fx = (x - sx0) / CELL, fz = (z - sz0) / CELL;
      if (fx < 0 || fz < 0 || fx >= sw - 1 || fz >= st.h - 1) return;
      const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, q = (j * sw + i) * 4, p = q + sw * 4;
      for (let c = 0; c < 2; c++) A[o + c] = (S[q + c] * (1 - u) + S[q + 4 + c] * u) * (1 - v) + (S[p + c] * (1 - u) + S[p + 4 + c] * u) * v;
    });
    // The apron before each gate and dock, fanned out by vehicles swinging away.
    for (const wy of s.ways) {
      if (!wy[3]) continue;
      const [nx, nz] = SIDES[wy[0]];
      const px = nx ? s.x + nx * s.hx : s.x + wy[1], pz = nx ? s.z + wy[1] : s.z + nz * s.hz;
      const sd = s.seed + wy[0] * 31, cx = px + nx * 10, cz = pz + nz * 10;
      each(cx - 24, cz - 24, cx + 24, cz + 24, (x, z, o) => {
        const rx = x - px, rz = z - pz, u = rx * nx + rz * nz, v = rz * nx - rx * nz;
        if (u < -3 || u > 32) return;
        const spread = wy[2] + 0.5 + Math.max(u, 0) * 0.3;
        if (Math.abs(v) > spread + 7) return;
        const e = Math.abs(v) + (vn(u / 6, v / 6, sd) - 0.5) * 6;
        const m = (1 - sm(spread * 0.55, spread + 4, e)) * (1 - sm(7, 22, u + (vn(v / 5, 3.3, sd) - 0.5) * 12));
        if (m <= 0) return;
        const fan = v / (1 + Math.max(u, 0) * 0.07);
        const sc = vn(fan * 0.9, u * 0.3, sd + 5) * 0.6 + vn(fan * 1.6 + 9, u * 0.6, sd + 6) * 0.4;
        A[o] = Math.max(A[o], m);
        A[o + 1] = Math.max(A[o + 1], m);
        A[o + 3] = Math.max(A[o + 3], m * sat((sc - 0.4) * 3));
      });
    }
    for (const L of long) {
      const sd = (L.seed * 9973) | 0, ph = L.seed * 61, K = L.gate && L.k < 0.8 ? 0.5 : 0.5 + 0.5 * L.k;
      const g0 = 1.75 + (hash(sd, 1, 1) - 0.5) * 0.3, hand = hash(sd, 2, 1) < 0.5 ? -1 : 1;
      const N = Math.ceil(L.len * 2) + 2, P = new Float32Array(N * 9);
      for (let q = 0; q < N; q++) {
        const u = q / 2, t = Math.min(1, u / L.len), o = q * 9;
        const w1 = Math.sin(u * 0.11 + ph) * 0.6 + Math.sin(u * 0.23 + ph * 1.7) * 0.4;
        const w2 = Math.sin(u * 0.083 + ph * 2.3) * 0.6 + Math.sin(u * 0.19 + ph * 0.7) * 0.4;
        const apron = L.gate ? 1 - sm(4, 18, u) : 0;
        P[o] = K * (L.gate ? 1 : sm(0, 0.25, t)) * (1 - sm(L.gate ? 0.7 : 0.6, 1, t)) * (1.05 + 0.2 * w2);
        P[o + 1] = w1 * 0.9 * (L.gate ? sm(4, 20, u) : 1);
        P[o + 2] = 3.5 + 1.6 * apron + w2 * 0.8;
        // Each rut breaks off and picks up again on its own.
        for (let r = 0; r < 2; r++) {
          P[o + 3 + r] = (0.4 + 0.6 * sm(0.28, 0.5, vn(u / 4, r * 7.3, sd) * 0.7 + vn(u / 1.6, r * 5.1, sd + 1) * 0.3)) * (1 - 0.4 * apron);
          P[o + 5 + r] = 0.7 + 0.4 * vn(u / 2.5, r * 3.7, sd + 2) + 0.25 * apron;
        }
        P[o + 7] = hand * (1.1 + w2 * 0.8);
        P[o + 8] = 0.6 * sm(0.5, 0.7, vn(u / 5, 9.1, sd + 3));
      }
      const R = 10;
      for (let u0 = 0; u0 < L.len; u0 += 8) {
      const u1 = Math.min(L.len, u0 + 8), [ax, az] = Y.laneAt(L, u0), [bx, bz] = Y.laneAt(L, u1);
      each(Math.min(ax, bx) - R - 1, Math.min(az, bz) - R - 1, Math.max(ax, bx) + R + 1, Math.max(az, bz) + R + 1, (x, z, o) => {
        const ox = x - L.x, oz = z - L.z, u = ox * L.dx + oz * L.dz;
        if (u < u0 || u >= u1) return;
        const sl = 2 * L.bend * u;
        let v = (oz * L.dx - ox * L.dz - L.bend * u * u) / Math.sqrt(1 + sl * sl);
        if (v > R || v < -R) return;
        const q = ((u * 2) | 0) * 9, k = P[q];
        if (k <= 0.01) return;
        v -= P[q + 1];
        const av = Math.abs(v), bw = P[q + 2];
        // Broad ramps, which the shader cuts into gritty edges.
        const band = Math.min(1, (1 - sm(bw * 0.55, bw + 1.6, av)) * k * 1.25);
        const sh = (1 - sm(bw, bw + 4.5, av)) * Math.min(1, k);
        A[o] = Math.max(A[o], Math.max(Math.min(1, band * 1.4), sh * 0.5));
        if (av > bw + 2) return;
        A[o + 1] = Math.max(A[o + 1], band);
        if (av < 5) {
          const r = v > 0 ? 1 : 0, hw = P[q + 5 + r];
          let rut = (1 - sm(hw * 0.45, hw + 0.7, Math.abs(av - g0))) * P[q + 3 + r];
          if (P[q + 8] > 0) rut = Math.max(rut, (1 - sm(0.1, 1.1, Math.abs(Math.abs(v - P[q + 7]) - g0))) * P[q + 8]);
          A[o + 2] = Math.max(A[o + 2], Math.min(1, rut * k));
        }
        // Short scuffs left by tracks.
        const sc = vn(v * 1.1, u * 0.4, sd + 7);
        A[o + 3] = Math.max(A[o + 3], band * sat((sc - 0.45) * 3));
      });
      }
    }
    const B = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = (j * w + i) * 4;
      if (A[o] <= 0 && A[o + 1] <= 0) continue;
      const gi = Math.min(G.nx - 1, Math.round(((i0 + i + 0.5) * tx) / CELL)), gj = Math.min(G.ny - 1, Math.round(((j0 + j + 0.5) * tx) / CELL));
      const g = (gj * G.nx + gi) * 4, keep = (1 - sm(0.02, 0.3, G.L[g + 1])) * (1 - sm(0.02, 0.25, G.L[g + 2]));
      for (let c = 0; c < 4; c++) B[o + c] = sat(A[o + c] * keep) * 255;
    }
    return { i0, j0, w, h, A: B };
  }

  // ---------- shading ----------
  const HEAD = `
    uniform vec4 uYdA; // 1/texel size in m, 1/atlas w, 1/atlas h, on
    uniform vec4 uYdB[4]; // boxes holding the worked ground
    uniform vec4 uYdV; // veil origin and size in texels
    uniform vec4 uYdK; // gain on rock at low sun, at high sun, on sand, dust
    uniform vec4 uYdT; // trodden ground, scuffs, ruts, grain
    vec3 ydBase = vec3(0.0);
    float ydVeil(vec2 uv){
      if (uYdA.w < 0.5) return textureLod(tVeil, uv, 0.0).r;
      vec2 t = clamp(uv * uYdV.zw, vec2(0.5), uYdV.zw - 0.5);
      return textureLod(tVeil, (t + uYdV.xy) * uYdA.yz, 0.0).r;
    }
    bool ydIn(vec4 b, vec2 p){ return all(bvec4(greaterThan(p, b.xy), lessThan(p, b.zw))); }
    vec4 ydRead(vec2 p, float foot){
      if (uYdA.w < 0.5 || !(ydIn(uYdB[0], p) || ydIn(uYdB[1], p) || ydIn(uYdB[2], p) || ydIn(uYdB[3], p))) return vec4(0.0);
      return textureLod(tVeil, p * uYdA.x * uYdA.yz, clamp(log2(max(foot * uYdA.x, 1.0)), 0.0, 4.0));
    }`;

  // The average of the stone beneath, without its cracks.
  const BASE = ' ydBase = rc * (0.8 + 0.4 * n2.g) * mix(vec3(0.82, 0.8, 0.8), vec3(1.15, 1.08, 1.0), smoothstep(0.35, 0.65, strataB)) * (1.0 - smoothstep(0.2, 0.9, joint) * 0.25);';

  const BODY = `
    {
      float foot = sqrt(sqrt(max(dot(odx, odx) * dot(ody, ody), 1e-12)));
      vec4 yd = ydRead(p, foot);
      if (yd.r > 0.03) {
        vec2 ed = min(p, uMap - p);
        float keep = (1.0 - smoothstep(0.01, 0.12, spice)) * (1.0 - smoothstep(0.02, 0.2, cliff)) * smoothstep(0.6, 0.8, base.y) * smoothstep(0.0, 12.0, min(ed.x, ed.y));
        if (uVeil > 0.0) keep *= 1.0 - smoothstep(0.55, 0.9, ydVeil(p / uMap)) * uVeil;
        float far = smoothstep(0.06, 0.35, foot);
        vec2 cl = (textureGrad(tA, vec3(p.yx / 37.0 + 0.31, 3.0), odx.yx / 37.0 * 1.5, ody.yx / 37.0 * 1.5).rg - 0.5) * 4.9;
        float clump = clamp(cl.x * 0.6 + cl.y * 0.6, -2.2, 2.2);
        float patchy = (n3.r - 0.5) * 4.0 + (n2.g - 0.5) * 1.5 + (n3.g - 0.5) * 2.0;
        float under = clamp(rh * 3.2, -2.0, 2.0) * rmask;
        float hollow = clamp((1.02 - occ * 1.15) * 6.0, -1.0, 1.5);
        float cover = yd.r, band = yd.g;
        // Fill settles first into cracks and hollows; higher stone stays bare.
        float z = patchy * 0.8 + clump * 0.8 - under * 0.8 + hollow * 0.6;
        float m = clamp(cover, 0.01, 0.99), wd = 0.22 + 0.6 * far;
        float th = -log(m / (1.0 - m)) * 0.76;
        float yk = smoothstep(th - wd, th + wd, z) * smoothstep(0.03, 0.1, cover);
        yk = max(yk, smoothstep(0.3, 0.7, band + clump * 0.15 - under * 0.12) * 0.95);
        yk = max(yk, smoothstep(th - 1.4, th, z) * 0.3 * (1.0 - smoothstep(-0.5, 1.0, under)) * smoothstep(0.03, 0.25, cover)) * keep;
        if (yk > 0.003) {
          // Crushed stone, at the scale the ground itself uses for scree.
          const mat2 YM = mat2(0.28, 0.96, -0.96, 0.28);
          const float GS = 13.0;
          float kM = 1.0 - smoothstep(0.6, 2.0, foot);
          vec2 gu = YM * p / GS + 0.17, gx = YM * odx / GS * 1.35, gy = YM * ody / GS * 1.35;
          vec4 gr = (textureGrad(tA, vec3(gu, 3.0), gx, gy) - 0.5) * 4.9 * kM;
          vec2 gn = transpose(YM) * (tapN(3.0, gu, gx, gy) * vec2(1.0, -1.0)) * kM;
          float grain = clamp(gr.r * 0.8 + gr.g * 0.4, -2.4, 2.4);
          // Gritty margins: loose stones scatter past the edge and bare stone pokes through inside it.
          float edge = 1.0 - abs(yk * 2.0 - 1.0);
          yk = clamp(yk + (gr.g * 0.25 - under * 0.15) * edge * (1.0 - far), 0.0, 1.0);
          float scuff = yd.a / max(band, 0.25);
          float trod = clamp(band * (0.85 + 0.3 * scuff + 0.3 * far) + clump * 0.15, 0.0, 1.0);
          float rut = smoothstep(0.15 - 0.15 * far, 0.6 + 0.1 * far, yd.b + (gr.g * 0.1 + clump * 0.1) * smoothstep(0.02, 0.3, yd.b));
          rut *= mix(0.7 + 0.3 * smoothstep(-1.0, 1.0, -gr.r + clump * 0.5), 1.0, far);
          float loose = clamp(0.85 - trod * 0.45 + clump * 0.3 + patchy * 0.2, 0.0, 1.0);
          float stone = smoothstep(-0.5 - far, 0.7 + far, gr.g + (loose - 0.5) * 3.0);
          float tex = grain * mix(0.2, 0.28, stone) * uYdT.w * (1.0 - 0.3 * rut) * (1.0 - 0.25 * far);

          const vec3 LW = vec3(0.3, 0.55, 0.15);
          vec3 rc0 = mix(mix(uRock * 0.95, ydBase, step(0.001, ydBase.r)), uSand * 0.8, (1.0 - smoothstep(0.0, 0.35, gap)) * 0.25);
          vec3 dust = uSand * (dot(rc0, LW) / dot(uSand, LW));
          float grey = smoothstep(0.31, 0.64, uSun.y);
          float dusty = clamp(0.4 + patchy * 0.25 + clump * 0.2 + trod * 0.5, 0.0, 1.2);
          float gain = mix(uYdK.x, uYdK.y, grey) * (1.0 - 0.07 * far);
          vec3 yc = mix(rc0, dust, min(1.0, uYdK.w * (0.4 + dusty) + 0.35 * trod * far)) * gain;
          float churn = smoothstep(0.4, 1.4, (n3.g - 0.5) * 3.5 + clump * 0.7);
          float boost = 1.0 + mix(1.7, 0.9, grey) * far;
          float wear = trod * uYdT.x * boost - rut * uYdT.z * (1.0 + 0.7 * far) - (scuff - 0.3) * band * uYdT.y;
          yc *= max(1.04 + tex + clump * 0.1 + patchy * 0.04 - churn * 0.16 + wear, 0.4);
          // Cracks and grit of the old ground still show through.
          float thru = (0.25 + 0.3 * smoothstep(0.4, 1.6, abs(under) + clump * 0.4)) * (1.0 - 0.8 * far) * (1.0 - 0.4 * rut);
          yc = mix(yc, col * (gain * 1.11) * (1.0 + wear), thru);
          vec2 yn = gn * mix(0.7, 1.05, stone) * (1.0 - 0.4 * far) * (1.0 - 0.35 * rut) + rn * thru;

          // On sand the same wear presses out ripples and turns up firmer sand.
          float live = YDLIVE;
          vec3 ys = col * (uYdK.z + grain * 0.08 + clump * 0.05 - scuff * band * 0.06 - (rut * 0.26 + trod * 0.1) * (1.0 + 0.5 * far));
          ys *= mix(vec3(1.0), vec3(1.0, 0.95, 0.9), clamp(trod + rut, 0.0, 1.0));
          ys = mix(ys, yc * 1.3, (stone * 0.35 + 0.12 * trod) * F.r);
          ys = mix(ys, col, live * 0.6);
          ys = mix(ys, yc * 1.25, gmask * 0.5);
          vec2 ysn = mix(dn * 0.2 + gn * 0.35, dn, live);

          col = mix(col, mix(ys, yc, rmask), yk);
          dn = mix(dn, mix(ysn, yn, rmask), yk);
          gR = mix(gR, 0.97 - 0.08 * rut, yk);
          // Rain stands in the ruts.
          rh = mix(rh, grain * 0.08 - rut * 0.9 - trod * 0.15, yk);
        }
      }
    }
    `;

  const A_VEIL = 'texture2D(tVeil, (p + (haze - 0.5) * 50.0) / uMap).r';
  const A_BODY = 'if (cliff > 0.01) {';
  const A_BASE = 'rcol *= 1.0 - smoothstep(0.2, 0.9, joint) * 0.25;';

  function splice(src) {
    if (![A_VEIL, A_BODY, A_BASE, 'void main()', 'float gFoot;', 'vec2 tapN(', 'float strataB', 'float rh = 0.0'].every((a) => src.includes(a))) return null;
    // Any other reader of the veil would see the field instead.
    if ((src.match(/\btVeil\b/g) || []).length !== 2) return null;
    const live = src.includes('float rtOcc') ? 'clamp((1.0 - rtOcc) * 8.0, 0.0, 1.0)' : '0.0';
    return src.replace(A_VEIL, 'ydVeil((p + (haze - 0.5) * 50.0) / uMap)').replace(A_BASE, () => A_BASE + BASE)
      .replace(A_BODY, () => BODY.replace('YDLIVE', live) + A_BODY)
      .replace('void main()', () => HEAD + '\nvoid main()');
  }

  const f4 = (a) => ({ value: new Float32Array(a) });
  const U = { uYdA: f4(4), uYdB: f4(16), uYdV: f4(4), uYdK: f4([0.675, 0.775, 1.06, 0.6]), uYdT: f4([0.4, 0.18, 0.5, 1]) };
  const bound = { value: null };
  let source = null, dressed = false, C = null, THREE = null;
  const stats = { ms: 0, worst: 0, sites: 0, lanes: 0, chunks: 0, uploads: 0, baked: 0 };

  function own(fn) {
    let sd = 17; const shared = Math.random;
    Math.random = () => ((sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0) / 4294967296);
    try { return fn(); } finally { Math.random = shared; }
  }

  /** Dress a flight ground material in place. */
  function dress(mat) {
    const prev = mat.onBeforeCompile, key = mat.customProgramCacheKey;
    mat.onBeforeCompile = function (sh, r) {
      prev.call(this, sh, r);
      const out = splice(sh.fragmentShader);
      if (!out || !sh.uniforms.tVeil) { console.warn('airyard: shader anchor missing'); api.broken = true; return; }
      sh.fragmentShader = out;
      source = sh.uniforms.tVeil;
      if (!U.uYdA.value[3]) bound.value = source.value;
      Object.assign(sh.uniforms, U, { tVeil: bound });
    };
    mat.customProgramCacheKey = () => key.call(mat) + '-airyard';
    dressed = true;
    return mat;
  }
  const twin = (src, mat) => { mat.onBeforeCompile = src.onBeforeCompile; mat.customProgramCacheKey = src.customProgramCacheKey; return dress(mat); };
  /** Twins of the dry and wet ground for the chunks around bases; the rest keep their own. */
  function twins(mats, blank) {
    if (!D.FPYard) return mats;
    mats.yardGround = twin(mats.ground, blank());
    if (mats.wetGround) mats.yardWet = twin(mats.wetGround, blank());
    return mats;
  }
  function probe(W) {
    const P = W.parts.find((q) => !q.stone);
    return P ? [W.mats.yardGround, W.mats.yardWet].filter(Boolean).map((m) => [P.o.geometry, m]) : [];
  }
  /** Put the twins on the chunks that touch worked ground, following the swap to wet ground. */
  function wear() {
    if (!C || !C.chunks) return;
    const M = C.world.mats, on = !api.off && !api.broken && C.sent;
    for (const q of C.chunks) {
      const m = q.o.material, want = on && q.on;
      if (want) { if (m === M.ground) q.o.material = M.yardGround; else if (m === M.wetGround && M.yardWet) q.o.material = M.yardWet; }
      else if (m === M.yardGround) q.o.material = M.ground;
      else if (m === M.yardWet && M.yardWet) q.o.material = M.wetGround;
    }
  }
  function bind(on) {
    on = !!(on && C && C.tex);
    U.uYdA.value[3] = on ? 1 : 0;
    bound.value = on ? C.tex : (C && C.src) || (source && source.value) || null;
  }

  // ---------- upkeep ----------
  /** How much of its ground a building under construction has worked. */
  const grow = (b) => (b.buildProgress == null || b.buildProgress >= 1 ? 1 : sm(0.05, 0.95, b.buildProgress));

  function touch(st) {
    if (!st || !st.w || !st.h) return;
    const r = [st.i0, st.j0, st.i0 + st.w, st.j0 + st.h], d = C.dirty;
    C.dirty = d ? [Math.min(d[0], r[0]), Math.min(d[1], r[1]), Math.max(d[2], r[2]), Math.max(d[3], r[3])] : r;
  }
  /** Send one rectangle of the field. Done directly, since the renderer's copy waits on the GPU. */
  function upload(x0, y0, x1, y1, mips) {
    if (!C.tex || !C.sent) return;
    const r = C.renderer, gl = r.getContext && r.getContext(), tex = gl && r.properties.get(C.tex).__webglTexture;
    if (!tex) { C.tex.needsUpdate = true; stats.uploads++; return; }
    r.state.activeTexture(gl.TEXTURE0);
    r.state.bindTexture(gl.TEXTURE_2D, tex, gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, C.F.aw);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, x1 - x0, y1 - y0, gl.RGBA, gl.UNSIGNED_BYTE, C.F.data);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    r.state.unbindTexture();
    stats.uploads++;
  }
  function compose() {
    const d = C.dirty;
    if (!d) return;
    C.dirty = null;
    const F = C.F, out = F.data, W = F.aw;
    for (let j = d[1]; j < d[3]; j++) out.fill(0, (j * W + d[0]) * 4, (j * W + d[2]) * 4);
    for (const e of C.sites.values()) {
      const st = e.st, k = e.k;
      if (!st || k <= 0) continue;
      const i0 = Math.max(d[0], st.i0), i1 = Math.min(d[2], st.i0 + st.w), j0 = Math.max(d[1], st.j0), j1 = Math.min(d[3], st.j0 + st.h);
      const A = st.A;
      for (let j = j0; j < j1; j++) {
        let o = (j * W + i0) * 4, q = ((j - st.j0) * st.w + i0 - st.i0) * 4;
        for (let i = i0; i < i1; i++, o += 4, q += 4) {
          if (!A[q] && !A[q + 1]) continue;
          const c = A[q] * k, was = out[o];
          out[o] = Math.min(255, Math.max(was, c) + 0.25 * Math.min(was, c));
          for (let n = 1; n < 4; n++) { const v = A[q + n] * k; if (v > out[o + n]) out[o + n] = v; }
        }
      }
    }
    upload(d[0], d[1], d[2], d[3], true);
  }

  /** Up to four boxes around the bases, so open country skips the field. */
  function bounds() {
    const tx = C.F.tx, boxes = [];
    C.lanes = [];
    const join = (a, b) => { a[0] = Math.min(a[0], b[0]); a[1] = Math.min(a[1], b[1]); a[2] = Math.max(a[2], b[2]); a[3] = Math.max(a[3], b[3]); };
    const apart = (a, b) => Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]);
    for (const e of C.sites.values()) {
      for (const L of e.long) { L.e = e; C.lanes.push(L); }
      const st = e.st;
      if (!st || !st.w) continue;
      const b = [st.i0 * tx - 4, st.j0 * tx - 4, (st.i0 + st.w) * tx + 4, (st.j0 + st.h) * tx + 4];
      const hit = boxes.find((q) => apart(q, b) < 40);
      if (hit) join(hit, b); else boxes.push(b);
    }
    while (boxes.length > 4) {
      let bi = 0, bj = 1, bd = 1e9;
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const d = apart(boxes[i], boxes[j]); if (d < bd) { bd = d; bi = i; bj = j; } }
      join(boxes[bi], boxes[bj]); boxes.splice(bj, 1);
    }
    const B = U.uYdB.value;
    for (let i = 0; i < 4; i++) B.set(boxes[i] || [1, 1, 0, 0], i * 4);
    stats.sites = C.sites.size; stats.lanes = C.lanes.length;
    if (C.chunks) {
      stats.chunks = 0;
      for (const q of C.chunks) {
        q.on = false;
        for (const e of C.sites.values()) {
          const st = e.st;
          if (st && st.w && st.i0 * tx < q.box.max.x + 4 && (st.i0 + st.w) * tx > q.box.min.x - 4 && st.j0 * tx < q.box.max.z + 4 && (st.j0 + st.h) * tx > q.box.min.z - 4) { q.on = true; break; }
        }
        if (q.on) stats.chunks++;
      }
    }
  }

  function relay() {
    const Y = D.FPYard, shown = [];
    let key = '';
    for (const b of C.game.buildings) {
      const v = C.views.get(b.id);
      if (!v || (D.Renderer && D.Renderer.shouldDrawBuilding && !D.Renderer.shouldDrawBuilding(C.game, b))) continue;
      shown.push(b); key += b.id + (b.dockTileX != null ? 'd,' : ',');
    }
    if (key === C.key) return;
    C.key = key;
    const all = shown.map((b) => Y.siteOf(b, C.views.get(b.id)));
    const seen = new Set();
    all.forEach((s, n) => {
      seen.add(s.id);
      const mates = s.type === 'concrete' ? [] : all.filter((o) => o !== s && near2(s, o)).map((o) => o.id);
      let e = C.sites.get(s.id);
      if (!e) C.sites.set(s.id, (e = { s, b: shown[n], k: C.first ? grow(shown[n]) : 0, whole: C.first, gone: false, mates: null, ways: 0, st: null, lanes: [], long: [], lag: 0 }));
      e.b = shown[n]; e.gone = false; e.s = s; e.want = mates;
      e.todo = !e.mates || e.ways !== s.ways.length || mates.length !== e.mates.size || mates.some((id) => !e.mates.has(id));
    });
    for (const e of C.sites.values()) if (!seen.has(e.s.id)) { e.gone = true; e.todo = false; }
    C.all = all; C.todo = true;
  }
  function lay(budget) {
    const t0 = performance.now();
    C.todo = false;
    let any = false;
    for (const e of C.sites.values()) {
      if (!e.todo) continue;
      if (any && performance.now() - t0 > budget) { C.todo = true; break; }
      e.todo = false;
      // When neighbors only fall away, the ground already worn stays as it was.
      const fewer = e.st && e.ways === e.s.ways.length && e.want.every((id) => e.mates.has(id));
      e.mates = new Set(e.want); e.ways = e.s.ways.length;
      if (fewer) continue;
      touch(e.st);
      if (e.whole) { e.k = grow(e.b); e.whole = false; }
      e.lanes = D.FPYard.lanesOf(e.s, C.all, C.F.G.ok);
      e.long = e.lanes.map((L) => carry(L, C.all, C.F.G.ok, C.F.open));
      e.st = bake(C.F, e.s, e.lanes, e.long, C.all);
      stats.baked++; any = true;
      touch(e.st);
    }
    if (any) bounds();
  }
  function veil() {
    if (!C.src || C.src.version === C.ver) return;
    C.ver = C.src.version;
    const F = C.F, img = C.src.image, src = img.data;
    for (let j = 0; j < img.height; j++) F.data.set(src.subarray(j * img.width * 4, (j + 1) * img.width * 4), (F.vy + j) * F.aw * 4);
    upload(0, F.vy, img.width, F.vy + img.height, false);
  }

  function fail(e) {
    console.warn('air yard skipped', e);
    api.leave();
    api.broken = true;
  }

  const api = {
    stats, off: false, broken: false, U, FADE, dress, twins, probe, wear, splice, grid, grow,
    /** ctx: { game, views, world, renderer, camera, scene, composer }. */
    enter(three, ctx) {
      THREE = three;
      if (C) api.leave();
      const map = ctx.game && ctx.game.map;
      if (!map || !map.tiles || !ctx.views || !D.FPYard || !D.FPTerrain || !D.FPFrame) return;
      const W = ctx.world;
      if (ctx.renderer && (!dressed || !W || !W.mats.yardGround)) return;
      try {
        api.broken = false;
        const G = grid(map);
        // Full cover is asked for on sand too; the shader tells sand from rock.
        const H = { cell: G.cell, nx: G.nx, ny: G.ny, L: G.L.slice(), Q: null };
        for (let i = 0; i < H.L.length; i += 4) H.L[i] = 1;
        const mw = map.width * TILE, mh = map.height * TILE, tx = Math.max(TEXEL, Math.max(mw, mh) / MAXN);
        const w = Math.ceil(mw / tx), h = Math.ceil(mh / tx);
        const vy = h + GUT, aw = Math.max(w, map.width), ah = vy + map.height;
        const F = { G, H, open: openness(ctx.terrain || (W && W.ground)), tx, w, h, vy, aw, ah, data: new Uint8Array(aw * ah * 4) };
        C = Object.assign({ F, sites: new Map(), lanes: [], key: null, stamp: '', wait: 0, first: true, opening: true, frames: 0, clock: 0, dirty: null, todo: false, all: [], src: W ? W.U.tVeil.value : null, ver: -1, sent: false, tex: null, chunks: null }, ctx);
        stats.worst = 0;
        for (let i = 0; i < 4; i++) U.uYdB.value.set([1, 1, 0, 0], i * 4);
        if (ctx.renderer) {
          own(() => {
            const t = (C.tex = new THREE.DataTexture(F.data, aw, ah, THREE.RGBAFormat, THREE.UnsignedByteType));
            t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
            t.generateMipmaps = true; t.needsUpdate = true;
            C.chunks = W.parts.filter((P) => !P.stone).map((P) => ({ o: P.o, box: P.box, on: false }));
            // Compile both twins now rather than when the first building goes up or rain falls.
            if (ctx.scene && ctx.composer) {
              const r = ctx.renderer, g = new THREE.Group(), prev = r.getRenderTarget();
              for (const [geo, m] of probe(W)) { const o = new THREE.Mesh(geo, m); o.receiveShadow = true; g.add(o); }
              r.setRenderTarget(ctx.composer.readBuffer);
              try { r.compile(g, ctx.camera, ctx.scene); } finally { r.setRenderTarget(prev); }
            }
          });
          U.uYdA.value.set([1 / tx, 1 / aw, 1 / ah, 0]);
          U.uYdV.value.set([0, vy, C.src.image.width, C.src.image.height]);
        }
        bind(false);
      } catch (e) { fail(e); }
    },
    update(dt) {
      if (!C || api.broken) return;
      try {
        const list = C.game.buildings;
        // Buildings get their models after the first frame of a flight opens.
        if (C.first && list.length && !C.views.size && C.frames++ < 5) return;
        const t0 = performance.now();
        const stampNow = list.length + ':' + (list.length ? list[list.length - 1].id : 0);
        if (stampNow !== C.stamp || --C.wait <= 0) { C.stamp = stampNow; C.wait = 20; relay(); }
        // Spread over a few frames; what stood at takeoff comes in whole.
        if (C.todo) lay(C.tex ? (C.opening ? 6 : 1) : 1e9);
        C.clock += Math.max(0, dt || 0);
        if (C.clock >= STEP) {
          for (const [id, e] of C.sites) {
            if (!e.st) { if (e.gone) C.sites.delete(id); continue; }
            const want = e.gone ? 0 : grow(e.b);
            if (e.k !== want) {
              e.lag += C.clock / (e.gone ? FADE : GROW);
              // Slow construction is taken up in small steps.
              if (e.gone || e.lag >= 0.03 || Math.abs(want - e.k) >= 0.03) {
                e.k = want > e.k ? Math.min(want, e.k + e.lag) : Math.max(want, e.k - e.lag);
                e.lag = 0; touch(e.st);
              }
            }
            if (e.gone && e.k <= 0) { C.sites.delete(id); bounds(); }
          }
          C.clock = 0;
        }
        compose();
        veil();
        if (C.first) {
          C.first = false;
          stats.ms = performance.now() - t0;
        } else if (C.opening) stats.ms += performance.now() - t0;
        else stats.worst = Math.max(stats.worst, performance.now() - t0);
        if (!C.todo) C.opening = false;
        if (C.tex && !C.sent && !C.opening) { C.tex.needsUpdate = true; C.renderer.initTexture(C.tex); C.sent = true; }
        bind(!api.off && C.sent);
        wear();
      } catch (e) { fail(e); }
    },
    leave() {
      if (!C) return;
      C.sent = false; wear();
      bind(false);
      if (C.tex) C.tex.dispose();
      for (let i = 0; i < 4; i++) U.uYdB.value.set([1, 1, 0, 0], i * 4);
      C = null;
      stats.sites = stats.lanes = stats.chunks = 0;
    },
    /** Channel c of the field at (x, z): 0 cover, 1 traffic, 2 ruts, 3 scuffs. */
    at(x, z, c = 0) {
      if (!C) return 0;
      const F = C.F, i = Math.floor(x / F.tx), j = Math.floor(z / F.tx);
      if (i < 0 || j < 0 || i >= F.w || j >= F.h) return 0;
      return F.data[(j * F.aw + i) * 4 + c] / 255;
    },
    /** The lanes of a building as laid out, and how strongly its ground shows. */
    lanes(id) { const e = C && C.sites.get(id); return e ? e.lanes : []; },
    shown(id) { const e = C && C.sites.get(id); return e ? e.k : 0; },
    toggle(on) { api.off = !on; if (C && C.sent) { bind(on); wear(); } },
    debug: () => C,
  };
  D.AirYard = api;
})(typeof window !== 'undefined' ? window : globalThis);
