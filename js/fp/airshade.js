/* global Dune2 */
/**
 * Sky light held back around buildings and under hulls, seen from the ornithopter.
 *
 * The flight view draws without ambient occlusion, so bases and tanks sat on the ground
 * in even light. Here the share of sky each patch of ground loses is worked out in the
 * world itself:
 *  - around buildings, from a height field of every standing structure, so alleys, the
 *    gaps between silos and the foot of walls darken as they would under an open sky.
 *    The field is baked a tile at a time and eases in and out as buildings rise and fall.
 *  - under hulls, from the underside of each vehicle model, in place of the wide oval.
 * On the ground both are drawn as draped patches that know where the sun already fails
 * to reach; on slabs and walls the flight's own building materials read the same field.
 * Presentation only. Nothing here outlives the flight.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const CELL = 0.5, TN = 40, TILE = CELL * TN; // field cells, cells per tile, meters per tile
  const SLOT = TN + 2, SLOTS = 20, ATLAS = SLOT * SLOTS; // tiles in the atlas, each with a one cell border
  const REACH = 14, PADN = Math.ceil(REACH / CELL);
  const HC = 64, HSLOTS = 8, HATLAS = HC * HSLOTS; // hull atlas
  const HMARGIN = 3.6; // meters of ground around a hull's footprint
  const MAXH = 512, STRIDE = 16;
  const FADE = 1.2; // seconds a change in the field takes
  const BUDGET = 1.5; // ms of baking per frame

  const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const mix = (a, b, t) => a + (b - a) * t;
  const sm = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const stats = { tiles: 0, baked: 0, ms: 0, worst: 0, hulls: 0, models: 0, hullMs: 0 };

  // ---------- height fields ----------

  /** Rasterize triangles into a grid of nx by nz cells of `cell` meters from (x0, z0). */
  function raster(P, I, x0, z0, cell, nx, nz, hi, lo, skip) {
    const n = I ? I.length : P.length / 3;
    let s = 0;
    const put = (k, y) => { if (y > hi[k]) hi[k] = y; if (lo && y < lo[k]) lo[k] = y; };
    // Walk the edges too, so upright and thin faces leave no gaps.
    const edge = (ex, ez, ey, ox, oz, oy) => {
      const m = Math.min(64, Math.ceil(Math.max(Math.abs(ex), Math.abs(ez)) * 2));
      for (let q = 0; q <= m; q++) {
        const f = m ? q / m : 0, i = Math.floor(ox + ex * f), j = Math.floor(oz + ez * f);
        if (i >= 0 && j >= 0 && i < nx && j < nz) put(j * nx + i, oy + ey * f);
      }
    };
    for (let t = 0; t + 2 < n; t += 3) {
      if (skip) {
        while (s < skip.length && t >= skip[s][0] + skip[s][1]) s++;
        if (s < skip.length && t >= skip[s][0]) continue;
      }
      const a = (I ? I[t] : t) * 3, b = (I ? I[t + 1] : t + 1) * 3, c = (I ? I[t + 2] : t + 2) * 3;
      const ax = (P[a] - x0) / cell, az = (P[a + 2] - z0) / cell, ay = P[a + 1];
      const bx = (P[b] - x0) / cell - ax, bz = (P[b + 2] - z0) / cell - az, by = P[b + 1] - ay;
      const cx = (P[c] - x0) / cell - ax, cz = (P[c + 2] - z0) / cell - az, cy = P[c + 1] - ay;
      const d = bx * cz - cx * bz;
      const i0 = Math.max(0, Math.floor(ax + Math.min(0, bx, cx))), i1 = Math.min(nx - 1, Math.floor(ax + Math.max(0, bx, cx)));
      const j0 = Math.max(0, Math.floor(az + Math.min(0, bz, cz))), j1 = Math.min(nz - 1, Math.floor(az + Math.max(0, bz, cz)));
      if (i1 < i0 || j1 < j0) continue;
      if (Math.abs(d) < 1 || lo) {
        edge(bx, bz, by, ax, az, ay); edge(cx, cz, cy, ax, az, ay); edge(cx - bx, cz - bz, cy - by, ax + bx, az + bz, ay + by);
      }
      if (Math.abs(d) < 1e-4) continue;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = i + 0.5 - ax, z = j + 0.5 - az, u = (x * cz - cx * z) / d, v = (bx * z - x * bz) / d;
        if (u < -0.01 || v < -0.01 || u + v > 1.01) continue;
        put(j * nx + i, ay + u * by + v * cy);
      }
    }
  }

  function blur(src, nx, nz, r) {
    const a = new Float32Array(src.length), b = new Float32Array(src.length), w = 1 / (2 * r + 1);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let s = 0;
      for (let t = -r; t <= r; t++) s += src[j * nx + Math.max(0, Math.min(nx - 1, i + t))];
      a[j * nx + i] = s * w;
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      let s = 0;
      for (let t = -r; t <= r; t++) s += a[Math.max(0, Math.min(nz - 1, j + t)) * nx + i];
      b[j * nx + i] = s * w;
    }
    return b;
  }

  // ---------- under hulls ----------

  /**
   * Sky lost by the ground under and around a hull. `parts`: [{ P, I, o: [x, y, z] }].
   * Returns the patch's center and half size in model meters, and two channels:
   * the broad loss of sky and the tight loss where tracks and belly nearly touch.
   */
  const hullField = (parts) => { const job = hulling(parts); for (;;) { const s = job.next(); if (s.done) return s.value; } };
  function* hulling(parts) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, top = 0;
    for (const { P, o } of parts) for (let i = 0; i < P.length; i += 3) {
      const x = P[i] + o[0], y = P[i + 1] + o[1], z = P[i + 2] + o[2];
      if (y > top) top = y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    if (!(x1 > x0 && z1 > z0)) return null;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const half = Math.max(x1 - x0, z1 - z0) / 2 + HMARGIN, cell = (2 * half) / HC, n = HC * HC;
    const hi = new Float32Array(n), lo = new Float32Array(n).fill(1e9);
    for (const { P, I, o } of parts) {
      const Q = new Float32Array(P.length);
      for (let i = 0; i < P.length; i += 3) { Q[i] = P[i] + o[0]; Q[i + 1] = P[i + 1] + o[1]; Q[i + 2] = P[i + 2] + o[2]; }
      raster(Q, I, cx - half, cz - half, cell, HC, HC, hi, lo);
      yield;
    }
    // Fill pinholes left between faces.
    const H2 = hi.slice(), L2 = lo.slice();
    for (let j = 1; j < HC - 1; j++) for (let i = 1; i < HC - 1; i++) {
      const k = j * HC + i;
      if (lo[k] < 1e8) continue;
      let m = 0, h = 0, l = 1e9;
      for (const q of [k - 1, k + 1, k - HC, k + HC]) if (lo[q] < 1e8) { m++; h = Math.max(h, hi[q]); l = Math.min(l, lo[q]); }
      if (m >= 3) { H2[k] = h; L2[k] = l; }
    }
    const reach = Math.min(HMARGIN + 1.6, 2.6 + top * 0.9), steps = [];
    for (let t = cell; t <= reach; t += Math.max(cell, t * 0.28)) steps.push(t);
    const DIRS = 12, dirs = [];
    for (let d = 0; d < DIRS; d++) { const a = ((d + 0.5) / DIRS) * Math.PI * 2; dirs.push([Math.cos(a), Math.sin(a)]); }
    const off = dirs.map(([dx, dz]) => steps.map((t) => [Math.round((dx * t) / cell), Math.round((dz * t) / cell), t, 1 - sm(reach * 0.5, reach, t)]));
    const broad = new Float32Array(n), tight = new Float32Array(n);
    yield;
    for (let j = 0; j < HC; j += 8) { hullRows(H2, L2, off, broad, tight, j, j + 8); yield; }
    const B = blur(blur(broad, HC, HC, 1), HC, HC, 1), tr = Math.max(1, Math.round(0.4 / cell)), T = blur(blur(blur(tight, HC, HC, tr), HC, HC, tr), HC, HC, tr);
    let ex = 0, ez = 0;
    for (let j = 0; j < HC; j++) for (let i = 0; i < HC; i++) {
      const e = sm(0, 5, Math.min(i, j, HC - 1 - i, HC - 1 - j)), k = j * HC + i;
      B[k] *= e; T[k] = sat(T[k] * 1.4) * e;
      if (B[k] > 0.006 || T[k] > 0.006) { ex = Math.max(ex, Math.abs(i + 0.5 - HC / 2)); ez = Math.max(ez, Math.abs(j + 0.5 - HC / 2)); }
    }
    // Only the part of the square that holds any shade is drawn.
    return { cx, cz, half, broad: B, tight: T, top, fx: Math.min(1, (ex + 1.5) / (HC / 2)), fz: Math.min(1, (ez + 1.5) / (HC / 2)) };
  }
  function hullRows(H2, L2, off, broad, tight, j0, j1) {
    const DIRS = off.length;
    for (let j = j0; j < j1; j++) for (let i = 0; i < HC; i++) {
      const k = j * HC + i;
      let sum = L2[k] < 1e8 ? 0.6 * (1 - sm(0.5, 4, L2[k])) : 0;
      for (let d = 0; d < DIRS; d++) {
        // The band of sky this bearing loses, between the lowest underside and the highest top.
        let up = 0, down = 1e9;
        const S = off[d];
        for (let s = 0; s < S.length; s++) {
          const a = i + S[s][0], b = j + S[s][1];
          if (a < 0 || b < 0 || a >= HC || b >= HC) break;
          const q = b * HC + a;
          if (L2[q] > 1e8) continue;
          const t = S[s][2], f = S[s][3];
          const u = (H2[q] * f) / t, w = Math.max(0, L2[q]) / t + (1 - f) * 2;
          if (u > up) up = u;
          if (w < down) down = w;
        }
        if (up > down) sum += up * up / (1 + up * up) - down * down / (1 + down * down);
      }
      broad[k] = sat(sum / DIRS);
      tight[k] = L2[k] < 1e8 ? 1 - sm(0.3, 1.8, L2[k]) : 0;
    }
  }

  // ---------- around buildings ----------

  /** Heights of a building model over its own plan, in model meters. */
  const modelField = (obj) => { const job = modelling(obj); for (;;) { const s = job.next(); if (s.done) return s.value; } };
  function* modelling(obj) {
    const body = obj && obj.children && obj.children.find((c) => c.name === 'body');
    if (!body) return null;
    const geos = body.children.filter((o) => o.isMesh && o.geometry && o.geometry.attributes.position).map((o) => o.geometry);
    let ext = 0;
    for (const g of geos) { const P = g.attributes.position.array; for (let i = 0; i < P.length; i += 3) ext = Math.max(ext, Math.abs(P[i]), Math.abs(P[i + 2])); }
    if (!ext) return null;
    const n = Math.ceil((ext * 2) / CELL / 2) * 2 + 2, o = (-n * CELL) / 2, H = new Float32Array(n * n);
    const low = new Uint8Array(n * n);
    for (const g of geos) {
      const P = g.attributes.position.array, I = g.index ? g.index.array : null, skip = g.userData && g.userData.crude;
      raster(P, I, o, o, CELL, n, n, H, null, skip);
      yield;
      walls(P, I, o, n, low, skip);
      yield;
    }
    openUnder(H, low, n);
    // Thin masts and flues hold back little sky: take the lower of a cell and its surroundings' middle.
    const out = new Float32Array(n * n);
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      const a = Math.min(H[k - 1], H[k + 1]), b = Math.min(H[k - n], H[k + n]);
      out[k] = Math.min(H[k], Math.max(a, b, Math.min(Math.max(H[k - 1], H[k + 1]), Math.max(H[k - n], H[k + n]))));
    }
    return { n, o, H: out };
  }

  /** Mark the cells where a face crosses the band just above the slab. */
  function walls(P, I, o, n, low, skip) {
    const cnt = I ? I.length : P.length / 3;
    let s = 0;
    for (let t = 0; t + 2 < cnt; t += 3) {
      if (skip) {
        while (s < skip.length && t >= skip[s][0] + skip[s][1]) s++;
        if (s < skip.length && t >= skip[s][0]) continue;
      }
      const v = [(I ? I[t] : t) * 3, (I ? I[t + 1] : t + 1) * 3, (I ? I[t + 2] : t + 2) * 3];
      const y0 = Math.min(P[v[0] + 1], P[v[1] + 1], P[v[2] + 1]), y1 = Math.max(P[v[0] + 1], P[v[1] + 1], P[v[2] + 1]);
      if (y1 < 1.6 || y0 > 3.2) continue;
      for (const y of [1.7, 2.4, 3.1]) {
        if (y < y0 || y > y1) continue;
        const c = [];
        for (let e = 0; e < 3; e++) {
          const a = v[e], b = v[(e + 1) % 3], ya = P[a + 1], yb = P[b + 1];
          if ((ya - y) * (yb - y) > 0 || ya === yb) continue;
          const f = (y - ya) / (yb - ya);
          c.push(P[a] + (P[b] - P[a]) * f, P[a + 2] + (P[b + 2] - P[a + 2]) * f);
        }
        if (c.length < 4) continue;
        const m = Math.min(400, Math.ceil(Math.hypot(c[2] - c[0], c[3] - c[1]) / (CELL * 0.4)));
        for (let q = 0; q <= m; q++) {
          const f = m ? q / m : 0, i = Math.floor((c[0] + (c[2] - c[0]) * f - o) / CELL), j = Math.floor((c[1] + (c[3] - c[1]) * f - o) / CELL);
          if (i >= 0 && j >= 0 && i < n && j < n) low[j * n + i] = 1;
        }
      }
    }
  }

  /** Gantries, eaves and other things with open air beneath hold back little sky at the ground. */
  function openUnder(H, low, n) {
    const seen = new Uint8Array(n * n), stack = [0];
    seen[0] = 1;
    while (stack.length) {
      const k = stack.pop(), i = k % n;
      if (H[k] > 2.4) H[k] = 0.8;
      for (const q of [i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n]) {
        if (q < 0 || q >= n * n || seen[q] || low[q]) continue;
        seen[q] = 1; stack.push(q);
      }
    }
  }

  const STEPS = [0.5, 1, 1.5, 2.25, 3, 4, 5.25, 6.75, 8.5, 10.5, 13.5];
  const BDIRS = 12;
  const RAYS = [];
  for (let d = 0; d < BDIRS; d++) {
    const a = ((d + 0.5) / BDIRS) * Math.PI * 2;
    RAYS.push(STEPS.map((t) => [Math.round((Math.cos(a) * t) / CELL), Math.round((Math.sin(a) * t) / CELL), t, 1 - sm(REACH * 0.35, REACH, t)]));
  }
  const WIN = SLOT + 2 * PADN; // window of heights a tile is baked from

  /**
   * Bake rows [j0, j1) of a tile. H: heights above the floor over the window.
   * out: SLOT*SLOT*3 of broad loss at the floor, tight loss, loss 3.5 m up.
   */
  const NS = STEPS.length, ROFF = new Int32Array(BDIRS * NS), RT = new Float64Array(NS), RF = new Float64Array(NS), RW = new Float64Array(NS);
  for (let d = 0; d < BDIRS; d++) for (let s = 0; s < NS; s++) { const R = RAYS[d][s]; ROFF[d * NS + s] = R[1] * WIN + R[0]; RT[s] = R[2]; RF[s] = R[3]; RW[s] = 1 - R[2] / 2.2; }
  function bakeRows(H, out, j0, j1) {
    for (let j = j0; j < j1; j++) for (let i = 0; i < SLOT; i++) {
      const k = (j + PADN) * WIN + i + PADN, o = (j * SLOT + i) * 3;
      if (H[k] > 1.6) { out[o] = -1; out[o + 1] = 1; out[o + 2] = -1; continue; }
      const r = H[k];
      let low = 0, mid = 0, near = 0;
      for (let d = 0, q = 0; d < BDIRS; d++, q += NS) {
        let a = 0, b = 0, c = 0;
        for (let s = 0; s < NS; s++) {
          const h = H[k + ROFF[q + s]] - r;
          if (h <= 0.3) continue;
          const t = RT[s], f = RF[s];
          const u = (h * f) / t;
          if (u > a) a = u;
          const v = ((h - 3.5) * f) / t;
          if (v > b) b = v;
          if (t <= 1.5) { const w = Math.min(h, 2.5) / (t + 0.25) * RW[s]; if (w > c) c = w; }
        }
        low += (a * a) / (1 + a * a);
        mid += (b * b) / (1 + b * b);
        near += (c * c) / (1 + c * c);
      }
      out[o] = low / BDIRS; out[o + 1] = near / BDIRS; out[o + 2] = mid / BDIRS;
    }
  }

  /** Cells under a mass take the values at its edge, so filtering leaves no bright seam at the wall. */
  function settle(out) {
    for (let pass = 0; pass < 3; pass++) {
      const src = out.slice();
      for (let j = 0; j < SLOT; j++) for (let i = 0; i < SLOT; i++) {
        const o = (j * SLOT + i) * 3;
        if (src[o] >= 0) continue;
        let a = 0, b = 0, m = 0;
        for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) {
          const x = i + u, y = j + v;
          if (x < 0 || y < 0 || x >= SLOT || y >= SLOT) continue;
          const q = (y * SLOT + x) * 3;
          if (src[q] >= 0) { a += src[q]; b += src[q + 2]; m++; }
        }
        if (m) { out[o] = a / m; out[o + 2] = b / m; }
      }
    }
    for (let o = 0; o < out.length; o += 3) if (out[o] < 0) { out[o] = 0.6; out[o + 2] = 0.3; }
    // A light blur hides the steps of the rays.
    const src = out.slice(), w = SLOT * 3;
    for (let j = 0; j < SLOT; j++) for (let i = 0; i < SLOT; i++) {
      const l = i > 0 ? -3 : 0, r = i < SLOT - 1 ? 3 : 0, u = j > 0 ? -w : 0, d = j < SLOT - 1 ? w : 0;
      for (let c = 0; c < 3; c += 2) {
        const o = (j * SLOT + i) * 3 + c;
        out[o] = src[o] * 0.4 + (src[o + l] + src[o + r] + src[o + u] + src[o + d]) * 0.15;
      }
    }
    return out;
  }

  // ---------- light ----------

  /**
   * How much of each light the lost sky takes. k: 0 sunset, 1 overcast; dull: storm and rain.
   * Under a clear low sun mostly the sky light goes; under cloud the sun is sky light too.
   */
  function weights(k, dull) {
    const g = sat(Math.max(k, dull));
    return {
      sky: mix(0.9, 1.0, g), // of the sky light, per unit of broad loss
      sun: mix(0.28, 0.62, g), // of the direct light, per unit of broad loss
      touch: mix(0.65, 0.8, g), // of the direct light where things touch
      shade: mix(0.6, 0.8, g), // kept inside cast shadow, which is dark already
      grey: g,
    };
  }

  // ---------- shaders ----------
  const f3 = (v) => v.toFixed(5);
  const FIELD = `
    uniform sampler2D tShF; uniform sampler2D tShI; uniform vec4 uShI; // tiles across, down; 1/meters per tile
    uniform vec4 uShK; // sky, sun, touch, shade
    uniform vec4 uShG; // gain on ground, on slabs, on walls, lift of open walls
    vec3 shField(vec2 p){
      vec2 q = p * uShI.z; vec2 t = floor(q);
      if (t.x < 0.0 || t.y < 0.0 || t.x >= uShI.x || t.y >= uShI.y) return vec3(0.0);
      vec4 s = texelFetch(tShI, ivec2(t), 0);
      if (s.a < 0.5) return vec3(0.0);
      vec2 c = floor(s.rg * 255.0 + 0.5) * ${f3(SLOT)} + 1.0 + (q - t) * ${f3(TN)};
      return textureLod(tShF, c / ${f3(ATLAS)}, 0.0).rgb;
    }`;
  const LOSS = `
    // Share of direct and of sky light kept. lit: how much of the sun reaches here.
    // Beside one open wall half the sky is hidden; what reads from the air is the closing in of alleys and corners.
    float shNook(float o, float g){ return 0.75 * (1.0 - exp(-o * mix(0.7, 1.3, smoothstep(0.25, 0.7, o)) * g * 1.9)); }
    vec2 shKeep(float broad, float tight){
      float sky = clamp(broad * uShK.x + tight * 0.55, 0.0, 0.85);
      float sun = clamp(broad * uShK.y + tight * uShK.z, 0.0, 0.85);
      return vec2(sun, sky);
    }`;

  const VHEAD = `
    attribute vec4 iA; // center, strength
    attribute vec4 iB; // axis, half size, kind (0 hull, 1 tile)
    attribute vec4 iC; // center in the hull atlas, share of the square drawn
    attribute vec4 iD; // on a slab, slope of the hull's plane
    uniform highp sampler2D tShG; uniform vec4 uShGr; uniform vec4 uShEye;
    varying vec4 vShQ; varying vec2 vShW;
    float shAt(vec2 p){
      vec2 g = clamp((p + uShGr.y) / uShGr.x, vec2(0.0), uShGr.zw - 1.001);
      ivec2 i = ivec2(floor(g)); vec2 t = g - vec2(i);
      float a = texelFetch(tShG, i, 0).r, d = texelFetch(tShG, i + ivec2(1, 0), 0).r;
      float b = texelFetch(tShG, i + ivec2(0, 1), 0).r, c = texelFetch(tShG, i + ivec2(1, 1), 0).r;
      return t.x + t.y <= 1.0 ? a + (d - a) * t.x + (b - a) * t.y : c + (b - c) * (1.0 - t.x) + (d - c) * (1.0 - t.y);
    }`;
  const LIFT = `
    vec2 shE = iB.w > 0.5 ? vec2(1.0) : iC.zw;
    vec2 shL = position.xz * shE * iB.z;
    vec2 shO = vec2(iB.x * shL.x - iB.y * shL.y, iB.y * shL.x + iB.x * shL.y);
    vec2 shP = iA.xz + shO;
    float shY = shAt(shP);
    // A hull standing on a slab keeps its shade up on the slab.
    if (iD.x > 0.0) shY = max(shY, iA.y + dot(iD.yz, shO) - 0.05);
    float shD = distance(vec3(shP.x, shY, shP.y), uShEye.xyz);
    // Drawn a little toward the eye along the same ray, so the ground never cuts through and nothing slides.
    vec3 shG = vec3(shP.x, shY + 0.04, shP.y);
    transformed = shG + (uShEye.xyz - shG) * min(0.05, (0.15 + 0.003 * shD) / max(shD, 1.0));
    vShQ = vec4(iC.xy + position.xz * shE * ${f3(0.5 / HSLOTS)}, iA.w, iB.w);
    vShW = shP;`;
  const FHEAD = FIELD + LOSS + `
    uniform sampler2D tShH; uniform vec4 uShH; // hull gains: broad, tight; tight at walls; hull gain on direct light
    varying vec4 vShQ; varying vec2 vShW;
    vec2 shLoss;`;
  const FBODY = `
    float shS = clamp(vShQ.z, 0.0, 1.0);
    if (vShQ.w > 0.5) { vec3 F = shField(vShW); shLoss = shKeep(shNook(F.r, uShG.x), clamp(F.g * uShH.z, 0.0, 1.0)); }
    else {
      vec2 F = textureLod(tShH, vShQ.xy, 0.0).rg;
      // Eased off toward the open, so no rim forms around the hull.
      float b = F.r * mix(0.75, 1.0, smoothstep(0.05, 0.4, F.r));
      shLoss = shKeep(0.85 * (1.0 - exp(-b * uShH.x)), clamp(F.g * F.g * uShH.y, 0.0, 1.0));
      // Under a clear sun the sand beside a hull still loses some light to it.
      shLoss.x = min(0.85, shLoss.x * uShH.w);
    }
    shLoss *= shS;
    if (shLoss.x + shLoss.y < 0.004) discard;
`;
  const FTAIL = `{
    const vec3 LW = vec3(0.3, 0.55, 0.15);
    // Only the balance of sun and sky on level ground matters here, so the full lighting is skipped.
    vec3 up = viewMatrix[1].xyz;
    float dl = 0.0, il = 1e-4, lit = 1.0;
    #if NUM_DIR_LIGHTS > 0
      dl = dot(directionalLights[0].color, LW) * max(dot(up, directionalLights[0].direction), 0.0);
    #endif
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
      vec3 sc = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
      sc.z += directionalLightShadows[0].shadowBias;
      vec2 se = abs(sc.xy - 0.5) * 2.0;
      float edge = max(se.x, se.y);
      if (edge < 1.0 && sc.z <= 1.0) {
        const float o = 1.5 / 4096.0;
        lit = 0.25 * (texture2DCompare(directionalShadowMap[0], sc.xy + vec2(o, o * 0.5), sc.z) + texture2DCompare(directionalShadowMap[0], sc.xy + vec2(-o, -o * 0.5), sc.z)
          + texture2DCompare(directionalShadowMap[0], sc.xy + vec2(-o * 0.5, o), sc.z) + texture2DCompare(directionalShadowMap[0], sc.xy + vec2(o * 0.5, -o), sc.z));
        lit = mix(lit, 1.0, smoothstep(0.75, 0.98, edge));
      }
    #endif
    dl *= lit;
    #if NUM_HEMI_LIGHTS > 0
      il += dot(hemisphereLights[0].skyColor, LW);
    #endif
    #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
      il += dot(getIBLIrradiance(up), LW);
    #endif
    float k = (dl * shLoss.x + il * shLoss.y * mix(uShK.w, 1.0, lit)) / (dl + il);
    if (uVeil > 0.0) k *= 1.0 - 0.25 * texture2D(tVeil, vW.xz / uMap).r * uVeil;
    k = clamp(k * (1.0 - airDepth(distance(vW, cameraPosition))), 0.0, 0.8);
    gl_FragColor = vec4(vec3(1.0) - k * vec3(1.0, 1.0, 0.96), 1.0);
  }`;

  /** Splice the shade into a flight terrain shader. False if an anchor is missing. */
  function splice(sh) {
    const f = sh.fragmentShader, i = f.lastIndexOf('{\n      vec3 c = gl_FragColor.rgb;');
    const j = i < 0 ? -1 : f.indexOf('gl_FragColor.rgb = mix(c, uAir + airGlow(ray), fs);', i);
    if (j < 0 || !sh.vertexShader.includes('#include <begin_vertex>')) return false;
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + LIFT);
    let out = f.slice(0, i) + FTAIL + f.slice(f.indexOf('}', j) + 1);
    const a = out.indexOf('#include <color_fragment>');
    if (a >= 0 && a < i) out = out.slice(0, a) + out.slice(i);
    sh.fragmentShader = out;
    return true;
  }

  // On the flight's building materials.
  const BPARS = FIELD + LOSS + '\nfloat shH = 0.0; float shAlb = 1.0;\n';
  const BMAP = `
      shH = clamp(h, -2.0, 60.0); shAlb = max(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15)), 0.02);
      `;
  const BLIGHT = `
      if (uShG.y + uShG.z > 0.0) {
        const vec3 LW = vec3(0.3, 0.55, 0.15);
        vec3 wp = cameraPosition + (vec4(geometryPosition, 0.0) * viewMatrix).xyz;
        vec3 wn = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
        vec2 side = wn.xz / max(length(wn.xz), 1e-3);
        float up = smoothstep(0.5, 0.9, wn.y);
        vec3 F = shField(wp.xz + side * (1.0 - up) * 1.2);
        float hh = max(shH, 0.0);
        // Up a wall the sky opens; roofs stand clear of it.
        float rise = clamp(hh / 3.5, 0.0, 1.0), gone = 1.0 - smoothstep(3.5, 9.0, hh);
        // A wall facing open ground keeps most of its light; one facing a neighbour across a gap loses more.
        float facing = smoothstep(0.42, 0.8, F.r);
        float wall = shNook(mix(F.r, F.b, rise), uShG.z) * gone * mix(1.0, 0.55, rise) * mix(0.45, 1.0, facing);
        float floorK = 1.0 - smoothstep(0.6, 1.8, hh);
        float broad = mix(wall, shNook(F.r, uShG.y) * floorK, up);
        float tight = clamp(F.g * uShG.y * 0.3 * up * floorK, 0.0, 1.0);
        vec2 L = shKeep(broad, tight);
        float lit = 1.0;
        #if NUM_DIR_LIGHTS > 0
          float full = dot(directionalLights[0].color, LW) * max(dot(normal, directionalLights[0].direction), 0.05) * RECIPROCAL_PI * shAlb;
          lit = clamp(dot(reflectedLight.directDiffuse, LW) / max(full, 1e-4), 0.0, 1.0);
        #endif
        float keepS = 1.0 - L.y * mix(uShK.w * 0.75, 1.0, lit);
        // What the feet of walls and the nooks lose, open faces and roofs give back.
        float open = uShG.w * mix(smoothstep(0.3, 3.5, hh) * (1.0 - facing), smoothstep(1.5, 4.0, hh), up);
        keepS *= 1.0 + open * mix(1.0, 0.7, up);
        reflectedLight.directDiffuse *= (1.0 - L.x) * (1.0 + open * 0.6);
        reflectedLight.directSpecular *= 1.0 - L.x;
        reflectedLight.indirectDiffuse *= keepS;
        reflectedLight.indirectSpecular *= keepS;
      }`;

  /** Add the field to a flight building shader. Leaves it as it was if an anchor is missing. */
  function building(s, sh) {
    const A = 'float bSand;', B = 'diffuseColor.rgb = max(col, 0.0) * mix(1.0, bAO, 0.6);', C = 'reflectedLight.indirectDiffuse *= bAO;';
    if (!sh || !uniforms().tShF.value || !s.includes(A) || !s.includes(B) || !s.includes(C) || !s.includes('float h = y - 0.8;')) return s;
    Object.assign(sh.uniforms, uniforms());
    return s.replace(A, () => BPARS + A).replace(B, () => B + BMAP).replace(C, () => C + BLIGHT);
  }

  // ---------- shared resources ----------
  let THREE = null, U = null, kit = null, cur = null;
  const models = new Map(), hulls = new Map();

  function dataTex(T, data, w, h, fmt, type, linear) {
    const t = new T.DataTexture(data, w, h, fmt, type);
    t.magFilter = t.minFilter = linear ? T.LinearFilter : T.NearestFilter;
    t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  }

  function uniforms() {
    if (U) return U;
    const T = THREE || (D.FP && D.FP.debug && D.FP.debug() && D.FP.debug().THREE);
    const blank = T ? dataTex(T, new Uint8Array(4), 1, 1, T.RGBAFormat, T.UnsignedByteType, false) : null;
    const v4 = (a, b, c, d) => ({ value: T ? new T.Vector4(a, b, c, d) : [a, b, c, d] });
    U = {
      tShF: { value: blank }, tShI: { value: blank }, tShH: { value: blank }, tShG: { value: blank },
      uShI: v4(0, 0, 1 / TILE, 0), uShK: v4(0, 0, 0, 1), uShG: v4(0, 0, 0, 0), uShH: v4(1, 1, 0.5, 0),
      uShGr: v4(1, 0, 2, 2), uShEye: v4(0, 0, 0, 1), blank,
    };
    Object.defineProperty(U, 'blank', { enumerable: false });
    return U;
  }

  function grid(nx, nz) {
    const P = [], I = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) P.push((i / nx) * 2 - 1, 0, (j / nz) * 2 - 1);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * (nx + 1) + i; I.push(k, k + nx + 1, k + 1, k + 1, k + nx + 1, k + nx + 2); }
    return { P, I };
  }

  function layer(n, cap, name) {
    const { P, I } = grid(n, n);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setIndex(I);
    const data = new Float32Array(cap * STRIDE), buf = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB', 'iC', 'iD'].forEach((a, i) => g.setAttribute(a, new THREE.InterleavedBufferAttribute(buf, 4, i * 4)));
    g.instanceCount = 0;
    const m = new THREE.Mesh(g, kit.mat);
    m.name = name; m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = true; m.renderOrder = -9;
    kit.group.add(m);
    return { g, data, buf, m, n: 0, cap };
  }

  function material(make) {
    const m = make('fly-airshade', VHEAD, '', FHEAD, FBODY), prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      prev(sh, r); Object.assign(sh.uniforms, uniforms());
      if (!splice(sh)) { console.warn('airshade: shader anchor missing'); api.broken = true; }
    };
    Object.assign(m, { side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    return m;
  }

  let relief = null; // heights of the drawn ground, read once for this and js/fp/airsmokeshade.js
  function* reliefOf(W) {
    const g = W.ground, M = W.U.uMap.value, at = g.heightAt;
    const vs = (g.kit && g.kit.mesh) || 2.5, pad = (g.kit && g.kit.pad) || 0;
    const nx = Math.round((M.x + pad * 2) / vs) + 1, nz = Math.round((M.y + pad * 2) / vs) + 1, h = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) h[j * nx + i] = at(i * vs - pad, j * vs - pad);
      if (j % 4 === 3) yield;
    }
    return h;
  }
  function reliefOn(W, ms) {
    if (!relief || relief.W !== W) relief = { W, h: null, job: reliefOf(W) };
    const t0 = now();
    try {
      while (!relief.h) {
        const s = relief.job.next();
        if (s.done) (relief.h = s.value), (relief.job = null);
        else if (now() - t0 > ms) return false;
      }
    } catch (e) { relief = null; throw e; }
    return true;
  }
  function ensure(W) {
    if (kit && kit.W === W) return kit;
    if (kit) drop();
    uniforms();
    kit = { W, group: new THREE.Group(), mat: material(W.mats.land), kept: new Map() };
    kit.group.name = 'air-shade';
    kit.tiles = layer(8, SLOTS * SLOTS, 'air-shade-tiles');
    kit.hulls = layer(6, MAXH, 'air-shade-hulls');
    if (!shared) {
      shared = {
        F: dataTex(THREE, new Uint8Array(ATLAS * ATLAS * 4), ATLAS, ATLAS, THREE.RGBAFormat, THREE.UnsignedByteType, true),
        H: dataTex(THREE, new Uint8Array(HATLAS * HATLAS * 4), HATLAS, HATLAS, THREE.RGBAFormat, THREE.UnsignedByteType, true),
      };
    }
    // Heights of the drawn ground.
    const g = W.ground, M = W.U.uMap.value;
    const vs = (g.kit && g.kit.mesh) || 2.5, pad = (g.kit && g.kit.pad) || 0;
    const nx = Math.round((M.x + pad * 2) / vs) + 1, nz = Math.round((M.y + pad * 2) / vs) + 1;
    reliefOn(W, Infinity);
    const h = relief.h;
    kit.G = dataTex(THREE, h, nx, nz, THREE.RedFormat, THREE.FloatType, false);
    kit.gr = [vs, pad, nx, nz];
    kit.tx = Math.ceil(M.x / TILE); kit.tz = Math.ceil(M.y / TILE);
    kit.I = dataTex(THREE, new Uint8Array(kit.tx * kit.tz * 4), kit.tx, kit.tz, THREE.RGBAFormat, THREE.UnsignedByteType, false);
    return kit;
  }
  let shared = null;

  function drop() {
    if (!kit) return;
    if (cur) leave();
    for (const L of [kit.tiles, kit.hulls]) L.g.dispose();
    kit.mat.dispose(); kit.G.dispose(); kit.I.dispose();
    kit = null;
  }

  // ---------- hulls ----------

  const hullKey = (K) => K.type + ':' + (K.info && K.info.nation);
  const hullParts = (K) => K.parts.map((p) => {
    let o = [0, 0, 0];
    if (p.path && p.path.length && K.tree) { const c = K.tree.children[p.path[0]]; if (c) o = [c.position.x, c.position.y, c.position.z]; }
    return { P: p.geo.attributes.position.array, I: p.geo.index ? p.geo.index.array : null, o };
  });
  function hullOf(K) {
    const key = hullKey(K);
    const h = hulls.get(key);
    if (h !== undefined) return h;
    if (hulls.size < HSLOTS * HSLOTS && K.parts && K.parts[0]) {
      const t0 = now();
      return keepHull(key, hullField(hullParts(K)), t0);
    }
    hulls.set(key, null);
    return null;
  }
  function keepHull(key, F, t0) {
    let h = null;
    if (F) {
      const s = stats.models++, ox = (s % HSLOTS) * HC, oy = Math.floor(s / HSLOTS) * HC, d = shared.H.image.data;
      for (let j = 0; j < HC; j++) for (let i = 0; i < HC; i++) {
        const k = j * HC + i, o = ((oy + j) * HATLAS + ox + i) * 4;
        d[o] = sat(F.broad[k]) * 255; d[o + 1] = sat(F.tight[k]) * 255; d[o + 3] = 255;
      }
      shared.H.needsUpdate = true;
      h = { cx: F.cx, cz: F.cz, half: F.half, fx: F.fx, fz: F.fz, u: (ox + HC / 2) / HATLAS, v: (oy + HC / 2) / HATLAS };
    }
    stats.hullMs += now() - t0;
    hulls.set(key, h);
    return h;
  }

  /** Lay the shade of hull K standing at matrix e (column major). False leaves the old decal. */
  function put(K, e, sx, sz, lift, strength) {
    const L = kit.hulls;
    if (L.n >= L.cap) return false;
    const h = K.airShade !== undefined ? K.airShade : (K.airShade = hullOf(K.airTank || K));
    if (!h) return false;
    const s = Math.hypot(e[4], e[5], e[6]) || 1;
    const lx = Math.hypot(e[0], e[2]) || 1, ax = e[0] / lx, az = e[2] / lx;
    // Local +z of the model lies along (-az, ax).
    const ox = h.cx * s - sx, oz = h.cz * s - sz;
    const x = e[12] + ax * ox - az * oz, z = e[14] + az * ox + ax * oz;
    const y = e[13] - lift * s;
    const off = y - cur.at(x, z);
    const d = L.data, o = L.n++ * STRIDE;
    // A hull lifted clear of the ground or sunk into it leaves less.
    const k = strength * (1 - sm(1.5, 3.5, off)) * (1 - sm(1.0, 3.0, -off));
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = k;
    d[o + 4] = ax; d[o + 5] = az; d[o + 6] = h.half * s; d[o + 7] = 0;
    d[o + 8] = h.u; d[o + 9] = h.v; d[o + 10] = h.fx; d[o + 11] = h.fz;
    const ny = Math.max(e[5] / s, 0.5);
    d[o + 12] = off > 0.1 && ((cur.slabs.size && cur.slabs.has(Math.floor(x / 10) * 4096 + Math.floor(z / 10))) || (D.AirRollout && D.AirRollout.slab(x, z))) ? 1 : 0; d[o + 13] = -e[4] / s / ny; d[o + 14] = -e[6] / s / ny; d[o + 15] = 0;
    return true;
  }

  const live = () => cur && !api.off && !api.broken;

  function hull(K, m4) {
    if (!live()) return false;
    try { return put(K, m4.elements, 0, 0, 0, 1); } catch (e) { fail(e); return false; }
  }

  let wreckK = null;
  const wreckAdd = (m4) => {
    const own = wreckK.shade, e = m4.elements;
    // The decal's matrix is scaled by the old footprint and set 0.25 m up, less what the wreck has sunk.
    const s = Math.hypot(e[4], e[5], e[6]) || 1;
    const off = e[13] - cur.at(e[12], e[14]) - 0.25 * s;
    try { if (!put(wreckK, e, 0, own[2] * s, 0.25, 0.8 * (1 - sm(0.3, 1.8, -off)))) cur.fallback(m4); } catch (err) { fail(err); }
  };
  function wreck(K, fallback) {
    if (!live() || !K || !K.shade) return fallback;
    wreckK = K; cur.fallback = fallback;
    return wreckAdd;
  }

  function fail(e) { if (!api.broken) console.warn('airshade skipped', e); api.broken = true; }

  // ---------- the field around buildings ----------

  const modelKey = (b) => b.type + ':' + b.owner + ':' + b.tileW + 'x' + b.tileH;
  function keepModel(key, M) { if (M) M.key = key; models.set(key, M); return M; }
  function modelOf(b) {
    const key = modelKey(b);
    let M = models.get(key);
    if (M === undefined) M = keepModel(key, D.FPModels && D.FPModels.building ? modelField(D.FPModels.building(b.type, b.owner, b.tileW, b.tileH)) : null);
    return M;
  }

  function tileAt(i, j, make) {
    const key = j * kit.tx + i;
    let t = cur.tiles.get(key);
    if (!t && make) {
      const s = cur.free.pop();
      if (s === undefined) return null;
      const n = SLOT * SLOT * 3;
      t = { i, j, key, s, cur: new Float32Array(n), goal: new Float32Array(n), dirty: true, moving: false };
      cur.tiles.set(key, t);
      const I = kit.I.image.data;
      I[key * 4] = s % SLOTS; I[key * 4 + 1] = Math.floor(s / SLOTS); I[key * 4 + 3] = 255;
      kit.I.needsUpdate = true;
      write(t);
      cur.relist = true;
    }
    return t;
  }

  function touch(B) {
    const r = (B.M.n * CELL) / 2 + REACH;
    const i0 = Math.max(0, Math.floor((B.x - r) / TILE)), i1 = Math.min(kit.tx - 1, Math.floor((B.x + r) / TILE));
    const j0 = Math.max(0, Math.floor((B.z - r) / TILE)), j1 = Math.min(kit.tz - 1, Math.floor((B.z + r) / TILE));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const t = tileAt(i, j, true);
      if (t) { t.dirty = true; if (cur.job && cur.job.t === t) cur.job = null; }
    }
  }

  function survey() {
    const g = cur.game, seen = new Set();
    cur.slabs.clear();
    for (const b of g.buildings || []) {
      if (b.type === 'concrete') { for (let i = 0; i < b.tileW; i++) for (let j = 0; j < b.tileH; j++) cur.slabs.add((b.tileX + i) * 4096 + b.tileY + j); continue; }
      if (D.Renderer && D.Renderer.shouldDrawBuilding && g.map && !D.Renderer.shouldDrawBuilding(g, b)) continue;
      const p = b.buildProgress == null ? 1 : b.buildProgress;
      const lv = p >= 1 ? 1 : Math.floor(sat(p) * 4) / 4;
      if (lv <= 0) continue;
      seen.add(b.id);
      const was = cur.built.get(b.id);
      if (was && was.lv === lv) continue;
      const M = was ? was.M : modelOf(b);
      if (!M) continue;
      const B = { M, lv, x: (b.tileX + b.tileW / 2) * 10, z: (b.tileY + b.tileH / 2) * 10 };
      cur.built.set(b.id, B);
      touch(B);
    }
    for (const [id, B] of cur.built) if (!seen.has(id)) { cur.built.delete(id); touch(B); }
  }

  /** What a tile's window holds, to know a tile baked before. */
  function signOf(t) {
    const x0 = t.i * TILE - (PADN + 1) * CELL, z0 = t.j * TILE - (PADN + 1) * CELL, span = WIN * CELL;
    let s = '';
    for (const B of cur.built.values()) {
      const M = B.M, bx = B.x + M.o, bz = B.z + M.o, w = M.n * CELL;
      if (bx > x0 + span || bz > z0 + span || bx + w < x0 || bz + w < z0) continue;
      s += M.key + '@' + bx + ',' + bz + ',' + B.lv + ';';
    }
    return s;
  }
  const remember = (t, sign, goal) => { if (kit.kept.size > 2 * SLOTS * SLOTS) kit.kept.clear(); kit.kept.set(t.key, { sign, goal }); };

  function windowOf(t) {
    const H = cur.win; H.fill(0);
    const x0 = t.i * TILE - (PADN + 1) * CELL, z0 = t.j * TILE - (PADN + 1) * CELL, span = WIN * CELL;
    for (const B of cur.built.values()) {
      const M = B.M, bx = B.x + M.o, bz = B.z + M.o, w = M.n * CELL;
      if (bx > x0 + span || bz > z0 + span || bx + w < x0 || bz + w < z0) continue;
      const oi = Math.round((bx - x0) / CELL), oj = Math.round((bz - z0) / CELL);
      for (let j = Math.max(0, -oj); j < Math.min(M.n, WIN - oj); j++) for (let i = Math.max(0, -oi); i < Math.min(M.n, WIN - oi); i++) {
        // Heights over the slab.
        const h = (M.H[j * M.n + i] - 0.8) * B.lv, k = (j + oj) * WIN + i + oi;
        if (h > H[k]) H[k] = h;
      }
    }
    return H;
  }

  function write(t) {
    const d = shared.F.image.data, ox = (t.s % SLOTS) * SLOT, oy = Math.floor(t.s / SLOTS) * SLOT, c = t.cur;
    for (let j = 0; j < SLOT; j++) for (let i = 0; i < SLOT; i++) {
      const a = (j * SLOT + i) * 3, o = ((oy + j) * ATLAS + ox + i) * 4;
      d[o] = c[a] * 255 + 0.5; d[o + 1] = c[a + 1] * 255 + 0.5; d[o + 2] = c[a + 2] * 255 + 0.5; d[o + 3] = 255;
    }
    shared.F.needsUpdate = true;
  }

  function bake(ms, instant) {
    const t0 = now();
    for (;;) {
      if (!cur.job) {
        let next = null, best = 1e18;
        const e = cur.camera.position;
        for (const t of cur.tiles.values()) if (t.dirty) {
          const d = ((t.i + 0.5) * TILE - e.x) ** 2 + ((t.j + 0.5) * TILE - e.z) ** 2;
          if (d < best) { best = d; next = t; }
        }
        if (!next) break;
        next.dirty = false;
        const sign = signOf(next), was = kit.kept.get(next.key);
        if (was && was.sign === sign) cur.job = { t: next, out: was.goal, row: SLOT, instant, sign, known: true };
        else cur.job = { t: next, H: windowOf(next), out: new Float32Array(SLOT * SLOT * 3), row: 0, instant, sign };
      }
      const J = cur.job;
      while (J.row < SLOT) {
        bakeRows(J.H, J.out, J.row, Math.min(SLOT, J.row + 3));
        J.row += 3;
        if (now() - t0 > ms) break;
      }
      if (J.row >= SLOT) {
        const t = J.t;
        t.goal = J.known ? J.out : settle(J.out);
        if (!J.known) remember(t, J.sign, t.goal);
        if (J.instant) { t.cur.set(t.goal); t.moving = false; write(t); if (!t.goal.some((v) => v > 0.004)) free(t); } else { t.from = t.cur.slice(); t.k = 0; t.moving = true; }
        stats.baked++;
        cur.job = null;
      }
      if (now() - t0 > ms) break;
    }
    const took = now() - t0;
    stats.ms += took;
    if (!instant && took > stats.worst) stats.worst = took;
  }

  function free(t) {
    cur.tiles.delete(t.key); cur.free.push(t.s);
    kit.I.image.data[t.key * 4 + 3] = 0; kit.I.needsUpdate = true; cur.relist = true;
  }

  function ease(dt) {
    cur.easeIn -= dt;
    if (cur.easeIn > 0) return;
    const step = Math.min(0.1, 0.03 - cur.easeIn) / FADE;
    cur.easeIn = 0.03;
    for (const t of cur.tiles.values()) {
      if (!t.moving) continue;
      let any = false;
      const c = t.cur, g = t.goal, f = t.from;
      t.k = Math.min(1, t.k + step);
      const moving = t.k < 1, e = t.k * t.k * (3 - 2 * t.k);
      for (let i = 0; i < c.length; i++) {
        c[i] = moving ? f[i] + (g[i] - f[i]) * e : g[i];
        if (c[i] > 0.004) any = true;
      }
      t.moving = moving;
      if (!moving) t.from = null;
      write(t);
      if (!moving && !any && !t.dirty && !(cur.job && cur.job.t === t)) free(t);
    }
  }

  function send(L) {
    L.g.instanceCount = L.n;
    if (L.n) { L.buf.clearUpdateRanges(); L.buf.addUpdateRange(0, L.n * STRIDE); L.buf.needsUpdate = true; }
  }

  // ---------- life ----------

  const tune = { ground: 1.6, slab: 1.2, wall: 1.1, lift: 0.22, hull: 2.4, touch: 0.7, foot: 0.5 };

  function light(k, dull) {
    if (!cur) return;
    const w = weights(k, dull);
    cur.w = w;
    U.uShK.value.set(w.sky, w.sun, w.touch, w.shade);
    apply();
  }
  function apply() {
    const on = live() ? 1 : 0;
    U.uShG.value.set(tune.ground * on, tune.slab * on, tune.wall * on, tune.lift * on);
    U.uShH.value.set(tune.hull, tune.touch, tune.foot, mix(1.7, 1, cur.w ? cur.w.grey : 1));
    kit.group.visible = !!on;
  }

  /** ctx: { game, world, scene, camera, renderer, composer }. */
  function enter(three, ctx) {
    if (cur) leave();
    fore = null;
    const W = ctx && ctx.world;
    if (api.broken || !W || !W.mats || !W.mats.land || !W.ground || !W.U || !W.U.uMap) return;
    try {
      THREE = three;
      if (U && !U.tShF.value) U = null;
      ensure(W);
      kit.I.image.data.fill(0); kit.I.needsUpdate = true;
      U.tShF.value = shared.F; U.tShH.value = shared.H; U.tShI.value = kit.I; U.tShG.value = kit.G;
      U.uShI.value.set(kit.tx, kit.tz, 1 / TILE, 0);
      U.uShGr.value.set(kit.gr[0], kit.gr[1], kit.gr[2], kit.gr[3]);
      const free = [];
      for (let s = SLOTS * SLOTS - 1; s >= 0; s--) free.push(s);
      cur = Object.assign({ at: W.ground.heightAt, tiles: new Map(), built: new Map(), free, job: null, win: new Float32Array(WIN * WIN), wait: 0, easeIn: 0, relist: true, slabs: new Set(), fallback: null }, ctx);
      kit.hulls.n = kit.tiles.n = 0; send(kit.hulls); send(kit.tiles);
      ctx.scene.add(kit.group);
      light(ctx.k || 0, 0);
      survey();
      bake(ctx.budget == null ? 60 : ctx.budget, true);
      // Link the program now rather than when the first tank comes into view.
      const r = ctx.renderer;
      if (r && r.compile && ctx.composer) {
        const g = new THREE.Group(), prev = r.getRenderTarget(), o = new THREE.Mesh(kit.hulls.g, kit.mat);
        o.receiveShadow = true; g.add(o);
        r.setRenderTarget(ctx.composer.readBuffer);
        try { r.compile(g, ctx.camera, ctx.scene); } finally { r.setRenderTarget(prev); }
        if (r.initTexture) for (const t of [shared.F, shared.H, kit.I, kit.G]) r.initTexture(t);
      }
    } catch (e) { fail(e); leave(); }
  }

  // ---------- ahead of a flight ----------
  const usable = (W) => !api.broken && !!W && !!W.mats && !!W.mats.land && !!W.ground && !!W.U && !!W.U.uMap;
  let fore = null; // { W, game, job, sign }
  function* foresee(W, game, units) {
    while (!reliefOn(W, 0)) yield;
    ensure(W);
    yield;
    const C = { game, tiles: new Map(), built: new Map(), free: [], job: null, win: new Float32Array(WIN * WIN), slabs: new Set() };
    for (let s = SLOTS * SLOTS - 1; s >= 0; s--) C.free.push(s);
    for (const b of game.buildings || []) {
      if (b.type === 'concrete' || (b.buildProgress != null && b.buildProgress < 0.25) || models.has(modelKey(b)) || !(D.FPModels && D.FPModels.building)) continue;
      if (D.Renderer && D.Renderer.shouldDrawBuilding && game.map && !D.Renderer.shouldDrawBuilding(game, b)) continue;
      const key = modelKey(b), M = yield* modelling(D.FPModels.building(b.type, b.owner, b.tileW, b.tileH));
      if (!models.has(key)) keepModel(key, M);
    }
    within(C, () => { for (const b of game.buildings || []) if (b.type !== 'concrete' && !models.has(modelKey(b)) && (b.buildProgress == null || b.buildProgress >= 0.25) && !(D.Renderer && D.Renderer.shouldDrawBuilding && game.map && !D.Renderer.shouldDrawBuilding(game, b))) return; survey(); });
    yield;
    for (const t of C.tiles.values()) {
      const sign = within(C, () => signOf(t)), was = kit.kept.get(t.key);
      if (was && was.sign === sign) continue;
      const H = within(C, () => windowOf(t)), out = new Float32Array(SLOT * SLOT * 3);
      for (let row = 0; row < SLOT; row += 3) { bakeRows(H, out, row, Math.min(SLOT, row + 3)); yield; }
      remember(t, sign, settle(out));
    }
    for (const v of units ? units.values() : []) {
      const K = v.obj && v.obj.crowd && v.obj.crowd.K;
      if (!K || v.aloft || !K.parts || !K.parts[0] || hulls.has(hullKey(K)) || hulls.size >= HSLOTS * HSLOTS / 2) continue;
      const key = hullKey(K), F = yield* hulling(hullParts(K));
      if (!hulls.has(key)) keepHull(key, F, now());
    }
  }
  function within(C, fn) { cur = C; try { return fn(); } finally { cur = null; } }
  function signAll(game) {
    let s = '';
    for (const b of game.buildings || []) if (b.type !== 'concrete' && !(D.Renderer && D.Renderer.shouldDrawBuilding && game.map && !D.Renderer.shouldDrawBuilding(game, b))) s += b.id + ':' + (b.buildProgress >= 1 ? 4 : Math.floor(sat(b.buildProgress) * 4)) + ',';
    return s;
  }
  /** Bake ahead of takeoff what `enter` and the first frame would. True once nothing is left to do. */
  function prepare(three, W, game, units, ms) {
    if (cur || api.off || !game || !usable(W)) return true;
    const t0 = now();
    try {
      THREE = three;
      if (!fore || fore.W !== W || fore.game !== game) fore = { W, game, job: null, sign: null, n: -1 };
      if (!fore.job) {
        const sign = signAll(game), n = units ? units.size : 0;
        if (sign === fore.sign && n <= fore.n) return true;
        fore.sign = sign; fore.n = n;
        if (U && !U.tShF.value) U = null;
        fore.job = foresee(W, game, units);
      }
      for (;;) {
        if (fore.job.next().done) { fore.job = null; return true; }
        if (now() - t0 > ms) return false;
      }
    } catch (e) { cur = null; fore = null; api.prepare = null; return true; }
  }

  function begin() { if (cur) kit.hulls.n = 0; }

  function update(dt) {
    if (!cur) return;
    try {
      apply();
      if (!live()) { kit.hulls.n = 0; send(kit.hulls); return; }
      dt = Math.max(0, dt || 0);
      const p = cur.camera.position;
      U.uShEye.value.set(p.x, p.y, p.z, 1);
      if ((cur.wait -= dt) <= 0) { cur.wait = 0.5; survey(); }
      bake(cur.slice || BUDGET, false);
      ease(dt);
      if (cur.relist) {
        cur.relist = false;
        const L = kit.tiles, d = L.data;
        L.n = 0;
        for (const t of cur.tiles.values()) {
          const o = L.n++ * STRIDE;
          d.fill(0, o, o + STRIDE);
          d[o] = (t.i + 0.5) * TILE; d[o + 2] = (t.j + 0.5) * TILE; d[o + 3] = 1;
          d[o + 4] = 1; d[o + 6] = TILE / 2; d[o + 7] = 1;
        }
        send(L);
      }
      send(kit.hulls);
      stats.tiles = cur.tiles.size; stats.hulls = kit.hulls.n;
    } catch (e) { fail(e); }
  }

  function leave() {
    if (!cur) return;
    cur = null; wreckK = null;
    if (kit) {
      if (kit.group.parent) kit.group.parent.remove(kit.group);
      kit.hulls.n = kit.tiles.n = 0; send(kit.hulls); send(kit.tiles);
    }
    if (U && U.uShG.value.set) {
      U.uShG.value.set(0, 0, 0, 0); U.uShI.value.set(0, 0, 1 / TILE, 0);
      U.tShF.value = U.tShI.value = U.tShH.value = U.tShG.value = U.blank;
    }
  }

  const api = (D.AirShade = {
    off: false, broken: false, stats, tune, prepare, enter, begin, update, light, leave, hull, wreck, building,
    /** A stand-in whose shader may be linked ahead. */
    /** The heights of the drawn ground, which nothing may change. */
    relief: (W) => (reliefOn(W, Infinity), relief.h),
    reliefOn,
    probe: (W) => (kit && kit.W === W ? [[kit.hulls.g, kit.mat]] : []),
    debug: () => cur && { cur, kit, U },
    util: { raster, hullField, modelField, bakeRows, settle, weights, splice, CELL, TN, TILE, SLOT, WIN, PADN, HC, STRIDE },
  });
})(typeof window !== 'undefined' ? window : globalThis);
