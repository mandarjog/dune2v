/* global Dune2 */
/**
 * What becomes of a destroyed building in the tank view: it breaks into chunks that
 * topple and fall one after another, and a low heap of broken slabs, wall stumps,
 * bent joists and torn sheet is left smouldering where it stood. Presentation only;
 * nothing here blocks movement. The pieces wear the building's own materials.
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
    const P = plan(body);
    plans.set(key, P);
    return P;
  }
  function plan(body) {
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
    if (!slab && !stone) return null;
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

  function damage(hurt) {
    const v4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
    return { s: new THREE.Vector4(hurt, 0, 0, 0), num: new THREE.Vector4(), mark: v4(12), scar: v4(32) };
  }

  // ---------- the tank view's own rubble ----------

  /** Turn and carry what was laid since vertex `s` in a piece's own frame into the heap's. */
  function place(K, s, M) {
    const p = K.p, n = K.nr;
    for (let i = s; i < K.n; i++) {
      const j = i * 3, x = p[j], y = p[j + 1], z = p[j + 2], a = n[j], c = n[j + 1], d = n[j + 2];
      p[j] = M[9] + M[0] * x + M[3] * y + M[6] * z; p[j + 1] = M[10] + M[1] * x + M[4] * y + M[7] * z; p[j + 2] = M[11] + M[2] * x + M[5] * y + M[8] * z;
      n[j] = M[0] * a + M[3] * c + M[6] * d; n[j + 1] = M[1] * a + M[4] * c + M[7] * d; n[j + 2] = M[2] * a + M[5] * c + M[8] * d;
      K.part[i * 4] += M[10]; K.part[i * 4 + 1] += M[10]; K.part[i * 4 + 3] -= M[10];
    }
  }
  /** Axes and origin of a piece, as frame() lays them. */
  function basis(x, y, z, yaw, pitch, roll) {
    const f = frame(0, 0, 0, yaw, pitch, roll);
    return [...f(1, 0, 0), ...f(0, 1, 0), ...f(0, 0, 1), x, y, z];
  }
  /** A triangle with its own normals and texture coordinates. */
  function vert3(K, a, b, c, na, nb, nc, ua, ub, uc, col, ka, kb, kc) {
    if (K.n + 3 > K.cap) return;
    for (let i = 0; i < 3; i++) {
      const q = i === 0 ? a : i === 1 ? b : c, N3 = i === 0 ? na : i === 1 ? nb : nc, u = i === 0 ? ua : i === 1 ? ub : uc, k = i === 0 ? ka : i === 1 ? kb : kc;
      const n = K.n++, j = n * 3, m = n * 4;
      K.p[j] = q[0]; K.p[j + 1] = q[1]; K.p[j + 2] = q[2];
      K.nr[j] = N3[0]; K.nr[j + 1] = N3[1]; K.nr[j + 2] = N3[2];
      K.c[j] = col[0] * k; K.c[j + 1] = col[1] * k; K.c[j + 2] = col[2] * k;
      K.uv[n * 2] = u[0] * K.sc + K.seed * 3.1; K.uv[n * 2 + 1] = u[1] * K.sc + K.seed * 1.7;
      K.part[m] = K.y0; K.part[m + 1] = K.y1; K.part[m + 2] = K.seed; K.part[m + 3] = K.lift;
      K.box[m] = q[0] - K.bx; K.box[m + 1] = q[2] - K.bz; K.box[m + 2] = K.bw; K.box[m + 3] = K.bd;
    }
  }
  const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const IRON = [0.075, 0.045, 0.03];

  /** A thin bar along a path, three-sided. */
  function rod(K, pts, r, col) {
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], o = pts[i];
      const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const s = norm(Math.abs(d[1]) < 0.9 ? [-d[2], 0, d[0]] : [1, 0, 0]);
      const u = [d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0]];
      const ring = [0, 2.094, 4.189].map((t) => { const c = Math.cos(t) * r, e = Math.sin(t) * r; return [o[0] + s[0] * c + u[0] * e, o[1] + s[1] * c + u[1] * e, o[2] + s[2] * c + u[2] * e]; });
      if (prev) {
        const q = pts[i - 1], mid = [(q[0] + o[0]) / 2, (q[1] + o[1]) / 2, (q[2] + o[2]) / 2];
        for (let k = 0; k < 3; k++) K.quad(prev[k], prev[(k + 1) % 3], ring[(k + 1) % 3], ring[k], col, mid, 1, 1);
      }
      prev = ring;
    }
  }

  /** A rolled steel joist, bent along a path: two flanges and a web. */
  function joist(K, pts, h, w, col, twist) {
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], o = pts[i];
      const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      let s = norm(Math.abs(d[1]) < 0.95 ? [-d[2], 0, d[0]] : [1, 0, 0]);
      let u = [d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0]];
      const t = twist + i * 0.18, c = Math.cos(t), e = Math.sin(t);
      const s2 = [s[0] * c + u[0] * e, s[1] * c + u[1] * e, s[2] * c + u[2] * e], u2 = [u[0] * c - s[0] * e, u[1] * c - s[1] * e, u[2] * c - s[2] * e];
      const at = (x, y) => [o[0] + s2[0] * x + u2[0] * y, o[1] + s2[1] * x + u2[1] * y, o[2] + s2[2] * x + u2[2] * y];
      const f = h * 0.16;
      const boxes = [[w, h - f, h], [w, -h, -h + f], [w * 0.18, -h + f, h - f]].map(([hw, y0, y1]) => ({ r: [at(-hw, y0), at(hw, y0), at(hw, y1), at(-hw, y1)], m: at(0, (y0 + y1) / 2) }));
      if (prev) boxes.forEach((B, k) => {
        const A = prev[k], mid = [(A.m[0] + B.m[0]) / 2, (A.m[1] + B.m[1]) / 2, (A.m[2] + B.m[2]) / 2];
        for (let q = 0; q < 4; q++) if (k < 2 || q & 1) K.quad(A.r[q], A.r[(q + 1) % 4], B.r[(q + 1) % 4], B.r[q], col, mid, k < 2 ? 1 : 0.7, k < 2 ? 1 : 0.7);
      });
      if (i === pts.length - 1) for (let k = 0; k < 2; k++) K.quad(boxes[k].r[0], boxes[k].r[1], boxes[k].r[2], boxes[k].r[3], col, pts[i - 1], 0.8, 0.8);
      prev = boxes;
    }
  }

  /**
   * A broken piece of cast concrete in its own frame, lying in x-z: flat cast faces,
   * one or two straight cast edges and the rest torn, with a rough fracture through
   * its thickness. `fine` adds chipped arrises and bared reinforcement.
   */
  function slabPiece(K, R, len, wid, th, col, raw, fine, bars) {
    const s0 = K.n;
    // Corners of the outline: a rectangle with corners broken off.
    const cs = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const keep = Math.floor(R() * 4), keep2 = R() < 0.6;
    const C = cs.map(([a, b], i) => {
      const cast = i === keep || i === (keep + 1) % 4 || (keep2 && i === (keep + 2) % 4);
      const k = cast ? 0.92 + R() * 0.08 : 0.45 + R() * 0.5;
      return [a * len * (cast ? 1 : k + R() * 0.2), b * wid * (cast ? 1 : 0.5 + R() * 0.55)];
    });
    const O = [], torn = [];
    for (let i = 0; i < 4; i++) {
      const a = C[i], b = C[(i + 1) % 4], cast = i === keep || (keep2 && i === (keep + 1) % 4);
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = cast ? 1 : fine ? clamp(Math.round(L / 0.55), 2, 4) : 2;
      const nx = (b[1] - a[1]) / L, nz = -(b[0] - a[0]) / L;
      let off = 0;
      for (let q = 0; q < n; q++) {
        const t = q / n;
        if (q) off = clamp(off + (R() - 0.5) * L * (fine ? 0.3 : 0.35), -L * 0.18, L * 0.15);
        O.push([a[0] + (b[0] - a[0]) * t + nx * off, a[1] + (b[1] - a[1]) * t + nz * off]); torn.push(!cast);
      }
    }
    let mx = 0, mz = 0;
    for (const o of O) (mx += o[0] / O.length), (mz += o[1] / O.length);
    const n = O.length, h = th / 2, o3 = [mx, 0, mz];
    const T = [], B = [], Md = [];
    for (let i = 0; i < n; i++) {
      const [x, z] = O[i], dx = x - mx, dz = z - mz, rough = torn[i] || torn[(i + n - 1) % n];
      const r = Math.hypot(dx, dz) || 1;
      const inT = rough ? (fine ? 0.02 + R() * 0.16 : R() * 0.1) / r : fine ? 0.03 / r : 0;
      const inB = rough ? (R() - 0.3) * 0.18 / r : 0, outM = rough ? (R() - 0.35) * 0.22 / r : 0;
      T.push([x - dx * inT, h, z - dz * inT]);
      B.push([x - dx * inB, -h, z - dz * inB]);
      Md.push([x + dx * outM, (R() - 0.4) * th * 0.5, z + dz * outM]);
    }
    const ct = [mx, h, mz], cb = [mx, -h, mz];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      K.tri(ct, T[i], T[j], col, o3);
      if (fine) K.tri(cb, B[i], B[j], col, o3, 0.55, 0.55, 0.55);
      const c = torn[i] ? raw : col, k = torn[i] ? 0.8 + R() * 0.35 : 0.95;
      if (fine && torn[i]) {
        K.quad(Md[i], Md[j], T[j], T[i], c, o3, 0.9 * k, 1.08 * k);
        K.quad(B[i], B[j], Md[j], Md[i], c, o3, 0.55 * k, 0.9 * k);
      } else if (fine) {
        const e0 = [O[i][0], h - 0.035, O[i][1]], e1 = [O[j][0], h - 0.035, O[j][1]];
        K.quad(e0, e1, T[j], T[i], raw, o3, 1.05, 1.1);
        K.quad(B[i], B[j], e1, e0, c, o3, 0.6, 1);
      } else K.quad(B[i], B[j], T[j], T[i], c, o3, 0.5 * k, k);
    }
    // Reinforcement left bare where the concrete broke away.
    for (let q = 0; q < bars; q++) {
      let i = Math.floor(R() * n);
      for (let t = 0; t < n && !torn[i]; t++) i = (i + 1) % n;
      if (!torn[i]) break;
      const j = (i + 1) % n, ex = O[j][0] - O[i][0], ez = O[j][1] - O[i][1], L = Math.hypot(ex, ez) || 1;
      let nx = ex / L, nz = 0;
      // Bars run square to the cast edges.
      if (Math.abs(ex) > Math.abs(ez)) (nx = 0), (nz = Math.sign((O[i][1] + O[j][1]) / 2 - mz) || 1); else nx = Math.sign((O[i][0] + O[j][0]) / 2 - mx) || 1;
      for (let b = 0; b < 3; b++) {
        const t = (b + 0.5) / 3, x = O[i][0] + ex * t, z = O[i][1] + ez * t, l = 0.25 + R() * 0.5, droop = (R() - 0.7) * 0.5;
        rod(K, [[x - nx * 0.3, 0, z - nz * 0.3], [x + nx * l * 0.5, droop * 0.2, z + nz * l * 0.5], [x + nx * l + (R() - 0.5) * 0.15, droop, z + nz * l + (R() - 0.5) * 0.15]], 0.022, IRON);
      }
    }
    return s0;
  }

  /** A lump of broken masonry: a block with its corners knocked off. */
  function lump(K, R, x, y, z, s, col) {
    const M = basis(x, y, z, R() * 6.283, (R() - 0.5) * 1.4, (R() - 0.5) * 1.4);
    const a = s * (0.8 + R() * 0.6), b = s * (0.45 + R() * 0.4), c = s * (0.6 + R() * 0.5);
    const s0 = K.n, o = [0, 0, 0];
    const cut = 0.3 + R() * 0.6;
    const P = [[-a, -b, -c], [a, -b, -c], [a, -b, c], [-a, -b, c]];
    const Q = [[-a * 0.95, b, -c * 0.95], [a * (1 - cut), b * (0.7 + R() * 0.3), -c * 0.9], [a * (0.6 + R() * 0.4), b * (0.5 + R() * 0.5), c * (1 - cut * 0.6)], [-a * (0.7 + R() * 0.3), b, c * 0.9]];
    K.quad(Q[0], Q[1], Q[2], Q[3], col, o, 1.08, 1.08);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, k = 0.85 + R() * 0.25; K.quad(P[i], P[j], Q[j], Q[i], col, o, 0.45 * k, k); }
    place(K, s0, M);
  }

  /** Torn cladding, creased and curled, with the ribs it was rolled with. */
  function sheetPiece(K, R, len, wid, col, curl) {
    const s0 = K.n, nu = 5, nv = 3;
    const fold = (R() - 0.5) * 1.2, bendA = (R() - 0.5) * 1.3, tw = (R() - 0.5) * 0.5, ph = R() * 6;
    const G = [], U = [];
    const edge0 = [], edge1 = [];
    for (let j = 0; j <= nv; j++) { edge0.push(R() * 0.35 * (R() < 0.6 ? 1 : 0)); edge1.push(R() * 0.4); }
    for (let i = 0; i <= nu; i++) {
      const row = [], ur = [];
      for (let j = 0; j <= nv; j++) {
        const v = (j / nv) * 2 - 1, u = -1 + edge0[j] + ((2 - edge0[j] - edge1[j]) * i) / nu;
        const X = u * len, Z = v * wid;
        let Y = Math.max(0, u - fold) * bendA * len * 0.7 + tw * u * v * wid + Math.sin(u * 3 + v * 2 + ph) * 0.06;
        if (curl) Y += curl * v * v * wid;
        row.push([X - Math.max(0, u - fold) * Math.abs(bendA) * len * 0.15, Y, Z]); ur.push([Z, X]);
      }
      G.push(row); U.push(ur);
    }
    const Nn = G.map((row, i) => row.map((p, j) => {
      const a = G[Math.max(0, i - 1)][j], b = G[Math.min(nu, i + 1)][j], c = row[Math.max(0, j - 1)], d = row[Math.min(nv, j + 1)];
      const A = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], B = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
      return norm([B[1] * A[2] - B[2] * A[1], B[2] * A[0] - B[0] * A[2], B[0] * A[1] - B[1] * A[0]]);
    }));
    const neg = (n) => [-n[0], -n[1], -n[2]];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const q = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]];
      const P = q.map(([a, b]) => G[a][b]), N4 = q.map(([a, b]) => Nn[a][b]), W = q.map(([a, b]) => U[a][b]);
      vert3(K, P[0], P[1], P[2], N4[0], N4[1], N4[2], W[0], W[1], W[2], col, 1, 1, 1);
      vert3(K, P[0], P[2], P[3], N4[0], N4[2], N4[3], W[0], W[2], W[3], col, 1, 1, 1);
      vert3(K, P[0], P[2], P[1], neg(N4[0]), neg(N4[2]), neg(N4[1]), W[0], W[2], W[1], col, 0.75, 0.75, 0.75);
      vert3(K, P[0], P[3], P[2], neg(N4[0]), neg(N4[3]), neg(N4[2]), W[0], W[3], W[2], col, 0.75, 0.75, 0.75);
    }
    return s0;
  }

  /**
   * What still stands of a wall: flat cast faces with their formwork, a torn and
   * stepped head, bared bars, and now and then the jamb and sill of a window.
   */
  function remnant(K, R, x0, z0, x1, z1, floor, high, th, col, raw) {
    const L = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / L, dz = (z1 - z0) / L;
    const y = floor(x0, z0) - 0.35;
    let low = y;
    for (let t = 0; t <= L; t += L / 6) low = Math.min(low, floor(x0 + dx * t, z0 + dz * t));
    const base = low - 1.0, seed = R();
    // Laid out in the wall's own frame so its faces take the cast-concrete formwork.
    const M = [dx, 0, dz, 0, 1, 0, -dz, 0, dx, x0, 0, z0];
    const s0 = K.n;
    const prof = [];
    let t = 0, h = high;
    const win = L > 3.2 && high > 2 && R() < 0.7 ? { a: 0.9 + R() * 0.6, w: 1.0 + R() * 0.4, sill: 0.9 + R() * 0.3 } : null;
    prof.push([0, h]);
    while (t < L) {
      if (win && t < win.a && t + 0.5 >= win.a) {
        prof.push([win.a, Math.max(h, win.sill + 0.9)]);
        prof.push([win.a, win.sill]); prof.push([win.a + win.w, win.sill]);
        t = win.a + win.w; h = win.sill + 0.3 + R() * 0.8; prof.push([t, h]);
        continue;
      }
      const w = 0.18 + R() * 0.45, r = R();
      t = Math.min(L, t + w);
      if (r < 0.3) { prof.push([t, h]); h = clamp(h - (0.25 + R() * 0.5) * (high / 2.4), 0.5, high * 1.1); prof.push([t + 0.03, h]); t += 0.03; }
      else { h = clamp(h + (r < 0.5 ? R() * 0.3 : -R() * 0.4) * (high / 2.4), 0.5, high * 1.1); prof.push([t, h]); }
      if (t >= L) break;
    }
    const hz = th / 2;
    // Faces: boxed so the formwork and its tie holes show.
    K.begin(y - 0.6, y + high + 1.2, seed, 1.6 - y, L / 2, 0, Math.max(1.3, L / 2 + 0.4), 1.3);
    for (let i = 0; i < prof.length - 1; i++) {
      const [ua, ha] = prof[i], [ub, hb] = prof[i + 1];
      if (ub - ua < 1e-3) continue;
      for (const sd of [1, -1]) K.quad([ua, base, sd * hz], [ub, base, sd * hz], [ub, y + hb, sd * hz], [ua, y + ha, sd * hz], col, [(ua + ub) / 2, y, 0], 0.55, 1.02);
    }
    // Rain ran off a head long since gone: no fresh streaks from the break.
    for (let i = s0; i < K.n; i++) K.plan[i * 4 + 3] = y + high + 9;
    K.begin(y - 0.6, y + high + 1.2, seed, 2.5 - y);
    let mid = null;
    const head = prof.map(([u, hh], i) => [u + (i && i < prof.length - 1 ? (R() - 0.5) * 0.1 : 0), y + hh + (R() - 0.45) * 0.16, (R() - 0.5) * hz]);
    for (let i = 0; i < prof.length - 1; i++) {
      const [ua, ha] = prof[i], [ub, hb] = prof[i + 1], k = 0.85 + R() * 0.3;
      // Outward from the head, whichever way it runs.
      const ex = ub - ua, ey = hb - ha, l = Math.hypot(ex, ey) || 1;
      mid = [(ua + ub) / 2 + (ey / l) * 0.5, y + (ha + hb) / 2 - (ex / l) * 0.5, 0];
      const A = [ua, y + ha, hz], B = [ub, y + hb, hz], C = [ub, y + hb, -hz], Dd = [ua, y + ha, -hz];
      K.quad(A, B, head[i + 1], head[i], raw, mid, k, k * 1.05);
      K.quad(head[i], head[i + 1], C, Dd, raw, mid, k * 0.95, k * 0.9);
    }
    const e = prof[prof.length - 1];
    K.quad([0, base, hz], [0, base, -hz], [0, y + prof[0][1], -hz], [0, y + prof[0][1], hz], col, [1, y, 0], 0.55, 1);
    K.quad([e[0], base, hz], [e[0], base, -hz], [e[0], y + e[1], -hz], [e[0], y + e[1], hz], raw, [e[0] - 1, y, 0], 0.55, 1);
    // Upright bars, and a few lying across them.
    for (let u = 0.25; u < L - 0.1; u += 0.3 + R() * 0.35) {
      if (R() < 0.45) continue;
      let hh = prof[0][1];
      for (let i = 0; i < prof.length - 1; i++) if (u >= prof[i][0] && u <= prof[i + 1][0]) { hh = Math.min(prof[i][1], prof[i + 1][1]); break; }
      const l = 0.25 + R() * 0.55, bx = (R() - 0.5) * 0.5, bz = (R() - 0.5) * 0.6, top = y + hh;
      rod(K, [[u, top - 0.3, 0.05], [u, top + l * 0.5, 0.05], [u + bx, top + l, bz]], 0.024, IRON);
      if (R() < 0.3) rod(K, [[u - 0.4, top + 0.15, 0.08], [u + 0.3, top + 0.17, 0.08], [u + 0.6, top + 0.02, 0.2]], 0.02, IRON);
    }
    place(K, s0, M);
  }

  /**
   * Recognisable pieces of the building itself, torn from the heads and corners of
   * its masses, to lie in the heap. Worked out once per model.
   */
  function salvage(P, body) {
    return P.salvage || (P.salvage = finish(salvaging(P, body)));
  }
  function finish(job) {
    let s;
    do s = job.next(); while (!s.done);
    return s.value;
  }
  function* salvaging(P, body) {
    const out = [];
    const R = rng(Math.round(P.hx * 17 + P.top * 29));
    const ms = P.masses.filter((m) => m.boxed && m.kind === 0 && Math.min(m.x1 - m.x0, m.z1 - m.z0) > 3 && m.h > 3.2).slice(0, 3);
    if (!ms.length) return out;
    const srcs = body.children.filter((o) => o.visible && !o.geometry.index && (o.material === P.stone || o.material === P.sheet));
    const count = P.hx + P.hz > 12 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const m = ms[i % ms.length], w = m.x1 - m.x0, d = m.z1 - m.z0;
      const half = clamp(Math.max(w, d) * 0.2, 1.3, 2.4), tallH = clamp(m.h * 0.3, 1.6, 2.6), deep = 0.45;
      // A stretch of one face, taken from its head or part way down.
      const side = Math.floor(R() * 4), alongX = side < 2, sg = side & 1 ? -1 : 1;
      const L = alongX ? w : d, t = (R() - 0.5) * Math.max(0, L - half * 2);
      const cx = alongX ? (m.x0 + m.x1) / 2 + t : sg > 0 ? m.x1 : m.x0, cz = alongX ? (sg > 0 ? m.z1 : m.z0) : (m.z0 + m.z1) / 2 + t;
      const top = m.h * (0.55 + R() * 0.4), bot = Math.max(1.2, Math.min(top, m.h) - tallH);
      const nx = alongX ? 0 : sg, nz = alongX ? sg : 0, tx = nz, tz = -nx;
      // Into the piece's frame: u along the face, v up it, w out of it.
      const loc = (x, y, z) => [(x - cx) * tx + (z - cz) * tz, y - (bot + top) / 2, (x - cx) * nx + (z - cz) * nz];
      const hh = (top - bot) / 2, ph = R() * 9, sl = (R() - 0.5) * 0.8, sr = (R() - 0.5) * 0.8;
      const planes = [
        (q) => half + sl * q[1] - q[0] + 0.25 * tri1(q[1] * 0.9 + ph),
        (q) => half + sr * q[1] + q[0] + 0.25 * tri1(q[1] * 0.8 + ph + 3),
        (q) => hh + q[1] + 0.3 * tri1(q[0] * 0.6 + ph + 1) + 0.12 * tri1(q[0] * 1.9),
        (q) => hh - q[1] + 0.3 * tri1(q[0] * 0.7 + ph + 2),
        (q) => deep + q[2], (q) => 1.2 - q[2],
      ];
      const piece = { half, hh, deep, sl, sr, c: m.c, parts: [] };
      for (const o of srcs) {
        const A = o.geometry.attributes, p = A.position.array, n = A.normal.array, uv = A.uv.array, c = A.color.array;
        const N = Math.min(A.position.count, o.geometry.drawRange.count), buf = [];
        const V = (v) => { const q = loc(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]); const a = n[v * 3], b = n[v * 3 + 2]; return [q[0], q[1], q[2], a * tx + b * tz, n[v * 3 + 1], a * nx + b * nz, uv[v * 2], uv[v * 2 + 1], c[v * 3], c[v * 3 + 1], c[v * 3 + 2]]; };
        const reach = half + 2.5;
        for (let v = 0; v + 2 < N; v += 3) {
          if (v % 6000 === 5997) yield;
          const j = v * 3;
          if ((p[j] < cx - reach && p[j + 3] < cx - reach && p[j + 6] < cx - reach) || (p[j] > cx + reach && p[j + 3] > cx + reach && p[j + 6] > cx + reach)) continue;
          if ((p[j + 2] < cz - reach && p[j + 5] < cz - reach && p[j + 8] < cz - reach) || (p[j + 2] > cz + reach && p[j + 5] > cz + reach && p[j + 8] > cz + reach)) continue;
          if ((p[j + 1] < bot - 0.6 && p[j + 4] < bot - 0.6 && p[j + 7] < bot - 0.6) || (p[j + 1] > top + 0.6 && p[j + 4] > top + 0.6 && p[j + 7] > top + 0.6)) continue;
          let poly = [V(v), V(v + 1), V(v + 2)];
          for (const f of planes) {
            const ds = poly.map(f);
            if (ds[0] >= 0 && ds[1] >= 0 && ds[2] >= 0 && (poly.length === 3 || ds.every((x) => x >= 0))) continue;
            const nx2 = [];
            for (let a = 0; a < poly.length; a++) {
              const b = (a + 1) % poly.length;
              if (ds[a] >= 0) nx2.push(poly[a]);
              if ((ds[a] >= 0) !== (ds[b] >= 0)) { const k = ds[a] / (ds[a] - ds[b]); nx2.push(poly[a].map((x, e) => x + (poly[b][e] - x) * k)); }
            }
            poly = nx2;
            if (poly.length < 3) break;
          }
          for (let a = 1; a < poly.length - 1; a++) for (const q of [poly[0], poly[a], poly[a + 1]]) for (let e = 0; e < 11; e++) buf.push(q[e]);
        }
        if (buf.length) piece.parts.push({ stone: o.material === P.stone, a: new Float32Array(buf) });
      }
      if (piece.parts.reduce((s, q) => s + q.a.length / 33, 0) > 6) out.push(piece);
      yield;
    }
    return out;
  }

  /** Lay a salvaged piece into the kits. */
  function lay(piece, K, S, M, shade, raw) {
    for (const { stone, a } of piece.parts) {
      const T = stone ? K : S;
      if (!T) continue;
      const n = a.length / 11;
      if (T.n + n > T.cap) continue;
      const s0 = T.n;
      T.begin(-0.4, 0.4, 0.4, 2.6, 0, 0, stone ? 0 : 20, stone ? 0 : 20);
      for (let i = 0; i < n; i++) {
        const o = i * 11, v = T.n++, j = v * 3, m = v * 4;
        T.p[j] = a[o]; T.p[j + 1] = a[o + 1]; T.p[j + 2] = a[o + 2];
        T.nr[j] = a[o + 3]; T.nr[j + 1] = a[o + 4]; T.nr[j + 2] = a[o + 5];
        T.uv[v * 2] = a[o + 6]; T.uv[v * 2 + 1] = a[o + 7];
        T.c[j] = a[o + 8] * shade; T.c[j + 1] = a[o + 9] * shade; T.c[j + 2] = a[o + 10] * shade;
        T.part[m] = T.y0; T.part[m + 1] = T.y1; T.part[m + 2] = T.seed; T.part[m + 3] = T.lift;
        T.box[m] = a[o]; T.box[m + 1] = a[o + 2]; T.box[m + 2] = T.bw; T.box[m + 3] = T.bd;
      }
      place(T, s0, M);
    }
    // The thickness of the wall behind its face.
    const s1 = K.n, { half, hh, sl, sr } = piece;
    K.begin(-0.4, 0.4, 0.4, 2.6);
    const O = [[half - sl * hh, -hh], [half, 0], [half + sl * hh, hh], [0, hh * 0.95], [-half - sr * hh, hh], [-half, 0], [-half + sr * hh, -hh], [0, -hh * 0.95]].map(([u, v]) => [u * 0.97, v * 0.97]);
    const F = O.map(([u, v]) => [u, v, -0.04]), B = O.map(([u, v]) => [u * 0.96, v * 0.96, -0.5]), o = [0, 0, -0.25];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      K.tri([0, 0, -0.04], F[i], F[j], raw, o, 0.8, 0.8, 0.8);
      K.tri([0, 0, -0.5], B[i], B[j], raw, o, 0.6, 0.6, 0.6);
      K.quad(B[i], B[j], F[j], F[i], raw, o, 0.7, 1);
    }
    place(K, s1, M);
  }

  /** Crushed concrete for the bed under the heap: angular grit of every size, drawn once. */
  let grit = null, gritJob = null, gritPx = null;
  /** Worked through a little at a time while nothing is falling. */
  function* gritWork() {
    const S = 256, R = rng(77), H = new Float32Array(S * S), C = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) { (H[i] = R() * 0.08), (C[i] = 0.55 + R() * 0.2); if (i % 16384 === 16383) yield; }
    // Fragments stamped largest first, each a tilted, faceted chip.
    for (let n = 0; n < 2000; n++) {
      if (n % 100 === 99 || (n < 80 && n % 20 === 19)) yield;
      const t = n / 2000, r = (t < 0.04 ? 9 + R() * 9 : t < 0.25 ? 4 + R() * 5 : 1.5 + R() * 3);
      const cx = R() * S, cy = R() * S, a = R() * 3.14, ca = Math.cos(a), sa = Math.sin(a), asp = 0.55 + R() * 0.45;
      const lift = 0.25 + (r / 18) * 0.6 + R() * 0.25, tx = (R() - 0.5) * 0.5, ty = (R() - 0.5) * 0.5, tone = 0.6 + R() * 0.75, sk = (R() - 0.5) * 0.8;
      const e = Math.ceil(r * 1.3);
      for (let j = -e; j <= e; j++) for (let i = -e; i <= e; i++) {
        const u = (i * ca + j * sa) / r, v = (-i * sa + j * ca) / (r * asp) + u * sk * 0.5;
        const d = Math.max(Math.abs(u), Math.abs(v), (Math.abs(u + v * 0.6)) * 0.85);
        if (d > 1) continue;
        const k = (((Math.floor(cy) + j) & (S - 1)) * S) + ((Math.floor(cx) + i) & (S - 1));
        const h = lift + tx * u + ty * v - Math.max(0, d - 0.7) * 0.8;
        if (h > H[k] || (t > 0.25 && R() < 0.5 && h > H[k] - 0.3)) { H[k] = Math.max(h, H[k] * 0.9); C[k] = tone * (0.92 + R() * 0.16); }
      }
    }
    const col = new Uint8Array(S * S * 4), nor = new Uint8Array(S * S * 4);
    const at = (i, j) => H[(j & (S - 1)) * S + (i & (S - 1))], OI = [5, -5, 0, 0, 3, -3, 3, -3], OJ = [0, 0, 5, -5, 3, 3, -3, -3];
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      if (i === 0 && j % 16 === 15) yield;
      const k = j * S + i, h = H[k];
      let avg = 0;
      for (let q = 0; q < 8; q++) avg += at(i + OI[q], j + OJ[q]);
      const ao = clamp(0.9 + (h - avg / 8) * 1.1, 0.55, 1.1), c = clamp((0.35 + C[k] * 0.65) * ao * 150, 0, 255);
      col[k * 4] = c; col[k * 4 + 1] = c * 0.97; col[k * 4 + 2] = c * 0.93; col[k * 4 + 3] = 255;
      const dx = (at(i + 1, j) - at(i - 1, j)) * 1.6, dy = (at(i, j + 1) - at(i, j - 1)) * 1.6, l = Math.hypot(dx, dy, 1);
      nor[k * 4] = (-dx / l * 0.5 + 0.5) * 255; nor[k * 4 + 1] = (-dy / l * 0.5 + 0.5) * 255; nor[k * 4 + 2] = (1 / l * 0.5 + 0.5) * 255; nor[k * 4 + 3] = 255;
    }
    gritPx = { S, col, nor };
  }
  function gritStep(all) {
    if (gritPx) return;
    gritJob = gritJob || gritWork();
    while (!gritJob.next().done && all);
  }
  function gritMaterial() {
    if (grit) return grit;
    gritStep(true);
    const { S, col, nor } = gritPx;
    const tex = (d, srgb) => {
      const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true; return t;
    };
    return (grit = new THREE.MeshStandardMaterial({ map: tex(col, true), normalMap: tex(nor, false), normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true, roughness: 0.95, metalness: 0 }));
  }

  /**
   * Lay out the heap left on the ground at (cx, cy, cz). The first thing yielded is what
   * the fall itself needs to know; the rest can follow while the heap is still hidden.
   */
  function* heap(P, cx, cy, cz, ground, seed, bind, size, taken, kept) {
    const R = rng(seed);
    const { hx, hz } = P, area = hx * hz * 4, k = clamp(Math.sqrt(area) / 20, 0.55, 1.3);
    // The ground under the heap, sampled once.
    const GE = 6, GN = 24, gsx = (2 * (hx + GE)) / GN, gsz = (2 * (hz + GE)) / GN, GH = new Float32Array((GN + 1) * (GN + 1));
    for (let j = 0; j <= GN; j++) for (let i = 0; i <= GN; i++) GH[j * (GN + 1) + i] = ground(cx - hx - GE + i * gsx, cz - hz - GE + j * gsz) - cy;
    const floor = (x, z) => {
      const u = clamp((x + hx + GE) / gsx, 0, GN - 0.001), v = clamp((z + hz + GE) / gsz, 0, GN - 0.001), i = u | 0, j = v | 0, a = u - i, b = v - j, q = j * (GN + 1) + i;
      return (GH[q] * (1 - a) + GH[q + 1] * a) * (1 - b) + (GH[q + GN + 1] * (1 - a) + GH[q + GN + 2] * a) * b;
    };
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
    const W = damage(0.62);
    fires.forEach((f, i) => {
      W.scar[i * 2].set(f[0], f[1], f[2], 1.3 * k);
      W.scar[i * 2 + 1].set(0, 1, 0, 2 + i * 2 + 0.5 + 0.01);
    });
    W.s.y = fires.length;
    const grp = new THREE.Group(), H = { grp, W, fires, tall };
    yield H;
    const burnt = (x, z) => {
      let b = 0;
      for (const f of fires) b = Math.max(b, 1 - smooth(0.3, 3.2 * k, Math.hypot(x - f[0], z - f[2])));
      return 1 - b * 0.6;
    };

    const metal = P.sheet ? smooth(0.6, 0.95, P.share) : 0;
    const slabs = Math.round(clamp(area / 30, 4, 15) * size * (1 - metal * 0.6));
    const chunks = Math.round(clamp(area * 0.3, 50, 120) * (0.5 + size * 0.5));
    const lumps = Math.round(clamp(area * 0.9, 140, 360) * (0.5 + size * 0.5));
    const G = clamp(Math.round((hx + hz) * 1.4), 18, 34);
    const extra = (kept || []).reduce((a, q) => a + q.parts.reduce((b, r) => b + r.a.length / 11, 0), 0);
    const K = new Kit(P.stone, chunks * 60 + slabs * 900 + lumps * 30 + 26000 + extra * 2);
    const lum = (P.tone[0] + P.tone[1] + P.tone[2]) / 3;
    const tone = (s, g) => P.tone.map((c) => (c + (lum - c) * g) * s);
    const sc0 = K.sc;
    yield;

    // The bed of crushed concrete: close, knobbly, dark in its hollows.
    const ext = 1.6, V = [], W1 = G + 1;
    const jit = Math.min(hx, hz) * 2 / G;
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
      const rim = i === 0 || j === 0 || i === G || j === G;
      const x = ((i / G) * 2 - 1) * (hx + ext) + (rim ? 0 : (R() - 0.5) * jit * 0.7), z = ((j / G) * 2 - 1) * (hz + ext) + (rim ? 0 : (R() - 0.5) * jit * 0.7);
      const r = rim ? -0.4 : rise(x, z), n = r > -0.15 ? R() - 0.5 : 0;
      V.push({ p: [x, floor(x, z) + r * 0.85 - 0.1 + n * 0.3 * smooth(-0.15, 0.3, r), z], k: burnt(x, z) * (0.9 + n * 0.5) * (0.9 + R() * 0.2), r });
    }
    // Smooth over the mound; the grit on it carries the fine relief.
    const bed = tone(2.5, 0.25), bp = [], bn = [], bu = [], bc = [], bi = [];
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
      const v = V[j * W1 + i], l = V[j * W1 + Math.max(0, i - 1)].p, r = V[j * W1 + Math.min(G, i + 1)].p, u = V[Math.max(0, j - 1) * W1 + i].p, d = V[Math.min(G, j + 1) * W1 + i].p;
      const n = norm([-(r[1] - l[1]) / (r[0] - l[0]), 1, -(d[1] - u[1]) / (d[2] - u[2])]);
      bp.push(...v.p); bn.push(...n); bu.push(v.p[0] / 3.2, v.p[2] / 3.2); bc.push(bed[0] * v.k, bed[1] * v.k, bed[2] * v.k);
    }
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = j * W1 + i, b = a + 1, d = a + W1, c = d + 1;
      if (Math.max(V[a].r, V[b].r, V[c].r, V[d].r) < -0.05) continue;
      bi.push(a, c, b, a, d, c);
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); bg.setAttribute('normal', new THREE.Float32BufferAttribute(bn, 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute(bu, 2)); bg.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3));
    bg.setIndex(bi); bg.computeBoundingSphere();
    const bedMesh = new THREE.Mesh(bg, gritMaterial());
    bedMesh.receiveShadow = true; bedMesh.userData.flat = true;
    yield;

    const spot = (spread) => {
      for (let t = 0; t < 6; t++) {
        const x = (R() * 2 - 1) * (hx + spread), z = (R() * 2 - 1) * (hz + spread);
        if (taken(cx + x, cz + z)) { if (t === 5) return [x * 0.6, z * 0.6]; continue; }
        if (spread > 0 || R() < 0.3 + rise(x, z) * 1.6 || t === 5) return [x, z];
      }
    };
    const slope = (x, z) => [(at(x + 0.8, z) - at(x - 0.8, z)) / 1.6, (at(x, z + 0.8) - at(x, z - 0.8)) / 1.6];
    const lying = (x, y, z, tip, yaw = R() * 6.283) => {
      const [sx, sz] = slope(x, z), c = Math.cos(yaw), s = Math.sin(yaw);
      return basis(x, y, z, yaw, -Math.atan(sx * s + sz * c) + (R() - 0.5) * tip, Math.atan(sx * c - sz * s) + (R() - 0.5) * tip);
    };

    // Stumps of the walls that stood here.
    let left = area > 150 ? 4 : 2;
    const walls = P.masses.filter((m) => m.kind === 0 && m.boxed && Math.min(m.x1 - m.x0, m.z1 - m.z0) >= 3);
    const stumps = [];
    for (const m of walls) {
      if (left <= 0 || size < 0.6) break;
      const per = Math.min(left, walls.length > 1 ? 2 : 3), first = Math.floor(R() * 4);
      for (let q = 0; q < per; q++) {
        const c = (first + q * (per === 2 ? 3 : 1)) % 4, sx = c & 1 ? -1 : 1, sz = c & 2 ? -1 : 1;
        const x = sx > 0 ? m.x0 + 0.3 : m.x1 - 0.3, z = sz > 0 ? m.z0 + 0.3 : m.z1 - 0.3;
        const high = clamp(m.h * 0.36, 2.0, 2.8) * (0.9 + R() * 0.2), col = m.c.map((v) => v * 1.1), raw = tone(1.35, 0.5);
        const la = Math.min((m.x1 - m.x0) * 0.5, 3.4 + R() * 3), lb = Math.min((m.z1 - m.z0) * 0.5, 2.6 + R() * 2.5);
        remnant(K, R, x - sx * 0.25, z, x + sx * la, z, at, high, 0.5, col, raw);
        if (R() < 0.8) remnant(K, R, x, z + sz * 0.24, x, z + sz * lb, at, high * 0.85, 0.5, col, raw);
        stumps.push([x, z, sx, sz]);
        left--;
        yield;
      }
    }
    // Round emplacements leave a broken ring of their wall.
    if (!stumps.length && size >= 0.6 && metal < 0.5) {
      const m = P.masses.find((q) => q.kind === 0 && Math.min(q.x1 - q.x0, q.z1 - q.z0) >= 3);
      if (m) {
        const mx = (m.x0 + m.x1) / 2, mz = (m.z0 + m.z1) / 2, rx = (m.x1 - m.x0) / 2 - 0.3, rz = (m.z1 - m.z0) / 2 - 0.3, a0 = R() * 6.283;
        for (let q = 0; q < 2; q++) {
          const a = a0 + q * 2.6 + R() * 0.5, b = a + 1.1;
          remnant(K, R, mx + Math.cos(a) * rx, mz + Math.sin(a) * rz, mx + Math.cos(b) * rx, mz + Math.sin(b) * rz, at, clamp(m.h * 0.4, 1.3, 2.2), 0.55, m.c.map((v) => v * 1.1), tone(1.35, 0.5));
        }
      }
    }
    // Fallen floors and wall panels, some broken across and folded, some propped up.
    for (let i = 0; i < slabs; i++) {
      if (i % 3 === 2) yield;
      let [x, z] = spot(-2);
      const len = (1.2 + R() * 1.3) * Math.max(0.7, k), wid = len * (0.6 + R() * 0.3), th = 0.26 + R() * 0.16;
      const b = burnt(x, z), col = tone((1.1 + R() * 0.35) * b, 0.3), raw = tone(1.5 * b, 0.6);
      const yaw = R() * 6.283, kind = R();
      K.begin(-0.4, 0.4, R(), 2.6);
      if (kind < 0.35) {
        // Snapped in two and sagging or peaked along the break.
        const peak = R() < 0.5 ? 1 : -1, ang = 0.18 + R() * 0.25, y = at(x, z) + 0.25 + (peak < 0 ? 0 : 0.1);
        for (const sd of [1, -1]) {
          const off = sd * len * 0.5, ox = x + Math.cos(yaw) * off, oz = z - Math.sin(yaw) * off;
          const s = slabPiece(K, R, len * 0.52, wid, th, col, raw, true, 1);
          place(K, s, basis(ox, y + len * 0.5 * Math.sin(ang) * 0.8, oz, yaw, (R() - 0.5) * 0.15, -sd * peak * ang));
        }
      } else {
        const steep = kind > 0.75, ang = steep ? 0.4 + R() * 0.3 : 0;
        const y = at(x, z) + (steep ? len * Math.sin(ang) * 0.4 : 0.1 + R() * 0.22);
        const s = slabPiece(K, R, len, wid, th, col, raw, true, 2);
        place(K, s, steep ? basis(x, y, z, yaw, (R() - 0.5) * 0.2, ang) : lying(x, y, z, 0.5, yaw));
      }
    }
    // Broken columns lying across the heap.
    for (let i = 0, n = metal < 0.6 ? Math.round(clamp(area / 110, 1, 5) * size) : 0; i < n; i++) {
      const [x, z] = spot(-2.5), L = (1.2 + R() * 1.2) * Math.max(0.7, k), w = 0.22 + R() * 0.1, b = burnt(x, z);
      K.begin(-0.4, 0.4, R(), 2.6);
      const s = slabPiece(K, R, L, w, w * 1.8, tone(1.2 * b, 0.3), tone(1.5 * b, 0.6), true, 1);
      place(K, s, lying(x, at(x, z) + w * 0.9, z, 0.5));
    }
    // Loose blocks, thickest on the heap and thinning out around it.
    K.sc = sc0 * 1.6;
    yield;
    for (let i = 0; i < chunks; i++) {
      if (i % 30 === 29) yield;
      const out = i % 6 === 0;
      const [x, z] = spot(out ? SPILL - 0.5 : -0.5);
      const s = (out ? 0.12 + R() * R() * 0.25 : 0.22 + R() * R() * 0.6) * (0.6 + k * 0.4), b = burnt(x, z);
      K.begin(-0.5, 0.5, R(), 2.0);
      const st = slabPiece(K, R, s * 1.2, s * (0.7 + R() * 0.4), s * (0.5 + R() * 0.6), tone((0.95 + R() * 0.5) * b, 0.35), tone((1.1 + R() * 0.5) * b, 0.55), false, 0);
      place(K, st, basis(x, at(x, z) + s * 0.05, z, R() * 6.283, (R() - 0.5) * 1.1, (R() - 0.5) * 1.1));
    }
    K.begin(-0.5, 0.5, 0.3, 2.0);
    for (let i = 0; i < lumps; i++) {
      if (i % 80 === 0) yield;
      const [x, z] = spot(i % 8 === 0 ? 1.8 : -0.3);
      lump(K, R, x, at(x, z) - 0.08, z, 0.1 + R() * R() * 0.24, tone((0.8 + R() * 0.8) * burnt(x, z), 0.4));
    }
    K.sc = sc0;
    yield;
    // Bent joists.
    const steel = [0.11, 0.075, 0.055];
    for (let i = 0, n = Math.round(clamp(area / 60, 2, 8) * size * (1 + metal * 0.6)); i < n; i++) {
      const [x, z] = spot(-2.5), a = R() * 6.283, L = (2.6 + R() * 2.6) * Math.max(0.7, k), dx = Math.cos(a) * L, dz = Math.sin(a) * L;
      const up = R() < 0.45 ? 0.7 + R() * 0.9 : 0.1, kink = (R() - 0.5) * 0.5, pts = [];
      for (let q = 0; q <= 4; q++) {
        const t = q / 4 - 0.5, bendK = Math.max(0, t) * kink, px = x + dx * t - dz * bendK, pz = z + dz * t + dx * bendK;
        pts.push([px, at(px, pz) + (q === 0 ? -0.2 : 0.2 + Math.sin((q / 4) * 3) * 0.25 + Math.max(0, t * 2) ** 1.5 * up), pz]);
      }
      K.begin(pts[0][1], pts[0][1] + 0.5, R(), 3 - pts[0][1]);
      joist(K, pts, 0.13 + R() * 0.07, 0.1 + R() * 0.04, steel, R() * 1.5);
    }

    const nS = P.sheet ? Math.round(clamp((area / 24) * (0.4 + P.share * 1.4), 3, 26) * size) : 0;
    yield;
    const S = P.sheet ? new Kit(P.sheet, nS * 216 + extra) : null;
    // Pieces of the building itself, tipped back into the heap.
    (kept || []).forEach((q, i) => {
      let [x, z] = spot(-2.5);
      const a = (i / kept.length) * 6.283 + ph[0];
      x = x * 0.5 + Math.cos(a) * hx * 0.3; z = z * 0.5 + Math.sin(a) * hz * 0.3;
      const y = at(x, z) + 0.2 + q.hh * 0.25;
      const M = basis(x, y, z, a + 1.57 + (R() - 0.5) * 1.5, -(0.85 + R() * 0.4), (R() - 0.5) * 0.4);
      lay(q, K, S, M, 1.05 * burnt(x, z), tone(1.2, 0.5));
    });

    yield;
    grp.add(K.mesh(W, bind));
    yield;

    if (P.sheet) {
      const n = nS;
      const total = P.tones.reduce((a, t) => a + t.a, 0);
      const round = P.masses.some((m) => m.kind === 1 && !m.boxed);
      for (let i = 0; i < n; i++) {
        if (i % 6 === 5) yield;
        let pick = R() * total, t = P.tones[0];
        for (const q of P.tones) if ((pick -= q.a) <= 0) { t = q; break; }
        const [x, z] = spot(i % 5 === 0 ? 1 : -1.5), len = (0.8 + R() * R() * 1.6) * Math.max(0.7, k), wid = len * (0.45 + R() * 0.3);
        const y = at(x, z) + 0.2 + R() * 0.25, s = (1.0 + R() * 0.35) * burnt(x, z);
        // Boxed, well inside its edges, so the sheet keeps its ribs.
        S.begin(-2, 2, R(), 2.4, 0, 0, 20, 20);
        const st = sheetPiece(S, R, len, wid, t.c.map((v) => v * s), round && R() < 0.6 ? 0.5 + R() * 0.5 : 0);
        place(S, st, lying(x, y, z, 0.8));
      }
      const m = S.mesh(W, bind);
      if (m) grp.add(m);
    }
    grp.add(bedMesh);
    return H;
  }

  // ---------- breaking the model apart ----------

  const tri1 = (v) => { const f = v - Math.floor(v); return Math.abs(f - 0.5) * 4 - 1; };

  /**
   * Break a model's body into chunks along jagged, slanting breaks, across and
   * through its height. Small fittings go whole with the chunk that holds them;
   * broad masses are torn through and given a dark inside. Worked out once per model.
   */
  const breaks = new Map();
  function shatter(P, body) {
    const key = body.children[0].geometry;
    if (breaks.has(key)) return breaks.get(key);
    const F = finish(shattering(P, body));
    breaks.set(key, F);
    return F;
  }
  function* shattering(P, body) {
    const R = rng(Math.round(P.hx * 31 + P.hz * 7 + P.top * 13));
    const src = body.children.map((o) => {
      const g = o.geometry, A = g.attributes, u = o.material.userData;
      const n = Math.min(A.position.count, g.drawRange ? g.drawRange.count : Infinity);
      const tag = A.bPart ? A.bPart.array : A.aux ? A.aux.array : null;
      return { o, g, A, p: A.position.array, n: n - (n % 3), tag, u, base: u.bldg && u.kind === 0 && u.uvScale === 5.5, skip: o.material.isMeshBasicMaterial || !!g.index || !o.visible };
    });
    // Parts of each mesh.
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], solids = [], shells = [];
    for (const S of src) {
      if (S.skip) continue;
      const { p, n, tag } = S, parts = (S.parts = []);
      let i = 0;
      while (i < n) {
        const s = i, b = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
        const seed = tag ? tag[i * 4 + 2] : 0;
        while (i < n && (tag ? tag[i * 4 + 2] === seed : i - s < 6)) {
          for (let e = 0; e < 9; e++) { const v = p[i * 3 + e], a = e % 3; if (v < b[a]) b[a] = v; if (v > b[a + 3]) b[a + 3] = v; }
          i += 3;
        }
        const part = { s, e: i, b };
        parts.push(part);
        if (S.base && b[4] < 1.6) { part.base = true; continue; }
        if (S.u.bldg && S.u.kind <= 1 && b[4] - b[1] > 1.2 && Math.min(b[3] - b[0], b[5] - b[2]) > 1.5) {
          const bx = S.A.bBox.array[s * 4 + 2], bz = S.A.bBox.array[s * 4 + 3];
          if (!(bx > 0 || (bx < -0.5 && Math.abs(bx + bz) < 0.05)) || b[4] - b[1] <= 1.8 || Math.min(b[3] - b[0], b[5] - b[2]) <= 2.2) shells.push(part, S);
        }
        if (b[4] < 1.1) { part.base = true; continue; }
        if (S.u.bldg && S.u.kind <= 1) {
          const w = b[3] - b[0], h = b[4] - b[1], d = b[5] - b[2];
          if (!S.base && Math.min(w, d) > 2.2 && h > 1.8 && w * h * d > 12) {
            const bx = S.A.bBox.array, c = S.A.color.array;
            part.solid = true;
            solids.push({ b, boxed: bx[s * 4 + 2] > 0, round: bx[s * 4 + 2] < -0.5 && Math.abs(bx[s * 4 + 2] + bx[s * 4 + 3]) < 0.05, kind: S.u.kind, c: [c[s * 3], c[s * 3 + 1], c[s * 3 + 2]], v: w * h * d });
          }
        }
        for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], b[a]); hi[a] = Math.max(hi[a], b[a + 3]); }
      }
    }
    if (hi[1] < lo[1]) return null;
    yield;
    solids.sort((a, b) => b.v - a.v);
    const main = solids.slice(0, 8);
    // Break through the bulk of the building, not the span of its masts.
    const box = lo.concat(hi);
    if (main.length) {
      const m = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
      for (const q of main) for (let a = 0; a < 3; a++) (m[a] = Math.min(m[a], q.b[a])), (m[a + 3] = Math.max(m[a + 3], q.b[a + 3]));
      for (let a = 0; a < 6; a++) box[a] = a < 3 ? Math.max(box[a], m[a] - 1) : Math.min(box[a], m[a] + 1);
    }
    box[1] = Math.max(box[1], 0.8);
    const span = (box[3] - box[0]) + (box[5] - box[2]), hgt = box[4] - box[1];
    const want = clamp(Math.round(2 + (span * Math.min(hgt, 12)) / 40), 4, 8);
    const small = span < 14;

    // A tree of breaks.
    const cells = [];
    const leaves = [{ b: box.slice() }];
    const tree = leaves[0];
    while (leaves.length < want) {
      let best = null, bs = 0, ax = 0;
      for (const L of leaves) for (let a = 0; a < 3; a++) {
        const ext = L.b[a + 3] - L.b[a], sc = ext * (a === 1 ? (small ? 1.5 : 1.25) : 1) * (0.9 + R() * 0.2);
        if (ext > (a === 1 ? 4.2 : small ? 3.2 : 5) && sc > bs) (bs = sc), (best = L), (ax = a);
      }
      if (!best) break;
      const b = best.b, ext = b[ax + 3] - b[ax];
      // Prefer a gap between masses, so that separate towers part whole.
      let at = 0.5, cost = 1e9;
      for (let t = 0.32; t <= 0.69; t += 0.03) {
        const c = b[ax] + ext * t;
        let k = Math.abs(t - 0.5) * 30 + R() * 25;
        if (ax !== 1) for (const q of main) {
          const o = ax === 0 ? 2 : 0;
          if (q.b[o + 3] < b[o] || q.b[o] > b[o + 3] || q.b[4] < b[1] || q.b[1] > b[4]) continue;
          if (c > q.b[ax] + 0.2 && c < q.b[ax + 3] - 0.2) k += 60 + Math.min(200, q.v * 0.3) + (Math.min(c - q.b[ax], q.b[ax + 3] - c) < 2.5 ? 60 : 0);
        }
        if (k < cost) (cost = k), (at = t);
      }
      const c = b[ax] + ext * at, o = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
      o[ax] = c;
      const tilt = ax === 1 ? 0.16 : cost < 60 && main.length ? 0.08 : 0.3;
      const nrm = norm([0, 1, 2].map((a) => (a === ax ? 1 : (R() - 0.5) * 2 * tilt)));
      // The break zigzags along one direction across it.
      const amp = clamp(ext * 0.06, 0.25, 0.7), step = (small ? 0.9 : 1.6) * (0.8 + R() * 0.5);
      const dir = norm(ax === 1 ? [Math.cos(at * 20), 0, Math.sin(at * 20)] : [-nrm[2] * 0.45, 1, nrm[0] * 0.45]);
      const knots = [];
      for (let i = 0; i < 64; i++) knots.push((i & 1 ? 1 : -1) * amp * (0.2 + R() * 0.8));
      best.cut = { nrm, o, amp, step, dir, knots, d0: nrm[0] * o[0] + nrm[1] * o[1] + nrm[2] * o[2] };
      const A = { b: b.slice() }, B = { b: b.slice() };
      A.b[ax + 3] = c; B.b[ax] = c;
      best.A = A; best.B = B;
      leaves.splice(leaves.indexOf(best), 1, A, B);
    }
    leaves.forEach((L, i) => { L.id = i; cells.push({ id: i, b: [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], c: [1e9, 1e9, 1e9, -1e9, -1e9, -1e9], n: 0, area: 0 }); });
    const flat = (C, x, y, z) => C.nrm[0] * x + C.nrm[1] * y + C.nrm[2] * z - C.d0;
    const along = (C, x, y, z) => (C.dir[0] * x + C.dir[1] * y + C.dir[2] * z) / C.step;
    const knot = (C, i) => C.knots[i & 63];
    const dist = (C, x, y, z) => { const t = along(C, x, y, z), i = Math.floor(t), a = knot(C, i); return flat(C, x, y, z) - a - (knot(C, i + 1) - a) * (t - i); };
    const cellOf = (x, y, z) => { let L = tree; while (L.cut) L = dist(L.cut, x, y, z) > 0 ? L.B : L.A; return L.id; };
    const BASE = cells.length;

    /** The nearest point just inside a mass, for what is fixed to its outside. */
    const anchor = (x, y, z) => {
      let best = null, bd = 1.6;
      for (const q of main) {
        const b = q.b, dx = Math.max(b[0] - x, 0, x - b[3]), dy = Math.max(b[1] - y, 0, y - b[4]), dz = Math.max(b[2] - z, 0, z - b[5]), d = Math.hypot(dx, dy, dz);
        if (d === 0) return [x, y, z];
        if (d < bd) (bd = d), (best = [clamp(x, b[0] + 0.3, b[3] - 0.3), clamp(y, b[1] + 0.3, b[4] - 0.3), clamp(z, b[2] + 0.3, b[5] - 0.3)]);
      }
      return best || [x, y, z];
    };

    const sphere = new THREE.Sphere(new THREE.Vector3(0, P.top / 2, 0), Math.hypot(P.hx, P.hz, P.top) + 6);
    /** Tear one mesh's triangles apart. */
    function* tear(S) {
      const names = Object.keys(S.A).filter((q) => q !== 'position'); names.unshift('position');
      const arrs = names.map((q) => S.A[q].array), ws = names.map((q) => S.A[q].itemSize), na = ws.length, W = ws.reduce((a, b) => a + b, 0);
      const p = S.p, n = S.n, own = new Uint8Array(n / 3).fill(255), cnt = new Int32Array(BASE + 1);
      const extra = Array.from({ length: BASE }, () => []);
      const jag = !S.inner && S.u.bldg && S.u.kind <= 1, amp = jag ? 1 : 0;
      let heavy = false;
      const grow = (c, x, y, z) => {
        if (c === BASE) return;
        const C = cells[c], b = C.b;
        if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z; if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z; C.n++;
        if (heavy) { const k = C.c; if (x < k[0]) k[0] = x; if (y < k[1]) k[1] = y; if (z < k[2]) k[2] = z; if (x > k[3]) k[3] = x; if (y > k[4]) k[4] = y; if (z > k[5]) k[5] = z; }
      };
      const copy = (c, s, e) => {
        own.fill(c, s / 3, e / 3); cnt[c] += e - s;
        for (let v = s * 3; v < e * 3; v += 3) grow(c, p[v], p[v + 1], p[v + 2]);
      };
      const vert = (v) => { const out = new Float32Array(W); let o = 0; for (let q = 0; q < na; q++) for (let k = 0; k < ws[q]; k++) out[o++] = arrs[q][v * ws[q] + k]; return out; };
      const mix = (a, b, t) => { const out = new Float32Array(W); for (let k = 0; k < W; k++) out[k] = a[k] + (b[k] - a[k]) * t; return out; };
      const emit = (c, poly) => {
        const E = extra[c];
        for (let i = 1; i < poly.length - 1; i++) E.push(poly[0], poly[i], poly[i + 1]);
        for (const v of poly) grow(c, v[0], v[1], v[2]);
      };
      /** Split a polygon where ds crosses zero. */
      const clip = (poly, ds, A, B) => {
        for (let i = 0; i < poly.length; i++) {
          const j = i + 1 === poly.length ? 0 : i + 1, a = poly[i], da = ds[i], db = ds[j];
          (da > 0 ? B : A).push(a);
          if ((da > 0) !== (db > 0)) { const m = mix(a, poly[j], da / (da - db)); A.push(m); B.push(m); }
        }
      };
      const both = (L, poly, ds) => {
        let pos = 0;
        for (let i = 0; i < ds.length; i++) if (ds[i] > 0) pos++;
        if (pos === ds.length) return route(L.B, poly);
        if (!pos) return route(L.A, poly);
        const A = [], B = []; clip(poly, ds, A, B);
        if (A.length > 2) route(L.A, A);
        if (B.length > 2) route(L.B, B);
      };
      const route = (L, poly) => {
        while (L.cut) {
          const C = L.cut, m = poly.length, ds = new Array(m);
          let mn = 1e9, mx = -1e9;
          for (let i = 0; i < m; i++) { const v = poly[i], d = (ds[i] = flat(C, v[0], v[1], v[2])); if (d < mn) mn = d; if (d > mx) mx = d; }
          if (!jag) return both(L, poly, ds);
          if (mn > C.amp) { L = L.B; continue; }
          if (mx < -C.amp) { L = L.A; continue; }
          let t0 = 1e9, t1 = -1e9;
          for (let i = 0; i < m; i++) { const v = poly[i], t = along(C, v[0], v[1], v[2]); if (t < t0) t0 = t; if (t > t1) t1 = t; }
          const i0 = Math.floor(t0), i1 = Math.floor(t1);
          let k0 = 1e9, k1 = -1e9;
          for (let i = i0; i <= i1 + 1; i++) { const k = knot(C, i); if (k < k0) k0 = k; if (k > k1) k1 = k; }
          if (mn > k1) { L = L.B; continue; }
          if (mx < k0) { L = L.A; continue; }
          let rest = poly;
          for (let i = i0; i <= i1 && rest.length > 2; i++) {
            let band = rest;
            if (i < i1) { const lo2 = [], hi2 = []; clip(rest, rest.map((v) => along(C, v[0], v[1], v[2]) - (i + 1)), lo2, hi2); band = lo2; rest = hi2; }
            if (band.length < 3) continue;
            const a = knot(C, i), b = knot(C, i + 1) - a;
            both(L, band, band.map((v) => flat(C, v[0], v[1], v[2]) - a - b * (along(C, v[0], v[1], v[2]) - i)));
          }
          return;
        }
        emit(L.id, poly);
      };
      const whole = small ? 1.4 : 2.6;
      /** Tear part `part` from vertex `from` on. Returns where to go on from, or -1 when done. */
      const rip = (part, from, due) => {
        const b = part.b;
        if (part.base) { copy(BASE, part.s, part.e); return -1; }
        const ext = Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
        heavy = !!part.solid;
        if (ext < whole || (!S.tag && !S.inner)) {
          // A fitting goes with the wall it is fixed to.
          const q = anchor((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
          copy(cellOf(q[0], q[1], q[2]), part.s, part.e); return -1;
        }
        for (let v = from; v < part.e; v += 3) {
          if (v > due) return v;
          // Most triangles lie clear of every break.
          let L = tree;
          const j = v * 3;
          while (L.cut) {
            const C = L.cut, A = C.amp * amp, d0 = flat(C, p[j], p[j + 1], p[j + 2]), d1 = flat(C, p[j + 3], p[j + 4], p[j + 5]), d2 = flat(C, p[j + 6], p[j + 7], p[j + 8]);
            if (d0 > A && d1 > A && d2 > A) L = L.B; else if (d0 <= -A && d1 <= -A && d2 <= -A) L = L.A; else break;
          }
          if (!L.cut) copy(L.id, v, v + 3); else route(L, [vert(v), vert(v + 1), vert(v + 2)]);
        }
        return -1;
      };
      let due = 3000;
      for (const part of S.parts) {
        if (part.s > due) { due = part.s + 3000; yield; }
        for (let v = rip(part, part.s, due); v >= 0; v = rip(part, v, due)) { due = v + 3000; yield; }
      }
      const cell = (c) => {
        const c0 = cnt[c], E = c < BASE ? extra[c] : [], total = c0 + E.length;
        if (!total) return null;
        const g = new THREE.BufferGeometry();
        let off = 0;
        for (let q = 0; q < na; q++) {
          const w = ws[q], src = arrs[q], out = new Float32Array(total * w);
          let d = 0;
          for (let t = 0; t < own.length; t++) {
            if (own[t] !== c) continue;
            let e = t + 1;
            while (e < own.length && own[e] === c) e++;
            const a = t * 3 * w, z = e * 3 * w;
            if (z - a > 96) { out.set(src.subarray(a, z), d); d += z - a; } else for (let i = a; i < z; i++) out[d++] = src[i];
            t = e - 1;
          }
          for (let i = 0; i < E.length; i++) { const v = E[i]; for (let k = 0; k < w; k++) out[d++] = v[off + k]; }
          off += w;
          g.setAttribute(names[q], new THREE.BufferAttribute(out, w));
        }
        g.boundingSphere = sphere;
        return g;
      };
      const made = [];
      for (let c = 0; c < cnt.length; c++) {
        if (cnt[c] + (c < BASE ? extra[c].length : 0) > 1500) yield;
        made.push(cell(c));
      }
      return made;
    }

    const list = [];
    for (const S of src) {
      if (S.skip || (S.base && S.parts.every((q) => q.base))) { list.push(null); continue; }
      list.push(yield* tear(S));
      yield;
    }

    // What shows inside a torn mass: storeys of dark rooms between broken floor edges.
    const K = new Kit(P.stone, 16000);
    for (const q of main) {
      if (!q.boxed && !q.round) continue;
      const b = q.b, mx = (b[0] + b[3]) / 2, mz = (b[2] + b[5]) / 2, rx = (b[3] - b[0]) / 2, rz = (b[5] - b[2]) / 2;
      const y0 = Math.max(b[1], 0.8) + 0.1, y1 = b[4] - 0.35, ins = Math.min(0.9, Math.min(rx, rz) * 0.3);
      const ring = (d, y) => q.boxed
        ? [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [mx + i * (rx - d), y, mz + j * (rz - d)])
        : Array.from({ length: 12 }, (_, i) => [mx + Math.cos(i * 0.5236) * (rx - d), y, mz + Math.sin(i * 0.5236) * (rz - d)]);
      const o = [mx, (y0 + y1) / 2, mz], edge = P.tone.map((c) => c * 1.1), dark = [0.05, 0.043, 0.038];
      K.begin(y0, y1, R(), 1);
      const band = (d, ya, yb, col, ka, kb) => { const A = ring(d, ya), B = ring(d, yb); for (let i = 0; i < A.length; i++) { const j = (i + 1) % A.length; K.quad(A[i], A[j], B[j], B[i], col, [mx, (ya + yb) / 2, mz], ka, kb); } };
      const cap = (d, y, col, up) => { const A = ring(d, y), c = [mx, y, mz], f = [mx, y + (up ? -5 : 5), mz]; for (let i = 0; i < A.length; i++) K.tri(c, A[i], A[(i + 1) % A.length], col, f, 0.9, 0.9, 0.9); };
      if (q.boxed && q.kind === 0) {
        const floors = Math.max(1, Math.round((y1 - y0) / 3.4)), fh = (y1 - y0) / floors, deep = ins + Math.min(1.6, Math.min(rx, rz) * 0.4);
        band(deep, y0, y1, dark, 1.3, 0.8);
        for (let f = 0; f <= floors; f++) {
          const y = f === floors ? y1 - 0.35 : y0 + f * fh;
          band(ins, y, y + 0.35, edge, 0.8, 1); cap(ins, y + 0.35, edge, true); cap(ins, y, dark, false);
          if (f === floors) break;
          // Cross walls between the floors.
          for (const ax of [0, 1]) {
            const half = (ax ? rz : rx) - ins, other = (ax ? rx : rz) - ins - 0.1, n = Math.max(1, Math.round(half / 2.6));
            for (let i = 1; i <= n; i++) {
              const t = -half + (2 * half * i) / (n + 1) + (R() - 0.5) * 0.8, ya = y + 0.35, yb = y + fh;
              const pt = (s, yy, e) => (ax ? [mx + e, yy, mz + t + s] : [mx + t + s, yy, mz + e]);
              for (const s of [-0.15, 0.15]) K.quad(pt(s, ya, -other), pt(s, ya, other), pt(s, yb, other), pt(s, yb, -other), edge, pt(0, (ya + yb) / 2, 0), 0.55, 0.4);
              for (const e of [-other, other]) K.quad(pt(-0.15, ya, e), pt(0.15, ya, e), pt(0.15, yb, e), pt(-0.15, yb, e), edge, pt(0, (ya + yb) / 2, 0), 0.9, 0.9);
            }
          }
        }
      } else {
        band(ins, y0, y1, q.kind === 0 ? edge.map((c) => c * 0.8) : dark, 0.8, 1); cap(ins, y1, dark, true); cap(ins, y0, dark, false);
      }
    }
    // Roofs and other shells show their dark undersides once torn.
    K.begin(0, 4, 0.4, 1);
    for (let i = 0; i < shells.length; i += 2) {
      const { s, e } = shells[i], p = shells[i + 1].p, g = (v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
      for (let v = s; v < e; v += 3) K.tri(g(v), g(v + 2), g(v + 1), [0.07, 0.06, 0.052], null);
    }
    let inner = null;
    if (K.n) {
      yield;
      const m = K.mesh(null, null), g = m.geometry;
      inner = yield* tear({ A: g.attributes, p: g.attributes.position.array, n: K.n, inner: true, parts: [{ s: 0, e: K.n, b: [-99, 0, -99, 99, 99, 99] }] });
    }
    // Drawn along with the concrete of each chunk where it can be.
    const host = src.findIndex((S, i) => S.o.material === P.stone && list[i]);
    if (inner && host >= 0) inner = inner.map((g, c) => {
      const h = list[host][c];
      if (!g || !h) return g;
      const n0 = h.attributes.position.count, n1 = g.attributes.position.count;
      for (const q in h.attributes) {
        const w = h.attributes[q].itemSize, out = new Float32Array((n0 + n1) * w);
        out.set(h.attributes[q].array); if (g.attributes[q]) out.set(g.attributes[q].array, n0 * w);
        h.setAttribute(q, new THREE.BufferAttribute(out, w));
      }
      return null;
    });
    return { list, inner, cells, cellOf, BASE, box };
  }

  // ---------- getting ready before a building falls ----------

  const AHEAD = 8; // most models made ready ahead and not yet used
  const ahead = new Map(); // key geometry -> { sig, P, fresh, kept, F, job, done }
  /** Everything about a body that its plan, salvage and breaks depend on. */
  const sigOf = (body) => body.children.flatMap((o) => [o.geometry, o.material, o.visible, o.geometry.drawRange ? o.geometry.drawRange.count : Infinity]);
  const sameSig = (a, b) => a.length === b.length && a.every((q, i) => q === b[i]);
  /** The body as it is now, so that later changes to it cannot reach work under way. */
  const still = (body) => ({ children: body.children.map((o) => ({ geometry: o.geometry, material: o.material, visible: o.visible })) });

  function* readying(A, body, split) {
    if (A.fresh && !A.kept) A.P = plan(body);
    if (!A.P) return;
    yield;
    A.kept = A.P.salvage || A.kept || (yield* salvaging(A.P, body));
    yield;
    if (split) { A.F = yield* shattering(A.P, body); A.split = true; }
  }

  /**
   * Work out ahead how building view `v` will break, about `ms` milliseconds at a time.
   * True once there is nothing left to do for it.
   */
  function prepare(three, v, cam, ms) {
    THREE = three;
    const obj = v.obj, pos = obj.position;
    if (v.site || !v.info || v.info.height < 1 || obj.scale.y < 1) return true;
    const d = Math.hypot(pos.x - cam.x, pos.z - cam.z);
    if (d > REACH) return true;
    const body = obj.children.find((c) => c.name === 'body'), key = body && body.children[0] && body.children[0].geometry;
    if (!key) return true;
    const split = d < 220 && !breaks.has(key);
    let A = ahead.get(key);
    if (A && A.done && (A.split || !split || !A.P)) return true;
    if (!A || A.done) {
      if (!A) {
        const P = plans.get(key);
        if (plans.has(key) && (!P || (P.salvage && !split))) return true;
        if (ahead.size >= AHEAD) ahead.delete(ahead.keys().next().value);
        A = { sig: sigOf(body), P: P || null, fresh: !plans.has(key), kept: null, F: null, split: false };
        ahead.set(key, A);
      }
      A.done = false;
      A.job = readying(A, still(body), split);
    }
    const end = performance.now() + ms;
    while (!A.job.next().done) if (performance.now() > end) return false;
    A.done = true; A.job = null;
    return true;
  }

  /** Take over what was made ready for this body, if it still holds. */
  function claim(body, split) {
    const key = body.children[0] && body.children[0].geometry, A = key && ahead.get(key);
    if (!A) return;
    ahead.delete(key);
    if (!sameSig(A.sig, sigOf(body)) || A.fresh === plans.has(key) || (!A.fresh && plans.get(key) !== A.P)) return;
    if (!A.done) finish(A.job);
    if (A.fresh) plans.set(key, A.P);
    if (!A.P) return;
    if (!A.P.salvage) A.P.salvage = A.kept;
    if (split && A.split && !breaks.has(key)) breaks.set(key, A.F);
  }

  /** Chunks thrown clear as the building breaks, moved together in one mesh. */
  function thrown(P, F, R, W, bind, count) {
    const K = new Kit(P.stone, count * 90), bits = [];
    const live = F.cells.filter((c) => c.n);
    const lum = (P.tone[0] + P.tone[1] + P.tone[2]) / 3;
    for (let i = 0; i < count; i++) {
      const c = live[Math.floor(R() * live.length)], b = c.c[4] > c.c[1] ? c.c : c.b;
      const s = (0.16 + R() * R() * 0.36) * (P.hx + P.hz > 12 ? 1.2 : 0.8), t = 1 + R() * 0.5;
      const col = P.tone.map((v) => (v + (lum - v) * 0.4) * t);
      K.begin(-0.5, 0.5, R(), 3);
      const s0 = slabPiece(K, R, s * 1.3, s, s * (0.5 + R() * 0.5), col, col, false, 0);
      // Close the underside.
      const n0 = K.n;
      for (let v = s0; v < n0; v += 3) if (K.nr[v * 3 + 1] > 0.9) {
        const g = (e) => [K.p[(v + e) * 3], -K.p[(v + e) * 3 + 1], K.p[(v + e) * 3 + 2]];
        K.tri(g(0), g(1), g(2), col, [0, 0, 0], 0.7, 0.7, 0.7);
      }
      bits.push({ s0, s1: K.n, c: c.id, x: b[0] + (b[3] - b[0]) * (0.15 + R() * 0.7), y: Math.max(1.2, b[1] + (Math.min(b[4], 12) - b[1]) * (0.3 + R() * 0.6)), z: b[2] + (b[5] - b[2]) * (0.15 + R() * 0.7), s });
    }
    const m = K.mesh(W, bind);
    if (!m) return null;
    const g = m.geometry;
    g.attributes.position.setUsage(THREE.DynamicDrawUsage); g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, P.top / 2, 0), Math.hypot(P.hx, P.hz, P.top) + 14);
    const D0 = { m, bits, p: g.attributes.position.array.slice(), n: g.attributes.normal.array.slice() };
    g.attributes.position.array.fill(0);
    m.castShadow = false;
    return D0;
  }

  // ---------- life of a ruin ----------

  function endFall(r) {
    if (!r.obj) return;
    r.obj.removeFromParent();
    r.obj = null;
    if (r.bits) r.bits.dispose();
    if (r.bank) r.bank.dispose();
    r.bank = null;
    if (r.thrown) r.thrown.m.geometry.dispose();
    r.parts = r.loose = r.thrown = r.byCell = r.base = null;
  }

  function drop(r) {
    r.laying = null;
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
    for (const F of breaks.values()) if (F) for (const geos of F.list.concat([F.inner])) for (const g of geos || []) if (g) g.dispose();
    breaks.clear();
    ahead.clear();
  }

  /**
   * Take over the view of a building that has just been destroyed. False leaves it to the
   * caller. With `spread`, the heap is laid out over the frames before it comes into view.
   */
  function fall(three, g, v, terrain, effects, cam, spread) {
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
    else if (body && ahead.size && obj.scale.y >= 1) claim(body, Math.hypot(pos.x - cam.x, pos.z - cam.z) < 220);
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
    const laying = heap(P, pos.x, pos.y, pos.z, ground, v.id * 7 + 3, worn && worn.onBeforeRender, 0.35 + built * 0.65,
      (x, z) => near.some((b) => b.type !== 'concrete' && x > b.tileX * T - 0.5 && x < (b.tileX + b.tileW) * T + 0.5 && z > b.tileY * T - 0.5 && z < (b.tileY + b.tileH) * T + 0.5), built >= 1 && !v.site ? salvage(P, body) : null);
    const H = spread ? laying.next().value : finish(laying);
    if (spread) H.grp.visible = false;
    if (worn) worn.worn.s.x = Math.max(worn.worn.s.x, 0.9);
    const R = rng(v.id + 11);
    const r = {
      x: pos.x, y: pos.y, z: pos.z, hx: P.hx, hz: P.hz, top: P.top * built, obj, bits: v.site ? D.FPSite.release(v) : v.rubble, grp: H.grp, W: H.W, fires: H.fires,
      age: 0, left: LIFE, out: 0, sink: 0, emit: 0, puff: 0, dur: 1.6 + Math.min(P.top, 14) * 0.04,
      depth: H.tall + 4.5, parts: [], loose: [], shadow: true, ground, checked: -1, under: new Set(near.map((b) => b.id)),
    };
    if (spread) (r.laying = laying), (r.fresh = true);
    H.grp.position.set(pos.x, pos.y - r.depth, pos.z);
    root.add(H.grp);

    // Lights go out with the blast.
    obj.traverse((o) => { if (o.isMesh && o.material.isMeshBasicMaterial) o.visible = false; });
    // With others already coming down, later ones fall more plainly.
    r.tall = H.tall; r.near = Math.hypot(pos.x - cam.x, pos.z - cam.z) < 160 && ruins.filter((q) => q.base).length < 2;
    const F = built >= 1 && !v.site && Math.hypot(pos.x - cam.x, pos.z - cam.z) < 220 ? shatter(P, body) : null;
    if (F && F.cells.filter((c) => c.n).length > 1) loosen(r, F, body, obj, R, P, worn);
    else {
      // Far off, or still going up, it slumps whole.
      const lean = R() * 6.283, h = new THREE.Group(); h.matrixAutoUpdate = false;
      for (const c of obj.children.slice()) {
        if (c.name === 'mover' || c.name === 'turret') {
          const a = R() * 6.283;
          r.loose.push({ c, p: c.position.clone(), rx: c.rotation.x, rz: c.rotation.z, dx: Math.cos(a), dz: Math.sin(a) });
        }
        h.add(c);
      }
      obj.add(h);
      r.parts.push({ holder: h, x: 0, z: 0, delay: 0.08, tilt: 0.16 + R() * 0.1, dx: Math.cos(lean), dz: Math.sin(lean) });
    }
    if (D.FPFooting && D.FPFooting.take) r.bank = D.FPFooting.take(terrain, v.id);
    ruins.push(r);
    if (fx && fx.collapse) fx.collapse(r.x, r.y, r.z, r.hx, r.hz, r.top, r.dur);
    spawnMs += performance.now() - t0; spawned++;
    return true;
  }

  /** Set each chunk of a broken building going: the side that fails first, then the rest. */
  function loosen(r, F, body, obj, R, P, worn) {
    const holders = [];
    for (let i = 0; i <= F.BASE; i++) { const h = new THREE.Group(); h.matrixAutoUpdate = false; obj.add(h); holders.push(h); }
    const meshes = body.children.slice();
    const hang = (geo, mat, q, like, shadow) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow; m.receiveShadow = true;
      if (like && like.worn) (m.worn = like.worn), (m.onBeforeRender = like.onBeforeRender);
      holders[q].add(m);
    };
    meshes.forEach((o, i) => {
      const geos = F.list[i], u = o.material.userData;
      if (!geos) { holders[F.BASE].add(o); return; }
      // Only the main masses cast shadows while they fall.
      const shadow = o.castShadow && !!u.bldg && r.near && (u.kind === (P.share > 0.6 ? 1 : 0) || (u.kind === 1 && P.share > 0.3));
      geos.forEach((geo, q) => { if (geo) hang(geo, o.material, q, o, shadow && q !== F.BASE && geo.attributes.position.count > 150); });
      body.remove(o);
    });
    if (F.inner) {
      const W = damage(0.5);
      F.inner.forEach((geo, q) => { if (geo) hang(geo, P.stone, q, worn && { worn: W, onBeforeRender: worn.onBeforeRender }, false); });
    }
    const B = F.box, mx = (B[0] + B[3]) / 2, mz = (B[2] + B[5]) / 2, ext = Math.max(3, Math.hypot(B[3] - B[0], B[5] - B[2]) / 2);
    // It gives way on the side facing the one who watches, toward one flank.
    const small = ext < 7, a0 = Math.atan2(eye.z - r.z, eye.x - r.x) + (R() < 0.5 ? -1 : 1) * (0.5 + R() * 0.6);
    const fx0 = mx + Math.cos(a0) * ext * 0.7, fz0 = mz + Math.sin(a0) * ext * 0.7;
    const byCell = (r.byCell = []);
    let end = 0;
    const reachOf = (c) => Math.hypot((c.b[0] + c.b[3]) / 2 - fx0, (c.b[2] + c.b[5]) / 2 - fz0);
    const ds = F.cells.filter((c) => c.n).map(reachOf), d0 = Math.min(...ds), d1 = Math.max(...ds, d0 + 1);
    for (const c of F.cells) {
      if (!c.n) continue;
      // Judged by the mass it carries, not by stray rods and rails.
      const core = c.c[4] > c.c[1], b = core ? c.c : c.b, x = (b[0] + b[3]) / 2, z = (b[2] + b[5]) / 2, y0 = Math.max(0.5, b[1]), y1 = b[4];
      const h = y1 - y0, rad = Math.min(ext, Math.hypot(b[3] - b[0], b[5] - b[2]) / 2);
      const far = (reachOf(c) - d0) / (d1 - d0);
      const low = y0 < 2.2;
      let ox = x - mx, oz = z - mz; const ol = Math.hypot(ox, oz);
      if (ol < 0.8) { const a = R() * 6.283; ox = Math.cos(a); oz = Math.sin(a); } else (ox /= ol), (oz /= ol);
      // Most fall in toward the breach; some outer pieces topple clear.
      const out = R() < (low ? 0.45 : 0.35);
      let dx = out ? ox : fx0 - x, dz = out ? oz : fz0 - z, dl = Math.hypot(dx, dz);
      if (dl < 1) (dx = -ox), (dz = -oz), (dl = 1);
      const sw = (R() - 0.5) * 0.9, cs = Math.cos(sw), sn = Math.sin(sw);
      [dx, dz] = [(dx * cs - dz * sn) / dl, (dx * sn + dz * cs) / dl];
      const delay = far * (small ? 0.25 : 0.42) + (far > 0 ? R() * 0.06 : 0) + (low ? 0 : 0.04);
      const drop = low ? 0 : Math.max(0.5, y0 - 1.0 - r.tall * 0.5);
      const g = 13 + Math.min(8, drop);
      const air = low ? 0 : Math.sqrt((2 * drop) / g);
      const crush = low ? 1.3 + Math.min(0.4, h * 0.05) : 0.85 + Math.min(0.3, h * 0.04);
      const s = {
        holder: holders[c.id], x, y: y0, z, h, top: c.b[4] - y0, rad, reach: Math.hypot(Math.max(x - c.b[0], c.b[3] - x), Math.max(z - c.b[2], c.b[5] - z)), delay, drop, g, air, crush, low, dx, dz,
        tilt: low ? (out ? 0.45 : 0.3) + R() * 0.4 + (h > rad * 1.5 ? 0.25 : 0) : 0.25 + R() * 0.45,
        spin: (R() - 0.5) * 0.5, push: (out ? 1.6 : 0.9) * (0.6 + R() * 0.8) * (small ? 0.6 : 1),
        piv: low ? Math.min(rad * 0.45, 3) : 0, kick: !low && R() < 0.25 ? 1 + R() * 1.2 : 0,
      };
      if (s.kick) s.air = (s.kick + Math.sqrt(s.kick * s.kick + 2 * g * drop)) / g;
      s.end = delay + s.air + crush;
      end = Math.max(end, s.end);
      r.parts.push(s); byCell[c.id] = s; s.b = b;
    }
    // Nothing hangs in the air once what held it up has gone.
    for (const s of r.parts) {
      if (s.low) continue;
      for (const q of r.parts) if (q !== s && q.low && q.b[0] < s.b[3] - 0.5 && q.b[3] > s.b[0] + 0.5 && q.b[2] < s.b[5] - 0.5 && q.b[5] > s.b[2] + 0.5) s.delay = Math.min(s.delay, q.delay + 0.15);
      s.end = s.delay + s.air + s.crush;
    }
    end = Math.max(...r.parts.map((s) => s.end));
    r.base = holders[F.BASE];
    r.end = end + 0.05;
    for (const c of obj.children.slice()) {
      if (holders.includes(c) || c === body) continue;
      if (c.name === 'mover' || c.name === 'turret') {
        const a = R() * 6.283;
        // Whatever stands nearest under it.
        let s = null, bd = 1e9;
        for (const q of r.parts) {
          const b = q.b, d = Math.hypot(Math.max(b[0] - c.position.x, 0, c.position.x - b[3]), Math.max(b[1] - c.position.y, 0, c.position.y - b[4]), Math.max(b[2] - c.position.z, 0, c.position.z - b[5])) - q.y * 0.01;
          if (d < bd) (bd = d), (s = q);
        }
        r.loose.push({ c, p: c.position.clone(), rx: c.rotation.x, rz: c.rotation.z, dx: Math.cos(a), dz: Math.sin(a), lag: -1, from: s ? s.delay : 0 });
        (s ? s.holder : r.base).add(c);
        if (s) { s.top = Math.max(s.top, c.position.y - s.y + 3); s.extra = 4; }
      } else r.base.add(c);
    }
    if (r.near && r.parts.length) {
      r.thrown = thrown(P, F, R, damage(0.45), worn && worn.onBeforeRender, small ? 16 : 40);
      if (r.thrown) {
        obj.add(r.thrown.m);
        for (const t of r.thrown.bits) {
          const s = byCell[t.c], a = Math.atan2(t.z - mz, t.x - mx) + (R() - 0.5) * 1.2, v = 1.5 + R() * 5;
          t.t0 = s.delay + R() * 0.35; t.vx = Math.cos(a) * v; t.vz = Math.sin(a) * v; t.vy = R() * 3.5 - 0.5;
          t.ax = norm([R() - 0.5, R() - 0.5, R() - 0.5]); t.w = 2 + R() * 6;
          t.land = (t.vy + Math.sqrt(t.vy * t.vy + 2 * 14 * Math.max(0.1, t.y - 0.4))) / 14;
        }
        r.end = Math.max(r.end, ...r.thrown.bits.map((t) => t.t0 + t.land + 0.5));
      }
    }
  }

  function tumble(r) {
    for (const s of r.parts) {
      const t = r.age - s.delay;
      if (t <= 0) {
        // Trembles before it goes.
        const k = r.age < 0.6 ? Math.sin(r.age * 60 + s.x) * 0.025 : 0;
        s.holder.matrix.makeTranslation(0, k, 0); s.holder.matrixWorldNeedsUpdate = true;
        continue;
      }
      let down, tilt, slide, squash = 1, spread = 1;
      const bury = s.top * 0.5 + 1.5 + Math.min(s.reach, 10) * Math.sin(Math.min(1.3, s.tilt * 1.35)) * 0.5 + (s.extra || 0);
      if (s.low) {
        const u = clamp(t / s.crush, 0, 1);
        // Topples about its foot, gathering speed, and is crushed as it lands.
        tilt = s.tilt * Math.min(1, (u / 0.7) ** 1.1);
        const e = u * (0.5 + 0.5 * u);
        squash = 1 - 0.5 * smooth(0.2, 1, u); spread = 1 + 0.12 * e;
        down = e * bury + 0.7 * smooth(0, 0.1, u) * (1 - u);
        slide = s.push * e;
      } else {
        const ta = Math.min(t, s.air), u = clamp((t - s.air) / s.crush, 0, 1);
        down = 0.5 * s.g * ta * ta - s.kick * ta + 0.5 * smooth(0, 0.15, t);
        const w = ta / Math.max(0.4, s.air);
        tilt = s.tilt * (w * w * 0.4 + w * 0.6) + s.tilt * 0.35 * (1 - (1 - u) ** 2);
        slide = s.push * (w + 0.5 * (1 - (1 - u) ** 2));
        squash = 1 - 0.5 * smooth(0, 0.8, u); spread = 1 + 0.15 * smooth(0, 0.8, u);
        // Lands hard, checks for a moment, and is driven under.
        down += (0.45 * u + 0.55 * u * u) * (bury + s.h * 0.15 + (s.y - s.drop) + 1);
      }
      Q.setFromAxisAngle(AX.set(s.dz, 0, -s.dx), tilt);
      Q2.setFromAxisAngle(UPV, s.spin * Math.min(1, t / (s.air + s.crush)));
      Q.premultiply(Q2);
      const px = s.x + s.dx * s.piv, pz = s.z + s.dz * s.piv, py = s.low ? s.y : s.y + s.h * 0.3;
      // Crushed in the world's upright, after turning.
      s.holder.matrix.makeScale(spread, squash, spread).setPosition(px * (1 - spread) + s.dx * slide, py - down - py * squash, pz * (1 - spread) + s.dz * slide);
      s.holder.matrix.multiply(M4.makeRotationFromQuaternion(Q).setPosition(px, py, pz)).multiply(M5.makeTranslation(-px, -py, -pz));
      s.holder.matrixWorldNeedsUpdate = true;
    }
    r.base.matrix.makeTranslation(0, -3.5 * smooth(0.35, r.end * 0.85, r.age), 0);
    r.base.matrixWorldNeedsUpdate = true;
    for (const l of r.loose) {
      const k = clamp((r.age - l.from) / 1.3, 0, 1), e = k * k * 1.0;
      l.c.rotation.x = l.rx + l.dz * e;
      l.c.rotation.z = l.rz - l.dx * e;
    }
    const T = r.thrown;
    if (T) {
      const P = T.m.geometry.attributes.position, N3 = T.m.geometry.attributes.normal, p = P.array, n = N3.array;
      for (const b of T.bits) {
        const t = r.age - b.t0;
        if (t <= 0) continue;
        const ta = Math.min(t, b.land), after = Math.max(0, t - b.land);
        const x = b.x + b.vx * ta, z = b.z + b.vz * ta, y = b.y + b.vy * ta - 7 * ta * ta - after * 4;
        const M = M4.makeRotationAxis(AX.set(b.ax[0], b.ax[1], b.ax[2]), b.w * ta).elements;
        for (let v = b.s0 * 3; v < b.s1 * 3; v += 3) {
          const a = T.p[v], c = T.p[v + 1], d = T.p[v + 2];
          p[v] = x + M[0] * a + M[4] * c + M[8] * d; p[v + 1] = y + M[1] * a + M[5] * c + M[9] * d; p[v + 2] = z + M[2] * a + M[6] * c + M[10] * d;
          const e = T.n[v], f = T.n[v + 1], g = T.n[v + 2];
          n[v] = M[0] * e + M[4] * f + M[8] * g; n[v + 1] = M[1] * e + M[5] * f + M[9] * g; n[v + 2] = M[2] * e + M[6] * f + M[10] * g;
        }
      }
      P.needsUpdate = true; N3.needsUpdate = true;
    }
    for (const s of r.parts) if (r.age > s.end) s.holder.visible = false;
    if (r.age >= r.end) endFall(r);
  }

  let M4 = null, M5 = null, Q = null, Q2 = null, AX = null, UPV = null, S3 = null, P3 = null;
  function crumble(r) {
    if (!M4) (M4 = new THREE.Matrix4()), (M5 = new THREE.Matrix4()), (Q = new THREE.Quaternion()), (Q2 = new THREE.Quaternion()), (AX = new THREE.Vector3()), (UPV = new THREE.Vector3(0, 1, 0)), (S3 = new THREE.Vector3()), (P3 = new THREE.Vector3());
    // The bank around the foundation slumps away with the slab.
    if (r.bank) {
      const k = smooth(0.35, (r.end || r.dur) * 0.85, r.age);
      if (k >= 1) (r.bank.dispose(), (r.bank = null)); else if (k > 0) r.bank.settle(k);
    }
    if (r.base) return tumble(r);
    let going = false;
    for (const s of r.parts) {
      const t = clamp((r.age - s.delay) / r.dur, 0, 1);
      if (t < 1) going = true;
      // Gives way slowly, then gathers speed.
      const e = t * (0.25 + 0.75 * t);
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
      l.c.rotation.x = l.rx + l.dz * k * 0.6;
      l.c.rotation.z = l.rz - l.dx * k * 0.6;
    }
    if (!going) endFall(r);
  }

  /** Carry on laying out a heap until `end`, or to the finish. */
  function layOn(r, end) {
    try {
      while (!r.laying.next().done) if (performance.now() > end) return;
    } catch (e) { console.warn('ruin heap skipped', e); }
    r.laying = null;
    if (!r.shadow) r.grp.traverse((o) => { if (o.isMesh && !o.material.isMeshBasicMaterial && !o.userData.flat) o.castShadow = false; });
  }

  function update(dt) {
    if (!gritPx) gritStep(false);
    if (!ruins.length) return;
    let end = 0;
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
      if (r.laying) {
        // The heap shows from a quarter second on; it is whole before then.
        if (r.age + dt >= 0.2) layOn(r, Infinity);
        else if (r.fresh) r.fresh = false;
        else {
          if (!end) end = performance.now() + 2;
          if (performance.now() < end) layOn(r, end);
        }
      }
      if (r.obj) {
        if (r.out) endFall(r); else crumble(r);
      }
      const up = smooth(0.25, r.dur + 0.3, r.age);
      r.grp.position.y = r.y - (1 - up) * (r.depth - 2.5) - r.sink * r.sink * (r.depth + 1);
      r.grp.visible = up > 0;
      const dist = Math.hypot(r.x - eye.x, r.z - eye.z);
      if (dist > 480) r.grp.visible = false;
      const sh = dist < 160;
      if (sh !== r.shadow) { r.shadow = sh; r.grp.traverse((o) => { if (o.isMesh && !o.material.isMeshBasicMaterial && !o.userData.flat) o.castShadow = sh; }); }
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
    /** True while a heap is still being laid out. */
    busy: () => ruins.some((r) => r.laying),
    prepare(...a) {
      try { return prepare(...a); } catch (e) { ahead.clear(); return true; }
    },
    /** Take over what was made ready for this body before asking for its plan (js/fp/airwreck.js). */
    claim(body) { if (ahead.size) claim(body, true); },
    /** The material of the bed under a ruin, once its grit is drawn. */
    bed(three) { if (!gritPx) return null; THREE = three; return gritMaterial(); },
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
