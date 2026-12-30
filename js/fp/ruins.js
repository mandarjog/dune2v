/* global Dune2 */
/**
 * What becomes of a destroyed building in the tank view: it buckles and falls in
 * on itself, and a low heap of broken concrete and torn sheet is left smouldering
 * where it stood. Presentation only; nothing here blocks movement.
 * The heap is drawn with the building's own materials, so no shader is new.
 */
(function (global) {
  'use strict';
  const D = (global.Dune2 = global.Dune2 || {});

  const KEEP = 6;        // ruins lying about at once
  const HARD = 9;        // including those sinking away
  const LIFE = 90;       // seconds a ruin lasts
  const REACH = 320;     // farther off than this a building just goes
  const SPILL = 2.5;     // how far rubble may lie outside the footprint

  let THREE = null;
  let root = null, game = null, fx = null, eye = null;
  const ruins = [];
  const plans = new Map();
  let spawnMs = 0, spawned = 0;

  function rng(seed) {
    let s = (seed * 2654435761) >>> 0 || 1;
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---------- what the building was made of ----------

  const N = 16;
  /** Masses, extent and colours of a model, worked out once per model. */
  function planOf(body) {
    const key = body.children[0] && body.children[0].geometry;
    if (!key) return null;
    if (plans.has(key)) return plans.get(key);
    let hx = 0, hz = 0, top = 0, stone = null, sheet = null, slab = null;
    for (const o of body.children) {
      const g = o.geometry, u = o.material.userData;
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      top = Math.max(top, bb.max.y);
      if (!u.bldg) continue;
      if (u.kind === 0) {
        if (u.uvScale === 5.5) slab = o; else if (!stone) stone = o;
      } else if (u.kind === 1) sheet = o;
      hx = Math.max(hx, bb.max.x, -bb.min.x); hz = Math.max(hz, bb.max.z, -bb.min.z);
    }
    if (!slab && !stone) return plans.set(key, null).get(key);
    const T = D.FPFrame ? D.FPFrame.TILE : 10;
    hx = Math.max(T / 2, Math.round((hx * 2) / T) * T / 2); hz = Math.max(T / 2, Math.round((hz * 2) / T) * T / 2);
    // Height of the masses over the footprint.
    const H = new Float32Array(N * N);
    const masses = [];
    const tones = [];
    let stoneArea = 0, sheetArea = 0, sc = [0, 0, 0];
    for (const o of body.children) {
      const u = o.material.userData, A = o.geometry.attributes;
      if (!u.bldg || u.kind > 1 || o === slab) continue;
      const p = A.position.array, part = A.bPart.array, box = A.bBox.array, c = A.color.array, n = A.position.count;
      let i = 0;
      while (i < n) {
        const seed = part[i * 4 + 2], y0 = part[i * 4], y1 = part[i * 4 + 1];
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
        const s = i;
        while (i < n && part[i * 4 + 2] === seed && part[i * 4] === y0 && part[i * 4 + 1] === y1) {
          const x = p[i * 3], z = p[i * 3 + 2];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
          i++;
        }
        const w = x1 - x0, d = z1 - z0, h = y1 - y0;
        if (y1 < 1.5 || h < 0.15) continue;
        const area = (w + d) * h + w * d;
        if (u.kind === 0) { stoneArea += area; sc[0] += c[s * 3] * area; sc[1] += c[s * 3 + 1] * area; sc[2] += c[s * 3 + 2] * area; }
        else {
          sheetArea += area;
          const t = tones.find((q) => Math.abs(q.c[0] - c[s * 3]) + Math.abs(q.c[2] - c[s * 3 + 2]) < 0.01);
          if (t) t.a += area; else tones.push({ c: [c[s * 3], c[s * 3 + 1], c[s * 3 + 2]], a: area });
        }
        if (y0 > 2.5 || h < 1.5 || Math.min(w, d) < 0.8) continue;
        const boxed = box[s * 4 + 2] > 0;
        masses.push({ x0, x1, z0, z1, h: y1, kind: u.kind, boxed, c: [c[s * 3], c[s * 3 + 1], c[s * 3 + 2]] });
        const i0 = clamp(Math.floor(((x0 + hx) / (2 * hx)) * N), 0, N - 1), i1 = clamp(Math.floor(((x1 + hx) / (2 * hx)) * N), 0, N - 1);
        const j0 = clamp(Math.floor(((z0 + hz) / (2 * hz)) * N), 0, N - 1), j1 = clamp(Math.floor(((z1 + hz) / (2 * hz)) * N), 0, N - 1);
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) H[j * N + k] = Math.max(H[j * N + k], Math.min(y1, 10));
      }
    }
    // Spread what stood there into a heap.
    let F = H;
    for (let pass = 0; pass < 3; pass++) {
      const O = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
        let a = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) a += F[clamp(j + dj, 0, N - 1) * N + clamp(k + di, 0, N - 1)];
        O[j * N + k] = a / 9;
      }
      F = O;
    }
    let peak = 0.01;
    for (const f of F) peak = Math.max(peak, f);
    tones.sort((a, b) => b.a - a.a);
    masses.sort((a, b) => (b.x1 - b.x0) * (b.z1 - b.z0) * b.h - (a.x1 - a.x0) * (a.z1 - a.z0) * a.h);
    const src = stone || slab, c0 = src.geometry.attributes.color.array;
    const P = {
      hx, hz, top: Math.max(top, 3), F, peak, masses: masses.slice(0, 6),
      stone: src.material, tone: stoneArea ? sc.map((v) => v / stoneArea) : [c0[0] * 1.3, c0[1] * 1.3, c0[2] * 1.3],
      sheet: sheet && sheetArea > 8 ? sheet.material : null, tones: tones.slice(0, 3), share: sheetArea / (sheetArea + stoneArea + 1e-6),
    };
    plans.set(key, P);
    return P;
  }

  // ---------- geometry ----------

  function Kit(mat, cap) {
    this.mat = mat; this.cap = cap; this.n = 0;
    this.sc = 1 / (mat.userData.uvScale || 4);
    this.p = new Float32Array(cap * 3); this.nr = new Float32Array(cap * 3); this.uv = new Float32Array(cap * 2); this.c = new Float32Array(cap * 3);
    this.part = new Float32Array(cap * 4); this.box = new Float32Array(cap * 4); this.plan = new Float32Array(cap * 4);
    this.y0 = 0; this.y1 = 1; this.seed = 0.5; this.lift = 0; this.bx = 0; this.bz = 0; this.bw = 0; this.bd = 0;
  }
  Kit.prototype.begin = function (y0, y1, seed, lift, bx, bz, bw, bd) {
    this.y0 = y0; this.y1 = y1; this.seed = seed; this.lift = lift;
    this.bx = bx || 0; this.bz = bz || 0; this.bw = bw || 0; this.bd = bd || 0;
  };
  /** One flat triangle, turned to face away from `o` when given. */
  Kit.prototype.tri = function (a, b, c, col, o, ka, kb, kc) {
    if (this.n + 3 > this.cap) return;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    if (o && nx * (a[0] - o[0]) + ny * (a[1] - o[1]) + nz * (a[2] - o[2]) < 0) {
      const t = b; b = c; c = t; const k = kb; kb = kc; kc = k;
      nx = -nx; ny = -ny; nz = -nz;
    }
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    for (let i = 0; i < 3; i++) {
      const q = i === 0 ? a : i === 1 ? b : c, k = (i === 0 ? ka : i === 1 ? kb : kc) || 1, n = this.n++, j = n * 3, m = n * 4;
      this.p[j] = q[0]; this.p[j + 1] = q[1]; this.p[j + 2] = q[2];
      this.nr[j] = nx; this.nr[j + 1] = ny; this.nr[j + 2] = nz;
      this.c[j] = col[0] * k; this.c[j + 1] = col[1] * k; this.c[j + 2] = col[2] * k;
      let u, v;
      if (ax >= ay && ax >= az) { u = q[2]; v = q[1]; } else if (ay >= az) { u = q[0]; v = q[2]; } else { u = q[0]; v = q[1]; }
      this.uv[n * 2] = u * this.sc + this.seed * 3.1; this.uv[n * 2 + 1] = v * this.sc + this.seed * 1.7;
      this.part[m] = this.y0; this.part[m + 1] = this.y1; this.part[m + 2] = this.seed; this.part[m + 3] = this.lift;
      this.box[m] = q[0] - this.bx; this.box[m + 1] = q[2] - this.bz; this.box[m + 2] = this.bw; this.box[m + 3] = this.bd;
    }
  };
  Kit.prototype.quad = function (a, b, c, d, col, o, k0, k1) {
    this.tri(a, b, c, col, o, k0, k0, k1); this.tri(a, c, d, col, o, k0, k1, k1);
  };
  Kit.prototype.mesh = function (W, bind) {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry(), n = this.n;
    const set = (name, a, s) => g.setAttribute(name, new THREE.BufferAttribute(a.subarray(0, n * s), s));
    set('position', this.p, 3); set('normal', this.nr, 3); set('uv', this.uv, 2); set('color', this.c, 3);
    set('bPart', this.part, 4); set('bBox', this.box, 4); set('bPlan', this.plan, 4);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.mat);
    m.castShadow = m.receiveShadow = true;
    if (bind) { m.worn = W; m.onBeforeRender = bind; }
    return m;
  };

  /** A frame for laying a piece: turned by yaw, then tipped. */
  function frame(x, y, z, yaw, pitch, roll) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    return (a, b, c) => {
      const a1 = a * cr - b * sr, b1 = a * sr + b * cr;
      const b2 = b1 * cp - c * sp, c2 = b1 * sp + c * cp;
      return [x + a1 * cy + c2 * sy, y + b2, z - a1 * sy + c2 * cy];
    };
  }

  /** A broken slab or block: a squared-off, chipped outline with thickness. */
  function shard(K, R, f, o, len, wid, th, sides, col, under) {
    const top = [], bot = [], turn = R() * 0.8;
    for (let i = 0; i < sides; i++) {
      const a = turn + ((i + (R() - 0.5) * 0.6) / sides) * 6.2832, c = Math.cos(a), s = Math.sin(a);
      // Squared off, as cast concrete breaks.
      const m = Math.max(Math.abs(c), Math.abs(s)), r = (0.7 + R() * 0.35) / (0.35 + 0.65 * m);
      const u = c * len * r, w = s * wid * r, e = 0.85 + R() * 0.25;
      top.push(f(u, th * (0.42 + R() * 0.16), w));
      bot.push(f(u * e, -th * 0.5, w * e));
    }
    for (let i = 1; i < sides - 1; i++) {
      K.tri(top[0], top[i], top[i + 1], col, o);
      if (under) K.tri(bot[0], bot[i], bot[i + 1], col, o, 0.6, 0.6, 0.6);
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides, k = 0.75 + R() * 0.3;
      K.quad(bot[i], bot[j], top[j], top[i], col, o, 0.6 * k, k);
    }
  }

  /** A small chip of rubble. */
  function chip(K, R, x, y, z, s, col) {
    const a = R() * 6.283, c = Math.cos(a) * s, d = Math.sin(a) * s, h = s * (0.5 + R() * 0.6), o = [x, y - s * 0.2, z];
    const b = [[x + c, y - s * 0.4, z + d], [x - d, y - s * 0.4, z + c], [x - c, y - s * 0.4, z - d], [x + d, y - s * 0.4, z - c]];
    const t0 = [x + c * 0.5 - d * 0.3, y + h, z + d * 0.5 + c * 0.3], t1 = [x - c * 0.6 + d * 0.2, y + h * 0.7, z - d * 0.6 - c * 0.2];
    K.tri(b[0], b[1], t0, col, o, 0.6, 0.6, 1);
    K.quad(b[1], b[2], t1, t0, col, o, 0.6, 1);
    K.tri(b[2], b[3], t1, col, o, 0.6, 0.6, 1);
    K.quad(b[3], b[0], t0, t1, col, o, 0.6, 1);
  }

  /** A length of beam, kinked in the middle. */
  function beam(K, a, b, c, r, col) {
    const seg = (p, q) => {
      const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], l = Math.hypot(dx, dy, dz) || 1;
      let sx = -dz / l, sz = dx / l; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
      const ux = -sz * dy / l, uy = (sz * dx - sx * dz) / l, uz = sx * dy / l;
      const ring = (o) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [o[0] + (sx * i + ux * j) * r, o[1] + uy * j * r, o[2] + (sz * i + uz * j) * r]);
      const A = ring(p), B = ring(q), o = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
      for (let i = 0; i < 4; i++) K.quad(A[i], A[(i + 1) % 4], B[(i + 1) % 4], B[i], col, o, 1, 1);
      K.quad(B[0], B[1], B[2], B[3], col, o, 1, 1);
    };
    seg(a, b); seg(b, c);
  }

  /** A buckled sheet of cladding. */
  function panel(K, R, f, o, len, wid, col) {
    const bend = (R() - 0.4) * 0.9, tw = (R() - 0.5) * 0.6, G = [];
    for (let i = 0; i <= 3; i++) {
      const u = (i / 3 - 0.5) * 2, row = [];
      for (let j = 0; j <= 2; j++) {
        const w = j - 1, jag = i === 0 || i === 3 ? (R() - 0.5) * 0.7 : 0;
        row.push(f((u + jag * 0.6) * len, bend * (Math.abs(u) - 0.5) * len * 0.6 + tw * u * w * wid + (R() - 0.5) * 0.18, w * wid * (0.7 + R() * 0.4)));
      }
      G.push(row);
    }
    const below = [o[0], o[1] - 50, o[2]], above = [o[0], o[1] + 50, o[2]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      K.quad(G[i][j], G[i + 1][j], G[i + 1][j + 1], G[i][j + 1], col, below, 1, 1);
      K.quad(G[i][j], G[i + 1][j], G[i + 1][j + 1], G[i][j + 1], col, above, 0.7, 0.7);
    }
  }

  /** The stump of a wall, broken off in jagged steps from its tall end. */
  function stump(K, R, x0, z0, x1, z1, floor, high, th, col) {
    const L = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / L, dz = (z1 - z0) / L;
    const y = floor(x0, z0) - 0.3;
    K.begin(y, y + high, R(), 0.8 - y);
    const raw = col.map((v) => v * 0.8);
    const at = (u, side, yy) => [x0 + dx * u - dz * (th / 2) * side, yy, z0 + dz * u + dx * (th / 2) * side];
    const col2 = [];
    let t = 0, h = high;
    while (true) {
      const fl = Math.min(y, floor(x0 + dx * t, z0 + dz * t)) - 0.8, j = t > 0 && t < L ? (R() - 0.5) * 0.3 : 0;
      col2.push({ A: at(t, 1, fl), B: at(t, -1, fl), a: at(t + j, 0.75 + R() * 0.25, y + h), b: at(t + j * 0.5, -0.75 - R() * 0.25, y + h - 0.05 - R() * 0.3), t, h });
      if (t >= L) break;
      const w = 0.3 + R() * 0.7;
      t = t + w > L - 0.25 ? L : t + w;
      // Mostly a ragged slope, now and then a sheer break.
      const r = R();
      h = clamp(h + (r < 0.2 ? 0.25 + R() * 0.3 : r < 0.45 ? -(0.5 + R() * 0.5) : -(R() * 0.45)) * (high / 2.2) * (0.6 + w), 0.45, high * 1.1);
    }
    for (let i = 0; i < col2.length - 1; i++) {
      const p = col2[i], q = col2[i + 1], o = at((p.t + q.t) / 2, 0, y - 0.6);
      K.quad(p.A, q.A, q.a, p.a, col, o, 0.7, 1);
      K.quad(p.B, q.B, q.b, p.b, col, o, 0.7, 0.95);
      K.quad(p.a, q.a, q.b, p.b, raw, o, 1, 1);
      // A bar of reinforcement left sticking out.
      if (i > 0 && R() < 0.22) {
        const s0 = at(p.t, 0, y + p.h - 0.5), s1 = at(p.t + 0.05, 0.2, y + p.h + 0.2), s2 = at(p.t + 0.3, 1.0, y + p.h + 0.4);
        beam(K, s0, s1, s2, 0.03, [0.12, 0.07, 0.04]);
      }
    }
    const o = at(L / 2, 0, y), p = col2[0], q = col2[col2.length - 1];
    K.quad(p.A, p.B, p.b, p.a, raw, o, 0.7, 1);
    K.quad(q.A, q.B, q.b, q.a, raw, o, 0.7, 1);
  }

  function damage(hurt) {
    const v4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
    return { s: new THREE.Vector4(hurt, 0, 0, 0), num: new THREE.Vector4(), mark: v4(12), scar: v4(32) };
  }

  /** Lay out the heap left on the ground at (cx, cy, cz). */
  function heap(P, cx, cy, cz, ground, seed, bind, size, taken) {
    const R = rng(seed);
    const { hx, hz } = P, area = hx * hz * 4, k = clamp(Math.sqrt(area) / 20, 0.55, 1.3);
    const floor = (x, z) => ground(cx + x, cz + z) - cy;
    const ph = [R() * 9, R() * 9, R() * 9, R() * 9];
    const wave = (x, z) => Math.sin(x * 0.45 + ph[0]) * Math.cos(z * 0.5 + ph[1]) * 0.6 + Math.sin((x + z) * 1.1 + ph[2]) * Math.cos((x - z) * 0.9 + ph[3]) * 0.4;
    const tall = (0.6 + Math.min(P.peak, 8) * 0.13) * size * (0.6 + 0.4 * Math.min(1, k));
    const field = (x, z) => {
      const u = clamp(((x + hx) / (2 * hx)) * N - 0.5, 0, N - 1.001), v = clamp(((z + hz) / (2 * hz)) * N - 0.5, 0, N - 1.001);
      const i = u | 0, j = v | 0, a = u - i, b = v - j, F = P.F, q = j * N + i;
      return ((F[q] * (1 - a) + F[q + 1] * a) * (1 - b) + (F[q + N] * (1 - a) + F[q + N + 1] * a) * b) / P.peak;
    };
    const rise = (x, z) => {
      const w = wave(x, z);
      // Rounded, ragged outline.
      const ex = Math.abs(x) / (hx + 0.5), ez = Math.abs(z) / (hz + 0.5);
      const e = Math.pow(ex ** 3 + ez ** 3, 1 / 3) + w * 0.16;
      const edge = 1 - smooth(0.45, 1.0, e);
      const m = (0.3 + 0.7 * field(x, z)) * edge * (0.8 + w * 0.45);
      return m * tall * 1.4 - 0.42;
    };
    const at = (x, z) => floor(x, z) + Math.max(0, rise(x, z));

    const fires = [];
    for (let i = 0; i < (area > 150 ? 3 : 1); i++) {
      let best = null, bh = -1;
      for (let t = 0; t < 8; t++) {
        const x = (R() - 0.5) * hx * 1.2, z = (R() - 0.5) * hz * 1.2;
        if (fires.some((f) => Math.hypot(f[0] - x, f[2] - z) < hx * 0.6)) continue;
        const h = rise(x, z) + R() * 0.3;
        if (h > bh) (bh = h), (best = [x, at(x, z), z]);
      }
      if (best) fires.push(best);
    }
    const burnt = (x, z) => {
      let b = 0;
      for (const f of fires) b = Math.max(b, 1 - smooth(0.3, 3.2 * k, Math.hypot(x - f[0], z - f[2])));
      return 1 - b * 0.6;
    };

    const chunks = Math.round(clamp(area * 0.8, 130, 330) * (0.5 + size * 0.5));
    const metal = P.sheet ? smooth(0.6, 0.95, P.share) : 0;
    const slabs = Math.round(clamp(area / 26, 4, 18) * size * (1 - metal * 0.6));
    const chips = Math.round(clamp(area * 1.1, 130, 460) * (0.5 + size * 0.5));
    const G = clamp(Math.round(hx * 2.2), 12, 26);
    const K = new Kit(P.stone, G * G * 6 + chunks * 45 + slabs * 60 + chips * 18 + 6000);
    const tone = (s, g) => { const l = (P.tone[0] + P.tone[1] + P.tone[2]) / 3; return P.tone.map((c) => (c + (l - c) * g) * s); };

    // The bed of crushed concrete.
    const ext = 1.6, V = [];
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
      const rim = i === 0 || j === 0 || i === G || j === G;
      const x = ((i / G) * 2 - 1) * (hx + ext) + (rim ? 0 : (R() - 0.5) * 0.5), z = ((j / G) * 2 - 1) * (hz + ext) + (rim ? 0 : (R() - 0.5) * 0.5);
      const r = rim ? -0.4 : rise(x, z);
      V.push({ p: [x, floor(x, z) + r * 0.85 - 0.08 + (r > -0.1 ? (R() - 0.5) * 0.45 : 0), z], k: burnt(x, z) * (0.7 + R() * 0.5), r });
    }
    K.begin(-1, 0, R(), 1.3);
    const bed = tone(0.72, 0.25), under = [0, -1e4, 0];
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = V[j * (G + 1) + i], b = V[j * (G + 1) + i + 1], c = V[(j + 1) * (G + 1) + i + 1], d = V[(j + 1) * (G + 1) + i];
      if (Math.max(a.r, b.r, c.r, d.r) < -0.05) continue;
      K.tri(a.p, c.p, b.p, bed, under, a.k, c.k, b.k);
      K.tri(a.p, d.p, c.p, bed, under, a.k, d.k, c.k);
    }

    const spot = (spread) => {
      for (let t = 0; t < 6; t++) {
        const x = (R() * 2 - 1) * (hx + spread), z = (R() * 2 - 1) * (hz + spread);
        if (taken(cx + x, cz + z)) { if (t === 5) return [x * 0.6, z * 0.6]; continue; }
        if (spread > 0 || R() < 0.35 + rise(x, z) * 1.5 || t === 5) return [x, z];
      }
    };
    const slope = (x, z) => [(at(x + 0.8, z) - at(x - 0.8, z)) / 1.6, (at(x, z + 0.8) - at(x, z - 0.8)) / 1.6];
    const lying = (x, y, z, tip) => {
      const yaw = R() * 6.283, [sx, sz] = slope(x, z), c = Math.cos(yaw), s = Math.sin(yaw);
      // Slope along the piece's own axes.
      return frame(x, y, z, yaw, -Math.atan(sx * s + sz * c) + (R() - 0.5) * tip, Math.atan(sx * c - sz * s) + (R() - 0.5) * tip);
    };

    // Stumps of the walls that stood here.
    let left = area > 150 ? 4 : 2;
    for (const m of P.masses) {
      if (left <= 0) break;
      if (m.kind !== 0 || !m.boxed || Math.min(m.x1 - m.x0, m.z1 - m.z0) < 3 || size < 0.6) continue;
      const per = Math.min(left, P.masses.filter((q) => q.kind === 0 && q.boxed && Math.min(q.x1 - q.x0, q.z1 - q.z0) >= 3).length > 1 ? 2 : 3);
      const first = Math.floor(R() * 4);
      for (let q = 0; q < per; q++) {
        const c = (first + q * (per === 2 ? 2 : 1)) % 4, sx = c & 1 ? -1 : 1, sz = c & 2 ? -1 : 1;
        const x = sx > 0 ? m.x0 + 0.3 : m.x1 - 0.3, z = sz > 0 ? m.z0 + 0.3 : m.z1 - 0.3;
        const high = clamp(m.h * 0.36, 1.8, 2.6) * (0.85 + R() * 0.25), col = m.c.map((v) => v * 1.05);
        const la = Math.min((m.x1 - m.x0) * 0.45, 3 + R() * 3), lb = Math.min((m.z1 - m.z0) * 0.45, 2.2 + R() * 2.5);
        const start = R() < 0.75;
        stump(K, R, x, z, x + sx * la, z, at, high, 0.6, col);
        if (start) stump(K, R, x, z, x, z + sz * lb, at, high * 0.85, 0.58, col);
        left--;
      }
    }
    // Fallen floors and wall panels.
    for (let i = 0; i < slabs; i++) {
      const [x, z] = spot(-1.5), len = (1.0 + R() * 1.3) * k, wid = len * (0.6 + R() * 0.3), th = 0.28 + R() * 0.22;
      const y = at(x, z) + 0.15 + R() * 0.3, f = lying(x, y, z, 1.0);
      K.begin(y - 0.5, y + 0.5, R(), 1.6 - y);
      shard(K, R, f, [x, y, z], len, wid, th, 6, tone((1.0 + R() * 0.35) * burnt(x, z), 0.1), true);
    }
    // Loose blocks, thickest on the heap and thinning out around it.
    for (let i = 0; i < chunks; i++) {
      const out = i % 6 === 0;
      const [x, z] = spot(out ? SPILL - 0.5 : -0.5);
      const s = (out ? 0.1 + R() * R() * 0.28 : 0.2 + R() * R() * 0.6) * (0.6 + k * 0.4);
      const y = at(x, z) + s * 0.1, f = frame(x, y, z, R() * 6.283, (R() - 0.5) * 1.2, (R() - 0.5) * 1.2);
      K.begin(y - s, y + s, R(), 1.4 - y);
      shard(K, R, f, [x, y, z], s * 1.2, s * (0.7 + R() * 0.4), s * (0.5 + R() * 0.6), 5, tone((0.8 + R() * 0.6) * burnt(x, z), 0.2), false);
    }
    K.begin(-1, 0, 0.3, 1.8);
    for (let i = 0; i < chips; i++) {
      const [x, z] = spot(i % 7 === 0 ? 1.5 : -0.5);
      chip(K, R, x, at(x, z), z, 0.13 + R() * 0.24, tone((0.7 + R() * 0.7) * burnt(x, z), 0.2));
    }
    // Twisted girders.
    const iron = [0.1, 0.07, 0.05];
    for (let i = 0, n = Math.round(clamp(area / 45, 2, 9) * size); i < n; i++) {
      const [x, z] = spot(-2.5), a = R() * 6.283, L = (1.8 + R() * 2.2) * k, dx = Math.cos(a) * L, dz = Math.sin(a) * L;
      const p0 = [x - dx / 2, at(x - dx / 2, z - dz / 2) - 0.1, z - dz / 2];
      const p1 = [x, at(x, z) + 0.25 + R() * 0.4, z];
      const up = R() < 0.4 ? 0.5 + R() * 0.7 : 0.05;
      const p2 = [x + dx / 2 - dz * 0.2, at(x + dx / 2, z + dz / 2) + up, z + dz / 2 + dx * 0.2];
      K.begin(p0[1], p0[1] + 0.5, R(), 3 - p0[1]);
      beam(K, p0, p1, p2, 0.07 + R() * 0.06, iron);
    }

    const W = damage(0.62);
    fires.forEach((f, i) => {
      W.scar[i * 2].set(f[0], f[1], f[2], 1.3 * k);
      W.scar[i * 2 + 1].set(0, 1, 0, 2 + i * 2 + 0.5 + 0.01);
    });
    W.s.y = fires.length;
    const grp = new THREE.Group();
    grp.add(K.mesh(W, bind));

    if (P.sheet) {
      const n = Math.round(clamp((area / 22) * (0.4 + P.share * 1.5), 3, 30) * size);
      const S = new Kit(P.sheet, n * 72);
      const total = P.tones.reduce((a, t) => a + t.a, 0);
      for (let i = 0; i < n; i++) {
        let pick = R() * total, t = P.tones[0];
        for (const q of P.tones) if ((pick -= q.a) <= 0) { t = q; break; }
        const [x, z] = spot(i % 5 === 0 ? 1 : -1.5), len = (0.5 + R() * R() * 1.5) * k, wid = len * (0.45 + R() * 0.35);
        const y = at(x, z) + 0.18 + R() * 0.25, s = (1.0 + R() * 0.4) * burnt(x, z);
        S.begin(y - 0.4, y + 0.4, R(), 1.8 - y);
        panel(S, R, lying(x, y, z, 0.9), [x, y, z], len, wid, t.c.map((v) => v * s));
      }
      const m = S.mesh(W, bind);
      if (m) grp.add(m);
    }
    return { grp, W, fires, tall };
  }

  // ---------- breaking the model apart ----------

  /**
   * Cut a model's body into sections that can fall on their own. Each whole part
   * goes to the section holding its middle. Worked out once per model.
   */
  function sections(P, body) {
    if (P.cuts) return P.cuts;
    const cuts = (P.cuts = { list: [], mids: [] });
    // Seeds: the main masses that stand apart from one another.
    const mids = [], main = [];
    for (const m of P.masses) {
      const x = (m.x0 + m.x1) / 2, z = (m.z0 + m.z1) / 2;
      if (Math.min(m.x1 - m.x0, m.z1 - m.z0) < 3.5) continue;
      if (main.some((q) => x > q.x0 - 1 && x < q.x1 + 1 && z > q.z0 - 1 && z < q.z1 + 1)) continue;
      main.push(m); mids.push([x, z, m]);
      if (mids.length >= 4) break;
    }
    if (mids.length < 2) return cuts;
    cuts.mids = mids;
    const slots = mids.length + 1; // the last holds the foundation
    for (const o of body.children) {
      const A = o.geometry.attributes, p = A.position.array, n = A.position.count;
      const tag = A.bPart ? A.bPart.array : A.aux ? A.aux.array : null;
      if (!tag || o.geometry.index) continue;
      const owner = new Uint8Array(n), count = new Array(slots).fill(0);
      let i = 0;
      while (i < n) {
        const s = i, seed = tag[i * 4 + 2];
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y1 = -1e9;
        while (i < n && tag[i * 4 + 2] === seed) {
          const x = p[i * 3], z = p[i * 3 + 2];
          if (p[i * 3 + 1] > y1) y1 = p[i * 3 + 1];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
          i++;
        }
        const c = y1 < 1.1 ? slots - 1 : nearest(mids, (x0 + x1) / 2, (z0 + z1) / 2);
        owner.fill(c, s, i); count[c] += i - s;
      }
      if (count.some((c) => c === n)) { cuts.list.push({ whole: count.indexOf(n) }); continue; }
      const geos = count.map((c, q) => {
        if (!c) return null;
        const g = new THREE.BufferGeometry();
        for (const name in A) {
          const src = A[name], w = src.itemSize, out = new Float32Array(c * w);
          let at = 0;
          for (let v = 0; v < n; v++) if (owner[v] === q) { for (let e = 0; e < w; e++) out[at++] = src.array[v * w + e]; }
          g.setAttribute(name, new THREE.BufferAttribute(out, w));
        }
        g.boundingSphere = (o.geometry.boundingSphere || (o.geometry.computeBoundingSphere(), o.geometry.boundingSphere)).clone();
        return g;
      });
      cuts.list.push({ geos });
    }
    return cuts;
  }
  function nearest(mids, x, z) {
    let b = 0, bd = 1e9;
    mids.forEach((m, i) => {
      const q = m[2], ox = Math.max(q.x0 - x, 0, x - q.x1), oz = Math.max(q.z0 - z, 0, z - q.z1);
      const d = ox * ox + oz * oz + 0.01 * ((m[0] - x) ** 2 + (m[1] - z) ** 2);
      if (d < bd) (bd = d), (b = i);
    });
    return b;
  }

  /**
   * One solid block caves in from one end: its vertices are moved each frame of the
   * fall, on copies, so that the model other buildings share stays whole.
   */
  function buckle(body, P, a) {
    const dx = Math.cos(a), dz = Math.sin(a), ext = Math.abs(dx) * P.hx + Math.abs(dz) * P.hz, list = [];
    const lagAt = (x, z) => clamp(0.5 - ((x * dx + z * dz) / ext) * 0.6 + 0.12 * Math.sin(((z * dx - x * dz) / ext) * 5 + a), 0, 1);
    for (const o of body.children) {
      const src = o.geometry, A = src.attributes, p = A.position.array, n = A.position.count;
      const g = new THREE.BufferGeometry();
      for (const name in A) g.setAttribute(name, name === 'position' ? new THREE.BufferAttribute(p.slice(), 3).setUsage(THREE.DynamicDrawUsage) : new THREE.BufferAttribute(A[name].array.slice(), A[name].itemSize));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.hypot(P.hx, P.hz, P.top) + 4);
      const lag = new Float32Array(n);
      for (let i = 0; i < n; i++) lag[i] = lagAt(p[i * 3], p[i * 3 + 2]);
      o.geometry = g;
      list.push({ g, p, out: g.attributes.position, lag, n });
    }
    return { list, dx, dz, lagAt };
  }
  const give = (t, lag) => { const e = clamp(t * 1.7 - lag * 0.7, 0, 1); return e * e * (1.5 - 0.5 * e); };
  function bend(B, t) {
    for (const { p, out, lag, n } of B.list) {
      const q = out.array;
      for (let i = 0; i < n; i++) {
        const j = i * 3, y = p[j + 1];
        if (y <= 0.9) continue;
        const e = give(t, lag[i]);
        const up = y - 0.9, w = up < 2 ? up / 2 : 1;
        q[j + 1] = y - up * 0.6 * e - e * 1.5 * w;
        q[j] = p[j] + B.dx * up * 0.25 * e;
        q[j + 2] = p[j + 2] + B.dz * up * 0.25 * e;
      }
      out.needsUpdate = true;
    }
  }

  // ---------- life of a ruin ----------

  function endFall(r) {
    if (!r.obj) return;
    r.obj.removeFromParent();
    r.obj = null;
    if (r.bits) r.bits.dispose();
    if (r.bend) for (const b of r.bend.list) b.g.dispose();
    r.bend = null;
    r.parts = r.loose = null;
  }

  function drop(r) {
    endFall(r);
    r.grp.removeFromParent();
    for (const m of r.grp.children) m.geometry.dispose();
  }

  function retire(r, secs) { if (!r.out || secs < r.out) r.out = secs; }

  function clear() {
    for (const r of ruins) drop(r);
    ruins.length = 0;
    if (root) root.removeFromParent();
    root = null; game = null;
    for (const P of plans.values()) {
      if (!P || !P.cuts) continue;
      for (const c of P.cuts.list) for (const g of c.geos || []) if (g) g.dispose();
      P.cuts = null;
    }
  }

  /** Take over the view of a building that has just been destroyed. False leaves it to the caller. */
  function fall(three, g, v, terrain, effects, cam) {
    THREE = three;
    const obj = v.obj, pos = obj.position, scene = obj.parent;
    if (!scene || !obj.visible || !v.info || v.info.height < 1) return false;
    if (Math.hypot(pos.x - cam.x, pos.z - cam.z) > REACH) return false;
    const T = D.FPFrame ? D.FPFrame.TILE : 10;
    if (!(g.fx || []).some((e) => e.kill === 'building' && Math.abs(e.x * T - pos.x) < 0.5 && Math.abs(e.y * T - pos.z) < 0.5)) return false;
    // When a whole base goes up at once, only the first few fall in full.
    if (ruins.filter((r) => r.age < 0.5).length >= 3) return false;
    const body = obj.children.find((c) => c.name === 'body');
    if (v.site) D.FPSite.lend(v, true);
    const P = body && planOf(body);
    if (v.site) D.FPSite.lend(v, false);
    if (!P) return false;
    const t0 = performance.now();
    if (root && (game !== g || root.parent !== scene)) clear();
    if (!root) { root = new THREE.Group(); root.name = 'ruins'; scene.add(root); }
    game = g; fx = effects; eye = cam;

    const live = ruins.filter((r) => !r.out);
    if (ruins.length >= HARD) drop(ruins.splice(0, 1)[0]);
    if (live.length >= KEEP) retire(live[0], 2);
    for (const r of ruins) if (Math.abs(r.x - pos.x) < r.hx + P.hx - 0.5 && Math.abs(r.z - pos.z) < r.hz + P.hz - 0.5) retire(r, 1);

    const worn = body.children.find((c) => c.worn);
    const built = v.site ? v.site.built : clamp(obj.scale.y, 0.1, 1);
    const ground = (x, z) => terrain.heightAt(x, z);
    const near = g.buildings.filter((b) => Math.abs((b.tileX + b.tileW / 2) * T - pos.x) < 40 && Math.abs((b.tileY + b.tileH / 2) * T - pos.z) < 40);
    const H = heap(P, pos.x, pos.y, pos.z, ground, v.id * 7 + 3, worn && worn.onBeforeRender, 0.35 + built * 0.65,
      (x, z) => near.some((b) => b.type !== 'concrete' && x > b.tileX * T - 0.5 && x < (b.tileX + b.tileW) * T + 0.5 && z > b.tileY * T - 0.5 && z < (b.tileY + b.tileH) * T + 0.5));
    if (worn) worn.worn.s.x = Math.max(worn.worn.s.x, 0.9);
    const R = rng(v.id + 11);
    const r = {
      x: pos.x, y: pos.y, z: pos.z, hx: P.hx, hz: P.hz, top: P.top * built, obj, bits: v.site ? D.FPSite.release(v) : v.rubble, grp: H.grp, W: H.W, fires: H.fires,
      age: 0, left: LIFE, out: 0, sink: 0, emit: 0, puff: 0, dur: 1.6 + Math.min(P.top, 14) * 0.04,
      depth: H.tall + 4.5, parts: [], loose: [], shadow: true, ground, checked: -1, under: new Set(near.map((b) => b.id)),
    };
    H.grp.position.set(pos.x, pos.y - r.depth, pos.z);
    root.add(H.grp);

    // Lights go out with the blast.
    obj.traverse((o) => { if (o.isMesh && o.material.isMeshBasicMaterial) o.visible = false; });
    const lean = R() * 6.283;
    const piece = (holder, x, z, delay, tilt) => {
      const a = Math.hypot(x, z) > 1.5 ? Math.atan2(z, x) + (R() - 0.5) * 1.6 : lean;
      r.parts.push({ holder, x, z, delay, tilt, dx: Math.cos(a), dz: Math.sin(a) });
    };
    const cuts = built >= 1 ? sections(P, body) : { mids: [] };
    const holders = [];
    if (cuts.mids.length > 1) {
      for (let i = 0; i <= cuts.mids.length; i++) { const h = new THREE.Group(); h.matrixAutoUpdate = false; obj.add(h); holders.push(h); }
      const meshes = body.children.slice();
      let ci = 0;
      for (const o of meshes) {
        const A = o.geometry.attributes;
        const cut = (A.bPart || A.aux) && !o.geometry.index ? cuts.list[ci++] : null;
        if (!cut) { holders[0].add(o); continue; }
        if (cut.whole != null) { holders[cut.whole].add(o); continue; }
        cut.geos.forEach((geo, q) => {
          if (!geo) return;
          const m = new THREE.Mesh(geo, o.material);
          m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow;
          if (o.worn) (m.worn = o.worn), (m.onBeforeRender = o.onBeforeRender);
          holders[q].add(m);
        });
        body.remove(o);
      }
      cuts.mids.forEach((m, i) => piece(holders[i], m[0], m[1], i === 0 ? 0.05 : 0.1 + R() * 0.4, 0.2 + R() * 0.16));
      piece(holders[cuts.mids.length], 0, 0, 0.1, 0);
    } else {
      const h = new THREE.Group(); h.matrixAutoUpdate = false; obj.add(h); h.add(body); holders.push(h);
      piece(h, 0, 0, 0.08, 0.16 + R() * 0.1);
      if (built >= 1 && P.hx + P.hz > 12 && Math.hypot(pos.x - cam.x, pos.z - cam.z) < 200) {
        r.bend = buckle(body, P, lean);
        r.parts[0].tilt *= 0.5;
      }
    }
    for (const c of obj.children.slice()) {
      if (holders.includes(c) || c === body) continue;
      if (c.name === 'mover' || c.name === 'turret') {
        // Machinery rides down on whatever carried it, toppling as it goes.
        const a = R() * 6.283;
        const l = { c, p: c.position.clone(), rx: c.rotation.x, rz: c.rotation.z, dx: Math.cos(a), dz: Math.sin(a), lag: r.bend ? r.bend.lagAt(c.position.x, c.position.z) : -1 };
        r.loose.push(l);
        holders[r.parts.length > 1 ? nearest(cuts.mids, c.position.x, c.position.z) : 0].add(c);
      } else holders[0].add(c);
    }
    ruins.push(r);
    if (fx && fx.collapse) fx.collapse(r.x, r.y, r.z, r.hx, r.hz, r.top, r.dur);
    spawnMs += performance.now() - t0; spawned++;
    return true;
  }

  let M4 = null, Q = null, AX = null, S3 = null, P3 = null;
  function crumble(r) {
    if (!M4) (M4 = new THREE.Matrix4()), (Q = new THREE.Quaternion()), (AX = new THREE.Vector3()), (S3 = new THREE.Vector3()), (P3 = new THREE.Vector3());
    let going = false;
    if (r.bend) bend(r.bend, clamp((r.age - 0.05) / (r.dur * 0.9), 0, 1));
    for (const s of r.parts) {
      const t = clamp((r.age - s.delay) / r.dur, 0, 1);
      if (t < 1) going = true;
      // Gives way slowly, then gathers speed.
      const e = r.bend ? t * t : t * (0.25 + 0.75 * t);
      const shudder = r.age < 0.5 ? Math.sin(r.age * 55 + s.delay * 20) * 0.05 * (1 - r.age * 2) : 0;
      const squash = 1 - 0.45 * e, spread = 1 + 0.08 * e;
      const down = e * (r.top * 0.62 + 3 + Math.max(r.hx, r.hz) * s.tilt);
      Q.setFromAxisAngle(AX.set(s.dz, 0, -s.dx), s.tilt * smooth(0, 0.8, t));
      // Turn about the foot of the section.
      s.holder.matrix.compose(P3.set(s.x + shudder + s.dx * e * 0.8, -down, s.z + s.dz * e * 0.8), Q, S3.set(spread, squash, spread)).multiply(M4.makeTranslation(-s.x, 0, -s.z));
      s.holder.matrixWorldNeedsUpdate = true;
    }
    for (const l of r.loose) {
      const k = smooth(0.1, 1.2, r.age);
      l.c.position.copy(l.p);
      if (l.lag >= 0) {
        const e = give(clamp((r.age - 0.05) / (r.dur * 0.9), 0, 1), l.lag), up = Math.max(0, l.p.y - 0.9);
        l.c.position.set(l.p.x + r.bend.dx * up * 0.25 * e, l.p.y - up * 0.6 * e - e * 1.5 * Math.min(1, up / 2), l.p.z + r.bend.dz * up * 0.25 * e);
      }
      l.c.rotation.x = l.rx + l.dz * k * 0.6;
      l.c.rotation.z = l.rz - l.dx * k * 0.6;
    }
    if (!going) endFall(r);
  }

  function update(dt) {
    if (!ruins.length) return;
    const list = game.buildings;
    const stamp = list.length * 100003 + (list.length ? list[list.length - 1].id : 0);
    const T = D.FPFrame ? D.FPFrame.TILE : 10;
    for (let i = ruins.length - 1; i >= 0; i--) {
      const r = ruins[i];
      r.age += dt;
      // Something new going up here clears the site.
      if (r.checked !== stamp) {
        r.checked = stamp;
        for (const b of list) {
          if (r.under.has(b.id)) continue;
          const bx = (b.tileX + b.tileW / 2) * T, bz = (b.tileY + b.tileH / 2) * T;
          if (Math.abs(bx - r.x) < (b.tileW * T) / 2 + r.hx - 0.5 && Math.abs(bz - r.z) < (b.tileH * T) / 2 + r.hz - 0.5) { retire(r, 0.5); break; }
        }
      }
      if ((r.left -= dt) < 4) retire(r, 4);
      if (r.out) r.sink += dt / r.out;
      if (r.sink >= 1) { drop(r); ruins.splice(i, 1); continue; }
      if (r.obj) {
        if (r.out) endFall(r); else crumble(r);
      }
      const up = smooth(0.25, r.dur + 0.3, r.age);
      r.grp.position.y = r.y - (1 - up) * (r.depth - 2.5) - r.sink * r.sink * (r.depth + 1);
      r.grp.visible = up > 0;
      const dist = Math.hypot(r.x - eye.x, r.z - eye.z);
      if (dist > 480) r.grp.visible = false;
      const sh = dist < 160;
      if (sh !== r.shadow) { r.shadow = sh; r.grp.traverse((o) => { if (o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow = sh; }); }
      r.W.s.w = (r.W.s.w + dt) % 600;
      // Embers die down with the fire.
      r.W.s.x = 0.75 - 0.35 * smooth(8, 40, r.age);
      if (!fx || r.out || dist > 300 || r.age < 1.2) continue;
      if ((r.emit -= dt) > 0) continue;
      const heat = 1 - smooth(4, 50, r.age);
      r.emit = (dist < 140 ? 0.24 : 0.45) + (1 - heat) * 0.35;
      if (r.age > 70) continue;
      // One main column; lesser fires burn out sooner.
      r.puff = (r.puff + 1) % 4;
      const side = r.puff === 3 && r.age < 22 && r.fires.length > 1 ? 1 + (Math.floor(r.age) % (r.fires.length - 1)) : 0;
      const f = r.fires[side];
      const k = side ? 0.55 : 0.3 + heat * 0.5;
      fx.burn(r.x + f[0], r.y + f[1] + 0.3, r.z + f[2], k);
    }
  }

  D.FPRuins = {
    KEEP, update, clear,
    fall(...a) {
      try { return fall(...a); } catch (e) { console.warn('ruin skipped', e); return false; }
    },
    stats: () => ({ count: ruins.length, spawnMs: spawned ? spawnMs / spawned : 0, list: ruins }),
    /** The makings of a ruin, lent to the command view's own (cmdruins.js). */
    kit(three) {
      THREE = three;
      return { N, rng, planOf, Kit, frame, shard, chip, beam, panel, damage };
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
